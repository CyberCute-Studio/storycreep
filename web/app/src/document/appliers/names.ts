// What the server derives from the name of a board, a component type, an
// attribute, or a component that is made without a slug or a key (package
// slug): the words of the name.

/** The lowercase letters that the server spells in ASCII although Unicode does not decompose them into an ASCII letter and marks (folded, in server/internal/slug/slug.go, which names.test.ts holds this to). */
export const folded: Readonly<Record<string, string>> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  ł: "l",
  đ: "d",
  ð: "d",
  þ: "th",
  ı: "i",
  ħ: "h",
};

/** Returns the words of name, its letters and digits in lowercase ASCII, without their accents, joined by separator, as slug.Base joins them by a hyphen, however long that is, or an empty text for a name without any, as one in a script other than Latin. */
export function asciiWords(name: string, separator: "-" | "_"): string {
  return name
    .normalize("NFKD")
    .replace(/\p{Mn}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, (c) => folded[c] ?? " ")
    .trim()
    .replace(/ +/g, separator);
}
