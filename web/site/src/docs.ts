// The documentation, /docs (PRD FR-PUB-06, plan note N116): the pages of
// the content collection docs (content.config.ts), written for the site or
// generated, as the expression language's reference is from the server's
// package (server/internal/expr), the documents of the repository that the
// collection shows as pages, the references that the build generates from
// the OpenAPI document and the JSON Schemas (reference/), the search page,
// and the docs of earlier releases, which versions.ts reads.

import { posix } from "node:path";
import { type Locale, SOURCE } from "./locales.ts";

/** The path of the documentation's home page. */
export const DOCS_PATH = "/docs";

/**
 * The path of the search page, the one page of the site that runs a script
 * (PRD FR-PUB-06 AC2, plan note N116), which the server serves with a
 * Content-Security-Policy of its own (searchPolicy, in
 * server/internal/httpserver/site.go), and which no search engine indexes.
 */
export const SEARCH_PATH = "/docs/search";

/** The file that the build writes the search page to, as check.ts reads it. */
export const SEARCH_PAGE = "docs/search.html";

/** The directory of the search's index, which Pagefind writes (pagefind.ts). */
export const SEARCH_INDEX_DIR = "pagefind";

/**
 * The sections of the documentation's navigation, in their order. A page
 * of the collection names its section, and its order in it, in its
 * frontmatter. An archive of the documentation (versions.ts) lists its
 * pages' sections by these names, and is never edited, and the build fails
 * on an archive that names a section that is not here: a section that an
 * archive names stays, though no current page is in it.
 */
export const SECTIONS = [
  "start",
  "run",
  "write",
  "godot",
  "reference",
] as const;

/** A section of the documentation's navigation. */
export type Section = (typeof SECTIONS)[number];

/** The directory of the collection's pages, from the repository's root. */
export const CONTENT_DIR = "web/site/src/content/docs";

/**
 * The collection of the translations of the collection's pages into each
 * language of the site but English (content.config.ts), as docs-cs, whose
 * page of a path translates the English page of that path, and its
 * directory, beside the English pages', so that a relative link of a page
 * leads to the same file of the repository from either directory
 * (repository-links.ts). A page that has no translation shows the English
 * in the frame of its language (plan note N134).
 */
export const TRANSLATIONS = {
  cs: { collection: "docs-cs", dir: "web/site/src/content/docs-cs" },
} as const satisfies Record<Exclude<Locale, typeof SOURCE>, unknown>;

/** Returns the language of the page of the collections whose file is file, a path of the repository, or undefined if it is none. */
export function localeOfContent(file: string): Locale | undefined {
  if (file.startsWith(`${CONTENT_DIR}/`)) {
    return SOURCE;
  }
  for (const [locale, { dir }] of Object.entries(TRANSLATIONS)) {
    if (file.startsWith(`${dir}/`)) {
      return locale as Locale;
    }
  }
  return undefined;
}

/**
 * The documents of the repository that the collection shows as pages, by
 * their paths in the repository, with the path of each page under /docs,
 * which an MDX page of the collection imports, so that the document has one
 * source that GitHub and the site both show: a link of one of them to
 * another leads to its page, and to any other file of the repository to the
 * file on GitHub (repositoryLinks, in repository-links.ts).
 */
export const REPOSITORY_DOCUMENTS: Readonly<Record<string, string>> = {
  "deploy/README.md": "self-hosting",
  "godot/addons/storycreep/README.md": "godot",
  "docs/configuration.md": "reference/configuration",
  "docs/error-codes.md": "reference/error-codes",
};

/**
 * Returns the path of the documentation's page of the file of the
 * repository, file, with slashes, or undefined if no page shows it: a
 * document of REPOSITORY_DOCUMENTS, or a page of the collection, whose path
 * is its file's in the collection's directory without its extension.
 */
export function docsPathOf(file: string): string | undefined {
  const page = REPOSITORY_DOCUMENTS[file];
  if (page !== undefined) {
    return `${DOCS_PATH}/${page}`;
  }
  const inCollection = posix.relative(CONTENT_DIR, file);
  if (
    !inCollection.startsWith("..") &&
    !posix.isAbsolute(inCollection) &&
    /\.mdx?$/.test(inCollection)
  ) {
    return `${DOCS_PATH}/${inCollection.replace(/\.mdx?$/, "")}`;
  }
  return undefined;
}

/** Returns the path under /docs of the page path, as docs/x of /docs/x. */
export function docsPage(path: string): string {
  return path === DOCS_PATH ? "" : path.slice(DOCS_PATH.length + 1);
}
