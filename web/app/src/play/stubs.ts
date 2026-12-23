// The stubs of the project's host functions (PRD FR-EXPR-05 AC2, plan note
// N149): the value that play mode answers every call of each with, as no
// game runs there to answer it, which the author sets in the inspector, and
// which a saved play state keeps, by the functions' names, apart from its
// save state, which a game reads. This says how play mode names a function
// among the flow's values, and how a stub is written and read as JSON, of
// what the board's page loads at once.

import {
  boolValue,
  floatValue,
  stringValue,
  type Value,
} from "@storycreep/shared/expr/compile";

/** A saved play state's stubs, by the host functions' names, as the API holds them (PlayStateBody's). */
export type SavedStubs = Readonly<Record<string, boolean | number | string>>;

// What a host function's key starts with, which no ID does.
const prefix = "fn:";

/** Returns the key of the host function of the name among play mode's values (ProjectedValue's). */
export function functionKey(name: string): string {
  return `${prefix}${name}`;
}

/** Reports whether key is a host function's, rather than a variable's or a runtime attribute's. */
export function isFunctionKey(key: string): boolean {
  return key.startsWith(prefix);
}

/** Returns the host function of the name as play mode names it, as has_item(). */
export function functionLabel(name: string): string {
  return `${name}()`;
}

/** Returns the value of a stub's JSON: a number as a float, which the runtime's resultOf reads as an int of a function that gives one. */
export function stubOf(json: boolean | number | string): Value {
  switch (typeof json) {
    case "boolean":
      return boolValue(json);
    case "number":
      return floatValue(json);
  }
  return stringValue(json);
}

/** Returns stubs as a saved play state holds them. */
export function savedStubs(stubs: ReadonlyMap<string, Value>): SavedStubs {
  return Object.fromEntries(
    [...stubs].map(([name, v]) => [
      name,
      v.type === "bool"
        ? v.bool
        : v.type === "int"
          ? v.int
          : v.type === "float"
            ? v.float
            : v.str,
    ]),
  );
}
