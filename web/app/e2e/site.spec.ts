// The public site, as an instance with STORYCREEP_PUBLIC_SITE on serves it
// from its binary (PRD FR-PUB-01, FR-PUB-02, FR-PUB-06, FR-PUB-08,
// NFR-SEO-04, NFR-PERF-16): every page that its sitemap lists, in English
// and in Czech, read with JavaScript off, the documentation's search in
// both languages, with the server's Content-Security-Policy of its page,
// the documentation and the Czech pages at the width of a small phone, and
// Lighthouse's audit of the home page and of a page of the documentation on
// a throttled phone. The binary embeds the site once web/site is built (pnpm
// --filter @storycreep/site build), which CI does before these tests, and a
// run without it skips them here and fails them in CI.

import { writeFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { chromium, expect, test } from "@playwright/test";
import lighthouse from "lighthouse";
import { port } from "./environment.ts";
import { freePort, type Instance, startInstance } from "./instance.ts";

/** The marketing pages that the site has, at their paths (FR-PUB-01). */
const englishPages = [
  "/",
  "/changelog",
  "/features",
  "/legal/licence",
  "/legal/privacy",
  "/legal/terms",
  "/self-hosting",
];

/** Returns the path of the Czech version of the English page at path (FR-PUB-08). */
function czech(path: string): string {
  return path === "/" ? "/cs" : `/cs${path}`;
}

/** The marketing pages in English and in Czech. */
const marketingPages = [...englishPages, ...englishPages.map(czech)].sort();

/** Returns whether the page at path is one of the documentation's, in either language. */
function isDocs(path: string): boolean {
  return /^(?:\/cs)?\/docs(?:\/|$)/.test(path);
}

/**
 * Pages of the documentation that axe checks: its home page, a page written
 * for the site, a document of the repository, the accessibility statement,
 * and a page of each generated reference.
 */
const docsSample = [
  "/docs",
  "/docs/getting-started",
  "/docs/self-hosting",
  "/docs/accessibility",
  "/docs/reference/expression-language",
  "/docs/reference/schemas/published/v1",
  "/docs/reference/api/projects",
];

/**
 * Lighthouse's lowest scores that the home page and a page of the
 * documentation must have (FR-PUB-02 AC3).
 */
const minimumScore = 0.95;

/**
 * The page of the documentation that Lighthouse audits, as a representative
 * of them (FR-PUB-02 AC3): a generated reference, with its tables and its
 * code, in the frame of every page of the documentation.
 */
const representativeDocsPage = "/docs/reference/expression-language";

/** The width of the small phone that the documentation is read on (FR-PUB-06 AC3). */
const phoneWidth = 360;

/** Returns the paths that the instance's sitemap lists. */
async function sitemapPaths(base: string): Promise<string[]> {
  const sitemap = await (await fetch(`${base}/sitemap.xml`)).text();
  return [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    (m) => new URL(m[1]).pathname,
  );
}

test.describe("the public site", () => {
  // The site is the instance's, not the device's: the desktop project
  // covers it, and the audit emulates a phone itself.
  test.skip(({ hasTouch }) => hasTouch, "the desktop project covers the site");
  test.describe.configure({ mode: "serial" });

  let instance: Instance | undefined;
  test.beforeAll(async () => {
    // Playwright runs the skip above, which reads a fixture of a test, after
    // this hook, so the tablet project, whose tests it skips, returns here:
    // its instance would make the desktop project's database anew, under the
    // same name, while that project's tests may be running on it.
    if (test.info().project.use.hasTouch) {
      return;
    }
    test.setTimeout(180_000);
    instance = await startInstance({
      database: `storycreep_e2e_${port}_site`,
      host: "127.0.0.1",
      env: { STORYCREEP_PUBLIC_SITE: "on" },
    });
    const home = await (await fetch(`${instance.url}/`)).text();
    if (!home.includes('<link rel="canonical"')) {
      await instance.stop();
      instance = undefined;
      if (process.env.CI !== undefined) {
        throw new Error(
          "the server serves the site's placeholder: CI builds web/site before these tests",
        );
      }
    }
  });
  test.afterAll(async () => {
    await instance?.stop();
  });
  test.beforeEach(() => {
    test.skip(
      instance === undefined,
      "the binary embeds the site's placeholder: build web/site first",
    );
  });

  // Verifies: FR-PUB-01/AC1, NFR-SEO-01
  test("every page that the sitemap lists is read with JavaScript off", async ({
    browser,
  }) => {
    const base = (instance as Instance).url;
    const paths = await sitemapPaths(base);
    expect(paths.filter((p) => !isDocs(p)).sort()).toEqual(marketingPages);
    // The documentation's pages, the search page aside, need no script
    // either, nor do those that a Czech reader reads in English, which name
    // the English page as their canonical URL (FR-PUB-08 AC2).
    expect(paths.filter(isDocs).length).toBeGreaterThan(20);
    expect(paths).toContain("/cs/docs/getting-started");
    const copies = [
      "/cs/docs/self-hosting",
      "/cs/docs/reference/configuration",
    ];
    for (const copy of copies) {
      expect(paths, copy).not.toContain(copy);
    }
    const context = await browser.newContext({
      baseURL: base,
      javaScriptEnabled: false,
    });
    try {
      const page = await context.newPage();
      const scripts: string[] = [];
      const errors: string[] = [];
      page.on("request", (req) => {
        if (req.resourceType() === "script") {
          scripts.push(req.url());
        }
      });
      page.on("console", (msg) => {
        if (msg.type() === "error") {
          errors.push(msg.text());
        }
      });
      for (const path of [...paths, ...copies]) {
        const res = await page.goto(path);
        expect(res?.status(), path).toBe(200);
        await expect(page.locator("h1"), path).toHaveCount(1);
        await expect(page.locator("h1"), path).toBeVisible();
        const text = await page.locator("main").innerText();
        expect(text.length, path).toBeGreaterThan(100);
        // The canonical URL names the instance's own public URL, and the
        // page's own path, or a copy's English page.
        await expect(
          page.locator('link[rel="canonical"]'),
          path,
        ).toHaveAttribute(
          "href",
          base + (copies.includes(path) ? path.slice("/cs".length) : path),
        );
      }
      expect(scripts).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("every page passes axe's checks", async ({ browser }) => {
    // Every marketing page and a sample of the documentation's, in both
    // languages, with each language's search and not-found page, over
    // thirty pages, each analysed in full, which takes most of Playwright's
    // default 30 s for ten alone, and longer beside the suite's other
    // workers.
    test.setTimeout(240_000);
    const context = await browser.newContext({
      baseURL: (instance as Instance).url,
    });
    try {
      const page = await context.newPage();
      for (const path of [
        ...marketingPages,
        ...docsSample,
        ...docsSample.map(czech),
        "/docs/search?q=godot",
        "/cs/docs/search?q=godot",
        "/no-such-page",
        "/cs/no-such-page",
      ]) {
        await page.goto(path);
        if (path.includes("/docs/search")) {
          await expect(
            page.locator("#search-results li").first(),
          ).toBeVisible();
        }
        const results = await new AxeBuilder({ page }).analyze();
        expect(results.violations, path).toEqual([]);
      }
    } finally {
      await context.close();
    }
  });

  // Verifies: FR-PUB-06/AC2
  test("the documentation's search finds its pages in the browser, without a service of anyone else's", async ({
    browser,
  }) => {
    const base = (instance as Instance).url;
    const context = await browser.newContext({ baseURL: base });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      const hosts = new Set<string>();
      page.on("console", (msg) => {
        if (msg.type() === "error") {
          errors.push(msg.text());
        }
      });
      page.on("request", (req) => {
        hosts.add(new URL(req.url()).host);
      });
      // From a page of the documentation, through its form.
      await page.goto("/docs/getting-started");
      await page.getByRole("searchbox").first().fill("rehearse");
      await page.getByRole("button", { name: "Search" }).first().click();
      await expect(page).toHaveURL(/\/docs\/search\?q=rehearse$/);
      const results = page.locator("#search-results li a");
      await expect(results.first()).toBeVisible();
      await expect(
        page.locator('#search-results a[href="/docs/backup-and-restore"]'),
      ).toBeVisible();
      await expect(page.getByRole("status")).toContainText("rehearse");
      // A query that matches nothing says so, as it was written. The page's
      // own form, of the current documentation's frame, starts a new search
      // of the current documentation, whatever version was searched.
      await page.goto("/docs/search?q=kumquat%24%26&v=0.9");
      await expect(page.getByRole("status")).toContainText(
        "No page matches “kumquat$&”",
      );
      await expect(results).toHaveCount(0);
      await expect(
        page.locator('form[role="search"] input[name="v"]'),
      ).toHaveCount(0);
      // The Czech search page searches the Czech pages, those that show an
      // English page among them, and its language switcher takes the query
      // to the English one (FR-PUB-08).
      await page.goto("/cs/docs/getting-started");
      await page.getByRole("searchbox").first().fill("Narativní");
      await page.getByRole("button", { name: "Hledat" }).first().click();
      await expect(page).toHaveURL(/\/cs\/docs\/search\?q=Narativn/);
      await expect(
        page.locator('#search-results a[href="/cs/docs/narrative-model"]'),
      ).toBeVisible();
      await page.goto("/cs/docs/search?q=rehearse");
      await expect(
        page.locator('#search-results a[href="/cs/docs/backup-and-restore"]'),
      ).toBeVisible();
      await expect(
        page.locator('#search-results a[href^="/docs/"]'),
      ).toHaveCount(0);
      await expect(page.getByRole("status")).toContainText("„rehearse“");
      await expect(page.locator("a[data-language-switch]")).toHaveAttribute(
        "href",
        "/docs/search?q=rehearse",
      );
      // Pagefind's WebAssembly runs under the page's own policy, and no
      // other page's: nothing that the server's policy refuses is reported.
      expect(errors).toEqual([]);
      expect([...hosts]).toEqual([new URL(base).host]);
      const policy = (await fetch(`${base}/docs/search`)).headers.get(
        "content-security-policy",
      );
      expect(policy).toContain("'wasm-unsafe-eval'");
      expect(
        (await fetch(`${base}/docs/getting-started`)).headers.get(
          "content-security-policy",
        ),
      ).not.toContain("wasm");
    } finally {
      await context.close();
    }
  });

  // Verifies: FR-PUB-06/AC3
  test("every page is read, and the documentation navigated, at the width of a small phone", async ({
    browser,
  }) => {
    const base = (instance as Instance).url;
    // Every page, in English and in Czech, whose longer words must fit too,
    // and the Czech pages that show an English page.
    const paths = await sitemapPaths(base);
    const context = await browser.newContext({
      baseURL: base,
      viewport: { width: phoneWidth, height: 740 },
      javaScriptEnabled: false,
    });
    try {
      const page = await context.newPage();
      for (const path of [
        ...paths,
        "/docs/search",
        "/cs/docs/search",
        "/cs/docs/self-hosting",
        "/cs/no-such-page",
      ]) {
        await page.goto(path);
        await expect(page.locator("h1"), path).toBeVisible();
        // Nothing widens the page: a wide table or block of code scrolls
        // in a region of its own.
        const width = await page.evaluate(
          () => document.documentElement.scrollWidth,
        );
        expect(width, path).toBeLessThanOrEqual(phoneWidth);
      }
      // The contents, a disclosure on a narrow screen, open without a
      // script, and lead to every page that they list.
      await page.goto("/docs");
      const contents = page.getByRole("navigation", {
        name: "Documentation contents",
      });
      await expect(contents).toBeHidden();
      await page.getByText("Contents", { exact: true }).click();
      await expect(contents).toBeVisible();
      await contents.getByRole("link", { name: "Backup and restore" }).click();
      await expect(page).toHaveURL(/\/docs\/backup-and-restore$/);
      await expect(page.locator("h1")).toHaveText("Backup and restore");
    } finally {
      await context.close();
    }
  });

  /**
   * Returns Lighthouse's audit of the instance's page at path, in its
   * default settings: a mid-range phone on a throttled 4G connection,
   * simulated, with its report kept as the test's output.
   */
  async function audit(path: string) {
    const testInfo = test.info();
    const debugging = await freePort("127.0.0.1");
    // Playwright has no Chromium for Windows on ARM64, where Edge, which is
    // Chromium too, runs the audit (playwright.config.ts); elsewhere, the
    // whole Chromium, whose headless mode is the browser's own.
    const channel =
      process.platform === "win32" && process.arch === "arm64"
        ? "msedge"
        : "chromium";
    const browser = await chromium.launch({
      channel,
      args: [`--remote-debugging-port=${debugging}`],
    });
    try {
      const result = await lighthouse(`${(instance as Instance).url}${path}`, {
        port: debugging,
        output: "html",
        logLevel: "error",
        onlyCategories: [
          "performance",
          "seo",
          "best-practices",
          "accessibility",
        ],
      });
      if (result === undefined) {
        throw new Error("Lighthouse returned no result");
      }
      const { lhr } = result;
      const report = testInfo.outputPath(
        `lighthouse-${path === "/" ? "home" : path.slice(1).replaceAll("/", "-")}.html`,
      );
      writeFileSync(report, result.report as string);
      const scores = Object.fromEntries(
        Object.entries(lhr.categories).map(([id, c]) => [id, c.score]),
      );
      const metric = (id: string) => lhr.audits[id]?.numericValue;
      const measured = {
        scores,
        lcp: metric("largest-contentful-paint"),
        cls: metric("cumulative-layout-shift"),
        tbt: metric("total-blocking-time"),
      };
      await testInfo.attach(`lighthouse ${path}`, {
        body: JSON.stringify(measured, null, 2),
        contentType: "application/json",
      });
      expect(
        lhr.runtimeError,
        JSON.stringify(lhr.runtimeError),
      ).toBeUndefined();
      for (const id of ["performance", "seo", "best-practices"]) {
        expect(scores[id], `${id}: see ${report}`).toBeGreaterThanOrEqual(
          minimumScore,
        );
      }
      return measured;
    } finally {
      await browser.close();
    }
  }

  // Verifies: FR-PUB-02/AC3, NFR-PERF-16, NFR-SEO-04
  test("the home page scores at least 95 for performance, SEO, and best practices on a throttled phone", async () => {
    test.setTimeout(180_000);
    const measured = await audit("/");
    // NFR-PERF-16 and NFR-SEO-04: the largest content in under 2 s, and
    // no layout shift that counts. Interaction to Next Paint needs a
    // person to interact; the page runs no script, so the blocking time
    // that stands for it in the lab is none.
    expect(measured.lcp).toBeLessThan(2_000);
    expect(measured.cls).toBeLessThan(0.1);
    expect(measured.tbt).toBeLessThan(200);
  });

  // Verifies: FR-PUB-02/AC3
  test("a page of the documentation scores at least 95 for performance, SEO, and best practices on a throttled phone", async () => {
    test.setTimeout(180_000);
    const measured = await audit(representativeDocsPage);
    expect(measured.cls).toBeLessThan(0.1);
    expect(measured.tbt).toBeLessThan(200);
  });
});
