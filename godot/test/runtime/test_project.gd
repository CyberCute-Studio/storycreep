extends GutTest

# The runtime's loader (PRD FR-GODOT-05, §6.5, §7.9, §8.4.1, FR-SYNC-07 AC3,
# FR-SYNC-06 AC3, FR-EXPR-04 AC4; runtime/storycreep_project.gd): a
# snapshot's manifest and project files loaded, each board's file read the
# first time that the board is asked for, through the boards index, and
# kept, its variables addressed by scope, and a snapshot that the runtime
# does not read refused with one runtime_error, loading nothing.

const Reader := preload("res://addons/storycreep/runtime/reader.gd")
const Loader := preload("res://addons/storycreep/runtime/loader.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const Archives := preload("res://test/support/archives.gd")
const PackGame := preload("res://test/support/pack_game.gd")

const HOOK := "../testdata/synthetic-schema/register.gd"
const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
const ROOT := "user://storycreep-runtime-test"
const GAME := "user://storycreep-runtime-test/game"
# RES is where a test writes a game's files under res://, beside the game's.
const RES := "res://storycreep/runtime-test"
const RUNTIME := "res://addons/storycreep/runtime"
const HARBOUR := "boards/harbour-intro.json"
const GATE := "boards/keepers-gate.json"
const B1 := "bd_000000000000000000000000B1"
const B2 := "bd_000000000000000000000000B2"
const B3 := "bd_000000000000000000000000B3"
const PROJECT_FILES := ["storycreep.json", "project/settings.json", "project/variables.json",
	"project/component_types.json", "project/components.json"]


# TestRuntime is a runtime that reads with the test's reader, and records
# the runtime errors that it would print, which GUT 9.5 and newer would fail
# a test of.
class TestRuntime extends StorycreepRuntime:
	var reader
	var printed := PackedStringArray()

	func _reader():
		return reader

	func _print(text: String) -> void:
		printed.append(text)


# HeldReader is a reader that holds the read of the file held, once it says
# so with started, until the test posts release, or HOLD_MSEC at most, so
# that a project that held up the test's thread fails the test, rather than
# hangs it.
class HeldReader extends Reader:
	const HOLD_MSEC := 3000
	var held := ""
	var started := Semaphore.new()
	var release := Semaphore.new()

	func bytes_of(path: String):
		if path == held:
			started.post()
			var until := Time.get_ticks_msec() + HOLD_MSEC
			while not release.try_wait() and Time.get_ticks_msec() < until:
				OS.delay_msec(5)
		return super(path)


func before_each():
	Disk.remove_tree(ROOT)
	Disk.remove_tree(RES)
	Archives.write_game(GAME, Archives.release(PROJECT, R140))


func after_each():
	Disk.remove_tree(ROOT)
	Disk.remove_tree(RES)


func test_a_release_loads_with_what_it_holds():
	var error := {"stale": true}
	var p := StorycreepProject.load(GAME, error)
	assert_not_null(p)
	assert_eq(error, {}, "a load that loads clears error")
	assert_eq([p.schema_version, p.project_id, p.snapshot_id, p.version, p.is_draft],
		[1, PROJECT, R140, "1.4.0", false])
	assert_eq(p.entry, {"board_id": B1, "node_id": "nd_000000000000000000000000N1"})
	assert_eq(p.list_signals(), PackedStringArray(["bell", "door_open"]))
	var boards := p.list_boards()
	assert_eq(boards.size(), 3)
	assert_eq([boards[0].id, boards[0].slug, boards[0].file], [B1, "harbour-intro", HARBOUR])
	assert_eq(boards[2], {"file": "boards/empty.json", "id": B3, "name": "Empty", "slug": "empty"})
	assert_true(boards[0].is_read_only(), "the index's entries are read-only")
	assert_true(boards.is_read_only(), "and so is their list")


func test_a_games_change_of_a_field_changes_nothing_that_the_project_runs_on():
	# The fields are a game's to read: the project reads none of them back.
	var p := StorycreepProject.load(GAME)
	assert_not_null(p)
	if p == null:
		return
	p.schema_version = 2
	p.entry = {}
	p.is_draft = true
	var error := {}
	assert_ne(p.get_board(B1, error), {}, str(error))


func test_the_signals_are_listed_sorted():
	_change(GAME, "project/settings.json", func(s): s.signals = ["door_open", "bell"])
	var p := StorycreepProject.load(GAME)
	assert_not_null(p)
	if p != null:
		assert_eq(p.list_signals(), PackedStringArray(["bell", "door_open"]))


func test_the_host_functions_are_listed_sorted():
	var p := StorycreepProject.load(GAME)
	assert_eq(p.list_functions(), [] as Array[Dictionary], "a project that declares none has none")
	var declared := [{"name": "take", "parameters": [{"name": "item", "type": "string"}], "pure": false,
		"returns": "int"}, {"description": "What the crew carries.", "name": "load_of", "parameters": [], "pure": true,
		"returns": "float"}]
	_change(GAME, "project/settings.json", func(s): s.functions = declared)
	p = StorycreepProject.load(GAME)
	assert_not_null(p)
	if p == null:
		return
	var functions := p.list_functions()
	assert_eq(functions, [declared[1], declared[0]] as Array[Dictionary])
	assert_true(functions.is_read_only() and functions[1].is_read_only() and functions[1].parameters.is_read_only()
		and functions[1].parameters[0].is_read_only(), "read-only, at every depth")


func test_a_board_is_read_by_its_id_or_slug_once_and_kept():
	var reader := Reader.new()
	var p := StorycreepProject._load(GAME, {}, reader)
	var by_slug := p.get_board("harbour-intro")
	var by_id := p.get_board(B1)
	assert_true(is_same(by_slug, by_id), "the board is kept")
	assert_eq(reader.opened.count(GAME.path_join(HARBOUR)), 1, "its file is read once")
	assert_eq(by_id.board.id, B1)
	assert_eq(by_id.nodes.size(), 5)
	assert_eq(by_id.connections.size(), 7)
	assert_true(by_id.is_read_only() and by_id.nodes.is_read_only() and by_id.nodes[0].is_read_only(),
		"the board is read-only")
	var copy: Dictionary = by_id.duplicate(true)
	copy.board = {}
	assert_eq(p.get_board(B1).board.id, B1, "a copy changes nothing of the board")
	var error := {"stale": true}
	assert_eq(p.get_board("nowhere", error), {}, "a board that the index does not have")
	assert_eq(error, {}, "is no error of a load")
	assert_eq(p.get_board("empty").nodes, [])


func test_a_board_kept_is_handed_out_while_another_thread_reads_another_boards_file():
	# A thread that reads a board's file holds up the threads that ask for
	# that board, which read it once, and no other.
	var reader := HeldReader.new()
	var p := StorycreepProject._load(GAME, {}, reader)
	assert_not_null(p)
	if p == null:
		return
	assert_ne(p.get_board(B1), {})
	reader.held = GAME.path_join(GATE)
	var first := Thread.new()
	first.start(func(): return p.get_board(B2))
	reader.started.wait()
	var second := Thread.new()
	second.start(func(): return p.get_board("keepers-gate"))
	var start := Time.get_ticks_msec()
	assert_ne(p.get_board(B1), {})
	var waited := Time.get_ticks_msec() - start
	reader.release.post()
	var gate: Dictionary = first.wait_to_finish()
	var again: Dictionary = second.wait_to_finish()
	assert_lt(waited, HeldReader.HOLD_MSEC / 3, "the board kept is handed out at once")
	assert_eq(gate.get("board", {}).get("id"), B2)
	assert_true(is_same(gate, again), "a thread that asked for the board being read got the board read")
	assert_eq(reader.opened.count(GAME.path_join(GATE)), 1, "whose file is read once")


# Verifies: FR-GODOT-05/AC4
func test_following_a_jumper_opens_the_target_boards_file_alone():
	var reader := Reader.new()
	var p := StorycreepProject._load(GAME, {}, reader)
	var loaded := PackedStringArray()
	for path in PROJECT_FILES:
		loaded.append(GAME.path_join(path))
	assert_eq(reader.opened, loaded, "the load opens the manifest and the project's files alone")
	assert_eq(p.list_boards().size(), 3)
	assert_eq(reader.opened, loaded, "list_boards opens no board's file")
	var harbour := p.get_board(p.entry.board_id)
	loaded.append(GAME.path_join(HARBOUR))
	assert_eq(reader.opened, loaded, "entering the entry's board opens its file")
	var jumper := {}
	for n in harbour.nodes:
		if n.type == "jumper":
			jumper = n
	assert_eq(jumper.target.boardId, B2, "the jumper leads to another board")
	var gate := p.get_board(jumper.target.boardId)
	loaded.append(GAME.path_join(GATE))
	assert_eq(reader.opened, loaded, "following the jumper opens exactly one file, the target's")
	assert_eq(gate.nodes[0].id, jumper.target.nodeId)
	p.get_board(B2)
	p.get_board("harbour-intro")
	assert_eq(reader.opened, loaded, "a board read once is not read again")


func test_numbers_are_typed_by_their_declarations():
	# Godot's JSON reads every number as a float; the format's ints are ints.
	_change(GAME, "project/variables.json", func(data: Dictionary):
		data.variables[1].default = 2  # luck, a float, written as 2
		data.variables[5].default = 7.0)  # coins, an int, written as 7.0
	var p := StorycreepProject.load(GAME)
	var coins := p.get_variable_def("coins")
	assert_eq([typeof(coins.default), coins.default], [TYPE_INT, 7])
	var luck := p.get_variable_def("luck")
	assert_eq([typeof(luck.default), luck.default], [TYPE_FLOAT, 2.0])
	assert_eq(typeof(p.get_variable_def("negzero").default), TYPE_FLOAT)
	assert_eq(typeof(p.get_variable_def("visits_here", "harbour-intro").default), TYPE_INT)
	var harbour := p.get_board("harbour-intro")
	var statements: Array = harbour.nodes[0].onEnter.ast.statements
	assert_eq([typeof(statements[0].value.value), statements[0].value.value], [TYPE_INT, 1], "an int literal")
	assert_eq(typeof(harbour.nodes[1].onEnter.ast.statements[0].value.right.value), TYPE_FLOAT, "a float literal")
	for c in harbour.connections:
		assert_eq(typeof(c.order), TYPE_INT, "a connection's order")
	assert_eq(typeof(harbour.nodes[1].outputs[2].order), TYPE_INT, "an output's order")
	assert_eq(typeof(p.schema_version), TYPE_INT)
	var components: Dictionary = p._components.by_id
	var trust = components["cmp_000000000000000000000000C1"].attributes["atr_000000000000000000000000A1"]
	assert_eq([typeof(trust), trust], [TYPE_INT, 2], "a component's value of an int attribute")
	var definition = p._component_types.definitions["ct_000000000000000000000000T1"]["atr_000000000000000000000000A1"]
	assert_eq(typeof(definition.default), TYPE_INT, "an int attribute's default")


func test_variables_are_addressed_by_their_scope():
	_change(GAME, "project/variables.json", func(data: Dictionary):
		data.variables.append({"id": "var_000000000000000000000000VA", "key": "coins", "scope": "board",
			"boardId": B1, "type": "int", "default": 9})
		data.variables.append({"id": "var_000000000000000000000000VB", "key": "var_000000000000000000000000ZZ",
			"scope": "global", "type": "bool", "default": false}))
	var p := StorycreepProject.load(GAME)
	assert_eq(p.get_variable_def("coins").id, "var_000000000000000000000000V6", "a key alone names a global")
	assert_eq(p.get_variable_def("coins", "harbour-intro").id, "var_000000000000000000000000VA",
		"a key and a board's slug name its variable")
	assert_eq(p.get_variable_def("coins", B1).id, "var_000000000000000000000000VA", "and its ID")
	assert_eq(p.get_variable_def("visits_here"), {}, "a key never falls back to a board's variable")
	assert_eq(p.get_variable_def("visits_here", "harbour-intro").id, "var_000000000000000000000000V7")
	assert_eq(p.get_variable_def("visits_here", "keepers-gate"), {}, "nor to another board's")
	assert_eq(p.get_variable_def("coins", "nowhere"), {}, "of a board that is not there")
	assert_eq(p.get_variable_def("var_000000000000000000000000V7").key, "visits_here", "an ID names one variable")
	assert_eq(p.get_variable_def("var_000000000000000000000000V7", B1), {}, "an ID with a board names none")
	assert_eq(p.get_variable_def("var_000000000000000000000000ZZ"), {}, "a key spelled as an ID is read as an ID")
	assert_eq(p.variable_id("gate_word", B2), "var_000000000000000000000000V9")
	assert_eq(p.variable_id("gate_word"), "")
	assert_eq(p.variable_id("nope"), "")
	assert_true(p.get_variable_def("coins").is_read_only())


# Verifies: FR-SYNC-07/AC3
func test_an_out_of_range_manifest_is_refused_with_one_runtime_error_and_loads_nothing():
	_change(GAME, "storycreep.json", func(m: Dictionary): m.schemaVersion = 2)
	var reader := Reader.new()
	var runtime := _runtime(reader)
	assert_eq(runtime.load_project(GAME), ERR_FILE_UNRECOGNIZED)
	assert_signal_emit_count(runtime, "runtime_error", 1)
	var args: Array = get_signal_parameters(runtime, "runtime_error")
	assert_eq(args[0], "schema_unsupported")
	assert_eq(args[1], GAME.path_join("storycreep.json") + " at /schemaVersion is 2, a version of the published "
		+ "format that this runtime does not read: it reads 1")
	assert_eq(args[2], {"path": GAME, "file": "storycreep.json", "pointer": "/schemaVersion"})
	assert_eq(runtime.snapshot_info(), {}, "it loads nothing")
	assert_eq(reader.opened, PackedStringArray([GAME.path_join("storycreep.json")]),
		"it reads nothing but the manifest")

	# Its version is checked before anything else of it: a newer astVersion
	# and a manifest that no version 1 is are refused for their version.
	_change(GAME, "storycreep.json", func(m: Dictionary):
		m.schemaVersion = 0
		m.astVersion = 9
		m.erase("boards"))
	var error := {}
	assert_null(StorycreepProject.load(GAME, error))
	assert_eq([error.code, error.context.pointer], [Loader.SCHEMA_INVALID, "/schemaVersion"])
	_change(GAME, "storycreep.json", func(m: Dictionary): m.schemaVersion = 3)
	assert_null(StorycreepProject.load(GAME, error))
	assert_eq(error.code, Loader.SCHEMA_UNSUPPORTED)


# The test-only synthetic version, registered by its hook, is read as version
# 1 is, and version 1 still is; without the hook, it is refused.
func test_the_synthetic_version_loads_where_it_is_registered():
	Archives.write_game(GAME, Archives.synthetic_release(PROJECT, R140))
	var error := {}
	assert_null(StorycreepProject.load(GAME, error))
	assert_eq(error.code, Loader.SCHEMA_UNSUPPORTED)
	assert_eq(error.message, GAME.path_join("storycreep.json") + " at /schemaVersion is 2, a version of the "
		+ "published format that this runtime does not read: it reads 1")
	var reader := Reader.new()
	var hook = load(ProjectSettings.globalize_path("res://").path_join(HOOK).simplify_path()).new()
	assert_eq(hook.register(reader.versions), OK)
	var p := StorycreepProject._load(GAME, error, reader)
	assert_not_null(p, str(error))
	assert_eq(p.schema_version, 2)
	for b in p.list_boards():
		assert_ne(p.get_board(b.id, error), {}, str(error))
	Archives.write_game(GAME, Archives.release(PROJECT, R140))
	p = StorycreepProject._load(GAME, error, reader)
	assert_not_null(p, str(error))
	assert_eq(p.schema_version, 1)

	_change(GAME, "storycreep.json", func(m: Dictionary): m.schemaVersion = 3)
	assert_null(StorycreepProject._load(GAME, error, reader))
	assert_eq(error.message, GAME.path_join("storycreep.json") + " at /schemaVersion is 3, a version of the "
		+ "published format that this runtime does not read: it reads 1 to 2")


# Verifies: FR-EXPR-04/AC4
func test_a_snapshot_of_newer_expressions_fails_load_project_and_loads_nothing():
	var newer := Archives.sealed(Archives.release(PROJECT, R140), HARBOUR, "\"function\": \"visited\"",
		"\"function\": \"visited_since\"")
	newer = Archives.with_manifest(newer, func(m: Dictionary): m.astVersion = 99)
	Archives.write_game(GAME, newer)
	var reader := Reader.new()
	var runtime := _runtime(reader)
	assert_eq(runtime.load_project(GAME), ERR_FILE_UNRECOGNIZED)
	assert_signal_emit_count(runtime, "runtime_error", 1)
	var args: Array = get_signal_parameters(runtime, "runtime_error")
	assert_eq(args[0], "ast_unsupported")
	assert_eq(args[1], GAME.path_join("storycreep.json") + " at /astVersion is 99, newer than the expressions that "
		+ "this runtime evaluates, of version 2: update the Storycreep addon")
	assert_eq(runtime.snapshot_info(), {}, "it loads nothing")
	assert_eq(reader.opened, PackedStringArray([GAME.path_join("storycreep.json")]), "nor reads any other file")

	# The same project without that call publishes with the old astVersion,
	# and loads.
	Archives.write_game(GAME, Archives.release(PROJECT, R140))
	reader = Reader.new()
	runtime = _runtime(reader)
	assert_eq(runtime.load_project(GAME), OK)
	assert_signal_emit_count(runtime, "runtime_error", 0)
	assert_eq(runtime.snapshot_info(), {"id": R140, "version": "1.4.0", "channel": "release", "schema_version": 1,
		"is_draft": false})


# A call of a function that the language does not have, in a snapshot whose
# astVersion says it has none, is refused as its board is read (§7.9).
func test_a_call_of_an_unknown_function_is_refused_as_its_board_loads():
	Archives.write_game(GAME, Archives.sealed(Archives.release(PROJECT, R140), HARBOUR, "\"function\": \"visited\"",
		"\"function\": \"visited_since\""))
	var p := StorycreepProject.load(GAME)
	assert_not_null(p, "the project loads, as its boards are read as they are entered")
	var error := {}
	assert_eq(p.get_board(B1, error), {})
	assert_eq(error.code, Loader.UNKNOWN_CONSTRUCT)
	assert_eq(error.context, {"path": GAME, "file": HARBOUR, "pointer": "/connections/0/condition/ast/right/operand/function",
		"board": B1})
	assert_string_contains(error.message, "is \"visited_since\", which is no function of the language")
	var again := {}
	assert_eq(p.get_board("harbour-intro", again), {})
	assert_eq(again, error, "a board that does not load does not load again")
	assert_ne(p.get_board(B2), {}, "the other boards load")


# Verifies: FR-SYNC-06/AC3
func test_draft_data_gives_exactly_one_warning_per_load():
	var draft := Archives.draft_of(Archives.release(PROJECT, R140))
	Archives.write_game(GAME, draft)
	var reader := Reader.new()
	var p := StorycreepProject._load(GAME, {}, reader)
	assert_not_null(p)
	assert_eq([p.is_draft, p.snapshot_id, p.version], [true, "", ""])
	var name: String = Archives.manifest_of(draft["storycreep.json"]).project.name
	assert_eq(reader.warned, PackedStringArray([("Storycreep: %s holds the working draft of %s, as it was exported "
		+ "at 2026-12-04T10:15:00Z, and no release: it may hold unfinished work, so test with it, and ship a game "
		+ "with a release.") % [GAME, name]]))
	for b in p.list_boards():
		p.get_board(b.id)
	p.get_variable_def("coins")
	assert_eq(reader.warned.size(), 1, "reading its boards gives no other")

	var runtime := _runtime(reader)
	assert_eq(runtime.load_project(GAME), OK)
	assert_eq(reader.warned.size(), 2, "the next load gives its own")
	assert_signal_emit_count(runtime, "runtime_error", 0)
	assert_eq(runtime.snapshot_info(), {"id": "", "version": "", "channel": "draft", "schema_version": 1,
		"is_draft": true})
	# GUT 9.6 and newer see the warnings that push_warning printed, and so
	# does GUT 9.5, which counts each as an engine error, which would fail
	# the test unless it is marked as expected; GUT 9.4 sees none.
	if has_method("assert_push_warning_count"):
		call("assert_push_warning_count", 2)
	elif has_method("get_errors"):
		var printed := 0
		for e in call("get_errors"):
			if e.contains_text("holds the working draft"):
				e.handled = true
				printed += 1
		assert_eq(printed, 2, "push_warning printed each warning")

	Archives.write_game(GAME, Archives.release(PROJECT, R140))
	reader = Reader.new()
	assert_not_null(StorycreepProject._load(GAME, {}, reader))
	assert_eq(reader.warned, PackedStringArray(), "a release gives none")


func test_a_draft_jumper_may_lack_its_target_and_a_releases_may_not():
	_change(GAME, HARBOUR, func(b: Dictionary): b.nodes[3].erase("target"))
	var p := StorycreepProject.load(GAME)
	var error := {}
	assert_eq(p.get_board(B1, error), {})
	assert_eq([error.code, error.context.pointer], [Loader.SCHEMA_INVALID, "/nodes/3"])
	Archives.write_game(GAME, Archives.draft_of(Archives.release(PROJECT, R140)))
	_change(GAME, HARBOUR, func(b: Dictionary): b.nodes[3].erase("target"))
	p = StorycreepProject._load(GAME, error, _quiet())
	assert_ne(p.get_board(B1, error), {}, str(error))


func test_files_that_cannot_be_read_fail_the_load():
	var runtime := _runtime(Reader.new())
	assert_eq(runtime.load_project(ROOT.path_join("nowhere")), ERR_FILE_CANT_READ)
	var args: Array = get_signal_parameters(runtime, "runtime_error")
	assert_eq(args[0], "file_unreadable")
	assert_eq(args[1], ROOT.path_join("nowhere/storycreep.json") + " is not there")
	DirAccess.remove_absolute(GAME.path_join("project/components.json"))
	var error := {}
	assert_null(StorycreepProject.load(GAME, error))
	assert_eq([error.code, error.context.file], [Loader.FILE_UNREADABLE, "project/components.json"])
	Archives.write_game(GAME, Archives.release(PROJECT, R140))
	DirAccess.remove_absolute(GAME.path_join(GATE))
	var p := StorycreepProject.load(GAME)
	assert_eq(p.get_board(B2, error), {})
	assert_eq(error.message, GAME.path_join(GATE) + " is not there")


func test_a_load_that_fails_leaves_the_runtime_without_a_project():
	var runtime := _runtime(Reader.new())
	assert_eq(runtime.load_project(GAME), OK)
	assert_eq(runtime.snapshot_info().id, R140)
	assert_eq(runtime.load_project(ROOT.path_join("nowhere")), ERR_FILE_CANT_READ)
	assert_eq(runtime.snapshot_info(), {}, "the project loaded before is gone")


# Verifies: FR-GODOT-05/AC2
func test_a_game_run_from_its_pack_reads_the_snapshot_as_the_editor_does():
	# An exported game runs from its pack, which holds its res://: a pack of
	# the project's settings and classes, the runtime, a game, and the
	# release's files in res://storycreep/, which Godot runs as it runs an
	# exported game's, in a process of its own, reads what the editor reads
	# of the release's files. A pack is not mounted here, since Godot then
	# reads every folder of res:// from it alone.
	var pck := ROOT.path_join("game.pck")
	var files := {"res://project.godot": "res://project.godot", "res://pack_game.gd": "res://test/support/pack_game.gd",
		"res://.godot/global_script_class_cache.cfg": "res://.godot/global_script_class_cache.cfg"}
	for path in Disk.files_under(RUNTIME):
		files[RUNTIME.path_join(path)] = RUNTIME.path_join(path)
	for path in Disk.files_under(GAME):
		files["res://storycreep".path_join(path)] = GAME.path_join(path)
	var packer := PCKPacker.new()
	assert_eq(packer.pck_start(pck), OK)
	for path in files:
		assert_eq(packer.add_file(path, files[path]), OK, path)
	assert_eq(packer.flush(), OK)
	var output := []
	var code := OS.execute(OS.get_executable_path(), ["--headless", "--main-pack", ProjectSettings.globalize_path(pck),
		"-s", "res://pack_game.gd"], output, true)
	var printed := ""
	var said := "".join(PackedStringArray(output))
	for line in said.split("\n"):
		if line.begins_with(PackGame.PREFIX):
			printed = line.trim_prefix(PackGame.PREFIX).strip_edges()
	assert_eq(code, 0, "the game ran")
	var loose := StorycreepProject.load(GAME)
	assert_eq(printed, Marshalls.variant_to_base64(PackGame.everything(loose)),
		"the game read what the editor reads: %s" % said)


# Verifies: FR-GODOT-05/AC2
func test_the_runtime_reads_alike_in_the_editor_and_in_debug_and_release_exports():
	# The runtime differs in no build: it reads its files through FileAccess,
	# by their res:// paths, which an exported game reads from its pack, and
	# asks nothing of the build it runs in, nor runs code that a release build
	# leaves out, as assert does, but for the default of the strict mode,
	# OS.is_debug_build() (§8.4.2, FR-GODOT-08), which is the one difference
	# that it makes between builds. A game run from its pack is tested above.
	var builds := ["assert(", "is_debug_build", "is_editor_hint", "has_feature", "globalize_path", "DirAccess",
		"ResourceLoader", "OS.get_executable_path", "Engine."]
	var strict_default := "var strict_mode: bool = OS.is_debug_build()"
	var scripts := 0
	for path in Disk.files_under(RUNTIME):
		if path.get_extension() != "gd":
			continue
		scripts += 1
		var code := _code(RUNTIME.path_join(path))
		if path == "storycreep_runtime.gd":
			assert_eq(code.count(strict_default), 1, "the strict mode's default is the build's")
			code = code.replace(strict_default, "")
		for name in builds:
			assert_eq(code.find(name), -1, "%s calls %s" % [path, name])
	assert_gt(scripts, 3)


# Verifies: FR-GODOT-05/AC3
func test_the_runtime_writes_nothing():
	# No script of the runtime opens a file but to read it, nor writes,
	# saves, or reaches the network (§8.7).
	var writes := ["FileAccess.WRITE", "FileAccess.READ_WRITE", "FileAccess.WRITE_READ", "store_", "DirAccess",
		"ResourceSaver", "ConfigFile", "save(", "OS.execute", "OS.create_process", "OS.shell_open", "HTTPRequest",
		"HTTPClient", "StreamPeer", "PacketPeer", "TCPServer", "UDPServer", "WebSocket"]
	for path in Disk.files_under(RUNTIME):
		if path.get_extension() != "gd":
			continue
		var code := _code(RUNTIME.path_join(path))
		for name in writes:
			assert_eq(code.find(name), -1, "%s calls %s" % [path, name])
		assert_eq(code.count("FileAccess.open("), code.count(", FileAccess.READ)"),
			"%s opens a file but to read it" % path)
	# A game's run of the runtime over its files in res:// leaves every file
	# of the project as it was.
	Archives.write_game(RES, Archives.draft_of(Archives.release(PROJECT, R140)))
	var before := _project_files()
	var p := StorycreepProject._load(RES, {}, _quiet())
	assert_not_null(p)
	for b in p.list_boards():
		p.get_board(b.id)
	p.get_variable_def("coins")
	var runtime := _runtime(_quiet())
	assert_eq(runtime.load_project(RES), OK)
	assert_eq(runtime.load_project(RES.path_join("nowhere")), ERR_FILE_CANT_READ)
	assert_eq(_project_files(), before, "no file under res:// changed")


# _quiet returns a reader that records the warning of draft data and prints
# none, for a test that does not test it.
func _quiet():
	var reader := Reader.new()
	reader.quiet = true
	return reader


func _runtime(reader) -> TestRuntime:
	var runtime: TestRuntime = autofree(TestRuntime.new())
	runtime.reader = reader
	watch_signals(runtime)
	return runtime


# _change changes the JSON of the file at path in dir by change, a Callable
# that takes it parsed and changes it.
func _change(dir: String, path: String, change: Callable) -> void:
	var json := JSON.new()
	assert_eq(json.parse(FileAccess.get_file_as_string(dir.path_join(path))), OK)
	change.call(json.data)
	Disk.write_file(dir.path_join(path), JSON.stringify(json.data, "  ", true).to_utf8_buffer())


# _project_files returns each file of the project, but those of the engine's
# own cache, .godot, with its size and when it was last changed, by its path.
func _project_files() -> Dictionary:
	var out := {}
	for path in Disk.files_under("res://"):
		if path.begins_with(".godot/"):
			continue
		var full := "res://".path_join(path)
		var f := FileAccess.open(full, FileAccess.READ)
		out[path] = [FileAccess.get_modified_time(full), f.get_length() if f != null else -1]
	return out


# _code returns a GDScript file's text without its comments, as far as a line
# comment that no string before it on its line holds a "#" of.
func _code(path: String) -> String:
	var lines := []
	for line in FileAccess.get_file_as_string(path).split("\n"):
		var hash := line.find("#")
		lines.append(line if hash < 0 else line.substr(0, hash))
	return "\n".join(PackedStringArray(lines))
