import { describe, expect, it, vi } from "vitest";
import {
  docOf,
  gridNodes,
  testAnnotation,
  testConnection,
  testNode,
} from "../test/canvas";
import { frameAround, labelHeight } from "./annotations";
import { elementHeight, nodeWidth } from "./layout";
import { Scene } from "./scene";
import { GridIndex } from "./spatial";

describe("the scene of a board", () => {
  it("holds the board's nodes and connections, but not another board's, nor those in the trash", () => {
    const scene = new Scene("bd_a");
    scene.sync(
      docOf(
        [
          testNode("nd_1", 0, 0),
          testNode("nd_2", 400, 0),
          testNode("nd_3", 0, 0, { board_id: "bd_b" }),
          testNode("nd_4", 0, 0, { deleted_at: "2026-01-02T00:00:00Z" }),
        ],
        [
          testConnection("cn_1", "nd_1", "nd_2"),
          testConnection("cn_2", "nd_1", "nd_4"),
        ],
      ),
    );
    expect(scene.nodes.size).toBe(2);
    expect(scene.connections.size).toBe(1);
    expect(scene.contentBounds()).toEqual({
      x: 0,
      y: 0,
      width: 400 + nodeWidth,
      height: elementHeight,
    });
  });

  it("follows a node that moves with its connections, and changes nothing for a document that is the same", () => {
    const scene = new Scene("bd_a");
    const a = testNode("nd_1", 0, 0);
    const b = testNode("nd_2", 400, 0);
    const doc = docOf([a, b], [testConnection("cn_1", "nd_1", "nd_2")]);
    expect(scene.sync(doc)).toBe(true);
    expect(scene.sync(doc)).toBe(false);
    const moved = { ...b, position: { x: 400, y: 1000 } };
    const next = {
      ...doc,
      nodes: new Map([
        [a.id, a],
        [b.id, moved],
      ]),
    };
    expect(scene.sync(next)).toBe(true);
    const curve = scene.connections.get("cn_1")?.curve;
    expect(curve?.p3).toEqual({ x: 400, y: 1000 + elementHeight / 2 });
    expect(scene.nodeAt({ x: 410, y: 1010 })).toBe("nd_2");
    expect(scene.nodeAt({ x: 410, y: 10 })).toBeUndefined();
  });

  it("keeps the connections of a node that changed without moving them, as of its title, as they were", () => {
    const scene = new Scene("bd_a");
    const a = testNode("nd_1", 0, 0);
    const b = testNode("nd_2", 400, 0);
    const doc = docOf([a, b], [testConnection("cn_1", "nd_1", "nd_2")]);
    scene.sync(doc);
    const item = scene.connections.get("cn_1");
    const connections = scene.connectionsVersion;
    const renamed = new Map(doc.nodes).set(b.id, { ...b, title: "The dock" });
    expect(scene.sync({ ...doc, nodes: renamed })).toBe(true);
    expect(scene.connections.get("cn_1")).toBe(item);
    expect(scene.connectionsVersion).toBe(connections);
    // A move of the node moves its connections' curves.
    const moved = new Map(renamed).set(b.id, {
      ...b,
      position: { x: 400, y: 80 },
    });
    scene.sync({ ...doc, nodes: moved });
    expect(scene.connections.get("cn_1")).not.toBe(item);
    expect(scene.connectionsVersion).toBe(connections + 1);
  });

  it("counts a change of its shapes, which its minimap draws, only for a node or a connection that changes where it is, its size, or its colour", () => {
    const scene = new Scene("bd_a");
    const a = testNode("nd_1", 0, 0);
    const b = testNode("nd_2", 400, 0);
    const c = testConnection("cn_1", "nd_1", "nd_2");
    const doc = docOf([a, b], [c]);
    scene.sync(doc);
    const shapes = scene.shapesVersion;
    const bounds = scene.contentBounds();
    // A node's title, its text, and a connection's label, which the
    // minimap does not draw, leave its shapes, and the bounds, as they were.
    const renamed = new Map(doc.nodes).set(b.id, {
      ...b,
      title: "The dock",
      text: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Rain." }] },
        ],
      },
    });
    const labelled = new Map(doc.connections).set(c.id, {
      ...c,
      label: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Later" }] },
        ],
      },
    });
    expect(scene.sync({ ...doc, nodes: renamed, connections: labelled })).toBe(
      true,
    );
    expect(scene.shapesVersion).toBe(shapes);
    expect(scene.contentBounds()).toBe(bounds);
    // Its colour, a move, a new node, and one that goes, change them.
    const coloured = new Map(renamed).set(b.id, {
      ...(renamed.get(b.id) as typeof b),
      color: "red",
    });
    scene.sync({ ...doc, nodes: coloured, connections: labelled });
    expect(scene.shapesVersion).toBe(shapes + 1);
    const moved = new Map(coloured).set(a.id, {
      ...a,
      position: { x: -200, y: 0 },
    });
    scene.sync({ ...doc, nodes: moved, connections: labelled });
    expect(scene.shapesVersion).toBeGreaterThan(shapes + 1);
    expect(scene.contentBounds()?.x).toBe(-200);
    const after = scene.shapesVersion;
    const added = new Map(moved).set("nd_3", testNode("nd_3", 0, 900));
    scene.sync({ ...doc, nodes: added, connections: labelled });
    expect(scene.shapesVersion).toBeGreaterThan(after);
    const more = scene.shapesVersion;
    scene.sync({ ...doc, nodes: moved, connections: labelled });
    expect(scene.shapesVersion).toBeGreaterThan(more);
  });

  it("draws a connection once both of its nodes are there", () => {
    const scene = new Scene("bd_a");
    const a = testNode("nd_1", 0, 0);
    const b = testNode("nd_2", 400, 0);
    const doc = docOf([a], [testConnection("cn_1", "nd_1", "nd_2")]);
    scene.sync(doc);
    expect(scene.connections.size).toBe(0);
    scene.sync({
      ...doc,
      nodes: new Map([
        [a.id, a],
        [b.id, b],
      ]),
    });
    expect(scene.connections.size).toBe(1);
    scene.sync({ ...doc, nodes: new Map([[a.id, a]]) });
    expect(scene.connections.size).toBe(0);
  });

  it("does not draw a connection that went while it waited for a node, once the node comes", () => {
    const scene = new Scene("bd_a");
    const a = testNode("nd_1", 0, 0);
    const b = testNode("nd_2", 400, 0);
    const waiting = docOf([a], [testConnection("cn_1", "nd_1", "nd_2")]);
    scene.sync(waiting);
    const deleted = { ...waiting, connections: new Map() };
    scene.sync(deleted);
    scene.sync({
      ...deleted,
      nodes: new Map([
        [a.id, a],
        [b.id, b],
      ]),
    });
    expect(scene.connections.size).toBe(0);
  });

  it("holds a connection's loop in the board's content, as far as the curve goes", () => {
    const scene = new Scene("bd_a");
    scene.sync(
      docOf([testNode("nd_1", 0, 0)], [testConnection("cn_1", "nd_1", "nd_1")]),
    );
    const bounds = scene.contentBounds();
    // The loop's controls are 160 units above the node's ports, at the
    // middle of its height, and its curve reaches three quarters of them.
    expect(bounds?.y).toBeCloseTo(elementHeight / 2 - 120);
    expect(bounds?.x).toBeLessThan(0);
    expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeGreaterThan(nodeWidth);
    expect((bounds?.y ?? 0) + (bounds?.height ?? 0)).toBe(elementHeight);
  });

  it("forgets the node that a connection left once it is reconnected, which then moves it no more", () => {
    const scene = new Scene("bd_a");
    const a = testNode("nd_1", 0, 0);
    const b = testNode("nd_2", 400, 0);
    const c = testNode("nd_3", 400, 400);
    const nodes = new Map([a, b, c].map((n) => [n.id, n]));
    const doc = docOf([a, b, c], [testConnection("cn_1", "nd_1", "nd_2")]);
    scene.sync(doc);
    const reconnected = {
      ...doc,
      connections: new Map([
        ["cn_1", testConnection("cn_1", "nd_1", "nd_3", { rev: 2 })],
      ]),
    };
    scene.sync(reconnected);
    expect(scene.connections.get("cn_1")?.curve.p3).toEqual({
      x: 400,
      y: 400 + elementHeight / 2,
    });
    const placed = vi.spyOn(scene.connections, "set");
    scene.sync({
      ...reconnected,
      nodes: new Map([...nodes, [b.id, { ...b, position: { x: 800, y: 0 } }]]),
    });
    expect(placed).not.toHaveBeenCalled();
  });

  it("tells once the title of a node that a jumper goes to changes, of its board or of another", () => {
    const scene = new Scene("bd_a");
    const jumper = testNode("nd_j", 0, 0, {
      type: "jumper",
      target: { board_id: "bd_b", node_id: "nd_t" },
    });
    const other = testNode("nd_o", 400, 0);
    scene.sync(docOf([jumper, other]));
    const before = scene.targetsVersion;
    // The target, of another board, comes.
    const target = testNode("nd_t", 0, 0, { board_id: "bd_b" });
    scene.sync(docOf([jumper, other, target]));
    expect(scene.targetsVersion).toBe(before + 1);
    // A node that no jumper goes to moves, and the target is the same.
    scene.sync(
      docOf([jumper, { ...other, position: { x: 0, y: 400 } }, target]),
    );
    expect(scene.targetsVersion).toBe(before + 1);
    scene.sync(docOf([jumper, other, { ...target, title: "Harbour" }]));
    expect(scene.targetsVersion).toBe(before + 2);
  });

  // Verifies: FR-EDIT-11/AC1
  it("shows, at one viewport, the same content of a board of 200 nodes as of one of 2,000", () => {
    const small = new Scene("bd_a");
    small.sync(docOf(gridNodes(200, 18)));
    const large = new Scene("bd_a");
    large.sync(docOf(gridNodes(2000, 55)));
    // A canvas of 1280 by 800 at 100%, over the corner that both share.
    const r = { x: 600, y: 300, width: 1280, height: 800 };
    const places = (scene: Scene) =>
      scene
        .shown(r)
        .nodes.map((n) => `${n.rect.x},${n.rect.y}`)
        .sort();
    expect(places(large)).toEqual(places(small));
    expect(small.shown(r).nodes.length).toBeLessThan(40);
  });

  it("finds the topmost node under a point, and the nodes that a rectangle overlaps", () => {
    const scene = new Scene("bd_a");
    scene.sync(docOf([testNode("nd_1", 0, 0), testNode("nd_2", 100, 50)]));
    expect(scene.nodeAt({ x: 150, y: 60 })).toBe("nd_2");
    expect(scene.nodeAt({ x: -4, y: 10 }, 5)).toBe("nd_1");
    expect(scene.nodesIn({ x: 300, y: 60, width: 100, height: 10 })).toEqual([
      "nd_2",
    ]);
    expect(scene.countIn({ x: 300, y: 60, width: 100, height: 10 })).toBe(1);
    expect(scene.countIn({ x: -10, y: -10, width: 500, height: 200 })).toBe(2);
    expect(scene.countIn({ x: 5000, y: 5000, width: 10, height: 10 })).toBe(0);
  });

  it("finds the node that holds a tap rather than a later one within its slop, and else the nearest", () => {
    // Two nodes of 240 units, 80 apart, as a grid's at 10%, where a
    // finger's 12 px are 120 units.
    const scene = new Scene("bd_a");
    scene.sync(docOf([testNode("nd_1", 0, 0), testNode("nd_2", 320, 0)]));
    expect(scene.nodeAt({ x: 230, y: 60 }, 120)).toBe("nd_1");
    expect(scene.nodeAt({ x: 300, y: 60 }, 120)).toBe("nd_2");
    expect(scene.nodeAt({ x: 250, y: 60 }, 120)).toBe("nd_1");
    expect(scene.nodeAt({ x: 280, y: 400 }, 120)).toBeUndefined();
  });
});

describe("the spatial index", () => {
  it("finds what overlaps a rectangle, once each, as entries move and go", () => {
    const index = new GridIndex<number>();
    index.set("a", { x: 0, y: 0, width: 10, height: 10 }, 1);
    index.set("b", { x: 5000, y: 5000, width: 10, height: 10 }, 2);
    // Across many cells, and too large for the grid.
    index.set("c", { x: -1000, y: -1000, width: 3000, height: 3000 }, 3);
    index.set("d", { x: -1e9, y: 0, width: 2e9, height: 10 }, 4);
    const found = (r: {
      x: number;
      y: number;
      width: number;
      height: number;
    }) => {
      const ids: string[] = [];
      index.query(r, (id) => ids.push(id));
      return ids.sort();
    };
    expect(found({ x: 0, y: 0, width: 1, height: 1 })).toEqual(["a", "c", "d"]);
    expect(found({ x: 4990, y: 4990, width: 20, height: 20 })).toEqual(["b"]);
    index.set("a", { x: 4995, y: 4995, width: 10, height: 10 }, 1);
    expect(found({ x: 4990, y: 4990, width: 20, height: 20 })).toEqual([
      "a",
      "b",
    ]);
    index.delete("b");
    index.delete("d");
    expect(found({ x: -1e9, y: -1e9, width: 2e9, height: 2e9 })).toEqual([
      "a",
      "c",
    ]);
    expect(index.size).toBe(2);
  });
});

describe("the annotations of a scene", () => {
  it("holds the board's annotations, in its content's bounds, the frames under the notes, the larger under the smaller", () => {
    const scene = new Scene("bd_a");
    const annotations = [
      testAnnotation("ann_1", "note", [0, 0, 100, 100]),
      testAnnotation("ann_2", "frame", [0, 0, 200, 200]),
      testAnnotation("ann_3", "frame", [-100, 0, 900, 600]),
      { ...testAnnotation("ann_4", "note", [0, 0, 1, 1]), board_id: "bd_b" },
    ];
    const doc = docOf([], [], annotations);
    expect(scene.sync(doc)).toBe(true);
    expect(scene.sync(doc)).toBe(false);
    expect(scene.contentBounds()).toEqual({
      x: -100,
      y: 0,
      width: 900,
      height: 600,
    });
    const all = { x: -500, y: -500, width: 5000, height: 5000 };
    expect(scene.shown(all).annotations.map((i) => i.annotation.id)).toEqual([
      "ann_3",
      "ann_2",
      "ann_1",
    ]);
    // A change of one builds that one anew, and one gone is gone.
    const version = scene.annotationsVersion;
    const kept = new Map(doc.annotations);
    kept.delete("ann_1");
    expect(scene.sync({ ...doc, annotations: kept })).toBe(true);
    expect(scene.annotationsVersion).toBe(version + 1);
    expect(scene.annotations.size).toBe(2);
  });

  it("takes a note by all of it, and a frame by its label's strip and its edges", () => {
    const scene = new Scene("bd_a");
    scene.sync(
      docOf(
        [],
        [],
        [
          testAnnotation("ann_frame", "frame", [0, 0, 400, 300]),
          testAnnotation("ann_note", "note", [10, 10, 80, 80]),
        ],
      ),
    );
    const at = (x: number, y: number, slop = 0) =>
      scene.annotationAt({ x, y }, slop, 6);
    expect(at(20, 20)).toBe("ann_note");
    expect(at(200, labelHeight - 1)).toBe("ann_frame");
    expect(at(200, 150)).toBeUndefined();
    expect(at(200, 296)).toBe("ann_frame");
    expect(at(200, 305)).toBe("ann_frame");
    expect(at(200, 307)).toBeUndefined();
    expect(at(404, 150)).toBe("ann_frame");
    expect(at(95, 60)).toBeUndefined();
    expect(at(95, 60, 12)).toBe("ann_note");
  });

  it("takes the annotation that a press is on rather than one beside it that is drawn above it, as a frame by its label over a note right below", () => {
    const scene = new Scene("bd_a");
    scene.sync(
      docOf(
        [],
        [],
        [
          testAnnotation("ann_outer", "frame", [0, 0, 800, 600]),
          testAnnotation("ann_inner", "frame", [24, 40, 400, 300]),
          testAnnotation("ann_under", "note", [500, 40, 160, 80]),
          // Two notes beside each other, and two that overlap.
          testAnnotation("ann_left", "note", [1000, 0, 100, 100]),
          testAnnotation("ann_right", "note", [1104, 0, 100, 100]),
          testAnnotation("ann_below", "note", [2000, 0, 100, 100]),
          testAnnotation("ann_over", "note", [2050, 0, 100, 100]),
        ],
      ),
    );
    // A finger at 50%, whose slop is 24 units, and a mouse's drag at 10%,
    // which takes a frame's edges within 60.
    const tap = (x: number, y: number) => scene.annotationAt({ x, y }, 24, 24);
    const drag = (x: number, y: number) => scene.annotationAt({ x, y }, 0, 60);
    expect(tap(200, 20)).toBe("ann_outer");
    expect(tap(560, 20)).toBe("ann_outer");
    expect(drag(200, 20)).toBe("ann_outer");
    expect(tap(200, 50)).toBe("ann_inner");
    expect(tap(560, 50)).toBe("ann_under");
    expect(tap(1098, 50)).toBe("ann_left");
    expect(tap(1106, 50)).toBe("ann_right");
    // On neither, the nearer.
    expect(tap(1101, 50)).toBe("ann_left");
    expect(tap(1103, 50)).toBe("ann_right");
    // Inside the outer frame, by the edge that is nearer of the two.
    expect(tap(10, 200)).toBe("ann_outer");
    expect(tap(14, 200)).toBe("ann_inner");
    // On both, the one drawn above.
    expect(tap(2075, 50)).toBe("ann_over");
  });

  it("tells what a frame holds, of what lies whole inside it, and a new frame holds the nodes that it is put around", () => {
    const scene = new Scene("bd_a");
    const nodes = [testNode("nd_1", 13, 7), testNode("nd_2", 700, 300)];
    const bounds = { x: 13, y: 7, width: 687 + nodeWidth, height: 421 };
    const around = frameAround(bounds);
    scene.sync(
      docOf(
        nodes,
        [],
        [
          testAnnotation("ann_all", "frame", [
            around.x,
            around.y,
            around.width,
            around.height,
          ]),
          testAnnotation("ann_some", "frame", [0, -40, 300, 300]),
          testAnnotation("ann_note", "note", [40, 180, 100, 40]),
        ],
      ),
    );
    expect(Math.abs(around.x % 8)).toBe(0);
    expect(around.y).toBeLessThanOrEqual(7 - labelHeight);
    expect(scene.heldBy("ann_all").nodes.sort()).toEqual(["nd_1", "nd_2"]);
    expect(scene.heldBy("ann_some")).toEqual({
      nodes: ["nd_1"],
      annotations: ["ann_note"],
    });
    expect(scene.heldBy("ann_note")).toEqual({ nodes: [], annotations: [] });
  });

  it("holds what ends at a frame's own edge, wherever on the board, though the sums of their places and sizes differ in a double's last bit", () => {
    const missed: number[] = [];
    for (let h = 0; h <= 2000; h++) {
      // Off the grid by h hundredths, as a drag without it leaves them all.
      const by = h / 100;
      const at = (n: number) => Math.round(n * 100 + h) / 100;
      const scene = new Scene("bd_a");
      scene.sync(
        docOf(
          [testNode("nd_1", at(640 - nodeWidth), at(400 - 128))],
          [],
          [
            testAnnotation("ann_frame", "frame", [at(0), at(0), 640, 400]),
            testAnnotation("ann_note", "note", [at(448), at(320), 192, 80]),
            testAnnotation("ann_past", "note", [at(448.01), at(0), 192, 80]),
          ],
        ),
      );
      const held = scene.heldBy("ann_frame");
      if (
        held.nodes.join() !== "nd_1" ||
        held.annotations.join() !== "ann_note"
      ) {
        missed.push(by);
      }
    }
    expect(missed).toEqual([]);
  });
});
