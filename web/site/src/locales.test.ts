// The site's languages (locales.ts): which language a path is of, the path
// of a page's version in another language, and the links of a page's body,
// which lead to the pages of its language (PRD FR-PUB-08).

import { catalogs, SOURCE_LOCALE } from "@storycreep/shared/i18n";
import { describe, expect, test } from "vitest";
import {
  LOCALES,
  localeOfPath,
  localisedLink,
  localisedPath,
  localiseLinks,
  SOURCE,
  sourcePathOf,
} from "./locales";

describe("the site's languages", () => {
  test("are English, the catalogs' source locale, and languages that have a catalog", () => {
    expect(SOURCE).toBe(SOURCE_LOCALE);
    expect(LOCALES[0]).toBe(SOURCE);
    for (const locale of LOCALES) {
      expect(Object.keys(catalogs)).toContain(locale);
    }
  });

  test("are told by a page's path, as the server serves it or as Astro builds it", () => {
    for (const path of [
      "/",
      "/features",
      "/docs/getting-started",
      "/csx",
      "/csx/a",
      "/docs/cs",
    ]) {
      expect(localeOfPath(path), path).toBe("en");
    }
    for (const path of [
      "/cs",
      "/cs/",
      "/cs/features",
      "/cs/docs/getting-started",
      "/cs.html",
      "/cs/features.html",
    ]) {
      expect(localeOfPath(path), path).toBe("cs");
    }
  });

  test("lead from a page to its version in another language, at the same path", () => {
    expect(localisedPath("/", "cs")).toBe("/cs");
    expect(localisedPath("/features", "cs")).toBe("/cs/features");
    expect(localisedPath("/docs/1.2", "cs")).toBe("/cs/docs/1.2");
    expect(localisedPath("/features", "en")).toBe("/features");
    expect(sourcePathOf("/cs")).toBe("/");
    expect(sourcePathOf("/cs/docs/search")).toBe("/docs/search");
    expect(sourcePathOf("/features")).toBe("/features");
    // As Astro names a page that it builds, which localeOfPath reads too.
    expect(sourcePathOf("/cs.html")).toBe("/");
    expect(sourcePathOf("/cs/features.html")).toBe("/features");
    expect(sourcePathOf("/features.html")).toBe("/features");
  });

  test("lead a link of a Czech page to the Czech version of a page of the site, and leave every other link", () => {
    for (const [url, want] of [
      ["/", "/cs"],
      ["/features", "/cs/features"],
      [
        "/docs/self-hosting#serving-over-https",
        "/cs/docs/self-hosting#serving-over-https",
      ],
      ["/docs/search?q=godot&v=1.2", "/cs/docs/search?q=godot&v=1.2"],
      ["/docs/1.2", "/cs/docs/1.2"],
      ["/docs/1.2/getting-started", "/cs/docs/1.2/getting-started"],
      // Already Czech, outside the site, or of the page itself.
      ["/cs/features", "/cs/features"],
      ["https://github.com/x", "https://github.com/x"],
      ["//example.com/features", "//example.com/features"],
      ["#setup", "#setup"],
      ["mailto:a@example.com", "mailto:a@example.com"],
      // A file of the site, and a route of the server's own.
      ["/favicon.svg", "/favicon.svg"],
      ["/sitemap.xml", "/sitemap.xml"],
      ["/_astro/canvas.abc.avif", "/_astro/canvas.abc.avif"],
      ["/login", "/login"],
      ["/demo", "/demo"],
      ["/app", "/app"],
      ["/app/projects", "/app/projects"],
      ["/api/v1/openapi.json", "/api/v1/openapi.json"],
      ["/healthz", "/healthz"],
    ] as const) {
      expect(localisedLink(url, "cs"), url).toBe(want);
    }
    expect(localisedLink("/features", "en")).toBe("/features");
  });

  test("lead the links and forms of a Czech page's body to Czech pages, but the language switcher's, and leave an English body as it is", () => {
    const body =
      '<p><a href="/features" class="x">F</a> <a href="/features" hreflang="en" lang="en">English</a></p>' +
      '<form action="/docs/search" method="get"><input name="q"></form>' +
      '<img src="/_astro/a.png" alt=""><template><a href="/docs">D</a></template>';
    expect(localiseLinks(body, "en")).toBe(body);
    const czech = localiseLinks(body, "cs");
    expect(czech).toContain('<a href="/cs/features" class="x">F</a>');
    expect(czech).toContain(
      '<a href="/features" hreflang="en" lang="en">English</a>',
    );
    expect(czech).toContain('<form action="/cs/docs/search" method="get">');
    expect(czech).toContain('<img src="/_astro/a.png" alt="">');
    expect(czech).toContain('<a href="/cs/docs">D</a>');
  });
});
