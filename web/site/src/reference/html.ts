// HTML of the references that the build generates (PRD FR-PUB-06): text
// escaped as HTML, and the descriptions of the OpenAPI document and the
// JSON Schemas, which are plain text with code in backticks and strong text
// in double asterisks, as Markdown writes them.

/**
 * Returns text escaped as HTML for an element's content alone, its quotes
 * as they are, so that a definition's JSON, which has many, stays small.
 */
export function escapeText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** Returns text escaped as HTML, for an element's content or an attribute's value. */
export function escapeHTML(text: string): string {
  return escapeText(text).replaceAll('"', "&quot;");
}

/** Returns text as code, escaped. */
export function code(text: string): string {
  return `<code>${escapeHTML(text)}</code>`;
}

/**
 * Returns a description as HTML of one line: escaped, with `code` as code
 * and **text** as strong text, and its line breaks as spaces.
 */
export function inline(text: string | undefined): string {
  if (text === undefined) {
    return "";
  }
  return escapeHTML(text.replace(/\s*\n\s*/g, " ").trim())
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

/** Returns a description as HTML paragraphs, one of each part that a blank line separates. */
export function paragraphs(text: string | undefined): string {
  if (text === undefined || text.trim() === "") {
    return "";
  }
  return text
    .split(/\n\s*\n/)
    .map((p) => `<p>${inline(p)}</p>`)
    .join("\n");
}

/** Returns name as the id of an element: lower case, of letters, digits, and hyphens. */
export function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
