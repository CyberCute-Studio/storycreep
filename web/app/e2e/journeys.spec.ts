import { readFile } from "node:fs/promises";
import { load, Runtime } from "@storycreep/shared/flow";
import { newId } from "@storycreep/shared/ids";
import { readZip } from "../src/releases/zip.ts";
import { drawn, sentBatches, test } from "./boards.ts";
import {
  acceptInvite,
  apply,
  firstWorkspace,
  inviteByLink,
  sessionOf,
} from "./content.ts";
import { baseURL } from "./environment.ts";
import {
  apiSignIn,
  atStart,
  en,
  expect,
  message,
  password,
  press,
  registerAccount,
  signIn,
  uniqueEmail,
} from "./fixtures.ts";
import {
  addConnected,
  addElement,
  boardOf,
  choiceOf,
  choicesOf,
  connect,
  elementOf,
  goTo,
  inspect,
  labelChoice,
  lineOf,
  listed,
  makeHarbour,
  makeMeeting,
  openBoard,
  openChoice,
  openNode,
  paragraph,
  playFrom,
  publish,
  saveConnection,
  typeInto,
  uncover,
} from "./journeys.ts";

// The journeys of PRD §3 that the web app alone makes, J1, in its
// self-hosted variant, J2, J3, and J4, each from its first step to its last,
// as its user makes it, on the desktop and on the tablet, with fingers (plan
// item 118, NFR-Q-03). Each starts from what the journeys before it leave,
// made through the API, so that each runs, and fails, alone. J5 and J6, in
// Godot, are in journey-godot.spec.ts, and J7, offline, in
// journey-offline.spec.ts. What a step does in detail is the other specs':
// a journey checks that its steps lead to one another.

test.describe("the journeys of the web app", () => {
  // Each is a user's way through several pages, longer than a test of one.
  test.describe.configure({ timeout: 120_000 });

  // On an instance without the public site, as a self-hosted one is unless
  // its admin enables it: a visitor has no steps 1 and 2 (FR-PUB-04).
  // Verifies: NFR-Q-03
  test("J1: a new user of a self-hosted instance signs up, opens the sample in their own workspace, and comes back to it", async ({
    page,
  }) => {
    // / is the sign-in screen, which leads to signing up.
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      en["login.title"],
    );
    await press(page.getByRole("link", { name: en["login.sign_up"] }));
    const field = (key: string) => page.getByLabel(en[key], { exact: true });
    await field("auth.display_name").fill("Vera Visitor");
    await field("auth.email").fill(uniqueEmail());
    await field("auth.new_password").fill(password);
    await field("auth.confirm_password").fill(password);
    await press(page.getByRole("button", { name: en["signup.submit"] }));

    // The first sign-in lands in a workspace named after them, which offers
    // a blank project and the sample.
    await atStart(page, "Vera Visitor");
    expect((await firstWorkspace(page.request)).name).toContain("Vera Visitor");
    await expect(
      page.getByRole("button", { name: en["projects.create"] }),
    ).toBeVisible();
    // The server makes a whole project before it answers.
    await press(page.getByRole("button", { name: en["sample_project.open"] }));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "The Lighthouse Keeper",
      { timeout: 30_000 },
    );
    const canvas = await openBoard(page, "Harbour Intro");
    expect(Number(await canvas.getAttribute("data-nodes"))).toBeGreaterThan(0);

    // The next visit goes straight to where they were, in one redirect of
    // the server's, without the sign-in screen.
    const board = new URL(page.url()).pathname;
    const landed = await page.goto("/");
    expect(new URL(page.url()).pathname).toBe(board);
    expect(landed?.request().redirectedFrom()?.redirectedFrom()).toBeNull();
    await drawn(canvas);
  });

  // Verifies: NFR-Q-03
  test("J2: a writer designs a conversation gated by an event, plays it, and asks about it", async ({
    page,
    playwright,
    extraHTTPHeaders,
  }) => {
    // Harbour, in Hana's workspace, of which Tomáš is a member.
    const hana = await registerAccount(page.request, "Hana");
    await signIn(page, hana.email);
    await atStart(page, hana.name);
    const session = await sessionOf(page.request);
    const workspace = await firstWorkspace(page.request);
    const { projectId } = await makeHarbour(
      page.request,
      session,
      workspace.id,
    );
    await using other = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders,
    });
    const tomas = await registerAccount(other, "Tomáš");
    await acceptInvite(
      other,
      await apiSignIn(other, tomas.email),
      await inviteByLink(page.request, session, workspace.id, "editor"),
    );

    // 1. The board, and four elements that Elara speaks.
    await page.reload();
    await press(page.getByRole("link", { name: "Harbour", exact: true }));
    await press(page.getByRole("button", { name: en["boards.new_board"] }));
    const dialog = page.getByRole("dialog");
    await dialog
      .getByLabel(en["boards.board_name"], { exact: true })
      .fill("Elara — First Meeting");
    await press(
      dialog.getByRole("button", { name: en["boards.create_board"] }),
    );
    await expect(dialog).toBeHidden();
    const canvas = await openBoard(page, "Elara — First Meeting");
    const greeting = await addElement(
      canvas,
      "Greeting",
      "You are new to the harbour.",
      "Elara",
    );
    // 2. Connected as they are made, by a drag of the port of the one before
    // to the empty board, and two of them joined at the last.
    const lighthouse = await addConnected(
      canvas,
      greeting,
      { x: greeting.x + 320, y: greeting.y - 60 },
      "Lighthouse",
      "Nobody has lit it since spring.",
      "Elara",
    );
    const silence = await addConnected(
      canvas,
      greeting,
      { x: greeting.x + 320, y: greeting.y + 180 },
      "Silence",
      "The quiet kind, then.",
      "Elara",
    );
    const farewell = await addConnected(
      canvas,
      lighthouse,
      { x: greeting.x + 640, y: greeting.y + 60 },
      "Farewell",
      "Come back before the storm.",
      "Elara",
    );
    await connect(canvas, silence, farewell);
    await labelChoice(canvas, greeting, 1, "Ask about the lighthouse");
    await labelChoice(canvas, greeting, 2, "Say nothing");

    // 3. The last element's on-exit script assigns a variable that does not
    // exist, which the editor offers to create.
    const sent = sentBatches(page);
    const last = await openNode(canvas, farewell);
    const exit = last.getByRole("textbox", { name: en["inspector.on_exit"] });
    await typeInto(exit, "met_elara = true");
    await press(
      last.getByRole("button", {
        name: message("expr.create.create_global", {
          key: "met_elara",
          type: en["expr.type.bool"],
        }),
      }),
    );
    await expect
      .poll(() => sent.flat().map((c) => c.type))
      .toContain("variable.create");
    await press(
      last.getByRole("button", { name: en["inspector.save_scripts"] }),
    );
    await expect
      .poll(async () => {
        const nodes = await listed<{
          id: string;
          on_exit?: { source: string; is_valid: boolean };
        }>(page.request, projectId, `boards/${boardOf(page).boardId}/nodes`);
        return nodes.find((n) => n.id === farewell.id)?.on_exit;
      })
      .toMatchObject({ source: "met_elara = true", is_valid: true });
    await uncover(last);

    // 4. Played from the first node to the last, where the variable flips.
    const play = await playFrom(canvas, greeting);
    const met = play.getByRole("checkbox", { name: "met_elara" });
    await expect(
      lineOf(play).getByText("You are new to the harbour."),
    ).toBeVisible();
    await expect(met).not.toBeChecked();
    await expect(choicesOf(play)).toHaveText([
      "Ask about the lighthouse",
      "Say nothing",
    ]);
    await press(
      choicesOf(play).filter({ hasText: "Ask about the lighthouse" }),
    );
    await expect(
      lineOf(play).getByText("Nobody has lit it since spring."),
    ).toBeVisible();
    await expect(met).not.toBeChecked();
    await press(choicesOf(play).filter({ hasText: en["play.continue"] }));
    await expect(
      lineOf(play).getByText("Come back before the storm."),
    ).toBeVisible();
    await expect(met).toBeChecked();
    await press(play.getByRole("button", { name: en["play.stop"] }));
    await expect(play).toBeHidden();

    // 5. A comment on the second node, which Tomáš is told of.
    const asked = await openNode(canvas, lighthouse);
    const comments = asked.getByRole("region", { name: en["comments.title"] });
    await typeInto(
      comments.getByRole("textbox", { name: en["comments.new"] }),
      "@Tom",
    );
    const members = page.getByRole("listbox", {
      name: en["richtext.suggest.members"],
    });
    await press(members.getByRole("option", { name: "@Tomáš" }));
    await page.keyboard.type("does the lighthouse exist yet?");
    await press(comments.getByRole("button", { name: en["comments.post"] }));
    await expect(
      comments
        .getByRole("listitem")
        .filter({ hasText: "does the lighthouse exist yet?" }),
    ).toBeVisible();
    await expect
      .poll(async () => {
        const res = await other.get("/api/v1/notifications");
        expect(res.status(), await res.text()).toBe(200);
        return ((await res.json()) as { items: unknown[] }).items.length;
      })
      .toBe(1);
  });

  // Verifies: NFR-Q-03
  test("J3: a writer adds an option that another conversation unlocks, and sees the dependency, the hidden option, and a misspelling", async ({
    page,
  }) => {
    const hana = await registerAccount(page.request, "Hana");
    await signIn(page, hana.email);
    await atStart(page, hana.name);
    const session = await sessionOf(page.request);
    const workspace = await firstWorkspace(page.request);
    const harbour = await makeHarbour(page.request, session, workspace.id);
    const { projectId } = harbour;
    await makeMeeting(page.request, session, harbour);
    // Harbourmaster, whose office the player leaves by one choice, and
    // whose gate nothing leads to yet.
    const board = newId("board");
    const [office, quay, gate] = [newId("node"), newId("node"), newId("node")];
    await apply(page.request, session, projectId, [
      { type: "board.create", payload: { id: board, name: "Harbourmaster" } },
      elementOf(office, board, "Office", "State your business.", {
        x: 0,
        y: 0,
      }),
      elementOf(
        quay,
        board,
        "Quay",
        "Mind the ropes.",
        { x: 400, y: -120 },
        { is_ending: true },
      ),
      elementOf(
        gate,
        board,
        "Gate",
        "Then the gate is open to you.",
        { x: 400, y: 160 },
        { is_ending: true },
      ),
      choiceOf(newId("connection"), office, quay, "Only looking."),
      {
        type: "board.set_entry_node",
        payload: { id: board, node_id: office },
      },
    ]);
    await page.goto(`/app/projects/${projectId}`);
    const canvas = await openBoard(page, "Harbourmaster");
    const badge = page.getByRole("link", { name: /^Depends on/ });
    await expect(badge).toContainText("Depends on no other board");

    // 1. The connection, and its label.
    const start = { id: office, title: "Office", x: 0, y: 0 };
    await connect(canvas, start, { id: gate, title: "Gate", x: 400, y: 160 });
    const panel = await openChoice(canvas, start, 2);
    await typeInto(
      panel.getByRole("textbox", { name: en["inspector.label"], exact: true }),
      "The keeper sent me.",
    );

    // 2. Its condition, whose variable the completion lists, described, with
    // the conversation that writes it.
    const condition = panel.getByRole("textbox", {
      name: en["inspector.condition"],
    });
    await typeInto(condition, "met");
    const offer = panel
      .getByRole("listbox", { name: en["expr.complete.label"] })
      .getByRole("option", { name: /^met_elara/ });
    await expect(offer).toContainText("Whether the player has met Elara.");
    await expect(offer).toContainText("Elara — First Meeting");
    await press(offer);
    await page.keyboard.type(" == true");
    await expect(condition).toHaveValue("met_elara == true");
    await saveConnection(panel);
    await uncover(panel);

    // 3. The header says that the board depends on another, and the
    // dependency view draws which.
    await expect(badge).toContainText("Depends on 1 other board");
    await press(badge);
    const drawing = page.locator("[data-graph-pairs]");
    await expect(drawing).toHaveAttribute("data-graph-boards", "2");
    await expect(drawing).toHaveAttribute("data-graph-pairs", "1");
    const pairs = page.getByRole("table");
    await press(
      pairs.getByRole("button", {
        name: message("dependencies.inspect_pair", {
          to: "Harbourmaster",
          from: "Elara — First Meeting",
        }),
      }),
    );
    await expect(
      page.getByRole("complementary", { name: en["dependencies.inspector"] }),
    ).toContainText("met_elara");

    // 4. Played from a clean state, the option is hidden, and the author's
    // view says why; set in the inspector, the variable offers it.
    await goTo(page, "project.nav.boards");
    await openBoard(page, "Harbourmaster");
    const play = await playFrom(canvas, start);
    await expect(choicesOf(play)).toHaveText(["Only looking."]);
    await press(play.getByRole("checkbox", { name: en["play.hidden.toggle"] }));
    const hidden = play.getByRole("region", { name: "1 hidden choice" });
    await expect(hidden).toContainText("The keeper sent me.");
    await expect(hidden).toContainText("met_elara == true");
    await expect(hidden).toContainText("met_elara is false");
    await press(play.getByRole("checkbox", { name: "met_elara" }));
    await expect(choicesOf(play)).toHaveText([
      "Only looking.",
      "The keeper sent me.",
    ]);
    await press(choicesOf(play).filter({ hasText: "The keeper sent me." }));
    await expect(
      lineOf(play).getByText("Then the gate is open to you."),
    ).toBeVisible();
    await press(play.getByRole("button", { name: en["play.stop"] }));

    // 5. The validation has neither errors nor warnings.
    await goTo(page, "project.nav.validation");
    const counts = page.locator("main dl").first();
    await expect(counts).toContainText(/Errors\s*0/);
    await expect(counts).toContainText(/Warnings\s*0/);

    // Misspelled, the variable would be an error at the connection, which
    // blocks publishing.
    await goTo(page, "project.nav.boards");
    await openBoard(page, "Harbourmaster");
    const misspelt = await openChoice(canvas, start, 2);
    await typeInto(
      misspelt.getByRole("textbox", { name: en["inspector.condition"] }),
      "met_elera == true",
    );
    await saveConnection(misspelt);
    await uncover(misspelt);
    await goTo(page, "project.nav.releases");
    await press(
      page.getByRole("button", { name: en["releases.publish.open"] }),
    );
    const publishing = page.getByRole("dialog", {
      name: en["releases.publish.title"],
    });
    await expect(publishing.getByText(/^1 error, /)).toBeVisible();
    await expect(
      publishing.getByRole("button", { name: en["releases.publish.submit"] }),
    ).toBeDisabled();
    await press(
      publishing.getByRole("link", {
        name: en["releases.publish.open_validation"],
      }),
    );
    await press(
      page.getByRole("link", {
        name: "The condition of a choice from Office, on Harbourmaster",
      }),
    );
    await drawn(canvas);
    const faulty = await inspect(page, en["inspector.connection"]);
    await expect(
      faulty.getByRole("textbox", { name: en["inspector.condition"] }),
    ).toHaveValue("met_elera == true");
  });

  // Verifies: NFR-Q-03
  test("J4: a designer publishes a release over two warnings, downloads it, and compares it with the one before", async ({
    page,
  }) => {
    const tomas = await registerAccount(page.request, "Tomáš");
    await signIn(page, tomas.email);
    await atStart(page, tomas.name);
    const session = await sessionOf(page.request);
    const workspace = await firstWorkspace(page.request);
    const harbour = await makeHarbour(page.request, session, workspace.id);
    const { projectId } = harbour;
    const meeting = await makeMeeting(page.request, session, harbour);
    // Harbourmaster reads what the meeting writes, so that 1.3.0 has no
    // warning.
    const board = newId("board");
    const [office, quay, gate] = [newId("node"), newId("node"), newId("node")];
    await apply(page.request, session, projectId, [
      { type: "board.create", payload: { id: board, name: "Harbourmaster" } },
      elementOf(office, board, "Office", "State your business.", {
        x: 0,
        y: 0,
      }),
      elementOf(
        quay,
        board,
        "Quay",
        "Mind the ropes.",
        { x: 400, y: -120 },
        { is_ending: true },
      ),
      elementOf(
        gate,
        board,
        "Gate",
        "Then the gate is open to you.",
        { x: 400, y: 160 },
        { is_ending: true },
      ),
      choiceOf(newId("connection"), office, quay, "Only looking."),
      choiceOf(newId("connection"), office, gate, "The keeper sent me.", {
        condition: "met_elara == true",
      }),
      {
        type: "board.set_entry_node",
        payload: { id: board, node_id: office },
      },
    ]);
    await publish(
      page.request,
      session,
      projectId,
      "1.3.0",
      "The first meeting",
    );
    // What 1.4.0 adds: a conversation of 12 nodes, the last of which no
    // choice leads on from, and which is no ending, a warning, and a
    // variable that it writes and nothing reads, another; and three nodes
    // changed.
    const stair = newId("board");
    const steps = Array.from({ length: 12 }, () => newId("node"));
    await apply(page.request, session, projectId, [
      { type: "board.create", payload: { id: stair, name: "The stair" } },
      {
        type: "variable.create",
        payload: {
          id: newId("variable"),
          key: "lamp_lit",
          type: "bool",
          scope: "global",
        },
      },
      ...steps.map((id, i) =>
        elementOf(
          id,
          stair,
          `Step ${i + 1}`,
          `The keeper climbs, ${i + 1}.`,
          { x: i * 300, y: 0 },
          i === 0 ? { on_exit: "lamp_lit = true" } : {},
        ),
      ),
      ...steps
        .slice(1)
        .map((id, i) => choiceOf(newId("connection"), steps[i], id)),
      {
        type: "board.set_entry_node",
        payload: { id: stair, node_id: steps[0] },
      },
      ...[meeting.greeting, meeting.lighthouse, meeting.silence].map((id) => ({
        type: "node.update",
        payload: { id, text: paragraph("Said anew.") },
      })),
    ]);

    // 1. The report, of no error and two warnings.
    await page.goto(`/app/projects/${projectId}`);
    await goTo(page, "project.nav.releases");
    await press(
      page.getByRole("button", { name: en["releases.publish.open"] }),
    );
    const dialog = page.getByRole("dialog", {
      name: en["releases.publish.title"],
    });
    await expect(dialog.getByText("0 errors, 2 warnings")).toBeVisible();
    await expect(dialog).toContainText("lamp_lit");

    // 2. The proposed patch version, changed to a minor one, and the note.
    const version = dialog.getByRole("textbox", {
      name: en["releases.publish.version"],
    });
    await expect(version).toHaveValue("1.3.1");
    await version.fill("1.4.0");
    await dialog
      .getByRole("textbox", { name: en["releases.publish.note"] })
      .fill("Harbour intro + keeper gate");
    await press(dialog.getByRole("checkbox"));
    await press(
      dialog.getByRole("button", { name: en["releases.publish.submit"] }),
    );
    await expect(dialog).toBeHidden();

    // 3. It builds, and is listed, and downloads as the zip that a game
    // reads.
    const row = page.getByRole("listitem").filter({
      has: page.getByRole("heading", { level: 2, name: /^1\.4\.0/ }),
    });
    await expect(
      row.getByText(en["releases.status.ready"], { exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(row.getByText("Harbour intro + keeper gate")).toBeVisible();
    await expect(row.getByText(/^Published by Tomáš on /)).toBeVisible();
    await expect(row.getByText(/^3 boards · 19 nodes · /)).toBeVisible();
    const download = page.waitForEvent("download");
    await press(
      page.getByRole("button", {
        name: message("releases.download_of", { version: "1.4.0" }),
      }),
    );
    const zip = await download;
    expect(zip.suggestedFilename()).toBe("harbour-1.4.0.zip");
    const game = new Runtime(
      await load(
        await readZip(new Uint8Array(await readFile(await zip.path()))),
      ),
      true,
    );
    game.start(meeting.board, meeting.greeting);
    expect(game.text()).toBe("Said anew.");

    // 4. Compared with the release before.
    await press(
      page.getByRole("link", {
        name: message("releases.compare_of", {
          version: "1.4.0",
          previous: "1.3.0",
        }),
      }),
    );
    // The counts of each kind: added, modified, moved, removed, and moved on
    // the canvas alone.
    const counts = (kind: string) =>
      page
        .getByRole("row")
        .filter({ has: page.getByRole("rowheader", { name: kind }) })
        .getByRole("cell");
    await expect(counts("Nodes")).toHaveText(["12", "3", "0", "0", "0"]);
    await expect(counts("Variables")).toHaveText(["1", "0", "0", "0", "0"]);
  });
});
