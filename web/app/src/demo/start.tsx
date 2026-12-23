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
import { browserPresence, deleteLeftDemos } from "./presence";
import { DemoCard } from "./react";
import { readSample, type Sample } from "./sample";
import { type DemoStore, tabDemo } from "./store";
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
      window.history.replaceState(null, "", pathname);
      window.location.reload();
    },
    leave: () => {
      gone = true;
      window.location.assign(sitePage(i18n.language, "/"));
    },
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

  const tab = tabStorage();
  const presence = browserPresence();
  try {
    const store = await tabDemo(tab, presence);
    if (store.kept) {
      show(
        <Resume
          onResume={() => open(store)}
          onStartOver={async () => {
            await store.clear();
            page.restart();
          }}
        />,
      );
    } else {
      await store.seed(await sample());
      open(store);
    }
  } catch (error) {
    errorLog.record("error", error);
    show(<Failed />);
  }
  void deleteLeftDemos(() => presence, tab).catch(() => undefined);
}

/** What the demo's page shows after a reload: that the tab has its demo still, which the visitor resumes, or starts over (AC2). */
export function Resume({
  onResume,
  onStartOver,
}: {
  onResume: () => void;
  onStartOver: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [ending, setEnding] = useState(false);
  const [failed, setFailed] = useState(false);
  useDocumentTitle(t("demo.resume.title"));
  return (
    <DemoCard title={t("demo.resume.title")} body={t("demo.resume.body")}>
      <Button variant="primary" disabled={ending} onClick={onResume}>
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

/** What the demo's page shows where it could not make a demo, as in a browser that refuses to keep the site's data. */
export function Failed() {
  const { t, i18n } = useTranslation();
  useDocumentTitle(t("demo.failed.title"));
  return (
    <DemoCard title={t("demo.failed.title")} body={t("demo.failed.body")}>
      <Button variant="primary" onClick={() => window.location.reload()}>
        {t("demo.failed.retry")}
      </Button>
      <a href={sitePage(i18n.language, "/")} className={buttonClass()}>
        {t("demo.failed.leave")}
      </a>
    </DemoCard>
  );
}
