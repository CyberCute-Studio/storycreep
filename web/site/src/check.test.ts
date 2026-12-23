// The build's check of the site (check.ts), on sites that break each of its
// rules, and on feeds of the changelog that break each of its rules of
// them: a check that found nothing wrong with them would let the build of
// a broken site pass.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { checkFeeds, checkSite, pagePath } from "./check";
import { atomFeed, feedPath } from "./feed";
import { i18nFor } from "./i18n";
import {
  type Locale,
  localeOfPath,
  localisedPath,
  sourcePathOf,
} from "./locales";
import type { Release } from "./releases";

const origin = "https://public-url.storycreep.invalid";

interface PageOptions {
  path: string;
  title?: string;
  description?: string;
  head?: string;
  body?: string;
  jsonLdType?: string;
  /**
   * The languages that the page is written in, both unless the options say
   * otherwise: a Czech page outside them is a copy of the English page,
   * which names it as its canonical URL, and an English one names no Czech
   * version (PRD FR-PUB-08).
   */
  languages?: Locale[];
}

/** The link of a page of locale to the changelog's feed in its language, which every page has. */
function feedLink(locale: Locale): string {
  return `<link rel="alternate" type="application/atom+xml" href="${feedPath(locale)}">`;
}

/** The language switcher of a page of locale, which leads to the version of the page at source in the other language. */
function switcher(locale: Locale, source: string): string {
  const other = locale === "en" ? "cs" : "en";
  return `<nav><a href="${localisedPath(source, other)}" hreflang="${other}" lang="${other}">${other}</a></nav>`;
}

/** Returns a page that passes the check, but for what options change. */
function page(o: PageOptions): string {
  const locale = localeOfPath(o.path);
  const source = sourcePathOf(o.path);
  const languages = o.languages ?? ["en", "cs"];
  const copy = !languages.includes(locale);
  const url = origin + (copy ? source : o.path);
  const alternates = copy
    ? ""
    : [
        ...languages.map(
          (l) =>
            `<link rel="alternate" hreflang="${l}" href="${origin}${localisedPath(source, l)}">`,
        ),
        `<link rel="alternate" hreflang="x-default" href="${origin}${source}">`,
      ].join("");
  const type =
    o.jsonLdType ?? (source === "/" ? "SoftwareApplication" : "WebPage");
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${o.title ?? `Title of ${o.path}`}</title>
<meta name="description" content="${o.description ?? `About ${o.path}`}">
<link rel="canonical" href="${url}">${alternates}
<meta property="og:type" content="website"><meta property="og:site_name" content="Storycreep">
<meta property="og:title" content="t"><meta property="og:description" content="d">
<meta property="og:url" content="${url}"><meta property="og:image" content="${origin}/_astro/card.jpg">
<meta property="og:image:alt" content="a"><meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"${type}"}</script>
<link rel="stylesheet" href="/_astro/a.css">${feedLink(locale)}${o.head ?? ""}</head>
<body>${switcher(locale, source)}<main><h1>Heading of ${o.path}</h1><p>Text.</p>${copy ? '<div lang="en">The English page.</div>' : ""}${o.body ?? ""}<a href="${localisedPath("/features", locale)}">x</a><a href="/app/login">y</a></main></body></html>`;
}

/** The page of locale of a path that the site does not have, whose switcher leads to the other language's home page. */
function notFound(locale: Locale): string {
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Not found (${locale})</title>
<meta name="description" content="No page (${locale})"><meta name="robots" content="noindex">${feedLink(locale)}</head>
<body>${switcher(locale, "/")}<main><h1>Not found</h1></main></body></html>`;
}

/**
 * The documentation's search page of locale, which no search engine
 * indexes, and the one page that may run a script, its own of the site's
 * _astro/.
 */
function searchPage(locale: Locale): string {
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Search (${locale})</title>
<meta name="description" content="Search the documentation (${locale})"><meta name="robots" content="noindex">
<script type="module" src="/_astro/search.abc.js"></script>${feedLink(locale)}</head>
<body>${switcher(locale, "/docs/search")}<main><h1>Search</h1><form action="${localisedPath("/docs/search", locale)}" method="get"><input name="q"></form></main></body></html>`;
}

/** The sitemap of the public pages at paths. */
function sitemap(paths: string[]): string {
  return `<urlset>${paths.map((p) => `<url><loc>${origin}${p}</loc></url>`).join("")}</urlset>`;
}

/**
 * The files of a site with documentation that passes the check: its home
 * page in both languages, and a guide that has no Czech translation, whose
 * Czech version is a copy of the English page.
 */
function docsSite(): Record<string, string> {
  return {
    ...goodSite(),
    "docs.html": page({
      path: "/docs",
      jsonLdType: "Article",
      body: '<a href="/docs/guide#setup">g</a>',
    }),
    "docs/guide.html": page({
      path: "/docs/guide",
      jsonLdType: "Article",
      languages: ["en"],
      body: '<h2 id="setup">Setup</h2><a href="#setup">s</a><form action="/docs/search"></form>',
    }),
    "docs/search.html": searchPage("en"),
    "cs/docs.html": page({
      path: "/cs/docs",
      jsonLdType: "Article",
      body: '<a href="/cs/docs/guide#setup">g</a>',
    }),
    "cs/docs/guide.html": page({
      path: "/cs/docs/guide",
      jsonLdType: "Article",
      languages: ["en"],
      body: '<h2 id="setup">Setup</h2><a href="#setup">s</a><form action="/cs/docs/search"></form>',
    }),
    "cs/docs/search.html": searchPage("cs"),
    "_astro/search.abc.js": "export {}",
    "pagefind/pagefind.js": "export {}",
    "pagefind/pagefind-entry.json": "{}",
    "sitemap.xml": sitemap([
      "/",
      "/features",
      "/cs",
      "/cs/features",
      "/docs",
      "/docs/guide",
      "/cs/docs",
    ]),
  };
}

/** The files of a site, in English and in Czech, that passes the check. */
function goodSite(): Record<string, string> {
  return {
    "index.html": page({ path: "/" }),
    "features.html": page({ path: "/features" }),
    "cs.html": page({ path: "/cs" }),
    "cs/features.html": page({ path: "/cs/features" }),
    "404.html": notFound("en"),
    "cs/404.html": notFound("cs"),
    "robots.txt": `User-agent: *\nDisallow: /app/\nDisallow: /api/\n\nSitemap: ${origin}/sitemap.xml\n`,
    "sitemap.xml": sitemap(["/", "/features", "/cs", "/cs/features"]),
    // The changelog's feeds, which checkFeeds reads.
    "changelog.atom": "<feed/>",
    "cs/changelog.atom": "<feed/>",
    "_astro/a.css": "body{}",
    "_astro/card.jpg": "jpg",
    "_astro/shot.png": "png",
    "_astro/shot.avif": "avif",
  };
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Writes files to a new directory, and returns the directory. */
function write(files: Record<string, string | undefined>): string {
  const dir = mkdtempSync(join(tmpdir(), "storycreep-site-check-"));
  dirs.push(dir);
  for (const [name, data] of Object.entries(files)) {
    if (data !== undefined) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), data);
    }
  }
  return dir;
}

/** Writes files to a new directory, checks it, and returns the problems' messages. */
function check(files: Record<string, string | undefined>): string[] {
  return checkSite(write(files), origin).map((p) => `${p.file}: ${p.message}`);
}

describe("the site's check", () => {
  test("passes a site that keeps every rule", () => {
    expect(check(goodSite())).toEqual([]);
  });

  // Verifies: FR-PUB-02/AC1
  test("passes documentation whose pages are Articles, with its search page and the search's index", () => {
    expect(check(docsSite())).toEqual([]);
  });

  // Verifies: FR-PUB-02/AC1, FR-PUB-06/AC2
  test("finds a page of the documentation that is no Article, a script elsewhere than on the search page, and a search without its index", () => {
    const problems = check({
      ...docsSite(),
      "docs/guide.html": page({ path: "/docs/guide", jsonLdType: "WebPage" }),
      "features.html": page({
        path: "/features",
        head: '<script type="module" src="/_astro/search.abc.js"></script>',
      }),
      "docs/search.html": searchPage("en")
        .replace('<meta name="robots" content="noindex">', "")
        .replace('type="module" ', ""),
      "pagefind/pagefind-entry.json": undefined,
      "scripts/extra.js": "export {}",
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        "docs/guide.html: the documentation's page's JSON-LD has no Article",
        "features.html: the page has a script (/_astro/search.abc.js)",
        `features.html: <script src="/_astro/search.abc.js"> refers to a script or to the tool's bundle`,
        "docs/search.html: the page is not noindex",
        "docs/search.html: the page has a script (/_astro/search.abc.js)",
        "docs/search.html: the search's index has no pagefind-entry.json",
        "scripts/extra.js: the site has a script that is not the search's",
      ]),
    );
  });

  test("finds a link to an anchor that its page does not have, two elements of one id, and a form that leads to no page", () => {
    const problems = check({
      ...docsSite(),
      "docs.html": page({
        path: "/docs",
        jsonLdType: "Article",
        body: '<a href="/docs/guide#gone">g</a><a href="#nowhere">n</a><a href="#50%off">o</a><a href="/docs/guide#a%zz">z</a><form action="/docs/find"></form><h2 id="board-root">Root</h2><h3 id="board-root">Root</h3>',
      }),
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        'docs.html: two elements have the id "board-root"',
        'docs.html: <a href="/docs/guide#gone"> leads to no element of the page',
        'docs.html: <a href="#nowhere"> leads to no element of the page',
        // An anchor whose escapes are not UTF-8 leads to none.
        'docs.html: <a href="#50%off"> leads to no element of the page',
        'docs.html: <a href="/docs/guide#a%zz"> leads to no element of the page',
        'docs.html: <form action="/docs/find"> leads to no page of the site',
      ]),
    );
  });

  // Verifies: FR-PUB-08/AC1
  test("finds a page without its version in each language, in the wrong language, without its language switcher, or with a link to a page of another language", () => {
    const problems = check({
      ...goodSite(),
      "cs.html": undefined,
      "cs/404.html": undefined,
      "features.html": page({ path: "/features" }).replace(
        /<nav>.*?<\/nav>/,
        '<nav><a href="/features" hreflang="en" lang="en">en</a></nav>',
      ),
      "cs/features.html": page({
        path: "/cs/features",
        body: '<a href="/features">the English page</a><a href="/cs/features" hreflang="cs">here</a>',
      }).replace('<html lang="cs">', '<html lang="en">'),
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        "index.html: the page has no version in cs, at /cs",
        "cs/404.html: the site has no page for a path that it does not have",
        "features.html: the page needs one link to its version in cs, /cs/features, with the hreflang and the lang cs",
        "features.html: a link names the language en, which is not another language of the site",
        "cs/features.html: <html> has the lang en, and the page's path is of cs",
        'cs/features.html: <a href="/features"> leads to a page of en, not to its version in cs',
        "cs/features.html: a link names the language cs, which is not another language of the site",
      ]),
    );
  });

  // Verifies: FR-PUB-08/AC1
  test("finds hreflang links that are not reciprocal, lack x-default or the page itself, or lead to another page", () => {
    const noDefault = (html: string) =>
      html.replace(/<link rel="alternate" hreflang="x-default"[^>]*>/, "");
    const problems = check({
      ...goodSite(),
      // The Czech version names no English version, so the two name
      // different versions.
      "cs/features.html": page({ path: "/cs/features" }).replace(
        /<link rel="alternate" hreflang="en"[^>]*>/,
        "",
      ),
      "features.html": noDefault(page({ path: "/features" })),
      "index.html": page({ path: "/" }).replace(
        `hreflang="cs" href="${origin}/cs"`,
        `hreflang="cs" href="${origin}/cs/features"`,
      ),
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        "cs/features.html: the page's hreflang links do not name its version in en, /features",
        "cs/features.html: the page's hreflang links are not those of its version /features",
        `features.html: the page's hreflang links do not name ${origin}/features as x-default`,
        `index.html: the hreflang link of cs leads to ${origin}/cs/features, which is not the page's version in a language of the site`,
        "index.html: the page's hreflang links do not name its version in cs, /cs",
      ]),
    );
    // A page of a path that the site does not have names no versions.
    expect(
      check({
        ...goodSite(),
        "404.html": notFound("en").replace(
          "</head>",
          `<link rel="alternate" hreflang="cs" href="${origin}/cs"></head>`,
        ),
      }),
    ).toContain(
      "404.html: a page that no search engine indexes names versions with hreflang",
    );
  });

  // Verifies: FR-PUB-08/AC2
  test("finds a copy of the English page that names versions, marks no English content, is in the sitemap, or whose English page names it", () => {
    const site = docsSite();
    const problems = check({
      ...site,
      // The English page names its copy as a Czech version.
      "docs/guide.html": page({
        path: "/docs/guide",
        jsonLdType: "Article",
        body: '<h2 id="setup">Setup</h2>',
      }),
      "cs/docs/guide.html": (site["cs/docs/guide.html"] as string)
        .replace('<div lang="en">The English page.</div>', "")
        .replace(
          "</head>",
          `<link rel="alternate" hreflang="en" href="${origin}/docs/guide"></head>`,
        ),
      "sitemap.xml": sitemap([
        "/",
        "/features",
        "/cs",
        "/cs/features",
        "/docs",
        "/docs/guide",
        "/cs/docs",
        "/cs/docs/guide",
      ]),
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        "docs/guide.html: the page's hreflang links name a version in cs, which is not written in cs",
        "cs/docs/guide.html: a copy of the English page names versions with hreflang",
        "cs/docs/guide.html: a copy of the English page marks no content of its <main> as en",
        `sitemap.xml: the sitemap lists ${origin}/cs/docs/guide, which is no public page of the site`,
      ]),
    );
    // A Czech page may name its English page as its canonical URL, and no
    // other.
    expect(
      check({
        ...site,
        "cs/docs/guide.html": (site["cs/docs/guide.html"] as string).replace(
          `<link rel="canonical" href="${origin}/docs/guide">`,
          `<link rel="canonical" href="${origin}/docs">`,
        ),
      }),
    ).toContain(
      `cs/docs/guide.html: the page needs one <link rel="canonical"> to ${origin}/cs/docs/guide, or to ${origin}/docs/guide as its copy`,
    );
  });

  test("names the path that the server serves a page at", () => {
    expect(pagePath("index.html")).toBe("/");
    expect(pagePath("features.html")).toBe("/features");
    expect(pagePath("legal/licence.html")).toBe("/legal/licence");
    expect(pagePath("legal/index.html")).toBe("/legal");
  });

  // Verifies: FR-PUB-02/AC1, NFR-SEO-02
  test("finds a page without a title or a description, and two pages that share one", () => {
    const missing = check({
      ...goodSite(),
      "features.html": page({ path: "/features", title: "", description: " " }),
    });
    expect(missing).toContain(
      "features.html: the page needs exactly one non-empty <title>, and has 1",
    );
    expect(missing).toContain(
      'features.html: the page needs exactly one non-empty <meta name="description">',
    );
    const shared = check({
      ...goodSite(),
      "features.html": page({
        path: "/features",
        title: "Title of /",
        description: "About /",
      }),
    });
    expect(shared).toContain("index.html: the title is features.html's too");
    expect(shared).toContain(
      "index.html: the description is features.html's too",
    );
  });

  // Verifies: NFR-SEO-02
  test("finds a page without its canonical URL, Open Graph or Twitter metadata, or JSON-LD", () => {
    const html = page({ path: "/features" })
      .replace(
        /<link rel="canonical"[^>]*>/,
        `<link rel="canonical" href="${origin}/other">`,
      )
      .replace(/<meta property="og:site_name"[^>]*>/, "")
      .replace(/<meta name="twitter:card"[^>]*>/, "")
      .replace(/<script type="application\/ld\+json">.*?<\/script>/, "");
    expect(check({ ...goodSite(), "features.html": html })).toEqual(
      expect.arrayContaining([
        `features.html: the page needs one <link rel="canonical"> to ${origin}/features`,
        "features.html: the page needs one non-empty og:site_name",
        "features.html: the page needs one twitter:card, summary or summary_large_image",
        "features.html: the page has no JSON-LD",
      ]),
    );
    expect(
      check({
        ...goodSite(),
        "index.html": page({ path: "/", jsonLdType: "WebPage" }),
      }),
    ).toContain(
      "index.html: the home page's JSON-LD has no SoftwareApplication",
    );
  });

  // Verifies: FR-PUB-01/AC1, FR-PUB-01/AC2, NFR-SEO-01
  test("finds a script, a reference to the tool's bundle, and a page that has nothing to read", () => {
    const problems = check({
      ...goodSite(),
      "app.js": "",
      "features.html": page({
        path: "/features",
        head: '<script type="module" src="/app.js"></script><link rel="modulepreload" href="/app.js">',
        body: '<script>alert(1)</script><img src="/app/assets/index-abc.js" alt="" width="1" height="1" loading="lazy">',
      }),
      "index.html": page({ path: "/" }).replace(
        /<main>.*<\/main>/s,
        "<main> </main>",
      ),
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        "app.js: the site has a script that is not the search's",
        "features.html: the page has a script (/app.js)",
        "features.html: the page has a script",
        "features.html: the page preloads a script (/app.js)",
        '<script src="/app.js"> refers to a script or to the tool\'s bundle'.replace(
          /^/,
          "features.html: ",
        ),
        'features.html: <img src="/app/assets/index-abc.js"> refers to a script or to the tool\'s bundle',
        "index.html: the page needs one <main> with text in it",
        "index.html: the page needs exactly one non-empty <h1>, and has 0",
      ]),
    );
  });

  test("finds inline styles, which the server's Content-Security-Policy refuses, and broken references", () => {
    const problems = check({
      ...goodSite(),
      "features.html": page({
        path: "/features",
        head: "<style>p{}</style>",
        body: '<p style="color:red">x</p><a href="/nowhere">z</a><img src="/_astro/gone.svg" alt="" width="1" height="1" loading="lazy">',
      }),
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        "features.html: the page has a <style> element, which the server's Content-Security-Policy refuses",
        "features.html: an element has a style attribute, which the server's Content-Security-Policy refuses",
        'features.html: <a href="/nowhere"> leads to no page of the site',
        'features.html: <img src="/_astro/gone.svg"> names no file of the site',
      ]),
    );
  });

  // Verifies: NFR-SEO-06
  test("finds an image without its dimensions, eagerly loaded below the fold, or in an old format alone", () => {
    const problems = check({
      ...goodSite(),
      "features.html": page({
        path: "/features",
        body:
          '<img src="/_astro/shot.png" alt="a">' +
          '<picture><source srcset="/_astro/shot.avif" type="image/avif"><img src="/_astro/shot.png" alt="b" width="2" height="1" loading="lazy"></picture>' +
          '<img src="/_astro/shot.avif" width="2" height="1" fetchpriority="high" loading="lazy">',
      }),
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        'features.html: <img src="/_astro/shot.png"> has no width and height',
        'features.html: <img src="/_astro/shot.png"> is not lazy-loaded, and is not the image that the page fetches first',
        'features.html: <img src="/_astro/shot.png"> is not offered in AVIF or WebP',
        'features.html: <img src="/_astro/shot.avif"> has no alt',
        'features.html: <img src="/_astro/shot.avif"> is fetched first, and lazy-loaded',
      ]),
    );
    // The image in a picture with an AVIF source is not reported.
    expect(problems.filter((p) => p.includes("is not offered")).length).toBe(1);
  });

  // Verifies: FR-PUB-02/AC2, NFR-SEO-03
  test("finds a sitemap that lists other than the public pages, and a robots.txt that does not keep crawlers out of the tool and the API", () => {
    const problems = check({
      ...goodSite(),
      "sitemap.xml": sitemap([
        "/",
        "/app/projects",
        "/",
        "/cs",
        "/cs/features",
      ]),
      "robots.txt": "User-agent: *\nDisallow: /\n",
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        `sitemap.xml: the sitemap lists the tool's route ${origin}/app/projects`,
        "sitemap.xml: the sitemap lists a page twice",
        `sitemap.xml: the sitemap does not list ${origin}/features`,
        "robots.txt: robots.txt does not disallow /app/",
        "robots.txt: robots.txt does not disallow /api/",
        "robots.txt: robots.txt disallows the whole site",
        `robots.txt: robots.txt does not name the sitemap, ${origin}/sitemap.xml`,
      ]),
    );
    expect(
      check({ ...goodSite(), "sitemap.xml": undefined, "404.html": undefined }),
    ).toEqual(
      expect.arrayContaining([
        "sitemap.xml: the site has no sitemap",
        "404.html: the site has no page for a path that it does not have",
      ]),
    );
  });

  test("finds a page that does not name the changelog's feed in its language once, and a link to another language's feed or to no feed", () => {
    const problems = check({
      ...goodSite(),
      "features.html": page({ path: "/features" }).replace(feedLink("en"), ""),
      "cs.html": page({ path: "/cs", head: feedLink("cs") }),
      "cs/features.html": page({
        path: "/cs/features",
        body: '<a href="/changelog.atom" type="application/atom+xml">feed</a>',
      }).replace(feedLink("cs"), feedLink("en")),
      "cs/changelog.atom": undefined,
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        `features.html: the page needs one <link rel="alternate" type="application/atom+xml"> to the changelog's feed in en, /changelog.atom, and has 0`,
        `cs.html: the page needs one <link rel="alternate" type="application/atom+xml"> to the changelog's feed in cs, /cs/changelog.atom, and has 2`,
        `cs.html: <link href="/cs/changelog.atom"> does not lead to the changelog's feed in cs, /cs/changelog.atom`,
        `cs/features.html: <link href="/changelog.atom"> does not lead to the changelog's feed in cs, /cs/changelog.atom`,
        `cs/features.html: <a href="/changelog.atom"> does not lead to the changelog's feed in cs, /cs/changelog.atom`,
      ]),
    );
  });

  test("finds a file at a path of the server's own, and a not-found page that search engines would index", () => {
    const problems = check({
      ...goodSite(),
      "login.html": page({
        path: "/login",
        title: "Login",
        description: "Login",
      }),
      "demo.html": page({
        path: "/demo",
        title: "Demo",
        description: "Demo",
      }),
      "healthz.html": page({
        path: "/healthz",
        title: "Health",
        description: "Health",
      }),
      "app/logo.png": "png",
      "api/info.json": "{}",
      version: "1",
      "404.html": notFound("en").replace(
        '<meta name="robots" content="noindex">',
        "",
      ),
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        "login.html: the file's path, /login, is the server's own",
        "demo.html: the file's path, /demo, is the server's own",
        "healthz.html: the file's path, /healthz, is the server's own",
        "app/logo.png: the file's path, /app/logo.png, is the server's own",
        "api/info.json: the file's path, /api/info.json, is the server's own",
        "version: the file's path, /version, is the server's own",
        "404.html: the page is not noindex",
      ]),
    );
  });
});

/** Two releases, newest first, as the release notes give them. */
const releases: Release[] = [
  {
    version: "1.1.0",
    date: "2027-02-01",
    security: true,
    html: "<p>A security fix.</p>",
  },
  {
    version: "1.0.0",
    date: "2027-01-01",
    security: false,
    html: "<p>First.</p>",
  },
];

/** The changelog of locale, which lists the releases of versions, in their order. */
function changelog(
  locale: Locale,
  versions = releases.map((r) => r.version),
): string {
  return page({
    path: localisedPath("/changelog", locale),
    body: versions
      .map(
        (v) =>
          `<article data-release="${v}"><h2 id="v${v}">${v}</h2></article>`,
      )
      .join(""),
  });
}

/** The feed in locale of the releases of of, as the build writes it (feed.ts). */
function feed(locale: Locale, of: readonly Release[] = releases): string {
  return atomFeed(of, locale, i18nFor(locale).t, origin);
}

/** The files of a site whose changelog's feeds pass the check. */
function feedSite(): Record<string, string> {
  return {
    ...goodSite(),
    "changelog.html": changelog("en"),
    "cs/changelog.html": changelog("cs"),
    "changelog.atom": feed("en"),
    "cs/changelog.atom": feed("cs"),
    "sitemap.xml": sitemap([
      "/",
      "/features",
      "/changelog",
      "/cs",
      "/cs/features",
      "/cs/changelog",
    ]),
  };
}

/** Writes files to a new directory, checks its feeds, and returns the problems' messages. */
async function checkFeedsOf(
  files: Record<string, string | undefined>,
): Promise<string[]> {
  return (await checkFeeds(write(files), origin)).map(
    (p) => `${p.file}: ${p.message}`,
  );
}

describe("the check of the changelog's feeds", () => {
  test("passes the feed in each language of the releases that its changelog lists, and of none", async () => {
    expect(check(feedSite())).toEqual([]);
    expect(await checkFeedsOf(feedSite())).toEqual([]);
    expect(
      await checkFeedsOf({
        ...feedSite(),
        "changelog.html": changelog("en", []),
        "cs/changelog.html": changelog("cs", []),
        "changelog.atom": feed("en", []),
        "cs/changelog.atom": feed("cs", []),
      }),
    ).toEqual([]);
  });

  // Verifies: FR-PUB-09/AC1
  test("finds a site without the feed in a language, and a feed that does not validate against Atom's schema", async () => {
    const problems = await checkFeedsOf({
      ...feedSite(),
      "changelog.atom": feed("en").replace(/<id>[^<]*<\/id>/, ""),
      "cs/changelog.atom": undefined,
    });
    expect(problems).toContain(
      "cs/changelog.atom: the site has no feed of its changelog in cs",
    );
    expect(
      problems.some((p) =>
        /^changelog\.atom: the feed does not validate against Atom's schema: line \d+: .*Relax-NG validity error/.test(
          p,
        ),
      ),
      problems.join("\n"),
    ).toBe(true);
  });

  // Verifies: FR-PUB-09/AC2
  test("finds a feed whose entries are not its changelog's releases in its order", async () => {
    expect(
      await checkFeedsOf({
        ...feedSite(),
        "changelog.atom": feed("en", [...releases].reverse()),
        "cs/changelog.atom": feed("cs", releases.slice(1)),
      }),
    ).toEqual([
      `changelog.atom: the feed's entries link to ["${origin}/changelog#v1.0.0","${origin}/changelog#v1.1.0"], not to the releases that /changelog lists, in its order, ["${origin}/changelog#v1.1.0","${origin}/changelog#v1.0.0"]`,
      `cs/changelog.atom: the feed's entries link to ["${origin}/cs/changelog#v1.0.0"], not to the releases that /cs/changelog lists, in its order, ["${origin}/cs/changelog#v1.1.0","${origin}/cs/changelog#v1.0.0"]`,
    ]);
  });

  test("finds a feed that is not in its language, names another feed or page, or has two entries of one id", async () => {
    const english = feed("en");
    const twice = english.replace(
      `<id>${origin}/changelog#v1.0.0</id>`,
      `<id>${origin}/changelog#v1.1.0</id>`,
    );
    expect(
      await checkFeedsOf({
        ...feedSite(),
        "changelog.atom": twice,
        "cs/changelog.atom": english,
      }),
    ).toEqual([
      "changelog.atom: two of the feed's entries have the same id",
      "cs/changelog.atom: the feed's xml:lang is en, not cs",
      `cs/changelog.atom: the feed's id is not its URL, ${origin}/cs/changelog.atom`,
      `cs/changelog.atom: the feed needs one link to itself, ${origin}/cs/changelog.atom, of the type application/atom+xml`,
      `cs/changelog.atom: the feed needs one alternate link to the changelog, ${origin}/cs/changelog`,
      `cs/changelog.atom: the feed's entries link to ["${origin}/changelog#v1.1.0","${origin}/changelog#v1.0.0"], not to the releases that /cs/changelog lists, in its order, ["${origin}/cs/changelog#v1.1.0","${origin}/cs/changelog#v1.0.0"]`,
    ]);
  });
});
