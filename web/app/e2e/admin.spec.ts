import type { Page } from "@playwright/test";
import { firstWorkspace } from "./content.ts";
import { owner } from "./environment.ts";
import {
  apiSignIn,
  atStart,
  en,
  expect,
  message,
  password,
  press,
  registerAccount,
  signIn,
  smallTargets,
  test,
  violations,
} from "./fixtures.ts";

// The instance-admin area (PRD FR-ADMIN-03, FR-JOBS-02, FR-AUTH-03), on the
// instance that Playwright starts, whose owner is an instance admin, and
// which sends no email: its pages, which an account that is no instance
// admin finds absent, the suspension of an account and of a workspace, and
// their lifting, the deletion of a workspace and its cancellation, and the
// link that resets a password, which only this area gives out. Each test
// acts on accounts that it registers itself, which the area's searches
// find among those of the other tests.

/** Signs the page in as the instance's owner, an instance admin, and opens the area. */
async function openArea(page: Page): Promise<void> {
  await signIn(page, owner.email, owner.password);
  await atStart(page, owner.name);
  await press(
    page.getByRole("banner").getByRole("link", { name: en["shell.admin"] }),
  );
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    en["admin_overview.title"],
  );
}

/** Opens the page of the area that its navigation's link label leads to. */
async function openPage(page: Page, label: string, title: string) {
  await press(
    page
      .getByRole("navigation", { name: en["admin.nav.label"] })
      .getByRole("link", { name: label, exact: true }),
  );
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
}

/**
 * Searches the list of the page for text, an address or a slug, and returns
 * its item that shows it whole, rather than within a longer one, as of
 * another test's account of the same name.
 */
async function search(page: Page, field: string, text: string, list: string) {
  await page.getByRole("searchbox", { name: field }).fill(text);
  await press(page.getByRole("button", { name: en["admin.search"] }));
  const item = page
    .getByRole("list", { name: list })
    .getByRole("listitem")
    .filter({ has: page.getByText(text, { exact: true }) });
  await expect(item).toHaveCount(1);
  return item;
}

/** Whether the tests run on the touch tablet, whose controls a finger presses. */
function onTablet(): boolean {
  return test.info().project.name === "tablet";
}

// Verifies: FR-ADMIN-03/AC1, NFR-A11Y-08
test("the area's pages, which an instance admin alone reaches, and which are absent for anyone else", async ({
  page,
}) => {
  const account = await registerAccount(page.request, "Nell Nonadmin");
  await signIn(page, account.email);
  await atStart(page, "Nell Nonadmin");
  await expect(
    page.getByRole("banner").getByRole("link", { name: en["shell.admin"] }),
  ).toHaveCount(0);
  for (const path of ["/app/admin", "/app/admin/users", "/app/admin/jobs"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      en["not_found.title"],
    );
  }
  const answer = await page.request.get("/api/v1/admin/overview");
  expect(answer.status()).toBe(403);
  expect(
    ((await answer.json()) as { error: { code: string } }).error.code,
  ).toBe("instance_admin_required");
  await press(page.getByRole("button", { name: en["shell.sign_out"] }));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    en["login.title"],
  );

  await openArea(page);
  // The instance has never been backed up (R13).
  await expect(
    page.getByText(en["admin_overview.backup_warning"]),
  ).toBeVisible();
  expect(await violations(page)).toEqual([]);
  if (onTablet()) {
    expect(await smallTargets(page)).toEqual([]);
  }
  await openPage(page, en["admin.nav.users"], en["admin_users.title"]);
  await expect(
    page
      .getByRole("list", { name: en["admin_users.list"] })
      .getByRole("listitem"),
  ).not.toHaveCount(0);
  expect(await violations(page)).toEqual([]);
  if (onTablet()) {
    expect(await smallTargets(page)).toEqual([]);
  }
  await openPage(
    page,
    en["admin.nav.workspaces"],
    en["admin_workspaces.title"],
  );
  expect(await violations(page)).toEqual([]);
  await openPage(page, en["admin.nav.jobs"], en["admin_jobs.title"]);
  expect(await violations(page)).toEqual([]);
  await openPage(page, en["admin.nav.configuration"], en["admin_config.title"]);
  await expect(
    page
      .getByRole("table", { name: en["admin_config.settings"] })
      .getByRole("rowheader", { name: "STORYCREEP_DATABASE_URL", exact: true }),
  ).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

// Verifies: NFR-A11Y-08
test("an instance admin suspends an account, which then cannot sign in, and lifts the suspension", async ({
  page,
  request,
}) => {
  const sue = await registerAccount(request, "Sue Suspended");
  await openArea(page);
  await openPage(page, en["admin.nav.users"], en["admin_users.title"]);
  const item = await search(
    page,
    en["admin_users.search"],
    sue.email,
    en["admin_users.list"],
  );
  await press(item.getByRole("button", { name: en["admin_users.suspend"] }));
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await press(
    dialog.getByRole("button", { name: en["admin_users.suspend_confirm"] }),
  );
  await expect(
    page.getByText(message("admin_users.suspended", { name: sue.name })),
  ).toBeVisible();
  await expect(
    item.getByRole("button", { name: en["admin_users.unsuspend"] }),
  ).toBeVisible();
  const login = () =>
    request.post("/api/v1/auth/login", {
      data: { email: sue.email, password },
    });
  expect((await login()).status()).toBe(401);

  await press(item.getByRole("button", { name: en["admin_users.unsuspend"] }));
  await expect(
    page.getByText(message("admin_users.unsuspended", { name: sue.name })),
  ).toBeVisible();
  expect((await login()).status()).toBe(200);
});

// Verifies: NFR-A11Y-08
test("an instance admin suspends a workspace, which its members then cannot reach, deletes it, and restores it", async ({
  page,
  request,
}) => {
  const wes = await registerAccount(request, "Wes Workspace");
  await apiSignIn(request, wes.email);
  const workspace = await firstWorkspace(request);
  const reach = async () =>
    (await request.get(`/api/v1/workspaces/${workspace.id}`)).status();
  expect(await reach()).toBe(200);

  await openArea(page);
  await openPage(
    page,
    en["admin.nav.workspaces"],
    en["admin_workspaces.title"],
  );
  const item = await search(
    page,
    en["admin_workspaces.search"],
    workspace.slug,
    en["admin_workspaces.list"],
  );
  await press(
    item.getByRole("button", { name: en["admin_workspaces.suspend"] }),
  );
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await press(
    dialog.getByRole("button", {
      name: en["admin_workspaces.suspend_confirm"],
    }),
  );
  await expect(
    page.getByText(
      message("admin_workspaces.suspended", { name: workspace.name }),
    ),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(await reach()).toBe(404);
  await press(
    item.getByRole("button", { name: en["admin_workspaces.unsuspend"] }),
  );
  await expect(
    page.getByText(
      message("admin_workspaces.unsuspended", { name: workspace.name }),
    ),
  ).toBeVisible();
  expect(await reach()).toBe(200);

  await press(
    item.getByRole("button", { name: en["admin_workspaces.delete"] }),
  );
  await expect(dialog).toBeVisible();
  await press(
    dialog.getByRole("button", { name: en["admin_workspaces.delete_confirm"] }),
  );
  await expect(
    page.getByText(
      message("admin_workspaces.deleted", { name: workspace.name }),
    ),
  ).toBeVisible();
  await expect(
    item.getByText(en["admin_workspaces.deleted_by_admin"]),
  ).toBeVisible();
  expect(await reach()).toBe(404);
  expect(await violations(page)).toEqual([]);
  await press(
    item.getByRole("button", { name: en["admin_workspaces.restore"] }),
  );
  await expect(
    page.getByText(
      message("admin_workspaces.restored", { name: workspace.name }),
    ),
  ).toBeVisible();
  expect(await reach()).toBe(200);
});

// Verifies: NFR-A11Y-08
test("an instance admin takes the link that resets an account's password, where the instance sends no email, which resets it", async ({
  page,
  request,
}) => {
  const rae = await registerAccount(request, "Rae Reset");
  await openArea(page);
  await openPage(page, en["admin.nav.users"], en["admin_users.title"]);
  await expect(page.getByText(en["admin_users.links_intro"])).toBeVisible();
  const item = await search(
    page,
    en["admin_users.search"],
    rae.email,
    en["admin_users.list"],
  );
  await press(item.getByRole("button", { name: en["admin_users.reset_link"] }));
  const dialog = page.getByRole("dialog", {
    name: message("admin_users.reset_title", { name: rae.name }),
  });
  await expect(dialog).toBeVisible();
  expect(await violations(page)).toEqual([]);
  const link = await dialog
    .getByLabel(en["admin_users.link"], { exact: true })
    .inputValue();
  expect(new URL(link).hash).toMatch(/^#token=/);
  await press(dialog.getByRole("button", { name: en["admin_users.done"] }));
  await expect(dialog).toBeHidden();

  const replacement = "a passphrase that the admin's link set";
  const reset = await request.post("/api/v1/auth/password-reset/confirm", {
    data: {
      token: new URL(link).hash.replace(/^#token=/, ""),
      new_password: replacement,
    },
  });
  expect(reset.status(), await reset.text()).toBeLessThan(300);
  await apiSignIn(request, rae.email, replacement);
});
