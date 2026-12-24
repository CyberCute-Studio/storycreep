import {
  ApiError,
  type CommandBody,
  type HostFunction,
} from "@storycreep/shared/api";
import { newId } from "@storycreep/shared/ids";
import { beforeAll, describe, expect, it } from "vitest";
import { refusalOf } from "../auth/refusal";
import { applyCommands } from "../document/apply";
import { type Doc, Draft } from "../document/doc";
import type { Command } from "../document/store";
import { createAppI18n } from "../i18n";
import { projectDraft } from "../play/projection";
import { payloadField } from "../project/dialogs";
import { sampleProject } from "../test/sample";
import { converted, demoRules } from "./rules";
import { demoCatalogs } from "./words";

// The demo's rules (PRD FR-PUB-03 AC2): what the server would have refused
// or completed of a visitor's change, on the sample project, so that no
// change leaves a project that play mode or the validation refuses.

const { t } = createAppI18n(["en"], document.documentElement, demoCatalogs());
const rules = demoRules(t);

let doc: Doc;
beforeAll(async () => {
  ({ doc } = await sampleProject());
});

/** Returns a command of type with payload. */
function command<T extends CommandBody["type"]>(
  type: T,
  payload: Extract<CommandBody, { type: T }>["payload"],
): Command {
  return { type, payload } as Command;
}

/** Applies commands to view, as the document does once the rules have taken them. */
function changed(view: Doc, ...commands: Command[]): Doc {
  const draft = new Draft(view, "2026-12-23T10:00:00Z");
  applyCommands(draft, rules(commands, view));
  return draft.finish(view.seq);
}

/** Returns the refusal of commands on view. */
function refused(view: Doc, ...commands: Command[]): ApiError {
  try {
    rules(commands, view);
  } catch (error) {
    if (error instanceof ApiError) {
      return error;
    }
    throw error;
  }
  throw new Error("The rules refused nothing.");
}

/** Returns the entity of map whose key, or name, is name. */
function named<E extends { key?: string; name?: string }>(
  map: ReadonlyMap<string, E>,
  name: string,
): E {
  const found = [...map.values()].find((e) => (e.key ?? e.name) === name);
  if (found === undefined) {
    throw new Error(`The sample has no ${name}.`);
  }
  return found;
}

const board = (name: string) =>
  command("board.create", { id: newId("board"), name });

describe("the demo's rules", () => {
  // Verifies: FR-PUB-03/AC2
  it("give a board, a type, an attribute, and a component without a slug or a key one that nothing else has", async () => {
    const type = named(doc.componentTypes, "character");
    const component = (name: string) =>
      command("component.create", {
        id: newId("component"),
        component_type_id: type.id,
        name,
      });
    const attribute = (name: string) =>
      command("attribute.create", {
        id: newId("attribute_def"),
        component_type_id: type.id,
        name,
        type: "int",
      });
    const next = changed(
      doc,
      board("Cave"),
      board("Cave"),
      board("Con"),
      board("Con"),
      board("Board"),
      board("If"),
      component("Mira"),
      component("Global"),
      attribute("Trust"),
      command("component_type.create", {
        id: newId("component_type"),
        name: "Character",
      }),
    );
    // A reserved word of the expression language is a slug as any other is.
    expect(
      [...next.boards.values()].slice(doc.boards.size).map((b) => b.slug),
    ).toEqual(["cave", "cave-2", "con-board", "con-board-2", "board", "if"]);
    const keys = [...next.components.values()].map((c) => c.key);
    expect(keys).toContain("mira_2");
    expect(keys).toContain("global_2");
    expect(
      next.componentTypes.get(type.id)?.attributes.map((a) => a.key),
    ).toContain("trust_2");
    expect(named(next.componentTypes, "character_2").name).toBe("Character");
    // Play runs it.
    await expect(projectDraft(next)).resolves.toBeTruthy();
  });

  it("cut a name that they number to a name's length", () => {
    const long = "a".repeat(80);
    const next = changed(doc, board(long), board(long));
    expect(
      [...next.boards.values()].map((b) => b.slug).filter((s) => /^aa/.test(s)),
    ).toEqual(["a".repeat(64), `${"a".repeat(62)}-2`]);
  });

  // Verifies: FR-PUB-03/AC2
  it("refuse a key or a slug that is none, or that another of its scope has, at its field", () => {
    const [entry] = doc.boards.values();
    const coins = named(doc.variables, "coins");
    const elara = named(doc.components, "elara");
    const type = named(doc.componentTypes, "character");
    const trust = type.attributes.find((a) => a.key === "trust");
    const variable = (key: string, scope: "global" | "board" = "global") =>
      command("variable.create", {
        id: newId("variable"),
        scope,
        ...(scope === "board" ? { board_id: entry.id } : {}),
        key,
        type: "int",
      });
    for (const [code, field, change] of [
      ["key_invalid", "key", variable("gold amount")],
      ["key_invalid", "key", variable("if")],
      ["key_invalid", "key", variable("k".repeat(65))],
      ["key_taken", "key", variable("coins")],
      [
        "key_taken",
        "key",
        command("variable.rename", { id: coins.id, key: "has_oil" }),
      ],
      [
        "key_taken",
        "key",
        command("component.set_key", { id: elara.id, key: "mira" }),
      ],
      [
        "key_taken",
        "key",
        command("component_type.set_key", { id: type.id, key: "item" }),
      ],
      [
        "key_taken",
        "key",
        command("attribute.set_key", { id: trust?.id ?? "", key: "mood" }),
      ],
      [
        "slug_invalid",
        "slug",
        command("board.set_slug", { id: entry.id, slug: "The Quay" }),
      ],
      [
        "slug_invalid",
        "slug",
        command("board.set_slug", { id: entry.id, slug: "com1" }),
      ],
      [
        "slug_taken",
        "slug",
        command("board.set_slug", { id: entry.id, slug: "harbourmaster" }),
      ],
    ] as const) {
      const error = refused(doc, board("First"), change);
      expect(error.error?.code, JSON.stringify(change)).toBe(code);
      expect(
        Object.keys(
          refusalOf(error, t, (at) =>
            at.replace(/^body\.commands\[1\]\.payload\./, ""),
          ).fields,
        ),
      ).toEqual([field]);
    }
    // One's own, and one of another scope, are free.
    rules(
      [
        command("variable.rename", { id: coins.id, key: "coins" }),
        command("component.set_key", { id: elara.id, key: "elara" }),
        command("board.set_slug", { id: entry.id, slug: entry.slug }),
        variable("coins", "board"),
      ],
      doc,
    );
    // Until it moves to where another has it.
    const local = variable("coins", "board");
    const error = refused(
      changed(doc, local),
      command("variable.set_scope", {
        id: (local.payload as { id: string }).id,
        scope: "global",
      }),
    );
    expect(error.error?.code).toBe("key_taken");
  });

  // Verifies: FR-PUB-03/AC2
  it("refuse a host function, or a parameter of one, by a name that is none, that another has, or that a built-in has, at its field", async () => {
    const declared = (name: string, ...parameters: string[]): HostFunction => ({
      name,
      parameters: parameters.map((name) => ({ name, type: "string" })),
      returns: "bool",
      pure: true,
    });
    const add = (name: string, ...parameters: string[]) =>
      command("project.add_function", {
        function: declared(name, ...parameters),
      });
    const change = (was: string, name: string) =>
      command("project.change_function", {
        name: was,
        function: declared(name),
      });
    const next = changed(doc, add("has_item", "item"), add("roll_dice"));
    expect(next.project?.functions?.map((f) => f.name)).toEqual([
      "has_item",
      "roll_dice",
    ]);
    // Play runs it.
    await expect(projectDraft(next)).resolves.toBeTruthy();
    for (const [code, field, refusedChange] of [
      ["key_invalid", "name", add("")],
      ["key_invalid", "name", add("has item")],
      ["key_invalid", "name", add("if")],
      ["key_invalid", "name", add("f".repeat(65))],
      ["validation_failed", "name", add("min")],
      ["validation_failed", "name", add("node")],
      ["key_taken", "name", add("has_item")],
      ["key_taken", "name", change("roll_dice", "has_item")],
      ["key_invalid", "parameters[1].name", add("give_item", "item", "")],
      [
        "validation_failed",
        "parameters[1].name",
        add("give_item", "item", "item"),
      ],
    ] as const) {
      const error = refused(next, refusedChange);
      expect(error.error?.code, JSON.stringify(refusedChange)).toBe(code);
      expect(
        Object.keys(
          refusalOf(error, t, (at) =>
            at.replace(/^body\.commands\[0\]\.payload\.function\./, ""),
          ).fields,
        ),
      ).toEqual([field]);
    }
    // One's own name is free, and so is that of one that is gone.
    const after = changed(
      next,
      change("has_item", "has_item"),
      command("project.delete_function", { name: "roll_dice" }),
      change("has_item", "roll_dice"),
    );
    expect(after.project?.functions?.map((f) => f.name)).toEqual(["roll_dice"]);
  });

  // Verifies: FR-PUB-03/AC2
  it("refuse a blank name, at its field, of what is made and of what is renamed", () => {
    const [entry] = doc.boards.values();
    const [folder] = doc.folders.values();
    const type = named(doc.componentTypes, "character");
    const elara = named(doc.components, "elara");
    for (const change of [
      board(""),
      board("  "),
      command("board.rename", { id: entry.id, name: " " }),
      command("folder.create", {
        id: newId("folder"),
        kind: "board",
        name: "",
      }),
      command("folder.rename", { id: folder.id, name: "" }),
      command("component_type.create", {
        id: newId("component_type"),
        name: "",
      }),
      command("component_type.rename", { id: type.id, name: "" }),
      command("attribute.create", {
        id: newId("attribute_def"),
        component_type_id: type.id,
        name: "",
        type: "int",
      }),
      command("attribute.rename", { id: type.attributes[0].id, name: "" }),
      command("component.create", {
        id: newId("component"),
        component_type_id: type.id,
        name: "",
      }),
      command("component.rename", { id: elara.id, name: "" }),
    ]) {
      const { fields } = refusalOf(
        refused(doc, change),
        t,
        payloadField("name"),
      );
      expect(fields, JSON.stringify(change)).toEqual({
        name: "Give it a name.",
      });
    }
  });

  // Verifies: FR-PUB-03/AC2
  it("convert the values of an attribute whose type changes, or give them the new default", async () => {
    const type = named(doc.componentTypes, "character");
    const trust = type.attributes.find((a) => a.key === "trust");
    const retyped = async (p: object) => {
      const next = changed(
        doc,
        command("attribute.retype", { id: trust?.id ?? "", ...p } as never),
      );
      await expect(projectDraft(next)).resolves.toBeTruthy();
      return [...next.components.values()]
        .filter((c) => c.component_type_id === type.id)
        .map((c) => c.attributes?.[trust?.id ?? ""]);
    };
    const before = [...doc.components.values()]
      .filter((c) => c.component_type_id === type.id)
      .map((c) => c.attributes?.[trust?.id ?? ""]);
    expect(before.length).toBeGreaterThan(1);
    expect(await retyped({ type: "string" })).toEqual(before.map(String));
    expect(await retyped({ type: "string", conversion: "reset" })).toEqual(
      before.map(() => ""),
    );
    expect(
      await retyped({
        type: "enum",
        options: ["low", "high"],
        default: "high",
      }),
    ).toEqual(before.map(() => "high"));
  });

  // Verifies: FR-PUB-03/AC2
  it("refuse the deletion of a folder that holds something, and of a type that has components", () => {
    const folder = [...doc.folders.values()].find((f) => f.name === "Quest");
    const inFolder = [...doc.variables.values()].filter(
      (v) => v.folder_id === folder?.id,
    );
    const remove = command("folder.delete", { id: folder?.id ?? "" });
    const error = refused(doc, remove);
    expect(error.status).toBe(409);
    expect(error.error?.code).toBe("folder_not_empty");
    expect(refusalOf(error, t).message).toMatch(/still holds/);
    // What a batch moves out of it first no longer counts, as Organise does.
    expect(
      changed(
        doc,
        ...inFolder.map((v) =>
          command("variable.delete", { id: v.id, force: true }),
        ),
        remove,
      ).folders.has(folder?.id ?? ""),
    ).toBe(false);

    const type = named(doc.componentTypes, "character");
    const typeGoes = command("component_type.delete", { id: type.id });
    expect(refused(doc, typeGoes).error?.code).toBe("component_type_in_use");
    const its = [...doc.components.values()].filter(
      (c) => c.component_type_id === type.id,
    );
    expect(
      changed(
        doc,
        ...its.map((c) =>
          command("component.delete", { id: c.id, force: true }),
        ),
        typeGoes,
      ).componentTypes.has(type.id),
    ).toBe(false);
  });

  // Verifies: FR-PUB-03/AC2
  it("refuse the deletion of a variable or a component that something uses, with its uses, unless it is forced", () => {
    const hasOil = named(doc.variables, "has_oil");
    const mira = named(doc.components, "mira");
    for (const [type, target, code, uses] of [
      ["variable.delete", hasOil.id, "variable_in_use", ["read", "write"]],
      ["component.delete", mira.id, "component_in_use", ["speaker"]],
    ] as const) {
      const details = refused(doc, command(type, { id: target })).error;
      expect(details?.code).toBe(code);
      const { usage_count, counts, usages } = (details?.details ?? {}) as {
        usage_count: number;
        counts: Record<string, number>;
        usages: { use: string; site: string }[];
      };
      for (const use of uses) {
        expect(counts[use], `${type} ${use}`).toBeGreaterThan(0);
      }
      expect(usages).toHaveLength(usage_count);
      expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(
        usage_count,
      );
      const forced = changed(doc, command(type, { id: target, force: true }));
      expect(forced.variables.has(target)).toBe(false);
      expect(forced.components.has(target)).toBe(false);
    }
    // One that nothing uses goes.
    const lone = command("variable.create", {
      id: newId("variable"),
      scope: "global",
      key: "lone",
      type: "int",
    });
    const { id: loneId } = lone.payload as { id: string };
    const next = changed(doc, lone, command("variable.delete", { id: loneId }));
    expect(next.variables.has(loneId)).toBe(false);
  });

  it("refuse options that name one twice, and a text too long for its type", () => {
    const type = named(doc.componentTypes, "character");
    const attribute = (p: object) =>
      command("attribute.create", {
        id: newId("attribute_def"),
        component_type_id: type.id,
        name: "Rank",
        ...p,
      } as never);
    for (const [field, p] of [
      ["options", { type: "enum", options: ["a", "b", "a"] }],
      ["options", { type: "enum", options: ["a".repeat(101)] }],
      ["default", { type: "string", default: "é".repeat(4097) }],
    ] as const) {
      const errors = refused(doc, attribute(p)).error?.details?.errors;
      expect(errors).toMatchObject([
        { location: `body.commands[0].payload.${field}` },
      ]);
    }
    rules([attribute({ type: "text", default: "é".repeat(4097) })], doc);
  });

  it("leave every other change as it is, as each of the sample's nodes", () => {
    const [node] = doc.nodes.values();
    const change = command("node.move" as never, { id: node.id } as never);
    expect(rules([change], doc)).toEqual([change]);
  });
});

describe("the conversion of a value", () => {
  it("is the server's (value.Convert)", () => {
    for (const [value, from, to, becomes] of [
      [true, "bool", "int", 1],
      [false, "bool", "string", "false"],
      [1, "int", "bool", true],
      [2, "int", "bool", undefined],
      [2.9, "float", "int", 2],
      [-2.9, "float", "int", -2],
      [1e300, "float", "int", undefined],
      [3, "int", "string", "3"],
      [3, "float", "text", "3.0"],
      ["3", "string", "int", 3],
      [" 3", "string", "int", undefined],
      ["3.5", "string", "int", undefined],
      ["3.5", "string", "float", 3.5],
      [".5", "string", "float", undefined],
      ["true", "text", "bool", true],
      ["yes", "text", "bool", undefined],
      ["calm", "string", "enum", "calm"],
      ["wild", "string", "enum", undefined],
      ["é".repeat(4097), "text", "string", undefined],
    ] as const) {
      expect(converted(value, from, to, ["calm"]), `${value} to ${to}`).toBe(
        becomes,
      );
    }
  });
});
