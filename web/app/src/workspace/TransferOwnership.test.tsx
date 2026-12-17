import type { MemberBody, MembershipBody } from "@storycreep/shared/api";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp, testSession } from "../test/app";
import { fakeApi, refused, startPage, testWorkspace } from "../test/fake";

// The transfer of a workspace's ownership (PRD FR-TEN-06, plan note N137),
// as the router shows the member list over a fake of the API's client: an
// owner's action on another member, whose confirmation asks for the
// workspace's slug, after which the list shows the member an owner and the
// user an admin, and which nobody else is offered.

afterEach(() => {
  vi.restoreAllMocks();
});

function expected(answer: unknown, operation: string): unknown {
  if (answer === undefined) {
    throw new Error(`unexpected ${operation}`);
  }
  return answer;
}

/** Returns a member of the workspace, the test account if userId is its. */
function member(
  id: string,
  name: string,
  role: MemberBody["role"],
  userId = `usr_${id}`,
): MemberBody {
  return {
    id,
    user_id: userId,
    display_name: name,
    email: `${id}@example.com`,
    role,
    joined_at: "2026-11-01T10:00:00Z",
  };
}

/** Returns the test account's membership of the test workspace, of role. */
function membership(role: MembershipBody["role"]): MembershipBody {
  return { ...testWorkspace, role };
}

describe("a workspace's ownership", () => {
  // Verifies: FR-TEN-06/AC1
  it("is handed over to another member once its owner types the workspace's slug, after which the list shows the member an owner and the user an admin", async () => {
    const user = userEvent.setup();
    let transferred = false;
    const calls = fakeApi((operation) => {
      switch (operation) {
        case "listMembers":
          return {
            items: [
              member(
                "mem_test",
                "Tess Test",
                transferred ? "admin" : "owner",
                testSession.user_id,
              ),
              member("mem_e", "Ed Editor", transferred ? "owner" : "editor"),
            ],
            next_cursor: null,
          };
        case "listInvites":
          return { items: [], next_cursor: null };
        case "transferOwnership":
          transferred = true;
          return {
            owner: member("mem_e", "Ed Editor", "owner"),
            previous_owner: member(
              "mem_test",
              "Tess Test",
              "admin",
              testSession.user_id,
            ),
          };
      }
      return expected(
        startPage(operation, [membership(transferred ? "admin" : "owner")]),
        operation,
      );
    });
    renderApp("/workspaces/ws_studio/members", { session: testSession });
    const members = await screen.findByRole("list", { name: "Members" });
    const [you, editor] = within(members).getAllByRole("listitem");
    // The user's own membership holds the ownership already.
    expect(
      within(you).queryByRole("button", { name: "Transfer ownership" }),
    ).toBeNull();
    await user.click(
      within(editor).getByRole("button", { name: "Transfer ownership" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Transfer the ownership of Studio to Ed Editor?",
    });
    const confirm = within(dialog).getByRole("button", {
      name: "Transfer ownership",
    });
    expect(confirm).toHaveProperty("disabled", true);
    const field = within(dialog).getByLabelText(
      "To confirm, type the workspace's slug, studio",
    );
    await user.type(field, "Studio");
    expect(confirm).toHaveProperty("disabled", true);
    await user.clear(field);
    await user.type(field, "studio");
    expect(confirm).toHaveProperty("disabled", false);
    await user.click(confirm);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(
      calls.mock.calls.filter(
        ([operation]) => operation === "transferOwnership",
      ),
    ).toEqual([
      [
        "transferOwnership",
        expect.objectContaining({
          path: { workspace_id: "ws_studio", membership_id: "mem_e" },
          body: { confirm: "studio" },
          headers: expect.anything(),
        }),
      ],
    ]);
    // The page reads the members and the user's role again: an admin now,
    // who changes the new owner's role no more, nor hands anything over.
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Members" }))
          .getAllByRole("listitem")[1]
          ?.textContent?.includes("Owner"),
      ).toBe(true),
    );
    const [, owner] = within(
      screen.getByRole("list", { name: "Members" }),
    ).getAllByRole("listitem");
    expect(within(owner).queryByRole("button")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Transfer ownership" }),
    ).toBeNull();
  });

  it("says that the slug changed when the server refuses the confirmation, and what the server says of a member whose account is not active", async () => {
    const user = userEvent.setup();
    let refusal = refused(422, {
      code: "validation_failed",
      details: {
        errors: [
          { location: "body.confirm", message: "is not the workspace's slug" },
        ],
      },
    });
    fakeApi((operation) => {
      switch (operation) {
        case "listMembers":
          return {
            items: [member("mem_e", "Ed Editor", "editor")],
            next_cursor: null,
          };
        case "listInvites":
          return { items: [], next_cursor: null };
        case "transferOwnership":
          throw refusal;
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/workspaces/ws_studio/members", { session: testSession });
    await user.click(
      await screen.findByRole("button", { name: "Transfer ownership" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    const field = within(dialog).getByLabelText(
      "To confirm, type the workspace's slug, studio",
    );
    await user.type(field, "studio{Enter}");
    expect(
      await within(dialog).findByText(/slug has changed since this page/),
    ).toBeDefined();
    refusal = refused(409, {
      code: "member_inactive",
      message: "This member's account is not active.",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Transfer ownership" }),
    );
    expect(
      await within(dialog).findByText("This member's account is not active."),
    ).toBeDefined();
  });

  it("says that a co-owner stays one, shows the server's refusal of a user whom another owner made an admin meanwhile, and reads the workspace again once the dialog closes", async () => {
    const user = userEvent.setup();
    let demoted = false;
    fakeApi((operation) => {
      switch (operation) {
        case "listMembers":
          return {
            items: [
              member(
                "mem_test",
                "Tess Test",
                demoted ? "admin" : "owner",
                testSession.user_id,
              ),
              member("mem_o", "Olga Owner", "owner"),
            ],
            next_cursor: null,
          };
        case "listInvites":
          return { items: [], next_cursor: null };
        case "transferOwnership":
          demoted = true;
          throw refused(403, {
            code: "owner_required",
            message: "Only an owner of this workspace may do this.",
          });
      }
      return expected(
        startPage(operation, [membership(demoted ? "admin" : "owner")]),
        operation,
      );
    });
    renderApp("/workspaces/ws_studio/members", { session: testSession });
    await user.click(
      await screen.findByRole("button", { name: "Transfer ownership" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Transfer the ownership of Studio to Olga Owner?",
    });
    expect(
      within(dialog).getByText(/Olga Owner is an owner of Studio already/),
    ).toBeDefined();
    await user.type(
      within(dialog).getByLabelText(
        "To confirm, type the workspace's slug, studio",
      ),
      "studio{Enter}",
    );
    // The dialog stays, with the server's answer, until the user closes it.
    expect(
      await within(dialog).findByText(
        "Only an owner of this workspace may do this.",
      ),
    ).toBeDefined();
    expect(screen.getByRole("alertdialog")).toBe(dialog);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    // The user is an admin now, who hands nothing over, nor changes an
    // owner's role.
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Transfer ownership" }),
      ).toBeNull(),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("is not offered to an admin, nor to an instance admin who acts as the owner without being one", async () => {
    for (const [workspaces, path] of [
      [[membership("admin")], "/workspaces/ws_studio/members"],
      [[], "/workspaces/ws_studio/members"],
    ] as const) {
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
          case "getWorkspace":
            return { ...testWorkspace, role: "owner", retention: undefined };
        }
        return expected(startPage(operation, [...workspaces]), operation);
      });
      const { unmount } = renderApp(path, { session: testSession });
      const members = await screen.findByRole("list", { name: "Members" });
      expect(
        within(members).getAllByRole("button", { name: "Change the role" })
          .length,
      ).toBeGreaterThan(0);
      expect(
        screen.queryByRole("button", { name: "Transfer ownership" }),
      ).toBeNull();
      unmount();
      vi.restoreAllMocks();
    }
  });
});
