// The documentation of earlier releases (PRD FR-PUB-06, plan note N116):
// at each release, `pnpm --filter @storycreep/site docs:version`
// (scripts/docs-version.ts) archives each page of the documentation that the
// build wrote, as the body of its article in HTML, with its title, its
// description, and its place in the navigation, under
// docs-versions/<major>.<minor>/, in place of an earlier patch release's,
// which the repository keeps; every later build serves each archive at
// /docs/<major>.<minor>/, in the frame of its own pages, so that an archive
// needs neither the sources nor the templates of its release, and the image
// builds it without a Git history. A build of a release leaves out the
// archive of its own minor version, whose pages are /docs, and those of later
// ones.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { type DefaultTreeAdapterMap, parse, serialize } from "parse5";
import { isToolPath, pagePath, siteFiles } from "./check.ts";
import {
  DOCS_PATH,
  docsPage,
  SEARCH_PAGE,
  SEARCH_PATH,
  SECTIONS,
  type Section,
} from "./docs.ts";
import { RELEASE_RE } from "./settings.ts";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

/** The variable that names the directory of the archives, as the tests' builds do. */
export const ARCHIVES_VARIABLE = "STORYCREEP_SITE_DOCS_VERSIONS";

/** The file of an archive that describes its pages. */
export const MANIFEST = "manifest.json";

/** The archives' own description, which is no archive. */
const README = "README.md";

/**
 * The files that macOS's Finder and Windows's Explorer leave in a directory
 * that they show, which .gitignore keeps out of the repository, and which
 * are no archive.
 */
const SYSTEM_FILES: ReadonlySet<string> = new Set([".DS_Store", "Thumbs.db"]);

/** A minor version, as an archive is named after: 1.2. */
const minorRE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/**
 * The value of an archived page's attribute, or the current documentation's,
 * by which the search finds the pages of one version (Pagefind's filter).
 */
export const CURRENT_VERSION = "current";

/** A page of an archive. */
export interface ArchivedPage {
  /** The page's path under /docs, as reference/configuration, or "" for the home page. */
  path: string;
  title: string;
  description: string;
  /** The page's section and order in the navigation, if it is listed there. */
  section?: Section;
  order?: number;
}

/** The archive of a minor release's documentation. */
export interface Archive {
  /** The minor version, as 1.2, which the archive's pages are served under. */
  version: string;
  /** The release whose build the archive was made of, as 1.2.0. */
  release: string;
  pages: ArchivedPage[];
  /** The archive's directory. */
  dir: string;
}

/** Returns the minor version of a release, as 1.2 of 1.2.3-rc.1. */
export function minorOf(release: string): string {
  const m = RELEASE_RE.exec(release);
  if (m === null) {
    throw new Error(
      `${JSON.stringify(release)} is not a release's version, as 1.2.0`,
    );
  }
  return `${m[1]}.${m[2]}`;
}

/**
 * The repository's root directory, which astro.config.ts defines, as the
 * pages that read it are bundled where a path relative to this file would
 * not lead to it.
 */
declare const __STORYCREEP_REPOSITORY__: string;

/** Returns the value of the variable name of env, or undefined if it is not set or empty. */
function read(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

/** Returns the directory of the archives that env names, or else the site's, docs-versions. */
export function archivesDir(env: NodeJS.ProcessEnv = process.env): string {
  return (
    read(env, ARCHIVES_VARIABLE) ??
    join(__STORYCREEP_REPOSITORY__, "web", "site", "docs-versions")
  );
}

/** Returns the file of an archive's page, under the archive's pages/. */
export function pageFile(path: string): string {
  return `pages/${path === "" ? "index" : path}.html`;
}

/** Compares two minor versions, the newest first. */
function newestFirst(a: string, b: string): number {
  const [am, an] = a.split(".").map(Number);
  const [bm, bn] = b.split(".").map(Number);
  return bm - am || bn - an;
}

/**
 * Compares two pre-releases' identifiers, as rc.1, by Semantic Versioning's
 * precedence: identifier by identifier, numbers by their values and before
 * words, which compare in ASCII order, and a shorter list before a longer
 * one that it starts.
 */
function comparePreRelease(a: string, b: string): number {
  const as = a.split(".");
  const bs = b.split(".");
  for (let i = 0; i < Math.min(as.length, bs.length); i++) {
    const an = /^\d+$/.test(as[i]);
    const bn = /^\d+$/.test(bs[i]);
    if (an && bn) {
      const d = Number(as[i]) - Number(bs[i]);
      if (d !== 0) {
        return d;
      }
    } else if (an !== bn) {
      return an ? -1 : 1;
    } else if (as[i] !== bs[i]) {
      return as[i] < bs[i] ? -1 : 1;
    }
  }
  return as.length - bs.length;
}

/**
 * Reports whether release a is later than release b, by Semantic
 * Versioning's precedence: of a later major, minor, or patch version, or of
 * one version, b a pre-release and a not, as 1.2.0 is later than
 * 1.2.0-rc.1, or both pre-releases and a's later.
 */
function isLaterRelease(a: string, b: string): boolean {
  const pa = RELEASE_RE.exec(a);
  const pb = RELEASE_RE.exec(b);
  if (pa === null || pb === null) {
    return false;
  }
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) {
      return d > 0;
    }
  }
  const preA = a.indexOf("-") === -1 ? undefined : a.slice(a.indexOf("-") + 1);
  const preB = b.indexOf("-") === -1 ? undefined : b.slice(b.indexOf("-") + 1);
  if (preA === undefined || preB === undefined) {
    return preA === undefined && preB !== undefined;
  }
  return comparePreRelease(preA, preB) > 0;
}

/** A page's path under /docs, as an archive's manifest may list it. */
const archivedPathRE = /^(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/;

/**
 * Reports whether a manifest's page is one that an archive may list: its
 * path of lowercase letters, digits, and hyphens, its title and its
 * description, and, if it is listed in the navigation, its section one of
 * the navigation's and its order an integer. readArchives and archiveDocs
 * both check each page so, so that an archive that docs:version writes is
 * one that a build serves.
 */
function isArchivablePage(page: Partial<ArchivedPage>): boolean {
  return (
    typeof page.path === "string" &&
    archivedPathRE.test(page.path) &&
    !!page.title &&
    !!page.description &&
    (page.section === undefined
      ? page.order === undefined
      : SECTIONS.includes(page.section) && Number.isInteger(page.order))
  );
}

/**
 * Reads the archives of dir, the newest first. It throws an error that
 * names the file of an archive that is not one, which fails the build,
 * rather than leave its pages off the site.
 */
export function readArchives(dir: string): Archive[] {
  if (!existsSync(dir)) {
    return [];
  }
  const archives: Archive[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.isFile() &&
      (entry.name === README || SYSTEM_FILES.has(entry.name))
    ) {
      continue;
    }
    const where = join(dir, entry.name);
    if (!entry.isDirectory() || !minorRE.test(entry.name)) {
      throw new Error(
        `${where}: an archive is a directory named after its minor version, as 1.2`,
      );
    }
    const manifest = JSON.parse(
      readFileSync(join(where, MANIFEST), "utf8"),
    ) as Partial<Archive>;
    if (
      manifest.version !== entry.name ||
      typeof manifest.release !== "string" ||
      minorOf(manifest.release) !== entry.name
    ) {
      throw new Error(
        `${where}: its ${MANIFEST} is not of the version ${entry.name}`,
      );
    }
    if (
      !Array.isArray(manifest.pages) ||
      !manifest.pages.some((p) => p.path === "")
    ) {
      throw new Error(`${where}: its ${MANIFEST} lists no home page`);
    }
    const listed = new Set<string>();
    for (const page of manifest.pages) {
      if (
        !isArchivablePage(page) ||
        listed.has(page.path) ||
        !existsSync(join(where, pageFile(page.path)))
      ) {
        throw new Error(
          `${where}: its page ${JSON.stringify(page.path)} is not one that it holds, or is listed twice`,
        );
      }
      listed.add(page.path);
    }
    archives.push({
      version: entry.name,
      release: manifest.release,
      pages: manifest.pages,
      dir: where,
    });
  }
  return archives.sort((a, b) => newestFirst(a.version, b.version));
}

/**
 * Returns the archives that a build of the release (undefined for a
 * development build) serves: every one of a minor version before its own,
 * and neither its own, whose pages are /docs, nor a later one, which is no
 * earlier release of it.
 */
export function servedArchives(
  archives: Archive[],
  release: string | undefined,
): Archive[] {
  if (release === undefined) {
    return archives;
  }
  const own = minorOf(release);
  // newestFirst(own, a) is negative of an archive older than own.
  return archives.filter((a) => newestFirst(own, a.version) < 0);
}

/**
 * The address that an archived page's links to the repository on GitHub are
 * archived at, which a build that serves the archive replaces with its own
 * repository's, so that they lead where the build's settings say, as the
 * current pages' links do (PRD FR-PUB-01 AC4). The .invalid top-level
 * domain never resolves (RFC 2606).
 */
export const ARCHIVED_REPOSITORY = "https://repository.storycreep.invalid";

/**
 * Returns the archived page's body, as HTML, with its links to the
 * repository leading to repository, the build's (settings.ts).
 */
export function readArchivedPage(
  archive: Archive,
  page: ArchivedPage,
  repository: string,
): string {
  const base = repository.replace(/\/+$/, "");
  // A function, so that a $& or a $' in the address is not read as a
  // pattern of the replacement.
  return readFileSync(
    join(archive.dir, pageFile(page.path)),
    "utf8",
  ).replaceAll(ARCHIVED_REPOSITORY, () => base);
}

/**
 * Returns href, a link of a page of a build whose repository is repository,
 * as an archive keeps it: at ARCHIVED_REPOSITORY if it leads to the
 * repository or to a page of it.
 */
function archivedRepositoryHref(href: string, repository: string): string {
  const base = repository.replace(/\/+$/, "");
  const rest = href.startsWith(base) ? href.slice(base.length) : undefined;
  return rest !== undefined && (rest === "" || /^[/?#]/.test(rest))
    ? ARCHIVED_REPOSITORY + rest
    : href;
}

function isElement(node: Node): node is Element {
  return "tagName" in node;
}

function attr(el: Element, name: string): string | undefined {
  return el.attrs.find((a) => a.name === name)?.value;
}

/** Returns the first element of node's tree for which match holds. */
function find(
  node: Node,
  match: (el: Element) => boolean,
): Element | undefined {
  if (isElement(node) && match(node)) {
    return node;
  }
  for (const child of "childNodes" in node ? node.childNodes : []) {
    const found = find(child, match);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** Calls visit with each element of node's tree. */
function eachElement(node: Node, visit: (el: Element) => void): void {
  if (isElement(node)) {
    visit(node);
  }
  for (const child of "childNodes" in node ? node.childNodes : []) {
    eachElement(child, visit);
  }
}

/** A URL with a scheme, as https: or mailto:. */
const schemeRE = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Returns the link of an archived page of the version: a link to a page of
 * the documentation leads to the archive's page of it, and one to the
 * search page, to the tool, as its demo, which every build's check takes, to
 * another site, or to an element of the page stays as it is. It returns
 * undefined of a link to any other path of the site, as to a page that is
 * not the documentation's, which a later build, whose check reads the
 * archive's links, may no longer have, while the archive is never edited.
 */
function archivedHref(
  href: string,
  version: string,
  pages: ReadonlySet<string>,
): string | undefined {
  if (href.startsWith("#") || schemeRE.test(href)) {
    return href;
  }
  const at = href.search(/[?#]/);
  const path = at === -1 ? href : href.slice(0, at);
  const rest = at === -1 ? "" : href.slice(at);
  if (path === SEARCH_PATH || isToolPath(path)) {
    return href;
  }
  if (path !== DOCS_PATH && !path.startsWith(`${DOCS_PATH}/`)) {
    return undefined;
  }
  const page = docsPage(path);
  return pages.has(page)
    ? `${DOCS_PATH}/${version}${page === "" ? "" : `/${page}`}${rest}`
    : undefined;
}

/**
 * Archives the documentation of the site that a build of the release wrote
 * to site into the archive of the release's minor version under dir,
 * replacing an archive of that version, as of an earlier patch release, and
 * returns it. Each page of the documentation but the search page and the
 * archived pages is archived: the body of its article, whose links to pages
 * of the documentation lead to the archive's, with its title, its
 * description, and its place in the navigation, which its article's
 * attributes give (layouts/Docs.astro); its links to repository, the
 * repository that the build's settings named, are kept at
 * ARCHIVED_REPOSITORY. It throws an error, and leaves dir as it was, if a
 * page cannot be archived, as one with an image or with a link to a page of
 * the site that the archive does not hold, or if dir holds the archive of a
 * later release, of a later minor version or of a later patch of its own,
 * which a build of the release's own commit would not have.
 */
export function archiveDocs(
  site: string,
  release: string,
  dir: string,
  repository: string,
): Archive {
  const version = minorOf(release);
  const where = join(dir, version);
  const read = siteFiles(site)
    .filter(
      (f) =>
        (f === "docs.html" || f.startsWith("docs/")) &&
        f.endsWith(".html") &&
        f !== SEARCH_PAGE,
    )
    .map((file) => ({
      file,
      doc: parse(readFileSync(join(site, file), "utf8")),
    }))
    .map(({ file, doc }) => ({
      file,
      doc,
      article: find(doc, (el) => attr(el, "data-docs-version") !== undefined),
    }))
    .filter(
      ({ article }) =>
        article !== undefined &&
        attr(article, "data-docs-version") === CURRENT_VERSION,
    );
  const pages = new Set(read.map(({ file }) => docsPage(pagePath(file))));
  if (!pages.has("")) {
    throw new Error(`${site} has no documentation to archive`);
  }
  // Every page is read and checked before the archive of the version is
  // replaced, so that a page that cannot be archived leaves it as it was.
  const archived: ArchivedPage[] = [];
  const bodies = new Map<string, string>();
  for (const { file, doc, article } of read) {
    const path = docsPage(pagePath(file));
    const body = find(
      article as Element,
      (el) => attr(el, "data-docs-body") !== undefined,
    );
    const title = attr(article as Element, "data-docs-title");
    const description = find(
      doc,
      (el) => el.tagName === "meta" && attr(el, "name") === "description",
    );
    if (body === undefined || !title || description === undefined) {
      throw new Error(
        `${file}: the page has no body, title, or description of the documentation`,
      );
    }
    eachElement(body, (el) => {
      if (
        el.tagName === "img" ||
        el.tagName === "picture" ||
        el.tagName === "script"
      ) {
        throw new Error(
          `${file}: an archived page can hold no <${el.tagName}>`,
        );
      }
      for (const a of el.attrs) {
        if (a.name === "href") {
          const href = archivedHref(a.value, version, pages);
          if (href === undefined) {
            throw new Error(
              `${file}: the link ${a.value} leads to a page of the site that the archive does not hold, which a later build may not have; an archived page links only to the documentation's pages, to the search page, to the tool, and to other sites`,
            );
          }
          a.value = archivedRepositoryHref(href, repository);
        }
      }
    });
    const section = attr(article as Element, "data-docs-section") as
      | Section
      | undefined;
    const order = attr(article as Element, "data-docs-order");
    const page: ArchivedPage = {
      path,
      title,
      description: attr(description, "content") ?? "",
      ...(section !== undefined && order !== undefined
        ? { section, order: Number(order) }
        : {}),
    };
    if (!isArchivablePage(page)) {
      throw new Error(
        `${file}: an archive cannot list the page ${JSON.stringify(path)}, whose path must be of lowercase letters, digits, and hyphens, with a description, and with a section of the navigation if it has one`,
      );
    }
    archived.push(page);
    bodies.set(path, `${serialize(body).trim()}\n`);
  }
  // A checkout that holds the archive of a later release, of a later minor
  // version or a later patch of the release's own, is not the release's
  // own, whose documentation the build would not be.
  const later = readArchives(dir).find((a) =>
    isLaterRelease(a.release, release),
  );
  if (later !== undefined) {
    throw new Error(
      `${dir} holds the archive of ${later.release}, which is later than ${release}: archive a release at its own commit`,
    );
  }
  rmSync(where, { recursive: true, force: true });
  for (const [path, body] of bodies) {
    const out = join(where, pageFile(path));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, body);
  }
  archived.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const manifest = { version, release, pages: archived };
  writeFileSync(
    join(where, MANIFEST),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return { ...manifest, dir: where };
}
