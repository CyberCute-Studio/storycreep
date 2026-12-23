// The dialog that declares a host function of the project, or changes the
// declaration of one (PRD FR-EXPR-05, plan note N149): its name, by which
// expressions call it and the game registers it, its parameters, in order,
// the type of what it gives, whether it has an effect in the game, which
// conditions may then not call it for, and what it does. A change sends the
// function whole, so that it is made over what the project has of it as it is
// saved, field by field, and one that another member changed of what the user
// changed too is shown with both values, and saved over only once the user
// saves again (PRD §7.10 item 1, changes.ts).

import type {
  HostFunction,
  HostFunctionParameter,
} from "@storycreep/shared/api";
import { useMutation } from "@tanstack/react-query";
import { Dialog } from "radix-ui";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { refusalOf } from "../auth/refusal";
import { ConflictNotice } from "../content/form";
import { typeName } from "../content/ValueField";
import type { Project } from "../document/doc";
import { useProjectDocument } from "../document/react";
import { equal } from "../document/reconcile";
import { answered } from "../document/store";
import { conflictOf } from "../project/queries";
import { Button } from "../ui/Button";
import {
  closesBy,
  DialogFrame,
  FormButtons,
  focusBackTo,
  type Opener,
} from "../ui/Dialog";
import {
  CheckboxField,
  SelectField,
  TextAreaField,
  TextField,
  useFocusRefusal,
} from "../ui/Field";
import { Alert } from "../ui/Page";
import {
  functionOf,
  goneElsewhere,
  type Merged,
  mergeFunction,
} from "./changes";

/** The types of a host function's parameters, and of what it gives. */
const functionTypes: readonly HostFunction["returns"][] = [
  "bool",
  "int",
  "float",
  "string",
];

/** The most parameters that a function takes, as many as the server declares. */
export const maxParameters = 8;

/** How often a save is made anew over a change that another member made of the function while it was under way. */
const saveTries = 3;

/** A parameter as the form shows it, with what tells it from the others, whichever place it has. */
interface Row extends HostFunctionParameter {
  readonly row: number;
}

/** What the form shows of the function, but for its parameters (Row). */
type Shown = Omit<HostFunction, "parameters" | "description"> & {
  description: string;
};

/** Returns what the form shows of f, or of a new function. */
function shownOf(f: HostFunction | undefined): Shown {
  return {
    name: f?.name ?? "",
    returns: f?.returns ?? "bool",
    pure: f?.pure ?? true,
    description: f?.description ?? "",
  };
}

/** The function that a change is made to, as the user was told of it, and the revision of the project that had it so, which the change expects. */
interface Base {
  function: HostFunction;
  rev: number;
}

/** What came of a save: whether the device keeps it, as the server is yet to answer it, or, of one that another member's change kept back, what the dialog shows of both. */
type Saved = { queued: boolean } | { kept: Merged & { now: Base } };

/** Returns parameters as the notice of a conflict shows them, each with its type, in which alone two lists may differ. */
function parametersText(parameters: readonly HostFunctionParameter[]): string {
  return `(${parameters.map((p) => `${p.name}: ${p.type}`).join(", ")})`;
}

/** Returns the field of the form that location, of a command of a function's, names: a parameter's as parameters[0].name. */
function functionField(location: string): string | undefined {
  const field = location.replace(
    /^body\.commands\[\d+\]\.payload\.function\./,
    "",
  );
  return /^(name|returns|description|parameters\[\d+\]\.(name|type))$/.test(
    field,
  )
    ? field
    : undefined;
}

export function FunctionDialog({
  project,
  changed,
  opener,
  onClose,
  onSaved,
}: {
  /** The project as the page shows it now. */
  project: Pick<Project, "id" | "rev" | "functions">;
  /** The function whose declaration the dialog changes, as the page shows it, or undefined for a new one. */
  changed: HostFunction | undefined;
  opener: Opener;
  onClose: () => void;
  /** Called once the function has been saved, with its name, or, with queued, once the device keeps it, which the server is yet to save. */
  onSaved: (name: string, queued: boolean) => void;
}) {
  const { t } = useTranslation();
  const form = useRef<HTMLFormElement>(null);
  const doc = useProjectDocument(project.id);
  // The function as it was once the dialog opened, by whose name the change
  // finds it.
  const [was] = useState(changed);
  // What the next save is made to: the function as the dialog opened with
  // it, or, once a save told the user what another member changed of it, as
  // it was then, over which that save is made if the user saves again.
  const [base, setBase] = useState<Base | undefined>(
    was && { function: was, rev: project.rev },
  );
  // What the user saved of base without an answer, as it was on the form,
  // each of which may have applied all the same.
  const [tried, setTried] = useState<readonly HostFunction[]>([]);
  const names = [
    ...(base === undefined ? [] : [base.function.name]),
    ...tried.map((f) => f.name),
  ];
  // What both changed, which the last save was kept back for.
  const [overlaps, setOverlaps] = useState<Merged["overlaps"]>([]);
  const [shown, setShown] = useState(() => shownOf(was));
  const show = (to: Partial<Shown>) => setShown((all) => ({ ...all, ...to }));
  const [rows, setRows] = useState<readonly Row[]>(() =>
    (was?.parameters ?? []).map((p, row) => ({ ...p, row })),
  );
  const nextRow = useRef(rows.length);
  // The parameter that the user has just added, whose name has the focus
  // once it is shown, or null once they have removed one, whose button went
  // with it, when the button that adds one has it.
  const [moved, setMoved] = useState<number | null>();
  const add = useRef<HTMLButtonElement>(null);
  // The items of the parameters, by their rows.
  const items = useRef(new Map<number, HTMLElement>());
  useEffect(() => {
    if (moved === undefined) {
      return;
    }
    if (moved === null) {
      add.current?.focus();
    } else {
      items.current.get(moved)?.querySelector("input")?.focus();
    }
    setMoved(undefined);
  }, [moved]);
  // Shows f, as what a save that another member's change kept back would
  // write, or as the project has it now.
  const showAll = (f: HostFunction) => {
    setShown(shownOf(f));
    setRows(f.parameters.map((p) => ({ ...p, row: nextRow.current++ })));
  };
  /**
   * Saves declared, or, where another member changed a field that the user
   * changed too, saves nothing, and returns the change made over what the
   * project has, and that. One that the server refuses for a change made
   * while it was under way is made over that in turn. A function that nobody
   * changed is saved as the dialog opened with it, expecting the project as
   * it was then, so that a save sent again, as once no answer came to it, is
   * the same batch (ProjectDocument.send); one that the user left as it was
   * is not sent, as the command, which gives every field, would take back a
   * change of it that the page has yet to hear of; and one that the project
   * has no more is refused by the server (goneElsewhere).
   */
  const save = async (declared: HostFunction): Promise<Saved> => {
    if (base === undefined) {
      const { status } = await doc.send([
        { type: "project.add_function", payload: { function: declared } },
      ]);
      return { queued: status === "queued" };
    }
    const shownNow = () => doc.store.getState().view.project;
    if (
      tried.length === 0 &&
      equal(declared, base.function) &&
      functionOf(shownNow(), ...names) !== undefined
    ) {
      return { queued: false };
    }
    let from = base;
    let mine = declared;
    for (let tries = 1; ; tries++) {
      const project = shownNow();
      const held = functionOf(project, ...names);
      if (
        project !== undefined &&
        held !== undefined &&
        !equal(held, from.function)
      ) {
        const now = { function: held, rev: project.rev };
        const merged = mergeFunction(base.function, declared, held, tried);
        if (merged.overlaps.length > 0) {
          return { kept: { ...merged, now } };
        }
        if (equal(merged.function, held)) {
          return { queued: false };
        }
        from = now;
        mine = merged.function;
      }
      try {
        const { status } = await doc.send([
          {
            type: "project.change_function",
            payload: { name: from.function.name, function: mine },
            expected_rev: { [doc.projectId]: from.rev },
          },
        ]);
        return { queued: status === "queued" };
      } catch (error) {
        if (!answered(error)) {
          setTried((all) => [...all, declared]);
        }
        if (tries === saveTries || !conflictOf(error)) {
          throw error;
        }
        // Compared with the function as the refusal told of it, the next try
        // expects the project of that.
        const { rev } = shownNow() ?? from;
        from = { ...from, rev };
      }
    }
  };
  const saving = useMutation({ mutationFn: save });
  const refusal = refusalOf(saving.error, t, functionField, {
    key_taken: t("functions.error.name_taken"),
  });
  useFocusRefusal(form, saving.error);
  const errors = refusal?.fields ?? {};
  const parametersId = useId();
  // Each refusal names a parameter by its place, which adding or removing
  // one changes, so that it goes with either.
  const change = (next: readonly Row[]) => {
    saving.reset();
    setRows(next);
  };
  const edit = (row: number, to: Partial<HostFunctionParameter>) =>
    setRows((all) => all.map((p) => (p.row === row ? { ...p, ...to } : p)));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const description = shown.description.trim();
    const declared: HostFunction = {
      name: shown.name.trim(),
      parameters: rows.map(({ name, type }) => ({ name: name.trim(), type })),
      returns: shown.returns,
      pure: shown.pure,
      ...(description === "" ? {} : { description }),
    };
    setOverlaps([]);
    saving.mutate(declared, {
      onSuccess: (saved) => {
        if ("kept" in saved) {
          const { kept } = saved;
          setBase(kept.now);
          setTried([]);
          setOverlaps(kept.overlaps);
          showAll(kept.function);
          return;
        }
        onSaved(declared.name, saved.queued);
        onClose();
      },
    });
  };
  return (
    <Dialog.Root open onOpenChange={closesBy(onClose, saving.isPending)}>
      <DialogFrame
        title={
          was === undefined
            ? t("functions.create_title")
            : t("functions.change_title", { name: was.name })
        }
        description={
          was === undefined
            ? undefined
            : t("functions.change_intro", { name: was.name })
        }
        onCloseAutoFocus={focusBackTo(opener)}
      >
        <form ref={form} className="space-y-4" onSubmit={submit} noValidate>
          <Alert
            message={
              was !== undefined &&
              goneElsewhere(project, saving.error, ...names)
                ? t("functions.error.gone", { name: was.name })
                : refusal?.message
            }
          />
          <TextField
            label={t("functions.name")}
            hint={
              was === undefined
                ? t("functions.name_hint")
                : t("functions.name_change_hint")
            }
            value={shown.name}
            onChange={(event) => show({ name: event.currentTarget.value })}
            autoComplete="off"
            spellCheck={false}
            required
            maxLength={64}
            error={errors.name}
          />
          <fieldset aria-describedby={parametersId} className="space-y-3">
            <legend className="font-medium">{t("functions.parameters")}</legend>
            <p id={parametersId} className="text-sm text-fg-muted">
              {t("functions.parameters_hint", { max: maxParameters })}
            </p>
            {rows.length > 0 && (
              <ol className="space-y-3">
                {rows.map((p, i) => (
                  <li
                    key={p.row}
                    ref={(item) => {
                      if (item === null) {
                        items.current.delete(p.row);
                      } else {
                        items.current.set(p.row, item);
                      }
                    }}
                    className="flex flex-wrap items-end gap-2"
                  >
                    <div className="min-w-40 flex-1">
                      <TextField
                        label={t("functions.parameter_name", { number: i + 1 })}
                        value={p.name}
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={64}
                        onChange={(event) =>
                          edit(p.row, { name: event.currentTarget.value })
                        }
                        error={errors[`parameters[${i}].name`]}
                      />
                    </div>
                    <div className="min-w-40 flex-1">
                      <SelectField
                        label={t("functions.parameter_type", { number: i + 1 })}
                        value={p.type}
                        onChange={(event) =>
                          edit(p.row, {
                            type: event.currentTarget
                              .value as HostFunctionParameter["type"],
                          })
                        }
                        error={errors[`parameters[${i}].type`]}
                      >
                        {functionTypes.map((type) => (
                          <option key={type} value={type}>
                            {typeName(t, type)}
                          </option>
                        ))}
                      </SelectField>
                    </div>
                    <Button
                      aria-label={t("functions.parameter_remove_named", {
                        number: i + 1,
                      })}
                      onClick={() => {
                        change(rows.filter((r) => r.row !== p.row));
                        setMoved(null);
                      }}
                    >
                      {t("functions.parameter_remove")}
                    </Button>
                  </li>
                ))}
              </ol>
            )}
            {rows.length < maxParameters && (
              <Button
                ref={add}
                onClick={() => {
                  const row = nextRow.current++;
                  change([...rows, { row, name: "", type: "string" }]);
                  setMoved(row);
                }}
              >
                {t("functions.parameter_add")}
              </Button>
            )}
          </fieldset>
          <SelectField
            label={t("functions.returns")}
            hint={t("functions.returns_hint")}
            value={shown.returns}
            onChange={(event) =>
              show({
                returns: event.currentTarget.value as HostFunction["returns"],
              })
            }
            error={errors.returns}
          >
            {functionTypes.map((type) => (
              <option key={type} value={type}>
                {typeName(t, type)}
              </option>
            ))}
          </SelectField>
          <CheckboxField
            label={t("functions.pure")}
            hint={t("functions.pure_hint")}
            checked={shown.pure}
            onChange={(event) => show({ pure: event.currentTarget.checked })}
          />
          <TextAreaField
            label={t("functions.description")}
            value={shown.description}
            onChange={(event) =>
              show({ description: event.currentTarget.value })
            }
            maxLength={500}
            error={errors.description}
          />
          <ConflictNotice
            form={{
              overlaps,
              useTheirs: () => {
                if (base !== undefined) {
                  showAll(base.function);
                }
                setOverlaps([]);
              },
            }}
            fieldName={(field) =>
              field === "returns"
                ? t("functions.returns")
                : field === "parameters"
                  ? t("functions.parameters")
                  : t("functions.description")
            }
            shownValue={(field, value) =>
              field === "returns"
                ? typeName(t, value as HostFunction["returns"])
                : field === "parameters"
                  ? parametersText(value as HostFunction["parameters"])
                  : undefined
            }
          />
          <FormButtons
            cancel={t("boards.cancel")}
            pending={saving.isPending}
            submit={
              was === undefined ? t("functions.create") : t("functions.save")
            }
          />
        </form>
      </DialogFrame>
    </Dialog.Root>
  );
}
