@tool
extends RefCounted

## The checks of Validate (validate.gd, PRD FR-GODOT-04) that reach across
## a snapshot's files, which JSON Schema does not (schema/published/README.md,
## "What a consumer checks beyond the schemas"), of a snapshot whose every
## file passed its schema. They are these, each named by the problems that
## it finds, and no other:
##
## - BOARD_FILE: a board of the manifest's index whose file is not in its
##   files map, or is not boards/<its slug>.json;
## - BOARD_INFO: a board's file whose board is not the index's, by its id,
##   name, slug, or entryNodeId, which one has and the other has not too;
## - BOARD_ENTRY: a board of the index whose entryNodeId is no node of its
##   file;
## - ENTRY: the manifest's entry, whose board is not in the index, or whose
##   node is no node of that board's file;
## - SETTINGS_ENTRY: project/settings.json's entry, which is not the
##   manifest's, or one of them has none;
## - VARIABLE_BOARD: a board's variable whose boardId is not in the index;
## - COMPONENT_TYPE: a component whose componentTypeId is no type of
##   project/component_types.json;
## - ATTRIBUTE: a component's value of an attribute that is no definition of
##   its type, or a definition of its type that it has no value of;
## - ATTRIBUTE_VALUE: a component's value that is not of its definition's
##   type, a bool, an int (a whole number), a float, a string or a text (a
##   string), or an enum (one of its options);
## - SPEAKER: an element whose speaker is no component;
## - MENTION: a text's or a label's mention of no component;
## - VALUE: a text's or a label's value of no variable, or of no component,
##   or of an attribute that is no definition of its component's type;
## - AST_VARIABLE, AST_ATTRIBUTE, AST_NODE: an AST's variable, attribute (as
##   VALUE), or node that the snapshot does not have, of a condition, a
##   branch's output's, or a script, an element's, a branch's, or a
##   connection's;
## - CALL: an AST's call of a function that is no built-in of the language
##   (runtime/builtins.gd), and no host function that project/settings.json
##   declares (FR-EXPR-05), which is UNKNOWN_CONSTRUCT, as §7.9 says;
## - JUMPER: a jumper's target whose board is not in the index, or whose node
##   is no node of that board's file, or is a jumper, and a release's jumper
##   without a target, which only a draft's may lack (§7.8);
## - COUNTS: the manifest's counts, each of boards, components, connections,
##   nodes, and variables, that is not how many the files hold.
##
## What the README's list says beyond these, within a file, as a
## connection's nodes and ports, a branch's outputs' order, IDs and keys
## that are there once, a node's tags, an inline segment's marks, and an
## AST's types, is not Validate's: the server checks every snapshot that it
## builds against it, and a file whose hash is the one that its manifest
## records is one that the server wrote.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Builtins := preload("../../runtime/builtins.gd")
const PathRules := preload("../pull/path_rules.gd")

## The kinds of a problem: a reference that resolves to nothing, two files
## that do not agree, and a construct that the addon does not have.
const UNRESOLVED := "unresolved"
const DISAGREES := "disagrees"
const UNKNOWN_CONSTRUCT := "unknown_construct"

## The checks.
const BOARD_FILE := "board_file"
const BOARD_INFO := "board_info"
const BOARD_ENTRY := "board_entry"
const ENTRY := "entry"
const SETTINGS_ENTRY := "settings_entry"
const VARIABLE_BOARD := "variable_board"
const COMPONENT_TYPE := "component_type"
const ATTRIBUTE := "attribute"
const ATTRIBUTE_VALUE := "attribute_value"
const SPEAKER := "speaker"
const MENTION := "mention"
const VALUE := "value"
const AST_VARIABLE := "ast_variable"
const AST_ATTRIBUTE := "ast_attribute"
const AST_NODE := "ast_node"
const CALL := "call"
const JUMPER := "jumper"
const COUNTS := "counts"

const SETTINGS := "project/settings.json"
const VARIABLES := "project/variables.json"
const COMPONENT_TYPES := "project/component_types.json"
const COMPONENTS := "project/components.json"

var _out := []
var _more := 0
var _limit := 0
var _variables := {}
var _components := {}
var _types := {}
var _nodes := {}
var _functions := {}


## Returns the problems of the snapshot whose manifest is manifest, and whose
## files of JSON, of its files map, are files, each parsed, by its path, all
## of which passed their schemas: {"problems": each {"code": UNRESOLVED,
## DISAGREES, or UNKNOWN_CONSTRUCT, "path": the file that it is in,
## "pointer": the JSON Pointer there, "check": the check that found it,
## "detail": the ID, the field, or the name that it is of}, at most limit of
## them, in the order of the checks above, and of the files and their items,
## "more": how many more it found}, or none once cancelled, if valid, returns
## true, which it asks before each board's file. A References checks one
## snapshot.
func check(manifest: Dictionary, files: Dictionary, limit: int, cancelled: Callable = Callable()) -> Dictionary:
	_limit = limit
	var index := {}
	var index_at := {}
	var boards: Array = manifest.boards
	for i in boards.size():
		var b: Dictionary = boards[i]
		index[b.id] = b
		index_at[b.id] = i
		if not manifest.files.has(b.file) or b.file != "boards/%s.json" % b.slug:
			_add(UNRESOLVED, PathRules.MANIFEST, "/boards/%d/file" % i, BOARD_FILE, b.file)
	var node_boards := {}
	for id in index:
		var b: Dictionary = index[id]
		var data = files.get(b.file)
		if typeof(data) != TYPE_DICTIONARY:
			continue
		for field in ["id", "name", "slug", "entryNodeId"]:
			if data.board.get(field) != b.get(field):
				_add(DISAGREES, b.file, "/board/" + field, BOARD_INFO, field)
		var nodes := {}
		for node in data.nodes:
			nodes[node.id] = node
			_nodes[node.id] = node
		node_boards[id] = nodes
		if b.has("entryNodeId") and not nodes.has(b.entryNodeId):
			_add(UNRESOLVED, PathRules.MANIFEST, "/boards/%d/entryNodeId" % index_at[id], BOARD_ENTRY, b.entryNodeId)
	var entry = manifest.get("entry")
	if typeof(entry) == TYPE_DICTIONARY:
		if not index.has(entry.boardId):
			_add(UNRESOLVED, PathRules.MANIFEST, "/entry/boardId", ENTRY, entry.boardId)
		elif node_boards.has(entry.boardId) and not node_boards[entry.boardId].has(entry.nodeId):
			_add(UNRESOLVED, PathRules.MANIFEST, "/entry/nodeId", ENTRY, entry.nodeId)
	var settings: Dictionary = files.get(SETTINGS, {})
	for f in settings.get("functions", []):
		_functions[f.name] = true
	if settings.get("entry") != entry:
		_add(DISAGREES, SETTINGS, "/entry", SETTINGS_ENTRY, "")
	var variables: Array = files.get(VARIABLES, {}).get("variables", [])
	for i in variables.size():
		var v: Dictionary = variables[i]
		_variables[v.id] = v
		if v.scope == "board" and not index.has(v.boardId):
			_add(UNRESOLVED, VARIABLES, "/variables/%d/boardId" % i, VARIABLE_BOARD, v.boardId)
	for t in files.get(COMPONENT_TYPES, {}).get("componentTypes", []):
		var definitions := {}
		for d in t.attributes:
			definitions[d.id] = d
		_types[t.id] = definitions
	var components: Array = files.get(COMPONENTS, {}).get("components", [])
	for i in components.size():
		var c: Dictionary = components[i]
		_components[c.id] = c
		var at := "/components/%d" % i
		if not _types.has(c.componentTypeId):
			_add(UNRESOLVED, COMPONENTS, at + "/componentTypeId", COMPONENT_TYPE, c.componentTypeId)
			continue
		var definitions: Dictionary = _types[c.componentTypeId]
		for key in c.attributes:
			if not definitions.has(key):
				_add(UNRESOLVED, COMPONENTS, at + "/attributes/" + key, ATTRIBUTE, key)
			elif not _of_type(c.attributes[key], definitions[key]):
				_add(DISAGREES, COMPONENTS, at + "/attributes/" + key, ATTRIBUTE_VALUE, key)
		for key in definitions:
			if not c.attributes.has(key):
				_add(DISAGREES, COMPONENTS, at + "/attributes", ATTRIBUTE, key)
	var connections := 0
	var paths := []
	for id in index:
		if node_boards.has(id):
			paths.append(index[id].file)
	paths.sort()
	var release: bool = manifest.snapshot.channel == "release"
	for path in paths:
		if cancelled.is_valid() and cancelled.call():
			return {"problems": [], "more": 0}
		var data: Dictionary = files[path]
		connections += data.connections.size()
		_board(path, data, index, node_boards, release)
	var counts: Dictionary = manifest.counts
	var held := {"boards": boards.size(), "components": components.size(), "connections": connections,
		"nodes": _nodes.size(), "variables": variables.size()}
	for name in ["boards", "components", "connections", "nodes", "variables"]:
		if float(counts[name]) != float(held[name]):
			_add(DISAGREES, PathRules.MANIFEST, "/counts/" + name, COUNTS, name)
	return {"problems": _out, "more": _more}


# _board checks the references of the board's file at path, data, whose
# board's nodes, and every other board's, are in node_boards, by the boards'
# IDs, of the index's boards, index; a release's jumper needs a target.
func _board(path: String, data: Dictionary, index: Dictionary, node_boards: Dictionary, release: bool) -> void:
	var nodes: Array = data.nodes
	for i in nodes.size():
		var node: Dictionary = nodes[i]
		var at := "/nodes/%d" % i
		match String(node.type):
			"element":
				if node.has("speaker") and not _components.has(node.speaker):
					_add(UNRESOLVED, path, at + "/speaker", SPEAKER, node.speaker)
				if node.has("text"):
					_segments(path, at + "/text/segments", node.text.segments)
			"branch":
				for o in node.outputs.size():
					if node.outputs[o].has("condition"):
						_ast(path, at + "/outputs/%d/condition/ast" % o, node.outputs[o].condition.ast)
			"jumper":
				if not node.has("target"):
					if release:
						_add(UNRESOLVED, path, at, JUMPER, node.id)
				elif not index.has(node.target.boardId):
					_add(UNRESOLVED, path, at + "/target/boardId", JUMPER, node.target.boardId)
				elif node_boards.has(node.target.boardId):
					var target = node_boards[node.target.boardId].get(node.target.nodeId)
					if target == null or target.type == "jumper":
						_add(UNRESOLVED, path, at + "/target/nodeId", JUMPER, node.target.nodeId)
		for script in ["onEnter", "onExit"]:
			if node.has(script):
				_ast(path, "%s/%s/ast" % [at, script], node[script].ast)
	var connections: Array = data.connections
	for i in connections.size():
		var c: Dictionary = connections[i]
		var at := "/connections/%d" % i
		if c.has("label"):
			_segments(path, at + "/label/segments", c.label.segments)
		if c.has("condition"):
			_ast(path, at + "/condition/ast", c.condition.ast)
		if c.has("onTraverse"):
			_ast(path, at + "/onTraverse/ast", c.onTraverse.ast)


func _segments(path: String, at: String, segments: Array) -> void:
	for i in segments.size():
		var s: Dictionary = segments[i]
		var p := "%s/%d" % [at, i]
		if s.kind == "mention" and not _components.has(s.ref):
			_add(UNRESOLVED, path, p + "/ref", MENTION, s.ref)
		elif s.kind == "value" and s.has("attribute"):
			var problem := _attribute(s.ref, s.attribute)
			if problem != "":
				_add(UNRESOLVED, path, p + "/" + problem, VALUE, s[problem])
		elif s.kind == "value" and not _variables.has(s.ref):
			_add(UNRESOLVED, path, p + "/ref", VALUE, s.ref)


# _ast checks the references of an AST, from its root ast at the pointer at,
# with a stack of its own, since an AST nests as deep as 64 levels, and a
# thread's stack is small.
func _ast(path: String, at: String, ast) -> void:
	var stack := [[ast, at]]
	while not stack.is_empty():
		var task: Array = stack.pop_back()
		var n = task[0]
		var p: String = task[1]
		if typeof(n) != TYPE_DICTIONARY:
			continue
		match String(n.get("kind", "")):
			"var":
				if not _variables.has(n.ref):
					_add(UNRESOLVED, path, p + "/ref", AST_VARIABLE, n.ref)
			"attr":
				var problem := _attribute(n.ref, n.attribute)
				if problem != "":
					_add(UNRESOLVED, path, p + "/" + problem, AST_ATTRIBUTE, n[problem])
			"node_ref":
				if not _nodes.has(n.ref):
					_add(UNRESOLVED, path, p + "/ref", AST_NODE, n.ref)
			"call":
				if not (n.function in Builtins.FUNCTIONS or _functions.has(n.function)):
					_add(UNKNOWN_CONSTRUCT, path, p + "/function", CALL, n.function)
				for i in range(n.args.size() - 1, -1, -1):
					stack.append([n.args[i], "%s/args/%d" % [p, i]])
			"unary":
				stack.append([n.operand, p + "/operand"])
			"binary":
				stack.append([n.right, p + "/right"])
				stack.append([n.left, p + "/left"])
			"assign":
				stack.append([n.value, p + "/value"])
				stack.append([n.target, p + "/target"])
			"script":
				for i in range(n.statements.size() - 1, -1, -1):
					stack.append([n.statements[i], "%s/statements/%d" % [p, i]])


# _attribute returns "" where the component component has the attribute
# definition attribute among its type's, or else the key that does not
# resolve: ref, of no component, or attribute.
func _attribute(component: String, attribute: String) -> String:
	if not _components.has(component):
		return "ref"
	var definitions: Dictionary = _types.get(_components[component].componentTypeId, {})
	return "" if definitions.has(attribute) else "attribute"


# _of_type reports whether value is of the type of the attribute definition
# definition.
static func _of_type(value, definition: Dictionary) -> bool:
	var number := typeof(value) == TYPE_INT or typeof(value) == TYPE_FLOAT
	match String(definition.type):
		"bool":
			return typeof(value) == TYPE_BOOL
		"int":
			return number and is_finite(float(value)) and float(value) == floorf(float(value))
		"float":
			return number and is_finite(float(value))
		"string", "text":
			return typeof(value) == TYPE_STRING
		"enum":
			return typeof(value) == TYPE_STRING and value in definition.get("options", [])
	return false


func _add(code: String, path: String, pointer: String, check_name: String, detail: String) -> void:
	if _out.size() < _limit:
		_out.append({"code": code, "path": path, "pointer": pointer, "check": check_name, "detail": detail})
	else:
		_more += 1
