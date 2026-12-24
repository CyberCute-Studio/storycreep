import type {
  Annotation,
  Board,
  Node,
  RichTextDoc,
} from "@storycreep/shared/api";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderApp, testSession } from "../test/app";
import { testAnnotation, testNode } from "../test/canvas";
import "../test/editor";
import { fakeApi, refused, startPage, testProject } from "../test/fake";
import { fakeRealtime } from "../test/realtime";
import { annotationText, moveAllBatch } from "./annotations";
import type { Engine } from "./engine";

// PixiJS needs WebGL or a 2D canvas, which jsdom has neither of: the page's
// tests draw with an engine that draws nothing.
vi.mock("./engine", () => ({
  createEngine: async (): Promise<Engine> => ({
    kind: "canvas",
    resize: () => {},
    render: (f) => ({
      lod: "detail",
      nodes: f.scene.nodes.size,
      visible: f.scene.nodes.size,
      texts: 0,
      connections: f.scene.connections.size,
    }),
    textures: () => undefined,
    onRestore: () => () => {},
    destroy: () => {},
  }),
}));

// jsdom lays nothing out: the canvas is 800 by 600, from the window's corner,
// so that it is placed on the board, and a pointer's point on it is its point
// in the window.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return this.getAttribute("role") === "application"
        ? new DOMRect(0, 0, 800, 600)
        : new DOMRect();
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

const harbour: Board = {
  id: "bd_a",
  project_id: testProject.id,
  name: "Harbour",
  slug: "harbour",
  description: "",
  color: "none",
  order: "V",
  rev: 3,
  created_at: "2026-11-01T10:00:00Z",
  updated_at: "2026-11-01T10:00:00Z",
};

type Sent = { type: string; payload: unknown; expected_rev?: unknown }[];

const frame = testAnnotation("ann_frame", "frame", [0, 0, 640, 400], "Act one");
const note = testAnnotation(
  "ann_note",
  "note",
  [40, 240, 160, 80],
  "Is the light on?",
);
const nodes = [
  testNode("nd_in", 40, 40, { title: "Inside" }),
  testNode("nd_out", 900, 40, { title: "Outside" }),
];

/** Answers the board's page, of a board of nodes and annotations, to a user of role, and applies each batch that the page sends. */
function boardPage(
  annotations: Annotation[] = [frame, note],
  role: "owner" | "viewer" = "owner",
  shown: Node[] = nodes,
  /** Answers the batch of index, the first 0, in place of applying it, where it returns something. */
  reply: (index: number) => unknown = () => undefined,
) {
  let seq = testProject.seq;
  let sent = 0;
  const revs = new Map<string, number>();
  return fakeApi((operation, input) => {
    switch (operation) {
      case "getProject":
        return { ...testProject, role, seq };
      case "listFolders":
      case "listBoardConnections":
      case "listComponentTypes":
      case "listComponents":
      case "listVariables":
      case "listNodeReferrers":
        return { items: [], next_cursor: null };
      case "listBoards":
        return { items: [harbour], next_cursor: null };
      case "listBoardNodes":
        return { items: shown, next_cursor: null };
      case "listBoardAnnotations":
        return { items: annotations, next_cursor: null };
      case "listTags":
        return { items: [] };
      case "applyCommands": {
        const own = reply(sent++);
        if (own !== undefined) {
          return own;
        }
        const { commands } = (input as { body: { commands: Sent } }).body;
        const ids = new Set(
          commands.flatMap(({ payload }) => {
            const p = payload as {
              id?: string;
              annotations?: { id: string }[];
              nodes?: { id: string }[];
            };
            return [
              ...(p.id === undefined ? [] : [p.id]),
              ...[...(p.annotations ?? []), ...(p.nodes ?? [])].map(
                (x) => x.id,
              ),
            ];
          }),
        );
        const creates = commands.some((c) => c.type.endsWith(".create"));
        for (const id of ids) {
          revs.set(id, (revs.get(id) ?? (creates ? 0 : 1)) + 1);
        }
        return {
          status: "applied",
          seq: ++seq,
          revisions: [...ids].map((id) => ({ id, rev: revs.get(id) })),
          not_reconnected: [],
          undo: commands.map(({ type, payload }) => ({
            type,
            payload,
            expected_rev: {},
          })),
        };
      }
    }
    const answer = startPage(operation);
    if (answer === undefined) {
      throw new Error(`unexpected ${operation}`);
    }
    return answer;
  });
}

/** Returns the commands of the batches that calls sent, without their IDs. */
function batches(calls: ReturnType<typeof fakeApi>): Sent[] {
  return calls.mock.calls
    .filter(([operation]) => operation === "applyCommands")
    .map(([, input]) =>
      (
        input as {
          body: { commands: (Sent[number] & { command_id: string })[] };
        }
      ).body.commands.map(({ command_id: _, ...command }) => command),
    );
}

/** Opens the board's page, and returns its canvas once it is placed on the board. */
async function openBoard(realtime = fakeRealtime()) {
  renderApp(`/projects/${testProject.id}/boards/bd_a`, {
    session: testSession,
    realtime,
  });
  const canvas = await screen.findByRole("application", {
    name: "Nodes of Harbour",
  });
  await waitFor(() => expect(canvas.dataset.ready).toBe("true"));
  return canvas;
}

/** Returns where the board's point p is on canvas, as its data attributes tell its view. */
function screenOf(canvas: HTMLElement, p: { x: number; y: number }) {
  const zoom = Number(canvas.dataset.zoom);
  return {
    clientX: (p.x - Number(canvas.dataset.x)) * zoom,
    clientY: (p.y - Number(canvas.dataset.y)) * zoom,
  };
}

const mouse = { pointerId: 1, pointerType: "mouse", button: 0 };

/** Clicks the board's point p of canvas. */
function click(canvas: HTMLElement, p: { x: number; y: number }) {
  const at = screenOf(canvas, p);
  fireEvent.pointerDown(canvas, { ...mouse, buttons: 1, ...at });
  fireEvent.pointerUp(canvas, { ...mouse, buttons: 0, ...at });
}

/** Opens the canvas's Add menu and picks the item of name. */
async function add(user: ReturnType<typeof userEvent.setup>, name: string) {
  const edit = screen.getByRole("group", { name: "Edit the board" });
  await user.click(within(edit).getByRole("button", { name: "Add" }));
  await user.click(await screen.findByRole("menuitem", { name }));
}

/** Writes doc over what the rich text of textbox holds, as the user would. */
function write(textbox: HTMLElement, doc: RichTextDoc) {
  act(() => {
    (
      textbox as unknown as {
        editor: {
          commands: {
            setContent: (doc: RichTextDoc, o: { emitUpdate: boolean }) => void;
          };
        };
      }
    ).editor.commands.setContent(doc, { emitUpdate: true });
  });
}

/** Returns the inspector of what name names, opened with the toolbar's button. */
async function inspector(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.click(screen.getByRole("button", { name: "Inspector" }));
  return await screen.findByRole("region", { name });
}

describe("the canvas's group frames and notes", () => {
  // Verifies: FR-EDIT-12/AC2
  it("moves a frame with the node and the note inside it with one command, and offers its undo", async () => {
    const calls = boardPage();
    const canvas = await openBoard();
    expect(canvas.dataset.annotations).toBe("2");
    click(canvas, { x: 320, y: 16 });
    await waitFor(() => expect(canvas.dataset.annotation).toBe("ann_frame"));
    expect(screen.getByText("Selected: Act one, Group frame.")).toBeDefined();
    const zoom = Number(canvas.dataset.zoom);
    const from = screenOf(canvas, { x: 320, y: 16 });
    const to = {
      clientX: from.clientX + 80 * zoom,
      clientY: from.clientY + 40 * zoom,
    };
    fireEvent.pointerDown(canvas, { ...mouse, buttons: 1, ...from });
    fireEvent.pointerMove(canvas, { ...mouse, buttons: 1, ...to });
    fireEvent.pointerUp(canvas, { ...mouse, buttons: 0, ...to });
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toEqual([
      {
        type: "annotation.move",
        payload: {
          annotations: [
            { id: "ann_frame", position: { x: 80, y: 40 } },
            { id: "ann_note", position: { x: 120, y: 280 } },
          ],
          nodes: [{ id: "nd_in", position: { x: 120, y: 80 } }],
        },
        expected_rev: { ann_frame: 1, ann_note: 1, nd_in: 1 },
      },
    ]);
    const bar = await screen.findByText("Moved the frame with 1 node.");
    await userEvent.click(
      within(bar).getByRole("button", { name: "Undo the move" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1][0].type).toBe("annotation.move");
  });

  it("adds a note at the canvas's centre, and a frame around the nodes selected, each selected as it is added", async () => {
    const user = userEvent.setup();
    const calls = boardPage([]);
    const canvas = await openBoard();
    await add(user, "Note");
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toMatchObject([
      {
        type: "annotation.create",
        payload: {
          board_id: "bd_a",
          kind: "note",
          size: { width: 192, height: 112 },
        },
      },
    ]);
    expect(await screen.findByText("A note is selected.")).toBeDefined();
    click(canvas, { x: 160, y: 104 });
    await waitFor(() => expect(canvas.dataset.selected).toBe("1"));
    expect(canvas.dataset.annotation).toBe("");
    await add(user, "Frame the selection");
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    // The element at 40, 40, of 240 by 128, with 24 around it, and the
    // label's 32 above.
    expect(batches(calls)[1]).toMatchObject([
      {
        type: "annotation.create",
        payload: {
          kind: "frame",
          position: { x: 16, y: -16 },
          size: { width: 288, height: 208 },
        },
      },
    ]);
    expect(await screen.findByText("A group frame is selected.")).toBeDefined();
    expect(canvas.dataset.annotations).toBe("2");
  });

  it("says that the nodes selected are too far apart for a frame, rather than send one that the server refuses", async () => {
    const user = userEvent.setup();
    const calls = boardPage([], "owner", [
      testNode("nd_near", 0, 0, { title: "Near" }),
      testNode("nd_far", 100_000, 0, { title: "Far" }),
    ]);
    const canvas = await openBoard();
    const tree = await screen.findByRole("tree", { name: /of Harbour$/ });
    const [near, far] = within(tree).getAllByRole("treeitem");
    act(() => near.focus());
    await user.keyboard(" ");
    act(() => far.focus());
    await user.keyboard("{Shift>} {/Shift}");
    await waitFor(() => expect(canvas.dataset.selected).toBe("2"));
    await add(user, "Frame the selection");
    expect(
      await screen.findByText(
        /^The selected nodes are too far apart for one frame, which is at most 100,000 units/,
      ),
    ).toBeDefined();
    expect(batches(calls)).toEqual([]);
    expect(canvas.dataset.selected).toBe("2");
  });

  it("changes a frame's label and its place in the inspector, which moves what it holds too, and deletes it alone", async () => {
    const user = userEvent.setup();
    const calls = boardPage();
    const canvas = await openBoard();
    click(canvas, { x: 320, y: 16 });
    const panel = await inspector(user, "Act one");
    const label = within(panel).getByRole("textbox", { name: "Label" });
    await user.clear(label);
    await user.type(label, "Act two");
    const x = within(panel).getByLabelText("Across (x)");
    await user.clear(x);
    await user.type(x, "100");
    await user.click(
      within(panel).getByRole("button", { name: "Save the frame" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toEqual([
      {
        type: "annotation.move",
        payload: {
          annotations: [
            { id: "ann_frame", position: { x: 100, y: 0 } },
            { id: "ann_note", position: { x: 140, y: 240 } },
          ],
          nodes: [{ id: "nd_in", position: { x: 140, y: 40 } }],
        },
        expected_rev: { ann_frame: 1, ann_note: 1, nd_in: 1 },
      },
      {
        type: "annotation.update",
        payload: {
          id: "ann_frame",
          text: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Act two" }],
              },
            ],
          },
        },
        expected_rev: { ann_frame: 1 },
      },
    ]);
    await user.click(within(panel).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1]).toEqual([
      {
        type: "annotation.delete",
        payload: { id: "ann_frame" },
        expected_rev: { ann_frame: 2 },
      },
    ]);
    await waitFor(() => expect(canvas.dataset.annotation).toBe(""));
    expect(canvas.dataset.nodes).toBe("2");
  });

  it("keeps a note's text that the user wrote once another session's change of it refused the save, and saves it over that as they save again", async () => {
    const user = userEvent.setup();
    const theirs = testAnnotation(
      "ann_note",
      "note",
      [40, 240, 160, 80],
      "The light is on.",
    );
    const calls = boardPage([frame, note], "owner", nodes, (index) =>
      index === 0
        ? Promise.reject(
            refused(409, {
              code: "revision_conflict",
              details: {
                conflicts: [
                  {
                    command: 0,
                    id: "ann_note",
                    expected_rev: 1,
                    exists: true,
                    current_rev: 2,
                  },
                ],
                states: { ann_note: { ...theirs, rev: 2 } },
              },
            }),
          )
        : undefined,
    );
    const canvas = await openBoard();
    click(canvas, { x: 100, y: 280 });
    const panel = await inspector(user, "Is the light on?");
    const mine = testAnnotation("ann_note", "note", [0, 0, 1, 1], "Ask Jo.");
    const text = () => within(panel).getByRole("textbox", { name: "Text" });
    const save = () =>
      within(panel).getByRole("button", { name: "Save the note" });
    write(text(), mine.text);
    await user.click(save());
    expect(
      await within(panel).findByText(
        "Text: now “The light is on.”, yours “Ask Jo.”",
      ),
    ).toBeDefined();
    expect(text().textContent).toBe("Ask Jo.");
    await user.click(save());
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1]).toEqual([
      {
        type: "annotation.update",
        payload: { id: "ann_note", text: mine.text },
        expected_rev: { ann_note: 2 },
      },
    ]);
  });

  it("refuses a size that is none in the inspector, and sends nothing", async () => {
    const user = userEvent.setup();
    const calls = boardPage();
    const canvas = await openBoard();
    click(canvas, { x: 100, y: 280 });
    const panel = await inspector(user, "Is the light on?");
    const width = within(panel).getByRole("textbox", { name: "Width" });
    await user.clear(width);
    await user.type(width, "0");
    await user.click(
      within(panel).getByRole("button", { name: "Save the note" }),
    );
    expect(
      await within(panel).findByText("Write a number from 1 to 100,000."),
    ).toBeDefined();
    expect(batches(calls)).toEqual([]);
  });

  // Verifies: NFR-A11Y-03
  it("lists the frames and the notes in the canvas's tree, by their texts and how many nodes a frame holds, where the keys select, open, and delete them", async () => {
    const user = userEvent.setup();
    const calls = boardPage();
    const canvas = await openBoard();
    const tree = await screen.findByRole("tree", {
      name: "Nodes, connections, frames, and notes of Harbour",
    });
    const names = within(tree)
      .getAllByRole("treeitem")
      .map((item) => item.getAttribute("aria-label"));
    expect(names).toEqual([
      "Group frame Act one: 1 node inside",
      expect.stringMatching(/^Inside/),
      expect.stringMatching(/^Outside/),
      "Note: Is the light on?",
    ]);
    act(() => within(tree).getAllByRole("treeitem")[3].focus());
    await user.keyboard(" ");
    await waitFor(() => expect(canvas.dataset.annotation).toBe("ann_note"));
    expect(
      within(tree).getByRole("treeitem", { selected: true }).ariaLabel ??
        within(tree)
          .getByRole("treeitem", { selected: true })
          .getAttribute("aria-label"),
    ).toBe("Note: Is the light on?");
    await user.keyboard("{Delete}");
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toMatchObject([
      { type: "annotation.delete", payload: { id: "ann_note" } },
    ]);
  });

  // Verifies: NFR-A11Y-04
  it("shows the label's corner of a frame larger than the canvas as the tree's focus comes to it, and opens its menu over what it shows of it", async () => {
    const user = userEvent.setup();
    boardPage([
      testAnnotation("ann_wide", "frame", [2000, 1000, 4000, 400], "Act one"),
      note,
    ]);
    const canvas = await openBoard();
    const tree = await screen.findByRole("tree", { name: /of Harbour$/ });
    const item = within(tree).getByRole("treeitem", {
      name: /^Group frame Act one/,
    });
    // At 100%, where the canvas, of 800 by 600, has no room for its width.
    act(() => canvas.focus());
    await user.keyboard("0");
    await waitFor(() => expect(canvas.dataset.zoom).toBe("1"));
    act(() => item.focus());
    await waitFor(() => expect(Number(canvas.dataset.x)).toBeCloseTo(1976));
    // Its height, for which there is room, is at the canvas's middle.
    expect(Number(canvas.dataset.y)).toBeCloseTo(900);
    await user.keyboard("{Shift>}{F10}{/Shift}");
    expect(
      await screen.findByRole("menu", {
        name: "Actions on the selected frame or note",
      }),
    ).toBeDefined();
    expect(Number(canvas.dataset.x)).toBeCloseTo(1976);
  });

  it("shows a note's whole text to a user who may not change the board, and offers no change of it", async () => {
    const user = userEvent.setup();
    boardPage([frame, note], "viewer");
    const canvas = await openBoard();
    click(canvas, { x: 100, y: 280 });
    await waitFor(() => expect(canvas.dataset.annotation).toBe("ann_note"));
    const panel = await inspector(user, "Is the light on?");
    expect(
      (await within(panel).findByRole("textbox", { name: "Text" })).textContent,
    ).toBe("Is the light on?");
    expect(within(panel).queryByRole("button", { name: "Delete" })).toBeNull();
    expect(
      within(panel).queryByRole("button", { name: "Save the note" }),
    ).toBeNull();
  });

  it("opens the menu of the annotation that a right click is on, which deletes it", async () => {
    const user = userEvent.setup();
    const calls = boardPage();
    const canvas = await openBoard();
    fireEvent.contextMenu(canvas, {
      button: 2,
      ...screenOf(canvas, { x: 100, y: 280 }),
    });
    const menu = await screen.findByRole("menu", {
      name: "Actions on the selected frame or note",
    });
    await user.click(within(menu).getByRole("menuitem", { name: "Delete" }));
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toMatchObject([
      { type: "annotation.delete", payload: { id: "ann_note" } },
    ]);
  });

  it("follows another session's changes of the board's annotations", async () => {
    const user = userEvent.setup();
    const realtime = fakeRealtime();
    boardPage();
    const canvas = await openBoard(realtime);
    act(() => {
      realtime.hold(testProject.id);
      realtime.send(
        testProject.id,
        [
          { type: "annotation.delete", payload: { id: "ann_note" } },
          {
            type: "annotation.move",
            payload: {
              annotations: [{ id: "ann_frame", position: { x: 8, y: 0 } }],
              nodes: [{ id: "nd_in", position: { x: 48, y: 40 } }],
            },
          },
        ],
        [
          { id: "ann_note", rev: 2 },
          { id: "ann_frame", rev: 2 },
          { id: "nd_in", rev: 2 },
        ],
      );
    });
    await waitFor(() => expect(canvas.dataset.annotations).toBe("1"));
    // The frame, and the node in it, are where that session moved them.
    click(canvas, { x: 320, y: 16 });
    const framed = await inspector(user, "Act one");
    expect(within(framed).getByLabelText("Across (x)")).toHaveProperty(
      "value",
      "8",
    );
    click(canvas, { x: 160, y: 104 });
    const inside = await screen.findByRole("region", { name: "Inside" });
    expect(within(inside).getByLabelText("Across (x)")).toHaveProperty(
      "value",
      "48",
    );
  });
});

describe("tidying the board", () => {
  /** Opens the canvas's Tidy menu, and returns it. */
  async function openTidy(user: ReturnType<typeof userEvent.setup>) {
    const edit = screen.getByRole("group", { name: "Edit the board" });
    await user.click(within(edit).getByRole("button", { name: "Tidy" }));
    return await screen.findByRole("menu");
  }

  // Verifies: FR-EDIT-13/AC2
  it("moves the nodes, and the frames with what they hold, by one command, whose undo it offers, and nothing once the board is tidy", async () => {
    const user = userEvent.setup();
    const calls = boardPage([frame, note], "owner", [
      testNode("nd_in", 40, 40, { title: "Inside" }),
      testNode("nd_out", 900, -200, { title: "Outside" }),
    ]);
    await openBoard();
    await user.click(
      within(await openTidy(user)).getByRole("menuitem", {
        name: "Tidy the board",
      }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    // Nothing joins the node outside to the frame: the two go beside each
    // other, in the order that they are read in, from the corner of both.
    expect(batches(calls)[0]).toEqual([
      {
        type: "annotation.move",
        payload: {
          annotations: [
            { id: "ann_frame", position: { x: 288, y: -200 } },
            { id: "ann_note", position: { x: 328, y: 40 } },
          ],
          nodes: [
            { id: "nd_in", position: { x: 328, y: -160 } },
            { id: "nd_out", position: { x: 0, y: -200 } },
          ],
        },
        expected_rev: { ann_frame: 1, ann_note: 1, nd_in: 1, nd_out: 1 },
      },
    ]);
    const bar = await screen.findByText("Tidied 2 nodes.");
    await user.click(
      within(await openTidy(user)).getByRole("menuitem", {
        name: "Tidy the board",
      }),
    );
    await user.click(
      within(bar).getByRole("button", { name: "Undo the move" }),
    );
    // The second tidying sent nothing, so that the next batch is the undo.
    expect(await screen.findByText("Undone.")).toBeDefined();
    expect(batches(calls)).toHaveLength(2);
  });

  it("moves the nodes selected alone by T, two of them or more, and the whole board by Shift with T", async () => {
    const user = userEvent.setup();
    const calls = boardPage([], "owner", [
      ...nodes,
      testNode("nd_low", 3, 900, { title: "Low" }),
    ]);
    const canvas = await openBoard();
    const selection = async () =>
      within(await openTidy(user)).getByRole("menuitem", {
        name: "Tidy the selection",
      });
    expect((await selection()).getAttribute("aria-disabled")).toBe("true");
    await user.keyboard("{Escape}");
    const [inside, outside] = [
      { x: 160, y: 104 },
      { x: 1020, y: 104 },
    ];
    click(canvas, inside);
    await waitFor(() => expect(canvas.dataset.selected).toBe("1"));
    act(() => canvas.focus());
    await user.keyboard("t");
    expect((await selection()).getAttribute("aria-disabled")).toBe("true");
    await user.keyboard("{Escape}");
    fireEvent.pointerDown(canvas, {
      ...mouse,
      buttons: 1,
      ctrlKey: true,
      ...screenOf(canvas, outside),
    });
    fireEvent.pointerUp(canvas, {
      ...mouse,
      buttons: 0,
      ctrlKey: true,
      ...screenOf(canvas, outside),
    });
    await waitFor(() => expect(canvas.dataset.selected).toBe("2"));
    expect(batches(calls)).toHaveLength(0);
    act(() => canvas.focus());
    await user.keyboard("t");
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toEqual([
      {
        type: "node.move",
        payload: { nodes: [{ id: "nd_out", position: { x: 328, y: 40 } }] },
        expected_rev: { nd_out: 1 },
      },
    ]);
    expect(await screen.findByText("Tidied 1 node.")).toBeDefined();
    await user.keyboard("{Shift>}T{/Shift}");
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1]).toEqual([
      {
        type: "node.move",
        payload: {
          nodes: [
            { id: "nd_in", position: { x: 0, y: 40 } },
            { id: "nd_low", position: { x: 0, y: 216 } },
            { id: "nd_out", position: { x: 288, y: 40 } },
          ],
        },
        expected_rev: { nd_in: 1, nd_low: 1, nd_out: 2 },
      },
    ]);
  });

  it("is not offered to a user who may not change the board", async () => {
    boardPage([frame, note], "viewer");
    await openBoard();
    expect(screen.queryByRole("button", { name: "Tidy" })).toBeNull();
  });

  it("is not available on a board that holds nothing", async () => {
    boardPage([], "owner", []);
    await openBoard();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Tidy" }).disabled,
    ).toBe(true);
  });
});

describe("the text of an annotation", () => {
  it("is what the page knows of it, without a block or an inline node of a later version of the app, at which the canvas would else fail", () => {
    const text = {
      type: "doc",
      content: [
        { type: "heading", content: [{ type: "text", text: "Night" }] },
        { type: "rule" },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Is the light on" },
            { type: "sticker", attrs: { id: "x" } },
            { type: "text", text: "?" },
          ],
        },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "Ask Jo" }],
                },
                { type: "rule" },
              ],
            },
          ],
        },
      ],
    } as unknown as RichTextDoc;
    const shown = annotationText(text);
    expect(shown).toContain("Is the light on?");
    expect(shown).toContain("Ask Jo");
    expect(shown).not.toContain("Night");
  });
});

describe("the batch of a move", () => {
  it("is a node.move of nodes alone, and one annotation.move with at most 10,000 nodes, the rest after it", () => {
    const many = new Map(
      Array.from({ length: 10_001 }, (_, i) => [
        `nd_${i}`,
        testNode(`nd_${i}`, 0, 0),
      ]),
    );
    const view = { nodes: many, annotations: new Map([["ann_frame", frame]]) };
    const at = { x: 8, y: 8 };
    expect(
      moveAllBatch(view, new Map([["nd_0", at]])).map((c) => c.type),
    ).toEqual(["node.move"]);
    const places = new Map([
      ...[...many.keys()].map((id) => [id, at] as const),
      ["ann_frame", at] as const,
    ]);
    const batch = moveAllBatch(view, places, new Map([["ann_frame", 7]]));
    expect(batch.map((c) => c.type)).toEqual(["annotation.move", "node.move"]);
    expect(batch[0].expected_rev?.ann_frame).toBe(7);
    expect((batch[0].payload as { nodes: unknown[] }).nodes).toHaveLength(
      10_000,
    );
    expect((batch[1].payload as { nodes: unknown[] }).nodes).toHaveLength(1);
  });
});
