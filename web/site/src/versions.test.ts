// The archives of the documentation of earlier releases (versions.ts): an
// archive keeps each page of the documentation of the build that it is made
// of, whose links lead to the archive's own pages, and a build serves every
// archive of a minor version before its own. build.test.ts makes an archive
// of a whole build of the site, and builds the site with it.

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { links, repositoryFile, siteRelease } from "./settings";
import {
  ARCHIVED_REPOSITORY,
  archiveDocs,
  MANIFEST,
  minorOf,
  readArchivedPage,
  readArchives,
  servedArchives,
} from "./versions";

/** The repository of the builds that the tests archive. */
const repository = "https://github.com/example-studio/storycreep";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Returns a new directory with files. */
function dirWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "storycreep-versions-"));
  dirs.push(dir);
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), data);
  }
  return dir;
}

/** Returns a page of the documentation as the layout writes it (layouts/Docs.astro). */
function docsPage(o: {
  title: string;
  body: string;
  version?: string;
  listed?: string;
}): string {
  return `<!doctype html><html lang="en"><head><title>${o.title} · Storycreep docs</title>
<meta name="description" content="About ${o.title}"></head><body><main>
<article data-pagefind-body data-docs-version="${o.version ?? "current"}" data-docs-title="${o.title}" ${o.listed ?? ""}>
<h1>${o.title}</h1><div class="docs prose" data-docs-body>${o.body}</div></article></main></body></html>`;
}

/** A site that a build wrote, with its documentation. */
function site(): string {
  return dirWith({
    "index.html": "<!doctype html><main>home</main>",
    "docs.html": docsPage({
      title: "Documentation",
      body: '<a href="/docs/guide">Guide</a> <a href="mailto:team@example.com">Mail</a>',
    }),
    "docs/guide.html": docsPage({
      title: "Guide",
      listed: 'data-docs-section="start" data-docs-order="10"',
      body: '<p>See <a href="/docs#top">the home</a>, <a href="/docs/search?q=x">search</a>, <a href="https://github.com/example-studio/storycreep/blob/main/deploy/README.md">the guide</a>, and <a href="https://github.com/example-studio/storycreep-x">another repository</a>.</p>',
    }),
    "docs/search.html": "<!doctype html><main>search</main>",
    "docs/0.9/guide.html": docsPage({
      title: "Old guide",
      version: "0.9",
      body: "<p>old</p>",
    }),
  });
}

describe("an archive of the documentation", () => {
  test("keeps each page's body, title, description, and place, with links to the archive's pages", () => {
    const out = dirWith({});
    const archive = archiveDocs(site(), "1.2.3", out, repository);
    expect(archive.version).toBe("1.2");
    expect(archive.release).toBe("1.2.3");
    expect(archive.pages).toEqual([
      { path: "", title: "Documentation", description: "About Documentation" },
      {
        path: "guide",
        title: "Guide",
        description: "About Guide",
        section: "start",
        order: 10,
      },
    ]);
    const guide = readFileSync(join(out, "1.2", "pages", "guide.html"), "utf8");
    expect(guide).toContain('<a href="/docs/1.2#top">the home</a>');
    // The search page is the site's own.
    expect(guide).toContain('<a href="/docs/search?q=x">search</a>');
    expect(guide).not.toContain("<h1>");
    // A link to the repository leads to the repository of the build that
    // serves the archive (PRD FR-PUB-01 AC4).
    expect(guide).toContain(
      `<a href="${ARCHIVED_REPOSITORY}/blob/main/deploy/README.md">the guide</a>`,
    );
    expect(guide).toContain(
      '<a href="https://github.com/example-studio/storycreep-x">another repository</a>',
    );
    const [archived] = readArchives(out);
    const served = readArchivedPage(
      archived,
      archived.pages[1],
      "https://forge.example.org/fork/",
    );
    expect(served).toContain(
      '<a href="https://forge.example.org/fork/blob/main/deploy/README.md">the guide</a>',
    );
    const home = readFileSync(join(out, "1.2", "pages", "index.html"), "utf8");
    expect(home).toContain('<a href="/docs/1.2/guide">Guide</a>');
    expect(home).toContain('<a href="mailto:team@example.com">Mail</a>');
    expect(readArchives(out).map((a) => a.version)).toEqual(["1.2"]);
  });

  test("replaces the archive of its minor version, as of an earlier patch release", () => {
    const out = dirWith({});
    archiveDocs(site(), "1.2.0", out, repository);
    archiveDocs(site(), "1.2.1", out, repository);
    const manifest = JSON.parse(
      readFileSync(join(out, "1.2", MANIFEST), "utf8"),
    );
    expect(manifest.release).toBe("1.2.1");
  });

  test("refuses a page with an image or a script, and a release that is not a version", () => {
    const withImage = site();
    writeFileSync(
      join(withImage, "docs", "guide.html"),
      docsPage({ title: "Guide", body: '<img src="/_astro/a.webp" alt="">' }),
    );
    expect(() =>
      archiveDocs(withImage, "1.0.0", dirWith({}), repository),
    ).toThrow(/can hold no <img>/);
    // A refused page leaves the archive of its version as it was.
    const out = dirWith({});
    archiveDocs(site(), "1.0.0", out, repository);
    expect(() => archiveDocs(withImage, "1.0.1", out, repository)).toThrow(
      /can hold no <img>/,
    );
    expect(readArchives(out).map((a) => a.release)).toEqual(["1.0.0"]);
    expect(() => archiveDocs(site(), "1.2", dirWith({}), repository)).toThrow(
      /is not a release's version/,
    );
  });

  test("refuses a page that a build would not serve from the archive", () => {
    // A path that is not of lowercase letters, digits, and hyphens, as a
    // file of the collection named with an underscore gives.
    const odd = site();
    writeFileSync(
      join(odd, "docs", "error_codes.html"),
      docsPage({ title: "Errors", body: "<p>e</p>" }),
    );
    const out = dirWith({});
    expect(() => archiveDocs(odd, "1.0.0", out, repository)).toThrow(
      /cannot list the page "error_codes"/,
    );
    expect(readArchives(out)).toEqual([]);
  });

  test("refuses a link to a page of the site that the archive does not hold", () => {
    // A later build checks the archive's links, and may not have the page.
    for (const href of ["/features", "/docs/missing", "/", "other.html"]) {
      const linked = site();
      writeFileSync(
        join(linked, "docs", "guide.html"),
        docsPage({ title: "Guide", body: `<a href="${href}">a page</a>` }),
      );
      const out = dirWith({});
      expect(() => archiveDocs(linked, "1.0.0", out, repository)).toThrow(
        `the link ${href} leads to a page of the site that the archive does not hold`,
      );
      expect(readArchives(out)).toEqual([]);
    }
  });

  test("keeps a link to the tool, as to its demo, which every build's check takes", () => {
    const linked = site();
    writeFileSync(
      join(linked, "docs", "guide.html"),
      docsPage({ title: "Guide", body: '<a href="/demo">the demo</a>' }),
    );
    const out = dirWith({});
    archiveDocs(linked, "1.0.0", out, repository);
    expect(readFileSync(join(out, "1.0", "pages", "guide.html"), "utf8")).toBe(
      '<a href="/demo">the demo</a>\n',
    );
  });

  test("reads an archive whose pages are each listed once, at an integer order", () => {
    const out = dirWith({});
    archiveDocs(site(), "1.0.0", out, repository);
    const file = join(out, "1.0", MANIFEST);
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    for (const pages of [
      [...manifest.pages, manifest.pages[1]],
      [manifest.pages[0], { ...manifest.pages[1], order: "x" }],
      [manifest.pages[0], { ...manifest.pages[1], section: undefined }],
    ]) {
      writeFileSync(file, JSON.stringify({ ...manifest, pages }));
      expect(() => readArchives(out)).toThrow(/is not one that it holds/);
    }
  });

  test("refuses a release before an archive that it finds, as of a checkout of a later release", () => {
    const out = dirWith({});
    archiveDocs(site(), "1.3.0", out, repository);
    expect(() => archiveDocs(site(), "1.2.5", out, repository)).toThrow(
      /holds the archive of 1\.3\.0, which is later than 1\.2\.5/,
    );
    expect(readArchives(out).map((a) => a.version)).toEqual(["1.3"]);
  });

  test("replaces the archive of an earlier patch of its minor version, and refuses a release before the archive's", () => {
    const out = dirWith({});
    archiveDocs(site(), "1.2.0-rc.1", out, repository);
    archiveDocs(site(), "1.2.0", out, repository);
    archiveDocs(site(), "1.2.1", out, repository);
    expect(() => archiveDocs(site(), "1.2.0", out, repository)).toThrow(
      /holds the archive of 1\.2\.1, which is later than 1\.2\.0:/,
    );
    expect(() => archiveDocs(site(), "1.2.1-rc.1", out, repository)).toThrow(
      /holds the archive of 1\.2\.1, which is later than 1\.2\.1-rc\.1:/,
    );
    archiveDocs(site(), "1.2.1", out, repository);
    expect(readArchives(out).map((a) => a.release)).toEqual(["1.2.1"]);
    // Pre-releases, in Semantic Versioning's order.
    const pre = dirWith({});
    archiveDocs(site(), "2.0.0-rc.2", pre, repository);
    for (const earlier of ["2.0.0-rc.1", "2.0.0-beta.9", "2.0.0-rc"]) {
      expect(() => archiveDocs(site(), earlier, pre, repository)).toThrow(
        /holds the archive of 2\.0\.0-rc\.2, which is later than/,
      );
    }
    archiveDocs(site(), "2.0.0-rc.10", pre, repository);
    expect(readArchives(pre).map((a) => a.release)).toEqual(["2.0.0-rc.10"]);
  });
});

describe("the archives that a build serves", () => {
  test("are every archive of a minor version before the build's own, the newest first", () => {
    // The README, and the files that a file manager leaves, are no archive.
    const out = dirWith({
      "README.md": "# Archives",
      ".DS_Store": "",
      "Thumbs.db": "",
    });
    archiveDocs(site(), "1.2.0", out, repository);
    archiveDocs(site(), "1.10.0", out, repository);
    archiveDocs(site(), "2.0.0", out, repository);
    const archives = readArchives(out);
    expect(archives.map((a) => a.version)).toEqual(["2.0", "1.10", "1.2"]);
    expect(servedArchives(archives, "2.1.0").map((a) => a.version)).toEqual([
      "2.0",
      "1.10",
      "1.2",
    ]);
    // A release before an archive's, as a patch of an older minor version,
    // serves neither its own minor version's nor the later one's.
    expect(
      servedArchives(archives, "1.10.4-rc.1").map((a) => a.version),
    ).toEqual(["1.2"]);
    // A development build serves every one.
    expect(servedArchives(archives, undefined)).toHaveLength(3);
    expect(minorOf("1.10.4-rc.1")).toBe("1.10");
  });

  test("refuse an archive that is not one, rather than leave its pages out", () => {
    expect(() => readArchives(dirWith({ "notes.txt": "x" }))).toThrow(
      /an archive is a directory named after its minor version/,
    );
    expect(() =>
      readArchives(
        dirWith({
          "1.0/manifest.json": JSON.stringify({
            version: "1.0",
            release: "1.1.0",
            pages: [],
          }),
        }),
      ),
    ).toThrow(/is not of the version 1.0/);
    expect(() =>
      readArchives(
        dirWith({
          "1.0/manifest.json": JSON.stringify({
            version: "1.0",
            release: "1.0.0",
            pages: [{ path: "", title: "Home", description: "d" }],
          }),
        }),
      ),
    ).toThrow(/is not one that it holds/);
    expect(readArchives(join(tmpdir(), "storycreep-no-such-dir"))).toEqual([]);
  });

  test("are of the release that the build's environment names, if any", () => {
    expect(siteRelease({})).toBeUndefined();
    expect(siteRelease({ STORYCREEP_SITE_VERSION: " 1.2.0 " })).toBe("1.2.0");
    expect(() => siteRelease({ STORYCREEP_SITE_VERSION: "main" })).toThrow(
      /STORYCREEP_SITE_VERSION.*STORYCREEP_VERSION/,
    );
  });

  test("link to the repository's files at the release's tag, or else at the main branch", () => {
    expect(repositoryFile(links({}), "deploy/docker-compose.yml")).toBe(
      "https://github.com/CyberCute-Studio/storycreep/blob/main/deploy/docker-compose.yml",
    );
    expect(
      repositoryFile(
        links({ STORYCREEP_SITE_VERSION: "1.2.0-rc.1" }),
        "deploy/docker-compose.yml",
      ),
    ).toBe(
      "https://github.com/CyberCute-Studio/storycreep/blob/v1.2.0-rc.1/deploy/docker-compose.yml",
    );
  });
});
