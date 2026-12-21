import type { Page } from "@playwright/test";
import { canvasOf, drawn, makeBoard, makeProject, test } from "./boards.ts";
import { signedIn } from "./content.ts";
import {
  en,
  expect,
  message,
  press,
  smallTargets,
  violations,
} from "./fixtures.ts";

// The account's keyboard shortcuts (PRD FR-EDIT-10, plan note N145): a key
// that the user adds to a command in the account's settings, by pressing
// it, runs the command, on the page and on the canvas, and still does after
// a reload, as the account keeps it; a combination that a browser keeps, and
// a key of another command, are refused, saying why; and the command gets
// its keys of the catalog back.

/** Returns the row of the settings of the command named name. */
function row(page: Page, name: string) {
  return page.getByRole("listitem", { name, exact: true });
}

/** Presses the settings' Add a key of the command named name, and then keys. */
async function addKey(page: Page, name: string, keys: string): Promise<void> {
  await press(
    row(page, name).getByRole("button", {
      name: message("account.shortcuts.add_label", { command: name }),
    }),
  );
  await expect(
    row(page, name).getByRole("button", {
      name: message("account.shortcuts.press", { command: name }),
    }),
  ).toBeFocused();
  await page.keyboard.press(keys);
}

test.describe("the account's keyboard shortcuts", () => {
  // Verifies: FR-EDIT-10/AC2, NFR-A11Y-08
  test("run a command by a key that the user gave it, on the page and on the canvas, after a reload too, and refuse a key that a browser keeps or another command has", async ({
    page,
  }) => {
    const session = await signedIn(page, "Kai Keys");
    const projectId = await makeProject(page.request, session, "Lighthouse");
    const board = await makeBoard(
      page.request,
      session,
      projectId,
      "Harbour",
      2,
      { cols: 2 },
    );
    await page.goto("/app/account/shortcuts");
    await expect(
      page.getByRole("heading", { name: en["account.shortcuts.title"] }),
    ).toBeVisible();
    expect(await violations(page)).toEqual([]);
    if (test.info().project.use.hasTouch) {
      expect(await smallTargets(page)).toEqual([]);
    }

    // The palette, by Ctrl and Shift and 9, which no browser keeps, nor the
    // editor of a text, which takes Ctrl and Shift and 8 for its bulleted
    // list.
    const palette = en["command.palette.open"];
    await addKey(page, palette, "Control+Shift+Digit8");
    await expect(page.getByRole("main")).toContainText(
      message("account.shortcuts.refused.reserved", {
        key: "Ctrl+Shift+8",
        combo: "Ctrl+Shift+8",
        of: en["account.shortcuts.list.editor"],
      }),
    );
    await addKey(page, palette, "Control+Shift+Digit9");
    await expect(
      page.getByRole("status").filter({ hasText: /\S/ }),
    ).toContainText(
      message("account.shortcuts.added", {
        key: "Ctrl+Shift+9",
        command: palette,
      }),
    );
    // The recorder keeps the focus once its key is saved.
    await expect(
      row(page, palette).getByRole("button", {
        name: message("account.shortcuts.add_label", { command: palette }),
      }),
    ).toBeFocused();
    // A note, by Q on the canvas.
    const note = en["command.canvas.add_note"];
    await addKey(page, note, "q");
    await expect(row(page, note).locator("kbd")).toHaveText(["N", "Q"]);
    // A combination of Chrome's, and a key of another command, refused.
    await addKey(page, note, "F7");
    await expect(page.getByText(/^F7 was not added: /)).toBeVisible();
    await addKey(page, note, "e");
    await expect(page.getByRole("main")).toContainText(
      message("account.shortcuts.refused.taken", {
        key: "E",
        command: en["command.canvas.add_element"],
      }),
    );
    await expect(row(page, note).locator("kbd")).toHaveText(["N", "Q"]);

    // The account keeps them.
    const res = await page.request.get("/api/v1/auth/account");
    expect(((await res.json()) as { shortcuts: unknown }).shortcuts).toEqual({
      "palette.open": [
        { key: "k", mod: true },
        { key: "9", code: "Digit9", mod: true, shift: "held" },
      ],
      "canvas.add_note": [{ key: "n" }, { key: "q" }],
    });

    await page.goto(`/app/projects/${projectId}/boards/${board.boardId}`);
    const canvas = canvasOf(page, board.name);
    await drawn(canvas);
    await page.reload();
    await drawn(canvas);
    await page.keyboard.press("Control+Shift+Digit9");
    const dialog = page.getByRole("dialog", { name: en["palette.title"] });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await canvas.focus();
    await page.keyboard.press("q");
    await expect(canvas).toHaveAttribute("data-annotations", "1");
    // The table of the shortcuts shows the account's keys.
    await canvas.focus();
    await page.keyboard.press("Shift+Slash");
    const table = page.getByRole("dialog", { name: en["shortcuts.title"] });
    await expect(
      table.getByRole("row", { name: new RegExp(`^${note}`) }).locator("kbd"),
    ).toHaveText(["N", "Q"]);
    await page.keyboard.press("Escape");
    await expect(table).toBeHidden();

    // Reset gives the command the catalog's keys back.
    await page.goto("/app/account/shortcuts");
    await press(
      row(page, note).getByRole("button", {
        name: message("account.shortcuts.reset_label", { command: note }),
      }),
    );
    await expect(row(page, note).locator("kbd")).toHaveText(["N"]);
    // Reset keeps the focus too, until it leaves it.
    await expect(
      row(page, note).getByRole("button", {
        name: message("account.shortcuts.reset_label", { command: note }),
      }),
    ).toBeFocused();
  });
});
