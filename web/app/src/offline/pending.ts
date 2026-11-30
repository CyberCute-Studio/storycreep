// The page's changes that the server has yet to answer, as the user sees
// them (PRD FR-OFF-06, plan note N98): whether the page reaches the server
// now, the four states of the sync indicator, and the JSON file of the
// changes that the sync panel and signing out export, for support, and the
// one of the changes that the user discarded from the review queue (PRD
// FR-OFF-04, plan note N99).

import type { CommandBody } from "@storycreep/shared/api";
import type { Refusal } from "../document/queue";
import { useDocumentState } from "../document/react";
import type { DroppedBatch } from "../document/review";
import type {
  DocumentState,
  PendingBatch,
  ProjectDocument,
} from "../document/store";
import { online, useOnline } from "./online";

/**
 * Returns whether the page reaches the server now, as far as it knows: the
 * browser says that it has a connection, and the document of the project
 * does not keep its changes for want of an answer, nor of the page's own
 * session (DocumentState.holding), so that what needs the server, as a
 * copy or an upload, is offered, rather than left to fail.
 */
export function useServerReachable(doc: ProjectDocument): boolean {
  const online = useOnline();
  const holding = useDocumentState(doc, (state) => state.holding);
  return online && !holding;
}

/**
 * Reports whether the page reaches the server now, as useServerReachable
 * does, outside a component, as a route's loader: the loaders of the
 * validation and the dependency view read nothing of the server otherwise,
 * as the page analyses the project's document then (offline/analysis.ts),
 * rather than wait for a read that may get no answer for long, as on a
 * network that drops what the page sends.
 */
export function serverReachable(doc: ProjectDocument): boolean {
  return online() && !doc.store.getState().holding;
}

/**
 * Why what reads the server's copy of what the page shows, as the canvas's
 * clipboard copies it, is not offered now: the page cannot reach the server
 * (offline, useServerReachable), or the device's queue keeps changes of the
 * page's that the document does not send now, which the server's copy
 * would lack, as while one needs the user's review (review, plan item 92),
 * or a try waits after a refusal for when it was sent (queue); those that
 * it sends a read waits for (ProjectDocument.sent).
 */
export type ServerCopyWait = "offline" | "review" | "queue";

/** Returns why the server's copy of a document of state is not read now, while the browser is online or not, or undefined where it is. */
export function serverCopyWaits(
  state: Pick<
    DocumentState,
    "holding" | "holdsQueued" | "sendsQueued" | "review"
  >,
  online: boolean,
): ServerCopyWait | undefined {
  if (!online || state.holding) {
    return "offline";
  }
  if (!state.holdsQueued || state.sendsQueued) {
    return undefined;
  }
  return state.review > 0 ? "review" : "queue";
}

/** Returns why the server's copy of doc is not read now, or undefined where it is, as it changes (serverCopyWaits). */
export function useServerCopyWaits(
  doc: ProjectDocument,
): ServerCopyWait | undefined {
  const online = useOnline();
  const holding = useDocumentState(doc, (state) => state.holding);
  const holdsQueued = useDocumentState(doc, (state) => state.holdsQueued);
  const sendsQueued = useDocumentState(doc, (state) => state.sendsQueued);
  const review = useDocumentState(doc, (state) => state.review);
  return serverCopyWaits({ holding, holdsQueued, sendsQueued, review }, online);
}

/**
 * The state of the sync indicator: synced, every change saved on the
 * server; syncing, changes on their way; offline, as the page cannot reach
 * the server, with how many changes it keeps meanwhile; review, as the
 * server refused changes made offline, which wait for the user's decision.
 */
export type SyncState =
  | { state: "synced" }
  | { state: "syncing"; pending: number }
  | { state: "offline"; pending: number }
  | { state: "review"; pending: number; review: number };

/** Returns the sync indicator's state of a document of state, while the browser is online or not. */
export function syncStateOf(
  state: Pick<DocumentState, "sending" | "queued" | "review" | "holding">,
  online: boolean,
): SyncState {
  const pending = state.sending;
  if (state.review > 0) {
    return { state: "review", pending, review: state.review };
  }
  // Offline, the changes that the device keeps, once it has written them,
  // and not those on their way meanwhile, as a comment's, which it does
  // not keep, nor any over plain HTTP, where it keeps no queue.
  if (!online || state.holding) {
    return { state: "offline", pending: state.queued };
  }
  if (pending > 0) {
    return { state: "syncing", pending };
  }
  return { state: "synced" };
}

/** A change as the JSON file of pending changes holds it. */
export interface ExportedBatch {
  project_id: string;
  id: string;
  made_at: string;
  state: PendingBatch["state"];
  /** Whether it was sent and no answer came, so that it may have applied. */
  sent: boolean;
  commands: readonly CommandBody[];
  refusal?: Refusal;
}

/** The JSON file of the account's pending changes, for support (FR-OFF-06 AC2). */
export interface PendingExport {
  format: "storycreep-pending-changes";
  version: 1;
  exported_at: string;
  user_id: string;
  batches: ExportedBatch[];
}

/** Returns the JSON file of userId's pending changes of batches, as of now. */
export function pendingExport(
  userId: string,
  batches: readonly ExportedBatch[],
  now: string,
): PendingExport {
  return {
    format: "storycreep-pending-changes",
    version: 1,
    exported_at: now,
    user_id: userId,
    batches: [...batches],
  };
}

/**
 * Returns the batches of projectId that a document lists, as the JSON file
 * holds them, with their commands as the command endpoint takes them: not
 * one that waits for a step of the history, whose commands have no IDs
 * until it is queued, once the step has settled (PendingBatch.id).
 */
export function exportedOf(
  projectId: string,
  batches: readonly PendingBatch[],
): ExportedBatch[] {
  return batches.flatMap((batch) => {
    const commands = batch.commands.filter(
      (command): command is CommandBody => "command_id" in command,
    );
    if (batch.id === undefined || commands.length < batch.commands.length) {
      return [];
    }
    return [
      {
        project_id: projectId,
        id: batch.id,
        made_at: batch.time,
        state: batch.state,
        sent: batch.sent,
        commands,
        ...(batch.refusal === undefined ? {} : { refusal: batch.refusal }),
      },
    ];
  });
}

/** Returns the name of the file of the pending changes exported at now. */
export function exportFileName(now: string): string {
  return `storycreep-pending-changes-${now.slice(0, 19).replaceAll(":", "-")}.json`;
}

/** A change that the user discarded from the review queue, as the JSON file of discarded changes holds it. */
export interface ExportedDrop {
  project_id: string;
  id: string;
  made_at: string;
  discarded_at: string;
  /** theirs, as the user kept the server's version; discard, as the user discarded it otherwise. */
  choice: DroppedBatch["choice"];
  commands: readonly CommandBody[];
  refusal?: Refusal;
}

/** The JSON file of the changes of a project that the user discarded from the review queue (PRD FR-OFF-04 AC2, plan note N99). */
export interface DroppedExport {
  format: "storycreep-discarded-changes";
  version: 1;
  exported_at: string;
  user_id: string;
  changes: ExportedDrop[];
}

/** Returns the JSON file of userId's discarded changes of projectId, dropped, as of now. */
export function droppedExport(
  userId: string,
  projectId: string,
  dropped: readonly DroppedBatch[],
  now: string,
): DroppedExport {
  return {
    format: "storycreep-discarded-changes",
    version: 1,
    exported_at: now,
    user_id: userId,
    changes: dropped.map((batch) => ({
      project_id: projectId,
      id: batch.id,
      made_at: batch.time,
      discarded_at: batch.dropped_at,
      choice: batch.choice,
      commands: batch.commands,
      ...(batch.refusal === undefined ? {} : { refusal: batch.refusal }),
    })),
  };
}

/** Returns the name of the file of the discarded changes exported at now. */
export function droppedFileName(now: string): string {
  return `storycreep-discarded-changes-${now.slice(0, 19).replaceAll(":", "-")}.json`;
}

/** Hands the browser the JSON file of exported to save, named name, as a download that the page makes itself. */
export function saveJson(
  name: string,
  exported: PendingExport | DroppedExport,
): void {
  const blob = new Blob([`${JSON.stringify(exported, null, 2)}\n`], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // A browser reads the object's URL as the download starts, which is after
  // the click returns, and WebKit may still be reading it a while after,
  // whose download fails once it is revoked (saveDownload, of a release).
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
