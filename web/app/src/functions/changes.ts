// What a change of a host function's declaration becomes where another
// member changed the same function meanwhile (PRD §7.10 item 1, plan note
// N149). The command that changes a function takes it whole, so that what the
// dialog sends is made of both, field by field: each field that the user
// changed as they left it, and any other as the project has it now, rather
// than as the dialog showed it, which would take the other's change back
// unasked.

import { ApiError, type HostFunction } from "@storycreep/shared/api";
import type { Project } from "../document/doc";
import { equal } from "../document/reconcile";
import type { Overlap } from "../document/store";

/** The fields of a function, its parameters as one, whose order is part of what they are. */
const fields = [
  "name",
  "description",
  "parameters",
  "returns",
  "pure",
] as const satisfies readonly (keyof HostFunction)[];

/** A change of a function made over what the project has of it now. */
export interface Merged {
  function: HostFunction;
  /** The fields that both changed, each to another value, which the function has as the user left them. */
  overlaps: Overlap["fields"];
}

/**
 * Returns mine, what the user made of the function that was, over the
 * function as it is now. tried are what the user saved of it before, each
 * without an answer, so that it may have applied: a field that they have since
 * put back is one that they changed all the same, and one that the project
 * has as they once saved it was changed by nobody else.
 */
export function mergeFunction(
  was: HostFunction,
  mine: HostFunction,
  now: HostFunction,
  tried: readonly HostFunction[] = [],
): Merged {
  const own = [was, ...tried];
  const merged: Partial<Record<keyof HostFunction, unknown>> = {};
  const overlaps: Merged["overlaps"] = [];
  for (const field of fields) {
    const changed = own.some((f) => !equal(f[field], mine[field]));
    const value = changed ? mine[field] : now[field];
    if (value !== undefined) {
      merged[field] = value;
    }
    if (
      changed &&
      !own.some((f) => equal(f[field], now[field])) &&
      !equal(now[field], mine[field])
    ) {
      overlaps.push({ field, mine: mine[field], theirs: now[field] });
    }
  }
  return { function: merged as HostFunction, overlaps };
}

/**
 * Returns the function of project that has the first of names that one of its
 * functions has, or undefined for none: that of was, and then those of tried
 * (mergeFunction), as the function has the name of one that applied.
 */
export function functionOf(
  project: Pick<Project, "functions"> | undefined,
  ...names: readonly string[]
): HostFunction | undefined {
  for (const name of names) {
    const f = project?.functions?.find((f) => f.name === name);
    if (f !== undefined) {
      return f;
    }
  }
  return undefined;
}

/**
 * Reports whether the server refused, with error, a command that names a
 * function of which project, as it is now, has none, by any of the names that
 * it may have, as once another member deleted or renamed it, which the dialog
 * then says rather than what the server does, that the name is no function's.
 */
export function goneElsewhere(
  project: Pick<Project, "functions">,
  error: unknown,
  ...names: readonly string[]
): boolean {
  return (
    error instanceof ApiError && functionOf(project, ...names) === undefined
  );
}
