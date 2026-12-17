// The site's pages and the paths that the server serves them at.

import { DOCS_PATH, docsPage, SEARCH_PATH } from "./docs.ts";
import { archives, currentPaths, docsLanguages } from "./docs-nav.ts";
import {
  LOCALES,
  type Locale,
  localeOfPath,
  localisedPath,
  SOURCE,
} from "./locales.ts";

/** Returns the path that the page src/pages/name, as ./pages/legal/licence.astro, is served at. */
export function routeOf(file: string): string {
  const route = file.replace(/^\.\/pages/, "").replace(/\.astro$/, "");
  return route === "/index" ? "/" : route.replace(/\/index$/, "");
}

/** The path of the page that a server answers a path that no page has with. */
export const NOT_FOUND_ROUTE = "/404";

/** Returns whether the English page at path is one of the documentation's. */
function isDocs(path: string): boolean {
  return path === DOCS_PATH || path.startsWith(`${DOCS_PATH}/`);
}

/**
 * Returns the languages that the English page at path is written in, as its
 * versions in the other languages are (PRD FR-PUB-08): every language for a
 * page of the site's own, whose text the catalog writes, and for a page of
 * the documentation those of docsLanguages.
 */
export async function pageLanguages(path: string): Promise<Locale[]> {
  return isDocs(path) ? docsLanguages(docsPage(path)) : [...LOCALES];
}

/**
 * Returns the paths of the public pages, sorted: every page of a file of
 * pages/ but the not-found page and the search page, which no search engine
 * indexes, and the documentation's pages, of its collection, its generated
 * references, and its archives, which pages of parameters make, in English,
 * and each in every other language that it is written in (pageLanguages):
 * the version of a page that shows the English content of a page that has no
 * translation is that page's copy, which no search engine needs (plan note
 * N134).
 */
export async function publicPaths(): Promise<string[]> {
  const fixed = Object.keys(import.meta.glob("./pages/**/*.astro"))
    .filter((file) => !file.includes("["))
    .map(routeOf)
    .filter(
      (path) =>
        localeOfPath(path) === SOURCE &&
        path !== NOT_FOUND_ROUTE &&
        path !== SEARCH_PATH,
    );
  const docs = [...(await currentPaths())].map((p) =>
    p === "" ? DOCS_PATH : `${DOCS_PATH}/${p}`,
  );
  const archived = archives().flatMap((a) =>
    a.pages.map(
      (p) => `${DOCS_PATH}/${a.version}${p.path === "" ? "" : `/${p.path}`}`,
    ),
  );
  const english = [...new Set([...fixed, ...docs, ...archived])];
  const localised: string[] = [];
  for (const path of english) {
    for (const locale of await pageLanguages(path)) {
      if (locale !== SOURCE) {
        localised.push(localisedPath(path, locale));
      }
    }
  }
  return [...english, ...localised].sort();
}
