// What the demo keeps, and for how long (PRD FR-PUB-03, plan note N154): a
// demo is a tab's own, from when the tab first opens /demo until its
// visitor clears it, or the tab closes. A reload of the tab finds it again,
// by the ID that the tab's session storage holds, and offers to resume it,
// or to start over. It keeps the project, and the changes made to it, in a
// database of its own, whose name holds its ID, and its small state, as the
// undo's steps and the board shown last, in the tab's session storage, under
// keys that hold its ID, so that neither is ever the app's, nor another
// tab's: no store of the app's is opened on the demo's page, and none of the
// demo's on the app's.
//
// A page cannot tell that its tab closes from that it reloads, and no
// browser's database lasts for a tab alone, so the database of a tab that
// closed stays until a page of the demo's, or of the app's, starts a day or
// more after the demo was open last, which deletes every such demo's that no
// tab has (demo/presence.ts), and no page shows it meanwhile: a tab that is
// on another page may come back to its own. That a tab has its demo open
// tells a tab that was duplicated from it, whose session storage is a copy
// of its own, that the demo is not its own, so that it starts another.

import { formatUuid, newUuid } from "@storycreep/shared/ids";
import { deleteDB } from "idb";
import { OfflineDatabase, opensWithin } from "../offline/db";
import { rememberBoard } from "../project/lastOpened";
import { keepDemoIn } from "./mode";
import {
  type DemoPresence,
  demoDatabasePrefix,
  demoOf,
  demoStoragePrefix,
} from "./presence";
import type { Sample } from "./sample";

/**
 * The keys of storage that begin with prefix, as a storage of their own,
 * whose keys are without it, or a storage that lasts as long as the page
 * where the browser gives none. Once it has ended, it is empty, and keeps
 * nothing that is written to it.
 */
class PrefixedStorage implements Storage {
  [name: string]: unknown;
  private readonly storage: Storage | undefined;
  private readonly prefix: string;
  private readonly page = new Map<string, string>();
  private ended = false;

  constructor(storage: Storage | undefined, prefix: string) {
    this.storage = storage;
    this.prefix = prefix;
  }

  private keys(): string[] {
    const { storage } = this;
    if (storage === undefined) {
      return [...this.page.keys()];
    }
    return Array.from({ length: storage.length }, (_, i) => storage.key(i))
      .filter((key) => key?.startsWith(this.prefix) === true)
      .map((key) => (key as string).slice(this.prefix.length));
  }

  get length(): number {
    return this.keys().length;
  }

  key(index: number): string | null {
    return this.keys()[index] ?? null;
  }

  getItem(key: string): string | null {
    return this.storage === undefined
      ? (this.page.get(key) ?? null)
      : this.storage.getItem(this.prefix + key);
  }

  setItem(key: string, value: string): void {
    if (this.ended) {
      return;
    }
    if (this.storage === undefined) {
      this.page.set(key, value);
    } else {
      this.storage.setItem(this.prefix + key, value);
    }
  }

  removeItem(key: string): void {
    this.page.delete(key);
    this.storage?.removeItem(this.prefix + key);
  }

  clear(): void {
    for (const key of this.keys()) {
      this.removeItem(key);
    }
  }

  /** Empties the storage, which keeps nothing from now on. */
  end(): void {
    this.clear();
    this.ended = true;
  }
}

/** The key of the demo's storage that holds the ID of its project. */
const projectKey = "project";

/**
 * How long, in milliseconds, a page waits for the browser to open the
 * demo's database, which one may never do, nor refuse, rather than show
 * nothing for good.
 */
const databaseWait = 15_000;

/** How often, in milliseconds, a page notes that its demo is open (DemoStore.opened), far more often than keptClosed. */
const openedEvery = 60 * 60 * 1_000;

/** A tab's demo: its database, and its storage. */
export class DemoStore {
  /** The database of the demo's project and of its changes, which the page reads and writes as the app does the device's (offline/db.ts). */
  readonly db: OfflineDatabase;
  /** What keeps the demo's small state. */
  readonly storage: Storage;
  readonly id: string;
  /** Whether the tab had the demo before the page loaded, as before a reload, so that its visitor may resume it. */
  readonly kept: boolean;
  private readonly tab: Storage | undefined;
  private readonly state: PrefixedStorage;

  constructor(id: string, kept: boolean, tab: Storage | undefined) {
    this.id = id;
    this.kept = kept;
    this.tab = tab;
    this.db = new OfflineDatabase(demoDatabasePrefix + id);
    this.state = new PrefixedStorage(tab, `${demoStoragePrefix}.${id}.`);
    this.storage = this.state;
  }

  /**
   * Makes the demo's project sample, as a project that the device keeps
   * offline for its visitor (PRD FR-OFF-02), with the session that a page
   * starts from offline, and has the demo open at the sample's entry board.
   * It rejects where the browser refuses, as with the site's data blocked.
   */
  async seed(sample: Sample): Promise<void> {
    await this.ready();
    const { project, workspace, doc, account } = sample;
    const at = new Date().toISOString();
    keepDemoIn(this.storage);
    this.storage.setItem(projectKey, project.id);
    await this.db.changePin(account.id, project.id, () => ({
      user_id: account.id,
      project_id: project.id,
      name: project.name,
      chosen: true,
      auto: false,
      pinned_at: at,
      status: "downloading",
    }));
    await this.db.writeCopy(
      {
        user_id: account.id,
        project_id: project.id,
        seq: doc.seq,
        project,
        workspace,
        saved_at: at,
      },
      doc,
      undefined,
    );
    await this.db.putSession({
      user_id: account.id,
      session: sample.session,
      account,
      instance: sample.instance,
      saved_at: at,
    });
    rememberBoard(account.id, project.id, sample.entry);
  }

  /** The ID of the demo's project, once it has one (seed). */
  get projectId(): string {
    return this.storage.getItem(projectKey) ?? "";
  }

  /** Rejects unless the browser opens the demo's database, within databaseWait. */
  private async ready(wait = databaseWait): Promise<void> {
    if (!(await opensWithin(this.db, wait))) {
      throw new Error("The browser did not open the demo's database.");
    }
  }

  /**
   * Reports whether the database holds the demo whole, as one that its page
   * finished making, in the format that this version of the app reads; it
   * rejects where the browser does not let the page read it, which tells
   * nothing of the demo.
   */
  async whole(wait = databaseWait): Promise<boolean> {
    await this.ready(wait);
    const session = await this.db.session();
    return (
      session !== undefined &&
      this.projectId !== "" &&
      (await this.db.copySeq(session.user_id, this.projectId)) !== undefined
    );
  }

  /**
   * Notes that a page has the demo open now, and again every hour, from
   * which the pages of other tabs tell one that was left (deleteLeftDemos).
   */
  opened(): void {
    const note = async () => {
      const session = await this.db.session();
      if (session !== undefined) {
        const saved_at = new Date().toISOString();
        await this.db.putSession({ ...session, saved_at });
      }
    };
    // The demo that has ended takes no note, nor needs one.
    void note().catch(() => undefined);
    setInterval(() => void note().catch(() => undefined), openedEvery);
  }

  /**
   * Deletes everything that the demo keeps, and keeps nothing that the page
   * writes after (AC5). Where the browser does not delete the database, it
   * rejects, and the tab has the demo still, which a page loaded anew
   * offers to resume, though this one can write to it no longer.
   */
  async clear(): Promise<void> {
    await this.db.end();
    this.state.end();
    if (demoOf(this.tab) === this.id) {
      this.tab?.removeItem(demoStoragePrefix);
    }
  }
}

/**
 * Has the tab, whose session storage is tab, let go of the demo that it has,
 * which its page cannot read, so that the next load makes another, without
 * waiting for the browser to delete a database that it may not let go of.
 */
export function forgetDemo(tab: Storage | undefined): void {
  const id = demoOf(tab);
  new PrefixedStorage(tab, demoStoragePrefix).clear();
  if (id !== undefined) {
    // A browser without IndexedDB, or that refuses it, throws at once, which
    // would keep the page from saying that the demo could not start.
    void (async () => deleteDB(demoDatabasePrefix + id))().catch(
      () => undefined,
    );
  }
}

/**
 * Makes a new demo of the tab, whose session storage is tab, in place of
 * the one that it had, of which the storage may hold the keys still, as one
 * copied from the tab that it was duplicated from.
 */
export async function newDemo(
  tab: Storage | undefined,
  presence: DemoPresence | undefined,
): Promise<DemoStore> {
  const id = formatUuid(newUuid());
  await presence?.take(id);
  new PrefixedStorage(tab, demoStoragePrefix).clear();
  try {
    tab?.setItem(demoStoragePrefix, id);
  } catch {
    // A tab whose storage takes nothing, as a full one, has a new demo at
    // each load, whose small state lasts as long as the page.
    return new DemoStore(id, false, undefined);
  }
  return new DemoStore(id, false, tab);
}

/**
 * Returns the demo of the tab, whose session storage is tab: the one that it
 * had before the page loaded, if it is whole still, and no other tab has it,
 * as the one that this tab was duplicated from, or else a new one. It
 * rejects where the browser does not let the page read the one that it had,
 * within wait, rather than delete what the visitor made.
 */
export async function tabDemo(
  tab: Storage | undefined,
  presence: DemoPresence | undefined,
  wait = databaseWait,
): Promise<DemoStore> {
  const id = demoOf(tab);
  if (id !== undefined && (await presence?.take(id)) !== false) {
    const demo = new DemoStore(id, true, tab);
    if (await demo.whole(wait)) {
      return demo;
    }
    // One that its page did not finish making, or that the browser took, or
    // that an earlier version of the app made, whose format this one lacks.
    await demo.clear().catch(() => undefined);
  }
  return newDemo(tab, presence);
}
