import type {
  AuditEntryBody,
  MemberBody,
  ProjectBody,
  WorkspaceBody,
} from "@storycreep/shared/api";
import { encodeId, type IdKind } from "@storycreep/shared/ids";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { renderApp, testSession } from "../test/app";
import { fakeApi, refused, startPage, testWorkspace } from "../test/fake";

// A workspace's audit log (PRD FR-TEN-08, plan note N138), as the router
// shows it over a fake of the API's client: the entries that the filters of
// the page's address keep, newest first, each with who did what, its
// project, and its request, the filters that the fields and each entry's
// links set, the members and the projects that the filters offer, every
// page of them, the next page, and the export of what the filters keep,
// which the server checks before the browser downloads it through a link,
// and whose refusal the page says, a rate limit's that has no request left
// for the download too; and that only its owners and admins see it.

/** Returns an ID of kind of the UUID whose every byte is n. */
function idOf(kind: IdKind, n: number): string {
  return encodeId(kind, new Uint8Array(16).fill(n));
}

const ada = idOf("user", 1);
const gone = idOf("user", 2);
const harbour = idOf("project", 3);
const purged = idOf("project", 4);
const token = idOf("api_token", 5);

/** The entries of the audit log, newest first. */
const entries: AuditEntryBody[] = [
  {
    id: "0193a1b2-0000-7000-8000-000000000004",
    created_at: "2026-12-04T10:00:00Z",
    action: "membership.role_change",
    result: "success",
    actor_user_id: ada,
    actor_name: "Ada",
    subject_kind: "membership",
    subject_id: idOf("membership", 6),
    ip: "192.0.2.7",
    user_agent: "Firefox/140",
    request_id: "req-4",
    metadata: { role: "viewer", previous_role: "editor" },
  },
  {
    id: "0193a1b2-0000-7000-8000-000000000003",
    created_at: "2026-12-03T10:00:00Z",
    action: "project.create",
    result: "success",
    actor_user_id: testSession.user_id,
    actor_name: "Tess",
    subject_kind: "project",
    subject_id: harbour,
    project_id: harbour,
    metadata: {},
  },
  {
    id: "0193a1b2-0000-7000-8000-000000000002",
    created_at: "2026-12-02T10:00:00Z",
    action: "token.use_denied",
    result: "denied",
    actor_user_id: gone,
    actor_token_id: token,
    subject_kind: "api_token",
    subject_id: token,
    metadata: { reason: "revoked" },
  },
  {
    id: "0193a1b2-0000-7000-8000-000000000001",
    created_at: "2026-12-01T10:00:00Z",
    action: "project.purge",
    result: "success",
    subject_kind: "project",
    subject_id: purged,
    project_id: purged,
    metadata: {},
  },
];

/** The workspace as GET /api/v1/workspaces/{workspace_id} answers it, with role. */
function workspaceBody(role: WorkspaceBody["role"]): WorkspaceBody {
  return {
    id: testWorkspace.id,
    name: testWorkspace.name,
    slug: testWorkspace.slug,
    default_locale: testWorkspace.default_locale,
    two_factor_required: false,
    created_at: testWorkspace.created_at,
    updated_at: testWorkspace.updated_at,
    role,
    retention: {
      operation_log_days: 180,
      trash_days: 30,
      idempotency_hours: 24,
      audit_log_days: 365,
    },
  };
}

/** A member of the workspace. */
function member(userId: string, name: string): MemberBody {
  return {
    id: idOf("membership", userId === ada ? 7 : 8),
    user_id: userId,
    display_name: name,
    role: "admin",
    joined_at: "2026-11-01T10:00:00Z",
  };
}

const harbourProject: ProjectBody = {
  role: "owner",
  id: harbour,
  workspace_id: testWorkspace.id,
  name: "Harbour",
  slug: "harbour",
  description: "",
  default_locale: "en",
  publish_min_role: "editor",
  entry: {},
  rev: 1,
  seq: 1,
  created_at: "2026-11-01T10:00:00Z",
  updated_at: "2026-11-01T10:00:00Z",
};

/** A project of the workspace's trash. */
const lighthouse = idOf("project", 9);
const lighthouseProject = {
  ...harbourProject,
  id: lighthouse,
  name: "Lighthouse",
  slug: "lighthouse",
  deleted_at: "2026-12-05T10:00:00Z",
  hard_delete_after: "2027-01-04T10:00:00Z",
};

/** Answers the client as a workspace whose user acts as role. */
function answer(
  role: WorkspaceBody["role"],
  more?: (operation: string, input: unknown) => unknown,
) {
  return fakeApi((operation, input) => {
    const extra = more?.(operation, input);
    if (extra !== undefined) {
      return extra;
    }
    switch (operation) {
      case "getWorkspace":
        return workspaceBody(role);
      case "listAuditLog":
        return { items: entries, next_cursor: null };
      case "listMembers":
        return {
          items: [member(ada, "Ada"), member(testSession.user_id, "Tess")],
          next_cursor: null,
        };
      case "listTrashedProjects":
        return { items: [], next_cursor: null };
    }
    const start = startPage(
      operation,
      [{ ...testWorkspace, role }],
      [harbourProject],
    );
    if (start === undefined) {
      throw new Error(`unexpected ${operation}`);
    }
    return start;
  });
}

/** Returns the queries that the list was read with, in turn. */
function listQueries(calls: ReturnType<typeof fakeApi>): unknown[] {
  return calls.mock.calls
    .filter(([operation]) => operation === "listAuditLog")
    .map(([, input]) => (input as { query: unknown }).query);
}

/** The query of the list of the first page with the filters. */
function firstPage(filters: Record<string, string | undefined> = {}) {
  return {
    cursor: undefined,
    limit: 50,
    actor: undefined,
    action: undefined,
    project: undefined,
    from: undefined,
    to: undefined,
    ...filters,
  };
}

/** The address of the browser's midnight of the day, days on. */
function midnight(year: number, month: number, day: number): string {
  return new Date(year, month - 1, day).toISOString();
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a workspace's audit log", () => {
  // Verifies: FR-TEN-08/AC1
  it("lists the entries newest first, with who did what, and filters them as the address and the fields say", async () => {
    const user = userEvent.setup();
    const calls = answer("owner");
    renderApp(`/workspaces/ws_studio/audit-log?project=${harbour}`, {
      session: testSession,
    });
    const list = await screen.findByRole("list", {
      name: "Entries of the audit log",
    });
    expect(listQueries(calls)).toEqual([firstPage({ project: harbour })]);
    const items = await within(list).findAllByRole("listitem");
    expect(
      items.map((i) => i.getAttribute("aria-labelledby") !== null),
    ).toEqual([true, true, true, true]);
    const [change, created, denied, purge] = items;
    for (const text of [
      "membership.role_change",
      "Done",
      "Ada",
      "192.0.2.7",
      "Firefox/140",
      "req-4",
      '{"role":"viewer","previous_role":"editor"}',
    ]) {
      expect(within(change).getByText(text)).toBeDefined();
    }
    expect(within(created).getByText("Harbour")).toBeDefined();
    expect(within(denied).getByText("Refused")).toBeDefined();
    expect(
      within(denied).getByText("An account that no longer exists"),
    ).toBeDefined();
    expect(
      within(denied).getByText(`with the API token ${token}`, { exact: false }),
    ).toBeDefined();
    // An account that no longer exists is named by its ID in its link.
    expect(
      within(denied).getByRole("link", { name: `Show only what ${gone} did` }),
    ).toBeDefined();
    expect(within(purge).getByText("The server, by itself")).toBeDefined();
    // A project that the page has not read is shown by its ID.
    expect(
      within(purge).getByRole("link", {
        name: `Show only the entries of ${purged}`,
      }),
    ).toBeDefined();
    // The list is of Harbour already, which its entry does not offer again.
    expect(
      within(created).queryByRole("link", {
        name: "Show only the entries of Harbour",
      }),
    ).toBeNull();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Action" }),
      "project.create",
    );
    await waitFor(() =>
      expect(listQueries(calls).at(-1)).toEqual(
        firstPage({ project: harbour, action: "project.create" }),
      ),
    );
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-12-01" },
    });
    await waitFor(() =>
      expect(listQueries(calls).at(-1)).toEqual(
        firstPage({
          project: harbour,
          action: "project.create",
          from: midnight(2026, 12, 1),
        }),
      ),
    );
    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2026-12-03" },
    });
    // The last day is the whole day, to the browser's next midnight.
    await waitFor(() =>
      expect(listQueries(calls).at(-1)).toEqual(
        firstPage({
          project: harbour,
          action: "project.create",
          from: midnight(2026, 12, 1),
          to: midnight(2026, 12, 4),
        }),
      ),
    );
    await user.click(
      within(
        await screen.findByRole("list", { name: "Entries of the audit log" }),
      ).getByRole("link", { name: "Show only what Ada did" }),
    );
    await waitFor(() =>
      expect(listQueries(calls).at(-1)).toEqual(
        firstPage({
          actor: ada,
          project: harbour,
          action: "project.create",
          from: midnight(2026, 12, 1),
          to: midnight(2026, 12, 4),
        }),
      ),
    );
    expect(screen.getByRole("combobox", { name: "Who" })).toHaveProperty(
      "value",
      ada,
    );
    await user.click(screen.getByRole("link", { name: "Clear the filters" }));
    await waitFor(() => expect(listQueries(calls).at(-1)).toEqual(firstPage()));
    expect(
      screen.queryByRole("link", { name: "Clear the filters" }),
    ).toBeNull();
  });

  it("reads the next page from the cursor of the one before", async () => {
    const user = userEvent.setup();
    const calls = answer("admin", (operation, input) => {
      if (operation !== "listAuditLog") {
        return undefined;
      }
      const { cursor } = (input as { query: { cursor?: string } }).query;
      return cursor === undefined
        ? { items: entries.slice(0, 2), next_cursor: "next" }
        : { items: entries.slice(2), next_cursor: null };
    });
    renderApp("/workspaces/ws_studio/audit-log", { session: testSession });
    const list = await screen.findByRole("list", {
      name: "Entries of the audit log",
    });
    expect(await within(list).findAllByRole("listitem")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() =>
      expect(within(list).getAllByRole("listitem")).toHaveLength(4),
    );
    expect(listQueries(calls)).toEqual([
      firstPage(),
      { ...firstPage(), cursor: "next" },
    ]);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("says that a filter keeps no entry", async () => {
    answer("owner", (operation) =>
      operation === "listAuditLog"
        ? { items: [], next_cursor: null }
        : undefined,
    );
    renderApp("/workspaces/ws_studio/audit-log?action=project.create", {
      session: testSession,
    });
    expect(
      await screen.findByText("No entry matches the filters."),
    ).toBeDefined();
  });

  it("offers every member and every project in its filters, those in the trash too, past the first page of each", async () => {
    const calls = answer("owner", (operation, input) => {
      const cursor = (input as { query?: { cursor?: string } } | undefined)
        ?.query?.cursor;
      switch (operation) {
        case "listMembers":
          return cursor === undefined
            ? { items: [member(ada, "Ada")], next_cursor: "members" }
            : {
                items: [member(testSession.user_id, "Tess")],
                next_cursor: null,
              };
        case "listProjects":
          return cursor === undefined
            ? { items: [], next_cursor: "projects" }
            : { items: [harbourProject], next_cursor: null };
        case "listTrashedProjects":
          return cursor === undefined
            ? { items: [], next_cursor: "trash" }
            : { items: [lighthouseProject], next_cursor: null };
        case "listAuditLog":
          return {
            items: [
              {
                id: "0193a1b2-0000-7000-8000-000000000005",
                created_at: "2026-12-05T10:00:00Z",
                action: "project.delete",
                result: "success",
                actor_user_id: ada,
                actor_name: "Ada",
                subject_kind: "project",
                subject_id: lighthouse,
                project_id: lighthouse,
                metadata: {},
              },
            ],
            next_cursor: null,
          };
      }
      return undefined;
    });
    renderApp("/workspaces/ws_studio/audit-log", { session: testSession });
    const who = await screen.findByRole("combobox", { name: "Who" });
    await waitFor(() =>
      expect(within(who).getByRole("option", { name: "Tess" })).toBeDefined(),
    );
    expect(within(who).getByRole("option", { name: "Ada" })).toBeDefined();
    const project = screen.getByRole("combobox", { name: "Project" });
    await waitFor(() =>
      expect(
        within(project).getByRole("option", { name: "Harbour" }),
      ).toBeDefined(),
    );
    // A project in the trash too, which its deletion's entry names.
    expect(
      within(project).getByRole("option", { name: "Lighthouse" }),
    ).toBeDefined();
    const deleted = within(
      screen.getByRole("list", { name: "Entries of the audit log" }),
    ).getByRole("listitem", { name: "project.delete" });
    expect(within(deleted).getByText("Lighthouse")).toBeDefined();
    // Every page as large as the server allows.
    expect(
      calls.mock.calls
        .filter(([operation]) => operation === "listMembers")
        .map(([, input]) => (input as { query: unknown }).query),
    ).toEqual([
      { cursor: undefined, limit: 200 },
      { cursor: "members", limit: 200 },
    ]);
    expect(
      calls.mock.calls
        .filter(([operation]) => operation === "listTrashedProjects")
        .map(([, input]) => (input as { query: unknown }).query),
    ).toEqual([
      { cursor: undefined, limit: 200 },
      { cursor: "trash", limit: 200 },
    ]);
  });

  it("tells apart members of the same name in the filter of who did it and in the entries, by their email addresses", async () => {
    const user = userEvent.setup();
    const twin = idOf("user", 10);
    const former = idOf("user", 11);
    /** An entry of what the account did, under the name that it has now. */
    const by = (n: number, actor: string): AuditEntryBody => ({
      id: `0193a1b2-0000-7000-8000-00000000001${n}`,
      created_at: `2026-12-0${n}T10:00:00Z`,
      action: "project.create",
      result: "success",
      actor_user_id: actor,
      actor_name: "Ada",
      metadata: {},
    });
    const calls = answer("owner", (operation) => {
      switch (operation) {
        case "listMembers":
          return {
            items: [
              { ...member(ada, "Ada"), email: "ada@example.com" },
              { ...member(twin, "Ada"), email: "ada.too@example.com" },
              { ...member(gone, "Tess"), email: "tess@example.com" },
            ],
            next_cursor: null,
          };
        case "listAuditLog":
          return {
            items: [by(3, ada), by(2, twin), by(1, former)],
            next_cursor: null,
          };
      }
      return undefined;
    });
    renderApp("/workspaces/ws_studio/audit-log", { session: testSession });
    const who = await screen.findByRole("combobox", { name: "Who" });
    await waitFor(() =>
      expect(
        within(who).getByRole("option", { name: "Ada (ada@example.com)" }),
      ).toBeDefined(),
    );
    expect(
      within(who).getByRole("option", { name: "Ada (ada.too@example.com)" }),
    ).toBeDefined();
    // A name that no other member has is shown alone.
    expect(within(who).getByRole("option", { name: "Tess" })).toBeDefined();
    // The entries name them as the filter does, and one who is no longer a
    // member, whose name a member shares, by their ID.
    const list = screen.getByRole("list", { name: "Entries of the audit log" });
    const items = await within(list).findAllByRole("listitem");
    expect(
      items.map(
        (item) =>
          within(item).getByRole("link", { name: /^Show only what/ })
            .textContent,
      ),
    ).toEqual([
      "Show only what Ada (ada@example.com) did",
      "Show only what Ada (ada.too@example.com) did",
      `Show only what Ada (${former}) did`,
    ]);
    expect(
      within(items[1]).getByText("Ada (ada.too@example.com)"),
    ).toBeDefined();
    await user.selectOptions(who, "Ada (ada.too@example.com)");
    await waitFor(() =>
      expect(listQueries(calls).at(-1)).toEqual(firstPage({ actor: twin })),
    );
  });

  it("ends a range whose last day is the last that the API can be asked for nowhere", async () => {
    // West of UTC, the midnight after 9999-12-31 is in the year 10000, which
    // RFC 3339 cannot write.
    vi.stubEnv("TZ", "America/New_York");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const calls = answer("owner");
    renderApp("/workspaces/ws_studio/audit-log?from=2026-12-01&to=9999-12-31", {
      session: testSession,
    });
    await screen.findByRole("list", { name: "Entries of the audit log" });
    expect(listQueries(calls)).toEqual([
      firstPage({ from: "2026-12-01T05:00:00.000Z" }),
    ]);
  });

  it("keeps a day of the first hundred years, as a date field writes the year while it is typed", async () => {
    vi.stubEnv("TZ", "UTC");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const calls = answer("owner");
    renderApp("/workspaces/ws_studio/audit-log?to=0050-01-01", {
      session: testSession,
    });
    await screen.findByRole("list", { name: "Entries of the audit log" });
    expect(listQueries(calls)).toEqual([
      firstPage({ to: "0050-01-02T00:00:00.000Z" }),
    ]);
    // The first digit of 2026 typed into the year makes it 0002.
    const from = screen.getByLabelText("From");
    fireEvent.change(from, { target: { value: "0002-12-01" } });
    await waitFor(() =>
      expect(listQueries(calls).at(-1)).toEqual(
        firstPage({
          from: "0002-12-01T00:00:00.000Z",
          to: "0050-01-02T00:00:00.000Z",
        }),
      ),
    );
    expect(from).toHaveProperty("value", "0002-12-01");
  });

  it("puts a day typed into a date field, digit by digit, in the history once, and Back undoes it in one press", async () => {
    vi.stubEnv("TZ", "UTC");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    answer("owner");
    const { router } = renderApp("/workspaces/ws_studio/audit-log", {
      session: testSession,
    });
    await screen.findByRole("list", { name: "Entries of the audit log" });
    const from = screen.getByLabelText("From");
    const type = async (value: string) => {
      fireEvent.change(from, { target: { value } });
      await waitFor(() => expect(from).toHaveProperty("value", value));
    };
    const back = async (value: string) => {
      router.history.back();
      await waitFor(() => expect(from).toHaveProperty("value", value));
    };
    const length = router.history.length;
    // Each digit of 2026 typed into the year is a date of its own.
    fireEvent.focus(from);
    for (const value of [
      "0002-12-01",
      "0020-12-01",
      "0202-12-01",
      "2026-12-01",
    ]) {
      await type(value);
    }
    expect(router.history.length).toBe(length + 1);
    // A change once the field has lost the focus is another.
    fireEvent.blur(from);
    fireEvent.focus(from);
    await type("2026-12-05");
    expect(router.history.length).toBe(length + 2);
    await back("2026-12-01");
    // Back, while the field keeps the focus, keeps the entry that it goes
    // to, which a change then follows.
    await type("2026-12-07");
    await back("2026-12-01");
    await back("");
  });

  it("leaves out of its address what is not a filter of its kind", async () => {
    const calls = answer("owner");
    renderApp(
      `/workspaces/ws_studio/audit-log?actor=${harbour}&action=auth.login&project=nope&from=2026-02-30&to=yesterday`,
      { session: testSession },
    );
    await screen.findByRole("list", { name: "Entries of the audit log" });
    expect(listQueries(calls)).toEqual([firstPage()]);
  });

  it("is in the navigation of an owner and an admin alone, and shows no page to an editor", async () => {
    answer("editor");
    renderApp("/workspaces/ws_studio/audit-log", { session: testSession });
    expect(await screen.findByText("Page not found")).toBeDefined();
    expect(screen.queryByRole("link", { name: "Audit log" })).toBeNull();
  });

  it("shows no page to a user whom another removed from the workspace since the page read it", async () => {
    answer("admin", (operation) => {
      if (operation === "listMembers" || operation === "listAuditLog") {
        throw refused(404, { code: "not_found" });
      }
      return undefined;
    });
    renderApp("/workspaces/ws_studio/audit-log", { session: testSession });
    expect(await screen.findByText("Page not found")).toBeDefined();
    expect(screen.queryByRole("region", { name: "Export" })).toBeNull();
  });

  it("takes a year of four digits at most in its date fields, rather than clear one with a fifth", async () => {
    answer("owner");
    renderApp("/workspaces/ws_studio/audit-log?to=2026-12-03", {
      session: testSession,
    });
    await screen.findByRole("list", { name: "Entries of the audit log" });
    // The first day is the last's at most, and the last is of the year
    // 9999 at most, as is the first once no last day is set.
    expect(screen.getByLabelText("From").getAttribute("max")).toBe(
      "2026-12-03",
    );
    expect(screen.getByLabelText("To").getAttribute("max")).toBe("9999-12-31");
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "" } });
    await waitFor(() =>
      expect(screen.getByLabelText("From").getAttribute("max")).toBe(
        "9999-12-31",
      ),
    );
  });
});

describe("the export of a workspace's audit log", () => {
  let saved: string[];

  beforeEach(() => {
    saved = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      // A link outside the document, which an engine may not follow, saves
      // nothing.
      if (this.isConnected) {
        const url = new URL(this.href);
        saved.push(`${url.pathname}${url.search}`);
      }
    });
  });

  /** Answers the check of the export with the headers of a rate limit. */
  function limitedTo(
    calls: ReturnType<typeof fakeApi>,
    headers: Record<string, string>,
  ) {
    const rest = calls.getMockImplementation() as (...a: unknown[]) => unknown;
    calls.mockImplementation(((operation: string, ...more: unknown[]) =>
      operation === "exportAuditLog"
        ? Promise.resolve({
            status: 200,
            body: new Blob([]),
            response: new Response(null, { headers }),
          })
        : rest(operation, ...more)) as never);
  }

  it("downloads what the filters keep through a link, once the server has checked that it would export it", async () => {
    const user = userEvent.setup();
    const calls = answer("owner", (operation) =>
      operation === "exportAuditLog" ? new Blob([]) : undefined,
    );
    renderApp(
      `/workspaces/ws_studio/audit-log?action=project.create&from=2026-12-01`,
      { session: testSession },
    );
    const section = await screen.findByRole("region", { name: "Export" });
    await user.selectOptions(
      within(section).getByRole("combobox", { name: "Format" }),
      "jsonl",
    );
    await user.click(within(section).getByRole("button", { name: "Download" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    const query = new URLSearchParams({
      format: "jsonl",
      action: "project.create",
      from: midnight(2026, 12, 1),
    });
    expect(saved).toEqual([
      `/api/v1/workspaces/ws_studio/audit-log/export?${query}`,
    ]);
    const checks = calls.mock.calls.filter(
      ([operation]) => operation === "exportAuditLog",
    );
    expect(checks).toHaveLength(1);
    // The check is of the same filters, over an empty range.
    const check = (
      checks[0][1] as {
        query: { format: string; action?: string; from: string; to: string };
      }
    ).query;
    expect(check.format).toBe("jsonl");
    expect(check.action).toBe("project.create");
    expect(check.from).toBe(check.to);
    expect(document.querySelectorAll("a[download]")).toHaveLength(0);
  });

  it("says when the rate limit has no request left for the download, which it does not start, while the filters and the format are the click's, and downloads once it has", async () => {
    const user = userEvent.setup();
    const calls = answer("owner");
    limitedTo(calls, { "RateLimit-Remaining": "0", "RateLimit-Reset": "120" });
    renderApp("/workspaces/ws_studio/audit-log", { session: testSession });
    const section = await screen.findByRole("region", { name: "Export" });
    await user.click(within(section).getByRole("button", { name: "Download" }));
    expect(
      await within(section).findByText(
        "Too many requests. Try again in 120 seconds.",
      ),
    ).toBeDefined();
    expect(saved).toEqual([]);

    // The message is of the click's format and filters, and goes once
    // either changes, as it says nothing of a download not asked for.
    await user.selectOptions(
      within(section).getByRole("combobox", { name: "Format" }),
      "jsonl",
    );
    expect(within(section).queryByText(/Too many requests/)).toBeNull();
    await user.selectOptions(
      within(section).getByRole("combobox", { name: "Format" }),
      "csv",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Action" }),
      "project.create",
    );
    await waitFor(() =>
      expect(within(section).queryByText(/Too many requests/)).toBeNull(),
    );

    limitedTo(calls, { "RateLimit-Remaining": "0" });
    await user.click(within(section).getByRole("button", { name: "Download" }));
    expect(
      await within(section).findByText(
        "Too many requests. Try again in a moment.",
      ),
    ).toBeDefined();
    expect(saved).toEqual([]);

    limitedTo(calls, { "RateLimit-Remaining": "1", "RateLimit-Reset": "120" });
    await user.click(within(section).getByRole("button", { name: "Download" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(within(section).queryByText(/Too many requests/)).toBeNull();
  });

  it("downloads nothing once the page is gone by the time the check answers", async () => {
    const user = userEvent.setup();
    const calls = answer("owner");
    let answerCheck: () => void = () => {};
    const rest = calls.getMockImplementation() as (...a: unknown[]) => unknown;
    calls.mockImplementation(((operation: string, ...more: unknown[]) =>
      operation === "exportAuditLog"
        ? new Promise((resolve) => {
            answerCheck = () =>
              resolve({
                status: 200,
                body: new Blob([]),
                response: new Response(null),
              });
          })
        : rest(operation, ...more)) as never);
    const { unmount } = renderApp("/workspaces/ws_studio/audit-log", {
      session: testSession,
    });
    const section = await screen.findByRole("region", { name: "Export" });
    await user.click(within(section).getByRole("button", { name: "Download" }));
    await waitFor(() =>
      expect(
        calls.mock.calls.filter(
          ([operation]) => operation === "exportAuditLog",
        ),
      ).toHaveLength(1),
    );
    unmount();
    answerCheck();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(saved).toEqual([]);
  });

  it("says why the server refuses the export, with the plans where it names them, and downloads nothing", async () => {
    const user = userEvent.setup();
    answer("owner", (operation) => {
      if (operation === "exportAuditLog") {
        throw refused(403, {
          code: "feature_unavailable",
          message: "The workspace's plan does not include this.",
          details: {
            feature: "audit_export",
            upgrade_url: "https://storycreep.example.com/pricing",
          },
        });
      }
      return undefined;
    });
    renderApp("/workspaces/ws_studio/audit-log", { session: testSession });
    const section = await screen.findByRole("region", { name: "Export" });
    await user.click(within(section).getByRole("button", { name: "Download" }));
    const alert = within(section).getByRole("alert");
    expect(
      await within(alert).findByText(
        "The workspace's plan does not include this.",
      ),
    ).toBeDefined();
    expect(
      within(alert).getByRole("link", { name: "See the plans" }),
    ).toHaveProperty("href", "https://storycreep.example.com/pricing");
    expect(saved).toEqual([]);
  });

  it("says nothing of a workspace's export on another's audit log, which the router shows without mounting the page again", async () => {
    const user = userEvent.setup();
    const calls = answer("owner", (operation) => {
      if (operation === "exportAuditLog") {
        throw refused(403, {
          code: "feature_unavailable",
          message: "The workspace's plan does not include this.",
          details: { feature: "audit_export" },
        });
      }
      return undefined;
    });
    const { router } = renderApp("/workspaces/ws_studio/audit-log", {
      session: testSession,
    });
    const section = await screen.findByRole("region", { name: "Export" });
    await user.click(within(section).getByRole("button", { name: "Download" }));
    expect(
      await within(section).findByText(
        "The workspace's plan does not include this.",
      ),
    ).toBeDefined();
    await router.navigate({
      to: "/workspaces/$workspaceId/audit-log",
      params: { workspaceId: "ws_other" },
    });
    await waitFor(() =>
      expect(
        calls.mock.calls.some(
          ([operation, input]) =>
            operation === "listAuditLog" &&
            (input as { path: { workspace_id: string } }).path.workspace_id ===
              "ws_other",
        ),
      ).toBe(true),
    );
    await screen.findByRole("list", { name: "Entries of the audit log" });
    expect(
      screen.queryByText("The workspace's plan does not include this."),
    ).toBeNull();
  });
});
