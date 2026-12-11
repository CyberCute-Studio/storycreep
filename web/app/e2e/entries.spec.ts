import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { newId } from "@storycreep/shared/ids";
import { canvasOf, drawn, makeProject, sentBatches, test } from "./boards.ts";
import {
  acceptInvite,
  apply,
  createProject,
  firstWorkspace,
  inviteByLink,
  signedIn,
} from "./content.ts";
import {
  type ApiSession,
  apiSignIn,
  en,
  expect,
  message,
  press,
  registerAccount,
  violations,
} from "./fixtures.ts";

// A board's entry node and the project's entry, marked on the canvas (PRD
// FR-PROJ-02, §8.4, plan item 116a), in the browser, against the server, on
// the desktop and on the tablet: an editor marks a new board's first node
// as its entry from the node's menu, which the keys open of the tree's
// item, and which offers the editor no project's entry, after which the
// tree's item says so, and P, with nothing selected, plays from it; and an
// owner marks the node as the project's entry and the board's from the
// inspector, and clears both, which the server keeps, and the tree says.

/** A board of a project of its own: Quay, with a line of text, and Pier beside it. */
interface Harbour {
  projectId: string;
  board: string;
  quay: string;
}

/** Makes Harbour in projectId, as the account of request, signed in with session. */
async function makeHarbour(
  request: APIRequestContext,
  session: ApiSession,
  projectId: string,
): Promise<Harbour> {
  const harbour = { projectId, board: newId("board"), quay: newId("node") };
  const node = (id: string, title: string, x: number, line: string) => ({
    type: "node.create",
    payload: {
      id,
      board_id: harbour.board,
      type: "element",
      kind: "narration",
      title,
      position: { x, y: 0 },
      text: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: line }] },
        ],
      },
    },
  });
  await apply(request, session, projectId, [
    { type: "board.create", payload: { id: harbour.board, name: "Harbour" } },
    node(harbour.quay, "Quay", 0, "The tide is in."),
    node(newId("node"), "Pier", 400, "The boats are out."),
  ]);
  return harbour;
}

/** Opens Harbour's canvas, at the node of search where it is given, and returns it once it has drawn the board. */
async function openHarbour(
  page: Page,
  harbour: Harbour,
  search = "",
): Promise<Locator> {
  await page.goto(
    `/app/projects/${harbour.projectId}/boards/${harbour.board}${search}`,
  );
  const canvas = canvasOf(page, "Harbour");
  await drawn(canvas);
  return canvas;
}

/** Returns the canvas's tree of Harbour's nodes. */
function treeOf(page: Page): Locator {
  return page.getByRole("tree", {
    name: message("canvas.tree.label", { board: "Harbour" }),
  });
}

/** Returns Quay's item of the tree, by the line of its type, kind. */
function quayItem(page: Page, kind: string): Locator {
  return treeOf(page).getByRole("treeitem", {
    name: `Quay, ${kind}: The tide is in.`,
    exact: true,
  });
}

/** Returns the form of the plural message of key for one. */
function one(key: string): string {
  const form = /one \{([^}]*)\}/.exec(en[key]);
  if (form === null) {
    throw new Error(`${key} has no form for one`);
  }
  return form[1];
}

/** Returns what the server has of Harbour's entry node and the project's entry. */
async function entriesOf(request: APIRequestContext, harbour: Harbour) {
  const board = await request.get(
    `/api/v1/projects/${harbour.projectId}/boards/${harbour.board}`,
  );
  expect(board.status(), await board.text()).toBe(200);
  const project = await request.get(`/api/v1/projects/${harbour.projectId}`);
  expect(project.status(), await project.text()).toBe(200);
  return {
    board: ((await board.json()) as { entry_node_id?: string }).entry_node_id,
    project: ((await project.json()) as { entry: unknown }).entry,
  };
}

test.describe("a node's entries", () => {
  test("an editor marks a new board's first node as its entry from its menu, which the tree's item says, and P with nothing selected plays from it", async ({
    page,
    playwright,
    baseURL,
    extraHTTPHeaders,
  }) => {
    // The project is an owner's, of whose workspace the page's account is
    // an editor.
    const owner = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders,
    });
    const { harbour, link } = await (async () => {
      try {
        const account = await registerAccount(owner, "Olga Owner");
        const ownerSession = await apiSignIn(owner, account.email);
        const workspace = await firstWorkspace(owner);
        const projectId = await createProject(
          owner,
          ownerSession,
          workspace.id,
          "Lighthouse",
        );
        return {
          harbour: await makeHarbour(owner, ownerSession, projectId),
          link: await inviteByLink(owner, ownerSession, workspace.id, "editor"),
        };
      } finally {
        await owner.dispose();
      }
    })();
    const session = await signedIn(page, "Edda Editor");
    await acceptInvite(page.request, session, link);
    const canvas = await openHarbour(page, harbour);
    const sent = sentBatches(page);
    const quay = quayItem(page, en["canvas.node.narration"]);
    // The menu of the node, by the keys, from its item of the tree.
    await quay.focus();
    await page.keyboard.press("Shift+F10");
    const menu = page.getByRole("menu", { name: one("canvas.menu.nodes") });
    await expect(menu).toBeVisible();
    await expect(
      menu.getByRole("menuitem", { name: en["canvas.entry.make_project"] }),
    ).toHaveCount(0);
    expect(await violations(page)).toEqual([]);
    await press(
      menu.getByRole("menuitem", { name: en["canvas.entry.make_board"] }),
    );
    await expect(menu).toBeHidden();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toEqual([
      expect.objectContaining({
        type: "board.set_entry_node",
        payload: { id: harbour.board, node_id: harbour.quay },
      }),
    ]);
    await expect(
      quayItem(
        page,
        message("canvas.node.kind_board_entry", {
          kind: en["canvas.node.narration"],
        }),
      ),
    ).toBeVisible();
    await expect
      .poll(async () => (await entriesOf(page.request, harbour)).board)
      .toBe(harbour.quay);

    // With nothing selected, P plays the board from its entry node.
    await canvas.focus();
    await page.keyboard.press("Escape");
    await expect(canvas).toHaveAttribute("data-selected", "0");
    await page.keyboard.press("p");
    const play = page.getByRole(
      test.info().project.use.hasTouch === true ? "dialog" : "region",
      { name: en["play.title"] },
    );
    await expect(play.getByText("The tide is in.")).toBeVisible();
  });

  test("an owner marks a node as the project's entry and the board's from its inspector, and clears both, which the server keeps and the tree says", async ({
    page,
  }) => {
    const session = await signedIn(page, "Olga Owner");
    const projectId = await makeProject(page.request, session, "Lighthouse");
    const harbour = await makeHarbour(page.request, session, projectId);
    const canvas = await openHarbour(page, harbour, `?node=${harbour.quay}`);
    await expect(canvas).toHaveAttribute("data-selected", "1");
    const sent = sentBatches(page);
    const inspect = page.getByRole("button", { name: en["canvas.inspector"] });
    if ((await inspect.getAttribute("aria-pressed")) !== "true") {
      await press(inspect);
    }
    const panel = page.getByRole(
      test.info().project.use.hasTouch === true ? "dialog" : "region",
      { name: "Quay" },
    );
    const section = panel.getByRole("region", { name: en["inspector.entry"] });
    const status = section.getByRole("status");
    await expect(status).toHaveText(en["inspector.entry_none"]);

    const makeEntry = section.getByRole("button", {
      name: en["canvas.entry.make_project"],
    });
    await press(makeEntry);
    await expect(status).toHaveText(en["inspector.entry_project"]);
    // The button pressed stays, unavailable, beside the one that clears it.
    await expect(makeEntry).toHaveAttribute("aria-disabled", "true");
    await expect(
      section.getByRole("button", { name: en["canvas.entry.clear_project"] }),
    ).not.toHaveAttribute("aria-disabled");
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toEqual([
      expect.objectContaining({
        type: "project.update_settings",
        payload: { entry: { board_id: harbour.board, node_id: harbour.quay } },
      }),
    ]);
    await press(
      section.getByRole("button", { name: en["canvas.entry.make_board"] }),
    );
    await expect(status).toHaveText(en["inspector.entry_both"]);
    expect(await violations(page)).toEqual([]);
    await expect
      .poll(() => entriesOf(page.request, harbour))
      .toEqual({
        board: harbour.quay,
        project: { board_id: harbour.board, node_id: harbour.quay },
      });
    await press(panel.getByRole("button", { name: en["panel.close"] }));
    await expect(panel).toBeHidden();
    await expect(
      quayItem(
        page,
        message("canvas.node.kind_entry_both", {
          kind: en["canvas.node.narration"],
        }),
      ),
    ).toBeVisible();

    // Both cleared, from the buttons beside those that made them.
    await press(inspect);
    await press(
      section.getByRole("button", { name: en["canvas.entry.clear_board"] }),
    );
    await expect(status).toHaveText(en["inspector.entry_project"]);
    await press(
      section.getByRole("button", { name: en["canvas.entry.clear_project"] }),
    );
    await expect(status).toHaveText(en["inspector.entry_none"]);
    await expect
      .poll(() => entriesOf(page.request, harbour))
      .toEqual({ board: undefined, project: {} });
    await press(panel.getByRole("button", { name: en["panel.close"] }));
    await expect(panel).toBeHidden();
    await expect(quayItem(page, en["canvas.node.narration"])).toBeVisible();
  });
});
