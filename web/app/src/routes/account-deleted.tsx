import { formatDateTime } from "@storycreep/shared/i18n";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { accountDeletionQuery } from "../auth/DeleteAccount";
import { TextField } from "../ui/Field";
import { Page, Status } from "../ui/Page";

export const Route = createFileRoute("/account-deleted")({
  component: AccountDeleted,
});

// The page of an account's deletion (PRD FR-GDPR-02, plan note N118), which
// the app goes to once the user has deleted their account, and which needs no
// session, as the deletion signed the account out everywhere: when the
// account is deleted for good, the link that cancels the deletion until then,
// to keep, as it is emailed only where the instance sends email, and the
// workspaces deleted with the account. A page opened anew holds none of it,
// which the server tells no one, so it says where the link is.
function AccountDeleted() {
  const { t, i18n } = useTranslation();
  const deletion = useQuery(accountDeletionQuery).data;
  if (deletion === undefined) {
    return (
      <Page title={t("account_deleted.title")}>
        <p>{t("account_deleted.unknown")}</p>
      </Page>
    );
  }
  const workspaces = deletion.workspaces ?? [];
  return (
    <Page title={t("account_deleted.title")}>
      <Status
        message={t("account_deleted.scheduled", {
          date: formatDateTime(
            i18n.language,
            new Date(deletion.hard_delete_after),
          ),
        })}
      />
      <p>{t("account_deleted.keep_link")}</p>
      <TextField
        label={t("account_deleted.link")}
        name="cancel_url"
        readOnly
        value={deletion.cancel_url}
        onFocus={(event) => event.currentTarget.select()}
      />
      {workspaces.length > 0 && (
        <section className="space-y-2" aria-labelledby="account-deleted-ws">
          <h2 id="account-deleted-ws" className="text-lg font-semibold">
            {t("account_deleted.workspaces")}
          </h2>
          <ul className="list-disc space-y-1 ps-6">
            {workspaces.map((w) => (
              <li key={w.id} className="break-words">
                {w.name}
              </li>
            ))}
          </ul>
        </section>
      )}
    </Page>
  );
}
