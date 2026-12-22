// The REST API's reference (PRD FR-PUB-06), which the build generates from
// the OpenAPI document that the server generates from its routes,
// schema/api/v1/openapi.json, which CI holds to the routes (plan item 7):
// a page of each tag of the document, with each of its operations, their
// parameters, their request bodies, and their responses, and the schemas
// that they refer to, each with its JSON; so that the reference cannot
// drift from the API.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SiteI18n } from "../i18n.ts";
import { code, inline, paragraphs, slug } from "./html.ts";
import {
  checkDeprecation,
  checkSchema,
  describe,
  type Field,
  fields,
  type Resolve,
  refsOf,
  type Schema,
  schemaJSON,
  typeHTML,
} from "./jsonschema.ts";

/**
 * The repository's root directory, which astro.config.ts defines, as the
 * pages that read it are bundled where a path relative to this file would
 * not lead to it.
 */
declare const __STORYCREEP_REPOSITORY__: string;

/** The OpenAPI document, from the repository's root. */
export const OPENAPI_FILE = "schema/api/v1/openapi.json";

/** The path of the reference's index page under /docs. */
export const API_PAGE = "reference/api";

/** The prefix of a schema's anchor on a tag's page. */
const SCHEMA_ANCHOR = "schema-";

/** The HTTP methods of an operation, in the order that a path's are listed. */
const METHODS = [
  "get",
  "put",
  "post",
  "patch",
  "delete",
  "head",
  "options",
] as const;

/**
 * The keys of the parts of the document that the reference shows, or that
 * say nothing that a reader needs, as a scalar parameter's explode, by the
 * part. A part with another key, as a parameter with content instead of a
 * schema, or a path's own parameters, fails the build rather than be left
 * out of the reference (AC1). A deprecated part's description starts with
 * what its deprecated and its x-deprecation say (PRD FR-API-05), which
 * checkDeprecation holds it to.
 */
const KEYS = {
  document: ["openapi", "info", "paths", "components"],
  components: ["schemas"],
  path: METHODS,
  operation: [
    "operationId",
    "summary",
    "description",
    "tags",
    "parameters",
    "requestBody",
    "responses",
    "deprecated",
    "x-deprecation",
  ],
  parameter: [
    "name",
    "in",
    "description",
    "required",
    "schema",
    "explode",
    "deprecated",
    "x-deprecation",
  ],
  body: ["description", "required", "content"],
  response: ["description", "headers", "content"],
  header: ["description", "schema"],
  media: ["schema"],
} as const satisfies Record<string, readonly string[]>;

/** Throws an error that names where if part, a part of the document, is no object or has a key that keys does not have. */
function checkKeys(
  part: unknown,
  keys: readonly string[],
  where: string,
): void {
  if (typeof part !== "object" || part === null || Array.isArray(part)) {
    throw new Error(`${where} is not an object`);
  }
  for (const k of Object.keys(part)) {
    if (!keys.includes(k)) {
      throw new Error(
        `${where}: the reference cannot show ${JSON.stringify(k)}; web/site/src/reference/openapi.ts must learn to show it`,
      );
    }
  }
}

interface Parameter {
  name: string;
  in: string;
  description?: string;
  required?: boolean;
  schema: Schema;
  explode?: boolean;
  deprecated?: boolean;
}

interface Body {
  description?: string;
  required?: boolean;
  content?: Record<string, { schema?: Schema }>;
}

interface Response {
  description?: string;
  headers?: Record<string, { description?: string; schema?: Schema }>;
  content?: Record<string, { schema?: Schema }>;
}

interface Operation {
  operationId: string;
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: Parameter[];
  requestBody?: Body;
  responses?: Record<string, Response>;
  deprecated?: boolean;
}

interface Document {
  paths: Record<string, Partial<Record<(typeof METHODS)[number], Operation>>>;
  components: { schemas: Record<string, Schema> };
}

/**
 * Checks that the document has no part that the reference cannot show, as
 * checkKeys checks each, and that each parameter has a schema, and an
 * explode only of a scalar's, whose form it does not change.
 */
function checkDocument(doc: Document): void {
  checkKeys(doc, KEYS.document, OPENAPI_FILE);
  checkKeys(doc.components, KEYS.components, `${OPENAPI_FILE}: components`);
  for (const [path, item] of Object.entries(doc.paths)) {
    checkKeys(item, KEYS.path, `${OPENAPI_FILE}: ${path}`);
  }
  for (const { method, path, op } of operations(doc)) {
    const where = `${OPENAPI_FILE}: ${method.toUpperCase()} ${path}`;
    checkKeys(op, KEYS.operation, where);
    checkDeprecation(op, where);
    for (const p of op.parameters ?? []) {
      const at = `${where}/parameters/${p.name}`;
      checkKeys(p, KEYS.parameter, at);
      checkDeprecation(p, at);
      const type = typeof p.schema === "object" ? p.schema.type : undefined;
      if (
        p.schema === undefined ||
        (p.explode !== undefined &&
          (typeof type !== "string" || type === "array" || type === "object"))
      ) {
        throw new Error(
          `${at}: the reference shows a parameter only with a schema, and with an explode only of a scalar's, whose form it does not change`,
        );
      }
    }
    const content = (c: Body["content"], at: string) => {
      for (const [type, media] of Object.entries(c ?? {})) {
        checkKeys(media, KEYS.media, `${at}/content/${type}`);
      }
    };
    if (op.requestBody !== undefined) {
      checkKeys(op.requestBody, KEYS.body, `${where}/requestBody`);
      content(op.requestBody.content, `${where}/requestBody`);
    }
    for (const [status, r] of Object.entries(op.responses ?? {})) {
      const at = `${where}/responses/${status}`;
      checkKeys(r, KEYS.response, at);
      content(r.content, at);
      for (const [name, h] of Object.entries(r.headers ?? {})) {
        checkKeys(h, KEYS.header, `${at}/headers/${name}`);
      }
    }
  }
}

/** A parameter of an operation, as a row of its table. */
export interface ParameterRow {
  name: string;
  in: string;
  type: string;
  required: boolean;
  description: string;
}

/** A body, of a request or a response, as the reference shows it. */
export interface BodyView {
  /** Its media types, as code, joined. */
  types: string;
  /** Its schema's type, as HTML, with a link to the schema. */
  schema?: string;
}

/** A response of an operation. */
export interface ResponseView {
  status: string;
  description: string;
  body?: BodyView;
  /** The names of its headers, which the page describes once each. */
  headers: string[];
}

/** An operation, as its tag's page shows it. */
export interface OperationView {
  id: string;
  method: string;
  path: string;
  summary: string;
  description: string;
  parameters: ParameterRow[];
  body?: BodyView & { required: boolean; description: string };
  responses: ResponseView[];
}

/** A schema of the components, as a tag's page shows it. */
export interface SchemaView {
  name: string;
  anchor: string;
  description: string;
  /** Its type, unless it is an object of fields. */
  type?: string;
  fields: Field[];
  /** Its JSON, which the page shows beside its table. */
  json: string;
}

/** A tag of the document, with its page. */
export interface TagView {
  name: string;
  /** The page's path under /docs. */
  path: string;
  operations: OperationView[];
  schemas: SchemaView[];
  /** The headers of its responses, each with its descriptions. */
  headers: { name: string; descriptions: string[] }[];
}

/** Returns the title of the reference's index page, in the language of i18n. */
export function apiTitle({ t }: SiteI18n): string {
  return t("site.docs.api.title");
}

/** Reads the OpenAPI document of the repository. */
function readDocument(): Document {
  return JSON.parse(
    readFileSync(join(__STORYCREEP_REPOSITORY__, OPENAPI_FILE), "utf8"),
  ) as Document;
}

/** Returns the name of the component schema that ref names, or throws if it names none. */
function schemaName(doc: Document, ref: string): string {
  const name = ref.startsWith("#/components/schemas/")
    ? ref.slice("#/components/schemas/".length)
    : undefined;
  if (name === undefined || doc.components.schemas[name] === undefined) {
    throw new Error(`${OPENAPI_FILE}: ${ref} names no schema of the document`);
  }
  return name;
}

/** Returns the operations of the document, by path and then by method, as the document lists them. */
function operations(
  doc: Document,
): { method: string; path: string; op: Operation }[] {
  return Object.entries(doc.paths).flatMap(([path, item]) =>
    METHODS.filter((m) => item[m] !== undefined).map((m) => ({
      method: m,
      path,
      op: item[m] as Operation,
    })),
  );
}

/**
 * Returns the tags of the document, each with its operations and the
 * schemas that they refer to, in the order that the document first names
 * them. An operation without a tag, or with a part of the document that the
 * reference cannot show, fails the build.
 */
export function apiTags(): TagView[] {
  cached ??= tagsOf(readDocument());
  return cached;
}

/** The tags of the repository's document, once apiTags has read them. */
let cached: TagView[] | undefined;

/** Returns the tags of doc, as apiTags does. */
export function tagsOf(doc: Document): TagView[] {
  checkDocument(doc);
  const byTag = new Map<
    string,
    { method: string; path: string; op: Operation }[]
  >();
  for (const o of operations(doc)) {
    const tags = o.op.tags ?? [];
    if (tags.length === 0) {
      throw new Error(
        `${OPENAPI_FILE}: ${o.method.toUpperCase()} ${o.path} has no tag, which the reference lists it under`,
      );
    }
    for (const tag of tags) {
      byTag.set(tag, [...(byTag.get(tag) ?? []), o]);
    }
  }
  const resolve: Resolve = (ref) => {
    const name = schemaName(doc, ref);
    return { label: name, href: `#${SCHEMA_ANCHOR}${slug(name)}` };
  };
  // Two tags whose names give one slug would have one page.
  const paths = new Map<string, string>();
  for (const name of byTag.keys()) {
    const other = paths.get(slug(name));
    if (other !== undefined) {
      throw new Error(
        `${OPENAPI_FILE}: the tags ${JSON.stringify(other)} and ${JSON.stringify(name)} would have one page`,
      );
    }
    paths.set(slug(name), name);
  }
  return [...byTag].map(([name, ops]) => {
    const views = ops.map(({ method, path, op }) =>
      operationView(method, path, op, resolve),
    );
    // The schemas that the tag's operations refer to, and those that these
    // refer to in turn, each once.
    const reached: string[] = [];
    const queue = ops.flatMap(({ op }) =>
      schemasOf(op).flatMap((s) => refsOf(s).map((r) => schemaName(doc, r))),
    );
    while (queue.length > 0) {
      const next = queue.shift() as string;
      if (!reached.includes(next)) {
        reached.push(next);
        queue.push(
          ...refsOf(doc.components.schemas[next]).map((r) =>
            schemaName(doc, r),
          ),
        );
      }
    }
    const headers = new Map<string, string[]>();
    for (const { op } of ops) {
      for (const response of Object.values(op.responses ?? {})) {
        for (const [header, h] of Object.entries(response.headers ?? {})) {
          const text = inline(
            h.description ??
              (typeof h.schema === "object"
                ? (h.schema.description as string)
                : undefined),
          );
          const known = headers.get(header) ?? [];
          if (text !== "" && !known.includes(text)) {
            known.push(text);
          }
          headers.set(header, known);
        }
      }
    }
    return {
      name,
      path: `${API_PAGE}/${slug(name)}`,
      operations: views,
      schemas: reached.sort().map((s) => schemaView(doc, s, resolve)),
      headers: [...headers]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([n, d]) => ({ name: n, descriptions: d })),
    };
  });
}

/**
 * Returns the schemas of an operation: its parameters', its request's
 * bodies', and its responses' bodies' and headers', whose maps are of names
 * and statuses, as default, rather than of a schema's keywords.
 */
function schemasOf(op: Operation): Schema[] {
  const bodies = (content: Record<string, { schema?: Schema }> | undefined) =>
    Object.values(content ?? {}).flatMap((c) =>
      c.schema === undefined ? [] : [c.schema],
    );
  return [
    ...(op.parameters ?? []).map((p) => p.schema),
    ...bodies(op.requestBody?.content),
    ...Object.values(op.responses ?? {}).flatMap((r) => [
      ...bodies(r.content),
      ...Object.values(r.headers ?? {}).flatMap((h) =>
        h.schema === undefined ? [] : [h.schema],
      ),
    ]),
  ];
}

/** Returns the body of a request or a response, as the reference shows it. */
function bodyView(
  content: Record<string, { schema?: Schema }> | undefined,
  resolve: Resolve,
  where: string,
): BodyView | undefined {
  const entries = Object.entries(content ?? {});
  if (entries.length === 0) {
    return undefined;
  }
  const schemas = new Set(
    entries.map(([, c]) => JSON.stringify(c.schema ?? null)),
  );
  const first = entries[0][1].schema;
  return {
    types: entries.map(([type]) => code(type)).join(", "),
    // Bodies of several media types, as an image's, share one schema.
    schema:
      first === undefined || schemas.size > 1
        ? undefined
        : [
            typeHTML(first, resolve, `${where}/schema`),
            describe(first, resolve, `${where}/schema`),
          ]
            .filter((s) => s !== "")
            .join(": "),
  };
}

/**
 * Reports whether a schema, or a schema of its tree that no $ref leads to,
 * is an object with fields, which the reference shows only as a schema of
 * the components, in a table of its fields.
 */
function hasFields(schema: Schema): boolean {
  if (typeof schema !== "object") {
    return false;
  }
  if (typeof schema.properties === "object" && schema.properties !== null) {
    return true;
  }
  const subs = [
    schema.items,
    schema.additionalProperties,
    schema.propertyNames,
    ...(Array.isArray(schema.oneOf) ? schema.oneOf : []),
  ];
  return subs.some(
    (s) => typeof s === "object" && s !== null && hasFields(s as Schema),
  );
}

/** Returns an operation as its tag's page shows it. */
function operationView(
  method: string,
  path: string,
  op: Operation,
  resolve: Resolve,
): OperationView {
  const where = `${OPENAPI_FILE}: ${method.toUpperCase()} ${path}`;
  for (const s of schemasOf(op)) {
    checkSchema(s, where);
    // An operation's page shows its parameters', bodies', and headers'
    // schemas by their types, which would leave such an object's fields
    // out.
    if (hasFields(s)) {
      throw new Error(
        `${where}: the reference shows an object with fields only as a schema of the components, which an operation refers to with $ref; web/site/src/reference/openapi.ts must learn to show one written in the operation`,
      );
    }
  }
  const body =
    op.requestBody === undefined
      ? undefined
      : bodyView(op.requestBody.content, resolve, `${where}/requestBody`);
  return {
    id: op.operationId,
    method: method.toUpperCase(),
    path,
    summary: op.summary ?? op.operationId,
    description: paragraphs(op.description),
    parameters: (op.parameters ?? []).map((p) => ({
      name: p.name,
      in: p.in,
      type: typeHTML(p.schema, resolve, `${where}/parameters/${p.name}`),
      required: p.required === true,
      description: describe(
        // The parameter's description, which its schema's repeats.
        typeof p.schema === "object"
          ? { ...p.schema, description: p.description ?? p.schema.description }
          : p.schema,
        resolve,
        `${where}/parameters/${p.name}`,
      ),
    })),
    body:
      op.requestBody === undefined || body === undefined
        ? undefined
        : {
            ...body,
            required: op.requestBody.required === true,
            description: inline(op.requestBody.description),
          },
    responses: Object.entries(op.responses ?? {}).map(([status, r]) => ({
      status,
      description: inline(r.description),
      body: bodyView(r.content, resolve, `${where}/responses/${status}`),
      headers: Object.keys(r.headers ?? {}).sort(),
    })),
  };
}

/** Returns a schema of the components as a tag's page shows it. */
function schemaView(doc: Document, name: string, resolve: Resolve): SchemaView {
  const schema = doc.components.schemas[name];
  const where = `${OPENAPI_FILE}: #/components/schemas/${name}`;
  checkSchema(schema, where);
  const isObject =
    typeof schema === "object" && typeof schema.properties === "object";
  return {
    name,
    anchor: `${SCHEMA_ANCHOR}${slug(name)}`,
    description: describe(schema, resolve, where),
    type: isObject ? undefined : typeHTML(schema, resolve, where),
    fields: isObject ? fields(schema, resolve, where) : [],
    json: schemaJSON(schema),
  };
}

/** Returns the paths under /docs of the reference's pages: its index and a page of each tag. */
export function apiPages(): string[] {
  return [API_PAGE, ...apiTags().map((tag) => tag.path)];
}

/**
 * Returns the pages of the tags, as getStaticPaths returns them, which the
 * route of each language's pages of them returns
 * (pages/docs/reference/api/[tag].astro, and pages/cs/'s).
 */
export function tagRoutes(): {
  params: { tag: string };
  props: { tag: TagView };
}[] {
  return apiTags().map((tag) => ({
    params: { tag: tag.path.split("/").pop() as string },
    props: { tag },
  }));
}

/** Returns the method and the path of an operation as HTML. */
export function signature(op: OperationView): string {
  return `${code(op.method)} ${code(op.path)}`;
}
