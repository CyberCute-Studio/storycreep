// What a tester plays (PRD FR-PLAY-07, plan item 135, note N151): the flow
// of a release's files, on the shared flow's Runtime, in strict mode, as
// play mode runs the draft (§5.8.7), from the project's entry, with no
// request of the server but the one that read the files. It shows what a
// game would, the speaker, the text, and the choices, as they are once the
// node is ready (§8.4.3), and none of what an author's play mode shows
// besides: no node's title, no value, no choice that is hidden. No game runs
// there to answer the calls of the project's host functions (FR-EXPR-05), so
// each gives its type's zero value, as play mode's does of a function that
// its author set no stub of.

import type {
  Choice,
  Event,
  Observer,
  Phase,
  Reason,
  Runtime,
} from "@storycreep/shared/flow";
import type { Board, Components, Manifest } from "@storycreep/shared/published";
import type { SaveState } from "@storycreep/shared/save-state";
import { createStore, type StoreApi } from "zustand/vanilla";

// What plays a release: the shared flow's loader, with the JSON Schemas that
// it checks the files against, and its runtime, the expressions' values, and
// what reads a zip, read as the page asks for a link's release, whose request
// names the newest version of the format that the loader reads, rather than
// with the page.
const engine = () =>
  Promise.all([
    import("@storycreep/shared/flow"),
    import("../releases/zip"),
    import("@storycreep/shared/expr"),
  ]);

/** Where the flow is, as the tester sees it. */
export interface Scene {
  /** The node's ID, which feedback names, or "" where the flow never started, as of a release without an entry. */
  readonly node: string;
  /** Who speaks, or "" for nobody. */
  readonly speaker: string;
  readonly text: string;
  readonly choices: readonly Choice[];
  /** Why the flow ended here (§5.8.5), if it did. */
  readonly ended: Reason | undefined;
  /** Whether a runtime error halted the flow here (§5.8.7). */
  readonly halted: boolean;
}

/** What the page shows of a Player. */
export interface PlayerState {
  readonly scene: Scene;
  /** Whether there is a choice to step back from. */
  readonly back: boolean;
  /** How many turns the tester took, choices, steps back, and starts, after each of which the page's focus goes to the scene. */
  readonly turn: number;
}

/** What became of the feedback that the tester sent last: nothing yet, or none of what they write now; that it is on its way; that it was sent; or why it was refused. */
export type Sending =
  | { readonly status: "none" | "pending" | "sent" }
  | { readonly status: "refused"; readonly error: Error };

/** What the tester has typed into the feedback's form, and what became of what they sent. */
export interface FeedbackDraft {
  readonly text: string;
  readonly name: string;
  readonly sending: Sending;
}

/** A release that a tester plays, as long as its page is open. */
export class Player {
  /** The project's name. */
  readonly project: string;
  /** The release's version. */
  readonly version: string;
  readonly store: StoreApi<PlayerState>;
  /** The feedback that the tester is writing or sending, which outlives the page's components as the play does, so that a page that shows itself anew, as once another tab has signed in, loses none of it, nor sends it twice. */
  readonly feedback: StoreApi<FeedbackDraft> = createStore<FeedbackDraft>(
    () => ({ text: "", name: "", sending: { status: "none" } }),
  );
  private readonly runtime: Runtime;
  // The scenes before each choice that the tester took since the start, with
  // the runtime's state there.
  private back: { readonly scene: Scene; readonly state: SaveState }[] = [];
  // The text of the node that the runtime's call came to, as it was once the
  // node was ready, which after takes: that of an ending, before the ending's
  // on-exit, which may change the values that the text shows.
  private readyText: string | undefined;

  /**
   * Starts the release of manifest at its entry on the runtime that runs
   * makes, one of the release's snapshot that has not started, which tells
   * the observer that it is given, and whose elements' speakers speakers
   * names, by the node's ID.
   */
  constructor(
    runs: (observer: Observer) => Runtime,
    manifest: Manifest,
    private readonly speakers: ReadonlyMap<string, string>,
  ) {
    this.runtime = runs({
      ready: () => {
        this.readyText = this.runtime.text();
      },
    });
    this.project = manifest.project.name;
    this.version =
      manifest.snapshot.channel === "release" ? manifest.snapshot.version : "";
    const scene = this.after(this.runtime.start("", ""));
    this.store = createStore<PlayerState>(() => ({
      scene,
      back: false,
      turn: 0,
    }));
  }

  /** Takes the scene's choice of the connection id. One that it does not offer, as once the flow halted, does nothing. */
  choose(id: string): void {
    const { scene } = this.store.getState();
    if (scene.halted || !scene.choices.some((c) => c.id === id)) {
      return;
    }
    const state = this.runtime.saveState();
    const next = this.after(this.runtime.choose(id));
    this.back.push({ scene, state });
    this.show(next);
  }

  /** Returns to where the tester took the last choice, with the state that the flow had there. */
  stepBack(): void {
    const last = this.back.at(-1);
    if (last === undefined) {
      return;
    }
    this.runtime.loadState(last.state);
    this.back.pop();
    this.show(last.scene);
  }

  /** Starts the release anew, with its own values and no node visited. */
  startAgain(): void {
    const next = this.after(this.runtime.reset());
    this.back = [];
    this.show(next);
  }

  private show(scene: Scene): void {
    this.store.setState((s) => ({
      scene,
      back: this.back.length > 0,
      turn: s.turn + 1,
    }));
  }

  // after returns the scene that a call of the runtime, which emitted events,
  // came to.
  private after(events: readonly Event[]): Scene {
    const { node, phase }: { node: string; phase: Phase | "" } =
      this.runtime.current();
    let ended: Reason | undefined;
    for (const e of events) {
      if (e.kind === "end") {
        ended = e.reason;
      }
    }
    const text = this.readyText ?? this.runtime.text();
    this.readyText = undefined;
    return {
      node,
      speaker: this.speakers.get(node) ?? "",
      text,
      choices: this.runtime.choices(),
      ended: phase === "ended" ? ended : undefined,
      halted: this.runtime.halted(),
    };
  }
}

/** The newest version of the published format that the page plays, which it asks the server for. */
export async function playedSchema(): Promise<number> {
  const [{ supportedSchema }] = await engine();
  return supportedSchema().max;
}

/**
 * Returns the player of the release whose files the zip of bytes holds, as
 * the server's export writes it. It throws a LoadError of files that are no
 * whole release.
 */
export async function playerOf(
  bytes: Uint8Array<ArrayBuffer>,
  signal?: AbortSignal,
): Promise<Player> {
  const [{ COMPONENTS_PATH, load, Runtime }, { readZip }, { zeroOf }] =
    await engine();
  const files = await readZip(bytes);
  const snapshot = await load(files, { signal });
  // The snapshot keeps neither a component's name nor an element's speaker,
  // which no expression reads.
  const read = <T>(path: string): T =>
    JSON.parse(new TextDecoder().decode(files.get(path))) as T;
  const names = new Map(
    read<Components>(COMPONENTS_PATH).components.map((c) => [c.id, c.name]),
  );
  const speakers = new Map<string, string>();
  for (const { file } of snapshot.manifest.boards) {
    for (const node of read<Board>(file).nodes) {
      if (node.speaker !== undefined) {
        speakers.set(node.id, names.get(node.speaker) ?? "");
      }
    }
  }
  return new Player(
    (observer) => {
      const runtime = new Runtime(snapshot, true, observer);
      for (const { name, returns } of snapshot.functions.values()) {
        runtime.registerFunction(name, () => zeroOf(returns));
      }
      return runtime;
    },
    snapshot.manifest,
    speakers,
  );
}
