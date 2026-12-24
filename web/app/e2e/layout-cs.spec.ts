import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { catalogs, createI18n } from "@storycreep/shared/i18n";
import { newId } from "@storycreep/shared/ids";
import { drawn } from "./boards.ts";
import {
  acceptInvite,
  apply,
  createProject,
  firstWorkspace,
  inviteByLink,
} from "./content.ts";
import { owner } from "./environment.ts";
import {
  type ApiSession,
  apiSignIn,
  en,
  expect,
  press,
  registerAccount,
  test,
} from "./fixtures.ts";
import { listed, publish, touch } from "./journeys.ts";
import { layoutProblems } from "./layout.ts";
import { startStaticHost } from "./static-host.ts";

// The screenshot suite of the Czech catalog (PRD FR-I18N-03 AC2): the
// tool's screens and dialogs, in a Czech browser, on the desktop and the
// tablet, each checked for what its longer strings break (layout.ts), with
// a screenshot of each attached to the test's report for a reader to look
// over. Each test sets up what its screens show through the API, as an
// account of its own, signed in through the API rather than the sign-in
// screen, whose labels the other tests' helpers read in English, opens
// each screen once it is ready, as its heading or its content says, and
// checks it once nothing on it says that it is still in progress (check).

/**
 * The screens and dialogs that the suite checks, by the names that their
 * screenshots and failures carry, test by test.
 */
const screens = [
  // Signed out.
  "sign-in",
  "registration",
  "forgotten password",
  // A workspace, of two projects and a second member.
  "projects",
  "new project dialog",
  "import dialog",
  "workspace settings",
  "members and invitations",
  "invitation dialog",
  "workspace trash",
  "audit log",
  "notifications",
  // The account.
  "account and language",
  "API tokens",
  "new token dialog",
  "sessions",
  "offline storage",
  "data export",
  "keyboard shortcuts settings",
  "command palette",
  "keyboard shortcuts dialog",
  // A project: the sample, with a release, a thread, and a board in its trash.
  "boards",
  "variables",
  "a variable's panel",
  "new variable dialog",
  "functions",
  "new function dialog",
  "components",
  "a component's panel",
  "component types",
  "a component type's panel",
  "dependencies",
  "validation",
  "search results",
  "statistics",
  "comments",
  "releases",
  "the draft's restoration",
  "publish dialog",
  "export dialog",
  "playtest link dialog",
  "playtest link",
  "a playtest's password",
  "a playtest",
  "project trash",
  "project settings",
  "project access",
  // A board of the sample.
  "why a node is gated",
  "canvas with a node selected and its inspector",
  "a node's context menu",
  "the canvas's Tidy menu",
  "canvas with a group frame selected and its inspector",
  "script view",
  "play mode",
  "a node's comments",
  // The instance-admin area, as the instance's owner.
  "admin overview",
  "admin users",
  "admin workspaces",
  "admin jobs",
  "admin configuration",
  // The demo, on a host of static files (PRD FR-PUB-03).
  "a board of the demo",
  "the demo's end dialog",
  "a page that the demo lacks",
  "the demo after a reload",
] as const;

/** A screen of the list above. */
type Screen = (typeof screens)[number];

test.use({ locale: "cs-CZ" });

/** The app's messages in Czech, formatted as the page formats them, in English where the Czech catalog has none. */
const czech = createI18n("cs");

/**
 * Returns the message of key as the page shows it, with args, or fails for
 * a key that the app's catalog does not have.
 */
function t(key: string, args: Record<string, string | number> = {}): string {
  if (en[key] === undefined) {
    throw new Error(`the app's catalog has no message ${key}`);
  }
  return czech.t(key, args);
}

/**
 * The words that start the app's notes of something in progress: a message
 * of its English catalog whose last sentence starts with one of them and
 * ends with "…" says that the page is still reading, building, or waiting
 * for something ("Reading the comments…", "The server did not answer.
 * Trying again…"). The list is closed: it holds the first word of each such
 * message of the catalog as of this writing, and a note that starts with
 * another word is added with that word.
 */
const progressWords = [
  "Building",
  "Checking",
  "Comparing",
  "Creating",
  "Downloading",
  "Finding",
  "Loading",
  "Opening",
  "Reading",
  "Recording",
  "Reloading",
  "Searching",
  "Starting",
  "Storing",
  "Trying",
  "Uploading",
  "Validating",
  "Verifying",
  "Waiting",
  "Warming",
  "Working",
];

/**
 * Matches the whole text of an element that shows one of the notes of
 * progressWords, as the page shows it: in Czech, or in English where the
 * Czech catalog has none or leaves it empty, with any text in place of each
 * argument.
 */
const inProgress = new RegExp(
  `^\\s*(?:${Object.keys(catalogs.en)
    .filter((key) => {
      const last = catalogs.en[key].split(/(?<=[.!?]) /).pop() ?? "";
      return (
        last.endsWith("…") && progressWords.includes(last.split(/[ …]/)[0])
      );
    })
    .map((key) => {
      const parts = (catalogs.cs[key] || catalogs.en[key]).split(/\{[^{}]*\}/);
      if (parts.some((part) => /[{}]/.test(part))) {
        throw new Error(`the note ${key} has an argument of more than a value`);
      }
      return parts
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join(".+");
    })
    .join("|")})\\s*$`,
);

/**
 * Checks the screen that page shows, which is ready, as name: once nothing
 * on it says that it is in progress, that it is in Czech, and what of its
 * layout its strings break, which fails the test at its end, after the rest
 * of its screens, with a screenshot of the whole page attached either way.
 * The screenshot comes after the check, as a screenshot of the whole page
 * lays it out at the page's height for a moment.
 */
async function check(page: Page, name: Screen): Promise<void> {
  await expect(page.locator("html")).toHaveAttribute("lang", "cs");
  // Nothing visible says that the page is still reading, building, or
  // waiting for something: no note of inProgress, which a section shows in
  // the render that starts what it announces, and nothing busy or a
  // progress bar. What a screen reads that no such note announces, its step
  // waits for before it checks it. Within half a minute, as long as the
  // device takes at most to download the project whose page says so.
  await expect(
    page
      .getByText(inProgress)
      .or(page.locator('[aria-busy="true"], progress, [role="progressbar"]'))
      .filter({ visible: true }),
    `${name} still says that it is in progress`,
  ).toHaveCount(0, { timeout: 30_000 });
  // A dialog or a menu that is open takes presses: Radix has it take them
  // only in the render after the one that shows it, until when what is under
  // it, as a dialog's backdrop, takes the presses of its controls, which
  // layoutProblems would find covered. Of several, the last is the topmost,
  // the only one that takes them.
  const layers = page
    .locator('[role="dialog"], [role="alertdialog"], [role="menu"]')
    .filter({ visible: true });
  if ((await layers.count()) > 0) {
    await expect(
      layers.last(),
      `the dialog or menu of ${name} takes no presses`,
    ).toHaveCSS("pointer-events", "auto");
  }
  const problems = await layoutProblems(page);
  await test.info().attach(name, {
    body: await page.screenshot({ fullPage: true, animations: "disabled" }),
    contentType: "image/png",
  });
  expect.soft(problems, name).toEqual([]);
}

/** Waits until the page's heading says the message of key. */
async function titled(page: Page, key: string): Promise<void> {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t(key));
}

/**
 * Opens the dialog of the button named by key's message, waits until it is
 * ready, as ready says, where what it shows is read from the server, checks
 * it as name, and closes it with Escape.
 */
async function checkDialog(
  page: Page,
  button: string,
  dialog: Locator,
  name: Screen,
  ready?: (dialog: Locator) => Promise<void>,
): Promise<void> {
  await press(page.getByRole("button", { name: t(button), exact: true }));
  await expect(dialog).toBeVisible();
  await ready?.(dialog);
  await check(page, name);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

/** A panel of a list's item, or a board's inspector: a region beside it on the desktop, and a sheet over it on the tablet. */
function panelOf(page: Page, name: string): Locator {
  return page.getByRole(touch() ? "dialog" : "region", { name, exact: true });
}

/** Registers an account named name, signs the page in as it through the API, and returns its session. */
async function signedIn(page: Page, name: string): Promise<ApiSession> {
  const account = await registerAccount(page.request, name);
  return apiSignIn(page.request, account.email);
}

/** The sample project, The Lighthouse Keeper, as the API opened it, and its board Harbour Intro. */
interface Sample {
  projectId: string;
  board: { id: string; name: string };
  /** An element of the board, with a title. */
  node: { id: string; title: string };
  /** A node of the board that a connection with a condition leads to. */
  gated: { id: string; title: string };
}

/** Opens the sample project in the first workspace of the account of session, through the API. */
async function openSample(
  request: APIRequestContext,
  session: ApiSession,
): Promise<Sample> {
  const workspace = await firstWorkspace(request);
  const res = await request.post(
    `/api/v1/workspaces/${workspace.id}/sample-project`,
    { headers: { "X-CSRF-Token": session.csrf } },
  );
  expect(res.status(), await res.text()).toBe(201);
  const projectId = ((await res.json()) as { id: string }).id;
  const boards = await listed<{ id: string; name: string }>(
    request,
    projectId,
    "boards",
  );
  const board = boards.find((b) => b.name === "Harbour Intro");
  if (board === undefined) {
    throw new Error(`no board Harbour Intro in ${JSON.stringify(boards)}`);
  }
  const nodes = await listed<{ id: string; type: string; title?: string }>(
    request,
    projectId,
    `boards/${board.id}/nodes`,
  );
  const node = nodes.find((n) => n.type === "element" && n.title);
  if (node?.title === undefined) {
    throw new Error("Harbour Intro has no element with a title");
  }
  const connections = await listed<{ to_node_id: string; condition?: object }>(
    request,
    projectId,
    `boards/${board.id}/connections`,
  );
  const conditional = connections.find((c) => c.condition != null);
  const gated = nodes.find((n) => n.id === conditional?.to_node_id);
  if (!gated?.title) {
    throw new Error(
      "Harbour Intro has no node with a title that a condition gates",
    );
  }
  return {
    projectId,
    board,
    node: { id: node.id, title: node.title },
    gated: { id: gated.id, title: gated.title },
  };
}

/** Returns the command that posts a thread on target, of a paragraph of content. */
function threadOf(target: string, ...content: unknown[]) {
  return {
    type: "comment.create",
    payload: {
      id: newId("comment"),
      target,
      body: { type: "doc", content: [{ type: "paragraph", content }] },
    },
  };
}

/** Returns the canvas of the board named board. */
function canvasOf(page: Page, board: string): Locator {
  return page.getByRole("application", {
    name: t("canvas.label", { board }),
  });
}

/** Opens the inspector of the canvas, where it is not open, and returns its panel of the thing named name. */
async function inspect(page: Page, name: string): Promise<Locator> {
  const toggle = page.getByRole("button", {
    name: t("canvas.inspector"),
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

/** Opens the header's command palette, and returns it. */
async function openPalette(page: Page): Promise<Locator> {
  await press(page.getByRole("button", { name: t("shell.commands") }));
  const palette = page.getByRole("dialog", { name: t("palette.title") });
  await expect(palette).toBeVisible();
  return palette;
}

test("the signed-out screens fit their Czech text", async ({ page }) => {
  await page.goto("/app/login");
  await titled(page, "login.title");
  await check(page, "sign-in");

  await page.goto("/app/signup");
  await titled(page, "signup.title");
  await check(page, "registration");

  await page.goto("/app/forgot-password");
  await titled(page, "forgot.title");
  await check(page, "forgotten password");
});

test("a workspace's screens fit their Czech text", async ({
  page,
  playwright,
  baseURL,
  extraHTTPHeaders,
}) => {
  test.setTimeout(180_000);
  const session = await signedIn(page, "Jana Nováková");
  const sample = await openSample(page.request, session);
  const workspace = await firstWorkspace(page.request);
  await createProject(page.request, session, workspace.id, "Maják na útesu");
  const gone = await createProject(
    page.request,
    session,
    workspace.id,
    "Starý přístav",
  );
  const deleted = await page.request.delete(`/api/v1/projects/${gone}`, {
    headers: { "X-CSRF-Token": session.csrf },
  });
  expect(deleted.ok(), await deleted.text()).toBe(true);
  // A second member, an editor, who mentions the first in a thread of the
  // sample, which tells her of it; and an invitation that waits.
  const link = await inviteByLink(
    page.request,
    session,
    workspace.id,
    "editor",
  );
  const other = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders,
  });
  try {
    const petr = await registerAccount(other, "Petr Svoboda");
    const petrSession = await apiSignIn(other, petr.email);
    await acceptInvite(other, petrSession, link);
    await apply(other, petrSession, sample.projectId, [
      threadOf(
        sample.node.id,
        { type: "memberMention", attrs: { id: session.userID } },
        { type: "text", text: " se podívejte na tuhle scénu, prosím." },
      ),
    ]);
  } finally {
    await other.dispose();
  }
  await inviteByLink(page.request, session, workspace.id, "viewer");

  await page.goto(`/app/workspaces/${workspace.id}`);
  await titled(page, "projects.title");
  await expect(
    page
      .getByRole("list", {
        name: t("projects.list", { workspace: workspace.name }),
      })
      .getByRole("listitem"),
  ).toHaveCount(2);
  await check(page, "projects");
  await checkDialog(
    page,
    "projects.create",
    page.getByRole("dialog", {
      name: t("projects.create_title", { workspace: workspace.name }),
    }),
    "new project dialog",
  );
  await checkDialog(
    page,
    "project_import.open",
    page.getByRole("dialog", { name: t("project_import.title") }),
    "import dialog",
  );

  await page.goto(`/app/workspaces/${workspace.id}/settings`);
  await titled(page, "workspace_settings.title");
  await expect(
    page.getByRole("table", { name: t("usage.title") }),
  ).toBeVisible();
  await check(page, "workspace settings");

  await page.goto(`/app/workspaces/${workspace.id}/members`);
  await titled(page, "members.title");
  await expect(page.getByText("Petr Svoboda").first()).toBeVisible();
  await expect(page.getByText(t("invites.anyone")).first()).toBeVisible();
  await check(page, "members and invitations");
  await checkDialog(
    page,
    "invites.create",
    page.getByRole("dialog", {
      name: t("invites.create_title", { workspace: workspace.name }),
    }),
    "invitation dialog",
  );

  await page.goto(`/app/workspaces/${workspace.id}/trash`);
  await titled(page, "trash.title");
  await expect(
    page
      .getByRole("list", { name: t("trash.projects_list") })
      .getByRole("listitem"),
  ).toHaveCount(1);
  await check(page, "workspace trash");

  await page.goto(`/app/workspaces/${workspace.id}/audit-log`);
  await titled(page, "audit_log.title");
  await expect(
    page
      .getByRole("list", { name: t("audit_log.list") })
      .getByRole("listitem")
      .first(),
  ).toBeVisible();
  await check(page, "audit log");

  await page.goto("/app/notifications");
  await titled(page, "notifications.title");
  await expect(
    page.getByRole("main").getByText("Petr Svoboda").first(),
  ).toBeVisible();
  await check(page, "notifications");
});

test("the account's screens fit their Czech text", async ({ page }) => {
  test.setTimeout(120_000);
  const session = await signedIn(page, "Kateřina Dvořáková");
  const workspace = await firstWorkspace(page.request);
  const token = await page.request.post(
    `/api/v1/workspaces/${workspace.id}/tokens`,
    {
      headers: { "X-CSRF-Token": session.csrf },
      data: { name: "Sestavení vydání", scopes: ["project:read"] },
    },
  );
  expect(token.status(), await token.text()).toBe(201);

  await page.goto("/app/account");
  await titled(page, "account.title");
  await check(page, "account and language");

  await page.goto("/app/account/tokens");
  await titled(page, "tokens.title");
  await expect(page.getByText("Sestavení vydání")).toBeVisible();
  await check(page, "API tokens");
  await checkDialog(
    page,
    "tokens.create",
    page.getByRole("dialog"),
    "new token dialog",
  );

  await page.goto("/app/account/sessions");
  await titled(page, "sessions.title");
  await expect(
    page.getByRole("list", { name: t("sessions.title") }).getByRole("listitem"),
  ).toHaveCount(1);
  await check(page, "sessions");

  await page.goto("/app/account/offline");
  await titled(page, "account.offline.title");
  await check(page, "offline storage");

  await page.goto("/app/account/data");
  await titled(page, "account.data.title");
  await expect(
    page.getByRole("region", { name: t("personal_export.title") }),
  ).toBeVisible();
  await check(page, "data export");

  await page.goto("/app/account/shortcuts");
  await titled(page, "account.shortcuts.title");
  await check(page, "keyboard shortcuts settings");

  const palette = await openPalette(page);
  await expect(palette.getByRole("option").first()).toBeVisible();
  await check(page, "command palette");
  await press(
    palette.getByRole("option", { name: t("command.shortcuts.show") }),
  );
  const shortcuts = page.getByRole("dialog", { name: t("shortcuts.title") });
  await expect(shortcuts).toBeVisible();
  await check(page, "keyboard shortcuts dialog");
});

// Verifies: FR-I18N-03/AC2
test("a project's screens fit their Czech text", async ({ page }) => {
  test.setTimeout(240_000);
  const session = await signedIn(page, "Tomáš Procházka");
  const sample = await openSample(page.request, session);
  const { projectId } = sample;
  const at = `/app/projects/${projectId}`;
  const sketch = newId("board");
  await apply(page.request, session, projectId, [
    threadOf(sample.node.id, {
      type: "text",
      text: "Maják by měl svítit dřív, než přijde bouře.",
    }),
    { type: "board.create", payload: { id: sketch, name: "Náčrt" } },
    { type: "board.delete", payload: { id: sketch, confirm: true } },
    {
      type: "project.add_function",
      payload: {
        function: {
          name: "has_item",
          parameters: [
            { name: "item", type: "string" },
            { name: "count", type: "int" },
          ],
          returns: "bool",
          pure: true,
          description: "Zda má hráč u sebe alespoň tolik kusů předmětu.",
        },
      },
    },
  ]);
  await publish(page.request, session, projectId, "1.0.0", "První vydání");
  const variable = (
    await listed<{ id: string; key: string }>(
      page.request,
      projectId,
      "variables",
    )
  )[0];
  const component = (
    await listed<{ id: string; name: string }>(
      page.request,
      projectId,
      "components",
    )
  ).find((c) => c.name === "Elara");
  const type = (
    await listed<{ id: string; name: string }>(
      page.request,
      projectId,
      "component-types",
    )
  ).find((c) => c.name === "Character");
  if (component === undefined || type === undefined) {
    throw new Error("the sample has no Elara, or no Character");
  }

  await page.goto(at);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "The Lighthouse Keeper",
  );
  await expect(
    page.getByText(sample.board.name, { exact: true }).first(),
  ).toBeVisible();
  // The end of the page says what the device keeps of the project, which,
  // as the project opened last, it downloads and keeps: once the switch's
  // hint no longer says that it is not kept yet (and check waits while it
  // says that it is downloading it).
  await expect(
    page.getByRole("heading", { name: t("offline.section"), exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(t("offline.status.none"), { exact: true }),
  ).toHaveCount(0, { timeout: 30_000 });
  await check(page, "boards");

  await page.goto(`${at}/variables`);
  await titled(page, "variables.title");
  await expect(page.locator("[data-item-id]").first()).toBeVisible();
  await check(page, "variables");
  await checkDialog(
    page,
    "variables.new",
    page.getByRole("dialog", { name: t("variable.create_title") }),
    "new variable dialog",
  );
  await page.goto(`${at}/variables?variable=${variable.id}`);
  const variablePanel = panelOf(page, variable.key);
  await expect(variablePanel).toBeVisible();
  await check(page, "a variable's panel");

  await page.goto(`${at}/functions`);
  await titled(page, "functions.title");
  await expect(page.getByText("has_item(")).toBeVisible();
  await check(page, "functions");
  await checkDialog(
    page,
    "functions.new",
    page.getByRole("dialog", { name: t("functions.create_title") }),
    "new function dialog",
  );

  await page.goto(`${at}/components`);
  await titled(page, "components.title");
  await expect(page.locator("[data-item-id]").first()).toBeVisible();
  await check(page, "components");
  await page.goto(`${at}/components?component=${component.id}`);
  const componentPanel = panelOf(page, component.name);
  await expect(componentPanel).toBeVisible();
  await check(page, "a component's panel");

  await page.goto(`${at}/component-types`);
  await titled(page, "component_types.title");
  await expect(page.locator("[data-item-id]").first()).toBeVisible();
  await check(page, "component types");
  await page.goto(`${at}/component-types?type=${type.id}`);
  await expect(panelOf(page, type.name)).toBeVisible();
  await check(page, "a component type's panel");

  await page.goto(`${at}/dependencies?board=${sample.board.id}`);
  await titled(page, "dependencies.title");
  await expect(page.locator("[data-graph-boards]")).toHaveAttribute(
    "data-graph-boards",
    "3",
  );
  await expect(
    page.getByRole("complementary", { name: t("dependencies.inspector") }),
  ).toBeVisible();
  await check(page, "dependencies");

  await page.goto(`${at}/validation`);
  await titled(page, "validation.title");
  await expect(page.getByText(/heard_rumour/).first()).toBeVisible();
  await check(page, "validation");

  await page.goto(`${at}/search?q=Elara`);
  await titled(page, "search.title");
  await expect(
    page
      .getByRole("region", { name: t("search.results") })
      .getByRole("link")
      .first(),
  ).toBeVisible();
  await check(page, "search results");

  await page.goto(`${at}/statistics`);
  await titled(page, "statistics.title");
  await check(page, "statistics");

  await page.goto(`${at}/comments`);
  await titled(page, "comments.page.title");
  await expect(page.getByText("Maják by měl svítit dřív")).toBeVisible();
  await check(page, "comments");

  await page.goto(`${at}/releases`);
  await titled(page, "releases.title");
  await expect(page.getByText("1.0.0").first()).toBeVisible();
  await check(page, "releases");
  // The publish dialog reads the draft's validation, whose warnings it
  // lists, and the version that it proposes, which fills its field.
  await checkDialog(
    page,
    "releases.publish.open",
    page.getByRole("dialog", { name: t("releases.publish.title") }),
    "publish dialog",
    async (dialog) => {
      await expect(dialog.getByText(/heard_rumour/).first()).toBeVisible();
      await expect(
        dialog.getByRole("textbox", {
          name: t("releases.publish.version"),
          exact: true,
        }),
      ).toHaveValue(/^\d+\.\d+\.\d+$/);
    },
  );
  // The export dialog reads the releases that it offers to export.
  await checkDialog(
    page,
    "authoring_export.open",
    page.getByRole("dialog", { name: t("authoring_export.title") }),
    "export dialog",
    async (dialog) => {
      await expect(
        dialog.locator("option", {
          hasText: t("authoring_export.source_release", { version: "1.0.0" }),
        }),
      ).toBeAttached();
    },
  );

  // A playtest link to the release, made from its dialog, whose URL it
  // shows, and the link's own page, before and after its password.
  await press(
    page.getByRole("button", {
      name: t("playtest.links.make_of", { version: "1.0.0" }),
    }),
  );
  const sharing = page.getByRole("dialog");
  await expect(sharing).toBeVisible();
  await check(page, "playtest link dialog");
  await sharing
    .getByRole("textbox", { name: t("playtest.links.name"), exact: true })
    .fill("Přátelé z vypravěčského kroužku");
  await sharing
    .getByRole("textbox", { name: t("playtest.links.password") })
    .fill("sezame otevři se");
  await press(
    sharing.getByRole("button", { name: t("playtest.links.make_submit") }),
  );
  const link = sharing.getByRole("textbox", {
    name: t("playtest.links.url"),
    exact: true,
  });
  await expect(link).toHaveValue(/#token=/);
  const url = await link.inputValue();
  await press(sharing.getByRole("button", { name: t("playtest.links.done") }));
  await expect(
    page
      .getByRole("list", { name: t("playtest.links.title") })
      .getByRole("listitem"),
  ).toHaveCount(1);
  await check(page, "playtest link");
  await page.goto(url);
  await titled(page, "playtest.title");
  const typed = page.getByLabel(t("playtest.password"), { exact: true });
  await expect(typed).toBeVisible();
  await check(page, "a playtest's password");
  await typed.fill("sezame otevři se");
  await press(page.getByRole("button", { name: t("playtest.open") }));
  await expect(
    page.getByRole("region", { name: t("playtest.scene") }),
  ).toBeVisible();
  await check(page, "a playtest");

  await page.goto(`${at}/releases/restore`);
  await titled(page, "releases.restore.title");
  await expect(page.getByText(t("releases.compare.loading"))).toBeHidden();
  await check(page, "the draft's restoration");

  await page.goto(`${at}/trash`);
  await titled(page, "trash.title");
  await expect(page.getByText("Náčrt")).toBeVisible();
  await check(page, "project trash");

  await page.goto(`${at}/settings`);
  await titled(page, "project_settings.title");
  await check(page, "project settings");

  await page.goto(`${at}/access`);
  await titled(page, "access.title");
  await check(page, "project access");
});

test("a board's screens fit their Czech text", async ({ page }) => {
  test.setTimeout(180_000);
  const session = await signedIn(page, "Eliška Horáková");
  const sample = await openSample(page.request, session);
  const { board, node } = sample;
  const at = `/app/projects/${sample.projectId}/boards/${board.id}`;
  await apply(page.request, session, sample.projectId, [
    threadOf(node.id, {
      type: "text",
      text: "Tady by se hodila delší pauza před odpovědí.",
    }),
  ]);

  // The explanation of a node's conditions, which reads the project whole,
  // with its path unfolded.
  await page.goto(`${at}?node=${sample.gated.id}`);
  const canvas = canvasOf(page, board.name);
  await drawn(canvas);
  await expect(canvas).toHaveAttribute("data-selected", "1");
  const explained = await inspect(page, sample.gated.title);
  const why = explained.getByRole("region", { name: t("gating.title") });
  await press(why.getByRole("button", { name: t("gating.show") }));
  await expect(
    why.getByRole("list", { name: t("gating.conditions") }),
  ).toBeVisible();
  await press(why.locator("summary"));
  await expect(why.locator("details ol")).toBeVisible();
  await check(page, "why a node is gated");

  await page.goto(`${at}?node=${node.id}`);
  await drawn(canvas);
  await expect(canvas).toHaveAttribute("data-selected", "1");
  const inspector = await inspect(page, node.title);
  await check(page, "canvas with a node selected and its inspector");

  // The node's menu, by the keys, from its item of the canvas's tree, once
  // the tablet's sheet is out of the way.
  if (touch()) {
    await press(inspector.getByRole("button", { name: t("panel.close") }));
    await expect(inspector).toBeHidden();
  }
  await page
    .getByRole("tree", { name: t("canvas.tree.label", { board: board.name }) })
    .getByRole("treeitem", { selected: true })
    .focus();
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await check(page, "a node's context menu");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // The canvas's menu that tidies the board, or the selection.
  await press(
    page.getByRole("button", { name: t("canvas.tidy"), exact: true }),
  );
  await expect(
    menu.getByRole("menuitem", { name: t("canvas.tidy_board"), exact: true }),
  ).toBeVisible();
  await check(page, "the canvas's Tidy menu");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // A group frame of the board, around the node, as the canvas's menu adds one,
  // whose button is not the docked inspector's, which adds a tag.
  await press(
    page
      .getByRole("group", { name: t("canvas.edit") })
      .getByRole("button", { name: t("canvas.add"), exact: true }),
  );
  await press(
    menu.getByRole("menuitem", {
      name: t("canvas.add_frame_around"),
      exact: true,
    }),
  );
  await expect(canvas).toHaveAttribute("data-annotation", /^ann_/);
  const framed = await inspect(page, t("canvas.annotation.unlabelled"));
  await expect(
    framed.getByRole("button", { name: t("inspector.annotation.save_frame") }),
  ).toBeVisible();
  await check(page, "canvas with a group frame selected and its inspector");

  await page.goto(`${at}?view=script`);
  await expect(
    page
      .getByRole("region", { name: t("script.heading") })
      .getByRole("article")
      .first(),
  ).toBeVisible();
  await check(page, "script view");

  await page.goto(at);
  await drawn(canvasOf(page, board.name));
  const palette = await openPalette(page);
  await press(palette.getByRole("option", { name: t("command.play.start") }));
  const play = panelOf(page, t("play.title"));
  await expect(
    play.getByRole("region", { name: t("play.current") }),
  ).toBeVisible();
  await check(page, "play mode");

  await page.goto(`${at}?node=${node.id}&comments=true`);
  await drawn(canvasOf(page, board.name));
  const commented = await inspect(page, node.title);
  const comments = commented.getByRole("region", {
    name: t("comments.title"),
  });
  await expect(
    comments.getByText("Tady by se hodila delší pauza před odpovědí."),
  ).toBeVisible();
  await check(page, "a node's comments");
});

test("the instance-admin area fits its Czech text", async ({ page }) => {
  test.setTimeout(120_000);
  await apiSignIn(page.request, owner.email, owner.password);

  await page.goto("/app/admin");
  await titled(page, "admin_overview.title");
  await check(page, "admin overview");

  await page.goto("/app/admin/users");
  await titled(page, "admin_users.title");
  await expect(
    page
      .getByRole("list", { name: t("admin_users.list") })
      .getByRole("listitem"),
  ).not.toHaveCount(0);
  await check(page, "admin users");

  // The lists of the workspaces and of the jobs are read once the page
  // shows, under its heading.
  await page.goto("/app/admin/workspaces");
  await titled(page, "admin_workspaces.title");
  await expect(
    page
      .getByRole("list", { name: t("admin_workspaces.list"), exact: true })
      .getByRole("listitem"),
  ).not.toHaveCount(0);
  await check(page, "admin workspaces");

  await page.goto("/app/admin/jobs");
  await titled(page, "admin_jobs.title");
  await expect(
    page
      .getByRole("list", { name: t("admin_jobs.list"), exact: true })
      .getByRole("listitem")
      .or(page.getByText(t("admin_jobs.none"), { exact: true }))
      .first(),
  ).toBeVisible();
  await check(page, "admin jobs");

  await page.goto("/app/admin/configuration");
  await titled(page, "admin_config.title");
  await expect(
    page.getByRole("table", { name: t("admin_config.settings") }),
  ).toBeVisible();
  await check(page, "admin configuration");
});

// Verifies: FR-I18N-03/AC2
test("the demo's screens fit their Czech text", async ({ page }) => {
  const host = await startStaticHost();
  try {
    await page.goto(`${host.origin}/demo`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Harbour Intro",
    );
    await drawn(page.getByRole("application"));
    await check(page, "a board of the demo");
    await checkDialog(
      page,
      "demo.end.open",
      page.getByRole("dialog", { name: t("demo.end.title") }),
      "the demo's end dialog",
    );
    await page.evaluate(() => {
      window.location.hash = "#/projects";
    });
    await titled(page, "demo.words.title");
    await check(page, "a page that the demo lacks");
    await page.reload();
    await titled(page, "demo.resume.title");
    await check(page, "the demo after a reload");
  } finally {
    await host.close();
  }
});
