import type { AdminJobBody } from "@storycreep/shared/api";
import { formatDateTime } from "@storycreep/shared/i18n";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmedButton, definedOf, tagClass } from "../admin/controls";
import {
  adminJobsQuery,
  type JobCategory,
  type JobsSearch,
  jobCategories,
  notFoundIfRefused,
  overviewQuery,
  queryOf,
  readAdminAgain,
} from "../admin/queries";
import { api, sessionQuery } from "../api";
import { refusalOf } from "../auth/refusal";
import { csrfHeaders } from "../auth/session";
import { Button, MoreButton } from "../ui/Button";
import { SelectField } from "../ui/Field";
import { Alert, Page, RefusalAlert, Status } from "../ui/Page";

export const Route = createFileRoute("/admin/jobs")({
  validateSearch: (search: Record<string, unknown>): JobsSearch => ({
    category: jobCategories.find((c) => c === search.category),
    kind: queryOf(search.kind),
  }),
  component: Jobs,
});

/** The value of a filter's choice of every job, whatever the filter is of. */
const any = "";

/** Returns the name of a category of jobs, as the filter and the overview name it. */
function categoryLabel(t: TFunction, category: JobCategory): string {
  switch (category) {
    case "queued":
      return t("admin_jobs.category.queued");
    case "running":
      return t("admin_jobs.category.running");
    case "failed":
      return t("admin_jobs.category.failed");
    case "dead":
      return t("admin_jobs.category.dead");
  }
}

/** Returns the name of a job's state in the queue. */
function stateLabel(t: TFunction, state: AdminJobBody["state"]): string {
  switch (state) {
    case "available":
      return t("admin_jobs.state.available");
    case "scheduled":
      return t("admin_jobs.state.scheduled");
    case "pending":
      return t("admin_jobs.state.pending");
    case "running":
      return t("admin_jobs.state.running");
    case "retryable":
      return t("admin_jobs.state.retryable");
    case "discarded":
      return t("admin_jobs.state.discarded");
    case "cancelled":
      return t("admin_jobs.state.cancelled");
    case "completed":
      return t("admin_jobs.state.completed");
  }
}

// The instance's background jobs (PRD FR-JOBS-02), newest first, a page at
// a time, which wait, run, failed their last attempt, or are dead, filtered
// by their category and their kind, which the address holds: each with its
// attempts, its arguments, which name no content, and the error of its
// last failed attempt, and Retry, which runs a failed or dead job again as
// the same job, never twice (AC2), and Cancel, which ends one that waits or
// runs, each offered where the job allows it.
function Jobs() {
  const { t } = useTranslation();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const list = useInfiniteQuery(adminJobsQuery(search));
  // The kinds that the filter offers, of the jobs that are not completed.
  const overview = useQuery(overviewQuery);
  notFoundIfRefused(list.error);
  notFoundIfRefused(overview.error);
  const jobs = list.data?.pages.flatMap((page) => page.items) ?? [];
  const kinds = (overview.data?.jobs.kinds ?? []).map((k) => k.kind);
  // What the latest change did is the page's to say, rather than its
  // item's, which the change may take from the list, as a retry does from
  // the list of the failed jobs.
  const [done, setDone] = useState<string>();
  const set = (next: Partial<JobsSearch>) => {
    setDone(undefined);
    void navigate({ search: definedOf({ ...search, ...next }) });
  };
  return (
    <Page title={t("admin_jobs.title")} width="wide">
      <p>{t("admin_jobs.intro")}</p>
      <search>
        <div className="flex flex-wrap items-end gap-4">
          <SelectField
            label={t("admin_jobs.category_filter")}
            value={search.category ?? any}
            onChange={(event) => {
              const value = event.currentTarget.value;
              set({ category: jobCategories.find((c) => c === value) });
            }}
          >
            <option value={any}>{t("admin_jobs.category_any")}</option>
            {jobCategories.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(t, c)}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={t("admin_jobs.kind")}
            value={search.kind ?? any}
            onChange={(event) => {
              const value = event.currentTarget.value;
              set({ kind: value === any ? undefined : value });
            }}
          >
            <option value={any}>{t("admin_jobs.kind_any")}</option>
            {/* A kind that the address names which no job waits, runs, or
                failed of, as once its jobs have completed, is offered too,
                so that the filter shows what it is. */}
            {search.kind !== undefined && !kinds.includes(search.kind) && (
              <option value={search.kind}>{search.kind}</option>
            )}
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </SelectField>
        </div>
      </search>
      <Status message={done} />
      <RefusalAlert refusal={refusalOf(list.error, t)} />
      {list.isSuccess && jobs.length === 0 && (
        <p className="text-fg-muted">{t("admin_jobs.none")}</p>
      )}
      <ul className="space-y-3" aria-label={t("admin_jobs.list")}>
        {jobs.map((job) => (
          <JobItem key={job.id} job={job} onDone={setDone} />
        ))}
      </ul>
      <MoreButton list={list}>{t("admin_jobs.more")}</MoreButton>
    </Page>
  );
}

function JobItem({
  job,
  onDone,
}: {
  job: AdminJobBody;
  /** Says what a change of the job did. */
  onDone: (message: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const session = useSuspenseQuery(sessionQuery).data;
  const client = useQueryClient();
  const kindId = useId();
  const idId = useId();
  const locale = i18n.language;
  const id = String(job.id);
  // A job that the server refuses to retry or cancel, as one that has run
  // or ended since the page listed it, is read again, with what it allows
  // now, beside the refusal, as once it was changed.
  const readAgain = () => readAdminAgain(client);
  const refusals = {
    job_not_retryable: t("admin_jobs.error.not_retryable"),
    job_not_cancellable: t("admin_jobs.error.not_cancellable"),
    job_duplicate: t("admin_jobs.error.duplicate"),
    not_found: t("admin_jobs.error.not_found"),
  };
  const retry = useMutation({
    mutationFn: async () =>
      (
        await api.call("retryAdminJob", {
          path: { job_id: job.id },
          headers: csrfHeaders(session),
        })
      ).body,
    onSuccess: () => {
      onDone(t("admin_jobs.retried", { id, kind: job.kind }));
      return readAgain();
    },
    onError: readAgain,
  });
  const cancel = useMutation({
    mutationFn: async () =>
      (
        await api.call("cancelAdminJob", {
          path: { job_id: job.id },
          headers: csrfHeaders(session),
        })
      ).body,
    onSuccess: () => {
      onDone(t("admin_jobs.cancelled", { id, kind: job.kind }));
      return readAgain();
    },
    onError: readAgain,
  });
  const describedBy = `${kindId} ${idId}`;
  const date = (at: string) => formatDateTime(locale, new Date(at));
  return (
    <li className="space-y-2 rounded-md border border-border p-4">
      <p className="flex flex-wrap items-center gap-2 font-medium">
        <span id={kindId} className="font-mono break-all">
          {job.kind}
        </span>
        <span className={tagClass}>{stateLabel(t, job.state)}</span>
      </p>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
        <dt className="text-fg-muted">{t("admin_jobs.id")}</dt>
        <dd id={idId}>{id}</dd>
        <dt className="text-fg-muted">{t("admin_jobs.attempts")}</dt>
        <dd>
          {t("admin_jobs.attempts_of", {
            attempt: job.attempt,
            max: job.max_attempts,
          })}
        </dd>
        <dt className="text-fg-muted">{t("admin_jobs.created")}</dt>
        <dd>{date(job.created_at)}</dd>
        <dt className="text-fg-muted">{t("admin_jobs.scheduled")}</dt>
        <dd>{date(job.scheduled_at)}</dd>
        {job.attempted_at !== undefined && (
          <>
            <dt className="text-fg-muted">{t("admin_jobs.attempted")}</dt>
            <dd>{date(job.attempted_at)}</dd>
          </>
        )}
        {job.finalized_at !== undefined && (
          <>
            <dt className="text-fg-muted">{t("admin_jobs.finalized")}</dt>
            <dd>{date(job.finalized_at)}</dd>
          </>
        )}
        <dt className="text-fg-muted">{t("admin_jobs.args")}</dt>
        <dd className="font-mono break-all">{JSON.stringify(job.args)}</dd>
      </dl>
      {job.last_error !== undefined && (
        <div className="space-y-1 text-sm">
          <p className="text-fg-muted">
            {t("admin_jobs.last_error", { count: job.errors })}
          </p>
          <pre className="rounded-md border border-border bg-surface p-2 font-mono break-words whitespace-pre-wrap">
            {job.last_error}
          </pre>
        </div>
      )}
      <Alert
        message={refusalOf(retry.error, t, undefined, refusals)?.message}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          aria-describedby={describedBy}
          disabled={!job.retryable || retry.isPending}
          onClick={() => retry.mutate()}
        >
          {t("admin_jobs.retry")}
        </Button>
        <ConfirmedButton
          label={t("admin_jobs.cancel")}
          describedBy={describedBy}
          title={t("admin_jobs.cancel_title", { id, kind: job.kind })}
          description={t("admin_jobs.cancel_body")}
          confirm={t("admin_jobs.cancel_confirm")}
          cancel={t("admin_jobs.keep")}
          request={cancel}
          disabled={!job.cancellable}
          onConfirm={(close) => cancel.mutate(undefined, { onSuccess: close })}
          refusal={
            <Alert
              message={refusalOf(cancel.error, t, undefined, refusals)?.message}
            />
          }
        />
      </div>
    </li>
  );
}
