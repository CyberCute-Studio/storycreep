import type { ProjectBody } from "@storycreep/shared/api";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Engine } from "../canvas/engine";
import { inspectorCommentsId } from "../canvas/Inspector";
import { parallelReads } from "../document/whole";
import { World } from "../test/analysis";
import { renderApp, testSession } from "../test/app";
import { fakeApi, refused, startPage, testProject } from "../test/fake";
import { expression, richText, testProjectId, text } from "../test/play";
import { fakeRealtime } from "../test/realtime";
import { firstShown } from "./WhyGated";

// "Why is this gated?" (PRD FR-DEP-05, plan note N149), in the inspector of
// a node and of a connection: what it says is what the engine explains
// (analysis/gating.test.ts), as the page shows it, once the page has read
// the project, and as it changes.

// PixiJS needs WebGL or a 2D canvas, which jsdom has neither of: the page's
// tests draw with an engine that draws nothing.
vi.mock("../canvas/engine", () => ({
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

/**
 * Answers the pages of w's project to an account of role, but for the
 * operations that refuse, given the board that they read, if any, throws a
 * refusal of, once what it returns has settled, and for the content of a
 * board that w does not have, which is not there, and records what they ask.
 */
function answer(
  w: World,
  {
    role = "owner",
    refuse = () => {},
  }: {
    role?: ProjectBody["role"];
    refuse?: (operation: string, board?: string) => void | Promise<void>;
  } = {},
) {
  const page = (items: unknown[]) => ({ items, next_cursor: null });
  return fakeApi(async (operation, input) => {
    const path = (input as { path?: Record<string, string> } | undefined)?.path;
    await refuse(operation, path?.board_id);
    const onBoard = <T extends { board_id: string }>(items: T[]) => {
      if (!w.boards.some((b) => b.id === path?.board_id)) {
        throw refused(404, { code: "not_found" });
      }
      return page(items.filter((i) => i.board_id === path?.board_id));
    };
    switch (operation) {
      case "getProject":
        return {
          ...testProject,
          id: testProjectId,
          role,
          entry: w.entry,
          functions: w.functions,
        };
      case "listVariables":
        return page(w.variables);
      case "listComponentTypes":
        return page(w.componentTypes);
      case "listComponents":
        return page(w.components.map(({ attributes, description, ...c }) => c));
      case "getComponent":
        return w.components.find((c) => c.id === path?.component_id);
      case "listBoards":
        return page(w.boards);
      case "listBoardNodes":
        return onBoard(w.nodes);
      case "listBoardConnections":
        return onBoard(w.connections);
      case "listFolders":
      case "listTags":
      case "listNodeReferrers":
      case "listValidationMutes":
        return page([]);
      case "getNodeStatistics":
        return { words: 1, characters: 4, choices: 0, conditions: 0 };
    }
    const body = startPage(operation);
    if (body === undefined) {
      throw new Error(`unexpected ${operation}`);
    }
    return body;
  });
}

/** Opens the board of node in w's project, with node selected, which opens the inspector of a user who may change it, and returns the inspector's section that explains why the node is gated. */
async function openNode(w: World, node: string, realtime = fakeRealtime()) {
  const board = w.nodeOf(node).board_id;
  renderApp(`/projects/${testProjectId}/boards/${board}?node=${node}`, {
    session: testSession,
    realtime,
  });
  return section();
}

/** Returns the section of the inspector that is open. */
function section(): Promise<HTMLElement> {
  return screen.findByRole("region", { name: "Why is this gated?" });
}

/** Has the section show its explanation, and returns its verdict once it has one. */
async function explain(user: UserEvent, within_: HTMLElement) {
  await user.click(
    within(within_).getByRole("button", { name: "Show the explanation" }),
  );
  const status = within(within_).getByRole("status");
  await waitFor(() => expect(status.textContent).not.toMatch(/^(Reading|$)/));
  return status.textContent;
}

/** Returns the text of each item of the list of name in the section, of its own items alone. */
function listed(of: HTMLElement, name: string): string[] {
  return [...within(of).getByRole("list", { name }).children].map((li) =>
    (li.textContent ?? "").replace(/\s+/g, " ").trim(),
  );
}

/** A world whose node Goal is behind a condition that a script of another board makes hold, and an else. */
function gatedWorld() {
  const w = new World();
  w.boardOf(w.main).name = "Harbour";
  w.variable(false, false, { key: "met", type: "bool" });
  w.variables[0].default = false;
  w.variable(false, false, { key: "gold" });
  const market = w.board("Market");
  w.boardOf(market).name = "Market";
  const stall = w.element(market, { title: "Stall" });
  w.nodeOf(stall).on_enter = expression("met = true");
  const middle = w.element(w.main, { title: "Middle" });
  const crossroads = w.branch(w.main, { title: "Crossroads" });
  const rich = w.output(crossroads, "gold >= 3");
  const otherwise = w.output(crossroads, "else");
  const goal = w.element(w.main, { title: "Goal" });
  const choice = w.connect(w.start, middle, {
    label: richText(text("Ask her")),
    condition: expression("met"),
  });
  w.connect(middle, crossroads);
  w.connectOutput(crossroads, rich, w.end);
  w.connectOutput(crossroads, otherwise, goal);
  return { w, market, stall, middle, goal, choice };
}

describe("why a node is gated", () => {
  // Verifies: FR-DEP-05/AC1
  it("lists the conditions along a path in plain language, and names the sites that write what they read, each a link", async () => {
    const user = userEvent.setup();
    const { w, market, stall, goal } = gatedWorld();
    answer(w);
    const why = await openNode(w, goal);
    // Nothing is worked out, or read for it, before it is asked for.
    expect(within(why).queryByRole("status")).toBeNull();
    expect(await explain(user, why)).toBe(
      "The flow can reach this node once each of the 2 conditions below holds as it comes to it.",
    );
    expect(listed(why, "Conditions along the path")).toEqual([
      "Start → Middle · choice “Ask her”This must hold: met is true",
      "Crossroads → Goal · output “else”For no earlier output to be taken, this must hold: gold is less than 3",
    ]);
    expect(listed(why, "What the conditions depend on")).toEqual([
      "metWritten by:The on-enter script of Stall · Market",
      "goldNo script that compiles writes it, so it stays 0 unless the game sets it.",
    ]);
    const site = within(why).getByRole("link", {
      name: "The on-enter script of Stall",
    });
    expect(site.getAttribute("href")).toBe(
      `/app/projects/${testProjectId}/boards/${market}?node=${stall}`,
    );
    // The path whole, of its nodes without a condition too, whose links are
    // made only once it is unfolded.
    const lists = within(why).getAllByRole("list").length;
    await user.click(within(why).getByText("The whole path, 4 nodes"));
    await waitFor(() =>
      expect(within(why).getAllByRole("list")).toHaveLength(lists + 1),
    );
    expect(
      [...within(why).getAllByRole("list")]
        .at(-1)
        ?.textContent?.replace(/\s+/g, " "),
    ).toBe("StartMiddleCrossroadsGoal");
    // A link opens its node on the canvas, whose inspector this then is.
    await user.click(
      within(
        within(why).getByRole("list", { name: "Conditions along the path" }),
      ).getByRole("link", { name: "Middle" }),
    );
    await screen.findByRole("heading", { name: "Middle", level: 2 });
    expect(
      within(await section()).getByRole("button", {
        name: "Show the explanation",
      }),
    ).toBeDefined();
  });

  // Verifies: FR-DEP-05/AC2
  it("names the condition that can never hold, of every path, or says that no path leads there, as the project changes", async () => {
    const user = userEvent.setup();
    const { w, stall, goal } = gatedWorld();
    delete w.nodeOf(stall).on_enter;
    const other = w.connect(w.start, goal, {
      condition: expression("gold > 5 and gold < 3"),
    });
    answer(w);
    const realtime = fakeRealtime();
    const why = await openNode(w, goal, realtime);
    expect(await explain(user, why)).toBe(
      "The flow never reaches this node: every path to it is closed, for the reasons below.",
    );
    const said = [
      ...listed(why, "Conditions along the path"),
      ...listed(why, "Conditions that close every other path"),
    ];
    expect(said).toEqual([
      "Start → Goal · a choice without a labelThis must hold: gold is more than 5 and gold is less than 3This can never hold.",
      "Start → Middle · choice “Ask her”This must hold: met is trueThis can never hold.",
    ]);
    expect(listed(why, "What the conditions depend on")).toContain(
      "metNo script that compiles writes it, so it stays false unless the game sets it.",
    );

    // Another session's change of the choice's condition opens the path.
    const hide = within(why).getByRole("button", {
      name: "Hide the explanation",
    });
    act(() =>
      realtime.send(
        testProjectId,
        [
          {
            type: "connection.update",
            payload: { id: other, condition: "" },
          },
        ],
        [{ id: other, rev: 2 }],
      ),
    );
    const status = within(why).getByRole("status");
    await waitFor(() =>
      expect(status.textContent).toBe(
        "The flow can reach this node without any condition.",
      ),
    );
    expect(document.activeElement).toBe(hide);
    await user.click(hide);
    expect(within(why).queryByRole("status")).toBeNull();
  });

  it("says what a function of the game's must give, and does not say that it never does", async () => {
    const user = userEvent.setup();
    const { w, goal, choice } = gatedWorld();
    w.functions = [
      {
        name: "has_item",
        parameters: [{ name: "item", type: "string" }],
        returns: "bool",
        pure: true,
      },
    ];
    w.connectionOf(choice).condition = expression('not has_item("lamp")');
    answer(w);
    const why = await openNode(w, goal);
    expect(await explain(user, why)).toBe(
      "The flow can reach this node once each of the 2 conditions below holds as it comes to it.",
    );
    expect(listed(why, "Conditions along the path")[0]).toBe(
      "Start → Middle · choice “Ask her”This must hold: it is not so that (the result of the game's function has_item for “lamp” is true)",
    );
  });

  // Verifies: FR-DEP-05/AC2
  it("says that no path leads to a node, to a viewer too, whose inspector has it above the comments", async () => {
    const user = userEvent.setup();
    const { w } = gatedWorld();
    const lone = w.element(w.main, { title: "Lone" });
    answer(w, { role: "viewer" });
    const opened = openNode(w, lone);
    await user.click(await screen.findByRole("button", { name: "Inspector" }));
    const why = await opened;
    expect(await explain(user, why)).toBe(
      "No path leads to this node, from the entry of any board, whatever the conditions.",
    );
    expect(within(why).queryAllByRole("list")).toEqual([]);
    const comments = document.getElementById(inspectorCommentsId);
    expect(comments?.textContent).toBe("Comments");
    expect(
      why.compareDocumentPosition(comments as HTMLElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("starts at another board's entry where no path from the node's own board's comes there, and says so", async () => {
    const user = userEvent.setup();
    const { w, market, goal } = gatedWorld();
    const cellar = w.element(market, { title: "Cellar" });
    w.setEntry(market, w.element(market, { title: "Gate" }));
    w.nodeOf(goal).is_ending = false;
    w.connect(goal, w.jumper(w.main, cellar));
    answer(w);
    const why = await openNode(w, cellar);
    await explain(user, why);
    expect(within(why).getByText(/^The path starts at/).textContent).toBe(
      "The path starts at another board's entry: Start · Harbour",
    );
    expect(
      within(why).getByText(
        "The flow cannot come here from this board's own entry.",
      ),
    ).toBeDefined();
    expect(listed(why, "Conditions along the path")[0]).toBe(
      "Start · Harbour → Middle · Harbour · choice “Ask her”This must hold: met is true",
    );
  });

  it("says that the node's board has no entry, where it has none, rather than that the flow cannot come from it", async () => {
    const user = userEvent.setup();
    const { w, market, goal } = gatedWorld();
    // A cycle, which no connection of the board comes into from without.
    const hub = w.element(market, { title: "Hub" });
    w.connect(hub, hub);
    w.nodeOf(goal).is_ending = false;
    w.connect(goal, w.jumper(w.main, hub));
    answer(w);
    const why = await openNode(w, hub);
    await explain(user, why);
    expect(
      within(why).getByText(
        "This board has no entry, and the flow cannot come here from within it.",
      ),
    ).toBeDefined();
  });

  // The flow starts at each root of a board without an entry, as the rule of
  // unreachable nodes has it (PRD FR-DEP-03), though a jumper may lead there.
  it("says of a node that no connection leads to, on a board without an entry, that nothing on its board gates it", async () => {
    const user = userEvent.setup();
    const { w, stall, goal } = gatedWorld();
    w.nodeOf(goal).is_ending = false;
    w.connect(goal, w.jumper(w.main, stall));
    answer(w);
    const why = await openNode(w, stall);
    expect(await explain(user, why)).toBe(
      "This node counts as a start of the flow, as no connection leads to it and its board has no entry, so nothing on its board gates it.",
    );
  });

  it("starts at the project's entry on a board without an entry, and does not say that the flow cannot come from within the board", async () => {
    const user = userEvent.setup();
    const { w, market } = gatedWorld();
    // A cycle, so that the project's entry is no root of the board.
    const hall = w.element(market, { title: "Hall" });
    const attic = w.element(market, { title: "Attic" });
    w.connect(hall, attic, { condition: expression("met") });
    w.connect(attic, hall);
    w.entry = { board_id: market, node_id: hall };
    answer(w);
    const why = await openNode(w, attic);
    expect(await explain(user, why)).toBe(
      "The flow can reach this node once the condition below holds.",
    );
    expect(within(why).getByText(/^The path starts at/).textContent).toBe(
      "The path starts at the project's entry: Hall",
    );
    expect(within(why).queryByText(/the flow cannot come here/)).toBeNull();
  });

  it("says a value that nothing writes as the conditions say theirs, and leaves to a visited node's own explanation what gates it", async () => {
    const user = userEvent.setup();
    const { w, stall } = gatedWorld();
    w.variable(false, false, { key: "mood", type: "string" });
    w.variables[2].default = "calm";
    const goal = w.element(w.main, { title: "Vault" });
    w.connect(w.start, goal, {
      condition: expression(`mood == "calm" and visited(node("${stall}"))`),
    });
    answer(w);
    const why = await openNode(w, goal);
    await explain(user, why);
    expect(listed(why, "Conditions along the path")[0]).toMatch(
      /mood is “calm” and/,
    );
    expect(listed(why, "What the conditions depend on")).toEqual([
      "moodNo script that compiles writes it, so it stays “calm” unless the game sets it.",
      "Stall · MarketA path leads to this node, whose own explanation says what gates it.",
    ]);
  });

  it("says of a connection after one without a condition that the branch never comes to it, not that it always takes that one", async () => {
    const user = userEvent.setup();
    const { w } = gatedWorld();
    const branch = w.branch(w.main, { title: "Fork" });
    const output = w.output(branch, "gold >= 0");
    const [low, any, last] = ["Low", "Any", "Last"].map((title) =>
      w.element(w.main, { title }),
    );
    w.connect(w.start, branch);
    w.connect(branch, low, {
      from_port: output,
      condition: expression("gold < 5"),
    });
    w.connectOutput(branch, output, any);
    w.connectOutput(branch, output, last);
    answer(w);
    const why = await openNode(w, last);
    // What closes the way is no condition here, but that one has none.
    expect(await explain(user, why)).toBe(
      "The flow never reaches this node: every path to it is closed, for the reasons below.",
    );
    expect(listed(why, "Conditions along the path")[0]).toMatch(
      /has no condition, so the branch never comes to this one\. The earlier one leads to: Any$/,
    );
  });

  it("says of a jumper without a target, and of a choice that leads to it, that the flow ends before it", async () => {
    const user = userEvent.setup();
    const { w } = gatedWorld();
    const jumper = w.jumper(w.main, undefined);
    w.nodeOf(jumper).title = "Nowhere";
    w.connect(w.start, jumper);
    answer(w);
    let why = await openNode(w, jumper);
    expect(await explain(user, why)).toBe(
      "This jumper has no target, or its target is gone or is a jumper itself, so the flow never comes here: it ends at a node whose connection leads here, and cannot start here.",
    );
    cleanup();
    await openNode(w, w.start);
    await user.click(screen.getByRole("button", { name: "Edit choice 3" }));
    await screen.findByRole("heading", { name: "Connection", level: 2 });
    why = await section();
    expect(await explain(user, why)).toBe(
      "This connection leads to a jumper that has no target, or whose target is gone or is a jumper itself, so the flow ends at the node that the connection leaves, and never takes it.",
    );
    expect(within(why).queryAllByRole("list")).toEqual([]);
  });

  it("lists the first sites that write a value, and the rest as its button asks for them, whose first takes the focus", async () => {
    const user = userEvent.setup();
    const { w, market, goal } = gatedWorld();
    for (let i = 0; i < firstShown + 2; i++) {
      w.element(market, {
        title: `Clue ${i + 1}`,
        on_enter: expression("met = true"),
      });
    }
    answer(w);
    const why = await openNode(w, goal);
    await explain(user, why);
    const written = within(why).getByRole("list", { name: "Written by:" });
    expect(written.children).toHaveLength(firstShown);
    // The value and its list describe the button, as another value's may have
    // its name.
    await user.click(
      within(why).getByRole("button", {
        name: "Show 3 more",
        description: "met Written by:",
      }),
    );
    expect(written.children).toHaveLength(firstShown + 3);
    expect(document.activeElement).toBe(
      within(written.children[firstShown] as HTMLElement).getByRole("link"),
    );
    expect(within(why).queryByRole("button", { name: /more$/ })).toBeNull();
  });

  it("lists the first of what the conditions of every path read, and the rest as its button asks for them, whose first takes the focus, though it has no link", async () => {
    const user = userEvent.setup();
    const { w } = gatedWorld();
    const hub = w.element(w.main, { title: "Hub" });
    for (let i = 0; i < firstShown + 3; i++) {
      w.variable(false, false, { key: `key_${i}`, type: "bool" });
      w.variables[w.variables.length - 1].default = false;
      w.connect(w.start, hub, { condition: expression(`key_${i}`) });
    }
    answer(w);
    const why = await openNode(w, hub);
    await explain(user, why);
    const others = within(why).getByRole("list", {
      name: "Conditions that close every other path",
    });
    const reads = within(why).getByRole("list", {
      name: "What the conditions depend on",
    });
    expect(others.children).toHaveLength(firstShown);
    // Those of the path first, and then those of the ways that show.
    expect(reads.children).toHaveLength(firstShown);
    expect(reads.children[0].textContent).toMatch(/^key_0No script/);
    await user.click(
      within(why).getByRole("button", {
        name: "Show 3 more",
        description: "What the conditions depend on",
      }),
    );
    expect(reads.children).toHaveLength(firstShown + 3);
    expect(document.activeElement).toBe(reads.children[firstShown]);
    expect(document.activeElement?.textContent).toMatch(/^key_10No script/);
    // Each list has a button of its own.
    expect(others.children).toHaveLength(firstShown);
    expect(
      within(why).getByRole("button", {
        name: "Show 2 more",
        description: "Conditions that close every other path",
      }),
    ).toBeDefined();
  });

  it("reads what the page has not read of the project once it is shown, and reads on with Try again after a read that failed", async () => {
    const user = userEvent.setup();
    const { w, goal } = gatedWorld();
    const cast = w.componentType("cast", [
      { key: "trust", type: "int", runtime: true },
    ]);
    w.component(cast.id, "elara");
    let limited = true;
    const calls = answer(w, {
      refuse: (operation) => {
        if (operation === "getComponent" && limited) {
          throw refused(429, { code: "rate_limited" }, { "Retry-After": "30" });
        }
      },
    });
    const why = await openNode(w, goal);
    const reads = () =>
      calls.mock.calls.filter(([operation]) => operation === "listBoardNodes")
        .length;
    expect(reads()).toBe(1);
    await user.click(
      within(why).getByRole("button", { name: "Show the explanation" }),
    );
    await waitFor(() =>
      expect(within(why).getByRole("alert").textContent).toBe(
        "The project, which the explanation is worked out from, could not be read. Too many requests. Try again in 30 seconds.",
      ),
    );
    limited = false;
    await user.click(within(why).getByRole("button", { name: "Try again" }));
    expect(document.activeElement).toBe(
      within(why).getByRole("button", { name: "Hide the explanation" }),
    );
    await waitFor(() =>
      expect(within(why).getByRole("status").textContent).toMatch(
        /^The flow can reach this node once/,
      ),
    );
    expect(within(why).queryByRole("alert")).toBeNull();
    expect(reads()).toBe(2);

    // Shown again, it asks the server for nothing, as it does offline of a
    // project that the page holds whole (PRD FR-OFF-05).
    const before = calls.mock.calls.length;
    await user.click(
      within(why).getByRole("button", { name: "Hide the explanation" }),
    );
    expect(await explain(user, why)).toMatch(
      /^The flow can reach this node once/,
    );
    expect(calls.mock.calls.length).toBe(before);
  });

  it("says that an explanation that shows is of the project before a board that the page has yet to read, until it has read it", async () => {
    const user = userEvent.setup();
    const { w, goal } = gatedWorld();
    let read = Promise.resolve();
    answer(w, {
      refuse: (operation) =>
        operation === "listBoardNodes" ? read : undefined,
    });
    const realtime = fakeRealtime();
    const why = await openNode(w, goal, realtime);
    const verdict = await explain(user, why);
    expect(verdict).toMatch(/^The flow can reach this node once[^.]*\.$/);
    const first = Promise.withResolvers<void>();
    read = first.promise;
    const attic = w.board("Attic");
    const { name, slug, order } = w.boardOf(attic);
    act(() =>
      realtime.send(
        testProjectId,
        [{ type: "board.create", payload: { id: attic, name, slug, order } }],
        [{ id: attic, rev: 1 }],
      ),
    );
    const reading = `${verdict} The explanation that shows is of the project as it was before. Reading the project…`;
    const status = within(why).getByRole("status");
    await waitFor(() => expect(status.textContent).toBe(reading));
    // The alert says it in its place once the read has failed, and the
    // verdict again as Try again reads on.
    first.reject(refused(503, { code: "unavailable" }));
    const alert = await within(why).findByRole("alert");
    expect(alert.textContent).toMatch(/as it was before\.$/);
    expect(status.textContent).toBe(verdict);
    const second = Promise.withResolvers<void>();
    read = second.promise;
    await user.click(within(why).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(status.textContent).toBe(reading));
    expect(within(why).queryByRole("alert")).toBeNull();
    second.resolve();
    await waitFor(() => expect(status.textContent).toBe(verdict));
  });

  // The page holds a board that another session deleted until the channel
  // tells it so, which it does not while it is not live: the server has no
  // content of it, now or as Try again asks once more.
  it("leaves out a board that another session deleted, which the page has not heard of, rather than say that the project could not be read", async () => {
    const user = userEvent.setup();
    const { w, goal } = gatedWorld();
    const attic = w.board("Attic");
    const calls = answer(w);
    const why = await openNode(w, goal);
    w.boards = w.boards.filter((b) => b.id !== attic);
    await user.click(
      within(why).getByRole("button", { name: "Show the explanation" }),
    );
    await waitFor(() =>
      expect(within(why).getByRole("status").textContent).toMatch(
        /^The flow can reach this node once/,
      ),
    );
    expect(within(why).queryByRole("alert")).toBeNull();
    expect(listed(why, "What the conditions depend on")[0]).toMatch(/Stall/);
    expect(
      calls.mock.calls.filter(
        ([operation, input]) =>
          operation === "listBoardNodes" &&
          (input as { path: { board_id: string } }).path.board_id === attic,
      ),
    ).toHaveLength(1);
  });

  // Another session deletes most of the project's boards at once, as by a
  // restoration of a release that lacks them, of which the page learns by the
  // tree that it reads again for the first of them that it finds gone, or, as
  // that read is under way, by the channel.
  it.each([
    { by: "the tree that it reads again", live: false, trees: parallelReads },
    { by: "the channel", live: true, trees: 0 },
  ])(
    "asks the server for no more of many boards that another session deleted once $by tells it of them all",
    async ({ live, trees }) => {
      const user = userEvent.setup();
      const { w, goal } = gatedWorld();
      const gone = Array.from({ length: 12 }, (_, i) => w.board(`Attic ${i}`));
      // One that stays, which the page has yet to read as it finds them gone.
      const cove = w.board("Cove");
      const realtime = fakeRealtime();
      let told = !live;
      const calls = answer(w, {
        refuse: (operation, board) => {
          if (
            operation === "listBoardNodes" &&
            !told &&
            gone.includes(board ?? "")
          ) {
            told = true;
            realtime.send(
              testProjectId,
              gone.map((id) => ({ type: "board.delete", payload: { id } })),
              gone.map((id) => ({ id, rev: 2 })),
            );
          }
        },
      });
      const why = await openNode(w, goal, realtime);
      if (live) {
        act(() => realtime.hold(testProjectId));
      }
      w.boards = w.boards.filter((b) => !gone.includes(b.id));
      calls.mockClear();
      expect(await explain(user, why)).toMatch(
        /^The flow can reach this node once/,
      );
      expect(within(why).queryByRole("alert")).toBeNull();
      const read = calls.mock.calls
        .filter(([operation]) => operation === "listBoardNodes")
        .map(
          ([, input]) =>
            (input as { path: { board_id: string } }).path.board_id,
        );
      expect(read).toContain(cove);
      expect(read.filter((id) => gone.includes(id)).length).toBeLessThanOrEqual(
        parallelReads,
      );
      expect(
        calls.mock.calls.filter(([operation]) => operation === "listBoards")
          .length,
      ).toBeLessThanOrEqual(trees);
    },
  );

  // The channel tells the page of the deletion a moment after the server has
  // no content of the board any longer.
  it("says that the project could not be read while a board stays unread, and no longer once the page hears that it was deleted", async () => {
    const user = userEvent.setup();
    const { w, goal } = gatedWorld();
    const attic = w.board("Attic");
    answer(w);
    const realtime = fakeRealtime();
    const why = await openNode(w, goal, realtime);
    act(() => realtime.hold(testProjectId));
    w.boards = w.boards.filter((b) => b.id !== attic);
    await user.click(
      within(why).getByRole("button", { name: "Show the explanation" }),
    );
    expect((await within(why).findByRole("alert")).textContent).toBe(
      "The project, which the explanation is worked out from, could not be read.",
    );
    act(() =>
      realtime.send(
        testProjectId,
        [{ type: "board.delete", payload: { id: attic } }],
        [{ id: attic, rev: 2 }],
      ),
    );
    await waitFor(() =>
      expect(within(why).getByRole("status").textContent).toMatch(
        /^The flow can reach this node once/,
      ),
    );
    expect(within(why).queryByRole("alert")).toBeNull();
  });

  // A script that makes one board after another through the API makes the
  // next as the page reads the one before.
  it("reads on where another session makes a board as the page reads the last that it had not read, rather than say that the project could not be read", async () => {
    const user = userEvent.setup();
    const { w, market, goal } = gatedWorld();
    const realtime = fakeRealtime();
    const made: string[] = [];
    answer(w, {
      refuse: (operation, board) => {
        const name = ["Attic", "Cellar", "Cove"][made.length];
        if (
          operation === "listBoardNodes" &&
          name !== undefined &&
          board === (made.at(-1) ?? market)
        ) {
          const id = w.board(name);
          const { slug, order } = w.boardOf(id);
          made.push(id);
          realtime.send(
            testProjectId,
            [{ type: "board.create", payload: { id, name, slug, order } }],
            [{ id, rev: 1 }],
          );
        }
      },
    });
    const why = await openNode(w, goal, realtime);
    await user.click(
      within(why).getByRole("button", { name: "Show the explanation" }),
    );
    await waitFor(() =>
      expect(within(why).getByRole("status").textContent).toMatch(
        /^The flow can reach this node once[^.]*\.$/,
      ),
    );
    expect(within(why).queryByRole("alert")).toBeNull();
    expect(made).toHaveLength(3);
  });
});

describe("why the explanation cannot be worked out", () => {
  // The document holds what no project does for as long as a change that
  // the server refused waits for the user's review, as a variable made
  // offline whose key another session took meanwhile.
  it("says that two variables have one key, though the page has read the whole project, until they no longer do", async () => {
    const user = userEvent.setup();
    const { w, goal } = gatedWorld();
    const twin = w.variable(false, false, { key: "gold" });
    answer(w);
    const realtime = fakeRealtime();
    const why = await openNode(w, goal, realtime);
    await user.click(
      within(why).getByRole("button", { name: "Show the explanation" }),
    );
    expect((await within(why).findByRole("alert")).textContent).toBe(
      "The project holds something here that no project can, such as two variables, two components, or two attributes with the same key, as while a change of yours that the server refused waits for your review. The explanation is worked out once that is put right.",
    );
    expect(within(why).getByRole("status").textContent).toBe("");
    // Another read of the project would change nothing.
    expect(within(why).queryByRole("button", { name: "Try again" })).toBeNull();
    act(() =>
      realtime.send(
        testProjectId,
        [{ type: "variable.rename", payload: { id: twin, key: "silver" } }],
        [{ id: twin, rev: 2 }],
      ),
    );
    await waitFor(() =>
      expect(within(why).getByRole("status").textContent).toMatch(
        /^The flow can reach this node once/,
      ),
    );
    expect(within(why).queryByRole("alert")).toBeNull();
  });

  it("goes on by itself once the keys no longer clash, though another session made a board meanwhile, which the page has not read", async () => {
    const user = userEvent.setup();
    const { w, goal } = gatedWorld();
    const twin = w.variable(false, false, { key: "gold" });
    const calls = answer(w);
    const realtime = fakeRealtime();
    const why = await openNode(w, goal, realtime);
    await user.click(
      within(why).getByRole("button", { name: "Show the explanation" }),
    );
    await within(why).findByRole("alert");
    const attic = w.board("Attic");
    const { name, slug, order } = w.boardOf(attic);
    act(() =>
      realtime.send(
        testProjectId,
        [
          {
            type: "board.create",
            payload: { id: attic, name, slug, order },
          },
          { type: "variable.rename", payload: { id: twin, key: "silver" } },
        ],
        [
          { id: attic, rev: 1 },
          { id: twin, rev: 2 },
        ],
      ),
    );
    await waitFor(() =>
      expect(within(why).getByRole("status").textContent).toMatch(
        /^The flow can reach this node once/,
      ),
    );
    expect(within(why).queryByRole("alert")).toBeNull();
    expect(
      calls.mock.calls.some(
        ([operation, input]) =>
          operation === "listBoardNodes" &&
          (input as { path: { board_id: string } }).path.board_id === attic,
      ),
    ).toBe(true);
  });

  it("says that an explanation that shows is of the project before two variables had one key, rather than show it as of now", async () => {
    const user = userEvent.setup();
    const { w, goal, choice } = gatedWorld();
    const twin = w.variable(false, false, { key: "silver" });
    answer(w);
    const realtime = fakeRealtime();
    const why = await openNode(w, goal, realtime);
    await explain(user, why);
    const before = listed(why, "Conditions along the path");
    const rename = (key: string, rev: number) =>
      realtime.send(
        testProjectId,
        [
          { type: "variable.rename", payload: { id: twin, key } },
          {
            type: "connection.update",
            payload: { id: choice, condition: "" },
          },
        ],
        [
          { id: twin, rev },
          { id: choice, rev },
        ],
      );
    act(() => rename("gold", 2));
    expect((await within(why).findByRole("alert")).textContent).toMatch(
      /with the same key.*The explanation that shows is of the project as it was before\.$/,
    );
    expect(listed(why, "Conditions along the path")).toEqual(before);
    act(() => rename("silver", 3));
    await waitFor(() => expect(within(why).queryByRole("alert")).toBeNull());
    expect(listed(why, "Conditions along the path")).toEqual([
      expect.stringMatching(/^Crossroads → Goal/),
    ]);
  });

  it("names a value that another session deleted by its key, as the conditions do, while an explanation of before shows, rather than by its ID", async () => {
    const user = userEvent.setup();
    const { w, goal, choice } = gatedWorld();
    const [met] = w.variables;
    const twin = w.variable(false, false, { key: "silver" });
    const cast = w.componentType("cast", [
      { key: "trust", type: "int", runtime: true },
    ]);
    const elara = w.component(cast.id, "elara");
    w.components[0].attributes = { [cast.attributes[0]]: 5 };
    w.connectionOf(choice).condition = expression("met and elara.trust > 1");
    answer(w);
    const realtime = fakeRealtime();
    const why = await openNode(w, goal, realtime);
    await explain(user, why);
    const reads = () => listed(why, "What the conditions depend on");
    const before = reads();
    expect(before).toEqual([
      expect.stringMatching(/^metWritten by/),
      expect.stringMatching(/^elara\.trustNo script/),
      expect.stringMatching(/^gold/),
    ]);
    // Two variables have one key from then on, so that the explanation of
    // before stays.
    act(() =>
      realtime.send(
        testProjectId,
        [
          { type: "variable.rename", payload: { id: twin, key: "gold" } },
          { type: "variable.delete", payload: { id: met.id } },
          { type: "component.delete", payload: { id: elara } },
        ],
        [
          { id: twin, rev: 2 },
          { id: met.id, rev: 2 },
          { id: elara, rev: 2 },
        ],
      ),
    );
    await within(why).findByRole("alert");
    expect(reads()).toEqual(before);
  });

  // The document holds a connection to a node that another session deleted
  // for as long as the refused change that made it waits for the user's
  // review.
  it("says of a connection whose node is gone that the flow never takes it, rather than that it reads the project for ever, or what it said before", async () => {
    const user = userEvent.setup();
    const { w, middle, choice } = gatedWorld();
    const lost = w.element(w.main, { title: "Lost" });
    w.connect(w.start, lost);
    w.nodes = w.nodes.filter((n) => n.id !== lost);
    answer(w);
    const realtime = fakeRealtime();
    const gone =
      "The node that this connection leads to, or the node or the output that it leaves, is gone, so the flow never takes it.";
    await openNode(w, w.start, realtime);
    await user.click(screen.getByRole("button", { name: "Edit choice 3" }));
    await screen.findByRole("heading", { name: "Connection", level: 2 });
    let why = await section();
    expect(await explain(user, why)).toBe(gone);
    expect(within(why).queryByRole("alert")).toBeNull();
    expect(within(why).queryAllByRole("list")).toEqual([]);
    cleanup();

    await openNode(w, w.start, realtime);
    await user.click(screen.getByRole("button", { name: "Edit choice 2" }));
    await screen.findByRole("heading", { name: "Connection", level: 2 });
    why = await section();
    expect(await explain(user, why)).toMatch(/^The flow can take this/);
    const lead = (to: string, rev: number) =>
      act(() =>
        realtime.send(
          testProjectId,
          [
            {
              type: "connection.reconnect",
              payload: { id: choice, to_node_id: to },
            },
          ],
          [{ id: choice, rev }],
        ),
      );
    const status = within(why).getByRole("status");
    lead(lost, 2);
    await waitFor(() => expect(status.textContent).toBe(gone));
    expect(within(why).queryAllByRole("list")).toEqual([]);
    lead(middle, 3);
    await waitFor(() =>
      expect(status.textContent).toMatch(/^The flow can take this/),
    );
  });

  it("says that a part of the app could not be loaded, rather than that the project could not be read, and loads it with Try again", async () => {
    const user = userEvent.setup();
    const { w, goal } = gatedWorld();
    answer(w);
    // Vitest keeps a module that failed to load, unless its modules are let
    // go, and mocks one no longer from the next import on.
    const load = async () => {
      vi.doUnmock("../analysis/gating");
      vi.resetModules();
      await import("../analysis/gating");
    };
    vi.doMock("../analysis/gating", () => {
      throw new TypeError("Failed to fetch dynamically imported module");
    });
    try {
      const why = await openNode(w, goal);
      await user.click(
        within(why).getByRole("button", { name: "Show the explanation" }),
      );
      expect((await within(why).findByRole("alert")).textContent).toBe(
        "The part of the app that works the explanation out could not be loaded. Check your connection and try again, or reload the page.",
      );
      await load();
      await user.click(within(why).getByRole("button", { name: "Try again" }));
      await waitFor(() =>
        expect(within(why).getByRole("status").textContent).toMatch(
          /^The flow can reach this node once/,
        ),
      );
      expect(within(why).queryByRole("alert")).toBeNull();
    } finally {
      await load();
    }
  });
});

describe("why a choice is gated", () => {
  // Verifies: FR-DEP-05/AC1
  it("has the choice's own condition, in the connection's inspector", async () => {
    const user = userEvent.setup();
    const { w } = gatedWorld();
    answer(w);
    await openNode(w, w.start);
    await user.click(screen.getByRole("button", { name: "Edit choice 2" }));
    await screen.findByRole("heading", { name: "Connection", level: 2 });
    const why = await section();
    expect(await explain(user, why)).toBe(
      "The flow can take this connection once the condition below holds.",
    );
    expect(listed(why, "Conditions along the path")).toEqual([
      "Start → Middle · choice “Ask her”This must hold: met is true",
    ]);
  });
});
