import {
  type ApiError,
  type Board,
  type BranchOutput,
  type CommandBody,
  type CommandResultBody,
  type Connection,
  type Folder,
  type HostFunction,
  NetworkError,
  type Node,
  type RichTextDoc,
  type UndoCommandBody,
  type Variable,
} from "@storycreep/shared/api";
import { encodeId } from "@storycreep/shared/ids";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createQueryClient, sessionQuery } from "../api";
import { createErrorLog } from "../errors/log";
import { loadPart, projectQuery } from "../project/queries";
import { testSession } from "../test/app";
import { fakeApi, refused, testProject } from "../test/fake";
import { fakeRealtime } from "../test/realtime";
import { canonical } from "./apply";
import { boardPart } from "./doc";
import { Documents, keptUnshown } from "./documents";
import type { Subscriber } from "./realtime";
import {
  type Command,
  ConflictError,
  ProjectDocument,
  type ShownEntity,
} from "./store";
import { depth, historyKey } from "./undo";

// The document of a project as a page holds it, over a fake of the API's
// client, which plays the server, and of the real-time channel, which brings
// the operations of other sessions: what it reads of the project, how it
// applies the operations that come, how it sends the page's own batches, and
// what it does once the server refuses one, and the undo history of them,
// over a reload too.

afterEach(() => {
  vi.restoreAllMocks();
});

/** When the server applied the operations that the fake channel sends. */
const time = "2026-11-05T10:00:00Z";

/** What a call of the API's client was given, as the fake server reads it. */
interface Input {
  path?: Record<string, string>;
  query?: { kind?: string; cursor?: string; limit?: number };
  body?: { commands: CommandBody[] };
}

type Handlers = Partial<Record<string, (input: Input) => unknown>>;

/**
 * The seq that the fake server has of the test project: the latest that it
 * answered a batch with, or that the fake channel told of, which it answers
 * a read of the project with where its handler answers testProject itself,
 * as a server that has committed it would, and which a database restored
 * from an older backup takes back (restored).
 */
let serverSeq = testProject.seq;

/** Records that the fake server has committed seq, if it is past what it had. */
function committed(seq: unknown): void {
  if (typeof seq === "number" && seq > serverSeq) {
    serverSeq = seq;
  }
}

/** Takes the fake server's seq back to seq, as a database restored from an older backup does. */
function restored(seq: number): void {
  serverSeq = seq;
}

/**
 * Returns what a handler of operation answered, as the fake server has it:
 * the test project itself as of the server's seq, and the seq that a batch
 * applied as recorded, once a promise of either has settled.
 */
function asServed(operation: string, answer: unknown): unknown {
  if (answer instanceof Promise) {
    return answer.then((settled) => asServed(operation, settled));
  }
  if (operation === "getProject" && answer === testProject) {
    return { ...testProject, seq: serverSeq };
  }
  if (operation === "applyCommands") {
    committed((answer as { seq?: unknown } | undefined)?.seq);
  }
  return answer;
}

/**
 * Answers the API's client with handlers, by operation, and fails the
 * request of an operation that it has none for. It returns the batches that
 * the document sent, each as it sent it, and the inputs of each operation's
 * calls.
 */
function serve(handlers: Handlers) {
  const batches: CommandBody[][] = [];
  serverSeq = testProject.seq;
  const spy = fakeApi((operation, input) => {
    const call = (input ?? {}) as Input;
    if (operation === "applyCommands") {
      batches.push(structuredClone(call.body?.commands ?? []));
    }
    const handler = handlers[operation];
    if (handler === undefined) {
      throw new Error(`unexpected ${operation}`);
    }
    return asServed(operation, handler(call));
  });
  return {
    batches,
    calls: (operation: string): Input[] =>
      spy.mock.calls
        .filter(([op]) => op === operation)
        .map(([, input]) => input as unknown as Input),
  };
}

/** Returns the one page of a list that holds items. */
function page<T>(items: T[]) {
  return { items, next_cursor: null };
}

/** Returns the handlers of what the tree part reads: the project, its folders of boards, and its boards. */
function tree(boards: Board[], folders: Folder[] = []): Handlers {
  return {
    getProject: () => testProject,
    listFolders: () => page(folders),
    listBoards: () => page(boards),
  };
}

/** Returns a board of the test project. */
function board(id: string, name: string, rev = 3): Board {
  return {
    id,
    project_id: testProject.id,
    name,
    slug: id.slice("bd_".length),
    description: "",
    color: "none",
    order: "V",
    rev,
    created_at: "2026-11-01T10:00:00Z",
    updated_at: "2026-11-01T10:00:00Z",
  };
}

/** Returns a folder of boards of the test project. */
function folder(id: string, name: string): Folder {
  return {
    id,
    project_id: testProject.id,
    kind: "board",
    name,
    order: "U",
    rev: 1,
    created_at: "2026-11-01T10:00:00Z",
    updated_at: "2026-11-01T10:00:00Z",
  };
}

/** Returns a node of the board of boardId of the test project. */
function node(id: string, boardId: string, rev = 3): Node {
  return {
    id,
    project_id: testProject.id,
    board_id: boardId,
    type: "element",
    kind: "dialogue",
    title: "",
    text: { type: "doc", content: [{ type: "paragraph" }] },
    color: "none",
    tags: [],
    position: { x: 0, y: 0 },
    is_ending: false,
    rev,
    created_at: "2026-11-01T10:00:00Z",
    updated_at: "2026-11-01T10:00:00Z",
  };
}

/** Returns a global variable of the test project. */
function variable(id: string): Variable {
  return {
    id,
    project_id: testProject.id,
    scope: "global",
    order: "V",
    key: id.slice("var_".length),
    type: "int",
    default: 0,
    description: "",
    reset_on_enter: false,
    rev: 1,
    created_at: "2026-11-01T10:00:00Z",
    updated_at: "2026-11-01T10:00:00Z",
  };
}

/** Returns a rename of the board of id that expects rev. */
function rename(id: string, name: string, rev: number): Command {
  return {
    type: "board.rename",
    payload: { id, name },
    expected_rev: { [id]: rev },
  };
}

/** Returns a deletion of the board of id that expects rev. */
function deletion(id: string, rev: number): Command {
  return {
    type: "board.delete",
    payload: { id, confirm: true },
    expected_rev: { [id]: rev },
  };
}

/** Returns a change of the description of the board of id that expects rev. */
function redescribe(id: string, description: string, rev: number): Command {
  return {
    type: "board.describe",
    payload: { id, description },
    expected_rev: { [id]: rev },
  };
}

/** Returns the command of an undo that renames the board of id back, expecting rev. */
function renameBack(id: string, name: string, rev: number): UndoCommandBody {
  return {
    type: "board.rename",
    payload: { id, name },
    expected_rev: { [id]: rev },
  };
}

/** Returns the answer to a batch that applied as seq, leaving revisions, with undo. */
function applied(
  seq: number,
  revisions: { id: string; rev: number }[],
  undo: UndoCommandBody[] | null = [],
): CommandResultBody {
  return { status: "applied", seq, revisions, not_reconnected: [], undo };
}

/**
 * Returns the server's refusal of a batch of one command for the revision of
 * the board of state, which changed elsewhere since the page read it at
 * expected, with the board as it is now.
 */
function conflict(state: Board, expected = 3): ApiError {
  return refused(409, {
    code: "revision_conflict",
    details: {
      conflicts: [
        {
          command: 0,
          command_id: "00000000-0000-7000-8000-000000000001",
          type: "board.rename",
          id: state.id,
          expected_rev: expected,
          exists: true,
          current_rev: state.rev,
        },
      ],
      states: { [state.id]: state },
    },
  });
}

/** The server's refusal of an undo whose own undo would not fit in a request. */
function undoTooLarge(): ApiError {
  return refused(422, {
    code: "validation_failed",
    details: { reason: "undo_too_large" },
  });
}

/** Answers each batch with the next of answers, in turn: an error is thrown, anything else answered. */
function inTurn(...answers: unknown[]): () => unknown {
  return () => {
    if (answers.length === 0) {
      throw new Error("unexpected batch");
    }
    const next = answers.shift();
    if (next instanceof Error) {
      throw next;
    }
    return next;
  };
}

/** Lets what the document does once its requests are answered run. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Makes the document of the test project, as a page of the test account
 * does, over the tab's session storage, and waits until it has read the
 * project and the tree. It returns the document, its fake channel, and a
 * way to send it an operation of any seq, as the channel's server does.
 */
async function open(
  options: { checkSession?: () => void; now?: () => string } = {},
) {
  const log = createErrorLog();
  const queryClient = createQueryClient(log);
  queryClient.setQueryData(sessionQuery.queryKey, testSession);
  const realtime = fakeRealtime();
  const subscribers: Subscriber[] = [];
  const subscribe = realtime.subscribe;
  // What the channel tells of, the fake server has.
  realtime.subscribe = (projectId, subscriber) => {
    const told: Subscriber = {
      ...subscriber,
      subscribed: (seq) => {
        committed(seq);
        subscriber.subscribed(seq);
      },
      operation: (message) => {
        committed(message.seq);
        subscriber.operation(message);
      },
      resync: (seq) => {
        committed(seq);
        subscriber.resync(seq);
      },
    };
    subscribers.push(told);
    return subscribe(projectId, told);
  };
  const doc = new ProjectDocument(testProject.id, {
    queryClient,
    realtime,
    log,
    checkSession: options.checkSession,
    storage: window.sessionStorage,
    now: options.now ?? (() => time),
  });
  // The document goes after the setup has cleared the tab's storage for the
  // next test, which it writes what its history recorded to as it goes
  // (History.close): it is cleared again once it has.
  onTestFinished(() => {
    doc.dispose();
    window.sessionStorage.clear();
  });
  await doc.ready;
  await doc.load("tree");
  let ids = 0;
  const deliver = (
    seq: number,
    commands: { type: string; payload: unknown; command_id?: string }[],
    revisions: { id: string; rev: number }[],
  ) =>
    subscribers.at(-1)?.operation({
      type: "operation",
      project_id: testProject.id,
      seq,
      commands: commands.map((command) => ({
        command_id: `00000000-0000-7000-8000-${String(++ids).padStart(12, "f")}`,
        ...command,
      })),
      revisions,
      created_at: time,
    });
  // The channel's resync_required: the operations after seq follow.
  const resync = (seq: number) => subscribers.at(-1)?.resync(seq);
  const subscriber = () => subscribers.at(-1) as Subscriber;
  return { doc, realtime, log, queryClient, deliver, resync, subscriber };
}

/** Returns the board of id as the page shows it. */
function shown(doc: ProjectDocument, id: string): Board | undefined {
  return doc.store.getState().view.boards.get(id);
}

describe("the project document's reads", () => {
  it("reads the tree from the project's folders of boards and its boards, every page of each", async () => {
    const server = serve({
      getProject: () => testProject,
      listFolders: ({ query }) =>
        query?.cursor === undefined
          ? { items: [folder("fld_a", "Act one")], next_cursor: "fld-2" }
          : page([folder("fld_b", "Act two")]),
      listBoards: ({ query }) =>
        query?.cursor === undefined
          ? { items: [board("bd_a", "Harbour")], next_cursor: "bd-2" }
          : page([board("bd_b", "Lighthouse")]),
    });
    const { doc } = await open();
    expect(server.calls("listFolders").map((c) => c.query)).toEqual([
      { kind: "board", limit: 200 },
      { kind: "board", cursor: "fld-2", limit: 200 },
    ]);
    expect(server.calls("listBoards").map((c) => c.query)).toEqual([
      { limit: 200 },
      { cursor: "bd-2", limit: 200 },
    ]);
    const { view } = doc.store.getState();
    expect([...view.folders.keys()]).toEqual(["fld_a", "fld_b"]);
    expect([...view.boards.keys()]).toEqual(["bd_a", "bd_b"]);
    expect(view.project?.name).toBe("Harbour");
    expect(view.seq).toBe(testProject.seq);
    expect(doc.holds("tree")).toBe(true);
  });

  it("reads a part that a page asks for during its first read once, and anew as a page asks for it after, while the channel is not live (loadPart)", async () => {
    const first = Promise.withResolvers<unknown>();
    let reads = 0;
    serve({
      ...tree([board("bd_a", "Harbour")]),
      listVariables: () =>
        ++reads === 1 ? first.promise : page([variable("var_met")]),
    });
    const { doc } = await open();
    // A page's loader, and its effect, as React runs it twice.
    const asked = [loadPart(doc, "variables"), loadPart(doc, "variables")];
    expect(doc.holds("variables")).toBe(true);
    expect(doc.hasRead("variables")).toBe(false);
    first.resolve(page([variable("var_met")]));
    await Promise.all(asked);
    expect(doc.hasRead("variables")).toBe(true);
    await flush();
    expect(reads).toBe(1);
    // The document does not keep the part current while the channel is not
    // live, so a page that shows it after reads it anew.
    await loadPart(doc, "variables");
    await vi.waitFor(() => expect(reads).toBe(2));
  });

  it("reads the project again once its first read failed, as a page asks for a part again, rather than fail as that read did for as long as the document is kept", async () => {
    let projectReads = 0;
    serve({
      ...tree([board("bd_a", "Harbour")]),
      getProject: () => {
        if (++projectReads === 1) {
          throw refused(429, { code: "rate_limited" });
        }
        return testProject;
      },
    });
    const log = createErrorLog();
    const queryClient = createQueryClient(log);
    queryClient.setQueryData(sessionQuery.queryKey, testSession);
    const doc = new ProjectDocument(testProject.id, { queryClient, log });
    onTestFinished(() => doc.dispose());
    await expect(doc.load("tree")).rejects.toMatchObject({ status: 429 });
    await doc.load("tree");
    expect(projectReads).toBe(2);
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour" });
  });

  it("records a read of a part that failed, which a loader shows as the error page that offers the error console, but for one of what is not there, which it shows as the page of no page", async () => {
    let reads = 0;
    serve({
      ...tree([]),
      listVariables: () => {
        throw ++reads === 1
          ? refused(503, { code: "unavailable" })
          : refused(404, { code: "not_found" });
      },
    });
    const { doc, log } = await open();
    await expect(doc.load("variables")).rejects.toMatchObject({ status: 503 });
    expect(log.entries()).toMatchObject([{ source: "request", count: 1 }]);
    await expect(doc.load("variables")).rejects.toMatchObject({ status: 404 });
    expect(log.entries()).toHaveLength(1);
  });

  it("has the page ask for its session once a read is answered that the session may have ended, without recording it, as the app's queries do", async () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    let signedOut = false;
    serve({
      ...tree([board("bd_a", "Harbour")]),
      getProject: () => {
        if (signedOut) {
          throw refused(401, { code: "unauthenticated" });
        }
        return testProject;
      },
      listVariables: () => {
        throw refused(401, { code: "unauthenticated" });
      },
    });
    const checkSession = vi.fn();
    const { doc, log, deliver } = await open({ checkSession });
    await expect(doc.load("variables")).rejects.toMatchObject({ status: 401 });
    expect(checkSession).toHaveBeenCalledOnce();
    // A gap, after which the document reads the project anew, which fails.
    signedOut = true;
    deliver(3, [], []);
    await vi.waitFor(() => expect(checkSession).toHaveBeenCalledTimes(2));
    expect(log.entries()).toEqual([]);
  });

  it("holds a part whose own first read failed once the project read anew meanwhile has read it with the others, rather than take it out", async () => {
    const first = Promise.withResolvers<unknown>();
    let variableReads = 0;
    serve({
      ...tree([board("bd_a", "Harbour")]),
      listVariables: () =>
        ++variableReads === 1 ? first.promise : page([variable("var_met")]),
    });
    const { doc, deliver } = await open();
    const loaded = doc.load("variables");
    await vi.waitFor(() => expect(variableReads).toBe(1));
    // A gap, after which the document reads the project anew, with the
    // variables, which a page asked for.
    deliver(3, [], []);
    await vi.waitFor(() => expect(doc.doc.seq).toBe(3));
    first.reject(new NetworkError(new TypeError("Failed to fetch")));
    await loaded;
    expect(doc.holds("variables")).toBe(true);
    expect([...doc.store.getState().view.variables.keys()]).toEqual([
      "var_met",
    ]);
  });
});

describe("an operation of another session", () => {
  it("leaves an entity that the document has yet to read for an operation before it as the document has it, and has it read again where the read under way answers as of before it", async () => {
    const reads: PromiseWithResolvers<unknown>[] = [];
    const at = (rev: number, source: string, title: string): Node => ({
      ...node("nd_a", "bd_a", rev),
      title,
      on_enter: { source, is_valid: true },
    });
    const { calls } = serve({
      ...tree([board("bd_a", "Harbour")]),
      listBoardNodes: () => page([at(3, "old = 1", "")]),
      listBoardConnections: () => page([]),
      listBoardAnnotations: () => page([]),
      getNode: () => {
        const read = Promise.withResolvers<unknown>();
        reads.push(read);
        return read.promise;
      },
    });
    const { doc, deliver } = await open();
    await doc.load(boardPart("bd_a"));
    const held = () => doc.store.getState().view.nodes.get("nd_a");
    // A variable that the node's script names has another key, with which the
    // server writes the script anew.
    deliver(
      2,
      [
        {
          type: "variable.set_key",
          payload: { id: "var_old", key: "fresh" },
        },
      ],
      [
        { id: "var_old", rev: 2 },
        { id: "nd_a", rev: 4 },
      ],
    );
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    deliver(
      3,
      [{ type: "node.update", payload: { id: "nd_a", title: "Dusk" } }],
      [{ id: "nd_a", rev: 5 }],
    );
    // The page shows the script as it was, at the revision at which the
    // server had it so, which a change of it is to be refused for.
    expect(held()).toMatchObject({
      title: "",
      on_enter: { source: "old = 1" },
      rev: 3,
    });
    reads[0].resolve(at(4, "fresh = 1", ""));
    await vi.waitFor(() => expect(reads).toHaveLength(2));
    reads[1].resolve(at(5, "fresh = 1", "Dusk"));
    await vi.waitFor(() =>
      expect(held()).toMatchObject(at(5, "fresh = 1", "Dusk")),
    );
    expect(calls("getNode")).toHaveLength(2);
  });

  it("leaves an entity that the document waits to read for an operation just before it as the document has it, until it has read it once", async () => {
    const now = {
      ...node("nd_a", "bd_a", 5),
      title: "Dusk",
      on_enter: { source: "fresh = 1", is_valid: true },
    };
    const { calls } = serve({
      ...tree([board("bd_a", "Harbour")]),
      listBoardNodes: () => page([node("nd_a", "bd_a")]),
      listBoardConnections: () => page([]),
      listBoardAnnotations: () => page([]),
      getNode: () => now,
    });
    const { doc, deliver } = await open();
    await doc.load(boardPart("bd_a"));
    const held = () => doc.store.getState().view.nodes.get("nd_a");
    // Of a command that the page does not know, as a later server's.
    deliver(
      2,
      [{ type: "node.rescript", payload: { id: "nd_a" } }],
      [{ id: "nd_a", rev: 4 }],
    );
    deliver(
      3,
      [{ type: "node.update", payload: { id: "nd_a", title: "Dusk" } }],
      [{ id: "nd_a", rev: 5 }],
    );
    expect(held()).toMatchObject({ title: "", rev: 3 });
    await vi.waitFor(() => expect(held()).toMatchObject(now));
    expect(calls("getNode")).toHaveLength(1);
  });

  it("has an entity read again that it changed while the document read it for what the appliers were not sure of", async () => {
    const reads: PromiseWithResolvers<unknown>[] = [];
    const moved = (name: string, rev: number) => ({
      ...board("bd_a", name, rev),
      folder_id: "fld_a",
      order: "X",
    });
    serve({
      ...tree([board("bd_a", "Harbour")], [folder("fld_a", "Act one")]),
      getBoard: () => {
        const read = Promise.withResolvers<unknown>();
        reads.push(read);
        return read.promise;
      },
    });
    const { doc, deliver } = await open();
    // A move without a key of order, which the server picks.
    deliver(
      2,
      [
        {
          type: "board.move",
          payload: { id: "bd_a", folder_id: "fld_a" },
        },
      ],
      [{ id: "bd_a", rev: 4 }],
    );
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    deliver(
      3,
      [{ type: "board.rename", payload: { id: "bd_a", name: "Pier" } }],
      [{ id: "bd_a", rev: 5 }],
    );
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Pier", rev: 5 });
    reads[0].resolve(moved("Harbour", 4));
    await vi.waitFor(() => expect(reads).toHaveLength(2));
    reads[1].resolve(moved("Pier", 5));
    await vi.waitFor(() =>
      expect(shown(doc, "bd_a")).toEqual(moved("Pier", 5)),
    );
    await flush();
    // One that comes after is what the page shows, with no read.
    deliver(
      4,
      [{ type: "board.rename", payload: { id: "bd_a", name: "Quay" } }],
      [{ id: "bd_a", rev: 6 }],
    );
    await flush();
    expect(shown(doc, "bd_a")).toEqual({
      ...moved("Quay", 6),
      updated_at: time,
    });
    expect(reads).toHaveLength(2);
  });

  describe("while the document reads an entity for an operation that it could not apply to it", () => {
    /** Opens a document of a board of nodes and connections, whose reads of a node or a connection each wait in reads. */
    const reading = async (nodes: Node[], connections: Connection[] = []) => {
      const reads: PromiseWithResolvers<unknown>[] = [];
      const read = () => {
        const waiting = Promise.withResolvers<unknown>();
        reads.push(waiting);
        return waiting.promise;
      };
      serve({
        ...tree([board("bd_a", "Harbour")]),
        listBoardNodes: () => page(nodes),
        listBoardConnections: () => page(connections),
        listBoardAnnotations: () => page([]),
        getNode: read,
        getConnection: read,
      });
      const opened = await open();
      await opened.doc.load(boardPart("bd_a"));
      return { ...opened, reads };
    };

    it("has what it derives of the entity as it was read again too, as which branch output is the first", async () => {
      const output = (
        id: string,
        kind: "if" | "elseif",
        order: string,
        rev: number,
      ) => ({
        id,
        node_id: "nd_a",
        kind,
        order,
        rev,
        created_at: "2026-11-01T10:00:00Z",
        updated_at: "2026-11-01T10:00:00Z",
      });
      const branch = (...outputs: ReturnType<typeof output>[]) => ({
        ...node("nd_a", "bd_a"),
        type: "branch" as const,
        kind: undefined,
        outputs,
      });
      const { doc, deliver, reads } = await reading([
        branch(output("bo_a", "if", "P", 1), output("bo_b", "elseif", "T", 1)),
      ]);
      // Of a command that the page does not know, as a later server's.
      deliver(
        2,
        [{ type: "branch_output.renamed", payload: { id: "bo_a" } }],
        [{ id: "bo_a", rev: 2 }],
      );
      await vi.waitFor(() => expect(reads).toHaveLength(1));
      deliver(
        3,
        [
          {
            type: "branch_output.reorder",
            payload: { id: "bo_a", order: "X" },
          },
        ],
        [
          { id: "bo_a", rev: 3 },
          { id: "bo_b", rev: 2 },
        ],
      );
      reads[0].resolve(
        branch(output("bo_a", "if", "P", 2), output("bo_b", "elseif", "T", 1)),
      );
      await vi.waitFor(() => expect(reads).toHaveLength(2));
      deliver(
        4,
        [
          {
            type: "branch_output.reorder",
            payload: { id: "bo_b", order: "U" },
          },
        ],
        [{ id: "bo_b", rev: 3 }],
      );
      reads[1].resolve(
        branch(output("bo_b", "if", "T", 2), output("bo_a", "elseif", "X", 3)),
      );
      await vi.waitFor(() => expect(reads).toHaveLength(3));
      reads[2].resolve(
        branch(output("bo_b", "if", "U", 3), output("bo_a", "elseif", "X", 3)),
      );
      await vi.waitFor(() =>
        expect(
          doc.store
            .getState()
            .view.nodes.get("nd_a")
            ?.outputs?.map((o) => [o.id, o.kind, o.rev]),
        ).toEqual([
          ["bo_b", "if", 3],
          ["bo_a", "elseif", 3],
        ]),
      );
      await flush();
      expect(reads).toHaveLength(3);
    });

    /** Returns the connection from nd_a to the node to. */
    const connection = (to: string, rev: number): Connection => ({
      id: "cn_a",
      project_id: testProject.id,
      board_id: "bd_a",
      from_node_id: "nd_a",
      from_port: "out",
      to_node_id: to,
      label: { type: "doc", content: [{ type: "paragraph" }] },
      order: "V",
      rev,
      created_at: "2026-11-01T10:00:00Z",
      updated_at: "2026-11-01T10:00:00Z",
    });

    it.each([
      ["and which is gone", undefined],
      ["and which was moved to another node before", connection("nd_a", 4)],
    ])(
      "has what it took out with another read again, as a connection with its node, which the document has as it was before, %s, rather than take the read under way for it",
      async (_, now) => {
        const { doc, deliver, reads } = await reading(
          [node("nd_a", "bd_a"), node("nd_b", "bd_a")],
          [connection("nd_b", 2)],
        );
        deliver(
          2,
          [{ type: "connection.renamed", payload: { id: "cn_a" } }],
          [{ id: "cn_a", rev: 4 }],
        );
        await vi.waitFor(() => expect(reads).toHaveLength(1));
        deliver(
          3,
          [{ type: "node.delete", payload: { id: "nd_b" } }],
          [{ id: "nd_b", rev: 4 }],
        );
        expect(doc.store.getState().view.connections.has("cn_a")).toBe(false);
        reads[0].resolve(now ?? connection("nd_b", 4));
        await vi.waitFor(() => expect(reads).toHaveLength(2));
        expect(doc.store.getState().view.connections.has("cn_a")).toBe(false);
        if (now === undefined) {
          reads[1].reject(refused(404, { code: "not_found" }));
        } else {
          reads[1].resolve(now);
        }
        await flush();
        expect(doc.store.getState().view.connections.get("cn_a")).toEqual(now);
        expect(reads).toHaveLength(2);
      },
    );

    it("has nothing read again that it did not change, and that the document has as of the operations before", async () => {
      const { doc, deliver, reads } = await reading(
        [node("nd_a", "bd_a"), node("nd_b", "bd_a"), node("nd_c", "bd_a")],
        [connection("nd_b", 2)],
      );
      // A script, which the server compiles.
      deliver(
        2,
        [{ type: "node.update", payload: { id: "nd_c", on_enter: "a = 1" } }],
        [{ id: "nd_c", rev: 4 }],
      );
      await vi.waitFor(() => expect(reads).toHaveLength(1));
      deliver(
        3,
        [{ type: "node.delete", payload: { id: "nd_b" } }],
        [{ id: "nd_b", rev: 4 }],
      );
      expect(doc.store.getState().view.connections.has("cn_a")).toBe(false);
      const now = {
        ...node("nd_c", "bd_a", 4),
        on_enter: { source: "a = 1", is_valid: true },
      };
      reads[0].resolve(now);
      await flush();
      expect(doc.store.getState().view.nodes.get("nd_c")).toMatchObject(now);
      expect(reads).toHaveLength(1);
    });

    it("has the entity read again, which it may take out with another, as a connection with its node, as the document does not know that it is of that", async () => {
      const { doc, deliver, reads } = await reading(
        [node("nd_a", "bd_a"), node("nd_b", "bd_a"), node("nd_c", "bd_a")],
        [connection("nd_b", 2)],
      );
      deliver(
        2,
        [{ type: "connection.renamed", payload: { id: "cn_a" } }],
        [{ id: "cn_a", rev: 3 }],
      );
      await vi.waitFor(() => expect(reads).toHaveLength(1));
      deliver(
        3,
        [
          {
            type: "connection.reconnect",
            payload: { id: "cn_a", to_node_id: "nd_c" },
          },
        ],
        [{ id: "cn_a", rev: 4 }],
      );
      reads[0].resolve(connection("nd_b", 3));
      await vi.waitFor(() => expect(reads).toHaveLength(2));
      deliver(
        4,
        [{ type: "node.delete", payload: { id: "nd_c" } }],
        [{ id: "nd_c", rev: 4 }],
      );
      reads[1].resolve(connection("nd_c", 4));
      await vi.waitFor(() => expect(reads).toHaveLength(3));
      reads[2].reject(refused(404, { code: "not_found" }));
      await vi.waitFor(() =>
        expect(doc.store.getState().view.connections.has("cn_a")).toBe(false),
      );
      expect(reads).toHaveLength(3);
    });
  });

  it("does not have an entity read again that it took out while the document read it", async () => {
    const read = Promise.withResolvers<unknown>();
    const { calls } = serve({
      ...tree([board("bd_a", "Harbour")], [folder("fld_a", "Act one")]),
      getBoard: () => read.promise,
    });
    const { doc, deliver } = await open();
    deliver(
      2,
      [
        {
          type: "board.move",
          payload: { id: "bd_a", folder_id: "fld_a" },
        },
      ],
      [{ id: "bd_a", rev: 4 }],
    );
    await vi.waitFor(() => expect(calls("getBoard")).toHaveLength(1));
    deliver(
      3,
      [{ type: "board.delete", payload: { id: "bd_a" } }],
      [{ id: "bd_a", rev: 5 }],
    );
    read.resolve(board("bd_a", "Harbour", 4));
    await flush();
    expect(shown(doc, "bd_a")).toBeUndefined();
    expect(calls("getBoard")).toHaveLength(1);
  });

  it("of the page's own batch shows its change of an entity that the document has yet to read for an operation before it, at the revision that the document has, until it has read it", async () => {
    const read = Promise.withResolvers<unknown>();
    const now = { ...board("bd_a", "Pier", 5), description: "Theirs" };
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      getBoard: () => read.promise,
      applyCommands: () => applied(3, [{ id: "bd_a", rev: 5 }]),
    });
    const { doc, deliver } = await open();
    // Of a command that the page does not know, as a later server's.
    deliver(
      2,
      [{ type: "board.redescribe", payload: { id: "bd_a" } }],
      [{ id: "bd_a", rev: 4 }],
    );
    // A batch that does not say which revision it changes, as one that
    // changes the board with another entity.
    await doc.send([
      { type: "board.rename", payload: { id: "bd_a", name: "Pier" } },
    ]);
    deliver(3, server.batches[0], [{ id: "bd_a", rev: 5 }]);
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Pier", rev: 3 });
    read.resolve(now);
    await vi.waitFor(() => expect(shown(doc, "bd_a")).toEqual(now));
  });

  it("applies a rename without a request, at the operation's revision", async () => {
    const server = serve(
      tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
    );
    const { doc, realtime } = await open();
    const reads = server.calls("listBoards").length;
    realtime.send(
      testProject.id,
      [
        {
          type: "board.rename",
          payload: { id: "bd_a", name: "Harbour at night" },
        },
      ],
      [{ id: "bd_a", rev: 4 }],
    );
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at night",
      rev: 4,
      updated_at: time,
    });
    expect(doc.doc.seq).toBe(2);
    await flush();
    expect(server.calls("getBoard")).toHaveLength(0);
    expect(server.calls("listBoards")).toHaveLength(reads);
  });

  it("passes over an operation whose seq the document has already", async () => {
    serve(tree([board("bd_a", "Harbour")]));
    const { doc, deliver } = await open();
    deliver(
      1,
      [{ type: "board.rename", payload: { id: "bd_a", name: "Elsewhere" } }],
      [{ id: "bd_a", rev: 4 }],
    );
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour", rev: 3 });
    expect(doc.doc.seq).toBe(1);
  });

  it("keeps an entity that the document holds at a later revision than the operation's, as one read since", async () => {
    serve(tree([board("bd_a", "Harbour", 5)]));
    const { doc, realtime } = await open();
    realtime.send(
      testProject.id,
      [{ type: "board.rename", payload: { id: "bd_a", name: "Older" } }],
      [{ id: "bd_a", rev: 4 }],
    );
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour", rev: 5 });
    expect(doc.doc.seq).toBe(2);
  });

  it("reads from the server an entity that the operation's revisions name and its appliers did not change", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      getBoard: () => board("bd_c", "Restored", 2),
    });
    const { doc, realtime } = await open();
    // A board that comes back from the trash is none that the document holds.
    realtime.send(
      testProject.id,
      [{ type: "board.restore", payload: { id: "bd_c" } }],
      [{ id: "bd_c", rev: 2 }],
    );
    await vi.waitFor(() =>
      expect(shown(doc, "bd_c")).toMatchObject({ name: "Restored", rev: 2 }),
    );
    expect(server.calls("getBoard").map((c) => c.path)).toEqual([
      { project_id: testProject.id, board_id: "bd_c" },
    ]);
  });

  it("takes out an entity that it reads from the server once the server has none", async () => {
    serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      getBoard: () => {
        throw refused(404, { code: "not_found" });
      },
    });
    const { doc, realtime } = await open();
    // A command of a type that a later server registers changes nothing
    // that the page can tell.
    realtime.send(
      testProject.id,
      [{ type: "future.command", payload: { id: "bd_a" } }],
      [{ id: "bd_a", rev: 4 }],
    );
    await vi.waitFor(() => expect(shown(doc, "bd_a")).toBeUndefined());
    expect(shown(doc, "bd_b")).toBeDefined();
  });

  it("reads the project anew once the read of what an operation's appliers could not know failed, rather than keep what they predicted", async () => {
    let boards = [board("bd_a", "Harbour")];
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page(boards),
      getBoard: () => {
        throw refused(503, { code: "unavailable" });
      },
    });
    const { doc, realtime } = await open();
    // Another session creates a board without a key of order, which the
    // server picks.
    boards = [
      board("bd_a", "Harbour"),
      { ...board("bd_c", "Lighthouse", 1), order: "X" },
    ];
    realtime.send(
      testProject.id,
      [
        {
          type: "board.create",
          payload: { id: "bd_c", name: "Lighthouse", slug: "c" },
        },
      ],
      [{ id: "bd_c", rev: 1 }],
    );
    expect(shown(doc, "bd_c")?.order).not.toBe("X");
    await vi.waitFor(() => expect(shown(doc, "bd_c")?.order).toBe("X"));
    expect(server.calls("getBoard")).toHaveLength(1);
    expect(server.calls("getProject")).toHaveLength(2);
  });

  it("drops a board that went to the trash, keeping that it went while a read that began before is under way, and forgetting it once none is", async () => {
    const listed = Promise.withResolvers<unknown>();
    serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      listVariables: () => listed.promise,
    });
    const { doc, realtime } = await open();
    const loaded = doc.load("variables");
    await flush();
    realtime.send(
      testProject.id,
      [{ type: "board.delete", payload: { id: "bd_a" } }],
      [{ id: "bd_a", rev: 4 }],
    );
    expect(shown(doc, "bd_a")).toBeUndefined();
    expect(shown(doc, "bd_b")).toBeDefined();
    expect(doc.doc.gone.get("bd_a")).toEqual({ rev: 4, seq: 2 });
    listed.resolve(page([]));
    await loaded;
    realtime.send(testProject.id, [], []);
    expect(doc.doc.gone.size).toBe(0);
  });

  it("reads the project and the parts that the document holds anew once an operation comes after a gap", async () => {
    let theirs = board("bd_a", "Harbour");
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page([theirs]),
    });
    const { doc, deliver } = await open();
    theirs = board("bd_a", "Harbour at night", 6);
    deliver(
      3,
      [{ type: "board.describe", payload: { id: "bd_a", description: "" } }],
      [{ id: "bd_a", rev: 6 }],
    );
    await vi.waitFor(() =>
      expect(shown(doc, "bd_a")).toMatchObject({
        name: "Harbour at night",
        rev: 6,
      }),
    );
    expect(server.calls("getProject")).toHaveLength(2);
    expect(server.calls("listFolders")).toHaveLength(2);
    expect(server.calls("listBoards")).toHaveLength(2);
    // What it read is as of that operation at least, so the channel's next
    // operation follows on.
    await vi.waitFor(() => expect(doc.doc.seq).toBe(3));
    deliver(
      4,
      [{ type: "board.rename", payload: { id: "bd_a", name: "Dawn" } }],
      [{ id: "bd_a", rev: 7 }],
    );
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Dawn", rev: 7 });
    expect(server.calls("getProject")).toHaveLength(2);
  });

  // Verifies: FR-RT-02/AC3
  it("takes what the server picked of a board that another session created, which the appliers could not know, once it has read it at the same revision", async () => {
    const theirs = { ...board("bd_q", "Quay", 1), slug: "quay-2", order: "W" };
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      getBoard: () => theirs,
    });
    const { doc, realtime } = await open();
    realtime.send(
      testProject.id,
      [{ type: "board.create", payload: { id: "bd_q", name: "Quay" } }],
      [{ id: "bd_q", rev: 1 }],
    );
    await vi.waitFor(() =>
      expect(shown(doc, "bd_q")).toMatchObject({
        slug: "quay-2",
        order: "W",
        rev: 1,
      }),
    );
    expect(server.calls("getBoard")).toHaveLength(1);
  });

  it("tells the project's read what an operation took out of the project, as an unarchive does its archiving, with the role that it read", async () => {
    serve({
      ...tree([]),
      getProject: () => ({
        ...testProject,
        archived_at: "2026-11-04T10:00:00Z",
      }),
    });
    const { queryClient, realtime } = await open();
    realtime.send(
      testProject.id,
      [{ type: "project.unarchive", payload: {} }],
      [{ id: testProject.id, rev: 2 }],
    );
    const body = queryClient.getQueryData(
      projectQuery(testProject.id).queryKey,
    );
    expect(body).not.toHaveProperty("archived_at");
    expect(body).toMatchObject({ role: "owner", rev: 2, seq: 2 });
  });

  it("leaves the project's read as it is where it is as of a later seq than the document, as one that a page made once the document began from an earlier, until the operations up to it have come", async () => {
    serve(tree([]));
    const { queryClient, realtime } = await open();
    const key = projectQuery(testProject.id).queryKey;
    // The page read the project again, as its layout does once the read
    // that the document began from is stale, after two renames.
    queryClient.setQueryData(key, {
      ...testProject,
      name: "Lighthouse",
      rev: 3,
      seq: 3,
    });
    realtime.send(
      testProject.id,
      [{ type: "project.rename", payload: { name: "Harbour at night" } }],
      [{ id: testProject.id, rev: 2 }],
    );
    expect(queryClient.getQueryData(key)).toMatchObject({
      name: "Lighthouse",
      rev: 3,
      seq: 3,
    });
    realtime.send(
      testProject.id,
      [{ type: "project.rename", payload: { name: "Lighthouse" } }],
      [{ id: testProject.id, rev: 3 }],
    );
    realtime.send(
      testProject.id,
      [{ type: "project.rename", payload: { name: "Old light" } }],
      [{ id: testProject.id, rev: 4 }],
    );
    expect(queryClient.getQueryData(key)).toMatchObject({
      name: "Old light",
      rev: 4,
      seq: 4,
    });
  });

  it("leaves what it did not change as it was, so that what the page reads of that is not shown anew", async () => {
    serve(
      tree(
        [board("bd_a", "Harbour"), board("bd_b", "Lighthouse")],
        [folder("fld_a", "Act one")],
      ),
    );
    const { doc, realtime } = await open();
    const before = doc.store.getState().view;
    // What a component selects of the folders, as the tree's, hears of no
    // change of them.
    const folders = vi.fn();
    doc.store.subscribe((state, previous) => {
      if (state.view.folders !== previous.view.folders) {
        folders();
      }
    });
    realtime.send(
      testProject.id,
      [
        {
          type: "board.rename",
          payload: { id: "bd_a", name: "Harbour at night" },
        },
      ],
      [{ id: "bd_a", rev: 4 }],
    );
    const after = doc.store.getState().view;
    expect(after.boards.get("bd_a")?.name).toBe("Harbour at night");
    expect(after.boards).not.toBe(before.boards);
    expect(after.boards.get("bd_b")).toBe(before.boards.get("bd_b"));
    expect(after.folders).toBe(before.folders);
    expect(after.project).toBe(before.project);
    expect(after.nodes).toBe(before.nodes);
    expect(after.connections).toBe(before.connections);
    expect(after.variables).toBe(before.variables);
    expect(after.componentTypes).toBe(before.componentTypes);
    expect(after.components).toBe(before.components);
    expect(after.parts).toBe(before.parts);
    expect(folders).not.toHaveBeenCalled();
  });
});

describe("the page's own batches", () => {
  it("shows a batch at once, before the server answers, and takes the answer's revisions once it has", async () => {
    const answer = Promise.withResolvers<CommandResultBody>();
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () => answer.promise,
    });
    const { doc } = await open();
    const sent = doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at night",
      rev: 3,
    });
    expect(doc.doc.boards.get("bd_a")?.name).toBe("Harbour");
    expect(doc.store.getState().sending).toBe(1);
    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    expect(server.batches[0]).toEqual([
      {
        command_id: expect.any(String),
        type: "board.rename",
        payload: { id: "bd_a", name: "Harbour at night" },
        expected_rev: { bd_a: 3 },
      },
    ]);
    answer.resolve(applied(2, [{ id: "bd_a", rev: 4 }]));
    await expect(sent).resolves.toMatchObject({ seq: 2 });
    // The answer's seq is the next one, so the server has confirmed it.
    expect(doc.doc.seq).toBe(2);
    expect(doc.doc.boards.get("bd_a")).toMatchObject({
      name: "Harbour at night",
      rev: 4,
    });
    expect(doc.store.getState().view).toBe(doc.doc);
    expect(doc.store.getState().sending).toBe(0);
  });

  it("shows an answered batch on top of what the server confirmed until the channel brings the operations before it", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      applyCommands: () => applied(3, [{ id: "bd_a", rev: 4 }]),
    });
    const { doc, realtime } = await open();
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(doc.doc.seq).toBe(1);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at night",
      rev: 4,
    });
    realtime.send(
      testProject.id,
      [{ type: "board.rename", payload: { id: "bd_b", name: "Old light" } }],
      [{ id: "bd_b", rev: 4 }],
    );
    expect(doc.doc.seq).toBe(2);
    expect(shown(doc, "bd_a")?.name).toBe("Harbour at night");
    expect(shown(doc, "bd_b")?.name).toBe("Old light");
    realtime.send(testProject.id, server.batches[0], [{ id: "bd_a", rev: 4 }]);
    expect(doc.doc.seq).toBe(3);
    expect(doc.store.getState().view).toBe(doc.doc);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at night",
      rev: 4,
    });
  });

  it("shows what the appliers were not sure of at the revision that the answer gave, which the next batch expects, and what the server has once it has read it", async () => {
    const read = Promise.withResolvers<unknown>();
    serve({
      ...tree([board("bd_a", "Harbour")], [folder("fld_a", "Act one")]),
      getBoard: () => read.promise,
      applyCommands: () => applied(2, [{ id: "bd_a", rev: 4 }]),
    });
    const { doc } = await open();
    // A move without a key of order, which the server picks.
    await doc.send([
      {
        type: "board.move",
        payload: { id: "bd_a", folder_id: "fld_a" },
        expected_rev: { bd_a: 3 },
      },
    ]);
    expect(shown(doc, "bd_a")).toMatchObject({ folder_id: "fld_a", rev: 4 });
    read.resolve({
      ...board("bd_a", "Harbour", 4),
      folder_id: "fld_a",
      order: "X",
    });
    await vi.waitFor(() =>
      expect(shown(doc, "bd_a")).toMatchObject({ order: "X", rev: 4 }),
    );
  });

  it("gives what a batch changed, which it took from the batch's answer, the server's time of its operation, which the channel brings after", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () => applied(2, [{ id: "bd_a", rev: 4 }]),
    });
    const { doc, realtime, subscriber } = await open();
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(doc.doc.boards.get("bd_a")).toMatchObject({
      rev: 4,
      updated_at: time,
    });
    // The server's clock, which the page's is not.
    const committed = "2026-11-05T10:00:01.234Z";
    subscriber().operation({
      type: "operation",
      project_id: testProject.id,
      seq: 2,
      commands: server.batches[0],
      revisions: [{ id: "bd_a", rev: 4 }],
      created_at: committed,
    });
    expect(doc.doc.boards.get("bd_a")).toMatchObject({
      name: "Harbour at night",
      rev: 4,
      created_at: "2026-11-01T10:00:00Z",
      updated_at: committed,
    });
    expect(shown(doc, "bd_a")?.updated_at).toBe(committed);
  });

  it("applies a batch once when the channel brings its operation before the server's answer", async () => {
    const answer = Promise.withResolvers<CommandResultBody>();
    const server = serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      applyCommands: () => answer.promise,
    });
    const { doc, deliver } = await open();
    const sent = doc.send([rename("bd_a", "Harbour at night", 3)]);
    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    deliver(2, server.batches[0], [{ id: "bd_a", rev: 4 }]);
    expect(doc.doc.seq).toBe(2);
    expect(doc.store.getState().view).toBe(doc.doc);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at night",
      rev: 4,
    });
    answer.resolve(applied(2, [{ id: "bd_a", rev: 4 }]));
    await sent;
    expect(doc.doc.seq).toBe(2);
    expect(doc.store.getState().view).toBe(doc.doc);
    // The next operation is the next seq's, which the document applies.
    deliver(
      3,
      [{ type: "board.rename", payload: { id: "bd_b", name: "Old light" } }],
      [{ id: "bd_b", rev: 4 }],
    );
    expect(shown(doc, "bd_b")?.name).toBe("Old light");
    expect(server.calls("getProject")).toHaveLength(1);
  });

  it("sends batches one at a time, moving what one made on top of another expects to the revisions that the other's answer gave", async () => {
    const first = Promise.withResolvers<CommandResultBody>();
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        first.promise,
        applied(3, [{ id: "bd_a", rev: 5 }]),
      ),
    });
    const { doc } = await open();
    const a = doc.send([rename("bd_a", "Harbour at dusk", 3)]);
    // The page shows the board at the revision that it read, which the
    // batch that it makes next expects.
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at dusk",
      rev: 3,
    });
    const b = doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(shown(doc, "bd_a")?.name).toBe("Harbour at night");
    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    await flush();
    expect(server.batches).toHaveLength(1);
    expect(doc.store.getState().sending).toBe(2);
    first.resolve(applied(2, [{ id: "bd_a", rev: 4 }]));
    await a;
    await b;
    expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
      { bd_a: 3 },
      { bd_a: 4 },
    ]);
    expect(doc.doc.seq).toBe(3);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at night",
      rev: 5,
    });
  });

  // A comment is no part of the draft, whose batches change none of it
  // (plan item 74), so what a batch of one changes is what it expects.
  it("moves what a batch of a comment expects past the page's batch of the same comment that it was queued behind, though the document holds no comment", async () => {
    const first = Promise.withResolvers<CommandResultBody>();
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        first.promise,
        applied(3, [{ id: "cmt_a", rev: 5 }]),
      ),
    });
    const { doc } = await open();
    const body: RichTextDoc = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Lit." }] },
      ],
    };
    // The edit of a thread's first comment, and its resolution, which the
    // page made on top of the revision that the list showed, before the
    // edit's answer came.
    const edit = doc.send(
      [
        {
          type: "comment.edit",
          payload: { id: "cmt_a", body },
          expected_rev: { cmt_a: 3 },
        },
      ],
      { history: false },
    );
    const resolve = doc.send(
      [
        {
          type: "comment.resolve",
          payload: { id: "cmt_a" },
          expected_rev: { cmt_a: 3 },
        },
      ],
      { history: false },
    );
    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    first.resolve(applied(2, [{ id: "cmt_a", rev: 4 }]));
    await edit;
    await resolve;
    expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
      { cmt_a: 3 },
      { cmt_a: 4 },
    ]);
  });

  it("moves what a batch expects past the page's own batch that applied on top of that revision, as a dialog's that opened before the answer to it came, rather than be refused for the page's own change", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(2, [{ id: "bd_a", rev: 4 }]),
        applied(3, [{ id: "bd_a", rev: 5 }]),
      ),
    });
    const { doc } = await open();
    await doc.send([redescribe("bd_a", "Where the tale ends", 3)]);
    // A dialog that opened while the batch was under way holds the
    // revision that the board had then.
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(server.batches[1][0].expected_rev).toEqual({ bd_a: 4 });
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at night",
      description: "Where the tale ends",
      rev: 5,
    });
  });

  it("moves what a batch expects past the page's own batches alone, and is refused for a change made elsewhere after them", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(2, [{ id: "bd_a", rev: 4 }]),
        conflict(
          {
            ...board("bd_a", "Old harbour", 5),
            description: "Where the tale ends",
          },
          4,
        ),
      ),
    });
    const { doc, realtime } = await open();
    await doc.send([redescribe("bd_a", "Where the tale ends", 3)]);
    realtime.send(
      testProject.id,
      [{ type: "board.rename", payload: { id: "bd_a", name: "Old harbour" } }],
      [{ id: "bd_a", rev: 5 }],
    );
    const refusal = await doc
      .send([rename("bd_a", "Harbour at night", 3)])
      .catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(ConflictError);
    expect((refusal as ConflictError).overlaps[0].fields).toEqual([
      { field: "name", mine: "Harbour at night", theirs: "Old harbour" },
    ]);
    expect(server.batches[1][0].expected_rev).toEqual({ bd_a: 4 });
  });

  it("leaves the view as it was where nothing changed while a batch is under way, rather than apply the batch anew", async () => {
    const answer = Promise.withResolvers<CommandResultBody>();
    serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () => answer.promise,
    });
    const { doc, deliver } = await open();
    const sent = doc.send([rename("bd_a", "Harbour at night", 3)]);
    const view = doc.store.getState().view;
    // An operation that the document has already, which it passes over.
    deliver(testProject.seq, [], []);
    expect(doc.store.getState().view).toBe(view);
    answer.resolve(applied(2, [{ id: "bd_a", rev: 4 }]));
    await sent;
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at night",
      rev: 4,
    });
  });

  it("takes a batch that no answer came to out of the view, and sends it again with the IDs that its commands had", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        new NetworkError(new TypeError("Failed to fetch")),
        applied(2, [{ id: "bd_a", rev: 4 }]),
        applied(3, [{ id: "bd_a", rev: 5 }]),
      ),
    });
    const { doc } = await open();
    const commands = [rename("bd_a", "Harbour at night", 3)];
    await expect(doc.send(commands)).rejects.toBeInstanceOf(NetworkError);
    expect(shown(doc, "bd_a")?.name).toBe("Harbour");
    expect(doc.store.getState().sending).toBe(0);
    // While the channel is not live, the tree is read again, as the batch
    // may have applied all the same.
    await vi.waitFor(() => expect(server.calls("listBoards")).toHaveLength(2));
    await doc.send(commands);
    expect(server.batches[1][0].command_id).toBe(
      server.batches[0][0].command_id,
    );
    expect(shown(doc, "bd_a")?.name).toBe("Harbour at night");
    // Once answered, the same commands are another batch, with IDs of its own.
    await doc.send(commands);
    expect(server.batches[2][0].command_id).not.toBe(
      server.batches[0][0].command_id,
    );
  });

  it("gives a batch the same as one that is queued or under way IDs of its own, as once a change goes back and forth, each expecting what the answer before it left", async () => {
    const first = Promise.withResolvers<CommandResultBody>();
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        first.promise,
        applied(3, [{ id: "bd_a", rev: 5 }]),
        applied(4, [{ id: "bd_a", rev: 6 }]),
      ),
    });
    const { doc } = await open();
    const sent = [
      doc.send([rename("bd_a", "Harbour at dusk", 3)]),
      doc.send([rename("bd_a", "Harbour at night", 3)]),
      doc.send([rename("bd_a", "Harbour at dusk", 3)]),
    ];
    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    first.resolve(applied(2, [{ id: "bd_a", rev: 4 }]));
    await Promise.all(sent);
    expect(
      new Set(server.batches.map((batch) => batch[0].command_id)).size,
    ).toBe(3);
    expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
      { bd_a: 3 },
      { bd_a: 4 },
      { bd_a: 5 },
    ]);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at dusk",
      rev: 6,
    });
  });

  it("sends a batch sent again as it was, queued once the operation of the batch that no answer came to comes, and is answered as that one", async () => {
    const other = Promise.withResolvers<CommandResultBody>();
    const server = serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      applyCommands: inTurn(
        new NetworkError(new TypeError("Failed to fetch")),
        other.promise,
        applied(2, [{ id: "bd_a", rev: 4 }]),
      ),
    });
    const { doc, realtime, deliver } = await open();
    realtime.hold(testProject.id);
    const night = [rename("bd_a", "Harbour at night", 3)];
    await expect(doc.send(night)).rejects.toBeInstanceOf(NetworkError);
    const light = doc.send([rename("bd_b", "Old light", 3)]);
    const again = doc.send(night);
    await vi.waitFor(() => expect(server.batches).toHaveLength(2));
    // The batch that no answer came to applied as seq 2, whose operation,
    // with its commands' IDs, comes while the one sent again waits behind
    // another.
    deliver(2, server.batches[0], [{ id: "bd_a", rev: 4 }]);
    other.resolve(applied(3, [{ id: "bd_b", rev: 4 }]));
    await light;
    await expect(again).resolves.toMatchObject({ status: "applied", seq: 2 });
    expect(server.batches[2][0].command_id).toBe(
      server.batches[0][0].command_id,
    );
    expect(doc.store.getState().sending).toBe(0);
    expect(doc.store.getState().view).toBe(doc.doc);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at night",
      rev: 4,
    });
  });

  it("does not send a batch queued while the page signed in to another account as that account's", async () => {
    const first = Promise.withResolvers<CommandResultBody>();
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(first.promise),
    });
    const { doc, queryClient } = await open();
    const dusk = doc.send([rename("bd_a", "Harbour at dusk", 3)]);
    const night = doc.send([rename("bd_a", "Harbour at night", 3)]);
    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    const other = {
      ...testSession,
      user_id: "usr_other",
      csrf_token: "other-csrf-token",
    };
    queryClient.setQueryData(sessionQuery.queryKey, other);
    first.resolve(applied(2, [{ id: "bd_a", rev: 4 }]));
    await dusk;
    await expect(night).rejects.toThrow(/another account/);
    expect(server.batches).toHaveLength(1);
  });
});

describe("a batch refused for a revision that changed elsewhere (§7.10)", () => {
  it("is sent again where what it changes changed elsewhere to what it writes, as once two users give a board the same name", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        conflict(board("bd_a", "Harbour at night", 4)),
        applied(2, [{ id: "bd_a", rev: 5 }]),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
      { bd_a: 3 },
      { bd_a: 4 },
    ]);
  });

  it("is sent again by itself, expecting the current revision, with new command IDs, where nothing that it changes changed elsewhere", async () => {
    const theirs = { ...board("bd_a", "Harbour", 4), color: "blue" as const };
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        conflict(theirs),
        applied(2, [{ id: "bd_a", rev: 5 }]),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
      { bd_a: 3 },
      { bd_a: 4 },
    ]);
    expect(server.batches[1][0].command_id).not.toBe(
      server.batches[0][0].command_id,
    );
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at night",
      color: "blue",
      rev: 5,
    });
  });

  describe("of the project's host functions, which are compared one by one", () => {
    const f = (name: string, returns: HostFunction["returns"] = "bool") => ({
      name,
      parameters: [],
      returns,
      pure: true,
    });
    /**
     * Serves the project with the functions had, whose first batch is
     * refused, as another session's left it with theirs since, and whose
     * next one applies, and leaves it with left.
     */
    const declares = async (
      had: HostFunction[],
      theirs: HostFunction[],
      left: HostFunction[] = [],
    ) => {
      const at = (rev: number, functions: HostFunction[]) => ({
        ...testProject,
        rev,
        seq: rev,
        ...(functions.length === 0 ? {} : { functions }),
      });
      let project = at(1, had);
      const server = serve({
        ...tree([]),
        getProject: () => project,
        applyCommands: () => {
          if (project.rev > 1) {
            project = at(3, left);
            return applied(3, [{ id: project.id, rev: 3 }]);
          }
          project = at(2, theirs);
          throw refused(409, {
            code: "revision_conflict",
            details: {
              conflicts: [
                {
                  command: 0,
                  command_id: "00000000-0000-7000-8000-000000000001",
                  type: "project.change_function",
                  id: project.id,
                  expected_rev: 1,
                  exists: true,
                  current_rev: 2,
                },
              ],
              states: { [project.id]: project },
            },
          });
        },
      });
      return { server, doc: (await open()).doc };
    };
    const expected_rev = { [testProject.id]: 1 };
    const change = (name: string, to: HostFunction): Command => ({
      type: "project.change_function",
      payload: { name, function: to },
      expected_rev,
    });
    const remove = (name: string): Command => ({
      type: "project.delete_function",
      payload: { name },
      expected_rev,
    });
    const add = (to: HostFunction): Command => ({
      type: "project.add_function",
      payload: { function: to },
      expected_rev,
    });
    // Functions of the names that every object has are functions as any.
    const a = f("constructor");
    const b = f("toString");
    const other = f("roll");

    it.each<[string, Command, HostFunction[], HostFunction[], HostFunction[]]>([
      [
        "a change of one is sent again where another was declared elsewhere",
        change(a.name, f(a.name, "int")),
        [a, b],
        [a, other, b],
        [f(a.name, "int"), other, b],
      ],
      [
        "a change of one is sent again where another was changed elsewhere",
        change(a.name, f(a.name, "int")),
        [a, b],
        [a, f(b.name, "int")],
        [f(a.name, "int"), f(b.name, "int")],
      ],
      [
        "a change of one is sent again where it was changed to the same elsewhere",
        change(a.name, f(a.name, "int")),
        [a, b],
        [f(a.name, "int"), b],
        [f(a.name, "int"), b],
      ],
      [
        "a deletion of one is sent again where another was deleted elsewhere",
        remove(a.name),
        [a, b],
        [a],
        [],
      ],
      [
        "a new one is sent again where the first of the project was declared elsewhere",
        add(a),
        [],
        [b],
        [a, b],
      ],
    ])("%s", async (_, command, had, theirs, left) => {
      const { server, doc } = await declares(had, theirs, left);
      await doc.send([command]);
      expect(server.batches.map(([c]) => c.expected_rev)).toEqual([
        { [testProject.id]: 1 },
        { [testProject.id]: 2 },
      ]);
      expect(doc.store.getState().view.project?.functions ?? []).toEqual(left);
    });

    it.each<[string, Command, HostFunction[]]>([
      [
        "a change of one is refused where it was changed elsewhere",
        change(a.name, f(a.name, "int")),
        [f(a.name, "float"), b],
      ],
      [
        "a change of one is refused where it was deleted elsewhere",
        change(a.name, f(a.name, "int")),
        [b],
      ],
      [
        "a change of one that leaves it as it was is refused where it was changed elsewhere, which it would take back",
        change(a.name, a),
        [f(a.name, "int"), b],
      ],
      [
        "a new name of one is refused where it was changed elsewhere",
        change(a.name, other),
        [f(a.name, "int"), b],
      ],
      [
        "a new name of one is refused where another of that name was declared elsewhere",
        change(a.name, other),
        [a, f(other.name, "int"), b],
      ],
      [
        "a deletion of one is refused where it was changed elsewhere",
        remove(a.name),
        [f(a.name, "int"), b],
      ],
    ])("%s", async (_, command, theirs) => {
      const { server, doc } = await declares([a, b], theirs);
      const error = await doc.send([command]).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictError);
      expect(
        (error as ConflictError).overlaps[0].fields.map((o) => o.field),
      ).toEqual(["functions"]);
      expect(server.batches).toHaveLength(1);
      expect(doc.store.getState().view.project?.functions).toEqual(theirs);
    });
  });

  it("is refused with both values of each field that it changes that changed elsewhere too, and the page shows theirs", async () => {
    const theirs = board("bd_a", "Old harbour", 4);
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(conflict(theirs)),
    });
    const { doc } = await open();
    const error = await doc
      .send([rename("bd_a", "Harbour at night", 3)])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).overlaps).toEqual([
      {
        id: "bd_a",
        state: theirs,
        fields: [
          { field: "name", mine: "Harbour at night", theirs: "Old harbour" },
        ],
        gone: false,
      },
    ]);
    expect(server.batches).toHaveLength(1);
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Old harbour", rev: 4 });
  });

  it("is refused with both values of a field that changed elsewhere since the revision that it expects, though the page shows the entity as it is now, as a form that holds what it showed does", async () => {
    const theirs = {
      ...board("bd_a", "Harbour", 4),
      description: "Where the tale ends",
    };
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(conflict(theirs)),
    });
    const { doc, realtime } = await open();
    realtime.send(
      testProject.id,
      [
        {
          type: "board.describe",
          payload: { id: "bd_a", description: "Where the tale ends" },
        },
      ],
      [{ id: "bd_a", rev: 4 }],
    );
    expect(shown(doc, "bd_a")?.rev).toBe(4);
    const error = await doc
      .send([redescribe("bd_a", "Where it begins", 3)])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).overlaps[0].fields).toEqual([
      {
        field: "description",
        mine: "Where it begins",
        theirs: "Where the tale ends",
      },
    ]);
    expect(server.batches).toHaveLength(1);
  });

  it("is sent again where what changed elsewhere since the revision that it expects is none of what it changes, though the page shows the entity as it is now", async () => {
    const theirs = { ...board("bd_a", "Harbour", 4), color: "blue" as const };
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        conflict(theirs),
        applied(3, [{ id: "bd_a", rev: 5 }]),
      ),
    });
    const { doc, realtime } = await open();
    realtime.send(
      testProject.id,
      [{ type: "board.set_color", payload: { id: "bd_a", color: "blue" } }],
      [{ id: "bd_a", rev: 4 }],
    );
    await doc.send([redescribe("bd_a", "Where it begins", 3)]);
    expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
      { bd_a: 3 },
      { bd_a: 4 },
    ]);
    expect(shown(doc, "bd_a")).toMatchObject({
      description: "Where it begins",
      color: "blue",
      rev: 5,
    });
  });

  it("is sent again where what changed elsewhere, which the project read anew brought, is none of what it changes, as a form that holds what it showed before expects", async () => {
    const theirs = { ...board("bd_a", "Harbour", 4), color: "blue" as const };
    let boards = [board("bd_a", "Harbour")];
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page(boards),
      applyCommands: inTurn(
        conflict(theirs),
        applied(4, [{ id: "bd_a", rev: 5 }]),
      ),
    });
    const { doc, deliver } = await open();
    // A gap, after which the document reads the board anew, as it is now.
    boards = [theirs];
    deliver(3, [], []);
    await vi.waitFor(() => expect(shown(doc, "bd_a")?.rev).toBe(4));
    await doc.send([redescribe("bd_a", "Where it begins", 3)]);
    expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
      { bd_a: 3 },
      { bd_a: 4 },
    ]);
    expect(shown(doc, "bd_a")).toMatchObject({
      description: "Where it begins",
      color: "blue",
      rev: 5,
    });
  });

  it("is refused with both values of each field that it changes that has another value now, where the document no longer knows the entity at the revision that it expects", async () => {
    const theirs = {
      ...board("bd_a", "Harbour", 4),
      description: "Where the tale ends",
      color: "blue" as const,
    };
    // A thousand other boards, whose states before the project read anew
    // the document keeps after the board's, which it forgets.
    const others = Array.from({ length: 1_000 }, (_, i) =>
      board(`bd_${i}`, `Board ${i}`),
    );
    let boards = [board("bd_a", "Harbour"), ...others];
    serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page(boards),
      applyCommands: inTurn(conflict(theirs)),
    });
    const { doc, deliver } = await open();
    // A gap, after which the document reads the boards anew, as they are now.
    boards = [theirs, ...others.map((b) => ({ ...b, rev: 4 }))];
    deliver(3, [], []);
    await vi.waitFor(() => expect(shown(doc, "bd_a")?.rev).toBe(4));
    const error = await doc
      .send([redescribe("bd_a", "Where it begins", 3)])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).overlaps[0].fields).toEqual([
      {
        field: "description",
        mine: "Where it begins",
        theirs: "Where the tale ends",
      },
    ]);
  });

  describe("made on top of a batch of the page's own that has no answer yet, once the project read anew has what another session changed after that batch", () => {
    // The page's rename applied, and another session then changed the board
    // to theirs, both of which the project has as the page, whose channel had
    // a gap, reads it anew, before the answer to the rename comes.
    const dusk = "Harbour at dusk";
    async function overtaken(theirs: Partial<Board>, ...answers: unknown[]) {
      const now = { ...board("bd_a", dusk, 5), ...theirs };
      let boards = [board("bd_a", "Harbour")];
      const answer = Promise.withResolvers<unknown>();
      const rest = inTurn(
        ...answers.map((a) => (a === "refused" ? conflict(now, 4) : a)),
      );
      const server = serve({
        getProject: () => testProject,
        listFolders: () => page([]),
        listBoards: () => page(boards),
        applyCommands: () =>
          server.batches.length === 1 ? answer.promise : rest(),
      });
      const opened = await open();
      opened.realtime.hold(testProject.id);
      const first = opened.doc.send([rename("bd_a", dusk, 3)]);
      await vi.waitFor(() => expect(server.batches).toHaveLength(1));
      boards = [now];
      opened.deliver(9, [], []);
      // The page shows its own rename still, over the board as it is now.
      await vi.waitFor(() =>
        expect(shown(opened.doc, "bd_a")).toMatchObject({ name: dusk, rev: 5 }),
      );
      return {
        ...opened,
        server,
        answer: async (
          given: unknown = applied(2, [{ id: "bd_a", rev: 4 }]),
        ) => {
          answer.resolve(given);
          await first;
        },
      };
    }

    it("is refused for what that session changed of what it changes, which the page did not show, rather than written over it", async () => {
      const { doc, server, answer } = await overtaken(
        { name: "Old harbour" },
        "refused",
      );
      const second = doc
        .send([rename("bd_a", "Harbour at dawn", 5)])
        .catch((e: unknown) => e);
      await answer();
      const error = await second;
      expect(error).toBeInstanceOf(ConflictError);
      expect((error as ConflictError).overlaps[0].fields).toEqual([
        { field: "name", mine: "Harbour at dawn", theirs: "Old harbour" },
      ]);
      expect(server.batches[1][0].expected_rev).toEqual({ bd_a: 4 });
      expect(shown(doc, "bd_a")).toMatchObject({ name: "Old harbour", rev: 5 });
    });

    it.each<[string, unknown, number]>([
      ["applied", undefined, 4],
      [
        "already_applied",
        {
          status: "already_applied",
          seq: 2,
          revisions: [{ id: "bd_a", rev: 5 }],
          not_reconnected: [],
          undo: null,
        },
        3,
      ],
    ])(
      "is refused for what that session put back as it was before that batch, rather than written over it, once that batch is answered as %s",
      async (_, given, expected) => {
        const { doc, server, answer } = await overtaken(
          { name: "Harbour" },
          "refused",
        );
        const second = doc
          .send([rename("bd_a", "Harbour at dawn", 5)])
          .catch((e: unknown) => e);
        await answer(given);
        const error = await second;
        expect(error).toBeInstanceOf(ConflictError);
        expect((error as ConflictError).overlaps[0].fields).toEqual([
          { field: "name", mine: "Harbour at dawn", theirs: "Harbour" },
        ]);
        expect(server.batches[1][0].expected_rev).toEqual({ bd_a: expected });
      },
    );

    it("is refused so too where it waited for an undo, asked for before it, as that batch was answered", async () => {
      const { doc, server, answer } = await overtaken(
        { name: "Harbour" },
        "refused",
      );
      const undone = doc.undo();
      const second = doc
        .send([rename("bd_a", "Harbour at dawn", 5)])
        .catch((e: unknown) => e);
      await answer();
      await undone;
      expect(await second).toBeInstanceOf(ConflictError);
      expect(server.batches[1][0].expected_rev).toEqual({ bd_a: 4 });
    });

    it("is sent as it was made where that session changed nothing that it changes", async () => {
      const { doc, server, answer } = await overtaken(
        { name: "Old harbour" },
        applied(10, [{ id: "bd_a", rev: 6 }]),
      );
      const second = doc.send([redescribe("bd_a", "Mine", 5)]);
      await answer();
      await second;
      expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
        { bd_a: 3 },
        { bd_a: 5 },
      ]);
      expect(shown(doc, "bd_a")).toMatchObject({
        name: "Old harbour",
        description: "Mine",
        rev: 6,
      });
    });

    // A guard, as it was so before such a batch was moved back.
    it("is sent as it was made where the page showed all that that session changed", async () => {
      const { doc, server, answer } = await overtaken(
        { color: "blue" },
        applied(10, [{ id: "bd_a", rev: 6 }]),
      );
      const gone = doc.send([deletion("bd_a", 5)]);
      await answer();
      await gone;
      expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
        { bd_a: 3 },
        { bd_a: 5 },
      ]);
    });

    it("moves on what was made on top of it, once it is sent again past one more change", async () => {
      const now: Board = { ...board("bd_a", "Old harbour", 6), color: "blue" };
      const answered = Promise.withResolvers<unknown>();
      const { doc, server, answer } = await overtaken(
        { name: "Old harbour" },
        conflict(now, 5),
        answered.promise,
        applied(11, [{ id: "bd_a", rev: 8 }]),
      );
      const second = doc.send([redescribe("bd_a", "Mine", 5)]);
      await answer();
      await vi.waitFor(() => expect(server.batches).toHaveLength(3));
      expect(shown(doc, "bd_a")).toMatchObject({ color: "blue", rev: 6 });
      const gone = doc.send([deletion("bd_a", 6)]);
      answered.resolve(applied(10, [{ id: "bd_a", rev: 7 }]));
      await Promise.all([second, gone]);
      expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
        { bd_a: 3 },
        { bd_a: 5 },
        { bd_a: 6 },
        { bd_a: 7 },
      ]);
    });
  });

  it("is refused for what another session changed of what it changes, rather than written over it, where the page showed a batch of its own over that, which is refused for it too", async () => {
    const theirs = board("bd_a", "Old harbour", 4);
    const refusal = Promise.withResolvers<unknown>();
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(refusal.promise, conflict(theirs)),
    });
    const { doc, realtime, deliver } = await open();
    realtime.hold(testProject.id);
    const first = doc
      .send([rename("bd_a", "Harbour at dusk", 3)])
      .catch((e: unknown) => e);
    deliver(2, [rename("bd_a", "Old harbour", 3)], [{ id: "bd_a", rev: 4 }]);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at dusk",
      rev: 4,
    });
    const second = doc
      .send([rename("bd_a", "Harbour at dawn", 4)])
      .catch((e: unknown) => e);
    refusal.reject(conflict(theirs));
    expect(await first).toBeInstanceOf(ConflictError);
    const error = await second;
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).overlaps[0].fields).toEqual([
      { field: "name", mine: "Harbour at dawn", theirs: "Old harbour" },
    ]);
    expect(server.batches[1][0].expected_rev).toEqual({ bd_a: 3 });
  });

  // Guards, as it was so before such a batch was moved back.
  it.each<[string, Command[], Command]>([
    [
      "another board",
      [redescribe("bd_a", "Mine", 3), rename("bd_b", "Lighthouse at dusk", 3)],
      redescribe("bd_a", "Mine too", 4),
    ],
    [
      "another board, as a deletion",
      [redescribe("bd_a", "Mine", 3), rename("bd_b", "Lighthouse at dusk", 3)],
      deletion("bd_a", 4),
    ],
    [
      "another field of the board",
      [redescribe("bd_a", "Mine", 3), rename("bd_a", "Harbour at dusk", 3)],
      redescribe("bd_a", "Mine too", 4),
    ],
  ])(
    "is sent as it was made, rather than refused for what nobody else changed, where a batch of the page's own that it was made on top of is refused for %s",
    async (_, first, second) => {
      const theirs = [
        board("bd_a", "Old harbour", 4),
        board("bd_b", "Old lighthouse", 4),
      ].filter((b) => first.some((c) => c.expected_rev?.[b.id] !== undefined));
      const refusal = Promise.withResolvers<unknown>();
      const server = serve({
        ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
        applyCommands: inTurn(
          refusal.promise,
          applied(4, [{ id: "bd_a", rev: 5 }]),
        ),
      });
      const { doc, realtime, deliver } = await open();
      realtime.hold(testProject.id);
      const mine = doc.send(first).catch((e: unknown) => e);
      for (const [i, b] of theirs.entries()) {
        deliver(2 + i, [rename(b.id, b.name, 3)], [{ id: b.id, rev: 4 }]);
      }
      expect(shown(doc, "bd_a")).toMatchObject({ description: "Mine", rev: 4 });
      const sent = doc.send([second]);
      refusal.reject(
        refused(409, {
          code: "revision_conflict",
          details: {
            conflicts: theirs.map((b) => ({
              command: 0,
              command_id: "00000000-0000-7000-8000-000000000001",
              type: "board.rename",
              id: b.id,
              expected_rev: 3,
              exists: true,
              current_rev: 4,
            })),
            states: Object.fromEntries(theirs.map((b) => [b.id, b])),
          },
        }),
      );
      expect(await mine).toBeInstanceOf(ConflictError);
      await sent;
      expect(server.batches[1][0].expected_rev).toEqual({ bd_a: 4 });
    },
  );

  it("is refused for what another session changed, rather than written over it, where the batch of the page's own that it was made on top of was made of a form that held another batch of its own in place of that", async () => {
    const renamed = board("bd_a", "Old harbour", 4);
    const theirs = { ...renamed, description: "Theirs", rev: 5 };
    const [dusk, form] = [
      Promise.withResolvers<unknown>(),
      Promise.withResolvers<unknown>(),
    ];
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(dusk.promise, form.promise, conflict(theirs)),
    });
    const { doc, realtime, deliver } = await open();
    realtime.hold(testProject.id);
    const first = doc
      .send([rename("bd_a", "Harbour at dusk", 3)])
      .catch((e: unknown) => e);
    deliver(2, [rename("bd_a", "Old harbour", 3)], [{ id: "bd_a", rev: 4 }]);
    // The form holds the board as the page shows it now, at revision 4.
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at dusk",
      rev: 4,
    });
    deliver(3, [redescribe("bd_a", "Theirs", 4)], [{ id: "bd_a", rev: 5 }]);
    const second = doc
      .send([
        rename("bd_a", "Harbour at noon", 4),
        redescribe("bd_a", "Mine", 4),
      ])
      .catch((e: unknown) => e);
    dusk.reject(conflict(theirs));
    expect(await first).toBeInstanceOf(ConflictError);
    const third = doc
      .send([rename("bd_a", "Harbour at dawn", 5)])
      .catch((e: unknown) => e);
    form.reject(conflict(theirs, 4));
    expect(await second).toBeInstanceOf(ConflictError);
    expect(await third).toBeInstanceOf(ConflictError);
    expect(server.batches[2][0].expected_rev).toEqual({ bd_a: 4 });
  });

  it("is refused for what another session changed of what it changes, rather than written over it, where the page showed a batch of its own over that, which the server answers as applied already", async () => {
    const theirs = board("bd_a", "Old harbour", 5);
    const answer = Promise.withResolvers<unknown>();
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      getBoard: () => theirs,
      applyCommands: inTurn(
        new NetworkError(new TypeError("Failed to fetch")),
        answer.promise,
        conflict(theirs),
      ),
    });
    const { doc, realtime, deliver } = await open();
    realtime.hold(testProject.id);
    const dusk = [rename("bd_a", "Harbour at dusk", 3)];
    await expect(doc.send(dusk)).rejects.toThrow(NetworkError);
    const again = doc.send(dusk);
    // The board is read for a change that its operation does not tell.
    deliver(2, [], [{ id: "bd_a", rev: 4 }]);
    await vi.waitFor(() => expect(shown(doc, "bd_a")?.rev).toBe(5));
    expect(shown(doc, "bd_a")?.name).toBe("Harbour at dusk");
    const dawn = doc
      .send([rename("bd_a", "Harbour at dawn", 5)])
      .catch((e: unknown) => e);
    answer.resolve({
      ...applied(3, [{ id: "bd_a", rev: 5 }]),
      status: "already_applied",
    });
    await again;
    expect(await dawn).toBeInstanceOf(ConflictError);
    expect(server.batches[2][0].expected_rev).toEqual({ bd_a: 3 });
  });

  describe("made on top of a batch of the page's own that changes a component without expecting its revision, as a retype of an attribute does, once the project read anew has what another session changed of the component", () => {
    const times = {
      created_at: "2026-11-01T10:00:00Z",
      updated_at: "2026-11-01T10:00:00Z",
    };
    const type = {
      id: "ct_a",
      project_id: testProject.id,
      key: "hero",
      name: "Hero",
      icon: "none",
      attributes: [
        {
          id: "atr_a",
          component_type_id: "ct_a",
          order: "V",
          key: "might",
          name: "Might",
          type: "int",
          default: 0,
          runtime: false,
          rev: 1,
          ...times,
        },
      ],
      rev: 1,
      ...times,
    };
    const elara = {
      id: "cmp_a",
      project_id: testProject.id,
      component_type_id: "ct_a",
      order: "V",
      key: "elara",
      name: "Elara",
      description: { type: "doc", content: [{ type: "paragraph" }] },
      attributes: { atr_a: 1 } as Record<string, unknown>,
      rev: 3,
      ...times,
    };
    /** Has the page retype the attribute to a text, which resets the component's value to none, read the project anew, with the component as now, before the answer to that, which given gives then, and give the component a value on top of it, which rest answers. */
    async function overtaken(
      now: typeof elara,
      given: (answer: PromiseWithResolvers<unknown>) => void,
      rest: () => unknown,
    ) {
      let component = elara;
      const answer = Promise.withResolvers<unknown>();
      const server = serve({
        ...tree([]),
        listComponentTypes: () => page([type]),
        listComponents: () => page([component]),
        getComponent: () => component,
        applyCommands: () =>
          server.batches.length === 1 ? answer.promise : rest(),
      });
      const { doc, realtime, deliver } = await open();
      realtime.hold(testProject.id);
      await doc.load("components");
      await doc.readComponent("cmp_a");
      const first = doc
        .send([
          {
            type: "attribute.retype",
            payload: {
              id: "atr_a",
              type: "text",
              conversion: "reset",
              default: "none",
            },
            expected_rev: { atr_a: 1 },
          },
        ])
        .catch((e: unknown) => e);
      await vi.waitFor(() => expect(server.batches).toHaveLength(1));
      component = now;
      deliver(9, [], []);
      const { rev } = now;
      await vi.waitFor(() =>
        expect(doc.store.getState().view.components.get("cmp_a")).toMatchObject(
          { attributes: { atr_a: "none" }, rev },
        ),
      );
      const second = doc
        .send([
          {
            type: "component.set_attribute",
            payload: { id: "cmp_a", attribute_id: "atr_a", value: "great" },
            expected_rev: { cmp_a: rev },
          },
        ])
        .catch((e: unknown) => e);
      given(answer);
      await first;
      return { server, answered: await second };
    }

    it("is refused for that session's value of what it changes, rather than written over it", async () => {
      const now = { ...elara, attributes: { atr_a: "small" }, rev: 5 };
      const { server, answered } = await overtaken(
        now,
        (answer) =>
          answer.resolve(
            applied(10, [
              { id: "atr_a", rev: 2 },
              { id: "cmp_a", rev: 4 },
            ]),
          ),
        () => {
          throw refused(409, {
            code: "revision_conflict",
            details: {
              conflicts: [
                { id: "cmp_a", expected_rev: 4, exists: true, current_rev: 5 },
              ],
              states: { cmp_a: now },
            },
          });
        },
      );
      expect(answered).toBeInstanceOf(ConflictError);
      expect(server.batches[1][0].expected_rev).toEqual({ cmp_a: 4 });
    });

    it.each([
      ["before the channel brings either", 0],
      ["once the channel has brought that change alone", 1],
      ["once the channel has brought both", 2],
    ])(
      "is compared with what the form that it was made in showed of the page's own batch, whose answer came before the operation of what that session changed before it, %s",
      async (_, brought) => {
        // Another session renames the component, after which the page's retype
        // resets its value.
        const now = {
          ...elara,
          name: "Elara Finch",
          attributes: { atr_a: "none" },
          rev: 5,
        };
        let current: typeof elara = now;
        const server = serve({
          ...tree([]),
          listComponentTypes: () => page([type]),
          listComponents: () => page([elara]),
          getComponent: () => elara,
          applyCommands: ({ body }) => {
            const [first] = body?.commands ?? [];
            if (first.type === "attribute.retype") {
              return applied(3, [
                { id: "atr_a", rev: 2 },
                { id: "cmp_a", rev: 5 },
              ]);
            }
            const { cmp_a: expected } = first.expected_rev as { cmp_a: number };
            if (expected !== current.rev) {
              throw refused(409, {
                code: "revision_conflict",
                details: {
                  conflicts: [
                    {
                      id: "cmp_a",
                      expected_rev: expected,
                      exists: true,
                      current_rev: current.rev,
                    },
                  ],
                  states: { cmp_a: current },
                },
              });
            }
            current = { ...current, rev: current.rev + 1 };
            return applied(4, [{ id: "cmp_a", rev: current.rev }]);
          },
        });
        const { doc, realtime, deliver } = await open();
        realtime.hold(testProject.id);
        await doc.load("components");
        await doc.readComponent("cmp_a");
        await doc.send([
          {
            type: "attribute.retype",
            payload: {
              id: "atr_a",
              type: "text",
              conversion: "reset",
              default: "none",
            },
            expected_rev: { atr_a: 1 },
          },
        ]);
        const held = () => doc.store.getState().view.components.get("cmp_a");
        const form = held() as typeof elara;
        expect(form).toMatchObject({
          name: "Elara",
          attributes: { atr_a: "none" },
          rev: 3,
        });
        if (brought > 0) {
          deliver(
            2,
            [
              {
                type: "component.rename",
                payload: { id: "cmp_a", name: "Elara Finch" },
              },
            ],
            [{ id: "cmp_a", rev: 4 }],
          );
        }
        if (brought > 1) {
          deliver(3, server.batches[0], [
            { id: "atr_a", rev: 2 },
            { id: "cmp_a", rev: 5 },
          ]);
        }
        expect(held()).toMatchObject({
          name: brought > 0 ? "Elara Finch" : "Elara",
          attributes: { atr_a: "none" },
          rev: brought > 0 ? 5 : 3,
        });
        await expect(
          doc.send(
            [
              {
                type: "component.set_attribute",
                payload: { id: "cmp_a", attribute_id: "atr_a", value: "great" },
                expected_rev: { cmp_a: form.rev },
              },
            ],
            { shown: [{ id: "cmp_a", attributes: form.attributes }] },
          ),
        ).resolves.toMatchObject({ status: "applied" });
        expect(
          server.batches.slice(1).map((batch) => batch[0].expected_rev),
        ).toEqual([{ cmp_a: 3 }, { cmp_a: 5 }]);
      },
    );

    // A guard, as it was so before such a batch was moved back.
    it("is sent as it was made where that session changed something else of it, and the batch before then fails", async () => {
      const { server } = await overtaken(
        { ...elara, name: "Elara Finch", rev: 4 },
        (answer) =>
          answer.reject(refused(422, { code: "plan_limit_exceeded" })),
        () => applied(10, [{ id: "cmp_a", rev: 5 }]),
      );
      expect(server.batches[1][0].expected_rev).toEqual({ cmp_a: 4 });
    });
  });

  // A guard, as it was so before what a form showed was compared with what
  // the document has since.
  it("is sent again where it was made in a form from before a batch of the page's own that has no answer yet, whose value it changes, and another session changed something else", async () => {
    const answer = Promise.withResolvers<unknown>();
    const now = { ...board("bd_a", "Pier", 5), description: "Theirs" };
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () =>
        [
          () => answer.promise,
          () => {
            throw conflict(now, 4);
          },
          () => applied(4, [{ id: "bd_a", rev: 6 }]),
        ][server.batches.length - 1](),
    });
    const { doc, realtime } = await open();
    realtime.hold(testProject.id);
    const first = doc.send([rename("bd_a", "Pier", 3)]);
    const second = doc.send([rename("bd_a", "Quay", 3)], {
      shown: [{ id: "bd_a", name: "Harbour" }],
    });
    answer.resolve(applied(2, [{ id: "bd_a", rev: 4 }]));
    await first;
    await expect(second).resolves.toMatchObject({ status: "applied" });
    expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
      { bd_a: 3 },
      { bd_a: 4 },
      { bd_a: 5 },
    ]);
  });

  // A guard, as it was so before a batch was moved back.
  it("is sent as it was made, on top of what another session changed, where the channel brought the operation of the page's batch before, and that session's after it, before that batch's answer came", async () => {
    const answer = Promise.withResolvers<unknown>();
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        answer.promise,
        applied(4, [{ id: "bd_a", rev: 6 }]),
      ),
    });
    const { doc, realtime, deliver } = await open();
    realtime.hold(testProject.id);
    const dusk = doc.send([rename("bd_a", "Harbour at dusk", 3)]);
    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    deliver(2, server.batches[0], [{ id: "bd_a", rev: 4 }]);
    deliver(3, [rename("bd_a", "Old harbour", 4)], [{ id: "bd_a", rev: 5 }]);
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Old harbour", rev: 5 });
    const gone = doc.send([deletion("bd_a", 5)]);
    answer.resolve(applied(2, [{ id: "bd_a", rev: 4 }]));
    await Promise.all([dusk, gone]);
    expect(server.batches[1][0].expected_rev).toEqual({ bd_a: 5 });
  });

  describe("made on top of a batch of the page's own that then fails otherwise than for what changed, once the project read anew has what another session changed", () => {
    // The page renames the board, and reads the project anew before the
    // rename fails, which without a queue of the device's is its end.
    const dusk = "Harbour at dusk";
    async function failing(
      theirs: Partial<Board>,
      failure: unknown,
      ...answers: ((now: Board) => unknown)[]
    ) {
      const now = { ...board("bd_a", "Harbour", 5), ...theirs };
      let boards = [board("bd_a", "Harbour")];
      let fail = () => {};
      const rest = inTurn(...answers.map((a) => a(now)));
      const server = serve({
        getProject: () => testProject,
        listFolders: () => page([]),
        listBoards: () => page(boards),
        applyCommands: () =>
          server.batches.length === 1
            ? new Promise((_, reject) => {
                fail = () => reject(failure);
              })
            : rest(),
      });
      const opened = await open();
      opened.realtime.hold(testProject.id);
      const first = opened.doc
        .send([rename("bd_a", dusk, 3)])
        .catch((e: unknown) => e);
      await vi.waitFor(() => expect(server.batches).toHaveLength(1));
      boards = [now];
      opened.deliver(9, [], []);
      await vi.waitFor(() =>
        expect(shown(opened.doc, "bd_a")).toMatchObject({ name: dusk, rev: 5 }),
      );
      const failed = async () => {
        fail();
        expect(await first).toBe(failure);
      };
      return { ...opened, server, failed };
    }
    const lost = () => new NetworkError(new TypeError("Failed to fetch"));
    const invalid = () => refused(422, { code: "validation_failed" });

    it.each([
      ["no answer came to", lost, {}],
      // It applied, though its answer was lost, and the other session
      // changed the board after it.
      ["no answer came to, though it applied", lost, { description: "Set" }],
      ["the server refused for its form", invalid, {}],
    ])(
      "is refused for what that session changed of what it changes, rather than written over it, where %s that batch",
      async (_, failure, more) => {
        const { doc, server, failed } = await failing(
          { name: "Old harbour", ...more },
          failure(),
          (now) => conflict(now, 3),
        );
        const second = doc
          .send([rename("bd_a", "Harbour at dawn", 5)])
          .catch((e: unknown) => e);
        await failed();
        const error = await second;
        expect(server.batches[1][0].expected_rev).toEqual({ bd_a: 3 });
        expect(error).toBeInstanceOf(ConflictError);
        expect((error as ConflictError).overlaps[0].fields).toEqual([
          { field: "name", mine: "Harbour at dawn", theirs: "Old harbour" },
        ]);
        expect(shown(doc, "bd_a")).toMatchObject({
          name: "Old harbour",
          rev: 5,
        });
      },
    );

    it.each([
      // The batch did not apply, and its own name is none that the other
      // session gave.
      ["did not apply", {}],
      ["applied", { name: dusk }],
    ])(
      "is sent as it was made where that session changed nothing that it changes, whose batch before it %s",
      async (_, name) => {
        const { doc, server, failed } = await failing(
          { color: "blue", ...name },
          lost(),
          () => applied(10, [{ id: "bd_a", rev: 6 }]),
        );
        const second = doc.send([rename("bd_a", "Harbour at dawn", 5)]);
        await failed();
        await second;
        expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
          { bd_a: 3 },
          { bd_a: 5 },
        ]);
        expect(shown(doc, "bd_a")).toMatchObject({
          name: "Harbour at dawn",
          color: "blue",
          rev: 6,
        });
      },
    );

    it("is sent as it was made where that batch was made of a form that held the board from before that session changed what neither changes", async () => {
      let boards = [board("bd_a", "Harbour")];
      let fail = () => {};
      const server = serve({
        getProject: () => testProject,
        listFolders: () => page([]),
        listBoards: () => page(boards),
        applyCommands: () =>
          server.batches.length === 1
            ? new Promise((_, reject) => {
                fail = () => reject(lost());
              })
            : applied(10, [{ id: "bd_a", rev: 5 }]),
      });
      const { doc, realtime, deliver } = await open();
      realtime.hold(testProject.id);
      boards = [{ ...board("bd_a", "Harbour", 4), color: "blue" }];
      deliver(9, [], []);
      await vi.waitFor(() =>
        expect(shown(doc, "bd_a")).toMatchObject({ color: "blue", rev: 4 }),
      );
      const first = doc
        .send([rename("bd_a", dusk, 3)])
        .catch((e: unknown) => e);
      await vi.waitFor(() => expect(server.batches).toHaveLength(1));
      const second = doc.send([rename("bd_a", "Harbour at dawn", 4)]);
      fail();
      expect(await first).toBeInstanceOf(NetworkError);
      await second;
      expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
        { bd_a: 3 },
        { bd_a: 4 },
      ]);
    });

    it("is sent as it was made where both give a component one value, and that session another", async () => {
      const component = {
        id: "cmp_a",
        project_id: testProject.id,
        component_type_id: "ct_a",
        order: "V",
        key: "elara",
        name: "Elara",
        description: { type: "doc", content: [{ type: "paragraph" }] },
        attributes: { atr_a: 1, atr_b: 2 },
        rev: 3,
        created_at: "2026-11-01T10:00:00Z",
        updated_at: "2026-11-01T10:00:00Z",
      };
      let fail = () => {};
      const server = serve({
        ...tree([]),
        listComponentTypes: () => page([]),
        listComponents: () => page([component]),
        getComponent: () => component,
        applyCommands: () =>
          server.batches.length === 1
            ? new Promise((_, reject) => {
                fail = () => reject(lost());
              })
            : applied(testProject.seq + 2, [{ id: "cmp_a", rev: 5 }]),
      });
      const { doc, deliver } = await open();
      await doc.readComponent("cmp_a");
      const give = (
        attribute_id: string,
        value: number,
        rev: number,
      ): Command => ({
        type: "component.set_attribute",
        payload: { id: "cmp_a", attribute_id, value },
        expected_rev: { cmp_a: rev },
      });
      const first = doc.send([give("atr_a", 10, 3)]).catch((e: unknown) => e);
      await vi.waitFor(() => expect(server.batches).toHaveLength(1));
      deliver(
        testProject.seq + 1,
        [give("atr_b", 20, 3)],
        [{ id: "cmp_a", rev: 4 }],
      );
      await vi.waitFor(() =>
        expect(doc.store.getState().view.components.get("cmp_a")).toMatchObject(
          { attributes: { atr_a: 10, atr_b: 20 }, rev: 4 },
        ),
      );
      const second = doc.send([give("atr_a", 11, 4)]);
      fail();
      expect(await first).toBeInstanceOf(NetworkError);
      await second;
      expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
        { cmp_a: 3 },
        { cmp_a: 4 },
      ]);
    });
  });

  describe("once the refusal brought the board past a batch of the page's own whose operation has yet to come", () => {
    // The page renames the board, at the seq after one that the channel has
    // yet to bring, and another session then changes the board to theirs.
    const dusk = "Harbour at dusk";
    async function renamed(theirs: Partial<Board>, ...answers: unknown[]) {
      const now = { ...board("bd_a", dusk, 5), ...theirs };
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        applyCommands: inTurn(
          applied(3, [{ id: "bd_a", rev: 4 }]),
          conflict(now, 4),
          ...answers.map((a) => (typeof a === "function" ? a(now) : a)),
        ),
      });
      const opened = await open();
      opened.realtime.hold(testProject.id);
      await opened.doc.send([rename("bd_a", dusk, 3)]);
      expect(shown(opened.doc, "bd_a")).toMatchObject({ name: dusk, rev: 4 });
      return { ...opened, server };
    }

    it("is refused for a field that changed elsewhere, as of a form that holds what it showed before, rather than written over it", async () => {
      const { doc, server } = await renamed(
        { description: "Theirs" },
        (now: Board) => conflict(now, 4),
      );
      const first = await doc
        .send([redescribe("bd_a", "Mine", 4)])
        .catch((e: unknown) => e);
      expect(first).toBeInstanceOf(ConflictError);
      // Another form of the board, which shows no description still.
      const second = await doc
        .send([redescribe("bd_a", "Mine too", 4)])
        .catch((e: unknown) => e);
      expect(second).toBeInstanceOf(ConflictError);
      expect((second as ConflictError).overlaps[0].fields).toEqual([
        { field: "description", mine: "Mine too", theirs: "Theirs" },
      ]);
      expect(server.batches).toHaveLength(3);
      expect(shown(doc, "bd_a")).toMatchObject({
        name: dusk,
        description: "Theirs",
        rev: 5,
      });
    });

    // A guard, as it was so before the document passed over such a batch.
    it("is sent again where nothing that it changes changed elsewhere, as of a form that holds what it showed before", async () => {
      const { doc, server } = await renamed(
        { description: "Theirs" },
        (now: Board) => conflict(now, 4),
        applied(5, [{ id: "bd_a", rev: 6 }]),
      );
      await doc.send([redescribe("bd_a", "Mine", 4)]).catch(() => undefined);
      await doc.send([
        {
          type: "board.set_color",
          payload: { id: "bd_a", color: "blue" },
          expected_rev: { bd_a: 4 },
        },
      ]);
      expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
        { bd_a: 3 },
        { bd_a: 4 },
        { bd_a: 4 },
        { bd_a: 5 },
      ]);
      expect(shown(doc, "bd_a")).toMatchObject({
        name: dusk,
        description: "Theirs",
        color: "blue",
        rev: 6,
      });
    });

    it("leaves the page showing what changed elsewhere of what that batch changed, rather than the batch's, at the revision that the next change expects", async () => {
      const { doc, deliver, server } = await renamed(
        { name: "Old harbour" },
        applied(5, [{ id: "bd_a", rev: 6 }]),
      );
      // Refused for the other session's name, and sent again by itself.
      await doc.send([redescribe("bd_a", "Mine", 4)]);
      const now = { name: "Old harbour", description: "Mine", rev: 6 };
      expect(shown(doc, "bd_a")).toMatchObject(now);
      // The operations come, in their order, the page's own with the IDs of
      // their commands, and leave it so.
      deliver(2, [], []);
      expect(shown(doc, "bd_a")).toMatchObject(now);
      deliver(3, server.batches[0], [{ id: "bd_a", rev: 4 }]);
      expect(shown(doc, "bd_a")).toMatchObject(now);
      deliver(4, [rename("bd_a", "Old harbour", 4)], [{ id: "bd_a", rev: 5 }]);
      expect(shown(doc, "bd_a")).toMatchObject(now);
      deliver(5, server.batches[2], [{ id: "bd_a", rev: 6 }]);
      expect(shown(doc, "bd_a")).toMatchObject(now);
    });
  });

  it("leaves the page showing what changed elsewhere of what a batch that the server answers as applied already changed, once the refusal brought it, rather than that batch's", async () => {
    // No answer came to the page's rename, which applied, and which the
    // page sends again once another session has renamed the board too.
    const theirs = board("bd_a", "Old harbour", 5);
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        new NetworkError(new TypeError("Failed to fetch")),
        {
          ...applied(3, [{ id: "bd_a", rev: 5 }]),
          status: "already_applied",
        },
        conflict(theirs),
        applied(5, [{ id: "bd_a", rev: 6 }]),
      ),
    });
    const { doc, realtime } = await open();
    realtime.hold(testProject.id);
    const again = [rename("bd_a", "Harbour at dusk", 3)];
    await expect(doc.send(again)).rejects.toThrow(NetworkError);
    await doc.send(again);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at dusk",
      rev: 3,
    });
    await doc.send([redescribe("bd_a", "Mine", 3)]);
    expect(server.batches).toHaveLength(4);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Old harbour",
      description: "Mine",
      rev: 6,
    });
  });

  // A guard, as it was so before the document passed over such a batch.
  it("is sent again where nothing that it changes changed elsewhere, as of a form that holds a board as the page's batch, whose operation has yet to come, created it", async () => {
    const theirs = { ...board("bd_b", "Lighthouse", 2), description: "Theirs" };
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(3, [{ id: "bd_b", rev: 1 }]),
        conflict(theirs, 1),
        conflict(theirs, 1),
        applied(5, [{ id: "bd_b", rev: 3 }]),
      ),
    });
    const { doc, realtime } = await open();
    realtime.hold(testProject.id);
    await doc.send([
      {
        type: "board.create",
        payload: { id: "bd_b", name: "Lighthouse", slug: "b", order: "X" },
      },
    ]);
    await doc.send([redescribe("bd_b", "Mine", 1)]).catch(() => undefined);
    await doc.send([rename("bd_b", "Old lighthouse", 1)]);
    expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
      undefined,
      { bd_b: 1 },
      { bd_b: 1 },
      { bd_b: 2 },
    ]);
  });

  // The latter is a guard, as it was so before the document passed over such a
  // batch.
  it.each([
    ["once the operations before that batch have come", 3],
    ["while one before that batch has yet to come", 4],
  ])(
    "is sent again where nothing that it changes changed elsewhere, as of a form that the page's batch before it moved on, where a read brought what another session changed after that batch before its answer came, %s",
    async (_, seq) => {
      const theirs = {
        ...board("bd_a", "Harbour at dusk", 5),
        description: "Theirs",
      };
      const answer = Promise.withResolvers<unknown>();
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        getBoard: () => theirs,
        applyCommands: inTurn(
          answer.promise,
          conflict(theirs, 4),
          applied(6, [{ id: "bd_a", rev: 6 }]),
        ),
      });
      const { doc, realtime, deliver } = await open();
      realtime.hold(testProject.id);
      const dusk = doc.send([rename("bd_a", "Harbour at dusk", 3)]);
      // The board is read for a change that its operation does not tell.
      deliver(2, [], [{ id: "bd_a", rev: 4 }]);
      await vi.waitFor(() => expect(shown(doc, "bd_a")?.rev).toBe(5));
      answer.resolve(applied(seq, [{ id: "bd_a", rev: 4 }]));
      await dusk;
      await doc.send([
        {
          type: "board.set_color",
          payload: { id: "bd_a", color: "blue" },
          expected_rev: { bd_a: 3 },
        },
      ]);
      expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
        { bd_a: 3 },
        { bd_a: 4 },
        { bd_a: 5 },
      ]);
    },
  );

  // A guard, as it was so before the document kept what such a batch left.
  it("is compared with what the server had at the revision that it expects, once the document has read that, rather than with what the page predicted of its own batch", async () => {
    // The server places the board after one in the trash, which the page
    // does not know of.
    let now = { ...board("bd_a", "Harbour", 4), order: "x" };
    const server = serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      getBoard: () => now,
      applyCommands: inTurn(
        applied(3, [{ id: "bd_a", rev: 4 }]),
        conflict({ ...now, description: "Theirs", rev: 5 }, 4),
        applied(5, [{ id: "bd_a", rev: 6 }]),
      ),
    });
    const { doc, realtime, deliver } = await open();
    realtime.hold(testProject.id);
    await doc.send([
      {
        type: "board.move",
        payload: { id: "bd_a" },
        expected_rev: { bd_a: 3 },
      },
    ]);
    expect(shown(doc, "bd_a")?.order).not.toBe("x");
    deliver(2, [], []);
    deliver(3, server.batches[0], [{ id: "bd_a", rev: 4 }]);
    await vi.waitFor(() => expect(shown(doc, "bd_a")?.order).toBe("x"));
    now = { ...now, description: "Theirs", rev: 5 };
    deliver(4, [redescribe("bd_a", "Theirs", 4)], [{ id: "bd_a", rev: 5 }]);
    // A form that holds the board as of before the other session's change.
    await doc.send([
      {
        type: "board.move",
        payload: { id: "bd_a", order: "B" },
        expected_rev: { bd_a: 4 },
      },
    ]);
    expect(server.batches).toHaveLength(3);
  });

  it("is refused for a field that changed elsewhere, rather than written over it, where the batch before it, made of what a form held from before, was sent again past that change", async () => {
    const theirs = { ...board("bd_a", "Harbour", 5), description: "Theirs" };
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        conflict(theirs),
        applied(4, [{ id: "bd_a", rev: 6 }]),
        conflict({ ...theirs, name: "Harbour at dusk", rev: 6 }, 4),
      ),
    });
    const { doc, realtime, deliver } = await open();
    realtime.hold(testProject.id);
    deliver(2, [redescribe("bd_a", "Before", 3)], [{ id: "bd_a", rev: 4 }]);
    // A form that holds the board as of before that renames it, and the
    // page, which shows it, changes the description, as another session
    // has once more.
    const dusk = doc.send([rename("bd_a", "Harbour at dusk", 3)]);
    const mine = doc.send([redescribe("bd_a", "Mine", 4)]);
    await dusk;
    const error = await mine.catch((e: unknown) => e);
    expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
      { bd_a: 3 },
      { bd_a: 5 },
      { bd_a: 4 },
    ]);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).overlaps[0].fields).toEqual([
      { field: "description", mine: "Mine", theirs: "Theirs" },
    ]);
  });

  describe("of a branch's outputs", () => {
    /** Returns an output of the branch nd_a, of condition. */
    function output(
      id: string,
      kind: BranchOutput["kind"],
      order: string,
      rev: number,
      condition = id,
    ): BranchOutput {
      return {
        id,
        node_id: "nd_a",
        kind,
        order,
        condition: { source: condition, is_valid: true },
        rev,
        created_at: "2026-11-01T10:00:00Z",
        updated_at: "2026-11-01T10:00:00Z",
      };
    }

    /** Returns the refusal of a change of the output of state, which expected it at expected. */
    function changed(state: BranchOutput, expected: number): ApiError {
      return refused(409, {
        code: "revision_conflict",
        details: {
          conflicts: [
            {
              command: 0,
              command_id: "00000000-0000-7000-8000-000000000001",
              type: "branch_output.update",
              id: state.id,
              expected_rev: expected,
              exists: true,
              current_rev: state.rev,
            },
          ],
          states: { [state.id]: state },
        },
      });
    }

    /** Opens the board of the branch nd_a, of outputs, as the server answers the page's batches with answers. */
    async function branch(outputs: BranchOutput[], ...answers: unknown[]) {
      const { kind: _, text: __, ...rest } = node("nd_a", "bd_a");
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        listBoardNodes: () => page([{ ...rest, type: "branch", outputs }]),
        listBoardConnections: () => page([]),
        listBoardAnnotations: () => page([]),
        applyCommands: inTurn(...answers),
      });
      const opened = await open();
      await opened.doc.load(boardPart("bd_a"));
      opened.realtime.hold(testProject.id);
      return { ...opened, server };
    }

    /** Returns a move of the output bo_b, which expects it at its first revision, before bo_a. */
    const up: Command = {
      type: "branch_output.reorder",
      payload: { id: "bo_b", order: "G" },
      expected_rev: { bo_b: 1 },
    };

    /** Returns a change of the condition of the output of id, which expects rev. */
    function recondition(id: string, rev: number): Command {
      return {
        type: "branch_output.update",
        payload: { id, condition: "mine" },
        expected_rev: { [id]: rev },
      };
    }

    it("is refused for a field that changed elsewhere, rather than written over it, where the batch before it changed the output too, without expecting it", async () => {
      // Another session changes the condition of bo_a, after which the
      // page's move of bo_b before it makes it an elseif.
      const { doc, server } = await branch(
        [output("bo_a", "if", "P", 1), output("bo_b", "elseif", "T", 1)],
        applied(3, [
          { id: "bo_b", rev: 2 },
          { id: "bo_a", rev: 3 },
        ]),
        changed(output("bo_a", "elseif", "P", 3, "theirs"), 1),
      );
      const moved = doc.send([up]);
      const mine = doc.send([recondition("bo_a", 1)]);
      await moved;
      const error = await mine.catch((e: unknown) => e);
      expect(server.batches[1][0].expected_rev).toEqual({ bo_a: 1 });
      expect(error).toBeInstanceOf(ConflictError);
      expect(
        (error as ConflictError).overlaps[0].fields.map((f) => f.field),
      ).toEqual(["condition"]);
    });

    /**
     * Has the page move bo_b before bo_a, after another session changed
     * bo_a, or, if times says so, after it moved bo_b away and back, whose
     * operation has yet to come, and then change the condition of bo_a, as
     * the page shows it, on a server that has it as now, and that refuses
     * any other revision than that.
     */
    async function afterAnswer(now: BranchOutput, moves: Command[] = [up]) {
      let current = now;
      const { kind: _, text: __, ...rest } = node("nd_a", "bd_a");
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        listBoardNodes: () =>
          page([
            {
              ...rest,
              type: "branch",
              outputs: [
                output("bo_a", "if", "P", 1),
                output("bo_b", "elseif", "T", 1),
              ],
            },
          ]),
        listBoardConnections: () => page([]),
        listBoardAnnotations: () => page([]),
        applyCommands: ({ body }) => {
          const [first] = body?.commands ?? [];
          if (first.type === "branch_output.reorder") {
            return applied(3, [
              { id: "bo_b", rev: 1 + moves.length },
              { id: "bo_a", rev: current.rev },
            ]);
          }
          const { bo_a: expected } = first.expected_rev as { bo_a: number };
          if (expected !== current.rev) {
            throw changed(current, expected);
          }
          current = { ...current, rev: current.rev + 1 };
          return applied(4, [{ id: "bo_a", rev: current.rev }]);
        },
      });
      const { doc, realtime } = await open();
      await doc.load(boardPart("bd_a"));
      realtime.hold(testProject.id);
      await doc.send(moves);
      const of = doc.store.getState().view.nodes.get("nd_a")?.outputs;
      const shown = of?.find((o) => o.id === "bo_a") as BranchOutput;
      const answered = await doc
        .send([recondition("bo_a", shown.rev)])
        .catch((e: unknown) => e);
      return { shown, answered, server };
    }

    it("is refused for a field that changed elsewhere, rather than written over it, where the batch before it, whose answer came before the operation of that change, changed the output too, without expecting it", async () => {
      const { shown, answered } = await afterAnswer(
        output("bo_a", "elseif", "P", 3, "theirs"),
      );
      expect(shown).toMatchObject({
        kind: "elseif",
        condition: { source: "bo_a" },
        rev: 1,
      });
      expect(answered).toBeInstanceOf(ConflictError);
      expect(
        (answered as ConflictError).overlaps[0].fields.map((f) => f.field),
      ).toEqual(["condition"]);
    });

    it("is sent as the page shows the output, with no refusal, where nothing but the batch before it, whose answer came before the operations before it, changed the output, without expecting it", async () => {
      const { shown, answered, server } = await afterAnswer(
        output("bo_a", "elseif", "P", 2),
      );
      expect(shown).toMatchObject({ kind: "elseif", rev: 2 });
      expect(answered).toMatchObject({ status: "applied" });
      expect(server.batches).toHaveLength(2);
    });

    it("is sent again by itself where the batch before it, whose answer came before the operations before it, changed the output more than once, without expecting it", async () => {
      // Before bo_a, after it, and before it again, each of which gives bo_a
      // another kind.
      const down = { ...up, payload: { id: "bo_b", order: "X" } } as Command;
      const { shown, answered, server } = await afterAnswer(
        output("bo_a", "elseif", "P", 4),
        [up, down, up],
      );
      expect(shown).toMatchObject({ kind: "elseif", rev: 1 });
      expect(answered).toMatchObject({ status: "applied" });
      expect(server.batches.slice(1).map((b) => b[0].expected_rev)).toEqual([
        { bo_a: 1 },
        { bo_a: 4 },
      ]);
    });

    it("is sent again where nothing that it changes changed elsewhere, as of a form that holds an output as the page's batch, whose operation has yet to come, left it without expecting it", async () => {
      // The page's move of bo_b before bo_a makes bo_a an elseif, which
      // another session then moves after bo_b anew.
      const now = output("bo_a", "elseif", "U", 3);
      const { doc, server } = await branch(
        [output("bo_a", "if", "P", 1), output("bo_b", "elseif", "T", 1)],
        applied(3, [
          { id: "bo_b", rev: 2 },
          { id: "bo_a", rev: 2 },
        ]),
        changed(now, 2),
        changed(now, 2),
        applied(5, [{ id: "bo_a", rev: 4 }]),
      );
      await doc.send([up]);
      await doc
        .send([
          {
            type: "branch_output.reorder",
            payload: { id: "bo_a", order: "X" },
            expected_rev: { bo_a: 2 },
          },
        ])
        .catch(() => undefined);
      await doc.send([recondition("bo_a", 2)]);
      expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
        { bo_b: 1 },
        { bo_a: 2 },
        { bo_a: 2 },
        { bo_a: 3 },
      ]);
    });

    it("lists an output once that a batch of the page's, whose operation has yet to come, created, where a refusal of another batch brings the branch with it", async () => {
      const created = output("bo_b", "elseif", "T", 1);
      const { kind: _, text: __, ...rest } = node("nd_a", "bd_a", 4);
      const now = {
        ...rest,
        type: "branch",
        title: "Theirs",
        outputs: [output("bo_a", "if", "P", 1), created],
      };
      const { doc, deliver, server } = await branch(
        [output("bo_a", "if", "P", 1)],
        applied(3, [{ id: "bo_b", rev: 1 }]),
        refused(409, {
          code: "revision_conflict",
          details: {
            conflicts: [
              {
                command: 0,
                command_id: "00000000-0000-7000-8000-000000000001",
                type: "node.update",
                id: "nd_a",
                expected_rev: 3,
                exists: true,
                current_rev: 4,
              },
            ],
            states: { nd_a: now },
          },
        }),
      );
      const ids = () =>
        doc.store
          .getState()
          .view.nodes.get("nd_a")
          ?.outputs?.map((o) => o.id);
      await doc.send([
        {
          type: "branch_output.create",
          payload: {
            id: "bo_b",
            node_id: "nd_a",
            order: "T",
            condition: "bo_b",
          },
        },
      ]);
      const error = await doc
        .send([
          {
            type: "node.update",
            payload: { id: "nd_a", title: "Mine" },
            expected_rev: { nd_a: 3 },
          },
        ])
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictError);
      expect(ids()).toEqual(["bo_a", "bo_b"]);
      deliver(2, [], []);
      deliver(3, server.batches[0], [{ id: "bo_b", rev: 1 }]);
      expect(ids()).toEqual(["bo_a", "bo_b"]);
    });

    it("leaves the outputs in their order, where another session has moved one back that a batch of the page's, whose operation has yet to come, moved", async () => {
      const { doc, deliver, server } = await branch(
        [output("bo_a", "if", "P", 1), output("bo_b", "elseif", "T", 1)],
        applied(3, [
          { id: "bo_b", rev: 2 },
          { id: "bo_a", rev: 2 },
        ]),
        changed(output("bo_b", "elseif", "T", 4, "theirs"), 2),
      );
      const order = () =>
        doc.store
          .getState()
          .view.nodes.get("nd_a")
          ?.outputs?.map((o) => o.id);
      await doc.send([up]);
      expect(order()).toEqual(["bo_b", "bo_a"]);
      await doc.send([recondition("bo_b", 2)]).catch(() => undefined);
      expect(order()).toEqual(["bo_a", "bo_b"]);
      deliver(2, [], []);
      deliver(3, server.batches[0], [
        { id: "bo_b", rev: 2 },
        { id: "bo_a", rev: 2 },
      ]);
      expect(order()).toEqual(["bo_a", "bo_b"]);
    });
  });

  it("is refused for a field that changed elsewhere, rather than written over it, where it was made on top of a batch that was sent again before it", async () => {
    // Another session changed the board's description, after which the
    // page's rename, made before the page knew, is refused and sent again,
    // and the page's change of the description, made on top of the rename
    // while it was under way, does not expect what the other session wrote.
    const theirs = { ...board("bd_a", "Harbour", 4), description: "Theirs" };
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        conflict(theirs),
        applied(3, [{ id: "bd_a", rev: 5 }]),
        conflict({ ...theirs, name: "Harbour at dusk", rev: 5 }),
      ),
    });
    const { doc, realtime } = await open();
    realtime.hold(testProject.id);
    const dusk = doc.send([rename("bd_a", "Harbour at dusk", 3)]);
    const mine = doc.send([redescribe("bd_a", "Mine", 3)]);
    await dusk;
    const error = await mine.catch((e: unknown) => e);
    expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
      { bd_a: 3 },
      { bd_a: 4 },
      { bd_a: 3 },
    ]);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).overlaps[0].fields).toEqual([
      { field: "description", mine: "Mine", theirs: "Theirs" },
    ]);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at dusk",
      description: "Theirs",
      rev: 5,
    });
  });

  it("is sent again where a field that it changes has the value elsewhere that the page showed, whatever the order of its object's fields", async () => {
    const theirs = {
      ...node("nd_a", "bd_a", 4),
      title: "Theirs",
      position: { y: 0, x: 0 },
    };
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      listBoardNodes: () => page([node("nd_a", "bd_a")]),
      listBoardConnections: () => page([]),
      listBoardAnnotations: () => page([]),
      applyCommands: inTurn(
        refused(409, {
          code: "revision_conflict",
          details: {
            conflicts: [
              {
                command: 0,
                command_id: "00000000-0000-7000-8000-000000000001",
                type: "node.move",
                id: "nd_a",
                expected_rev: 3,
                exists: true,
                current_rev: 4,
              },
            ],
            states: { nd_a: theirs },
          },
        }),
        applied(2, [{ id: "nd_a", rev: 5 }]),
      ),
    });
    const { doc } = await open();
    await doc.load(boardPart("bd_a"));
    await doc.send([
      {
        type: "node.move",
        payload: { nodes: [{ id: "nd_a", position: { x: 10, y: 0 } }] },
        expected_rev: { nd_a: 3 },
      },
    ]);
    expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
      { nd_a: 3 },
      { nd_a: 4 },
    ]);
  });

  // An expression is compared by its source alone, of which the server
  // compiles the rest: one compiled anew elsewhere, as once a variable that
  // it names is created, did not change elsewhere, and one that another
  // session wrote as the batch writes it, though the page holds the batch's
  // as not compiled yet, is no change over it.
  it.each([
    ["compiled anew elsewhere", "gold += 1"],
    ["written elsewhere as the batch writes it", "gold += 2"],
  ])(
    "is sent again where a script that it changes was only %s",
    async (_, theirs) => {
      const compiled = {
        source: theirs,
        is_valid: true,
        ast: { kind: "script", statements: [] },
        ast_version: 1,
      };
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        listBoardNodes: () =>
          page([
            {
              ...node("nd_a", "bd_a"),
              on_enter: {
                source: "gold += 1",
                is_valid: false,
                error: { code: "unknown_identifier", start: 0, end: 4 },
              },
            },
          ]),
        listBoardConnections: () => page([]),
        listBoardAnnotations: () => page([]),
        applyCommands: inTurn(
          refused(409, {
            code: "revision_conflict",
            details: {
              conflicts: [
                {
                  command: 0,
                  command_id: "00000000-0000-7000-8000-000000000001",
                  type: "node.update",
                  id: "nd_a",
                  expected_rev: 3,
                  exists: true,
                  current_rev: 4,
                },
              ],
              states: {
                nd_a: { ...node("nd_a", "bd_a", 4), on_enter: compiled },
              },
            },
          }),
          applied(2, [{ id: "nd_a", rev: 5 }]),
        ),
      });
      const { doc } = await open();
      await doc.load(boardPart("bd_a"));
      await doc.send([
        {
          type: "node.update",
          payload: { id: "nd_a", on_enter: "gold += 2" },
          expected_rev: { nd_a: 3 },
        },
      ]);
      expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
        { nd_a: 3 },
        { nd_a: 4 },
      ]);
    },
  );

  describe("made in a form that showed a batch of the page's own, which the server then did not apply", () => {
    const [dusk, dawn] = ["Harbour at dusk", "Harbour at dawn"];
    const theirs = board("bd_a", "Old harbour", 4);

    /**
     * Renames the board, of which another session's rename comes before the
     * server's answer, where brought says, and opens a form of it, which shows
     * the page's own name; then settles the rename with failure, and returns
     * how to save what the form changes, and the batches that it sent since.
     */
    async function formOver(
      failure: unknown,
      brought: boolean,
      ...answers: unknown[]
    ) {
      const answer = Promise.withResolvers<unknown>();
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        applyCommands: inTurn(answer.promise, ...answers),
      });
      const { doc, realtime, deliver } = await open();
      realtime.hold(testProject.id);
      const first = doc
        .send([rename("bd_a", dusk, 3)])
        .catch((e: unknown) => e);
      if (brought) {
        deliver(2, [rename("bd_a", theirs.name, 3)], [{ id: "bd_a", rev: 4 }]);
      }
      const form = shown(doc, "bd_a") as Board;
      expect(form).toMatchObject({ name: dusk, rev: brought ? 4 : 3 });
      answer.reject(failure);
      expect(await first).toBeInstanceOf(Error);
      const save =
        (command: (id: string, to: string, rev: number) => Command) =>
        (to: string) =>
          doc
            .send([command("bd_a", to, form.rev)], {
              shown: [
                {
                  id: "bd_a",
                  name: form.name,
                  description: form.description,
                },
              ],
            })
            .catch((e: unknown) => e);
      return { doc, save, sent: () => server.batches.slice(1), deliver };
    }

    /** Returns the fields that error, a ConflictError, names. */
    function fieldsOf(error: unknown) {
      expect(error).toBeInstanceOf(ConflictError);
      return (error as ConflictError).overlaps[0].fields;
    }

    it.each([
      ["sends again", "nobody else", ""],
      ["refuses for that alone", "another session", "Where it ends"],
    ])(
      "%s what an editor changes over what a refusal told it of, expecting the revision from before that for another field, which %s changed",
      async (_, _who, description) => {
        const now: Board = { ...theirs, description };
        const server = serve({
          ...tree([board("bd_a", "Harbour")]),
          applyCommands: inTurn(
            refused(422, { code: "validation_failed" }),
            conflict(now),
            conflict(now),
            applied(3, [{ id: "bd_a", rev: 5 }]),
          ),
        });
        const { doc } = await open();
        const send = (commands: Command[], options = {}) =>
          doc.send(commands, options).catch((e: unknown) => e);
        // The editor opens with the page's own description, which is refused.
        const own = send([redescribe("bd_a", "Lit", 3)]);
        const form = shown(doc, "bd_a") as Board;
        expect(form.description).toBe("Lit");
        await own;
        const { id } = form;
        expect(
          fieldsOf(
            await send([rename(id, dawn, 3)], {
              shown: [{ id, name: form.name, description: form.description }],
            }),
          ),
        ).toEqual([{ field: "name", mine: dawn, theirs: theirs.name }]);
        const saved = await send(
          [rename(id, dawn, 3), redescribe(id, "Relit", 3)],
          {
            shown: [
              {
                id,
                rev: 4,
                name: theirs.name,
                description: form.description,
              },
            ],
          },
        );
        if (description === "") {
          expect(saved).toMatchObject({ status: "applied" });
          expect(server.batches.at(-1)?.map((c) => c.expected_rev)).toEqual([
            { bd_a: 4 },
            { bd_a: 4 },
          ]);
        } else {
          expect(fieldsOf(saved)).toEqual([
            { field: "description", mine: "Relit", theirs: description },
          ]);
        }
      },
    );

    it.each([
      ["and which applied", false],
      ["and which applied before another session changed another field", true],
    ])(
      "is sent over the user's own change, which they made over the other session's %s, though it shows one that the server then refused, as made in a form that showed neither",
      async (_, since) => {
        const [first, second] = [0, 1].map(() =>
          Promise.withResolvers<unknown>(),
        ) as [PromiseWithResolvers<unknown>, PromiseWithResolvers<unknown>];
        const rev = since ? 6 : 5;
        const own: Board = { ...theirs, name: dusk, rev };
        const server = serve({
          ...tree([board("bd_a", "Harbour")]),
          applyCommands: inTurn(
            first.promise,
            second.promise,
            applied(since ? 5 : 4, [{ id: "bd_a", rev: rev + 1 }]),
          ),
        });
        const { doc, deliver } = await open();
        const older = shown(doc, "bd_a") as Board;
        deliver(2, [rename("bd_a", theirs.name, 3)], [{ id: "bd_a", rev: 4 }]);
        const over = doc.send([rename("bd_a", dusk, 4)]);
        // Of a form that has shown the board since before both.
        const refused = doc
          .send([rename("bd_a", "Harbour, relit", older.rev)], {
            shown: [{ id: "bd_a", name: older.name }],
          })
          .catch((e: unknown) => e);
        first.resolve(applied(3, [{ id: "bd_a", rev: 5 }]));
        await over;
        if (since) {
          deliver(
            4,
            [
              {
                type: "board.set_color",
                payload: { id: "bd_a", color: "red" },
              },
            ],
            [{ id: "bd_a", rev }],
          );
        }
        const form = shown(doc, "bd_a") as Board;
        expect(form).toMatchObject({ name: "Harbour, relit", rev });
        second.reject(conflict(own));
        expect(await refused).toBeInstanceOf(ConflictError);
        await expect(
          doc.send([rename("bd_a", dawn, form.rev)], {
            shown: [{ id: "bd_a", name: form.name }],
          }),
        ).resolves.toMatchObject({ status: "applied" });
        expect(server.batches.at(-1)?.[0]?.expected_rev).toEqual({ bd_a: rev });
      },
    );

    it("is refused so though a form that showed neither had changed another field before the page's own batch, on a later revision, whose operation has yet to come", async () => {
      const settles = [0, 1, 2].map(() => Promise.withResolvers<unknown>());
      const [first, between, last] = settles as [
        PromiseWithResolvers<unknown>,
        PromiseWithResolvers<unknown>,
        PromiseWithResolvers<unknown>,
      ];
      const lost = () => new NetworkError(new TypeError("Failed to fetch"));
      const painted: Board = { ...theirs, color: "red", rev: 5 };
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        applyCommands: inTurn(
          first.promise,
          between.promise,
          // The operation before it has yet to come.
          applied(5, [{ id: "bd_a", rev: 6 }]),
          last.promise,
          conflict({ ...painted, rev: 6 }),
        ),
      });
      const { doc, deliver } = await open();
      const caught = (sent: Promise<unknown>) => sent.catch((e: unknown) => e);
      const renamed = caught(doc.send([rename("bd_a", dusk, 3)]));
      deliver(2, [rename("bd_a", theirs.name, 3)], [{ id: "bd_a", rev: 4 }]);
      const held = shown(doc, "bd_a") as Board;
      expect(held).toMatchObject({ name: dusk, rev: 4 });
      deliver(
        3,
        [
          {
            type: "board.set_color",
            payload: { id: "bd_a", color: "red" },
          },
        ],
        [{ id: "bd_a", rev: 5 }],
      );
      const described = caught(
        doc.send([redescribe("bd_a", "Lit", held.rev)], {
          shown: [
            { id: "bd_a", name: held.name, description: held.description },
          ],
        }),
      );
      const again = caught(doc.send([rename("bd_a", "Harbour, relit", 5)]));
      const form = shown(doc, "bd_a") as Board;
      expect(form).toMatchObject({ name: "Harbour, relit", rev: 5 });
      first.reject(lost());
      expect(await renamed).toBeInstanceOf(NetworkError);
      between.reject(conflict(painted, 4));
      expect(await described).toMatchObject({ status: "applied" });
      last.reject(lost());
      expect(await again).toBeInstanceOf(NetworkError);
      const saved = caught(
        doc.send([rename("bd_a", dawn, form.rev)], {
          shown: [{ id: "bd_a", name: form.name }],
        }),
      );
      expect(fieldsOf(await saved)).toEqual([
        { field: "name", mine: dawn, theirs: theirs.name },
      ]);
      expect(server.batches.at(-1)?.[0]?.expected_rev).toEqual({ bd_a: 3 });
    });

    it.each([
      ["refused it for that", () => conflict(theirs)],
      [
        "never answered it",
        () => new NetworkError(new TypeError("Failed to fetch")),
      ],
    ])(
      "is refused for what another session had changed, which the form did not show, rather than taken as made over it, where the server %s",
      async (_, failure) => {
        const { doc, save, sent } = await formOver(
          failure(),
          true,
          conflict(theirs),
        );
        expect(shown(doc, "bd_a")?.name).toBe(theirs.name);
        expect(fieldsOf(await save(rename)(dawn))).toEqual([
          { field: "name", mine: dawn, theirs: theirs.name },
        ]);
        expect(sent().map(([c]) => c?.expected_rev)).toEqual([{ bd_a: 3 }]);
      },
    );

    it("is refused for what another session changed of a field that the user put back to what it was before the page's own batch, rather than written over it", async () => {
      const { save, sent } = await formOver(
        conflict(theirs),
        false,
        conflict(theirs),
      );
      expect(fieldsOf(await save(rename)("Harbour"))).toEqual([
        { field: "name", mine: "Harbour", theirs: theirs.name },
      ]);
      expect(sent()).toHaveLength(1);
    });

    it("is refused so though another session has changed another field of it since", async () => {
      const later = { ...theirs, description: "Where it ends", rev: 5 };
      const { save, sent, deliver } = await formOver(
        conflict(theirs),
        true,
        conflict(later),
      );
      deliver(
        3,
        [redescribe("bd_a", later.description, 4)],
        [{ id: "bd_a", rev: 5 }],
      );
      expect(fieldsOf(await save(rename)(dawn))).toEqual([
        { field: "name", mine: dawn, theirs: theirs.name },
      ]);
      expect(sent()).toHaveLength(1);
    });

    it.each([
      ["refused the page's own batch", () => conflict(theirs, 3), theirs.name],
      [
        "never answered it, by which time that session had put the field back to what it was",
        () => new NetworkError(new TypeError("Failed to fetch")),
        "Harbour",
      ],
    ])(
      "is refused so though the other session has changed the field twice since the form opened, the second time to what the form hid, where the server %s between the two",
      async (_, failure, between) => {
        const answer = Promise.withResolvers<unknown>();
        const last = { ...theirs, rev: 6 };
        const server = serve({
          ...tree([board("bd_a", "Harbour")]),
          applyCommands: inTurn(answer.promise, conflict(last)),
        });
        const { doc, deliver } = await open();
        const first = doc
          .send([rename("bd_a", dusk, 3)])
          .catch((e: unknown) => e);
        const bring = (seq: number, name: string) =>
          deliver(
            seq,
            [rename("bd_a", name, seq + 1)],
            [{ id: "bd_a", rev: seq + 2 }],
          );
        bring(2, theirs.name);
        const form = shown(doc, "bd_a") as Board;
        expect(form).toMatchObject({ name: dusk, rev: 4 });
        bring(3, between === "Harbour" ? between : "New harbour");
        answer.reject(failure());
        expect(await first).toBeInstanceOf(Error);
        bring(4, last.name);
        const saved = await doc
          .send([rename("bd_a", dawn, form.rev)], {
            shown: [{ id: "bd_a", name: form.name }],
          })
          .catch((e: unknown) => e);
        expect(fieldsOf(saved)).toEqual([
          { field: "name", mine: dawn, theirs: last.name },
        ]);
        expect(server.batches).toHaveLength(2);
      },
    );

    it("is sent where nobody else changed the field, though they changed another while the form showed the page's own batch", async () => {
      const its = { ...board("bd_a", "Harbour", 4), description: "Theirs" };
      const answer = Promise.withResolvers<unknown>();
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        applyCommands: inTurn(
          answer.promise,
          conflict({ ...its, color: "blue", rev: 5 }, 4),
          applied(4, [{ id: "bd_a", rev: 6 }]),
        ),
      });
      const { doc, deliver } = await open();
      const first = doc
        .send([rename("bd_a", dusk, 3)])
        .catch((e: unknown) => e);
      deliver(
        2,
        [redescribe("bd_a", its.description, 3)],
        [{ id: "bd_a", rev: 4 }],
      );
      const form = shown(doc, "bd_a") as Board;
      expect(form).toMatchObject({ name: dusk, rev: 4 });
      answer.reject(refused(422, { code: "validation_failed" }));
      expect(await first).toBeInstanceOf(Error);
      expect(
        await doc.send([rename("bd_a", dawn, form.rev)], {
          shown: [{ id: "bd_a", name: form.name }],
        }),
      ).toMatchObject({ status: "applied" });
      expect(server.batches.map(([c]) => c?.expected_rev)).toEqual([
        { bd_a: 3 },
        { bd_a: 4 },
        { bd_a: 5 },
      ]);
    });

    it.each([
      ["refused", () => refused(422, { code: "validation_failed" })],
      [
        "never answered",
        () => new NetworkError(new TypeError("Failed to fetch")),
      ],
    ])(
      "is sent where the field is as an earlier batch of the page's own left it, though another session changed another field before that applied, and the server %s the batch that the form showed",
      async (_, failure) => {
        const its = { ...board("bd_a", "Harbour", 4), description: "Theirs" };
        const second = Promise.withResolvers<unknown>();
        const server = serve({
          ...tree([board("bd_a", "Harbour")]),
          applyCommands: inTurn(
            conflict(its),
            applied(3, [{ id: "bd_a", rev: 5 }]),
            second.promise,
            applied(4, [{ id: "bd_a", rev: 6 }]),
          ),
        });
        const { doc } = await open();
        const first = doc.send([rename("bd_a", dusk, 3)]);
        const last = doc
          .send([rename("bd_a", dawn, 3)])
          .catch((e: unknown) => e);
        expect(await first).toMatchObject({ status: "applied" });
        const form = shown(doc, "bd_a") as Board;
        expect(form).toMatchObject({ name: dawn, rev: 5 });
        await vi.waitFor(() => expect(server.batches).toHaveLength(3));
        second.reject(failure());
        expect(await last).toBeInstanceOf(Error);
        expect(
          await doc.send([rename("bd_a", "Quay", form.rev)], {
            shown: [{ id: "bd_a", name: form.name }],
          }),
        ).toMatchObject({ status: "applied" });
        expect(server.batches.at(-1)?.[0]?.expected_rev).toEqual({ bd_a: 5 });
      },
    );

    it("is refused where it writes the value that the form showed, as a name that the user typed again as it was, rather than written over what another session had changed", async () => {
      const { save, sent } = await formOver(
        conflict(theirs),
        true,
        conflict(theirs),
      );
      expect(fieldsOf(await save(rename)(dusk))).toEqual([
        { field: "name", mine: dusk, theirs: theirs.name },
      ]);
      expect(sent().map(([c]) => c?.expected_rev)).toEqual([{ bd_a: 3 }]);
    });

    it("is refused so where the user had put the field back to what it was before they changed it, and the form showed that in place of the other session's", async () => {
      const answers = [0, 1].map(() => Promise.withResolvers<unknown>());
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        applyCommands: inTurn(
          ...answers.map((a) => a.promise),
          conflict(theirs),
        ),
      });
      const { doc, deliver } = await open();
      const sends = [dusk, "Harbour"].map((to) =>
        doc.send([rename("bd_a", to, 3)]).catch((e: unknown) => e),
      );
      deliver(2, [rename("bd_a", theirs.name, 3)], [{ id: "bd_a", rev: 4 }]);
      const form = shown(doc, "bd_a") as Board;
      expect(form).toMatchObject({ name: "Harbour", rev: 4 });
      for (const [i, answer] of answers.entries()) {
        answer.reject(conflict(theirs));
        expect(await sends[i]).toBeInstanceOf(ConflictError);
      }
      const saved = await doc
        .send([rename("bd_a", "Harbour", form.rev)], {
          shown: [{ id: "bd_a", name: form.name }],
        })
        .catch((e: unknown) => e);
      expect(fieldsOf(saved)).toEqual([
        { field: "name", mine: "Harbour", theirs: theirs.name },
      ]);
      expect(server.batches).toHaveLength(3);
    });

    it.each([false, true])(
      "is refused so though it was saved before the server refused the page's own batch, where the channel had brought the other session's change is %s",
      async (brought) => {
        const answer = Promise.withResolvers<unknown>();
        const server = serve({
          ...tree([board("bd_a", "Harbour")]),
          applyCommands: inTurn(answer.promise, conflict(theirs)),
        });
        const { doc, deliver } = await open();
        const first = doc
          .send([rename("bd_a", dusk, 3)])
          .catch((e: unknown) => e);
        if (brought) {
          deliver(
            2,
            [rename("bd_a", theirs.name, 3)],
            [{ id: "bd_a", rev: 4 }],
          );
        }
        const form = shown(doc, "bd_a") as Board;
        const saved = doc
          .send([rename("bd_a", dusk, form.rev)], {
            shown: [{ id: "bd_a", name: form.name }],
          })
          .catch((e: unknown) => e);
        answer.reject(conflict(theirs));
        expect(await first).toBeInstanceOf(ConflictError);
        expect(fieldsOf(await saved)).toEqual([
          { field: "name", mine: dusk, theirs: theirs.name },
        ]);
        expect(server.batches.map(([c]) => c?.expected_rev)).toEqual([
          { bd_a: 3 },
          { bd_a: 3 },
        ]);
      },
    );

    it("is sent where it writes the value that the page's own batch gave the field, which then applied", async () => {
      const answer = Promise.withResolvers<unknown>();
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        applyCommands: inTurn(
          answer.promise,
          conflict(
            { ...theirs, name: dusk, description: "Where it ends", rev: 5 },
            4,
          ),
          applied(4, [{ id: "bd_a", rev: 6 }]),
        ),
      });
      const { doc } = await open();
      const first = doc.send([rename("bd_a", dusk, 3)]);
      const saved = doc.send([rename("bd_a", dusk, 3)], {
        shown: [{ id: "bd_a", name: dusk }],
      });
      answer.resolve(applied(2, [{ id: "bd_a", rev: 4 }]));
      await first;
      expect(await saved).toMatchObject({ status: "applied" });
      expect(server.batches.map(([c]) => c?.expected_rev)).toEqual([
        { bd_a: 3 },
        { bd_a: 4 },
        { bd_a: 5 },
      ]);
    });

    it("is sent where it writes the value that the form showed over another that the page itself gave the field since, though another session changed another field", async () => {
      const its = { ...board("bd_a", "Harbour", 4), description: "Theirs" };
      const answer = Promise.withResolvers<unknown>();
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        applyCommands: inTurn(
          answer.promise,
          applied(3, [{ id: "bd_a", rev: 5 }]),
          conflict({ ...its, name: dusk, rev: 5 }),
          applied(4, [{ id: "bd_a", rev: 6 }]),
          conflict({ ...its, name: dawn, rev: 6 }),
          applied(5, [{ id: "bd_a", rev: 7 }]),
        ),
      });
      const { doc } = await open();
      const sends = [
        doc.send([rename("bd_a", dusk, 3)]),
        doc.send([rename("bd_a", dawn, 3)], {
          shown: [{ id: "bd_a", name: dusk }],
        }),
        doc.send([rename("bd_a", dusk, 3)], {
          shown: [{ id: "bd_a", name: dusk }],
        }),
      ];
      answer.reject(conflict(its));
      for (const sent of sends) {
        expect(await sent).toMatchObject({ status: "applied" });
      }
      expect(server.batches).toHaveLength(6);
    });

    it("is refused so where what the form showed was an undo, which the server refused for what another session had changed", async () => {
      const later = { ...theirs, rev: 5 };
      const answer = Promise.withResolvers<unknown>();
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        applyCommands: inTurn(
          applied(
            2,
            [{ id: "bd_a", rev: 4 }],
            [renameBack("bd_a", "Harbour", 4)],
          ),
          answer.promise,
          conflict(later, 4),
        ),
      });
      const { doc, deliver } = await open();
      await doc.send([rename("bd_a", dusk, 3)]);
      const undone = doc.undo().catch((e: unknown) => e);
      await vi.waitFor(() => expect(server.batches).toHaveLength(2));
      deliver(3, [rename("bd_a", later.name, 4)], [{ id: "bd_a", rev: 5 }]);
      const form = shown(doc, "bd_a") as Board;
      expect(form).toMatchObject({ name: "Harbour", rev: 5 });
      answer.reject(conflict(later, 4));
      expect(await undone).toBeInstanceOf(ConflictError);
      expect(shown(doc, "bd_a")?.name).toBe(later.name);
      const saved = await doc
        .send([rename("bd_a", dawn, form.rev)], {
          shown: [{ id: "bd_a", name: form.name }],
        })
        .catch((e: unknown) => e);
      expect(fieldsOf(saved)).toEqual([
        { field: "name", mine: dawn, theirs: later.name },
      ]);
      expect(server.batches.at(-1)?.[0]?.expected_rev).toEqual({ bd_a: 4 });
    });

    it("is sent as it was made where it changes another field, which the form showed as it was", async () => {
      const { save, sent } = await formOver(
        conflict(theirs),
        true,
        applied(3, [{ id: "bd_a", rev: 5 }]),
      );
      expect(await save(redescribe)("Mine")).toMatchObject({
        status: "applied",
      });
      expect(sent().map(([c]) => c?.expected_rev)).toEqual([{ bd_a: 4 }]);
    });

    it("is taken where the field has the value again that the form showed", async () => {
      const again = { ...theirs, name: dusk, rev: 5 };
      const taken = await formOver(
        conflict(theirs),
        true,
        conflict(again),
        applied(4, [{ id: "bd_a", rev: 6 }]),
      );
      expect(await taken.save(rename)(dawn)).toMatchObject({
        status: "applied",
      });
      expect(taken.sent().map(([c]) => c?.expected_rev)).toEqual([
        { bd_a: 3 },
        { bd_a: 5 },
      ]);
    });

    it("is taken once the user has saved over the other session's change, which they were told of, though they undid that since", async () => {
      const { doc, save, sent } = await formOver(
        conflict(theirs),
        true,
        applied(
          3,
          [{ id: "bd_a", rev: 5 }],
          [renameBack("bd_a", theirs.name, 5)],
        ),
        applied(4, [{ id: "bd_a", rev: 6 }]),
        applied(5, [{ id: "bd_a", rev: 7 }]),
      );
      // Their own change again, over theirs, as the form that was refused does.
      await doc.send([rename("bd_a", dusk, 4)], {
        shown: [{ id: "bd_a", name: theirs.name }],
      });
      await doc.undo();
      expect(shown(doc, "bd_a")?.name).toBe(theirs.name);
      expect(await save(rename)(dawn)).toMatchObject({ status: "applied" });
      expect(sent().map(([c]) => c?.expected_rev)).toEqual([
        { bd_a: 4 },
        { bd_a: 5 },
        { bd_a: 6 },
      ]);
    });

    it("is refused for a value of a component that another session gave it, where the user put that value back, and taken where they gave it another value", async () => {
      const component = {
        id: "cmp_a",
        project_id: testProject.id,
        component_type_id: "ct_a",
        order: "V",
        key: "elara",
        name: "Elara",
        description: { type: "doc", content: [{ type: "paragraph" }] },
        attributes: { atr_a: 1, atr_b: 2 },
        rev: 3,
        created_at: "2026-11-01T10:00:00Z",
        updated_at: "2026-11-01T10:00:00Z",
      };
      const now = {
        ...component,
        attributes: { atr_a: 20, atr_b: 2 },
        rev: 4,
      };
      const refusal = (expected_rev: number) =>
        refused(409, {
          code: "revision_conflict",
          details: {
            conflicts: [
              {
                command: 0,
                id: "cmp_a",
                expected_rev,
                exists: true,
                current_rev: 4,
              },
            ],
            states: { cmp_a: now },
          },
        });
      const answer = Promise.withResolvers<unknown>();
      const server = serve({
        ...tree([]),
        listComponentTypes: () => page([]),
        listComponents: () => page([component]),
        getComponent: () => component,
        applyCommands: inTurn(
          answer.promise,
          refusal(3),
          refusal(3),
          applied(3, [{ id: "cmp_a", rev: 5 }]),
        ),
      });
      const { doc } = await open();
      await doc.readComponent("cmp_a");
      const give = (attribute_id: string, value: number): Command => ({
        type: "component.set_attribute",
        payload: { id: "cmp_a", attribute_id, value },
        expected_rev: { cmp_a: 3 },
      });
      const first = doc.send([give("atr_a", 10)]).catch((e: unknown) => e);
      const { attributes } = doc.store
        .getState()
        .view.components.get("cmp_a") as typeof component;
      expect(attributes).toEqual({ atr_a: 10, atr_b: 2 });
      answer.reject(refusal(3));
      expect(await first).toBeInstanceOf(ConflictError);
      const form = { shown: [{ id: "cmp_a", attributes }] };
      const back = await doc
        .send([give("atr_a", 1)], form)
        .catch((e: unknown) => e);
      expect(fieldsOf(back)).toEqual([
        {
          field: "attributes",
          mine: { atr_a: 1, atr_b: 2 },
          theirs: now.attributes,
        },
      ]);
      await doc.send([give("atr_b", 3)], form);
      expect(server.batches.map(([c]) => c?.expected_rev)).toEqual([
        { cmp_a: 3 },
        { cmp_a: 3 },
        { cmp_a: 3 },
        { cmp_a: 4 },
      ]);
    });
  });

  it("is refused where a script that it changes was written elsewhere as another source", async () => {
    const theirs = {
      ...node("nd_a", "bd_a", 4),
      on_enter: { source: "gold += 3", is_valid: false },
    };
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      listBoardNodes: () =>
        page([
          {
            ...node("nd_a", "bd_a"),
            on_enter: { source: "gold += 1", is_valid: false },
          },
        ]),
      listBoardConnections: () => page([]),
      listBoardAnnotations: () => page([]),
      applyCommands: inTurn(
        refused(409, {
          code: "revision_conflict",
          details: {
            conflicts: [
              {
                command: 0,
                command_id: "00000000-0000-7000-8000-000000000001",
                type: "node.update",
                id: "nd_a",
                expected_rev: 3,
                exists: true,
                current_rev: 4,
              },
            ],
            states: { nd_a: theirs },
          },
        }),
      ),
    });
    const { doc } = await open();
    await doc.load(boardPart("bd_a"));
    const error = await doc
      .send([
        {
          type: "node.update",
          payload: { id: "nd_a", on_enter: "gold += 2" },
          expected_rev: { nd_a: 3 },
        },
      ])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).overlaps[0].fields).toEqual([
      {
        field: "on_enter",
        mine: { source: "gold += 2", is_valid: false },
        theirs: theirs.on_enter,
      },
    ]);
    expect(server.batches).toHaveLength(1);
  });

  it("is refused for a field that changed elsewhere where it was made on top of a batch answered with already_applied, rather than moved to the revisions that the answer gives, which may be past that change", async () => {
    const first = Promise.withResolvers<CommandResultBody>();
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        first.promise,
        conflict(
          { ...board("bd_a", "Harbour at night", 5), description: "Theirs" },
          3,
        ),
      ),
    });
    const { doc } = await open();
    const sent = doc.send([rename("bd_a", "Harbour at night", 3)]);
    const next = doc.send([redescribe("bd_a", "Mine", 3)]);
    first.resolve({
      status: "already_applied",
      seq: 3,
      revisions: [{ id: "bd_a", rev: 5 }],
      not_reconnected: [],
      undo: null,
    });
    await sent;
    const error = await next.catch((e: unknown) => e);
    expect(server.batches[1][0].expected_rev).toEqual({ bd_a: 3 });
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).overlaps[0].fields).toEqual([
      { field: "description", mine: "Mine", theirs: "Theirs" },
    ]);
  });

  it("reads an entity that the refusal gives in the trash, and no longer shows it once the server has none", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      getBoard: () => {
        throw refused(404, { code: "not_found" });
      },
      applyCommands: inTurn(
        conflict({
          ...board("bd_a", "Harbour", 4),
          deleted_at: "2026-11-05T09:00:00Z",
        } as Board),
      ),
    });
    const { doc } = await open();
    const error = await doc
      .send([rename("bd_a", "Harbour at night", 3)])
      .catch((e: unknown) => e);
    expect((error as ConflictError).overlaps[0]).toMatchObject({
      id: "bd_a",
      gone: true,
    });
    await vi.waitFor(() => expect(shown(doc, "bd_a")).toBeUndefined());
    expect(server.calls("getBoard")).toHaveLength(1);
  });

  it("tells the project's read the state of the project that a refusal for its revision gave", async () => {
    serve({
      ...tree([]),
      applyCommands: inTurn(
        refused(409, {
          code: "revision_conflict",
          details: {
            conflicts: [
              {
                command: 0,
                command_id: "00000000-0000-7000-8000-000000000001",
                type: "project.rename",
                id: testProject.id,
                expected_rev: 1,
                exists: true,
                current_rev: 2,
              },
            ],
            states: {
              [testProject.id]: { ...testProject, name: "Theirs", rev: 2 },
            },
          },
        }),
      ),
    });
    const { doc, queryClient } = await open();
    const error = await doc
      .send([
        {
          type: "project.rename",
          payload: { name: "Mine" },
          expected_rev: { [testProject.id]: 1 },
        },
      ])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect(
      queryClient.getQueryData(projectQuery(testProject.id).queryKey),
    ).toMatchObject({ name: "Theirs", rev: 2, role: "owner" });
  });
});

describe("undo and redo (FR-EDIT-08)", () => {
  it("undoes a batch by sending its answer's undo with new command IDs, and redoes it by sending the undo's answer's undo", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        applied(
          3,
          [{ id: "bd_a", rev: 5 }],
          [renameBack("bd_a", "Harbour at night", 5)],
        ),
        applied(
          4,
          [{ id: "bd_a", rev: 6 }],
          [renameBack("bd_a", "Harbour", 6)],
        ),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(doc.store.getState()).toMatchObject({ undoable: 1, redoable: 0 });
    await doc.undo();
    expect(server.batches[1]).toEqual([
      { ...renameBack("bd_a", "Harbour", 4), command_id: expect.any(String) },
    ]);
    expect(server.batches[1][0].command_id).not.toBe(
      server.batches[0][0].command_id,
    );
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour", rev: 5 });
    expect(doc.store.getState()).toMatchObject({
      undoable: 0,
      redoable: 1,
      stepping: false,
    });
    await doc.redo();
    expect(server.batches[2]).toEqual([
      {
        ...renameBack("bd_a", "Harbour at night", 5),
        command_id: expect.any(String),
      },
    ]);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at night",
      rev: 6,
    });
    expect(doc.store.getState()).toMatchObject({ undoable: 1, redoable: 0 });
  });

  // A comment's actions are no steps of the page's undo (plan item 74): a
  // batch of them, sent outside the history, leaves its undo and its redo
  // as they were, whose redo then redoes what it did before, and resolves
  // with its own undo, which the comment offers in its place.
  it("sends a batch outside the history, as of a comment, which leaves the steps to undo and to redo as they were", async () => {
    const deleteBack = {
      type: "comment.restore",
      payload: { id: "cmt_a" },
      expected_rev: { cmt_a: 2 },
    };
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        applied(
          3,
          [{ id: "bd_a", rev: 5 }],
          [renameBack("bd_a", "Harbour at night", 5)],
        ),
        applied(4, [{ id: "cmt_a", rev: 2 }], [deleteBack]),
        applied(
          5,
          [{ id: "bd_a", rev: 6 }],
          [renameBack("bd_a", "Harbour", 6)],
        ),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    await doc.undo();
    expect(doc.store.getState()).toMatchObject({ undoable: 0, redoable: 1 });
    const version = doc.store.getState().historyVersion;
    const answer = await doc.send(
      [{ type: "comment.delete", payload: { id: "cmt_a" } }],
      { history: false },
    );
    expect((answer as CommandResultBody).undo).toEqual([deleteBack]);
    expect(doc.store.getState()).toMatchObject({
      undoable: 0,
      redoable: 1,
      historyVersion: version,
    });
    // The redo is still the rename's, which the comment's batch kept.
    await doc.redo();
    expect(server.batches[3]).toEqual([
      {
        ...renameBack("bd_a", "Harbour at night", 5),
        command_id: expect.any(String),
      },
    ]);
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour at night" });
    expect(doc.store.getState()).toMatchObject({ undoable: 1, redoable: 0 });
  });

  it("moves what the other steps expect of an entity that an undo or a redo brought back to the revision that it left", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        applied(3, [{ id: "bd_a", rev: 5 }], [renameBack("bd_a", "Dusk", 5)]),
        applied(4, [{ id: "bd_a", rev: 6 }], [renameBack("bd_a", "Night", 6)]),
        applied(5, [{ id: "bd_a", rev: 7 }], [renameBack("bd_a", "Dusk", 7)]),
        applied(
          6,
          [{ id: "bd_a", rev: 8 }],
          [renameBack("bd_a", "Harbour", 8)],
        ),
        applied(7, [{ id: "bd_a", rev: 9 }], [renameBack("bd_a", "Dusk", 9)]),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Dusk", 3)]);
    await doc.send([rename("bd_a", "Night", 4)]);
    await doc.undo();
    await doc.undo();
    // The first batch's undo expected the revision that it left, 4, which
    // the second batch's undo brought the board back to, as of 6.
    expect(server.batches[2][0].expected_rev).toEqual({ bd_a: 5 });
    expect(server.batches[3][0]).toMatchObject({
      payload: { id: "bd_a", name: "Harbour" },
      expected_rev: { bd_a: 6 },
    });
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour", rev: 7 });
    await doc.redo();
    await doc.redo();
    expect(server.batches[4][0]).toMatchObject({
      payload: { id: "bd_a", name: "Dusk" },
      expected_rev: { bd_a: 7 },
    });
    expect(server.batches[5][0]).toMatchObject({
      payload: { id: "bd_a", name: "Night" },
      expected_rev: { bd_a: 8 },
    });
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Night", rev: 9 });
  });

  describe("of a batch that applied while the page had yet to read its entity for another session's change", () => {
    /** Opens a document of a board that another session's operation, of a command that the page does not know, has the page read, which read holds, applied as answers say. */
    const opened = async (
      read: Promise<unknown>,
      ...answers: CommandResultBody[]
    ) => {
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        getBoard: () => read,
        applyCommands: inTurn(...answers),
      });
      return { server, ...(await open()) };
    };
    const unknown = [{ type: "board.redescribe", payload: { id: "bd_a" } }];
    /** A batch that does not say which revision of the board it changes. */
    const unexpecting = (name: string) =>
      ({ type: "board.rename", payload: { id: "bd_a", name } }) as const;

    it("leaves a step from before that change to be refused for it, rather than undo it over the change unasked", async () => {
      const read = Promise.withResolvers<unknown>();
      const { server, doc, deliver } = await opened(
        read.promise,
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        applied(5, [{ id: "bd_a", rev: 7 }], [renameBack("bd_a", "Pier", 7)]),
        applied(6, [{ id: "bd_a", rev: 8 }], [renameBack("bd_a", "Quay", 8)]),
        applied(7, [{ id: "bd_a", rev: 9 }]),
      );
      await doc.send([rename("bd_a", "Dusk", 3)]);
      deliver(2, server.batches[0], [{ id: "bd_a", rev: 4 }]);
      deliver(3, unknown, [{ id: "bd_a", rev: 5 }]);
      deliver(
        4,
        [{ type: "board.rename", payload: { id: "bd_a", name: "Pier" } }],
        [{ id: "bd_a", rev: 6 }],
      );
      await doc.send([unexpecting("Quay")]);
      deliver(5, server.batches[1], [{ id: "bd_a", rev: 7 }]);
      read.resolve(board("bd_a", "Quay", 7));
      await vi.waitFor(() =>
        expect(shown(doc, "bd_a")).toMatchObject({ name: "Quay", rev: 7 }),
      );
      await doc.undo();
      deliver(6, server.batches[2], [{ id: "bd_a", rev: 8 }]);
      await doc.undo();
      expect(server.batches.slice(2).map((b) => b[0].expected_rev)).toEqual([
        { bd_a: 7 },
        { bd_a: 4 },
      ]);
    });

    it("moves a step past a batch that changed the entity more than once, which none came between", async () => {
      const { server, doc } = await opened(
        Promise.resolve(board("bd_a", "Harbour")),
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        applied(3, [{ id: "bd_a", rev: 6 }], [renameBack("bd_a", "Dusk", 6)]),
        applied(4, [{ id: "bd_a", rev: 7 }], [renameBack("bd_a", "Night", 7)]),
        applied(5, [{ id: "bd_a", rev: 8 }]),
      );
      await doc.send([rename("bd_a", "Dusk", 3)]);
      await doc.send([unexpecting("Pier"), unexpecting("Night")]);
      await doc.undo();
      await doc.undo();
      expect(server.batches.slice(2).map((b) => b[0].expected_rev)).toEqual([
        { bd_a: 6 },
        { bd_a: 7 },
      ]);
    });

    it("moves a step that no other session's change came after", async () => {
      const read = Promise.withResolvers<unknown>();
      const { server, doc, deliver } = await opened(
        read.promise,
        applied(3, [{ id: "bd_a", rev: 5 }], [renameBack("bd_a", "Pier", 5)]),
        applied(4, [{ id: "bd_a", rev: 6 }], [renameBack("bd_a", "Dusk", 6)]),
        applied(5, [{ id: "bd_a", rev: 7 }], [renameBack("bd_a", "Night", 7)]),
        applied(6, [{ id: "bd_a", rev: 8 }]),
      );
      deliver(2, unknown, [{ id: "bd_a", rev: 4 }]);
      await doc.send([unexpecting("Dusk")]);
      deliver(3, server.batches[0], [{ id: "bd_a", rev: 5 }]);
      await doc.send([unexpecting("Night")]);
      deliver(4, server.batches[1], [{ id: "bd_a", rev: 6 }]);
      read.resolve(board("bd_a", "Night", 6));
      await vi.waitFor(() =>
        expect(shown(doc, "bd_a")).toMatchObject({ name: "Night", rev: 6 }),
      );
      await doc.undo();
      deliver(5, server.batches[2], [{ id: "bd_a", rev: 7 }]);
      await doc.undo();
      expect(server.batches.slice(2).map((b) => b[0].expected_rev)).toEqual([
        { bd_a: 6 },
        { bd_a: 7 },
      ]);
    });
  });

  it("waits, while the channel is live, until the document has the operations up to the batch that it undoes, which tell what the other steps expect", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        // Another session's batch applied as seq 3, which the channel has
        // yet to bring.
        applied(4, [{ id: "bd_a", rev: 5 }], [renameBack("bd_a", "Dusk", 5)]),
        applied(5, [{ id: "bd_a", rev: 6 }], [renameBack("bd_a", "Night", 6)]),
        applied(6, [{ id: "bd_a", rev: 7 }], []),
      ),
    });
    const { doc, realtime } = await open();
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Dusk", 3)]);
    await doc.send([rename("bd_a", "Night", 4)]);
    expect(doc.doc.seq).toBe(2);
    const undone = doc.undo();
    await flush();
    expect(server.batches).toHaveLength(2);
    realtime.send(
      testProject.id,
      [{ type: "board.rename", payload: { id: "bd_b", name: "Old light" } }],
      [{ id: "bd_b", rev: 4 }],
    );
    realtime.send(testProject.id, server.batches[1], [{ id: "bd_a", rev: 5 }]);
    await undone;
    expect(server.batches[2][0].expected_rev).toEqual({ bd_a: 5 });
    // The board was at 4 before the batch that the undo undid, which the
    // first batch's undo expects, and is the same again, at 6.
    await doc.undo();
    expect(server.batches[3][0]).toMatchObject({
      payload: { id: "bd_a", name: "Harbour" },
      expected_rev: { bd_a: 6 },
    });
  });

  // Verifies: FR-EDIT-08/AC4
  it("rejects an undo refused for a change elsewhere since, and drops its step, changing nothing", async () => {
    const theirs = board("bd_b", "Old light", 5);
    const server = serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        applied(
          3,
          [{ id: "bd_b", rev: 4 }],
          [renameBack("bd_b", "Lighthouse", 4)],
        ),
        conflict(theirs, 4),
        applied(4, [{ id: "bd_a", rev: 5 }], []),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    await doc.send([rename("bd_b", "Lighthouse at night", 3)]);
    const error = await doc.undo().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).overlaps[0].fields).toEqual([
      { field: "name", mine: "Lighthouse", theirs: "Old light" },
    ]);
    expect(server.batches).toHaveLength(3);
    // The board is as the other change left it, and the undo of the other
    // batch is as it was.
    expect(shown(doc, "bd_b")).toMatchObject({ name: "Old light", rev: 5 });
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at night",
      rev: 4,
    });
    expect(doc.store.getState()).toMatchObject({
      undoable: 1,
      redoable: 0,
      stepping: false,
      sending: 0,
    });
    await doc.undo();
    expect(server.batches[3]).toEqual([
      { ...renameBack("bd_a", "Harbour", 4), command_id: expect.any(String) },
    ]);
  });

  it("keeps a step that the server refused for when it was sent, as with too many requests, or for a failure of its own, which may apply later", async () => {
    serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        refused(429, { code: "rate_limited" }),
        refused(503, { code: "not_ready" }),
        applied(3, [{ id: "bd_a", rev: 5 }], []),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    await expect(doc.undo()).rejects.toMatchObject({ status: 429 });
    expect(doc.store.getState()).toMatchObject({
      undoable: 1,
      stepping: false,
    });
    await expect(doc.undo()).rejects.toMatchObject({ status: 503 });
    expect(doc.store.getState().undoable).toBe(1);
    await doc.undo();
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour", rev: 5 });
    expect(doc.store.getState().undoable).toBe(0);
  });

  it("sends an undo too large for one request in halves, each expecting what those before it left, and redoes it as one step, the last half's undo first", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [
            {
              type: "board.set_color",
              payload: { id: "bd_a", color: "none" },
              expected_rev: { bd_a: 4 },
            },
            renameBack("bd_a", "Harbour", 4),
          ],
        ),
        undoTooLarge(),
        applied(
          3,
          [{ id: "bd_a", rev: 5 }],
          [
            {
              type: "board.set_color",
              payload: { id: "bd_a", color: "blue" },
              expected_rev: { bd_a: 5 },
            },
          ],
        ),
        applied(
          4,
          [{ id: "bd_a", rev: 6 }],
          [renameBack("bd_a", "Harbour at night", 6)],
        ),
        applied(5, [{ id: "bd_a", rev: 7 }], []),
      ),
    });
    const { doc } = await open();
    await doc.send([
      rename("bd_a", "Harbour at night", 3),
      {
        type: "board.set_color",
        payload: { id: "bd_a", color: "blue" },
        expected_rev: { bd_a: 3 },
      },
    ]);
    await doc.undo();
    expect(server.batches.slice(1).map((batch) => batch.length)).toEqual([
      2, 1, 1,
    ]);
    expect(server.batches[2][0]).toMatchObject({
      type: "board.set_color",
      payload: { id: "bd_a", color: "none" },
      expected_rev: { bd_a: 4 },
    });
    // The second half expects what the first half left of the board.
    expect(server.batches[3][0]).toMatchObject({
      type: "board.rename",
      payload: { id: "bd_a", name: "Harbour" },
      expected_rev: { bd_a: 5 },
    });
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour",
      color: "none",
      rev: 6,
    });
    expect(doc.store.getState()).toMatchObject({ undoable: 0, redoable: 1 });
    await doc.redo();
    expect(server.batches[4]).toEqual([
      {
        ...renameBack("bd_a", "Harbour at night", 6),
        command_id: expect.any(String),
      },
      {
        type: "board.set_color",
        payload: { id: "bd_a", color: "blue" },
        expected_rev: { bd_a: 6 },
        command_id: expect.any(String),
      },
    ]);
  });

  it("moves what the other steps expect from what a batch expected, whose operation came before the answer to it sent again, as once no answer came to it at first", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        new NetworkError(new TypeError("Failed to fetch")),
        // The batch sent again, which applied the first time, as seq 3, is
        // answered as it was then.
        applied(3, [{ id: "bd_a", rev: 5 }], [renameBack("bd_a", "Dusk", 5)]),
        applied(4, [{ id: "bd_a", rev: 6 }], []),
        applied(5, [{ id: "bd_a", rev: 7 }], []),
      ),
    });
    const { doc, realtime } = await open();
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Dusk", 3)]);
    const night = [rename("bd_a", "Night", 4)];
    await expect(doc.send(night)).rejects.toBeInstanceOf(NetworkError);
    realtime.send(testProject.id, server.batches[1], [{ id: "bd_a", rev: 5 }]);
    await doc.send(night);
    await doc.undo();
    expect(server.batches[3][0].expected_rev).toEqual({ bd_a: 5 });
    // The board was at 4 before the batch that the undo undid, which the
    // first batch's undo expects, and is the same again, at 6.
    await doc.undo();
    expect(server.batches[4][0]).toMatchObject({
      payload: { id: "bd_a", name: "Harbour" },
      expected_rev: { bd_a: 6 },
    });
  });

  it("sends a batch that the page made while a redo waited for the operations before it once the redo has applied, as it was asked for after it, rather than end what the redo would redo", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        // Another session's batch applied as seq 3, which the channel has
        // yet to bring.
        applied(
          4,
          [{ id: "bd_a", rev: 5 }],
          [renameBack("bd_a", "Harbour at night", 5)],
        ),
        applied(
          5,
          [{ id: "bd_a", rev: 6 }],
          [renameBack("bd_a", "Harbour", 6)],
        ),
        applied(
          6,
          [{ id: "bd_b", rev: 4 }],
          [renameBack("bd_b", "Lighthouse", 4)],
        ),
      ),
    });
    const { doc, realtime } = await open();
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    await doc.undo();
    expect(doc.store.getState().redoable).toBe(1);
    const redone = doc.redo();
    await flush();
    const sent = doc.send([rename("bd_b", "Old light", 3)]);
    await flush();
    // The batch waits for the redo, which waits for the operations up to
    // the undo that it redoes, and the page shows it at once all the same.
    expect(server.batches).toHaveLength(2);
    expect(doc.store.getState().redoable).toBe(1);
    expect(shown(doc, "bd_b")).toMatchObject({ name: "Old light" });
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour" });
    expect(doc.store.getState().sending).toBe(1);
    realtime.send(
      testProject.id,
      [{ type: "board.describe", payload: { id: "bd_b", description: "" } }],
      [],
    );
    realtime.send(testProject.id, server.batches[1], [{ id: "bd_a", rev: 5 }]);
    await expect(redone).resolves.toBe(true);
    await sent;
    expect(server.batches[2][0]).toMatchObject({
      payload: { id: "bd_a", name: "Harbour at night" },
      expected_rev: { bd_a: 5 },
    });
    expect(server.batches[3][0]).toMatchObject({
      payload: { id: "bd_b", name: "Old light" },
      expected_rev: { bd_b: 3 },
    });
    expect(doc.store.getState()).toMatchObject({
      undoable: 2,
      redoable: 0,
      stepping: false,
    });
  });

  it("shows a batch that the page made while an undo waited as of the time that it was made at, once it is queued too, rather than as of then", async () => {
    const queued = Promise.withResolvers<CommandResultBody>();
    const server = serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      applyCommands: inTurn(
        applied(
          3,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        applied(4, [{ id: "bd_a", rev: 5 }], []),
        queued.promise,
      ),
    });
    let now = "2026-11-05T10:00:01Z";
    const { doc, realtime, deliver } = await open({ now: () => now });
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    const undone = doc.undo();
    await flush();
    void doc.send([rename("bd_b", "Old light", 3)]);
    expect(shown(doc, "bd_b")?.updated_at).toBe("2026-11-05T10:00:01Z");
    // The undo waits for the operations up to the batch that it undoes.
    now = "2026-11-05T10:00:05Z";
    deliver(2, [], []);
    deliver(3, server.batches[0], [{ id: "bd_a", rev: 4 }]);
    await undone;
    await vi.waitFor(() => expect(server.batches).toHaveLength(3));
    expect(shown(doc, "bd_b")).toMatchObject({
      name: "Old light",
      updated_at: "2026-11-05T10:00:01Z",
    });
    queued.resolve(applied(5, [{ id: "bd_b", rev: 4 }], []));
  });

  /** Opens the project on a server that has its boards, and refuses a batch that expects any other revision of one than it has. */
  async function live(ids = ["bd_a", "bd_b"]) {
    const boards = new Map(ids.map((id) => [id, board(id, "Harbour")]));
    let seq = testProject.seq as number;
    const gates: Promise<void>[] = [];
    const apply = (commands: Command[]) => {
      const undo: UndoCommandBody[] = [];
      const revs = new Map<string, number>();
      const of = (c: Command) => canonical((c.payload as { id: string }).id);
      for (const c of commands) {
        const has = boards.get(of(c)) as Board;
        const [expected] = Object.values(c.expected_rev ?? {});
        if (expected !== has.rev) {
          throw conflict(has, expected);
        }
      }
      for (const c of commands) {
        const was = boards.get(of(c)) as Board;
        // One that changes nothing of a board gives it no revision.
        const same = Object.entries(c.payload as object).every(
          ([field, value]) => field === "id" || was[field as "name"] === value,
        );
        if (same) {
          continue;
        }
        const now = { ...was, ...(c.payload as object), rev: was.rev + 1 };
        revs.set(was.id, now.rev);
        if (c.type === "board.delete") {
          boards.delete(was.id);
          continue;
        }
        boards.set(was.id, { ...now, id: was.id });
        undo.push(
          c.type === "board.describe"
            ? {
                type: "board.describe",
                payload: { id: was.id, description: was.description },
                expected_rev: { [was.id]: now.rev },
              }
            : renameBack(was.id, was.name, now.rev),
        );
      }
      const revisions = [...revs].map(([id, rev]) => ({ id, rev }));
      return applied(++seq, revisions, undo);
    };
    const server = serve({
      ...tree([...boards.values()]),
      applyCommands: async ({ body }) => {
        await gates.shift();
        return apply(body?.commands as Command[]);
      },
    });
    const opened = await open();
    opened.realtime.hold(testProject.id);
    return {
      ...opened,
      server,
      /** Has the server take the next batch, after those that it holds already, only once what this returns is called. */
      hold: () => {
        const { promise, resolve } = Promise.withResolvers<void>();
        gates.push(promise);
        return resolve;
      },
      /** Has another session change what command does, and the page hear of it. */
      theirs: (command: Command) => {
        const { revisions } = apply([command]);
        opened.deliver(seq, [command], revisions ?? []);
      },
      /** Has another session change what command does, of which the page is yet to hear. */
      unheard: (command: Command) => {
        apply([command]);
      },
      /** Sends commands, and returns what becomes of them: an answer, or an error. */
      send: (commands: Command[], shown?: ShownEntity[]) =>
        opened.doc.send(commands, { shown }).catch((e: unknown) => e),
      /** Returns what the page's batches that change id expected of it. */
      expected: (id: string) =>
        server.batches.flatMap((b) => b[0].expected_rev?.[id] ?? []),
      boards,
    };
  }

  describe("a batch of the page's own that changed nothing, as another session had written the same", () => {
    /** Has the page write what another session just did, which the page is yet to hear of, beside other commands, and that session change it again. */
    async function same(beside: Command[] = []) {
      const opened = await live();
      const { unheard, send } = opened;
      await send([rename("bd_a", "One", 3)]);
      unheard(rename("bd_a", "Harbour", 4));
      const wrote = await send([rename("bd_a", "Harbour", 4), ...beside]);
      expect(wrote).toMatchObject({
        status: "applied",
        revisions: beside.map(() => ({ id: "bd_b", rev: 4 })),
      });
      unheard(rename("bd_a", "Theirs", 5));
      return opened;
    }

    it.each([
      ["", []],
      [", beside a change of another board", [rename("bd_b", "Lit", 3)]],
    ])(
      "hides nothing that the session changed after it, once the page has that, so that the next change is not written over it unseen%s",
      async (_, beside) => {
        const { doc, send } = await same(beside);
        expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour", rev: 5 });
        expect(await send([redescribe("bd_a", "Mine", 5)])).toMatchObject({
          status: "applied",
        });
        expect(shown(doc, "bd_a")).toMatchObject({
          name: "Theirs",
          description: "Mine",
          rev: 7,
        });
      },
    );

    it("has a change made on top of it refused for what the session changed after it", async () => {
      const { doc, hold, send, boards } = await same();
      const answer = hold();
      const first = send([redescribe("bd_a", "Mine", 5)]);
      const second = send([rename("bd_a", "Two", 5)]);
      answer();
      expect(await first).toMatchObject({ status: "applied" });
      const error = await second;
      expect(error).toBeInstanceOf(ConflictError);
      expect((error as ConflictError).overlaps[0].fields).toEqual([
        { field: "name", mine: "Two", theirs: "Theirs" },
      ]);
      expect(boards.get("bd_a")).toMatchObject({ name: "Theirs" });
      expect(shown(doc, "bd_a")).toMatchObject({ name: "Theirs", rev: 7 });
    });
  });

  describe("a batch made while a step waits (FR-EDIT-08), over batches of the page's own that hide what another session changed", () => {
    it.each<[string, ShownEntity[] | undefined]>([
      ["", undefined],
      [", of a form that showed it", [{ id: "bd_a", rev: 4, name: "Mine" }]],
    ])(
      "is refused for that, and compared with it, rather than written over it%s, once the batch before was refused",
      async (_, form) => {
        const { doc, hold, theirs, send, expected } = await live();
        const answer = hold();
        const first = send([rename("bd_a", "Mine", 3)]);
        const undone = doc.undo();
        theirs(rename("bd_a", "Theirs", 3));
        expect(shown(doc, "bd_a")).toMatchObject({ name: "Mine", rev: 4 });
        const second = send([rename("bd_a", "Mine too", 4)], form);
        answer();
        expect(await first).toBeInstanceOf(ConflictError);
        await expect(undone).resolves.toBe(false);
        const error = await second;
        expect(error).toBeInstanceOf(ConflictError);
        expect((error as ConflictError).overlaps[0].fields).toEqual([
          { field: "name", mine: "Mine too", theirs: "Theirs" },
        ]);
        expect(expected("bd_a")).toEqual([3, 3]);
        expect(shown(doc, "bd_a")).toMatchObject({ name: "Theirs", rev: 4 });
      },
    );

    it.each([
      ["that is under way", false],
      ["that waits too", true],
    ])(
      "is refused, rather than written over what another session made of the field, where it puts that back to what it was before a batch %s",
      async (_, waits) => {
        const { doc, hold, theirs, send, boards } = await live();
        await send([rename("bd_b", "Lit", 3)]);
        const answer = hold();
        const undoing = waits ? doc.undo() : undefined;
        if (waits) {
          await flush();
        }
        const first = send([rename("bd_a", "Mine", 3)]);
        const undone = undoing ?? doc.undo();
        theirs(rename("bd_a", "Theirs", 3));
        expect(shown(doc, "bd_a")).toMatchObject({ name: "Mine", rev: 4 });
        const back = send([rename("bd_a", "Harbour", 4)]);
        answer();
        expect(await first).toBeInstanceOf(ConflictError);
        await undone;
        const error = await back;
        expect(error).toBeInstanceOf(ConflictError);
        expect((error as ConflictError).overlaps[0].fields).toEqual([
          { field: "name", mine: "Harbour", theirs: "Theirs" },
        ]);
        expect(boards.get("bd_a")).toMatchObject({ name: "Theirs", rev: 4 });
      },
    );

    it.each([
      ["", []],
      [", beside another change", [redescribe("bd_b", "Mine", 3)]],
    ])(
      "is refused, rather than take away what another session changed unseen, where it deletes that%s",
      async (_, beside) => {
        const { doc, hold, theirs, send, boards } = await live();
        const answer = hold();
        const first = send([rename("bd_a", "Mine", 3)]);
        const undone = doc.undo();
        theirs(rename("bd_a", "Theirs", 3));
        const second = send([...beside, deletion("bd_a", 4)]);
        answer();
        expect(await first).toBeInstanceOf(ConflictError);
        await undone;
        expect(await second).toBeInstanceOf(ConflictError);
        expect(boards.get("bd_a")).toMatchObject({ name: "Theirs", rev: 4 });
      },
    );

    it("is refused so where one that waits too hid that, once that was refused before the deletion was sent", async () => {
      const { doc, hold, theirs, send, boards } = await live();
      await send([rename("bd_b", "Lit", 3)]);
      const undo = hold();
      const undone = doc.undo();
      const first = send([rename("bd_a", "Mine", 3)]);
      theirs(rename("bd_a", "Theirs", 3));
      const redone = doc.redo();
      const second = send([deletion("bd_a", 4)]);
      undo();
      await undone;
      expect(await first).toBeInstanceOf(ConflictError);
      await redone;
      expect(await second).toBeInstanceOf(ConflictError);
      expect(boards.get("bd_a")).toMatchObject({ name: "Theirs", rev: 4 });
    });

    it("deletes what it was made over where those hid nothing, or only what the page's own changed", async () => {
      const { doc, hold, theirs, send, boards } = await live();
      await send([rename("bd_b", "Lit", 3)]);
      const undo = hold();
      const undone = doc.undo();
      const first = send([rename("bd_a", "Mine", 3)]);
      theirs(redescribe("bd_a", "Theirs", 3));
      expect(shown(doc, "bd_a")).toMatchObject({ description: "Theirs" });
      const second = send([deletion("bd_a", 4)]);
      undo();
      await undone;
      expect(await first).toMatchObject({ status: "applied" });
      expect(await second).toMatchObject({ status: "applied" });
      expect(boards.has("bd_a")).toBe(false);
    });

    it("deletes what the step that it waits for changed, where another session changed nothing of it", async () => {
      const { doc, hold, theirs, send, boards } = await live();
      await send([rename("bd_a", "Mine", 3)]);
      const undo = hold();
      const undone = doc.undo();
      const second = send([deletion("bd_a", 4)]);
      const answer = hold();
      undo();
      await undone;
      // The board has another revision, and the same content.
      theirs(redescribe("bd_a", "Theirs", 5));
      theirs(redescribe("bd_a", "", 6));
      answer();
      expect(await second).toMatchObject({ status: "applied" });
      expect(boards.has("bd_a")).toBe(false);
    });

    it.each<[string, (rev: number) => Command]>([
      ["deletes", (rev) => deletion("bd_a", rev)],
      ["changes", (rev) => rename("bd_a", "Mine too", rev)],
    ])(
      "%s what the step that it waits for put back, over a batch of a form from before what another session changed, which the page showed since",
      async (_, change) => {
        const { doc, hold, theirs, send, boards } = await live();
        const refuse = hold();
        const described = send([redescribe("bd_a", "Mine", 3)]);
        theirs(redescribe("bd_a", "Theirs", 3));
        refuse();
        expect(await described).toBeInstanceOf(ConflictError);
        const answer = hold();
        const first = send(
          [rename("bd_a", "Mine", 3)],
          [{ id: "bd_a", name: "Harbour" }],
        );
        const undone = doc.undo();
        const second = send([change(4)]);
        answer();
        expect(await first).toMatchObject({ status: "applied" });
        await expect(undone).resolves.toBe(true);
        expect(await second).toMatchObject({ status: "applied" });
        expect(boards.get("bd_a")?.name).not.toBe("Harbour");
      },
    );

    it("is refused for a place that the page's own move to the end hid, though what moved since gives that move another", async () => {
      const { doc, hold, theirs, send, boards } = await live();
      const move = (id: string, rev: number, order?: string): Command => ({
        type: "board.move",
        payload: order === undefined ? { id } : { id, order },
        expected_rev: { [id]: rev },
      });
      const answer = hold();
      const first = send([move("bd_a", 3)]);
      const undone = doc.undo();
      theirs(move("bd_a", 3, "C"));
      const second = send([move("bd_a", 4, "H")]);
      theirs(move("bd_b", 3, "k"));
      answer();
      expect(await first).toBeInstanceOf(ConflictError);
      await undone;
      expect(await second).toBeInstanceOf(ConflictError);
      expect(boards.get("bd_a")).toMatchObject({ order: "C", rev: 4 });
    });

    it("is refused so where it names what it puts back in capitals", async () => {
      const id = encodeId("board", new Uint8Array(16).fill(0x7a));
      const { doc, hold, theirs, send, boards } = await live([id]);
      const answer = hold();
      const first = send([rename(id, "Mine", 3)]);
      const undone = doc.undo();
      theirs(rename(id, "Theirs", 3));
      const second = send([rename(id.toUpperCase(), "Harbour", 4)]);
      answer();
      expect(await first).toBeInstanceOf(ConflictError);
      await undone;
      expect(await second).toBeInstanceOf(ConflictError);
      expect(boards.get(id)).toMatchObject({ name: "Theirs", rev: 4 });
    });

    it("is not refused for what the page's own batch before it, which waits too, changed, where another session changed something else", async () => {
      const { doc, hold, theirs, send, boards } = await live();
      await send([rename("bd_b", "Lit", 3)]);
      const undo = hold();
      const undone = doc.undo();
      const first = send([rename("bd_a", "Mine", 3)]);
      const second = send([rename("bd_a", "Mine too", 3)]);
      theirs(redescribe("bd_a", "Theirs", 3));
      undo();
      await undone;
      expect(await first).toMatchObject({ status: "applied" });
      expect(await second).toMatchObject({ status: "applied" });
      expect(boards.get("bd_a")).toMatchObject({
        name: "Mine too",
        description: "Theirs",
      });
    });

    it("is refused for what one of an older form that waits too hid, once that was refused before it was sent", async () => {
      const { doc, hold, theirs, send, boards } = await live();
      await send([rename("bd_b", "Lit", 3)]);
      const answer = hold();
      const first = send([rename("bd_a", "Mine", 3)]);
      theirs(rename("bd_a", "Theirs", 3));
      // The form opens while the page shows the first batch.
      const form = [{ id: "bd_a", rev: 4, name: "Mine" }];
      answer();
      expect(await first).toBeInstanceOf(ConflictError);
      const undo = hold();
      const undone = doc.undo();
      const second = send([rename("bd_a", "Mine too", 4)], form);
      const redone = doc.redo();
      const third = send([rename("bd_a", "Mine still", 4)]);
      undo();
      await undone;
      expect(await second).toBeInstanceOf(ConflictError);
      await redone;
      expect(await third).toBeInstanceOf(ConflictError);
      expect(boards.get("bd_a")).toMatchObject({ name: "Theirs", rev: 4 });
    });

    it("is not refused for what a batch of the page's own changed, of a form from before that, or of what waits on top of it", async () => {
      const { doc, hold, theirs, send, boards } = await live();
      await send([rename("bd_a", "Mine", 3)]);
      await send([rename("bd_b", "Lit", 3)]);
      theirs(redescribe("bd_a", "Theirs", 4));
      const undo = hold();
      const undone = doc.undo();
      const second = send([rename("bd_a", "Mine too", 3)]);
      const third = send([rename("bd_a", "Mine still", 5)]);
      undo();
      await undone;
      expect(await second).toMatchObject({ status: "applied" });
      expect(await third).toMatchObject({ status: "applied" });
      expect(boards.get("bd_a")).toMatchObject({
        name: "Mine still",
        description: "Theirs",
      });
    });

    it("is refused for what another session changed alone, not for what a batch of the page's own before it did", async () => {
      const { doc, hold, theirs, send } = await live();
      const answer = hold();
      const first = send([rename("bd_a", "Mine", 3)]);
      const undone = doc.undo();
      theirs(rename("bd_a", "Theirs", 3));
      const second = send([redescribe("bd_a", "Mine", 4)]);
      const third = send([
        rename("bd_a", "Mine too", 4),
        redescribe("bd_a", "Mine too", 4),
      ]);
      answer();
      expect(await first).toBeInstanceOf(ConflictError);
      await undone;
      expect(await second).toMatchObject({ status: "applied" });
      const error = await third;
      expect(error).toBeInstanceOf(ConflictError);
      expect((error as ConflictError).overlaps[0].fields).toEqual([
        { field: "name", mine: "Mine too", theirs: "Theirs" },
      ]);
    });

    it("is refused for what one that waits too hid, once that was refused before it was sent", async () => {
      const { doc, hold, theirs, send, boards } = await live();
      await send([rename("bd_b", "Lit", 3)]);
      const answer = hold();
      const first = send([rename("bd_a", "Mine", 3)]);
      const undone = doc.undo();
      theirs(rename("bd_a", "Theirs", 3));
      const second = send([rename("bd_a", "Mine too", 4)]);
      const undo = hold();
      answer();
      expect(await first).toBeInstanceOf(ConflictError);
      // The undo of the change of bd_b is under way, and the redo comes
      // after the second batch, and before the third.
      const redone = doc.redo();
      expect(shown(doc, "bd_a")).toMatchObject({ name: "Mine too", rev: 4 });
      const third = send([rename("bd_a", "Mine still", 4)]);
      undo();
      await undone;
      expect(await second).toBeInstanceOf(ConflictError);
      await redone;
      expect(await third).toBeInstanceOf(ConflictError);
      expect(boards.get("bd_a")).toMatchObject({ name: "Theirs", rev: 4 });
    });

    it("is sent as it was made where it changes nothing that those hid, whatever becomes of them", async () => {
      const { doc, hold, theirs, send, expected } = await live();
      const answer = hold();
      const first = send([rename("bd_a", "Mine", 3)]);
      const undone = doc.undo();
      theirs(rename("bd_a", "Theirs", 3));
      const second = send([
        rename("bd_a", "Mine too", 4),
        redescribe("bd_a", "Mine", 4),
      ]);
      const third = send([redescribe("bd_a", "Mine too", 4)]);
      answer();
      expect(await first).toBeInstanceOf(ConflictError);
      await undone;
      expect(await second).toBeInstanceOf(ConflictError);
      expect(await third).toMatchObject({ status: "applied" });
      expect(expected("bd_a")).toEqual([3, 3, 4]);
      expect(shown(doc, "bd_a")).toMatchObject({
        name: "Theirs",
        description: "Mine too",
        rev: 5,
      });
    });

    it("is not refused for what the page's own batches changed under one that waits too", async () => {
      const { doc, hold, theirs, send, boards } = await live();
      const answer = hold();
      const first = send([rename("bd_a", "Mine", 3)]);
      const undone = doc.undo();
      const second = send([rename("bd_a", "Mine too", 3)]);
      theirs(redescribe("bd_a", "Theirs", 3));
      const third = send([rename("bd_a", "Mine still", 4)]);
      answer();
      expect(await first).toMatchObject({ status: "applied" });
      await undone;
      expect(await second).toMatchObject({ status: "applied" });
      expect(await third).toMatchObject({ status: "applied" });
      expect(boards.get("bd_a")).toMatchObject({
        name: "Mine still",
        description: "Theirs",
      });
    });
  });

  it("undoes the page's batch that was under way when it was asked for, once its answer has joined the history, rather than the step before it, over it", async () => {
    const night = Promise.withResolvers<CommandResultBody>();
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        night.promise,
        applied(4, [{ id: "bd_a", rev: 6 }], [renameBack("bd_a", "Night", 6)]),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Dusk", 3)]);
    const sent = doc.send([rename("bd_a", "Night", 4)]);
    await vi.waitFor(() => expect(server.batches).toHaveLength(2));
    const undone = doc.undo();
    night.resolve(
      applied(3, [{ id: "bd_a", rev: 5 }], [renameBack("bd_a", "Dusk", 5)]),
    );
    await sent;
    await expect(undone).resolves.toBe(true);
    expect(server.batches[2]).toEqual([
      { ...renameBack("bd_a", "Dusk", 5), command_id: expect.any(String) },
    ]);
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Dusk", rev: 6 });
    expect(doc.store.getState()).toMatchObject({ undoable: 1, redoable: 1 });
  });

  it("undoes the step that was the latest once the page's batches before it have joined the history, and sends a batch that the page made once the undo was asked for after it, moved past what the undo left, rather than undo that batch, which the user did not ask to undo", async () => {
    const night = Promise.withResolvers<CommandResultBody>();
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        night.promise,
        applied(4, [{ id: "bd_a", rev: 6 }], [renameBack("bd_a", "Night", 6)]),
        applied(5, [{ id: "bd_a", rev: 7 }], [renameBack("bd_a", "Dusk", 7)]),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Dusk", 3)]);
    const nightSent = doc.send([rename("bd_a", "Night", 4)]);
    await vi.waitFor(() => expect(server.batches).toHaveLength(2));
    const undone = doc.undo();
    // A change made once the undo was asked for, while it waits, of what
    // the page showed then.
    const dawnSent = doc.send([rename("bd_a", "Dawn", 4)]);
    night.resolve(
      applied(3, [{ id: "bd_a", rev: 5 }], [renameBack("bd_a", "Dusk", 5)]),
    );
    await nightSent;
    await expect(undone).resolves.toBe(true);
    await dawnSent;
    expect(server.batches[2]).toEqual([
      { ...renameBack("bd_a", "Dusk", 5), command_id: expect.any(String) },
    ]);
    // What the change expects is moved past the page's own batches that
    // applied on top of what it expected: the one under way, and the undo.
    expect(server.batches[3]).toEqual([
      { ...rename("bd_a", "Dawn", 6), command_id: expect.any(String) },
    ]);
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Dawn", rev: 7 });
    expect(doc.store.getState()).toMatchObject({ undoable: 2, redoable: 0 });
  });

  it("sends what was asked for while a step of the history was under way in the order that it was asked for, the page's batches among the steps", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        applied(
          3,
          [{ id: "bd_a", rev: 5 }],
          [renameBack("bd_a", "Harbour at night", 5)],
        ),
        applied(
          4,
          [{ id: "bd_b", rev: 4 }],
          [renameBack("bd_b", "Lighthouse", 4)],
        ),
        applied(
          5,
          [{ id: "bd_b", rev: 5 }],
          [renameBack("bd_b", "Old light", 5)],
        ),
        applied(
          6,
          [{ id: "bd_b", rev: 6 }],
          [renameBack("bd_b", "Lighthouse", 6)],
        ),
        applied(
          7,
          [{ id: "bd_a", rev: 6 }],
          [renameBack("bd_a", "Harbour", 6)],
        ),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    // An undo, a change, and then a redo, which the change has ended.
    const undone = doc.undo();
    const sent = doc.send([rename("bd_b", "Old light", 3)]);
    const redone = doc.redo();
    await expect(undone).resolves.toBe(true);
    await sent;
    await expect(redone).resolves.toBe(false);
    expect(server.batches.map((b) => b[0].payload)).toEqual([
      { id: "bd_a", name: "Harbour at night" },
      { id: "bd_a", name: "Harbour" },
      { id: "bd_b", name: "Old light" },
    ]);
    // A redo, and then a change, which waits for it.
    await doc.undo();
    const redoneAgain = doc.redo();
    const sentAgain = doc.send([rename("bd_a", "Dusk", 5)]);
    await expect(redoneAgain).resolves.toBe(true);
    await sentAgain;
    expect(server.batches.slice(3).map((b) => b[0].payload)).toEqual([
      { id: "bd_b", name: "Lighthouse" },
      { id: "bd_b", name: "Old light" },
      { id: "bd_a", name: "Dusk" },
    ]);
  });

  it("sends a redo asked for while an undo is under way once the undo has settled, rather than settle as the undo", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        applied(
          3,
          [{ id: "bd_a", rev: 5 }],
          [renameBack("bd_a", "Harbour at night", 5)],
        ),
        applied(
          4,
          [{ id: "bd_a", rev: 6 }],
          [renameBack("bd_a", "Harbour", 6)],
        ),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    const undone = doc.undo();
    const redone = doc.redo();
    await expect(undone).resolves.toBe(true);
    await expect(redone).resolves.toBe(true);
    expect(server.batches[2][0]).toMatchObject({
      payload: { id: "bd_a", name: "Harbour at night" },
      expected_rev: { bd_a: 5 },
    });
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at night",
      rev: 6,
    });
  });

  it("sends no redo, and resolves with none, once a change of the page's that was under way when it was asked for has ended what could be redone", async () => {
    const lighthouse = Promise.withResolvers<CommandResultBody>();
    const server = serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        applied(
          3,
          [{ id: "bd_a", rev: 5 }],
          [renameBack("bd_a", "Harbour at night", 5)],
        ),
        lighthouse.promise,
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    await doc.undo();
    const sent = doc.send([rename("bd_b", "Old light", 3)]);
    await vi.waitFor(() => expect(server.batches).toHaveLength(3));
    const redone = doc.redo();
    lighthouse.resolve(
      applied(
        4,
        [{ id: "bd_b", rev: 4 }],
        [renameBack("bd_b", "Lighthouse", 4)],
      ),
    );
    await sent;
    await expect(redone).resolves.toBe(false);
    expect(server.batches).toHaveLength(3);
    expect(doc.store.getState()).toMatchObject({
      undoable: 1,
      redoable: 0,
      stepping: false,
    });
  });

  it("settles an undo asked for while another is under way as that one, as once it is refused", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        conflict(board("bd_a", "Old harbour", 5), 4),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    const first = doc.undo();
    const second = doc.undo();
    await expect(first).rejects.toBeInstanceOf(ConflictError);
    await expect(second).rejects.toBeInstanceOf(ConflictError);
    expect(server.batches).toHaveLength(2);
  });
});

/**
 * Answers the reads of the tree, and batches of one rename of bd_a each, as
 * the server applies them: each is the project's next seq, and leaves the
 * board at its next revision, with the undo that renames it back.
 */
function renamingServer() {
  const state = { name: "Harbour", rev: 3, seq: testProject.seq };
  const server = serve({
    getProject: () => ({ ...testProject, seq: state.seq }),
    listFolders: () => page([]),
    listBoards: () => page([board("bd_a", state.name, state.rev)]),
    applyCommands: ({ body }) => {
      const [command] = body?.commands ?? [];
      if (command?.type !== "board.rename") {
        throw new Error("unexpected batch");
      }
      const was = state.name;
      state.name = command.payload.name;
      state.rev++;
      state.seq++;
      return applied(
        state.seq,
        [{ id: "bd_a", rev: state.rev }],
        [renameBack("bd_a", was, state.rev)],
      );
    },
  });
  return { ...server, state };
}

describe("the undo history over a reload", () => {
  // Verifies: FR-EDIT-08/AC3
  it("keeps at least the last 50 steps over a reload, and undoes the latest first", async () => {
    const server = renamingServer();
    const before = await open();
    for (let i = 1; i <= 60; i++) {
      await before.doc.send([rename("bd_a", `Name ${i}`, server.state.rev)]);
    }
    before.doc.dispose();
    const { doc } = await open();
    expect(doc.store.getState().undoable).toBeGreaterThanOrEqual(50);
    await doc.undo();
    await doc.undo();
    expect(server.batches.slice(-2)).toEqual([
      [
        {
          ...renameBack("bd_a", "Name 59", 63),
          command_id: expect.any(String),
        },
      ],
      // What the second step expects is moved to what the first left.
      [
        {
          ...renameBack("bd_a", "Name 58", 64),
          command_id: expect.any(String),
        },
      ],
    ]);
    expect(shown(doc, "bd_a")?.name).toBe("Name 58");
  });

  it("counts each change of its steps, which how many there are does not tell once it holds as many as it keeps", async () => {
    const server = renamingServer();
    const { doc } = await open();
    for (let i = 1; i <= depth; i++) {
      await doc.send([rename("bd_a", `Name ${i}`, server.state.rev)]);
    }
    const full = doc.store.getState();
    expect(full).toMatchObject({ undoable: depth, redoable: 0 });
    await doc.send([rename("bd_a", "One more", server.state.rev)]);
    const after = doc.store.getState();
    expect(after).toMatchObject({ undoable: depth, redoable: 0 });
    expect(after.historyVersion).toBeGreaterThan(full.historyVersion);
  });

  it("keeps the latest steps that fit in a full storage, leaving out the oldest, rather than fail", async () => {
    const limit = 1_000;
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (value.length > limit) {
        throw new DOMException("The quota is exceeded.", "QuotaExceededError");
      }
      setItem.call(this, key, value);
    });
    const server = renamingServer();
    const before = await open();
    for (let i = 1; i <= 20; i++) {
      await before.doc.send([rename("bd_a", `Name ${i}`, server.state.rev)]);
    }
    expect(before.doc.store.getState().undoable).toBe(20);
    const kept = window.sessionStorage.getItem(
      historyKey(testSession.user_id, testProject.id),
    );
    expect(kept?.length).toBeLessThanOrEqual(limit);
    before.doc.dispose();
    const { doc } = await open();
    const { undoable } = doc.store.getState();
    expect(undoable).toBeGreaterThan(0);
    expect(undoable).toBeLessThan(20);
    await doc.undo();
    expect(server.batches.at(-1)).toEqual([
      { ...renameBack("bd_a", "Name 19", 23), command_id: expect.any(String) },
    ]);
  });

  it("writes a history that stays full twice for each change, from as many steps left out as the write before, rather than halve its way there anew", async () => {
    const limit = 1_000;
    const setItem = Storage.prototype.setItem;
    const writes = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(function (this: Storage, key: string, value: string) {
        if (value.length > limit) {
          throw new DOMException(
            "The quota is exceeded.",
            "QuotaExceededError",
          );
        }
        setItem.call(this, key, value);
      });
    const key = historyKey(testSession.user_id, testProject.id);
    const written = () => writes.mock.calls.filter(([k]) => k === key).length;
    const server = renamingServer();
    const { doc } = await open();
    for (let i = 10; i <= 30; i++) {
      await doc.send([rename("bd_a", `Name ${i}`, server.state.rev)]);
    }
    await flush();
    const before = written();
    await doc.send([rename("bd_a", "Name 31", server.state.rev)]);
    await flush();
    expect(written() - before).toBe(2);
    const kept = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
    expect(kept.undo.length).toBeGreaterThan(0);
    expect(kept.undo.at(-1).commands[0].payload.name).toBe("Name 30");
  });

  it("is taken out of the tab's storage, with every other history, once the page is signed out", async () => {
    serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () =>
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const log = createErrorLog();
    const queryClient = createQueryClient(log);
    queryClient.setQueryData(sessionQuery.queryKey, testSession);
    const documents = new Documents({
      queryClient,
      log,
      storage: window.sessionStorage,
    });
    onTestFinished(() => documents.close());
    const doc = documents.get(testProject.id);
    await doc.ready;
    await doc.load("tree");
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    const key = historyKey(testSession.user_id, testProject.id);
    const other = historyKey(testSession.user_id, "prj_other");
    expect(window.sessionStorage.getItem(key)).not.toBeNull();
    window.sessionStorage.setItem(other, "{}");
    window.sessionStorage.setItem("storycreep.workspace", "ws_studio");
    queryClient.setQueryData(sessionQuery.queryKey, null);
    await vi.waitFor(() =>
      expect(window.sessionStorage.getItem(key)).toBeNull(),
    );
    expect(window.sessionStorage.getItem(other)).toBeNull();
    expect(window.sessionStorage.getItem("storycreep.workspace")).toBe(
      "ws_studio",
    );
  });

  it("is taken out of the tab's storage once the page finds itself signed out as it loads, as once the session ended while the tab reloaded", async () => {
    const key = historyKey(testSession.user_id, testProject.id);
    window.sessionStorage.setItem(key, "{}");
    const log = createErrorLog();
    const queryClient = createQueryClient(log);
    const documents = new Documents({
      queryClient,
      log,
      storage: window.sessionStorage,
    });
    onTestFinished(() => documents.close());
    // The page's first answer of its session: it has none.
    queryClient.setQueryData(sessionQuery.queryKey, null);
    await vi.waitFor(() =>
      expect(window.sessionStorage.getItem(key)).toBeNull(),
    );
  });

  it("is not written to the tab's storage again by the answer to a batch that comes once the page is signed out", async () => {
    const answer = Promise.withResolvers<CommandResultBody>();
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () => answer.promise,
    });
    const log = createErrorLog();
    const queryClient = createQueryClient(log);
    queryClient.setQueryData(sessionQuery.queryKey, testSession);
    const documents = new Documents({
      queryClient,
      log,
      storage: window.sessionStorage,
    });
    onTestFinished(() => documents.close());
    const doc = documents.get(testProject.id);
    await doc.ready;
    await doc.load("tree");
    const sent = doc.send([rename("bd_a", "Harbour at night", 3)]);
    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    queryClient.setQueryData(sessionQuery.queryKey, null);
    answer.resolve(
      applied(2, [{ id: "bd_a", rev: 4 }], [renameBack("bd_a", "Harbour", 4)]),
    );
    await sent;
    expect(
      window.sessionStorage.getItem(
        historyKey(testSession.user_id, testProject.id),
      ),
    ).toBeNull();
  });

  it("writes a full storage a few times for each change, rather than once for each step that it leaves out", async () => {
    const limit = 1_000;
    let writes = 0;
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      writes++;
      if (value.length > limit) {
        throw new DOMException("The quota is exceeded.", "QuotaExceededError");
      }
      setItem.call(this, key, value);
    });
    const server = renamingServer();
    const { doc } = await open();
    for (let i = 1; i <= 100; i++) {
      await doc.send([rename("bd_a", `Name ${i}`, server.state.rev)]);
    }
    writes = 0;
    await doc.send([rename("bd_a", "Name 101", server.state.rev)]);
    // Leaving out one step at a time, of the 101 that do not fit, would
    // write the history some 90 times for each time that it keeps it.
    expect(writes).toBeGreaterThan(0);
    expect(writes).toBeLessThan(30);
    expect(doc.store.getState().undoable).toBe(101);
  });

  it("writes the history once for each batch that joins it, and for each step that applies, rather than once for each of what that does to it", async () => {
    const server = renamingServer();
    const { doc } = await open();
    await doc.send([rename("bd_a", "Name 1", server.state.rev)]);
    const key = historyKey(testSession.user_id, testProject.id);
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const writes = () => setItem.mock.calls.filter(([k]) => k === key).length;
    await doc.send([rename("bd_a", "Name 2", server.state.rev)]);
    expect(writes()).toBe(1);
    setItem.mockClear();
    await doc.undo();
    expect(writes()).toBe(1);
    expect(doc.store.getState()).toMatchObject({ undoable: 1, redoable: 1 });
  });

  it("serialises each step once, rather than the whole history each time that it writes it", async () => {
    const server = renamingServer();
    const { doc } = await open();
    for (let i = 1; i <= 20; i++) {
      await doc.send([rename("bd_a", `Name ${i}`, server.state.rev)]);
    }
    const stringify = vi.spyOn(JSON, "stringify");
    await doc.send([rename("bd_a", "Name 21", server.state.rev)]);
    const serialised = stringify.mock.results.reduce(
      (n, result) =>
        n + (typeof result.value === "string" ? result.value.length : 0),
      0,
    );
    stringify.mockRestore();
    const kept =
      window.sessionStorage.getItem(
        historyKey(testSession.user_id, testProject.id),
      ) ?? "";
    expect(doc.store.getState().undoable).toBe(21);
    expect(serialised).toBeLessThan(kept.length / 4);
  });

  it("serialises again only the steps that an undo moves, rather than every step of the history", async () => {
    const server = renamingServer();
    const { doc } = await open();
    for (let i = 1; i <= 20; i++) {
      await doc.send([rename("bd_a", `Name ${i}`, server.state.rev)]);
    }
    const stringify = vi.spyOn(JSON, "stringify");
    await doc.undo();
    const serialised = stringify.mock.results.reduce(
      (n, result) =>
        n + (typeof result.value === "string" ? result.value.length : 0),
      0,
    );
    stringify.mockRestore();
    const kept =
      window.sessionStorage.getItem(
        historyKey(testSession.user_id, testProject.id),
      ) ?? "";
    expect(doc.store.getState()).toMatchObject({ undoable: 19, redoable: 1 });
    expect(serialised).toBeLessThan(kept.length / 4);
  });

  const step = { commands: [renameBack("bd_a", "Harbour", 4)], seqs: [2] };
  it.each<[string, unknown]>([
    ["without its steps to undo", { v: 1, redo: [], captured: {} }],
    [
      "with a seq that is no number",
      { v: 1, undo: [{ ...step, seqs: ["2"] }], redo: [], captured: {} },
    ],
    [
      "with a command that expects nothing",
      {
        v: 1,
        undo: [{ ...step, commands: [{ type: "board.rename", payload: {} }] }],
        redo: [],
        captured: {},
      },
    ],
    [
      "with a capture of no seq",
      { v: 1, undo: [step], redo: [], captured: { two: { bd_a: 3 } } },
    ],
    [
      "with a capture of no revision",
      { v: 1, undo: [step], redo: [], captured: { 2: { bd_a: "3" } } },
    ],
    [
      "with its captures in a list",
      { v: 1, undo: [step], redo: [], captured: [{ bd_a: 3 }] },
    ],
  ])(
    "is none where what the tab's storage holds of it cannot be read, as a history %s, rather than a part of one",
    async (_, saved) => {
      serve(tree([board("bd_a", "Harbour")]));
      // The project is as of a seq past the step's batch, which the server
      // has, so that nothing but the history itself takes the step out.
      committed(5);
      window.sessionStorage.setItem(
        historyKey(testSession.user_id, testProject.id),
        JSON.stringify(saved),
      );
      const { doc } = await open();
      expect(doc.store.getState()).toMatchObject({ undoable: 0, redoable: 0 });
    },
  );

  it("is read where what the tab's storage holds of it is as the history writes it", async () => {
    serve(tree([board("bd_a", "Harbour")]));
    committed(5);
    window.sessionStorage.setItem(
      historyKey(testSession.user_id, testProject.id),
      JSON.stringify({
        v: 1,
        undo: [step],
        redo: [],
        captured: { 2: { bd_a: 3, bd_b: null } },
      }),
    );
    const { doc } = await open();
    expect(doc.store.getState()).toMatchObject({ undoable: 1, redoable: 0 });
  });
});

describe("what the document reads while operations come", () => {
  // Verifies: FR-OFF-05/AC1
  it("reads the project's mutes, keeps one that an operation changed as they were read as it left it, and reads them again for who made it", async () => {
    const first = Promise.withResolvers<unknown>();
    const second = Promise.withResolvers<unknown>();
    const mute = (reason: string, by?: string) => ({
      entity_type: "node",
      entity_id: "nd_a",
      code: "dead_end",
      mute: {
        reason,
        muted_at: time,
        ...(by === undefined ? {} : { muted_by: by }),
      },
    });
    let reads = 0;
    serve({
      ...tree([board("bd_a", "Harbour")]),
      listValidationMutes: () =>
        ++reads === 1 ? first.promise : second.promise,
    });
    const { doc, deliver } = await open();
    const loaded = doc.load("mutes");
    await vi.waitFor(() => expect(reads).toBe(1));
    // Another session mutes the finding again, with another reason, as the
    // first read is under way, which the server answers as it was before.
    deliver(
      2,
      [
        {
          type: "validation.mute",
          payload: { entity_id: "nd_a", code: "dead_end", reason: "New" },
        },
      ],
      [{ id: "nd_a", rev: 4 }],
    );
    expect(doc.doc.mutes.get("nd_a:dead_end")).toEqual(mute("New"));
    // The operation has the mutes read again, for who made the mute, which
    // the server answers before the first read: the first, which may have
    // read the mute before the operation or after, keeps it as it is.
    await vi.waitFor(() => expect(reads).toBe(2));
    second.resolve(page([mute("New", "usr_o")]));
    await vi.waitFor(() =>
      expect(doc.doc.mutes.get("nd_a:dead_end")).toEqual(mute("New", "usr_o")),
    );
    first.resolve(page([mute("Old", "usr_o")]));
    await loaded;
    expect(doc.hasRead("mutes")).toBe(true);
    expect(doc.doc.mutes.get("nd_a:dead_end")).toEqual(mute("New", "usr_o"));
    expect(reads).toBe(2);
  });

  it("keeps out a mute that an operation unmuted as the first read of the mutes was under way, which the read found before it", async () => {
    const read = Promise.withResolvers<unknown>();
    let reads = 0;
    serve({
      ...tree([board("bd_a", "Harbour")]),
      listValidationMutes: () => {
        reads++;
        return read.promise;
      },
    });
    const { doc, deliver } = await open();
    const loaded = doc.load("mutes");
    await vi.waitFor(() => expect(reads).toBe(1));
    // Another session unmutes the finding as the read is under way, which
    // the server answers as it was before: the document holds no mute of
    // it yet, which the unmute takes out.
    deliver(
      2,
      [
        {
          type: "validation.unmute",
          payload: { entity_id: "nd_a", code: "dead_end" },
        },
      ],
      [{ id: "nd_a", rev: 4 }],
    );
    read.resolve(
      page([
        {
          entity_type: "node",
          entity_id: "nd_a",
          code: "dead_end",
          mute: { reason: "Old", muted_at: time, muted_by: "usr_o" },
        },
      ]),
    );
    await loaded;
    expect(doc.hasRead("mutes")).toBe(true);
    expect(doc.doc.mutes.size).toBe(0);
    expect(reads).toBe(1);
  });

  it("reads a part that a page asks for while the project is read anew with the others", async () => {
    const project = Promise.withResolvers<unknown>();
    let projectReads = 0;
    serve({
      getProject: () => (++projectReads === 2 ? project.promise : testProject),
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", "Harbour")]),
      listVariables: () => page([variable("var_met")]),
    });
    const { doc, deliver } = await open();
    // A gap, after which the document reads the project anew.
    deliver(3, [], [{ id: "bd_a", rev: 3 }]);
    await vi.waitFor(() => expect(projectReads).toBe(2));
    const loaded = doc.load("variables");
    await flush();
    project.resolve(testProject);
    await loaded;
    await vi.waitFor(() => expect(doc.doc.seq).toBe(3));
    expect(doc.holds("variables")).toBe(true);
    expect([...doc.store.getState().view.variables.keys()]).toEqual([
      "var_met",
    ]);
  });

  it("holds a board's part no longer once the board went to the trash, and reads it anew once asked for again", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      getBoard: () => board("bd_a", "Harbour", 5),
      listBoardNodes: () => page([node("nd_a", "bd_a")]),
      listBoardConnections: () => page([]),
      listBoardAnnotations: () => page([]),
    });
    const { doc, realtime } = await open();
    await doc.load("board:bd_a");
    expect(doc.store.getState().view.nodes.has("nd_a")).toBe(true);
    realtime.send(
      testProject.id,
      [{ type: "board.delete", payload: { id: "bd_a" } }],
      [{ id: "bd_a", rev: 4 }],
    );
    expect(doc.holds("board:bd_a")).toBe(false);
    expect(doc.store.getState().view.nodes.size).toBe(0);
    realtime.send(
      testProject.id,
      [{ type: "board.restore", payload: { id: "bd_a" } }],
      [{ id: "bd_a", rev: 5 }],
    );
    await vi.waitFor(() => expect(shown(doc, "bd_a")?.rev).toBe(5));
    await doc.load("board:bd_a");
    expect(server.calls("listBoardNodes")).toHaveLength(2);
    expect(doc.store.getState().view.nodes.has("nd_a")).toBe(true);
  });

  it("reads a part again whole, rather than each of its entities by its own read, once an operation leaves many of them to read", async () => {
    const nodes = Array.from({ length: 25 }, (_, i) => node(`nd_${i}`, "bd_a"));
    let rev = 3;
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      listBoardNodes: () => page(nodes.map((n) => ({ ...n, rev }))),
      listBoardConnections: () => page([]),
      listBoardAnnotations: () => page([]),
    });
    const { doc, realtime } = await open();
    await doc.load("board:bd_a");
    rev = 4;
    // A variable's rename, which compiles anew the expressions of the
    // board's nodes that name it.
    realtime.send(
      testProject.id,
      [{ type: "variable.rename", payload: { id: "var_met", key: "met" } }],
      [{ id: "var_met", rev: 2 }, ...nodes.map((n) => ({ id: n.id, rev: 4 }))],
    );
    await vi.waitFor(() => expect(doc.doc.nodes.get("nd_24")?.rev).toBe(4));
    expect(server.calls("listBoardNodes")).toHaveLength(2);
    expect(server.calls("getNode")).toHaveLength(0);
  });

  it("keeps a folder that an operation put in while the folders were read, which their list did not hold", async () => {
    const folders = Promise.withResolvers<unknown>();
    let folderReads = 0;
    serve({
      getProject: () => testProject,
      listFolders: () => (++folderReads === 2 ? folders.promise : page([])),
      listBoards: () => page([]),
    });
    const { doc, realtime } = await open();
    // A folder that came back from the trash, which the document reads.
    realtime.send(
      testProject.id,
      [{ type: "folder.restore", payload: { id: "fld_b" } }],
      [{ id: "fld_b", rev: 2 }],
    );
    await vi.waitFor(() => expect(folderReads).toBe(2));
    realtime.send(
      testProject.id,
      [
        {
          type: "folder.create",
          payload: {
            id: "fld_c",
            kind: "board",
            name: "Act three",
            order: "W",
          },
        },
      ],
      [{ id: "fld_c", rev: 1 }],
    );
    folders.resolve(page([folder("fld_b", "Act two")]));
    await vi.waitFor(() =>
      expect(doc.store.getState().view.folders.has("fld_b")).toBe(true),
    );
    expect(doc.store.getState().view.folders.has("fld_c")).toBe(true);
  });

  it("reads the folders of the part of a folder's kind alone once an operation leaves the folder to read, rather than those of every part", async () => {
    const server = serve({
      ...tree([]),
      listVariables: () => page([]),
      listComponentTypes: () => page([]),
      listComponents: () => page([]),
    });
    const { doc, realtime } = await open();
    await doc.load("variables");
    await doc.load("components");
    const before = server.calls("listFolders").length;
    // A folder created without a key of order, which the server picks.
    realtime.send(
      testProject.id,
      [
        {
          type: "folder.create",
          payload: { id: "fld_c", kind: "board", name: "Act three" },
        },
      ],
      [{ id: "fld_c", rev: 1 }],
    );
    await vi.waitFor(() =>
      expect(server.calls("listFolders").length).toBeGreaterThan(before),
    );
    await flush();
    expect(
      server
        .calls("listFolders")
        .slice(before)
        .map((c) => c.query?.kind),
    ).toEqual(["board"]);
  });

  it("reads again what an operation took to the trash while a part was read for the first time, whose list, answered before, still has it", async () => {
    const listed = Promise.withResolvers<unknown>();
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      listVariables: () => listed.promise,
      getVariable: () => {
        throw refused(404, { code: "not_found" });
      },
    });
    const { doc, realtime } = await open();
    const loaded = doc.load("variables");
    await flush();
    // Another session takes a variable to the trash, which the document does
    // not hold yet, and which its own read finds gone before the list comes.
    realtime.send(
      testProject.id,
      [{ type: "variable.delete", payload: { id: "var_met" } }],
      [{ id: "var_met", rev: 2 }],
    );
    await vi.waitFor(() => expect(server.calls("getVariable")).toHaveLength(1));
    await flush();
    listed.resolve(page([variable("var_met")]));
    await loaded;
    await vi.waitFor(() => expect(server.calls("getVariable")).toHaveLength(2));
    await vi.waitFor(() =>
      expect(doc.store.getState().view.variables.has("var_met")).toBe(false),
    );
  });

  it("resolves a page's reading anew of the project, while the channel is live, once the operations up to the seq that its subscription holds as of have come, rather than at once", async () => {
    const server = serve(tree([board("bd_a", "Harbour")]));
    const { doc, deliver, subscriber } = await open();
    // The socket is back, and the subscription holds as of 3, after which
    // the channel sends the operations after 1.
    subscriber().subscribed(3);
    subscriber().live(true);
    let refreshed = false;
    const refreshing = doc.refresh().then(() => {
      refreshed = true;
    });
    await flush();
    expect(refreshed).toBe(false);
    deliver(
      2,
      [
        {
          type: "board.create",
          payload: { id: "bd_b", name: "Lighthouse", slug: "b", order: "W" },
        },
      ],
      [{ id: "bd_b", rev: 1 }],
    );
    deliver(3, [], []);
    await refreshing;
    expect(shown(doc, "bd_b")).toMatchObject({ name: "Lighthouse" });
    expect(server.calls("getProject")).toHaveLength(1);
  });

  it("leaves no timer of a wait for the operations behind once they have come, as of a page's reading anew of the project while the channel is live, which would hold the document once it is dropped", async () => {
    serve(tree([board("bd_a", "Harbour")]));
    const { doc, realtime, deliver } = await open();
    // The subscription holds as of seq 2, whose operation follows.
    realtime.hold(testProject.id, 2);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const refreshed = doc.refresh();
    expect(vi.getTimerCount()).toBe(1);
    deliver(
      2,
      [
        {
          type: "board.rename",
          payload: { id: "bd_a", name: "Harbour at night" },
        },
      ],
      [{ id: "bd_a", rev: 4 }],
    );
    await refreshed;
    expect(doc.doc.seq).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads the project anew again, later, once it failed to, and applies the operations that came meanwhile once it has", async () => {
    // The wait before it tries again is none.
    vi.spyOn(Math, "random").mockReturnValue(0);
    const read = Promise.withResolvers<unknown>();
    let projectReads = 0;
    serve({
      getProject: () => {
        projectReads++;
        if (projectReads === 2 || projectReads === 3) {
          throw refused(503, { code: "unavailable" });
        }
        return projectReads === 4 ? read.promise : testProject;
      },
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", "Harbour", 6)]),
    });
    const { doc, deliver } = await open();
    deliver(3, [], [{ id: "bd_a", rev: 6 }]);
    // The board is renamed once the project is read anew a third time, which
    // answers as of seq 3.
    await vi.waitFor(() => expect(projectReads).toBe(4));
    deliver(
      4,
      [{ type: "board.rename", payload: { id: "bd_a", name: "Dawn" } }],
      [{ id: "bd_a", rev: 7 }],
    );
    read.resolve({ ...testProject, seq: 3 });
    await vi.waitFor(() => expect(doc.doc.seq).toBe(4));
    expect(projectReads).toBe(4);
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Dawn", rev: 7 });
  });

  it("does not take into the project read anew what a read that began before it answered after, as a board that went meanwhile", async () => {
    const stale = Promise.withResolvers<unknown>();
    let projectReads = 0;
    const server = serve({
      getProject: () =>
        ++projectReads === 1 ? testProject : { ...testProject, seq: 4 },
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", "Harbour")]),
      getBoard: () => stale.promise,
    });
    const { doc, deliver } = await open();
    // An operation that changed a board that the document does not hold,
    // which it reads.
    deliver(2, [], [{ id: "bd_b", rev: 1 }]);
    await vi.waitFor(() => expect(server.calls("getBoard")).toHaveLength(1));
    // A gap, after which the document reads the project anew, which no
    // longer has the board, which went to the trash meanwhile.
    deliver(4, [], []);
    await vi.waitFor(() => expect(doc.doc.seq).toBe(4));
    stale.resolve(board("bd_b", "Lighthouse", 1));
    await flush();
    expect(shown(doc, "bd_b")).toBeUndefined();
  });

  it("reads the parts that it holds a few at a time once it reads the project anew, rather than one after another", async () => {
    const boards = Promise.withResolvers<unknown>();
    let boardReads = 0;
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () =>
        ++boardReads === 2 ? boards.promise : page([board("bd_a", "Harbour")]),
      listVariables: () => page([variable("var_met")]),
    });
    const { doc, deliver } = await open();
    await doc.load("variables");
    deliver(3, [], []);
    // The variables are read while the tree is.
    await vi.waitFor(() =>
      expect(server.calls("listVariables")).toHaveLength(2),
    );
    boards.resolve(page([board("bd_a", "Harbour")]));
    await vi.waitFor(() => expect(doc.doc.seq).toBe(3));
    expect(doc.holds("variables")).toBe(true);
  });

  // Verifies: FR-SNAP-05/AC2
  it("reads the project anew, once, with each part that it holds, once the draft was restored from a release, and undoes a change before the restoration once that is undone", async () => {
    const commandId = "00000000-0000-7000-8000-000000000132";
    // What the server has as of each seq, and its answer to the batch that
    // made it so. The release has the first board, under its name of then,
    // and neither the second nor the variable.
    const both = (name: string, a: number, b: number) => ({
      boards: [board("bd_a", name, a), board("bd_b", "Tower", b)],
      variables: [variable("var_met")],
    });
    let has: { boards: Board[]; variables: Variable[] } = both("Harbour", 3, 5);
    const revs = (a: number, b: number) => [
      { id: "bd_a", rev: a },
      { id: "bd_b", rev: b },
    ];
    const answers = [
      {
        left: both("Harbor", 4, 5),
        answer: applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
      },
      {
        left: { boards: [board("bd_a", "Quay", 5)], variables: [] },
        answer: applied(3, revs(5, 6), [
          {
            type: "draft.revert",
            payload: { command_id: commandId },
            expected_rev: { bd_a: 5, bd_b: 6 },
          },
        ]),
      },
      { left: both("Harbor", 6, 7), answer: applied(4, revs(6, 7)) },
      {
        left: both("Harbour", 7, 7),
        answer: applied(5, [{ id: "bd_a", rev: 7 }]),
      },
    ];
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page(has.boards),
      listVariables: () => page(has.variables),
      listBoardNodes: ({ path }) => {
        if (!has.boards.some((b) => b.id === path?.board_id)) {
          throw refused(404, { code: "not_found" });
        }
        return page([]);
      },
      listBoardConnections: () => page([]),
      listBoardAnnotations: () => page([]),
      applyCommands: () => {
        const next = answers.shift();
        if (next === undefined) {
          throw new Error("unexpected batch");
        }
        has = next.left;
        return next.answer;
      },
    });
    const { doc, realtime } = await open();
    realtime.hold(testProject.id);
    await Promise.all([
      doc.load("variables"),
      doc.load(boardPart("bd_a")),
      doc.load(boardPart("bd_b")),
    ]);
    await doc.send([rename("bd_a", "Harbor", 3)]);
    const reads = server.calls("listBoards").length;
    await doc.send([
      {
        type: "draft.restore",
        payload: {
          snapshot_id: "snap_a",
          draft_hash: `sha256:${"0".repeat(64)}`,
        },
      },
    ]);
    await vi.waitFor(() => expect(doc.doc.boards.size).toBe(1));
    await flush();
    expect(doc.doc.boards.get("bd_a")).toMatchObject({ name: "Quay", rev: 5 });
    expect(doc.doc.variables.size).toBe(0);
    expect(doc.holds(boardPart("bd_a"))).toBe(true);
    expect(doc.holds(boardPart("bd_b"))).toBe(false);
    expect(server.calls("listBoards")).toHaveLength(reads + 1);
    expect(server.calls("getBoard")).toHaveLength(0);

    expect(await doc.undo()).toBe(true);
    expect(server.batches[2][0]).toMatchObject({
      type: "draft.revert",
      payload: { command_id: commandId },
    });
    await vi.waitFor(() => expect(doc.doc.boards.size).toBe(2));
    expect(doc.doc.variables.size).toBe(1);

    // The rename before the restoration expects the board as the undo left
    // it.
    expect(await doc.undo()).toBe(true);
    expect(server.batches[3][0]).toMatchObject({
      type: "board.rename",
      payload: { id: "bd_a", name: "Harbour" },
      expected_rev: { bd_a: 6 },
    });
  });

  it.each([
    { live: true, how: "the channel brings it" },
    { live: false, how: "the project read anew has it" },
  ])(
    "undoes a deletion before a restoration of what was deleted, once the restoration is undone, as $how",
    async ({ live }) => {
      const restore = {
        type: "draft.restore",
        payload: {
          snapshot_id: "snap_a",
          draft_hash: `sha256:${"0".repeat(64)}`,
        },
      } as const;
      const back = (type: string, payload: unknown, rev: number) => ({
        type,
        payload,
        expected_rev: { var_met: rev },
      });
      const revert = {
        command_id: "00000000-0000-7000-8000-000000000132",
      };
      const id = { id: "var_met" };
      // Each batch leaves the variable at the next revision: in the trash,
      // back as the release has it, in the trash again, and back.
      const answers = [
        back("variable.restore", id, 2),
        back("draft.revert", revert, 3),
        back("draft.revert", revert, 4),
        back("variable.delete", id, 5),
      ];
      let rev = 1;
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        listVariables: () => page(rev % 2 === 1 ? [variable("var_met")] : []),
        applyCommands: () => {
          rev++;
          return applied(
            rev,
            [{ id: "var_met", rev }],
            [answers[rev - 2] as UndoCommandBody],
          );
        },
      });
      const { doc, realtime } = await open();
      if (live) {
        realtime.hold(testProject.id);
      }
      await doc.load("variables");
      await doc.send([{ type: "variable.delete", payload: id }]);
      await vi.waitFor(() => expect(doc.doc.variables.size).toBe(0));
      await doc.send([restore]);
      await vi.waitFor(() => expect(doc.doc.variables.size).toBe(1));
      expect(await doc.undo()).toBe(true);
      await vi.waitFor(() => expect(doc.doc.variables.size).toBe(0));
      expect(await doc.undo()).toBe(true);
      expect(server.batches[3]).toMatchObject([
        back("variable.restore", id, 4),
      ]);
    },
  );

  // What the undo brings back, as another member's name of a board, the page
  // shows once it has read the project anew alone.
  it.each([
    { made: "as the undo is under way", early: true },
    { made: "before the page has read what the undo left", early: false },
  ])(
    "writes over nothing that the undo of a restoration brings back with an edit made $made, and sends one of another field again",
    async ({ early }) => {
      const revertId = "00000000-0000-7000-8000-000000000132";
      let has = board("bd_a", "Harbour");
      let seq: number = testProject.seq;
      const undoing = Promise.withResolvers<void>();
      let reading: Promise<void> | undefined;
      const server = serve({
        ...tree([]),
        listBoards: async () => {
          const read = page([has]);
          await reading;
          return read;
        },
        applyCommands: async ({ body }) => {
          const command = body?.commands?.[0] as CommandBody;
          if (command.type === "draft.revert") {
            await undoing.promise;
          }
          const expected = command.expected_rev?.bd_a;
          if (expected !== undefined && expected !== has.rev) {
            throw conflict(has, expected);
          }
          const rev = has.rev + 1;
          has =
            command.type === "draft.restore"
              ? { ...has, name: "Quay", rev }
              : command.type === "draft.revert"
                ? { ...has, name: "Harbour", rev }
                : { ...has, ...(command.payload as object), rev };
          return applied(
            ++seq,
            [{ id: "bd_a", rev }],
            command.type === "draft.restore"
              ? [
                  {
                    type: "draft.revert",
                    payload: { command_id: revertId },
                    expected_rev: { bd_a: rev },
                  },
                ]
              : [],
          );
        },
      });
      const { doc, realtime } = await open();
      realtime.hold(testProject.id);
      await doc.send([
        {
          type: "draft.restore",
          payload: {
            snapshot_id: "snap_a",
            draft_hash: `sha256:${"0".repeat(64)}`,
          },
        },
      ]);
      await vi.waitFor(() => expect(shown(doc, "bd_a")?.name).toBe("Quay"));
      const read = Promise.withResolvers<void>();
      reading = read.promise;
      const undone = doc.undo();
      if (!early) {
        undoing.resolve();
        await undone;
      }
      expect(shown(doc, "bd_a")).toMatchObject({ name: "Quay", rev: 4 });
      const renamed = expect(
        doc.send([rename("bd_a", "The quay", 4)]),
      ).rejects.toBeInstanceOf(ConflictError);
      const described = doc.send([redescribe("bd_a", "Where it starts.", 4)]);
      undoing.resolve();
      await renamed;
      expect(await described).toMatchObject({ status: "applied" });
      read.resolve();
      expect(has).toMatchObject({
        name: "Harbour",
        description: "Where it starts.",
        rev: 6,
      });
      expect(
        server.batches.slice(2).map(([c]) => [c.type, c.expected_rev?.bd_a]),
      ).toEqual([
        ["board.rename", 4],
        ["board.describe", 4],
        ["board.describe", 5],
      ]);
    },
  );

  it("reads the project anew, while the channel is not live, once no answer came to a restoration of the draft, which may have applied", async () => {
    let name = "Harbour";
    serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", name)]),
      applyCommands: () => {
        name = "Quay";
        throw new NetworkError(new TypeError("Failed to fetch"));
      },
    });
    const { doc } = await open();
    await expect(
      doc.send([
        {
          type: "draft.restore",
          payload: {
            snapshot_id: "snap_a",
            draft_hash: `sha256:${"0".repeat(64)}`,
          },
        },
      ]),
    ).rejects.toBeInstanceOf(NetworkError);
    await vi.waitFor(() =>
      expect(shown(doc, "bd_a")).toMatchObject({ name: "Quay" }),
    );
  });

  // Verifies: FR-SNAP-05/AC2
  it("restores the draft again from a release that no answer came to a restoration from, once the draft is as it was then, rather than be answered as the first", async () => {
    const releases = new Map([
      ["snap_a", "Quay"],
      ["snap_b", "Harbour"],
    ]);
    let name = "Harbour";
    let seq: number = testProject.seq;
    const applies = new Map<string, CommandResultBody>();
    serve({
      getProject: () => ({ ...testProject, seq }),
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", name, seq + 2)]),
      // As the server's, which answers a command that it applied as it did.
      applyCommands: ({ body }) => {
        const command = body?.commands?.[0] as CommandBody;
        const before = applies.get(command.command_id);
        if (before !== undefined) {
          return before;
        }
        const { snapshot_id } = command.payload as { snapshot_id: string };
        name = releases.get(snapshot_id) ?? name;
        seq++;
        const answer = applied(seq, [{ id: "bd_a", rev: seq + 2 }]);
        applies.set(command.command_id, answer);
        if (applies.size === 1) {
          throw new NetworkError(new TypeError("Failed to fetch"));
        }
        return answer;
      },
    });
    const { doc } = await open();
    const restore = (release: string, hash: string) =>
      doc.send([
        {
          type: "draft.restore",
          payload: {
            snapshot_id: release,
            draft_hash: `sha256:${hash.repeat(64)}`,
          },
        },
      ]);
    await expect(restore("snap_a", "0")).rejects.toBeInstanceOf(NetworkError);
    await vi.waitFor(() => expect(shown(doc, "bd_a")?.name).toBe("Quay"));
    await restore("snap_b", "1");
    await vi.waitFor(() => expect(shown(doc, "bd_a")?.name).toBe("Harbour"));
    await restore("snap_a", "0");
    await vi.waitFor(() => expect(shown(doc, "bd_a")?.name).toBe("Quay"));
  });

  it("reads no more of the parts that it holds once the read of one failed, as it reads the project anew later", async () => {
    // The wait before it tries again is longer than the test.
    vi.spyOn(Math, "random").mockReturnValue(1);
    const nodes = Promise.withResolvers<void>();
    let treeReads = 0;
    let anew = false;
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => {
        if (++treeReads === 2) {
          throw refused(503, { code: "unavailable" });
        }
        return page([board("bd_a", "Harbour")]);
      },
      listBoardNodes: async () => {
        if (anew) {
          await nodes.promise;
        }
        return page([]);
      },
      listBoardConnections: () => page([]),
      listBoardAnnotations: () => page([]),
    });
    const { doc, deliver } = await open();
    for (let i = 0; i < 7; i++) {
      await doc.load(boardPart(`bd_${i}`));
    }
    anew = true;
    deliver(3, [], []);
    await vi.waitFor(() => expect(treeReads).toBe(2));
    nodes.resolve();
    await flush();
    // The tree and five boards are read at once, and the other two boards
    // are not, once the tree's read failed.
    expect(server.calls("listBoardNodes")).toHaveLength(7 + 5);
    expect(doc.doc.seq).toBe(1);
  });

  it("reads the project anew at once, once its read failed and waits to try again, as a page asks for it", async () => {
    // The wait before it tries again is longer than the test.
    vi.spyOn(Math, "random").mockReturnValue(1);
    let projectReads = 0;
    serve({
      getProject: () => {
        if (++projectReads === 2) {
          throw refused(503, { code: "unavailable" });
        }
        return testProject;
      },
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", "Harbour at night", 4)]),
    });
    const { doc, deliver } = await open();
    deliver(3, [], []);
    await vi.waitFor(() => expect(projectReads).toBe(2));
    await flush();
    await doc.refresh();
    expect(projectReads).toBe(3);
    expect(doc.doc.seq).toBe(3);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at night",
      rev: 4,
    });
  });

  it("rejects a page's reading anew of the project that failed with what it failed with, rather than resolve as though it had read it, and reads it at once once asked again", async () => {
    // The wait before it tries again is longer than the test.
    vi.spyOn(Math, "random").mockReturnValue(1);
    let projectReads = 0;
    serve({
      getProject: () => {
        if (++projectReads === 2) {
          throw refused(503, { code: "unavailable" });
        }
        return testProject;
      },
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", "Harbour")]),
    });
    const { doc } = await open();
    await expect(doc.refresh()).rejects.toMatchObject({ status: 503 });
    await doc.refresh();
    expect(projectReads).toBe(3);
  });

  it("reads again the part alone that a page asks to read anew, while the channel is not live, rather than the project and every part that the session has opened", async () => {
    let boards = [board("bd_a", "Harbour")];
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page(boards),
      listBoardNodes: () => page([]),
      listBoardConnections: () => page([]),
      listBoardAnnotations: () => page([]),
    });
    const { doc } = await open();
    await doc.load("board:bd_a");
    // Another session made a board, which the channel, not live, does not
    // bring.
    boards = [...boards, board("bd_b", "Lighthouse")];
    await doc.refresh("tree");
    expect(shown(doc, "bd_b")).toMatchObject({ name: "Lighthouse" });
    expect(server.calls("listBoards")).toHaveLength(2);
    expect(server.calls("getProject")).toHaveLength(1);
    expect(server.calls("listBoardNodes")).toHaveLength(1);
  });

  it("does not read the project anew once its subscription holds as of a seq that the page's own batch, answered before, has moved the document past", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () => applied(2, [{ id: "bd_a", rev: 4 }]),
    });
    const { doc, subscriber } = await open();
    // The channel sends the subscription, as of seq 1, and the server holds
    // it before the batch commits, whose answer comes first.
    const since = subscriber().since();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(doc.doc.seq).toBe(2);
    subscriber().subscribed(since);
    subscriber().live(true);
    await flush();
    expect(server.calls("getProject")).toHaveLength(1);
  });

  it("forgets the history, and the revisions that the page's own batches moved entities to, once the channel tells that the server's seq went back behind what it had, as of a database restored from an older backup, rather than undo, or send a dialog's batch, over a change made since that took the same revision", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        applied(2, [{ id: "bd_a", rev: 4 }]),
      ),
    });
    const { doc, realtime, resync, subscriber } = await open();
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(doc.store.getState().undoable).toBe(1);
    // The database is restored from a backup of before the rename, at seq
    // 1, which the subscription sent anew from seq 2 is told to read anew.
    expect(subscriber().since()).toBe(2);
    resync(testProject.seq);
    await vi.waitFor(() => expect(server.calls("getProject")).toHaveLength(2));
    await vi.waitFor(() =>
      expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour", rev: 3 }),
    );
    expect(doc.store.getState()).toMatchObject({ undoable: 0, redoable: 0 });
    await expect(doc.undo()).resolves.toBe(false);
    // A dialog that opened before the restore, with the revision that the
    // page's own rename moved the board from, which is the board's again.
    await doc.send([rename("bd_a", "Lighthouse", 3)]);
    expect(server.batches[1][0].expected_rev).toEqual({ bd_a: 3 });
  });

  it("tells the project's read the project as the server has it once a database restored from an older backup took the project's seq back, rather than keep what it read before", async () => {
    serve(tree([]));
    const { queryClient, realtime, resync } = await open();
    const key = projectQuery(testProject.id).queryKey;
    realtime.send(
      testProject.id,
      [{ type: "project.rename", payload: { name: "Lighthouse" } }],
      [{ id: testProject.id, rev: 2 }],
    );
    expect(queryClient.getQueryData(key)).toMatchObject({
      name: "Lighthouse",
      seq: 2,
    });
    // The database is restored from a backup of before the rename, and the
    // subscription sent anew is told to read the project anew as of the seq
    // that it had then.
    restored(testProject.seq);
    resync(testProject.seq);
    await vi.waitFor(() =>
      expect(queryClient.getQueryData(key)).toMatchObject({
        name: "Harbour",
        rev: testProject.rev,
        seq: testProject.seq,
      }),
    );
  });

  it("reads again a part that operations ask to read again while it is read again once more after, rather than once for each", async () => {
    let reads = 0;
    const pending = Promise.withResolvers<unknown>();
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      listBoardNodes: () => {
        reads++;
        return reads === 1
          ? page([])
          : reads === 2
            ? pending.promise
            : page([node("nd_x", "bd_a", 6)]);
      },
      listBoardConnections: () => page([]),
      listBoardAnnotations: () => page([]),
      // The node, which the first read again found as of before the later
      // operations, is read by itself too.
      getNode: () => node("nd_x", "bd_a", 6),
    });
    const { doc, realtime } = await open();
    await doc.load(boardPart("bd_a"));
    // A node that came back from the trash, and back again, and again, as
    // by undo and redo, whose board the document reads again each time.
    for (let rev = 4; rev <= 6; rev++) {
      realtime.send(
        testProject.id,
        [{ type: "node.restore", payload: { id: "nd_x" } }],
        [{ id: "nd_x", rev }],
      );
    }
    await vi.waitFor(() => expect(reads).toBe(2));
    pending.resolve(page([node("nd_x", "bd_a", 4)]));
    await vi.waitFor(() => expect(reads).toBe(3));
    await flush();
    expect(server.calls("listBoardNodes")).toHaveLength(3);
    expect(doc.doc.nodes.has("nd_x")).toBe(true);
  });

  it("reads the types again once an attribute definition came back from the trash, which brings it back in its type", async () => {
    const stamps = {
      created_at: "2026-11-01T10:00:00Z",
      updated_at: "2026-11-01T10:00:00Z",
    };
    const definition = (id: string, rev: number) => ({
      id,
      component_type_id: "ct_a",
      order: id === "atr_a" ? "V" : "W",
      key: id,
      name: id,
      type: "int",
      default: 0,
      runtime: false,
      rev,
      ...stamps,
    });
    let attributes = [definition("atr_a", 1)];
    const server = serve({
      ...tree([]),
      listComponentTypes: () =>
        page([
          {
            id: "ct_a",
            project_id: testProject.id,
            key: "hero",
            name: "Hero",
            icon: "none",
            attributes,
            rev: 1,
            ...stamps,
          },
        ]),
      listComponents: () => page([]),
    });
    const { doc, realtime } = await open();
    await doc.load("components");
    attributes = [definition("atr_a", 1), definition("atr_b", 3)];
    realtime.send(
      testProject.id,
      [{ type: "attribute.restore", payload: { id: "atr_b" } }],
      [{ id: "atr_b", rev: 3 }],
    );
    await vi.waitFor(() =>
      expect(
        doc.doc.componentTypes.get("ct_a")?.attributes.map((a) => a.id),
      ).toEqual(["atr_a", "atr_b"]),
    );
    expect(server.calls("listComponentTypes")).toHaveLength(2);
  });

  it("reads the project anew again once a resync_required came while it read it, of a seq past what it read", async () => {
    const read = Promise.withResolvers<unknown>();
    let projectReads = 0;
    serve({
      getProject: () => {
        projectReads++;
        if (projectReads === 2) {
          return read.promise;
        }
        return { ...testProject, seq: projectReads === 1 ? 1 : 5 };
      },
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", "Harbour")]),
    });
    const { doc, deliver, resync } = await open();
    deliver(3, [], []);
    await vi.waitFor(() => expect(projectReads).toBe(2));
    // The channel's operations after 5 follow, of which none has come yet.
    resync(5);
    read.resolve({ ...testProject, seq: 3 });
    await vi.waitFor(() => expect(doc.doc.seq).toBe(5));
    expect(projectReads).toBe(3);
  });
});

describe("the page's own batches while the channel is not live", () => {
  it("are undone once the project read anew, as the answer to one was past the next seq, has the operations up to it, which tell what the other steps expect", async () => {
    const reread = Promise.withResolvers<unknown>();
    let projectReads = 0;
    let boards = [board("bd_a", "Harbour"), board("bd_b", "Lighthouse")];
    const server = serve({
      getProject: () => (++projectReads === 2 ? reread.promise : testProject),
      listFolders: () => page([]),
      listBoards: () => page(boards),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        // Another session's batch applied as seq 3, which the channel, not
        // live, does not bring.
        applied(4, [{ id: "bd_a", rev: 5 }], [renameBack("bd_a", "Dusk", 5)]),
        applied(5, [{ id: "bd_a", rev: 6 }], [renameBack("bd_a", "Night", 6)]),
        applied(6, [{ id: "bd_a", rev: 7 }], []),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Dusk", 3)]);
    await doc.send([rename("bd_a", "Night", 4)]);
    await vi.waitFor(() => expect(projectReads).toBe(2));
    const undone = doc.undo();
    await flush();
    expect(server.batches).toHaveLength(2);
    boards = [board("bd_a", "Night", 5), board("bd_b", "Old light", 4)];
    reread.resolve({ ...testProject, seq: 4 });
    await undone;
    expect(server.batches[2][0].expected_rev).toEqual({ bd_a: 5 });
    // The board was at 4 before the batch that the undo undid, which the
    // first batch's undo expects, and is the same again, at 6.
    await doc.undo();
    expect(server.batches[3][0]).toMatchObject({
      payload: { id: "bd_a", name: "Harbour" },
      expected_rev: { bd_a: 6 },
    });
  });

  it("read the project anew once the answer to one is past the next seq, as other sessions' operations came before it", async () => {
    let boards = [board("bd_a", "Harbour"), board("bd_b", "Lighthouse")];
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page(boards),
      applyCommands: () => {
        boards = [
          board("bd_a", "Harbour at night", 4),
          board("bd_b", "Old light", 4),
        ];
        return applied(3, [{ id: "bd_a", rev: 4 }]);
      },
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    await vi.waitFor(() => expect(doc.doc.seq).toBe(3));
    expect(server.calls("getProject")).toHaveLength(2);
    expect(doc.store.getState().view).toBe(doc.doc);
    expect(shown(doc, "bd_b")).toMatchObject({ name: "Old light", rev: 4 });
  });

  it("read the project anew a while after the socket is lost before it brought the operations up to the answer to one, as other sessions' came before it, rather than stay on top of what the document had until the socket is back, but not once the socket is back by then", async () => {
    let boards = [board("bd_a", "Harbour"), board("bd_b", "Lighthouse")];
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page(boards),
      applyCommands: () => applied(3, [{ id: "bd_a", rev: 4 }]),
    });
    const { doc, realtime, subscriber } = await open();
    realtime.hold(testProject.id);
    // The rename applied as seq 3, past another session's batch of seq 2,
    // whose operations the channel has yet to bring once the socket is lost.
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    await flush();
    expect(doc.doc.seq).toBe(1);
    expect(server.calls("getProject")).toHaveLength(1);
    boards = [board("bd_a", "Harbour at night", 4), board("bd_b", "Old light")];
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    // A socket that is back soon, its subscription answered as of the
    // server's seq, brings the operations up to the rename itself.
    subscriber().live(false);
    await vi.advanceTimersByTimeAsync(4_000);
    realtime.hold(testProject.id, 3);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.calls("getProject")).toHaveLength(1);
    // One that is not back by then has the project read anew.
    subscriber().live(false);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(server.calls("getProject")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(doc.doc.seq).toBe(3));
    expect(server.calls("getProject")).toHaveLength(2);
    expect(doc.store.getState().view).toBe(doc.doc);
    expect(shown(doc, "bd_b")).toMatchObject({ name: "Old light" });
  });

  it("read the project anew a while after the socket is lost, rather than at once, once the answer to one that comes meanwhile is past the next seq, as a socket that is back soon brings the operations before it itself", async () => {
    let boards = [board("bd_a", "Harbour"), board("bd_b", "Lighthouse")];
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page(boards),
      applyCommands: () => applied(3, [{ id: "bd_a", rev: 4 }]),
    });
    const { doc, realtime, subscriber } = await open();
    realtime.hold(testProject.id);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    subscriber().live(false);
    // The rename applies as seq 3, past another session's batch of seq 2,
    // whose operation the socket, lost a moment before, has yet to bring.
    const sent = doc.send([rename("bd_a", "Harbour at night", 3)]);
    await vi.advanceTimersByTimeAsync(0);
    await sent;
    boards = [board("bd_a", "Harbour at night", 4), board("bd_b", "Old light")];
    await vi.advanceTimersByTimeAsync(4_000);
    expect(server.calls("getProject")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(doc.doc.seq).toBe(3));
    expect(server.calls("getProject")).toHaveLength(2);
    expect(shown(doc, "bd_b")).toMatchObject({ name: "Old light" });
  });

  it("read the project anew a while after the socket is lost, rather than at once, once the answer to one that came while the project was read anew is past what that read has, as a socket that is back soon brings the operations before it itself", async () => {
    let boards = [board("bd_a", "Harbour"), board("bd_b", "Lighthouse")];
    let reads = 0;
    const anew = Promise.withResolvers<unknown>();
    const server = serve({
      getProject: () => (++reads === 2 ? anew.promise : testProject),
      listFolders: () => page([]),
      listBoards: () => page(boards),
      applyCommands: () => applied(3, [{ id: "bd_a", rev: 4 }]),
    });
    const { doc, realtime, subscriber } = await open();
    realtime.hold(testProject.id);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    subscriber().live(false);
    // A page reads the project anew, while the socket, lost a moment before,
    // is not back, and the rename applies meanwhile as seq 3, past another
    // session's batch of seq 2, after the seq that the read is of.
    const refreshed = doc.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toBe(2);
    const sent = doc.send([rename("bd_a", "Harbour at night", 3)]);
    await vi.advanceTimersByTimeAsync(0);
    await sent;
    anew.resolve({ ...testProject, seq: 1 });
    await refreshed;
    boards = [board("bd_a", "Harbour at night", 4), board("bd_b", "Old light")];
    await vi.advanceTimersByTimeAsync(4_000);
    expect(server.calls("getProject")).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(doc.doc.seq).toBe(3));
    expect(server.calls("getProject")).toHaveLength(3);
    expect(shown(doc, "bd_b")).toMatchObject({ name: "Old light" });
  });

  it("are undone, once the socket was lost a moment before it brought the operations up to the batch that the undo undoes, as other sessions' came before it, once the project read anew at once has them, which tell what the other steps expect, rather than once the socket is back, or without them", async () => {
    let boards = [board("bd_a", "Harbour")];
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page(boards),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        // Another session's batch applied as seq 3, whose operation the
        // socket, lost a moment before, has yet to bring.
        applied(4, [{ id: "bd_a", rev: 5 }], [renameBack("bd_a", "Dusk", 5)]),
        applied(5, [{ id: "bd_a", rev: 6 }], [renameBack("bd_a", "Night", 6)]),
        applied(6, [{ id: "bd_a", rev: 7 }], []),
      ),
    });
    const { doc, realtime, subscriber } = await open();
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Dusk", 3)]);
    subscriber().live(false);
    await doc.send([rename("bd_a", "Night", 4)]);
    expect(server.calls("getProject")).toHaveLength(1);
    boards = [board("bd_a", "Night", 5)];
    await doc.undo();
    expect(server.calls("getProject").length).toBeGreaterThan(1);
    expect(server.batches[2][0].expected_rev).toEqual({ bd_a: 5 });
    // The board was at 4 before the batch that the undo undid, which the
    // first batch's undo expects, and is the same again, at 6.
    await doc.undo();
    expect(server.batches[3][0]).toMatchObject({
      payload: { id: "bd_a", name: "Harbour" },
      expected_rev: { bd_a: 6 },
    });
  });

  it("read the project anew once an answer of already_applied is past what the document has, as to a batch sent again once the server no longer kept its first answer", async () => {
    let boards = [board("bd_a", "Harbour"), board("bd_b", "Lighthouse")];
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page(boards),
      applyCommands: (): CommandResultBody => {
        boards = [
          board("bd_a", "Harbour at night", 4),
          board("bd_b", "Old light", 4),
        ];
        return {
          status: "already_applied",
          seq: 3,
          revisions: [{ id: "bd_a", rev: 4 }],
          not_reconnected: [],
          undo: null,
        };
      },
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    await vi.waitFor(() => expect(doc.doc.seq).toBe(3));
    expect(server.calls("getProject")).toHaveLength(2);
    expect(doc.store.getState().view).toBe(doc.doc);
    expect(shown(doc, "bd_b")).toMatchObject({ name: "Old light", rev: 4 });
  });

  it("follow the project read anew as of its seq, which the next answer follows, and tell the project's read of it", async () => {
    let seq = testProject.seq;
    const server = serve({
      getProject: () => ({ ...testProject, seq }),
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", "Harbour", 5)]),
      applyCommands: () => applied(6, [{ id: "bd_a", rev: 6 }]),
    });
    const { doc, queryClient } = await open();
    seq = 5;
    await doc.refresh();
    expect(doc.doc.seq).toBe(5);
    expect(
      queryClient.getQueryData(projectQuery(testProject.id).queryKey)?.seq,
    ).toBe(5);
    await doc.send([rename("bd_a", "Harbour at night", 5)]);
    expect(doc.doc.seq).toBe(6);
    expect(doc.store.getState().view).toBe(doc.doc);
    expect(server.calls("getProject")).toHaveLength(2);
  });

  it("tell the project's read the role that the project read anew gave, as once the user's changed while the channel was not live", async () => {
    let role: "owner" | "viewer" = "owner";
    serve({ ...tree([]), getProject: () => ({ ...testProject, role }) });
    const { doc, queryClient } = await open();
    role = "viewer";
    await doc.refresh();
    expect(
      queryClient.getQueryData(projectQuery(testProject.id).queryKey)?.role,
    ).toBe("viewer");
  });

  it("are sent again where one gives a value to a component that the document holds without its values, whose other fields changed elsewhere", async () => {
    const stamps = {
      created_at: "2026-11-01T10:00:00Z",
      updated_at: "2026-11-01T10:00:00Z",
    };
    const summary = {
      id: "cmp_a",
      project_id: testProject.id,
      component_type_id: "ct_a",
      order: "V",
      key: "elara",
      name: "Elara",
      rev: 3,
      ...stamps,
    };
    const theirs = {
      ...summary,
      name: "Elara the bold",
      description: { type: "doc", content: [{ type: "paragraph" }] },
      attributes: { atr_a: 1 },
      rev: 4,
    };
    const server = serve({
      ...tree([]),
      listComponentTypes: () => page([]),
      listComponents: () => page([summary]),
      getComponent: () => ({ ...theirs, attributes: { atr_a: 5 }, rev: 5 }),
      applyCommands: inTurn(
        refused(409, {
          code: "revision_conflict",
          details: {
            conflicts: [
              {
                command: 0,
                command_id: "00000000-0000-7000-8000-000000000001",
                type: "component.set_attribute",
                id: "cmp_a",
                expected_rev: 3,
                exists: true,
                current_rev: 4,
              },
            ],
            states: { cmp_a: theirs },
          },
        }),
        applied(2, [{ id: "cmp_a", rev: 5 }]),
      ),
    });
    const { doc } = await open();
    await doc.load("components");
    await doc.send([
      {
        type: "component.set_attribute",
        payload: { id: "cmp_a", attribute_id: "atr_a", value: 5 },
        expected_rev: { cmp_a: 3 },
      },
    ]);
    expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
      { cmp_a: 3 },
      { cmp_a: 4 },
    ]);
  });

  // A definition created elsewhere gives each component of its type its
  // default, which a component's form shows as the value of one that held
  // none of it: a change of that value is compared with the default.
  for (const [now, sentAgain] of [
    [0, true],
    [2, false],
  ] as const) {
    it(`${sentAgain ? "are" : "are not"} sent again where one gives a value of a definition created elsewhere to a component held whole without it, which has ${now === 0 ? "the definition's default" : "another value"} now`, async () => {
      const stamps = {
        created_at: "2026-11-01T10:00:00Z",
        updated_at: "2026-11-01T10:00:00Z",
      };
      const definition = (id: string, order: string) => ({
        id,
        component_type_id: "ct_a",
        order,
        key: id,
        name: id,
        type: "int",
        default: 0,
        runtime: false,
        rev: 1,
        ...stamps,
      });
      const summary = {
        id: "cmp_a",
        project_id: testProject.id,
        component_type_id: "ct_a",
        order: "V",
        key: "elara",
        name: "Elara",
        rev: 3,
        ...stamps,
      };
      const whole = {
        ...summary,
        description: { type: "doc", content: [{ type: "paragraph" }] },
        attributes: { atr_a: 1 },
      };
      const theirs = { ...whole, attributes: { atr_a: 1, atr_b: now }, rev: 4 };
      const server = serve({
        ...tree([]),
        listComponentTypes: () =>
          page([
            {
              id: "ct_a",
              project_id: testProject.id,
              key: "hero",
              name: "Hero",
              icon: "none",
              attributes: [definition("atr_a", "V"), definition("atr_b", "W")],
              rev: 2,
              ...stamps,
            },
          ]),
        listComponents: () => page([summary]),
        getComponent: () => whole,
        applyCommands: inTurn(
          refused(409, {
            code: "revision_conflict",
            details: {
              conflicts: [
                {
                  command: 0,
                  command_id: "00000000-0000-7000-8000-000000000001",
                  type: "component.set_attribute",
                  id: "cmp_a",
                  expected_rev: 3,
                  exists: true,
                  current_rev: 4,
                },
              ],
              states: { cmp_a: theirs },
            },
          }),
          applied(2, [{ id: "cmp_a", rev: 5 }]),
        ),
      });
      const { doc } = await open();
      await doc.readComponent("cmp_a");
      const sent = doc.send([
        {
          type: "component.set_attribute",
          payload: { id: "cmp_a", attribute_id: "atr_b", value: 7 },
          expected_rev: { cmp_a: 3 },
        },
      ]);
      if (sentAgain) {
        await sent;
        expect(server.batches.map((batch) => batch[0].expected_rev)).toEqual([
          { cmp_a: 3 },
          { cmp_a: 4 },
        ]);
      } else {
        await expect(sent).rejects.toBeInstanceOf(ConflictError);
        expect(server.batches).toHaveLength(1);
      }
    });
  }
});

describe("undo and redo, as answers and reads come", () => {
  it("keeps the rest of an undo sent in parts that no answer came to, each command expecting what the parts that applied left", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [
            {
              type: "board.set_color",
              payload: { id: "bd_a", color: "none" },
              expected_rev: { bd_a: 4 },
            },
            renameBack("bd_a", "Harbour", 4),
          ],
        ),
        undoTooLarge(),
        applied(
          3,
          [{ id: "bd_a", rev: 5 }],
          [
            {
              type: "board.set_color",
              payload: { id: "bd_a", color: "blue" },
              expected_rev: { bd_a: 5 },
            },
          ],
        ),
        new NetworkError(new TypeError("Failed to fetch")),
        applied(
          4,
          [{ id: "bd_a", rev: 6 }],
          [renameBack("bd_a", "Harbour at night", 6)],
        ),
      ),
    });
    const { doc } = await open();
    await doc.send([
      rename("bd_a", "Harbour at night", 3),
      {
        type: "board.set_color",
        payload: { id: "bd_a", color: "blue" },
        expected_rev: { bd_a: 3 },
      },
    ]);
    await expect(doc.undo()).rejects.toBeInstanceOf(NetworkError);
    expect(doc.store.getState()).toMatchObject({ undoable: 1, redoable: 1 });
    await doc.undo();
    // The rest is sent again as it was, with the IDs that its commands had.
    expect(server.batches[4]).toEqual([
      {
        ...renameBack("bd_a", "Harbour", 5),
        command_id: server.batches[3][0].command_id,
      },
    ]);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour",
      color: "none",
      rev: 6,
    });
    expect(doc.store.getState()).toMatchObject({ undoable: 0, redoable: 2 });
  });

  it("moves nothing that the other steps expect once an undo sent again with the IDs of one that no answer came to is answered with already_applied, as once the server no longer kept its first answer, rather than to the revisions that the answer gives, which may be past a change made elsewhere since, and write over it", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        applied(3, [{ id: "bd_a", rev: 5 }], [renameBack("bd_a", "Dusk", 5)]),
        new NetworkError(new TypeError("Failed to fetch")),
        // The undo applied as seq 4, at revision 6, and another session
        // renamed the board since, to revision 7.
        {
          status: "already_applied",
          seq: 4,
          revisions: [{ id: "bd_a", rev: 7 }],
          not_reconnected: [],
          undo: null,
        },
        conflict(board("bd_a", "Evening", 7), 4),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Dusk", 3)]);
    await doc.send([rename("bd_a", "Night", 4)]);
    await expect(doc.undo()).rejects.toBeInstanceOf(NetworkError);
    expect(doc.store.getState()).toMatchObject({ undoable: 2, redoable: 0 });
    await doc.undo();
    expect(server.batches[3][0].command_id).toBe(
      server.batches[2][0].command_id,
    );
    expect(doc.store.getState()).toMatchObject({ undoable: 1, redoable: 0 });
    // The first rename's undo expects what that rename left, and is refused
    // for the change made elsewhere since.
    const error = await doc.undo().catch((e: unknown) => e);
    expect(server.batches[4][0].expected_rev).toEqual({ bd_a: 4 });
    expect(error).toBeInstanceOf(ConflictError);
  });

  it.each([
    ["before the undo is sent again", false],
    ["while the undo sent again is under way", true],
  ])(
    "moves what the other steps expect to what an undo left, as its operation, which the channel brought %s, gave, once the undo sent again with the IDs of the one that no answer came to is answered with already_applied, rather than to the revisions that the answer gives, which are past a change made elsewhere since",
    async (_, underWay) => {
      const again = Promise.withResolvers<CommandResultBody>();
      const server = serve({
        ...tree([board("bd_a", "Harbour")]),
        applyCommands: inTurn(
          applied(
            2,
            [{ id: "bd_a", rev: 4 }],
            [renameBack("bd_a", "Harbour", 4)],
          ),
          applied(3, [{ id: "bd_a", rev: 5 }], [renameBack("bd_a", "Dusk", 5)]),
          new NetworkError(new TypeError("Failed to fetch")),
          again.promise,
          conflict(board("bd_a", "Evening", 7), 6),
        ),
      });
      const { doc, realtime, deliver } = await open();
      realtime.hold(testProject.id);
      await doc.send([rename("bd_a", "Dusk", 3)]);
      await doc.send([rename("bd_a", "Night", 4)]);
      await expect(doc.undo()).rejects.toBeInstanceOf(NetworkError);
      // The undo applied all the same, as seq 4, at revision 6, and another
      // session renamed the board since, to revision 7.
      const operations = () => {
        deliver(
          4,
          [
            {
              type: "board.rename",
              payload: { id: "bd_a", name: "Dusk" },
              command_id: server.batches[2][0].command_id,
            },
          ],
          [{ id: "bd_a", rev: 6 }],
        );
        deliver(
          5,
          [{ type: "board.rename", payload: { id: "bd_a", name: "Evening" } }],
          [{ id: "bd_a", rev: 7 }],
        );
      };
      if (!underWay) {
        operations();
      }
      const undone = doc.undo();
      await vi.waitFor(() => expect(server.batches).toHaveLength(4));
      if (underWay) {
        operations();
      }
      again.resolve({
        status: "already_applied",
        seq: 4,
        revisions: [{ id: "bd_a", rev: 7 }],
        not_reconnected: [],
        undo: null,
      });
      await undone;
      expect(server.batches[3][0].command_id).toBe(
        server.batches[2][0].command_id,
      );
      expect(doc.store.getState()).toMatchObject({ undoable: 1, redoable: 0 });
      // The first rename's undo expects what the undo left, and is refused for
      // the change made elsewhere since.
      const error = await doc.undo().catch((e: unknown) => e);
      expect(server.batches[4][0].expected_rev).toEqual({ bd_a: 6 });
      expect(error).toBeInstanceOf(ConflictError);
    },
  );

  it("sends the rest of an undo sent in parts expecting what the part before it left, as its operation, which the channel brought while no answer came to it, gave, once that part sent again with the IDs that it had is answered with already_applied", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [
            {
              type: "board.set_color",
              payload: { id: "bd_a", color: "none" },
              expected_rev: { bd_a: 4 },
            },
            renameBack("bd_a", "Harbour", 4),
          ],
        ),
        undoTooLarge(),
        new NetworkError(new TypeError("Failed to fetch")),
        undoTooLarge(),
        {
          status: "already_applied",
          seq: 3,
          revisions: [{ id: "bd_a", rev: 5 }],
          not_reconnected: [],
          undo: null,
        },
        applied(
          4,
          [{ id: "bd_a", rev: 6 }],
          [renameBack("bd_a", "Harbour at night", 6)],
        ),
      ),
    });
    const { doc, realtime, deliver } = await open();
    realtime.hold(testProject.id);
    await doc.send([
      rename("bd_a", "Harbour at night", 3),
      {
        type: "board.set_color",
        payload: { id: "bd_a", color: "blue" },
        expected_rev: { bd_a: 3 },
      },
    ]);
    await expect(doc.undo()).rejects.toBeInstanceOf(NetworkError);
    // The first half applied all the same, as seq 3, at revision 5.
    deliver(
      3,
      [
        {
          type: "board.set_color",
          payload: { id: "bd_a", color: "none" },
          command_id: server.batches[2][0].command_id,
        },
      ],
      [{ id: "bd_a", rev: 5 }],
    );
    await doc.undo();
    expect(server.batches[4].map((c) => c.command_id)).toEqual(
      server.batches[2].map((c) => c.command_id),
    );
    expect(server.batches[5]).toEqual([
      { ...renameBack("bd_a", "Harbour", 5), command_id: expect.any(String) },
    ]);
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour", rev: 6 });
  });

  it("moves what the other steps expect, once the rest of an undo sent in parts applies, from what the parts that applied left", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        applied(
          3,
          [{ id: "bd_a", rev: 5 }],
          [
            {
              type: "board.set_color",
              payload: { id: "bd_a", color: "none" },
              expected_rev: { bd_a: 5 },
            },
            renameBack("bd_a", "Harbour at dusk", 5),
          ],
        ),
        undoTooLarge(),
        applied(
          4,
          [{ id: "bd_a", rev: 6 }],
          [
            {
              type: "board.set_color",
              payload: { id: "bd_a", color: "blue" },
              expected_rev: { bd_a: 6 },
            },
          ],
        ),
        new NetworkError(new TypeError("Failed to fetch")),
        applied(
          5,
          [{ id: "bd_a", rev: 7 }],
          [renameBack("bd_a", "Harbour at night", 7)],
        ),
        applied(6, [{ id: "bd_a", rev: 8 }], []),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at dusk", 3)]);
    await doc.send([
      rename("bd_a", "Harbour at night", 4),
      {
        type: "board.set_color",
        payload: { id: "bd_a", color: "blue" },
        expected_rev: { bd_a: 4 },
      },
    ]);
    await expect(doc.undo()).rejects.toBeInstanceOf(NetworkError);
    await doc.undo();
    await doc.undo();
    // The first batch's undo expects what the board was before the second
    // batch, which the first half brought it back to, as of 6, and the rest
    // left as of 7.
    expect(server.batches.at(-1)).toEqual([
      { ...renameBack("bd_a", "Harbour", 7), command_id: expect.any(String) },
    ]);
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour", rev: 8 });
  });

  it("moves what the other steps expect from the revision that the undone batch expected, though the document read the entity as the batch left it before its answer came", async () => {
    const second = Promise.withResolvers<CommandResultBody>();
    const server = serve({
      // The second board comes after the first, which a move without a key
      // places after it.
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      // The read of the board whose key of order the first batch left to
      // the server, answered once the second batch has applied.
      getBoard: () => ({ ...board("bd_a", "Harbour at night", 5), order: "W" }),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [
            {
              type: "board.move",
              payload: { id: "bd_a", order: "V" },
              expected_rev: { bd_a: 4 },
            },
          ],
        ),
        second.promise,
        applied(
          4,
          [{ id: "bd_a", rev: 6 }],
          [renameBack("bd_a", "Harbour at night", 6)],
        ),
        applied(5, [{ id: "bd_a", rev: 7 }], []),
      ),
    });
    const { doc } = await open();
    await doc.send([
      {
        type: "board.move",
        payload: { id: "bd_a" },
        expected_rev: { bd_a: 3 },
      },
    ]);
    const sent = doc.send([rename("bd_a", "Harbour at night", 4)]);
    await vi.waitFor(() => expect(doc.doc.boards.get("bd_a")?.rev).toBe(5));
    second.resolve(
      applied(3, [{ id: "bd_a", rev: 5 }], [renameBack("bd_a", "Harbour", 5)]),
    );
    await sent;
    await doc.undo();
    await doc.undo();
    // The board was at 4 before the second batch, which the first batch's
    // undo expects, and is the same again, at 6.
    expect(server.batches[3][0]).toMatchObject({
      type: "board.move",
      expected_rev: { bd_a: 6 },
    });
  });
});

describe("a database restored from an older backup", () => {
  it("shows an operation since of an entity that the page had yet to read, as of a later revision, before the restore, at once", async () => {
    const reads: PromiseWithResolvers<unknown>[] = [];
    serve({
      ...tree([board("bd_a", "Harbour")]),
      getBoard: () => {
        const read = Promise.withResolvers<unknown>();
        reads.push(read);
        return read.promise;
      },
    });
    const { doc, deliver, subscriber } = await open();
    subscriber().subscribed(1);
    subscriber().live(true);
    // Of a command that the page does not know, as a later server's.
    deliver(
      2,
      [{ type: "board.redescribe", payload: { id: "bd_a" } }],
      [{ id: "bd_a", rev: 9 }],
    );
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    restored(1);
    subscriber().subscribed(1);
    await vi.waitFor(() => expect(doc.doc.seq).toBe(1));
    await flush();
    deliver(
      2,
      [{ type: "board.rename", payload: { id: "bd_a", name: "Pier" } }],
      [{ id: "bd_a", rev: 4 }],
    );
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Pier", rev: 4 });
  });

  // Verifies: FR-EDIT-08/AC4
  it("forgets the history once the subscription sent anew is answered as of a seq before the one that the page's own batch, answered before it was sent, applied as, rather than take another session's batch of that seq for the page's own, and undo it over that", async () => {
    let boards = [board("bd_a", "Harbour")];
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page(boards),
      applyCommands: () =>
        applied(
          3,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const { doc, realtime, deliver, subscriber } = await open();
    realtime.hold(testProject.id);
    // The rename applied as seq 3, whose operations the channel has yet to
    // bring once the socket is lost.
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(doc.store.getState().undoable).toBe(1);
    subscriber().live(false);
    // The database is restored from a backup at seq 2, after which another
    // session renames the board, at the revision that the page's rename
    // gave it, as seq 3, and the subscription sent anew from seq 1 is
    // answered as of seq 2.
    restored(2);
    expect(subscriber().since()).toBe(1);
    subscriber().subscribed(2);
    subscriber().live(true);
    await vi.waitFor(() => expect(server.calls("getProject")).toHaveLength(2));
    await vi.waitFor(() => expect(doc.doc.seq).toBe(2));
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour", rev: 3 });
    boards = [board("bd_a", "Lighthouse", 4)];
    deliver(
      3,
      [{ type: "board.rename", payload: { id: "bd_a", name: "Lighthouse" } }],
      [{ id: "bd_a", rev: 4 }],
    );
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Lighthouse", rev: 4 });
    await expect(doc.undo()).resolves.toBe(false);
    expect(server.batches).toHaveLength(1);
  });

  // Verifies: FR-EDIT-08/AC4
  it("forgets the history kept over a reload once the subscription is answered as of a seq before the batches that its steps undo, as of a database restored as the tab reloaded, once the project was read", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () =>
        applied(
          3,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const before = await open();
    await before.doc.send([rename("bd_a", "Harbour at night", 3)]);
    before.doc.dispose();
    const { doc, subscriber } = await open();
    await flush();
    expect(doc.store.getState().undoable).toBe(1);
    // The database is restored from a backup at seq 2 once the project has
    // been read, as of which the subscription is answered.
    restored(2);
    subscriber().since();
    subscriber().subscribed(2);
    expect(doc.store.getState()).toMatchObject({ undoable: 0, redoable: 0 });
    await expect(doc.undo()).resolves.toBe(false);
    expect(server.batches).toHaveLength(1);
  });

  // Verifies: FR-EDIT-08/AC4
  it("forgets the history kept over a reload once the project, read as the tab reloaded, is as of a seq before the batches that its steps undo, and is so read anew, as of a database restored meanwhile, while the channel is not live", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () =>
        applied(
          3,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const before = await open();
    await before.doc.send([rename("bd_a", "Harbour at night", 3)]);
    before.doc.dispose();
    // The database is restored from a backup at seq 2 while the tab
    // reloads, as of which the project is read.
    restored(2);
    const { doc } = await open();
    await vi.waitFor(() =>
      expect(doc.store.getState()).toMatchObject({ undoable: 0, redoable: 0 }),
    );
    await expect(doc.undo()).resolves.toBe(false);
    expect(server.batches).toHaveLength(1);
  });

  it("keeps the history kept over a reload once the project's read that the query client kept is of a seq before the batches that its steps undo, and the project read anew is not", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () =>
        applied(
          3,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const before = await open();
    await before.doc.send([rename("bd_a", "Harbour at night", 3)]);
    before.doc.dispose();
    const reads = server.calls("getProject").length;
    // The page's read of the project, as of before the rename, which the
    // query client kept, as it does a while once the document has gone.
    const log = createErrorLog();
    const queryClient = createQueryClient(log);
    queryClient.setQueryData(sessionQuery.queryKey, testSession);
    queryClient.setQueryData(projectQuery(testProject.id).queryKey, {
      ...testProject,
      seq: testProject.seq,
    });
    const doc = new ProjectDocument(testProject.id, {
      queryClient,
      log,
      storage: window.sessionStorage,
    });
    onTestFinished(() => {
      doc.dispose();
      window.sessionStorage.clear();
    });
    await doc.ready;
    expect(doc.doc.seq).toBe(testProject.seq);
    await vi.waitFor(() =>
      expect(server.calls("getProject")).toHaveLength(reads + 1),
    );
    await flush();
    expect(doc.store.getState().undoable).toBe(1);
  });

  it("takes a resync_required as of the seq of the channel's latest operation for no restore, though the answer to the page's batch, which came after the subscription was sent, is past it, as the channel may have sent it before that batch committed", async () => {
    serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      applyCommands: () =>
        applied(
          3,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const { doc, realtime, resync } = await open();
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    // Another session's batch of seq 2, before the page's.
    realtime.send(
      testProject.id,
      [{ type: "board.rename", payload: { id: "bd_b", name: "Old light" } }],
      [{ id: "bd_b", rev: 4 }],
    );
    expect(doc.doc.seq).toBe(2);
    resync(2);
    await vi.waitFor(() => expect(doc.doc.seq).toBe(3));
    expect(doc.store.getState().undoable).toBe(1);
  });

  it("keeps the history kept over a reload once the subscription is answered as of the seq of the batches that its steps undo, or past it", async () => {
    serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () =>
        applied(
          3,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const before = await open();
    await before.doc.send([rename("bd_a", "Harbour at night", 3)]);
    before.doc.dispose();
    const { doc, subscriber } = await open();
    subscriber().since();
    subscriber().subscribed(3);
    expect(doc.store.getState().undoable).toBe(1);
  });

  it("does not apply the operations that came while it read the project anew once a resync_required is of a seq before them, as of a database restored meanwhile, and reads the project again", async () => {
    const read = Promise.withResolvers<unknown>();
    let projectReads = 0;
    serve({
      getProject: () => {
        projectReads++;
        if (projectReads === 2) {
          return read.promise;
        }
        return { ...testProject, seq: projectReads === 1 ? 1 : 4 };
      },
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", "Harbour")]),
    });
    const { doc, deliver, resync, subscriber } = await open();
    // A gap, after which the project is read anew, while the board is
    // renamed twice, which the document keeps until it has.
    deliver(3, [], []);
    await vi.waitFor(() => expect(projectReads).toBe(2));
    deliver(
      4,
      [{ type: "board.rename", payload: { id: "bd_a", name: "Dusk" } }],
      [{ id: "bd_a", rev: 4 }],
    );
    deliver(
      5,
      [{ type: "board.rename", payload: { id: "bd_a", name: "Night" } }],
      [{ id: "bd_a", rev: 5 }],
    );
    // The socket is lost, and the database is restored from a backup at seq
    // 4, before the renames, which the subscription sent anew from seq 1 is
    // told to read anew.
    expect(subscriber().since()).toBe(1);
    resync(4);
    read.resolve({ ...testProject, seq: 3 });
    await vi.waitFor(() => expect(projectReads).toBe(3));
    await vi.waitFor(() => expect(doc.doc.seq).toBe(4));
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour", rev: 3 });
  });

  // Verifies: FR-EDIT-08/AC4
  it("forgets the history before the undo of the page's batch that its answer tells applied once the server's seq went back, rather than once the channel says so after, and shows the batch until the project read anew has it", async () => {
    const read = Promise.withResolvers<unknown>();
    let projectReads = 0;
    let boards = [board("bd_a", "Harbour"), board("bd_b", "Lighthouse")];
    const server = serve({
      getProject: () => {
        projectReads++;
        return projectReads === 2 ? read.promise : testProject;
      },
      listFolders: () => page([]),
      listBoards: () => page(boards),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        // The database is restored from a backup at seq 1, after which the
        // next rename applies as seq 2 again.
        applied(
          2,
          [{ id: "bd_b", rev: 4 }],
          [renameBack("bd_b", "Lighthouse", 4)],
        ),
        applied(3, [{ id: "bd_b", rev: 5 }], []),
      ),
    });
    const { doc, realtime, resync, subscriber } = await open();
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(doc.doc.seq).toBe(2);
    await doc.send([rename("bd_b", "Old light", 3)]);
    expect(doc.store.getState().undoable).toBe(1);
    expect(projectReads).toBe(2);
    // The document is as of seq 1 until the project read anew has the
    // rename, which the page shows meanwhile, and the subscription sent
    // anew is from there.
    expect(doc.doc.seq).toBe(1);
    expect(shown(doc, "bd_b")).toMatchObject({ name: "Old light", rev: 4 });
    expect(subscriber().since()).toBe(1);
    // The channel tells of the restore after the answer.
    resync(2);
    expect(doc.store.getState().undoable).toBe(1);
    boards = [board("bd_a", "Harbour"), board("bd_b", "Old light", 4)];
    read.resolve({ ...testProject, seq: 2 });
    await vi.waitFor(() => expect(doc.doc.seq).toBe(2));
    expect(shown(doc, "bd_b")).toMatchObject({ name: "Old light", rev: 4 });
    expect(projectReads).toBe(2);
    await doc.undo();
    expect(server.batches[2]).toEqual([
      {
        ...renameBack("bd_b", "Lighthouse", 4),
        command_id: expect.any(String),
      },
    ]);
  });

  // Verifies: FR-EDIT-08/AC4
  it("forgets the history, and reads the project anew, once the operation of the seq that the page's own batch was answered with is of another batch, as of a database restored from a backup of before the channel had sent the operations up to it", async () => {
    let boards = [board("bd_a", "Harbour")];
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page(boards),
      applyCommands: () =>
        applied(
          3,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const { doc, realtime, deliver } = await open();
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(doc.store.getState().undoable).toBe(1);
    // The database is restored from a backup at seq 2, after which another
    // session renames the board, at the revision that the page's rename
    // gave it, as seq 3.
    deliver(2, [], []);
    boards = [board("bd_a", "Lighthouse", 4)];
    deliver(
      3,
      [{ type: "board.rename", payload: { id: "bd_a", name: "Lighthouse" } }],
      [{ id: "bd_a", rev: 4 }],
    );
    expect(doc.store.getState().undoable).toBe(0);
    await vi.waitFor(() => expect(server.calls("getProject")).toHaveLength(2));
    await vi.waitFor(() => expect(doc.doc.seq).toBe(3));
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Lighthouse", rev: 4 });
    await expect(doc.undo()).resolves.toBe(false);
    expect(server.batches).toHaveLength(1);
  });

  it("does not wait for the operations up to the batch that an undo undoes once the server's seq went back behind it, and sends nothing", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () =>
        applied(
          3,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const { doc, realtime, deliver, resync } = await open();
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    const undone = doc.undo();
    await flush();
    expect(doc.store.getState().stepping).toBe(true);
    deliver(2, [], []);
    // The database is restored from a backup at seq 1.
    resync(1);
    const waited = new Promise((resolve) => setTimeout(resolve, 100, "waits"));
    await expect(Promise.race([undone, waited])).resolves.toBe(false);
    expect(doc.store.getState().stepping).toBe(false);
    expect(server.batches).toHaveLength(1);
  });

  it("resolves a page's reading anew of the project once it has read it again, as the server's seq went back while it was read, rather than as it was before", async () => {
    const first = Promise.withResolvers<unknown>();
    const second = Promise.withResolvers<unknown>();
    let projectReads = 0;
    let boards = [board("bd_a", "Harbour")];
    serve({
      getProject: () => {
        projectReads++;
        return projectReads === 2
          ? first.promise
          : projectReads === 3
            ? second.promise
            : testProject;
      },
      listFolders: () => page([]),
      listBoards: () => page(boards),
    });
    const { doc, deliver, resync, subscriber } = await open();
    deliver(3, [], []);
    await vi.waitFor(() => expect(projectReads).toBe(2));
    let refreshed = false;
    const refreshing = doc.refresh().then(() => {
      refreshed = true;
    });
    // The database is restored from a backup at seq 2 while the project is
    // read anew, after which another session makes a board.
    subscriber().since();
    resync(2);
    first.resolve({ ...testProject, seq: 3 });
    await vi.waitFor(() => expect(projectReads).toBe(3));
    await flush();
    expect(refreshed).toBe(false);
    boards = [board("bd_a", "Harbour"), board("bd_b", "Lighthouse")];
    second.resolve({ ...testProject, seq: 3 });
    await refreshing;
    expect(shown(doc, "bd_b")).toMatchObject({ name: "Lighthouse" });
  });

  it("keeps the history once the subscription is answered as of the server's seq, past the document's, as the answer to the page's batch that came before the operations up to it", async () => {
    const read = Promise.withResolvers<unknown>();
    let projectReads = 0;
    serve({
      getProject: () => (++projectReads === 2 ? read.promise : testProject),
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", "Harbour")]),
      applyCommands: () =>
        applied(
          3,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const { doc, realtime } = await open();
    // The rename applied as seq 3, past another session's batch of seq 2,
    // which the project read anew has yet to bring.
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(projectReads).toBe(2);
    expect(doc.doc.seq).toBe(1);
    realtime.hold(testProject.id, 3);
    expect(doc.store.getState().undoable).toBe(1);
    read.resolve({ ...testProject, seq: 3 });
    await vi.waitFor(() => expect(doc.doc.seq).toBe(3));
    expect(doc.store.getState().undoable).toBe(1);
  });

  // Verifies: FR-EDIT-08/AC4
  it("reads the project before an undo while the channel is not live, and forgets the history once its seq is before the batch that the step undoes, as of a database restored meanwhile, rather than send the step", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () =>
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(doc.store.getState().undoable).toBe(1);
    const reads = server.calls("getProject").length;
    // The database is restored from a backup at seq 1, before the rename.
    restored(1);
    await expect(doc.undo()).resolves.toBe(false);
    expect(server.calls("getProject").length).toBeGreaterThan(reads);
    expect(doc.store.getState()).toMatchObject({ undoable: 0, redoable: 0 });
    expect(server.batches).toHaveLength(1);
    await vi.waitFor(() => expect(doc.doc.seq).toBe(1));
  });

  // A guard, as it was so before the document passed over a batch.
  it("shows the page's batch that applies after the restore until the project read anew has it, though what the document holds from before the restore has a later revision", async () => {
    const anew = Promise.withResolvers<unknown>();
    let projectReads = 0;
    serve({
      ...tree([board("bd_a", "Harbour")]),
      getProject: () => (++projectReads === 2 ? anew.promise : testProject),
      applyCommands: inTurn(
        applied(2, [{ id: "bd_a", rev: 4 }]),
        conflict(board("bd_a", "Harbour"), 4),
        applied(2, [{ id: "bd_a", rev: 4 }]),
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    // The database is restored from a backup at seq 1, before the rename.
    restored(1);
    await doc.send([redescribe("bd_a", "Where the tale begins", 4)]);
    expect(projectReads).toBe(2);
    expect(shown(doc, "bd_a")?.description).toBe("Where the tale begins");
    anew.resolve({ ...testProject, seq: 2 });
  });

  it("sends a change made over what another session had changed before the restore as it was made, to be refused, rather than expecting a revision of before that, which the board may have anew", async () => {
    const fails = Promise.withResolvers<unknown>();
    const anew = Promise.withResolvers<unknown>();
    let reads = 0;
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      getProject: () => (++reads === 1 ? testProject : anew.promise),
      applyCommands: inTurn(
        fails.promise,
        conflict(board("bd_a", "Harbour"), 4),
      ),
    });
    const { doc, realtime, deliver, subscriber } = await open();
    realtime.hold(testProject.id);
    const dusk = doc
      .send([rename("bd_a", "Harbour at dusk", 3)])
      .catch((e: unknown) => e);
    await vi.waitFor(() => expect(server.batches).toHaveLength(1));
    deliver(2, [rename("bd_a", "Old harbour", 3)], [{ id: "bd_a", rev: 4 }]);
    // The database is restored from a backup at seq 1, before that session's
    // rename, which the page, which has yet to read the project anew, holds.
    subscriber().since();
    restored(1);
    subscriber().subscribed(1);
    expect(shown(doc, "bd_a")).toMatchObject({
      name: "Harbour at dusk",
      rev: 4,
    });
    const dawn = doc
      .send([rename("bd_a", "Harbour at dawn", 4)])
      .catch((e: unknown) => e);
    fails.reject(refused(422, { code: "plan_limit_exceeded" }));
    await dusk;
    await vi.waitFor(() => expect(server.batches).toHaveLength(2));
    expect(server.batches[1][0].expected_rev).toEqual({ bd_a: 4 });
    anew.resolve({ ...testProject, seq: 1 });
    await dawn;
  });

  it("sends a change made before the restore as it was made, to be refused, though the answer of the page's batch before it, which applied after the restore, leaves what it changes at an earlier revision than the document holds", async () => {
    const answer = Promise.withResolvers<unknown>();
    const { kind: _, text: __, ...rest } = node("nd_a", "bd_a");
    const of = { node_id: "nd_a", created_at: time, updated_at: time };
    const outputs = [
      { ...of, id: "bo_a", kind: "if", order: "P", rev: 7 },
      { ...of, id: "bo_b", kind: "elseif", order: "T", rev: 1 },
    ].map((o) => ({ ...o, condition: { source: o.id, is_valid: true } }));
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      listBoardNodes: () => page([{ ...rest, type: "branch", outputs }]),
      listBoardConnections: () => page([]),
      listBoardAnnotations: () => page([]),
      applyCommands: inTurn(
        answer.promise,
        refused(409, {
          code: "revision_conflict",
          details: { conflicts: [], states: {} },
        }),
      ),
    });
    const { doc, realtime, deliver } = await open();
    await doc.load(boardPart("bd_a"));
    realtime.hold(testProject.id);
    deliver(2, [], []);
    // The page moves bo_b before bo_a, which makes bo_a an elseif.
    const moved = doc.send([
      {
        type: "branch_output.reorder",
        payload: { id: "bo_b", order: "G" },
        expected_rev: { bo_b: 1 },
      },
    ]);
    const mine = doc.send([
      {
        type: "branch_output.update",
        payload: { id: "bo_a", condition: "mine" },
        expected_rev: { bo_a: 7 },
      },
    ]);
    // The database is restored from a backup at seq 1, at which bo_a was at
    // an earlier revision than now, which the page's move takes it past.
    restored(1);
    answer.resolve(
      applied(2, [
        { id: "bo_b", rev: 2 },
        { id: "bo_a", rev: 5 },
      ]),
    );
    await moved;
    await mine.catch(() => undefined);
    expect(server.batches[1][0].expected_rev).toEqual({ bo_a: 7 });
  });

  // Verifies: FR-EDIT-08/AC4
  it("reads the project before an undo while the channel is not live once the project read anew that it waited for has not read it in the wait, as one slower than that, and forgets the history once its seq is before the batch that the step undoes, rather than send the step", async () => {
    const anew = Promise.withResolvers<unknown>();
    let projectReads = 0;
    const server = serve({
      getProject: () => (++projectReads === 2 ? anew.promise : testProject),
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", "Harbour")]),
      applyCommands: () =>
        applied(
          3,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const { doc } = await open();
    // The rename applied as seq 3, past another session's batch of seq 2,
    // which the project read anew, slow, has yet to bring.
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(projectReads).toBe(2);
    // The database is restored from a backup at seq 1, before the rename.
    restored(1);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const undoing = doc.undo();
    // The undo waits for the operations up to the rename, which do not come.
    await vi.advanceTimersByTimeAsync(5_000);
    vi.useRealTimers();
    await expect(undoing).resolves.toBe(false);
    expect(projectReads).toBe(3);
    expect(doc.store.getState()).toMatchObject({ undoable: 0, redoable: 0 });
    expect(server.batches).toHaveLength(1);
  });

  // Verifies: FR-EDIT-08/AC4
  it("forgets the history once the project read anew, as while the channel is not live, is as of a seq before what the server was known to have had, as of a database restored meanwhile, and is as of that seq", async () => {
    serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () =>
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(doc.doc.seq).toBe(2);
    expect(doc.store.getState().undoable).toBe(1);
    // The database is restored from a backup at seq 1, before the rename,
    // and the page reads the project anew.
    restored(1);
    await doc.refresh();
    expect(doc.doc.seq).toBe(1);
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour", rev: 3 });
    expect(doc.store.getState()).toMatchObject({ undoable: 0, redoable: 0 });
  });

  // Verifies: FR-EDIT-08/AC4
  it("sends no more of an undo sent in parts once the answer to a part tells that the server's seq went back behind the batch that it undoes, and keeps the redo of what applied", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [
            {
              type: "board.set_color",
              payload: { id: "bd_a", color: "none" },
              expected_rev: { bd_a: 4 },
            },
            renameBack("bd_a", "Harbour", 4),
          ],
        ),
        undoTooLarge(),
        // The database was restored from a backup at seq 1, before the
        // batch, after which the first half applies as seq 2 anew.
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [
            {
              type: "board.set_color",
              payload: { id: "bd_a", color: "blue" },
              expected_rev: { bd_a: 4 },
            },
          ],
        ),
      ),
    });
    const { doc, realtime } = await open();
    realtime.hold(testProject.id);
    await doc.send([
      rename("bd_a", "Harbour at night", 3),
      {
        type: "board.set_color",
        payload: { id: "bd_a", color: "blue" },
        expected_rev: { bd_a: 3 },
      },
    ]);
    restored(1);
    await expect(doc.undo()).resolves.toBe(true);
    expect(server.batches.slice(1).map((batch) => batch.length)).toEqual([
      2, 1,
    ]);
    expect(doc.store.getState()).toMatchObject({ undoable: 0, redoable: 1 });
  });

  // Verifies: FR-EDIT-08/AC4
  it("keeps the redo of the parts of an undo sent in parts that applied once the answer to a part told that the server's seq went back, rather than of those that applied before it, on what the restore took back, whose seqs and revisions are of other changes since", async () => {
    let batches = 0;
    const answers = inTurn(
      applied(
        2,
        [{ id: "bd_a", rev: 4 }],
        [
          {
            type: "board.set_color",
            payload: { id: "bd_a", color: "none" },
            expected_rev: { bd_a: 4 },
          },
          renameBack("bd_a", "Harbour", 4),
        ],
      ),
      undoTooLarge(),
      applied(
        3,
        [{ id: "bd_a", rev: 5 }],
        [
          {
            type: "board.set_color",
            payload: { id: "bd_a", color: "blue" },
            expected_rev: { bd_a: 5 },
          },
        ],
      ),
      applied(
        2,
        [{ id: "bd_a", rev: 4 }],
        [renameBack("bd_a", "Harbour at night", 4)],
      ),
      applied(3, [{ id: "bd_a", rev: 5 }], []),
    );
    const server = serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () => {
        // The database is restored from a backup at seq 1, before the batch,
        // once the first half has applied, after which the second half
        // applies as seq 2 anew.
        if (++batches === 4) {
          restored(1);
        }
        return answers();
      },
    });
    const { doc, realtime } = await open();
    realtime.hold(testProject.id);
    await doc.send([
      rename("bd_a", "Harbour at night", 3),
      {
        type: "board.set_color",
        payload: { id: "bd_a", color: "blue" },
        expected_rev: { bd_a: 3 },
      },
    ]);
    await expect(doc.undo()).resolves.toBe(true);
    expect(server.batches.slice(1).map((batch) => batch.length)).toEqual([
      2, 1, 1,
    ]);
    expect(doc.store.getState()).toMatchObject({ undoable: 0, redoable: 1 });
    await doc.redo();
    expect(server.batches.at(-1)).toEqual([
      {
        ...renameBack("bd_a", "Harbour at night", 4),
        command_id: expect.any(String),
      },
    ]);
  });

  // Verifies: FR-EDIT-08/AC4
  it("forgets the history, and reads the project anew, once the operation of a seq that the document took from the answer to the page's own batch is of another batch, as of a database restored from a backup of before the channel had sent it", async () => {
    let boards = [board("bd_a", "Harbour")];
    const server = serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => page(boards),
      applyCommands: () =>
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const { doc, realtime, deliver } = await open();
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    expect(doc.doc.seq).toBe(2);
    expect(doc.store.getState().undoable).toBe(1);
    // The database is restored from a backup at seq 1, after which another
    // session renames the board, at the revision that the page's rename
    // gave it, as seq 2.
    restored(1);
    boards = [board("bd_a", "Lighthouse", 4)];
    deliver(
      2,
      [{ type: "board.rename", payload: { id: "bd_a", name: "Lighthouse" } }],
      [{ id: "bd_a", rev: 4 }],
    );
    expect(doc.store.getState().undoable).toBe(0);
    await vi.waitFor(() =>
      expect(shown(doc, "bd_a")).toMatchObject({ name: "Lighthouse", rev: 4 }),
    );
    expect(server.calls("getProject")).toHaveLength(2);
    expect(doc.doc.seq).toBe(2);
    await expect(doc.undo()).resolves.toBe(false);
    expect(server.batches).toHaveLength(1);
  });

  // Verifies: FR-EDIT-08/AC4
  it("forgets the history once a batch sent again with the IDs of one that no answer came to applies at a seq that the server had had as that one was sent, as of a database restored meanwhile that took it back", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        new NetworkError(new TypeError("Failed to fetch")),
        // The database was restored from a backup at seq 1, before both,
        // after which the rename sent again applies as seq 2 anew.
        applied(
          2,
          [{ id: "bd_b", rev: 4 }],
          [renameBack("bd_b", "Lighthouse", 4)],
        ),
        applied(3, [{ id: "bd_b", rev: 5 }], []),
      ),
    });
    const { doc, realtime } = await open();
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    await expect(
      doc.send([rename("bd_b", "Old light", 3)]),
    ).rejects.toBeInstanceOf(NetworkError);
    restored(1);
    await doc.send([rename("bd_b", "Old light", 3)]);
    expect(server.batches[2].map((c) => c.command_id)).toEqual(
      server.batches[1].map((c) => c.command_id),
    );
    expect(doc.store.getState().undoable).toBe(1);
    await doc.undo();
    expect(server.batches[3]).toEqual([
      {
        ...renameBack("bd_b", "Lighthouse", 4),
        command_id: expect.any(String),
      },
    ]);
  });

  it("keeps the history once a batch sent again with the IDs of one that no answer came to is answered as that one applied, at a seq before what the server had had as it was sent again", async () => {
    const server = serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        new NetworkError(new TypeError("Failed to fetch")),
        // The server answers the rename sent again as it applied it.
        applied(
          3,
          [{ id: "bd_b", rev: 4 }],
          [renameBack("bd_b", "Lighthouse", 4)],
        ),
      ),
    });
    const { doc, realtime, deliver } = await open();
    realtime.hold(testProject.id);
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    await expect(
      doc.send([rename("bd_b", "Old light", 3)]),
    ).rejects.toBeInstanceOf(NetworkError);
    // The rename applied all the same, as seq 3, after which another
    // session's batch applied as seq 4.
    deliver(
      3,
      [
        {
          type: "board.rename",
          payload: { id: "bd_b", name: "Old light" },
          command_id: server.batches[1][0].command_id,
        },
      ],
      [{ id: "bd_b", rev: 4 }],
    );
    deliver(4, [], []);
    await doc.send([rename("bd_b", "Old light", 3)]);
    expect(doc.store.getState().undoable).toBe(2);
  });

  it("takes the history out of the tab's storage once the answer to a batch of a document that was dropped meanwhile tells that the server's seq went back, rather than leave it for the next document", async () => {
    const answer = Promise.withResolvers<unknown>();
    serve({
      ...tree([board("bd_a", "Harbour"), board("bd_b", "Lighthouse")]),
      applyCommands: inTurn(
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        answer.promise,
      ),
    });
    const { doc } = await open();
    await doc.send([rename("bd_a", "Harbour at night", 3)]);
    await flush();
    const key = historyKey(testSession.user_id, testProject.id);
    expect(window.sessionStorage.getItem(key)).not.toBeNull();
    const sending = doc.send([rename("bd_b", "Old light", 3)]);
    await flush();
    doc.dispose();
    // The database was restored from a backup at seq 1, before the first
    // rename, after which the second applies as seq 2.
    answer.resolve(
      applied(
        2,
        [{ id: "bd_b", rev: 4 }],
        [renameBack("bd_b", "Lighthouse", 4)],
      ),
    );
    await sending;
    await flush();
    expect(window.sessionStorage.getItem(key)).toBeNull();
  });
});

describe("the page's documents", () => {
  /** Returns the page's documents over a fake channel, with the subscribers that its documents gave it. */
  function documentsOf(storage?: Storage) {
    const log = createErrorLog();
    const queryClient = createQueryClient(log);
    queryClient.setQueryData(sessionQuery.queryKey, testSession);
    const realtime = fakeRealtime();
    const subscribers: Subscriber[] = [];
    const subscribe = realtime.subscribe;
    realtime.subscribe = (projectId, subscriber) => {
      subscribers.push(subscriber);
      return subscribe(projectId, subscriber);
    };
    const documents = new Documents({ queryClient, realtime, log, storage });
    // As the document that open makes.
    onTestFinished(() => {
      documents.close();
      window.sessionStorage.clear();
    });
    return { documents, subscribers, queryClient, realtime };
  }

  it("drop every document, and have the channel's socket opened anew, once the page's session is of another account, so that the next documents do not follow their projects as the account before", async () => {
    serve(tree([board("bd_a", "Harbour")]));
    const { documents, queryClient, realtime } = documentsOf();
    const reconnect = vi.spyOn(realtime, "reconnect");
    const doc = documents.get(testProject.id);
    await doc.ready;
    expect(realtime.subscribed(testProject.id)).toBe(true);
    const other = { ...testSession, user_id: "usr_other" };
    queryClient.setQueryData(sessionQuery.queryKey, other);
    expect(realtime.subscribed(testProject.id)).toBe(false);
    expect(reconnect).toHaveBeenCalledOnce();
    expect(documents.get(testProject.id)).not.toBe(doc);
  });

  it("make the document of a project anew once the one that they had found the project gone, and no page shows it", async () => {
    serve(tree([board("bd_a", "Harbour")]));
    const { documents, subscribers } = documentsOf();
    const doc = documents.get(testProject.id);
    await doc.ready;
    const release = documents.acquire(doc);
    subscribers.at(-1)?.gone();
    expect(doc.store.getState().gone).toBe(true);
    // The page that shows it shows the page of no page.
    expect(documents.get(testProject.id)).toBe(doc);
    release?.();
    const again = documents.get(testProject.id);
    expect(again).not.toBe(doc);
    expect(again.store.getState().gone).toBe(false);
  });

  it("keep no document that they dropped since they gave it, as with every other once the session is of another account, so that the page asks for the one that they have now, rather than show one while they keep another", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    serve(tree([board("bd_a", "Harbour")]));
    const { documents } = documentsOf();
    const doc = documents.get(testProject.id);
    documents.clear();
    expect(documents.acquire(doc)).toBeUndefined();
    const again = documents.get(testProject.id);
    expect(again).not.toBe(doc);
    expect(documents.acquire(again)).toBeTypeOf("function");
    await vi.advanceTimersByTimeAsync(keptUnshown + 1);
    expect(documents.get(testProject.id)).toBe(again);
  });

  it("leave the steps that the project's next document kept in the tab's storage once a document that they dropped while it read the project's seq finds by it that the server's seq went back, rather than take them out with its own", async () => {
    let reads = 0;
    const check = Promise.withResolvers<unknown>();
    serve({
      getProject: () => (++reads === 3 ? check.promise : testProject),
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", "Harbour")]),
      applyCommands: inTurn(
        applied(
          3,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
        applied(
          2,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
      ),
    });
    const before = await open();
    await before.doc.send([rename("bd_a", "Harbour at night", 3)]);
    before.doc.dispose();
    const { documents, queryClient } = documentsOf(window.sessionStorage);
    // The page's read of the project, as of before the rename, which the
    // query client kept, as it does a while once the document has gone.
    queryClient.setQueryData(
      projectQuery(testProject.id).queryKey,
      testProject,
    );
    const dropped = documents.get(testProject.id);
    await dropped.ready;
    expect(dropped.store.getState().undoable).toBe(1);
    expect(reads).toBe(3);
    // The documents are dropped while the read of the seq is under way, as
    // once the session is of another account and back, and the database is
    // restored from a backup of before the rename, which the project's next
    // document finds itself, before the user renames the board again.
    documents.clear();
    restored(1);
    const doc = documents.get(testProject.id);
    await doc.load("tree");
    await vi.waitFor(() => expect(doc.store.getState().undoable).toBe(0));
    await doc.send([rename("bd_a", "Harbour at dusk", 3)]);
    await flush();
    const key = historyKey(testSession.user_id, testProject.id);
    expect(
      JSON.parse(window.sessionStorage.getItem(key) ?? "null"),
    ).toMatchObject({
      undo: [{ seqs: [2] }],
    });
    // The dropped document's read tells of the restore only now.
    check.resolve(testProject);
    await flush();
    await flush();
    expect(
      JSON.parse(window.sessionStorage.getItem(key) ?? "null"),
    ).toMatchObject({
      undo: [{ seqs: [2] }],
    });
  });

  it("keep a document that no page shows while it reads the project's seq, as once its first read of the project is of a seq before the history kept over a reload, longer than they keep one otherwise, so that a restore that the read tells of takes the steps out of the document that the page shows once it is back, rather than out of the tab's storage alone, under the project's next document, which read them from there meanwhile", async () => {
    let reads = 0;
    const check = Promise.withResolvers<unknown>();
    serve({
      getProject: () => (++reads === 3 ? check.promise : testProject),
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", "Harbour")]),
      applyCommands: () =>
        applied(
          3,
          [{ id: "bd_a", rev: 4 }],
          [renameBack("bd_a", "Harbour", 4)],
        ),
    });
    const before = await open();
    await before.doc.send([rename("bd_a", "Harbour at night", 3)]);
    before.doc.dispose();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { documents, queryClient } = documentsOf(window.sessionStorage);
    // The page's read of the project, as of before the rename, which the
    // query client kept, as it does a while once the document has gone.
    queryClient.setQueryData(
      projectQuery(testProject.id).queryKey,
      testProject,
    );
    const doc = documents.get(testProject.id);
    await doc.ready;
    expect(doc.store.getState().undoable).toBe(1);
    await vi.advanceTimersByTimeAsync(keptUnshown + 1);
    expect(reads).toBe(3);
    expect(documents.get(testProject.id)).toBe(doc);
    // The database was restored from a backup at seq 1, before the rename,
    // which the read tells of.
    restored(1);
    check.resolve(testProject);
    await vi.advanceTimersByTimeAsync(0);
    expect(documents.get(testProject.id)).toBe(doc);
    expect(doc.store.getState()).toMatchObject({ undoable: 0, redoable: 0 });
    await vi.advanceTimersByTimeAsync(keptUnshown + 1);
    expect(documents.get(testProject.id)).not.toBe(doc);
  });

  it("keep a document that no page shows while it reads what a route's loader waits for, longer than they keep one otherwise", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const boards = Promise.withResolvers<unknown>();
    serve({
      getProject: () => testProject,
      listFolders: () => page([]),
      listBoards: () => boards.promise,
    });
    const { documents } = documentsOf();
    const doc = documents.get(testProject.id);
    const loaded = doc.load("tree");
    await vi.advanceTimersByTimeAsync(keptUnshown + 1);
    expect(documents.get(testProject.id)).toBe(doc);
    boards.resolve(page([]));
    await loaded;
    await vi.advanceTimersByTimeAsync(keptUnshown + 1);
    expect(documents.get(testProject.id)).not.toBe(doc);
  });

  it("keep a document that no page shows while it reads the project anew, as a board's loader waits for before it says that there is no such board, longer than they keep one otherwise", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    let reads = 0;
    const again = Promise.withResolvers<unknown>();
    serve({
      getProject: () => (++reads === 1 ? testProject : again.promise),
      listFolders: () => page([]),
      listBoards: () => page([board("bd_a", "Harbour")]),
    });
    const { documents } = documentsOf();
    const doc = documents.get(testProject.id);
    await doc.load("tree");
    const refreshed = doc.refresh();
    await vi.advanceTimersByTimeAsync(keptUnshown + 1);
    expect(documents.get(testProject.id)).toBe(doc);
    again.resolve(testProject);
    await refreshed;
    expect(shown(doc, "bd_a")).toMatchObject({ name: "Harbour" });
    await vi.advanceTimersByTimeAsync(keptUnshown + 1);
    expect(documents.get(testProject.id)).not.toBe(doc);
  });

  it("keep a document that no page shows while a batch of the page's is under way, longer than they keep one otherwise, so that its answer joins the history that the tab's storage keeps", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const answer = Promise.withResolvers<unknown>();
    serve({
      ...tree([board("bd_a", "Harbour")]),
      applyCommands: () => answer.promise,
    });
    const { documents } = documentsOf(window.sessionStorage);
    const doc = documents.get(testProject.id);
    await doc.load("tree");
    const sent = doc.send([rename("bd_a", "Harbour at night", 3)]);
    await vi.advanceTimersByTimeAsync(keptUnshown + 1);
    expect(documents.get(testProject.id)).toBe(doc);
    answer.resolve(
      applied(2, [{ id: "bd_a", rev: 4 }], [renameBack("bd_a", "Harbour", 4)]),
    );
    await sent;
    const kept = window.sessionStorage.getItem(
      historyKey(testSession.user_id, testProject.id),
    );
    expect(JSON.parse(kept ?? "null")).toMatchObject({
      undo: [{ seqs: [2] }],
    });
    await vi.advanceTimersByTimeAsync(keptUnshown + 1);
    expect(documents.get(testProject.id)).not.toBe(doc);
  });
});
