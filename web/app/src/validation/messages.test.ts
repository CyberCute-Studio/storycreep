import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createI18n } from "@storycreep/shared/i18n";
import { describe, expect, test } from "vitest";
import { type Args, type Code, rules } from "../analysis/validation";
import { findingMessage } from "./messages";

/** The directories of the server's catalogs (package i18n) and of the app's. */
const serverDir = join(
  import.meta.dirname,
  "../../../../server/internal/i18n/catalog",
);
const appDir = join(import.meta.dirname, "../../../shared/i18n");

/** Returns the messages, by key, of the catalog of locale in dir. */
function catalogOf(dir: string, locale: string): Record<string, string> {
  return JSON.parse(
    readFileSync(join(dir, `${locale}.json`), "utf8"),
  ) as Record<string, string>;
}

/** The locales that the server and the app both have a catalog of, English first. */
const locales = readdirSync(serverDir)
  .filter((file) => file.endsWith(".json"))
  .map((file) => file.slice(0, -".json".length))
  .filter((locale) => readdirSync(appDir).includes(`${locale}.json`))
  .sort((a, b) => (a === "en" ? -1 : b === "en" ? 1 : a.localeCompare(b)));

/** The arguments that each code's findings give their messages, of every select's every choice (rules.go, analysis/validation.ts). */
const argsOf: Record<Code, readonly Args[]> = {
  expr_invalid: [{ error: "unknown_name" }],
  ref_dangling: [
    { reason: "scope", target: "variable" },
    { reason: "quest", target: "variable" },
    { reason: "runtime", target: "attribute" },
    ...["variable", "attribute", "component", "node", "board", "x"].map(
      (target) => ({ reason: "deleted", target }),
    ),
  ],
  jumper_broken: [{ reason: "none" }, { reason: "deleted" }],
  jumper_invalid: [{ reason: "target" }, { reason: "connections" }],
  branch_no_outputs: [{}],
  port_unconnected: [{}],
  var_read_never_written: [{ key: "gold" }],
  var_written_never_read: [{ key: "global.gold" }],
  node_unreachable: [{}],
  node_empty: [{}],
  choice_duplicate_label: [{}],
  dead_end: [{}],
  speaker_missing: [{}],
  board_entry_missing: [{ roots: 2 }, { roots: 1234 }],
  connection_self: [{}],
  connection_parallel: [{}],
};

describe("the messages of the findings that the page finds itself", () => {
  // Verifies: FR-OFF-05/AC1
  test("are the server's, in each locale that both have a catalog of, and say what the server's report says of each finding", () => {
    expect(locales).toEqual(expect.arrayContaining(["en", "cs"]));
    const serverEn = catalogOf(serverDir, "en");
    const appEn = catalogOf(appDir, "en");
    for (const locale of locales) {
      const server = catalogOf(serverDir, locale);
      const app = catalogOf(appDir, locale);
      // Each formatted as the app formats it, with English beside it, as
      // the app has it.
      const serverI18n = createI18n(locale, {
        catalogs: { en: serverEn, [locale]: server },
      });
      const appI18n = createI18n(locale, {
        catalogs: { en: appEn, [locale]: app },
      });
      for (const { code } of rules) {
        expect(app[`validation.finding.${code}`], `${locale}: ${code}`).toBe(
          server[`validation.${code}`],
        );
        for (const args of argsOf[code]) {
          expect(findingMessage(appI18n.t, code, args)).toBe(
            serverI18n.t(`validation.${code}`, args),
          );
        }
      }
    }
  });
});
