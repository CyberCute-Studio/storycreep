// A JSON Schema as the references show it (PRD FR-PUB-06): its type, with
// links to the definitions that it refers to, what it allows, and the
// fields of an object, each with its type, whether it is required, and its
// description, a field of an object written in place being listed after
// its own, under its dotted name. The OpenAPI document's schemas
// (openapi.ts) and the published JSON Schemas (schemas.ts) are both shown
// so, and each definition with its JSON too, which holds what its table
// does not show, as the fields of each object of a oneOf, the constraints
// of an array's items, or the fields that an object allows besides its
// own. A keyword that this file does not know, anywhere in a definition,
// fails the build rather than leave out what it says: the generator of the
// schemas or of the OpenAPI document has come to write something that the
// reference must learn to show (AC1).

import { code, inline } from "./html.ts";

/** A JSON Schema, or a part of one. */
export type Schema = { [keyword: string]: unknown } | boolean;

/** Where a reference, a $ref, leads: the name that the reference shows, and its link. */
export interface Target {
  label: string;
  href: string;
}

/** Returns where the $ref of a schema leads, or throws if it leads nowhere that the page shows. */
export type Resolve = (ref: string) => Target;

/** A field of an object, as a row of its table. */
export interface Field {
  /** The field's name, dotted after the fields that it is written in. */
  name: string;
  /** The field's type, as HTML. */
  type: string;
  required: boolean;
  /** The field's description and what it allows, as HTML. */
  description: string;
}

/**
 * The keywords that a schema of the references may have, which this file
 * shows, or which say nothing that a reader needs: $schema, $id, title, and
 * examples, which the page of a JSON Schema shows itself, $defs, whose
 * definitions it shows each, and deprecated and x-deprecation, which the
 * description of a deprecated field starts with (checkDeprecation).
 */
const KEYWORDS = new Set([
  "$schema",
  "$id",
  "$ref",
  "$defs",
  "title",
  "description",
  "examples",
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "enum",
  "const",
  "oneOf",
  "format",
  "minimum",
  "maximum",
  "minLength",
  "maxLength",
  "pattern",
  "minItems",
  "maxItems",
  "minProperties",
  "maxProperties",
  "uniqueItems",
  "default",
  "propertyNames",
  "dependentRequired",
  "contentMediaType",
  "deprecated",
  "x-deprecation",
]);

/** The types of JSON Schema. */
const TYPES = new Set([
  "string",
  "integer",
  "number",
  "boolean",
  "object",
  "array",
  "null",
]);

/**
 * Checks that the description of a deprecated part of the OpenAPI document,
 * an operation, a parameter, or a field, which where names, says first that
 * it is deprecated, as the server writes it (PRD FR-API-05): the reference
 * shows a deprecation by its description alone.
 */
export function checkDeprecation(
  part: { deprecated?: unknown; description?: unknown },
  where: string,
): void {
  if (
    part.deprecated === true &&
    !(
      typeof part.description === "string" &&
      part.description.startsWith("**Deprecated**")
    )
  ) {
    throw new Error(
      `${where}: it is deprecated, and its description does not start with **Deprecated**, so the reference would not show it`,
    );
  }
}

/** Returns the schema as an object of keywords, having checked them; where names it in an error. */
function keywords(schema: Schema, where: string): Record<string, unknown> {
  if (typeof schema === "boolean") {
    return {};
  }
  for (const k of Object.keys(schema)) {
    if (!KEYWORDS.has(k)) {
      throw new Error(
        `${where}: the reference cannot show the JSON Schema keyword ${JSON.stringify(k)}; web/site/src/reference/jsonschema.ts must learn to show it`,
      );
    }
  }
  const types = typesOf(schema);
  for (const t of types) {
    if (!TYPES.has(t)) {
      throw new Error(
        `${where}: ${JSON.stringify(t)} is not a type of JSON Schema`,
      );
    }
  }
  return schema;
}

/**
 * Checks the keywords of every schema of a schema's tree, as keywords checks
 * one: those that its table shows and those that only its JSON shows.
 */
export function checkSchema(schema: Schema, where: string): void {
  if (typeof schema === "boolean") {
    return;
  }
  checkDeprecation(keywords(schema, where), where);
  const maps = ["properties", "$defs"] as const;
  for (const map of maps) {
    const entries = schema[map];
    if (typeof entries === "object" && entries !== null) {
      for (const [name, sub] of Object.entries(entries)) {
        checkSchema(sub as Schema, `${where}/${map}/${name}`);
      }
    }
  }
  for (const k of ["items", "additionalProperties", "propertyNames"]) {
    const sub = schema[k];
    if ((typeof sub === "object" && sub !== null) || typeof sub === "boolean") {
      checkSchema(sub as Schema, `${where}/${k}`);
    }
  }
  if (Array.isArray(schema.oneOf)) {
    schema.oneOf.forEach((sub, i) => {
      checkSchema(sub as Schema, `${where}/oneOf/${i}`);
    });
  }
}

/** Returns a schema as the JSON that its definition's page shows beside its table. */
export function schemaJSON(schema: Schema): string {
  return JSON.stringify(schema, null, 2);
}

/** Returns the types that a schema's type names, none if it names none. */
function typesOf(schema: Record<string, unknown>): string[] {
  const t = schema.type;
  return Array.isArray(t) ? (t as string[]) : typeof t === "string" ? [t] : [];
}

/** Returns a JSON value as code. */
function json(value: unknown): string {
  return code(JSON.stringify(value));
}

/** Reports whether a schema is an object written in place, with fields of its own. */
function isInlineObject(schema: unknown): boolean {
  return (
    typeof schema === "object" &&
    schema !== null &&
    (schema as Record<string, unknown>).$ref === undefined &&
    typeof (schema as Record<string, unknown>).properties === "object"
  );
}

/** Returns the type of a schema, as HTML, with links to the definitions that it refers to. */
export function typeHTML(
  schema: Schema,
  resolve: Resolve,
  where: string,
): string {
  if (schema === true) {
    return "any value";
  }
  if (schema === false) {
    return "nothing";
  }
  const s = keywords(schema, where);
  if (typeof s.$ref === "string") {
    const target = resolve(s.$ref);
    return `<a href="${target.href}">${code(target.label)}</a>`;
  }
  if (Array.isArray(s.oneOf)) {
    return (s.oneOf as Schema[])
      .map((v, i) => typeHTML(v, resolve, `${where}/oneOf/${i}`))
      .join(" or ");
  }
  if (s.const !== undefined) {
    return json(s.const);
  }
  if (Array.isArray(s.enum)) {
    return `one of ${(s.enum as unknown[]).map(json).join(", ")}`;
  }
  const types = typesOf(s);
  if (types.length === 0) {
    return typeof s.properties === "object" ? code("object") : "any value";
  }
  return types
    .map((t) => {
      if (t === "array") {
        return s.items === undefined
          ? code("array")
          : `${code("array")} of ${typeHTML(s.items as Schema, resolve, `${where}/items`)}`;
      }
      if (
        t === "object" &&
        typeof s.additionalProperties === "object" &&
        s.properties === undefined
      ) {
        return `${code("object")} of ${typeHTML(s.additionalProperties as Schema, resolve, `${where}/additionalProperties`)} by key`;
      }
      return code(t);
    })
    .join(" or ");
}

/**
 * Returns a range of a schema's lower and upper bound, as "of 1 to 8
 * characters", "of at least 1 character", or "of at most 8 characters",
 * with the unit, one and many, that agrees with the number before it.
 */
function range(
  lower: unknown,
  upper: unknown,
  unit: { one: string; many: string },
): string | undefined {
  const u = (n: number) => ` ${n === 1 ? unit.one : unit.many}`;
  if (typeof lower === "number" && typeof upper === "number") {
    return lower === upper
      ? `of exactly ${lower}${u(lower)}`
      : `of ${lower} to ${upper}${u(upper)}`;
  }
  if (typeof lower === "number") {
    return `of at least ${lower}${u(lower)}`;
  }
  if (typeof upper === "number") {
    return `of at most ${upper}${u(upper)}`;
  }
  return undefined;
}

/** Returns what a schema allows beyond its type, as HTML phrases. */
export function constraints(
  schema: Schema,
  resolve: Resolve,
  where: string,
): string[] {
  const s = keywords(schema, where);
  const out: string[] = [];
  if (typeof s.format === "string") {
    out.push(`in the format ${code(s.format)}`);
  }
  if (typeof s.contentMediaType === "string") {
    out.push(`of the media type ${code(s.contentMediaType)}`);
  }
  if (typeof s.pattern === "string") {
    out.push(`matching ${code(s.pattern)}`);
  }
  const length = range(s.minLength, s.maxLength, {
    one: "character",
    many: "characters",
  });
  if (length !== undefined) {
    out.push(length);
  }
  const items = range(s.minItems, s.maxItems, { one: "item", many: "items" });
  if (items !== undefined) {
    out.push(items);
  }
  if (s.uniqueItems === true) {
    out.push("each item at most once");
  }
  const keys = range(s.minProperties, s.maxProperties, {
    one: "key",
    many: "keys",
  });
  if (keys !== undefined) {
    out.push(keys);
  }
  if (typeof s.minimum === "number" && typeof s.maximum === "number") {
    out.push(`from ${s.minimum} to ${s.maximum}`);
  } else if (typeof s.minimum === "number") {
    out.push(`at least ${s.minimum}`);
  } else if (typeof s.maximum === "number") {
    out.push(`at most ${s.maximum}`);
  }
  if (s.propertyNames !== undefined) {
    const names = s.propertyNames as Schema;
    const what = [
      typeHTML(names, resolve, `${where}/propertyNames`),
      ...constraints(names, resolve, `${where}/propertyNames`),
    ];
    out.push(`its keys ${what.join(", ")}`);
  }
  if (typeof s.dependentRequired === "object" && s.dependentRequired !== null) {
    for (const [field, needs] of Object.entries(
      s.dependentRequired as Record<string, string[]>,
    )) {
      out.push(`with ${code(field)}, also ${needs.map(code).join(", ")}`);
    }
  }
  if (s.default !== undefined) {
    out.push(`${json(s.default)} by default`);
  }
  return out;
}

/** Returns a schema's description and what it allows, as one HTML sentence or two. */
export function describe(
  schema: Schema,
  resolve: Resolve,
  where: string,
): string {
  const s = keywords(schema, where);
  const text = inline(
    typeof s.description === "string" ? s.description : undefined,
  );
  const allows = constraints(schema, resolve, where);
  if (allows.length === 0) {
    return text;
  }
  const sentence = allows.join("; ");
  return text === ""
    ? `${sentence[0].toUpperCase()}${sentence.slice(1)}.`
    : `${text} <span class="docs-allows">(${sentence})</span>`;
}

/**
 * Returns the fields of an object schema, each object written in place
 * among them followed by its own fields, under prefix: a field of an object
 * of a field a as a.b, of the items of an array a as a[].b, and of the
 * values of an object of values by key a as a.*.b.
 */
export function fields(
  schema: Schema,
  resolve: Resolve,
  where: string,
  prefix = "",
): Field[] {
  const s = keywords(schema, where);
  const properties = (s.properties ?? {}) as Record<string, Schema>;
  const required = new Set((s.required ?? []) as string[]);
  const out: Field[] = [];
  for (const [name, property] of Object.entries(properties)) {
    const at = `${where}/properties/${name}`;
    const full = `${prefix}${name}`;
    out.push({
      name: full,
      type: typeHTML(property, resolve, at),
      required: required.has(name),
      description: describe(property, resolve, at),
    });
    if (typeof property !== "object") {
      continue;
    }
    if (isInlineObject(property)) {
      out.push(...fields(property, resolve, at, `${full}.`));
    } else if (isInlineObject(property.items)) {
      out.push(
        ...fields(
          property.items as Schema,
          resolve,
          `${at}/items`,
          `${full}[].`,
        ),
      );
    } else if (isInlineObject(property.additionalProperties)) {
      out.push(
        ...fields(
          property.additionalProperties as Schema,
          resolve,
          `${at}/additionalProperties`,
          `${full}.*.`,
        ),
      );
    }
  }
  return out;
}

/** Returns the $refs of a schema's tree, each once, in the order that they first appear. */
export function refsOf(schema: unknown): string[] {
  const out = new Set<string>();
  // A map of schemas by name, as properties, whose keys are names rather
  // than keywords, so that a field named $ref is no reference.
  const walk = (node: unknown, isMap = false): void => {
    if (Array.isArray(node)) {
      for (const n of node) {
        walk(n);
      }
      return;
    }
    if (typeof node !== "object" || node === null) {
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      if (isMap) {
        walk(v);
      } else if (k === "$ref" && typeof v === "string") {
        out.add(v);
      } else if (!["examples", "enum", "const", "default"].includes(k)) {
        // The values of examples, enum, const, and default are data.
        walk(v, k === "properties" || k === "$defs");
      }
    }
  };
  walk(schema);
  return [...out];
}
