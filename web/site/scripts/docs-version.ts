// Archives the documentation of a release (PRD FR-PUB-06, plan note N116,
// src/versions.ts), as CONTRIBUTING.md's release steps run it at each minor
// release, and at a patch release whose documentation changed:
//
//   pnpm --filter @storycreep/site docs:version 1.2.0
//
// It builds the site as the release's build does, with
// STORYCREEP_SITE_VERSION set to the release, into a directory of its own
// under test-results/, and archives the build's documentation into
// docs-versions/<major>.<minor>/, replacing an archive of that version,
// which the repository then keeps, and every later build serves. Node runs
// this file as it is, without a build.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { links, VERSION_VARIABLE } from "../src/settings.ts";
import { ARCHIVES_VARIABLE, archiveDocs } from "../src/versions.ts";

const [release, ...rest] = process.argv.slice(2);
if (release === undefined || rest.length > 0) {
  console.error("usage: node scripts/docs-version.ts <release, as 1.2.0>");
  process.exit(2);
}

const site = fileURLToPath(new URL("..", import.meta.url));
// Under the site's own directory, as the build tests' builds are: Astro
// renames its converted images into the build, which fails across volumes.
const results = join(site, "test-results");
mkdirSync(results, { recursive: true });
const out = mkdtempSync(join(results, "docs-version-"));
// The build reads the archives of docs-versions, which the script checks
// and writes, whatever directory the environment names otherwise.
const env: NodeJS.ProcessEnv = { ...process.env, [VERSION_VARIABLE]: release };
delete env[ARCHIVES_VARIABLE];
try {
  const run = spawnSync(process.execPath, ["scripts/astro.ts", "build", out], {
    cwd: site,
    env,
    stdio: "inherit",
  });
  // process.exit would skip the finally, which removes the build.
  if (run.status !== 0) {
    console.error("the site's build failed, and nothing was archived");
    process.exitCode = 1;
  } else {
    const archive = archiveDocs(
      out,
      release,
      join(site, "docs-versions"),
      links().github,
    );
    console.log(
      `archived ${archive.pages.length} page(s) of the documentation of ${release} into docs-versions/${archive.version}`,
    );
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}
