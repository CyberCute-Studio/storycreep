import "fake-indexeddb/auto";
import type {
  ApiError,
  ComponentType,
  Contribution,
  Edge,
  MuteItem,
  Node,
  PageContribution,
  PageUsage,
  PageUsageCount,
  Report,
  Variable,
} from "@storycreep/shared/api";
import { NetworkError } from "@storycreep/shared/api";
import { newId } from "@storycreep/shared/ids";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { variableUsagesSource } from "../content/usages";
import { boardPart, type ComponentEntry } from "../document/doc";
import { sentWait } from "../document/sent";
import { projectParts } from "../document/whole";
import { renderApp, testSession } from "../test/app";
import { testConnection, testNode } from "../test/canvas";
import { fakeApi, refused, startPage, testProject } from "../test/fake";
import {
  expression,
  richText,
  testBoard,
  testVariable,
  text,
} from "../test/play";
import { variableUsageCountsQuery } from "../variables/usageCounts";
import { type ShownUsages, useUsagesOrAnalysed } from "./analysis";
import {
  answeredSinceLost,
  askAgain,
  askAgainWait,
  lost,
  orUnanswered,
  unanswered,
} from "./unanswered";

// The validation, the dependency view, and the usage lists while the page
// cannot reach the server (PRD FR-OFF-05, plan notes N100 and N131), as the
// router shows them, over a fake of the API's client: they analyse the
// project's document themselves, its mutes among it, once the browser has
// no connection, or once a read of theirs got no answer, and say so, and
// say that they need a connection where the page has not read the whole
// project.

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

afterEach(() => {
  vi.restoreAllMocks();
  // The query client's manager of the connection is the module's, which a
  // test that went offline would else leave so for the next.
  window.dispatchEvent(new Event("online"));
  onlineManager.setOnline(true);
});

const project = testProject.id;
// The entities' IDs, as the API writes them, which the engine's compiler
// takes alone.
const bdA = newId("board");
const bdB = newId("board");
const ndA = newId("node");
const ndB = newId("node");
const ndC = newId("node");
const ndJ = newId("node");
const ndM = newId("node");
const cnA = newId("connection");
const cnJ = newId("connection");
const harbour = testBoard(bdA, "Harbour", {
  project_id: project,
  entry_node_id: ndA,
});
const elara = testBoard(bdB, "Elara", { project_id: project });
const of = { project_id: project, board_id: bdA };
// Harbour: Greet, its entry, leads to Dead, which no connection leaves, and
// a jumper leads to Elara's Meeting; Island, an ending, the flow never
// reaches. Elara: Meeting, its entry by its being its one root.
const nodes = [
  testNode(ndA, 0, 0, {
    ...of,
    title: "Greet",
    text: richText(text("Hello")),
  }),
  testNode(ndB, 0, 0, { ...of, title: "Dead", text: richText(text("Bye")) }),
  testNode(ndC, 0, 0, {
    ...of,
    title: "Island",
    text: richText(text("Alone")),
    is_ending: true,
  }),
  testNode(ndJ, 0, 0, {
    ...of,
    type: "jumper",
    kind: undefined,
    text: undefined,
    title: "To Elara",
    target: { board_id: bdB, node_id: ndM },
  }),
  testNode(ndM, 0, 0, {
    ...of,
    board_id: bdB,
    title: "Meeting",
    text: richText(text("Elara waits.")),
    is_ending: true,
  }),
];
const connections = [
  testConnection(cnA, ndA, ndB, { ...of, label: richText(text("Leave")) }),
  testConnection(cnJ, ndA, ndJ, {
    ...of,
    order: "W",
    label: richText(text("Visit Elara")),
  }),
];
const mute: MuteItem = {
  entity_type: "node",
  entity_id: ndB,
  code: "dead_end",
  mute: { reason: "The scene ends here.", muted_at: "2026-11-29T10:00:00Z" },
};

/** The server's report, which says what it is, so that a test tells it from the page's own. */
const serverReport: Report = {
  seq: 1,
  findings: [
    {
      code: "dead_end",
      severity: "warning",
      message: "The server's finding.",
      entity_type: "node",
      entity_id: ndB,
      board_id: bdA,
      board_name: "Harbour",
      node_id: ndB,
      node_title: "Dead",
    },
  ],
  muted: [],
  counts: { errors: 0, warnings: 1, infos: 0, muted: 0 },
};

/** What the fake server serves (serve). */
interface Served {
  /** Whether it answers the report, the graph, the contributions to an edge, and a batch, as it does unless this says otherwise. */
  answers?: () => boolean;
  /** Whether it answers a batch, as answers says unless this says otherwise. */
  sends?: () => boolean;
  /** What it answers the report with, serverReport unless this says otherwise, or the refusal that it answers it with, once it resolves. */
  report?: () => Report | ApiError | Promise<Report>;
  /** The project's variables, none unless this says otherwise. */
  variables?: Variable[];
  /** The edges of the graph, none unless this says otherwise. */
  edges?: Edge[];
  /** What it answers the contributions to an edge with, none unless this says otherwise. */
  contributions?: () => PageContribution | Promise<PageContribution>;
  /** Whether it holds a read of the report or of the graph without ever answering it, as a network that drops what it is sent, which it does not unless this says so. */
  stalls?: () => boolean;
  /** The nodes of the boards, the fixture's own unless this says otherwise. */
  boardNodes?: Node[];
  /** The server's usages of a variable or a component, of the read's query, while answers says so. */
  usages?: (query: UsageRead) => PageUsage | Promise<PageUsage>;
  /** The project's component types, none unless this says otherwise. */
  componentTypes?: ComponentType[];
  /** The project's components, none unless this says otherwise. */
  components?: ComponentEntry[];
  /** What it answers a batch with while sends says that it answers one, which it does not unless this says so. */
  applies?: () => unknown;
  /** The usage counts of the project's variables, none unless this says otherwise. */
  counts?: () => PageUsageCount;
}

/** What a read of a list of usages asks for. */
interface UsageRead {
  access?: string;
  use?: string;
  cursor?: string;
}

/**
 * Serves the project, its boards' content, its variables, and its mutes
 * while the browser has a connection, and its report and its graph while
 * answers says so, and else answers neither, nor a batch, as a network
 * without the internet does not.
 */
function serve({
  answers = () => true,
  sends = answers,
  report = () => serverReport,
  variables = [],
  edges = [],
  contributions = () => ({ items: [], next_cursor: null }),
  stalls = () => false,
  boardNodes = nodes,
  usages = () => ({ items: [], next_cursor: null }),
  componentTypes = [],
  components = [],
  applies,
  counts = () => ({ items: [], next_cursor: null }),
}: Served = {}) {
  const page = <T,>(items: T[]) => ({ items, next_cursor: null });
  const unanswered = () => new NetworkError(new TypeError("Failed to fetch"));
  return fakeApi((operation, input) => {
    if (!navigator.onLine) {
      throw unanswered();
    }
    if (
      stalls() &&
      (operation === "validateProject" || operation === "getDependencyGraph")
    ) {
      return new Promise<never>(() => {});
    }
    const path =
      (input as { path?: Record<string, string> } | undefined)?.path ?? {};
    switch (operation) {
      case "getProject":
        return testProject;
      case "listBoards":
        return page([harbour, elara]);
      case "listBoardNodes":
        return page(boardNodes.filter((n) => n.board_id === path.board_id));
      case "listBoardConnections":
        return page(connections.filter((c) => c.board_id === path.board_id));
      case "listValidationMutes":
        return page([mute]);
      case "listVariables":
        return page(variables);
      case "listFolders":
        return page([]);
      case "listComponentTypes":
        return page(componentTypes);
      case "listComponents":
        return page(components);
      case "applyCommands":
        if (sends() && applies !== undefined) {
          return applies();
        }
        throw sends() ? new Error("unexpected applyCommands") : unanswered();
      case "validateProject": {
        if (!answers()) {
          throw unanswered();
        }
        const answer = report();
        if (answer instanceof Error) {
          throw answer;
        }
        return Promise.resolve(answer);
      }
      case "getDependencyGraph":
        if (!answers()) {
          throw unanswered();
        }
        return {
          seq: 1,
          boards: [
            { id: bdA, name: "Harbour", inbound: 0, outbound: 0 },
            { id: bdB, name: "Elara", inbound: 0, outbound: 0 },
          ],
          edges,
        };
      case "listDependencyContributions":
        if (!answers()) {
          throw unanswered();
        }
        return Promise.resolve(contributions());
      case "listVariableUsages":
      case "listComponentUsages":
        if (!answers()) {
          throw unanswered();
        }
        return Promise.resolve(usages((input as { query: UsageRead }).query));
      case "listVariableUsageCounts":
        if (!answers()) {
          throw unanswered();
        }
        return Promise.resolve(counts());
    }
    const answer = startPage(operation);
    if (answer === undefined) {
      throw new Error(`unexpected ${operation}`);
    }
    return answer;
  });
}

/** Has the page's document of the project read the whole of it, as the device's copy holds it. */
async function readWhole(router: ReturnType<typeof renderApp>["router"]) {
  const doc = router.options.context.documents.get(project);
  await Promise.all(
    [...projectParts, boardPart(bdA), boardPart(bdB)].map((part) =>
      doc.load(part),
    ),
  );
}

/** Makes the browser say that it has no connection, as the page reads it (useOnline). */
function goOffline() {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  act(() => {
    window.dispatchEvent(new Event("offline"));
  });
}

/** Makes the browser say that it has a connection again. */
function goOnline() {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  act(() => {
    window.dispatchEvent(new Event("online"));
  });
}

/** The edge of the jumper of Harbour to Elara's Meeting, as the server's graph holds it. */
const jumperEdge: Edge = {
  from_board_id: bdA,
  to_board_id: bdB,
  kind: "jumper",
  contributions: 1,
};

const analysedHere = /^This device cannot reach the server now/;
const unread =
  "This page needs a connection: without one, it works on the whole project, which this tab has not read.";
const listsUnread =
  "This needs a connection: without one, it is worked out from the whole project, which this tab has not read.";

describe("the validation while the page cannot reach the server", () => {
  // Verifies: FR-OFF-05/AC1
  it("validates the project's document itself, its mutes among it, as the server would, and the server's report once it is back", async () => {
    serve();
    const { router } = renderApp(`/projects/${project}/validation`, {
      session: testSession,
    });
    await screen.findByText("The server's finding.");
    expect(screen.queryByText(analysedHere)).toBeNull();
    await readWhole(router);
    goOffline();
    await screen.findByText(analysedHere);
    const warnings = screen.getByRole("heading", {
      level: 2,
      name: "Warning (1)",
    }).parentElement as HTMLElement;
    expect(
      within(warnings).getByText(
        "The flow never reaches this node from the entry of any board, whatever the conditions.",
      ),
    ).toBeDefined();
    const muted = screen.getByRole("heading", {
      level: 2,
      name: "Muted (1)",
    }).parentElement as HTMLElement;
    expect(
      within(muted).getByText(
        "No connection leaves this element, and it is not marked as an ending, so the flow stops here.",
      ),
    ).toBeDefined();
    expect(
      within(muted).getByText(/The scene ends here\./, { exact: false }),
    ).toBeDefined();
    expect(screen.queryByText("The server's finding.")).toBeNull();
    goOnline();
    await screen.findByText("The server's finding.");
    expect(screen.queryByText(analysedHere)).toBeNull();
  });

  it("validates itself once its read of the server got no answer, as on a network without the internet", async () => {
    let answers = true;
    serve({ answers: () => answers });
    const { router } = renderApp(`/projects/${project}/validation`, {
      session: testSession,
    });
    await screen.findByText("The server's finding.");
    await readWhole(router);
    answers = false;
    // Another session's change, as the channel would bring, has the page
    // read the report again, which gets no answer.
    await act(() =>
      router.options.context.queryClient.invalidateQueries({
        queryKey: ["projects", project, "validation"],
      }),
    );
    await screen.findByText(analysedHere, undefined, { timeout: 5_000 });
    expect(screen.getByRole("heading", { level: 2, name: "Muted (1)" }));
  });

  it("validates itself once a change of the page's got no answer, with the change, rather than show what the server answered before", async () => {
    let answers = true;
    serve({ answers: () => answers });
    const { router } = renderApp(`/projects/${project}/validation`, {
      session: testSession,
      offline: { online: () => navigator.onLine },
    });
    await screen.findByText("The server's finding.");
    await readWhole(router);
    answers = false;
    // A mute made on a network without the internet, which no operation
    // follows, as the server never gets it, and no read either but the
    // page's own.
    await act(() =>
      router.options.context.documents.get(project).send([
        {
          type: "validation.mute",
          payload: {
            entity_id: ndC,
            code: "node_unreachable",
            reason: "For a later chapter.",
          },
        },
      ]),
    );
    await screen.findByText(analysedHere, undefined, { timeout: 5_000 });
    expect(screen.getByRole("heading", { level: 2, name: "Muted (2)" }));
    expect(screen.queryByText("The server's finding.")).toBeNull();
  });

  it("validates itself while a change of the page's waits for the server, rather than show what the server answers of before it", async () => {
    let sends = true;
    serve({ sends: () => sends });
    const { router } = renderApp(`/projects/${project}/validation`, {
      session: testSession,
      offline: { online: () => navigator.onLine },
    });
    await screen.findByText("The server's finding.");
    await readWhole(router);
    // A mute that gets no answer, as on a network whose connection to the
    // server fails, while the server answers the page's reads, as it
    // answers them before the mute reaches it.
    sends = false;
    await act(() =>
      router.options.context.documents.get(project).send([
        {
          type: "validation.mute",
          payload: {
            entity_id: ndC,
            code: "node_unreachable",
            reason: "For a later chapter.",
          },
        },
      ]),
    );
    await screen.findByText(analysedHere, undefined, { timeout: 5_000 });
    expect(screen.getByRole("heading", { level: 2, name: "Muted (2)" }));
    // Another session's change, as the channel would bring, has the page
    // read nothing of the server while the mute waits.
    await act(() =>
      router.options.context.queryClient.invalidateQueries({
        queryKey: ["projects", project, "validation"],
      }),
    );
    expect(screen.queryByText("The server's finding.")).toBeNull();
    expect(screen.getByText(analysedHere)).toBeDefined();
  });

  it("shows the server's refusal once the browser is online again, rather than go on validating itself", async () => {
    let report: () => Report | ApiError = () => serverReport;
    serve({ report: () => report() });
    const { router } = renderApp(`/projects/${project}/validation`, {
      session: testSession,
    });
    await screen.findByText("The server's finding.");
    await readWhole(router);
    goOffline();
    await screen.findByText(analysedHere);
    report = () => refused(403, { code: "forbidden" });
    goOnline();
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Something went wrong",
      }),
    ).toBeDefined();
    expect(screen.queryByText(analysedHere)).toBeNull();
  });

  it("shows the server's refusal of a read after one that got no answer, rather than go on validating itself", async () => {
    let answers = true;
    let report: () => Report | ApiError = () => serverReport;
    serve({ answers: () => answers, report: () => report() });
    const { router } = renderApp(`/projects/${project}/validation`, {
      session: testSession,
    });
    await screen.findByText("The server's finding.");
    await readWhole(router);
    answers = false;
    const readAgain = () =>
      act(() =>
        router.options.context.queryClient.invalidateQueries({
          queryKey: ["projects", project, "validation"],
        }),
      );
    await readAgain();
    await screen.findByText(analysedHere, undefined, { timeout: 5_000 });
    // The server answers again, and refuses the read, as once the account
    // may no longer see the project.
    answers = true;
    report = () => refused(403, { code: "forbidden" });
    await readAgain();
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Something went wrong",
      }),
    ).toBeDefined();
    expect(screen.queryByText(analysedHere)).toBeNull();
  });

  it("asks the server again as its error page is tried again, after the server refused a read after one that got no answer", async () => {
    let answers = true;
    let report: () => Report | ApiError = () => serverReport;
    serve({ answers: () => answers, report: () => report() });
    const user = userEvent.setup();
    const { router } = renderApp(`/projects/${project}/validation`, {
      session: testSession,
    });
    await screen.findByText("The server's finding.");
    await readWhole(router);
    answers = false;
    const readAgain = () =>
      act(() =>
        router.options.context.queryClient.invalidateQueries({
          queryKey: ["projects", project, "validation"],
        }),
      );
    await readAgain();
    await screen.findByText(analysedHere, undefined, { timeout: 5_000 });
    answers = true;
    report = () => refused(403, { code: "forbidden" });
    await readAgain();
    await screen.findByRole("heading", {
      level: 1,
      name: "Something went wrong",
    });
    // The server answers the read again, as once the account may see the
    // project again, which Try again asks it for.
    report = () => serverReport;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("The server's finding.");
    expect(screen.queryByText(analysedHere)).toBeNull();
  });

  it("goes on showing the server's report where a read got no answer for a moment, and the server's next, rather than say that it needs a connection", async () => {
    // The server's reads that get no answer, as on a network that fails
    // for a moment, before it answers again.
    let unansweredReads = 0;
    let report: () => Report = () => serverReport;
    serve({
      answers: () => {
        if (unansweredReads === 0) {
          return true;
        }
        unansweredReads--;
        return false;
      },
      report: () => report(),
    });
    const { router } = renderApp(`/projects/${project}/validation`, {
      session: testSession,
    });
    await screen.findByText("The server's finding.");
    unansweredReads = 1;
    report = () => ({
      ...serverReport,
      findings: [
        {
          ...serverReport.findings[0],
          message: "The server's finding, after.",
        },
      ],
    });
    // Another session's change, as the channel would bring, has the page
    // read the report again, which gets no answer the first time.
    act(() => {
      void router.options.context.queryClient.invalidateQueries({
        queryKey: ["projects", project, "validation"],
      });
    });
    await waitFor(() => expect(unansweredReads).toBe(0));
    expect(screen.getByText("The server's finding.")).toBeDefined();
    expect(screen.queryByText(unread)).toBeNull();
    expect(screen.queryByText(analysedHere)).toBeNull();
    await screen.findByText("The server's finding, after.", undefined, {
      timeout: 5_000,
    });
    expect(screen.queryByText(unread)).toBeNull();
    expect(screen.queryByText(analysedHere)).toBeNull();
  });

  it("asks the server again as its error page is tried again, after the server refused the read of the page opened again once the connection was back", async () => {
    let report: () => Report | ApiError = () => serverReport;
    serve({ report: () => report() });
    const user = userEvent.setup();
    const { router } = renderApp(`/projects/${project}/validation`, {
      session: testSession,
    });
    await screen.findByText("The server's finding.");
    await act(() =>
      router.navigate({
        to: "/projects/$projectId",
        params: { projectId: project },
      }),
    );
    await screen.findByRole("link", { name: "Elara" });
    goOffline();
    goOnline();
    // The server refuses the read of the page opened again, as for a
    // moment that the account may not see the project, and then answers.
    report = () => refused(403, { code: "forbidden" });
    await act(() =>
      router.navigate({
        to: "/projects/$projectId/validation",
        params: { projectId: project },
      }),
    );
    await screen.findByRole("heading", {
      level: 1,
      name: "Something went wrong",
    });
    report = () => ({
      ...serverReport,
      findings: [
        {
          ...serverReport.findings[0],
          message: "The server's finding, after.",
        },
      ],
    });
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("The server's finding, after.");
    expect(screen.queryByText("The server's finding.")).toBeNull();
  });

  it("opens validating itself while a change of the page's waits for the server, rather than wait for a read that the server does not answer", async () => {
    let sends = true;
    let stalls = false;
    serve({ sends: () => sends, stalls: () => stalls });
    const { router } = renderApp(`/projects/${project}`, {
      session: testSession,
      offline: { online: () => navigator.onLine },
    });
    await screen.findByRole("link", { name: "Elara" });
    await readWhole(router);
    // A mute that gets no answer, as on a network that drops what the page
    // sends, and holds its reads without an answer.
    sends = false;
    stalls = true;
    const doc = router.options.context.documents.get(project);
    await act(() =>
      doc.send([
        {
          type: "validation.mute",
          payload: {
            entity_id: ndC,
            code: "node_unreachable",
            reason: "For a later chapter.",
          },
        },
      ]),
    );
    await waitFor(() => expect(doc.store.getState().holding).toBe(true), {
      timeout: 5_000,
    });
    act(() => {
      void router.navigate({
        to: "/projects/$projectId/validation",
        params: { projectId: project },
      });
    });
    await screen.findByText(analysedHere, undefined, { timeout: 5_000 });
    expect(screen.getByRole("heading", { level: 2, name: "Muted (2)" }));
  });

  it("shows no report that it read before the connection went, once it is back, as of a page opened again", async () => {
    let report: () => Report | Promise<Report> = () => serverReport;
    serve({ report: () => report() });
    const { router } = renderApp(`/projects/${project}/validation`, {
      session: testSession,
    });
    await screen.findByText("The server's finding.");
    await act(() =>
      router.navigate({
        to: "/projects/$projectId",
        params: { projectId: project },
      }),
    );
    await screen.findByRole("link", { name: "Elara" });
    goOffline();
    goOnline();
    // The server answers the read again once the test says, as one that
    // waits for the changes made offline to be sent.
    let answer = () => {};
    const after: Report = {
      ...serverReport,
      findings: [
        {
          ...serverReport.findings[0],
          message: "The server's finding, after.",
        },
      ],
    };
    report = () =>
      new Promise((resolve) => {
        answer = () => resolve(after);
      });
    await act(() =>
      router.navigate({
        to: "/projects/$projectId/validation",
        params: { projectId: project },
      }),
    );
    expect(await screen.findByText("Reading the validation…")).toBeDefined();
    expect(screen.queryByText("The server's finding.")).toBeNull();
    act(() => answer());
    await screen.findByText("The server's finding, after.");
  });

  it("validates the device's copy at once as the page loads offline, rather than say first that it needs a connection", async () => {
    serve();
    const first = renderApp(`/projects/${project}/validation`, {
      session: testSession,
      offline: { online: () => navigator.onLine },
    });
    await screen.findByText("The server's finding.");
    await waitFor(() =>
      expect(first.offline?.store.getState().pins.get(project)?.status).toBe(
        "ready",
      ),
    );
    first.unmount();
    goOffline();
    renderApp(`/projects/${project}/validation`, {
      session: testSession,
      offline: { online: () => navigator.onLine },
    });
    await screen.findByRole("heading", { level: 1, name: "Validation" });
    expect(screen.queryByText(unread)).toBeNull();
    expect(screen.getByText(analysedHere)).toBeDefined();
    expect(screen.getByRole("heading", { level: 2, name: "Muted (1)" }));
  });

  it("says that it needs a connection where the page has not read the whole project", async () => {
    serve();
    renderApp(`/projects/${project}/validation`, { session: testSession });
    await screen.findByText("The server's finding.");
    goOffline();
    await screen.findByText(unread);
  });
});

describe("the dependency view while the page cannot reach the server", () => {
  // Verifies: FR-OFF-05/AC1
  it("analyses the project's document itself, each dependency with its contributions, as the server would", async () => {
    serve();
    const user = userEvent.setup();
    const { router } = renderApp(`/projects/${project}/dependencies`, {
      session: testSession,
    });
    await screen.findByText("No board depends on another.");
    await readWhole(router);
    goOffline();
    await screen.findByText(analysedHere);
    const pairs = screen.getByRole("table", {
      name: "The dependencies between the boards of Harbour",
    });
    const row = within(pairs).getAllByRole("row")[1];
    expect(
      within(row)
        .getAllByRole("cell")
        .map((c) => c.textContent),
    ).toEqual(["Harbour", "Elara", "Jumpers", "1", "Inspect"]);
    await user.click(
      within(row).getByRole("button", {
        name: "Inspect what Elara depends on in Harbour",
      }),
    );
    const inspected = await screen.findByRole("heading", {
      level: 2,
      name: "Elara depends on Harbour",
    });
    const section = inspected.closest("section") as HTMLElement;
    await waitFor(() =>
      expect(within(section).getByRole("link", { name: "To Elara" })),
    );
    expect(within(section).getByRole("link", { name: "Meeting" }));
  });

  it("analyses the project's document itself once a read of an edge's contributions got no answer, as on a network without the internet", async () => {
    let answers = true;
    serve({ answers: () => answers, edges: [jumperEdge] });
    const user = userEvent.setup();
    const { router } = renderApp(`/projects/${project}/dependencies`, {
      session: testSession,
    });
    const inspect = await screen.findByRole("button", {
      name: "Inspect what Elara depends on in Harbour",
    });
    expect(screen.queryByText(analysedHere)).toBeNull();
    await readWhole(router);
    answers = false;
    await user.click(inspect);
    await screen.findByText(analysedHere, undefined, { timeout: 5_000 });
    const inspected = await screen.findByRole("heading", {
      level: 2,
      name: "Elara depends on Harbour",
    });
    const section = inspected.closest("section") as HTMLElement;
    await waitFor(() =>
      expect(within(section).getByRole("link", { name: "To Elara" })),
    );
  });

  it("shows no contributions that it read before the connection went, once it is back", async () => {
    const before: Contribution = {
      from: { site: "node", node_id: ndJ, node_title: "The server's jumper" },
      to: { site: "node", node_id: ndM, node_title: "Meeting" },
    };
    let contributions: () => PageContribution | Promise<PageContribution> =
      () => ({ items: [before], next_cursor: null });
    serve({ edges: [jumperEdge], contributions: () => contributions() });
    const user = userEvent.setup();
    const { router } = renderApp(`/projects/${project}/dependencies`, {
      session: testSession,
    });
    await user.click(
      await screen.findByRole("button", {
        name: "Inspect what Elara depends on in Harbour",
      }),
    );
    await screen.findByRole("link", { name: "The server's jumper" });
    await readWhole(router);
    goOffline();
    await screen.findByText(analysedHere);
    await screen.findByRole("link", { name: "To Elara" });
    // The server answers the contributions again once the test says, as
    // a read that waits for the changes made offline to be sent.
    let answer = () => {};
    contributions = () =>
      new Promise((resolve) => {
        answer = () =>
          resolve({
            items: [
              {
                ...before,
                from: {
                  ...before.from,
                  node_title: "The server's jumper, after",
                },
              },
            ],
            next_cursor: null,
          });
      });
    goOnline();
    await waitFor(() => expect(screen.queryByText(analysedHere)).toBeNull());
    const inspected = screen.getByRole("heading", {
      level: 2,
      name: "Elara depends on Harbour",
    });
    const section = inspected.closest("section") as HTMLElement;
    expect(within(section).getByText("Reading…")).toBeDefined();
    expect(
      within(section).queryByRole("link", { name: "The server's jumper" }),
    ).toBeNull();
    act(() => answer());
    await within(section).findByRole("link", {
      name: "The server's jumper, after",
    });
  });

  it("shows no contributions that it read before a read got no answer, once the server answers again", async () => {
    const before: Contribution = {
      from: { site: "node", node_id: ndJ, node_title: "The server's jumper" },
      to: { site: "node", node_id: ndM, node_title: "Meeting" },
    };
    let answers = true;
    let contributions: () => PageContribution | Promise<PageContribution> =
      () => ({ items: [before], next_cursor: null });
    serve({
      answers: () => answers,
      edges: [jumperEdge],
      contributions: () => contributions(),
    });
    const user = userEvent.setup();
    const { router } = renderApp(`/projects/${project}/dependencies`, {
      session: testSession,
    });
    await user.click(
      await screen.findByRole("button", {
        name: "Inspect what Elara depends on in Harbour",
      }),
    );
    await screen.findByRole("link", { name: "The server's jumper" });
    await readWhole(router);
    // Another session's change, as the channel would bring, has the view
    // read again, on a network without the internet, which gets no answer.
    const readAgain = () =>
      act(() =>
        router.options.context.queryClient.invalidateQueries({
          queryKey: ["projects", project, "dependencies"],
        }),
      );
    answers = false;
    await readAgain();
    await screen.findByText(analysedHere, undefined, { timeout: 5_000 });
    await screen.findByRole("link", { name: "To Elara" });
    let answer = () => {};
    contributions = () =>
      new Promise((resolve) => {
        answer = () =>
          resolve({
            items: [
              {
                ...before,
                from: {
                  ...before.from,
                  node_title: "The server's jumper, after",
                },
              },
            ],
            next_cursor: null,
          });
      });
    answers = true;
    await readAgain();
    await waitFor(() => expect(screen.queryByText(analysedHere)).toBeNull());
    const inspected = screen.getByRole("heading", {
      level: 2,
      name: "Elara depends on Harbour",
    });
    const section = inspected.closest("section") as HTMLElement;
    expect(within(section).getByText("Reading…")).toBeDefined();
    expect(
      within(section).queryByRole("link", { name: "The server's jumper" }),
    ).toBeNull();
    act(() => answer());
    await within(section).findByRole("link", {
      name: "The server's jumper, after",
    });
  });

  it("says that an edge's contributions could not be read where a read of them got no answer while its graph's read answers, and reads them no more of its own accord", async () => {
    // Every try of the contributions gets no answer, as where a network
    // drops their requests alone, while the graph's are answered.
    let tries = 0;
    const calls = serve({
      edges: [jumperEdge],
      contributions: () => {
        tries++;
        throw new NetworkError(new TypeError("Failed to fetch"));
      },
    });
    const graphs = () =>
      calls.mock.calls.filter(([op]) => op === "getDependencyGraph").length;
    const user = userEvent.setup();
    renderApp(`/projects/${project}/dependencies`, { session: testSession });
    const inspect = await screen.findByRole("button", {
      name: "Inspect what Elara depends on in Harbour",
    });
    const before = graphs();
    await user.click(inspect);
    const inspected = await screen.findByRole("heading", {
      level: 2,
      name: "Elara depends on Harbour",
    });
    const section = inspected.closest("section") as HTMLElement;
    await waitFor(() =>
      expect(within(section).getByRole("alert").textContent).toBe(
        "The server could not be reached. Check your connection, and try again.",
      ),
    );
    // The view read its graph again, once, which answered, and the
    // contributions' read, with its tries, is not made again.
    await waitFor(() => expect(graphs()).toBe(before + 1));
    expect(tries).toBe(4);
    expect(within(section).queryByText("Reading…")).toBeNull();
    expect(screen.queryByText(analysedHere)).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(tries).toBe(4);
    expect(graphs()).toBe(before + 1);
  });

  it("opens analysing itself while a change of the page's waits for the server, rather than wait for a read that the server does not answer", async () => {
    let sends = true;
    let stalls = false;
    serve({ sends: () => sends, stalls: () => stalls });
    const { router } = renderApp(`/projects/${project}`, {
      session: testSession,
      offline: { online: () => navigator.onLine },
    });
    await screen.findByRole("link", { name: "Elara" });
    await readWhole(router);
    sends = false;
    stalls = true;
    const doc = router.options.context.documents.get(project);
    await act(() =>
      doc.send([
        {
          type: "validation.mute",
          payload: {
            entity_id: ndC,
            code: "node_unreachable",
            reason: "For a later chapter.",
          },
        },
      ]),
    );
    await waitFor(() => expect(doc.store.getState().holding).toBe(true), {
      timeout: 5_000,
    });
    act(() => {
      void router.navigate({
        to: "/projects/$projectId/dependencies",
        params: { projectId: project },
      });
    });
    await screen.findByText(analysedHere, undefined, { timeout: 5_000 });
    expect(
      screen.getByRole("button", {
        name: "Inspect what Elara depends on in Harbour",
      }),
    ).toBeDefined();
  });

  it("reads the variables that its filter offers once the browser is online again, where it loaded offline", async () => {
    serve({
      variables: [
        testVariable(newId("variable"), "gold", "int", 0, {
          project_id: project,
        }),
      ],
    });
    const { router } = renderApp(`/projects/${project}`, {
      session: testSession,
    });
    await screen.findByRole("link", { name: "Elara" });
    goOffline();
    await act(() =>
      router.navigate({
        to: "/projects/$projectId/dependencies",
        params: { projectId: project },
      }),
    );
    await screen.findByText(unread);
    goOnline();
    await screen.findByText("No board depends on another.");
    const filter = screen.getByRole("combobox", { name: "Variable" });
    await waitFor(() =>
      expect(within(filter).getByRole("option", { name: "gold" })),
    );
  });
});

describe("the variables' usage counts while the page cannot reach the server", () => {
  it("forget the counts that they read before a change of the page's got no answer, while the list was in its folders' order, rather than show them as the server's once it is sorted by them again", async () => {
    const goldId = newId("variable");
    let sends = true;
    serve({
      variables: [
        testVariable(goldId, "gold", "int", 0, { project_id: project }),
      ],
      sends: () => sends,
      counts: () => ({
        items: [{ variable_id: goldId, reads: 7, writes: 7 }],
        next_cursor: null,
      }),
    });
    const user = userEvent.setup();
    const { router } = renderApp(`/projects/${project}/variables`, {
      session: testSession,
      offline: { online: () => navigator.onLine },
    });
    await user.selectOptions(await screen.findByLabelText("Sort"), "most");
    await screen.findByText("Read 7 times, changed 7 times");
    await user.selectOptions(screen.getByLabelText("Sort"), "tree");
    await readWhole(router);
    const doc = router.options.context.documents.get(project);
    const client = router.options.context.queryClient;
    const { queryKey } = variableUsageCountsQuery(doc);
    const answeredAt = client.getQueryState(queryKey)?.dataUpdatedAt ?? 0;
    expect(answeredSinceLost(answeredAt)).toBe(true);
    // A mute made on a network without the internet, while the browser
    // says that it is online, which the document holds.
    sends = false;
    await act(() =>
      doc.send([
        {
          type: "validation.mute",
          payload: {
            entity_id: ndC,
            code: "node_unreachable",
            reason: "For a later chapter.",
          },
        },
      ]),
    );
    await waitFor(() => expect(answeredSinceLost(answeredAt)).toBe(false), {
      timeout: 5_000,
    });
    expect(client.getQueryState(queryKey)?.data).toBeUndefined();
  });
});

describe("asking the server again", () => {
  /** A read that gets no answer for each of answers that is undefined, and the answer or the refusal of each other, in turn, as the server would give it. */
  function reads(...answers: (string | Error | undefined)[]) {
    return vi.fn(async () => {
      const answer = answers.shift();
      if (answer === undefined) {
        throw new NetworkError(new TypeError("Failed to fetch"));
      }
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    });
  }

  it("tries a read that got no answer once more a moment after, and takes its answer, as of a page that did not lose the server", async () => {
    const before = Date.now();
    const read = reads(undefined, "answered");
    await expect(
      orUnanswered(read, new AbortController().signal, 5),
    ).resolves.toBe("answered");
    expect(read).toHaveBeenCalledTimes(2);
    expect(answeredSinceLost(before)).toBe(true);
  });

  it("gives unanswered where the try after got no answer either, and records that the page lost the server then", async () => {
    const before = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 2));
    const read = reads(undefined, undefined);
    await expect(
      orUnanswered(read, new AbortController().signal, 5),
    ).resolves.toBe(unanswered);
    expect(read).toHaveBeenCalledTimes(2);
    expect(answeredSinceLost(before)).toBe(false);
  });

  it("gives the server's refusal of the try after one that got no answer", async () => {
    const refusal = refused(403, { code: "forbidden" });
    const read = reads(undefined, refusal);
    await expect(
      orUnanswered(read, new AbortController().signal, 5),
    ).rejects.toBe(refusal);
  });

  it("gives unanswered at once while the browser says that it has no connection", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const read = reads(undefined, "answered");
    await expect(
      orUnanswered(read, new AbortController().signal, 60_000),
    ).resolves.toBe(unanswered);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("ends its wait to try again as the read is cancelled", async () => {
    const cancelled = new AbortController();
    const read = reads(undefined, "answered");
    const given = orUnanswered(read, cancelled.signal, 60_000);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    cancelled.abort();
    await expect(given).rejects.toBe(cancelled.signal.reason);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("asks again only while the latest read got no answer, not once the server refused one since", () => {
    expect(askAgain({ state: { data: unanswered, status: "success" } })).toBe(
      askAgainWait,
    );
    expect(askAgain({ state: { data: unanswered, status: "error" } })).toBe(
      false,
    );
    expect(askAgain({ state: { data: serverReport, status: "success" } })).toBe(
      false,
    );
  });
});

describe("the usage lists while the page cannot reach the server", () => {
  const goldId = newId("variable");
  const gold = testVariable(goldId, "gold", "int", 0, { project_id: project });
  // Greet's on-exit script both reads gold and writes it.
  const scripted = nodes.map((n) =>
    n.id === ndA ? { ...n, on_exit: expression("gold += 1") } : n,
  );
  const theServers: PageUsage = {
    items: [
      {
        site: "node_on_exit",
        board_id: bdA,
        board_name: "Harbour",
        node_id: ndC,
        node_title: "The server's site",
      },
    ],
    next_cursor: null,
  };

  // Verifies: FR-OFF-05/AC1
  it("list where a variable is read and changed from the page's own analysis, as the server would, and the server's once it is back", async () => {
    serve({
      variables: [gold],
      boardNodes: scripted,
      usages: () => theServers,
    });
    const user = userEvent.setup();
    const { router } = renderApp(
      `/projects/${project}/variables?variable=${goldId}`,
      { session: testSession },
    );
    await user.click(
      await screen.findByRole("button", { name: "Show where it is used" }),
    );
    const reads = (
      await screen.findByRole("heading", {
        level: 4,
        name: "Read by",
      })
    ).closest("section") as HTMLElement;
    await within(reads).findByText("The on-exit script of The server's site");
    await readWhole(router);
    goOffline();
    await within(reads).findByRole("link", {
      name: "The on-exit script of Greet",
    });
    expect(
      within(reads).queryByText("The on-exit script of The server's site"),
    ).toBeNull();
    const writes = screen
      .getByRole("heading", { level: 4, name: "Changed by" })
      .closest("section") as HTMLElement;
    expect(
      within(writes).getByRole("link", { name: "The on-exit script of Greet" }),
    ).toBeDefined();
    goOnline();
    await within(reads).findByText("The on-exit script of The server's site");
  });

  it("list from the page's own analysis once a read of the list got no answer, as on a network without the internet, and go on listing them, recording nothing of it that would hide what the page's other reads answered", async () => {
    let answers = true;
    serve({
      answers: () => answers,
      variables: [gold],
      boardNodes: scripted,
      usages: () => theServers,
    });
    const user = userEvent.setup();
    const { router } = renderApp(
      `/projects/${project}/variables?variable=${goldId}`,
      { session: testSession },
    );
    await screen.findByRole("button", { name: "Show where it is used" });
    await readWhole(router);
    // An answer that another read of the page's, as a board's badge's, held
    // from before.
    const answeredBefore = Date.now();
    answers = false;
    await user.click(
      screen.getByRole("button", { name: "Show where it is used" }),
    );
    const reads = (
      await screen.findByRole("heading", {
        level: 4,
        name: "Read by",
      })
    ).closest("section") as HTMLElement;
    await within(reads).findByRole(
      "link",
      { name: "The on-exit script of Greet" },
      { timeout: 5_000 },
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(
      within(reads).getByRole("link", { name: "The on-exit script of Greet" }),
    ).toBeDefined();
    expect(within(reads).queryByText(/could not be reached/)).toBeNull();
    // Nothing of the page's changed while the list got no answer, so the
    // lists record nothing of it (lost), and what the page's other reads
    // answered before stays shown.
    expect(answeredSinceLost(answeredBefore)).toBe(true);
  });

  it("read again the pages of before the page last could not reach the server, as once another read of the page's got no answer, rather than say that they read them", async () => {
    let read = 0;
    serve({
      variables: [gold],
      boardNodes: scripted,
      usages: () => {
        read += 1;
        return theServers;
      },
    });
    const { router } = renderApp(
      `/projects/${project}/variables?variable=${goldId}`,
      { session: testSession },
    );
    await screen.findByRole("button", { name: "Show where it is used" });
    const { queryClient, documents } = router.options.context;
    const doc = documents.get(project);
    const source = variableUsagesSource(doc, goldId, "read");
    const { result, rerender } = renderHook(
      () => useUsagesOrAnalysed(doc, source.query, source.analysed),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        ),
      },
    );
    const itemsOf = (shown: ShownUsages) =>
      typeof shown === "string" || shown.local ? undefined : shown.items;
    await waitFor(() =>
      expect(itemsOf(result.current)).toEqual(theServers.items),
    );
    expect(read).toBe(1);
    act(() => lost());
    rerender();
    expect(itemsOf(result.current)).toBeUndefined();
    await waitFor(() =>
      expect(itemsOf(result.current)).toEqual(theServers.items),
    );
    expect(read).toBe(2);
  });

  it("read the pages of before again once, and then as they ask again, rather than again as each read comes, where the device's clock went back since the page last could not reach the server", async () => {
    let read = 0;
    serve({
      variables: [gold],
      boardNodes: scripted,
      // Each answer a moment after, as over a network, so that the list
      // renders its read under way before its answer.
      usages: () => {
        read += 1;
        return new Promise((resolve) => setTimeout(resolve, 20, theServers));
      },
    });
    const { router } = renderApp(
      `/projects/${project}/variables?variable=${goldId}`,
      { session: testSession },
    );
    await screen.findByRole("button", { name: "Show where it is used" });
    const { queryClient, documents } = router.options.context;
    const doc = documents.get(project);
    const source = variableUsagesSource(doc, goldId, "read");
    const { result, rerender } = renderHook(
      () => useUsagesOrAnalysed(doc, source.query, source.analysed),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        ),
      },
    );
    const itemsOf = (shown: ShownUsages) =>
      typeof shown === "string" || shown.local ? undefined : shown.items;
    await waitFor(() =>
      expect(itemsOf(result.current)).toEqual(theServers.items),
    );
    act(() => lost());
    // The device's clock goes back a minute, as the system corrects it, so
    // that the answer of the read again is of before the loss as the clock
    // tells it.
    const now = Date.now.bind(Date);
    const clock = vi
      .spyOn(Date, "now")
      .mockImplementation(() => now() - 60_000);
    rerender();
    await waitFor(() => {
      const shown = result.current;
      expect(read).toBe(2);
      expect(
        typeof shown !== "string" && !shown.local && !shown.list.isFetching,
      ).toBe(true);
    });
    clock.mockRestore();
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(read).toBe(2);
    expect(itemsOf(result.current)).toBeUndefined();
    // The list asks again a while after (askAgainWait), whose answer, of
    // since the loss, it shows.
    await waitFor(
      () => expect(itemsOf(result.current)).toEqual(theServers.items),
      { timeout: askAgainWait + 2_000 },
    );
    expect(read).toBe(3);
  }, 15_000);

  it("read the server once the changes made while it could not be reached have been answered, however long after, rather than show what it answers of before them", async () => {
    let read = 0;
    let apply: (() => void) | undefined;
    serve({
      variables: [gold],
      boardNodes: scripted,
      usages: () => {
        read += 1;
        return theServers;
      },
      applies: () =>
        new Promise((resolve) => {
          apply = () =>
            resolve({
              status: "applied",
              seq: testProject.seq + 1,
              revisions: [],
              not_reconnected: [],
              undo: [],
            });
        }),
    });
    const user = userEvent.setup();
    const { router } = renderApp(
      `/projects/${project}/variables?variable=${goldId}`,
      { session: testSession, offline: { online: () => navigator.onLine } },
    );
    await user.click(
      await screen.findByRole("button", { name: "Show where it is used" }),
    );
    const reads = (
      await screen.findByRole("heading", { level: 4, name: "Read by" })
    ).closest("section") as HTMLElement;
    await within(reads).findByText("The on-exit script of The server's site");
    await readWhole(router);
    goOffline();
    await within(reads).findByRole("link", {
      name: "The on-exit script of Greet",
    });
    // A change made offline, which the device's queue keeps, and sends
    // once the browser is online again.
    await act(() =>
      router.options.context.documents.get(project).send([
        {
          type: "validation.mute",
          payload: {
            entity_id: ndC,
            code: "node_unreachable",
            reason: "For a later chapter.",
          },
        },
      ]),
    );
    const before = read;
    goOnline();
    await waitFor(() => expect(apply).toBeDefined());
    // Longer than a read that the document reads again as the change
    // applies waits for it (sentWait): nothing reads a list again so.
    await act(
      () => new Promise((resolve) => setTimeout(resolve, sentWait + 500)),
    );
    // The lists read nothing of the server while the change is on its way,
    // and go on listing the analysis's usages meanwhile.
    expect(read).toBe(before);
    expect(
      within(reads).getByRole("link", { name: "The on-exit script of Greet" }),
    ).toBeDefined();
    act(() => apply?.());
    await within(reads).findByText("The on-exit script of The server's site");
    expect(read).toBeGreaterThan(before);
  }, 15_000);

  it("go on listing the analysis's usages where they listed them last, while the pages that they read are of before as the device's clock, gone back since, tells it, rather than say that they read them", async () => {
    let read = 0;
    serve({
      variables: [gold],
      boardNodes: scripted,
      usages: () => {
        read += 1;
        return theServers;
      },
    });
    const user = userEvent.setup();
    const { router } = renderApp(
      `/projects/${project}/variables?variable=${goldId}`,
      { session: testSession },
    );
    await user.click(
      await screen.findByRole("button", { name: "Show where it is used" }),
    );
    const reads = (
      await screen.findByRole("heading", { level: 4, name: "Read by" })
    ).closest("section") as HTMLElement;
    await within(reads).findByText("The on-exit script of The server's site");
    await readWhole(router);
    goOffline();
    await within(reads).findByRole("link", {
      name: "The on-exit script of Greet",
    });
    // The device's clock goes back a minute as the connection comes back,
    // so that each answer is of before the loss as the clock tells it.
    const now = Date.now.bind(Date);
    const clock = vi
      .spyOn(Date, "now")
      .mockImplementation(() => now() - 60_000);
    const before = read;
    goOnline();
    const { queryClient } = router.options.context;
    // Each list's read, and its read again once (readAgain).
    await waitFor(() => {
      expect(read).toBe(before + 4);
      expect(
        queryClient.isFetching({
          queryKey: ["projects", project, "variables", goldId, "usages"],
        }),
      ).toBe(0);
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(
      within(reads).getByRole("link", { name: "The on-exit script of Greet" }),
    ).toBeDefined();
    expect(within(reads).queryByText("Reading…")).toBeNull();
    expect(
      within(reads).queryByText("The on-exit script of The server's site"),
    ).toBeNull();
    clock.mockRestore();
    // The lists ask again a while after (askAgainWait), whose answer, of
    // since the loss, they show.
    await within(reads).findByText(
      "The on-exit script of The server's site",
      {},
      { timeout: askAgainWait + 2_000 },
    );
  }, 15_000);

  it("offer no more of the pages of before the page last could not reach the server while they read them again", async () => {
    let stalls = false;
    serve({
      variables: [gold],
      boardNodes: scripted,
      usages: (query) =>
        stalls
          ? new Promise<never>(() => {})
          : {
              ...theServers,
              next_cursor: query.cursor === undefined ? "more" : null,
            },
    });
    const user = userEvent.setup();
    renderApp(`/projects/${project}/variables?variable=${goldId}`, {
      session: testSession,
    });
    await user.click(
      await screen.findByRole("button", { name: "Show where it is used" }),
    );
    const readsList = async () =>
      (
        await screen.findByRole("heading", { level: 4, name: "Read by" })
      ).closest("section") as HTMLElement;
    let reads = await readsList();
    await within(reads).findByText("The on-exit script of The server's site");
    expect(
      within(reads).getByRole("button", { name: "Show more" }),
    ).toBeDefined();
    await user.click(
      screen.getByRole("button", { name: "Hide where it is used" }),
    );
    stalls = true;
    lost();
    await user.click(
      screen.getByRole("button", { name: "Show where it is used" }),
    );
    reads = await readsList();
    await within(reads).findByText("Reading…");
    expect(
      within(reads).queryByRole("button", { name: "Show more" }),
    ).toBeNull();
  });

  it("say that they need a connection where the page has not read the whole project, offline", async () => {
    serve({
      variables: [gold],
      boardNodes: scripted,
      usages: () => theServers,
    });
    const user = userEvent.setup();
    renderApp(`/projects/${project}/variables?variable=${goldId}`, {
      session: testSession,
    });
    await user.click(
      await screen.findByRole("button", { name: "Show where it is used" }),
    );
    await screen.findAllByText("The on-exit script of The server's site");
    goOffline();
    await waitFor(() =>
      expect(screen.getAllByText(listsUnread)).toHaveLength(2),
    );
  });

  it("say that they need a connection where the page has not read the whole project, once a read of theirs got no answer, and go on saying so while they ask the server again, recording no error", async () => {
    let answers = true;
    let stalls = false;
    serve({
      answers: () => answers,
      variables: [gold],
      boardNodes: scripted,
      usages: () => (stalls ? new Promise<never>(() => {}) : theServers),
    });
    const user = userEvent.setup();
    const { router, log } = renderApp(
      `/projects/${project}/variables?variable=${goldId}`,
      { session: testSession },
    );
    const show = await screen.findByRole("button", {
      name: "Show where it is used",
    });
    answers = false;
    await user.click(show);
    await waitFor(
      () => expect(screen.getAllByText(listsUnread)).toHaveLength(2),
      { timeout: 5_000 },
    );
    // The lists' next ask, as of their interval (askAgainWait), which the
    // server holds without an answer, leaves them saying so, rather than
    // that they read, though the query forgets the read with no answer.
    answers = true;
    stalls = true;
    const { queryClient } = router.options.context;
    await act(async () => {
      void queryClient.refetchQueries({
        queryKey: ["projects", project, "variables", goldId, "usages"],
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.getAllByText(listsUnread)).toHaveLength(2);
    expect(screen.queryByText("Reading…")).toBeNull();
    // A read of a list that got no answer, which the list shows of its
    // own, is no error of the app's, as one that orUnanswered gives
    // unanswered for is not.
    expect(log.entries()).toEqual([]);
  });

  it("show the server's refusal once the browser is online again, and no analysis of their own while they read the server again after it", async () => {
    let usages: () => PageUsage | Promise<PageUsage> = () => theServers;
    serve({
      variables: [gold],
      boardNodes: scripted,
      usages: () => usages(),
    });
    const user = userEvent.setup();
    const { router } = renderApp(
      `/projects/${project}/variables?variable=${goldId}`,
      { session: testSession },
    );
    await user.click(
      await screen.findByRole("button", { name: "Show where it is used" }),
    );
    const reads = (
      await screen.findByRole("heading", { level: 4, name: "Read by" })
    ).closest("section") as HTMLElement;
    await within(reads).findByText("The on-exit script of The server's site");
    await readWhole(router);
    goOffline();
    await within(reads).findByRole("link", {
      name: "The on-exit script of Greet",
    });
    usages = () => {
      throw refused(404, { code: "not_found" });
    };
    goOnline();
    await within(reads).findByRole("alert");
    expect(
      within(reads).queryByRole("link", {
        name: "The on-exit script of Greet",
      }),
    ).toBeNull();
    // A read after the refusal, as once the tab is shown again, which the
    // server holds without an answer, says that the list reads, as of the
    // server's list, which the list showed last.
    usages = () => new Promise<never>(() => {});
    const { queryClient } = router.options.context;
    await act(async () => {
      void queryClient.refetchQueries({
        queryKey: ["projects", project, "variables", goldId, "usages"],
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(within(reads).getByText("Reading…")).toBeDefined();
    expect(
      within(reads).queryByRole("link", {
        name: "The on-exit script of Greet",
      }),
    ).toBeNull();
  });

  // Verifies: FR-OFF-05/AC1
  it("list where a component is used from the page's own analysis, as the server would, its attributes' reads and writes among them", async () => {
    const typeId = newId("component_type");
    const trustId = newId("attribute_def");
    const elaraId = newId("component");
    const at = "2026-11-29T10:00:00Z";
    const character: ComponentType = {
      id: typeId,
      project_id: project,
      key: "character",
      name: "Character",
      icon: "person",
      attributes: [
        {
          id: trustId,
          component_type_id: typeId,
          key: "trust",
          name: "Trust",
          type: "int",
          default: 0,
          runtime: true,
          order: "1",
          rev: 1,
          created_at: at,
          updated_at: at,
        },
      ],
      rev: 1,
      created_at: at,
      updated_at: at,
    };
    const elaraOf: ComponentEntry = {
      id: elaraId,
      project_id: project,
      component_type_id: typeId,
      key: "elara",
      name: "Elara",
      order: "V",
      rev: 1,
      created_at: at,
      updated_at: at,
      attributes: { [trustId]: 0 },
      description: richText(),
    };
    // Greet: Elara speaks it, its text mentions her, and its on-exit script
    // reads her trust and changes it.
    const mention = {
      type: "mention",
      attrs: { id: elaraId },
    } as unknown as ReturnType<typeof text>;
    const used = nodes.map((n) =>
      n.id === ndA
        ? {
            ...n,
            speaker_component_id: elaraId,
            text: richText(text("Hello "), mention),
            on_exit: expression("elara.trust += 1"),
          }
        : n,
    );
    serve({
      componentTypes: [character],
      components: [elaraOf],
      boardNodes: used,
    });
    const user = userEvent.setup();
    const { router } = renderApp(
      `/projects/${project}/components?component=${elaraId}`,
      { session: testSession },
    );
    await user.click(
      await screen.findByRole("button", { name: "Show where it is used" }),
    );
    const listOf = (name: string) =>
      screen
        .getByRole("heading", { level: 4, name })
        .closest("section") as HTMLElement;
    await screen.findByText("No node has it as its speaker.");
    await readWhole(router);
    goOffline();
    await within(listOf("Speaker of")).findByRole("link", {
      name: "The speaker of Greet",
    });
    expect(
      within(listOf("Mentioned in")).getByRole("link", {
        name: "The text of Greet",
      }),
    ).toBeDefined();
    expect(
      within(listOf("Its attributes read by")).getByRole("link", {
        name: "The on-exit script of Greet",
      }),
    ).toBeDefined();
    expect(
      within(listOf("Its attributes changed by")).getByRole("link", {
        name: "The on-exit script of Greet",
      }),
    ).toBeDefined();
  });
});
