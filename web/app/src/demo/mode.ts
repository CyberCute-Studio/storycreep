// Whether the page is the demo sandbox (PRD FR-PUB-03, plan note N154): the
// editor on the sample project, at /demo, which no server knows of. The demo
// is the app as it is without a connection (FR-OFF-02, FR-OFF-03), on a
// store of its own, so what a page does offline is what the demo does; and
// the few modules that reach the server or the browser's storage themselves
// ask here first. The demo's entry (demo/main.ts) says so before any other
// module of the app loads, and it stays so for as long as the page does.

/** Whether the page is the demo. */
let demo = false;

/** What keeps the demo's small state, in place of the browser's storage, which the app's pages share, once the page has its demo. */
let demoStorage: Storage | undefined;

/** Makes the page the demo, until what it returns is called, as a test does at its end. */
export function runAsDemo(): () => void {
  demo = true;
  return () => {
    demo = false;
    demoStorage = undefined;
  };
}

/** Has storage keep the small state of the page's demo from now on. */
export function keepDemoIn(storage: Storage): void {
  demoStorage = storage;
}

/** Reports whether the page is the demo, which asks the server for nothing, is always offline, and writes no cookie. */
export function isDemo(): boolean {
  return demo;
}

/**
 * Returns what keeps the device's small state, as the board that it showed
 * last: the browser's local storage, or the demo's own storage on its page,
 * so that neither ever holds what the other wrote. It throws where the
 * browser refuses its storage, as window.localStorage does, and on the
 * demo's page before it has its own.
 */
export function deviceStorage(): Storage {
  if (!demo) {
    return window.localStorage;
  }
  if (demoStorage === undefined) {
    throw new Error("The demo has no storage yet.");
  }
  return demoStorage;
}
