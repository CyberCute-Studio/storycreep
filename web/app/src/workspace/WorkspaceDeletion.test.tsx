import type { DeletedWorkspaceBody } from "@storycreep/shared/api";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp, testSession } from "../test/app";
import { fakeApi, refused, startPage, testWorkspace } from "../test/fake";

// The deletion of a workspace (PRD FR-TEN-05, plan note N117), as the router
// shows it over a fake of the API's client: the owner's confirmation, which
// asks for the workspace's slug, the page of the deletions that the user may
// cancel, the cancellation, and the workspace bar's link to that page.

afterEach(() => {
  vi.restoreAllMocks();
});

const deletion: DeletedWorkspaceBody = {
  id: testWorkspace.id,
  name: testWorkspace.name,
  slug: testWorkspace.slug,
  deleted_at: "2026-12-08T10:00:00Z",
  hard_delete_after: "2027-01-07T10:00:00Z",
};

function expected(answer: unknown, operation: string): unknown {
  if (answer === undefined) {
    throw new Error(`unexpected ${operation}`);
  }
  return answer;
}

describe("a workspace's deletion", () => {
  it("asks its owner for its slug before it deletes it, and then shows the deletions that they may cancel", async () => {
    const user = userEvent.setup();
    let deleted: DeletedWorkspaceBody[] = [];
    const calls = fakeApi((operation) => {
      switch (operation) {
        case "deleteWorkspace":
          deleted = [deletion];
          return deletion;
        case "listDeletedWorkspaces":
          return { items: deleted, next_cursor: null };
      }
      return expected(startPage(operation), operation);
    });
    const { router, queryClient } = renderApp(
      "/workspaces/ws_studio/settings",
      { session: testSession },
    );
    await user.click(
      await screen.findByRole("button", { name: "Delete workspace…" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete Studio?",
    });
    const confirm = within(dialog).getByRole("button", {
      name: "Delete workspace",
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
    await screen.findByRole("heading", {
      level: 1,
      name: "Scheduled for deletion",
    });
    // The page shows the deletion as soon as it opens, rather than the list
    // that the workspace bar read before, which did not hold it.
    expect(
      screen.queryByText("No workspace of yours is scheduled for deletion."),
    ).toBeNull();
    expect(router.state.location.pathname).toBe("/workspaces/deleted");
    // What the app read of the workspace is gone, so that going back asks the
    // server, which no longer finds it, and the page replaced the settings.
    expect(
      queryClient
        .getQueryCache()
        .findAll({ queryKey: ["workspaces", "ws_studio"] }),
    ).toEqual([]);
    expect(router.history.length).toBe(1);
    expect(
      calls.mock.calls.filter(([operation]) => operation === "deleteWorkspace"),
    ).toEqual([
      [
        "deleteWorkspace",
        expect.objectContaining({
          path: { workspace_id: "ws_studio" },
          query: { confirm: "studio" },
          headers: expect.anything(),
        }),
      ],
    ]);
    const list = await screen.findByRole("list", {
      name: "Workspaces scheduled for deletion",
    });
    expect(within(list).getByText("Studio")).toBeDefined();
  });

  it("says that the slug changed when the server refuses the confirmation", async () => {
    const user = userEvent.setup();
    fakeApi((operation) => {
      if (operation === "deleteWorkspace") {
        throw refused(422, {
          code: "validation_failed",
          details: {
            errors: [
              {
                location: "query.confirm",
                message: "is not the workspace's slug",
              },
            ],
          },
        });
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/workspaces/ws_studio/settings", { session: testSession });
    await user.click(
      await screen.findByRole("button", { name: "Delete workspace…" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await user.type(
      within(dialog).getByLabelText(
        "To confirm, type the workspace's slug, studio",
      ),
      "studio{Enter}",
    );
    expect(
      await within(dialog).findByText(/slug has changed since this page/),
    ).toBeDefined();
  });

  it("is not offered to an admin", async () => {
    fakeApi((operation) =>
      expected(
        startPage(operation, [{ ...testWorkspace, role: "admin" }]),
        operation,
      ),
    );
    renderApp("/workspaces/ws_studio/settings", { session: testSession });
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    expect(screen.queryByRole("button", { name: "Delete workspace…" })).toBe(
      null,
    );
  });

  it("is cancelled from the page of the deletions, which goes to the workspace again", async () => {
    const user = userEvent.setup();
    let deleted = [deletion];
    const calls = fakeApi((operation) => {
      switch (operation) {
        case "listDeletedWorkspaces":
          return { items: deleted, next_cursor: null };
        case "restoreWorkspace":
          deleted = [];
          return { ...testWorkspace, role: "owner" };
      }
      return expected(startPage(operation), operation);
    });
    const { router } = renderApp("/workspaces/deleted", {
      session: testSession,
    });
    const list = await screen.findByRole("list", {
      name: "Workspaces scheduled for deletion",
    });
    await user.click(
      within(list).getByRole("button", {
        name: "Cancel deletion",
        description: "Studio",
      }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/workspaces/ws_studio"),
    );
    expect(
      calls.mock.calls.filter(
        ([operation]) => operation === "restoreWorkspace",
      ),
    ).toEqual([
      [
        "restoreWorkspace",
        expect.objectContaining({ path: { workspace_id: "ws_studio" } }),
      ],
    ]);
  });

  it("offers no cancellation once the server no longer finds the deletion", async () => {
    const user = userEvent.setup();
    fakeApi((operation) => {
      switch (operation) {
        case "listDeletedWorkspaces":
          return { items: [deletion], next_cursor: null };
        case "restoreWorkspace":
          throw refused(404, { code: "not_found" });
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/workspaces/deleted", { session: testSession });
    const list = await screen.findByRole("list", {
      name: "Workspaces scheduled for deletion",
    });
    const cancel = within(list).getByRole("button", {
      name: "Cancel deletion",
      description: "Studio",
    });
    await user.click(cancel);
    await waitFor(() => expect(cancel).toHaveProperty("disabled", true));
    expect(within(list).getByRole("alert").textContent).not.toBe("");
  });

  it("says why when the server refuses to restore a workspace that would be left without an owner", async () => {
    const user = userEvent.setup();
    const message =
      "Every owner of this workspace has an account whose deletion is pending, which would leave the workspace without an owner. Cancel the deletion of an owner's account first.";
    fakeApi((operation) => {
      switch (operation) {
        case "listDeletedWorkspaces":
          return { items: [deletion], next_cursor: null };
        case "restoreWorkspace":
          throw refused(409, { code: "last_owner", message });
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/workspaces/deleted", { session: testSession });
    const list = await screen.findByRole("list", {
      name: "Workspaces scheduled for deletion",
    });
    const cancel = within(list).getByRole("button", {
      name: "Cancel deletion",
      description: "Studio",
    });
    await user.click(cancel);
    expect((await within(list).findByRole("alert")).textContent).toBe(message);
    // Once an owner's account deletion is cancelled, the restore may succeed.
    expect(cancel).toHaveProperty("disabled", false);
  });

  it("keeps the deletions that it read when a later page cannot be read", async () => {
    const user = userEvent.setup();
    fakeApi((operation, input) => {
      if (operation === "listDeletedWorkspaces") {
        if (
          (input as { query: { cursor?: string } }).query.cursor === undefined
        ) {
          return { items: [deletion], next_cursor: "next" };
        }
        throw refused(429, { code: "rate_limited" });
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/workspaces/deleted", { session: testSession });
    await screen.findByRole("list", {
      name: "Workspaces scheduled for deletion",
    });
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect(
      await screen.findByText("Too many requests. Try again in a moment."),
    ).toBeDefined();
    const list = screen.getByRole("list", {
      name: "Workspaces scheduled for deletion",
    });
    expect(
      within(list).getByRole("button", {
        name: "Cancel deletion",
        description: "Studio",
      }),
    ).toBeDefined();
  });

  it("says when there is none to cancel", async () => {
    fakeApi((operation) => expected(startPage(operation), operation));
    renderApp("/workspaces/deleted", { session: testSession });
    expect(
      await screen.findByText(
        "No workspace of yours is scheduled for deletion.",
      ),
    ).toBeDefined();
  });

  it("is linked from the workspace's pages while there is one to cancel", async () => {
    fakeApi((operation) =>
      operation === "listDeletedWorkspaces"
        ? { items: [{ ...deletion, id: "ws_old", name: "Old" }] }
        : expected(startPage(operation), operation),
    );
    renderApp("/workspaces/ws_studio", { session: testSession });
    const link = await screen.findByRole("link", {
      name: "1 workspace scheduled for deletion",
    });
    expect(link.getAttribute("href")).toBe("/app/workspaces/deleted");
  });

  it("is linked from the workspace's pages while its list cannot be read, to the page that says why", async () => {
    const user = userEvent.setup();
    fakeApi((operation) => {
      if (operation === "listDeletedWorkspaces") {
        throw refused(429, { code: "rate_limited" });
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/workspaces/ws_studio", { session: testSession });
    // The link says that the list could not be read, rather than that there
    // is a deletion, which the user may not have.
    await user.click(
      await screen.findByRole("link", {
        name: "The workspaces scheduled for deletion could not be read",
      }),
    );
    await screen.findByRole("heading", {
      level: 1,
      name: "Scheduled for deletion",
    });
    expect(
      await screen.findByText("Too many requests. Try again in a moment."),
    ).toBeDefined();
  });
});
