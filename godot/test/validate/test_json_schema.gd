extends GutTest

# The validator of the published format's JSON Schemas (runtime/json_schema.gd,
# PRD §6, FR-GODOT-04), and version 1's schemas that the addon carries
# (runtime/schemas/v1): every snapshot of the repository's corpora passes, and
# each problem that the validator names is found where it is.

const JsonSchema := preload("res://addons/storycreep/runtime/json_schema.gd")
const SchemaVersions := preload("res://addons/storycreep/runtime/schema_versions.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const PathRules := preload("res://addons/storycreep/editor/pull/path_rules.gd")

const PUBLISHED := "../schema/published/v1"
const HOOK := "../testdata/synthetic-schema/register.gd"
const SYNTHETIC := "../testdata/synthetic-schema/fixtures/v2"
const NODE := "nd_01HQ8Z41M9D2PK7VW3RB6XGHTY"
const VARIABLE := "var_01HQ8Z5BRT9C4F2M7XKDPV6NHA"


# The addon's copies of version 1's schemas are /schema/published/v1's, byte
# for byte, and the registry reads each of them.
func test_the_addon_carries_version_1s_schemas():
	var dir := _repo(PUBLISHED)
	var names := []
	for file in DirAccess.get_files_at(dir):
		if file.ends_with(".schema.json"):
			names.append(file)
	names.sort()
	var carried := SchemaVersions.V1_FILES.values()
	carried.sort()
	assert_eq(carried, names, "the registry names every schema of /schema/published/v1")
	for file in names:
		var ours := FileAccess.get_file_as_bytes("res://addons/storycreep/runtime/schemas/v1".path_join(file))
		assert_eq(Disk.hash_of(ours), Disk.hash_of(FileAccess.get_file_as_bytes(dir.path_join(file))), file)
	var schemas := SchemaVersions.new().schemas_of(1)
	assert_eq(schemas.keys().size(), SchemaVersions.FILES.size())
	for name in SchemaVersions.FILES:
		assert_true(String(schemas[name].get("$id", "")).ends_with("/schema/published/v1/" + SchemaVersions.V1_FILES[name]),
				name)


# The validator reads every keyword of every schema that the registry holds,
# the synthetic version's too.
func test_the_validator_reads_every_keyword_of_the_schemas():
	var versions := SchemaVersions.new()
	var hook = _hook()
	if hook != null:
		assert_eq(hook.register(versions), OK)
	var supported := versions.supported_schema()
	for version in range(supported.min, supported.max + 1):
		var schemas := versions.schemas_of(version)
		for name in SchemaVersions.FILES:
			assert_eq(JsonSchema.new(schemas[name]).unknown_keywords(), [], "v%d %s" % [version, name])


# Every snapshot of the repository passes its version's schemas: the fixture
# of each version, the conformance suites', and the diff corpus's sets.
func test_every_snapshot_of_the_repository_passes():
	var versions := SchemaVersions.new()
	var hook = _hook()
	if hook != null:
		assert_eq(hook.register(versions), OK)
	var dirs := [_repo("../schema/fixtures/v1"), _repo(SYNTHETIC)]
	for suite in DirAccess.get_directories_at(_repo("../schema/conformance")):
		dirs.append(_repo("../schema/conformance").path_join(suite).path_join("snapshot"))
	for set in DirAccess.get_directories_at(_repo("../schema/diff-corpus/sets")):
		dirs.append(_repo("../schema/diff-corpus/sets").path_join(set))
	var files := 0
	for dir in dirs:
		var manifest = JSON.parse_string(FileAccess.get_file_as_string(dir.path_join(PathRules.MANIFEST)))
		if typeof(manifest) != TYPE_DICTIONARY:
			continue
		var schemas := versions.schemas_of(int(manifest.schemaVersion))
		for path in Disk.files_under(dir):
			var name := _schema_of(path)
			if name == "":
				continue
			var value = JSON.parse_string(FileAccess.get_file_as_string(dir.path_join(path)))
			assert_eq(JsonSchema.new(schemas[name]).first_problem(value), {}, dir.path_join(path))
			files += 1
	assert_gt(files, 40, "the corpora hold snapshots")


func test_null_is_refused_wherever_it_is():
	var v := _v1("settings")
	assert_eq(v.first_problem({"schemaVersion": 1, "signals": []}), {})
	assert_eq(v.first_problem({"schemaVersion": 1, "signals": [], "entry": null}).pointer, "/entry")
	# A key that the format does not define takes any value but null, at any
	# depth.
	assert_eq(v.first_problem({"schemaVersion": 1, "signals": [], "later": {"a": [1, {"b": "c"}]}}), {})
	var p := v.first_problem({"schemaVersion": 1, "signals": [], "later": {"a": [1, {"b": null}]}})
	assert_eq([p.code, p.pointer], [JsonSchema.SCHEMA_INVALID, "/later/a/1/b"])


func test_a_construct_that_the_format_does_not_have_is_unknown():
	var board := _board()
	var unknown_type := board.duplicate(true)
	unknown_type.nodes[0].type = "choice"
	var p := _v1("board").first_problem(unknown_type)
	assert_eq([p.code, p.pointer, p.detail], [JsonSchema.UNKNOWN_CONSTRUCT, "/nodes/0/type", "choice"])
	var unknown_kind := board.duplicate(true)
	unknown_kind.nodes[0].kind = "monologue"
	p = _v1("board").first_problem(unknown_kind)
	assert_eq([p.code, p.pointer, p.detail], [JsonSchema.UNKNOWN_CONSTRUCT, "/nodes/0/kind", "monologue"])
	var unknown_op := board.duplicate(true)
	unknown_op.connections[0].condition.ast.op = "xor"
	p = _v1("board").first_problem(unknown_op)
	assert_eq([p.code, p.pointer, p.detail],
			[JsonSchema.UNKNOWN_CONSTRUCT, "/connections/0/condition/ast/op", "xor"])
	var unknown_literal := board.duplicate(true)
	unknown_literal.connections[0].condition.ast.right = {"kind": "lit", "type": "decimal", "value": 1}
	p = _v1("board").first_problem(unknown_literal)
	assert_eq([p.code, p.pointer, p.detail],
			[JsonSchema.UNKNOWN_CONSTRUCT, "/connections/0/condition/ast/right/type", "decimal"])
	# A form of a known construct that lacks what it requires is named as that
	# form refuses it, not as a construct that the format does not have.
	var no_position := board.duplicate(true)
	no_position.nodes[0].erase("position")
	p = _v1("board").first_problem(no_position)
	assert_eq([p.code, p.pointer, p.keyword, p.detail], [JsonSchema.SCHEMA_INVALID, "/nodes/0", "required", "position"])


func test_the_assertions_of_the_format():
	var board := _board()
	assert_eq(_v1("board").first_problem(board), {})
	# A pattern's $ is the end of the string, not a line feed before it.
	var id := board.duplicate(true)
	id.nodes[0].id = NODE + "\n"
	assert_eq(_v1("board").first_problem(id).keyword, "pattern")
	# An integer is a whole number, written 2.0 or 2, and a number is finite.
	var order := board.duplicate(true)
	order.connections[0].order = 2.0
	assert_eq(_v1("board").first_problem(order), {})
	order.connections[0].order = 2.5
	assert_eq(_v1("board").first_problem(order).pointer, "/connections/0/order")
	var position := board.duplicate(true)
	position.nodes[0].position.x = INF
	assert_eq(_v1("board").first_problem(position).pointer, "/nodes/0/position/x")
	# A property that a form forbids, as a branch's text.
	var branch := board.duplicate(true)
	branch.nodes[1].text = {"preview": "", "segments": []}
	assert_eq(_v1("board").first_problem(branch).code, JsonSchema.SCHEMA_INVALID)
	# A value segment with an attribute is an attribute's, whose ref is a
	# component's, not a variable's.
	var segment := board.duplicate(true)
	segment.nodes[0].text.segments[0].attribute = "atr_01HQ8Z8M4K7R2W9XTVNPQ5DCBF"
	assert_eq(_v1("board").first_problem(segment).pointer, "/nodes/0/text/segments/0/ref")
	# A string's length counts its code points.
	var title := board.duplicate(true)
	title.board.name = "é".repeat(200)
	assert_eq(_v1("board").first_problem(title), {})
	# A files map's path is a path of a snapshot's file: the name of its
	# member is refused, not its value.
	var manifest = JSON.parse_string(FileAccess.get_file_as_string(_repo("../schema/fixtures/v1/storycreep.json")))
	manifest.files["boards/../x.json"] = manifest.files.values()[0]
	var p := _v1("manifest").first_problem(manifest)
	assert_eq([p.code, p.pointer, p.keyword, p.detail], [JsonSchema.SCHEMA_INVALID, "/files/boards~1..~1x.json",
		"propertyNames", "boards/../x.json"])


# A value nested deeper than a thread's stack holds a call of each level is
# checked all the same, on a thread, as Validate checks one.
func test_a_deep_value_is_checked_on_a_thread():
	var ast = {"kind": "var", "name": "trust", "ref": VARIABLE}
	for i in 400:
		ast = {"kind": "unary", "op": "not", "operand": ast}
	var deep = 1
	for i in 900:
		deep = [deep]
	var board := _board()
	board.connections[0].condition.ast = ast
	board.later = deep
	var thread := Thread.new()
	thread.start(func(): return _v1("board").first_problem(board))
	assert_eq(thread.wait_to_finish(), {})
	# And a problem at the bottom is found there.
	var bottom = ast
	while bottom.kind == "unary":
		bottom = bottom.operand
	bottom.ref = "var_x"
	thread = Thread.new()
	thread.start(func(): return _v1("board").first_problem(board))
	var p: Dictionary = thread.wait_to_finish()
	assert_eq(p.get("keyword", ""), "pattern")
	assert_true(String(p.get("pointer", "")).ends_with("/operand/ref"), String(p.get("pointer", "")))


func test_a_check_is_cancelled():
	var board := _board()
	for i in 5000:
		board.nodes.append(board.nodes[0].duplicate(true))
	var calls := [0]
	var p := _v1("board").first_problem(board, func():
		calls[0] += 1
		return true)
	assert_eq(p, {"code": JsonSchema.CANCELLED})
	assert_eq(calls[0], 1)


static func _v1(name: String) -> JsonSchema:
	return JsonSchema.new(SchemaVersions.new().schemas_of(1)[name])


# _board returns a board of the format: an element with a text that shows a
# variable, a branch, and a connection with a condition.
static func _board() -> Dictionary:
	var branch := "nd_01HQ8Z9R2M5K8W3XTVNPQ7DCBA"
	return {
		"board": {"entryNodeId": NODE, "id": "bd_01HQ8Z3XK4F7NAWR5TCQ9M2BVD", "name": "Intro", "slug": "intro"},
		"connections": [{
			"condition": {"ast": {"kind": "binary", "left": {"kind": "var", "name": "trust", "ref": VARIABLE},
				"op": "gt", "right": {"kind": "lit", "type": "int", "value": 2}}, "source": "trust > 2"},
			"from": NODE, "fromPort": "out", "id": "cn_01HQ8ZC1T4V7K2MC9XRPW5NDYF", "order": 0, "to": branch,
		}],
		"nodes": [
			{"id": NODE, "isEnding": false, "kind": "dialogue", "position": {"x": 0, "y": 0},
				"text": {"preview": "Trust", "segments": [{"kind": "value", "marks": [], "name": "trust", "ref": VARIABLE}]},
				"type": "element"},
			{"id": branch, "outputs": [{"id": "bo_01HQ8ZD1T4V7K2MC9XRPW5NDYF", "kind": "else", "order": 0}],
				"position": {"x": 10, "y": 0}, "type": "branch"},
		],
		"schemaVersion": 1,
	}


# _schema_of returns the name of the schema of a snapshot's file at path, or
# "" for one that has none, as an asset.
static func _schema_of(path: String) -> String:
	if path == PathRules.MANIFEST:
		return "manifest"
	if path.begins_with("boards/"):
		return "board"
	if path.begins_with("project/"):
		return path.get_file().get_basename()
	return ""


func _hook():
	var script = load(_repo(HOOK))
	assert_not_null(script, HOOK)
	return script.new() if script != null else null


static func _repo(path: String) -> String:
	return ProjectSettings.globalize_path("res://").path_join(path).simplify_path()
