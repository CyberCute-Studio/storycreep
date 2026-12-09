import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

// A page's first render waits for its route's component, which the router
// loads as a chunk of its own (autoCodeSplitting), as the test's first
// import of it: on a CI runner that runs every test file at once, as
// Windows on ARM's, that takes more than Testing Library's second of a
// findBy, and has taken more than 5 s, though nothing is wrong. A wait that
// passes is as quick as before. The tests' own limit is above it (vite.config.ts).
configure({ asyncUtilTimeout: 10_000 });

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
