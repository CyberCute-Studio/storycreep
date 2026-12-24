import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { load, Runtime } from "@storycreep/shared/flow";
import { canvasOf, dragOn, drawn, settled, test } from "../e2e/boards.ts";
import { en, expect } from "../e2e/fixtures.ts";
import { readZip } from "../src/releases/zip.ts";
import * as app from "./app.ts";
import { goTo, nodeOf, pressButton } from "./app.ts";
import { readGuide, type Section } from "./guide.ts";
import { cleanHost, run } from "./host.ts";

// The walkthrough of the docs' page Getting started (PRD §12.1, exit
// criterion 5, plan items 116 and 118): from an empty directory to a first
// published release, and its download, by what the page says alone. Each
// command that it runs is one that the page gives, each file one that the
// page has the reader download, and each control that it presses one that the
// page names (guide.ts), so that a command, a file, or a name that changed
// in one place alone fails it; and it follows every name of each section
// that it follows, so that the page names nothing that the app does not
// have. What the page leaves to the reader's eyes, as the fields of "your
// name", it finds by the app's own labels.

/** The most that a reader takes from `docker compose up` to a first published release, in ms. */
const limit = 15 * 60_000;

cleanHost();

// Verifies: FR-ADMIN-07/AC1, FR-ADMIN-07/AC3
test("a clean host reaches a first published release by following Getting started alone", async ({
  page,
}) => {
  test.setTimeout(limit + 5 * 60_000);
  const guide = readGuide("getting-started");
  const started = await run(guide("Run Storycreep"), page);
  await openSample(guide("Open the sample project"), page);
  await play(guide("Try it in play mode"), page);
  await write(guide("Write a conversation"), page);
  await check(guide("Check the project"), page);
  await publish(guide("Publish a release"), page);
  const took = Date.now() - started;
  test.info().annotations.push({
    type: "docker compose up to a first published release",
    description: `${Math.round(took / 1000)} s`,
  });
  expect(took).toBeLessThan(limit);
});

/** "Open the sample project": from the workspace's page to its first board. */
async function openSample(docs: Section, page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    docs.says("Projects"),
  );
  for (const name of ["New project", "Import project"]) {
    await expect(
      page.getByRole("button", { name: docs.says(name), exact: true }),
    ).toBeVisible();
  }
  await pressButton(page, docs.says("Open the sample project"));
  // The server makes a whole project before it answers.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "The Lighthouse Keeper",
    { timeout: 30_000 },
  );
  for (const board of [
    "Harbour Intro",
    "Elara — First Meeting",
    "Harbourmaster",
  ]) {
    expect(docs.tells(`*${board}*`)).toBe(true);
    await expect(
      page.getByRole("link", { name: board, exact: true }),
    ).toBeVisible();
  }
  for (const name of [
    "Boards",
    "Variables",
    "Components",
    "Validation",
    "Releases",
  ]) {
    await expect(
      page.getByRole("link", { name: docs.says(name), exact: true }),
    ).toBeVisible();
  }
  await app.openBoard(page, "Harbour Intro");
  expect(docs.left()).toEqual([]);
}

/** "Try it in play mode": the sample, from its first line, by the key and by the menu. */
async function play(docs: Section, page: Page): Promise<void> {
  const canvas = canvasOf(page, "Harbour Intro");
  await settled(canvas);
  expect(docs.tells("On a board, click an empty place")).toBe(true);
  await app.clickBoard(canvas);
  await page.keyboard.press(docs.says("P"));
  const panel = page.getByRole("region", {
    name: docs.says("Play"),
    exact: true,
  });
  const line = panel.getByRole("region", { name: en["play.current"] });
  await expect(line).toBeVisible();
  await expect(
    panel.getByRole("region", { name: docs.says("Values"), exact: true }),
  ).toBeVisible();
  // Lines with one unlabelled way on, and then one with choices.
  const choices = panel
    .getByRole("region", { name: en["play.choices"] })
    .getByRole("button");
  const first = await line.innerText();
  await choices.first().click();
  await expect(line).not.toHaveText(first, { useInnerText: true });
  await pressButton(page, docs.says("Step back"));
  await expect(line).toHaveText(first, { useInnerText: true });
  await choices.first().click();
  for (let steps = 0; steps < 10; steps++) {
    if ((await choices.allInnerTexts()).includes(docs.says("Continue"))) {
      break;
    }
    await choices.first().click();
  }
  await expect(choices.filter({ hasText: "Continue" })).toBeVisible();
  await pressButton(page, docs.says("Restart"));
  await expect(line).toHaveText(first, { useInnerText: true });
  await pressButton(page, docs.says("Stop"));
  await expect(panel).toBeHidden();

  // By the menu of an empty place of the board, and of a node.
  expect(docs.tells("with nothing selected, Shift+F10 opens")).toBe(true);
  expect(docs.tells("or Shift+P on the board, ends play")).toBe(true);
  await canvas.focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+F10");
  await page
    .getByRole("menuitem", {
      name: docs.says("Play from the board's entry node"),
      exact: true,
    })
    .click();
  await expect(line).toHaveText(first, { useInnerText: true });
  await canvas.focus();
  await page.keyboard.press("Shift+P");
  await expect(panel).toBeHidden();
  await page
    .getByRole("treeitem", { includeHidden: true })
    .first()
    .press("Space");
  await canvas.focus();
  await page.keyboard.press("Shift+F10");
  await page
    .getByRole("menuitem", { name: docs.says("Play from here"), exact: true })
    .click();
  await expect(line).toBeVisible();
  await pressButton(page, "Stop");
  expect(docs.left()).toEqual([]);
}

/** "Write a conversation": a board of three elements, whose choice costs coins, and a variable. */
async function write(docs: Section, page: Page): Promise<void> {
  // A variable, which the conversation's script changes and a choice reads.
  await goTo(page, docs, "Variables");
  await app.make(
    page,
    docs,
    "New variable",
    "Create the variable",
    async (dialog) => {
      const field = (name: string) =>
        dialog.getByLabel(docs.says(name), { exact: true });
      await field("Key").fill("ferry_paid");
      await field("Type").selectOption("bool");
      await expect(field("Default")).toBeVisible();
    },
  );

  // The board.
  await goTo(page, docs, "Boards");
  const canvas = await app.newBoard(page, docs, "The Ferry");

  // What Add adds, and each by its key: the branch and the jumper, which the
  // conversation does without, are undone.
  await pressButton(page, docs.says("Add"));
  for (const name of ["Element", "Branch", "Jumper"]) {
    await expect(
      page.getByRole("menuitem", { name: docs.says(name), exact: true }),
    ).toBeVisible();
  }
  await page.keyboard.press("Escape");
  // The menu gives its button the focus as it closes, which a key pressed on
  // the canvas before then would go to.
  await expect(
    page.getByRole("button", { name: "Add", exact: true }),
  ).toBeFocused();
  expect(docs.tells("once you have clicked an empty place of the board")).toBe(
    true,
  );
  await app.clickBoard(canvas);
  for (const [key, kind] of [
    ["B", "Branch"],
    ["J", "Jumper"],
  ]) {
    await page.keyboard.press(docs.says(key));
    await expect(
      page.getByRole("treeitem", {
        name: new RegExp(`^Untitled, ${kind}`),
        selected: true,
        includeHidden: true,
      }),
    ).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+Z");
    await expect(canvas).toHaveAttribute("data-nodes", "0");
    // The canvas shows the undo before the server has answered it, and the
    // page takes no other until then, when it offers the redo.
    await expect(
      page.getByRole("button", { name: en["history.redo"], exact: true }),
    ).toBeEnabled();
  }
  await page.keyboard.press(docs.says("E"));
  await expect(canvas).toHaveAttribute("data-nodes", "1");

  // Its text, and its fields in the Inspector.
  expect(docs.tells("select it and press Enter, to write its text")).toBe(true);
  await app.write(page, docs, canvas, "Ten coins to cross, or stay ashore.");
  for (const kind of ["Dialogue", "Narration"]) {
    docs.says(kind);
  }
  // The new element is in the middle of the board, where a click on its card
  // has the board take the keys again, which the save of its text ended.
  expect(docs.tells("or **I** once you have clicked the node")).toBe(true);
  await canvas.click();
  await expect(canvas).toHaveAttribute("data-selected", "1");
  await page.keyboard.press(docs.says("I"));
  await expect(
    page.getByRole("button", { name: docs.says("Inspector"), exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await app.describe(page, docs, "Ferryman", "Dialogue", {
    speaker: "Mira",
  });

  // A drag of its handle onto an empty place creates the next, connected.
  const next = async (dx: number, dy: number, nodes: number) => {
    const view = await settled(canvas);
    const handle = page.locator('[data-link="new"]');
    const box = await handle.boundingBox();
    if (box === null) {
      throw new Error("the element's handle is not shown");
    }
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await dragOn(page, from, {
      x: from.x + dx * view.zoom,
      y: from.y + dy * view.zoom,
    });
    await page
      .getByRole("dialog", { name: en["canvas.connect_new"] })
      .getByRole("button", { name: docs.says("Element"), exact: true })
      .click();
    await expect(canvas).toHaveAttribute("data-nodes", String(nodes));
  };
  await next(60, -120, 2);
  await app.write(page, docs, canvas, "The boat noses out into the fog.");
  await app.describe(page, docs, "Crossing", "Narration", { ends: true });

  // The first again, as a click on its card selects it, and by C a second
  // way on, to an element that E added.
  await app.clickBoard(canvas);
  await page.keyboard.press("E");
  await expect(canvas).toHaveAttribute("data-nodes", "3");
  await app.write(page, docs, canvas, "You watch the lamps go by.");
  await app.describe(page, docs, "Ashore", "Narration", { ends: true });
  await app.select(page, canvas, "Ferryman");
  await app.connect(page, docs, canvas, "Ashore (Narration)");
  await expect(canvas).toHaveAttribute("data-connections", "2");

  // The choices, each opened from its connection: their labels, and what the
  // first costs.
  expect(
    docs.tells("Select one and press Enter to open it in the Inspector"),
  ).toBe(true);
  for (const source of ["coins >= 10", "coins -= 10"]) {
    expect(docs.runs(source)).toBe(source);
  }
  await app.openConnection(page, canvas, "Ferryman", "Crossing");
  await app.choose(page, docs, {
    label: "Pay the ferryman",
    condition: "coins >= 10 and not ferry_paid",
    script: "coins -= 10\nferry_paid = true",
  });
  await app.openConnection(page, canvas, "Ferryman", "Ashore");
  await app.choose(page, docs, { label: "Stay ashore" });

  // The shortcuts, the commands, and the screenplay.
  expect(docs.tells("Click an empty place of a board and press **?**")).toBe(
    true,
  );
  await app.clickBoard(canvas);
  await page.keyboard.press(docs.says("?"));
  const shortcuts = page.getByRole("dialog", { name: en["shortcuts.title"] });
  await expect(shortcuts).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(shortcuts).toBeHidden();
  expect(docs.tells("Ctrl+K, or ⌘K, for every command of the page")).toBe(true);
  await page.keyboard.press("ControlOrMeta+K");
  await expect(
    page.getByRole("dialog", { name: en["palette.title"] }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page
    .getByRole("link", { name: docs.says("Script"), exact: true })
    .or(page.getByRole("button", { name: "Script", exact: true }))
    .click();
  await expect(
    page.getByText("Ten coins to cross, or stay ashore."),
  ).toBeVisible();
  await page
    .getByRole("link", { name: en["board.view_canvas"], exact: true })
    .or(
      page.getByRole("button", { name: en["board.view_canvas"], exact: true }),
    )
    .click();
  await drawn(canvas);

  // Its first node made its entry, from the node's menu, which the node's
  // type then says, as does the Inspector, which offers the same.
  const first = nodeOf(page, "Ferryman");
  await app.select(page, canvas, "Ferryman");
  expect(docs.tells("with the node selected, Shift+F10")).toBe(true);
  await page.keyboard.press("Shift+F10");
  await page
    .getByRole("menuitem", {
      name: docs.says("Make it the board's entry"),
      exact: true,
    })
    .click();
  await expect(first).toHaveAccessibleName(
    new RegExp(`^Ferryman, ${docs.says("Board entry")} · Dialogue`),
  );
  await app.inspect(page, docs);
  await expect(
    page
      .getByRole("region", { name: docs.says("Entry"), exact: true })
      .getByRole("status"),
  ).toHaveText(en["inspector.entry_board"]);

  // Played from there, with nothing selected: its first choice the player's
  // few coins do not pay, until the panel's Values give them more.
  await app.clickBoard(canvas);
  await page.keyboard.press(docs.says("P"));
  const panel = page.getByRole("region", { name: "Play", exact: true });
  const pay = panel.getByRole("button", { name: "Pay the ferryman" });
  await expect(
    panel.getByRole("button", { name: "Stay ashore" }),
  ).toBeVisible();
  await expect(pay).toHaveCount(0);
  const coins = panel.getByRole("textbox", { name: "coins", exact: true });
  await coins.fill("12");
  await coins.press("Enter");
  await pay.click();
  await expect(
    panel.getByText("The boat noses out into the fog."),
  ).toBeVisible();
  await expect(coins).toHaveValue("2");
  await pressButton(page, "Stop");
  expect(docs.left()).toEqual([]);
}

/** "Check the project": the sample's one warning. */
async function check(docs: Section, page: Page): Promise<void> {
  await goTo(page, docs, "Validation");
  expect(docs.tells("its variable `heard_rumour` is set and never read")).toBe(
    true,
  );
  await expect(page.getByText(/heard_rumour/).first()).toBeVisible();
  await expect(
    page.locator("main dl").first(),
    "the project has no error, and the sample's one warning",
  ).toContainText(/^Errors\s*0\s*Warnings\s*1\s*Infos/);
  await expect(
    page.getByRole("button").getByText(docs.says("Mute"), { exact: true }),
  ).not.toHaveCount(0);
  expect(docs.left()).toEqual([]);
}

/** "Publish a release": the first, 0.1.0, as its dialog proposes, to its download. */
async function publish(docs: Section, page: Page): Promise<void> {
  await goTo(page, docs, "Releases");
  // Where errors block publishing, which none does here.
  docs.says("Open the project's validation");
  expect(en["releases.publish.open_validation"]).toBe(
    "Open the project's validation",
  );
  expect(docs.tells("Keep the **Version** that it proposes, `0.1.0`")).toBe(
    true,
  );
  // Building is what it says for as long as that takes, which may be less
  // than the page takes to show it.
  expect(docs.says("Building")).toBe(en["releases.status.building"]);
  expect(docs.says("Ready")).toBe(en["releases.status.ready"]);
  const release = await app.publish(
    page,
    docs,
    "0.1.0",
    "The first release",
    async (dialog) => {
      await expect(dialog.getByText("0 errors, 1 warning")).toBeVisible();
      await dialog.getByRole("checkbox").check();
    },
  );
  await expect(
    release.getByText(docs.says("View"), { exact: true }),
  ).toBeVisible();
  const download = page.waitForEvent("download");
  await release.getByText(docs.says("Download"), { exact: true }).click();
  const zip = await readFile(await (await download).path());
  const game = new Runtime(
    await load(await readZip(new Uint8Array(zip))),
    true,
  );
  game.start("", "");
  expect(game.text()).not.toBe("");
  expect(docs.left()).toEqual([]);
}
