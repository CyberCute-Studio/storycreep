import "fake-indexeddb/auto";
import {
  type AccountBody,
  type Attribute,
  type Board,
  type ComponentType,
  type Connection,
  NetworkError,
  type Node,
  type PlayStateBody,
} from "@storycreep/shared/api";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBFactory } from "fake-indexeddb";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import type { Engine, Frame } from "../canvas/engine";
import type { ComponentEntry } from "../document/doc";
import { focusIsNowhere } from "../shell/focus";
import { renderApp, testAccount, testSession } from "../test/app";
import { testConnection, testNode } from "../test/canvas";
import "../test/editor";
import { fakeApi, refused, startPage, testProject } from "../test/fake";
import {
  expression,
  richText,
  testBoard,
  testVariable,
  text,
} from "../test/play";
import { fakeRealtime } from "../test/realtime";
import { PlaySession } from "./session";

// Play mode on a board's page (PRD FR-PLAY-01, plan note N78): started from
// the canvas, its panel beside it, which takes the choices, the canvas's
// highlights of where the flow is, the board's page following the flow to
// another board, its runtime errors, what it stands in for, a change of
// the draft while it plays, and its stop.

// The frames that the canvas drew, whose play marks a test reads: PixiJS
// needs WebGL or a 2D canvas, which jsdom has neither of, so the page's
// tests draw with an engine that draws nothing.
const frames: Frame[] = [];
vi.mock("../canvas/engine", () => ({
  createEngine: async (): Promise<Engine> => ({
    kind: "canvas",
    resize: () => {},
    render: (f) => {
      frames.push(f);
      return {
        lod: "detail",
        nodes: f.scene.nodes.size,
        visible: f.scene.nodes.size,
        texts: 0,
        connections: f.scene.connections.size,
      };
    },
    textures: () => undefined,
    onRestore: () => () => {},
    destroy: () => {},
  }),
}));

beforeEach(() => {
  frames.length = 0;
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
  vi.unstubAllGlobals();
});

const id = (prefix: string, body: string) =>
  `${prefix}_${body.padStart(26, "0")}`;
const project = { ...testProject, id: id("prj", "P") };
const at = "2026-11-01T10:00:00Z";
const inProject = { project_id: project.id };
const harbour: Board = testBoard(id("bd", "1"), "Harbour", {
  ...inProject,
  entry_node_id: id("nd", "A"),
});
const elara: Board = testBoard(id("bd", "2"), "Elara", {
  ...inProject,
  entry_node_id: id("nd", "E"),
});
const gold = testVariable(id("var", "1"), "gold", "int", 3, inProject);
const trust: Attribute = {
  id: id("atr", "1"),
  component_type_id: id("ct", "1"),
  key: "trust",
  name: "Trust",
  type: "int",
  default: 0,
  runtime: true,
  order: "a",
  rev: 1,
  created_at: at,
  updated_at: at,
};
const character: ComponentType = {
  id: id("ct", "1"),
  ...inProject,
  key: "character",
  name: "Character",
  icon: "person",
  attributes: [trust],
  rev: 1,
  created_at: at,
  updated_at: at,
};
const elaraComponent: ComponentEntry = {
  id: id("cmp", "1"),
  ...inProject,
  component_type_id: character.id,
  key: "elara",
  name: "Elara",
  order: "a",
  rev: 1,
  created_at: at,
  updated_at: at,
};

const onBoard = (b: Board) => ({ board_id: b.id, ...inProject });

const nodes: Node[] = [
  testNode(id("nd", "A"), 0, 0, {
    ...onBoard(harbour),
    kind: "dialogue",
    title: "Quay",
    speaker_component_id: elaraComponent.id,
    text: richText(
      text("Trust "),
      {
        type: "valueRef",
        attrs: { ref: elaraComponent.id, attribute: trust.id },
      },
      text("."),
    ),
    on_exit: expression("elara.trust += 1"),
  }),
  testNode(id("nd", "B"), 400, 0, {
    ...onBoard(harbour),
    title: "Wait",
    text: richText(text("You wait.")),
  }),
  {
    ...testNode(id("nd", "J"), 400, 200, onBoard(harbour)),
    title: "To Elara",
    type: "jumper",
    target: { board_id: elara.id, node_id: id("nd", "E") },
  } as Node,
  testNode(id("nd", "E"), 0, 0, {
    ...onBoard(elara),
    title: "Meeting",
    text: richText(
      text("Elara trusts you "),
      {
        type: "valueRef",
        attrs: { ref: elaraComponent.id, attribute: trust.id },
      },
      text("."),
    ),
  }),
  testNode(id("nd", "D"), 0, 300, {
    ...onBoard(harbour),
    title: "Ledger",
    on_enter: expression("gold = gold / 0"),
  }),
  testNode(id("nd", "X"), 0, 500, {
    ...onBoard(harbour),
    title: "Broken",
    on_enter: expression("gold +="),
  }),
  // A gate whose one choice the gold, 3, affords, which a value set by hand
  // can hide.
  testNode(id("nd", "G"), 800, 0, {
    ...onBoard(harbour),
    title: "Gate",
    text: richText(text("A gate.")),
  }),
  // A desk that leads to the gate and to the ledger, which a step comes to,
  // so that there is a step to step back from.
  testNode(id("nd", "K"), 800, 300, {
    ...onBoard(harbour),
    title: "Desk",
    text: richText(text("A desk.")),
  }),
];

const connections: Connection[] = [
  testConnection(id("cn", "1"), id("nd", "A"), id("nd", "B"), {
    ...onBoard(harbour),
    order: "b",
    label: richText(text("Wait here")),
  }),
  testConnection(id("cn", "2"), id("nd", "A"), id("nd", "J"), {
    ...onBoard(harbour),
    order: "a",
    label: richText(text("Visit Elara")),
  }),
  // A choice that the gold, 3, does not afford, which the flow hides.
  testConnection(id("cn", "3"), id("nd", "A"), id("nd", "B"), {
    ...onBoard(harbour),
    order: "c",
    label: richText(text("Pay the toll")),
    condition: expression("gold > 5"),
  }),
  testConnection(id("cn", "5"), id("nd", "G"), id("nd", "B"), {
    ...onBoard(harbour),
    label: richText(text("Go through")),
    condition: expression("gold < 5"),
  }),
  testConnection(id("cn", "6"), id("nd", "K"), id("nd", "G"), {
    ...onBoard(harbour),
    order: "a",
    label: richText(text("Walk to the gate")),
  }),
  testConnection(id("cn", "7"), id("nd", "K"), id("nd", "D"), {
    ...onBoard(harbour),
    order: "b",
    label: richText(text("Open the ledger")),
  }),
];

/**
 * Answers the board's pages of the project, its boards those that boards
 * returns as they are read, and records what they ask; refuse throws the
 * refusal of an operation, if any, before it is answered.
 */
function playProject(
  boards: () => Board[] = () => [harbour, elara],
  refuse: (operation: string) => void = () => {},
  extra: (operation: string, input: unknown) => unknown = () => undefined,
) {
  return fakeApi((operation, input) => {
    refuse(operation);
    const answered = extra(operation, input);
    if (answered !== undefined) {
      return answered;
    }
    const path = (input as { path?: Record<string, string> } | undefined)?.path;
    switch (operation) {
      case "getProject":
        return project;
      case "listFolders":
        return { items: [], next_cursor: null };
      case "listVariables":
        return { items: [gold], next_cursor: null };
      case "listComponentTypes":
        return { items: [character], next_cursor: null };
      case "listComponents":
        return { items: [elaraComponent], next_cursor: null };
      case "getComponent":
        return {
          ...elaraComponent,
          attributes: { [trust.id]: 1 },
          description: richText(),
        };
      case "listBoards":
        return { items: boards(), next_cursor: null };
      case "listBoardNodes":
        return {
          items: nodes.filter((n) => n.board_id === path?.board_id),
          next_cursor: null,
        };
      case "listBoardConnections":
        return {
          items: connections.filter((c) => c.board_id === path?.board_id),
          next_cursor: null,
        };
      case "listTags":
        return { items: [] };
      case "listNodeReferrers":
        return { items: [], next_cursor: null };
      case "listPlayStates":
        return { items: [], next_cursor: null };
    }
    const answer = startPage(operation);
    if (answer === undefined) {
      throw new Error(`unexpected ${operation}`);
    }
    return answer;
  });
}

/** The text of every alert of the panel, the halt's and the saved states', joined. */
function alerts(panel: HTMLElement): string {
  return within(panel)
    .getAllByRole("alert")
    .map((a) => a.textContent ?? "")
    .join("\n");
}

/** The reads of the project's content that calls holds. */
function contentReads(calls: ReturnType<typeof playProject>): string[] {
  return calls.mock.calls
    .map(([operation]) => operation as string)
    .filter((op) => /^(list|get)(Board|Variable|Component|Folder)/.test(op));
}

async function openBoard(board: Board) {
  const canvas = await screen.findByRole("application", {
    name: `Nodes of ${board.name}`,
  });
  await waitFor(() => expect(canvas.dataset.ready).toBe("true"));
  return canvas;
}

/** The play marks of the canvas's last frame. */
function lastMarks() {
  return frames.at(-1)?.play;
}

/** Makes the window as wide as width, as matchMedia tells the page, which resize changes as a tablet that turns does. */
function windowOf(width: number) {
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return query === "(min-width: 900px)" && width >= 900;
    },
    media: query,
    addEventListener: (_: string, listener: () => void) =>
      listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) =>
      listeners.delete(listener),
  }));
  return {
    // The listeners that there were as the window changed, as a browser
    // tells them, rather than one that a listener adds anew meanwhile, as
    // the canvas's of the screen's density does.
    resize: (next: number) => {
      width = next;
      for (const listener of [...listeners]) {
        listener();
      }
    },
  };
}

describe("play mode", () => {
  // Verifies: FR-PLAY-01/AC3
  it("plays from the board's entry node by P, beside the canvas, which highlights where the flow is, and follows a jumper to the other board's page", async () => {
    const user = userEvent.setup();
    playProject();
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await waitFor(() =>
      expect(within(panel).getByText("Trust 1.")).toBeDefined(),
    );
    expect(within(panel).getByText("Speaker: Elara")).toBeDefined();
    // The current node's heading has the focus, which says its speaker and
    // its text as its description.
    const quay = within(panel).getByRole("heading", { name: "Quay" });
    await waitFor(() => expect(document.activeElement).toBe(quay));
    expect(
      (quay.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .map((d) => document.getElementById(d)?.textContent),
    ).toEqual(["Speaker: Elara", "Trust 1."]);
    // The choices in their author's order.
    expect(
      within(within(panel).getByRole("region", { name: "Choices" }))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Visit Elara", "Wait here"]);
    await waitFor(() =>
      expect(lastMarks()).toMatchObject({ current: id("nd", "A") }),
    );
    const tree = screen.getByRole("tree", {
      name: "Nodes, connections, frames, and notes of Harbour",
    });
    expect(
      within(tree)
        .getAllByRole("treeitem")
        .find((i) => i.getAttribute("aria-current") === "step")
        ?.getAttribute("data-node"),
    ).toBe(id("nd", "A"));
    // The jumper's target is on the other board, whose page the flow goes
    // to, with Elara's trust that the harbour's on-exit raised.
    await user.click(
      within(panel).getByRole("button", { name: "Visit Elara" }),
    );
    await openBoard(elara);
    const there = await screen.findByRole("region", { name: "Play" });
    await waitFor(() =>
      expect(within(there).getByText("Elara trusts you 2.")).toBeDefined(),
    );
    await waitFor(() =>
      expect(lastMarks()).toMatchObject({ current: id("nd", "E") }),
    );
    expect(lastMarks()?.visited.has(id("nd", "A"))).toBe(true);
    // The page that the flow went to gives its node's heading the focus.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(there).getByRole("heading", { name: "Meeting" }),
      ),
    );
    expect(
      within(
        within(there).getByRole("region", { name: "Where the flow is" }),
      ).getByText(
        "The flow ended here, at a dead end: no connection leads on.",
      ),
    ).toBeDefined();
  });

  // The page that the flow goes to draws with the renderer that the page
  // that it left was asked to, as by the reference tablet's checklist.
  it("keeps the renderer asked for on the board's page that the flow goes to", async () => {
    const user = userEvent.setup();
    playProject();
    const { router } = renderApp(
      `/projects/${project.id}/boards/${harbour.id}?renderer=canvas`,
      { session: testSession },
    );
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await user.click(
      await within(panel).findByRole("button", { name: "Visit Elara" }),
    );
    await openBoard(elara);
    expect(router.state.location.search).toEqual({ renderer: "canvas" });
  });

  // A board that the page no longer holds, as one that a collaborator
  // deleted while playing, which the snapshot still holds, has no page to
  // open: the page shown stays, and its panel says where the flow is, as
  // the snapshot names it, with the focus on the current node's heading.
  it("stays on the board's page where the flow goes to a board that the page no longer holds", async () => {
    const user = userEvent.setup();
    let boards = [harbour, elara];
    playProject(() => boards);
    const realtime = fakeRealtime();
    const { router } = renderApp(
      `/projects/${project.id}/boards/${harbour.id}`,
      { session: testSession, realtime },
    );
    const canvas = await openBoard(harbour);
    await waitFor(() => expect(realtime.subscribed(project.id)).toBe(true));
    act(() => realtime.hold(project.id));
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await waitFor(() =>
      expect(within(panel).getByText("Trust 1.")).toBeDefined(),
    );
    boards = [harbour];
    act(() =>
      realtime.send(
        project.id,
        [{ type: "board.delete", payload: { id: elara.id } }],
        [{ id: elara.id, rev: 2 }],
      ),
    );
    await within(panel).findByText(
      "The draft has changed since play started. Restart to play it as it is now.",
    );
    await user.click(
      within(panel).getByRole("button", { name: "Visit Elara" }),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(panel).getByRole("heading", { name: "Meeting" }),
      ),
    );
    expect(panel.isConnected).toBe(true);
    expect(within(panel).getByText("Elara trusts you 2.")).toBeDefined();
    expect(within(panel).getByText("Elara")).toBeDefined();
    expect(router.state.location.pathname).toBe(
      `/projects/${project.id}/boards/${harbour.id}`,
    );
    expect(
      screen.getByRole("application", { name: "Nodes of Harbour" }),
    ).toBeDefined();
  });

  // Below 900 px the panel is a sheet over the canvas, which waits while
  // the editor of a text is open, as the inspector's sheet closes to show
  // it, rather than hold the editor inert, as once a tablet turned while
  // the inspector was open beside the canvas.
  it("shows the editor of a text that the inspector's sheet asked for while playing, and the play sheet once the editor closes", async () => {
    const size = windowOf(1200);
    const user = userEvent.setup();
    playProject();
    renderApp(
      `/projects/${project.id}/boards/${harbour.id}?node=${id("nd", "B")}`,
      { session: testSession },
    );
    const canvas = await openBoard(harbour);
    await screen.findByRole("region", { name: "Wait" });
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("You wait.");
    const edit = screen.getByRole("group", { name: "Edit the board" });
    await user.click(within(edit).getByRole("button", { name: "Inspector" }));
    await screen.findByRole("region", { name: "Wait" });
    expect(screen.queryByRole("region", { name: "Play" })).toBeNull();
    act(() => size.resize(800));
    const sheet = await screen.findByRole("dialog", { name: "Wait" });
    await user.click(
      within(sheet).getByRole("button", { name: "Edit the text" }),
    );
    const editor = await screen.findByRole("form", {
      name: "The text of Wait",
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Wait" })).toBeNull(),
    );
    expect(screen.queryByRole("dialog", { name: "Play" })).toBeNull();
    expect(editor.closest("[inert]")).toBeNull();
    await user.click(within(editor).getByRole("button", { name: "Cancel" }));
    const play = await screen.findByRole("dialog", { name: "Play" });
    expect(within(play).getByText("You wait.")).toBeDefined();
  });

  // The editor of a text holds what the user typed, which the board's page
  // does not take away unsaved as it follows the flow to another board's
  // page: it waits for the editor to close, while the panel gives the
  // current node's heading the focus, and then follows the flow.
  it("waits for the editor of a text to close before it follows the flow to another board's page", async () => {
    const user = userEvent.setup();
    playProject();
    const { router } = renderApp(
      `/projects/${project.id}/boards/${harbour.id}?node=${id("nd", "A")}`,
      { session: testSession },
    );
    const canvas = await openBoard(harbour);
    await screen.findByRole("region", { name: "Quay" });
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "Enter" });
    const editor = await screen.findByRole("form", {
      name: "The text of Quay",
    });
    const textbox = within(editor).getByRole("textbox", {
      name: "Text of Quay",
    });
    await waitFor(() => expect(document.activeElement).toBe(textbox));
    act(() => {
      (
        textbox as unknown as {
          editor: { commands: { insertContent: (text: string) => void } };
        }
      ).editor.commands.insertContent("Typed. ");
    });
    await user.click(
      within(panel).getByRole("button", { name: "Visit Elara" }),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(panel).getByRole("heading", { name: "Meeting" }),
      ),
    );
    expect(router.state.location.pathname).toBe(
      `/projects/${project.id}/boards/${harbour.id}`,
    );
    expect(editor.isConnected).toBe(true);
    expect(textbox.textContent).toContain("Typed.");
    await user.click(within(editor).getByRole("button", { name: "Cancel" }));
    await openBoard(elara);
    const there = await screen.findByRole("region", { name: "Play" });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(there).getByRole("heading", { name: "Meeting" }),
      ),
    );
  });

  // A comment that the user writes on the board, under its canvas, which
  // the board's page does not take away unsent as it follows the flow to
  // another board's page: it waits until the form holds no text (plan item
  // 74), and then follows the flow.
  it("waits for a comment written on the board, unsent, before it follows the flow to another board's page", async () => {
    const user = userEvent.setup();
    playProject();
    const { router } = renderApp(
      `/projects/${project.id}/boards/${harbour.id}`,
      { session: testSession },
    );
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    const field = await screen.findByRole("textbox", { name: "New comment" });
    const editor = (
      field as unknown as {
        editor: {
          commands: {
            insertContent: (text: string) => void;
            clearContent: (emitUpdate: boolean) => void;
          };
        };
      }
    ).editor;
    act(() => editor.commands.insertContent("Is the quay lit?"));
    await user.click(
      within(panel).getByRole("button", { name: "Visit Elara" }),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(panel).getByRole("heading", { name: "Meeting" }),
      ),
    );
    expect(router.state.location.pathname).toBe(
      `/projects/${project.id}/boards/${harbour.id}`,
    );
    expect(field.textContent).toBe("Is the quay lit?");
    act(() => editor.commands.clearContent(true));
    await openBoard(elara);
  });

  // A tablet's turn that makes room for the panel beside the canvas, while
  // its sheet waits for the editor of a text, leaves the focus in the text.
  it("leaves the focus in the editor of a text as the window grows wide enough for the panel beside the canvas", async () => {
    const size = windowOf(800);
    playProject();
    renderApp(
      `/projects/${project.id}/boards/${harbour.id}?node=${id("nd", "B")}`,
      { session: testSession },
    );
    const canvas = await openBoard(harbour);
    await waitFor(() => expect(canvas.dataset.selected).toBe("1"));
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "Enter" });
    const editor = await screen.findByRole("form", {
      name: "The text of Wait",
    });
    const textbox = within(editor).getByRole("textbox", {
      name: "Text of Wait",
    });
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    await waitFor(() =>
      expect(lastMarks()).toMatchObject({ current: id("nd", "B") }),
    );
    expect(screen.queryByRole("dialog", { name: "Play" })).toBeNull();
    fireEvent.keyDown(canvas, { key: "Enter" });
    await waitFor(() => expect(document.activeElement).toBe(textbox));
    act(() => size.resize(1200));
    const panel = await screen.findByRole("region", { name: "Play" });
    expect(within(panel).getByText("You wait.")).toBeDefined();
    expect(document.activeElement).toBe(textbox);
  });

  // A read that the server refused says why, as that the account made too
  // many reads in a minute, and when Try again can read on.
  it("says why a read of the project failed, and reads on with Try again", async () => {
    const user = userEvent.setup();
    let limited = true;
    playProject(undefined, (operation) => {
      if (operation === "getComponent" && limited) {
        throw refused(429, { code: "rate_limited" }, { "Retry-After": "30" });
      }
    });
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    expect((await within(panel).findByRole("alert")).textContent).toBe(
      "Play mode could not read the project's draft. Too many requests. Try again in 30 seconds.",
    );
    limited = false;
    await user.click(within(panel).getByRole("button", { name: "Try again" }));
    await within(panel).findByText("Trust 1.");
  });

  // Play reads the project's content as it starts, and nothing for a step.
  // Verifies: FR-PLAY-01/AC1
  it("takes a step in the page, with no request to the server", async () => {
    const user = userEvent.setup();
    const calls = playProject();
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await waitFor(() =>
      expect(within(panel).getByText("Trust 1.")).toBeDefined(),
    );
    expect(contentReads(calls)).toContain("getComponent");
    const before = calls.mock.calls.length;
    await user.click(within(panel).getByRole("button", { name: "Wait here" }));
    await waitFor(() =>
      expect(within(panel).getByText("You wait.")).toBeDefined(),
    );
    expect(calls.mock.calls.slice(before)).toEqual([]);
    // The choice pressed went with the node that it left; the focus is on
    // the node that it took the flow to.
    expect(document.activeElement).toBe(
      within(panel).getByRole("heading", { name: "Wait" }),
    );
  });

  it("plays from a node from its context menu, and stops by Shift and P, giving the canvas the focus back", async () => {
    const user = userEvent.setup();
    playProject();
    renderApp(
      `/projects/${project.id}/boards/${harbour.id}?node=${id("nd", "B")}`,
      { session: testSession },
    );
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "F10", shiftKey: true });
    const menu = await screen.findByRole("menu");
    await user.click(
      within(menu).getByRole("menuitem", { name: "Play from here" }),
    );
    const panel = await screen.findByRole("region", { name: "Play" });
    await waitFor(() =>
      expect(within(panel).getByText("You wait.")).toBeDefined(),
    );
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "P", code: "KeyP", shiftKey: true });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Play" })).toBeNull(),
    );
    // The canvas draws its next frame without the marks.
    await waitFor(() => expect(lastMarks()).toBeUndefined());
  });

  it("lists a runtime error with where it is and its expression's source, and halts there", async () => {
    const user = userEvent.setup();
    playProject();
    renderApp(
      `/projects/${project.id}/boards/${harbour.id}?node=${id("nd", "D")}`,
      { session: testSession },
    );
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    const errors = await within(panel).findByRole("heading", {
      name: "1 runtime error",
    });
    const item = within(errors.parentElement as HTMLElement).getByRole(
      "listitem",
    );
    expect(item.textContent).toContain(
      "A division by zero. The expression gave its type's zero value.",
    );
    expect(item.textContent).toContain("gold = gold / 0");
    expect(
      within(item).getByRole("link", {
        name: "Ledger on Harbour, its on-enter script",
      }),
    ).toBeDefined();
    // It says each way on, Reset among them, rather than Restart alone,
    // which reads the draft anew; but no Step back, as play halted in the
    // start's step, which has none to step back from, and Step back is
    // disabled; nor does the inspector name it.
    expect(alerts(panel)).toContain(
      "Play stopped at a runtime error, as strict mode does. Reset or restart to play again.",
    );
    expect(
      within(panel).getByText(
        "Play is stopped at a runtime error: a value set here changes the text, but no choice, until you reset or restart.",
      ),
    ).toBeDefined();
    expect(
      (
        within(panel).getByRole("button", {
          name: "Step back",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    // What the projection stood in for, the script that does not compile.
    await user.click(
      within(panel).getByText(
        "Play mode stands in for 1 thing that a published snapshot cannot hold",
      ),
    );
    expect(
      within(panel).getByRole("link", {
        name: "The on-enter script of Broken on Harbour does not compile, so it does nothing.",
      }),
    ).toBeDefined();
  });

  it("says once the draft changed while it played, and restarts on the draft as it is", async () => {
    const user = userEvent.setup();
    playProject();
    const realtime = fakeRealtime();
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
      realtime,
    });
    const canvas = await openBoard(harbour);
    await waitFor(() => expect(realtime.subscribed(project.id)).toBe(true));
    act(() => realtime.hold(project.id));
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await waitFor(() =>
      expect(within(panel).getByText("Trust 1.")).toBeDefined(),
    );
    act(() =>
      realtime.send(
        project.id,
        [
          {
            type: "node.update",
            payload: {
              id: id("nd", "A"),
              title: "Pier",
              text: richText(text("Changed.")),
            },
          },
        ],
        [{ id: id("nd", "A"), rev: 2 }],
      ),
    );
    await waitFor(() =>
      expect(
        within(panel).getByText(
          "The draft has changed since play started. Restart to play it as it is now.",
        ),
      ).toBeDefined(),
    );
    // The current node is named as the page names it, as where an error or
    // a stand-in is, and its text is the snapshot's until Restart.
    expect(within(panel).getByRole("heading", { name: "Pier" })).toBeDefined();
    expect(within(panel).getByText("Trust 1.")).toBeDefined();
    await user.click(within(panel).getByRole("button", { name: "Restart" }));
    await waitFor(() =>
      expect(within(panel).getByText("Changed.")).toBeDefined(),
    );
    // Restart kept the focus in the panel, on the node that play started at.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(panel).getByRole("heading", { name: "Pier" }),
      ),
    );
  });

  // P plays from the one node selected, or with nothing selected from the
  // board's entry node, and not while a connection is selected.
  it("does not play by P while a connection is selected", async () => {
    playProject();
    renderApp(
      `/projects/${project.id}/boards/${harbour.id}?node=${id("nd", "A")}&connection=${id("cn", "1")}`,
      { session: testSession },
    );
    const canvas = await openBoard(harbour);
    await screen.findByRole("region", { name: "Connection" });
    expect(canvas.dataset.connection).toBe(id("cn", "1"));
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    expect(screen.queryByRole("region", { name: "Play" })).toBeNull();
    expect(screen.getByRole("region", { name: "Connection" })).toBeDefined();
  });
});

// The variable inspector, the author view of hidden choices, and the
// history, in play's panel (PRD FR-PLAY-02, FR-PLAY-03, FR-PLAY-04, plan
// note N79).
describe("play mode's state", () => {
  // startPlay plays the harbour from its entry node by P, in the account's
  // shortcuts, none unless it says others, and returns the panel once it
  // shows the entry node.
  async function startPlay(shortcuts: AccountBody["shortcuts"] = {}) {
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
      account: { ...testAccount, shortcuts },
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await waitFor(() =>
      expect(within(panel).getByText("Trust 1.")).toBeDefined(),
    );
    return panel;
  }

  // The labels of the choices' buttons, in their order.
  const choicesOf = (panel: HTMLElement) =>
    within(within(panel).getByRole("region", { name: "Choices" }))
      .getAllByRole("button")
      .map((b) => b.textContent);

  // Verifies: FR-PLAY-02/AC1, FR-PLAY-03/AC1, FR-PLAY-03/AC2
  it("sets a value in the inspector, which the choices read at once, and shows a hidden choice with the part of its condition that failed", async () => {
    const user = userEvent.setup();
    playProject();
    const panel = await startPlay();
    // Unticked, the hidden choice is not listed at all, as the runtime
    // offers it to no player.
    expect(choicesOf(panel)).toEqual(["Visit Elara", "Wait here"]);
    expect(within(panel).queryByText("Pay the toll")).toBeNull();
    await user.click(
      within(panel).getByRole("checkbox", { name: "Show hidden choices" }),
    );
    const hidden = within(panel).getByRole("region", {
      name: "1 hidden choice",
    });
    expect(within(hidden).getByText("Pay the toll")).toBeDefined();
    expect(within(hidden).getByText("Its condition is false:")).toBeDefined();
    expect(within(hidden).getAllByText("gold > 5")).toHaveLength(2);
    expect(within(hidden).getByText("gold is 3")).toBeDefined();
    // The choices that a player has are the same either way.
    expect(choicesOf(panel)).toEqual(["Visit Elara", "Wait here"]);
    const field = within(panel).getByRole("textbox", { name: "gold" });
    await user.clear(field);
    await user.type(field, "7{Enter}");
    await waitFor(() =>
      expect(choicesOf(panel)).toEqual([
        "Visit Elara",
        "Wait here",
        "Pay the toll",
      ]),
    );
    expect(within(panel).getByText("No choice here is hidden.")).toBeDefined();
    expect((field as HTMLInputElement).value).toBe("7");
    expect(document.activeElement).toBe(field);
  });

  // The field of a value that an ending's on-exit changed shows what it left,
  // which the ending's text does not (plan note N152): typed over with that
  // very value, the field does not change, so that React reports no typing.
  // Verifies: FR-PLAY-02/AC1
  it("sets by Enter the value that a field shows, typed over with the same, which an ending's text then shows", async () => {
    const user = userEvent.setup();
    playProject(undefined, undefined, (operation, input) => {
      const board = (input as { path?: Record<string, string> } | undefined)
        ?.path?.board_id;
      return operation === "listBoardNodes" && board === harbour.id
        ? {
            items: nodes
              .filter((n) => n.board_id === board)
              .map((n) =>
                n.id === id("nd", "A") ? { ...n, is_ending: true } : n,
              ),
            next_cursor: null,
          }
        : undefined;
    });
    const panel = await startPlay();
    const field = within(panel).getByRole("textbox", { name: "elara.trust" });
    expect((field as HTMLInputElement).value).toBe("2");
    await user.tripleClick(field);
    await user.keyboard("2{Enter}");
    expect(within(panel).getByText("Trust 2.")).toBeDefined();
    expect((field as HTMLInputElement).value).toBe("2");
    const history = within(panel).getByRole("region", { name: "History" });
    expect(within(history).getAllByText(/elara\.trust/)).toHaveLength(1);
    // Of a value that the text shows already, it sets nothing more.
    await user.keyboard("{Enter}");
    expect(within(history).getAllByText(/elara\.trust/)).toHaveLength(1);
  });

  // The account may give a command of the page Enter with Ctrl and Shift.
  it("leaves an Enter of a shortcut to the page in a number's field that holds nothing unset", async () => {
    const user = userEvent.setup();
    playProject();
    const panel = await startPlay({
      "play.step_back": [{ mod: true, shift: "held", key: "Enter" }],
    });
    await user.click(within(panel).getByRole("button", { name: "Wait here" }));
    expect(within(panel).getByText("You wait.")).toBeDefined();
    within(panel).getByRole("textbox", { name: "gold" }).focus();
    await user.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
    expect(within(panel).getByText("Trust 1.")).toBeDefined();
  });

  // Verifies: FR-PLAY-02/AC3
  it("takes no value that is none of the type, and says why", async () => {
    const user = userEvent.setup();
    playProject();
    const panel = await startPlay();
    const field = within(panel).getByRole("textbox", { name: "gold" });
    await user.clear(field);
    await user.type(field, "1.5{Enter}");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(
      within(panel).getByText("Enter a whole number, such as 3 or -12."),
    ).toBeDefined();
    // The flow did not take it: the toll's condition reads 3 still.
    await user.click(
      within(panel).getByRole("checkbox", { name: "Show hidden choices" }),
    );
    expect(within(panel).getByText("gold is 3")).toBeDefined();
    // Escape goes back to the value, and leaves the panel open.
    field.focus();
    await user.keyboard("{Escape}");
    expect((field as HTMLInputElement).value).toBe("3");
    expect(field.getAttribute("aria-invalid")).toBeNull();
    expect(screen.getByRole("region", { name: "Play" })).toBe(panel);
  });

  // Verifies: FR-PLAY-02/AC2
  it("marks the values that the last step changed, and filters them by name", async () => {
    const user = userEvent.setup();
    playProject();
    const panel = await startPlay();
    const values = within(panel).getByRole("region", { name: "Values" });
    const trustField = within(values).getByRole("textbox", {
      name: "elara.trust",
    });
    expect(trustField.getAttribute("aria-describedby")).not.toBeNull();
    const description = (f: HTMLElement) =>
      (f.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .map((d) => document.getElementById(d)?.textContent)
        .join(" ");
    expect(description(trustField)).not.toContain("Changed by the last step");
    await user.click(within(panel).getByRole("button", { name: "Wait here" }));
    await waitFor(() =>
      expect(within(panel).getByText("You wait.")).toBeDefined(),
    );
    // The quay's on-exit raised Elara's trust, and nothing else.
    const raised = within(values).getByRole("textbox", { name: "elara.trust" });
    expect((raised as HTMLInputElement).value).toBe("2");
    expect(description(raised)).toContain("Changed by the last step");
    expect(
      description(within(values).getByRole("textbox", { name: "gold" })),
    ).not.toContain("Changed by the last step");
    expect(within(values).getByText("Global variables")).toBeDefined();
    expect(
      within(values).getByText("Runtime attributes of Elara"),
    ).toBeDefined();
    await user.type(
      within(values).getByRole("searchbox", { name: "Filter the values" }),
      "trust",
    );
    expect(within(values).queryByRole("textbox", { name: "gold" })).toBeNull();
    expect(
      within(values).getByRole("textbox", { name: "elara.trust" }),
    ).toBeDefined();
    await user.type(
      within(values).getByRole("searchbox", { name: "Filter the values" }),
      "zzz",
    );
    expect(
      within(values).getByText("No value matches the filter."),
    ).toBeDefined();
  });

  // Verifies: FR-PLAY-04/AC1
  it("lists the history, steps back to the state before the last step, a value set by hand among it, and resets", async () => {
    const user = userEvent.setup();
    playProject();
    const panel = await startPlay();
    const stepBack = within(panel).getByRole("button", { name: "Step back" });
    expect((stepBack as HTMLButtonElement).disabled).toBe(true);
    const field = within(panel).getByRole("textbox", { name: "gold" });
    await user.clear(field);
    await user.type(field, "8{Enter}");
    await user.click(within(panel).getByRole("button", { name: "Wait here" }));
    await waitFor(() =>
      expect(within(panel).getByText("You wait.")).toBeDefined(),
    );
    const history = within(panel).getByRole("region", { name: "History" });
    const steps = () =>
      within(history)
        .getAllByRole("listitem")
        .filter((li) => li.parentElement?.tagName === "OL");
    expect(steps()).toHaveLength(2);
    expect(within(steps()[0]).getByText("Started")).toBeDefined();
    expect(
      within(steps()[0]).getByText("Came to Quay on Harbour"),
    ).toBeDefined();
    expect(within(steps()[0]).getByText("Set gold to 8 by hand")).toBeDefined();
    expect(within(steps()[1]).getByText("Chose “Wait here”")).toBeDefined();
    await user.click(stepBack);
    await waitFor(() =>
      expect(within(panel).getByText("Trust 1.")).toBeDefined(),
    );
    expect(steps()).toHaveLength(1);
    expect(
      (within(panel).getByRole("textbox", { name: "gold" }) as HTMLInputElement)
        .value,
    ).toBe("8");
    expect((stepBack as HTMLButtonElement).disabled).toBe(true);
    // The current node's heading has the focus after the step back, as
    // after a choice.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(panel).getByRole("heading", { name: "Quay" }),
      ),
    );
    await user.click(within(panel).getByRole("button", { name: "Reset" }));
    await waitFor(() =>
      expect(
        (
          within(panel).getByRole("textbox", {
            name: "gold",
          }) as HTMLInputElement
        ).value,
      ).toBe("3"),
    );
    expect(within(steps()[0]).queryByText("Set gold to 8 by hand")).toBeNull();
  });

  // Verifies: FR-PLAY-04/AC2
  it("copies the history as text for a bug report", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async (_: string) => {});
    vi.stubGlobal("isSecureContext", true);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    try {
      playProject();
      const panel = await startPlay();
      await user.click(
        within(panel).getByRole("button", { name: "Wait here" }),
      );
      await waitFor(() =>
        expect(within(panel).getByText("You wait.")).toBeDefined(),
      );
      await user.click(
        within(panel).getByRole("button", { name: "Copy as text" }),
      );
      await waitFor(() =>
        expect(
          within(panel).getByText("Copied the history as text."),
        ).toBeDefined(),
      );
      expect(writeText.mock.calls[0]?.[0]).toBe(
        [
          `Play history of ${project.name}`,
          "",
          "1. Started",
          "   Came to Quay on Harbour",
          "2. Chose “Wait here”",
          "   Came to Wait on Harbour",
          "   The flow ended here, at a dead end: no connection leads on.",
          "",
          "Values now:",
          "   Global variables",
          "      gold = 3",
          "   Runtime attributes of Elara",
          "      elara.trust = 2",
          "",
        ].join("\n"),
      );
    } finally {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  // A value set by hand that hides every choice of the current node leaves
  // the flow awaiting a choice of none, which the panel says under the
  // node, with how to go on, rather than showing nothing; a value set after
  // it offers the choice again.
  it("says why the flow offers no choice once a value set by hand hides every one", async () => {
    const user = userEvent.setup();
    playProject();
    renderApp(
      `/projects/${project.id}/boards/${harbour.id}?node=${id("nd", "G")}`,
      { session: testSession },
    );
    const canvas = await openBoard(harbour);
    await screen.findByRole("region", { name: "Gate" });
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("A gate.");
    expect(choicesOf(panel)).toEqual(["Go through"]);
    const field = within(panel).getByRole("textbox", { name: "gold" });
    await user.clear(field);
    await user.type(field, "9{Enter}");
    const none = await within(panel).findByText(
      /^No choice here holds with the values now/,
    );
    // Of the start's step, which has no step to step back from, it names
    // no Step back.
    expect(none.textContent).toBe(
      "No choice here holds with the values now, so the flow offers none. Set a value that a choice's condition needs, or reset; Show hidden choices says why each is hidden.",
    );
    expect(within(panel).queryByRole("region", { name: "Choices" })).toBeNull();
    // Said as it comes, as the focus stays in the field, and as the
    // current node's heading describes it.
    expect(none.closest('[role="status"]')).not.toBeNull();
    expect(
      within(panel)
        .getByRole("heading", { name: "Gate" })
        .getAttribute("aria-describedby"),
    ).toContain(none.id);
    await user.clear(field);
    await user.type(field, "1{Enter}");
    await waitFor(() => expect(choicesOf(panel)).toEqual(["Go through"]));
    expect(
      within(panel).queryByText(/^No choice here holds with the values now/),
    ).toBeNull();
  });

  // Once the flow has taken a step, Step back is a way on, which what the
  // panel says of a choice of none, the halt's alert, and the inspector
  // name; of the start's step, which has none to step back from, they do
  // not (above).
  it("names Step back as a way on from a choice of none and from a halt once there is a step to step back from", async () => {
    const user = userEvent.setup();
    playProject();
    renderApp(
      `/projects/${project.id}/boards/${harbour.id}?node=${id("nd", "K")}`,
      { session: testSession },
    );
    const canvas = await openBoard(harbour);
    await screen.findByRole("region", { name: "Desk" });
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("A desk.");
    await user.click(
      within(panel).getByRole("button", { name: "Walk to the gate" }),
    );
    await within(panel).findByText("A gate.");
    const field = within(panel).getByRole("textbox", { name: "gold" });
    await user.clear(field);
    await user.type(field, "9{Enter}");
    const none = await within(panel).findByText(
      /^No choice here holds with the values now/,
    );
    expect(none.textContent).toBe(
      "No choice here holds with the values now, so the flow offers none. Set a value that a choice's condition needs, or step back or reset; Show hidden choices says why each is hidden.",
    );
    const stepBack = within(panel).getByRole("button", {
      name: "Step back",
    }) as HTMLButtonElement;
    expect(stepBack.disabled).toBe(false);
    await user.click(stepBack);
    await within(panel).findByText("A desk.");
    await user.click(
      within(panel).getByRole("button", { name: "Open the ledger" }),
    );
    await waitFor(() =>
      expect(alerts(panel)).toContain(
        "Play stopped at a runtime error, as strict mode does. Step back, reset, or restart to play again.",
      ),
    );
    expect(
      within(panel).getByText(
        "Play is stopped at a runtime error: a value set here changes the text, but no choice, until you step back, reset, or restart.",
      ),
    ).toBeDefined();
    expect(
      (
        within(panel).getByRole("button", {
          name: "Step back",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  // Below 900 px the panel is a sheet, which Escape closes, stopping play;
  // in the inspector's filter and in its values' fields, Escape empties the
  // filter, as a search box's does, or goes back to the value, and never
  // closes the sheet, even with nothing to empty or to go back from, as
  // after a value set by Enter, while elsewhere in the sheet it closes it.
  it("empties the inspector's filter and goes back to a value with Escape on a sheet, and stops play by Escape only outside them", async () => {
    windowOf(800);
    const user = userEvent.setup();
    playProject();
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const sheet = await screen.findByRole("dialog", { name: "Play" });
    await within(sheet).findByText("Trust 1.");
    const filter = within(sheet).getByRole("searchbox", {
      name: "Filter the values",
    });
    await user.type(filter, "gold");
    expect(
      within(sheet).queryByRole("textbox", { name: "elara.trust" }),
    ).toBeNull();
    await user.keyboard("{Escape}");
    expect((filter as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("dialog", { name: "Play" })).toBe(sheet);
    expect(
      within(sheet).getByRole("textbox", { name: "elara.trust" }),
    ).toBeDefined();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Play" })).toBe(sheet);
    // A value set by Enter, and an Escape after it, which has nothing to go
    // back from.
    const field = within(sheet).getByRole("textbox", { name: "gold" });
    await user.clear(field);
    await user.type(field, "7{Enter}");
    await user.keyboard("{Escape}");
    expect((field as HTMLInputElement).value).toBe("7");
    expect(screen.getByRole("dialog", { name: "Play" })).toBe(sheet);
    within(sheet).getByRole("button", { name: "Reset" }).focus();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Play" })).toBeNull(),
    );
  });

  // A turn, as a choice, a step back, or a reset, discards what a value's
  // field holds unset, and why the field did not set it, so that the field
  // shows the value that the turn left, the step back's as it was before
  // the step among them.
  // Verifies: FR-PLAY-04/AC1
  it("discards what a value's field holds unset at a turn, and shows the value that the turn left", async () => {
    const user = userEvent.setup();
    playProject();
    const panel = await startPlay();
    const values = within(panel).getByRole("region", { name: "Values" });
    const trust = () =>
      within(values).getByRole("textbox", {
        name: "elara.trust",
      }) as HTMLInputElement;
    // unset types what is no int into the trust's field, which says so.
    const unset = async (text: string) => {
      await user.clear(trust());
      await user.type(trust(), `${text}{Enter}`);
      expect(trust().value).toBe(text);
      expect(trust().getAttribute("aria-invalid")).toBe("true");
    };
    await unset("x");
    // The quay's on-exit raises the trust, which the field shows.
    await user.click(within(panel).getByRole("button", { name: "Wait here" }));
    await waitFor(() =>
      expect(within(panel).getByText("You wait.")).toBeDefined(),
    );
    expect(trust().value).toBe("2");
    expect(trust().getAttribute("aria-invalid")).toBeNull();
    await unset("y");
    await user.click(within(panel).getByRole("button", { name: "Step back" }));
    await waitFor(() =>
      expect(within(panel).getByText("Trust 1.")).toBeDefined(),
    );
    expect(trust().value).toBe("1");
    expect(trust().getAttribute("aria-invalid")).toBeNull();
    await unset("z");
    await user.click(within(panel).getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(trust().value).toBe("1"));
    expect(trust().getAttribute("aria-invalid")).toBeNull();
    expect(
      within(values).queryByText("Enter a whole number, such as 3 or -12."),
    ).toBeNull();
  });

  // A key that an input method takes as it composes, as the Enter that ends
  // what was typed in Japanese or Chinese, or the Escape that cancels it, is
  // the input method's: a value's field neither sets what is typed nor goes
  // back to the value, which would lose it, the filter empties nothing, and
  // neither closes the sheet, of such a key as the event says it is, or as
  // Safari tells of one, once the composition has ended, by its keyCode
  // alone, 229.
  it("leaves the keys of an input method's composition to it in the inspector's fields on a sheet", async () => {
    windowOf(800);
    const user = userEvent.setup();
    playProject();
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const sheet = await screen.findByRole("dialog", { name: "Play" });
    await within(sheet).findByText("Trust 1.");
    const field = within(sheet).getByRole("textbox", { name: "gold" });
    await user.clear(field);
    await user.type(field, "7");
    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    fireEvent.keyDown(field, { key: "Enter", code: "Enter", keyCode: 229 });
    fireEvent.keyDown(field, { key: "Escape", isComposing: true });
    fireEvent.keyDown(field, { key: "Escape", code: "Escape", keyCode: 229 });
    expect((field as HTMLInputElement).value).toBe("7");
    expect(screen.getByRole("dialog", { name: "Play" })).toBe(sheet);
    // Nothing was set: the toll that 7 would afford is still hidden.
    expect(choicesOf(sheet)).toEqual(["Visit Elara", "Wait here"]);
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(choicesOf(sheet)).toEqual([
        "Visit Elara",
        "Wait here",
        "Pay the toll",
      ]),
    );
    const filter = within(sheet).getByRole("searchbox", {
      name: "Filter the values",
    });
    await user.type(filter, "gold");
    fireEvent.keyDown(filter, { key: "Escape", isComposing: true });
    fireEvent.keyDown(filter, { key: "Escape", code: "Escape", keyCode: 229 });
    expect((filter as HTMLInputElement).value).toBe("gold");
    expect(screen.getByRole("dialog", { name: "Play" })).toBe(sheet);
  });

  // The panel says that it copied the history until the history changes,
  // and not again once a step back gives back the very history that it
  // copied before the step; the inspector says how to go on of a flow that
  // a step ended, by a step back.
  it("says that it copied the history only until the history changes", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async (_: string) => {});
    vi.stubGlobal("isSecureContext", true);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    try {
      playProject();
      const panel = await startPlay();
      await user.click(
        within(panel).getByRole("button", { name: "Copy as text" }),
      );
      await waitFor(() =>
        expect(
          within(panel).getByText("Copied the history as text."),
        ).toBeDefined(),
      );
      await user.click(
        within(panel).getByRole("button", { name: "Wait here" }),
      );
      await waitFor(() =>
        expect(within(panel).getByText("You wait.")).toBeDefined(),
      );
      expect(
        within(panel).queryByText("Copied the history as text."),
      ).toBeNull();
      expect(
        within(panel).getByText(
          "The flow has ended: a value set here changes the text, but no choice. Step back to before the step that ended it.",
        ),
      ).toBeDefined();
      await user.click(
        within(panel).getByRole("button", { name: "Step back" }),
      );
      await waitFor(() =>
        expect(within(panel).getByText("Trust 1.")).toBeDefined(),
      );
      expect(
        within(panel).queryByText("Copied the history as text."),
      ).toBeNull();
    } finally {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  // A flow that ended in the start's step has no step to step back from,
  // which the inspector does not tell the author to take.
  it("says that the flow ended as play started, without a step back to take", async () => {
    playProject();
    renderApp(
      `/projects/${project.id}/boards/${harbour.id}?node=${id("nd", "B")}`,
      { session: testSession },
    );
    const canvas = await openBoard(harbour);
    await screen.findByRole("region", { name: "Wait" });
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("You wait.");
    expect(
      within(panel).getByText(
        "The flow ended as play started: a value set here changes the text, but no choice.",
      ),
    ).toBeDefined();
    expect(
      within(panel).queryByText(/Step back to before the step that ended it/),
    ).toBeNull();
    expect(
      (
        within(panel).getByRole("button", {
          name: "Step back",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});

// The saved play states of the project, as the fake server keeps them,
// which its list, its read, and its commands answer of.
function savedStates(initial: PlayStateBody[] = []) {
  const states = [...initial];
  let seq = 1;
  const answer = (operation: string, input: unknown): unknown => {
    switch (operation) {
      case "listPlayStates":
        return {
          items: states.map(
            ({ state: _, names: __, deleted_at: ___, ...summary }) => summary,
          ),
          next_cursor: null,
        };
      case "getPlayState": {
        const path = (input as { path: { play_state_id: string } }).path;
        return states.find((s) => s.id === path.play_state_id);
      }
      case "applyCommands": {
        const { commands } = (
          input as {
            body: {
              commands: {
                type: string;
                payload: PlayStateBody & { id: string };
              }[];
            };
          }
        ).body;
        for (const c of commands) {
          const i = states.findIndex((s) => s.id === c.payload.id);
          switch (c.type) {
            case "play_state.create":
              states.push({
                id: c.payload.id,
                project_id: project.id,
                name: c.payload.name,
                rev: 1,
                created_by: testSession.user_id,
                updated_by: testSession.user_id,
                created_at: at,
                updated_at: at,
                state: c.payload.state,
                names: c.payload.names,
                stubs: c.payload.stubs,
              });
              break;
            case "play_state.rename":
              states[i] = { ...states[i], name: c.payload.name };
              break;
            case "play_state.delete":
              states.splice(i, 1);
              break;
          }
        }
        seq++;
        return {
          status: "applied",
          seq,
          revisions: commands.map((c) => ({ id: c.payload.id, rev: 2 })),
          not_reconnected: [],
          undo: [],
        };
      }
    }
    return undefined;
  };
  return { states, answer };
}

/** Returns the commands of the batches that calls sent, without their IDs. */
function sentBatches(calls: ReturnType<typeof playProject>) {
  return calls.mock.calls
    .filter(([operation]) => operation === "applyCommands")
    .map(([, input]) =>
      (
        input as {
          body: {
            commands: { command_id: string; type: string; payload: unknown }[];
          };
        }
      ).body.commands.map(({ command_id: _, ...command }) => command),
    );
}

describe("saved play states", () => {
  // The flow at the end of Wait here, as play saved it, its trust raised
  // by the quay's on-exit, which Reset takes back, and the load brings
  // back, at the node where the flow ended.
  // Verifies: FR-PLAY-05/AC1
  it("saves the flow's state under a name, lists it, and loads it as play's start", async () => {
    const user = userEvent.setup();
    const saved = savedStates();
    const calls = playProject(undefined, undefined, saved.answer);
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    await within(panel).findByText(
      "The project has no saved states yet. Name the flow's state above to save it.",
    );
    await user.click(within(panel).getByRole("button", { name: "Wait here" }));
    await within(panel).findByText("You wait.");
    const name = within(panel).getByRole("textbox", {
      name: "Name of the state to save",
    });
    // A name of white space alone is none.
    await user.type(name, "   ");
    await user.click(within(panel).getByRole("button", { name: "Save state" }));
    expect(within(panel).getByText("Enter a name.")).toBeDefined();
    await user.clear(name);
    await user.type(name, " After the wait ");
    await user.click(within(panel).getByRole("button", { name: "Save state" }));
    await within(panel).findByText("Saved “After the wait”.");
    expect(sentBatches(calls)).toEqual([
      [
        {
          type: "play_state.create",
          payload: {
            id: expect.stringMatching(/^pst_/),
            name: "After the wait",
            state: expect.objectContaining({
              cursor: {
                boardId: harbour.id,
                nodeId: id("nd", "B"),
                phase: "ended",
              },
              attributes: { [elaraComponent.id]: { [trust.id]: 2 } },
              variables: { [gold.id]: 3 },
            }),
            names: {
              variables: { [gold.id]: "gold" },
              attributes: {
                [elaraComponent.id]: { [trust.id]: "elara.trust" },
              },
            },
            stubs: {},
          },
        },
      ],
    ]);
    expect((name as HTMLInputElement).value).toBe("");
    const item = await within(panel).findByText("After the wait");
    expect(item.closest("li")?.textContent).toContain("Last changed by you");
    await user.click(within(panel).getByRole("button", { name: "Reset" }));
    await within(panel).findByText("Trust 1.");
    await user.click(
      within(panel).getByRole("button", { name: "Load “After the wait”" }),
    );
    await within(panel).findByText("You wait.");
    expect(
      within(panel).getByText("Loaded “After the wait” as it was saved."),
    ).toBeDefined();
    const report = within(panel).getByRole("region", {
      name: "What loading the saved state kept",
    });
    expect(report.textContent).toContain(
      "Every value, and where the flow is, loaded as they were saved.",
    );
    // The load is a turn, after which the current node's heading has the
    // focus, as after a start.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(panel).getByRole("heading", { name: "Wait" }),
      ),
    );
    // The flow had ended where it was saved, which the state does not say
    // why of, and which the panel and the history's start say.
    expect(
      within(
        within(panel).getByRole("region", { name: "Where the flow is" }),
      ).getByText("The flow had ended here when the state was saved."),
    ).toBeDefined();
    // The history's start is the load.
    const history = within(panel).getByRole("region", {
      name: "History",
    }).textContent;
    expect(history).toContain("Loaded “After the wait”");
    expect(history).toContain(
      "The flow had ended here when the state was saved.",
    );
  });

  // A save that the server refuses keeps the name typed, under which it says
  // why, while the field holds it, and the rest of the refusal, of the state,
  // beside it; and a rename's refusal is said under the rename's field, not
  // the save's.
  // The project's host functions answer with what the inspector sets, which
  // the state keeps with it, and brings back as it loads.
  // Verifies: FR-EXPR-05/AC2
  it("saves what the author set each game function to answer with, and sets it again as the state loads", async () => {
    const user = userEvent.setup();
    const saved = savedStates();
    const calls = playProject(undefined, undefined, (operation, input) => {
      switch (operation) {
        case "getProject":
          return {
            ...project,
            functions: [
              { name: "has_boat", parameters: [], returns: "bool", pure: true },
              { name: "tide", parameters: [], returns: "int", pure: true },
            ],
          };
        case "listBoardConnections": {
          const board = (input as { path: { board_id: string } }).path.board_id;
          return board === harbour.id
            ? {
                items: connections
                  .filter((c) => c.board_id === board)
                  .map((c) =>
                    c.id === id("cn", "3")
                      ? {
                          ...c,
                          condition: expression("has_boat() and tide() > 1"),
                        }
                      : c,
                  ),
                next_cursor: null,
              }
            : undefined;
        }
      }
      return saved.answer(operation, input);
    });
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    const functions = within(panel).getByRole("region", {
      name: "Game functions",
    });
    expect(functions.textContent).toContain(
      "Every call of a function returns the value that you set here.",
    );
    const boat = within(functions).getByRole("checkbox", {
      name: "has_boat()",
    }) as HTMLInputElement;
    const tide = within(functions).getByRole("textbox", {
      name: "tide()",
    }) as HTMLInputElement;
    expect(boat.checked).toBe(false);
    expect(tide.value).toBe("0");
    expect(within(panel).queryByText("Pay the toll")).toBeNull();
    // The author view reads a stub as the condition did.
    await user.click(
      within(panel).getByRole("checkbox", { name: "Show hidden choices" }),
    );
    expect(within(panel).getByText("has_boat() is false")).toBeDefined();
    await user.click(boat);
    await user.clear(tide);
    await user.type(tide, "2{Enter}");
    await within(panel).findByRole("button", { name: "Pay the toll" });
    await user.type(
      within(panel).getByRole("textbox", { name: "Name of the state to save" }),
      "High tide",
    );
    await user.click(within(panel).getByRole("button", { name: "Save state" }));
    await within(panel).findByText("Saved “High tide”.");
    expect(sentBatches(calls)[0][0]).toMatchObject({
      type: "play_state.create",
      payload: { name: "High tide", stubs: { has_boat: true, tide: 2 } },
    });
    await user.click(boat);
    await waitFor(() =>
      expect(
        within(panel).queryByRole("button", { name: "Pay the toll" }),
      ).toBeNull(),
    );
    await user.click(
      within(panel).getByRole("button", { name: "Load “High tide”" }),
    );
    await within(panel).findByText("Loaded “High tide” as it was saved.");
    expect(
      within(panel).getByRole("button", { name: "Pay the toll" }),
    ).toBeDefined();
    expect(
      (
        within(panel).getByRole("checkbox", {
          name: "has_boat()",
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
  });

  it("keeps the name of a refused save, and says a refusal under the field of its own form", async () => {
    const user = userEvent.setup();
    const saved = savedStates();
    let refuse = false;
    let refusals = 0;
    playProject(undefined, undefined, (operation, input) => {
      if (operation === "applyCommands" && refuse) {
        refusals++;
        throw refused(422, {
          code: "validation_failed",
          details: {
            errors: [
              {
                location: "body.commands[0].payload.name",
                message: "has a control character",
              },
              // The save's state too, which no field of the form shows.
              ...(refusals === 1
                ? [
                    {
                      location: "body.commands[0].payload.state",
                      message: "takes too many bytes",
                    },
                  ]
                : []),
            ],
          },
        });
      }
      return saved.answer(operation, input);
    });
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    const name = within(panel).getByRole("textbox", {
      name: "Name of the state to save",
    });
    await user.type(name, "Quay");
    await user.click(within(panel).getByRole("button", { name: "Save state" }));
    await within(panel).findByRole("button", { name: "Rename “Quay”" });
    refuse = true;
    await user.type(name, "Storm");
    await user.click(within(panel).getByRole("button", { name: "Save state" }));
    await waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
    expect((name as HTMLInputElement).value).toBe("Storm");
    expect(within(panel).getByText("Has a control character.")).toBeDefined();
    expect(within(panel).getByText("Takes too many bytes.")).toBeDefined();
    // The refusal is of the name as it was sent, which the field says no
    // more once the name is changed, and again once it is that name.
    await user.type(name, "y");
    expect(name.getAttribute("aria-invalid")).not.toBe("true");
    await user.type(name, "{Backspace}");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    await user.click(
      within(panel).getByRole("button", { name: "Rename “Quay”" }),
    );
    const field = within(panel).getByRole("textbox", {
      name: "New name of “Quay”",
    });
    await user.clear(field);
    await user.type(field, "Harbour");
    await user.click(within(panel).getByRole("button", { name: "Rename" }));
    await waitFor(() =>
      expect(field.getAttribute("aria-invalid")).toBe("true"),
    );
    expect(name.getAttribute("aria-invalid")).not.toBe("true");
    expect(within(panel).getAllByText("Has a control character.")).toHaveLength(
      1,
    );
    expect(saved.states.map((s) => s.name)).toEqual(["Quay"]);
  });

  // A load whose read is answered once play has gone on, as by a choice, or
  // by a value set by hand, which is no turn, does nothing, rather than undo
  // it, and says so.
  it("does not load a state whose read is answered once play went on", async () => {
    const user = userEvent.setup();
    const saved = savedStates([
      {
        id: id("pst", "1"),
        project_id: project.id,
        name: "Romance path",
        rev: 1,
        created_by: "usr_other",
        updated_by: "usr_other",
        created_at: at,
        updated_at: at,
        state: {
          attributes: { [elaraComponent.id]: { [trust.id]: 4 } },
          cursor: {
            boardId: harbour.id,
            nodeId: id("nd", "A"),
            phase: "awaiting_choice",
          },
          projectId: project.id,
          schemaVersion: 1,
          stateVersion: 1,
          variables: { [gold.id]: 3 },
          visits: { [id("nd", "A")]: 1 },
        },
        names: {},
        stubs: {},
      },
    ]);
    // Each read of the state is answered once release is called.
    let release = () => {};
    playProject(undefined, undefined, (operation, input) =>
      operation === "getPlayState"
        ? new Promise<void>((resolve) => {
            release = resolve;
          }).then(() => saved.answer(operation, input))
        : saved.answer(operation, input),
    );
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    await user.click(
      await within(panel).findByRole("button", {
        name: "Load “Romance path”",
      }),
    );
    await user.click(within(panel).getByRole("button", { name: "Wait here" }));
    await within(panel).findByText("You wait.");
    await act(async () => release());
    await within(panel).findByText(
      "“Romance path” was not loaded, as play went on while it was read. Load it again to start there.",
    );
    expect(within(panel).getByText("You wait.")).toBeDefined();
    expect(
      within(panel).queryByRole("region", {
        name: "What loading the saved state kept",
      }),
    ).toBeNull();
    // A value set by hand while the state is read.
    const load = within(panel).getByRole("button", {
      name: "Load “Romance path”",
    }) as HTMLButtonElement;
    await user.click(load);
    const field = within(panel).getByRole("textbox", { name: "gold" });
    await user.clear(field);
    await user.type(field, "8{Enter}");
    await act(async () => release());
    await waitFor(() => expect(load.disabled).toBe(false));
    expect(
      (within(panel).getByRole("textbox", { name: "gold" }) as HTMLInputElement)
        .value,
    ).toBe("8");
    expect(
      within(panel).queryByRole("region", {
        name: "What loading the saved state kept",
      }),
    ).toBeNull();
    expect(
      within(panel).getByText(
        "“Romance path” was not loaded, as play went on while it was read. Load it again to start there.",
      ),
    ).toBeDefined();
  });

  // A viewer loads a saved state, of a variable deleted since, which the
  // report names as it was saved, but saves, renames, and deletes none.
  // Verifies: FR-PLAY-05/AC2
  it("loads a state of a deleted variable for a viewer, with what it dropped, and offers no change", async () => {
    const user = userEvent.setup();
    const gone = id("var", "9");
    const saved = savedStates([
      {
        id: id("pst", "1"),
        project_id: project.id,
        name: "Romance path",
        rev: 1,
        created_by: "usr_other",
        updated_by: "usr_other",
        created_at: at,
        updated_at: at,
        state: {
          attributes: { [elaraComponent.id]: { [trust.id]: 4 } },
          cursor: {
            boardId: harbour.id,
            nodeId: id("nd", "A"),
            phase: "awaiting_choice",
          },
          projectId: project.id,
          schemaVersion: 1,
          stateVersion: 1,
          variables: { [gold.id]: 3, [gone]: true },
          visits: { [id("nd", "A")]: 1 },
        },
        names: { variables: { [gold.id]: "gold", [gone]: "rumours" } },
        stubs: {},
      },
    ]);
    playProject(undefined, undefined, (operation, input) =>
      operation === "getProject"
        ? { ...project, role: "viewer" }
        : saved.answer(operation, input),
    );
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    const item = (await within(panel).findByText("Romance path")).closest("li");
    expect(item?.textContent).not.toContain("by you");
    expect(
      within(panel).queryByRole("textbox", {
        name: "Name of the state to save",
      }),
    ).toBeNull();
    for (const label of ["Replace", "Rename", "Delete"]) {
      expect(
        within(panel).queryByRole("button", {
          name: `${label} “Romance path”`,
        }),
      ).toBeNull();
    }
    await user.click(
      within(panel).getByRole("button", { name: "Load “Romance path”" }),
    );
    await within(panel).findByText("Trust 4.");
    const report = within(panel).getByRole("region", {
      name: "What loading the saved state kept",
    });
    expect(report.textContent).toContain(
      "rumours is no longer a variable or a runtime attribute of the project, so its saved value was dropped.",
    );
    expect(
      within(panel).getByText(
        "Loaded “Romance path”: 1 thing could not be kept as it was saved, which play lists above where the flow is.",
      ),
    ).toBeDefined();
  });

  // Each change is a command of the page's history, which expects the
  // revision that the list read.
  it("renames and deletes a saved state, each a command that expects its revision", async () => {
    const user = userEvent.setup();
    const saved = savedStates();
    const calls = playProject(undefined, undefined, saved.answer);
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    await user.type(
      within(panel).getByRole("textbox", { name: "Name of the state to save" }),
      "Quay",
    );
    await user.click(within(panel).getByRole("button", { name: "Save state" }));
    await within(panel).findByRole("button", { name: "Rename “Quay”" });
    const pst = saved.states[0].id;
    await user.click(
      within(panel).getByRole("button", { name: "Rename “Quay”" }),
    );
    const field = within(panel).getByRole("textbox", {
      name: "New name of “Quay”",
    });
    expect(document.activeElement).toBe(field);
    // Escape cancels the rename, and leaves play playing.
    await user.keyboard("{Escape}");
    expect(screen.getByRole("region", { name: "Play" })).toBeDefined();
    await user.click(
      within(panel).getByRole("button", { name: "Rename “Quay”" }),
    );
    await user.clear(
      within(panel).getByRole("textbox", { name: "New name of “Quay”" }),
    );
    await user.type(
      within(panel).getByRole("textbox", { name: "New name of “Quay”" }),
      "At the quay",
    );
    await user.click(within(panel).getByRole("button", { name: "Rename" }));
    await within(panel).findByText("Renamed “Quay” to “At the quay”.");
    await user.click(
      await within(panel).findByRole("button", {
        name: "Delete “At the quay”",
      }),
    );
    await within(panel).findByText(
      "Deleted “At the quay”. Undo brings it back.",
    );
    expect(sentBatches(calls).slice(1)).toEqual([
      [
        {
          type: "play_state.rename",
          payload: { id: pst, name: "At the quay" },
          expected_rev: { [pst]: 1 },
        },
      ],
      [
        {
          type: "play_state.delete",
          payload: { id: pst },
          expected_rev: { [pst]: 2 },
        },
      ],
    ]);
    await within(panel).findByText(
      "The project has no saved states yet. Name the flow's state above to save it.",
    );
  });

  // A rename expects the revision that the state had once its field opened,
  // so that another session's rename meanwhile, which the list shows as it
  // reads it again, is refused rather than written over unasked (PRD
  // §7.10), after which the list is read again, and the rename pressed
  // again expects the revision that it has then; while the rename is under
  // way, neither Cancel nor Escape takes away its field, under which a
  // refusal of its name is said.
  it("refuses a rename over another session's rename made since its field opened, and keeps the field while the rename is under way", async () => {
    const user = userEvent.setup();
    const pst = id("pst", "1");
    const saved = savedStates([
      {
        id: pst,
        project_id: project.id,
        name: "After act 1",
        rev: 1,
        created_by: "usr_other",
        updated_by: "usr_other",
        created_at: at,
        updated_at: at,
        state: {
          attributes: {},
          projectId: project.id,
          schemaVersion: 1,
          stateVersion: 1,
          variables: {},
          visits: {},
        },
        names: {},
        stubs: {},
      },
    ]);
    // The first rename is answered once refuse is called, with the
    // server's refusal for the revision that the other session's left.
    let refuse = () => {};
    let renames = 0;
    const calls = playProject(undefined, undefined, (operation, input) => {
      if (operation === "applyCommands" && renames++ === 0) {
        return new Promise((_, reject) => {
          refuse = () =>
            reject(
              refused(409, {
                code: "revision_conflict",
                message: "Someone else changed it meanwhile.",
                details: {
                  conflicts: [
                    {
                      command: 0,
                      command_id: "00000000-0000-7000-8000-000000000001",
                      type: "play_state.rename",
                      id: pst,
                      expected_rev: 1,
                      exists: true,
                      current_rev: 2,
                    },
                  ],
                  states: { [pst]: saved.states[0] },
                },
              }),
            );
        });
      }
      return saved.answer(operation, input);
    });
    const realtime = fakeRealtime();
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
      realtime,
    });
    const canvas = await openBoard(harbour);
    await waitFor(() => expect(realtime.subscribed(project.id)).toBe(true));
    act(() => realtime.hold(project.id));
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    await user.click(
      await within(panel).findByRole("button", {
        name: "Rename “After act 1”",
      }),
    );
    const field = within(panel).getByRole("textbox", {
      name: "New name of “After act 1”",
    });
    await user.clear(field);
    await user.type(field, "Storm");
    saved.states[0] = { ...saved.states[0], name: "Romance path", rev: 2 };
    act(() =>
      realtime.send(
        project.id,
        [
          {
            type: "play_state.rename",
            payload: { id: pst, name: "Romance path" },
          },
        ],
        [{ id: pst, rev: 2 }],
      ),
    );
    await within(panel).findByRole("textbox", {
      name: "New name of “Romance path”",
    });
    await user.click(within(panel).getByRole("button", { name: "Rename" }));
    const cancel = within(panel).getByRole("button", {
      name: "Cancel",
    }) as HTMLButtonElement;
    await waitFor(() => expect(cancel.disabled).toBe(true));
    fireEvent.keyDown(field, { key: "Escape" });
    expect(field.isConnected).toBe(true);
    await act(async () => refuse());
    await within(panel).findByText("Someone else changed it meanwhile.");
    expect(field.isConnected).toBe(true);
    expect((field as HTMLInputElement).value).toBe("Storm");
    await user.click(within(panel).getByRole("button", { name: "Rename" }));
    await within(panel).findByText("Renamed “Romance path” to “Storm”.");
    expect(
      sentBatches(calls).map((batch) =>
        batch.map((c) => (c as { expected_rev?: unknown }).expected_rev),
      ),
    ).toEqual([[{ [pst]: 1 }], [{ [pst]: 2 }]]);
  });

  // A load that leaves the flow on another board, whose page the board's
  // page follows the flow to, says what it kept in that page's section's
  // status, as the page that loaded it goes.
  it("says a load's status on the page of the board that the load left the flow on", async () => {
    const user = userEvent.setup();
    const saved = savedStates([
      {
        id: id("pst", "1"),
        project_id: project.id,
        name: "At the meeting",
        rev: 1,
        created_by: "usr_other",
        updated_by: "usr_other",
        created_at: at,
        updated_at: at,
        state: {
          attributes: { [elaraComponent.id]: { [trust.id]: 2 } },
          cursor: { boardId: elara.id, nodeId: id("nd", "E"), phase: "ended" },
          projectId: project.id,
          schemaVersion: 1,
          stateVersion: 1,
          variables: { [gold.id]: 3 },
          visits: { [id("nd", "A")]: 1, [id("nd", "E")]: 1 },
        },
        names: {},
        stubs: {},
      },
    ]);
    playProject(undefined, undefined, saved.answer);
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    await user.click(
      await within(panel).findByRole("button", {
        name: "Load “At the meeting”",
      }),
    );
    await openBoard(elara);
    const there = await screen.findByRole("region", { name: "Play" });
    await within(there).findByText("Elara trusts you 2.");
    expect(panel.isConnected).toBe(false);
    await within(there).findByText("Loaded “At the meeting” as it was saved.");
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(there).getByRole("heading", { name: "Meeting" }),
      ),
    );
  });

  // A deletion gives the section's heading the focus that its button had,
  // once it is done, as the button goes with the state, but not from where
  // the user has put the focus while it was under way, as on the canvas,
  // whose keys would else go to the heading (plan note N80).
  it("gives the saved states' heading the focus after a deletion, but not from where the user put it while the deletion was under way", async () => {
    const user = userEvent.setup();
    const state = (n: string, name: string): PlayStateBody => ({
      id: id("pst", n),
      project_id: project.id,
      name,
      rev: 1,
      created_by: "usr_other",
      updated_by: "usr_other",
      created_at: at,
      updated_at: at,
      state: {
        attributes: {},
        projectId: project.id,
        schemaVersion: 1,
        stateVersion: 1,
        variables: {},
        visits: {},
      },
      names: {},
      stubs: {},
    });
    const saved = savedStates([
      state("1", "Romance path"),
      state("2", "Storm"),
    ]);
    // The first deletion is answered once release is called.
    let release = () => {};
    let batches = 0;
    playProject(undefined, undefined, (operation, input) =>
      operation === "applyCommands" && batches++ === 0
        ? new Promise<void>((resolve) => {
            release = resolve;
          }).then(() => saved.answer(operation, input))
        : saved.answer(operation, input),
    );
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    await user.click(
      await within(panel).findByRole("button", {
        name: "Delete “Romance path”",
      }),
    );
    act(() => canvas.focus());
    await act(async () => release());
    await within(panel).findByText(
      "Deleted “Romance path”. Undo brings it back.",
    );
    await waitFor(() =>
      expect(
        within(panel).queryByRole("button", { name: "Load “Romance path”" }),
      ).toBeNull(),
    );
    expect(document.activeElement).toBe(canvas);
    await user.click(
      within(panel).getByRole("button", { name: "Delete “Storm”" }),
    );
    await within(panel).findByText("Deleted “Storm”. Undo brings it back.");
    expect(document.activeElement).toBe(
      within(panel).getByRole("heading", { name: "Saved states" }),
    );
  });

  // Another session's deletion of the state whose Load has the focus takes
  // the button away, which leaves the focus where the browser leaves it,
  // nowhere, as the page's content has it then (focusIsNowhere), rather than
  // give it to the section's heading, which the section's own presses alone
  // do (plan note N80).
  it("leaves the focus where the browser leaves it once another session deleted the state whose button had it", async () => {
    const pst = id("pst", "1");
    const saved = savedStates([
      {
        id: pst,
        project_id: project.id,
        name: "Romance path",
        rev: 1,
        created_by: "usr_other",
        updated_by: "usr_other",
        created_at: at,
        updated_at: at,
        state: {
          attributes: {},
          projectId: project.id,
          schemaVersion: 1,
          stateVersion: 1,
          variables: {},
          visits: {},
        },
        names: {},
        stubs: {},
      },
    ]);
    playProject(undefined, undefined, saved.answer);
    const realtime = fakeRealtime();
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
      realtime,
    });
    const canvas = await openBoard(harbour);
    await waitFor(() => expect(realtime.subscribed(project.id)).toBe(true));
    act(() => realtime.hold(project.id));
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    const load = await within(panel).findByRole("button", {
      name: "Load “Romance path”",
    });
    act(() => load.focus());
    saved.states.splice(0, 1);
    act(() =>
      realtime.send(
        project.id,
        [{ type: "play_state.delete", payload: { id: pst } }],
        [{ id: pst, rev: 2 }],
      ),
    );
    await within(panel).findByText(
      "The project has no saved states yet. Name the flow's state above to save it.",
    );
    expect(document.activeElement).not.toBe(
      within(panel).getByRole("heading", { name: "Saved states" }),
    );
    expect(focusIsNowhere(document)).toBe(true);
  });

  // A read of the list again that fails, as once another session saved a
  // state, says why beside the states that the list read last, with Try
  // again, rather than take them away, with a rename under way, whose field
  // keeps what was typed in it, and the focus; Try again reads the list.
  it("keeps the list, and a rename under way, once a read of the list again fails, and reads it by Try again", async () => {
    const user = userEvent.setup();
    const state = (n: string, name: string): PlayStateBody => ({
      id: id("pst", n),
      project_id: project.id,
      name,
      rev: 1,
      created_by: "usr_other",
      updated_by: "usr_other",
      created_at: at,
      updated_at: at,
      state: {
        attributes: {},
        projectId: project.id,
        schemaVersion: 1,
        stateVersion: 1,
        variables: {},
        visits: {},
      },
      names: {},
      stubs: {},
    });
    const saved = savedStates([state("1", "After act 1")]);
    let failing = false;
    playProject(undefined, undefined, (operation, input) =>
      operation === "listPlayStates" && failing
        ? Promise.reject(
            refused(429, { code: "rate_limited", message: "Slow down." }),
          )
        : saved.answer(operation, input),
    );
    const realtime = fakeRealtime();
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
      realtime,
    });
    const canvas = await openBoard(harbour);
    await waitFor(() => expect(realtime.subscribed(project.id)).toBe(true));
    act(() => realtime.hold(project.id));
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    await user.click(
      await within(panel).findByRole("button", {
        name: "Rename “After act 1”",
      }),
    );
    const field = within(panel).getByRole("textbox", {
      name: "New name of “After act 1”",
    });
    await user.clear(field);
    await user.type(field, "Storm");
    failing = true;
    const other = state("2", "Romance path");
    saved.states.push(other);
    act(() =>
      realtime.send(
        project.id,
        [
          {
            type: "play_state.create",
            payload: { id: other.id, name: other.name },
          },
        ],
        [{ id: other.id, rev: 1 }],
      ),
    );
    await waitFor(() =>
      expect(alerts(panel)).toContain("The saved states could not be read."),
    );
    expect(field.isConnected).toBe(true);
    expect((field as HTMLInputElement).value).toBe("Storm");
    expect(document.activeElement).toBe(field);
    expect(within(panel).queryByText("Romance path")).toBeNull();
    failing = false;
    await user.click(within(panel).getByRole("button", { name: "Try again" }));
    await within(panel).findByText("Romance path");
    expect(alerts(panel)).not.toContain("The saved states could not be read.");
    expect(field.isConnected).toBe(true);
    expect((field as HTMLInputElement).value).toBe("Storm");
  });

  // While the page cannot reach the server, as once a try got no answer,
  // the list is hidden rather than taken away, and a rename under way comes
  // back with the name typed once a try is answered (DocumentState.holding).
  it("keeps a rename under way, with the name typed, while the page cannot reach the server after a try that got no answer, until one is answered", async () => {
    globalThis.indexedDB = new IDBFactory();
    const user = userEvent.setup();
    const saved = savedStates([
      {
        id: id("pst", "1"),
        project_id: project.id,
        name: "After act 1",
        rev: 1,
        created_by: "usr_other",
        updated_by: "usr_other",
        created_at: at,
        updated_at: at,
        state: {
          attributes: {},
          projectId: project.id,
          schemaVersion: 1,
          stateVersion: 1,
          variables: {},
          visits: {},
        },
        names: {},
        stubs: {},
      },
    ]);
    // Every try gets no answer while unanswered is set: the queue tries
    // again on a timer of its own, whose first wait, with full jitter, may
    // be no wait at all (backoff), so a server that answered the next try
    // would let the page reach it again before it ever said that it could
    // not.
    let unanswered = false;
    playProject(undefined, undefined, (operation, input) => {
      if (operation === "applyCommands" && unanswered) {
        throw new NetworkError(new TypeError("Failed to fetch"));
      }
      return saved.answer(operation, input);
    });
    const { documents } = renderApp(
      `/projects/${project.id}/boards/${harbour.id}`,
      { session: testSession, offline: { online: () => true } },
    );
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    await user.click(
      await within(panel).findByRole("button", {
        name: "Rename “After act 1”",
      }),
    );
    const field = within(panel).getByRole("textbox", {
      name: "New name of “After act 1”",
    });
    await user.clear(field);
    await user.type(field, "Storm");
    // A change of the board's gets no answer, which the device's queue keeps.
    unanswered = true;
    await act(() =>
      documents.get(project.id).send([
        {
          type: "board.rename",
          payload: { id: harbour.id, name: "Quay" },
          expected_rev: { [harbour.id]: harbour.rev },
        },
      ]),
    );
    await within(panel).findByText(
      "The saved states need the server, which this device cannot reach now. Play runs on the project all the same.",
    );
    // The next try is answered.
    unanswered = false;
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() =>
      expect(
        within(panel).queryByText(/The saved states need a connection/),
      ).toBeNull(),
    );
    expect(
      within(panel).getByRole("textbox", { name: "New name of “After act 1”" }),
    ).toBe(field);
    expect((field as HTMLInputElement).value).toBe("Storm");
  });

  // A fault of the app's as a state loads, rather than the runtime's refusal
  // of a state that it does not load, is said as one, which the error console
  // records, rather than as a state that could not be loaded.
  it("says a fault of the app's as a state loads as one, which the error console records", async () => {
    const user = userEvent.setup();
    const saved = savedStates([
      {
        id: id("pst", "1"),
        project_id: project.id,
        name: "Romance path",
        rev: 1,
        created_by: "usr_other",
        updated_by: "usr_other",
        created_at: at,
        updated_at: at,
        state: {
          attributes: {},
          projectId: project.id,
          schemaVersion: 1,
          stateVersion: 1,
          variables: {},
          visits: {},
        },
        names: {},
        stubs: {},
      },
    ]);
    playProject(undefined, undefined, saved.answer);
    const { log } = renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    const fault = vi
      .spyOn(PlaySession.prototype, "load")
      .mockImplementation(() => {
        throw new TypeError("a fault");
      });
    onTestFinished(() => fault.mockRestore());
    await user.click(
      await within(panel).findByRole("button", {
        name: "Load “Romance path”",
      }),
    );
    await waitFor(() =>
      expect(alerts(panel)).toContain(
        "Something went wrong. The error console has the details.",
      ),
    );
    expect(alerts(panel)).not.toContain("could not be loaded");
    expect(log.entries()).toMatchObject([{ message: "a fault" }]);
  });

  // A rename whose state another session deletes ends with its field, whose
  // focus is then where the browser leaves it, nowhere (focusIsNowhere), so
  // that the undo of the deletion brings the state back with its buttons,
  // rather than with the rename's field open again, taking the focus from
  // where the user has put it since.
  it("ends a rename whose state another session deleted, so that its field does not open again, taking the focus, as the state comes back", async () => {
    const user = userEvent.setup();
    const pst = id("pst", "1");
    const saved = savedStates([
      {
        id: pst,
        project_id: project.id,
        name: "Romance path",
        rev: 1,
        created_by: "usr_other",
        updated_by: "usr_other",
        created_at: at,
        updated_at: at,
        state: {
          attributes: {},
          projectId: project.id,
          schemaVersion: 1,
          stateVersion: 1,
          variables: {},
          visits: {},
        },
        names: {},
        stubs: {},
      },
    ]);
    playProject(undefined, undefined, saved.answer);
    const realtime = fakeRealtime();
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
      realtime,
    });
    const canvas = await openBoard(harbour);
    await waitFor(() => expect(realtime.subscribed(project.id)).toBe(true));
    act(() => realtime.hold(project.id));
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    await user.click(
      await within(panel).findByRole("button", {
        name: "Rename “Romance path”",
      }),
    );
    expect(document.activeElement).toBe(
      within(panel).getByRole("textbox", {
        name: "New name of “Romance path”",
      }),
    );
    const [state] = saved.states.splice(0, 1);
    act(() =>
      realtime.send(
        project.id,
        [{ type: "play_state.delete", payload: { id: pst } }],
        [{ id: pst, rev: 2 }],
      ),
    );
    await within(panel).findByText(
      "The project has no saved states yet. Name the flow's state above to save it.",
    );
    expect(focusIsNowhere(document)).toBe(true);
    act(() => canvas.focus());
    saved.states.push({ ...state, rev: 3 });
    act(() =>
      realtime.send(
        project.id,
        [{ type: "play_state.restore", payload: { id: pst } }],
        [{ id: pst, rev: 3 }],
      ),
    );
    await within(panel).findByRole("button", {
      name: "Rename “Romance path”",
    });
    expect(
      within(panel).queryByRole("textbox", {
        name: "New name of “Romance path”",
      }),
    ).toBeNull();
    expect(document.activeElement).toBe(canvas);
  });

  // A load of a state that another session deleted while the page did not
  // hear of it, as while its channel was down, is refused, which the
  // section says, after which it reads the list again, which no longer
  // holds the state, rather than offer its buttons, each refused alike.
  it("reads the list again once the server refuses a press, as a load of a state that another session deleted unheard", async () => {
    const user = userEvent.setup();
    const pst = id("pst", "1");
    const saved = savedStates([
      {
        id: pst,
        project_id: project.id,
        name: "Romance path",
        rev: 1,
        created_by: "usr_other",
        updated_by: "usr_other",
        created_at: at,
        updated_at: at,
        state: {
          attributes: {},
          projectId: project.id,
          schemaVersion: 1,
          stateVersion: 1,
          variables: {},
          visits: {},
        },
        names: {},
        stubs: {},
      },
    ]);
    playProject(undefined, undefined, (operation, input) =>
      operation === "getPlayState" && saved.states.length === 0
        ? Promise.reject(
            refused(404, {
              code: "not_found",
              message: "There is no such play state.",
            }),
          )
        : saved.answer(operation, input),
    );
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    const load = await within(panel).findByRole("button", {
      name: "Load “Romance path”",
    });
    saved.states.splice(0, 1);
    await user.click(load);
    await within(panel).findByText(
      "The project has no saved states yet. Name the flow's state above to save it.",
    );
    expect(alerts(panel)).toContain("There is no such play state.");
  });

  // On a sheet, Escape in the saved states empties the name or cancels a
  // rename, after which the section's heading has the focus that the
  // rename's field or its Cancel had, and none there, as one pressed once
  // more than there was to empty or to cancel, closes the sheet, which would
  // stop play, as none in the inspector does; each state's buttons, named
  // by its name alone, are described by when it last changed, which tells
  // two of a name apart.
  it("keeps the play sheet open by Escape in the saved states, and gives their heading the focus once a rename is cancelled", async () => {
    windowOf(800);
    const user = userEvent.setup();
    playProject(undefined, undefined, savedStates().answer);
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const sheet = await screen.findByRole("dialog", { name: "Play" });
    await within(sheet).findByText("Trust 1.");
    const name = within(sheet).getByRole("textbox", {
      name: "Name of the state to save",
    });
    await user.type(name, "Quay");
    await user.keyboard("{Escape}");
    expect((name as HTMLInputElement).value).toBe("");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Play" })).toBe(sheet);
    await user.type(name, "Quay{Enter}");
    const rename = await within(sheet).findByRole("button", {
      name: "Rename “Quay”",
      description: /^Last changed by you, /,
    });
    expect(
      within(sheet).getByRole("button", {
        name: "Load “Quay”",
        description: /^Last changed by you, /,
      }),
    ).toBeDefined();
    const heading = within(sheet).getByRole("heading", {
      name: "Saved states",
    });
    await user.click(rename);
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(heading);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Play" })).toBe(sheet);
    await user.click(
      within(sheet).getByRole("button", { name: "Rename “Quay”" }),
    );
    await user.click(within(sheet).getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(heading);
    // Outside the section, Escape closes the sheet, which stops play.
    within(sheet).getByRole("button", { name: "Reset" }).focus();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Play" })).toBeNull(),
    );
  });

  // The palette's commands of the saved states go to what the panel shows,
  // while the page shows it, rather than to nothing while the inspector is
  // open in its place (plan note N78).
  it("goes to the saved states from the palette while the page shows the panel, and not while the inspector is open in its place", async () => {
    windowOf(1200);
    const user = userEvent.setup();
    playProject(undefined, undefined, savedStates().answer);
    renderApp(`/projects/${project.id}/boards/${harbour.id}`, {
      session: testSession,
    });
    const canvas = await openBoard(harbour);
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "p", code: "KeyP" });
    const panel = await screen.findByRole("region", { name: "Play" });
    await within(panel).findByText("Trust 1.");
    // saving opens the palette from the canvas, and returns its option of
    // Save play state.
    const saving = async () => {
      canvas.focus();
      await user.keyboard("{Control>}k{/Control}");
      const palette = await screen.findByRole("dialog", { name: "Commands" });
      await user.type(within(palette).getByRole("combobox"), "saved play");
      const options = within(palette).getAllByRole("option");
      const disabled = Object.fromEntries(
        options.map((o) => [
          o.dataset.command,
          o.getAttribute("aria-disabled") === "true",
        ]),
      );
      return {
        option: options.find((o) => o.dataset.command === "play.save_state"),
        disabled,
      };
    };
    const edit = screen.getByRole("group", { name: "Edit the board" });
    await user.click(within(edit).getByRole("button", { name: "Inspector" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Play" })).toBeNull(),
    );
    const hidden = await saving();
    expect(hidden.disabled["play.save_state"]).toBe(true);
    expect(hidden.disabled["play.saved_states"]).toBe(true);
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Commands" })).toBeNull(),
    );
    await user.click(within(edit).getByRole("button", { name: "Inspector" }));
    const shown = await screen.findByRole("region", { name: "Play" });
    const { option, disabled } = await saving();
    expect(disabled["play.save_state"]).toBe(false);
    expect(disabled["play.saved_states"]).toBe(false);
    await user.click(option as HTMLElement);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(shown).getByRole("textbox", {
          name: "Name of the state to save",
        }),
      ),
    );
  });
});
