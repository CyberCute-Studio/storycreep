// Godot, for the journeys that the Godot addon makes (journey-godot.spec.ts),
// and for the documentation's tutorial (walkthrough/tutorial.spec.ts): a game
// of its own, made of the repository's addon, and, for the journeys, of its
// example game, opened in Godot's editor, headless, whose Storycreep dock a
// script drives as its developer does, and run, whose buttons a script
// presses as its player does (godot/test/journeys). Both have settings of
// their own, the editor's and the game's, in the game's directory rather than
// the developer's, whose tokens and cache they neither read nor change, but
// for an editor in self-contained mode, which keeps its settings beside it.

import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The Godot editor that STORYCREEP_E2E_GODOT names, a version that the addon
 * supports: CI's end-to-end job, for the journeys, and its image job, for the
 * tutorial's walkthrough, set it to the newest stable one that CI tests the
 * addon in. A run without it skips both, but in CI, where it fails them.
 */
export const godot = process.env.STORYCREEP_E2E_GODOT || undefined;

/** The repository's Godot project. */
const repository = fileURLToPath(new URL("../../../godot/", import.meta.url));

/** A step of a script that the developer or the player takes, as developer.gd and player.gd say. */
export type Step = string[];

/** What was shown once each step was taken: the texts of the controls. */
export type Shown = string[][];

/** A game that a test made. */
export interface Game {
  /** The directory of its Godot project. */
  project: string;
  /** Opens the project in the editor, has the developer take steps, in the Storycreep dock or on a scene (developer.gd, scene.gd), and returns what the dock showed after each, nothing before it is open. */
  develop(steps: Step[]): Promise<Shown>;
  /** Runs the game, has the player take steps, and returns what it showed after each. */
  play(steps: Step[]): Promise<Shown>;
  /** Removes the game. */
  remove(): Promise<void>;
}

/** Makes a game of the addon and the example game, with nothing pulled into it, and has the editor import it. */
export function makeGame(): Promise<Game> {
  return makeProject(
    [
      ["addons/storycreep", "addons/storycreep"],
      ["example", "example"],
    ],
    `config/name="Harbour"
run/main_scene="res://example/main.tscn"`,
    ["storycreep", "journeys"],
  );
}

/**
 * Makes a new Godot project, as the Project Manager does, with nothing in it
 * but the repository's addon, in its directory, as a reader of the docs has
 * it once they copied it there, and not enabled, and has the editor import
 * it.
 */
export function newProject(name: string): Promise<Game> {
  return makeProject(
    [["addons/storycreep", "addons/storycreep"]],
    `config/name=${JSON.stringify(name)}`,
    ["journeys"],
  );
}

/**
 * Makes a Godot project of files, each a path of the repository's with the
 * project's own, and of application, the settings of that section of its
 * project.godot, with the plugins of the names enabled, and has the editor
 * import it. It holds the scripts of godot/test/journeys too, the plugin and
 * the autoload that take the steps of its developer and its player.
 */
async function makeProject(
  files: [from: string, to: string][],
  application: string,
  plugins: string[],
): Promise<Game> {
  if (godot === undefined) {
    throw new Error("STORYCREEP_E2E_GODOT names no Godot editor");
  }
  const dir = await mkdtemp(join(tmpdir(), "storycreep-e2e-game-"));
  const project = join(dir, "game");
  const home = join(dir, "home");
  // The editor's settings say English, which a new editor would otherwise
  // take from the system's language, and the dock with it, whose controls
  // the developer's script finds by their English texts. Each Godot from
  // 4.3 reads the file of the newest version before its own where it has
  // none of its own, and the setting has a new name in later versions, so
  // both are written. Godot keeps its settings in godot on Linux, and in
  // Godot on Windows and macOS.
  const settings = join(
    home,
    process.platform === "win32" || process.platform === "darwin"
      ? "Godot"
      : "godot",
  );
  await mkdir(settings, { recursive: true });
  await writeFile(
    join(settings, "editor_settings-4.3.tres"),
    `[gd_resource type="EditorSettings" format=3]

[resource]
interface/editor/editor_language = "en"
interface/editor/localization/editor_language = "en"
`,
  );
  for (const [from, to] of [...files, ["test/journeys", "addons/journeys"]]) {
    await cp(join(repository, from), join(project, to), { recursive: true });
  }
  await writeFile(
    join(project, "project.godot"),
    `config_version=5

[application]

${application}

[autoload]

Player="*res://addons/journeys/player.gd"

[editor_plugins]

enabled=PackedStringArray(${plugins.map((name) => `"res://addons/${name}/plugin.cfg"`).join(", ")})
`,
  );

  /** Runs Godot with args, and script, the steps that it takes, if any, and returns what it showed. */
  const run = async (
    args: string[],
    errors: RegExp,
    steps?: Step[],
  ): Promise<Shown> => {
    const script = join(dir, "journey.json");
    if (steps !== undefined) {
      await writeFile(script, JSON.stringify(steps));
      await rm(`${script}.said`, { force: true });
    }
    const { output, code } = await godotOf(
      ["--headless", "--path", project, ...args],
      home,
      steps === undefined ? {} : { STORYCREEP_JOURNEY: script },
    );
    const said: { error: string; steps: { shown: string[] }[] } =
      steps === undefined
        ? { error: "", steps: [] }
        : JSON.parse(
            await readFile(`${script}.said`, "utf8").catch(
              () => `{"error":"Godot took no step","steps":[]}`,
            ),
          );
    if (said.error !== "" || code !== 0 || errors.test(output)) {
      throw new Error(
        `Godot ${args.join(" ")} exited with ${code}: ${said.error}\n${output}`,
      );
    }
    return said.steps.map((step) => step.shown);
  };

  // The errors that fail a run: of the editor's, a script that does not
  // load or fails, and one that the addon reports, as CI's Godot job reads
  // them, as the editor itself reports others, headless; and any of the
  // game's.
  const inEditor =
    /SCRIPT ERROR|Parse Error|Failed to load script|Unable to load addon script|ERROR:.*Storycreep:/;
  const inGame = /ERROR/;
  const remove = () => rm(dir, { recursive: true, force: true, maxRetries: 5 });
  try {
    await run(["--import"], inEditor);
  } catch (error) {
    await remove();
    throw error;
  }
  return {
    project,
    develop: (steps) => run(["--editor"], inEditor, steps),
    play: (steps) => run([], inGame, steps),
    remove,
  };
}

/** Runs Godot with args, its settings and its data in home, until it exits, and returns what it printed, and its exit code, or fails once 3 minutes have passed. */
async function godotOf(
  args: string[],
  home: string,
  env: Record<string, string>,
): Promise<{ output: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(godot ?? "", args, {
      env: {
        ...process.env,
        // Where Godot keeps its settings, its data, and its cache, on Linux,
        // Windows, and macOS.
        XDG_CONFIG_HOME: home,
        XDG_DATA_HOME: home,
        XDG_CACHE_HOME: home,
        APPDATA: home,
        LOCALAPPDATA: home,
        HOME: home,
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", (text: string) => {
        output += text;
      });
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), 180_000);
    child.on("error", reject);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      // A journey that could not be taken, whose Godot exits with 1, says why
      // in what it wrote.
      if (code === null) {
        reject(new Error(`Godot ended by ${signal}:\n${output}`));
      } else {
        resolve({ output, code });
      }
    });
  });
}
