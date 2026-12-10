import type {
  AdminConfigurationBody,
  AdminOverviewBody,
} from "@storycreep/shared/api";
import { focusManager } from "@tanstack/react-query";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp, testAccount, testSession } from "../test/app";
import { fakeApi, refused, startPage } from "../test/fake";
import { configurationQuery, overviewQuery } from "./queries";

// The overview and the configuration of the instance-admin area (PRD
// FR-ADMIN-03, R13), as the router shows them over a fake of the API's
// client: the warning of a backup that has not been taken, or is old, the
// build, the database, the queue's health, what the instance holds, the
// email test, and the configuration's keys, capabilities, and warnings.

afterEach(() => {
  vi.restoreAllMocks();
});

const admin = { ...testAccount, instance_admin: true };

const overview: AdminOverviewBody = {
  version: {
    version: "1.4.0",
    commit: "abc1234",
    commit_time: "2026-12-01T10:00:00Z",
    go: "go1.26.0",
    os: "linux",
    arch: "arm64",
  },
  database: { postgres_version: "17.2", migration: 47, pending: [] },
  jobs: {
    queued: 3,
    running: 1,
    failed: 2,
    dead: 1,
    oldest_queued_at: "2026-12-10T09:00:00Z",
    kinds: [
      { kind: "snapshot_build", queued: 2, running: 1, failed: 0, dead: 1 },
      { kind: "authoring_export", queued: 1, running: 0, failed: 2, dead: 0 },
    ],
  },
  counts: {
    users: { active: 12, suspended: 1, pending_deletion: 2 },
    workspaces: { active: 7, suspended: 0, pending_deletion: 1 },
    projects: 30,
    assets: 1200,
    releases: 45,
    storage_bytes: 5 * 1024 * 1024,
  },
  backup: { last_backup_at: "2026-12-09T02:00:00Z", warning: false },
  email_configured: true,
};

const configuration: AdminConfigurationBody = {
  file: "/etc/storycreep/storycreep.toml",
  entries: [
    {
      key: "STORYCREEP_DATABASE_URL",
      value: "postgres://<redacted>@db:5432/storycreep",
      source: "environment",
    },
    {
      key: "STORYCREEP_SIGNUP",
      value: "invite",
      source: "/etc/storycreep/storycreep.toml:3",
    },
    { key: "STORYCREEP_SMTP_URL", value: "", source: "not set" },
  ],
  capabilities: [{ name: "InstanceAdminUI", value: "on" }],
  warnings: ["STORYCREEP_SINGUP is not a configuration key."],
};

function expected(answer: unknown, operation: string): unknown {
  if (answer === undefined) {
    throw new Error(`unexpected ${operation}`);
  }
  return answer;
}

/** Answers the area's reads with body, and the rest as the start page's. */
function serve(body: AdminOverviewBody, own?: (operation: string) => unknown) {
  return fakeApi((operation) => {
    const answer = own?.(operation);
    if (answer !== undefined) {
      return answer;
    }
    switch (operation) {
      case "getAdminOverview":
        return body;
      case "getAdminConfiguration":
        return configuration;
    }
    return expected(startPage(operation), operation);
  });
}

describe("the instance's overview", () => {
  it("shows the build, the database, the queue's health, and what the instance holds", async () => {
    serve(overview);
    renderApp("/admin", { session: testSession, account: admin });
    await screen.findByRole("heading", { level: 1, name: "Instance overview" });
    const build = screen.getByRole("region", { name: "Build" });
    expect(within(build).getByText("1.4.0")).toBeDefined();
    expect(within(build).getByText("abc1234")).toBeDefined();
    expect(within(build).getByText("arm64")).toBeDefined();
    const database = screen.getByRole("region", { name: "Database" });
    expect(within(database).getByText("17.2")).toBeDefined();
    expect(within(database).getByText("47")).toBeDefined();
    expect(within(database).getByText("None")).toBeDefined();
    const jobs = screen.getByRole("region", { name: "Background jobs" });
    const table = within(jobs).getByRole("table", { name: "Jobs by kind" });
    const row = within(table).getByRole("row", { name: /^authoring_export/ });
    expect(
      within(row)
        .getAllByRole("cell")
        .map((c) => c.textContent),
    ).toEqual(["1", "0", "2", "0"]);
    expect(
      within(row)
        .getByRole("link", { name: "authoring_export" })
        .getAttribute("href"),
    ).toBe("/app/admin/jobs?kind=authoring_export");
    const contents = screen.getByRole("region", {
      name: "Contents and storage",
    });
    expect(
      within(contents).getByText(
        "12 active, 1 suspended, 2 scheduled for deletion",
      ),
    ).toBeDefined();
    expect(within(contents).getByText("1,200")).toBeDefined();
    expect(within(contents).getByText("5 MB")).toBeDefined();
    // A backup of the day before warns of nothing.
    expect(screen.queryByText("Back up this instance.")).toBeNull();
    expect(screen.queryByText(/migrations? to apply\./)).toBeNull();
  });

  it("reads the overview once a visit, not again whenever the window has the focus", async () => {
    const calls = serve(overview);
    const { queryClient } = renderApp("/admin", {
      session: testSession,
      account: admin,
    });
    await screen.findByRole("heading", { level: 1, name: "Instance overview" });
    const reads = () =>
      calls.mock.calls.filter(([operation]) => operation === "getAdminOverview")
        .length;
    // What the page read is old by the time the window has the focus back.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      await queryClient.invalidateQueries({
        queryKey: overviewQuery.queryKey,
        refetchType: "none",
      });
    });
    const read = reads();
    expect(read).toBeGreaterThan(0);
    try {
      await act(async () => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    } finally {
      focusManager.setFocused(undefined);
    }
    expect(reads()).toBe(read);
  });

  it("warns prominently that no backup has been taken", async () => {
    serve({ ...overview, backup: { warning: true } });
    renderApp("/admin", { session: testSession, account: admin });
    expect(await screen.findByText("Back up this instance.")).toBeDefined();
    expect(
      screen.getByText(/^No backup of this instance has been taken\./),
    ).toBeDefined();
    const backups = screen.getByRole("region", { name: "Backups" });
    expect(within(backups).getByText("None taken")).toBeDefined();
  });

  it("warns of a last backup more than 7 days old, with its date", async () => {
    serve({
      ...overview,
      backup: { last_backup_at: "2026-11-20T12:00:00Z", warning: true },
    });
    renderApp("/admin", { session: testSession, account: admin });
    expect(await screen.findByText("Back up this instance.")).toBeDefined();
    expect(
      screen.getByText(/^The last backup was taken on Nov 20, 2026/),
    ).toBeDefined();
  });

  it("warns of migrations that the database has yet to apply", async () => {
    serve({
      ...overview,
      database: { ...overview.database, pending: [48, 49] },
    });
    renderApp("/admin", { session: testSession, account: admin });
    expect(
      await screen.findByText("The database has 2 migrations to apply."),
    ).toBeDefined();
    const database = screen.getByRole("region", { name: "Database" });
    expect(within(database).getByText("48, 49")).toBeDefined();
  });

  it("sends a test email, and says what the SMTP server answered where it did not take it, which is no error of the app's", async () => {
    const user = userEvent.setup();
    let fails = true;
    const calls = serve(overview, (operation) => {
      if (operation !== "testAdminEmail") {
        return undefined;
      }
      if (fails) {
        throw refused(502, {
          code: "email_failed",
          details: { reason: "535 authentication failed" },
        });
      }
      return null;
    });
    const { log } = renderApp("/admin", {
      session: testSession,
      account: admin,
    });
    const email = await screen.findByRole("region", { name: "Email" });
    const send = within(email).getByRole("button", {
      name: "Send a test email",
    });
    await user.click(send);
    expect(
      await within(email).findByText(
        "The SMTP server did not take the test message: 535 authentication failed",
      ),
    ).toBeDefined();
    expect(log.entries()).toEqual([]);
    fails = false;
    await user.click(send);
    expect(
      await within(email).findByText(
        "The SMTP server took a test message to jo@example.com. Check that it arrives.",
      ),
    ).toBeDefined();
    expect(
      calls.mock.calls.filter(([operation]) => operation === "testAdminEmail"),
    ).toEqual([
      [
        "testAdminEmail",
        expect.objectContaining({ headers: { "X-CSRF-Token": "csrf-token" } }),
      ],
      [
        "testAdminEmail",
        expect.objectContaining({ headers: { "X-CSRF-Token": "csrf-token" } }),
      ],
    ]);
  });

  it("offers no email test where the instance sends no email", async () => {
    serve({ ...overview, email_configured: false });
    renderApp("/admin", { session: testSession, account: admin });
    const email = await screen.findByRole("region", { name: "Email" });
    expect(within(email).getByText(/sends no email/)).toBeDefined();
    expect(within(email).queryByRole("button")).toBeNull();
  });
});

describe("the instance's configuration", () => {
  it("lists every key's value, as the server redacted it, and where it came from, the capabilities, and the warnings", async () => {
    serve(overview);
    renderApp("/admin/configuration", { session: testSession, account: admin });
    await screen.findByRole("heading", { level: 1, name: "Configuration" });
    expect(
      screen.getByText(
        "The server read the configuration file /etc/storycreep/storycreep.toml.",
      ),
    ).toBeDefined();
    const warnings = screen.getByRole("region", { name: "Warnings" });
    expect(
      within(warnings).getByText(
        "STORYCREEP_SINGUP is not a configuration key.",
      ),
    ).toBeDefined();
    const settings = screen.getByRole("table", { name: "Settings" });
    const rows = within(settings)
      .getAllByRole("row")
      .slice(1)
      .map((r) =>
        [...r.querySelectorAll("th, td")].map((c) => c.textContent ?? ""),
      );
    expect(rows).toEqual([
      [
        "STORYCREEP_DATABASE_URL",
        "postgres://<redacted>@db:5432/storycreep",
        "The environment",
      ],
      ["STORYCREEP_SIGNUP", "invite", "/etc/storycreep/storycreep.toml:3"],
      ["STORYCREEP_SMTP_URL", "Empty", "Not set"],
    ]);
    const capabilities = screen.getByRole("table", { name: "Capabilities" });
    expect(
      within(capabilities).getByRole("row", { name: "InstanceAdminUI on" }),
    ).toBeDefined();
  });

  it("reads the configuration once a visit, not again whenever the window has the focus", async () => {
    const calls = serve(overview);
    const { queryClient } = renderApp("/admin/configuration", {
      session: testSession,
      account: admin,
    });
    await screen.findByRole("heading", { level: 1, name: "Configuration" });
    const reads = () =>
      calls.mock.calls.filter(
        ([operation]) => operation === "getAdminConfiguration",
      ).length;
    // What the page read is old by the time the window has the focus back.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      await queryClient.invalidateQueries({
        queryKey: configurationQuery.queryKey,
        refetchType: "none",
      });
    });
    const read = reads();
    expect(read).toBeGreaterThan(0);
    try {
      await act(async () => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    } finally {
      focusManager.setFocused(undefined);
    }
    expect(reads()).toBe(read);
  });
});
