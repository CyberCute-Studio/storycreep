import type { AuditEntryBody } from "@storycreep/shared/api";
import { formatDateTime } from "@storycreep/shared/i18n";
import {
  useInfiniteQuery,
  useMutation,
  useSuspenseQuery,
} from "@tanstack/react-query";
import {
  createFileRoute,
  Link,
  notFound,
  useRouter,
} from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { definedOf, tagClass } from "../admin/controls";
import { refusalOf } from "../auth/refusal";
import { found } from "../shell/found";
import { Button, MoreButton } from "../ui/Button";
import { SelectField, TextField } from "../ui/Field";
import { Page, RefusalAlert, Status, textLink } from "../ui/Page";
import {
  type AuditFormat,
  type AuditSearch,
  auditActions,
  auditExportHref,
  auditLogQuery,
  auditMembersQuery,
  auditProjectsQuery,
  auditSearchOf,
  checkAuditExport,
  filtered,
  sameSearch,
} from "../workspace/auditLog";
import { managesWorkspace, workspaceQuery } from "../workspace/queries";

export const Route = createFileRoute("/workspaces/$workspaceId/audit-log")({
  validateSearch: (search: Record<string, unknown>): AuditSearch =>
    auditSearchOf(search),
  loader: async ({ context: { queryClient }, params }) => {
    const workspace = await found(
      queryClient.ensureQueryData(workspaceQuery(params.workspaceId)),
    );
    // Only its owners and admins read a workspace's audit log (§5.6).
    if (!managesWorkspace(workspace.role)) {
      throw notFound();
    }
    // A user whom another removed from the workspace since the page read it
    // is answered as for a workspace that does not exist, as the members and
    // the projects that the filters offer are read.
    await found(
      Promise.all([
        queryClient.ensureQueryData(auditMembersQuery(params.workspaceId)),
        queryClient.ensureQueryData(auditProjectsQuery(params.workspaceId)),
      ]),
    );
  },
  component: AuditLog,
});

/** The value of a filter's choice of every entry, whatever the filter is of. */
const any = "";

/**
 * The last day that a date field takes, of the year 9999: a date field
 * without a last day takes a year of up to six digits, as one digit too
 * many typed makes it, which is no filter (dayOf), and which would clear
 * the field; with it, the year takes four, after which the field moves on.
 */
const lastDay = "9999-12-31";

/** Returns the words of how an entry ended, or the server's own word for one that the app does not know. */
function resultLabel(t: TFunction, result: string): string {
  switch (result) {
    case "success":
      return t("audit_log.result.success");
    case "failure":
      return t("audit_log.result.failure");
    case "denied":
      return t("audit_log.result.denied");
  }
  return result;
}

// A workspace's audit log (PRD FR-TEN-08, plan note N138), for its owners
// and admins: what was done in it, newest first, a page at a time, filtered
// by who did it, the action, the project, and a range of days, which the
// page's address holds, so that Back and a link reach a filter, and the
// export of what the filters keep, as CSV or JSON Lines, which the browser
// downloads as the server writes it.
function AuditLog() {
  const { t } = useTranslation();
  const { workspaceId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const workspace = useSuspenseQuery(workspaceQuery(workspaceId)).data;
  const list = useInfiniteQuery(auditLogQuery(workspaceId, search));
  const entries = list.data?.pages.flatMap((page) => page.items) ?? [];
  // What the filters offer of the members and the projects: every one of
  // them, beside what the address names that they do not hold, as a former
  // member or a project deleted for good, which an entry's own link to its
  // filter names.
  const members = useSuspenseQuery(auditMembersQuery(workspaceId)).data;
  const projects = useSuspenseQuery(auditProjectsQuery(workspaceId)).data;
  // Display names are not unique: members who share one are told apart by
  // their email addresses, which owners and admins see, or else their IDs.
  const named = new Map<string, number>();
  for (const m of members) {
    named.set(m.display_name, (named.get(m.display_name) ?? 0) + 1);
  }
  const people = new Map(
    members.map((m) => [
      m.user_id,
      (named.get(m.display_name) ?? 0) > 1
        ? t("audit_log.actor_choice", {
            name: m.display_name,
            email: m.email ?? m.user_id,
          })
        : m.display_name,
    ]),
  );
  // An entry names who did it as the filter does, so that members who share
  // a display name are told apart there too, and one who is no longer a
  // member, who shares theirs with one who is, by their ID.
  const actorName = ({
    actor_user_id: id,
    actor_name: name,
  }: AuditEntryBody): string | undefined => {
    if (id !== undefined && people.has(id)) {
      return people.get(id);
    }
    return id !== undefined && name !== undefined && named.has(name)
      ? t("audit_log.actor_choice", { name, email: id })
      : name;
  };
  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  const set = (next: Partial<AuditSearch>, replace = false) =>
    void navigate({ search: definedOf({ ...search, ...next }), replace });
  // The date field that has put an entry of its own in the history since it
  // took the focus. A date field reports a date as each digit of its year is
  // typed, as 0002, 0020, 0202, and then 2026, and as each digit of its day
  // and its month is, so each change after the first replaces that entry,
  // rather than add one, and Back undoes what was typed in one press; until
  // the field loses the focus, or the history goes back or forward, as Back
  // takes it while the field keeps the focus, whose entry a change then
  // keeps.
  const typing = useRef<"from" | "to" | undefined>(undefined);
  const router = useRouter();
  useEffect(
    () =>
      router.history.subscribe(({ action }) => {
        if (action.type !== "PUSH" && action.type !== "REPLACE") {
          typing.current = undefined;
        }
      }),
    [router],
  );
  const setDay = (field: "from" | "to", value: string) => {
    const replace = typing.current === field;
    typing.current = field;
    const day = value || undefined;
    set(field === "from" ? { from: day } : { to: day }, replace);
  };
  const leaveDay = () => {
    typing.current = undefined;
  };
  return (
    <Page
      title={t("audit_log.title")}
      documentTitle={t("workspace.page_title", {
        page: t("audit_log.title"),
        workspace: workspace.name,
      })}
      width="wide"
    >
      <p>{t("audit_log.intro")}</p>
      <p className="text-fg-muted">{t("audit_log.personal_data")}</p>
      <search className="space-y-2">
        <div className="flex flex-wrap items-end gap-4">
          <SelectField
            label={t("audit_log.actor")}
            value={search.actor ?? any}
            onChange={(event) => {
              const value = event.currentTarget.value;
              set({ actor: value === any ? undefined : value });
            }}
          >
            <option value={any}>{t("audit_log.actor_any")}</option>
            {search.actor !== undefined && !people.has(search.actor) && (
              <option value={search.actor}>{search.actor}</option>
            )}
            {[...people].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={t("audit_log.action")}
            value={search.action ?? any}
            onChange={(event) => {
              const value = event.currentTarget.value;
              set({ action: auditActions.find((a) => a === value) });
            }}
          >
            <option value={any}>{t("audit_log.action_any")}</option>
            {auditActions.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={t("audit_log.project")}
            value={search.project ?? any}
            onChange={(event) => {
              const value = event.currentTarget.value;
              set({ project: value === any ? undefined : value });
            }}
          >
            <option value={any}>{t("audit_log.project_any")}</option>
            {search.project !== undefined &&
              !projectNames.has(search.project) && (
                <option value={search.project}>{search.project}</option>
              )}
            {[...projectNames].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </SelectField>
          <TextField
            label={t("audit_log.from")}
            type="date"
            value={search.from ?? ""}
            max={search.to ?? lastDay}
            onChange={(event) => setDay("from", event.currentTarget.value)}
            onBlur={leaveDay}
          />
          <TextField
            label={t("audit_log.to")}
            type="date"
            value={search.to ?? ""}
            min={search.from}
            max={lastDay}
            onChange={(event) => setDay("to", event.currentTarget.value)}
            onBlur={leaveDay}
          />
        </div>
        {filtered(search) && (
          <p>
            <Link
              to="/workspaces/$workspaceId/audit-log"
              params={{ workspaceId }}
              search={{}}
              className={`inline-flex min-h-11 items-center ${textLink}`}
            >
              {t("audit_log.clear")}
            </Link>
          </p>
        )}
      </search>
      {/* The page of another workspace's log, which the router shows without
          mounting the page again, says nothing of this one's export, and a
          check of it that answers after it downloads nothing. */}
      <AuditExport
        key={workspaceId}
        workspaceId={workspaceId}
        search={search}
      />
      <RefusalAlert refusal={refusalOf(list.error, t)} />
      <Status message={list.isPending ? t("audit_log.loading") : undefined} />
      {list.isSuccess && entries.length === 0 && (
        <p className="text-fg-muted">
          {filtered(search) ? t("audit_log.none_kept") : t("audit_log.none")}
        </p>
      )}
      <ul className="space-y-3" aria-label={t("audit_log.list")}>
        {entries.map((entry) => (
          <AuditItem
            key={entry.id}
            entry={entry}
            search={search}
            workspaceId={workspaceId}
            actorName={actorName(entry)}
            projectName={
              entry.project_id === undefined
                ? undefined
                : projectNames.get(entry.project_id)
            }
          />
        ))}
      </ul>
      <MoreButton list={list}>{t("audit_log.more")}</MoreButton>
    </Page>
  );
}

/** The classes of a link that filters the list by what an entry names. */
const filterLink = `inline-flex min-h-11 items-center ${textLink}`;

function AuditItem({
  entry,
  search,
  workspaceId,
  actorName,
  projectName,
}: {
  entry: AuditEntryBody;
  search: AuditSearch;
  workspaceId: string;
  /**
   * The name of who did it, as the filter of who did it names them, or
   * undefined for an account that no longer exists.
   */
  actorName?: string;
  /** The name of the entry's project, if the page has read it. */
  projectName?: string;
}) {
  const { t, i18n } = useTranslation();
  const actionId = useId();
  const actor =
    entry.actor_user_id === undefined
      ? t("audit_log.no_actor")
      : (actorName ?? t("audit_log.former_member"));
  const project = projectName ?? entry.project_id ?? "";
  const details = Object.keys(entry.metadata).length > 0;
  return (
    <li
      className="space-y-2 rounded-md border border-border p-4"
      aria-labelledby={actionId}
    >
      <p className="flex flex-wrap items-center gap-2 font-medium">
        <span id={actionId} className="font-mono break-all">
          {entry.action}
        </span>
        <span className={tagClass}>{resultLabel(t, entry.result)}</span>
      </p>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
        <dt className="text-fg-muted">{t("audit_log.when")}</dt>
        <dd>{formatDateTime(i18n.language, new Date(entry.created_at))}</dd>
        <dt className="text-fg-muted">{t("audit_log.who")}</dt>
        <dd className="break-words">
          <span>{actor}</span>
          {entry.actor_token_id !== undefined && (
            <span> {t("audit_log.token", { id: entry.actor_token_id })}</span>
          )}
          {entry.actor_user_id !== undefined &&
            entry.actor_user_id !== search.actor && (
              <>
                <br />
                <Link
                  to="/workspaces/$workspaceId/audit-log"
                  params={{ workspaceId }}
                  search={definedOf({ ...search, actor: entry.actor_user_id })}
                  className={filterLink}
                >
                  {t("audit_log.only_actor", {
                    // An account that no longer exists is named by its ID,
                    // as the filter of who did what then names it.
                    name: actorName ?? entry.actor_user_id,
                  })}
                </Link>
              </>
            )}
        </dd>
        {entry.subject_id !== undefined && (
          <>
            <dt className="text-fg-muted">{t("audit_log.subject")}</dt>
            <dd className="break-all">
              <span>{entry.subject_kind}</span>{" "}
              <span className="font-mono">{entry.subject_id}</span>
            </dd>
          </>
        )}
        {entry.project_id !== undefined && (
          <>
            <dt className="text-fg-muted">{t("audit_log.project")}</dt>
            <dd className="break-words">
              <span>{project}</span>
              {entry.project_id !== search.project && (
                <>
                  <br />
                  <Link
                    to="/workspaces/$workspaceId/audit-log"
                    params={{ workspaceId }}
                    search={definedOf({ ...search, project: entry.project_id })}
                    className={filterLink}
                  >
                    {t("audit_log.only_project", { name: project })}
                  </Link>
                </>
              )}
            </dd>
          </>
        )}
        {entry.ip !== undefined && (
          <>
            <dt className="text-fg-muted">{t("audit_log.ip")}</dt>
            <dd className="font-mono break-all">{entry.ip}</dd>
          </>
        )}
        {entry.user_agent !== undefined && (
          <>
            <dt className="text-fg-muted">{t("audit_log.user_agent")}</dt>
            <dd className="break-all">{entry.user_agent}</dd>
          </>
        )}
        {entry.request_id !== undefined && (
          <>
            <dt className="text-fg-muted">{t("audit_log.request")}</dt>
            <dd className="font-mono break-all">{entry.request_id}</dd>
          </>
        )}
        {details && (
          <>
            <dt className="text-fg-muted">{t("audit_log.details")}</dt>
            <dd className="font-mono break-all">
              {JSON.stringify(entry.metadata)}
            </dd>
          </>
        )}
      </dl>
    </li>
  );
}

/**
 * The export of the entries that the filters keep, in the format chosen:
 * a check of the server's first, which says why it would refuse the export,
 * as a plan without it, or a rate limit that has no request left for it,
 * since a link's download that the server refuses fails without a word, and
 * then a download of the export's address, which the browser saves as it
 * arrives, however many entries it holds.
 */
function AuditExport({
  workspaceId,
  search,
}: {
  workspaceId: string;
  search: AuditSearch;
}) {
  const { t } = useTranslation();
  const [format, setFormat] = useState<AuditFormat>("csv");
  const titleId = useId();
  const download = useMutation({
    mutationFn: ({ kept }: { kept: AuditSearch; chosen: AuditFormat }) =>
      checkAuditExport(workspaceId, kept),
  });
  // The check and the download share the filters and the format of the
  // click, whatever the page shows by the time the check answers; a check
  // that answers once the page is gone, which a callback of mutate is not
  // called for, downloads nothing.
  const start = () =>
    download.mutate(
      { kept: search, chosen: format },
      {
        onSuccess: (check, { kept, chosen }) => {
          if (!check.ready) {
            return;
          }
          const link = document.createElement("a");
          link.href = auditExportHref(workspaceId, kept, chosen);
          // The server names the file (Content-Disposition).
          link.download = "";
          link.hidden = true;
          // An engine may not follow a link outside the document, as with
          // saveDownload of a release.
          document.body.append(link);
          link.click();
          link.remove();
        },
      },
    );
  // What the last check found is of its filters and its format, and the
  // page says it only while they are the page's, rather than of a download
  // that the user has not asked for.
  const asked = download.variables;
  const current =
    asked !== undefined &&
    asked.chosen === format &&
    sameSearch(asked.kept, search);
  const limited =
    current && download.data?.ready === false
      ? {
          message:
            download.data.seconds === undefined
              ? t("error.rate_limited_soon")
              : t("error.rate_limited", { seconds: download.data.seconds }),
          fields: {},
        }
      : undefined;
  return (
    <section aria-labelledby={titleId} className="space-y-2">
      <h2 id={titleId} className="text-lg font-semibold">
        {t("audit_log.export_title")}
      </h2>
      <p>{t("audit_log.export_intro")}</p>
      <div className="flex flex-wrap items-end gap-4">
        <SelectField
          label={t("audit_log.format")}
          value={format}
          onChange={(event) =>
            setFormat(event.currentTarget.value === "jsonl" ? "jsonl" : "csv")
          }
        >
          <option value="csv">{t("audit_log.format_csv")}</option>
          <option value="jsonl">{t("audit_log.format_jsonl")}</option>
        </SelectField>
        <Button disabled={download.isPending} onClick={start}>
          {t("audit_log.download")}
        </Button>
      </div>
      <RefusalAlert
        refusal={
          current ? (refusalOf(download.error, t) ?? limited) : undefined
        }
      />
    </section>
  );
}
