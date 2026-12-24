import type { HostFunction } from "@storycreep/shared/api";
import { describe, expect, it } from "vitest";
import { mergeFunction } from "./changes";

// What a change of a host function becomes over another member's change of
// it (PRD §7.10 item 1, plan note N150): every way that each field may have
// changed on either side.

const was: HostFunction = {
  name: "roll",
  description: "Rolls a die.",
  parameters: [{ name: "sides", type: "int" }],
  returns: "int",
  pure: false,
};

/** Two other values of each field that two members may both change, undefined for a description that they remove. */
const others = {
  description: ["Rolls dice.", undefined],
  parameters: [
    [],
    [
      { name: "sides", type: "int" },
      { name: "count", type: "int" },
    ],
  ],
  returns: ["float", "string"],
} as const;

/** Returns was with the fields of to, without those that are undefined. */
function changed(to: Record<string, unknown>): HostFunction {
  return Object.fromEntries(
    Object.entries({ ...was, ...to }).filter(([, v]) => v !== undefined),
  ) as unknown as HostFunction;
}

describe("a change of a function made over another member's", () => {
  it("is as the user left each field that they changed, and as the other did any else, and names each that both changed", () => {
    for (const [field, [x, y]] of Object.entries(others)) {
      const had = was[field as keyof HostFunction];
      for (const mine of [had, x, y]) {
        for (const theirs of [had, x, y]) {
          const { function: merged, overlaps } = mergeFunction(
            was,
            changed({ [field]: mine }),
            changed({ [field]: theirs }),
          );
          expect(merged).toEqual(
            changed({ [field]: mine === had ? theirs : mine }),
          );
          expect(overlaps).toEqual(
            mine !== had && theirs !== had && mine !== theirs
              ? [{ field, mine, theirs }]
              : [],
          );
        }
      }
    }
  });

  it("has the changes of both where they changed other fields, the new name too", () => {
    expect(
      mergeFunction(
        was,
        changed({ name: "roll_dice", returns: "float" }),
        changed({ pure: true, description: undefined }),
      ),
    ).toEqual({
      function: {
        name: "roll_dice",
        parameters: was.parameters,
        returns: "float",
        pure: true,
      },
      overlaps: [],
    });
  });

  it("is as the user left a field that they saved before without an answer, whether that save applied or not, and names one that another changed since", () => {
    const [x, y] = others.returns;
    for (const mine of [was.returns, x, y]) {
      for (const theirs of [was.returns, x, y]) {
        const { function: merged, overlaps } = mergeFunction(
          was,
          changed({ returns: mine }),
          changed({ returns: theirs, pure: true }),
          [changed({ returns: x })],
        );
        // What another member alone changed is theirs, though the save
        // without an answer had it as it was.
        expect(merged).toEqual(changed({ returns: mine, pure: true }));
        // Only y is neither what the function was nor what the user saved.
        expect(overlaps).toEqual(
          theirs === y && mine !== y
            ? [{ field: "returns", mine, theirs }]
            : [],
        );
      }
    }
  });

  it("takes parameters of another order for other parameters", () => {
    const [, two] = others.parameters;
    const from = changed({ parameters: two });
    const turned = changed({ parameters: [...two].reverse() });
    expect(
      mergeFunction(from, turned, changed({ parameters: [] })).overlaps,
    ).toEqual([{ field: "parameters", mine: turned.parameters, theirs: [] }]);
  });
});
