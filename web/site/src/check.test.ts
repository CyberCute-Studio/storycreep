// The build's check of the site (check.ts), on sites that break each of its
// rules: a check that found nothing wrong with them would let the build of
// a broken site pass.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { checkSite, pagePath } from "./check";

const origin = "https://public-url.storycreep.invalid";

interface PageOptions {
  path: string;
  title?: string;
  description?: string;
  head?: string;
  body?: string;
  jsonLdType?: string;
}

/** Returns a page that passes the check, but for what options change. */
function page(o: PageOptions): string {
  const url = origin + o.path;
  const type =
    o.jsonLdType ?? (o.path === "/" ? "SoftwareApplication" : "WebPage");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${o.title ?? `Title of ${o.path}`}</title>
<meta name="description" content="${o.description ?? `About ${o.path}`}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Storycreep">
<meta property="og:title" content="t"><meta property="og:description" content="d">
<meta property="og:url" content="${url}"><meta property="og:image" content="${origin}/_astro/card.jpg">
<meta property="og:image:alt" content="a"><meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"${type}"}</script>
<link rel="stylesheet" href="/_astro/a.css">${o.head ?? ""}</head>
<body><main><h1>Heading of ${o.path}</h1><p>Text.</p>${o.body ?? ""}<a href="/features">x</a><a href="/app/login">y</a></main></body></html>`;
}

const notFound = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Not found</title>
<meta name="description" content="No page"><meta name="robots" content="noindex"></head>
<body><main><h1>Not found</h1></main></body></html>`;

/**
 * The documentation's search page, which no search engine indexes, and the
 * one page that may run a script, its own of the site's _astro/.
 */
const searchPage = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Search</title>
<meta name="description" content="Search the documentation"><meta name="robots" content="noindex">
<script type="module" src="/_astro/search.abc.js"></script></head>
<body><main><h1>Search</h1><form action="/docs/search" method="get"><input name="q"></form></main></body></html>`;

/** The files of a site with documentation that passes the check. */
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
      body: '<h2 id="setup">Setup</h2><a href="#setup">s</a><form action="/docs/search"></form>',
    }),
    "docs/search.html": searchPage,
    "_astro/search.abc.js": "export {}",
    "pagefind/pagefind.js": "export {}",
    "pagefind/pagefind-entry.json": "{}",
    "sitemap.xml": `<urlset><url><loc>${origin}/</loc></url><url><loc>${origin}/features</loc></url><url><loc>${origin}/docs</loc></url><url><loc>${origin}/docs/guide</loc></url></urlset>`,
  };
}

/** The files of a site that passes the check. */
function goodSite(): Record<string, string> {
  return {
    "index.html": page({ path: "/" }),
    "features.html": page({ path: "/features" }),
    "404.html": notFound,
    "robots.txt": `User-agent: *\nDisallow: /app/\nDisallow: /api/\n\nSitemap: ${origin}/sitemap.xml\n`,
    "sitemap.xml": `<urlset><url><loc>${origin}/</loc></url><url><loc>${origin}/features</loc></url></urlset>`,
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

/** Writes files to a new directory, checks it, and returns the problems' messages. */
function check(files: Record<string, string | undefined>): string[] {
  const dir = mkdtempSync(join(tmpdir(), "storycreep-site-check-"));
  dirs.push(dir);
  for (const [name, data] of Object.entries(files)) {
    if (data !== undefined) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), data);
    }
  }
  return checkSite(dir, origin).map((p) => `${p.file}: ${p.message}`);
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
      "docs/search.html": searchPage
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
      "sitemap.xml": `<urlset><url><loc>${origin}/</loc></url><url><loc>${origin}/app/projects</loc></url><url><loc>${origin}/</loc></url></urlset>`,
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

  test("finds a file at a path of the server's own, and a not-found page that search engines would index", () => {
    const problems = check({
      ...goodSite(),
      "login.html": page({
        path: "/login",
        title: "Login",
        description: "Login",
      }),
      "healthz.html": page({
        path: "/healthz",
        title: "Health",
        description: "Health",
      }),
      "app/logo.png": "png",
      "api/info.json": "{}",
      version: "1",
      "404.html": notFound.replace(
        '<meta name="robots" content="noindex">',
        "",
      ),
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        "login.html: the file's path, /login, is the server's own",
        "healthz.html: the file's path, /healthz, is the server's own",
        "app/logo.png: the file's path, /app/logo.png, is the server's own",
        "api/info.json: the file's path, /api/info.json, is the server's own",
        "version: the file's path, /version, is the server's own",
        "404.html: the page is not noindex",
      ]),
    );
  });
});
