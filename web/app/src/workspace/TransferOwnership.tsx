// The transfer of a workspace's ownership (PRD FR-TEN-06, plan note N137),
// an action of an owner's on another member of the member list: a
// confirmation that asks for the workspace's slug, which the server takes as
// the request's confirm too, after which the member is an owner and the
// user an admin, as the member list then shows.

import type { MemberBody } from "@storycreep/shared/api";
import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { AlertDialog } from "radix-ui";
import { type FormEvent, useRef, useState } from "react";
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
import type { Workspace } from "./queries";

/** The field of the confirmation that the server's body.confirm names. */
const confirmField: FieldOf = (location) =>
  location === "body.confirm" ? "confirm" : undefined;

/**
 * Reports whether the user hands the workspace's ownership over: an owner by
 * their own membership, as an instance admin who acts as the owner without
 * one is not (PRD §5.5), whose transfer the server refuses.
 */
export function transfersOwnership(workspace: Workspace): boolean {
  return workspace.membership && workspace.role === "owner";
}

export function TransferOwnership({
  member,
  workspace,
  nameId,
}: {
  member: MemberBody;
  workspace: Workspace;
  /** The ID of the member's name, which describes the button. */
  nameId: string;
}) {
  const { t } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const client = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const transfer = useMutation({
    mutationFn: async (confirm: string) =>
      (
        await api.call("transferOwnership", {
          path: { workspace_id: workspace.id, membership_id: member.id },
          headers: csrfHeaders(session),
          body: { confirm },
        })
      ).body,
    // The user is an admin now, and the member an owner, as the workspace's
    // pages show once they have read it again; an admin still lists the
    // invitations, which the transfer may have revoked some of. The dialog
    // closes without its onOpenChange, so it forgets the slug typed here.
    onSuccess: async () => {
      setOpen(false);
      setTyped("");
      await client.invalidateQueries({ queryKey: ["workspaces"] });
    },
  });
  // A refusal may come of what changed elsewhere since the page read the
  // workspace, as a member who has left, the user's own role, made admin by
  // another owner, or the slug, and a request that no answer came to may
  // have transferred it all the same. The dialog shows what the server
  // answered, and once it closes, the page reads the workspace again, rather
  // than keep offering what every attempt again would be refused for: read
  // while the dialog is open, the workspace would take the dialog away with
  // its button, and the answer with it.
  const failed = transfer.isError;
  // A slug that does not confirm the transfer is one that another owner or
  // admin changed since the page read the workspace.
  const refusal = refusalOf(transfer.error, t, confirmField, {
    validation_failed: t("transfer_ownership.slug_changed"),
  });
  useFocusRefusal(form, transfer.error);
  const ready = typed === workspace.slug;
  const submit = (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    if (ready && !transfer.isPending) {
      transfer.mutate(typed);
    }
  };
  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={closesUnlessPending(setOpen, transfer, () => {
        setTyped("");
        if (failed) {
          void client.invalidateQueries({ queryKey: ["workspaces"] });
        }
      })}
    >
      <AlertDialog.Trigger asChild>
        <Button aria-describedby={nameId}>
          {t("transfer_ownership.open")}
        </Button>
      </AlertDialog.Trigger>
      <ConfirmFrame
        title={t("transfer_ownership.title", {
          workspace: workspace.name,
          name: member.display_name,
        })}
        description={
          // A member who is an owner already stays one, so the transfer
          // changes the user's role alone.
          member.role === "owner"
            ? t("transfer_ownership.intro_owner", {
                workspace: workspace.name,
                name: member.display_name,
              })
            : t("transfer_ownership.intro", {
                workspace: workspace.name,
                name: member.display_name,
              })
        }
      >
        <form ref={form} className="space-y-4" onSubmit={submit} noValidate>
          <Alert message={refusal?.message} />
          <TextField
            label={t("transfer_ownership.confirm_label", {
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
            cancel={t("transfer_ownership.cancel")}
            confirm={t("transfer_ownership.submit")}
            pending={transfer.isPending}
            ready={ready}
            onConfirm={() => submit()}
          />
        </form>
      </ConfirmFrame>
    </AlertDialog.Root>
  );
}
