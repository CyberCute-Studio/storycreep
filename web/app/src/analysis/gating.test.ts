import type { HostFunction } from "@storycreep/shared/api";
import { boolValue, intValue } from "@storycreep/shared/expr";
import { load, Runtime } from "@storycreep/shared/flow";
import { describe, expect, test } from "vitest";
import { projectDraft } from "../play/projection";
import { World } from "../test/analysis";
import { expression, orderKey } from "../test/play";
import { leadsOn, startsOf } from "./flow";
import {
  type Explanation,
  explainGates,
  type GateTarget,
  isBlocked,
  type Step,
} from "./gating";
import { MAX_STEPS, Prover } from "./overlap";
import { validate } from "./validation";

// Why a node or a choice is gated (PRD FR-DEP-05, plan note N149): the
// conditions along a path to it, with what writes what they read, the ones
// that cannot hold, and that no path leads to it.

/** Returns why the node, or the connection, of id is gated in w. */
function explain(w: World, id: string): Explanation | undefined {
  const { draft, index } = w.analyse();
  const target: GateTarget = {
    kind: id.startsWith("cn_") ? "connection" : "node",
    id,
  };
  return explainGates(draft, index, target);
}

/** Returns what each gate of steps asks for, its source with a ! where it must not hold, and why it cannot be passed. */
function gatesOf(steps: readonly Step[]): string[] {
  return steps.flatMap((step) =>
    step.gates.map((g) => {
      const never =
        g.never === undefined
          ? ""
          : g.never.kind === "exclusive"
            ? ` (exclusive ${g.never.other})`
            : ` (${g.never.kind})`;
      return `${g.holds ? "" : "!"}[${g.source}]${never}`;
    }),
  );
}

/** Returns the path of an explanation that has one, by its nodes. */
function nodesOf(e: Explanation | undefined): string[] {
  if (e === undefined || e.kind === "none") {
    throw new Error("no path");
  }
  return [e.start.node, ...e.steps.map((s) => s.to)];
}

describe("a path that may be open", () => {
  // Verifies: FR-DEP-05/AC1
  test("lists the conditions along it, and the sites that write what they read", () => {
    const w = new World();
    const met = w.variable(false, false, { key: "met", type: "bool" });
    w.variables[0].default = false;
    const cast = w.componentType("cast", [
      { key: "trust", type: "int", runtime: true },
      { key: "mood", type: "int", runtime: true },
    ]);
    const elara = w.component(cast.id, "elara");
    const middle = w.element(w.main, { title: "Middle" });
    const branch = w.branch(w.main);
    const high = w.output(branch, "elara.trust >= 3");
    const otherwise = w.output(branch, "else");
    const goal = w.element(w.main, { title: "Goal" });
    w.nodeOf(w.start).on_enter = expression("met = true; elara.mood = 1");
    const first = w.connect(w.start, middle, {
      condition: expression("met"),
      on_traverse: expression("elara.trust += 1"),
    });
    w.connect(middle, branch);
    w.connectOutput(branch, otherwise, goal);
    w.connectOutput(branch, high, w.end);

    const e = explain(w, goal);
    expect(e).toMatchObject({
      kind: "open",
      own: true,
      start: { node: w.start, board: w.main, kind: "entry" },
    });
    expect(nodesOf(e)).toEqual([w.start, middle, branch, goal]);
    if (e?.kind !== "open") {
      throw new Error("not open");
    }
    expect(gatesOf(e.steps)).toEqual(["[met]", "![elara.trust >= 3]"]);
    // What writes the trust of Elara, and not what writes her mood.
    expect(e.reads).toEqual([
      {
        kind: "variable",
        id: met,
        writes: [
          expect.objectContaining({
            site: "node_on_enter",
            node_id: w.start,
            board_id: w.main,
          }),
        ],
        fixed: undefined,
      },
      {
        kind: "attribute",
        id: elara,
        attribute: cast.attributes[0],
        writes: [
          expect.objectContaining({
            site: "connection_on_traverse",
            connection_id: first,
            node_id: w.start,
          }),
        ],
        fixed: undefined,
      },
    ]);
  });

  test("is the one of the fewest conditions, and then of the fewest nodes", () => {
    const w = new World();
    w.variable(false, true, { key: "gold" });
    const goal = w.element(w.main);
    w.connect(w.start, goal, { condition: expression("gold > 1") });
    const long = w.element(w.main);
    const longer = w.element(w.main);
    w.connect(w.start, long);
    w.connect(long, longer);
    w.connect(longer, goal);
    expect(nodesOf(explain(w, goal))).toEqual([w.start, long, longer, goal]);
    w.connect(long, goal);
    expect(nodesOf(explain(w, goal))).toEqual([w.start, long, goal]);
  });

  test("has no way where the flow starts, and a choice's own condition last", () => {
    const w = new World();
    w.variable(false, true, { key: "gold" });
    expect(explain(w, w.start)).toEqual({
      kind: "open",
      start: { node: w.start, board: w.main, kind: "entry" },
      own: true,
      steps: [],
      reads: [],
    });
    const choice = w.connect(w.start, w.end, {
      condition: expression("gold > 1"),
    });
    const e = explain(w, choice);
    expect(e?.kind).toBe("open");
    expect(nodesOf(e)).toEqual([w.start, w.end]);
    expect(e?.kind === "open" && gatesOf(e.steps)).toEqual(["[gold > 1]"]);
  });

  test("goes by a jumper, and names a visited node that a path leads to", () => {
    const w = new World();
    const other = w.board("Other");
    const met = w.element(other);
    w.setEntry(other, met);
    const goal = w.element(other);
    const jumper = w.jumper(w.main, goal);
    w.connect(w.start, jumper, {
      condition: expression(`visited(node("${met}"))`),
    });
    // From the goal's own board there is no path, so that it is one from
    // the other board's entry.
    const e = explain(w, goal);
    expect(e).toMatchObject({
      kind: "open",
      own: false,
      start: { node: w.start, kind: "entry" },
      reads: [{ kind: "node", id: met, reached: true }],
    });
    expect(nodesOf(e)).toEqual([w.start, jumper, goal]);
  });

  test("starts at a root of a board without an entry, and at the project's entry", () => {
    const w = new World();
    const other = w.board("Other");
    const root = w.element(other);
    const next = w.element(other);
    w.connect(root, next);
    w.connect(next, next);
    expect(explain(w, next)).toMatchObject({
      own: true,
      start: { node: root, kind: "root" },
    });
    // Once the board has an entry, the root is where the flow starts only
    // as the project's entry.
    const entry = w.element(other);
    w.setEntry(other, entry);
    expect(explain(w, next)).toEqual({ kind: "none" });
    w.entry = { board_id: other, node_id: root };
    expect(explain(w, next)).toMatchObject({
      kind: "open",
      own: false,
      start: { node: root, kind: "project" },
    });
  });

  test("starts at the project's entry on a board without an entry as at one of its roots, whether or not a connection enters it", () => {
    const w = new World();
    w.variable(false, true, { key: "gold" });
    const other = w.board("Other");
    const first = w.element(other);
    const next = w.element(other);
    w.connect(first, next, { condition: expression("gold > 1") });
    w.connect(next, first);
    // A way from another board without a condition, which the path takes
    // only while none leads from the node's own.
    w.connect(w.start, w.jumper(w.main, next));
    expect(explain(w, next)).toMatchObject({
      kind: "open",
      own: false,
      start: { node: w.start, kind: "entry" },
    });
    w.entry = { board_id: other, node_id: first };
    expect(explain(w, next)).toMatchObject({
      kind: "open",
      own: true,
      start: { node: first, kind: "project" },
    });
    // One that is a root too is still the project's entry.
    const root = w.element(other);
    w.entry = { board_id: other, node_id: root };
    expect(explain(w, root)).toMatchObject({
      own: true,
      start: { node: root, kind: "project" },
    });
  });

  // The server keeps the project's entry as it was sent, and takes an ID in
  // either case, as one that a client of the API sent.
  test("starts at the project's entry whatever the case of the letters of its IDs", () => {
    const w = new World();
    const other = w.board("Other");
    w.setEntry(other, w.element(other));
    const lone = w.element(other);
    const next = w.element(other);
    w.connect(lone, next);
    const visiting = w.connect(w.start, w.end, {
      condition: expression(`visited(node("${next}"))`),
    });
    w.entry = {
      board_id: other.toUpperCase(),
      node_id: lone.toUpperCase(),
    };
    expect(explain(w, lone)).toMatchObject({
      kind: "open",
      start: { node: lone, kind: "project" },
    });
    expect(nodesOf(explain(w, next))).toEqual([lone, next]);
    expect(explain(w, visiting)?.kind).toBe("open");
    // The validation finds neither the nodes nor the entry then.
    const { draft, index } = w.analyse();
    expect(
      validate(draft, index).filter(
        (f) => f.code === "node_unreachable" || f.code === "ref_dangling",
      ),
    ).toEqual([]);
  });

  test("is none at the project's entry, whatever gates it from its board's, and leads on from it to its choices", () => {
    const w = new World();
    w.variable(false, true, { key: "gold" });
    const second = w.element(w.main);
    w.connect(w.start, second, { condition: expression("gold > 1") });
    const choice = w.connect(second, w.end);
    expect(explain(w, second)).toMatchObject({
      start: { node: w.start, kind: "entry" },
    });
    w.entry = { board_id: w.main, node_id: second };
    const start = { node: second, board: w.main, kind: "project" };
    expect(explain(w, second)).toEqual({
      kind: "open",
      own: true,
      start,
      steps: [],
      reads: [],
    });
    const e = explain(w, choice);
    expect(e).toMatchObject({ kind: "open", own: true, start });
    expect(nodesOf(e)).toEqual([second, w.end]);
  });
});

// Functions that the game answers (FR-EXPR-05), as none tells but the game.
const lucky: HostFunction = {
  name: "lucky",
  parameters: [],
  returns: "bool",
  pure: true,
};
const coins: HostFunction = { ...lucky, name: "coins", returns: "int" };

describe("a condition that calls a function of the game's", () => {
  /** Returns the kind of the explanation of the start's end, whose one way has the condition, and its gates. */
  function explained(condition: string): [string | undefined, string[]] {
    const w = new World();
    w.functions = [
      coins,
      {
        ...lucky,
        name: "has_item",
        parameters: [{ name: "item", type: "string" }],
      },
      lucky,
    ];
    w.variable(false, false, { key: "gold" });
    w.connections = [];
    w.connect(w.start, w.end, { condition: expression(condition) });
    const e = explain(w, w.end);
    return [
      e?.kind,
      e === undefined || e.kind === "none" ? [] : gatesOf(e.steps),
    ];
  }

  test.each([
    "lucky()",
    "!lucky()",
    'has_item("lamp")',
    'not has_item("lamp") and gold == 0',
    "coins() >= 3",
    "coins() == 0",
    "max(coins(), 2) > gold",
    "gold > 0 or lucky()",
  ])("may hold, whatever the function's zero value makes of it: %s", (c) => {
    expect(explained(c)).toEqual(["open", [`[${c}]`]]);
  });

  test.each([
    "lucky() and gold > 0",
    "coins() > 5 and coins() < 3",
    "lucky() and !lucky()",
  ])("never holds where none of the function's values has it hold: %s", (c) => {
    expect(explained(c)).toEqual(["blocked", [`[${c}] (never)`]]);
  });

  test("closes no later output of a branch, nor its else", () => {
    const w = new World();
    w.functions = [lucky];
    const branch = w.branch(w.main);
    w.connect(w.start, branch);
    const goals = ["lucky()", "true", "else"].map((c) => {
      const goal = w.element(w.main);
      w.connectOutput(branch, w.output(branch, c), goal);
      return goal;
    });
    expect(goals.map((g) => explain(w, g)?.kind)).toEqual([
      "open",
      "open",
      "blocked",
    ]);
  });
});

describe("a branch's output", () => {
  test("is taken where its condition holds and none of those before it does", () => {
    const w = new World();
    w.variable(false, true, { key: "gold" });
    const branch = w.branch(w.main);
    const goals = [0, 1, 2].map(() => w.element(w.main));
    w.connect(w.start, branch);
    const outputs = [
      w.output(branch, "gold > 9"),
      w.output(branch, "gold > 5"),
      w.output(branch, "else"),
    ];
    outputs.forEach((o, i) => {
      w.connectOutput(branch, o, goals[i]);
    });
    const gates = goals.map((g) => {
      const e = explain(w, g);
      return e?.kind === "open" ? gatesOf(e.steps) : e;
    });
    expect(gates).toEqual([
      ["[gold > 9]"],
      ["![gold > 9]", "[gold > 5]"],
      ["![gold > 9]", "![gold > 5]"],
    ]);
  });

  test("goes on by the first of its connections whose condition holds", () => {
    const w = new World();
    w.variable(false, true, { key: "gold" });
    const branch = w.branch(w.main);
    w.connect(w.start, branch);
    const output = w.output(branch, "gold > 1");
    const [first, second, third] = [0, 1, 2].map(() => w.element(w.main));
    w.connect(branch, first, {
      from_port: output,
      condition: expression("gold < 5"),
    });
    w.connectOutput(branch, output, second);
    const last = w.connectOutput(branch, output, third);
    const e = explain(w, second);
    expect(e?.kind === "open" && gatesOf(e.steps)).toEqual([
      "[gold > 1]",
      "![gold < 5]",
    ]);
    // The second has no condition, so that the branch never comes to the
    // third.
    const never = explain(w, last);
    expect(never?.kind === "blocked" && gatesOf(never.steps)).toEqual([
      "[gold > 1]",
      "![gold < 5]",
      "![] (taken)",
    ]);
  });

  test("is never taken where an earlier one always is, or takes all that it would", () => {
    const w = new World();
    w.variable(false, true, { key: "gold" });
    const outputGates = (...conditions: string[]) => {
      const branch = w.branch(w.main);
      w.connect(w.start, branch);
      const goal = w.element(w.main);
      const outputs = conditions.map((c) => w.output(branch, c));
      w.connectOutput(branch, outputs[outputs.length - 1], goal);
      const e = explain(w, goal);
      return e?.kind === "none" || e === undefined
        ? e
        : [e.kind, ...gatesOf(e.steps)];
    };
    expect(outputGates("true", "else")).toEqual(["blocked", "![true] (never)"]);
    expect(outputGates("gold > 3 or gold <= 3", "else")).toEqual([
      "blocked",
      "![gold > 3 or gold <= 3] (never)",
    ]);
    expect(outputGates("gold > 3", "gold > 5")).toEqual([
      "blocked",
      "![gold > 3]",
      "[gold > 5] (exclusive 0)",
    ]);
    expect(outputGates("gold > 3", "gold <= 3", "else")).toEqual([
      "blocked",
      "![gold > 3]",
      "![gold <= 3] (exclusive 0)",
    ]);
    // One that does not compile never holds, so that it keeps the flow from
    // no later output, and is never taken itself.
    expect(outputGates("gold >", "gold > 5")).toEqual(["open", "[gold > 5]"]);
    expect(outputGates("gold > 3", "")).toEqual([
      "blocked",
      "![gold > 3]",
      "[] (invalid)",
    ]);
  });
});

describe("the cost of an explanation", () => {
  test("of a branch of many outputs is of a bounded number of comparisons for each", () => {
    const outputs = 300;
    const w = new World();
    w.variable(false, true, { key: "gold" });
    const branch = w.branch(w.main);
    w.connect(w.start, branch);
    let last = "";
    for (let i = 0; i < outputs; i++) {
      last = w.connectOutput(
        branch,
        w.output(branch, `gold == ${i}`),
        w.element(w.main),
      );
    }
    const { draft, index } = w.analyse();
    const { exclusive } = Prover.prototype;
    let compared = 0;
    let e: Explanation | undefined;
    // Counted by hand, as a spy would keep what each of them is given.
    Prover.prototype.exclusive = function (a, b) {
      compared++;
      return exclusive.call(this, a, b);
    };
    try {
      e = explainGates(draft, index, { kind: "connection", id: last });
    } finally {
      Prover.prototype.exclusive = exclusive;
    }
    expect(e?.kind === "open" && e.steps.at(-1)?.gates.length).toBe(outputs);
    // Each comparison takes a step or more of the MAX_STEPS of its way's
    // prover, and the gate whose comparisons spend the last is still held
    // against those before it: 3.1 million at most, where every pair of each
    // way's gates would be 4.5 million.
    expect(compared).toBeLessThanOrEqual(outputs * (MAX_STEPS + outputs));
  });
});

describe("what cannot be reached", () => {
  // Verifies: FR-DEP-05/AC2
  test("names the condition that cannot hold on any path, or that no path exists", () => {
    const w = new World();
    const met = w.variable(false, false, { key: "met", type: "bool" });
    w.variables[0].default = false;
    const middle = w.element(w.main);
    const goal = w.element(w.main);
    w.connect(w.start, middle, { condition: expression("met") });
    w.connect(middle, goal);
    const e = explain(w, goal);
    if (e?.kind !== "blocked") {
      throw new Error("not blocked");
    }
    expect(gatesOf(e.steps)).toEqual(["[met] (never)"]);
    expect(e.others).toEqual([]);
    expect(e.reads).toEqual([
      {
        kind: "variable",
        id: met,
        writes: [],
        fixed: expect.objectContaining({ type: "bool", bool: false }),
      },
    ]);

    // Once a script assigns it, wherever that is, the condition may hold.
    w.nodeOf(w.start).on_enter = expression("met = true");
    expect(explain(w, goal)?.kind).toBe("open");

    const lone = w.element(w.main);
    expect(explain(w, lone)).toEqual({ kind: "none" });
  });

  test("names every way that a condition keeps the flow from, of several paths", () => {
    const w = new World();
    w.variable(false, true, { key: "gold" });
    const goal = w.element(w.main);
    const [a, b, c] = [0, 1, 2].map(() => w.element(w.main));
    w.connect(w.start, a);
    w.connect(a, goal, { condition: expression("gold > 5 and gold < 3") });
    w.connect(w.start, b, { condition: expression("false") });
    w.connect(b, goal);
    // One that leads elsewhere, and one from where the flow never comes to,
    // keep the flow from nothing.
    w.connect(w.start, w.end, { condition: expression("false") });
    w.connect(c, goal, { condition: expression("1 > 2") });
    const e = explain(w, goal);
    if (e?.kind !== "blocked") {
      throw new Error("not blocked");
    }
    expect(gatesOf(e.steps)).toEqual(["[gold > 5 and gold < 3] (never)"]);
    expect(gatesOf(e.others)).toEqual(["[false] (never)"]);
  });

  test("shows the path of the fewest conditions that cannot hold, rather than of the fewest connections that one closes", () => {
    const w = new World();
    w.variable(false, true, { key: "gold" });
    const goal = w.element(w.main);
    const [two, one] = [0, 1].map(() => w.branch(w.main));
    w.connect(w.start, two);
    w.connect(w.start, one);
    w.connect(two, goal, {
      from_port: w.output(two, "1 > 2"),
      condition: expression("false"),
    });
    w.output(one, "gold > 5");
    w.output(one, "gold > 3");
    w.connectOutput(one, w.output(one, "2 > 3"), goal);
    const e = explain(w, goal);
    if (e?.kind !== "blocked") {
      throw new Error("not blocked");
    }
    expect(gatesOf(e.steps)).toEqual([
      "![gold > 5]",
      "![gold > 3]",
      "[2 > 3] (never)",
    ]);
    expect(gatesOf(e.others)).toEqual(["[1 > 2] (never)", "[false] (never)"]);
  });

  test("is so of an attribute that nothing writes, by its component's value", () => {
    const w = new World();
    const cast = w.componentType("cast", [
      { key: "trust", type: "int", runtime: true },
    ]);
    w.component(cast.id, "elara");
    const mira = w.component(cast.id, "mira");
    w.components[1].attributes = { [cast.attributes[0]]: 5 };
    const kinds = ["elara.trust > 3", "mira.trust > 3"].map((source) => {
      const goal = w.element(w.main);
      w.connect(w.start, goal, { condition: expression(source) });
      return explain(w, goal);
    });
    expect(kinds.map((e) => e?.kind)).toEqual(["blocked", "open"]);
    expect(kinds[1]).toMatchObject({
      reads: [{ kind: "attribute", id: mira, fixed: { type: "int", int: 5 } }],
    });
  });

  test("is so of a visit of a node that no path leads to", () => {
    const w = new World();
    const lone = w.element(w.main);
    const goal = w.element(w.main);
    w.connect(w.start, goal, {
      condition: expression(`visits(node("${lone}")) > 0`),
    });
    expect(explain(w, goal)).toMatchObject({
      kind: "blocked",
      reads: [{ kind: "node", id: lone, reached: false }],
    });
  });

  test("is so of a choice of an ending, and of a connection that leaves a jumper", () => {
    const w = new World();
    const after = w.element(w.main);
    const choice = w.connect(w.end, after);
    expect(explain(w, choice)).toEqual({ kind: "none", why: "ending" });
    const jumper = w.jumper(w.main, w.end);
    const leaving = w.connect(jumper, after);
    expect(explain(w, leaving)).toEqual({ kind: "none", why: "jumper" });
    expect(explain(w, after)).toEqual({ kind: "none" });
  });

  // A connection to a jumper without a target is not traversed (§5.8.5), and
  // play takes a target that is gone, or is a jumper, for none.
  test("is so of a jumper that the flow does not go on from, of what leads to it, and of what it alone leads to", () => {
    const w = new World();
    const goal = w.element(w.main);
    const inner = w.jumper(w.main, goal);
    const gone = w.element(w.main);
    const broken = [
      w.jumper(w.main, undefined),
      w.jumper(w.main, gone),
      w.jumper(w.main, inner),
    ];
    w.nodeOf(gone).deleted_at = "2026-11-01T10:00:00Z";
    for (const jumper of broken) {
      const choice = w.connect(w.start, jumper);
      expect(explain(w, jumper)).toEqual({ kind: "none", why: "target" });
      expect(explain(w, choice)).toEqual({ kind: "none", why: "target" });
    }
    expect(explain(w, inner)).toEqual({ kind: "none" });
    expect(explain(w, goal)).toEqual({ kind: "none" });
    // So that a condition on a visit of it never holds.
    const visiting = w.connect(w.start, w.end, {
      condition: expression(`visited(node("${goal}"))`),
    });
    expect(explain(w, visiting)?.kind).toBe("blocked");

    // The jumper leads there once the flow comes to it itself.
    w.connect(w.start, inner);
    expect(explain(w, goal)?.kind).toBe("open");
    expect(explain(w, visiting)?.kind).toBe("open");
  });

  test("is undefined of what the draft does not hold", () => {
    const w = new World();
    expect(explain(w, w.id("nd"))).toBeUndefined();
    expect(explain(w, w.id("cn"))).toBeUndefined();
  });
});

/** Returns a source of numbers of [0, 1), the same for each seed (mulberry32). */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Returns a world of a few boards, of elements, branches, and jumpers connected at random, whose conditions read what some of their scripts assign. */
function anyWorld(next: () => number): World {
  const w = new World();
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T>(list: readonly T[]): T => list[int(list.length)];
  // Of these, the scripts below assign gold and met alone, and only some
  // of the worlds' do.
  w.variable(false, false, { key: "gold" });
  w.variable(false, false, { key: "silver" });
  w.variable(false, false, { key: "met", type: "bool" });
  w.variable(false, false, { key: "seen", type: "bool" });
  w.variables[2].default = next() < 0.5;
  w.variables[3].default = next() < 0.5;
  w.functions = [coins, lucky];
  const boards = [w.main, w.board("A"), w.board("B")];
  const nodes = [w.start];
  for (let i = 0; i < 9; i++) {
    const board = pick(boards);
    const kind = next();
    nodes.push(
      kind < 0.6
        ? w.element(board, { is_ending: next() < 0.1 })
        : kind < 0.9
          ? w.branch(board)
          : w.jumper(board, pick(nodes)),
    );
  }
  const condition = (depth = 0): string => {
    const at = next();
    if (depth < 2 && at < 0.35) {
      return `(${condition(depth + 1)} ${pick(["and", "or"])} ${condition(depth + 1)})`;
    }
    if (depth < 2 && at < 0.45) {
      return `!(${condition(depth + 1)})`;
    }
    return at < 0.8
      ? `${pick(["gold", "silver", "coins()"])} ${pick(["<", "<=", ">", ">=", "==", "!="])} ${int(4)}`
      : at < 0.9
        ? pick(["met", "seen", "false", "met == seen", "lucky()"])
        : `visited(node("${pick(w.nodes.filter((n) => n.type !== "jumper")).id}"))`;
  };
  const scripts = next() < 0.8;
  const maybe = (chance: number) =>
    next() < chance ? { condition: expression(condition()) } : {};
  for (const id of nodes) {
    const n = w.nodeOf(id);
    if (n.type === "jumper") {
      continue;
    }
    if (scripts && next() < 0.4) {
      n.on_enter = expression(
        pick(["gold += 1", "gold = 0", "met = true", "met = !met"]),
      );
    }
    const targets = w.nodes.filter((m) => m.board_id === n.board_id);
    if (n.type === "branch") {
      const outputs = [0, 1].map(() => w.output(id, condition()));
      if (next() < 0.6) {
        outputs.push(w.output(id, "else"));
      }
      for (const o of outputs) {
        for (let i = 0; i < 1 + int(2); i++) {
          w.connect(id, pick(targets).id, { from_port: o, ...maybe(0.4) });
        }
      }
    } else {
      for (let i = 0; i < int(4); i++) {
        w.connect(id, pick(targets).id, maybe(0.6));
      }
    }
  }
  for (const b of boards) {
    const of = w.nodes.filter((n) => n.board_id === b);
    if (of.length > 0 && next() < 0.7) {
      w.setEntry(b, pick(of).id);
    } else {
      w.setEntry(b, undefined);
    }
  }
  if (next() < 0.3) {
    const n = pick(w.nodes);
    w.entry = { board_id: n.board_id, node_id: n.id };
  }
  w.connections.forEach((c, i) => {
    c.order = orderKey(i);
  });
  return w;
}

describe("of any draft", () => {
  const seeds = Array.from({ length: 150 }, (_, i) => i + 1);

  test("no path leads to a node exactly where the validation finds it unreachable, but for a jumper that play does not go on from, and what it alone leads to", () => {
    let compared = 0;
    for (const seed of seeds.flatMap((s) => [s, -s])) {
      const w = anyWorld(random(Math.abs(seed)));
      if (seed < 0) {
        // The start leads to a jumper whose target is a jumper of the
        // world, or that has none, which play does not go on from.
        const inner = w.nodes.find((n) => n.type === "jumper");
        w.connect(w.start, w.jumper(w.main, inner?.id));
      }
      const { draft, index } = w.analyse();
      const none = w.nodes
        .map((n) => n.id)
        .filter(
          (id) =>
            explainGates(draft, index, { kind: "node", id })?.kind === "none",
        );
      // What the validation finds once the jumpers that play does not go on
      // from are gone, but where one is an entry, whose board has none then,
      // and so other starts.
      const broken = new Set(
        w.nodes
          .filter((n) => n.type === "jumper" && !leadsOn(draft, n))
          .map((n) => n.id),
      );
      if (
        w.boards.some((b) => broken.has(b.entry_node_id ?? "")) ||
        broken.has(w.entry.node_id ?? "")
      ) {
        continue;
      }
      compared++;
      w.nodes = w.nodes.filter((n) => !broken.has(n.id));
      const without = w.analyse();
      const unreachable = validate(without.draft, without.index)
        .filter((f) => f.code === "node_unreachable")
        .map((f) => f.entity_id);
      expect(new Set(none), `seed ${seed}`).toEqual(
        new Set([...unreachable, ...broken]),
      );
    }
    expect(compared).toBeGreaterThan(200);
  });

  test("a path is of ways that lead on from one to the next, and without the blocked ones nothing leads to the target", () => {
    let blocked = 0;
    for (const seed of seeds) {
      const w = anyWorld(random(seed));
      const { draft, index } = w.analyse();
      for (const target of [
        ...w.nodes.map((n) => ({ kind: "node", id: n.id }) as const),
        ...w.connections.map(
          (c) => ({ kind: "connection", id: c.id }) as const,
        ),
      ]) {
        const e = explainGates(draft, index, target);
        if (e === undefined || e.kind === "none") {
          continue;
        }
        let at = e.start.node;
        for (const step of e.steps) {
          expect(step.from).toBe(at);
          at = step.to;
        }
        const last = e.steps.at(-1);
        expect(target.kind === "node" ? at : last?.connection?.id).toBe(
          target.id,
        );
        expect(e.steps.some(isBlocked)).toBe(e.kind === "blocked");
        if (e.kind !== "blocked") {
          continue;
        }
        blocked++;
        expect(e.others.every(isBlocked)).toBe(true);
        // With the ways that the explanation names taken out, no path of
        // the draft leads to the target.
        const cut = new Set(
          [...e.steps, ...e.others]
            .filter(isBlocked)
            .map((s) => s.connection?.id),
        );
        const without = w.connections;
        w.connections = without.filter((c) => !cut.has(c.id));
        const again = w.analyse();
        w.connections = without;
        // The starts are those of the draft whole, as a node that loses its
        // connections becomes a root of its board.
        const reached = new Set(startsOf(draft).map((s) => s.node));
        for (const id of reached) {
          const n = again.draft.nodes.get(id);
          if (n?.type === "jumper") {
            if (leadsOn(draft, n)) {
              reached.add(n.target?.node_id ?? "");
            }
          } else if (!n?.is_ending) {
            for (const c of again.draft.connections) {
              if (c.from_node_id === id) {
                reached.add(c.to_node_id);
              }
            }
          }
        }
        expect(
          target.kind === "node"
            ? reached.has(target.id)
            : !cut.has(target.id) &&
                reached.has(w.connectionOf(target.id).from_node_id),
          `seed ${seed}, ${target.id}`,
        ).toBe(false);
      }
    }
    expect(blocked).toBeGreaterThan(100);
  });

  test("play comes to no node, and offers no choice, that is said to be blocked", async () => {
    let played = 0;
    let blocked = 0;
    for (const seed of seeds) {
      const next = random(seed);
      const w = anyWorld(next);
      const { draft, index } = w.analyse();
      const kinds = new Map<string, Explanation["kind"] | undefined>();
      const kindOf = (kind: GateTarget["kind"], id: string) => {
        if (!kinds.has(id)) {
          kinds.set(id, explainGates(draft, index, { kind, id })?.kind);
        }
        return kinds.get(id);
      };
      const { files } = await projectDraft(w.doc());
      const snapshot = await load(files);
      for (const start of startsOf(draft)) {
        for (let run = 0; run < 6; run++) {
          const taken: string[] = [];
          const r = new Runtime(snapshot, false);
          // What the game answers, the same for as long as it plays.
          const [met, held] = [next() < 0.5, Math.floor(next() * 5)];
          r.registerFunction("lucky", () => boolValue(met));
          r.registerFunction("coins", () => intValue(held));
          const see = (events: ReturnType<Runtime["start"]>) => {
            for (const e of events) {
              if ("node" in e && typeof e.node === "string" && e.node !== "") {
                taken.push(e.node);
                expect(kindOf("node", e.node), `seed ${seed}, ${e.node}`).toBe(
                  "open",
                );
                played++;
              }
            }
            for (const c of r.choices()) {
              // Play offers a choice that leads to a jumper that it does not
              // go on from, and ends the flow in place of taking it.
              const to = draft.nodes.get(w.connectionOf(c.id).to_node_id);
              expect(kindOf("connection", c.id), `seed ${seed}, ${c.id}`).toBe(
                to?.type === "jumper" && !leadsOn(draft, to) ? "none" : "open",
              );
            }
            for (const id of r.taken()) {
              expect(kindOf("connection", id), `seed ${seed}, ${id}`).toBe(
                "open",
              );
            }
          };
          see(r.start(start.board, start.node));
          for (let i = 0; i < 12; i++) {
            const choices = r.choices();
            if (choices.length === 0) {
              break;
            }
            see(r.choose(choices[Math.floor(next() * choices.length)].id));
          }
        }
      }
      for (const n of w.nodes) {
        if (kindOf("node", n.id) === "blocked") {
          blocked++;
        }
      }
    }
    // Enough of both that the test tells something.
    expect(played).toBeGreaterThan(2000);
    expect(blocked).toBeGreaterThan(30);
  });
});
