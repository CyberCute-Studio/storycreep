// How the flow goes through a draft (draft.ts), whatever its conditions
// (PRD FR-DEP-03, §5.8.5): the nodes that it may start at, and the ways that
// lead on from each node, which the validation's rule of unreachable nodes
// follows (validation.ts), and the explanation of what a node or a choice is
// gated by (gating.ts), so that the two agree on which nodes no path leads
// to, but for a jumper that a runtime does not go on from (leadsOn), which
// jumper_broken or jumper_invalid finds, and what lies past it: the rule
// treats the jumper as any other node, and goes on from one whose target is
// a jumper, while the explanation says that the flow comes neither to it nor
// past it.

import type { Connection, Node } from "@storycreep/shared/api";
import type { Draft } from "./draft";

/**
 * Why the flow may start at a node: it is its board's entry node; its board
 * has none in the draft, and no connection enters the node, one of the
 * board's roots; or it is the project's entry node, and not its board's, a
 * root or not.
 */
export type StartKind = "entry" | "root" | "project";

/** A node that the flow may start at. */
export interface Start {
  readonly node: string;
  /** The node's board. */
  readonly board: string;
  readonly kind: StartKind;
}

/** A way on from a node: a connection that leaves it, or a jumper's to its target. */
export interface Way {
  readonly from: string;
  readonly to: string;
  /** The connection, but for a jumper's way. */
  readonly connection?: Connection;
}

/**
 * Returns the nodes that the flow may start at: each board's entry node, or,
 * of a board without one in the draft, each of its roots, in the order of
 * the draft's nodes, the project's entry node as that where it is a root;
 * and then the project's entry node, where it is none of them.
 */
export function startsOf(draft: Draft): Start[] {
  const entries = new Set<string>();
  const without = new Set<string>();
  for (const b of draft.boards.values()) {
    if (b.entry_node_id !== undefined && draft.nodes.has(b.entry_node_id)) {
      entries.add(b.entry_node_id);
    } else {
      without.add(b.id);
    }
  }
  const entered = new Set(draft.connections.map((c) => c.to_node_id));
  const starts: Start[] = [];
  for (const n of draft.nodes.values()) {
    if (entries.has(n.id)) {
      starts.push({ node: n.id, board: n.board_id, kind: "entry" });
    } else if (without.has(n.board_id) && !entered.has(n.id)) {
      const kind = n.id === draft.entry.node ? "project" : "root";
      starts.push({ node: n.id, board: n.board_id, kind });
    }
  }
  const project =
    draft.entry.node === undefined
      ? undefined
      : draft.nodes.get(draft.entry.node);
  if (project !== undefined && !starts.some((s) => s.node === project.id)) {
    starts.push({
      node: project.id,
      board: project.board_id,
      kind: "project",
    });
  }
  return starts;
}

/**
 * Returns the ways on from each node that has any, by its ID: a jumper's to
 * its target, where the draft holds that, and any other node's by every
 * connection that leaves it, in the draft's order, but none of an ending's,
 * where the flow ends (§5.8.5).
 */
export function waysOf(draft: Draft): Map<string, Way[]> {
  const ways = new Map<string, Way[]>();
  for (const n of draft.nodes.values()) {
    const target = n.type === "jumper" ? n.target?.node_id : undefined;
    if (target !== undefined && draft.nodes.has(target)) {
      ways.set(n.id, [{ from: n.id, to: target }]);
    }
  }
  for (const c of draft.connections) {
    const from = draft.nodes.get(c.from_node_id);
    if (from === undefined || from.type === "jumper" || from.is_ending) {
      continue;
    }
    const way = { from: from.id, to: c.to_node_id, connection: c };
    const list = ways.get(from.id);
    if (list === undefined) {
      ways.set(from.id, [way]);
    } else {
      list.push(way);
    }
  }
  return ways;
}

/**
 * Reports whether a runtime goes on from the jumper n: its target is a node
 * of the draft that is no jumper itself. A connection that leads to any
 * other jumper is not traversed, and the flow ends at the node that it
 * leaves (jumper_broken, §5.8.5), as play mode's projection has it
 * (play/projection.ts), which reads the board that the target names too: the
 * server refuses a target whose node is on another one, and no command moves
 * a node to another board.
 */
export function leadsOn(draft: Draft, n: Node): boolean {
  const target = draft.nodes.get(n.target?.node_id ?? "");
  return target !== undefined && target.type !== "jumper";
}

/** Returns the nodes that the flow reaches from starts by ways, whatever the conditions. */
export function reachedBy(
  starts: readonly Start[],
  ways: ReadonlyMap<string, readonly Way[]>,
): Set<string> {
  const reached = new Set(starts.map((s) => s.node));
  // A set's iteration goes on to what is added to it meanwhile.
  for (const id of reached) {
    for (const way of ways.get(id) ?? []) {
      reached.add(way.to);
    }
  }
  return reached;
}
