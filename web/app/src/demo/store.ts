// What the demo keeps, and for how long (PRD FR-PUB-03, plan note N149): a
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
// closed stays until a page of the demo's, or of the app's, next starts,
// which deletes every demo's that no tab has (demo/presence.ts), and no page
// shows it meanwhile. That a tab has its demo open tells a tab that was
// duplicated from it, whose session storage is a copy of its own, that the
// demo is not its own, so that it starts another.

import { formatUuid, newUuid } from "@storycreep/shared/ids";
import { OfflineDatabase } from "../offline/db";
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

  /** Deletes everything that the demo keeps, and keeps nothing that the page writes after (AC5). */
  async clear(): Promise<void> {
    this.state.end();
    if (demoOf(this.tab) === this.id) {
      this.tab?.removeItem(demoStoragePrefix);
    }
    await this.db.end();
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
    // A tab that keeps nothing has a new demo at each load.
  }
  return new DemoStore(id, false, tab);
}

/**
 * Returns the demo of the tab, whose session storage is tab: the one that it
 * had before the page loaded, if it holds a project still, and no other tab
 * has it, as the one that this tab was duplicated from, or else a new one.
 */
export async function tabDemo(
  tab: Storage | undefined,
  presence: DemoPresence | undefined,
): Promise<DemoStore> {
  const id = demoOf(tab);
  if (id !== undefined && (await presence?.take(id)) !== false) {
    const demo = new DemoStore(id, true, tab);
    const session = await demo.db.session().catch(() => undefined);
    if (session !== undefined && demo.projectId !== "") {
      return demo;
    }
    // One that its page did not finish making, or that the browser took.
    await demo.clear().catch(() => undefined);
  }
  return newDemo(tab, presence);
}
