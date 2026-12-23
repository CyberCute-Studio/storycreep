import "fake-indexeddb/auto";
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
import { copyFormat, databaseName, OfflineDatabase } from "../offline/db";
import { sampleProject } from "../test/sample";
import { deviceStorage, isDemo, keepDemoIn, runAsDemo } from "./mode";
import {
  askedPresence,
  browserPresence,
  type DemoPresence,
  deleteLeftDemos,
  demoDatabasePrefix,
  demoOf,
  demoStoragePrefix,
  keptClosed,
  lockedPresence,
  notesLeaving,
  wasLeft,
} from "./presence";
import { type DemoStore, forgetDemo, newDemo, tabDemo } from "./store";

// What the demo keeps, and that it goes (PRD FR-PUB-03 AC2 and AC5): a
// database and keys of its own, which no store of the app's is, that a
// reload of its tab finds again, and no other tab does, that clearing it
// deletes, and that a page deletes a day after its tab has closed.

let asPage: () => void;

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  asPage = runAsDemo();
});

afterEach(() => {
  asPage();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The names of the browser's databases, sorted. */
const databases = async () =>
  (await indexedDB.databases()).map((d) => d.name).sort();

/** The keys of storage, sorted. */
const keysOf = (storage: Storage) => Object.keys(storage).sort();

/** A presence of tabs that share taken, the demos that some tab has. */
function tabs() {
  const taken = new Set<string>();
  const presence = (): DemoPresence => ({
    take: async (id) => {
      if (taken.has(id)) {
        return false;
      }
      taken.add(id);
      return true;
    },
    release: (id) => void taken.delete(id),
    taken: async () => taken,
  });
  return { taken, presence };
}

/** Returns a new demo of the tab, holding the sample. */
async function seeded(presence?: DemoPresence): Promise<DemoStore> {
  const demo = await tabDemo(sessionStorage, presence);
  await demo.seed(await sampleProject());
  return demo;
}

/** A storage of its own, as another tab's, that holds a copy of from. */
function copyOf(from: Storage): Storage {
  const map = new Map(
    Object.keys(from).map((key) => [key, from.getItem(key) as string]),
  );
  return {
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    clear: () => map.clear(),
  };
}

describe("the demo's store", () => {
  // Verifies: FR-PUB-03/AC5
  it("keeps the project apart from every store of the app's, and clearing it leaves nothing of it, and all of theirs", async () => {
    const device = new OfflineDatabase();
    await device.changePin("usr_jo", "prj_theirs", (pin) => ({
      user_id: "usr_jo",
      project_id: "prj_theirs",
      name: "Theirs",
      chosen: true,
      auto: false,
      pinned_at: "2026-11-26T10:00:00Z",
      status: "downloading",
      ...pin,
    }));
    await device.putSession({
      user_id: "usr_jo",
      session: {},
      account: {},
      instance: {},
      saved_at: "2026-11-26T10:00:00Z",
    } as never);
    localStorage.setItem("storycreep.last.usr_jo", "bd_theirs");
    sessionStorage.setItem("storycreep.history", "theirs");

    const demo = await seeded();
    deviceStorage().setItem("storycreep.palette", "x");
    expect(demo.kept).toBe(false);
    expect(await databases()).toEqual(
      [databaseName, demoDatabasePrefix + demo.id].sort(),
    );
    expect(databaseName.startsWith(demoDatabasePrefix)).toBe(false);
    for (const key of keysOf(sessionStorage)) {
      expect(
        key === "storycreep.history" || key.startsWith(demoStoragePrefix),
        key,
      ).toBe(true);
    }
    expect(keysOf(localStorage)).toEqual(["storycreep.last.usr_jo"]);
    expect(document.cookie).toBe("");
    expect(await device.copies(demo.id)).toEqual([]);

    await demo.clear();
    expect(await databases()).toEqual([databaseName]);
    expect(keysOf(sessionStorage)).toEqual(["storycreep.history"]);
    expect(keysOf(localStorage)).toEqual(["storycreep.last.usr_jo"]);
    expect((await device.session())?.user_id).toBe("usr_jo");
    await device.close();
  });

  // Verifies: FR-PUB-03/AC5
  it("keeps nothing that the page writes once it is cleared", async () => {
    const demo = await seeded();
    await demo.clear();
    demo.storage.setItem("late", "1");
    expect(demo.storage.getItem("late")).toBeNull();
    await expect(demo.db.session()).rejects.toThrow("The database has gone.");
    expect(await databases()).toEqual([]);
    expect(keysOf(sessionStorage)).toEqual([]);
  });

  // Verifies: FR-PUB-03/AC2
  it("is the tab's again after a reload, with what the visitor changed, and another's once cleared", async () => {
    const first = await seeded();
    first.storage.setItem("steps", "[1]");
    await first.db.close();

    const again = await tabDemo(sessionStorage, undefined);
    expect(again.kept).toBe(true);
    expect(again.id).toBe(first.id);
    expect(again.projectId).toBe(first.projectId);
    expect(again.storage.getItem("steps")).toBe("[1]");
    await again.clear();

    const next = await tabDemo(sessionStorage, undefined);
    expect(next.kept).toBe(false);
    expect(next.id).not.toBe(first.id);
  });

  it("starts another where the page did not finish making the one that the tab has", async () => {
    const half = await newDemo(sessionStorage, undefined);
    await half.db.changePin("usr_x", "prj_x", () => undefined);
    await half.db.close();
    const next = await tabDemo(sessionStorage, undefined);
    expect(next.kept).toBe(false);
    expect(next.id).not.toBe(half.id);
    expect(await databases()).toEqual([]);
  });

  it("starts another where the tab's is of a format that this version does not read", async () => {
    const old = await seeded();
    const db = await old.db.open();
    const [copy] = await db.getAll("copies");
    await db.put("copies", { ...copy, format: copyFormat + 1 });
    await old.db.close();
    const next = await tabDemo(sessionStorage, undefined);
    expect(next.kept).toBe(false);
    expect(await databases()).toEqual([]);
  });

  // Verifies: FR-PUB-03/AC2
  it("stays the tab's where the browser does not let the page read it, until the visitor has the tab let go of it", async () => {
    const first = await seeded();
    await first.db.close();
    // Refused, and then neither opened nor refused.
    for (const opening of [
      Promise.reject(new Error("refused")),
      new Promise<never>(() => {}),
    ]) {
      vi.spyOn(OfflineDatabase.prototype, "open").mockReturnValueOnce(opening);
      await expect(tabDemo(sessionStorage, undefined, 50)).rejects.toThrow(
        "did not open",
      );
    }
    const again = await tabDemo(sessionStorage, undefined);
    expect(again.id).toBe(first.id);
    expect(again.kept).toBe(true);
    await again.db.close();

    forgetDemo(sessionStorage);
    expect(keysOf(sessionStorage)).toEqual([]);
    await vi.waitFor(async () => expect(await databases()).toEqual([]));
  });

  // Verifies: FR-PUB-03/AC2
  it("stays the tab's where the browser does not delete it", async () => {
    const demo = await seeded();
    vi.spyOn(demo.db, "end").mockRejectedValueOnce(new Error("refused"));
    await expect(demo.clear()).rejects.toThrow("refused");
    await demo.db.close();
    const again = await tabDemo(sessionStorage, undefined);
    expect(again.kept).toBe(true);
    expect(again.id).toBe(demo.id);
    await again.clear();
    expect(await databases()).toEqual([]);
  });

  // Verifies: FR-PUB-03/AC5
  it("is a duplicated tab's own, which leaves the demo of the tab that it was copied from as it is", async () => {
    const { presence } = tabs();
    const first = await seeded(presence());
    const other = copyOf(sessionStorage);
    const second = await tabDemo(other, presence());
    expect(second.kept).toBe(false);
    expect(second.id).not.toBe(first.id);
    expect(demoOf(other)).toBe(second.id);
    // The copied keys of the first one's went from the copy alone.
    expect(other.length).toBe(1);
    expect(demoOf(sessionStorage)).toBe(first.id);
    expect(first.projectId).not.toBe("");
    expect((await first.db.session())?.user_id).toBeTypeOf("string");
  });

  it("lasts as long as the page in a tab that keeps nothing", async () => {
    const demo = await tabDemo(undefined, undefined);
    await demo.seed(await sampleProject());
    expect(demo.projectId).toMatch(/^prj_/);
    expect(demo.storage.length).toBeGreaterThan(0);
    expect(keysOf(sessionStorage)).toEqual([]);
    await demo.clear();
    expect(demo.storage.length).toBe(0);
    expect(await databases()).toEqual([]);
  });

  it("lasts as long as the page in a tab whose storage is full", async () => {
    const full = copyOf(sessionStorage);
    full.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
    const demo = await tabDemo(full, undefined);
    await demo.seed(await sampleProject());
    expect(demo.projectId).toMatch(/^prj_/);
    expect(full.length).toBe(0);
    await demo.clear();
  });

  it("has no small state before it has a storage, rather than the browser's", () => {
    expect(isDemo()).toBe(true);
    expect(() => deviceStorage()).toThrow("The demo has no storage yet.");
    keepDemoIn(sessionStorage);
    expect(deviceStorage()).toBe(sessionStorage);
    asPage();
    expect(deviceStorage()).toBe(localStorage);
  });
});

describe("the demos of closed tabs", () => {
  /** Makes the database of a demo that was open last ago milliseconds ago, or, for undefined, that its page did not finish making. */
  const make = async (id: string, ago?: number) => {
    const db = new OfflineDatabase(demoDatabasePrefix + id);
    await db.session();
    if (ago !== undefined) {
      await (await db.open()).put("sessions", {
        user_id: "usr_x",
        session: {},
        account: {},
        instance: {},
        saved_at: new Date(Date.now() - ago).toISOString(),
      } as never);
    }
    await db.close();
  };

  // Verifies: FR-PUB-03/AC5
  it("are deleted by the next page a day later, but the tab's own, one that a tab has, and one that a tab may come back to", async () => {
    const device = new OfflineDatabase();
    await device.session();
    await device.close();
    for (const id of ["closed", "own", "open"]) {
      await make(id, keptClosed + 1_000);
    }
    // As of a tab that went on to another page, or that the browser put to
    // sleep.
    await make("away", keptClosed - 60_000);
    await make("half");
    sessionStorage.setItem(demoStoragePrefix, "own");
    const { taken, presence } = tabs();
    taken.add("open");
    await deleteLeftDemos(presence, sessionStorage, 0);
    expect(await databases()).toEqual(
      [
        databaseName,
        `${demoDatabasePrefix}away`,
        `${demoDatabasePrefix}open`,
        `${demoDatabasePrefix}own`,
      ].sort(),
    );
    // A tab that comes back to one that was deleted starts another at once.
    expect(taken).toEqual(new Set(["open"]));
  });

  it("stay where a tab came back to one as the page was about to delete it", async () => {
    await make("back", keptClosed + 1_000);
    const { taken, presence } = tabs();
    const session = OfflineDatabase.prototype.session;
    vi.spyOn(OfflineDatabase.prototype, "session").mockImplementationOnce(
      async function (this: OfflineDatabase) {
        const found = await session.call(this);
        taken.add("back");
        return found;
      },
    );
    // The set as it was when the page asked.
    const open = presence();
    await deleteLeftDemos(
      () => ({ ...open, taken: async () => new Set() }),
      undefined,
      0,
    );
    expect(await databases()).toEqual([`${demoDatabasePrefix}back`]);
  });

  // Verifies: FR-PUB-03/AC5
  it("are told from one that a page has open, which notes so as it opens it, and every hour", async () => {
    const demo = await seeded();
    const noted = async () => (await demo.db.session())?.saved_at ?? "";
    vi.useFakeTimers({ toFake: ["setInterval", "Date"] });
    vi.setSystemTime("2027-01-01T10:00:00Z");
    demo.opened();
    await vi.waitFor(async () =>
      expect(await noted()).toMatch(/^2027-01-01T10:00/),
    );
    vi.advanceTimersByTime(60 * 60 * 1_000);
    await vi.waitFor(async () =>
      expect(await noted()).toMatch(/^2027-01-01T11:00/),
    );
    // Nothing notes one that has gone.
    await demo.clear();
    vi.advanceTimersByTime(60 * 60 * 1_000);
    vi.useRealTimers();
    expect(await databases()).toEqual([]);
  });

  it("stay where the browser does not let the page read them", async () => {
    await make("closed", keptClosed + 1_000);
    const { presence } = tabs();
    vi.spyOn(OfflineDatabase.prototype, "session").mockRejectedValueOnce(
      new Error("refused"),
    );
    await deleteLeftDemos(presence, undefined, 0);
    expect(await databases()).toEqual([`${demoDatabasePrefix}closed`]);
  });

  it("stay where the page cannot tell which the others have, or the browser does not list them", async () => {
    await make("closed", keptClosed + 1_000);
    await deleteLeftDemos(() => undefined, undefined, 0);
    expect(await databases()).toEqual([`${demoDatabasePrefix}closed`]);
    const { presence } = tabs();
    vi.stubGlobal("indexedDB", { open: () => {} });
    await deleteLeftDemos(presence, undefined, 0);
    vi.unstubAllGlobals();
  });
});

describe("the presence of the demos", () => {
  /** Web Locks of a browser whose pages all share held. */
  function fakeLocks(held: Set<string>): LockManager {
    return {
      request: (
        name: string,
        { signal }: { signal: AbortSignal },
        task: () => Promise<unknown>,
      ) => {
        if (!held.has(name)) {
          held.add(name);
          return task().finally(() => held.delete(name));
        }
        return new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        );
      },
      query: async () => ({
        held: [...held].map((name) => ({ name })),
        pending: [{ name: "another lock" }, {}],
      }),
    } as unknown as LockManager;
  }

  it("by Web Locks takes a demo that no page has, and gives up on one that another keeps", async () => {
    vi.useFakeTimers();
    const held = new Set<string>();
    const one = lockedPresence(fakeLocks(held));
    const other = lockedPresence(fakeLocks(held));
    expect(await one.take("a")).toBe(true);
    const second = other.take("a");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await second).toBe(false);
    expect(await other.taken()).toEqual(new Set(["a"]));
    one.release("a");
    await vi.advanceTimersByTimeAsync(0);
    expect(await other.taken()).toEqual(new Set());
    expect(await other.take("a")).toBe(true);
  });

  // Verifies: FR-PUB-03/AC2
  it("by Web Locks waits longer for the demo that the tab's last page had, which may hold it a while still", async () => {
    const request = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal("navigator", { locks: { request } });
    onTestFinished(() => void vi.unstubAllGlobals());
    vi.useFakeTimers();
    for (const [type, own, wait] of [
      ["navigate", false, 1_000],
      ["navigate", true, 10_000],
      ["reload", false, 10_000],
    ] as const) {
      vi.spyOn(performance, "getEntriesByType").mockReturnValue([
        { type } as unknown as PerformanceEntry,
      ]);
      void browserPresence(own)?.take("a");
      const { signal } = (
        request.mock.lastCall as unknown as [string, { signal: AbortSignal }]
      )[1];
      vi.advanceTimersByTime(wait - 1);
      expect(signal.aborted, type).toBe(false);
      vi.advanceTimersByTime(1);
      expect(signal.aborted, type).toBe(true);
    }
  });

  // Verifies: FR-PUB-03/AC2
  it("tells the demo of the tab's last page, which has gone, from that of a tab that this one was duplicated from", async () => {
    await (await newDemo(sessionStorage, undefined)).db.close();
    // Each page of the tab has a window of its own.
    const first = new EventTarget() as Window & typeof globalThis;
    notesLeaving(sessionStorage, first);
    expect(wasLeft(copyOf(sessionStorage))).toBe(false);
    first.dispatchEvent(new Event("pagehide"));
    expect(wasLeft(sessionStorage)).toBe(true);
    // The next page is open.
    expect(wasLeft(sessionStorage)).toBe(false);
    // So is one that the browser brings back whole.
    first.dispatchEvent(new Event("pagehide"));
    first.dispatchEvent(
      Object.assign(new Event("pageshow"), { persisted: true }),
    );
    expect(wasLeft(copyOf(sessionStorage))).toBe(false);
    // One whose demo has gone says nothing.
    forgetDemo(sessionStorage);
    first.dispatchEvent(new Event("pagehide"));
    expect(keysOf(sessionStorage)).toEqual([]);
    expect(wasLeft(undefined)).toBe(false);
  });

  it("without them asks the other pages, and takes a demo that none says it has", async () => {
    const pages: EventTarget[] = [];
    // A channel to the other pages, not to its own, as the browser's.
    const channel = () => {
      const page = new EventTarget();
      pages.push(page);
      return Object.assign(page, {
        postMessage: (data: unknown) => {
          for (const other of pages) {
            if (other !== page) {
              other.dispatchEvent(new MessageEvent("message", { data }));
            }
          }
        },
      }) as unknown as BroadcastChannel;
    };
    const one = askedPresence(channel());
    const other = askedPresence(channel());
    expect(await one.take("a")).toBe(true);
    expect(await other.take("a")).toBe(false);
    expect(await other.take("b")).toBe(true);
    expect(await one.taken()).toEqual(new Set(["a", "b"]));
    // Of several at once, as of those to delete.
    const third = askedPresence(channel());
    expect(
      await Promise.all(["a", "c", "b"].map((id) => third.take(id))),
    ).toEqual([false, true, false]);
    third.release("c");
    expect(await one.taken()).toEqual(new Set(["a", "b"]));
  });
});
