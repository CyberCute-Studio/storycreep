import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Board,
  type CommandBody,
  type CommandOutcomeBody,
  type CommandResultBody,
  type Component,
  type Connection,
  NetworkError,
  type Node,
} from "@storycreep/shared/api";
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
import { createQueryClient, sessionQuery } from "../api";
import { createErrorLog } from "../errors/log";
import { OfflineDatabase } from "../offline/db";
import { deviceQueue, pageLocks } from "../offline/queue";
import { testSession } from "../test/app";
import { fakeApi, refused, testProject } from "../test/fake";
import { boardPart } from "./doc";
import type { QueueStore } from "./queue";
import {
  atTop,
  choicesOf,
  entitySetOf,
  foldersAbove,
  holdersOf,
  intersects,
  keysChanged,
  namesChanged,
  namesRead,
  projectWide,
  type ReviewItem,
  refersTo,
  restoreTypeOf,
} from "./review";
import { type Command, ConflictError, ProjectDocument } from "./store";

// The review queue of the changes made offline that the server refused for
// what they do (PRD FR-OFF-04, plan note N99), over the IndexedDB of
// fake-indexeddb and a fake server of boards, nodes, and connections, with
// revisions and idempotency, which answers both forms of the command
// endpoint: the queue is replayed by its batches, those of disjoint entity
// sets in one request of the list of batches; a batch refused for a
// revision that changed elsewhere where what it changes changed too needs
// review, holding the batches that touch what it touches, while the others
// go on; the user keeps mine, which sends it anew superseding the refused
// commands, keeps theirs, which discards it into the discarded changes, or
// restores what it changes from the trash; and the queue shrinks only as a
// batch applies or the user decides.

const time = "2026-11-27T10:00:00Z";
const user = testSession.user_id;
const created = "2026-11-01T10:00:00Z";

let factory: IDBFactory;
/** The time that the documents read, as their batches are made. */
let clock = time;

beforeEach(() => {
  factory = new IDBFactory();
  globalThis.indexedDB = factory;
  clock = time;
});

afterEach(() => {
  vi.restoreAllMocks();
});

function board(id: string, name: string): Board {
  return {
    id,
    project_id: testProject.id,
    name,
    slug: id.slice("bd_".length),
    description: "",
    color: "none",
    order: "V",
    rev: 3,
    created_at: created,
    updated_at: created,
  };
}

function node(id: string, title: string): Node {
  return {
    id,
    project_id: testProject.id,
    board_id: "bd_a",
    type: "element",
    kind: "dialogue",
    title,
    text: { type: "doc", content: [{ type: "paragraph" }] },
    color: "none",
    tags: [],
    position: { x: 0, y: 0 },
    is_ending: false,
    rev: 3,
    created_at: created,
    updated_at: created,
  };
}

/** An entity as the fake server keeps it: in the trash once deleted_at is set, and gone for good once purged. */
interface Kept {
  /** A branch output is kept of its own, as its node's outputs list it too. */
  kind:
    | "boards"
    | "nodes"
    | "connections"
    | "outputs"
    | "components"
    | "variables";
  entity: Record<string, unknown> & { id: string; rev: number };
  purged?: boolean;
}

/** A request of the command endpoint, as the fake server took it. */
interface Request {
  multi: boolean;
  batches: CommandBody[][];
  /** Whether each batch was marked as an offline replay (offline_replay). */
  offline: boolean[];
}

/**
 * The fake server of the test project: the boards bd_a, bd_b, and bd_c,
 * and the nodes nd_a and nd_b on bd_a, each at revision 3. A batch whose
 * commands expect revisions that the entities no longer have is refused
 * with revision_conflict, its details as the server gives them; one whose
 * commands were all applied is answered with already_applied, as once its
 * idempotency record has been pruned; any other applies. before, if set,
 * is asked of each request first, and may throw for it, as for no answer;
 * after, if set, once it applied, and may throw too, as for an answer lost.
 */
class FakeServer {
  seq = testProject.seq;
  readonly kept = new Map<string, Kept>();
  readonly applied = new Map<string, number>();
  readonly requests: Request[] = [];
  /** Refuses the batch of commands otherwise, as for a limit, if it returns an error. */
  refuse?: (commands: CommandBody[]) => Error | undefined;
  before?: (request: Request) => void;
  after?: (request: Request) => void;

  constructor() {
    for (const b of [
      board("bd_a", "Harbour"),
      board("bd_b", "Quay"),
      board("bd_c", "Pier"),
    ]) {
      this.kept.set(b.id, { kind: "boards", entity: { ...b } });
    }
    for (const n of [node("nd_a", "Keeper"), node("nd_b", "Lamp")]) {
      this.kept.set(n.id, { kind: "nodes", entity: { ...n } });
    }
  }

  /** Changes the entity of id elsewhere, as another session does, to the next revision. */
  change(id: string, fields: Record<string, unknown>): void {
    const kept = this.kept.get(id) as Kept;
    kept.entity = { ...kept.entity, ...fields, rev: kept.entity.rev + 1 };
    this.seq++;
  }

  /** Takes the entity of id to the trash elsewhere. */
  trash(id: string): void {
    this.change(id, { deleted_at: "2026-11-27T11:00:00Z" });
  }

  /** Purges the entity of id from the trash, after which it no longer exists. */
  purge(id: string): void {
    (this.kept.get(id) as Kept).purged = true;
    this.seq++;
  }

  /** Returns the entity of id as the server has it outside the trash, or undefined. */
  live(id: string): Record<string, unknown> | undefined {
    const kept = this.kept.get(id);
    return kept === undefined ||
      kept.purged ||
      kept.entity.deleted_at !== undefined
      ? undefined
      : kept.entity;
  }

  /** Answers a request of the command endpoint, of either form. */
  answer(body: {
    commands?: CommandBody[];
    batches?: { commands: CommandBody[]; offline_replay?: boolean }[];
    offline_replay?: boolean;
  }): unknown {
    const request: Request =
      body.batches === undefined
        ? {
            multi: false,
            batches: [structuredClone(body.commands ?? [])],
            offline: [body.offline_replay === true],
          }
        : {
            multi: true,
            batches: body.batches.map((b) => structuredClone(b.commands)),
            offline: body.batches.map((b) => b.offline_replay === true),
          };
    this.requests.push(request);
    this.before?.(request);
    if (!request.multi) {
      const result = this.batch(request.batches[0] ?? []);
      this.after?.(request);
      return result;
    }
    const results = request.batches.map((commands): CommandOutcomeBody => {
      try {
        const { undo, revisions, ...result } = this.batch(commands);
        return { ...result, revisions: revisions ?? [], undo };
      } catch (error) {
        return {
          status: "rejected",
          ...((error as { error?: CommandOutcomeBody["error"] }).error ===
          undefined
            ? {}
            : {
                error: (error as { error: CommandOutcomeBody["error"] }).error,
              }),
        };
      }
    });
    this.after?.(request);
    return { results };
  }

  /** Applies a batch, or refuses it, as the command endpoint does one batch. */
  private batch(commands: CommandBody[]): CommandResultBody {
    if (commands.every((c) => this.applied.has(c.command_id))) {
      const touched = new Set(commands.flatMap((c) => [...entitySetOf([c])]));
      return {
        status: "already_applied",
        seq: Math.max(
          ...commands.map((c) => this.applied.get(c.command_id) ?? 0),
        ),
        revisions: [...touched].flatMap((id) => {
          const kept = this.live(id);
          return kept === undefined ? [] : [{ id, rev: kept.rev as number }];
        }),
        not_reconnected: [],
        undo: null,
      };
    }
    const refusal = this.refuse?.(commands);
    if (refusal !== undefined) {
      throw refusal;
    }
    const conflicts: Record<string, unknown>[] = [];
    const states: Record<string, unknown> = {};
    commands.forEach((command, i) => {
      for (const [id, rev] of Object.entries(command.expected_rev ?? {})) {
        const kept = this.kept.get(id);
        if (kept === undefined || kept.purged) {
          conflicts.push({
            command: i,
            command_id: command.command_id,
            type: command.type,
            id,
            expected_rev: rev,
            exists: false,
          });
        } else if (kept.entity.rev !== rev) {
          conflicts.push({
            command: i,
            command_id: command.command_id,
            type: command.type,
            id,
            expected_rev: rev,
            exists: true,
            current_rev: kept.entity.rev,
          });
          states[id] = kept.entity;
        }
      }
    });
    if (conflicts.length > 0) {
      throw refused(409, {
        code: "revision_conflict",
        details: { conflicts, states },
      });
    }
    const changed = new Map<string, number>();
    const bump = (id: string, fields: Record<string, unknown>) => {
      const kept = this.kept.get(id) as Kept;
      kept.entity = { ...kept.entity, ...fields, rev: kept.entity.rev + 1 };
      changed.set(id, kept.entity.rev);
    };
    for (const command of commands) {
      const p = command.payload as Record<string, unknown> & { id: string };
      switch (command.type) {
        case "board.rename":
          bump(p.id, { name: p.name });
          break;
        case "board.move":
          bump(p.id, { folder_id: p.folder_id, order: p.order ?? "Z" });
          break;
        case "node.update":
          bump(p.id, {
            ...(p.title === undefined ? {} : { title: p.title }),
            ...(p.text === undefined ? {} : { text: p.text }),
            ...(p.color === undefined ? {} : { color: p.color }),
          });
          break;
        case "node.create":
          this.kept.set(p.id, {
            kind: "nodes",
            entity: { ...node(p.id, (p.title as string) ?? ""), rev: 1 },
          });
          changed.set(p.id, 1);
          break;
        case "node.delete":
          bump(p.id, { deleted_at: "2026-11-27T12:00:00Z" });
          break;
        case "node.restore":
        case "board.restore": {
          const kept = this.kept.get(p.id) as Kept;
          // A node of a board in the trash comes back only with its board,
          // as the server refuses it otherwise.
          const board = this.kept.get(kept.entity.board_id as string);
          if (
            command.type === "node.restore" &&
            board?.entity.deleted_at !== undefined
          ) {
            throw refused(422, {
              code: "validation_failed",
              message: "restore the board first",
            });
          }
          const { deleted_at: _, ...rest } = kept.entity;
          kept.entity = { ...rest, id: p.id, rev: kept.entity.rev + 1 };
          changed.set(p.id, kept.entity.rev);
          break;
        }
        case "branch_output.restore": {
          // An output comes back only with its branch and its board, as the
          // server refuses it otherwise.
          const kept = this.kept.get(p.id) as Kept;
          const branch = this.kept.get(kept.entity.node_id as string);
          const board = this.kept.get(branch?.entity.board_id as string);
          if (
            board?.entity.deleted_at !== undefined ||
            branch?.entity.deleted_at !== undefined
          ) {
            throw refused(422, {
              code: "validation_failed",
              message: "restore the board first",
            });
          }
          const { deleted_at: _, ...rest } = kept.entity;
          kept.entity = { ...rest, id: p.id, rev: kept.entity.rev + 1 };
          changed.set(p.id, kept.entity.rev);
          break;
        }
        case "branch_output.update":
          bump(p.id, { condition: { source: p.condition, is_valid: true } });
          break;
        case "branch_output.reorder":
          bump(p.id, { order: p.order });
          break;
        case "branch_output.delete":
          bump(p.id, { deleted_at: "2026-11-27T12:00:00Z" });
          break;
        case "component.set_attribute":
          bump(p.id, {
            attributes: {
              ...(this.live(p.id)?.attributes as object),
              [p.attribute_id as string]: p.value,
            },
          });
          break;
        case "variable.retype":
          bump(p.id, { type: p.type, default: p.default });
          break;
        // The expressions that name a variable are none that the fake keeps.
        case "variable.rename":
          break;
        case "connection.create": {
          const connection: Connection = {
            id: p.id,
            project_id: testProject.id,
            board_id: "bd_a",
            from_node_id: p.from_node_id as string,
            from_port: "out",
            to_node_id: p.to_node_id as string,
            order: "V",
            label: { type: "doc", content: [{ type: "paragraph" }] },
            rev: 1,
            created_at: created,
            updated_at: created,
          };
          this.kept.set(p.id, {
            kind: "connections",
            entity: connection as unknown as Kept["entity"],
          });
          changed.set(p.id, 1);
          break;
        }
        default:
          throw new Error(`the fake server applies no ${command.type}`);
      }
    }
    this.seq++;
    for (const command of commands) {
      this.applied.set(command.command_id, this.seq);
    }
    return {
      status: "applied",
      seq: this.seq,
      revisions: [...changed].map(([id, rev]) => ({ id, rev })),
      not_reconnected: [],
      undo: [],
    };
  }

  /** Has the page's API answered by this server, as of its seq. */
  serve(): void {
    const listOf = (kind: Kept["kind"], board?: string) =>
      [...this.kept.values()]
        .filter(
          (k) =>
            k.kind === kind &&
            !k.purged &&
            k.entity.deleted_at === undefined &&
            (board === undefined || k.entity.board_id === board),
        )
        .map((k) => k.entity);
    const one = (id: string) => {
      const kept = this.live(id);
      if (kept === undefined) {
        throw refused(404, { code: "not_found" });
      }
      return kept;
    };
    fakeApi((operation, input) => {
      const path = (input as { path?: Record<string, string> }).path ?? {};
      switch (operation) {
        case "getProject":
          return { ...testProject, seq: this.seq };
        case "listFolders":
          return { items: [], next_cursor: null };
        case "listBoards":
          return { items: listOf("boards"), next_cursor: null };
        case "listBoardNodes":
          return { items: listOf("nodes", path.board_id), next_cursor: null };
        case "listBoardConnections":
          return {
            items: listOf("connections", path.board_id),
            next_cursor: null,
          };
        case "listBoardAnnotations":
          return { items: [], next_cursor: null };
        case "listComponentTypes":
          return { items: [], next_cursor: null };
        case "listVariables":
          return { items: listOf("variables"), next_cursor: null };
        case "listComponents":
          // The list leaves out what the component's own read has.
          return {
            items: listOf("components").map(
              ({ attributes: _a, description: _d, ...listed }) => listed,
            ),
            next_cursor: null,
          };
        case "getComponent":
          return one(path.component_id as string);
        case "getBoard":
          return one(path.board_id as string);
        case "getNode":
          return one(path.node_id as string);
        case "getConnection":
          return one(path.connection_id as string);
        case "applyCommands":
          return this.answer(
            (input as { body: Parameters<FakeServer["answer"]>[0] }).body,
          );
      }
      throw new Error(`unexpected ${operation}`);
    });
  }
}

/** The browser's connection, as the documents read it and hear of it. */
function connection(online: boolean) {
  const listeners = new Set<(online: boolean) => void>();
  const state = {
    online,
    set(now: boolean) {
      state.online = now;
      for (const listener of listeners) {
        listener(now);
      }
    },
    listen(listener: (online: boolean) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return state;
}

/**
 * Opens the document of the test project, as a page of the test account
 * does, over the device's database db, or the queue given, with the tree
 * and the board bd_a read, or the tree alone, as on another page of the
 * project than the board's, where board says not, or neither, as on the
 * page of the components, where tree says not either.
 */
async function open(
  db: OfflineDatabase,
  net: ReturnType<typeof connection>,
  queue: QueueStore | undefined = deviceQueue(db, {
    secure: true,
    locks: pageLocks(),
  }),
  checkSession?: () => void,
  board = true,
  tree = true,
) {
  const log = createErrorLog();
  const queryClient = createQueryClient(log);
  queryClient.setQueryData(sessionQuery.queryKey, testSession);
  const doc = new ProjectDocument(testProject.id, {
    queryClient,
    log,
    now: () => clock,
    online: () => net.online,
    onConnection: (listener) => net.listen(listener),
    queue,
    random: () => 0.01,
    ...(checkSession === undefined ? {} : { checkSession }),
  });
  onTestFinished(() => doc.dispose());
  await doc.ready;
  if (tree) {
    await doc.load("tree");
  }
  if (board) {
    await doc.load(boardPart("bd_a"));
  }
  return { doc, log };
}

/** Resolves once doc's state passes check. */
function until(
  doc: ProjectDocument,
  check: (state: ReturnType<ProjectDocument["store"]["getState"]>) => boolean,
): Promise<void> {
  return vi.waitFor(() => {
    expect(check(doc.store.getState())).toBe(true);
  });
}

function rename(id: string, name: string): Command {
  return {
    type: "board.rename",
    payload: { id, name },
    expected_rev: { [id]: 3 },
  };
}

function retitle(id: string, title: string, rev = 3): Command {
  return {
    type: "node.update",
    payload: { id, title },
    expected_rev: { [id]: rev },
  };
}

/** Returns the command that adds a node of id to board. */
function added(id: string, title: string, board = "bd_a"): Command {
  return {
    type: "node.create",
    payload: {
      id,
      board_id: board,
      type: "element",
      title,
      position: { x: 0, y: 0 },
    },
  };
}

/** A schema of the API's document, as far as idFields reads it. */
interface Schema {
  $ref?: string;
  type?: string;
  enum?: string[];
  description?: string;
  oneOf?: Schema[];
  items?: Schema;
  properties?: Record<string, Schema>;
}

/**
 * Returns each field of the payloads of the API's commands that holds the ID
 * of an entity, by its name or as its description says, at any depth, as its
 * path, with the types of the commands that have it; but a payload's own id,
 * of what the command is of, and what the document holds none of: an asset,
 * or another project. A mention or a value of a text, and a clipboard, are
 * each one, as they hold nothing but IDs that are read alike. The keys of an
 * object that holds values by IDs are none, as they are always the entities
 * themselves.
 */
function idFields(): Map<string, string[]> {
  const { schemas } = (
    JSON.parse(
      readFileSync(
        join(import.meta.dirname, "../../../../schema/api/v1/openapi.json"),
        "utf8",
      ),
    ) as { components: { schemas: Record<string, Schema> } }
  ).components;
  const read = (schema: Schema): Schema =>
    schema.$ref === undefined
      ? schema
      : {
          ...read(schemas[schema.$ref.split("/").at(-1) as string] as Schema),
          ...schema,
        };
  const found = new Map<string, string[]>();
  const note = (type: string, path: readonly string[]) => {
    const types = found.get(path.join(".")) ?? [];
    found.set(path.join("."), [...new Set([...types, type])].sort());
  };
  const walk = (
    of: Schema,
    type: string,
    path: readonly string[],
    within: readonly string[],
  ) => {
    if (of.$ref !== undefined && within.includes(of.$ref)) {
      return;
    }
    const schema = read(of);
    const inside = of.$ref === undefined ? within : [...within, of.$ref];
    const name = path.at(-1) ?? "";
    // A mention or a value of a text, and a clipboard, each whole, but not a
    // mark's link, which holds no ID.
    if (name === "clipboard" || (name === "attrs" && path.at(-2) !== "marks")) {
      note(type, path);
      return;
    }
    if (
      schema.type === "string" &&
      (/(^|_)ids?$|^(ref|attribute|from_port)$/.test(name) ||
        /^The (new )?ID of/.test(schema.description ?? "")) &&
      !/^(project_id|.*_asset_id)$/.test(name) &&
      path.join(".") !== "id"
    ) {
      note(type, path);
    }
    for (const inner of [schema.items, ...(schema.oneOf ?? [])]) {
      if (inner !== undefined) {
        walk(inner, type, path, inside);
      }
    }
    for (const [field, inner] of Object.entries(schema.properties ?? {})) {
      // A text holds texts, whose mentions are the same fields at any depth.
      walk(
        inner,
        type,
        field === "content" && path.at(-1) === "content"
          ? path
          : [...path, field],
        inside,
      );
    }
  };
  for (const command of read(schemas.CommandBody as Schema).oneOf ?? []) {
    const { type, payload } = read(command).properties as {
      type: Schema;
      payload: Schema;
    };
    walk(payload, type.enum?.[0] as string, [], []);
  }
  return new Map([...found].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The titles of the nodes, as the page shows them. */
function shownTitle(doc: ProjectDocument, id: string): string | undefined {
  return doc.store.getState().view.nodes.get(id)?.title;
}

/** Returns the first batch of the request of server at, as Array.at counts. */
function sentBatch(server: FakeServer, at: number): CommandBody[] {
  return server.requests.at(at)?.batches[0] ?? [];
}

/** Returns the name that the first command of commands, a rename, gives. */
function nameOf(commands: readonly CommandBody[]): string | undefined {
  return (commands[0]?.payload as { name?: string } | undefined)?.name;
}

/** Resolves to the records of the test account's queue that the device keeps. */
function kept(db: OfflineDatabase) {
  return db.queued(user, testProject.id);
}

describe("the review queue of the changes made offline", () => {
  // Verifies: FR-OFF-04/AC1
  it("applies offline edits of nodes A and B silently where the server changed B alone, and lists B in the review queue exactly once", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_a", "Keeper of the light")]);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    server.change("nd_b", { title: "Lamp, broken" });
    net.set(true);
    await until(doc, (s) => s.review === 1 && s.queued === 1);
    // Both in one request, as their entity sets are disjoint.
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.multi).toBe(true);
    expect(server.requests[0]?.batches).toHaveLength(2);
    expect(server.live("nd_a")?.title).toBe("Keeper of the light");
    expect(server.live("nd_b")?.title).toBe("Lamp, broken");
    const items = doc.reviewItems();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: "conflict",
      held: [],
      entities: [
        {
          id: "nd_b",
          state: "changed",
          fields: [
            {
              field: "title",
              base: "Lamp",
              mine: "Lamp, lit",
              theirs: "Lamp, broken",
              changedMine: true,
              changedTheirs: true,
            },
          ],
        },
      ],
    });
    expect(choicesOf("conflict")).toEqual(["mine", "theirs"]);
    // Nothing is applied or discarded meanwhile: the page shows the change
    // as the user made it, and the device keeps it, over a reload too.
    expect(shownTitle(doc, "nd_b")).toBe("Lamp, lit");
    doc.dispose();
    await doc.lettingGo();
    const again = await open(db, net);
    await until(again.doc, (s) => s.review === 1);
    expect(again.doc.reviewItems().map((i) => i.id)).toEqual([items[0]?.id]);
    expect(server.requests).toHaveLength(1);
    await db.close();
  });

  // Verifies: FR-OFF-04/AC2
  it("keeps mine with a new command that has a new ID, the current revision, and supersedes the refused one, which applies", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    server.change("nd_b", { title: "Lamp, broken" });
    net.set(true);
    await until(doc, (s) => s.review === 1);
    const refusedBatch = sentBatch(server, 0);
    const [item] = doc.reviewItems();
    await doc.resolve((item as ReviewItem).id, "mine");
    await until(doc, (s) => s.queued === 0 && s.review === 0);
    expect(server.requests).toHaveLength(2);
    const [sent] = sentBatch(server, 1);
    const original = refusedBatch[0] as CommandBody;
    expect(sent?.command_id).not.toBe(original.command_id);
    expect(sent).toMatchObject({
      type: "node.update",
      payload: original.payload,
      expected_rev: { nd_b: 4 },
      supersedes: original.command_id,
    });
    expect(server.live("nd_b")?.title).toBe("Lamp, lit");
    expect(shownTitle(doc, "nd_b")).toBe("Lamp, lit");
    expect(await kept(db)).toEqual([]);
    expect(await doc.droppedBatches()).toEqual([]);
    await db.close();
  });

  // Verifies: NFR-OBS-02
  it("marks a batch kept offline as an offline replay, but not the user's keep mine of it, sent anew once online, unless the page cannot reach the server as the user decides", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    // Kept offline, and refused for a conflict as it is replayed: the user
    // keeps mine online, which is sent at once.
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    server.change("nd_b", { title: "Lamp, broken" });
    net.set(true);
    await until(doc, (s) => s.review === 1);
    const [first] = doc.reviewItems();
    await doc.resolve((first as ReviewItem).id, "mine");
    await until(doc, (s) => s.queued === 0 && s.review === 0);
    // Kept offline again, and refused again: the user keeps mine offline,
    // which the device keeps until the page reaches the server.
    net.set(false);
    await doc.send([retitle("nd_b", "Lamp, relit")]);
    server.change("nd_b", { title: "Lamp, out" });
    net.set(true);
    await until(doc, (s) => s.review === 1);
    net.set(false);
    const [second] = doc.reviewItems();
    await doc.resolve((second as ReviewItem).id, "mine");
    await vi.waitFor(async () => {
      const [kept] = await db.queued(user, testProject.id);
      expect(kept?.offline).toBe(true);
    });
    net.set(true);
    await until(doc, (s) => s.queued === 0 && s.review === 0);
    expect(server.requests.map((r) => r.offline)).toEqual([
      [true],
      [false],
      [true],
      [true],
    ]);
    expect(server.live("nd_b")?.title).toBe("Lamp, relit");
    await db.close();
  });

  // Verifies: FR-OFF-04/AC2
  it("keeps theirs by discarding the change, which the page then shows as the server has it, and records it in the discarded changes, which a reload still lists", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    server.change("nd_b", { title: "Lamp, broken" });
    net.set(true);
    await until(doc, (s) => s.review === 1);
    const refusedBatch = sentBatch(server, 0);
    const [item] = doc.reviewItems();
    clock = "2026-11-27T13:00:00Z";
    await doc.resolve((item as ReviewItem).id, "theirs");
    await until(doc, (s) => s.queued === 0 && s.review === 0);
    expect(server.requests).toHaveLength(1);
    expect(shownTitle(doc, "nd_b")).toBe("Lamp, broken");
    expect(await kept(db)).toEqual([]);
    const dropped = await doc.droppedBatches();
    expect(dropped).toMatchObject([
      {
        id: item?.id,
        time,
        dropped_at: "2026-11-27T13:00:00Z",
        choice: "theirs",
        commands: refusedBatch,
        refusal: { status: 409, error: { code: "revision_conflict" } },
      },
    ]);
    // A tab whose document another tab's holds the queue of lists them too,
    // as they need not the queue's lock.
    const refusing = deviceQueue(db, {
      secure: true,
      locks: pageLocks(),
    }) as QueueStore;
    const other = await open(db, net, {
      ...refusing,
      hold: () => Promise.reject(new DOMException("No lock.", "AbortError")),
    });
    expect((await other.doc.droppedBatches()).map((d) => d.id)).toEqual([
      item?.id,
    ]);
    other.doc.dispose();
    await other.doc.lettingGo();
    doc.dispose();
    await doc.lettingGo();
    const again = await open(db, net);
    expect((await again.doc.droppedBatches()).map((d) => d.id)).toEqual([
      item?.id,
    ]);
    await again.doc.clearDropped();
    expect(await again.doc.droppedBatches()).toEqual([]);
    await db.close();
  });

  describe("keeps theirs, where the user changed the same node again while the conflict waited,", () => {
    /** Has the retitling of the node B refused for another's, and wait in the review, and then changes the node by then. */
    async function changedSince(then: Command) {
      const server = new FakeServer();
      server.serve();
      const net = connection(false);
      const db = new OfflineDatabase();
      const opened = await open(db, net);
      await opened.doc.send([retitle("nd_b", "Lamp, lit")]);
      server.change("nd_b", { title: "Lamp, broken" });
      net.set(true);
      await until(opened.doc, (s) => s.review === 1);
      await opened.doc.send([then]);
      await until(opened.doc, (s) => s.queued === 2);
      return { ...opened, server, net, db };
    }
    const only = (doc: ProjectDocument) => {
      const items = doc.reviewItems();
      expect(items).toHaveLength(1);
      return items[0] as ReviewItem;
    };

    // Verifies: FR-OFF-04/AC2
    it("and asks of that change too where it changes what they kept, rather than write it over theirs", async () => {
      const { doc, server, db } = await changedSince(
        retitle("nd_b", "Lamp, relit", 4),
      );
      await doc.resolve(only(doc).id, "theirs");
      await until(doc, (s) => s.queued === 1 && s.review === 1);
      expect(server.live("nd_b")?.title).toBe("Lamp, broken");
      const again = only(doc);
      expect(again.entities[0]?.fields).toMatchObject([
        { field: "title", mine: "Lamp, relit", theirs: "Lamp, broken" },
      ]);
      await doc.resolve(again.id, "theirs");
      await until(doc, (s) => s.queued === 0 && s.review === 0);
      expect(shownTitle(doc, "nd_b")).toBe("Lamp, broken");
      expect(server.live("nd_b")?.title).toBe("Lamp, broken");
      await db.close();
    });

    it("and asks of it so over a reload after the decision too, as the device keeps it as made on what the page showed", async () => {
      const { doc, server, net, db } = await changedSince(
        retitle("nd_b", "Lamp, relit", 4),
      );
      net.set(false);
      expect((await kept(db)).map((b) => b.commands[0]?.expected_rev)).toEqual([
        { nd_b: 3 },
        { nd_b: 3 },
      ]);
      await doc.resolve(only(doc).id, "theirs");
      doc.dispose();
      await doc.lettingGo();
      const reloaded = await open(db, net);
      net.set(true);
      await until(reloaded.doc, (s) => s.queued === 1 && s.review === 1);
      expect(server.live("nd_b")?.title).toBe("Lamp, broken");
      await db.close();
    });

    it("and sends that change without asking where it changes nothing that they kept", async () => {
      const { doc, server, db } = await changedSince({
        type: "node.update",
        payload: { id: "nd_b", color: "blue" },
        expected_rev: { nd_b: 4 },
      });
      await doc.resolve(only(doc).id, "theirs");
      await until(doc, (s) => s.queued === 0 && s.review === 0);
      expect(server.live("nd_b")).toMatchObject({
        title: "Lamp, broken",
        color: "blue",
      });
      await db.close();
    });

    it.each([
      ["", false],
      [", or put back by a redo since", true],
    ])(
      "and asks of that change alone, not of one after it that changes another field of it, though that change was moved back for what they kept%s",
      async (_, redone) => {
        const { doc, server, db } = await changedSince({
          type: "node.update",
          payload: { id: "nd_b", title: "Lamp, relit", color: "red" },
          expected_rev: { nd_b: 4 },
        });
        if (redone) {
          await doc.undo();
          await doc.redo();
        }
        await doc.send([
          {
            type: "node.update",
            payload: { id: "nd_b", color: "blue" },
            expected_rev: { nd_b: 4 },
          },
        ]);
        await until(doc, (s) => s.queued === 3);
        await doc.resolve(only(doc).id, "theirs");
        await until(doc, (s) => s.queued === 2 && s.review === 1);
        await doc.resolve(only(doc).id, "theirs");
        await until(doc, (s) => s.queued === 0 && s.review === 0);
        expect(server.live("nd_b")).toMatchObject({
          title: "Lamp, broken",
          color: "blue",
        });
        await db.close();
      },
    );

    it.each([
      ["asks of that change", retitle("nd_b", "Lamp, relit", 4), undefined],
      [
        "sends it where it changes nothing that they kept",
        {
          type: "node.update",
          payload: { id: "nd_b", color: "blue" },
          expected_rev: { nd_b: 4 },
        } as Command,
        "blue",
      ],
    ])(
      "and %s on a page that loaded anew since, and has not read the board",
      async (_, then, color) => {
        const { doc, server, net, db } = await changedSince(then);
        doc.dispose();
        await doc.lettingGo();
        const away = await open(db, net, undefined, undefined, false);
        await away.doc.resolve(only(away.doc).id, "theirs");
        await until(
          away.doc,
          color === undefined
            ? (s) => s.queued === 1 && s.review === 1
            : (s) => s.queued === 0 && s.review === 0,
        );
        expect(server.live("nd_b")).toMatchObject({
          title: "Lamp, broken",
          color: color ?? "none",
        });
        await db.close();
      },
    );

    it.each([
      [
        "asks on such a page of a branch output's condition too, whose refusal does not give the branch that holds it",
        { type: "branch_output.update", payload: { condition: "night" } },
        1,
        { condition: { source: "day", is_valid: true }, order: "W" },
      ],
      [
        "sends on such a page its place alone, though what they kept has it after another output, which the page does not hold",
        { type: "branch_output.reorder", payload: { order: "X" } },
        0,
        { condition: { source: "day", is_valid: true }, order: "X" },
      ],
    ])("and %s", async (_, then, review, left) => {
      const server = new FakeServer();
      const output = {
        id: "bo_x",
        node_id: "nd_c",
        kind: "if",
        condition: { source: "true", is_valid: true },
        order: "V",
        rev: 3,
        created_at: created,
        updated_at: created,
      };
      server.kept.set("nd_c", {
        kind: "nodes",
        entity: {
          ...node("nd_c", "Fork"),
          type: "branch",
          outputs: [output],
        } as unknown as Kept["entity"],
      });
      server.kept.set("bo_x", { kind: "outputs", entity: { ...output } });
      server.serve();
      const net = connection(false);
      const db = new OfflineDatabase();
      const { doc } = await open(db, net);
      await doc.send([
        {
          type: "branch_output.update",
          payload: { id: "bo_x", condition: "false" },
          expected_rev: { bo_x: 3 },
        },
      ]);
      server.change("bo_x", {
        kind: "elseif",
        condition: { source: "day", is_valid: true },
        order: "W",
      });
      net.set(true);
      await until(doc, (s) => s.review === 1);
      await doc.send([
        {
          type: then.type,
          payload: { id: "bo_x", ...then.payload },
          expected_rev: { bo_x: 4 },
        } as Command,
      ]);
      await until(doc, (s) => s.queued === 2);
      doc.dispose();
      await doc.lettingGo();
      const away = await open(db, net, undefined, undefined, false);
      await away.doc.resolve(only(away.doc).id, "theirs");
      await until(away.doc, (s) => s.queued === review && s.review === review);
      expect(server.live("bo_x")).toMatchObject(left);
      await db.close();
    });

    it("and asks of a component's value too on a page that loaded anew since, and has read the list of the components alone, which leaves the values out", async () => {
      const server = new FakeServer();
      server.kept.set("cmp_a", {
        kind: "components",
        entity: {
          id: "cmp_a",
          project_id: testProject.id,
          component_type_id: "ct_a",
          order: "V",
          key: "elara",
          name: "Elara",
          description: { type: "doc", content: [{ type: "paragraph" }] },
          attributes: { atr_a: 1 },
          rev: 3,
          created_at: created,
          updated_at: created,
        },
      });
      server.serve();
      const net = connection(false);
      const db = new OfflineDatabase();
      const { doc } = await open(db, net);
      await doc.readComponent("cmp_a");
      const give = (value: number, rev: number): Command => ({
        type: "component.set_attribute",
        payload: { id: "cmp_a", attribute_id: "atr_a", value },
        expected_rev: { cmp_a: rev },
      });
      await doc.send([give(10, 3)]);
      server.change("cmp_a", { attributes: { atr_a: 20 } });
      net.set(true);
      await until(doc, (s) => s.review === 1);
      await doc.send([give(11, 4)]);
      await until(doc, (s) => s.queued === 2);
      doc.dispose();
      await doc.lettingGo();
      const listed = await open(db, net);
      await listed.doc.load("components");
      await listed.doc.resolve(only(listed.doc).id, "theirs");
      await until(listed.doc, (s) => s.queued === 1 && s.review === 1);
      expect(server.live("cmp_a")?.attributes).toEqual({ atr_a: 20 });
      await db.close();
    });
  });

  describe("keeps theirs, while a form that the user opened before holds the change that they discard,", () => {
    /** Has the retitling of the node B refused for another's, and wait in the review, a form of it open meanwhile, and the user keep theirs. */
    async function formHeld() {
      const server = new FakeServer();
      server.serve();
      const net = connection(false);
      const db = new OfflineDatabase();
      const { doc } = await open(db, net);
      await doc.send([retitle("nd_b", "Lamp, lit")]);
      server.change("nd_b", { title: "Lamp, broken" });
      net.set(true);
      await until(doc, (s) => s.review === 1);
      const form = doc.store.getState().view.nodes.get("nd_b") as Node;
      expect(form).toMatchObject({ title: "Lamp, lit", rev: 4 });
      const [item] = doc.reviewItems();
      await doc.resolve((item as ReviewItem).id, "theirs");
      await until(doc, (s) => s.queued === 0);
      /** Saves what the form changes, as command. */
      const save = (command: Command) =>
        doc.send([command], {
          shown: [{ id: "nd_b", title: form.title, color: form.color }],
        });
      return { doc, server, net, db, save };
    }

    it("and asks of what the form put back to what it was before that change, which undo took out of the queue meanwhile and redo put back", async () => {
      const server = new FakeServer();
      server.serve();
      const net = connection(false);
      const db = new OfflineDatabase();
      const { doc } = await open(db, net);
      const was = shownTitle(doc, "nd_b") as string;
      await doc.send([retitle("nd_b", "Lamp, lit")]);
      server.change("nd_b", { title: "Lamp, broken" });
      net.set(true);
      await until(doc, (s) => s.review === 1);
      // Of a form that opened before the page heard of theirs.
      await doc.send([retitle("nd_b", was)], {
        shown: [{ id: "nd_b", title: "Lamp, lit" }],
      });
      await doc.undo();
      const [item] = doc.reviewItems();
      await doc.resolve((item as ReviewItem).id, "theirs");
      await until(doc, (s) => s.queued === 0);
      await expect(doc.redo()).rejects.toBeInstanceOf(ConflictError);
      expect(server.live("nd_b")?.title).toBe("Lamp, broken");
      await db.close();
    });

    it("and asks of that so where an earlier change of the page's own applied meanwhile, which moved what it expects", async () => {
      const server = new FakeServer();
      server.serve();
      const net = connection(false);
      const db = new OfflineDatabase();
      const { doc } = await open(db, net);
      const was = shownTitle(doc, "nd_b") as string;
      await doc.send([
        {
          type: "node.update",
          payload: { id: "nd_b", color: "red" },
          expected_rev: { nd_b: 3 },
        },
      ]);
      await doc.send([retitle("nd_b", "Lamp, lit")]);
      await doc.send([retitle("nd_b", was)], {
        shown: [{ id: "nd_b", title: "Lamp, lit" }],
      });
      await doc.undo();
      server.after = () => {
        server.after = undefined;
        server.change("nd_b", { title: "Lamp, broken" });
      };
      net.set(true);
      await until(doc, (s) => s.review === 1 && s.queued === 1);
      const [item] = doc.reviewItems();
      await doc.resolve((item as ReviewItem).id, "theirs");
      await until(doc, (s) => s.queued === 0);
      await expect(doc.redo()).rejects.toBeInstanceOf(ConflictError);
      expect(server.live("nd_b")).toMatchObject({
        title: "Lamp, broken",
        color: "red",
      });
      await db.close();
    });

    it("and refuses what the form of a component then changes of a value of it, though the page had read the list of the components alone before theirs, which leaves the values out", async () => {
      const server = new FakeServer();
      server.kept.set("cmp_a", {
        kind: "components",
        entity: {
          id: "cmp_a",
          project_id: testProject.id,
          component_type_id: "ct_a",
          order: "V",
          key: "elara",
          name: "Elara",
          description: { type: "doc", content: [{ type: "paragraph" }] },
          attributes: { atr_a: 1 },
          rev: 3,
          created_at: created,
          updated_at: created,
        },
      });
      server.serve();
      const net = connection(false);
      const db = new OfflineDatabase();
      const { doc } = await open(db, net);
      await doc.readComponent("cmp_a");
      const give = (value: number, rev: number): Command => ({
        type: "component.set_attribute",
        payload: { id: "cmp_a", attribute_id: "atr_a", value },
        expected_rev: { cmp_a: rev },
      });
      await doc.send([give(10, 3)]);
      doc.dispose();
      await doc.lettingGo();
      server.before = () => {
        throw refused(503, { code: "not_ready" });
      };
      const listed = await open(db, net);
      await listed.doc.load("components");
      server.change("cmp_a", { attributes: { atr_a: 20 } });
      server.before = undefined;
      net.set(true);
      await until(listed.doc, (s) => s.review === 1);
      const form = listed.doc.store
        .getState()
        .view.components.get("cmp_a") as Component;
      expect(form).toMatchObject({ attributes: { atr_a: 10 }, rev: 4 });
      const [item] = listed.doc.reviewItems();
      await listed.doc.resolve((item as ReviewItem).id, "theirs");
      await until(listed.doc, (s) => s.queued === 0);
      await expect(
        listed.doc.send([give(15, 4)], {
          shown: [{ id: "cmp_a", attributes: form.attributes }],
        }),
      ).rejects.toBeInstanceOf(ConflictError);
      expect(server.live("cmp_a")?.attributes).toEqual({ atr_a: 20 });
      await db.close();
    });

    it("and refuses what the form then changes of it, rather than write it over theirs", async () => {
      const { server, db, save } = await formHeld();
      const error = await save(retitle("nd_b", "Lamp, relit", 4)).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ConflictError);
      expect((error as ConflictError).overlaps[0]?.fields).toEqual([
        { field: "title", mine: "Lamp, relit", theirs: "Lamp, broken" },
      ]);
      expect(server.live("nd_b")?.title).toBe("Lamp, broken");
      await db.close();
    });

    it("and asks of it so once the page loaded anew before it was sent, as the device keeps it as made on what the form showed", async () => {
      const { doc, server, net, db, save } = await formHeld();
      net.set(false);
      await save(retitle("nd_b", "Lamp, relit", 4));
      expect((await kept(db)).map((b) => b.commands[0]?.expected_rev)).toEqual([
        { nd_b: 3 },
      ]);
      doc.dispose();
      await doc.lettingGo();
      const reloaded = await open(db, net);
      net.set(true);
      await until(reloaded.doc, (s) => s.queued === 1 && s.review === 1);
      expect(server.live("nd_b")?.title).toBe("Lamp, broken");
      expect(reloaded.doc.reviewItems()[0]?.entities[0]?.fields).toMatchObject([
        {
          field: "title",
          base: "Lamp, lit",
          mine: "Lamp, relit",
          theirs: "Lamp, broken",
        },
      ]);
      await db.close();
    });

    it("and sends what the form changes of another field without asking", async () => {
      const { doc, server, db, save } = await formHeld();
      await save({
        type: "node.update",
        payload: { id: "nd_b", color: "blue" },
        expected_rev: { nd_b: 4 },
      });
      await until(doc, (s) => s.queued === 0);
      expect(server.live("nd_b")).toMatchObject({
        title: "Lamp, broken",
        color: "blue",
      });
      await db.close();
    });
  });

  describe("where the user changed the same node again before the server refused the first change, as the page showed another's under it,", () => {
    /** Has the retitling of the node B wait for a server that is not ready, the page read another's of it, and the user retitle it again, and then both refused, the first in the review, there or on another page, which loaded anew and has not read the board. */
    async function changedBefore(
      refusedOn: "board" | "another page" = "board",
    ) {
      const server = new FakeServer();
      server.serve();
      server.before = () => {
        throw refused(503, { code: "not_ready" });
      };
      const net = connection(false);
      const db = new OfflineDatabase();
      let { doc } = await open(db, net);
      await doc.send([retitle("nd_b", "Lamp, lit")]);
      server.change("nd_b", { title: "Lamp, broken" });
      net.set(true);
      await doc.refresh(boardPart("bd_a"));
      await until(doc, (s) => s.view.nodes.get("nd_b")?.rev === 4);
      await doc.send([retitle("nd_b", "Lamp, relit", 4)]);
      if (refusedOn !== "board") {
        doc.dispose();
        await doc.lettingGo();
        ({ doc } = await open(db, net, undefined, undefined, false));
      }
      server.before = undefined;
      await until(doc, (s) => s.queued === 2 && s.review === 1);
      return { doc, server, net, db };
    }
    const first = (doc: ProjectDocument) =>
      (doc.reviewItems()[0] as ReviewItem).id;

    // The write that records the refusal has what the second expects.
    it("asks of the second after a keep theirs on a page that loads anew, and has not read the board", async () => {
      const { doc, server, net, db } = await changedBefore();
      await vi.waitFor(async () =>
        expect(
          (await kept(db)).map((b) => [b.state, b.commands[0]?.expected_rev]),
        ).toEqual([
          ["review", { nd_b: 3 }],
          ["pending", { nd_b: 3 }],
        ]),
      );
      doc.dispose();
      await doc.lettingGo();
      const away = await open(db, net, undefined, undefined, false);
      await away.doc.resolve(first(away.doc), "theirs");
      await until(away.doc, (s) => s.queued === 1 && s.review === 1);
      expect(server.live("nd_b")?.title).toBe("Lamp, broken");
      await db.close();
    });

    it("sends the second without asking after a keep mine of the first, which the server refused on a page that loaded anew, and has not read the board", async () => {
      const { doc, server, db } = await changedBefore("another page");
      await doc.resolve(first(doc), "mine");
      await until(doc, (s) => s.queued === 0 && s.review === 0);
      expect(server.live("nd_b")?.title).toBe("Lamp, relit");
      await db.close();
    });

    it("asks of the second once a keep mine of the first is refused for a limit, and discarded", async () => {
      const { doc, server, db } = await changedBefore();
      server.refuse = () => refused(422, { code: "plan_limit_exceeded" });
      await doc.resolve(first(doc), "mine");
      await until(doc, (s) => s.review === 1);
      expect(doc.reviewItems()[0]?.kind).toBe("refused");
      server.refuse = undefined;
      await doc.resolve(first(doc), "discard");
      await until(doc, (s) => s.queued === 1 && s.review === 1);
      expect(server.live("nd_b")?.title).toBe("Lamp, broken");
      await db.close();
    });

    it("refuses the second that undo took out of the queue, and redo puts back after a keep theirs", async () => {
      const { doc, server, db } = await changedBefore();
      await doc.undo();
      await doc.resolve(first(doc), "theirs");
      await until(doc, (s) => s.queued === 0);
      await expect(doc.redo()).rejects.toBeInstanceOf(ConflictError);
      expect(server.live("nd_b")?.title).toBe("Lamp, broken");
      await db.close();
    });
  });

  it("asks of what a form changes over another session's change, in place of which the form showed one that undo took out of the queue since, though the user had changed another field of it before that one", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(true);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    const paint = (color: "red" | "blue", rev: number): Command => ({
      type: "node.update",
      payload: { id: "nd_b", color },
      expected_rev: { nd_b: rev },
    });
    const shownNow = () => doc.store.getState().view.nodes.get("nd_b") as Node;
    server.change("nd_b", { title: "Lamp, broken" });
    await doc.send([paint("red", 3)]);
    expect(shownNow()).toMatchObject({ title: "Lamp, broken", rev: 5 });
    net.set(false);
    await doc.send([paint("blue", 5)]);
    // Of a form that opened before the page heard of theirs.
    await doc.send([retitle("nd_b", "Lamp, lit")], {
      shown: [{ id: "nd_b", title: "Lamp" }],
    });
    const form = shownNow();
    expect(form).toMatchObject({ title: "Lamp, lit", rev: 5 });
    await doc.undo();
    await doc.send([retitle("nd_b", "Lamp, out", form.rev)], {
      shown: [{ id: "nd_b", title: form.title }],
    });
    net.set(true);
    await until(doc, (s) => s.review === 1 && s.queued === 1);
    expect(doc.reviewItems()[0]?.entities[0]?.fields).toMatchObject([
      { field: "title", mine: "Lamp, out", theirs: "Lamp, broken" },
    ]);
    expect(server.live("nd_b")).toMatchObject({
      title: "Lamp, broken",
      color: "blue",
    });
    await db.close();
  });

  it("sends what a form changes of a field that the user had changed twice offline, the second of which undo took out of the queue, though the page loaded anew since and another session changed another field", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    await doc.send([retitle("nd_b", "Lamp, relit")]);
    doc.dispose();
    await doc.lettingGo();
    server.change("nd_b", { color: "blue" });
    const reloaded = await open(db, net);
    const form = reloaded.doc.store.getState().view.nodes.get("nd_b") as Node;
    expect(form).toMatchObject({ title: "Lamp, relit", rev: 4 });
    await reloaded.doc.undo();
    await reloaded.doc.send([retitle("nd_b", "Lamp, out", form.rev)], {
      shown: [{ id: "nd_b", title: form.title }],
    });
    net.set(true);
    await until(reloaded.doc, (s) => s.queued === 0 || s.review > 0);
    expect(reloaded.doc.reviewItems()).toEqual([]);
    expect(server.live("nd_b")).toMatchObject({
      title: "Lamp, out",
      color: "blue",
    });
    await db.close();
  });

  it("sends a change that undo took out of the queue, and redo puts back, made on one that the server then refused for what it does, though another session changed another field meanwhile", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    await doc.send([retitle("nd_b", "Lamp, relit")]);
    await doc.undo();
    server.refuse = () => refused(422, { code: "plan_limit_exceeded" });
    net.set(true);
    await until(doc, (s) => s.review === 1);
    server.refuse = undefined;
    const [item] = doc.reviewItems();
    await doc.resolve((item as ReviewItem).id, "discard");
    await until(doc, (s) => s.queued === 0);
    server.change("nd_b", { color: "blue" });
    await expect(doc.redo()).resolves.toBe(true);
    expect(server.live("nd_b")).toMatchObject({
      title: "Lamp, relit",
      color: "blue",
    });
    await db.close();
  });

  it.each([
    ["what a form changes of", "Lamp, out"],
    ["what a form sends, as it showed it, of", "Lamp, lit"],
  ])(
    "sends %s a field that the user changed again after the form opened, once they keep mine of the change that it showed, as that later change is their own",
    async (_, title) => {
      const server = new FakeServer();
      server.serve();
      const net = connection(false);
      const db = new OfflineDatabase();
      const { doc } = await open(db, net);
      await doc.send([retitle("nd_b", "Lamp, lit")]);
      server.change("nd_b", { title: "Lamp, broken" });
      net.set(true);
      await until(doc, (s) => s.review === 1);
      const form = doc.store.getState().view.nodes.get("nd_b") as Node;
      expect(form).toMatchObject({ title: "Lamp, lit", rev: 4 });
      await doc.send([retitle("nd_b", "Lamp, relit", form.rev)]);
      await doc.send([retitle("nd_b", title, form.rev)], {
        shown: [{ id: "nd_b", title: form.title }],
      });
      const [item] = doc.reviewItems();
      await doc.resolve((item as ReviewItem).id, "mine");
      await until(doc, (s) => s.queued === 0 || s.review > 0);
      expect(doc.reviewItems()).toEqual([]);
      expect(server.live("nd_b")?.title).toBe(title);
      await db.close();
    },
  );

  it("sends what a form changes of a field over a later change of the user's own, which they kept over another session's in the review, though the form shows one before it that they discarded", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    server.change("nd_b", { title: "Lamp, broken" });
    net.set(true);
    await until(doc, (s) => s.review === 1);
    const form = doc.store.getState().view.nodes.get("nd_b") as Node;
    expect(form).toMatchObject({ title: "Lamp, lit", rev: 4 });
    await doc.send([retitle("nd_b", "Lamp, relit", form.rev)]);
    await doc.resolve((doc.reviewItems()[0] as ReviewItem).id, "theirs");
    await until(doc, (s) => s.queued === 1 && s.review === 1);
    await doc.resolve((doc.reviewItems()[0] as ReviewItem).id, "mine");
    await until(doc, (s) => s.queued === 0);
    expect(server.live("nd_b")?.title).toBe("Lamp, relit");
    await doc.send([retitle("nd_b", "Lamp, out", form.rev)], {
      shown: [{ id: "nd_b", title: form.title }],
    });
    expect(server.live("nd_b")?.title).toBe("Lamp, out");
    await db.close();
  });

  describe("once the user took back, by an undo, a change made as a conflict on the node waited,", () => {
    it.each(["before", "after"])(
      "sends it without asking where a redo puts it back %s the user keeps mine, as nobody else changed the node since",
      async (when) => {
        const server = new FakeServer();
        server.serve();
        const net = connection(false);
        const db = new OfflineDatabase();
        const { doc } = await open(db, net);
        await doc.send([retitle("nd_b", "Lamp, lit")]);
        server.change("nd_b", { title: "Lamp, broken" });
        net.set(true);
        await until(doc, (s) => s.review === 1);
        await doc.send([retitle("nd_b", "Lamp, relit", 4)]);
        await until(doc, (s) => s.queued === 2);
        await doc.undo();
        const [item] = doc.reviewItems() as [ReviewItem];
        if (when === "before") {
          await doc.redo();
        }
        await doc.resolve(item.id, "mine");
        if (when === "after") {
          await until(doc, (s) => s.queued === 0);
          await doc.redo();
        }
        await until(doc, (s) => s.queued === 0 && s.review === 0);
        expect(server.live("nd_b")?.title).toBe("Lamp, relit");
        await db.close();
      },
    );
  });

  describe("of a board moved to the end of its folder, or before another there, offline,", () => {
    it.each([
      ["to the end", "has not read", {}, false],
      ["before another", "has not read", { order: "K" }, false],
      ["to the end", "holds", {}, true],
      ["before another", "holds", { order: "K" }, true],
    ])(
      "asks of the move %s where another session moved the board to another folder, to the key that it had, on a page that loaded anew since, and %s the tree",
      async (_, __, place, tree) => {
        const server = new FakeServer();
        server.serve();
        const net = connection(false);
        const db = new OfflineDatabase();
        const { doc } = await open(db, net);
        await doc.send([
          {
            type: "board.move",
            payload: { id: "bd_a", ...place },
            expected_rev: { bd_a: 3 },
          } as Command,
        ]);
        doc.dispose();
        await doc.lettingGo();
        server.change("bd_a", { folder_id: "fld_x" });
        net.set(true);
        const away = await open(db, net, undefined, undefined, false, tree);
        await until(away.doc, (s) => s.queued === 1 && s.review === 1);
        expect(server.live("bd_a")?.folder_id).toBe("fld_x");
        const [entity] = (away.doc.reviewItems()[0] as ReviewItem).entities;
        expect(entity?.mine).toBeDefined();
        expect(
          entity?.fields.filter((f) => f.changedTheirs).map((f) => f.field),
        ).toEqual(["folder_id"]);
        await db.close();
      },
    );

    it.each([
      ["has not read", false],
      ["holds", true],
    ])(
      "sends the move to the end without asking where another session only renamed the board, on a page that loaded anew since, and %s the tree",
      async (_, tree) => {
        const server = new FakeServer();
        server.serve();
        const net = connection(false);
        const db = new OfflineDatabase();
        const { doc } = await open(db, net);
        await doc.send([
          {
            type: "board.move",
            payload: { id: "bd_a" },
            expected_rev: { bd_a: 3 },
          },
        ]);
        doc.dispose();
        await doc.lettingGo();
        server.change("bd_a", { name: "Old harbour" });
        net.set(true);
        const away = await open(db, net, undefined, undefined, false, tree);
        await until(away.doc, (s) => s.queued === 0 && s.review === 0);
        expect(server.live("bd_a")).toMatchObject({
          name: "Old harbour",
          order: "Z",
        });
        await db.close();
      },
    );

    it.each([
      ["", "has not read", "bd_a", false],
      ["", "holds", "bd_a", true],
      [", where it was the last already,", "has not read", "bd_c", false],
      [", where it was the last already,", "holds", "bd_c", true],
    ])(
      "asks of the move to the end%s where another session moved the board within the folder, on a page that loaded anew since, and %s the tree",
      async (_, __, id, tree) => {
        const server = new FakeServer();
        server.serve();
        const net = connection(false);
        const db = new OfflineDatabase();
        const { doc } = await open(db, net);
        await doc.send([
          {
            type: "board.move",
            payload: { id },
            expected_rev: { [id]: 3 },
          },
        ]);
        doc.dispose();
        await doc.lettingGo();
        server.change(id, { order: "K" });
        net.set(true);
        const away = await open(db, net, undefined, undefined, false, tree);
        await until(away.doc, (s) => s.queued === 1 && s.review === 1);
        expect(server.live(id)?.order).toBe("K");
        await db.close();
      },
    );
  });

  it.each([
    ["holds", true],
    ["has not read", false],
  ])(
    "asks of a change of a variable's type, which writes the default that it had, where another session changed the default, as changed in both, but not where it changed another field, on a page that loaded anew since, and %s the variables",
    async (_, variables) => {
      const server = new FakeServer();
      for (const id of ["var_a", "var_b"]) {
        server.kept.set(id, {
          kind: "variables",
          entity: {
            id,
            project_id: testProject.id,
            key: id,
            type: "int",
            default: 0,
            scope: "global",
            reset_on_enter: false,
            description: "",
            order: "V",
            rev: 3,
            created_at: created,
            updated_at: created,
          },
        });
      }
      server.serve();
      const net = connection(false);
      const db = new OfflineDatabase();
      const { doc } = await open(db, net);
      await doc.load("variables");
      for (const id of ["var_b", "var_a"]) {
        await doc.send([
          {
            type: "variable.retype",
            payload: { id, type: "float", default: 0 },
            expected_rev: { [id]: 3 },
          },
        ]);
      }
      doc.dispose();
      await doc.lettingGo();
      server.change("var_a", { default: 7 });
      server.change("var_b", { description: "Standing" });
      const away = await open(db, net, undefined, undefined, false, false);
      if (variables) {
        await away.doc.load("variables");
      }
      net.set(true);
      await until(away.doc, (s) => s.queued === 1 && s.review === 1);
      expect(server.live("var_b")).toMatchObject({
        type: "float",
        default: 0,
        description: "Standing",
      });
      expect(server.live("var_a")).toMatchObject({ type: "int", default: 7 });
      const [item] = away.doc.reviewItems() as [ReviewItem];
      expect(item.entities).toMatchObject([
        {
          id: "var_a",
          fields: [
            { field: "type", changedMine: true, changedTheirs: false },
            {
              field: "default",
              base: 0,
              mine: 0,
              theirs: 7,
              changedMine: true,
              changedTheirs: true,
            },
          ],
        },
      ]);
      await away.doc.resolve(item.id, "mine");
      await until(away.doc, (s) => s.queued === 0 && s.review === 0);
      expect(server.live("var_a")).toMatchObject({ type: "float", default: 0 });
      await db.close();
    },
  );

  it("asks of a move of a board made as the conflict on one before it waited, once the user keeps mine, where another session moved the board again since", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    const move = (folder: string, rev: number): Command => ({
      type: "board.move",
      payload: { id: "bd_a", folder_id: folder },
      expected_rev: { bd_a: rev },
    });
    await doc.send([move("fld_x", 3)]);
    server.change("bd_a", { folder_id: "fld_y", order: "K" });
    net.set(true);
    await until(doc, (s) => s.review === 1);
    await doc.send([move("fld_z", 4)]);
    await until(doc, (s) => s.queued === 2);
    server.after = () => {
      server.after = undefined;
      server.change("bd_a", { order: "X" });
    };
    await doc.resolve((doc.reviewItems()[0] as ReviewItem).id, "mine");
    await until(doc, (s) => s.queued === 1 && s.review === 1);
    expect(server.live("bd_a")).toMatchObject({
      folder_id: "fld_x",
      order: "X",
    });
    await db.close();
  });

  it("asks of a change made on top of one that applied, though no answer came to it, where another session put the node back as it was between the two, as the device keeps it from the write that takes the first out", async () => {
    const server = new FakeServer();
    server.serve();
    server.after = () => {
      server.after = undefined;
      // Not ready to take it again until the page has made the second.
      server.before = () => {
        throw refused(503, { code: "not_ready" });
      };
      throw new NetworkError(new TypeError("Failed to fetch"));
    };
    const net = connection(true);
    const db = new OfflineDatabase();
    const inner = deviceQueue(db, {
      secure: true,
      locks: pageLocks(),
    }) as QueueStore;
    const taking: unknown[] = [];
    const { doc } = await open(db, net, {
      ...inner,
      save: (userId, projectId, put, remove, ...rest) => {
        if (remove.length > 0) {
          taking.push(put.map((b) => b.commands[0]?.expected_rev));
        }
        return inner.save(userId, projectId, put, remove, ...rest);
      },
    });
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    expect(server.live("nd_b")?.title).toBe("Lamp, lit");
    server.change("nd_b", { title: "Lamp" });
    await doc.refresh(boardPart("bd_a"));
    await until(doc, (s) => s.view.nodes.get("nd_b")?.rev === 5);
    expect(shownTitle(doc, "nd_b")).toBe("Lamp, lit");
    await doc.send([retitle("nd_b", "Lamp, relit", 5)]);
    server.before = undefined;
    await until(doc, (s) => s.queued === 1 && s.review === 1);
    expect(taking).toEqual([[{ nd_b: 3 }]]);
    expect(server.live("nd_b")?.title).toBe("Lamp");
    await db.close();
  });

  describe("asks of a change of a board made after another that applies, where the one before both, which the user gives up, hid another session's:", () => {
    const named = (name: string, rev: number): Command => ({
      type: "board.rename",
      payload: { id: "bd_a", name },
      expected_rev: { bd_a: rev },
    });
    const placed = (place: { order?: string }, rev: number): Command => ({
      type: "board.move",
      payload: { id: "bd_a", ...place },
      expected_rev: { bd_a: rev },
    });

    it.each<[string, Command, Record<string, unknown>, Command, Command]>([
      [
        "a rename, after a move to the end",
        named("Harbour at dusk", 3),
        { name: "Old harbour" },
        placed({}, 4),
        named("Harbour at dawn", 4),
      ],
      [
        "a move, after a rename",
        placed({ order: "K" }, 3),
        { order: "X" },
        named("Harbour at dusk", 4),
        placed({ order: "M" }, 4),
      ],
    ])("%s", async (_, first, theirs, between, last) => {
      const server = new FakeServer();
      server.serve();
      const net = connection(false);
      const db = new OfflineDatabase();
      const { doc } = await open(db, net);
      await doc.send([first]);
      server.change("bd_a", theirs);
      net.set(true);
      await until(doc, (s) => s.review === 1);
      await doc.send([between]);
      await doc.send([last]);
      await until(doc, (s) => s.queued === 3);
      await doc.resolve((doc.reviewItems()[0] as ReviewItem).id, "theirs");
      await until(doc, (s) => s.queued === 1 && s.review === 1);
      expect(server.live("bd_a")).toMatchObject({ ...theirs, rev: 5 });
      await db.close();
    });
  });

  describe("on a page that loaded anew, and has not read the board,", () => {
    /** Has the retitling of the node B refused as refusal says, or for another's, another's change of it known to the page under it, and the node changed by then on top, and a page load anew without the board. */
    async function awayWith(then: Command, refusal?: Error) {
      const server = new FakeServer();
      server.serve();
      const net = connection(false);
      const db = new OfflineDatabase();
      const { doc } = await open(db, net);
      await doc.send([retitle("nd_b", "Lamp, lit")]);
      server.change("nd_b", { color: "red" });
      server.change("nd_b", { title: "Lamp, broken" });
      server.refuse = () => refusal;
      net.set(true);
      await until(doc, (s) => s.review === 1);
      if (refusal === undefined) {
        // Again, after the refusal, which does not say it.
        server.change("nd_b", { title: "Lamp, gone" });
      }
      await doc.refresh(boardPart("bd_a"));
      const rev = server.live("nd_b")?.rev as number;
      await until(doc, (s) => s.view.nodes.get("nd_b")?.rev === rev);
      expect(shownTitle(doc, "nd_b")).toBe("Lamp, lit");
      await doc.send([{ ...then, expected_rev: { nd_b: rev } } as Command]);
      await until(doc, (s) => s.queued === 2);
      doc.dispose();
      await doc.lettingGo();
      server.refuse = undefined;
      const away = await open(db, net, undefined, undefined, false);
      return { doc: away.doc, server, db, net };
    }
    const first = (doc: ProjectDocument) =>
      (doc.reviewItems()[0] as ReviewItem).id;
    const limit = () => refused(422, { code: "plan_limit_exceeded" });

    it.each([
      [
        "keeps theirs of the first, whose refusal does not say what another session changed after it",
        undefined,
        "theirs",
        "Lamp, gone",
      ],
      [
        "discards the first, refused for a limit, which says nothing of the node",
        limit(),
        "discard",
        "Lamp, broken",
      ],
    ] as const)(
      "asks of the second change of a title once the user %s",
      async (_, refusal, choice, theirs) => {
        const { doc, server, db } = await awayWith(
          retitle("nd_b", "Lamp, relit"),
          refusal,
        );
        await doc.resolve(first(doc), choice);
        await until(doc, (s) => s.queued === 1 && s.review === 1);
        expect(server.live("nd_b")?.title).toBe(theirs);
        await db.close();
      },
    );

    // Verifies: FR-OFF-04/AC1
    it("applies a change silently where the server changed only what it does not change, and shows what another leaves in its review item", async () => {
      const server = new FakeServer();
      server.serve();
      const net = connection(false);
      const db = new OfflineDatabase();
      const { doc } = await open(db, net);
      await doc.send([retitle("nd_a", "Keeper, lit")]);
      await doc.send([retitle("nd_b", "Lamp, lit")]);
      doc.dispose();
      await doc.lettingGo();
      server.change("nd_a", { color: "red" });
      server.change("nd_b", { title: "Lamp, broken" });
      net.set(true);
      const away = await open(db, net, undefined, undefined, false);
      await until(away.doc, (s) => s.queued === 1 && s.review === 1);
      expect(server.live("nd_a")).toMatchObject({
        title: "Keeper, lit",
        color: "red",
      });
      expect(away.doc.reviewItems()).toMatchObject([
        {
          entities: [
            {
              id: "nd_b",
              fields: [
                {
                  field: "title",
                  base: "Lamp",
                  mine: "Lamp, lit",
                  theirs: "Lamp, broken",
                },
              ],
            },
          ],
        },
      ]);
      await db.close();
    });
  });

  describe("of a branch output, which another session changed meanwhile, on a page that loaded anew since, and has not read the board,", () => {
    /** Has the page change the output, the second of its branch, by then, offline, and the server change it to since, and another page of the project send that. */
    async function sentAway(then: Command, since: Record<string, unknown>) {
      const server = new FakeServer();
      const output = (id: string, order: string, kind: string) => ({
        id,
        node_id: "nd_c",
        kind,
        condition: { source: "true", is_valid: true },
        order,
        rev: 3,
        created_at: created,
        updated_at: created,
      });
      const outputs = [
        output("bo_x", "H", "if"),
        output("bo_y", "V", "elseif"),
      ];
      server.kept.set("nd_c", {
        kind: "nodes",
        entity: {
          ...node("nd_c", "Fork"),
          type: "branch",
          outputs,
        } as unknown as Kept["entity"],
      });
      for (const o of outputs) {
        server.kept.set(o.id, { kind: "outputs", entity: { ...o } });
      }
      server.serve();
      const net = connection(false);
      const db = new OfflineDatabase();
      const { doc } = await open(db, net);
      await doc.send([then]);
      doc.dispose();
      await doc.lettingGo();
      server.change("bo_y", since);
      net.set(true);
      const away = await open(db, net, undefined, undefined, false);
      return { doc: away.doc, server, db };
    }
    const update: Command = {
      type: "branch_output.update",
      payload: { id: "bo_y", condition: "night" },
      expected_rev: { bo_y: 3 },
    };

    // Verifies: FR-OFF-04/AC1
    it("applies a change silently where that session changed only its place", async () => {
      const { doc, server, db } = await sentAway(update, {
        order: "K",
      });
      await until(doc, (s) => s.queued === 0 && s.review === 0);
      expect(server.live("bo_y")).toMatchObject({
        condition: { source: "night" },
        order: "K",
      });
      await db.close();
    });

    it("shows in the review item what the change leaves of it, but no other place among the outputs, which the page does not hold", async () => {
      const { doc, db } = await sentAway(update, {
        condition: { source: "day", is_valid: true },
      });
      await until(doc, (s) => s.review === 1);
      const [entity] = (doc.reviewItems()[0] as ReviewItem).entities;
      expect(entity?.fields.map((f) => f.field)).toEqual(["condition"]);
      expect(entity?.mine).toMatchObject({
        kind: "elseif",
        condition: { source: "night" },
      });
      await db.close();
    });

    it("deletes it without asking where that session changed only its kind, by the place of another output", async () => {
      const { doc, server, db } = await sentAway(
        {
          type: "branch_output.delete",
          payload: { id: "bo_y" },
          expected_rev: { bo_y: 3 },
        },
        { kind: "if" },
      );
      await until(doc, (s) => s.queued === 0 && s.review === 0);
      expect(server.live("bo_y")).toBeUndefined();
      await db.close();
    });
  });

  it.each([
    ["", undefined, 0],
    [", but asks where another session changed it since", "Lamp, gone", 1],
  ])(
    "deletes without asking again a node deleted as the conflict on it waited, once the user keeps mine%s",
    async (_, since, review) => {
      const server = new FakeServer();
      server.serve();
      const net = connection(false);
      const db = new OfflineDatabase();
      const { doc } = await open(db, net);
      await doc.send([retitle("nd_b", "Lamp, lit")]);
      server.change("nd_b", { title: "Lamp, broken" });
      net.set(true);
      await until(doc, (s) => s.review === 1);
      await doc.send([
        {
          type: "node.delete",
          payload: { id: "nd_b" },
          expected_rev: { nd_b: 4 },
        },
      ]);
      await until(doc, (s) => s.queued === 2);
      const [item] = doc.reviewItems() as [ReviewItem];
      if (since !== undefined) {
        // Between the answer to the title and the deletion.
        server.after = () => {
          server.after = undefined;
          server.change("nd_b", { title: since });
        };
      }
      await doc.resolve(item.id, "mine");
      await until(doc, (s) => s.queued === review && s.review === review);
      expect(server.live("nd_b")?.title).toBe(since);
      await db.close();
    },
  );

  // Verifies: FR-OFF-04/AC3
  it("sends the later changes of other entities while a conflict on one waits for the user, and new changes of them made meanwhile", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    await doc.send([retitle("nd_a", "Keeper of the light")]);
    await doc.send([rename("bd_b", "Wharf")]);
    server.change("nd_b", { title: "Lamp, broken" });
    net.set(true);
    await until(doc, (s) => s.review === 1 && s.queued === 1);
    expect(server.live("nd_a")?.title).toBe("Keeper of the light");
    expect(server.live("bd_b")?.name).toBe("Wharf");
    // A change made online meanwhile, of what waits for no decision, goes
    // to the server as any does.
    await expect(doc.send([rename("bd_c", "Jetty")])).resolves.toMatchObject({
      status: "applied",
    });
    expect(server.live("bd_c")?.name).toBe("Jetty");
    expect(doc.store.getState()).toMatchObject({ review: 1, queued: 1 });
    await db.close();
  });

  // Verifies: FR-OFF-04/AC3
  it("sends a node added to the board of a node whose conflict waits for the user, and one added meanwhile, and holds neither behind it", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    await doc.send([added("nd_n", "Storm")]);
    server.change("nd_b", { title: "Lamp, broken" });
    net.set(true);
    await until(doc, (s) => s.review === 1 && s.queued === 1);
    expect(server.live("nd_n")?.title).toBe("Storm");
    expect((doc.reviewItems()[0] as ReviewItem).held).toEqual([]);
    await expect(doc.send([added("nd_o", "Calm")])).resolves.toMatchObject({
      status: "applied",
    });
    expect(doc.store.getState()).toMatchObject({ review: 1, queued: 1 });
    expect(server.live("nd_b")?.title).toBe("Lamp, broken");
    await db.close();
  });

  it("holds a node added to a board behind a change of the board itself that waits for review, as one of a board that the server refused to create", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([rename("bd_a", "Wharf")]);
    await doc.send([added("nd_n", "Storm")]);
    await doc.send([
      { type: "board.create", payload: { id: "bd_n", name: "Reef" } },
    ]);
    await doc.send([added("nd_o", "Calm", "bd_n")]);
    server.change("bd_a", { name: "Haven" });
    server.refuse = (commands) =>
      commands[0]?.type === "board.create"
        ? refused(422, { code: "limit_exceeded" })
        : undefined;
    net.set(true);
    await until(doc, (s) => s.review === 2 && s.queued === 4);
    expect(
      doc
        .reviewItems()
        .map((item) => [
          item.commands[0]?.type,
          item.held.flatMap((h) => h.commands.map((c) => c.payload)),
        ]),
    ).toEqual([
      ["board.rename", [expect.objectContaining({ id: "nd_n" })]],
      ["board.create", [expect.objectContaining({ id: "nd_o" })]],
    ]);
    expect(server.live("nd_n")).toBeUndefined();
    expect(server.live("nd_o")).toBeUndefined();
    await db.close();
  });

  // Verifies: FR-OFF-04/AC5
  it("presents a change whose node the server deleted as its own case, which restores the node and applies the change in one batch", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    server.trash("nd_b");
    net.set(true);
    await until(doc, (s) => s.review === 1);
    const [item] = doc.reviewItems() as [ReviewItem];
    expect(item).toMatchObject({
      kind: "deleted",
      entities: [{ id: "nd_b", state: "deleted" }],
    });
    // Side by side, the fields of both versions, but not when it went to
    // the trash, nor its revision and times.
    const compared = item.entities[0]?.compared.map((f) => f.field);
    expect(compared).toContain("title");
    expect(compared).toContain("kind");
    expect(compared).not.toContain("deleted_at");
    expect(compared).not.toContain("rev");
    expect(choicesOf(item.kind)).toEqual(["restore", "discard"]);
    await expect(doc.resolve(item.id, "mine")).rejects.toThrow();
    await doc.resolve(item.id, "restore");
    await until(doc, (s) => s.queued === 0 && s.review === 0);
    const sent = sentBatch(server, -1);
    // The node's board first, which may hold it in the trash, as nothing
    // where it is not there, expecting no revision, which the page does not
    // know.
    expect(sent.map((c) => c.type)).toEqual([
      "board.restore",
      "node.restore",
      "node.update",
    ]);
    expect(sent[0]).toMatchObject({ payload: { id: "bd_a" } });
    expect(sent[0]?.expected_rev).toBeUndefined();
    expect(sent[1]).toMatchObject({
      payload: { id: "nd_b" },
      expected_rev: { nd_b: 4 },
    });
    expect(sent[2]).toMatchObject({ expected_rev: { nd_b: 4 } });
    expect(sent[2]?.supersedes).toEqual(expect.any(String));
    expect(server.live("nd_b")?.title).toBe("Lamp, lit");
    await db.close();
  });

  // Verifies: FR-OFF-04/AC5
  it("restores a node's board before the node, whatever order the refusal names them in", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([
      retitle("nd_b", "Lamp, lit"),
      rename("bd_a", "Harbour, lit"),
    ]);
    server.trash("nd_b");
    server.trash("bd_a");
    net.set(true);
    await until(doc, (s) => s.review === 1);
    const [item] = doc.reviewItems() as [ReviewItem];
    // The node first, as its command is.
    expect(item).toMatchObject({
      kind: "deleted",
      entities: [
        { id: "nd_b", state: "deleted" },
        { id: "bd_a", state: "deleted" },
      ],
    });
    await doc.resolve(item.id, "restore");
    await until(doc, (s) => s.queued === 0 && s.review === 0);
    expect(sentBatch(server, -1).map((c) => c.type)).toEqual([
      "board.restore",
      "node.restore",
      "node.update",
      "board.rename",
    ]);
    expect(server.live("bd_a")?.name).toBe("Harbour, lit");
    expect(server.live("nd_b")?.title).toBe("Lamp, lit");
    await db.close();
  });

  // Verifies: FR-OFF-04/AC5
  it("restores the board that holds a node in the trash with it, which the refusal does not name, before the node", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    // Elsewhere, the node is changed, and then its board deleted, with
    // which the node is in the trash, though not deleted itself.
    server.change("nd_b", {
      title: "Lamp, broken",
      deleted_at: "2026-11-27T11:00:00Z",
    });
    server.trash("bd_a");
    net.set(true);
    await until(doc, (s) => s.review === 1);
    const [item] = doc.reviewItems() as [ReviewItem];
    expect(item).toMatchObject({
      kind: "deleted",
      entities: [{ id: "nd_b", state: "deleted" }],
    });
    await doc.resolve(item.id, "restore");
    await until(doc, (s) => s.queued === 0 && s.review === 0);
    expect(sentBatch(server, -1).map((c) => c.type)).toEqual([
      "board.restore",
      "node.restore",
      "node.update",
    ]);
    expect(server.live("bd_a")).toBeDefined();
    expect(server.live("nd_b")?.title).toBe("Lamp, lit");
    await db.close();
  });

  // Verifies: FR-OFF-04/AC5
  it("restores the board of a branch output's branch, which the output's state does not name, with the branch, before the output", async () => {
    const server = new FakeServer();
    const output = {
      id: "bo_x",
      node_id: "nd_c",
      kind: "if",
      condition: { source: "true", is_valid: true },
      order: "V",
      rev: 3,
      created_at: created,
      updated_at: created,
    };
    server.kept.set("nd_c", {
      kind: "nodes",
      entity: {
        ...node("nd_c", "Fork"),
        type: "branch",
        outputs: [output],
      } as unknown as Kept["entity"],
    });
    server.kept.set("bo_x", { kind: "outputs", entity: { ...output } });
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([
      {
        type: "branch_output.update",
        payload: { id: "bo_x", condition: "false" },
        expected_rev: { bo_x: 3 },
      },
    ]);
    // Elsewhere, the output is deleted, and then its branch's board, with
    // which the branch is in the trash, though not deleted itself.
    server.trash("bo_x");
    server.trash("bd_a");
    net.set(true);
    await until(doc, (s) => s.review === 1);
    const [item] = doc.reviewItems() as [ReviewItem];
    expect(item).toMatchObject({
      kind: "deleted",
      entities: [{ id: "bo_x", state: "deleted" }],
    });
    await doc.resolve(item.id, "restore");
    await until(doc, (s) => s.queued === 0 && s.review === 0);
    const sent = sentBatch(server, -1);
    expect(sent.map((c) => c.type)).toEqual([
      "board.restore",
      "node.restore",
      "branch_output.restore",
      "branch_output.update",
    ]);
    expect(sent[0]).toMatchObject({ payload: { id: "bd_a" } });
    expect(sent[0]?.expected_rev).toBeUndefined();
    expect(server.live("bd_a")).toBeDefined();
    expect(server.live("bo_x")?.condition).toMatchObject({ source: "false" });
    await db.close();
  });

  // Verifies: FR-OFF-04/AC5
  it("restores and applies over what is in the trash alone, leaving what changed elsewhere outside it to a decision of its own", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_b", "Lamp, lit"), rename("bd_c", "Pier, lit")]);
    server.trash("nd_b");
    server.change("bd_c", { name: "Pier, theirs" });
    net.set(true);
    await until(doc, (s) => s.review === 1);
    const [item] = doc.reviewItems() as [ReviewItem];
    expect(item.kind).toBe("deleted");
    await doc.resolve(item.id, "restore");
    // Refused anew for the board alone, which is now a conflict, and
    // nothing of it applied.
    await until(
      doc,
      (s) =>
        s.review === 1 &&
        (doc.reviewItems() as [ReviewItem])[0].kind === "conflict",
    );
    const [conflict] = doc.reviewItems() as [ReviewItem];
    expect(conflict.entities).toMatchObject([{ id: "bd_c", state: "changed" }]);
    expect(server.live("nd_b")).toBeUndefined();
    expect(server.live("bd_c")?.name).toBe("Pier, theirs");
    await doc.resolve(conflict.id, "mine");
    await until(doc, (s) => s.queued === 0 && s.review === 0);
    expect(server.live("nd_b")?.title).toBe("Lamp, lit");
    expect(server.live("bd_c")?.name).toBe("Pier, lit");
    await db.close();
  });

  // Verifies: FR-OFF-04/AC5
  it("offers only to discard a change whose node no longer exists on the server, as purged from the trash", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    server.purge("nd_b");
    net.set(true);
    await until(doc, (s) => s.review === 1);
    const [item] = doc.reviewItems() as [ReviewItem];
    expect(item).toMatchObject({
      kind: "gone",
      entities: [{ id: "nd_b", state: "gone", theirs: undefined }],
    });
    expect(choicesOf(item.kind)).toEqual(["discard"]);
    await expect(doc.resolve(item.id, "restore")).rejects.toThrow();
    await doc.resolve(item.id, "discard");
    await until(doc, (s) => s.queued === 0);
    expect(await doc.droppedBatches()).toMatchObject([
      { id: item.id, choice: "discard" },
    ]);
    expect(server.requests).toHaveLength(1);
    await db.close();
  });

  // Verifies: FR-OFF-04/AC6
  it("receives already_applied with no error for a node.create whose answer was lost, replayed 3 days later, and the node exists once", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(true);
    const db = new OfflineDatabase();
    const { doc, log } = await open(db, net);
    // The batch commits, and the connection drops before its answer.
    server.after = () => {
      server.after = undefined;
      throw new NetworkError(new TypeError("Failed to fetch"));
    };
    const create: Command = {
      type: "node.create",
      payload: {
        id: "nd_new",
        type: "element",
        board_id: "bd_a",
        title: "Fog",
        position: { x: 10, y: 10 },
      },
    };
    await expect(doc.send([create])).resolves.toEqual({ status: "queued" });
    net.set(false);
    await vi.waitFor(async () => {
      expect((await kept(db))[0]?.sent).toBe(true);
    });
    expect(server.applied.size).toBe(1);
    // Three days offline, past the 24 hours that the server keeps the
    // batch's record, whose commands it recognises by their IDs then.
    clock = "2026-11-30T10:00:00Z";
    net.set(true);
    await until(doc, (s) => s.queued === 0 && s.review === 0);
    expect(server.requests).toHaveLength(2);
    expect(server.requests[1]?.batches).toEqual(server.requests[0]?.batches);
    expect(
      [...server.kept.values()].filter((k) => k.entity.id === "nd_new"),
    ).toHaveLength(1);
    expect(log.entries()).toEqual([]);
    expect(await kept(db)).toEqual([]);
    await db.close();
  });

  // Verifies: FR-OFF-04/AC7
  it("holds a connection to B and B's deletion behind B's conflicting edit, in its review item, and B stays on the server until the user decides", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    await doc.send([
      {
        type: "connection.create",
        payload: { id: "cn_ab", from_node_id: "nd_a", to_node_id: "nd_b" },
      },
    ]);
    await doc.send([
      {
        type: "node.delete",
        payload: { id: "nd_b" },
        expected_rev: { nd_b: 3 },
      },
    ]);
    server.change("nd_b", { title: "Lamp, broken" });
    net.set(true);
    await until(doc, (s) => s.review === 1);
    // U1 alone, U2 and U3 not sent.
    expect(server.requests.map((r) => r.batches.length)).toEqual([1]);
    expect(server.requests[0]?.batches[0]?.[0]?.type).toBe("node.update");
    const [item] = doc.reviewItems() as [ReviewItem];
    expect(item.held.map((h) => h.commands[0]?.type)).toEqual([
      "connection.create",
      "node.delete",
    ]);
    expect(
      doc.pendingBatches().map((b) => [b.state, b.heldBy !== undefined]),
    ).toEqual([
      ["review", false],
      ["queued", true],
      ["queued", true],
    ]);
    expect(server.live("nd_b")).toBeDefined();
    expect(server.live("cn_ab")).toBeUndefined();
    // Once the user keeps theirs of U1, U2 and U3 go on, and U3, which
    // deletes what changed since it was made, needs a decision of its own.
    await doc.resolve(item.id, "theirs");
    await until(doc, (s) => s.review === 1 && s.queued === 1);
    expect(server.live("cn_ab")).toBeDefined();
    expect(server.live("nd_b")).toBeDefined();
    const [next] = doc.reviewItems() as [ReviewItem];
    expect(next.commands[0]?.type).toBe("node.delete");
    expect(next.id).not.toBe(item.id);
    await db.close();
  });
});

describe("the replay of the device's queue", () => {
  it("reads an entity set of the IDs that the commands expect and name, those of expressions' sources too, and of the names of expressions where they change or read them", () => {
    const set = entitySetOf([
      {
        payload: {
          id: "nd_a",
          on_enter: 'if visited(node("nd_b")) { gold += 1 }',
          title: "nd_c is a title",
        },
        expected_rev: { nd_a: 3 },
      },
    ]);
    // A title of more than one word names no ID, and a source names the
    // project's names.
    expect([...set].sort()).toEqual([namesRead, "nd_a", "nd_b"].sort());
    // An empty source names nothing.
    expect(
      entitySetOf([{ payload: { id: "cn_a", condition: "" } }]).has(namesRead),
    ).toBe(false);
    const renaming = entitySetOf(
      [{ payload: { id: "var_gold", key: "coins" } }],
      [],
      true,
    );
    expect(renaming.has(namesChanged)).toBe(true);
    // A change of names touches every source and every other change of
    // names, but two sources have nothing in common for them.
    const source = new Set([namesRead, "nd_x"]);
    expect(intersects(renaming, source)).toBe(true);
    expect(intersects(source, renaming)).toBe(true);
    expect(intersects(renaming, new Set([namesChanged, "var_cash"]))).toBe(
      true,
    );
    expect(intersects(source, new Set([namesRead, "nd_y"]))).toBe(false);
  });

  it("reads into an entity set a reference to what holds or is named by what a change changes, which meets that entity but not another reference to it, and the board slugs and type keys that a change takes or frees", () => {
    const shown = (id: string) => ({
      id,
      project_id: "prj_test",
      board_id: "bd_a",
      target: { board_id: "bd_b", node_id: "nd_t" },
    });
    const editA = entitySetOf([retitle("nd_a", "Keeper")], ["nd_a"], false, [
      shown("nd_a"),
    ]);
    // Its board and its jumper's target, but neither itself nor the
    // project, which every entity names.
    expect([...editA].sort()).toEqual(
      ["nd_a", refersTo("bd_a"), refersTo("bd_b"), refersTo("nd_t")].sort(),
    );
    const editB = entitySetOf([retitle("nd_b", "Lamp")], ["nd_b"], false, [
      shown("nd_b"),
    ]);
    // Two nodes of a board have nothing in common for it, but the board's
    // deletion and the target's touch what refers to them.
    expect(intersects(editA, editB)).toBe(false);
    const deleting = (id: string) =>
      entitySetOf([{ type: "node.delete", payload: { id } }]);
    expect(intersects(editA, entitySetOf([{ payload: { id: "bd_a" } }]))).toBe(
      true,
    );
    expect(intersects(deleting("nd_t"), editA)).toBe(true);
    expect(intersects(deleting("nd_c"), editA)).toBe(false);
    const slug = (type: string, payload: Record<string, unknown>) =>
      entitySetOf([{ type, payload }]);
    const freeing = slug("board.set_slug", { id: "bd_a", slug: "wharf" });
    const taking = slug("board.create", { id: "bd_n", name: "A", slug: "a" });
    expect(freeing.has(keysChanged)).toBe(true);
    expect(intersects(freeing, taking)).toBe(true);
    // A board created without a slug takes one that the server finds free.
    expect(
      slug("board.create", { id: "bd_n", name: "A" }).has(keysChanged),
    ).toBe(false);
    expect(
      intersects(
        slug("component_type.delete", { id: "ct_a" }),
        slug("component_type.create", { id: "ct_n", name: "A", key: "item" }),
      ),
    ).toBe(true);
    expect(intersects(freeing, new Set([namesChanged, namesRead]))).toBe(false);
  });

  it("reads into an entity set a reference alone to what a payload only refers to, as a node's board and speaker, which meets the entity but no other reference to it", () => {
    const of = (type: string, payload: Record<string, unknown>) =>
      entitySetOf([{ type, payload }]);
    const adding = of("node.create", {
      id: "nd_n",
      board_id: "bd_a",
      speaker_component_id: "cmp_e",
      text: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "mention", attrs: { id: "cmp_m" } }],
          },
        ],
      },
    });
    expect([...adding].sort()).toEqual(
      ["nd_n", refersTo("bd_a"), refersTo("cmp_e"), refersTo("cmp_m")].sort(),
    );
    // The edit of another node of the board, of the same speaker, whose text
    // mentions the same component.
    const editing = entitySetOf([retitle("nd_a", "Keeper")], ["nd_a"], false, [
      {
        id: "nd_a",
        board_id: "bd_a",
        speaker_component_id: "cmp_e",
        text: { content: [{ attrs: { id: "cmp_m" } }] },
      },
    ]);
    expect(intersects(adding, editing)).toBe(false);
    expect(intersects(adding, of("node.create", { board_id: "bd_a" }))).toBe(
      false,
    );
    // A duplicate of a third, which is sent as a paste, whose clipboard
    // declares the components that the copy names.
    const copying = of("clipboard.paste", {
      board_id: "bd_a",
      clipboard: {
        project_id: "prj_test",
        board_id: "bd_a",
        nodes: [{ id: "nd_s", speaker_component_id: "cmp_e", on_enter: "a" }],
        components: [{ id: "cmp_e", type: { id: "ct_c" } }],
      },
      ids: { nd_s: "nd_p" },
    });
    expect([...copying].sort()).toEqual(
      [
        namesRead,
        "nd_p",
        "nd_s",
        refersTo("bd_a"),
        refersTo("cmp_e"),
        refersTo("ct_c"),
        refersTo("nd_s"),
        refersTo("prj_test"),
      ].sort(),
    );
    expect(intersects(copying, editing)).toBe(false);
    // What creates, changes, or deletes one of them has it in common.
    for (const type of ["board.create", "board.rename", "board.delete"]) {
      expect(intersects(adding, of(type, { id: "bd_a" }))).toBe(true);
    }
    expect(intersects(adding, of("component.delete", { id: "cmp_e" }))).toBe(
      true,
    );
    expect(intersects(adding, of("component.delete", { id: "cmp_m" }))).toBe(
      true,
    );
    // Two connections into one node have nothing in common for it, but two
    // that leave one node do, as they have an order among its connections.
    const connecting = (id: string, from: string, to: string) =>
      of("connection.create", { id, from_node_id: from, to_node_id: to });
    const first = connecting("cn_1", "nd_a", "nd_c");
    expect(intersects(first, connecting("cn_2", "nd_b", "nd_c"))).toBe(false);
    expect(intersects(first, connecting("cn_2", "nd_a", "nd_b"))).toBe(true);
    expect(intersects(first, of("node.delete", { id: "nd_c" }))).toBe(true);
    // Two jumpers to one node have nothing in common for it.
    const jumping = (id: string) =>
      of("node.update", { id, target: { board_id: "bd_b", node_id: "nd_t" } });
    expect(intersects(jumping("nd_j"), jumping("nd_k"))).toBe(false);
    expect(intersects(jumping("nd_j"), of("node.delete", { id: "nd_t" }))).toBe(
      true,
    );
  });

  it("knows of each field of the API's commands that holds an entity's ID whether it only refers to the entity", () => {
    const refers = (path: string) => {
      const payload = path
        .split(".")
        .reduceRight<unknown>((held, field) => ({ [field]: held }), "nd_x");
      const set = entitySetOf([{ payload }]);
      expect([...set]).toHaveLength(1);
      return set.has(refersTo("nd_x"));
    };
    const fields = [...idFields()];
    const of = (references: boolean) =>
      Object.fromEntries(
        fields.filter(([path]) => refers(path) === references),
      );
    // A field of a new command belongs with these only if the server reads
    // no more of the entity than referenceFields in review.ts says; one that
    // it writes, or whose content or order it reads, belongs with the rest,
    // or a change could overtake one that it depends on.
    expect(of(true)).toEqual({
      board_id: [
        "annotation.create",
        "clipboard.paste",
        "node.create",
        "variable.create",
        "variable.set_scope",
      ],
      "body.content.attrs": ["comment.create", "comment.edit"],
      clipboard: ["clipboard.paste"],
      "description.content.attrs": [
        "component.create",
        "component.describe",
        "quest.create",
        "quest.describe",
      ],
      "entry.board_id": ["project.update_settings"],
      "label.content.attrs": ["connection.create", "connection.update"],
      speaker_component_id: ["node.create", "node.update"],
      target: ["comment.create"],
      "target.board_id": ["node.create", "node.update"],
      "target.node_id": ["node.create", "node.update"],
      "text.content.attrs": [
        "annotation.create",
        "annotation.update",
        "node.create",
        "node.update",
      ],
      to_node_id: ["connection.create", "connection.reconnect"],
    });
    expect(of(false)).toEqual({
      "annotations.id": ["annotation.move"],
      attribute_id: ["component.set_attribute"],
      command_id: ["draft.revert"],
      component_type_id: ["attribute.create", "component.create"],
      entity_id: ["validation.mute", "validation.unmute"],
      "entry.node_id": ["project.update_settings"],
      folder_id: [
        "board.create",
        "board.move",
        "component.create",
        "component.move",
        "quest.create",
        "quest.move",
        "variable.create",
        "variable.move",
      ],
      from_node_id: ["connection.create", "connection.reconnect"],
      from_port: ["connection.create", "connection.reconnect"],
      ids: ["node.delete_many", "node.restore_many"],
      node_id: ["board.set_entry_node", "branch_output.create"],
      "nodes.id": ["annotation.move", "node.move"],
      parent_id: ["comment.create", "folder.create", "folder.move"],
      quest_id: ["quest_task.create"],
      snapshot_id: ["draft.restore"],
      source_id: ["node.duplicate"],
      "sources.owner": [
        "attribute.set_key",
        "component.set_key",
        "variable.rename",
      ],
    });
  });

  it("reads into an entity set the top of a tree that a change places a child at, the names that a duplicate or a paste reads, a branch output's branch, and the folders above a folder", () => {
    const of = (type: string, payload: Record<string, unknown>) =>
      entitySetOf([{ type, payload }]);
    // The top's order, which no ID stands for, as a folder's does.
    const atTheTop = of("board.create", { id: "bd_n", name: "A" });
    expect(atTheTop.has(atTop)).toBe(true);
    expect(of("folder.move", { id: "fld_a", parent_id: "" }).has(atTop)).toBe(
      true,
    );
    expect(
      of("board.create", { id: "bd_n", name: "A", folder_id: "fld_a" }).has(
        atTop,
      ),
    ).toBe(false);
    expect(intersects(atTheTop, of("variable.move", { id: "var_gold" }))).toBe(
      true,
    );
    expect(intersects(atTheTop, of("board.rename", { id: "bd_a" }))).toBe(
      false,
    );
    // A copy's scripts compile, and a paste resolves the clipboard's names,
    // with no source in their payloads.
    expect(
      of("node.duplicate", { id: "nd_n", source_id: "nd_a" }).has(namesRead),
    ).toBe(true);
    expect(
      of("clipboard.paste", { board_id: "bd_a", ids: {} }).has(namesRead),
    ).toBe(true);
    // An output's deletion reads its branch's other outputs, which it has
    // in common with them.
    const output = (id: string) =>
      entitySetOf(
        [{ type: "branch_output.delete", payload: { id } }],
        [id],
        false,
        [{ id, node_id: "nd_k", kind: "elseif" }],
      );
    expect(output("bo_a").has("nd_k")).toBe(true);
    expect(intersects(output("bo_a"), output("bo_b"))).toBe(true);
    // A folder refers to every folder above it.
    const tree = {
      folders: new Map([
        ["fld_a", {}],
        ["fld_b", { parent_id: "fld_a" }],
        ["fld_c", { parent_id: "fld_b" }],
      ]),
    };
    const moved = {
      folders: new Map([
        ["fld_a", {}],
        ["fld_b", { parent_id: "fld_a" }],
        ["fld_c", {}],
      ]),
    };
    expect([...foldersAbove([tree, moved], ["fld_c", "bd_a"])].sort()).toEqual([
      "fld_a",
      "fld_b",
    ]);
  });

  it("reads into the entity set of a restore, of the draft's restoration and its undo, and of a change of the project's archive or trash, what every other set has in common with it", () => {
    const restoring = entitySetOf([
      { type: "board.restore", payload: { id: "bd_x" } },
    ]);
    expect(restoring.has(projectWide)).toBe(true);
    // A restore from the trash, of an entity that the document holds or of
    // one that it does not, as a quest.
    for (const id of ["cmp_x", "qst_x", "tsk_x"]) {
      const type = restoreTypeOf(id) as string;
      expect(type).toMatch(/\.restore$/);
      expect(entitySetOf([{ type, payload: { id } }]).has(projectWide)).toBe(
        true,
      );
    }
    expect(
      entitySetOf([{ type: "project.archive", payload: {} }]).has(projectWide),
    ).toBe(true);
    for (const [type, payload] of [
      ["draft.restore", { snapshot_id: "snap_a", draft_hash: "sha256:0" }],
      ["draft.revert", { command_id: "00000000-0000-7000-8000-000000000001" }],
    ] as const) {
      expect(entitySetOf([{ type, payload }]).has(projectWide)).toBe(true);
    }
    expect(intersects(restoring, new Set(["nd_q"]))).toBe(true);
    expect(intersects(new Set([namesRead]), restoring)).toBe(true);
    expect(intersects(new Set(["nd_q"]), new Set(["nd_r"]))).toBe(false);
  });

  it("holds a restore behind a change of another entity that waits for review, and every change after it behind the restore", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    await doc.send([{ type: "node.restore", payload: { id: "nd_a" } }]);
    await doc.send([rename("bd_c", "Pier, lit")]);
    server.change("nd_b", { title: "Lamp, broken" });
    net.set(true);
    await until(doc, (s) => s.review === 1);
    expect(server.requests).toHaveLength(1);
    const [item] = doc.reviewItems() as [ReviewItem];
    expect(item.held.map((h) => h.commands[0]?.type)).toEqual([
      "node.restore",
      "board.rename",
    ]);
    await doc.resolve(item.id, "theirs");
    await until(doc, (s) => s.queued === 0 && s.review === 0);
    // Each alone, as the restore travels with nothing else.
    expect(server.requests.slice(1).map((r) => r.batches.length)).toEqual([
      1, 1,
    ]);
    expect(server.live("bd_c")?.name).toBe("Pier, lit");
    await db.close();
  });

  it("reads into the entity set of a board's deletion what its part holds, the board's nodes, which an edit of what they hold has in common with it", async () => {
    const net = connection(false);
    const db = new OfflineDatabase();
    new FakeServer().serve();
    const { doc } = await open(db, net);
    await doc.send([
      {
        type: "board.delete",
        payload: { id: "bd_a", confirm: true },
        expected_rev: { bd_a: 3 },
      },
    ]);
    const [record] = await kept(db);
    expect(record?.entities).toEqual(
      expect.arrayContaining(["bd_a", "nd_a", "nd_b"]),
    );
    await db.close();
  });

  it("reads into the entity set of a change of a board's content a reference to the board, as of a branch output, whose state names its branch alone, which the board's deletion meets where the page holds none of the content", async () => {
    const server = new FakeServer();
    const output = {
      id: "bo_x",
      node_id: "nd_c",
      kind: "if",
      condition: { source: "true", is_valid: true },
      order: "V",
      rev: 3,
      created_at: created,
      updated_at: created,
    };
    server.kept.set("nd_c", {
      kind: "nodes",
      entity: {
        ...node("nd_c", "Fork"),
        type: "branch",
        outputs: [output],
      } as unknown as Kept["entity"],
    });
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    // A condition cleared, which names nothing of the board.
    await doc.send([
      {
        type: "branch_output.update",
        payload: { id: "bo_x", condition: "" },
        expected_rev: { bo_x: 3 },
      },
    ]);
    const [record] = await kept(db);
    expect(record?.entities).toEqual(
      expect.arrayContaining(["bo_x", "nd_c", refersTo("bd_a")]),
    );
    // The board's deletion, as of a page that holds none of its content,
    // which meets it by the board alone, as it has no names here.
    const deletion = entitySetOf([
      {
        type: "board.delete",
        payload: { id: "bd_a", confirm: true },
        expected_rev: { bd_a: 3 },
      },
    ]);
    expect([...deletion]).toEqual(["bd_a"]);
    expect(intersects(new Set(record?.entities), deletion)).toBe(true);
    await db.close();
  });

  it("holds a node's deletion behind an edit of a connection that the deletion takes with it, which waits for review, and a board's deletion behind an edit of its node", async () => {
    const server = new FakeServer();
    const connected: Connection = {
      id: "cn_ab",
      project_id: testProject.id,
      board_id: "bd_a",
      from_node_id: "nd_a",
      from_port: "out",
      to_node_id: "nd_b",
      order: "V",
      label: { type: "doc", content: [{ type: "paragraph" }] },
      rev: 3,
      created_at: created,
      updated_at: created,
    };
    server.kept.set("cn_ab", {
      kind: "connections",
      entity: connected as unknown as Kept["entity"],
    });
    server.kept.set("nd_c", {
      kind: "nodes",
      entity: { ...node("nd_c", "Bell"), board_id: "bd_b" },
    });
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.load(boardPart("bd_b"));
    await doc.send([
      {
        type: "connection.update",
        payload: {
          id: "cn_ab",
          label: {
            type: "doc",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "Go" }] },
            ],
          },
        },
        expected_rev: { cn_ab: 3 },
      },
    ]);
    // The connection goes with nd_a, whose deletion names nothing of it.
    await doc.send([
      {
        type: "node.delete",
        payload: { id: "nd_a" },
        expected_rev: { nd_a: 3 },
      },
    ]);
    // The node goes with bd_b, whose deletion names nothing of it.
    await doc.send([retitle("nd_c", "Bell, rung")]);
    await doc.send([
      {
        type: "board.delete",
        payload: { id: "bd_b" },
        expected_rev: { bd_b: 3 },
      },
    ]);
    server.change("cn_ab", { label: { type: "doc", content: [] } });
    server.change("nd_c", { title: "Bell, cracked" });
    net.set(true);
    await until(doc, (s) => s.review === 2 && s.queued === 4);
    expect(
      server.requests.flatMap((r) => r.batches).map((b) => b[0]?.type),
    ).toEqual(["connection.update", "node.update"]);
    expect(
      doc
        .reviewItems()
        .map((item) => [
          item.commands[0]?.type,
          item.held.map((h) => h.commands[0]?.type),
        ]),
    ).toEqual([
      ["connection.update", ["node.delete"]],
      ["node.update", ["board.delete"]],
    ]);
    expect(server.live("nd_a")).toBeDefined();
    expect(server.live("bd_b")).toBeDefined();
    await db.close();
  });

  it("clears the discarded changes once the device has recorded a keep theirs that it was still recording", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    server.change("nd_b", { title: "Lamp, broken" });
    net.set(true);
    await until(doc, (s) => s.review === 1);
    const [item] = doc.reviewItems() as [ReviewItem];
    const deciding = doc.resolve(item.id, "theirs");
    await doc.clearDropped();
    await deciding;
    expect(await doc.droppedBatches()).toEqual([]);
    expect(await kept(db)).toEqual([]);
    await db.close();
  });

  it("holds a script that names variables by their keys behind a rename of a variable that waits for review, while a change that names nothing goes on", async () => {
    const server = new FakeServer();
    server.refuse = (commands) =>
      commands.some((c) => c.type === "variable.rename")
        ? refused(409, { code: "key_taken" })
        : undefined;
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([
      { type: "variable.rename", payload: { id: "var_gold", key: "coins" } },
    ]);
    await doc.send([
      {
        type: "node.update",
        payload: { id: "nd_a", on_enter: "coins += 1" },
        expected_rev: { nd_a: 3 },
      },
    ]);
    await doc.send([rename("bd_b", "Dock")]);
    net.set(true);
    await until(doc, (s) => s.review === 1 && s.queued === 2);
    await vi.waitFor(() => expect(server.live("bd_b")?.name).toBe("Dock"));
    // The rename went alone, as the script that comes after it names by the
    // keys that it changes, and the script was never sent.
    const [item] = doc.reviewItems() as [ReviewItem];
    expect(item.kind).toBe("refused");
    expect(item.held.map((h) => h.commands[0]?.type)).toEqual(["node.update"]);
    expect(
      doc.pendingBatches().find((b) => b.commands[0]?.type === "node.update")
        ?.heldBy,
    ).toBe(item.id);
    expect(
      server.requests.flatMap((r) => r.batches).map((b) => b[0]?.type),
    ).not.toContain("node.update");
    // Once the user decides, the script goes on.
    await doc.resolve(item.id, "discard");
    await until(doc, (s) => s.queued === 0 && s.review === 0);
    expect(sentBatch(server, -1)[0]?.type).toBe("node.update");
    await db.close();
  });

  it("lists a change that touches what two changes that wait for review touch in the review item of each, and restores nothing of a connection's port out", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([retitle("nd_a", "Keeper, asleep")]);
    await doc.send([retitle("nd_b", "Lamp, lit")]);
    await doc.send([
      retitle("nd_a", "Keeper, awake"),
      retitle("nd_b", "Lamp, out"),
    ]);
    server.change("nd_a", { title: "Keeper, gone" });
    server.change("nd_b", { title: "Lamp, broken" });
    net.set(true);
    await until(doc, (s) => s.review === 2 && s.queued === 3);
    // It waits for both, which each item says.
    expect(doc.reviewItems().map((item) => item.held.length)).toEqual([1, 1]);
    const [first] = doc.reviewItems() as [ReviewItem];
    await doc.resolve(first.id, "theirs");
    await until(doc, (s) => s.review === 1 && s.queued === 2);
    expect(doc.reviewItems().map((item) => item.held.length)).toEqual([1]);
    // A port is no entity's ID, though out begins as no prefix does.
    expect(
      holdersOf({
        id: "cn_x",
        board_id: "bd_a",
        from_node_id: "nd_a",
        from_port: "out",
        to_node_id: "nd_b",
      }),
    ).toEqual(["bd_a", "nd_a", "nd_b"]);
    expect(restoreTypeOf("bdx")).toBeUndefined();
    await db.close();
  });

  it("holds a variable's deletion behind the deletion of a node whose script, which the page holds as written, not compiled, names it by its key, which waits for review", async () => {
    const server = new FakeServer();
    server.refuse = (commands) =>
      commands.some((c) => c.type === "node.delete")
        ? refused(422, { code: "validation_failed" })
        : undefined;
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([
      {
        type: "node.update",
        payload: { id: "nd_a", on_enter: "gold += 1" },
        expected_rev: { nd_a: 3 },
      },
    ]);
    // The server refuses a variable's deletion while a script that is not
    // in the trash names it (variable_in_use), which the page cannot tell
    // of the script by an ID, as it holds it not compiled.
    await doc.send([
      {
        type: "node.delete",
        payload: { id: "nd_a" },
        expected_rev: { nd_a: 3 },
      },
    ]);
    await doc.send([{ type: "variable.delete", payload: { id: "var_gold" } }]);
    net.set(true);
    await until(doc, (s) => s.review === 1 && s.queued === 2);
    const [item] = doc.reviewItems() as [ReviewItem];
    expect(item.commands[0]?.type).toBe("node.delete");
    expect(item.held.map((h) => h.commands[0]?.type)).toEqual([
      "variable.delete",
    ]);
    expect(
      server.requests.flatMap((r) => r.batches).map((b) => b[0]?.type),
    ).toEqual(["node.update", "node.delete"]);
    // A change of what holds a script that is not empty reads the names of
    // expressions, whatever it changes of it, as the page may hold it not
    // compiled, or compiled against names that changed since; one that
    // holds none does not.
    const holding = (state: Record<string, unknown>) =>
      entitySetOf([retitle("nd_b", "Lamp, lit")], ["nd_b"], false, [state]);
    expect(
      holding({
        id: "nd_b",
        on_enter: { source: "gold += 1", is_valid: false },
      }).has(namesRead),
    ).toBe(true);
    expect(
      holding({ id: "nd_b", on_exit: { source: "", is_valid: true } }).has(
        namesRead,
      ),
    ).toBe(false);
    await db.close();
  });

  it("sends the queue's batches whose entity sets are disjoint in one request, and one that touches what an earlier touches only after that one's answer", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([rename("bd_a", "Wharf")]);
    await doc.send([{ ...rename("bd_a", "Jetty") }]);
    await doc.send([rename("bd_b", "Dock")]);
    await doc.send([rename("bd_c", "Slip")]);
    net.set(true);
    await until(doc, (s) => s.queued === 0 && s.sending === 0);
    expect(server.requests.map((r) => r.batches.map((b) => nameOf(b)))).toEqual(
      [["Wharf"], ["Jetty", "Dock", "Slip"]],
    );
    expect(server.requests.map((r) => r.multi)).toEqual([false, true]);
    // The second rename of bd_a was made on top of the first, which its
    // answer moved it past.
    expect(server.live("bd_a")?.name).toBe("Jetty");
    await db.close();
  });

  it("carries at most 100 batches in a request", async () => {
    const server = new FakeServer();
    for (let i = 0; i < 150; i++) {
      server.kept.set(`bd_${i}`, {
        kind: "boards",
        entity: { ...board(`bd_${i}`, `Board ${i}`) },
      });
    }
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    for (let i = 0; i < 150; i++) {
      await doc.send([rename(`bd_${i}`, `Renamed ${i}`)]);
    }
    net.set(true);
    await until(doc, (s) => s.queued === 0 && s.sending === 0);
    expect(server.requests.map((r) => r.batches.length)).toEqual([100, 50]);
    await db.close();
  });

  it("sends a batch that a request of several refused otherwise than for a revision again alone, whose answer decides that it needs review", async () => {
    const server = new FakeServer();
    server.refuse = (commands) =>
      nameOf(commands) === "Dock"
        ? refused(409, { code: "limit_exceeded" })
        : undefined;
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([rename("bd_a", "Wharf")]);
    await doc.send([rename("bd_b", "Dock")]);
    await doc.send([rename("bd_c", "Slip")]);
    net.set(true);
    await until(doc, (s) => s.review === 1 && s.queued === 1);
    expect(server.requests.map((r) => [r.multi, r.batches.length])).toEqual([
      [true, 3],
      [false, 1],
    ]);
    expect(server.live("bd_a")?.name).toBe("Wharf");
    expect(server.live("bd_c")?.name).toBe("Slip");
    const [item] = doc.reviewItems() as [ReviewItem];
    expect(item).toMatchObject({
      kind: "refused",
      status: 409,
      error: { code: "limit_exceeded" },
    });
    expect(choicesOf(item.kind)).toEqual(["again", "discard"]);
    // Sent again, as once the user made room, with new IDs that supersede
    // the refused ones.
    server.refuse = undefined;
    await doc.resolve(item.id, "again");
    await until(doc, (s) => s.queued === 0 && s.review === 0);
    const [sent] = sentBatch(server, -1);
    expect(sent?.supersedes).toBe(
      server.requests[1]?.batches[0]?.[0]?.command_id,
    );
    expect(server.live("bd_b")?.name).toBe("Dock");
    await db.close();
  });

  it("sends the batches of a request that the server refused as too large each alone", async () => {
    const server = new FakeServer();
    server.before = (request) => {
      if (request.multi) {
        throw refused(413, { code: "request_too_large" });
      }
    };
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([rename("bd_a", "Wharf")]);
    await doc.send([rename("bd_b", "Dock")]);
    net.set(true);
    await until(doc, (s) => s.queued === 0 && s.sending === 0);
    expect(server.requests.map((r) => [r.multi, r.batches.length])).toEqual([
      [true, 2],
      [false, 1],
      [false, 1],
    ]);
    expect(server.live("bd_a")?.name).toBe("Wharf");
    expect(server.live("bd_b")?.name).toBe("Dock");
    await db.close();
  });

  it("keeps a batch of a request of several whose result the page failed to settle as sent, and settles the others with their own results", async () => {
    const server = new FakeServer();
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc, log } = await open(db, net);
    await doc.send([rename("bd_a", "Wharf")]);
    await doc.send([rename("bd_b", "Dock")]);
    await doc.send([rename("bd_c", "Slip")]);
    // A fault of the page's own as it settles the second, as of an applier.
    const fault = new Error("A fault of the page's own.");
    const settling = doc as unknown as {
      answeredWith(...args: unknown[]): void;
    };
    const answeredWith = settling.answeredWith.bind(doc);
    let settled = 0;
    vi.spyOn(settling, "answeredWith").mockImplementation((...args) => {
      settled++;
      if (settled === 2) {
        throw fault;
      }
      answeredWith(...args);
    });
    const record = vi.spyOn(log, "record");
    net.set(true);
    await until(doc, (s) => s.queued === 0 && s.sending === 0);
    // Only the second is sent again, with its commands' IDs, which the
    // server answers as the batch that it applied.
    expect(server.requests.map((r) => [r.multi, r.batches.length])).toEqual([
      [true, 3],
      [false, 1],
    ]);
    expect(server.requests[1]?.batches[0]).toEqual(
      server.requests[0]?.batches[1],
    );
    expect(record.mock.calls.filter(([, e]) => e === fault)).toHaveLength(1);
    expect(server.live("bd_a")?.rev).toBe(4);
    expect(server.live("bd_b")?.rev).toBe(4);
    expect(server.live("bd_c")?.rev).toBe(4);
    expect(await kept(db)).toEqual([]);
    await db.close();
  });

  it("keeps the batches of a request that no answer came to as sent, and sends them again with their commands' IDs", async () => {
    const server = new FakeServer();
    let failures = 1;
    server.after = () => {
      if (failures-- > 0) {
        throw new NetworkError(new TypeError("Failed to fetch"));
      }
    };
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    const { doc } = await open(db, net);
    await doc.send([rename("bd_a", "Wharf")]);
    await doc.send([rename("bd_b", "Dock")]);
    net.set(true);
    await until(doc, (s) => s.queued === 0 && s.sending === 0);
    expect(server.requests).toHaveLength(2);
    expect(server.requests[1]?.batches).toEqual(server.requests[0]?.batches);
    expect(server.live("bd_a")?.name).toBe("Wharf");
    expect(server.live("bd_a")?.rev).toBe(4);
    await db.close();
  });

  it("checks the session once for a request of several that the server refused as it doubts the session, and tries each of its batches again", async () => {
    const server = new FakeServer();
    let failures = 1;
    server.before = () => {
      if (failures-- > 0) {
        throw refused(403, { code: "csrf_failed" });
      }
    };
    server.serve();
    const net = connection(false);
    const db = new OfflineDatabase();
    let checks = 0;
    const { doc } = await open(db, net, undefined, () => {
      checks++;
    });
    await doc.send([rename("bd_a", "Wharf")]);
    await doc.send([rename("bd_b", "Dock")]);
    await doc.send([rename("bd_c", "Jetty")]);
    net.set(true);
    await until(doc, (s) => s.sending === 0 && s.queued === 0);
    expect(server.requests.map((r) => r.batches.length)).toEqual([3, 3]);
    expect(checks).toBe(1);
    expect(server.live("bd_c")?.name).toBe("Jetty");
    await db.close();
  });
});

describe("the queue's shrinking", () => {
  /** A generator of numbers in [0, 1) of seed, the same each run. */
  function random(seed: number) {
    let s = seed;
    return () => {
      s = (s * 1103515245 + 12345) % 2147483648;
      return s / 2147483648;
    };
  }

  // Verifies: FR-OFF-04/AC4
  it("takes a queued change out only once it applied or the user decided, whatever the server and the connection do", async () => {
    // How many records left the queue as they applied, and by a decision,
    // over the runs, which each run's events make of its seed.
    let byApply = 0;
    let byDecision = 0;
    for (let seed = 1; seed <= 12; seed++) {
      factory = new IDBFactory();
      globalThis.indexedDB = factory;
      const next = random(seed);
      const pick = <T>(of: readonly T[]): T =>
        of[Math.floor(next() * of.length)] as T;
      const server = new FakeServer();
      let failure: "none" | "network" | "lost" | "busy" = "none";
      server.before = () => {
        if (failure === "network") {
          throw new NetworkError(new TypeError("Failed to fetch"));
        }
        if (failure === "busy") {
          throw refused(503, { code: "not_ready" });
        }
      };
      server.after = () => {
        if (failure === "lost") {
          throw new NetworkError(new TypeError("Failed to fetch"));
        }
      };
      server.serve();
      const db = new OfflineDatabase();
      // The device's queue, watched: each record that a write takes out,
      // and each version of the commands that a record was written with.
      const inner = deviceQueue(db, {
        secure: true,
        locks: pageLocks(),
      }) as QueueStore;
      const written = new Map<string, string[][]>();
      const removed: string[] = [];
      const queue: QueueStore = {
        ...inner,
        save: (userId, projectId, put, remove, created, dropped) => {
          for (const batch of put) {
            const versions = written.get(batch.id) ?? [];
            versions.push(batch.commands.map((c) => c.command_id));
            written.set(batch.id, versions);
          }
          removed.push(...remove);
          return inner.save(userId, projectId, put, remove, created, dropped);
        },
      };
      // The records that the user took out of the queue: by keep theirs or
      // discard, once the device recorded it, or by an undo. Keep mine, send
      // again, and restore take none out, which then leaves only as it
      // applies.
      const decided = new Set<string>();
      const net = connection(false);
      const { doc } = await open(db, net, queue);
      const decide = async (item: ReviewItem) => {
        const choice = pick(choicesOf(item.kind));
        const recorded = await doc.resolve(item.id, choice).then(
          () => true,
          () => false,
        );
        if (recorded && (choice === "theirs" || choice === "discard")) {
          decided.add(item.id);
        }
      };
      const boards = ["bd_a", "bd_b", "bd_c"];
      for (let step = 0; step < 14; step++) {
        const action = pick([
          "change",
          "change",
          "elsewhere",
          "online",
          "offline",
          "fail",
          "decide",
          "undo",
        ] as const);
        switch (action) {
          case "change": {
            const id = pick(boards);
            const shown = doc.store.getState().view.boards.get(id);
            void doc
              .send([
                {
                  type: "board.rename",
                  payload: { id, name: `Name ${seed}.${step}` },
                  expected_rev: { [id]: shown?.rev ?? 3 },
                },
              ])
              .catch(() => undefined);
            break;
          }
          case "elsewhere":
            server.change(pick(boards), { name: `Theirs ${seed}.${step}` });
            break;
          case "online":
            net.set(true);
            break;
          case "offline":
            net.set(false);
            break;
          case "fail":
            failure = pick(["none", "network", "lost", "busy"] as const);
            break;
          case "decide": {
            const items = doc.reviewItems().filter((i) => !i.resolving);
            if (items.length > 0) {
              await decide(pick(items));
            }
            break;
          }
          case "undo": {
            // Undo takes the latest change out of the queue where it never
            // reached the server, which is the user's decision too.
            const before = new Set((await kept(db)).map((r) => r.id));
            if (doc.store.getState().undoLocal) {
              await doc.undo().catch(() => undefined);
              const after = new Set((await kept(db)).map((r) => r.id));
              for (const id of before) {
                if (!after.has(id)) {
                  decided.add(id);
                }
              }
            }
            break;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      // Online, with a server that answers, every change is settled, each
      // that needs review by a decision of the user's.
      failure = "none";
      net.set(true);
      for (let round = 0; round < 20; round++) {
        // What is left waits for the user: each that needs review, and each
        // held behind one.
        await vi.waitFor(() => {
          expect(
            doc
              .pendingBatches()
              .every((b) => b.state === "review" || b.heldBy !== undefined),
          ).toBe(true);
        });
        const items = doc.reviewItems().filter((i) => !i.resolving);
        if (items.length === 0 && doc.store.getState().queued === 0) {
          break;
        }
        for (const item of items) {
          await decide(item);
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      await until(doc, (s) => s.queued === 0 && s.sending === 0);
      // Each record that left the queue applied, by one of the versions of
      // its commands that the device wrote, or was the user's decision.
      for (const id of removed) {
        const applied = (written.get(id) ?? []).some((ids) =>
          ids.every((commandId) => server.applied.has(commandId)),
        );
        expect(
          applied || decided.has(id),
          `seed ${seed}: record ${id} left the queue unasked`,
        ).toBe(true);
        if (decided.has(id)) {
          byDecision++;
        } else {
          byApply++;
        }
      }
      expect(await kept(db)).toEqual([]);
      doc.dispose();
      await doc.lettingGo();
      await db.close();
    }
    expect(byApply).toBeGreaterThan(10);
    expect(byDecision).toBeGreaterThan(3);
  }, 60_000);
});
