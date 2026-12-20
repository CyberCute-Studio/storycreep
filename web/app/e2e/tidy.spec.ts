import type { Page } from "@playwright/test";
import { newId } from "@storycreep/shared/ids";
import {
  canvasOf,
  dragOn,
  drawn,
  makeBoard,
  makeProject,
  pointOf,
  sentBatches,
  test,
} from "./boards.ts";
import { apply, signedIn } from "./content.ts";
import { en, expect, press, smallTargets, violations } from "./fixtures.ts";

// Tidying a board's canvas (PRD FR-EDIT-13, plan note N144), on the desktop
// with a mouse and on the tablet with fingers alone: the whole board, a group
// frame with what it holds among it, or the nodes selected, laid out in
// columns as the connections lead, by one command, which one undo takes back.

interface Place {
  x: number;
  y: number;
}

/** Returns the places of the nodes, and of the annotations, of the board, by their IDs, as the server has them. */
async function placesOf(
  page: Page,
  projectId: string,
  boardId: string,
): Promise<Record<string, Place>> {
  const lists = await Promise.all(
    ["nodes", "annotations"].map(async (what) => {
      const res = await page.request.get(
        `/api/v1/projects/${projectId}/boards/${boardId}/${what}`,
      );
      expect(res.status()).toBe(200);
      return (
        (await res.json()) as { items: { id: string; position: Place }[] }
      ).items;
    }),
  );
  return Object.fromEntries(
    lists.flat().map(({ id, position }) => [id, position]),
  );
}

/** Picks the item of name of the canvas's Tidy menu. */
async function tidy(page: Page, name: string): Promise<void> {
  await press(
    page.getByRole("button", { name: en["canvas.tidy"], exact: true }),
  );
  await press(page.getByRole("menuitem", { name, exact: true }));
}

test.describe("tidying a board", () => {
  // Verifies: FR-EDIT-13/AC2, NFR-TOUCH-05, NFR-A11Y-08, NFR-TOUCH-01
  test("lays out the whole board, and the nodes selected, each by one command, which one undo takes back whole", async ({
    page,
  }) => {
    const session = await signedIn(page, "Tia Tidy");
    const projectId = await makeProject(page.request, session, "Lighthouse");
    // Two rows of three, each connected to the next of its row, and the
    // first to the one below it.
    const { boardId, nodeIds, name } = await makeBoard(
      page.request,
      session,
      projectId,
      "Harbour",
      6,
      { cols: 3 },
    );
    // A frame around the last of the second row, with a note in it.
    const [frame, note] = [newId("annotation"), newId("annotation")];
    await apply(page.request, session, projectId, [
      {
        type: "annotation.create",
        payload: {
          id: frame,
          board_id: boardId,
          kind: "frame",
          position: { x: 616, y: 144 },
          size: { width: 288, height: 320 },
        },
      },
      {
        type: "annotation.create",
        payload: {
          id: note,
          board_id: boardId,
          kind: "note",
          position: { x: 640, y: 352 },
          size: { width: 192, height: 80 },
        },
      },
    ]);
    await page.goto(`/app/projects/${projectId}/boards/${boardId}`);
    const canvas = canvasOf(page, name);
    await drawn(canvas);
    await expect(canvas).toHaveAttribute("data-annotations", "2");
    const sent = sentBatches(page);
    const places = () => placesOf(page, projectId, boardId);
    const before = await places();

    await press(
      page.getByRole("button", { name: en["canvas.tidy"], exact: true }),
    );
    await expect(
      page.getByRole("menuitem", {
        name: en["canvas.tidy_selection"],
        exact: true,
      }),
    ).toBeDisabled();
    expect(await violations(page)).toEqual([]);
    if (test.info().project.use.hasTouch) {
      expect(await smallTargets(page)).toEqual([]);
    }
    await press(
      page.getByRole("menuitem", {
        name: en["canvas.tidy_board"],
        exact: true,
      }),
    );
    await expect.poll(places).not.toEqual(before);
    expect(sent.map((batch) => batch.map((c) => c.type))).toEqual([
      ["annotation.move"],
    ]);
    // Each node in the column after those that lead to it: the first, then
    // the one beside it and the one below it, and so on, the frame in the
    // last, with its node and its note where they were in it.
    const after = await places();
    const columns = nodeIds.map((id) => after[id].x);
    expect(columns).toEqual([0, 360, 720, 360, 720, 1080 + 24]);
    expect(after[nodeIds[1]].y).toBeLessThan(after[nodeIds[3]].y);
    for (const id of [nodeIds[5], note]) {
      expect(after[id].x - after[frame].x).toBe(before[id].x - before[frame].x);
      expect(after[id].y - after[frame].y).toBe(before[id].y - before[frame].y);
    }

    // The undo that the canvas offers takes all of them back.
    const bar = page.getByRole("status").filter({ hasText: /^Tidied 6 nodes/ });
    await press(bar.getByRole("button", { name: en["canvas.undo_move"] }));
    await expect.poll(places).toEqual(before);

    // The first two of the second row, selected by the select mode's rubber
    // band: the second goes beside the first, after the space of a column.
    await press(
      page.getByRole("button", { name: en["canvas.mode_select"], exact: true }),
    );
    await dragOn(
      page,
      await pointOf(canvas, { x: -40, y: 180 }),
      await pointOf(canvas, { x: 440, y: 264 }),
    );
    await expect(canvas).toHaveAttribute("data-selected", "2");
    await tidy(page, en["canvas.tidy_selection"]);
    await expect
      .poll(places)
      .toEqual({ ...before, [nodeIds[4]]: { x: 360, y: 200 } });
    expect(sent.at(-1)?.map((c) => c.type)).toEqual(["node.move"]);
    // And by its key, once it is as it was again, with the undo's.
    await canvas.focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(places).toEqual(before);
    await page.keyboard.press("t");
    await expect
      .poll(async () => (await places())[nodeIds[4]])
      .toEqual({ x: 360, y: 200 });
  });
});
