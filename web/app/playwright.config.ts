// The end-to-end tests (PRD §10.6, NFR-A11Y-08, NFR-Q-03): the app as the
// server serves it, in a desktop browser, which runs every test of e2e/, and
// on a touch tablet, which runs every one but those of J5 to J7 (projects,
// below). Playwright starts the server (e2e/server.ts) on a database of its
// own, on the PostgreSQL server of the development compose file
// (deploy/README.md), or the one that the STORYCREEP_E2E_DATABASE_*
// variables name, as CI's does (e2e/environment.ts).

import { defineConfig, devices } from "@playwright/test";
import { baseURL, peerURL } from "./e2e/environment.ts";

// Playwright has no build of Chromium for Windows on ARM64, whose x64 build
// would run emulated (PRD §9.9), so the tests run in Windows's own Edge
// there, which is Chromium too.
const channel =
  process.platform === "win32" && process.arch === "arm64"
    ? "msedge"
    : undefined;

/** J5 and J6, in Godot, which no device of the browser's changes, and so run once, with the desktop's. */
const godotJourney = /journey-godot\.spec\.ts$/;
/** J7, whose tablet is the offline profile's, rather than the tablet's own. */
const offlineJourney = /journey-offline\.spec\.ts$/;

export default defineConfig({
  testDir: "e2e",
  forbidOnly: process.env.CI !== undefined,
  retries: process.env.CI === undefined ? 0 : 1,
  reporter: process.env.CI === undefined ? "list" : [["list"], ["html"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    // English, whatever the system's locale, which Playwright would
    // otherwise give the browser: the tests read the English catalog, and a
    // Czech system would show the app in Czech (PRD FR-I18N-03).
    locale: "en-US",
    // The app's service worker would answer the app's pages from its cache,
    // and keep every file of the build in each test's context: the tests
    // check what the server answers, and e2e/pwa.spec.ts, which allows it,
    // checks the worker (PRD FR-OFF-01, plan note N95).
    serviceWorkers: "block",
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], channel },
    },
    {
      // The reference tablet is a mid-range Android tablet (PRD §9.1).
      name: "tablet",
      testIgnore: [offlineJourney, godotJourney],
      use: { ...devices["Galaxy Tab S9"], channel },
    },
    {
      // The offline profile (NFR-Q-03): the reference tablet with the app's
      // service worker, which the other tests block but where they ask for
      // it, and without a connection for as long as the journey says, as on
      // a flight.
      name: "offline",
      testMatch: offlineJourney,
      use: { ...devices["Galaxy Tab S9"], channel, serviceWorkers: "allow" },
    },
  ],
  // Playwright starts its servers one after another, each once the one
  // before it answers its url, and stops them the other way round: the
  // peer, a second process of the server's instance, on its database
  // (e2e/peer.ts), starts once the server has built the binaries and made
  // and migrated the database, and stops before the server drops it. One
  // peer for the run, rather than one that each test that needs it starts,
  // adds a process's connections to PostgreSQL once, not once a worker.
  webServer: [
    {
      command: "node e2e/server.ts",
      url: `${baseURL}/readyz`,
      // Building the server, and migrating a new database, take a while.
      timeout: 300_000,
      reuseExistingServer: false,
      // Without it, Playwright kills the server outright, and e2e/server.ts
      // could not remove its directory. Windows has no such signal, and there
      // Playwright kills it anyway, so the next run on the port reuses the
      // directory.
      gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
    },
    {
      command: "node e2e/peer.ts",
      url: `${peerURL}/readyz`,
      timeout: 120_000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
    },
  ],
});
