@tool
class_name StorycreepSchemaVersions
extends RefCounted

## The versions of the published game format that the addon reads (PRD §6.4,
## FR-DATA-03, plan note N84): version 1 alone, but in a test that registered
## the test-only synthetic version above it, with the hook
## testdata/synthetic-schema/register.gd, which no other file of the addon or
## its project names, so that no game or editor reads the version. The
## negotiation of a pull's version with a server (plan item 101) and the
## runtime's loader (item 102) read the range of the registry that they are
## given, a new one but in such a test, and refuse a snapshot of another
## version as schema_unsupported.
##
## A version is registered with its JSON Schemas, a document of each file of a
## snapshot and one of an AST: the hook gives the synthetic version's, which
## testdata/synthetic-schema/published holds. Version 1's are the addon's
## copies of /schema/published/v1's, in schemas/v1 beside this script, which
## a test holds byte for byte to them, read as schemas_of first asks for
## them, and checked against by Validate (editor/validate/validate.gd, plan
## item 100) and by the runtime's loader (item 102).
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The files of a snapshot, and the AST, that a version's JSON Schemas
## describe, by the names that a registration gives them.
const FILES := ["manifest", "settings", "variables", "component_types", "components", "board", "ast"]
## The file of each JSON Schema of version 1, in schemas/v1, by the names of
## FILES, as /schema/published/v1 names them.
const V1_FILES := {
	"manifest": "storycreep.schema.json",
	"settings": "settings.schema.json",
	"variables": "variables.schema.json",
	"component_types": "component_types.schema.json",
	"components": "components.schema.json",
	"board": "board.schema.json",
	"ast": "ast.schema.json",
}

# _versions are the versions that the registry reads, from the oldest, each
# the one after the one before it, by their numbers, with their JSON Schemas
# by file, version 1's empty until schemas_of first reads them, which a
# validation's thread may do (editor/validate/validate_job.gd) while the
# editor's main thread asks which versions the registry reads: _lock is
# held as either reads or changes them.
var _versions := {1: {}}
var _lock := Mutex.new()


## Returns the versions that the registry reads, as {"min": int, "max": int},
## both included: 1 alone, but where a test registered another.
func supported_schema() -> Dictionary:
	_lock.lock()
	var numbers := _versions.keys()
	_lock.unlock()
	return {"min": numbers.min(), "max": numbers.max()}


## Whether the registry reads the version.
func reads(version: int) -> bool:
	_lock.lock()
	var out := _versions.has(version)
	_lock.unlock()
	return out


## Returns the JSON Schemas of the version, by the names of FILES, as its
## registration gave them, or as schemas/v1 holds version 1's, or an empty
## Dictionary for a version that the registry does not read, or one of
## whose files cannot be read as a JSON object, which a test of the addon's
## rules out: a copy, which a caller may change without changing what the
## registry holds.
func schemas_of(version: int) -> Dictionary:
	_lock.lock()
	if version == 1 and _versions[1].is_empty():
		_versions[1] = _read_v1()
	var out: Dictionary = _versions.get(version, {}).duplicate(true)
	_lock.unlock()
	return out


## The test-only registration of a version of the published format (plan note
## N2): adds the version, the one after the newest that the registry reads,
## with its JSON Schemas, a parsed document of each of FILES, of a version
## that differs from the one before only in what its schemas take, as the
## synthetic version does, so that a reader reads its files as it reads the
## one before. Only testdata/synthetic-schema/register.gd calls it, which only
## tests load. It refuses, and changes nothing, unless the version is the one
## after the newest and every file has a document. The registry keeps a copy
## of the documents, which the caller may change after.
func register(version: int, schemas: Dictionary) -> Error:
	if version != supported_schema().max + 1:
		return ERR_INVALID_PARAMETER
	for file in FILES:
		if typeof(schemas.get(file)) != TYPE_DICTIONARY:
			return ERR_INVALID_DATA
	var copy := schemas.duplicate(true)
	_lock.lock()
	_versions[version] = copy
	_lock.unlock()
	return OK


# _read_v1 returns the JSON Schemas of version 1, by the names of FILES, from
# schemas/v1 beside this script, or {} where one cannot be read as a JSON
# object.
func _read_v1() -> Dictionary:
	var dir: String = get_script().resource_path.get_base_dir().path_join("schemas/v1")
	var out := {}
	for name in V1_FILES:
		var f := FileAccess.open(dir.path_join(V1_FILES[name]), FileAccess.READ)
		var json := JSON.new()
		if f == null or json.parse(f.get_as_text()) != OK or typeof(json.data) != TYPE_DICTIONARY:
			return {}
		out[name] = json.data
	return out
