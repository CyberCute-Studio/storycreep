// What the instance-admin area reads of the server (PRD FR-ADMIN-03,
// FR-JOBS-02): the overview of the instance, its configuration, and its
// accounts, workspaces, and background jobs, a page at a time, which only
// an instance admin may read; and the guard of the area's routes, which
// shows anyone else the page of no page, as though the area did not exist
// (FR-ADMIN-03 AC1).

import {
  type AdminConfigurationBody,
  type AdminJobBody,
  type AdminOverviewBody,
  type AdminUserBody,
  ApiError,
  type PageAdminJobBody,
  type PageAdminUserBody,
  type PageAdminWorkspaceBody,
} from "@storycreep/shared/api";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { notFound } from "@tanstack/react-router";
import { accountQuery, api, pagedQuery } from "../api";
import { requireSession } from "../auth/session";

/** The key of every read of the area, which a change made in it reads again. */
export const adminKey = ["admin"] as const;

/**
 * What a read of the area tells the query client: its pages show its
 * refusals, and the refusal of the area itself, 403
 * instance_admin_required, as the page of no page (adminRequiredBy), so
 * the error console records neither.
 */
const shown = { showsRefusals: true };

/**
 * The instance's overview: its build, its database and migrations, the
 * health of its job queue, what it holds, its backups, and whether it
 * sends email. A page reads it once a visit, rather than again whenever the
 * window has the focus, as it counts every row of the instance, and the
 * audit log records each read of it where only operator accounts may use
 * the area.
 */
export const overviewQuery = queryOptions({
  queryKey: [...adminKey, "overview"],
  meta: shown,
  refetchOnWindowFocus: false,
  queryFn: async ({ signal }): Promise<AdminOverviewBody> =>
    (await api.call("getAdminOverview", {}, { signal })).body,
});

/**
 * The instance's effective configuration, with its secrets redacted by the
 * server (FR-ADMIN-03 AC2), the capabilities that it resolves to, and its
 * warnings. A page reads it once a visit, as the overview, rather than again
 * whenever the window has the focus, as it changes only when the server
 * restarts, and the audit log records each read of it where only operator
 * accounts may use the area.
 */
export const configurationQuery = queryOptions({
  queryKey: [...adminKey, "configuration"],
  meta: shown,
  refetchOnWindowFocus: false,
  queryFn: async ({ signal }): Promise<AdminConfigurationBody> =>
    (await api.call("getAdminConfiguration", {}, { signal })).body,
});

/** The status of an account or a workspace, which the lists filter by. */
export type AdminStatus = AdminUserBody["status"];

/** The statuses, in the order that the filters offer them. */
export const adminStatuses: readonly AdminStatus[] = [
  "active",
  "suspended",
  "pending_deletion",
];

/** Returns value as a status, or undefined for none, as of a link cut short. */
export function statusOf(value: unknown): AdminStatus | undefined {
  return adminStatuses.find((s) => s === value);
}

/**
 * The search of a list of accounts or of workspaces, which its page's
 * address holds: the text that their names or addresses hold, and their
 * status.
 */
export interface AdminListSearch {
  query?: string;
  status?: AdminStatus;
}

/** Returns the text of a search's query, or undefined for none, as an empty one. */
export function queryOf(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== ""
    ? value.trim()
    : undefined;
}

/** How many items a page of the area's lists holds. */
const pageSize = 50;

/** The instance's accounts that search keeps, a page at a time. */
export function adminUsersQuery(search: AdminListSearch) {
  return pagedQuery(
    [...adminKey, "users", search.query ?? "", search.status ?? ""],
    async (query, signal): Promise<PageAdminUserBody> =>
      (
        await api.call(
          "listAdminUsers",
          {
            query: { ...query, query: search.query, status: search.status },
          },
          { signal },
        )
      ).body,
    { limit: pageSize, meta: shown },
  );
}

/** The instance's workspaces that search keeps, a page at a time. */
export function adminWorkspacesQuery(search: AdminListSearch) {
  return pagedQuery(
    [...adminKey, "workspaces", search.query ?? "", search.status ?? ""],
    async (query, signal): Promise<PageAdminWorkspaceBody> =>
      (
        await api.call(
          "listAdminWorkspaces",
          {
            query: { ...query, query: search.query, status: search.status },
          },
          { signal },
        )
      ).body,
    { limit: pageSize, meta: shown },
  );
}

/** The category of a job that the jobs' list is filtered by. */
export type JobCategory = NonNullable<AdminJobBody["category"]>;

/** The categories, in the order that the jobs' page offers them. */
export const jobCategories: readonly JobCategory[] = [
  "queued",
  "running",
  "failed",
  "dead",
];

/** The search of the jobs' list, which its page's address holds. */
export interface JobsSearch {
  category?: JobCategory;
  kind?: string;
}

/**
 * The background jobs that search keeps, newest first, a page at a time:
 * those that wait, run, failed their last attempt, or are dead, but none
 * that completed.
 */
export function adminJobsQuery(search: JobsSearch) {
  return pagedQuery(
    [...adminKey, "jobs", search.category ?? "", search.kind ?? ""],
    async (query, signal): Promise<PageAdminJobBody> =>
      (
        await api.call(
          "listAdminJobs",
          {
            query: { ...query, category: search.category, kind: search.kind },
          },
          { signal },
        )
      ).body,
    { limit: pageSize, meta: shown },
  );
}

/**
 * Reads again what the area has read, as once a change made in it has
 * changed a list and the overview's counts: the lists that a page shows now
 * at once, and the overview once a page shows it anew, rather than at each
 * change, as the jobs page, which reads it for the kinds of its filter,
 * would, though the overview counts every row of the instance, and the
 * audit log records each read of it where only operator accounts may use
 * the area.
 */
export async function readAdminAgain(client: QueryClient): Promise<void> {
  await Promise.all([
    client.invalidateQueries({
      queryKey: overviewQuery.queryKey,
      refetchType: "none",
    }),
    client.invalidateQueries({
      queryKey: adminKey,
      predicate: (query) => query.queryKey[1] !== overviewQuery.queryKey[1],
    }),
  ]);
}

/**
 * Reports whether error is the server's refusal of the area to an account
 * that is no instance admin: 403 instance_admin_required.
 */
export function adminRequiredBy(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 403 &&
    error.error?.code === "instance_admin_required"
  );
}

/**
 * The guard of the area's routes (FR-ADMIN-03 AC1): a signed-out page goes
 * to signing in (requireSession), and an account that is no instance admin
 * is shown the page of no page, as the area is absent for it, without a
 * request of the area's. An account that the page read as no instance admin
 * is read again first, as the operator may have made it one since
 * (`storycreep grant-role`), which the navigation then shows too.
 */
export async function requireInstanceAdmin(
  args: Parameters<typeof requireSession>[0],
) {
  const guarded = await requireSession(args);
  const client = args.context.queryClient;
  let account = await client.ensureQueryData(accountQuery);
  if (!account.instance_admin) {
    // An account that cannot be read again is taken as the page read it.
    account = await client
      .fetchQuery({ ...accountQuery, staleTime: 0 })
      .catch(() => account);
  }
  if (!account.instance_admin) {
    throw notFound();
  }
  return guarded;
}

/**
 * Resolves to what read resolves to, or throws the router's notFound where
 * the server refuses the area to the account, as once it is no instance
 * admin any more, though the page read it as one (adminRequiredBy).
 */
export async function adminFound<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (error) {
    if (adminRequiredBy(error)) {
      throw notFound();
    }
    throw error;
  }
}

/**
 * Throws the router's notFound as a page renders, once a read of the area
 * that it shows, as a list that it reads again, has been refused to the
 * account (adminRequiredBy), so that the page of no page shows in its
 * place, as adminFound shows it for a loader's read.
 */
export function notFoundIfRefused(error: unknown): void {
  if (adminRequiredBy(error)) {
    throw notFound();
  }
}
