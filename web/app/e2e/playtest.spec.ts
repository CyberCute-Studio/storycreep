import type { Page } from "@playwright/test";
import { newId } from "@storycreep/shared/ids";
import { makeProject, test } from "./boards.ts";
import { apply, signedIn } from "./content.ts";
import {
  en,
  expect,
  message,
  press,
  smallTargets,
  violations,
  watchPolicy,
} from "./fixtures.ts";
import { publish } from "./journeys.ts";

// Playtest links (PRD FR-PLAY-07, plan item 135, note N149), in the browser,
// against the server, on the desktop and the tablet: an editor makes a link
// with a password from the releases page; whoever holds it, in a browser
// without an account, plays the release with nothing of the API but the
// link's own two requests, and leaves feedback, which the project's comments
// show with the tester's name, and which the editor deletes; and the link,
// revoked, opens nothing more.

/** A rich text of one paragraph of text. */
function paragraph(text: string) {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

/** Returns the paths of the API that page asks for from now on, but for what the shell of every page reads. */
function requestsOf(page: Page): string[] {
  const shell = new Set([
    "/api/v1/instance",
    "/api/v1/auth/session",
    "/api/v1/version",
  ]);
  const asked: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/") && !shell.has(pathname)) {
      asked.push(pathname);
    }
  });
  return asked;
}

test.describe("a playtest link", () => {
  // Verifies: FR-PLAY-07/AC1, FR-PLAY-07/AC2
  test("plays a release without an account, takes feedback as a comment, and opens nothing once it is revoked", async ({
    page,
    browser,
    refused,
    extraHTTPHeaders,
  }) => {
    test.setTimeout(60_000);
    const session = await signedIn(page, "Author");
    const projectId = await makeProject(page.request, session, "Lighthouse");
    const boardId = newId("board");
    const elara = newId("component");
    const quay = newId("node");
    const tower = newId("node");
    const types = (await (
      await page.request.get(`/api/v1/projects/${projectId}/component-types`)
    ).json()) as { items: { id: string; key: string }[] };
    const element = (id: string, title: string, x: number, more: object) => ({
      type: "node.create",
      payload: {
        id,
        board_id: boardId,
        type: "element",
        title,
        position: { x, y: 0 },
        ...more,
      },
    });
    await apply(page.request, session, projectId, [
      { type: "board.create", payload: { id: boardId, name: "Harbour" } },
      {
        type: "component.create",
        payload: {
          id: elara,
          component_type_id: types.items.find((c) => c.key === "character")?.id,
          key: "elara",
          name: "Elara",
        },
      },
      element(quay, "The secret title", 0, {
        kind: "dialogue",
        speaker_component_id: elara,
        text: paragraph("The lamp is out again."),
      }),
      element(tower, "Tower", 400, {
        kind: "narration",
        is_ending: true,
        text: paragraph("The stairs go up into the dark."),
      }),
      {
        type: "connection.create",
        payload: {
          id: newId("connection"),
          from_node_id: quay,
          to_node_id: tower,
          label: paragraph("Climb the tower"),
        },
      },
      {
        type: "project.update_settings",
        payload: { entry: { board_id: boardId, node_id: quay } },
      },
    ]);
    await publish(page.request, session, projectId, "1.0.0", "For testers");

    // The author makes the link, whose URL the dialog shows once.
    await page.goto(`/app/projects/${projectId}/releases`);
    await expect(page.getByText(en["playtest.links.none"])).toBeVisible();
    await press(
      page.getByRole("button", {
        name: message("playtest.links.make_of", { version: "1.0.0" }),
      }),
    );
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    expect(await violations(page)).toEqual([]);
    expect(await smallTargets(page)).toEqual([]);
    await dialog
      .getByRole("textbox", { name: en["playtest.links.name"], exact: true })
      .fill("Friends");
    await dialog
      .getByRole("textbox", { name: en["playtest.links.password"] })
      .fill("short");
    await press(
      dialog.getByRole("button", { name: en["playtest.links.make_submit"] }),
    );
    // A refusal goes to the field that it is of.
    const password = dialog.getByRole("textbox", {
      name: en["playtest.links.password"],
    });
    await expect(password).toBeFocused();
    await expect(password).toHaveAttribute("aria-invalid", "true");
    await password.fill("open sesame");
    await press(
      dialog.getByRole("button", { name: en["playtest.links.make_submit"] }),
    );
    const link = dialog.getByRole("textbox", {
      name: en["playtest.links.url"],
      exact: true,
    });
    await expect(link).toHaveValue(/\/app\/playtest#token=prj_/);
    const url = await link.inputValue();
    expect(await violations(page)).toEqual([]);
    await press(
      dialog.getByRole("button", { name: en["playtest.links.done"] }),
    );
    const links = page.getByRole("list", { name: en["playtest.links.title"] });
    await expect(links.getByRole("listitem")).toHaveCount(1);
    await expect(links).toContainText("Friends · release 1.0.0");
    expect(await violations(page)).toEqual([]);
    expect(await smallTargets(page)).toEqual([]);

    // A tester, in a browser of their own, without an account.
    const { baseURL, trace: _trace, ...device } = test.info().project.use;
    const context = await browser.newContext({
      ...device,
      baseURL,
      extraHTTPHeaders,
      locale: "en-US",
      serviceWorkers: "block",
    });
    try {
      const tester = await context.newPage();
      await watchPolicy(tester, refused);
      const asked = requestsOf(tester);
      await tester.goto(url);
      const typed = tester.getByLabel(en["playtest.password"], { exact: true });
      await expect(typed).toBeVisible();
      expect(await violations(tester)).toEqual([]);
      await typed.fill("a guess of mine");
      await press(tester.getByRole("button", { name: en["playtest.open"] }));
      await expect(
        tester.getByText(en["playtest.error.password"]),
      ).toBeVisible();
      await typed.fill("open sesame");
      await press(tester.getByRole("button", { name: en["playtest.open"] }));
      await expect(tester.getByRole("heading", { level: 1 })).toHaveText(
        "Lighthouse",
      );
      const scene = tester.getByRole("region", { name: en["playtest.scene"] });
      await expect(scene).toContainText("Elara");
      await expect(scene).toContainText("The lamp is out again.");
      // The password's form is gone, and the scene has the focus.
      await expect(scene).toBeFocused();
      // What only the authors name things by is not shown.
      await expect(tester.getByText("The secret title")).toHaveCount(0);
      expect(await violations(tester)).toEqual([]);
      expect(await smallTargets(tester)).toEqual([]);

      await press(tester.getByRole("button", { name: "Climb the tower" }));
      await expect(scene).toContainText("The stairs go up into the dark.");
      await expect(scene).toContainText(en["playtest.ended"]);
      await expect(scene).toBeFocused();
      const text = tester.getByRole("textbox", {
        name: en["playtest.feedback_text"],
      });
      await text.fill("The ending is too short.\nI wanted to see the lamp.");
      await tester
        .getByRole("textbox", { name: en["playtest.your_name"] })
        .fill("Mira");
      await press(tester.getByRole("button", { name: en["playtest.send"] }));
      await expect(tester.getByText(en["playtest.sent"])).toBeVisible();
      await expect(text).toHaveValue("");
      expect(await violations(tester)).toEqual([]);

      // The project's comments show it, on the node that the tester was at.
      await page.goto(`/app/projects/${projectId}/comments`);
      const thread = page
        .getByRole("listitem")
        .filter({ hasText: "The ending is too short." });
      await expect(thread).toContainText(
        message("comments.named_tester_byline", { name: "Mira" }),
      );
      await expect(thread).toContainText(
        message("comments.playtest", { version: "1.0.0", link: "Friends" }),
      );
      await expect(thread.getByRole("link", { name: /Tower/ })).toBeVisible();
      await expect(
        thread.getByRole("button", { name: en["comments.edit"] }),
      ).toHaveCount(0);
      expect(await violations(page)).toEqual([]);
      await press(thread.getByRole("button", { name: en["comments.delete"] }));
      await expect(page.getByText(en["comments.deleted_status"])).toBeVisible();
      await expect(page.getByText("The ending is too short.")).toHaveCount(0);

      // Revoked, the link leaves no feedback, and opens nothing.
      await page.goto(`/app/projects/${projectId}/releases`);
      await press(
        links.getByRole("button", { name: en["playtest.links.revoke"] }),
      );
      const confirm = page.getByRole("alertdialog");
      await expect(confirm).toBeVisible();
      expect(await violations(page)).toEqual([]);
      await press(
        confirm.getByRole("button", { name: en["playtest.links.revoke"] }),
      );
      await expect(page.getByText(en["playtest.links.none"])).toBeVisible();
      await expect(
        page.getByText(message("playtest.links.revoked", { name: "Friends" })),
      ).toBeVisible();

      await text.fill("One more thing.");
      await press(tester.getByRole("button", { name: en["playtest.send"] }));
      await expect(
        tester.getByText(en["playtest.error.feedback_link"]),
      ).toBeVisible();
      await expect(text).toHaveValue("One more thing.");
      await tester.reload();
      await expect(tester.getByText(en["playtest.error.link"])).toBeVisible();
      await expect(tester.getByText("The lamp is out again.")).toHaveCount(0);
      // The page asked the API for the link's release and its feedback alone.
      expect(new Set(asked)).toEqual(
        new Set(["/api/v1/playtests/content", "/api/v1/playtests/feedback"]),
      );
    } finally {
      await context.close();
    }
  });
});
