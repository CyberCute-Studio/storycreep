import type { AdminJobBody, AdminOverviewBody } from "@storycreep/shared/api";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp, testAccount, testSession } from "../test/app";
import { fakeApi, refused, startPage } from "../test/fake";

// The background jobs of the instance-admin area (PRD FR-JOBS-02), as the
// router shows them over a fake of the API's client: each job's attempts,
// arguments, and last error, Retry and Cancel where the job allows them,
// the list read again after each, the server's refusals in words, and the
// filters by category and kind, which the address holds.

afterEach(() => {
  vi.restoreAllMocks();
});

const admin = { ...testAccount, instance_admin: true };

const failed: AdminJobBody = {
  id: 41,
  kind: "snapshot_build",
  state: "discarded",
  category: "dead",
  attempt: 5,
  max_attempts: 5,
  created_at: "2026-12-09T10:00:00Z",
  scheduled_at: "2026-12-09T10:00:00Z",
  attempted_at: "2026-12-09T10:20:00Z",
  finalized_at: "2026-12-09T10:21:00Z",
  args: { snapshot_id: "snp_a" },
  errors: 5,
  last_error: "storage unavailable",
  retryable: true,
  cancellable: false,
};

const waiting: AdminJobBody = {
  id: 42,
  kind: "authoring_export",
  state: "available",
  category: "queued",
  attempt: 0,
  max_attempts: 3,
  created_at: "2026-12-10T10:00:00Z",
  scheduled_at: "2026-12-10T10:00:00Z",
  args: { export_id: "job_a" },
  errors: 0,
  retryable: false,
  cancellable: true,
};

/** The overview, which the kind filter reads its kinds from. */
const overview = {
  jobs: {
    queued: 1,
    running: 0,
    failed: 0,
    dead: 1,
    kinds: [
      { kind: "authoring_export", queued: 1, running: 0, failed: 0, dead: 0 },
      { kind: "snapshot_build", queued: 0, running: 0, failed: 0, dead: 1 },
    ],
  },
} as AdminOverviewBody;

function expected(answer: unknown, operation: string): unknown {
  if (answer === undefined) {
    throw new Error(`unexpected ${operation}`);
  }
  return answer;
}

/** Answers the list of jobs with jobs, and the rest with own, or as the start page's. */
function serve(
  jobs: () => AdminJobBody[],
  own?: (operation: string) => unknown,
) {
  return fakeApi((operation) => {
    const answer = own?.(operation);
    if (answer !== undefined) {
      return answer;
    }
    switch (operation) {
      case "listAdminJobs":
        return { items: jobs(), next_cursor: null };
      case "getAdminOverview":
        return overview;
    }
    return expected(startPage(operation), operation);
  });
}

function calledWith(calls: ReturnType<typeof fakeApi>, operation: string) {
  return calls.mock.calls.filter(([o]) => o === operation);
}

/** Returns the list of jobs, once it shows them. */
async function jobList() {
  const list = await screen.findByRole("list", { name: "Jobs" });
  await within(list).findAllByRole("listitem");
  return list;
}

describe("the instance's background jobs", () => {
  it("shows each job's attempts, arguments, and last error, and offers Retry and Cancel where the job allows them", async () => {
    serve(() => [waiting, failed]);
    renderApp("/admin/jobs", { session: testSession, account: admin });
    const list = await jobList();
    const dead = within(list).getAllByRole("listitem")[1];
    expect(within(dead).getByText("Discarded")).toBeDefined();
    expect(within(dead).getByText("5 of 5")).toBeDefined();
    expect(within(dead).getByText('{"snapshot_id":"snp_a"}')).toBeDefined();
    expect(
      within(dead).getByText("5 attempts failed. The last error:"),
    ).toBeDefined();
    expect(within(dead).getByText("storage unavailable")).toBeDefined();
    expect(
      within(list).getByRole("button", {
        name: "Retry",
        description: "snapshot_build 41",
      }),
    ).toHaveProperty("disabled", false);
    expect(
      within(list).getByRole("button", {
        name: "Cancel…",
        description: "snapshot_build 41",
      }),
    ).toHaveProperty("disabled", true);
    expect(
      within(list).getByRole("button", {
        name: "Retry",
        description: "authoring_export 42",
      }),
    ).toHaveProperty("disabled", true);
    expect(
      within(list).getByRole("button", {
        name: "Cancel…",
        description: "authoring_export 42",
      }),
    ).toHaveProperty("disabled", false);
  });

  it("retries a dead job, and reads the list again", async () => {
    const user = userEvent.setup();
    let job = failed;
    const calls = serve(
      () => [job],
      (operation) => {
        if (operation === "retryAdminJob") {
          job = {
            ...failed,
            state: "available",
            category: "queued",
            retryable: false,
            cancellable: true,
          };
          return job;
        }
        return undefined;
      },
    );
    renderApp("/admin/jobs", { session: testSession, account: admin });
    const list = await jobList();
    await user.click(within(list).getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByText("Job 41, snapshot_build, runs again."),
    ).toBeDefined();
    expect(await within(list).findByText("Waiting")).toBeDefined();
    expect(within(list).getByRole("button", { name: "Retry" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(calledWith(calls, "retryAdminJob")).toEqual([
      [
        "retryAdminJob",
        expect.objectContaining({
          path: { job_id: 41 },
          headers: { "X-CSRF-Token": "csrf-token" },
        }),
      ],
    ]);
    expect(calledWith(calls, "listAdminJobs").length).toBeGreaterThan(1);
  });

  it("says why the server refused a retry that would duplicate an equal job", async () => {
    const user = userEvent.setup();
    serve(
      () => [failed],
      (operation) => {
        if (operation === "retryAdminJob") {
          throw refused(409, { code: "job_duplicate" });
        }
        return undefined;
      },
    );
    renderApp("/admin/jobs", { session: testSession, account: admin });
    const list = await jobList();
    await user.click(within(list).getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByText(
        "Job 41, snapshot_build, is not retried: an equal job waits or runs already, which a retry would duplicate. Let that one run.",
      ),
    ).toBeDefined();
  });

  it("keeps saying why the server refused a retry once the list, read again, no longer holds the job", async () => {
    const user = userEvent.setup();
    let jobs: AdminJobBody[] = [
      { ...failed, state: "retryable", category: "failed" },
    ];
    const calls = serve(
      () => jobs,
      (operation) => {
        if (operation === "retryAdminJob") {
          // The job runs now, so the list of the failed jobs drops it.
          jobs = [];
          throw refused(409, { code: "job_not_retryable" });
        }
        return undefined;
      },
    );
    renderApp("/admin/jobs?category=failed", {
      session: testSession,
      account: admin,
    });
    const list = await jobList();
    await user.click(within(list).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No job is listed.")).toBeDefined();
    expect(
      screen.getByText(
        "Job 41, snapshot_build, is not retried: it waits, runs, or has completed, so a retry would run it twice. The list now shows it as it is.",
      ),
    ).toBeDefined();
    expect(calledWith(calls, "retryAdminJob")).toHaveLength(1);
  });

  it("cancels a job that waits once the admin confirms, and says why the server refused one that had ended", async () => {
    const user = userEvent.setup();
    let ended = true;
    let job = waiting;
    const calls = serve(
      () => [job],
      (operation) => {
        if (operation !== "cancelAdminJob") {
          return undefined;
        }
        if (ended) {
          throw refused(409, { code: "job_not_cancellable" });
        }
        job = {
          ...waiting,
          state: "cancelled",
          category: "dead",
          finalized_at: "2026-12-10T10:05:00Z",
          retryable: true,
          cancellable: false,
        };
        return job;
      },
    );
    renderApp("/admin/jobs", { session: testSession, account: admin });
    const list = await jobList();
    const confirmed = async () => {
      await user.click(within(list).getByRole("button", { name: "Cancel…" }));
      const dialog = await screen.findByRole("alertdialog", {
        name: "Cancel job 42, authoring_export?",
      });
      await user.click(
        within(dialog).getByRole("button", { name: "Cancel job" }),
      );
    };
    await confirmed();
    // The page says why, as the list, read again, may no longer hold the
    // job.
    expect(
      await screen.findByText(
        "Job 42, authoring_export, is not cancelled: it has finished, or its work has, or its cancellation has been asked for already, or it is of a kind that is never cancelled. The list now shows it as it is.",
      ),
    ).toBeDefined();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    ended = false;
    await confirmed();
    expect(
      await screen.findByText(
        "Job 42, authoring_export, is cancelled, or will be once its work stops.",
      ),
    ).toBeDefined();
    expect(screen.queryByText(/is not cancelled/)).toBeNull();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(await within(list).findByText("Cancelled")).toBeDefined();
    expect(calledWith(calls, "cancelAdminJob")).toHaveLength(2);
  });

  it("filters the jobs by their category and their kind, which the address of the page holds", async () => {
    const user = userEvent.setup();
    const calls = serve(() => [waiting, failed]);
    const { router } = renderApp("/admin/jobs", {
      session: testSession,
      account: admin,
    });
    await jobList();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category" }),
      "dead",
    );
    await screen.findByRole("option", { name: "snapshot_build" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Kind" }),
      "snapshot_build",
    );
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        category: "dead",
        kind: "snapshot_build",
      }),
    );
    await waitFor(() =>
      expect(calledWith(calls, "listAdminJobs").at(-1)).toEqual([
        "listAdminJobs",
        {
          query: {
            cursor: undefined,
            limit: 50,
            category: "dead",
            kind: "snapshot_build",
          },
        },
        expect.anything(),
      ]),
    );
  });
});
