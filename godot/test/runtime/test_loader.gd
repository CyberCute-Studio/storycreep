extends GutTest

# The checks of the runtime's loader (PRD §6.2, §6.4, §5.8.6, §5.8.9, §7.9;
# runtime/loader.gd): each problem of a file that the runtime runs on, named
# with its code, its file, and the JSON Pointer of what is wrong, at the
# project's load for the manifest and the project's files, and as a board's
# file is read for a board's.

const Loader := preload("res://addons/storycreep/runtime/loader.gd")
const Semantics := preload("res://addons/storycreep/runtime/semantics.gd")
const Reader := preload("res://addons/storycreep/runtime/reader.gd")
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
# A variable of the board B2.
const V9 := "var_000000000000000000000000V9"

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
		["functions that are no array", func(): _change(SETTINGS, func(s): s.functions = {}), INVALID, SETTINGS,
			"/functions"],
		["a function without pure", func(): _declare({"name": "f", "parameters": [], "returns": "int"}), INVALID,
			SETTINGS, "/functions/0"],
		["a function's type that the format does not have", func(): _declare({"name": "f", "parameters": [],
			"pure": true, "returns": "list"}), UNKNOWN, SETTINGS, "/functions/0/returns"],
		["a parameter's type that the format does not have", func(): _declare({"name": "f",
			"parameters": [{"name": "a", "type": "text"}], "pure": true, "returns": "int"}), UNKNOWN, SETTINGS,
			"/functions/0/parameters/0/type"],
		["a parameter without a name", func(): _declare({"name": "f", "parameters": [{"type": "int"}], "pure": true,
			"returns": "int"}), INVALID, SETTINGS, "/functions/0/parameters/0"],
		["a function of more than 8 parameters", func(): _declare({"name": "f", "parameters": range(9).map(func(i):
			return {"name": "p%d" % i, "type": "int"}), "pure": true, "returns": "int"}), INVALID, SETTINGS,
			"/functions/0/parameters"],
		["two functions of a name", func(): _change(SETTINGS, func(s): s.functions = [
			{"name": "f", "parameters": [], "pure": true, "returns": "int"},
			{"name": "f", "parameters": [], "pure": false, "returns": "bool"}]), INVALID, SETTINGS, "/functions/1/name"],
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
		# Godot would warn of 10^600, which GUT 9.6 and newer fail a test of,
		# so the file is refused before Godot parses it.
		["a float of a power of 10 beyond 400", func(): _replace(VARIABLES, "\"default\": 0.1,",
			"\"default\": 1e600,"), INVALID, VARIABLES, ""],
		["a value of a definition whose ID holds / and ~", func():
			_change(TYPES, func(t): t.componentTypes[0].attributes[0].id = "atr_/~")
			_change(COMPONENTS, func(c):
				c.components[0].attributes.erase(A1)
				c.components[0].attributes["atr_/~"] = 1.5), INVALID, COMPONENTS,
			"/components/0/attributes/atr_~1~0"],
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
		# The JSON before the NUL is whole, which a load that read the file
		# only as far as the NUL would load.
		["a NUL after the JSON", func(): _bytes(SETTINGS, func(b: PackedByteArray):
			var out := b.duplicate()
			out.append_array(PackedByteArray([0x00, 0x7B, 0x7D]))
			return out), INVALID, SETTINGS, ""],
		["an escape of a NUL", func(): _replace(SETTINGS, "\"bell\"", "\"be\\u0000ll\""), INVALID, SETTINGS, ""],
		["a manifest that is not an object", func(): _bytes(MANIFEST, func(_b: PackedByteArray):
			return "[]".to_utf8_buffer()), INVALID, MANIFEST, ""],
		["no generator", func(): _change(MANIFEST, func(m): m.erase("generator")), INVALID, MANIFEST, ""],
		["an entry of a board that the index does not have", func(): _change(MANIFEST, func(m):
			m.entry.boardId = NOWHERE), INVALID, MANIFEST, "/entry/boardId"],
		["an entry without its node", func(): _change(MANIFEST, func(m): m.entry.erase("nodeId")), INVALID, MANIFEST,
			"/entry"],
		["a file's hash that is not a string", func(): _change(MANIFEST, func(m): m.files[SETTINGS] = 1), INVALID,
			MANIFEST, "/files"],
		["a slug twice", func(): _change(MANIFEST, func(m):
			m.boards[1].slug = m.boards[0].slug
			m.boards[1].file = m.boards[0].file), INVALID, MANIFEST, "/boards/1/slug"],
		["no signals", func(): _change(SETTINGS, func(s): s.erase("signals")), INVALID, SETTINGS, ""],
		["a settings' entry without its board", func(): _change(SETTINGS, func(s): s.entry.erase("boardId")), INVALID,
			SETTINGS, "/entry"],
		["a variable without a default", func(): _change(VARIABLES, func(v): v.variables[0].erase("default")),
			INVALID, VARIABLES, "/variables/0"],
		["a board's variable's resetOnEnter that is not a bool", func(): _change(VARIABLES, func(v):
			v.variables[6].resetOnEnter = 1), INVALID, VARIABLES, "/variables/6/resetOnEnter"],
		["two component types of an ID", func(): _change(TYPES, func(t):
			t.componentTypes.append(t.componentTypes[0].duplicate(true))), INVALID, TYPES, "/componentTypes/1/id"],
		["two definitions of an ID", func(): _change(TYPES, func(t): t.componentTypes[0].attributes[1].id = A1),
			INVALID, TYPES, "/componentTypes/0/attributes/1/id"],
		["two definitions of a key of a type", func(): _change(TYPES, func(t):
			t.componentTypes[0].attributes[1].key = "trust"), INVALID, TYPES, "/componentTypes/0/attributes/1/key"],
		["a definition without a default", func(): _change(TYPES, func(t):
			t.componentTypes[0].attributes[0].erase("default")), INVALID, TYPES, "/componentTypes/0/attributes/0"],
		["an enum without options", func(): _change(TYPES, func(t): t.componentTypes[0].attributes[2].options = []),
			INVALID, TYPES, "/componentTypes/0/attributes/2/options"],
		["an option longer than 100 characters", func(): _change(TYPES, func(t):
			t.componentTypes[0].attributes[2].options[0] = "x".repeat(101)), INVALID, TYPES,
			"/componentTypes/0/attributes/2/options/0"],
		["two components of an ID", func(): _change(COMPONENTS, func(c): c.components[1].id = C1), INVALID,
			COMPONENTS, "/components/1/id"],
	]
	for c in cases:
		Archives.write_game(GAME, Archives.release(PROJECT, R140))
		c[1].call()
		var error := {}
		assert_null(StorycreepProject.load(GAME, error), c[0])
		assert_eq([error.get("code"), error.get("context", {}).get("file"), error.get("context", {}).get("pointer")],
			[c[2], c[3], c[4]], "%s: %s" % [c[0], error.get("message")])


# _declare has the settings declare the host function f alone.
func _declare(f: Dictionary) -> void:
	_change(SETTINGS, func(s): s.functions = [f])


func test_each_problem_of_a_board_fails_its_board_alone():
	var deep := {"kind": "lit", "type": "int", "value": 1}
	for i in 63:
		deep = {"kind": "unary", "op": "neg", "operand": deep}
	# many is a script of 65 statements, and wide one of 64 calls of 8
	# arguments each, 577 nodes, though its depth is 3.
	var bell := {"kind": "lit", "type": "string", "value": "bell"}
	var many := []
	var wide := []
	for i in 65:
		many.append({"kind": "call", "function": "signal", "args": [bell]})
		if i < 64:
			wide.append({"kind": "call", "function": "signal", "args": [bell, bell, bell, bell, bell, bell, bell, bell]})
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
		["a position that is not finite", func(): _replace(HARBOUR, "\"x\": 0.13,", "\"x\": 1e400,"), INVALID, B1,
			"/nodes/0/position/x"],
		["an isEnding that is not a bool", func(): _change(HARBOUR, func(b): b.nodes[0].isEnding = 1), INVALID, B1,
			"/nodes/0/isEnding"],
		["an element with outputs", func(): _change(HARBOUR, func(b): b.nodes[0].outputs = []), INVALID, B1,
			"/nodes/0/outputs"],
		["more than 32 tags", func(): _change(HARBOUR, func(b):
			b.nodes[0].tags = range(33).map(func(k): return "tag%d" % k)), INVALID, B1, "/nodes/0/tags"],
		["a tag longer than 50 characters", func(): _change(HARBOUR, func(b): b.nodes[0].tags[0] = "x".repeat(51)),
			INVALID, B1, "/nodes/0/tags/0"],
		["a branch with a kind", func(): _change(HARBOUR, func(b): b.nodes[1].kind = "dialogue"), INVALID, B1,
			"/nodes/1/kind"],
		["an output's kind that the format does not have", func(): _change(HARBOUR, func(b):
			b.nodes[1].outputs[1].kind = "maybe"), UNKNOWN, B1, "/nodes/1/outputs/1/kind"],
		["an if without a condition", func(): _change(HARBOUR, func(b): b.nodes[1].outputs[0].erase("condition")),
			INVALID, B1, "/nodes/1/outputs/0"],
		["an else with a condition", func(): _change(HARBOUR, func(b):
			b.nodes[1].outputs[2].condition = b.nodes[1].outputs[0].condition), INVALID, B1,
			"/nodes/1/outputs/2/condition"],
		["a binary op that the format does not have", func(): _change(HARBOUR, func(b):
			b.nodes[1].outputs[0].condition.ast.op = "xor"), UNKNOWN, B1, "/nodes/1/outputs/0/condition/ast/op"],
		["two connections of an ID", func(): _change(HARBOUR, func(b): b.connections[1].id = b.connections[0].id),
			INVALID, B1, "/connections/1/id"],
		["a connection to a node that is not there", func(): _change(HARBOUR, func(b):
			b.connections[0].to = "nd_00000000000000000000000NOW"), INVALID, B1, "/connections/0/to"],
		["a text without segments", func(): _change(HARBOUR, func(b): b.nodes[2].text.segments = []), INVALID, B1,
			"/nodes/2/text/segments"],
		["a mention of a component that is not there", func(): _change(HARBOUR, func(b):
			b.nodes[0].text.segments[2].ref = "cmp_00000000000000000000000NOW"), INVALID, B1,
			"/nodes/0/text/segments/2/ref"],
		["a text's value of an attribute that is not runtime", func(): _change(HARBOUR, func(b):
			b.nodes[0].text.segments[4].attribute = A3), INVALID, B1, "/nodes/0/text/segments/4/attribute"],
		["a text's value of a variable of another board", func(): _change(HARBOUR, func(b):
			b.nodes[0].text.segments[7].ref = V9), INVALID, B1, "/nodes/0/text/segments/7/ref"],
		["a text's value of more than 6 decimals", func(): _change(HARBOUR, func(b):
			b.nodes[0].text.segments[7].decimals = 7), INVALID, B1, "/nodes/0/text/segments/7/decimals"],
		["a paragraph deeper than 5", func(): _change(HARBOUR, func(b): b.nodes[0].text.segments[8].depth = 6),
			INVALID, B1, "/nodes/0/text/segments/8/depth"],
		["an ordered item without its number", func(): _change(HARBOUR, func(b):
			b.nodes[0].text.segments[10].list = "ordered"), INVALID, B1, "/nodes/0/text/segments/10"],
		["a bullet item with a number", func(): _change(HARBOUR, func(b): b.nodes[0].text.segments[10].number = 1),
			INVALID, B1, "/nodes/0/text/segments/10/number"],
		["an item of a list that the format does not have", func(): _change(HARBOUR, func(b):
			b.nodes[0].text.segments[10].list = "dashed"), INVALID, B1, "/nodes/0/text/segments/10/list"],
		["an AST's variable of another board", func(): _change(HARBOUR, func(b):
			b.nodes[0].onEnter.ast.statements[0].target.ref = V9), INVALID, B1, ON_ENTER + "/0/target/ref"],
		["a literal as an assignment's target", func(): _change(HARBOUR, func(b):
			b.nodes[0].onEnter.ast.statements[0].target = {"kind": "lit", "type": "int", "value": 1}), INVALID, B1,
			ON_ENTER + "/0/target/kind"],
		["a call of more than 8 arguments", func(): _change(HARBOUR, func(b):
			b.nodes[0].onEnter.ast.statements[1].args = [bell, bell, bell, bell, bell, bell, bell, bell, bell]),
			INVALID, B1, ON_ENTER + "/1/args"],
		["a script of more than 64 statements", func(): _change(HARBOUR, func(b):
			b.nodes[0].onEnter.ast.statements = many), INVALID, B1, ON_ENTER],
		["an AST of more than 512 nodes", func(): _change(HARBOUR, func(b): b.nodes[0].onEnter.ast.statements = wide),
			INVALID, B1, "/nodes/0/onEnter/ast"],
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


func test_a_branch_without_outputs_loads():
	# A branch whose conditions its author has not written has no output, as
	# the server writes it (§7.8), and so no port, in a draft and in a release.
	for draft in [false, true]:
		var files := Archives.release(PROJECT, R140)
		Archives.write_game(GAME, Archives.draft_of(files) if draft else files)
		_change(HARBOUR, func(b):
			var ports: Array = b.nodes[1].outputs.map(func(o): return o.id)
			b.nodes[1].outputs = []
			b.connections = b.connections.filter(func(c): return not c.fromPort in ports))
		var error := {}
		var p := StorycreepProject._load(GAME, error, _quiet())
		assert_not_null(p, "draft %s: %s" % [draft, error.get("message")])
		if p == null:
			continue
		var board := p.get_board(B1, error)
		assert_eq(error, {}, "draft %s" % draft)
		assert_eq(board.get("nodes", [{}, {}])[1].get("outputs"), [], "draft %s" % draft)


func test_a_backslash_escaped_before_u0000_is_no_nul():
	# "\\u0000" is a backslash and u0000, not the escape of a NUL.
	Archives.write_game(GAME, Archives.release(PROJECT, R140))
	_replace(SETTINGS, "\"bell\"", "\"be\\\\u0000ll\"")
	var error := {}
	var p := StorycreepProject.load(GAME, error)
	assert_not_null(p, str(error.get("message")))
	if p != null:
		assert_has(p.list_signals(), "be\\u0000ll")


func test_the_escape_of_a_nul_is_told_by_the_run_of_backslashes_before_it():
	# \u0000 after an odd run of backslashes is the escape of a NUL, and after
	# an even run a backslash and u0000, however long the run, as of
	# millions, of which a regex would give up.
	for run in [0, 1, 2, 3, 3000000, 3000001]:
		var text := "[\"a%s\\u0000\"]" % "\\".repeat(run)
		assert_eq(Loader.escapes_nul(text), run % 2 == 0, str(run))
	assert_false(Loader.escapes_nul("[\"\\\\u0000\", \"u0000\", \"\\u00a0\"]"))


func test_a_number_of_a_power_of_10_beyond_400_fails_its_file():
	# Godot's JSON reads a number as the integer of its first 18 digits times
	# the power of 10 of the last of them, and warns of a power beyond ±511,
	# which GUT 9.6 and newer fail a test of. Each such number is refused
	# before Godot parses the text, wherever Godot's JSON would start to read
	# it, as after a literal, a number, or a string of many escapes, in a
	# text that is not JSON.
	var zeros := "0".repeat(400)
	var beyond := ["[1e-600]", "[-1E+600]", "[1e401]", "[1e-401]", "[0e999]", "[1e1000]", "[1.e5000]",
		"[1%s]" % "0".repeat(420), "[0.%s5e420]" % zeros, "[true1e600]", "[false-1e600]", "[1e5-1e600]",
		"[-.5e600]", "{\"a\": \"%s\" 1e600}" % "\\\"".repeat(100000), "[\"\\\\\"1e600]"]
	for text in beyond:
		assert_true(Loader.number_beyond(text), text.left(60))
	# The server's floats, of a power from -340 to 308, numbers of a power of
	# ±400 at most, and strings that hold what would be one, as an ID may,
	# are left to Godot's JSON, which reads them without a warning.
	var within := ["[1.7976931348623157e308, 2.2250738585072014e-308, 5e-324, -0.5, 12, 1e-6]",
		"[1e400, 1e-400, 0e400, 1%s, 0.%s1]" % ["0".repeat(410), zeros],
		"[\"1e600\", \"a\\\"1e600\", \"nd_01JE5X3E123K\", \"%s\"]" % "1".repeat(500)]
	for text in within:
		assert_false(Loader.number_beyond(text), text.left(60))
		assert_eq(JSON.new().parse(text), OK, text.left(60))
	# A float's default of 1e-600 fails its file; the server's greatest and
	# least normal floats load, as the doubles nearest them, which Godot's
	# JSON reads the least of as 0.
	Archives.write_game(GAME, Archives.release(PROJECT, R140))
	_replace(VARIABLES, "\"default\": 0.1,", "\"default\": 1e-600,")
	var error := {}
	assert_null(StorycreepProject.load(GAME, error))
	assert_eq([error.get("code"), error.get("context", {}).get("file"), error.get("context", {}).get("pointer")],
			[INVALID, VARIABLES, ""])
	for written in ["1.7976931348623157e308", "2.2250738585072014e-308"]:
		Archives.write_game(GAME, Archives.release(PROJECT, R140))
		_replace(VARIABLES, "\"default\": 0.1,", "\"default\": %s," % written)
		var p := StorycreepProject.load(GAME, error)
		assert_not_null(p, "%s: %s" % [written, error.get("message")])
		if p != null:
			var luck := p.get_variable_def("luck")
			assert_eq([typeof(luck.default), Semantics.bits_of(luck.default)],
					[TYPE_FLOAT, Semantics.bits_of(Semantics.parse_float(written)[0])], written)


func test_a_number_is_read_as_the_double_nearest_it():
	# Godot's JSON reads 94.67554092407227, a double of the server's, as the
	# double after it, and 2.2250738585072014e-308 as 0, as it reads about one
	# of four of the server's floats of 17 digits other than the double that
	# they write: the loader reads each such number itself, correctly rounded,
	# as Go's and play mode's loaders read it (§5.8.9), a float's default, a
	# literal of an AST, and an int of 16 digits alike.
	for written in ["94.67554092407227", "2.2250738585072014e-308", "1e+300", "0.30000000000000004", "5e-324"]:
		Archives.write_game(GAME, Archives.release(PROJECT, R140))
		_replace(VARIABLES, "\"default\": 0.1,", "\"default\": %s," % written)
		var error := {}
		var p := StorycreepProject.load(GAME, error)
		assert_not_null(p, "%s: %s" % [written, error.get("message")])
		if p != null:
			assert_eq(Semantics.bits_of(p.get_variable_def("luck").default),
					Semantics.bits_of(Semantics.parse_float(written)[0]), written)
	assert_ne(Semantics.bits_of(JSON.parse_string("[94.67554092407227]")[0]),
			Semantics.bits_of(Semantics.parse_float("94.67554092407227")[0]), "which Godot's JSON reads otherwise")
	# A number in a string is a string, and a text that holds the strings that
	# the loader writes in place of numbers keeps its own.
	var exact := Loader.exact_numbers("{\"a\": \"1e+300\", \"b\": [94.67554092407227, -1e-300], \"c\": 1.5}")
	var data = Loader.with_numbers(JSON.parse_string(exact.text), exact.numbers)
	assert_eq(data.a, "1e+300")
	assert_eq([Semantics.bits_of(data.b[0]), Semantics.bits_of(data.b[1]), data.c],
			[Semantics.bits_of(Semantics.parse_float("94.67554092407227")[0]),
			Semantics.bits_of(Semantics.parse_float("-1e-300")[0]), 1.5])
	var marker := "\"%s\"" % (String.chr(0xE000) + "number 0")
	exact = Loader.exact_numbers("[%s, 94.67554092407227]" % marker)
	data = Loader.with_numbers(JSON.parse_string(exact.text), exact.numbers)
	assert_eq(data[0], String.chr(0xE000) + "number 0", "a string of the text is never read as a number")
	assert_eq(Semantics.bits_of(data[1]), Semantics.bits_of(Semantics.parse_float("94.67554092407227")[0]))
	# A number that no double holds is Godot's to read, which the checks
	# refuse, and a text without a number that Godot may misread is left as
	# it is.
	assert_eq(Loader.exact_numbers("[1e309]").numbers, {})
	assert_eq(Loader.exact_numbers("[\"nd_01JE5X3E123K\", 1.5, 12, 1e-6]").numbers, {})
	# A number before a colon, an object's key, which is not JSON, is left for
	# Godot to refuse.
	exact = Loader.exact_numbers("{12345678901234567 :1, \"a\": 0.30000000000000004}")
	assert_eq(exact.numbers.size(), 1, "the value alone")
	assert_ne(JSON.new().parse(exact.text), OK, "which Godot refuses")


func test_utf8_is_told_as_disk_tells_it():
	# The loader tells UTF-8 by its bytes read as Latin-1, chunk by chunk,
	# without decoding them, which would report an error of each sequence
	# that is not UTF-8, as Disk.text_of tells it, byte by byte: of every
	# three of these bytes, alone and between ASCII, and of text of every
	# length of character, in chunks that end within characters.
	var bytes_of := [0x41, 0x7F, 0x80, 0x8F, 0x90, 0x9F, 0xA0, 0xBF, 0xC0, 0xC1, 0xC2, 0xDF, 0xE0, 0xE1, 0xEC, 0xED,
		0xEE, 0xEF, 0xF0, 0xF1, 0xF3, 0xF4, 0xF5, 0xFF]
	var differ := []
	for a in bytes_of:
		for b in bytes_of:
			for c in bytes_of:
				for bytes in [PackedByteArray([a, b, c]), PackedByteArray([0x20, a, b, c, 0x20])]:
					var utf8: bool = Disk.text_of(bytes) != ""
					for chunk in [1, 2, Loader.UTF8_CHUNK]:
						if Loader.is_utf8(bytes.get_string_from_ascii(), chunk) != utf8:
							differ.append([bytes.hex_encode(), chunk])
	var text := "aé€😀".repeat(20).to_utf8_buffer().get_string_from_ascii()
	for chunk in range(1, 9):
		if not Loader.is_utf8(text, chunk):
			differ.append(["text", chunk])
	assert_eq(differ, [])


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
		var p := StorycreepProject._load(path, error, _quiet())
		assert_not_null(p, "%s: %s" % [dir, error.get("message")])
		if p == null:
			continue
		for b in p.list_boards():
			assert_ne(p.get_board(b.id, error), {}, "%s: %s" % [dir, error.get("message")])


# _quiet returns a reader that records the warning of draft data, which the
# jumpers suite and the draft set are, and prints none: these tests do not
# test it, and GUT 9.5 fails a test of a warning that it did not expect.
func _quiet():
	var reader := Reader.new()
	reader.quiet = true
	return reader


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
