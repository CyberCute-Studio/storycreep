// What the audit log's page of a workspace reads of the server (PRD
// FR-TEN-08, plan note N138): the entries of its audit log that the filters
// of the page's address keep, newest first, a page at a time, the members
// and the projects that the filters offer, and the address of their export,
// which the browser downloads as it arrives.

import type {
  MemberBody,
  Operations,
  PageAuditEntryBody,
  ProjectBody,
} from "@storycreep/shared/api";
import { queryOptions } from "@tanstack/react-query";
import { allAtOnce, api, everyPage, pagedQuery } from "../api";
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
  "playtest_link.create": true,
  "playtest_link.revoke": true,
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

/** Reports whether a and b filter the audit log alike. */
export function sameSearch(a: AuditSearch, b: AuditSearch): boolean {
  return (
    a.actor === b.actor &&
    a.action === b.action &&
    a.project === b.project &&
    a.from === b.from &&
    a.to === b.to
  );
}

/**
 * Returns value if it is a day as a date field writes it, YYYY-MM-DD, of a
 * date that the calendar has, or undefined: of any year that it writes, of
 * the first hundred too, as a date field writes the year 0002 while 2026 is
 * typed into it, and which Date's constructor would take for 1902.
 */
export function dayOf(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return undefined;
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? value
    : undefined;
}

/**
 * Returns the instant at which the browser's day starts, days after the day
 * day, of any year, as the API takes a time: in UTC, with its offset, as RFC
 * 3339 writes it, or undefined for an instant before the year 0000 or past
 * the year 9999, which RFC 3339 cannot write, and which toISOString writes
 * with a sign and six digits of its year.
 */
function midnight(day: string, days = 0): string | undefined {
  const [year, month, date] = day.split("-").map(Number);
  // setFullYear, unlike Date's constructor, keeps a year below 100 as it is.
  const start = new Date(2000, 0, 1);
  start.setFullYear(year, month - 1, date + days);
  const instant = start.toISOString();
  return /^\d{4}-/.test(instant) ? instant : undefined;
}

/**
 * Returns the filters of search as the API's query: the range of days from
 * the start of its first day to the start of the day after its last, as
 * the browser's calendar has them, since the server keeps the entries made
 * before to. A last day whose next midnight is past the year 9999, which
 * the API cannot be asked for, ends the range nowhere, since every entry
 * was made before it, and a first day whose midnight is before the year
 * 0000, as the first day of that year is east of UTC, starts it nowhere,
 * since every entry was made after it.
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

/**
 * The members of the workspace, every page of them, whom the filter of who
 * did what offers by their names: as few as a workspace's members are, the
 * filter offers them all, rather than the first page of them.
 */
export function auditMembersQuery(workspaceId: string) {
  return queryOptions({
    queryKey: ["workspaces", workspaceId, "members", "every"],
    queryFn: ({ signal }): Promise<MemberBody[]> =>
      everyPage(
        async (cursor) =>
          (
            await api.call(
              "listMembers",
              {
                path: { workspace_id: workspaceId },
                query: { cursor, limit: allAtOnce },
              },
              { signal },
            )
          ).body,
      ),
    meta: { showsNotFound: true },
  });
}

/** A project that the filter of the project offers, by its name. */
export type AuditProject = Pick<ProjectBody, "id" | "name">;

/**
 * The projects of the workspace, every page of them, those in its trash
 * after the others, which its owners and admins may list too, which the
 * filter of the project offers by their names, as auditMembersQuery reads
 * its members, so that the entries of a project in the trash, as its
 * deletion's, name it as those of any other do.
 */
export function auditProjectsQuery(workspaceId: string) {
  return queryOptions({
    queryKey: ["workspaces", workspaceId, "projects", "every", "trash"],
    queryFn: async ({ signal }): Promise<AuditProject[]> => {
      const [projects, trashed] = await Promise.all([
        everyPage(
          async (cursor) =>
            (
              await api.call(
                "listProjects",
                {
                  path: { workspace_id: workspaceId },
                  query: { cursor, limit: allAtOnce },
                },
                { signal },
              )
            ).body,
        ),
        everyPage(
          async (cursor) =>
            (
              await api.call(
                "listTrashedProjects",
                {
                  path: { workspace_id: workspaceId },
                  query: { cursor, limit: allAtOnce },
                },
                { signal },
              )
            ).body,
        ),
      ]);
      return [...projects, ...trashed].map(({ id, name }) => ({ id, name }));
    },
    meta: { showsNotFound: true },
  });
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
 * What the server's check of an export of the audit log found: that the
 * export may begin, or that the rate limit of exports has no request left
 * for it until its window ends, in seconds, if the server says when.
 */
export type AuditExportCheck =
  | { ready: true }
  | { ready: false; seconds: number | undefined };

/**
 * Asks the server whether it would export the audit log of the workspace
 * that search keeps, with what it would refuse an export with, as a link's
 * download says nothing of why it failed: an export of the same filters
 * over the empty range of now to now, which the server checks as any other,
 * and which holds no entry. The check counts in the rate limit of exports,
 * as the export does, so an answer that leaves the limit no request
 * (RateLimit-Remaining) says that the export would be refused, which the
 * check reports, rather than let the download fail without a word.
 */
export async function checkAuditExport(
  workspaceId: string,
  search: AuditSearch,
): Promise<AuditExportCheck> {
  const now = new Date().toISOString();
  const { response } = await api.call("exportAuditLog", {
    path: { workspace_id: workspaceId },
    query: { ...auditFilterQuery(search), format: "jsonl", from: now, to: now },
  });
  if (response.headers.get("RateLimit-Remaining")?.trim() !== "0") {
    return { ready: true };
  }
  const seconds = Number.parseInt(
    response.headers.get("RateLimit-Reset") ?? "",
    10,
  );
  return {
    ready: false,
    seconds: Number.isFinite(seconds) ? seconds : undefined,
  };
}
