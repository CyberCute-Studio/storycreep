// The deletion of a workspace (PRD FR-TEN-05, plan note N117), a section of
// the workspace's settings that its owners alone see: a confirmation that
// asks for the workspace's slug, which the server takes as the request's
// confirm too, and then the page of the deletions that the user may cancel,
// where the workspace waits for its grace period to end, while every member
// loses it at once.

import type { ProjectBody } from "@storycreep/shared/api";
import {
  type Query,
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { AlertDialog } from "radix-ui";
import { type FormEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, sessionQuery } from "../api";
import { type FieldOf, refusalOf } from "../auth/refusal";
import { csrfHeaders } from "../auth/session";
import { Button } from "../ui/Button";
import {
  ConfirmButtons,
  ConfirmFrame,
  closesUnlessPending,
} from "../ui/Dialog";
import { TextField, useFocusRefusal } from "../ui/Field";
import { Alert } from "../ui/Page";
import { deletedWorkspacesQuery, type Workspace } from "./queries";

/** The field of the confirmation that the server's query.confirm names. */
const confirmField: FieldOf = (location) =>
  location === "query.confirm" ? "confirm" : undefined;

export function DeleteWorkspace({ workspace }: { workspace: Workspace }) {
  const { t } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const client = useQueryClient();
  const navigate = useNavigate();
  const form = useRef<HTMLFormElement>(null);
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const remove = useMutation({
    mutationFn: async (confirm: string) =>
      (
        await api.call("deleteWorkspace", {
          path: { workspace_id: workspace.id },
          query: { confirm },
          headers: csrfHeaders(session),
        })
      ).body,
    onSuccess: async () => {
      setOpen(false);
      // The page of the deletions shows it, with when it is deleted for
      // good, once it has read them again, rather than the list that it read
      // before, without it, which the reset drops at once, so that the page
      // goes while the list is read again.
      void client.resetQueries({ queryKey: deletedWorkspacesQuery.queryKey });
      // The workspace's own pages are gone, so the page goes before what it
      // read of the workspace is read again, and then drops what it read of
      // the workspace and of its projects, so that a page of them that the
      // user goes back to asks the server, which answers as for one that
      // does not exist, rather than shows what it read, as when a member
      // leaves a workspace.
      await navigate({ to: "/workspaces/deleted", replace: true });
      client.removeQueries({ queryKey: ["workspaces", workspace.id] });
      client.removeQueries({
        predicate: (query: Query) =>
          query.queryKey[0] === "projects" &&
          client.getQueryData<ProjectBody>(["projects", query.queryKey[1]])
            ?.workspace_id === workspace.id,
      });
      await client.invalidateQueries({ queryKey: ["workspaces"] });
    },
  });
  // A slug that does not confirm the deletion is one that another owner or
  // admin changed since the page read the workspace.
  const refusal = refusalOf(remove.error, t, confirmField, {
    validation_failed: t("workspace_delete.slug_changed"),
  });
  useFocusRefusal(form, remove.error);
  const ready = typed === workspace.slug;
  const submit = (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    if (ready && !remove.isPending) {
      remove.mutate(typed);
    }
  };
  return (
    <section className="space-y-3" aria-labelledby={headingId}>
      <h2 id={headingId} className="text-lg font-semibold">
        {t("workspace_delete.title")}
      </h2>
      <p>{t("workspace_delete.intro")}</p>
      <AlertDialog.Root
        open={open}
        onOpenChange={closesUnlessPending(setOpen, remove, () => setTyped(""))}
      >
        <AlertDialog.Trigger asChild>
          <Button variant="danger">{t("workspace_delete.open")}</Button>
        </AlertDialog.Trigger>
        <ConfirmFrame
          title={t("workspace_delete.confirm_title", { name: workspace.name })}
          description={t("workspace_delete.confirm_intro")}
        >
          <form ref={form} className="space-y-4" onSubmit={submit} noValidate>
            <Alert message={refusal?.message} />
            <TextField
              label={t("workspace_delete.confirm_label", {
                slug: workspace.slug,
              })}
              name="confirm"
              autoComplete="off"
              spellCheck={false}
              value={typed}
              onChange={(event) => setTyped(event.currentTarget.value)}
              error={refusal?.fields.confirm}
            />
            <ConfirmButtons
              cancel={t("workspace_delete.cancel")}
              confirm={t("workspace_delete.submit")}
              pending={remove.isPending}
              ready={ready}
              onConfirm={() => submit()}
            />
          </form>
        </ConfirmFrame>
      </AlertDialog.Root>
    </section>
  );
}
