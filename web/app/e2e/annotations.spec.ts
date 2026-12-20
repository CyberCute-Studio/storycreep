import type { Locator, Page } from "@playwright/test";
import { newId } from "@storycreep/shared/ids";
import {
  canvasOf,
  dragOn,
  drawn,
  makeBoard,
  makeProject,
  pointOf,
  sentBatches,
  settled,
  type TestBoard,
  test,
  viewOf,
} from "./boards.ts";
import { apply, signedIn } from "./content.ts";
import {
  type ApiSession,
  en,
  expect,
  message,
  press,
  smallTargets,
  violations,
} from "./fixtures.ts";

// The group frames and the notes of a board's canvas (PRD FR-EDIT-12, plan
// note N140), on the desktop with a mouse and on the tablet with fingers
// alone: a frame goes around the nodes selected; a drag of it by its label
// moves what is inside it, as one command, whose undo the canvas offers,
// while a drag inside it pans the board; and the inspector labels a frame and
// writes a note, which the canvas's tree reads out.

/** A board of six elements in two rows of three, of a project of its own, which the page opens. */
async function openBoard(
  page: Page,
): Promise<TestBoard & { projectId: string; session: ApiSession }> {
  const session = await signedIn(page, "Fay Framer");
  const projectId = await makeProject(page.request, session, "Lighthouse");
  const board = await makeBoard(
    page.request,
    session,
    projectId,
    "Harbour",
    6,
    { cols: 3 },
  );
  await page.goto(`/app/projects/${projectId}/boards/${board.boardId}`);
  await drawn(canvasOf(page, board.name));
  return { ...board, projectId, session };
}

/** What the server has of an annotation, of what these tests read. */
interface Annotation {
  id: string;
  kind: string;
  text: unknown;
  position: { x: number; y: number };
  size: { width: number; height: number };
}

/** Returns the annotations of the board, as the server has them. */
async function annotationsOf(
  page: Page,
  projectId: string,
  boardId: string,
): Promise<Annotation[]> {
  const res = await page.request.get(
    `/api/v1/projects/${projectId}/boards/${boardId}/annotations`,
  );
  expect(res.status()).toBe(200);
  return ((await res.json()) as { items: Annotation[] }).items;
}

/** Returns the positions of the nodes of ids, as the server has them. */
async function positionsOf(
  page: Page,
  projectId: string,
  ids: readonly string[],
): Promise<{ x: number; y: number }[]> {
  return Promise.all(
    ids.map(async (id) => {
      const res = await page.request.get(
        `/api/v1/projects/${projectId}/nodes/${id}`,
      );
      expect(res.status()).toBe(200);
      return ((await res.json()) as { position: { x: number; y: number } })
        .position;
    }),
  );
}

/** Opens the canvas's inspector, where it is not open, and returns its panel of the annotation named name. */
async function inspect(page: Page, name: string): Promise<Locator> {
  const toggle = page.getByRole("button", {
    name: en["canvas.inspector"],
    exact: true,
    includeHidden: true,
  });
  if ((await toggle.getAttribute("aria-pressed")) !== "true") {
    await press(toggle);
  }
  // Docked beside the canvas, or a sheet over the page, as the tablet's.
  const panel = page
    .getByRole("region", { name, exact: true })
    .or(page.getByRole("dialog", { name, exact: true }));
  await expect(panel).toBeVisible();
  return panel;
}

/** Closes panel, the inspector's, where it is a sheet that covers the canvas, as on the tablet. */
async function closeSheet(panel: Locator): Promise<void> {
  if (test.info().project.use.hasTouch) {
    await press(panel.getByRole("button", { name: en["panel.close"] }));
    await expect(panel).toBeHidden();
  }
}

/** The document of one paragraph of text. */
function paragraph(text: string) {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

test.describe("a board's group frames and notes", () => {
  // Verifies: FR-EDIT-12/AC2
  test("puts a frame around the nodes selected, and moves them with it as one command, which the canvas offers to undo", async ({
    page,
  }) => {
    const board = await openBoard(page);
    const canvas = canvasOf(page, board.name);
    const sent = sentBatches(page);
    // The select mode's rubber band selects the first row's first two, which
    // the frame goes around.
    await press(
      page.getByRole("button", { name: en["canvas.mode_select"], exact: true }),
    );
    await dragOn(
      page,
      await pointOf(canvas, { x: -30, y: -30 }),
      await pointOf(canvas, { x: 440, y: 64 }),
    );
    await expect(canvas).toHaveAttribute("data-selected", "2");
    await press(
      page.getByRole("button", { name: en["canvas.add"], exact: true }),
    );
    await press(
      page.getByRole("menuitem", {
        name: en["canvas.add_frame_around"],
        exact: true,
      }),
    );
    await expect(canvas).toHaveAttribute("data-annotations", "1");
    await expect(canvas).toHaveAttribute("data-annotation", /^ann_/);
    await expect(canvas).toHaveAttribute("data-selected", "0");
    await expect
      .poll(async () =>
        (await annotationsOf(page, board.projectId, board.boardId)).map((a) => [
          a.kind,
          a.position,
        ]),
      )
      .toEqual([["frame", { x: -24, y: -56 }]]);
    const [frame] = await annotationsOf(page, board.projectId, board.boardId);
    expect(sent.map((b) => b.map((c) => c.type))).toEqual([
      ["annotation.create"],
    ]);

    // A drag of its label moves it with the two nodes, in one command, and
    // the others stay where they are.
    const before = await positionsOf(page, board.projectId, board.nodeIds);
    const from = await pointOf(canvas, { x: 200, y: -40 });
    const view = await settled(canvas);
    await dragOn(page, from, {
      x: from.x + 80 * view.zoom,
      y: from.y - 40 * view.zoom,
    });
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1]).toHaveLength(1);
    expect(sent[1][0].type).toBe("annotation.move");
    const moved = sent[1][0].payload as {
      annotations: { id: string }[];
      nodes: { id: string }[];
    };
    expect(moved.annotations.map((a) => a.id)).toEqual([frame.id]);
    expect(moved.nodes.map((n) => n.id).sort()).toEqual(
      [board.nodeIds[0], board.nodeIds[1]].sort(),
    );
    const places = () => positionsOf(page, board.projectId, board.nodeIds);
    await expect.poll(places).not.toEqual(before);
    const after = await places();
    expect(after.slice(2)).toEqual(before.slice(2));
    const [at] = await annotationsOf(page, board.projectId, board.boardId);
    const by = {
      x: at.position.x - frame.position.x,
      y: at.position.y - frame.position.y,
    };
    expect(by).not.toEqual({ x: 0, y: 0 });
    expect(after.slice(0, 2)).toEqual(
      before.slice(0, 2).map((p) => ({ x: p.x + by.x, y: p.y + by.y })),
    );

    // The undo of the move takes all of them back.
    const bar = page
      .getByRole("status")
      .filter({ hasText: "Moved the frame with 2 nodes." });
    await press(bar.getByRole("button", { name: en["canvas.undo_move"] }));
    await expect.poll(places).toEqual(before);
    await expect
      .poll(
        async () =>
          (await annotationsOf(page, board.projectId, board.boardId))[0]
            .position,
      )
      .toEqual(frame.position);
  });

  test("leaves the inside of a frame to the board, which a drag there pans, and deletes the frame alone", async ({
    page,
  }) => {
    const board = await openBoard(page);
    const canvas = canvasOf(page, board.name);
    await apply(page.request, board.session, board.projectId, [
      {
        type: "annotation.create",
        payload: {
          id: newId("annotation"),
          board_id: board.boardId,
          kind: "frame",
          position: { x: -40, y: -80 },
          size: { width: 960, height: 448 },
          text: paragraph("Act one"),
        },
      },
    ]);
    // What another client adds to the board shows on it without a reload.
    await expect(canvas).toHaveAttribute("data-annotations", "1");
    const sent = sentBatches(page);
    // Between the first two columns of nodes, in the pan mode.
    const before = await settled(canvas);
    const from = await pointOf(canvas, { x: 280, y: 160 });
    await dragOn(page, from, { x: from.x + 60, y: from.y + 60 });
    await expect.poll(async () => (await viewOf(canvas)).x).not.toBe(before.x);
    await expect(canvas).toHaveAttribute("data-annotation", "");
    // A tap on its label selects it, which Delete deletes, and nothing else.
    const label = await pointOf(canvas, { x: 200, y: -64 });
    if (test.info().project.use.hasTouch) {
      await page.touchscreen.tap(label.x, label.y);
    } else {
      await page.mouse.click(label.x, label.y);
    }
    await expect(canvas).toHaveAttribute("data-annotation", /^ann_/);
    expect(sent).toEqual([]);
    await press(
      page.getByRole("button", { name: en["canvas.delete"], exact: true }),
    );
    await expect(canvas).toHaveAttribute("data-annotations", "0");
    await expect(canvas).toHaveAttribute("data-nodes", "6");
    await expect
      .poll(() => sent.map((b) => b.map((c) => c.type)))
      .toEqual([["annotation.delete"]]);
  });

  // Verifies: NFR-A11Y-03, NFR-A11Y-08, NFR-TOUCH-01
  test("labels a frame and writes a note in the inspector, which the canvas's tree reads out after a reload, and passes axe's checks", async ({
    page,
  }) => {
    const board = await openBoard(page);
    const canvas = canvasOf(page, board.name);
    const add = async (item: string) => {
      await press(
        page.getByRole("button", { name: en["canvas.add"], exact: true }),
      );
      await press(page.getByRole("menuitem", { name: item, exact: true }));
    };
    await add(en["canvas.add_frame"]);
    await expect(canvas).toHaveAttribute("data-annotations", "1");
    let panel = await inspect(page, en["canvas.annotation.unlabelled"]);
    const label = panel.getByLabel(en["inspector.annotation.label"], {
      exact: true,
    });
    await label.fill("Act one");
    await press(
      panel.getByRole("button", {
        name: en["inspector.annotation.save_frame"],
      }),
    );
    await expect
      .poll(
        async () =>
          (await annotationsOf(page, board.projectId, board.boardId))[0]?.text,
      )
      .toMatchObject(paragraph("Act one"));
    panel = await inspect(page, "Act one");
    expect(await violations(page)).toEqual([]);
    if (test.info().project.use.hasTouch) {
      expect(await smallTargets(page)).toEqual([]);
    }
    await closeSheet(panel);

    await add(en["canvas.add_note"]);
    await expect(canvas).toHaveAttribute("data-annotations", "2");
    panel = await inspect(page, en["canvas.annotation.empty"]);
    const text = panel.getByRole("textbox", {
      name: en["inspector.annotation.text"],
    });
    await text.click();
    await page.keyboard.type("Is the quay lit at night?");
    await press(
      panel.getByRole("button", { name: en["inspector.annotation.save_note"] }),
    );
    await expect
      .poll(async () =>
        JSON.stringify(
          (await annotationsOf(page, board.projectId, board.boardId)).map(
            (a) => a.text,
          ),
        ),
      )
      .toContain("Is the quay lit at night?");
    panel = await inspect(page, "Is the quay lit at night?");
    expect(await violations(page)).toEqual([]);

    await page.reload();
    await drawn(canvas);
    await expect(canvas).toHaveAttribute("data-annotations", "2");
    const tree = page.getByRole("tree", {
      name: message("canvas.tree.label", { board: board.name }),
    });
    await expect(
      tree.getByRole("treeitem", { name: /^Group frame Act one: / }),
    ).toBeAttached();
    await expect(
      tree.getByRole("treeitem", {
        name: message("canvas.tree.note", {
          text: "Is the quay lit at night?",
        }),
        exact: true,
      }),
    ).toBeAttached();
  });
});
