import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { derivedKey, derivedSlug } from "../apply";
import { folded } from "./names";

// The slug and the key that the page derives from a name, against the
// server's (package slug): what the demo gives a board, a type, an
// attribute, and a component, and what the app shows until the server has
// answered.

describe("what a name derives", () => {
  // Verifies: FR-PUB-03/AC2
  it("is the slug and the key that the server derives, its letters that Unicode does not decompose among them", () => {
    // Of each name, the slug that the server's test of slug.Derive has.
    for (const [name, slug] of [
      ["Harbour Intro", "harbour-intro"],
      ["Elara — First Meeting", "elara-first-meeting"],
      ["Příliš žluťoučký kůň", "prilis-zlutoucky-kun"],
      ["Straße", "strasse"],
      ["  ...Pier!!  ", "pier"],
      ["ＦＵＬＬ ｗｉｄｔｈ", "full-width"],
      ["ab ".repeat(40), "ab-".repeat(22).slice(0, 64).replace(/-$/, "")],
      [`${"x".repeat(63)} y`, "x".repeat(63)],
    ]) {
      expect(derivedSlug(name), name).toBe(slug);
    }
    expect(derivedSlug("Łódź Ørsted")).toBe("lodz-orsted");
    expect(derivedSlug("STRAẞE")).toBe("strasse");
    expect(derivedKey("", "Łódź Ørsted", "component", [])).toBe("lodz_orsted");
    expect(derivedKey("", "1st Æon", "component", [])).toBe("_1st_aeon");
    for (const name of ["", "---", "最初の出会い"]) {
      expect(derivedSlug(name), name).toBe("board");
      expect(derivedKey("", name, "type", []), name).toBe("type");
    }
  });

  it("spells the letters that the server spells in ASCII, as it does", () => {
    const source = readFileSync(
      join(import.meta.dirname, "../../../../../server/internal/slug/slug.go"),
      "utf8",
    );
    const [, letters = ""] =
      source.match(/^var folded = map\[rune\]string\{([^}]*)\}/m) ?? [];
    expect(
      Object.fromEntries(
        [...letters.matchAll(/'(.)': "([a-z]+)"/gu)].map((m) => [m[1], m[2]]),
      ),
    ).toEqual(folded);
  });
});
