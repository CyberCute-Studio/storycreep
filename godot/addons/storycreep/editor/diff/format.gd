@tool
extends RefCounted

## The objects of version 1 of the published game format (PRD §6.2, §6.4) as
## the entity diff reads them (entity_diff.gd): the keys that the format
## defines of each, and what each holds, so that a key that it does not
## define, at any depth, is ignored, as a consumer ignores it, and as the
## server's diff does (schema/diff-corpus/README.md): a key that differs from
## a defined one only by its case among them, since a key is matched as it is
## written. The keys are those of the schemas of schema/published/v1, which
## test_diff_corpus.gd holds this table to, so that a key that a schema adds
## and the table lacks fails the addon's tests rather than the diff.
##
## The diff compares two snapshots at one version, whichever both sides are
## at (§7.5 step 4), with this table: the synthetic test version of the
## format differs from version 1 in what its schemas take alone, not in its
## objects' keys (testdata/synthetic-schema/README.md), so the table is its
## too. The diff compares every version with this table: a real version of
## the format that adds or removes keys needs a table of its own, which the
## diff is then to pick by the version that it compares at.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The version of the format that the table is of.
const SCHEMA_VERSION := 1

## What a key holds: SCALAR, a value as the file holds it, as a string, a
## number, a boolean, or an array or an object of them, as a list of signals
## or of an enum's options, whose keys the format does not name, as a
## component's values of its attributes, by their IDs; or the name of an
## object of OBJECTS, or of a union of UNIONS; or LIST and that name, an array
## of such objects.
const SCALAR := ""
const LIST := "[]"

## Each object, by its name, with the keys that the format defines of it,
## each with what it holds. A union's variants are named by their union and
## the value of the key that tells them apart, as "Node:element", and an
## object whose variants differ only in which keys they forbid, as a global
## and a board variable, by the keys of every variant: a file whose object
## holds a key that its variant forbids does not validate, and its diff is
## not one that the corpus specifies.
const OBJECTS := {
	"Entry": {"boardId": SCALAR, "nodeId": SCALAR},
	"Position": {"x": SCALAR, "y": SCALAR},
	"JumperTarget": {"boardId": SCALAR, "nodeId": SCALAR},
	"Function": {"description": SCALAR, "name": SCALAR, "parameters": LIST + "Parameter", "pure": SCALAR,
		"returns": SCALAR},
	"Parameter": {"name": SCALAR, "type": SCALAR},
	"Variable": {"boardId": SCALAR, "default": SCALAR, "description": SCALAR, "id": SCALAR, "key": SCALAR,
		"resetOnEnter": SCALAR, "scope": SCALAR, "type": SCALAR},
	"ComponentType": {"attributes": LIST + "AttributeDefinition", "id": SCALAR, "key": SCALAR, "name": SCALAR},
	"AttributeDefinition": {"default": SCALAR, "id": SCALAR, "key": SCALAR, "name": SCALAR, "options": SCALAR,
		"runtime": SCALAR, "type": SCALAR},
	"Component": {"attributes": SCALAR, "componentTypeId": SCALAR, "id": SCALAR, "image": SCALAR, "key": SCALAR,
		"name": SCALAR},
	"Node:element": {"cover": SCALAR, "id": SCALAR, "isEnding": SCALAR, "kind": SCALAR, "onEnter": "Script",
		"onExit": "Script", "position": "Position", "speaker": SCALAR, "tags": SCALAR, "text": "Text",
		"title": SCALAR, "type": SCALAR},
	"Node:branch": {"id": SCALAR, "onEnter": "Script", "onExit": "Script", "outputs": LIST + "BranchOutput",
		"position": "Position", "title": SCALAR, "type": SCALAR},
	"Node:jumper": {"id": SCALAR, "position": "Position", "target": "JumperTarget", "title": SCALAR,
		"type": SCALAR},
	"BranchOutput": {"condition": "Condition", "id": SCALAR, "kind": SCALAR, "order": SCALAR},
	"Connection": {"condition": "Condition", "from": SCALAR, "fromPort": SCALAR, "id": SCALAR, "label": "Label",
		"onTraverse": "Script", "order": SCALAR, "to": SCALAR},
	"Condition": {"ast": "AST", "source": SCALAR},
	"Script": {"ast": "AST", "source": SCALAR},
	"Text": {"preview": SCALAR, "segments": LIST + "Segment"},
	"Label": {"segments": LIST + "Segment"},
	"Segment:text": {"href": SCALAR, "kind": SCALAR, "marks": SCALAR, "value": SCALAR},
	"Segment:mention": {"href": SCALAR, "kind": SCALAR, "marks": SCALAR, "ref": SCALAR, "value": SCALAR},
	"Segment:value": {"attribute": SCALAR, "decimals": SCALAR, "href": SCALAR, "kind": SCALAR, "marks": SCALAR,
		"name": SCALAR, "ref": SCALAR},
	"Segment:break": {"kind": SCALAR},
	"Segment:paragraph": {"depth": SCALAR, "kind": SCALAR},
	"Segment:item": {"depth": SCALAR, "kind": SCALAR, "list": SCALAR, "number": SCALAR},
	"AST:lit": {"kind": SCALAR, "type": SCALAR, "value": SCALAR},
	"AST:var": {"kind": SCALAR, "name": SCALAR, "ref": SCALAR},
	"AST:attr": {"attribute": SCALAR, "kind": SCALAR, "name": SCALAR, "ref": SCALAR},
	"AST:node_ref": {"kind": SCALAR, "ref": SCALAR},
	"AST:unary": {"kind": SCALAR, "op": SCALAR, "operand": "AST"},
	"AST:binary": {"kind": SCALAR, "left": "AST", "op": SCALAR, "right": "AST"},
	"AST:call": {"args": LIST + "AST", "function": SCALAR, "kind": SCALAR},
	"AST:script": {"kind": SCALAR, "statements": LIST + "AST"},
	"AST:assign": {"kind": SCALAR, "op": SCALAR, "target": "AST", "value": "AST"},
}

## Each union, by its name, with the key whose value names its variant, which
## OBJECTS holds as the union's name, a colon, and the value.
const UNIONS := {"Node": "type", "Segment": "kind", "AST": "kind"}

## The deepest that an expression's AST nests, its root 1 deep (PRD §5.8.6),
## as the server's expression package bounds it (expr.MaxDepth).
const MAX_AST_DEPTH := 64


## Returns value, an object of the format named type, as OBJECTS or UNIONS
## names it, or LIST and such a name, with only the keys that the format
## defines of it, at every depth: a new value, which shares nothing with
## value that changes. A value that is not of the JSON type that type is, or
## a union's variant that the format does not have, which no file that
## validates holds, is returned as it is, which the diff then compares whole;
## and so is a node of an AST deeper than MAX_AST_DEPTH, depth the depth of
## the AST that holds value, so that the diff, which runs on a thread whose
## stack may be small (diff_job.gd), never calls itself as deep as a file
## changed by hand may nest, as JSON's parser reads a thousand levels.
static func clean(value, type: String, depth: int = 0):
	if type == SCALAR:
		return value
	if type.begins_with(LIST):
		if typeof(value) != TYPE_ARRAY:
			return value
		var item := type.substr(LIST.length())
		var out := []
		for v in value:
			out.append(clean(v, item, depth))
		return out
	if typeof(value) != TYPE_DICTIONARY:
		return value
	if type == "AST":
		depth += 1
		if depth > MAX_AST_DEPTH:
			return value
	var keys := keys_of(type, value)
	if keys.is_empty():
		return value
	var out := {}
	for key in keys:
		if value.has(key):
			out[key] = clean(value[key], keys[key], depth)
	return out


## Returns the keys of the object value of the type type, a union's those of
## its variant, which its key names, or {} where the format has none.
static func keys_of(type: String, value: Dictionary) -> Dictionary:
	if UNIONS.has(type):
		var tag = value.get(UNIONS[type])
		if typeof(tag) != TYPE_STRING:
			return {}
		return OBJECTS.get(type + ":" + tag, {})
	return OBJECTS.get(type, {})
