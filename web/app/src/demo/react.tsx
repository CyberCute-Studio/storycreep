// What the app's pages show on the demo's page alone (PRD FR-PUB-03, plan
// note N154): the banner over every page, which says that nothing is saved,
// and offers to sign up, to host Storycreep, and to start over or to delete
// the demo; and the project's pages that need a server, which its navigation
// shows disabled, with why.

import { useRouter } from "@tanstack/react-router";
import { Dialog } from "radix-ui";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { boardPart } from "../document/doc";
import { useDocumentState, useProjectDocument } from "../document/react";
import { Button, buttonClass } from "../ui/Button";
import { DialogFrame } from "../ui/Dialog";
import { Alert } from "../ui/Page";
import { signUpURL, sitePage } from "./links";

/** What the demo's pages do with the demo itself. */
export interface Demo {
  /** The ID of the demo's project, the only one. */
  projectId: string;
  /** Deletes the demo, and starts another, at its beginning; it rejects where the browser could not delete it. */
  startOver: () => Promise<void>;
  /** Deletes the demo, and leads to the public site; it rejects where the browser could not delete it. */
  leave: () => Promise<void>;
  /** Loads the page anew, once the demo was not deleted, whose documents the page has closed by then. */
  reload: () => void;
}

/** Returns the page's demo, or undefined on a page of the app's. */
export function useDemo(): Demo | undefined {
  return useRouter().options.context.demo;
}

/** The banner of the demo, which every page of it shows at its top, for as long as the page does. */
export function DemoBanner({ demo }: { demo: Demo }) {
  const { t, i18n } = useTranslation();
  return (
    <section
      aria-label={t("demo.banner.label")}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-2"
    >
      <p className="min-w-0 flex-1 basis-72">
        <strong>{t("demo.banner.title")}</strong> {t("demo.banner.body")}
      </p>
      <div className="flex flex-wrap gap-2">
        <a href={signUpURL} className={buttonClass("primary")}>
          {t("demo.banner.sign_up")}
        </a>
        <a
          href={sitePage(i18n.language, "/self-hosting")}
          className={buttonClass()}
        >
          {t("demo.banner.self_host")}
        </a>
        <EndDemo demo={demo} />
      </div>
    </section>
  );
}

/** The button that opens the dialog that starts the demo over, or deletes it and leaves, each of which takes what the visitor made with it. */
function EndDemo({ demo }: { demo: Demo }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [ending, setEnding] = useState(false);
  const [failed, setFailed] = useState(false);
  const end = (how: () => Promise<void>) => {
    setEnding(true);
    setFailed(false);
    // The page goes once the demo has, so the buttons stay disabled.
    how().catch(() => {
      setEnding(false);
      setFailed(true);
    });
  };
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (ending) {
          return;
        }
        if (failed) {
          // The page has let go of the demo, which the tab has still.
          demo.reload();
          return;
        }
        setOpen(next);
      }}
    >
      <Dialog.Trigger asChild>
        <Button aria-haspopup="dialog">{t("demo.end.open")}</Button>
      </Dialog.Trigger>
      <DialogFrame
        title={t("demo.end.title")}
        description={t("demo.end.body")}
        closesOutside={!ending}
      >
        <Alert message={failed ? t("demo.end.failed") : undefined} />
        <div className="flex flex-wrap justify-end gap-2">
          <Dialog.Close asChild>
            <Button disabled={ending}>{t("demo.end.cancel")}</Button>
          </Dialog.Close>
          <Button
            variant="danger"
            disabled={ending}
            onClick={() => end(demo.leave)}
          >
            {t("demo.end.leave")}
          </Button>
          <Button
            variant="primary"
            disabled={ending}
            onClick={() => end(demo.startOver)}
          >
            {t("demo.end.start_over")}
          </Button>
        </div>
      </DialogFrame>
    </Dialog.Root>
  );
}

/** The ID of the note that says why the navigation's disabled pages are. */
const serverPagesNote = "demo-server-pages";

/**
 * An entry of a project's navigation on the demo's page, of a page that
 * reads the server: its name, as a link that leads nowhere, and says that
 * it is disabled, looks so, and is described by the note under the
 * navigation (ServerPagesNote).
 */
export function ServerPage({ children }: { children: ReactNode }) {
  return (
    // A disabled link takes no focus, as a disabled button takes none; the
    // note that says why is a text of the page.
    // biome-ignore lint/a11y/useFocusableInteractive: as above.
    // biome-ignore lint/a11y/useSemanticElements: an a without an address is no link.
    <span
      role="link"
      aria-disabled="true"
      aria-describedby={serverPagesNote}
      className="flex min-h-11 cursor-not-allowed items-center rounded-md px-2 text-fg-muted line-through decoration-1"
    >
      {children}
    </span>
  );
}

/** The note under a project's navigation on the demo's page, of which of its pages need a server, and why they are disabled. */
export function ServerPagesNote() {
  const { t } = useTranslation();
  return (
    <p id={serverPagesNote} className="text-sm text-fg-muted">
      {t("demo.server_pages")}
    </p>
  );
}

/**
 * Has the project's document hold the content of each board that the
 * visitor made, which it otherwise does only once the board's page, or one
 * that analyses the project, asks for it: the demo's rules look in the
 * whole of the project for what uses a variable or a component that is
 * deleted (demo/rules.ts), and the dialog that deletes a board for the
 * jumpers to it, and neither can read anything first. No server has such a
 * board, so nothing is read for it (ProjectDocument.madeUnanswered). It
 * shows nothing.
 */
export function MadeBoards({ projectId }: { projectId: string }) {
  const doc = useProjectDocument(projectId);
  const boards = useDocumentState(doc, (state) => state.view.boards);
  useEffect(() => {
    for (const id of boards.keys()) {
      const part = boardPart(id);
      if (!doc.holds(part) && doc.madeUnanswered(part)) {
        void doc.load(part).catch(() => undefined);
      }
    }
  }, [doc, boards]);
  return null;
}

/** The frame of what the demo's page shows before the app: a heading, a text, and what to do. */
export function DemoCard({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children: ReactNode;
}) {
  const heading = useId();
  return (
    <main
      aria-labelledby={heading}
      className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-4 px-4 py-8"
    >
      <h1 id={heading} className="text-2xl font-semibold">
        {title}
      </h1>
      <p>{body}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </main>
  );
}
