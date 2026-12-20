// What a board's canvas changes of the board (PRD FR-EDIT-02, FR-EDIT-03,
// FR-EDIT-04, FR-EDIT-06, FR-EDIT-07), as its toolbar, its inspector, its
// keys, and its drags ask, of its nodes, its connections, and its branches'
// outputs (plan notes N68, N69, and N71), of its group frames and its notes
// (FR-EDIT-12, plan note N140), where tidying puts them (FR-EDIT-13, plan
// note N144), and which of its nodes are the
// board's entry and the project's (FR-PROJ-02, plan item 116a): each a batch
// of commands, whose undo is one step, of a colour, a tag, or a duplicate of
// at most maxEdited nodes, which the canvas's controls hold a selection to
// (plan note N68), sent through the project's document, which shows it at once (optimistic,
// NFR-PERF-06), and the server's refusal of which the canvas's toolbar says
// (error), while the document shows the board again as it was: the latest
// refusal of any of them, though another was sent after it, until the next
// is sent. A copy, and the report of what a paste would resolve to
// nothing, are requests of their own, whose refusal the toolbar says too,
// and each is asked once the page's batches before it have been answered,
// so that it reads what they change; a paste is a batch whose nodes the
// page shows once the board has been read again, as the document predicts
// none of what it resolves (N58), and the canvas copies, pastes, and
// duplicates one at a time, which its controls say (busy), as a paste
// would else not see where the one before put its nodes, and put its own
// over them, or paste what the clipboard held before the copy just asked.

import type {
  Annotation,
  Clipboard,
  ClipboardReport,
  Node,
} from "@storycreep/shared/api";
import { newId } from "@storycreep/shared/ids";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { api, sessionQuery } from "../api";
import { csrfHeaders } from "../auth/session";
import { holdCopy } from "../document/clipboard";
import { boardPart } from "../document/doc";
import { useDocuments, useProjectDocument } from "../document/react";
import type { SendResult } from "../document/store";
import type { PaletteColor } from "../project/colors";
import type { Command } from "../project/queries";
import {
  createAnnotationCommand,
  deleteAnnotationCommand,
  frameAround,
  isAnnotation,
  moveAllBatch,
  newAnnotationSize,
  resizeAnnotationCommand,
} from "./annotations";
import {
  createCommands,
  pasteBatches,
  pasteCommand,
  pasteOffset,
  withinLimits,
} from "./clipboard";
import {
  boardEntryCommand,
  createCommand,
  deleteBatch,
  maxEdited,
  projectEntryCommand,
  updateBatch,
} from "./commands";
import type { CanvasController, PortOf } from "./controller";
import {
  type Alignment,
  aligned,
  cornerTakenOf,
  distributed,
  freePlace,
  hasTagOf,
  maxTags,
  offset,
  onBoard,
  placedOf,
  sizeLimit,
  snapped,
  withoutTagOf,
} from "./edit";
import {
  choicesOf,
  conditionalsOf,
  connectCommand,
  connectNewBatch,
  createOutputCommand,
  deleteConnectionCommand,
  deleteOutputCommand,
  keyAt,
  reconnectCommand,
  reorderConnectionCommand,
  reorderOutputCommand,
} from "./flow";
import { newNodeSize } from "./layout";
import { tidied } from "./tidy";
import { centerOf, type Point, type Size } from "./viewport";

/** What the canvas's controls change of the board. */
export type CanvasActions = ReturnType<typeof useCanvasActions>;

/** What a refusal that the toolbar says was of: an edit, a batch or a duplicate's copy, a copy of Copy or Cut, a paste, its report or its batch, or a frame around nodes too far apart for one, which the canvas refuses itself. */
export type Refused = "edit" | "copy" | "paste" | "frame";

/**
 * Returns what the canvas of the board boardId, of the project projectId,
 * of the workspace workspaceId, driven by controller, changes of it, each as
 * a batch of the page's, through commands, and the refusal that the toolbar
 * says.
 */
export function useCanvasActions(
  projectId: string,
  boardId: string,
  workspaceId: string,
  controller: CanvasController,
) {
  const doc = useProjectDocument(projectId);
  const documents = useDocuments();
  const queryClient = useQueryClient();
  // A mutation, as useCommands' is, so that a refusal reaches what the app
  // does of every mutation's (createQueryClient), as do the copy's and the
  // report's, which read, though by a POST.
  const { mutateAsync } = useMutation({
    mutationFn: (batch: Command[]) => doc.send(batch),
  });
  const { mutateAsync: copyNodes } = useMutation({
    mutationFn: async (nodeIds: string[]) =>
      (
        await api.call("copyNodes", {
          path: { project_id: projectId },
          headers: csrfHeaders(queryClient.getQueryData(sessionQuery.queryKey)),
          body: { node_ids: nodeIds },
        })
      ).body,
  });
  const { mutateAsync: resolveClipboard } = useMutation({
    mutationFn: async (clipboard: Clipboard) =>
      (
        await api.call("resolveClipboard", {
          path: { project_id: projectId },
          headers: csrfHeaders(queryClient.getQueryData(sessionQuery.queryKey)),
          body: { board_id: boardId, clipboard },
        })
      ).body,
  });
  // The latest refusal of a batch, with the error that it was refused with:
  // the mutation's own error is of its latest batch alone, as its observer
  // no longer follows one sent before that is still under way, as a drag's
  // move while the user duplicates, whose refusal it would not say; or of a
  // copy, or of a paste's report, which the toolbar says otherwise (of).
  const [refusal, setRefusal] = useState<{ error: unknown; of: Refused }>();
  // Whether a copy, a paste, or a duplicate of the canvas is under way
  // (oneAtATime), at once, and as the canvas's controls render it.
  const underWay = useRef(false);
  const [busy, setBusy] = useState(false);
  const ops = useMemo(() => {
    const view = () => doc.store.getState().view;
    /** The nodes of ids that the board has, as the page shows them. */
    const nodesOf = (ids: Iterable<string>): Node[] =>
      [...ids].flatMap((id) => {
        const node = view().nodes.get(id);
        return node === undefined ||
          node.board_id !== boardId ||
          node.deleted_at !== undefined
          ? []
          : [node];
      });
    /**
     * Sends batch, and resolves with its answer, or with null for a batch
     * of no command, which it does not send, or with undefined once it was
     * refused, which the toolbar says, as a refusal of of: of an edit, or
     * of a paste, which says that the nodes were not pasted.
     */
    const sendOne = async (
      batch: Command[],
      of: Refused = "edit",
    ): Promise<SendResult | null | undefined> => {
      if (batch.length === 0) {
        return null;
      }
      setRefusal(undefined);
      try {
        return await mutateAsync(batch);
      } catch (error) {
        setRefusal({ error, of });
        return undefined;
      }
    };
    /** Sends batch as sendOne does, and resolves with whether it applied. */
    const send = async (batch: Command[]): Promise<boolean> =>
      (await sendOne(batch)) !== undefined;
    /**
     * Edits the nodes of ids that the board has, as nodesOf returns them,
     * by edit, and resolves with whether it applied, but for more than a
     * colour or a tag changes at once (maxEdited), which the canvas's
     * controls do not offer, of which it sends nothing, and resolves with
     * false.
     */
    const editing = (
      ids: Iterable<string>,
      edit: (nodes: string[]) => Promise<boolean>,
    ): Promise<boolean> => {
      const nodes = nodesOf(ids).map((n) => n.id);
      return nodes.length > maxEdited ? Promise.resolve(false) : edit(nodes);
    };
    /**
     * Reports whether the device's queue keeps changes that the document
     * does not send, as once one of them came to need review while a copy or
     * a report waited for the page's batches (ProjectDocument.sent), which
     * the server's copy lacks: neither is asked then, as the controls say
     * once it does (serverCopyWaits).
     */
    const lacksQueued = (): boolean => {
      const now = doc.store.getState();
      return now.holdsQueued && !now.sendsQueued;
    };
    /**
     * Copies the nodes of ids that the board has, at most maxEdited of
     * them, as many as a clipboard holds, and resolves with the clipboard
     * that the server answers with, or with undefined once it was refused,
     * which the toolbar says as a refusal of of, of a copy, or of the edit
     * that Duplicate is, or for no node, or more, of which it asks
     * nothing. It asks once the page's batches sent before it have been
     * answered (ProjectDocument.sent), as the server copies what it has: a
     * node that the page has just added, moved, or changed, whose batch is
     * under way, would else be copied as it was before, or refused, and a
     * node whose batch was refused meanwhile is not asked for; and it asks
     * nothing while the queue keeps changes that it does not send
     * (lacksQueued).
     */
    const copyOf = async (
      ids: Iterable<string>,
      of: Refused,
    ): Promise<Clipboard | undefined> => {
      const asked = [...ids];
      const count = nodesOf(asked).length;
      if (count === 0 || count > maxEdited) {
        return undefined;
      }
      setRefusal(undefined);
      await doc.sent();
      if (lacksQueued()) {
        return undefined;
      }
      const nodes = nodesOf(asked).map((n) => n.id);
      if (nodes.length === 0) {
        return undefined;
      }
      try {
        return await copyNodes(nodes);
      } catch (error) {
        setRefusal({ error, of });
        return undefined;
      }
    };
    /** The ID of the account that the page is signed in to. */
    const user = () => queryClient.getQueryData(sessionQuery.queryKey)?.user_id;
    /**
     * Has the page's clipboard hold clipboard, copied by the account of
     * userId, unless the page is signed in to another account since, or
     * signed out, whose clipboard it would else be (Documents), and
     * reports whether it does.
     */
    const hold = (
      clipboard: Clipboard,
      userId: string | undefined,
    ): boolean => {
      if (userId === undefined || user() !== userId) {
        return false;
      }
      holdCopy(documents.clipboard, { userId, workspaceId, clipboard });
      return true;
    };
    /**
     * Runs work, a copy, a paste, or a duplicate, and resolves with what it
     * resolves with, unless another of the canvas's is under way: a copy
     * until the server has answered it, and a paste and a duplicate from
     * the report or the copy that they ask first until the page shows
     * their nodes, or they have ended otherwise. Of that, it runs nothing,
     * and resolves with none at once, as a paste would not see the nodes
     * that the board does not show yet, and would put its own over them,
     * nor the nodes of a copy not yet answered, and would paste what the
     * clipboard held before, and the controls of all three say that they
     * are unavailable meanwhile (busy), as the nodes that a paste selects
     * before the page shows them have nothing to copy yet.
     */
    const oneAtATime = async <T>(
      work: () => Promise<T>,
      none: T,
    ): Promise<T> => {
      if (underWay.current) {
        return none;
      }
      underWay.current = true;
      setBusy(true);
      try {
        return await work();
      } finally {
        underWay.current = false;
        setBusy(false);
      }
    };
    /**
     * Returns what tells whether a node of the board, as the scene has it
     * now, has its corner at a point (cornerTakenOf).
     */
    const cornerTaken = (): ((corner: Point) => boolean) => {
      const nodes: Node[] = [];
      controller.scene.nodes.forEach((_, item) => {
        nodes.push(item.node);
      });
      return cornerTakenOf(nodes);
    };
    /**
     * Sends the batches that paste clipboard onto the board, moved by
     * offset, with what creates come first, each once the one before it has
     * applied, whose refusal the toolbar says as of, and resolves with
     * whether every batch applied, once the board has been read again after
     * the paste, which brings its nodes (ProjectDocument.shown), of an
     * answer of applied, or of already_applied, as to a batch sent again.
     * It selects the pasted nodes, which the selection keeps while the
     * page has them not yet, unless the selection has changed since it was
     * asked (CanvasController's selections), as once the user selected other
     * nodes, a connection, or an annotation while its copy or its report was
     * under way, which it keeps.
     */
    const pasting = (
      clipboard: Clipboard,
      offset: Point,
      creates: Command[],
      asked: number | undefined,
      of: Refused,
    ): Promise<boolean> => {
      const { command, nodes } = pasteCommand(boardId, clipboard, offset);
      const done = (async () => {
        for (const batch of pasteBatches(creates, command)) {
          const answer = await sendOne(batch, of);
          if (answer === undefined) {
            return false;
          }
          // A paste that the device's queue keeps, as one that no answer
          // came to, shows its nodes once the server has answered it.
          if (
            batch.includes(command) &&
            answer !== null &&
            answer.status !== "queued"
          ) {
            await doc.shown(answer.seq, boardPart(boardId));
          }
        }
        return true;
      })();
      if (asked === undefined || controller.selections() === asked) {
        controller.selectComing(nodes, done);
      }
      return done;
    };
    /**
     * Moves the nodes, and the annotations, of places there, in one batch
     * (moveAllBatch), expecting the revisions that expected has of them, and
     * else those that the page shows, and resolves with whether it applied,
     * and its answer, of none where it moved nothing.
     */
    const place = async (
      places: ReadonlyMap<string, Point>,
      expected?: ReadonlyMap<string, number>,
    ): Promise<{ applied: boolean; answer?: SendResult }> => {
      if (places.size === 0) {
        return { applied: true };
      }
      const answer = await sendOne(moveAllBatch(view(), places, expected));
      return {
        applied: answer !== undefined,
        answer: answer ?? undefined,
      };
    };
    return {
      /**
       * Creates a node of type whose middle is at at of the board, as the
       * context menu of the board there asks, or, without one, at the
       * centre of the canvas, on the grid where it snaps, beside a node
       * that is there already, and selects it.
       */
      create(type: Node["type"], at?: Point): Promise<boolean> {
        const size = newNodeSize(type);
        const centre = at ?? centerOf(controller.viewport(), controller.size());
        const corner = freePlace(centre, size, cornerTaken(), controller.snap);
        const id = newId("node");
        const sent = send([createCommand(boardId, type, corner, id)]);
        controller.selectComing([id], sent);
        return sent;
      },
      /**
       * Moves the nodes of places there, as a drag left them, in one batch
       * (FR-EDIT-02 AC2), expecting the revisions that they had as it
       * started, and resolves with whether it applied, and its answer,
       * which tells whether its undo joined the history.
       */
      move: place,
      /** Gives the node, or the annotation, of id size, expecting rev, its revision as its handle's drag started, where it is given. */
      resize(id: string, size: Size, rev?: number): Promise<boolean> {
        if (isAnnotation(id)) {
          const annotation = view().annotations.get(id);
          return annotation === undefined
            ? Promise.resolve(false)
            : send([resizeAnnotationCommand(annotation, size, rev)]);
        }
        return send(
          updateBatch(
            view(),
            [id],
            () => ({ size: { width: size.width, height: size.height } }),
            rev === undefined ? undefined : new Map([[id, rev]]),
          ),
        );
      },
      /** Deletes the nodes of ids to the trash, as one command (FR-EDIT-02). */
      remove(ids: readonly string[]): Promise<boolean> {
        return send(
          deleteBatch(
            view(),
            nodesOf(ids).map((n) => n.id),
          ),
        );
      },
      /**
       * Duplicates the nodes of ids onto the board, beside them, at most
       * maxEdited of them, as copyOf copies them, with the connections
       * between them, as a copy of them pasted back onto the board, moved
       * by offset across and down (FR-EDIT-07), which leaves the page's
       * clipboard as it was, and selects the copies, once the copy has been
       * answered, as pasting does, and the toolbar says a refusal of its
       * copy as of its paste, of an edit; none while a copy, a paste, or
       * another duplicate is under way (oneAtATime).
       */
      duplicate(ids: readonly string[]): Promise<boolean> {
        return oneAtATime(async () => {
          const asked = controller.selections();
          const clipboard = await copyOf(ids, "edit");
          return (
            clipboard !== undefined &&
            pasting(
              clipboard,
              withinLimits(clipboard, { x: offset, y: offset }),
              [],
              asked,
              "edit",
            )
          );
        }, false);
      },
      /**
       * Copies the nodes of ids, at most maxEdited of them, to the page's
       * clipboard, in place of what it held, as the server's copy answers
       * them, and resolves with whether it did (FR-EDIT-07); none while a
       * copy, a paste, or a duplicate is under way (oneAtATime).
       */
      async copy(ids: readonly string[]): Promise<boolean> {
        const userId = user();
        const clipboard = await oneAtATime(
          () => copyOf(ids, "copy"),
          undefined,
        );
        return clipboard !== undefined && hold(clipboard, userId);
      },
      /**
       * Copies the nodes of ids to the page's clipboard, as copy does, and
       * then deletes them to the trash, as remove does, once the clipboard
       * holds them, and resolves with whether both were done: a copy
       * refused, or not asked, or answered once the page is signed in to
       * another account, which the clipboard does not hold, deletes
       * nothing.
       */
      async cut(ids: readonly string[]): Promise<boolean> {
        const userId = user();
        const clipboard = await oneAtATime(
          () => copyOf(ids, "copy"),
          undefined,
        );
        if (clipboard === undefined || !hold(clipboard, userId)) {
          return false;
        }
        return send(
          deleteBatch(
            view(),
            nodesOf(ids).map((n) => n.id),
          ),
        );
      },
      /**
       * Resolves with what of clipboard a paste onto the board would
       * resolve to nothing, as the server reports it (FR-EDIT-07 AC1), or
       * with undefined once the report was refused, which the toolbar says,
       * or while a copy, a paste, or a duplicate is under way, of which it
       * asks nothing (oneAtATime). It asks once the page's batches sent
       * before it, and the step of the history under way, have been
       * answered (ProjectDocument.sent), as copyOf asks the copy, as the
       * server reports of what it has: an undo of a paste that created a
       * variable, under way, would else be reported as the variable that
       * the project has still, and the paste after it sent without it. It
       * asks nothing while the queue keeps changes that it does not send
       * (lacksQueued), whose report would leave out what they create, as a
       * variable, which the paste would create again.
       */
      resolve(clipboard: Clipboard): Promise<ClipboardReport | undefined> {
        return oneAtATime(async () => {
          setRefusal(undefined);
          await doc.sent();
          if (lacksQueued()) {
            return undefined;
          }
          try {
            return await resolveClipboard(clipboard);
          } catch (error) {
            setRefusal({ error, of: "paste" });
            return undefined;
          }
        }, undefined);
      },
      /**
       * Pastes clipboard onto the board, its nodes' middle at at, as
       * pasteOffset places them, after creating what report lists that
       * the board's project lacks, where it is given (FR-EDIT-07 AC1), and
       * selects the pasted nodes, once the page shows them, unless the
       * selection has changed since the paste was asked, at asked, where it
       * is given (CanvasController's selections), and resolves with whether
       * it did; it pastes nothing while a copy, a paste, or a duplicate is
       * under way (oneAtATime).
       */
      paste(
        clipboard: Clipboard,
        at: Point,
        report?: ClipboardReport,
        asked?: number,
      ): Promise<boolean> {
        return oneAtATime(
          () =>
            pasting(
              clipboard,
              pasteOffset(clipboard, at, controller.snap, cornerTaken()),
              report === undefined ? [] : createCommands(report, boardId),
              asked,
              "paste",
            ),
          false,
        );
      },
      /** Aligns the nodes of ids as how says, in one batch. */
      async align(ids: readonly string[], how: Alignment): Promise<boolean> {
        return (await place(aligned(placedOf(nodesOf(ids)), how))).applied;
      },
      /** Distributes the nodes of ids across or down, in one batch. */
      async distribute(
        ids: readonly string[],
        axis: "across" | "down",
      ): Promise<boolean> {
        return (await place(distributed(placedOf(nodesOf(ids)), axis))).applied;
      },
      /**
       * Tidies the nodes of ids, or, without them, the whole board, its
       * frames and its notes among it (FR-EDIT-13), in one batch, and
       * resolves with what it moved, and the batch's answer, as move does.
       */
      async tidy(
        ids?: readonly string[],
      ): Promise<{ places: ReadonlyMap<string, Point>; answer?: SendResult }> {
        const places = tidied(view(), boardId, ids);
        return { places, answer: (await place(places)).answer };
      },
      /** Gives the nodes of ids color, each that has another, of at most maxEdited of them. */
      color(ids: readonly string[], color: PaletteColor): Promise<boolean> {
        return editing(ids, (nodes) =>
          send(
            updateBatch(view(), nodes, (node) =>
              node.color === color ? undefined : { color },
            ),
          ),
        );
      },
      /**
       * Adds tag to the nodes of ids, each that does not have it, whatever
       * its case, but for one that has the most tags that a node has, which
       * the server would refuse the batch for, and with it the tag of every
       * other node (FR-EDIT-06).
       */
      addTag(ids: readonly string[], tag: string): Promise<boolean> {
        // The tag folded once, rather than for each node.
        const has = hasTagOf(tag);
        return editing(ids, (nodes) =>
          send(
            updateBatch(view(), nodes, (node) =>
              has(node) || node.tags.length >= maxTags
                ? undefined
                : { tags: [...node.tags, tag] },
            ),
          ),
        );
      },
      /** Takes tag from the nodes of ids, each that has it, whatever its case. */
      removeTag(ids: readonly string[], tag: string): Promise<boolean> {
        const has = hasTagOf(tag);
        const without = withoutTagOf(tag);
        return editing(ids, (nodes) =>
          send(
            updateBatch(view(), nodes, (node) =>
              has(node) ? { tags: without(node.tags) } : undefined,
            ),
          ),
        );
      },
      /**
       * Creates an annotation of kind (FR-EDIT-12) whose middle is at at of
       * the board, as the context menu of the board there asks, or, without
       * one, a frame around the nodes selected, where any are, and else at
       * the centre of the canvas, on the grid where it snaps, beside one that
       * is there already; and selects it.
       */
      annotate(kind: Annotation["kind"], at?: Point): Promise<boolean> {
        const bounds =
          kind === "frame" && at === undefined
            ? controller.scene.boundsOf(controller.selection())
            : undefined;
        const size = newAnnotationSize[kind];
        const corners = new Set<string>();
        controller.scene.annotations.forEach((_, __, r) => {
          corners.add(`${r.x} ${r.y}`);
        });
        const rect =
          bounds !== undefined
            ? frameAround(bounds)
            : {
                ...freePlace(
                  at ?? centerOf(controller.viewport(), controller.size()),
                  size,
                  (p) => corners.has(`${p.x} ${p.y}`),
                  controller.snap,
                ),
                ...size,
              };
        if (rect.width > sizeLimit || rect.height > sizeLimit) {
          // The server would refuse it by the size's bounds alone, which the
          // user did not type.
          setRefusal({
            error: new RangeError("the nodes are too far apart for a frame"),
            of: "frame",
          });
          return Promise.resolve(false);
        }
        const id = newId("annotation");
        const sent = send([createAnnotationCommand(boardId, kind, rect, id)]);
        controller.selectAnnotationComing(id, sent);
        return sent;
      },
      /** Deletes the annotation of id to the trash, which leaves what a frame holds where it is. */
      removeAnnotation(id: string): Promise<boolean> {
        const annotation = view().annotations.get(id);
        return annotation === undefined
          ? Promise.resolve(false)
          : send([deleteAnnotationCommand(annotation)]);
      },
      /** Returns the IDs of what the annotation of id holds, as the canvas shows the board, which its place moves with it (Scene's heldBy). */
      heldBy: (id: string) => controller.scene.heldBy(id),
      /** Connects from to the node of to, after the port's other connections (FR-EDIT-03). */
      connect(from: PortOf, to: string): Promise<boolean> {
        return send([connectCommand(from, to, newId("connection"))]);
      },
      /**
       * Creates a node of type whose entry, the middle of its left edge, is
       * at at of the board, on the grid where it snaps, connects from to
       * it, in one batch, and selects it (FR-EDIT-03 AC3).
       */
      connectNew(
        from: PortOf,
        type: Node["type"],
        at: Point,
      ): Promise<boolean> {
        const size = newNodeSize(type);
        const id = newId("node");
        const sent = send(
          connectNewBatch(
            boardId,
            from,
            type,
            onBoard({
              x: snapped(at.x, controller.snap),
              y: snapped(at.y - size.height / 2, controller.snap),
            }),
            { node: id, connection: newId("connection") },
          ),
        );
        controller.selectComing([id], sent);
        return sent;
      },
      /**
       * Reconnects the connection of id, so that it leaves from, or enters
       * the node of to, expecting rev, its revision as its end's drag
       * started, where it is given, and else the one that the page shows.
       */
      reconnect(
        id: string,
        ends: { from?: PortOf; to?: string },
        rev?: number,
      ): Promise<boolean> {
        const connection = view().connections.get(id);
        return connection === undefined
          ? Promise.resolve(false)
          : send([reconnectCommand(id, ends, rev ?? connection.rev)]);
      },
      /** Deletes the connection of id to the trash. */
      removeConnection(id: string): Promise<boolean> {
        const connection = view().connections.get(id);
        return connection === undefined
          ? Promise.resolve(false)
          : send([deleteConnectionCommand(connection)]);
      },
      /**
       * Moves the connection of id to the place to among the connections
       * that leave its port, the choices that the port offers, which
       * changes its key alone (FR-EDIT-03 AC2), and resolves with whether
       * it did: not where no key places it there.
       */
      moveChoice(id: string, to: number): Promise<boolean> {
        const connection = view().connections.get(id);
        if (connection === undefined) {
          return Promise.resolve(false);
        }
        const choices = choicesOf(
          view(),
          connection.from_node_id,
          connection.from_port,
        );
        const order = keyAt(
          choices,
          choices.findIndex((c) => c.id === id),
          to,
        );
        return order === undefined
          ? Promise.resolve(false)
          : send([reorderConnectionCommand(connection, order)]);
      },
      /** Gives the branch of nodeId an output, after its conditional outputs: one of them, or, where isElse says so, its else (FR-EDIT-04). */
      addOutput(nodeId: string, isElse: boolean): Promise<boolean> {
        return send([
          createOutputCommand(nodeId, newId("branch_output"), isElse),
        ]);
      },
      /**
       * Moves the conditional output of outputId, of the branch of nodeId,
       * to the place to among the branch's conditional outputs, and
       * resolves with whether it did: not where no key places it there.
       */
      moveOutput(
        nodeId: string,
        outputId: string,
        to: number,
      ): Promise<boolean> {
        const node = view().nodes.get(nodeId);
        const outputs = node === undefined ? [] : conditionalsOf(node);
        const from = outputs.findIndex((o) => o.id === outputId);
        const order = keyAt(outputs, from, to);
        return order === undefined
          ? Promise.resolve(false)
          : send([reorderOutputCommand(outputs[from], order)]);
      },
      /**
       * Deletes the output of outputId, of the branch of nodeId, to the
       * trash, with the connections that leave it where confirm says that
       * the user confirmed that (FR-EDIT-04 AC3).
       */
      removeOutput(
        nodeId: string,
        outputId: string,
        confirm: boolean,
      ): Promise<boolean> {
        const output = view()
          .nodes.get(nodeId)
          ?.outputs?.find((o) => o.id === outputId);
        return output === undefined
          ? Promise.resolve(false)
          : send([deleteOutputCommand(output, confirm)]);
      },
      /**
       * Makes the node of nodeId, one of the board's, the board's entry
       * node, or, without one, leaves the board with none (FR-PROJ-02), in
       * one batch, and resolves with whether it applied: not for a node
       * that the board does not have, of which it sends nothing.
       */
      setBoardEntry(nodeId: string | undefined): Promise<boolean> {
        const board = view().boards.get(boardId);
        return board === undefined ||
          (nodeId !== undefined && nodesOf([nodeId]).length === 0)
          ? Promise.resolve(false)
          : send([boardEntryCommand(board, nodeId)]);
      },
      /**
       * Makes the node of nodeId, one of the board's, the project's entry,
       * of the board and the node, or, without one, leaves the project with
       * none (PRD §8.4), in one batch, and resolves with whether it
       * applied: not for a node that the board does not have, nor before
       * the page has read the project, of which it sends nothing.
       */
      setProjectEntry(nodeId: string | undefined): Promise<boolean> {
        const project = view().project;
        return project === undefined ||
          (nodeId !== undefined && nodesOf([nodeId]).length === 0)
          ? Promise.resolve(false)
          : send([
              projectEntryCommand(
                project,
                nodeId === undefined ? undefined : { boardId, nodeId },
              ),
            ]);
      },
      /** The nodes of ids that the board has, as the page shows them. */
      nodesOf,
    };
  }, [
    doc,
    documents,
    queryClient,
    boardId,
    workspaceId,
    controller,
    mutateAsync,
    copyNodes,
    resolveClipboard,
  ]);
  // The latest refusal of any batch of theirs, or of a copy or a paste's
  // report, which the toolbar says, and of what, or null for none, and
  // whether a copy, a paste, or a duplicate is under way, while which the
  // canvas offers none of them (oneAtATime): the same object until one of
  // them changes.
  return useMemo(
    () => ({
      ...ops,
      error: refusal === undefined ? null : refusal.error,
      refused: refusal?.of,
      busy,
    }),
    [ops, refusal, busy],
  );
}
