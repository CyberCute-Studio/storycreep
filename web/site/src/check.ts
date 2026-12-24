// The build's own test of the site that it emitted (PRD FR-PUB-01 AC1–AC2,
// FR-PUB-02 AC1–AC2, FR-PUB-06, FR-PUB-08, FR-PUB-09, NFR-SEO-01–03,
// NFR-SEO-06): the integration of astro.config.ts runs it once the build
// has written the site, its pages and its files (checkSite) and the
// changelog's feeds (checkFeeds), and fails the build on any problem it
// finds, and build.test.ts runs it on the site of each of its builds, and
// check.test.ts on sites that break each rule.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { type DefaultTreeAdapterMap, parse } from "parse5";
import { validateAtom } from "./atom.ts";
import {
  DOCS_PATH,
  SEARCH_INDEX_DIR,
  SEARCH_PAGE,
  SEARCH_PATH,
} from "./docs.ts";
import { CHANGELOG_PATH, FEED_TYPE, feedPath, releaseAnchor } from "./feed.ts";
import {
  LOCALES,
  localeOfPath,
  localisedPath,
  SOURCE,
  sourcePathOf,
} from "./locales.ts";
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
 * The not-found page of each language of the site, which the server answers
 * a path under the language's directory with (pages/cs/404.astro), and
 * NOT_FOUND_PAGE any other path.
 */
const NOT_FOUND_PAGES: ReadonlySet<string> = new Set(
  LOCALES.map((l) =>
    l === SOURCE ? NOT_FOUND_PAGE : `${l}/${NOT_FOUND_PAGE}`,
  ),
);

/**
 * The paths of the server that a page links to besides the site's own
 * pages: the tool, /login, which leads to its sign-in screen, and /demo, the
 * tool on the sample project in the visitor's browser alone (PRD FR-PUB-03).
 */
const toolPathRE = /^\/(?:app(?:\/.*)?|login|demo)$/;

/** Reports whether the path is one of the server's that a page may link to besides the site's own pages, as /demo. */
export function isToolPath(path: string): boolean {
  return toolPathRE.test(path);
}

/**
 * The paths of the server's own routes, which no file of the site may take:
 * /login, /demo, its health and version checks, and the tool and the API,
 * under which no file may be either. The server refuses to start with a site that
 * has a file at one (registerSite, in server/internal/httpserver/site.go).
 */
const serverPathRE =
  /^\/(?:login|demo|healthz|readyz|version|(?:app|api)(?:\/.*)?)$/;

/** The JSON-LD type of the home page (PRD FR-PUB-02). */
export const HOME_TYPE = "SoftwareApplication";

/** The JSON-LD type of a page of the documentation (PRD FR-PUB-02). */
export const DOCS_TYPE = "Article";

/**
 * Returns whether the page file, of the path path, is one that no search
 * engine indexes, which the sitemap does not list: a page of a path that
 * the site does not have, and the documentation's search page, in each
 * language.
 */
function isNoindex(file: string, path: string): boolean {
  return NOT_FOUND_PAGES.has(file) || sourcePathOf(path) === SEARCH_PATH;
}

/** The files of the script of the search page, as Astro writes them. */
const scriptFileRE = /^\/_astro\/[^/]+\.js$/;

/** Returns whether the page served at path is one of the documentation's, in any language. */
function isDocs(path: string): boolean {
  const source = sourcePathOf(path);
  return source === DOCS_PATH || source.startsWith(`${DOCS_PATH}/`);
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
  /** The page's lang. */
  lang: string;
  /**
   * What the page's canonical URL names: the page itself, the English page
   * of which the page is a copy (plan note N134), or nothing, on a page that
   * no search engine indexes, or whose canonical URL is wrong.
   */
  canonical?: "self" | "copy";
  /** The versions of the page that its hreflang links name, by language, as absolute URLs. */
  alternates: ReadonlyMap<string, string>;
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
  const noindex = isNoindex(file, path);
  const search = sourcePathOf(path) === SEARCH_PATH;
  const source = sourcePathOf(path);
  // FR-PUB-08: a page is in the language of its path.
  const locale = localeOfPath(path);

  if (!/^<!doctype html>/i.test(html.trimStart())) {
    problems.push("the page does not start with <!doctype html>");
  }
  const htmlEl = named("html")[0];
  const lang = htmlEl === undefined ? undefined : attr(htmlEl, "lang");
  if (!lang) {
    problems.push("<html> has no lang");
  } else if (lang !== locale) {
    problems.push(
      `<html> has the lang ${lang}, and the page's path is of ${locale}`,
    );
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

  // FR-PUB-08 AC1: the versions of the page, by language, that its hreflang
  // links name, which checkSite holds reciprocal.
  const alternates = new Map<string, string>();
  for (const el of named("link").filter(
    (l) => attr(l, "rel") === "alternate" && attr(l, "hreflang") !== undefined,
  )) {
    const hreflang = attr(el, "hreflang") as string;
    if (alternates.has(hreflang)) {
      problems.push(`two hreflang links name the version in ${hreflang}`);
    }
    alternates.set(hreflang, attr(el, "href") ?? "");
  }

  // FR-PUB-09: the page names the changelog's feed in its language, where a
  // browser or a feed reader that is given the page finds it.
  const feeds = named("link").filter(
    (l) => attr(l, "rel") === "alternate" && attr(l, "type") === FEED_TYPE,
  );
  if (feeds.length !== 1) {
    problems.push(
      `the page needs one <link rel="alternate" type="${FEED_TYPE}"> to the changelog's feed in ${locale}, ${feedPath(locale)}, and has ${feeds.length}`,
    );
  }

  // NFR-SEO-02: the canonical URL, Open Graph and Twitter card metadata,
  // and JSON-LD.
  let canonicalKind: PageMeta["canonical"];
  const robots = meta("name", "robots").map((el) => attr(el, "content") ?? "");
  if (noindex) {
    if (!robots.some((c) => /\bnoindex\b/.test(c))) {
      problems.push("the page is not noindex");
    }
    if (alternates.size > 0) {
      problems.push(
        "a page that no search engine indexes names versions with hreflang",
      );
    }
  } else {
    if (robots.some((c) => /\bnoindex\b/.test(c))) {
      problems.push("a public page is noindex");
    }
    const canonical = named("link").filter(
      (el) => attr(el, "rel") === "canonical",
    );
    // FR-PUB-08 AC2: a page whose content has no translation into its
    // language shows the English content, and names the English page as
    // its canonical URL (plan note N134).
    const self = origin + path;
    const english = origin + source;
    const href =
      canonical.length === 1 ? attr(canonical[0], "href") : undefined;
    if (href === self) {
      canonicalKind = "self";
    } else if (href === english && locale !== SOURCE) {
      canonicalKind = "copy";
    } else {
      problems.push(
        `the page needs one <link rel="canonical"> to ${self}${locale === SOURCE ? "" : `, or to ${english} as its copy`}`,
      );
    }
    const want = href ?? self;
    if (canonicalKind === "self") {
      if (alternates.get(locale) !== self) {
        problems.push(
          `the page's hreflang links do not name it as the version in ${locale}`,
        );
      }
      if (alternates.get("x-default") !== english) {
        problems.push(
          `the page's hreflang links do not name ${english} as x-default`,
        );
      }
      for (const [hreflang, url] of alternates) {
        const version =
          hreflang === "x-default"
            ? english
            : (LOCALES as readonly string[]).includes(hreflang)
              ? origin +
                localisedPath(source, hreflang as (typeof LOCALES)[number])
              : undefined;
        if (url !== version) {
          problems.push(
            `the hreflang link of ${hreflang} leads to ${url}, which is not the page's version in a language of the site`,
          );
        }
      }
    }
    if (canonicalKind === "copy") {
      if (alternates.size > 0) {
        problems.push(
          "a copy of the English page names versions with hreflang",
        );
      }
      const main = named("main")[0];
      if (
        main === undefined ||
        !elements(main).some((el) => attr(el, "lang") === SOURCE)
      ) {
        problems.push(
          `a copy of the English page marks no content of its <main> as ${SOURCE}`,
        );
      }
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
      problems.push(`og:url is not the canonical URL, ${want}`);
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
    if (source === "/" && !types.includes(HOME_TYPE)) {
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
      // FR-PUB-09: a link that names the feed's type leads to the
      // changelog's feed in the page's language, a file of the site.
      if (
        (el.tagName === "a" || el.tagName === "link") &&
        attr(el, "type") === FEED_TYPE
      ) {
        if (local !== feedPath(locale) || !files.has(local.slice(1))) {
          problems.push(
            `<${el.tagName} ${name}="${url}"> does not lead to the changelog's feed in ${locale}, ${feedPath(locale)}`,
          );
        }
        continue;
      }
      // A link, a form, and the page's canonical URL and versions lead to a
      // page, and a link's anchor to an element of it; anything else names a
      // file.
      const toPage =
        el.tagName === "a" ||
        el.tagName === "form" ||
        (el.tagName === "link" &&
          (attr(el, "rel") === "canonical" || attr(el, "rel") === "alternate"));
      if (toPage) {
        if (!ids.has(pathOnly) && !isToolPath(pathOnly)) {
          problems.push(
            `<${el.tagName} ${name}="${url}"> leads to no page of the site`,
          );
        }
        // FR-PUB-08: a link and a form lead to the pages of the page's own
        // language, but the language switcher's links, which name the
        // language of the page that they lead to.
        if (
          el.tagName !== "link" &&
          attr(el, "hreflang") === undefined &&
          ids.has(pathOnly) &&
          localeOfPath(pathOnly) !== locale
        ) {
          problems.push(
            `<${el.tagName} ${name}="${url}"> leads to a page of ${localeOfPath(pathOnly)}, not to its version in ${locale}`,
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

  // FR-PUB-08: the language switcher, a link to the page's version in each
  // other language, which names its language, at the same path, or to that
  // language's home page from a page of a path that the site does not have.
  const switches = named("a").filter((a) => attr(a, "hreflang") !== undefined);
  for (const other of LOCALES.filter((l) => l !== locale)) {
    const want = localisedPath(NOT_FOUND_PAGES.has(file) ? "/" : source, other);
    const to = switches.filter((a) => attr(a, "hreflang") === other);
    if (
      to.length !== 1 ||
      attr(to[0], "href") !== want ||
      attr(to[0], "lang") !== other
    ) {
      problems.push(
        `the page needs one link to its version in ${other}, ${want}, with the hreflang and the lang ${other}`,
      );
    }
  }
  for (const a of switches) {
    const hreflang = attr(a, "hreflang") as string;
    if (
      hreflang === locale ||
      !(LOCALES as readonly string[]).includes(hreflang)
    ) {
      problems.push(
        `a link names the language ${hreflang}, which is not another language of the site`,
      );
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
  return {
    meta: {
      file,
      path,
      title,
      description,
      lang: lang ?? "",
      canonical: canonicalKind,
      alternates,
    },
    problems,
  };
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
      .filter((f) => !NOT_FOUND_PAGES.has(f))
      .map((f) => [pagePath(f), idsOf(html.get(f) as string)]),
  );
  // The server's own routes keep their paths, which no file of the site may
  // take: the home page is served at /, the not-found pages at no path of
  // their own, and the files of _astro/ under /_astro/.
  for (const file of files) {
    if (
      file === "index.html" ||
      NOT_FOUND_PAGES.has(file) ||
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
  for (const file of NOT_FOUND_PAGES) {
    if (!files.has(file)) {
      add(file, "the site has no page for a path that it does not have");
    }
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
  const byPath = new Map(metas.map((m) => [m.path, m]));
  // FR-PUB-08: every page has its version in each language of the site, at
  // its path in the language's directory, which its language switcher
  // leads to: a translation, or a copy of the English page, so that no
  // version is missing or empty (AC2).
  for (const meta of metas) {
    if (NOT_FOUND_PAGES.has(meta.file)) {
      continue;
    }
    for (const locale of LOCALES) {
      const version = localisedPath(sourcePathOf(meta.path), locale);
      if (!ids.has(version)) {
        add(meta.file, `the page has no version in ${locale}, at ${version}`);
      }
    }
  }
  // FR-PUB-08 AC1: the versions that a page names with hreflang name it,
  // and each other, alike, and every version of the page that is written in
  // its language, and no copy of the English page (AC2), which names the
  // English page, a public page, as its canonical URL.
  const same = (
    a: ReadonlyMap<string, string>,
    b: ReadonlyMap<string, string>,
  ) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
  for (const meta of metas) {
    if (meta.canonical === "copy") {
      const english = byPath.get(sourcePathOf(meta.path));
      if (english?.canonical !== "self") {
        add(
          meta.file,
          `the page is a copy of ${sourcePathOf(meta.path)}, which is no public page of the site`,
        );
      }
      continue;
    }
    if (meta.canonical !== "self") {
      continue;
    }
    for (const locale of LOCALES) {
      const path = localisedPath(sourcePathOf(meta.path), locale);
      const version = byPath.get(path);
      if (
        version?.canonical === "self" &&
        meta.alternates.get(locale) !== origin + path
      ) {
        add(
          meta.file,
          `the page's hreflang links do not name its version in ${locale}, ${path}`,
        );
      } else if (version?.canonical !== "self" && meta.alternates.has(locale)) {
        add(
          meta.file,
          `the page's hreflang links name a version in ${locale}, which is not written in ${locale}`,
        );
      }
    }
    // Each version once, though x-default and English name the same.
    for (const url of new Set(meta.alternates.values())) {
      const version = url.startsWith(origin)
        ? byPath.get(url.slice(origin.length))
        : undefined;
      if (version?.canonical !== "self") {
        continue;
      }
      for (const [hreflang, to] of meta.alternates) {
        if (
          to === url &&
          hreflang !== "x-default" &&
          version.lang !== hreflang
        ) {
          add(
            meta.file,
            `the hreflang link of ${hreflang} leads to a page in ${version.lang}`,
          );
        }
      }
      if (!same(version.alternates, meta.alternates)) {
        add(
          meta.file,
          `the page's hreflang links are not those of its version ${version.path}`,
        );
      }
    }
  }

  // The pages that the sitemap lists: every public page that is its own
  // canonical URL.
  const pages = new Set(
    metas.filter((m) => m.canonical === "self").map((m) => m.path),
  );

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

/** The changelog's element of a release, whose attribute names its version. */
const releaseRE = /\bdata-release="([^"]*)"/g;

/** An entry of a feed, as feed.ts writes it. */
const entryRE = /<entry\b[^>]*>([\s\S]*?)<\/entry>/g;

/** An atom:link of a feed, as feed.ts writes it, with its attributes. */
const linkRE = /<link\b([^>]*?)\/?>/g;

/** An attribute of an element of a feed, in double quotes. */
const attributeRE = /([\w:.-]+)="([^"]*)"/g;

/** Returns text, of an element or an attribute of a feed, unescaped. */
function unescapeXML(text: string): string {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

/** Returns the attributes of an element's start tag, by name. */
function attributesOf(tag: string): Map<string, string> {
  return new Map(
    [...tag.matchAll(attributeRE)].map((m) => [m[1], unescapeXML(m[2])]),
  );
}

/** Returns the atom:link elements of xml, part of a feed, by their attributes. */
function linksOf(xml: string): Map<string, string>[] {
  return [...xml.matchAll(linkRE)].map((m) => attributesOf(m[1]));
}

/** Returns the text of the first element of xml, part of a feed, that is named name. */
function textOf(xml: string, name: string): string | undefined {
  const m = new RegExp(`<${name}\\b[^>]*>([^<]*)</${name}>`).exec(xml);
  return m === null ? undefined : unescapeXML(m[1]);
}

/**
 * Checks the changelog's feeds of the site that a build wrote to dir, whose
 * absolute URLs start with origin (PRD FR-PUB-09, plan note N135), and
 * returns their problems, or none: the feed in each language of the site,
 * at its path (feedPath), which validates against Atom's schema, RFC 4287's
 * (AC1, atom.ts), is in its language, names itself and the changelog in
 * its language, and has an entry of each release that the changelog lists,
 * in the changelog's order, newest first, each with an id of its own and a
 * link to the release on the changelog (AC2). A feed that does not
 * validate is not read further.
 */
export async function checkFeeds(
  dir: string,
  origin: string,
): Promise<Problem[]> {
  const problems: Problem[] = [];
  for (const locale of LOCALES) {
    const file = feedPath(locale).slice(1);
    const add = (message: string) => problems.push({ file, message });
    const feedFile = join(dir, file);
    if (!existsSync(feedFile) || !statSync(feedFile).isFile()) {
      add(`the site has no feed of its changelog in ${locale}`);
      continue;
    }
    const xml = readFileSync(feedFile, "utf8");
    const invalid = await validateAtom(xml);
    for (const message of invalid) {
      add(`the feed does not validate against Atom's schema: ${message}`);
    }
    if (invalid.length > 0) {
      continue;
    }
    const lang = /<feed\b[^>]*\sxml:lang="([^"]*)"/.exec(xml)?.[1];
    if (lang !== locale) {
      add(`the feed's xml:lang is ${lang ?? "missing"}, not ${locale}`);
    }
    const self = origin + feedPath(locale);
    const page = localisedPath(CHANGELOG_PATH, locale);
    const head = xml.replace(entryRE, "");
    if (textOf(head, "id") !== self) {
      add(`the feed's id is not its URL, ${self}`);
    }
    const links = linksOf(head);
    const selves = links.filter((l) => l.get("rel") === "self");
    if (
      selves.length !== 1 ||
      selves[0].get("href") !== self ||
      selves[0].get("type") !== FEED_TYPE
    ) {
      add(
        `the feed needs one link to itself, ${self}, of the type ${FEED_TYPE}`,
      );
    }
    const pages = links.filter(
      (l) => l.get("rel") === "alternate" && l.get("type") === "text/html",
    );
    if (pages.length !== 1 || pages[0].get("href") !== origin + page) {
      add(
        `the feed needs one alternate link to the changelog, ${origin + page}`,
      );
    }
    const pageFile = join(dir, `${page.slice(1)}.html`);
    if (!existsSync(pageFile)) {
      add(`the feed's changelog, ${page}, is no page of the site`);
      continue;
    }
    // AC2: an entry of each release that the changelog lists, in its order.
    const releases = [
      ...readFileSync(pageFile, "utf8").matchAll(releaseRE),
    ].map((m) => `${origin}${page}#${releaseAnchor(unescapeXML(m[1]))}`);
    const entries = [...xml.matchAll(entryRE)].map((m) => m[1]);
    const linked = entries.map(
      (e) =>
        linksOf(e)
          .find(
            (l) =>
              l.get("rel") === "alternate" && l.get("type") === "text/html",
          )
          ?.get("href") ?? "",
    );
    if (
      linked.length !== releases.length ||
      linked.some((url, i) => url !== releases[i])
    ) {
      add(
        `the feed's entries link to ${JSON.stringify(linked)}, not to the releases that ${page} lists, in its order, ${JSON.stringify(releases)}`,
      );
    }
    const ids = entries.map((e) => textOf(e, "id"));
    if (new Set(ids).size !== ids.length) {
      add("two of the feed's entries have the same id");
    }
  }
  return problems;
}
