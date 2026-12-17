// The screens of two-factor authentication (PRD FR-AUTH-06): signing in with
// a code after the password, setting an authenticator app up on the
// account's security page, a workspace's requirement of it, which its
// owners set and which shows a member without it the way to set it up, and
// an instance admin's turning it off for a user who lost both factors.

import type {
  AccountBody,
  AdminUserBody,
  UpdateWorkspaceBody,
  WorkspaceBody,
} from "@storycreep/shared/api";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { accountQuery } from "../api";
import { renderApp, testAccount, testSession } from "../test/app";
import { fakeApi, refused, startPage, testWorkspace } from "../test/fake";
import { heldBack } from "./twoFactor";

afterEach(() => {
  vi.restoreAllMocks();
});

function expected(answer: unknown, operation: string): unknown {
  if (answer === undefined) {
    throw new Error(`unexpected ${operation}`);
  }
  return answer;
}

/** The test account with two-factor authentication on. */
const withTwoFactor = {
  ...testAccount,
  two_factor: {
    enabled: true,
    enabled_at: "2026-12-01T10:00:00Z",
    recovery_codes_remaining: 10,
  },
};

/** The refusal of a password that starts the sign-in's second step. */
const codeRequired = refused(401, {
  code: "two_factor_code_required",
  details: {
    challenge: "the-challenge",
    expires_at: "2099-01-01T00:00:00Z",
  },
});

/** The workspace as GET /api/v1/workspaces/{workspace_id} answers it. */
function workspaceBody(required: boolean): WorkspaceBody {
  return {
    id: testWorkspace.id,
    name: testWorkspace.name,
    slug: testWorkspace.slug,
    default_locale: testWorkspace.default_locale,
    two_factor_required: required,
    created_at: testWorkspace.created_at,
    updated_at: testWorkspace.updated_at,
    role: "owner",
    retention: {
      operation_log_days: 180,
      trash_days: 30,
      idempotency_hours: 24,
      audit_log_days: 365,
    },
  };
}

describe("signing in with two-factor authentication", () => {
  it("asks for a code after the password, and goes back once a code signs in", async () => {
    const user = userEvent.setup();
    let codes = 0;
    const calls = fakeApi((operation) => {
      switch (operation) {
        case "login":
          throw codeRequired;
        case "loginTwoFactor":
          codes++;
          if (codes === 1) {
            throw refused(401, { code: "invalid_credentials" });
          }
          return testSession;
        case "getAccount":
          return testAccount;
        case "listSessions":
          return { items: [testSession.session], next_cursor: null };
      }
      throw new Error(`unexpected ${operation}`);
    });
    const { router } = renderApp("/login?redirect=%2Faccount%2Fsessions");
    await user.type(
      await screen.findByLabelText("Email address"),
      "jo@example.com",
    );
    await user.type(screen.getByLabelText("Password"), "my password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    const code = await screen.findByLabelText("Code", { exact: false });
    expect(document.activeElement).toBe(code);
    expect(screen.queryByLabelText("Password")).toBeNull();
    await user.type(code, "000000");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      await screen.findByText("The code is wrong, or has been used already."),
    ).toBeDefined();
    await user.clear(screen.getByLabelText("Code", { exact: false }));
    await user.type(screen.getByLabelText("Code", { exact: false }), "123456");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByRole("heading", { level: 1, name: "Sessions" });
    expect(router.state.location.pathname).toBe("/account/sessions");
    expect(
      calls.mock.calls.filter(([operation]) => operation === "loginTwoFactor"),
    ).toEqual([
      [
        "loginTwoFactor",
        { body: { challenge: "the-challenge", code: "000000" } },
      ],
      [
        "loginTwoFactor",
        { body: { challenge: "the-challenge", code: "123456" } },
      ],
    ]);
  });

  it("goes back to the password, with the address, once the second step has ended", async () => {
    const user = userEvent.setup();
    fakeApi((operation) => {
      switch (operation) {
        case "login":
          throw codeRequired;
        case "loginTwoFactor":
          throw refused(400, { code: "token_expired" });
      }
      throw new Error(`unexpected ${operation}`);
    });
    renderApp("/login");
    await user.type(
      await screen.findByLabelText("Email address"),
      "jo@example.com",
    );
    await user.type(screen.getByLabelText("Password"), "a password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await user.type(
      await screen.findByLabelText("Code", { exact: false }),
      "123456",
    );
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      await screen.findByText(
        "The sign-in has ended. Sign in again with your password.",
      ),
    ).toBeDefined();
    expect(screen.getByLabelText("Email address")).toHaveProperty(
      "value",
      "jo@example.com",
    );
    // The focus, whose field went with the second step, moves to the form.
    expect(document.activeElement).toBe(screen.getByLabelText("Email address"));
    // Back, without a refusal, leads to the password too.
    await user.type(screen.getByLabelText("Password"), "a password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await user.click(await screen.findByRole("button", { name: "Back" }));
    expect(await screen.findByLabelText("Password")).toBeDefined();
    expect(
      screen.queryByText(
        "The sign-in has ended. Sign in again with your password.",
      ),
    ).toBeNull();
  });
});

describe("the second step of a sign-in", () => {
  it("does not send a code that is not there, which the server would count as a wrong one", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation) => {
      if (operation === "login") {
        throw codeRequired;
      }
      throw new Error(`unexpected ${operation}`);
    });
    renderApp("/login");
    await user.type(
      await screen.findByLabelText("Email address"),
      "jo@example.com",
    );
    await user.type(screen.getByLabelText("Password"), "a password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    const code = await screen.findByLabelText("Code", { exact: false });
    await user.type(code, "   ");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Enter the code.")).toBeDefined();
    expect(document.activeElement).toBe(code);
    expect(
      calls.mock.calls.filter(([operation]) => operation === "loginTwoFactor"),
    ).toEqual([]);
  });
});

describe("the account's two-factor authentication", () => {
  it("sets an authenticator app up with one of its codes and the password, and shows the recovery codes once", async () => {
    const user = userEvent.setup();
    const recovery = Array.from(
      { length: 10 },
      (_, i) => `ABCD-EFGH-JKMN-PQR${i}`,
    );
    let attempts = 0;
    const calls = fakeApi((operation) => {
      switch (operation) {
        case "beginTwoFactorSetup":
          return {
            secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
            uri: "otpauth://totp/Storycreep:jo%40example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Storycreep",
            expires_at: "2099-01-01T00:00:00Z",
          };
        case "enableTwoFactor":
          attempts++;
          if (attempts === 1) {
            throw refused(403, {
              code: "wrong_code",
              details: {
                errors: [{ location: "body.code", message: "is not it" }],
              },
            });
          }
          return {
            session: testSession,
            recovery_codes: recovery,
            two_factor: withTwoFactor.two_factor,
          };
        case "getSession":
          return testSession;
        case "getAccount":
          return attempts > 1 ? withTwoFactor : testAccount;
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/account/security", { session: testSession });
    const section = await screen.findByRole("region", {
      name: "Two-factor authentication",
    });
    expect(
      within(section).getByText("Two-factor authentication is off."),
    ).toBeDefined();
    await user.click(
      within(section).getByRole("button", {
        name: "Set up two-factor authentication",
      }),
    );
    expect(
      await within(section).findByRole("img", {
        name: "QR code of the key for an authenticator app",
      }),
    ).toBeDefined();
    expect(
      within(section).getByText("JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP"),
    ).toBeDefined();
    await user.type(within(section).getByLabelText("Code"), "000000");
    await user.type(
      within(section).getByLabelText("Current password"),
      "my password",
    );
    await user.click(within(section).getByRole("button", { name: "Turn on" }));
    expect(
      await within(section).findByText(
        "This is not the code that the app shows now.",
      ),
    ).toBeDefined();
    await user.clear(within(section).getByLabelText("Code"));
    await user.type(within(section).getByLabelText("Code"), "123456");
    await user.click(within(section).getByRole("button", { name: "Turn on" }));
    const list = await within(section).findByRole("list", {
      name: "Recovery codes",
    });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(recovery);
    expect(
      within(section).getByText(
        "Two-factor authentication is on. Every other session of your account is signed out.",
      ),
    ).toBeDefined();
    expect(
      calls.mock.calls.filter(([operation]) => operation === "enableTwoFactor"),
    ).toEqual([
      [
        "enableTwoFactor",
        expect.objectContaining({
          body: { current_password: "my password", code: "000000" },
          headers: { "X-CSRF-Token": "csrf-token" },
        }),
      ],
      [
        "enableTwoFactor",
        expect.objectContaining({
          body: { current_password: "my password", code: "123456" },
        }),
      ],
    ]);
    await user.click(
      within(section).getByRole("button", { name: "I have saved them" }),
    );
    expect(
      await within(section).findByText(/Two-factor authentication is on since/),
    ).toBeDefined();
    expect(within(section).queryByRole("list")).toBeNull();
  });

  it("says that a setup's hour has passed once its button is pressed, and starts again with a new key only on the next press", async () => {
    const user = userEvent.setup();
    let setups = 0;
    const calls = fakeApi((operation) => {
      switch (operation) {
        case "beginTwoFactorSetup":
          setups++;
          return setups === 1
            ? {
                secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
                uri: "otpauth://totp/Storycreep:jo?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
                // Its hour passes while the page shows it.
                expires_at: new Date(Date.now() + 200).toISOString(),
              }
            : {
                secret: "KRUGS4ZANFZSAYJAONSWG4TFOQQQ2222",
                uri: "otpauth://totp/Storycreep:jo?secret=KRUGS4ZANFZSAYJAONSWG4TFOQQQ2222",
                expires_at: "2099-01-01T00:00:00Z",
              };
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/account/security", { session: testSession });
    const section = await screen.findByRole("region", {
      name: "Two-factor authentication",
    });
    await user.click(
      within(section).getByRole("button", {
        name: "Set up two-factor authentication",
      }),
    );
    await within(section).findByText("JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP");
    await user.type(within(section).getByLabelText("Code"), "123456");
    await new Promise((resolve) => setTimeout(resolve, 250));
    await user.click(within(section).getByRole("button", { name: "Turn on" }));
    expect(
      await within(section).findByText(
        "This setup has ended, an hour after it began. Start again for a new key.",
      ),
    ).toBeDefined();
    // The key stays until the user starts again.
    expect(
      within(section).getByText("JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP"),
    ).toBeDefined();
    expect(setups).toBe(1);
    await user.click(
      within(section).getByRole("button", { name: "Start again" }),
    );
    expect(
      await within(section).findByText(
        "KRUG S4ZA NFZS AYJA ONSW G4TF OQQQ 2222",
      ),
    ).toBeDefined();
    expect(within(section).getByLabelText("Code")).toHaveProperty("value", "");
    expect(
      within(section).queryByText(
        "This setup has ended, an hour after it began. Start again for a new key.",
      ),
    ).toBeNull();
    expect(
      calls.mock.calls.filter(([operation]) => operation === "enableTwoFactor"),
    ).toEqual([]);
  });

  it("says that two-factor authentication is off when the recovery codes cannot be replaced for want of it", async () => {
    const user = userEvent.setup();
    let reset = false;
    fakeApi((operation) => {
      switch (operation) {
        case "regenerateRecoveryCodes":
          // An instance admin turned it off meanwhile.
          reset = true;
          throw refused(403, { code: "two_factor_required" });
        case "getAccount":
          return reset ? testAccount : withTwoFactor;
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/account/security", {
      session: testSession,
      account: withTwoFactor,
    });
    const section = await screen.findByRole("region", {
      name: "Two-factor authentication",
    });
    await user.click(
      within(section).getByRole("button", { name: "Make new recovery codes" }),
    );
    await user.type(
      within(section).getByLabelText("Current password"),
      "my password",
    );
    await user.click(
      within(section).getByRole("button", { name: "Make new recovery codes" }),
    );
    expect(
      await within(section).findByText("Two-factor authentication is off.", {
        selector: "[role=alert] p",
      }),
    ).toBeDefined();
    expect(
      screen.queryByText(
        "This workspace requires two-factor authentication. Set it up for your account to continue.",
      ),
    ).toBeNull();
    await waitFor(() =>
      expect(
        within(section).queryByText(/Two-factor authentication is on since/),
      ).toBeNull(),
    );
  });

  it("turns two-factor authentication off with the password", async () => {
    const user = userEvent.setup();
    let on = true;
    const calls = fakeApi((operation) => {
      switch (operation) {
        case "disableTwoFactor":
          on = false;
          return undefined;
        case "getAccount":
          return on ? withTwoFactor : testAccount;
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/account/security", {
      session: testSession,
      account: withTwoFactor,
    });
    const section = await screen.findByRole("region", {
      name: "Two-factor authentication",
    });
    expect(
      within(section).getByText(
        /Two-factor authentication is on since .*\. 10 recovery codes are left\./,
      ),
    ).toBeDefined();
    await user.click(
      within(section).getByRole("button", {
        name: "Turn off two-factor authentication",
      }),
    );
    await user.type(
      within(section).getByLabelText("Current password"),
      "my password",
    );
    await user.click(
      within(section).getByRole("button", {
        name: "Turn off two-factor authentication",
      }),
    );
    expect(
      await within(section).findByText("Two-factor authentication is off.", {
        selector: "[role=status] p",
      }),
    ).toBeDefined();
    expect(
      calls.mock.calls.filter(
        ([operation]) => operation === "disableTwoFactor",
      ),
    ).toEqual([
      [
        "disableTwoFactor",
        expect.objectContaining({ body: { current_password: "my password" } }),
      ],
    ]);
  });
});

describe("a workspace that requires two-factor authentication", () => {
  // Verifies: FR-AUTH-06/AC3
  it("shows a member without it the way to set it up in place of its pages", async () => {
    fakeApi((operation) =>
      expected(
        startPage(operation, [{ ...testWorkspace, two_factor_required: true }]),
        operation,
      ),
    );
    renderApp(`/workspaces/${testWorkspace.id}`, { session: testSession });
    expect(
      await screen.findByRole("heading", {
        name: "Two-factor authentication required",
      }),
    ).toBeDefined();
    expect(
      screen.getByText(
        "Studio requires two-factor authentication of its members. Set it up for your account to see its projects.",
      ),
    ).toBeDefined();
    const link = screen.getByRole("link", {
      name: "Set up two-factor authentication",
    });
    expect(link.getAttribute("href")).toBe(
      `/app/account/security?next=${encodeURIComponent(`/workspaces/${testWorkspace.id}`)}`,
    );
  });

  // Verifies: FR-AUTH-06/AC3
  it("shows the way to set it up where the server refuses a project for want of it", async () => {
    fakeApi((operation) => {
      if (operation === "getProject") {
        throw refused(403, { code: "two_factor_required" });
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/projects/prj_harbour", { session: testSession });
    expect(
      await screen.findByRole("heading", {
        name: "Two-factor authentication required",
      }),
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Set up two-factor authentication" }),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("lets the pages show once the account has set it up elsewhere, read again", async () => {
    let enabled = false;
    fakeApi((operation) => {
      if (operation === "listProjects" && !enabled) {
        throw refused(403, { code: "two_factor_required" });
      }
      return expected(
        startPage(operation, [{ ...testWorkspace, two_factor_required: true }]),
        operation,
      );
    });
    const { queryClient } = renderApp(`/workspaces/${testWorkspace.id}`, {
      session: testSession,
    });
    await screen.findByRole("heading", {
      name: "Two-factor authentication required",
    });
    // As once the tab, shown again, reads the account that another tab set
    // two-factor authentication up for.
    enabled = true;
    queryClient.setQueryData(accountQuery.queryKey, withTwoFactor);
    expect(await screen.findByText(/^No projects yet\./)).toBeDefined();
    expect(
      screen.queryByRole("heading", {
        name: "Two-factor authentication required",
      }),
    ).toBeNull();
  });

  it("holds back no instance admin, whose access the server decides, nor an account that the page does not know the two-factor authentication of", () => {
    const required = { two_factor_required: true, membership: true };
    expect(heldBack(required, testAccount)).toBe(true);
    expect(heldBack(required, withTwoFactor)).toBe(false);
    expect(heldBack({ ...required, membership: false }, testAccount)).toBe(
      false,
    );
    expect(heldBack(required, { ...testAccount, instance_admin: true })).toBe(
      false,
    );
    const kept = { ...testAccount } as Partial<AccountBody>;
    delete kept.two_factor;
    expect(heldBack(required, kept as AccountBody)).toBe(false);
  });

  it("lets an owner with it require it, sending that alone", async () => {
    const user = userEvent.setup();
    let required = false;
    const calls = fakeApi((operation, input) => {
      switch (operation) {
        case "getWorkspace":
          return workspaceBody(required);
        case "updateWorkspace":
          required =
            (input as { body: UpdateWorkspaceBody }).body.two_factor_required ??
            required;
          return workspaceBody(required);
      }
      return expected(
        startPage(operation, [
          { ...testWorkspace, two_factor_required: required },
        ]),
        operation,
      );
    });
    renderApp(`/workspaces/${testWorkspace.id}/settings`, {
      session: testSession,
      account: withTwoFactor,
    });
    const section = await screen.findByRole("region", {
      name: "Two-factor authentication",
    });
    const box = within(section).getByRole("checkbox", {
      name: "Require two-factor authentication of every member",
    });
    expect(box).toHaveProperty("checked", false);
    await user.click(box);
    await user.click(within(section).getByRole("button", { name: "Save" }));
    expect(await within(section).findByText("Saved.")).toBeDefined();
    expect(
      calls.mock.calls.filter(([operation]) => operation === "updateWorkspace"),
    ).toEqual([
      [
        "updateWorkspace",
        expect.objectContaining({
          path: { workspace_id: testWorkspace.id },
          body: { two_factor_required: true },
        }),
      ],
    ]);
    await waitFor(() =>
      expect(
        within(section).getByRole("checkbox", {
          name: "Require two-factor authentication of every member",
        }),
      ).toHaveProperty("checked", true),
    );
  });

  it("leads an owner without it to set their own up before they may require it", async () => {
    fakeApi((operation) => {
      if (operation === "getWorkspace") {
        return workspaceBody(false);
      }
      return expected(startPage(operation), operation);
    });
    renderApp(`/workspaces/${testWorkspace.id}/settings`, {
      session: testSession,
    });
    const section = await screen.findByRole("region", {
      name: "Two-factor authentication",
    });
    expect(
      within(section).getByRole("checkbox", {
        name: "Require two-factor authentication of every member",
      }),
    ).toHaveProperty("disabled", true);
    expect(
      within(section).getByRole("link", { name: "Set it up" }),
    ).toBeDefined();
  });
});

describe("an instance admin", () => {
  it("turns off the two-factor authentication of a user who lost both factors, once confirmed", async () => {
    const user = userEvent.setup();
    const admin = { ...testAccount, instance_admin: true };
    let on = true;
    const sam = (): AdminUserBody => ({
      id: "usr_sam",
      email: "sam@example.com",
      display_name: "Sam",
      status: "active",
      instance_admin: false,
      email_verified: true,
      two_factor: on,
      created_at: "2026-11-02T10:00:00Z",
    });
    const calls = fakeApi((operation) => {
      switch (operation) {
        case "listAdminUsers":
          return { items: [sam()], next_cursor: null };
        case "resetUserTwoFactor":
          on = false;
          return sam();
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/admin/users", { session: testSession, account: admin });
    const list = await screen.findByRole("list", { name: "Users" });
    await within(list).findByText("On");
    await user.click(
      within(list).getByRole("button", {
        name: "Turn off two-factor authentication…",
      }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Turn off the two-factor authentication of Sam?",
    });
    await user.click(within(dialog).getByRole("button", { name: "Turn off" }));
    expect(
      await screen.findByText("The two-factor authentication of Sam is off."),
    ).toBeDefined();
    expect(
      calls.mock.calls.filter(
        ([operation]) => operation === "resetUserTwoFactor",
      ),
    ).toEqual([
      [
        "resetUserTwoFactor",
        expect.objectContaining({ path: { user_id: "usr_sam" } }),
      ],
    ]);
    expect(await within(list).findByText("Off")).toBeDefined();
    expect(
      within(list).queryByRole("button", {
        name: "Turn off two-factor authentication…",
      }),
    ).toBeNull();
  });
});
