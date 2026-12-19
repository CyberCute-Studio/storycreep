import "fake-indexeddb/auto";
import {
  ApiError,
  type Board,
  type CommandBody,
  NetworkError,
} from "@storycreep/shared/api";
import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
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
import { boardPart } from "../document/doc";
import { projectQuery } from "../project/queries";
import { renderApp, testSession } from "../test/app";
import { testAnnotation, testNode } from "../test/canvas";
import { fakeApi, refused, startPage, testProject } from "../test/fake";
import type { OfflineDatabase, QueueRecord } from "./db";
import { syncStateOf } from "./pending";

// The sync indicator of a project's pages and its panel (PRD FR-OFF-06,
// FR-OFF-03, plan note N98): the four states, as the project's document
// holds the user's changes, each shown within a second of the change (AC1);
// the panel's list of the changes that the server has yet to answer, which
// it exports as JSON (AC2); and, offline, its list of what needs the
// server, with why (FR-OFF-03 AC3).

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

afterEach(() => {
  vi.restoreAllMocks();
  onlineManager.setOnline(true);
});

const quay: Board = {
  id: "bd_quay",
  project_id: testProject.id,
  name: "Quay",
  slug: "quay",
  description: "",
  color: "none",
  order: "V",
  rev: 1,
  created_at: "2026-11-01T10:00:00Z",
  updated_at: "2026-11-01T10:00:00Z",
} as Board;

const page = <T,>(items: T[]) => ({ items, next_cursor: null });

/**
 * Serves the test project, of one board, while the browser has a
 * connection, and answers each batch once release is called, or with what
 * apply answers, which may throw, if given, and a sign-out once what
 * signOut returns resolves, if given; returns the batches sent.
 */
function serve(
  apply?: (commands: CommandBody[]) => unknown,
  signOut?: () => Promise<void>,
) {
  const batches: CommandBody[][] = [];
  let release = () => {};
  let held = new Promise<void>((resolve) => {
    release = resolve;
  });
  fakeApi(async (operation, input) => {
    if (!navigator.onLine) {
      throw new NetworkError(new TypeError("Failed to fetch"));
    }
    switch (operation) {
      case "getProject":
        return testProject;
      case "listBoards":
        return page([quay]);
      case "listFolders":
      case "listValidationMutes":
      case "listVariables":
      case "listComponentTypes":
      case "listComponents":
        return page([]);
      case "logout":
        return signOut?.();
      case "revokeSession":
        return undefined;
      case "listSessions":
        return page([testSession.session]);
      case "applyCommands": {
        const commands = (input as { body: { commands: CommandBody[] } }).body
          .commands;
        batches.push(commands);
        if (apply !== undefined) {
          return apply(commands);
        }
        await held;
        return {
          status: "applied",
          seq: 2,
          revisions: [{ id: "bd_quay", rev: 2 }],
          not_reconnected: [],
          undo: [],
        };
      }
    }
    const answer = startPage(operation);
    if (answer === undefined) {
      throw new Error(`unexpected ${operation}`);
    }
    return answer;
  });
  return {
    batches,
    release: () => {
      release();
      held = Promise.resolve();
    },
  };
}

function setOnline(online: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
  act(() => {
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  });
}

/** The rename of the board Quay to name, expecting its first revision. */
function renameQuay(name: string) {
  return {
    type: "board.rename" as const,
    payload: { id: "bd_quay", name },
    expected_rev: { bd_quay: 1 },
  };
}

/** Opens the tree of the test project's boards, with the device keeping what it can, and returns its document. */
async function openProject() {
  const app = renderApp(`/projects/${testProject.id}`, {
    session: testSession,
    offline: { online: () => navigator.onLine },
  });
  await screen.findByRole("link", { name: "Quay" });
  return { ...app, doc: app.documents.get(testProject.id) };
}

/** Returns the keys of the browser's local storage that the device's queue keeps, of what signing out takes off the device (offline/queue.ts). */
function queueKeys(): string[] {
  const keys: string[] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i);
    if (key?.startsWith("storycreep.queue.")) {
      keys.push(key);
    }
  }
  return keys;
}

/** Waits at most a second for the sync indicator to say text (AC1). */
function indicator(text: string) {
  return screen.findByRole("button", { name: text }, { timeout: 1_000 });
}

/** What the sync panel, and the offline notice, say of the changes made offline, where the device keeps them, or does not. */
const keptPanel = /Your changes are kept on it, and sent/;
const unkeptPanel = /This page cannot keep changes on the device/;
const keptNotice =
  /Your changes are kept on this device and sent once it reaches the server\./;

describe("the sync indicator", () => {
  it("is in one of four states, as the document holds the user's changes", () => {
    const base = { sending: 0, queued: 0, review: 0, holding: false };
    expect(syncStateOf(base, true)).toEqual({ state: "synced" });
    expect(syncStateOf({ ...base, sending: 1 }, true)).toEqual({
      state: "syncing",
      pending: 1,
    });
    expect(syncStateOf({ ...base, sending: 2, queued: 2 }, false)).toEqual({
      state: "offline",
      pending: 2,
    });
    // A comment's batch on its way, which the device does not keep.
    expect(syncStateOf({ ...base, sending: 2, queued: 1 }, false)).toEqual({
      state: "offline",
      pending: 1,
    });
    expect(
      syncStateOf({ ...base, sending: 2, queued: 2, holding: true }, true),
    ).toEqual({ state: "offline", pending: 2 });
    expect(
      syncStateOf({ ...base, sending: 2, queued: 2, review: 1 }, true),
    ).toEqual({ state: "review", pending: 2, review: 1 });
  });

  // Verifies: FR-OFF-06/AC1
  it("shows each change of the queue within a second: offline with the changes kept, syncing, and synced", async () => {
    const server = serve();
    const { doc } = await openProject();
    await indicator("All changes saved");
    setOnline(false);
    await indicator("Offline");
    await act(() => doc.send([renameQuay("Pier")]));
    await indicator("Offline, 1 change on this device");
    await act(() => doc.send([renameQuay("Dock")]));
    await indicator("Offline, 2 changes on this device");
    setOnline(true);
    await indicator("Saving 2 changes…");
    server.release();
    await indicator("All changes saved");
    expect(server.batches).toHaveLength(2);
  });
});

describe("the sync panel", () => {
  // Verifies: FR-OFF-06/AC2
  it("lists the changes that the server has yet to answer, with when each was made, and exports them as JSON", async () => {
    serve();
    const user = userEvent.setup();
    const { doc } = await openProject();
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    await user.click(await indicator("Offline, 1 change on this device"));
    const panel = await screen.findByRole("dialog", { name: "Sync status" });
    const waiting = within(panel).getByRole("region", {
      name: "Waiting to be sent",
    });
    expect(
      within(waiting).getByText(
        /^Made .*\. On this device, waiting for the server\.$/,
      ),
    ).toBeDefined();
    expect(within(waiting).getByText("board.rename")).toBeDefined();
    let saved: Blob | undefined;
    const { createObjectURL, revokeObjectURL } = URL;
    onTestFinished(() => {
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    });
    URL.createObjectURL = vi.fn((blob: Blob) => {
      saved = blob;
      return "blob:pending";
    });
    URL.revokeObjectURL = vi.fn();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    await user.click(
      within(panel).getByRole("button", { name: "Export as JSON" }),
    );
    expect(click).toHaveBeenCalledOnce();
    const exported = JSON.parse(await (saved as Blob).text());
    expect(exported).toMatchObject({
      format: "storycreep-pending-changes",
      version: 1,
      user_id: testSession.user_id,
      batches: [
        {
          project_id: testProject.id,
          state: "queued",
          sent: false,
          commands: [{ ...renameQuay("Pier"), command_id: expect.any(String) }],
        },
      ],
    });
  });

  it("lists a change of the device's as being sent once it is on its way", async () => {
    const server = serve();
    const user = userEvent.setup();
    const { doc } = await openProject();
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    await user.click(await indicator("Offline, 1 change on this device"));
    const panel = await screen.findByRole("dialog", { name: "Sync status" });
    await within(panel).findByText(/On this device, waiting for the server\.$/);
    setOnline(true);
    await within(panel).findByText(/Being sent\.$/, {}, { timeout: 1_000 });
    server.release();
  });

  // Verifies: FR-OFF-03/AC3
  it("lists what needs the server, with why, while the page cannot reach it", async () => {
    serve();
    const user = userEvent.setup();
    await openProject();
    setOnline(false);
    await user.click(await indicator("Offline"));
    const panel = await screen.findByRole("dialog", { name: "Sync status" });
    const list = within(panel).getByRole("region", {
      name: "Not available offline",
    });
    expect(
      within(list).getByText(
        /^These need the server, which this device cannot reach now/,
      ),
    ).toBeDefined();
    for (const name of [
      "Publishing a release",
      "Inviting members and changing who has access",
      "Exports",
      "Uploading images",
      "Copying, cutting, pasting, and duplicating nodes",
    ]) {
      expect(within(list).getByText(name)).toBeDefined();
    }
    setOnline(true);
    await waitFor(() =>
      expect(
        within(panel).queryByRole("region", { name: "Not available offline" }),
      ).toBeNull(),
    );
  });

  it("lists, while the browser is online and the page reaches the server no longer, only what the pages do not offer then", async () => {
    serve(() => {
      throw new NetworkError(new TypeError("Failed to fetch"));
    });
    const user = userEvent.setup();
    const { doc } = await openProject();
    await act(() => doc.send([renameQuay("Pier")]));
    await user.click(await indicator("Offline, 1 change on this device"));
    const panel = await screen.findByRole("dialog", { name: "Sync status" });
    const list = within(panel).getByRole("region", {
      name: "Not available offline",
    });
    for (const name of [
      "Uploading images",
      "Copying, cutting, pasting, and duplicating nodes",
      "Comments",
      "Saved play states",
    ]) {
      expect(within(list).getByText(name)).toBeDefined();
    }
    // The pages that read the server alone are offered while the browser
    // has a connection.
    for (const name of ["Publishing a release", "Search", "The trash"]) {
      expect(within(list).queryByText(name)).toBeNull();
    }
  });

  it("says why a change of the device's that the server refused for when it was sent waits to be sent again", async () => {
    serve(() => {
      throw refused(403, {
        code: "forbidden",
        message: "You can no longer edit this project.",
      });
    });
    const user = userEvent.setup();
    const { doc } = await openProject();
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    setOnline(true);
    await user.click(await indicator("Saving 1 change…"));
    const panel = await screen.findByRole("dialog", { name: "Sync status" });
    expect(
      await within(panel).findByText(
        /The server refused it when it was last sent \(You can no longer edit this project\.\), so it is sent again later\.$/,
        {},
        { timeout: 2_000 },
      ),
    ).toBeDefined();
  });

  it("says of a change of the device's that the server failed on as it was sent that the server may have it already", async () => {
    serve(() => {
      throw refused(500, {
        code: "internal_error",
        message: "Something went wrong on the server.",
      });
    });
    const user = userEvent.setup();
    const { doc } = await openProject();
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    setOnline(true);
    await user.click(await indicator("Saving 1 change…"));
    const panel = await screen.findByRole("dialog", { name: "Sync status" });
    expect(
      await within(panel).findByText(
        /The server refused it when it was last sent \(.+\), but may have it already, so it is sent again later as it was\.$/,
        {},
        { timeout: 2_000 },
      ),
    ).toBeDefined();
  });

  it("lists nothing as needing the server while the page reaches it, though a change needs review", async () => {
    serve(() => {
      throw refused(422, { code: "validation_failed" });
    });
    const user = userEvent.setup();
    const { doc } = await openProject();
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    setOnline(true);
    await user.click(await indicator("1 change needs review"));
    const panel = await screen.findByRole("dialog", { name: "Sync status" });
    expect(
      within(panel).getByRole("region", { name: "Needs your review" }),
    ).toBeDefined();
    expect(
      within(panel).queryByRole("region", { name: "Not available offline" }),
    ).toBeNull();
  });

  it("says offline that the device keeps the changes made meanwhile, but to a viewer, who makes none", async () => {
    serve();
    const user = userEvent.setup();
    const { queryClient } = await openProject();
    setOnline(false);
    await screen.findByText(keptNotice);
    await user.click(await indicator("Offline"));
    const panel = await screen.findByRole("dialog", { name: "Sync status" });
    expect(within(panel).getByText(keptPanel)).toBeDefined();
    act(() => {
      queryClient.setQueryData(projectQuery(testProject.id).queryKey, {
        ...testProject,
        role: "viewer",
      });
    });
    await within(panel).findByText("This device cannot reach the server now.");
    expect(within(panel).queryByText(keptPanel)).toBeNull();
    expect(within(panel).queryByText(unkeptPanel)).toBeNull();
    expect(screen.queryByText(keptNotice)).toBeNull();
  });

  it("says offline over plain HTTP, which keeps no queue, that a change made meanwhile is not saved", async () => {
    serve();
    const user = userEvent.setup();
    renderApp(`/projects/${testProject.id}`, {
      session: testSession,
      offline: { online: () => navigator.onLine, secure: false },
    });
    await screen.findByRole("link", { name: "Quay" });
    setOnline(false);
    await user.click(await indicator("Offline"));
    const panel = await screen.findByRole("dialog", { name: "Sync status" });
    expect(within(panel).getByText(unkeptPanel)).toBeDefined();
    expect(within(panel).queryByText(keptPanel)).toBeNull();
    expect(screen.queryByText(keptNotice)).toBeNull();
  });
});

describe("the review queue of the sync panel", () => {
  /**
   * Serves a server that renamed the board Quay to Wharf since the page
   * read it, which refuses a rename of it that expects its first revision,
   * and applies one that expects the second; returns the batches sent.
   */
  function serveConflict() {
    const wharf = { ...quay, name: "Wharf", rev: 2 };
    return serve((commands) => {
      const expected = commands[0]?.expected_rev?.bd_quay;
      if (expected !== 2) {
        throw refused(409, {
          code: "revision_conflict",
          details: {
            conflicts: [
              {
                command: 0,
                command_id: commands[0]?.command_id,
                type: "board.rename",
                id: "bd_quay",
                expected_rev: expected,
                exists: true,
                current_rev: 2,
              },
            ],
            states: { bd_quay: wharf },
          },
        });
      }
      return {
        status: "applied",
        seq: 3,
        revisions: [{ id: "bd_quay", rev: 3 }],
        not_reconnected: [],
        undo: [],
      };
    }).batches;
  }

  /** Renames Quay offline to Pier, which the server refuses once online, and opens the sync panel's review queue. */
  async function reviewRename(user: ReturnType<typeof userEvent.setup>) {
    const { doc, offlineDb } = await openProject();
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    setOnline(true);
    await user.click(await indicator("1 change needs review"));
    const panel = await screen.findByRole("dialog", { name: "Sync status" });
    const review = within(panel).getByRole("region", {
      name: "Needs your review",
    });
    return { doc, panel, review, offlineDb };
  }

  // Verifies: FR-OFF-04/AC2
  it("shows both versions of what changed, and keeps mine by sending the change anew over the server's version", async () => {
    const batches = serveConflict();
    const user = userEvent.setup();
    const { panel, review } = await reviewRename(user);
    expect(
      within(review).getByText(/changed on the server since you made/),
    ).toBeDefined();
    const row = within(review).getByRole("row", { name: /name/ });
    expect(within(row).getByText("Pier")).toBeDefined();
    expect(within(row).getByText("Wharf")).toBeDefined();
    // Side by side, every field of both versions.
    await user.click(
      within(review).getByRole("button", { name: "Side by side" }),
    );
    expect(within(review).getByRole("row", { name: /slug/ })).toBeDefined();
    await user.click(within(review).getByRole("button", { name: "Keep mine" }));
    // The panel, which the indicator opened, says what the indicator does.
    await within(panel).findByText(
      "Every change that you made is saved on the server.",
    );
    expect(
      within(panel).queryByRole("region", { name: "Needs your review" }),
    ).toBeNull();
    expect(batches).toHaveLength(2);
    expect(batches[1]?.[0]).toMatchObject({
      payload: { name: "Pier" },
      expected_rev: { bd_quay: 2 },
      supersedes: batches[0]?.[0]?.command_id,
    });
  });

  it.each([
    { what: "its label", text: "Act one", name: " “Act one”" },
    {
      what: "the opening of a long text",
      text: "The keeper climbs the stair. ".repeat(9),
      name: " “The keeper climbs the stair. The keeper climbs the stair. T…”",
    },
    { what: "its kind alone, of no text", text: "", name: "" },
  ])(
    "names a group frame or a note, which has no name, by $what",
    async ({ text, name }) => {
      const theirs = {
        ...testAnnotation("ann_act", "note", [80, 0, 640, 400], text),
        rev: 2,
      };
      serve((commands) => {
        throw refused(409, {
          code: "revision_conflict",
          details: {
            conflicts: [
              {
                command: 0,
                command_id: commands[0]?.command_id,
                type: "annotation.move",
                id: "ann_act",
                expected_rev: 1,
                exists: true,
                current_rev: 2,
              },
            ],
            states: { ann_act: theirs },
          },
        });
      });
      const user = userEvent.setup();
      const { doc } = await openProject();
      setOnline(false);
      await act(() =>
        doc.send([
          {
            type: "annotation.move",
            payload: {
              annotations: [{ id: "ann_act", position: { x: 8, y: 8 } }],
            },
            expected_rev: { ann_act: 1 },
          },
        ]),
      );
      setOnline(true);
      await user.click(await indicator("1 change needs review"));
      const review = await screen.findByRole("region", {
        name: "Needs your review",
      });
      expect(
        within(review).getByText(`Group frame or note${name}`),
      ).toBeDefined();
    },
  );

  it("records one decision of a choice pressed twice before the item says that it is being recorded", async () => {
    const batches = serveConflict();
    const user = userEvent.setup();
    const { panel, review } = await reviewRename(user);
    const keep = within(review).getByRole("button", { name: "Keep mine" });
    // Both presses before the page renders again, as a double click may be,
    // of which the second asks for nothing, rather than say that the device
    // could not record it while the first is being recorded.
    act(() => {
      keep.click();
      keep.click();
    });
    await act(async () => {});
    expect(screen.queryByText(/could not record your decision/)).toBeNull();
    await within(panel).findByText(
      "Every change that you made is saved on the server.",
    );
    expect(screen.queryByText(/could not record your decision/)).toBeNull();
    expect(batches).toHaveLength(2);
  });

  it("says why a change was refused with no error envelope, as by a proxy, and offers to send it again or discard it", async () => {
    serve(() => {
      throw new ApiError(new Response(null, { status: 413 }), undefined);
    });
    const user = userEvent.setup();
    const { review } = await reviewRename(user);
    expect(
      within(review).getByText(
        /The server refused it: the answer had status 413\. Send it again/,
      ),
    ).toBeDefined();
    expect(
      within(review).getByRole("button", { name: "Send again" }),
    ).toBeDefined();
    expect(
      within(review).getByRole("button", { name: "Discard" }),
    ).toBeDefined();
  });

  // Verifies: FR-OFF-04/AC2
  it("keeps theirs by discarding the change, which the panel lists among the discarded changes, and exports as JSON", async () => {
    const batches = serveConflict();
    const user = userEvent.setup();
    const { doc, panel, review } = await reviewRename(user);
    await user.click(
      within(review).getByRole("button", { name: "Keep theirs" }),
    );
    await within(panel).findByText(
      "Every change that you made is saved on the server.",
    );
    expect(batches).toHaveLength(1);
    const discarded = await within(panel).findByRole("region", {
      name: "Discarded changes",
    });
    expect(
      within(discarded).getByText(
        /discarded .* to keep the server's version\.$/,
      ),
    ).toBeDefined();
    let saved: Blob | undefined;
    const { createObjectURL, revokeObjectURL } = URL;
    onTestFinished(() => {
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    });
    URL.createObjectURL = vi.fn((blob: Blob) => {
      saved = blob;
      return "blob:discarded";
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await user.click(
      within(discarded).getByRole("button", {
        name: "Export the discarded changes as JSON",
      }),
    );
    expect(JSON.parse(await (saved as Blob).text())).toMatchObject({
      format: "storycreep-discarded-changes",
      version: 1,
      user_id: testSession.user_id,
      changes: [
        {
          project_id: testProject.id,
          choice: "theirs",
          commands: [{ ...renameQuay("Pier"), command_id: expect.any(String) }],
          refusal: { status: 409, error: { code: "revision_conflict" } },
        },
      ],
    });
    // Clearing them, which cannot be undone, asks first, and keeps them
    // where the user keeps them.
    await user.click(
      within(discarded).getByRole("button", {
        name: "Clear the discarded changes",
      }),
    );
    const asking = await screen.findByRole("alertdialog", {
      name: "Clear the discarded change?",
    });
    await user.click(within(asking).getByRole("button", { name: "Keep them" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(await doc.droppedBatches()).toHaveLength(1);
    await user.click(
      within(discarded).getByRole("button", {
        name: "Clear the discarded changes",
      }),
    );
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Clear the discarded change?",
        }),
      ).getByRole("button", { name: "Clear them" }),
    );
    await waitFor(() =>
      expect(
        within(panel).queryByRole("region", { name: "Discarded changes" }),
      ).toBeNull(),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await doc.droppedBatches()).toEqual([]);
  });

  // Verifies: FR-OFF-04/AC2
  it("reads the discarded changes anew as the tab is focused again, as another tab may have cleared them meanwhile", async () => {
    serveConflict();
    const user = userEvent.setup();
    const { panel, review, offlineDb } = await reviewRename(user);
    await user.click(
      within(review).getByRole("button", { name: "Keep theirs" }),
    );
    await within(panel).findByRole("region", { name: "Discarded changes" });
    // Another tab clears them, which this tab's queue does not tell of.
    await offlineDb?.clearDropped(testSession.user_id, testProject.id);
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() =>
      expect(
        within(panel).queryByRole("region", { name: "Discarded changes" }),
      ).toBeNull(),
    );
  });
});

describe("the sync indicator's live region", () => {
  it("says each state but syncing, which comes and goes with every change saved online", async () => {
    const server = serve();
    const { doc } = await openProject();
    /** Returns what the live region of the indicator that says text says. */
    const region = async (text: string) =>
      within((await indicator(text)).parentElement as HTMLElement).getByRole(
        "status",
      ).textContent;
    expect(await region("All changes saved")).toBe("All changes saved");
    let sent: Promise<unknown> = Promise.resolve();
    act(() => {
      sent = doc.send([renameQuay("Pier")]);
    });
    expect(await region("Saving 1 change…")).toBe("All changes saved");
    server.release();
    await act(() => sent);
    expect(await region("All changes saved")).toBe("All changes saved");
    setOnline(false);
    await act(() => doc.send([renameQuay("Dock")]));
    expect(await region("Offline, 1 change on this device")).toBe(
      "Offline, 1 change on this device",
    );
  });
});

describe("the history's controls", () => {
  it("say that undoing a change that the server has waits for the user's decision, while it refused a change of the device's", async () => {
    let refuse = false;
    serve(() => {
      if (refuse) {
        throw refused(422, { code: "validation_failed" });
      }
      return {
        status: "applied",
        seq: 2,
        revisions: [{ id: "bd_quay", rev: 2 }],
        not_reconnected: [],
        undo: [
          {
            type: "board.rename",
            payload: { id: "bd_quay", name: "Quay" },
            expected_rev: { bd_quay: 2 },
          },
        ],
      };
    });
    const { doc } = await openProject();
    await act(() => doc.send([renameQuay("Pier")]));
    setOnline(false);
    await act(() =>
      doc.send([{ ...renameQuay("Dock"), expected_rev: { bd_quay: 2 } }]),
    );
    refuse = true;
    setOnline(true);
    await indicator("1 change needs review");
    expect(
      await screen.findByText(
        "Undoing or redoing a change that the server already has waits until you decide what becomes of the changes that the server refused.",
      ),
    ).toBeDefined();
    // Unavailable rather than disabled, so that it keeps the focus that it
    // has as the page comes to wait (LastingButton).
    const undos = screen.getAllByRole("button", { name: "Undo" });
    expect(undos.length).toBeGreaterThan(0);
    for (const undo of undos) {
      expect(undo.getAttribute("aria-disabled")).toBe("true");
      expect((undo as HTMLButtonElement).disabled).toBe(false);
    }
  });
});

describe("a form of an entity whose save the device keeps", () => {
  it("keeps another field that the user changes while the device writes the save, and the next save keeps that alone", async () => {
    serve();
    const user = userEvent.setup();
    const { offlineDb } = await openProject();
    const db = offlineDb as OfflineDatabase;
    const write = db.saveQueued.bind(db);
    let written = () => {};
    vi.spyOn(db, "saveQueued").mockImplementation(async (...args) => {
      await new Promise<void>((resolve) => {
        written = resolve;
      });
      return write(...args);
    });
    await user.click(screen.getByRole("link", { name: "Quay" }));
    const description = await screen.findByLabelText("Description");
    setOnline(false);
    await user.type(description, "Where");
    const save = () => screen.getByRole("button", { name: "Save the board" });
    await user.click(save());
    await waitFor(() => expect(db.saveQueued).toHaveBeenCalled());
    await user.type(screen.getByLabelText("Name"), " West");
    vi.mocked(db.saveQueued).mockRestore();
    await act(async () => written());
    await screen.findByText(
      "Kept on this device, and saved once it reaches the server.",
    );
    expect(screen.getByLabelText("Description")).toHaveProperty(
      "value",
      "Where",
    );
    expect(screen.getByLabelText("Name")).toHaveProperty("value", "Quay West");
    await user.click(save());
    await waitFor(async () =>
      expect(
        (await db.queued(testSession.user_id, testProject.id)).map((b) =>
          b.commands.map((c) => [c.type, c.payload]),
        ),
      ).toEqual([
        [["board.describe", { id: "bd_quay", description: "Where" }]],
        [["board.rename", { id: "bd_quay", name: "Quay West" }]],
      ]),
    );
  });
});

describe("a board's deletion offline", () => {
  it("lists the jumpers of the page's copy that it would break, but those whose target is in the trash, as the server does", async () => {
    const harbour = { ...quay, id: "bd_a", name: "Harbour", slug: "harbour" };
    const lighthouse = {
      ...quay,
      id: "bd_b",
      name: "Lighthouse",
      slug: "lighthouse",
      order: "W",
    };
    const jumper = (id: string, title: string, target: string) =>
      testNode(id, 0, 0, {
        board_id: "bd_b",
        type: "jumper",
        title,
        target: { board_id: "bd_a", node_id: target },
      });
    fakeApi(async (operation, input) => {
      if (!navigator.onLine) {
        throw new NetworkError(new TypeError("Failed to fetch"));
      }
      switch (operation) {
        case "getProject":
          return testProject;
        case "listBoards":
          return page([harbour, lighthouse]);
        case "listBoardNodes":
          // The node that the gate targets is in the trash.
          return (input as { path: { board_id: string } }).path.board_id ===
            "bd_a"
            ? page([testNode("nd_hall", 0, 0, { board_id: "bd_a" })])
            : page([
                jumper("nd_door", "The door", "nd_hall"),
                jumper("nd_gate", "The gate", "nd_cellar"),
              ]);
        case "listBoardConnections":
        case "listFolders":
        case "listValidationMutes":
        case "listVariables":
        case "listComponentTypes":
        case "listComponents":
          return page([]);
      }
      const answer = startPage(operation);
      if (answer === undefined) {
        throw new Error(`unexpected ${operation}`);
      }
      return answer;
    });
    const user = userEvent.setup();
    const app = renderApp(`/projects/${testProject.id}`, {
      session: testSession,
      offline: { online: () => navigator.onLine },
    });
    await screen.findByRole("link", { name: "Harbour" });
    const doc = app.documents.get(testProject.id);
    await act(() => doc.load(boardPart("bd_a")));
    await act(() => doc.load(boardPart("bd_b")));
    setOnline(false);
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Delete…" }));
    const dialog = await screen.findByRole("alertdialog");
    await within(dialog).findByText("The door, on Lighthouse");
    expect(within(dialog).queryByText("The gate, on Lighthouse")).toBeNull();
    // Confirmed, the deletion leaves broken the jumpers that the server
    // knows of and the copy does not too, which the dialog says.
    expect(
      within(dialog).getByText(
        /^Offline, the jumpers listed are those of the copy on this device\. Deleting the board anyway leaves broken any others/,
      ),
    ).toBeDefined();
  });

  it("lists still the jumpers that the server listed as it opened once the page goes offline, which the deletion is confirmed for", async () => {
    const harbour = { ...quay, id: "bd_a", name: "Harbour", slug: "harbour" };
    const lighthouse = {
      ...quay,
      id: "bd_b",
      name: "Lighthouse",
      slug: "lighthouse",
      order: "W",
    };
    fakeApi(async (operation) => {
      if (!navigator.onLine) {
        throw new NetworkError(new TypeError("Failed to fetch"));
      }
      switch (operation) {
        case "getProject":
          return testProject;
        case "listBoards":
          return page([harbour, lighthouse]);
        case "listBoardReferrers":
          // Of a board that the page's copy has not read.
          return page([
            testNode("nd_bell", 0, 0, {
              board_id: "bd_b",
              type: "jumper",
              title: "The bell",
              target: { board_id: "bd_a", node_id: "nd_hall" },
            }),
          ]);
        case "listFolders":
        case "listValidationMutes":
        case "listVariables":
        case "listComponentTypes":
        case "listComponents":
          return page([]);
      }
      const answer = startPage(operation);
      if (answer === undefined) {
        throw new Error(`unexpected ${operation}`);
      }
      return answer;
    });
    const user = userEvent.setup();
    const app = renderApp(`/projects/${testProject.id}`, {
      session: testSession,
      offline: { online: () => navigator.onLine },
    });
    await screen.findByRole("link", { name: "Harbour" });
    await user.click(
      await screen.findByRole("button", { name: "Actions of Harbour" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Delete…" }));
    const dialog = await screen.findByRole("alertdialog");
    await within(dialog).findByText("The bell, on Lighthouse");
    setOnline(false);
    const confirm = await within(dialog).findByRole("button", {
      name: "Delete it, and leave the jumper broken",
    });
    expect(within(dialog).getByText("The bell, on Lighthouse")).toBeDefined();
    expect(within(dialog).queryByText(/^Offline, the/)).toBeNull();
    await user.click(confirm);
    await waitFor(async () =>
      expect(
        (await app.offlineDb?.queued(testSession.user_id))?.map(
          (r) => r.commands[0]?.payload,
        ),
      ).toEqual([{ id: "bd_a", confirm: true }]),
    );
  });
});

describe("signing out", () => {
  it("asks first where the device keeps changes that the server has yet to answer, which it exports, and takes them off the device once the user signs out anyway", async () => {
    serve();
    const user = userEvent.setup();
    const { doc, offlineDb } = await openProject();
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    await indicator("Offline, 1 change on this device");
    setOnline(true);
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    const asked = await screen.findByRole("alertdialog", {
      name: "Sign out and lose a change not yet sent?",
    });
    await user.click(
      within(asked).getByRole("button", { name: "Stay signed in" }),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await offlineDb?.queued(testSession.user_id)).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Sign out and lose a change not yet sent?",
        }),
      ).getByRole("button", { name: "Sign out anyway" }),
    );
    await waitFor(async () =>
      expect(await offlineDb?.queued(testSession.user_id)).toEqual([]),
    );
  });

  it("says in the dialog why signing out anyway failed, as offline, and keeps the changes on the device", async () => {
    serve();
    const user = userEvent.setup();
    const { doc, offlineDb } = await openProject();
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    await indicator("Offline, 1 change on this device");
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    const asked = await screen.findByRole("alertdialog", {
      name: "Sign out and lose a change not yet sent?",
    });
    await user.click(
      within(asked).getByRole("button", { name: "Sign out anyway" }),
    );
    expect(
      await within(asked).findByText(
        "Signing out failed, so you are still signed in. The server could not be reached. Check your connection, and try again.",
      ),
    ).toBeDefined();
    expect(await offlineDb?.queued(testSession.user_id)).toHaveLength(1);
    // Nothing remembers it as one to take off the device, which the next
    // page that takes the account's changes would.
    expect(queueKeys()).toEqual([]);
  });

  it("remembers what it takes off the device from when the user signs out anyway, as a tab that closes while the server signs it out would leave it, until it has", async () => {
    let answer = () => {};
    serve(
      undefined,
      () =>
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
    );
    const user = userEvent.setup();
    const { doc, offlineDb } = await openProject();
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    await indicator("Offline, 1 change on this device");
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    setOnline(true);
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Sign out and lose a change not yet sent?",
        }),
      ).getByRole("button", { name: "Sign out anyway" }),
    );
    await waitFor(() =>
      expect(queueKeys()).toEqual([
        `storycreep.queue.signing-out.${testSession.user_id}`,
      ]),
    );
    expect(await offlineDb?.queued(testSession.user_id)).toHaveLength(1);
    answer();
    await waitFor(async () =>
      expect(await offlineDb?.queued(testSession.user_id)).toEqual([]),
    );
    expect(queueKeys()).toEqual([]);
  });

  // Verifies: FR-OFF-04/AC2
  it("remembers, as the user signs out with no change to send, that it takes the discarded changes off the device, as a tab that closes while the server signs it out would leave them, until it has", async () => {
    let answer = () => {};
    serve(
      undefined,
      () =>
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
    );
    const user = userEvent.setup();
    const { offlineDb } = await openProject();
    const db = offlineDb as OfflineDatabase;
    // A change that the user discarded from the review queue, whose record
    // the device kept until then.
    const record = {
      id: "b1",
      owner: "gone",
      maker: "gone",
      atop: [],
      order: 1,
      format: 1,
      time: "2026-11-27T10:00:00Z",
      commands: [],
      key: "[]",
      base: [],
      before: [],
      parts: [],
      retries: 3,
      sent: false,
      history: true,
      state: "review" as const,
    };
    await db.saveQueued(testSession.user_id, testProject.id, [record], []);
    await db.saveQueued(
      testSession.user_id,
      testProject.id,
      [],
      ["b1"],
      [],
      [
        {
          id: "b1",
          time: record.time,
          dropped_at: "2026-11-27T10:00:30Z",
          commands: [],
          choice: "discard",
        },
      ],
    );
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() =>
      expect(queueKeys()).toEqual([
        `storycreep.queue.signing-out.${testSession.user_id}`,
      ]),
    );
    expect(await db.dropped(testSession.user_id, testProject.id)).toHaveLength(
      1,
    );
    answer();
    await waitFor(async () =>
      expect(await db.dropped(testSession.user_id, testProject.id)).toEqual([]),
    );
    expect(queueKeys()).toEqual([]);
  });

  it("asks first where the device is still writing a change as the user clicks, once it has", async () => {
    const server = serve();
    const user = userEvent.setup();
    const { doc, offlineDb } = await openProject();
    const db = offlineDb as OfflineDatabase;
    setOnline(false);
    await indicator("Offline");
    const save = db.saveQueued.bind(db);
    let write = () => {};
    vi.spyOn(db, "saveQueued").mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        write = resolve;
      });
      return save(...args);
    });
    const sending = doc.send([renameQuay("Pier")]);
    setOnline(true);
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    write();
    const asked = await screen.findByRole("alertdialog", {
      name: "Sign out and lose a change not yet sent?",
    });
    await user.click(
      within(asked).getByRole("button", { name: "Stay signed in" }),
    );
    server.release();
    await act(() => sending);
  });

  it("asks anew, as the user signs out anyway, where the device keeps a change since that the dialog did not name", async () => {
    serve();
    const user = userEvent.setup();
    const { doc, offlineDb } = await openProject();
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    await indicator("Offline, 1 change on this device");
    setOnline(true);
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    const asked = await screen.findByRole("alertdialog", {
      name: "Sign out and lose a change not yet sent?",
    });
    // Another tab's document keeps another change meanwhile.
    const [kept] = (await offlineDb?.queued(testSession.user_id)) ?? [];
    await offlineDb?.saveQueued(
      testSession.user_id,
      testProject.id,
      [{ ...(kept as QueueRecord), id: "another", owner: "another-tab" }],
      [],
    );
    await user.click(
      within(asked).getByRole("button", { name: "Sign out anyway" }),
    );
    const again = await screen.findByRole("alertdialog", {
      name: "Sign out and lose 2 changes not yet sent?",
    });
    expect(await offlineDb?.queued(testSession.user_id)).toHaveLength(2);
    await user.click(
      within(again).getByRole("button", { name: "Sign out anyway" }),
    );
    await waitFor(async () =>
      expect(await offlineDb?.queued(testSession.user_id)).toEqual([]),
    );
  });

  it("takes off the device only the changes that the dialog named as the user signs out anyway, leaving one kept as the page signed out", async () => {
    let signingOut = false;
    let signedOut = () => {};
    serve(undefined, () => {
      signingOut = true;
      return new Promise<void>((resolve) => {
        signedOut = resolve;
      });
    });
    const user = userEvent.setup();
    const { doc, offlineDb } = await openProject();
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    await indicator("Offline, 1 change on this device");
    setOnline(true);
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    const asked = await screen.findByRole("alertdialog", {
      name: "Sign out and lose a change not yet sent?",
    });
    await user.click(
      within(asked).getByRole("button", { name: "Sign out anyway" }),
    );
    await waitFor(() => expect(signingOut).toBe(true));
    // Another tab's document keeps another change as the page signs out.
    const [kept] = (await offlineDb?.queued(testSession.user_id)) ?? [];
    await offlineDb?.saveQueued(
      testSession.user_id,
      testProject.id,
      [{ ...(kept as QueueRecord), id: "another", owner: "another-tab" }],
      [],
    );
    signedOut();
    await waitFor(async () =>
      expect(
        (await offlineDb?.queued(testSession.user_id))?.map((r) => r.id),
      ).toEqual(["another"]),
    );
  });

  it("takes off the device none of the changes kept as the page signs out where it could not read it as the user clicked, and reads none as the user signs out anyway", async () => {
    let signingOut = false;
    let signedOut = () => {};
    serve(
      () => ({
        status: "applied",
        seq: 2,
        revisions: [{ id: "bd_quay", rev: 2 }],
        not_reconnected: [],
        undo: [],
      }),
      () => {
        signingOut = true;
        return new Promise<void>((resolve) => {
          signedOut = resolve;
        });
      },
    );
    const user = userEvent.setup();
    const { doc, offlineDb } = await openProject();
    const db = offlineDb as OfflineDatabase;
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    await indicator("Offline, 1 change on this device");
    const [kept] = await db.queued(testSession.user_id);
    setOnline(true);
    await indicator("All changes saved");
    await waitFor(async () =>
      expect(await db.queued(testSession.user_id)).toEqual([]),
    );
    // The device cannot be read as the user clicks, and keeps none as the
    // user signs out anyway.
    const queued = db.queued.bind(db);
    let unreadable = true;
    vi.spyOn(db, "queued").mockImplementation((...args) => {
      if (unreadable && args.length === 1) {
        unreadable = false;
        return Promise.reject(new Error("Unreadable."));
      }
      return queued(...args);
    });
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    const asked = await screen.findByRole("alertdialog", {
      name: "Sign out and lose any changes not yet sent?",
    });
    await user.click(
      within(asked).getByRole("button", { name: "Sign out anyway" }),
    );
    await waitFor(() => expect(signingOut).toBe(true));
    // Another tab's document keeps a change as the page signs out.
    await db.saveQueued(
      testSession.user_id,
      testProject.id,
      [{ ...(kept as QueueRecord), id: "another", owner: "another-tab" }],
      [],
    );
    const deletes = vi.spyOn(db, "deleteQueued");
    signedOut();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    // None of the queue's records is taken off the device after, which it
    // would be by now, but the changes discarded from the review queue are,
    // as removals of none of the records: the one that the sign-out
    // remembered before the server answered, and its own.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(deletes.mock.calls.length).toBeGreaterThan(0);
    expect(deletes.mock.calls).toEqual(
      deletes.mock.calls.map(() => [testSession.user_id, []]),
    );
    expect((await queued(testSession.user_id)).map((r) => r.id)).toEqual([
      "another",
    ]);
  });

  it("stays asking while it reads the device again as the user signs out anyway, which then signs out", async () => {
    serve();
    const user = userEvent.setup();
    const { doc, offlineDb } = await openProject();
    const db = offlineDb as OfflineDatabase;
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    await indicator("Offline, 1 change on this device");
    setOnline(true);
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    const asked = await screen.findByRole("alertdialog", {
      name: "Sign out and lose a change not yet sent?",
    });
    // The device is slow to read as the user signs out anyway.
    const queued = db.queued.bind(db);
    let read = () => {};
    vi.spyOn(db, "queued").mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        read = resolve;
      });
      return queued(...args);
    });
    await user.click(
      within(asked).getByRole("button", { name: "Sign out anyway" }),
    );
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBeDefined();
    read();
    await waitFor(async () =>
      expect(await queued(testSession.user_id)).toEqual([]),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks first as the user signs out on the sessions page, as the header does, and takes the changes off the device once the user signs out anyway", async () => {
    serve();
    const user = userEvent.setup();
    const { doc, offlineDb, router } = await openProject();
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    await indicator("Offline, 1 change on this device");
    setOnline(true);
    await act(() => router.navigate({ to: "/account/sessions" }));
    await user.click(
      await screen.findByRole("button", { name: "Sign out here" }),
    );
    const asked = await screen.findByRole("alertdialog", {
      name: "Sign out and lose a change not yet sent?",
    });
    await user.click(
      within(asked).getByRole("button", { name: "Sign out anyway" }),
    );
    await waitFor(async () =>
      expect(await offlineDb?.queued(testSession.user_id)).toEqual([]),
    );
  });

  it("asks first where the keeper could not open the device's database at first, which the queue opened since", async () => {
    serve();
    const user = userEvent.setup();
    const { doc, offlineDb, offline } = await openProject();
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    await indicator("Offline, 1 change on this device");
    setOnline(true);
    // The keeper's first open of it failed, and none of the keeper's since
    // succeeded.
    const keeper = offline as NonNullable<typeof offline>;
    act(() => keeper.store.setState({ available: false }));
    onTestFinished(
      keeper.store.subscribe((state) => {
        if (state.available !== false) {
          keeper.store.setState({ available: false });
        }
      }),
    );
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await screen.findByRole("alertdialog", {
      name: "Sign out and lose a change not yet sent?",
    });
    expect(await offlineDb?.queued(testSession.user_id)).toHaveLength(1);
  });

  it("asks first where it cannot read the device, which may keep changes all the same, and takes any off it once the user signs out anyway", async () => {
    serve();
    const user = userEvent.setup();
    const { doc, offlineDb } = await openProject();
    const db = offlineDb as OfflineDatabase;
    setOnline(false);
    await act(() => doc.send([renameQuay("Pier")]));
    await indicator("Offline, 1 change on this device");
    setOnline(true);
    const queued = db.queued.bind(db);
    vi.spyOn(db, "queued").mockRejectedValue(new Error("Unreadable."));
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    const asked = await screen.findByRole("alertdialog", {
      name: "Sign out and lose any changes not yet sent?",
    });
    expect(
      within(asked).queryByRole("button", { name: "Export as JSON" }),
    ).toBeNull();
    await user.click(
      within(asked).getByRole("button", { name: "Sign out anyway" }),
    );
    await waitFor(async () =>
      expect(await queued(testSession.user_id)).toEqual([]),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
