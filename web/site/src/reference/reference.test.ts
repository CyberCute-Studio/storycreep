// The references that the build generates (PRD FR-PUB-06 AC1): a schema is
// shown with its type, what it allows, its fields, and its JSON, and a
// keyword that the reference cannot show, anywhere in it, or a reference
// that leads nowhere, fails the build rather than leave what it says out. build.test.ts checks the
// references of the repository's own schemas and OpenAPI document.

import { describe, expect, test } from "vitest";
import { inline } from "./html";
import {
  checkSchema,
  constraints,
  fields,
  type Resolve,
  refsOf,
  typeHTML,
} from "./jsonschema";
import { tagsOf } from "./openapi";

const resolve: Resolve = (ref) => ({
  label: ref.split("/").pop() as string,
  href: `#${ref.split("/").pop()}`,
});

describe("a schema of a reference", () => {
  // Verifies: FR-PUB-06/AC1
  test("fails on a keyword that the reference cannot show", () => {
    expect(() =>
      typeHTML({ type: "string", if: { const: "a" } }, resolve, "x.json"),
    ).toThrow(/x.json: the reference cannot show the JSON Schema keyword "if"/);
    expect(() => typeHTML({ type: "decimal" }, resolve, "x.json")).toThrow(
      /"decimal" is not a type of JSON Schema/,
    );
    // Anywhere in a definition, as in a field of an object of a oneOf,
    // which only the definition's JSON shows.
    expect(() =>
      checkSchema(
        {
          oneOf: [
            { $ref: "#/$defs/A" },
            {
              type: "object",
              properties: { a: { type: "array", items: { not: {} } } },
            },
          ],
        },
        "x.json",
      ),
    ).toThrow(
      /x.json\/oneOf\/1\/properties\/a\/items: the reference cannot show the JSON Schema keyword "not"/,
    );
  });

  test("shows its type, with links to the definitions that it refers to", () => {
    expect(typeHTML({ $ref: "#/$defs/Node" }, resolve, "x")).toBe(
      '<a href="#Node"><code>Node</code></a>',
    );
    expect(
      typeHTML(
        { type: "array", items: { $ref: "#/$defs/Node" } },
        resolve,
        "x",
      ),
    ).toBe('<code>array</code> of <a href="#Node"><code>Node</code></a>');
    expect(typeHTML({ type: ["string", "null"] }, resolve, "x")).toBe(
      "<code>string</code> or <code>null</code>",
    );
    expect(typeHTML({ enum: ["a", "b"] }, resolve, "x")).toBe(
      "one of <code>&quot;a&quot;</code>, <code>&quot;b&quot;</code>",
    );
    expect(
      typeHTML(
        { type: "object", additionalProperties: { type: "integer" } },
        resolve,
        "x",
      ),
    ).toBe("<code>object</code> of <code>integer</code> by key");
  });

  test("lists the fields of an object, those of an object written in place after it", () => {
    const rows = fields(
      {
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "string", description: "The `id`", maxLength: 64 },
          position: {
            type: "object",
            properties: { x: { type: "number", minimum: 0 } },
          },
          tags: {
            type: "array",
            items: { type: "object", properties: { name: { type: "string" } } },
          },
        },
      },
      resolve,
      "x",
    );
    expect(rows.map((r) => [r.name, r.required])).toEqual([
      ["id", true],
      ["position", false],
      ["position.x", false],
      ["tags", false],
      ["tags[].name", false],
    ]);
    expect(rows[0].description).toBe(
      'The <code>id</code> <span class="docs-allows">(of at most 64 characters)</span>',
    );
    expect(rows[2].description).toBe("At least 0.");
  });

  test("writes a bound's unit as one of it or many", () => {
    expect(constraints({ minLength: 1 }, resolve, "x")).toEqual([
      "of at least 1 character",
    ]);
    expect(constraints({ minLength: 1, maxLength: 1 }, resolve, "x")).toEqual([
      "of exactly 1 character",
    ]);
    expect(constraints({ minLength: 1, maxLength: 8 }, resolve, "x")).toEqual([
      "of 1 to 8 characters",
    ]);
    expect(constraints({ minItems: 0, maxItems: 1 }, resolve, "x")).toEqual([
      "of 0 to 1 item",
    ]);
    expect(constraints({ maxItems: 2 }, resolve, "x")).toEqual([
      "of at most 2 items",
    ]);
    expect(constraints({ maxProperties: 256 }, resolve, "x")).toEqual([
      "of at most 256 keys",
    ]);
    expect(
      constraints({ maxItems: 4, uniqueItems: true }, resolve, "x"),
    ).toEqual(["of at most 4 items", "each item at most once"]);
  });

  test("names each definition that it refers to once, and no field named $ref", () => {
    expect(
      refsOf({
        properties: {
          a: { $ref: "#/$defs/A" },
          $ref: { type: "string" },
          default: { $ref: "#/$defs/B" },
        },
        oneOf: [{ $ref: "#/$defs/A" }],
        examples: [{ $ref: "#/$defs/C" }],
      }),
    ).toEqual(["#/$defs/A", "#/$defs/B"]);
  });

  test("writes a description's code and strong text, and escapes the rest", () => {
    expect(inline("Send `<token>` **now**,\nor <never>")).toBe(
      "Send <code>&lt;token&gt;</code> <strong>now</strong>, or &lt;never&gt;",
    );
  });
});

describe("the REST API's reference", () => {
  const doc = {
    paths: {
      "/api/v1/things/{id}": {
        get: {
          operationId: "getThing",
          summary: "Get a thing",
          tags: ["Things"],
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          responses: {
            "200": {
              description: "OK",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/Thing" },
                },
              },
              headers: { "RateLimit-Limit": { schema: { type: "integer" } } },
            },
            default: {
              description: "Error",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/Error" },
                },
              },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        Thing: {
          type: "object",
          properties: { part: { $ref: "#/components/schemas/Part" } },
        },
        Part: { type: "string" },
        Error: { type: "object", properties: { code: { type: "string" } } },
      },
    },
  };

  // Verifies: FR-PUB-06/AC1
  test("shows each tag's operations and every schema that they reach", () => {
    const [tag] = tagsOf(doc as Parameters<typeof tagsOf>[0]);
    expect(tag.name).toBe("Things");
    expect(tag.path).toBe("reference/api/things");
    expect(tag.operations.map((o) => [o.id, o.method, o.path])).toEqual([
      ["getThing", "GET", "/api/v1/things/{id}"],
    ]);
    expect(tag.operations[0].responses.map((r) => r.status)).toEqual([
      "200",
      "default",
    ]);
    expect(tag.schemas.map((s) => s.name)).toEqual(["Error", "Part", "Thing"]);
    // Each with its JSON, which holds what its table does not show.
    expect(tag.schemas[2].json).toBe(
      JSON.stringify(doc.components.schemas.Thing, null, 2),
    );
    expect(tag.headers.map((h) => h.name)).toEqual(["RateLimit-Limit"]);
  });

  // Verifies: FR-API-05/AC1, FR-PUB-06/AC1
  test("shows a deprecated operation, parameter, and field as deprecated, and the headers that say so", () => {
    const changed = structuredClone(doc);
    const deprecation = (instead: string) => ({
      deprecated: true,
      description: `**Deprecated** since 0.3.0, and supported until 2027-10-01. ${instead}`,
      "x-deprecation": {
        since: "0.3.0",
        date: "2027-03-01",
        sunset: "2027-10-01",
      },
    });
    const get = changed.paths["/api/v1/things/{id}"].get;
    Object.assign(get, deprecation("Use `GET /api/v1/items`.\n\nReads it."));
    Object.assign(get.parameters[0], deprecation("Leave it out."));
    Object.assign(get.responses["200"].headers, {
      Sunset: { schema: { type: "string", description: "The day" } },
    });
    Object.assign(
      changed.components.schemas.Thing.properties.part,
      deprecation("Read `parts`."),
    );
    const [tag] = tagsOf(changed as Parameters<typeof tagsOf>[0]);
    const shown =
      "<strong>Deprecated</strong> since 0.3.0, and supported until 2027-10-01.";
    expect(tag.operations[0].description).toBe(
      `<p>${shown} Use <code>GET /api/v1/items</code>.</p>\n<p>Reads it.</p>`,
    );
    expect(tag.operations[0].parameters[0].description).toBe(
      `${shown} Leave it out.`,
    );
    expect(
      tag.schemas.find((s) => s.name === "Thing")?.fields[0].description,
    ).toBe(`${shown} Read <code>parts</code>.`);
    expect(tag.headers).toContainEqual({
      name: "Sunset",
      descriptions: ["The day"],
    });
  });

  test("fails on a reference to no schema, and an operation without a tag", () => {
    const broken = structuredClone(doc);
    broken.components.schemas.Thing.properties.part.$ref =
      "#/components/schemas/Gone";
    expect(() => tagsOf(broken as Parameters<typeof tagsOf>[0])).toThrow(
      /#\/components\/schemas\/Gone names no schema of the document/,
    );
    const untagged = structuredClone(doc);
    untagged.paths["/api/v1/things/{id}"].get.tags = [];
    expect(() => tagsOf(untagged as Parameters<typeof tagsOf>[0])).toThrow(
      /has no tag/,
    );
  });

  test("fails on a part of the document that it cannot show, and on two tags of one page", () => {
    const parts: [(d: typeof doc) => void, RegExp][] = [
      // A path's own parameters, which no operation's table would list.
      [
        (d) => {
          Object.assign(d.paths["/api/v1/things/{id}"], { parameters: [] });
        },
        /\{id\}: the reference cannot show "parameters"/,
      ],
      [
        (d) => {
          Object.assign(d.paths["/api/v1/things/{id}"].get, {
            callbacks: {},
          });
        },
        /GET \/api\/v1\/things\/\{id\}: the reference cannot show "callbacks"/,
      ],
      // Deprecated parts whose descriptions do not say so.
      [
        (d) => {
          Object.assign(d.paths["/api/v1/things/{id}"].get, {
            deprecated: true,
            description: "Reads a thing.",
          });
        },
        /GET \/api\/v1\/things\/\{id\}: it is deprecated, and its description/,
      ],
      [
        (d) => {
          Object.assign(d.paths["/api/v1/things/{id}"].get.parameters[0], {
            deprecated: true,
          });
        },
        /parameters\/id: it is deprecated, and its description/,
      ],
      [
        (d) => {
          Object.assign(d.components.schemas.Thing.properties.part, {
            deprecated: true,
          });
        },
        /Thing\/properties\/part: it is deprecated, and its description/,
      ],
      // A parameter with content instead of a schema.
      [
        (d) => {
          d.paths["/api/v1/things/{id}"].get.parameters = [
            { name: "id", in: "path", required: true, content: {} },
          ] as never;
        },
        /parameters\/id: the reference cannot show "content"/,
      ],
      // An explode that changes the form of an array.
      [
        (d) => {
          d.paths["/api/v1/things/{id}"].get.parameters = [
            {
              name: "ids",
              in: "query",
              explode: false,
              schema: { type: "array", items: { type: "string" } },
            },
          ] as never;
        },
        /parameters\/ids: the reference shows a parameter only with a schema/,
      ],
      [
        (d) => {
          Object.assign(d, { security: [] });
        },
        /openapi\.json: the reference cannot show "security"/,
      ],
      // An object with fields written in the operation, whose fields its
      // page would leave out.
      [
        (d) => {
          d.paths["/api/v1/things/{id}"].get.responses["200"].content[
            "application/json"
          ].schema = {
            type: "array",
            items: { type: "object", properties: { a: { type: "string" } } },
          } as never;
        },
        /GET \/api\/v1\/things\/\{id\}: the reference shows an object with fields only as a schema of the components/,
      ],
      [
        (d) => {
          d.paths["/api/v1/things/{id}"].get.tags = ["Things", "things"];
        },
        /the tags "Things" and "things" would have one page/,
      ],
    ];
    for (const [change, error] of parts) {
      const changed = structuredClone(doc);
      change(changed);
      expect(() => tagsOf(changed as Parameters<typeof tagsOf>[0])).toThrow(
        error,
      );
    }
    // An explode of a scalar's schema says nothing that the page leaves out.
    const scalar = structuredClone(doc);
    Object.assign(scalar.paths["/api/v1/things/{id}"].get.parameters[0], {
      explode: false,
    });
    expect(() => tagsOf(scalar as Parameters<typeof tagsOf>[0])).not.toThrow();
  });
});
