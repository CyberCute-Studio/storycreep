import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { requireSession } from "../auth/session";
import { Page } from "../ui/Page";
import { ScheduledDeletions } from "../workspace/ScheduledDeletions";

export const Route = createFileRoute("/workspaces/deleted")({
  beforeLoad: requireSession,
  component: Deleted,
});

// The workspaces that the user may cancel the deletion of, as their owner,
// until their grace period ends (PRD FR-TEN-05, plan note N117), which the
// app goes to once the user deletes one.
function Deleted() {
  const { t } = useTranslation();
  return (
    <Page title={t("workspace_deleted.title")}>
      <p>{t("workspace_deleted.intro")}</p>
      <ScheduledDeletions empty={t("workspace_deleted.empty")} />
      <p>
        <Link to="/projects" className="underline underline-offset-2">
          {t("workspace_deleted.projects")}
        </Link>
      </p>
    </Page>
  );
}
