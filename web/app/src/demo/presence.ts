// Which demos the browser's tabs have open (PRD FR-PUB-03, plan note N149),
// each a database of its own (demo/store.ts), and the deletion of those
// that none has, as of a tab that closed, which a page of the demo's and one
// of the app's each make after they start, as no browser tells a page that
// its tab closes. A tab holds a lock of its demo's ID (Web Locks) for as
// long as its page is open; one over plain HTTP, which has no Web Locks,
// asks the others instead (askedPresence).

import { deleteDB } from "idb";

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

/** How long, in milliseconds, a page waits for the lock of its tab's demo, which the page before a reload may hold for a moment still. */
const lockWait = 1_000;

/** Returns the presence of the browser's tabs by Web Locks, which the browser lets go as a page closes, however it does. */
export function lockedPresence(locks: LockManager): DemoPresence {
  return {
    take: (id) =>
      new Promise((resolve) => {
        const waited = new AbortController();
        const timer = setTimeout(() => waited.abort(), lockWait);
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
    return lockedPresence(navigator.locks);
  }
  return typeof BroadcastChannel === "undefined"
    ? undefined
    : askedPresence(new BroadcastChannel(demoDatabasePrefix));
}

/**
 * How long, in milliseconds, a page waits before it asks which demos the
 * tabs have, as a tab that has just closed holds its lock for a few seconds
 * still, and how long a demo must then be found open by no tab before it is
 * taken for one whose tab closed, rather than one whose page is reloading.
 */
const leftWait = 5_000;

/**
 * Deletes the database of each demo that no tab has, as of one that closed,
 * but the one of the tab whose session storage is tab, which it may come
 * back to, as from the page that signs up. It does nothing where the
 * browser does not list its databases, nor where the page cannot tell which
 * the others have.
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
  let ids = (await indexedDB.databases()).flatMap(({ name }) =>
    name?.startsWith(demoDatabasePrefix)
      ? [name.slice(demoDatabasePrefix.length)]
      : [],
  );
  const open = ids.length === 0 ? undefined : presence();
  if (open === undefined) {
    return;
  }
  ids = ids.filter((id) => id !== own);
  for (let check = 0; check < 2 && ids.length > 0; check++) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    const taken = await open.taken();
    ids = ids.filter((id) => !taken.has(id));
  }
  await Promise.all(ids.map((id) => deleteDB(demoDatabasePrefix + id)));
}
