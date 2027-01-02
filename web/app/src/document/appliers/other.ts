// The appliers of the clipboard's paste (PRD FR-EDIT-07), of the restoration of
// the draft from a release and its undo (FR-SNAP-05), of the validation's
// mutes (FR-VAL-02), of the saved play states (FR-PLAY-05), and of the threaded
// comments (FR-COMMENT-01). A paste's nodes, outputs, and connections are the
// clipboard's, but what their texts, speakers, covers, targets, and expressions
// become depends on what the destination's names resolve to, the trash among
// them, and on what the server compiles, so the applier predicts none of them:
// the store reads the board's content again, which brings them all in a few
// lists, where an unsure prediction of each of a thousand nodes and their
// connections would have the store read each apart. A restoration names the
// release alone, whose content the page does not hold, and its undo the
// restoration, so their appliers have the store read the project anew. A mute
// is in no entity's body, but changes the revision of the entity whose finding
// it mutes, unless it changes nothing, as a mute with the reason that the
// finding has, which the store then sets back, as the operation's revisions do
// not name it; the document holds the mutes apart (Doc.mutes), as the server
// lists them, which a mute's applier changes as the server does, by whom the
// draft says made it, and where it cannot say, as of an operation, the store
// reads the mutes again, as the server lists them with who muted each and when.
// A play state is no part of the document: play mode reads the project's list
// of them as a query of its own, which the store reads again as an operation of
// them applies (followed), so their appliers change nothing, and neither is a
// comment, which the server reads to the page as the project's threads, so that
// its appliers change nothing either. Nor does the document hold the project's
// quests and their tasks (FR-QUEST-01), which no page shows yet, so that
// theirs change nothing too.

import type { MuteItem } from "@storycreep/shared/api";
import { type Appliers, canonical } from "../apply";
import { boardPart, type Draft, muteKey, nodeOfOutput, placeOf } from "../doc";
import { renames, settled, withField } from "./node";

type Types =
  | "clipboard.paste"
  | "draft.restore"
  | "draft.revert"
  | "validation.mute"
  | "validation.unmute"
  | "play_state.create"
  | "play_state.rename"
  | "play_state.set_state"
  | "play_state.delete"
  | "play_state.restore"
  | "comment.create"
  | "comment.edit"
  | "comment.delete"
  | "comment.restore"
  | "comment.resolve"
  | "comment.unresolve"
  | "quest.create"
  | "quest.rename"
  | "quest.set_key"
  | "quest.describe"
  | "quest.set_completes_itself"
  | "quest.move"
  | "quest.delete"
  | "quest.restore"
  | "quest_task.create"
  | "quest_task.rename"
  | "quest_task.set_key"
  | "quest_task.set_optional"
  | "quest_task.move"
  | "quest_task.delete"
  | "quest_task.restore";

/** Changes nothing of the document, which holds no play state, no comment, and no quest. */
function none(): void {}

/** Changes the entity of entityId, whose finding a mute changes, as the server changes it: its revision alone. */
function touchOwner(draft: Draft, entityId: string): void {
  const id = canonical(entityId);
  const place = placeOf(id);
  if (place?.of === "output") {
    const node = nodeOfOutput(draft.all("nodes"), id);
    const output = node?.outputs?.find((o) => o.id === id);
    if (node === undefined || output === undefined) {
      return;
    }
    const next = { ...output, updated_at: draft.time };
    const outputs = node.outputs?.map((o) => (o.id === id ? next : o));
    if (draft.putQuietly("nodes", withField(node, "outputs", outputs))) {
      draft.changed(id, settled(draft, next));
    }
    return;
  }
  switch (place?.of === "kind" ? place.kind : undefined) {
    case "nodes": {
      const node = draft.get("nodes", id);
      if (node !== undefined) {
        const next = { ...node, updated_at: draft.time };
        draft.put("nodes", next, settled(draft, next));
      }
      return;
    }
    case "connections": {
      const connection = draft.get("connections", id);
      if (connection !== undefined) {
        const next = { ...connection, updated_at: draft.time };
        draft.put("connections", next, settled(draft, next));
      }
      return;
    }
    case "variables": {
      const variable = draft.get("variables", id);
      if (variable !== undefined) {
        draft.put("variables", { ...variable, updated_at: draft.time });
      }
      return;
    }
    case "boards": {
      const board = draft.get("boards", id);
      if (board !== undefined) {
        draft.put("boards", { ...board, updated_at: draft.time });
      }
      return;
    }
  }
}

/** The types of the entities that a mute may be of, by the prefixes of their IDs. */
const muteOwners: Readonly<Record<string, MuteItem["entity_type"]>> = {
  nd: "node",
  cn: "connection",
  bo: "branch_output",
  var: "variable",
  bd: "board",
};

/**
 * Mutes code on the entity of entityId with reason, as the server does: a
 * mute that the entity has of the code with the reason already stays as it
 * is, with when and by whom it was made, and any other is made by the
 * draft's author, at its time; where the draft does not know its author, as
 * of an operation, the store reads the mutes again, as the server lists
 * them, by whom and when.
 */
function setMute(
  draft: Draft,
  entityId: string,
  code: MuteItem["code"],
  reason: string,
): void {
  const id = canonical(entityId);
  const type = muteOwners[id.slice(0, id.indexOf("_"))];
  const key = muteKey(id, code);
  if (type === undefined || draft.mute(key)?.mute.reason === reason) {
    return;
  }
  const mute: MuteItem["mute"] = { reason, muted_at: draft.time };
  if (draft.author !== undefined) {
    mute.muted_by = draft.author;
  } else {
    draft.reread("mutes");
  }
  draft.setMute(key, { entity_type: type, entity_id: id, code, mute });
}

/**
 * Unmutes code on the entity of entityId, as the server does, and records
 * the unmute where the document holds no mute of it, as while its first
 * read of the mutes is under way, which may have found the mute before the
 * unmute, and keeps it out (mergeMutes).
 */
function unsetMute(draft: Draft, entityId: string, code: string): void {
  draft.setMute(muteKey(canonical(entityId), code), undefined);
}

export const otherAppliers: Appliers<Types> = {
  "clipboard.paste": (draft, p) => {
    draft.reread(boardPart(canonical(p.board_id)));
    // The paste creates nodes, which node references may name.
    renames(
      draft,
      Object.values(p.ids)
        .map((id) => canonical(id))
        .filter((id) => {
          const place = placeOf(id);
          return place?.of === "kind" && place.kind === "nodes";
        }),
    );
  },
  "draft.restore": (draft) => draft.readAnew(),
  "draft.revert": (draft) => draft.readAnew(),
  "validation.mute": (draft, p) => {
    touchOwner(draft, p.entity_id);
    setMute(draft, p.entity_id, p.code, p.reason);
  },
  "validation.unmute": (draft, p) => {
    touchOwner(draft, p.entity_id);
    unsetMute(draft, p.entity_id, p.code);
  },
  "play_state.create": none,
  "play_state.rename": none,
  "play_state.set_state": none,
  "play_state.delete": none,
  "play_state.restore": none,
  "comment.create": none,
  "comment.edit": none,
  "comment.delete": none,
  "comment.restore": none,
  "comment.resolve": none,
  "comment.unresolve": none,
  "quest.create": none,
  "quest.rename": none,
  "quest.set_key": none,
  "quest.describe": none,
  "quest.set_completes_itself": none,
  "quest.move": none,
  "quest.delete": none,
  "quest.restore": none,
  "quest_task.create": none,
  "quest_task.rename": none,
  "quest_task.set_key": none,
  "quest_task.set_optional": none,
  "quest_task.move": none,
  "quest_task.delete": none,
  "quest_task.restore": none,
};
