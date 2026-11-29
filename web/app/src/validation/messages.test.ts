import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createI18n } from "@storycreep/shared/i18n";
import { describe, expect, test } from "vitest";
import { type Args, type Code, rules } from "../analysis/validation";
import { findingMessage } from "./messages";

/** The server's messages in English, by key (package i18n). */
const server = JSON.parse(
  readFileSync(
    join(
      import.meta.dirname,
      "../../../../server/internal/i18n/catalog/en.json",
    ),
    "utf8",
  ),
) as Record<string, string>;

/** The app's messages in English, by key. */
const app = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "../../../shared/i18n/en.json"),
    "utf8",
  ),
) as Record<string, string>;

/** The arguments that each code's findings give their messages, of every select's every choice (rules.go, analysis/validation.ts). */
const argsOf: Record<Code, readonly Args[]> = {
  expr_invalid: [{ error: "unknown_name" }],
  ref_dangling: [
    { reason: "scope", target: "variable" },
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
  test("are the server's, in English, and say what the server's report says of each finding", () => {
    const serverI18n = createI18n("en", { catalogs: { en: server } });
    const appI18n = createI18n("en", { catalogs: { en: app } });
    for (const { code } of rules) {
      expect(app[`validation.finding.${code}`]).toBe(
        server[`validation.${code}`],
      );
      for (const args of argsOf[code]) {
        expect(findingMessage(appI18n.t, code, args)).toBe(
          serverI18n.t(`validation.${code}`, args),
        );
      }
    }
  });
});
