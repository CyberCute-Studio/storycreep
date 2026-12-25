import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import type { Component, ProjectBody } from "@storycreep/shared/api";
import { readSample } from "../src/demo/sample.ts";
import type { Doc } from "../src/document/doc.ts";
import { canvasOf, drawn } from "./boards.ts";
import { firstWorkspace, sessionOf, signedIn } from "./content.ts";
import { port } from "./environment.ts";
import {
  en,
  expect,
  message,
  press,
  smallTargets,
  test,
  violations,
} from "./fixtures.ts";
import { type Instance, startInstance } from "./instance.ts";
import {
  addHere,
  choicesOf,
  goTo,
  inspect,
  lineOf,
  openBoard,
  playFrom,
  touch,
  typeInto,
  uncover,
} from "./journeys.ts";
import { type StaticHost, siteBuilt, startStaticHost } from "./static-host.ts";

// The demo sandbox (PRD FR-PUB-03, plan note N154): the editor on the sample
// project at /demo, in the visitor's browser alone. It runs on a host of
// static files, with no API behind it, and on an instance that has no
// project, nor any account, and asks neither for anything but the build's
// own files; a visitor makes a choice that a condition gates, and plays it,
// and finds the project's validation and its dependencies; a reload resumes
// it; and what ends it leaves nothing of it in the browser. The document
// that it starts from is the one that a server answers of the sample.

/** What the browser keeps of the page's origin, by name. */
async function kept(page: Page): Promise<{
  databases: string[];
  session: string[];
  local: string[];
  cookies: string[];
  caches: string[];
  workers: number;
}> {
  const { databases, session, local, names, workers } = await page.evaluate(
    async () => ({
      databases: (await indexedDB.databases()).map((d) => d.name ?? ""),
      session: Object.keys(sessionStorage),
      local: Object.keys(localStorage),
      // Neither is there over plain HTTP but on localhost.
      names: "caches" in window ? await caches.keys() : [],
      workers:
        "serviceWorker" in navigator
          ? (await navigator.serviceWorker.getRegistrations()).length
          : 0,
    }),
  );
  return {
    databases: databases.sort(),
    session: session.sort(),
    local: local.sort(),
    cookies: (await page.context().cookies()).map((c) => c.name),
    caches: names,
    workers,
  };
}

/** Records the URL of every request that page makes from now on, its web sockets' among them. */
function requestsOf(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  page.on("websocket", (s) => urls.push(s.url()));
  return urls;
}

/** Waits until the demo shows the sample's entry board, drawn. */
async function atEntry(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Harbour Intro",
  );
  await drawn(canvasOf(page, "Harbour Intro"));
}

/** Makes a board named name on the page of the project's boards, and opens it. */
async function newBoard(page: Page, name: string) {
  await goTo(page, "project.nav.boards");
  await press(page.getByRole("button", { name: en["boards.new_board"] }));
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(en["boards.board_name"], { exact: true }).fill(name);
  await press(dialog.getByRole("button", { name: en["boards.create_board"] }));
  await expect(dialog).toBeHidden();
  return openBoard(page, name);
}

/**
 * Makes a board of three elements in the demo, and two choices between them,
 * of which a condition gates one, and plays it: the gated choice shows only
 * once its variable is set (PRD §12.2, exit criterion 2).
 */
async function gateAndPlay(page: Page): Promise<void> {
  // A board of three elements, and the two choices from one to the others.
  const canvas = await newBoard(page, "The cellar");
  await addHere(canvas, { x: 0, y: 0 }, "Quay", "The wind is up.");
  await addHere(canvas, { x: 0, y: 320 }, "Below", "It smells of lamp oil.");
  await addHere(canvas, { x: 400, y: 0 }, "Cellar door", "It is locked.");
  const door = await inspect(page, "Cellar door");
  for (const [i, node] of ["Quay", "Below"].entries()) {
    await door
      .getByLabel(en["inspector.connect_to"], { exact: true })
      .selectOption({
        label: message("inspector.node_option", {
          node,
          type: en["canvas.node.dialogue"],
        }),
      });
    await press(
      door.getByRole("button", {
        name: en["inspector.connect"],
        exact: true,
      }),
    );
    await expect(canvas).toHaveAttribute("data-connections", String(i + 1));
  }
  await press(
    door.getByRole("button", {
      name: message("inspector.choice_edit", { place: "2" }),
    }),
  );
  const choice = await inspect(page, en["inspector.connection"]);
  await typeInto(
    choice.getByRole("textbox", { name: en["inspector.label"], exact: true }),
    "Go down.",
  );
  await typeInto(
    choice.getByRole("textbox", { name: en["inspector.condition"] }),
    "has_oil == true",
  );
  await press(
    choice.getByRole("button", { name: en["inspector.save_connection"] }),
  );

  // Its explanation is worked out from the project that the page holds.
  const why = choice.getByRole("region", { name: en["gating.title"] });
  await press(why.getByRole("button", { name: en["gating.show"] }));
  await expect(why.getByRole("status")).toContainText(
    "once the condition below holds",
  );
  await expect(
    why.getByRole("list", { name: en["gating.conditions"] }),
  ).toContainText("has_oil");
  await uncover(choice);

  // Played, the choice is hidden until its variable is set.
  await press(
    page.getByRole("button", { name: en["canvas.fit"], exact: true }),
  );
  const play = await playFrom(canvas, {
    id: "",
    title: "Cellar door",
    x: 400,
    y: 0,
  });
  await expect(lineOf(play).getByText("It is locked.")).toBeVisible();
  await expect(choicesOf(play)).toHaveCount(1);
  await press(play.getByRole("checkbox", { name: "has_oil" }));
  await expect(choicesOf(play)).toHaveCount(2);
  await press(choicesOf(play).filter({ hasText: "Go down." }));
  await expect(lineOf(play).getByText("It smells of lamp oil.")).toBeVisible();
  await press(play.getByRole("button", { name: en["play.stop"] }));
  await expect(play).toBeHidden();
}

test.describe("on a host of static files", () => {
  let host: StaticHost;
  test.beforeAll(async () => {
    host = await startStaticHost();
  });
  test.afterAll(() => host.close());

  // Verifies: FR-PUB-03/AC1, FR-PUB-03/AC2
  test("a visitor makes a choice that a condition gates, plays it, and finds it again after a reload", async ({
    page,
  }) => {
    test.slow();
    const asked = requestsOf(page);
    await page.goto(`${host.origin}/demo`);
    await atEntry(page);

    await gateAndPlay(page);

    // The dependency view draws what the choice reads, and the validation
    // finds what the sample has on purpose.
    await goTo(page, "project.nav.dependencies");
    await expect(page.locator("[data-graph-pairs]")).toHaveAttribute(
      "data-graph-boards",
      "4",
    );
    await goTo(page, "project.nav.validation");
    await expect(page.getByText(/heard_rumour/).first()).toBeVisible();
    await expect(page.locator("main dl").first()).toContainText(/Errors\s*0/);

    // A reload offers to resume it, where it was left.
    const at = page.url();
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      en["demo.resume.title"],
    );
    expect(await violations(page)).toEqual([]);
    await press(page.getByRole("button", { name: en["demo.resume.resume"] }));
    await expect(
      page.getByRole("heading", { level: 1, name: en["validation.title"] }),
    ).toBeVisible();
    expect(page.url()).toBe(at);
    await goTo(page, "project.nav.boards");
    await expect(
      page.getByRole("link", { name: "The cellar", exact: true }),
    ).toBeVisible();

    // Or to start over, at the sample as it was at first.
    await page.reload();
    await press(
      page.getByRole("button", { name: en["demo.resume.start_over"] }),
    );
    await atEntry(page);
    await goTo(page, "project.nav.boards");
    await expect(
      page.getByRole("link", { name: "Harbourmaster", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "The cellar", exact: true }),
    ).toHaveCount(0);

    // All of it from the demo's page and the build's files.
    expect(
      asked.filter((url) => {
        const { origin, pathname, protocol } = new URL(url);
        return !(
          protocol === "data:" ||
          protocol === "blob:" ||
          (origin === host.origin &&
            (pathname === "/demo" ||
              pathname === "/app/favicon.svg" ||
              pathname.startsWith("/app/assets/")))
        );
      }),
    ).toEqual([]);
  });

  // Verifies: FR-PUB-03/AC3, NFR-A11Y-08
  test("what needs a server is shown disabled, with why, and the banner says that nothing is saved", async ({
    page,
  }) => {
    await page.goto(`${host.origin}/demo?utm_source=a-newsletter`);
    await atEntry(page);
    // The address's own query is no page's.
    expect(page.url()).toMatch(/\/demo#\/projects\/[^?]+$/);
    const banner = page.getByRole("region", { name: en["demo.banner.label"] });
    await expect(banner).toContainText("Nothing is saved");
    await expect(
      banner.getByRole("link", { name: en["demo.banner.sign_up"] }),
    ).toHaveAttribute("href", "/app/signup");
    await expect(
      banner.getByRole("link", { name: en["demo.banner.self_host"] }),
    ).toHaveAttribute("href", "/self-hosting");
    for (const key of ["search", "statistics", "releases", "trash", "access"]) {
      const entry = page.getByRole("link", {
        name: en[`project.nav.${key}`],
        exact: true,
      });
      await expect(entry).toHaveAttribute("aria-disabled", "true");
      await expect(entry).toHaveAccessibleDescription(en["demo.server_pages"]);
    }
    await expect(page.getByText(en["demo.words.clipboard"])).toBeVisible();
    expect(await violations(page)).toEqual([]);
    expect(await smallTargets(page)).toEqual([]);

    // A page that the address names says so itself, and leads back.
    await page.evaluate(() => {
      window.location.hash = window.location.hash.replace(
        /\/boards\/.*$/,
        "/releases",
      );
    });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      en["demo.words.title"],
    );
    expect(await violations(page)).toEqual([]);
    await press(page.getByRole("link", { name: en["demo.project_link"] }));
    await atEntry(page);
  });

  // Verifies: FR-PUB-03/AC5
  test("clearing it leaves nothing of it in the browser, and all that the app keeps there", async ({
    page,
  }) => {
    // What the app keeps on the device, as a page of its own would.
    await page.goto(`${host.origin}/app/favicon.svg`);
    await page.evaluate(async () => {
      localStorage.setItem("storycreep.last.usr_theirs", "theirs");
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("storycreep-offline", 1);
        open.onsuccess = () => {
          open.result.close();
          resolve();
        };
        open.onerror = () => reject(open.error);
      });
    });
    const theirs = {
      databases: ["storycreep-offline"],
      session: [],
      local: ["storycreep.last.usr_theirs"],
      cookies: [],
      caches: [],
      workers: 0,
    };
    expect(await kept(page)).toEqual(theirs);

    await page.goto(`${host.origin}/demo`);
    await atEntry(page);
    await newBoard(page, "The cellar");
    const during = await kept(page);
    expect(during.databases).toHaveLength(2);
    expect(during.databases[0]).toMatch(/^storycreep-demo-/);
    expect(during.session.length).toBeGreaterThan(0);
    for (const key of during.session) {
      expect(key).toMatch(/^storycreep\.demo(?:\.|$)/);
    }
    expect({ ...during, databases: [], session: [] }).toEqual({
      ...theirs,
      databases: [],
    });

    await press(page.getByRole("button", { name: en["demo.end.open"] }));
    const dialog = page.getByRole("dialog", { name: en["demo.end.title"] });
    await expect(dialog).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await press(dialog.getByRole("button", { name: en["demo.end.leave"] }));
    await expect(page).toHaveURL(`${host.origin}/`);
    expect(await kept(page)).toEqual(theirs);
  });

  // Verifies: FR-PUB-03/AC5
  test("each tab has a demo of its own, which it comes back to from another page, and that of a tab that closed goes a day later", async ({
    page,
    context,
  }) => {
    await page.goto(`${host.origin}/demo`);
    await atEntry(page);
    await newBoard(page, "The cellar");
    // Another page, as the one that signs up, whose tab has the demo still.
    await page.goto(`${host.origin}/app/favicon.svg`);
    const [away] = (await kept(page)).databases;

    // A tab that closed, two days ago by what its demo notes.
    const left = await context.newPage();
    await left.goto(`${host.origin}/demo`);
    await atEntry(left);
    await left.close();
    const closed = (await kept(page)).databases.find((name) => name !== away);
    await page.evaluate(
      (name) =>
        new Promise<void>((resolve, reject) => {
          const opening = indexedDB.open(name);
          opening.onerror = () => reject(opening.error);
          opening.onsuccess = () => {
            const db = opening.result;
            const tx = db.transaction("sessions", "readwrite");
            const sessions = tx.objectStore("sessions");
            const read = sessions.getAll();
            read.onsuccess = () => {
              for (const session of read.result) {
                const saved_at = new Date(
                  Date.now() - 2 * 24 * 60 * 60 * 1_000,
                ).toISOString();
                sessions.put({ ...session, saved_at });
              }
            };
            tx.onerror = () => reject(tx.error);
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
          };
        }),
      closed ?? "",
    );
    // The browser lets go of the closed tab's lock a few seconds later on a
    // busy machine, and a page looks for the demos that were left once.
    await expect
      .poll(
        () =>
          page.evaluate(async () =>
            (await navigator.locks.query()).held?.map(({ name }) => name),
          ),
        { timeout: 60_000 },
      )
      .not.toContain(closed);

    const other = await context.newPage();
    await other.goto(`${host.origin}/demo`);
    await atEntry(other);
    await goTo(other, "project.nav.boards");
    await expect(
      other.getByRole("link", { name: "Harbourmaster", exact: true }),
    ).toBeVisible();
    await expect(
      other.getByRole("link", { name: "The cellar", exact: true }),
    ).toHaveCount(0);
    await expect
      .poll(async () => (await kept(other)).databases, { timeout: 30_000 })
      .not.toContain(closed);
    const { databases } = await kept(other);
    expect(databases).toHaveLength(2);
    expect(databases).toContain(away);

    await page.goto(`${host.origin}/demo`);
    await press(page.getByRole("button", { name: en["demo.resume.resume"] }));
    await goTo(page, "project.nav.boards");
    await expect(
      page.getByRole("link", { name: "The cellar", exact: true }),
    ).toBeVisible();
  });

  // Verifies: FR-PUB-03/AC4
  test("the public site leads to it, and loads nothing of it", async ({
    page,
  }) => {
    test.skip(!siteBuilt, "the public site is not built: build web/site first");
    const asked = requestsOf(page);
    await page.goto(`${host.origin}/`);
    const link = page.getByRole("link", { name: en["site.cta.demo"] });
    await expect(link).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(
      asked.filter((url) => new URL(url).pathname.startsWith("/app/")),
    ).toEqual([]);
    expect(await page.locator("script[src]").count()).toBe(0);
    await press(link);
    await atEntry(page);
    // The page itself has the demo's entry alone, which loads the editor.
    const html = await (await page.request.get(`${host.origin}/demo`)).text();
    expect([...html.matchAll(/<script[^>]*src="([^"]+)"/g)]).toHaveLength(1);
  });
});

test.describe("on an instance", () => {
  let instance: Instance;
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    instance = await startInstance({
      database: `storycreep_e2e_${port}_demo_${test.info().project.name}`,
      host: "127.0.0.1",
      env: { STORYCREEP_PUBLIC_SITE: "on" },
    });
  });
  test.afterAll(async () => {
    await instance?.stop();
  });

  // Verifies: FR-PUB-03/AC1
  test("before the first account is made, a visitor makes a choice that a condition gates, and plays it, under the server's policy, and asks the API for nothing", async ({
    page,
  }) => {
    test.slow();
    const asked = requestsOf(page);
    const res = await page.goto(`${instance.url}/demo`);
    expect(res?.status()).toBe(200);
    expect(res?.headers()["x-robots-tag"]).toBe("noindex");
    await atEntry(page);
    await gateAndPlay(page);
    await openVariables(page);
    expect(asked.filter((url) => /\/api\/|^wss?:/.test(url))).toEqual([]);
    expect(await page.context().cookies()).toEqual([]);
    const { caches, workers } = await kept(page);
    expect({ caches, workers }).toEqual({ caches: [], workers: 0 });
  });
});

/** Opens the page of the demo's variables, and changes one. */
async function openVariables(page: Page): Promise<void> {
  await goTo(page, "project.nav.variables");
  await press(page.getByRole("button", { name: en["variables.new"] }));
  // On the tablet, the new variable's panel is a dialog too.
  const dialog = page.getByRole("dialog", {
    name: en["variable.create_title"],
    exact: true,
  });
  await dialog
    .getByLabel(en["variable.key"], { exact: true })
    .fill("storm_near");
  await press(dialog.getByRole("button", { name: en["variable.create"] }));
  await expect(dialog).toBeHidden();
  await expect(page.getByText("storm_near").first()).toBeVisible();
}

/**
 * Returns what of a project's entities the demo's document and a server's
 * answers must agree on, as text, sorted by its first line: every ID as its
 * rank among them, which an import keeps, as it gives fresh IDs in the order
 * of those that it replaces, but the workspace's; without when it was made
 * and changed, and its revision, which counts the writes that the import
 * made of it; and of an expression its source alone, which the demo compiles
 * itself.
 */
function comparable(entities: Record<string, unknown[]>): string {
  const text = JSON.stringify(entities, (key, value) => {
    if (/_at$|^(?:rev|seq|workspace_id)$/.test(key)) {
      return undefined;
    }
    return typeof value === "object" && value !== null && "source" in value
      ? { source: value.source }
      : value;
  });
  const ids = [
    ...new Set(text.match(/\b(?!usr|ws)[a-z]+_[0-9A-HJKMNP-TV-Z]{26}\b/g)),
  ].sort((a, b) => (a.slice(-26) < b.slice(-26) ? -1 : 1));
  const rank = new Map(ids.map((id, i) => [id, `<${id.split("_")[0]} ${i}>`]));
  const ranked = JSON.parse(
    text.replace(
      /\b[a-z]+_[0-9A-HJKMNP-TV-Z]{26}\b/g,
      (id) => rank.get(id) ?? id,
    ),
    (_key, value) =>
      typeof value === "object" && value !== null && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)),
          )
        : value,
  ) as Record<string, unknown[]>;
  return Object.entries(ranked)
    .map(([kind, list]) =>
      [kind, ...list.map((e) => JSON.stringify(e)).sort()].join("\n"),
    )
    .join("\n");
}

// Verifies: FR-PUB-03/AC2
test("the document that the demo starts from is what a server answers of the sample", async ({
  page,
}) => {
  test.skip(
    touch(),
    "the document is no device's: the desktop project reads it",
  );
  await signedIn(page, "Sam Sample");
  const session = await sessionOf(page.request);
  const workspace = await firstWorkspace(page.request);
  const opened = await page.request.post(
    `/api/v1/workspaces/${workspace.id}/sample-project`,
    { headers: { "X-CSRF-Token": session.csrf } },
  );
  expect(opened.status(), await opened.text()).toBe(201);
  const { id } = (await opened.json()) as ProjectBody;
  const read = async <T>(path: string): Promise<T> => {
    const res = await page.request.get(`/api/v1/projects/${id}${path}`);
    expect(res.status(), await res.text()).toBe(200);
    return (await res.json()) as T;
  };
  const list = async (path: string) => {
    const { items, next_cursor } = await read<{
      items: { id: string }[];
      next_cursor?: string;
    }>(path);
    expect(next_cursor ?? "", path).toBe("");
    return items;
  };
  const boards = await list("/boards");
  const of = async (what: string) =>
    (
      await Promise.all(boards.map((b) => list(`/boards/${b.id}/${what}`)))
    ).flat();
  const served = {
    project: [await read("")],
    boards,
    folders: await list("/folders"),
    nodes: await of("nodes"),
    connections: await of("connections"),
    annotations: await of("annotations"),
    variables: await list("/variables"),
    componentTypes: await list("/component-types"),
    components: await Promise.all(
      (await list("/components")).map((c) =>
        read<Component>(`/components/${c.id}`),
      ),
    ),
    mutes: await list("/validation/mutes"),
  };

  const sample = await readSample(
    Uint8Array.from(
      readFileSync(
        new URL(
          "../../../server/internal/sample/the-lighthouse-keeper.zip",
          import.meta.url,
        ),
      ),
    ),
  );
  const doc: Doc = sample.doc;
  const demo = {
    project: [sample.project],
    boards: [...doc.boards.values()],
    folders: [...doc.folders.values()],
    nodes: [...doc.nodes.values()],
    connections: [...doc.connections.values()],
    annotations: [...doc.annotations.values()],
    variables: [...doc.variables.values()],
    componentTypes: [...doc.componentTypes.values()],
    components: [...doc.components.values()],
    mutes: [...doc.mutes.values()],
  };
  expect(comparable(demo)).toBe(comparable(served));
});
