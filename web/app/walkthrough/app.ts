// What the documentation walkthroughs do in the app as the docs say
// (walkthrough.spec.ts, tutorial.spec.ts): each function follows one thing
// that a section of a page has its reader do, by the names that the section
// gives the controls (guide.ts).

import type { Locator, Page } from "@playwright/test";
import { canvasOf, drawn, pointOf, settled } from "../e2e/boards.ts";
import { en, expect, message } from "../e2e/fixtures.ts";
import type { Section } from "./guide.ts";

/** Presses the button named name of scope, the page or a part of it. */
export async function pressButton(
  scope: Page | Locator,
  name: string,
): Promise<void> {
  await scope.getByRole("button", { name, exact: true }).click();
}

/** Goes to the page of the project that docs names, in the project's navigation. */
export async function goTo(
  page: Page,
  docs: Section,
  name: string,
): Promise<void> {
  await page.getByRole("link", { name: docs.says(name), exact: true }).click();
  // The page's own heading, but that of the boards, whose page is headed by
  // the project's name, and has them under it.
  await expect(
    page.getByRole("heading", {
      name,
      exact: true,
      level: name === "Boards" ? 2 : 1,
    }),
  ).toBeVisible();
}

/** Opens the dialog of the button opens, has fill fill it in, and sends it by the button sends, both of which docs names. */
export async function make(
  page: Page,
  docs: Section,
  opens: string,
  sends: string,
  fill: (dialog: Locator) => Promise<void>,
): Promise<void> {
  await pressButton(page, docs.says(opens));
  const dialog = page.getByRole("dialog");
  await fill(dialog);
  await pressButton(dialog, docs.says(sends));
  await expect(dialog).toBeHidden();
}

/** Makes the board named name, on the page of the project's boards, opens it, and returns its canvas. */
export async function newBoard(
  page: Page,
  docs: Section,
  name: string,
): Promise<Locator> {
  await make(page, docs, "New board", "Create the board", (dialog) =>
    dialog.getByLabel(en["boards.board_name"], { exact: true }).fill(name),
  );
  return openBoard(page, name);
}

/** Opens the board named name, from the page of the project's boards, and returns its canvas. */
export async function openBoard(page: Page, name: string): Promise<Locator> {
  await page.getByRole("link", { name, exact: true }).click();
  const canvas = canvasOf(page, name);
  await drawn(canvas);
  await settled(canvas);
  return canvas;
}

/** Returns the node of the canvas titled title, as the canvas's tree lists it. */
export function nodeOf(page: Page, title: string): Locator {
  const start = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return page.getByRole("treeitem", {
    name: new RegExp(`^${start},`),
    includeHidden: true,
  });
}

/** Selects the node of canvas titled title, as a click on its card does. */
export async function select(
  page: Page,
  canvas: Locator,
  title: string,
): Promise<void> {
  await nodeOf(page, title).press("Space");
  await canvas.focus();
}

/**
 * Selects the node of canvas titled title by a click on its card, near the
 * card's lower left corner, where no other card may cover it. The Inspector
 * says of the node where that is, and is closed again if it was not open.
 */
export async function clickCard(
  page: Page,
  canvas: Locator,
  title: string,
): Promise<void> {
  const toggle = page.getByRole("button", {
    name: en["canvas.inspector"],
    exact: true,
  });
  const open = (await toggle.getAttribute("aria-pressed")) === "true";
  await select(page, canvas, title);
  if (!open) {
    await toggle.click();
  }
  const panel = page.getByRole("region", { name: title, exact: true });
  const place = async (name: string) =>
    Number(await panel.getByLabel(name, { exact: true }).inputValue());
  const at = {
    x: (await place(en["inspector.x"])) + 24,
    y: (await place(en["inspector.y"])) + 108,
  };
  if (!open) {
    await toggle.click();
    await expect(panel).toBeHidden();
  }
  await clickBoard(canvas);
  // Only now where on the page that is: what the toolbar says of a selection
  // takes a line of its own where the font is wide, as a Linux machine's may
  // be, so that the canvas moves up as nothing is selected any more.
  const card = await pointOf(canvas, at);
  await page.mouse.click(card.x, card.y);
  await expect(nodeOf(page, title)).toHaveAttribute("aria-selected", "true");
  await expect(canvas).toHaveAttribute("data-selected", "1");
  await expect(canvas).toBeFocused();
}

/**
 * Clicks an empty place of canvas, as a reader does before a key that acts
 * on the board: the canvas takes the focus, without which it takes no key,
 * and nothing is selected any more. The place is the canvas's corner, which
 * no node of the walkthroughs, each added about the middle, covers.
 */
export async function clickBoard(canvas: Locator): Promise<void> {
  await canvas.click({ position: { x: 12, y: 12 } });
  await expect(canvas).toBeFocused();
  await expect(canvas).toHaveAttribute("data-selected", "0");
}

/** Types words at the end of the text of canvas's selected element, which Enter opens, and saves it. */
export async function write(
  page: Page,
  docs: Section,
  canvas: Locator,
  words: string,
): Promise<void> {
  // The whole canvas in view, as a reader has it who sees where they write,
  // and so the whole editor, whose button would else be cut off.
  await canvas.scrollIntoViewIfNeeded();
  await canvas.focus();
  await page.keyboard.press("Enter");
  const editor = page.getByRole("form", { name: /^The text of / });
  // It has the focus as it opens, so that the reader types at once.
  await expect(editor.getByRole("textbox")).toBeFocused();
  // By the end of the whole text, however many lines it takes: on macOS, End
  // scrolls, and leaves the caret where it is.
  await page.keyboard.press(
    process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End",
  );
  await page.keyboard.type(words);
  await pressButton(editor, docs.says("Save the text"));
  await expect(editor).toBeHidden();
}

/** Opens the Inspector, by its button above the board, unless it is open. */
export async function inspect(page: Page, docs: Section): Promise<void> {
  const toggle = page.getByRole("button", {
    name: docs.says("Inspector"),
    exact: true,
  });
  if ((await toggle.getAttribute("aria-pressed")) !== "true") {
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
  }
}

/** Gives the selected element of the board, a new one, its title, its kind, its speaker, if any, and its end of the flow, in the Inspector. */
export async function describe(
  page: Page,
  docs: Section,
  title: string,
  kind: string,
  { speaker, ends = false }: { speaker?: string; ends?: boolean } = {},
): Promise<void> {
  await inspect(page, docs);
  // The fields in one save: the form is shown anew once a save is answered,
  // without what was changed in it since.
  const panel = page.getByRole("region", { name: "Untitled", exact: true });
  await panel.getByLabel(docs.says("Title"), { exact: true }).fill(title);
  await panel
    .getByLabel(docs.says("Kind"), { exact: true })
    .selectOption({ label: kind });
  if (speaker !== undefined) {
    await panel
      .getByLabel(docs.says("Speaker"), { exact: true })
      .selectOption({ label: speaker });
  }
  if (ends) {
    await panel
      .getByLabel(docs.says("The flow ends here"), { exact: true })
      .check();
  }
  await pressButton(panel, docs.says("Save the node"));
  await expect(
    page.getByRole("region", { name: title, exact: true }),
  ).toBeVisible();
}

/** Connects the selected element of canvas to the node that Connect to lists as to, by the key C. */
export async function connect(
  page: Page,
  docs: Section,
  canvas: Locator,
  to: string,
): Promise<void> {
  const connections = Number(await canvas.getAttribute("data-connections"));
  await page.keyboard.press(docs.says("C"));
  const field = page.getByLabel(docs.says("Connect to"), { exact: true });
  await expect(field).toBeFocused();
  await field.selectOption({ label: to });
  await saved(page, () => pressButton(page, docs.says("Connect")));
  await expect(canvas).toHaveAttribute(
    "data-connections",
    String(connections + 1),
  );
}

/** What the player reads of a choice, when it is offered, and what it does. */
export interface Choice {
  label: string;
  condition?: string;
  script?: string;
}

/** Opens the connection of canvas from the element titled from to the node titled to in the Inspector, by the key Enter, as a click on its line selects it. */
export async function openConnection(
  page: Page,
  canvas: Locator,
  from: string,
  to: string,
): Promise<void> {
  // The canvas's tree lists the connections under the element that they
  // leave, once it is expanded.
  const node = nodeOf(page, from);
  if ((await node.getAttribute("aria-expanded")) !== "true") {
    await node.press("ArrowRight");
  }
  await node
    .getByRole("treeitem", {
      name: message("canvas.tree.connection", { target: to }),
      exact: true,
      includeHidden: true,
    })
    .press("Space");
  await canvas.focus();
  await page.keyboard.press("Enter");
  // The Inspector is open already, and shows what is selected, so that the
  // focus alone, which it takes as it opens, tells what the key did.
  await expect(
    connectionPanel(page).getByRole("heading", { level: 2 }),
  ).toBeFocused();
}

/** Returns the Inspector of a connection. */
function connectionPanel(page: Page): Locator {
  return page.getByRole("region", {
    name: en["inspector.connection"],
    exact: true,
  });
}

/** Makes the connection that the Inspector shows the player's choice. */
export async function choose(
  page: Page,
  docs: Section,
  { label, condition, script }: Choice,
): Promise<void> {
  const panel = connectionPanel(page);
  for (const [name, value] of [
    ["Label", label],
    ["Condition", condition],
    ["On traverse", script],
  ] as const) {
    if (value !== undefined) {
      await type(page, panel, docs.says(name), value);
    }
  }
  await saved(page, () => pressButton(panel, docs.says("Save the connection")));
}

/** Types value in the field of panel that name labels, which a text or a source has of its own. */
export async function type(
  page: Page,
  panel: Locator,
  name: string,
  value: string,
): Promise<void> {
  await panel.getByRole("textbox", { name, exact: true }).click();
  await page.keyboard.type(value);
}

/** Does save, and waits until the server has taken what it sends, rather than a change before it, whose answer may come only now. */
export async function saved(
  page: Page,
  save: () => Promise<void>,
): Promise<void> {
  const sent = page.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/commands"),
  );
  await save();
  const answer = await (await sent).response();
  expect(answer?.status()).toBe(200);
}

/** Publishes a release with note, on the page of the project's releases, once report has done what the dialog's report asks for, and returns the release of version, which the dialog must propose, as the page lists it, once it is ready. */
export async function publish(
  page: Page,
  docs: Section,
  version: string,
  note: string,
  report: (dialog: Locator) => Promise<void>,
): Promise<Locator> {
  await make(page, docs, "Publish", "Publish", async (dialog) => {
    await report(dialog);
    await expect(
      dialog.getByRole("textbox", { name: docs.says("Version"), exact: true }),
    ).toHaveValue(version);
    await dialog
      .getByRole("textbox", { name: docs.says("Changelog note"), exact: true })
      .fill(note);
  });
  const release = page.getByRole("listitem").filter({
    has: page.getByRole("heading", {
      level: 2,
      name: new RegExp(`^${version.replaceAll(".", "\\.")}`),
    }),
  });
  await expect(
    release.getByText(en["releases.status.ready"], { exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  return release;
}
