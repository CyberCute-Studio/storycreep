import { createFileRoute, Link, Outlet } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { requireInstanceAdmin } from "../admin/queries";

export const Route = createFileRoute("/admin")({
  beforeLoad: requireInstanceAdmin,
  component: AdminLayout,
});

/** The classes of a link of the area's navigation, the current one marked. */
const navLink =
  "flex min-h-11 items-center rounded-md px-3 text-fg underline-offset-2 hover:underline data-[status=active]:bg-surface data-[status=active]:font-semibold";

// The instance-admin area (PRD FR-ADMIN-03, FR-JOBS-02, FR-AUTH-03), apart
// from any workspace's administration, which an instance admin alone
// reaches, and anyone else finds no page at (requireInstanceAdmin): the
// overview of the instance, its accounts, its workspaces, its background
// jobs, and its configuration.
function AdminLayout() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <nav aria-label={t("admin.nav.label")}>
        <ul className="flex flex-wrap gap-2 border-b border-border pb-2">
          <li>
            <Link
              to="/admin"
              activeOptions={{ exact: true }}
              className={navLink}
            >
              {t("admin.nav.overview")}
            </Link>
          </li>
          <li>
            <Link to="/admin/users" className={navLink}>
              {t("admin.nav.users")}
            </Link>
          </li>
          <li>
            <Link to="/admin/workspaces" className={navLink}>
              {t("admin.nav.workspaces")}
            </Link>
          </li>
          <li>
            <Link to="/admin/jobs" className={navLink}>
              {t("admin.nav.jobs")}
            </Link>
          </li>
          <li>
            <Link to="/admin/configuration" className={navLink}>
              {t("admin.nav.configuration")}
            </Link>
          </li>
        </ul>
      </nav>
      <Outlet />
    </div>
  );
}
