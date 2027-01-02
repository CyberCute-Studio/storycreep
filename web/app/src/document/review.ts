// What the review queue of the changes that the server refused for what they
// do reads of the device's queue (PRD FR-OFF-04, plan note N99): each queued
// change, a unit of replay, has an entity set, every entity that it writes or
// refers to, those that it expects no revision of too, as a connection's
// ends, a node's board, a jumper's target, or the target of a delete, so that
// a change that touches an entity whose change waits for the user's decision
// is held behind it, but not one that only refers to what it refers to, as
// another node of its board; and so that changes whose sets are pairwise
// disjoint can travel in one request of the command endpoint's list of
// batches (FR-API-03); and a decision to keep a change, or to restore what it
// changes, sends it anew, superseding the commands that the server refused.

import type { CommandBody, ErrorBody } from "@storycreep/shared/api";
import { canonicalAnyId } from "@storycreep/shared/ids";
import { expressionFields, placeOf } from "./doc";
import type { Refusal } from "./queue";

/** A command as the entity set reads it: its payload and the revisions that it expects. */
interface Named {
  readonly payload: unknown;
  readonly expected_rev?: Readonly<Record<string, number>>;
}

/**
 * The names of the project by which expressions name what they read and
 * write, as variables' and components' keys (PRD §5.8.3), which are no
 * entity's IDs, as members of an entity set, which no ID is (oneWord): a
 * change that changes what they name, as a variable's creation, rename, or
 * deletion, has namesChanged, and one that writes an expression's source,
 * which the server compiles against them as the change applies, or changes
 * what holds one, whose script a variable's deletion is refused for while
 * it names the variable, namesRead, so that neither overtakes the other,
 * nor one that changes names another that does, while two changes that only
 * write sources have nothing in common for it (sharedWith): namesRead is
 * to the names what a reference is to an entity (refersTo).
 */
export const namesChanged = "@names:changed";
/** The member of the entity set of a change that writes an expression's source, or changes what holds one (namesChanged). */
export const namesRead = "@names:read";

/**
 * The member of the entity set of a change that takes or frees a value that
 * no two of the project's entities have, but that no name of expressions is
 * (namesChanged), so that a change that frees one, as a board's new slug
 * frees its old, is never overtaken by one that takes it: a board's slug,
 * which board.create with a slug and board.set_slug write, and a component
 * type's key, which its creation with a key, component_type.set_key, its
 * deletion, and its restore take or free (keyedTypes). It has this member
 * alone in common with another set.
 */
export const keysChanged = "@keys:changed";

/**
 * The member of the entity set of a change that places a board, a folder, a
 * variable, a component, or a quest at the top of its tree, which reads the
 * order of the top's children, as one placed after the last does, or writes
 * it, as one given an order does, and which no ID stands for, as a folder's
 * does for its children (topPlaced): it has this member alone in common with
 * another set, so that two such changes are never reordered.
 */
export const atTop = "@top";

/**
 * The member of the entity set of a change whose reads the page cannot
 * pin to members of their own: a restore, which the server applies or
 * refuses as what holds the restored entity is in the trash or not, and
 * which brings back the folders above it, none of which the document
 * holds; the restoration of the draft from a release, and its undo, which
 * may change all of the draft; a change of whether the project is archived
 * or in the trash, which every change of the project reads; and a record of
 * the device's queue that was stored without its set. It has something in
 * common with every other set (intersects), so that such a change never
 * travels in a request with another, waits behind every change before it
 * that waits for the user, and holds every change after it while it waits
 * itself.
 */
export const projectWide = "@project";

/** The types of command whose entity sets have projectWide. */
const projectWideTypes: ReadonlySet<string> = new Set([
  "draft.restore",
  "draft.revert",
  "folder.restore",
  "board.restore",
  "node.restore",
  "node.restore_many",
  "connection.restore",
  "annotation.restore",
  "branch_output.restore",
  "variable.restore",
  "component_type.restore",
  "attribute.restore",
  "component.restore",
  "quest.restore",
  "quest_task.restore",
  "project.archive",
  "project.unarchive",
  "project.delete",
  "project.restore",
]);

/**
 * The field of the parent of the payload of each type of command that
 * places a child in a tree, which places it at the top where it is empty
 * or missing (atTop).
 */
const parentFields: Readonly<Record<string, string>> = {
  "board.create": "folder_id",
  "board.move": "folder_id",
  "folder.create": "parent_id",
  "folder.move": "parent_id",
  "variable.create": "folder_id",
  "variable.move": "folder_id",
  "component.create": "folder_id",
  "component.move": "folder_id",
  "quest.create": "folder_id",
  "quest.move": "folder_id",
};

/**
 * The types of command that read what expressions' names name without a
 * source in their payloads (namesRead): a node's duplicate, whose copies of
 * the node's scripts the server compiles, and a paste, which resolves the
 * clipboard's variables, components, and attribute definitions by their
 * keys at the board that it is pasted onto.
 */
const namesResolved: ReadonlySet<string> = new Set([
  "node.duplicate",
  "clipboard.paste",
]);

/** Reports whether command places a child at the top of its tree (atTop). */
function topPlaced(command: Named & { readonly type?: string }): boolean {
  const type = command.type ?? "";
  const field = Object.hasOwn(parentFields, type)
    ? parentFields[type]
    : undefined;
  if (field === undefined) {
    return false;
  }
  const parent = (command.payload as Record<string, unknown> | null)?.[field];
  return parent === undefined || parent === null || parent === "";
}

/** The prefix of a member of an entity set that is a reference to an entity, rather than the entity itself (refersTo). */
const reference = "@ref:";

/**
 * Returns the member of an entity set that is a reference to the entity of
 * id, as of a node to its board, of a connection to its ends, or of a
 * jumper to its target, which has the entity itself in common with another
 * set, as its deletion, which takes what it holds with it, or is refused
 * while anything refers to it, but not another reference to it, so that the
 * edits of two nodes of one board have nothing in common for their board.
 */
export function refersTo(id: string): string {
  return `${reference}${id}`;
}

/**
 * Returns the members of another entity set that member, one of a change's
 * entity set, has in common with it: an entity's ID itself, and a
 * reference to it; a reference to an entity, the entity's ID alone;
 * namesRead, namesChanged alone; namesChanged, both; and keysChanged,
 * atTop, and projectWide, each itself, though a set of projectWide has
 * something in common with every set, as intersects, and the document's
 * holding of the changes that wait (ProjectDocument.heldBehind), read it.
 */
export function sharedWith(member: string): readonly string[] {
  if (member === namesChanged) {
    return [namesChanged, namesRead];
  }
  if (member === namesRead) {
    return [namesChanged];
  }
  if (member === keysChanged || member === atTop || member === projectWide) {
    return [member];
  }
  if (member.startsWith(reference)) {
    return [member.slice(reference.length)];
  }
  return [member, refersTo(member)];
}

/**
 * The types of command that take or free a value that keysChanged stands
 * for, whatever their payloads, and those that do so where their payloads
 * give the value, rather than leave the server to pick one that is free.
 */
const keyedTypes: ReadonlySet<string> = new Set([
  "board.set_slug",
  "component_type.set_key",
  "component_type.delete",
  "component_type.restore",
]);
const keyedGiven: Readonly<Record<string, string>> = {
  "board.create": "slug",
  "component_type.create": "key",
};

/** Reports whether command takes or frees a value that keysChanged stands for. */
function keyed(command: Named & { readonly type?: string }): boolean {
  const type = command.type ?? "";
  if (keyedTypes.has(type)) {
    return true;
  }
  const field = Object.hasOwn(keyedGiven, type) ? keyedGiven[type] : undefined;
  const value =
    field === undefined
      ? undefined
      : (command.payload as Record<string, unknown> | null)?.[field];
  return typeof value === "string" && value !== "";
}

/**
 * Returns the entity set of a change of commands (PRD FR-OFF-04): the entity
 * of each ID that they expect a revision of, of each ID that their payloads
 * name anywhere, as an ID of the project's, as the IDs of the entities that
 * they create, of the node that a connection leaves, of the target of a
 * delete, and of a node that an expression's source names, and of changed,
 * the entities that the page saw them change as they were made, as the
 * connections of a node that a delete takes with it, each as the server
 * writes it, or as it is, where it does not decode, as the document's
 * canonical does; but only a reference (refersTo) to what their payloads only
 * refer to, as a node's board (referenceFields), and to each entity that
 * states, what the page held of the entities that they change, before them
 * and after, names, at any depth, but the state's own and the project's, as a
 * node's board, a connection's ends and output, a branch output's node, a
 * board's folder, a jumper's target, or a component that a text mentions, so
 * that a change of an entity is never overtaken by the deletion of what holds
 * it or what it refers to, nor by one that only the change lets the server
 * apply, as a folder's deletion once a board left it; namesRead, where they
 * write an expression's source that is not empty, or change what holds one,
 * as states have it, as a node's deletion, which lets the server delete a
 * variable that the node's script names, and namesChanged, where changesNames
 * says that they change what expressions' names name, and namesRead too where
 * they read them otherwise (namesResolved); keysChanged, where they take or
 * free a board's slug or a component type's key (keyed); atTop, where they
 * place a child at the top of its tree (topPlaced); projectWide, where they
 * restore an entity from the trash, or change whether the project is archived
 * or in it (projectWideTypes); and a branch output's branch, which its
 * deletion reads the other outputs of. A string of one word that begins with
 * the prefix of anything that the document holds, as nd_, is taken for an ID,
 * as a payload's text that does is very unlikely, and the set is then larger
 * than it needs be, which holds a change, or sends it alone, rather than let
 * it overtake one that it depends on.
 */
export function entitySetOf(
  commands: readonly (Named & { readonly type?: string })[],
  changed: Iterable<string> = [],
  changesNames = false,
  states: Iterable<unknown> = [],
): Set<string> {
  const set = new Set<string>();
  for (const command of commands) {
    for (const id of Object.keys(command.expected_rev ?? {})) {
      add(set, id);
    }
    const referred = new Set<string>();
    idsIn(command.payload, set, referred);
    for (const id of referred) {
      set.add(refersTo(id));
    }
    if (keyed(command)) {
      set.add(keysChanged);
    }
    if (topPlaced(command)) {
      set.add(atTop);
    }
    if (namesResolved.has(command.type ?? "")) {
      set.add(namesRead);
    }
    if (projectWideTypes.has(command.type ?? "")) {
      set.add(projectWide);
    }
  }
  for (const id of changed) {
    add(set, id);
  }
  for (const state of states) {
    if (typeof state !== "object" || state === null) {
      continue;
    }
    const named = new Set<string>();
    idsIn(state, named);
    const own = (state as { id?: unknown }).id;
    const self = new Set<string>();
    if (typeof own === "string") {
      add(self, own);
    }
    // A branch output's change is one of its branch, whose other outputs
    // the server reads as it deletes one, as the last conditional output
    // while there is an else, though the server keeps a revision of each.
    const branch = (state as { node_id?: unknown }).node_id;
    if (
      typeof own === "string" &&
      placeOf(own.toLowerCase())?.of === "output" &&
      typeof branch === "string"
    ) {
      add(set, branch);
    }
    for (const id of named) {
      if (
        !id.startsWith("@") &&
        !self.has(id) &&
        placeOf(id.toLowerCase())?.of !== "project"
      ) {
        set.add(refersTo(id));
      }
    }
    // What holds an expression that is not empty, before the change or
    // after, reads the project's names: the server refuses to delete a
    // variable or a component that a script outside the trash names by its
    // key (variable_in_use), as a script of a node that a change deletes, or
    // whose script it empties, which the page may hold as written, not
    // compiled, or compiled against names that changed since, and so names
    // by no ID of what it names.
    if (named.has(namesRead)) {
      set.add(namesRead);
    }
  }
  if (changesNames) {
    set.add(namesChanged);
  }
  return set;
}

/** A string of one word, which an ID is, of a prefix and its body. */
const oneWord = /^[a-z]+_[0-9a-z]+$/i;

/** Each word of a source that may be an ID, as a node reference's, whole. */
const wordsOfSource = /\b[a-z]+_[0-9a-z]+\b/gi;

/** The fields of a payload that hold an expression's source (doc.ts's expressionFields). */
const sourceFields: ReadonlySet<string> = new Set(expressionFields);

/**
 * The fields of a payload that only refer to the entities whose IDs they
 * hold (refersTo), as the state of what the command changes does: the board
 * that a node, a variable, or a paste goes onto, an element's speaker, the
 * node that a connection enters, a jumper's target, its board and its node,
 * what a text mentions or shows the value of (attrs), and what a clipboard
 * holds, which is a copy of its own, with what its nodes refer to, which the
 * server finds by its keys (namesRead). The server reads no more of such an
 * entity than that the project has it, whether it is in the trash, and, of a
 * node, its board, which never changes, so that two nodes of one board, or of
 * one speaker, have nothing in common for it, nor two connections into one
 * node, while a change of the entity itself, as its deletion, has. The keys
 * of a board's variables, which no two of them share, are the project's names
 * (namesChanged).
 *
 * An ID in any other field is the entity itself, as of one that the command
 * writes, or of which the server reads more, as a folder, whose children have
 * an order, the node that a connection leaves, whose connections have one, a
 * branch's outputs, or a component type's definitions.
 */
const referenceFields: ReadonlySet<string> = new Set([
  "board_id",
  "speaker_component_id",
  "to_node_id",
  "target",
  "attrs",
  "clipboard",
]);

/** Adds value to set as the ID of an entity that the document holds, as the server writes it, if it reads as one. */
function add(set: Set<string>, value: string): void {
  if (!oneWord.test(value) || placeOf(value.toLowerCase()) === undefined) {
    return;
  }
  try {
    set.add(canonicalAnyId(value));
  } catch {
    // As it is, as an ID that does not decode, which a fixture's may be,
    // and which the document's canonical keeps so too.
    set.add(value);
  }
}

/**
 * Adds to set each ID that value names, at any depth, as a key of an object
 * too, as a paste's map of IDs; and, of a field of an expression's source,
 * as a payload holds it, or of an expression, as a state holds it,
 * namesRead, of a source that is not empty, and each word of it that is an
 * ID, as a node reference's; but each ID in a field of referenceFields, at
 * any depth, to referred, where it is given.
 */
function idsIn(
  value: unknown,
  set: Set<string>,
  referred?: Set<string>,
  source = false,
  ids = set,
): void {
  if (
    source &&
    typeof value === "object" &&
    value !== null &&
    typeof (value as { source?: unknown }).source === "string"
  ) {
    // An expression as an entity's state holds it, its source with what the
    // server compiled of it, whose AST names what it resolved to by IDs.
    const { source: written, ...compiled } = value as { source: string };
    idsIn(written, set, referred, true, ids);
    idsIn(compiled, set, referred, false, ids);
  } else if (typeof value === "string" && source) {
    if (value !== "") {
      set.add(namesRead);
    }
    for (const word of value.match(wordsOfSource) ?? []) {
      add(ids, word);
    }
  } else if (typeof value === "string") {
    add(ids, value);
  } else if (Array.isArray(value)) {
    for (const item of value) {
      idsIn(item, set, referred, false, ids);
    }
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      add(ids, key);
      idsIn(
        item,
        set,
        referred,
        sourceFields.has(key),
        referenceFields.has(key) ? (referred ?? ids) : ids,
      );
    }
  }
}

/**
 * Returns the IDs of the folders above each folder of ids, as each of docs,
 * the document before a change and after it, holds them, each once: what a
 * change of a folder refers to (refersTo), as the server refuses to move a
 * folder into one inside it, so that it waits for the move of any of them.
 */
export function foldersAbove(
  docs: readonly {
    readonly folders: ReadonlyMap<string, { readonly parent_id?: string }>;
  }[],
  ids: Iterable<string>,
): Set<string> {
  const above = new Set<string>();
  for (const id of ids) {
    const place = placeOf(id);
    if (place?.of !== "kind" || place.kind !== "folders") {
      continue;
    }
    for (const doc of docs) {
      const seen = new Set([id]);
      let parent = doc.folders.get(id)?.parent_id;
      while (parent !== undefined && !seen.has(parent)) {
        seen.add(parent);
        above.add(parent);
        parent = doc.folders.get(parent)?.parent_id;
      }
    }
  }
  return above;
}

/** Reports whether a and b, entity sets, have a member in common (sharedWith), as every set has with one of projectWide. */
export function intersects(
  a: ReadonlySet<string>,
  b: ReadonlySet<string>,
): boolean {
  if (a.has(projectWide) || b.has(projectWide)) {
    return true;
  }
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const member of small) {
    for (const shared of sharedWith(member)) {
      if (large.has(shared)) {
        return true;
      }
    }
  }
  return false;
}

/** The type of the command that restores an entity from the project's trash, by its ID's prefix. */
const restoreTypes: Readonly<Record<string, CommandBody["type"]>> = {
  fld: "folder.restore",
  bd: "board.restore",
  nd: "node.restore",
  cn: "connection.restore",
  ann: "annotation.restore",
  var: "variable.restore",
  ct: "component_type.restore",
  cmp: "component.restore",
  bo: "branch_output.restore",
  atr: "attribute.restore",
  qst: "quest.restore",
  tsk: "quest_task.restore",
};

/**
 * Returns the type of the command that restores the entity of id from the
 * project's trash where it was, whose payload is its ID alone, or undefined
 * for an entity that none restores so, as the project, which a batch of its
 * own content cannot reach while it is in the trash.
 */
export function restoreTypeOf(id: string): CommandBody["type"] | undefined {
  // A value without a prefix, as a connection's port out, is no entity's ID.
  if (!oneWord.test(id)) {
    return undefined;
  }
  const prefix = id.slice(0, id.indexOf("_")).toLowerCase();
  return Object.hasOwn(restoreTypes, prefix) ? restoreTypes[prefix] : undefined;
}

/**
 * The fields of an entity's state that name what holds it in the project's
 * trash, with which it is there where it was not deleted itself, and which its
 * restore needs back first (holdersOf): a node's, a connection's, an
 * annotation's, or a board variable's board, a connection's nodes and the
 * output that it leaves, a branch output's branch, an attribute
 * definition's or a component's type, and a task's quest. A folder is no such
 * holder, as a restore brings back the folders above what it restores
 * itself. A branch output's state names no board, which holds its branch, and
 * which holdersOf is given.
 */
const holderFields = [
  "board_id",
  "from_node_id",
  "to_node_id",
  "from_port",
  "node_id",
  "component_type_id",
  "quest_id",
] as const;

/**
 * Returns the IDs of the entities that state, the state of an entity in the
 * project's trash as the server gave it, names as what may hold it there
 * (holderFields), each of a kind that a command restores (restoreTypeOf),
 * whose restore brings it back too, or does nothing where it is not in the
 * trash; and, of a branch output, whose branch comes back from the trash
 * only with its board, the boards of boards too, those whose content the
 * change of the output changes, as the page held them as it was made, of
 * which the branch's is one.
 */
export function holdersOf(
  state: Readonly<Record<string, unknown>>,
  boards: Iterable<string> = [],
): string[] {
  const holders: string[] = [];
  for (const field of holderFields) {
    const id = state[field];
    if (typeof id === "string" && restoreTypeOf(id) !== undefined) {
      holders.push(id);
    }
  }
  const own = state.id;
  if (typeof own === "string" && placeOf(own.toLowerCase())?.of === "output") {
    holders.push(...boards);
  }
  return holders;
}

/**
 * The prefixes of the IDs of the entities that a batch restores, in the order
 * that their restores go in it: each before what the server restores only once
 * it is back, as a board before its nodes, variables, outputs, connections,
 * and annotations, a node before its outputs and connections, an output before
 * its connections, a component type before its attribute definitions, and a
 * quest before its tasks, which it refuses otherwise ("restore the board
 * first").
 */
const restoreOrder = [
  "fld",
  "bd",
  "ct",
  "atr",
  "var",
  "nd",
  "bo",
  "cmp",
  "cn",
  "ann",
  "qst",
  "tsk",
];

/**
 * Returns ids, of entities in the project's trash, in the order that a batch
 * restores them in (restoreOrder), those of a kind in the order given.
 */
export function inRestoreOrder(ids: readonly string[]): string[] {
  const rank = (id: string) =>
    restoreOrder.indexOf(id.slice(0, id.indexOf("_")).toLowerCase());
  return [...ids].sort((a, b) => rank(a) - rank(b));
}

/** What a review item is about, which decides what the user may do of it (ProjectDocument.resolve). */
export type ReviewKind =
  /** The server changed what the change expects, which both still have: keep mine, keep theirs, or compare them side by side. */
  | "conflict"
  /** An entity that the change expects is in the project's trash: restore it and apply the change, or discard the change. */
  | "deleted"
  /** An entity that the change expects no longer exists, as one purged from the trash: discard the change. */
  | "gone"
  /** The server refused the change for what it does otherwise, as for a workspace's limit: send it again, or discard it. */
  | "refused";

/** A decision of the user's on a review item (ProjectDocument.resolve). */
export type ReviewChoice =
  /** Sends the change anew over the server's version, expecting its current revisions (keep-mine). */
  | "mine"
  /** Discards the change, keeping the server's version, into the discarded changes (keep-theirs). */
  | "theirs"
  /** Restores what the change expects from the trash and applies the change, in one batch. */
  | "restore"
  /** Sends a change that was refused otherwise again, as after the user freed room under a limit. */
  | "again"
  /** Discards the change into the discarded changes. */
  | "discard";

/** The choices that a review item of kind offers, the first of which is the one that keeps the user's change. */
export function choicesOf(kind: ReviewKind): readonly ReviewChoice[] {
  switch (kind) {
    case "conflict":
      return ["mine", "theirs"];
    case "deleted":
      return ["restore", "discard"];
    case "gone":
      return ["discard"];
    case "refused":
      return ["again", "discard"];
  }
}

/** A field of an entity of a review item, with what the change and the server each left of it. */
export interface ReviewField {
  field: string;
  /** What the page showed of it at the revision that the change expects. */
  base: unknown;
  /** What the change leaves of it. */
  mine: unknown;
  /** What the server has of it now. */
  theirs: unknown;
  /** Whether the change changes it. */
  changedMine: boolean;
  /** Whether it changed on the server since the revision that the change expects. */
  changedTheirs: boolean;
}

/** An entity that the server changed since the revision that a change expects, as a review item shows it. */
export interface ReviewEntity {
  id: string;
  /** changed, as the server has it outside the trash; deleted, in the trash; gone, no longer, as purged from it. */
  state: "changed" | "deleted" | "gone";
  /** The entity as the page showed it as the change was made, if it did. */
  base: Readonly<Record<string, unknown>> | undefined;
  /** The entity as the change leaves it, or undefined where it takes it away. */
  mine: Readonly<Record<string, unknown>> | undefined;
  /** The entity as the server has it now, or undefined where it has none. */
  theirs: Readonly<Record<string, unknown>> | undefined;
  /** Each field that either changed, in a stable order. */
  fields: readonly ReviewField[];
  /**
   * Each field of either version, those that neither changed too, in the
   * same order, as a side-by-side view lists them: as fields leaves them
   * out, not the revision and the times, nor what the page held of the
   * entity without having read it.
   */
  compared: readonly ReviewField[];
}

/** A change of the device's queue that the server refused for what it does, with the changes held behind it, as the review queue lists it. */
export interface ReviewItem {
  /** The ID of the queue's record of the change, by which the user's decision names it (ProjectDocument.resolve). */
  id: string;
  /** When the page made it. */
  time: string;
  /** Its commands, as the server refused them. */
  commands: readonly CommandBody[];
  kind: ReviewKind;
  /** The server's refusal, as it answered. */
  error: ErrorBody | undefined;
  /** The status of the server's answer. */
  status: number;
  /** Each entity whose revision the server found changed, for a conflict, a deletion, or an entity gone. */
  entities: readonly ReviewEntity[];
  /** The later changes of the queue held behind it, as they touch what it touches, in their order. */
  held: readonly {
    id: string;
    time: string;
    commands: readonly CommandBody[];
  }[];
  /** Whether a decision of the user's on it is being recorded. */
  resolving: boolean;
}

/**
 * A change that the user discarded from the review queue, which the device
 * keeps so that it can still be inspected (FR-OFF-04 AC2): the latest
 * droppedKept of the account's project.
 */
export interface DroppedBatch {
  /** The ID of the queue's record that it was. */
  id: string;
  /** When the page made it. */
  time: string;
  /** When the user discarded it. */
  dropped_at: string;
  /** Its commands, as the server last refused them. */
  commands: CommandBody[];
  /** theirs, as the user kept the server's version; discard, as the user discarded it otherwise. */
  choice: "theirs" | "discard";
  /** The server's refusal, as it answered. */
  refusal?: Refusal;
}

/** How many of a project's discarded changes the device keeps for the account, the latest. */
export const droppedKept = 100;
