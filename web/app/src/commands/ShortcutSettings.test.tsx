import type { AccountBody } from "@storycreep/shared/api";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderApp, testAccount, testSession } from "../test/app";
import { fakeApi } from "../test/fake";

// The account's keyboard shortcuts (PRD FR-EDIT-10, plan note N145): a key
// pressed in the recorder is added to the command's keys, which the page
// acts on at once, refused where the page would refuse it, without asking
// the server, and the command gets its catalog's keys back; and the account's
// keys that the page does not take are said, with why.

/** Answers the account's change of shortcuts as the server merges it, and returns the calls. */
function accountApi(start: AccountBody["shortcuts"] = {}) {
  let account: AccountBody = { ...testAccount, shortcuts: start };
  return fakeApi((operation, input) => {
    switch (operation) {
      case "getAccount":
        return account;
      case "updateAccount": {
        const body = (
          input as {
            body: {
              shortcuts?: AccountBody["shortcuts"];
              reset_shortcuts?: string[];
            };
          }
        ).body;
        const next = { ...account.shortcuts };
        for (const id of body.reset_shortcuts ?? []) {
          delete next[id];
        }
        Object.assign(next, body.shortcuts ?? {});
        account = { ...account, shortcuts: next };
        return account;
      }
    }
    throw new Error(`unexpected ${operation}`);
  });
}

/** Returns the bodies of the account's changes that calls sent. */
function changes(calls: ReturnType<typeof fakeApi>) {
  return calls.mock.calls
    .filter(([operation]) => operation === "updateAccount")
    .map(([, input]) => (input as { body: unknown }).body);
}

/** Returns the settings' item of the command named name. */
function item(name: string) {
  return screen.getByRole("listitem", { name });
}

describe("the account's keyboard shortcuts", () => {
  it("add the key that the user presses to the command's, which the page then acts on, and give the command its catalog's keys back", async () => {
    const user = userEvent.setup();
    const calls = accountApi();
    renderApp("/account/shortcuts", {
      session: testSession,
      account: { ...testAccount, shortcuts: {} },
    });
    await screen.findByRole("heading", {
      level: 1,
      name: "Keyboard shortcuts",
    });
    const palette = item("Open the command palette");
    await user.click(
      within(palette).getByRole("button", {
        name: "Add a key to “Open the command palette”",
      }),
    );
    const waiting = within(palette).getByRole("button", {
      name: "Press the keys for “Open the command palette”, or Escape",
    });
    expect(document.activeElement).toBe(waiting);
    // Shift alone waits for the key that it modifies.
    fireEvent.keyDown(waiting, { key: "Shift", shiftKey: true });
    fireEvent.keyDown(waiting, {
      key: "*",
      code: "Digit8",
      ctrlKey: true,
      shiftKey: true,
    });
    await waitFor(() => expect(changes(calls)).toHaveLength(1));
    expect(changes(calls)[0]).toEqual({
      shortcuts: {
        "palette.open": [
          { key: "k", mod: true },
          { key: "8", code: "Digit8", mod: true, shift: "held" },
        ],
      },
    });
    expect(
      await screen.findByText(
        "Ctrl+Shift+8 now runs “Open the command palette”.",
      ),
    ).toBeDefined();
    // The page's key opens the palette, as its own Ctrl+K does.
    act(() => {
      fireEvent.keyDown(document.body, {
        key: "*",
        code: "Digit8",
        ctrlKey: true,
        shiftKey: true,
      });
    });
    const dialog = await screen.findByRole("dialog", { name: "Commands" });
    fireEvent.keyDown(within(dialog).getByRole("combobox"), {
      key: "Escape",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(
      within(item("Open the command palette")).getByRole("button", {
        name: "Reset the keys of “Open the command palette”",
      }),
    );
    await waitFor(() => expect(changes(calls)).toHaveLength(2));
    expect(changes(calls)[1]).toEqual({ reset_shortcuts: ["palette.open"] });
  });

  // Verifies: FR-EDIT-10/AC2
  it("refuses a key of another command, one that a browser keeps, and one of the page's without Ctrl or Cmd, saying why, without asking the server", async () => {
    const user = userEvent.setup();
    const calls = accountApi();
    renderApp("/account/shortcuts", {
      session: testSession,
      account: { ...testAccount, shortcuts: {} },
    });
    await screen.findByRole("heading", {
      level: 1,
      name: "Keyboard shortcuts",
    });
    const press = async (name: string, key: Record<string, unknown>) => {
      await user.click(
        within(item(name)).getByRole("button", {
          name: `Add a key to “${name}”`,
        }),
      );
      fireEvent.keyDown(
        within(item(name)).getByRole("button", { pressed: true }),
        key,
      );
    };
    await press("Add a note", { key: "e", code: "KeyE" });
    expect(
      await screen.findByText(
        "E already runs “Add an element”: remove it there first.",
      ),
    ).toBeDefined();
    await press("Add a note", { key: "F5", code: "F5" });
    expect(
      await screen.findByText(/^F5 was not added: it is F5 of /),
    ).toBeDefined();
    await press("Go to the projects", { key: "q", code: "KeyQ" });
    expect(
      await screen.findByText(/Q was not added: this command works anywhere/),
    ).toBeDefined();
    // Escape ends the recorder without a key.
    await user.click(
      within(item("Add a note")).getByRole("button", {
        name: "Add a key to “Add a note”",
      }),
    );
    fireEvent.keyDown(
      within(item("Add a note")).getByRole("button", { pressed: true }),
      { key: "Escape" },
    );
    expect(
      within(item("Add a note")).queryByRole("button", { pressed: true }),
    ).toBeNull();
    expect(changes(calls)).toEqual([]);
  });

  it("says why it does not take the account's keys of a command, which has its catalog's, and shows them in the palette where it takes them", async () => {
    const user = userEvent.setup();
    accountApi();
    const shortcuts = {
      "canvas.add_note": [{ key: "e" }],
      "go.projects": [
        {
          key: "9",
          code: "Digit9" as const,
          mod: true,
          shift: "held" as const,
        },
      ],
    };
    renderApp("/account/shortcuts", {
      session: testSession,
      account: { ...testAccount, shortcuts },
    });
    await screen.findByRole("heading", {
      level: 1,
      name: "Keyboard shortcuts",
    });
    expect(
      within(item("Add a note")).getByText(
        "Your keys for this command are not used, as one of them is a key of “Add an element”: it has its usual keys until you change them.",
      ),
    ).toBeDefined();
    expect(
      within(item("Add a note"))
        .getAllByRole("button", { name: /^Remove / })
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Remove N from “Add a note”"]);
    await user.keyboard("{Control>}k{/Control}");
    const dialog = await screen.findByRole("dialog", { name: "Commands" });
    expect(
      within(
        within(dialog).getByRole("option", { name: /Go to the projects/ }),
      ).getByText("Ctrl+Shift+9"),
    ).toBeDefined();
  });
});
