extends GutTest

# The runtime's flow API (PRD §8.4.2–§8.4.4, FR-GODOT-06, plan note N110;
# runtime/storycreep_runtime.gd): every signal of §8.4.3 with its payload,
# the choices that conditions hide, with why, a walkthrough that parses no
# expression, variables addressed by scope and by ID across a rename, the
# attributes, a board whose file does not load as the flow needs it, a node
# found without its board, the texts and the speaker that a game shows,
# load_state of a state through JSON, the calls and the saves that the
# handlers of the signals make, and the host functions that a game
# registers, whatever they do. The flow's order, of every
# kind of node and call, is the conformance suite's (test_conformance.gd).

const Conformance := preload("res://test/support/conformance.gd")
const Reader := preload("res://addons/storycreep/runtime/reader.gd")
const Semantics := preload("res://addons/storycreep/runtime/semantics.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const Archives := preload("res://test/support/archives.gd")

const ROOT := "user://storycreep-runtime-flow-test"
const GAME := "user://storycreep-runtime-flow-test/game"
const COPY := "user://storycreep-runtime-flow-test/choices"
const RUNTIME := "res://addons/storycreep/runtime"
const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
const B1 := "bd_000000000000000000000000B1"
const B2 := "bd_000000000000000000000000B2"
const N1 := "nd_000000000000000000000000N1"
const N10 := "nd_00000000000000000000000N10"
const JUMP := "cn_000000000000000000000000K3"
const ELARA := "cmp_000000000000000000000000C1"
const VARIABLES := "project/variables.json"
const GATE := "boards/keepers-gate.json"
# The choices suite's entities.
const START := "nd_000000000000000000000START"
const CHAT := "nd_0000000000000000000000CHAT"
const BYE := "nd_00000000000000000000000BYE"
const ASK := "cn_00000000000000000000000ASK"
const PAY := "cn_00000000000000000000000PAY"
const DEPART := "cn_00000000000000000000DEPART"
const BACK := "cn_0000000000000000000000BACK"
const GOLD := "var_0000000000000000000000CASH"
const MET := "var_00000000000000000000000MET"
const KEEPER := "cmp_00000000000000000000KEEPER"
const TRUST := "atr_0000000000000000000000TRST"
const MOOD := "atr_000000000000000000000000MD"
# The functions suite's entities: the node whose script calls each function,
# and the variables that it sets.
const HAK := "nd_00000000000000000000000HAK"
const FUNCTIONS_GOLD := "var_000000000000000000000000G1"
const STANDING := "var_000000000000000000000000H1"
const WHO := "var_000000000000000000000000W1"
# The variables of one key, trust, that AC5's fixture adds, a global one and
# one of the board B2.
const GLOBAL_TRUST := "var_00000000000000000000000GTR"
const GATE_TRUST := "var_00000000000000000000000BTR"


# TestRuntime is a runtime that reads with the test's reader, and records
# the runtime errors that it would print, which GUT 9.5 and newer would fail
# a test of.
class TestRuntime extends StorycreepRuntime:
	var reader = Reader.new()
	var printed := PackedStringArray()

	func _reader():
		return reader

	func _print(text: String) -> void:
		printed.append(text)


func before_each():
	Disk.remove_tree(ROOT)
	Archives.write_game(GAME, Archives.release(PROJECT, R140))


func after_each():
	Disk.remove_tree(ROOT)


# Verifies: FR-GODOT-06/AC2
func test_every_signal_is_emitted_with_its_payload():
	var r := _runtime(Conformance.snapshot("choices"))
	var log := _log(r)
	r.start()
	assert_eq(_names(log), ["node_entered", "variable_changed", "node_ready", "choices_changed"])
	assert_eq(log[0][1].id, START, "node_entered carries the node entered")
	assert_true(log[0][1] is StorycreepNode)
	assert_eq(log[1].slice(1), [GOLD, "gold", "", 0, 1], "variable_changed carries the ID, key, board, and values")
	assert_eq(log[2][1].id, START, "node_ready carries the node at rest")
	assert_eq(_ids(log[3][1]), [ASK], "choices_changed carries the choices")
	log.clear()
	r.choose(ASK)
	assert_eq(_names(log), ["narrative_signal", "node_exited", "variable_changed", "narrative_signal", "node_entered",
		"attribute_changed", "attribute_changed", "narrative_signal", "node_ready", "choices_changed"])
	assert_eq(log[0].slice(1), ["left_start", 1], "narrative_signal carries the name and the value")
	assert_eq(log[1].slice(1), [START], "node_exited carries the node's ID")
	assert_eq(log[2].slice(1), [MET, "met", "", false, true])
	assert_eq(log[3].slice(1), ["asking", true])
	assert_eq(log[5].slice(1), [KEEPER, TRUST, 1, 2], "attribute_changed carries the component and its definition")
	assert_eq(log[6].slice(1), [KEEPER, MOOD, "wary", "calm"])
	assert_eq(_ids(log[9][1]), [BACK])
	log.clear()
	r.goto("", BYE)
	assert_eq(_names(log), ["node_exited", "node_entered", "node_ready", "narrative_signal", "node_exited",
		"flow_ended", "choices_changed"])
	assert_eq(log[3].slice(1), ["bye_exit", null], "a signal without a value carries null")
	assert_eq(log[5].slice(1), ["ending"], "flow_ended carries the reason")
	assert_eq(log[6][1], [], "the choices of an ended flow are none")
	log.clear()
	r.choose("nowhere")
	assert_eq(_names(log), ["runtime_error"])
	assert_eq([log[0][1], log[0][3]], [r.INVALID_CHOICE, {"choice": "nowhere"}],
		"runtime_error carries the code, a message, and the context")
	assert_typeof(log[0][2], TYPE_STRING)
	log.clear()
	var state := r.save_state()
	r.reset()
	log.clear()
	var result := r.load_state(state)
	assert_eq(_names(log), ["choices_changed", "state_loaded"])
	assert_true(is_same(log[1][1], result), "state_loaded carries what load_state returns")
	assert_true(result.ok)
	assert_eq(r.current_node().id, BYE)


# Verifies: FR-GODOT-06/AC2
func test_an_evaluations_runtime_error_names_its_board_node_entity_field_and_source():
	Conformance.copy_snapshot("choices", COPY, {"boards/main.json": _with_division_by_zero})
	var r := _runtime(COPY)
	var errors := []
	r.runtime_error.connect(func(code, message, context): errors.append([code, message, context]))
	r.start()
	assert_eq(errors.size(), 1)
	assert_eq(errors[0][0], "division_by_zero")
	assert_eq(errors[0][2], {"board": "bd_0000000000000000000000PAGE", "node": START, "at": PAY, "field": "condition",
		"expression": "gold / 0 >= 2"})
	assert_string_contains(errors[0][1], "gold / 0 >= 2")


# Verifies: FR-GODOT-06/AC3
func test_a_choice_whose_condition_is_false_is_hidden_and_debug_says_why():
	Conformance.copy_snapshot("choices", COPY, {"boards/main.json": _with_division_by_zero})
	var r := _runtime(COPY)
	r.start()
	assert_eq(_ids(r.get_choices()), [ASK], "the hidden choices are absent")
	var debug := r.get_choices_debug()
	assert_eq(_ids(debug), [PAY, ASK, DEPART], "every connection, in order")
	assert_eq(debug.map(func(c): return c.available), [false, true, false])
	assert_eq(debug[0].hidden_reason, "condition is false: gold / 0 >= 2 (division_by_zero)")
	assert_eq(debug[1].hidden_reason, "")
	assert_eq(debug[2].hidden_reason, "condition is false: met")
	assert_eq([debug[0].target_node_id, debug[0].order, debug[0].text()], ["nd_00000000000000000000MARKET", 0, "Buy a rope"])
	r.set_variable(MET, true)
	assert_eq(_ids(r.get_choices()), [ASK], "a value set while the flow awaits a choice changes none (§5.8.5)")
	r.goto("", BYE)
	assert_true(r.get_choices_debug().is_empty(), "an ended flow awaits no choice")


func test_a_handler_of_a_conditions_error_reads_no_choices_yet():
	# The choices are set once every condition is evaluated, as Go's are, so
	# that runtime_error's handler of DEPART's condition, which is evaluated
	# after ASK's held, reads none, as the flow awaits none yet: as the flow
	# arrives at START, and as load_state builds its choices again.
	Conformance.copy_snapshot("choices", COPY, {"boards/main.json": _with_division_by_zero.bind(DEPART)})
	var r := _runtime(COPY)
	var read := []
	r.runtime_error.connect(func(_code, _m, _c): read.append(_ids(r.get_choices())))
	r.start()
	assert_eq(_ids(r.get_choices()), [ASK])
	assert_true(r.load_state(r.save_state()).ok)
	assert_eq(read, [[], []])
	assert_eq(_ids(r.get_choices()), [ASK])


func test_an_int_beyond_the_languages_range_is_no_value_of_it():
	# The least int64 among them, whose absi() is itself, below 0: set_variable
	# and set_attribute write it as no int or float, and load_state retypes a
	# value of a state that holds it, as Go's read no such value.
	var r := _runtime(GAME)
	var errors := []
	r.runtime_error.connect(func(code, _m, _c): errors.append(code))
	var least: int = -9223372036854775807 - 1
	var before := r.save_state()
	r.set_variable("coins", least)
	r.set_variable("luck", least)
	r.set_attribute("elara", "trust", least)
	assert_eq(errors, [r.TYPE_MISMATCH, r.TYPE_MISMATCH, r.TYPE_MISMATCH])
	assert_eq(r.save_state(), before, "and writes nothing")
	var state := before.duplicate(true)
	state.variables["var_000000000000000000000000V6"] = least
	var result := r.load_state(state)
	assert_true(result.ok, result.error)
	assert_eq(result.retyped, PackedStringArray(["var_000000000000000000000000V6"]))
	assert_eq(r.save_state(), before, "the variable's value the snapshot's")


# Verifies: FR-GODOT-06/AC4
func test_a_walkthrough_parses_no_expression():
	# The runtime's flow walks the ASTs that the loader kept: no script of it
	# parses an expression's text, or any text but the snapshot's files as
	# the loader reads them; and a walkthrough of a hundred nodes, once their
	# board is read, reads no file and keeps no object that it made.
	for path in Disk.files_under(RUNTIME):
		if path.get_extension() != "gd" or path in ["loader.gd", "json_schema.gd", "schema_versions.gd"]:
			continue
		var code := _code(RUNTIME.path_join(path))
		for name in ["Expression", "JSON.new", "JSON.parse", "parse_string", "str_to_var", "bytes_to_var"]:
			assert_eq(code.find(name), -1, "%s calls %s" % [path, name])
	var r := _runtime(Conformance.snapshot("choices"))
	r.start()
	var opened: int = r.reader.opened.size()
	var objects := Performance.get_monitor(Performance.OBJECT_COUNT)
	var entered := [0]
	r.node_entered.connect(func(_n): entered[0] += 1)
	while entered[0] < 100:
		r.choose(ASK)
		r.advance()
	assert_eq(r.reader.opened.size(), opened, "no file is read")
	assert_eq(Performance.get_monitor(Performance.OBJECT_COUNT), objects, "no object is kept")
	assert_eq(r.visits(START), 51)


# Verifies: FR-GODOT-06/AC5
func test_variables_are_addressed_by_scope_and_by_id_across_a_rename():
	_add_trust("trust")
	var r := _runtime(GAME)
	var changed := []
	var errors := []
	r.variable_changed.connect(func(id, key, board, old, new): changed.append([id, key, board, old, new]))
	r.runtime_error.connect(func(code, _m, _c): errors.append(code))
	assert_eq(r.get_variable("trust"), 1, "a key alone is the global's")
	assert_eq(r.get_variable("trust", "keepers-gate"), 5, "a key and a board's slug, the board's")
	assert_eq(r.get_variable("trust", B2), 5, "or its ID")
	assert_eq(r.get_variable(GATE_TRUST), 5, "an ID, its own")
	r.set_variable("trust", 7)
	r.set_variable("trust", 9, "keepers-gate")
	assert_eq(changed, [[GLOBAL_TRUST, "trust", "", 1, 7], [GATE_TRUST, "trust", B2, 5, 9]])
	assert_eq(r._project.variable_id("trust"), GLOBAL_TRUST)
	assert_eq(errors, [])
	# The global renamed in a new snapshot: its ID still reaches it, and its
	# old key reaches no variable, loudly, and never the board's.
	Disk.remove_tree(GAME)
	Archives.write_game(GAME, Archives.release(PROJECT, R140))
	_add_trust("faith")
	r = _runtime(GAME)
	r.runtime_error.connect(func(code, _m, context): errors.append([code, context]))
	assert_eq(r.get_variable(GLOBAL_TRUST), 1, "the ID survives the rename")
	assert_null(r.get_variable("trust"))
	assert_eq(errors, [[r.UNKNOWN_VARIABLE, {"variable": "trust", "board": ""}]])
	assert_null(r.get_variable(GLOBAL_TRUST, "keepers-gate"), "an ID with a board matches nothing")
	r.set_variable("trust", 3)
	assert_eq(r.get_variable(GATE_TRUST), 5, "nor does a write fall back to the board's")


func test_a_lookup_or_a_value_that_does_not_fit_reports_and_strict_mode_halts():
	var r := _runtime(GAME)
	r.strict_mode = true
	var errors := []
	r.runtime_error.connect(func(code, _m, _c): errors.append(code))
	r.start()
	assert_null(r.get_attribute("elara", "nowhere"))
	assert_true(r.is_halted(), "a lookup that matches nothing halts the flow in strict mode")
	r.choose(JUMP)
	assert_eq(r.current_node().id, N1, "which moves no more")
	r.set_variable("coins", "four")
	r.set_attribute("elara", "bio", "x")
	r.set_attribute("elara", "mood", "angry")
	assert_eq(errors, [r.UNKNOWN_ATTRIBUTE, r.FLOW_HALTED, r.TYPE_MISMATCH, r.ATTRIBUTE_NOT_RUNTIME, r.TYPE_MISMATCH])
	assert_eq([r.get_variable("coins"), r.get_attribute("elara", "mood")], [4, "tense"], "and writes nothing")
	r.set_variable("coins", 2.0)
	r.set_variable("luck", 1)
	assert_eq([typeof(r.get_variable("coins")), typeof(r.get_variable("luck"))], [TYPE_INT, TYPE_FLOAT],
		"a value typed by its declaration")
	assert_eq(r.get_attribute(ELARA, "atr_000000000000000000000000A3"), "Keeper of\nthe light",
		"a static attribute's value is the snapshot's")
	r.start()
	assert_false(r.is_halted(), "start() clears the halt")


func test_a_node_and_a_choice_show_their_text_speaker_and_tags():
	_replace("storycreep.json", "\"files\": {", "\"files\": {\n    \"assets/00000000000000000000000AS1.webp\": \"sha256:00\",")
	var r := _runtime(GAME)
	r.start()
	var n := r.current_node()
	assert_eq([n.id, n.board_id, n.title, n.kind, n.is_ending, n.tags], [N1, B1, "Arrival", "dialogue", false,
		PackedStringArray(["zeta", "Alpha"])])
	assert_eq(n.speaker, {"id": ELARA, "key": "elara", "name": "Elara <the Keeper>",
		"image_path": GAME.path_join("assets/00000000000000000000000AS1.webp")})
	assert_eq(n.text(), "Hello Elara <the Keeper>, trust 2\nluck 0.10\nSecond\n• one\n• two")
	assert_eq(n.bbcode(), "[b][url=https://example.com/a?b=1&c=<2>]Hello[/url][/b] Elara <the Keeper>, trust 2\n"
		+ "luck 0.10\nSecond\n• one\n• two")
	assert_eq(n.segments().size(), 14)
	r.set_variable("luck", 0.125)
	assert_string_contains(n.text(), "luck 0.13", "a value is shown as it is when the text is read")
	assert_eq(r.get_choices().map(func(c): return c.text()), ["Leave", "Jump", "Go on"])
	assert_eq(r.visits(N1), 1)
	var bbcode := StorycreepRuntime.Text.bbcode([{"kind": "text", "marks": ["code"], "value": "a[b]"}, {"kind": "text",
		"marks": ["italic", "link", "strike"], "href": "https://example.com/[x]", "value": "c"}], Callable())
	assert_eq(bbcode, "[code]a[lb]b][/code][i][s]c[/s][/i]", "a [ is escaped, and a link that holds one is not a tag")
	# A node and a choice of a runtime that is freed show nothing.
	var freed := TestRuntime.new()
	freed.reader.quiet = true
	assert_eq(freed.load_project(GAME), OK)
	freed.start()
	var kept := [freed.current_node(), freed.get_choices()[0]]
	freed.free()
	assert_eq(kept.map(func(o): return [o.text(), o.bbcode()]), [["", ""], ["", ""]])


func test_a_board_whose_file_does_not_load_is_reported_as_the_flow_needs_it():
	# As at a jumper without a target: the connection to it is not taken, and
	# the flow ends at the node that it leaves, a dead end; a start of it
	# moves the flow nowhere.
	_replace(GATE, "\"type\": \"jumper\"", "\"type\": \"wormhole\"")
	var r := _runtime(GAME)
	var events := Conformance.Recorder.new(r)
	var errors := []
	r.runtime_error.connect(func(code, _m, context): errors.append([code, context.get("board"), context.get("at")]))
	r.start()
	events.take()
	r.choose(JUMP)
	assert_eq(errors, [["unknown_construct", B2, "nd_000000000000000000000000N4"]], "the board's error, at the jumper")
	var taken: Array = events.take()
	assert_eq(taken.slice(-3), [{"event": "signal", "name": "bell", "value": 6.0}, {"event": "exit", "node": N1},
		{"event": "end", "reason": "dead_end"}])
	r.start("keepers-gate")
	assert_eq(errors.size(), 2, "the board's error again, each time that the flow needs the board")
	assert_eq(r.current_node().id, N1, "and the flow does not move")


func test_a_node_named_without_its_board_is_found_reading_the_boards_in_their_order():
	var r := _runtime(GAME)
	r.start("", N10)
	assert_eq(r.current_node().id, N10)
	var boards := Array(r.reader.opened).filter(func(p): return p.contains("/boards/"))
	assert_eq(boards, [GAME.path_join("boards/harbour-intro.json"), GAME.path_join(GATE)], "and no board after it")
	r = _runtime(GAME)
	r.start("keepers-gate", N10)
	boards = Array(r.reader.opened).filter(func(p): return p.contains("/boards/"))
	assert_eq(boards, [GAME.path_join(GATE)], "a board named reads its file alone")


func test_a_state_round_trips_through_json_and_one_of_another_project_is_refused():
	var r := _runtime(GAME)
	r.start()
	r.choose(JUMP)
	var saved := r.save_state()
	var read: Dictionary = JSON.parse_string(JSON.stringify(saved))
	var again := _runtime(GAME)
	var result := again.load_state(read)
	assert_true(result.ok, result.error)
	assert_eq(again.save_state(), saved, "save, JSON, load, and save keep the state, each number of its type")
	assert_eq(again.current_node().id, N10)
	var other := read.duplicate(true)
	other.projectId = "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWQ"
	var before := again.save_state()
	result = again.load_state(other)
	assert_false(result.ok)
	assert_string_contains(result.error, "another project")
	assert_eq(again.save_state(), before, "a refused state changes nothing")
	var errors := []
	again.runtime_error.connect(func(code, _m, _c): errors.append(code))
	other = read.duplicate(true)
	other.stateVersion = 2
	assert_false(again.load_state(other).ok)
	assert_eq(errors, [again.STATE_VERSION_UNSUPPORTED])
	# A field of another type is no state, or of no snapshot of the release,
	# without a script error, which Godot's != of a String and a number would
	# be.
	other = read.duplicate(true)
	other.projectId = 123
	assert_false(again.load_state(other).ok)
	for key in ["snapshotId", "snapshotVersion"]:
		other = read.duplicate(true)
		other[key] = 123
		result = again.load_state(other)
		assert_true(result.ok, key)
		assert_eq(again.save_state(), before, "%s, of another snapshot, loads by its rules" % key)
	# var_to_bytes keeps a float that Godot's JSON would not.
	again.set_variable("luck", 0.1 + 0.2)
	saved = again.save_state()
	assert_true(again.load_state(bytes_to_var(var_to_bytes(saved))).ok)
	assert_eq(Semantics.bits_of(again.get_variable("luck")), Semantics.bits_of(0.1 + 0.2))


# Verifies: FR-GODOT-06/AC2
func test_a_call_that_a_handler_makes_runs_once_the_call_has_ended():
	# As if the game made it next, so that no call runs within another: the
	# flow ends at BYE, and then the start() of node_ready's handler there
	# runs, rather than within the goto, whose ending would then end it at
	# START, running START's on-exit.
	var r := _runtime(Conformance.snapshot("choices"))
	r.start()
	var log := _log(r)
	var once := [true]
	r.node_ready.connect(func(n):
		if n.id == BYE and once[0]:
			once[0] = false
			r.start())
	r.goto("", BYE)
	assert_eq(_names(log), ["narrative_signal", "node_exited", "node_entered", "node_ready", "narrative_signal",
		"node_exited", "flow_ended", "choices_changed", "node_entered", "variable_changed", "node_ready",
		"choices_changed"])
	assert_eq(_ids(log[-1][1]), [PAY, ASK], "each call emits its own choices")
	assert_eq([r.current_node().id, r.is_finished(), r.visits(START)], [START, false, 2])
	# A load too: load_project returns ERR_BUSY and loads once the call has
	# ended, and the start() after it starts the project that it loaded.
	var codes := []
	r.flow_ended.connect(func(_reason):
		codes.append(r.load_project(GAME))
		r.start())
	r.goto("", BYE)
	assert_eq(codes, [ERR_BUSY])
	assert_eq([r.snapshot_info().id, r.current_node().id], [R140, N1])
	# load_state's result is filled in as it runs, which state_loaded carries.
	r = _runtime(Conformance.snapshot("choices"))
	r.start()
	var saved := r.save_state()
	r.choose(ASK)
	var results := []
	r.node_entered.connect(func(_n):
		if results.is_empty():
			results.append(r.load_state(saved))
			results.append(results[0].ok))
	log = _log(r)
	r.choose(BACK)
	assert_eq(results[1], false, "not loaded while the call ran")
	assert_true(results[0].ok, results[0].error)
	assert_eq(_names(log).slice(-2), ["choices_changed", "state_loaded"])
	assert_true(is_same(log[-1][1], results[0]))
	assert_eq(r.save_state(), saved)


# Verifies: FR-EXPR-05/AC1
func test_a_call_of_a_host_function_that_is_not_registered_gives_the_zero_value():
	var r := _runtime(Conformance.snapshot("functions"))
	r.strict_mode = false
	var errors := []
	r.runtime_error.connect(func(code, message, context): errors.append([code, message, context]))
	r.start("", HAK)
	assert_true(r.is_finished(), "the flow goes on to its end")
	assert_eq(errors.map(func(e): return [e[0], e[2].function]), [[r.FUNCTION_UNREGISTERED, "open_chest"],
		[r.FUNCTION_UNREGISTERED, "play_sound"], [r.FUNCTION_UNREGISTERED, "player_name"],
		[r.FUNCTION_UNREGISTERED, "faction_standing"]])
	assert_eq([r.get_variable("gold"), r.get_variable("who"), r.get_variable("standing")], [2, "", 1.0],
		"each call gives 0, \"\", or 0.0, of its function's type")
	assert_string_starts_with(errors[0][1], "a call of a host function that the game registered nothing for, open_chest "
		+ "in the on-enter script of %s" % HAK)
	assert_eq(r.printed.size(), 4, "and each function's error is printed once")
	r.start("", HAK)
	assert_eq([errors.size(), r.printed.size()], [8, 4])


# Verifies: FR-EXPR-05/AC1
func test_a_host_function_that_fails_never_aborts_the_flow():
	# A method of an object that was freed, one of another number of
	# parameters or of another type, one that returns nothing, one that awaits,
	# and an empty Callable, which registers nothing.
	var freed := Node.new()
	var of_freed := freed.get_name
	var awaiting := func(_chest):
		await get_tree().process_frame
		return 3
	var r := _runtime(Conformance.snapshot("functions"))
	r.strict_mode = false
	var errors := []
	r.runtime_error.connect(func(code, _m, _c): errors.append(code))
	r.register_function("play_sound", func(_sound, _loud): pass)
	r.register_function("player_name", func(): return "Ann")
	r.register_function("faction_standing", func(_faction, factor): return factor)
	r.register_function("open_chest", of_freed)
	freed.free()
	for c in [[of_freed, r.FUNCTION_UNREGISTERED], [func(): return 3, r.FUNCTION_RESULT_INVALID],
			[func(_chest: Vector2): return 3, r.FUNCTION_RESULT_INVALID], [func(_chest): pass, r.FUNCTION_RESULT_INVALID],
			[awaiting, r.FUNCTION_RESULT_INVALID], [Callable(), r.FUNCTION_UNREGISTERED]]:
		errors.clear()
		r.register_function("open_chest", c[0])
		r.reset()
		r.goto("", HAK)
		assert_eq(errors.filter(func(code): return code == c[1]).size() > 0, true, "%s reports %s" % [c[0], c[1]])
		assert_eq([r.is_finished(), r.get_variable("gold"), r.get_variable("who")], [true, 2, "Ann"])
	r.register_function("open_chest", func(_chest): return 3)
	errors.clear()
	r.goto("", HAK)
	assert_eq([errors, r.get_variable("gold")], [[], 5])
	await get_tree().process_frame


# Verifies: FR-EXPR-05/AC1
func test_a_statements_call_reports_a_function_that_does_not_take_its_arguments():
	# A statement drops what its call gives, so that nothing but the error says
	# that a callable of other parameters was never called.
	var r := _runtime(Conformance.snapshot("functions"))
	r.strict_mode = false
	r.register_function("open_chest", func(_chest): return 1)
	r.register_function("player_name", func(): return "Ann")
	r.register_function("faction_standing", func(_faction, factor): return factor)
	var errors := []
	r.runtime_error.connect(func(code, message, context): errors.append([code, message, context]))
	var ran := [0]
	for c in [
		["no parameters", func(): ran[0] += 1],
		["one parameter too few", func(_sound): ran[0] += 1],
		["one too many", func(_sound, _loud, _more): ran[0] += 1],
		["a parameter of another type", func(_sound, _loud: Vector2): ran[0] += 1],
		["a method of too many", self._sound_of.bind(ran, 1, 2)],
	]:
		errors.clear()
		r.register_function("play_sound", c[1])
		r.start("", HAK)
		assert_eq(errors.map(func(e): return [e[0], e[2].get("function"), e[2].has("value")]),
			[[r.FUNCTION_RESULT_INVALID, "play_sound", false]], c[0])
		assert_eq([ran[0], r.is_finished(), r.get_variable("who")], [0, true, "Ann"], c[0])
		if not errors.is_empty():
			assert_string_starts_with(errors[0][1], "a call of a host function whose callable does not take the call's "
				+ "arguments, play_sound in the on-enter script of %s" % HAK)
			assert_string_ends_with(errors[0][1], "; it called nothing, and the evaluation went on")
	# Godot prints which arguments the callable takes, once for each, which
	# GUT 9.5 and newer sees, and fails the test unless each is marked as
	# expected; GUT 9.4 sees none.
	if has_method("get_errors"):
		var printed := 0
		for e in call("get_errors"):
			if e.contains_text("Error calling from signal 'called' to callable"):
				e.handled = true
				printed += 1
		assert_eq(printed, 5)
	errors.clear()
	for c in [
		["both parameters", func(_sound, _loud): ran[0] += 1],
		["their types", func(_sound: String, _loud: bool) -> void: ran[0] += 1],
		["a parameter that has a default", func(_sound, _loud, _more = 1): ran[0] += 1],
		["another type's value", func(_sound, _loud):
			ran[0] += 1
			return Vector2.ZERO],
		["one that awaits", func(_sound, _loud):
			ran[0] += 1
			await get_tree().process_frame],
		["a method with more bound", self._sound_of.bind(ran)],
		["one with the arguments unbound", (func(): ran[0] += 1).unbind(2)],
	]:
		ran[0] = 0
		r.register_function("play_sound", c[1])
		r.start("", HAK)
		assert_eq([ran[0], errors], [1, []], c[0])
	await get_tree().process_frame


func _sound_of(_sound: String, _loud: bool, ran: Array) -> void:
	ran[0] += 1


func test_what_a_host_function_does_to_the_runtime_runs_as_a_handlers_does():
	var r := _runtime(Conformance.snapshot("functions"))
	var given := []
	r.register_function("play_sound", func(sound, loud): given.append([sound, loud]))
	r.register_function("player_name", func(): return "Ann")
	r.register_function("faction_standing", func(faction, factor):
		given.append([faction, factor])
		return 1)
	r.register_function("open_chest", func(chest):
		given.append([chest])
		r.set_variable("who", "nobody")
		r.start()
		given.append(r.save_state().visits)
		return 5)
	r.register_function("has_item", func(_item): return true)
	r.start("", HAK)
	assert_eq(given, [["cellar"], {}, ["chest", true], ["guild", 7.0]],
		"an int is passed as a float to a float parameter, and save_state() returns the state before the call")
	assert_typeof(given[3][1], TYPE_FLOAT)
	assert_eq(r.current_node().id, "nd_00000000000000000000000QAY", "the start() runs once the call has ended")
	assert_eq([r.get_variable("who"), r.get_variable("standing"), r.get_variable("gold")], ["Ann", 2.0, 7])
	# A load of the project keeps what is registered.
	assert_eq(r.load_project(Conformance.snapshot("functions")), OK)
	given.clear()
	r.start("", HAK)
	assert_eq(given.size(), 4)


func test_the_calls_that_handlers_make_run_one_after_another_however_many():
	# A game that advances in node_ready's handler wherever it can: each
	# advance runs once the one before has ended, rather than within it, so
	# that a chain of them, of START and CHAT in turn, runs to its end.
	Conformance.copy_snapshot("choices", COPY, {"boards/main.json": _advanceable})
	var r := _runtime(COPY)
	var errors := []
	r.runtime_error.connect(func(code, _m, _c): errors.append(code))
	var left := [1500]
	r.node_ready.connect(func(_n):
		if left[0] > 0 and r.can_advance():
			left[0] -= 1
			r.advance())
	r.start()
	assert_eq([left[0], r.visits(START) + r.visits(CHAT), errors], [0, 1501, []])
	assert_eq(r.current_node().id, START)


func test_a_call_that_a_handler_makes_while_a_load_or_a_lookup_fails_runs_after_it():
	# The reset() that runtime_error's handler makes runs once the load_state
	# that the error is of has ended, after its state_loaded, and clears the
	# halt that the error set in strict mode, as the game's next call would;
	# and so does one made of a lookup's error.
	var r := _runtime(Conformance.snapshot("choices"))
	r.strict_mode = true
	r.start()
	var state := r.save_state()
	state.stateVersion = 2
	var log := _log(r)
	r.runtime_error.connect(func(code, _m, _c):
		if code in [r.STATE_VERSION_UNSUPPORTED, r.UNKNOWN_VARIABLE]:
			r.reset())
	assert_false(r.load_state(state).ok)
	assert_eq(_names(log).slice(0, 2), ["runtime_error", "state_loaded"])
	assert_eq(r.visits(START), 1, "and then the reset()")
	assert_false(r.is_halted(), "the reset() after the refused state clears its halt")
	r.set_variable("nowhere", 1)
	assert_false(r.is_halted(), "and the reset() after the lookup clears its halt")
	# A call that a handler makes while a queued call runs, as the goto() of
	# state_loaded's handler of a refused state, runs after those queued before
	# it, as the start() that flow_ended's handler made after the load_state.
	var other := r.save_state()
	other.projectId = "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWQ"
	var once := [true, true]
	r.flow_ended.connect(func(_reason):
		if once[0]:
			once[0] = false
			r.load_state(other)
			r.start())
	r.state_loaded.connect(func(result):
		if not result.ok and once[1]:
			once[1] = false
			r.goto("", CHAT))
	r.goto("", BYE)
	assert_eq([r.current_node().id, r.is_finished()], [CHAT, false], "load_state, start(), then goto(), as made")


func test_a_load_of_a_project_emits_the_choices_that_it_drops():
	var r := _runtime(Conformance.snapshot("choices"))
	r.start()
	var log := _log(r)
	assert_eq(r.load_project(GAME), OK)
	assert_eq(_names(log), ["choices_changed"])
	assert_eq(log.map(func(e): return e[1]), [[]], "the choices of the project loaded before are gone")
	log.clear()
	assert_eq(r.load_project(GAME), OK)
	assert_eq(_names(log), [], "and none were left to change")


func test_a_state_saved_by_a_handler_is_of_the_flow_at_rest():
	# Before the flow has come to rest in a call, the state before the call,
	# which load_state loads; once it is at rest, the state that the call
	# leaves.
	var r := _runtime(Conformance.snapshot("choices"))
	r.start()
	var saves := {}
	r.node_entered.connect(func(n): saves["entered " + n.id] = r.save_state())
	r.node_ready.connect(func(n): saves["ready " + n.id] = r.save_state())
	r.narrative_signal.connect(func(name, _v): saves[name] = r.save_state())
	r.flow_ended.connect(func(_reason): saves["ended"] = r.save_state())
	var before := r.save_state()
	r.choose(ASK)
	assert_eq([saves["left_start"], saves["entered " + CHAT], saves["chat_enter"]], [before, before, before],
		"the values that the call's scripts set, and the visit counts, as they were")
	assert_eq(saves["ready " + CHAT], r.save_state(), "at a node that awaits a choice, the state that it leaves")
	before = r.save_state()
	r.goto("", BYE)
	assert_eq([saves["entered " + BYE], saves["ready " + BYE], saves["bye_exit"]], [before, before, before],
		"at a node that the flow ends at too")
	assert_eq(saves["ended"], r.save_state(), "and once it ended, the state that it leaves")
	assert_eq(saves["ended"].cursor.phase, r.ENDED)
	before = r.save_state()
	r.reset()
	assert_eq(saves["entered " + START], before, "which reset() replaces rather than changes")
	for key in saves:
		var again := _runtime(Conformance.snapshot("choices"))
		assert_true(again.load_state(saves[key]).ok, key)


# _runtime returns a new runtime, in non-strict mode, of the snapshot in
# path, with a reader that prints no warning of draft data.
func _runtime(path: String) -> TestRuntime:
	var r: TestRuntime = autofree(TestRuntime.new())
	r.reader.quiet = true
	r.strict_mode = false
	assert_eq(r.load_project(path), OK, path)
	return r


# _log returns the list that every signal of r is recorded to, as [its name,
# its arguments].
func _log(r: StorycreepRuntime) -> Array:
	var log := []
	for s in r.get_signal_list():
		var name: String = s.name
		var n: int = s.args.size()
		if n == 1:
			r.connect(name, func(a): log.append([name, a]))
		elif n == 3:
			r.connect(name, func(a, b, c): log.append([name, a, b, c]))
		elif n == 4:
			r.connect(name, func(a, b, c, d): log.append([name, a, b, c, d]))
		elif n == 5:
			r.connect(name, func(a, b, c, d, e): log.append([name, a, b, c, d, e]))
		elif n == 2:
			r.connect(name, func(a, b): log.append([name, a, b]))
	return log


func _names(log: Array) -> Array:
	return log.filter(func(e): return e[0] in ["node_entered", "node_ready", "node_exited", "choices_changed",
		"variable_changed", "attribute_changed", "narrative_signal", "flow_ended", "runtime_error",
		"state_loaded"]).map(func(e): return e[0])


func _ids(choices: Array) -> Array:
	return choices.map(func(c): return c.id)


# _with_division_by_zero gives the connection id, PAY unless another, of
# board, the choices suite's, the condition gold / 0 >= 2.
func _with_division_by_zero(board: Dictionary, id: String = PAY) -> void:
	for c in board.connections:
		if c.id == id:
			c.condition = {"source": "gold / 0 >= 2", "ast": {"kind": "binary", "op": "gte",
				"left": {"kind": "binary", "op": "div", "left": {"kind": "var", "ref": GOLD, "name": "gold"},
					"right": {"kind": "lit", "type": "int", "value": 0}},
				"right": {"kind": "lit", "type": "int", "value": 2}}}


# _advanceable drops the connections PAY and DEPART of board, the choices
# suite's, so that START and CHAT each leave by one connection without a
# condition, to the other.
func _advanceable(board: Dictionary) -> void:
	board.connections = board.connections.filter(func(c): return c.id != PAY and c.id != DEPART)
	for c in board.connections:
		c.order = 0


# _add_trust adds to the game's variables a global variable of the key
# global_key, of the default 1, and one of the board B2 of the key trust, of
# the default 5.
func _add_trust(global_key: String) -> void:
	_replace(VARIABLES, "\"variables\": [", ("\"variables\": [{\"default\": 1, \"id\": \"%s\", \"key\": \"%s\", "
		+ "\"scope\": \"global\", \"type\": \"int\"}, {\"boardId\": \"%s\", \"default\": 5, \"id\": \"%s\", "
		+ "\"key\": \"trust\", \"scope\": \"board\", \"type\": \"int\"},") % [GLOBAL_TRUST, global_key, B2, GATE_TRUST])


func _replace(path: String, from: String, to: String) -> void:
	var text := FileAccess.get_file_as_string(GAME.path_join(path))
	assert_eq(text.count(from), 1, "%s holds %s once" % [path, from])
	Disk.write_file(GAME.path_join(path), text.replace(from, to).to_utf8_buffer())


# _code returns a GDScript file's text without its comments, as far as a line
# comment that no string before it on its line holds a "#" of.
func _code(path: String) -> String:
	var lines := []
	for line in FileAccess.get_file_as_string(path).split("\n"):
		var hash := line.find("#")
		lines.append(line if hash < 0 else line.substr(0, hash))
	return "\n".join(PackedStringArray(lines))
