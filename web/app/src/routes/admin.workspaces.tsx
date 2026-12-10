import type { AdminWorkspaceBody } from "@storycreep/shared/api";
import { formatDateTime, formatNumber } from "@storycreep/shared/i18n";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmedButton,
  definedOf,
  ListSearch,
  statusLabel,
  tagClass,
} from "../admin/controls";
import {
  type AdminListSearch,
  adminWorkspacesQuery,
  notFoundIfRefused,
  queryOf,
  readAdminAgain,
  statusOf,
} from "../admin/queries";
import { api, notFoundBy, sessionQuery } from "../api";
import { refusalOf } from "../auth/refusal";
import { csrfHeaders } from "../auth/session";
import { Button, MoreButton } from "../ui/Button";
import { Alert, Page, RefusalAlert, Status, TextLink } from "../ui/Page";
import { formatBytes } from "../workspace/Usage";

export const Route = createFileRoute("/admin/workspaces")({
  validateSearch: (search: Record<string, unknown>): AdminListSearch => ({
    query: queryOf(search.query),
    status: statusOf(search.status),
  }),
  component: Workspaces,
});

// The instance's workspaces (PRD FR-ADMIN-03), a page at a time, which the
// search narrows by their names and slugs, and by their status: each with
// its plan, how many members and projects it has, and the storage that it
// uses, which name nothing that it holds, and its suspension and its
// deletion, which the instance admin makes, lifts, and cancels.
function Workspaces() {
  const { t } = useTranslation();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const list = useInfiniteQuery(adminWorkspacesQuery(search));
  notFoundIfRefused(list.error);
  const workspaces = list.data?.pages.flatMap((page) => page.items) ?? [];
  // What the latest change did is the page's to say, rather than its
  // item's, which the change may take from the list, as a suspension does
  // from the list of the active workspaces.
  const [done, setDone] = useState<string>();
  return (
    <Page title={t("admin_workspaces.title")} width="wide">
      <p>{t("admin_workspaces.intro")}</p>
      <ListSearch
        search={search}
        label={t("admin_workspaces.search")}
        onSearch={(next) => {
          setDone(undefined);
          void navigate({ search: definedOf(next) });
        }}
      />
      <Status message={done} />
      <RefusalAlert refusal={refusalOf(list.error, t)} />
      {list.isSuccess && workspaces.length === 0 && (
        <p className="text-fg-muted">{t("admin_workspaces.none")}</p>
      )}
      <ul className="space-y-3" aria-label={t("admin_workspaces.list")}>
        {workspaces.map((workspace) => (
          <WorkspaceItem
            key={workspace.id}
            workspace={workspace}
            onDone={setDone}
          />
        ))}
      </ul>
      <MoreButton list={list}>{t("admin_workspaces.more")}</MoreButton>
    </Page>
  );
}

function WorkspaceItem({
  workspace,
  onDone,
}: {
  workspace: AdminWorkspaceBody;
  /** Says what a change of the workspace did. */
  onDone: (message: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const client = useQueryClient();
  const nameId = useId();
  const slugId = useId();
  const locale = i18n.language;
  const name = workspace.name;
  // The lists of the admin's own workspaces, of which this may be one,
  // change with it too.
  const changed = (message: string) => {
    onDone(message);
    return Promise.all([
      readAdminAgain(client),
      client.invalidateQueries({ queryKey: ["workspaces"] }),
    ]);
  };
  const change = (
    operation:
      | "suspendWorkspace"
      | "unsuspendWorkspace"
      | "adminDeleteWorkspace"
      | "adminRestoreWorkspace",
  ) =>
    api.call(operation, {
      path: { workspace_id: workspace.id },
      headers: csrfHeaders(session),
    });
  const suspend = useMutation({
    mutationFn: () => change("suspendWorkspace"),
    onSuccess: () => changed(t("admin_workspaces.suspended", { name })),
  });
  const unsuspend = useMutation({
    mutationFn: () => change("unsuspendWorkspace"),
    onSuccess: () => changed(t("admin_workspaces.unsuspended", { name })),
  });
  const remove = useMutation({
    mutationFn: () => change("adminDeleteWorkspace"),
    onSuccess: () => changed(t("admin_workspaces.deleted", { name })),
  });
  const restore = useMutation({
    mutationFn: () => change("adminRestoreWorkspace"),
    onSuccess: () => changed(t("admin_workspaces.restored", { name })),
  });
  const describedBy = `${nameId} ${slugId}`;
  const date = (at: string) => formatDateTime(locale, new Date(at));
  const count = (n: number) => formatNumber(locale, n);
  // A workspace deleted with its only member's account is restored with
  // the account, which the list of accounts finds.
  const withAccount = (
    <TextLink to="/admin/users" search={{ status: "pending_deletion" }}>
      {t("admin_workspaces.accounts_pending")}
    </TextLink>
  );
  return (
    <li className="space-y-2 rounded-md border border-border p-4">
      <p className="flex flex-wrap items-center gap-2 font-medium">
        <span id={nameId} className="break-words">
          {name}
        </span>
        <span className={tagClass}>{statusLabel(t, workspace.status)}</span>
      </p>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
        <dt className="text-fg-muted">{t("admin_workspaces.slug")}</dt>
        <dd id={slugId} className="break-all">
          {workspace.slug}
        </dd>
        <dt className="text-fg-muted">{t("admin_workspaces.plan")}</dt>
        <dd className="break-words">{workspace.plan}</dd>
        <dt className="text-fg-muted">{t("admin_workspaces.members")}</dt>
        <dd>{count(workspace.members)}</dd>
        <dt className="text-fg-muted">{t("admin_workspaces.projects")}</dt>
        <dd>{count(workspace.projects)}</dd>
        <dt className="text-fg-muted">{t("admin_workspaces.storage")}</dt>
        <dd>{formatBytes(locale, workspace.storage_bytes)}</dd>
        <dt className="text-fg-muted">{t("admin_workspaces.created")}</dt>
        <dd>{date(workspace.created_at)}</dd>
        {workspace.suspended_at !== undefined && (
          <>
            <dt className="text-fg-muted">
              {t("admin_workspaces.suspended_at")}
            </dt>
            <dd>{date(workspace.suspended_at)}</dd>
          </>
        )}
        {workspace.deleted_at !== undefined && (
          <>
            <dt className="text-fg-muted">
              {t("admin_workspaces.deleted_at")}
            </dt>
            <dd>{date(workspace.deleted_at)}</dd>
          </>
        )}
        {workspace.hard_delete_after !== undefined && (
          <>
            <dt className="text-fg-muted">{t("admin_workspaces.purged_at")}</dt>
            <dd>{date(workspace.hard_delete_after)}</dd>
          </>
        )}
      </dl>
      {workspace.status === "pending_deletion" && (
        <p className="text-sm text-fg-muted">
          {workspace.deleted_with_account ? (
            <>
              {t("admin_workspaces.deleted_with_account")} {withAccount}
            </>
          ) : workspace.deleted_by_instance_admin ? (
            t("admin_workspaces.deleted_by_admin")
          ) : workspace.suspended_at !== undefined ? (
            t("admin_workspaces.deleted_by_owner_suspended")
          ) : (
            t("admin_workspaces.deleted_by_owner")
          )}
        </p>
      )}
      <Alert message={refusalOf(unsuspend.error, t)?.message} />
      {/* A deletion whose grace period ended meanwhile, or that was
          cancelled elsewhere, is no longer found, and can no longer be
          cancelled; nor is one that went with an account, which the
          account's restoration cancels, nor one whose every owner's account
          is being deleted, which would be left without an owner. */}
      <Alert
        message={
          refusalOf(restore.error, t, undefined, {
            deleted_with_account: t("admin_workspaces.restore_with_account"),
            last_owner: t("admin_workspaces.restore_no_owner"),
          })?.message
        }
      />
      <div className="flex flex-wrap gap-2">
        {workspace.status === "pending_deletion" ? (
          <Button
            aria-describedby={describedBy}
            disabled={
              restore.isPending ||
              notFoundBy(restore.error) ||
              workspace.deleted_with_account
            }
            onClick={() => restore.mutate()}
          >
            {t("admin_workspaces.restore")}
          </Button>
        ) : (
          <>
            {workspace.status === "suspended" ? (
              <Button
                aria-describedby={describedBy}
                disabled={unsuspend.isPending}
                onClick={() => unsuspend.mutate()}
              >
                {t("admin_workspaces.unsuspend")}
              </Button>
            ) : (
              <ConfirmedButton
                label={t("admin_workspaces.suspend")}
                describedBy={describedBy}
                title={t("admin_workspaces.suspend_title", { name })}
                description={t("admin_workspaces.suspend_body")}
                confirm={t("admin_workspaces.suspend_confirm")}
                request={suspend}
                onConfirm={(close) =>
                  suspend.mutate(undefined, { onSuccess: close })
                }
                refusal={
                  <Alert message={refusalOf(suspend.error, t)?.message} />
                }
              />
            )}
            <ConfirmedButton
              label={t("admin_workspaces.delete")}
              describedBy={describedBy}
              title={t("admin_workspaces.delete_title", { name })}
              description={t("admin_workspaces.delete_body")}
              confirm={t("admin_workspaces.delete_confirm")}
              request={remove}
              onConfirm={(close) =>
                remove.mutate(undefined, { onSuccess: close })
              }
              refusal={
                // A workspace deleted with its only member's account since
                // the list was read is the account's to delete.
                <Alert
                  message={
                    refusalOf(remove.error, t, undefined, {
                      deleted_with_account: t(
                        "admin_workspaces.delete_with_account",
                      ),
                    })?.message
                  }
                />
              }
            />
          </>
        )}
      </div>
    </li>
  );
}
