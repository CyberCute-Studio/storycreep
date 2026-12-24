@tool
extends RefCounted

## The entity-level diff of two snapshots of the published game format (PRD
## §7.4, §7.5 step 4, FR-SNAP-04, FR-GODOT-03), which the Godot addon computes
## of the files that it holds, the game's in res://storycreep/ and the
## release's in the snapshot cache, so that a review needs no request of the
## server's diff and works offline: the same diff as the server's
## (server/internal/diff), which the web app shows, entity by entity, of the
## same structure, its JSON Schema schema/diff/v1/diff.schema.json, and the
## same output for the shared corpus, schema/diff-corpus, which specifies it
## whole and which test_diff_corpus.gd runs (FR-GODOT-03 AC7, FR-SNAP-04 AC4).
##
## compare reads each side's files as the format's consumer reads them, of
## version 1 of the format (format.gd): of a key that an object has twice, the
## last, as Godot's JSON parser keeps it, and a key that the format does not
## define, at any depth, ignored. It compares the entities of the two by their
## IDs: the project's own fields, its manifest's name and slug and its
## settings' entry and signals, and each host function that they declare, by
## its name, as a field of its own; each variable, component type, attribute
## definition, with its component type and its place among the type's as
## fields of its own, componentType and order, and component, with the value
## of each attribute as a field of its own; each board, by its manifest's
## entryNodeId, name, and slug; each node; each branch output, with its
## branch as a field; and each connection. An entity that only to has was
## added, one that only from has removed, a node or a connection that both
## have on different boards moved, and one whose fields differ modified, a
## node's whose position alone differs cosmetic. Two values are the same where
## they are one JSON value: Godot's parser reads every number as a double,
## which compares 2 and 2.0, and -0 and 0, as one, as the corpus's README
## reads them. A field's value is shown as its file holds it, but a rich
## text's, which is its plain text, with the word-level diff of the two
## (words.gd), and an expression's, which is its source, with whether what its
## AST names changed.
##
## A file whose text is the same on both sides holds nothing that changed, so
## compare reads it on neither; and of the boards' files that differ it reads
## into fields only the nodes and connections that differ, or that one side
## alone has, or that are on different boards, as the server's diff does, so
## that two releases of a large project that differ in a few thousand
## entities compare in a second or two (AC4).
##
## The side from may be null, of no files, as a game's before its first pull:
## every entity of to was then added, and the project's own fields are
## after's alone.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd). Nothing of it touches the scene tree, so a thread may run it
## (diff_job.gd).

const Format := preload("format.gd")
const Words := preload("words.gd")

## What happened to an entity, the change of a change.
const ADDED := "added"
const REMOVED := "removed"
const MODIFIED := "modified"
const MOVED := "moved"

## The kinds of the entities, the kind of a change, and the keys of the
## summary's counts of each.
const KIND_VARIABLE := "variable"
const KIND_COMPONENT_TYPE := "component_type"
const KIND_ATTRIBUTE := "attribute"
const KIND_COMPONENT := "component"
const KIND_BOARD := "board"
const KIND_NODE := "node"
const KIND_BRANCH_OUTPUT := "branch_output"
const KIND_CONNECTION := "connection"
const KIND_PROJECT := "project"
const KINDS := [KIND_ATTRIBUTE, KIND_BOARD, KIND_BRANCH_OUTPUT, KIND_COMPONENT, KIND_COMPONENT_TYPE, KIND_CONNECTION,
	KIND_NODE, KIND_PROJECT, KIND_VARIABLE]

## The kinds of a side, as its manifest's snapshot has it: a release, or the
## draft; and NONE, a side of no files, as a game's before its first pull,
## which only the addon's diff has.
const SIDE_SNAPSHOT := "snapshot"
const SIDE_DRAFT := "draft"
const SIDE_NONE := "none"

## The paths of a snapshot's files that compare reads, but for its boards',
## which its manifest names.
const MANIFEST := "storycreep.json"
const SETTINGS := "project/settings.json"
const VARIABLES := "project/variables.json"
const COMPONENT_TYPES := "project/component_types.json"
const COMPONENTS := "project/components.json"
## The files that compare reads of every side but a side of none.
const PROJECT_FILES := [MANIFEST, SETTINGS, VARIABLES, COMPONENT_TYPES, COMPONENTS]

## The problems of a side that compare cannot read: it has no file at a path
## that it needs; a file is not JSON, as one that is not UTF-8; a file is of
## another version of the format than format.gd's, which "detail" names; a
## file holds something otherwise than the format does; or an entity's ID is
## there twice, which "detail" names. CANCELLED is a comparison that its
## caller cancelled.
const MISSING := "missing"
const NOT_JSON := "not_json"
const OTHER_VERSION := "other_version"
const NOT_FORMAT := "not_format"
const DUPLICATE := "duplicate"
const CANCELLED := "cancelled"

## The deepest that a list nests in a rich text of the format
## (schema/rich-text/README.md), which plain_text reads a depth as at most.
const MAX_DEPTH := 5

# ATTRIBUTE is what the name of a field of a component's value of an
# attribute starts with, before the attribute definition's ID: no field of
# the format has a colon in its name, and the names sort as the corpus's
# README sorts the fields, the attributes by their IDs.
const _ATTRIBUTE := "attributes:"
# _FUNCTION is what the name of a field of a host function that the project
# declares starts with, before the function's name, as _ATTRIBUTE is of an
# attribute's.
const _FUNCTION := "functions:"


## Returns the diff of the snapshot whose files are from into the one whose
## files are to, each the text of each file by its path, the text of a file
## that is not UTF-8 null, or from null for a side of no files, both at the
## version schema of the published format, whose objects format.gd lists, of
## which every file of both sides must be (OTHER_VERSION): {"ok": true,
## "diff": the diff, as schema/diff/v1/diff.schema.json has it, never
## truncated, but that a side of no files is {"kind": SIDE_NONE}}, or {"ok":
## false, "error": a problem of a side, with "side", "from" or "to", "path",
## the file, and "detail", or CANCELLED}. cancelled, if valid, is called
## before each entity that compare reads or compares, and as it compares the
## words of a text (Words.runs), and the comparison stops once it returns
## true, which it then returns whenever it is called again, as a job's does
## (diff_job.gd).
static func compare(from, to: Dictionary, cancelled: Callable = Callable(),
		schema: int = Format.SCHEMA_VERSION) -> Dictionary:
	var c := {"failure": {}, "cancelled": cancelled, "schema": schema}
	c.from = _read(c, "from", from)
	if c.failure.is_empty():
		c.to = _read(c, "to", to)
	if not c.failure.is_empty():
		return c.failure
	c.d = {"boards": [], "from": _ref(c.from), "schemaVersion": schema, "summary": _summary(),
		"to": _ref(c.to), "truncated": false, "project": {"attributes": [], "componentTypes": [],
			"components": [], "fields": [], "omitted": 0, "variables": []}}
	_project(c)
	if c.failure.is_empty():
		_variables(c)
	if c.failure.is_empty():
		_component_types(c)
	if c.failure.is_empty():
		_components(c)
	if c.failure.is_empty():
		_boards(c)
	# The words of the last text that it compared may have stopped as it was
	# cancelled, which left the change without them.
	if _stopped(c):
		return c.failure
	return {"ok": true, "diff": c.d}


## Returns the plain text of a rich text's segments, as
## schema/rich-text/README.md derives it: its texts and mentions' names as
## they are, each value as its name in braces, a line feed for each paragraph
## and line break, and for each list item but one that is the first segment,
## with two spaces for each level of indentation, and a list item's bullet or
## number. A depth is read as MAX_DEPTH at most, the deepest that a list of
## the format nests, so that a file changed by hand to hold a depth of
## millions, which no file that validates holds, cannot have it build a text
## of gigabytes.
static func plain_text(segments) -> String:
	if typeof(segments) != TYPE_ARRAY:
		return ""
	var parts := PackedStringArray()
	var depth := 0
	for i in segments.size():
		var s = segments[i]
		if typeof(s) != TYPE_DICTIONARY:
			continue
		match s.get("kind"):
			"text", "mention":
				parts.append(_string(s.get("value")))
			"value":
				parts.append("{" + _string(s.get("name")) + "}")
			"break":
				parts.append("\n" + _indent(depth))
			"paragraph":
				depth = clampi(_int(s.get("depth")), 0, MAX_DEPTH)
				parts.append("\n" + _indent(depth))
			"item":
				depth = clampi(_int(s.get("depth")), 0, MAX_DEPTH)
				if i > 0:
					parts.append("\n")
				parts.append(_indent(depth - 1))
				if s.get("list") == "ordered":
					parts.append(str(_int(s.get("number"))) + ". ")
				else:
					parts.append(char(0x2022) + " ")
	return "".join(parts)


## Returns what the AST ast names, each once, sorted: the ID of each variable
## and node that it names, and of each component's attribute, the component's
## ID, a period, and the attribute definition's. An AST deeper than the
## format's deepest, Format.MAX_AST_DEPTH, which no file that validates
## holds, is read to that depth alone, as Format.clean reads it. It walks the
## AST itself, a node at a time, without calling itself, as _equal compares:
## an array, which the format holds of a call's arguments and a script's
## statements, is no node and adds no depth, and a file changed by hand may
## nest arrays in arrays a thousand levels deep, as JSON's parser reads them,
## which the diff's thread, whose stack may be small (diff_job.gd), never
## calls itself as deep as.
static func refs_of(ast) -> Array:
	var found := {}
	# Each value yet to walk, with the depth of the AST that holds it.
	var pending := [[ast, 0]]
	while not pending.is_empty():
		var top: Array = pending.pop_back()
		var n = top[0]
		var depth: int = top[1]
		if typeof(n) == TYPE_ARRAY:
			for item in n:
				pending.append([item, depth])
			continue
		if typeof(n) != TYPE_DICTIONARY or depth >= Format.MAX_AST_DEPTH:
			continue
		depth += 1
		match n.get("kind"):
			"var", "node_ref":
				found[_string(n.get("ref"))] = true
			"attr":
				found[_string(n.get("ref")) + "." + _string(n.get("attribute"))] = true
			"unary":
				pending.append([n.get("operand"), depth])
			"binary":
				pending.append([n.get("left"), depth])
				pending.append([n.get("right"), depth])
			"call":
				pending.append([n.get("args"), depth])
			"script":
				pending.append([n.get("statements"), depth])
			"assign":
				pending.append([n.get("target"), depth])
				pending.append([n.get("value"), depth])
	var out := found.keys()
	out.sort()
	return out


## Returns the summary of a diff of no change: each count 0.
static func _summary() -> Dictionary:
	var kinds := {}
	for kind in KINDS:
		kinds[kind] = _counts()
	var out := _counts()
	out.kinds = kinds
	return out


static func _counts() -> Dictionary:
	return {"added": 0, "cosmetic": 0, "modified": 0, "moved": 0, "removed": 0}


## Counts a change of the kind kind, what happened to it, cosmetic or not,
## in summary: a modified change that is cosmetic as cosmetic alone.
static func _count(summary: Dictionary, kind: String, change: String, cosmetic: bool) -> void:
	var key := change
	if change == MODIFIED and cosmetic:
		key = "cosmetic"
	summary[key] += 1
	summary.kinds[kind][key] += 1


# _read returns the side name of files, as compare takes them, with its
# manifest, its settings, and its boards by their IDs, as its manifest's
# boards index has them, or sets c's failure.
static func _read(c: Dictionary, name: String, files) -> Dictionary:
	var s := {"name": name, "files": {}, "none": files == null, "manifest": {}, "settings": {}, "boards": {},
		"parsed": {}, "definitions": null}
	if files == null:
		return s
	s.files = files
	var manifest = _decode(c, s, MANIFEST)
	if manifest == null:
		return s
	var settings = _decode(c, s, SETTINGS)
	if settings == null:
		return s
	var boards = manifest.get("boards")
	if typeof(boards) != TYPE_ARRAY or typeof(manifest.get("project")) != TYPE_DICTIONARY \
			or typeof(manifest.get("snapshot")) != TYPE_DICTIONARY:
		_fail(c, s, MANIFEST, NOT_FORMAT)
		return s
	for b in boards:
		if typeof(b) != TYPE_DICTIONARY or typeof(b.get("id")) != TYPE_STRING or typeof(b.get("file")) != TYPE_STRING:
			_fail(c, s, MANIFEST, NOT_FORMAT)
			return s
		if not files.has(b.file):
			_fail(c, s, b.file, MISSING)
			return s
		if s.boards.has(b.id):
			_fail(c, s, MANIFEST, DUPLICATE, b.id)
			return s
		s.boards[b.id] = b
	s.manifest = manifest
	s.settings = settings
	return s


# _decode returns the JSON object of the side's file at path, read once, or
# null, having set c's failure: the side has no such file (MISSING), its text
# is not JSON (NOT_JSON), or JSON of no object (NOT_FORMAT), or, where
# versioned is set, the version of the format that it names is not the one
# compared at: another version, a whole number (OTHER_VERSION), or none, as
# of a file that has no schemaVersion, or one that is not a whole number
# (NOT_FORMAT). A board's file is read for its nodes and connections alone,
# as the server's diff reads it, whose version its manifest's names.
static func _decode(c: Dictionary, s: Dictionary, path: String, versioned: bool = true):
	if s.parsed.has(path):
		return s.parsed[path]
	if not s.files.has(path):
		_fail(c, s, path, MISSING)
		return null
	var text = s.files[path]
	var json := JSON.new()
	if typeof(text) != TYPE_STRING or json.parse(text) != OK:
		_fail(c, s, path, NOT_JSON)
		return null
	if typeof(json.data) != TYPE_DICTIONARY:
		_fail(c, s, path, NOT_FORMAT)
		return null
	var data: Dictionary = json.data
	var version = data.get("schemaVersion")
	if versioned and not (typeof(version) == TYPE_FLOAT and version == c.schema):
		if typeof(version) == TYPE_FLOAT and version == floorf(version) and absf(version) < 1e15:
			_fail(c, s, path, OTHER_VERSION, str(int(version)))
		else:
			_fail(c, s, path, NOT_FORMAT)
		return null
	s.parsed[path] = data
	return data


static func _fail(c: Dictionary, s: Dictionary, path: String, error: String, detail: String = "") -> void:
	if c.failure.is_empty():
		c.failure = {"ok": false, "error": error, "side": s.name, "path": path, "detail": detail}


# _stopped reports whether the comparison failed, or its caller cancelled
# it, which it asks on every call, before each entity that compare reads or
# compares, and sets c's failure if so: an entity's change may take tens of
# milliseconds, and Cancel waits for one at most, but for the words of a
# text, which look at whether they were cancelled as they are compared
# (Words.runs), since those of a text of a megabyte take a second.
static func _stopped(c: Dictionary) -> bool:
	if not c.failure.is_empty():
		return true
	if not c.cancelled.is_valid() or not c.cancelled.call():
		return false
	c.failure = {"ok": false, "error": CANCELLED}
	return true


# _ref returns the side as a diff names it, as its manifest's snapshot has
# it.
static func _ref(s: Dictionary) -> Dictionary:
	if s.none:
		return {"kind": SIDE_NONE}
	var snap: Dictionary = s.manifest.snapshot
	var out := {"kind": SIDE_DRAFT if snap.get("channel") == "draft" else SIDE_SNAPSHOT,
		"contentHash": _string(snap.get("contentHash"))}
	if out.kind == SIDE_SNAPSHOT:
		for key in ["id", "version"]:
			if _string(snap.get(key)) != "":
				out[key] = snap[key]
	return out


# _same reports whether the file at the path from_path of the from side and
# the one at to_path of the to side are the same text, which holds nothing
# that changed.
static func _same(c: Dictionary, from_path: String, to_path: String) -> bool:
	var f = c.from.files.get(from_path)
	var t = c.to.files.get(to_path)
	return typeof(f) == TYPE_STRING and typeof(t) == TYPE_STRING and f == t


# _fields returns the members of value, an object of the format as
# Format.clean returns it, but those of the names drop, as fields: each its
# value, raw, by which two are compared, and show, what a change shows of it.
static func _fields(value, drop: Array) -> Dictionary:
	var out := {}
	if typeof(value) != TYPE_DICTIONARY:
		return out
	for key in value:
		if not key in drop:
			out[key] = {"raw": value[key], "show": value[key]}
	return out


# _rich_text marks the field name of fs, a rich text, if fs has it, as one
# whose value is shown as its plain text, with the words of its change, and
# returns the plain text, or "".
static func _rich_text(fs: Dictionary, name: String) -> String:
	if not fs.has(name) or typeof(fs[name].raw) != TYPE_DICTIONARY:
		return ""
	var plain := plain_text(fs[name].raw.get("segments"))
	fs[name].show = plain
	fs[name].text = plain
	return plain


# _expression marks the field name of fs, an expression, a condition or a
# script, if fs has it, as one whose value is shown as its source, with
# whether what it names changed.
static func _expression(fs: Dictionary, name: String) -> void:
	if not fs.has(name) or typeof(fs[name].raw) != TYPE_DICTIONARY:
		return
	var value: Dictionary = fs[name].raw
	fs[name].show = _string(value.get("source"))
	fs[name].refs = refs_of(value.get("ast"))


# _changes returns the changes of the fields from into to, sorted by name, a
# component's attributes by their IDs, and the words of a text's change,
# which stop at once, without their runs, once cancelled returns true.
static func _changes(from: Dictionary, to: Dictionary, cancelled: Callable = Callable()) -> Array:
	var out := []
	for name in _union(from, to):
		var in_from := from.has(name)
		var in_to := to.has(name)
		var f: Dictionary = from.get(name, {})
		var t: Dictionary = to.get(name, {})
		if in_from and in_to and _equal(f.raw, t.raw):
			continue
		var change := {"field": name}
		if name.begins_with(_ATTRIBUTE):
			change.field = "attributes"
			change.attribute = name.substr(_ATTRIBUTE.length())
		elif name.begins_with(_FUNCTION):
			change.field = "functions"
			change.function = name.substr(_FUNCTION.length())
		if in_from:
			change.before = f.show
		if in_to:
			change.after = t.show
		if f.has("text") or t.has("text"):
			var runs := Words.runs(String(f.get("text", "")), String(t.get("text", "")), cancelled)
			if not runs.is_empty():
				change.words = runs
		if f.has("refs") or t.has("refs"):
			change.refsChanged = f.get("refs", []) != t.get("refs", [])
		out.append(change)
	return out


# _equal reports whether a and b are one JSON value: arrays and dictionaries
# by what they hold, and numbers, which Godot's parser reads as doubles, by
# their values, -0 as 0. It compares what arrays and dictionaries hold itself,
# a pair of values at a time, without calling itself: Godot's == of two that
# nest about 50 deep, as an expression's AST that the format allows 64 deep
# (Format.MAX_AST_DEPTH) does in its node or connection, stops there, prints
# an error to the editor's Output, and reports what it did not compare as
# the same.
static func _equal(a, b) -> bool:
	var pending := [a, b]
	while not pending.is_empty():
		var y = pending.pop_back()
		var x = pending.pop_back()
		var type := typeof(x)
		if type != typeof(y):
			return false
		if type == TYPE_DICTIONARY:
			if x.size() != y.size():
				return false
			for key in x:
				if not y.has(key):
					return false
				if not _push(pending, x[key], y[key]):
					return false
		elif type == TYPE_ARRAY:
			if x.size() != y.size():
				return false
			for i in x.size():
				if not _push(pending, x[i], y[i]):
					return false
		elif x != y:
			return false
	return true


# _push adds u and v, the values of two arrays or dictionaries at one place,
# to the pairs that _equal has yet to compare, where u is an array or a
# dictionary, or else compares them at once, and reports whether they may
# be the same.
static func _push(pending: Array, u, v) -> bool:
	var type := typeof(u)
	if type == TYPE_DICTIONARY or type == TYPE_ARRAY:
		pending.append(u)
		pending.append(v)
		return true
	return type == typeof(v) and u == v


# _union returns the keys of a and b, each once, sorted.
static func _union(a: Dictionary, b: Dictionary) -> Array:
	var out := a.keys()
	for key in b:
		if not a.has(key):
			out.append(key)
	out.sort()
	return out


# _change returns the change of the entity id of the kind kind from f into
# t, either of which may be null, or {} if it did not change; cancelled is
# compare's, which the words of its texts' changes look at.
static func _change(kind: String, id: String, f, t, cancelled: Callable = Callable()) -> Dictionary:
	var e: Dictionary
	if f == null:
		e = t.show.duplicate()
		e.change = ADDED
	elif t == null:
		e = f.show.duplicate()
		e.change = REMOVED
	else:
		e = t.show.duplicate()
		var fields := _changes(f.fields, t.fields, cancelled)
		# A branch output is on its branch's board, whose move is the
		# branch's, and one that another board's branch holds is that
		# branch's, its branch a field: the output itself is modified, if at
		# all, on whichever boards.
		if f.board != t.board and kind != KIND_BRANCH_OUTPUT:
			e.change = MOVED
		elif fields.is_empty():
			return {}
		else:
			e.change = MODIFIED
			var cosmetic := true
			for field in fields:
				if field.field != "position":
					cosmetic = false
			if cosmetic:
				e.cosmetic = true
		if not fields.is_empty():
			e.fields = fields
	e.kind = kind
	e.id = id
	return e


# _list adds to out the changes of the entities of the kind kind, from from
# into to, each by its ID, sorted by ID, and counts them.
static func _list(c: Dictionary, out: Array, kind: String, from: Dictionary, to: Dictionary) -> void:
	for id in _union(from, to):
		if _stopped(c):
			return
		var e := _change(kind, id, from.get(id), to.get(id), c.cancelled)
		if not e.is_empty():
			out.append(e)
			_count(c.d.summary, kind, e.change, e.get("cosmetic", false))


# _show returns what a change shows of an entity of names, by their keys:
# each that is a string that is not empty.
static func _show(names: Dictionary) -> Dictionary:
	var out := {}
	for key in names:
		if typeof(names[key]) == TYPE_STRING and names[key] != "":
			out[key] = names[key]
	return out


# _items returns the array of the key key of the side's file at path, or
# null, having set c's failure, where the file has none.
static func _items(c: Dictionary, s: Dictionary, path: String, key: String):
	var file = _decode(c, s, path)
	if file == null:
		return null
	var items = file.get(key)
	if typeof(items) != TYPE_ARRAY:
		_fail(c, s, path, NOT_FORMAT)
		return null
	return items


# _identified reports whether item is an object with a string ID, which out
# does not hold yet, having set c's failure, of the side's file at path,
# where it is not.
static func _identified(c: Dictionary, s: Dictionary, path: String, item, out: Dictionary) -> bool:
	if typeof(item) != TYPE_DICTIONARY or typeof(item.get("id")) != TYPE_STRING:
		_fail(c, s, path, NOT_FORMAT)
		return false
	if out.has(item.id):
		_fail(c, s, path, DUPLICATE, item.id)
		return false
	return true


# _project adds the changes of the project's own fields.
static func _project(c: Dictionary) -> void:
	var from := _project_fields(c, c.from)
	var to := _project_fields(c, c.to)
	if not c.failure.is_empty():
		return
	var changes := _changes(from, to)
	if not changes.is_empty():
		c.d.project.fields = changes
		_count(c.d.summary, KIND_PROJECT, MODIFIED, false)


# _project_fields returns the project's own fields of the side s, or sets c's
# failure of settings whose functions are not the format's.
static func _project_fields(c: Dictionary, s: Dictionary) -> Dictionary:
	var out := {}
	if s.none:
		return out
	var project: Dictionary = s.manifest.project
	var signals = s.settings.get("signals")
	if signals == null:
		signals = []
	var values := {"name": _string(project.get("name")), "slug": _string(project.get("slug")), "signals": signals}
	if s.settings.has("entry"):
		values.entry = Format.clean(s.settings.entry, "Entry")
	var functions = s.settings.get("functions", [])
	if typeof(functions) != TYPE_ARRAY:
		_fail(c, s, SETTINGS, NOT_FORMAT)
		return out
	for f in functions:
		if typeof(f) != TYPE_DICTIONARY or typeof(f.get("name")) != TYPE_STRING:
			_fail(c, s, SETTINGS, NOT_FORMAT)
			return out
		if values.has(_FUNCTION + f.name):
			_fail(c, s, SETTINGS, DUPLICATE, f.name)
			return out
		values[_FUNCTION + f.name] = Format.clean(f, "Function")
	for key in values:
		out[key] = {"raw": values[key], "show": values[key]}
	return out


# _variables adds the changes of the variables.
static func _variables(c: Dictionary) -> void:
	if _same(c, VARIABLES, VARIABLES):
		return
	var sides := []
	for s in [c.from, c.to]:
		var out := {}
		sides.append(out)
		if s.none:
			continue
		var items = _items(c, s, VARIABLES, "variables")
		if items == null:
			return
		for v in items:
			if _stopped(c) or not _identified(c, s, VARIABLES, v, out):
				return
			var fs := _fields(Format.clean(v, "Variable"), ["id"])
			# A board variable's resetOnEnter of false is one that the format
			# leaves out.
			if fs.has("resetOnEnter") and _equal(fs.resetOnEnter.raw, false):
				fs.erase("resetOnEnter")
			out[v.id] = {"board": "", "fields": fs, "show": _show({"key": v.get("key"), "type": v.get("type")})}
	_list(c, c.d.project.variables, KIND_VARIABLE, sides[0], sides[1])


# _component_types adds the changes of the component types and of their
# attribute definitions.
static func _component_types(c: Dictionary) -> void:
	if _same(c, COMPONENT_TYPES, COMPONENT_TYPES):
		return
	var types := []
	var attributes := []
	for s in [c.from, c.to]:
		var side_types := {}
		var side_attributes := {}
		types.append(side_types)
		attributes.append(side_attributes)
		if s.none:
			continue
		var items = _items(c, s, COMPONENT_TYPES, "componentTypes")
		if items == null:
			return
		for t in items:
			if _stopped(c) or not _identified(c, s, COMPONENT_TYPES, t, side_types):
				return
			var cleaned = Format.clean(t, "ComponentType")
			side_types[t.id] = {"board": "", "fields": _fields(cleaned, ["id", "attributes"]),
				"show": _show({"key": t.get("key"), "name": t.get("name")})}
			var definitions = cleaned.get("attributes", [])
			if typeof(definitions) != TYPE_ARRAY:
				_fail(c, s, COMPONENT_TYPES, NOT_FORMAT)
				return
			for i in definitions.size():
				var a = definitions[i]
				if not _identified(c, s, COMPONENT_TYPES, a, side_attributes):
					return
				var fs := _fields(a, ["id"])
				fs.componentType = {"raw": t.id, "show": t.id}
				fs.order = {"raw": i, "show": i}
				side_attributes[a.id] = {"board": "", "fields": fs,
					"show": _show({"componentType": t.id, "key": a.get("key"), "name": a.get("name")})}
	_list(c, c.d.project.componentTypes, KIND_COMPONENT_TYPE, types[0], types[1])
	if c.failure.is_empty():
		_list(c, c.d.project.attributes, KIND_ATTRIBUTE, attributes[0], attributes[1])


# _components adds the changes of the components, each value of an
# attribute a field of its own. A value is compared as a double, a string,
# or a boolean, as its declaration's type reads it, so the declaration is
# not read.
static func _components(c: Dictionary) -> void:
	if _same(c, COMPONENTS, COMPONENTS):
		return
	var sides := []
	for s in [c.from, c.to]:
		var out := {}
		sides.append(out)
		if s.none:
			continue
		var items = _items(c, s, COMPONENTS, "components")
		if items == null:
			return
		for cmp in items:
			if _stopped(c) or not _identified(c, s, COMPONENTS, cmp, out):
				return
			var cleaned = Format.clean(cmp, "Component")
			var fs := _fields(cleaned, ["id", "attributes"])
			var values = cleaned.get("attributes", {})
			if typeof(values) == TYPE_DICTIONARY:
				for id in values:
					fs[_ATTRIBUTE + String(id)] = {"raw": values[id], "show": values[id]}
			out[cmp.id] = {"board": "", "fields": fs, "show": _show({"key": cmp.get("key"), "name": cmp.get("name")})}
	_list(c, c.d.project.components, KIND_COMPONENT, sides[0], sides[1])


# _boards adds the changes of the boards and of what they hold. It reads the
# boards' files whose texts differ between the two sides, or that one side
# alone has, for their nodes and connections (_elements), and reads into
# fields only those that one side alone has, that are on different boards,
# or that differ, and the branch outputs of those, since a node or a
# connection that is the same on the same board has the same fields, and a
# branch the same outputs, and every other has a change.
static func _boards(c: Dictionary) -> void:
	var changed := []
	for id in _union(c.from.boards, c.to.boards):
		var f = c.from.boards.get(id)
		var t = c.to.boards.get(id)
		if f != null and t != null and _same(c, f.file, t.file):
			continue
		changed.append(id)
	var from_elements := _elements(c, c.from, changed)
	var to_elements := _elements(c, c.to, changed)
	if not c.failure.is_empty():
		return
	var from := {"nodes": {}, "outputs": {}, "connections": {}}
	var to := {"nodes": {}, "outputs": {}, "connections": {}}
	for key in ["nodes", "connections"]:
		var f_items: Dictionary = from_elements[key]
		var t_items: Dictionary = to_elements[key]
		for id in _union(f_items, t_items):
			if _stopped(c):
				return
			var f = f_items.get(id)
			var t = t_items.get(id)
			if f != null and t != null and f.board == t.board and _equal(f.raw, t.raw):
				continue
			for pair in [[f, from, c.from], [t, to, c.to]]:
				if pair[0] == null:
					continue
				if key == "nodes":
					_read_node(c, pair[2], pair[0], pair[1])
				else:
					_read_connection(pair[0], pair[1])
				if not c.failure.is_empty():
					return
	# A board's group names it as the to side has it, or as the from side has
	# it where the to side does not have it.
	var groups := {}
	for id in changed:
		var f = c.from.boards.get(id)
		var t = c.to.boards.get(id)
		var change := ""
		var fields := []
		if f == null:
			change = ADDED
		elif t == null:
			change = REMOVED
		else:
			fields = _changes(_board_fields(f), _board_fields(t))
			if not fields.is_empty():
				change = MODIFIED
		if change != "":
			var g := _group(c, groups, id)
			g.change = change
			if not fields.is_empty():
				g.fields = fields
			_count(c.d.summary, KIND_BOARD, change, false)
	for k in [[KIND_NODE, "nodes"], [KIND_BRANCH_OUTPUT, "outputs"], [KIND_CONNECTION, "connections"]]:
		var f_entities: Dictionary = from[k[1]]
		var t_entities: Dictionary = to[k[1]]
		for id in _union(f_entities, t_entities):
			if _stopped(c):
				return
			var f = f_entities.get(id)
			var t = t_entities.get(id)
			var e := _change(k[0], id, f, t, c.cancelled)
			if e.is_empty():
				continue
			if e.change == MOVED:
				e.fromBoard = _board_ref(c.from, f.board)
				e.toBoard = _board_ref(c.to, t.board)
			_group(c, groups, t.board if t != null else f.board).changes.append(e)
			_count(c.d.summary, k[0], e.change, e.get("cosmetic", false))
	var ids := groups.keys()
	ids.sort()
	for id in ids:
		c.d.boards.append(groups[id])


# _board_fields returns the fields of a board, of its manifest's entry in
# the boards index: its entryNodeId, where it has one, its name, and its
# slug.
static func _board_fields(b: Dictionary) -> Dictionary:
	var values := {"name": _string(b.get("name")), "slug": _string(b.get("slug"))}
	if _string(b.get("entryNodeId")) != "":
		values.entryNodeId = b.entryNodeId
	var out := {}
	for key in values:
		out[key] = {"raw": values[key], "show": values[key]}
	return out


# _board_ref returns the board id of the side s as a diff names it.
static func _board_ref(s: Dictionary, id: String) -> Dictionary:
	var b: Dictionary = s.boards.get(id, {})
	return {"id": id, "name": _string(b.get("name")), "slug": _string(b.get("slug"))}


# _group returns the group of the board id, which it adds to groups, by
# their IDs, if it is not there yet.
static func _group(c: Dictionary, groups: Dictionary, id: String) -> Dictionary:
	if not groups.has(id):
		var s: Dictionary = c.to if c.to.boards.has(id) else c.from
		groups[id] = {"board": _board_ref(s, id), "changes": [], "omitted": 0}
	return groups[id]


# _elements returns the nodes and the connections of the side's boards of the
# IDs ids that it has, by their IDs, each {"board", "raw": its object as its
# board's file holds it}: {"nodes", "connections"}.
#
# Reading every board's file of a large project takes a while, so it looks
# at whether its caller cancelled it before each, and as it reads what each
# holds, as compare does as it compares the entities.
static func _elements(c: Dictionary, s: Dictionary, ids: Array) -> Dictionary:
	var out := {"nodes": {}, "connections": {}}
	for id in ids:
		var b = s.boards.get(id)
		if _stopped(c):
			return out
		if b == null:
			continue
		for key in ["nodes", "connections"]:
			var items = _decode(c, s, b.file, false)
			if items != null:
				items = items.get(key)
				if typeof(items) != TYPE_ARRAY:
					_fail(c, s, b.file, NOT_FORMAT)
			if not c.failure.is_empty():
				return out
			for item in items:
				if _stopped(c) or not _identified(c, s, b.file, item, out[key]):
					return out
				out[key][item.id] = {"board": id, "raw": item}
	return out


# _read_node reads the node e, of the side s, into the nodes of into, and a
# branch's outputs into its outputs, or sets c's failure.
static func _read_node(c: Dictionary, s: Dictionary, e: Dictionary, into: Dictionary) -> void:
	var node: Dictionary = e.raw
	var type = node.get("type")
	if not type in ["element", "branch", "jumper"]:
		_fail(c, s, s.boards[e.board].file, NOT_FORMAT, node.id)
		return
	var cleaned: Dictionary = Format.clean(node, "Node")
	# A coordinate of -0 is 0, which Godot compares as 0 already, and which a
	# change shows as 0, as the server's does.
	var position = cleaned.get("position")
	if typeof(position) == TYPE_DICTIONARY:
		for axis in ["x", "y"]:
			if typeof(position.get(axis)) == TYPE_FLOAT and position[axis] == 0.0:
				position[axis] = 0.0
	var fs := _fields(cleaned, ["id", "outputs"])
	# An element's tags of [] are tags that the format leaves out.
	if fs.has("tags") and typeof(fs.tags.raw) == TYPE_ARRAY and fs.tags.raw.is_empty():
		fs.erase("tags")
	var names := {"type": type, "title": cleaned.get("title")}
	if type == "element":
		_rich_text(fs, "text")
		var text = cleaned.get("text")
		if typeof(text) == TYPE_DICTIONARY:
			names.preview = text.get("preview")
	for script in ["onEnter", "onExit"]:
		_expression(fs, script)
	into.nodes[node.id] = {"board": e.board, "fields": fs, "show": _show(names)}
	if type != "branch":
		return
	var outputs = cleaned.get("outputs", [])
	if typeof(outputs) != TYPE_ARRAY:
		_fail(c, s, s.boards[e.board].file, NOT_FORMAT, node.id)
		return
	for o in outputs:
		if not _identified(c, s, s.boards[e.board].file, o, into.outputs):
			return
		var ofs := _fields(o, ["id"])
		ofs.branch = {"raw": node.id, "show": node.id}
		_expression(ofs, "condition")
		into.outputs[o.id] = {"board": e.board, "fields": ofs, "show": {"branch": node.id}}


# _read_connection reads the connection e into the connections of into.
static func _read_connection(e: Dictionary, into: Dictionary) -> void:
	var cleaned: Dictionary = Format.clean(e.raw, "Connection")
	var fs := _fields(cleaned, ["id"])
	var names := {"from": cleaned.get("from"), "to": cleaned.get("to"), "label": _rich_text(fs, "label")}
	for expression in ["condition", "onTraverse"]:
		_expression(fs, expression)
	into.connections[e.raw.id] = {"board": e.board, "fields": fs, "show": _show(names)}


static func _string(value) -> String:
	return value if typeof(value) == TYPE_STRING else ""


static func _int(value) -> int:
	return int(value) if typeof(value) in [TYPE_INT, TYPE_FLOAT] else 0


static func _indent(n: int) -> String:
	return "  ".repeat(maxi(n, 0))
