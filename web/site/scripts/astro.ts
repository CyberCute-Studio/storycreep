// Runs Astro's build or development server, as package.json's scripts do,
// with Astro's telemetry off (astro.config.ts), through Astro's own API
// rather than its command, which would also tell of the telemetry that it
// does not send. A build writes to the directory that the server embeds,
// or to the one that its second argument names, as the tests' builds do
// (src/build.test.ts). Node runs this file as it is, without a build.

import { build, dev } from "astro";

process.env.ASTRO_TELEMETRY_DISABLED = "1";

const [command, outDir] = process.argv.slice(2);
if (command === "build") {
  await build(outDir === undefined ? {} : { outDir });
} else if (command === "dev" && outDir === undefined) {
  await dev({});
} else {
  console.error("usage: node scripts/astro.ts build [outDir] | dev");
  process.exit(2);
}
