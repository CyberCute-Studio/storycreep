import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { databaseName, OfflineDatabase } from "../offline/db";
import { sampleProject } from "../test/sample";
import { deviceStorage, isDemo, keepDemoIn, runAsDemo } from "./mode";
import {
  askedPresence,
  type DemoPresence,
  deleteLeftDemos,
  demoDatabasePrefix,
  demoOf,
  demoStoragePrefix,
  lockedPresence,
} from "./presence";
import { type DemoStore, newDemo, tabDemo } from "./store";

// What the demo keeps, and that it goes (PRD FR-PUB-03 AC2 and AC5): a
// database and keys of its own, which no store of the app's is, that a
// reload of its tab finds again, and no other tab does, that clearing it
// deletes, and that the next page deletes once its tab has closed.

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
  /** Makes the database of a demo, as of a tab that may have closed. */
  const make = async (id: string) => {
    const db = new OfflineDatabase(demoDatabasePrefix + id);
    await db.session();
    await db.close();
  };

  // Verifies: FR-PUB-03/AC5
  it("are deleted by the next page, but the tab's own, and one that a tab has, or has again while its page reloads", async () => {
    const device = new OfflineDatabase();
    await device.session();
    await device.close();
    for (const id of ["closed", "closing", "own", "open", "reloading"]) {
      await make(id);
    }
    sessionStorage.setItem(demoStoragePrefix, "own");
    const { taken, presence } = tabs();
    taken.add("open");
    // A tab that has just closed holds its lock for a while still.
    taken.add("closing");
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const deleting = deleteLeftDemos(presence, sessionStorage, 5_000);
    await vi.advanceTimersByTimeAsync(4_000);
    taken.delete("closing");
    await vi.advanceTimersByTimeAsync(2_000);
    taken.add("reloading");
    await vi.advanceTimersByTimeAsync(4_000);
    vi.useRealTimers();
    await deleting;
    expect(await databases()).toEqual(
      [
        databaseName,
        `${demoDatabasePrefix}open`,
        `${demoDatabasePrefix}own`,
        `${demoDatabasePrefix}reloading`,
      ].sort(),
    );
  });

  it("stay where the page cannot tell which the others have, or the browser does not list them", async () => {
    await make("closed");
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
          return task();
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
  });
});
