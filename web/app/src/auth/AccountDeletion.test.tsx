import type {
  AccountDeletionBody,
  RestoredAccountBody,
} from "@storycreep/shared/api";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sessionQuery } from "../api";
import { renderApp, testSession } from "../test/app";
import { fakeApi, refused, startPage } from "../test/fake";
import { accountDeletionQuery } from "./DeleteAccount";
import { signedIn } from "./session";

// The deletion of the signed-in account (PRD FR-GDPR-02, plan note N118), as
// the router shows it over a fake of the API's client: the confirmation,
// which asks for the account's password, the refusal of a sole owner, which
// names the workspaces, the page of the deletion, which needs no session and
// holds the link that cancels it, and the page of that link.

afterEach(() => {
  vi.restoreAllMocks();
});

const cancelURL = "http://localhost:8080/app/cancel-deletion#token=abc";

const deletion: AccountDeletionBody = {
  deleted_at: "2026-12-09T10:00:00Z",
  hard_delete_after: "2027-01-08T10:00:00Z",
  cancel_url: cancelURL,
  workspaces: [{ id: "ws_solo", name: "Solo", slug: "solo" }],
};

function expected(answer: unknown, operation: string): unknown {
  if (answer === undefined) {
    throw new Error(`unexpected ${operation}`);
  }
  return answer;
}

/** Answers what the account's data page reads, but for answer's operations. */
function serve(answer: (operation: string, request: unknown) => unknown) {
  return fakeApi((operation, request) => {
    const own = answer(operation, request);
    if (own !== undefined) {
      return own;
    }
    if (operation === "listPersonalDataExports") {
      return { items: [] };
    }
    return expected(startPage(operation), operation);
  });
}

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole("button", { name: "Delete account…" }),
  );
  return screen.findByRole("alertdialog", { name: "Delete your account?" });
}

describe("an account's deletion", () => {
  // Verifies: FR-GDPR-02/AC3
  it("asks for the password, and then shows, signed out, when the account is deleted and the link that cancels it", async () => {
    const user = userEvent.setup();
    const calls = serve((operation) =>
      operation === "deleteAccount" ? deletion : undefined,
    );
    const { router, queryClient } = renderApp("/account/data", {
      session: testSession,
    });
    const dialog = await openDialog(user);
    const confirm = within(dialog).getByRole("button", {
      name: "Delete account",
    });
    expect(confirm).toHaveProperty("disabled", true);
    await user.type(
      within(dialog).getByLabelText("Your password"),
      "correct horse battery staple",
    );
    expect(confirm).toHaveProperty("disabled", false);
    await user.click(confirm);
    await screen.findByRole("heading", {
      level: 1,
      name: "Account scheduled for deletion",
    });
    expect(router.state.location.pathname).toBe("/account-deleted");
    expect(
      screen.getByLabelText("Link that cancels the deletion"),
    ).toHaveProperty("value", cancelURL);
    expect(screen.getByText("Solo")).toBeDefined();
    await waitFor(() =>
      expect(queryClient.getQueryData(sessionQuery.queryKey)).toBeNull(),
    );
    // The page stays, signed out, rather than going to the sign-in screen.
    expect(router.state.location.pathname).toBe("/account-deleted");
    expect(
      calls.mock.calls.filter(([operation]) => operation === "deleteAccount"),
    ).toEqual([
      [
        "deleteAccount",
        expect.objectContaining({
          body: { current_password: "correct horse battery staple" },
          headers: expect.anything(),
        }),
      ],
    ]);
  });

  // Verifies: FR-GDPR-02/AC4
  it("names the workspaces of which the user is the only owner", async () => {
    const user = userEvent.setup();
    serve((operation) => {
      if (operation === "deleteAccount") {
        throw refused(409, {
          code: "sole_owner",
          details: {
            workspaces: [{ id: "ws_studio", name: "Studio", slug: "studio" }],
          },
        });
      }
      return undefined;
    });
    renderApp("/account/data", { session: testSession });
    const dialog = await openDialog(user);
    await user.type(
      within(dialog).getByLabelText("Your password"),
      "correct horse battery staple{Enter}",
    );
    expect(
      await within(dialog).findByText(/You are the only owner of these/),
    ).toBeDefined();
    const list = within(dialog).getByRole("list", {
      name: "Workspaces of which you are the only owner",
    });
    expect(
      within(list).getByRole("link", { name: "Studio" }).getAttribute("href"),
    ).toBe("/app/workspaces/ws_studio/members");
  });

  it("tells the only owner of a workspace that an instance admin suspended to ask an instance admin, rather than leading to it", async () => {
    const user = userEvent.setup();
    serve((operation) => {
      if (operation === "deleteAccount") {
        throw refused(409, {
          code: "sole_owner",
          details: {
            workspaces: [
              { id: "ws_studio", name: "Studio", slug: "studio" },
              { id: "ws_quay", name: "Quay", slug: "quay", suspended: true },
            ],
          },
        });
      }
      return undefined;
    });
    renderApp("/account/data", { session: testSession });
    const dialog = await openDialog(user);
    await user.type(
      within(dialog).getByLabelText("Your password"),
      "correct horse battery staple{Enter}",
    );
    const list = await within(dialog).findByRole("list", {
      name: "Workspaces of which you are the only owner",
    });
    expect(within(list).getByRole("link", { name: "Studio" })).toBeDefined();
    expect(within(list).queryByRole("link", { name: /Quay/ })).toBeNull();
    expect(
      within(list).getByText(
        "Quay, which an instance admin suspended: ask an instance admin to lift the suspension, or to delete it",
      ),
    ).toBeDefined();
  });

  it("says that the password is wrong at its field", async () => {
    const user = userEvent.setup();
    serve((operation) => {
      if (operation === "deleteAccount") {
        throw refused(403, {
          code: "wrong_password",
          details: {
            errors: [
              {
                location: "body.current_password",
                message: "is not the account's password",
              },
            ],
          },
        });
      }
      return undefined;
    });
    renderApp("/account/data", { session: testSession });
    const dialog = await openDialog(user);
    const field = within(dialog).getByLabelText("Your password");
    await user.type(field, "not the password{Enter}");
    await waitFor(() =>
      expect(field.getAttribute("aria-invalid")).toBe("true"),
    );
    expect(screen.getByRole("alertdialog")).toBeDefined();
  });

  it("drops the link once the page signs in again, so that going back to its page shows it to nobody else", async () => {
    const user = userEvent.setup();
    serve((operation) =>
      operation === "deleteAccount" ? deletion : undefined,
    );
    const { queryClient } = renderApp("/account/data", {
      session: testSession,
    });
    const dialog = await openDialog(user);
    await user.type(
      within(dialog).getByLabelText("Your password"),
      "correct horse battery staple{Enter}",
    );
    await screen.findByLabelText("Link that cancels the deletion");
    await waitFor(() =>
      expect(queryClient.getQueryData(sessionQuery.queryKey)).toBeNull(),
    );
    expect(queryClient.getQueryData(accountDeletionQuery.queryKey)).toEqual(
      deletion,
    );
    // Another user signs in at the same page.
    await signedIn(queryClient, { ...testSession, user_id: "usr_other" });
    expect(
      queryClient.getQueryData(accountDeletionQuery.queryKey),
    ).toBeUndefined();
  });

  it("says where the link is on a page opened anew", async () => {
    serve(() => undefined);
    renderApp("/account-deleted");
    expect(
      await screen.findByText(/open the link that you were given/),
    ).toBeDefined();
  });
});

describe("the link that cancels an account's deletion", () => {
  // Verifies: FR-GDPR-02/AC3
  it("cancels the deletion without signing in, once its user asks, and leads to signing in", async () => {
    const user = userEvent.setup();
    const restored: RestoredAccountBody = {
      email: "jo@example.com",
      workspaces: [{ id: "ws_solo", name: "Solo", slug: "solo" }],
    };
    const calls = serve((operation) =>
      operation === "cancelAccountDeletion" ? restored : undefined,
    );
    renderApp("/cancel-deletion#token=abc");
    const button = await screen.findByRole("button", {
      name: "Cancel deletion",
    });
    // Opening the page cancels nothing.
    expect(
      calls.mock.calls.filter(
        ([operation]) => operation === "cancelAccountDeletion",
      ),
    ).toEqual([]);
    await user.click(button);
    expect(await screen.findByText(/your account is back/)).toBeDefined();
    expect(
      screen.getByText(
        "These workspaces are back too: Solo. Any that an instance admin has suspended stays suspended, which keeps you out of it until they lift the suspension.",
      ),
    ).toBeDefined();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeDefined();
    expect(
      calls.mock.calls.filter(
        ([operation]) => operation === "cancelAccountDeletion",
      ),
    ).toEqual([
      [
        "cancelAccountDeletion",
        expect.objectContaining({ body: { token: "abc" } }),
      ],
    ]);
  });

  it("says that a link no longer cancels a deletion, or has expired", async () => {
    const user = userEvent.setup();
    let code = "token_invalid";
    serve((operation) => {
      if (operation === "cancelAccountDeletion") {
        throw refused(400, { code });
      }
      return undefined;
    });
    renderApp("/cancel-deletion#token=abc");
    await user.click(
      await screen.findByRole("button", { name: "Cancel deletion" }),
    );
    expect(await screen.findByText(/cancels no deletion/)).toBeDefined();
    code = "token_expired";
    await user.click(screen.getByRole("button", { name: "Cancel deletion" }));
    expect(await screen.findByText(/This link has expired/)).toBeDefined();
  });

  it("asks for the link when the page has none", async () => {
    serve(() => undefined);
    renderApp("/cancel-deletion");
    expect(await screen.findByText(/This page needs the link/)).toBeDefined();
  });
});
