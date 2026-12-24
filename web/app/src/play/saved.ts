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
// says it. The stubs that the state was saved with, which are no part of the
// save state, are read by the same rules (loadStubs). Play imports it once
// play starts, as it imports the runtime (session.ts).

import { zeroOf } from "@storycreep/shared/expr";
import type { HostFunction, Value } from "@storycreep/shared/expr/compile";
import { resultOf, type StateReport } from "@storycreep/shared/flow";
import type { SaveState } from "@storycreep/shared/save-state";
import { functionKey, functionLabel, type SavedStubs, stubOf } from "./stubs";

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
  /** Its key: the variable's ID, attributeKey of the component and the attribute definition, or functionKey of the host function's name. */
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
 * FR-PLAY-05 AC2), each list of the variables' values first, then the
 * attributes', and then the host functions' stubs, each in the order of their
 * keys.
 */
export interface LoadReport {
  /** The values of the variables and the runtime attributes, and the stubs of the host functions, that the snapshot no longer has, which loading dropped. */
  readonly dropped: readonly DroppedValue[];
  /** How many visit counts of the nodes that the snapshot no longer has, or that are jumpers, which the flow counts no visit of, loading dropped. */
  readonly droppedVisits: number;
  /** The keys of the snapshot's values that the state holds none of, as those added since it was saved, which loading gave their values in the snapshot, and a host function's stub its type's zero value. */
  readonly defaulted: readonly string[];
  /** The keys of the snapshot's values whose saved value their declarations no longer read, as of a type or the options that changed, which loading gave their values in the snapshot, and a host function's stub its type's zero value. */
  readonly retyped: readonly string[];
  /** Where play started instead, of a cursor at a node that the snapshot no longer has, or where the flow can no longer rest; absent where the state's cursor loaded, or it has none. */
  readonly cursor?: CursorFallback;
}

/** The stubs that a flow starts with, and the names of the host functions whose stub, of those that it was given, it could not keep, each list sorted. */
export interface LoadedStubs {
  /** The stub of each host function of the snapshot, by its name. */
  readonly stubs: ReadonlyMap<string, Value>;
  /** The functions that a stub was given of, and that the snapshot does not declare. */
  readonly dropped: readonly string[];
  /** The functions of the snapshot that no stub was given of, whose stub is their type's zero value. */
  readonly defaulted: readonly string[];
  /** The functions of the snapshot whose stub given is no value of their type, whose stub is their type's zero value. */
  readonly retyped: readonly string[];
}

/**
 * Returns the stubs of functions, the snapshot's host functions by their
 * names, that given holds, each as a value of its function's type, as the
 * runtime reads what a game's callable gives (resultOf), and the type's zero
 * value of each function that given holds none of.
 */
export function stubsOf(
  functions: ReadonlyMap<string, HostFunction>,
  given: ReadonlyMap<string, Value>,
): LoadedStubs {
  const stubs = new Map<string, Value>();
  const defaulted: string[] = [];
  const retyped: string[] = [];
  for (const [name, f] of functions) {
    const was = given.get(name);
    const v = resultOf(was, f.returns);
    if (v === undefined) {
      (was === undefined ? defaulted : retyped).push(name);
    }
    stubs.set(name, v ?? zeroOf(f.returns));
  }
  return {
    stubs,
    dropped: [...given.keys()].filter((name) => !functions.has(name)).sort(),
    defaulted: defaulted.sort(),
    retyped: retyped.sort(),
  };
}

/** Returns the stubs of functions that a play state was saved with, read as stubsOf reads them. */
export function loadStubs(
  functions: ReadonlyMap<string, HostFunction>,
  saved: SavedStubs,
): LoadedStubs {
  return stubsOf(
    functions,
    new Map(Object.entries(saved).map(([name, json]) => [name, stubOf(json)])),
  );
}

/**
 * Returns the report of what loading saved, a state saved against the
 * project's draft as it was, or a release of it, whose values names names,
 * could not keep, as the runtime's loadState reported it (report): its
 * dropped values, each with the name that play saved it with, the
 * variables' first and then the attributes', each in the order of their
 * keys, as the defaulted and the retyped are, how many visit counts it
 * dropped, and where it started the flow instead of at saved's cursor; with
 * what loading the stubs that the state was saved with could not keep
 * (loadStubs), after the values of each list.
 */
export function loadReport(
  saved: SaveState,
  names: SavedNames | undefined,
  report: StateReport,
  stubs: LoadedStubs,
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
    dropped: [
      ...dropped,
      ...stubs.dropped.map((name) => ({
        key: functionKey(name),
        name: functionLabel(name),
      })),
    ],
    droppedVisits: report.dropped.length - values.length,
    defaulted: [
      ...byKind(report.defaulted),
      ...stubs.defaulted.map(functionKey),
    ],
    retyped: [...byKind(report.retyped), ...stubs.retyped.map(functionKey)],
    ...(cursor === undefined ? {} : { cursor }),
  };
}
