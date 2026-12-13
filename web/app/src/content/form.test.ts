import { describe, expect, it } from "vitest";
import { keptOf, trimmedOf } from "./form";

describe("what a form saves of a text", () => {
  it.each([
    // What the field holds, the value before it, whether the field is of
    // several lines, and what is saved of it.
    ["Harbourtown", "Harbour\ntown", false, "Harbour\ntown"],
    ["Harbourtown", "Harbour\r\ntown", false, "Harbour\r\ntown"],
    ["Where\nit starts", "Where\r\nit starts", true, "Where\r\nit starts"],
    ["Where\nit starts", "Where\rit starts", true, "Where\rit starts"],
    // Lines that the user joined, and any other change, are theirs.
    ["Whereit starts", "Where\nit starts", true, "Whereit starts"],
    ["Harbour", "Harbour\ntown", false, "Harbour"],
    ["", "Harbour", false, ""],
  ])(
    "is the value before where %j is what the field shows of %j, and else the text",
    (text, was, lines, saved) => {
      expect(keptOf(text, was, lines)).toBe(saved);
    },
  );

  it("is without the white space around it, where the server keeps it so, unless the user left it as it was", () => {
    expect(trimmedOf(" Harbour ", " Harbour ")).toBe(" Harbour ");
    expect(trimmedOf(" Harbour  ", " Harbour ")).toBe("Harbour");
    expect(trimmedOf("Harbour", " Harbour ")).toBe("Harbour");
  });
});
