import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp, testAccount, testSession } from "../test/app";
import { fakeApi, refused, startPage } from "../test/fake";

// Who reaches the instance-admin area (PRD FR-ADMIN-03 AC1, FR-AUTH-03
// AC5), as the router shows it over a fake of the API's client: the
// header's link to it, which an instance admin's header alone has, and the
// page of no page at each of its addresses for anyone else, or for an
// instance admin whom the server refuses it to since the page read the
// account; and the area for an account that the operator has made an
// instance admin since the page read it.

afterEach(() => {
  vi.restoreAllMocks();
});

const admin = { ...testAccount, instance_admin: true };

/** The addresses of the area's pages. */
const areaPaths = [
  "/admin",
  "/admin/users",
  "/admin/workspaces",
  "/admin/jobs",
  "/admin/configuration",
];

function expected(answer: unknown, operation: string): unknown {
  if (answer === undefined) {
    throw new Error(`unexpected ${operation}`);
  }
  return answer;
}

/** The operations of the area, which only an instance admin may call. */
const areaOperations = new Set([
  "getAdminOverview",
  "getAdminConfiguration",
  "testAdminEmail",
  "listAdminUsers",
  "suspendUser",
  "unsuspendUser",
  "resetUserTwoFactor",
  "deleteUser",
  "restoreUser",
  "issuePasswordResetLink",
  "issueVerificationLink",
  "listAdminWorkspaces",
  "suspendWorkspace",
  "unsuspendWorkspace",
  "adminDeleteWorkspace",
  "adminRestoreWorkspace",
  "listAdminJobs",
  "retryAdminJob",
  "cancelAdminJob",
]);

/** Reports whether operation is one of the area's. */
function ofTheArea(operation: string): boolean {
  return areaOperations.has(operation);
}

describe("the instance-admin area", () => {
  // Verifies: FR-ADMIN-03/AC1
  it("is linked from an instance admin's header", async () => {
    fakeApi((operation) => expected(startPage(operation), operation));
    renderApp("/projects", { session: testSession, account: admin });
    await screen.findByRole("heading", { level: 1, name: "Projects" });
    const link = within(screen.getByRole("banner")).getByRole("link", {
      name: "Instance admin",
    });
    expect(link.getAttribute("href")).toBe("/app/admin");
  });

  // Verifies: FR-ADMIN-03/AC1
  it("is absent from the header of an account that is no instance admin", async () => {
    fakeApi((operation) => expected(startPage(operation), operation));
    renderApp("/projects", { session: testSession });
    await screen.findByRole("heading", { level: 1, name: "Projects" });
    const banner = screen.getByRole("banner");
    expect(within(banner).getByRole("link", { name: "Jo" })).toBeDefined();
    expect(
      within(banner).queryByRole("link", { name: "Instance admin" }),
    ).toBeNull();
    expect(screen.queryByRole("link", { name: /instance admin/i })).toBeNull();
  });

  // Verifies: FR-ADMIN-03/AC1, FR-AUTH-03/AC5
  it("shows an account that is no instance admin, as a workspace's admin, no page at any of its addresses, and asks the server nothing of it", async () => {
    const calls = fakeApi((operation) =>
      operation === "getAccount"
        ? testAccount
        : expected(startPage(operation), operation),
    );
    for (const path of areaPaths) {
      const view = renderApp(path, { session: testSession });
      expect(
        await screen.findByRole("heading", {
          level: 1,
          name: "Page not found",
        }),
      ).toBeDefined();
      // Nothing of the area shows, and none of the links that it gives out.
      expect(
        screen.queryByRole("navigation", { name: "Instance admin" }),
      ).toBeNull();
      expect(screen.queryByRole("button", { name: /link…$/ })).toBeNull();
      view.unmount();
    }
    expect(
      calls.mock.calls.filter(([operation]) => ofTheArea(operation)),
    ).toEqual([]);
  });

  it("reads the account again, and shows the area, once the operator has made it an instance admin since the page read it", async () => {
    fakeApi((operation) => {
      switch (operation) {
        case "getAccount":
          return admin;
        case "getAdminConfiguration":
          return { entries: [], capabilities: [], warnings: [] };
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/admin/configuration", { session: testSession });
    expect(
      await screen.findByRole("heading", { level: 1, name: "Configuration" }),
    ).toBeDefined();
    expect(
      within(screen.getByRole("banner")).getByRole("link", {
        name: "Instance admin",
      }),
    ).toBeDefined();
  });

  it("shows no page to an instance admin whom the server refuses it to, as once the role has been taken from them", async () => {
    fakeApi((operation) => {
      if (ofTheArea(operation)) {
        throw refused(403, { code: "instance_admin_required" });
      }
      return expected(startPage(operation), operation);
    });
    for (const path of areaPaths) {
      const view = renderApp(path, { session: testSession, account: admin });
      expect(
        await screen.findByRole("heading", {
          level: 1,
          name: "Page not found",
        }),
      ).toBeDefined();
      view.unmount();
    }
  });
});
