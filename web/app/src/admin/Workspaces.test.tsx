import type { AdminWorkspaceBody } from "@storycreep/shared/api";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp, testAccount, testSession } from "../test/app";
import { fakeApi, refused, startPage } from "../test/fake";

// The workspaces of the instance-admin area (PRD FR-ADMIN-03), as the
// router shows them over a fake of the API's client: what each holds, its
// suspension, which asks first, and its lifting, its deletion, which asks
// first, and its cancellation, which the server refuses of a workspace
// deleted with its only member's account, whose restoration restores it, as
// it refuses its deletion, which the account's deletion makes instead.

afterEach(() => {
  vi.restoreAllMocks();
});

const admin = { ...testAccount, instance_admin: true };

const band: AdminWorkspaceBody = {
  id: "ws_band",
  name: "The Band",
  slug: "band",
  status: "active",
  plan: "self_hosted",
  created_at: "2026-11-02T10:00:00Z",
  deleted_by_instance_admin: false,
  deleted_with_account: false,
  members: 4,
  projects: 3,
  storage_bytes: 2048,
};

/** band, as a pending deletion, with fields. */
function deleted(fields: Partial<AdminWorkspaceBody> = {}): AdminWorkspaceBody {
  return {
    ...band,
    status: "pending_deletion",
    deleted_at: "2026-12-10T10:00:00Z",
    hard_delete_after: "2027-01-09T10:00:00Z",
    ...fields,
  };
}

function expected(answer: unknown, operation: string): unknown {
  if (answer === undefined) {
    throw new Error(`unexpected ${operation}`);
  }
  return answer;
}

/** Answers the list of workspaces with workspaces, and the rest with own, or as the start page's. */
function serve(
  workspaces: () => AdminWorkspaceBody[],
  own?: (operation: string) => unknown,
) {
  return fakeApi((operation) => {
    const answer = own?.(operation);
    if (answer !== undefined) {
      return answer;
    }
    if (operation === "listAdminWorkspaces") {
      return { items: workspaces(), next_cursor: null };
    }
    return expected(startPage(operation), operation);
  });
}

function calledWith(calls: ReturnType<typeof fakeApi>, operation: string) {
  return calls.mock.calls.filter(([o]) => o === operation);
}

/** Returns the list of workspaces, once it shows them. */
async function workspaceList() {
  const list = await screen.findByRole("list", { name: "Workspaces" });
  await within(list).findAllByRole("listitem");
  return list;
}

describe("the instance's workspaces", () => {
  it("shows what each workspace holds, which names nothing in it", async () => {
    serve(() => [band]);
    renderApp("/admin/workspaces", { session: testSession, account: admin });
    const list = await workspaceList();
    const item = within(list).getByRole("listitem");
    const shown = [...item.querySelectorAll("dt")].map((dt) => [
      dt.textContent,
      dt.nextElementSibling?.textContent,
    ]);
    expect(shown).toEqual(
      expect.arrayContaining([
        ["Slug", "band"],
        ["Plan", "self_hosted"],
        ["Members", "4"],
        ["Projects", "3"],
        ["Stored files", "2 kB"],
      ]),
    );
  });

  it("suspends a workspace once the admin confirms, and lifts the suspension", async () => {
    const user = userEvent.setup();
    let status: AdminWorkspaceBody["status"] = "active";
    const calls = serve(
      () => [{ ...band, status }],
      (operation) => {
        switch (operation) {
          case "suspendWorkspace":
            status = "suspended";
            return { ...band, status };
          case "unsuspendWorkspace":
            status = "active";
            return { ...band, status };
        }
        return undefined;
      },
    );
    renderApp("/admin/workspaces", { session: testSession, account: admin });
    const list = await workspaceList();
    await user.click(
      within(list).getByRole("button", {
        name: "Suspend…",
        description: "The Band band",
      }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Suspend The Band?",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Suspend workspace" }),
    );
    expect(await screen.findByText("The Band is suspended.")).toBeDefined();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await user.click(
      await within(list).findByRole("button", { name: "Lift suspension" }),
    );
    expect(
      await screen.findByText("The members of The Band can reach it again."),
    ).toBeDefined();
    expect(calledWith(calls, "suspendWorkspace")).toEqual([
      [
        "suspendWorkspace",
        expect.objectContaining({
          path: { workspace_id: "ws_band" },
          headers: { "X-CSRF-Token": "csrf-token" },
        }),
      ],
    ]);
    expect(calledWith(calls, "unsuspendWorkspace")).toHaveLength(1);
  });

  it("deletes a workspace once the admin confirms, and cancels the deletion", async () => {
    const user = userEvent.setup();
    let workspace = band;
    const calls = serve(
      () => [workspace],
      (operation) => {
        switch (operation) {
          case "adminDeleteWorkspace":
            workspace = deleted({ deleted_by_instance_admin: true });
            return workspace;
          case "adminRestoreWorkspace":
            workspace = band;
            return workspace;
        }
        return undefined;
      },
    );
    renderApp("/admin/workspaces", { session: testSession, account: admin });
    const list = await workspaceList();
    await user.click(within(list).getByRole("button", { name: "Delete…" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete The Band?",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Delete workspace" }),
    );
    expect(
      await screen.findByText("The Band is scheduled for deletion."),
    ).toBeDefined();
    expect(
      await within(list).findByText(
        "An instance admin deleted it, so only an instance admin can cancel the deletion.",
      ),
    ).toBeDefined();
    await user.click(
      within(list).getByRole("button", { name: "Cancel deletion" }),
    );
    expect(
      await screen.findByText("The Band is no longer scheduled for deletion."),
    ).toBeDefined();
    expect(calledWith(calls, "adminDeleteWorkspace")).toHaveLength(1);
    expect(calledWith(calls, "adminRestoreWorkspace")).toHaveLength(1);
  });

  it("leads to the account to restore of a workspace deleted with it, which it does not restore itself", async () => {
    serve(() => [deleted({ deleted_with_account: true })]);
    renderApp("/admin/workspaces", { session: testSession, account: admin });
    const list = await workspaceList();
    expect(
      within(list).getByRole("button", { name: "Cancel deletion" }),
    ).toHaveProperty("disabled", true);
    expect(
      within(list)
        .getByRole("link", { name: "Accounts scheduled for deletion" })
        .getAttribute("href"),
    ).toBe("/app/admin/users?status=pending_deletion");
  });

  it("says to restore the account instead when the server refuses to restore a workspace deleted with it", async () => {
    const user = userEvent.setup();
    // The list was read before the account's deletion took the workspace
    // with it.
    serve(
      () => [deleted()],
      (operation) => {
        if (operation === "adminRestoreWorkspace") {
          throw refused(409, { code: "deleted_with_account" });
        }
        return undefined;
      },
    );
    renderApp("/admin/workspaces", { session: testSession, account: admin });
    const list = await workspaceList();
    await user.click(
      within(list).getByRole("button", { name: "Cancel deletion" }),
    );
    expect(
      await within(list).findByText(
        "This workspace was deleted with the account of its only member. Cancel the deletion of that account instead, which restores the workspace with it.",
      ),
    ).toBeDefined();
  });

  it("says to restore an owner's account first when the server refuses to restore a workspace whose every owner is being deleted", async () => {
    const user = userEvent.setup();
    serve(
      () => [deleted()],
      (operation) => {
        if (operation === "adminRestoreWorkspace") {
          throw refused(409, { code: "last_owner" });
        }
        return undefined;
      },
    );
    renderApp("/admin/workspaces", { session: testSession, account: admin });
    const list = await workspaceList();
    await user.click(
      within(list).getByRole("button", { name: "Cancel deletion" }),
    );
    expect(
      await within(list).findByText(
        "Every owner of this workspace has an account that is being deleted, which would leave the workspace without an owner. Cancel the deletion of an owner's account first.",
      ),
    ).toBeDefined();
  });

  it("says to delete the account instead when the server refuses to delete a workspace deleted with it", async () => {
    const user = userEvent.setup();
    // The list was read before the account's deletion took the workspace
    // with it.
    serve(
      () => [band],
      (operation) => {
        if (operation === "adminDeleteWorkspace") {
          throw refused(409, { code: "deleted_with_account" });
        }
        return undefined;
      },
    );
    renderApp("/admin/workspaces", { session: testSession, account: admin });
    const list = await workspaceList();
    await user.click(within(list).getByRole("button", { name: "Delete…" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete The Band?",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Delete workspace" }),
    );
    expect(
      await within(dialog).findByText(
        "This workspace was deleted with the account of its only member meanwhile. Delete that account instead, whose deletion only an instance admin can then cancel.",
      ),
    ).toBeDefined();
  });

  it("says that only an instance admin can cancel an owner's deletion of a suspended workspace", async () => {
    serve(() => [deleted({ suspended_at: "2026-12-10T11:00:00Z" })]);
    renderApp("/admin/workspaces", { session: testSession, account: admin });
    const list = await workspaceList();
    expect(
      within(list).getByText(
        "An owner deleted it, but while it is suspended, only an instance admin can cancel the deletion.",
      ),
    ).toBeDefined();
  });
});
