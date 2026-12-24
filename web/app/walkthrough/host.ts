// The host of a documentation walkthrough, a clean one: an empty directory on
// a machine with Docker, in which the reader runs Storycreep by the docs' page
// Getting started, as the walkthroughs of that page and of the tutorial after
// it do (walkthrough.spec.ts, tutorial.spec.ts).

import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { Page } from "@playwright/test";
import { en, expect, test } from "../e2e/fixtures.ts";
import { pressButton } from "./app.ts";
import type { Section } from "./guide.ts";

/** The most that a command takes, as one that pulls the images, in ms: the test's own timeout cannot end one that hangs, since shell waits for it. */
const commandLimit = 10 * 60_000;

/** The reader's directory, a new one for each try. */
let dir = "";

/**
 * Runs the shell command that the docs give, in the reader's directory, as a
 * reader's shell does, and returns what it prints. The Compose project is
 * named after the directory, in place of the published file's name,
 * storycreep, so that the instance, which the walkthrough removes with its
 * volumes, is never one that this machine runs already.
 */
function shell(command: string): string {
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) => !/^(STORYCREEP|POSTGRES|COMPOSE|PG)/i.test(name),
      ),
    ),
    COMPOSE_PROJECT_NAME: basename(dir).toLowerCase(),
  };
  const run = spawnSync("sh", ["-c", command], {
    cwd: dir,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: commandLimit,
  });
  if (run.status !== 0) {
    throw new Error(
      `${command}: ${run.error?.message ?? `status ${run.status}`}\n${run.stdout}\n${run.stderr}`,
    );
  }
  return run.stdout;
}

/** Gives each test of the file a clean host, and removes its instance, with its volumes, once the test ends. */
export function cleanHost(): void {
  test.beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "storycreep-walkthrough-"));
  });

  // In a hook, whose errors Playwright reports beside the walkthrough's, and
  // which it runs once the walkthrough has taken too long, too.
  test.afterEach(async () => {
    // Playwright runs it too where the browser did not start, and so no
    // directory was made.
    if (dir === "") {
      return;
    }
    // Without .env, the last file that run makes, nothing was started, and
    // Compose would only add a failure of its own to the walkthrough's.
    const started = existsSync(join(dir, ".env"));
    try {
      if (started) {
        await test.info().attach("the services' logs", {
          body: shell("docker compose logs --no-color"),
        });
      }
    } finally {
      try {
        if (started) {
          shell("docker compose down --volumes --remove-orphans");
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
        // The next test's hook, of whichever file, finds none of this one's
        // where its own directory was not made.
        dir = "";
      }
    }
  });
}

/** Follows "Run Storycreep" of Getting started: the files, the password, the instance, and its setup. It returns when the instance was started. */
export async function run(docs: Section, page: Page): Promise<number> {
  // 1 and 2. The files, in a directory of their own, and the password.
  for (const name of ["docker-compose.yml", ".env.example"]) {
    const file = docs.downloads(name);
    expect(basename(file)).toBe(name);
    copyFileSync(file, join(dir, name));
  }
  expect(docs.tells("copy `.env.example` to `.env`")).toBe(true);
  expect(docs.tells("Set `POSTGRES_PASSWORD` in `.env`")).toBe(true);
  const password = shell(docs.runs("openssl rand -hex 32")).trim();
  const settings = readFileSync(join(dir, ".env.example"), "utf8");
  expect(settings).toMatch(/^POSTGRES_PASSWORD=$/m);
  // The one thing that the docs do not say: the image of the commit tested,
  // in place of the published one, which another commit's build may be.
  const image = process.env.STORYCREEP_WALKTHROUGH_IMAGE;
  writeFileSync(
    join(dir, ".env"),
    settings.replace(
      /^POSTGRES_PASSWORD=$/m,
      () => `POSTGRES_PASSWORD=${password}`,
    ) + (image ? `\nSTORYCREEP_IMAGE=${image}\n` : ""),
  );

  // 3 and 4. The instance, and its setup code.
  const started = Date.now();
  shell(docs.runs("docker compose up -d"));
  const ps = docs.runs("docker compose ps");
  await expect
    .poll(() => shell(ps).match(/\(healthy\)/g)?.length, {
      timeout: 5 * 60_000,
      intervals: [2_000],
    })
    .toBe(2);
  const logged = shell(docs.runs("docker compose logs app | grep setup_code"));
  const code = /"setup_code":"([^"]+)"/.exec(logged)?.[1] ?? "";
  expect(code).not.toBe("");

  // 5. First-run setup, in the browser.
  await page.goto(docs.opens());
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    docs.says("Set up Storycreep"),
  );
  expect(
    docs.tells(
      "your name, email address, and a password of at least 12 characters, twice",
    ),
  ).toBe(true);
  const secret = "a passphrase of a new reader";
  for (const [label, value] of [
    [docs.says("Setup code"), code],
    [en["auth.display_name"], "Nora Reader"],
    [en["auth.email"], "nora@example.com"],
    [en["auth.new_password"], secret],
    [en["auth.confirm_password"], secret],
    [docs.says("Workspace name"), "Nora's studio"],
  ]) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await pressButton(page, docs.says("Complete setup"));
  await expect(
    page.getByRole("banner").getByRole("link", { name: "Nora Reader" }),
  ).toBeVisible();
  expect(docs.left()).toEqual([]);
  return started;
}
