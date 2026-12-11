// What the end-to-end journeys of PRD §3 share (plan item 118): Harbour, the
// project that they tell of, made through the API as far as a journey finds
// it; and the moves of a board's page that a journey makes as its user does,
// with a mouse on the desktop and fingers on the tablet: opening a board,
// adding an element and one connected to it, writing a text, labelling a
// choice, and playing.

import {
  type APIRequestContext,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import { newId } from "@storycreep/shared/ids";
import {
  canvasOf,
  dragOn,
  drawn,
  holdFinger,
  pointOf,
  settled,
} from "./boards.ts";
import { apply, type Command, createProject } from "./content.ts";
import { type ApiSession, en, message, press } from "./fixtures.ts";

/** A rich text of one paragraph of text. */
export function paragraph(text: string) {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

/** Reports whether the project's device is a touch screen. */
export function touch(): boolean {
  return test.info().project.use.hasTouch === true;
}

/** A panel of a board's page named name: a region beside the canvas on the desktop, and a sheet over it on a touch screen. */
export function panelOf(page: Page, name: string): Locator {
  return page.getByRole(touch() ? "dialog" : "region", { name, exact: true });
}

/** Opens the inspector, where it is not open, on the thing named name, and returns its panel. */
export async function inspect(page: Page, name: string): Promise<Locator> {
  const toggle = page.getByRole("button", {
    name: en["canvas.inspector"],
    exact: true,
    includeHidden: true,
  });
  if ((await toggle.getAttribute("aria-pressed")) !== "true") {
    await press(toggle);
  }
  const panel = panelOf(page, name);
  await expect(panel).toBeVisible();
  return panel;
}

/** Closes panel on a touch screen, where it covers the canvas. On the desktop, the inspector stays beside it. */
export async function uncover(panel: Locator): Promise<void> {
  if (touch()) {
    await press(panel.getByRole("button", { name: en["panel.close"] }));
    await expect(panel).toBeHidden();
  }
}

/** Opens the board named name from the project's list of its boards, and returns its canvas once it has drawn the board, without the minimap, which covers a good part of a tablet's canvas, and takes the presses there. */
export async function openBoard(page: Page, name: string): Promise<Locator> {
  await press(page.getByRole("link", { name, exact: true }));
  const canvas = canvasOf(page, name);
  await drawn(canvas);
  const minimap = page.getByRole("button", {
    name: en["canvas.minimap"],
    exact: true,
  });
  if ((await minimap.getAttribute("aria-pressed")) === "true") {
    await press(minimap);
  }
  await settled(canvas);
  return canvas;
}

/** Types text in field, which takes the focus as a tap or a click gives it, in place of what it holds. */
export async function typeInto(field: Locator, text: string): Promise<void> {
  await press(field);
  await expect(field).toBeFocused();
  await field.page().keyboard.press("ControlOrMeta+A");
  await field.page().keyboard.type(text);
}

/** A node of a board that the page shows, at its place on the board. */
export interface Placed {
  id: string;
  title: string;
  x: number;
  y: number;
}

/** A node as the API lists it. */
interface ListedNode {
  id: string;
  title?: string;
  position: { x: number; y: number };
}

/** Returns what the API lists at path of projectId, whole. */
export async function listed<T>(
  request: APIRequestContext,
  projectId: string,
  path: string,
): Promise<T[]> {
  const res = await request.get(`/api/v1/projects/${projectId}/${path}`);
  expect(res.status(), await res.text()).toBe(200);
  const body = (await res.json()) as { items: T[]; next_cursor?: string };
  expect(body.next_cursor ?? "", `${path} is listed whole`).toBe("");
  return body.items;
}

/** Returns the IDs of the project and of the board that page shows. */
export function boardOf(page: Page): { projectId: string; boardId: string } {
  const at = /\/projects\/([^/]+)\/boards\/([^/?]+)/.exec(page.url());
  if (at === null) {
    throw new Error(`${page.url()} is no board's page`);
  }
  return { projectId: at[1], boardId: at[2] };
}

/** Returns the nodes of the board of the page, as the server has them once it has count of them. */
async function nodesOfPage(page: Page, count: number): Promise<ListedNode[]> {
  const { projectId, boardId } = boardOf(page);
  let nodes: ListedNode[] = [];
  await expect
    .poll(async () => {
      nodes = await listed(page.request, projectId, `boards/${boardId}/nodes`);
      return nodes.length;
    })
    .toBe(count);
  return nodes;
}

/** The middle of an element of the size that it has at first, of its content, from its top-left corner. */
const middle = { x: 120, y: 64 };

/** Returns where the board's point p is on the page, with the canvas scrolled to the middle of the window, which is shorter than the page. */
async function placeOf(
  canvas: Locator,
  p: { x: number; y: number },
): Promise<{ x: number; y: number }> {
  await canvas.evaluate((element) =>
    element.scrollIntoView({ block: "center" }),
  );
  return pointOf(canvas, p);
}

/** Presses the node placed at place of canvas, and waits until it alone is selected, as the canvas's tree says. */
export async function pressNode(canvas: Locator, place: Placed): Promise<void> {
  const p = await placeOf(canvas, {
    x: place.x + middle.x,
    y: place.y + middle.y,
  });
  const page = canvas.page();
  if (touch()) {
    await page.touchscreen.tap(p.x, p.y);
  } else {
    await page.mouse.click(p.x, p.y);
  }
  await expect(
    page.getByRole("treeitem", {
      name: new RegExp(`^${place.title},`),
      selected: true,
      includeHidden: true,
    }),
  ).toHaveCount(1);
  await expect(canvas).toHaveAttribute("data-selected", "1");
}

/**
 * Titles the element that was just added to canvas, which is selected, sets
 * its speaker, if one is given, and writes its text, as a writer does: in
 * its inspector, and the editor of its text, which the inspector opens.
 */
export async function writeNew(
  canvas: Locator,
  title: string,
  text: string,
  speaker?: string,
): Promise<void> {
  const page = canvas.page();
  const untitled = await inspect(page, en["canvas.node.untitled"]);
  await untitled
    .getByLabel(en["inspector.node_title"], { exact: true })
    .fill(title);
  if (speaker !== undefined) {
    await untitled
      .getByLabel(en["inspector.speaker"], { exact: true })
      .selectOption({ label: speaker });
  }
  await press(untitled.getByRole("button", { name: en["inspector.save"] }));
  const panel = panelOf(page, title);
  await expect(panel).toBeVisible();
  await writeText(panel, title, text);
}

/** Writes text as the text of the element titled title, in place of what it has, in the editor that its inspector, panel, opens. */
export async function writeText(
  panel: Locator,
  title: string,
  text: string,
): Promise<void> {
  const page = panel.page();
  // On a touch screen, the sheet closes to show the editor of the text.
  await press(panel.getByRole("button", { name: en["inspector.edit_text"] }));
  const editor = page.getByRole("form", {
    name: message("canvas.text_editor", { node: title }),
  });
  await typeInto(
    editor.getByRole("textbox", {
      name: message("canvas.text_of", { node: title }),
    }),
    text,
  );
  await press(editor.getByRole("button", { name: en["canvas.text_save"] }));
  await expect(editor).toBeHidden();
}

/** Writes the element that was just added to canvas, as writeNew does, and returns where it is, with its ID: the one of the board's nodes that known does not have. */
async function writeElement(
  canvas: Locator,
  known: ReadonlySet<string>,
  title: string,
  text: string,
  speaker?: string,
): Promise<Placed> {
  const nodes = await nodesOfPage(canvas.page(), known.size + 1);
  const added = nodes.find((n) => !known.has(n.id));
  if (added === undefined) {
    throw new Error("the board has no new node");
  }
  await writeNew(canvas, title, text, speaker);
  return { id: added.id, title, ...added.position };
}

/** Adds an element in the middle of canvas, with its toolbar's Add, titled title, of text, which speaker says. */
export async function addElement(
  canvas: Locator,
  title: string,
  text: string,
  speaker?: string,
): Promise<Placed> {
  const page = canvas.page();
  const known = await knownNodes(canvas);
  await press(page.getByRole("button", { name: en["canvas.add"] }));
  await press(page.getByRole("menuitem", { name: en["canvas.add_element"] }));
  await expect(canvas).toHaveAttribute("data-nodes", String(known.size + 1));
  return writeElement(canvas, known, title, text, speaker);
}

/** Returns the IDs of the nodes of canvas's board, as the server has them once it has as many as the canvas. */
async function knownNodes(canvas: Locator): Promise<Set<string>> {
  const count = Number(await canvas.getAttribute("data-nodes"));
  return new Set((await nodesOfPage(canvas.page(), count)).map((n) => n.id));
}

/** Returns where the board's point p is on the page, once the canvas, fitted to its content, shows it with room around it, zoomed out as far as that takes. */
async function reach(
  canvas: Locator,
  p: { x: number; y: number },
): Promise<{ x: number; y: number }> {
  const page = canvas.page();
  const margin = 24;
  await press(
    page.getByRole("button", { name: en["canvas.fit"], exact: true }),
  );
  for (let tries = 0; tries < 10; tries++) {
    const at = await placeOf(canvas, p);
    const box = await canvas.boundingBox();
    const window = page.viewportSize();
    if (
      box !== null &&
      window !== null &&
      at.x > box.x + margin &&
      at.x < Math.min(box.x + box.width, window.width) - margin &&
      at.y > Math.max(box.y, 0) + margin &&
      at.y < Math.min(box.y + box.height, window.height) - margin
    ) {
      return at;
    }
    await press(page.getByRole("button", { name: en["canvas.zoom_out"] }));
  }
  throw new Error("the canvas does not show the point, zoomed out");
}

/** Drags the handle of the port of from, which a press selects first, to the board's point to. */
async function dragPort(
  canvas: Locator,
  from: Placed,
  to: { x: number; y: number },
): Promise<void> {
  const page = canvas.page();
  await pressNode(canvas, from);
  const handle = page.locator('[data-link="new"]');
  await expect(handle).toBeVisible();
  const end = await reach(canvas, to);
  const box = await handle.boundingBox();
  if (box === null) {
    throw new Error("the port's handle is not shown");
  }
  await dragOn(
    page,
    { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    end,
  );
}

/**
 * Drags from's handle to the empty board at to, and has the board create an
 * element there and connect it, titled title, of text, which speaker says.
 */
export async function addConnected(
  canvas: Locator,
  from: Placed,
  to: { x: number; y: number },
  title: string,
  text: string,
  speaker?: string,
): Promise<Placed> {
  const page = canvas.page();
  const known = await knownNodes(canvas);
  await dragPort(canvas, from, to);
  await press(
    page
      .getByRole("dialog", { name: en["canvas.connect_new"] })
      .getByRole("button", { name: en["canvas.add_element"] }),
  );
  await expect(canvas).toHaveAttribute("data-nodes", String(known.size + 1));
  return writeElement(canvas, known, title, text, speaker);
}

/** Connects from to to, by a drag of from's handle onto to. */
export async function connect(
  canvas: Locator,
  from: Placed,
  to: Placed,
): Promise<void> {
  const before = Number(await canvas.getAttribute("data-connections"));
  await dragPort(canvas, from, { x: to.x + middle.x, y: to.y + middle.y });
  await expect(canvas).toHaveAttribute("data-connections", String(before + 1));
}

/** Selects the node at place of canvas, and returns its inspector, open. */
export async function openNode(
  canvas: Locator,
  place: Placed,
): Promise<Locator> {
  await pressNode(canvas, place);
  return inspect(canvas.page(), place.title);
}

/** Opens the choice at place, from 1, of the element from, from its inspector, and returns the connection's own. */
export async function openChoice(
  canvas: Locator,
  from: Placed,
  place: number,
): Promise<Locator> {
  const page = canvas.page();
  await pressNode(canvas, from);
  const panel = await inspect(page, from.title);
  await press(
    panel.getByRole("button", {
      name: message("inspector.choice_edit", { place: String(place) }),
    }),
  );
  return inspect(page, en["inspector.connection"]);
}

/** Saves the connection that panel, its inspector, shows, and waits until the server has answered. */
export async function saveConnection(panel: Locator): Promise<void> {
  const page = panel.page();
  const saved = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/commands"),
  );
  await press(
    panel.getByRole("button", { name: en["inspector.save_connection"] }),
  );
  expect((await saved).status()).toBe(200);
}

/** Labels the choice at place, from 1, of the element from, label. */
export async function labelChoice(
  canvas: Locator,
  from: Placed,
  place: number,
  label: string,
): Promise<void> {
  const panel = await openChoice(canvas, from, place);
  await typeInto(
    panel.getByRole("textbox", { name: en["inspector.label"], exact: true }),
    label,
  );
  await saveConnection(panel);
  await uncover(panel);
}

/** Picks the item named name of the menu of what is at the point p of the page, which a long press opens on a touch screen, and a right click on the desktop. */
async function pick(
  page: Page,
  p: { x: number; y: number },
  name: string,
): Promise<void> {
  const item = page.getByRole("menuitem", { name });
  if (touch()) {
    await holdFinger(page, p, () => expect(item).toBeVisible());
  } else {
    await page.mouse.click(p.x, p.y, { button: "right" });
  }
  await press(item);
}

/** Adds an element at the board's point at, which is empty, through the board's menu, and writes it as writeNew does. */
export async function addHere(
  canvas: Locator,
  at: { x: number; y: number },
  title: string,
  text: string,
  speaker?: string,
): Promise<void> {
  const before = Number(await canvas.getAttribute("data-nodes"));
  await pick(
    canvas.page(),
    await reach(canvas, at),
    en["canvas.menu.add_element"],
  );
  await expect(canvas).toHaveAttribute("data-nodes", String(before + 1));
  await writeNew(canvas, title, text, speaker);
}

/** Plays from the node at place, through its menu, and returns play's panel. */
export async function playFrom(
  canvas: Locator,
  place: Placed,
): Promise<Locator> {
  const page = canvas.page();
  const p = await placeOf(canvas, {
    x: place.x + middle.x,
    y: place.y + middle.y,
  });
  await pick(page, p, en["canvas.menu.play_here"]);
  const play = panelOf(page, en["play.title"]);
  await expect(play).toBeVisible();
  return play;
}

/** The text of the node that play's flow is at. */
export function lineOf(play: Locator): Locator {
  return play.getByRole("region", { name: en["play.current"] });
}

/** The choices that play offers. */
export function choicesOf(play: Locator): Locator {
  return play
    .getByRole("region", { name: en["play.choices"] })
    .getByRole("button");
}

/** Goes to the page of the project named by its navigation's entry key, as project.nav.releases. */
export async function goTo(page: Page, key: string): Promise<void> {
  await press(page.getByRole("link", { name: en[key], exact: true }));
}

/** The project Harbour, as the API made it. */
export interface Harbour {
  projectId: string;
  /** Its character Elara, who speaks on its boards. */
  elara: string;
}

/** Makes the project Harbour in the workspace of workspaceId, with its character Elara, and no board. */
export async function makeHarbour(
  request: APIRequestContext,
  session: ApiSession,
  workspaceId: string,
): Promise<Harbour> {
  const projectId = await createProject(
    request,
    session,
    workspaceId,
    "Harbour",
  );
  const character = newId("component_type");
  const elara = newId("component");
  await apply(request, session, projectId, [
    {
      type: "component_type.create",
      payload: { id: character, name: "Character" },
    },
    {
      type: "component.create",
      payload: {
        id: elara,
        component_type_id: character,
        key: "elara",
        name: "Elara",
      },
    },
  ]);
  return { projectId, elara };
}

/** The first conversation of Harbour, as J2 leaves it. */
export interface Meeting {
  board: string;
  greeting: string;
  lighthouse: string;
  silence: string;
  farewell: string;
  metElara: string;
  ask: string;
  stay: string;
}

/** Returns the command that creates an element of board, titled title, of text, at x, y, with more of its fields. */
export function elementOf(
  id: string,
  board: string,
  title: string,
  text: string,
  at: { x: number; y: number },
  more: Record<string, unknown> = {},
): Command {
  return {
    type: "node.create",
    payload: {
      id,
      board_id: board,
      type: "element",
      kind: "dialogue",
      title,
      position: at,
      text: paragraph(text),
      ...more,
    },
  };
}

/** Returns the command that connects from to to, by a choice of label, if one is given, with more of its fields. */
export function choiceOf(
  id: string,
  from: string,
  to: string,
  label?: string,
  more: Record<string, unknown> = {},
): Command {
  return {
    type: "connection.create",
    payload: {
      id,
      from_node_id: from,
      to_node_id: to,
      ...(label === undefined ? {} : { label: paragraph(label) }),
      ...more,
    },
  };
}

/** Makes the board Elara — First Meeting of harbour as J2 leaves it: Elara's greeting, its two choices, and the farewell that writes met_elara. */
export async function makeMeeting(
  request: APIRequestContext,
  session: ApiSession,
  harbour: Harbour,
): Promise<Meeting> {
  const meeting: Meeting = {
    board: newId("board"),
    greeting: newId("node"),
    lighthouse: newId("node"),
    silence: newId("node"),
    farewell: newId("node"),
    metElara: newId("variable"),
    ask: newId("connection"),
    stay: newId("connection"),
  };
  const { board } = meeting;
  const speaker = { speaker_component_id: harbour.elara };
  await apply(request, session, harbour.projectId, [
    {
      type: "board.create",
      payload: { id: board, name: "Elara — First Meeting" },
    },
    {
      type: "variable.create",
      payload: {
        id: meeting.metElara,
        key: "met_elara",
        type: "bool",
        scope: "global",
        description: "Whether the player has met Elara.",
      },
    },
    elementOf(
      meeting.greeting,
      board,
      "Greeting",
      "You are new to the harbour.",
      { x: 0, y: 0 },
      speaker,
    ),
    elementOf(
      meeting.lighthouse,
      board,
      "Lighthouse",
      "Nobody has lit it since spring.",
      { x: 360, y: -120 },
      speaker,
    ),
    elementOf(
      meeting.silence,
      board,
      "Silence",
      "The quiet kind, then.",
      { x: 360, y: 120 },
      speaker,
    ),
    elementOf(
      meeting.farewell,
      board,
      "Farewell",
      "Come back before the storm.",
      { x: 720, y: 0 },
      { ...speaker, is_ending: true, on_exit: "met_elara = true" },
    ),
    choiceOf(
      meeting.ask,
      meeting.greeting,
      meeting.lighthouse,
      "Ask about the lighthouse",
    ),
    choiceOf(meeting.stay, meeting.greeting, meeting.silence, "Say nothing"),
    choiceOf(newId("connection"), meeting.lighthouse, meeting.farewell),
    choiceOf(newId("connection"), meeting.silence, meeting.farewell),
    {
      type: "board.set_entry_node",
      payload: { id: board, node_id: meeting.greeting },
    },
  ]);
  return meeting;
}

/**
 * Publishes the draft of projectId through the API as version, with note,
 * acknowledging its warnings, waits until its build is ready, and returns
 * the release's ID.
 */
export async function publish(
  request: APIRequestContext,
  session: ApiSession,
  projectId: string,
  version: string,
  note: string,
): Promise<string> {
  const base = `/api/v1/projects/${projectId}`;
  const checked = await request.get(`${base}/validation`);
  expect(checked.status(), await checked.text()).toBe(200);
  const report = (await checked.json()) as {
    seq: number;
    findings: {
      severity: string;
      code: string;
      entity_id: string;
      field?: string;
      target?: unknown;
    }[];
  };
  const res = await request.post(`${base}/snapshots`, {
    headers: { "X-CSRF-Token": session.csrf },
    data: {
      version,
      note,
      acknowledged_seq: report.seq,
      acknowledged_warnings: report.findings
        .filter((f) => f.severity === "warning")
        .map(({ code, entity_id, field, target }) => ({
          code,
          entity_id,
          ...(field === undefined ? {} : { field }),
          ...(target === undefined ? {} : { target }),
        })),
    },
  });
  expect(res.status(), await res.text()).toBe(202);
  const { id } = (await res.json()) as { id: string };
  await expect
    .poll(
      async () => {
        const read = await request.get(`${base}/snapshots/${id}`);
        return ((await read.json()) as { status: string }).status;
      },
      { timeout: 60_000 },
    )
    .toBe("ready");
  return id;
}
