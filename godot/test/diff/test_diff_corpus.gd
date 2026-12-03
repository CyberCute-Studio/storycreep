extends GutTest

# The addon's entity diff (PRD §7.4, §7.5 step 4, FR-SNAP-04, FR-GODOT-03)
# held to the shared diff corpus, schema/diff-corpus, outside the addon's
# project, whose every case the server's diff gives too (server/internal/diff):
# the diff of each pair of file sets, compared with the case's as the corpus's
# README compares two diffs, and the runs of each word case; the plain texts
# of the rich-text vectors, which the diff shows of a text; and the keys of the
# published format that the diff reads, held to the format's schemas.

const EntityDiff := preload("res://addons/storycreep/editor/diff/entity_diff.gd")
const Words := preload("res://addons/storycreep/editor/diff/words.gd")
const Format := preload("res://addons/storycreep/editor/diff/format.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const JsonValues := preload("res://test/support/json_values.gd")
const Timing := preload("res://test/support/timing.gd")

const CORPUS := "../schema/diff-corpus"
const RICH_TEXT := "../schema/rich-text/vectors.json"
const SCHEMAS := "../schema/published/v1"
const HARBOUR := "boards/harbour-intro.json"


# Verifies: FR-GODOT-03/AC7, FR-SNAP-04/AC4
func test_every_case_of_the_corpus_gives_its_diff():
	var cases: Array = _json(CORPUS.path_join("cases.json")).cases
	assert_gt(cases.size(), 0, "the corpus has cases")
	for c in cases:
		var r := EntityDiff.compare(_files_of(c.from), _files_of(c.to))
		if not r.ok:
			fail_test("%s: the diff failed: %s" % [c.name, r])
			continue
		assert_eq(JsonValues.difference(r.diff, c.diff), "", "%s: the diff is the case's" % c.name)


# Verifies: FR-GODOT-03/AC7, FR-SNAP-04/AC4
func test_every_word_case_gives_its_runs():
	var cases: Array = _json(CORPUS.path_join("words.json")).cases
	assert_gt(cases.size(), 0, "the corpus has word cases")
	for c in cases:
		assert_eq(JsonValues.difference(Words.runs(c.before, c.after), c.words), "", "%s: the runs are the case's" % c.name)


# A diff of more than MAX_EDITS tokens deleted and inserted deletes every
# token between those that the texts start and end with alike, and inserts
# the other's, as the corpus's long case does at its bound.
func test_a_text_past_the_edit_bound_is_deleted_and_inserted_whole():
	var before := PackedStringArray()
	var after := PackedStringArray()
	for i in 300:
		before.append("a%d" % i)
		after.append("b%d" % i)
	var runs := Words.runs("start " + " ".join(before) + " end", "start " + " ".join(after) + " end")
	assert_eq(runs.size(), 4)
	assert_eq(runs[0], {"op": "equal", "text": "start "})
	assert_eq(runs[1], {"op": "delete", "text": " ".join(before)})
	assert_eq(runs[2], {"op": "insert", "text": " ".join(after)})
	assert_eq(runs[3], {"op": "equal", "text": " end"})


# Verifies: FR-SNAP-04/AC4
func test_the_plain_text_of_every_rich_text_vector_is_its_own():
	var vectors: Array = _json(RICH_TEXT).valid
	assert_gt(vectors.size(), 0)
	for v in vectors:
		assert_eq(EntityDiff.plain_text(v.segments), v.text, "%s: the plain text" % v.note)


# A depth past the format's deepest list, which no file that validates holds,
# as a game's file changed by hand may, is read as the deepest: the plain
# text of a depth of a billion is not a text of gigabytes.
func test_a_depth_past_the_deepest_list_is_read_as_the_deepest():
	var deepest := EntityDiff.plain_text([{"kind": "item", "depth": 5.0, "list": "bullet"},
		{"kind": "text", "value": "a"}, {"kind": "paragraph", "depth": 5.0}, {"kind": "text", "value": "b"}])
	assert_eq(deepest, "  ".repeat(4) + char(0x2022) + " a\n" + "  ".repeat(5) + "b")
	var started := Time.get_ticks_usec()
	var text := EntityDiff.plain_text([{"kind": "item", "depth": 1e9, "list": "bullet"},
		{"kind": "text", "value": "a"}, {"kind": "paragraph", "depth": 1e9}, {"kind": "text", "value": "b"},
		{"kind": "break"}, {"kind": "text", "value": "c"}])
	var took := (Time.get_ticks_usec() - started) / 1000.0
	assert_eq(text, deepest + "\n" + "  ".repeat(5) + "c")
	assert_lt(took, Timing.bound(100.0), "in a moment: %.1f ms" % took)


# An expression's AST deeper than the format's deepest, which no file that
# validates holds, as a game's file changed by hand may, is read to that
# depth alone, and kept as the file holds it past it, so that the diff, which
# runs on a thread whose stack may be small, never calls itself as deep as
# the file nests: here a thousand levels, which JSON's parser reads.
func test_an_ast_past_the_deepest_is_read_to_the_deepest():
	var deep := "{\"kind\": \"var\", \"name\": \"deep\", \"ref\": \"var_00000000000000000000000002\"}"
	for i in 1000:
		deep = "{\"extra\": %d, \"kind\": \"unary\", \"op\": \"not\", \"operand\": %s}" % [i, deep]
	var ast := ("{\"kind\": \"binary\", \"left\": {\"kind\": \"var\", \"name\": \"top\", "
		+ "\"ref\": \"var_00000000000000000000000001\"}, \"op\": \"and\", \"right\": %s}" % deep)
	var json := JSON.new()
	assert_eq(json.parse(ast), OK, "JSON's parser reads the AST")
	assert_eq(EntityDiff.refs_of(json.data), ["var_00000000000000000000000001"],
		"what the AST names to the format's depth")
	var cleaned = Format.clean(json.data, "AST")
	var n = cleaned.right
	var kept := []
	for depth in range(2, 102):
		if n.has("extra"):
			kept.append(depth)
		n = n.operand
	assert_eq(kept, range(Format.MAX_AST_DEPTH + 1, 102), "a key that the format does not define, past its depth")
	var base := _files_of("base")
	var changed := base.duplicate()
	var board = JSON.parse_string(base[HARBOUR])
	board.nodes[0].onEnter = {"ast": "AST", "source": "top and not deep"}
	changed[HARBOUR] = JSON.stringify(board).replace("\"ast\":\"AST\"", "\"ast\":" + ast)
	assert_true(changed[HARBOUR].contains("\"extra\": 999"))
	var r := EntityDiff.compare(base, changed)
	assert_true(r.ok, str(r))
	if not r.ok:
		return
	var fields := []
	for group in r.diff.boards:
		for change in group.changes:
			if change.id == board.nodes[0].id:
				fields = change.fields
	assert_eq(fields.map(func(f): return [f.field, f.get("after"), f.get("refsChanged")]),
		[["onEnter", "top and not deep", true]])


# An AST that nests arrays in arrays, where the format holds a call's
# arguments or a script's statements, which no file that validates holds, as
# a game's file changed by hand may, is read without the diff calling itself
# once for each array: here two thousand, deeper than Godot lets a script
# call itself, and a thousand in a board's file, which JSON's parser reads
# and the diff compares.
func test_an_ast_of_arrays_in_arrays_is_read_without_calling_itself_as_deep():
	var args = [{"kind": "var", "name": "inner", "ref": "var_00000000000000000000000002"}]
	for i in 2000:
		args = [args]
	var ast := {"kind": "call", "function": "max", "args": [{"kind": "node_ref",
		"ref": "node_00000000000000000000000001"}, args]}
	assert_eq(EntityDiff.refs_of(ast), ["node_00000000000000000000000001", "var_00000000000000000000000002"],
		"what the AST names, in arrays at any depth")
	var base := _files_of("base")
	var changed := base.duplicate()
	var board = JSON.parse_string(base[HARBOUR])
	board.nodes[0].onEnter = {"ast": "AST", "source": "max(inner)"}
	var nested := "[".repeat(1000) + "{\"kind\": \"var\", \"name\": \"inner\", \"ref\": \"%s\"}" % [
		"var_00000000000000000000000002"] + "]".repeat(1000)
	changed[HARBOUR] = JSON.stringify(board).replace("\"ast\":\"AST\"",
		"\"ast\":{\"kind\": \"call\", \"function\": \"max\", \"args\": %s}" % nested)
	var r := EntityDiff.compare(base, changed)
	assert_true(r.ok, str(r).left(500))
	if not r.ok:
		return
	var fields := []
	for group in r.diff.boards:
		for change in group.changes:
			if change.id == board.nodes[0].id:
				fields = change.fields
	assert_eq(fields.map(func(f): return [f.field, f.get("after"), f.get("refsChanged")]),
		[["onEnter", "max(inner)", true]])


# An expression's AST as deep as the format allows, 64 levels, is compared
# whole, as the server's diff compares it: a connection's condition whose
# source is the same and whose deepest variable is another, as one deleted
# and made again of the same name, is modified, what it refers to changed,
# and a node's script of the same depth that is the same is no change. Godot's
# == of two values that nest so deep stops about 50 levels down and reports
# them the same.
func test_an_ast_as_deep_as_the_format_allows_is_compared_whole():
	var source := " and ".join(PackedStringArray(range(Format.MAX_AST_DEPTH).map(func(i): return "v%d" % i)))
	var deepest := {"var_00000000000000000000000001": null, "var_00000000000000000000000009": null}
	for ref in deepest:
		var ast := {"kind": "var", "name": "v0", "ref": ref}
		for i in range(1, Format.MAX_AST_DEPTH):
			ast = {"kind": "binary", "left": ast, "op": "and",
				"right": {"kind": "var", "name": "v%d" % i, "ref": "var_00000000000000000000000002"}}
		deepest[ref] = ast
	var sides := []
	for ref in deepest:
		var files := _files_of("base")
		var board = JSON.parse_string(files[HARBOUR])
		board.connections[0].condition = {"ast": deepest[ref], "source": source}
		board.nodes[0].onEnter = {"ast": deepest["var_00000000000000000000000001"], "source": source}
		files[HARBOUR] = JSON.stringify(board)
		sides.append(files)
	var connection: String = JSON.parse_string(sides[0][HARBOUR]).connections[0].id
	var r := EntityDiff.compare(sides[0], sides[1])
	assert_true(r.ok, str(r))
	if not r.ok:
		return
	var changes := []
	for group in r.diff.boards:
		for change in group.changes:
			changes.append([change.id, change.change, change.get("fields", []).map(func(f): return [f.field,
				f.get("before"), f.get("after"), f.get("refsChanged")])])
	assert_eq(changes, [[connection, "modified", [["condition", source, source, true]]]])
	assert_eq(r.diff.summary.modified, 1, "the node's script of the same AST is no change")


# A side of no files, as a game's before its first pull, has every entity of
# the other added, and the project's own fields with no value before.
func test_a_side_of_no_files_has_every_entity_added():
	var to := _files_of("base")
	var r := EntityDiff.compare(null, to)
	assert_true(r.ok, str(r))
	var d: Dictionary = r.diff
	assert_eq(d.from, {"kind": "none"})
	assert_eq(d.to.kind, "snapshot")
	assert_eq(d.summary.removed + d.summary.modified + d.summary.moved + d.summary.cosmetic, 1,
		"the project's own fields alone are modified")
	assert_eq(d.summary.kinds.project.modified, 1)
	for field in d.project.fields:
		assert_false(field.has("before"), "%s has no value before" % field.field)
	var from_base := EntityDiff.compare(_files_of("base"), to)
	assert_eq(from_base.diff.summary.added, 0)
	var nodes := 0
	for path in to:
		if path.begins_with("boards/"):
			var json := JSON.new()
			json.parse(to[path])
			nodes += json.data.nodes.size()
	assert_eq(d.summary.kinds.node.added, nodes, "every node is added")
	for group in d.boards:
		assert_eq(group.change, "added")
		for change in group.changes:
			assert_eq(change.change, "added")
			assert_false(change.has("fields"), "an added entity lists no fields")


# A side that cannot be read says which side, which file, and why: a file it
# needs that it lacks, one that is not JSON, one of another version of the
# format, and an ID there twice.
func test_a_side_that_cannot_be_read_is_named_with_its_file():
	var base := _files_of("base")
	var missing := base.duplicate()
	missing.erase("boards/harbour-intro.json")
	var r := EntityDiff.compare(missing, base)
	assert_eq([r.ok, r.error, r.side, r.path], [false, EntityDiff.MISSING, "from", "boards/harbour-intro.json"])
	var broken := base.duplicate()
	broken["project/variables.json"] = "{\"variables\": ["
	r = EntityDiff.compare(base, broken)
	assert_eq([r.error, r.side, r.path], [EntityDiff.NOT_JSON, "to", "project/variables.json"])
	broken["project/variables.json"] = null
	r = EntityDiff.compare(base, broken)
	assert_eq([r.error, r.path], [EntityDiff.NOT_JSON, "project/variables.json"], "a file that is not UTF-8")
	var newer := base.duplicate()
	newer["storycreep.json"] = base["storycreep.json"].replace("\"schemaVersion\": 1", "\"schemaVersion\": 2")
	r = EntityDiff.compare(newer, base)
	assert_eq([r.error, r.side, r.path, r.detail], [EntityDiff.OTHER_VERSION, "from", "storycreep.json", "2"])
	# A file that names no version of the format, or one that is no whole
	# number, or that is JSON of no object, holds none of the format.
	for version in ["", "\"schemaVersion\": \"1\",", "\"schemaVersion\": 1.5,"]:
		var unversioned := base.duplicate()
		unversioned["project/settings.json"] = base["project/settings.json"].replace("\"schemaVersion\": 1,", version)
		assert_ne(unversioned["project/settings.json"], base["project/settings.json"])
		r = EntityDiff.compare(base, unversioned)
		assert_eq([r.error, r.side, r.path, r.detail], [EntityDiff.NOT_FORMAT, "to", "project/settings.json", ""],
			version)
	var listed := base.duplicate()
	listed["project/variables.json"] = "[]"
	r = EntityDiff.compare(listed, base)
	assert_eq([r.error, r.side, r.path], [EntityDiff.NOT_FORMAT, "from", "project/variables.json"])
	var twice := base.duplicate()
	var json := JSON.new()
	json.parse(base["project/variables.json"])
	var file: Dictionary = json.data
	file.variables.append(file.variables[0].duplicate())
	twice["project/variables.json"] = JSON.stringify(file)
	r = EntityDiff.compare(twice, base)
	assert_eq([r.error, r.path, r.detail], [EntityDiff.DUPLICATE, "project/variables.json", file.variables[0].id])


# A comparison whose caller cancels it stops with CANCELLED.
func test_a_cancelled_comparison_stops():
	var r := EntityDiff.compare(null, _files_of("base"), func(): return true)
	assert_eq(r, {"ok": false, "error": EntityDiff.CANCELLED})


# The keys that the diff reads of each object of the format, and what each
# holds, are those of the format's schemas: every key that a schema defines
# of an object, but those that it forbids, as a jumper's text, and an
# object or a list of objects where the schema refers to one, so that a key
# that a schema adds fails here rather than go unread.
func test_the_format_table_is_the_schemas():
	var defs := {}
	for name in DirAccess.get_files_at(_repo(SCHEMAS)):
		defs.merge(_json(SCHEMAS.path_join(name))["$defs"])
	var of := {"Node:element": ["Element"], "Node:branch": ["Branch"], "Node:jumper": ["Jumper"],
		"Segment:text": ["SegmentText"], "Segment:mention": ["SegmentMention"],
		"Segment:value": ["SegmentVariable", "SegmentAttribute"], "Segment:break": ["SegmentBreak"],
		"Segment:paragraph": ["SegmentParagraph"], "Segment:item": ["SegmentBulletItem", "SegmentOrderedItem"],
		"AST:lit": ["ASTBool", "ASTInt", "ASTFloat", "ASTString"], "AST:var": ["ASTVar"], "AST:attr": ["ASTAttr"],
		"AST:node_ref": ["ASTNodeRef"], "AST:unary": ["ASTUnary"], "AST:binary": ["ASTBinary"],
		"AST:call": ["ASTCall"], "AST:script": ["ASTScript"], "AST:assign": ["ASTAssign"]}
	# The names that a schema refers to each of the table's objects by.
	var refs := {"AST": ["AST", "ASTExpression", "ASTScript", "ASTStatement", "ASTTarget"]}
	for type in Format.OBJECTS:
		var names: Array = of.get(type, [type])
		var expected := {}
		for name in names:
			assert_true(defs.has(name), "%s: the schemas define %s" % [type, name])
			for variant in defs.get(name, {}).get("oneOf", [defs.get(name, {})]):
				for key in variant.get("properties", {}):
					var property = variant.properties[key]
					if typeof(property) != TYPE_BOOL:
						expected[key] = _held(property, defs)
		var keys: Dictionary = Format.OBJECTS[type]
		assert_eq(_sorted(keys.keys()), _sorted(expected.keys()), "%s: the keys" % type)
		for key in keys:
			var held: String = keys[key]
			var want: String = expected.get(key, "")
			var kind := "scalar"
			if held != Format.SCALAR:
				kind = "list:object" if held.begins_with(Format.LIST) else "object"
			assert_eq(kind, want.get_slice("=", 0), "%s.%s holds %s" % [type, key, held])
			if held != Format.SCALAR:
				var item := held.trim_prefix(Format.LIST)
				assert_has(refs.get(item, [item]), want.get_slice("=", 1), "%s.%s refers to %s" % [type, key, want])
	# Every variant of a union that the schemas have, the table has.
	for union in Format.UNIONS:
		for name in defs:
			if not (name.begins_with(union) or union == "Node" and name in ["Element", "Branch", "Jumper"]):
				continue
			var tag = defs[name].get("properties", {}).get(Format.UNIONS[union], {})
			if typeof(tag) == TYPE_DICTIONARY and tag.has("const"):
				assert_true(Format.OBJECTS.has(union + ":" + tag.const), "%s has the variant %s" % [union, tag.const])


# _held returns what the property property of a schema holds: "scalar", or
# "object=" and the name of the object that it refers to, or "list:object="
# and that name.
static func _held(property: Dictionary, defs: Dictionary) -> String:
	if property.has("$ref"):
		var name: String = property["$ref"].get_file()
		return "object=" + name if _is_object(defs.get(name, {}), defs) else "scalar"
	var items = property.get("items")
	if typeof(items) == TYPE_DICTIONARY and items.has("$ref"):
		var name: String = items["$ref"].get_file()
		return "list:object=" + name if _is_object(defs.get(name, {}), defs) else "scalar"
	return "scalar"


# _is_object reports whether the definition def is an object of keys that the
# format defines, or a union of such objects.
static func _is_object(def: Dictionary, defs: Dictionary) -> bool:
	if def.has("properties"):
		return true
	for variant in def.get("oneOf", []):
		if variant.has("properties") or variant.has("$ref") and _is_object(defs.get(variant["$ref"].get_file(), {}), defs):
			return true
	return false


static func _sorted(items: Array) -> Array:
	var out := items.duplicate()
	out.sort()
	return out


# _files_of returns the files of the corpus's set name, the text of each by its
# path.
static func _files_of(name: String) -> Dictionary:
	var dir := _repo(CORPUS.path_join("sets").path_join(name))
	var out := {}
	for path in Disk.files_under(dir):
		out[path] = Disk.text_of(FileAccess.get_file_as_bytes(dir.path_join(path)))
	return out


# _json returns the JSON of the file at path, of the repository. Godot's
# parser refuses a string that escapes a lone surrogate, as an invalid
# rich-text vector's, so each such escape is read as U+FFFD, as Go's
# encoding/json reads it: no test here reads a string that holds one.
static func _json(path: String):
	var text := FileAccess.get_file_as_string(_repo(path))
	var lone := RegEx.create_from_string("\\\\u[dD][89abAB][0-9a-fA-F]{2}(?!\\\\u[dD][c-fC-F])"
		+ "|(?<!\\\\u[dD][89abAB][0-9a-fA-F]{2})\\\\u[dD][c-fC-F][0-9a-fA-F]{2}")
	text = lone.sub(text, "\\ufffd", true)
	var json := JSON.new()
	var parsed := json.parse(text)
	assert(parsed == OK, path)
	return json.data


# _repo returns the path of path, relative to the repository's root, which
# holds the addon's project.
static func _repo(path: String) -> String:
	return ProjectSettings.globalize_path("res://").path_join(path).simplify_path()
