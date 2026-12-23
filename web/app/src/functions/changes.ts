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

/** Returns mine, what the user made of the function that was, over the function as it is now. */
export function mergeFunction(
  was: HostFunction,
  mine: HostFunction,
  now: HostFunction,
): Merged {
  const merged: Partial<Record<keyof HostFunction, unknown>> = {};
  const overlaps: Merged["overlaps"] = [];
  for (const field of fields) {
    const changed = !equal(mine[field], was[field]);
    const value = changed ? mine[field] : now[field];
    if (value !== undefined) {
      merged[field] = value;
    }
    if (
      changed &&
      !equal(now[field], was[field]) &&
      !equal(now[field], mine[field])
    ) {
      overlaps.push({ field, mine: mine[field], theirs: now[field] });
    }
  }
  return { function: merged as HostFunction, overlaps };
}

/**
 * Reports whether the server refused, with error, a command that names the
 * function of name, of which project, as it is now, has none, as once another
 * member deleted or renamed it, which the dialog then says rather than what
 * the server does, that the name is no function's.
 */
export function goneElsewhere(
  project: Pick<Project, "functions">,
  name: string,
  error: unknown,
): boolean {
  return (
    error instanceof ApiError &&
    !(project.functions ?? []).some((f) => f.name === name)
  );
}
