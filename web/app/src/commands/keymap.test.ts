import { describe, expect, it } from "vitest";
import { type CommandId, commandIds, commandOf } from "./catalog";
import {
  bindingOf,
  bindingOfKey,
  defaultKeymap,
  Keymap,
  maxKeys,
  overlaps,
  reservedOf,
  type StoredShortcuts,
  storedOf,
} from "./keymap";
import type { Binding, KeyInput, Platform } from "./keys";
import { combosOf, parseCombo, reservedLists } from "./reserved";

// The keys of an account's commands (PRD FR-EDIT-10, plan note N145): the
// catalog's, but where the account gave a command keys of its own that the
// page takes, which are never a combination that a browser or a system of
// AC2 keeps, nor the key of another command, wherever they come from.

function key(e: Partial<KeyInput> & { key: string }): KeyInput {
  return {
    code: "",
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...e,
  };
}

const platforms: readonly Platform[] = ["mac", "windows", "chromeos", "linux"];

describe("the catalog's keys", () => {
  it("are what a keymap of no account has, and no two commands share one, wherever either acts", () => {
    for (const id of commandIds) {
      expect(defaultKeymap.keysOf(id)).toBe(commandOf(id).keys);
    }
    expect(defaultKeymap.changed).toBe(false);
    for (const [i, a] of commandIds.entries()) {
      for (const b of commandIds.slice(i + 1)) {
        for (const x of commandOf(a).keys) {
          for (const y of commandOf(b).keys) {
            expect(overlaps(x, y), `${a} and ${b}`).toBe(false);
          }
        }
      }
    }
  });

  it("are written and read back as the account's settings keep them", () => {
    for (const id of commandIds) {
      for (const binding of commandOf(id).keys) {
        expect(bindingOf(storedOf(binding))).toEqual(binding);
      }
    }
  });
});

describe("a key that the user adds", () => {
  it("is refused as the key of another command, naming it, and taken once it is free", () => {
    expect(defaultKeymap.refusalOf("canvas.add_note", { key: "t" })).toEqual({
      kind: "taken",
      by: "canvas.tidy_selection",
    });
    const freed = new Keymap({ "canvas.tidy_selection": [] });
    expect(freed.refusalOf("canvas.add_note", { key: "t" })).toBeUndefined();
    // A key of the page's acts on the canvas too.
    expect(
      defaultKeymap.refusalOf("canvas.add_note", { key: "y", ctrl: true }),
    ).toEqual({ kind: "taken", by: "history.redo" });
  });

  it("of the page needs Ctrl or Cmd, as it acts as the user types too", () => {
    expect(defaultKeymap.refusalOf("go.variables", { key: "q" })).toEqual({
      kind: "modifier",
    });
    expect(
      defaultKeymap.refusalOf("go.variables", { key: "F2" }),
    ).toMatchObject({ kind: "modifier" });
    expect(defaultKeymap.refusalOf("canvas.settings", { key: "q" })).toBe(
      undefined,
    );
  });

  it("is refused where a browser or a system keeps it, naming whose list, but the command's own of the catalog", () => {
    expect(
      defaultKeymap.refusalOf("go.variables", { key: "t", mod: true }),
    ).toMatchObject({ kind: "reserved", combo: "Ctrl+T" });
    expect(
      defaultKeymap.refusalOf("canvas.settings", { key: "F5" }),
    ).toMatchObject({ kind: "reserved", combo: "F5" });
    // Of a text field too, for a key of the page's that acts in one.
    expect(reservedOf({ key: "z", mod: true }, { on: "page" })).toMatchObject({
      combo: expect.stringMatching(/Z$/),
    });
    expect(
      reservedOf({ key: "z", mod: true }, { on: "page", outsideText: true }),
    ).toBeUndefined();
    // The palette's own Ctrl+K, which the catalog has for its reasons, back
    // once the account took it away.
    const without = new Keymap({ "palette.open": [] });
    expect(
      without.refusalOf("palette.open", { key: "k", mod: true }),
    ).toBeUndefined();
    expect(
      without.refusalOf("go.variables", { key: "k", mod: true }),
    ).toMatchObject({ kind: "reserved" });
  });

  it("is refused once it is a key of the command already, or the command has as many as it may", () => {
    expect(defaultKeymap.refusalOf("canvas.zoom_in", { key: "=" })).toEqual({
      kind: "duplicate",
    });
    const full = new Keymap({
      "canvas.settings": ["q", "w", "r", "y"].map((k) => ({ key: k })),
    });
    expect(full.keysOf("canvas.settings")).toHaveLength(maxKeys);
    expect(full.refusalOf("canvas.settings", { key: "u" })).toEqual({
      kind: "many",
    });
  });

  // Verifies: FR-EDIT-10/AC2
  it("is refused for every combination of every list that a key of the app's can be, for a command of the page and of the canvas", () => {
    // A combination of a list of macOS's has Cmd as Mod and Ctrl as Ctrl,
    // and of the others Ctrl as Mod, and Windows' key, or Search, as none
    // that a key of the app's is held with.
    const expressible = (text: string, mac: boolean): Binding | undefined => {
      const combo = parseCombo(text);
      if (combo.alt || (!mac && combo.meta)) {
        return undefined;
      }
      const name =
        combo.key.length === 1
          ? combo.key
          : ((
              {
                arrowleft: "ArrowLeft",
                arrowright: "ArrowRight",
                arrowup: "ArrowUp",
                arrowdown: "ArrowDown",
                escape: "Escape",
                enter: "Enter",
                delete: "Delete",
                backspace: "Backspace",
              } as Record<string, string>
            )[combo.key] ??
            (/^f\d+$/.test(combo.key) ? combo.key.toUpperCase() : undefined));
      if (name === undefined || name === " ") {
        return undefined;
      }
      return {
        key: name,
        ...((mac ? combo.meta : combo.ctrl) ? { mod: true } : {}),
        ...(mac && combo.ctrl ? { ctrl: true } : {}),
        ...(combo.shift ? { shift: true } : {}),
      };
    };
    let checked = 0;
    for (const list of reservedLists) {
      for (const text of combosOf(list.anywhere)) {
        const binding = expressible(text, list.platforms.includes("macos"));
        if (binding === undefined) {
          continue;
        }
        for (const id of ["go.variables", "canvas.settings"] as const) {
          const refusal = defaultKeymap.refusalOf(id, binding);
          expect(refusal, `${text} of ${list.of} for ${id}`).toBeDefined();
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(400);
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

describe("the keys of an account", () => {
  it("replace the catalog's of the commands that it gave keys, which the page acts on", () => {
    const keymap = new Keymap({
      "go.variables": [{ key: "8", code: "Digit8", mod: true, shift: "held" }],
      "canvas.add_element": [{ key: "q" }],
      "no.such_command": [{ key: "w" }],
    });
    expect(keymap.changed).toBe(true);
    expect(keymap.notApplied.size).toBe(0);
    expect(
      keymap.commandOfKey(
        key({ key: "*", code: "Digit8", ctrlKey: true, shiftKey: true }),
        "page",
        "windows",
      ),
    ).toBe("go.variables");
    expect(
      keymap.commandOfKey(key({ key: "q", code: "KeyQ" }), "canvas", "mac"),
    ).toBe("canvas.add_element");
    expect(
      keymap.commandOfKey(key({ key: "e", code: "KeyE" }), "canvas", "mac"),
    ).toBeUndefined();
    expect(keymap.stored.has("no.such_command" as CommandId)).toBe(false);
  });

  it("are not taken where the page would refuse one of them, and the command has the catalog's, saying why", () => {
    const keymap = new Keymap({
      // A combination of Chrome's.
      "go.variables": [
        { key: "8", code: "Digit8", mod: true, shift: "held" },
        { key: "t", mod: true },
      ],
      // The key of another command, whose own the catalog's are.
      "canvas.add_note": [{ key: "e" }],
      // Without Ctrl or Cmd, of the page's.
      "go.boards": [{ key: "q" }],
      // Of a later version's.
      "go.trash": [{ key: "Hyper" }],
      // Two of the account's, which take each other's key.
      "canvas.add_branch": [{ key: "q" }],
      "canvas.add_jumper": [{ key: "q" }],
      // More than a command may have.
      "canvas.settings": ["1", "2", "3", "4", "5"].map((k) => ({ key: k })),
    });
    expect(Object.fromEntries(keymap.notApplied)).toEqual({
      "go.variables": {
        kind: "reserved",
        combo: "Ctrl+T",
        of: expect.any(String),
      },
      "canvas.add_note": { kind: "taken", by: "canvas.add_element" },
      "go.boards": { kind: "modifier" },
      "go.trash": { kind: "key" },
      "canvas.add_branch": { kind: "taken", by: "canvas.add_jumper" },
      "canvas.add_jumper": { kind: "taken", by: "canvas.add_branch" },
      "canvas.settings": { kind: "many" },
    });
    for (const id of keymap.notApplied.keys()) {
      expect(keymap.keysOf(id)).toBe(commandOf(id).keys);
    }
    expect(keymap.changed).toBe(false);
  });

  // Verifies: FR-EDIT-10/AC2
  it("never give the page a key that a list keeps, but the catalog's own, nor one key to two commands, whatever the account holds", () => {
    const letters = "abcdefghijklmnopqrstuvwxyz0123456789+-=/[];,.?!".split("");
    const named = ["F1", "F5", "F12", "Enter", "Delete", "ArrowLeft", "Escape"];
    for (let seed = 0; seed < 400; seed++) {
      const next = random(seed);
      const pick = <T>(items: readonly T[]) =>
        items[Math.floor(next() * items.length)];
      const shortcuts: Record<string, Binding[]> = {};
      for (let n = Math.floor(next() * 12); n > 0; n--) {
        shortcuts[pick(commandIds)] = Array.from(
          { length: Math.floor(next() * 3) },
          (): Binding => ({
            key: next() < 0.8 ? pick(letters) : pick(named),
            ...(next() < 0.5 ? { mod: true } : {}),
            ...(next() < 0.1 ? { ctrl: true } : {}),
            ...(next() < 0.3 ? { shift: true } : {}),
            ...(next() < 0.1 ? { platforms: [pick(platforms)] } : {}),
          }),
        );
      }
      const stored: StoredShortcuts = Object.fromEntries(
        Object.entries(shortcuts).map(([id, list]) => [id, list.map(storedOf)]),
      );
      const keymap = new Keymap(stored);
      for (const [i, a] of commandIds.entries()) {
        for (const x of keymap.keysOf(a)) {
          if (keymap.isOwn(a)) {
            const own = commandOf(a).keys.some(
              (b) =>
                JSON.stringify(storedOf(b)) === JSON.stringify(storedOf(x)),
            );
            expect(
              own || reservedOf(x, commandOf(a)) === undefined,
              `seed ${seed}: ${a}`,
            ).toBe(true);
          }
          for (const b of commandIds.slice(i + 1)) {
            for (const y of keymap.keysOf(b)) {
              expect(overlaps(x, y), `seed ${seed}: ${a} and ${b}`).toBe(false);
            }
          }
        }
      }
    }
  });
});

describe("the key that the recorder reads", () => {
  it("is the letter that it types, or of its place, with Cmd on macOS and Ctrl elsewhere as Mod", () => {
    expect(
      bindingOfKey(
        key({ key: "Y", code: "KeyY", shiftKey: true, ctrlKey: true }),
        "windows",
      ),
    ).toEqual({ binding: { key: "y", mod: true, shift: true } });
    expect(
      bindingOfKey(key({ key: "y", code: "KeyY", metaKey: true }), "mac"),
    ).toEqual({ binding: { key: "y", mod: true } });
    expect(
      bindingOfKey(key({ key: "y", code: "KeyY", ctrlKey: true }), "mac"),
    ).toEqual({ binding: { key: "y", ctrl: true } });
    expect(bindingOfKey(key({ key: "я", code: "KeyZ" }), "linux")).toEqual({
      binding: { key: "z" },
    });
  });

  it("is a digit by its place, with Shift, and another character alone, whichever Shift the layout types it with", () => {
    expect(bindingOfKey(key({ key: "é", code: "Digit0" }), "windows")).toEqual({
      binding: { key: "0" },
    });
    expect(
      bindingOfKey(key({ key: "!", code: "Digit1", shiftKey: true }), "linux"),
    ).toEqual({ binding: { key: "1", code: "Digit1", shift: true } });
    expect(
      bindingOfKey(key({ key: "?", code: "Slash", shiftKey: true }), "linux"),
    ).toEqual({ binding: { key: "?" } });
    expect(
      bindingOfKey(key({ key: "/", code: "Slash", ctrlKey: true }), "linux"),
    ).toEqual({ binding: { key: "/", mod: true } });
    expect(bindingOfKey(key({ key: "F2", code: "F2" }), "linux")).toEqual({
      binding: { key: "F2" },
    });
    // What AltGr types on Windows, which says it as Ctrl and Alt.
    expect(
      bindingOfKey(
        key({ key: "?", code: "KeyW", ctrlKey: true, altKey: true }),
        "windows",
      ),
    ).toEqual({ binding: { key: "?" } });
  });

  it("waits past a modifier alone, and refuses Alt, Windows' key, and a key that no binding is of", () => {
    expect(bindingOfKey(key({ key: "Shift", shiftKey: true }), "linux")).toBe(
      undefined,
    );
    expect(
      bindingOfKey(key({ key: "å", code: "KeyA", altKey: true }), "mac"),
    ).toEqual({ problem: "alt" });
    expect(
      bindingOfKey(key({ key: "e", code: "KeyE", metaKey: true }), "windows"),
    ).toEqual({ problem: "meta" });
    for (const k of [" ", "Tab", "PageDown", "ü", "Dead"]) {
      expect(bindingOfKey(key({ key: k }), "linux"), k).toEqual({
        problem: "key",
      });
    }
  });
});
