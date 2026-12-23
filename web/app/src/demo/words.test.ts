import { catalogs } from "@storycreep/shared/i18n";
import { describe, expect, it } from "vitest";
import { demoCatalogs, demoWords } from "./words";

// The demo's words in place of the app's of a lost connection (PRD
// FR-PUB-03 AC3): each stands for a message that the app has, with the same
// arguments, and says nothing of a connection that would come back.

/** Returns the names of the arguments that a message uses, as {name} and {name, plural, …}: an option of a plural is no name alone in braces, but a text of several words. */
function argumentsOf(message: string): string[] {
  return [...message.matchAll(/\{(\w+)[,}]/g)].map((m) => m[1]);
}

describe("the demo's words", () => {
  // Verifies: FR-PUB-03/AC3
  it("each stand for a message of the app's, with no argument that it does not give, in every language", () => {
    for (const [locale, catalog] of Object.entries(catalogs)) {
      for (const [key, word] of Object.entries(demoWords)) {
        expect(catalogs.en[key], key).toBeTypeOf("string");
        expect(catalog[word], `${locale} ${word}`).toBeTypeOf("string");
        const given = argumentsOf(catalogs.en[key]);
        for (const name of argumentsOf(catalog[word])) {
          expect(given, `${locale} ${word}`).toContain(name);
        }
      }
    }
  });

  // But of a connection from a node of the story's.
  it("speak of no connection, which a demo never gets, nor of the trash, whose page needs a server", () => {
    for (const word of Object.values(demoWords)) {
      expect(catalogs.en[word], word).not.toMatch(
        /connection(?! from)|offline|online|trash/i,
      );
      expect(catalogs.cs[word], word).not.toMatch(
        /připojen|offline|online|koš/i,
      );
    }
  });

  // A text refers to a variable and a component by its ID, so that it shows
  // the new key at once (content/textNames.ts).
  it("say of a rename that the expressions alone keep the old key", () => {
    expect(catalogs.en[demoWords["rename.preview_offline"]]).not.toMatch(
      /text/i,
    );
    expect(catalogs.cs[demoWords["rename.preview_offline"]]).not.toMatch(
      /text/i,
    );
  });

  it("replace the app's in the demo's catalogs alone, and leave a language that lacks them to English", () => {
    const words = demoCatalogs();
    for (const [key, word] of Object.entries(demoWords)) {
      expect(words.en[key]).toBe(catalogs.en[word]);
      expect(words.cs[key]).toBe(catalogs.cs[word]);
      expect(catalogs.en[key]).not.toBe(catalogs.en[word]);
    }
    expect(words.en["not_found.title"]).toBe(catalogs.en["not_found.title"]);
    const [key] = Object.keys(demoWords);
    const partial = demoCatalogs({
      en: catalogs.en,
      xx: { [key]: "The app's", other: "Other" },
    });
    expect(partial.xx).toEqual({ other: "Other" });
    expect(partial.en[key]).toBe(catalogs.en[demoWords[key]]);
  });
});
