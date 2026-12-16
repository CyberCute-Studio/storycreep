import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { Page } from "@playwright/test";
import { load, Runtime } from "@storycreep/shared/flow";
import { canvasOf, dragOn, drawn, settled, test } from "../e2e/boards.ts";
import { en, expect, message } from "../e2e/fixtures.ts";
import { readZip } from "../src/releases/zip.ts";
import { readGuide, type Section } from "./guide.ts";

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

/** The most that a command takes, as one that pulls the images, in ms: the test's own timeout cannot end one that hangs, since shell waits for it. */
const commandLimit = 10 * 60_000;

/**
 * Runs the shell command that the docs give, in dir, as a reader's shell
 * does, and returns what it prints. The Compose project is named after dir,
 * in place of the published file's name, storycreep, so that the instance,
 * which the walkthrough removes with its volumes, is never one that this
 * machine runs already.
 */
function shell(dir: string, command: string): string {
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) => !/^(STORYCREEP|POSTGRES|COMPOSE|PG)/i.test(name),
      ),
    ),
    COMPOSE_PROJECT_NAME: basename(dir).toLowerCase(),
  };
  const run = spawnSync("sh", ["-c", command], {
    cwd: dir,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: commandLimit,
  });
  if (run.status !== 0) {
    throw new Error(
      `${command}: ${run.error?.message ?? `status ${run.status}`}\n${run.stdout}\n${run.stderr}`,
    );
  }
  return run.stdout;
}

/** Presses the button named name of page. */
async function pressButton(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name, exact: true }).click();
}

/** Goes to the page of the project that section names, in the project's navigation. */
async function goTo(page: Page, section: Section, name: string): Promise<void> {
  await page
    .getByRole("link", { name: section.says(name), exact: true })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name, exact: true }),
  ).toBeVisible();
}

/** The reader's directory, a new one for each try. */
let dir = "";

test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "storycreep-walkthrough-"));
});

// In a hook, whose errors Playwright reports beside the walkthrough's, and
// which it runs once the walkthrough has taken too long, too.
test.afterEach(async () => {
  // Playwright runs it too where the browser did not start, and so no
  // directory was made.
  if (dir === "") {
    return;
  }
  try {
    await test.info().attach("the services' logs", {
      body: shell(dir, "docker compose logs --no-color"),
    });
  } finally {
    try {
      shell(dir, "docker compose down --volumes --remove-orphans");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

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

/** "Run Storycreep": the files, the password, the instance, and its setup. It returns when the instance was started. */
async function run(docs: Section, page: Page): Promise<number> {
  // 1 and 2. The files, in a directory of their own, and the password.
  for (const name of ["docker-compose.yml", ".env.example"]) {
    const file = docs.downloads(name);
    expect(basename(file)).toBe(name);
    copyFileSync(file, join(dir, name));
  }
  expect(docs.tells("copy `.env.example` to `.env`")).toBe(true);
  expect(docs.tells("Set `POSTGRES_PASSWORD` in `.env`")).toBe(true);
  const password = shell(dir, docs.runs("openssl rand -hex 32")).trim();
  const settings = readFileSync(join(dir, ".env.example"), "utf8");
  expect(settings).toMatch(/^POSTGRES_PASSWORD=$/m);
  // The one thing that the docs do not say: the image of the commit tested,
  // in place of the published one, which another commit's build may be.
  const image = process.env.STORYCREEP_WALKTHROUGH_IMAGE;
  writeFileSync(
    join(dir, ".env"),
    settings.replace(
      /^POSTGRES_PASSWORD=$/m,
      () => `POSTGRES_PASSWORD=${password}`,
    ) + (image ? `\nSTORYCREEP_IMAGE=${image}\n` : ""),
  );

  // 3 and 4. The instance, and its setup code.
  const started = Date.now();
  shell(dir, docs.runs("docker compose up -d"));
  const ps = docs.runs("docker compose ps");
  await expect
    .poll(() => shell(dir, ps).match(/\(healthy\)/g)?.length, {
      timeout: 5 * 60_000,
      intervals: [2_000],
    })
    .toBe(2);
  const logged = shell(
    dir,
    docs.runs("docker compose logs app | grep setup_code"),
  );
  const code = /"setup_code":"([^"]+)"/.exec(logged)?.[1] ?? "";
  expect(code).not.toBe("");

  // 5. First-run setup, in the browser.
  await page.goto(docs.opens());
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    docs.says("Set up Storycreep"),
  );
  expect(
    docs.tells(
      "your name, email address, and a password of at least 12 characters, twice",
    ),
  ).toBe(true);
  const secret = "a passphrase of a new reader";
  for (const [label, value] of [
    [docs.says("Setup code"), code],
    [en["auth.display_name"], "Nora Reader"],
    [en["auth.email"], "nora@example.com"],
    [en["auth.new_password"], secret],
    [en["auth.confirm_password"], secret],
    [docs.says("Workspace name"), "Nora's studio"],
  ]) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await pressButton(page, docs.says("Complete setup"));
  await expect(
    page.getByRole("banner").getByRole("link", { name: "Nora Reader" }),
  ).toBeVisible();
  expect(docs.left()).toEqual([]);
  return started;
}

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
  await page.getByRole("link", { name: "Harbour Intro", exact: true }).click();
  await drawn(canvasOf(page, "Harbour Intro"));
  expect(docs.left()).toEqual([]);
}

/** "Try it in play mode": the sample, from its first line, by the key and by the menu. */
async function play(docs: Section, page: Page): Promise<void> {
  const canvas = canvasOf(page, "Harbour Intro");
  await settled(canvas);
  await canvas.focus();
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
  await pressButton(page, docs.says("New variable"));
  const variable = page.getByRole("dialog");
  await variable
    .getByLabel(docs.says("Key"), { exact: true })
    .fill("ferry_paid");
  await variable
    .getByLabel(docs.says("Type"), { exact: true })
    .selectOption("bool");
  await expect(
    variable.getByLabel(docs.says("Default"), { exact: true }),
  ).toBeVisible();
  await variable
    .getByRole("button", {
      name: docs.says("Create the variable"),
      exact: true,
    })
    .click();
  await expect(variable).toBeHidden();

  // The board.
  await page
    .getByRole("link", { name: docs.says("Boards"), exact: true })
    .click();
  await pressButton(page, docs.says("New board"));
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel(en["boards.board_name"], { exact: true })
    .fill("The Ferry");
  await dialog
    .getByRole("button", { name: docs.says("Create the board"), exact: true })
    .click();
  await expect(dialog).toBeHidden();
  await page.getByRole("link", { name: "The Ferry", exact: true }).click();
  const canvas = canvasOf(page, "The Ferry");
  await drawn(canvas);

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
  await canvas.focus();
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
  const text = async (words: string) => {
    await canvas.focus();
    await page.keyboard.press("Enter");
    const editor = page.getByRole("form", { name: /^The text of / });
    await editor.getByRole("textbox").click();
    await page.keyboard.type(words);
    await editor
      .getByRole("button", { name: docs.says("Save the text"), exact: true })
      .click();
    await expect(editor).toBeHidden();
  };
  const toggle = page.getByRole("button", {
    name: docs.says("Inspector"),
    exact: true,
  });
  // The fields in one save: the form is shown anew once a save is answered,
  // without what was changed in it since.
  const title = async (
    name: string,
    kind: string,
    { speaker, ends = false }: { speaker?: string; ends?: boolean } = {},
  ) => {
    if ((await toggle.getAttribute("aria-pressed")) !== "true") {
      await canvas.focus();
      await page.keyboard.press(docs.says("I"));
    }
    const panel = page.getByRole("region", { name: "Untitled", exact: true });
    await panel.getByLabel(docs.says("Title"), { exact: true }).fill(name);
    await panel
      .getByLabel(docs.says("Kind"), { exact: true })
      .selectOption({ label: docs.says(kind) });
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
    await panel
      .getByRole("button", { name: docs.says("Save the node"), exact: true })
      .click();
    await expect(page.getByRole("region", { name, exact: true })).toBeVisible();
  };
  await text("Ten coins to cross, or stay ashore.");
  await title("Ferryman", "Dialogue", { speaker: "Mira" });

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
  await text("The boat noses out into the fog.");
  await title("Crossing", "Narration", { ends: true });

  // The first again, as a click on its card selects it, and by C a second
  // way on, to an element that E added.
  await canvas.focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("E");
  await expect(canvas).toHaveAttribute("data-nodes", "3");
  await text("You watch the lamps go by.");
  await title("Ashore", "Narration", { ends: true });
  await page
    .getByRole("treeitem", { name: /^Ferryman,/, includeHidden: true })
    .press("Space");
  await canvas.focus();
  await page.keyboard.press(docs.says("C"));
  const to = page.getByLabel(docs.says("Connect to"), { exact: true });
  await expect(to).toBeFocused();
  await to.selectOption({ label: "Ashore (Narration)" });
  await pressButton(page, docs.says("Connect"));
  await expect(canvas).toHaveAttribute("data-connections", "2");

  // The choices, each opened from its connection: their labels, and what the
  // first costs.
  expect(
    docs.tells("Select one and press Enter to open it in the Inspector"),
  ).toBe(true);
  // The canvas's tree lists them under the element that they leave.
  await page
    .getByRole("treeitem", { name: /^Ferryman,/, includeHidden: true })
    .press("ArrowRight");
  const choice = async (
    target: string,
    label: string,
    condition?: string,
    script?: string,
  ) => {
    await page
      .getByRole("treeitem", {
        name: message("canvas.tree.connection", { target }),
        exact: true,
        includeHidden: true,
      })
      .press("Space");
    await canvas.focus();
    await page.keyboard.press("Enter");
    const panel = page.getByRole("region", {
      name: en["inspector.connection"],
      exact: true,
    });
    // The Inspector is open already, and shows what is selected, so that the
    // focus alone, which it takes as it opens, tells what the key did.
    await expect(panel.getByRole("heading", { level: 2 })).toBeFocused();
    const type = async (name: string, value: string) => {
      const field = panel.getByRole("textbox", {
        name: docs.says(name),
        exact: true,
      });
      await field.click();
      await page.keyboard.type(value);
    };
    await type("Label", label);
    if (condition !== undefined && script !== undefined) {
      await type("Condition", condition);
      await type("On traverse", script);
    }
    const saved = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/commands"),
    );
    await panel
      .getByRole("button", {
        name: docs.says("Save the connection"),
        exact: true,
      })
      .click();
    expect((await saved).status()).toBe(200);
  };
  for (const source of ["coins >= 10", "coins -= 10"]) {
    expect(docs.runs(source)).toBe(source);
  }
  await choice(
    "Crossing",
    "Pay the ferryman",
    "coins >= 10 and not ferry_paid",
    "coins -= 10\nferry_paid = true",
  );
  await choice("Ashore", "Stay ashore");

  // The shortcuts, the commands, and the screenplay.
  await canvas.focus();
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
  const first = page.getByRole("treeitem", {
    name: /^Ferryman,/,
    includeHidden: true,
  });
  await first.press("Space");
  await canvas.focus();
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
  await canvas.focus();
  if ((await toggle.getAttribute("aria-pressed")) !== "true") {
    await page.keyboard.press("i");
  }
  await expect(
    page
      .getByRole("region", { name: docs.says("Entry"), exact: true })
      .getByRole("status"),
  ).toHaveText(en["inspector.entry_board"]);

  // Played from there, with nothing selected: its first choice the player's
  // few coins do not pay, until the panel's Values give them more.
  await canvas.focus();
  await page.keyboard.press("Escape");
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
  await pressButton(page, docs.says("Publish"));
  const dialog = page.getByRole("dialog");
  // Where errors block publishing, which none does here.
  docs.says("Open the project's validation");
  expect(en["releases.publish.open_validation"]).toBe(
    "Open the project's validation",
  );
  await expect(dialog.getByText("0 errors, 1 warning")).toBeVisible();
  await dialog.getByRole("checkbox").check();
  expect(docs.tells("Keep the **Version** that it proposes, `0.1.0`")).toBe(
    true,
  );
  await expect(
    dialog.getByRole("textbox", { name: docs.says("Version"), exact: true }),
  ).toHaveValue("0.1.0");
  await dialog
    .getByRole("textbox", { name: docs.says("Changelog note"), exact: true })
    .fill("The first release");
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(dialog).toBeHidden();
  // Building is what it says for as long as that takes, which may be less
  // than the page takes to show it.
  expect(docs.says("Building")).toBe(en["releases.status.building"]);
  const release = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { level: 2, name: /^0\.1\.0/ }),
  });
  await expect(
    release.getByText(docs.says("Ready"), { exact: true }),
  ).toBeVisible({ timeout: 60_000 });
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
