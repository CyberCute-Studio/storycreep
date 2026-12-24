// How a project's document follows the server (PRD §10.6: the store applies
// commands locally first, and reconciles with the server's operations by
// seq). An operation, the batch of commands that the server applied as its
// project's next seq, with the revisions that it left of every entity that it
// changed, is applied to the document through the shared appliers (apply.ts),
// and then held to its revisions: what the appliers changed takes the
// revision that the server gave it; what they changed that the server did
// not change is set back; and what the server changed that the appliers did
// not surely change is read from the server (toRead), as is a part whose
// entities came back without revisions of their own (reread). A document that
// holds an entity at a revision that the operation's is not past keeps it, as
// one read from the server since, which may have seen later operations, and
// what went with it, without a revision of its own (Draft.passed).
//
// What the server is read for comes back later than the operations after it
// may: an entity, or a part's list, is merged by its revision, the higher
// winning, and the read's fields at the same one, which correct what the
// appliers were not sure of; one that the document saw go, as to the trash,
// is not brought back by an answer to a read that began before it went
// (Doc.gone).

import type {
  Attribute,
  BranchOutput,
  CommandResultBody,
  ComponentType,
  Node,
} from "@storycreep/shared/api";
import { compareChildren } from "../project/orderkey";
import {
  type AnyCommand,
  applyCommands,
  canonical,
  expectedOf,
  inOrder,
} from "./apply";
import {
  type Doc,
  Draft,
  type Entities,
  type Kind,
  nodeOfOutput,
  type Part,
  type Project,
  partOf,
  placeOf,
  typeOfAttribute,
} from "./doc";

/** A batch that the server applied, as an operation of the real-time channel or the answer to the page's own batch. */
export interface Operation {
  seq: number;
  commands: readonly AnyCommand[];
  revisions: readonly { id: string; rev: number }[];
  /** When it applied, as the server's timestamps say it, or as near as the page knows. */
  time: string;
}

/**
 * The entities that operations changed while a read was under way, by their
 * IDs, as a set, or a map of them to the revisions that the operations gave.
 */
export type Changed = Pick<ReadonlySet<string>, "has">;

/** What applying an operation leaves to do. */
export interface Reconciled {
  doc: Doc;
  /** The entities to read from the server, by their IDs. */
  toRead: Set<string>;
  /** Those of toRead that doc holds as of before the operation, at a revision before the one that it gave them. */
  behind: ReadonlySet<string>;
  /** The parts to read again. */
  reread: Set<Part>;
  /** Whether to read the project anew, with every part that the document holds (Draft.readAnew), and so all of toRead and reread too. */
  anew: boolean;
  /** The parts that the operation took out of the document whole, as a board's once it is in the trash. */
  dropped: ReadonlySet<Part>;
  /** The keys of the mutes that the operation changed (muteKey), which a read of the mutes under way keeps as the operation left them. */
  mutes: ReadonlySet<string>;
}

/** An entity of any place, with what all of them have. */
interface Revised {
  id: string;
  rev: number;
}

/** Returns the entity of id that doc holds, wherever it lives, or undefined. */
export function entityOf(doc: Doc, id: string): Revised | undefined {
  const place = placeOf(id);
  switch (place?.of) {
    case "project":
      return doc.project?.id === id ? doc.project : undefined;
    case "kind":
      return doc[place.kind].get(id);
    case "output":
      return nodeOfOutput(doc.nodes, id)?.outputs?.find((o) => o.id === id);
    case "attribute":
      return typeOfAttribute(doc.componentTypes, id)?.attributes.find(
        (a) => a.id === id,
      );
  }
  return undefined;
}

/**
 * Returns the entity that doc holds of each of ids, as entityOf does, the
 * branch outputs and the attribute definitions found through one index of
 * the nodes' and the types', built once one is asked for, rather than by
 * looking through every node, or type, for each, as for the hundreds of
 * outputs whose conditions a variable's rename compiles anew.
 */
export function entitiesOf(
  doc: Doc,
  ids: Iterable<string>,
): Map<string, Revised | undefined> {
  let nested: Map<string, Revised> | undefined;
  const found = new Map<string, Revised | undefined>();
  for (const id of ids) {
    const of = placeOf(id)?.of;
    if (of === "output" || of === "attribute") {
      nested ??= nestedIndex(doc);
      found.set(id, nested.get(id));
    } else {
      found.set(id, entityOf(doc, id));
    }
  }
  return found;
}

/** Returns the branch outputs of doc's nodes and the attribute definitions of its types, by their IDs, each the first that holds it, as entityOf finds it. */
function nestedIndex(doc: Doc): Map<string, Revised> {
  const index = new Map<string, Revised>();
  const add = (children: readonly Revised[]) => {
    for (const child of children) {
      if (!index.has(child.id)) {
        index.set(child.id, child);
      }
    }
  };
  for (const node of doc.nodes.values()) {
    add(node.outputs ?? []);
  }
  for (const type of doc.componentTypes.values()) {
    add(type.attributes);
  }
  return index;
}

/** A document that is being written by ID, which copies each of its maps that it changes once. */
class Writer {
  private draft: Draft;
  private readonly seq: number;
  /** Whether it has written anything, without which it leaves the document as it was (finish). */
  private wrote = false;

  constructor(doc: Doc, time: string) {
    this.draft = new Draft(doc, time);
    this.seq = doc.seq;
  }

  /**
   * The document as written so far, whose maps the writes after it go on
   * changing, so that the entities of a list are merged in one copy of
   * each map, rather than one for each: it is read before the next write,
   * and never kept.
   */
  get doc(): Doc {
    return this.draft.finish(this.seq);
  }

  /** Sets the entity of id to entity, or takes it out for undefined, without regard to what it held. */
  set(id: string, entity: Revised | undefined): void {
    this.wrote = true;
    const place = placeOf(id);
    switch (place?.of) {
      case "project":
        if (entity !== undefined) {
          this.draft.project = entity as Project;
        }
        return;
      case "kind":
        if (entity === undefined) {
          this.draft.remove(place.kind, id);
        } else {
          this.draft.putQuietly(place.kind, entity as Entities[Kind]);
        }
        return;
      case "output": {
        // The node that the output names holds it, if any does, rather than
        // each node be looked through for it.
        const output = entity as BranchOutput | undefined;
        const named = output && this.draft.get("nodes", output.node_id);
        const owner = named?.outputs?.some((o) => o.id === id)
          ? named
          : (nodeOfOutput(this.draft.all("nodes"), id) ?? named);
        if (owner !== undefined) {
          this.draft.putQuietly(
            "nodes",
            withNested(owner, "outputs", id, output),
          );
        }
        return;
      }
      case "attribute": {
        const attribute = entity as Attribute | undefined;
        const named =
          attribute &&
          this.draft.get("componentTypes", attribute.component_type_id);
        const owner = named?.attributes.some((a) => a.id === id)
          ? named
          : (typeOfAttribute(this.draft.all("componentTypes"), id) ?? named);
        if (owner !== undefined) {
          this.draft.putQuietly(
            "componentTypes",
            withNested(owner, "attributes", id, attribute),
          );
        }
        return;
      }
    }
  }

  gone(id: string, rev: number, seq: number): void {
    this.wrote = true;
    this.draft.markGone(id, rev, seq);
  }

  back(id: string): void {
    this.wrote = true;
    this.draft.unmarkGone(id);
  }

  finish(seq: number): Doc {
    return this.wrote || seq !== this.seq
      ? this.draft.finish(seq)
      : this.draft.base;
  }
}

/**
 * Returns the nested entities of children, of an owner's field, in their
 * order, as the server lists them and the page shows them, whatever order
 * they were put together in, as where one of them is set back to what the
 * document held of it, whose key is another than the one that put it there.
 */
function ordered(
  field: "outputs" | "attributes",
  children: readonly Revised[],
): Revised[] {
  return field === "outputs"
    ? inOrder(children as BranchOutput[])
    : [...(children as Attribute[])].sort(compareChildren);
}

/**
 * Returns owner with entity as its one nested entity of id under field, or
 * none for undefined, as of one that the appliers added to an owner that had
 * it already.
 */
function withNested<
  O extends Node | ComponentType,
  F extends O extends Node ? "outputs" : "attributes",
>(owner: O, field: F, id: string, entity: Revised | undefined): O {
  const list = ((owner as unknown as Record<string, unknown>)[field] ??
    []) as Revised[];
  const next = list.filter((e) => e.id !== id);
  if (entity !== undefined) {
    next.push(entity);
  } else if (next.length === list.length) {
    return owner;
  }
  return { ...owner, [field]: ordered(field, next) };
}

/**
 * Returns doc with the entity of id set to entity, or taken out for
 * undefined, whatever revision it held, if doc holds its part.
 */
export function withEntity(
  doc: Doc,
  id: string,
  entity: Revised | undefined,
): Doc {
  return withEntities(doc, [[id, entity]]);
}

/** Returns doc with each entity of entities, by its ID, set as withEntity sets one, in their order, in one copy of each map. */
export function withEntities(
  doc: Doc,
  entities: Iterable<readonly [string, Revised | undefined]>,
): Doc {
  const out = new Writer(doc, "");
  for (const [id, entity] of entities) {
    out.set(id, entity);
  }
  return out.finish(doc.seq);
}

/**
 * Reports whether doc would hold the entity of id, which it does not, were
 * it read from the server: the project's, and one of a kind of a part that
 * it holds. A node, a connection, or an annotation, whose board the ID does
 * not tell, is not; an applier that adds those to a board that it cannot tell
 * has the board's part read again (Draft.reread).
 */
function wouldHold(doc: Doc, id: string): boolean {
  const place = placeOf(id);
  switch (place?.of) {
    case "project":
      return doc.project?.id === id;
    case "kind":
      switch (place.kind) {
        case "folders":
          return (
            doc.parts.has("tree") ||
            doc.parts.has("variables") ||
            doc.parts.has("components")
          );
        case "boards":
          return doc.parts.has("tree");
        case "variables":
          return doc.parts.has("variables");
        case "componentTypes":
        case "components":
          return doc.parts.has("components");
      }
  }
  return false;
}

/**
 * Returns ids with those of nested entities, a branch output or an attribute
 * definition, after the others: an owner, as a node, is set whole, with its
 * nested entities as they were before or as the appliers left them, so a
 * nested entity that changed is set after it, into it, rather than its
 * revision, or its change, be set back by its owner's, whatever the order of
 * the batch's commands.
 */
export function ownersFirst(ids: Iterable<string>): string[] {
  const nested = (id: string) => {
    const of = placeOf(id)?.of;
    return of === "output" || of === "attribute";
  };
  const all = [...ids];
  return [...all.filter((id) => !nested(id)), ...all.filter(nested)];
}

/**
 * Returns the entities of revs, what a batch left each at, that the document
 * has as of that already, or later, as read since, or as a refusal of
 * another batch gave it, as held says, which is what the document holds of
 * them: what it has holds the batch's change of them, and what changed after
 * it, so the batch's change is passed over, with what went with it
 * (Draft.passed).
 */
function passedOver(
  revs: ReadonlyMap<string, number>,
  held: ReadonlyMap<string, Revised | undefined>,
): Set<string> {
  const passed = new Set<string>();
  for (const [id, rev] of revs) {
    const was = held.get(id);
    if (was !== undefined && was.rev >= rev) {
      passed.add(id);
    }
  }
  return passed;
}

/** The field of the payload of each type of command that creates a nested entity that names its owner. */
const ownerFields: Readonly<Record<string, string>> = {
  "attribute.create": "component_type_id",
  "branch_output.create": "node_id",
};

/**
 * Returns the ID of what command creates, as its payload names it, and of
 * the owner of a nested entity, or undefined for a command that creates
 * nothing, or, as a paste, what no applier predicts.
 */
function creationOf({
  type,
  payload,
}: AnyCommand): { id: string; owner?: string } | undefined {
  if (!type.endsWith(".create") && type !== "node.duplicate") {
    return undefined;
  }
  const given = (payload ?? {}) as Record<string, unknown>;
  const owner = Object.hasOwn(ownerFields, type)
    ? given[ownerFields[type]]
    : undefined;
  return typeof given.id !== "string"
    ? undefined
    : {
        id: canonical(given.id),
        ...(typeof owner === "string" ? { owner: canonical(owner) } : {}),
      };
}

/**
 * Returns the revision that the server had of the entity of id as a batch
 * applied, which left it at left: the one that the batch expected of it, as
 * expected gives those, or, of one that it changed without expecting it, the
 * one before left. A batch may have changed such an entity more than once,
 * from an earlier revision, which its answer does not tell from another
 * session's change before it.
 */
function appliedOver(
  id: string,
  left: number,
  expected: ReadonlyMap<string, number>,
): number {
  return expected.get(id) ?? left - 1;
}

/**
 * Applies op to doc, which must be as of the seq before op's, and returns the
 * document as of op's seq, with what it leaves to read from the server. held
 * is what doc holds of each entity that op's revisions name, as entitiesOf
 * finds it, which a caller that has found it already passes, rather than it
 * be found again. behind gives the revision that the server had, as of doc,
 * of each entity that doc has as of before an operation before op
 * (Reconciled.behind): one that doc has at an earlier revision still stays
 * as doc has it until it is read, op's change of it too, as doc does not
 * have what changed in between, which would else show as it was at op's
 * revision, and the next batch write over it unasked. own says that op is of
 * a batch of the page's own, whose change of such an entity shows all the
 * same, at the revision that doc has, as it did before op came
 * (applyPending).
 */
export function applyOperation(
  doc: Doc,
  op: Operation,
  held?: ReadonlyMap<string, Revised | undefined>,
  behind: ReadonlyMap<string, number> = new Map(),
  own = false,
): Reconciled {
  const revs = new Map<string, number>();
  for (const r of op.revisions) {
    revs.set(canonical(r.id), r.rev);
  }
  held ??= entitiesOf(doc, revs.keys());
  const passed = passedOver(revs, held);
  const draft = new Draft(doc, op.time, passed);
  applyCommands(draft, op.commands);
  const applied = draft.finish(op.seq);
  const after = entitiesOf(applied, draft.changes.keys());
  const out = new Writer(applied, op.time);
  const toRead = new Set<string>();
  const left = new Set<string>();
  const reread = new Set(draft.rereads);
  for (const id of ownersFirst(draft.changes.keys())) {
    const change = draft.changes.get(id) as { sure: boolean };
    const rev = revs.get(id);
    if (rev === undefined || passed.has(id)) {
      // The server did not change it, or the document has it as of a later
      // operation already, as read since.
      out.set(id, rev === undefined ? entityOf(doc, id) : held.get(id));
      continue;
    }
    const now = after.get(id);
    if (now === undefined) {
      // A nested entity is taken out of its owner, which may have been set
      // back with it.
      if (change.sure) {
        out.set(id, undefined);
        out.gone(id, rev, op.seq);
      } else {
        toRead.add(id);
      }
      continue;
    }
    const was = held.get(id);
    if (was !== undefined && was.rev < (behind.get(id) ?? was.rev)) {
      out.set(id, own ? { ...now, rev: was.rev } : was);
      toRead.add(id);
      left.add(id);
      continue;
    }
    // What the appliers were not sure of is the server's at the operation's
    // revision too, as the next batch that changes it expects, which the
    // read of it corrects, as the read's fields at the same revision win
    // (mergeEntity), rather than a batch expecting the revision before be
    // refused, and compared with what the appliers predicted.
    if (!change.sure) {
      toRead.add(id);
    }
    out.set(id, { ...now, rev });
    out.back(id);
  }
  // What went with another, without a revision of its own, as a connection
  // with its node to the trash, is marked gone, though no revision of the
  // operation names it, so that the list of a read that began before, which
  // still has it, does not bring it back (wentSince). One that doc has as of
  // before an operation before op is gone as of the revision that this gave
  // it, and read once more, from after op, which tells whether it went: it
  // may have been of another since, as a connection moved to another node.
  for (const [id, rev] of draft.quiet) {
    if (!draft.changes.has(id) && entityOf(applied, id) === undefined) {
      const at = Math.max(rev, behind.get(id) ?? rev);
      out.gone(id, at, op.seq);
      if (at > rev) {
        toRead.add(id);
      }
    }
  }
  for (const [id, rev] of revs) {
    if (draft.changes.has(id)) {
      continue;
    }
    const was = held.get(id);
    if (was !== undefined ? was.rev < rev : wouldHold(applied, id)) {
      toRead.add(id);
      if (was !== undefined) {
        left.add(id);
      }
    }
  }
  return {
    doc: out.finish(op.seq),
    toRead,
    behind: left,
    reread,
    anew: draft.anew,
    dropped: draft.dropped,
    mutes: draft.mutesChanged,
  };
}

/**
 * Applies the commands of a batch of the page's own that the server has not
 * confirmed by seq yet to doc, as the page shows it, made by author, the
 * page's user, where the page knows it, and, once the server has answered
 * that it applied it, gives what the appliers changed the revisions of the
 * answer, so that the next command expects them, as the operation's do once
 * it applies (applyOperation). The answer may come before the operations
 * before the batch's, so what the batch changed of an entity that doc has as
 * of before the revision that the batch applied over (appliedOver) shows at
 * the revision that doc has: what another session changed in between, which
 * doc does not show, is then what the next command is refused for, and
 * compared with, or sent again past, rather than written over unasked, as no
 * queued batch is moved past it either (moveQueued). What doc has as of the
 * answer already, or later, as a refusal of a later batch gave it, stays as
 * doc has it, as the operation leaves it too: the batch's change over it
 * would show, at that revision, or at the answer's, what another session has
 * changed since, and have the next change written over that unasked. So does
 * what the answer gives no revision of, as the batch changed nothing of it,
 * where doc has it as of the revision that the batch expected, or later, as
 * of a name that another session had given the entity before the batch did,
 * and has changed since. An answer of already_applied gives the revisions
 * that the entities have now, which tells the same of what doc has as of
 * them, but not what the batch left, whose revisions it then does not give.
 * What the batch creates, and doc has already, tells that the server applied
 * the batch, whole, as each is, though no answer came to it, as where the
 * page read the project again since: doc has that as the batch left it, or
 * later, so it stays as doc has it too, and is not created again, without
 * what it was given since, nor are the nested entities that the batch gave
 * it, of which one that it lacks went since. Anything else that the batch
 * creates, and doc lacks, is created, as doc need not have read where it is.
 * A document of before a database restored from a backup has nothing as of a
 * batch that applied since, whatever its revisions (Doc.outdated).
 */
export function applyPending(
  doc: Doc,
  commands: readonly AnyCommand[],
  time: string,
  answer?: Pick<CommandResultBody, "status" | "revisions">,
  author?: string,
): Doc {
  const revs = new Map<string, number>();
  for (const r of answer?.revisions ?? []) {
    revs.set(canonical(r.id), r.rev);
  }
  const expected = expectedOf(commands);
  // The revision that the batch left each entity at: of one that it expects,
  // and that its answer gives none of, as it changed nothing of it, the one
  // that it expects.
  const leftAt = new Map([...(answer === undefined ? [] : expected), ...revs]);
  const creations = commands.map(creationOf);
  const held = entitiesOf(
    doc,
    new Set([...leftAt.keys(), ...creations.flatMap((c) => c?.id ?? [])]),
  );
  const outdated = doc.outdated === true;
  const passed = outdated ? new Set<string>() : passedOver(leftAt, held);
  const made = new Set(
    creations.flatMap((c) =>
      outdated || c === undefined || held.get(c.id) === undefined ? [] : c.id,
    ),
  );
  for (const id of made) {
    passed.add(id);
  }
  const draft = new Draft(doc, time, passed, author);
  applyCommands(
    draft,
    commands.filter((_, i) => {
      const c = creations[i];
      return (
        c === undefined ||
        !(made.has(c.id) || (c.owner !== undefined && made.has(c.owner)))
      );
    }),
  );
  const applied = draft.finish(doc.seq);
  const out = new Writer(applied, time);
  const ids = new Set([...leftAt.keys(), ...made]);
  const entities = entitiesOf(applied, ids);
  for (const id of ownersFirst(ids)) {
    if (!draft.changes.has(id)) {
      continue;
    }
    // A nested entity is set, or taken out, after its owner, which may have
    // been set back with it.
    const entity = entities.get(id);
    const left = revs.get(id);
    if (passed.has(id)) {
      out.set(id, held.get(id));
    } else if (
      entity !== undefined &&
      left !== undefined &&
      answer?.status === "applied"
    ) {
      const was = held.get(id)?.rev;
      const behind =
        was !== undefined && !outdated && was < appliedOver(id, left, expected);
      out.set(id, { ...entity, rev: behind ? was : left });
    } else {
      out.set(id, entity);
    }
  }
  return out.finish(doc.seq);
}

/** Returns the field of an entity of kind that holds its nested entities, each with a revision of its own: a node's branch outputs, or a type's attribute definitions, or undefined for none. */
export function nestedFieldOf(
  kind: Kind,
): "outputs" | "attributes" | undefined {
  return kind === "nodes"
    ? "outputs"
    : kind === "componentTypes"
      ? "attributes"
      : undefined;
}

/** Returns the field of the entity of id that holds its nested entities, as nestedFieldOf does. */
function nestedField(id: string): "outputs" | "attributes" | undefined {
  const place = placeOf(id);
  return place?.of === "kind" ? nestedFieldOf(place.kind) : undefined;
}

/** Returns the nested entities of owner under field, or none. */
export function nestedOf(
  owner: Revised,
  field: "outputs" | "attributes",
): Revised[] {
  const list = (owner as unknown as Record<string, unknown>)[field];
  return Array.isArray(list) ? (list as Revised[]) : [];
}

/**
 * Reports whether the entity of id went from doc at rev or later, by an
 * operation that a read that began once doc was as of seq since began
 * before, so that the read, which found it at rev, may have found it as it
 * was before.
 */
function wentSince(doc: Doc, id: string, rev: number, since: number): boolean {
  const gone = doc.gone.get(id);
  return gone !== undefined && since < gone.seq && rev <= gone.rev;
}

/**
 * Returns doc with entity, of id, as the server answered a read of it that
 * began once doc was as of seq since, or undefined if the server answered
 * that it has none (404): the higher revision wins, and the read's fields at
 * the same one, and one that went from the document since the read began
 * stays gone, unless the server has it at a later revision, as once it came
 * back. changedSince holds the entities that operations changed while the
 * read was under way.
 */
export function mergeEntity(
  doc: Doc,
  id: string,
  entity: Revised | undefined,
  since: number,
  changedSince: Changed = new Set(),
): Doc {
  const out = new Writer(doc, "");
  mergeInto(out, id, entity, since, changedSince);
  return out.finish(doc.seq);
}

/** Merges entity, of id, into what out has written, as mergeEntity does. */
function mergeInto(
  out: Writer,
  id: string,
  entity: Revised | undefined,
  since: number,
  changedSince: Changed,
): void {
  const held = entityOf(out.doc, id);
  mergeOne(out, id, entity, since);
  // A node's branch outputs and a type's attribute definitions have
  // revisions of their own, which a change of theirs does not give their
  // owner, so each is merged by its own, as one that came back from the
  // trash, whose owner's revision is the same.
  const field = nestedField(id);
  const owner = entityOf(out.doc, id);
  if (field === undefined || entity === undefined || owner === undefined) {
    return;
  }
  const nested = nestedOf(entity, field);
  if (owner !== held) {
    // The owner, of a later revision, was set as the read found it, with
    // its nested entities as they were then: each that the document holds
    // is set back to what it holds, which may be later, as an operation
    // that applied while the read was under way left it, before each is
    // merged by its own revision; one that went from the document since the
    // read began stays gone; and one that the read does not have, which an
    // operation put in since, is kept.
    const was = new Map(
      (held === undefined ? [] : nestedOf(held, field)).map((c) => [c.id, c]),
    );
    const read = new Set(nested.map((c) => c.id));
    const doc = out.doc;
    const children = [
      ...nested.flatMap((c) => {
        const kept = was.get(c.id);
        if (kept !== undefined) {
          return [kept];
        }
        return wentSince(doc, c.id, c.rev, since) ? [] : [c];
      }),
      ...[...was.values()].filter(
        (c) => !read.has(c.id) && changedSince.has(c.id),
      ),
    ];
    out.set(id, { ...owner, [field]: ordered(field, children) } as Revised);
  }
  for (const child of nested) {
    mergeOne(out, child.id, child, since);
  }
}

/**
 * Returns the entity of id that doc holds, as entityOf does, a nested one
 * looked for first in the owner that entity names, rather than in each.
 */
function heldOf(
  doc: Doc,
  id: string,
  entity: Revised | undefined,
): Revised | undefined {
  const of = placeOf(id)?.of;
  if (entity !== undefined && (of === "output" || of === "attribute")) {
    const found =
      of === "output"
        ? doc.nodes
            .get((entity as BranchOutput).node_id)
            ?.outputs?.find((o) => o.id === id)
        : doc.componentTypes
            .get((entity as Attribute).component_type_id)
            ?.attributes.find((a) => a.id === id);
    if (found !== undefined) {
      return found;
    }
  }
  return entityOf(doc, id);
}

/** Merges entity, of id, into what out has written, as mergeEntity does, without its nested entities. */
function mergeOne(
  out: Writer,
  id: string,
  entity: Revised | undefined,
  since: number,
): void {
  const doc = out.doc;
  const held = heldOf(doc, id, entity);
  if (entity === undefined) {
    if (held !== undefined) {
      out.set(id, undefined);
      out.gone(id, held.rev, since);
    }
    return;
  }
  if (held !== undefined && held.rev > entity.rev) {
    return;
  }
  let merged = entity;
  if (held !== undefined && held.rev === entity.rev) {
    // The server has the same state of it at the same revision, which the
    // read answers: what the document holds otherwise, as what the appliers
    // predicted of a change that they were not sure of, as the key of order
    // that a create left to the server, takes the read's, and what the read
    // leaves out, as the description and the values that the list of the
    // components does not answer, is kept.
    merged = { ...held, ...entity };
    if (equal(merged, held)) {
      return;
    }
  }
  if (held === undefined && wentSince(doc, id, entity.rev, since)) {
    // It went at that revision or later, by an operation that the read
    // began before, so the read may have found it as it was before.
    return;
  }
  const place = placeOf(id);
  if (
    place?.of === "kind" &&
    !doc.parts.has(partOf(place.kind, entity as Entities[Kind]) as Part)
  ) {
    return;
  }
  out.set(id, merged);
  out.back(id);
}

/** Reports whether a and b are the same JSON value, whatever the order of their objects' fields. */
export function equal(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (
    typeof a !== "object" ||
    typeof b !== "object" ||
    a === null ||
    b === null ||
    Array.isArray(a) !== Array.isArray(b)
  ) {
    return false;
  }
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((v, i) => equal(v, other[i]));
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return (
    keys.length === Object.keys(y).length &&
    keys.every((k) => Object.hasOwn(y, k) && equal(x[k], y[k]))
  );
}

/**
 * Returns doc with the entities of kind that a list of part answered, read
 * once doc was as of seq since, merged as mergeEntity merges each, and
 * without those of part that it holds that the list did not, which went
 * from the part before the list was read, unless the document has them as
 * of an operation after since, as one created since. The list is merged in
 * one copy of each map that it changes, rather than one for each entity.
 */
export function mergeList<K extends Kind>(
  doc: Doc,
  kind: K,
  part: Part,
  items: readonly Entities[K][],
  since: number,
  changedSince: Changed,
): Doc {
  const out = new Writer(doc, "");
  const listed = new Set<string>();
  for (const item of items) {
    listed.add(item.id);
    mergeInto(out, item.id, item, since, changedSince);
  }
  for (const [id, entity] of [...out.doc[kind]]) {
    if (
      !listed.has(id) &&
      partOf(kind, entity as Entities[K]) === part &&
      !changedSince.has(id)
    ) {
      out.set(id, undefined);
    }
  }
  return out.finish(doc.seq);
}
