import type { RestoredAccountBody } from "@storycreep/shared/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { linkOutcome, useFragmentToken } from "../auth/fragment";
import { refusalOf } from "../auth/refusal";
import { Button } from "../ui/Button";
import { Alert, Page, Status, TextLink } from "../ui/Page";

export const Route = createFileRoute("/cancel-deletion")({
  component: CancelDeletion,
});

/** What became of the deletion that the link of a token cancels. */
const cancelOutcome = (token: string) =>
  linkOutcome<RestoredAccountBody>("cancel-deletion", token);

// The page of the link that cancels an account's deletion (PRD FR-GDPR-02
// AC3, plan note N118), whose token is in the URL's fragment, and which needs
// no session, as the account can sign in to none until the deletion is
// cancelled. The user cancels it with a button, rather than the page as it
// opens, so that a program that opens the links of an email, as a mail
// server's scan of them may, cancels nothing. The page then leads to signing
// in.
function CancelDeletion() {
  const { t } = useTranslation();
  const token = useFragmentToken();
  if (token === undefined) {
    return (
      <Page title={t("cancel_deletion.title")}>
        <p>{t("cancel_deletion.no_token")}</p>
      </Page>
    );
  }
  // Another link opened in the same page, whose fragment alone changes,
  // cancels with its own token.
  return <CancelWith key={token} token={token} />;
}

function CancelWith({ token }: { token: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const restored = useQuery(cancelOutcome(token)).data;
  const cancel = useMutation({
    mutationFn: async () =>
      (await api.call("cancelAccountDeletion", { body: { token } })).body,
    onSuccess: (body) => {
      client.setQueryData(cancelOutcome(token).queryKey, body);
    },
  });
  const refusal = refusalOf(cancel.error, t, undefined, {
    token_invalid: t("cancel_deletion.invalid"),
    token_expired: t("cancel_deletion.expired"),
  });
  if (restored !== undefined) {
    const workspaces = restored.workspaces ?? [];
    return (
      <Page title={t("cancel_deletion.title")}>
        <Status message={t("cancel_deletion.done")} />
        {workspaces.length > 0 && (
          <p>
            {t("cancel_deletion.workspaces", {
              names: workspaces.map((w) => w.name).join(", "),
            })}
          </p>
        )}
        <p>
          <TextLink to="/login">{t("cancel_deletion.sign_in")}</TextLink>
        </p>
      </Page>
    );
  }
  return (
    <Page title={t("cancel_deletion.title")}>
      <Alert message={refusal?.message} />
      <p>{t("cancel_deletion.intro")}</p>
      <Button
        variant="primary"
        disabled={cancel.isPending}
        onClick={() => cancel.mutate()}
      >
        {t("cancel_deletion.submit")}
      </Button>
    </Page>
  );
}
