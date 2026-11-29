import type { MuteItem } from "@storycreep/shared/api";
import { describe, expect, test } from "vitest";
import { muteKey } from "../document/doc";
import { World } from "../test/analysis";
import { expression } from "../test/play";
import { reportOf } from "./report";
import { validate } from "./validation";

/** Returns the mutes of items, by their keys, as the document holds them. */
function mutesOf(...items: MuteItem[]): Map<string, MuteItem> {
  return new Map(items.map((m) => [muteKey(m.entity_id, m.code), m]));
}

/** A mute of code on the entity of id, of the type type. */
function mute(
  type: MuteItem["entity_type"],
  id: string,
  code: MuteItem["code"],
): MuteItem {
  return {
    entity_type: type,
    entity_id: id,
    code,
    mute: { reason: `Meant: ${code}`, muted_at: "2026-11-29T10:00:00Z" },
  };
}

describe("the client-side validation's report", () => {
  // Verifies: FR-OFF-05/AC1
  test("lists the muted findings apart, each with its mute, and counts each severity of the others, as the server's report does", () => {
    const w = new World();
    // A dead end, an empty element, a script that does not compile, and a
    // node that the flow never reaches.
    const dead = w.element(w.main);
    w.connect(w.start, dead);
    w.connect(w.start, w.end, { condition: expression("nope") });
    const island = w.element(w.main, { is_ending: true });
    const { draft, index } = w.analyse();
    const all = validate(draft, index);
    const report = reportOf(
      draft,
      index,
      mutesOf(
        mute("node", dead, "dead_end"),
        mute("node", island, "node_unreachable"),
        // A mute of a finding that the rules do not find, which mutes
        // nothing, and one of a node's code on another node.
        mute("node", w.start, "speaker_missing"),
        mute("node", w.end, "dead_end"),
      ),
    );
    expect(report.seq).toBe(draft.seq);
    expect(report.muted.map((f) => [f.code, f.entity_id])).toEqual([
      ["node_unreachable", island],
      ["dead_end", dead],
    ]);
    expect(report.muted[0].mute.reason).toBe("Meant: node_unreachable");
    expect([...report.findings, ...report.muted]).toHaveLength(all.length);
    expect(report.findings).toEqual(
      all.filter(
        (f) =>
          !(
            (f.code === "dead_end" && f.entity_id === dead) ||
            (f.code === "node_unreachable" && f.entity_id === island)
          ),
      ),
    );
    expect(report.counts).toEqual({
      errors: report.findings.filter((f) => f.severity === "error").length,
      warnings: report.findings.filter((f) => f.severity === "warning").length,
      infos: report.findings.filter((f) => f.severity === "info").length,
      muted: 2,
    });
    expect(report.counts.errors).toBe(1);
  });

  test("mutes no error, though the project holds a mute of its code", () => {
    const w = new World();
    const connection = w.connect(w.start, w.end, {
      condition: expression("nope"),
    });
    const { draft, index } = w.analyse();
    const report = reportOf(
      draft,
      index,
      // Not a mute that the server takes, as no command makes one, but one
      // that a report would not read if it did.
      mutesOf({
        ...mute("connection", connection, "connection_self"),
        code: "expr_invalid" as MuteItem["code"],
      }),
    );
    expect(report.muted).toEqual([]);
    expect(report.findings.map((f) => f.code)).toContain("expr_invalid");
  });
});
