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
// part of it: once the save ends, the form goes on holding that, unsaved,
// over what it saved, or over the entity as it is now where another session
// changed it too, and saving again sends that alone.

import { useEffect, useRef, useState } from "react";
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

/** Returns the state of entity but for what each change of it changes, its revision and when it changed. */
function stateOf(entity: object): Record<string, unknown> {
  const {
    rev: _,
    updated_at: __,
    ...state
  } = entity as Record<string, unknown>;
  return state;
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
  // change of what the form changes too, which saving again changes over.
  const [theirs, setTheirs] = useState<T>();
  const against = theirs ?? held.shown;
  // The entity as it is now, which the form is to be shown anew over, with
  // what the user has changed in it, once it has been read (save), as a
  // save ended that another session's change met, under what the user
  // changed since.
  const [over, setOver] = useState<T>();
  const reading = useRef<T>(undefined);
  // The form is read by its own submission, which reads each of its fields,
  // and compares them with what the save left, once the page has rendered
  // that, and Save waits no longer. One that refuses itself, as for a number
  // that is none yet, is left as it is, whose next save the server refuses
  // for the change, which then shows it.
  useEffect(() => {
    if (over === undefined || commands.isPending) {
      return;
    }
    setOver(undefined);
    reading.current = over;
    held.form.current?.requestSubmit();
    reading.current = undefined;
  }, [over, commands.isPending, held.form]);
  const overlaps =
    commands.error instanceof ConflictError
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
      if (reading.current !== undefined) {
        return;
      }
      if (!conflictOf(commands.error)) {
        commands.reset();
      }
      setUnchanged(false);
    },
    /**
     * Saves changes, the commands of what the user changed over against, of
     * which typed holds the entity's fields that the user changed, and no
     * others (changedOf). A save refused for a change made elsewhere of
     * what the form changes too shows them over the entity as it is now,
     * field by field, or as onto says, as of a field of several values, as
     * a component's, of which the user changed some. No changes say that
     * nothing changed, and hold the entity as it is now while the focus is
     * in the form. What the user changes before the save ends stays in the
     * form, unsaved.
     */
    save: (
      changes: Command[],
      typed: Partial<T>,
      onto: (now: T, typed: Partial<T>) => T = (now, typed) => ({
        ...now,
        ...typed,
      }),
    ) => {
      if (reading.current !== undefined) {
        if (changes.length === 0) {
          held.release();
          setTheirs(undefined);
        } else {
          setTheirs(reading.current);
          held.hold(onto(reading.current, typed));
        }
        return;
      }
      setUnchanged(changes.length === 0);
      if (changes.length === 0) {
        commands.reset();
        held.holdNow();
        setTheirs(undefined);
        return;
      }
      const nowOf = () => current(doc.store.getState().view, against.id);
      // Whether the form shows the entity as the page has it, but for what
      // the user changed, rather than as it held it before a change made
      // elsewhere, or on the canvas.
      const was = nowOf();
      const shownNow =
        was !== undefined && equal(stateOf(was), stateOf(against));
      held.sent();
      commands.mutate(changes, {
        onSuccess: (answer) => {
          setTheirs(undefined);
          const now = nowOf();
          if (!held.changedSince() || now === undefined) {
            held.release();
            return;
          }
          // The revision that the save left, as the answer says, which the
          // page may not have yet, as while it waits for what other sessions
          // did before the save, or may have passed; that of a save that the
          // device keeps is the page's.
          const rev =
            (answer.status === "queued"
              ? undefined
              : answer.revisions?.find((r) => r.id === against.id)?.rev) ??
            now.rev;
          // What the form showed as it was sent, with what that saved, under
          // what the user changed since: as the server has it, unless
          // another change met the save, which the form then shows too.
          const saved = onto(against, typed);
          if (shownNow && equal(stateOf(onto(now, typed)), stateOf(saved))) {
            held.keep({ ...saved, rev });
          } else {
            held.keep(saved);
            setOver(now.rev < rev ? { ...onto(now, typed), rev } : now);
          }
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
          if (held.changedSince()) {
            setOver(now);
            return;
          }
          setTheirs(now);
          held.hold(onto(now, typed));
        },
      });
    },
    /** Shows the entity as it is now, without what the user changed. */
    useTheirs: () => {
      commands.reset();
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
