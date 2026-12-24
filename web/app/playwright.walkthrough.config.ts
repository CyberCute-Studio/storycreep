// The documentation's walkthroughs, in a desktop browser: a clean host, an
// empty directory on a machine with Docker, reaches a first published
// snapshot by following the docs' page Getting started alone (PRD §12.1, exit
// criterion 5, plan item 118; walkthrough/walkthrough.spec.ts), and a running
// Godot scene by following the tutorial, Make your first game, alone (§12.2,
// plan item 138; walkthrough/tutorial.spec.ts), in the Godot editor that
// STORYCREEP_E2E_GODOT names, without which it is skipped, but fails in CI.
// Each starts the published docker-compose.yml itself, as the page says, so
// Playwright starts no server. CI's image job runs them, as `pnpm
// walkthrough`, on the image of the commit that it tests, which
// STORYCREEP_WALKTHROUGH_IMAGE names; without the variable, they run the
// published image that the docs run.

import { defineConfig, devices } from "@playwright/test";

// As the end-to-end tests do: Playwright has no Chromium of Windows on ARM64.
const channel =
  process.platform === "win32" && process.arch === "arm64"
    ? "msedge"
    : undefined;

export default defineConfig({
  testDir: "walkthrough",
  forbidOnly: process.env.CI !== undefined,
  // A second try is another clean host, as it makes a directory, and an
  // instance, of its own.
  retries: process.env.CI === undefined ? 0 : 1,
  workers: 1,
  reporter: process.env.CI === undefined ? "list" : [["list"], ["html"]],
  outputDir: "test-results/walkthrough",
  use: {
    ...devices["Desktop Chrome"],
    channel,
    trace: "retain-on-failure",
    // English, whatever the system's locale, which Playwright would
    // otherwise give the browser: the tests read the English catalog, and a
    // Czech system would show the app in Czech (PRD FR-I18N-03).
    locale: "en-US",
    screenshot: "only-on-failure",
    // A control that the page names and the app does not have fails the
    // walkthrough soon, rather than as the whole of it has taken too long.
    actionTimeout: 30_000,
    serviceWorkers: "block",
  },
});
