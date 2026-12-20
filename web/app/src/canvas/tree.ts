// What the canvas's accessibility tree holds (PRD NFR-A11Y-03, plan note
// N70): the board's nodes, in the order that a reader reads the board in,
// from its top to its bottom, and across where two start at the same
// height, each named by what its card shows, its title, the line of its
// type, and its text's opening, a branch's outputs, or a jumper's target,
// and under each node the connections that leave it, in the order of its
// ports and of each port's choices, each named by the node that it enters,
// its label, and, of a branch's, the output that it leaves, and each with
// how many open threads of comments it has, which the canvas marks it with
// (plan item 74). Among the nodes are the board's group frames, each named by
// its label and how many nodes it holds, and its notes, each by its text
// (FR-EDIT-12). The canvas's pixels tell none of it to assistive
// technology; the tree (CanvasTree.tsx) is what does.

import type {
  Annotation,
  BranchOutput,
  Connection,
  Node,
} from "@storycreep/shared/api";
import type { NameSources } from "../content/textNames";
import { annotationText } from "./annotations";
import { choicesOfPort } from "./flow";
import {
  type LabelContext,
  type NodeLabels,
  oneLine,
  outputLabel,
  plainText,
  referenceNames,
  titleOf,
} from "./labels";
import { portsOf } from "./layout";
import type { NodeItem, Scene } from "./scene";
import { excerpt } from "./text";
import type { Rect } from "./viewport";

/** The messages that the tree names its items with. */
export type TreeKey =
  | "canvas.tree.frame"
  | "canvas.tree.note"
  | "canvas.tree.node"
  | "canvas.tree.node_body"
  | "canvas.tree.connection"
  | "canvas.tree.connection_labelled"
  | "canvas.tree.output_connection"
  | "canvas.tree.output_connection_labelled"
  | "canvas.tree.commented";

/** The page's messages, as the tree and the labels of cards read them. */
export type TreeMessages = (
  key: TreeKey | Parameters<LabelContext["t"]>[0],
  args?: Record<string, string | number>,
) => string;

/** Returns label with how many open threads of comments what it names has, count, where it has any, which the canvas marks it with. */
function withComments(label: string, count: number, t: TreeMessages): string {
  return count > 0 ? t("canvas.tree.commented", { label, count }) : label;
}

/** A node of the board, or an annotation, as the tree lists it. */
export interface TreeRow {
  id: string;
  /** What names it: what its card shows. */
  label: string;
  /** Its title, as its card shows it, which typing finds it by. */
  title: string;
  /** How many connections leave it, which are its children: none of an annotation. */
  leaving: number;
}

/** A connection that leaves a node, as the tree lists it under the node. */
export interface TreeChoice {
  id: string;
  label: string;
}

/** What is between the lines of a text that a name says on one line (oneLine), as a name is read. */
const betweenLines = "; ";

/** Returns what names a node whose card shows labels: its title, the line of its type, and what its card's body says, on one line, or its title alone, of a type that the canvas does not know, whose card shows no more (labelsOf), and how many open threads of comments its badge counts. */
export function nodeLabel(labels: NodeLabels, t: TreeMessages): string {
  if (labels.kind === "") {
    return withComments(labels.title, labels.comments ?? 0, t);
  }
  const body = oneLine(labels.body, betweenLines);
  return withComments(
    body === ""
      ? t("canvas.tree.node", { title: labels.title, kind: labels.kind })
      : t("canvas.tree.node_body", {
          title: labels.title,
          kind: labels.kind,
          body,
        }),
    labels.comments ?? 0,
    t,
  );
}

/** The most of an annotation's text, in code units, that names it in the tree, as a screen reader reads a name from its start to its end each time: the inspector has a longer note's whole. */
const annotationLength = 2000;

/** Returns what names an annotation: a frame's label and how many nodes it holds, or a note's text, at most annotationLength of it, on one line. */
function annotationLabel(
  annotation: Annotation,
  scene: Scene,
  t: TreeMessages,
): string {
  const text = excerpt(
    oneLine(annotationText(annotation.text), betweenLines),
    annotationLength,
  );
  return annotation.kind === "frame"
    ? t("canvas.tree.frame", {
        label: text === "" ? t("canvas.annotation.unlabelled") : text,
        count: scene.heldBy(annotation.id).nodes.length,
      })
    : t("canvas.tree.note", {
        text: text === "" ? t("canvas.annotation.empty") : text,
      });
}

/**
 * Returns what returns the rows of the tree of scene: its nodes, and its
 * annotations among them, in the order that a reader reads the board in, each
 * named by what describe returns of it, with how many connections leave it. A
 * node's name is made once for each state of the node, as an entity that did
 * not change is the same object, and made anew for all of them once labelling,
 * which counts the changes of the names that cards show of other things, as of
 * a speaker, or t, the page's messages, is another, so that a change of one
 * node of a board of thousands names one node anew.
 */
export function treeRows(): (
  scene: Scene,
  describe: (item: NodeItem) => NodeLabels,
  labelling: number,
  t: TreeMessages,
) => TreeRow[] {
  let names = new WeakMap<Node, { label: string; title: string }>();
  let made: { labelling: number; t: TreeMessages } | undefined;
  return (scene, describe, labelling, t) => {
    if (made === undefined || made.labelling !== labelling || made.t !== t) {
      names = new WeakMap();
      made = { labelling, t };
    }
    const leaving = new Map<string, number>();
    scene.connections.forEach((_, item) => {
      const from = item.connection.from_node_id;
      leaving.set(from, (leaving.get(from) ?? 0) + 1);
    });
    const items: { id: string; rect: Rect; of: NodeItem | Annotation }[] = [];
    scene.nodes.forEach((id, item) => {
      items.push({ id, rect: item.rect, of: item });
    });
    scene.annotations.forEach((id, item) => {
      items.push({ id, rect: item.rect, of: item.annotation });
    });
    items.sort(
      (a, b) =>
        a.rect.y - b.rect.y ||
        a.rect.x - b.rect.x ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    return items.map(({ id, of: item }) => {
      if (!("node" in item)) {
        // What a frame holds changes as its nodes do, so its name is made
        // each time, as of the few that a board has.
        return {
          id,
          label: annotationLabel(item, scene, t),
          title: annotationText(item.text),
          leaving: 0,
        };
      }
      let name = names.get(item.node);
      if (name === undefined) {
        const labels = describe(item);
        name = { label: nodeLabel(labels, t), title: labels.title };
        names.set(item.node, name);
      }
      return {
        id: item.node.id,
        label: name.label,
        title: name.title,
        leaving: leaving.get(item.node.id) ?? 0,
      };
    });
  };
}

/**
 * Returns the connections that leave each node of ids, of those that scene
 * draws, by the node's ID, without the nodes that none leaves, or that the
 * scene has not: in the order of the node's ports, an element's one, or a
 * branch's outputs, and of each port's choices (FR-EDIT-03 AC1), each named
 * by the node that it enters, as that node's card titles it, by its label,
 * as plain words, where it has one, and, of a branch's, by the row of the
 * output that it leaves, as the branch's card says it, and, after them,
 * those of a port that the node does not have, and with how many open
 * threads of comments it has, which comments returns. It reads the scene's
 * connections once for all of ids, rather than once for each.
 */
export function treeChoices(
  scene: Scene,
  view: NameSources,
  ids: ReadonlySet<string>,
  t: TreeMessages,
  comments: (id: string) => number = () => 0,
): Map<string, TreeChoice[]> {
  const of = new Map<string, TreeChoice[]>();
  if (ids.size === 0) {
    return of;
  }
  const names = referenceNames(view, scene.boardId);
  const leaving = new Map<string, Connection[]>();
  scene.connections.forEach((_, item) => {
    const from = item.connection.from_node_id;
    if (ids.has(from)) {
      const list = leaving.get(from);
      if (list === undefined) {
        leaving.set(from, [item.connection]);
      } else {
        list.push(item.connection);
      }
    }
  });
  for (const [id, connections] of leaving) {
    const node = scene.nodes.get(id)?.node;
    const choices =
      node === undefined
        ? []
        : choicesOfNode(scene, names, node, connections, t, comments);
    if (choices.length > 0) {
      of.set(id, choices);
    }
  }
  return of;
}

/** Returns the connections of leaving, which leave node, as the tree lists them under it (treeChoices), their labels naming what they refer to by names, of the board's. */
function choicesOfNode(
  scene: Scene,
  names: Pick<LabelContext, "componentName" | "valueName">,
  node: Node,
  leaving: readonly Connection[],
  t: TreeMessages,
  comments: (id: string) => number,
): TreeChoice[] {
  const choices: TreeChoice[] = [];
  const list = (c: Connection, output: BranchOutput | undefined) => {
    const to = scene.nodes.get(c.to_node_id)?.node;
    const target = to === undefined ? c.to_node_id : titleOf(to, t);
    const label = oneLine(plainText(c.label, names), betweenLines);
    choices.push({
      id: c.id,
      label: withComments(
        output === undefined
          ? label === ""
            ? t("canvas.tree.connection", { target })
            : t("canvas.tree.connection_labelled", { target, label })
          : label === ""
            ? t("canvas.tree.output_connection", {
                output: outputLabel(output, t),
                target,
              })
            : t("canvas.tree.output_connection_labelled", {
                output: outputLabel(output, t),
                target,
                label,
              }),
        comments(c.id),
        t,
      ),
    });
  };
  const ports = portsOf(node);
  for (const port of ports) {
    const output =
      node.type === "branch"
        ? node.outputs?.find((o) => o.id === port)
        : undefined;
    for (const c of choicesOfPort(leaving, port)) {
      list(c, output);
    }
  }
  // A connection that leaves the node by a port that it does not have, as
  // an output in the trash, which the canvas draws from the node's middle
  // (layout.ts's portPoint), is listed after the others, by the node that
  // it enters alone, so that the node holds as many as its row counts
  // (treeRows), and each that is drawn can be reached.
  const others = new Set(
    leaving.map((c) => c.from_port).filter((port) => !ports.includes(port)),
  );
  for (const port of [...others].sort()) {
    for (const c of choicesOfPort(leaving, port)) {
      list(c, undefined);
    }
  }
  return choices;
}

/**
 * Returns the place in rows of the row that the letter typed finds from
 * the place from: the next after it whose title starts with the letter,
 * whatever its case, around the list's end to its start, and so the row at
 * from itself where no other starts so; none where no title starts so. It
 * is of the one letter, and of none typed before it, so that the same
 * letter again goes on to the next row that starts with it.
 */
export function typedRow(
  rows: readonly Pick<TreeRow, "title">[],
  from: number,
  letter: string,
): number | undefined {
  const start = letter.toLocaleLowerCase();
  if (start === "") {
    return undefined;
  }
  for (let n = 1; n <= rows.length; n++) {
    const i = (((from + n) % rows.length) + rows.length) % rows.length;
    if (rows[i].title.toLocaleLowerCase().startsWith(start)) {
      return i;
    }
  }
  return undefined;
}
