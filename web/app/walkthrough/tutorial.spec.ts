import type { Page } from "@playwright/test";
import { canvasOf, test } from "../e2e/boards.ts";
import { en, expect } from "../e2e/fixtures.ts";
import { type Game, godot, newProject, type Step } from "../e2e/godot.ts";
import * as app from "./app.ts";
import { goTo, pressButton } from "./app.ts";
import { readGuide, type Section } from "./guide.ts";
import { cleanHost, run } from "./host.ts";

// The walkthrough of the docs' tutorial, Make your first game (PRD §12.2,
// plan item 138): from an empty directory, where Storycreep runs as Getting
// started says, to a scene of a new Godot project that plays a story, and
// follows a change of it, by what the page says alone (guide.ts). The story
// is the one that the page's tables have, the scene that of its table, and
// the script the one that it gives, and each control that the walkthrough
// presses is one that the page names, in the app, in the addon's dock, and
// in Godot's own editor, headless, whose developer takes the steps
// (e2e/godot.ts). What a headless editor cannot do, the walkthrough passes
// over: the Project Manager, which makes the project, and the download of
// the addon, in whose place it has the repository's, as the zip of a release
// holds it.

/** What the reader's game and its project are named. */
const project = "The Night Ferry";
const board = "The Landing";

// CI sets it, and fails without it, before the browser's part of the page
// rather than after it. Elsewhere, the walkthrough is skipped before its hooks
// run, which need Docker.
test.skip(
  godot === undefined && process.env.CI === undefined,
  "STORYCREEP_E2E_GODOT names no Godot editor",
);

cleanHost();

test("a clean host reaches a running Godot scene, and follows a change of its story, by following Make your first game alone", async ({
  page,
  context,
}) => {
  expect(godot, "STORYCREEP_E2E_GODOT names CI's Godot editor").toBeDefined();
  // The first start of the instance, which may pull its images, and the runs
  // of Godot, each of 3 minutes at the most (e2e/godot.ts).
  test.setTimeout(35 * 60_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const guide = readGuide("first-game");
  // "What you need" is Storycreep, run as Getting started says, and Godot.
  const needs = guide("What you need");
  expect(needs.tells("(/docs/getting-started#run-storycreep)")).toBe(true);
  expect(needs.left()).toEqual([]);
  await run(readGuide("getting-started")("Run Storycreep"), page);

  await makeProject(guide("Make the project"), page);
  await writeScene(guide("Write the scene"), page);
  await play(guide("Play it"), page);
  await publish(guide("Publish it"), page);

  const game = await newProject("Night ferry");
  try {
    await buildScene(guide, page, game);
    await runGame(guide("Run the game"), game);
    await changeStory(guide("Change the story"), page, game);
  } finally {
    await game.remove();
  }
});

/** "Make the project": the project, Mira, who speaks, and the player's coins. */
async function makeProject(docs: Section, page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    docs.says("Projects"),
  );
  const make = (
    opens: string,
    sends: string,
    fields: [name: string, value: string][],
  ) =>
    app.make(page, docs, opens, sends, async (dialog) => {
      for (const [name, value] of fields) {
        const field = dialog.getByLabel(docs.says(name), { exact: true });
        if ((await field.evaluate((e) => e.tagName)) === "SELECT") {
          await field.selectOption({ label: docs.gives(value) });
        } else {
          await field.fill(docs.gives(value));
        }
      }
    });
  await make("New project", "Create the project", [["Name", project]]);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(project);
  await goTo(page, docs, "Component types");
  await make("New type", "Create the type", [["Name", "Character"]]);
  await goTo(page, docs, "Components");
  await make("New component", "Create the component", [
    ["Name", "Mira"],
    ["Type", "Character"],
  ]);
  await goTo(page, docs, "Variables");
  await make("New variable", "Create the variable", [
    ["Key", "coins"],
    ["Type", "whole number (int)"],
    ["Default", "3"],
  ]);
  expect(docs.left()).toEqual([]);
}

/** "Write the scene": the lines and the choices of its tables, and where the story starts. */
async function writeScene(docs: Section, page: Page): Promise<void> {
  await goTo(page, docs, "Boards");
  const canvas = await app.newBoard(page, docs, docs.gives(board));
  const lines = docs.table("Title");
  expect(lines).toHaveLength(4);
  expect(docs.tells("Click an empty place of the board")).toBe(true);
  for (const [i, line] of lines.entries()) {
    await app.clickBoard(canvas);
    await page.keyboard.press(docs.says("E"));
    await expect(canvas).toHaveAttribute("data-nodes", String(i + 1));
    await app.write(page, docs, canvas, line.Text);
    // The first opens the Inspector, which stays open for the others.
    await app.describe(page, docs, line.Title, line.Kind, {
      speaker: line.Kind === "Dialogue" ? "Mira" : undefined,
      ends: ["The crossing", "Home"].includes(line.Title),
    });
  }
  expect(docs.tells("*The crossing* and *Home* end the story")).toBe(true);

  // Each beside the others, and all of them in view, so that a click on any
  // card, and on none that covers it, selects it.
  await pressButton(page, docs.says("Tidy"));
  await page
    .getByRole("menuitem", { name: docs.says("Tidy the board"), exact: true })
    .click();
  await expect(page.getByText(/^Tidied \d+ nodes\./)).toBeVisible();
  await pressButton(page, docs.says("Fit to content"));

  // The script of the purse.
  await app.clickCard(page, canvas, "Under the pier");
  const scripts = page.getByRole("region", {
    name: docs.says("Scripts"),
    exact: true,
  });
  await app.type(
    page,
    scripts,
    docs.says("On enter"),
    docs.gives("coins += 8"),
  );
  await app.saved(page, () =>
    pressButton(scripts, docs.says("Save the scripts")),
  );

  // The choices, row by row, each connected, and then opened from the list of
  // the Inspector, which still shows the line that it is from, and filled in.
  const kinds = new Map(lines.map((line) => [line.Title, line.Kind]));
  for (const row of docs.table("From")) {
    await app.clickCard(page, canvas, row.From);
    await app.connect(page, docs, canvas, `${row.To} (${kinds.get(row.To)})`);
    expect(docs.says("Connections")).toBe(en["inspector.choices"]);
    const added = page
      .getByRole("region", { name: row.From, exact: true })
      .getByRole("list", { name: en["inspector.element_choices"], exact: true })
      .getByRole("listitem")
      .last();
    await expect(added).toContainText(
      `${en["inspector.choice_unlabelled"]} → ${row.To}`,
    );
    await added.getByText(docs.says("Edit"), { exact: true }).click();
    await app.choose(page, docs, {
      label: row.Label,
      condition: row.Condition || undefined,
      script: row["On traverse"] || undefined,
    });
  }

  // The entry of the board, and of the project.
  await app.clickCard(page, canvas, "Mira waits");
  const entry = page.getByRole("region", {
    name: docs.says("Entry"),
    exact: true,
  });
  await pressButton(entry, docs.says("Make it the board's entry"));
  await pressButton(entry, docs.says("Make it the project's entry"));
  await expect(entry.getByRole("status")).toHaveText(
    en["inspector.entry_both"],
  );
  expect(docs.left()).toEqual([]);
}

/** "Play it": the choice that is gated, and what opens it. */
async function play(docs: Section, page: Page): Promise<void> {
  expect(
    docs.tells(
      "Click an empty place of the board, so that nothing is selected",
    ),
  ).toBe(true);
  await app.clickBoard(canvasOf(page, board));
  await page.keyboard.press(docs.says("P"));
  const panel = page.getByRole("region", {
    name: docs.says("Play"),
    exact: true,
  });
  const choice = (name: string) => {
    expect(docs.tells(`*${name}*`)).toBe(true);
    return panel.getByRole("button", { name, exact: true });
  };
  const coins = panel
    .getByRole("region", { name: docs.says("Values"), exact: true })
    .getByRole("textbox", { name: "coins", exact: true });
  await expect(choice("Look under the pier")).toBeVisible();
  await expect(choice("Walk home")).toBeVisible();
  await expect(choice("Pay Mira")).toHaveCount(0);
  await expect(coins).toHaveValue("3");
  await choice("Look under the pier").click();
  await choice("Go back to Mira").click();
  await expect(coins).toHaveValue("11");
  await choice("Pay Mira").click();
  await expect(panel.getByText(/boat noses out/)).toBeVisible();
  await pressButton(panel, docs.says("Stop"));
  await expect(panel).toBeHidden();
  expect(docs.left()).toEqual([]);
}

/** "Publish it": the first release. */
async function publish(docs: Section, page: Page): Promise<void> {
  await goTo(page, docs, "Releases");
  // Where the draft has errors, which it does not here.
  expect(docs.says("Open the project's validation")).toBe(
    en["releases.publish.open_validation"],
  );
  expect(docs.says("Ready")).toBe(en["releases.status.ready"]);
  expect(docs.tells("finds no errors and no warnings")).toBe(true);
  await app.publish(
    page,
    docs,
    docs.gives("0.1.0"),
    docs.gives("The first scene"),
    (dialog) => expect(dialog.getByText("0 errors, 0 warnings")).toBeVisible(),
  );
  expect(docs.left()).toEqual([]);
}

/** Makes the token that reads the release, as "Pull the release" says, and returns what its button copies. */
async function makeToken(docs: Section, page: Page): Promise<string> {
  expect(docs.tells("choose your name, at the top of the page")).toBe(true);
  await page
    .getByRole("banner")
    .getByRole("link", { name: "Nora Reader" })
    .click();
  await expect(
    page.getByRole("navigation", { name: docs.says("Account"), exact: true }),
  ).toBeVisible();
  await goTo(page, docs, "API tokens");
  // For a member of more than one, which the reader here is not.
  expect(docs.says("Workspace")).toBe(en["tokens.workspace"]);
  await pressButton(page, docs.says("Make a token"));
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel(docs.says("Name"), { exact: true })
    .fill(docs.gives("Godot"));
  for (const box of await dialog.getByRole("checkbox").all()) {
    await expect(box).toBeChecked({
      checked: (await box.getAttribute("name")) === docs.gives("snapshot:read"),
    });
  }
  await pressButton(dialog, docs.says("Make the token"));
  await pressButton(dialog, docs.says("Copy"));
  await expect(dialog.getByText(en["tokens.copied"])).toBeVisible();
  const token = await page.evaluate(() => navigator.clipboard.readText());
  expect(token.startsWith(docs.gives("scp_"))).toBe(true);
  await pressButton(dialog, docs.says("Done"));
  return token;
}

/** Goes to the project from whatever page of the app the reader is on. */
async function openProject(docs: Section, page: Page): Promise<void> {
  expect(docs.tells(`open *${project}*`)).toBe(true);
  await page
    .getByRole("banner")
    .getByRole("link", { name: docs.says("Storycreep"), exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    en["projects.title"],
  );
  await page.getByRole("link", { name: project, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(project);
}

/** "Start a Godot project", "Pull the release", and "Build the scene", in one session of the editor, as the reader has it open throughout. */
async function buildScene(
  guide: (title: string) => Section,
  page: Page,
  game: Game,
): Promise<void> {
  const steps: Step[] = [];
  /** Adds step, and returns its place among what the editor showed. */
  const at = (...step: Step) => steps.push(step) - 1;

  const start = guide("Start a Godot project");
  at(
    "enable",
    start.says("Project → Project Settings → Plugins"),
    start.says("Enabled"),
    start.says("Storycreep"),
  );
  expect(start.left()).toEqual([]);

  const pull = guide("Pull the release");
  pull.says("Projects");
  await openProject(pull, page);
  const address = page.url();
  expect(address).toMatch(/^http:\/\/localhost:7777\/app\/projects\/prj_/);
  expect(pull.gives("http://localhost:7777/app/projects/prj_…")).toBeTruthy();
  at("open");
  at("tab", pull.says("Connection"));
  at("fill", pull.says("Instance URL"), address);
  at("press", pull.says("Save to connection.json"));
  expect(
    pull.tells("in the field below **Save to connection.json**, before you"),
  ).toBe(true);
  at("fill", "Paste an API token", await makeToken(pull, page));
  at("press", pull.says("Save for this project"));
  const tested = at("press", pull.says("Test connection"));
  at("tab", pull.says("Releases"));
  at("press", pull.says("Refresh"));
  at("select", pull.gives("0.1.0"));
  const reviewed = at("press", pull.says("Review changes"));
  pull.says("Changes");
  at("press", pull.says("Apply…"));
  const applied = at("press", pull.says("Apply release 0.1.0"));
  expect(pull.left()).toEqual([]);

  const build = guide("Build the scene");
  build.says("Scene");
  at("root", build.says("User Interface"), build.gives("Main"));
  const nodes = build.table("Name");
  expect(nodes).toHaveLength(5);
  for (const node of nodes) {
    at("add", node.Type, build.says("Create"), node.Name, node.Inside);
  }
  at("preset", build.gives("Lines"), build.says("Full Rect"));
  at("tick", build.gives("Text"), build.says("BBCode Enabled"));
  at("tick", build.gives("Text"), build.says("Fit Content"));
  at(
    "script",
    build.gives("Main"),
    build.gives("res://main.gd"),
    "Create",
    build.source("gdscript"),
  );
  at("save", `res://${build.gives("main.tscn")}`);
  expect(build.left()).toEqual([]);
  at("main", guide("Run the game").says("Select Current"));

  const shown = await game.develop(steps);
  expect(shown[tested]).toContainEqual(
    expect.stringMatching(
      new RegExp(`^Connected to the project ${project} in the workspace `),
    ),
  );
  expect(shown[reviewed]).toContainEqual(expect.stringContaining(board));
  expect(shown[applied]).toContainEqual(
    expect.stringMatching(/^Release 0\.1\.0 was applied to /),
  );
}

/** "Run the game": the story as play mode played it, to its end, and again. */
async function runGame(docs: Section, game: Game): Promise<void> {
  const [first, purse, back, paid, again, , rich] = await game.play([
    ["look"],
    ["press", "Look under the pier"],
    ["press", "Go back to Mira"],
    ["press", "Pay Mira"],
    ["press", docs.says("Play again")],
    // With the 3 coins that the page says, rather than the one that is left,
    // the purse makes them enough again; and by two clicks in one frame, the
    // second of which must not press a choice that the story no longer
    // offers, which halts it in the debug build that the reader runs.
    ["double", "Look under the pier"],
    ["press", "Go back to Mira"],
  ]);
  const start = [
    "Mira",
    "Ten coins for the crossing, and not one less.",
    "Look under the pier",
    "Walk home",
  ];
  expect(first).toEqual(start);
  expect(purse).toEqual([
    "A purse lies in the mud, with eight coins in it.",
    "Go back to Mira",
  ]);
  expect(back).toEqual([...start.slice(0, 2), "Pay Mira", "Walk home"]);
  expect(paid).toEqual(["The boat noses out into the fog.", "Play again"]);
  expect(again).toEqual(start);
  expect(rich).toEqual(back);
  docs.says("Select Current");
  expect(docs.left()).toEqual([]);
}

/** "Change the story": a second release, reviewed and applied, which the game plays without a change of its own. */
async function changeStory(
  docs: Section,
  page: Page,
  game: Game,
): Promise<void> {
  await openProject(docs, page);
  await goTo(page, docs, "Boards");
  const canvas = await app.openBoard(page, board);
  await app.clickCard(page, canvas, "Home");
  const added = docs.gives("Behind you, a bell rings once.");
  await app.write(page, docs, canvas, ` ${added}`);
  await goTo(page, docs, "Releases");
  await app.publish(page, docs, "0.1.1", "The bell", (dialog) =>
    expect(dialog.getByText("0 errors, 0 warnings")).toBeVisible(),
  );

  docs.says("Changes");
  const shown = await game.develop([
    ["open"],
    ["tab", docs.says("Releases")],
    ["press", docs.says("Refresh")],
    ["select", "0.1.1"],
    ["press", docs.says("Review changes")],
    ["expand"],
    ["select", "Home"],
    ["press", docs.says("Apply…")],
    ["press", "Apply release 0.1.1"],
  ]);
  expect(docs.tells(`one change, on *${board}*`)).toBe(true);
  expect(shown[4]).toContain(`${board} |  | 1 change`);
  expect(shown[5]).toContain("Home | Modified | Node");
  expect(shown[6]).toContainEqual(expect.stringContaining(added));
  expect(shown[8]).toContainEqual(
    expect.stringMatching(/^Release 0\.1\.1 was applied to /),
  );
  const [, home] = await game.play([["look"], ["press", "Walk home"]]);
  expect(home).toEqual([
    `You walk home along the dark shore. ${added}`,
    "Play again",
  ]);
  expect(docs.says("Roll back to…")).toBeTruthy();
  expect(docs.left()).toEqual([]);
}
