import type { Locator, Page } from "@playwright/test";
import { newId } from "@storycreep/shared/ids";
import {
  canvasOf,
  drawn,
  makeBoard,
  makeProject,
  pointOf,
  sentBatches,
  test,
} from "./boards.ts";
import { apply, signedIn } from "./content.ts";
import {
  en,
  expect,
  message,
  press,
  smallTargets,
  violations,
} from "./fixtures.ts";

// What the user typed in the canvas's inspector and has not saved (PRD
// FR-EDIT-02, plan note N141), on the desktop, whose inspector is docked
// beside the canvas, and on the tablet, whose is a sheet over it: it is kept
// as the user leaves it, on another board too, and shown again as they go
// back to it from the canvas's line.

const noteText = "Is the quay lit at night?";

/** Presses the point p of the board on canvas, as a click or a tap. */
async function tapAt(page: Page, canvas: Locator, p: { x: number; y: number }) {
  const at = await pointOf(canvas, p);
  if (test.info().project.use.hasTouch) {
    await page.touchscreen.tap(at.x, at.y);
  } else {
    await page.mouse.click(at.x, at.y);
  }
}

/** Returns the inspector of what name names, docked, or a sheet, once it shows. */
async function inspectorOf(page: Page, name: string): Promise<Locator> {
  const panel = page
    .getByRole("region", { name, exact: true })
    .or(page.getByRole("dialog", { name, exact: true }));
  await expect(panel).toBeVisible();
  return panel;
}

test("keeps a note's text that was not saved as the user leaves it, on another board too, until they go back to it and save it", async ({
  page,
}) => {
  const session = await signedIn(page, "Uma Undecided");
  const projectId = await makeProject(page.request, session, "Lighthouse");
  const board = await makeBoard(
    page.request,
    session,
    projectId,
    "Harbour",
    2,
    { cols: 2 },
  );
  const other = await makeBoard(
    page.request,
    session,
    projectId,
    "Lantern",
    1,
    { cols: 1 },
  );
  const note = newId("annotation");
  await apply(page.request, session, projectId, [
    {
      type: "annotation.create",
      payload: {
        id: note,
        board_id: board.boardId,
        kind: "note",
        position: { x: 0, y: 200 },
        size: { width: 240, height: 120 },
        text: {
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: noteText }] },
          ],
        },
      },
    },
  ]);
  await page.goto(`/app/projects/${projectId}/boards/${board.boardId}`);
  const canvas = canvasOf(page, board.name);
  await drawn(canvas);
  const sent = sentBatches(page);
  await tapAt(page, canvas, { x: 120, y: 260 });
  await expect(canvas).toHaveAttribute("data-annotation", note);
  await press(page.getByRole("button", { name: en["canvas.inspector"] }));
  let panel = await inspectorOf(page, noteText);
  const text = () =>
    panel.getByRole("textbox", { name: en["inspector.annotation.text"] });
  await text().click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Ask Elara.");
  const typed = `${noteText} Ask Elara.`;
  await expect(text()).toHaveText(typed);

  // The user leaves it, by the sheet's Close on the tablet, and by selecting
  // a node on the desktop.
  if (test.info().project.use.hasTouch) {
    await press(panel.getByRole("button", { name: en["panel.close"] }));
  } else {
    await tapAt(page, canvas, { x: 120, y: 64 });
    await inspectorOf(page, "Scene 1.1");
  }
  const line = page
    .getByRole("status")
    .filter({ hasText: message("canvas.unsaved.here", { name: noteText }) });
  await expect(line).toBeVisible();
  expect(await violations(page)).toEqual([]);
  if (test.info().project.use.hasTouch) {
    expect(await smallTargets(page)).toEqual([]);
  }

  // And goes to another board by the app's own links, whose canvas says it.
  await press(
    page.getByRole("link", { name: en["boards.title"], exact: true }),
  );
  await press(page.getByRole("link", { name: "Lantern", exact: true }));
  await drawn(canvasOf(page, other.name));
  const elsewhere = page.getByRole("status").filter({
    hasText: message("canvas.unsaved.elsewhere", {
      name: noteText,
      board: board.name,
    }),
  });
  await press(
    elsewhere.getByRole("button", { name: en["canvas.unsaved.back"] }),
  );
  await drawn(canvas);
  panel = await inspectorOf(page, noteText);
  await expect(text()).toHaveText(typed);
  expect(sent).toEqual([]);
  expect(await violations(page)).toEqual([]);
  await press(
    panel.getByRole("button", { name: en["inspector.annotation.save_note"] }),
  );
  await expect
    .poll(async () => {
      const res = await page.request.get(
        `/api/v1/projects/${projectId}/annotations/${note}`,
      );
      return JSON.stringify(((await res.json()) as { text: unknown }).text);
    })
    .toContain("Ask Elara.");
  await expect(page.getByText(/Unsaved changes/)).toHaveCount(0);
});
