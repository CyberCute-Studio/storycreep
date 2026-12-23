// The demo's start (PRD FR-PUB-03, plan note N149), which its entry loads
// once it has said that the page is the demo (main.ts): the tab's demo, made
// of the sample project, or the one that the tab had before a reload, which
// it offers to resume, or to start over, and the app over it (openDemo).

import { NetworkError } from "@storycreep/shared/api";
import { onlineManager } from "@tanstack/react-query";
import { isNotFound, isRedirect } from "@tanstack/react-router";
import { setNonce } from "get-nonce";
import { type ReactNode, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider, useTranslation } from "react-i18next";
import archive from "../../../../server/internal/sample/the-lighthouse-keeper.zip?url&inline";
import { App } from "../App";
import { requestsIn } from "../api";
import { captureGlobalErrors, rootErrorOptions } from "../errors/capture";
import { errorLog } from "../errors/log";
import { createAppI18n } from "../i18n";
import { cspNonce } from "../nonce";
import { tabStorage } from "../storage";
import { Button, buttonClass } from "../ui/Button";
import { Alert } from "../ui/Page";
import { useDocumentTitle } from "../ui/title";
import { type DemoPage, openDemo } from "./app";
import { sitePage } from "./links";
import {
  browserPresence,
  deleteLeftDemos,
  demoOf,
  notesLeaving,
  wasLeft,
} from "./presence";
import { DemoCard } from "./react";
import { readSample, type Sample } from "./sample";
import { type DemoStore, forgetDemo, tabDemo } from "./store";
import { demoCatalogs } from "./words";

/** Returns the sample project, whose archive the script holds, so that the page fetches nothing but its own files. */
export function sample(): Promise<Sample> {
  const data = atob(archive.slice(archive.indexOf(",") + 1));
  return readSample(Uint8Array.from(data, (c) => c.charCodeAt(0)));
}

/** Shows the demo in container. */
export async function start(container: HTMLElement): Promise<void> {
  captureGlobalErrors(window, errorLog);
  const nonce = cspNonce(document);
  if (nonce !== undefined) {
    setNonce(nonce);
  }
  // The router reads the address's own query as part of each page's, whose
  // address is in the fragment, so one that a link to the demo has, as a
  // campaign's, goes, rather than be taken for a page's.
  const { pathname, search, hash } = window.location;
  if (search !== "") {
    window.history.replaceState(window.history.state, "", pathname + hash);
  }
  // The page is offline for good: the browser's own events, which would
  // have the queries that wait for a connection tried once it has one, are
  // not heard.
  onlineManager.setEventListener(() => undefined);
  onlineManager.setOnline(false);
  const i18n = createAppI18n(
    navigator.languages,
    document.documentElement,
    demoCatalogs(),
  );
  requestsIn(i18n);

  const root = createRoot(
    container,
    rootErrorOptions(
      errorLog,
      // A page that needs a server, as one that the address names, says so
      // (RouteError), and is no error of the demo's.
      (error) =>
        isNotFound(error) || isRedirect(error) || error instanceof NetworkError,
    ),
  );
  const show = (page: ReactNode) =>
    root.render(
      <StrictMode>
        <I18nextProvider i18n={i18n}>{page}</I18nextProvider>
      </StrictMode>,
    );

  // Once the demo has gone, a page of it that the browser brings back whole,
  // as by Back from the public site, starts another.
  let gone = false;
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && gone) {
      window.location.reload();
    }
  });
  const page: DemoPage = {
    restart: () => {
      gone = true;
      // Not by the history, whose changes the router follows, to a page of
      // the demo that has gone, for as long as the load takes. The address
      // without a fragment is another document's, which loads.
      window.location.replace(pathname);
    },
    leave: () => {
      gone = true;
      window.location.assign(sitePage(i18n.language, "/"));
    },
    reload: () => window.location.reload(),
  };
  const open = (store: DemoStore) => {
    const { queryClient, router } = openDemo(store, {
      i18n,
      log: errorLog,
      page,
    });
    root.render(
      <StrictMode>
        <App
          i18n={i18n}
          queryClient={queryClient}
          router={router}
          log={errorLog}
        />
      </StrictMode>,
    );
  };

  // A page that has nothing to show for a while, as it waits for the page
  // before it to let go of the demo (presence.ts), or for the browser to
  // open the database, says so, rather than stay blank.
  const slow = setTimeout(() => show(<Starting />), startWait);
  const tab = tabStorage();
  const presence = browserPresence(wasLeft(tab));
  notesLeaving(tab);
  // Whether the page is making a new demo, which it leaves nothing of where
  // it cannot, rather than reading the one that the tab has.
  let making = false;
  try {
    const store = await tabDemo(tab, presence);
    if (store.kept) {
      clearTimeout(slow);
      store.opened();
      show(
        <Resume
          onResume={() => open(store)}
          onReload={page.reload}
          onStartOver={async () => {
            await store.clear();
            page.restart();
          }}
        />,
      );
    } else {
      making = true;
      await store.seed(await sample());
      making = false;
      clearTimeout(slow);
      store.opened();
      open(store);
    }
  } catch (error) {
    clearTimeout(slow);
    errorLog.record("error", error);
    if (making) {
      forgetDemo(tab);
    }
    show(
      <Failed
        onStartOver={
          demoOf(tab) === undefined
            ? undefined
            : () => {
                forgetDemo(tab);
                page.restart();
              }
        }
      />,
    );
  }
  void deleteLeftDemos(() => presence, tab).catch(() => undefined);
}

/** How long, in milliseconds, the page may stay blank before it says that the demo starts, which a browser that is not busy does sooner. */
const startWait = 1_000;

/** What the demo's page shows while it waits for the browser longer than startWait. */
function Starting() {
  const { t } = useTranslation();
  useDocumentTitle(t("demo.starting.title"));
  return (
    <DemoCard title={t("demo.starting.title")} body={t("demo.starting.body")}>
      {null}
    </DemoCard>
  );
}

/** What the demo's page shows after a reload: that the tab has its demo still, which the visitor resumes, or starts over (AC2). */
export function Resume({
  onResume,
  onReload,
  onStartOver,
}: {
  onResume: () => void;
  /** Loads the page anew, which resumes a demo that the browser did not delete, as this page has let go of it by then. */
  onReload: () => void;
  onStartOver: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [ending, setEnding] = useState(false);
  const [failed, setFailed] = useState(false);
  useDocumentTitle(t("demo.resume.title"));
  return (
    <DemoCard title={t("demo.resume.title")} body={t("demo.resume.body")}>
      <Button
        variant="primary"
        disabled={ending}
        onClick={failed ? onReload : onResume}
      >
        {t("demo.resume.resume")}
      </Button>
      <Button
        disabled={ending}
        onClick={() => {
          setEnding(true);
          setFailed(false);
          onStartOver().catch(() => {
            setEnding(false);
            setFailed(true);
          });
        }}
      >
        {t("demo.resume.start_over")}
      </Button>
      <Alert message={failed ? t("demo.end.failed") : undefined} />
    </DemoCard>
  );
}

/**
 * What the demo's page shows where it could not make a demo, as in a browser
 * that refuses to keep the site's data, or could not read the one that the
 * tab has, which onStartOver, set then, has the tab let go of.
 */
export function Failed({ onStartOver }: { onStartOver?: () => void }) {
  const { t, i18n } = useTranslation();
  useDocumentTitle(t("demo.failed.title"));
  return (
    <DemoCard
      title={t("demo.failed.title")}
      body={
        onStartOver === undefined
          ? t("demo.failed.body")
          : t("demo.failed.kept_body")
      }
    >
      <Button variant="primary" onClick={() => window.location.reload()}>
        {t("demo.failed.retry")}
      </Button>
      {onStartOver !== undefined && (
        <Button onClick={onStartOver}>{t("demo.failed.start_over")}</Button>
      )}
      <a href={sitePage(i18n.language, "/")} className={buttonClass()}>
        {t("demo.failed.leave")}
      </a>
    </DemoCard>
  );
}
