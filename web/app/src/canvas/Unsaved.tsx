// What the canvas says of what the user typed in its inspector and has not
// saved, once the form that held it has gone (PRD FR-EDIT-02, plan note
// N141): a line over the canvas that names the item, with a button that goes
// back to it, whose form then holds it again, and one that discards it. The
// line is of one item at a time, the last that went of this board's, and
// else of the project's other boards', and says how many more there are. An
// item that the user can save no more, as one that was deleted, or any of a
// board that can be changed no longer, has the texts that were typed shown in
// a dialog instead, to be copied, until it can be again, as once an undo
// brought it back, or they are discarded; the line stays the item's while the
// dialog is open, though another's save is refused meanwhile, and once it is
// closed until a form leaves something else.

import { useNavigate } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { Dialog } from "radix-ui";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { boardPart, type Doc } from "../document/doc";
import { type Draft, dropDrafts, type TypedText } from "../document/drafts";
import {
  useDocumentState,
  useDocuments,
  useProjectDocument,
} from "../document/react";
import { copyText } from "../errors/copy";
import { Button } from "../ui/Button";
import { DialogFrame } from "../ui/Dialog";
import { TextAreaField } from "../ui/Field";
import { Status } from "../ui/Page";
import { isAnnotation } from "./annotations";
import { annotationName, connectionName, titleOf } from "./labels";
import { clip } from "./text";

/** The most columns of an item's name that the line shows, as a note's (annotationName): the line of a whole title would hide most of a small canvas. */
const nameLength = 60;

/** An item that the page holds unsaved changes of. */
export interface UnsavedItem {
  /** The item's ID, or, of a part of it that is gone without it, as a branch's output, the part's. */
  id: string;
  /** The ID of what the canvas selects to show its forms. */
  item: string;
  boardId: string;
  name: string;
  /** Whether it can be gone back to: on this board, or on another, or not, as it is deleted, or its board can be changed no longer. */
  state: "here" | "elsewhere" | "gone" | "read-only";
  texts: readonly TypedText[];
  /** The keys of the forms' drafts that it is made of. */
  keys: readonly string[];
}

type View = Pick<Doc, "boards" | "nodes" | "connections" | "annotations">;

/** Returns what view lacks of what draft is of, as deleted, or as the page has not read it: the item, a part of it alone, as a branch's output, or nothing. */
function goneOf(
  view: View,
  { item, entity }: Draft,
): "item" | "part" | undefined {
  const held =
    view.nodes.get(item) ??
    view.connections.get(item) ??
    view.annotations.get(item);
  if (held === undefined || held.deleted_at !== undefined) {
    return "item";
  }
  return entity === item ||
    ("outputs" in held && held.outputs?.some((o) => o.id === entity))
    ? undefined
    : "part";
}

/** Returns what names the item of draft: as view has it now, or as it was as its form went. */
function nameOf(view: View, draft: Draft, t: TFunction): string {
  const { item } = draft;
  const node = view.nodes.get(item);
  if (node !== undefined) {
    return titleOf(node, t);
  }
  const connection = view.connections.get(item);
  if (connection !== undefined) {
    return connectionName(
      view.nodes.get(connection.from_node_id),
      view.nodes.get(connection.to_node_id),
      t,
    );
  }
  const annotation = isAnnotation(item)
    ? view.annotations.get(item)
    : undefined;
  return annotation === undefined ? draft.name : annotationName(annotation, t);
}

/**
 * Returns the items that kept holds unsaved changes of, in the project of
 * projectId, the last that went first, those of the board of boardId before
 * those of the others: the forms of one item as one. A form whose save is
 * under way is none of them until it ends, nor is an item that is gone, of
 * which no text was typed, which the page could not show.
 */
export function unsavedItems(
  kept: ReadonlyMap<string, Draft>,
  view: View,
  {
    projectId,
    boardId,
    editable,
    hasRead,
    t,
  }: {
    projectId: string;
    boardId: string;
    /** Whether the user may change the project's boards now. */
    editable: boolean;
    /** Reports whether the page has read what the board of id has. */
    hasRead: (id: string) => boolean;
    t: TFunction;
  },
): UnsavedItem[] {
  const items = new Map<string, UnsavedItem>();
  for (const [key, draft] of [...kept].reverse()) {
    if (draft.projectId !== projectId || draft.saving) {
      continue;
    }
    const board = view.boards.get(draft.boardId);
    const gone =
      board === undefined || board.deleted_at !== undefined
        ? "item"
        : hasRead(draft.boardId)
          ? goneOf(view, draft)
          : undefined;
    const state =
      gone !== undefined
        ? "gone"
        : !editable
          ? "read-only"
          : draft.boardId === boardId
            ? "here"
            : "elsewhere";
    const id = gone === "part" ? draft.entity : draft.item;
    const before = items.get(id);
    items.set(id, {
      id,
      item: draft.item,
      boardId: draft.boardId,
      // One that is gone by the name that its own form went with, where it
      // has one, rather than by that of a part of it.
      name: clip(
        gone === undefined
          ? nameOf(view, draft, t)
          : draft.entity === draft.item
            ? draft.name
            : (before?.name ?? draft.name),
        nameLength,
      ),
      state,
      texts: [...draft.texts, ...(before?.texts ?? [])],
      keys: [key, ...(before?.keys ?? [])],
    });
  }
  const all = [...items.values()].filter(
    ({ state, texts }) =>
      texts.length > 0 || state === "here" || state === "elsewhere",
  );
  return [
    ...all.filter((i) => i.boardId === boardId),
    ...all.filter((i) => i.boardId !== boardId),
  ];
}

/** The texts that the user typed in the forms of item, to be read and copied, in a dialog that its button opens, as onOpen is told. */
function TypedTexts({
  item,
  onOpen,
}: {
  item: UnsavedItem;
  onOpen: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<boolean>();
  const area = useRef<HTMLDivElement>(null);
  const { texts } = item;
  const whole =
    texts.length === 1
      ? texts[0].text
      : texts.map(({ label, text }) => `${label}: ${text}`).join("\n\n");
  return (
    <Dialog.Root
      onOpenChange={(open) => {
        setCopied(undefined);
        onOpen(open);
      }}
    >
      <Dialog.Trigger asChild>
        <Button>{t("canvas.unsaved.show")}</Button>
      </Dialog.Trigger>
      <DialogFrame title={t("canvas.unsaved.typed", { name: item.name })}>
        <div ref={area} className="space-y-4">
          {texts.map(({ label, text }, i) => (
            <TextAreaField
              // biome-ignore lint/suspicious/noArrayIndexKey: the texts of an item stay in their places.
              key={i}
              label={label}
              value={text}
              readOnly
              rows={Math.min(12, Math.max(2, text.split("\n").length))}
            />
          ))}
          <Status
            message={
              copied === undefined
                ? undefined
                : copied
                  ? t("canvas.unsaved.copied")
                  : t("canvas.unsaved.copy_failed")
            }
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              onClick={() =>
                void copyText(whole, area.current ?? document.body).then(
                  setCopied,
                )
              }
            >
              {t("canvas.unsaved.copy")}
            </Button>
            <Dialog.Close asChild>
              <Button variant="primary">{t("canvas.unsaved.close")}</Button>
            </Dialog.Close>
          </div>
        </div>
      </DialogFrame>
    </Dialog.Root>
  );
}

/** The line of the items with unsaved changes, over the canvas of the board of boardId, or none. */
export function Unsaved({
  projectId,
  boardId,
  editable,
  waits,
  onBack,
  onDiscarded,
}: {
  projectId: string;
  boardId: string;
  editable: boolean;
  /** Whether the line waits, as while the canvas's editor of a text is open, which it would lie over. */
  waits: boolean;
  /** Selects the item of id, which is on the canvas's board, and opens its inspector. */
  onBack: (id: string) => void;
  /** Called once the user discarded an item's changes, whose button goes with its line, so that the canvas takes the focus. */
  onDiscarded: () => void;
}) {
  const { t } = useTranslation();
  const doc = useProjectDocument(projectId);
  const { drafts } = useDocuments();
  const navigate = useNavigate();
  const kept = useStore(drafts, (state) => state.kept);
  const view = useDocumentState(
    doc,
    useShallow(({ view: { boards, nodes, connections, annotations } }) => ({
      boards,
      nodes,
      connections,
      annotations,
    })),
  );
  const items = useMemo(
    () =>
      kept.size === 0
        ? []
        : unsavedItems(kept, view, {
            projectId,
            boardId,
            editable,
            hasRead: (id) => doc.hasRead(boardPart(id)),
            t,
          }),
    [kept, view, projectId, boardId, editable, doc, t],
  );
  // The item whose texts the user opened, by its ID, and what the page kept as
  // they closed them, if they have: its "Discard" is the next that they press,
  // and its button has the focus then.
  const [opened, setOpened] = useState<{ id: string; kept?: typeof kept }>();
  const read =
    opened &&
    items.find(
      ({ id, state }) =>
        id === opened.id &&
        (state === "gone" || state === "read-only") &&
        (opened.kept ?? kept) === kept,
    );
  if (opened !== undefined && read === undefined) {
    setOpened(undefined);
  }
  // What says the line is there before it, empty, so that a screen reader
  // hears of the line as it comes.
  if (items.length === 0 || waits) {
    return <div role="status" />;
  }
  const item = read ?? items[0];
  const others = items.length - 1;
  const said = {
    name: item.name,
    board: view.boards.get(item.boardId)?.name ?? "",
  };
  return (
    <div role="status">
      <div
        // One line for each item, whose buttons are of it alone, so that the
        // second press of a double-click is of none of the next one's.
        key={item.id}
        className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface px-4 py-2"
      >
        <p className="min-w-48 flex-1 break-words">
          {item.state === "here"
            ? t("canvas.unsaved.here", said)
            : item.state === "elsewhere"
              ? t("canvas.unsaved.elsewhere", said)
              : item.state === "gone"
                ? t("canvas.unsaved.gone", said)
                : t("canvas.unsaved.read_only", said)}
          {others > 0 && <> {t("canvas.unsaved.more", { count: others })}</>}
        </p>
        <div className="flex flex-wrap gap-2">
          {item.state === "here" || item.state === "elsewhere" ? (
            <Button
              onClick={(event) => {
                // Not the second press of a double-click, of the line before.
                if (event.detail > 1) {
                  return;
                }
                if (item.state === "here") {
                  onBack(item.item);
                  return;
                }
                // The canvas of its board goes back to it once it shows it.
                drafts.setState({
                  asked: { boardId: item.boardId, item: item.item },
                });
                void navigate({
                  to: "/projects/$projectId/boards/$boardId",
                  params: { projectId, boardId: item.boardId },
                  search: {},
                });
              }}
            >
              {t("canvas.unsaved.back")}
            </Button>
          ) : (
            <TypedTexts
              item={item}
              onOpen={(open) =>
                setOpened({ id: item.id, kept: open ? undefined : kept })
              }
            />
          )}
          <Button
            onClick={(event) => {
              if (event.detail > 1) {
                return;
              }
              dropDrafts(drafts, item.keys);
              onDiscarded();
            }}
          >
            {t("canvas.unsaved.discard")}
          </Button>
        </div>
      </div>
    </div>
  );
}
