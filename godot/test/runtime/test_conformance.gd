extends GutTest

# The GDScript runtime held to the conformance suite, schema/conformance,
# which the Go reference runtime and play mode's engine run too (PRD §8.6,
# FR-GODOT-06 AC1, FR-PLAY-06 AC2, plan note N110): every scenario of every
# suite, a new runtime of its suite's snapshot, each step's call emitting the
# step's events, in order, and leaving its view and state; every built-in
# called by a scenario's snapshot (FR-EXPR-04 AC1); and the Godot halves of
# the criteria that the suite's scenarios check in play mode too.

const Conformance := preload("res://test/support/conformance.gd")
const Builtins := preload("res://addons/storycreep/runtime/builtins.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")

const COPY := "user://storycreep-conformance-test"
const KEEPER := "cmp_00000000000000000000KEEPER"
const TRUST := "atr_0000000000000000000000TRST"


func after_each():
	Disk.remove_tree(COPY)


# Verifies: FR-GODOT-06/AC1, FR-PLAY-06/AC2, FR-TEXT-02/AC3
func test_every_scenario_runs_as_the_reference_runtime_runs_it():
	var failures := []
	var notes := {}
	var n := 0
	for suite in Conformance.suites():
		for sc in Conformance.scenarios(suite):
			var key: String = "%s: %s" % [suite, sc.note]
			if notes.has(key):
				failures.append("%s: the note is another's" % key)
			notes[key] = true
			failures.append_array(_run(suite, sc))
			n += 1
	assert_eq(failures, [], "\n".join(PackedStringArray(failures)))
	assert_gte(n, 30, "the suite has at least 30 scenarios (FR-PLAY-06 AC1)")


# Verifies: FR-EXPR-04/AC1
func test_every_builtin_is_called_by_a_scenarios_snapshot():
	# Each built-in has conformance cases, beside its cases of the expression
	# corpus, which test_expr_corpus.gd runs: a call of it in an AST of a
	# suite's snapshot, as the runtime loads it.
	var called := {}
	for suite in Conformance.suites():
		var p := StorycreepProject._load(Conformance.snapshot(suite), {}, Conformance.quiet())
		assert_not_null(p, suite)
		if p == null:
			continue
		for b in p.list_boards():
			var stack := [p.get_board(b.id)]
			while not stack.is_empty():
				var v = stack.pop_back()
				if typeof(v) == TYPE_DICTIONARY:
					if v.get("kind") == "call":
						called[v.function] = true
					stack.append_array(v.values())
				elif typeof(v) == TYPE_ARRAY:
					stack.append_array(v)
	var missing := []
	for f in Builtins.FUNCTIONS:
		if not called.has(f):
			missing.append(f)
	assert_eq(missing, [], "every built-in is called")


# Verifies: FR-EDIT-04/AC1
func test_a_branch_whose_conditions_all_fail_ends_the_flow_as_a_dead_end():
	var r := _runtime("branches")
	var ended := []
	r.flow_ended.connect(func(reason): ended.append(reason))
	var sc := _scenario("branches", "FR-EDIT-04 AC1")
	assert_eq(Conformance.run_scenario("branches", sc, r, Conformance.Recorder.new(r)), [])
	assert_eq(ended, [r.DEAD_END], "the branch's flow ends as a dead end")
	assert_eq(r.current_node().id, sc.steps[-1].view.node, "at the branch, which stays current")


# Verifies: FR-VAR-02/AC3, FR-VAR-02/AC4
func test_a_boards_variables_keep_their_values_and_reset_on_entry_as_they_say():
	# The jumpers suite's board-scoped variables: one that persists across
	# the entries of its board, and one reset to its default on each.
	var r := _runtime("jumpers")
	var sc := _scenario("jumpers", "FR-VAR-02 AC3 and AC4")
	assert_eq(Conformance.run_scenario("jumpers", sc, r, Conformance.Recorder.new(r)), [])
	var scoped: Dictionary = r._project._variables.scoped
	var kept := 0
	var reset := 0
	for b in scoped:
		for key in scoped[b]:
			var d: Dictionary = scoped[b][key]
			if d.get("resetOnEnter", false):
				reset += 1
			else:
				kept += 1
	assert_gt(kept, 0, "the suite has a board's variable that persists")
	assert_gt(reset, 0, "and one reset on entry")


# Verifies: FR-COMP-03/AC1
func test_a_runtime_attribute_changed_by_an_on_exit_script_is_the_suites():
	# elara.trust += 1 in a script changes the attribute as the Go runtime
	# and play mode change it, which the choices suite's states check; and in
	# an on-exit script, of Elara's node of a copy of the suite's snapshot,
	# it changes it alike as the flow leaves the node, of its declared type,
	# emitting attribute_changed.
	var r := _runtime("choices")
	var sc := _scenario("choices", "a choice runs the current node's on-exit")
	assert_eq(Conformance.run_scenario("choices", sc, r, Conformance.Recorder.new(r)), [])
	Conformance.copy_snapshot("choices", COPY, {"boards/main.json": _with_elaras_exit})
	r = autofree(Conformance.QuietRuntime.new())
	assert_eq(r.load_project(COPY), OK)
	var changed := []
	r.attribute_changed.connect(func(c, a, old, new): changed.append([c, a, old, new]))
	r.start()
	r.choose("cn_00000000000000000000000ASK")
	assert_eq(r.get_attribute(KEEPER, TRUST), 2, "the on-enter raised it once")
	r.choose("cn_0000000000000000000000BACK")
	assert_eq(r.current_node().id, "nd_000000000000000000000START")
	assert_eq(r.get_attribute("elara", "trust"), 3, "and the on-exit once more, by keys too")
	assert_eq(typeof(r.get_attribute(KEEPER, TRUST)), TYPE_INT, "of its declared type")
	assert_eq(changed, [[KEEPER, TRUST, 1, 2], [KEEPER, "atr_000000000000000000000000MD", "wary", "calm"],
		[KEEPER, TRUST, 2, 3]])


# A suite's file that a test copies with an edit is written by json_of,
# which keeps each float the double that it is, as the 14 digits of
# JSON.stringify would not, so that a copy runs the suite's numbers.
func test_a_copy_of_a_suites_file_keeps_each_float():
	var rng := RandomNumberGenerator.new()
	rng.seed = 103
	var floats := []
	for i in 500:
		# A finite double of any exponent and sign.
		var bits: int = ((rng.randi() << 32) | rng.randi()) & 0x7FEFFFFFFFFFFFFF
		floats.append(Conformance.Semantics.double_of(bits if i % 2 == 0 else bits | (1 << 63)))
	floats.append_array([0.0, 2.0, 1e21])
	var path := COPY.path_join("floats.json")
	Disk.write_file(path, Conformance.json_of({"floats": floats, "nested": [{"x": floats[1]}]}).to_utf8_buffer())
	var back = Conformance.read_json(path)
	assert_typeof(back, TYPE_DICTIONARY)
	var bits_of := func(f): return Conformance.Semantics.bits_of(f)
	assert_eq(back.floats.map(bits_of), floats.map(bits_of))
	assert_eq(bits_of.call(back.nested[0].x), bits_of.call(floats[1]))


# _with_elaras_exit gives Elara's node of board, the choices suite's, the
# on-exit elara.trust += 1.
func _with_elaras_exit(board: Dictionary) -> void:
	for n in board.nodes:
		if n.id == "nd_0000000000000000000000CHAT":
			n.onExit = {"source": "elara.trust += 1", "ast": {"kind": "script", "statements": [{"kind": "assign",
				"op": "+=", "target": {"kind": "attr", "ref": KEEPER, "attribute": TRUST, "name": "elara.trust"},
				"value": {"kind": "lit", "type": "int", "value": 1}}]}}


# _runtime returns a new runtime, in non-strict mode, of the suite's
# snapshot.
func _runtime(suite: String) -> StorycreepRuntime:
	var r: StorycreepRuntime = autofree(Conformance.QuietRuntime.new())
	r.strict_mode = false
	assert_eq(r.load_project(Conformance.snapshot(suite)), OK, suite)
	return r


# _scenario returns the scenario of the suite whose note holds what.
func _scenario(suite: String, what: String) -> Dictionary:
	for sc in Conformance.scenarios(suite):
		if String(sc.note).contains(what):
			return sc
	fail_test("%s has no scenario of %s" % [suite, what])
	return {"note": what, "steps": []}


# _run runs the scenario sc of the suite on a new runtime of its snapshot.
func _run(suite: String, sc: Dictionary) -> Array:
	var r: StorycreepRuntime = autofree(Conformance.QuietRuntime.new())
	r.strict_mode = sc.get("strict", false) == true
	r.allow_cross_project = sc.get("allowCrossProject", false) == true
	if r.load_project(Conformance.snapshot(suite)) != OK:
		return ["%s: the snapshot does not load" % suite]
	return Conformance.run_scenario(suite, sc, r, Conformance.Recorder.new(r))
