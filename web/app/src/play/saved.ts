// Play mode's saved play states (PRD FR-PLAY-05, plan note N80): the
// report of what loading a state of the flow saved on the server could not
// keep as it was, on the snapshot that play runs now, of the draft as it is,
// though the draft may have changed since the state was saved. The shared
// runtime's loadState loads it by the rules of §8.5, as every runtime loads
// a state saved against another snapshot (plan item 105): a value of a
// variable or a runtime attribute that no longer is dropped, one that the
// state lacks, as of a variable added since, defaulted, one that its
// declaration no longer reads, as of a variable whose type changed, or of an
// enum whose options did, retyped, and so defaulted, the visit counts of the
// nodes that no longer are, or that are jumpers, dropped, and a cursor at a
// node where the flow can no longer rest replaced by a start at the entry of
// its board, or of the project; this names what it reports as the panel
// says it. Play imports it once play starts, as it imports the runtime
// (session.ts).

import type { StateReport } from "@storycreep/shared/flow";
import type { SaveState } from "@storycreep/shared/save-state";

/** The names of a saved state's values, as play named them as it saved the state (PlayStateNames of the API). */
export interface SavedNames {
  /** Each variable's name, by its ID. */
  readonly variables?: { readonly [id: string]: string };
  /** Each runtime attribute's name, by its component's ID and its attribute definition's. */
  readonly attributes?: {
    readonly [component: string]: { readonly [attribute: string]: string };
  };
}

/** A value of a saved state that loading dropped, as its entity no longer is one of the snapshot's. */
export interface DroppedValue {
  /** Its key of the runtime's state: the variable's ID, or attributeKey of the component and the attribute definition. */
  readonly key: string;
  /** Its name as play named it as it saved the state, or undefined for none. */
  readonly name: string | undefined;
}

/** Where loading started play instead of at a saved state's cursor, at a node where the flow can no longer rest. */
export type CursorFallback =
  /** At the entry node of the cursor's board. */
  | { readonly at: "board"; readonly board: string }
  /** At the project's entry. */
  | { readonly at: "project" }
  /** Nowhere: the flow has no node, as the project has no entry. */
  | { readonly at: "none" };

/**
 * What loading a saved state could not keep as it was saved (PRD §8.5,
 * FR-PLAY-05 AC2), each list of the variables' values first and then the
 * attributes', each in the order of their keys.
 */
export interface LoadReport {
  /** The values of the variables and the runtime attributes that the snapshot no longer has, which loading dropped. */
  readonly dropped: readonly DroppedValue[];
  /** How many visit counts of the nodes that the snapshot no longer has, or that are jumpers, which the flow counts no visit of, loading dropped. */
  readonly droppedVisits: number;
  /** The keys of the snapshot's values that the state holds none of, as those added since it was saved, which loading gave their values in the snapshot. */
  readonly defaulted: readonly string[];
  /** The keys of the snapshot's values whose saved value their declarations no longer read, as of a type or the options that changed, which loading gave their values in the snapshot. */
  readonly retyped: readonly string[];
  /** Where play started instead, of a cursor at a node that the snapshot no longer has, or where the flow can no longer rest; absent where the state's cursor loaded, or it has none. */
  readonly cursor?: CursorFallback;
}

/**
 * Returns the report of what loading saved, a state saved against the
 * project's draft as it was, or a release of it, whose values names names,
 * could not keep, as the runtime's loadState reported it (report): its
 * dropped values, each with the name that play saved it with, the
 * variables' first and then the attributes', each in the order of their
 * keys, as the defaulted and the retyped are, how many visit counts it
 * dropped, and where it started the flow instead of at saved's cursor.
 */
export function loadReport(
  saved: SaveState,
  names: SavedNames | undefined,
  report: StateReport,
): LoadReport {
  // byKind returns the keys of the values of keys, the variables' and then
  // the attributes', each in the runtime's order, which is their keys'.
  const byKind = (keys: readonly string[]) => [
    ...keys.filter((k) => !k.includes("/")),
    ...keys.filter((k) => k.includes("/")),
  ];
  const values = report.dropped.filter((k) => !k.startsWith("nd_"));
  const dropped = byKind(values).map((key): DroppedValue => {
    const [c, a] = key.split("/");
    return {
      key,
      name:
        a === undefined ? names?.variables?.[key] : names?.attributes?.[c]?.[a],
    };
  });
  const board = saved.cursor?.boardId ?? "";
  const cursor: CursorFallback | undefined =
    report.cursor === "board"
      ? { at: "board", board }
      : report.cursor === undefined
        ? undefined
        : { at: report.cursor };
  return {
    dropped,
    droppedVisits: report.dropped.length - values.length,
    defaulted: byKind(report.defaulted),
    retyped: byKind(report.retyped),
    ...(cursor === undefined ? {} : { cursor }),
  };
}
