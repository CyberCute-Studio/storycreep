// The layered layout of boxes that links join, which tidying a board's canvas
// gives what it moves (PRD FR-EDIT-13, plan note N144; tidy.ts makes the
// boxes and the links of a board). Each box stands in a column, to the right
// of every box that a link leads to it from, as the canvas draws a
// connection from a node's right edge to another's left edge, but for a link
// that leads back, as one that closes a loop, which counts for nothing here.
//
// The layout is the same for the same boxes and links, in whatever order
// they come: what the links leave open is settled by where the boxes are,
// which is what their author meant by it, and by their IDs where two are at
// one place. It keeps what it can of where they are: the top left corner of
// them all, which of two boxes of a column is above the other, unless
// changing that crosses fewer links, and which of two groups that no link
// joins is above the other. And it settles at once: laying out what it laid
// out moves nothing, as everything that it reads of the places of the boxes
// is as it left it.

import { compareChildren, type Ordered } from "../project/orderkey";
import { gridSize, positionLimit } from "./edit";
import { type Point, type Rect, union } from "./viewport";

/** The space between two columns, in units of the board, which the curves of the connections between them take. */
export const columnGap = 15 * gridSize;

/** The space between two boxes of a column, and between any two that no link joins, in units of the board. */
export const rowGap = 6 * gridSize;

/**
 * The share of the crossings that another order of the columns takes away at
 * least, or it is not taken (uncrossed): every one that crosses fewer, of as
 * many links as a person follows, and, of two columns of thousands, not the
 * hundreds of orders that each take away a few of their many thousands.
 */
const leastGain = 1 / 64;

/** What the layout places: an ID, which is its own, and where it is, in hundredths of a unit at the finest, as the server keeps a place. */
export interface Box {
  id: string;
  rect: Rect;
}

/** A link from one box to another, each by its index, with how far below their tops it leaves and enters them. */
export interface Link {
  from: number;
  to: number;
  fromAt: number;
  toAt: number;
  /** What orders the links that leave a box at one height, as the choices that a port offers. */
  order: Ordered;
}

/** Boxes laid out beside each other: where each is, by its index, from the top left corner of them all, and how much room they take. */
interface Part {
  places: Map<number, Point>;
  width: number;
  height: number;
}

/** Sets that are joined two at a time, of which any two that share a member are one. */
export class Groups<T> {
  private readonly parents = new Map<T, T>();

  /** Puts item in a set of its own, unless it is in one. */
  add(item: T): void {
    if (!this.parents.has(item)) {
      this.parents.set(item, item);
    }
  }

  /** Makes the sets of a and b one. */
  join(a: T, b: T): void {
    this.add(a);
    this.add(b);
    this.parents.set(this.rootOf(a), this.rootOf(b));
  }

  /** Returns the sets. */
  all(): T[][] {
    const sets = new Map<T, T[]>();
    for (const item of this.parents.keys()) {
      listed(sets, this.rootOf(item)).push(item);
    }
    return [...sets.values()];
  }

  private rootOf(item: T): T {
    let at = item;
    for (;;) {
      const parent = this.parents.get(at) as T;
      if (parent === at) {
        return at;
      }
      // Each step halves the way that the next one goes.
      const next = this.parents.get(parent) as T;
      this.parents.set(at, next);
      at = next;
    }
  }
}

/** Returns the list that lists has of key, a new one where it has none. */
function listed<K, T>(lists: Map<K, T[]>, key: K): T[] {
  let list = lists.get(key);
  if (list === undefined) {
    list = [];
    lists.set(key, list);
  }
  return list;
}

/** Compares two IDs, which are ASCII. */
function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Returns n on the board's grid, or on the next line of it. */
function upToGrid(n: number): number {
  return Math.ceil(n / gridSize) * gridSize;
}

/** Compares two boxes by their tops, or else by their left edges, or else by their IDs. */
function byTop(a: Box, b: Box): number {
  return a.rect.y - b.rect.y || a.rect.x - b.rect.x || byId(a.id, b.id);
}

/**
 * Returns boxes in the order that a reader takes them in: row by row, from
 * the top, and each row from the left. A box is of the row of those above it
 * where its top is above the middle of each of them, so that boxes that their
 * author put beside each other, if not quite in line, are of one row, and two
 * of which one is whole above the other never are, as two that a tall one is
 * beside.
 */
function readingOrder<T extends Box>(boxes: readonly T[]): T[] {
  const down = [...boxes].sort(byTop);
  const out: T[] = [];
  for (let start = 0; start < down.length; ) {
    let end = start;
    let middle = Number.POSITIVE_INFINITY;
    while (end < down.length && down[end].rect.y < middle) {
      const { y, height } = down[end].rect;
      middle = Math.min(middle, y + height / 2);
      end++;
    }
    const row = down
      .slice(start, end)
      .sort((a, b) => a.rect.x - b.rect.x || byId(a.id, b.id));
    for (const box of row) {
      out.push(box);
    }
    start = end;
  }
  return out;
}

/**
 * Returns where each of boxes goes, its top left corner, by its index: the
 * boxes that links join, whatever way, as one part, in columns (partOf),
 * the parts one under another, in the order of their tops, and under them the
 * boxes of no link, in rows (rowsOf), in their reading order, all of it with
 * its top left corner where that of the boxes was, on the board's grid. entry
 * is the index of the box that the board is entered at, if any, where a loop
 * that holds it starts.
 */
export function layered(
  boxes: readonly Box[],
  links: readonly Link[],
  entry?: number,
): Point[] {
  const bounds = union(boxes.map((b) => b.rect));
  if (bounds === undefined) {
    return [];
  }
  const sorted = [...links].sort(
    (a, b) => a.fromAt - b.fromAt || compareChildren(a.order, b.order),
  );
  const forward = withoutLoops(boxes, sorted, entry);
  const layers = layersOf(boxes.length, forward);
  const groups = new Groups<number>();
  for (const link of links) {
    groups.join(link.from, link.to);
  }
  const parts = groups.all();
  const partOfBox = new Map<number, number>();
  const boxesOfParts = parts.map((indices, part) => {
    for (const i of indices) {
      partOfBox.set(i, part);
    }
    return {
      id: indices.map((i) => boxes[i].id).reduce((a, b) => (a < b ? a : b)),
      rect: union(indices.map((i) => boxes[i].rect)) as Rect,
      part,
    };
  });
  const linksOfParts: Link[][] = parts.map(() => []);
  for (const link of forward) {
    linksOfParts[partOfBox.get(link.from) as number].push(link);
  }
  const shown = boxesOfParts
    .sort(byTop)
    .map(({ part }) => partOf(boxes, parts[part], linksOfParts[part], layers));
  const loose = boxes.flatMap((b, i) =>
    partOfBox.has(i) ? [] : [{ ...b, index: i }],
  );
  if (loose.length > 0) {
    const widest = shown.reduce((most, p) => Math.max(most, p.width), 0);
    shown.push(rowsOf(readingOrder(loose), widest));
  }
  const width = shown.reduce((most, p) => Math.max(most, p.width), 0);
  const height = shown.reduce(
    (sum, p) => sum + p.height + 2 * rowGap,
    -2 * rowGap,
  );
  const left = startOf(bounds.x, width);
  let top = startOf(bounds.y, height);
  const out: Point[] = new Array(boxes.length);
  for (const part of shown) {
    for (const [i, p] of part.places) {
      out[i] = { x: left + p.x, y: top + p.y };
    }
    top += part.height + 2 * rowGap;
  }
  return out;
}

/** Returns where a layout that takes length starts, across or down, of boxes that start at least: there, on the grid, or before it where the board ends within length of it. */
function startOf(least: number, length: number): number {
  const last = Math.floor((positionLimit - length) / gridSize) * gridSize;
  const start = Math.round(least / gridSize) * gridSize;
  return Math.max(-positionLimit, Math.min(last, start));
}

/**
 * Goes from root, of the boxes not reached yet, to each box that to leads to,
 * depth first, and calls done with each once those that it leads to are
 * done. It calls back with a box, and the index in to of what leads from it
 * to one that the way to it came by. It keeps the way itself, as a board may
 * hold a chain of thousands, which calls would run out of room for.
 */
function depthFirst(
  root: number,
  to: (at: number) => readonly number[],
  reached: Uint8Array,
  { done, back }: { done?: (at: number) => void; back?: BackFound },
): void {
  const way = [{ at: root, next: 0 }];
  reached[root] = onWay;
  while (way.length > 0) {
    const step = way[way.length - 1];
    const ends = to(step.at);
    if (step.next === ends.length) {
      reached[step.at] = passed;
      way.pop();
      done?.(step.at);
      continue;
    }
    const index = step.next++;
    const end = ends[index];
    if (reached[end] === onWay) {
      back?.(step.at, index);
    } else if (reached[end] !== passed) {
      reached[end] = onWay;
      way.push({ at: end, next: 0 });
    }
  }
}

type BackFound = (at: number, index: number) => void;

/** What depthFirst says of a box that it reached, whose way on it is taking, or has taken. */
const onWay = 1;
const passed = 2;

/**
 * Returns the loop of each of count boxes, as the index of one box of it:
 * two boxes are of one loop where links lead from either to the other, and
 * a box that no link leads back to is a loop of its own.
 */
function loopsOf(count: number, links: readonly Link[]): number[] {
  const out: number[][] = Array.from({ length: count }, () => []);
  const into: number[][] = Array.from({ length: count }, () => []);
  for (const link of links) {
    out[link.from].push(link.to);
    into[link.to].push(link.from);
  }
  const last: number[] = [];
  const reached = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    if (reached[i] === 0) {
      depthFirst(i, (at) => out[at], reached, { done: (at) => last.push(at) });
    }
  }
  // Against the links, from the boxes that were done last, what is reached
  // of the rest is what each is of one loop with.
  const loop: number[] = new Array(count).fill(-1);
  const taken = new Uint8Array(count);
  for (const root of last.reverse()) {
    if (taken[root] === 0) {
      depthFirst(root, (at) => into[at], taken, {
        done: (at) => {
          loop[at] = root;
        },
      });
    }
  }
  return loop;
}

/**
 * Returns links without those that lead back, so that no loop is left of
 * them. A loop starts at entry, where it holds it, or else at the box of it
 * that a link from outside the loop enters, or else at any of its boxes: of
 * several, the leftmost, and then the topmost. The links that lead back are
 * those that come to a box that the way to them from there went through, as
 * the links of each box are taken in the order that they leave it in.
 */
function withoutLoops(
  boxes: readonly Box[],
  links: readonly Link[],
  entry: number | undefined,
): Link[] {
  const loop = loopsOf(boxes.length, links);
  const within: Link[][] = boxes.map(() => []);
  const entered = new Set<number>();
  for (const link of links) {
    if (loop[link.from] === loop[link.to]) {
      within[link.from].push(link);
    } else {
      entered.add(link.to);
    }
  }
  const rank = (i: number) => (i === entry ? 0 : entered.has(i) ? 1 : 2);
  const starts = new Map<number, number>();
  for (let i = 0; i < boxes.length; i++) {
    const was = starts.get(loop[i]);
    if (
      was === undefined ||
      (rank(i) - rank(was) ||
        boxes[i].rect.x - boxes[was].rect.x ||
        boxes[i].rect.y - boxes[was].rect.y ||
        byId(boxes[i].id, boxes[was].id)) < 0
    ) {
      starts.set(loop[i], i);
    }
  }
  const ends = within.map((run) => run.map((link) => link.to));
  const reached = new Uint8Array(boxes.length);
  const leadsBack = new Set<Link>();
  for (const start of starts.values()) {
    depthFirst(start, (at) => ends[at], reached, {
      back: (at, index) => leadsBack.add(within[at][index]),
    });
  }
  return links.filter((link) => !leadsBack.has(link));
}

/** Returns the column of each of count boxes: the first, of a box that no link of links enters, and else the one after the last of those that links lead to it from. */
function layersOf(count: number, links: readonly Link[]): number[] {
  const out: number[][] = Array.from({ length: count }, () => []);
  const waits: number[] = new Array(count).fill(0);
  for (const link of links) {
    out[link.from].push(link.to);
    waits[link.to]++;
  }
  const layers: number[] = new Array(count).fill(0);
  const ready = waits.flatMap((n, i) => (n === 0 ? [i] : []));
  for (const at of ready) {
    for (const to of out[at]) {
      layers[to] = Math.max(layers[to], layers[at] + 1);
      if (--waits[to] === 0) {
        ready.push(to);
      }
    }
  }
  return layers;
}

/** Returns the boxes of indices, which links, of which none leads back, join, laid out in the columns that layers gives them. */
function partOf(
  boxes: readonly Box[],
  indices: readonly number[],
  links: readonly Link[],
  layers: readonly number[],
): Part {
  // Each column starts in the order that its boxes are in, from the top.
  const middle = (i: number) => boxes[i].rect.y + boxes[i].rect.height / 2;
  const columns: number[][] = [];
  for (const i of indices) {
    while (columns.length <= layers[i]) {
      columns.push([]);
    }
    columns[layers[i]].push(i);
  }
  for (const column of columns) {
    column.sort(
      (a, b) =>
        middle(a) - middle(b) ||
        boxes[a].rect.x - boxes[b].rect.x ||
        byId(boxes[a].id, boxes[b].id),
    );
  }
  const ordered = uncrossed(boxes, columns, links, layers);
  const tops = topsOf(boxes, ordered, links);
  const places = new Map<number, Point>();
  let x = 0;
  let width = 0;
  let height = 0;
  for (const column of ordered) {
    let widest = 0;
    for (const i of column) {
      const y = tops.get(i) as number;
      places.set(i, { x, y });
      widest = Math.max(widest, upToGrid(boxes[i].rect.width));
      height = Math.max(height, y + upToGrid(boxes[i].rect.height));
    }
    width = x + widest;
    x = width + columnGap;
  }
  return { places, width, height };
}

/**
 * Returns columns with the boxes of each in the order that crosses the links
 * between one column and the next the least, of those that it tries: the
 * order that they are in, and, as long as one crosses fewer, by leastGain of
 * them, the orders that put each box beside the middle of those that it is
 * linked to in the column before it, and then in the one after it (swept). An
 * order that crosses as many is not taken, so that the boxes stay as their
 * author ordered them where that costs nothing, and as this left them once it
 * did, as what ends it reads of the order alone.
 */
function uncrossed(
  boxes: readonly Box[],
  columns: number[][],
  links: readonly Link[],
  layers: readonly number[],
): number[][] {
  // Where a link leaves its box, or enters it, as a share of its height, so
  // that links that leave one box at two heights cross too.
  const share = (i: number, at: number) => {
    const { height } = boxes[i].rect;
    return Math.max(0, Math.min(at, height)) / (height + 1);
  };
  // The links between each column and the next: one that leads further has
  // no place in the columns between.
  const near: Near[][] = columns.map(() => []);
  for (const { from, to, fromAt, toAt } of links) {
    if (layers[to] === layers[from] + 1) {
      near[layers[from]].push({
        from,
        to,
        leaves: share(from, fromAt),
        enters: share(to, toAt),
      });
    }
  }
  let best = columns;
  let least = crossings(best, near);
  while (least > 0) {
    const right = swept(best, near, true);
    const left = swept(right, near, false);
    const [byRight, byLeft] = [crossings(right, near), crossings(left, near)];
    if (least - Math.min(byRight, byLeft) < least * leastGain) {
      break;
    }
    [best, least] = byRight <= byLeft ? [right, byRight] : [left, byLeft];
  }
  return best;
}

/** A link from a box of a column to one of the next, with where it leaves and enters them, as shares of their heights. */
interface Near {
  from: number;
  to: number;
  leaves: number;
  enters: number;
}

/** Returns the place of each box of columns in its column, from the top. */
function ranksOf(columns: readonly (readonly number[])[]): Map<number, number> {
  const ranks = new Map<number, number>();
  for (const column of columns) {
    for (const [rank, i] of column.entries()) {
      ranks.set(i, rank);
    }
  }
  return ranks;
}

/** Returns how many pairs of the links of near, those between each column of columns and the next, cross. */
function crossings(
  columns: readonly (readonly number[])[],
  near: readonly (readonly Near[])[],
): number {
  const ranks = ranksOf(columns);
  let count = 0;
  for (const links of near) {
    const ends = links
      .map(({ from, to, leaves, enters }) => ({
        leaves: (ranks.get(from) as number) + leaves,
        enters: (ranks.get(to) as number) + enters,
      }))
      .sort((a, b) => a.leaves - b.leaves || a.enters - b.enters)
      .map((end) => end.enters);
    count += inversions(ends);
  }
  return count;
}

/** Returns how many pairs of numbers have the greater first, as it sorts them by merging. */
function inversions(numbers: number[]): number {
  let from = numbers;
  let to = new Array<number>(numbers.length);
  let count = 0;
  for (let run = 1; run < numbers.length; run *= 2) {
    for (let start = 0; start < numbers.length; start += 2 * run) {
      const middle = Math.min(start + run, numbers.length);
      const end = Math.min(start + 2 * run, numbers.length);
      let a = start;
      let b = middle;
      for (let at = start; at < end; at++) {
        if (b === end || (a < middle && from[a] <= from[b])) {
          to[at] = from[a++];
        } else {
          count += middle - a;
          to[at] = from[b++];
        }
      }
    }
    [from, to] = [to, from];
  }
  return count;
}

/**
 * Returns columns with each, from the second to the last, or, not rightward,
 * from the last but one to the first, in the order of the mean of where its
 * boxes' links leave, or enter, the column before it that way. A box that no
 * link of near leads to from there keeps its place, and of two at one mean,
 * the one above stays above.
 */
function swept(
  columns: readonly (readonly number[])[],
  near: readonly (readonly Near[])[],
  rightward: boolean,
): number[][] {
  const out = columns.map((column) => [...column]);
  const ranks = ranksOf(out);
  const rank = (i: number) => ranks.get(i) as number;
  for (let step = 1; step < out.length; step++) {
    const at = rightward ? step : out.length - 1 - step;
    const sums = new Map<number, { sum: number; count: number }>();
    for (const link of near[rightward ? at - 1 : at]) {
      const [box, end] = rightward
        ? [link.to, rank(link.from) + link.leaves]
        : [link.from, rank(link.to) + link.enters];
      const had = sums.get(box) ?? { sum: 0, count: 0 };
      sums.set(box, { sum: had.sum + end, count: had.count + 1 });
    }
    const mean = (i: number) => {
      const { sum, count } = sums.get(i) as { sum: number; count: number };
      return sum / count;
    };
    const moving = out[at]
      .filter((i) => sums.has(i))
      .sort((a, b) => mean(a) - mean(b) || rank(a) - rank(b));
    let next = 0;
    out[at] = out[at].map((i) => (sums.has(i) ? moving[next++] : i));
    for (const [r, i] of out[at].entries()) {
      ranks.set(i, r);
    }
  }
  return out;
}

/**
 * Returns the top of each box of columns, on the grid, the least of them at
 * 0: as near as the order of its column, with rowGap between any two, lets
 * it be to where its links are level, in the mean (settled): first as those
 * that enter it ask, from the first column to the last, then as those that
 * leave it do, back to the first, so that a box is level with the middle of
 * what it leads to, and then as those that enter it do again.
 */
function topsOf(
  boxes: readonly Box[],
  columns: readonly (readonly number[])[],
  links: readonly Link[],
): Map<number, number> {
  const tops = new Map<number, number>();
  const top = (i: number) => tops.get(i) as number;
  const heights = (i: number) => upToGrid(boxes[i].rect.height) + rowGap;
  for (const column of columns) {
    let y = 0;
    for (const i of column) {
      tops.set(i, y);
      y += heights(i);
    }
  }
  const entering = new Map<number, Link[]>();
  const leaving = new Map<number, Link[]>();
  for (const link of links) {
    listed(entering, link.to).push(link);
    listed(leaving, link.from).push(link);
  }
  /** Where the links of i that of has would be level: at its own top, of none. */
  const level = (i: number, of: Map<number, Link[]>) => {
    const run = of.get(i);
    if (run === undefined) {
      return top(i);
    }
    const sum = run.reduce(
      (n, l) =>
        n +
        (of === entering
          ? top(l.from) + l.fromAt - l.toAt
          : top(l.to) + l.toAt - l.fromAt),
      0,
    );
    return sum / run.length;
  };
  const settle = (column: readonly number[], of: Map<number, Link[]>) => {
    const at = settled(
      column.map((i) => level(i, of)),
      column.map(heights),
    );
    for (const [n, i] of column.entries()) {
      tops.set(i, at[n]);
    }
  };
  for (const column of columns) {
    settle(column, entering);
  }
  for (const column of [...columns].reverse()) {
    settle(column, leaving);
  }
  for (const column of columns) {
    settle(column, entering);
  }
  const least = columns.reduce(
    (y, column) => Math.min(y, top(column[0])),
    Number.POSITIVE_INFINITY,
  );
  for (const column of columns) {
    let free = 0;
    for (const i of column) {
      const y = Math.round((top(i) - least) / gridSize) * gridSize;
      tops.set(i, Math.max(free, y));
      free = top(i) + heights(i);
    }
  }
  return tops;
}

/**
 * Returns numbers as near to wanted as they can be, in the sum of the squares
 * of how far each is from the one wanted, where each is at least as far
 * after the one before it as that one's of heights: runs of those that press
 * on each other, each as far from where its numbers want to be in the mean.
 */
function settled(
  wanted: readonly number[],
  heights: readonly number[],
): number[] {
  const runs: { sum: number; count: number }[] = [];
  const before: number[] = [];
  let sum = 0;
  for (const [i, want] of wanted.entries()) {
    before.push(sum);
    let run = { sum: want - sum, count: 1 };
    sum += heights[i];
    for (
      let last = runs.at(-1);
      last !== undefined && last.sum / last.count > run.sum / run.count;
      last = runs.at(-1)
    ) {
      run = { sum: last.sum + run.sum, count: last.count + run.count };
      runs.pop();
    }
    runs.push(run);
  }
  const out: number[] = [];
  for (const run of runs) {
    for (let n = 0; n < run.count; n++) {
      out.push(run.sum / run.count + before[out.length]);
    }
  }
  return out;
}

/**
 * Returns boxes, which no link joins, in rows, in their order, rowGap apart:
 * each row as wide as the columns above them, widest, or as the square root
 * of their number of the widest of them are, if that is more.
 */
function rowsOf(
  boxes: readonly (Box & { index: number })[],
  widest: number,
): Part {
  const widths = boxes
    .map((b) => upToGrid(b.rect.width))
    .sort((a, b) => b - a)
    .slice(0, Math.ceil(Math.sqrt(boxes.length)));
  const room = Math.max(
    widest,
    widths.reduce((sum, w) => sum + w + rowGap, -rowGap),
  );
  const places = new Map<number, Point>();
  let [x, y, width, height] = [0, 0, 0, 0];
  for (const { rect, index } of boxes) {
    const w = upToGrid(rect.width);
    if (x > 0 && x + w > room) {
      x = 0;
      y = height + rowGap;
    }
    places.set(index, { x, y });
    x += w + rowGap;
    width = Math.max(width, x - rowGap);
    height = Math.max(height, y + upToGrid(rect.height));
  }
  return { places, width, height };
}
