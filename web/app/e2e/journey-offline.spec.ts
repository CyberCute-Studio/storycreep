import { canvasOf, drawn, settled, test } from "./boards.ts";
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
  press,
  registerAccount,
  signIn,
} from "./fixtures.ts";
import {
  addHere,
  choicesOf,
  lineOf,
  listed,
  makeHarbour,
  makeMeeting,
  openBoard,
  openNode,
  paragraph,
  playFrom,
  uncover,
  writeText,
} from "./journeys.ts";

// Journey J7 of PRD §3, offline editing on a tablet (plan item 118,
// NFR-Q-03): on the offline profile, the reference tablet with the app's
// service worker, and on the desktop (playwright.config.ts). What the
// device's copy, its queue, and its review queue do in detail is
// offline.spec.ts's, queue.spec.ts's, and review.spec.ts's.

test.use({ serviceWorkers: "allow" });

/** The text of an element, as the API has it: the words of its one paragraph. */
function wordsOf(node: { text?: unknown } | undefined): string | undefined {
  const doc = node?.text as
    | { content?: { content?: { text?: string }[] }[] }
    | undefined;
  return doc?.content?.[0]?.content?.map((n) => n.text ?? "").join("");
}

// Verifies: NFR-Q-03
test("J7: a writer edits and plays a project offline, and on reconnecting keeps her text of the one node that the designer changed too", async ({
  page,
  context,
  playwright,
  extraHTTPHeaders,
}) => {
  test.setTimeout(120_000);
  // Hana's project, in whose workspace Tomáš, the designer, is an editor.
  const hana = await registerAccount(page.request, "Hana");
  await signIn(page, hana.email);
  await atStart(page, hana.name);
  const session = await sessionOf(page.request);
  const workspace = await firstWorkspace(page.request);
  const harbour = await makeHarbour(page.request, session, workspace.id);
  const { projectId } = harbour;
  const meeting = await makeMeeting(page.request, session, harbour);
  await using designer = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders,
  });
  const tomas = await registerAccount(designer, "Tomáš");
  const tomasSession = await apiSignIn(designer, tomas.email);
  await acceptInvite(
    designer,
    tomasSession,
    await inviteByLink(page.request, session, workspace.id, "editor"),
  );

  // 1. Before the flight, the project is made available offline.
  await page.goto(`/app/projects/${projectId}`);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const pin = page.getByRole("checkbox", { name: en["offline.switch"] });
  await press(pin);
  await expect(pin).toBeChecked();
  await expect(page.getByText(/^On this device, as of/)).toBeVisible({
    timeout: 30_000,
  });

  // 2. Offline, in a page loaded anew, she edits two texts, adds a node and
  // a choice that leads to it, and plays what she wrote.
  await context.setOffline(true);
  const loaded = await page.goto(`/app/projects/${projectId}`);
  expect(loaded?.fromServiceWorker()).toBe(true);
  const canvas = await openBoard(page, "Elara — First Meeting");
  const greeting = { id: meeting.greeting, title: "Greeting", x: 0, y: 0 };
  const silence = { id: meeting.silence, title: "Silence", x: 360, y: 120 };
  await writeText(
    await openNode(canvas, greeting),
    "Greeting",
    "You came in on the night boat.",
  );
  await writeText(
    await openNode(canvas, silence),
    "Silence",
    "Keep your counsel, then.",
  );
  await addHere(
    canvas,
    { x: 0, y: 320 },
    "Storm",
    "The storm will not wait for you.",
    "Elara",
  );
  await settled(canvas);
  const panel = await openNode(canvas, silence);
  await panel
    .getByLabel(en["inspector.connect_to"], { exact: true })
    .selectOption({
      label: message("inspector.node_option", {
        node: "Storm",
        type: en["canvas.node.dialogue"],
      }),
    });
  await press(
    panel.getByRole("button", { name: en["inspector.connect"], exact: true }),
  );
  await expect(canvas).toHaveAttribute("data-connections", "5");
  await uncover(panel);
  const play = await playFrom(canvas, greeting);
  await expect(
    lineOf(play).getByText("You came in on the night boat."),
  ).toBeVisible();
  await press(choicesOf(play).filter({ hasText: "Say nothing" }));
  await expect(
    lineOf(play).getByText("Keep your counsel, then."),
  ).toBeVisible();
  await press(choicesOf(play).nth(1));
  await expect(
    lineOf(play).getByText("The storm will not wait for you."),
  ).toBeVisible();
  await press(play.getByRole("button", { name: en["play.stop"] }));
  await expect(play).toBeHidden();

  // Meanwhile, the designer changes the text of the same node, and another.
  await apply(designer, tomasSession, projectId, [
    {
      type: "node.update",
      payload: {
        id: meeting.greeting,
        text: paragraph("Nobody told me that you would come."),
      },
    },
    {
      type: "node.update",
      payload: {
        id: meeting.lighthouse,
        text: paragraph("The lamp is out, and the keeper gone."),
      },
    },
  ]);

  // 3. On reconnecting, her text of a node that nobody else changed, the node
  // that she added to the same board, of the same speaker, and the choice that
  // leads to it are applied silently, and the text that the designer changed
  // too waits for her decision, the server's as it is meanwhile (FR-OFF-04).
  const onServer = async () => {
    const nodes = await listed<{ id: string; title?: string; text?: unknown }>(
      designer,
      projectId,
      `boards/${meeting.board}/nodes`,
    );
    const connections = await listed(
      designer,
      projectId,
      `boards/${meeting.board}/connections`,
    );
    return {
      connections: connections.length,
      greeting: wordsOf(nodes.find((n) => n.id === meeting.greeting)),
      lighthouse: wordsOf(nodes.find((n) => n.id === meeting.lighthouse)),
      silence: wordsOf(nodes.find((n) => n.id === meeting.silence)),
      storm: wordsOf(nodes.find((n) => n.title === "Storm")),
    };
  };
  await context.setOffline(false);
  const waits = page.getByRole("button", {
    name: "1 change needs review",
    exact: true,
  });
  await expect(waits).toBeVisible({ timeout: 30_000 });
  await expect.poll(onServer, { timeout: 15_000 }).toEqual({
    connections: 5,
    greeting: "Nobody told me that you would come.",
    lighthouse: "The lamp is out, and the keeper gone.",
    silence: "Keep your counsel, then.",
    storm: "The storm will not wait for you.",
  });

  // Both versions, side by side, of which she keeps hers.
  await press(waits);
  const sync = page.getByRole("dialog", { name: en["sync.panel.title"] });
  const review = sync.getByRole("region", {
    name: en["sync.panel.review_title"],
  });
  await press(review.getByRole("button", { name: en["review.side_by_side"] }));
  await expect(review).toContainText("You came in on the night boat.");
  await expect(review).toContainText("Nobody told me that you would come.");
  await press(review.getByRole("button", { name: en["review.choice.mine"] }));
  await expect(sync.getByText(en["sync.panel.synced"])).toBeVisible({
    timeout: 30_000,
  });
  expect(await onServer()).toEqual({
    connections: 5,
    greeting: "You came in on the night boat.",
    lighthouse: "The lamp is out, and the keeper gone.",
    silence: "Keep your counsel, then.",
    storm: "The storm will not wait for you.",
  });
  await press(sync.getByRole("button", { name: en["sync.panel.close"] }));
  await drawn(canvasOf(page, "Elara — First Meeting"));
  // The greeting is the board's entry node (makeMeeting), which its type says
  // first.
  await expect(
    page.getByRole("treeitem", {
      name: message("canvas.tree.node_body", {
        title: "Greeting",
        kind: message("canvas.node.kind_board_entry", {
          kind: message("canvas.node.dialogue_by", { speaker: "Elara" }),
        }),
        body: "You came in on the night boat.",
      }),
      includeHidden: true,
    }),
  ).toHaveCount(1);
});
