// The app, as the demo runs it (PRD FR-PUB-03, plan note N154): the app's
// own router, pages, documents, and command queue, over the demo's database
// in place of the device's, on a page that is offline for as long as it is
// open (online), whose requests are none (api.ts), so that a change is kept
// in the demo's queue, as one made offline is, and never sent.

import type { QueryClient } from "@tanstack/react-query";
import type { i18n as I18n } from "i18next";
import { createQueryClient } from "../api";
import { Documents } from "../document/documents";
import type { ErrorLog } from "../errors/log";
import { copySource, openWait } from "../offline/db";
import { readsOf } from "../offline/keeper";
import { keepReads } from "../offline/kept";
import { deviceQueue, pageLocks } from "../offline/queue";
import { createAppRouter } from "../router";
import { keepDemoIn } from "./mode";
import { demoRules } from "./rules";
import type { DemoStore } from "./store";

/** What the page does once the demo has gone, or once the browser did not delete it. */
export interface DemoPage {
  /** Loads the demo's page anew, at its beginning. */
  restart: () => void;
  /** Leads to the public site. */
  leave: () => void;
  /** Loads the page anew, as a reload does, which offers to resume the demo. */
  reload: () => void;
}

/** What the page renders of the demo (App). */
export interface DemoApp {
  queryClient: QueryClient;
  documents: Documents;
  router: ReturnType<typeof createAppRouter>;
}

/** Returns the app over store, the tab's demo, which holds the sample project already. */
export function openDemo(
  store: DemoStore,
  { i18n, log, page }: { i18n: I18n; log: ErrorLog; page: DemoPage },
): DemoApp {
  keepDemoIn(store.storage);
  const queryClient = createQueryClient(log);
  const documents = new Documents({
    queryClient,
    log,
    storage: store.storage,
    copies: copySource(store.db, true),
    online: () => false,
    onConnection: () => () => {},
    // No server checks what the visitor changes, nor completes it.
    rules: demoRules(i18n.t),
    // The demo's database is its tab's alone, over plain HTTP too, so the
    // queue needs neither the browser's locks nor a channel to other tabs.
    queue: deviceQueue(store.db, {
      secure: true,
      locks: pageLocks(),
      storage: store.storage,
    }),
  });
  keepReads(queryClient, readsOf(store.db));
  /** Deletes the demo, once the documents have written what they were writing to it. */
  const end = async () => {
    documents.close();
    await documents.whenLetGo(openWait);
    await store.clear();
  };
  const router = createAppRouter({
    queryClient,
    i18n,
    checkSession: async () => {},
    documents,
    demo: {
      projectId: store.projectId,
      startOver: async () => {
        await end();
        page.restart();
      },
      leave: async () => {
        await end();
        page.leave();
      },
      reload: page.reload,
    },
  });
  return { queryClient, documents, router };
}
