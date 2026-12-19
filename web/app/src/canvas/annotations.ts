// What the canvas makes of a board's annotations (PRD FR-EDIT-12, plan note
// N140): its group frames, each with a label on a strip along its top, and
// its notes, which it draws behind the board's connections and nodes. A frame
// holds what lies whole inside it as the canvas shows the board, of its nodes
// and its other annotations, which a drag of the frame, or its place typed in
// the inspector, moves with it, as one command. A frame is taken by its strip
// and its edges alone, so that a drag, a tap, and a rubber band inside it are
// the board's, as on the board beside it, and a note by all of it. An
// annotation is no part of the story.

import type {
  Annotation,
  RichTextBlock,
  RichTextDoc,
} from "@storycreep/shared/api";
import { plainTextOf, segmentsOf } from "@storycreep/shared/richtext";
import type { Doc } from "../document/doc";
import type { Command } from "../document/store";
import { chunksOf, maxNodes, moveBatch } from "./commands";
import { gridSize } from "./edit";
import type { Point, Rect, Size } from "./viewport";

/** The height of the strip along a frame's top, which its label is on, and which a frame is taken by, in units of the board. */
export const labelHeight = 32;

/** The size of a new note, and of a new frame that is put around no node, in units of the board. */
export const newAnnotationSize: Readonly<Record<Annotation["kind"], Size>> = {
  note: { width: 24 * gridSize, height: 14 * gridSize },
  frame: { width: 80 * gridSize, height: 50 * gridSize },
};

/** How far beyond the nodes that it is put around a new frame's edges are, under its strip, in units of the board. */
const framePadding = 3 * gridSize;

/** The names of what a text refers to, of which an annotation's refers to nothing (PRD FR-EDIT-12). */
export const noNames = { value: () => "", component: () => "" };

/** Reports whether id is an annotation's, by its prefix. */
export function isAnnotation(id: string): boolean {
  return id.startsWith("ann_");
}

/** Returns the rectangle that annotation takes on its board. */
export function annotationRect(
  annotation: Pick<Annotation, "position" | "size">,
): Rect {
  return { ...annotation.position, ...annotation.size };
}

/** The types of the inline nodes that a text has here, of which an annotation's has the first two alone. */
const inlineTypes: ReadonlySet<string> = new Set([
  "text",
  "hardBreak",
  "mention",
  "valueRef",
  "memberMention",
]);

/**
 * Returns blocks without the nodes of a type that the page does not know, as a
 * newer server's may send to a page loaded before it, which the canvas, its
 * tree, and the inspector, as they name an annotation, would else fail at, as
 * a card shows nothing of them (labels.ts's plainText).
 */
function knownBlocks(blocks: readonly RichTextBlock[]): RichTextBlock[] {
  return blocks.flatMap((block): RichTextBlock[] => {
    switch (block.type) {
      case "paragraph":
        return [
          {
            ...block,
            content: block.content?.filter((i) => inlineTypes.has(i.type)),
          },
        ];
      case "bulletList":
      case "orderedList":
        return [
          {
            ...block,
            content: block.content.map((item) => ({
              ...item,
              content: knownBlocks(item.content),
            })),
          },
        ];
      default:
        return [];
    }
  });
}

/** Returns the plain text of text, an annotation's, its paragraphs one to a line, whole, of what the page knows of it. */
export function annotationText(text: RichTextDoc): string {
  return plainTextOf(
    segmentsOf({ ...text, content: knownBlocks(text.content) }, noNames),
  );
}

/** Returns text, a frame's label as it is typed, as the document of one paragraph that a label is. */
export function labelDoc(text: string): RichTextDoc {
  return {
    type: "doc",
    content: [
      text === ""
        ? { type: "paragraph" }
        : { type: "paragraph", content: [{ type: "text", text }] },
    ],
  };
}

/**
 * Returns the rectangle of a frame put around bounds, of the nodes selected:
 * with framePadding around them, and its strip above, its corners on the
 * board's grid, outward, so that it holds each of them whole.
 */
export function frameAround(bounds: Rect): Rect {
  const down = (n: number) => Math.floor(n / gridSize) * gridSize;
  const up = (n: number) => Math.ceil(n / gridSize) * gridSize;
  const x = down(bounds.x - framePadding);
  const y = down(bounds.y - framePadding - labelHeight);
  return {
    x,
    y,
    width: up(bounds.x + bounds.width + framePadding) - x,
    height: up(bounds.y + bounds.height + framePadding) - y,
  };
}

/** Returns the command that creates an annotation of kind on the board of boardId, of the ID id, where rect is. */
export function createAnnotationCommand(
  boardId: string,
  kind: Annotation["kind"],
  rect: Rect,
  id: string,
): Command {
  return {
    type: "annotation.create",
    payload: {
      id,
      board_id: boardId,
      kind,
      position: { x: rect.x, y: rect.y },
      size: { width: rect.width, height: rect.height },
    },
  };
}

/**
 * Returns the batch that moves what is at places there: of nodes alone, as
 * moveBatch makes it, and else one annotation.move of the annotations, with
 * the nodes that move with them, as those inside a frame (FR-EDIT-12 AC2),
 * and a node.move for each further run of nodes, past the 10,000 that one
 * command names. Each expects the revisions that expected has, as a drag has
 * them of what it moved as it started, and else those that view shows.
 */
export function moveAllBatch(
  view: Pick<Doc, "nodes" | "annotations">,
  places: ReadonlyMap<string, Point>,
  expected?: ReadonlyMap<string, number>,
): Command[] {
  const all = [...places];
  const annotations = all.filter(([id]) => isAnnotation(id));
  const nodes = all.filter(([id]) => !isAnnotation(id));
  if (annotations.length === 0) {
    return moveBatch(view, places, expected);
  }
  const place = ([id, p]: [string, Point]) => ({
    id,
    position: { x: p.x, y: p.y },
  });
  const revs = (run: readonly [string, Point][]) =>
    Object.fromEntries(
      run.flatMap(([id]) => {
        const held = view.annotations.get(id) ?? view.nodes.get(id);
        return held === undefined ? [] : [[id, expected?.get(id) ?? held.rev]];
      }),
    );
  const [inside = [], ...rest] = chunksOf(nodes, maxNodes);
  return [
    ...chunksOf(annotations, maxNodes).map((run, i): Command => {
      const taken = i === 0 ? inside : [];
      return {
        type: "annotation.move",
        payload: {
          annotations: run.map(place),
          ...(taken.length === 0 ? {} : { nodes: taken.map(place) }),
        },
        expected_rev: revs([...run, ...taken]),
      };
    }),
    ...rest.map(
      (run): Command => ({
        type: "node.move",
        payload: { nodes: run.map(place) },
        expected_rev: revs(run),
      }),
    ),
  ];
}

/** Returns the command that gives annotation size, expecting rev, its revision as its handle's drag started, where it is given. */
export function resizeAnnotationCommand(
  annotation: Pick<Annotation, "id" | "rev">,
  size: Size,
  rev?: number,
): Command {
  return {
    type: "annotation.update",
    payload: {
      id: annotation.id,
      size: { width: size.width, height: size.height },
    },
    expected_rev: { [annotation.id]: rev ?? annotation.rev },
  };
}

/** Returns the command that deletes annotation to the trash, which leaves what lies inside a frame where it is. */
export function deleteAnnotationCommand(
  annotation: Pick<Annotation, "id" | "rev">,
): Command {
  return {
    type: "annotation.delete",
    payload: { id: annotation.id },
    expected_rev: { [annotation.id]: annotation.rev },
  };
}
