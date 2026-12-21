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
      name: "Press the keys for “Open the command palette”, or Esc",
    });
    expect(document.activeElement).toBe(waiting);
    // Shift alone waits for the key that it modifies.
    fireEvent.keyDown(waiting, { key: "Shift", shiftKey: true });
    fireEvent.keyDown(waiting, {
      key: "(",
      code: "Digit9",
      ctrlKey: true,
      shiftKey: true,
    });
    await waitFor(() => expect(changes(calls)).toHaveLength(1));
    expect(changes(calls)[0]).toEqual({
      shortcuts: {
        "palette.open": [
          { key: "k", mod: true },
          { key: "9", code: "Digit9", mod: true, shift: "held" },
        ],
      },
    });
    expect(
      await screen.findByText(
        "Ctrl+Shift+9 now runs “Open the command palette”.",
      ),
    ).toBeDefined();
    // The page's key opens the palette, as its own Ctrl+K does.
    act(() => {
      fireEvent.keyDown(document.body, {
        key: "(",
        code: "Digit9",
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
        "E is already a key of “Add an element”: remove it there first.",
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
    // A key that the editor of a text takes, for a key of the page's that
    // acts in a text field too.
    await press("Go to the projects", {
      key: "*",
      code: "Digit8",
      ctrlKey: true,
      shiftKey: true,
    });
    expect(
      await screen.findByText(
        "Ctrl+Shift+8 was not added: it is Ctrl+Shift+8 of the editor of a text in this app, which keeps it for itself.",
      ),
    ).toBeDefined();
    // Ctrl, Shift, and 7 on a German keyboard, which types / there, and is
    // the search's Ctrl and / as it is pressed.
    await press("Add a note", {
      key: "/",
      code: "Digit7",
      ctrlKey: true,
      shiftKey: true,
    });
    expect(
      await screen.findByText(
        "Ctrl+Shift+7 is already a key of “Search the project”: remove it there first.",
      ),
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

  it("takes no repeat of a key held down for a key pressed, as of the Enter that started the recorder", async () => {
    // Open's key is F2, so that Enter is free, which would else be added.
    const shortcuts = { "canvas.open": [{ key: "F2" }] };
    const calls = accountApi(shortcuts);
    renderApp("/account/shortcuts", {
      session: testSession,
      account: { ...testAccount, shortcuts },
    });
    await screen.findByRole("heading", {
      level: 1,
      name: "Keyboard shortcuts",
    });
    const add = within(item("Add a note")).getByRole("button", {
      name: "Add a key to “Add a note”",
    });
    add.focus();
    fireEvent.keyDown(add, { key: "Enter", code: "Enter" });
    fireEvent.click(add);
    const waiting = within(item("Add a note")).getByRole("button", {
      pressed: true,
    });
    fireEvent.keyDown(waiting, { key: "Enter", code: "Enter", repeat: true });
    expect(waiting.getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(waiting, { key: "Escape" });
    expect(waiting.getAttribute("aria-pressed")).toBe("false");
    expect(changes(calls)).toEqual([]);
  });

  it("keeps the focus on the button that the user pressed while its change is saved, and after it where the button stays", async () => {
    const user = userEvent.setup();
    const calls = accountApi({
      "canvas.zoom_in": [{ key: "+" }, { key: "=" }],
    });
    renderApp("/account/shortcuts", {
      session: testSession,
      account: {
        ...testAccount,
        shortcuts: { "canvas.zoom_in": [{ key: "+" }, { key: "=" }] },
      },
    });
    await screen.findByRole("heading", {
      level: 1,
      name: "Keyboard shortcuts",
    });
    const zoom = () => item("Zoom in");
    // The recorder, as its key is saved.
    await user.click(
      within(zoom()).getByRole("button", { name: "Add a key to “Zoom in”" }),
    );
    const recorder = within(zoom()).getByRole("button", { pressed: true });
    fireEvent.keyDown(recorder, { key: "q", code: "KeyQ" });
    expect(document.activeElement).toBe(recorder);
    await screen.findByText("Q now runs “Zoom in”.");
    expect(document.activeElement).toBe(recorder);
    // The button of a key removed, which the next key's takes the place of.
    const first = within(zoom()).getByRole("button", {
      name: "Remove + from “Zoom in”",
    });
    await user.click(first);
    await screen.findByText("+ no longer runs “Zoom in”.");
    expect(document.activeElement).toBe(first);
    expect(first.getAttribute("aria-label")).toBe("Remove = from “Zoom in”");
    // Reset, which stays until the focus leaves it.
    const reset = within(zoom()).getByRole("button", {
      name: "Reset the keys of “Zoom in”",
    });
    await user.click(reset);
    await screen.findByText("“Zoom in” has its usual keys again.");
    expect(document.activeElement).toBe(reset);
    expect(reset.getAttribute("aria-disabled")).toBe("true");
    await user.tab();
    expect(
      within(zoom()).queryByRole("button", {
        name: "Reset the keys of “Zoom in”",
      }),
    ).toBeNull();
    expect(changes(calls)).toEqual([
      {
        shortcuts: {
          "canvas.zoom_in": [{ key: "+" }, { key: "=" }, { key: "q" }],
        },
      },
      { shortcuts: { "canvas.zoom_in": [{ key: "=" }, { key: "q" }] } },
      { reset_shortcuts: ["canvas.zoom_in"] },
    ]);
  });

  it("removes one key for Enter held down on a key's button, or a double click, though the button is the next key's once the change is saved", async () => {
    // Each key held down, or click, a tenth of a second after the last, as
    // the change is saved in between.
    const user = userEvent.setup({ delay: 100 });
    const shortcuts = {
      "canvas.zoom_in": [
        { key: "+" },
        { key: "=" },
        { key: "q" },
        { key: "w" },
      ],
    };
    const calls = accountApi(shortcuts);
    renderApp("/account/shortcuts", {
      session: testSession,
      account: { ...testAccount, shortcuts },
    });
    await screen.findByRole("heading", {
      level: 1,
      name: "Keyboard shortcuts",
    });
    const first = within(item("Zoom in")).getByRole("button", {
      name: "Remove + from “Zoom in”",
    });
    first.focus();
    await user.keyboard("{Enter>4/}");
    await screen.findByText("+ no longer runs “Zoom in”.");
    expect(first.getAttribute("aria-label")).toBe("Remove = from “Zoom in”");
    await user.dblClick(first);
    await screen.findByText("= no longer runs “Zoom in”.");
    expect(first.getAttribute("aria-label")).toBe("Remove Q from “Zoom in”");
    expect(changes(calls)).toEqual([
      {
        shortcuts: {
          "canvas.zoom_in": [{ key: "=" }, { key: "q" }, { key: "w" }],
        },
      },
      { shortcuts: { "canvas.zoom_in": [{ key: "q" }, { key: "w" }] } },
    ]);
  });

  it("refuses a command's own key of the catalog where, as it is pressed, it runs another command's of the account", async () => {
    const user = userEvent.setup();
    // Shift and 0 of the minimap, which types = of zoom in on a German
    // keyboard, whose place the page matches first.
    const shortcuts = {
      "canvas.zoom_in": [{ key: "+" }],
      "canvas.minimap": [
        { key: "m" },
        { key: "0", code: "Digit0" as const, shift: "held" as const },
      ],
    };
    const calls = accountApi(shortcuts);
    renderApp("/account/shortcuts", {
      session: testSession,
      account: { ...testAccount, shortcuts },
    });
    await screen.findByRole("heading", {
      level: 1,
      name: "Keyboard shortcuts",
    });
    await user.click(
      within(item("Zoom in")).getByRole("button", {
        name: "Add a key to “Zoom in”",
      }),
    );
    fireEvent.keyDown(
      within(item("Zoom in")).getByRole("button", { pressed: true }),
      { key: "=", code: "Digit0", shiftKey: true },
    );
    expect(
      await screen.findByText(
        "= is already a key of “Show or hide the minimap”: remove it there first.",
      ),
    ).toBeDefined();
    expect(changes(calls)).toEqual([]);
  });

  it("refuses to give a command its catalog's keys back where another command has one of them now, naming it", async () => {
    const user = userEvent.setup();
    // E moved from Add an element to Add a note.
    const shortcuts = {
      "canvas.add_element": [],
      "canvas.add_note": [{ key: "n" }, { key: "e" }, { key: "q" }],
    };
    const calls = accountApi(shortcuts);
    renderApp("/account/shortcuts", {
      session: testSession,
      account: { ...testAccount, shortcuts },
    });
    await screen.findByRole("heading", {
      level: 1,
      name: "Keyboard shortcuts",
    });
    await user.click(
      within(item("Add an element")).getByRole("button", {
        name: "Reset the keys of “Add an element”",
      }),
    );
    expect(
      await screen.findByText(
        "E is already a key of “Add a note”: remove it there first.",
      ),
    ).toBeDefined();
    expect(changes(calls)).toEqual([]);
  });

  it("gives a command back a key of its own of the page's platform, saving its catalog's keys as a reset, and starts from the account as the server has it", async () => {
    const user = userEvent.setup();
    // Another device removed the search's key since the page read the
    // account.
    const calls = accountApi({ "project.search": [] });
    renderApp("/account/shortcuts", {
      session: testSession,
      account: { ...testAccount, shortcuts: {} },
    });
    await screen.findByRole("heading", {
      level: 1,
      name: "Keyboard shortcuts",
    });
    const search = () => item("Search the project");
    await waitFor(() =>
      expect(within(search()).getByText("No key")).toBeDefined(),
    );
    await user.click(
      within(search()).getByRole("button", {
        name: "Add a key to “Search the project”",
      }),
    );
    // Ctrl and /, which Safari keeps as Cmd and / on macOS, but which is
    // the search's own on Linux, whose page this is.
    fireEvent.keyDown(within(search()).getByRole("button", { pressed: true }), {
      key: "/",
      code: "Slash",
      ctrlKey: true,
    });
    await waitFor(() => expect(changes(calls)).toHaveLength(1));
    expect(changes(calls)[0]).toEqual({ reset_shortcuts: ["project.search"] });
  });

  it("says in its alert, and once above the commands, naming them, where a change that it saved leaves two commands sharing a key, as of a key that another tab gave another command since, and shows the account's keys", async () => {
    const user = userEvent.setup();
    // The page reads the account without shortcuts, and another tab then
    // gives Q to Add a note, which the server merges the change with.
    const calls = fakeApi((operation, input) => {
      switch (operation) {
        case "getAccount":
          return { ...testAccount, shortcuts: {} };
        case "updateAccount":
          return {
            ...testAccount,
            shortcuts: {
              "canvas.add_note": [{ key: "q" }],
              ...(input as { body: { shortcuts?: AccountBody["shortcuts"] } })
                .body.shortcuts,
            },
          };
      }
      throw new Error(`unexpected ${operation}`);
    });
    renderApp("/account/shortcuts", {
      session: testSession,
      account: { ...testAccount, shortcuts: {} },
    });
    await screen.findByRole("heading", {
      level: 1,
      name: "Keyboard shortcuts",
    });
    await user.click(
      within(item("Add a branch")).getByRole("button", {
        name: "Add a key to “Add a branch”",
      }),
    );
    fireEvent.keyDown(
      within(item("Add a branch")).getByRole("button", { pressed: true }),
      { key: "q", code: "KeyQ" },
    );
    await waitFor(() => expect(changes(calls)).toHaveLength(1));
    expect(changes(calls)[0]).toEqual({
      shortcuts: { "canvas.add_branch": [{ key: "b" }, { key: "q" }] },
    });
    const said = await screen.findByText(
      "Saved, but none of your keys are used, as each of these commands shares a key with another: Add a branch and Add a note.",
    );
    expect(said.closest('[role="alert"]')).not.toBeNull();
    expect(screen.queryByText("Q now runs “Add a branch”.")).toBeNull();
    expect(
      screen.getByText(
        "None of your keys are used, as each of these commands shares a key with another: Add a branch and Add a note. Every command has its usual keys until no two commands share one.",
      ),
    ).toBeDefined();
    // The keys as the account has them, of which the user removes the one
    // that two commands share.
    expect(
      within(item("Add a note"))
        .getAllByRole("button", { name: /^Remove / })
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Remove Q from “Add a note”"]);
    expect(
      within(item("Add a branch"))
        .getAllByRole("button", { name: /^Remove / })
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Remove B from “Add a branch”", "Remove Q from “Add a branch”"]);
  });

  it("says why it does not take the account's keys of a command, which has its catalog's, and shows them in the palette where it takes them", async () => {
    const user = userEvent.setup();
    const shortcuts = {
      // Ctrl+T, which Chrome keeps.
      "canvas.add_note": [{ key: "t", mod: true }],
      "go.projects": [
        {
          key: "9",
          code: "Digit9" as const,
          mod: true,
          shift: "held" as const,
        },
      ],
    };
    accountApi(shortcuts);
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
        /^Your keys for this command are not used, as one of them is Ctrl\+T of Chrome on Windows and Linux, and Edge, of the same engine: it has its usual keys until you change them\.$/,
      ),
    ).toBeDefined();
    expect(screen.queryByText(/^None of your keys are used/)).toBeNull();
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
