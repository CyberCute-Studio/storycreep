// The site's pages and the paths that the server serves them at.

import { DOCS_PATH, SEARCH_PATH } from "./docs.ts";
import { archives, currentPaths } from "./docs-nav.ts";

/** Returns the path that the page src/pages/name, as ./pages/legal/licence.astro, is served at. */
export function routeOf(file: string): string {
  const route = file.replace(/^\.\/pages/, "").replace(/\.astro$/, "");
  return route === "/index" ? "/" : route.replace(/\/index$/, "");
}

/** The path of the page that a server answers a path that no page has with. */
export const NOT_FOUND_ROUTE = "/404";

/**
 * Returns the paths of the public pages, sorted: every page of a file of
 * pages/ but the not-found page and the search page, which no search engine
 * indexes, and the documentation's pages, of its collection, its generated
 * references, and its archives, which pages of parameters make.
 */
export async function publicPaths(): Promise<string[]> {
  const fixed = Object.keys(import.meta.glob("./pages/**/*.astro"))
    .filter((file) => !file.includes("["))
    .map(routeOf)
    .filter((path) => path !== NOT_FOUND_ROUTE && path !== SEARCH_PATH);
  const docs = [...(await currentPaths())].map((p) =>
    p === "" ? DOCS_PATH : `${DOCS_PATH}/${p}`,
  );
  const archived = archives().flatMap((a) =>
    a.pages.map(
      (p) => `${DOCS_PATH}/${a.version}${p.path === "" ? "" : `/${p.path}`}`,
    ),
  );
  return [...new Set([...fixed, ...docs, ...archived])].sort();
}
