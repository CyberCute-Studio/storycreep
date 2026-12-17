import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { appPath } from "../auth/session";
import { TwoFactorSettings } from "../auth/TwoFactorSettings";
import { Page } from "../ui/Page";

/** The search of the security page: the page to go back to once two-factor authentication is on. */
interface SecuritySearch {
  next?: string;
}

export const Route = createFileRoute("/account/security")({
  // Only a path of the app's own, never another site's.
  validateSearch: (search: Record<string, unknown>): SecuritySearch => {
    const next = appPath(search.next);
    return next === undefined ? {} : { next };
  },
  component: Security,
});

// The account's security (PRD FR-AUTH-06): its two-factor authentication,
// which a workspace that requires it sends its members here to set up.
function Security() {
  const { t } = useTranslation();
  const { next } = Route.useSearch();
  const { checkSession } = Route.useRouteContext();
  return (
    <Page title={t("account.security.title")} width="wide">
      <TwoFactorSettings next={next} checkSession={checkSession} />
    </Page>
  );
}
