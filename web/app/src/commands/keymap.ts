// The keys that the app's commands have for the account that the page is
// signed in to (PRD FR-EDIT-10, plan note N145): the catalog's, but for the
// commands that the account gave keys of its own, which its settings keep on
// the server, so that they follow the user to every device. The server keeps
// what a client sends of their shape alone (GET /api/v1/auth/account): the
// page takes a command's keys of the account only where each of them keeps
// the rules of a key (ownRefusal), by which the settings refuse one too
// (refusalOf), and else gives the command its catalog's keys, and says why in
// the account's settings, and takes none of the account's keys where two
// commands would share one, which the settings say too, so that no key that
// the page acts on is a combination that a browser or a system of FR-EDIT-10
// AC2 keeps (reserved.ts), nor, in a field that the user types in, one that
// the editor of a text takes first (editorLists), nor the key of two commands.

import type { ShortcutBinding } from "@storycreep/shared/api";
import {
  type CommandId,
  type CommandSpec,
  commandIds,
  commandOf,
} from "./catalog";
import {
  type Binding,
  bindingOn,
  type KeyInput,
  letterOf,
  matches,
  type Platform,
} from "./keys";
import {
  type Combo,
  combosOf,
  keyOf,
  parseCombo,
  type ReservedList,
  type ReservedPlatform,
  reservedLists,
} from "./reserved";

/** A binding as the account's settings keep it. */
export type StoredBinding = ShortcutBinding;

/** The keys that an account gave commands, by their IDs, each in place of the catalog's. */
export type StoredShortcuts = Readonly<
  Record<string, readonly StoredBinding[]>
>;

/** The most keys that a command has of an account (the server's limit). */
export const maxKeys = 4;

/** The keys, by their names, that a binding may be of, besides a letter, a digit, and another character. */
const namedKeys: ReadonlySet<string> = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Escape",
  "Enter",
  "Delete",
  "Backspace",
  "ContextMenu",
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
]);

const platforms: readonly Platform[] = ["mac", "windows", "chromeos", "linux"];

/** Reports whether key is one character that no keyboard's letter or digit is, nor a space or a control, as + or ?. */
function isCharacter(key: string): boolean {
  return (
    [...key].length === 1 && !/[\p{L}\p{N}\p{White_Space}\p{C}]/u.test(key)
  );
}

/** Reports whether key is what a binding may be of (namedKeys, isCharacter). */
function isBindable(key: string): boolean {
  return /^[a-z0-9]$/.test(key) || namedKeys.has(key) || isCharacter(key);
}

/**
 * Returns the binding of stored, as the account's settings keep it, or
 * undefined for one that the page does not read, as of a key that it does
 * not know, which a later version's may be, or one whose Shift the page
 * would not match as it says (matches): of a character other than a letter
 * or a digit, which is the character whichever a layout types it with, with
 * Shift or without, and says nothing of Shift, and any, for held or not, of
 * a key other than one of a name, as Enter.
 */
export function bindingOf(stored: StoredBinding): Binding | undefined {
  if (
    typeof stored.key !== "string" ||
    !isBindable(stored.key) ||
    (stored.code !== undefined && stored.code !== `Digit${stored.key}`) ||
    (stored.shift !== undefined &&
      stored.shift !== "held" &&
      stored.shift !== "any") ||
    (stored.shift !== undefined && isCharacter(stored.key)) ||
    (stored.shift === "any" && !namedKeys.has(stored.key)) ||
    (stored.platforms !== undefined &&
      (stored.platforms.length === 0 ||
        stored.platforms.some((p) => !platforms.includes(p))))
  ) {
    return undefined;
  }
  return {
    key: stored.key,
    ...(stored.code === undefined ? {} : { code: stored.code }),
    ...(stored.mod === true ? { mod: true } : {}),
    ...(stored.ctrl === true ? { ctrl: true } : {}),
    ...(stored.shift === "held"
      ? { shift: true }
      : stored.shift === "any"
        ? { shift: "any" as const }
        : {}),
    ...(stored.platforms === undefined
      ? {}
      : { platforms: [...stored.platforms] }),
  };
}

/** Returns binding as the account's settings keep it. */
export function storedOf(binding: Binding): StoredBinding {
  return {
    key: binding.key,
    ...(binding.code === undefined
      ? {}
      : { code: binding.code as StoredBinding["code"] }),
    ...(binding.mod === true ? { mod: true } : {}),
    ...(binding.ctrl === true ? { ctrl: true } : {}),
    ...(binding.shift === true
      ? { shift: "held" as const }
      : binding.shift === "any"
        ? { shift: "any" as const }
        : {}),
    ...(binding.platforms === undefined
      ? {}
      : { platforms: [...binding.platforms] }),
  };
}

/** A binding as the keys that it is on a platform, of which Shift is either for a character that a layout types with Shift or without. */
interface Held {
  ctrl: boolean;
  meta: boolean;
  shift: boolean | "any";
  key: string;
}

/** Returns the keys that binding is on platform. */
function heldOf(binding: Binding, platform: Platform): Held {
  const mac = platform === "mac";
  return {
    ctrl: binding.ctrl === true || (binding.mod === true && !mac),
    meta: binding.mod === true && mac,
    shift:
      (binding.code === undefined && isCharacter(binding.key)) ||
      binding.shift === "any"
        ? "any"
        : binding.shift === true,
    key:
      binding.code?.startsWith("Digit") === true
        ? binding.code.slice(5)
        : keyOf(binding.key),
  };
}

/** Reports whether a and b are the same keys, Shift either matching either. */
function sameHeld(a: Held, b: Held): boolean {
  return (
    a.ctrl === b.ctrl &&
    a.meta === b.meta &&
    a.key === b.key &&
    (a.shift === "any" || b.shift === "any" || a.shift === b.shift)
  );
}

/** Reports whether a and b are the same keys on platform, where both apply. */
export function overlapsOn(
  a: Binding,
  b: Binding,
  platform: Platform,
): boolean {
  return (
    bindingOn(a, platform) &&
    bindingOn(b, platform) &&
    sameHeld(heldOf(a, platform), heldOf(b, platform))
  );
}

/** Reports whether a and b are the same keys on a platform that they both apply on. */
export function overlaps(a: Binding, b: Binding): boolean {
  return platforms.some((p) => overlapsOn(a, b, p));
}

/** Reports whether a and b are the same binding, as the catalog or the settings write it. */
function sameBinding(a: Binding, b: Binding): boolean {
  const flags = (x: Binding) =>
    [
      x.key,
      x.code ?? "",
      x.mod === true,
      x.ctrl === true,
      x.shift === true ? "held" : x.shift === "any" ? "any" : "",
      x.platforms === undefined ? "" : [...x.platforms].sort().join(" "),
    ].join("\u0000");
  return flags(a) === flags(b);
}

/** Returns whether combo, of a list's, is the keys of held. */
function isCombo(held: Held, combo: Combo): boolean {
  return (
    !combo.alt &&
    combo.ctrl === held.ctrl &&
    combo.meta === held.meta &&
    (held.shift === "any" || combo.shift === held.shift) &&
    combo.key === held.key
  );
}

/** The platforms that the lists are of, as the keys' platforms name them. */
const listedPlatforms: Readonly<Record<ReservedPlatform, Platform>> = {
  windows: "windows",
  macos: "mac",
  chromeos: "chromeos",
};

/** The name of the lists of the keys of the editor of a text (editorLists), as a Reserved's of. */
export const editorListName = "The editor of a text";

/**
 * The keys that the editor of a text takes before the page, in the field
 * that the user types in, as a list's that act there alone: TipTap's of
 * the editor's extensions (richtext/extensions.ts), as Ctrl+Shift+8 of its
 * bulleted list, which its toolbar tells assistive technology of too
 * (RichTextEditor.tsx), and Ctrl+Enter of a line break. A key of the page's
 * that acts in such a field is refused by them as by a browser's (reservedOf),
 * as the editor would else take it there; the catalog's own, as Ctrl+K of
 * the palette, which the editor's link takes first, are its defaults.
 */
const editorLists: readonly ReservedList[] = [
  {
    of: editorListName,
    source: "web/app/src/richtext/extensions.ts",
    platforms: ["windows", "chromeos"],
    anywhere: "",
    text: `Ctrl+B Ctrl+I Ctrl+Shift+S Ctrl+E Ctrl+K Ctrl+Shift+7 Ctrl+Shift+8
      Ctrl+Enter Shift+Enter Ctrl+A Ctrl+Z Ctrl+Shift+Z Ctrl+Y Ctrl+Backspace
      Shift+Backspace Ctrl+Delete`,
  },
  {
    of: editorListName,
    source: "web/app/src/richtext/extensions.ts",
    platforms: ["macos"],
    anywhere: "",
    text: `Cmd+B Cmd+I Cmd+Shift+S Cmd+E Cmd+K Cmd+Shift+7 Cmd+Shift+8 Cmd+Enter
      Shift+Enter Cmd+A Cmd+Z Cmd+Shift+Z Cmd+Y Cmd+Backspace Shift+Backspace
      Cmd+Delete Ctrl+H Ctrl+D`,
  },
];

/** The combinations of each list, the editor's of a text after the browsers' and the systems', read once. */
const reservedCombos = [...reservedLists, ...editorLists].map((list) => ({
  list,
  anywhere: combosOf(list.anywhere).map((text) => ({
    text,
    combo: parseCombo(text),
  })),
  text: combosOf(list.text).map((text) => ({ text, combo: parseCombo(text) })),
}));

/** A combination that a list keeps, and whose list it is. */
export interface Reserved {
  /** The combination, as the list writes it. */
  combo: string;
  /** Whose list it is (ReservedList's of). */
  of: string;
}

/**
 * Returns the first combination of the lists (reserved.ts) that binding is,
 * as a key of spec, on a platform that both are of, or undefined for none:
 * of what acts anywhere, and, for a key that acts in a field that the user
 * types in too, as a key of the page that does not say outsideText, of what
 * acts there (FR-EDIT-10 AC2), the editor's of a text among them
 * (editorLists).
 */
export function reservedOf(
  binding: Binding,
  spec: Pick<CommandSpec, "on" | "outsideText">,
): Reserved | undefined {
  const inText = spec.on === "page" && spec.outsideText !== true;
  for (const { list, anywhere, text } of reservedCombos) {
    for (const of of list.platforms) {
      const platform = listedPlatforms[of];
      if (!bindingOn(binding, platform)) {
        continue;
      }
      const held = heldOf(binding, platform);
      const found = [...anywhere, ...(inText ? text : [])].find((c) =>
        isCombo(held, c.combo),
      );
      if (found !== undefined) {
        return { combo: found.text, of: list.of };
      }
    }
  }
  return undefined;
}

/** Why a key cannot be one of a command's. */
export type Refusal =
  /** It is a key of the command already. */
  | { kind: "duplicate" }
  /** The command has as many keys as it may (maxKeys). */
  | { kind: "many" }
  /** It is a key of the page's that is held with neither Ctrl nor Cmd, which would act as the user types. */
  | { kind: "modifier" }
  /**
   * It is a character other than a letter or a digit, of the page's, or held
   * with Ctrl or Cmd, whose keys a layout types it with Shift on and another
   * without, so that the lists, which name keys with Shift, cannot tell what
   * it is.
   */
  | { kind: "character" }
  /** It is a combination that a browser or a system keeps, or, of a key of the page's that acts in a field that the user types in, the editor of a text. */
  | ({ kind: "reserved" } & Reserved)
  /** It is a key of another command. */
  | { kind: "taken"; by: CommandId }
  /** It is no key that a binding may be of (bindingOf), as of a later version's. */
  | { kind: "key" };

/** Why a key cannot be one of a command's whatever the other commands' keys are (ownRefusal). */
export type OwnRefusal = Exclude<Refusal, { kind: "taken" }>;

/**
 * Returns why binding cannot be a key of the command of id, which spec is,
 * beside others, its other keys, or undefined where it can: a key of the
 * page needs Ctrl or Cmd, as it acts wherever the focus is, most also in a
 * field that the user types in; a character other than a letter or a digit
 * is a key of the canvas alone, without Ctrl or Cmd, as a layout types it
 * with Shift and another without, as _, which is Shift and - on a US layout,
 * and whose keys the lists, which name them with Shift, cannot then tell;
 * and no key may be a combination that a list keeps (reservedOf), the
 * editor's of a text among them for a key of the page's that acts in a
 * field that the user types in, but one
 * of the command's own in the catalog, which the catalog's test holds to
 * the reasons that it gives. The settings (Keymap's refusalOf) and what the
 * page takes of the account's keys (Keymap) both go by it, which a new rule
 * of a key goes into.
 */
function ownRefusal(
  id: CommandId,
  binding: Binding,
  others: readonly Binding[],
): OwnRefusal | undefined {
  const spec = commandOf(id);
  if (others.some((b) => overlaps(b, binding))) {
    return { kind: "duplicate" };
  }
  if (others.length >= maxKeys) {
    return { kind: "many" };
  }
  const own = spec.keys.some((b) => sameBinding(b, binding));
  if (own) {
    return undefined;
  }
  if (
    binding.code === undefined &&
    isCharacter(binding.key) &&
    (spec.on === "page" || binding.mod === true || binding.ctrl === true)
  ) {
    return { kind: "character" };
  }
  if (spec.on === "page" && binding.mod !== true && binding.ctrl !== true) {
    return { kind: "modifier" };
  }
  const reserved = reservedOf(binding, spec);
  return reserved === undefined ? undefined : { kind: "reserved", ...reserved };
}

/**
 * Returns binding, which the recorder read on platform as the key of e, as
 * the key of the command of id that it is: the command's own of the catalog
 * that is the same keys there, or that the key of e runs as it is pressed,
 * on its keyboard, with what it says of Shift and of its platforms, as
 * Ctrl+Y of redo on Windows, which is of Windows and Linux alone, Enter of
 * the canvas's open, with Shift or without, or Ctrl+/ of the search, which
 * is Ctrl, Shift, and 7 on a German keyboard, read as a key of the place of
 * 7; or binding itself, of every platform, where it is none of them. A key
 * that the user gives a command back is then the catalog's own, which the
 * lists do not refuse, and a command whose keys are its catalog's again is
 * reset (the settings).
 */
export function asDefault(
  id: CommandId,
  binding: Binding,
  platform: Platform,
  e?: KeyInput,
): Binding {
  return (
    commandOf(id).keys.find(
      (own) =>
        overlapsOn(own, binding, platform) ||
        (e !== undefined && matches(own, e, platform)),
    ) ?? binding
  );
}

/**
 * The keys of the app's commands for an account: the catalog's, and the
 * account's own of the commands that it gave keys, where the page takes them
 * (refusalOf), as of the moment that the page read them; or, of "account",
 * the account's as it has them, which its settings show and change.
 */
export class Keymap {
  /** The keys of the commands that the account gave keys of its own, which the page acts on, or, of "account", which the settings show. */
  private readonly own = new Map<CommandId, readonly Binding[]>();
  /** The commands whose keys of the account break a rule of a key, whatever the other commands' are, with why, which the settings say: they have the catalog's. */
  readonly notApplied = new Map<CommandId, OwnRefusal>();
  /** The commands that the account gave keys of its own, as it keeps them, whether the page takes them or not. */
  readonly stored = new Map<CommandId, readonly StoredBinding[]>();
  /**
   * The commands, in the catalog's order, of which two or more share a key,
   * by the account's keys of those whose keys keep the rules, and by the
   * catalog's of the others: while any do, the page takes none of the
   * account's keys, and every command has the catalog's, which the settings
   * say once, naming them.
   */
  readonly shared: readonly CommandId[];
  /** The keys as the account has them, which the settings show and change (of "account"): this keymap but where commands share a key (shared). */
  readonly account: Keymap;
  /** The commands that have keys where on, by their IDs, in the catalog's order. */
  private readonly keyed: Record<CommandSpec["on"], CommandId[]> = {
    page: [],
    canvas: [],
  };

  /**
   * Makes the keys of the account that gave shortcuts, as its settings keep
   * them, or of none, as the page acts on them, or, of "account", as the
   * settings show them. A command's keys of the account that break a rule of
   * a key (ownRefusal), as one of a combination that a browser keeps, are
   * left out whole, and the command has its catalog's (notApplied). Where two
   * commands share a key, the account's with each other's or with the
   * catalog's of another, the page takes none of the account's keys, and
   * every command has its catalog's, until the user changes the keys of one
   * of them (shared), so that no two commands have one key, which the
   * catalog's own never do, whatever the account holds, in whatever order. An
   * ID of no command of the page's is no command's, as one of a later
   * version's.
   */
  constructor(
    shortcuts: StoredShortcuts = {},
    as: "page" | "account" = "page",
  ) {
    const known = new Set<string>(commandIds);
    const valid = new Map<CommandId, readonly Binding[]>();
    for (const [id, list] of Object.entries(shortcuts)) {
      if (!known.has(id) || !Array.isArray(list)) {
        continue;
      }
      const command = id as CommandId;
      this.stored.set(command, list);
      const bindings: Binding[] = [];
      let refusal: OwnRefusal | undefined;
      for (const s of list) {
        const binding = bindingOf(s);
        refusal =
          binding === undefined
            ? { kind: "key" }
            : ownRefusal(command, binding, bindings);
        if (refusal !== undefined || binding === undefined) {
          break;
        }
        bindings.push(binding);
      }
      if (refusal === undefined) {
        valid.set(command, bindings);
      } else {
        this.notApplied.set(command, refusal);
      }
    }
    // Each two commands that share a key, of which one at least has keys of
    // the account's: the catalog's never share one.
    const keysOf = (id: CommandId) => valid.get(id) ?? commandOf(id).keys;
    const shared = new Set<CommandId>();
    for (const [i, a] of commandIds.entries()) {
      for (const b of commandIds.slice(i + 1)) {
        if (
          (valid.has(a) || valid.has(b)) &&
          keysOf(a).some((x) => keysOf(b).some((y) => overlaps(x, y)))
        ) {
          shared.add(a);
          shared.add(b);
        }
      }
    }
    this.shared = commandIds.filter((id) => shared.has(id));
    const whole = as === "account" || this.shared.length === 0;
    if (whole) {
      for (const [id, keys] of valid) {
        this.own.set(id, keys);
      }
    }
    this.account = whole ? this : new Keymap(shortcuts, "account");
    for (const id of commandIds) {
      if (this.keysOf(id).length > 0) {
        this.keyed[commandOf(id).on].push(id);
      }
    }
  }

  /** Returns the command other than but whose keys have binding on a platform, or undefined for none. */
  private holderOf(binding: Binding, but: CommandId): CommandId | undefined {
    return commandIds.find(
      (id) => id !== but && this.keysOf(id).some((b) => overlaps(b, binding)),
    );
  }

  /** Whether the page takes keys of the account's for any command, in place of the catalog's (of the page's keymap). */
  get changed(): boolean {
    return this.own.size > 0;
  }

  /** Returns the keys of the command of id: the account's, where the page takes them, or, of "account", where they keep the rules, and else the catalog's. */
  keysOf(id: CommandId): readonly Binding[] {
    return this.own.get(id) ?? commandOf(id).keys;
  }

  /** Reports whether the command of id has keys of the account's that the page takes. */
  isOwn(id: CommandId): boolean {
    return this.own.has(id);
  }

  /**
   * Returns why binding cannot be added to the keys of the command of id, as
   * they are, or undefined where it can (ownRefusal), and is the key of no
   * other command, wherever either acts: a key of the page's acts on the
   * canvas too, where the canvas has none of the same. The settings ask the
   * keys as the account has them (account), whose keys of another command
   * the page takes none of while two commands share one, which a key that
   * the settings add would else be shared with.
   */
  refusalOf(id: CommandId, binding: Binding): Refusal | undefined {
    const own = ownRefusal(id, binding, this.keysOf(id));
    if (own !== undefined) {
      return own;
    }
    const by = this.holderOf(binding, id);
    return by === undefined ? undefined : { kind: "taken", by };
  }

  /**
   * Returns why the key of e, which the recorder read on platform, cannot be
   * added to the keys of the command of id by what it runs as it is pressed,
   * on its keyboard, or undefined where it runs nothing: a key that runs the
   * command already, or another, there, which refusalOf, by the keys that a
   * binding is on any keyboard, does not tell, as Ctrl, Shift, and 7 on a
   * German keyboard, which is the search's Ctrl and / there, and which a
   * binding of the place of 7 is. A key that the recorder reads as one of
   * the command's own in the catalog (asDefault) is refused so too, as = of
   * zoom in, which is Shift and 0 on a German keyboard, where another
   * command may have Shift and 0 of the account's, whose place matches
   * first; and so is fit's Shift and 1, which types + of zoom in on a Swiss
   * keyboard, where fit lost it, which Reset gives back.
   */
  pressedRefusal(
    id: CommandId,
    e: KeyInput,
    platform: Platform,
  ): Refusal | undefined {
    const runs =
      this.commandOfKey(e, "page", platform) ??
      this.commandOfKey(e, "canvas", platform);
    return runs === undefined
      ? undefined
      : runs === id
        ? { kind: "duplicate" }
        : { kind: "taken", by: runs };
  }

  /**
   * Returns the first of the catalog's keys of the command of id that is a
   * key of another command, of the account's, with why it is, or undefined
   * for none: the settings refuse to give the command its catalog's keys
   * back then, naming the other, as they refuse to add such a key
   * (refusalOf), rather than take it from the other, or share it, which
   * would leave the page none of the account's keys (shared).
   */
  resetRefusal(
    id: CommandId,
  ): { binding: Binding; refusal: Refusal } | undefined {
    for (const binding of commandOf(id).keys) {
      const by = this.holderOf(binding, id);
      if (by !== undefined) {
        return { binding, refusal: { kind: "taken", by } };
      }
    }
    return undefined;
  }

  /**
   * Returns the command whose keys act where on, and that the key of e is,
   * on platform, or undefined for a key of none: the bindings by a key's
   * place first, as Shift and 1, which fits the content whatever the
   * layout's character of it, as + on a Swiss layout, which zooms in
   * otherwise.
   */
  commandOfKey(
    e: KeyInput,
    on: CommandSpec["on"],
    platform: Platform,
  ): CommandId | undefined {
    const ids = this.keyed[on];
    const byPlace = ids.find((id) =>
      this.keysOf(id).some(
        (b) => b.code !== undefined && matches(b, e, platform),
      ),
    );
    return (
      byPlace ??
      ids.find((id) =>
        this.keysOf(id).some(
          (b) => b.code === undefined && matches(b, e, platform),
        ),
      )
    );
  }
}

/** The keys of the catalog alone, of a page that is signed in to no account, or before the page has read it. */
export const defaultKeymap = new Keymap();

/** The keys that only modify another, which the recorder waits past (bindingOfKey). */
const modifiers: ReadonlySet<string> = new Set([
  "Shift",
  "Control",
  "Alt",
  "AltGraph",
  "Meta",
  "OS",
  "Super",
  "Hyper",
  "Fn",
  "FnLock",
  "CapsLock",
  "NumLock",
  "ScrollLock",
]);

/** What the key that the user pressed in the settings' recorder is, as a binding. */
export type Pressed =
  | { binding: Binding }
  /** Alt, or Option, which types characters of its own, as AltGr does on Windows, and which no key is held with. */
  | { problem: "alt" }
  /** Windows', or ChromeOS's Search, key, which the systems keep. */
  | { problem: "meta" }
  /** A key that no binding is of, as Space, which pans the canvas, or Tab. */
  | { problem: "key" };

/**
 * Returns the binding that the key of e is, on platform, as the account's
 * settings record one, or undefined for a key that only modifies another,
 * as Shift alone, whose key the recorder waits for. A letter is the letter
 * that the key types, or, on a layout whose letters are not Latin, of its
 * place, as matches reads it; a digit is the digit of its place, with Shift
 * by its place alone, as Shift and 1, which types ! or + on another layout,
 * but a key of a digit's place that types another character without Shift,
 * as _ of the key of 8 on a French layout, which a binding of the character
 * is matched by there, is that character; and another character is the
 * character alone, with Shift or without,
 * whichever the layout types it with, as a character that AltGr types on
 * Windows, which Windows says as Ctrl and Alt held, is the character's
 * alone, as matches reads it too. Cmd on macOS, and Ctrl elsewhere, is Mod.
 */
export function bindingOfKey(
  e: KeyInput,
  platform: Platform,
): Pressed | undefined {
  if (modifiers.has(e.key)) {
    return undefined;
  }
  const mac = platform === "mac";
  if (
    platform === "windows" &&
    e.ctrlKey &&
    e.altKey &&
    !e.metaKey &&
    isCharacter(e.key)
  ) {
    return { binding: { key: e.key } };
  }
  if (e.altKey) {
    return { problem: "alt" };
  }
  if (e.metaKey && !mac) {
    return { problem: "meta" };
  }
  const held = {
    ...((mac ? e.metaKey : e.ctrlKey) ? { mod: true } : {}),
    ...(mac && e.ctrlKey ? { ctrl: true } : {}),
  };
  const shift = e.shiftKey ? { shift: true } : {};
  const letter = letterOf(e);
  if (letter !== undefined) {
    return { binding: { key: letter, ...held, ...shift } };
  }
  const digit = /^Digit([0-9])$/.exec(e.code)?.[1];
  if (digit !== undefined && (e.shiftKey || !isCharacter(e.key))) {
    return {
      binding: e.shiftKey
        ? { key: digit, code: e.code, ...held, shift: true }
        : { key: digit, ...held },
    };
  }
  if (namedKeys.has(e.key)) {
    return { binding: { key: e.key, ...held, ...shift } };
  }
  if (isCharacter(e.key)) {
    return { binding: { key: e.key, ...held } };
  }
  return { problem: "key" };
}
