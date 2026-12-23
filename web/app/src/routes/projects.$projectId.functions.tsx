import type { HostFunction } from "@storycreep/shared/api";
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { typeName } from "../content/ValueField";
import { useDocumentState, useProjectDocument } from "../document/react";
import { hostSignatureOf } from "../expr/messages";
import { DeleteFunctionDialog } from "../functions/DeleteFunctionDialog";
import { FunctionDialog } from "../functions/FunctionDialog";
import { editsProject, loadParts, projectQuery } from "../project/queries";
import { Button } from "../ui/Button";
import type { Opener } from "../ui/Dialog";
import { Page, Status } from "../ui/Page";

export const Route = createFileRoute("/projects/$projectId/functions")({
  // The project, which the document reads before any part of it, declares the
  // functions.
  loader: ({ context, params }) =>
    loadParts(context, params.projectId, ["tree"]),
  // As for the tree of the project's boards (projects.$projectId.index.tsx).
  gcTime: 0,
  remountDeps: ({ params }) => params.projectId,
  component: FunctionsPage,
});

/** The most functions that a project declares, as many as the server takes. */
const maxFunctions = 200;

/** A dialog of the page's, with the control that opened it. */
type Open =
  | { dialog: "create"; opener: Opener }
  | { dialog: "change" | "delete"; function: HostFunction; opener: Opener };

// A project's host functions (PRD FR-EXPR-05, plan note N149): the functions
// that the game provides, which the project's expressions call by the
// signatures that it declares here, the game answers through
// register_function, and play mode with the values that its inspector sets.
// Whoever reads the project sees them, by their names, and an editor
// declares, changes, and removes them. It shows them as the project's
// document has them, so that a change that another session makes shows as it
// commits.
function FunctionsPage() {
  const { t } = useTranslation();
  const { projectId } = Route.useParams();
  const project = useSuspenseQuery(projectQuery(projectId)).data;
  const editable =
    editsProject(project.role) && project.archived_at === undefined;
  const doc = useProjectDocument(projectId);
  // The project as the document has it, whose revision a change expects.
  const held = useDocumentState(doc, (s) => s.view.project) ?? project;
  const functions = held.functions ?? [];
  const [open, setOpen] = useState<Open>();
  const [said, setSaid] = useState<string>();
  const listId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  // Once a function has been deleted, or has another name, the button that
  // opened its dialog has gone with its item, and once the project has as
  // many as it can, the button of a new one, and the heading of the list has
  // the focus.
  const openerOf = (button: HTMLElement): Opener => {
    return () => (button.isConnected ? button : heading.current);
  };
  return (
    <Page
      title={t("functions.title")}
      documentTitle={t("functions.page_title", { project: project.name })}
      width="wide"
    >
      <p className="text-fg-muted">{t("functions.intro")}</p>
      <section aria-labelledby={listId} className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2
            id={listId}
            ref={heading}
            tabIndex={-1}
            className="flex-1 text-lg font-semibold"
          >
            {t("functions.list")}
          </h2>
          {editable && functions.length < maxFunctions && (
            <Button
              variant="primary"
              aria-haspopup="dialog"
              onClick={(event) =>
                setOpen({
                  dialog: "create",
                  opener: openerOf(event.currentTarget),
                })
              }
            >
              {t("functions.new")}
            </Button>
          )}
        </div>
        {editable && functions.length >= maxFunctions && (
          <p className="text-fg-muted">
            {t("functions.full", { max: maxFunctions })}
          </p>
        )}
        <Status message={said} />
        {functions.length === 0 ? (
          <p className="text-fg-muted">{t("functions.empty")}</p>
        ) : (
          <ul className="space-y-3">
            {functions.map((f) => (
              <li
                key={f.name}
                className="space-y-2 rounded-md border border-border bg-surface px-4 py-3"
              >
                <h3 className="font-mono break-all">{hostSignatureOf(f)}</h3>
                {f.description !== undefined && (
                  <p className="break-words whitespace-pre-line">
                    {f.description}
                  </p>
                )}
                <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
                  {f.parameters.map((p) => (
                    <div key={p.name} className="contents">
                      <dt className="font-mono break-all text-fg-muted">
                        {p.name}
                      </dt>
                      <dd>{typeName(t, p.type)}</dd>
                    </div>
                  ))}
                  <dt className="text-fg-muted">{t("functions.returns")}</dt>
                  <dd>{typeName(t, f.returns)}</dd>
                  <dt className="text-fg-muted">{t("functions.called_in")}</dt>
                  <dd>
                    {f.pure
                      ? t("functions.called_in_all")
                      : t("functions.called_in_scripts")}
                  </dd>
                </dl>
                {editable && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      aria-haspopup="dialog"
                      aria-label={t("functions.change_named", { name: f.name })}
                      onClick={(event) =>
                        setOpen({
                          dialog: "change",
                          function: f,
                          opener: openerOf(event.currentTarget),
                        })
                      }
                    >
                      {t("functions.change")}
                    </Button>
                    <Button
                      variant="danger"
                      aria-haspopup="dialog"
                      aria-label={t("functions.delete_named", { name: f.name })}
                      onClick={(event) =>
                        setOpen({
                          dialog: "delete",
                          function: f,
                          opener: openerOf(event.currentTarget),
                        })
                      }
                    >
                      {t("functions.delete")}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {(open?.dialog === "create" || open?.dialog === "change") && (
        <FunctionDialog
          project={held}
          changed={open.dialog === "change" ? open.function : undefined}
          opener={open.opener}
          onClose={() => setOpen(undefined)}
          onSaved={(name, queued) =>
            setSaid(
              queued
                ? t("functions.saved_kept", { name })
                : t("functions.saved", { name }),
            )
          }
        />
      )}
      {open?.dialog === "delete" && (
        <DeleteFunctionDialog
          project={held}
          name={open.function.name}
          opener={open.opener}
          onClose={() => setOpen(undefined)}
          onDeleted={(queued) => {
            const { name } = open.function;
            setSaid(
              queued
                ? t("functions.deleted_kept", { name })
                : t("functions.deleted", { name }),
            );
          }}
        />
      )}
    </Page>
  );
}
