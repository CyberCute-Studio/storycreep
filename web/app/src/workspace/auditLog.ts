// What the audit log's page of a workspace reads of the server (PRD
// FR-TEN-08, plan note N138): the entries of its audit log that the filters
// of the page's address keep, newest first, a page at a time, and the
// address of their export, which the browser downloads as it arrives.

import type { Operations, PageAuditEntryBody } from "@storycreep/shared/api";
import { api, pagedQuery } from "../api";
import { searchId } from "../shell/found";

/** The query of the audit log's list, as the API takes it. */
type AuditQuery = NonNullable<Operations["listAuditLog"]["input"]["query"]>;

/** An action that the audit log's list filters by. */
export type AuditAction = NonNullable<AuditQuery["action"]>;

/**
 * The actions of a workspace's audit log, each once, in the order of the
 * server's registry, as the filter offers them. A record of each, so that
 * the typecheck fails once the server's enum has one that it lacks, or it
 * has one that the server does not.
 */
const actions: Record<AuditAction, true> = {
  "workspace.create": true,
  "workspace.delete": true,
  "workspace.restore": true,
  "workspace.purge": true,
  "workspace.retention_change": true,
  "workspace.two_factor_change": true,
  "workspace.ownership_transfer": true,
  "membership.create": true,
  "membership.role_change": true,
  "membership.remove": true,
  "invite.create": true,
  "invite.resend": true,
  "invite.revoke": true,
  "invite.accept": true,
  "project.create": true,
  "project.delete": true,
  "project.restore": true,
  "project.purge": true,
  "project.publish_policy_change": true,
  "snapshot.publish": true,
  "project.export": true,
  "workspace.export": true,
  "project.import": true,
  "project.duplicate": true,
  "project_grant.create": true,
  "project_grant.change": true,
  "project_grant.remove": true,
  "token.create": true,
  "token.revoke": true,
  "token.use_denied": true,
  "workspace.suspend": true,
  "workspace.unsuspend": true,
};

/** The actions, in the order that the filter offers them. */
export const auditActions = Object.keys(actions) as AuditAction[];

/**
 * The filters of the audit log's page, which its address holds: an account,
 * an action, a project, and a range of days, from the first to the last,
 * each day as a date field writes it, YYYY-MM-DD, of the browser's calendar.
 */
export interface AuditSearch {
  actor?: string;
  action?: AuditAction;
  project?: string;
  from?: string;
  to?: string;
}

/**
 * Returns the filters that a page's search holds, each of which is left out
 * where the search holds none of its kind, as an ID of another kind or a
 * day that is no date, so that the page shows what it would without it.
 */
export function auditSearchOf(search: Record<string, unknown>): AuditSearch {
  return {
    actor: searchId("user", search.actor),
    action: auditActions.find((a) => a === search.action),
    project: searchId("project", search.project),
    from: dayOf(search.from),
    to: dayOf(search.to),
  };
}

/** Reports whether search filters the audit log by anything. */
export function filtered(search: AuditSearch): boolean {
  return Object.values(search).some((v) => v !== undefined);
}

/**
 * Returns value if it is a day as a date field writes it, YYYY-MM-DD, of a
 * date that the calendar has, or undefined.
 */
export function dayOf(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return undefined;
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
    ? value
    : undefined;
}

/**
 * Returns the instant at which the browser's day starts, days after the day
 * day, as the API takes a time: in UTC, with its offset, as RFC 3339 writes
 * it.
 */
function midnight(day: string, days = 0): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date + days).toISOString();
}

/**
 * Returns the filters of search as the API's query: the range of days from
 * the start of its first day to the start of the day after its last, as
 * the browser's calendar has them, since the server keeps the entries made
 * before to.
 */
export function auditFilterQuery(search: AuditSearch) {
  return {
    actor: search.actor,
    action: search.action,
    project: search.project,
    from: search.from === undefined ? undefined : midnight(search.from),
    to: search.to === undefined ? undefined : midnight(search.to, 1),
  } satisfies AuditQuery;
}

/** How many entries a page of the list holds. */
const pageSize = 50;

/**
 * The entries of the audit log of the workspace that search keeps, newest
 * first, a page at a time, which only its owners and admins read (§5.6).
 */
export function auditLogQuery(workspaceId: string, search: AuditSearch) {
  return pagedQuery(
    [
      "workspaces",
      workspaceId,
      "audit-log",
      search.actor ?? "",
      search.action ?? "",
      search.project ?? "",
      search.from ?? "",
      search.to ?? "",
    ],
    async (query, signal): Promise<PageAuditEntryBody> =>
      (
        await api.call(
          "listAuditLog",
          {
            path: { workspace_id: workspaceId },
            query: { ...query, ...auditFilterQuery(search) },
          },
          { signal },
        )
      ).body,
    { limit: pageSize, meta: { showsRefusals: true } },
  );
}

/** A format of the audit log's export. */
export type AuditFormat = NonNullable<
  NonNullable<Operations["exportAuditLog"]["input"]["query"]>["format"]
>;

/**
 * Returns the address of the export of the entries of the audit log of the
 * workspace that search keeps, in the format, which a link downloads as the
 * server writes it, however many entries it holds, rather than reading it
 * into the page's memory first.
 */
export function auditExportHref(
  workspaceId: string,
  search: AuditSearch,
  format: AuditFormat,
): string {
  const query = new URLSearchParams({ format });
  for (const [key, value] of Object.entries(auditFilterQuery(search))) {
    if (value !== undefined) {
      query.set(key, value);
    }
  }
  return `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/audit-log/export?${query}`;
}

/**
 * Asks the server whether it would export the audit log of the workspace,
 * with what it would refuse an export with, as a link's download says
 * nothing of why it failed: an export of the empty range of now to now,
 * which the server checks as any other, and which holds no entry.
 */
export async function checkAuditExport(workspaceId: string): Promise<void> {
  const now = new Date().toISOString();
  await api.call("exportAuditLog", {
    path: { workspace_id: workspaceId },
    query: { format: "jsonl", from: now, to: now },
  });
}
