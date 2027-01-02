import {
  type Board,
  type MemberBody,
  type MembershipBody,
  NetworkError,
} from "@storycreep/shared/api";
import { newId } from "@storycreep/shared/ids";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp, testSession } from "./test/app";
import {
  fakeApi,
  refused,
  startPage,
  testProject,
  testWorkspace,
} from "./test/fake";
import { fakeRealtime } from "./test/realtime";

// The management screens as the router shows them, over a fake of the API's
// client: the workspace that the project list opens, the switcher, what an
// admin may do to the members and their invitations, and the tree of a
// project's boards, whose deletion lists what it would break.

afterEach(() => {
  vi.restoreAllMocks();
});

/** Returns a membership of the test account in a workspace of its own. */
function workspace(
  id: string,
  name: string,
  role: MembershipBody["role"] = "owner",
): MembershipBody {
  return {
    ...testWorkspace,
    membership_id: `mem_${id}`,
    id,
    name,
    slug: id,
    role,
  };
}

/** Returns a member of a workspace. */
function member(
  id: string,
  name: string,
  role: MemberBody["role"],
): MemberBody {
  return {
    id,
    user_id: `usr_${id}`,
    display_name: name,
    email: `${id}@example.com`,
    role,
    joined_at: "2026-11-01T10:00:00Z",
  };
}

/** Returns a board of the test project. */
function board(id: string, name: string): Board {
  return {
    id,
    project_id: testProject.id,
    name,
    slug: id,
    description: "",
    color: "none",
    order: id === "bd_a" ? "V" : "W",
    rev: 3,
    created_at: "2026-11-01T10:00:00Z",
    updated_at: "2026-11-01T10:00:00Z",
  };
}

/** Answers what every page of the test project reads: the project, its workspace, and its tree. */
function projectPages(operation: string, boards: Board[]): unknown {
  switch (operation) {
    case "getProject":
      return testProject;
    case "listFolders":
      return { items: [], next_cursor: null };
    case "listBoards":
      return { items: boards, next_cursor: null };
    // The canvas's nodes and connections, and the names that its cards show.
    case "listBoardNodes":
    case "listBoardConnections":
    case "listComponentTypes":
    case "listComponents":
    case "listVariables":
      return { items: [], next_cursor: null };
  }
  return startPage(operation as Parameters<typeof startPage>[0]);
}

/** What a board's page says once its form is saved. */
const saved = "Saved.";

/**
 * Returns the server's refusal of a batch of one command of type for the
 * revision of the board state, which changed elsewhere since the page read
 * it at rev 3, with the board as it is now.
 */
function conflict(type: string, state: Board, expected = 3) {
  return refused(409, {
    code: "revision_conflict",
    details: {
      conflicts: [
        {
          command: 0,
          command_id: "00000000-0000-7000-8000-000000000001",
          type,
          id: state.id,
          expected_rev: expected,
          exists: true,
          current_rev: state.rev,
        },
      ],
      states: { [state.id]: state },
    },
  });
}

/** Returns the answer to a batch that applied as seq, leaving revisions. */
function applied(seq: number, revisions: { id: string; rev: number }[]) {
  return { status: "applied", seq, revisions, not_reconnected: [], undo: [] };
}

/** Answers with answer, or fails the test's request of an operation that it does not expect. */
function expected(answer: unknown, operation: string): unknown {
  if (answer === undefined) {
    throw new Error(`unexpected ${operation}`);
  }
  return answer;
}

describe("the project list", () => {
  it("opens the workspace that the device last showed the account", async () => {
    const workspaces = [
      workspace("ws_a", "Studio A"),
      workspace("ws_b", "Studio B"),
    ];
    fakeApi((operation) =>
      expected(startPage(operation, workspaces), operation),
    );
    localStorage.setItem("storycreep.workspace.usr_test", "ws_b");
    const { router } = renderApp("/projects", { session: testSession });
    await screen.findByRole("heading", { level: 1, name: "Projects" });
    expect(router.state.location.pathname).toBe("/workspaces/ws_b");
  });

  it("opens the first workspace once the account has left the one that the device last showed", async () => {
    fakeApi((operation) => {
      if (operation === "getWorkspace") {
        throw refused(404, { code: "not_found" });
      }
      return expected(startPage(operation), operation);
    });
    localStorage.setItem("storycreep.workspace.usr_test", "ws_left");
    const { router, log } = renderApp("/projects", { session: testSession });
    await screen.findByRole("heading", { level: 1, name: "Projects" });
    expect(router.state.location.pathname).toBe("/workspaces/ws_studio");
    // Not finding it is no error of the app's.
    expect(log.entries()).toEqual([]);
  });
});

describe("a workspace's pages", () => {
  it("show the account's membership whatever the case that the address spells the workspace's ID in", async () => {
    const id = newId("workspace");
    fakeApi((operation) =>
      expected(
        startPage(operation, [{ ...testWorkspace, id, slug: "studio" }]),
        operation,
      ),
    );
    renderApp(`/workspaces/${id.toLowerCase()}`, { session: testSession });
    await screen.findByRole("heading", { level: 1, name: "Projects" });
    // The project list opens it next, by its ID as the server writes it.
    await waitFor(() =>
      expect(localStorage.getItem("storycreep.workspace.usr_test")).toBe(id),
    );
  });

  it("are the page of no page once the user has been removed from the workspace since the page read it, which is no error of the app's", async () => {
    fakeApi((operation) => {
      if (operation === "listTrashedProjects") {
        throw refused(404, { code: "not_found" });
      }
      return expected(startPage(operation), operation);
    });
    const { log } = renderApp("/workspaces/ws_studio/trash", {
      session: testSession,
    });
    await screen.findByRole("heading", { level: 1, name: "Page not found" });
    expect(log.entries()).toEqual([]);
  });

  it("send only the settings that changed, and keep what the user typed once the workspace has changed elsewhere", async () => {
    const user = userEvent.setup();
    let studio = testWorkspace;
    const calls = fakeApi((operation, input) => {
      if (operation === "updateWorkspace") {
        studio = { ...studio, ...(input as { body: object }).body };
        return studio;
      }
      return expected(startPage(operation, [studio]), operation);
    });
    const { queryClient } = renderApp("/workspaces/ws_studio/settings", {
      session: testSession,
    });
    const name = await screen.findByLabelText("Name");
    await user.clear(name);
    await user.type(name, "North");
    // Another admin changes the slug, which the page reads again.
    studio = { ...studio, slug: "harbour-studio" };
    await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
    expect(screen.getByLabelText("Name")).toHaveProperty("value", "North");
    await user.click(screen.getByRole("button", { name: "Save the settings" }));
    await screen.findByText("Saved.");
    expect(
      calls.mock.calls
        .filter(([operation]) => operation === "updateWorkspace")
        .map(([, input]) => (input as { body: unknown }).body),
    ).toEqual([{ name: "North" }]);
    // Saved, the form shows the workspace as it is now.
    expect(screen.getByLabelText("Slug")).toHaveProperty(
      "value",
      "harbour-studio",
    );
  });
});

describe("the workspace switcher", () => {
  it("is hidden while the account has one workspace", async () => {
    fakeApi((operation) => expected(startPage(operation), operation));
    renderApp("/workspaces/ws_studio", { session: testSession });
    await screen.findByRole("heading", { level: 1, name: "Projects" });
    expect(
      screen.queryByRole("button", { name: /switch to another workspace/ }),
    ).toBeNull();
    expect(screen.getByText("Studio")).toBeDefined();
  });

  it("lists the account's other workspaces to switch to, as links", async () => {
    const user = userEvent.setup();
    const workspaces = [
      workspace("ws_studio", "Studio"),
      workspace("ws_b", "Studio B"),
    ];
    fakeApi((operation) =>
      expected(startPage(operation, workspaces), operation),
    );
    const { router } = renderApp("/workspaces/ws_studio", {
      session: testSession,
    });
    await user.click(
      await screen.findByRole("button", {
        name: "Studio, switch to another workspace",
      }),
    );
    const menu = await screen.findByRole("menu");
    expect(
      within(menu).getByRole("menuitem", { name: "Studio" }),
    ).toHaveProperty("ariaCurrent", "page");
    await user.click(within(menu).getByRole("menuitem", { name: "Studio B" }));
    await screen.findByRole("button", {
      name: "Studio B, switch to another workspace",
    });
    expect(router.state.location.pathname).toBe("/workspaces/ws_b");
  });

  it("lists an instance admin's own workspace in one that they act in without being a member, which the project list does not open again", async () => {
    const user = userEvent.setup();
    fakeApi((operation) => {
      if (operation === "getWorkspace") {
        return { ...testWorkspace, id: "ws_other", name: "Other" };
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/workspaces/ws_other", { session: testSession });
    await user.click(
      await screen.findByRole("button", {
        name: "Other, switch to another workspace",
      }),
    );
    const menu = await screen.findByRole("menu");
    expect(
      within(menu).getByRole("menuitem", { name: "Studio" }),
    ).toBeDefined();
    expect(localStorage.getItem("storycreep.workspace.usr_test")).toBeNull();
  });
});

describe("the members", () => {
  it("are the page of no page to a guest, without asking for them", async () => {
    fakeApi((operation) =>
      expected(
        startPage(operation, [workspace("ws_inn", "Inn", "guest")]),
        operation,
      ),
    );
    const { log } = renderApp("/workspaces/ws_inn/members", {
      session: testSession,
    });
    await screen.findByRole("heading", { level: 1, name: "Page not found" });
    expect(log.entries()).toEqual([]);
  });

  it("offer an admin roles up to admin, and nothing to change of an owner", async () => {
    const user = userEvent.setup();
    fakeApi((operation) => {
      switch (operation) {
        case "listMembers":
          return {
            items: [
              member("mem_o", "Olga Owner", "owner"),
              member("mem_e", "Ed Editor", "editor"),
            ],
            next_cursor: null,
          };
        case "listInvites":
          return { items: [], next_cursor: null };
      }
      return expected(
        startPage(operation, [workspace("ws_studio", "Studio", "admin")]),
        operation,
      );
    });
    renderApp("/workspaces/ws_studio/members", { session: testSession });
    const members = await screen.findByRole("list", { name: "Members" });
    const [owner, editor] = within(members).getAllByRole("listitem");
    expect(within(owner).queryByRole("button")).toBeNull();
    await user.click(
      within(editor).getByRole("button", { name: "Change the role" }),
    );
    const dialog = await screen.findByRole("dialog");
    const roles = within(within(dialog).getByLabelText("Role")).getAllByRole(
      "option",
    );
    expect(roles.map((option) => option.textContent)).toEqual([
      "Admin",
      "Editor",
      "Commenter",
      "Viewer",
    ]);
  });

  it("offer a guest whose role changed elsewhere while the dialog of it is open the role that they have now, rather than the first, an owner's", async () => {
    const user = userEvent.setup();
    let role = "guest";
    const sent: unknown[] = [];
    fakeApi((operation, input) => {
      switch (operation) {
        case "listMembers":
          return {
            items: [member("mem_g", "Gina Guest", role as "guest")],
            next_cursor: null,
          };
        case "listInvites":
          return { items: [], next_cursor: null };
        case "changeMemberRole":
          sent.push((input as { body: unknown }).body);
          return member("mem_g", "Gina Guest", "viewer");
      }
      return expected(
        startPage(operation, [workspace("ws_studio", "Studio", "owner")]),
        operation,
      );
    });
    const { queryClient } = renderApp("/workspaces/ws_studio/members", {
      session: testSession,
    });
    const members = await screen.findByRole("list", { name: "Members" });
    await user.click(
      within(members).getByRole("button", { name: "Change the role" }),
    );
    const dialog = await screen.findByRole("dialog");
    const choice = within(dialog).getByLabelText("Role") as HTMLSelectElement;
    expect(choice.selectedOptions[0]?.textContent).toBe("Guest");
    // Another admin makes them a viewer, which the page reads as its tab is
    // shown again.
    role = "viewer";
    await act(() => queryClient.invalidateQueries());
    await waitFor(() =>
      expect(
        within(choice).queryByRole("option", { name: "Guest" }),
      ).toBeNull(),
    );
    expect(choice.value).toBe("viewer");
    await user.click(
      within(dialog).getByRole("button", { name: "Change the role" }),
    );
    await waitFor(() => expect(sent).toEqual([{ role: "viewer" }]));
  });

  it("send an invitation of the role that the user chose, which the server then refuses, once their own role changed elsewhere and no longer gives it, rather than of the first that is left", async () => {
    const user = userEvent.setup();
    let role: "owner" | "admin" = "owner";
    const sent: unknown[] = [];
    fakeApi((operation, input) => {
      switch (operation) {
        case "listMembers":
        case "listInvites":
          return { items: [], next_cursor: null };
        case "getWorkspaceUsage":
          return {
            projects: { used: 0, warning: false },
            members: { used: 1, warning: false },
            storage_bytes: { used: 0, warning: false },
            boards: { used: 0 },
            nodes: { used: 0 },
          };
        case "createInvite":
          sent.push((input as { body: unknown }).body);
          throw refused(403, { code: "insufficient_role" });
      }
      return expected(
        startPage(operation, [workspace("ws_studio", "Studio", role)]),
        operation,
      );
    });
    const { queryClient } = renderApp("/workspaces/ws_studio/members", {
      session: testSession,
    });
    await user.click(await screen.findByRole("button", { name: "Invite" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByLabelText("Email address"),
      "new@example.com",
    );
    const choice = within(dialog).getByLabelText("Role") as HTMLSelectElement;
    expect(choice.value).toBe("editor");
    await user.selectOptions(choice, "Owner");
    role = "admin";
    await act(() => queryClient.invalidateQueries());
    // The choice stays, by the name that it had in the list.
    await waitFor(() => expect(choice.options).toHaveLength(5));
    expect(choice.options[0].textContent).toBe("Owner");
    expect(
      within(choice).getAllByRole("option", { name: "Owner" }),
    ).toHaveLength(1);
    expect(choice.value).toBe("owner");
    await user.click(within(dialog).getByRole("button", { name: "Invite" }));
    await waitFor(() =>
      expect(sent).toEqual([{ email: "new@example.com", role: "owner" }]),
    );
  });

  it("show an invitation's link once, in a dialog that a click outside it does not close", async () => {
    // The dialog takes the pointer events of the page outside it, which a
    // click there goes to all the same.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    fakeApi((operation) => {
      switch (operation) {
        case "listMembers":
        case "listInvites":
          return { items: [], next_cursor: null };
        case "getWorkspaceUsage":
          return {
            projects: { used: 0, warning: false },
            members: { used: 4, limit: 5, warning: true },
            storage_bytes: { used: 0, warning: false },
            boards: { used: 0 },
            nodes: { used: 0 },
            snapshots: { used: 0 },
            api_requests: { used: 0 },
          };
        case "createInvite":
          return {
            id: "inv_1",
            kind: "link",
            role: "editor",
            status: "pending",
            expires_at: "2026-11-18T10:00:00Z",
            created_at: "2026-11-04T10:00:00Z",
            url: "http://localhost/app/invite#token=secret",
          };
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/workspaces/ws_studio/members", { session: testSession });
    await user.click(await screen.findByRole("button", { name: "Invite" }));
    const dialog = await screen.findByRole("dialog");
    // The workspace is close to its limit of members, which the dialog says.
    await within(dialog).findByText(
      "The workspace has 4 of the 5 members that it may have, guests included. Close to the limit.",
    );
    await user.click(within(dialog).getByLabelText("Anyone with the link"));
    expect(within(dialog).queryByLabelText("Email address")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Invite" }));
    const link = await within(dialog).findByLabelText("Link of the invitation");
    expect(link).toHaveProperty(
      "value",
      "http://localhost/app/invite#token=secret",
    );
    await user.click(document.body);
    expect(dialog.isConnected).toBe(true);
    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      screen.queryByDisplayValue("http://localhost/app/invite#token=secret"),
    ).toBeNull();
  });

  it("say that an address that an admin invites belongs to a member already", async () => {
    const user = userEvent.setup();
    fakeApi((operation) => {
      switch (operation) {
        case "listMembers":
        case "listInvites":
          return { items: [], next_cursor: null };
        case "getWorkspaceUsage":
          throw refused(503, { code: "not_ready" });
        case "createInvite":
          throw refused(409, { code: "already_member" });
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/workspaces/ws_studio/members", { session: testSession });
    await user.click(await screen.findByRole("button", { name: "Invite" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByLabelText("Email address"),
      "ed@example.com",
    );
    await user.click(within(dialog).getByRole("button", { name: "Invite" }));
    expect(await within(dialog).findByRole("alert")).toHaveProperty(
      "textContent",
      "This email address belongs to a member of the workspace already.",
    );
  });

  it("read the invitations and the members again once an invitation that an admin sends anew has been accepted elsewhere", async () => {
    const user = userEvent.setup();
    let accepted = false;
    fakeApi((operation) => {
      switch (operation) {
        case "listMembers":
          return {
            items: [
              member("mem_o", "Olga Owner", "owner"),
              ...(accepted ? [member("mem_j", "Jo Joiner", "editor")] : []),
            ],
            next_cursor: null,
          };
        case "listInvites":
          return {
            items: accepted
              ? []
              : [
                  {
                    id: "inv_jo",
                    kind: "email",
                    email: "jo@example.com",
                    role: "editor",
                    status: "pending",
                    expires_at: "2026-11-18T10:00:00Z",
                    created_at: "2026-11-04T10:00:00Z",
                  },
                ],
            next_cursor: null,
          };
        case "resendInvite":
          // Jo accepted the invitation once the page had listed it.
          accepted = true;
          throw refused(410, { code: "invite_accepted" });
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/workspaces/ws_studio/members", { session: testSession });
    await user.click(await screen.findByRole("button", { name: "Send again" }));
    await screen.findByText(
      "The invitation of jo@example.com is no longer open: someone accepted or revoked it in the meantime.",
    );
    await screen.findByText("No open invitations.");
    const members = screen.getByRole("list", { name: "Members" });
    expect(within(members).getByText("Jo Joiner")).toBeDefined();
  });
});

describe("the access to a project", () => {
  it("takes away a grant that another admin gave since the page read the grants", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation) => {
      switch (operation) {
        case "getProject":
          return testProject;
        case "listProjectGrants":
          return { items: [], next_cursor: null };
        case "listMembers":
          return {
            items: [member("mem_e", "Ed Editor", "editor")],
            next_cursor: null,
          };
        case "removeProjectGrant":
          return undefined;
      }
      return expected(startPage(operation), operation);
    });
    renderApp(`/projects/${testProject.id}/access`, { session: testSession });
    await user.click(
      await screen.findByRole("button", { name: "Change access" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByLabelText("Role on this project"),
    ).toHaveProperty("value", "");
    await user.click(
      within(dialog).getByRole("button", { name: "Save the access" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      calls.mock.calls.filter(
        ([operation]) => operation === "removeProjectGrant",
      ),
    ).toHaveLength(1);
  });
});

describe("the tree of boards", () => {
  it("lists the jumpers that a board's deletion would break, and confirms it", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation) => {
      switch (operation) {
        case "listBoardReferrers":
          return {
            items: [{ id: "nd_door", board_id: "bd_b", title: "The door" }],
            next_cursor: null,
          };
        case "applyCommands":
          return {
            status: "applied",
            seq: 2,
            revisions: [],
            not_reconnected: [],
            undo: [],
          };
      }
      return expected(
        projectPages(operation, [
          board("bd_a", "Harbour"),
          board("bd_b", "Lighthouse"),
        ]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, { session: testSession });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Delete…" }));
    const dialog = await screen.findByRole("alertdialog");
    await within(dialog).findByText("The door, on Lighthouse");
    await user.click(
      within(dialog).getByRole("button", {
        name: "Delete it, and leave the jumper broken",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    const sent = calls.mock.calls.find(
      ([operation]) => operation === "applyCommands",
    )?.[1] as {
      body: {
        commands: { type: string; payload: unknown; expected_rev: unknown }[];
      };
    };
    expect(sent.body.commands).toMatchObject([
      {
        type: "board.delete",
        payload: { id: "bd_a", confirm: true },
        expected_rev: { bd_a: 3 },
      },
    ]);
  });

  it("lists the jumpers that lead to a board since the deletion read them, to confirm it then", async () => {
    const user = userEvent.setup();
    let attempts = 0;
    fakeApi((operation) => {
      switch (operation) {
        case "listBoardReferrers":
          return { items: [], next_cursor: null };
        case "applyCommands":
          attempts++;
          throw refused(409, {
            code: "board_referenced",
            details: {
              jumpers: [{ id: "nd_door", board_id: "bd_b", title: "The door" }],
              jumper_count: 1,
            },
          });
      }
      return expected(
        projectPages(operation, [
          board("bd_a", "Harbour"),
          board("bd_b", "Lighthouse"),
        ]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, { session: testSession });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Delete…" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      await within(dialog).findByRole("button", { name: "Delete the board" }),
    );
    await within(dialog).findByText("The door, on Lighthouse");
    expect(
      within(dialog).getByRole("button", {
        name: "Delete it, and leave the jumper broken",
      }),
    ).toBeDefined();
    expect(attempts).toBe(1);
  });

  it("sends a rename again with the IDs of its commands once no answer came to it", async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: { commands: { command_id: string }[] };
        };
        sent.push(body.commands[0].command_id);
        if (sent.length === 1) {
          throw new NetworkError(new TypeError("Failed to fetch"));
        }
        return {
          status: "already_applied",
          seq: 2,
          revisions: [],
          not_reconnected: [],
          undo: [],
        };
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, { session: testSession });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("New name");
    await user.clear(name);
    await user.type(name, "Harbour at night");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await within(dialog).findByRole("alert");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
  });

  it("sends a rename again with the IDs of its commands once no answer came to it, though another was sent meanwhile", async () => {
    const user = userEvent.setup();
    const sent: { name: string; id: string }[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: { commands: { command_id: string; payload: unknown }[] };
        };
        const [command] = body.commands;
        sent.push({
          name: (command.payload as { name: string }).name,
          id: command.command_id,
        });
        if (sent.length < 3) {
          throw new NetworkError(new TypeError("Failed to fetch"));
        }
        return {
          status: "already_applied",
          seq: 2,
          revisions: [],
          not_reconnected: [],
          undo: [],
        };
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, { session: testSession });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("New name");
    const rename = async (to: string) => {
      await user.clear(name);
      await user.type(name, to);
      await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    };
    await rename("Harbour at night");
    await within(dialog).findByRole("alert");
    await rename("Harbour at dawn");
    await waitFor(() => expect(sent).toHaveLength(2));
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Rename" }),
      ).toHaveProperty("disabled", false),
    );
    await rename("Harbour at night");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent.map((s) => s.name)).toEqual([
      "Harbour at night",
      "Harbour at dawn",
      "Harbour at night",
    ]);
    expect(sent[1].id).not.toBe(sent[0].id);
    expect(sent[2].id).toBe(sent[0].id);
  });

  it("sends a rename again by itself, expecting the board's revision now, once it was refused for another change of the board elsewhere", async () => {
    const user = userEvent.setup();
    const revisions: unknown[] = [];
    let current = board("bd_a", "Harbour");
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: { commands: { expected_rev: unknown }[] };
        };
        revisions.push(body.commands[0].expected_rev);
        if (revisions.length === 1) {
          // Another editor gave the board a colour since the tree read it,
          // which the rename does not change.
          current = { ...current, color: "blue", rev: 4 };
          throw conflict("board.rename", current);
        }
        current = { ...current, name: "Harbour at night", rev: 5 };
        return applied(3, [{ id: "bd_a", rev: 5 }]);
      }
      return expected(projectPages(operation, [current]), operation);
    });
    renderApp(`/projects/${testProject.id}`, { session: testSession });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("New name");
    await user.clear(name);
    await user.type(name, "Harbour at night");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(revisions).toEqual([{ bd_a: 3 }, { bd_a: 4 }]);
    expect(
      await screen.findByRole("link", { name: "Harbour at night" }),
    ).toBeDefined();
  });

  it("shows a rename refused for a rename of the board elsewhere, and sends it again, once asked, expecting the revision that the refusal gave", async () => {
    const user = userEvent.setup();
    const revisions: unknown[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: { commands: { expected_rev: unknown }[] };
        };
        revisions.push(body.commands[0].expected_rev);
        if (revisions.length === 1) {
          throw conflict("board.rename", {
            ...board("bd_a", "Old harbour"),
            rev: 4,
          });
        }
        return applied(3, [{ id: "bd_a", rev: 5 }]);
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, { session: testSession });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("New name");
    await user.clear(name);
    await user.type(name, "Harbour at night");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await within(dialog).findByRole("alert");
    // The tree, behind the dialog, shows the other editor's name meanwhile.
    expect(
      await screen.findByRole("link", { name: "Old harbour", hidden: true }),
    ).toBeDefined();
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(revisions).toEqual([{ bd_a: 3 }, { bd_a: 4 }]);
  });

  it.each([
    ["left as the dialog opened with it", "", true],
    ["changed and changed back before that", "x{Backspace}", true],
    ["typed as it was, with white space after it", " ", false],
  ])(
    "renames nothing where the name is %s, rather than rename the board back over another session's rename",
    async (_, typed, heard) => {
      const user = userEvent.setup();
      const realtime = fakeRealtime();
      const calls = fakeApi((operation) =>
        expected(
          projectPages(operation, [board("bd_a", "Harbour")]),
          operation,
        ),
      );
      renderApp(`/projects/${testProject.id}`, {
        session: testSession,
        realtime,
      });
      await user.click(
        await screen.findByRole("button", { name: "Actions of Harbour" }),
      );
      await user.click(
        await screen.findByRole("menuitem", { name: "Rename…" }),
      );
      const dialog = await screen.findByRole("dialog");
      const name = within(dialog).getByLabelText("New name");
      if (typed !== "") {
        await user.type(name, typed);
      }
      // Else the page has yet to hear of the rename.
      if (heard) {
        act(() =>
          realtime.send(
            testProject.id,
            [
              {
                type: "board.rename",
                payload: { id: "bd_a", name: "Old harbour" },
              },
            ],
            [{ id: "bd_a", rev: 4 }],
          ),
        );
        await within(dialog).findByRole("heading", { name: /Old harbour/ });
        expect(name).toHaveProperty("value", "Harbour");
      }
      await user.click(within(dialog).getByRole("button", { name: "Rename" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(
        calls.mock.calls.filter(([operation]) => operation === "applyCommands"),
      ).toEqual([]);
    },
  );

  it.each([
    ["got no answer", () => new NetworkError(new TypeError("offline"))],
    ["met a failure of the server's", () => refused(500, { code: "internal" })],
  ])(
    "renames the board back to the name that the page shows after a rename that %s, as the server may have applied it",
    async (_, failure) => {
      const user = userEvent.setup();
      let held = board("bd_a", "Harbour");
      const names: string[] = [];
      fakeApi((operation, input) => {
        if (operation === "applyCommands") {
          const [command] = (
            input as {
              body: {
                commands: {
                  payload: { name: string };
                  expected_rev: { bd_a: number };
                }[];
              };
            }
          ).body.commands;
          const { name } = command.payload;
          names.push(name);
          if (names.length > 1 && command.expected_rev.bd_a !== held.rev) {
            throw conflict("board.rename", held, command.expected_rev.bd_a);
          }
          held = { ...held, name, rev: held.rev + 1 };
          if (names.length === 1) {
            throw failure();
          }
          return applied(testProject.seq + 2, [{ id: "bd_a", rev: held.rev }]);
        }
        // The page reads the board again only later.
        return expected(
          projectPages(operation, [board("bd_a", "Harbour")]),
          operation,
        );
      });
      renderApp(`/projects/${testProject.id}`, {
        session: testSession,
        realtime: fakeRealtime(),
      });
      await user.click(
        await screen.findByRole("button", { name: "Actions of Harbour" }),
      );
      await user.click(
        await screen.findByRole("menuitem", { name: "Rename…" }),
      );
      const dialog = await screen.findByRole("dialog");
      const name = within(dialog).getByLabelText("New name");
      const rename = within(dialog).getByRole("button", { name: "Rename" });
      await user.clear(name);
      await user.type(name, "Harbour at night");
      await user.click(rename);
      await within(dialog).findByRole("alert");
      expect(
        within(dialog).getByRole("heading", { name: "Rename Harbour" }),
      ).toBeDefined();
      await user.clear(name);
      await user.type(name, "Harbour");
      await user.click(rename);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(names.slice(0, 2)).toEqual(["Harbour at night", "Harbour"]);
      expect(held.name).toBe("Harbour");
    },
  );

  it("sends the name that the user typed again while its attempt was under way, which then got no answer", async () => {
    const user = userEvent.setup();
    const names: string[] = [];
    let fail: () => void = () => {};
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: { commands: { payload: { name: string } }[] };
        };
        names.push(body.commands[0].payload.name);
        if (names.length === 1) {
          return new Promise((_, reject) => {
            fail = () => reject(new NetworkError(new TypeError("offline")));
          });
        }
        return applied(testProject.seq + 1, [{ id: "bd_a", rev: 4 }]);
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, {
      session: testSession,
      realtime: fakeRealtime(),
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("New name");
    const rename = within(dialog).getByRole("button", { name: "Rename" });
    await user.type(name, " at night");
    await user.click(rename);
    await within(dialog).findByRole("heading", {
      name: "Rename Harbour at night",
    });
    await user.type(name, "s{Backspace}");
    act(() => fail());
    await within(dialog).findByRole("alert");
    await within(dialog).findByRole("heading", { name: "Rename Harbour" });
    await user.click(rename);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(names).toEqual(["Harbour at night", "Harbour at night"]);
  });

  it.each([
    ["applied with no answer", true],
    ["did not apply", false],
  ])(
    "says that another session renamed the board meanwhile before it renames it back to the name that the page shows, after a rename that %s, and renames nothing to the name that this told of",
    async (_, commits) => {
      const user = userEvent.setup();
      let held = board("bd_a", "Harbour");
      const names: string[] = [];
      fakeApi((operation, input) => {
        if (operation === "applyCommands") {
          const [command] = (
            input as {
              body: {
                commands: {
                  payload: { name: string };
                  expected_rev: { bd_a: number };
                }[];
              };
            }
          ).body.commands;
          names.push(command.payload.name);
          if (names.length === 1) {
            // Another session renames it after, which the page has yet to
            // hear of.
            held = { ...held, name: "Old harbour", rev: commits ? 5 : 4 };
            throw new NetworkError(new TypeError("offline"));
          }
          if (command.expected_rev.bd_a !== held.rev) {
            throw conflict("board.rename", held, command.expected_rev.bd_a);
          }
          held = { ...held, name: command.payload.name, rev: held.rev + 1 };
          return applied(testProject.seq + 3, [{ id: "bd_a", rev: held.rev }]);
        }
        return expected(
          projectPages(operation, [board("bd_a", "Harbour")]),
          operation,
        );
      });
      renderApp(`/projects/${testProject.id}`, {
        session: testSession,
        realtime: fakeRealtime(),
      });
      await user.click(
        await screen.findByRole("button", { name: "Actions of Harbour" }),
      );
      await user.click(
        await screen.findByRole("menuitem", { name: "Rename…" }),
      );
      const dialog = await screen.findByRole("dialog");
      const name = within(dialog).getByLabelText("New name");
      const rename = within(dialog).getByRole("button", { name: "Rename" });
      await user.clear(name);
      await user.type(name, "Harbour at night");
      await user.click(rename);
      await within(dialog).findByRole("alert");
      await user.clear(name);
      await user.type(name, "Harbour");
      await user.click(rename);
      await within(dialog).findByRole("heading", {
        name: "Rename Old harbour",
      });
      expect(await within(dialog).findByRole("alert")).toBeDefined();
      expect(held.name).toBe("Old harbour");
      expect(names).toEqual(["Harbour at night", "Harbour"]);
      await user.clear(name);
      await user.type(name, "Old harbour");
      await waitFor(() => expect(rename).toHaveProperty("disabled", false));
      await user.click(rename);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(names).toHaveLength(2);
    },
  );

  it("says that another session renamed the board meanwhile before it renames it back to the name that the page shows, though the first try of that got no answer either", async () => {
    const user = userEvent.setup();
    let held = board("bd_a", "Harbour");
    const names: string[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: {
            commands: {
              payload: { name: string };
              expected_rev: { bd_a: number };
            }[];
          };
        };
        const { payload, expected_rev } = body.commands[0];
        names.push(payload.name);
        if (names.length <= 2) {
          if (names.length === 2) {
            // Another session renames it after, which the page has yet to
            // hear of.
            held = { ...held, name: "Old harbour", rev: 4 };
          }
          throw new NetworkError(new TypeError("offline"));
        }
        if (expected_rev.bd_a !== held.rev) {
          throw conflict("board.rename", held, expected_rev.bd_a);
        }
        held = { ...held, name: payload.name, rev: held.rev + 1 };
        return applied(testProject.seq + 2, [{ id: "bd_a", rev: held.rev }]);
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, {
      session: testSession,
      realtime: fakeRealtime(),
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("New name");
    const rename = within(dialog).getByRole("button", { name: "Rename" });
    await user.clear(name);
    await user.type(name, "Harbour at night");
    await user.click(rename);
    await within(dialog).findByRole("alert");
    await user.clear(name);
    await user.type(name, "Harbour");
    await user.click(rename);
    await waitFor(() => expect(names).toHaveLength(2));
    await waitFor(() => expect(rename).toHaveProperty("disabled", false));
    await user.click(rename);
    await within(dialog).findByRole("heading", { name: "Rename Old harbour" });
    expect(await within(dialog).findByRole("alert")).toBeDefined();
    expect(held.name).toBe("Old harbour");
    expect(names).toEqual(["Harbour at night", "Harbour", "Harbour"]);
  });

  it("says that another session renamed the board again before it renames it back to the name that the dialog opened with, over the rename that its title shows", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    // Renamed twice elsewhere, of which the page has heard of the first.
    let held = { ...board("bd_a", "Harbour at dusk"), rev: 5 };
    const revisions: number[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: {
            commands: {
              payload: { name: string };
              expected_rev: { bd_a: number };
            }[];
          };
        };
        const { payload, expected_rev } = body.commands[0];
        revisions.push(expected_rev.bd_a);
        if (expected_rev.bd_a !== held.rev) {
          throw conflict("board.rename", held, expected_rev.bd_a);
        }
        held = { ...held, name: payload.name, rev: held.rev + 1 };
        return applied(testProject.seq + 3, [{ id: "bd_a", rev: held.rev }]);
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, {
      session: testSession,
      realtime,
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("New name");
    const rename = within(dialog).getByRole("button", { name: "Rename" });
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "board.rename",
            payload: { id: "bd_a", name: "Old harbour" },
          },
        ],
        [{ id: "bd_a", rev: 4 }],
      ),
    );
    await within(dialog).findByRole("heading", { name: "Rename Old harbour" });
    await user.clear(name);
    await user.type(name, "Harbour");
    await user.click(rename);
    await within(dialog).findByRole("heading", {
      name: "Rename Harbour at dusk",
    });
    expect(await within(dialog).findByRole("alert")).toBeDefined();
    expect(held.name).toBe("Harbour at dusk");
    expect(revisions).toEqual([4]);
    // Asked again, once the refusal has said so, it renames it over theirs.
    await waitFor(() => expect(rename).toHaveProperty("disabled", false));
    await user.click(rename);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(held.name).toBe("Harbour");
    expect(revisions).toEqual([4, 5]);
  });

  it.each([
    ["the old name, after a rename that got no answer", true, "Harbour"],
    [
      "the old name, over an earlier rename of theirs, which the title showed",
      false,
      "Harbour",
    ],
    [
      "the name of an earlier rename of theirs, as the title showed it",
      false,
      "Harbour at dusk",
    ],
  ])(
    "says that another session renamed the board before it renames it to what the user had typed before that: %s",
    async (_, unanswered, typed) => {
      const user = userEvent.setup();
      const realtime = fakeRealtime();
      let held = board("bd_a", "Harbour");
      const names: string[] = [];
      fakeApi((operation, input) => {
        if (operation === "applyCommands") {
          const { body } = input as {
            body: {
              commands: {
                payload: { name: string };
                expected_rev: { bd_a: number };
              }[];
            };
          };
          const { payload, expected_rev } = body.commands[0];
          names.push(payload.name);
          if (payload.name !== typed) {
            throw new NetworkError(new TypeError("offline"));
          }
          if (expected_rev.bd_a !== held.rev) {
            throw conflict("board.rename", held, expected_rev.bd_a);
          }
          held = { ...held, name: payload.name, rev: held.rev + 1 };
          return applied(testProject.seq + 3, [{ id: "bd_a", rev: held.rev }]);
        }
        return expected(
          projectPages(operation, [board("bd_a", "Harbour")]),
          operation,
        );
      });
      renderApp(`/projects/${testProject.id}`, {
        session: testSession,
        realtime,
      });
      await user.click(
        await screen.findByRole("button", { name: "Actions of Harbour" }),
      );
      await user.click(
        await screen.findByRole("menuitem", { name: "Rename…" }),
      );
      const dialog = await screen.findByRole("dialog");
      const name = within(dialog).getByLabelText("New name");
      const rename = within(dialog).getByRole("button", { name: "Rename" });
      const theirs = async (to: string) => {
        held = { ...held, name: to, rev: held.rev + 1 };
        act(() =>
          realtime.send(
            testProject.id,
            [{ type: "board.rename", payload: { id: "bd_a", name: to } }],
            [{ id: "bd_a", rev: held.rev }],
          ),
        );
        await within(dialog).findByRole("heading", { name: `Rename ${to}` });
      };
      if (unanswered) {
        await user.type(name, " at night");
        await user.click(rename);
        await within(dialog).findByRole("alert");
      } else {
        await theirs("Harbour at dusk");
      }
      await user.clear(name);
      await user.type(name, typed);
      await theirs("Old harbour");
      await user.click(rename);
      expect(await within(dialog).findByRole("alert")).toBeDefined();
      expect(held.name).toBe("Old harbour");
      // Asked again, once the refusal has said so, it renames it over theirs.
      await waitFor(() => expect(rename).toHaveProperty("disabled", false));
      await user.click(rename);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(held.name).toBe(typed);
      expect(names.slice(unanswered ? 1 : 0)).toEqual([typed, typed]);
    },
  );

  it("renames the board back to the old name, which the user typed while an attempt was under way, once the title shows that the attempt applied, though an earlier one gave it the old name too, and neither got an answer", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    let held = { ...board("bd_a", "Old harbour"), rev: 4 };
    const ran: string[] = [];
    let lose: () => void = () => {};
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: {
            commands: {
              command_id: string;
              payload: { name: string };
              expected_rev: { bd_a: number };
            }[];
          };
        };
        const { command_id, payload, expected_rev } = body.commands[0];
        if (ran.includes(command_id)) {
          return {
            ...applied(testProject.seq + 4, [{ id: "bd_a", rev: held.rev }]),
            status: "already_applied",
          };
        }
        if (expected_rev.bd_a !== held.rev) {
          throw conflict("board.rename", held, expected_rev.bd_a);
        }
        ran.push(command_id);
        held = { ...held, name: payload.name, rev: held.rev + 1 };
        return ran.length > 2
          ? applied(testProject.seq + 4, [{ id: "bd_a", rev: held.rev }])
          : new Promise((_, reject) => {
              lose = () => reject(new NetworkError(new TypeError("offline")));
            });
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, {
      session: testSession,
      realtime,
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("New name");
    const rename = within(dialog).getByRole("button", { name: "Rename" });
    const heard = async (to: string, rev: number, command_id?: string) => {
      act(() =>
        realtime.send(
          testProject.id,
          [
            {
              type: "board.rename",
              payload: { id: "bd_a", name: to },
              ...(command_id === undefined ? {} : { command_id }),
            },
          ],
          [{ id: "bd_a", rev }],
        ),
      );
      await within(dialog).findByRole("heading", { name: `Rename ${to}` });
    };
    await heard("Old harbour", 4);
    await user.clear(name);
    await user.type(name, "Harbour");
    await user.click(rename);
    await waitFor(() => expect(held.name).toBe("Harbour"));
    await user.type(name, " at night");
    act(() => lose());
    await within(dialog).findByRole("alert");
    await user.click(rename);
    await waitFor(() => expect(held.name).toBe("Harbour at night"));
    await user.clear(name);
    await user.type(name, "Harbour");
    act(() => lose());
    await waitFor(() => expect(rename).toHaveProperty("disabled", false));
    await heard("Harbour", 5, ran[0]);
    await heard("Harbour at night", 6, ran[1]);
    await user.click(rename);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(held.name).toBe("Harbour");
  });

  it("renames nothing where the user took the name back while its attempt was under way, which the server then refused, before another session renamed the board", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const names: string[] = [];
    let refuse: () => void = () => {};
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: { commands: { payload: { name: string } }[] };
        };
        names.push(body.commands[0].payload.name);
        return new Promise((_, reject) => {
          refuse = () => reject(refused(403, { code: "forbidden" }));
        });
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, {
      session: testSession,
      realtime,
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("New name");
    const rename = within(dialog).getByRole("button", { name: "Rename" });
    await user.type(name, "s");
    await user.click(rename);
    await within(dialog).findByRole("heading", { name: "Rename Harbours" });
    await user.type(name, "{Backspace}");
    act(() => refuse());
    await within(dialog).findByRole("alert");
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "board.rename",
            payload: { id: "bd_a", name: "Old harbour" },
          },
        ],
        [{ id: "bd_a", rev: 4 }],
      ),
    );
    await within(dialog).findByRole("heading", { name: "Rename Old harbour" });
    await user.click(rename);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(names).toEqual(["Harbours"]);
  });

  it("renames the board to the name that the title shows, after a rename back from it that met a failure of the server's, as the server may have applied that", async () => {
    const user = userEvent.setup();
    let held = board("bd_a", "Harbour");
    const names: string[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: {
            commands: {
              payload: { name: string };
              expected_rev: { bd_a: number };
            }[];
          };
        };
        const { payload, expected_rev } = body.commands[0];
        if (expected_rev.bd_a !== held.rev) {
          throw conflict("board.rename", held, expected_rev.bd_a);
        }
        names.push(payload.name);
        held = { ...held, name: payload.name, rev: held.rev + 1 };
        if (names.length <= 2) {
          throw refused(500, { code: "internal" });
        }
        return applied(testProject.seq + 3, [{ id: "bd_a", rev: held.rev }]);
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, {
      session: testSession,
      realtime: fakeRealtime(),
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("New name");
    const rename = within(dialog).getByRole("button", { name: "Rename" });
    await user.type(name, " at night");
    await user.click(rename);
    await within(dialog).findByRole("alert");
    await user.clear(name);
    await user.type(name, "Harbour");
    await user.click(rename);
    // The refusal of the first try told the page of the rename before it.
    await within(dialog).findByRole("heading", {
      name: "Rename Harbour at night",
    });
    await waitFor(() => expect(rename).toHaveProperty("disabled", false));
    await user.type(name, " at night");
    await user.click(rename);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(names).toEqual(["Harbour at night", "Harbour", "Harbour at night"]);
    expect(held.name).toBe("Harbour at night");
  });

  it("sends a rename that got no answer no more once the title shows that it applied", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const sent: { command_id: string; payload: { name: string } }[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as { body: { commands: typeof sent } };
        sent.push(body.commands[0]);
        throw new NetworkError(new TypeError("offline"));
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, {
      session: testSession,
      realtime,
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const rename = within(dialog).getByRole("button", { name: "Rename" });
    await user.type(within(dialog).getByLabelText("New name"), " at night");
    await user.click(rename);
    await within(dialog).findByRole("alert");
    act(() =>
      realtime.send(
        testProject.id,
        [{ ...sent[0], type: "board.rename" }],
        [{ id: "bd_a", rev: 4 }],
      ),
    );
    await within(dialog).findByRole("heading", {
      name: "Rename Harbour at night",
    });
    await user.click(rename);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent.map((c) => c.payload.name)).toEqual(["Harbour at night"]);
  });

  it("renames the board back, over another session's rename that its title shows, where the user pastes the old name over itself", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const names: string[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: { commands: { payload: { name: string } }[] };
        };
        names.push(body.commands[0].payload.name);
        return applied(testProject.seq + 2, [{ id: "bd_a", rev: 5 }]);
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, {
      session: testSession,
      realtime,
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText<HTMLInputElement>("New name");
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "board.rename",
            payload: { id: "bd_a", name: "Old harbour" },
          },
        ],
        [{ id: "bd_a", rev: 4 }],
      ),
    );
    await within(dialog).findByRole("heading", { name: "Rename Old harbour" });
    name.focus();
    name.select();
    await user.paste("Harbour");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(names).toEqual(["Harbour"]);
  });

  it("says that the board was renamed elsewhere before it renames it over that, though the refusal of the name that the dialog opened with, typed again over theirs, after others had changed the board again and again, did not", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const theirs = (rev: number) => ({
      ...board("bd_a", "Old harbour"),
      description: `${rev}`,
      rev,
    });
    const revisions: { bd_a: number }[] = [];
    const tries = 4;
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: { commands: { expected_rev: { bd_a: number } }[] };
        };
        const { expected_rev } = body.commands[0];
        revisions.push(expected_rev);
        const now = theirs(4 + Math.min(revisions.length, tries));
        if (expected_rev.bd_a === now.rev) {
          return applied(testProject.seq + 1, [{ id: "bd_a", rev: 9 }]);
        }
        throw conflict("board.rename", now, expected_rev.bd_a);
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, {
      session: testSession,
      realtime,
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const rename = within(dialog).getByRole("button", { name: "Rename" });
    const name = within(dialog).getByLabelText("New name");
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "board.rename",
            payload: { id: "bd_a", name: "Old harbour" },
          },
        ],
        [{ id: "bd_a", rev: 4 }],
      ),
    );
    await user.clear(name);
    await user.type(name, "Harbour");
    await user.click(rename);
    await waitFor(() => expect(revisions).toHaveLength(tries));
    await within(dialog).findByRole("alert");
    await user.type(name, " at dusk");
    await waitFor(() => expect(rename).toHaveProperty("disabled", false));
    await user.click(rename);
    await waitFor(() => expect(revisions).toHaveLength(tries + 1));
    expect(revisions.at(-1)).toEqual({ bd_a: 3 });
    await waitFor(() => expect(rename).toHaveProperty("disabled", false));
    await user.click(rename);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(revisions.at(-1)).toEqual({ bd_a: 8 });
  });

  it("sends a rename expecting the board's revision from before another session's rename, where the dialog opened with a rename of the page's own in place of that, which the server then refused", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const theirs = { ...board("bd_a", "Old harbour"), rev: 4 };
    const revisions: unknown[] = [];
    let refuse = () => {};
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: { commands: { expected_rev: unknown }[] };
        };
        revisions.push(body.commands[0].expected_rev);
        if (revisions.length > 1) {
          throw conflict("board.rename", theirs);
        }
        return new Promise((_, reject) => {
          refuse = () => reject(conflict("board.rename", theirs));
        });
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    const app = renderApp(`/projects/${testProject.id}`, {
      session: testSession,
      realtime,
    });
    await screen.findByRole("button", { name: "Actions of Harbour" });
    let sent: Promise<unknown> | undefined;
    act(() => {
      sent = app.documents
        .get(testProject.id)
        .send([
          {
            type: "board.rename",
            payload: { id: "bd_a", name: "Harbour at dusk" },
            expected_rev: { bd_a: 3 },
          },
        ])
        .catch((error: unknown) => error);
    });
    await waitFor(() => expect(revisions).toHaveLength(1));
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "board.rename", payload: { id: "bd_a", name: theirs.name } }],
        [{ id: "bd_a", rev: 4 }],
      ),
    );
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour at dusk" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      refuse();
      await sent;
    });
    const name = within(dialog).getByLabelText("New name");
    expect(name).toHaveProperty("value", "Harbour at dusk");
    await user.type(name, ", lit");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await within(dialog).findByRole("alert");
    expect(revisions).toEqual([{ bd_a: 3 }, { bd_a: 3 }]);
  });

  it("sends a rename expecting the revision of the board that the dialog opened with, rather than the one that another session's rename gave it meanwhile, which it would write over unasked", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const revisions: Record<string, number>[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: { commands: { expected_rev: Record<string, number> }[] };
        };
        revisions.push(body.commands[0].expected_rev);
        if (body.commands[0].expected_rev.bd_a !== 4) {
          throw conflict("board.rename", {
            ...board("bd_a", "Old harbour"),
            rev: 4,
          });
        }
        return applied(testProject.seq + 2, [{ id: "bd_a", rev: 5 }]);
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, {
      session: testSession,
      realtime,
    });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("New name");
    await user.clear(name);
    await user.type(name, "Harbour at night");
    // Another editor renames the board meanwhile, which the tree shows.
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "board.rename",
            payload: { id: "bd_a", name: "Old harbour" },
          },
        ],
        [{ id: "bd_a", rev: 4 }],
      ),
    );
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await within(dialog).findByRole("alert");
    expect(revisions).toEqual([{ bd_a: 3 }]);
    // Asked again, once the refusal has said so, it renames it over theirs.
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(revisions).toEqual([{ bd_a: 3 }, { bd_a: 4 }]);
  });

  it("lets a board's deletion be cancelled while it reads the jumpers that the deletion would break", async () => {
    const user = userEvent.setup();
    fakeApi((operation) => {
      if (operation === "listBoardReferrers") {
        // No answer comes, as while the browser has no connection.
        return new Promise(() => {});
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}`, { session: testSession });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Delete…" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByRole("button", { name: "Delete the board" }),
    ).toHaveProperty("disabled", true);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("reads the tree again once no answer came to a board's creation, which shows the board if it was created", async () => {
    const user = userEvent.setup();
    const boards = [board("bd_a", "Harbour")];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { body } = input as {
          body: { commands: { payload: { id: string; name: string } }[] };
        };
        // The server created the board, but its answer did not come.
        const [{ payload }] = body.commands;
        boards.push(board(payload.id, payload.name));
        throw new NetworkError(new TypeError("Failed to fetch"));
      }
      return expected(projectPages(operation, boards), operation);
    });
    renderApp(`/projects/${testProject.id}`, { session: testSession });
    await user.click(await screen.findByRole("button", { name: "New board" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByLabelText("Name of the board"),
      "Lighthouse",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Create the board" }),
    );
    await within(dialog).findByRole("alert");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(
      await screen.findByRole("link", { name: "Lighthouse" }),
    ).toBeDefined();
  });
});

describe("a board's page", () => {
  it("leaves the name and the description that an import kept with line breaks that their fields do not show so, as the user saves the colour alone", async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    const harbour = {
      ...board("bd_a", "Harbour\ntown"),
      description: "Where\r\nthe story starts",
    };
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        sent.push(
          (input as { body: { commands: { type: string }[] } }).body.commands,
        );
        return applied(testProject.seq + 1, [{ id: "bd_a", rev: 4 }]);
      }
      return expected(projectPages(operation, [harbour]), operation);
    });
    renderApp(`/projects/${testProject.id}/boards/bd_a`, {
      session: testSession,
    });
    await user.selectOptions(await screen.findByLabelText("Colour"), "blue");
    await user.click(screen.getByRole("button", { name: "Save the board" }));
    await screen.findByText(saved);
    expect(sent).toEqual([
      [
        expect.objectContaining({
          type: "board.set_color",
          payload: { id: "bd_a", color: "blue" },
        }),
      ],
    ]);
  });

  // Verifies: FR-RT-02/AC3
  it("keeps what the user typed while another session's change of the board applies, and sends it again by itself once it was refused for that change", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    const harbour = board("bd_a", "Harbour");
    const sent: unknown[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { commands } = (input as { body: { commands: unknown[] } }).body;
        sent.push(commands);
        if (sent.length === 1) {
          throw conflict("board.describe", {
            ...harbour,
            color: "blue",
            rev: 4,
          });
        }
        return applied(testProject.seq + 2, [{ id: "bd_a", rev: 5 }]);
      }
      return expected(projectPages(operation, [harbour]), operation);
    });
    renderApp(`/projects/${testProject.id}/boards/bd_a`, {
      session: testSession,
      realtime,
    });
    await user.type(
      await screen.findByLabelText("Description"),
      "Where the story starts",
    );
    // Another editor gives the board a colour, which comes over the channel.
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "board.set_color", payload: { id: "bd_a", color: "blue" } }],
        [{ id: "bd_a", rev: 4 }],
      ),
    );
    expect(screen.getByLabelText("Description")).toHaveProperty(
      "value",
      "Where the story starts",
    );
    expect(screen.getByLabelText("Colour")).toHaveProperty("value", "none");
    await user.click(screen.getByRole("button", { name: "Save the board" }));
    await screen.findByText(saved);
    expect(sent).toEqual([
      [
        {
          type: "board.describe",
          payload: { id: "bd_a", description: "Where the story starts" },
          expected_rev: { bd_a: 3 },
          command_id: expect.any(String),
        },
      ],
      [
        {
          type: "board.describe",
          payload: { id: "bd_a", description: "Where the story starts" },
          expected_rev: { bd_a: 4 },
          command_id: expect.any(String),
        },
      ],
    ]);
    // Saved, the form shows the board as it is now, with both changes.
    await waitFor(() =>
      expect(screen.getByLabelText("Colour")).toHaveProperty("value", "blue"),
    );
    expect(screen.getByLabelText("Description")).toHaveProperty(
      "value",
      "Where the story starts",
    );
  });

  // Verifies: FR-RT-02/AC3
  it("keeps the focus in a field that the user is in, before typing in it, while another session's change of the board applies, and shows the change once the focus leaves the form", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    fakeApi((operation) =>
      expected(projectPages(operation, [board("bd_a", "Harbour")]), operation),
    );
    renderApp(`/projects/${testProject.id}/boards/bd_a`, {
      session: testSession,
      realtime,
    });
    const description = await screen.findByLabelText("Description");
    await user.click(description);
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "board.set_color", payload: { id: "bd_a", color: "blue" } }],
        [{ id: "bd_a", rev: 4 }],
      ),
    );
    expect(document.activeElement).toBe(description);
    expect(description.isConnected).toBe(true);
    await user.click(document.body);
    await waitFor(() =>
      expect(screen.getByLabelText("Colour")).toHaveProperty("value", "blue"),
    );
  });

  // Verifies: FR-RT-02/AC3
  it("keeps the focus in a field that the user is in while the page has lost it, as to another tab, and another session's change of the board applies, rather than show the form anew without it", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    fakeApi((operation) =>
      expected(projectPages(operation, [board("bd_a", "Harbour")]), operation),
    );
    renderApp(`/projects/${testProject.id}/boards/bd_a`, {
      session: testSession,
      realtime,
    });
    const description = await screen.findByLabelText("Description");
    await user.click(description);
    // The window loses the focus, which the field keeps, as the browser
    // gives it back once the user is back.
    fireEvent.blur(description);
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "board.set_color", payload: { id: "bd_a", color: "blue" } }],
        [{ id: "bd_a", rev: 4 }],
      ),
    );
    expect(description.isConnected).toBe(true);
    expect(document.activeElement).toBe(description);
    expect(screen.getByLabelText("Colour")).toHaveProperty("value", "none");
    fireEvent.focus(description);
    await user.click(document.body);
    await waitFor(() =>
      expect(screen.getByLabelText("Colour")).toHaveProperty("value", "blue"),
    );
  });

  it("names a field that another editor changed too with both values, and keeps the user's once saved again, without what the user did not change", async () => {
    const user = userEvent.setup();
    const harbour = board("bd_a", "Harbour");
    // The other editor changed the colour too, which the user did not, and
    // which saving again leaves as they made it.
    const theirs = {
      ...harbour,
      description: "Where the tale ends",
      color: "blue" as const,
      rev: 4,
    };
    const sent: unknown[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { commands } = (input as { body: { commands: unknown[] } }).body;
        sent.push(commands);
        if (sent.length === 1) {
          throw conflict("board.describe", theirs);
        }
        return applied(testProject.seq + 1, [{ id: "bd_a", rev: 5 }]);
      }
      return expected(projectPages(operation, [harbour]), operation);
    });
    renderApp(`/projects/${testProject.id}/boards/bd_a`, {
      session: testSession,
    });
    await user.type(
      await screen.findByLabelText("Description"),
      "Where the story starts",
    );
    await user.click(screen.getByRole("button", { name: "Save the board" }));
    expect(
      await screen.findByText(
        "Description: now “Where the tale ends”, yours “Where the story starts”",
      ),
    ).toBeDefined();
    expect(screen.getByLabelText("Description")).toHaveProperty(
      "value",
      "Where the story starts",
    );
    await user.click(screen.getByRole("button", { name: "Save the board" }));
    await screen.findByText(saved);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual([
      {
        type: "board.describe",
        payload: { id: "bd_a", description: "Where the story starts" },
        expected_rev: { bd_a: 4 },
        command_id: expect.any(String),
      },
    ]);
  });

  it("shows the board as the server has it once a save was refused for a field that another editor changed too, but for what the user changed, so that what the user changes after is over what it shows", async () => {
    const user = userEvent.setup();
    const harbour = board("bd_a", "Harbour");
    // The other editor described the board too, which the user did not.
    const theirs = {
      ...harbour,
      name: "Old harbour",
      description: "Where the tale ends",
      rev: 4,
    };
    const sent: unknown[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { commands } = (input as { body: { commands: unknown[] } }).body;
        sent.push(commands);
        if (sent.length === 1) {
          throw conflict("board.rename", theirs);
        }
        return applied(testProject.seq + 1, [{ id: "bd_a", rev: 5 }]);
      }
      return expected(projectPages(operation, [harbour]), operation);
    });
    renderApp(`/projects/${testProject.id}/boards/bd_a`, {
      session: testSession,
    });
    const name = await screen.findByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Harbour at night");
    await user.click(screen.getByRole("button", { name: "Save the board" }));
    expect(
      await screen.findByText(
        "Name: now “Old harbour”, yours “Harbour at night”",
      ),
    ).toBeDefined();
    expect(screen.getByLabelText("Name")).toHaveProperty(
      "value",
      "Harbour at night",
    );
    expect(screen.getByLabelText("Description")).toHaveProperty(
      "value",
      "Where the tale ends",
    );
    await user.type(screen.getByLabelText("Description"), " and begins");
    await user.click(screen.getByRole("button", { name: "Save the board" }));
    await screen.findByText(saved);
    expect(sent[1]).toEqual([
      {
        type: "board.rename",
        payload: { id: "bd_a", name: "Harbour at night" },
        expected_rev: { bd_a: 4 },
        command_id: expect.any(String),
      },
      {
        type: "board.describe",
        payload: { id: "bd_a", description: "Where the tale ends and begins" },
        expected_rev: { bd_a: 4 },
        command_id: expect.any(String),
      },
    ]);
  });

  // Verifies: FR-RT-02/AC3
  it("keeps the focus in the form once a save with nothing changed shows the board as another session's change left it, and shows the next change once the focus leaves the form", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    fakeApi((operation) =>
      expected(projectPages(operation, [board("bd_a", "Harbour")]), operation),
    );
    renderApp(`/projects/${testProject.id}/boards/bd_a`, {
      session: testSession,
      realtime,
    });
    await user.click(await screen.findByLabelText("Description"));
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "board.set_color", payload: { id: "bd_a", color: "blue" } }],
        [{ id: "bd_a", rev: 4 }],
      ),
    );
    expect(screen.getByLabelText("Colour")).toHaveProperty("value", "none");
    await user.click(screen.getByRole("button", { name: "Save the board" }));
    expect(
      await screen.findByText("Nothing has changed, so nothing was saved."),
    ).toBeDefined();
    expect(screen.getByLabelText("Colour")).toHaveProperty("value", "blue");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Save the board" }),
    );
    await user.click(document.body);
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "board.set_color", payload: { id: "bd_a", color: "red" } }],
        [{ id: "bd_a", rev: 5 }],
      ),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Colour")).toHaveProperty("value", "red"),
    );
  });

  it("shows the tree once the project's document has read it anew, as once the user is back after the document was dropped, rather than show it empty until then", async () => {
    let boardsRead = 0;
    const later = Promise.withResolvers<unknown>();
    fakeApi((operation) => {
      if (operation === "listBoards" && ++boardsRead > 1) {
        return later.promise;
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    const { router, documents } = renderApp(`/projects/${testProject.id}`, {
      session: testSession,
    });
    await screen.findByRole("link", { name: "Harbour" });
    await act(() =>
      router.navigate({
        to: "/workspaces/$workspaceId",
        params: { workspaceId: testWorkspace.id },
      }),
    );
    // No page has shown the project's document for a while: it is dropped.
    documents.forget(testProject.id);
    const back = router.navigate({
      to: "/projects/$projectId",
      params: { projectId: testProject.id },
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.queryByText("No boards yet.")).toBeNull();
    later.resolve({ items: [board("bd_a", "Harbour")], next_cursor: null });
    await act(() => back);
    expect(await screen.findByRole("link", { name: "Harbour" })).toBeDefined();
  });

  it("shows a board that another session made since the tree was read, which the document reads anew while its channel is not live", async () => {
    let boards = [board("bd_a", "Harbour")];
    fakeApi((operation) =>
      expected(projectPages(operation, boards), operation),
    );
    const { router } = renderApp(`/projects/${testProject.id}`, {
      session: testSession,
    });
    await screen.findByRole("link", { name: "Harbour" });
    boards = [board("bd_a", "Harbour"), board("bd_b", "Lighthouse")];
    await router.navigate({
      to: "/projects/$projectId/boards/$boardId",
      params: { projectId: testProject.id, boardId: "bd_b" },
    });
    expect(
      await screen.findByRole("heading", { name: "Lighthouse" }),
    ).toBeDefined();
  });

  it("says that it could not show a board that the tree does not have once the project's read anew failed, rather than that there is no such page", async () => {
    // The wait before the document reads the project again is longer than
    // the test.
    vi.spyOn(Math, "random").mockReturnValue(1);
    let projectReads = 0;
    fakeApi((operation) => {
      if (operation === "getProject" && ++projectReads > 1) {
        throw refused(503, { code: "unavailable" });
      }
      return expected(
        projectPages(operation, [board("bd_a", "Harbour")]),
        operation,
      );
    });
    renderApp(`/projects/${testProject.id}/boards/bd_b`, {
      session: testSession,
    });
    expect(
      await screen.findByRole("heading", { name: "Something went wrong" }),
    ).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Page not found" })).toBe(
      null,
    );
  });

  it("keeps what the user typed once the document could not send a save again, for how often another editor changed the board meanwhile, and sends it over the board as it is now once saved again", async () => {
    const user = userEvent.setup();
    const harbour = board("bd_a", "Harbour");
    // Another editor gives the board another colour before each attempt.
    const colors = ["blue", "red", "green", "teal"] as const;
    const sent: unknown[] = [];
    fakeApi((operation, input) => {
      if (operation === "applyCommands") {
        const { commands } = (input as { body: { commands: unknown[] } }).body;
        sent.push(commands);
        const attempt = sent.length;
        if (attempt <= colors.length) {
          throw refused(409, {
            code: "revision_conflict",
            details: {
              conflicts: [
                {
                  command: 0,
                  command_id: "00000000-0000-7000-8000-000000000001",
                  type: "board.describe",
                  id: "bd_a",
                  expected_rev: 2 + attempt,
                  exists: true,
                  current_rev: 3 + attempt,
                },
              ],
              states: {
                bd_a: {
                  ...harbour,
                  color: colors[attempt - 1],
                  rev: 3 + attempt,
                },
              },
            },
          });
        }
        return applied(testProject.seq + 1, [{ id: "bd_a", rev: 8 }]);
      }
      return expected(projectPages(operation, [harbour]), operation);
    });
    renderApp(`/projects/${testProject.id}/boards/bd_a`, {
      session: testSession,
    });
    await user.type(
      await screen.findByLabelText("Description"),
      "Where the story starts",
    );
    await user.click(screen.getByRole("button", { name: "Save the board" }));
    await screen.findByText("revision_conflict");
    expect(sent).toHaveLength(4);
    expect(screen.getByLabelText("Description")).toHaveProperty(
      "value",
      "Where the story starts",
    );
    expect(screen.getByLabelText("Colour")).toHaveProperty("value", "teal");
    await user.click(screen.getByRole("button", { name: "Save the board" }));
    await screen.findByText(saved);
    expect(sent[4]).toEqual([
      {
        type: "board.describe",
        payload: { id: "bd_a", description: "Where the story starts" },
        expected_rev: { bd_a: 7 },
        command_id: expect.any(String),
      },
    ]);
  });

  it("shows another board's page anew, rather than with what the user typed in the form of the board before", async () => {
    const user = userEvent.setup();
    fakeApi((operation) =>
      expected(
        projectPages(operation, [
          board("bd_a", "Harbour"),
          board("bd_b", "Lighthouse"),
        ]),
        operation,
      ),
    );
    const { router } = renderApp(`/projects/${testProject.id}/boards/bd_a`, {
      session: testSession,
    });
    await user.type(
      await screen.findByLabelText("Description"),
      "Where the story starts",
    );
    await act(() =>
      router.navigate({
        to: "/projects/$projectId/boards/$boardId",
        params: { projectId: testProject.id, boardId: "bd_b" },
      }),
    );
    expect(
      await screen.findByRole("heading", { name: "Lighthouse" }),
    ).toBeDefined();
    expect(screen.getByLabelText("Name")).toHaveProperty("value", "Lighthouse");
    expect(screen.getByLabelText("Description")).toHaveProperty("value", "");
  });

  it("shows the other editor's version of a field that both changed once the user takes theirs", async () => {
    const user = userEvent.setup();
    const harbour = board("bd_a", "Harbour");
    fakeApi((operation) => {
      if (operation === "applyCommands") {
        throw conflict("board.describe", {
          ...harbour,
          description: "Where the tale ends",
          rev: 4,
        });
      }
      return expected(projectPages(operation, [harbour]), operation);
    });
    renderApp(`/projects/${testProject.id}/boards/bd_a`, {
      session: testSession,
    });
    await user.type(
      await screen.findByLabelText("Description"),
      "Where the story starts",
    );
    await user.click(screen.getByRole("button", { name: "Save the board" }));
    await user.click(
      await screen.findByRole("button", { name: "Use their version" }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Description")).toHaveProperty(
        "value",
        "Where the tale ends",
      ),
    );
  });
});

describe("a project's trash", () => {
  // Verifies: FR-PROJ-06/AC1
  it("lists a quest by its name and its kind, and restores it", async () => {
    const user = userEvent.setup();
    let items = [
      {
        kind: "quest",
        id: "qst_debt",
        name: "The ferryman's debt",
        deleted_at: "2026-11-02T10:00:00Z",
        purge_after: "2026-12-02T10:00:00Z",
      },
    ];
    const calls = fakeApi((operation) => {
      switch (operation) {
        case "listTrash":
          return { items, next_cursor: null };
        case "applyCommands":
          items = [];
          return {
            status: "applied",
            seq: 2,
            revisions: [{ id: "qst_debt", rev: 3 }],
            not_reconnected: [],
            undo: [],
          };
      }
      return expected(projectPages(operation, []), operation);
    });
    renderApp(`/projects/${testProject.id}/trash`, { session: testSession });
    const list = await screen.findByRole("list", {
      name: "The trash of Harbour",
    });
    expect(list.textContent).toContain("The ferryman's debt");
    expect(within(list).getByText("Quest")).toBeDefined();
    await user.click(within(list).getByRole("button", { name: "Restore" }));
    expect(
      await screen.findByText("Restored The ferryman's debt."),
    ).toBeDefined();
    expect(await screen.findByText("The trash is empty.")).toBeDefined();
    const sent = calls.mock.calls.find(
      ([operation]) => operation === "applyCommands",
    )?.[1] as { body: { commands: unknown[] } };
    expect(sent.body.commands).toMatchObject([
      { type: "quest.restore", payload: { id: "qst_debt" } },
    ]);
  });
});

describe("a project's settings", () => {
  it("keep what the user changes while a save is under way, unsaved, and send that alone with the next save", async () => {
    const user = userEvent.setup();
    let project = testProject;
    const sent: unknown[] = [];
    let answer = () => {};
    fakeApi((operation, input) => {
      switch (operation) {
        case "getProject":
          return project;
        case "updateProject": {
          const { expected_rev, ...body } = (
            input as { body: { expected_rev: number } }
          ).body;
          sent.push({ expected_rev, ...body });
          return new Promise((resolve) => {
            answer = () => {
              project = { ...project, ...body, rev: project.rev + 1 };
              resolve(project);
            };
          });
        }
      }
      return expected(projectPages(operation, []), operation);
    });
    renderApp(`/projects/${testProject.id}/settings`, { session: testSession });
    const description = await screen.findByLabelText("Description");
    await user.type(description, "A harbour");
    const save = () => screen.getByRole("button", { name: "Save the details" });
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.type(description, " at dusk");
    await act(async () => answer());
    await waitFor(() => expect(save()).toHaveProperty("disabled", false));
    expect(screen.getByLabelText("Description")).toBe(description);
    expect(description).toHaveProperty("value", "A harbour at dusk");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent).toEqual([
      { description: "A harbour", expected_rev: testProject.rev },
      { description: "A harbour at dusk", expected_rev: testProject.rev + 1 },
    ]);
    await act(async () => answer());
  });

  /**
   * Answers the page of a project that another session changes with what
   * theirs gives it, as the server has the attempt of that number, once
   * held, if given, resolves, and returns what each attempt sent, the
   * project as it is, and what has each later read of it fail. It keeps the
   * name and the description that an attempt gives without the white space
   * around them, as the server does. The project is project at first.
   */
  function changedElsewhere(
    theirs: (attempt: number) => object | undefined,
    held?: Promise<void>,
    project = testProject,
  ) {
    let unread = false;
    const sent: unknown[] = [];
    fakeApi(async (operation, input) => {
      switch (operation) {
        case "getProject":
          if (unread) {
            throw new NetworkError(new TypeError("Failed to fetch"));
          }
          return project;
        case "updateProject": {
          const { expected_rev, ...body } = (
            input as { body: { expected_rev: number } }
          ).body;
          sent.push({ expected_rev, ...body });
          await held;
          const change = theirs(sent.length);
          if (change !== undefined) {
            project = { ...project, ...change, rev: project.rev + 1 };
          }
          if (expected_rev !== project.rev) {
            const { role: _, ...state } = project;
            throw refused(409, {
              code: "revision_conflict",
              details: {
                conflicts: [
                  {
                    id: project.id,
                    expected_rev,
                    exists: true,
                    current_rev: project.rev,
                  },
                ],
                // As the server gives it, without the user's role on it.
                states: { [project.id]: state },
              },
            });
          }
          project = {
            ...project,
            ...Object.fromEntries(
              Object.entries(body).map(([field, value]) => [
                field,
                String(value).trim(),
              ]),
            ),
            rev: project.rev + 1,
          };
          return project;
        }
      }
      return expected(projectPages(operation, []), operation);
    });
    return {
      sent,
      project: () => project,
      failReads: () => {
        unread = true;
      },
    };
  }

  it("save what the user changed over another session's change of another field, which they leave as it is", async () => {
    const user = userEvent.setup();
    const { sent, project } = changedElsewhere((attempt) =>
      attempt === 1 ? { name: "Harbour at night" } : undefined,
    );
    renderApp(`/projects/${testProject.id}/settings`, { session: testSession });
    await user.type(await screen.findByLabelText("Description"), "A harbour");
    await user.click(screen.getByRole("button", { name: "Save the details" }));
    expect(await screen.findByText("Saved.")).toBeDefined();
    expect(sent).toEqual([
      { description: "A harbour", expected_rev: testProject.rev },
      { description: "A harbour", expected_rev: testProject.rev + 1 },
    ]);
    expect(project()).toMatchObject({
      name: "Harbour at night",
      description: "A harbour",
    });
    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveProperty(
        "value",
        "Harbour at night",
      ),
    );
    expect(screen.getByLabelText("Description")).toHaveProperty(
      "value",
      "A harbour",
    );
  });

  it("name a field that another session changed too with both values, keep what the user typed, and save it once they save again", async () => {
    const user = userEvent.setup();
    const { sent } = changedElsewhere((attempt) =>
      attempt === 1 ? { name: "Harbour at night" } : undefined,
    );
    renderApp(`/projects/${testProject.id}/settings`, { session: testSession });
    const name = await screen.findByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Harbour at dawn");
    await user.type(screen.getByLabelText("Description"), "A harbour");
    const save = () => screen.getByRole("button", { name: "Save the details" });
    await user.click(save());
    expect(
      await screen.findByText(
        "Name: now “Harbour at night”, yours “Harbour at dawn”",
      ),
    ).toBeDefined();
    expect(screen.getByLabelText("Name")).toHaveProperty(
      "value",
      "Harbour at dawn",
    );
    expect(screen.getByLabelText("Description")).toHaveProperty(
      "value",
      "A harbour",
    );
    expect(sent).toHaveLength(1);
    await user.click(save());
    expect(await screen.findByText("Saved.")).toBeDefined();
    expect(sent[1]).toEqual({
      name: "Harbour at dawn",
      description: "A harbour",
      expected_rev: testProject.rev + 1,
    });
  });

  it("leave the field that the user types on in as it is while a save is refused for another session's change of it, say so, and save it once they save again", async () => {
    const user = userEvent.setup();
    let answer = () => {};
    const { sent } = changedElsewhere(
      (attempt) =>
        attempt === 1 ? { description: "A harbour at night" } : undefined,
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    renderApp(`/projects/${testProject.id}/settings`, { session: testSession });
    const description = await screen.findByLabelText("Description");
    await user.type(description, "A harbour");
    const save = () => screen.getByRole("button", { name: "Save the details" });
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.type(description, " at dusk");
    await act(async () => answer());
    expect(
      await screen.findByText("Description: changed by someone else too"),
    ).toBeDefined();
    expect(screen.getByLabelText("Description")).toBe(description);
    expect(description).toHaveProperty("value", "A harbour at dusk");
    await user.click(save());
    expect(await screen.findByText("Saved.")).toBeDefined();
    expect(sent[1]).toEqual({
      description: "A harbour at dusk",
      expected_rev: testProject.rev + 1,
    });
  });

  it("show the project as it is now once the user takes another session's version of it", async () => {
    const user = userEvent.setup();
    const { sent } = changedElsewhere((attempt) =>
      attempt === 1 ? { name: "Harbour at night" } : undefined,
    );
    renderApp(`/projects/${testProject.id}/settings`, { session: testSession });
    const name = await screen.findByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Harbour at dawn");
    await user.click(screen.getByRole("button", { name: "Save the details" }));
    await user.click(
      await screen.findByRole("button", { name: "Use their version" }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveProperty(
        "value",
        "Harbour at night",
      ),
    );
    expect(sent).toHaveLength(1);
  });

  it("show what was saved, and another session's version once the user takes it, though the page cannot read the project again after the answer", async () => {
    const user = userEvent.setup();
    const { sent, failReads } = changedElsewhere((attempt) =>
      attempt === 2 ? { name: "Harbour at night" } : undefined,
    );
    renderApp(`/projects/${testProject.id}/settings`, { session: testSession });
    const name = () => screen.getByLabelText("Name") as HTMLInputElement;
    const save = async (typed: string) => {
      await user.clear(name());
      await user.type(name(), typed);
      await user.click(
        screen.getByRole("button", { name: "Save the details" }),
      );
    };
    await screen.findByLabelText("Name");
    failReads();
    await save("Harbour at dusk");
    expect(await screen.findByText("Saved.")).toBeDefined();
    expect(name().value).toBe("Harbour at dusk");
    await save("Harbour at dawn");
    await user.click(
      await screen.findByRole("button", { name: "Use their version" }),
    );
    expect(name().value).toBe("Harbour at night");
    expect(sent).toHaveLength(2);
  });

  it("take no change of their own for one made elsewhere, as the server keeps the name and the description without the white space around them", async () => {
    const user = userEvent.setup();
    let answer = () => {};
    const { sent, project } = changedElsewhere(
      () => undefined,
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    renderApp(`/projects/${testProject.id}/settings`, { session: testSession });
    const description = await screen.findByLabelText("Description");
    await user.type(description, "A harbour ");
    const save = () => screen.getByRole("button", { name: "Save the details" });
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    await user.type(description, "at dusk");
    await act(async () => answer());
    await waitFor(() => expect(save()).toHaveProperty("disabled", false));
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(screen.queryByText(/changed by someone else/)).toBeNull();
    await waitFor(() =>
      expect(project().description).toBe("A harbour at dusk"),
    );
  });

  it("leave a name and a description that an import kept with white space around them as they are, as the user saves the slug alone", async () => {
    const user = userEvent.setup();
    const { sent } = changedElsewhere(() => undefined, undefined, {
      ...testProject,
      name: " Harbour ",
      description: "\r\nA harbour\r\nat dusk\n",
    });
    renderApp(`/projects/${testProject.id}/settings`, { session: testSession });
    const slug = await screen.findByLabelText("Slug");
    await user.type(slug, "-town");
    const save = () => screen.getByRole("button", { name: "Save the details" });
    await user.click(save());
    expect(await screen.findByText("Saved.")).toBeDefined();
    expect(sent).toEqual([
      { slug: "harbour-town", expected_rev: testProject.rev },
    ]);
    // What the user changes is sent as the server keeps it.
    await user.type(screen.getByLabelText("Name"), "at dusk ");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({
      name: "Harbour at dusk",
      expected_rev: testProject.rev + 1,
    });
  });

  it("leave a name that an import kept with a line break in it, which its field does not show, as it is, as the user saves the slug alone, and save a description whose lines they joined", async () => {
    const user = userEvent.setup();
    const { sent } = changedElsewhere(() => undefined, undefined, {
      ...testProject,
      name: "Harbour\ntown",
      description: "A harbour\r\n at dusk",
    });
    renderApp(`/projects/${testProject.id}/settings`, { session: testSession });
    await user.type(await screen.findByLabelText("Slug"), "-town");
    const save = () => screen.getByRole("button", { name: "Save the details" });
    await user.click(save());
    expect(await screen.findByText("Saved.")).toBeDefined();
    expect(sent).toEqual([
      { slug: "harbour-town", expected_rev: testProject.rev },
    ]);
    const description = screen.getByLabelText("Description");
    await user.clear(description);
    await user.type(description, "A harbour at dusk");
    await user.click(save());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({
      description: "A harbour at dusk",
      expected_rev: testProject.rev + 1,
    });
  });

  it("leave the page without a project that it dropped, as one that it deleted, once a save's answer comes after", async () => {
    const user = userEvent.setup();
    const lighthouse = { ...testProject, id: "prj_lighthouse" };
    let answer = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    let saves = 0;
    fakeApi(async (operation, input) => {
      if (operation === "getProject") {
        const { project_id } = (input as { path: { project_id: string } }).path;
        return project_id === lighthouse.id ? lighthouse : testProject;
      }
      if (operation === "updateProject") {
        await answered;
        saves++;
        return { ...testProject, slug: "quay", rev: testProject.rev + 1 };
      }
      return expected(projectPages(operation, []), operation);
    });
    const { router, queryClient } = renderApp(
      `/projects/${testProject.id}/settings`,
      { session: testSession },
    );
    const slug = await screen.findByLabelText("Slug");
    await user.clear(slug);
    await user.type(slug, "quay");
    await user.click(screen.getByRole("button", { name: "Save the details" }));
    await act(() =>
      router.navigate({
        to: "/projects/$projectId/settings",
        params: { projectId: lighthouse.id },
      }),
    );
    const key = ["projects", testProject.id];
    queryClient.removeQueries({ queryKey: key });
    await act(async () => answer());
    await waitFor(() => expect(saves).toBe(1));
    expect(queryClient.getQueriesData({ queryKey: key })).toEqual([]);
  });

  it("show another project's details as the page goes to its settings from one's, rather than what the user typed of the first", async () => {
    const user = userEvent.setup();
    const lighthouse = {
      ...testProject,
      id: "prj_lighthouse",
      name: "Lighthouse",
      slug: "lighthouse",
    };
    fakeApi((operation, input) => {
      if (operation === "getProject") {
        const { project_id } = (input as { path: { project_id: string } }).path;
        return project_id === lighthouse.id ? lighthouse : testProject;
      }
      return expected(projectPages(operation, []), operation);
    });
    const { router } = renderApp(`/projects/${testProject.id}/settings`, {
      session: testSession,
    });
    await user.type(await screen.findByLabelText("Description"), "A harbour");
    await act(() =>
      router.navigate({
        to: "/projects/$projectId/settings",
        params: { projectId: lighthouse.id },
      }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveProperty(
        "value",
        "Lighthouse",
      ),
    );
    expect(screen.getByLabelText("Description")).toHaveProperty("value", "");
  });

  it("keep what the user typed once the project changed elsewhere before each try of a save, and send it over the project as it is now once saved again", async () => {
    const user = userEvent.setup();
    const { sent } = changedElsewhere((attempt) =>
      attempt <= 4 ? { slug: `harbour-${attempt}` } : undefined,
    );
    renderApp(`/projects/${testProject.id}/settings`, { session: testSession });
    await user.type(await screen.findByLabelText("Description"), "A harbour");
    await user.click(screen.getByRole("button", { name: "Save the details" }));
    expect(await screen.findByText("revision_conflict")).toBeDefined();
    expect(sent).toHaveLength(4);
    expect(screen.getByLabelText("Description")).toHaveProperty(
      "value",
      "A harbour",
    );
    expect(screen.getByLabelText("Slug")).toHaveProperty("value", "harbour-4");
    await user.click(screen.getByRole("button", { name: "Save the details" }));
    expect(await screen.findByText("Saved.")).toBeDefined();
    expect(sent[4]).toEqual({
      description: "A harbour",
      expected_rev: testProject.rev + 4,
    });
  });

  // Verifies: FR-RT-02/AC3
  it("keep the focus in a field that the user is in, before typing in it, while another session's change of the project applies, and show the change once the focus leaves the form", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    fakeApi((operation) => expected(projectPages(operation, []), operation));
    renderApp(`/projects/${testProject.id}/settings`, {
      session: testSession,
      realtime,
    });
    const description = await screen.findByLabelText("Description");
    await user.click(description);
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "project.rename", payload: { name: "Harbour at night" } }],
        [{ id: testProject.id, rev: 2 }],
      ),
    );
    // The page shows the project as the change left it.
    await waitFor(() => expect(document.title).toContain("Harbour at night"));
    expect(document.activeElement).toBe(description);
    expect(description.isConnected).toBe(true);
    await user.click(document.body);
    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveProperty(
        "value",
        "Harbour at night",
      ),
    );
  });
});
