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
## testdata/synthetic-schema/published holds. Version 1's are
## /schema/published/v1's, which no reader of the addon checks a file against
## yet; the first one that does (plan item 100) adds them to its entry here.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The files of a snapshot, and the AST, that a version's JSON Schemas
## describe, by the names that a registration gives them.
const FILES := ["manifest", "settings", "variables", "component_types", "components", "board", "ast"]

# _versions are the versions that the registry reads, from the oldest, each
# the one after the one before it, by their numbers, with their JSON Schemas
# by file, or none.
var _versions := {1: {}}


## Returns the versions that the registry reads, as {"min": int, "max": int},
## both included: 1 alone, but where a test registered another.
func supported_schema() -> Dictionary:
	var numbers := _versions.keys()
	return {"min": numbers.min(), "max": numbers.max()}


## Whether the registry reads the version.
func reads(version: int) -> bool:
	return _versions.has(version)


## Returns the JSON Schemas of the version, by the names of FILES, as its
## registration gave them, or an empty Dictionary for one that gave none, or
## that the registry does not read: a copy, which a caller may change without
## changing what the registry holds.
func schemas_of(version: int) -> Dictionary:
	return _versions.get(version, {}).duplicate(true)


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
	_versions[version] = schemas.duplicate(true)
	return OK
