import type { MuteItem, Report } from "@storycreep/shared/api";
import { NetworkError } from "@storycreep/shared/api";
import { newId } from "@storycreep/shared/ids";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { boardPart } from "../document/doc";
import { projectParts } from "../document/whole";
import { renderApp, testSession } from "../test/app";
import { testConnection, testNode } from "../test/canvas";
import { fakeApi, startPage, testProject } from "../test/fake";
import { richText, testBoard, text } from "../test/play";

// The validation and the dependency view while the page cannot reach the
// server (PRD FR-OFF-05, plan note N100), as the router shows them, over a
// fake of the API's client: they analyse the project's document themselves,
// its mutes among it, once the browser has no connection, or once a read of
// theirs got no answer, and say so, and say that they need a connection
// where the page has not read the whole project.

afterEach(() => {
  vi.restoreAllMocks();
  // The query client's manager of the connection is the module's, which a
  // test that went offline would else leave so for the next.
  window.dispatchEvent(new Event("online"));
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

/**
 * Serves the project, its boards' content, and its mutes while the browser
 * has a connection, and its report and its graph while answers says so, and
 * else answers neither, as a network without the internet does not.
 */
function serve(answers: () => boolean = () => true) {
  const page = <T,>(items: T[]) => ({ items, next_cursor: null });
  return fakeApi((operation, input) => {
    if (!navigator.onLine) {
      throw new NetworkError(new TypeError("Failed to fetch"));
    }
    const path =
      (input as { path?: Record<string, string> } | undefined)?.path ?? {};
    switch (operation) {
      case "getProject":
        return testProject;
      case "listBoards":
        return page([harbour, elara]);
      case "listBoardNodes":
        return page(nodes.filter((n) => n.board_id === path.board_id));
      case "listBoardConnections":
        return page(connections.filter((c) => c.board_id === path.board_id));
      case "listValidationMutes":
        return page([mute]);
      case "listFolders":
      case "listVariables":
      case "listComponentTypes":
      case "listComponents":
        return page([]);
      case "validateProject":
        if (!answers()) {
          throw new NetworkError(new TypeError("Failed to fetch"));
        }
        return serverReport;
      case "getDependencyGraph":
        if (!answers()) {
          throw new NetworkError(new TypeError("Failed to fetch"));
        }
        return {
          seq: 1,
          boards: [
            { id: bdA, name: "Harbour", inbound: 0, outbound: 0 },
            { id: bdB, name: "Elara", inbound: 0, outbound: 0 },
          ],
          edges: [],
        };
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

const analysedHere = /^This device cannot reach the server now/;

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
    serve(() => answers);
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

  it("says that it needs a connection where the page has not read the whole project", async () => {
    serve();
    renderApp(`/projects/${project}/validation`, { session: testSession });
    await screen.findByText("The server's finding.");
    goOffline();
    await screen.findByText(
      "This page needs a connection: without one, it works on the whole project, which this tab has not read.",
    );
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
});
