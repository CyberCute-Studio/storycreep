// What the pages show while the browser has no connection (PRD FR-OFF-02,
// plan note N97): of the app's, the start page, which opens the board that
// the device showed last, a project's pages, and the storage panel, every
// other saying that it needs a connection (offlineRoutes); and, of a
// project's, a notice that the page is offline, and of the copy of the
// project that the device keeps, as of when, and, in place of a page that
// reads the server alone, as the search, the statistics, the releases, the
// comments, the trash, the access, and the settings, that it needs a
// connection. The boards, the variables, the components, and their types
// read the project's document, which the device's copy holds, and the
// validation and the dependency view analyse it themselves, as the server
// would (FR-OFF-05, offline/analysis.ts), where the page holds the whole
// project, as one that started from the copy does. Each leads to the
// storage panel, where the device keeps projects for the account, which
// leads to each, as nothing else that a page offline shows does, as the
// project list, which needs a connection.

import { formatDateTime } from "@storycreep/shared/i18n";
import { useTranslation } from "react-i18next";
import { useDemo } from "../demo/react";
import { useDocuments } from "../document/react";
import { TextLink } from "../ui/Page";
import { useOnline } from "./online";
import { useOffline } from "./react";

/**
 * The routes of the app that a page shows while the browser has no
 * connection, as the root route reads them before any page's loader: the
 * start page, which opens the board that the device showed last, or else
 * goes to the project list; a project's pages, which say themselves which
 * need a connection (offlinePages); and the storage panel. Every other, as
 * the project list, a workspace's pages, the account's other screens, and
 * the notifications, which read the server alone, says that it needs one.
 */
export const offlineRoutes: ReadonlySet<string> = new Set([
  "/",
  "/projects/$projectId",
  "/account/offline",
]);

/** The routes that the demo's page shows (PRD FR-PUB-03), which is offline for good: those above but the storage panel, which is of the projects that an account keeps on the device. */
export const demoRoutes: ReadonlySet<string> = new Set(
  [...offlineRoutes].filter((route) => route !== "/account/offline"),
);

/**
 * The routes of a project's pages that read its document, which the
 * device's copy holds, while the browser has no connection: those that read
 * it alone, and the validation and the dependency view, which analyse it
 * themselves then (offline/analysis.ts).
 */
export const offlinePages: ReadonlySet<string> = new Set([
  "/projects/$projectId/",
  "/projects/$projectId/boards/$boardId",
  "/projects/$projectId/variables",
  "/projects/$projectId/components",
  "/projects/$projectId/component-types",
  "/projects/$projectId/functions",
  "/projects/$projectId/validation",
  "/projects/$projectId/dependencies",
]);

/** The link to the storage panel, which lists the projects that the device keeps for the account, each a link to it, or nothing where it keeps none. */
function KeptLink() {
  const { t } = useTranslation();
  const kept = useOffline((s) => s.pins.size > 0);
  return kept ? (
    <TextLink to="/account/offline">{t("offline.kept_link")}</TextLink>
  ) : null;
}

/**
 * Reports whether the device keeps the changes that the user makes to a
 * project while the page cannot reach the server (PRD FR-OFF-03), as the
 * pages say: where the page keeps a queue, which it does not over plain
 * HTTP, the device can keep anything, and edits says that the user can
 * change the project, as an editor of one that is not archived, rather
 * than tell a viewer that changes that it cannot make are kept.
 */
export function useKeepsChanges(edits: boolean): boolean {
  const available = useOffline((s) => s.available === true);
  return useDocuments().keepsQueue && available && edits;
}

/**
 * The notice of a project's pages while the browser has no connection, of
 * the copy of projectId that the device keeps, if it keeps one, and of the
 * changes made meanwhile, where it keeps them, as edits says that the user
 * can make them (useKeepsChanges).
 */
export function OfflineNotice({
  projectId,
  edits,
}: {
  projectId: string;
  edits: boolean;
}) {
  const { t, i18n } = useTranslation();
  const copy = useOffline((s) => s.pins.get(projectId)?.copy);
  const keeps = useKeepsChanges(edits);
  return (
    <div role="status">
      <p className="rounded-md border border-border bg-surface px-4 py-3">
        {copy === undefined
          ? t("offline.notice.no_copy")
          : t("offline.notice.copy", {
              time: formatDateTime(i18n.language, new Date(copy.savedAt)),
            })}{" "}
        {keeps && <>{t("offline.notice.changes")} </>}
        <KeptLink />
      </p>
    </div>
  );
}

/** What a page that reads the server alone shows in its place while the browser has no connection, or on the demo's page, with the way back to its project. */
export function NeedsConnection() {
  const { t } = useTranslation();
  const demo = useDemo();
  return (
    <div className="space-y-2">
      <h1 className="text-2xl font-semibold">
        {t("offline.needs_connection.title")}
      </h1>
      <p>{t("offline.needs_connection.body")}</p>
      <p>
        {demo === undefined ? (
          <KeptLink />
        ) : (
          <TextLink to="/">{t("demo.project_link")}</TextLink>
        )}
      </p>
    </div>
  );
}

/**
 * What the validation and the dependency view say while they analyse the
 * project's document themselves, as the page cannot reach the server
 * (offline/analysis.ts).
 */
export function AnalysedHere() {
  const { t } = useTranslation();
  return (
    <p className="rounded-md border border-border bg-surface px-4 py-3">
      {t("offline.analysis.local")}
    </p>
  );
}

/**
 * What the validation and the dependency view show in place of what they
 * analyse, where the page cannot reach the server and has not read the whole
 * project, as a tab that read a board or two of a project before the
 * connection went: that they need a connection, as a page of the server's
 * does, with the link to the storage panel.
 */
export function AnalysisUnread() {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <p>{t("offline.analysis.unread")}</p>
      <p>
        <KeptLink />
      </p>
    </div>
  );
}

/**
 * What a part of a page that reads the server shows while its read is under
 * way: reading, or, while the browser has no connection, which the read
 * waits for, that it needs one, rather than say that it reads for as long
 * as the device is offline (PRD FR-OFF-03), as a node's statistics, which
 * the device's copy of the project does not hold, or the jumpers that
 * reference a node, which the server lists.
 */
export function ReadingNote({ reading }: { reading: string }) {
  const { t } = useTranslation();
  const text = useOnline() ? reading : t("offline.needs_connection.short");
  return <p className="text-fg-muted">{text}</p>;
}
