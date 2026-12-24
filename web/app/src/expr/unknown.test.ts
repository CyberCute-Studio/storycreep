import type { Context } from "@storycreep/shared/expr/compile";
import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import { functions, harbourScope, ids } from "./testdata";
import { unknownOf } from "./unknown";

// The variable that an unknown name of a source would be (PRD FR-EXPR-01,
// plan note N74): its key, the scope that it is written in, and the type
// that its place suggests, which the editor offers to create it with.

const scope = harbourScope();

/** Returns what the unknown name of source, of context, would be. */
function unknown(source: string, context: Context = "condition") {
  return unknownOf(analyze(source, context, scope), scope);
}

describe("an unknown name's variable", () => {
  it("is of the type of a literal that it is compared with, assigned, or added to, and a bool alone or of and, or, and not", () => {
    expect(unknown("met_mira")).toEqual({ key: "met_mira", type: "bool" });
    expect(unknown("not met_mira")?.type).toBe("bool");
    expect(unknown("gold > 1 and met_mira")?.type).toBe("bool");
    expect(unknown('mood == "calm"')?.type).toBe("string");
    expect(unknown("drift < 0.5")?.type).toBe("float");
    expect(unknown("drift = 2", "script")?.type).toBe("int");
    expect(unknown('motto += "!"', "script")?.type).toBe("string");
    expect(unknown("board.seen")).toEqual({
      key: "seen",
      scope: "board",
      type: "bool",
    });
  });

  it("is a float where a float is its value, or arithmetic's other operand, a minus before it too, and else an int", () => {
    expect(unknown("drift = -0.5", "script")?.type).toBe("float");
    expect(unknown("drift = -2", "script")?.type).toBe("int");
    expect(unknown("drift += 0.5", "script")?.type).toBe("float");
    expect(unknown("drift -= 1", "script")?.type).toBe("int");
    expect(unknown("drift * 1.5 > 2")?.type).toBe("float");
    expect(unknown("drift * 2 > 2")?.type).toBe("int");
    expect(unknown("drift > -1.5")?.type).toBe("float");
    // Of a minus before it, or an argument of a function of numbers, the
    // number of the place of what it is within, or of the others.
    expect(unknown("-drift > 2.5")?.type).toBe("float");
    expect(unknown("-drift > 2")?.type).toBe("int");
    expect(unknown("abs(drift) > 1.5")?.type).toBe("float");
    expect(unknown("min(drift, 2.5) > 1")?.type).toBe("float");
    expect(unknown("clamp(drift, 0, 5) > 1")?.type).toBe("int");
    expect(unknown("global.trust = -abs(drift)", "script")?.type).toBe("float");
    expect(unknown("trust = abs(drift)", "script")?.type).toBe("int");
    expect(unknown("global.trust = abs(drift)", "script")?.type).toBe("float");
    // Of arithmetic, as of a minus, and of a function that rounds.
    expect(unknown("drift * 2 == 3.5")?.type).toBe("float");
    expect(unknown("drift + 1 > 2.5")?.type).toBe("float");
    expect(unknown("drift % 2 > 2.5")?.type).toBe("int");
    expect(unknown("round(drift) > 1")?.type).toBe("float");
  });

  it("is none where no variable may be, of a node's place or an enum's value", () => {
    expect(unknown("visited(drift)")).toBeUndefined();
    expect(unknown("visits(drift) > 1")).toBeUndefined();
    expect(unknown("elara.mood = tone", "script")).toBeUndefined();
    expect(unknown(`drift == node("${ids.quay}")`)).toBeUndefined();
    // An enum compared, which a string may be.
    expect(unknown("elara.mood == tone")?.type).toBe("string");
  });

  it("is of the type of what a host function of the project takes or gives", () => {
    const hosts = harbourScope(ids.harbour, { functions });
    const type = (source: string, context: Context = "condition") =>
      unknownOf(analyze(source, context, hosts), hosts)?.type;
    expect(type("has_item(wanted)")).toBe("string");
    expect(type('gold = give_item("coin", many)', "script")).toBe("int");
    expect(type("late < hour()")).toBe("float");
    expect(type('given = has_item("rope")', "script")).toBe("bool");
  });

  it("is of the type of a function that the project declares by a later built-in's name, rather than of the built-in's", () => {
    // len stands for such a built-in: the language has it, and the project
    // declares a function of its name, which its expressions call.
    const own = harbourScope(ids.harbour, {
      functions: [
        {
          name: "len",
          parameters: [{ name: "sail", type: "bool" }],
          returns: "string",
          pure: true,
        },
      ],
    });
    const type = (source: string, context: Context = "condition") =>
      unknownOf(analyze(source, context, own), own)?.type;
    expect(type('len(hoisted) == "full"')).toBe("bool");
    expect(type("size = len(true)", "script")).toBe("string");
  });

  it("is of the type of a name of the board that it is assigned to, compared with, or added to, as the checker resolves the name", () => {
    // keeper is a string; trust, a bare key, the board's whole number, and
    // global.trust a float; elara.trust a whole number of the component.
    expect(unknown("keeper = greeting", "script")?.type).toBe("string");
    expect(unknown("keeper += greeting", "script")?.type).toBe("string");
    expect(unknown("global.trust = drift", "script")?.type).toBe("float");
    expect(unknown("trust *= drift", "script")?.type).toBe("int");
    expect(unknown("greeting = keeper", "script")?.type).toBe("string");
    expect(unknown("mood == keeper")?.type).toBe("string");
    expect(unknown("met_elara or seen")?.type).toBe("bool");
    expect(unknown("drift < global.trust")?.type).toBe("float");
    expect(unknown("elara.trust > drift")?.type).toBe("int");
    // An enum, which an expression reads as a string.
    expect(unknown("elara.mood == tone")?.type).toBe("string");
    // What is made of them: a + of a string, arithmetic, a comparison, and
    // a function's result.
    expect(unknown('title = keeper + "!"', "script")?.type).toBe("string");
    expect(unknown("ratio = trust * 1.5", "script")?.type).toBe("float");
    expect(unknown("ratio = trust % 2", "script")?.type).toBe("int");
    expect(unknown("calm = trust > 2", "script")?.type).toBe("bool");
    expect(unknown("size = len(keeper)", "script")?.type).toBe("int");
    expect(unknown("low = min(trust, 0.5)", "script")?.type).toBe("float");
    // Without the scope, a name says nothing of its type.
    expect(unknownOf(analyze("keeper = greeting", "script", scope))?.type).toBe(
      "int",
    );
  });
});
