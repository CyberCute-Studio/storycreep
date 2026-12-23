// What the expression editor offers to complete what is typed at the caret
// (PRD FR-EXPR-01 AC2, plan note N74): the names that are valid where the
// source is, the board's own variables, the global ones, the components and
// their runtime attributes, and the built-in functions and the project's
// host functions (FR-EXPR-05) that the source's context may call, each as an
// expression of the board writes it, with its type and what it is; and, within
// node("…"), the nodes that the page has read, by their titles. None is one in
// the trash, a variable of another board, an attribute that is not runtime,
// nor, of a condition, signal.

import {
  BUILTINS,
  builtins,
  type Context,
  RESERVED_WORDS,
} from "@storycreep/shared/expr/compile";
import { collator, nodeTitleText, valueNamer } from "../content/textNames";
import { nameMatcher } from "../ui/match";
import {
  builtinText,
  hostSignatureOf,
  resultText,
  signatureOf,
  typeText,
  type Words,
} from "./messages";
import { boardVariables, runtimeAttributes, type ScopeSources } from "./scope";

/** What is typed at the caret that the editor offers to complete, its place in UTF-16 code units. */
export interface Spot {
  /** Where what the chosen offer replaces starts. */
  readonly from: number;
  /** Where it ends: the end of the name that the caret is in, or of the node reference's string, to its closing quote and a ) after it, or to the end of its line, or the spaces alone before it. */
  readonly to: number;
  /** What is typed of the name, or of the node's title, before the caret. */
  readonly query: string;
  /**
   * What is completed: a name; a global variable's key after global., or a
   * board's after board.; a component's key after cmp.; an attribute's key
   * after a component's, as component says; or a node, within node("…").
   */
  readonly kind: "name" | "global" | "board" | "cmp" | "member" | "node";
  /** The key of the component of a member, and whether it is written after cmp. */
  readonly component?: { readonly key: string; readonly explicit: boolean };
}

/** What an offer is of. */
export type OfferKind =
  | "variable"
  | "attribute"
  | "component"
  | "function"
  | "node";

/** What the editor offers to write at a Spot. */
export interface Offer {
  /** What tells it from the others, whichever place in the list it has. */
  readonly id: string;
  readonly kind: OfferKind;
  /** What it shows: a name as the source writes it, a function's signature, or a node's title. */
  readonly label: string;
  /** What replaces the spot once it is chosen. */
  readonly insert: string;
  /** What it is, and of which type. */
  readonly detail: string;
  /** What its description says, of a variable or a host function, or what a built-in function does. */
  readonly description?: string;
  /** The ID of the variable of the offer, whose sites that write it the list tells of. */
  readonly variable?: string;
}

/** The most offers that the list shows at once. */
export const MAX_OFFERS = 20;

const identifierPart = /[A-Za-z0-9_]/;

/**
 * Returns whether the end of prefix is within a string literal, and where
 * that string's quote is, or within a comment, as the lexer reads them
 * (§5.8.1): a string runs from a " to the next " that no \ escapes, or to
 * the end of its line, which a \ before it ends too, as unterminated, and a
 * comment from // to the end of its line.
 */
function stateAt(
  prefix: string,
): { in: "code" } | { in: "comment" } | { in: "string"; quote: number } {
  let state: "code" | "string" | "comment" = "code";
  let quote = -1;
  for (let i = 0; i < prefix.length; i++) {
    const c = prefix[i];
    if (c === "\n" || c === "\r") {
      state = "code";
      continue;
    }
    if (state === "string") {
      if (c === "\\") {
        // What it escapes, but a line break, which ends the string.
        if (prefix[i + 1] !== "\n" && prefix[i + 1] !== "\r") {
          i++;
        }
      } else if (c === '"') {
        state = "code";
      }
    } else if (state === "code") {
      if (c === '"') {
        state = "string";
        quote = i;
      } else if (c === "/" && prefix[i + 1] === "/") {
        state = "comment";
      }
    }
  }
  return state === "string"
    ? { in: "string", quote }
    : state === "comment"
      ? { in: "comment" }
      : { in: "code" };
}

/**
 * Returns what is typed at caret of source, a UTF-16 offset, that the
 * editor offers to complete, or undefined where it offers nothing: a name,
 * of a letter or an underscore and more, which may follow global., board.,
 * cmp., a component's key and a dot, or cmp., a component's key, and a dot;
 * the nothing yet typed after such a dot; or what is typed within the
 * string of node("…"), of a node ID's characters, which those after the
 * caret are too, to its quote or the end of its line, or the spaces alone
 * before it. It offers nothing within another string, a comment, or a
 * number, nor where nothing is typed but after a dot.
 */
export function spotAt(source: string, caret: number): Spot | undefined {
  const prefix = source.slice(0, caret);
  const state = stateAt(prefix);
  if (state.in === "comment") {
    return undefined;
  }
  if (state.in === "string") {
    const before = prefix.slice(0, state.quote);
    const call = /(?:^|[^A-Za-z0-9_.])node\s*\(\s*$/.exec(before);
    const query = prefix.slice(state.quote + 1);
    // What the chosen node replaces: the string, of a node ID's characters
    // alone, to its closing quote and the parenthesis after it, with the
    // spaces between them, where the source has them, but not the spaces
    // after a quote that no parenthesis follows, or to the end of its line,
    // or the spaces alone before it, of a string that no quote closes; and
    // of a string that holds anything else, as a space before more, or a )
    // that no quote is before, which could be node's or what node( is
    // within, it offers nothing, rather than write what leaves a quote or a
    // parenthesis too many or too few.
    const rest = /^[A-Za-z0-9_]*(?:"(?:[ \t]*\))?|(?=[ \t]*(?:[\n\r]|$)))/.exec(
      source.slice(caret),
    )?.[0];
    if (call === null || !/^[A-Za-z0-9_]*$/.test(query) || rest === undefined) {
      return undefined;
    }
    return {
      from: state.quote,
      to: caret + rest.length,
      query,
      kind: "node",
    };
  }
  const chain = /[A-Za-z0-9_.]*$/.exec(prefix)?.[0] ?? "";
  if (chain === "" || /^[0-9.]/.test(chain)) {
    return undefined;
  }
  const parts = chain.split(".");
  const word = parts[parts.length - 1];
  const qualifiers = parts.slice(0, -1);
  if (
    qualifiers.some((q) => q === "" || /^[0-9]/.test(q)) ||
    /^[0-9]/.test(word)
  ) {
    return undefined;
  }
  let after = 0;
  while (
    caret + after < source.length &&
    identifierPart.test(source[caret + after])
  ) {
    after++;
  }
  const place = { from: caret - word.length, to: caret + after, query: word };
  if (qualifiers.length === 0) {
    return word === "" ? undefined : { ...place, kind: "name" };
  }
  if (qualifiers.length === 1) {
    const [q] = qualifiers;
    if (q === "global" || q === "board" || q === "cmp") {
      return { ...place, kind: q };
    }
    return { ...place, kind: "member", component: { key: q, explicit: false } };
  }
  if (qualifiers.length === 2 && qualifiers[0] === "cmp") {
    return {
      ...place,
      kind: "member",
      component: { key: qualifiers[1], explicit: true },
    };
  }
  return undefined;
}

/** Reports whether name starts with query, whatever their case, as a key is matched as it is typed. */
function startsAs(name: string, query: string): boolean {
  return name.toLowerCase().startsWith(query.toLowerCase());
}

/**
 * Returns what the editor offers at spot, of a source of context, of the
 * board of boardId, as view has it: those that match what is typed, by
 * their keys, or by their names, as an attribute's and a component's, in
 * the order of what they show, at most MAX_OFFERS of them, and how many
 * match in all.
 */
export function offersAt(
  spot: Spot,
  context: Context,
  view: ScopeSources,
  boardId: string,
  w: Words,
): { offers: Offer[]; total: number } {
  const { t } = w;
  const name = valueNamer(view, boardId);
  // The keys that a variable that the board reads has, which name it
  // rather than a component of the key.
  const read = new Set<string>();
  const offers: Offer[] = [];
  const q = spot.query;
  const variables = boardVariables(view, boardId);
  for (const v of variables) {
    read.add(v.key);
  }
  const variableOffer = (v: (typeof variables)[number], insert: string) => ({
    id: v.id,
    kind: "variable" as const,
    label: name(v.id, undefined) ?? v.key,
    insert,
    detail:
      v.scope === "global"
        ? t("expr.offer.global_variable", { type: typeText(t, v.type) })
        : t("expr.offer.board_variable", { type: typeText(t, v.type) }),
    ...(v.description === "" ? {} : { description: v.description }),
    variable: v.id,
  });
  const components = [...view.components.values()].filter(
    (c) => c.deleted_at === undefined,
  );
  const attributesOf = (c: (typeof components)[number]) =>
    runtimeAttributes(view, c);
  const componentOffer = (
    c: (typeof components)[number],
    explicit: boolean,
  ) => {
    const written = explicit || !read.has(c.key) ? c.key : `cmp.${c.key}`;
    // Of a component offered, which has runtime attributes, and so a type
    // that the document holds, out of the trash (runtimeAttributes).
    const type = view.componentTypes.get(c.component_type_id);
    return {
      id: c.id,
      kind: "component" as const,
      label: `${spot.kind === "cmp" ? "cmp." : ""}${written}.`,
      insert: `${spot.kind === "cmp" ? c.key : written}.`,
      detail: t("expr.offer.component", {
        component: c.name,
        type: type?.name ?? "",
      }),
    };
  };
  switch (spot.kind) {
    case "name": {
      for (const v of variables) {
        if (startsAs(v.key, q)) {
          offers.push(variableOffer(v, name(v.id, undefined) ?? v.key));
        }
      }
      // A component by its name too, as after cmp.
      const byName = nameMatcher(q);
      for (const c of components) {
        if (
          (startsAs(c.key, q) || byName(c.name)) &&
          attributesOf(c).length > 0
        ) {
          offers.push(componentOffer(c, false));
        }
      }
      for (const f of builtins()) {
        const b = BUILTINS.get(f);
        // One of a name that the project declares a function by is called by
        // no expression of it (HostFunction).
        if (
          b === undefined ||
          (b.effect && context === "condition") ||
          view.functions?.some((h) => h.name === f)
        ) {
          continue;
        }
        if (startsAs(f, q)) {
          offers.push({
            id: `fn:${f}`,
            kind: "function",
            label: signatureOf(f),
            insert: `${f}(`,
            detail: t("expr.offer.function", { type: resultText(w, f) }),
            description: builtinText(t, f),
          });
        }
      }
      for (const f of view.functions ?? []) {
        if ((f.pure || context === "script") && startsAs(f.name, q)) {
          offers.push({
            id: `host:${f.name}`,
            kind: "function",
            label: hostSignatureOf(f),
            // The call of one without parameters is whole as it is.
            insert: `${f.name}(${f.parameters.length === 0 ? ")" : ""}`,
            detail: t("expr.offer.host_function", {
              type: typeText(t, f.returns),
            }),
            ...(f.description === undefined || f.description === ""
              ? {}
              : { description: f.description }),
          });
        }
      }
      if (startsAs("node", q)) {
        offers.push({
          id: "fn:node",
          kind: "function",
          label: 'node("…")',
          insert: 'node("',
          detail: t("expr.offer.node_ref"),
          description: t("expr.builtin.node"),
        });
      }
      break;
    }
    case "global":
    case "board":
      for (const v of variables) {
        if (v.scope === spot.kind && startsAs(v.key, q)) {
          offers.push({
            ...variableOffer(v, v.key),
            label: `${spot.kind}.${v.key}`,
          });
        }
      }
      break;
    case "cmp":
      for (const c of components) {
        if (
          (startsAs(c.key, q) || nameMatcher(q)(c.name)) &&
          attributesOf(c).length > 0
        ) {
          offers.push(componentOffer(c, true));
        }
      }
      break;
    case "member": {
      const key = spot.component?.key ?? "";
      const explicit = spot.component?.explicit ?? false;
      // A variable of the key names it, rather than the component, but
      // after cmp. (§5.8.3).
      if (!explicit && read.has(key)) {
        break;
      }
      const c = components.find((x) => x.key === key);
      if (c === undefined) {
        break;
      }
      for (const a of attributesOf(c)) {
        if (startsAs(a.key, q) || (q !== "" && nameMatcher(q)(a.name))) {
          offers.push({
            id: `${c.id} ${a.id}`,
            kind: "attribute",
            label: `${explicit ? "cmp." : ""}${c.key}.${a.key}`,
            insert: a.key,
            detail: t("expr.offer.attribute", {
              attribute: a.name,
              component: c.name,
              type: typeText(t, a.type),
            }),
          });
        }
      }
      break;
    }
    case "node": {
      const matches = nameMatcher(q);
      const boards = view.boards;
      const nodes = [...view.nodes.values()].filter(
        (n) =>
          n.deleted_at === undefined &&
          n.type !== "jumper" &&
          (matches(`${n.title} ${boards.get(n.board_id)?.name ?? ""}`) ||
            // By its ID too, in any case, as the parser reads it.
            (q.length >= 3 && startsAs(n.id, q))),
      );
      for (const n of nodes) {
        offers.push({
          id: n.id,
          kind: "node",
          label: nodeTitleText(t, n.title),
          insert: `"${n.id}")`,
          detail: t("expr.offer.node", {
            board: boards.get(n.board_id)?.name ?? t("boards.unknown_board"),
          }),
        });
      }
      // The board's own nodes first, as a reference to one of them is the
      // most often written.
      const own = (o: Offer) => view.nodes.get(o.id)?.board_id === boardId;
      offers.sort(
        (a, b) =>
          Number(own(b)) - Number(own(a)) ||
          collator.compare(a.detail, b.detail) ||
          collator.compare(a.label, b.label) ||
          (a.id < b.id ? -1 : 1),
      );
      return { offers: offers.slice(0, MAX_OFFERS), total: offers.length };
    }
  }
  offers.sort(
    (a, b) => collator.compare(a.label, b.label) || (a.id < b.id ? -1 : 1),
  );
  return { offers: offers.slice(0, MAX_OFFERS), total: offers.length };
}

/**
 * Reports whether what is typed at spot of source, of which offers are
 * what the editor offers there, is typed whole, which has nothing to
 * complete: a word of the language, as true or or, which names nothing,
 * whatever starts as it, as a variable true_ending, or a name of which an
 * offer is what it is already, as a board's trust, whose global.trust the
 * list has first, so that its Enter saves a condition, and its Tab moves
 * on, rather than write another offer that starts as it does.
 */
export function typedWhole(
  source: string,
  spot: Spot,
  offers: readonly Offer[],
): boolean {
  const typed = source.slice(spot.from, spot.to);
  return (
    (spot.kind === "name" && RESERVED_WORDS.includes(typed)) ||
    offers.some((offer) => editOf(source, spot, offer).text === typed)
  );
}

/**
 * Returns the edit that writes offer at spot of source: the range that it
 * replaces, in UTF-16 code units, the text that replaces it, and where the
 * caret goes then, after what it wrote. A function's name is written with
 * its (, as node("…")'s with its quote too, and that of a project's function
 * without parameters with its ) too, and a component's key with its dot, only
 * at the end of its line, or before spaces alone there, where nothing follows
 * that they would make one too many of or leave unclosed; wherever anything
 * else follows, as a ( or a dot that the source has already, or the ) of what
 * it is within, the name alone, as typing it would.
 */
export function editOf(
  source: string,
  spot: Spot,
  offer: Offer,
): { from: number; to: number; text: string; caret: number } {
  const closer =
    offer.kind === "function" ? "(" : offer.kind === "component" ? "." : "";
  const atEnd = /^[ \t]*(?:[\n\r]|$)/.test(source.slice(spot.to));
  const text =
    closer === "" || atEnd
      ? offer.insert
      : offer.insert.slice(0, offer.insert.lastIndexOf(closer));
  return {
    from: spot.from,
    to: spot.to,
    text,
    caret: spot.from + text.length,
  };
}
