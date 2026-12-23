import type { Locator, Page } from "@playwright/test";
import { newId } from "@storycreep/shared/ids";
import { canvasOf, drawn, makeProject, test } from "./boards.ts";
import { apply, signedIn } from "./content.ts";
import { en, expect, press, smallTargets, violations } from "./fixtures.ts";

// "Why is this gated?" (PRD FR-DEP-05, plan note N149), in the browser,
// against the server: a node's inspector, beside the canvas on the desktop,
// or a sheet over it on the tablet, says what must hold along a path to it,
// and what writes it, which the page reads the project's other boards for;
// and which condition can never hold, or that no path leads there.

/** A rich text of one paragraph of text. */
function paragraph(text: string) {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

/** The inspector's section that explains the node that the canvas shows selected. */
function whyOf(page: Page): Locator {
  return page.getByRole("region", { name: en["gating.title"] });
}

/** Has the inspector explain the node of title on the board of boardId, and returns its section. */
async function explained(
  page: Page,
  at: { projectId: string; boardId: string; board: string; node: string },
): Promise<Locator> {
  await page.goto(
    `/app/projects/${at.projectId}/boards/${at.boardId}?node=${at.node}`,
  );
  const canvas = canvasOf(page, at.board);
  await drawn(canvas);
  await expect(canvas).toHaveAttribute("data-selected", "1");
  // The link opens the inspector docked beside the canvas, but no sheet.
  const inspect = page.getByRole("button", {
    name: en["canvas.inspector"],
    exact: true,
    includeHidden: true,
  });
  if ((await inspect.getAttribute("aria-pressed")) !== "true") {
    await press(inspect);
  }
  const why = whyOf(page);
  await press(why.getByRole("button", { name: en["gating.show"] }));
  return why;
}

test.describe("why a node is gated", () => {
  // Verifies: FR-DEP-05/AC1, FR-DEP-05/AC2
  test("lists the conditions along a path and what writes what they read, and names the condition that can never hold, or that no path leads there", async ({
    page,
  }) => {
    // The desktop's controls that the inspector leaves beside the canvas
    // are a mouse's.
    const touch = test.info().project.use.hasTouch === true;
    const session = await signedIn(page, "Designer");
    const projectId = await makeProject(page.request, session, "Lighthouse");
    const harbour = newId("board");
    const market = newId("board");
    const met = newId("variable");
    const gold = newId("variable");
    const [quay, gate, vault, cellar, stall] = Array.from({ length: 5 }, () =>
      newId("node"),
    );
    const element = (
      id: string,
      boardId: string,
      title: string,
      place: number,
      extra: Record<string, unknown> = {},
    ) => ({
      type: "node.create",
      payload: {
        id,
        board_id: boardId,
        type: "element",
        kind: "narration",
        title,
        position: { x: place * 400, y: 0 },
        text: paragraph(`At the ${title}.`),
        ...extra,
      },
    });
    const choice = (from: string, to: string, extra: object) => ({
      type: "connection.create",
      payload: {
        id: newId("connection"),
        from_node_id: from,
        to_node_id: to,
        ...extra,
      },
    });
    await apply(page.request, session, projectId, [
      { type: "board.create", payload: { id: harbour, name: "Harbour" } },
      { type: "board.create", payload: { id: market, name: "Market" } },
      {
        type: "variable.create",
        payload: { id: met, key: "met_elara", type: "bool", scope: "global" },
      },
      {
        type: "variable.create",
        payload: { id: gold, key: "gold", type: "int", scope: "global" },
      },
      element(quay, harbour, "Quay", 0),
      element(gate, harbour, "Gate", 1),
      element(vault, harbour, "Vault", 2),
      element(cellar, harbour, "Cellar", 3),
      element(stall, market, "Stall", 0, { on_enter: "met_elara = true" }),
      choice(quay, gate, {
        label: paragraph("Call for Elara"),
        condition: "met_elara",
      }),
      choice(gate, vault, {
        label: paragraph("Pay the toll"),
        condition: "gold > 5",
      }),
      { type: "board.set_entry_node", payload: { id: harbour, node_id: quay } },
      {
        type: "board.set_entry_node",
        payload: { id: market, node_id: stall },
      },
    ]);
    const at = { projectId, boardId: harbour, board: "Harbour" };

    // The page reads the project's other board for the script of the stall.
    let why = await explained(page, { ...at, node: gate });
    await expect(why.getByRole("status")).toHaveText(
      "The flow can reach this node once the condition below holds.",
    );
    const conditions = why.getByRole("list", { name: en["gating.conditions"] });
    await expect(conditions).toContainText("choice “Call for Elara”");
    await expect(conditions).toContainText("met_elara is true");
    const site = why.getByRole("link", {
      name: "The on-enter script of Stall",
    });
    await expect(site).toBeVisible();
    expect(await violations(page)).toEqual([]);
    if (touch) {
      expect(await smallTargets(page)).toEqual([]);
    }

    // Nothing writes gold, so that no path to the vault is ever open.
    why = await explained(page, { ...at, node: vault });
    await expect(why.getByRole("status")).toHaveText(en["gating.blocked_node"]);
    const blocked = why
      .getByRole("list", { name: en["gating.conditions"] })
      .getByRole("listitem")
      .filter({ hasText: en["gating.never"] });
    await expect(blocked.first()).toContainText("gold is more than 5");
    await expect(blocked.first()).not.toContainText("met_elara");
    await expect(why).toContainText(
      "No script that compiles writes it, so it stays 0 unless the game sets it.",
    );
    expect(await violations(page)).toEqual([]);
    if (touch) {
      expect(await smallTargets(page)).toEqual([]);
    }

    why = await explained(page, { ...at, node: cellar });
    await expect(why.getByRole("status")).toHaveText(en["gating.none_node"]);

    // A site's link opens its node, on the canvas of its board.
    why = await explained(page, { ...at, node: gate });
    await press(
      why.getByRole("link", { name: "The on-enter script of Stall" }),
    );
    await expect(page).toHaveURL(
      new RegExp(`/boards/${market}\\?node=${stall}$`),
    );
    const there = canvasOf(page, "Market");
    await drawn(there);
    await expect(there).toHaveAttribute("data-selected", "1");
  });
});
