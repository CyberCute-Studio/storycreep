// What the canvas draws of a board (PRD FR-EDIT-01, FR-EDIT-11): its nodes,
// its connections, and its annotations, its group frames and its notes
// (FR-EDIT-12), as the project's document holds them, each with where it
// is on the board, in a spatial index, so that drawing the part of a board
// that the canvas shows takes the time of what it shows, not of the whole
// board. The scene follows the document: each change of it updates only the
// nodes and connections that changed, which the document's copy-on-write
// entities tell, as an entity that did not change is the same object. It
// finds them by reading each of the document's nodes and connections, of
// every board, as the document copies their whole maps for each change in
// any case, and builds, indexes, and counts as changed only those.

import type { Annotation, Connection, Node } from "@storycreep/shared/api";
import type { Doc } from "../document/doc";
import { annotationRect, labelHeight } from "./annotations";
import {
  type Curve,
  connectionCurve,
  curveBounds,
  curveDistance,
  nodeRect,
  sameCurve,
} from "./layout";
import { GridIndex } from "./spatial";
import { type Point, type Rect, sameRect, union } from "./viewport";

/** A node of the scene. */
export interface NodeItem {
  node: Node;
  rect: Rect;
  /** Where the node is in the order that the canvas draws, and finds, nodes in: later is above. */
  order: number;
}

/** A connection of the scene, between two nodes that it has. */
export interface ConnectionItem {
  connection: Connection;
  curve: Curve;
  /** The rectangle of the board that its curve takes, as the spatial index holds it. */
  bounds: Rect;
}

/** An annotation of the scene. */
export interface AnnotationItem {
  annotation: Annotation;
  rect: Rect;
}

/** What a rectangle of the board shows. */
export interface Shown {
  nodes: NodeItem[];
  connections: ConnectionItem[];
  annotations: AnnotationItem[];
}

/** What of the document a scene holds of its board. */
export type SceneDoc = Pick<Doc, "nodes" | "connections" | "annotations">;

/** No nodes, which a scene shows in place of none of the document's (Scene.sync). */
const noNodes: ReadonlyMap<string, Node> = new Map();

/** No annotations, as noNodes. */
const noAnnotations: ReadonlyMap<string, Annotation> = new Map();

/** Returns the distance from p to r, none within it. */
function distanceTo(r: Rect, p: Point): number {
  return Math.hypot(
    Math.max(r.x - p.x, 0, p.x - (r.x + r.width)),
    Math.max(r.y - p.y, 0, p.y - (r.y + r.height)),
  );
}

/** Returns the distance from p to the nearest of r's edges, from within it or from outside. */
function distanceToEdge(r: Rect, p: Point): number {
  return (
    distanceTo(r, p) ||
    Math.max(
      0,
      Math.min(p.x - r.x, r.x + r.width - p.x, p.y - r.y, r.y + r.height - p.y),
    )
  );
}

/**
 * Reports whether frame holds r whole, its edges included, in whole
 * hundredths of a unit, as the server keeps places and sizes: the place and
 * the size of either, added up as doubles, may differ in the last bit where
 * their edges are the same one, as 448.16 + 192 and 0.16 + 640 do.
 */
function holds(frame: Rect, r: Rect): boolean {
  const end = (at: number, size: number) => Math.round((at + size) * 100);
  return (
    r.x >= frame.x &&
    r.y >= frame.y &&
    end(r.x, r.width) <= end(frame.x, frame.width) &&
    end(r.y, r.height) <= end(frame.y, frame.height)
  );
}

/**
 * Orders annotations as the canvas draws them, each over those before it: the
 * frames under the notes, and the larger of two frames under the smaller, as
 * a frame inside another is, then by their IDs, so that whichever was made
 * first changes nothing.
 */
function byDepth(a: AnnotationItem, b: AnnotationItem): number {
  const rank = (i: AnnotationItem) => (i.annotation.kind === "frame" ? 0 : 1);
  const area = (i: AnnotationItem) => i.rect.width * i.rect.height;
  return (
    rank(a) - rank(b) ||
    (rank(a) === 0 ? area(b) - area(a) : 0) ||
    (a.annotation.id < b.annotation.id
      ? -1
      : a.annotation.id > b.annotation.id
        ? 1
        : 0)
  );
}

/** The nodes, the connections, and the annotations of one board, as the project's document holds them. */
export class Scene {
  readonly nodes = new GridIndex<NodeItem>();
  readonly connections = new GridIndex<ConnectionItem>();
  readonly annotations = new GridIndex<AnnotationItem>();
  /** The connections of each node, that leave it or enter it. */
  private readonly linked = new Map<string, Set<string>>();
  private nodesSeen: ReadonlyMap<string, Node> | undefined;
  private connectionsSeen: ReadonlyMap<string, Connection> | undefined;
  private annotationsSeen: ReadonlyMap<string, Annotation> | undefined;
  /** The annotations that the scene shows in place of the document's, as sync last took them. */
  private annotationsShown: ReadonlyMap<string, Annotation> = noAnnotations;
  /** The nodes that the scene shows in place of the document's, as sync last took them. */
  private shownSeen: ReadonlyMap<string, Node> = noNodes;
  private nextOrder = 0;
  private bounds: Rect | undefined;
  private boundsStale = true;
  /** The node that each of the board's jumpers goes to, by the jumper's ID. */
  private readonly targets = new Map<string, string>();
  /** The titles of the nodes that the board's jumpers go to, by their IDs, as the scene saw them last. */
  private targetTitles: ReadonlyMap<string, string | undefined> = new Map();
  /** Counts the changes of the scene, so that what draws it tells that it changed. */
  version = 0;
  /**
   * Counts the changes of the scene's connections alone, as one comes,
   * goes, or changes, or its curve moves with a node that it leaves or
   * enters, so that what draws their lines draws them anew only then,
   * rather than for every change of a node, as of its title.
   */
  connectionsVersion = 0;
  /** Counts the changes of the scene's annotations alone, so that what draws them draws them anew only then. */
  annotationsVersion = 0;
  /**
   * Counts the changes of the titles of the nodes that the board's jumpers
   * go to, which their cards show, as of a node of another board, which
   * comes, or is renamed, without any node of this one changing.
   */
  targetsVersion = 0;
  /**
   * Counts the changes of the scene's shapes alone, which its minimap draws,
   * and its content's bounds hold: a node that comes, goes, moves, changes
   * its size, or its colour, and a connection that comes, goes, or whose
   * curve takes another rectangle of the board, rather than every change
   * of a node, as of its title, or its text, as a collaborator types it,
   * which leaves each of them as it was, so that the minimap draws its
   * nodes anew, and the bounds are found anew, only then.
   */
  shapesVersion = 0;

  constructor(readonly boardId: string) {}

  /**
   * Takes what doc holds of the board into the scene, with the nodes of
   * shown, and the annotations of annotations, in place of the document's, as
   * a drag has them where it moves them, and reports whether the scene
   * changed. A change of shown alone, as in each move of a drag, reads only
   * the nodes that shown has or had, rather than every node of the document,
   * which a change of the document reads.
   */
  sync(
    doc: SceneDoc,
    shown: ReadonlyMap<string, Node> = noNodes,
    annotations: ReadonlyMap<string, Annotation> = noAnnotations,
  ): boolean {
    const was = this.version;
    this.syncAnnotations(doc.annotations, annotations);
    if (
      doc.nodes === this.nodesSeen &&
      doc.connections === this.connectionsSeen &&
      shown === this.shownSeen
    ) {
      return this.version !== was;
    }
    const moved = new Set<string>();
    if (doc.nodes !== this.nodesSeen) {
      const seen = new Set<string>();
      for (const node of doc.nodes.values()) {
        if (this.take(shown.get(node.id) ?? node, moved)) {
          seen.add(node.id);
        }
      }
      const gone: string[] = [];
      this.nodes.forEach((id) => {
        if (!seen.has(id)) {
          gone.push(id);
        }
      });
      for (const id of gone) {
        this.drop(id, moved);
      }
      this.nodesSeen = doc.nodes;
      const titles = new Map<string, string | undefined>();
      for (const target of this.targets.values()) {
        titles.set(target, doc.nodes.get(target)?.title);
      }
      if (
        titles.size !== this.targetTitles.size ||
        [...titles].some(
          ([id, title]) =>
            !this.targetTitles.has(id) || this.targetTitles.get(id) !== title,
        )
      ) {
        this.targetsVersion++;
      }
      this.targetTitles = titles;
    } else if (shown !== this.shownSeen) {
      // The nodes that shown has, or had, which go back to the document's:
      // a drag changes where they are, and their size, but nothing that a
      // jumper's card names of them. Each once, without a list of them all,
      // in each frame of a drag of thousands.
      const read = (id: string) => {
        const node = shown.get(id) ?? doc.nodes.get(id);
        if (
          (node === undefined || !this.take(node, moved)) &&
          this.nodes.get(id) !== undefined
        ) {
          this.drop(id, moved);
        }
      };
      for (const id of shown.keys()) {
        read(id);
      }
      for (const id of this.shownSeen.keys()) {
        if (!shown.has(id)) {
          read(id);
        }
      }
    }
    this.shownSeen = shown;
    if (doc.connections !== this.connectionsSeen) {
      const seen = new Set<string>();
      for (const c of doc.connections.values()) {
        if (c.board_id !== this.boardId || c.deleted_at !== undefined) {
          continue;
        }
        seen.add(c.id);
        const had = this.connections.get(c.id);
        if (
          had?.connection === c &&
          !moved.has(c.from_node_id) &&
          !moved.has(c.to_node_id)
        ) {
          continue;
        }
        this.place(c);
      }
      const gone: string[] = [];
      this.connections.forEach((id) => {
        if (!seen.has(id)) {
          gone.push(id);
        }
      });
      // And those that waited for a node, which must not come back with it.
      for (const id of this.waiting.keys()) {
        if (!seen.has(id)) {
          gone.push(id);
        }
      }
      for (const id of gone) {
        this.unplace(id);
      }
      this.connectionsSeen = doc.connections;
    } else {
      // The connections are as they were, but those of a node that moved,
      // or went, follow it.
      for (const id of moved) {
        for (const cid of [...(this.linked.get(id) ?? [])]) {
          const item = this.connections.get(cid);
          if (item !== undefined) {
            this.place(item.connection);
          } else {
            this.placeLater(cid);
          }
        }
      }
    }
    return this.version !== was;
  }

  /**
   * Takes the board's annotations of all into the scene, each that shown has
   * in its place, and drops those that went. A board has few of them beside
   * its nodes, so each change reads them all, as each move of a frame's drag.
   */
  private syncAnnotations(
    all: ReadonlyMap<string, Annotation>,
    shown: ReadonlyMap<string, Annotation>,
  ): void {
    if (all === this.annotationsSeen && shown === this.annotationsShown) {
      return;
    }
    this.annotationsSeen = all;
    this.annotationsShown = shown;
    const seen = new Set<string>();
    for (const held of all.values()) {
      const a = shown.get(held.id) ?? held;
      if (a.board_id !== this.boardId || a.deleted_at !== undefined) {
        continue;
      }
      seen.add(a.id);
      const had = this.annotations.get(a.id);
      if (had?.annotation === a) {
        continue;
      }
      const rect = annotationRect(a);
      this.annotations.set(a.id, rect, { annotation: a, rect });
      this.annotationsChanged(had === undefined || !sameRect(had.rect, rect));
    }
    const gone: string[] = [];
    this.annotations.forEach((id) => {
      if (!seen.has(id)) {
        gone.push(id);
      }
    });
    for (const id of gone) {
      this.annotations.delete(id);
      this.annotationsChanged();
    }
  }

  /**
   * Takes node into the scene, and reports whether the scene has it, as it
   * has a node of its board that is not in the trash: built anew, and among
   * those that moved, where it is another object than the scene's.
   */
  private take(node: Node, moved: Set<string>): boolean {
    if (node.board_id !== this.boardId || node.deleted_at !== undefined) {
      return false;
    }
    const had = this.nodes.get(node.id);
    if (had?.node === node) {
      return true;
    }
    const item = {
      node,
      rect: nodeRect(node),
      order: had?.order ?? this.nextOrder++,
    };
    this.nodes.set(node.id, item.rect, item);
    if (node.type === "jumper" && node.target?.node_id !== undefined) {
      this.targets.set(node.id, node.target.node_id);
    } else {
      this.targets.delete(node.id);
    }
    moved.add(node.id);
    this.changed(
      had === undefined ||
        !sameRect(had.rect, item.rect) ||
        had.node.color !== node.color,
    );
    return true;
  }

  /** Takes the node of id out of the scene, among those that moved. */
  private drop(id: string, moved: Set<string>): void {
    this.nodes.delete(id);
    this.targets.delete(id);
    moved.add(id);
    this.changed();
  }

  /** The connections that wait for one of their nodes, by ID, to be drawn once it comes. */
  private readonly waiting = new Map<string, Connection>();

  private placeLater(id: string): void {
    const c = this.waiting.get(id);
    if (c !== undefined) {
      this.place(c);
    }
  }

  /** Puts connection c into the scene, between its nodes, or keeps it until both are there. */
  private place(c: Connection): void {
    // A connection whose ends changed, as one reconnected to another node,
    // leaves the connections of the node that it no longer has, which would
    // else place it again each time that node changes, and keep it once it
    // is gone.
    const had =
      this.connections.get(c.id)?.connection ?? this.waiting.get(c.id);
    if (had !== undefined && had !== c) {
      this.unlink(had, c);
    }
    for (const end of [c.from_node_id, c.to_node_id]) {
      let set = this.linked.get(end);
      if (set === undefined) {
        set = new Set();
        this.linked.set(end, set);
      }
      set.add(c.id);
    }
    const from = this.nodes.get(c.from_node_id);
    const to = this.nodes.get(c.to_node_id);
    if (from === undefined || to === undefined) {
      if (this.connections.get(c.id) !== undefined) {
        this.connections.delete(c.id);
        this.connectionsChanged();
      }
      this.waiting.set(c.id, c);
      return;
    }
    this.waiting.delete(c.id);
    const curve = connectionCurve(c, from, to);
    // A connection of a node that changed without moving its ends, as of
    // its title, or its text, is as it was.
    const was = this.connections.get(c.id);
    if (was?.connection === c && sameCurve(was.curve, curve)) {
      return;
    }
    const bounds = curveBounds(curve);
    this.connections.set(c.id, bounds, { connection: c, curve, bounds });
    this.connectionsChanged(was === undefined || !sameRect(was.bounds, bounds));
  }

  /** Takes the connection of id out of the scene. */
  private unplace(id: string): void {
    const item = this.connections.get(id);
    const c = item?.connection ?? this.waiting.get(id);
    if (c !== undefined) {
      this.unlink(c);
    }
    this.waiting.delete(id);
    if (item !== undefined) {
      this.connections.delete(id);
      this.connectionsChanged();
    }
  }

  /** Takes connection c out of the connections of its nodes, but of those that kept, as it is now, still has. */
  private unlink(c: Connection, kept?: Connection): void {
    for (const end of [c.from_node_id, c.to_node_id]) {
      if (end === kept?.from_node_id || end === kept?.to_node_id) {
        continue;
      }
      const set = this.linked.get(end);
      set?.delete(c.id);
      if (set?.size === 0) {
        this.linked.delete(end);
      }
    }
  }

  /** Counts a change of the scene, and, where shape tells, of its shapes (shapesVersion). */
  private changed(shape = true): void {
    this.version++;
    if (shape) {
      this.shapesVersion++;
      this.boundsStale = true;
    }
  }

  private annotationsChanged(shape = true): void {
    this.annotationsVersion++;
    this.changed(shape);
  }

  private connectionsChanged(shape = true): void {
    this.connectionsVersion++;
    this.changed(shape);
  }

  /**
   * Returns the rectangle of the board that holds every node, every
   * annotation, and every connection, as a loop above its node, or a curve
   * that leaves a node at the board's edge to go back to one before it, which
   * goes beyond the nodes, or undefined for a board without any.
   */
  contentBounds(): Rect | undefined {
    if (this.boundsStale) {
      const rects: Rect[] = [];
      this.nodes.forEach((_, __, rect) => {
        rects.push(rect);
      });
      this.connections.forEach((_, __, rect) => {
        rects.push(rect);
      });
      this.annotations.forEach((_, __, rect) => {
        rects.push(rect);
      });
      this.bounds = union(rects);
      this.boundsStale = false;
    }
    return this.bounds;
  }

  /** Returns the rectangle of the board that holds the nodes of ids that the scene has. */
  boundsOf(ids: Iterable<string>): Rect | undefined {
    const rects: Rect[] = [];
    for (const id of ids) {
      const r = this.nodes.rect(id);
      if (r !== undefined) {
        rects.push(r);
      }
    }
    return union(rects);
  }

  /** Returns what r of the board shows: its nodes and its annotations, each in the order that they are drawn, and its connections. */
  shown(r: Rect): Shown {
    const nodes: NodeItem[] = [];
    this.nodes.query(r, (_, item) => {
      nodes.push(item);
    });
    nodes.sort((a, b) => a.order - b.order);
    const connections: ConnectionItem[] = [];
    this.connections.query(r, (_, item) => {
      connections.push(item);
    });
    const annotations: AnnotationItem[] = [];
    this.annotations.query(r, (_, item) => {
      annotations.push(item);
    });
    annotations.sort(byDepth);
    return { nodes, connections, annotations };
  }

  /**
   * Returns the ID of the node at p of the board, the topmost of those that
   * hold it, or else the nearest within slop units of it, as a finger's tap
   * is less precise than a mouse's click: a tap on a node near its edge
   * finds it, rather than one beside it that is drawn above it, as at a
   * zoom where the slop is wider than the gap between them.
   */
  nodeAt(p: Point, slop = 0): string | undefined {
    let found: NodeItem | undefined;
    let nearest = Number.POSITIVE_INFINITY;
    this.nodes.query(
      { x: p.x - slop, y: p.y - slop, width: 2 * slop, height: 2 * slop },
      (_, item) => {
        const distance = distanceTo(item.rect, p);
        if (distance > slop) {
          return;
        }
        if (
          found === undefined ||
          distance < nearest ||
          (distance === nearest && item.order > found.order)
        ) {
          found = item;
          nearest = distance;
        }
      },
    );
    return found?.node.id;
  }

  /**
   * Returns the ID of the connection whose line is nearest p of the board,
   * within slop units of it, as a tap finds one: of its curve, or, where
   * straight says so, of the line between its ends, as the canvas draws it
   * below the zoom that shows text.
   */
  connectionAt(p: Point, slop: number, straight = false): string | undefined {
    let found: string | undefined;
    let nearest = Number.POSITIVE_INFINITY;
    this.connections.query(
      { x: p.x - slop, y: p.y - slop, width: 2 * slop, height: 2 * slop },
      (id, item) => {
        const distance = curveDistance(item.curve, p, straight);
        if (distance <= slop && distance < nearest) {
          found = id;
          nearest = distance;
        }
      },
    );
    return found;
  }

  /**
   * Returns the ID of the annotation that a press at p of the board takes, or
   * undefined for none: a note within slop units of it, and a frame by its
   * strip, within slop of it, or by its edges, within edge units of them, as
   * what is inside it is the board's (annotations.ts). Of several, it is the
   * nearest, and of those as near, as of all that p is on, the topmost, as
   * nodeAt finds a node: a press on a frame's label takes the frame, rather
   * than a note or a smaller frame a few units below it.
   */
  annotationAt(p: Point, slop: number, edge: number): string | undefined {
    const reach = Math.max(slop, edge);
    let found: AnnotationItem | undefined;
    let nearest = Number.POSITIVE_INFINITY;
    this.annotations.query(
      { x: p.x - reach, y: p.y - reach, width: 2 * reach, height: 2 * reach },
      (_, item) => {
        const r = item.rect;
        const frame = item.annotation.kind === "frame";
        const body = distanceTo(
          frame ? { ...r, height: Math.min(labelHeight, r.height) } : r,
          p,
        );
        const side = frame ? distanceToEdge(r, p) : Number.POSITIVE_INFINITY;
        const distance = Math.min(
          body <= slop ? body : Number.POSITIVE_INFINITY,
          side <= edge ? side : Number.POSITIVE_INFINITY,
        );
        if (
          distance < nearest ||
          (distance === nearest &&
            found !== undefined &&
            byDepth(found, item) < 0)
        ) {
          found = item;
          nearest = distance;
        }
      },
    );
    return found?.annotation.id;
  }

  /**
   * Returns the IDs of what the annotation of id holds, which moves with it:
   * of a frame, the nodes and the other annotations that lie whole inside it,
   * and of a note, nothing.
   */
  heldBy(id: string): { nodes: string[]; annotations: string[] } {
    const out = { nodes: [] as string[], annotations: [] as string[] };
    const frame = this.annotations.get(id);
    if (frame?.annotation.kind !== "frame") {
      return out;
    }
    this.nodes.query(frame.rect, (node, item) => {
      if (holds(frame.rect, item.rect)) {
        out.nodes.push(node);
      }
    });
    this.annotations.query(frame.rect, (other, item) => {
      if (other !== id && holds(frame.rect, item.rect)) {
        out.annotations.push(other);
      }
    });
    return out;
  }

  /** Returns the IDs of the nodes that r of the board overlaps. */
  nodesIn(r: Rect): string[] {
    const ids: string[] = [];
    this.nodes.query(r, (id) => {
      ids.push(id);
    });
    return ids;
  }

  /**
   * Returns how many nodes r of the board overlaps, as nodesIn would list,
   * without a list of them, as the Canvas 2D renderer counts those in view
   * in each frame that builds its margin anew.
   */
  countIn(r: Rect): number {
    let n = 0;
    this.nodes.query(r, () => {
      n++;
    });
    return n;
  }
}
