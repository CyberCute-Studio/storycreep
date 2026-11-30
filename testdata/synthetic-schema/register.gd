extends RefCounted

## The registration hook of the test-only synthetic version of the published
## game format for the Godot addon's GUT tests (PRD FR-DATA-03, plan notes N2
## and N84): register registers the version with a registry of the versions
## that the addon reads (StorycreepSchemaVersions), with its JSON Schemas,
## which the Go tests generate from version 1's (README.md), read from this
## directory's published/v2. A test loads it by its path, from outside the
## addon's project, and a test of the addon fails on any other file of the
## project that names it, so that no game or editor reads the version.

## The synthetic version's number, one above the newest real version, whose
## schemas published/v2 holds, and whose fixture fixtures/v2.
const SYNTHETIC_VERSION := 2

## The file of each JSON Schema of the version, by the names that the
## registry gives them (StorycreepSchemaVersions.FILES).
const SCHEMAS := {
	"manifest": "storycreep.schema.json",
	"settings": "settings.schema.json",
	"variables": "variables.schema.json",
	"component_types": "component_types.schema.json",
	"components": "components.schema.json",
	"board": "board.schema.json",
	"ast": "ast.schema.json",
}


## Registers the synthetic version with versions, a StorycreepSchemaVersions,
## and returns what its register returned.
func register(versions) -> Error:
	var here: String = get_script().resource_path
	var dir := here.get_base_dir().path_join("published/v%d" % SYNTHETIC_VERSION)
	var schemas := {}
	for name in SCHEMAS:
		var text := FileAccess.get_file_as_string(dir.path_join(SCHEMAS[name]))
		schemas[name] = JSON.parse_string(text)
	return versions.register(SYNTHETIC_VERSION, schemas)
