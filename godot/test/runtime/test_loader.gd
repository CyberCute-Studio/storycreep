extends GutTest

# The checks of the runtime's loader (PRD §6.2, §6.4, §5.8.6, §5.8.9, §7.9;
# runtime/loader.gd): each problem of a file that the runtime runs on, named
# with its code, its file, and the JSON Pointer of what is wrong, at the
# project's load for the manifest and the project's files, and as a board's
# file is read for a board's.

const Loader := preload("res://addons/storycreep/runtime/loader.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const Archives := preload("res://test/support/archives.gd")

const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
const ROOT := "user://storycreep-loader-test"
const GAME := "user://storycreep-loader-test/game"
const MANIFEST := "storycreep.json"
const SETTINGS := "project/settings.json"
const VARIABLES := "project/variables.json"
const TYPES := "project/component_types.json"
const COMPONENTS := "project/components.json"
const HARBOUR := "boards/harbour-intro.json"
const GATE := "boards/keepers-gate.json"
const B1 := "bd_000000000000000000000000B1"
const B2 := "bd_000000000000000000000000B2"
const NOWHERE := "bd_00000000000000000000000NOW"
const C1 := "cmp_000000000000000000000000C1"
const A1 := "atr_000000000000000000000000A1"
const A2 := "atr_000000000000000000000000A2"
const A3 := "atr_000000000000000000000000A3"

const INVALID := Loader.SCHEMA_INVALID
const UNKNOWN := Loader.UNKNOWN_CONSTRUCT
# The statements of the entry node's on-enter script.
const ON_ENTER := "/nodes/0/onEnter/ast/statements"


func before_each():
	Disk.remove_tree(ROOT)


func after_each():
	Disk.remove_tree(ROOT)


func test_each_problem_of_the_manifest_and_the_projects_files_fails_the_load():
	# Each case: what it is, a change of the release's files, and the code,
	# file, and pointer of its problem.
	var cases := [
		["a schemaVersion that is a string", func(): _change(MANIFEST, func(m): m.schemaVersion = "1"),
			INVALID, MANIFEST, "/schemaVersion"],
		["an astVersion that is not whole", func(): _change(MANIFEST, func(m): m.astVersion = 1.5),
			INVALID, MANIFEST, "/astVersion"],
		["no project", func(): _change(MANIFEST, func(m): m.erase("project")), INVALID, MANIFEST, ""],
		["a channel that the format does not have", func(): _change(MANIFEST, func(m): m.snapshot.channel = "beta"),
			INVALID, MANIFEST, "/snapshot/channel"],
		["a release with a draft's pulledAt", func(): _change(MANIFEST, func(m):
			m.snapshot.pulledAt = "2026-12-04T10:15:00Z"), INVALID, MANIFEST, "/snapshot/pulledAt"],
		["a draft with a release's version", func(): _change(MANIFEST, func(m):
			m.snapshot = {"channel": "draft", "contentHash": m.snapshot.contentHash, "pulledAt": "2026-12-04T10:15:00Z",
				"version": "1.4.0"}), INVALID, MANIFEST, "/snapshot/version"],
		["a release without a version", func(): _change(MANIFEST, func(m): m.snapshot.version = ""),
			INVALID, MANIFEST, "/snapshot/version"],
		["a count below 0", func(): _change(MANIFEST, func(m): m.counts.nodes = -1), INVALID, MANIFEST, "/counts/nodes"],
		["files that do not list a file of the project", func(): _change(MANIFEST, func(m):
			m.files.erase(VARIABLES)), INVALID, MANIFEST, "/files"],
		["a board whose file is not its slug's", func(): _change(MANIFEST, func(m):
			m.boards[1].file = "boards/gate.json"), INVALID, MANIFEST, "/boards/1/file"],
		["a slug that leads out of the snapshot", func(): _change(MANIFEST, func(m):
			m.boards[1].slug = "../keepers-gate"
			m.boards[1].file = "boards/../keepers-gate.json"), INVALID, MANIFEST, "/boards/1/slug"],
		["a board twice", func(): _change(MANIFEST, func(m): m.boards.append(m.boards[1].duplicate())),
			INVALID, MANIFEST, "/boards/3/id"],
		["a board whose file is not among the files", func(): _change(MANIFEST, func(m): m.files.erase(GATE)),
			INVALID, MANIFEST, "/boards/1/file"],
		["settings of another version", func(): _change(SETTINGS, func(s): s.schemaVersion = 2),
			INVALID, SETTINGS, "/schemaVersion"],
		["a signal twice", func(): _change(SETTINGS, func(s): s.signals = ["bell", "bell"]),
			INVALID, SETTINGS, "/signals/1"],
		["an empty signal", func(): _change(SETTINGS, func(s): s.signals = [""]), INVALID, SETTINGS, "/signals/0"],
		["a variable's type that the format does not have", func(): _change(VARIABLES, func(v):
			v.variables[0].type = "list"), UNKNOWN, VARIABLES, "/variables/0/type"],
		["an int's default that is not whole", func(): _change(VARIABLES, func(v): v.variables[5].default = 2.5),
			INVALID, VARIABLES, "/variables/5/default"],
		["an int's default beyond 2^53 - 1", func(): _change(VARIABLES, func(v):
			v.variables[5].default = 9007199254740993), INVALID, VARIABLES, "/variables/5/default"],
		["a scope that the format does not have", func(): _change(VARIABLES, func(v): v.variables[0].scope = "local"),
			INVALID, VARIABLES, "/variables/0/scope"],
		["a variable of a board that the index does not have", func(): _change(VARIABLES, func(v):
			v.variables[6].boardId = NOWHERE), INVALID, VARIABLES, "/variables/6/boardId"],
		["two global variables of a key", func(): _change(VARIABLES, func(v): v.variables[1].key = "met_elara"),
			INVALID, VARIABLES, "/variables/1/key"],
		["two variables of an ID", func(): _change(VARIABLES, func(v): v.variables[1].id = v.variables[0].id),
			INVALID, VARIABLES, "/variables/1/id"],
		["a global variable of a board", func(): _change(VARIABLES, func(v): v.variables[0].boardId = B1),
			INVALID, VARIABLES, "/variables/0/boardId"],
		["a string longer than the language takes", func(): _change(VARIABLES, func(v):
			v.variables[7].default = "x".repeat(4097)), INVALID, VARIABLES, "/variables/7/default"],
		["an attribute's type that the format does not have", func(): _change(TYPES, func(t):
			t.componentTypes[0].attributes[0].type = "color"), UNKNOWN, TYPES, "/componentTypes/0/attributes/0/type"],
		["an enum's default that is not an option", func(): _change(TYPES, func(t):
			t.componentTypes[0].attributes[2].default = "angry"), INVALID, TYPES, "/componentTypes/0/attributes/2/default"],
		["a text that is runtime", func(): _change(TYPES, func(t): t.componentTypes[0].attributes[1].runtime = true),
			INVALID, TYPES, "/componentTypes/0/attributes/1/runtime"],
		["an option twice", func(): _change(TYPES, func(t):
			t.componentTypes[0].attributes[2].options = ["calm", "calm"]), INVALID, TYPES,
			"/componentTypes/0/attributes/2/options/1"],
		["options of an int", func(): _change(TYPES, func(t): t.componentTypes[0].attributes[0].options = ["one"]),
			INVALID, TYPES, "/componentTypes/0/attributes/0/options"],
		["a component of a type that is not there", func(): _change(COMPONENTS, func(c):
			c.components[0].componentTypeId = "ct_00000000000000000000000NOW"), INVALID, COMPONENTS,
			"/components/0/componentTypeId"],
		["a value that its type does not define", func(): _change(COMPONENTS, func(c):
			c.components[0].attributes["atr_00000000000000000000000NOW"] = 1), INVALID, COMPONENTS,
			"/components/0/attributes"],
		["no value of a definition", func(): _change(COMPONENTS, func(c): c.components[0].attributes.erase(A1)),
			INVALID, COMPONENTS, "/components/0/attributes"],
		["an enum's value that is not an option", func(): _change(COMPONENTS, func(c):
			c.components[0].attributes[A2] = "angry"), INVALID, COMPONENTS, "/components/0/attributes/" + A2],
		["two components of a key", func(): _change(COMPONENTS, func(c): c.components[1].key = "elara"),
			INVALID, COMPONENTS, "/components/1/key"],
		["null under a key that the format does not define", func(): _change(COMPONENTS, func(c):
			c.components[0].extra = {"note": null}), INVALID, COMPONENTS, ""],
		["a float that is not finite", func(): _replace(VARIABLES, "\"default\": 0.1,", "\"default\": 1e400,"),
			INVALID, VARIABLES, "/variables/1/default"],
		["a byte order mark", func(): _bytes(MANIFEST, func(b: PackedByteArray):
			var out := PackedByteArray([0xEF, 0xBB, 0xBF])
			out.append_array(b)
			return out), INVALID, MANIFEST, ""],
		["bytes that are not UTF-8", func(): _bytes(SETTINGS, func(b: PackedByteArray):
			var out := b.duplicate()
			out[out.find(0x62)] = 0xFF
			return out), INVALID, SETTINGS, ""],
		["text that is not JSON", func(): _bytes(VARIABLES, func(b: PackedByteArray): return b.slice(0, 100)),
			INVALID, VARIABLES, ""],
		["an exponent beyond 999", func(): _replace(VARIABLES, "\"default\": 3,", "\"default\": 3e1000,"),
			INVALID, VARIABLES, ""],
		["an escape of a lone surrogate", func(): _replace(SETTINGS, "\"bell\"", "\"\\ud800\""), INVALID, SETTINGS,
			""],
	]
	for c in cases:
		Archives.write_game(GAME, Archives.release(PROJECT, R140))
		c[1].call()
		var error := {}
		assert_null(StorycreepProject.load(GAME, error), c[0])
		assert_eq([error.get("code"), error.get("context", {}).get("file"), error.get("context", {}).get("pointer")],
			[c[2], c[3], c[4]], "%s: %s" % [c[0], error.get("message")])


func test_each_problem_of_a_board_fails_its_board_alone():
	var deep := {"kind": "lit", "type": "int", "value": 1}
	for i in 63:
		deep = {"kind": "unary", "op": "neg", "operand": deep}
	var cases := [
		["a node's type that the format does not have", func(): _change(HARBOUR, func(b): b.nodes[0].type = "portal"),
			UNKNOWN, B1, "/nodes/0/type"],
		["an element's kind that the format does not have", func(): _change(HARBOUR, func(b): b.nodes[0].kind = "song"),
			UNKNOWN, B1, "/nodes/0/kind"],
		["a segment's kind that the format does not have", func(): _change(HARBOUR, func(b):
			b.nodes[2].text.segments[0].kind = "emoji"), UNKNOWN, B1, "/nodes/2/text/segments/0/kind"],
		["an assignment's op that the format does not have", func(): _change(HARBOUR, func(b):
			b.nodes[0].onEnter.ast.statements[0].op = "**="), UNKNOWN, B1, ON_ENTER + "/0/op"],
		["a literal's type that the format does not have", func(): _change(HARBOUR, func(b):
			b.nodes[0].onEnter.ast.statements[0].value.type = "date"), UNKNOWN, B1, ON_ENTER + "/0/value/type"],
		["an AST's kind that the format does not have", func(): _change(HARBOUR, func(b):
			b.nodes[0].onEnter.ast.statements[0].kind = "lambda"), UNKNOWN, B1, ON_ENTER + "/0/kind"],
		["a call of a function that the language does not have", func(): _change(HARBOUR, func(b):
			b.nodes[0].onEnter.ast.statements[1].function = "shout"), UNKNOWN, B1, ON_ENTER + "/1/function"],
		["an int literal that is not whole", func(): _change(HARBOUR, func(b):
			b.nodes[0].onEnter.ast.statements[0].value.value = 1.5), INVALID, B1, ON_ENTER + "/0/value/value"],
		["a variable that is not there", func(): _change(HARBOUR, func(b):
			b.nodes[0].onEnter.ast.statements[0].target.ref = "var_00000000000000000000000NOW"), INVALID, B1,
			ON_ENTER + "/0/target/ref"],
		["an attribute that is not runtime", func(): _change(HARBOUR, func(b):
			b.nodes[0].onEnter.ast.statements[0].target = {"kind": "attr", "ref": C1, "attribute": A3,
				"name": "elara.bio"}), INVALID, B1, ON_ENTER + "/0/target/attribute"],
		["a literal as a statement", func(): _change(HARBOUR, func(b):
			b.nodes[0].onEnter.ast.statements[1] = {"kind": "lit", "type": "int", "value": 1}), INVALID, B1,
			ON_ENTER + "/1/kind"],
		["a script as a condition", func(): _change(HARBOUR, func(b):
			b.connections[0].condition.ast = {"kind": "script", "statements": []}), INVALID, B1,
			"/connections/0/condition/ast/kind"],
		["an AST deeper than 64", func(): _change(HARBOUR, func(b):
			b.nodes[0].onEnter.ast.statements[0].value = deep), INVALID, B1,
			ON_ENTER + "/0/value" + "/operand".repeat(62)],
		["a connection from a node that is not there", func(): _change(HARBOUR, func(b):
			b.connections[0].from = "nd_00000000000000000000000NOW"), INVALID, B1, "/connections/0/from"],
		["a connection from a port that its node does not have", func(): _change(HARBOUR, func(b):
			b.connections[0].fromPort = "bo_000000000000000000000000Q1"), INVALID, B1, "/connections/0/fromPort"],
		["a port's orders that are not 0, 1, 2", func(): _change(HARBOUR, func(b): b.connections[1].order = 5),
			INVALID, B1, "/connections"],
		["an else before an if", func(): _change(HARBOUR, func(b): b.nodes[1].outputs[0].kind = "else"),
			INVALID, B1, "/nodes/1/outputs/0/kind"],
		["an output whose order is not its place", func(): _change(HARBOUR, func(b): b.nodes[1].outputs[1].order = 5),
			INVALID, B1, "/nodes/1/outputs/1/order"],
		["a jumper with a text", func(): _change(HARBOUR, func(b):
			b.nodes[3].text = {"preview": "x", "segments": [{"kind": "break"}]}), INVALID, B1, "/nodes/3/text"],
		["a jumper to a board that is not there", func(): _change(HARBOUR, func(b): b.nodes[3].target.boardId = NOWHERE),
			INVALID, B1, "/nodes/3/target/boardId"],
		["a speaker that is not there", func(): _change(HARBOUR, func(b):
			b.nodes[4].speaker = "cmp_00000000000000000000000NOW"), INVALID, B1, "/nodes/4/speaker"],
		["a board that is not its index's", func(): _change(HARBOUR, func(b): b.board.name = "Renamed"),
			INVALID, B1, "/board"],
		["an entry node that is not the board's", func():
			_change(MANIFEST, func(m): m.boards[0].entryNodeId = "nd_00000000000000000000000NOW")
			_change(HARBOUR, func(b): b.board.entryNodeId = "nd_00000000000000000000000NOW"), INVALID, B1,
			"/board/entryNodeId"],
		["a board of another version", func(): _change(HARBOUR, func(b): b.schemaVersion = 2), INVALID, B1,
			"/schemaVersion"],
		["two nodes of an ID", func(): _change(HARBOUR, func(b): b.nodes[1].id = b.nodes[0].id), INVALID, B1,
			"/nodes/1/id"],
		["a mark that the format does not have", func(): _change(HARBOUR, func(b):
			b.nodes[2].text.segments[0].marks = ["shout"]), INVALID, B1, "/nodes/2/text/segments/0/marks/0"],
		["a text's value of a variable that is not there", func(): _change(GATE, func(b):
			b.nodes[0].text.segments[1].ref = "var_00000000000000000000000NOW"), INVALID, B2,
			"/nodes/0/text/segments/1/ref"],
		["null in a board", func(): _replace(GATE, "\"isEnding\": true", "\"isEnding\": null"), INVALID, B2, ""],
	]
	for c in cases:
		Archives.write_game(GAME, Archives.release(PROJECT, R140))
		c[1].call()
		var error := {}
		var p := StorycreepProject.load(GAME, error)
		assert_not_null(p, "%s: the project loads: %s" % [c[0], error.get("message")])
		if p == null:
			continue
		assert_eq(p.get_board(c[3], error), {}, c[0])
		assert_eq([error.get("code"), error.get("context", {}).get("board"), error.get("context", {}).get("pointer")],
			[c[2], c[3], c[4]], "%s: %s" % [c[0], error.get("message")])
		var other := B2 if c[3] == B1 else B1
		var other_error := {}
		assert_ne(p.get_board(other, other_error), {}, "%s: the other board loads: %s" % [c[0], other_error])


func test_every_board_of_the_fixtures_loads():
	# The published format's fixture, its synthetic version's, and the
	# boards of the conformance suites and of the diff corpus load whole.
	var repository := ProjectSettings.globalize_path("res://").path_join("..").simplify_path()
	var dirs: Array[String] = ["schema/fixtures/v1"]
	for kind: String in ["schema/conformance", "schema/diff-corpus/sets"]:
		for sub in DirAccess.get_directories_at(repository.path_join(kind)):
			var dir: String = kind.path_join(sub)
			if DirAccess.dir_exists_absolute(repository.path_join(dir).path_join("snapshot")):
				dirs.append(dir.path_join("snapshot"))
			elif FileAccess.file_exists(repository.path_join(dir).path_join(MANIFEST)):
				dirs.append(dir)
	assert_gt(dirs.size(), 5)
	for dir in dirs:
		var path := repository.path_join(dir)
		var error := {}
		var p := StorycreepProject.load(path, error)
		assert_not_null(p, "%s: %s" % [dir, error.get("message")])
		if p == null:
			continue
		for b in p.list_boards():
			assert_ne(p.get_board(b.id, error), {}, "%s: %s" % [dir, error.get("message")])


# _change changes the JSON of the game's file at path by change, a Callable
# that takes it parsed and changes it.
func _change(path: String, change: Callable) -> void:
	var json := JSON.new()
	assert_eq(json.parse(FileAccess.get_file_as_string(GAME.path_join(path))), OK)
	change.call(json.data)
	Disk.write_file(GAME.path_join(path), JSON.stringify(json.data, "  ", true).to_utf8_buffer())


# _replace replaces from, once in the game's file at path, with to.
func _replace(path: String, from: String, to: String) -> void:
	var text := FileAccess.get_file_as_string(GAME.path_join(path))
	assert_eq(text.count(from), 1, "%s holds %s once" % [path, from])
	Disk.write_file(GAME.path_join(path), text.replace(from, to).to_utf8_buffer())


# _bytes changes the bytes of the game's file at path by change, a Callable
# that takes them and returns them changed.
func _bytes(path: String, change: Callable) -> void:
	Disk.write_file(GAME.path_join(path), change.call(FileAccess.get_file_as_bytes(GAME.path_join(path))))
