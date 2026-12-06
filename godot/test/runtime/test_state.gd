extends GutTest

# Narrative save and load (PRD §8.5, FR-GODOT-07, FR-COMP-03 AC3, plan note
# N112; runtime/storycreep_runtime.gd's save_state and load_state): a state
# saved against one snapshot and loaded against another, with what it could
# not keep, the state's own version, a round trip through Godot's JSON, no
# file of the runtime's own, a save that outlives renamed keys, and the
# boards that a load reads to find the nodes of its visit counts. The
# scenarios of §8.5's rules, which every runtime runs, are the conformance
# suite's saves suite (test_conformance.gd).

const Conformance := preload("res://test/support/conformance.gd")
const Reader := preload("res://addons/storycreep/runtime/reader.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")

const ROOT := "user://storycreep-runtime-state-test"
const EARLIER := "user://storycreep-runtime-state-test/earlier"
const RENAMED := "user://storycreep-runtime-state-test/renamed"
const BROKEN := "user://storycreep-runtime-state-test/broken"
const SCHEMA := "../schema/save-state/v1/save-state.schema.json"
# The saves suite's entities, and those that its earlier release had.
const PROJECT := "prj_000000000000000000000000C6"
const HAVEN := "bd_000000000000000000000HAVEN"
const CRYPT := "bd_000000000000000000000CRYPT"
const ATTIC := "bd_0000000000000000000000ATTC"
const HSTART := "nd_00000000000000000000HSTART"
const CENTRY := "nd_00000000000000000000CENTRY"
const GONE := "nd_0000000000000000000000GONE"
const NADA := "nd_0000000000000000000000NADA"
const CGATE := "cn_000000000000000000000CGATE"
const CASH := "var_0000000000000000000000CASH"
const RATE := "var_0000000000000000000000RATE"
const NAME := "var_0000000000000000000000NAME"
const DEAD := "var_0000000000000000000000DEAD"
const CTMP := "var_0000000000000000000000CTMP"
const KEEPER := "cmp_00000000000000000000KEEPER"
const TRST := "atr_0000000000000000000000TRST"
const MD := "atr_000000000000000000000000MD"
const BND := "atr_00000000000000000000000BND"
const ATRX := "atr_0000000000000000000000ATRX"
const R09 := "snp_000000000000000000000C6V09"


# TestRuntime is a runtime that reads with the test's reader, which records
# the files that it opens, and records the runtime errors that it would
# print, which GUT 9.5 and newer would fail a test of.
class TestRuntime extends StorycreepRuntime:
	var reader = Reader.new()
	var printed := PackedStringArray()

	func _reader():
		return reader

	func _print(text: String) -> void:
		printed.append(text)


func before_each():
	Disk.remove_tree(ROOT)


func after_each():
	Disk.remove_tree(ROOT)


# Verifies: FR-GODOT-07/AC1
func test_a_state_saved_against_one_snapshot_loads_against_another_with_a_report():
	# The earlier release had the variable DEAD, NAME an int, the attribute
	# ATRX, the mood's option furious, the node GONE, and no attribute BND;
	# the flow ended at GONE, a dead end.
	_write_earlier()
	var a := _runtime(EARLIER)
	a.start()
	a.set_attribute("keeper", "mood", "furious")
	a.goto("haven", GONE)
	var saved := a.save_state()
	assert_eq([saved.snapshotId, saved.cursor.nodeId, saved.cursor.phase], [R09, GONE, a.ENDED])
	var b := _runtime(Conformance.snapshot("saves"))
	var log := []
	b.state_loaded.connect(func(result): log.append(["state_loaded", result]))
	b.node_entered.connect(func(n): log.append(["node_entered", n.id]))
	b.runtime_error.connect(func(code, _m, _c): log.append(["runtime_error", code]))
	var result := b.load_state(saved)
	assert_true(result.ok, result.error)
	assert_eq(result.error, "")
	assert_eq(result.dropped, PackedStringArray([KEEPER + "/" + ATRX, GONE, DEAD]),
		"the values of what the snapshot no longer has, and the visit count of a node deleted since")
	assert_eq(result.defaulted, PackedStringArray([KEEPER + "/" + BND]), "what the state lacks")
	assert_eq(result.retyped, PackedStringArray([KEEPER + "/" + MD, NAME]),
		"what its declaration no longer reads")
	assert_eq(result.cursor_fallback, StorycreepStateResult.FALLBACK_BOARD)
	assert_eq(log, [["node_entered", HSTART], ["state_loaded", result]],
		"the flow starts at the board's entry, and state_loaded comes last, once")
	# No silent change: what the report does not list is the state's.
	assert_eq(b.get_variable("name"), "Ann")
	assert_eq(b.get_attribute("keeper", "mood"), "wary", "Keeper's mood in the snapshot")
	assert_eq(b.get_attribute("keeper", "bond"), 2)
	assert_eq(b.get_variable("gold"), 0)
	assert_eq(b.get_attribute("keeper", "trust"), 1)
	assert_eq(b.visits(HSTART), 2, "the entry entered once more")
	assert_eq(b.visits(GONE), 0)
	assert_eq(b.current_node().id, HSTART)
	var again := b.save_state()
	assert_eq([again.snapshotId, again.snapshotVersion], ["snp_000000000000000000000000C6", "1.0.0"],
		"a state saved once it loaded is of the snapshot")
	assert_false(again.variables.has(DEAD))
	assert_eq(b.printed, PackedStringArray())


func test_a_state_of_another_snapshot_reads_the_other_boards_without_keeping_them():
	# The nodes of its visit counts are looked for on the boards that the
	# flow has read, and then on the others, in the index's order, each read
	# and not kept, until all are found.
	_write_earlier()
	var a := _runtime(EARLIER)
	a.start("crypt")
	a.goto("haven", GONE)
	var saved := a.save_state()
	assert_eq(saved.visits.keys(), [CENTRY, GONE])
	var b := _runtime(Conformance.snapshot("saves"))
	b.reader.opened.clear()
	var result := b.load_state(saved)
	assert_true(result.ok, result.error)
	assert_eq(result.dropped, PackedStringArray([KEEPER + "/" + ATRX, GONE, DEAD]))
	assert_eq(b.visits(CENTRY), 1, "found on a board that the flow had not read")
	var boards := Array(b.reader.opened).map(func(p): return p.get_file())
	assert_eq(boards, ["haven.json", "attic.json", "crypt.json"],
		"the cursor's board, and then the others in the index's order, to look for GONE")
	assert_eq([b._project._kept[ATTIC], b._project._kept[CRYPT]], [{}, {}], "and neither kept")
	assert_true(b._project._kept[HAVEN].has("board"), "but the board that the flow is on")
	# A state of the loaded release has its nodes, which a load does not look
	# for: it reads the cursor's board alone, which the flow needs.
	var own := b.save_state()
	own.visits[CENTRY] = 3
	var c := _runtime(Conformance.snapshot("saves"))
	c.reader.opened.clear()
	result = c.load_state(own)
	assert_true(result.ok, result.error)
	assert_eq(Array(c.reader.opened).map(func(p): return p.get_file()), ["haven.json"])
	assert_eq(c.visits(CENTRY), 3)


func test_a_visit_count_that_a_board_which_does_not_load_may_hold_is_kept():
	# A board whose file does not load may hold the node of a visit count that
	# no other board holds, which the count is then kept of.
	Conformance.copy_snapshot("saves", BROKEN)
	Disk.write_file(BROKEN.path_join("boards/attic.json"), "{".to_utf8_buffer())
	var b := _runtime(BROKEN)
	var state := b.save_state()
	state.snapshotId = R09
	state.visits = {CENTRY: 2, NADA: 1}
	var result := b.load_state(state)
	assert_true(result.ok, result.error)
	assert_eq(result.dropped, PackedStringArray(), "neither dropped, since the attic may hold NADA")
	assert_eq([b.visits(CENTRY), b.visits(NADA)], [2, 1])
	# A cursor on such a board is refused, since the flow could not be there.
	state.cursor = {"boardId": ATTIC, "nodeId": NADA, "phase": b.ENDED}
	var before := b.save_state()
	result = b.load_state(state)
	assert_false(result.ok)
	assert_string_contains(result.error, "does not load")
	assert_eq(b.save_state(), before, "a refused state changes nothing")


# Verifies: FR-GODOT-07/AC2
func test_the_state_is_versioned_apart_from_the_projects_schema():
	# Its stateVersion is the save-state format's, of its own JSON Schema,
	# schema/save-state/v1, apart from the published format's schemaVersion:
	# a state of another schemaVersion loads, and one of a newer
	# stateVersion is refused with state_version_unsupported, changing
	# nothing.
	var schema = Conformance.read_json(SCHEMA)
	assert_eq(int(schema["$defs"].SaveState.properties.stateVersion["const"]), StorycreepRuntime.STATE_VERSION)
	assert_true(String(schema["$id"]).ends_with("/save-state/v1/save-state.schema.json"))
	var r := _runtime(Conformance.snapshot("saves"))
	r.start()
	var state := r.save_state()
	assert_eq([state.stateVersion, state.schemaVersion], [1, 1])
	r.choose(CGATE)
	state.schemaVersion = 2
	assert_true(r.load_state(state).ok, "a state of another schemaVersion")
	assert_eq(r.current_node().id, HSTART)
	var errors := []
	r.runtime_error.connect(func(code, _m, context): errors.append([code, context]))
	var before := r.save_state()
	state.stateVersion = 2
	var result := r.load_state(state)
	assert_false(result.ok)
	assert_string_contains(result.error, "newer than this runtime's")
	assert_eq(errors, [[r.STATE_VERSION_UNSUPPORTED, {"stateVersion": 2}]])
	assert_eq(r.save_state(), before, "a refused state changes nothing")
	for bad in [0, 1.5, "1", null]:
		state.stateVersion = bad
		assert_false(r.load_state(state).ok, str(bad))
	assert_eq(errors.size(), 1, "an older or no stateVersion is no state, which reports no runtime error")


# Verifies: FR-GODOT-07/AC3
func test_a_state_round_trips_through_godots_json_with_its_ints():
	# save, load, and save give the same Dictionary, of the same types, also
	# through JSON.stringify and JSON.parse_string, which read every number
	# back as a float: an int is an int again by its declaration (§5.8.9).
	var r := _runtime(Conformance.snapshot("saves"))
	r.start()
	r.set_variable("gold", 5)
	r.set_variable("rate", 0.25)
	r.set_variable("level", 9007199254740991)
	r.set_attribute("keeper", "mood", "calm")
	r.choose(CGATE)
	var saved := r.save_state()
	for read in [saved.duplicate(true), JSON.parse_string(JSON.stringify(saved))]:
		var again := _runtime(Conformance.snapshot("saves"))
		var result := again.load_state(read)
		assert_true(result.ok, result.error)
		assert_eq([result.dropped, result.defaulted, result.retyped, result.cursor_fallback],
			[PackedStringArray(), PackedStringArray(), PackedStringArray(), ""], "a state of the snapshot loses nothing")
		assert_eq(_shape(again.save_state()), _shape(saved), "the same values, of the same types")
		assert_eq(typeof(again.get_variable("gold")), TYPE_INT)
		assert_eq(again.get_variable("level"), 9007199254740991)
		assert_eq(typeof(again.save_state().visits[HSTART]), TYPE_INT)
	assert_eq(typeof(JSON.parse_string(JSON.stringify(saved)).variables[CASH]), TYPE_FLOAT,
		"which Godot's JSON reads back as a float")


# Verifies: FR-GODOT-07/AC4
func test_the_state_is_a_plain_dictionary_and_the_runtime_opens_no_file_for_it():
	# The game keeps the state as it likes: a Dictionary of booleans, numbers,
	# strings, and Dictionaries, which var_to_bytes and var_to_str keep as
	# they are; and neither save_state nor load_state of a state of the
	# loaded release opens a file, nor writes one, which no script of the
	# runtime does (test_project.gd's FR-GODOT-05/AC3).
	var r := _runtime(Conformance.snapshot("saves"))
	r.start()
	r.reader.opened.clear()
	var saved := r.save_state()
	assert_true(_plain(saved), "of plain values alone, each key a String")
	for kept in [bytes_to_var(var_to_bytes(saved)), str_to_var(var_to_str(saved))]:
		assert_true(r.load_state(kept).ok)
		assert_eq(_shape(r.save_state()), _shape(saved))
	assert_eq(r.reader.opened, PackedStringArray(), "no file opened")


# Verifies: FR-COMP-03/AC3
func test_a_save_survives_renamed_component_and_attribute_keys():
	# The state holds runtime attributes by the component's ID and the
	# attribute definition's (§8.5), so that a release that renames the
	# component, its key, and its attributes' keys loads it whole.
	Conformance.copy_snapshot("saves", RENAMED, {"storycreep.json": _release_10, "project/components.json":
		_rename_keeper, "project/component_types.json": _rename_attributes})
	var r := _runtime(Conformance.snapshot("saves"))
	r.set_attribute("keeper", "trust", 4)
	r.set_attribute("keeper", "mood", "calm")
	var saved := r.save_state()
	assert_true(saved.attributes[KEEPER].has(TRST), "by the definition's ID")
	var renamed := _runtime(RENAMED)
	var result := renamed.load_state(saved)
	assert_true(result.ok, result.error)
	assert_eq([result.dropped, result.defaulted, result.retyped],
		[PackedStringArray(), PackedStringArray(), PackedStringArray()])
	assert_eq([renamed.get_attribute("warden", "faith"), renamed.get_attribute("warden", "temper")], [4, "calm"])
	assert_eq(renamed.get_attribute(KEEPER, TRST), 4)


func test_a_state_of_another_project_loads_where_allowed():
	var r := _runtime(Conformance.snapshot("saves"))
	r.start()
	var state := r.save_state()
	state.projectId = "prj_000000000000000000000000C7"
	state.variables[CASH] = 6
	var before := r.save_state()
	var result := r.load_state(state)
	assert_false(result.ok)
	assert_string_contains(result.error, "allow_cross_project")
	assert_eq(r.save_state(), before, "a refused state changes nothing")
	r.allow_cross_project = true
	result = r.load_state(state)
	assert_true(result.ok, result.error)
	assert_eq(r.get_variable("gold"), 6)
	assert_eq(r.save_state().projectId, PROJECT, "a state saved once it loaded is of the project")


func test_a_cursor_where_the_flow_cannot_rest_gives_way_to_an_entry_or_to_none():
	var r := _runtime(Conformance.snapshot("saves"))
	r.start()
	var state := r.save_state()
	state.cursor = {"boardId": ATTIC, "nodeId": NADA, "phase": r.AWAITING_CHOICE}
	var result := r.load_state(state)
	assert_eq(result.cursor_fallback, StorycreepStateResult.FALLBACK_PROJECT, "the attic has no entry node")
	assert_eq(r.current_node().id, HSTART)
	# Without an entry of the project, the flow has not started once the
	# state has loaded, though its values have.
	Conformance.copy_snapshot("saves", BROKEN, {"storycreep.json": _no_entry, "project/settings.json": _no_entry})
	var no_entry := _runtime(BROKEN)
	state.variables[CASH] = 3
	result = no_entry.load_state(state)
	assert_true(result.ok, result.error)
	assert_eq(result.cursor_fallback, StorycreepStateResult.FALLBACK_NONE)
	assert_null(no_entry.current_node())
	assert_eq(no_entry.get_variable("gold"), 3)
	assert_false(no_entry.save_state().has("cursor"))


func test_the_start_of_a_fallback_reports_the_values_that_its_board_entry_changes():
	# load_state emits no variable_changed of the values that it sets, but the
	# start that it makes where the cursor cannot rest is a board entry, which
	# resets the board's resetOnEnter variables and runs the entry's on-enter,
	# each reported as any start there reports it (§8.4.3).
	var r := _runtime(Conformance.snapshot("saves"))
	var state := r.save_state()
	state["snapshotId"] = R09
	state["snapshotVersion"] = "0.9.0"
	state["variables"][CTMP] = 9
	state["variables"][CASH] = 4
	state["cursor"] = {"boardId": CRYPT, "nodeId": NADA, "phase": r.AWAITING_CHOICE}
	var changed := []
	r.variable_changed.connect(func(id, key, board, old, new): changed.append([id, key, board, old, new]))
	var result := r.load_state(state)
	assert_true(result.ok, result.error)
	assert_eq(result.cursor_fallback, StorycreepStateResult.FALLBACK_BOARD)
	assert_eq(changed, [[CTMP, "temp", CRYPT, 9, 0], [CTMP, "temp", CRYPT, 0, 1]],
		"the board entry's reset and the entry's on-enter, and none of the values that the load set")
	assert_eq([r.current_node().id, r.get_variable(CASH)], [CENTRY, 4])


func test_a_state_that_is_no_save_state_is_refused():
	var r := _runtime(Conformance.snapshot("saves"))
	r.start()
	var before := r.save_state()
	var edits := {
		"projectId": func(s): s.projectId = 1,
		"schemaVersion": func(s): s.schemaVersion = 0,
		"variables": func(s): s.variables = [],
		"attributes": func(s): s.attributes = {KEEPER: 1},
		"visits": func(s): s.visits = {HSTART: 0},
		"a visit count beyond 2^53 − 1": func(s): s.visits = {HSTART: 9007199254740992.0},
		"a null value, which the schema takes none of": func(s): s.variables[CASH] = null,
		"an attribute's value that is an array": func(s): s.attributes[KEEPER][TRST] = [1],
		"cursor": func(s): s.cursor = {"boardId": HAVEN, "nodeId": HSTART, "phase": "waiting"},
	}
	for name in edits:
		var state := before.duplicate(true)
		edits[name].call(state)
		var result := r.load_state(state)
		assert_false(result.ok, name)
		assert_ne(result.error, "", name)
		assert_eq(r.save_state(), before, "%s changes nothing" % name)


# _runtime returns a new runtime, in non-strict mode, of the snapshot in
# path, with a reader that prints no warning of draft data.
func _runtime(path: String) -> TestRuntime:
	var r: TestRuntime = autofree(TestRuntime.new())
	r.reader.quiet = true
	r.strict_mode = false
	assert_eq(r.load_project(path), OK, path)
	return r


# _write_earlier writes the saves suite's earlier release, 0.9.0, to
# EARLIER: of a variable DEAD, NAME an int, an attribute ATRX, a mood of
# the option furious, no attribute BND, and a node GONE of the haven.
func _write_earlier() -> void:
	Conformance.copy_snapshot("saves", EARLIER, {"storycreep.json": _release_09, "project/variables.json":
		_earlier_variables, "project/component_types.json": _earlier_types, "project/components.json":
		_earlier_components, "boards/haven.json": _earlier_haven})


func _release_09(m: Dictionary) -> void:
	m.snapshot.id = R09
	m.snapshot.version = "0.9.0"


func _release_10(m: Dictionary) -> void:
	m.snapshot.id = "snp_000000000000000000000C6V10"
	m.snapshot.version = "1.1.0"


func _no_entry(f: Dictionary) -> void:
	f.erase("entry")


func _earlier_variables(f: Dictionary) -> void:
	for v in f.variables:
		if v.id == NAME:
			v.type = "int"
			v.default = 7
	f.variables.append({"default": true, "id": DEAD, "key": "dead", "scope": "global", "type": "bool"})


func _earlier_types(f: Dictionary) -> void:
	var attributes: Array = f.componentTypes[0].attributes
	for a in attributes:
		if a.id == MD:
			a.options.append("furious")
	f.componentTypes[0].attributes = attributes.filter(func(a): return a.id != BND)
	f.componentTypes[0].attributes.append({"default": 1, "id": ATRX, "key": "resolve", "name": "Resolve",
		"runtime": true, "type": "int"})


func _earlier_components(f: Dictionary) -> void:
	var values: Dictionary = f.components[0].attributes
	values.erase(BND)
	values[ATRX] = 1


func _earlier_haven(f: Dictionary) -> void:
	f.nodes.append({"id": GONE, "isEnding": false, "kind": "narration", "position": {"x": 1000, "y": 0},
		"type": "element"})


func _rename_keeper(f: Dictionary) -> void:
	f.components[0].key = "warden"
	f.components[0].name = "Warden"


func _rename_attributes(f: Dictionary) -> void:
	for a in f.componentTypes[0].attributes:
		if a.id == TRST:
			a.key = "faith"
		elif a.id == MD:
			a.key = "temper"


# _shape returns v as a text of its values and their types, each
# Dictionary's keys sorted, so that two states of one shape, an int where
# the other has an int, are one text.
static func _shape(v) -> String:
	if typeof(v) == TYPE_DICTIONARY:
		var keys: Array = v.keys()
		keys.sort()
		var parts := PackedStringArray()
		for k in keys:
			parts.append("%s: %s" % [k, _shape(v[k])])
		return "{%s}" % ", ".join(parts)
	return "%s %s" % [type_string(typeof(v)), var_to_str(v)]


# _plain reports whether v is a boolean, a number, a string, or a
# Dictionary of them, with keys that are strings.
static func _plain(v) -> bool:
	match typeof(v):
		TYPE_BOOL, TYPE_INT, TYPE_FLOAT, TYPE_STRING:
			return true
		TYPE_DICTIONARY:
			for k in v:
				if typeof(k) != TYPE_STRING or not _plain(v[k]):
					return false
			return true
	return false
