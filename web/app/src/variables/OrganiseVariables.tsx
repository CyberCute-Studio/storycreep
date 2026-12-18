// The organisation of a project's variables (PRD FR-VAR-05, plan note N139):
// the variables that the list shows, as its filter and its sort leave them,
// each a row of its key, with a box to tick, its folder, and its description
// in a field of its own, so that the user edits the descriptions of many at
// once, and moves those that they ticked to a folder. Nothing is sent until
// they save: then every change is one batch, each command expecting the
// revision that its row showed as it was first changed, so that one undo
// takes it all back, as the history undoes a batch. A folder is a namespace
// of the list alone: a move changes no key and no ID, so nothing that names
// a variable changes with it (AC1). A row that is no longer listed, as once
// the filter changed, keeps its changes, which the save sends with the rest.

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
import { trimmedOf } from "../content/form";
import { ConflictError, type Overlap } from "../document/store";
import { FolderSelect, folderTop } from "../project/dialogs";
import { type Command, useCommands } from "../project/queries";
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
   * The variable as its row showed it as the user first changed it, or as
   * the server had it once it refused a save for a change made elsewhere of
   * what the row changes too, whose revision the save expects.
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
  /** What a row of a variable shows of it. */
  textOf: (variable: Variable) => RowText;
  /** The ID of the heading of the list, which names the rows' list. */
  labelledBy: string;
  onClose: () => void;
}

/** The folder of a variable that staged leaves it in, its ID or undefined for the top. */
function folderOf(staged: Staged): string | undefined {
  if (staged.folder === undefined) {
    return staged.base.folder_id;
  }
  return staged.folder === folderTop ? undefined : staged.folder;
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
 * the row showed, at the folder's end, each expecting the revision that the
 * row showed; and the variables changed that the project no longer has.
 */
function changesOf(
  staged: ReadonlyMap<string, Staged>,
  tree: Tree<Variable>,
): Changes {
  const out: Changes = { commands: [], of: [], variables: 0, gone: [] };
  const had = new Set<string>();
  for (const { id } of itemsInOrder(tree)) {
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
    const folder = folderOf(s);
    if (s.folder !== undefined && folder !== s.base.folder_id) {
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
  onClose,
}: OrganiseVariablesProps) {
  const { t } = useTranslation();
  const [staged, setStaged] = useState<ReadonlyMap<string, Staged>>(
    () => new Map(),
  );
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const [moving, setMoving] = useState<Opener>();
  const [conflict, setConflict] = useState<Conflict>();
  const commands = useCommands(projectId);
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
  // The variables as the document has them, which a row's first change
  // takes as what it is made against, read as the change is made.
  const current = useRef(variables);
  current.current = variables;

  // A description typed back as the row showed it is no change, so the
  // row shows the variable as the project has it again, as one unchanged
  // does, rather than hide a change that another session made of it
  // meanwhile; a move that the row holds stays.
  const describe = useCallback((id: string, description: string) => {
    setStaged((before) => {
      const was = before.get(id);
      const base = was?.base ?? current.current.get(id);
      if (base === undefined) {
        return before;
      }
      if (description !== base.description) {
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

  // The order of the rows as the focus came into them, which they keep
  // while it stays there, so that a row does not move under the user as
  // the counts that the list is sorted by change, or as another session
  // renames a variable, nor take the focus from the field that they type
  // in, as React moves a row's element to move the row; they take the
  // list's order again once the focus has left them.
  const [held, setHeld] = useState<readonly string[]>();
  const shownRows = useMemo(() => inOrderOf(rows, held), [rows, held]);
  const list = useRef<HTMLUListElement>(null);
  // A row that went with the focus in it, as one that another session
  // deleted, may have left the list no blur of it, so the order is let go
  // once the rows change with the focus elsewhere.
  // biome-ignore lint/correctness/useExhaustiveDependencies: rows is when the order is looked at again, as they change.
  useEffect(() => {
    if (
      held !== undefined &&
      !(list.current?.contains(document.activeElement) ?? false)
    ) {
      setHeld(undefined);
    }
  }, [held, rows]);

  const changes = useMemo(() => changesOf(staged, tree), [staged, tree]);
  const tickedShown = rows.filter((row) => ticked.has(row.id));
  const paths = useMemo(
    () =>
      new Map(folderChoices(tree).map((choice) => [choice.id, choice.path])),
    [tree],
  );
  const folderName = (id: string | undefined) =>
    id === undefined
      ? t("variables.organise_top")
      : (paths.get(id)?.join(" / ") ?? t("boards.folder_gone"));
  const tooMany = changes.commands.length > maxCommands;
  const pending = commands.isPending;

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
  // the row's folder.
  const rowErrors = new Map<string, RowErrors>();
  for (const [index, message] of Object.entries(refusal?.fields ?? {})) {
    const of = sent.of[Number(index)];
    if (of === undefined) {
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
    // The rows take no change while the save is under way (Row's pending),
    // so that what it saved is every change that they hold, and none of
    // them is made against what the save has changed since.
    commands.mutate(batch.commands, {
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
        // around it alone, is no change of the user's, which would write
        // over another session's once made against theirs, so it is
        // dropped too, and the row shows theirs, as a form leaves a field
        // that the user did not change (§7.10). The rows took no change
        // while the save was under way, so what they hold is what it sent.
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
            ...(description === undefined ||
            trimmedOf(description, s.base.description, true) ===
              s.base.description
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
        setConflict({ overlaps: error.overlaps.filter((o) => !o.gone), gone });
      },
    });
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
          disabled={tickedShown.length === 0 || pending}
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
        <ul
          ref={list}
          className="space-y-2"
          aria-labelledby={labelledBy}
          onFocus={() => setHeld((before) => before ?? rows.map((r) => r.id))}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setHeld(undefined);
            }
          }}
        >
          {shownRows.map(({ id, item }) => {
            const s = staged.get(id);
            const text = textOf(item);
            const moved =
              s?.folder === undefined || folderOf(s) === s.base.folder_id
                ? undefined
                : t("variables.organise_moves", {
                    to: folderName(folderOf(s)),
                    from: folderName(s.base.folder_id),
                  });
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
                moved={moved}
                descriptionError={rowErrors.get(id)?.description}
                folderError={rowErrors.get(id)?.folder}
                pending={pending}
                onDescribe={describe}
                onTick={tick}
                onRevert={revert}
              />
            );
          })}
        </ul>
      )}
      <div className="sticky bottom-0 space-y-2 border-t border-border bg-canvas py-3">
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
            unavailable={pending || changes.commands.length === 0 || tooMany}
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
          opener={moving}
          onClose={() => setMoving(undefined)}
          onMove={(folder) => {
            setStaged((before) => {
              const after = new Map(before);
              for (const row of tickedShown) {
                const was = after.get(row.id);
                const base = was?.base ?? current.current.get(row.id);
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
  /** Where the row moves the variable, if it does. */
  moved: string | undefined;
  /** The refusal of the row's description, of the last save. */
  descriptionError: string | undefined;
  /** The refusal of the row's move, of the last save. */
  folderError: string | undefined;
  /** Whether a save is under way, while which the row takes no change. */
  pending: boolean;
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
  moved,
  descriptionError,
  folderError,
  pending,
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
            {moved ??
              (folder === undefined
                ? t("variables.organise_at_top")
                : t("content.in_folder", { path: folder }))}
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
            disabled={pending}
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
        readOnly={pending}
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
