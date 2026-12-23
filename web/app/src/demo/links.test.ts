import { describe, expect, it } from "vitest";
import { LOCALES, localisedPath, SOURCE } from "../../../site/src/locales";
import { signUpAt, signUpURL, siteLanguages, sitePage } from "./links";

// Where the demo's banner leads (PRD FR-PUB-03): the public site's pages in
// the languages that the site has, which the demo names itself, as the app's
// build has nothing of the site's.

describe("the demo's links to the public site", () => {
  it("lead to the pages of the visitor's language that the site has, and else to the English ones", () => {
    expect(siteLanguages).toEqual(LOCALES.filter((l) => l !== SOURCE));
    for (const locale of LOCALES) {
      for (const path of ["/", "/self-hosting"]) {
        expect(sitePage(locale, path)).toBe(localisedPath(path, locale));
      }
    }
    expect(sitePage("de", "/self-hosting")).toBe("/self-hosting");
    expect(sitePage("de", "/")).toBe("/");
  });

  // Verifies: FR-PUB-03/AC3
  it("lead to the hosted service where the build names one, and else to the instance's own sign-up", () => {
    expect(signUpAt("https://app.example.com")).toBe("https://app.example.com");
    expect(signUpAt("")).toBe("/app/signup");
    expect(signUpURL).toBe("/app/signup");
  });
});
