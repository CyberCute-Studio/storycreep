// The confirmation that a host function is declared no more (PRD
// FR-EXPR-05, plan note N150): the expressions that call it stay as they
// are, and no longer compile, which the validation reports, so that the
// confirmation says so, and undoing the deletion mends them.

import { AlertDialog } from "radix-ui";
import { useTranslation } from "react-i18next";
import { refusalOf } from "../auth/refusal";
import type { Project } from "../document/doc";
import { useExpected } from "../project/dialogs";
import { useCommands } from "../project/queries";
import {
  ConfirmButtons,
  ConfirmFrame,
  closesBy,
  focusBackTo,
  type Opener,
} from "../ui/Dialog";
import { Alert } from "../ui/Page";
import { goneElsewhere } from "./changes";

export function DeleteFunctionDialog({
  project,
  name,
  opener,
  onClose,
  onDeleted,
}: {
  /** The project as the page shows it now. */
  project: Pick<Project, "id" | "rev" | "functions">;
  name: string;
  opener: Opener;
  onClose: () => void;
  /** Called once the project declares the function no more, or, with queued, once the device keeps the deletion, which the server is yet to make. */
  onDeleted: (queued: boolean) => void;
}) {
  const { t } = useTranslation();
  const commands = useCommands(project.id);
  const expected = useExpected(project.rev, commands.error);
  const refusal = refusalOf(commands.error, t);
  return (
    <AlertDialog.Root open onOpenChange={closesBy(onClose, commands.isPending)}>
      <ConfirmFrame
        title={t("functions.delete_title", { name })}
        description={t("functions.delete_intro", { name })}
        onCloseAutoFocus={focusBackTo(opener)}
      >
        <Alert
          message={
            goneElsewhere(project, commands.error, name)
              ? t("functions.error.gone", { name })
              : refusal?.message
          }
        />
        <ConfirmButtons
          cancel={t("boards.cancel")}
          confirm={t("functions.delete")}
          pending={commands.isPending}
          onConfirm={() =>
            commands.mutate(
              [
                {
                  type: "project.delete_function",
                  payload: { name },
                  expected_rev: { [project.id]: expected },
                },
              ],
              {
                onSuccess: ({ status }) => {
                  onDeleted(status === "queued");
                  onClose();
                },
              },
            )
          }
        />
      </ConfirmFrame>
    </AlertDialog.Root>
  );
}
