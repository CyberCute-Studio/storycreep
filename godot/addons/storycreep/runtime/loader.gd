@tool
extends RefCounted

## The checks of the runtime's loader (PRD §6.2, §6.4, §5.8.9, §7.9,
## FR-GODOT-05, plan note N109): each file of a snapshot, as StorycreepProject
## reads it, checked for what the runtime runs on, its numbers typed by their
## declarations, and its objects and arrays made read-only, so that what a
## game reads of them is what the runtime runs. A file is checked once, as it
## is read: the manifest and the project's files as the project loads, and a
## board's file the first time that the board is asked for (§6.5).
##
## The checks, which fail a file with the first problem that they find, of
## an object's keys in an order of the loader's own, and of an array's items
## in theirs, are these, and no other:
##
## - FILE_UNREADABLE: the file is not there, or cannot be read whole;
## - SCHEMA_INVALID: the file is not JSON as every file of the format is
##   (§6.4): UTF-8 without a byte order mark, that Godot's JSON reads, which
##   refuses an escape of a lone surrogate, and nests 1,025 levels at most,
##   without null (§6.2), without a NUL, as a byte or as the escape \u0000,
##   which no string of the format holds, and without a number written with an
##   exponent beyond ±999; or the file writes a number of a power of 10 beyond
##   ±400, which no file that the server writes holds (number_beyond); or a
##   value that the runtime reads is missing, or not of its type, as a number
##   where a string belongs, or an int that is not a whole number within
##   ±(2^53 − 1), or a float that is not finite (§5.8.9), or a string of a
##   value longer than its type takes, or a list of more items than its type
##   takes, as an element's 32 tags, or of none, as a text's segments, or of
##   an item that is not of its type, as a tag of more than 50 characters or
##   an enum's option there twice, or an AST's node that is not of its place,
##   as a literal as a statement; or an enum's value, as
##   a snapshot's channel, a variable's scope, a mark, or a list, that the
##   format does not have; or a key of another variant, as a draft's version
##   or a jumper's text; or a file whose schemaVersion is not its manifest's;
##   or the boards index, the manifest's boards, of a board whose file is not
##   boards/<its slug>.json, or is not in the manifest's files, of a slug that
##   is not one, or of an ID or a slug that is there twice; or a file of the
##   project that the manifest's files do not list; or a reference that the
##   runtime follows that does not resolve: the manifest's entry's board, a
##   variable's board, a component's type, a value of an attribute that its
##   type does not define, or a definition that it has no value of, a speaker,
##   a mention, a text's value, of a variable or a runtime attribute, an AST's
##   variable or runtime attribute, a jumper's board, which a release's jumper
##   has, the entry node of a board, and the nodes and port of a connection;
##   or a text's value or an AST's variable of a variable of another board,
##   which the board's texts and expressions do not read (§5.8.3); or an ID or
##   a key that the runtime finds an entity by that is there twice: a
##   variable's of its scope, a component's, a component type's, a
##   definition's of its type, a signal, and every ID of a board; or a board's
##   file whose board is not the one of its index, of its ID, name, slug, and
##   entry node; or a branch's outputs that are not its if first, its elseifs,
##   and its else last, if it has one, each of the order of its place, though
##   a branch may have none, as a draft's may (§7.8), or the connections that
##   leave a port whose orders are not 0, 1, 2, and so on; or an AST deeper
##   than 64 or of more than 512 nodes, or a script of more than 64
##   statements, or a call of more than 8 arguments (§5.8.6); or a text that
##   is runtime;
## - SCHEMA_UNSUPPORTED: the manifest's schemaVersion is not one that the
##   registry reads, which the loader checks before anything else of it but
##   that it is JSON as every version's is, of no number of a power of 10
##   beyond ±400, and that its schemaVersion is a whole number of 1 or more
##   (§6.4, FR-SYNC-07 AC3);
## - AST_UNSUPPORTED: the manifest's astVersion is newer than the language
##   that the runtime evaluates (builtins.gd, FR-EXPR-04 AC4);
## - UNKNOWN_CONSTRUCT: a value of kind, type, or op that the format does not
##   have, or an AST's call of a function that neither the language has nor
##   the settings declare (§7.9, FR-EXPR-05).
##
## A number is checked and typed as the double nearest it, correctly
## rounded, as Go's and play mode's loaders read it (§5.8.9, plan note N110),
## which Godot's JSON alone is not: Godot reads a number as the integer of its
## first 18 digits, leading zeros among them, times the power of 10 of the
## last of those, the number's power here, which it computes as a double that
## it may round more than once, so that a number of more than 15 digits, as
## 0.30000000000000004, or of a power beyond ±22, as 1e+300, may read as
## another double near it, as about one of four of the server's floats of 17
## digits does. Each such number is read by semantics.gd, which reads it
## exactly, before Godot parses the text (exact_numbers), and the others are
## read by Godot, exactly: an integer of at most 15 digits is exact, and so is
## a power of 10 of at most 22, and one division or multiplication of the two
## rounds once. A number of a power beyond ±400, of which Godot warns beyond
## ±511, fails its file (number_beyond): the server writes none, a float of
## its files being of 17 significant digits at most, within ±1.8e308.
##
## What the runtime does not run on is left to Validate, in the editor, and
## to the server, which checks every file that it writes: a file's hash, the
## manifest's counts and contentHash, an ID's and a key's spelling, a
## reference across files to a node, as the manifest's entry's, a jumper's,
## or an AST's node_ref, which the runtime reports as it follows one (plan
## item 103), and the agreement of the settings' entry with the manifest's,
## the order and case-folding of tags and marks, and the types of an AST.
##
## The walks of a file, an AST's among them, keep their own stacks, never
## recursing, so that a file nested deep overflows no thread's stack, whose
## size Godot does not set: macOS gives one 512 KiB.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Builtins := preload("builtins.gd")
const Semantics := preload("semantics.gd")

## The codes of a load's problems, as runtime_error reports them (§7.9).
const FILE_UNREADABLE := "file_unreadable"
const SCHEMA_INVALID := "schema_invalid"
const SCHEMA_UNSUPPORTED := "schema_unsupported"
const AST_UNSUPPORTED := "ast_unsupported"
const UNKNOWN_CONSTRUCT := "unknown_construct"

## The paths of a snapshot's files but its boards', from its directory.
const MANIFEST := "storycreep.json"
const SETTINGS := "project/settings.json"
const VARIABLES := "project/variables.json"
const COMPONENT_TYPES := "project/component_types.json"
const COMPONENTS := "project/components.json"
const PROJECT_FILES := [SETTINGS, VARIABLES, COMPONENT_TYPES, COMPONENTS]

## The greatest int of the language, 2^53 − 1 (§5.8.9), and the most code
## points of a string, of a text, and of an enum's option.
const MAX_INT := 9007199254740991
const MAX_STRING := 4096
const MAX_TEXT := 100000
const MAX_OPTION := 100
## The sandbox's limits of an AST (§5.8.6).
const MAX_DEPTH := 64
const MAX_AST_NODES := 512
const MAX_STATEMENTS := 64
const MAX_ARGUMENTS := 8

## What each kind of value may be, by its key.
const VALUE_TYPES := ["bool", "int", "float", "string"]
const ATTRIBUTE_TYPES := ["bool", "int", "float", "string", "text", "enum"]
const NODE_TYPES := ["element", "branch", "jumper"]
const ELEMENT_KINDS := ["dialogue", "narration"]
const OUTPUT_KINDS := ["if", "elseif", "else"]
const SEGMENT_KINDS := ["text", "mention", "value", "break", "paragraph", "item"]
const MARKS := ["bold", "code", "italic", "link", "strike"]
const EXPRESSION_KINDS := ["lit", "var", "attr", "node_ref", "unary", "binary", "call"]
const AST_KINDS := ["lit", "var", "attr", "node_ref", "unary", "binary", "call", "assign", "script"]
const UNARY_OPS := ["neg", "not"]
const BINARY_OPS := ["or", "and", "eq", "ne", "lt", "lte", "gt", "gte", "add", "sub", "mul", "div", "mod"]
const ASSIGN_OPS := ["=", "+=", "-=", "*=", "/=", "%="]

## The UTF-8 of a text whose bytes are read as Latin-1, each the character
## of its value, from \G to \z: runs of ASCII and characters of two, three,
## and four bytes, of no overlong form, surrogate, or code point above
## U+10FFFF.
const UTF8 := "\\G(?:[\\x{00}-\\x{7F}]++|[\\x{C2}-\\x{DF}][\\x{80}-\\x{BF}]" \
		+ "|[\\x{E1}-\\x{EC}\\x{EE}\\x{EF}][\\x{80}-\\x{BF}]{2}|\\x{E0}[\\x{A0}-\\x{BF}][\\x{80}-\\x{BF}]" \
		+ "|\\x{ED}[\\x{80}-\\x{9F}][\\x{80}-\\x{BF}]|\\x{F0}[\\x{90}-\\x{BF}][\\x{80}-\\x{BF}]{2}" \
		+ "|[\\x{F1}-\\x{F3}][\\x{80}-\\x{BF}]{3}|\\x{F4}[\\x{80}-\\x{8F}][\\x{80}-\\x{BF}]{2})*+\\z"
## The bytes that UTF8 is matched against at once, a MiB: PCRE2 gives up on
## a match of millions of characters of two or three bytes.
const UTF8_CHUNK := 1048576
## What may start a number that Godot's JSON may not read as the double
## nearest it, which exact_numbers reads exactly: a digit after no letter,
## digit, _, or point, followed by an exponent, or by 15 more digits or
## points.
const SUSPECT := "(?<![0-9A-Za-z_.])(?:[0-9]+(?:\\.[0-9]+)?[eE]|[0-9][0-9.]{15})"

# What an AST's node is in its place: an expression, a script's statement,
# an assignment's target, or a script.
enum { _EXPRESSION, _STATEMENT, _TARGET, _SCRIPT }

## The file that the loader checks, from the snapshot's directory, and its
## first problem: {} until it finds one, and then {"code", "file", "pointer":
## the JSON Pointer of the value, as /nodes/3/kind, or "" for the file,
## "message": what is wrong, in English}.
var file := ""
var problem := {}
# _board is the ID of the board whose file the loader checks, whose
# variables its texts and expressions read, with the global ones.
var _board := ""


## Records the problem of the file at path that cannot be read: one that is
## not there, if missing, or else one that cannot be read whole.
func unreadable(path: String, missing: bool) -> void:
	file = path
	_fail(FILE_UNREADABLE, "", "is not there" if missing else "cannot be read whole")


## Returns the JSON of bytes, the file's, or null, with its problem, where
## it is not JSON as every file of the format is (§6.4).
func json(path: String, bytes: PackedByteArray):
	file = path
	if bytes.size() >= 3 and bytes[0] == 0xEF and bytes[1] == 0xBB and bytes[2] == 0xBF:
		return _none(_bad("", "starts with a byte order mark"))
	# Godot reports an error of every sequence that is not UTF-8 as it
	# decodes one, so the bytes are checked before they are decoded, read as
	# Latin-1, which get_string_from_ascii reads them as, reporting nothing,
	# up to a NUL, which no JSON holds unescaped.
	var latin := bytes.get_string_from_ascii()
	if latin.length() != bytes.size():
		return _none(_bad("", "holds a NUL, which no file of the format holds"))
	if not is_utf8(latin):
		return _none(_bad("", "is not UTF-8"))
	var text := bytes.get_string_from_utf8()
	# Godot's JSON reads the escape of a NUL as U+FFFD, as 4.7 does, or as
	# nothing, as 4.3 does, and reports an error, so that no string holds
	# one, and the escape is looked for first.
	if escapes_nul(text):
		return _none(_bad("", "escapes a NUL, as \\u0000, which no string of the format holds"))
	# A number that Godot's JSON would warn of is looked for before it parses
	# the text.
	if number_beyond(text):
		return _none(_bad("", "writes a number with an exponent beyond ±999, or of a power of 10 beyond ±400, "
				+ "which the server never writes"))
	# Each number that Godot's JSON may not read as the double nearest it is
	# read exactly first, and Godot reads a string in its place.
	var exact := exact_numbers(text)
	var parser := JSON.new()
	if parser.parse(exact.text) != OK:
		return _none(_bad("", "is not JSON: line %d: %s" % [parser.get_error_line(), parser.get_error_message()]))
	# Only a text that holds "null" can hold null.
	if text.find("null") >= 0 and holds_null(parser.data):
		return _none(_bad("", "holds null, which the format never holds"))
	return with_numbers(parser.data, exact.numbers)


## Returns data, the manifest's JSON, checked and typed, or null with its
## problem. versions is the registry of the versions that the runtime reads.
func manifest(data, versions):
	file = MANIFEST
	if typeof(data) != TYPE_DICTIONARY:
		return _none(_bad("", "is not a JSON object"))
	var version = _whole(data.get("schemaVersion"))
	if version == null or version < 1:
		return _none(_bad("/schemaVersion", "is not a schemaVersion, a whole number of 1 or more"))
	if not versions.reads(version):
		var supported: Dictionary = versions.supported_schema()
		var reads := str(supported.min) if supported.min == supported.max else "%d to %d" % [supported.min, supported.max]
		return _none(_fail(SCHEMA_UNSUPPORTED, "/schemaVersion",
				"is %d, a version of the published format that this runtime does not read: it reads %s"
				% [version, reads]))
	data.schemaVersion = version
	if not _int_at(data, "astVersion", "", 1, MAX_INT, true):
		return null
	var project = data.get("project")
	if not (_object_at(data, "project", "", true) and _string_at(project, "id", "/project", true, true)
			and _string_at(project, "name", "/project", true) and _string_at(project, "slug", "/project", true, true)):
		return null
	project.make_read_only()
	if not (_snapshot(data) and _generator(data) and _counts(data) and _entry_at(data, "entry", "")):
		return null
	if not _object_at(data, "files", "", true):
		return null
	var files: Dictionary = data.files
	for path in files:
		if typeof(files[path]) != TYPE_STRING:
			return _none(_bad("/files", "records no hash of %s" % path))
	for path in PROJECT_FILES:
		if not files.has(path):
			return _none(_bad("/files", "does not list %s" % path))
	if not _boards_index(data):
		return null
	files.make_read_only()
	data.make_read_only()
	if data.astVersion > Builtins.AST_VERSION:
		return _none(_fail(AST_UNSUPPORTED, "/astVersion", "is %d, newer than the expressions that this runtime "
				% data.astVersion + "evaluates, of version %d: update the Storycreep addon" % Builtins.AST_VERSION))
	return data


## Returns data, the settings' JSON, checked, its host functions an array,
## empty where it declares none, or null with its problem, of a snapshot of
## the version.
func settings(data, version: int):
	file = SETTINGS
	if not _file_object(data, version):
		return null
	var signals = data.get("signals")
	if typeof(signals) != TYPE_ARRAY:
		return _none(_bad("/signals" if data.has("signals") else "", "has no signals, an array"))
	var seen := {}
	for i in signals.size():
		var name = signals[i]
		if typeof(name) != TYPE_STRING or name == "":
			return _none(_bad("/signals/%d" % i, "is not a signal's name, a string of a character or more"))
		if seen.has(name):
			return _none(_bad("/signals/%d" % i, "is a signal that is there twice"))
		seen[name] = true
	if not (_entry_at(data, "entry", "") and _functions(data)):
		return null
	signals.make_read_only()
	data.make_read_only()
	return data


# _functions checks the host functions that data, the settings, declares
# (FR-EXPR-05), or gives it none, an empty array, where it has no functions.
func _functions(data: Dictionary) -> bool:
	if not data.has("functions"):
		data["functions"] = []
	var functions = data.functions
	if typeof(functions) != TYPE_ARRAY:
		return _bad("/functions", "is not an array")
	var names := {}
	for i in functions.size():
		var f = functions[i]
		var at: String = "/functions/%d" % i
		if typeof(f) != TYPE_DICTIONARY:
			return _bad(at, "is not an object")
		if not (_string_at(f, "name", at, true, true) and _string_at(f, "description", at, false)
				and _array_at(f, "parameters", at) and _bool_at(f, "pure", at, true) and _value_type(f, "returns", at)):
			return false
		if names.has(f.name):
			return _bad(at + "/name", "is the name of two functions")
		names[f.name] = true
		var parameters: Array = f.parameters
		if parameters.size() > MAX_ARGUMENTS:
			return _bad(at + "/parameters", "has more parameters than a call may have arguments, %d" % MAX_ARGUMENTS)
		for k in parameters.size():
			var p = parameters[k]
			var p_at := "%s/parameters/%d" % [at, k]
			if typeof(p) != TYPE_DICTIONARY:
				return _bad(p_at, "is not an object")
			if not (_string_at(p, "name", p_at, true, true) and _value_type(p, "type", p_at)):
				return false
			p.make_read_only()
		parameters.make_read_only()
		f.make_read_only()
	functions.make_read_only()
	return true


# _value_type checks the type of a value that o, at the pointer at, has at
# its key: a variable's, as a host function's parameters and value have.
func _value_type(o: Dictionary, key: String, at: String) -> bool:
	var type = o.get(key)
	if typeof(type) != TYPE_STRING:
		return _bad(_at(o, key, at), "has no %s, a string" % key)
	if not type in VALUE_TYPES:
		return _fail(UNKNOWN_CONSTRUCT, "%s/%s" % [at, key], "is %s, which is no type of a value" % _shown(type))
	return true


## Returns the variables of data, their file's JSON, checked, their defaults
## typed by their types, of a snapshot of the version, whose boards index is
## boards, by board ID: {"by_id": each declaration by its ID, "globals": the
## global ones by key, "scoped": by board ID, each board's by key}, or null
## with its problem.
func variables(data, version: int, boards: Dictionary):
	file = VARIABLES
	if not (_file_object(data, version) and _array_at(data, "variables", "")):
		return null
	var by_id := {}
	var globals := {}
	var scoped := {}
	var list: Array = data.variables
	for i in list.size():
		var v = list[i]
		var at := "/variables/%d" % i
		if typeof(v) != TYPE_DICTIONARY:
			return _none(_bad(at, "is not an object"))
		if not (_string_at(v, "id", at, true, true) and _string_at(v, "key", at, true, true)
				and _string_at(v, "description", at, false)):
			return null
		if by_id.has(v.id):
			return _none(_bad(at + "/id", "is the ID of two variables"))
		var type = v.get("type")
		if typeof(type) != TYPE_STRING:
			return _none(_bad(_at(v, "type", at), "has no type, a string"))
		if not type in VALUE_TYPES:
			return _none(_fail(UNKNOWN_CONSTRUCT, at + "/type", "is %s, which is no type of a variable" % _shown(type)))
		if not v.has("default"):
			return _none(_bad(at, "has no default"))
		var typed = _typed(v.default, type, [], at + "/default")
		if typed == null:
			return null
		v.default = typed
		var scope = v.get("scope")
		var keys := globals
		if typeof(scope) == TYPE_STRING and scope == "global":
			if not _none_of(v, ["boardId", "resetOnEnter"], at, "a global variable"):
				return null
		elif typeof(scope) == TYPE_STRING and scope == "board":
			if not (_string_at(v, "boardId", at, true, true) and _bool_at(v, "resetOnEnter", at, false)):
				return null
			if not boards.has(v.boardId):
				return _none(_bad(at + "/boardId", "names no board of the manifest's index"))
			if not scoped.has(v.boardId):
				scoped[v.boardId] = {}
			keys = scoped[v.boardId]
		else:
			return _none(_bad(_at(v, "scope", at), "is not a scope, global or board"))
		if keys.has(v.key):
			return _none(_bad(at + "/key", "is the key of two variables of one scope"))
		keys[v.key] = v
		by_id[v.id] = v
		v.make_read_only()
	list.make_read_only()
	data.make_read_only()
	return {"by_id": by_id, "globals": globals, "scoped": scoped}


## Returns the component types of data, their file's JSON, checked, their
## definitions' defaults typed by their types, of a snapshot of the version:
## {"by_id": each type by its ID, "definitions": by type ID, the type's
## definitions by their IDs, "keys": by type ID, its definitions by their
## keys}, or null with its problem.
func component_types(data, version: int):
	file = COMPONENT_TYPES
	if not (_file_object(data, version) and _array_at(data, "componentTypes", "")):
		return null
	var by_id := {}
	var definitions := {}
	var keys_of := {}
	var all := {}
	var list: Array = data.componentTypes
	for i in list.size():
		var t = list[i]
		var at := "/componentTypes/%d" % i
		if typeof(t) != TYPE_DICTIONARY:
			return _none(_bad(at, "is not an object"))
		if not (_string_at(t, "id", at, true, true) and _string_at(t, "key", at, true, true)
				and _string_at(t, "name", at, true) and _array_at(t, "attributes", at)):
			return null
		if by_id.has(t.id):
			return _none(_bad(at + "/id", "is the ID of two component types"))
		var defs := {}
		var keys := {}
		var attributes: Array = t.attributes
		for j in attributes.size():
			var a = attributes[j]
			var a_at := "%s/attributes/%d" % [at, j]
			if not _definition(a, a_at):
				return null
			if all.has(a.id):
				return _none(_bad(a_at + "/id", "is the ID of two attribute definitions"))
			if keys.has(a.key):
				return _none(_bad(a_at + "/key", "is the key of two attribute definitions of one type"))
			all[a.id] = true
			defs[a.id] = a
			keys[a.key] = a
		attributes.make_read_only()
		t.make_read_only()
		by_id[t.id] = t
		definitions[t.id] = defs
		keys_of[t.id] = keys
	list.make_read_only()
	data.make_read_only()
	return {"by_id": by_id, "definitions": definitions, "keys": keys_of}


## Returns the components of data, their file's JSON, checked, their values
## typed by their definitions, of a snapshot of the version whose component
## types are types, as component_types returns them: {"by_id": each
## component by its ID, "by_key": by its key}, or null with its problem.
func components(data, version: int, types: Dictionary):
	file = COMPONENTS
	if not (_file_object(data, version) and _array_at(data, "components", "")):
		return null
	var by_id := {}
	var by_key := {}
	var list: Array = data.components
	for i in list.size():
		var c = list[i]
		var at := "/components/%d" % i
		if typeof(c) != TYPE_DICTIONARY:
			return _none(_bad(at, "is not an object"))
		if not (_string_at(c, "id", at, true, true) and _string_at(c, "key", at, true, true)
				and _string_at(c, "name", at, true) and _string_at(c, "componentTypeId", at, true, true)
				and _string_at(c, "image", at, false, true) and _object_at(c, "attributes", at, true)):
			return null
		if by_id.has(c.id):
			return _none(_bad(at + "/id", "is the ID of two components"))
		if by_key.has(c.key):
			return _none(_bad(at + "/key", "is the key of two components"))
		var defs = types.definitions.get(c.componentTypeId)
		if defs == null:
			return _none(_bad(at + "/componentTypeId", "names no component type"))
		var values: Dictionary = c.attributes
		for id in values:
			if not defs.has(id):
				return _none(_bad(at + "/attributes", "has a value of %s, which its type does not define" % _shown(id)))
		for id in defs:
			if not values.has(id):
				return _none(_bad(at + "/attributes", "has no value of %s, which its type defines" % id))
			var def: Dictionary = defs[id]
			var typed = _typed(values[id], def.type, def.get("options", []), "%s/attributes/%s" % [at, _escaped(id)])
			if typed == null:
				return null
			values[id] = typed
		values.make_read_only()
		c.make_read_only()
		by_id[c.id] = c
		by_key[c.key] = c
	list.make_read_only()
	data.make_read_only()
	return {"by_id": by_id, "by_key": by_key}


## Returns data, the JSON of the file of the board whose entry of the boards
## index is info, checked, its literals typed by their types, of a snapshot
## of the version, or null with its problem. project is what the board's
## references resolve to: {"variables": the declarations by ID, "components":
## the components by ID, "definitions": by component type ID, its
## definitions by ID, "functions": the host functions declared, by name,
## "boards": the boards index by board ID, "release": whether the snapshot
## is a release, whose every jumper has a target}.
func board(data, version: int, info: Dictionary, project: Dictionary):
	file = info.file
	_board = info.id
	if not (_file_object(data, version) and _object_at(data, "board", "", true)):
		return null
	var b: Dictionary = data.board
	if not (_string_at(b, "id", "/board", true, true) and _string_at(b, "name", "/board", true)
			and _string_at(b, "slug", "/board", true, true) and _string_at(b, "entryNodeId", "/board", false, true)):
		return null
	if b.id != info.id or b.name != info.name or b.slug != info.slug \
			or b.get("entryNodeId", "") != info.get("entryNodeId", ""):
		return _none(_bad("/board", "is not the board that the manifest's index names for %s, of its ID, name, slug, "
				% file + "and entry node"))
	b.make_read_only()
	if not (_array_at(data, "nodes", "") and _array_at(data, "connections", "")):
		return null
	# ids are the board's IDs, of its nodes, its branches' outputs, and its
	# connections; ports, by node ID, the orders of the connections that
	# leave each of its node's ports, by port.
	var ids := {}
	var ports := {}
	var nodes: Array = data.nodes
	for i in nodes.size():
		if not _node(nodes[i], "/nodes/%d" % i, ids, ports, project):
			return null
	if b.has("entryNodeId") and not ports.has(b.entryNodeId):
		return _none(_bad("/board/entryNodeId", "is no node of the board"))
	var connections: Array = data.connections
	for i in connections.size():
		if not _connection(connections[i], "/connections/%d" % i, ids, ports, project):
			return null
	for id in ports:
		for port in ports[id]:
			var orders: Array = ports[id][port]
			orders.sort()
			for k in orders.size():
				if orders[k] != k:
					return _none(_bad("/connections", "orders the connections that leave the port %s of %s other than "
							% [port, id] + "0, 1, 2, and so on"))
	nodes.make_read_only()
	connections.make_read_only()
	data.make_read_only()
	return data


## Reports whether latin, the bytes of a file read as Latin-1, each the
## character of its value, are UTF-8, as UTF8 matches them, about chunk
## bytes at a time, each chunk ending before a character's first byte.
static func is_utf8(latin: String, chunk: int = UTF8_CHUNK) -> bool:
	var utf8 := RegEx.create_from_string(UTF8)
	var n := latin.length()
	var start := 0
	while start < n:
		var end := mini(start + chunk, n)
		# A byte of 0x80 to 0xBF continues a character, which UTF-8 does with
		# three at most.
		var more := 0
		while end < n and latin.unicode_at(end) >= 0x80 and latin.unicode_at(end) <= 0xBF:
			end += 1
			more += 1
			if more > 3:
				return false
		if utf8.search(latin, start, end) == null:
			return false
		start = end
	return true


## Reports whether text, of JSON, holds the escape of a NUL, \u0000 after an
## odd run of backslashes, the others of which escape each other. It finds
## each \u0000 and counts the backslashes before it, rather than matching
## them with a regex, which PCRE2 gives up on, of a run of millions.
static func escapes_nul(text: String) -> bool:
	var at := text.find("\\u0000")
	while at >= 0:
		var run := 1
		while at - run >= 0 and text.unicode_at(at - run) == 92:
			run += 1
		if run % 2 == 1:
			return true
		at = text.find("\\u0000", at + 6)
	return false


## Reports whether text, of JSON, writes a number that no file that the
## server writes holds, of which Godot's JSON would warn: one written with an
## exponent beyond ±999 (§6.4), or of a power of 10 beyond ±400, the power of
## the last of its first 18 digits, as Godot reads a number, which warns of
## one beyond ±511. A float of the server's files, of 17 significant digits
## at most, within ±1.8e308, is of a power from -340 to 308.
## The numbers are those of text without its strings (_bare), each of digits
## with one point at most, and an exponent, wherever it starts, as after
## true, where Godot's JSON reads one before it finds that a text is not
## JSON. Only a number of an exponent of three digits or more, or of a run of
## 300 digits, can be beyond, and only such a number is read, one at a time:
## a text that holds none, as nearly every one, or that holds one in its
## strings alone, as an ID may, is not read number by number.
static func number_beyond(text: String) -> bool:
	var candidate := RegEx.create_from_string("[eE][+-]?[0-9]{3}|[0-9]{300}")
	if candidate.search(text) == null:
		return false
	var bare := _bare(text)
	var number := RegEx.create_from_string("\\G([0-9]*+(?:\\.[0-9]*+)?)(?:[eE]([+-]?[0-9]++))?+")
	var at := 0
	while true:
		var c := candidate.search(bare, at)
		if c == null:
			return false
		# The number starts at the first of the digits before the candidate,
		# and of one point among them.
		var start := c.get_start()
		var points := 0
		while start > 0:
			var before := bare.unicode_at(start - 1)
			if before == 46:
				points += 1
			if not (before >= 48 and before <= 57 or before == 46 and points == 1):
				break
			start -= 1
		var m := number.search(bare, start)
		if m == null:
			return true
		var mantissa := m.get_string(1)
		var point := mantissa.find(".")
		var size := mantissa.length() if point < 0 else mantissa.length() - 1
		var written := m.get_string(2)
		var digits := written.trim_prefix("+").trim_prefix("-").lstrip("0")
		if digits.length() > 3:
			return true
		var exponent := -digits.to_int() if written.begins_with("-") else digits.to_int()
		if absi((size if point < 0 else point) - mini(size, 18) + exponent) > 400:
			return true
		at = maxi(m.get_end(), c.get_end())
	return false


## Returns {"text": text, of JSON, with each number that Godot's JSON may not
## read as the double nearest it written in its place as a string of its own,
## "numbers": by that string, the double nearest the number, correctly
## rounded (semantics.gd)}, which with_numbers reads back once Godot has
## parsed the text. A number may not be read so when it has more than 15
## digits, leading zeros among them, or a power of 10, that of its last digit,
## beyond ±22; one beyond a double's range is left to Godot, whose reading of
## it the checks refuse. The numbers are those of text without its strings,
## as _bare finds them, and only a text that holds what may start one, a
## digit after no letter, digit, _, or point, followed by an exponent or by 15
## more digits, is read number by number. Each string written in place of a
## number starts with a character of Unicode's private use that text holds
## neither as itself nor as an escape, so that no string of text is read as a
## number; a text that holds every one of them is left to Godot. A number
## before a colon, an object's key, which is not JSON, is left as it is, for
## Godot to refuse.
static func exact_numbers(text: String) -> Dictionary:
	var none := {"text": text, "numbers": {}}
	if RegEx.create_from_string(SUSPECT).search(text) == null:
		return none
	var marker := ""
	for c in range(0xE000, 0xE010):
		if text.find(String.chr(c)) < 0 and text.findn("\\u%04x" % c) < 0:
			marker = String.chr(c) + "number "
			break
	if marker == "":
		return none
	var number := RegEx.create_from_string("-?[0-9]+(?:\\.[0-9]+)?(?:[eE][-+]?[0-9]+)?")
	var numbers := {}
	var pieces := text.split("\"")
	var inside := false
	for i in pieces.size():
		var piece := pieces[i]
		if inside:
			# A quote after an odd run of backslashes is escaped, and its
			# string goes on.
			if not (piece.ends_with("\\") and (piece.length() - piece.rstrip("\\").length()) % 2 == 1):
				inside = false
			continue
		inside = true
		var out := PackedStringArray()
		var at := 0
		for m in number.search_all(piece):
			var token := m.get_string()
			if not _suspect(token) or _before_colon(piece, m.get_end()):
				continue
			var parsed := Semantics.parse_float(token)
			if parsed[1] != "":
				continue
			var key := marker + str(numbers.size())
			numbers[key] = parsed[0]
			out.append(piece.substr(at, m.get_start() - at))
			out.append("\"%s\"" % key)
			at = m.get_end()
		if at > 0:
			out.append(piece.substr(at))
			pieces[i] = "".join(out)
	if numbers.is_empty():
		return none
	return {"text": "\"".join(pieces), "numbers": numbers}


## Returns value, the JSON of a text that exact_numbers wrote, with each
## string that it wrote in place of a number, in numbers, read back as the
## number's double, which it walks with a stack of its own.
static func with_numbers(value, numbers: Dictionary):
	if numbers.is_empty():
		return value
	if typeof(value) == TYPE_STRING:
		return numbers.get(value, value)
	var stack := [value]
	while not stack.is_empty():
		var v = stack.pop_back()
		var keys = range(v.size()) if typeof(v) == TYPE_ARRAY else v.keys()
		for k in keys:
			var item = v[k]
			match typeof(item):
				TYPE_STRING:
					if numbers.has(item):
						v[k] = numbers[item]
				TYPE_ARRAY, TYPE_DICTIONARY:
					stack.append(item)
	return value


# _before_colon reports whether the first character of piece from at on that
# is not JSON's white space is a colon.
static func _before_colon(piece: String, at: int) -> bool:
	while at < piece.length():
		var c := piece.unicode_at(at)
		if c != 9 and c != 10 and c != 13 and c != 32:
			break
		at += 1
	return at < piece.length() and piece.unicode_at(at) == 58


# _suspect reports whether token, a number that exact_numbers found, may not
# be read by Godot's JSON as the double nearest it: whether it has more than
# 15 digits, leading zeros among them, or a power of 10, that of its last
# digit, beyond ±22.
static func _suspect(token: String) -> bool:
	var body := token.trim_prefix("-")
	var mantissa := body
	var exponent := 0
	var e_at := body.findn("e")
	if e_at >= 0:
		mantissa = body.substr(0, e_at)
		var written := body.substr(e_at + 1)
		var negative := written.begins_with("-")
		var digits := written.trim_prefix("-").trim_prefix("+").lstrip("0")
		if digits.length() > 4:
			return true
		exponent = -digits.to_int() if negative else digits.to_int()
	var point := mantissa.find(".")
	var fraction := 0 if point < 0 else mantissa.length() - point - 1
	var digits := mantissa.length() if point < 0 else mantissa.length() - 1
	return digits > 15 or absi(exponent - fraction) > 22


# _bare returns text, of JSON, with each of its strings written as "", so
# that what is left is what Godot's JSON reads outside its strings. A quote
# after an odd run of backslashes is escaped, and its string goes on. It
# splits text at its quotes, rather than matching its strings with a regex,
# which PCRE2 gives up on, of a string of millions of escapes.
static func _bare(text: String) -> String:
	var out := PackedStringArray()
	var inside := false
	for piece in text.split("\""):
		if not inside:
			out.append(piece)
		elif piece.ends_with("\\") and (piece.length() - piece.rstrip("\\").length()) % 2 == 1:
			continue
		inside = not inside
	return "\"\"".join(out)


## Reports whether value, of JSON, holds null anywhere, which it walks with
## a stack of its own.
static func holds_null(value) -> bool:
	var stack := [value]
	while not stack.is_empty():
		var v = stack.pop_back()
		match typeof(v):
			TYPE_NIL:
				return true
			TYPE_ARRAY:
				stack.append_array(v)
			TYPE_DICTIONARY:
				stack.append_array(v.values())
	return false


# _node checks n, the node at the pointer at, of a board whose IDs so far are
# ids, and adds its ID to them, and its ports to ports.
func _node(n, at: String, ids: Dictionary, ports: Dictionary, project: Dictionary) -> bool:
	if typeof(n) != TYPE_DICTIONARY:
		return _bad(at, "is not an object")
	if not (_string_at(n, "id", at, true, true) and _string_at(n, "title", at, false) and _position(n, at)):
		return false
	if ids.has(n.id):
		return _bad(at + "/id", "is the ID of two entities of the board")
	ids[n.id] = true
	var type = n.get("type")
	if typeof(type) != TYPE_STRING:
		return _bad(_at(n, "type", at), "has no type, a string")
	match type:
		"element":
			if not _element(n, at, project):
				return false
			ports[n.id] = {"out": []}
		"branch":
			var outputs := {}
			if not _branch(n, at, ids, outputs, project):
				return false
			ports[n.id] = outputs
		"jumper":
			if not _jumper(n, at, project):
				return false
			ports[n.id] = {}
		_:
			return _fail(UNKNOWN_CONSTRUCT, at + "/type", "is %s, which is no type of a node" % _shown(type))
	n.make_read_only()
	return true


func _element(n: Dictionary, at: String, project: Dictionary) -> bool:
	var kind = n.get("kind")
	if typeof(kind) != TYPE_STRING:
		return _bad(_at(n, "kind", at), "has no kind, a string")
	if not kind in ELEMENT_KINDS:
		return _fail(UNKNOWN_CONSTRUCT, at + "/kind", "is %s, which is no kind of an element" % _shown(kind))
	if not (_bool_at(n, "isEnding", at, true) and _none_of(n, ["outputs", "target"], at, "an element")
			and _string_at(n, "speaker", at, false, true) and _string_at(n, "cover", at, false, true)):
		return false
	if n.has("speaker") and not project.components.has(n.speaker):
		return _bad(at + "/speaker", "names no component")
	if n.has("text"):
		if not _object_at(n, "text", at, true):
			return false
		var text: Dictionary = n.text
		if not (_string_at(text, "preview", at + "/text", true) and _segments(text, at + "/text", project)):
			return false
		text.make_read_only()
	if n.has("tags"):
		var tags = n.tags
		if typeof(tags) != TYPE_ARRAY or tags.size() > 32:
			return _bad(at + "/tags", "is not an array of at most 32 tags")
		for k in tags.size():
			if typeof(tags[k]) != TYPE_STRING or tags[k] == "" or tags[k].length() > 50:
				return _bad("%s/tags/%d" % [at, k], "is not a tag, a string of 1 to 50 characters")
		tags.make_read_only()
	return _script_at(n, "onEnter", at, project) and _script_at(n, "onExit", at, project)


func _branch(n: Dictionary, at: String, ids: Dictionary, ports: Dictionary, project: Dictionary) -> bool:
	if not (_none_of(n, ["kind", "text", "speaker", "cover", "tags", "isEnding", "target"], at, "a branch")
			and _array_at(n, "outputs", at)):
		return false
	# A branch may have no output, as a draft's whose conditions its author
	# has not written, which the server writes as [] (§7.8).
	var outputs: Array = n.outputs
	for j in outputs.size():
		var o = outputs[j]
		var o_at := "%s/outputs/%d" % [at, j]
		if typeof(o) != TYPE_DICTIONARY:
			return _bad(o_at, "is not an object")
		if not (_string_at(o, "id", o_at, true, true) and _int_at(o, "order", o_at, 0, MAX_INT, true)):
			return false
		if ids.has(o.id):
			return _bad(o_at + "/id", "is the ID of two entities of the board")
		ids[o.id] = true
		var kind = o.get("kind")
		if typeof(kind) != TYPE_STRING:
			return _bad(_at(o, "kind", o_at), "has no kind, a string")
		if not kind in OUTPUT_KINDS:
			return _fail(UNKNOWN_CONSTRUCT, o_at + "/kind", "is %s, which is no kind of a branch's output" % _shown(kind))
		if (j == 0) != (kind == "if") or (kind == "else" and j != outputs.size() - 1):
			return _bad(o_at + "/kind", "is %s in the place %d, where a branch's if is its first output, and its else, " \
					% [kind, j] + "if it has one, its last")
		if o.order != j:
			return _bad(o_at + "/order", "is %d, not its place among the branch's outputs, %d" % [o.order, j])
		if kind == "else":
			if not _none_of(o, ["condition"], o_at, "an else"):
				return false
		elif not _condition_at(o, "condition", o_at, true, project):
			return false
		ports[o.id] = []
		o.make_read_only()
	outputs.make_read_only()
	return _script_at(n, "onEnter", at, project) and _script_at(n, "onExit", at, project)


func _jumper(n: Dictionary, at: String, project: Dictionary) -> bool:
	if not _none_of(n, ["kind", "text", "speaker", "cover", "tags", "isEnding", "onEnter", "onExit", "outputs"], at,
			"a jumper"):
		return false
	if not n.has("target"):
		return not project.release or _bad(at, "is a jumper of a release without a target")
	if not _entry_at(n, "target", at):
		return false
	if not project.boards.has(n.target.boardId):
		return _bad(at + "/target/boardId", "names no board of the manifest's index")
	return true


# _connection checks c, the connection at the pointer at, of a board whose
# IDs so far are ids, and whose nodes have ports, and adds its order to its
# port's.
func _connection(c, at: String, ids: Dictionary, ports: Dictionary, project: Dictionary) -> bool:
	if typeof(c) != TYPE_DICTIONARY:
		return _bad(at, "is not an object")
	if not (_string_at(c, "id", at, true, true) and _string_at(c, "from", at, true, true)
			and _string_at(c, "to", at, true, true) and _string_at(c, "fromPort", at, true, true)
			and _int_at(c, "order", at, 0, MAX_INT, true)):
		return false
	if ids.has(c.id):
		return _bad(at + "/id", "is the ID of two entities of the board")
	ids[c.id] = true
	if not ports.has(c.from):
		return _bad(at + "/from", "is no node of the board")
	if not ports.has(c.to):
		return _bad(at + "/to", "is no node of the board")
	var from: Dictionary = ports[c.from]
	if not from.has(c.fromPort):
		return _bad(at + "/fromPort", "is no port of the node %s" % c.from)
	from[c.fromPort].append(c.order)
	if c.has("label"):
		if not (_object_at(c, "label", at, true) and _segments(c.label, at + "/label", project)):
			return false
		c.label.make_read_only()
	if not (_condition_at(c, "condition", at, false, project) and _script_at(c, "onTraverse", at, project)):
		return false
	c.make_read_only()
	return true


# _segments checks the segments of owner, a text or a label at the pointer
# at: one or more, each of a kind of the format, whose references resolve.
func _segments(owner: Dictionary, at: String, project: Dictionary) -> bool:
	if not _array_at(owner, "segments", at):
		return false
	var segments: Array = owner.segments
	if segments.is_empty():
		return _bad(at + "/segments", "is empty")
	for k in segments.size():
		var s = segments[k]
		var s_at := "%s/segments/%d" % [at, k]
		if typeof(s) != TYPE_DICTIONARY:
			return _bad(s_at, "is not an object")
		var kind = s.get("kind")
		if typeof(kind) != TYPE_STRING:
			return _bad(_at(s, "kind", s_at), "has no kind, a string")
		var ok := true
		match kind:
			"text":
				ok = _string_at(s, "value", s_at, true, true) and _marks(s, s_at)
			"mention":
				ok = _string_at(s, "ref", s_at, true, true) and _string_at(s, "value", s_at, true) and _marks(s, s_at)
				if ok and not project.components.has(s.ref):
					return _bad(s_at + "/ref", "names no component")
			"value":
				ok = _string_at(s, "ref", s_at, true, true) and _string_at(s, "name", s_at, true) and _marks(s, s_at) \
						and _int_at(s, "decimals", s_at, 0, 6, false)
				if ok and s.has("attribute"):
					ok = _string_at(s, "attribute", s_at, true, true) and _attribute(s, s_at, project)
				elif ok:
					ok = _variable(s, s_at, project)
			"break":
				pass
			"paragraph":
				ok = _int_at(s, "depth", s_at, 1, 5, false)
			"item":
				var list = s.get("list")
				ok = _int_at(s, "depth", s_at, 1, 5, true)
				if ok and typeof(list) == TYPE_STRING and list == "bullet":
					ok = _none_of(s, ["number"], s_at, "a bullet item")
				elif ok and typeof(list) == TYPE_STRING and list == "ordered":
					ok = _int_at(s, "number", s_at, 0, MAX_INT, true)
				elif ok:
					return _bad(_at(s, "list", s_at), "is not a list, bullet or ordered")
			_:
				return _fail(UNKNOWN_CONSTRUCT, s_at + "/kind", "is %s, which is no kind of a segment" % _shown(kind))
		if not ok:
			return false
		s.make_read_only()
	segments.make_read_only()
	return true


# _marks checks the marks of the segment s at the pointer at, and a link's
# href, if it has one.
func _marks(s: Dictionary, at: String) -> bool:
	if not (_array_at(s, "marks", at) and _string_at(s, "href", at, false, true)):
		return false
	var marks: Array = s.marks
	for k in marks.size():
		if typeof(marks[k]) != TYPE_STRING or not marks[k] in MARKS:
			return _bad("%s/marks/%d" % [at, k], "is not a mark, as bold, code, italic, link, or strike")
	marks.make_read_only()
	return true


# _attribute checks that the ref and attribute of o, a text's value or an
# AST's attr at the pointer at, name a component and a runtime attribute of
# its type, which texts and expressions read (FR-TEXT-02).
func _attribute(o: Dictionary, at: String, project: Dictionary) -> bool:
	var c = project.components.get(o.ref)
	if c == null:
		return _bad(at + "/ref", "names no component")
	var def = project.definitions[c.componentTypeId].get(o.attribute)
	if def == null:
		return _bad(at + "/attribute", "is no attribute definition of the type of the component %s" % o.ref)
	if not def.runtime:
		return _bad(at + "/attribute", "is not a runtime attribute, which texts and expressions do not read")
	return true


# _variable checks that the ref of o, a text's value or an AST's var at the
# pointer at, names a variable that the board's texts and expressions read:
# a global one, or one of the board (§5.8.3).
func _variable(o: Dictionary, at: String, project: Dictionary) -> bool:
	var v = project.variables.get(o.ref)
	if v == null:
		return _bad(at + "/ref", "names no variable")
	if v.scope == "board" and v.boardId != _board:
		return _bad(at + "/ref", "names a variable of the board %s, which this board does not read" % v.boardId)
	return true


# _condition_at checks the condition of o at key, at the pointer at, which
# must be there if required: its source, and its AST, an expression.
func _condition_at(o: Dictionary, key: String, at: String, required: bool, project: Dictionary) -> bool:
	if not o.has(key):
		return not required or _bad(at, "has no %s" % key)
	return _expression(o, key, at, _EXPRESSION, project)


# _script_at checks the script of o at key, at the pointer at, if it has
# one: its source, and its AST, a script.
func _script_at(o: Dictionary, key: String, at: String, project: Dictionary) -> bool:
	return not o.has(key) or _expression(o, key, at, _SCRIPT, project)


func _expression(o: Dictionary, key: String, at: String, role: int, project: Dictionary) -> bool:
	var e_at := at + "/" + key
	if not _object_at(o, key, at, true):
		return false
	var e: Dictionary = o[key]
	if not _string_at(e, "source", e_at, true):
		return false
	if not e.has("ast"):
		return _bad(e_at, "has no ast")
	if not _ast(e.ast, e_at + "/ast", role, project):
		return false
	e.make_read_only()
	return true


# _ast checks root, an AST at the pointer at, in the role of its place: its
# depth, its count of nodes, each node's kind, op, and type, its literals,
# which it types by their types, its calls' functions, and its variables
# and attributes, which must resolve. It walks the AST on a stack of its
# own, each node before its children, and each child in its order.
func _ast(root, at: String, role: int, project: Dictionary) -> bool:
	var stack := [[root, at, 1, role]]
	var count := 0
	while not stack.is_empty():
		var task: Array = stack.pop_back()
		var n = task[0]
		var n_at: String = task[1]
		var depth: int = task[2]
		count += 1
		if depth > MAX_DEPTH:
			return _bad(n_at, "is deeper than an AST may be, %d" % MAX_DEPTH)
		if count > MAX_AST_NODES:
			return _bad(at, "has more nodes than an AST may have, %d" % MAX_AST_NODES)
		if typeof(n) != TYPE_DICTIONARY:
			return _bad(n_at, "is not an AST's node, an object")
		var kind = n.get("kind")
		if typeof(kind) != TYPE_STRING:
			return _bad(_at(n, "kind", n_at), "has no kind, a string")
		if not kind in AST_KINDS:
			return _fail(UNKNOWN_CONSTRUCT, n_at + "/kind", "is %s, which is no kind of an AST's node" % _shown(kind))
		var fits := false
		match int(task[3]):
			_EXPRESSION:
				fits = kind in EXPRESSION_KINDS
			_STATEMENT:
				fits = kind == "assign" or kind == "call"
			_TARGET:
				fits = kind == "var" or kind == "attr"
			_SCRIPT:
				fits = kind == "script"
		if not fits:
			return _bad(n_at + "/kind", "is %s, which is not an AST's node of its place" % kind)
		# children are the node's, as [key or index, value, role], in order.
		var children := []
		match kind:
			"lit":
				var type = n.get("type")
				if typeof(type) != TYPE_STRING:
					return _bad(_at(n, "type", n_at), "has no type, a string")
				if not type in VALUE_TYPES:
					return _fail(UNKNOWN_CONSTRUCT, n_at + "/type", "is %s, which is no type of a literal" % _shown(type))
				if not n.has("value"):
					return _bad(n_at, "has no value")
				var typed = _typed(n.value, type, [], n_at + "/value")
				if typed == null:
					return false
				n.value = typed
			"var":
				if not (_string_at(n, "ref", n_at, true, true) and _string_at(n, "name", n_at, true, true)
						and _variable(n, n_at, project)):
					return false
			"attr":
				if not (_string_at(n, "ref", n_at, true, true) and _string_at(n, "attribute", n_at, true, true)
						and _string_at(n, "name", n_at, true, true) and _attribute(n, n_at, project)):
					return false
			"node_ref":
				if not _string_at(n, "ref", n_at, true, true):
					return false
			"unary":
				if not _op(n, n_at, UNARY_OPS):
					return false
				if not n.has("operand"):
					return _bad(n_at, "has no operand")
				children = [["operand", n.operand, _EXPRESSION]]
			"binary":
				if not _op(n, n_at, BINARY_OPS):
					return false
				if not (n.has("left") and n.has("right")):
					return _bad(n_at, "has no left or no right")
				children = [["left", n.left, _EXPRESSION], ["right", n.right, _EXPRESSION]]
			"call":
				if not (_string_at(n, "function", n_at, true, true) and _array_at(n, "args", n_at)):
					return false
				if not (n.function in Builtins.FUNCTIONS or project.functions.has(n.function)):
					return _fail(UNKNOWN_CONSTRUCT, n_at + "/function", ("is %s, which is no function of the language, "
							+ "and none that project/settings.json declares") % _shown(n.function))
				var args: Array = n.args
				if args.size() > MAX_ARGUMENTS:
					return _bad(n_at + "/args", "has more arguments than a call may have, %d" % MAX_ARGUMENTS)
				for k in args.size():
					children.append(["args/%d" % k, args[k], _EXPRESSION])
				args.make_read_only()
			"assign":
				if not _op(n, n_at, ASSIGN_OPS):
					return false
				if not (n.has("target") and n.has("value")):
					return _bad(n_at, "has no target or no value")
				children = [["target", n.target, _TARGET], ["value", n.value, _EXPRESSION]]
			"script":
				if not _array_at(n, "statements", n_at):
					return false
				var statements: Array = n.statements
				if statements.size() > MAX_STATEMENTS:
					return _bad(n_at + "/statements", "has more statements than a script may have, %d" % MAX_STATEMENTS)
				for k in statements.size():
					children.append(["statements/%d" % k, statements[k], _STATEMENT])
				statements.make_read_only()
		n.make_read_only()
		for k in range(children.size() - 1, -1, -1):
			var child: Array = children[k]
			stack.append([child[1], "%s/%s" % [n_at, child[0]], depth + 1, child[2]])
	return true


# _op checks the op of the AST's node n, at the pointer at, one of ops.
func _op(n: Dictionary, at: String, ops: Array) -> bool:
	var op = n.get("op")
	if typeof(op) != TYPE_STRING:
		return _bad(_at(n, "op", at), "has no op, a string")
	if not op in ops:
		return _fail(UNKNOWN_CONSTRUCT, at + "/op", "is %s, which is no op of its node" % _shown(op))
	return true


# _definition checks a, an attribute definition at the pointer at, and
# types its default.
func _definition(a, at: String) -> bool:
	if typeof(a) != TYPE_DICTIONARY:
		return _bad(at, "is not an object")
	if not (_string_at(a, "id", at, true, true) and _string_at(a, "key", at, true, true)
			and _string_at(a, "name", at, true) and _bool_at(a, "runtime", at, true)):
		return false
	var type = a.get("type")
	if typeof(type) != TYPE_STRING:
		return _bad(_at(a, "type", at), "has no type, a string")
	if not type in ATTRIBUTE_TYPES:
		return _fail(UNKNOWN_CONSTRUCT, at + "/type", "is %s, which is no type of an attribute" % _shown(type))
	var options := []
	if type == "enum":
		if not _array_at(a, "options", at):
			return false
		options = a.options
		if options.is_empty() or options.size() > 100:
			return _bad(at + "/options", "has not 1 to 100 options")
		var seen := {}
		for k in options.size():
			var o = options[k]
			if typeof(o) != TYPE_STRING or o == "" or o.length() > MAX_OPTION or seen.has(o):
				return _bad("%s/options/%d" % [at, k], "is not an option, a string of 1 to %d characters that is there once"
						% MAX_OPTION)
			seen[o] = true
		a.options.make_read_only()
	elif not _none_of(a, ["options"], at, "a definition that is not an enum"):
		return false
	if type == "text" and a.runtime:
		return _bad(at + "/runtime", "is true of a text, which is never a runtime attribute")
	if not a.has("default"):
		return _bad(at, "has no default")
	var typed = _typed(a.default, type, options, at + "/default")
	if typed == null:
		return false
	a.default = typed
	a.make_read_only()
	return true


# _typed returns value as its declaration's type types it (§5.8.9), a bool,
# an int, which a whole number written as a float is, a float, which an int
# widens to, a string, a text, or an enum's option, one of options, or null,
# with a problem at the pointer at.
func _typed(value, type: String, options: Array, at: String):
	match type:
		"bool":
			if typeof(value) == TYPE_BOOL:
				return value
			return _none(_bad(at, "is not a bool"))
		"int":
			var n = _whole(value)
			if n != null:
				return n
			return _none(_bad(at, "is not an int, a whole number within ±%d" % MAX_INT))
		"float":
			if typeof(value) == TYPE_INT:
				return float(value)
			if typeof(value) == TYPE_FLOAT and is_finite(value):
				# -0.0 is 0.0 (§5.8.9).
				return 0.0 if value == 0.0 else value
			return _none(_bad(at, "is not a float, a finite number"))
		"string", "text":
			# No string holds a NUL, which json refuses as a byte and as an
			# escape, since Godot's JSON never reads one.
			var bound := MAX_STRING if type == "string" else MAX_TEXT
			if typeof(value) == TYPE_STRING and value.length() <= bound:
				return value
			return _none(_bad(at, "is not a %s, of at most %d characters" % [type, bound]))
		"enum":
			if typeof(value) == TYPE_STRING and value in options:
				return value
			return _none(_bad(at, "is not one of the enum's options"))
	return _none(_bad(at, "is of no type"))


# _boards_index checks the manifest's boards index, and that the entry's
# board is one of it.
func _boards_index(data: Dictionary) -> bool:
	if not _array_at(data, "boards", ""):
		return false
	var files: Dictionary = data.files
	var ids := {}
	var slugs := {}
	var boards: Array = data.boards
	for i in boards.size():
		var b = boards[i]
		var at := "/boards/%d" % i
		if typeof(b) != TYPE_DICTIONARY:
			return _bad(at, "is not an object")
		if not (_string_at(b, "id", at, true, true) and _string_at(b, "name", at, true)
				and _string_at(b, "slug", at, true, true) and _string_at(b, "file", at, true, true)
				and _string_at(b, "entryNodeId", at, false, true)):
			return false
		if not _is_slug(b.slug):
			return _bad(at + "/slug", "is not a slug, of 1 to 64 lowercase letters, digits, and single dashes between them")
		if b.file != "boards/%s.json" % b.slug:
			return _bad(at + "/file", "is not boards/ and its slug and .json")
		if not files.has(b.file):
			return _bad(at + "/file", "is not among the manifest's files")
		if ids.has(b.id):
			return _bad(at + "/id", "is the ID of two boards")
		if slugs.has(b.slug):
			return _bad(at + "/slug", "is the slug of two boards")
		ids[b.id] = true
		slugs[b.slug] = true
		b.make_read_only()
	boards.make_read_only()
	# The flow starts on the entry's board, whose node is the flow's to find.
	if data.has("entry") and not ids.has(data.entry.boardId):
		return _bad("/entry/boardId", "names no board of the manifest's index")
	return true


func _snapshot(data: Dictionary) -> bool:
	if not _object_at(data, "snapshot", "", true):
		return false
	var s: Dictionary = data.snapshot
	var channel = s.get("channel")
	if typeof(channel) == TYPE_STRING and channel == "release":
		if not (_string_at(s, "id", "/snapshot", true, true) and _string_at(s, "version", "/snapshot", true, true)
				and _string_at(s, "note", "/snapshot", true) and _string_at(s, "publishedAt", "/snapshot", true, true)
				and _string_at(s, "contentHash", "/snapshot", true, true)
				and _none_of(s, ["pulledAt"], "/snapshot", "a release")):
			return false
	elif typeof(channel) == TYPE_STRING and channel == "draft":
		if not (_string_at(s, "pulledAt", "/snapshot", true, true) and _string_at(s, "contentHash", "/snapshot", true, true)
				and _none_of(s, ["id", "version", "note", "publishedAt"], "/snapshot", "a draft")):
			return false
	else:
		return _bad(_at(s, "channel", "/snapshot"), "is not a channel, release or draft")
	s.make_read_only()
	return true


func _generator(data: Dictionary) -> bool:
	if not (_object_at(data, "generator", "", true) and _string_at(data.generator, "name", "/generator", true, true)
			and _string_at(data.generator, "version", "/generator", true, true)):
		return false
	data.generator.make_read_only()
	return true


func _counts(data: Dictionary) -> bool:
	if not _object_at(data, "counts", "", true):
		return false
	for key in ["boards", "components", "connections", "nodes", "variables"]:
		if not _int_at(data.counts, key, "/counts", 0, MAX_INT, true):
			return false
	data.counts.make_read_only()
	return true


# _entry_at checks the entry or the jumper's target of o at key, at the
# pointer at, if it has one: a board's ID and a node's.
func _entry_at(o: Dictionary, key: String, at: String) -> bool:
	if not o.has(key):
		return true
	if not (_object_at(o, key, at, true) and _string_at(o[key], "boardId", at + "/" + key, true, true)
			and _string_at(o[key], "nodeId", at + "/" + key, true, true)):
		return false
	o[key].make_read_only()
	return true


func _position(n: Dictionary, at: String) -> bool:
	if not _object_at(n, "position", at, true):
		return false
	var p: Dictionary = n.position
	for key in ["x", "y"]:
		var v = p.get(key)
		if not (typeof(v) == TYPE_INT or typeof(v) == TYPE_FLOAT and is_finite(v)):
			return _bad(_at(p, key, at + "/position"), "has no %s, a finite number" % key)
	p.make_read_only()
	return true


# _file_object checks that data is an object of the version, the manifest's,
# as a file of a snapshot is.
func _file_object(data, version: int) -> bool:
	if typeof(data) != TYPE_DICTIONARY:
		return _bad("", "is not a JSON object")
	var v = _whole(data.get("schemaVersion"))
	if v == null or v != version:
		return _bad(_at(data, "schemaVersion", ""), "is not the manifest's schemaVersion, %d" % version)
	data.schemaVersion = v
	return true


func _string_at(o: Dictionary, key: String, at: String, required: bool, nonempty: bool = false) -> bool:
	var v = o.get(key)
	if v == null:
		return not required or _bad(at, "has no %s" % key)
	if typeof(v) != TYPE_STRING or nonempty and v == "":
		return _bad(at + "/" + key, "is not a string" if typeof(v) != TYPE_STRING else "is empty")
	return true


func _bool_at(o: Dictionary, key: String, at: String, required: bool) -> bool:
	var v = o.get(key)
	if v == null:
		return not required or _bad(at, "has no %s" % key)
	return typeof(v) == TYPE_BOOL or _bad(at + "/" + key, "is not a bool")


# _int_at checks the integer of o at key, from low to high, and types it as
# an int (§5.8.9).
func _int_at(o: Dictionary, key: String, at: String, low: int, high: int, required: bool) -> bool:
	if not o.has(key):
		return not required or _bad(at, "has no %s" % key)
	var n = _whole(o[key])
	if n == null or n < low or n > high:
		return _bad(at + "/" + key, "is not an integer from %d to %d" % [low, high])
	o[key] = n
	return true


func _object_at(o: Dictionary, key: String, at: String, required: bool) -> bool:
	var v = o.get(key)
	if v == null:
		return not required or _bad(at, "has no %s" % key)
	return typeof(v) == TYPE_DICTIONARY or _bad(at + "/" + key, "is not an object")


func _array_at(o: Dictionary, key: String, at: String) -> bool:
	var v = o.get(key)
	if v == null:
		return _bad(at, "has no %s" % key)
	return typeof(v) == TYPE_ARRAY or _bad(at + "/" + key, "is not an array")


# _none_of checks that o, at the pointer at, has none of keys, which what,
# its variant, does not have.
func _none_of(o: Dictionary, keys: Array, at: String, what: String) -> bool:
	for key in keys:
		if o.has(key):
			return _bad(at + "/" + key, "is a key that %s does not have" % what)
	return true


# _at returns the pointer of o's key, from at, where o has it, or at.
static func _at(o: Dictionary, key: String, at: String) -> String:
	return at + "/" + key if o.has(key) else at


# _escaped returns key as a JSON Pointer names it (RFC 6901): ~ as ~0, and /
# as ~1.
static func _escaped(key: String) -> String:
	return key.replace("~", "~0").replace("/", "~1")


# _whole returns value as an int where it is a whole number within ±MAX_INT,
# written as an int or as a float, as Godot's JSON reads every number, or
# null.
static func _whole(value):
	if typeof(value) == TYPE_INT:
		return value if absi(value) <= MAX_INT else null
	if typeof(value) == TYPE_FLOAT and value == floorf(value) and absf(value) <= float(MAX_INT):
		return int(value)
	return null


# _is_slug reports whether s is a slug: 1 to 64 lowercase letters and
# digits, with single dashes between them.
static func _is_slug(s: String) -> bool:
	if s == "" or s.length() > 64 or s.begins_with("-") or s.ends_with("-") or s.find("--") >= 0:
		return false
	for i in s.length():
		var c := s.unicode_at(i)
		if not (c >= 97 and c <= 122 or c >= 48 and c <= 57 or c == 45):
			return false
	return true


# _shown returns value as JSON writes it, of 80 characters at most, to name
# it in a problem's message.
static func _shown(value) -> String:
	var s := JSON.stringify(value)
	return s if s.length() <= 80 else s.left(77) + "..."


func _bad(pointer: String, message: String) -> bool:
	return _fail(SCHEMA_INVALID, pointer, message)


# _fail records the problem, the first that the loader found, and returns
# false.
func _fail(code: String, pointer: String, message: String) -> bool:
	if problem.is_empty():
		problem = {"code": code, "file": file, "pointer": pointer, "message": message}
	return false


# _none returns null, to fail a function of a value: _none(_bad(...)).
static func _none(_failed: bool):
	return null
