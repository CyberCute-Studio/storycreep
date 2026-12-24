import type { Connection, HostFunction, Node } from "@storycreep/shared/api";
import {
  boolValue,
  floatValue,
  intValue,
  stringValue,
  type Value,
} from "@storycreep/shared/expr/compile";
import { describe, expect, test } from "vitest";
import { createStore } from "zustand/vanilla";
import type { Doc, Part } from "../document/doc";
import type { ProjectDocument } from "../document/store";
import { testConnection, testNode } from "../test/canvas";
import {
  expression,
  richText,
  testBoard,
  testDraft,
  testVariable,
  text,
} from "../test/play";
import { PlaySession, type SavedStart } from "./session";
import { functionKey, savedStubs, stubOf } from "./stubs";

// The host functions of the project in play mode (PRD FR-EXPR-05 AC2, plan
// note N150): each answers with its stub, its type's zero value until the
// author sets another, which the session keeps from start to start, and a
// saved play state keeps with it.

const id = (prefix: string, body: string) =>
  `${prefix}_${body.padStart(26, "0")}`;

const harbour = testBoard(id("bd", "1"), "Harbour", {
  entry_node_id: id("nd", "A"),
});
const on = { board_id: harbour.id };
const gold = testVariable(id("var", "1"), "gold", "int", 3);
const who = testVariable(id("var", "2"), "who", "string", "nobody");

const hasItem: HostFunction = {
  name: "has_item",
  parameters: [{ name: "item", type: "string" }],
  returns: "bool",
  pure: true,
};
const openChest: HostFunction = {
  name: "open_chest",
  description: "Opens a chest, and gives the coins in it.",
  parameters: [],
  returns: "int",
  pure: false,
};
const playerName: HostFunction = {
  name: "player_name",
  parameters: [],
  returns: "string",
  pure: true,
};
const weight: HostFunction = {
  name: "weight",
  parameters: [],
  returns: "float",
  pure: true,
};
const functions = [hasItem, openChest, playerName, weight];

// The harbour's entry, whose on-enter reads the player's name, and which a
// choice leaves that the lantern shows, and another that opens a chest.
const nodes: Node[] = [
  testNode(id("nd", "A"), 0, 0, {
    ...on,
    title: "Harbour",
    text: richText(text("At the harbour.")),
    on_enter: expression("who = player_name()"),
  }),
  testNode(id("nd", "B"), 200, 0, {
    ...on,
    title: "Cellar",
    text: richText(text("In the cellar.")),
    on_enter: expression("gold += open_chest()\nopen_chest()"),
  }),
];
const connections: Connection[] = [
  testConnection(id("cn", "1"), id("nd", "A"), id("nd", "B"), {
    ...on,
    order: "a",
    label: richText(text("Open the chest")),
  }),
  testConnection(id("cn", "2"), id("nd", "A"), id("nd", "B"), {
    ...on,
    order: "b",
    label: richText(text("Light the lantern")),
    condition: expression('has_item("lantern")'),
  }),
  testConnection(id("cn", "3"), id("nd", "B"), id("nd", "A"), {
    ...on,
    order: "a",
    label: richText(text("Back")),
  }),
];
const draftWith = (declared: HostFunction[]) =>
  testDraft({
    boards: [harbour],
    nodes,
    connections,
    variables: [gold, who],
    functions: declared,
  });
const draft = draftWith(functions);

function documentOf(view: Doc) {
  const store = createStore(() => ({ view }));
  const reads: string[] = [];
  const doc = {
    store,
    hasRead: (part: Part) => reads.includes(part),
    load: async (part: Part) => {
      reads.push(part);
    },
  } as unknown as ProjectDocument;
  return { doc, store };
}

async function started(view: Doc = draft) {
  const { doc, store } = documentOf(view);
  const s = new PlaySession(doc);
  await s.start({ board: harbour.id, node: "" });
  return { s, store };
}

function playing(s: PlaySession) {
  const state = s.state;
  if (state.status !== "playing") {
    throw new Error(`play is ${state.status}`);
  }
  return state;
}

const stub = (s: PlaySession, name: string): Value | undefined =>
  playing(s).flow.values.get(functionKey(name));
const choices = (s: PlaySession) => playing(s).flow.choices.map((c) => c.text);

describe("a host function's stub", () => {
  // Verifies: FR-EXPR-05/AC2
  test("is its type's zero value until the author sets another, which the next evaluation reads", async () => {
    const { s } = await started();
    expect(playing(s).flow.errors).toEqual([]);
    expect(stub(s, "has_item")).toEqual(boolValue(false));
    expect(stub(s, "open_chest")).toEqual(intValue(0));
    expect(stub(s, "player_name")).toEqual(stringValue(""));
    expect(stub(s, "weight")).toEqual(floatValue(0));
    // The start's own node called player_name() before anyone could set it.
    expect(playing(s).flow.values.get(who.id)).toEqual(stringValue(""));
    expect(choices(s)).toEqual(["Open the chest"]);
    // Setting one builds the choices again at once.
    expect(s.edit(functionKey("has_item"), boolValue(true))).toBe(true);
    expect(choices(s)).toEqual(["Open the chest", "Light the lantern"]);
    expect(s.edit(functionKey("open_chest"), intValue(7))).toBe(true);
    s.choose(id("cn", "1"));
    expect(playing(s).flow.values.get(gold.id)).toEqual(intValue(10));
    expect(playing(s).flow.errors).toEqual([]);
  });

  // The on-exit of an ending calls the function, and changes what the
  // ending's text shows (plan note N152).
  test("set where the flow ended, leaves the ending's text with the values from before its on-exit", async () => {
    const { s } = await started(
      testDraft({
        boards: [harbour],
        nodes: [
          testNode(id("nd", "A"), 0, 0, {
            ...on,
            is_ending: true,
            text: richText(text("Gold: "), {
              type: "valueRef",
              attrs: { ref: gold.id },
            }),
            on_exit: expression("gold = open_chest()"),
          }),
        ],
        connections: [],
        variables: [gold, who],
        functions,
      }),
    );
    expect(playing(s).flow).toMatchObject({ ended: "ending", text: "Gold: 3" });
    expect(playing(s).flow.values.get(gold.id)).toEqual(intValue(0));
    expect(s.edit(functionKey("open_chest"), intValue(7))).toBe(true);
    expect(playing(s).flow.text).toBe("Gold: 3");
    expect(stub(s, "open_chest")).toEqual(intValue(7));
    // Played anew, the on-exit reads it, and the text still does not.
    s.reset();
    expect(playing(s).flow.text).toBe("Gold: 3");
    expect(playing(s).flow.values.get(gold.id)).toEqual(intValue(7));
  });

  test("takes no value of another type, and changes nothing then", async () => {
    const { s } = await started();
    const flow = playing(s).flow;
    expect(s.edit(functionKey("has_item"), intValue(1))).toBe(false);
    expect(s.edit(functionKey("open_chest"), floatValue(1.5))).toBe(false);
    expect(s.edit(functionKey("player_name"), stringValue("a\0b"))).toBe(false);
    expect(playing(s).flow).toBe(flow);
    // A whole number is a float too, as a game's callable may give one.
    expect(s.edit(functionKey("weight"), intValue(2))).toBe(true);
    expect(stub(s, "weight")).toEqual(floatValue(2));
  });

  test("goes back with a step back, and stays as play resets, restarts, and starts again", async () => {
    const { s } = await started();
    expect(s.edit(functionKey("player_name"), stringValue("Mira"))).toBe(true);
    s.choose(id("cn", "1"));
    expect(s.edit(functionKey("player_name"), stringValue("Ada"))).toBe(true);
    expect(s.edit(functionKey("has_item"), boolValue(true))).toBe(true);
    s.stepBack();
    expect(stub(s, "player_name")).toEqual(stringValue("Mira"));
    expect(stub(s, "has_item")).toEqual(boolValue(false));
    expect(choices(s)).toEqual(["Open the chest"]);
    // The start's node reads the stub that the author has set since.
    s.reset();
    expect(stub(s, "player_name")).toEqual(stringValue("Mira"));
    expect(playing(s).flow.values.get(who.id)).toEqual(stringValue("Mira"));
    await s.restart();
    expect(playing(s).flow.values.get(who.id)).toEqual(stringValue("Mira"));
    s.stop();
    await s.start({ board: harbour.id, node: "" });
    expect(playing(s).flow.values.get(who.id)).toEqual(stringValue("Mira"));
  });

  test("starts over from its new type's zero value, or goes, as the draft's declaration changes", async () => {
    const { s, store } = await started();
    expect(s.edit(functionKey("weight"), floatValue(2))).toBe(true);
    expect(s.edit(functionKey("player_name"), stringValue("Mira"))).toBe(true);
    expect(s.edit(functionKey("open_chest"), intValue(4))).toBe(true);
    store.setState({
      view: draftWith([
        hasItem,
        // An int that a float holds, and a string that no bool does.
        { ...openChest, returns: "float" },
        { ...playerName, returns: "bool" },
      ]),
    });
    expect(playing(s).changed).toBe(true);
    await s.restart();
    expect(stub(s, "open_chest")).toEqual(floatValue(4));
    expect(stub(s, "player_name")).toEqual(boolValue(false));
    expect(stub(s, "weight")).toBeUndefined();
  });

  // Verifies: FR-EXPR-05/AC2
  test("is saved with the play state, by the function's name, and set as the state loads", async () => {
    const { s } = await started();
    s.edit(functionKey("has_item"), boolValue(true));
    s.edit(functionKey("open_chest"), intValue(7));
    s.edit(functionKey("player_name"), stringValue("Mira"));
    s.edit(functionKey("weight"), floatValue(2.5));
    s.choose(id("cn", "2"));
    const saving = s.saving();
    expect(saving?.stubs).toEqual({
      has_item: true,
      open_chest: 7,
      player_name: "Mira",
      weight: 2.5,
    });
    // The save state is a game's, which says nothing of play mode's stubs.
    expect(JSON.stringify(saving?.state)).not.toContain("has_item");
    const saved: SavedStart = {
      name: "In the cellar",
      ...JSON.parse(JSON.stringify(saving)),
    };
    const { s: other } = await started();
    other.edit(functionKey("player_name"), stringValue("Ada"));
    expect(other.load(saved)).toBe(true);
    const check = () => {
      expect(playing(other).flow.node).toBe(id("nd", "B"));
      expect(stub(other, "has_item")).toEqual(boolValue(true));
      expect(stub(other, "open_chest")).toEqual(intValue(7));
      expect(stub(other, "player_name")).toEqual(stringValue("Mira"));
      expect(stub(other, "weight")).toEqual(floatValue(2.5));
      expect(playing(other).flow.history[0].loaded?.report).toEqual({
        dropped: [],
        droppedVisits: 0,
        defaulted: [],
        retyped: [],
      });
    };
    check();
    // Play goes on with them, and Reset loads them again.
    other.choose(id("cn", "3"));
    expect(choices(other)).toEqual(["Open the chest", "Light the lantern"]);
    other.edit(functionKey("player_name"), stringValue("Ada"));
    other.reset();
    check();
  });

  test("is told of as a state loads whose functions the project declares otherwise since", async () => {
    const { s } = await started();
    s.edit(functionKey("open_chest"), intValue(7));
    s.edit(functionKey("player_name"), stringValue("Mira"));
    const saving = JSON.parse(JSON.stringify(s.saving()));
    delete saving.stubs.has_item;
    const { s: other } = await started(
      draftWith([
        hasItem,
        { ...playerName, returns: "int" },
        { ...weight, returns: "string" },
      ]),
    );
    other.edit(functionKey("has_item"), boolValue(true));
    expect(other.load({ name: "Before", ...saving })).toBe(true);
    expect(playing(other).flow.history[0].loaded?.report).toMatchObject({
      dropped: [{ key: functionKey("open_chest"), name: "open_chest()" }],
      defaulted: [functionKey("has_item")],
      retyped: [functionKey("player_name"), functionKey("weight")],
    });
    expect(stub(other, "has_item")).toEqual(boolValue(false));
    expect(stub(other, "player_name")).toEqual(intValue(0));
    expect(stub(other, "weight")).toEqual(stringValue(""));
  });
});

test("a stub's JSON is its value's, whichever its type", () => {
  const stubs = new Map<string, Value>([
    ["a", boolValue(true)],
    ["b", intValue(-3)],
    ["c", floatValue(0.5)],
    ["__proto__", stringValue("x")],
  ]);
  const saved = savedStubs(stubs);
  expect(JSON.stringify(saved)).toBe(
    '{"a":true,"b":-3,"c":0.5,"__proto__":"x"}',
  );
  expect(Object.entries(saved).map(([k, v]) => [k, stubOf(v)])).toEqual([
    ["a", boolValue(true)],
    ["b", floatValue(-3)],
    ["c", floatValue(0.5)],
    ["__proto__", stringValue("x")],
  ]);
});
