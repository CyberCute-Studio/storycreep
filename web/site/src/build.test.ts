// The site's build, run as package.json's build script runs it, into a
// directory of the test's own: once with no setting but an empty directory
// of the documentation's archives, so that the archives that the
// repository's docs-versions comes to hold do not change its pages, and
// once with every link, the release notes' directory, the release that it
// documents, and the directory of the documentation's archives set, the
// archives of releases 0.9 and 1.0 made of the first build (PRD FR-PUB-01,
// FR-PUB-02, FR-PUB-06, FR-PUB-08, FR-PUB-09, NFR-SEO-01–06). Each build
// runs the site's check (check.ts), which fails the build on any problem it
// finds, and the tests check its output again.

import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogs } from "@storycreep/shared/i18n";
import { type DefaultTreeAdapterMap, parse } from "parse5";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { validateAtom } from "./atom";
import {
  checkFeeds,
  checkSite,
  NOT_FOUND_PAGE,
  pagePath,
  siteFiles,
} from "./check";
import { SEARCH_INDEX_DIR, SEARCH_PAGE } from "./docs";
import { FEED_TYPE, feedPath, NO_RELEASE_UPDATED } from "./feed";
import { LOCALES, localeOfPath, localisedPath, sourcePathOf } from "./locales";
import { escapeText, slug } from "./reference/html";
import { README, releaseNoteFiles } from "./releases";
import {
  DEFAULT_REPOSITORY,
  LINK_VARIABLES,
  PUBLIC_ORIGIN,
  RELEASE_NOTES_VARIABLE,
  VERSION_VARIABLE,
} from "./settings";
import { ARCHIVES_VARIABLE, archiveDocs } from "./versions";

const site = fileURLToPath(new URL("..", import.meta.url));
const repositoryRoot = fileURLToPath(new URL("../../..", import.meta.url));
const repositoryNotes = join(repositoryRoot, "docs", "release-notes");

/** Reports whether the build's file is a page of the documentation, in either language. */
function isDocs(file: string): boolean {
  const path = sourcePathOf(pagePath(file));
  return path === "/docs" || path.startsWith("/docs/");
}

/** The pages of a path that the site does not have, in English and in Czech. */
const notFoundPages = [NOT_FOUND_PAGE, `cs/${NOT_FOUND_PAGE}`];

/** The documentation's search pages, in English and in Czech. */
const searchPages = [SEARCH_PAGE, `cs/${SEARCH_PAGE}`];

/** The public pages of the site but its documentation, at their paths (FR-PUB-01). */
const englishPages = [
  "/",
  "/changelog",
  "/features",
  "/legal/licence",
  "/legal/privacy",
  "/legal/terms",
  "/self-hosting",
];

/** The same, and each one's Czech version, all of which the catalog translates (FR-PUB-08). */
const publicPages = [
  ...englishPages,
  ...englishPages.map((p) => localisedPath(p, "cs")),
].sort();

/**
 * Returns the canonical URL and the hreflang links of a page, the latter by
 * language, as absolute URLs.
 */
function headOf(html: string): {
  canonical?: string;
  alternates: Record<string, string>;
} {
  return {
    canonical: /<link rel="canonical" href="([^"]+)">/.exec(html)?.[1],
    alternates: Object.fromEntries(
      [
        ...html.matchAll(
          /<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g,
        ),
      ].map((m) => [m[1], m[2]]),
    ),
  };
}

/**
 * Returns the texts of the article of a page of the documentation, each
 * trimmed, but those of its code, and those of what an element of the
 * article marks as English, as the Czech page of a reference marks what the
 * OpenAPI document and the JSON Schemas write.
 */
function unmarkedArticleTexts(html: string): string[] {
  const out: string[] = [];
  const visit = (node: DefaultTreeAdapterMap["node"], inArticle: boolean) => {
    if (node.nodeName === "#text") {
      const value = (node as DefaultTreeAdapterMap["textNode"]).value.trim();
      if (inArticle && value !== "") {
        out.push(value);
      }
      return;
    }
    if (["code", "pre", "script"].includes(node.nodeName)) {
      return;
    }
    const article = inArticle || node.nodeName === "article";
    const attrs = "attrs" in node ? node.attrs : [];
    if (article && attrs.some((a) => a.name === "lang" && a.value === "en")) {
      return;
    }
    for (const child of "childNodes" in node ? node.childNodes : []) {
      visit(child, article);
    }
  };
  visit(parse(html), false);
  return out;
}

/** The changelog's article of a release, which holds its note. */
const releaseRE = /<article\b[^>]*\bdata-release=[\s\S]*?<\/article>/g;

/** Returns the versions of the releases that a changelog lists, in its order. */
function changelogVersions(html: string): string[] {
  return [...html.matchAll(/data-release="([^"]+)"/g)].map((m) => m[1]);
}

/** Returns the entries of a feed, in its order. */
function feedEntries(xml: string): string[] {
  return [...xml.matchAll(/<entry>[\s\S]*?<\/entry>/g)].map((m) => m[0]);
}

/** Returns the version of each entry of a feed, of its link to the release on the changelog, in its order. */
function feedVersions(xml: string): string[] {
  return feedEntries(xml).map(
    (e) =>
      /<link rel="alternate" type="text\/html" href="[^"#]*#v([^"]+)"\/>/.exec(
        e,
      )?.[1] ?? "",
  );
}

/** The links of the configured build. */
const configured = {
  github: "https://github.com/example-studio/storycreep",
  docs: "https://docs.example.com/storycreep/",
  hosted: "https://app.example.com/",
};

/** A link of an added release's note to the repository, as its tag has a file. */
const noteLink = `${DEFAULT_REPOSITORY}/blob/v98.0.0/deploy/README.md`;

/** The release notes of the configured build, besides the repository's. */
const added = {
  "98.0.0.md": `---\nversion: 98.0.0\ndate: 2098-01-01\n---\n\nAn added release. [Run it](${noteLink}).\n\n### Deprecated\n\n- \`GET /api/v1/things\`: use \`GET /api/v1/items\` instead. It works until 2098-07-01, at least.\n`,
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
const archivesDir = join(root, "archives");
/** The plain build's directory of archives, which holds none. */
const noArchives = join(root, "no-archives");

/**
 * The pages of the documentation that FR-PUB-06 asks for at least, at their
 * paths: getting started, self-hosting with Docker Compose, backup and
 * restore, the narrative model, the expression language's reference, the
 * JSON Schemas' reference, the Godot addon's guide, and the REST API's
 * reference; the licensing FAQ of ADR-011 and the accessibility statement
 * of NFR-A11Y-02; and the tutorial that PRD §12.2 asks for.
 */
const requiredDocs = [
  "/docs/getting-started",
  "/docs/self-hosting",
  "/docs/backup-and-restore",
  "/docs/narrative-model",
  "/docs/reference/expression-language",
  "/docs/reference/schemas",
  "/docs/godot",
  "/docs/reference/api",
  "/docs/licensing",
  "/docs/accessibility",
  "/docs/first-game",
];

/**
 * Where the documentation describes what v1 adds, by each entry of PRD
 * §12.2's "In scope", a requirement or a few words: the page, with the
 * section's anchor unless the whole page is about it, and words that only
 * its description there has, which are not the section's heading alone.
 */
const v1Docs: Record<string, { at: string; says: string }> = {
  "FR-PUB-03": {
    at: "/docs/getting-started#try-the-demo",
    says: "Resume where you left off",
  },
  "FR-PUB-08": {
    at: "/docs/workspaces#languages",
    says: "shows the same page in the other language",
  },
  "FR-PUB-09": { at: "/docs/self-hosting#upgrading", says: "/changelog.atom" },
  "FR-AUTH-06": {
    at: "/docs/two-factor-authentication",
    says: "authenticator app",
  },
  "FR-TEN-06": {
    at: "/docs/workspaces#hand-a-workspace-over",
    says: "Transfer ownership",
  },
  "FR-TEN-08": { at: "/docs/workspaces#the-audit-log", says: "JSON Lines" },
  "FR-EDIT-12": {
    at: "/docs/writing-tools#frames-and-notes",
    says: "group frames",
  },
  "FR-EDIT-13": {
    at: "/docs/writing-tools#tidy-a-board",
    says: "Tidy the selection",
  },
  "FR-VAR-05": {
    at: "/docs/writing-tools#organise-the-variables",
    says: "Move to a folder…",
  },
  "FR-EXPR-05": {
    at: "/docs/narrative-model#game-functions",
    says: "register_function()",
  },
  "FR-DEP-05": {
    at: "/docs/writing-tools#why-is-this-gated",
    says: "Show the explanation",
  },
  "FR-PLAY-07": {
    at: "/docs/releases-and-playtests#playtest-links",
    says: "Send feedback",
  },
  "FR-SNAP-05": {
    at: "/docs/releases-and-playtests#restore-the-draft",
    says: "Restore the draft",
  },
  "FR-GODOT-11": {
    at: "/docs/godot#pulling-in-a-ci-build",
    says: "addons/storycreep/cli/pull.gd",
  },
  "FR-API-05": { at: "/docs/reference/api", says: "Deprecation and Sunset" },
  "FR-I18N-03": {
    at: "/docs/workspaces#languages",
    says: "English and Czech",
  },
  "email notifications for mentions": {
    at: "/docs/workspaces#mentions-and-notifications",
    says: "Email notifications",
  },
  "keyboard remapping": {
    at: "/docs/writing-tools#keys-of-your-own",
    says: "Add a key",
  },
  "docs expansion and tutorials": {
    at: "/docs/first-game",
    says: "a small game that runs in Godot",
  },
};

/** Returns the entries of PRD §12.2's "In scope", each requirement by its whole ID, as "FR-PUB-03, 08" names two. */
function v1Scope(): string[] {
  const prd = readFileSync(join(repositoryRoot, "docs", "PRD.md"), "utf8");
  const section = prd.slice(prd.indexOf("\n### 12.2 "));
  const scope = /^\*\*In scope\.\*\* (.+)\.$/m.exec(section)?.[1] ?? "";
  return scope.split(" · ").flatMap((entry) => {
    const prefix = /^(FR-[A-Z0-9]+-)\d+(?:,|$)/.exec(entry)?.[1];
    return prefix === undefined
      ? [entry]
      : entry
          .split(", ")
          .map((id) => (id.startsWith("FR-") ? id : prefix + id));
  });
}

/** Returns the text of the article of a page of the documentation, or of its section of the heading whose id is anchor, from after the heading up to the next one as high. */
function articleText(html: string, anchor?: string): string {
  const article = /<article\b[^>]*>([\s\S]*)<\/article>/.exec(html)?.[1] ?? "";
  let part = article;
  if (anchor !== undefined) {
    const [heading, level] =
      new RegExp(`<h([2-6]) id="${anchor}">[\\s\\S]*?</h\\1>`).exec(article) ??
      [];
    if (heading === undefined) {
      return "";
    }
    const from = article.slice(article.indexOf(heading) + heading.length);
    part = from.split(new RegExp(`<h[2-${level}] id=`))[0];
  }
  return part.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
}

beforeAll(() => {
  mkdirSync(noArchives);
  build(plain, { [ARCHIVES_VARIABLE]: noArchives });
  cpSync(repositoryNotes, notesDir, { recursive: true });
  for (const [name, data] of Object.entries(added)) {
    writeFileSync(join(notesDir, name), data);
  }
  // The archives of two releases, of which the configured build, of a
  // release of the second's minor version, serves only the first.
  archiveDocs(plain, "0.9.0", archivesDir, DEFAULT_REPOSITORY);
  archiveDocs(plain, "1.0.0", archivesDir, DEFAULT_REPOSITORY);
  build(custom, {
    [LINK_VARIABLES.github]: configured.github,
    [LINK_VARIABLES.docs]: configured.docs,
    [LINK_VARIABLES.hosted]: configured.hosted,
    [RELEASE_NOTES_VARIABLE]: notesDir,
    [ARCHIVES_VARIABLE]: archivesDir,
    [VERSION_VARIABLE]: "1.0.2",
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
        .filter((f) => !notFoundPages.includes(f) && !isDocs(f))
        .map(pagePath)
        .sort();
      expect(written).toEqual(publicPages);
      for (const [file, html] of pages(dir)) {
        // No script runs: the one script element of a page is its JSON-LD,
        // which is data, and its content is in its <main>. The search page
        // runs the search's script, and says without it that searching
        // needs it (FR-PUB-06 AC2).
        const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) =>
          m[1].trim(),
        );
        expect(
          scripts.every((a) => a === 'type="application/ld+json"'),
          file,
        ).toBe(!searchPages.includes(file));
        // A heading with text, which may start with a span, as one that
        // marks a part of it as English on a Czech page.
        expect(html, file).toMatch(
          /<main\b[^>]*>[\s\S]*<h1\b[^>]*>(?:<span\b[^>]*>)?[^<]+[\s\S]*<\/main>/,
        );
        expect(html, file).not.toMatch(/<noscript/);
      }
    }
  });

  // Verifies: FR-PUB-01/AC2
  test("refers to no script but the search page's own, and to nothing of the tool's bundle", () => {
    for (const dir of [plain, custom]) {
      // The search page's script, which its Czech version shares.
      const scriptsOf = (file: string) =>
        [
          ...read(dir, file).matchAll(/<script type="module" src="\/([^"]+)"/g),
        ].map((m) => m[1]);
      const own = scriptsOf(SEARCH_PAGE);
      expect(own).toHaveLength(1);
      expect(own[0]).toMatch(/^_astro\/[^/]+\.js$/);
      expect(scriptsOf(`cs/${SEARCH_PAGE}`)).toEqual(own);
      // The site's scripts are the search page's and Pagefind's.
      expect(
        siteFiles(dir).filter(
          (f) =>
            /\.m?js$/.test(f) &&
            !own.includes(f) &&
            !f.startsWith(`${SEARCH_INDEX_DIR}/`),
        ),
      ).toEqual([]);
      for (const [file, html] of pages(dir)) {
        expect(html, file).not.toMatch(/\/app\/assets|modulepreload/);
        if (!searchPages.includes(file)) {
          expect(html, file).not.toMatch(/\.m?js["'?#\s]/);
        }
      }
    }
  });

  // Verifies: FR-PUB-03/AC4
  test("leads to the demo from the home page in each language, and loads nothing of it", () => {
    for (const dir of [plain, custom]) {
      for (const [file, label] of [
        ["index.html", "Try the demo"],
        ["cs.html", "Vyzkoušet ukázku"],
      ]) {
        const home = read(dir, file);
        expect(home, file).toMatch(
          new RegExp(`<a href="/demo"[^>]*>${label}</a>`),
        );
        expect(home, file).not.toMatch(/<(?:link|script|iframe)\b[^>]*demo/);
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
    // The documentation is the site's own.
    expect(read(plain, "index.html")).toContain('href="/docs"');
    // The hosted service has no address until a build names one.
    expect(read(plain, "index.html")).not.toContain(">Try the hosted service<");

    // A development build links to the files of the main branch, and the
    // build of a release to those of its tag.
    for (const file of ["self-hosting.html", "docs/self-hosting.html"]) {
      expect(read(plain, file)).toContain(
        'href="https://github.com/CyberCute-Studio/storycreep/blob/main/deploy/docker-compose.yml"',
      );
      expect(read(custom, file)).toContain(
        `href="${configured.github}/blob/v1.0.2/deploy/docker-compose.yml"`,
      );
    }
    // A release's note leads where it says, to the release's own files and
    // advisories, which another repository need not have.
    expect(read(custom, "changelog.html")).toContain(`href="${noteLink}"`);
    // The archived pages' links to the repository lead to the build's too,
    // at the ref of the build that they were archived from, here the plain
    // build's main branch.
    const customPages = all(custom).replace(releaseRE, "");
    expect(read(custom, "docs/0.9/self-hosting.html")).toContain(
      `href="${configured.github}/blob/main/deploy/docker-compose.yml"`,
    );
    expect(customPages).not.toContain("github.com/CyberCute-Studio");
    expect(customPages).not.toContain("repository.storycreep.invalid");
    expect(customPages).toContain(`href="${configured.github}"`);
    expect(customPages).toContain(`href="${configured.docs}"`);
    expect(read(custom, "index.html")).toContain(`href="${configured.hosted}"`);
  });

  // Verifies: FR-PUB-01/AC4
  test("has no outbound address in a template, nor GitHub's in a page of the documentation", () => {
    const sources = (dir: string, extension: RegExp): string[] =>
      readdirSync(dir, { withFileTypes: true, recursive: true })
        .filter((e) => e.isFile() && extension.test(e.name))
        .map((e) => join(e.parentPath, e.name));
    for (const file of ["pages", "layouts", "components"].flatMap((d) =>
      sources(join(site, "src", d), /\.astro$/),
    )) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/https?:\/\//);
    }
    // A page of the collection links to a file of the repository with a
    // relative link, which the build leads to GitHub (repository-links.ts),
    // of the main branch or of a release's tag, and to the repository's
    // issues, and to its releases, which no file holds, with the default
    // repository's address, which the build leads to its own repository's
    // (siteURL): it names GitHub nowhere else, so that no link to a file
    // names a branch itself.
    const escaped = DEFAULT_REPOSITORY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const repositoryLink = new RegExp(
      `\\]\\(${escaped}/(?:issues|releases)(?:[/?#][^)\\s]*)?\\)`,
      "g",
    );
    for (const file of sources(join(site, "src", "content"), /\.mdx?$/)) {
      expect(
        readFileSync(file, "utf8").replace(repositoryLink, "]()"),
        file,
      ).not.toMatch(/github\.com/);
    }
    // The accessibility statement's link to the issues, and the tutorial's
    // to the addon's releases, lead to the configured build's repository.
    for (const [file, page] of [
      ["docs/accessibility.html", "issues"],
      ["docs/first-game.html", "releases"],
      ["cs/docs/first-game.html", "releases"],
    ]) {
      expect(read(custom, file), file).toContain(
        `href="${configured.github}/${page}"`,
      );
      expect(read(plain, file), file).toContain(
        `href="${DEFAULT_REPOSITORY}/${page}"`,
      );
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

  // The release's check, apicontract.CheckRelease, holds the note to every
  // deprecation that the release brings.
  // Verifies: FR-API-05/AC2
  test("lists the deprecations that a release's note has in the changelog, as the API's reference says", () => {
    for (const locale of ["en", "cs"] as const) {
      const file = (path: string) =>
        `${localisedPath(path, locale).slice(1)}.html`;
      const note = (
        read(custom, file("/changelog")).match(releaseRE) ?? []
      ).find((a) => a.includes('data-release="98.0.0"'));
      expect(note).toMatch(/<h3\b[^>]*>Deprecated<\/h3>/);
      expect(note).toContain(
        "<li><code>GET /api/v1/things</code>: use <code>GET /api/v1/items</code> instead. It works until 2098-07-01, at least.</li>",
      );
      expect(read(custom, file("/docs/reference/api"))).toContain(
        catalogs[locale]["site.docs.api.deprecations"],
      );
    }
  });

  // Verifies: FR-PUB-09/AC1
  test("writes the changelog's Atom feed in each language, which validates against Atom's schema, and names it on every page", async () => {
    for (const dir of [plain, custom]) {
      expect(await checkFeeds(dir, PUBLIC_ORIGIN)).toEqual([]);
      for (const locale of LOCALES) {
        const file = feedPath(locale).slice(1);
        expect(await validateAtom(read(dir, file)), file).toEqual([]);
      }
      for (const [file, html] of pages(dir)) {
        const named = [
          ...html.matchAll(
            /<link rel="alternate" type="([^"]+)" title="[^"]+" href="([^"]+)">/g,
          ),
        ].filter((m) => m[1] === FEED_TYPE);
        expect(
          named.map((m) => m[2]),
          file,
        ).toEqual([feedPath(localeOfPath(pagePath(file)))]);
      }
      expect(read(dir, "changelog.html")).toContain(
        `<a href="/changelog.atom" type="${FEED_TYPE}">Subscribe to the Atom feed of the releases</a>`,
      );
      expect(read(dir, "cs/changelog.html")).toContain(
        `<a href="/cs/changelog.atom" type="${FEED_TYPE}">Odebírat kanál Atom s vydáními</a>`,
      );
    }
  });

  // Verifies: FR-PUB-09/AC2, NFR-SEC-17
  test("lists every release note in the feed, newest first, with no change to the feed", () => {
    const repository = releaseNoteFiles(repositoryNotes).map((f) =>
      f.replace(/\.md$/, ""),
    );
    for (const locale of LOCALES) {
      const feedFile = feedPath(locale).slice(1);
      const changelogFile = `${localisedPath("/changelog", locale).slice(1)}.html`;
      // The feed's entries are the releases that the changelog lists, in
      // its order, in each build.
      const plainFeed = read(plain, feedFile);
      expect(feedVersions(plainFeed)).toEqual(
        changelogVersions(read(plain, changelogFile)),
      );
      expect([...feedVersions(plainFeed)].sort()).toEqual(
        [...repository].sort(),
      );
      if (repository.length === 0) {
        expect(plainFeed).toContain(`<updated>${NO_RELEASE_UPDATED}</updated>`);
      }
      // The configured build's notes are the repository's and two more, the
      // newest a security release, which the feed has, newest first, with
      // the feed's own file unchanged.
      const customFeed = read(custom, feedFile);
      expect(feedVersions(customFeed)).toEqual(
        changelogVersions(read(custom, changelogFile)),
      );
      expect([...feedVersions(customFeed)].sort()).toEqual(
        [...repository, "98.0.0", "99.0.0"].sort(),
      );
      expect(feedVersions(customFeed).slice(0, 2)).toEqual([
        "99.0.0",
        "98.0.0",
      ]);
      // The feed was updated as its newest release was.
      expect(customFeed.slice(0, customFeed.indexOf("<entry>"))).toContain(
        "<updated>2099-01-01T00:00:00Z</updated>",
      );
      const [security, added] = feedEntries(customFeed);
      expect(security).toContain(
        `<category term="security" label="${locale === "en" ? "Security release" : "Bezpečnostní vydání"}"/>`,
      );
      expect(security).toContain(
        locale === "en"
          ? "<title>Storycreep 99.0.0 (security release)</title>"
          : "<title>Storycreep 99.0.0 (bezpečnostní vydání)</title>",
      );
      expect(security).toContain("An added security release.");
      expect(added).not.toContain("<category");
      expect(added).toContain("<title>Storycreep 98.0.0</title>");
      expect(added).toContain(`href=&quot;${noteLink}&quot;`);
      // The notes are English, which the Czech feed says.
      expect(added).toContain(
        locale === "en"
          ? '<content type="html">'
          : '<content type="html" xml:lang="en">',
      );
    }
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
    const docsPath = (p: string) => sourcePathOf(p).startsWith("/docs");
    expect(listed.filter((p) => !docsPath(p)).sort()).toEqual(publicPages);
    // Every page of the documentation but its search page, whose results
    // are no page of their own, and a Czech copy of an English page, which
    // names the English page as its canonical URL (FR-PUB-08, plan note
    // N134).
    expect(listed.filter(docsPath).sort()).toEqual(
      [...pages(plain)]
        .filter(
          ([f, html]) =>
            isDocs(f) &&
            !searchPages.includes(f) &&
            headOf(html).canonical === PUBLIC_ORIGIN + pagePath(f),
        )
        .map(([f]) => pagePath(f))
        .sort(),
    );
    expect(listed).not.toContain("/docs/search");
    expect(listed).not.toContain("/cs/docs/search");
    expect(listed).toContain("/cs/docs/getting-started");
    expect(listed).not.toContain("/cs/docs/self-hosting");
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
      if (!notFoundPages.includes(file) && !searchPages.includes(file)) {
        // A Czech copy of an English page names the English page.
        const own = PUBLIC_ORIGIN + pagePath(file);
        const english = PUBLIC_ORIGIN + sourcePathOf(pagePath(file));
        expect([own, english], file).toContain(headOf(html).canonical);
      }
    }
  });
});

describe("the documentation's build", () => {
  /** The pages of the documentation of the build in dir, in either language, but its search pages. */
  const docsPages = (dir: string) =>
    [...pages(dir)].filter(([f]) => isDocs(f) && !searchPages.includes(f));

  // Verifies: FR-PUB-02/AC1
  test("has the pages that FR-PUB-06 asks for, each an Article", () => {
    const paths = docsPages(plain).map(([f]) => pagePath(f));
    expect(paths).toEqual(expect.arrayContaining(requiredDocs));
    expect(paths).toEqual(
      expect.arrayContaining(requiredDocs.map((p) => localisedPath(p, "cs"))),
    );
    for (const [file, html] of docsPages(plain)) {
      expect(html, file).toContain('"@type":"Article"');
    }
  });

  // Verifies: NFR-A11Y-02
  test("states that the script view is the canvas's accessible alternative", () => {
    const html = read(plain, "docs/accessibility.html");
    expect(html).toContain(
      "has a conforming alternative, the board\u2019s script view",
    );
    expect(html).toContain('<h2 id="the-script-view">The script view</h2>');
  });

  // PRD §12.2, "docs expansion and tutorials": the PRD's list is the
  // measure, so what v1 comes to add there needs its documentation too.
  test("describes everything that PRD §12.2 adds in v1, each on the page and in the section that is about it", () => {
    const scope = v1Scope();
    expect(scope.length).toBeGreaterThan(15);
    expect(Object.keys(v1Docs).sort()).toEqual([...scope].sort());
    for (const [entry, { at, says }] of Object.entries(v1Docs)) {
      const [path, anchor] = at.split("#");
      const text = articleText(read(plain, `${path.slice(1)}.html`), anchor);
      expect(text, `${entry} at ${at}`).toContain(says);
    }
  });

  test("marks the page that it is on in the menu of versions and in both navigations, the narrow screen's and the wide one's", () => {
    for (const [file, path] of [
      ["docs.html", "/docs"],
      ["docs/getting-started.html", "/docs/getting-started"],
    ]) {
      // In the page's <main>, after the site's own navigation, whose link
      // to the documentation is current on its home page.
      const html = read(plain, file);
      const current = html
        .slice(html.indexOf("<main"))
        .match(new RegExp(`<a href="${path}"[^>]*aria-current="page"`, "g"));
      expect(current, file).toHaveLength(3);
    }
  });

  // Verifies: FR-PUB-06/AC1
  test("generates the JSON Schemas' reference from every schema of the repository, with every definition and its JSON", () => {
    const schemaDir = join(repositoryRoot, "schema");
    let files = 0;
    const families = readdirSync(schemaDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
    for (const family of families) {
      const familyDir = join(schemaDir, family);
      for (const version of readdirSync(familyDir).filter((v) =>
        /^v\d+$/.test(v),
      )) {
        const schemas = readdirSync(join(familyDir, version)).filter((f) =>
          f.endsWith(".schema.json"),
        );
        if (schemas.length === 0) {
          continue;
        }
        const page = read(
          plain,
          `docs/reference/schemas/${family}/${version}.html`,
        );
        for (const file of schemas) {
          files++;
          const stem = slug(file.slice(0, -".schema.json".length));
          expect(page, file).toContain(`id="${stem}"`);
          const schema = JSON.parse(
            readFileSync(join(familyDir, version, file), "utf8"),
          ) as { $defs?: Record<string, unknown> };
          for (const [def, definition] of Object.entries(schema.$defs ?? {})) {
            expect(page, `${file}#${def}`).toContain(
              `id="${stem}-${slug(def)}"`,
            );
            // All that the definition says, as the fields of each object of
            // a oneOf, which its table does not show.
            expect(page, `${file}#${def}`).toContain(
              escapeText(JSON.stringify(definition, null, 2)),
            );
          }
        }
      }
    }
    expect(files).toBeGreaterThan(10);
  });

  // Verifies: FR-PUB-06/AC1
  test("generates the REST API's reference from the OpenAPI document, with every operation", () => {
    const doc = JSON.parse(
      readFileSync(
        join(repositoryRoot, "schema", "api", "v1", "openapi.json"),
        "utf8",
      ),
    ) as {
      paths: Record<
        string,
        Record<string, { operationId?: string; tags?: string[] }>
      >;
    };
    const index = read(plain, "docs/reference/api.html");
    let operations = 0;
    for (const item of Object.values(doc.paths)) {
      for (const op of Object.values(item)) {
        if (op.operationId === undefined) {
          continue;
        }
        operations++;
        for (const tag of op.tags ?? []) {
          const page = `docs/reference/api/${slug(tag)}.html`;
          expect(read(plain, page), op.operationId).toContain(
            `id="${op.operationId}"`,
          );
          expect(index, op.operationId).toContain(
            `href="/${page.slice(0, -".html".length)}#${op.operationId}"`,
          );
        }
      }
    }
    expect(operations).toBeGreaterThan(100);
  });

  // Verifies: FR-PUB-06/AC1
  test("shows the expression language's reference that the server generates", () => {
    const generated = readFileSync(
      join(
        site,
        "src",
        "content",
        "docs",
        "reference",
        "expression-language.md",
      ),
      "utf8",
    );
    expect(generated).toContain("Generated from server/internal/expr");
    const page = read(plain, "docs/reference/expression-language.html");
    const calls = [...generated.matchAll(/^\| `([a-z_]+\([^`]*\))` \|/gm)].map(
      (m) => m[1],
    );
    expect(calls.length).toBeGreaterThan(15);
    for (const call of calls) {
      expect(page, call).toContain(`<code>${call}</code>`);
    }
    expect(page).toMatch(/<pre[^>]*><code class="language-ebnf">script/);
  });

  // Verifies: FR-PUB-06/AC2
  test("indexes every page of the documentation for its search, and no other page", () => {
    for (const dir of [plain, custom]) {
      const entry = JSON.parse(
        read(dir, `${SEARCH_INDEX_DIR}/pagefind-entry.json`),
      ) as { languages: Record<string, { page_count: number }> };
      // An index of each language (FR-PUB-08): the Czech one holds the
      // Czech pages, those that show an English page among them.
      const czech = docsPages(dir).filter(([f]) => f.startsWith("cs/"));
      expect(czech.length).toBeGreaterThan(0);
      expect(entry.languages.en.page_count).toBe(
        docsPages(dir).length - czech.length,
      );
      expect(entry.languages.cs.page_count).toBe(czech.length);
      for (const [file, html] of pages(dir)) {
        expect(html.includes("data-pagefind-body"), file).toBe(
          isDocs(file) && !searchPages.includes(file),
        );
      }
      // Pagefind's user interfaces and its worker, which the search page
      // does without, are not served.
      expect(
        siteFiles(join(dir, SEARCH_INDEX_DIR)).filter((f) =>
          /ui\.|worker|highlight/.test(f),
        ),
      ).toEqual([]);
      for (const file of searchPages) {
        const search = read(dir, file);
        expect(search, file).toContain(
          '<meta name="robots" content="noindex">',
        );
        expect(search, file).toContain('id="search-needs-script"');
      }
    }
    // Every page of the documentation sends its query to the search page
    // of its language.
    for (const [file, html] of docsPages(plain)) {
      const action = file.startsWith("cs/")
        ? "/cs/docs/search"
        : "/docs/search";
      expect(html, file).toContain(
        `<form role="search" action="${action}" method="get"`,
      );
    }
  });

  test("serves the documentation of earlier releases, but not of its own minor version", () => {
    expect(existsSync(join(plain, "docs", "0.9.html"))).toBe(false);
    expect(existsSync(join(custom, "docs", "1.0.html"))).toBe(false);
    expect(existsSync(join(custom, "docs", "1.0"))).toBe(false);
    const archived = docsPages(custom).filter(([f]) =>
      f.startsWith("docs/0.9"),
    );
    // Each page of the documentation of the build that the archive was
    // made of, the English documentation.
    expect(
      archived.map(([f]) => pagePath(f).replace("/0.9", "")).sort(),
    ).toEqual(
      docsPages(plain)
        .filter(([f]) => !f.startsWith("cs/"))
        .map(([f]) => pagePath(f))
        .sort(),
    );
    const page = read(custom, "docs/0.9/getting-started.html");
    expect(page).toContain(
      "<title>Getting started · Storycreep 0.9 docs</title>",
    );
    expect(page).toContain(
      `<link rel="canonical" href="${PUBLIC_ORIGIN}/docs/0.9/getting-started">`,
    );
    expect(page).toContain('data-pagefind-filter="version:0.9"');
    expect(page).toContain("This is the documentation of Storycreep 0.9");
    expect(page).toContain('<input type="hidden" name="v" value="0.9">');
    // Its links to the documentation lead to the archive's pages.
    expect(page).toContain('href="/docs/0.9/self-hosting"');
    // The menu of versions of the current page leads to the archive's.
    const current = read(custom, "docs/getting-started.html");
    expect(current).toContain("Version: 1.0.2");
    expect(current).toContain('href="/docs/0.9/getting-started"');
    expect(read(custom, "sitemap.xml")).toContain(
      `<loc>${PUBLIC_ORIGIN}/docs/0.9/getting-started</loc>`,
    );
    expect(read(plain, "docs/getting-started.html")).toContain(
      "Version: development",
    );
  });
});

describe("the site in Czech", () => {
  /** The pages of the build in dir that search engines index, at their paths, with their HTML. */
  const indexed = (dir: string) =>
    [...pages(dir)]
      .filter(
        ([f, html]) =>
          !notFoundPages.includes(f) &&
          !searchPages.includes(f) &&
          !html.includes('content="noindex"'),
      )
      .map(([f, html]) => ({ path: pagePath(f), html }));

  test("has a Czech version of every page, in the catalog's Czech, whose language switcher leads to the English page at the same path", () => {
    for (const dir of [plain, custom]) {
      const paths = new Set([...pages(dir).keys()].map(pagePath));
      for (const [file, html] of pages(dir)) {
        const path = pagePath(file);
        const czech = file.startsWith("cs/") || file === "cs.html";
        expect(html, file).toContain(`<html lang="${czech ? "cs" : "en"}">`);
        if (notFoundPages.includes(file)) {
          continue;
        }
        const source = sourcePathOf(path);
        expect(paths.has(localisedPath(source, "cs")), file).toBe(true);
        // The switcher leads to the other version, at the same path.
        const other = czech ? source : localisedPath(source, "cs");
        const language = czech ? "en" : "cs";
        expect(html, file).toContain(
          `<a href="${other}" hreflang="${language}" lang="${language}" data-language-switch`,
        );
      }
    }
    expect(read(plain, "cs.html")).toContain(
      "Větvené příběhy, které drží pohromadě",
    );
    expect(read(plain, "cs/legal/privacy.html")).toContain(
      "Tato stránka je šablona",
    );
    // The archive of an earlier release has its Czech pages too.
    expect(
      existsSync(join(custom, "cs", "docs", "0.9", "getting-started.html")),
    ).toBe(true);
    // A path under /cs that the site does not have has a Czech page, whose
    // switcher leads to the English home page.
    const notFound = read(plain, `cs/${NOT_FOUND_PAGE}`);
    expect(notFound).toContain("Stránka nenalezena");
    expect(notFound).toContain(
      '<a href="/" hreflang="en" lang="en" data-language-switch',
    );
  });

  // Verifies: FR-PUB-08/AC1
  test("names the English and the Czech version of each translated page, and x-default, alike on both", () => {
    for (const dir of [plain, custom]) {
      const heads = new Map(
        indexed(dir).map(({ path, html }) => [path, headOf(html)]),
      );
      let pairs = 0;
      for (const [path, head] of heads) {
        if (head.canonical !== PUBLIC_ORIGIN + path) {
          continue;
        }
        const source = sourcePathOf(path);
        const english = PUBLIC_ORIGIN + source;
        const czech = PUBLIC_ORIGIN + localisedPath(source, "cs");
        expect(head.alternates.en, path).toBe(english);
        expect(head.alternates["x-default"], path).toBe(english);
        const translated =
          heads.get(localisedPath(source, "cs"))?.canonical === czech;
        expect(head.alternates.cs, path).toBe(translated ? czech : undefined);
        // Reciprocal: each version that the page names names the same.
        for (const url of Object.values(head.alternates)) {
          expect(
            heads.get(url.slice(PUBLIC_ORIGIN.length))?.alternates,
            `${path} → ${url}`,
          ).toEqual(head.alternates);
        }
        if (translated && !path.startsWith("/cs")) {
          pairs++;
        }
      }
      // Every marketing page, the documentation's home page, the six pages
      // translated into Czech, and the generated references.
      expect(pairs).toBeGreaterThan(englishPages.length + 7);
      for (const path of [
        ...englishPages,
        "/docs",
        "/docs/getting-started",
        "/docs/first-game",
        "/docs/narrative-model",
        "/docs/reference/api",
      ]) {
        expect(heads.get(path)?.alternates, path).toEqual({
          en: PUBLIC_ORIGIN + path,
          cs: PUBLIC_ORIGIN + localisedPath(path, "cs"),
          "x-default": PUBLIC_ORIGIN + path,
        });
      }
    }
    const czech = read(plain, "cs/docs/getting-started.html");
    expect(czech).toContain("<title>Začínáme · Dokumentace Storycreep</title>");
    expect(czech).toContain(
      '<h2 id="spuštění-storycreep">Spuštění Storycreep</h2>',
    );
    // What the translation keeps in English, the Godot editor's menus and
    // the titles of the English pages and sections that it links to, is
    // marked as English.
    expect(czech).toContain(
      '<strong><span lang="en">Project → Project Settings → Plugins</span></strong>',
    );
    expect(czech).toContain(
      '<a href="/cs/docs/godot#running-the-narrative"><span lang="en">Running the narrative</span></a>',
    );
  });

  // Verifies: FR-PUB-08/AC2
  test("shows a page that has no Czech translation in English at its Czech path, as a copy of the English page", () => {
    for (const dir of [plain, custom]) {
      for (const file of [
        "cs/docs/self-hosting.html",
        "cs/docs/reference/expression-language.html",
      ]) {
        const html = read(dir, file);
        const english = read(dir, file.slice("cs/".length));
        const path = sourcePathOf(pagePath(file));
        // No empty page: the English article, marked as English, under a
        // Czech note, in the Czech frame.
        expect(html, file).toContain('<html lang="cs">');
        expect(html, file).toMatch(/<article lang="en"/);
        expect(html, file).toContain("Tato stránka zatím nemá český překlad");
        const h1 = /<h1[^>]*>([^<]+)<\/h1>/.exec(english)?.[1];
        expect(h1, file).toBeTruthy();
        expect(html, file).toContain(`>${h1}</h1>`);
        const body = (page: string) =>
          /<div class="docs prose mt-6" data-docs-body(?:="")?>([\s\S]*?)<\/div>\s*<\/article>/.exec(
            page,
          )?.[1] ?? "";
        expect(body(html).length, file).toBeGreaterThan(1000);
        // It names the English page, and no version, and the English page
        // names no Czech version.
        expect(headOf(html), file).toEqual({
          canonical: PUBLIC_ORIGIN + path,
          alternates: {},
        });
        expect(headOf(english).alternates, file).toEqual({
          en: PUBLIC_ORIGIN + path,
          "x-default": PUBLIC_ORIGIN + path,
        });
        // Its article is the English page's, of the English site.
        const article = (page: string) =>
          JSON.parse(
            /<script type="application\/ld\+json">([^<]*)<\/script>/.exec(
              page,
            )?.[1] ?? "null",
          );
        const { headline, isPartOf } = article(english);
        expect(isPartOf.url, file).toBe(`${PUBLIC_ORIGIN}/`);
        expect(article(html), file).toMatchObject({
          headline,
          url: PUBLIC_ORIGIN + path,
          inLanguage: "en",
          isPartOf,
        });
        expect(read(dir, "sitemap.xml"), file).not.toContain(
          `<loc>${PUBLIC_ORIGIN}${localisedPath(path, "cs")}</loc>`,
        );
      }
      // The archived page of an earlier release, which the archive keeps
      // in English.
      if (dir === custom) {
        expect(
          headOf(read(dir, "cs/docs/0.9/getting-started.html")).canonical,
        ).toBe(`${PUBLIC_ORIGIN}/docs/0.9/getting-started`);
      }
    }
    // The links of the English content lead to the Czech pages.
    expect(read(plain, "cs/docs/self-hosting.html")).toContain(
      'href="/cs/docs/reference/configuration',
    );
  });

  test("marks what the references show of the OpenAPI document and the JSON Schemas as English on their Czech pages", () => {
    // A text that the Czech page of a reference shows unmarked, alike on
    // its English page, is what the documents write, unless it is a message
    // of the catalog that Czech writes as English does, as "REST API".
    const messages = new Set(Object.values(catalogs.cs ?? {}));
    const references = [...pages(plain).keys()].filter((f) =>
      /^cs\/docs\/reference\/(?:schemas|api)(?:\/|\.html$)/.test(f),
    );
    expect(references.length).toBeGreaterThan(20);
    for (const file of references) {
      const english = new Set(
        unmarkedArticleTexts(read(plain, file.slice("cs/".length))),
      );
      expect(
        unmarkedArticleTexts(read(plain, file)).filter(
          (text) =>
            english.has(text) && !messages.has(text) && /\p{L}{2}/u.test(text),
        ),
        file,
      ).toEqual([]);
    }
    // The heading of a family's page is its English title, and that of a
    // tag's page the catalog's Czech around the tag's English name.
    expect(read(plain, "cs/docs/reference/schemas/published/v1.html")).toMatch(
      /<h1[^>]*><span lang="en">Storycreep published format, version 1<\/span><\/h1>/,
    );
    expect(read(plain, "cs/docs/reference/api/projects.html")).toContain(
      '>API: <span lang="en">Projects</span></h1>',
    );
  });
});
