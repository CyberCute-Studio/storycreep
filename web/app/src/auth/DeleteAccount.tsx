// The deletion of the signed-in account (PRD FR-GDPR-02, plan note N118), a
// section of the account's data: a confirmation that asks for the account's
// password, and then the page of the deletion, which the app keeps once the
// server has signed the account out everywhere, with the link that cancels
// the deletion without signing in, which the account can no longer do. The
// only owner of a workspace that has other members is told which, and to
// hand each over, or to delete it, first, or, for one that an instance admin
// suspended, which its owners cannot reach, to ask an instance admin.

import {
  type AccountDeletionBody,
  ApiError,
  type WorkspaceRefBody,
} from "@storycreep/shared/api";
import {
  queryOptions,
  skipToken,
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { AlertDialog } from "radix-ui";
import { type FormEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, sessionQuery } from "../api";
import { Button } from "../ui/Button";
import {
  ConfirmButtons,
  ConfirmFrame,
  closesUnlessPending,
} from "../ui/Dialog";
import { TextField, useFocusRefusal } from "../ui/Field";
import { Alert } from "../ui/Page";
import { bodyField } from "./forms";
import { refusalOf } from "./refusal";
import { accountDeletionKey, csrfHeaders, endSession } from "./session";

/**
 * The deletion that the page requested, which the page of the deletion shows,
 * with its link, once the session that requested it has ended: it is kept
 * past the session, as the queries of links' outcomes are, until the page
 * records a session again (accountDeletionKey), and nothing asks the server
 * for it, which tells it to no one else.
 */
export const accountDeletionQuery = queryOptions<AccountDeletionBody>({
  queryKey: accountDeletionKey,
  queryFn: skipToken,
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
});

const passwordField = bodyField("current_password");

/** A workspace that a refusal of sole_owner names. */
export interface SoleOwnerWorkspace extends WorkspaceRefBody {
  /**
   * Whether an instance admin suspended the workspace, which its owners can
   * then neither reach nor delete until an instance admin lifts the
   * suspension.
   */
  suspended?: boolean;
}

/**
 * The workspaces that a refusal of sole_owner names, if it is one, as of
 * the account's own deletion, or of an instance admin's deletion of it.
 */
export function soleOwnerOf(error: unknown): SoleOwnerWorkspace[] {
  if (!(error instanceof ApiError) || error.error?.code !== "sole_owner") {
    return [];
  }
  const list = error.error.details?.workspaces;
  return Array.isArray(list) ? (list as SoleOwnerWorkspace[]) : [];
}

export function DeleteAccount() {
  const { t } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const client = useQueryClient();
  const router = useRouter();
  const navigate = useNavigate();
  const form = useRef<HTMLFormElement>(null);
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const remove = useMutation({
    mutationFn: async (current: string) =>
      (
        await api.call("deleteAccount", {
          headers: csrfHeaders(session),
          body: { current_password: current },
        })
      ).body,
    onSuccess: async (deletion) => {
      setOpen(false);
      // The page of the deletion shows it, which needs no session, and then
      // the page is signed out, as the server signed the account out
      // everywhere, and drops what it held of the account.
      client.setQueryData(accountDeletionQuery.queryKey, deletion);
      await navigate({ to: "/account-deleted", replace: true });
      await endSession(client, router);
    },
  });
  const blocking = soleOwnerOf(remove.error);
  const refusal = refusalOf(remove.error, t, passwordField, {
    sole_owner: t("account_delete.sole_owner"),
  });
  useFocusRefusal(form, remove.error);
  const ready = password !== "";
  const submit = (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    if (ready && !remove.isPending) {
      remove.mutate(password);
    }
  };
  return (
    <section className="space-y-3" aria-labelledby={headingId}>
      <h2 id={headingId} className="text-lg font-semibold">
        {t("account_delete.title")}
      </h2>
      <p>{t("account_delete.intro")}</p>
      <AlertDialog.Root
        open={open}
        onOpenChange={closesUnlessPending(setOpen, remove, () =>
          setPassword(""),
        )}
      >
        <AlertDialog.Trigger asChild>
          <Button variant="danger">{t("account_delete.open")}</Button>
        </AlertDialog.Trigger>
        <ConfirmFrame
          title={t("account_delete.confirm_title")}
          description={t("account_delete.confirm_intro")}
        >
          <form ref={form} className="space-y-4" onSubmit={submit} noValidate>
            <Alert message={refusal?.message} />
            {blocking.length > 0 && (
              <ul
                className="list-disc space-y-1 ps-6"
                aria-label={t("account_delete.sole_owner_list")}
              >
                {blocking.map((w) => (
                  <li key={w.id} className="break-words">
                    {/* A suspended workspace answers its owners as though
                        it did not exist, so only an instance admin can
                        help. */}
                    {w.suspended ? (
                      t("account_delete.sole_owner_suspended", {
                        name: w.name,
                      })
                    ) : (
                      <Link
                        to="/workspaces/$workspaceId/members"
                        params={{ workspaceId: w.id }}
                        className="underline underline-offset-2"
                      >
                        {w.name}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <TextField
              label={t("account_delete.password")}
              name="current_password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              error={refusal?.fields.current_password}
            />
            <ConfirmButtons
              cancel={t("account_delete.cancel")}
              confirm={t("account_delete.submit")}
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
