// The site's pages and the paths that the server serves them at.

/** Returns the path that the page src/pages/name, as ./pages/legal/licence.astro, is served at. */
export function routeOf(file: string): string {
  const route = file.replace(/^\.\/pages/, "").replace(/\.astro$/, "");
  return route === "/index" ? "/" : route.replace(/\/index$/, "");
}

/** The path of the page that a server answers a path that no page has with. */
export const NOT_FOUND_ROUTE = "/404";

/** The paths of the public pages, sorted: every page but the not-found page. */
export function publicPaths(): string[] {
  return Object.keys(import.meta.glob("./pages/**/*.astro"))
    .map(routeOf)
    .filter((path) => path !== NOT_FOUND_ROUTE)
    .sort();
}
