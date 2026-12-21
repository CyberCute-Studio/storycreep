import { describe, expect, it } from "vitest";
import { type CommandId, commandIds, commandOf } from "./catalog";
import {
  asDefault,
  bindingOf,
  bindingOfKey,
  defaultKeymap,
  editorListName,
  Keymap,
  maxKeys,
  overlaps,
  reservedOf,
  type StoredBinding,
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

  it("are read where the page knows what each part of a binding says, and else as of a later version's", () => {
    for (const stored of [
      // A number that is no digit of 0 to 9, as AZERTY's ² is.
      { key: "²" },
      // A place that is not of the binding's digit.
      { key: "2", code: "Digit1" as const },
      // No platform, or one that the page does not know.
      { key: "a", platforms: [] },
      { key: "a", platforms: ["amiga" as Platform] },
      // A Shift that the page does not know.
      { key: "a", shift: "always" as StoredBinding["shift"] },
      // A character with Shift, which is the character whichever a layout
      // types it with, and any of a letter, a digit, or a place, which the
      // page matches only without Shift.
      { key: "+", shift: "held" as const },
      { key: "?", shift: "any" as const },
      { key: "q", shift: "any" as const },
      { key: "1", shift: "any" as const },
      { key: "1", code: "Digit1" as const, shift: "any" as const },
    ]) {
      expect(bindingOf(stored), JSON.stringify(stored)).toBeUndefined();
    }
    // Any of a key of a name, as Enter of the canvas's open.
    expect(bindingOf({ key: "F2", shift: "any" })).toEqual({
      key: "F2",
      shift: "any",
    });
    expect(
      Object.fromEntries(
        new Keymap({ "canvas.minimap": [{ key: "q", shift: "any" }] })
          .notApplied,
      ),
    ).toEqual({ "canvas.minimap": { kind: "key" } });
  });

  it("are the same keys where a character is, with Shift or without, and a combination of a list's, whatever Shift, where a binding says either", () => {
    expect(overlaps({ key: "?" }, { key: "?", shift: true })).toBe(true);
    // On a platform that both apply on alone, as Cmd and K of macOS's.
    expect(
      overlaps(
        { key: "k", mod: true, platforms: ["mac"] },
        { key: "k", mod: true },
      ),
    ).toBe(true);
    expect(
      overlaps(
        { key: "y", ctrl: true, platforms: ["windows"] },
        { key: "y", ctrl: true, platforms: ["mac"] },
      ),
    ).toBe(false);
    expect(
      reservedOf({ key: "F5", shift: "any" }, { on: "canvas" }),
    ).toMatchObject({ combo: "F5" });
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
    // Ctrl on macOS is Ctrl or Cmd enough.
    expect(
      defaultKeymap.refusalOf("go.variables", {
        key: "9",
        code: "Digit9",
        ctrl: true,
        shift: true,
      }),
    ).toBeUndefined();
  });

  it("of the page that acts in a text field too is refused where the editor of a text takes it, naming the editor", () => {
    // The bulleted list's Ctrl+Shift+8, the numbered list's Ctrl+Shift+7,
    // and a line break's Ctrl+Enter, which no browser's list keeps.
    for (const binding of [
      { key: "8", code: "Digit8", mod: true, shift: true },
      { key: "7", code: "Digit7", mod: true, shift: true },
      { key: "Enter", mod: true },
    ]) {
      expect(defaultKeymap.refusalOf("go.variables", binding)).toMatchObject({
        kind: "reserved",
        of: editorListName,
      });
      // Not of undo's, which acts outside a text field alone, nor the
      // canvas's.
      expect(reservedOf(binding, { on: "page", outsideText: true })).toBe(
        undefined,
      );
      expect(reservedOf(binding, { on: "canvas" })).toBeUndefined();
    }
    // Each platform's, as Ctrl+Shift+8 on Windows and Cmd+Shift+8 on macOS.
    for (const [platforms, mod] of [
      [["windows"], "Ctrl"],
      [["mac"], "Cmd"],
    ] as const) {
      for (const [binding, combo] of [
        [{ key: "8", code: "Digit8", mod: true, shift: true }, "+Shift+8"],
        [{ key: "7", code: "Digit7", mod: true, shift: true }, "+Shift+7"],
        [{ key: "Enter", mod: true }, "+Enter"],
      ] as const) {
        expect(
          reservedOf({ ...binding, platforms: [...platforms] }, { on: "page" }),
        ).toEqual({ combo: `${mod}${combo}`, of: editorListName });
      }
    }
    // Cmd on macOS, whose Ctrl the editor does not take there, but takes
    // elsewhere.
    expect(
      reservedOf(
        { key: "Enter", ctrl: true, platforms: ["mac"] },
        { on: "page" },
      ),
    ).toBeUndefined();
    expect(
      reservedOf(
        { key: "Enter", mod: true, platforms: ["mac"] },
        { on: "page" },
      ),
    ).toMatchObject({ combo: "Cmd+Enter", of: editorListName });
    expect(
      defaultKeymap.refusalOf("go.variables", {
        key: "9",
        code: "Digit9",
        mod: true,
        shift: true,
      }),
    ).toBeUndefined();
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

  it("of a character other than a letter or a digit is the canvas's alone, without Ctrl or Cmd, as a layout types it with Shift and another without", () => {
    // Ctrl and _, which is Ctrl, Shift, and - on a US layout, as ChromeOS
    // keeps it, and Cmd and {, which is Safari's Cmd, Shift, and [.
    for (const binding of [
      { key: "_", mod: true },
      { key: "{", mod: true },
      { key: "!", ctrl: true },
    ]) {
      for (const id of ["canvas.add_note", "go.variables"] as const) {
        expect(defaultKeymap.refusalOf(id, binding), id).toEqual({
          kind: "character",
        });
      }
    }
    expect(defaultKeymap.refusalOf("go.variables", { key: "~" })).toEqual({
      kind: "character",
    });
    expect(defaultKeymap.refusalOf("canvas.settings", { key: "~" })).toBe(
      undefined,
    );
    // But the catalog's own, as the search's Ctrl and /.
    const without = new Keymap({ "project.search": [] });
    expect(
      without.refusalOf("project.search", { key: "/", ctrl: true }),
    ).toBeUndefined();
    expect(
      new Keymap({
        "canvas.settings": [{ key: "_", mod: true }],
      }).notApplied.get("canvas.settings"),
    ).toEqual({ kind: "character" });
  });

  it("that is one of the command's own of the catalog on the page's platform is that one, which the user gives the command back", () => {
    // Ctrl+Y of redo, of Windows and Linux alone, which is Chrome's Cmd+Y
    // on macOS as a key of every platform.
    const redo = new Keymap({
      "history.redo": [
        { key: "z", mod: true, shift: "held", platforms: ["mac", "chromeos"] },
      ],
    });
    const y = asDefault("history.redo", { key: "y", mod: true }, "windows");
    expect(y).toBe(commandOf("history.redo").keys[1]);
    expect(redo.refusalOf("history.redo", y)).toBeUndefined();
    expect(
      redo.refusalOf("history.redo", { key: "y", mod: true }),
    ).toMatchObject({ kind: "reserved" });
    // Its Cmd+Shift+Z of macOS and ChromeOS, but not of every platform, as
    // Firefox's Ctrl+Shift+Z on Windows.
    const freed = new Keymap({ "history.redo": [] });
    expect(
      freed.refusalOf("history.redo", commandOf("history.redo").keys[0]),
    ).toBeUndefined();
    expect(
      freed.refusalOf("history.redo", { key: "z", mod: true, shift: true }),
    ).toMatchObject({ kind: "reserved", combo: "Ctrl+Shift+Z" });
    // Ctrl and / of the search, on Windows; Cmd and / is not its own.
    expect(
      asDefault("project.search", { key: "/", mod: true }, "windows"),
    ).toBe(commandOf("project.search").keys[0]);
    expect(asDefault("project.search", { key: "/", mod: true }, "mac")).toEqual(
      { key: "/", mod: true },
    );
    // Enter of open, with Shift or without.
    expect(asDefault("canvas.open", { key: "Enter" }, "linux")).toBe(
      commandOf("canvas.open").keys[0],
    );
    expect(asDefault("canvas.open", { key: "q" }, "linux")).toEqual({
      key: "q",
    });
    // Ctrl, Shift, and 7, which is Ctrl and / of the search on a German
    // keyboard, as it is pressed there, and a key of the place of 7 as read.
    const german = key({
      key: "/",
      code: "Digit7",
      ctrlKey: true,
      shiftKey: true,
    });
    const pressed = bindingOfKey(german, "windows");
    expect(pressed).toEqual({
      binding: { key: "7", code: "Digit7", mod: true, shift: true },
    });
    const read =
      pressed !== undefined && "binding" in pressed
        ? pressed.binding
        : { key: "" };
    expect(asDefault("project.search", read, "windows", german)).toBe(
      commandOf("project.search").keys[0],
    );
    expect(asDefault("go.projects", read, "windows", german)).toBe(read);
  });

  it("that runs a command as it is pressed, on its keyboard, is refused, naming it, the command's own of the catalog too", () => {
    // Ctrl, Shift, and 7 on a German keyboard, which is the search's Ctrl
    // and / there, for undo, which acts outside a text field alone, and for
    // the canvas; and Shift and 0, which types = of zoom in there.
    const slash = key({
      key: "/",
      code: "Digit7",
      ctrlKey: true,
      shiftKey: true,
    });
    const seven = { key: "7", code: "Digit7", mod: true, shift: true };
    for (const id of ["history.undo", "canvas.add_note"] as const) {
      expect(defaultKeymap.refusalOf(id, seven), id).toBeUndefined();
      expect(defaultKeymap.pressedRefusal(id, slash, "windows"), id).toEqual({
        kind: "taken",
        by: "project.search",
      });
    }
    expect(
      defaultKeymap.pressedRefusal(
        "canvas.add_note",
        key({ key: "=", code: "Digit0", shiftKey: true }),
        "linux",
      ),
    ).toEqual({ kind: "taken", by: "canvas.zoom_in" });
    // The command's own already, as it is pressed.
    expect(
      defaultKeymap.pressedRefusal("project.search", slash, "windows"),
    ).toEqual({ kind: "duplicate" });
    // Of a US keyboard, where it runs none.
    expect(
      defaultKeymap.pressedRefusal(
        "canvas.add_note",
        key({ key: "&", code: "Digit7", ctrlKey: true, shiftKey: true }),
        "windows",
      ),
    ).toBeUndefined();
    // = given back to zoom in by Shift and 0 of a German keyboard, which
    // the minimap has, of the account's, by its place: the recorder reads
    // it as zoom in's own =, which no other command has on any keyboard,
    // but it runs the minimap there.
    const german = key({ key: "=", code: "Digit0", shiftKey: true });
    const placed = new Keymap({
      "canvas.zoom_in": [{ key: "+" }],
      "canvas.minimap": [
        { key: "m" },
        { key: "0", code: "Digit0", shift: "held" },
      ],
    });
    const equals = asDefault(
      "canvas.zoom_in",
      { key: "0", code: "Digit0", shift: true },
      "windows",
      german,
    );
    expect(equals).toBe(commandOf("canvas.zoom_in").keys[1]);
    expect(placed.refusalOf("canvas.zoom_in", equals)).toBeUndefined();
    expect(placed.pressedRefusal("canvas.zoom_in", german, "windows")).toEqual({
      kind: "taken",
      by: "canvas.minimap",
    });
    // Fit's own Shift and 1, which types + of zoom in on a Swiss keyboard,
    // where fit lost it, which Reset gives back.
    expect(
      new Keymap({ "canvas.fit": [] }).pressedRefusal(
        "canvas.fit",
        key({ key: "+", code: "Digit1", shiftKey: true }),
        "linux",
      ),
    ).toEqual({ kind: "taken", by: "canvas.zoom_in" });
    expect(
      new Keymap({ "canvas.fit": [] }).resetRefusal("canvas.fit"),
    ).toBeUndefined();
  });

  it("of the catalog's, given back by Reset, is refused where another command has it now, naming it", () => {
    // E moved from Add an element to Add a note.
    const moved = new Keymap({
      "canvas.add_element": [],
      "canvas.add_note": [{ key: "n" }, { key: "e" }, { key: "q" }],
    });
    expect(moved.resetRefusal("canvas.add_element")).toEqual({
      binding: { key: "e" },
      refusal: { kind: "taken", by: "canvas.add_note" },
    });
    expect(moved.resetRefusal("canvas.add_note")).toBeUndefined();
    expect(
      new Keymap({ "canvas.add_element": [{ key: "q" }] }).resetRefusal(
        "canvas.add_element",
      ),
    ).toBeUndefined();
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
      const lists = [
        { part: list.anywhere, ids: ["go.variables", "canvas.settings"] },
        // What acts in a field that the user types in, for a key of the
        // page's that acts there too.
        { part: list.text, ids: ["go.variables"] },
      ] as const;
      for (const { part, ids } of lists) {
        for (const text of combosOf(part)) {
          const binding = expressible(text, list.platforms.includes("macos"));
          if (binding === undefined) {
            continue;
          }
          for (const id of ids) {
            const refusal = defaultKeymap.refusalOf(id, binding);
            expect(refusal, `${text} of ${list.of} for ${id}`).toBeDefined();
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  // Verifies: FR-EDIT-10/AC2
  it("is refused where the keys that the user pressed, on a US layout, are a combination of the lists of the page's platform", () => {
    // Each key of a US layout, by its place, and what it types without
    // Shift and with it.
    const keys: [string, string, string][] = [
      ...[..."abcdefghijklmnopqrstuvwxyz"].map(
        (c): [string, string, string] => [
          `Key${c.toUpperCase()}`,
          c,
          c.toUpperCase(),
        ],
      ),
      ...[..."1234567890"].map((d, i): [string, string, string] => [
        `Digit${d}`,
        d,
        "!@#$%^&*()"[i],
      ]),
      ["Minus", "-", "_"],
      ["Equal", "=", "+"],
      ["BracketLeft", "[", "{"],
      ["BracketRight", "]", "}"],
      ["Backslash", "\\", "|"],
      ["Semicolon", ";", ":"],
      ["Quote", "'", '"'],
      ["Comma", ",", "<"],
      ["Period", ".", ">"],
      ["Slash", "/", "?"],
      ["Backquote", "`", "~"],
    ];
    const listed: Record<string, Platform> = {
      windows: "windows",
      macos: "mac",
      chromeos: "chromeos",
    };
    let checked = 0;
    for (const p of platforms) {
      const combos = reservedLists
        .filter((list) => list.platforms.some((of) => listed[of] === p))
        .flatMap((list) => combosOf(list.anywhere).map(parseCombo));
      for (const [code, plain, shifted] of keys) {
        for (const ctrl of [false, true]) {
          for (const meta of [false, true]) {
            for (const shift of [false, true]) {
              const e = key({
                key: shift ? shifted : plain,
                code,
                ctrlKey: ctrl,
                metaKey: meta,
                shiftKey: shift,
              });
              const kept = combos.some(
                (c) =>
                  !c.alt &&
                  c.ctrl === ctrl &&
                  c.meta === meta &&
                  c.shift === shift &&
                  c.key === plain,
              );
              const pressed = bindingOfKey(e, p);
              if (!kept || pressed === undefined || !("binding" in pressed)) {
                continue;
              }
              for (const id of ["go.variables", "canvas.settings"] as const) {
                expect(
                  defaultKeymap.refusalOf(id, pressed.binding),
                  `${JSON.stringify(e)} on ${p} for ${id}`,
                ).toBeDefined();
                checked++;
              }
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(300);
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
      "go.variables": [{ key: "9", code: "Digit9", mod: true, shift: "held" }],
      "canvas.add_element": [{ key: "q" }],
      "no.such_command": [{ key: "w" }],
    });
    expect(keymap.changed).toBe(true);
    expect(keymap.notApplied.size).toBe(0);
    expect(
      keymap.commandOfKey(
        key({ key: "(", code: "Digit9", ctrlKey: true, shiftKey: true }),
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
      // A combination of Chrome's, before a key that the page would take,
      // which is left out with it.
      "go.variables": [
        { key: "t", mod: true },
        { key: "9", code: "Digit9", mod: true, shift: "held" },
      ],
      // Without Ctrl or Cmd, of the page's.
      "go.boards": [{ key: "q" }],
      // Of a later version's.
      "go.trash": [{ key: "Hyper" }],
      // More than a command may have.
      "canvas.settings": ["1", "2", "3", "4", "5"].map((k) => ({ key: k })),
      // Keys that keep the rules, which the page takes, though they are
      // those that the others above have.
      "canvas.add_note": [{ key: "q" }, { key: "1" }],
    });
    expect(Object.fromEntries(keymap.notApplied)).toEqual({
      "go.variables": {
        kind: "reserved",
        combo: "Ctrl+T",
        of: expect.any(String),
      },
      "go.boards": { kind: "modifier" },
      "go.trash": { kind: "key" },
      "canvas.settings": { kind: "many" },
    });
    for (const id of keymap.notApplied.keys()) {
      expect(keymap.keysOf(id)).toBe(commandOf(id).keys);
    }
    expect(keymap.shared).toEqual([]);
    expect(keymap.account).toBe(keymap);
    expect(keymap.keysOf("canvas.add_note")).toEqual([
      { key: "q" },
      { key: "1" },
    ]);
    expect(keymap.changed).toBe(true);
  });

  it("are none of them taken where two commands share a key, of the account's or a command's catalog's, in any order, and the settings have them as the account does", () => {
    // Add a frame shares Q with Add a note and W with Add a jumper, and Add
    // a branch shares nothing: the page takes none of them, in either order.
    const four: [string, StoredBinding[]][] = [
      ["canvas.add_note", [{ key: "q" }]],
      ["canvas.add_frame", [{ key: "q" }, { key: "w" }]],
      ["canvas.add_jumper", [{ key: "w" }]],
      ["canvas.add_branch", [{ key: "z" }]],
    ];
    for (const order of [four, [...four].reverse()]) {
      const keymap = new Keymap(Object.fromEntries(order));
      expect(keymap.shared).toEqual([
        "canvas.add_jumper",
        "canvas.add_note",
        "canvas.add_frame",
      ]);
      expect(keymap.changed).toBe(false);
      expect(keymap.notApplied.size).toBe(0);
      for (const id of commandIds) {
        expect(keymap.keysOf(id)).toBe(commandOf(id).keys);
      }
      // The settings show the account's keys, shared or not, and refuse a
      // key of theirs, naming the first command that has it.
      expect(keymap.account.shared).toEqual(keymap.shared);
      expect(keymap.account.keysOf("canvas.add_frame")).toEqual([
        { key: "q" },
        { key: "w" },
      ]);
      expect(keymap.account.keysOf("canvas.add_branch")).toEqual([
        { key: "z" },
      ]);
      expect(
        keymap.account.refusalOf("canvas.add_element", { key: "q" }),
      ).toEqual({ kind: "taken", by: "canvas.add_note" });
    }
    // A key of the account's that is the catalog's of a command that has
    // the catalog's, as E of Add an element: none is taken, Ctrl, Shift, and
    // 9 of Go to the projects neither, until Add a note has another.
    const nine: StoredBinding = {
      key: "9",
      code: "Digit9",
      mod: true,
      shift: "held",
    };
    const held = new Keymap({
      "canvas.add_note": [{ key: "e" }],
      "go.projects": [nine],
    });
    expect(held.shared).toEqual(["canvas.add_element", "canvas.add_note"]);
    expect(held.keysOf("go.projects")).toBe(commandOf("go.projects").keys);
    const fixed = new Keymap({
      "canvas.add_note": [{ key: "x" }],
      "go.projects": [nine],
    });
    expect(fixed.shared).toEqual([]);
    expect(fixed.keysOf("go.projects")).toEqual([bindingOf(nine)]);
    // Two commands that two tabs left sharing K: a key added to a third is
    // refused by the account's keys, naming the first that has it, rather
    // than leave the page none of them while N goes back to Add a note.
    const tabs = new Keymap({
      "canvas.add_note": [{ key: "q" }],
      "canvas.add_frame": [{ key: "n" }],
      "canvas.add_jumper": [{ key: "k" }],
      "canvas.add_branch": [{ key: "k" }],
    });
    expect(tabs.keysOf("canvas.add_frame")).toBe(
      commandOf("canvas.add_frame").keys,
    );
    expect(tabs.account.refusalOf("canvas.add_note", { key: "k" })).toEqual({
      kind: "taken",
      by: "canvas.add_branch",
    });
    // Enter without Shift, of a command before open, whose Enter is with
    // Shift or without.
    const enter = new Keymap({
      "canvas.add_note": [{ key: "n" }, { key: "Enter" }],
    });
    expect(enter.shared).toEqual(["canvas.add_note", "canvas.open"]);
    expect(enter.stored.get("canvas.add_note")).toEqual([
      { key: "n" },
      { key: "Enter" },
    ]);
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
    expect(
      bindingOfKey(key({ key: "F2", code: "F2", shiftKey: true }), "linux"),
    ).toEqual({ binding: { key: "F2", shift: true } });
    // What the key of a digit's place types without Shift, where it is
    // another character, as _ of the key of 8 on a French layout, which the
    // canvas's zoom out has.
    expect(bindingOfKey(key({ key: "_", code: "Digit8" }), "windows")).toEqual({
      binding: { key: "_" },
    });
    expect(defaultKeymap.refusalOf("canvas.add_note", { key: "_" })).toEqual({
      kind: "taken",
      by: "canvas.zoom_out",
    });
    expect(
      bindingOfKey(key({ key: "8", code: "Digit8", shiftKey: true }), "linux"),
    ).toEqual({ binding: { key: "8", code: "Digit8", shift: true } });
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
