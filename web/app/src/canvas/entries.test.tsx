import type {
  Board,
  Node,
  ProjectBody,
  ProjectEntry,
} from "@storycreep/shared/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderApp, testSession } from "../test/app";
import { testNode } from "../test/canvas";
import "../test/editor";
import { fakeApi, refused, startPage, testProject } from "../test/fake";
import type { Engine } from "./engine";

// A board's entry node and the project's entry, made and cleared on the
// canvas (PRD FR-PROJ-02, §8.4, plan item 116a): from the menu of the one
// node selected, which the tree's keys open too, and from the node's
// inspector, each one command, sent at once, which the history undoes in
// one step, and which the tree says, as the card does, by the line of the
// node's type; the board's for whoever may change the board, and the
// project's for its owners and admins alone.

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

// jsdom lays nothing out: the canvas is 800 by 600, from the window's
// corner, so that it is placed on the board.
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

/** The nodes of the board: the quay, and the pier beside it. */
const nodes: Node[] = [
  testNode("nd_1", 0, 0, { title: "Quay" }),
  testNode("nd_2", 400, 0, { title: "Pier" }),
];

type Sent = { type: string; payload: unknown; expected_rev?: unknown }[];

/**
 * Answers the board's page, and applies each batch that the page sends to
 * the board's entry node and the project's entry, as the server does, at
 * the next revision of the board, or of the project, whose undo sets back
 * what it changed, as the server's inverse does, but for the batches that
 * answerOf answers otherwise, by their index among those that the page
 * sent, as with a refusal that it throws; of a project of testProject's,
 * but for what project says otherwise of it.
 */
function boardPage(
  answerOf?: (index: number) => Promise<unknown> | undefined,
  project: Partial<ProjectBody> = {},
) {
  let seq = testProject.seq;
  let sent = 0;
  let boardEntry: string | undefined;
  let projectEntry: ProjectEntry = {};
  const revs = new Map([
    [harbour.id, harbour.rev],
    [testProject.id, testProject.rev],
  ]);
  return fakeApi((operation, input) => {
    switch (operation) {
      case "getProject":
        // As of the batches that it applied, which an undo reads first.
        return { ...testProject, ...project, entry: projectEntry, seq };
      case "listFolders":
      case "listBoardConnections":
      case "listComponentTypes":
      case "listComponents":
      case "listVariables":
        return { items: [], next_cursor: null };
      case "listBoards":
        return {
          items: [
            {
              ...harbour,
              rev: revs.get(harbour.id),
              ...(boardEntry === undefined
                ? {}
                : { entry_node_id: boardEntry }),
            },
          ],
          next_cursor: null,
        };
      case "listBoardNodes":
        return { items: nodes, next_cursor: null };
      case "listTags":
        return { items: [] };
      case "listNodeReferrers":
        return { items: [], next_cursor: null };
      case "applyCommands": {
        const answer = answerOf?.(sent++);
        if (answer !== undefined) {
          return answer;
        }
        const { commands } = (input as { body: { commands: Sent } }).body;
        seq++;
        const undo: Sent = [];
        const changed: string[] = [];
        for (const { type, payload } of commands) {
          if (type === "board.set_entry_node") {
            const p = payload as { id: string; node_id?: string };
            undo.unshift({
              type,
              payload:
                boardEntry === undefined
                  ? { id: p.id }
                  : { id: p.id, node_id: boardEntry },
              expected_rev: {},
            });
            boardEntry = p.node_id;
            changed.push(p.id);
          } else if (type === "project.update_settings") {
            const p = payload as { entry: ProjectEntry };
            undo.unshift({
              type,
              payload: { entry: projectEntry },
              expected_rev: {},
            });
            projectEntry = p.entry;
            changed.push(testProject.id);
          }
        }
        for (const id of changed) {
          revs.set(id, (revs.get(id) ?? 0) + 1);
        }
        return {
          status: "applied",
          seq,
          revisions: changed.map((id) => ({ id, rev: revs.get(id) })),
          not_reconnected: [],
          undo,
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

/** Opens the board's page at search, and returns its canvas once it is placed on the board. */
async function openBoard(search = "") {
  renderApp(`/projects/${testProject.id}/boards/bd_a${search}`, {
    session: testSession,
  });
  const canvas = await screen.findByRole("application", {
    name: "Nodes of Harbour",
  });
  await waitFor(() => expect(canvas.dataset.ready).toBe("true"));
  return canvas;
}

/** Returns the canvas's tree, once it lists the board's nodes. */
async function treeOf() {
  const tree = await screen.findByRole("tree", {
    name: "Nodes, connections, frames, and notes of Harbour",
  });
  await waitFor(() =>
    expect(within(tree).getAllByRole("treeitem").length).toBeGreaterThan(0),
  );
  return tree;
}

/** Opens the menu of the tree's item of name by Shift+F10, and returns it. */
async function menuOf(tree: HTMLElement, name: string) {
  const item = within(tree).getByRole("treeitem", { name });
  item.focus();
  fireEvent.keyDown(item, { key: "F10", shiftKey: true });
  return screen.findByRole("menu", { name: "Actions on the selected node" });
}

/** Returns the names of the items of menu, in their order. */
function itemsOf(menu: HTMLElement): (string | null)[] {
  return within(menu)
    .getAllByRole("menuitem")
    .map((item) => item.textContent);
}

/** Returns the section of the entries of the node that the inspector of title shows. */
async function entrySection(title: string) {
  const inspector = await screen.findByRole("region", { name: title });
  return within(inspector).getByRole("region", { name: "Entry" });
}

/** Returns the names of the buttons of section that are unavailable (LastingButton), in their order. */
function unavailableOf(section: HTMLElement): (string | null)[] {
  return within(section)
    .getAllByRole("button")
    .filter((b) => b.getAttribute("aria-disabled") === "true")
    .map((b) => b.textContent);
}

describe("a node's entries on the canvas", () => {
  // Verifies: NFR-A11Y-04
  it("are made and cleared from the menu that the tree's keys open of the node, each by one command, which the tree's item then says", async () => {
    const user = userEvent.setup();
    const calls = boardPage();
    await openBoard();
    const tree = await treeOf();
    let menu = await menuOf(tree, "Quay, Narration");
    // Beside Play from here, the board's first, of a node that is neither.
    expect(itemsOf(menu)).toEqual([
      "Edit the text",
      "Open the inspector",
      "Play from here",
      "Make it the board's entry",
      "Make it the project's entry",
      "Zoom to selection",
      "Copy",
      "Cut",
      "Duplicate",
      "Delete",
    ]);
    await user.click(
      within(menu).getByRole("menuitem", { name: "Make it the board's entry" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toEqual([
      {
        type: "board.set_entry_node",
        payload: { id: "bd_a", node_id: "nd_1" },
        expected_rev: { bd_a: 3 },
      },
    ]);
    await within(tree).findByRole("treeitem", {
      name: "Quay, Board entry · Narration",
    });

    menu = await menuOf(tree, "Quay, Board entry · Narration");
    await user.click(
      within(menu).getByRole("menuitem", {
        name: "Make it the project's entry",
      }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1]).toEqual([
      {
        type: "project.update_settings",
        payload: { entry: { board_id: "bd_a", node_id: "nd_1" } },
        expected_rev: { [testProject.id]: 1 },
      },
    ]);
    await within(tree).findByRole("treeitem", {
      name: "Quay, Board and project entry · Narration",
    });
    // The other node is neither.
    expect(
      within(tree).getByRole("treeitem", { name: "Pier, Narration" }),
    ).toBeDefined();

    // Each is cleared from the same place, expecting the revision that the
    // last batch left.
    menu = await menuOf(tree, "Quay, Board and project entry · Narration");
    expect(itemsOf(menu).slice(2, 5)).toEqual([
      "Play from here",
      "Clear the board's entry",
      "Clear the project's entry",
    ]);
    await user.click(
      within(menu).getByRole("menuitem", { name: "Clear the board's entry" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(3));
    expect(batches(calls)[2]).toEqual([
      {
        type: "board.set_entry_node",
        payload: { id: "bd_a" },
        expected_rev: { bd_a: 4 },
      },
    ]);
    await within(tree).findByRole("treeitem", {
      name: "Quay, Project entry · Narration",
    });
    menu = await menuOf(tree, "Quay, Project entry · Narration");
    await user.click(
      within(menu).getByRole("menuitem", { name: "Clear the project's entry" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(4));
    expect(batches(calls)[3]).toEqual([
      {
        type: "project.update_settings",
        payload: { entry: {} },
        expected_rev: { [testProject.id]: 2 },
      },
    ]);
    await within(tree).findByRole("treeitem", { name: "Quay, Narration" });
  });

  it("are made and cleared by the inspector's buttons, each press one command sent at once, which the line above them says, while the button pressed keeps the focus", async () => {
    const user = userEvent.setup();
    const calls = boardPage();
    await openBoard("?node=nd_1");
    const section = await entrySection("Quay");
    const status = within(section).getByRole("status");
    expect(status.textContent).toBe(
      "This node is neither the board's entry nor the project's.",
    );
    const button = (name: string) =>
      within(section).getByRole("button", { name });
    const makeBoard = button("Make it the board's entry");
    const clearBoard = button("Clear the board's entry");
    const makeProject = button("Make it the project's entry");
    const clearProject = button("Clear the project's entry");
    // Both of each, the clears unavailable of a node that is neither.
    expect(unavailableOf(section)).toEqual([
      "Clear the board's entry",
      "Clear the project's entry",
    ]);
    // An unavailable button sends nothing.
    await user.click(clearBoard);
    await user.click(clearProject);

    await user.click(makeBoard);
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toEqual([
      {
        type: "board.set_entry_node",
        payload: { id: "bd_a", node_id: "nd_1" },
        expected_rev: { bd_a: 3 },
      },
    ]);
    await waitFor(() =>
      expect(status.textContent).toBe("This node is the board's entry."),
    );
    expect(unavailableOf(section)).toEqual([
      "Make it the board's entry",
      "Clear the project's entry",
    ]);
    expect(document.activeElement).toBe(makeBoard);

    await user.click(makeProject);
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1]).toEqual([
      {
        type: "project.update_settings",
        payload: { entry: { board_id: "bd_a", node_id: "nd_1" } },
        expected_rev: { [testProject.id]: 1 },
      },
    ]);
    await waitFor(() =>
      expect(status.textContent).toBe(
        "This node is the board's entry and the project's.",
      ),
    );
    expect(unavailableOf(section)).toEqual([
      "Make it the board's entry",
      "Make it the project's entry",
    ]);
    expect(document.activeElement).toBe(makeProject);

    await user.click(clearBoard);
    await waitFor(() => expect(batches(calls)).toHaveLength(3));
    expect(batches(calls)[2][0]).toMatchObject({
      type: "board.set_entry_node",
      payload: { id: "bd_a" },
    });
    await waitFor(() =>
      expect(status.textContent).toBe("This node is the project's entry."),
    );
    expect(document.activeElement).toBe(clearBoard);
    await user.click(clearProject);
    await waitFor(() => expect(batches(calls)).toHaveLength(4));
    expect(batches(calls)[3][0]).toMatchObject({
      type: "project.update_settings",
      payload: { entry: {} },
    });
    await waitFor(() =>
      expect(status.textContent).toBe(
        "This node is neither the board's entry nor the project's.",
      ),
    );
    expect(unavailableOf(section)).toEqual([
      "Clear the board's entry",
      "Clear the project's entry",
    ]);
    expect(document.activeElement).toBe(clearProject);
  });

  it("take a double-click on an inspector's button as one press, rather than a second that undoes the first", async () => {
    const user = userEvent.setup();
    const calls = boardPage();
    await openBoard("?node=nd_1");
    const section = await entrySection("Quay");
    const status = within(section).getByRole("status");
    await user.dblClick(
      within(section).getByRole("button", {
        name: "Make it the board's entry",
      }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toEqual([
      {
        type: "board.set_entry_node",
        payload: { id: "bd_a", node_id: "nd_1" },
        expected_rev: { bd_a: 3 },
      },
    ]);
    expect(status.textContent).toBe("This node is the board's entry.");
    await user.dblClick(
      within(section).getByRole("button", { name: "Clear the board's entry" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1][0]).toMatchObject({
      type: "board.set_entry_node",
      payload: { id: "bd_a" },
    });
    await user.dblClick(
      within(section).getByRole("button", {
        name: "Make it the project's entry",
      }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(3));
    expect(batches(calls)[2][0]).toMatchObject({
      type: "project.update_settings",
      payload: { entry: { board_id: "bd_a", node_id: "nd_1" } },
    });
    expect(status.textContent).toBe("This node is the project's entry.");
  });

  it("take Enter held on an inspector's button, which repeats its press, as one press", async () => {
    const user = userEvent.setup();
    const calls = boardPage();
    await openBoard("?node=nd_1");
    const section = await entrySection("Quay");
    const status = within(section).getByRole("status");
    const board = within(section).getByRole("button", {
      name: "Make it the board's entry",
    });
    board.focus();
    await user.keyboard("{Enter>4/}");
    await waitFor(() =>
      expect(status.textContent).toBe("This node is the board's entry."),
    );
    expect(batches(calls)).toEqual([
      [
        {
          type: "board.set_entry_node",
          payload: { id: "bd_a", node_id: "nd_1" },
          expected_rev: { bd_a: 3 },
        },
      ],
    ]);
    expect(document.activeElement).toBe(board);
  });

  it("are undone each in one step, by the commands that the server answered the batch with", async () => {
    const user = userEvent.setup();
    const calls = boardPage();
    await openBoard("?node=nd_1");
    const section = await entrySection("Quay");
    const status = within(section).getByRole("status");
    const edit = screen.getByRole("group", { name: "Edit the board" });
    await user.click(
      within(section).getByRole("button", {
        name: "Make it the board's entry",
      }),
    );
    await waitFor(() =>
      expect(status.textContent).toBe("This node is the board's entry."),
    );
    await user.click(
      within(section).getByRole("button", {
        name: "Make it the project's entry",
      }),
    );
    await waitFor(() =>
      expect(status.textContent).toBe(
        "This node is the board's entry and the project's.",
      ),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(2));

    // The project's entry, which the latest batch made, first.
    await user.click(within(edit).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(batches(calls)).toHaveLength(3));
    expect(batches(calls)[2]).toEqual([
      {
        type: "project.update_settings",
        payload: { entry: {} },
        expected_rev: {},
      },
    ]);
    await waitFor(() =>
      expect(status.textContent).toBe("This node is the board's entry."),
    );
    await user.click(within(edit).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(batches(calls)).toHaveLength(4));
    expect(batches(calls)[3]).toEqual([
      {
        type: "board.set_entry_node",
        payload: { id: "bd_a" },
        expected_rev: {},
      },
    ]);
    await waitFor(() =>
      expect(status.textContent).toBe(
        "This node is neither the board's entry nor the project's.",
      ),
    );
    // And redone.
    await user.click(within(edit).getByRole("button", { name: "Redo" }));
    await waitFor(() => expect(batches(calls)).toHaveLength(5));
    expect(batches(calls)[4][0]).toMatchObject({
      type: "board.set_entry_node",
      payload: { id: "bd_a", node_id: "nd_1" },
    });
    await waitFor(() =>
      expect(status.textContent).toBe("This node is the board's entry."),
    );
  });

  it("show the node as it was once the server refuses the command, which the toolbar says", async () => {
    const user = userEvent.setup();
    const calls = boardPage((index) =>
      index === 0
        ? Promise.reject(refused(403, { code: "insufficient_role" }))
        : undefined,
    );
    await openBoard("?node=nd_1");
    const section = await entrySection("Quay");
    await user.click(
      within(section).getByRole("button", {
        name: "Make it the project's entry",
      }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(
      await screen.findByText(/^The change could not be saved/),
    ).toBeDefined();
    expect(within(section).getByRole("status").textContent).toBe(
      "This node is neither the board's entry nor the project's.",
    );
    const tree = await treeOf();
    expect(
      within(tree).getByRole("treeitem", { name: "Quay, Narration" }),
    ).toBeDefined();
  });

  it("are offered of the project to its owners and admins alone, of the board to its editors too, and to no one on an archived project", async () => {
    // The entries that the node's menu offers, and the inspector's buttons
    // of them, those available and those not, or null for an inspector
    // without its section of them, which is opened where it is not open
    // already, as of a board that may not be changed.
    const offered = async () => {
      const tree = await treeOf();
      const menu = await menuOf(tree, "Quay, Narration");
      const items = itemsOf(menu).filter((name) => name?.includes("entry"));
      fireEvent.keyDown(menu, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      if (screen.queryByRole("region", { name: "Quay" }) === null) {
        fireEvent.click(screen.getByRole("button", { name: "Inspector" }));
      }
      const inspector = await screen.findByRole("region", { name: "Quay" });
      const section = within(inspector).queryByRole("region", {
        name: "Entry",
      });
      const buttons =
        section === null ? null : within(section).getAllByRole("button");
      return {
        menu: items,
        inspector:
          buttons
            ?.filter((b) => b.getAttribute("aria-disabled") !== "true")
            .map((b) => b.textContent) ?? null,
        unavailable: section === null ? null : unavailableOf(section),
      };
    };
    const role = vi.spyOn(testProject, "role", "get");
    for (const [as, menu, unavailable] of [
      [
        "owner",
        ["Make it the board's entry", "Make it the project's entry"],
        ["Clear the board's entry", "Clear the project's entry"],
      ],
      [
        "admin",
        ["Make it the board's entry", "Make it the project's entry"],
        ["Clear the board's entry", "Clear the project's entry"],
      ],
      ["editor", ["Make it the board's entry"], ["Clear the board's entry"]],
      ["commenter", [], null],
      ["viewer", [], null],
    ] as const) {
      role.mockReturnValue(as);
      boardPage();
      const { unmount } = renderApp(
        `/projects/${testProject.id}/boards/bd_a?node=nd_1`,
        { session: testSession },
      );
      const canvas = await screen.findByRole("application", {
        name: "Nodes of Harbour",
      });
      await waitFor(() => expect(canvas.dataset.ready).toBe("true"));
      // The inspector of a board that may be changed opens on the node that
      // the address names, with its entries.
      if (menu.length > 0) {
        await entrySection("Quay");
      }
      expect(await offered(), as).toEqual({
        menu,
        inspector: unavailable === null ? null : menu,
        unavailable,
      });
      unmount();
    }
    // An archived project's owner changes neither.
    role.mockReturnValue("owner");
    boardPage(undefined, { archived_at: "2026-11-02T10:00:00Z" });
    await openBoard("?node=nd_1");
    expect(await offered()).toEqual({
      menu: [],
      inspector: null,
      unavailable: null,
    });
  });
});
