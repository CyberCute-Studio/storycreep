// The JSON Schemas' reference (PRD FR-PUB-06 AC1), which the build
// generates from the schemas that the server generates from its Go types,
// schema/<family>/v<version>/*.schema.json, which CI holds to the types
// (plan item 41): a page of each version of each family, as the published
// format's version 1, with each file's schema and its definitions, each
// with its JSON; so that the reference cannot drift from the formats.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SiteI18n } from "../i18n.ts";
import { inline, slug } from "./html.ts";
import {
  checkSchema,
  describe,
  type Field,
  fields,
  type Resolve,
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

/** The directory of the schemas, from the repository's root. */
export const SCHEMA_DIR = "schema";

/** The path of the reference's index page under /docs. */
export const SCHEMAS_PAGE = "reference/schemas";

/** A version's directory of a family, as v1. */
const versionRE = /^v[1-9]\d*$/;

/** The suffix of a schema's file. */
const SUFFIX = ".schema.json";

/** A definition of a schema, or the schema's own root, as its page shows it. */
export interface DefinitionView {
  name: string;
  anchor: string;
  description: string;
  /** Its type, unless it is an object of fields. */
  type?: string;
  fields: Field[];
  /** Its JSON, which its page shows beside its table. */
  json: string;
}

/** A file of a family's version, as its page shows it. */
export interface FileView {
  /** The file's name, as board.schema.json. */
  file: string;
  /** Its path in the repository, as schema/published/v1/board.schema.json. */
  source: string;
  anchor: string;
  /** What the file's schema is of, as its title says after the family's name, or else its name. */
  heading: string;
  id: string;
  description: string;
  root: DefinitionView;
  definitions: DefinitionView[];
  /** Its examples, as JSON. */
  examples: string[];
}

/** A version of a family of schemas, with its page. */
export interface FamilyView {
  family: string;
  version: string;
  /** The page's path under /docs. */
  path: string;
  /** The family's title, as its schemas' titles name it. */
  title: string;
  files: FileView[];
}

/** Returns the title of the reference's index page, in the language of i18n. */
export function schemasTitle({ t }: SiteI18n): string {
  return t("site.docs.schemas.title");
}

/** Returns the anchor of a definition of a file. */
function anchorOf(file: string, definition: string): string {
  return `${slug(file.slice(0, -SUFFIX.length))}-${slug(definition)}`;
}

/**
 * Returns a definition, or a schema's root, as its page shows it, with its
 * JSON as written, which may hold more than the schema shown, as a root's
 * description, which the page shows once.
 */
function definitionView(
  name: string,
  anchor: string,
  schema: Schema,
  resolve: Resolve,
  where: string,
  written: Schema = schema,
): DefinitionView {
  checkSchema(written, where);
  const isObject =
    typeof schema === "object" && typeof schema.properties === "object";
  return {
    name,
    anchor,
    description: describe(schema, resolve, where),
    type: isObject ? undefined : typeHTML(schema, resolve, where),
    fields: isObject ? fields(schema, resolve, where) : [],
    json: schemaJSON(written),
  };
}

/** Returns a file of a family's version as its page shows it. */
function fileView(family: string, version: string, file: string): FileView {
  const source = `${SCHEMA_DIR}/${family}/${version}/${file}`;
  const schema = JSON.parse(
    readFileSync(join(__STORYCREEP_REPOSITORY__, source), "utf8"),
  ) as Record<string, unknown>;
  const defs = (schema.$defs ?? {}) as Record<string, Schema>;
  const resolve: Resolve = (ref) => {
    const name = ref.startsWith("#/$defs/")
      ? ref.slice("#/$defs/".length)
      : undefined;
    if (name === undefined || defs[name] === undefined) {
      throw new Error(`${source}: ${ref} names no definition of the file`);
    }
    return { label: name, href: `#${anchorOf(file, name)}` };
  };
  const title = typeof schema.title === "string" ? schema.title : file;
  const colon = title.indexOf(": ");
  const { $defs: _defs, examples, ...root } = schema;
  return {
    file,
    source,
    anchor: slug(file.slice(0, -SUFFIX.length)),
    heading: colon === -1 ? file : title.slice(colon + 2),
    id: typeof schema.$id === "string" ? schema.$id : "",
    description: inline(
      typeof schema.description === "string" ? schema.description : undefined,
    ),
    root: definitionView(
      file,
      anchorOf(file, "root"),
      { ...root, description: undefined },
      resolve,
      source,
      root,
    ),
    definitions: Object.keys(defs)
      .sort()
      .map((name) =>
        definitionView(
          name,
          anchorOf(file, name),
          defs[name],
          resolve,
          `${source}#/$defs/${name}`,
        ),
      ),
    examples: Array.isArray(examples)
      ? examples.map((e) => JSON.stringify(e, null, 2))
      : [],
  };
}

/** The families once schemaFamilies has read them. */
let cached: FamilyView[] | undefined;

/**
 * Returns each version of each family of the repository's schemas, by the
 * family's name and then the version's number: every directory of schema/
 * with a version's directory that holds a file *.schema.json, as the
 * published format's v1. A schema with a part that the reference cannot
 * show fails the build.
 */
export function schemaFamilies(): FamilyView[] {
  if (cached !== undefined) {
    return cached;
  }
  const root = join(__STORYCREEP_REPOSITORY__, SCHEMA_DIR);
  const out: FamilyView[] = [];
  for (const family of readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()) {
    const versions = readdirSync(join(root, family), { withFileTypes: true })
      .filter((e) => e.isDirectory() && versionRE.test(e.name))
      .map((e) => e.name)
      .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    for (const version of versions) {
      const files = readdirSync(join(root, family, version))
        .filter((f) => f.endsWith(SUFFIX))
        .sort();
      if (files.length === 0) {
        continue;
      }
      const views = files.map((f) => fileView(family, version, f));
      // A family's schemas are titled after it, and some after what they are
      // of too: "Storycreep published format, version 1: storycreep.json".
      const first =
        (
          JSON.parse(
            readFileSync(join(root, family, version, files[0]), "utf8"),
          ) as { title?: string }
        ).title ?? family;
      out.push({
        family,
        version,
        path: `${SCHEMAS_PAGE}/${family}/${version}`,
        title: first.split(": ")[0],
        files: views,
      });
    }
  }
  cached = out;
  return out;
}

/** Returns the paths under /docs of the reference's pages: its index and a page of each family's version. */
export function schemaPages(): string[] {
  return [SCHEMAS_PAGE, ...schemaFamilies().map((f) => f.path)];
}

/**
 * Returns the pages of the families' versions, as getStaticPaths returns
 * them, which the route of each language's pages of them returns
 * (pages/docs/reference/schemas/[family]/[version].astro, and pages/cs/'s).
 */
export function familyRoutes(): {
  params: { family: string; version: string };
  props: { family: FamilyView };
}[] {
  return schemaFamilies().map((family) => ({
    params: { family: family.family, version: family.version },
    props: { family },
  }));
}
