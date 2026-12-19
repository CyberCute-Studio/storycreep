// What the canvas writes on a node's card at a zoom that shows text (PRD
// FR-EDIT-01 AC4): its title, a line of its type, and an element's text as
// plain text, a branch's outputs, or a jumper's target. The rich-text
// editor of item 61 shows a text whole, with its marks; the card shows its
// opening, as plain words.

import type {
  Annotation,
  BranchOutput,
  Connection,
  Node,
  RichTextBlock,
  RichTextDoc,
  RichTextInline,
} from "@storycreep/shared/api";
import type { TFunction } from "i18next";
import { type NameSources, valueNamer } from "../content/textNames";
import { canonical } from "../document/apply";
import type { Doc, Part } from "../document/doc";
import { annotationText } from "./annotations";
import { type JumperTarget, type TargetLookup, targetOf } from "./targets";
import { clip, excerpt, excerptLength } from "./text";

/** What a card shows of a node, as text. */
export interface NodeLabels {
  title: string;
  /** The node's type, an element's kind and speaker, whether it is an ending, and which entries it is. */
  kind: string;
  /** An element's text, a branch's outputs, one to a line, or a jumper's target. */
  body: string;
  /** Whether the node is a jumper whose target was deleted, which its card is drawn as broken for (FR-EDIT-05 AC1). */
  broken?: boolean;
  /** How many open threads of comments the node has, which its card's badge counts, and the tree says (plan item 74); none for 0. */
  comments?: number;
}

/** What labels read from the page: its messages, and the names of what a node refers to. */
export interface LabelContext {
  t: (key: LabelKey, args?: Record<string, string>) => string;
  /** Returns the name of the component of id, if the project's document has it. */
  componentName: (id: string) => string | undefined;
  /**
   * Returns the name of the value that a value reference of ref and
   * attribute shows, as an expression of the board names it, as gold or
   * elara.trust (valueNamer, in content/textNames.ts), if the project's
   * document has it.
   */
  valueName: (ref: string, attribute: string | undefined) => string | undefined;
  /** Returns what the target of node, a jumper, is (targets.ts). */
  target: (node: Node) => JumperTarget;
  /** Returns the name of the board of id, if the project's document has it. */
  boardName: (id: string) => string | undefined;
  /** Returns which entries the node of id is, of its board's and the project's, if it is either (entriesOf). */
  entryOf: (id: string) => EntryRole | undefined;
}

/**
 * Which entries a node is (PRD FR-PROJ-02, §8.4): its board's entry node,
 * where the flow starts as it enters the board without a node to go to; the
 * project's entry, where a game's start() with no arguments starts the
 * flow; or both.
 */
export type EntryRole = "board" | "project" | "both";

/**
 * The nodes of a board that are entries, by their IDs: the board's entry
 * node, and the node of the board where the project's entry starts the
 * flow, if either is of the board.
 */
export interface BoardEntries {
  board?: string;
  project?: string;
}

/**
 * Returns the nodes of the board of boardId that are entries, as view, the
 * project's document, has the board and the project: the board's entry
 * node, and, of a project whose entry is of the board, the entry's node,
 * or, of an entry without one, the board's entry node, where the flow
 * starts then (PRD §8.4). The project's entry is kept as it was sent, its
 * IDs' letters in either case (the document's appliers), so its IDs are
 * read as the server writes them.
 */
export function entriesOf(
  view: Pick<Doc, "boards" | "project">,
  boardId: string,
): BoardEntries {
  const board = view.boards.get(boardId)?.entry_node_id;
  const entry = view.project?.entry;
  const project =
    entry !== undefined && canonical(entry.board_id) === boardId
      ? (canonical(entry.node_id) ?? board)
      : undefined;
  return {
    ...(board === undefined ? {} : { board }),
    ...(project === undefined ? {} : { project }),
  };
}

/** Returns which of entries, a board's (entriesOf), the node of id is, if it is either. */
export function entryRoleOf(
  entries: BoardEntries,
  id: string,
): EntryRole | undefined {
  const board = entries.board === id;
  const project = entries.project === id;
  return board && project
    ? "both"
    : board
      ? "board"
      : project
        ? "project"
        : undefined;
}

/** The parts of the project's document that the names that cards show are of: its speakers, and the variables that their texts show, and that the script view's conditions name, which the canvas and the script view read as they open. */
export const nameParts: readonly Part[] = ["components", "variables"];

/** What a card's labels read of the project's document, beyond its node: the names of what the node refers to, and the entries of its board and of the project, which its line of its type says. */
export type LabelSources = Pick<
  Doc,
  "nodes" | "components" | "componentTypes" | "variables" | "boards" | "project"
>;

/**
 * Returns the names that the plain text of a node's text or a connection's
 * label, of the board of boardId, shows of what it refers to, as view, the
 * project's document, has them: a mention's component's name, and a value
 * reference's value's name, as an expression of the board names it.
 */
export function referenceNames(
  view: NameSources,
  boardId: string,
): Pick<LabelContext, "componentName" | "valueName"> {
  return {
    componentName: (id) => view.components.get(id)?.name,
    valueName: valueNamer(view, boardId),
  };
}

/**
 * Returns what labels of the board of boardId read of view, the project's
 * document, as it is when they are read, with the page's messages, t:
 * every name that a card shows, of what its node refers to, each of which
 * namesChanged follows, so that what cards read and what writes them
 * again, once it changes, are the same names, here; and a jumper's target,
 * as view and targets tell of it (targetOf), whose change the scene and the
 * target's reads tell of; and the entries of the board, and the project's
 * on it, found once (entriesOf), which namesChanged follows too.
 */
export function labelContext(
  view: LabelSources,
  boardId: string,
  t: LabelContext["t"],
  targets?: TargetLookup,
): LabelContext {
  const entries = entriesOf(view, boardId);
  return {
    t,
    ...referenceNames(view, boardId),
    target: (node) => targetOf(node, view, targets),
    boardName: (id) => view.boards.get(id)?.name,
    entryOf: (id) => entryRoleOf(entries, id),
  };
}

/**
 * Reports whether a name that labelContext reads of the board of boardId
 * changed from before to after, the project's document before and after a
 * change, of a component, its name or its key, which a value reference of
 * its attribute shows, an attribute definition's key, a variable, its key,
 * or its scope, board, or trash, which tell whether it shadows another's
 * name (valueNamer), or a board, its name, or which of the board's nodes
 * are its entry and the project's, which the line of a node's type says
 * (entriesOf), rather than anything else of them, as a component's
 * description, or another board's entry node, whose change would write
 * every card anew for nothing; but the titles of nodes, which the board's
 * jumpers alone show, and which the scene follows for them
 * (Scene.targetsVersion), rather than the title of every node of the
 * project, whose map changes with each change of any of them.
 */
export function namesChanged(
  before: LabelSources,
  after: LabelSources,
  boardId: string,
): boolean {
  return (
    namesDiffer(
      before.components,
      after.components,
      (c) => `${c.name}\n${c.key}`,
    ) ||
    namesDiffer(before.componentTypes, after.componentTypes, (type) =>
      type.attributes.map((a) => `${a.id} ${a.key}`).join("\n"),
    ) ||
    namesDiffer(
      before.variables,
      after.variables,
      (v) => `${v.key}\n${v.scope}\n${v.board_id ?? ""}\n${v.deleted_at ?? ""}`,
    ) ||
    namesDiffer(before.boards, after.boards, (b) => b.name) ||
    !sameEntries(entriesOf(before, boardId), entriesOf(after, boardId))
  );
}

/** Reports whether a and b, a board's entries (entriesOf), are the same nodes. */
function sameEntries(a: BoardEntries, b: BoardEntries): boolean {
  return a.board === b.board && a.project === b.project;
}

/** The messages that a card's labels use. */
export type LabelKey =
  | "canvas.node.untitled"
  | "canvas.node.dialogue"
  | "canvas.node.dialogue_by"
  | "canvas.node.narration"
  | "canvas.node.branch"
  | "canvas.node.jumper"
  | "canvas.node.kind_ending"
  | "canvas.node.kind_board_entry"
  | "canvas.node.kind_project_entry"
  | "canvas.node.kind_entry_both"
  | "canvas.node.jumper_to"
  | "canvas.node.jumper_to_on"
  | "canvas.node.jumper_to_board"
  | "canvas.node.jumper_none"
  | "canvas.node.jumper_broken"
  | "canvas.node.output_if"
  | "canvas.node.output_elseif"
  | "canvas.node.output_else"
  | "canvas.node.no_outputs"
  | "canvas.annotation.empty"
  | "canvas.annotation.frame"
  | "canvas.annotation.note"
  | "canvas.annotation.unlabelled";

/** The most columns of an annotation's text that names it, as in the inspector's heading. */
const annotationNameLength = 60;

/** Returns what names annotation, a frame's label, or the opening of a note's text, on one line, or that it has none. */
export function annotationName(
  annotation: Pick<Annotation, "kind" | "text">,
  t: LabelContext["t"],
): string {
  const text = oneLine(annotationText(annotation.text));
  if (text !== "") {
    return clip(text, annotationNameLength);
  }
  return annotation.kind === "frame"
    ? t("canvas.annotation.unlabelled")
    : t("canvas.annotation.empty");
}

/** Returns the name of the kind of annotation. */
export function annotationType(
  annotation: Pick<Annotation, "kind">,
  t: LabelContext["t"],
): string {
  return annotation.kind === "frame"
    ? t("canvas.annotation.frame")
    : t("canvas.annotation.note");
}

/**
 * Returns the title of node as its card shows it, and so as what else names
 * it on the canvas, as the inspector and the editor of its text: untitled,
 * for one without.
 */
export function titleOf(
  node: Pick<Node, "title">,
  t: LabelContext["t"],
): string {
  return node.title === "" ? t("canvas.node.untitled") : node.title;
}

/** Returns what names connection, by the titles of the nodes of nodes that it leaves and enters. */
export function connectionName(
  connection: Pick<Connection, "from_node_id" | "to_node_id">,
  nodes: ReadonlyMap<string, Pick<Node, "title">>,
  t: TFunction,
): string {
  const end = (id: string) => {
    const node = nodes.get(id);
    return node === undefined ? t("boards.untitled_node") : titleOf(node, t);
  };
  return t("inspector.connection_ends", {
    from: end(connection.from_node_id),
    to: end(connection.to_node_id),
  });
}

/**
 * Returns the name of the type of node, an element's of its kind, as its
 * card's line of its type names it without a speaker, and the inspector's
 * subtitle names it: none, of a type that the canvas does not know.
 */
export function typeOf(
  node: Pick<Node, "type" | "kind">,
  t: LabelContext["t"],
): string {
  switch (node.type) {
    case "element":
      return node.kind === "narration"
        ? t("canvas.node.narration")
        : t("canvas.node.dialogue");
    case "branch":
      return t("canvas.node.branch");
    case "jumper":
      return t("canvas.node.jumper");
    default:
      return "";
  }
}

/**
 * Returns the line of node's type, as its card writes it, the canvas's tree
 * says it, and the script view shows it: which entries it is (entryOf), in
 * words, which are what marks an entry on its card, never a colour
 * (NFR-A11Y-05), first, so that a card, which cuts the line to its width,
 * cuts a long speaker's name rather than them; and then an element's kind,
 * with its speaker, and whether it is an ending, and of another type its
 * name (typeOf). A node of a type that the canvas does not know has none.
 */
export function kindOf(
  node: Node,
  c: Pick<LabelContext, "t" | "componentName" | "entryOf">,
): string {
  const kind = kindWithoutEntries(node, c);
  if (kind === "") {
    return kind;
  }
  switch (c.entryOf(node.id)) {
    case "board":
      return c.t("canvas.node.kind_board_entry", { kind });
    case "project":
      return c.t("canvas.node.kind_project_entry", { kind });
    case "both":
      return c.t("canvas.node.kind_entry_both", { kind });
    default:
      return kind;
  }
}

/** Returns the line of node's type without its entries: an element's kind, with its speaker, and whether it is an ending, and of another type its name (typeOf). */
function kindWithoutEntries(
  node: Node,
  c: Pick<LabelContext, "t" | "componentName">,
): string {
  if (node.type !== "element") {
    return typeOf(node, c.t);
  }
  const speaker =
    node.speaker_component_id === undefined
      ? undefined
      : c.componentName(node.speaker_component_id);
  const kind =
    node.kind === "narration" || speaker === undefined
      ? typeOf(node, c.t)
      : c.t("canvas.node.dialogue_by", { speaker });
  return node.is_ending ? c.t("canvas.node.kind_ending", { kind }) : kind;
}

/** Returns what a card shows of node. */
export function labelsOf(node: Node, c: LabelContext): NodeLabels {
  const title = titleOf(node, c.t);
  switch (node.type) {
    case "element":
      return { title, kind: kindOf(node, c), body: plainText(node.text, c) };
    case "branch": {
      const outputs = node.outputs ?? [];
      return {
        title,
        kind: kindOf(node, c),
        body:
          outputs.length === 0
            ? c.t("canvas.node.no_outputs")
            : outputs.map((o) => outputLabel(o, c.t)).join("\n"),
      };
    }
    case "jumper": {
      const target = c.target(node);
      return {
        title,
        kind: kindOf(node, c),
        body: targetLabel(target, c),
        ...(target.state === "gone" ? { broken: true } : {}),
      };
    }
    default:
      // A type that the canvas does not know, as a newer server's may send
      // to a page loaded before it, shows its title alone, rather than
      // labels that each frame would throw at, leaving the board blank.
      return { title, kind: "", body: "" };
  }
}

/**
 * Returns what a branch's card says of output on its row, and so what else
 * names it, as the inspector: its kind, and, of a conditional output, its
 * condition, on one line.
 */
export function outputLabel(
  output: Pick<BranchOutput, "kind" | "condition">,
  t: LabelContext["t"],
): string {
  const condition = oneLine(output.condition?.source ?? "");
  if (output.kind === "if") {
    return t("canvas.node.output_if", { condition });
  }
  if (output.kind === "elseif") {
    return t("canvas.node.output_elseif", { condition });
  }
  return t("canvas.node.output_else");
}

/**
 * Returns what a jumper's card, and what else names its target, as its
 * inspector, says of target (PRD FR-EDIT-05): that it has none; the title
 * of the node that it goes to, as that node's own card shows it, untitled
 * as there, with the name of its board where that is another than the
 * jumper's; that its target was deleted; or, of a node that the page has
 * not read yet, as of a board that it has not opened, the name of its
 * board, which the project's tree, read with the board's page, has, or, of
 * a board that the tree does not have either, the node's ID.
 */
export function targetLabel(
  target: JumperTarget,
  c: Pick<LabelContext, "t" | "boardName">,
): string {
  switch (target.state) {
    case "none":
      return c.t("canvas.node.jumper_none");
    case "gone":
      return c.t("canvas.node.jumper_broken");
    case "found": {
      const title = titleOf(target, c.t);
      const board = target.elsewhere ? c.boardName(target.boardId) : undefined;
      return board === undefined
        ? c.t("canvas.node.jumper_to", { target: title })
        : c.t("canvas.node.jumper_to_on", { target: title, board });
    }
    case "unknown": {
      const board =
        target.boardId === undefined ? undefined : c.boardName(target.boardId);
      return board === undefined
        ? c.t("canvas.node.jumper_to", { target: target.nodeId })
        : c.t("canvas.node.jumper_to_board", { board });
    }
  }
}

/** Reports whether a, a card's labels, shows the same as b, those that it was drawn with, or none, of a card not drawn yet. */
export function sameLabels(a: NodeLabels, b: NodeLabels | undefined): boolean {
  return (
    b !== undefined &&
    a.title === b.title &&
    a.kind === b.kind &&
    a.body === b.body &&
    (a.broken ?? false) === (b.broken ?? false) &&
    (a.comments ?? 0) === (b.comments ?? 0)
  );
}

/**
 * Reports whether the name that cards show of an entity, as name reads it,
 * as a component's name or a variable's key, differs between the maps
 * before and after, or an entity came or went, rather than anything else of
 * them, as a component's description, which cards do not show: each entity
 * that did not change is the same object in both, as the document copies
 * an entity only as it writes it.
 */
export function namesDiffer<T>(
  before: ReadonlyMap<string, T>,
  after: ReadonlyMap<string, T>,
  name: (entity: T) => string,
): boolean {
  if (before === after) {
    return false;
  }
  if (before.size !== after.size) {
    return true;
  }
  for (const [id, entity] of after) {
    const was = before.get(id);
    if (was !== entity && (was === undefined || name(was) !== name(entity))) {
      return true;
    }
  }
  return false;
}

/**
 * Returns source on one line, as a card's row shows a condition: each run
 * of its whitespace as one space, and its lines, without those that are
 * empty, apart by between, a space unless it is told another, as the
 * canvas's tree tells it for what a name says (tree.ts).
 */
export function oneLine(source: string, between = " "): string {
  return source
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line !== "")
    .join(between);
}

/**
 * Returns the plain text of doc, its paragraphs one to a line, at most
 * excerptLength characters of it: a value's reference as its value's name
 * in braces, as the server's plain text writes it, without its format, and
 * a mention as its component's name after an @.
 */
export function plainText(
  doc: RichTextDoc | undefined,
  c: Pick<LabelContext, "componentName" | "valueName">,
): string {
  if (doc === undefined) {
    return "";
  }
  const lines: string[] = [];
  let length = 0;
  const blocks = (content: RichTextBlock[]) => {
    for (const block of content) {
      if (length >= excerptLength) {
        return;
      }
      if (block.type === "paragraph") {
        const line = (block.content ?? []).map((i) => inline(i, c)).join("");
        lines.push(line);
        length += line.length + 1;
      } else if (block.type === "bulletList" || block.type === "orderedList") {
        for (const item of block.content) {
          blocks(item.content);
        }
      }
      // A block of a type that the canvas does not know, as a newer
      // server's may send to a page loaded before it, shows nothing, rather
      // than content that it may not have, which labels, and then each
      // frame, would throw at, leaving the board blank, as a node's type
      // that it does not know shows its title alone (labelsOf).
    }
  };
  blocks(doc.content);
  // Whole characters, as a reader sees them, as the card's lines cut it
  // (text.ts): a cut within one, as between the two code units of an emoji,
  // or a letter and its accent, would leave a part of it, which a font
  // draws as a broken glyph.
  return excerpt(lines.join("\n").trim());
}

function inline(
  i: RichTextInline,
  c: Pick<LabelContext, "componentName" | "valueName">,
): string {
  switch (i.type) {
    case "text":
      return i.text;
    case "hardBreak":
      return "\n";
    case "mention":
      return `@${c.componentName(i.attrs.id) ?? "…"}`;
    case "memberMention":
      // Only a comment's body mentions a member, which the server refuses
      // in a node's text and a connection's label.
      return "";
    case "valueRef":
      return `{${c.valueName(i.attrs.ref, "attribute" in i.attrs ? i.attrs.attribute : undefined) ?? "…"}}`;
  }
}
