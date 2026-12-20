// Where tidying a board's canvas puts what it moves (PRD FR-EDIT-13, plan
// note N144): the nodes selected, or all that the board holds, laid out in
// columns, from the left to the right, as their connections lead (layered.ts),
// of which the page sends the new places as one command, whose undo takes
// them all back.
//
// What the author put together stays together: of a whole board, a group frame
// moves as one, with all that lies inside it as it is, and so do frames that
// overlap in a node or an annotation that both hold; and a note goes with the
// node or the frame that it is beside. A node of the selection moves alone,
// as a drag of the selection moves it, so that what is inside a frame can be
// tidied too.

import type { Doc } from "../document/doc";
import { gridSize, shifted } from "./edit";
import { type Box, Groups, type Link, layered } from "./layered";
import { entryPoint, portPoint } from "./layout";
import { Scene } from "./scene";
import { type Point, type Rect, union } from "./viewport";

/**
 * How far from a node, or from a frame, a note is beside it, at most, in units
 * of the board: less than the space that the layout leaves between what it
 * places (rowGap), so that a note is beside nothing else once it is laid out.
 */
export const noteReach = 5 * gridSize;

/** A node, or an annotation, and where it is. */
interface Item {
  id: string;
  rect: Rect;
}

/** Items that move as one, whose places in the rectangle of them all stay as they are. */
interface Block extends Box {
  items: Item[];
}

/**
 * Returns where what of the board of boardId, as view holds it, goes once the
 * nodes of ids are tidied, or, without them, the whole board, its frames and
 * its notes among it: only what moves is in it. It is the same for the same
 * board, whatever order view, or ids, has it in, and whatever the canvas
 * shows, and snaps to: the layout is on the grid either way.
 */
export function tidied(
  view: Pick<Doc, "nodes" | "connections" | "annotations" | "boards">,
  boardId: string,
  ids?: Iterable<string>,
): Map<string, Point> {
  const scene = new Scene(boardId);
  scene.sync(view);
  const sets =
    ids === undefined ? togetherOn(scene) : [...new Set(ids)].map((id) => [id]);
  const blocks = sets
    .flatMap((set): Block[] => {
      const items = set.flatMap((id): Item[] => {
        const rect = scene.nodes.rect(id) ?? scene.annotations.rect(id);
        return rect === undefined ? [] : [{ id, rect }];
      });
      return items.length === 0 ? [] : [blockOf(items)];
    })
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const blockAt = new Map<string, number>();
  for (const [i, block] of blocks.entries()) {
    for (const item of block.items) {
      blockAt.set(item.id, i);
    }
  }
  const entry = view.boards.get(boardId)?.entry_node_id;
  const corners = layered(
    blocks,
    linksOf(scene, blocks, blockAt),
    entry === undefined ? undefined : blockAt.get(entry),
  );
  const out = new Map<string, Point>();
  for (const [i, { rect, items }] of blocks.entries()) {
    for (const item of items) {
      const place = {
        x: shifted(corners[i].x, shifted(item.rect.x, -rect.x)),
        y: shifted(corners[i].y, shifted(item.rect.y, -rect.y)),
      };
      if (place.x !== item.rect.x || place.y !== item.rect.y) {
        out.set(item.id, place);
      }
    }
  }
  return out;
}

/** Returns the block of items, named by the first of their IDs, in hundredths of a unit, as the places and the sizes that it adds up are. */
function blockOf(items: Item[]): Block {
  const bounds = union(items.map((item) => item.rect)) as Rect;
  return {
    id: items.map((item) => item.id).reduce((a, b) => (a < b ? a : b)),
    rect: {
      x: bounds.x,
      y: bounds.y,
      width: shifted(bounds.width, 0),
      height: shifted(bounds.height, 0),
    },
    items,
  };
}

/**
 * Returns the IDs of all that scene has, those that move as one together: each
 * frame with what it holds, as a drag of it has it (Scene's heldBy), and each
 * note that no frame holds with the node or the frame that is nearest to it,
 * within noteReach, if any is.
 */
function togetherOn(scene: Scene): string[][] {
  const groups = new Groups<string>();
  const held = new Set<string>();
  scene.nodes.forEach((id) => {
    groups.add(id);
  });
  scene.annotations.forEach((id) => {
    groups.add(id);
    const inside = scene.heldBy(id);
    for (const other of [...inside.nodes, ...inside.annotations]) {
      groups.join(id, other);
      held.add(other);
    }
  });
  scene.annotations.forEach((id, { annotation }, rect) => {
    if (annotation.kind === "note" && !held.has(id)) {
      const near = nearest(scene, rect);
      if (near !== undefined) {
        groups.join(id, near);
      }
    }
  });
  return groups.all();
}

/** Returns the ID of the node, or of the frame, of scene that is nearest to r, within noteReach of it, or, of several as near, the first by their IDs. */
function nearest(scene: Scene, r: Rect): string | undefined {
  let found: string | undefined;
  let least = noteReach;
  const take = (id: string, of: Rect) => {
    const gap = gapOf(r, of);
    if (gap < least || (gap === least && (found === undefined || id < found))) {
      found = id;
      least = gap;
    }
  };
  // A little more than the reach, whose edge the sums of doubles may miss.
  const reach = noteReach + 1;
  const around = {
    x: r.x - reach,
    y: r.y - reach,
    width: r.width + 2 * reach,
    height: r.height + 2 * reach,
  };
  scene.nodes.query(around, (id, _, rect) => take(id, rect));
  scene.annotations.query(around, (id, { annotation }, rect) => {
    if (annotation.kind === "frame") {
      take(id, rect);
    }
  });
  return found;
}

/**
 * Returns how far a and b are apart, as the crow flies, in hundredths of a
 * unit, and 0 for two that overlap: a node that a note is right under is
 * nearer to it than one that is as far down, and to the side as well.
 */
function gapOf(a: Rect, b: Rect): number {
  // Each way in hundredths first, as the places are, so that the sums are
  // the same wherever the two are.
  const across = Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width), 0);
  const down = Math.max(a.y - (b.y + b.height), b.y - (a.y + a.height), 0);
  return shifted(Math.hypot(shifted(across, 0), shifted(down, 0)), 0);
}

/**
 * Returns the links of the connections of scene between two of blocks, by
 * where blockAt has each node, with where each leaves its port and enters its
 * node, below the tops of their blocks: not a connection inside one, which
 * stays as it is. A jumper's target is no connection, and links nothing.
 */
function linksOf(
  scene: Scene,
  blocks: readonly Block[],
  blockAt: ReadonlyMap<string, number>,
): Link[] {
  const links: Link[] = [];
  scene.connections.forEach((_, { connection }) => {
    const from = blockAt.get(connection.from_node_id);
    const to = blockAt.get(connection.to_node_id);
    const leaves = scene.nodes.get(connection.from_node_id);
    const enters = scene.nodes.get(connection.to_node_id);
    if (
      from === undefined ||
      to === undefined ||
      from === to ||
      leaves === undefined ||
      enters === undefined
    ) {
      return;
    }
    // Of the node at its block's corner, rather than where it is, so that
    // the sums are the same wherever the block is.
    const inBlock = (rect: Rect, block: number): Rect => ({
      ...rect,
      x: 0,
      y: shifted(rect.y, -blocks[block].rect.y),
    });
    links.push({
      from,
      to,
      fromAt: portPoint(
        leaves.node,
        inBlock(leaves.rect, from),
        connection.from_port,
      ).y,
      toAt: entryPoint(inBlock(enters.rect, to)).y,
      order: connection,
    });
  });
  return links;
}
