import type { Annotation, Connection, Node } from "@storycreep/shared/api";
import { describe, expect, it } from "vitest";
import { type Doc, emptyDoc } from "../document/doc";
import {
  docOf,
  testAnnotation,
  testConnection,
  testNode,
} from "../test/canvas";
import { gridSize, positionLimit } from "./edit";
import { columnGap, rowGap } from "./layered";
import { elementHeight, nodeRect, nodeWidth } from "./layout";
import { Scene } from "./scene";
import { noteReach, tidied } from "./tidy";
import type { Point, Rect } from "./viewport";

/** The board that the tests tidy. */
const board = "bd_a";

/** How far a column is from the one before it, of elements without a size of their own. */
const across = nodeWidth + columnGap;

/** How far an element is from the one above it, in a column, or in a row of rows. */
const down = elementHeight + rowGap;

/** Returns view with what places moves there. */
function moved(view: Doc, places: ReadonlyMap<string, Point>): Doc {
  const at = <T extends { id: string; position: Point }>(
    all: ReadonlyMap<string, T>,
  ) =>
    new Map(
      [...all].map(([id, item]) => {
        const position = places.get(id);
        return [id, position === undefined ? item : { ...item, position }];
      }),
    );
  return { ...view, nodes: at(view.nodes), annotations: at(view.annotations) };
}

/** Returns where each node, and each annotation, of view is, once it is tidied, the nodes of ids alone where they are given. */
function tidy(view: Doc, ids?: string[]): Record<string, [number, number]> {
  const after = moved(view, tidied(view, board, ids));
  return Object.fromEntries(
    [...after.nodes.values(), ...after.annotations.values()].map((item) => [
      item.id,
      [item.position.x, item.position.y],
    ]),
  );
}

/** Returns the connections that pairs, as "a>b", name. */
function joined(...pairs: string[]): Connection[] {
  return pairs.map((pair, i) => {
    const [from, to] = pair.split(">");
    return testConnection(`cn_${i}`, from, to);
  });
}

/** Returns a document whose board is entered at entry. */
function enteredAt(view: Doc, entry: string): Doc {
  return {
    ...view,
    boards: new Map([
      [
        board,
        {
          id: board,
          project_id: "prj_test",
          name: "Harbour",
          slug: "harbour",
          description: "",
          color: "none",
          order: "V",
          entry_node_id: entry,
          rev: 1,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
      ],
    ]),
  };
}

describe("tidying a board", () => {
  it("puts each node in the column after the last of those that lead to it, level with what leads to it, from the top left corner that they had", () => {
    const view = docOf(
      [
        testNode("d", 40, 700),
        testNode("a", 1000, 160),
        testNode("c", 500, 400),
        testNode("b", 500, 300),
      ],
      joined("a>b", "a>c", "b>d", "c>d", "a>d"),
    );
    expect(tidy(view)).toEqual({
      a: [40, 160 + down / 2],
      b: [40 + across, 160],
      c: [40 + across, 160 + down],
      d: [40 + 2 * across, 160 + down / 2],
    });
  });

  it("keeps the order that the nodes of a column had from the top, unless another crosses fewer connections", () => {
    // Nothing crosses in either order of b and c, which are as they were.
    const fan = [testNode("a", 0, 0), testNode("b", 300, 500)];
    const kept = tidy(
      docOf([...fan, testNode("c", 300, 100)], joined("a>b", "a>c")),
    );
    expect(kept.c[1]).toBeLessThan(kept.b[1]);
    // a's goes to d, below, and b's to c, above, which cross.
    const crossed = tidy(
      docOf(
        [
          testNode("a", 0, 0),
          testNode("b", 0, 200),
          testNode("c", 400, 0),
          testNode("d", 400, 200),
        ],
        joined("a>d", "b>c"),
      ),
    );
    // a and b are joined to nothing that the other is, and so are two parts.
    expect(crossed.a[1]).toBe(crossed.d[1]);
    expect(crossed.b[1]).toBe(crossed.c[1]);
    const whole = tidy(
      docOf(
        [
          testNode("a", 0, 0),
          testNode("b", 0, 200),
          testNode("c", 400, 0),
          testNode("d", 400, 200),
          testNode("e", 800, 0),
        ],
        joined("a>d", "b>c", "c>e", "d>e"),
      ),
    );
    expect(whole.d[1]).toBeLessThan(whole.c[1]);
    expect(whole.a[1]).toBeLessThan(whole.b[1]);
  });

  it("orders what a branch leads to as its outputs are, whose connections would else cross", () => {
    const branch = testNode("a", 0, 0, {
      type: "branch",
      outputs: [{ id: "out_1" }, { id: "out_2" }] as Node["outputs"],
    });
    const places = tidy(
      docOf(
        [branch, testNode("b", 400, 0), testNode("c", 400, 200)],
        [
          testConnection("cn_1", "a", "c", { from_port: "out_1" }),
          testConnection("cn_2", "a", "b", { from_port: "out_2" }),
        ],
      ),
    );
    expect(places.c[1]).toBeLessThan(places.b[1]);
  });

  it("starts a loop at the board's entry, or else where a connection from outside enters it, or else at its leftmost node", () => {
    const nodes = [
      testNode("a", 0, 0),
      testNode("b", 400, 0),
      testNode("c", 800, 0),
    ];
    const loop = docOf(nodes, joined("a>b", "b>c", "c>a", "b>b"));
    expect(tidy(loop)).toEqual({
      a: [0, 0],
      b: [across, 0],
      c: [2 * across, 0],
    });
    expect(tidy(enteredAt(loop, "b"))).toEqual({
      b: [0, 0],
      c: [across, 0],
      a: [2 * across, 0],
    });
    const entered = docOf(
      [...nodes, testNode("d", 900, 0)],
      joined("a>b", "b>c", "c>a", "d>c"),
    );
    expect(tidy(entered)).toEqual({
      d: [0, 0],
      c: [across, 0],
      a: [2 * across, 0],
      b: [3 * across, 0],
    });
  });

  it("puts the parts that nothing joins one under another, in their order, and the nodes without connections in rows under them", () => {
    const view = docOf(
      [
        testNode("c", 0, 600),
        testNode("d", 300, 600),
        testNode("a", 50, 0),
        testNode("b", 10, 100),
        testNode("z", 900, 10),
        testNode("y", 600, 0),
        testNode("x", 0, 300),
      ],
      joined("a>b", "c>d"),
    );
    const below = 2 * (elementHeight + 2 * rowGap);
    expect(tidy(view)).toEqual({
      a: [0, 0],
      b: [across, 0],
      c: [0, elementHeight + 2 * rowGap],
      d: [across, elementHeight + 2 * rowGap],
      y: [0, below],
      z: [nodeWidth + rowGap, below],
      x: [0, below + down],
    });
  });

  it("moves a frame as one with what is inside it, and lays it out by the connections of what it holds", () => {
    const view = docOf(
      [
        testNode("in_1", 1040, 1060),
        testNode("in_2", 1040, 1260),
        testNode("a", 2000, 900),
        testNode("b", 1000, 400),
      ],
      joined("a>in_2", "in_1>b", "in_2>in_1"),
      [
        testAnnotation("ann_act", "frame", [1000, 1000, 400, 500]),
        testAnnotation("ann_in", "note", [1300, 1020, 80, 80]),
      ],
    );
    const places = tidied(view, board);
    const by = (id: string, from: Point) => {
      const to = places.get(id) as Point;
      return { x: to.x - from.x, y: to.y - from.y };
    };
    const frame = by("ann_act", { x: 1000, y: 1000 });
    expect(frame).not.toEqual({ x: 0, y: 0 });
    expect(by("in_1", { x: 1040, y: 1060 })).toEqual(frame);
    expect(by("in_2", { x: 1040, y: 1260 })).toEqual(frame);
    expect(by("ann_in", { x: 1300, y: 1020 })).toEqual(frame);
    const after = tidy(view);
    expect(after.a[0]).toBe(1000);
    expect(after.ann_act[0]).toBe(1000 + across);
    expect(after.b[0]).toBe(1000 + across + 400 + columnGap);
  });

  it("keeps two frames that hold one node between them together, and a note with the node that it is beside, and no other", () => {
    const view = docOf(
      [
        testNode("both", 100, 100),
        testNode("a", 2000, 0),
        testNode("b", 2000, 500),
      ],
      joined("a>b"),
      [
        testAnnotation("ann_1", "frame", [0, 0, 400, 400]),
        testAnnotation("ann_2", "frame", [80, 80, 500, 500]),
        testAnnotation("ann_by", "note", [2000, 628 + noteReach, 100, 50]),
        testAnnotation("ann_far", "note", [2000, -51 - noteReach, 100, 50]),
      ],
    );
    const places = tidy(view);
    expect(places.ann_2[0] - places.ann_1[0]).toBe(80);
    expect(places.ann_2[1] - places.ann_1[1]).toBe(80);
    expect(places.both[0] - places.ann_1[0]).toBe(100);
    expect(places.ann_by[0] - places.b[0]).toBe(0);
    expect(places.ann_by[1] - places.b[1]).toBe(elementHeight + noteReach);
    // The other is beside nothing, and so in the rows, after the frames.
    expect(places.ann_far[1]).toBeGreaterThan(places.b[1] + elementHeight);
  });

  it("moves the nodes selected alone, as if the board held no other, and none of a frame around them", () => {
    const view = docOf(
      [
        testNode("a", 1040, 1064),
        testNode("b", 1040, 1264),
        testNode("c", 5000, 0),
      ],
      joined("a>b", "c>a"),
      [testAnnotation("ann_act", "frame", [1000, 1000, 400, 500])],
    );
    expect(tidied(view, board, ["b", "a", "gone", "a"])).toEqual(
      new Map([["b", { x: 1040 + across, y: 1064 }]]),
    );
    // One selected with another that nothing joins it to goes beside it.
    expect(tidied(view, board, ["b", "c"])).toEqual(
      new Map([
        ["b", { x: 1040 + nodeWidth + rowGap, y: 0 }],
        ["c", { x: 1040, y: 0 }],
      ]),
    );
  });

  it("moves nothing of a board without nodes, nor what another board, or the trash, holds", () => {
    expect(tidied(docOf([]), board).size).toBe(0);
    const view = docOf([
      testNode("a", 0, 0),
      testNode("other", 3, 3, { board_id: "bd_b" }),
      testNode("gone", 3, 3, { deleted_at: "2026-01-02T00:00:00Z" }),
    ]);
    expect(tidied(view, board).size).toBe(0);
    expect(tidied(view, board, ["a", "other", "gone"]).size).toBe(0);
    expect(tidied(emptyDoc(), board).size).toBe(0);
  });

  it("stays within the board, at whose edge it starts further from it, and on the grid, off which the nodes were", () => {
    const most = positionLimit - nodeWidth;
    const places = tidy(
      docOf(
        [testNode("a", most, 3.14), testNode("b", most, 300.5)],
        joined("a>b"),
      ),
    );
    expect(places).toEqual({
      a: [positionLimit - across - nodeWidth, 0],
      b: [positionLimit - nodeWidth, 0],
    });
    const low = tidy(
      docOf(
        [
          testNode("a", -positionLimit, -positionLimit),
          testNode("b", -positionLimit, -positionLimit + 1),
        ],
        joined("a>b"),
      ),
    );
    expect(low).toEqual({
      a: [-positionLimit, -positionLimit],
      b: [-positionLimit + across, -positionLimit],
    });
  });

  it("lays out a chain, and a loop, of thousands of nodes", () => {
    const count = 5000;
    const nodes = Array.from({ length: count }, (_, i) =>
      testNode(`n${i}`, (i * 7919) % 4001, (i * 104_729) % 4003),
    );
    const chain = nodes
      .slice(1)
      .map((_, i) => testConnection(`cn_${i}`, `n${i}`, `n${i + 1}`));
    const last = `n${count - 1}`;
    const ended = tidy(docOf(nodes, chain));
    expect(ended[last][0] - ended.n0[0]).toBe((count - 1) * across);
    const looped = enteredAt(
      docOf(nodes, [...chain, testConnection("cn_back", last, "n0")]),
      "n0",
    );
    expect(tidy(looped)).toEqual(ended);
  });
});

/** Returns a source of numbers from 0 to 1, the same for the same seed. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Returns items in an order that next picks. */
function shuffled<T>(items: readonly T[], next: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Returns a board that next picks, of a few nodes of each type, at places to
 * the hundredth of a unit, some on one another, or at one place, some with a
 * size of their own, with connections between them, loops and several between
 * two among them, and frames and notes about them.
 */
function anyBoard(next: () => number): {
  nodes: Node[];
  connections: Connection[];
  annotations: Annotation[];
} {
  const upTo = (n: number) => Math.floor(next() * n);
  const count = 1 + upTo(24);
  const spread = [200, 2000, 20_000][upTo(3)];
  const place = () => Math.round((next() - 0.5) * spread * 100) / 100;
  const nodes = Array.from({ length: count }, (_, i): Node => {
    const type = (["element", "element", "branch", "jumper"] as const)[upTo(4)];
    return testNode(`nd_${String(i).padStart(2, "0")}`, place(), place(), {
      type,
      ...(type === "branch"
        ? {
            outputs: Array.from({ length: upTo(5) }, (_, o) => ({
              id: `out_${i}_${o}`,
            })) as Node["outputs"],
          }
        : {}),
      ...(upTo(4) === 0
        ? {
            size: {
              width: 1 + Math.round(next() * 50_000) / 100,
              height: 1 + Math.round(next() * 50_000) / 100,
            },
          }
        : {}),
    });
  });
  const leaving = nodes.filter((n) => n.type !== "jumper");
  const connections = Array.from(
    { length: leaving.length === 0 ? 0 : upTo(2 * count) },
    (_, i) => {
      const from = leaving[upTo(leaving.length)];
      const ports = from.outputs?.map((o) => o.id) ?? [];
      return testConnection(
        `cn_${String(i).padStart(2, "0")}`,
        from.id,
        nodes[upTo(count)].id,
        {
          from_port: ports.length === 0 ? "out" : ports[upTo(ports.length)],
          order: "VWX"[upTo(3)],
        },
      );
    },
  );
  const annotations = Array.from({ length: upTo(6) }, (_, i) => {
    const frame = upTo(2) === 0;
    const size = () =>
      1 + Math.round(next() * (frame ? 1200 : 200) * 100) / 100;
    return testAnnotation(`ann_${i}`, frame ? "frame" : "note", [
      place(),
      place(),
      size(),
      size(),
    ]);
  });
  return { nodes, connections, annotations };
}

/** Reports whether a and b are nearer to each other than apart, both across and down. */
function closer(a: Rect, b: Rect, apart: number): boolean {
  const least = apart - 0.001;
  return (
    a.x - (b.x + b.width) < least &&
    b.x - (a.x + a.width) < least &&
    a.y - (b.y + b.height) < least &&
    b.y - (a.y + a.height) < least
  );
}

describe("tidying any board", () => {
  const boards = Array.from({ length: 600 }, (_, seed) => seed);

  // Verifies: FR-EDIT-13/AC1
  it("gives the same places for the same board, in whatever order the document has it, or the selection names it", () => {
    for (const seed of boards) {
      const next = random(seed);
      const { nodes, connections, annotations } = anyBoard(next);
      const view = docOf(nodes, connections, annotations);
      const other = docOf(
        shuffled(nodes, next),
        shuffled(connections, next),
        shuffled(annotations, next),
      );
      const ordered = (places: ReadonlyMap<string, Point>) =>
        [...places].sort(([a], [b]) => (a < b ? -1 : 1));
      expect(ordered(tidied(other, board)), `board ${seed}`).toEqual(
        ordered(tidied(view, board)),
      );
      const ids = nodes.filter(() => next() < 0.5).map((n) => n.id);
      expect(
        ordered(tidied(other, board, shuffled(ids, next))),
        `selection of board ${seed}`,
      ).toEqual(ordered(tidied(view, board, ids)));
    }
  });

  it("moves nothing of a board, or of a selection, that it tidied already", () => {
    for (const seed of boards) {
      const next = random(seed);
      const { nodes, connections, annotations } = anyBoard(next);
      const view = enteredAt(
        docOf(nodes, connections, annotations),
        nodes[0].id,
      );
      const once = moved(view, tidied(view, board));
      expect([...tidied(once, board)], `board ${seed}`).toEqual([]);
      const ids = nodes.filter(() => next() < 0.5).map((n) => n.id);
      const part = moved(view, tidied(view, board, ids));
      expect(
        [...tidied(part, board, ids)],
        `selection of board ${seed}`,
      ).toEqual([]);
    }
  });

  it("leaves in each frame what it held, and nothing else, each as far from the frame's corner as it was", () => {
    let framed = 0;
    for (const seed of boards) {
      const { nodes, connections, annotations } = anyBoard(random(seed));
      const view = docOf(nodes, connections, annotations);
      const inFrames = (doc: Doc) => {
        const scene = new Scene(board);
        scene.sync(doc);
        return annotations.map(({ id }) => {
          const corner = scene.annotations.rect(id) as Rect;
          const { nodes, annotations } = scene.heldBy(id);
          return [...nodes, ...annotations].sort().map((inside) => {
            const at = (scene.nodes.rect(inside) ??
              scene.annotations.rect(inside)) as Rect;
            return [
              inside,
              Math.round((at.x - corner.x) * 100),
              Math.round((at.y - corner.y) * 100),
            ];
          });
        });
      };
      const before = inFrames(view);
      framed += before.flat().length;
      expect(
        inFrames(moved(view, tidied(view, board))),
        `board ${seed}`,
      ).toEqual(before);
    }
    // Some of the boards have something in a frame.
    expect(framed).toBeGreaterThan(100);
  });

  it("puts the nodes selected on the grid, none nearer to another than the space between two, each after those that lead to it but in a loop", () => {
    for (const seed of boards) {
      const { nodes, connections } = anyBoard(random(seed));
      // Only the connections that lead on in the order of the nodes, which
      // make no loop.
      const onward = connections.filter((c) => c.from_node_id < c.to_node_id);
      const view = docOf(nodes, onward);
      const after = moved(
        view,
        tidied(
          view,
          board,
          nodes.map((n) => n.id),
        ),
      );
      const rects = [...after.nodes.values()].map(nodeRect);
      for (const [i, a] of rects.entries()) {
        expect(Math.abs(a.x % gridSize) + Math.abs(a.y % gridSize)).toBe(0);
        for (const b of rects.slice(i + 1)) {
          expect(closer(a, b, rowGap), `board ${seed}`).toBe(false);
        }
      }
      for (const c of onward) {
        const from = nodeRect(after.nodes.get(c.from_node_id) as Node);
        const to = nodeRect(after.nodes.get(c.to_node_id) as Node);
        expect(to.x - (from.x + from.width)).toBeGreaterThanOrEqual(
          columnGap - 0.001,
        );
      }
    }
  });
});
