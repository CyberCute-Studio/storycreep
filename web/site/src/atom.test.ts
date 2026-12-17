// Atom's schema (atom.ts), on documents that keep it and on documents that
// break each kind of its rules: the RELAX NG grammar's and the Schematron
// rules' of RFC 4287's Appendix B, and XML's own. A validation that found
// nothing wrong with them would let the build write a feed that no reader
// takes (PRD FR-PUB-09 AC1).

import { describe, expect, test } from "vitest";
import { validateAtom } from "./atom";

/** A feed's start, its metadata, and its author. */
const head =
  '<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">';
const meta =
  "<id>https://example.com/changelog.atom</id><title>Changelog</title><updated>2027-01-01T00:00:00Z</updated>";
const author = "<author><name>Storycreep</name></author>";

/** An entry, with what extra adds. */
function entry(extra = ""): string {
  return `<entry><id>https://example.com/changelog#v1.0.0</id><title>Storycreep 1.0.0</title><updated>2027-01-01T00:00:00Z</updated><link rel="alternate" type="text/html" href="https://example.com/changelog#v1.0.0"/><content type="html" xml:lang="en">&lt;p&gt;Notes.&lt;/p&gt;</content>${extra}</entry>`;
}

describe("Atom's schema", () => {
  // Verifies: FR-PUB-09/AC1
  test("passes a feed that keeps it, with entries or with none", async () => {
    expect(
      await validateAtom(
        `${head}${meta}${author}<link rel="self" type="application/atom+xml" href="https://example.com/changelog.atom"/>${entry('<category term="security" label="Security release"/>')}${entry()}</feed>`,
      ),
    ).toEqual([]);
    expect(await validateAtom(`${head}${meta}${author}</feed>`)).toEqual([]);
    // An extension of another namespace, which Atom allows.
    expect(
      await validateAtom(
        `${head.replace("<feed", '<feed xmlns:x="urn:example"')}${meta}${author}<x:note>n</x:note></feed>`,
      ),
    ).toEqual([]);
  });

  test("finds a feed that breaks its RELAX NG grammar", async () => {
    for (const [why, xml, problem] of [
      [
        "no id",
        `${head}<title>T</title><updated>2027-01-01T00:00:00Z</updated>${author}</feed>`,
        /Relax-NG validity error/,
      ],
      [
        "a date that is no dateTime",
        `${head}${meta.replace("2027-01-01T00:00:00Z", "2027-01-01")}${author}</feed>`,
        /dateTime/,
      ],
      [
        "an element of Atom's namespace that Atom does not define",
        `${head}${meta}${author}<changelog/></feed>`,
        /changelog/,
      ],
      [
        "an entry before the feed's metadata",
        `${head}${author}${entry()}${meta}</feed>`,
        /Relax-NG validity error/,
      ],
      [
        "two titles",
        `${head}${meta}<title>Again</title>${author}</feed>`,
        /title/,
      ],
      [
        "content of a type that is neither text, html, xhtml, nor a media type",
        `${head}${meta}${author}${entry().replace('type="html"', 'type="markdown"')}</feed>`,
        /content/,
      ],
      [
        "a language tag that is not one",
        `${head.replace('xml:lang="en"', 'xml:lang="en_GB"')}${meta}${author}</feed>`,
        /lang/,
      ],
    ] as const) {
      const problems = await validateAtom(xml);
      expect(problems.length, why).toBeGreaterThan(0);
      expect(problems.join("\n"), why).toMatch(problem);
      expect(
        problems.every((p) =>
          /^(?:line \d+: |Relax-NG validity error)/.test(p),
        ),
        why,
      ).toBe(true);
    }
  });

  test("finds a feed that breaks its Schematron rules", async () => {
    expect(await validateAtom(`${head}${meta}${entry()}</feed>`)).toEqual([
      "line 2, /*: An atom:feed must have an atom:author unless all of its atom:entry children have an atom:author.",
      "line 2, /*/*[4]: An atom:entry must have an atom:author if its feed does not.",
    ]);
    // An entry's own author is enough.
    expect(await validateAtom(`${head}${meta}${entry(author)}</feed>`)).toEqual(
      [],
    );
    expect(
      await validateAtom(
        `${head}${meta}${author}<entry><id>i</id><title>t</title><updated>2027-01-01T00:00:00Z</updated></entry></feed>`,
      ),
    ).toEqual([
      "line 2, /*/*[5]: An atom:entry must have at least one atom:link element with a rel attribute of 'alternate' or an atom:content.",
    ]);
  });

  test("finds a document that is not well-formed XML", async () => {
    const problems = await validateAtom(`${head}${meta}${author}`);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(
      /^line 2: parser error : Premature end of data/,
    );
  });
});
