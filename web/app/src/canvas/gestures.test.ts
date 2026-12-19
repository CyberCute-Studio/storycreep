import { describe, expect, it } from "vitest";
import {
  type GestureHost,
  Gestures,
  type Link,
  longPressTime,
  type MenuTarget,
  type Mode,
  type PointerInput,
  type SelectHow,
} from "./gestures";
import { type Rect, toScreen, toWorld, type Viewport } from "./viewport";

/**
 * A canvas of 800 by 600 pixels, of one node at 100, 100, 240 by 120, on a
 * board that may be changed where movable says, as the gestures' moves of
 * nodes need, whose selection is what the gestures selected last.
 */
function host(mode: Mode = "pan", movable = false) {
  const state = {
    v: { x: 0, y: 0, zoom: 1 } as Viewport,
    mode,
    movable,
    now: 0,
    /** Whether the board has its node, as it has not once another session deleted it. */
    present: true,
    /** Whether the host refuses to start a move, or a resize, as while another drag is under way. */
    refuses: false,
    selected: [] as string[],
    /** What the moves of the selection did: where each started, moved, and how it ended. */
    moves: [] as (
      | { start: string }
      | { to: { x: number; y: number } }
      | { end: boolean }
    )[],
    /** What the resizes by the node's handle did: where each started, how far it resized, and how it ended. */
    resizes: [] as (
      | { start: string }
      | { to: { x: number; y: number } }
      | { end: boolean }
    )[],
    opened: [] as string[],
    selects: [] as { ids: string[]; how: SelectHow }[],
    bands: [] as (Rect | undefined)[],
    /** The rectangles of the board that a rubber band selected in. */
    banded: [] as Rect[],
    /** The pointers that the gestures gave back, as they no longer follow them. */
    released: [] as number[],
    /** Where another node, nd_b, is, if the board has one, over nd_a where they overlap. */
    other: undefined as Rect | undefined,
    /** What the drags of link handles did: what each held as it started, where it took its end, with the slop that finds a node there, and how it ended. */
    links: [] as (
      | { start: Link }
      | { to: { x: number; y: number }; slop: number }
      | { end: boolean }
    )[],
    /** A connection, cn_a, whose line is along y = 400 of the board, from x = 0 to 400, where the board has one, and the slops that it was looked for with. */
    connection: false,
    slops: [] as number[],
    /** The connections that a tap selected. */
    connections: [] as string[],
    /** What the gestures count the time of, as a long press's, until it is up, or they end the count. */
    timers: [] as { ms: number; then: () => void; ended: boolean }[],
    /** The context menus that the gestures opened, and whether a long press asked for each. */
    menus: [] as { target: MenuTarget; held: boolean }[],
  };
  const node = { x: 100, y: 100, width: 240, height: 120 };
  const overlaps = (a: Rect, r: Rect) =>
    r.x <= a.x + a.width &&
    a.x <= r.x + r.width &&
    r.y <= a.y + a.height &&
    a.y <= r.y + r.height;
  const inNode = (r: Rect) => overlaps(node, r);
  const inOther = (r: Rect) =>
    state.other !== undefined && overlaps(state.other, r);
  const h: GestureHost = {
    viewport: () => state.v,
    size: () => ({ width: 800, height: 600 }),
    setViewport: (v) => {
      state.v = v;
    },
    mode: () => state.mode,
    nodeAt: (p, slop) => {
      const r = {
        x: p.x - slop,
        y: p.y - slop,
        width: 2 * slop,
        height: 2 * slop,
      };
      return inOther(r) ? "nd_b" : inNode(r) ? "nd_a" : undefined;
    },
    nodesIn: (r) => {
      state.banded.push(r);
      return [...(inNode(r) ? ["nd_a"] : []), ...(inOther(r) ? ["nd_b"] : [])];
    },
    select: (ids, how) => {
      state.selects.push({ ids, how });
      const next = new Set(how === "replace" ? [] : state.selected);
      for (const id of ids) {
        if (how === "toggle" && next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
      }
      state.selected = [...next];
    },
    isSelected: (id) => state.selected.includes(id),
    movable: () => state.movable,
    // As the controller does, a move that starts selects the node that it
    // picks first, and one that does not selects nothing.
    moveStart: (id, pick) => {
      state.moves.push({ start: id });
      if (!state.present || state.refuses) {
        return false;
      }
      if (pick !== undefined) {
        h.select([id], pick);
      }
      return true;
    },
    moveTo: (delta) => {
      state.moves.push({ to: delta });
    },
    moveEnd: (commit) => {
      state.moves.push({ end: commit });
    },
    resizeStart: (id) => {
      state.resizes.push({ start: id });
      return state.present && !state.refuses;
    },
    resizeTo: (delta) => {
      state.resizes.push({ to: delta });
    },
    resizeEnd: (commit) => {
      state.resizes.push({ end: commit });
    },
    open: (id) => {
      state.opened.push(id);
    },
    connectionAt: (p, slop) => {
      state.slops.push(slop);
      return state.connection &&
        p.x >= 0 &&
        p.x <= 400 &&
        Math.abs(p.y - 400) <= slop
        ? "cn_a"
        : undefined;
    },
    selectConnection: (id) => {
      state.connections.push(id);
    },
    annotationAt: () => undefined,
    selectAnnotation: () => {},
    linkStart: (link) => {
      state.links.push({ start: link });
      return state.present && !state.refuses;
    },
    linkTo: (at, slop) => {
      state.links.push({ to: at, slop });
    },
    linkEnd: (commit) => {
      state.links.push({ end: commit });
    },
    now: () => state.now,
    after: (ms, then) => {
      const timer = { ms, then, ended: false };
      state.timers.push(timer);
      return () => {
        timer.ended = true;
      };
    },
    menu: (target, held) => {
      state.menus.push({ target, held });
    },
    band: (r) => {
      state.bands.push(r);
    },
    release: (id) => {
      state.released.push(id);
    },
  };
  return { state, gestures: new Gestures(h) };
}

function touch(id: number, x: number, y: number): PointerInput {
  return {
    id,
    x,
    y,
    kind: "touch",
    button: 0,
    buttons: 1,
    shift: false,
    additive: false,
  };
}

/** The bit of the browser's `buttons` of each button that `button` names. */
const held: Record<number, number> = { 0: 1, 1: 4, 2: 2, 5: 32 };

/** A mouse's event, or a pen's, of its button held, unless extra says otherwise. */
function mouse(
  x: number,
  y: number,
  extra: Partial<PointerInput> = {},
): PointerInput {
  return {
    id: 1,
    x,
    y,
    kind: "mouse",
    button: 0,
    shift: false,
    additive: false,
    buttons: held[extra.button ?? 0],
    ...extra,
  };
}

describe("the canvas's gestures", () => {
  // Verifies: FR-EDIT-01/AC1
  it("keeps the point between two pinching fingers under them, within 2 px", () => {
    const { state, gestures } = host();
    state.v = { x: 37.5, y: -12, zoom: 0.8 };
    // The fingers start around 400, 300, and spread apart, and turn, about it.
    const mid = { x: 400, y: 300 };
    const anchor = toWorld(state.v, mid);
    gestures.down(touch(1, 350, 300));
    gestures.down(touch(2, 450, 300));
    for (let step = 1; step <= 20; step++) {
      const r = 50 + step * 12;
      const angle = step * 0.05;
      gestures.move(
        touch(1, mid.x - r * Math.cos(angle), mid.y - r * Math.sin(angle)),
      );
      gestures.move(
        touch(2, mid.x + r * Math.cos(angle), mid.y + r * Math.sin(angle)),
      );
      const shown = toScreen(state.v, anchor);
      expect(Math.hypot(shown.x - mid.x, shown.y - mid.y)).toBeLessThan(2);
    }
    expect(state.v.zoom).toBeGreaterThan(2.5);
  });

  // Verifies: FR-EDIT-01/AC1
  it("keeps the point between the fingers under them as they pinch and move together", () => {
    const { state, gestures } = host();
    const anchor = toWorld(state.v, { x: 300, y: 300 });
    gestures.down(touch(1, 200, 300));
    gestures.down(touch(2, 400, 300));
    // Closer together, and both 100 px to the right and 50 down.
    gestures.move(touch(1, 350, 350));
    gestures.move(touch(2, 450, 350));
    const shown = toScreen(state.v, anchor);
    expect(Math.hypot(shown.x - 400, shown.y - 350)).toBeLessThan(2);
    expect(state.v.zoom).toBeCloseTo(0.5);
  });

  it("holds the point where the zoom stops at its range", () => {
    const { state, gestures } = host();
    state.v = { x: 0, y: 0, zoom: 3.5 };
    const anchor = toWorld(state.v, { x: 400, y: 300 });
    gestures.down(touch(1, 390, 300));
    gestures.down(touch(2, 410, 300));
    gestures.move(touch(1, 100, 300));
    gestures.move(touch(2, 700, 300));
    expect(state.v.zoom).toBe(4);
    const shown = toScreen(state.v, anchor);
    expect(Math.hypot(shown.x - 400, shown.y - 300)).toBeLessThan(2);
  });

  // Verifies: NFR-TOUCH-07
  it("ignores a third finger", () => {
    const { state, gestures } = host();
    expect(gestures.down(touch(1, 300, 300))).toBe(true);
    expect(gestures.down(touch(2, 500, 300))).toBe(true);
    expect(gestures.down(touch(3, 400, 100))).toBe(false);
    const before = state.v;
    gestures.move(touch(3, 0, 0));
    expect(state.v).toBe(before);
  });

  // Verifies: NFR-TOUCH-03
  it("pans with one finger by default, and selects in a rectangle in the select mode", () => {
    const pan = host("pan");
    pan.gestures.down(touch(1, 500, 500));
    pan.gestures.move(touch(1, 520, 500));
    pan.gestures.move(touch(1, 600, 450));
    pan.gestures.up(touch(1, 600, 450));
    expect(pan.state.v).toEqual({ x: -100, y: 50, zoom: 1 });
    expect(pan.state.selects).toEqual([]);

    const select = host("select");
    select.gestures.down(touch(1, 50, 50));
    select.gestures.move(touch(1, 200, 160));
    expect(select.state.bands.at(-1)).toEqual({
      x: 50,
      y: 50,
      width: 150,
      height: 110,
    });
    select.gestures.up(touch(1, 200, 160));
    expect(select.state.bands.at(-1)).toBeUndefined();
    expect(select.state.v).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(select.state.selects).toEqual([{ ids: ["nd_a"], how: "replace" }]);
  });

  it("pans in the select mode with the middle button, or with Space held", () => {
    const { state, gestures } = host("select");
    gestures.down(mouse(500, 500, { button: 1 }));
    gestures.move(mouse(540, 500, { button: 1 }));
    gestures.up(mouse(540, 500, { button: 1 }));
    expect(state.v.x).toBe(-40);
    gestures.setSpace(true);
    gestures.down(mouse(500, 500));
    gestures.move(mouse(500, 560));
    gestures.up(mouse(500, 560));
    expect(state.v.y).toBe(-60);
    expect(state.bands).toEqual([]);
  });

  it("keeps a rubber band on the board's point where it started, as the wheel moves the board under it", () => {
    const { state, gestures } = host("select");
    gestures.down(mouse(50, 50));
    gestures.move(mouse(200, 160));
    // The wheel brings 100 px more of the board below into view.
    gestures.wheel({
      x: 200,
      y: 160,
      dx: 0,
      dy: 100,
      deltaMode: 0,
      zoom: false,
      shift: false,
    });
    gestures.refresh();
    expect(state.bands.at(-1)).toEqual({
      x: 50,
      y: -50,
      width: 150,
      height: 210,
    });
    gestures.up(mouse(200, 160));
    expect(state.banded).toEqual([{ x: 50, y: 50, width: 150, height: 210 }]);
  });

  it("ends a rubber band, and finds a click's node, where the pointer went up, though no move told of it", () => {
    const { state, gestures } = host("select");
    gestures.down(mouse(50, 50));
    gestures.move(mouse(120, 90));
    gestures.up(mouse(200, 160));
    expect(state.banded).toEqual([{ x: 50, y: 50, width: 150, height: 110 }]);
    // Pressed 2 px beside the node, beyond a mouse's slop, and let go of on
    // its edge, within a mouse's threshold of a drag.
    gestures.down(mouse(342, 150));
    gestures.up(mouse(340, 150));
    expect(state.selects.at(-1)).toEqual({ ids: ["nd_a"], how: "replace" });
  });

  it("selects nothing with a click of the middle button, which pans", () => {
    const { state, gestures } = host("select");
    gestures.down(mouse(150, 150, { button: 1 }));
    gestures.up(mouse(150, 150, { button: 1 }));
    gestures.down(mouse(700, 500, { button: 1 }));
    gestures.up(mouse(700, 500, { button: 1 }));
    expect(state.selects).toEqual([]);
  });

  it("does not take a finger's small move for a drag, nor its tap for a pan", () => {
    const { state, gestures } = host();
    gestures.down(touch(1, 200, 150));
    gestures.move(touch(1, 205, 154));
    gestures.up(touch(1, 205, 154));
    expect(state.v).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(state.selects).toEqual([{ ids: ["nd_a"], how: "replace" }]);
  });

  it("selects the node that a tap or a click finds, adds it with Shift, and clears the selection on the empty canvas", () => {
    const { state, gestures } = host();
    gestures.down(mouse(150, 150));
    gestures.up(mouse(150, 150));
    gestures.down(mouse(150, 150, { shift: true }));
    gestures.up(mouse(150, 150, { shift: true }));
    gestures.down(mouse(700, 500));
    gestures.up(mouse(700, 500));
    gestures.down(mouse(700, 500, { additive: true }));
    gestures.up(mouse(700, 500, { additive: true }));
    expect(state.selects).toEqual([
      { ids: ["nd_a"], how: "replace" },
      { ids: ["nd_a"], how: "toggle" },
      { ids: [], how: "replace" },
    ]);
  });

  // Verifies: FR-EDIT-01/AC2
  it("needs no right click: the mouse's other buttons, and a pen's barrel button and eraser, do nothing", () => {
    const { state, gestures } = host();
    expect(gestures.down(mouse(100, 100, { button: 2 }))).toBe(false);
    gestures.move(mouse(300, 300, { button: 2 }));
    gestures.up(mouse(300, 300, { button: 2 }));
    for (const button of [2, 5]) {
      const pen = mouse(100, 100, { id: 2, kind: "pen", button });
      expect(gestures.down(pen)).toBe(false);
      gestures.move({ ...pen, x: 300, y: 300 });
      gestures.up({ ...pen, x: 300, y: 300 });
    }
    expect(state.v).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(state.selects).toEqual([]);
  });

  it("ends a press whose release it did not hear of once its pointer goes down again, rather than refuse the press", () => {
    const { state, gestures } = host("select");
    // A Ctrl+click on a Mac, whose release a menu of the system's took,
    // after a drag of a rubber band.
    expect(gestures.down(mouse(10, 10, { additive: true }))).toBe(true);
    gestures.move(mouse(60, 60));
    expect(state.bands.at(-1)).toBeDefined();
    // The next click, on the node, is followed, and selects it.
    expect(gestures.down(mouse(200, 150))).toBe(true);
    expect(state.bands.at(-1)).toBeUndefined();
    gestures.up(mouse(200, 150));
    expect(state.selects).toEqual([{ ids: ["nd_a"], how: "replace" }]);
    expect(gestures.tracks(1)).toBe(false);
  });

  it("ends a press, as cancelled, once its mouse or its pen moves without the button that pressed it", () => {
    const { state, gestures } = host("select");
    // A rubber band, whose mouse's release a menu of the system's took.
    gestures.down(mouse(10, 10));
    gestures.move(mouse(60, 60));
    gestures.move(mouse(80, 80, { buttons: 0 }));
    expect(gestures.tracks(1)).toBe(false);
    expect(state.bands.at(-1)).toBeUndefined();
    // A pen's, which hovers after its lost release, over the node.
    const pen = mouse(10, 10, { id: 2, kind: "pen" });
    gestures.down(pen);
    gestures.move({ ...pen, x: 60, y: 60 });
    gestures.move({ ...pen, x: 200, y: 150, buttons: 0 });
    expect(gestures.tracks(2)).toBe(false);
    // A chord: the right button went down after the primary, which went up
    // as it stays down, and the right one draws no rubber band, nor goes up
    // to a click that selects the node under it.
    gestures.down(mouse(200, 150));
    gestures.move(mouse(200, 150, { buttons: 3 }));
    gestures.move(mouse(180, 140, { buttons: 2 }));
    gestures.move(mouse(10, 10, { buttons: 2 }));
    gestures.up(mouse(10, 10, { button: 2, buttons: 0 }));
    // A middle button's pan, whose button went up as the primary stays down.
    gestures.down(mouse(500, 500, { button: 1 }));
    gestures.move(mouse(500, 500, { button: 1, buttons: 5 }));
    gestures.move(mouse(540, 500, { button: 1, buttons: 1 }));
    expect(gestures.tracks(1)).toBe(false);
    expect(state.v).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(state.banded).toEqual([]);
    expect(state.selects).toEqual([]);
    // A finger is down as long as it moves, whatever its buttons say.
    gestures.down(touch(3, 500, 500));
    gestures.move({ ...touch(3, 540, 500), buttons: 0 });
    expect(gestures.tracks(3)).toBe(true);
    expect(state.bands.at(-1)).toBeDefined();
  });

  it("pinches with two fingers alone, lets a press of another kind of pointer take the canvas from the one before, but a palm's under a pen, and gives back each pointer that it no longer follows", () => {
    const { state, gestures } = host();
    // A mouse whose release the canvas did not hear of, and that stays
    // still, and a finger that touches the screen: the finger pans.
    gestures.down(mouse(100, 100));
    expect(gestures.down(touch(2, 500, 300))).toBe(true);
    expect(gestures.tracks(1)).toBe(false);
    gestures.move(touch(2, 560, 300));
    expect(state.v).toEqual({ x: -60, y: 0, zoom: 1 });
    // A pen's press takes the canvas from the finger in turn.
    const pen = mouse(300, 300, { id: 3, kind: "pen" });
    expect(gestures.down(pen)).toBe(true);
    expect(gestures.tracks(2)).toBe(false);
    gestures.move(touch(2, 700, 300));
    // A palm that rests on the screen as the pen draws is ignored, and the
    // pen goes on.
    expect(gestures.down(touch(6, 500, 500))).toBe(false);
    gestures.move(touch(6, 600, 500));
    expect(gestures.tracks(3)).toBe(true);
    gestures.move({ ...pen, x: 300, y: 400 });
    expect(state.v).toEqual({ x: -60, y: -100, zoom: 1 });
    gestures.up({ ...pen, x: 300, y: 400 });
    // A mouse's press while two fingers pinch takes it from them both.
    gestures.down(touch(4, 200, 300));
    gestures.down(touch(5, 400, 300));
    expect(gestures.down(mouse(300, 300))).toBe(true);
    expect(gestures.tracks(4) || gestures.tracks(5)).toBe(false);
    gestures.move(touch(5, 600, 300));
    expect(state.v.zoom).toBe(1);
    // Each pointer that a press took the canvas from, and the pen that went
    // up, but not the palm, which the canvas never followed.
    expect(state.released).toEqual([1, 2, 3, 4, 5]);
  });

  it("goes on panning with the finger that stays once the other lifts", () => {
    const { state, gestures } = host();
    gestures.down(touch(1, 200, 300));
    gestures.down(touch(2, 400, 300));
    gestures.up(touch(2, 400, 300));
    const before = state.v;
    gestures.move(touch(1, 260, 300));
    expect(state.v.x).toBeCloseTo(before.x - 60 / before.zoom);
    gestures.up(touch(1, 260, 300));
    expect(gestures.tracks(1)).toBe(false);
  });

  it("pans with the wheel, sideways with Shift, and zooms about the pointer with Ctrl or a trackpad's pinch", () => {
    const { state, gestures } = host();
    gestures.wheel({
      x: 0,
      y: 0,
      dx: 0,
      dy: 100,
      deltaMode: 0,
      zoom: false,
      shift: false,
    });
    expect(state.v).toEqual({ x: 0, y: 100, zoom: 1 });
    gestures.wheel({
      x: 0,
      y: 0,
      dx: 0,
      dy: 3,
      deltaMode: 1,
      zoom: false,
      shift: true,
    });
    expect(state.v).toEqual({ x: 48, y: 100, zoom: 1 });
    const at = { x: 400, y: 300 };
    const anchor = toWorld(state.v, at);
    gestures.wheel({
      ...at,
      dx: 0,
      dy: -10,
      deltaMode: 0,
      zoom: true,
      shift: false,
    });
    expect(state.v.zoom).toBeCloseTo(Math.exp(0.1));
    const shown = toScreen(state.v, anchor);
    expect(shown.x).toBeCloseTo(400);
    expect(shown.y).toBeCloseTo(300);
    // A mouse's notch zooms by a step, not to the end of the range.
    gestures.wheel({
      ...at,
      dx: 0,
      dy: 1000,
      deltaMode: 0,
      zoom: true,
      shift: false,
    });
    expect(state.v.zoom).toBeCloseTo(Math.exp(0.1) * Math.exp(-0.25));
  });

  it("pans a wheel's page by the canvas's width across and its height down", () => {
    const { state, gestures } = host();
    const page = { x: 0, y: 0, deltaMode: 2, zoom: false, shift: false };
    gestures.wheel({ ...page, dx: 1, dy: 0 });
    expect(state.v).toEqual({ x: 800, y: 0, zoom: 1 });
    gestures.wheel({ ...page, dx: 0, dy: 1 });
    expect(state.v).toEqual({ x: 800, y: 600, zoom: 1 });
  });

  it("zooms with Safari's trackpad pinch", () => {
    const { state, gestures } = host();
    gestures.scale({ x: 0, y: 0 }, 1, 1.5);
    gestures.scale({ x: 0, y: 0 }, 1.5, 3);
    expect(state.v.zoom).toBeCloseTo(3);
  });

  it("leaves the gesture that Safari sends of an iPad's pinch to the fingers' own", () => {
    const { state, gestures } = host();
    gestures.down(touch(1, 300, 300));
    gestures.down(touch(2, 500, 300));
    gestures.move(touch(2, 700, 300));
    // The fingers moved apart from 200 px to 400: twice the zoom, once.
    gestures.scale({ x: 500, y: 300 }, 1, 2);
    expect(state.v.zoom).toBeCloseTo(2);
    gestures.up(touch(1, 300, 300));
    gestures.up(touch(2, 700, 300));
    gestures.scale({ x: 500, y: 300 }, 2, 3);
    expect(state.v.zoom).toBeCloseTo(3);
  });

  it("zooms with no gesture of Safari's of fingers that it ignores under a pen, as a palm's", () => {
    const { state, gestures } = host("select");
    const pen = mouse(100, 100, { id: 1, kind: "pen" });
    gestures.down(pen);
    gestures.move({ ...pen, x: 300, y: 300 });
    expect(gestures.down(touch(2, 500, 300))).toBe(false);
    expect(gestures.down(touch(3, 700, 300))).toBe(false);
    gestures.scale({ x: 600, y: 300 }, 1, 2);
    expect(state.v).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(state.bands.at(-1)).toEqual({
      x: 100,
      y: 100,
      width: 200,
      height: 200,
    });
  });

  it("ends a pen's press whose release it did not hear of once the pen leaves the range where it hovers, so that a finger takes the canvas again", () => {
    const { state, gestures } = host();
    const pen = mouse(100, 100, { id: 1, kind: "pen" });
    gestures.down(pen);
    gestures.move({ ...pen, x: 140, y: 100 });
    // Lifted straight out of the range, with no move after its release.
    gestures.leave({ ...pen, x: 140, y: 100, buttons: 0 });
    expect(gestures.tracks(1)).toBe(false);
    expect(state.released).toEqual([1]);
    expect(gestures.down(touch(2, 500, 300))).toBe(true);
    gestures.move(touch(2, 560, 300));
    expect(state.v).toEqual({ x: -100, y: 0, zoom: 1 });
    // A pointer that leaves with its button down, as a mouse whose capture
    // the browser did not take, goes on.
    gestures.down(mouse(100, 100, { id: 3 }));
    gestures.leave(mouse(150, 100, { id: 3 }));
    expect(gestures.tracks(3)).toBe(true);
    expect(state.v).toEqual({ x: -150, y: 0, zoom: 1 });
  });

  it("goes on with a gesture from where the board is once the canvas moved it by itself, as with its fit", () => {
    const { state, gestures } = host("select");
    // A pinch: its next move zooms from the new viewport, by the fingers'
    // ratio since, about the board's point that is between them now.
    gestures.down(touch(1, 300, 300));
    gestures.down(touch(2, 500, 300));
    gestures.move(touch(2, 600, 300));
    let from = state.v;
    state.v = { x: 1000, y: 2000, zoom: 0.5 };
    gestures.replaced(from);
    const between = toWorld(state.v, { x: 450, y: 300 });
    gestures.move(touch(2, 900, 300));
    expect(state.v.zoom).toBeCloseTo(0.5 * (600 / 300));
    const held = toScreen(state.v, between);
    expect(held.x).toBeCloseTo(600);
    expect(held.y).toBeCloseTo(300);
    gestures.up(touch(1, 300, 300));
    gestures.up(touch(2, 900, 300));
    // A rubber band keeps its corner where it is on the canvas.
    gestures.down(mouse(100, 100));
    gestures.move(mouse(200, 200));
    from = state.v;
    state.v = { x: -50, y: -50, zoom: 2 };
    gestures.replaced(from);
    expect(state.bands.at(-1)).toEqual({
      x: 100,
      y: 100,
      width: 100,
      height: 100,
    });
    gestures.up(mouse(200, 200));
    expect(state.banded.at(-1)).toEqual({ x: 0, y: 0, width: 50, height: 50 });
  });
});

describe("the canvas's gestures of a board that may be changed", () => {
  // Verifies: NFR-TOUCH-05
  it("moves the selection by a finger's drag that starts on a selected node, once it has moved 8 px, and taps rather than moves before", () => {
    const { state, gestures } = host("pan", true);
    state.selected = ["nd_a"];
    gestures.down(touch(1, 150, 150));
    gestures.move(touch(1, 155, 154));
    expect(state.moves).toEqual([]);
    gestures.up(touch(1, 155, 154));
    // Under the threshold, it was a tap, which selects the node.
    expect(state.moves).toEqual([]);
    expect(state.selects.at(-1)).toEqual({ ids: ["nd_a"], how: "replace" });
    gestures.down(touch(1, 150, 150));
    gestures.move(touch(1, 160, 150));
    gestures.move(touch(1, 190, 170));
    gestures.up(touch(1, 190, 170));
    expect(state.moves).toEqual([
      { start: "nd_a" },
      { to: { x: 10, y: 0 } },
      { to: { x: 40, y: 20 } },
      { to: { x: 40, y: 20 } },
      { end: true },
    ]);
    // The board did not pan.
    expect(state.v).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it("pans by a drag that starts on a node that is not selected in the pan mode, and selects and moves it in the select mode", () => {
    const pan = host("pan", true);
    pan.gestures.down(touch(1, 150, 150));
    pan.gestures.move(touch(1, 200, 150));
    pan.gestures.up(touch(1, 200, 150));
    expect(pan.state.moves).toEqual([]);
    expect(pan.state.v.x).toBe(-50);
    const select = host("select", true);
    select.gestures.down(mouse(150, 150, { shift: true }));
    select.gestures.move(mouse(170, 150, { shift: true }));
    select.gestures.up(mouse(170, 150, { shift: true }));
    expect(select.state.selects).toEqual([{ ids: ["nd_a"], how: "add" }]);
    expect(select.state.moves.at(0)).toEqual({ start: "nd_a" });
    expect(select.state.moves.at(-1)).toEqual({ end: true });
    // A drag that starts on the empty board draws a rubber band still.
    select.gestures.down(mouse(500, 500));
    select.gestures.move(mouse(520, 520));
    expect(select.state.bands.at(-1)).toEqual({
      x: 500,
      y: 500,
      width: 20,
      height: 20,
    });
  });

  it("moves nothing on a board that may not be changed, nor with the middle button or Space, which pan", () => {
    const locked = host("select", false);
    locked.state.selected = ["nd_a"];
    locked.gestures.down(mouse(150, 150));
    locked.gestures.move(mouse(200, 200));
    expect(locked.state.moves).toEqual([]);
    expect(locked.state.bands.at(-1)).toBeDefined();
    const open = host("select", true);
    open.state.selected = ["nd_a"];
    open.gestures.setSpace(true);
    open.gestures.down(mouse(150, 150));
    open.gestures.move(mouse(200, 150));
    expect(open.state.moves).toEqual([]);
    expect(open.state.v.x).toBe(-50);
  });

  it("moves, pans, selects, and taps nothing by a drag of a node that went before it was one, or that the host refuses to move, as while its handle resizes it", () => {
    // A node that another session deleted under the press, in the select
    // mode, which would select it first.
    const gone = host("select", true);
    gone.gestures.down(mouse(150, 150));
    gone.state.present = false;
    gone.gestures.move(mouse(200, 150));
    gone.gestures.move(mouse(250, 180));
    gone.gestures.up(mouse(250, 180));
    expect(gone.state.selects).toEqual([]);
    expect(gone.state.moves).toEqual([{ start: "nd_a" }]);
    expect(gone.state.v).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(gone.state.bands).toEqual([]);
    // A selected node whose move the host refuses, in the pan mode.
    const refused = host("pan", true);
    refused.state.selected = ["nd_a"];
    refused.state.refuses = true;
    refused.gestures.down(touch(1, 150, 150));
    refused.gestures.move(touch(1, 200, 150));
    refused.gestures.up(touch(1, 200, 150));
    expect(refused.state.moves).toEqual([{ start: "nd_a" }]);
    expect(refused.state.v).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(refused.state.selects).toEqual([]);
    expect(refused.state.released).toEqual([1]);
    // A node that is not selected, in the select mode, whose move the host
    // refuses, as under one finger while another resizes the selected node
    // by its handle: it is not selected either, which would take the
    // handle, and its resize, away.
    const picked = host("select", true);
    picked.state.selected = ["nd_b"];
    picked.state.refuses = true;
    picked.gestures.down(touch(1, 150, 150));
    picked.gestures.move(touch(1, 200, 150));
    picked.gestures.up(touch(1, 200, 150));
    expect(picked.state.moves).toEqual([{ start: "nd_a" }]);
    expect(picked.state.selects).toEqual([]);
    expect(picked.state.selected).toEqual(["nd_b"]);
    expect(picked.state.bands).toEqual([]);
  });

  it("ends a move, where it started, as a second finger pinches, or the press is cancelled", () => {
    const { state, gestures } = host("pan", true);
    state.selected = ["nd_a"];
    gestures.down(touch(1, 150, 150));
    gestures.move(touch(1, 200, 150));
    gestures.down(touch(2, 400, 400));
    expect(state.moves.at(-1)).toEqual({ end: false });
    gestures.up(touch(1, 200, 150));
    gestures.up(touch(2, 400, 400));
    state.moves = [];
    gestures.down(touch(1, 150, 150));
    gestures.move(touch(1, 200, 150));
    gestures.cancel({ id: 1 });
    expect(state.moves.at(-1)).toEqual({ end: false });
  });

  it("opens a node by a second tap on it soon after the first, but not by a tap that adds to the selection, nor one that comes late", () => {
    const { state, gestures } = host("pan", true);
    gestures.down(touch(1, 150, 150));
    gestures.up(touch(1, 150, 150));
    state.now = 300;
    gestures.down(touch(1, 152, 151));
    gestures.up(touch(1, 152, 151));
    expect(state.opened).toEqual(["nd_a"]);
    // A third tap starts anew.
    state.now = 400;
    gestures.down(touch(1, 150, 150));
    gestures.up(touch(1, 150, 150));
    expect(state.opened).toEqual(["nd_a"]);
    state.now = 1000;
    gestures.down(touch(1, 150, 150));
    gestures.up(touch(1, 150, 150));
    expect(state.opened).toEqual(["nd_a"]);
    state.now = 1100;
    gestures.down(mouse(150, 150, { shift: true }));
    gestures.up(mouse(150, 150, { shift: true }));
    expect(state.opened).toEqual(["nd_a"]);
  });

  it("opens a node by two taps in a row alone, not by a tap after a drag, a pinch, or a press of the handle that came after the first", () => {
    const { state, gestures } = host("pan", true);
    const tap = (at: number) => {
      state.now = at;
      gestures.down(touch(1, 150, 150));
      gestures.up(touch(1, 150, 150));
    };
    // A tap, a drag of the node, which moves it, and a tap soon after.
    tap(0);
    state.now = 100;
    gestures.down(touch(1, 150, 150));
    gestures.move(touch(1, 200, 150));
    gestures.up(touch(1, 200, 150));
    tap(300);
    expect(state.opened).toEqual([]);
    // A tap, a pinch, and a tap.
    tap(1000);
    gestures.down(touch(1, 150, 150));
    gestures.down(touch(2, 400, 400));
    gestures.up(touch(2, 400, 400));
    gestures.up(touch(1, 150, 150));
    tap(1300);
    expect(state.opened).toEqual([]);
    // A tap, a tap of the node's handle, and a tap.
    tap(2000);
    gestures.down(touch(1, 340, 220), "nd_a");
    gestures.up(touch(1, 340, 220));
    tap(2300);
    expect(state.opened).toEqual([]);
    // Two taps in a row.
    tap(2400);
    expect(state.opened).toEqual(["nd_a"]);
  });

  it("ends a rubber band, a move, or a resize under way, cancelled, as Escape asks, and holds its pointer until it goes up", () => {
    const { state, gestures } = host("select", true);
    expect(gestures.cancelDrag()).toBe(false);
    // A rubber band selects nothing.
    gestures.down(touch(1, 500, 500));
    gestures.move(touch(1, 50, 50));
    expect(gestures.cancelDrag()).toBe(true);
    expect(state.bands.at(-1)).toBeUndefined();
    gestures.move(touch(1, 40, 40));
    gestures.up(touch(1, 40, 40));
    expect(state.banded).toEqual([]);
    expect(state.selects).toEqual([]);
    // A move goes back where it started.
    state.selected = ["nd_a"];
    gestures.down(touch(1, 150, 150));
    gestures.move(touch(1, 200, 150));
    expect(gestures.cancelDrag()).toBe(true);
    expect(state.moves.at(-1)).toEqual({ end: false });
    gestures.move(touch(1, 300, 150));
    gestures.up(touch(1, 300, 150));
    expect(state.moves.at(-1)).toEqual({ end: false });
    // A resize sizes nothing.
    gestures.down(touch(1, 340, 220), "nd_a");
    gestures.move(touch(1, 360, 220));
    expect(gestures.cancelDrag()).toBe(true);
    expect(state.resizes.at(-1)).toEqual({ end: false });
    gestures.up(touch(1, 400, 220));
    expect(state.resizes.at(-1)).toEqual({ end: false });
    expect(state.released).toContain(1);
    // A pan, which changes nothing of the board, has nothing to cancel.
    gestures.down(mouse(500, 500, { button: 1 }));
    gestures.move(mouse(520, 500, { button: 1 }));
    expect(gestures.cancelDrag()).toBe(false);
  });
});

describe("the canvas's gestures of a drag beside a node", () => {
  it("draws a rubber band from just beside a node, within a tap's slop of it, rather than move it", () => {
    const { state, gestures } = host("select", true);
    // 6 px left of the node, which a finger's tap there would find.
    gestures.down(touch(1, 94, 150));
    gestures.move(touch(1, 200, 200));
    expect(state.moves).toEqual([]);
    expect(state.bands.at(-1)).toEqual({
      x: 94,
      y: 150,
      width: 106,
      height: 50,
    });
    gestures.cancel({ id: 1 });
    gestures.down(touch(1, 94, 150));
    gestures.up(touch(1, 94, 150));
    expect(state.selects.at(-1)).toEqual({ ids: ["nd_a"], how: "replace" });
  });
});

describe("the canvas's gestures of a node's resize handle", () => {
  // Verifies: NFR-TOUCH-05
  it("resizes the node by a drag of its handle, from 8 px of a finger and 4 of a mouse, in either mode, and taps nothing", () => {
    for (const mode of ["pan", "select"] as const) {
      const { state, gestures } = host(mode, true);
      state.selected = ["nd_a"];
      // A finger's tap on the handle selects, opens, and resizes nothing.
      gestures.down(touch(1, 340, 220), "nd_a");
      gestures.move(touch(1, 345, 224));
      gestures.up(touch(1, 345, 224));
      expect(state.resizes).toEqual([]);
      expect(state.selects).toEqual([]);
      gestures.down(touch(1, 340, 220), "nd_a");
      gestures.move(touch(1, 350, 220));
      gestures.up(touch(1, 380, 240));
      expect(state.resizes).toEqual([
        { start: "nd_a" },
        { to: { x: 10, y: 0 } },
        { to: { x: 40, y: 20 } },
        { end: true },
      ]);
      state.resizes = [];
      gestures.down(mouse(340, 220), "nd_a");
      gestures.move(mouse(345, 220));
      gestures.up(mouse(345, 220));
      expect(state.resizes.at(0)).toEqual({ start: "nd_a" });
      expect(state.resizes.at(-1)).toEqual({ end: true });
      expect(state.v).toEqual({ x: 0, y: 0, zoom: 1 });
      expect(state.selects).toEqual([]);
    }
  });

  it("keeps a resize's corner under its pointer as the board moves under it, by the wheel, or by the canvas's fit", () => {
    const { state, gestures } = host("pan", true);
    state.v = { x: 0, y: 0, zoom: 2 };
    gestures.down(mouse(680, 440), "nd_a");
    gestures.move(mouse(700, 440));
    // 20 px at 200% are 10 units of the board.
    expect(state.resizes.at(-1)).toEqual({ to: { x: 10, y: 0 } });
    // The wheel pans the board 100 px under the pointer, which is still:
    // the node's corner follows the pointer, 50 units more.
    gestures.wheel({
      x: 700,
      y: 440,
      dx: 100,
      dy: 0,
      deltaMode: 0,
      zoom: false,
      shift: false,
    });
    gestures.refresh();
    expect(state.resizes.at(-1)).toEqual({ to: { x: 60, y: 0 } });
    // The canvas's own move of the board keeps the resize where it is on
    // the canvas.
    const from = state.v;
    state.v = { x: 500, y: 500, zoom: 1 };
    gestures.replaced(from);
    expect(state.resizes.at(-1)).toEqual({ to: { x: 120, y: 0 } });
    gestures.up(mouse(700, 440));
    expect(state.resizes.at(-1)).toEqual({ end: true });
  });

  it("ends a resize, cancelled, as a second finger pinches, as another pointer's press takes the canvas, or as its handle goes, and pans by a drag of the handle of the middle button", () => {
    const { state, gestures } = host("pan", true);
    gestures.down(touch(1, 340, 220), "nd_a");
    gestures.move(touch(1, 360, 220));
    gestures.down(touch(2, 600, 400));
    expect(state.resizes.at(-1)).toEqual({ end: false });
    gestures.up(touch(1, 360, 220));
    gestures.up(touch(2, 600, 400));
    // A mouse's press, as on the handle, while a finger resizes.
    state.resizes = [];
    gestures.down(touch(1, 340, 220), "nd_a");
    gestures.move(touch(1, 360, 220));
    gestures.down(mouse(360, 220), "nd_a");
    expect(state.resizes).toEqual([
      { start: "nd_a" },
      { to: { x: 20, y: 0 } },
      { end: false },
    ]);
    gestures.up(mouse(360, 220));
    expect(state.resizes.at(-1)).toEqual({ end: false });
    // The handle goes while the resize is under way: its pointer does
    // nothing more, nor does it after it goes, as one that went before
    // its drag.
    state.resizes = [];
    gestures.down(mouse(340, 220), "nd_a");
    gestures.move(mouse(360, 220));
    gestures.handleGone("nd_a");
    gestures.move(mouse(400, 260));
    gestures.up(mouse(400, 260));
    expect(state.resizes).toEqual([
      { start: "nd_a" },
      { to: { x: 20, y: 0 } },
      { end: false },
    ]);
    state.resizes = [];
    gestures.down(mouse(340, 220), "nd_a");
    gestures.handleGone("nd_a");
    gestures.move(mouse(400, 260));
    gestures.up(mouse(400, 260));
    expect(state.resizes).toEqual([]);
    expect(state.selects).toEqual([]);
    expect(state.v).toEqual({ x: 0, y: 0, zoom: 1 });
    // The middle button pans, on the handle as on the canvas.
    gestures.down(mouse(340, 220, { button: 1 }), "nd_a");
    gestures.move(mouse(380, 220, { button: 1 }));
    gestures.up(mouse(380, 220, { button: 1, buttons: 0 }));
    expect(state.resizes).toEqual([]);
    expect(state.v.x).toBe(-40);
    // So does a drag with Space held, whose click taps nothing: twice in a
    // row on the node, as the inner part of the handle is, it opens
    // nothing, and beside it, as the outer part is, it clears nothing.
    gestures.setSpace(true);
    state.selected = ["nd_a"];
    for (const [at, x] of [
      [0, 335],
      [100, 335],
      [200, 345],
    ]) {
      state.now = at;
      gestures.down(mouse(x, 215), "nd_a");
      gestures.up(mouse(x, 215));
    }
    expect(state.selects).toEqual([]);
    expect(state.opened).toEqual([]);
    expect(state.selected).toEqual(["nd_a"]);
  });

  it("ignores a finger on the handle while a pen is down, as a palm's, and holds a drag whose resize the host refuses", () => {
    const { state, gestures } = host("select", true);
    const pen = mouse(500, 500, { kind: "pen" });
    gestures.down(pen);
    gestures.move({ ...pen, x: 520, y: 520 });
    expect(gestures.down(touch(2, 340, 220), "nd_a")).toBe(false);
    gestures.move(touch(2, 400, 260));
    expect(state.resizes).toEqual([]);
    expect(state.bands.at(-1)).toEqual({
      x: 500,
      y: 500,
      width: 20,
      height: 20,
    });
    gestures.up({ ...pen, x: 520, y: 520, buttons: 0 });
    // A node that went before the drag of its handle resizes nothing.
    state.present = false;
    gestures.down(touch(1, 340, 220), "nd_a");
    gestures.move(touch(1, 400, 260));
    gestures.up(touch(1, 400, 260));
    expect(state.resizes).toEqual([{ start: "nd_a" }]);
    expect(state.released).toContain(1);
  });
});

describe("the canvas's gestures of a link handle and of a connection", () => {
  const port: Link = { kind: "new", node: "nd_a", port: "out" };

  // Verifies: NFR-TOUCH-05
  it("links what a handle holds by a drag of it, from 8 px of a finger and 4 of a mouse, in either mode, taking its end to the pointer with a tap's slop, and taps nothing", () => {
    for (const mode of ["pan", "select"] as const) {
      const { state, gestures } = host(mode, true);
      // A finger's tap on the handle selects, moves, and links nothing.
      gestures.down(touch(1, 340, 160), port);
      gestures.move(touch(1, 345, 164));
      gestures.up(touch(1, 345, 164));
      expect(state.links).toEqual([]);
      expect(state.selects).toEqual([]);
      expect(state.moves).toEqual([]);
      gestures.down(touch(1, 340, 160), port);
      gestures.move(touch(1, 350, 160));
      gestures.up(touch(1, 500, 300));
      expect(state.links).toEqual([
        { start: port },
        { to: { x: 350, y: 160 }, slop: 12 },
        { to: { x: 500, y: 300 }, slop: 12 },
        { end: true },
      ]);
      state.links = [];
      gestures.down(mouse(340, 160), port);
      gestures.move(mouse(345, 160));
      gestures.up(mouse(345, 160));
      expect(state.links).toEqual([
        { start: port },
        { to: { x: 345, y: 160 }, slop: 1 },
        { to: { x: 345, y: 160 }, slop: 1 },
        { end: true },
      ]);
      expect(state.v).toEqual({ x: 0, y: 0, zoom: 1 });
      expect(state.selects).toEqual([]);
    }
  });

  it("keeps a link's end under its pointer as the board moves under it, at the zoom's slop", () => {
    const { state, gestures } = host("pan", true);
    state.v = { x: 0, y: 0, zoom: 2 };
    gestures.down(touch(1, 680, 320), port);
    gestures.move(touch(1, 700, 320));
    expect(state.links.at(-1)).toEqual({ to: { x: 350, y: 160 }, slop: 6 });
    gestures.wheel({
      x: 700,
      y: 320,
      dx: 100,
      dy: 0,
      deltaMode: 0,
      zoom: false,
      shift: false,
    });
    gestures.refresh();
    expect(state.links.at(-1)).toEqual({ to: { x: 400, y: 160 }, slop: 6 });
    const from = state.v;
    state.v = { x: 500, y: 500, zoom: 1 };
    gestures.replaced(from);
    expect(state.links.at(-1)).toEqual({ to: { x: 1200, y: 820 }, slop: 12 });
  });

  it("ends a link, cancelled, as a second finger pinches, as Escape asks, or as its handle goes, holds one that the host refuses, and pans by a drag of the handle with Space held", () => {
    const { state, gestures } = host("pan", true);
    gestures.down(touch(1, 340, 160), port);
    gestures.move(touch(1, 360, 160));
    gestures.down(touch(2, 600, 400));
    expect(state.links.at(-1)).toEqual({ end: false });
    gestures.cancelAll();
    // Escape, or a board that may no longer be changed.
    state.links = [];
    gestures.down(mouse(340, 160), port);
    gestures.move(mouse(360, 160));
    expect(gestures.cancelDrag()).toBe(true);
    expect(state.links.at(-1)).toEqual({ end: false });
    // The pointer does nothing more until it goes up.
    gestures.move(mouse(400, 200));
    gestures.up(mouse(400, 200));
    expect(state.links.filter((l) => "end" in l)).toEqual([{ end: false }]);
    // The handle of another link going ends nothing; its own ends the drag,
    // or its press, which then links nothing.
    state.links = [];
    gestures.down(mouse(340, 160), port);
    gestures.move(mouse(360, 160));
    gestures.linkGone({ kind: "to", connection: "cn_a" });
    expect(state.links.at(-1)).toEqual({ to: { x: 360, y: 160 }, slop: 1 });
    gestures.linkGone({ ...port });
    expect(state.links.at(-1)).toEqual({ end: false });
    gestures.up(mouse(360, 160));
    state.links = [];
    gestures.down(mouse(340, 160), port);
    gestures.linkGone(port);
    gestures.move(mouse(380, 160));
    gestures.up(mouse(380, 160));
    expect(state.links).toEqual([]);
    // A link that the host refuses, as of a node that went, does nothing.
    state.refuses = true;
    gestures.down(mouse(340, 160), port);
    gestures.move(mouse(380, 160));
    gestures.up(mouse(380, 160));
    expect(state.links).toEqual([{ start: port }]);
    expect(state.v).toEqual({ x: 0, y: 0, zoom: 1 });
    state.refuses = false;
    // With Space held, the handle's drag pans, as the canvas under it.
    state.links = [];
    gestures.setSpace(true);
    gestures.down(mouse(340, 160), port);
    gestures.move(mouse(360, 160));
    gestures.up(mouse(360, 160));
    expect(state.links).toEqual([]);
    expect(state.v.x).toBe(-20);
  });

  it("selects the connection whose line a tap is on, where no node is, a mouse's within a pen's slop, and not with Shift, Ctrl, or Cmd", () => {
    const { state, gestures } = host("pan", true);
    state.connection = true;
    state.selected = ["nd_a"];
    gestures.down(mouse(200, 404));
    gestures.up(mouse(200, 404));
    expect(state.connections).toEqual(["cn_a"]);
    expect(state.slops).toEqual([6]);
    expect(state.selects).toEqual([]);
    // A finger's, within its own.
    gestures.down(touch(1, 200, 410));
    gestures.up(touch(1, 200, 410));
    expect(state.connections).toEqual(["cn_a", "cn_a"]);
    expect(state.slops).toEqual([6, 12]);
    // With Shift, it selects nothing, and clears nothing.
    gestures.down(mouse(200, 404, { shift: true }));
    gestures.up(mouse(200, 404, { shift: true }));
    expect(state.connections).toHaveLength(2);
    expect(state.selects).toEqual([]);
    // Beside the line, the tap clears the selection, as on the empty board.
    gestures.down(mouse(200, 420));
    gestures.up(mouse(200, 420));
    expect(state.selects).toEqual([{ ids: [], how: "replace" }]);
    // A node under the tap is selected rather than a line there.
    state.other = { x: 0, y: 380, width: 400, height: 40 };
    gestures.down(mouse(200, 400));
    gestures.up(mouse(200, 400));
    expect(state.selects.at(-1)).toEqual({ ids: ["nd_b"], how: "replace" });
    expect(state.connections).toHaveLength(2);
  });
});

describe("the canvas's gestures of a long press", () => {
  /** Lets the time of the long presses that the gestures count be up, of those whose count they have not ended. */
  function hold(state: ReturnType<typeof host>["state"]) {
    for (const timer of state.timers.splice(0)) {
      if (!timer.ended) {
        timer.then();
      }
    }
  }

  // Verifies: NFR-TOUCH-02
  it("opens the context menu of the node under a finger, or a pen, held for 400 ms where it went down, and taps and drags nothing after", () => {
    const { state, gestures } = host("pan", true);
    gestures.down(touch(1, 200, 150));
    expect(state.timers.map((t) => t.ms)).toEqual([longPressTime]);
    expect(longPressTime).toBe(400);
    // Within the drag's threshold, the press is held still.
    gestures.move(touch(1, 203, 152));
    hold(state);
    expect(state.menus).toEqual([
      {
        target: { kind: "node", node: "nd_a", at: { x: 203, y: 152 } },
        held: true,
      },
    ]);
    // The finger moves on, and lifts: no pan, no move, and no tap.
    gestures.move(touch(1, 260, 150));
    gestures.up(touch(1, 260, 150));
    expect(state.v).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(state.selects).toEqual([]);
    expect(state.moves).toEqual([]);
    expect(state.released).toEqual([1]);
    // The tap after it is a tap again, and no second tap of one before.
    gestures.down(touch(1, 200, 150));
    gestures.up(touch(1, 200, 150));
    expect(state.selects).toEqual([{ ids: ["nd_a"], how: "replace" }]);
    expect(state.opened).toEqual([]);
    // A pen's tip is held as a finger is.
    state.menus = [];
    state.timers = [];
    gestures.down(mouse(200, 150, { kind: "pen" }));
    hold(state);
    expect(state.menus).toHaveLength(1);
    gestures.up(mouse(200, 150, { kind: "pen", buttons: 0 }));
  });

  // Verifies: NFR-TOUCH-02
  it("opens the menu of the connection whose line the finger is on, on a board that may be changed, and of the board itself elsewhere", () => {
    const { state, gestures } = host("pan", true);
    state.connection = true;
    gestures.down(touch(1, 200, 408));
    hold(state);
    gestures.up(touch(1, 200, 408));
    gestures.down(touch(1, 600, 500));
    hold(state);
    gestures.up(touch(1, 600, 500));
    expect(state.menus).toEqual([
      {
        target: {
          kind: "connection",
          connection: "cn_a",
          at: { x: 200, y: 408 },
        },
        held: true,
      },
      { target: { kind: "board", at: { x: 600, y: 500 } }, held: true },
    ]);
    // At another zoom, the point is the board's.
    state.menus = [];
    state.v = { x: 100, y: 50, zoom: 2 };
    gestures.down(touch(1, 20, 20));
    hold(state);
    expect(state.menus[0].target).toEqual({
      kind: "board",
      at: { x: 110, y: 60 },
    });
  });

  it("opens no menu for a press that became a drag, a pinch, or a tap before its time was up, nor for a mouse's, nor for a press of a handle", () => {
    const { state, gestures } = host("pan", true);
    // A drag, from its threshold on, which ends the count.
    gestures.down(touch(1, 200, 150));
    expect(state.timers.at(-1)?.ended).toBe(false);
    gestures.move(touch(1, 200, 170));
    expect(state.timers.at(-1)?.ended).toBe(true);
    hold(state);
    gestures.up(touch(1, 200, 170));
    expect(state.v.y).toBe(-20);
    // A tap, which ends the count.
    gestures.down(touch(1, 200, 150));
    gestures.up(touch(1, 200, 150));
    expect(state.timers.at(-1)?.ended).toBe(true);
    hold(state);
    // A pinch, whose second finger ends the count of the first, and counts
    // none of its own.
    gestures.down(touch(1, 200, 150));
    gestures.down(touch(2, 300, 150));
    expect(state.timers).toHaveLength(1);
    expect(state.timers[0].ended).toBe(true);
    hold(state);
    gestures.up(touch(1, 200, 150));
    gestures.up(touch(2, 300, 150));
    // A press that was cancelled, whose count ended with it, and the press
    // after it, lifted in time: the time of the first is not the second's.
    gestures.down(touch(1, 200, 150));
    const first = state.timers.at(-1);
    gestures.cancel({ id: 1 });
    expect(first?.ended).toBe(true);
    gestures.down(touch(1, 200, 150));
    expect(state.timers.at(-1)).not.toBe(first);
    gestures.up(touch(1, 200, 150));
    hold(state);
    // A mouse's press, held, and a press of the resize handle, or of a
    // link handle, count none.
    state.timers = [];
    gestures.down(mouse(200, 150));
    gestures.up(mouse(200, 150));
    gestures.down(touch(1, 340, 220), "nd_a");
    gestures.up(touch(1, 340, 220));
    gestures.down(touch(1, 340, 160), {
      kind: "new",
      node: "nd_a",
      port: "out",
    });
    gestures.up(touch(1, 340, 160));
    expect(state.timers).toEqual([]);
    expect(state.menus).toEqual([]);
  });

  // Verifies: NFR-TOUCH-02
  it("opens the same menu as the page asks for it at a point, as for a mouse's right click, found as a click finds what is there", () => {
    const { state, gestures } = host("pan", true);
    state.connection = true;
    gestures.menu({ x: 200, y: 150, kind: "mouse" });
    gestures.menu({ x: 200, y: 404, kind: "mouse" });
    gestures.menu({ x: 200, y: 420, kind: "mouse" });
    expect(state.menus).toEqual([
      {
        target: { kind: "node", node: "nd_a", at: { x: 200, y: 150 } },
        held: false,
      },
      {
        target: {
          kind: "connection",
          connection: "cn_a",
          at: { x: 200, y: 404 },
        },
        held: false,
      },
      { target: { kind: "board", at: { x: 200, y: 420 } }, held: false },
    ]);
    // The right button's press is not followed, so that the page asks.
    expect(gestures.down(mouse(200, 150, { button: 2 }))).toBe(false);
    expect(gestures.following()).toBe(false);
    gestures.down(mouse(200, 150));
    expect(gestures.following()).toBe(true);
  });
});
