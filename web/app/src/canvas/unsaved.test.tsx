import type {
  Annotation,
  Board,
  BranchOutput,
  Connection,
  Node,
  RichTextDoc,
  SignedInBody,
} from "@storycreep/shared/api";
import { MAX_CHARS } from "@storycreep/shared/richtext";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { sessionQuery } from "../api";
import { keepDraft } from "../document/drafts";
import type { Command } from "../document/store";
import { renderApp, testSession } from "../test/app";
import { testAnnotation, testConnection, testNode } from "../test/canvas";
import "../test/editor";
import { fakeApi, refused, startPage, testProject } from "../test/fake";
import { fakeRealtime } from "../test/realtime";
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

// jsdom lays nothing out: the canvas is 800 by 600, from the window's corner.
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
  vi.unstubAllGlobals();
});

const at = "2026-11-01T10:00:00Z";

function testBoard(id: string, name: string): Board {
  return {
    id,
    project_id: testProject.id,
    name,
    slug: name.toLowerCase(),
    description: "",
    color: "none",
    order: "V",
    rev: 3,
    created_at: at,
    updated_at: at,
  };
}

const output: BranchOutput = {
  id: "bo_if",
  node_id: "nd_fork",
  kind: "if",
  order: "V",
  condition: { source: "true", is_valid: true },
  rev: 1,
  created_at: at,
  updated_at: at,
};

/** The nodes, the connection, and the note of the board, each of a name of its own. */
const quay = testNode("nd_quay", 0, 0, { title: "Quay" });
const dock = testNode("nd_dock", 400, 0, { title: "Dock" });
const fork = testNode("nd_fork", 0, 400, {
  type: "branch",
  title: "Fork",
  outputs: [output],
});
const onward = testNode("nd_onward", 400, 400, {
  type: "jumper",
  title: "Onward",
});
const path = testConnection("cn_path", "nd_quay", "nd_dock");
const note = testAnnotation(
  "ann_note",
  "note",
  [0, 800, 240, 160],
  "Is the light on?",
);

type Sent = { type: string; payload: unknown; expected_rev?: unknown }[];

/**
 * Answers the pages of the project's boards, Harbour, of what is above, and
 * Lighthouse, of one node, and applies each batch that a page sends, which
 * leaves what it names at its next revision, but for those that reply
 * answers, by their index.
 */
function pages(
  reply: (index: number, applied: () => unknown) => unknown = () => undefined,
) {
  let seq = testProject.seq;
  let sent = 0;
  let { text } = note;
  const revs = new Map<string, number>();
  return fakeApi((operation, input) => {
    const board = (input as { path?: { board_id?: string } }).path?.board_id;
    const list = (items: unknown[]) => ({ items, next_cursor: null });
    switch (operation) {
      case "getProject":
        return { ...testProject, seq };
      case "listFolders":
      case "listComponentTypes":
      case "listComponents":
      case "listVariables":
      case "listNodeReferrers":
        return list([]);
      case "listBoards":
        return list([
          testBoard("bd_a", "Harbour"),
          testBoard("bd_b", "Lighthouse"),
        ]);
      case "listBoardNodes":
        return list(
          board === "bd_a"
            ? [quay, dock, fork, onward]
            : [testNode("nd_lamp", 0, 0, { title: "Lamp", board_id: "bd_b" })],
        );
      case "listBoardConnections":
        return list(board === "bd_a" ? [path] : []);
      case "listBoardAnnotations":
        return list(
          board === "bd_a"
            ? [{ ...note, text, rev: revs.get(note.id) ?? note.rev }]
            : [],
        );
      case "listTags":
        return { items: [] };
      case "getAnnotation":
        // As another session's restore left it.
        return { ...note, text, rev: 3 };
      case "applyCommands": {
        const { commands } = (input as { body: { commands: Sent } }).body;
        const applied = () => {
          const ids = new Set(
            commands.flatMap(({ payload }) => {
              const p = payload as { id?: string; nodes?: { id: string }[] };
              return p.id === undefined
                ? (p.nodes ?? []).map((n) => n.id)
                : [p.id];
            }),
          );
          for (const id of ids) {
            revs.set(id, (revs.get(id) ?? 1) + 1);
          }
          for (const { type, payload } of commands) {
            if (type === "annotation.update") {
              text = (payload as { text?: RichTextDoc }).text ?? text;
            }
          }
          return {
            status: "applied",
            seq: ++seq,
            revisions: [...ids].map((id) => ({ id, rev: revs.get(id) })),
            not_reconnected: [],
            undo: [],
          };
        };
        return reply(sent++, applied) ?? applied();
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

/** Opens Harbour's page, and returns its canvas, once it has its content. */
async function openBoard(realtime = fakeRealtime()) {
  const app = renderApp(`/projects/${testProject.id}/boards/bd_a`, {
    session: testSession,
    realtime,
  });
  const canvas = await canvasOf("Harbour");
  return { app, canvas, realtime };
}

async function canvasOf(board: string): Promise<HTMLElement> {
  const canvas = await screen.findByRole("application", {
    name: `Nodes of ${board}`,
  });
  await waitFor(() => expect(canvas.dataset.ready).toBe("true"));
  return canvas;
}

type User = ReturnType<typeof userEvent.setup>;

/** Selects the item that name names in the canvas's tree, or, with within, the connection that leaves it. */
async function select(user: User, name: RegExp, leaving?: RegExp) {
  const tree = await screen.findByRole("tree", {
    name: /^Nodes, connections, frames, and notes of /,
  });
  const item = await within(tree).findByRole("treeitem", { name });
  act(() => item.focus());
  if (leaving !== undefined) {
    await user.keyboard("{ArrowRight}");
    const connection = await within(tree).findByRole("treeitem", {
      name: leaving,
    });
    act(() => connection.focus());
  }
  await user.keyboard(" ");
}

/** Opens the inspector, where it is not open, and returns it, of what name names. */
async function inspectorOf(user: User, name: string): Promise<HTMLElement> {
  const toggle = screen.getByRole("button", { name: "Inspector" });
  if (toggle.getAttribute("aria-pressed") !== "true") {
    await user.click(toggle);
  }
  return await screen.findByRole("region", { name });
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

const doc = (text: string): RichTextDoc => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

/** Returns the line of the unsaved changes, which says text, or undefined where the canvas has none. */
const line = (text: string | RegExp) =>
  screen
    .queryAllByRole("status")
    .find((el) => within(el).queryByText(text) !== null);

const unsaved = (name: string) => `Unsaved changes in “${name}”.`;

async function goBack(user: User, name: string): Promise<HTMLElement> {
  await waitFor(() => expect(line(unsaved(name))).toBeDefined());
  await user.click(
    within(line(unsaved(name)) as HTMLElement).getByRole("button", {
      name: "Go back to it",
    }),
  );
  return await screen.findByRole("region", {
    name: name.includes("→") ? "Connection" : name,
  });
}

/** Returns the refusal of a batch for another session's change of the entity of state. */
function conflictOf(state: Annotation | Node | Connection) {
  return refused(409, {
    code: "revision_conflict",
    details: {
      conflicts: [
        {
          command: 0,
          id: state.id,
          expected_rev: 1,
          exists: true,
          current_rev: state.rev,
        },
      ],
      states: { [state.id]: state },
    },
  });
}

describe("what the inspector holds unsaved", () => {
  it("is kept as the user selects something else, which the canvas says, and shown again as they go back, and saved only once they save it", async () => {
    const user = userEvent.setup();
    const calls = pages();
    await openBoard();
    await select(user, /^Note: /);
    let panel = await inspectorOf(user, "Is the light on?");
    write(within(panel).getByRole("textbox", { name: "Text" }), doc("Ask Jo."));
    expect(line(unsaved("Is the light on?"))).toBeUndefined();
    await select(user, /^Quay, /);
    await screen.findByRole("region", { name: "Quay" });
    panel = await goBack(user, "Is the light on?");
    expect(line(unsaved("Is the light on?"))).toBeUndefined();
    expect(
      within(panel).getByRole("textbox", { name: "Text" }).textContent,
    ).toBe("Ask Jo.");
    expect(batches(calls)).toEqual([]);
    await user.click(
      within(panel).getByRole("button", { name: "Save the note" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toEqual([
      {
        type: "annotation.update",
        payload: { id: "ann_note", text: doc("Ask Jo.") },
        expected_rev: { ann_note: 1 },
      },
    ]);
    await select(user, /^Quay, /);
    await screen.findByRole("region", { name: "Quay" });
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
  });

  it("is kept of a text longer than the server takes, whole", async () => {
    const user = userEvent.setup();
    pages();
    await openBoard();
    await select(user, /^Note: /);
    let panel = await inspectorOf(user, "Is the light on?");
    const long = "a".repeat(MAX_CHARS + 1);
    write(within(panel).getByRole("textbox", { name: "Text" }), doc(long));
    await select(user, /^Quay, /);
    panel = await goBack(user, "Is the light on?");
    const text = within(panel).getByRole("textbox", { name: "Text" });
    expect(text.textContent).toHaveLength(long.length);
    expect(text.getAttribute("aria-invalid")).toBe("true");
  });

  it("is kept of each field of a node, of a number that is none too, and is nothing where the user changed nothing, or changed it back", async () => {
    const user = userEvent.setup();
    const calls = pages();
    await openBoard();
    await select(user, /^Quay, /);
    let panel = await inspectorOf(user, "Quay");
    const field = (name: string) => within(panel).getByLabelText(name);
    const type = async (name: string, text: string) => {
      await user.clear(field(name));
      await user.type(field(name), text);
    };
    await type("Title", "Pier");
    await type("Title", "Quay");
    await type("Across (x)", "0.0");
    await select(user, /^Dock, /);
    await screen.findByRole("region", { name: "Dock" });
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
    await select(user, /^Quay, /);
    panel = await screen.findByRole("region", { name: "Quay" });
    await type("Title", "Pier");
    await type("Across (x)", "1o");
    await user.selectOptions(field("Kind"), "dialogue");
    await user.click(field("The flow ends here"));
    await user.click(field("Size it by its content"));
    await type("Width", "300");
    await select(user, /^Dock, /);
    panel = await goBack(user, "Quay");
    expect(field("Title")).toHaveProperty("value", "Pier");
    expect(field("Across (x)")).toHaveProperty("value", "1o");
    expect(field("Kind")).toHaveProperty("value", "dialogue");
    expect(field("The flow ends here")).toHaveProperty("checked", true);
    expect(field("Size it by its content")).toHaveProperty("checked", false);
    expect(field("Width")).toHaveProperty("value", "300");
    expect(field("Width")).toHaveProperty("disabled", false);
    await type("Across (x)", "10");
    await user.click(
      within(panel).getByRole("button", { name: "Save the node" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toMatchObject([
      {
        type: "node.update",
        payload: {
          id: "nd_quay",
          title: "Pier",
          kind: "dialogue",
          is_ending: true,
          size: { width: 300 },
        },
        expected_rev: { nd_quay: 1 },
      },
      {
        type: "node.move",
        payload: { nodes: [{ id: "nd_quay", position: { x: 10, y: 0 } }] },
      },
    ]);
  });

  it("is kept of a node's scripts, beside its form's, as one item, and of a branch's output, a jumper's target, and a connection", async () => {
    const user = userEvent.setup();
    const calls = pages();
    await openBoard();
    await select(user, /^Quay, /);
    let panel = await inspectorOf(user, "Quay");
    const field = (name: string) => within(panel).getByLabelText(name);
    await user.type(field("Title"), " Street");
    await user.type(field("On enter"), "gold = 1");

    await select(user, /^Fork, /);
    panel = await screen.findByRole("region", { name: "Fork" });
    await user.clear(field("Condition of output 1"));
    await user.type(field("Condition of output 1"), "1 < 2");

    await select(user, /^Onward, /);
    panel = await screen.findByRole("region", { name: "Onward" });
    await user.selectOptions(field("Board"), "bd_b");
    await within(panel).findByRole("option", { name: /^Lamp/ });
    await user.selectOptions(field("Node"), "nd_lamp");

    await select(user, /^Quay, /, /^Connection to Dock/);
    panel = await screen.findByRole("region", { name: "Connection" });
    write(within(panel).getByRole("textbox", { name: "Label" }), doc("Wait"));
    await user.type(field("Condition"), "true");
    await user.type(field("On traverse"), "gold = 2");
    await user.selectOptions(field("Enters"), "nd_fork");
    await select(user, /^Dock, /);

    // The last that went is said first, with how many more there are.
    await waitFor(() =>
      expect(line(/Unsaved changes in “Quay → Dock”/)).toBeDefined(),
    );
    const said = line(/Unsaved changes in “Quay → Dock”/) as HTMLElement;
    expect(said.textContent).toContain("3 more items have unsaved changes.");
    await user.click(
      within(said).getByRole("button", { name: "Go back to it" }),
    );
    panel = await screen.findByRole("region", { name: "Connection" });
    expect(
      within(panel).getByRole("textbox", { name: "Label" }).textContent,
    ).toBe("Wait");
    expect(field("Condition")).toHaveProperty("value", "true");
    expect(field("On traverse")).toHaveProperty("value", "gold = 2");
    expect(field("Enters")).toHaveProperty("value", "nd_fork");
    await user.click(
      within(panel).getByRole("button", { name: "Save the connection" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toMatchObject([
      {
        type: "connection.update",
        payload: {
          id: "cn_path",
          label: doc("Wait"),
          condition: "true",
          on_traverse: "gold = 2",
        },
      },
      {
        type: "connection.reconnect",
        payload: { id: "cn_path", to_node_id: "nd_fork" },
      },
    ]);

    await select(user, /^Onward, /);
    panel = await screen.findByRole("region", { name: "Onward" });
    expect(field("Board")).toHaveProperty("value", "bd_b");
    expect(field("Node")).toHaveProperty("value", "nd_lamp");
    await user.click(
      within(panel).getByRole("button", { name: "Save the target" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1]).toMatchObject([
      { payload: { target: { board_id: "bd_b", node_id: "nd_lamp" } } },
    ]);

    await select(user, /^Fork, /);
    panel = await screen.findByRole("region", { name: "Fork" });
    expect(field("Condition of output 1")).toHaveProperty("value", "1 < 2");
    await user.click(
      within(panel).getByRole("button", {
        name: "Save the condition of output 1",
      }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(3));
    expect(batches(calls)[2]).toMatchObject([
      {
        type: "branch_output.update",
        payload: { id: "bo_if", condition: "1 < 2" },
        expected_rev: { bo_if: 1 },
      },
    ]);

    panel = await goBack(user, "Quay");
    expect(field("Title")).toHaveProperty("value", "Quay Street");
    expect(field("On enter")).toHaveProperty("value", "gold = 1");
  });

  it("is nothing once a save that was under way as the user left is applied, and what it left unsaved once another session's change refused it, with both values", async () => {
    const user = userEvent.setup();
    const answers: (() => void)[] = [];
    const theirs = { ...note, text: doc("The light is on."), rev: 5 };
    const calls = pages(
      (index, applied) =>
        new Promise((resolve, reject) => {
          answers.push(() =>
            index === 1 ? reject(conflictOf(theirs)) : resolve(applied()),
          );
        }),
    );
    await openBoard();
    const save = async (text: string) => {
      await select(user, /^Note: /);
      const panel = await waitFor(() =>
        screen.getByRole("region", { name: /\?|\./ }),
      );
      write(within(panel).getByRole("textbox", { name: "Text" }), doc(text));
      await user.click(
        within(panel).getByRole("button", { name: "Save the note" }),
      );
      await select(user, /^Quay, /);
      await screen.findByRole("region", { name: "Quay" });
    };
    await user.click(screen.getByRole("button", { name: "Inspector" }));
    await save("Ask Jo.");
    // Nothing to say of a save under way, nor once it is applied.
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
    await act(async () => answers[0]());
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();

    await save("Ask Elara.");
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
    await act(async () => answers[1]());
    const panel = await goBack(user, "The light is on.");
    expect(
      within(panel).getByText(
        "Text: now “The light is on.”, yours “Ask Elara.”",
      ),
    ).toBeDefined();
    expect(
      within(panel).getByRole("textbox", { name: "Text" }).textContent,
    ).toBe("Ask Elara.");
    await user.click(
      within(panel).getByRole("button", { name: "Save the note" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(3));
    expect(batches(calls)[2]).toEqual([
      {
        type: "annotation.update",
        payload: { id: "ann_note", text: doc("Ask Elara.") },
        expected_rev: { ann_note: 5 },
      },
    ]);
  });

  it("is what the user typed after a save that was under way as they left, over what that saved, and the form shown again meanwhile waits for it", async () => {
    const user = userEvent.setup();
    let answer = () => {};
    const calls = pages((index, applied) =>
      index === 0
        ? new Promise((resolve) => {
            answer = () => resolve(applied());
          })
        : undefined,
    );
    await openBoard();
    await select(user, /^Quay, /);
    let panel = await inspectorOf(user, "Quay");
    const field = (name: string) => within(panel).getByLabelText(name);
    const save = () =>
      within(panel).getByRole("button", { name: "Save the node" });
    await user.type(field("Title"), " Street");
    await user.click(save());
    await user.click(field("The flow ends here"));
    await select(user, /^Dock, /);
    await screen.findByRole("region", { name: "Dock" });
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
    await select(user, /^Quay Street, /);
    panel = await screen.findByRole("region", { name: "Quay Street" });
    expect(save()).toHaveProperty("disabled", true);
    await act(async () => answer());
    await waitFor(() => expect(save()).toHaveProperty("disabled", false));
    expect(field("The flow ends here")).toHaveProperty("checked", true);
    await user.click(save());
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1]).toEqual([
      {
        type: "node.update",
        payload: { id: "nd_quay", is_ending: true },
        expected_rev: { nd_quay: 2 },
      },
    ]);
  });

  it("is what the user typed after a save that was under way as another session deleted the item", async () => {
    const user = userEvent.setup();
    let answer = () => {};
    pages(
      (_, applied) =>
        new Promise((resolve) => {
          answer = () => resolve(applied());
        }),
    );
    const { realtime } = await openBoard();
    await select(user, /^Note: /);
    const panel = await inspectorOf(user, "Is the light on?");
    const text = () => within(panel).getByRole("textbox", { name: "Text" });
    write(text(), doc("Ask Jo."));
    await user.click(
      within(panel).getByRole("button", { name: "Save the note" }),
    );
    write(text(), doc("Ask Jo and Elara."));
    act(() => {
      realtime.hold(testProject.id);
      realtime.send(
        testProject.id,
        [{ type: "annotation.delete", payload: { id: "ann_note" } }],
        [{ id: "ann_note", rev: 2 }],
      );
    });
    await act(async () => answer());
    const gone = /was deleted before your changes/;
    await waitFor(() => expect(line(gone)).toBeDefined());
    await user.click(
      within(line(gone) as HTMLElement).getByRole("button", {
        name: "Show what you typed",
      }),
    );
    expect(
      within(await screen.findByRole("dialog")).getByLabelText("Text"),
    ).toHaveProperty("value", "Ask Jo and Elara.");
  });

  it("is shown to be copied, of an item that another session deleted, as what differs from what a save that was under way as the user left saved", async () => {
    const user = userEvent.setup();
    let answer = () => {};
    pages(
      (_, applied) =>
        new Promise((resolve) => {
          answer = () => resolve(applied());
        }),
    );
    const { realtime } = await openBoard();
    await select(user, /^Note: /);
    const panel = await inspectorOf(user, "Is the light on?");
    const text = within(panel).getByRole("textbox", { name: "Text" });
    const across = within(panel).getByLabelText("Across (x)");
    write(text, doc("Ask Jo."));
    await user.clear(across);
    await user.type(across, "50");
    await user.click(
      within(panel).getByRole("button", { name: "Save the note" }),
    );
    // The text as it was before the save, and the place as it was saved.
    write(text, doc("Is the light on?"));
    await select(user, /^Dock, /);
    await screen.findByRole("region", { name: "Dock" });
    await act(async () => answer());
    await waitFor(() => expect(line(unsaved("Ask Jo."))).toBeDefined());
    act(() => {
      realtime.hold(testProject.id);
      realtime.send(
        testProject.id,
        [{ type: "annotation.delete", payload: { id: "ann_note" } }],
        [{ id: "ann_note", rev: 3 }],
      );
    });
    const gone = /was deleted before your changes/;
    await waitFor(() => expect(line(gone)).toBeDefined());
    await user.click(
      within(line(gone) as HTMLElement).getByRole("button", {
        name: "Show what you typed",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog)
        .getAllByRole("textbox")
        .map((field) => (field as HTMLTextAreaElement).value),
    ).toEqual(["Is the light on?"]);
  });

  it("is saved over what a save that was under way as the user left saved, though another session deleted the item before the answer, once the item is back", async () => {
    const user = userEvent.setup();
    let answer = () => {};
    const calls = pages((index, applied) =>
      index === 0
        ? new Promise((resolve) => {
            answer = () => resolve(applied());
          })
        : undefined,
    );
    const { realtime } = await openBoard();
    await select(user, /^Note: /);
    let panel = await inspectorOf(user, "Is the light on?");
    const text = () => within(panel).getByRole("textbox", { name: "Text" });
    const save = () =>
      within(panel).getByRole("button", { name: "Save the note" });
    write(text(), doc("Ask Jo."));
    await user.click(save());
    // The text as it was before the save.
    write(text(), doc("Is the light on?"));
    const [, input] = calls.mock.calls.findLast(
      ([operation]) => operation === "applyCommands",
    ) as [string, { body: { commands: Sent } }];
    act(() => {
      realtime.hold(testProject.id);
      realtime.send(testProject.id, input.body.commands, [
        { id: "ann_note", rev: 2 },
      ]);
      realtime.send(
        testProject.id,
        [{ type: "annotation.delete", payload: { id: "ann_note" } }],
        [{ id: "ann_note", rev: 3 }],
      );
    });
    await act(async () => answer());
    await waitFor(() =>
      expect(line(/was deleted before your changes/)).toBeDefined(),
    );
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "annotation.restore", payload: { id: "ann_note" } }],
        [{ id: "ann_note", rev: 4 }],
      ),
    );
    panel = await goBack(user, "Ask Jo.");
    expect(text().textContent).toBe("Is the light on?");
    await user.click(save());
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1]).toMatchObject([
      {
        type: "annotation.update",
        payload: { id: "ann_note", text: doc("Is the light on?") },
      },
    ]);
    await within(panel).findByText("Saved.");
  });

  it("is shown to be copied once another session deleted the item, and gone back to once the item is back", async () => {
    const user = userEvent.setup();
    pages();
    const { realtime } = await openBoard();
    await select(user, /^Note: /);
    const panel = await inspectorOf(user, "Is the light on?");
    write(within(panel).getByRole("textbox", { name: "Text" }), doc("Ask Jo."));
    act(() => {
      realtime.hold(testProject.id);
      realtime.send(
        testProject.id,
        [{ type: "annotation.delete", payload: { id: "ann_note" } }],
        [{ id: "ann_note", rev: 2 }],
      );
    });
    const gone =
      "“Is the light on?” was deleted before your changes to it were saved.";
    await waitFor(() => expect(line(gone)).toBeDefined());
    await user.click(
      within(line(gone) as HTMLElement).getByRole("button", {
        name: "Show what you typed",
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "What you typed in “Is the light on?”",
    });
    expect(within(dialog).getByLabelText("Text")).toHaveProperty(
      "value",
      "Ask Jo.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "annotation.restore", payload: { id: "ann_note" } }],
        [{ id: "ann_note", rev: 3 }],
      ),
    );
    const again = await goBack(user, "Is the light on?");
    expect(
      within(again).getByRole("textbox", { name: "Text" }).textContent,
    ).toBe("Ask Jo.");
  });

  it("is shown to be copied once the board can be changed no longer, and gone back to once it can be again", async () => {
    const user = userEvent.setup();
    pages();
    const { realtime } = await openBoard();
    await select(user, /^Quay, /);
    const panel = await inspectorOf(user, "Quay");
    await user.type(within(panel).getByLabelText("Title"), " Street");
    act(() => {
      realtime.hold(testProject.id);
      realtime.send(
        testProject.id,
        [{ type: "project.archive", payload: {} }],
        [{ id: testProject.id, rev: 2 }],
      );
    });
    const kept =
      "Your changes to “Quay” are not saved, and the board can no longer be changed.";
    await waitFor(() => expect(line(kept)).toBeDefined());
    act(() =>
      realtime.send(
        testProject.id,
        [{ type: "project.unarchive", payload: {} }],
        [{ id: testProject.id, rev: 3 }],
      ),
    );
    const again = await goBack(user, "Quay");
    expect(within(again).getByLabelText("Title")).toHaveProperty(
      "value",
      "Quay Street",
    );
  });

  it("is kept as the inspector closes, and once the user discards it shows the item as it is, with the focus on the canvas", async () => {
    const user = userEvent.setup();
    const calls = pages();
    const { canvas } = await openBoard();
    await select(user, /^Quay, /);
    let panel = await inspectorOf(user, "Quay");
    await user.type(within(panel).getByLabelText("Title"), " Street");
    await user.click(within(panel).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(line(unsaved("Quay"))).toBeDefined());
    await user.click(
      within(line(unsaved("Quay")) as HTMLElement).getByRole("button", {
        name: "Discard",
      }),
    );
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
    expect(document.activeElement).toBe(canvas);
    panel = await inspectorOf(user, "Quay");
    expect(within(panel).getByLabelText("Title")).toHaveProperty(
      "value",
      "Quay",
    );
    expect(batches(calls)).toEqual([]);
  });

  it("is kept across the project's boards, and gone back to from another's canvas", async () => {
    const user = userEvent.setup();
    pages();
    const { app } = await openBoard();
    await select(user, /^Note: /);
    let panel = await inspectorOf(user, "Is the light on?");
    write(within(panel).getByRole("textbox", { name: "Text" }), doc("Ask Jo."));
    await act(() =>
      app.router.navigate({
        to: "/projects/$projectId/boards/$boardId",
        params: { projectId: testProject.id, boardId: "bd_b" },
      }),
    );
    await canvasOf("Lighthouse");
    const elsewhere =
      "Unsaved changes in “Is the light on?”, on the board “Harbour”.";
    await waitFor(() => expect(line(elsewhere)).toBeDefined());
    await user.click(
      within(line(elsewhere) as HTMLElement).getByRole("button", {
        name: "Go back to it",
      }),
    );
    await canvasOf("Harbour");
    panel = await screen.findByRole("region", { name: "Is the light on?" });
    expect(
      within(panel).getByRole("textbox", { name: "Text" }).textContent,
    ).toBe("Ask Jo.");
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
  });

  it("is told why its save was refused, though the user left before the answer, in the form that they go back to, or went back to before it, and that it is saved alike", async () => {
    const user = userEvent.setup();
    const answers: (() => void)[] = [];
    pages(
      (index, applied) =>
        new Promise((resolve, reject) => {
          answers.push(() =>
            index === 2
              ? resolve(applied())
              : reject(
                  refused(422, {
                    code: "validation_failed",
                    details: {
                      errors: [
                        {
                          location: "body.commands[0].payload.on_enter",
                          message: "expected a statement",
                        },
                      ],
                    },
                  }),
                ),
          );
        }),
    );
    await openBoard();
    await select(user, /^Quay, /);
    let panel = await inspectorOf(user, "Quay");
    const script = () => within(panel).getByLabelText("On enter");
    const save = async () => {
      await user.click(
        within(panel).getByRole("button", { name: "Save the scripts" }),
      );
      await select(user, /^Dock, /);
      await screen.findByRole("region", { name: "Dock" });
    };
    const why = () => within(panel).queryByText("Expected a statement.");
    await user.type(script(), "gold =");
    await save();
    await act(async () => answers[0]());
    panel = await goBack(user, "Quay");
    expect(script()).toHaveProperty("value", "gold =");
    expect(why()).not.toBeNull();

    await save();
    await select(user, /^Quay, /);
    panel = await screen.findByRole("region", { name: "Quay" });
    expect(why()).toBeNull();
    await act(async () => answers[1]());
    await waitFor(() => expect(why()).not.toBeNull());

    await user.type(script(), " 1");
    await save();
    await select(user, /^Quay, /);
    panel = await screen.findByRole("region", { name: "Quay" });
    await act(async () => answers[2]());
    await waitFor(() =>
      expect(within(panel).queryByText("Saved.")).not.toBeNull(),
    );
    expect(why()).toBeNull();
  });

  it("is nothing of what the user changed after a save that was under way as they left, and changed back, whether the save is applied or refused", async () => {
    const user = userEvent.setup();
    const answers: (() => void)[] = [];
    pages(
      (index, applied) =>
        new Promise((resolve, reject) => {
          answers.push(() =>
            index === 0
              ? resolve(applied())
              : reject(refused(403, { code: "forbidden" })),
          );
        }),
    );
    await openBoard();
    await select(user, /^Quay, /);
    let panel = await inspectorOf(user, "Quay");
    const title = () => within(panel).getByLabelText("Title");
    const save = () =>
      user.click(within(panel).getByRole("button", { name: "Save the node" }));
    const leave = async () => {
      await select(user, /^Dock, /);
      await screen.findByRole("region", { name: "Dock" });
    };
    await user.type(title(), " Street");
    await save();
    await user.type(title(), "s{Backspace}");
    await leave();
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
    await act(async () => answers[0]());
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();

    // The title is the node's again before the save of another is refused.
    await select(user, /^Quay Street, /);
    panel = await screen.findByRole("region", { name: "Quay Street" });
    await user.type(title(), "s");
    await save();
    await user.type(title(), "{Backspace}");
    await leave();
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
    await act(async () => answers[1]());
    await waitFor(() =>
      expect(screen.queryByText(/Unsaved changes/)).toBeNull(),
    );
  });

  it("is not said, nor to be discarded, until a save that was under way as the user left ends, though they changed something since, so that what is refused of it is not lost", async () => {
    const user = userEvent.setup();
    let answer = () => {};
    pages(
      () =>
        new Promise((_, reject) => {
          answer = () => reject(refused(403, { code: "forbidden" }));
        }),
    );
    await openBoard();
    await select(user, /^Quay, /);
    let panel = await inspectorOf(user, "Quay");
    const field = (name: string) => within(panel).getByLabelText(name);
    await user.type(field("Title"), " Street");
    await user.click(
      within(panel).getByRole("button", { name: "Save the node" }),
    );
    await user.click(field("The flow ends here"));
    await select(user, /^Dock, /);
    await screen.findByRole("region", { name: "Dock" });
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
    await act(async () => answer());
    panel = await goBack(user, "Quay");
    expect(field("Title")).toHaveProperty("value", "Quay Street");
    expect(field("The flow ends here")).toHaveProperty("checked", true);
  });

  it("is nothing where the user left as the save was answered, before the form showed it", async () => {
    const user = userEvent.setup();
    let answer = () => {};
    pages(
      (_, applied) =>
        new Promise((resolve) => {
          answer = () => resolve(applied());
        }),
    );
    const { app } = await openBoard();
    await select(user, /^Quay, /);
    const panel = await inspectorOf(user, "Quay");
    await user.type(within(panel).getByLabelText("Title"), " Street");
    await user.click(
      within(panel).getByRole("button", { name: "Save the node" }),
    );
    const dock = within(
      screen.getByRole("tree", { name: /^Nodes, connections, frames/ }),
    ).getByRole("treeitem", { name: /^Dock, / });
    act(() => dock.focus());
    // As in a browser, where the render of what the answer left waits for
    // its turn, which the press that came meanwhile may have before it.
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    answer();
    const { store } = app.documents.get(testProject.id);
    for (let turn = 0; turn < 100; turn++) {
      await Promise.resolve();
    }
    expect(store.getState().view.nodes.get("nd_quay")?.rev).toBe(2);
    expect(within(panel).queryByText("Saved.")).toBeNull();
    fireEvent.keyDown(dock, { key: " ", code: "Space" });
    vi.unstubAllGlobals();
    await screen.findByRole("region", { name: "Dock" });
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
  });

  it("is told of what the page's own batch changed of it meanwhile, as the script view's of a title, rather than written over it, but for a drag of the node", async () => {
    const user = userEvent.setup();
    const calls = pages();
    const { app } = await openBoard();
    await select(user, /^Quay, /);
    let panel = await inspectorOf(user, "Quay");
    const field = (name: string) => within(panel).getByLabelText(name);
    const save = () =>
      user.click(within(panel).getByRole("button", { name: "Save the node" }));
    const leave = async () => {
      await select(user, /^Dock, /);
      await screen.findByRole("region", { name: "Dock" });
    };
    const own = (command: Sent[number], rev: number) =>
      act(async () => {
        await app.documents
          .get(testProject.id)
          .send([{ ...command, expected_rev: { nd_quay: rev } } as Command]);
      });
    await user.type(field("Title"), " Street");
    await leave();
    const north = { id: "nd_quay", title: "Quay North" };
    await own({ type: "node.update", payload: north }, 1);
    panel = await goBack(user, "Quay North");
    await save();
    const said = "Title: now “Quay North”, yours “Quay Street”";
    expect(within(panel).getByText(said)).toBeDefined();
    // In words that say nothing of someone else, as it was the user.
    expect(within(panel).getByText(/^This has changed since/)).toBeDefined();
    expect(within(panel).queryByText(/someone else/i)).toBeNull();
    expect(
      within(panel).getByRole("button", { name: "Use the current version" }),
    ).toBeDefined();
    expect(batches(calls)).toHaveLength(1);
    await save();
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1]).toEqual([
      {
        type: "node.update",
        payload: { id: "nd_quay", title: "Quay Street" },
        expected_rev: { nd_quay: 2 },
      },
    ]);

    panel = await screen.findByRole("region", { name: "Quay Street" });
    await user.clear(field("Across (x)"));
    await user.type(field("Across (x)"), "50");
    await leave();
    const dragged = { nodes: [{ id: "nd_quay", position: { x: 10, y: 20 } }] };
    await own({ type: "node.move", payload: dragged }, 3);
    panel = await goBack(user, "Quay Street");
    await save();
    await waitFor(() => expect(batches(calls)).toHaveLength(4));
    expect(batches(calls)[3]).toEqual([
      {
        type: "node.move",
        payload: { nodes: [{ id: "nd_quay", position: { x: 50, y: 20 } }] },
        expected_rev: { nd_quay: 4 },
      },
    ]);
  });

  it("is told of what the page's own batch changed of it meanwhile, though its save was refused only once the user was back", async () => {
    const user = userEvent.setup();
    let answer = () => {};
    const calls = pages((index) =>
      index === 0
        ? new Promise((_, reject) => {
            answer = () => reject(refused(403, { code: "forbidden" }));
          })
        : undefined,
    );
    const { app } = await openBoard();
    await select(user, /^Quay, /);
    let panel = await inspectorOf(user, "Quay");
    const save = () =>
      user.click(within(panel).getByRole("button", { name: "Save the node" }));
    await user.type(within(panel).getByLabelText("Title"), " Street");
    await save();
    await select(user, /^Dock, /);
    await screen.findByRole("region", { name: "Dock" });
    let sent: Promise<unknown> = Promise.resolve();
    act(() => {
      sent = app.documents.get(testProject.id).send([
        {
          type: "node.update",
          payload: { id: "nd_quay", title: "Quay North" },
          expected_rev: { nd_quay: 1 },
        },
      ]);
    });
    await select(user, /^Quay North, /);
    panel = await screen.findByRole("region", { name: "Quay North" });
    await act(async () => {
      answer();
      await sent;
    });
    expect(within(panel).getByLabelText("Title")).toHaveProperty(
      "value",
      "Quay Street",
    );
    await save();
    expect(
      within(panel).getByText("Title: now “Quay North”, yours “Quay Street”"),
    ).toBeDefined();
    expect(batches(calls)).toHaveLength(2);
  });

  it("is told of what the page's own batch changed of it while a save was under way, in words that name no one else", async () => {
    const user = userEvent.setup();
    let answer = () => {};
    const calls = pages((index, applied) =>
      index === 0
        ? new Promise((resolve) => {
            answer = () => resolve(applied());
          })
        : undefined,
    );
    const { app } = await openBoard();
    await select(user, /^Quay, /);
    let panel = await inspectorOf(user, "Quay");
    const save = () =>
      user.click(within(panel).getByRole("button", { name: "Save the node" }));
    await user.type(within(panel).getByLabelText("Title"), " Street");
    await save();
    await user.type(within(panel).getByLabelText("Title"), "s");
    await select(user, /^Dock, /);
    await screen.findByRole("region", { name: "Dock" });
    let sent: Promise<unknown> = Promise.resolve();
    act(() => {
      sent = app.documents.get(testProject.id).send([
        {
          type: "node.update",
          payload: { id: "nd_quay", title: "Quay North" },
          expected_rev: { nd_quay: 1 },
        },
      ]);
    });
    await act(async () => {
      answer();
      await sent;
    });
    panel = await goBack(user, "Quay North");
    await save();
    expect(
      within(panel).getByText("Title: now “Quay North”, yours “Quay Streets”"),
    ).toBeDefined();
    expect(within(panel).getByText(/^This has changed since/)).toBeDefined();
    expect(within(panel).queryByText(/someone else/i)).toBeNull();
    expect(batches(calls)).toHaveLength(2);
  });

  it("is told of no change that was taken back meanwhile, nor of a drag of the node beside one that it is told of", async () => {
    const user = userEvent.setup();
    const calls = pages();
    const { app } = await openBoard();
    await select(user, /^Quay, /);
    let panel = await inspectorOf(user, "Quay");
    const field = (name: string) => within(panel).getByLabelText(name);
    const save = () =>
      user.click(within(panel).getByRole("button", { name: "Save the node" }));
    let rev = 1;
    const own = (type: string, payload: object) =>
      act(async () => {
        await app.documents
          .get(testProject.id)
          .send([
            { type, payload, expected_rev: { nd_quay: rev++ } } as Command,
          ]);
      });
    const titled = (title: string) =>
      own("node.update", { id: "nd_quay", title });
    const leave = async () => {
      await select(user, /^Dock, /);
      await screen.findByRole("region", { name: "Dock" });
    };
    await user.type(field("Title"), " Street");
    await leave();
    await titled("Quay North");
    panel = await goBack(user, "Quay North");
    await titled("Quay");
    await save();
    await waitFor(() => expect(batches(calls)).toHaveLength(3));
    expect(within(panel).queryByText(/^Title: now/)).toBeNull();
    rev++;

    panel = await screen.findByRole("region", { name: "Quay Street" });
    await user.type(field("Title"), "s");
    await user.clear(field("Across (x)"));
    await user.type(field("Across (x)"), "50");
    await leave();
    await titled("Pier");
    await own("node.move", {
      nodes: [{ id: "nd_quay", position: { x: 0, y: 20 } }],
    });
    panel = await goBack(user, "Pier");
    await save();
    expect(
      within(panel).getByText("Title: now “Pier”, yours “Quay Streets”"),
    ).toBeDefined();
    expect(within(panel).queryByText(/^Position:/)).toBeNull();
    expect(field("Across (x)")).toHaveProperty("value", "50");
    expect(field("Down (y)")).toHaveProperty("value", "20");
  });

  it("is told of no change of it where another of the item's fields changed, though the page dropped the project's document meanwhile, as once the user was elsewhere for a while", async () => {
    const user = userEvent.setup();
    const calls = pages((index, applied) => {
      if (index === 0) {
        throw conflictOf(quay);
      }
      return applied();
    });
    const { app } = await openBoard();
    await select(user, /^Quay, /);
    let panel = await inspectorOf(user, "Quay");
    await user.type(within(panel).getByLabelText("Title"), " Street");
    await act(() => app.router.navigate({ to: "/projects" }));
    await waitFor(() => expect(screen.queryByRole("application")).toBeNull());
    app.documents.forget(testProject.id);
    const { rev, is_ending } = quay;
    Object.assign(quay, { rev: 2, is_ending: true });
    onTestFinished(() => {
      Object.assign(quay, { rev, is_ending });
    });
    await act(() =>
      app.router.navigate({
        to: "/projects/$projectId/boards/$boardId",
        params: { projectId: testProject.id, boardId: "bd_a" },
      }),
    );
    await canvasOf("Harbour");
    panel = await goBack(user, "Quay");
    await user.click(
      within(panel).getByRole("button", { name: "Save the node" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1]).toEqual([
      {
        type: "node.update",
        payload: { id: "nd_quay", title: "Quay Street" },
        expected_rev: { nd_quay: 2 },
      },
    ]);
    expect(within(panel).queryByText(/someone else/i)).toBeNull();
  });

  it("is not told of its own save as of a change made elsewhere, where the page has yet to read what the server made of it", async () => {
    const user = userEvent.setup();
    let answer = () => {};
    const calls = pages((index, applied) =>
      index === 0
        ? new Promise((resolve) => {
            answer = () => resolve(applied());
          })
        : undefined,
    );
    await openBoard();
    await select(user, /^Quay, /);
    let panel = await inspectorOf(user, "Quay");
    const script = () => within(panel).getByLabelText("On enter");
    const save = () =>
      user.click(
        within(panel).getByRole("button", { name: "Save the scripts" }),
      );
    await user.type(script(), "gold = 1");
    await save();
    await user.type(script(), "0");
    await select(user, /^Dock, /);
    await screen.findByRole("region", { name: "Dock" });
    await act(async () => answer());
    panel = await goBack(user, "Quay");
    await user.type(script(), "0");
    await save();
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1]).toEqual([
      {
        type: "node.update",
        payload: { id: "nd_quay", on_enter: "gold = 100" },
        expected_rev: { nd_quay: 2 },
      },
    ]);
  });

  it("is said of the item that went last, though the save of one that went before it is refused since", async () => {
    const user = userEvent.setup();
    let answer = () => {};
    pages(
      () =>
        new Promise((_, reject) => {
          answer = () => reject(refused(403, { code: "forbidden" }));
        }),
    );
    await openBoard();
    await select(user, /^Note: /);
    let panel = await inspectorOf(user, "Is the light on?");
    write(within(panel).getByRole("textbox", { name: "Text" }), doc("Ask Jo."));
    await user.click(
      within(panel).getByRole("button", { name: "Save the note" }),
    );
    await select(user, /^Quay, /);
    panel = await screen.findByRole("region", { name: "Quay" });
    await user.type(within(panel).getByLabelText("Title"), " Street");
    await select(user, /^Dock, /);
    await screen.findByRole("region", { name: "Dock" });
    await act(async () => answer());
    await screen.findByText(
      "Unsaved changes in “Quay”. 1 more item has unsaved changes.",
    );
  });

  it("stays shown to be copied while the save of an item that went after it is refused, and the next to be discarded", async () => {
    const user = userEvent.setup();
    let answer = () => {};
    pages(
      () =>
        new Promise((_, reject) => {
          answer = () => reject(refused(403, { code: "forbidden" }));
        }),
    );
    const { realtime } = await openBoard();
    await select(user, /^Note: /);
    let panel = await inspectorOf(user, "Is the light on?");
    write(within(panel).getByRole("textbox", { name: "Text" }), doc("Ask Jo."));
    act(() => {
      realtime.hold(testProject.id);
      realtime.send(
        testProject.id,
        [{ type: "annotation.delete", payload: { id: "ann_note" } }],
        [{ id: "ann_note", rev: 2 }],
      );
    });
    await select(user, /^Quay, /);
    panel = await screen.findByRole("region", { name: "Quay" });
    await user.type(within(panel).getByLabelText("Title"), " Street");
    await user.click(
      within(panel).getByRole("button", { name: "Save the node" }),
    );
    await select(user, /^Dock, /);
    await screen.findByRole("region", { name: "Dock" });
    await user.click(
      await screen.findByRole("button", { name: "Show what you typed" }),
    );
    const dialog = await screen.findByRole("dialog");
    await act(async () => answer());
    await waitFor(() =>
      expect(document.body.textContent).toContain(
        "1 more item has unsaved changes.",
      ),
    );
    expect(dialog.isConnected).toBe(true);
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    const show = screen.getByRole("button", { name: "Show what you typed" });
    await waitFor(() => expect(document.activeElement).toBe(show));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(line(unsaved("Quay"))).toBeDefined());
  });

  it("is gone back to of the line pressed, though a double-click's second press is of the next one's", async () => {
    const user = userEvent.setup();
    pages();
    await openBoard();
    await select(user, /^Quay, /);
    let panel = await inspectorOf(user, "Quay");
    await user.type(within(panel).getByLabelText("Title"), " Street");
    await select(user, /^Dock, /);
    panel = await screen.findByRole("region", { name: "Dock" });
    await user.type(within(panel).getByLabelText("Title"), " Two");
    await select(user, /^Onward, /);
    await screen.findByRole("region", { name: "Onward" });
    const back = () => screen.getByRole("button", { name: "Go back to it" });
    expect(line(/^Unsaved changes in “Dock”\./)).toBeDefined();
    await user.click(back());
    await waitFor(() => expect(line(unsaved("Quay"))).toBeDefined());
    fireEvent.click(back(), { detail: 2 });
    expect(await screen.findByRole("region", { name: "Dock" })).toBeDefined();
    expect(line(unsaved("Quay"))).toBeDefined();
  });

  it("leaves a text that this version of the app cannot read out of what Save sends, where the user changed another field", async () => {
    const user = userEvent.setup();
    // Marked as a later version may mark it.
    const later = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Lit?", marks: [{ type: "glow" }] }],
        },
      ],
    } as unknown as RichTextDoc;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const [was, label] = [note.text, path.label];
    note.text = later;
    path.label = later;
    onTestFinished(() => {
      note.text = was;
      path.label = label;
    });
    const calls = pages();
    await openBoard();
    await select(user, /^Note: /);
    let panel = await inspectorOf(user, "Lit?");
    const field = (name: string) => within(panel).getByLabelText(name);
    await user.clear(field("Across (x)"));
    await user.type(field("Across (x)"), "10");
    await select(user, /^Quay, /);
    panel = await goBack(user, "Lit?");
    expect(field("Across (x)")).toHaveProperty("value", "10");
    await user.click(
      within(panel).getByRole("button", { name: "Save the note" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    expect(batches(calls)[0]).toMatchObject([{ type: "annotation.move" }]);

    await select(user, /^Quay, /, /^Connection to Dock/);
    panel = await screen.findByRole("region", { name: "Connection" });
    await user.type(field("Condition"), "true");
    await select(user, /^Dock, /);
    panel = await goBack(user, "Quay → Dock");
    await user.click(
      within(panel).getByRole("button", { name: "Save the connection" }),
    );
    await waitFor(() => expect(batches(calls)).toHaveLength(2));
    expect(batches(calls)[1]).toEqual([
      {
        type: "connection.update",
        payload: { id: "cn_path", condition: "true" },
        expected_rev: { cn_path: 1 },
      },
    ]);
  });

  it("is said by the start of a long name, and not while the canvas's editor of a text is open, which the line would lie over", async () => {
    const user = userEvent.setup();
    const title = "The keeper climbs the stair ".repeat(6).trim();
    const was = quay.title;
    quay.title = title;
    onTestFinished(() => {
      quay.title = was;
    });
    pages();
    await openBoard();
    await select(user, /^The keeper/);
    let panel = await inspectorOf(user, title);
    await user.type(within(panel).getByLabelText("Title"), "s");
    await select(user, /^Dock, /);
    panel = await screen.findByRole("region", { name: "Dock" });
    const said = /^Unsaved changes in “The keeper climbs .{20,60}…”\.$/;
    await waitFor(() => expect(line(said)).toBeDefined());
    await user.click(
      within(panel).getByRole("button", { name: "Edit the text" }),
    );
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    expect(line(said)).toBeUndefined();
    await user.click(cancel);
    await waitFor(() => expect(line(said)).toBeDefined());
  });

  it("is said of a deleted item once, by its name, though several of its forms held it", async () => {
    const user = userEvent.setup();
    pages();
    const { realtime } = await openBoard();
    await select(user, /^Fork, /);
    const panel = await inspectorOf(user, "Fork");
    const type = async (name: string, text: string) => {
      await user.clear(within(panel).getByLabelText(name));
      await user.type(within(panel).getByLabelText(name), text);
    };
    await type("Title", "Split");
    await type("On enter", "gold = 1");
    await type("Condition of output 1", "1 < 2");
    act(() => {
      realtime.hold(testProject.id);
      realtime.send(
        testProject.id,
        [{ type: "node.delete", payload: { id: "nd_fork" } }],
        [{ id: "nd_fork", rev: 2 }],
      );
    });
    const gone = "“Fork” was deleted before your changes to it were saved.";
    await waitFor(() => expect(line(gone)).toBeDefined());
    const said = line(gone) as HTMLElement;
    expect(said.textContent).not.toContain("more item");
    await user.click(
      within(said).getByRole("button", { name: "Show what you typed" }),
    );
    const dialog = await screen.findByRole("dialog");
    for (const [name, text] of [
      ["Title", "Split"],
      ["On enter", "gold = 1"],
      ["Condition of output 1", "1 < 2"],
    ]) {
      expect(within(dialog).getByLabelText(name)).toHaveProperty("value", text);
    }
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await user.click(within(said).getByRole("button", { name: "Discard" }));
    expect(line(/was deleted before/)).toBeUndefined();
  });

  it("is not gone back to once the item has gone from the board that the user asked for, nor at a later visit of it", async () => {
    const user = userEvent.setup();
    pages();
    const { app } = await openBoard();
    const { drafts } = app.documents;
    act(() =>
      keepDraft(drafts, "node:nd_gone", {
        projectId: testProject.id,
        boardId: "bd_b",
        item: "nd_gone",
        entity: "nd_gone",
        name: "Keeper",
        texts: [{ label: "Title", text: "The keeper" }],
        saving: false,
        held: undefined,
      }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Go back to it" }),
    );
    await canvasOf("Lighthouse");
    await waitFor(() =>
      expect(line(/“Keeper” was deleted before your changes/)).toBeDefined(),
    );
    expect(drafts.getState().asked).toBeUndefined();

    // Nor one of a board that did not show, once another one does.
    act(() => drafts.setState({ asked: { boardId: "bd_c", item: "nd_lamp" } }));
    await act(() =>
      app.router.navigate({
        to: "/projects/$projectId/boards/$boardId",
        params: { projectId: testProject.id, boardId: "bd_a" },
      }),
    );
    await canvasOf("Harbour");
    expect(drafts.getState().asked).toBeUndefined();
  });

  it("is none of the next account's once the page is signed in to another while the form is open", async () => {
    const user = userEvent.setup();
    pages();
    const { app } = await openBoard();
    await select(user, /^Note: /);
    const panel = await inspectorOf(user, "Is the light on?");
    write(within(panel).getByRole("textbox", { name: "Text" }), doc("Ask Jo."));
    const other: SignedInBody = { ...testSession, user_id: "usr_other" };
    act(() => {
      app.queryClient.setQueryData(sessionQuery.queryKey, other);
    });
    // The form goes as the page shows itself anew, after the drafts have.
    await act(() => app.router.invalidate());
    await waitFor(() => expect(panel.isConnected).toBe(false));
    expect(app.documents.drafts.getState().kept.size).toBe(0);
    await canvasOf("Harbour");
    expect(screen.queryByText(/Unsaved changes/)).toBeNull();
  });
});

describe("the inspector's form, opened while a change of the page's own, as the script view's, was under way", () => {
  it("saves a place that the user went on typing as the save was refused for another session's move, without asking of that again, though the form shows its other number still as the page's own move had it", async () => {
    const user = userEvent.setup();
    const theirs = { ...quay, position: { x: 70, y: 0 }, rev: 2 };
    const refusals: (() => void)[] = [];
    const calls = pages((index) =>
      index < 2
        ? new Promise((_, reject) => {
            refusals.push(() => reject(conflictOf(theirs)));
          })
        : undefined,
    );
    const { app, realtime } = await openBoard();
    const moveTo = (x: number) => ({
      type: "node.move",
      payload: { nodes: [{ id: "nd_quay", position: { x, y: 0 } }] },
    });
    let sent: Promise<unknown> | undefined;
    act(() => {
      sent = app.documents
        .get(testProject.id)
        .send([{ ...moveTo(50), expected_rev: { nd_quay: 1 } } as Command])
        .catch((error: unknown) => error);
    });
    await waitFor(() => expect(refusals).toHaveLength(1));
    act(() =>
      realtime.send(testProject.id, [moveTo(70)], [{ id: "nd_quay", rev: 2 }]),
    );
    await select(user, /^Quay, /);
    const panel = await inspectorOf(user, "Quay");
    const [x, y] = ["Across (x)", "Down (y)"].map((name) =>
      within(panel).getByLabelText(name),
    ) as [HTMLElement, HTMLElement];
    const type = async (text: string) => {
      await user.clear(y);
      await user.type(y, text);
    };
    await type("10");
    await act(async () => {
      refusals[0]?.();
      await sent;
    });
    expect(x).toHaveProperty("value", "50");
    const save = () =>
      user.click(screen.getByRole("button", { name: "Save the node" }));
    await save();
    await waitFor(() => expect(refusals).toHaveLength(2));
    await type("20");
    await act(async () => refusals[1]?.());
    expect(
      await screen.findByText("Position: changed by someone else too"),
    ).toBeDefined();
    expect(x).toHaveProperty("value", "50");
    await save();
    await waitFor(() => expect(batches(calls)).toHaveLength(3));
    expect(batches(calls)[2]).toEqual([
      {
        type: "node.move",
        payload: { nodes: [{ id: "nd_quay", position: { x: 70, y: 20 } }] },
        expected_rev: { nd_quay: 2 },
      },
    ]);
  });

  it("says what another session had changed under that, once the server refused it for that, rather than write over it", async () => {
    const user = userEvent.setup();
    const theirs = { ...quay, title: "Quay East", rev: 2 };
    let refuse = () => {};
    const calls = pages((index) => {
      if (index === 0) {
        return new Promise((_, reject) => {
          refuse = () => reject(conflictOf(theirs));
        });
      }
      if (index === 1) {
        throw conflictOf(theirs);
      }
      return undefined;
    });
    const { app, realtime } = await openBoard();
    const own: Command = {
      type: "node.update",
      payload: { id: "nd_quay", title: "Quay North" },
      expected_rev: { nd_quay: 1 },
    };
    let sent: Promise<unknown> | undefined;
    act(() => {
      sent = app.documents
        .get(testProject.id)
        .send([own])
        .catch((error: unknown) => error);
    });
    await waitFor(() => expect(batches(calls)).toHaveLength(1));
    act(() =>
      realtime.send(
        testProject.id,
        [
          {
            type: "node.update",
            payload: { id: "nd_quay", title: theirs.title },
          },
        ],
        [{ id: "nd_quay", rev: 2 }],
      ),
    );
    await select(user, /^Quay North, /);
    const panel = await inspectorOf(user, "Quay North");
    const title = within(panel).getByLabelText("Title");
    await user.click(title);
    await act(async () => {
      refuse();
      await sent;
    });
    // The user is in the form, which holds what it showed.
    expect(title).toHaveProperty("value", "Quay North");
    await user.type(title, " Street");
    const save = () =>
      user.click(screen.getByRole("button", { name: "Save the node" }));
    await save();
    expect(
      await screen.findByText(
        "Title: now “Quay East”, yours “Quay North Street”",
      ),
    ).toBeDefined();
    expect(batches(calls)).toHaveLength(2);
    expect(batches(calls)[1]?.[0]?.expected_rev).toEqual({ nd_quay: 1 });
    await save();
    await waitFor(() => expect(batches(calls)).toHaveLength(3));
    expect(batches(calls)[2]).toEqual([
      {
        type: "node.update",
        payload: { id: "nd_quay", title: "Quay North Street" },
        expected_rev: { nd_quay: 2 },
      },
    ]);
  });
});
