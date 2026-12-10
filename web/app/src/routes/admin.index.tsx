import { type AdminOverviewBody, ApiError } from "@storycreep/shared/api";
import {
  formatDateTime,
  formatNumber,
  formatRelativeTime,
} from "@storycreep/shared/i18n";
import { useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import { tagClass } from "../admin/controls";
import { adminFound, overviewQuery } from "../admin/queries";
import { accountQuery, api, sessionQuery } from "../api";
import { refusalOf } from "../auth/refusal";
import { csrfHeaders } from "../auth/session";
import { Button } from "../ui/Button";
import { Alert, Page, Status, TextLink, textLink } from "../ui/Page";
import { formatBytes } from "../workspace/Usage";

export const Route = createFileRoute("/admin/")({
  loader: ({ context }) =>
    adminFound(context.queryClient.ensureQueryData(overviewQuery)),
  component: Overview,
});

/** The classes of a section's list of what it says. */
const details = "grid gap-x-6 gap-y-1 sm:grid-cols-[max-content_1fr]";

/** The classes of a box that warns of what the operator has to do. */
const warning =
  "space-y-1 rounded-md border border-danger px-4 py-3 text-danger";

// The overview of the instance (PRD FR-ADMIN-03): a warning where no backup
// has been taken, or the last is more than 7 days old (R13), and one of
// migrations that the database has yet to apply; the server's build, the
// database, the health of the job queue, with each kind's jobs, what the
// instance holds, and whether it sends email, which a test message checks.
function Overview() {
  const { t, i18n } = useTranslation();
  const overview = useSuspenseQuery(overviewQuery).data;
  const locale = i18n.language;
  const pending = overview.database.pending ?? [];
  const lastBackup = overview.backup.last_backup_at;
  return (
    <Page title={t("admin_overview.title")} width="wide">
      {overview.backup.warning && (
        <div className={warning}>
          <p className="font-semibold">{t("admin_overview.backup_warning")}</p>
          <p>
            {lastBackup === undefined
              ? t("admin_overview.backup_none")
              : t("admin_overview.backup_old", {
                  date: formatDateTime(locale, new Date(lastBackup)),
                })}
          </p>
        </div>
      )}
      {pending.length > 0 && (
        <div className={warning}>
          <p className="font-semibold">
            {t("admin_overview.migrations_pending", {
              count: pending.length,
            })}
          </p>
          <p>{t("admin_overview.migrations_pending_body")}</p>
        </div>
      )}
      <Section title={t("admin_overview.build")}>
        <dl className={details}>
          <dt className="text-fg-muted">{t("admin_overview.version")}</dt>
          <dd className="break-words">{overview.version.version}</dd>
          <dt className="text-fg-muted">{t("admin_overview.commit")}</dt>
          <dd className="break-all">
            {overview.version.commit === ""
              ? t("admin_overview.not_recorded")
              : overview.version.commit}
          </dd>
          <dt className="text-fg-muted">{t("admin_overview.commit_time")}</dt>
          <dd>
            {overview.version.commit_time === ""
              ? t("admin_overview.not_recorded")
              : formatDateTime(locale, new Date(overview.version.commit_time))}
          </dd>
          <dt className="text-fg-muted">{t("admin_overview.go")}</dt>
          <dd>{overview.version.go}</dd>
          <dt className="text-fg-muted">{t("admin_overview.os")}</dt>
          <dd>{overview.version.os}</dd>
          <dt className="text-fg-muted">{t("admin_overview.arch")}</dt>
          <dd>{overview.version.arch}</dd>
        </dl>
      </Section>
      <Section title={t("admin_overview.database")}>
        <dl className={details}>
          <dt className="text-fg-muted">{t("admin_overview.postgres")}</dt>
          <dd className="break-words">{overview.database.postgres_version}</dd>
          <dt className="text-fg-muted">{t("admin_overview.migration")}</dt>
          <dd>{formatNumber(locale, overview.database.migration)}</dd>
          <dt className="text-fg-muted">
            {t("admin_overview.pending_migrations")}
          </dt>
          <dd>
            {pending.length === 0
              ? t("admin_overview.none")
              : pending.map((m) => formatNumber(locale, m)).join(", ")}
          </dd>
        </dl>
      </Section>
      <Jobs jobs={overview.jobs} />
      <Section title={t("admin_overview.contents")}>
        <dl className={details}>
          <dt className="text-fg-muted">{t("admin_overview.accounts")}</dt>
          <dd>{statusCounts(t, overview.counts.users)}</dd>
          <dt className="text-fg-muted">{t("admin_overview.workspaces")}</dt>
          <dd>{statusCounts(t, overview.counts.workspaces)}</dd>
          <dt className="text-fg-muted">{t("admin_overview.projects")}</dt>
          <dd>{formatNumber(locale, overview.counts.projects)}</dd>
          <dt className="text-fg-muted">{t("admin_overview.assets")}</dt>
          <dd>{formatNumber(locale, overview.counts.assets)}</dd>
          <dt className="text-fg-muted">{t("admin_overview.releases")}</dt>
          <dd>{formatNumber(locale, overview.counts.releases)}</dd>
          <dt className="text-fg-muted">{t("admin_overview.storage")}</dt>
          <dd>{formatBytes(locale, overview.counts.storage_bytes)}</dd>
        </dl>
      </Section>
      <Section title={t("admin_overview.backups")}>
        <dl className={details}>
          <dt className="text-fg-muted">{t("admin_overview.last_backup")}</dt>
          <dd>
            {lastBackup === undefined
              ? t("admin_overview.no_backup")
              : formatDateTime(locale, new Date(lastBackup))}
          </dd>
        </dl>
      </Section>
      <Email configured={overview.email_configured} />
    </Page>
  );
}

/** A section of the overview, under its heading. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section className="space-y-3" aria-labelledby={headingId}>
      <h2 id={headingId} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** How many accounts or workspaces have each status. */
function statusCounts(
  t: TFunction,
  counts: AdminOverviewBody["counts"]["users"],
): string {
  return t("admin_overview.status_counts", {
    active: counts.active,
    suspended: counts.suspended,
    pending: counts.pending_deletion,
  });
}

/**
 * The health of the job queue: how many jobs wait, run, failed their last
 * attempt, and are dead, how long the oldest that waits has, and the same of
 * each kind, which links to the list of its jobs.
 */
function Jobs({ jobs }: { jobs: AdminOverviewBody["jobs"] }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const kinds = jobs.kinds ?? [];
  const count = (n: number) => formatNumber(locale, n);
  return (
    <Section title={t("admin_overview.jobs")}>
      <dl className={details}>
        <dt className="text-fg-muted">{t("admin_jobs.category.queued")}</dt>
        <dd>{count(jobs.queued)}</dd>
        <dt className="text-fg-muted">{t("admin_jobs.category.running")}</dt>
        <dd>{count(jobs.running)}</dd>
        <dt className="text-fg-muted">{t("admin_jobs.category.failed")}</dt>
        <dd>{count(jobs.failed)}</dd>
        <dt className="text-fg-muted">{t("admin_jobs.category.dead")}</dt>
        <dd>{count(jobs.dead)}</dd>
        <dt className="text-fg-muted">{t("admin_overview.oldest_queued")}</dt>
        <dd>
          {jobs.oldest_queued_at === undefined ? (
            t("admin_overview.none_waiting")
          ) : (
            <time dateTime={jobs.oldest_queued_at}>
              {formatRelativeTime(locale, new Date(jobs.oldest_queued_at))}
            </time>
          )}
        </dd>
      </dl>
      {kinds.length === 0 ? (
        <p className="text-fg-muted">{t("admin_overview.no_jobs")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <caption className="sr-only">
              {t("admin_overview.jobs_by_kind")}
            </caption>
            <thead>
              <tr>
                <th scope="col" className="pb-2 pe-4 text-start text-fg-muted">
                  {t("admin_jobs.kind")}
                </th>
                <th scope="col" className="pb-2 pe-4 text-end text-fg-muted">
                  {t("admin_jobs.category.queued")}
                </th>
                <th scope="col" className="pb-2 pe-4 text-end text-fg-muted">
                  {t("admin_jobs.category.running")}
                </th>
                <th scope="col" className="pb-2 pe-4 text-end text-fg-muted">
                  {t("admin_jobs.category.failed")}
                </th>
                <th scope="col" className="pb-2 text-end text-fg-muted">
                  {t("admin_jobs.category.dead")}
                </th>
              </tr>
            </thead>
            <tbody>
              {kinds.map((k) => (
                <tr key={k.kind} className="border-t border-border">
                  <th scope="row" className="py-2 pe-4 text-start font-normal">
                    <Link
                      to="/admin/jobs"
                      search={{ kind: k.kind }}
                      className={`${textLink} font-mono break-all`}
                    >
                      {k.kind}
                    </Link>
                  </th>
                  <td className="py-2 pe-4 text-end">{count(k.queued)}</td>
                  <td className="py-2 pe-4 text-end">{count(k.running)}</td>
                  <td className="py-2 pe-4 text-end">{count(k.failed)}</td>
                  <td className="py-2 text-end">{count(k.dead)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p>
        <TextLink to="/admin/jobs">{t("admin_overview.all_jobs")}</TextLink>
      </p>
    </Section>
  );
}

/**
 * Whether the instance sends email, and, where it does, the test that
 * sends a message to the signed-in admin's own address through its SMTP
 * server, which says what the server answered where it did not take it.
 */
function Email({ configured }: { configured: boolean }) {
  const { t } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const email = useQuery(accountQuery).data?.email ?? "";
  const test = useMutation({
    mutationFn: async (): Promise<EmailTest> => {
      try {
        await api.call("testAdminEmail", { headers: csrfHeaders(session) });
        return { sent: true };
      } catch (error) {
        // The SMTP server's refusal is the test's answer, which the page
        // shows, rather than an error of the app's, which the error console
        // would record, as it records every answer of 5xx.
        if (error instanceof ApiError && error.error?.code === "email_failed") {
          const reason = error.error.details?.reason;
          return {
            sent: false,
            reason: typeof reason === "string" ? reason : "",
          };
        }
        throw error;
      }
    },
  });
  return (
    <Section title={t("admin_overview.email")}>
      <p>
        {configured ? (
          <>
            <span className={tagClass}>{t("admin_overview.email_on")}</span>{" "}
            {t("admin_overview.email_on_body")}
          </>
        ) : (
          <>
            <span className={tagClass}>{t("admin_overview.email_off")}</span>{" "}
            {t("admin_overview.email_off_body")}
          </>
        )}
      </p>
      {configured && (
        <>
          <Alert message={emailRefusal(test.data, test.error, t)} />
          <Status
            message={
              test.data?.sent
                ? t("admin_overview.email_sent", { email })
                : undefined
            }
          />
          <div>
            <Button disabled={test.isPending} onClick={() => test.mutate()}>
              {t("admin_overview.email_test")}
            </Button>
          </div>
        </>
      )}
    </Section>
  );
}

/**
 * What the email test answered: that the SMTP server took the message, or
 * what it answered where it did not (502 email_failed, whose
 * details.reason says it, empty if it says nothing).
 */
type EmailTest = { sent: true } | { sent: false; reason: string };

/**
 * What the email test says of its failure: what the SMTP server answered,
 * where it did not take the message, and otherwise the refusal, as of an
 * instance that no longer sends email.
 */
function emailRefusal(
  test: EmailTest | undefined,
  error: unknown,
  t: TFunction,
): string | undefined {
  if (test !== undefined && !test.sent) {
    return test.reason !== ""
      ? t("admin_overview.email_failed", { reason: test.reason })
      : t("admin_overview.email_failed_unknown");
  }
  return refusalOf(error, t, undefined, {
    email_not_configured: t("admin_overview.email_not_configured"),
  })?.message;
}
