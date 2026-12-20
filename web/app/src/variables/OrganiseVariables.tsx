// The organisation of a project's variables (PRD FR-VAR-05, plan note N139):
// the variables that the list shows, as its filter and its sort leave them,
// each a row of its key, with a box to tick, its folder, and its description
// in a field of its own, so that the user edits the descriptions of many at
// once, and moves those that they ticked to a folder. Nothing is sent until
// they save: then every change is one batch, each command expecting the
// revision of the variable that its row's changes were made against
// (baseOf), so that one undo takes it all back, as the history undoes a
// batch. A folder is a namespace of the list alone: a move changes no key
// and no ID, so nothing that names a variable changes with it (AC1). A row
// that is no longer listed, as once the filter changed, keeps its changes,
// which the save sends with the rest.

import type { Variable } from "@storycreep/shared/api";
import { Dialog } from "radix-ui";
import {
  type FormEvent,
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { refusalOf } from "../auth/refusal";
import { keptOf, trimmedOf } from "../content/form";
import { ConflictError, type Overlap } from "../document/store";
import { FolderSelect, folderTop } from "../project/dialogs";
import { type Command, useEdit } from "../project/queries";
import {
  folderChoices,
  type ItemNode,
  itemsInOrder,
  type Tree,
} from "../project/tree";
import { Button, LastingButton } from "../ui/Button";
import {
  closesBy,
  DialogFrame,
  FormButtons,
  focusBackTo,
  type Opener,
} from "../ui/Dialog";
import { TextAreaField } from "../ui/Field";
import { Alert, Status } from "../ui/Page";

/** The most commands that a batch holds, as the server's command endpoint takes them (maxBatchCommands). */
export const maxCommands = 1_000;

/** What the user changed of a variable's row, and what they changed it against. */
interface Staged {
  /**
   * The variable that the row's changes are made against (baseOf): as its
   * row showed it as the user last changed it, or first, where another
   * session has since changed what the row changes too, or as the server
   * had it once it refused a save for such a change, whose revision the
   * save expects.
   */
  readonly base: Variable;
  /** The description as its field holds it, if the user changed it. */
  readonly description?: string;
  /** The folder that the row moves to, folderTop for the top, if the user moved it. */
  readonly folder?: string;
}

/** What a row of a variable shows, besides its fields. */
export interface RowText {
  /** Its type and scope. */
  readonly detail: string;
  /** How many sites read it and write it, where the list is sorted by them. */
  readonly usage?: string;
}

export interface OrganiseVariablesProps {
  projectId: string;
  /** The variables that the list shows, in its order, a row of each. */
  rows: readonly ItemNode<Variable>[];
  /** The project's variables, as its document has them now. */
  variables: ReadonlyMap<string, Variable>;
  /** The tree of the variables' folders. */
  tree: Tree<Variable>;
  /**
   * What a row of a variable shows of it, which the form asks of each row
   * again whenever it changes, so it changes only with what it shows.
   */
  textOf: (variable: Variable) => RowText;
  /** The ID of the heading of the list, which names the rows' list. */
  labelledBy: string;
  /**
   * Whether the user may change the project, which they may no longer once
   * another session archived it or lowered their role: the form then stays,
   * with what the user changed in it, and says that it cannot be saved.
   */
  editable: boolean;
  onClose: () => void;
}

/** The folder that a row moves its variable to, as Staged.folder names it: its ID, or undefined for the top. */
function folderTo(folder: string): string | undefined {
  return folder === folderTop ? undefined : folder;
}

/**
 * Returns what a change of a row is made against, of the variable as the
 * document has it now, now, and what the row held before the change, was:
 * now, for the row's first change; or, for a later one, what was is made
 * against, unless another session has changed the variable since in none
 * of what was changes, as by moving it while the row held its description,
 * which then is made against now too. So a field that the user changes now
 * is changed against what its row shows of it, rather than against what
 * the row showed as it was first changed, which would take a move back to
 * the folder that the variable was in then for no change, and a
 * description that another session changed for the user's own; and a field
 * changed elsewhere that the row changes too is refused as such once saved
 * (§7.10). The revision alone does not tell whether the variable changed, as
 * the page shows another of the same one once the server refused a batch of
 * its own that the row showed as it was first changed (plan note N142).
 */
function baseOf(
  was: Staged | undefined,
  now: Variable | undefined,
): Variable | undefined {
  if (was === undefined || now === undefined || now.rev < was.base.rev) {
    return was?.base ?? now;
  }
  const base = was.base;
  const elsewhere =
    (was.description !== undefined && now.description !== base.description) ||
    (was.folder !== undefined &&
      (now.folder_id !== base.folder_id || now.order !== base.order));
  return elsewhere ? base : now;
}

/** The variable of a command of a batch, and the field of its row that the command saves. */
interface CommandOf {
  id: string;
  /** The description, which a variable.describe saves, or the folder, which a variable.move does. */
  field: "description" | "folder";
}

/** The commands that save what the user changed, and the variable of each, in order. */
interface Changes {
  commands: Command[];
  /** The variable of each command, and the field of its row that it saves, by its index. */
  of: CommandOf[];
  /** How many variables the commands change. */
  variables: number;
  /**
   * The variables whose rows the user changed that the project no longer
   * has, as once another session deleted them, whose changes no command
   * saves: the ID and the key of each.
   */
  gone: { id: string; key: string }[];
}

/**
 * Returns the commands that save staged, what the user changed of the rows,
 * of the variables that the project still has, in the order of the tree, so
 * that variables moved into one folder go to its end in the order that they
 * had: a description that changed, without the white space around it that
 * the server keeps none of, and a move to another folder than the one that
 * the variable is in now, as its row shows it, at the folder's end, so that
 * a move back to the folder that it was in once another session moved it
 * out is a move still; each expecting the revision of what the row's
 * changes are made against (baseOf); and the variables changed that the
 * project no longer has.
 */
function changesOf(
  staged: ReadonlyMap<string, Staged>,
  tree: Tree<Variable>,
): Changes {
  const out: Changes = { commands: [], of: [], variables: 0, gone: [] };
  const had = new Set<string>();
  for (const { id, item } of itemsInOrder(tree)) {
    const s = staged.get(id);
    if (s === undefined) {
      continue;
    }
    had.add(id);
    const expected_rev = { [id]: s.base.rev };
    const before = out.commands.length;
    if (s.description !== undefined) {
      const description = trimmedOf(s.description, s.base.description, true);
      if (description !== s.base.description) {
        out.commands.push({
          type: "variable.describe",
          payload: { id, description },
          expected_rev,
        });
        out.of.push({ id, field: "description" });
      }
    }
    const folder = s.folder === undefined ? item.folder_id : folderTo(s.folder);
    if (folder !== item.folder_id) {
      out.commands.push({
        type: "variable.move",
        payload: { id, ...(folder === undefined ? {} : { folder_id: folder }) },
        expected_rev,
      });
      out.of.push({ id, field: "folder" });
    }
    if (out.commands.length > before) {
      out.variables++;
    }
  }
  for (const [id, s] of staged) {
    if (!had.has(id)) {
      out.gone.push({ id, key: s.base.key });
    }
  }
  return out;
}

/**
 * Returns rows in the order of held, the IDs of the rows in the order that
 * they were shown in, where it is given, and those that held lacks after
 * them, in their own order, as a variable that another session created
 * meanwhile; or rows as they are.
 */
function inOrderOf(
  rows: readonly ItemNode<Variable>[],
  held: readonly string[] | undefined,
): readonly ItemNode<Variable>[] {
  if (held === undefined) {
    return rows;
  }
  const left = new Map(rows.map((row) => [row.id, row]));
  const out: ItemNode<Variable>[] = [];
  for (const id of held) {
    const row = left.get(id);
    if (row !== undefined) {
      out.push(row);
      left.delete(id);
    }
  }
  for (const row of rows) {
    if (left.has(row.id)) {
      out.push(row);
    }
  }
  return out;
}

/** Returns the index of the command of a batch that location, a problem's of the server's, names, as body.commands[3].payload.description. */
function commandOf(location: string): string | undefined {
  return /^body\.commands\[(\d+)\]/.exec(location)?.[1];
}

/** The refusals of what the user changed of a row, of the last save, by the field that each is of. */
type RowErrors = { readonly [field in CommandOf["field"]]?: string };

/** A refusal of a save for changes made elsewhere of what it changes too, as the form shows it (ConflictError). */
interface Conflict {
  overlaps: Overlap[];
  /** The keys of the variables that had gone, whose changes were dropped. */
  gone: string[];
}

export function OrganiseVariables({
  projectId,
  rows,
  variables,
  tree,
  textOf,
  labelledBy,
  editable,
  onClose,
}: OrganiseVariablesProps) {
  const { t } = useTranslation();
  const [staged, setStaged] = useState<ReadonlyMap<string, Staged>>(
    () => new Map(),
  );
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  // The Move button that opened the dialog that chooses the folder, if it
  // is open.
  const [moving, setMoving] = useState<HTMLButtonElement>();
  const [conflict, setConflict] = useState<Conflict>();
  const commands = useEdit(projectId);
  // The variables of the commands that the last save sent, and the fields
  // of their rows that they saved, by their indexes, by which a refusal of
  // one of them is shown at its row's field, and how many variables it
  // changed.
  const [sent, setSent] = useState<{ of: CommandOf[]; variables: number }>({
    of: [],
    variables: 0,
  });
  // The Save button, which the focus goes to once the button that took
  // the changes made elsewhere has gone with their notice.
  const saveButton = useRef<HTMLButtonElement>(null);
  // The variables as the document has them, which a row's change is made
  // against (baseOf), read as the change is made.
  const current = useRef(variables);
  current.current = variables;

  // A description typed back as the project has it now, which the row shows
  // once it holds none, is no change, so the row shows the variable as the
  // project has it again, as one unchanged does; a move that the row holds
  // stays. One typed back as the row showed it first, which another session
  // has changed since, the row keeps, rather than give the field theirs
  // under the user's keys, as a form that the user is in keeps what they
  // typed: it is no change either, as against what the row's changes are
  // made against, which the save leaves out (changesOf), so that the row
  // shows theirs once it is saved or reverted. A field gives its line
  // breaks as line feeds, so one that the project holds with others, as one
  // that an import kept, typed back as it was is no change either (keptOf).
  const describe = useCallback((id: string, description: string) => {
    setStaged((before) => {
      const was = before.get(id);
      const now = current.current.get(id);
      const base = baseOf(was, now);
      if (base === undefined) {
        return before;
      }
      const shown = (now ?? base).description;
      if (keptOf(description, shown, true) !== shown) {
        return new Map(before).set(id, { ...was, base, description });
      }
      if (was === undefined) {
        return before;
      }
      const after = new Map(before);
      if (was.folder === undefined) {
        after.delete(id);
      } else {
        after.set(id, { base, folder: was.folder });
      }
      return after;
    });
  }, []);
  const tick = useCallback((id: string, on: boolean) => {
    setTicked((before) => {
      const after = new Set(before);
      if (on) {
        after.add(id);
      } else {
        after.delete(id);
      }
      return after;
    });
  }, []);
  const revert = useCallback((id: string) => {
    setStaged((before) => {
      const after = new Map(before);
      after.delete(id);
      return after;
    });
  }, []);

  // The order of the rows as the user came into them, by a press in them
  // or by the focus, which they keep until the user presses or focuses
  // something else of the page, so that a row does not move under the user
  // as the counts that the list is sorted by change, or as another session
  // renames a variable, nor take the focus from the field that they type
  // in, as React moves a row's element to move the row. A press counts as
  // the focus does, since Safari, and Firefox on macOS, give a box or a
  // button that is clicked no focus; and the rows keep their order while
  // the user is in another window, which gives the focus back to where it
  // was as they come back.
  const [held, setHeld] = useState<readonly string[]>();
  const shownRows = useMemo(() => inOrderOf(rows, held), [rows, held]);
  const list = useRef<HTMLUListElement>(null);
  // The rows as the list orders them, which the order held is of as it is
  // taken, while none is held.
  const rowsNow = useRef(rows);
  rowsNow.current = rows;
  useEffect(() => {
    const into = (event: Event) => {
      const inside =
        event.target instanceof Node &&
        (list.current?.contains(event.target) ?? false);
      setHeld((before) =>
        inside ? (before ?? rowsNow.current.map((row) => row.id)) : undefined,
      );
    };
    document.addEventListener("pointerdown", into, true);
    document.addEventListener("focusin", into, true);
    return () => {
      document.removeEventListener("pointerdown", into, true);
      document.removeEventListener("focusin", into, true);
    };
  }, []);

  const changes = useMemo(() => changesOf(staged, tree), [staged, tree]);
  const tickedShown = rows.filter((row) => ticked.has(row.id));
  // What each row shows besides its fields, and the path of each folder,
  // made once for the rows and the folders as they are, rather than at
  // each key that the user types in one of a thousand descriptions, which
  // renders that row alone (Row).
  const texts = useMemo(
    () => new Map(rows.map(({ id, item }) => [id, textOf(item)])),
    [rows, textOf],
  );
  const paths = useMemo(
    () =>
      new Map(
        folderChoices(tree).map((choice) => [
          choice.id,
          choice.path.join(" / "),
        ]),
      ),
    [tree],
  );
  const top = t("variables.organise_top");
  const folderGone = t("boards.folder_gone");
  const folderName = (id: string | undefined) =>
    id === undefined ? top : (paths.get(id) ?? folderGone);
  const tooMany = changes.commands.length > maxCommands;
  const pending = commands.isPending;
  // Whether the rows take no change: while a save is under way, and while
  // the user may not change the project, as the form then says.
  const locked = pending || !editable;

  // Whether the form lists what a refusal of the save for changes made
  // elsewhere names: the fields that changed elsewhere too, and the
  // variables that have gone. One that names neither, as once the
  // document's own tries of a save over changes of other fields ran out,
  // the form shows in the server's words, as a panel's form does.
  const conflictShown =
    conflict !== undefined &&
    (conflict.overlaps.length > 0 || conflict.gone.length > 0);
  // The save's refusal, of a command of the batch, which its row shows, or
  // of the batch, which the form does.
  const refusal = conflictShown
    ? undefined
    : refusalOf(commands.error, t, commandOf, {
        key_taken: t("variable.error.key_taken_scope"),
      });
  // Each refusal of a command is shown at the field of its row that the
  // command saves: a description's at the description, and a move's at
  // the row's folder; one of a change that the row no longer holds, as
  // once the user reverted it, is of nothing that the row shows, and is
  // shown nowhere.
  const rowErrors = new Map<string, RowErrors>();
  for (const [index, message] of Object.entries(refusal?.fields ?? {})) {
    const of = sent.of[Number(index)];
    if (of === undefined || staged.get(of.id)?.[of.field] === undefined) {
      continue;
    }
    const errors = rowErrors.get(of.id) ?? {};
    if (errors[of.field] === undefined) {
      rowErrors.set(of.id, { ...errors, [of.field]: message });
    }
  }
  // The refusals of rows that the list shows, which say why at the row,
  // and of those that it does not, as one that the filter hides since it
  // was changed, which the form says why of, with the variable's key.
  const listedIds = useMemo(() => new Set(rows.map((row) => row.id)), [rows]);
  const refusedListed = [...rowErrors.keys()].filter((id) =>
    listedIds.has(id),
  ).length;
  const refusedUnlisted = [...rowErrors].filter(([id]) => !listedIds.has(id));

  const save = () => {
    const batch = changes;
    if (batch.commands.length === 0 || tooMany) {
      return;
    }
    setConflict(undefined);
    setSent({ of: batch.of, variables: batch.variables });
    // The variables whose descriptions the batch sends.
    const described = new Set(
      batch.of.filter((of) => of.field === "description").map((of) => of.id),
    );
    // The rows take no change while the save is under way (Row's locked),
    // so that what it saved is every change that they hold, and none of
    // them is made against what the save has changed since.
    // What each row showed as it was changed, which its changes are of.
    const shown = [...staged].map(([id, { base }]) => ({
      id,
      description: base.description,
      folder_id: base.folder_id,
    }));
    commands.mutate(
      { changes: batch.commands, shown },
      {
        onSuccess: () => setStaged(new Map()),
        onError: (error) => {
          if (!(error instanceof ConflictError)) {
            return;
          }
          // Each variable that changed elsewhere is now made against what
          // the server has, as the refusal gives it whole, so that saving
          // again keeps what the user changed over it, rather than against
          // the document's view of it, which may not have it yet; one that
          // has gone is dropped. A description that the save did not send,
          // as one that differs from what the row showed by the white space
          // around it alone, or one typed back as the row showed it, is no
          // change of the user's, which would write over another session's
          // once made against theirs, so it is dropped too, and the row shows
          // theirs, as a form leaves a field that the user did not change
          // (§7.10). The rows took no change while the save was under way, so
          // what they hold is what it sent.
          const after = new Map(staged);
          const gone: string[] = [];
          for (const o of error.overlaps) {
            const s = after.get(o.id);
            if (s === undefined) {
              continue;
            }
            if (o.gone) {
              gone.push(s.base.key);
              after.delete(o.id);
              continue;
            }
            const { description, ...rest } = s;
            const kept: Staged = {
              ...rest,
              ...(description === undefined || !described.has(o.id)
                ? {}
                : { description }),
              base: o.state as unknown as Variable,
            };
            if (kept.description === undefined && kept.folder === undefined) {
              after.delete(o.id);
            } else {
              after.set(o.id, kept);
            }
          }
          setStaged(after);
          setConflict({
            overlaps: error.overlaps.filter((o) => !o.gone),
            gone,
          });
        },
      },
    );
  };

  // Drops what the user changed of each field that changed elsewhere, which
  // shows the server's, and all that they changed of a variable that
  // changed elsewhere in fields that the refusal does not name, as the
  // notice says of it; a row left with no change is a row unchanged. The
  // button goes with the notice, so the focus goes to Save, beside it,
  // rather than to the page's content (WCAG 2.4.3).
  const takeTheirs = () => {
    const overlaps = conflict?.overlaps ?? [];
    setStaged((before) => {
      const after = new Map(before);
      for (const o of overlaps) {
        const s = after.get(o.id);
        if (s === undefined) {
          continue;
        }
        const fields = new Set(o.fields.map((f) => f.field));
        const all = fields.size === 0;
        const { description, folder, ...rest } = s;
        const kept: Staged = {
          ...rest,
          ...(all || fields.has("description") || description === undefined
            ? {}
            : { description }),
          ...(all ||
          fields.has("folder_id") ||
          fields.has("order") ||
          folder === undefined
            ? {}
            : { folder }),
        };
        if (kept.description === undefined && kept.folder === undefined) {
          after.delete(o.id);
        } else {
          after.set(o.id, kept);
        }
      }
      return after;
    });
    setConflict(undefined);
    commands.reset();
    saveButton.current?.focus();
  };

  const keyOf = (id: string) =>
    variables.get(id)?.key ?? staged.get(id)?.base.key ?? id;
  // A place in a folder is a key of the order, which reads as nothing, as
  // the variable's panel says (VariablePanel).
  const shownValue = (field: string, value: unknown) =>
    field === "order"
      ? undefined
      : field === "folder_id"
        ? folderName(typeof value === "string" ? value : undefined)
        : typeof value === "string"
          ? value
          : undefined;
  const outcome = commands.isSuccess
    ? commands.data?.status === "queued"
      ? t("variables.organise_kept", { count: sent.variables })
      : t("variables.organise_saved", { count: sent.variables })
    : undefined;

  return (
    <section className="space-y-4" aria-labelledby={labelledBy}>
      <p className="text-fg-muted">{t("variables.organise_intro")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={rows.length === 0}
          onClick={() =>
            setTicked((before) => {
              const after = new Set(before);
              for (const row of rows) {
                after.add(row.id);
              }
              return after;
            })
          }
        >
          {t("variables.organise_tick_all")}
        </Button>
        {/* Its press leaves it with nothing to do, and it keeps the focus
            that the press gave it (LastingButton), as Save does. */}
        <LastingButton
          unavailable={tickedShown.length === 0}
          onClick={() => setTicked(new Set())}
        >
          {t("variables.organise_tick_none")}
        </LastingButton>
        <Button
          aria-haspopup="dialog"
          disabled={tickedShown.length === 0 || locked}
          onClick={(event) => setMoving(event.currentTarget)}
        >
          {t("variables.organise_move")}
        </Button>
        <p role="status" className="text-fg-muted">
          {t("variables.organise_ticked", { count: tickedShown.length })}
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-fg-muted">{t("variables.organise_empty")}</p>
      ) : (
        <ul ref={list} className="space-y-2" aria-labelledby={labelledBy}>
          {shownRows.map(({ id, item }) => {
            const s = staged.get(id);
            const text = texts.get(id) ?? textOf(item);
            // Where the save moves the variable from the folder that it
            // is in now, as changesOf does.
            const to =
              s?.folder === undefined ? item.folder_id : folderTo(s.folder);
            return (
              <Row
                key={id}
                variable={item}
                staged={s}
                ticked={ticked.has(id)}
                detail={text.detail}
                usage={text.usage}
                folder={
                  item.folder_id === undefined
                    ? undefined
                    : folderName(item.folder_id)
                }
                movesTo={to === item.folder_id ? undefined : folderName(to)}
                descriptionError={rowErrors.get(id)?.description}
                folderError={rowErrors.get(id)?.folder}
                locked={locked}
                onDescribe={describe}
                onTick={tick}
                onRevert={revert}
              />
            );
          })}
        </ul>
      )}
      <div className="sticky bottom-0 space-y-2 border-t border-border bg-canvas py-3">
        {/* A form that can no longer be saved stays, with what the user
            changed in it, and says why, rather than lose it unseen, as a
            node's text does on a board that can no longer be changed. */}
        <Alert
          message={editable ? undefined : t("variables.organise_read_only")}
        />
        {conflictShown && (
          <div className="space-y-2 rounded-md border border-danger px-4 py-3">
            {conflict.overlaps.length > 0 && (
              <>
                <p>{t("variables.organise_conflict")}</p>
                <ul className="list-disc ps-5">
                  {conflict.overlaps.flatMap((o) =>
                    o.fields.length === 0
                      ? [
                          <li key={o.id} className="break-words">
                            {t("variables.organise_conflict_variable", {
                              key: keyOf(o.id),
                            })}
                          </li>,
                        ]
                      : o.fields
                          // A place in a folder is what the folder's line
                          // says, where the folder changed too.
                          .filter(
                            (f) =>
                              f.field !== "order" ||
                              !o.fields.some((g) => g.field === "folder_id"),
                          )
                          .map((f) => {
                            const theirs = shownValue(f.field, f.theirs);
                            const mine = shownValue(f.field, f.mine);
                            const field =
                              f.field === "description"
                                ? t("variable.description")
                                : f.field === "order"
                                  ? t("content.place")
                                  : t("content.folder");
                            return (
                              <li
                                key={`${o.id} ${f.field}`}
                                className="break-words"
                              >
                                {theirs === undefined || mine === undefined
                                  ? t("variables.organise_conflict_changed", {
                                      key: keyOf(o.id),
                                      field,
                                    })
                                  : t("variables.organise_conflict_field", {
                                      key: keyOf(o.id),
                                      field,
                                      theirs,
                                      mine,
                                    })}
                              </li>
                            );
                          }),
                  )}
                </ul>
                <Button onClick={takeTheirs}>{t("conflict.use_theirs")}</Button>
              </>
            )}
            {conflict.gone.map((key) => (
              <p key={key} className="break-words">
                {t("variables.organise_conflict_gone", { key })}
              </p>
            ))}
          </div>
        )}
        <Alert message={refusal?.message} />
        <div role="alert">
          {(refusedListed > 0 || refusedUnlisted.length > 0) && (
            <div className="space-y-1 rounded-md border border-danger px-4 py-3 text-danger">
              {refusedListed > 0 && (
                <p>
                  {t("variables.organise_refused_listed", {
                    count: refusedListed,
                  })}
                </p>
              )}
              {refusedUnlisted.flatMap(([id, errors]) =>
                Object.entries(errors).map(([field, message]) => (
                  <p key={`${id} ${field}`} className="break-words">
                    {t("variables.organise_refused_unlisted", {
                      key: keyOf(id),
                      message,
                    })}
                  </p>
                )),
              )}
            </div>
          )}
        </div>
        <Alert
          message={
            tooMany
              ? t("variables.organise_too_many", {
                  count: changes.commands.length,
                  max: maxCommands,
                })
              : undefined
          }
        />
        <Status message={pending ? undefined : outcome} />
        {/* The rows whose variables have gone since they were changed,
            whose changes the save leaves out; one restored comes back
            with its changes. */}
        <div role="status">
          {changes.gone.map(({ id, key }) => (
            <p key={id} className="break-words">
              {t("variables.organise_gone", { key })}
            </p>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {/* Its press leaves it with nothing to do while the save is under
              way, and once it saved, and it keeps the focus that the press
              gave it (LastingButton). */}
          <LastingButton
            ref={saveButton}
            variant="primary"
            unavailable={locked || changes.commands.length === 0 || tooMany}
            onClick={save}
          >
            {t("variables.organise_save", { count: changes.variables })}
          </LastingButton>
          <Button disabled={pending} onClick={onClose}>
            {changes.commands.length === 0
              ? t("variables.organise_close")
              : t("variables.organise_discard")}
          </Button>
        </div>
      </div>
      {moving !== undefined && (
        <MoveDialog
          tree={tree}
          count={tickedShown.length}
          // The focus goes back to the Move button, or to the page's
          // content where the button can no longer take it, as once
          // the variables ticked were deleted elsewhere, or the project
          // archived, while the dialog was open.
          opener={() => (moving.disabled ? null : moving)}
          onClose={() => setMoving(undefined)}
          onMove={(folder) => {
            // The rows take no change once the user may no longer change
            // the project, as another session archived it while the dialog
            // was open, as the form then says.
            if (locked) {
              setMoving(undefined);
              return;
            }
            setStaged((before) => {
              const after = new Map(before);
              for (const row of tickedShown) {
                const was = after.get(row.id);
                const base = baseOf(was, current.current.get(row.id));
                if (base !== undefined) {
                  after.set(row.id, { ...was, base, folder });
                }
              }
              return after;
            });
            setMoving(undefined);
          }}
        />
      )}
    </section>
  );
}

/** What a row of a variable shows, and what it does. */
interface RowProps {
  variable: Variable;
  staged: Staged | undefined;
  ticked: boolean;
  detail: string;
  usage: string | undefined;
  /** The path of the variable's folder, as the project has it now, or undefined for the top. */
  folder: string | undefined;
  /** The name of the folder that the row moves the variable to, the top's too, if it moves it. */
  movesTo: string | undefined;
  /** The refusal of the row's description, of the last save. */
  descriptionError: string | undefined;
  /** The refusal of the row's move, of the last save. */
  folderError: string | undefined;
  /** Whether the row takes no change, as while a save is under way. */
  locked: boolean;
  onDescribe: (id: string, description: string) => void;
  onTick: (id: string, on: boolean) => void;
  onRevert: (id: string) => void;
}

/**
 * A row of a variable, which renders again only once what it shows has
 * changed, so that typing in one of a thousand descriptions renders that
 * row alone.
 */
const Row = memo(function Row({
  variable,
  staged,
  ticked,
  detail,
  usage,
  folder,
  movesTo,
  descriptionError,
  folderError,
  locked,
  onDescribe,
  onTick,
  onRevert,
}: RowProps) {
  const { t } = useTranslation();
  const id = useId();
  const folderErrorId = `${id}-folder-error`;
  const description = useRef<HTMLTextAreaElement>(null);
  const { key } = variable;
  const changed = staged !== undefined;
  return (
    <li
      className={`space-y-2 rounded-md border-s-4 px-3 py-2 ${changed ? "border-accent bg-surface" : "border-border"}`}
    >
      <div className="flex items-start gap-3">
        <input
          id={id}
          type="checkbox"
          className="mt-3 size-5 shrink-0 accent-accent"
          checked={ticked}
          aria-describedby={
            folderError === undefined ? undefined : folderErrorId
          }
          onChange={(event) => onTick(variable.id, event.currentTarget.checked)}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <label
            htmlFor={id}
            className="flex min-h-11 items-center font-mono break-all"
          >
            {key}
          </label>
          <span className="text-sm break-words text-fg-muted">{detail}</span>
          {usage !== undefined && (
            <span className="text-sm text-fg-muted">{usage}</span>
          )}
          <span className="text-sm break-words text-fg-muted">
            {movesTo !== undefined
              ? t("variables.organise_moves", {
                  to: movesTo,
                  from: folder ?? t("variables.organise_top"),
                })
              : folder === undefined
                ? t("variables.organise_at_top")
                : t("content.in_folder", { path: folder })}
          </span>
          {/* A refused move is said at the row's folder, which the box
              that ticks the row for a move is described by. */}
          {folderError !== undefined && (
            <span
              id={folderErrorId}
              className="text-sm break-words text-danger"
            >
              {folderError}
            </span>
          )}
        </div>
        {changed && (
          <Button
            aria-label={t("variables.organise_revert_label", { key })}
            disabled={locked}
            onClick={() => {
              // The button goes with the change that it reverts, so the
              // focus goes to the row's description, the control after
              // it, rather than to the page's content (WCAG 2.4.3).
              description.current?.focus();
              onRevert(variable.id);
            }}
          >
            {t("variables.organise_revert")}
          </Button>
        )}
      </div>
      <TextAreaField
        ref={description}
        label={t("variable.description")}
        aria-label={t("variables.organise_description", { key })}
        rows={2}
        value={staged?.description ?? variable.description}
        readOnly={locked}
        error={descriptionError}
        onChange={(event) => onDescribe(variable.id, event.currentTarget.value)}
      />
    </li>
  );
});

/** The dialog that chooses the folder that the ticked variables move to, which the save moves them to. */
function MoveDialog({
  tree,
  count,
  opener,
  onClose,
  onMove,
}: {
  tree: Tree<Variable>;
  count: number;
  opener: Opener;
  onClose: () => void;
  onMove: (folder: string) => void;
}) {
  const { t } = useTranslation();
  const [folder, setFolder] = useState(folderTop);
  // A folder that has gone from the tree since it was chosen moves them to
  // the top, as the choice then shows.
  const chosen = folderChoices(tree).some((c) => c.id === folder)
    ? folder
    : folderTop;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onMove(chosen);
  };
  return (
    <Dialog.Root open onOpenChange={closesBy(onClose, false)}>
      <DialogFrame
        title={t("variables.organise_move_title", { count })}
        description={t("variables.organise_move_description")}
        onCloseAutoFocus={focusBackTo(opener)}
      >
        <form className="space-y-4" onSubmit={submit} noValidate>
          <FolderSelect
            tree={tree}
            label={t("boards.move_to")}
            value={chosen}
            onChange={setFolder}
          />
          <FormButtons
            cancel={t("boards.cancel")}
            pending={false}
            submit={t("variables.organise_move_submit")}
          />
        </form>
      </DialogFrame>
    </Dialog.Root>
  );
}
