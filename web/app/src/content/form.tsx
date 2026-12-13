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
// changes that field says first, as the server's refusal would. A form that
// the user is not in shows the entity as the page has it, whatever changed
// it: each names the entity's fields that it shows, so that it is shown anew
// once one of them changes, though the revision did not, as by a drag of the
// node that waits for its answer, rather than show, and save, what was before
// it. A form whose entity no batch of commands changes, as a project's
// details, does the same, with a mutation of its own (useFormOf).

import type { UseMutationResult } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Doc } from "../document/doc";
import { useProjectDocument } from "../document/react";
import { equal } from "../document/reconcile";
import { ConflictError, type Overlap } from "../document/store";
import { conflictOf, useCommands } from "../project/queries";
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

/**
 * Returns what a form saves of text, what a field of it holds: was, the value
 * that the form's changes are made against, where text is what the field
 * shows of it, or else text, so that a save of another field leaves was as it
 * is, though the field does not show it so. A field of one line shows was
 * without its line breaks, as of a name that an import kept with one, and one
 * of several lines, as lines says, with each as a line feed.
 */
export function keptOf(text: string, was: string, lines = false): string {
  return text === was.replace(/\r\n?|\n/g, lines ? "\n" : "") ? was : text;
}

/**
 * Returns what keptOf does, of a name or a text that the server keeps without
 * the white space around it: text without that, where the user changed it, so
 * that what the server kept of it is not taken for a change made elsewhere.
 */
export function trimmedOf(text: string, was: string, lines = false): string {
  const kept = keptOf(text, was, lines);
  return kept === was ? was : kept.trim();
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

/** Returns the name of the field of an entity that field (fieldsOf) is, or is a value of. */
function nameOf(field: string): string {
  return field.split(".")[0] as string;
}

/** Reports whether a and b, values of a field, are the same to the user: an expression by its source, as what the server compiled of it changes with the names that it reads. */
function same(a: unknown, b: unknown): boolean {
  const written = (value: unknown) =>
    typeof value === "object" && value !== null && "source" in value
      ? value.source
      : value;
  return equal(written(a), written(b));
}

/** Returns the fields (fieldsOf) that a and b, states of an entity, differ in. */
function differing(
  a: object,
  b: object,
  parts: readonly string[],
): Set<string> {
  const [of, to] = [fieldsOf(a, parts), fieldsOf(b, parts)];
  return new Set(
    [...of.keys(), ...to.keys()].filter(
      (field) => !same(of.get(field), to.get(field)),
    ),
  );
}

/**
 * Returns against, what the changes of a form are made against, with the
 * values of now, the entity as the server has it, of fields, those of a save
 * that it refused, so that what the form shows of each is a change of what
 * the server has, though it is what the form showed at first, and none where
 * the server has it already; of a field of shows, each number that the user
 * changed alone, as the form shows the other as it was.
 */
function refusedOf<T extends object>(
  against: T,
  now: T,
  fields: Iterable<string>,
  shows: Partial<T>,
): T {
  const state = { ...against } as Record<string, unknown>;
  const [was, is, shown] = [against, now, shows] as Record<string, unknown>[];
  const of = (value: unknown) => (value ?? {}) as Record<string, unknown>;
  for (const field of fields) {
    const name = nameOf(field);
    if (name !== field) {
      const key = field.slice(name.length + 1);
      state[name] = { ...of(state[name]), [key]: of(is[name])[key] };
    } else if (
      name in shown &&
      [was, is, shown].every((s) => s[name] !== undefined)
    ) {
      state[name] = Object.fromEntries(
        Object.entries(of(shown[name])).map(([key, value]) => {
          const before = of(was[name])[key];
          return [key, equal(value, before) ? before : of(is[name])[key]];
        }),
      );
    } else {
      state[name] = is[name];
    }
  }
  return state as T;
}

/**
 * Returns typed, what a form saves over against, with the numbers of now, the
 * entity as it is, that the user did not change of each field of shows, as of
 * a node's place, of which they changed one, so that the form that shows
 * typed over now shows the other as it is now, rather than as it was sent,
 * which saving again would write over a change of it made elsewhere.
 */
function numbersOf<T extends object>(
  typed: Partial<T>,
  against: T,
  now: T,
  shows: Partial<T>,
): Partial<T> {
  const kept = { ...typed } as Record<string, unknown>;
  const [was, is, shown] = [against, now, shows] as Record<string, unknown>[];
  for (const name of Object.keys(shown)) {
    if ([kept, was, is, shown].some((s) => s[name] === undefined)) {
      continue;
    }
    const [before, here] = [was[name], is[name]] as Record<string, unknown>[];
    kept[name] = Object.fromEntries(
      Object.entries(shown[name] as object).map(([key, value]) => [
        key,
        equal(value, before[key]) ? here[key] : value,
      ]),
    );
  }
  return kept as Partial<T>;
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
 * shows its fields, and which current reads of a version of the document,
 * or undefined once it has none to show, as once it is gone.
 */
export function useEntityForm<T extends { id: string; rev: number }>(
  projectId: string,
  entity: T,
  fields: readonly (keyof T & string)[],
  current: (view: Doc, id: string) => T | undefined,
) {
  const doc = useProjectDocument(projectId);
  return useFormOf(entity, fields, useCommands(projectId), (id) =>
    current(doc.store.getState().view, id),
  );
}

/** What the mutation that saves a form answers with (useFormOf). */
export interface Saved {
  /** "applied", once the server has the save, or else that the device keeps it, or that the server had it before. */
  status: string;
  /** The revisions that an applied save left. */
  revisions?: { id: string; rev: number }[] | null;
}

/**
 * Returns the form of entity, which shows its fields, whose changes
 * commands saves, and which nowOf reads as the page has it now, or
 * undefined once it is gone.
 */
export function useFormOf<
  T extends { id: string; rev: number },
  Change,
  Answer extends Saved,
>(
  entity: T,
  fields: readonly (keyof T & string)[],
  commands: UseMutationResult<Answer, Error, Change[]>,
  nowOf: (id: string) => T | undefined,
) {
  const [unchanged, setUnchanged] = useState(false);
  const held = useHeld(entity, (a, b) =>
    fields.every((field) => same(a[field], b[field])),
  );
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
    /** What the changes of the user's are made against, for what the form says of the entity, or makes a field anew of, as shown stays as it was once a save ended under what they changed since. */
    standing: since?.against ?? held.shown,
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
     * Saves changes, what the user changed over against, as commands, of
     * which typed holds the entity's fields that the user changed, and no
     * others (changedOf), but for what saving says. A save refused for a
     * change made elsewhere of what the form changes too shows them over the
     * entity as it is now, field by field. No changes say that nothing
     * changed, and hold the entity as it is now while the focus is in the
     * form. What the user changes before the save ends stays in the form.
     */
    save: (
      changes: Change[],
      typed: Partial<T>,
      { parts = [], shows = {} }: Saving<T> = {},
    ) => {
      setUnchanged(changes.length === 0);
      setMet([]);
      if (changes.length === 0) {
        commands.reset();
        held.holdNow({ ...against, rev: held.shown.rev });
        setTheirs(undefined);
        return;
      }
      // A field that changed elsewhere while an earlier save was under way,
      // which the form has not said: it says so now, and shows the entity as
      // it is, with what the user changed, as once the server refused it.
      // So it names each field that changed since the page last had what the
      // form is made against, which it then passes over; but none that the
      // user gave the value that it has.
      const before = nowOf(against.id);
      const mine = fieldsOf(typed, parts);
      const its = fieldsOf(before ?? {}, parts);
      const changed = [...mine.keys()].filter(
        (field) => !same(mine.get(field), its.get(field)),
      );
      if (
        before !== undefined &&
        since !== undefined &&
        changed.some((field) => since.unseen.has(field))
      ) {
        const later = differing(since.seen, before, parts);
        const unsaid = new Set(
          changed
            .filter((field) => since.unseen.has(field) || later.has(field))
            .map((field) => nameOf(field) as keyof T & string),
        );
        commands.reset();
        setMet(
          [...unsaid].map((field) => ({
            field,
            mine: typed[field],
            theirs: before[field],
          })),
        );
        setTheirs(before);
        held.hold(
          onto(before, numbersOf(typed, against, before, shows), parts),
        );
        return;
      }
      // Goes on with the form as it is, whose changes are made against now,
      // of the entity that the page has as left, which the user has been
      // told of told of, by its fields. One of shows, which the form writes
      // over the entity as it was as it was sent, as after a drag of the
      // user's own, changed where it did since.
      const goOn = (now: T, left: T, told: Iterable<string>) => {
        const unseen = differing(since?.seen ?? against, left, parts);
        const sinceSent = differing(before ?? left, left, parts);
        for (const field of Object.keys(shows)) {
          if (!sinceSent.has(field)) {
            unseen.delete(field);
          }
        }
        for (const field of since?.unseen ?? []) {
          unseen.add(field);
        }
        for (const field of told) {
          unseen.delete(field);
        }
        setGoneOn({ against: now, seen: left, unseen });
        setTheirs(now);
      };
      held.sent();
      commands.mutate(changes, {
        onSuccess: (answer) => {
          const now = nowOf(against.id);
          if (!held.changedSince() || now === undefined) {
            held.release(
              {
                ...onto(against, typed, parts),
                ...shows,
                rev: held.shown.rev,
              },
              now,
            );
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
          // The user knows of what they saved, but not of a change of it made
          // elsewhere since, which the page may have before the answer.
          const left = now.rev < rev ? onto(now, typed, parts) : now;
          const leftOf = fieldsOf(left, parts);
          goOn(
            { ...onto(against, typed, parts), ...shows, rev },
            left,
            [...mine].flatMap(([field, value]) =>
              same(value, leftOf.get(field)) ? [field] : [],
            ),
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
          const now = (state as unknown as T | undefined) ?? nowOf(against.id);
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
            const nowHas = fieldsOf(now, parts);
            goOn(
              {
                ...refusedOf(against, now, mine.keys(), shows),
                rev: now.rev,
              },
              now,
              // Those that the refusal named, and those that the server has as
              // the user saved them, as another session gave them the value.
              [...mine].flatMap(([field, value]) =>
                said.includes(nameOf(field)) || same(value, nowHas.get(field))
                  ? [field]
                  : [],
              ),
            );
            return;
          }
          setTheirs(now);
          held.hold(onto(now, numbersOf(typed, against, now, shows), parts));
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
