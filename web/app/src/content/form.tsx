// What a form of an entity of a project does as it saves, as a board's
// settings', or a panel's of a variable, a component, or a component type:
// it sends what of the entity changed in one batch, each command expecting
// the revision that the form shows, and shows the entity as the page has it
// until the user is in the form, and then as it was (useHeld). A save
// refused for a change made elsewhere of another field is sent again by the
// document (PRD §7.10); one of a field that the form changes too names each
// such field with both values (ConflictError), and shows the entity as it is
// now, but for what the user changed, which it keeps, and nothing else of
// what the form showed, so that saving again keeps what the user changed,
// over the entity as it is now, and leaves another session's change of a
// field that the user did not change as it made it; using theirs shows the
// entity as it is now. What the user changes while a save is under way is no
// part of it: the form is not shown anew once it ends, which would take away
// what they typed since, or where they are in it, but goes on as it is, and
// saving again sends that alone. It then shows a field that changed elsewhere
// meanwhile as it was, as a form that the user is in does, which a save that
// changes that field says first, as the server's refusal would.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Doc } from "../document/doc";
import { useProjectDocument } from "../document/react";
import { equal } from "../document/reconcile";
import { ConflictError, type Overlap } from "../document/store";
import { type Command, conflictOf, useCommands } from "../project/queries";
import { Button } from "../ui/Button";
import { useHeld } from "../ui/held";
import { Status } from "../ui/Page";

/**
 * Returns the fields of values, what a form holds, that are not what
 * against has, the entity that its changes are made against: what the user
 * changed of what the form showed, or, once a save was refused for a change
 * made elsewhere, of the entity as the server had it then, which the form
 * shows but for what the user changed.
 */
export function changedOf<V extends object>(
  values: V,
  against: Partial<V>,
): Partial<V> {
  return Object.fromEntries(
    Object.entries(values).filter(
      ([field, value]) => value !== against[field as keyof V],
    ),
  ) as Partial<V>;
}

/** What a save of a form says of it besides what the user changed (useEntityForm's save). */
interface Saving<T> {
  /**
   * The fields that hold several values, each by its key, as a component's
   * attributes, of which typed holds those that the user changed alone.
   */
  parts?: readonly (keyof T & string)[];
  /**
   * What the form shows of the fields that it writes over the entity as it
   * is now itself, as a node's place, of which the user changed one number
   * and a drag on the canvas the other, rather than over what it shows.
   */
  shows?: Partial<T>;
}

/** A form that the user went on changing while a save of it was under way, once that ended. */
interface GoneOn<T> {
  /** What the form showed as it was sent, with what that saved, which what the user changed since is made against. */
  against: T;
  /** The entity as the page had it as the save ended. */
  seen: T;
  /** The fields (fieldsOf) that changed elsewhere, which the form shows as they were, and has not said so of. */
  unseen: ReadonlySet<string>;
}

/** Returns the fields of state, each by its name, and each value of one of parts by the field's name and its key. */
function fieldsOf(
  state: object,
  parts: readonly string[],
): Map<string, unknown> {
  const fields = new Map<string, unknown>();
  for (const [field, value] of Object.entries(state)) {
    if (parts.includes(field) && typeof value === "object" && value !== null) {
      for (const [key, part] of Object.entries(value)) {
        fields.set(`${field}.${key}`, part);
      }
    } else {
      fields.set(field, value);
    }
  }
  return fields;
}

/** Returns the fields (fieldsOf) that a and b, states of an entity, differ in; an expression in its source, as what the server compiled of it changes with the names that it reads. */
function differing(
  a: object,
  b: object,
  parts: readonly string[],
): Set<string> {
  const written = (value: unknown) =>
    typeof value === "object" && value !== null && "source" in value
      ? value.source
      : value;
  const [of, to] = [fieldsOf(a, parts), fieldsOf(b, parts)];
  return new Set(
    [...of.keys(), ...to.keys()].filter(
      (field) => !equal(written(of.get(field)), written(to.get(field))),
    ),
  );
}

/** Returns state with typed, what the user changed of it, whose fields of parts hold some of their values. */
function onto<T extends object>(
  state: T,
  typed: Partial<T>,
  parts: readonly (keyof T & string)[],
): T {
  const merged = { ...state, ...typed };
  for (const field of parts) {
    if (typed[field] !== undefined) {
      merged[field] = { ...state[field], ...typed[field] };
    }
  }
  return merged;
}

/**
 * Returns the form of entity, as the document of projectId has it, which
 * current reads of a version of the document, or undefined once it has
 * none to show, as once it is gone.
 */
export function useEntityForm<T extends { id: string; rev: number }>(
  projectId: string,
  entity: T,
  current: (view: Doc, id: string) => T | undefined,
) {
  const doc = useProjectDocument(projectId);
  const commands = useCommands(projectId);
  const [unchanged, setUnchanged] = useState(false);
  const held = useHeld(entity);
  // The entity as the server had it when it refused the form's save for a
  // change of what the form changes too, which saving again changes over;
  // or what the form showed as it was sent, with what that saved, where the
  // user went on changing it.
  const [theirs, setTheirs] = useState<T>();
  const against = theirs ?? held.shown;
  const [goneOn, setGoneOn] = useState<GoneOn<T>>();
  const since = goneOn?.against === against ? goneOn : undefined;
  // What the form refused a save for itself, as a change made elsewhere that
  // it did not show (unseen).
  const [met, setMet] = useState<Overlap["fields"]>([]);
  const overlaps =
    met.length > 0
      ? met
      : commands.error instanceof ConflictError
        ? commands.error.overlaps.flatMap((o) => o.fields)
        : [];
  return {
    commands,
    held,
    shown: held.shown,
    /** The entity that the form's changes are made against: as it showed it, or as the server had it once it refused them. */
    against,
    unchanged,
    overlaps,
    /**
     * Forgets what the form's last save said, as once the form refused a
     * save itself, but for a refusal for a change made elsewhere, whose
     * notice stays, with its button that shows the entity as it is now,
     * while the form still saves over that change.
     */
    refused: () => {
      if (!conflictOf(commands.error)) {
        commands.reset();
      }
      setUnchanged(false);
    },
    /**
     * Saves changes, the commands of what the user changed over against, of
     * which typed holds the entity's fields that the user changed, and no
     * others (changedOf), but for what saving says. A save refused for a
     * change made elsewhere of what the form changes too shows them over the
     * entity as it is now, field by field. No changes say that nothing
     * changed, and hold the entity as it is now while the focus is in the
     * form. What the user changes before the save ends stays in the form.
     */
    save: (
      changes: Command[],
      typed: Partial<T>,
      { parts = [], shows = {} }: Saving<T> = {},
    ) => {
      const nowOf = () => current(doc.store.getState().view, against.id);
      setUnchanged(changes.length === 0);
      setMet([]);
      if (changes.length === 0) {
        commands.reset();
        held.holdNow();
        setTheirs(undefined);
        return;
      }
      // A field that changed elsewhere while an earlier save was under way,
      // which the form has not said: it says so now, and shows the entity as
      // it is, with what the user changed, as once the server refused it.
      const before = nowOf();
      const unsaid = new Set(
        [...fieldsOf(typed, parts).keys()]
          .filter((field) => since?.unseen.has(field))
          .map((field) => field.split(".")[0] as keyof T & string),
      );
      if (unsaid.size > 0 && before !== undefined) {
        commands.reset();
        setMet(
          [...unsaid].map((field) => ({
            field,
            mine: typed[field],
            theirs: before[field],
          })),
        );
        setTheirs(before);
        held.hold(onto(before, typed, parts));
        return;
      }
      // Goes on with the form as it is, whose changes are made against now,
      // of the entity that the page has as left, which the user has been
      // told of told of, by its fields.
      const goOn = (now: T, left: T, told: Iterable<string>) => {
        const unseen = new Set([
          ...(since?.unseen ?? []),
          ...differing(since?.seen ?? against, left, parts),
        ]);
        for (const field of [...told, ...Object.keys(shows)]) {
          unseen.delete(field);
        }
        setGoneOn({ against: now, seen: left, unseen });
        setTheirs(now);
      };
      held.sent();
      commands.mutate(changes, {
        onSuccess: (answer) => {
          const now = nowOf();
          if (!held.changedSince() || now === undefined) {
            held.release();
            setTheirs(undefined);
            return;
          }
          // The revision that the save left, as the answer says, which the
          // page may not have yet, as while it waits for what other sessions
          // did before it, or may have passed; that of a save that the device
          // keeps, or that the server had applied before, is the page's.
          const rev =
            (answer.status === "applied"
              ? answer.revisions?.find((r) => r.id === against.id)?.rev
              : undefined) ?? now.rev;
          goOn(
            { ...onto(against, typed, parts), ...shows, rev },
            now.rev < rev ? onto(now, typed, parts) : now,
            fieldsOf(typed, parts).keys(),
          );
        },
        onError: (error) => {
          if (!conflictOf(error)) {
            return;
          }
          // The entity as the server has it now: as the refusal gave it,
          // where it named a field that the form changes too, or else as
          // the document took it from the refusal; none once it is gone.
          const state =
            error instanceof ConflictError
              ? error.overlaps.find((o) => o.id === against.id && !o.gone)
                  ?.state
              : undefined;
          const now = (state as unknown as T | undefined) ?? nowOf();
          if (now === undefined) {
            held.release();
            setTheirs(undefined);
            return;
          }
          // What the user typed since stays, and what the server's answer
          // says changed elsewhere they save over next (ConflictNotice).
          if (held.changedSince()) {
            const said =
              error instanceof ConflictError
                ? error.overlaps.flatMap((o) => o.fields.map((f) => f.field))
                : [];
            goOn(
              { ...against, rev: now.rev },
              now,
              [...fieldsOf(now, parts).keys()].filter((field) =>
                said.includes(field.split(".")[0] as string),
              ),
            );
            return;
          }
          setTheirs(now);
          held.hold(onto(now, typed, parts));
        },
      });
    },
    /** Shows the entity as it is now, without what the user changed. */
    useTheirs: () => {
      commands.reset();
      setMet([]);
      held.release();
      setTheirs(undefined);
    },
  };
}

/**
 * What a form of an entity says of its last save: that nothing changed,
 * that it saved, or that the device keeps it, as offline, until the server
 * has it (PRD FR-OFF-03).
 */
export function SaveStatus({
  form,
}: {
  form: {
    unchanged: boolean;
    commands: { isSuccess: boolean; data?: { status: string } };
  };
}) {
  const { t } = useTranslation();
  return (
    <Status
      message={
        form.unchanged
          ? t("board.unchanged")
          : !form.commands.isSuccess
            ? undefined
            : form.commands.data?.status === "queued"
              ? t("board.kept")
              : t("board.saved")
      }
    />
  );
}

/**
 * What a form of an entity says of a save refused for a change made
 * elsewhere of what it changes too: each such field, with the value of
 * each, which fieldName and shownValue name and show, and a button that
 * shows the entity as it is now.
 */
export function ConflictNotice({
  form,
  fieldName,
  shownValue,
}: {
  form: { overlaps: Overlap["fields"]; useTheirs: () => void };
  fieldName: (field: string) => string;
  /** Returns what the notice shows of a value, or undefined for one that does not read as a line of text, as a description. */
  shownValue: (field: string, value: unknown) => string | undefined;
}) {
  const { t } = useTranslation();
  if (form.overlaps.length === 0) {
    return null;
  }
  // An item's place in its folder (order), which a move to another folder
  // changes with the folder, is what the folder's line says, where the
  // folder changed elsewhere too.
  const listed = form.overlaps.some((o) => o.field === "folder_id")
    ? form.overlaps.filter((o) => o.field !== "order")
    : form.overlaps;
  return (
    <div className="space-y-2 rounded-md border border-danger px-4 py-3">
      <p>{t("conflict.intro")}</p>
      <ul className="list-disc ps-5">
        {listed.map((o) => {
          const theirs = shownValue(o.field, o.theirs);
          const mine = shownValue(o.field, o.mine);
          return (
            <li key={o.field} className="break-words">
              {theirs === undefined || mine === undefined
                ? t("conflict.field_changed", { field: fieldName(o.field) })
                : t("conflict.field", {
                    field: fieldName(o.field),
                    theirs,
                    mine,
                  })}
            </li>
          );
        })}
      </ul>
      <Button onClick={form.useTheirs}>{t("conflict.use_theirs")}</Button>
    </div>
  );
}
