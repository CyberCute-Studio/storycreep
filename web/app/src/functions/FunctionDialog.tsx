// The dialog that declares a host function of the project, or changes the
// declaration of one (PRD FR-EXPR-05, plan note N149): its name, by which
// expressions call it and the game registers it, its parameters, in order,
// the type of what it gives, whether it has an effect in the game, which
// conditions may then not call it for, and what it does. A change sends the
// function whole, and expects the project as it was once the dialog opened,
// whose settings hold its functions (useExpected).

import type {
  HostFunction,
  HostFunctionParameter,
} from "@storycreep/shared/api";
import { Dialog } from "radix-ui";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { refusalOf } from "../auth/refusal";
import { typeName } from "../content/ValueField";
import type { Project } from "../document/doc";
import { useExpected } from "../project/dialogs";
import { useCommands } from "../project/queries";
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

/** The types of a host function's parameters, and of what it gives. */
const functionTypes: readonly HostFunction["returns"][] = [
  "bool",
  "int",
  "float",
  "string",
];

/** The most parameters that a function takes, as many as the server declares. */
export const maxParameters = 8;

/** A parameter as the form shows it, with what tells it from the others, whichever place it has. */
interface Row extends HostFunctionParameter {
  readonly row: number;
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
  project: Pick<Project, "id" | "rev">;
  /** The function whose declaration the dialog changes, as the page shows it, or undefined for a new one. */
  changed: HostFunction | undefined;
  opener: Opener;
  onClose: () => void;
  /** Called once the function has been saved, with its name. */
  onSaved: (name: string) => void;
}) {
  const { t } = useTranslation();
  const form = useRef<HTMLFormElement>(null);
  const commands = useCommands(project.id);
  const expected = useExpected(project.rev, commands.error);
  // The function as it was once the dialog opened, which its fields start
  // from, whatever another session changes of it meanwhile.
  const [was] = useState(changed);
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
  const refusal = refusalOf(commands.error, t, functionField, {
    key_taken: t("functions.error.name_taken"),
  });
  useFocusRefusal(form, commands.error);
  const errors = refusal?.fields ?? {};
  const parametersId = useId();
  // Each refusal names a parameter by its place, which adding or removing
  // one changes, so that it goes with either.
  const change = (next: readonly Row[]) => {
    commands.reset();
    setRows(next);
  };
  const edit = (row: number, to: Partial<HostFunctionParameter>) =>
    setRows((all) => all.map((p) => (p.row === row ? { ...p, ...to } : p)));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const description = String(data.get("description")).trim();
    const declared: HostFunction = {
      name: String(data.get("name")).trim(),
      parameters: rows.map(({ name, type }) => ({ name: name.trim(), type })),
      returns: String(data.get("returns")) as HostFunction["returns"],
      pure: data.get("pure") !== null,
      ...(description === "" ? {} : { description }),
    };
    commands.mutate(
      [
        was === undefined
          ? { type: "project.add_function", payload: { function: declared } }
          : {
              type: "project.change_function",
              payload: { name: was.name, function: declared },
              expected_rev: { [project.id]: expected },
            },
      ],
      {
        onSuccess: () => {
          onSaved(declared.name);
          onClose();
        },
      },
    );
  };
  return (
    <Dialog.Root open onOpenChange={closesBy(onClose, commands.isPending)}>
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
          <Alert message={refusal?.message} />
          <TextField
            label={t("functions.name")}
            hint={
              was === undefined
                ? t("functions.name_hint")
                : t("functions.name_change_hint")
            }
            name="name"
            defaultValue={was?.name}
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
            name="returns"
            defaultValue={was?.returns ?? "bool"}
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
            name="pure"
            defaultChecked={was?.pure ?? true}
          />
          <TextAreaField
            label={t("functions.description")}
            name="description"
            defaultValue={was?.description}
            maxLength={500}
            error={errors.description}
          />
          <FormButtons
            cancel={t("boards.cancel")}
            pending={commands.isPending}
            submit={
              was === undefined ? t("functions.create") : t("functions.save")
            }
          />
        </form>
      </DialogFrame>
    </Dialog.Root>
  );
}
