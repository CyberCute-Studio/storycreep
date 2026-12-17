// The changelog's feed (PRD FR-PUB-09, plan note N135): an Atom feed
// (RFC 4287) of the release notes that /changelog lists (releases.ts), one
// entry for each release, newest first, built with the page, so that a new
// note is in the feed at the site's next build with no change here. A
// release that fixes a vulnerability says so in its entry's title and
// category (NFR-SEC-17). The site has the feed in each of its languages, at
// the same path under the language's directory, as the changelog itself:
// its title, its subtitle, and its entries' titles in the language, and its
// entries' notes in English, as the changelog shows them (FR-PUB-08, plan
// note N134). Its URLs are absolute, at the origin that the server replaces
// with its own public URL, as the site's other absolute URLs are (plan note
// N115). This module reads no catalog, so that the build's check (check.ts)
// can read its paths: the feed's messages are its caller's.

import type { SiteI18n } from "./i18n.ts";
import { type Locale, localisedPath, SOURCE } from "./locales.ts";
import type { Release } from "./releases.ts";

/** The changelog's path in English, as the server serves it. */
export const CHANGELOG_PATH = "/changelog";

/** The feed's path in English; each other language's is under its directory, as /cs/changelog.atom. */
export const FEED_PATH = "/changelog.atom";

/** The feed's media type, which the links to it name. */
export const FEED_TYPE = "application/atom+xml";

/** Atom's namespace. */
export const ATOM_NAMESPACE = "http://www.w3.org/2005/Atom";

/** The category of the entry of a release that fixes a vulnerability. */
export const SECURITY_TERM = "security";

/**
 * The feed's atom:updated while no release has a note: the feed has not
 * changed since it had no entry, and the build that writes it names no
 * time of its own, so that the same notes always make the same feed.
 */
export const NO_RELEASE_UPDATED = "1970-01-01T00:00:00Z";

/** Returns the path of the feed in locale. */
export function feedPath(locale: Locale): string {
  return localisedPath(FEED_PATH, locale);
}

/**
 * Returns the id of the changelog's element of the release of version, as
 * v1.2.0, which the feed's entry of the release links to.
 */
export function releaseAnchor(version: string): string {
  return `v${version}`;
}

/**
 * Reports whether XML 1.0 can hold the character of the code point c, even
 * as a reference: not a C0 control but tab, line feed, and carriage return,
 * not U+FFFE or U+FFFF, and not a surrogate, which a string holds without
 * its pair only by mistake.
 */
function isXMLChar(c: number): boolean {
  return (
    (c >= 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) &&
    c !== 0xfffe &&
    c !== 0xffff &&
    (c < 0xd800 || c > 0xdfff)
  );
}

/**
 * Escapes text for XML, as an element's text or an attribute's value in
 * double quotes, leaving out the characters that XML cannot hold, which a
 * note has only by mistake, and which a page shows as nothing anyway.
 */
function xml(text: string): string {
  let held = "";
  // A string's iterator gives each code point, and a surrogate without its
  // pair alone.
  for (const char of text) {
    if (isXMLChar(char.codePointAt(0) as number)) {
      held += char;
    }
  }
  return held
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Returns a day, YYYY-MM-DD, as an instant of RFC 3339, its start in UTC. */
function instantOf(date: string): string {
  return `${date}T00:00:00Z`;
}

/**
 * Returns the feed in locale of the releases, in their order, newest first,
 * as readReleases returns them, with the messages of t, at origin: the
 * feed's id and its link to itself are its own URL, its alternate is the
 * changelog in locale, and its atom:updated the newest release's day; each
 * entry's id and alternate are the release's element on the changelog,
 * its atom:published and atom:updated the release's day, and its content
 * the note's HTML, in English.
 */
export function atomFeed(
  releases: readonly Release[],
  locale: Locale,
  t: SiteI18n["t"],
  origin: string,
): string {
  const self = origin + feedPath(locale);
  const page = origin + localisedPath(CHANGELOG_PATH, locale);
  const updated = releases.reduce<string | undefined>(
    (newest, r) => (newest === undefined || r.date > newest ? r.date : newest),
    undefined,
  );
  // The notes are written in English (FR-PUB-08).
  const noteLang = locale === SOURCE ? "" : ` xml:lang="${SOURCE}"`;
  const entries = releases.flatMap((release) => {
    const url = `${page}#${releaseAnchor(release.version)}`;
    const values = { version: release.version };
    return [
      "  <entry>",
      `    <id>${xml(url)}</id>`,
      `    <title>${xml(release.security ? t("site.changelog.security_version", values) : t("site.changelog.version", values))}</title>`,
      `    <link rel="alternate" type="text/html" href="${xml(url)}"/>`,
      `    <published>${instantOf(release.date)}</published>`,
      `    <updated>${instantOf(release.date)}</updated>`,
      ...(release.security
        ? [
            `    <category term="${SECURITY_TERM}" label="${xml(t("site.changelog.security"))}"/>`,
          ]
        : []),
      `    <content type="html"${noteLang}>${xml(release.html)}</content>`,
      "  </entry>",
    ];
  });
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<feed xmlns="${ATOM_NAMESPACE}" xml:lang="${locale}">`,
    `  <id>${xml(self)}</id>`,
    `  <title>${xml(t("site.changelog.title"))}</title>`,
    `  <subtitle>${xml(t("site.changelog.description"))}</subtitle>`,
    `  <updated>${updated === undefined ? NO_RELEASE_UPDATED : instantOf(updated)}</updated>`,
    `  <author><name>${xml(t("site.name"))}</name></author>`,
    `  <link rel="self" type="${FEED_TYPE}" href="${xml(self)}"/>`,
    `  <link rel="alternate" type="text/html" href="${xml(page)}"/>`,
    ...entries,
    "</feed>",
    "",
  ].join("\n");
}
