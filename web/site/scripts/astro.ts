// Runs Astro's build or development server, as package.json's scripts do,
// with Astro's telemetry off (astro.config.ts), through Astro's own API
// rather than its command, which would also tell of the telemetry that it
// does not send. A build writes to the directory that the server embeds,
// or to the one that its second argument names, as the tests' builds do
// (src/build.test.ts). Node runs this file as it is, without a build.

import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build, dev } from "astro";

process.env.ASTRO_TELEMETRY_DISABLED = "1";

/**
 * Astro's data store, where it keeps the pages of the content collections
 * as it rendered them, which it reuses while their files stay the same,
 * whatever the settings that they were rendered with: the documentation's
 * links follow the build's (src/settings.ts, src/repository-links.ts), so
 * a build renders them anew.
 */
const dataStore = fileURLToPath(
  new URL("../node_modules/.astro/data-store.json", import.meta.url),
);

const [command, outDir] = process.argv.slice(2);
if (command === "build") {
  rmSync(dataStore, { force: true });
  await build(outDir === undefined ? {} : { outDir });
} else if (command === "dev" && outDir === undefined) {
  await dev({});
} else {
  console.error("usage: node scripts/astro.ts build [outDir] | dev");
  process.exit(2);
}
