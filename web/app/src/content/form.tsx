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
// it. It says with the batch what its changes are made against, as it shows
// that, so that another session's change that it did not show, as it showed
// a batch of the page's own that the server then refused, refuses the save
// (useEdit; plan note N142). A form whose entity no batch of commands
// changes, as a project's details, does the same, with a mutation of its
// own (useFormOf).
// A form of the canvas's inspector keeps what the user typed in it and has
// not saved as it goes, however it goes, and starts from it as it is shown
// again (useKeepTyped; plan note N141): what it showed, what its changes are
// made against, and what its fields hold, so that it is as it would be had it
// been shown all along; and a save that is under way as it goes ends as it
// would have, so that what a refusal of it leaves unsaved is kept too.

import type { UseMutationResult } from "@tanstack/react-query";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Doc } from "../document/doc";
import {
  type DraftStore,
  dropDrafts,
  keepDraft,
  replaceDraft,
  type TypedText,
} from "../document/drafts";
import { useDocuments, useProjectDocument } from "../document/react";
import { equal } from "../document/reconcile";
import {
  ConflictError,
  type Overlap,
  type SendResult,
} from "../document/store";
import {
  type Command,
  conflictOf,
  type Edit,
  useEdit,
} from "../project/queries";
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

/** Returns the control of form of name, which it has, though it is disabled, as FormData leaves those out. */
function controlOf(form: HTMLFormElement, name: string): Element | null {
  const control = form.elements.namedItem(name);
  return control instanceof Element ? control : null;
}

/** Returns what the control of form of name holds, or "" where the form has none, as of another type of node. */
export function valueIn(form: HTMLFormElement, name: string): string {
  const control = controlOf(form, name);
  return control instanceof HTMLInputElement ||
    control instanceof HTMLSelectElement ||
    control instanceof HTMLTextAreaElement
    ? control.value
    : "";
}

/** Reports whether the box of form of name is ticked. */
export function tickedIn(form: HTMLFormElement, name: string): boolean {
  const control = controlOf(form, name);
  return control instanceof HTMLInputElement && control.checked;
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
  /**
   * What a refusal of the save told of the fields that it named whose other
   * number the form shows still as it was, as of a place, which the next save
   * is made over, rather than refused for the same again.
   */
  told?: Partial<T>;
}

/** What the mutation of a save ended with: what it answered, or what it failed with. */
type Outcome<Answer> =
  | { answer: Answer; error?: undefined }
  | { answer?: undefined; error: unknown };

/** What a save that ended leaves of its form. */
type After<T> =
  /**
   * The form shows written, what it saved, and lets go of it, where now is
   * the entity as the page has it; of one that is gone, goneOn is what the
   * user went on changing, if they did, which a form that went goes on from
   * once the entity is back.
   */
  | { is: "saved"; written: T; now: T | undefined; goneOn?: GoneOn<T> }
  /** The user went on changing the form, which goes on as it is. */
  | { is: "gone on"; goneOn: GoneOn<T> }
  /** The entity is gone. */
  | { is: "gone" }
  /** A change made elsewhere refused it: the form shows shown, what the user changed over now, the entity as it is. */
  | { is: "refused"; now: T; shown: T };

/** A save of a form, sent. */
interface Sending<T> {
  /** What the form shows once it is applied, which what the user changed since is made against. */
  written: T;
  /** What it ended with, once it has. */
  ended?: Outcome<Saved>;
  /** Returns what outcome leaves of the form, if anything, whose user changed something since it was sent where changedSince says so. */
  after: (
    outcome: Outcome<Saved>,
    changedSince: boolean,
  ) => After<T> | undefined;
  /** Called as it ends with the form that sent it gone: what the form left takes the outcome, or the form shown again since. */
  left?: (outcome: Outcome<Saved>) => void;
}

/** Where a form keeps what it holds, unsaved, as it goes (useKeepTyped). */
export interface KeptAt {
  drafts: DraftStore;
  /** The form's key among the page's: what the form is of its entity, and the entity's ID. */
  key: string;
  projectId: string;
  boardId: string;
  /** The ID of what the canvas selects to show the form. */
  item: string;
  /** Tells the page's document of entity, as the form shown again has it, which one that was made anew since does not know (ProjectDocument.recall). */
  recall: (entity: { id: string; rev: number }) => void;
}

/** What a form held as it went, which the form shown again starts from. */
interface Left<T, V> {
  shown: T;
  theirs: T | undefined;
  goneOn: GoneOn<T> | undefined;
  met: Overlap["fields"];
  /** What the form's last save failed with, if it did, which the form shown again says too. */
  error: unknown;
  /** What the form's fields held, or undefined where they are to show shown. */
  values: V | undefined;
  /** The save that was under way, until it ends. */
  sending: Sending<T> | undefined;
  changedSince: boolean;
}

/** What a form tells of itself as it goes (useKeepTyped). */
export interface Leaving<T, V> {
  /** What its fields hold, which the form shown again starts from (kept). */
  values: V;
  /** Reports whether Save would send, or refuse, anything of them, as a change of against. */
  unsaved: (against: T) => boolean;
  /** What names the form's entity. */
  name: string;
  /** Returns the texts that the user typed, as changes of against, each with its field's label. */
  texts: (against: T) => readonly TypedText[];
}

/** Returns the fields that error, what a save failed with, names as changed elsewhere, with both values. */
function overlapsOf(error: unknown): Overlap["fields"] {
  return error instanceof ConflictError
    ? error.overlaps.flatMap((o) => o.fields)
    : [];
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

/**
 * Reports whether typed, what a form saves of a field of two numbers, as a
 * place, whose others are is's, changes a number that changed elsewhere,
 * from was to is, the entity's as it is, which differ; of a size that one of
 * them has not, it always does.
 */
function numberMet(typed: unknown, was: unknown, is: unknown): boolean {
  const numbers = [typed, was, is] as (Record<string, unknown> | undefined)[];
  const [mine, before, now] = numbers;
  return (
    mine === undefined ||
    before === undefined ||
    now === undefined ||
    Object.keys(mine).some(
      (key) => !equal(mine[key], now[key]) && !equal(before[key], now[key]),
    )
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
 * shows its fields, and which current reads of a version of the document,
 * or undefined once it has none to show, as once it is gone. A form of the
 * canvas's inspector says at where it is shown: what it is of its entity, as
 * a node has several, the board, and the item that the canvas selects to
 * show it, by which it keeps what it holds, unsaved, as it goes (useKeepTyped).
 */
export function useEntityForm<
  T extends { id: string; rev: number },
  V = undefined,
>(
  projectId: string,
  entity: T,
  fields: readonly (keyof T & string)[],
  current: (view: Doc, id: string) => T | undefined,
  at?: { form: string; boardId: string; item: string },
) {
  const doc = useProjectDocument(projectId);
  const { drafts } = useDocuments();
  return useFormOf<T, Command, SendResult, V>(
    entity,
    fields,
    useEdit(projectId),
    (id) => current(doc.store.getState().view, id),
    at && {
      drafts,
      key: `${at.form}:${entity.id}`,
      projectId,
      boardId: at.boardId,
      item: at.item,
      recall: (entity) => doc.recall(entity),
    },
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
 * undefined once it is gone; and which keeps what it holds, unsaved, as it
 * goes, where keeping says, and starts from it, as useKeepTyped says.
 */
export function useFormOf<
  T extends { id: string; rev: number },
  Change,
  Answer extends Saved,
  V = undefined,
>(
  entity: T,
  fields: readonly (keyof T & string)[],
  commands: UseMutationResult<Answer, Error, Edit<Change>>,
  nowOf: (id: string) => T | undefined,
  keeping?: KeptAt,
) {
  const [unchanged, setUnchanged] = useState(false);
  // What the form held as it went last, which it starts from.
  const [taken] = useState(
    () =>
      keeping?.drafts.getState().kept.get(keeping.key)?.held as
        | Left<T, V>
        | undefined,
  );
  const held = useHeld(
    entity,
    (a, b) => fields.every((field) => same(a[field], b[field])),
    taken && { value: taken.shown, changedSince: taken.changedSince },
  );
  const [firstKey] = useState(held.key);
  // The save under way, or the last, and whether the form waits for one that
  // it sent before it went, which commands, of the form shown again, does not
  // know of.
  const sending = useRef<Sending<T> | undefined>(taken?.sending);
  const [awaiting, setAwaiting] = useState(taken?.sending !== undefined);
  // What such a save ended with, or what the form's last save before it went
  // failed with, until the next.
  const [ended, setEnded] = useState<Outcome<Saved> | undefined>(
    taken?.error == null ? undefined : { error: taken.error },
  );
  const error = commands.error ?? ended?.error;
  // The account that the form is shown to, whose drafts are none of the
  // next one's, though the form goes only once the page is of that one.
  const [account] = useState(() => keeping?.drafts.getState().accounts);
  // The entity as the server had it when it refused the form's save for a
  // change of what the form changes too, which saving again changes over;
  // or what the form showed as it was sent, with what that saved, where the
  // user went on changing it.
  const [theirs, setTheirs] = useState<T | undefined>(taken?.theirs);
  const against = theirs ?? held.shown;
  const [goneOn, setGoneOn] = useState<GoneOn<T> | undefined>(taken?.goneOn);
  const since = goneOn?.against === against ? goneOn : undefined;
  // The entity as the page has it as the form is shown again (now), and as
  // the page had it when it last had what the form's changes are made against
  // (seen). What differs changed while the form was gone, which the form says
  // itself before it saves over it, as the server refuses no save for what
  // the page's own batches changed, as the script view's of a node's title
  // (the document's ownMoves). It holds while the changes are made against
  // what they are then, or what a refusal of the save that the form waits for
  // leaves (come). There is none where the page has yet to read what the
  // server made of the form's own save, as of scripts.
  const [back, setBack] = useState(
    taken && entity.rev >= against.rev
      ? { against, seen: since?.seen ?? against, now: entity }
      : undefined,
  );
  // What the form refused a save for itself, as a change made elsewhere that
  // it did not show (unseen, back).
  const [met, setMet] = useState<Overlap["fields"]>(taken?.met ?? []);
  const reset = () => {
    commands.reset();
    setEnded(undefined);
  };
  // Shows what a save that ended leaves of the form.
  const show = (after: After<T> | undefined) => {
    switch (after?.is) {
      case "saved":
        held.release(after.written, after.now);
        setTheirs(undefined);
        break;
      case "gone on":
        setGoneOn(after.goneOn);
        setTheirs(after.goneOn.against);
        break;
      case "gone":
        held.release();
        setTheirs(undefined);
        break;
      case "refused":
        setTheirs(after.now);
        held.hold(after.shown);
        break;
    }
  };
  return {
    commands,
    /** What the form's last save failed with, if it did, which it may have sent before it went and was shown again. */
    error,
    /** What the form's last save was answered with, if it was. */
    answer: commands.data ?? ended?.answer,
    held,
    shown: held.shown,
    /** Whether a save of the form is under way, which it may have sent before it went and was shown again. */
    pending: commands.isPending || awaiting,
    /** What the form's fields held as it went last, which they start from, until the form is shown anew, as once it is saved. */
    kept: held.key === firstKey ? taken?.values : undefined,
    /** Takes what the form held as it went last out of what the page keeps, as it is shown again (useKeepTyped). */
    come: () => {
      if (keeping === undefined) {
        return;
      }
      dropDrafts(keeping.drafts, [keeping.key]);
      if (taken !== undefined) {
        keeping.recall(against);
      }
      const under = sending.current;
      if (under === undefined) {
        return;
      }
      const take = (outcome: Outcome<Saved>) => {
        const after = under.after(outcome, held.changedSince());
        setAwaiting(false);
        setEnded(outcome);
        // A save that applied says what changed meanwhile itself (unseen).
        const left =
          after?.is === "refused"
            ? after.now
            : after?.is === "gone on"
              ? after.goneOn.against
              : undefined;
        setBack(
          (before) =>
            before &&
            (outcome.answer === undefined
              ? { ...before, against: left ?? before.against }
              : undefined),
        );
        show(after);
      };
      if (under.ended === undefined) {
        under.left = take;
      } else {
        take(under.ended);
      }
    },
    /** Keeps what the form holds, as leaving tells, as it goes, where it holds anything unsaved, or a save of it is under way, which may be refused (useKeepTyped). */
    go: ({ values, unsaved, name, texts }: Leaving<T, V>) => {
      // One that ended, which the form has yet to show, is under way to it,
      // as where the user left as the answer came.
      const under =
        sending.current?.ended === undefined || commands.isPending || awaiting
          ? sending.current
          : undefined;
      if (
        keeping === undefined ||
        keeping.drafts.getState().accounts !== account ||
        (under === undefined && !unsaved(against))
      ) {
        return;
      }
      const { drafts, key, projectId, boardId, item } = keeping;
      // A field changed since the save was sent, and changed back, is none.
      const changedSince =
        held.changedSince() && (under === undefined || unsaved(under.written));
      const left: Left<T, V> = {
        shown: held.shown,
        theirs,
        goneOn,
        met,
        error,
        values,
        sending: under,
        changedSince,
      };
      keepDraft(drafts, key, {
        projectId,
        boardId,
        item,
        entity: entity.id,
        name,
        texts: texts(against),
        saving: under !== undefined,
        held: left,
      });
      if (under === undefined) {
        return;
      }
      under.left = (outcome) => {
        const draft = drafts.getState().kept.get(key);
        if (draft?.held !== left) {
          return;
        }
        const after = under.after(outcome, changedSince);
        const ended: Left<T, V> = {
          ...left,
          sending: undefined,
          error: outcome.error,
        };
        // What the form holds is compared with what the save left: of one
        // that applied, what it saved, though the entity has gone since.
        const goneOn =
          after?.is === "saved" || after?.is === "gone on"
            ? after.goneOn
            : undefined;
        let over = against;
        if (goneOn !== undefined) {
          over = goneOn.against;
          ended.goneOn = goneOn;
          ended.theirs = over;
        } else if (after?.is === "refused") {
          ended.theirs = after.now;
          ended.shown = after.shown;
          ended.goneOn = undefined;
          ended.values = undefined;
        }
        // What the user typed after the save stays, though the entity has
        // gone since, which leaves a form that is shown nothing to go on
        // with; and what they took back while it was under way goes with a
        // save that was refused, which leaves nothing to save.
        const nothing =
          after?.is === "saved"
            ? goneOn === undefined
            : after?.is !== "refused" && !unsaved(over);
        if (nothing) {
          dropDrafts(drafts, [key]);
          return;
        }
        replaceDraft(drafts, key, {
          ...draft,
          texts: texts(over),
          saving: false,
          held: ended,
        });
      };
      if (under.ended !== undefined) {
        under.left(under.ended);
      }
    },
    /** The entity that the form's changes are made against: as it showed it, or as the server had it once it refused them. */
    against,
    /** What the changes of the user's are made against, for what the form says of the entity, or makes a field anew of, as shown stays as it was once a save ended under what they changed since. */
    standing: since?.against ?? held.shown,
    unchanged,
    overlaps: met.length > 0 ? met : overlapsOf(error),
    /** Whether what overlaps names may be the user's own change elsewhere in the page, as the form found it itself once it had gone. */
    byAnyone: met.length > 0 && taken !== undefined,
    /**
     * Forgets what the form's last save said, as once the form refused a
     * save itself, but for a refusal for a change made elsewhere, whose
     * notice stays, with its button that shows the entity as it is now,
     * while the form still saves over that change.
     */
    refused: () => {
      if (!conflictOf(error)) {
        reset();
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
      setEnded(undefined);
      if (changes.length === 0) {
        commands.reset();
        held.holdNow({ ...against, rev: held.shown.rev });
        setTheirs(undefined);
        return;
      }
      // A field that changed elsewhere while an earlier save was under way,
      // or while the form was gone, but for a place or a size, whose other
      // number a drag changed, which the form has not said: it says so now,
      // and shows the entity as it is, with what the user changed, as once
      // the server refused it. So it names each field that changed since the
      // page last had what the form is made against, which it then passes
      // over; but none that the user gave the value that it has, nor, of a
      // form that was gone, one that has its value again, or a place of which
      // a drag changed the other number alone.
      const before = nowOf(against.id);
      const mine = fieldsOf(typed, parts);
      const its = fieldsOf(before ?? {}, parts);
      const changed = [...mine.keys()].filter(
        (field) => !same(mine.get(field), its.get(field)),
      );
      const seen = since?.seen ?? against;
      const later = differing(seen, before ?? seen, parts);
      const unseen = changed.some((field) => since?.unseen.has(field));
      const away =
        back?.against === against
          ? differing(back.seen, back.now, parts)
          : new Set<string>();
      const gone = changed.some(
        (field) => away.has(field) && later.has(field) && !(field in shows),
      );
      if (before !== undefined && (unseen || gone)) {
        const unsaid = new Set(
          changed
            .filter(
              (field) =>
                since?.unseen.has(field) ||
                (later.has(field) &&
                  (unseen ||
                    !(field in shows) ||
                    numberMet(
                      mine.get(field),
                      fieldsOf(seen, parts).get(field),
                      its.get(field),
                    ))),
            )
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
      // What is left of a form that goes on as it is, whose changes are made
      // against now, of the entity that the page has as left, which the user
      // has been told of told of, by its fields. One of shows, which the form
      // writes over the entity as it was as it was sent, as after a drag of
      // the user's own, changed where it did since.
      const goOn = (now: T, left: T, told: Iterable<string>): GoneOn<T> => {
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
        return { against: now, seen: left, unseen };
      };
      const written: T = {
        ...onto(against, typed, parts),
        ...shows,
        rev: held.shown.rev,
      };
      const afterAnswer = (answer: Saved, changedSince: boolean): After<T> => {
        const now = nowOf(against.id);
        if (!changedSince) {
          return { is: "saved", written, now };
        }
        // One that has gone since is as the page had it as it was sent, with
        // what that saved.
        const had = now ?? before ?? against;
        // The revision that the save left, as the answer says, which the
        // page may not have yet, as while it waits for what other sessions
        // did before it, or may have passed; that of a save that the device
        // keeps, or that the server had applied before, is the page's.
        const rev =
          (answer.status === "applied"
            ? answer.revisions?.find((r) => r.id === against.id)?.rev
            : undefined) ?? had.rev;
        // The user knows of what they saved, but not of a change of it made
        // elsewhere since, which the page may have before the answer.
        const left =
          now === undefined || now.rev < rev ? onto(had, typed, parts) : now;
        const leftOf = fieldsOf(left, parts);
        const goneOn = goOn(
          { ...written, rev },
          left,
          [...mine].flatMap(([field, value]) =>
            same(value, leftOf.get(field)) ? [field] : [],
          ),
        );
        return now === undefined
          ? { is: "saved", written, now, goneOn }
          : { is: "gone on", goneOn };
      };
      const afterError = (
        error: unknown,
        changedSince: boolean,
      ): After<T> | undefined => {
        if (!conflictOf(error)) {
          return undefined;
        }
        // The entity as the server has it now: as the refusal gave it,
        // where it named a field that the form changes too, or else as
        // the document took it from the refusal; none once it is gone.
        const state =
          error instanceof ConflictError
            ? error.overlaps.find((o) => o.id === against.id && !o.gone)?.state
            : undefined;
        const now = (state as unknown as T | undefined) ?? nowOf(against.id);
        if (now === undefined) {
          return { is: "gone" };
        }
        // What the user changed, with what else the refusal names of the
        // form's fields, as the default that a change of a variable's type
        // sends as the form showed it: the notice says that saving again
        // keeps it, so it is the user's too.
        const sent: Partial<T> = {
          ...Object.fromEntries(
            overlapsOf(error)
              .filter((o) => (fields as readonly string[]).includes(o.field))
              .map((o) => [o.field, o.mine]),
          ),
          ...typed,
        };
        const its = fieldsOf(sent, parts);
        // What the user typed since stays, and what the server's answer
        // says changed elsewhere they save over next (ConflictNotice).
        if (changedSince) {
          const said =
            error instanceof ConflictError
              ? error.overlaps.flatMap((o) => o.fields.map((f) => f.field))
              : [];
          const nowHas = fieldsOf(now, parts);
          const goneOn = goOn(
            {
              ...refusedOf(against, now, its.keys(), shows),
              rev: now.rev,
            },
            now,
            // Those that the refusal named, and those that the server has as
            // the user saved them, as another session gave them the value.
            [...its].flatMap(([field, value]) =>
              said.includes(nameOf(field)) || same(value, nowHas.get(field))
                ? [field]
                : [],
            ),
          );
          const told = Object.fromEntries(
            said
              .filter((field) => field in shows)
              .map((field) => [field, now[field as keyof T]]),
          ) as Partial<T>;
          return { is: "gone on", goneOn: { ...goneOn, told } };
        }
        return {
          is: "refused",
          now,
          shown: onto(now, numbersOf(sent, against, now, shows), parts),
        };
      };
      // The form's own end of it, while it is shown, which the mutation tells
      // it of, and else what left says, of a form that went meanwhile.
      const sent: Sending<T> = {
        written,
        after: ({ answer, error }, changedSince) =>
          answer === undefined
            ? afterError(error, changedSince)
            : afterAnswer(answer, changedSince),
      };
      const end = (outcome: Outcome<Saved>) => {
        sent.ended = outcome;
        sent.left?.(outcome);
      };
      sending.current = sent;
      held.sent();
      // What the changes are made against, as the form shows it, which may be
      // a batch of the page's own that the server has refused since.
      const shown = {
        ...Object.fromEntries(fields.map((f) => [f, against[f]])),
        ...since?.told,
      };
      commands
        .mutateAsync(
          { changes, shown: [{ ...shown, id: against.id }] },
          {
            onSuccess: (answer) =>
              show(sent.after({ answer }, held.changedSince())),
            onError: (error) =>
              show(sent.after({ error }, held.changedSince())),
          },
        )
        .then(
          (answer) => end({ answer }),
          (error: unknown) => end({ error }),
        );
    },
    /** Shows the entity as it is now, without what the user changed. */
    useTheirs: () => {
      reset();
      setMet([]);
      held.release();
      setTheirs(undefined);
    },
  };
}

/** Returns the texts that the user typed of changed, what a form's fields hold that its entity has not, each with its label of labels, of the fields that a text is typed in. */
export function typedTexts<V extends object>(
  changed: V,
  labels: { [K in keyof V]?: string },
): TypedText[] {
  return (Object.keys(labels) as (keyof V)[]).flatMap((field) => {
    const text = changed[field];
    return typeof text === "string"
      ? [{ label: labels[field] as string, text }]
      : [];
  });
}

/**
 * Has form keep what it holds as it goes, as read, called then, tells of its
 * fields, where Save would send or refuse any of it, until it is shown again,
 * when it starts from that (useFormOf's kept), or the user discards it
 * (canvas/Unsaved.tsx). The form goes with its component, as once something
 * else is selected, whose fields read still finds, as they go after it.
 */
export function useKeepTyped<T, V>(
  form: { come: () => void; go: (leaving: Leaving<T, V>) => void },
  read: () => Leaving<T, V>,
): void {
  const latest = useRef({ form, read });
  useLayoutEffect(() => {
    latest.current = { form, read };
  });
  useLayoutEffect(() => {
    latest.current.form.come();
    return () => latest.current.form.go(latest.current.read());
  }, []);
}

/**
 * What a form of an entity says of its last save: that nothing changed,
 * that it saved, or that the device keeps it, as offline, until the server
 * has it (PRD FR-OFF-03).
 */
export function SaveStatus({
  form,
}: {
  form: { unchanged: boolean; answer?: Saved };
}) {
  const { t } = useTranslation();
  return (
    <Status
      message={
        form.unchanged
          ? t("board.unchanged")
          : form.answer === undefined
            ? undefined
            : form.answer.status === "queued"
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
  form: {
    overlaps: Overlap["fields"];
    /** Whether the change may be the user's own (useFormOf), which the notice says no one's. */
    byAnyone?: boolean;
    useTheirs: () => void;
  };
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
      <p>{form.byAnyone ? t("conflict.since") : t("conflict.intro")}</p>
      <ul className="list-disc ps-5">
        {listed.map((o) => {
          const theirs = shownValue(o.field, o.theirs);
          const mine = shownValue(o.field, o.mine);
          return (
            <li key={o.field} className="break-words">
              {theirs === undefined || mine === undefined
                ? form.byAnyone
                  ? t("conflict.changed", { field: fieldName(o.field) })
                  : t("conflict.field_changed", { field: fieldName(o.field) })
                : t("conflict.field", {
                    field: fieldName(o.field),
                    theirs,
                    mine,
                  })}
            </li>
          );
        })}
      </ul>
      <Button onClick={form.useTheirs}>
        {form.byAnyone ? t("conflict.use_current") : t("conflict.use_theirs")}
      </Button>
    </div>
  );
}
