package apicontract

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestLoadCommittedDocument checks that the package reads the document that
// the server serves, which huma writes.
func TestLoadCommittedDocument(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", "api", "v1", "openapi.json"))
	if err != nil {
		t.Fatal(err)
	}
	d, err := Load(b)
	if err != nil {
		t.Fatal(err)
	}
	if d.Paths["/api/v1/openapi.json"] == nil || d.Components.Schemas["ErrorEnvelope"] == nil {
		t.Errorf("the document lacks its own operation or the error envelope")
	}
}

// TestLoadRefuses checks that Load refuses what the package does not
// understand, rather than skip it.
func TestLoadRefuses(t *testing.T) {
	base, err := os.ReadFile(filepath.Join("testdata", "base.json"))
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name, old, new, want string
	}{
		{"an unknown keyword in a schema", `"maxLength": 1024`, `"maxLength": 1024, "not": {}`, `unknown field "not"`},
		{"an extension", `"title": "Fixture"`, `"title": "Fixture", "x-logo": "a.png"`, `unknown field "x-logo"`},
		{"an unknown object of an operation", `"operationId": "listThings",`,
			`"operationId": "listThings", "security": [],`, `unknown field "security"`},
		// encoding/json would take each of these as the key in its own case.
		{"a keyword in another case", `"maxLength": 1024`, `"maxLength": 1024, "Enum": ["a"]`, `unknown field "Enum"`},
		{"a key of an operation in another case", `"operationId": "listThings"`, `"OperationId": "listThings"`,
			`unknown field "OperationId"`},
		{"a keyword in another case in additionalProperties", `"additionalProperties": {}`,
			`"additionalProperties": {"Type": "string"}`, `unknown field "Type"`},
		{"another version of OpenAPI", `"openapi": "3.1.0"`, `"openapi": "3.0.3"`, "not 3.1"},
		{"a reference to a schema that does not exist", `"$ref": "#/components/schemas/ThingPage"`,
			`"$ref": "#/components/schemas/Nothing"`, "does not name a schema"},
		{"a reference outside the schemas", `"$ref": "#/components/schemas/ThingPage"`,
			`"$ref": "other.json#/Thing"`, "does not name a schema"},
		{"a default beside a reference", `"$ref": "#/components/schemas/ThingPage"`,
			`"$ref": "#/components/schemas/ThingPage", "default": {}`, "has keywords beside it"},
		{"a bound beside a reference", `"$ref": "#/components/schemas/ThingPage"`,
			`"$ref": "#/components/schemas/ThingPage", "minProperties": 1`, "has keywords beside it"},
		{"an operationId twice", `"operationId": "getThing"`, `"operationId": "listThings"`,
			"the same operationId listThings"},
		{"no operationId", `"operationId": "getThing",`, ``, "has no operationId"},
		{"a path parameter that the path lacks", `"/things/{id}": {`, `"/things/{key}": {`,
			`the path has the parameters ["key"], and the operation describes ["id"]`},
		{"a parameter in an unknown place", `"in": "header"`, `"in": "body"`, "not a place for one"},
		{"an unknown type", `"type": "boolean"`, `"type": "bool"`, `"bool" is not a type`},
		{"a response key that is not a status", `"304": {`, `"3xx": {`, "is not a status"},
		{"a null schema", `"schemas": {`, `"schemas": {"Nothing": null,`, "schema Nothing is null"},
		{"a required property that the schema does not name", `"required": ["name"]`,
			`"required": ["name", "colour"]`, "schema ThingInput: it requires the property colour, which it does not name"},
		{"references in a cycle", `"schemas": {`, `"schemas": {"A": {"$ref": "#/components/schemas/B"}, ` +
			`"B": {"$ref": "#/components/schemas/A"},`, "schema A: its references go round in a cycle"},
		// huma's validator costs memory that grows with the square of the
		// objects that lack a discriminator's property.
		{"a discriminator", `"$ref": "#/components/schemas/Thing"`,
			`"oneOf": [{"$ref": "#/components/schemas/Thing"}, {"$ref": "#/components/schemas/ThingInput"}], ` +
				`"discriminator": {"propertyName": "kind", "mapping": {"note": "#/components/schemas/Thing"}}`,
			"it has a discriminator, with which huma's validator"},
		{"a null discriminator", `"maxLength": 1024`, `"maxLength": 1024, "discriminator": null`,
			"it has a discriminator"},
		// A deprecation is api.Mux's to declare (Deprecate), so that the
		// server sends its headers.
		{"a deprecation that says nothing else", `"operationId": "getThing",`,
			`"operationId": "getThing", "deprecated": true,`, "deprecated without an x-deprecation"},
		{"a deprecation of nothing deprecated", `"operationId": "getThing",`,
			`"operationId": "getThing", "x-deprecation": {"since": "0.3.0", "date": "2027-03-01", "sunset": "2027-10-01"},`, "is not deprecated"},
		{"a deprecation since no release", `"operationId": "getThing",`,
			`"operationId": "getThing", "deprecated": true, "x-deprecation": {"since": "v0.3", "date": "2027-03-01", "sunset": "2027-10-01"},`, "which is no release's version"},
		{"a deprecation without a date", `"operationId": "getThing",`,
			`"operationId": "getThing", "deprecated": true, "x-deprecation": {"since": "0.3.0", "date": "", "sunset": "2027-10-01"},`, "the date of its deprecation"},
		{"a sunset that is no day", `"operationId": "getThing",`,
			`"operationId": "getThing", "deprecated": true, "x-deprecation": {"since": "0.3.0", "date": "2027-03-01", "sunset": "2027-13-01"},`, "is not a day, as 2027-10-01"},
		{"a sunset too soon", `"operationId": "getThing",`,
			`"operationId": "getThing", "deprecated": true, "x-deprecation": {"since": "0.3.0", "date": "2027-03-01", "sunset": "2027-08-31"},`, "make it 2027-09-01 or later"},
		{"an unknown key of a deprecation", `"operationId": "getThing",`,
			`"operationId": "getThing", "deprecated": true, "x-deprecation": {"until": "2027-10-01"},`, "unknown field \"until\""},
		{"a parameter that is deprecated without more", `"name": "archived",`,
			`"name": "archived", "deprecated": true,`, "the query parameter archived: it is deprecated without"},
		{"a property that is deprecated without more", `"request_id": {`,
			`"request_id": {"deprecated": true,`, "schema ErrorBody: the property request_id: it is deprecated without"},
		// Neither the headers nor a release's note would tell of it.
		{"a deprecated property of a schema that has no name", `"request_id": {`,
			`"request_id": {"properties": {"a": {"deprecated": true, "x-deprecation": {"since": "0.3.0", "date": "2027-03-01", "sunset": "2027-10-01"}}},`,
			"schema ErrorBody: the property request_id: the property a: the schema is deprecated, which only"},
		{"a deprecated header of a response", `"ETag": {`, `"ETag": {"deprecated": true,`,
			"the response 200's header ETag is deprecated, which only an operation, a parameter, or a property of a named schema can be"},
		// As huma writes its own tag of a parameter, without an x-deprecation.
		{"a deprecated schema of a parameter", `"maxLength": 1024`, `"maxLength": 1024, "deprecated": true`,
			"the query parameter cursor: the schema is deprecated, which only an operation, a parameter, or a property of a named schema can be, as api.Mux's Deprecate"},
		{"a deprecated named schema", `"ErrorBody": {`,
			`"ErrorBody": {"deprecated": true, "x-deprecation": {"since": "0.3.0", "date": "2027-03-01", "sunset": "2027-10-01"},`, "schema ErrorBody: the schema is deprecated, which only"},
	}
	for _, tt := range tests {
		if !strings.Contains(string(base), tt.old) {
			t.Fatalf("%s: the fixture lacks %q", tt.name, tt.old)
		}
		_, err := Load([]byte(strings.Replace(string(base), tt.old, tt.new, 1)))
		if err == nil || !strings.Contains(err.Error(), tt.want) {
			t.Errorf("%s: Load = %v, want an error saying %q", tt.name, err, tt.want)
		}
	}
	if _, err := Load(append(base, "{}"...)); err == nil || !strings.Contains(err.Error(), "more after") {
		t.Errorf("more after the document: Load = %v, want an error", err)
	}
	annotated := strings.Replace(string(base), `"$ref": "#/components/schemas/ThingPage"`,
		`"$ref": "#/components/schemas/ThingPage", "description": "A page", "readOnly": true`, 1)
	if _, err := Load([]byte(annotated)); err != nil {
		t.Errorf("annotations beside a reference: Load = %v, want no error", err)
	}
	property := strings.Replace(string(base), `"schemas": {`, `"schemas": {"Holder": {"type": "object", "properties": {"thing": `+
		`{"$ref": "#/components/schemas/Thing", "description": "Old", "deprecated": true, `+
		`"x-deprecation": {"since": "0.3.0", "date": "2027-03-01", "sunset": "2027-10-01"}}}},`, 1)
	if _, err := Load([]byte(property)); err != nil {
		t.Errorf("a deprecation beside a property's reference: Load = %v, want no error", err)
	}
	alias := strings.Replace(string(base), `"schemas": {`,
		`"schemas": {"A": {"$ref": "#/components/schemas/B"}, "B": {"$ref": "#/components/schemas/Thing"},`, 1)
	if _, err := Load([]byte(alias)); err != nil {
		t.Errorf("a chain of aliases: Load = %v, want no error", err)
	}

	// Of two problems, Load names the first, in the order of the paths and
	// their methods, every time.
	two := strings.Replace(strings.Replace(string(base), `"operationId": "getThing",`, ``, 1),
		`"operationId": "listThings",`, ``, 1)
	for range 20 {
		if _, err := Load([]byte(two)); err == nil || !strings.Contains(err.Error(), "GET /things has no operationId") {
			t.Fatalf("two operations without an operationId: Load = %v, want an error naming GET /things", err)
		}
	}
}
