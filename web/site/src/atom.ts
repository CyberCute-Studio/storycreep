// The schema of the Atom Syndication Format, which the changelog's feeds
// validate against (PRD FR-PUB-09 AC1, plan note N135): RFC 4287's
// Appendix B, its RELAX NG grammar (atom/rfc4287.rng) and the Schematron
// rules that the grammar's annotations hold (atom/rfc4287.sch), which
// libxml2's xmllint checks a document against, compiled to WebAssembly
// (xmllint-wasm), so that the build runs no program of the host's. The
// build's check runs it on each feed that the build writes (check.ts).

import { readFileSync } from "node:fs";
import { validateXML, type XMLValidationResult } from "xmllint-wasm";

/** The name that xmllint gives the document in what it writes. */
const DOCUMENT = "feed.xml";

/** The schema's files, each read once a document is validated. */
const schema = {
  relaxng: new URL("./atom/rfc4287.rng", import.meta.url),
  schematron: new URL("./atom/rfc4287.sch", import.meta.url),
} as const;

/** A schema's language: RELAX NG or Schematron. */
type Language = keyof typeof schema;

const read = new Map<Language, string>();

/** Returns the text of the schema of language. */
function schemaOf(language: Language): string {
  let text = read.get(language);
  if (text === undefined) {
    text = readFileSync(schema[language], "utf8");
    read.set(language, text);
  }
  return text;
}

/**
 * The lines of what xmllint writes that say how a validation went rather
 * than what is wrong: that the document validates, or that it does not.
 */
const verdictRE = new RegExp(`^${DOCUMENT} (?:validates|fails to validate)$`);

/**
 * A line of what xmllint writes of a problem: where it is, as the file and
 * its line, as feed.xml:2:, for a problem of the document's form or of
 * RELAX NG, or as the XPath of the element, then line and the line's
 * number, for a Schematron rule that the element breaks; and the problem.
 */
const problemRE = new RegExp(
  `^(?:${DOCUMENT}:(\\d+):|(/\\S*) line (\\d+):)\\s*(.*)$`,
);

/**
 * A line of what xmllint writes of a problem of RELAX NG that it names no
 * place of, as an element too many in an interleave.
 */
const placelessRE = /^Relax-NG validity error\b/;

/**
 * Returns the problems that xmllint wrote, output, each as "line N: what
 * is wrong", with the element's XPath for a rule of Schematron, or as
 * xmllint wrote it for a problem of RELAX NG that it names no place of. Any
 * other line, as the excerpt of the document that a problem of its form
 * shows below it, is left out, but for a validation that failed with no
 * problem of those forms, whose output is the problem.
 */
function problemsOf(output: string): string[] {
  const lines = output
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !verdictRE.test(l));
  const problems = lines.flatMap((line) => {
    const m = problemRE.exec(line);
    if (m === null) {
      return placelessRE.test(line) ? [line] : [];
    }
    return m[2] === undefined
      ? [`line ${m[1]}: ${m[4]}`]
      : [`line ${m[3]}, ${m[2]}: ${m[4]}`];
  });
  return problems.length > 0 || lines.length === 0
    ? problems
    : [lines.join(" ")];
}

/**
 * Returns the problems that xmllint finds with xml as it validates it
 * against the schema of language, which none of a valid document.
 */
async function validateAgainst(
  xml: string,
  language: Language,
): Promise<string[]> {
  let result: XMLValidationResult;
  try {
    result = await validateXML({
      xml: { fileName: DOCUMENT, contents: xml },
      schema: { fileName: `rfc4287.${language}`, contents: schemaOf(language) },
      // xmllint-wasm names RELAX NG's option and no other but XML
      // Schema's; xmllint's own option names Schematron's.
      extension: "relaxng",
      modifyArguments:
        language === "schematron"
          ? (args) => args.map((a) => (a === "--relaxng" ? "--schematron" : a))
          : undefined,
    });
  } catch (error) {
    // xmllint ended other than with the document valid or not, as on a
    // schema that it cannot read.
    return [`xmllint could not validate it: ${(error as Error).message}`];
  }
  return result.valid ? [] : problemsOf(result.rawOutput);
}

/**
 * Validates xml, an Atom document, against RFC 4287's schema: its RELAX NG
 * grammar, and its Schematron rules, which require an author of each entry,
 * its own or its feed's, and of each entry a link to its alternate or its
 * content. Returns what is wrong, none of a valid document, each problem
 * once, as problemsOf writes it: a document that is not well-formed XML
 * has the problem of its form, which both find.
 */
export async function validateAtom(xml: string): Promise<string[]> {
  const [relaxng, schematron] = await Promise.all([
    validateAgainst(xml, "relaxng"),
    validateAgainst(xml, "schematron"),
  ]);
  return [...new Set([...relaxng, ...schematron])];
}
