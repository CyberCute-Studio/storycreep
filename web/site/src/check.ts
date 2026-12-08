// The build's own test of the site that it emitted (PRD FR-PUB-01 AC1–AC2,
// FR-PUB-02 AC1–AC2, FR-PUB-06, NFR-SEO-01–03, NFR-SEO-06): the integration
// of astro.config.ts runs it once the build has written the site, and fails
// the build on any problem it finds, and build.test.ts runs it on the site
// of each of its builds, and on pages that break each rule.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { type DefaultTreeAdapterMap, parse } from "parse5";
import { SEARCH_INDEX_DIR, SEARCH_PAGE } from "./docs.ts";
import { SCHEMA_ORG } from "./settings.ts";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

/** A problem of a file of the site. */
export interface Problem {
  /** The file, relative to the site's directory, with slashes. */
  file: string;
  message: string;
}

/** The page that a server answers a path that no page has with. */
export const NOT_FOUND_PAGE = "404.html";

/**
 * The paths of the server that a page links to besides the site's own
 * pages: the tool, and /login, which leads to its sign-in screen.
 */
const toolPathRE = /^\/(?:app(?:\/.*)?|login)$/;

/**
 * The paths of the server's own routes, which no file of the site may take:
 * /login, its health and version checks, and the tool and the API, under
 * which no file may be either. The server refuses to start with a site that
 * has a file at one (registerSite, in server/internal/httpserver/site.go).
 */
const serverPathRE =
  /^\/(?:login|healthz|readyz|version|(?:app|api)(?:\/.*)?)$/;

/** The JSON-LD type of the home page (PRD FR-PUB-02). */
export const HOME_TYPE = "SoftwareApplication";

/** The JSON-LD type of a page of the documentation (PRD FR-PUB-02). */
export const DOCS_TYPE = "Article";

/**
 * The pages that no search engine indexes, which the sitemap does not
 * list: the page of a path that the site does not have, and the
 * documentation's search page.
 */
const NOINDEX_PAGES = new Set([NOT_FOUND_PAGE, SEARCH_PAGE]);

/** The files of the script of the search page, as Astro writes them. */
const scriptFileRE = /^\/_astro\/[^/]+\.js$/;

/** Returns whether the page served at path is one of the documentation's. */
function isDocs(path: string): boolean {
  return path === "/docs" || path.startsWith("/docs/");
}

/**
 * Returns the path that the server serves the page file, a path of the
 * site's directory, at, as sitePath does (server/internal/httpserver).
 */
export function pagePath(file: string): string {
  const name = file.slice(0, -".html".length);
  return name === "index" ? "/" : `/${name.replace(/\/index$/, "")}`;
}

/**
 * Returns the path that the server serves the file of the site's directory
 * at, as sitePath does: a page's, or else the file's name.
 */
function servedPath(file: string): string {
  return file.endsWith(".html") ? pagePath(file) : `/${file}`;
}

/** Returns the files of dir, relative to it, with slashes, sorted. */
export function siteFiles(dir: string): string[] {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        files.push(relative(dir, full).split(sep).join("/"));
      }
    }
  };
  walk(dir);
  return files.sort();
}

function children(node: Node): Node[] {
  return "childNodes" in node ? node.childNodes : [];
}

function isElement(node: Node): node is Element {
  return "tagName" in node;
}

/** Returns the elements of node's tree, in document order, with node if it is one. */
function elements(node: Node): Element[] {
  const out: Element[] = [];
  const walk = (n: Node) => {
    if (isElement(n)) {
      out.push(n);
      if ("content" in n) {
        walk(n.content);
      }
    }
    for (const c of children(n)) {
      walk(c);
    }
  };
  walk(node);
  return out;
}

function attr(el: Element, name: string): string | undefined {
  return el.attrs.find((a) => a.name === name)?.value;
}

/** Returns the text of node's tree, with its whitespace collapsed. */
function text(node: Node): string {
  let out = "";
  const walk = (n: Node) => {
    if (n.nodeName === "#text" && "value" in n) {
      out += n.value;
    }
    for (const c of children(n)) {
      walk(c);
    }
  };
  walk(node);
  return out.replace(/\s+/g, " ").trim();
}

/** Returns the URLs of a srcset attribute. */
function srcsetURLs(value: string): string[] {
  return value
    .split(",")
    .map((candidate) => candidate.trim().split(/\s+/)[0])
    .filter((url) => url !== "");
}

/** The image formats that need no modern alternative: vector and modern ones. */
const modernOrVectorRE = /\.(?:avif|webp|svg)$/i;

/** What a page's metadata holds, which checkSite compares across pages. */
interface PageMeta {
  file: string;
  path: string;
  title: string;
  description: string;
}

/** Returns the ids of the elements of a page's HTML. */
function idsOf(html: string): Set<string> {
  return new Set(
    elements(parse(html))
      .map((el) => attr(el, "id"))
      .filter((id): id is string => id !== undefined),
  );
}

/**
 * Returns whether ids has the element that a link's anchor, as it is
 * written in the link, leads to. An anchor whose escapes are not UTF-8, as
 * #50%off, leads to none.
 */
function hasAnchor(ids: ReadonlySet<string>, anchor: string): boolean {
  try {
    return ids.has(decodeURIComponent(anchor));
  } catch {
    return false;
  }
}

/**
 * Checks the page file, whose HTML is html, of a site whose absolute URLs
 * start with origin, whose files are files, and whose pages, at their paths,
 * have the ids of ids, and returns its metadata and its problems.
 */
function checkPage(
  file: string,
  html: string,
  origin: string,
  files: ReadonlySet<string>,
  ids: ReadonlyMap<string, ReadonlySet<string>>,
): { meta: PageMeta; problems: string[] } {
  const problems: string[] = [];
  const doc = parse(html);
  const all = elements(doc);
  const named = (tag: string) => all.filter((el) => el.tagName === tag);
  const meta = (key: "name" | "property", value: string) =>
    named("meta").filter((el) => attr(el, key) === value);
  const path = pagePath(file);
  const noindex = NOINDEX_PAGES.has(file);
  const search = file === SEARCH_PAGE;

  if (!/^<!doctype html>/i.test(html.trimStart())) {
    problems.push("the page does not start with <!doctype html>");
  }
  const htmlEl = named("html")[0];
  if (htmlEl === undefined || !attr(htmlEl, "lang")) {
    problems.push("<html> has no lang");
  }
  if (
    !named("meta").some((el) => attr(el, "charset")?.toLowerCase() === "utf-8")
  ) {
    problems.push("the page declares no utf-8 charset");
  }
  if (meta("name", "viewport").length !== 1) {
    problems.push("the page has no viewport meta element");
  }

  // FR-PUB-02 AC1: a title and a description, which checkSite holds unique.
  const titles = named("title");
  const title = titles.length === 1 ? text(titles[0]) : "";
  if (titles.length !== 1 || title === "") {
    problems.push(
      `the page needs exactly one non-empty <title>, and has ${titles.length}`,
    );
  }
  const descriptions = meta("name", "description");
  const description =
    descriptions.length === 1
      ? (attr(descriptions[0], "content") ?? "").trim()
      : "";
  if (descriptions.length !== 1 || description === "") {
    problems.push(
      'the page needs exactly one non-empty <meta name="description">',
    );
  }

  // NFR-SEO-02: the canonical URL, Open Graph and Twitter card metadata,
  // and JSON-LD.
  const robots = meta("name", "robots").map((el) => attr(el, "content") ?? "");
  if (noindex) {
    if (!robots.some((c) => /\bnoindex\b/.test(c))) {
      problems.push("the page is not noindex");
    }
  } else {
    if (robots.some((c) => /\bnoindex\b/.test(c))) {
      problems.push("a public page is noindex");
    }
    const canonical = named("link").filter(
      (el) => attr(el, "rel") === "canonical",
    );
    const want = origin + path;
    if (canonical.length !== 1 || attr(canonical[0], "href") !== want) {
      problems.push(`the page needs one <link rel="canonical"> to ${want}`);
    }
    const og = (property: string) =>
      meta("property", property).map((el) => attr(el, "content") ?? "");
    for (const property of [
      "og:title",
      "og:description",
      "og:type",
      "og:site_name",
      "og:image:alt",
    ]) {
      if (og(property).length !== 1 || og(property)[0].trim() === "") {
        problems.push(`the page needs one non-empty ${property}`);
      }
    }
    if (og("og:url").length !== 1 || og("og:url")[0] !== want) {
      problems.push(`og:url is not ${want}`);
    }
    const image = og("og:image");
    if (
      image.length !== 1 ||
      !image[0].startsWith(`${origin}/`) ||
      !files.has(image[0].slice(origin.length + 1))
    ) {
      problems.push("og:image is not an absolute URL of a file of the site");
    }
    const card = meta("name", "twitter:card").map((el) => attr(el, "content"));
    if (
      card.length !== 1 ||
      !(card[0] === "summary" || card[0] === "summary_large_image")
    ) {
      problems.push(
        "the page needs one twitter:card, summary or summary_large_image",
      );
    }
    const types: string[] = [];
    for (const el of named("script").filter(
      (s) => attr(s, "type") === "application/ld+json",
    )) {
      try {
        const data = JSON.parse(text(el)) as Record<string, unknown>;
        if (
          data["@context"] !== SCHEMA_ORG ||
          typeof data["@type"] !== "string"
        ) {
          problems.push(
            `the JSON-LD has no @context of ${SCHEMA_ORG} or no @type`,
          );
        } else {
          types.push(data["@type"]);
        }
      } catch {
        problems.push("the JSON-LD does not parse");
      }
    }
    if (types.length === 0) {
      problems.push("the page has no JSON-LD");
    }
    if (path === "/" && !types.includes(HOME_TYPE)) {
      problems.push(`the home page's JSON-LD has no ${HOME_TYPE}`);
    }
    if (isDocs(path) && !types.includes(DOCS_TYPE)) {
      problems.push(`the documentation's page's JSON-LD has no ${DOCS_TYPE}`);
    }
  }

  // FR-PUB-01 AC1 and AC2, NFR-SEO-01: no script runs, so the page needs
  // none to be read, and none is the tool's. JSON-LD is data, which no
  // browser runs. The search page runs a script of the site's own, the one
  // that searches the documentation (FR-PUB-06 AC2, plan note N116), whose
  // results are no page's content.
  for (const el of named("script")) {
    if (attr(el, "type") === "application/ld+json") {
      continue;
    }
    const src = attr(el, "src");
    if (
      !search ||
      attr(el, "type") !== "module" ||
      src === undefined ||
      !scriptFileRE.test(src) ||
      !files.has(src.slice(1))
    ) {
      problems.push(`the page has a script${src ? ` (${src})` : ""}`);
    }
  }
  for (const el of named("link")) {
    const rel = attr(el, "rel") ?? "";
    if (
      /\bmodulepreload\b/.test(rel) ||
      (/\bpreload\b/.test(rel) && attr(el, "as") === "script")
    ) {
      problems.push(`the page preloads a script (${attr(el, "href")})`);
    }
  }
  // The server's Content-Security-Policy allows no inline style.
  if (named("style").length > 0) {
    problems.push(
      "the page has a <style> element, which the server's Content-Security-Policy refuses",
    );
  }
  if (all.some((el) => attr(el, "style") !== undefined)) {
    problems.push(
      "an element has a style attribute, which the server's Content-Security-Policy refuses",
    );
  }

  // An anchor leads to one element: two of one id, as two definitions of
  // the references whose names give one slug, would take its links to the
  // first.
  const seen = new Set<string>();
  for (const el of all) {
    const id = attr(el, "id");
    if (id !== undefined && seen.has(id)) {
      problems.push(`two elements have the id ${JSON.stringify(id)}`);
    }
    if (id !== undefined) {
      seen.add(id);
    }
  }

  // Every reference of the page: none to the tool's bundle (FR-PUB-01 AC2),
  // and each to a file or a page that the site has.
  for (const el of all) {
    const refs: { name: string; url: string }[] = [];
    for (const name of ["src", "href", "poster", "action"]) {
      const value = attr(el, name);
      if (value !== undefined) {
        refs.push({ name, url: value });
      }
    }
    const srcset = attr(el, "srcset");
    if (srcset !== undefined) {
      refs.push(...srcsetURLs(srcset).map((url) => ({ name: "srcset", url })));
    }
    for (const { name, url } of refs) {
      const local = url.startsWith(`${origin}/`)
        ? url.slice(origin.length)
        : url;
      if (local.startsWith("#")) {
        // An anchor of the page itself.
        const own = ids.get(path);
        if (
          local.length > 1 &&
          own !== undefined &&
          !hasAnchor(own, local.slice(1))
        ) {
          problems.push(
            `<${el.tagName} ${name}="${url}"> leads to no element of the page`,
          );
        }
        continue;
      }
      if (!local.startsWith("/") || local.startsWith("//")) {
        if (!/^(?:https?:|mailto:)/.test(local)) {
          problems.push(
            `<${el.tagName} ${name}="${url}"> is neither a path of the site nor an absolute URL`,
          );
        }
        continue;
      }
      const pathOnly = local.split(/[?#]/)[0];
      const searchScript =
        search && el.tagName === "script" && scriptFileRE.test(pathOnly);
      if (
        pathOnly === "/app/assets" ||
        pathOnly.startsWith("/app/assets/") ||
        (/\.m?js$/i.test(pathOnly) && !searchScript)
      ) {
        problems.push(
          `<${el.tagName} ${name}="${url}"> refers to a script or to the tool's bundle`,
        );
        continue;
      }
      // A link, a form, and the page's canonical URL lead to a page, and a
      // link's anchor to an element of it; anything else names a file.
      const toPage =
        el.tagName === "a" ||
        el.tagName === "form" ||
        (el.tagName === "link" && attr(el, "rel") === "canonical");
      if (toPage) {
        if (!ids.has(pathOnly) && !toolPathRE.test(pathOnly)) {
          problems.push(
            `<${el.tagName} ${name}="${url}"> leads to no page of the site`,
          );
        }
        const anchor = /#(.+)$/.exec(local)?.[1];
        const target = ids.get(pathOnly);
        if (
          anchor !== undefined &&
          target !== undefined &&
          !hasAnchor(target, anchor)
        ) {
          problems.push(
            `<${el.tagName} ${name}="${url}"> leads to no element of the page`,
          );
        }
      } else if (!files.has(pathOnly.slice(1))) {
        problems.push(
          `<${el.tagName} ${name}="${url}"> names no file of the site`,
        );
      }
    }
  }

  // A page that can be read: its content in <main>, under one heading.
  const mains = named("main");
  const h1s = named("h1");
  if (mains.length !== 1 || text(mains[0]) === "") {
    problems.push("the page needs one <main> with text in it");
  }
  if (h1s.length !== 1 || text(h1s[0]) === "") {
    problems.push(
      `the page needs exactly one non-empty <h1>, and has ${h1s.length}`,
    );
  }

  // NFR-SEO-06: images with their dimensions, lazy below the fold, which
  // is every image but the one that the page fetches first, and in a modern
  // format.
  for (const img of named("img")) {
    const src = attr(img, "src") ?? "";
    const where = `<img src="${src}">`;
    if (attr(img, "alt") === undefined) {
      problems.push(`${where} has no alt`);
    }
    if (
      !/^\d+$/.test(attr(img, "width") ?? "") ||
      !/^\d+$/.test(attr(img, "height") ?? "")
    ) {
      problems.push(`${where} has no width and height`);
    }
    const first = attr(img, "fetchpriority") === "high";
    if (!first && attr(img, "loading") !== "lazy") {
      problems.push(
        `${where} is not lazy-loaded, and is not the image that the page fetches first`,
      );
    }
    if (first && attr(img, "loading") === "lazy") {
      problems.push(`${where} is fetched first, and lazy-loaded`);
    }
    if (!modernOrVectorRE.test(src.split(/[?#]/)[0])) {
      const picture = all.find(
        (el) => el.tagName === "picture" && el.childNodes.includes(img),
      );
      const modern = picture?.childNodes.some(
        (c) =>
          isElement(c) &&
          c.tagName === "source" &&
          /^image\/(?:avif|webp)$/.test(attr(c, "type") ?? ""),
      );
      if (!modern) {
        problems.push(`${where} is not offered in AVIF or WebP`);
      }
    }
  }
  return { meta: { file, path, title, description }, problems };
}

/** Returns the <loc> URLs of a sitemap. */
export function sitemapURLs(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<]*?)\s*<\/loc>/g)].map((m) =>
    m[1].replaceAll("&amp;", "&"),
  );
}

/**
 * Checks the site that a build wrote to dir, whose absolute URLs start with
 * origin, and returns its problems, or none.
 */
export function checkSite(dir: string, origin: string): Problem[] {
  const problems: Problem[] = [];
  const add = (file: string, message: string) =>
    problems.push({ file, message });
  const files = new Set(siteFiles(dir));
  const pageFiles = [...files].filter(
    (f) => f.endsWith(".html") && !f.startsWith(`${SEARCH_INDEX_DIR}/`),
  );
  const html = new Map(
    pageFiles.map((f) => [f, readFileSync(join(dir, f), "utf8")]),
  );
  // The pages that a link may lead to, at their paths, with their ids.
  const ids = new Map(
    pageFiles
      .filter((f) => f !== NOT_FOUND_PAGE)
      .map((f) => [pagePath(f), idsOf(html.get(f) as string)]),
  );
  // The pages that the sitemap lists.
  const pages = new Set(
    pageFiles.filter((f) => !NOINDEX_PAGES.has(f)).map(pagePath),
  );
  // The server's own routes keep their paths, which no file of the site may
  // take: the home page is served at /, the not-found page at no path of its
  // own, and the files of _astro/ under /_astro/.
  for (const file of files) {
    if (
      file === "index.html" ||
      file === NOT_FOUND_PAGE ||
      file.startsWith("_astro/")
    ) {
      continue;
    }
    const path = servedPath(file);
    if (serverPathRE.test(path)) {
      add(file, `the file's path, ${path}, is the server's own`);
    }
  }
  if (!files.has("index.html")) {
    add("index.html", "the site has no home page");
  }
  if (!files.has(NOT_FOUND_PAGE)) {
    add(
      NOT_FOUND_PAGE,
      "the site has no page for a path that it does not have",
    );
  }
  // FR-PUB-06 AC2: the documentation's search reads the index that the
  // build wrote.
  if (files.has(SEARCH_PAGE)) {
    for (const file of ["pagefind.js", "pagefind-entry.json"]) {
      if (!files.has(`${SEARCH_INDEX_DIR}/${file}`)) {
        add(SEARCH_PAGE, `the search's index has no ${file}`);
      }
    }
  }
  // No script but the search page's, and the search's own (FR-PUB-01 AC2).
  for (const file of files) {
    if (
      /\.m?js$/i.test(file) &&
      !file.startsWith(`${SEARCH_INDEX_DIR}/`) &&
      !(file.startsWith("_astro/") && files.has(SEARCH_PAGE))
    ) {
      add(file, "the site has a script that is not the search's");
    }
  }

  const metas: PageMeta[] = [];
  for (const file of pageFiles) {
    const { meta, problems: found } = checkPage(
      file,
      html.get(file) as string,
      origin,
      files,
      ids,
    );
    metas.push(meta);
    for (const message of found) {
      add(file, message);
    }
  }
  // FR-PUB-02 AC1: no two pages share a title or a description.
  for (const key of ["title", "description"] as const) {
    const seen = new Map<string, string>();
    for (const meta of metas) {
      const other = seen.get(meta[key]);
      if (meta[key] !== "" && other !== undefined) {
        add(meta.file, `the ${key} is ${other}'s too`);
      }
      seen.set(meta[key], meta.file);
    }
  }

  // FR-PUB-02 AC2: the sitemap lists exactly the public pages.
  const sitemap = join(dir, "sitemap.xml");
  if (!existsSync(sitemap) || !statSync(sitemap).isFile()) {
    add("sitemap.xml", "the site has no sitemap");
  } else {
    const listed = sitemapURLs(readFileSync(sitemap, "utf8"));
    const want = new Set([...pages].map((p) => origin + p));
    for (const url of listed) {
      const path = url.startsWith(origin) ? url.slice(origin.length) : url;
      if (path === "/app" || path.startsWith("/app/")) {
        add("sitemap.xml", `the sitemap lists the tool's route ${url}`);
      } else if (!want.has(url)) {
        add(
          "sitemap.xml",
          `the sitemap lists ${url}, which is no public page of the site`,
        );
      }
    }
    if (new Set(listed).size !== listed.length) {
      add("sitemap.xml", "the sitemap lists a page twice");
    }
    for (const url of want) {
      if (!listed.includes(url)) {
        add("sitemap.xml", `the sitemap does not list ${url}`);
      }
    }
  }

  // FR-PUB-02: robots.txt keeps crawlers out of the tool and the API, and
  // names the sitemap.
  const robots = join(dir, "robots.txt");
  if (!existsSync(robots)) {
    add("robots.txt", "the site has no robots.txt");
  } else {
    const lines = readFileSync(robots, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim());
    // /app itself redirects to /app/, which the line keeps crawlers out of.
    for (const path of ["/app/", "/api/"]) {
      if (!lines.includes(`Disallow: ${path}`)) {
        add("robots.txt", `robots.txt does not disallow ${path}`);
      }
    }
    if (lines.includes("Disallow: /")) {
      add("robots.txt", "robots.txt disallows the whole site");
    }
    if (!lines.includes(`Sitemap: ${origin}/sitemap.xml`)) {
      add(
        "robots.txt",
        `robots.txt does not name the sitemap, ${origin}/sitemap.xml`,
      );
    }
  }
  return problems;
}
