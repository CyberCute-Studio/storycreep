// The release notes that /changelog is built from (PRD FR-PUB-01 AC5, plan
// note N7): one Markdown file for each release, in a directory of the
// repository, docs/release-notes, unless the build's environment names
// another (settings.ts). Adding a file adds the release to the page with no
// change to the page.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createMarkdownProcessor,
  parseFrontmatter,
  type RehypePlugin,
} from "@astrojs/markdown-remark";

/** A release, as its note describes it. */
export interface Release {
  /** The release's version, MAJOR.MINOR.PATCH, with a pre-release's suffix if it has one. */
  version: string;
  /** The day of the release, as YYYY-MM-DD. */
  date: string;
  /** Whether the release fixes a vulnerability (PRD NFR-SEC-17). */
  security: boolean;
  /** The note's body, as HTML. */
  html: string;
}

/**
 * A version, as a file of the directory is named after it, with .md: the
 * semantic version's three numbers, and an optional pre-release suffix.
 */
const versionRE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?$/;

/** A date of the frontmatter, as YYYY-MM-DD. */
const dateRE = /^\d{4}-\d{2}-\d{2}$/;

/** The file of the directory that describes it, and is no release's. */
export const README = "README.md";

/** The line of a note's frontmatter that gives its date, quoted or not. */
const dateLineRE = /^date:[ \t]*(["']?)(\d{4}-\d{2}-\d{2})\1[ \t]*(?:#.*)?$/m;

/**
 * Returns the date of a note's frontmatter, raw, its text, as YYYY-MM-DD,
 * or undefined if it gives none, or one that is not a day of the calendar.
 * It reads the text rather than what YAML made of it, which takes
 * 2027-02-30 for the 2nd of March.
 */
function dateOf(raw: string): string | undefined {
  const value = dateLineRE.exec(raw)?.[2];
  if (value === undefined || !dateRE.test(value)) {
    return undefined;
  }
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value)
    ? value
    : undefined;
}

/**
 * Compares two versions by precedence, as semantic versioning orders them:
 * by their numbers, and a pre-release before its release.
 */
export function compareVersions(a: string, b: string): number {
  const pa = versionRE.exec(a);
  const pb = versionRE.exec(b);
  if (pa === null || pb === null) {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) {
      return d;
    }
  }
  const [ra, rb] = [pa[4], pb[4]];
  if (ra === rb) {
    return 0;
  }
  if (ra === undefined || rb === undefined) {
    return ra === undefined ? 1 : -1;
  }
  const xa = ra.split(".");
  const xb = rb.split(".");
  for (let i = 0; i < Math.min(xa.length, xb.length); i++) {
    const na = /^\d+$/.test(xa[i]);
    const nb = /^\d+$/.test(xb[i]);
    if (na && nb) {
      const d = Number(xa[i]) - Number(xb[i]);
      if (d !== 0) {
        return d;
      }
    } else if (na !== nb) {
      return na ? -1 : 1;
    } else if (xa[i] !== xb[i]) {
      return xa[i] < xb[i] ? -1 : 1;
    }
  }
  return xa.length - xb.length;
}

/** A node of the HTML that a note becomes, as much of it as releaseHeadingIds reads. */
interface HtmlNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HtmlNode[];
}

/** Returns the text of node and of every node under it. */
function textOf(node: HtmlNode): string {
  return node.type === "text"
    ? (node.value ?? "")
    : (node.children ?? []).map(textOf).join("");
}

/**
 * Returns the slug of a heading's text: its letters, marks, digits, spaces,
 * hyphens, and underscores, in lower case, with a hyphen for each space.
 */
function slugOf(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{N} _-]/gu, "")
    .replace(/ /g, "-");
}

/**
 * A rehype plugin that gives each heading of a note an id of its release's,
 * as v1.2.0_fixed for the heading "Fixed" of 1.2.0's note, of the version
 * that render is given as the note's frontmatter, which rehypeHeadingIds
 * keeps: the id of its text alone would be the same heading's of every other
 * note on the page, as each one's "Fixed" (docs/release-notes/README.md). A
 * version holds no "_", so no heading's id is another release's,
 * v<version>, which the changelog gives its heading.
 */
const releaseHeadingIds: RehypePlugin = () => (tree, file) => {
  const version = String(file.data.astro?.frontmatter?.version);
  const taken = new Set<string>();
  const walk = (node: HtmlNode) => {
    if (node.type === "element" && /^h[1-6]$/.test(node.tagName ?? "")) {
      const base = `v${version}_${slugOf(textOf(node))}`;
      let id = base;
      for (let n = 1; taken.has(id); n++) {
        id = `${base}-${n}`;
      }
      taken.add(id);
      node.properties = { ...node.properties, id };
      return;
    }
    for (const child of node.children ?? []) {
      walk(child);
    }
  };
  walk(tree as unknown as HtmlNode);
};

/**
 * Returns the release-note files of dir: every Markdown file but its
 * README, by name.
 */
export function releaseNoteFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md") && e.name !== README)
    .map((e) => e.name)
    .sort();
}

/**
 * Reads the release notes of dir, the newest release first. A note is a
 * Markdown file named after its version, as 1.2.0.md, with a frontmatter
 * that gives the version again, the date, and, for a release that fixes a
 * vulnerability, security: true. It throws an error that names the file of
 * a note that is not such a file, which fails the build, rather than leave
 * the release off the page.
 */
export async function readReleases(dir: string): Promise<Release[]> {
  const markdown = await createMarkdownProcessor({
    syntaxHighlight: false,
    rehypePlugins: [releaseHeadingIds],
  });
  const releases: Release[] = [];
  for (const name of releaseNoteFiles(dir)) {
    const file = join(dir, name);
    const fail = (why: string) =>
      new Error(
        `${file}: ${why}; a release note is named after its version, as 1.2.0.md, and its frontmatter gives version, date (YYYY-MM-DD), and optionally security: true`,
      );
    const version = name.slice(0, -".md".length);
    if (!versionRE.test(version)) {
      throw fail("the name is not a version");
    }
    let parsed: ReturnType<typeof parseFrontmatter>;
    try {
      parsed = parseFrontmatter(readFileSync(file, "utf8"));
    } catch (error) {
      throw fail(
        `the frontmatter does not parse (${(error as Error).message})`,
      );
    }
    const { frontmatter, rawFrontmatter, content } = parsed;
    if (String(frontmatter.version) !== version) {
      throw fail(`the frontmatter's version is not ${version}`);
    }
    const date = dateOf(rawFrontmatter);
    if (date === undefined) {
      throw fail("the frontmatter has no valid date");
    }
    if (
      frontmatter.security !== undefined &&
      typeof frontmatter.security !== "boolean"
    ) {
      throw fail("security is not true or false");
    }
    if (content.trim() === "") {
      throw fail("the note says nothing");
    }
    const { code } = await markdown.render(content, {
      frontmatter: { version },
    });
    releases.push({
      version,
      date,
      security: frontmatter.security === true,
      html: code,
    });
  }
  return releases.sort((a, b) =>
    a.date === b.date
      ? compareVersions(b.version, a.version)
      : a.date < b.date
        ? 1
        : -1,
  );
}
