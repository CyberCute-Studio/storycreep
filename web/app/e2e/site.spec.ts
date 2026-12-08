// The public site, as an instance with STORYCREEP_PUBLIC_SITE on serves it
// from its binary (PRD FR-PUB-01, FR-PUB-02, NFR-SEO-04, NFR-PERF-16): every
// page that its sitemap lists, read with JavaScript off, and Lighthouse's
// audit of the home page on a throttled phone. The binary embeds the site
// once web/site is built (pnpm --filter @storycreep/site build), which CI
// does before these tests, and a run without it skips them here and fails
// them in CI.

import { writeFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { chromium, expect, test } from "@playwright/test";
import lighthouse from "lighthouse";
import { port } from "./environment.ts";
import { freePort, type Instance, startInstance } from "./instance.ts";

/** The marketing pages that the site has, at their paths (FR-PUB-01). */
const marketingPages = [
  "/",
  "/changelog",
  "/features",
  "/legal/licence",
  "/legal/privacy",
  "/legal/terms",
  "/self-hosting",
];

/** Lighthouse's lowest scores that the home page must have (FR-PUB-02 AC3). */
const minimumScore = 0.95;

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
    const sitemap = await (await fetch(`${base}/sitemap.xml`)).text();
    const paths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
      (m) => new URL(m[1]).pathname,
    );
    expect(paths.sort()).toEqual(marketingPages);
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
      for (const path of paths) {
        const res = await page.goto(path);
        expect(res?.status(), path).toBe(200);
        await expect(page.locator("h1"), path).toHaveCount(1);
        await expect(page.locator("h1"), path).toBeVisible();
        const text = await page.locator("main").innerText();
        expect(text.length, path).toBeGreaterThan(100);
        // The canonical URL names the instance's own public URL.
        await expect(
          page.locator('link[rel="canonical"]'),
          path,
        ).toHaveAttribute("href", base + path);
      }
      expect(scripts).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("every page passes axe's checks", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: (instance as Instance).url,
    });
    try {
      const page = await context.newPage();
      for (const path of [...marketingPages, "/no-such-page"]) {
        await page.goto(path);
        const results = await new AxeBuilder({ page }).analyze();
        expect(results.violations, path).toEqual([]);
      }
    } finally {
      await context.close();
    }
  });

  // Lighthouse's audit, in its default settings: a mid-range phone on a
  // throttled 4G connection, simulated.
  // Verifies: FR-PUB-02/AC3, NFR-PERF-16, NFR-SEO-04
  test("the home page scores at least 95 for performance, SEO, and best practices on a throttled phone", async () => {
    const testInfo = test.info();
    test.setTimeout(180_000);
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
      const result = await lighthouse(`${(instance as Instance).url}/`, {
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
      const report = testInfo.outputPath("lighthouse.html");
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
      await testInfo.attach("lighthouse", {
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
      // NFR-PERF-16 and NFR-SEO-04: the largest content in under 2 s, and
      // no layout shift that counts. Interaction to Next Paint needs a
      // person to interact; the page runs no script, so the blocking time
      // that stands for it in the lab is none.
      expect(measured.lcp).toBeLessThan(2_000);
      expect(measured.cls).toBeLessThan(0.1);
      expect(measured.tbt).toBeLessThan(200);
    } finally {
      await browser.close();
    }
  });
});
