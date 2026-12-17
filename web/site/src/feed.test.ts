// The changelog's feed as feed.ts writes it (PRD FR-PUB-09, plan note
// N135): in each language, of no release and of several, with what a note
// may hold that XML must escape or cannot hold, each feed valid by Atom's
// schema (atom.ts).

import { describe, expect, test } from "vitest";
import { validateAtom } from "./atom";
import {
  ATOM_NAMESPACE,
  atomFeed,
  FEED_PATH,
  FEED_TYPE,
  feedPath,
  NO_RELEASE_UPDATED,
  releaseAnchor,
} from "./feed";
import { i18nFor } from "./i18n";
import type { Release } from "./releases";

const origin = "https://public-url.storycreep.invalid";

/** Two releases, newest first, as readReleases returns them. */
const releases: Release[] = [
  {
    version: "1.1.0-rc.1",
    date: "2027-03-01",
    security: true,
    html: "<p>Fixes a vulnerability.</p>",
  },
  {
    version: "1.0.0",
    date: "2027-01-15",
    security: false,
    // What XML escapes, a CDATA section's end, and characters that XML
    // cannot hold: a form feed, a NUL, and a lone surrogate.
    html: '<p>A &amp; B &lt;tags&gt; "quoted" ]]> \f\u0000\uD800done, 😀.</p>',
  },
];

describe("the changelog's feed", () => {
  test("is at /changelog.atom, and under each other language's directory", () => {
    expect(FEED_PATH).toBe("/changelog.atom");
    expect(feedPath("en")).toBe("/changelog.atom");
    expect(feedPath("cs")).toBe("/cs/changelog.atom");
    expect(FEED_TYPE).toBe("application/atom+xml");
    expect(releaseAnchor("1.2.0")).toBe("v1.2.0");
  });

  test("of no release, names itself and the changelog, and the same instant at every build", async () => {
    const feed = atomFeed([], "en", i18nFor("en").t, origin);
    expect(await validateAtom(feed)).toEqual([]);
    expect(feed).toContain(`<feed xmlns="${ATOM_NAMESPACE}" xml:lang="en">`);
    expect(feed).toContain(`<id>${origin}/changelog.atom</id>`);
    expect(feed).toContain("<title>Changelog — Storycreep</title>");
    expect(feed).toContain(`<updated>${NO_RELEASE_UPDATED}</updated>`);
    expect(feed).toContain(
      `<link rel="self" type="application/atom+xml" href="${origin}/changelog.atom"/>`,
    );
    expect(feed).toContain(
      `<link rel="alternate" type="text/html" href="${origin}/changelog"/>`,
    );
    expect(feed).not.toContain("<entry>");
    expect(atomFeed([], "en", i18nFor("en").t, origin)).toBe(feed);
  });

  // Verifies: NFR-SEC-17
  test("has an entry of each release, in its order, and marks a security release", async () => {
    const feed = atomFeed(releases, "en", i18nFor("en").t, origin);
    expect(await validateAtom(feed)).toEqual([]);
    // The newest release's day.
    expect(feed).toContain("<updated>2027-03-01T00:00:00Z</updated>");
    const entries = feed.split("<entry>").slice(1);
    expect(entries).toHaveLength(2);
    const [security, plain] = entries;
    expect(security).toContain(`<id>${origin}/changelog#v1.1.0-rc.1</id>`);
    expect(security).toContain(
      "<title>Storycreep 1.1.0-rc.1 (security release)</title>",
    );
    expect(security).toContain(
      `<link rel="alternate" type="text/html" href="${origin}/changelog#v1.1.0-rc.1"/>`,
    );
    expect(security).toContain("<published>2027-03-01T00:00:00Z</published>");
    expect(security).toContain(
      '<category term="security" label="Security release"/>',
    );
    expect(security).toContain(
      '<content type="html">&lt;p&gt;Fixes a vulnerability.&lt;/p&gt;</content>',
    );
    expect(plain).toContain("<title>Storycreep 1.0.0</title>");
    expect(plain).not.toContain("<category");
    expect(plain).toContain("<updated>2027-01-15T00:00:00Z</updated>");
    // Escaped once more, as the text of HTML content, without the
    // characters that XML cannot hold.
    expect(plain).toContain(
      "&lt;p&gt;A &amp;amp; B &amp;lt;tags&amp;gt; &quot;quoted&quot; ]]&gt; done, 😀.&lt;/p&gt;",
    );
  });

  test("in Czech, has the catalog's Czech, links to the Czech changelog, and marks the notes as English", async () => {
    const feed = atomFeed(releases, "cs", i18nFor("cs").t, origin);
    expect(await validateAtom(feed)).toEqual([]);
    expect(feed).toContain('xml:lang="cs">');
    expect(feed).toContain(`<id>${origin}/cs/changelog.atom</id>`);
    expect(feed).toContain("<title>Seznam změn — Storycreep</title>");
    expect(feed).toContain(
      "<title>Storycreep 1.1.0-rc.1 (bezpečnostní vydání)</title>",
    );
    expect(feed).toContain('label="Bezpečnostní vydání"');
    expect(feed).toContain(`href="${origin}/cs/changelog#v1.0.0"`);
    expect(feed).toContain('<content type="html" xml:lang="en">');
  });
});
