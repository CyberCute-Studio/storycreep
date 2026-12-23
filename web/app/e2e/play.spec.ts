import type { Locator, Page } from "@playwright/test";
import { newId } from "@storycreep/shared/ids";
import { canvasOf, drawn, makeProject, test } from "./boards.ts";
import { apply, signedIn } from "./content.ts";
import {
  type ApiSession,
  en,
  expect,
  press,
  smallTargets,
  violations,
} from "./fixtures.ts";

// Play mode (PRD FR-PLAY-01, plan notes N78 and N79), in the browser,
// against the server: started from a board's canvas, its panel beside it on
// the desktop, or a sheet over it on the tablet, a choice that a jumper
// takes to another board's page, with the state that the flow had, and its
// stop; a value set in its inspector, which offers a hidden choice at
// once, the author view of that choice, and a step back; and a saved play
// state, which loads after the draft changed, with what it dropped (plan
// note N80); and a function of the game, declared on the project's page of
// them, whose calls play mode answers with the value that the author sets
// (PRD FR-EXPR-05, plan note N149).

/** A rich text of one paragraph of inline nodes. */
function paragraph(...content: unknown[]) {
  return { type: "doc", content: [{ type: "paragraph", content }] };
}

const text = (t: string) => ({ type: "text", text: t });

interface Story {
  session: ApiSession;
  projectId: string;
  harbour: string;
  elara: string;
  quay: string;
  gate: string;
  gold: string;
}

/**
 * Makes a project of the boards Harbour and Elara: Harbour's entry, Quay,
 * whose text shows gold and whose on-exit raises it, leads by the choice
 * Visit Elara to a jumper to Elara's entry, Meeting, an ending, whose text
 * shows gold too, and by the choice Pay the toll, of more than 5 gold, to
 * Gate, an ending of Harbour's.
 */
async function makeStory(page: Page, name: string): Promise<Story> {
  const session = await signedIn(page, name);
  const projectId = await makeProject(page.request, session, "Lighthouse");
  const harbour = newId("board");
  const elara = newId("board");
  const quay = newId("node");
  const jumper = newId("node");
  const meeting = newId("node");
  const gate = newId("node");
  const gold = newId("variable");
  const value = { type: "valueRef", attrs: { ref: gold } };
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
        text: paragraph(text("Gold "), value, text(".")),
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
        text: paragraph(text("You bring "), value, text(" gold.")),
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
      type: "node.create",
      payload: {
        id: gate,
        board_id: harbour,
        type: "element",
        kind: "narration",
        title: "Gate",
        position: { x: 400, y: 300 },
        is_ending: true,
        text: paragraph(text("The gate opens.")),
      },
    },
    {
      type: "connection.create",
      payload: {
        id: newId("connection"),
        from_node_id: quay,
        to_node_id: jumper,
        label: paragraph(text("Visit Elara")),
      },
    },
    {
      type: "connection.create",
      payload: {
        id: newId("connection"),
        from_node_id: quay,
        to_node_id: gate,
        label: paragraph(text("Pay the toll")),
        condition: "gold > 5",
      },
    },
    { type: "board.set_entry_node", payload: { id: harbour, node_id: quay } },
    { type: "board.set_entry_node", payload: { id: elara, node_id: meeting } },
  ]);
  return { session, projectId, harbour, elara, quay, gate, gold };
}

/** Play's panel: a region beside the canvas on the desktop, and a sheet over it on the tablet. */
function playOf(page: Page): Locator {
  return page.getByRole(
    test.info().project.use.hasTouch === true ? "dialog" : "region",
    { name: en["play.title"] },
  );
}

test.describe("play mode", () => {
  // Verifies: FR-PLAY-01/AC3, FR-EDIT-05/AC3
  test("plays a board from its entry node, follows a jumper to the other board's page with the state, and stops", async ({
    page,
  }) => {
    const story = await makeStory(page, "Player");
    await page.goto(`/app/projects/${story.projectId}/boards/${story.harbour}`);
    const canvas = canvasOf(page, "Harbour");
    await drawn(canvas);
    // From the palette, which the header's Commands opens to a finger, and
    // Ctrl or Cmd with K to the keys.
    await press(page.getByRole("button", { name: en["shell.commands"] }));
    const palette = page.getByRole("dialog", { name: en["palette.title"] });
    await expect(palette).toBeVisible();
    await press(
      palette.getByRole("option", { name: en["command.play.start"] }),
    );
    const play = playOf(page);
    await expect(play.getByText("Gold 0.")).toBeVisible();
    expect(await violations(page)).toEqual([]);
    expect(await smallTargets(page)).toEqual([]);

    await press(play.getByRole("button", { name: "Visit Elara" }));
    await expect(page).toHaveURL(
      new RegExp(`/projects/${story.projectId}/boards/${story.elara}$`),
    );
    await drawn(canvasOf(page, "Elara"));
    const there = playOf(page);
    await expect(there.getByText("You bring 1 gold.")).toBeVisible();
    await expect(
      there
        .getByRole("region", { name: en["play.current"] })
        .getByText(en["play.ended.ending"]),
    ).toBeVisible();
    // The page that the flow went to gives the node's heading the focus,
    // which the choice pressed had, as it went with the page that it was on.
    await expect(there.getByRole("heading", { name: "Meeting" })).toBeFocused();
    expect(await violations(page)).toEqual([]);

    await press(there.getByRole("button", { name: en["play.stop"] }));
    await expect(there).toBeHidden();
  });

  // Verifies: FR-PLAY-02/AC1, FR-PLAY-03/AC1, FR-PLAY-04/AC1
  test("sets a value in the inspector, which offers a hidden choice at once, explains the choice while it is hidden, and steps back", async ({
    page,
  }) => {
    const story = await makeStory(page, "Tester");
    await page.goto(`/app/projects/${story.projectId}/boards/${story.harbour}`);
    await drawn(canvasOf(page, "Harbour"));
    await press(page.getByRole("button", { name: en["shell.commands"] }));
    const palette = page.getByRole("dialog", { name: en["palette.title"] });
    await press(
      palette.getByRole("option", { name: en["command.play.start"] }),
    );
    const play = playOf(page);
    await expect(play.getByText("Gold 0.")).toBeVisible();
    const choices = play.getByRole("region", { name: en["play.choices"] });
    await expect(choices.getByRole("button")).toHaveText(["Visit Elara"]);

    await press(play.getByRole("checkbox", { name: en["play.hidden.toggle"] }));
    const hidden = play.getByRole("region", { name: "1 hidden choice" });
    await expect(hidden.getByText("Pay the toll")).toBeVisible();
    await expect(hidden.getByText("gold is 0")).toBeVisible();
    expect(await violations(page)).toEqual([]);
    expect(await smallTargets(page)).toEqual([]);

    const gold = play.getByRole("textbox", { name: "gold" });
    await gold.fill("9");
    await gold.press("Enter");
    await expect(play.getByText("Gold 9.")).toBeVisible();
    await expect(choices.getByRole("button")).toHaveText([
      "Visit Elara",
      "Pay the toll",
    ]);
    await expect(play.getByText(en["play.hidden.none"])).toBeVisible();

    await press(choices.getByRole("button", { name: "Pay the toll" }));
    await expect(play.getByText("The gate opens.")).toBeVisible();
    await expect(
      play
        .getByRole("region", { name: en["play.inspector.title"] })
        .getByRole("textbox", { name: "gold" }),
    ).toHaveValue("10");
    await press(play.getByRole("button", { name: en["play.step_back"] }));
    await expect(play.getByText("Gold 9.")).toBeVisible();
    await expect(gold).toHaveValue("9");
    await expect(play.getByRole("heading", { name: "Quay" })).toBeFocused();
    expect(await violations(page)).toEqual([]);
  });

  // Verifies: FR-PLAY-05/AC1, FR-PLAY-05/AC2
  test("saves the flow's state, and loads it, once the draft no longer has a variable of it, with what it dropped", async ({
    page,
  }) => {
    const story = await makeStory(page, "Saver");
    await page.goto(`/app/projects/${story.projectId}/boards/${story.harbour}`);
    await drawn(canvasOf(page, "Harbour"));
    await press(page.getByRole("button", { name: en["shell.commands"] }));
    const palette = page.getByRole("dialog", { name: en["palette.title"] });
    await press(
      palette.getByRole("option", { name: en["command.play.start"] }),
    );
    const play = playOf(page);
    await expect(play.getByText("Gold 0.")).toBeVisible();
    const gold = play.getByRole("textbox", { name: "gold" });
    await gold.fill("9");
    await gold.press("Enter");
    await expect(play.getByText("Gold 9.")).toBeVisible();
    const name = play.getByRole("textbox", { name: en["play.saved.name"] });
    await name.fill("Rich");
    await press(play.getByRole("button", { name: en["play.saved.save"] }));
    await expect(play.getByText("Saved “Rich”.")).toBeVisible();
    await expect(
      play.getByRole("button", { name: "Load “Rich”" }),
    ).toBeVisible();
    expect(await violations(page)).toEqual([]);
    // Filling the name's field scrolled the page, after which the canvas
    // lays its targets out again, a frame or more later on a loaded runner;
    // the targets are measured once it has. It scrolled the panel too, past
    // its choices, which it then shows none of, beside nothing (smallTargets).
    await expect.poll(() => smallTargets(page)).toEqual([]);

    // The variable goes, and play the draft as it is now.
    await apply(page.request, story.session, story.projectId, [
      { type: "variable.delete", payload: { id: story.gold, force: true } },
    ]);
    await expect(play.getByText(en["play.changed"])).toBeVisible();
    await press(play.getByRole("button", { name: en["play.restart"] }));
    await expect(play.getByRole("heading", { name: "Quay" })).toBeFocused();
    await press(play.getByRole("button", { name: "Load “Rich”" }));
    const report = play.getByRole("region", { name: en["play.saved.report"] });
    await expect(
      report.getByText(
        "gold is no longer a variable or a runtime attribute of the project, so its saved value was dropped.",
      ),
    ).toBeVisible();
    await expect(play.getByRole("heading", { name: "Quay" })).toBeFocused();
    expect(await violations(page)).toEqual([]);

    await press(play.getByRole("button", { name: "Delete “Rich”" }));
    await expect(
      play.getByText("Deleted “Rich”. Undo brings it back."),
    ).toBeVisible();
    await expect(play.getByText(en["play.saved.none_editable"])).toBeVisible();
  });

  // Verifies: FR-EXPR-05/AC2
  test("declares a function of the game, sets what its calls return, which a saved play state keeps, and loads it on another visit", async ({
    page,
  }) => {
    const story = await makeStory(page, "Host");
    await page.goto(`/app/projects/${story.projectId}/functions`);
    await expect(page.getByText(en["functions.empty"])).toBeVisible();
    await press(page.getByRole("button", { name: en["functions.new"] }));
    const dialog = page.getByRole("dialog", {
      name: en["functions.create_title"],
    });
    await dialog
      .getByRole("textbox", { name: en["functions.name"], exact: true })
      .fill("has_item");
    await press(
      dialog.getByRole("button", { name: en["functions.parameter_add"] }),
    );
    const parameter = dialog.getByRole("textbox", {
      name: "Name of parameter 1",
    });
    await expect(parameter).toBeFocused();
    await parameter.fill("item");
    expect(await violations(page)).toEqual([]);
    expect(await smallTargets(page)).toEqual([]);
    await press(dialog.getByRole("button", { name: en["functions.create"] }));
    await expect(
      page.getByText("Function has_item was saved.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: /^has_item\(/ }),
    ).toBeVisible();
    expect(await violations(page)).toEqual([]);
    expect(await smallTargets(page)).toEqual([]);

    // A way to the gate for whoever has the rope, beside the toll's.
    await apply(page.request, story.session, story.projectId, [
      {
        type: "connection.create",
        payload: {
          id: newId("connection"),
          from_node_id: story.quay,
          to_node_id: story.gate,
          label: paragraph(text("Climb the wall")),
          condition: 'has_item("rope")',
        },
      },
    ]);
    const start = async () => {
      await page.goto(
        `/app/projects/${story.projectId}/boards/${story.harbour}`,
      );
      await drawn(canvasOf(page, "Harbour"));
      await press(page.getByRole("button", { name: en["shell.commands"] }));
      await press(
        page
          .getByRole("dialog", { name: en["palette.title"] })
          .getByRole("option", { name: en["command.play.start"] }),
      );
    };
    await start();
    const play = playOf(page);
    const choices = play.getByRole("region", { name: en["play.choices"] });
    const stub = play.getByRole("checkbox", { name: "has_item()" });
    await expect(choices.getByRole("button")).toHaveText(["Visit Elara"]);
    await expect(stub).not.toBeChecked();
    await press(stub);
    await expect(choices.getByRole("button")).toHaveText([
      "Visit Elara",
      "Climb the wall",
    ]);
    expect(await violations(page)).toEqual([]);
    await play
      .getByRole("textbox", { name: en["play.saved.name"] })
      .fill("With the rope");
    await press(play.getByRole("button", { name: en["play.saved.save"] }));
    await expect(play.getByText("Saved “With the rope”.")).toBeVisible();

    await start();
    await expect(choices.getByRole("button")).toHaveText(["Visit Elara"]);
    await expect(stub).not.toBeChecked();
    await press(play.getByRole("button", { name: "Load “With the rope”" }));
    await expect(stub).toBeChecked();
    await expect(choices.getByRole("button")).toHaveText([
      "Visit Elara",
      "Climb the wall",
    ]);
  });
});
