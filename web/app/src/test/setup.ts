import { cleanup, configure } from "@testing-library/react";
import { afterAll, afterEach, vi } from "vitest";

/**
 * How long a test's wait waits at most, Testing Library's and Vitest's
 * alike: a page's first render waits for its route's component, which the
 * router loads as a chunk of its own (autoCodeSplitting), as the test's
 * first import of it, and on a CI runner that runs every test file at once,
 * as Windows on ARM's, that takes more than the second that each library
 * waits by default, and has taken more than 5 s, though nothing is wrong;
 * and so may a wait on what a test's fake server, timers, and storage do.
 * A wait that passes is as quick as before. The tests' own limit is above it
 * (vite.config.ts).
 */
const waitTimeout = 10_000;

configure({ asyncUtilTimeout: waitTimeout });

// Vitest's own waits, vi.waitFor and vi.waitUntil, give up after a second
// unless their call says otherwise, which neither Testing Library's
// configuration nor the tests' limit changes, so they wait for waitTimeout
// instead, as the Testing Library's do. A call that gives a timeout of its
// own, as a number or in its options, keeps it.
const { waitFor, waitUntil } = vi;
/** Returns a wait's options, with waitTimeout unless they give a timeout. */
function waitOptions<O extends { timeout?: number }>(
  options: number | O | undefined,
): number | O {
  return typeof options === "number"
    ? options
    : ({ timeout: waitTimeout, ...options } as O);
}
vi.waitFor = ((callback, options) =>
  waitFor(callback, waitOptions(options))) as typeof vi.waitFor;
vi.waitUntil = ((callback, options) =>
  waitUntil(callback, waitOptions(options))) as typeof vi.waitUntil;

// jsdom draws no canvas, and says so on each call of getContext: a canvas
// has no context here, as in a browser without one, so that a board's
// canvas says that it cannot draw, quietly.
if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext = (() =>
    null) as typeof HTMLCanvasElement.prototype.getContext;
}

// Vitest's globals are off, so Testing Library cannot unmount the components
// of a test after it on its own. What a page kept in the browser's storage,
// as the workspace that it last showed, or in its cookies, as the board that
// it last showed, is the test's alone.
afterEach(() => {
  cleanup();
  // The tests of the lint rules run in Node, which has no window.
  if (typeof window !== "undefined") {
    window.localStorage.clear();
    window.sessionStorage.clear();
    for (const pair of document.cookie.split(";")) {
      const name = pair.split("=")[0].trim();
      if (name !== "") {
        // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API, and the app writes its cookie so.
        document.cookie = `${name}=; Path=/; Max-Age=0`;
      }
    }
  }
});

// TipTap destroys an editor a millisecond after its component is unmounted,
// in case React mounts it again, as in strict mode. The editor of a file's
// last test would be destroyed once the file's jsdom has gone, whose window
// it then misses, which fails the run though every test passed. The file
// waits for it: a timer of the same time, set after it, runs after it. It is
// the real one, which a test that faked the timers and kept them so has not
// replaced.
const realTimeout = globalThis.setTimeout;
afterAll(() => new Promise<void>((resolve) => realTimeout(resolve, 1)));
