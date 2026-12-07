// Takes the screenshots of the tool that the public site's home page shows
// (web/site/src/screenshots.ts): the sample project, as a new account opens
// it, on a board's canvas, in the dependencies between its boards, and in
// play mode. It runs against the server of the end-to-end tests, which
// playwright.screenshots.config.ts starts, as pnpm screenshots does, and
// writes the images into web/site/src/assets/screenshots/, which the
// repository keeps: take them again when the tool's look changes, and move
// the markers of web/site/src/screenshots.ts to match (CONTRIBUTING.md).

import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { canvasOf, drawn } from "../e2e/boards.ts";
import { signedIn } from "../e2e/content.ts";
import { en, press } from "../e2e/fixtures.ts";

/** Where the site keeps the screenshots. */
const out = fileURLToPath(
  new URL("../../site/src/assets/screenshots/", import.meta.url),
);

/** The size of a screenshot, and of the window that it is taken of. */
const size = { width: 1280, height: 800 };

// Under reduced motion, a zoom that the toolbar asks for jumps rather than
// animates (web/app/src/canvas), so the next one starts from it.
test.use({
  viewport: size,
  deviceScaleFactor: 1,
  colorScheme: "light",
  reducedMotion: "reduce",
});

interface Item {
  id: string;
  name?: string;
}

/** Returns the items of the first page of a list of the API. */
async function list(page: Page, path: string): Promise<Item[]> {
  const res = await page.request.get(path);
  expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBe(true);
  const body = (await res.json()) as { items: Item[] };
  return body.items;
}

/**
 * Zooms the canvas with the toolbar until it shows at least min percent, at
 * which it draws the nodes with their text, and at most max.
 */
async function zoomBetween(
  page: Page,
  min: number,
  max: number,
): Promise<void> {
  const zoom = page.getByRole("button", { name: /^Zoom \d+%/ });
  for (let i = 0; i < 10; i++) {
    const at = Number.parseInt((await zoom.textContent()) ?? "", 10);
    if (at >= min && at <= max) {
      return;
    }
    const button = at < min ? en["canvas.zoom_in"] : en["canvas.zoom_out"];
    await press(page.getByRole("button", { name: button, exact: true }));
    await expect(zoom).not.toHaveText(`${at}%`);
  }
  throw new Error(`the canvas does not zoom to between ${min}% and ${max}%`);
}

/** Waits until the page has nothing more to load, and takes the screenshot name. */
async function shoot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle");
  // The canvas draws in animation frames.
  await page.waitForTimeout(1_000);
  await page.screenshot({ path: `${out}${name}.png`, animations: "disabled" });
}

test("the public site's screenshots", async ({ page }) => {
  test.setTimeout(180_000);
  await signedIn(page, "Mara Quill");
  await press(page.getByRole("button", { name: en["sample_project.open"] }));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "The Lighthouse Keeper",
  );
  const projectId = /\/projects\/(prj_[^/?#]+)/.exec(page.url())?.[1];
  if (projectId === undefined) {
    throw new Error(`no project in ${page.url()}`);
  }
  const project = `/app/projects/${projectId}`;
  const api = `/api/v1/projects/${projectId}`;
  const boards = await list(page, `${api}/boards`);
  const board = (name: string) => {
    const found = boards.find((b) => b.name === name);
    if (found === undefined) {
      throw new Error(`no board ${name} in ${JSON.stringify(boards)}`);
    }
    return found;
  };

  // The canvas: a conversation, with a node of it selected, at a zoom that
  // draws the nodes with their text.
  const intro = board("Harbour Intro");
  const nodes = await list(page, `${api}/boards/${intro.id}/nodes`);
  await page.goto(`${project}/boards/${intro.id}?node=${nodes[2].id}`);
  await drawn(canvasOf(page, intro.name as string));
  await zoomBetween(page, 50, 70);
  await shoot(page, "canvas");

  // The dependencies between the boards, through the variables that one
  // writes and another reads, with one board's selected.
  await page.goto(`${project}/dependencies`);
  await press(
    page.getByRole("button", { name: /^Elara — First Meeting Depends on/ }),
  );
  await expect(
    page.getByRole("complementary", { name: en["dependencies.inspector"] }),
  ).toBeVisible();
  // The graph and the selected board's dependencies, from the line that
  // counts them.
  await page
    .getByText(/^\d+ boards, \d+ dependencies/)
    .evaluate((el) =>
      window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24),
    );
  await shoot(page, "dependencies");

  // Play mode, a few lines into a conversation, with its choices.
  const meeting = board("Elara — First Meeting");
  await page.goto(`${project}/boards/${meeting.id}`);
  await drawn(canvasOf(page, meeting.name as string));
  await press(page.getByRole("button", { name: en["shell.commands"] }));
  await press(
    page
      .getByRole("dialog", { name: en["palette.title"] })
      .getByRole("option", { name: en["command.play.start"] }),
  );
  const play = page.getByRole("region", { name: en["play.title"] });
  const next = play.getByRole("button", { name: en["play.continue"] });
  await expect(next).toBeVisible();
  for (let i = 0; i < 3 && (await next.count()) > 0; i++) {
    await press(next);
    await page.waitForTimeout(300);
  }
  await zoomBetween(page, 40, 60);
  await shoot(page, "play");
});
