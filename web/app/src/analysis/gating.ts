// Why a node or a choice is gated (PRD FR-DEP-05, plan item 133, note
// N149): of a draft (draft.ts) and its index (uses.ts), a path that the flow
// may take to it from its board's entry, with every condition along it, and
// where what those read is written; or, where no path's conditions can all
// hold, the ones that cannot; or that no path leads there at all.
//
// A path is of the ways of flow.ts, as the rule of unreachable nodes follows
// them, so that a node has none exactly where that rule finds it, but for a
// jumper that the runtime does not go on from (leadsOn), which the flow never
// comes to, and which the rule treats as any other node, and for one that
// only a jumper whose target is a jumper leads to, which the rule goes on
// from. A way's conditions are those that the runtime reads to take it
// (§5.8.5): of a choice, its own; and of a connection that leaves a branch's
// output, the output's, that of no output before it, which the branch would
// else take, and, of the output's connections, that of none before it, and
// its own.
//
// A condition cannot hold where it holds of no state that the project's
// content leads to, as far as a few patterns tell, each condition by itself:
// a variable or an attribute that no script of the draft that compiles
// assigns keeps its default, a node that no path leads to is never visited,
// and two terms that the prover of overlap.ts proves exclusive never hold
// together. That says nothing false, but does not find everything: a script
// counts wherever it is, on a node that the flow never comes to too, and
// whether the conditions of two nodes can hold one after the other, as what
// the scripts between them assign has it, is what the static analysis of
// FR-DEP-06 is for. Nor does it count the branches of a path, of which one
// call of the runtime passes at most MAX_PASSES in a row (flow_loop). A game
// may set a variable itself, or start the flow at any node, which is no path
// of the project's content. What a function of the game's gives (FR-EXPR-05)
// only the game knows, so that no condition is said never to hold for what
// one gives, but where its terms exclude each other whatever that is.

import type { Connection, Usage } from "@storycreep/shared/api";
import {
  type Env,
  type Node as ExprNode,
  evaluate,
  NONE,
  readValue,
  type Value,
  walk,
} from "@storycreep/shared/expr";
import { compareChildren } from "../project/orderkey";
import { type Draft, type DraftExpression, portOf } from "./draft";
import {
  leadsOn,
  reachedBy,
  type Start,
  startsOf,
  type Way,
  waysOf,
} from "./flow";
import { negated, Prover } from "./overlap";
import { componentUsages, type Index, variableUsages } from "./uses";

/** What an explanation is of: a node, or a connection, as a choice of an element, or as what leaves a branch's output. */
export interface GateTarget {
  readonly kind: "node" | "connection";
  readonly id: string;
}

/**
 * Why a gate cannot be passed: its condition does not compile, and so never
 * holds ("invalid"); what must hold of it never does, whatever the state
 * ("never"); it is of an earlier connection of a branch's output that has no
 * condition, which the branch never goes past ("taken"); or it never holds
 * together with an earlier gate of the same way, the one at the index other
 * ("exclusive").
 */
export type Never =
  | { readonly kind: "invalid" | "never" | "taken" }
  | { readonly kind: "exclusive"; readonly other: number };

/** What must hold of one condition for the flow to take a way. */
export interface Gate {
  /** What the condition is of, a connection or a branch's output, and its ID. */
  readonly owner: "connection" | "branch_output";
  readonly id: string;
  /** Whether the condition must hold, or, as that of an earlier output or connection of the branch, must not. */
  readonly holds: boolean;
  /** The condition's source, or "" for none. */
  readonly source: string;
  /** What must hold, the condition's AST or its negation, but of one that does not compile, or of none. */
  readonly needs?: ExprNode;
  /** Why the gate cannot be passed, where it cannot. */
  readonly never?: Never;
}

/** A way of a path, with its gates, in the order that the runtime reads their conditions. */
export interface Step extends Way {
  readonly gates: readonly Gate[];
}

/** What the conditions of an explanation read: a variable or a component's attribute, with every site that writes it, and the value that it keeps where none does; or a node, with whether any path leads to it. */
export type Read =
  | {
      readonly kind: "variable";
      readonly id: string;
      readonly writes: readonly Usage[];
      readonly fixed?: Value;
    }
  | {
      readonly kind: "attribute";
      /** The component's ID, and its attribute definition's. */
      readonly id: string;
      readonly attribute: string;
      readonly writes: readonly Usage[];
      readonly fixed?: Value;
    }
  | { readonly kind: "node"; readonly id: string; readonly reached: boolean };

/** A path to an explanation's target. */
interface Path {
  readonly start: Start;
  /** Whether the path starts at the entry of the target's own board, or, of a board without one, at one of its roots or at the project's entry on it, or at the node that it leads to itself, the project's entry. */
  readonly own: boolean;
  /** Its ways, in order, the last of them the target's own, of a connection. */
  readonly steps: readonly Step[];
  /** What the conditions that the explanation names read, each once, in the order that they first read it. */
  readonly reads: readonly Read[];
}

/**
 * Why a node or a choice is gated: a path to it whose every gate may be
 * passed ("open"); a path to it, of those that all have a gate that cannot
 * be, and the first ways of the others that have one ("blocked"); or that no
 * path leads to it, whatever the conditions ("none"), as of a connection
 * that leaves an ending, or a jumper, which the flow never takes, and of one
 * that leads to a jumper that the flow does not go on from (leadsOn), and of
 * that jumper ("target"), as the flow ends at the node before it, and starts
 * at no such jumper.
 */
export type Explanation =
  | ({ readonly kind: "open" } & Path)
  | ({
      readonly kind: "blocked";
      /** The ways, but for those of the path, that the flow may come to, and that lead on to the target, with a gate that cannot be passed: every path to the target takes one of these or of the path's. */
      readonly others: readonly Step[];
    } & Path)
  | { readonly kind: "none"; readonly why?: "ending" | "jumper" | "target" };

/** Returns how many gates of step cannot be passed. */
function blockedOf(step: Step): number {
  return step.gates.filter((g) => g.never !== undefined).length;
}

/** Reports whether step has a gate that cannot be passed. */
export function isBlocked(step: Step): boolean {
  return blockedOf(step) > 0;
}

/**
 * Returns why the target is gated, of the draft, whose index is index, or
 * undefined for a target that the draft does not hold. The path is one from
 * the target's own board's entry, or, of a board without one, from its roots
 * and from the project's entry on it, or none at all of a node where the flow
 * starts as the project's entry; or, where none from there may be open, one
 * from another start of the flow's (startsOf), if one of those may be, or if
 * none leads from there; of each, the one with the fewest gates that cannot
 * be passed, then the fewest gates, and then the fewest ways.
 */
export function explainGates(
  draft: Draft,
  index: Index,
  target: GateTarget,
): Explanation | undefined {
  const connection =
    target.kind === "connection"
      ? draft.connections.find((c) => c.id === target.id)
      : undefined;
  if (target.kind === "connection" && connection === undefined) {
    return undefined;
  }
  // The node that the path leads to, whose connection a target's is.
  const node = draft.nodes.get(connection?.from_node_id ?? target.id);
  if (node === undefined) {
    return undefined;
  }
  if (connection !== undefined && node.type === "jumper") {
    return { kind: "none", why: "jumper" };
  }
  if (connection !== undefined && node.is_ending) {
    return { kind: "none", why: "ending" };
  }
  const to =
    connection === undefined ? node : draft.nodes.get(connection.to_node_id);
  if (to?.type === "jumper" && !leadsOn(draft, to)) {
    return { kind: "none", why: "target" };
  }

  const starts = startsOf(draft);
  const ways = new Map(
    [...waysOf(draft)].filter(([id]) => {
      const from = draft.nodes.get(id);
      return from?.type !== "jumper" || leadsOn(draft, from);
    }),
  );
  const state = new State(draft, index, reachedBy(starts, ways));
  const gates = new Gates(draft, state);
  const steps = new Map(
    [...ways].map(([id, on]) => [id, on.map((way) => gates.stepOf(way))]),
  );
  const last =
    connection === undefined
      ? undefined
      : steps
          .get(node.id)
          ?.find((step) => step.connection?.id === connection.id);

  const here = starts.filter((s) => s.board === node.board_id);
  const hasEntry = here.some((s) => s.kind === "entry");
  const own = here.filter(
    (s) => s.node === node.id || s.kind !== "project" || !hasEntry,
  );
  const fromOwn = pathTo(node.id, cheapest(own, steps));
  const all = cheapest(starts, steps);
  const fromAny = pathTo(node.id, all);
  const lastBlocked = last !== undefined && isBlocked(last);
  const found =
    fromOwn !== undefined && (fromOwn.blocked === 0 || fromAny?.blocked !== 0)
      ? fromOwn
      : fromAny;
  if (found === undefined) {
    return { kind: "none" };
  }
  const taken = last === undefined ? found.steps : [...found.steps, last];
  const path = {
    start: found.start,
    own: found === fromOwn,
    steps: taken,
  };
  if (found.blocked === 0 && !lastBlocked) {
    return { kind: "open", ...path, reads: state.readsOf(taken) };
  }
  const others =
    found.blocked === 0
      ? []
      : blockersOf(node.id, all, steps).filter((s) => !taken.includes(s));
  return {
    kind: "blocked",
    ...path,
    others,
    reads: state.readsOf([...taken, ...others]),
  };
}

/** What the cheapest path from a start to a node costs, how many of its gates cannot be passed, its gates, and its steps, in the order that paths are compared by, and its last step, but of the start itself. */
interface Reached {
  readonly start: Start;
  readonly blocked: number;
  readonly gates: number;
  readonly length: number;
  readonly via?: Step;
}

function costs(a: Reached, b: Reached): number {
  return a.blocked - b.blocked || a.gates - b.gates || a.length - b.length;
}

/** Returns the cheapest path from any of starts to each node that steps lead to, by Dijkstra's algorithm: the first found, of those that cost the same. */
function cheapest(
  starts: readonly Start[],
  steps: ReadonlyMap<string, readonly Step[]>,
): Map<string, Reached> {
  const settled = new Map<string, Reached>();
  const queue = new Queue<{ node: string; at: Reached }>((a, b) =>
    costs(a.at, b.at),
  );
  for (const start of starts) {
    queue.push({
      node: start.node,
      at: { start, blocked: 0, gates: 0, length: 0 },
    });
  }
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    const { node, at } = next;
    if (settled.has(node)) {
      continue;
    }
    settled.set(node, at);
    for (const step of steps.get(node) ?? []) {
      if (!settled.has(step.to)) {
        queue.push({
          node: step.to,
          at: {
            start: at.start,
            blocked: at.blocked + blockedOf(step),
            gates: at.gates + step.gates.length,
            length: at.length + 1,
            via: step,
          },
        });
      }
    }
  }
  return settled;
}

/** Returns the cheapest path to node, of reached, its steps in order, and how many of their gates cannot be passed, or undefined for none. */
function pathTo(
  node: string,
  reached: ReadonlyMap<string, Reached>,
): { start: Start; steps: Step[]; blocked: number } | undefined {
  const end = reached.get(node);
  if (end === undefined) {
    return undefined;
  }
  const steps: Step[] = [];
  for (
    let step = end.via;
    step !== undefined;
    step = reached.get(step.from)?.via
  ) {
    steps.push(step);
  }
  return { start: end.start, steps: steps.reverse(), blocked: end.blocked };
}

/**
 * Returns the steps that keep the flow from node, of which every path to it
 * takes one: each blocked one from a node that an open path leads to, of
 * reached, to one that none does, from which steps lead on to node.
 */
function blockersOf(
  node: string,
  reached: ReadonlyMap<string, Reached>,
  steps: ReadonlyMap<string, readonly Step[]>,
): Step[] {
  const open = (id: string) => reached.get(id)?.blocked === 0;
  const into = new Map<string, Step[]>();
  for (const step of [...steps.values()].flat()) {
    const list = into.get(step.to);
    if (list === undefined) {
      into.set(step.to, [step]);
    } else {
      list.push(step);
    }
  }
  const out: Step[] = [];
  const leads = new Set([node]);
  for (const id of leads) {
    for (const step of into.get(id) ?? []) {
      if (open(step.from)) {
        out.push(step);
      } else {
        leads.add(step.from);
      }
    }
  }
  return out;
}

/** What makes the gates of the draft's ways, as state has what their conditions read. */
class Gates {
  private readonly conditions = new Map<string, DraftExpression>();
  // The sources of the connections' and the outputs' conditions.
  private readonly sources = new Map<string, string>();
  // The branches' conditional outputs, in their order.
  private readonly conditionals = new Map<string, string[]>();
  // The connections that leave each output, in their order.
  private readonly fromOutput = new Map<string, Connection[]>();
  // The gates of the conditions, each by whether its condition must hold and
  // by its ID, made once, as each of a branch's outputs has those of all the
  // outputs before it.
  private readonly made = new Map<string, Gate>();

  constructor(
    draft: Draft,
    private readonly state: State,
  ) {
    for (const e of draft.expressions) {
      if (e.owner !== "node" && e.field === "condition") {
        this.conditions.set(e.id, e);
      }
    }
    const ordered = [...draft.outputs.values()]
      .filter((o) => o.output.kind !== "else")
      .sort((a, b) =>
        compareChildren(
          { id: a.output.id, order: a.output.order ?? "" },
          { id: b.output.id, order: b.output.order ?? "" },
        ),
      );
    for (const { output, node } of ordered) {
      this.sources.set(output.id, output.condition?.source ?? "");
      const list = this.conditionals.get(node.id) ?? [];
      list.push(output.id);
      this.conditionals.set(node.id, list);
    }
    for (const c of draft.connections) {
      this.sources.set(c.id, c.condition?.source ?? "");
      const port = portOf(c);
      if (port !== undefined) {
        const list = this.fromOutput.get(port) ?? [];
        list.push(c);
        this.fromOutput.set(port, list);
      }
    }
  }

  /** Returns way as a step of a path, with its gates. */
  stepOf(way: Way): Step {
    const gates: Gate[] = [];
    const c = way.connection;
    if (c !== undefined) {
      const port = portOf(c);
      if (port !== undefined) {
        const outputs = this.conditionals.get(way.from) ?? [];
        const place = outputs.indexOf(port);
        // A branch takes the first of its outputs whose condition holds, or
        // its else, which is none of the conditional ones, once none does.
        for (const earlier of place < 0 ? outputs : outputs.slice(0, place)) {
          gates.push(...this.passed("branch_output", earlier));
        }
        if (place >= 0) {
          gates.push(...this.needed("branch_output", port));
        }
        for (const earlier of this.fromOutput.get(port) ?? []) {
          if (earlier === c) {
            break;
          }
          gates.push(...this.passed("connection", earlier.id));
        }
      }
      gates.push(...this.needed("connection", c.id));
    }
    return { ...way, gates: this.checked(gates) };
  }

  // needed returns the gate of a condition that must hold, or none of a
  // connection without one.
  private needed(owner: Gate["owner"], id: string): Gate[] {
    const e = this.conditions.get(id);
    return e === undefined ? [] : [this.gateOf(owner, id, true, e.ast)];
  }

  // passed returns the gate of a condition that must not hold, as the branch
  // takes its owner, an earlier one, where it does: none of one that does
  // not compile, which never holds, and one that cannot be passed of a
  // connection without a condition.
  private passed(owner: Gate["owner"], id: string): Gate[] {
    const e = this.conditions.get(id);
    if (e === undefined) {
      return [
        { owner, id, holds: false, source: "", never: { kind: "taken" } },
      ];
    }
    return e.ast === undefined ? [] : [this.gateOf(owner, id, false, e.ast)];
  }

  // gateOf returns the gate of the condition of id, of its AST, or undefined
  // for one that does not compile, which must hold, or must not, as holds
  // says, with why it cannot be passed, where it cannot whatever the other
  // gates of its way.
  private gateOf(
    owner: Gate["owner"],
    id: string,
    holds: boolean,
    ast: ExprNode | undefined,
  ): Gate {
    const key = `${holds} ${id}`;
    let gate = this.made.get(key);
    if (gate === undefined) {
      const needs = ast === undefined || holds ? ast : negated(ast);
      const of = { owner, id, holds, source: this.sources.get(id) ?? "" };
      gate =
        needs === undefined
          ? { ...of, never: { kind: "invalid" } }
          : this.state.truth(needs) === false
            ? { ...of, needs, never: { kind: "never" } }
            : { ...of, needs };
      this.made.set(key, gate);
    }
    return gate;
  }

  // checked returns gates, those of one way, which the runtime reads in one
  // state, with the one before it that each never holds together with, as
  // far as one prover's steps go, past which it compares none, so that an
  // output after many others is compared with a bounded number of them.
  private checked(gates: readonly Gate[]): Gate[] {
    const prover = new Prover();
    const out: Gate[] = [];
    for (const gate of gates) {
      const { needs } = gate;
      if (needs === undefined || gate.never !== undefined || prover.spent) {
        out.push(gate);
        continue;
      }
      const other = out.findIndex(
        (g) =>
          g.needs !== undefined &&
          g.never === undefined &&
          prover.exclusive(g.needs, needs),
      );
      out.push(
        other < 0 ? gate : { ...gate, never: { kind: "exclusive", other } },
      );
    }
    return out;
  }
}

/** What the conditions of a draft read, as far as its content alone tells it. */
class State {
  // What a script of the draft that compiles assigns, wherever it is:
  // variables, by their IDs, and attributes, by their components' and their
  // own (attributeKey).
  private readonly written = new Set<string>();
  // The values of what none assigns, each read once, or undefined for one
  // that is not of its type, which no server answers.
  private readonly kept = new Map<string, Value | undefined>();

  constructor(
    private readonly draft: Draft,
    private readonly index: Index,
    /** The nodes that a path leads to, whatever the conditions. */
    private readonly reached: ReadonlySet<string>,
  ) {
    for (const site of index.sites) {
      for (const use of site.uses) {
        if (use.access === "write") {
          this.written.add(
            use.attribute === undefined
              ? use.target
              : attributeKey(use.target, use.attribute),
          );
        }
      }
    }
  }

  /** Returns the value that the variable keeps, its default, where no script assigns it. */
  private variable(id: string): Value | undefined {
    return this.keeps(id, () => {
      const v = this.draft.variables.get(id);
      return v === undefined ? undefined : readValue(v.default, v.type);
    });
  }

  /** Returns the value that the component's attribute keeps, the component's, or the definition's default, where no script assigns it. */
  private attribute(component: string, attribute: string): Value | undefined {
    return this.keeps(attributeKey(component, attribute), () => {
      const definition = this.draft.attributes.get(attribute);
      return definition === undefined
        ? undefined
        : readValue(
            this.draft.components.get(component)?.attributes?.[attribute] ??
              definition.default,
            definition.type,
            definition.options ?? [],
          );
    });
  }

  private keeps(
    key: string,
    read: () => [Value, string | undefined] | undefined,
  ): Value | undefined {
    if (this.written.has(key)) {
      return undefined;
    }
    if (!this.kept.has(key)) {
      const [value, problem] = read() ?? [NONE, "is missing"];
      this.kept.set(key, problem === undefined ? value : undefined);
    }
    return this.kept.get(key);
  }

  /**
   * Returns whether the condition n holds in every state that the draft's
   * content leads to, true, or in none, false, as far as this tells, or
   * undefined where it does not: an and in none where a term of it holds in
   * none, or two of them never hold together; an or as the and that is its
   * negation does not; and any other where all that it reads keeps its
   * value, and it calls no host function, which may give any.
   */
  truth(n: ExprNode): boolean | undefined {
    if (n.kind === "binary" && n.op === "or") {
      return not(this.truth(negated(n)));
    }
    if (n.kind === "binary" && n.op === "and") {
      const terms = termsOf(n);
      const holds = terms.map((term) => this.truth(term));
      if (holds.includes(false)) {
        return false;
      }
      if (!holds.includes(undefined)) {
        return true;
      }
      const prover = new Prover();
      return terms.some((a, i) =>
        terms.slice(0, i).some((b) => prover.exclusive(b, a)),
      )
        ? false
        : undefined;
    }
    if (n.kind === "unary" && n.op === "not") {
      return not(this.truth(n.operand));
    }
    let known = true;
    walk(n, (x) => {
      if (
        (x.kind === "var" && this.variable(x.ref) === undefined) ||
        (x.kind === "attr" &&
          this.attribute(x.ref, x.attribute) === undefined) ||
        // A node that a path leads to may have been visited, or not yet.
        (x.kind === "node_ref" && this.reached.has(x.ref)) ||
        (x.kind === "call" && this.draft.functions.has(x.function))
      ) {
        known = false;
      }
    });
    return known ? evaluate(n, this.env).bool : undefined;
  }

  // The state of what no script assigns, and of what no path leads to, which
  // a condition changes nothing of, nor reports anything to, and which truth
  // evaluates no call of a host function in.
  private readonly env: Env = {
    variable: (id) => this.variable(id) ?? NONE,
    attribute: (c, a) => this.attribute(c, a) ?? NONE,
    visits: () => 0,
    setVariable: () => {},
    setAttribute: () => {},
    signal: () => {},
    function: () => undefined,
    call: () => NONE,
    error: () => {},
  };

  /** Returns what the conditions of steps' gates read, each once, in the order that they first read it. */
  readsOf(steps: readonly Step[]): Read[] {
    const reads = new Map<string, Read>();
    const add = (key: string, read: () => Read) => {
      if (!reads.has(key)) {
        reads.set(key, read());
      }
    };
    for (const gate of steps.flatMap((step) => step.gates)) {
      if (gate.needs === undefined) {
        continue;
      }
      walk(gate.needs, (x) => {
        switch (x.kind) {
          case "var":
            add(x.ref, () => ({
              kind: "variable",
              id: x.ref,
              writes:
                variableUsages(this.draft, this.index, x.ref, "write") ?? [],
              fixed: this.variable(x.ref),
            }));
            break;
          case "attr":
            add(attributeKey(x.ref, x.attribute), () => ({
              kind: "attribute",
              id: x.ref,
              attribute: x.attribute,
              writes: (
                componentUsages(this.draft, this.index, x.ref, "write") ?? []
              ).filter((u) => u.attribute_id === x.attribute),
              fixed: this.attribute(x.ref, x.attribute),
            }));
            break;
          case "node_ref":
            add(x.ref, () => ({
              kind: "node",
              id: x.ref,
              reached: this.reached.has(x.ref),
            }));
            break;
        }
      });
    }
    return [...reads.values()];
  }
}

function attributeKey(component: string, attribute: string): string {
  return `${component} ${attribute}`;
}

function not(holds: boolean | undefined): boolean | undefined {
  return holds === undefined ? undefined : !holds;
}

/** Returns the terms of n, those of an and's operands, and of any other n itself. */
function termsOf(n: ExprNode): ExprNode[] {
  return n.kind === "binary" && n.op === "and"
    ? [...termsOf(n.left), ...termsOf(n.right)]
    : [n];
}

/** A queue that gives the least of what it holds first, by compare, and of those that are equal, the one that came first: a binary heap. */
class Queue<T> {
  private readonly heap: { item: T; at: number }[] = [];
  private next = 0;

  constructor(private readonly compare: (a: T, b: T) => number) {}

  push(item: T): void {
    const { heap } = this;
    let i = heap.length;
    heap.push({ item, at: this.next++ });
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.before(i, parent)) {
        break;
      }
      this.swap(i, parent);
      i = parent;
    }
  }

  pop(): T | undefined {
    const { heap } = this;
    if (heap.length === 0) {
      return undefined;
    }
    this.swap(0, heap.length - 1);
    const least = heap.pop();
    let i = 0;
    for (;;) {
      let first = i;
      for (const child of [2 * i + 1, 2 * i + 2]) {
        if (child < heap.length && this.before(child, first)) {
          first = child;
        }
      }
      if (first === i) {
        return least?.item;
      }
      this.swap(i, first);
      i = first;
    }
  }

  private before(i: number, j: number): boolean {
    const a = this.heap[i];
    const b = this.heap[j];
    return (this.compare(a.item, b.item) || a.at - b.at) < 0;
  }

  private swap(i: number, j: number): void {
    const { heap } = this;
    [heap[i], heap[j]] = [heap[j], heap[i]];
  }
}
