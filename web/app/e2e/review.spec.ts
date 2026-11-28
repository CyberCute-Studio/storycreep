import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { newId } from "@storycreep/shared/ids";
import { makeProject } from "./boards.ts";
import { apply, signedIn } from "./content.ts";
import { baseURL } from "./environment.ts";
import { en, expect, message, press, test, violations } from "./fixtures.ts";

// The review queue of the changes made offline (PRD FR-OFF-04, plan note
// N99), in the browser, against the server: two boards renamed while the
// browser is offline, one of which another session renames meanwhile; once
// online, the rename of the other reaches the server silently, in the same
// request, and the conflicting one waits in the sync panel's review queue,
// with both names, until the user keeps theirs, which the server then has,
// sent anew with commands that supersede the refused ones.

test.use({ serviceWorkers: "allow" });

/** The sync indicator, once it says text. */
function indicator(page: Page, text: string) {
  return page.getByRole("button", { name: text, exact: true });
}

/** Renames the board named from to to, through its row of the tree of the project's boards. */
async function renameBoard(page: Page, from: string, to: string) {
  await press(
    page.getByRole("button", {
      name: message("boards.actions", { name: from }),
    }),
  );
  await press(
    page.getByRole("menu").getByRole("menuitem", { name: en["boards.rename"] }),
  );
  const rename = page.getByRole("dialog");
  await rename.getByLabel(en["boards.new_name"], { exact: true }).fill(to);
  await press(rename.getByRole("button", { name: en["boards.rename_submit"] }));
  await expect(rename).toBeHidden();
}

/** Returns the names of the boards of projectId, as the server lists them. */
async function serverBoards(page: Page, projectId: string): Promise<string[]> {
  const res = await page.request.get(`/api/v1/projects/${projectId}/boards`);
  expect(res.status(), await res.text()).toBe(200);
  const body = (await res.json()) as { items: { name: string }[] };
  return body.items.map((b) => b.name).sort();
}

test.describe("the review queue", () => {
  // Verifies: FR-OFF-04/AC1, FR-OFF-04/AC2
  test("applies an offline change that collides with nothing silently, and keeps another's conflicting change once the user keeps mine", async ({
    page,
    context,
    playwright,
  }) => {
    const session = await signedIn(page, "Rhea Review");
    const projectId = await makeProject(page.request, session, "Harbour");
    const pier = newId("board");
    await apply(page.request, session, projectId, [
      { type: "board.create", payload: { id: newId("board"), name: "Quay" } },
      { type: "board.create", payload: { id: pier, name: "Pier" } },
    ]);
    await page.goto(`/app/projects/${projectId}`);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect(page.getByText(/^On this device/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(indicator(page, en["sync.state.synced"])).toBeVisible();

    await context.setOffline(true);
    await expect(indicator(page, "Offline")).toBeVisible();
    await renameBoard(page, "Quay", "Wharf");
    await renameBoard(page, "Pier", "Jetty");
    await expect(
      indicator(page, "Offline, 2 changes on this device"),
    ).toBeVisible();
    // Another session renames Pier meanwhile, over the account's cookie,
    // from a client that the browser's being offline does not reach.
    const other = await playwright.request.newContext({
      baseURL,
      storageState: await context.storageState(),
    });
    const renamed = await other.post(`/api/v1/projects/${projectId}/commands`, {
      headers: { "X-CSRF-Token": session.csrf },
      data: {
        commands: [
          {
            command_id: randomUUID(),
            type: "board.rename",
            payload: { id: pier, name: "Slip" },
          },
        ],
      },
    });
    expect(renamed.status(), await renamed.text()).toBe(200);
    await other.dispose();

    const sent: { batches?: unknown[]; commands?: unknown[] }[] = [];
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        request.url().endsWith(`/api/v1/projects/${projectId}/commands`)
      ) {
        sent.push(request.postDataJSON());
      }
    });
    await context.setOffline(false);
    await expect(indicator(page, "1 change needs review")).toBeVisible({
      timeout: 30_000,
    });
    // Both went in one request, in which the rename of Quay applied.
    expect(sent[0]?.batches).toHaveLength(2);
    expect(await serverBoards(page, projectId)).toEqual(["Slip", "Wharf"]);
    await expect(page.getByRole("link", { name: "Jetty" })).toBeVisible();

    await press(indicator(page, "1 change needs review"));
    const panel = page.getByRole("dialog", { name: en["sync.panel.title"] });
    const review = panel.getByRole("region", {
      name: en["sync.panel.review_title"],
    });
    const row = review.getByRole("row", { name: /name/ });
    await expect(row.getByText("Jetty")).toBeVisible();
    await expect(row.getByText("Slip")).toBeVisible();
    // Side by side, every field of both versions (NFR-A11Y-08).
    await press(
      review.getByRole("button", { name: en["review.side_by_side"] }),
    );
    await expect(review.getByRole("row", { name: /slug/ })).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await press(review.getByRole("button", { name: en["review.choice.mine"] }));
    await expect(panel.getByText(en["sync.panel.synced"])).toBeVisible({
      timeout: 30_000,
    });
    expect(await serverBoards(page, projectId)).toEqual(["Jetty", "Wharf"]);
    const kept = sent.at(-1)?.commands as
      | { command_id: string; supersedes?: string }[]
      | undefined;
    const first = (sent[0]?.batches ?? []) as {
      commands: { command_id: string }[];
    }[];
    const refused = first[1]?.commands[0];
    expect(kept?.[0]?.supersedes).toBe(refused?.command_id);
    expect(kept?.[0]?.command_id).not.toBe(refused?.command_id);
  });
});
