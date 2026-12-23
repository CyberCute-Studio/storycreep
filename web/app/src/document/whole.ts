// What a project's document has yet to read for the whole of the project:
// every board's content, and every component whole, with its description
// and its values, which the list of the components leaves out, of a type,
// neither in the trash, and the mutes of the validation's findings; and the
// read of it (readWhole). Play mode reads the boards and the components
// before it projects the draft (play/session.ts), the explanation of what a
// node or a choice is gated by the whole before it analyses it
// (gating/WhyGated.tsx, FR-DEP-05), and the device's copy of a pinned
// project is written once the document holds them all (offline/keeper.ts,
// PRD FR-OFF-02), so that play, the validation, and the dependency view run
// on the copy offline (FR-OFF-05).

import { notFoundBy } from "../api";
import type { ComponentEntry, Doc, Part } from "./doc";
import { boardPart } from "./doc";
import { inTurns, type ProjectDocument } from "./store";

/** Reports whether doc has yet to read the content of board, one outside the trash. */
export function unreadBoard(
  doc: ProjectDocument,
  board: { readonly id: string; readonly deleted_at?: string },
): boolean {
  return board.deleted_at === undefined && !doc.hasRead(boardPart(board.id));
}

/** Reports whether view holds component without its description and its values, of a type, neither in the trash, that view holds. */
export function unreadComponent(view: Doc, component: ComponentEntry): boolean {
  const type = view.componentTypes.get(component.component_type_id);
  return (
    component.deleted_at === undefined &&
    component.attributes === undefined &&
    type !== undefined &&
    type.deleted_at === undefined
  );
}

/** The parts of the project that are not a board's content, which its whole holds. */
export const projectParts: readonly Part[] = [
  "tree",
  "variables",
  "components",
  "mutes",
];

/**
 * Returns what doc has yet to read of the project for its whole, of what
 * view, a document of it, holds: the parts of the tree, the variables, the
 * components, and the mutes, each board's content, and the IDs of the
 * components to read whole.
 */
export function unreadOf(
  doc: ProjectDocument,
  view: Doc,
): { parts: Part[]; components: string[] } {
  const parts: Part[] = projectParts.filter((part) => !doc.hasRead(part));
  for (const board of view.boards.values()) {
    if (unreadBoard(doc, board)) {
      parts.push(boardPart(board.id));
    }
  }
  const components: string[] = [];
  for (const component of view.components.values()) {
    if (unreadComponent(view, component)) {
      components.push(component.id);
    }
  }
  return { parts, components };
}

/**
 * Reads the content of the board of id. One that the server does not have
 * any longer, as another session deleted it since doc read the tree, is no
 * failure: doc reads the tree again, where the channel would not bring the
 * operation that takes the board out, as while it is not live
 * (ProjectDocument.refresh), as the keeper of the device's copies does
 * (offline/keeper.ts). One that doc no longer holds by its turn, as one of
 * many that another session deleted at once, which that reading of the
 * tree, or the channel, took out with the others, is not asked for, so that
 * the tree is not read again for each of them.
 */
async function readBoard(doc: ProjectDocument, id: string): Promise<void> {
  const board = doc.store.getState().view.boards.get(id);
  if (board === undefined || board.deleted_at !== undefined) {
    return;
  }
  try {
    await doc.load(boardPart(id));
  } catch (error) {
    if (!notFoundBy(error)) {
      throw error;
    }
    await doc.refresh("tree").catch(() => undefined);
  }
}

/** How many reads readWhole makes at once, of boards and components, within the account's limit of reads. */
export const parallelReads = 4;

/**
 * Reads what doc does not hold of the project yet: the parts of parts, and
 * then every board's content and every component whole, of a type, neither
 * in the trash, parallelReads at a time, telling onProgress how many of
 * those it has read, of how many, while current reports that they are
 * wanted still, and no more once a read has failed. What has come to be
 * unread by the time that it has read them all, as a board that another
 * session made meanwhile, it reads after them, and leaves unread what comes
 * to be so after that.
 */
export async function readWhole(
  doc: ProjectDocument,
  {
    parts,
    current,
    onProgress,
  }: {
    parts: readonly Part[];
    current: () => boolean;
    onProgress?: (done: number, total: number) => void;
  },
): Promise<void> {
  await Promise.all(parts.map((part) => doc.load(part)));
  if (!current()) {
    return;
  }
  // Each board whose content the document has read already, as one that it
  // holds for the device's copy of the project alone, is asked for as the
  // boards that are read here are (load), so that a reading anew of the
  // project reads it again with them, rather than let it go, which would
  // take it from the draft that play projected (ProjectDocument.load's
  // kept, offline/keeper.ts).
  for (const b of doc.store.getState().view.boards.values()) {
    if (b.deleted_at === undefined && doc.hasRead(boardPart(b.id))) {
      void doc.load(boardPart(b.id)).catch(() => undefined);
    }
  }
  const reads: (() => Promise<void>)[] = [];
  // addUnread adds the reads of what the document holds now and has not
  // read: each board's content, and each component whole.
  const addUnread = () => {
    const view = doc.store.getState().view;
    for (const b of view.boards.values()) {
      if (unreadBoard(doc, b)) {
        reads.push(() => readBoard(doc, b.id));
      }
    }
    for (const c of view.components.values()) {
      if (unreadComponent(view, c)) {
        reads.push(() => doc.readComponent(c.id));
      }
    }
  };
  addUnread();
  let done = 0;
  const progress = () => onProgress?.(done, reads.length);
  // inTurn makes the reads from the first of from on, parallelReads at a
  // time, as the document makes its own (inTurns), and none once they are
  // wanted no longer.
  const inTurn = (from: number) => {
    progress();
    return inTurns(
      reads.slice(from).map((read) => async () => {
        if (!current()) {
          return;
        }
        await read();
        done++;
        progress();
      }),
      parallelReads,
    );
  };
  await inTurn(0);
  // A component that a read of the components' list took the values of
  // since, as it answers them without them, is read whole again, as the
  // others are, and a board that came back from the trash since, whose
  // content the document took out with it, is read too.
  if (current()) {
    const before = reads.length;
    addUnread();
    if (reads.length > before) {
      await inTurn(before);
    }
  }
}
