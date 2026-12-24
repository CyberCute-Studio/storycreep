import { join } from "node:path";
import {
  conformance,
  edited,
  fixture,
  readTree,
} from "@storycreep/shared/flow/testing";
import { describe, expect, it } from "vitest";
import { zipOf } from "../test/release";
import { type Player, playerOf } from "./player";

// What a tester plays (PRD FR-PLAY-07): the scenes that a release's files
// lead through, on the shared flow's Runtime, of the conformance suite's
// choices, whose entry adds a gold and offers three choices, and of the
// published format's fixture, whose elements have speakers.

const choices = readTree(join(conformance, "choices/snapshot"));
const functions = readTree(join(conformance, "functions/snapshot"));

async function player(files: ReadonlyMap<string, Uint8Array>): Promise<Player> {
  return playerOf(await zipOf(files as Map<string, Uint8Array<ArrayBuffer>>));
}

const sceneOf = (p: Player) => p.store.getState().scene;

/** Takes the choice of p that leads by the connection whose ID ends with name. */
function choose(p: Player, name: string): void {
  const c = sceneOf(p).choices.find((x) => x.id.endsWith(name));
  if (c === undefined) {
    throw new Error(`no choice ${name}`);
  }
  p.choose(c.id);
}

describe("Player", () => {
  it("starts at the release's entry, takes choices, steps back with the state that it had, and starts again", async () => {
    const p = await player(choices);
    expect(p.project).toBe("Choices");
    expect(p.version).toBe("1.0.0");
    const first = sceneOf(p);
    expect(first.node).toBe("nd_000000000000000000000START");
    expect(first.text).toMatch(/^Hello, .*\. You have \d+ gold\.$/);
    expect(first).toMatchObject({ ended: undefined, halted: false });
    expect(p.store.getState()).toMatchObject({ back: false, turn: 0 });

    choose(p, "ASK");
    const chat = sceneOf(p);
    expect(chat.text).toMatch(/^Elara is calm\./);
    expect(p.store.getState()).toMatchObject({ back: true, turn: 1 });
    // The entry again, which adds a gold more, and offers the way out that
    // having met Elara opens.
    choose(p, "BACK");
    const second = sceneOf(p);
    expect(second.text).not.toBe(first.text);
    expect([first.choices.length, second.choices.length]).toEqual([1, 3]);

    p.stepBack();
    expect(sceneOf(p)).toEqual(chat);
    p.stepBack();
    expect(sceneOf(p)).toEqual(first);
    expect(p.store.getState().back).toBe(false);
    p.stepBack();
    expect(p.store.getState().turn).toBe(4);
    // The state went back with the scenes: the same choices lead to the same.
    choose(p, "ASK");
    expect(sceneOf(p)).toEqual(chat);
    choose(p, "BACK");
    expect(sceneOf(p)).toEqual(second);

    p.startAgain();
    expect(sceneOf(p)).toEqual(first);
    expect(p.store.getState().back).toBe(false);
  });

  it("says that the flow ended, and takes no choice that the scene does not offer", async () => {
    const p = await player(choices);
    p.choose("cn_00000000000000000000DEPART");
    expect(p.store.getState().turn).toBe(0);
    choose(p, "ASK");
    choose(p, "BACK");
    choose(p, "DEPART");
    expect(sceneOf(p)).toMatchObject({
      ended: "ending",
      halted: false,
    });
    expect(sceneOf(p).text).toMatch(/^Goodbye, /);
    p.stepBack();
    expect(sceneOf(p).ended).toBeUndefined();
  });

  it("shows an ending's text as a game does, before the ending's on-exit changes a value that it shows", async () => {
    const p = await player(
      edited(choices, {
        "boards/main.json": (f) => {
          const bye = f.nodes.find((n: { id: string }) => n.id.endsWith("BYE"));
          bye.onExit = {
            ast: {
              kind: "script",
              statements: [
                {
                  kind: "assign",
                  op: "=",
                  target: {
                    kind: "var",
                    name: "name",
                    ref: "var_0000000000000000000000NAME",
                  },
                  value: { kind: "lit", type: "string", value: "nobody" },
                },
              ],
            },
            source: 'name = "nobody"',
          };
        },
      }),
    );
    const [, name] = /^Hello, (.*)\. You have/.exec(sceneOf(p).text) ?? [];
    expect(name).toBeDefined();
    choose(p, "ASK");
    choose(p, "BACK");
    choose(p, "DEPART");
    expect(sceneOf(p)).toMatchObject({
      ended: "ending",
      text: `Goodbye, ${name}.`,
    });
  });

  // No game runs there to answer the calls, as in play mode, where a
  // function without a stub gives the same (FR-EXPR-05).
  it("answers each call of a host function with its type's zero value, rather than halts at it", async () => {
    const p = await player(functions);
    // has_item("lantern"), of a choice of the entry, is false.
    expect(sceneOf(p)).toMatchObject({ text: "gold=2", halted: false });
    expect(sceneOf(p).choices.map((c) => c.id.slice(-3))).toEqual(["GTE"]);
    choose(p, "GTE");
    expect(sceneOf(p)).toMatchObject({
      text: "Shut.",
      ended: "ending",
      halted: false,
    });
    p.stepBack();
    p.startAgain();
    expect(sceneOf(p)).toMatchObject({ text: "gold=2", halted: false });

    // A script's calls, of a function of each type that changes something or
    // not, as a value and as a statement.
    const nodeId = "nd_00000000000000000000000HAK";
    const scripts = await player(
      edited(functions, {
        "project/settings.json": (f) => {
          f.entry = { ...f.entry, nodeId };
        },
        "storycreep.json": (m) => {
          m.entry = { ...m.entry, nodeId };
        },
      }),
    );
    expect(sceneOf(scripts)).toMatchObject({
      text: "gold=2 standing=1.0 who=",
      ended: "ending",
      halted: false,
    });
  });

  it("names who speaks, and nobody of a narration", async () => {
    const p = await player(fixture(1));
    expect(sceneOf(p).speaker).toBe("Elara <the Keeper>");
    expect(sceneOf(await player(choices)).speaker).toBe("");
  });

  it("is at no node of a release without an entry", async () => {
    const p = await player(
      edited(choices, {
        "project/settings.json": (f) => {
          delete f.entry;
        },
        "storycreep.json": (m) => {
          delete m.entry;
        },
      }),
    );
    expect(sceneOf(p)).toMatchObject({ node: "", text: "", choices: [] });
  });

  it("refuses files that are not the release's own", async () => {
    const files = new Map(choices);
    files.set(
      "project/variables.json",
      new TextEncoder().encode('{"schemaVersion":1,"variables":[]}\n'),
    );
    await expect(player(files)).rejects.toThrow(/project\/variables\.json/);
  });
});
