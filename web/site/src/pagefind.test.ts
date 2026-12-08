// The integration that writes the search's index (pagefind.ts): a build
// whose index fails leaves no site behind, as one that the site's check
// refuses does (astro.config.ts), so that no binary embeds a site without
// its index. build.test.ts checks the index of a whole build.

import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, test } from "vitest";
import { searchIndex } from "./pagefind";

/** The hook of the integration, as Astro calls it once the build is done. */
type BuildDone = (options: {
  dir: URL;
  logger: { info(message: string): void };
}) => Promise<void>;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("the search's index", () => {
  test("removes the build that it fails to index", async () => {
    const dir = mkdtempSync(join(tmpdir(), "storycreep-pagefind-"));
    dirs.push(dir);
    // A site without a page of the documentation, which Pagefind has
    // nothing of to index.
    writeFileSync(join(dir, "index.html"), "<!doctype html><main>home</main>");
    const done = searchIndex().hooks[
      "astro:build:done"
    ] as unknown as BuildDone;
    await expect(
      done({ dir: pathToFileURL(`${dir}/`), logger: { info: () => {} } }),
    ).rejects.toThrow(
      /no page of the documentation to index, and the site's build was removed/,
    );
    expect(existsSync(dir)).toBe(false);
  });
});
