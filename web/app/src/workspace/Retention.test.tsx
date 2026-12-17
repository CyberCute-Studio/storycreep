import type {
  RetentionBody,
  UpdateWorkspaceBody,
  WorkspaceBody,
} from "@storycreep/shared/api";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp, testSession } from "../test/app";
import { fakeApi, refused, startPage, testWorkspace } from "../test/fake";

// A workspace's retention settings (PRD FR-GDPR-03, plan note N119), as the
// router shows them on the workspace's settings over a fake of the API's
// client: the form that its owners and admins change them with, which sends
// what changed alone, and refuses what is outside their bounds before it
// sends anything, and the list that its other members read, each with how
// long the instance keeps its audit log.

afterEach(() => {
  vi.restoreAllMocks();
});

const defaults: RetentionBody = {
  operation_log_days: 180,
  trash_days: 30,
  idempotency_hours: 24,
  audit_log_days: 365,
};

/** The workspace as GET /api/v1/workspaces/{workspace_id} answers it. */
function workspaceBody(retention: RetentionBody): WorkspaceBody {
  return {
    id: testWorkspace.id,
    name: testWorkspace.name,
    slug: testWorkspace.slug,
    default_locale: testWorkspace.default_locale,
    two_factor_required: false,
    created_at: testWorkspace.created_at,
    updated_at: testWorkspace.updated_at,
    role: "owner",
    retention,
  };
}

function expected(answer: unknown, operation: string): unknown {
  if (answer === undefined) {
    throw new Error(`unexpected ${operation}`);
  }
  return answer;
}

describe("a workspace's retention settings", () => {
  it("lets an owner change how long the trash is kept, sending that alone", async () => {
    const user = userEvent.setup();
    let retention = defaults;
    const calls = fakeApi((operation, input) => {
      switch (operation) {
        case "getWorkspace":
          return workspaceBody(retention);
        case "updateWorkspace": {
          const body = (input as { body: UpdateWorkspaceBody }).body;
          retention = { ...retention, ...body.retention };
          return workspaceBody(retention);
        }
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/workspaces/ws_studio/settings", { session: testSession });
    const section = await screen.findByRole("region", { name: "Retention" });
    const trash = await within(section).findByLabelText("Trash, in days");
    expect(trash).toHaveProperty("value", "30");
    expect(
      within(section).getByLabelText("Detailed change history, in days"),
    ).toHaveProperty("value", "180");
    expect(
      within(section).getByText(
        "The audit log keeps each entry for 365 days, as the instance's administrator has set it for every workspace.",
      ),
    ).toBeDefined();
    await user.clear(trash);
    await user.type(trash, "7");
    await user.click(
      within(section).getByRole("button", {
        name: "Save the retention settings",
      }),
    );
    expect(await within(section).findByText("Saved.")).toBeDefined();
    expect(
      calls.mock.calls.filter(([operation]) => operation === "updateWorkspace"),
    ).toEqual([
      [
        "updateWorkspace",
        expect.objectContaining({
          path: { workspace_id: "ws_studio" },
          body: { retention: { trash_days: 7 } },
          headers: expect.anything(),
        }),
      ],
    ]);
    expect(
      await within(section).findByLabelText("Trash, in days"),
    ).toHaveProperty("value", "7");

    // Saving again changes nothing, and sends nothing.
    await user.click(
      within(section).getByRole("button", {
        name: "Save the retention settings",
      }),
    );
    expect(
      await within(section).findByText(
        "Nothing has changed, so nothing was saved.",
      ),
    ).toBeDefined();
    expect(
      calls.mock.calls.filter(([operation]) => operation === "updateWorkspace"),
    ).toHaveLength(1);
  });

  it("refuses a value outside a setting's bounds before it sends anything", async () => {
    const user = userEvent.setup();
    const calls = fakeApi((operation) => {
      if (operation === "getWorkspace") {
        return workspaceBody(defaults);
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/workspaces/ws_studio/settings", { session: testSession });
    const section = await screen.findByRole("region", { name: "Retention" });
    const history = await within(section).findByLabelText(
      "Detailed change history, in days",
    );
    await user.clear(history);
    await user.type(history, "7");
    const hours = within(section).getByLabelText(
      "Answers to sent changes, in hours",
    );
    await user.clear(hours);
    await user.type(hours, "24.5");
    await user.click(
      within(section).getByRole("button", {
        name: "Save the retention settings",
      }),
    );
    expect(
      await within(section).findByText("Enter a whole number from 30 to 3650."),
    ).toBeDefined();
    expect(
      within(section).getByText("Enter a whole number from 24 to 168."),
    ).toBeDefined();
    expect(history.getAttribute("aria-invalid")).toBe("true");
    // The focus goes to the first field that the form refused, from the
    // button that sent it, so that a keyboard user lands on what to mend.
    expect(document.activeElement).toBe(history);
    expect(
      calls.mock.calls.filter(([operation]) => operation === "updateWorkspace"),
    ).toEqual([]);
  });

  it("shows the server's refusal of a setting at its field", async () => {
    const user = userEvent.setup();
    fakeApi((operation) => {
      switch (operation) {
        case "getWorkspace":
          return workspaceBody(defaults);
        case "updateWorkspace":
          throw refused(422, {
            code: "validation_failed",
            details: {
              errors: [
                {
                  location: "body.retention.trash_days",
                  message: "must be from 1 to 365",
                },
              ],
            },
          });
      }
      return expected(startPage(operation), operation);
    });
    renderApp("/workspaces/ws_studio/settings", { session: testSession });
    const section = await screen.findByRole("region", { name: "Retention" });
    const trash = await within(section).findByLabelText("Trash, in days");
    await user.clear(trash);
    await user.type(trash, "8");
    await user.click(
      within(section).getByRole("button", {
        name: "Save the retention settings",
      }),
    );
    expect(
      await within(section).findByText("Must be from 1 to 365."),
    ).toBeDefined();
  });

  it("lists the settings to a member who does not manage the workspace", async () => {
    fakeApi((operation) => {
      if (operation === "getWorkspace") {
        return {
          ...workspaceBody({ ...defaults, idempotency_hours: 48 }),
          role: "viewer",
        };
      }
      return expected(
        startPage(operation, [{ ...testWorkspace, role: "viewer" }]),
        operation,
      );
    });
    renderApp("/workspaces/ws_studio/settings", { session: testSession });
    const section = await screen.findByRole("region", { name: "Retention" });
    expect(await within(section).findByText("180 days")).toBeDefined();
    expect(within(section).getByText("30 days")).toBeDefined();
    expect(within(section).getByText("48 hours")).toBeDefined();
    expect(within(section).queryByRole("button")).toBeNull();
    expect(within(section).queryByRole("textbox")).toBeNull();
  });
});
