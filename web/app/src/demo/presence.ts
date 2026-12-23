// Which demos the browser's tabs have open (PRD FR-PUB-03, plan note N149),
// each a database of its own (demo/store.ts), and the deletion of those
// that none has had open for a day, as of a tab that closed, which a page of
// the demo's and one of the app's each make after they start, as no browser
// tells a page that its tab closes. A tab holds a lock of its demo's ID (Web
// Locks) for as long as its page is open; one over plain HTTP, which has no
// Web Locks, asks the others instead (askedPresence).

import { deleteDB } from "idb";
import { OfflineDatabase, opensWithin } from "../offline/db";

/** What the name of each demo's database begins with, before its ID, which the name of no database of the app's does. */
export const demoDatabasePrefix = "storycreep-demo-";

/** What each key of the demos' in a tab's session storage begins with; the key itself holds the ID of the tab's demo. */
export const demoStoragePrefix = "storycreep.demo";

/** Returns the ID of the demo that the tab whose session storage is tab has, or had before it went to another page, or undefined for none. */
export function demoOf(tab: Storage | undefined): string | undefined {
  return tab?.getItem(demoStoragePrefix) ?? undefined;
}

/** Tells which demos the browser's tabs have open. */
export interface DemoPresence {
  /** Takes the demo of id for the page, until it closes, and resolves to whether it could: not one that another tab has. */
  take(id: string): Promise<boolean>;
  /** Resolves to the IDs of the demos that the browser's tabs have open. */
  taken(): Promise<ReadonlySet<string>>;
}

/** How long, in milliseconds, a page waits for the lock of the demo that its tab's storage names, which another tab has for good where this one was duplicated from it. */
const lockWait = 1_000;

/**
 * How long, in milliseconds, one that a reload loaded waits for it, which
 * the page before it may hold a while still on a busy machine: its tab's
 * demo is its own, which it would otherwise lose, unasked.
 */
const reloadWait = 10_000;

/** Reports whether the page is a reload of its tab's. */
function reloaded(): boolean {
  const [load] = performance.getEntriesByType?.("navigation") ?? [];
  return (load as PerformanceNavigationTiming | undefined)?.type === "reload";
}

/** Returns the presence of the browser's tabs by Web Locks, which the browser lets go as a page closes, however it does, each waited for as long as wait. */
export function lockedPresence(
  locks: LockManager,
  wait = lockWait,
): DemoPresence {
  return {
    take: (id) =>
      new Promise((resolve) => {
        const waited = new AbortController();
        const timer = setTimeout(() => waited.abort(), wait);
        locks
          .request(demoDatabasePrefix + id, { signal: waited.signal }, () => {
            clearTimeout(timer);
            resolve(true);
            // Held until the page closes.
            return new Promise<never>(() => {});
          })
          .catch(() => {
            clearTimeout(timer);
            resolve(false);
          });
      }),
    taken: async () => {
      const { held = [], pending = [] } = await locks.query();
      return new Set(
        [...held, ...pending].flatMap(({ name }) =>
          name?.startsWith(demoDatabasePrefix)
            ? [name.slice(demoDatabasePrefix.length)]
            : [],
        ),
      );
    },
  };
}

/** How long, in milliseconds, a page waits for the other tabs to say which demos they have (askedPresence). */
const askWait = 300;

/**
 * Returns the presence of the browser's tabs where it has no Web Locks, as
 * over plain HTTP: each page asks the others, over channel, which demos
 * they have, and takes one that none says that it has.
 */
export function askedPresence(channel: BroadcastChannel): DemoPresence {
  const mine = new Set<string>();
  const others = new Set<string>();
  channel.addEventListener("message", (event: MessageEvent) => {
    const { asks, has } = (event.data ?? {}) as {
      asks?: unknown;
      has?: unknown;
    };
    if (asks === true && mine.size > 0) {
      channel.postMessage({ has: [...mine] });
    } else if (Array.isArray(has)) {
      for (const id of has) {
        others.add(String(id));
      }
    }
  });
  const ask = async () => {
    others.clear();
    channel.postMessage({ asks: true });
    await new Promise((resolve) => setTimeout(resolve, askWait));
    return others;
  };
  return {
    take: async (id) => {
      if ((await ask()).has(id)) {
        return false;
      }
      mine.add(id);
      return true;
    },
    taken: async () => new Set([...mine, ...(await ask())]),
  };
}

/** Returns the presence of the demos of the browser's tabs, or undefined where the page has nothing to tell it by. */
export function browserPresence(): DemoPresence | undefined {
  if (navigator.locks !== undefined) {
    return lockedPresence(navigator.locks, reloaded() ? reloadWait : lockWait);
  }
  return typeof BroadcastChannel === "undefined"
    ? undefined
    : askedPresence(new BroadcastChannel(demoDatabasePrefix));
}

/** How long, in milliseconds, a page waits before it looks for the demos that were left, so that it starts first. */
const leftWait = 5_000;

/**
 * How long, in milliseconds, a demo that no tab has open is kept: a tab that
 * went on to another page, as from the demo to the one that signs up, or
 * that the browser put to sleep, has its demo closed, and comes back to it,
 * and no other page can tell it from one that closed.
 */
export const keptClosed = 24 * 60 * 60 * 1_000;

/** Reports whether the demo of id was open last longer ago than keptClosed, or holds none, as one that its page did not finish making; not one that the browser does not let the page read. */
async function leftLongAgo(id: string): Promise<boolean> {
  const db = new OfflineDatabase(demoDatabasePrefix + id);
  try {
    if (!(await opensWithin(db, leftWait))) {
      return false;
    }
    const session = await db.session();
    return (
      session === undefined ||
      Date.now() - Date.parse(session.saved_at) >= keptClosed
    );
  } catch {
    return false;
  } finally {
    void db.close();
  }
}

/**
 * Deletes the database of each demo that no tab has, and none has had for
 * keptClosed (DemoStore.opened), but the one of the tab whose session
 * storage is tab, which it may come back to, as from the page that signs up.
 * It does nothing where the browser does not list its databases, nor where
 * the page cannot tell which the others have.
 */
export async function deleteLeftDemos(
  presence: () => DemoPresence | undefined,
  tab: Storage | undefined,
  wait = leftWait,
): Promise<void> {
  if (
    typeof indexedDB === "undefined" ||
    typeof indexedDB.databases !== "function"
  ) {
    return;
  }
  // The databases first, and then who has them: a tab takes its demo before
  // it makes its database, so that one that starts meanwhile is not taken
  // for one that closed.
  const own = demoOf(tab);
  const ids = (await indexedDB.databases()).flatMap(({ name }) =>
    name?.startsWith(demoDatabasePrefix)
      ? [name.slice(demoDatabasePrefix.length)]
      : [],
  );
  const open = ids.length === 0 ? undefined : presence();
  if (open === undefined) {
    return;
  }
  await new Promise((resolve) => setTimeout(resolve, wait));
  const taken = await open.taken();
  await Promise.all(
    ids.map(async (id) => {
      if (id !== own && !taken.has(id) && (await leftLongAgo(id))) {
        await deleteDB(demoDatabasePrefix + id);
      }
    }),
  );
}
