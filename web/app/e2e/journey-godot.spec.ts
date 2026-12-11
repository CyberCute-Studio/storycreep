import { createHash } from "node:crypto";
import { appendFile, readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import type { PlaywrightWorkerArgs } from "@playwright/test";
import { newId } from "@storycreep/shared/ids";
import { apply, firstWorkspace } from "./content.ts";
import { owner, port } from "./environment.ts";
import { apiSignIn, expect, test } from "./fixtures.ts";
import { godot, makeGame, type Shown, type Step } from "./godot.ts";
import { startInstance } from "./instance.ts";
import {
  choiceOf,
  elementOf,
  makeHarbour,
  paragraph,
  publish,
} from "./journeys.ts";

// Journeys J5 and J6 of PRD §3 (plan item 118, NFR-Q-03): the Storycreep
// dock in Godot's editor, whose developer pulls release 1.4.0 over 1.3.0,
// and rolls back once the instance cannot be reached, and the game that
// their releases' narrative runs in. Godot is the one that
// STORYCREEP_E2E_GODOT names (godot.ts), and the instance is one of the
// journey's own, which it stops. The browser has no part in them, so they
// run once, with the desktop's tests (playwright.config.ts).

/** Returns the hash of each file that dir holds, by its path. */
async function filesOf(dir: string): Promise<Record<string, string>> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const files: Record<string, string> = {};
  for (const entry of entries) {
    if (entry.isFile()) {
      const path = join(entry.parentPath, entry.name);
      files[relative(dir, path).replaceAll("\\", "/")] = createHash("sha256")
        .update(await readFile(path))
        .digest("hex");
    }
  }
  return files;
}

/** Returns the paths of the files under dir, by their paths in it, that hold text. */
async function holding(dir: string, text: string): Promise<string[]> {
  const found: string[] = [];
  for (const path of Object.keys(await filesOf(dir))) {
    if ((await readFile(join(dir, path))).includes(text)) {
      found.push(path);
    }
  }
  return found;
}

/** Returns what was shown once the last step was taken. */
function last(shown: Shown): string[] {
  return shown.at(-1) ?? [];
}

// Verifies: NFR-Q-03
test("J5 and J6: a developer reviews and applies a release in Godot, plays it, and rolls back without the network", async ({
  playwright,
}) => {
  // CI sets it, and fails without it.
  test.skip(
    godot === undefined && process.env.CI === undefined,
    "STORYCREEP_E2E_GODOT names no Godot editor",
  );
  // Longer than the journey's nine runs of Godot take together at the most,
  // 3 minutes each (godot.ts): past this timeout, Playwright ends the worker
  // without waiting for what ends the journey's instance and its game.
  test.setTimeout(30 * 60_000);
  // What the journey starts, which it ends whatever becomes of it, the last
  // first.
  const ends: (() => Promise<unknown>)[] = [];
  try {
    await journey(playwright, ends);
  } finally {
    for (const end of ends.reverse()) {
      await end().catch((error: unknown) => console.error(error));
    }
  }
});

/** Makes the journeys' game, instance, and releases, and takes their steps, and adds to ends what ends what it starts. */
async function journey(
  playwright: PlaywrightWorkerArgs["playwright"],
  ends: (() => Promise<unknown>)[],
): Promise<void> {
  const game = await makeGame();
  ends.push(() => game.remove());
  const instance = await startInstance({
    database: `storycreep_e2e_${port}_godot`,
    host: "127.0.0.1",
    env: {
      STORYCREEP_SETUP_OWNER_EMAIL: owner.email,
      STORYCREEP_SETUP_OWNER_NAME: owner.name,
      STORYCREEP_SETUP_OWNER_PASSWORD: owner.password,
      STORYCREEP_SETUP_WORKSPACE_NAME: owner.workspace,
    },
  });
  let stopped: Promise<void> | undefined;
  const stop = () => {
    stopped ??= instance.stop();
    return stopped;
  };
  ends.push(stop);
  const request = await playwright.request.newContext({
    baseURL: instance.url,
  });
  ends.push(() => request.dispose());
  const session = await apiSignIn(request, owner.email, owner.password);
  const workspace = await firstWorkspace(request);
  const harbour = await makeHarbour(request, session, workspace.id);
  const { projectId } = harbour;
  const board = newId("board");
  const [office, quay, gate, yard] = [0, 1, 2, 3].map(() => newId("node"));
  const tide = newId("variable");
  const look = newId("connection");
  const speaker = { speaker_component_id: harbour.elara };
  await apply(request, session, projectId, [
    { type: "board.create", payload: { id: board, name: "Harbourmaster" } },
    {
      type: "variable.create",
      payload: {
        id: tide,
        key: "tide",
        type: "int",
        scope: "global",
        default: 2,
      },
    },
    elementOf(office, board, "Office", "State your business.", {
      x: 0,
      y: 0,
    }),
    elementOf(
      quay,
      board,
      "Quay",
      "Mind the ropes.",
      { x: 400, y: 0 },
      { is_ending: true },
    ),
    choiceOf(look, office, quay, "Only looking."),
    { type: "board.set_entry_node", payload: { id: board, node_id: office } },
    {
      type: "project.update_settings",
      payload: { entry: { board_id: board, node_id: office } },
    },
  ]);
  await publish(request, session, projectId, "1.3.0", "The harbourmaster");
  const made = await request.post(`/api/v1/workspaces/${workspace.id}/tokens`, {
    headers: { "X-CSRF-Token": session.csrf },
    data: { name: "Godot", scopes: ["snapshot:read"] },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { secret } = (await made.json()) as { secret: string };

  const storycreep = join(game.project, "storycreep");
  const review = (version: string): Step[] => [
    ["open"],
    ["tab", "Releases"],
    ["press", "Refresh"],
    ["select", version],
    ["press", "Review changes"],
  ];

  // The game holds release 1.3.0, pulled over a connection that its
  // repository keeps, with the developer's token, which it does not.
  const connected = last(
    await game.develop([
      ["open"],
      ["tab", "Connection"],
      ["fill", "Instance URL", `${instance.url}/app/projects/${projectId}`],
      ["press", "Save to connection.json"],
      ["fill", "Paste an API token", secret],
      ["press", "Save for this project"],
      ["press", "Test connection"],
    ]),
  );
  expect(connected).toContain(
    "Connected to the project Harbour in the workspace Owner's studio, as Olive Owner, with the token Godot, which holds snapshot:read.",
  );
  expect(
    last(
      await game.develop([
        ...review("1.3.0"),
        ["press", "Apply…"],
        ["press", "Apply release 1.3.0"],
      ]),
    ),
  ).toContainEqual(expect.stringMatching(/^Release 1\.3\.0 was applied to /));
  const released = await filesOf(storycreep);

  // 1.4.0 adds a conversation, with two variables, changes a text and a
  // choice's label, and drops a variable.
  await apply(request, session, projectId, [
    ...["keeper_sent", "gates_opened"].map((key, i) => ({
      type: "variable.create",
      payload: {
        id: newId("variable"),
        key,
        type: i === 0 ? "bool" : "int",
        scope: "global",
      },
    })),
    { type: "variable.delete", payload: { id: tide } },
    elementOf(
      gate,
      board,
      "Gate",
      "Then the gate is open to you.",
      { x: 400, y: 240 },
      { ...speaker, on_enter: "keeper_sent = true\ngates_opened += 1" },
    ),
    elementOf(
      yard,
      board,
      "Yard",
      "The yard smells of tar.",
      { x: 800, y: 240 },
      { is_ending: true },
    ),
    choiceOf(newId("connection"), office, gate, "The keeper sent me."),
    choiceOf(newId("connection"), gate, yard, "Walk in."),
    {
      type: "node.update",
      payload: { id: office, text: paragraph("State your business, then.") },
    },
    {
      type: "connection.update",
      payload: { id: look, label: paragraph("Just looking around.") },
    },
  ]);
  await publish(
    request,
    session,
    projectId,
    "1.4.0",
    "Harbour intro + keeper gate",
  );

  // J5, 1. The dock knows the instance, the project, and the token, which
  // no file of the project holds. 2. A check for updates downloads
  // nothing into the project.
  const checked = await game.develop([
    ["open"],
    ["tab", "Connection"],
    ["tab", "Releases"],
    ["press", "Check for updates"],
  ]);
  expect(checked[1]).toContain(
    "A token for this project is saved in your editor settings, never in the project.",
  );
  expect(last(checked)).toContain(
    "Release 1.4.0 available — currently pinned to 1.3.0.",
  );
  expect(
    JSON.parse(await readFile(join(storycreep, "connection.json"), "utf8")),
  ).toMatchObject({ instanceUrl: instance.url, projectId });
  expect(await holding(game.project, secret)).toEqual([]);
  expect(await filesOf(storycreep)).toEqual(released);

  // 3. The review, of files three of which were changed by hand since,
  // downloads the release outside the project, and shows what applying it
  // changes.
  const edited = [
    "boards/harbourmaster.json",
    "project/settings.json",
    "project/variables.json",
  ];
  for (const path of edited) {
    await appendFile(join(storycreep, path), "\n");
  }
  const before = await filesOf(storycreep);
  const reviewed = await game.develop([
    ...review("1.4.0"),
    ["expand"],
    ["tab", "Releases"],
  ]);
  const changes = reviewed.at(-2) ?? [];
  const overwritten =
    "3 files in res://storycreep/ were modified locally and will be overwritten";
  expect(changes).toContainEqual(expect.stringContaining(overwritten));
  for (const row of [
    "Gate | Added | Node",
    "Yard | Added | Node",
    "Office | Modified | Node",
    "keeper_sent | Added | Variable",
    "gates_opened | Added | Variable",
    "tide | Removed | Variable",
    "Just looking around. | Modified | Connection",
    "The keeper sent me. | Added | Connection",
    "Walk in. | Added | Connection",
  ]) {
    expect(changes).toContain(row);
  }
  const cached = last(reviewed)
    .map((text) => /^Release 1\.4\.0 is in the cache, at (.+)\.$/m.exec(text))
    .find((m) => m !== null)?.[1];
  expect(cached).toBeDefined();
  expect(relative(game.project, cached ?? "")).toMatch(/^\.\./);
  expect(Object.keys(await filesOf(cached ?? ""))).not.toEqual([]);
  expect(await filesOf(storycreep)).toEqual(before);

  // 4. Applied, once confirmed, the files are the release's, and pin it,
  // and the cache keeps the one before.
  const applied = await game.develop([
    ...review("1.4.0"),
    ["press", "Apply…"],
    ["press", "Apply release 1.4.0"],
    ["tab", "Releases"],
    ["tab", "Status"],
  ]);
  expect(applied.at(-4)).toContainEqual(expect.stringContaining(overwritten));
  expect(applied.at(-3)).toContainEqual(
    expect.stringMatching(/^Release 1\.4\.0 was applied to /),
  );
  expect(applied.at(-2)).toContainEqual(
    expect.stringMatching(/^The game holds release 1\.4\.0 of Harbour, /),
  );
  expect(last(applied)).toContainEqual(
    expect.stringMatching(/^The cache holds 2 releases of 1 project, /),
  );

  // 5. The new conversation is live in the game, whose player saves in it.
  const played = await game.play([
    ["look"],
    ["press", "The keeper sent me."],
    ["press", "Save"],
  ]);
  expect(played[0]).toEqual(
    expect.arrayContaining([
      "State your business, then.",
      "Just looking around.",
      "The keeper sent me.",
    ]),
  );
  expect(played[1]).toEqual(
    expect.arrayContaining([
      "Elara",
      "Then the gate is open to you.",
      "Walk in.",
    ]),
  );
  expect(last(played)).toContain("Saved.");

  // J6, 1 and 2. The instance is gone, and the rollback that the developer
  // picks from the history is reviewed, as the reverse change, and
  // restored, from the cache.
  await stop();
  const rolledBack = await game.develop([
    ["open"],
    ["tab", "Releases"],
    ["pick", "Roll back to…", "1.3.0"],
    ["expand"],
    ["press", "Apply…"],
    ["press", "Roll back to release 1.3.0"],
    ["tab", "Releases"],
  ]);
  for (const row of [
    "Gate | Removed | Node",
    "Yard | Removed | Node",
    "Office | Modified | Node",
    "keeper_sent | Removed | Variable",
    "gates_opened | Removed | Variable",
    "tide | Added | Variable",
    "Only looking. | Modified | Connection",
    "The keeper sent me. | Removed | Connection",
    "Walk in. | Removed | Connection",
  ]) {
    expect(rolledBack[3]).toContain(row);
  }
  expect(last(rolledBack)).toContainEqual(
    expect.stringMatching(/^The game holds release 1\.3\.0 of Harbour, /),
  );
  expect(await filesOf(storycreep)).toEqual(released);

  // 3. The game saved against 1.4.0 loads: the runtime drops the two
  // variables that are gone, gives the one that is back its default, and
  // the player goes on.
  const loaded = await game.play([
    ["press", "Load"],
    ["press", "Only looking."],
  ]);
  expect(loaded[0]).toEqual(
    expect.arrayContaining([
      "State your business.",
      "Loaded. The story has changed since this save: of its values, 2 dropped, 1 new, at their starting values. Its place is gone, so the story goes on from the start of that part.",
    ]),
  );
  expect(loaded[1]).toContain("Mind the ropes.");
}
