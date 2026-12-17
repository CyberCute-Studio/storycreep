import type { AdminUserBody } from "@storycreep/shared/api";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp, testAccount, testInstance, testSession } from "../test/app";
import { fakeApi, refused, startPage } from "../test/fake";

// The accounts of the instance-admin area (PRD FR-ADMIN-03, FR-AUTH-03
// AC5), as the router shows them over a fake of the API's client: the
// search, the suspension, which asks first, and its lifting, the deletion,
// which asks first and names the workspaces that keep the account from it,
// its cancellation, and, where the instance sends no email, the links that
// reset a password and verify an address, which only this area gives out.

afterEach(() => {
  vi.restoreAllMocks();
});

const admin = { ...testAccount, instance_admin: true };

const sam: AdminUserBody = {
  id: "usr_sam",
  email: "sam@example.com",
  display_name: "Sam",
  status: "active",
  instance_admin: false,
  email_verified: false,
  two_factor: false,
  created_at: "2026-11-02T10:00:00Z",
  last_seen_at: "2026-12-09T10:00:00Z",
};

/** The signed-in admin's own account, as the list has it. */
const jo: AdminUserBody = {
  id: testAccount.id,
  email: testAccount.email,
  display_name: testAccount.display_name,
  status: "active",
  instance_admin: true,
  email_verified: true,
  two_factor: false,
  created_at: "2026-11-01T10:00:00Z",
};

function expected(answer: unknown, operation: string): unknown {
  if (answer === undefined) {
    throw new Error(`unexpected ${operation}`);
  }
  return answer;
}

/**
 * Answers the list of accounts with those of users that the request's
 * search keeps, and the rest with own, or as the start page's.
 */
function serve(
  users: () => AdminUserBody[],
  own?: (operation: string, input: unknown) => unknown,
) {
  return fakeApi((operation, input) => {
    const answer = own?.(operation, input);
    if (answer !== undefined) {
      return answer;
    }
    if (operation === "listAdminUsers") {
      const { query } = input as {
        query: { query?: string; status?: string };
      };
      return {
        items: users().filter(
          (u) =>
            (query.status === undefined || u.status === query.status) &&
            (query.query === undefined || u.email.includes(query.query)),
        ),
        next_cursor: null,
      };
    }
    return expected(startPage(operation), operation);
  });
}

function calledWith(calls: ReturnType<typeof fakeApi>, operation: string) {
  return calls.mock.calls.filter(([o]) => o === operation);
}

/** Returns the list of accounts, once it shows them. */
async function userList() {
  const list = await screen.findByRole("list", { name: "Users" });
  await within(list).findAllByRole("listitem");
  return list;
}

describe("the instance's accounts", () => {
  it("suspends an account once the admin confirms, and lifts the suspension", async () => {
    const user = userEvent.setup();
    let status: AdminUserBody["status"] = "active";
    const calls = serve(
      () => [jo, { ...sam, status }],
      (operation) => {
        switch (operation) {
          case "suspendUser":
            status = "suspended";
            return { ...sam, status };
          case "unsuspendUser":
            status = "active";
            return { ...sam, status };
        }
        return undefined;
      },
    );
    renderApp("/admin/users", { session: testSession, account: admin });
    const list = await userList();
    // An account that holds no session says so, which does not say that it
    // was never used.
    expect(within(list).getAllByText("No session")).toHaveLength(1);
    // The admin's own account is not theirs to suspend or delete.
    expect(
      within(list).queryByRole("button", {
        name: "Suspend…",
        description: "Jo jo@example.com",
      }),
    ).toBeNull();
    await user.click(
      within(list).getByRole("button", {
        name: "Suspend…",
        description: "Sam sam@example.com",
      }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Suspend Sam?",
    });
    expect(calledWith(calls, "suspendUser")).toEqual([]);
    await user.click(
      within(dialog).getByRole("button", { name: "Suspend account" }),
    );
    expect(await screen.findByText("Sam is suspended.")).toBeDefined();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(calledWith(calls, "suspendUser")).toEqual([
      [
        "suspendUser",
        expect.objectContaining({
          path: { user_id: "usr_sam" },
          headers: { "X-CSRF-Token": "csrf-token" },
        }),
      ],
    ]);
    await user.click(
      await within(list).findByRole("button", {
        name: "Lift suspension",
        description: "Sam sam@example.com",
      }),
    );
    expect(await screen.findByText("Sam can sign in again.")).toBeDefined();
    expect(calledWith(calls, "unsuspendUser")).toHaveLength(1);
    expect(
      await within(list).findByRole("button", {
        name: "Suspend…",
        description: "Sam sam@example.com",
      }),
    ).toBeDefined();
  });

  it("names the workspaces that keep an account from its deletion when the server refuses it as their only owner, and deletes it once they no longer do", async () => {
    const user = userEvent.setup();
    let soleOwner = true;
    let status: AdminUserBody["status"] = "active";
    const calls = serve(
      () => [
        jo,
        {
          ...sam,
          status,
          ...(status === "pending_deletion"
            ? {
                deleted_at: "2026-12-10T10:00:00Z",
                hard_delete_after: "2027-01-09T10:00:00Z",
              }
            : {}),
        },
      ],
      (operation) => {
        if (operation !== "deleteUser") {
          return undefined;
        }
        if (soleOwner) {
          throw refused(409, {
            code: "sole_owner",
            details: {
              workspaces: [
                { id: "ws_band", name: "The Band", slug: "band" },
                {
                  id: "ws_shut",
                  name: "The Shut",
                  slug: "shut",
                  suspended: true,
                },
              ],
            },
          });
        }
        status = "pending_deletion";
        return {
          user: { ...sam, status },
          workspaces: [{ id: "ws_sam", name: "Sam's", slug: "sams" }],
        };
      },
    );
    renderApp("/admin/users", { session: testSession, account: admin });
    const list = await userList();
    await user.click(
      within(list).getByRole("button", {
        name: "Delete…",
        description: "Sam sam@example.com",
      }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete the account of Sam?",
    });
    const confirm = within(dialog).getByRole("button", {
      name: "Delete account",
    });
    await user.click(confirm);
    expect(
      await within(dialog).findByText(
        /^Sam is the only owner of these workspaces/,
      ),
    ).toBeDefined();
    const blocking = within(dialog).getByRole("list", {
      name: "Workspaces without another owner",
    });
    expect(
      within(blocking)
        .getByRole("link", { name: "The Band" })
        .getAttribute("href"),
    ).toBe("/app/admin/workspaces?query=band");
    // A suspended one is marked so, as its owners cannot reach it.
    const [band, shut] = within(blocking).getAllByRole("listitem");
    expect(within(band).queryByText("Suspended")).toBeNull();
    expect(within(shut).getByText("Suspended")).toBeDefined();
    // Once another member owns the workspace too, the deletion goes through.
    soleOwner = false;
    await user.click(confirm);
    expect(
      await screen.findByText(
        "The account of Sam is scheduled for deletion, with the workspace whose only member it is.",
      ),
    ).toBeDefined();
    expect(calledWith(calls, "deleteUser")).toHaveLength(2);
    expect(
      await within(list).findByRole("button", {
        name: "Cancel deletion",
        description: "Sam sam@example.com",
      }),
    ).toBeDefined();
    expect(within(list).getByText("Deleted for good")).toBeDefined();
  });

  it("says that the admin's own account is not theirs to delete when the server refuses it so", async () => {
    const user = userEvent.setup();
    serve(
      () => [sam],
      (operation) => {
        if (operation === "deleteUser") {
          throw refused(409, { code: "own_account" });
        }
        return undefined;
      },
    );
    renderApp("/admin/users", { session: testSession, account: admin });
    const list = await userList();
    await user.click(within(list).getByRole("button", { name: "Delete…" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Delete account" }),
    );
    expect(
      await within(dialog).findByText(
        "You cannot suspend or delete your own account. Another instance admin can.",
      ),
    ).toBeDefined();
  });

  it("cancels an account's deletion", async () => {
    const user = userEvent.setup();
    let status: AdminUserBody["status"] = "pending_deletion";
    const calls = serve(
      () => [
        {
          ...sam,
          status,
          ...(status === "pending_deletion"
            ? {
                deleted_at: "2026-12-10T10:00:00Z",
                hard_delete_after: "2027-01-09T10:00:00Z",
              }
            : {}),
        },
      ],
      (operation) => {
        if (operation === "restoreUser") {
          status = "active";
          return { user: { ...sam, status }, workspaces: [] };
        }
        return undefined;
      },
    );
    renderApp("/admin/users", { session: testSession, account: admin });
    const list = await userList();
    // An account whose deletion is pending is neither suspended nor deleted
    // again.
    expect(within(list).queryByRole("button", { name: "Delete…" })).toBeNull();
    expect(within(list).queryByRole("button", { name: "Suspend…" })).toBeNull();
    await user.click(
      within(list).getByRole("button", {
        name: "Cancel deletion",
        description: "Sam sam@example.com",
      }),
    );
    expect(
      await screen.findByText(
        "The account of Sam is no longer scheduled for deletion.",
      ),
    ).toBeDefined();
    expect(calledWith(calls, "restoreUser")).toEqual([
      [
        "restoreUser",
        expect.objectContaining({ path: { user_id: "usr_sam" } }),
      ],
    ]);
    expect(
      await within(list).findByRole("button", { name: "Suspend…" }),
    ).toBeDefined();
  });

  // Verifies: FR-AUTH-03/AC5
  it("gives an instance admin, where the instance sends no email, the links that reset an account's password and verify its address, to copy", async () => {
    const user = userEvent.setup();
    const calls = serve(
      () => [jo, sam],
      (operation) => {
        switch (operation) {
          case "issuePasswordResetLink":
            return {
              url: "http://localhost:8080/app/reset-password#token=reset",
              expires_at: "2026-12-10T12:00:00Z",
            };
          case "issueVerificationLink":
            return {
              url: "http://localhost:8080/app/verify-email#token=verify",
              expires_at: "2026-12-11T12:00:00Z",
            };
        }
        return undefined;
      },
    );
    renderApp("/admin/users", { session: testSession, account: admin });
    const list = await userList();
    // An address that is verified needs no link that verifies it.
    expect(
      within(list).queryByRole("button", {
        name: "Verification link…",
        description: "Jo jo@example.com",
      }),
    ).toBeNull();
    const reset = within(list).getByRole("button", {
      name: "Password-reset link…",
      description: "Sam sam@example.com",
    });
    await user.click(reset);
    let dialog = await screen.findByRole("dialog", {
      name: "Password-reset link for Sam",
    });
    expect(
      within(dialog).getByText(
        /^Give this link to the user of sam@example.com/,
      ),
    ).toBeDefined();
    expect(within(dialog).getByLabelText("Link")).toHaveProperty(
      "value",
      "http://localhost:8080/app/reset-password#token=reset",
    );
    expect(within(dialog).getByRole("button", { name: "Copy" })).toBeDefined();
    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(reset);

    await user.click(
      within(list).getByRole("button", {
        name: "Verification link…",
        description: "Sam sam@example.com",
      }),
    );
    dialog = await screen.findByRole("dialog", {
      name: "Verification link for Sam",
    });
    expect(within(dialog).getByLabelText("Link")).toHaveProperty(
      "value",
      "http://localhost:8080/app/verify-email#token=verify",
    );
    expect(calledWith(calls, "issuePasswordResetLink")).toEqual([
      [
        "issuePasswordResetLink",
        expect.objectContaining({
          body: { email: "sam@example.com" },
          headers: { "X-CSRF-Token": "csrf-token" },
        }),
      ],
    ]);
    expect(calledWith(calls, "issueVerificationLink")).toHaveLength(1);
  });

  it("offers no links where the instance sends email, which emails them to each account's own address", async () => {
    serve(() => [jo, sam]);
    renderApp("/admin/users", {
      session: testSession,
      account: admin,
      instance: { ...testInstance, email_configured: true },
    });
    const list = await userList();
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).queryByRole("button", { name: /link…$/ })).toBeNull();
  });

  it("searches the accounts by their addresses and their status, which the address of the page holds", async () => {
    const user = userEvent.setup();
    const calls = serve(() => [
      jo,
      sam,
      { ...sam, id: "usr_kim", email: "kim@example.com", display_name: "Kim" },
    ]);
    const { router } = renderApp("/admin/users", {
      session: testSession,
      account: admin,
    });
    const list = await userList();
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    await user.type(
      screen.getByRole("searchbox", { name: "Name or email address" }),
      "kim{Enter}",
    );
    await waitFor(() =>
      expect(within(list).getAllByRole("listitem")).toHaveLength(1),
    );
    expect(within(list).getByText("Kim")).toBeDefined();
    expect(router.state.location.search).toEqual({ query: "kim" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Status" }),
      "suspended",
    );
    expect(await screen.findByText("No account matches.")).toBeDefined();
    expect(router.state.location.search).toEqual({
      query: "kim",
      status: "suspended",
    });
    expect(calledWith(calls, "listAdminUsers").at(-1)).toEqual([
      "listAdminUsers",
      {
        query: {
          cursor: undefined,
          limit: 50,
          query: "kim",
          status: "suspended",
        },
      },
      expect.anything(),
    ]);
  });

  it("takes the text that the field holds, though not submitted, with the status that the admin chooses", async () => {
    const user = userEvent.setup();
    serve(() => [jo, sam]);
    const { router } = renderApp("/admin/users", {
      session: testSession,
      account: admin,
    });
    await userList();
    await user.type(
      screen.getByRole("searchbox", { name: "Name or email address" }),
      "sam",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Status" }),
      "active",
    );
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        query: "sam",
        status: "active",
      }),
    );
    expect(
      screen.getByRole("searchbox", { name: "Name or email address" }),
    ).toHaveProperty("value", "sam");
  });
});
