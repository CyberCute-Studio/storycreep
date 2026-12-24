// The app's router (PRD §10.6): TanStack Router, of the routes that the
// files of src/routes declare, from which its plugin generates
// routeTree.gen.ts, under /app, where the server serves the app.

import type { QueryClient } from "@tanstack/react-query";
import {
  createBrowserHistory,
  createHashHistory,
  createRouter,
  parseSearchWith,
} from "@tanstack/react-router";
import type { i18n as I18n } from "i18next";
import type { Demo } from "./demo/react";
import type { Documents } from "./document/documents";
import type { Realtime } from "./document/realtime";
import type { OfflineKeeper } from "./offline/keeper";
import type { AppShell } from "./pwa/worker";
import { routeTree } from "./routeTree.gen";
import { focusContentIfLost } from "./shell/focus";

/** What every route can read. */
export interface RouterContext {
  queryClient: QueryClient;
  /** The app's i18next instance, whose locale the root route resolves. */
  i18n: I18n;
  /**
   * Asks the server for the page's session now, and records what it says
   * as the page does once its tab is shown again (followSession), as once
   * a page has done what changes or ends the session in the server alone,
   * as a change of the password or a reset of one.
   */
  checkSession: () => Promise<void>;
  /**
   * The page's documents of projects (PRD §10.6), which a project's pages
   * read its content from, as its loaders do before they show.
   */
  documents: Documents;
  /**
   * The page's real-time channel (PRD FR-RT-01), which the shell listens to
   * the account's notifications on while the page is signed in
   * (FR-COMMENT-02), or none, as in a test that gives none.
   */
  realtime?: Realtime;
  /**
   * The page's side of the app's service worker, and of installing the app
   * (PRD FR-OFF-01), whose offer and notice of a new version the header
   * shows, or none, as in a test that gives none.
   */
  pwa?: AppShell;
  /**
   * The page's keeper of the projects that the device keeps offline (PRD
   * FR-OFF-02), whose switch a project's pages show, and whose storage panel
   * the account's screens, or none, as in a test that gives none.
   */
  offline?: OfflineKeeper;
  /**
   * The demo that the page is (PRD FR-PUB-03), whose banner the shell shows,
   * and which leaves out of the pages what needs an account, or none, on the
   * app's.
   */
  demo?: Demo;
}

/**
 * Reads each value of a page's address as the text that it spells, as a
 * search's query of 1e3, 1.50, null, [1], or {}, which the router's own
 * reading, JSON's, would take for 1000, 1.5, nothing, a list, or an
 * object, which the search's page would drop: only a value that the
 * router's links write as JSON for a string, quoted, as a query of 1e3 or
 * [1] that a link names, is read as JSON. No route of the app takes an
 * object or a list, which the router's links would write as JSON
 * unquoted, and which would be read as its text. True and false, and a
 * number as String writes it, as 42, the router reads as a boolean or a
 * number before (qss), whose text String gives back.
 */
export const parseSearch = parseSearchWith((value) =>
  value.startsWith('"') ? JSON.parse(value) : value,
);

/**
 * Returns the app's router: of the pages under /app, whose addresses are
 * the browser's own, but for the demo's, which are all pages of /demo, one
 * file, which a host of static files serves as the server does, and so are
 * in the address's fragment, as /demo#/projects/prj_…. The demo's keeps no
 * scroll positions, which the router keeps in the tab's session storage
 * under a key of its own, where the demo keeps nothing but under its own
 * (demo/store.ts).
 */
export function createAppRouter(context: RouterContext) {
  const demo = context.demo !== undefined;
  const router = createRouter({
    routeTree,
    basepath: demo ? "/" : "/app",
    history: demo ? createHashHistory() : createBrowserHistory(),
    context,
    parseSearch,
    scrollRestoration: !demo,
    // An error that the root route's error page could not show, as one of
    // that page itself, reaches the app's CrashBoundary, which shows the
    // error console, rather than the router's own boundary, whose page is in
    // English alone and has no console.
    disableGlobalCatchBoundary: true,
  });
  // Once a page is shown in place of another, as a link's or the error
  // page's retry, the page's content gets the focus that the control that
  // went with the other had. The first page that the tab shows, which has
  // no other before it, leaves the focus where the browser puts it, before
  // the skip link.
  router.subscribe("onRendered", ({ fromLocation }) => {
    if (fromLocation !== undefined) {
      focusContentIfLost(document);
    }
  });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
  interface StaticDataRouteOption {
    /**
     * Whether the page takes the window's width, as a board's page does for
     * its canvas, rather than the column of the layout that it is in, which
     * the layout reads of the pages under it.
     */
    wide?: boolean;
  }
}
