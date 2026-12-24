// What the server would have done with a change before it applied it (PRD
// FR-PUB-03, plan note N154). The document's appliers predict a change that
// the server is still to check and to complete, and offline, one that it
// refuses waits for the user's review; the demo's changes never reach a
// server, so what none has checked would stay, and play mode and the
// validation refuse a project with two boards of one slug, or a value of
// another type than its attribute's. The demo's documents therefore pass
// each batch through these rules first (DocumentOptions.rules), which do
// what of the server's checks a visitor's change can come to:
//
//   - a board's slug, and a type's, an attribute's, or a component's key,
//     that the change leaves out is one that nothing else has;
//   - a blank name, and a slug or a key that is none, or that another has,
//     is refused, and so is a name of a host function, or of one of its
//     parameters, that is none, that another has, or that a built-in
//     function has;
//   - an enum's options that name one twice, or that are too many or too
//     long, and a string or a text that is too long, are refused;
//   - an attribute's change of type converts its components' values;
//   - the deletion of a folder that holds something, or of a type that has
//     components, is refused, and so is that of a variable or a component
//     that something uses, with its uses, unless it is forced.
//
// A refusal is the ApiError that the server's answer would be, with its
// code and its details, so that the page shows it as it shows the server's.

import {
  ApiError,
  type ErrorBody,
  type HostFunction,
  type Usage,
} from "@storycreep/shared/api";
import { isBuiltin, isKey, semantics } from "@storycreep/shared/expr/compile";
import type { TFunction } from "i18next";
import { readDraft } from "../analysis/draft";
import { componentUsages, indexOf, variableUsages } from "../analysis/uses";
import type { FoundUsage } from "../content/usages";
import { type Value, type ValueType, zeroOf } from "../content/values";
import {
  applyCommands,
  canonical,
  derivedKey,
  derivedSlug,
} from "../document/apply";
import { type Doc, Draft, typeOfAttribute } from "../document/doc";
import type { Command } from "../document/store";

/** The most characters of a slug (server/internal/slug), and of a key (server/internal/ident). */
const maxName = 64;

/** The most options of an enum, and characters of one, and the most characters of a text (server/internal/value). */
const maxOptions = 100;
const maxOption = 100;
const maxText = 100_000;

/** How many uses a refusal lists at most (server/internal/dependency). */
const maxListed = 100;

/** The names that Windows reserves for devices, which no slug is, so that a board named so has the slug con-board (server/internal/slug). */
const device = /^(?:aux|con|nul|prn|com\d|lpt\d)$/;

/**
 * Returns the rules of the demo, whose refusals speak as t does. They take
 * the commands of a batch, in order, and view, the document that the batch
 * is made on, and return the commands to apply, or throw the refusal.
 */
export function demoRules(t: TFunction) {
  return (commands: readonly Command[], view: Doc): Command[] => {
    const draft = new Draft(view, new Date().toISOString());
    return commands.map((command, i) => {
      const refuse: Refuse = (status, code, field, message, details) => {
        throw new ApiError(new Response(null, { status }), {
          code,
          message,
          details: {
            ...details,
            errors: [
              { location: `body.commands[${i}].payload.${field}`, message },
            ],
          },
          request_id: "",
        } satisfies ErrorBody);
      };
      const completed = ruled(command, draft, refuse, t);
      applyCommands(draft, [completed]);
      return completed;
    });
  };
}

/** Throws the refusal of a command for a field of its payload. */
type Refuse = (
  status: number,
  code: string,
  field: string,
  message: string,
  details?: Record<string, unknown>,
) => never;

/** Returns command as the server would apply it to draft, or refuses it. */
function ruled(
  command: Command,
  draft: Draft,
  refuse: Refuse,
  t: TFunction,
): Command {
  const key = (value: string, taken: Iterable<string>) => {
    if (value.length > maxName || !isKey(value)) {
      refuse(422, "key_invalid", "key", t("demo.refused.key_invalid"));
    }
    if (new Set(taken).has(value)) {
      refuse(409, "key_taken", "key", t("demo.refused.key_taken"));
    }
  };
  // A host function f in place of the one of the name was, or of none, whose
  // names expressions call it by, and the runtime reads (package project).
  const hostFunction = (f: HostFunction, was?: string) => {
    const identifier = (value: string, field: string) => {
      if (value.length > maxName || !isKey(value)) {
        refuse(422, "key_invalid", field, t("demo.refused.name_invalid"));
      }
    };
    identifier(f.name, "function.name");
    if (isBuiltin(f.name)) {
      const said = t("demo.refused.name_builtin");
      refuse(422, "validation_failed", "function.name", said);
    }
    const names = new Set<string>();
    for (const [i, { name }] of f.parameters.entries()) {
      const field = `function.parameters[${i}].name`;
      identifier(name, field);
      if (names.has(name)) {
        const said = t("demo.refused.parameter_taken");
        refuse(422, "validation_failed", field, said);
      }
      names.add(name);
    }
    const declared = draft.project?.functions ?? [];
    if (declared.some((g) => g.name === f.name && g.name !== was)) {
      const said = t("functions.error.name_taken");
      refuse(409, "key_taken", "function.name", said);
    }
  };
  const slug = (value: string, taken: Iterable<string>) => {
    if (
      value.length > maxName ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) ||
      device.test(value)
    ) {
      refuse(422, "slug_invalid", "slug", t("demo.refused.slug_invalid"));
    }
    if (new Set(taken).has(value)) {
      refuse(409, "slug_taken", "slug", t("demo.refused.slug_taken"));
    }
  };
  const options = (type: ValueType, given: readonly string[]) => {
    if (
      type === "enum" &&
      (given.length > maxOptions ||
        new Set(given).size !== given.length ||
        given.some((o) => semantics.len(o) > maxOption))
    ) {
      refuse(422, "validation_failed", "options", t("demo.refused.options"));
    }
  };
  const value = (type: ValueType, given: Value | undefined, field: string) => {
    const max = type === "text" ? maxText : semantics.MAX_STRING_LENGTH;
    if (typeof given === "string" && semantics.len(given) > max) {
      refuse(
        422,
        "validation_failed",
        field,
        t("demo.refused.too_long", { max }),
      );
    }
  };
  // A create's, or a rename's, of a board, a folder, a type, an attribute, or
  // a component, whose entry in a list would else be a button without a name.
  const { name } = command.payload as { name?: string };
  if (name !== undefined && name.trim() === "") {
    refuse(422, "validation_failed", "name", t("demo.refused.name"));
  }
  switch (command.type) {
    case "board.create": {
      const p = command.payload;
      const taken = slugsOf(draft);
      if (p.slug === undefined) {
        const base = derivedSlug(p.name);
        return {
          ...command,
          payload: {
            ...p,
            slug: free(device.test(base) ? `${base}-board` : base, taken),
          },
        };
      }
      slug(p.slug, taken);
      return command;
    }
    case "board.set_slug": {
      const p = command.payload;
      slug(p.slug, slugsOf(draft, p.id));
      return command;
    }
    case "project.add_function":
      hostFunction(command.payload.function);
      return command;
    case "project.change_function":
      hostFunction(command.payload.function, command.payload.name);
      return command;
    case "folder.delete":
      if (holds(draft, canonical(command.payload.id))) {
        refuse(
          409,
          "folder_not_empty",
          "id",
          t("demo.refused.folder_not_empty"),
        );
      }
      return command;
    case "variable.create": {
      const p = command.payload;
      key(p.key, variableKeys(draft, p.scope, p.board_id));
      value(p.type, p.default, "default");
      return command;
    }
    case "variable.rename": {
      const p = command.payload;
      const held = draft.get("variables", canonical(p.id));
      if (held !== undefined) {
        key(p.key, variableKeys(draft, held.scope, held.board_id, held.id));
      }
      return command;
    }
    case "variable.set_scope": {
      const p = command.payload;
      const held = draft.get("variables", canonical(p.id));
      if (
        held !== undefined &&
        variableKeys(draft, p.scope, p.board_id, held.id).includes(held.key)
      ) {
        const field = p.scope === "board" ? "board_id" : "scope";
        refuse(409, "key_taken", field, t("demo.refused.key_taken"));
      }
      return command;
    }
    case "variable.set_default": {
      const p = command.payload;
      const held = draft.get("variables", canonical(p.id));
      value(held?.type ?? "string", p.default, "default");
      return command;
    }
    case "variable.retype":
      value(command.payload.type, command.payload.default, "default");
      return command;
    case "variable.delete": {
      const { id, force } = command.payload;
      if (force !== true) {
        const uses = variableUses(draft, canonical(id));
        if (uses.length > 0) {
          const said = t("demo.refused.in_use");
          refuse(409, "variable_in_use", "force", said, detailsOf(uses));
        }
      }
      return command;
    }
    case "component_type.create": {
      const p = command.payload;
      const taken = keysOf(draft.all("componentTypes").values());
      if (p.key === undefined) {
        return {
          ...command,
          payload: {
            ...p,
            key: derivedKey(
              canonical(p.id),
              p.name,
              "type",
              draft.all("componentTypes").values(),
            ),
          },
        };
      }
      key(p.key, taken);
      return command;
    }
    case "component_type.set_key": {
      const p = command.payload;
      key(p.key, keysOf(draft.all("componentTypes").values(), p.id));
      return command;
    }
    case "component_type.delete": {
      const id = canonical(command.payload.id);
      for (const c of draft.all("components").values()) {
        if (c.component_type_id === id) {
          refuse(
            409,
            "component_type_in_use",
            "id",
            t("demo.refused.type_in_use"),
          );
        }
      }
      return command;
    }
    case "attribute.create": {
      const p = command.payload;
      options(p.type, p.options ?? []);
      value(p.type, p.default, "default");
      const type = draft.get("componentTypes", canonical(p.component_type_id));
      const taken = keysOf(type?.attributes ?? []);
      if (p.key === undefined) {
        return {
          ...command,
          payload: {
            ...p,
            key: derivedKey(
              canonical(p.id),
              p.name,
              "attribute",
              type?.attributes ?? [],
            ),
          },
        };
      }
      key(p.key, taken);
      return command;
    }
    case "attribute.set_key": {
      const p = command.payload;
      const { type } = attributeOf(draft, p.id);
      key(p.key, keysOf(type?.attributes ?? [], p.id));
      return command;
    }
    case "attribute.set_default": {
      const p = command.payload;
      const { attribute } = attributeOf(draft, p.id);
      value(attribute?.type ?? "string", p.default, "default");
      return command;
    }
    case "attribute.set_options":
      options("enum", command.payload.options ?? []);
      return command;
    case "attribute.retype": {
      const p = command.payload;
      options(p.type, p.options ?? []);
      value(p.type, p.default, "default");
      const { type, attribute } = attributeOf(draft, p.id);
      if (
        type === undefined ||
        attribute === undefined ||
        p.conversion === "reset"
      ) {
        return command;
      }
      // Each value that the payload does not give, converted, or the new
      // default where it does not convert, as the server gives them.
      const given = new Set(Object.keys(p.values ?? {}).map(canonical));
      const values: Record<string, Value> = { ...p.values };
      for (const c of draft.all("components").values()) {
        const held = c.attributes?.[attribute.id];
        if (
          c.component_type_id === type.id &&
          held !== undefined &&
          !given.has(c.id)
        ) {
          values[c.id] =
            converted(held, attribute.type, p.type, p.options ?? []) ??
            p.default ??
            zeroOf(p.type, p.options ?? []);
        }
      }
      return { ...command, payload: { ...p, values } };
    }
    case "component.create": {
      const p = command.payload;
      const taken = keysOf(draft.all("components").values());
      if (p.key === undefined) {
        return {
          ...command,
          payload: {
            ...p,
            key: derivedKey(
              canonical(p.id),
              p.name,
              "component",
              draft.all("components").values(),
            ),
          },
        };
      }
      key(p.key, taken);
      return command;
    }
    case "component.set_key": {
      const p = command.payload;
      key(p.key, keysOf(draft.all("components").values(), p.id));
      return command;
    }
    case "component.set_attribute": {
      const p = command.payload;
      const { attribute } = attributeOf(draft, p.attribute_id);
      value(attribute?.type ?? "string", p.value, "value");
      return command;
    }
    case "component.delete": {
      const { id, force } = command.payload;
      if (force !== true) {
        const uses = componentUses(draft, canonical(id));
        if (uses.length > 0) {
          const said = t("demo.refused.in_use");
          refuse(409, "component_in_use", "force", said, detailsOf(uses));
        }
      }
      return command;
    }
  }
  return command;
}

/** Returns the slug base, or the first of it with the number 2, 3, and so on that is not taken, cut to a name's length, as derivedKey does of a key. */
function free(base: string, taken: readonly string[]): string {
  const used = new Set(taken);
  for (let n = 1, name = base; ; ) {
    if (!used.has(name)) {
      return name;
    }
    n++;
    const suffix = `-${n}`;
    name = `${base.slice(0, maxName - suffix.length).replace(/-+$/, "")}${suffix}`;
  }
}

/** The slugs of draft's boards, but that of except. */
function slugsOf(draft: Draft, except?: string): string[] {
  const self = canonical(except);
  return [...draft.all("boards").values()].flatMap((b) =>
    b.id === self ? [] : [b.slug],
  );
}

/** The keys of entities, but that of except. */
function keysOf(
  entities: Iterable<{ id: string; key: string }>,
  except?: string,
): string[] {
  const self = canonical(except);
  return [...entities].flatMap((e) => (e.id === self ? [] : [e.key]));
}

/** The keys of draft's variables of the scope, those of boardId of a board's, but that of except. */
function variableKeys(
  draft: Draft,
  scope: "global" | "board",
  boardId: string | undefined,
  except?: string,
): string[] {
  const board = scope === "board" ? canonical(boardId) : undefined;
  return keysOf(
    [...draft.all("variables").values()].filter(
      (v) => v.scope === scope && (scope === "global" || v.board_id === board),
    ),
    except,
  );
}

/** Returns draft's attribute definition of id, and its type. */
function attributeOf(draft: Draft, id: string) {
  const attributeId = canonical(id);
  const type = typeOfAttribute(draft.all("componentTypes"), attributeId);
  return {
    type,
    attribute: type?.attributes.find((a) => a.id === attributeId),
  };
}

/** Reports whether the folder of id holds a folder, a board, a component, or a variable, but one of a board that is gone. */
function holds(draft: Draft, id: string): boolean {
  const boards = draft.all("boards");
  const items = [
    ...boards.values(),
    ...draft.all("components").values(),
    ...[...draft.all("variables").values()].filter(
      (v) => v.board_id === undefined || boards.has(v.board_id),
    ),
  ];
  return (
    items.some((item) => item.folder_id === id) ||
    [...draft.all("folders").values()].some((f) => f.parent_id === id)
  );
}

/** Returns the uses of the variable of id that its deletion would break, its reads first. */
function variableUses(draft: Draft, id: string): FoundUsage[] {
  const read = readDraft(draft.finish(draft.base.seq));
  const index = indexOf(read);
  return (["read", "write"] as const).flatMap((use) =>
    used(use, variableUsages(read, index, id, use)),
  );
}

/** Returns the uses of the component of id that its deletion would break, but those of its own description, which goes with it. */
function componentUses(draft: Draft, id: string): FoundUsage[] {
  const read = readDraft(draft.finish(draft.base.seq));
  const index = indexOf(read);
  return (["speaker", "mention", "read", "write"] as const).flatMap((use) =>
    used(use, componentUsages(read, index, id, use)).filter(
      (u) => u.component_id !== id,
    ),
  );
}

function used(use: FoundUsage["use"], usages: Usage[] = []): FoundUsage[] {
  return usages.map((usage) => ({ ...usage, use }));
}

/** Returns the details of a refusal for uses: how many there are, and of each use, and the first of them. */
function detailsOf(uses: readonly FoundUsage[]): Record<string, unknown> {
  const counts: Record<string, number> = {};
  for (const { use } of uses) {
    counts[use] = (counts[use] ?? 0) + 1;
  }
  return {
    usage_count: uses.length,
    counts,
    usages: uses.slice(0, maxListed),
  };
}

/**
 * Returns value, of the type from, as a value of the type to, whose options
 * are options for an enum, as the server converts it (value.Convert), or
 * undefined where it does not convert.
 */
export function converted(
  value: Value,
  from: ValueType,
  to: ValueType,
  options: readonly string[],
): Value | undefined {
  if (from === "bool" && (to === "int" || to === "float")) {
    return value === true ? 1 : 0;
  }
  if (typeof value === "number") {
    switch (to) {
      case "bool":
        return value === 0 ? false : value === 1 ? true : undefined;
      case "int":
        return converts(semantics.trunc(value));
      case "float":
        return value;
    }
  }
  const text =
    typeof value === "number"
      ? from === "int"
        ? semantics.formatInt(value)
        : semantics.formatFloat(value)
      : String(value);
  switch (to) {
    case "bool":
      return text === "true" ? true : text === "false" ? false : undefined;
    case "int":
      return converts(semantics.parseIntText(text));
    case "float":
      return converts(semantics.parseFloatText(text));
    case "enum":
      return options.includes(text) ? text : undefined;
  }
  const max = to === "text" ? maxText : semantics.MAX_STRING_LENGTH;
  return semantics.len(text) > max ? undefined : text;
}

/** Returns what a conversion gives, or undefined for its error. */
function converts([value, error]: semantics.Result<number>):
  | number
  | undefined {
  return error === undefined ? value : undefined;
}
