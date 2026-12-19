// The appliers of the commands of a board's annotations, its group frames and
// its notes (PRD FR-EDIT-12, plan note N140), as package annotation applies
// them. Their positions and sizes are kept to hundredths, as a node's are, and
// their texts in the canonical form that the server stores. A frame's move
// names the nodes that go with it, which its applier moves as a node.move
// does. An annotation that comes back from the trash comes to a board that the
// document cannot tell, so it has every board that it holds read again, as a
// node's restoration does.

import type { Annotation } from "@storycreep/shared/api";
import { type Appliers, canonical } from "../apply";
import type { Draft } from "../doc";
import { moveNodes, positionOf, rereadBoards, sizeOf, textOf } from "./node";

type Types =
  `annotation.${"create" | "update" | "move" | "delete" | "restore"}`;

function annotationOf(draft: Draft, id: string): Annotation | undefined {
  return draft.get("annotations", canonical(id));
}

export const annotationAppliers: Appliers<Types> = {
  "annotation.create": (draft, p) => {
    const text = textOf(p.text);
    draft.put(
      "annotations",
      {
        id: canonical(p.id),
        project_id: draft.project?.id ?? "",
        board_id: canonical(p.board_id),
        kind: p.kind,
        text: text.text,
        position: positionOf(p.position),
        size: sizeOf(p.size) ?? p.size,
        rev: 1,
        created_at: draft.time,
        updated_at: draft.time,
      },
      text.sure,
    );
  },
  "annotation.update": (draft, p) => {
    const annotation = annotationOf(draft, p.id);
    if (annotation === undefined) {
      return;
    }
    const text = p.text === undefined ? undefined : textOf(p.text);
    draft.put(
      "annotations",
      {
        ...annotation,
        ...(text === undefined ? {} : { text: text.text }),
        ...(p.size === undefined ? {} : { size: sizeOf(p.size) ?? p.size }),
        updated_at: draft.time,
      },
      text?.sure ?? true,
    );
  },
  "annotation.move": (draft, p) => {
    for (const place of p.annotations) {
      const annotation = annotationOf(draft, place.id);
      const position = positionOf(place.position);
      // The server changes only the annotations whose positions it changes.
      if (
        annotation !== undefined &&
        (annotation.position.x !== position.x ||
          annotation.position.y !== position.y)
      ) {
        draft.put("annotations", {
          ...annotation,
          position,
          updated_at: draft.time,
        });
      }
    }
    moveNodes(draft, p.nodes ?? []);
  },
  "annotation.delete": (draft, p) => {
    draft.remove("annotations", canonical(p.id));
  },
  "annotation.restore": (draft, p) => {
    if (annotationOf(draft, p.id) === undefined) {
      rereadBoards(draft);
    }
  },
};
