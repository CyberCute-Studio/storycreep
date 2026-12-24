// The site's languages (PRD FR-PUB-08, plan note N134): the site is written
// in English, at its own paths, and in each other language of LOCALES under
// a directory of its tag, as Czech under /cs, where every page of the site
// has its version (pages/cs/). A page tells its language by its path, and
// the links of its body to the site's pages lead to those of its language
// (localiseLinks). The messages of each language are i18n.ts's; this module
// reads no catalog, so that the build's check (check.ts) and the scripts
// that Node runs as they are can read it.

import { type DefaultTreeAdapterMap, parseFragment, serialize } from "parse5";

type Node = DefaultTreeAdapterMap["node"];

/**
 * The languages that the site is written in, English first, by their BCP 47
 * tags, each of which but English has a catalog of the site's messages
 * (web/shared/i18n), and a directory of pages (pages/cs/). The server serves
 * each but English's not-found page under its directory (siteLanguages, in
 * server/internal/httpserver/site.go, which TestSiteLanguages holds to this).
 */
export const LOCALES = ["en", "cs"] as const;

/** A language of the site. */
export type Locale = (typeof LOCALES)[number];

/**
 * The language of the site's own paths, and of the content that has no
 * translation: the catalogs' source locale, as i18n.test.ts checks.
 */
export const SOURCE = "en" satisfies Locale;

/** Returns the directory of locale's pages, as /cs, or "" for English. */
function prefixOf(locale: Locale): string {
  return locale === SOURCE ? "" : `/${locale}`;
}

/**
 * Returns the language of the page at path, a path of the site as the server
 * serves it, or as Astro names a page that it builds, with .html.
 */
export function localeOfPath(path: string): Locale {
  const page = path.replace(/\.html$/, "");
  for (const locale of LOCALES) {
    const prefix = prefixOf(locale);
    if (prefix !== "" && (page === prefix || page.startsWith(`${prefix}/`))) {
      return locale;
    }
  }
  return SOURCE;
}

/**
 * Returns the path of the English page whose version path is, a path as
 * localeOfPath reads it, as the server serves that page, as /features of
 * /cs/features and of /cs/features.html.
 */
export function sourcePathOf(path: string): string {
  const page = path.replace(/\.html$/, "");
  const prefix = prefixOf(localeOfPath(page));
  return page.slice(prefix.length) || "/";
}

/** Returns the path of the version in locale of the English page at path, as /cs/features of /features. */
export function localisedPath(path: string, locale: Locale): string {
  const prefix = prefixOf(locale);
  return prefix === "" ? path : path === "/" ? prefix : prefix + path;
}

/**
 * The paths of the server's own routes, which have no version in another
 * language: the tool, its sign-in, the demo, the API, and the health and
 * version checks.
 */
const serverPathRE =
  /^\/(?:login|demo|healthz|readyz|version|(?:app|api)(?:\/.*)?)$/;

/**
 * Returns the address in locale of a link of a page of locale to url: the
 * version in locale of a page of the site, with the link's query and
 * anchor, or else url, as an address outside the site, an anchor of the
 * page, a file of the site, as /favicon.svg, whose name has an extension,
 * which a page's path, as an archive's /docs/1.2, does not, or a route of
 * the server's own.
 */
export function localisedLink(url: string, locale: Locale): string {
  if (locale === SOURCE || !url.startsWith("/") || url.startsWith("//")) {
    return url;
  }
  const end = url.search(/[?#]/);
  const path = end === -1 ? url : url.slice(0, end);
  if (
    serverPathRE.test(path) ||
    /\.[a-z][a-z0-9]*$/i.test(path) ||
    localeOfPath(path) !== SOURCE
  ) {
    return url;
  }
  return localisedPath(path, locale) + (end === -1 ? "" : url.slice(end));
}

/**
 * Returns the HTML of a page's body, html, with its links to the site's
 * pages leading to their versions in locale (localisedLink): each link's
 * href, and each form's action, but a link's that names its language with
 * hreflang, as the language switcher's do. English is the site's own, whose
 * body is returned as it is.
 */
export function localiseLinks(html: string, locale: Locale): string {
  if (locale === SOURCE) {
    return html;
  }
  const fragment = parseFragment(html);
  const walk = (node: Node) => {
    if ("tagName" in node) {
      const name =
        node.tagName === "a" && !node.attrs.some((a) => a.name === "hreflang")
          ? "href"
          : node.tagName === "form"
            ? "action"
            : undefined;
      const attr = node.attrs.find((a) => a.name === name);
      if (attr !== undefined) {
        attr.value = localisedLink(attr.value, locale);
      }
      if ("content" in node) {
        walk(node.content);
      }
    }
    for (const child of "childNodes" in node ? node.childNodes : []) {
      walk(child);
    }
  };
  walk(fragment);
  return serialize(fragment);
}
