// The screenshots of the tool that the public site shows
// (screenshots/site.shots.ts), which pnpm screenshots takes anew, in a
// desktop browser, of the server of the end-to-end tests, which it starts
// as playwright.config.ts does, without the peer, on the database of
// e2e/environment.ts.

import { defineConfig, devices } from "@playwright/test";
import { baseURL } from "./e2e/environment.ts";

// Playwright has no build of Chromium for Windows on ARM64, where the
// screenshots are taken in Edge (playwright.config.ts).
const channel =
  process.platform === "win32" && process.arch === "arm64"
    ? "msedge"
    : undefined;

export default defineConfig({
  testDir: "screenshots",
  testMatch: "*.shots.ts",
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    channel,
    baseURL,
    // English, whatever the system's locale, which Playwright would
    // otherwise give the browser: the tests read the English catalog, and a
    // Czech system would show the app in Czech (PRD FR-I18N-03).
    locale: "en-US",
    serviceWorkers: "block",
  },
  webServer: {
    command: "node e2e/server.ts",
    url: `${baseURL}/readyz`,
    timeout: 300_000,
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
  },
});
