import type { BrowserContext, Locator, Page } from "@playwright/test";
import { load, Runtime } from "@storycreep/shared/flow";
import { newId } from "@storycreep/shared/ids";
import { readZip } from "../src/releases/zip.ts";
import { canvasOf, drawn, makeProject } from "./boards.ts";
import { apply, signedIn } from "./content.ts";
import { type ApiSession, en, expect, press, test } from "./fixtures.ts";

// Projects kept offline on the device (PRD FR-OFF-02, plan note N97), in the
// browser, against the server: a project made available offline, once its
// copy is written, opens offline in a page loaded anew, which the app's
// service worker answers, as the account that the device keeps, with its
// boards, its variables, and play mode from the copy, and the pages of the
// server's saying that they need a connection (AC1); a copy that the
// browser's quota refuses, which the header names, and of which nothing is
// kept (AC2); and a project removed in the storage panel, whose records go
// from the device at once (AC3). Offline, the validation, the dependency
// view, a board's badge, and a variable's usage lists show what they show
// online, of the server's answers, and play walks the flow as the shared
// runtime walks the server's draft export (FR-OFF-05 AC1).

test.use({ serviceWorkers: "allow" });

/** A rich text of one paragraph of text. */
function paragraph(text: string) {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

interface Story {
  session: ApiSession;
  projectId: string;
  harbour: string;
  elara: string;
}

/** Makes a project whose board Harbour leads by a jumper to the board Elara, and a variable, gold, which the flow raises. */
async function makeStory(page: Page, name: string, nodes = 0): Promise<Story> {
  const session = await signedIn(page, name);
  const projectId = await makeProject(page.request, session, "Harbour");
  const harbour = newId("board");
  const elara = newId("board");
  const quay = newId("node");
  const jumper = newId("node");
  const meeting = newId("node");
  const gold = newId("variable");
  await apply(page.request, session, projectId, [
    { type: "board.create", payload: { id: harbour, name: "Harbour" } },
    { type: "board.create", payload: { id: elara, name: "Elara" } },
    {
      type: "variable.create",
      payload: { id: gold, key: "gold", type: "int", scope: "global" },
    },
    {
      type: "node.create",
      payload: {
        id: quay,
        board_id: harbour,
        type: "element",
        kind: "narration",
        title: "Quay",
        position: { x: 0, y: 0 },
        text: paragraph("The boats come in."),
        on_exit: "gold += 1",
      },
    },
    {
      type: "node.create",
      payload: {
        id: meeting,
        board_id: elara,
        type: "element",
        kind: "narration",
        title: "Meeting",
        position: { x: 0, y: 0 },
        is_ending: true,
        text: paragraph("Elara waits."),
      },
    },
    {
      type: "node.create",
      payload: {
        id: jumper,
        board_id: harbour,
        type: "jumper",
        title: "To Elara",
        position: { x: 400, y: 0 },
        target: { board_id: elara, node_id: meeting },
      },
    },
    {
      type: "connection.create",
      payload: {
        id: newId("connection"),
        from_node_id: quay,
        to_node_id: jumper,
        label: paragraph("Visit Elara"),
      },
    },
    { type: "board.set_entry_node", payload: { id: harbour, node_id: quay } },
    { type: "board.set_entry_node", payload: { id: elara, node_id: meeting } },
  ]);
  // Nodes of a long text each, which a copy of the project holds.
  for (let from = 0; from < nodes; from += 100) {
    await apply(
      page.request,
      session,
      projectId,
      Array.from({ length: Math.min(100, nodes - from) }, (_, i) => ({
        type: "node.create",
        payload: {
          id: newId("node"),
          board_id: elara,
          type: "element",
          kind: "narration",
          title: `Note ${from + i}`,
          position: {
            x: 400 + ((from + i) % 20) * 300,
            y: 300 * Math.floor((from + i) / 20),
          },
          text: paragraph("The tide turns. ".repeat(60)),
        },
      })),
    );
  }
  return { session, projectId, harbour, elara };
}

/** Returns how many records the device's database holds of projectId, of every store but the sessions. */
async function recordsOf(page: Page, projectId: string): Promise<number> {
  return page.evaluate(async (projectId) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("storycreep-offline");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      let count = 0;
      for (const name of ["pins", "copies", "entities"]) {
        const store = db.transaction(name).objectStore(name);
        const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
          const all = store.getAllKeys();
          all.onsuccess = () => resolve(all.result);
          all.onerror = () => reject(all.error);
        });
        count += keys.filter(
          (key) => Array.isArray(key) && key[1] === projectId,
        ).length;
      }
      return count;
    } finally {
      db.close();
    }
  }, projectId);
}

/** The project's switch of keeping it offline. */
function offlineSwitch(page: Page) {
  return page.getByRole("checkbox", { name: en["offline.switch"] });
}

/** Waits until the project's switch says that the device keeps its copy. */
async function kept(page: Page): Promise<void> {
  await expect(page.getByText(/^On this device/)).toBeVisible({
    timeout: 30_000,
  });
}

/** Runs within with the browser offline, and online again after. */
async function offline(
  context: BrowserContext,
  within: () => Promise<void>,
): Promise<void> {
  await context.setOffline(true);
  try {
    await within();
  } finally {
    await context.setOffline(false);
  }
}

test.describe("a project kept offline", () => {
  // Verifies: FR-OFF-02/AC1
  test("opens offline in a page loaded anew, with its boards, its variables, and play mode from the device's copy", async ({
    page,
    context,
  }) => {
    const story = await makeStory(page, "Olive Offline");
    await page.goto(`/app/projects/${story.projectId}`);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await press(offlineSwitch(page));
    await expect(offlineSwitch(page)).toBeChecked();
    await kept(page);

    await offline(context, async () => {
      const loaded = await page.goto(
        `/app/projects/${story.projectId}/boards/${story.harbour}`,
      );
      expect(loaded?.fromServiceWorker()).toBe(true);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Harbour",
      );
      await expect(
        page.getByText(
          /^You are offline\. The project is shown as this device kept it, as of/,
        ),
      ).toBeVisible();
      await drawn(canvasOf(page, "Harbour"));

      // Play runs on the copy, across the jumper to the other board.
      await press(page.getByRole("button", { name: en["shell.commands"] }));
      const palette = page.getByRole("dialog", { name: en["palette.title"] });
      await press(
        palette.getByRole("option", { name: en["command.play.start"] }),
      );
      const play = page.getByRole(
        test.info().project.use.hasTouch === true ? "dialog" : "region",
        { name: en["play.title"] },
      );
      await expect(play.getByText("The boats come in.")).toBeVisible();
      await expect(play.getByText(en["play.saved.offline"])).toBeVisible();
      await press(play.getByRole("button", { name: "Visit Elara" }));
      await expect(page).toHaveURL(
        new RegExp(`/projects/${story.projectId}/boards/${story.elara}$`),
      );
      await expect(
        page
          .getByRole(
            test.info().project.use.hasTouch === true ? "dialog" : "region",
            { name: en["play.title"] },
          )
          .getByText("Elara waits."),
      ).toBeVisible();
      await press(
        page
          .getByRole(
            test.info().project.use.hasTouch === true ? "dialog" : "region",
            { name: en["play.title"] },
          )
          .getByRole("button", { name: en["play.stop"] }),
      );

      // The variables are the copy's, and a page of the server's needs a
      // connection.
      await press(
        page.getByRole("link", { name: en["project.nav.variables"] }),
      );
      await expect(
        page.getByText("gold", { exact: true }).first(),
      ).toBeVisible();
      await press(
        page.getByRole("link", { name: en["project.nav.statistics"] }),
      );
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: en["offline.needs_connection.title"],
        }),
      ).toBeVisible();
    });

    // Online again, the page of the server's reads it.
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: en["offline.needs_connection.title"],
      }),
    ).toBeHidden({ timeout: 15_000 });
  });

  // Verifies: FR-OFF-02/AC3
  test("goes from the device at once once it is removed in the storage panel", async ({
    page,
  }) => {
    const story = await makeStory(page, "Remy Remove");
    await page.goto(`/app/projects/${story.projectId}`);
    // The project that the account opened last is kept, as the switch says.
    await kept(page);
    expect(await recordsOf(page, story.projectId)).toBeGreaterThan(2);
    await page.goto("/app/account/offline");
    const item = page.getByRole("listitem").filter({ hasText: "Harbour" });
    await expect(
      item.getByText(en["offline.panel.last_opened"], { exact: false }),
    ).toBeVisible();
    await press(
      item.getByRole("button", { name: "Remove Harbour from this device" }),
    );
    await expect(page.getByText(en["offline.panel.none"])).toBeVisible();
    expect(await recordsOf(page, story.projectId)).toBe(0);
  });
});

test.describe("a copy that the browser's quota refuses", () => {
  // Without the app's service worker, which keeping a copy does not need:
  // the browser keeps the code that it compiles each script to beside the
  // script in the worker's cache, which the quota counts, as the page runs
  // it, so the project's page, which runs more of the app than the storage
  // panel, grows the site's usage by some 64 KiB once the quota is set,
  // which left even the pin refused, and nothing to name in the header.
  test.use({ serviceWorkers: "block" });

  // Verifies: FR-OFF-02/AC2
  test("is named in the header, and nothing of it is kept", async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "The quota is Chromium's to set.");
    // A project of 200 long texts takes a while to make, and to refuse.
    test.setTimeout(120_000);
    const story = await makeStory(page, "Quinn Quota", 200);
    // The device's database opens, as any signed-in page opens it, before
    // the quota is set just above what the site uses already, which the
    // project's copy, of 200 long texts, is far beyond.
    await page.goto("/app/account/offline");
    await expect(page.getByText(en["offline.panel.none"])).toBeVisible();
    const usage = await page.evaluate(
      async () => (await navigator.storage.estimate()).usage ?? 0,
    );
    const cdp = await context.newCDPSession(page);
    const origin = new URL(page.url()).origin;
    await cdp.send("Storage.overrideQuotaForOrigin", {
      origin,
      quotaSize: usage + 64 * 1024,
    });
    try {
      await page.goto(`/app/projects/${story.projectId}`);
      const header = page.getByRole("banner");
      await expect(
        header.getByText(
          "This device's storage is full, so “Harbour” could not be kept offline.",
          { exact: false },
        ),
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        page.getByText(en["offline.status.full"], { exact: false }),
      ).toBeVisible();
      // The pin is kept, to say so, but none of the copy.
      expect(await recordsOf(page, story.projectId)).toBe(1);
      await press(
        header.getByRole("link", { name: en["offline.full_notice_link"] }),
      );
      await expect(page).toHaveURL(/\/app\/account\/offline$/);
    } finally {
      await cdp.send("Storage.overrideQuotaForOrigin", { origin });
    }
  });
});

interface AnalysedStory {
  session: ApiSession;
  projectId: string;
  harbour: string;
  elara: string;
  quay: string;
  island: string;
  gold: string;
}

/**
 * Makes a project of the boards Harbour and Elara, of findings of the
 * validation, one of them muted, and of dependencies of three kinds, whose
 * flow play walks: Harbour's Quay, its entry, raises gold as it is left,
 * and leads by Visit Elara to a jumper to Elara's Meeting, and by Wait to
 * Dead, which no connection leaves, whose dead end is muted; Island, an
 * ending, the flow never reaches. Meeting leads by Pay, while gold is above
 * 0, to Rich, and by Remember, once Quay was visited, to Known. So Elara
 * depends on Harbour by gold, by the jumper, and by the visit.
 */
async function makeAnalysedStory(
  page: Page,
  name: string,
): Promise<AnalysedStory> {
  const session = await signedIn(page, name);
  const projectId = await makeProject(page.request, session, "Harbour");
  const [harbour, elara] = [newId("board"), newId("board")];
  const [quay, jumper, dead, island, meeting, rich, known] = [
    0, 1, 2, 3, 4, 5, 6,
  ].map(() => newId("node"));
  const gold = newId("variable");
  const element = (
    id: string,
    board: string,
    title: string,
    text: string,
    extra: Record<string, unknown> = {},
  ) => ({
    type: "node.create",
    payload: {
      id,
      board_id: board,
      type: "element",
      kind: "narration",
      title,
      position: { x: 0, y: 0 },
      text: paragraph(text),
      ...extra,
    },
  });
  const connect = (
    from: string,
    to: string,
    label: string,
    extra: Record<string, unknown> = {},
  ) => ({
    type: "connection.create",
    payload: {
      id: newId("connection"),
      from_node_id: from,
      to_node_id: to,
      label: paragraph(label),
      ...extra,
    },
  });
  await apply(page.request, session, projectId, [
    { type: "board.create", payload: { id: harbour, name: "Harbour" } },
    { type: "board.create", payload: { id: elara, name: "Elara" } },
    {
      type: "variable.create",
      payload: { id: gold, key: "gold", type: "int", scope: "global" },
    },
    element(quay, harbour, "Quay", "The boats come in.", {
      on_exit: "gold += 1",
    }),
    element(dead, harbour, "Dead", "Nobody comes."),
    element(island, harbour, "Island", "Alone.", { is_ending: true }),
    element(meeting, elara, "Meeting", "Elara waits."),
    element(rich, elara, "Rich", "Gold, then.", { is_ending: true }),
    element(known, elara, "Known", "You were at the quay.", {
      is_ending: true,
    }),
    {
      type: "node.create",
      payload: {
        id: jumper,
        board_id: harbour,
        type: "jumper",
        title: "To Elara",
        position: { x: 400, y: 0 },
        target: { board_id: elara, node_id: meeting },
      },
    },
    connect(quay, jumper, "Visit Elara"),
    connect(quay, dead, "Wait"),
    connect(meeting, rich, "Pay", { condition: "gold > 0" }),
    connect(meeting, known, "Remember", {
      condition: `visited(node("${quay}"))`,
    }),
    { type: "board.set_entry_node", payload: { id: harbour, node_id: quay } },
    {
      type: "board.set_entry_node",
      payload: { id: elara, node_id: meeting },
    },
  ]);
  await apply(page.request, session, projectId, [
    {
      type: "validation.mute",
      payload: {
        entity_id: dead,
        code: "dead_end",
        reason: "Nobody ever comes.",
      },
    },
  ]);
  return { session, projectId, harbour, elara, quay, island, gold };
}

/** Returns the text of each of the validation's lists of findings, of its severities and its muted ones, and of its counts, as the page shows them. */
async function validationShown(page: Page): Promise<string[]> {
  await expect(
    page.getByRole("heading", { level: 2, name: /^Muted/ }),
  ).toBeVisible();
  const out = [await page.locator("main dl").first().innerText()];
  for (const id of ["error", "warning", "info", "muted"]) {
    const section = page.locator(`section[aria-labelledby="validation-${id}"]`);
    out.push((await section.count()) === 0 ? "" : await section.innerText());
  }
  return out;
}

/** Returns the text of the dependency view's list of every dependency, and of the inspection of each, as the page shows them. */
async function dependenciesShown(page: Page): Promise<string[]> {
  const table = page.getByRole("table");
  await expect(table).toBeVisible();
  const out = [await table.innerText()];
  const inspected = page.getByRole("complementary", {
    name: en["dependencies.inspector"],
  });
  const buttons = table.getByRole("button", { name: /^Inspect / });
  for (let i = 0; i < (await buttons.count()); i++) {
    await press(buttons.nth(i));
    await expect(inspected.getByRole("listitem").first()).toBeVisible();
    await expect(inspected).not.toContainText(en["dependencies.loading"]);
    out.push(await inspected.innerText());
  }
  return out;
}

/** Returns the text of the lists of where the variable of the page's panel is read and changed, once shown, as the page shows them. */
async function usagesShown(page: Page): Promise<string> {
  await press(page.getByRole("button", { name: en["usage.show"] }));
  const region = page.locator(
    `[id="${await page
      .getByRole("button", { name: en["usage.hide"] })
      .getAttribute("aria-controls")}"]`,
  );
  await expect(region.getByRole("listitem").first()).toBeVisible();
  await expect(region).not.toContainText(en["usage.loading"]);
  return region.innerText();
}

/** Returns the text of the badge of the board of the page, which tells its dependencies. */
async function badgeShown(page: Page): Promise<string> {
  const badge = page.getByRole("link", { name: /^Depends on / });
  await expect(badge).toBeVisible();
  return badge.innerText();
}

/** The play panel of the page, a dialog on a touch screen, and a region of the board's page otherwise. */
function playPanel(page: Page): Locator {
  return page.getByRole(
    test.info().project.use.hasTouch === true ? "dialog" : "region",
    { name: en["play.title"] },
  );
}

test.describe("a project kept offline, analysed on the device", () => {
  // Verifies: FR-OFF-05/AC1
  test("shows offline the validation, the dependencies, the badges, and the usages that the server gives, and plays as the server's export does", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const story = await makeAnalysedStory(page, "Vera Validation");
    const at = `/app/projects/${story.projectId}`;
    await page.goto(at);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await press(offlineSwitch(page));
    await kept(page);

    // What the pages show online, of the server's answers.
    await page.goto(`${at}/validation`);
    const validation = await validationShown(page);
    expect(validation[2]).toContain(
      "The flow never reaches this node from the entry of any board, whatever the conditions.",
    );
    expect(validation[4]).toContain("Reason: Nobody ever comes.");
    await page.goto(`${at}/dependencies`);
    const dependencies = await dependenciesShown(page);
    expect(dependencies[0]).toContain("Variables, Jumpers, Visits");
    await page.goto(`${at}/boards/${story.elara}`);
    const badge = await badgeShown(page);
    await page.goto(`${at}/variables?variable=${story.gold}`);
    const usages = await usagesShown(page);
    expect(usages).toContain("The on-exit script of Quay");
    expect(usages).toContain("The condition of a choice from Meeting");
    // What play walks: the shared runtime, as a game runs it, of the
    // server's export of the draft.
    const exported = await page.request.get(
      `/api/v1/projects/${story.projectId}/draft/export`,
    );
    expect(exported.status()).toBe(200);
    const runtime = new Runtime(
      await load(await readZip(new Uint8Array(await exported.body()))),
      true,
    );
    runtime.start(story.harbour, story.quay);

    await offline(context, async () => {
      const loaded = await page.goto(`${at}/validation`);
      expect(loaded?.fromServiceWorker()).toBe(true);
      await expect(
        page.getByText(/^This device cannot reach the server now/),
      ).toBeVisible();
      expect(await validationShown(page)).toEqual(validation);
      await page.goto(`${at}/dependencies`);
      await expect(
        page.getByText(/^This device cannot reach the server now/),
      ).toBeVisible();
      expect(await dependenciesShown(page)).toEqual(dependencies);
      await page.goto(`${at}/boards/${story.elara}`);
      expect(await badgeShown(page)).toBe(badge);
      await page.goto(`${at}/variables?variable=${story.gold}`);
      expect(await usagesShown(page)).toBe(usages);

      // Play, from Harbour's entry, as the runtime plays the export, each
      // step's text and choices.
      await page.goto(`${at}/boards/${story.harbour}`);
      await drawn(canvasOf(page, "Harbour"));
      await press(page.getByRole("button", { name: en["shell.commands"] }));
      await press(
        page
          .getByRole("dialog", { name: en["palette.title"] })
          .getByRole("option", { name: en["command.play.start"] }),
      );
      // Visit Elara, and then Remember, which only a flow that visited the
      // quay offers, after which Known ends the flow.
      for (const label of ["Visit Elara", "Remember", undefined]) {
        const current = playPanel(page).getByRole("region", {
          name: en["play.current"],
        });
        await expect(current.locator("p.whitespace-pre-line")).toHaveText(
          runtime.text(),
        );
        const choices = runtime
          .choices()
          .map((c) => (c.text === "" ? en["play.continue"] : c.text));
        const offered = playPanel(page).getByRole("region", {
          name: en["play.choices"],
        });
        const buttons = offered.getByRole("button");
        if (label === undefined) {
          expect(choices).toEqual([]);
          await expect(buttons).toHaveCount(0);
          break;
        }
        await expect(buttons).toHaveText(choices);
        await press(offered.getByRole("button", { name: label, exact: true }));
        runtime.choose(
          runtime.choices().find((c) => c.text === label)?.id ?? "",
        );
      }
      expect(runtime.text()).toBe("You were at the quay.");

      // A mute made offline applies to what the page finds at once, and
      // is kept for the server, which mutes the finding once it is back.
      await page.goto(`${at}/validation`);
      const warnings = page.locator(
        'section[aria-labelledby="validation-warning"]',
      );
      await press(warnings.getByRole("button", { name: /^Mute/ }).first());
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("textbox").fill("An island, on purpose.");
      await press(
        dialog.getByRole("button", { name: en["validation.mute_submit"] }),
      );
      await expect(
        page.locator('section[aria-labelledby="validation-muted"]'),
      ).toContainText("Reason: An island, on purpose.");
      await expect(warnings).toHaveCount(0);
    });

    await expect(
      page.getByText(/^This device cannot reach the server now/),
    ).toBeHidden({ timeout: 15_000 });
    const muted = page.locator('section[aria-labelledby="validation-muted"]');
    await expect(muted).toContainText("Reason: An island, on purpose.");
    await expect(muted).toContainText("Reason: Nobody ever comes.");
    const report = await page.request.get(
      `/api/v1/projects/${story.projectId}/validation`,
    );
    expect(
      ((await report.json()) as { muted: { entity_id: string }[] }).muted.map(
        (f) => f.entity_id,
      ),
    ).toContain(story.island);
  });
});
