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

/**
 * A heading of a note's HTML, with the id that the Markdown processor gives
 * each heading, of its text alone, which another note's heading of the same
 * text has too, as each one's "Fixed", on the one page that lists every
 * note: the changelog takes the id out.
 */
const headingIdRE = /<(h[1-6]) id="[^"]*">/g;

/**
 * The start of the section of a note's footnotes, as the Markdown processor
 * writes it. A note has none: the ids of its footnotes and its links to them,
 * as user-content-fn-1, are every other note's too, on the one page that
 * lists every note, where a footnote's link would lead to another release's
 * footnote.
 */
const footnotesHTML = "<section data-footnotes";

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
 * vulnerability, security: true, and no footnotes. It throws an error that
 * names the file of a note that is not such a file, which fails the build,
 * rather than leave the release off the page.
 */
export async function readReleases(dir: string): Promise<Release[]> {
  const markdown = await createMarkdownProcessor({ syntaxHighlight: false });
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
    const { code } = await markdown.render(content);
    if (code.includes(footnotesHTML)) {
      throw fail(
        "the note has footnotes, whose links would lead to another note's on the page that lists them all",
      );
    }
    releases.push({
      version,
      date,
      security: frontmatter.security === true,
      html: code.replace(headingIdRE, "<$1>"),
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
