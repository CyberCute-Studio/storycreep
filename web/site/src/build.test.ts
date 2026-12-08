// The site's build, run as package.json's build script runs it, into a
// directory of the test's own: once with no setting, and once with every
// link and the release notes' directory set (PRD FR-PUB-01, FR-PUB-02,
// NFR-SEO-01–06). Each build runs the site's check (check.ts), which fails
// the build on any problem it finds, and the tests check its output again.

import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { checkSite, NOT_FOUND_PAGE, pagePath, siteFiles } from "./check";
import { README, releaseNoteFiles } from "./releases";
import {
  LINK_VARIABLES,
  PUBLIC_ORIGIN,
  RELEASE_NOTES_VARIABLE,
} from "./settings";

const site = fileURLToPath(new URL("..", import.meta.url));
const repositoryNotes = fileURLToPath(
  new URL("../../../docs/release-notes", import.meta.url),
);

/** The public pages of the site, at their paths (FR-PUB-01). */
const publicPages = [
  "/",
  "/changelog",
  "/features",
  "/legal/licence",
  "/legal/privacy",
  "/legal/terms",
  "/self-hosting",
];

/** The links of the configured build. */
const configured = {
  github: "https://github.com/example-studio/storycreep",
  docs: "https://docs.example.com/storycreep/",
  hosted: "https://app.example.com/",
};

/** The release notes of the configured build, besides the repository's. */
const added = {
  "98.0.0.md":
    "---\nversion: 98.0.0\ndate: 2098-01-01\n---\n\nAn added release.\n",
  "99.0.0.md":
    "---\nversion: 99.0.0\ndate: 2099-01-01\nsecurity: true\n---\n\nAn added security release.\n",
};

// The builds go under the site's own directory, not the system's temporary
// one: Astro renames the images it converts from web/site/.astro into the
// build, and a rename fails across volumes (EXDEV), as on CI's Windows
// runners, whose checkout is on D: and temporary directory on C:.
const results = join(site, "test-results");
mkdirSync(results, { recursive: true });
const root = mkdtempSync(join(results, "build-"));

/**
 * Builds the site into dir with env added to this process's environment,
 * without a variable of the site's own unless env sets it, and throws if
 * the build fails, with what it wrote.
 */
function build(dir: string, env: Record<string, string>): void {
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith("STORYCREEP_SITE_"),
    ),
  );
  const run = spawnSync(process.execPath, ["scripts/astro.ts", "build", dir], {
    cwd: site,
    env: { ...inherited, ...env },
    encoding: "utf8",
  });
  if (run.status !== 0) {
    throw new Error(`the site's build failed:\n${run.stdout}\n${run.stderr}`);
  }
}

/** Returns the file name of the build in dir. */
function read(dir: string, name: string): string {
  return readFileSync(join(dir, name), "utf8");
}

/** Returns the pages of the build in dir, by file name. */
function pages(dir: string): Map<string, string> {
  return new Map(
    siteFiles(dir)
      .filter((f) => f.endsWith(".html"))
      .map((f) => [f, read(dir, f)]),
  );
}

const plain = join(root, "plain");
const custom = join(root, "custom");
const notesDir = join(root, "notes");

beforeAll(() => {
  build(plain, {});
  cpSync(repositoryNotes, notesDir, { recursive: true });
  for (const [name, data] of Object.entries(added)) {
    writeFileSync(join(notesDir, name), data);
  }
  build(custom, {
    [LINK_VARIABLES.github]: configured.github,
    [LINK_VARIABLES.docs]: configured.docs,
    [LINK_VARIABLES.hosted]: configured.hosted,
    [RELEASE_NOTES_VARIABLE]: notesDir,
  });
}, 600_000);

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("the site's build", () => {
  // Verifies: FR-PUB-01/AC1, NFR-SEO-01
  test("writes every marketing page as HTML to be read without a script", () => {
    for (const dir of [plain, custom]) {
      expect(checkSite(dir, PUBLIC_ORIGIN)).toEqual([]);
      const written = [...pages(dir).keys()]
        .filter((f) => f !== NOT_FOUND_PAGE)
        .map(pagePath)
        .sort();
      expect(written).toEqual(publicPages);
      for (const [file, html] of pages(dir)) {
        // No script runs: the one script element of a page is its JSON-LD,
        // which is data, and its content is in its <main>.
        const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) =>
          m[1].trim(),
        );
        expect(
          scripts.every((a) => a === 'type="application/ld+json"'),
          file,
        ).toBe(true);
        expect(html, file).toMatch(
          /<main\b[^>]*>[\s\S]*<h1\b[^>]*>[^<]+[\s\S]*<\/main>/,
        );
        expect(html, file).not.toMatch(/<noscript/);
      }
    }
  });

  // Verifies: FR-PUB-01/AC2
  test("refers to no script, and to nothing of the tool's bundle", () => {
    for (const dir of [plain, custom]) {
      expect(siteFiles(dir).filter((f) => /\.m?js$/.test(f))).toEqual([]);
      for (const [file, html] of pages(dir)) {
        expect(html, file).not.toMatch(/\/app\/assets|\.m?js["'?#\s]/);
        expect(html, file).not.toMatch(/modulepreload/);
      }
    }
  });

  // Verifies: FR-PUB-01/AC4
  test("links to GitHub, the documentation, and the hosted service as its environment says", () => {
    const all = (dir: string) => [...pages(dir).values()].join("\n");
    const plainPages = all(plain);
    expect(plainPages).toContain(
      'href="https://github.com/CyberCute-Studio/storycreep"',
    );
    expect(plainPages).toContain(
      'href="https://github.com/CyberCute-Studio/storycreep#readme"',
    );
    // The hosted service has no address until a build names one.
    expect(read(plain, "index.html")).not.toContain(">Try the hosted service<");

    const customPages = all(custom);
    expect(customPages).not.toContain("github.com/CyberCute-Studio");
    expect(customPages).toContain(`href="${configured.github}"`);
    expect(customPages).toContain(
      `href="${configured.github}/blob/main/deploy/docker-compose.yml"`,
    );
    expect(customPages).toContain(`href="${configured.docs}"`);
    expect(read(custom, "index.html")).toContain(`href="${configured.hosted}"`);
  });

  // Verifies: FR-PUB-01/AC4
  test("has no outbound address in a template", () => {
    const dirs = ["pages", "layouts", "components"].map((d) =>
      join(site, "src", d),
    );
    const sources = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true, recursive: true })
        .filter((e) => e.isFile() && e.name.endsWith(".astro"))
        .map((e) => join(e.parentPath, e.name));
    for (const file of dirs.flatMap(sources)) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/https?:\/\//);
    }
  });

  // Verifies: FR-PUB-01/AC5, NFR-SEC-17
  test("lists every release note in the changelog, newest first, with no change to the page", () => {
    const versions = (html: string) =>
      [...html.matchAll(/data-release="([^"]+)"/g)].map((m) => m[1]);
    const repository = releaseNoteFiles(repositoryNotes).map((f) =>
      f.replace(/\.md$/, ""),
    );
    const plainChangelog = read(plain, "changelog.html");
    expect(versions(plainChangelog).sort()).toEqual([...repository].sort());
    if (repository.length === 0) {
      expect(plainChangelog).toContain("No release has been published yet.");
    }

    const customChangelog = read(custom, "changelog.html");
    expect(versions(customChangelog).sort()).toEqual(
      [...repository, "98.0.0", "99.0.0"].sort(),
    );
    expect(versions(customChangelog).slice(0, 2)).toEqual(["99.0.0", "98.0.0"]);
    const security = customChangelog.slice(
      customChangelog.indexOf('data-release="99.0.0"'),
      customChangelog.indexOf('data-release="98.0.0"'),
    );
    expect(security).toContain("Security release");
    expect(security).toContain("An added security release.");
    expect(customChangelog).toContain("An added release.");
    expect(readdirSync(notesDir)).toContain(README);
  });

  // Verifies: FR-PUB-02/AC1, NFR-SEO-02
  test("gives every page a title and a description of its own", () => {
    const titles = new Set<string>();
    const descriptions = new Set<string>();
    for (const [file, html] of pages(plain)) {
      const title = /<title>([^<]+)<\/title>/.exec(html)?.[1]?.trim();
      const description = /<meta name="description" content="([^"]+)"/
        .exec(html)?.[1]
        ?.trim();
      expect(title, file).toBeTruthy();
      expect(description, file).toBeTruthy();
      expect(titles.has(title as string), file).toBe(false);
      expect(descriptions.has(description as string), file).toBe(false);
      titles.add(title as string);
      descriptions.add(description as string);
    }
  });

  // Verifies: FR-PUB-02/AC2, NFR-SEO-03
  test("writes a sitemap of exactly the public pages, and a robots.txt that keeps crawlers out of the tool", () => {
    const sitemap = read(plain, "sitemap.xml");
    const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) =>
      m[1].slice(PUBLIC_ORIGIN.length),
    );
    expect(listed.sort()).toEqual(publicPages);
    expect(read(plain, "robots.txt").split("\n")).toEqual(
      expect.arrayContaining([
        "User-agent: *",
        "Disallow: /app/",
        `Sitemap: ${PUBLIC_ORIGIN}/sitemap.xml`,
      ]),
    );
  });

  // Verifies: NFR-SEO-06
  test("offers the screenshots in AVIF and WebP, with their dimensions, and lazy-loads all but the first", () => {
    const home = read(plain, "index.html");
    const images = [...home.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
    expect(images.length).toBe(3);
    expect(
      images.filter((img) => img.includes('fetchpriority="high"')).length,
    ).toBe(1);
    expect(images.filter((img) => img.includes('loading="lazy"')).length).toBe(
      2,
    );
    for (const img of images) {
      expect(img).toMatch(/ width="\d+"/);
      expect(img).toMatch(/ height="\d+"/);
    }
    expect([...home.matchAll(/type="image\/avif"/g)].length).toBe(3);
    expect([...home.matchAll(/type="image\/webp"/g)].length).toBe(3);
  });

  test("writes its absolute URLs at the origin that the server replaces", () => {
    for (const [file, html] of pages(plain)) {
      if (file !== NOT_FOUND_PAGE) {
        expect(html, file).toContain(
          `<link rel="canonical" href="${PUBLIC_ORIGIN}${pagePath(file)}">`,
        );
      }
    }
  });
});
