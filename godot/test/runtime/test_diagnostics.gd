extends GutTest

# The runtime's errors (PRD FR-GODOT-08, §5.8.7, plan note N111;
# runtime/storycreep_runtime.gd): a case of each code of ERROR_CODES, which
# the runtime reports with runtime_error, its message, and its context, and
# goes on from with the fallback that the addon's README gives of the code,
# or halts in strict mode, the state after it the same in either mode; and
# each error printed once, the first time that its code is reported at its
# place, from one place in the runtime's code alone.

const Conformance := preload("res://test/support/conformance.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const Semantics := preload("res://addons/storycreep/runtime/semantics.gd")
const Evaluator := preload("res://addons/storycreep/runtime/evaluator.gd")
const Loader := preload("res://addons/storycreep/runtime/loader.gd")

const ROOT := "user://storycreep-runtime-diagnostics-test"
const RUNTIME := "res://addons/storycreep/runtime"
const README := "res://addons/storycreep/README.md"
# The choices suite's entities.
const PAGE := "bd_0000000000000000000000PAGE"
const START := "nd_000000000000000000000START"
const ASK := "cn_00000000000000000000000ASK"
const PAY := "cn_00000000000000000000000PAY"
const GOLD := "var_0000000000000000000000CASH"
const NAME := "var_0000000000000000000000NAME"
# The jumpers suite's jumper without a target, and the branches suite's
# choice of a cycle of branches and the branch that it ends at.
const BROKEN := "nd_0000000000000000000000JBRK"
const FOREVER := "cn_00000000000000000000000FVR"
const SPIN := "nd_00000000000000000000000SPN"
# The keys of the context of an expression's runtime error.
const EXPRESSION := ["board", "node", "at", "field", "expression"]

var _cases := []


func before_all():
	Disk.remove_tree(ROOT)
	_cases = _all_cases()


func after_all():
	Disk.remove_tree(ROOT)


# Verifies: FR-GODOT-08/AC1, FR-GODOT-08/AC2
func test_each_code_is_reported_and_goes_on_with_its_fallback_or_halts_in_strict_mode():
	for c in _cases:
		var strict := _play(c, true)
		if c.strict_only:
			continue
		var loose := _play(c, false)
		assert_eq(loose.get("state"), strict.get("state"), "%s leaves the same state in either mode" % c.name)


# Verifies: FR-GODOT-08/AC1
func test_every_code_has_a_case_and_a_row_of_the_readme():
	var cased := []
	for c in _cases:
		if not c.code in cased:
			cased.append(c.code)
	assert_eq(cased, StorycreepRuntime.ERROR_CODES, "a case of each code, in the order of ERROR_CODES")
	var rows := []
	var section := FileAccess.get_file_as_string(README).get_slice("### Runtime errors", 1).get_slice("\n## ", 0)
	for line in section.split("\n"):
		if line.begins_with("| `"):
			rows.append(line.get_slice("`", 1))
	assert_eq(rows, StorycreepRuntime.ERROR_CODES, "the README gives each code's fallback, in that order")
	for code in StorycreepRuntime.ERROR_CODES:
		assert_eq(StorycreepRuntime.ERROR_CODES.count(code), 1, code)


# Verifies: FR-GODOT-08/AC3
func test_an_error_repeated_each_frame_is_printed_once():
	var r := _runtime(Conformance.snapshot("choices"), false)
	var errors := []
	r.runtime_error.connect(func(code, _m, _c): errors.append(code))
	for frame in 5:
		await get_tree().process_frame
		assert_null(r.get_variable("gone"))
	assert_eq(errors.size(), 5, "runtime_error reports it each time")
	assert_eq(r.printed, PackedStringArray(["Storycreep: unknown_variable: gone is no variable of the snapshot"]),
		"and it is printed once")
	r.get_variable("gone", "main")
	r.get_variable("lost")
	assert_eq(r.printed.size(), 3, "an error at another place is printed once too")


# Verifies: FR-GODOT-08/AC3
func test_a_value_that_does_not_fit_is_printed_once_whatever_the_value():
	var r := _runtime(Conformance.snapshot("choices"), false)
	for value in ["four", "five", Vector2(1, 2), r, null, 1.5]:
		r.set_variable("gold", value)
	assert_eq(r.printed.size(), 1, "a type_mismatch of one variable is printed once")
	assert_string_starts_with(r.printed[0], "Storycreep: type_mismatch: \"four\" is no value of the variable gold")
	r.set_variable("name", 3)
	r.set_attribute("elara", "trust", "x")
	r.set_attribute("elara", "trust", "y")
	assert_eq(r.printed.size(), 3, "and of each other variable or attribute once")


# Verifies: FR-GODOT-08/AC3
func test_a_runtime_prints_at_most_max_printed_errors_and_then_a_notice():
	var r := _runtime(Conformance.snapshot("choices"), false)
	var errors := [0]
	r.runtime_error.connect(func(_code, _m, _c): errors[0] += 1)
	for i in StorycreepRuntime.MAX_PRINTED + 50:
		r.get_variable("gone%d" % i)
	assert_eq(errors[0], StorycreepRuntime.MAX_PRINTED + 50, "runtime_error reports each")
	assert_eq(r.printed.size(), StorycreepRuntime.MAX_PRINTED + 1)
	assert_eq(r.printed[StorycreepRuntime.MAX_PRINTED - 1],
		"Storycreep: unknown_variable: gone%d is no variable of the snapshot" % (StorycreepRuntime.MAX_PRINTED - 1))
	assert_eq(r.printed[-1], "Storycreep: the runtime has printed 100 runtime errors and prints no more; "
		+ "runtime_error still reports each")
	r.start("", "nd_nowhere")
	r.load_project(ROOT.path_join("nowhere"))
	assert_eq(r.printed.size(), StorycreepRuntime.MAX_PRINTED + 1, "and then none, of any code")


# Verifies: FR-GODOT-08/AC3
func test_no_error_path_prints_but_the_one_that_prints_once():
	# The runtime's scripts print a runtime error at one place: _print, whose
	# push_error is the one of the runtime, called by _print_once alone,
	# which _report alone calls, and which emits runtime_error, the one
	# place that does; and nothing else of the runtime prints, but the
	# reader's warning of draft data, once per load (FR-SYNC-06 AC3).
	var prints := RegEx.create_from_string("(?<![A-Za-z0-9_])(push_error|push_warning|printerr|printraw|print_rich|"
		+ "print_verbose|prints|printt|print|_print|_print_once)\\(|runtime_error\\.emit\\(")
	var found := {}
	for path in Disk.files_under(RUNTIME):
		if path.get_extension() != "gd":
			continue
		for m in prints.search_all(_code(RUNTIME.path_join(path))):
			var key := "%s %s" % [path, m.get_string()]
			found[key] = found.get(key, 0) + 1
	assert_eq(found, {"reader.gd push_warning(": 1, "storycreep_runtime.gd push_error(": 1,
		"storycreep_runtime.gd _print(": 3, "storycreep_runtime.gd _print_once(": 2,
		"storycreep_runtime.gd runtime_error.emit(": 1})
	# The evaluator prints nothing: it hands each code to the runtime's
	# _env_error, which reports it.
	var code := _code(RUNTIME.path_join("evaluator.gd"))
	assert_eq(code.count("_env._env_error("), 2, "the evaluator reports to the runtime, which prints")


# Verifies: FR-GODOT-08/AC3
func test_an_error_is_printed_with_push_error():
	# A runtime of its own _print: GUT 9.6 and newer see what push_error
	# printed, and so does GUT 9.5, which would fail the test unless each is
	# marked as expected; GUT 9.4 sees none.
	var r: StorycreepRuntime = autofree(StorycreepRuntime.new())
	r.strict_mode = false
	assert_eq(r.load_project(Conformance.snapshot("choices")), OK)
	var errors := [0]
	r.runtime_error.connect(func(_code, _m, _c): errors[0] += 1)
	for i in 3:
		r.get_variable("gone")
	assert_eq(errors[0], 3)
	if has_method("get_errors"):
		var printed := 0
		for e in call("get_errors"):
			if e.contains_text("Storycreep: unknown_variable: gone is no variable of the snapshot"):
				e.handled = true
				printed += 1
		assert_eq(printed, 1, "push_error printed the error once")


func test_an_expressions_message_says_what_happened_where_and_what_it_gave():
	var path := _copy("message", "choices", {"boards/main.json": _with_condition.bind(PAY, "gold / 0 >= 2",
		_bin("gte", _bin("div", _var(GOLD, "gold"), _int(0)), _int(2)))})
	var r := _runtime(path, false)
	var errors := []
	r.runtime_error.connect(func(code, message, context): errors.append([code, message, context]))
	r.start()
	var want := ("a division by zero in the condition of %s, from %s, on the board %s: gold / 0 >= 2; it gave its "
		+ "type's zero value, 0 or 0.0, and the evaluation went on") % [PAY, START, PAGE]
	assert_eq(errors, [["division_by_zero", want, {"board": PAGE, "node": START, "at": PAY, "field": "condition",
		"expression": "gold / 0 >= 2"}]])
	assert_eq(r.printed, PackedStringArray(["Storycreep: division_by_zero: " + want]))
	# A node's own script is of the node, and a source of many lines, of any
	# line break, or a long one, is written on one line, and cut.
	var long := "x".repeat(StorycreepRuntime.MAX_SOURCE)
	var lines: String = "gold = 1 / 0\r\na\rb%sc%sd\n" % [String.chr(0x2028), String.chr(0x2029)] + long
	path = _copy("message-long", "choices", {"boards/main.json": _with_on_enter.bind(lines,
		[_assign(GOLD, "gold", _bin("div", _int(1), _int(0)))])})
	r = _runtime(path, false)
	r.runtime_error.connect(func(code, message, context): errors.append([code, message, context]))
	r.start()
	var message: String = errors[-1][1]
	assert_string_starts_with(message, "a division by zero in the on-enter script of %s, on the board %s: "
		% [START, PAGE] + "gold = 1 / 0; a; b; c; d; xxx")
	assert_string_ends_with(message, "x…; it gave its type's zero value, 0 or 0.0, and the evaluation went on")
	assert_eq(message.get_slice(": ", 1).get_slice("; it gave", 0).length(), StorycreepRuntime.MAX_SOURCE + 1,
		"the source's first MAX_SOURCE characters, and an ellipsis")
	assert_eq(errors[-1][2].expression, lines, "the context keeps the whole source")


func test_a_load_that_fails_or_a_call_before_one_halts_nothing():
	var r: StorycreepRuntime = autofree(Conformance.QuietRuntime.new())
	r.strict_mode = true
	r.advance()
	r.get_variable("gold")
	assert_false(r.is_halted(), "no project, no flow to halt")
	var newer := _copy("halts-nothing", "choices", {"storycreep.json": _with_key.bind("schemaVersion", 99)})
	assert_eq(r.load_project(newer), ERR_FILE_UNRECOGNIZED)
	assert_false(r.is_halted())
	assert_eq(r.printed.size(), 3, "and each is printed")


# Verifies: FR-GODOT-08/AC2
func test_a_halt_lasts_until_start_though_strict_mode_is_turned_off():
	var r := _runtime(Conformance.snapshot("choices"), true)
	var errors := []
	r.runtime_error.connect(func(code, _m, _c): errors.append(code))
	r.start()
	r.get_variable("gone")
	assert_true(r.is_halted())
	r.strict_mode = false
	r.choose(ASK)
	assert_eq(errors, [StorycreepRuntime.UNKNOWN_VARIABLE, StorycreepRuntime.FLOW_HALTED])
	assert_true(r.is_halted(), "the halt outlasts strict mode")
	_assert_at(r, START, false)
	r.start()
	assert_false(r.is_halted(), "start() ends it")
	r.strict_mode = true
	r.get_variable("gone")
	assert_true(r.is_halted())
	assert_eq(r.load_project(Conformance.snapshot("choices")), OK)
	assert_false(r.is_halted(), "and load_project() drops the flow and its halt")


# _play runs the case c, of strict mode or not, twice: its setup, then its
# act, whose first runtime error is of its code, with a message and the keys
# of its context, then its check of the fallback, which strict mode does
# too, and whether strict mode halted the flow, which it does where the case
# halts; where the flow halted, a call that moves the flow reports
# flow_halted and changes nothing. The act's error is printed once,
# however many times it is reported. It returns {"state": the state after
# the first act}, or {} where the case failed.
func _play(c: Dictionary, strict: bool) -> Dictionary:
	var r := _runtime(c.snapshot, strict)
	var errors := []
	r.runtime_error.connect(func(code, message, context): errors.append([code, message, context]))
	var state := {}
	for turn in 2:
		var what := "%s in %s mode, round %d" % [c.name, "strict" if strict else "non-strict", turn + 1]
		c.setup.call(r)
		var mark := errors.size()
		var got = c.act.call(r)
		if errors.size() == mark:
			fail_test("%s reports no runtime error" % what)
			return {}
		var e: Array = errors[mark]
		assert_eq(e[0], c.code, what)
		assert_true(e[1] is String and e[1] != "", "%s: it has a message" % what)
		for key in c.context:
			assert_true(e[2].has(key), "%s: its context has %s: %s" % [what, key, e[2]])
		c.check.call(r, got)
		assert_eq(r.is_halted(), strict and c.halts, "%s: the flow halts in strict mode alone" % what)
		if turn == 0:
			state = r.save_state()
			assert_true(r.printed.has("Storycreep: %s: %s" % [c.code, e[1]]), "%s is printed: %s" % [what, r.printed])
		if r.is_halted():
			var before := r.save_state()
			r.advance()
			assert_eq(errors[-1][0], StorycreepRuntime.FLOW_HALTED, "%s: a call then reports flow_halted" % what)
			assert_eq(r.save_state(), before, "%s: and changes nothing" % what)
	var prefix := "Storycreep: %s: " % c.code
	assert_eq(Array(r.printed).filter(func(line): return line.begins_with(prefix)).size(), 1,
		"%s in %s mode is printed once: %s" % [c.name, "strict" if strict else "non-strict", r.printed])
	return {"state": state}


# _all_cases returns a case of each code, in the order of ERROR_CODES, and
# of a load's codes as the flow reads a board's file too: {"code", "name",
# "snapshot", the snapshot that the runtime loads first, "" for none,
# "setup" and "act", Callables of the runtime, the act's returning what the
# call returned, "check", a Callable of the runtime and that, which asserts
# the fallback, "context", the keys of the error's context, "halts", whether
# strict mode halts the flow, and "strict_only", whether it needs strict
# mode, which alone halts the flow}.
func _all_cases() -> Array:
	var choices := Conformance.snapshot("choices")
	var start := func(r): r.start()
	var reset := func(r): r.reset()
	var none := func(_r): pass
	var at_start := func(r, _got): _assert_at(r, START, false)
	var cases := [
		_case(Semantics.DIVISION_BY_ZERO, _with_start_script("division", "gold = 7 / 0 + 5",
			[_assign(GOLD, "gold", _bin("add", _bin("div", _int(7), _int(0)), _int(5)))]),
			none, reset, _rests_with.bind({GOLD: 5}), EXPRESSION),
		_case(Semantics.INTEGER_OVERFLOW, _with_start_script("overflow", "gold = 9007199254740991 + 1 + 5",
			[_assign(GOLD, "gold", _bin("add", _bin("add", _int(Semantics.MAX_INT), _int(1)), _int(5)))]),
			none, reset, _rests_with.bind({GOLD: 5}), EXPRESSION),
		_case(Semantics.FLOAT_NOT_FINITE, _with_start_script("infinite", "gold = to_int(1e308 * 10.0) + 5",
			[_assign(GOLD, "gold", _bin("add", _call("to_int", [_bin("mul", _float(1e308), _float(10.0))]),
				_int(5)))]),
			none, reset, _rests_with.bind({GOLD: 5}), EXPRESSION),
		_case(Semantics.STRING_TOO_LONG, _with_start_script("long", "name = name + \"a…\"",
			[_assign(NAME, "name", _bin("add", _var(NAME, "name"), _string("a".repeat(Semantics.MAX_STRING))))]),
			none, reset, _rests_with.bind({NAME: ""}), EXPRESSION),
		_case(Semantics.CONVERSION_FAILED, _with_start_script("conversion", "gold = to_int(\"five\") + 5",
			[_assign(GOLD, "gold", _bin("add", _call("to_int", [_string("five")]), _int(5)))]),
			none, reset, _rests_with.bind({GOLD: 5}), EXPRESSION),
		# No AST that loads, of 512 nodes at most, comes near the budget, so
		# the case swaps one of more than 10,000 nodes into the board as the
		# runtime read it: its statement, and the one after it, have no effect.
		_case(Evaluator.STEP_BUDGET_EXCEEDED, _with_start_script("budget", "gold = 5\ngold = 0\nname = \"after\"",
			[_assign(GOLD, "gold", _int(5)), _assign(GOLD, "gold", _int(0)),
				_assign(NAME, "name", _string("after"))]),
			_with_a_long_evaluation, reset, _rests_with.bind({GOLD: 5, NAME: "Ann"}), EXPRESSION),
		_case(StorycreepRuntime.FUNCTION_UNREGISTERED, _with_a_host_function("unregistered"), none, reset,
			_rests_with.bind({GOLD: 5}), EXPRESSION + ["function"]),
		_case(StorycreepRuntime.FUNCTION_RESULT_INVALID, _with_a_host_function("invalid"),
			func(r): r.register_function("coins", func(): return "seven"), reset,
			_rests_with.bind({GOLD: 5}), EXPRESSION + ["function", "value"]),
		_case(StorycreepRuntime.JUMPER_BROKEN, Conformance.snapshot("jumpers"), reset, _goto_at.bind(BROKEN),
			_moved_nowhere, ["at"]),
		_case(StorycreepRuntime.FLOW_LOOP, Conformance.snapshot("branches"), reset,
			func(r): r.choose(FOREVER), func(r, _got): _assert_at(r, SPIN, true), ["at"]),
		_case(StorycreepRuntime.UNKNOWN_NODE, choices, reset, _goto_at.bind("nd_00000000000000000000NOWHERE"),
			_moved_nowhere, ["board", "node"]),
		_case(StorycreepRuntime.INVALID_CHOICE, choices, reset, func(r): r.choose("cn_0000000000000000000NOWHERE"),
			at_start, ["choice"]),
		_case(StorycreepRuntime.CANNOT_ADVANCE, choices, reset, func(r): r.advance(), at_start, []),
		_case(StorycreepRuntime.FLOW_HALTED, choices, _start_and_halt, func(r): r.choose(ASK), at_start, [],
			true, true),
	]
	for refusal in [[Loader.SCHEMA_UNSUPPORTED, {"storycreep.json": _with_key.bind("schemaVersion", 99)},
				ERR_FILE_UNRECOGNIZED],
			[Loader.AST_UNSUPPORTED, {"storycreep.json": _with_key.bind("astVersion", 99)}, ERR_FILE_UNRECOGNIZED],
			[Loader.UNKNOWN_CONSTRUCT,
				{"project/variables.json": _with_first.bind("variables", "type", "complex")}, ERR_INVALID_DATA],
			[Loader.SCHEMA_INVALID, {"project/variables.json": _with_key.bind("variables", "none")},
				ERR_INVALID_DATA],
			[Loader.FILE_UNREADABLE, {"project/components.json": null}, ERR_FILE_CANT_READ]]:
		var bad := _copy(refusal[0], "choices", refusal[1])
		cases.append(_case(refusal[0], choices, func(r): r.load_project(choices), func(r): return r.load_project(bad),
			_loaded_nothing.bind(refusal[2]), ["path", "file", "pointer"], false))
	# A board's file is read as the flow first needs the board, and one that
	# does not load moves the flow nowhere.
	for refusal in [[Loader.UNKNOWN_CONSTRUCT,
				{"boards/main.json": _with_first.bind("nodes", "type", "wormhole")}],
			[Loader.SCHEMA_INVALID, {"boards/main.json": _with_first.bind("nodes", "type", null)}],
			[Loader.FILE_UNREADABLE, {"boards/main.json": null}]]:
		cases.append(_case(refusal[0], _copy("board-" + refusal[0], "choices", refusal[1]), none, start,
			func(r, _got): assert_null(r.current_node()), ["path", "file", "pointer", "board"]))
	cases.append_array([
		_case(StorycreepRuntime.UNKNOWN_VARIABLE, choices, reset, func(r): return r.get_variable("gone"),
			_gave_null, ["variable", "board"]),
		_case(StorycreepRuntime.UNKNOWN_ATTRIBUTE, choices, reset, func(r): return r.get_attribute("elara", "gone"),
			_gave_null, ["component", "attribute"]),
		_case(StorycreepRuntime.ATTRIBUTE_NOT_RUNTIME, choices, reset,
			func(r): r.set_attribute("elara", "title", "Lord"), _wrote_nothing.bind("title", "Keeper"),
			["component", "attribute"]),
		_case(StorycreepRuntime.TYPE_MISMATCH, choices, reset, func(r): r.set_variable("gold", "four"),
			_rests_with.bind({GOLD: 1}), ["variable", "value"]),
		_case(StorycreepRuntime.STATE_VERSION_UNSUPPORTED, choices, reset, _load_a_newer_state,
			_refused_the_state, ["stateVersion"]),
	])
	return cases


func _case(code: String, snapshot: String, setup: Callable, act: Callable, check: Callable, context: Array,
		halts: bool = true, strict_only: bool = false) -> Dictionary:
	# A conformance suite's snapshot is named by its suite, and a copy by its
	# directory.
	var of := snapshot.get_file()
	if of == "snapshot":
		of = snapshot.get_base_dir().get_file()
	return {"code": code, "name": "%s of %s" % [code, of if snapshot != "" else "no project"],
		"snapshot": snapshot, "setup": setup, "act": act, "check": check, "context": context, "halts": halts,
		"strict_only": strict_only}


# _runtime returns a new runtime, of strict mode or not, of the snapshot in
# path, unless path is "", which records what it would print.
func _runtime(path: String, strict: bool) -> Conformance.QuietRuntime:
	var r: Conformance.QuietRuntime = autofree(Conformance.QuietRuntime.new())
	r.strict_mode = strict
	if path != "":
		assert_eq(r.load_project(path), OK, path)
	return r


# _copy writes a copy of the suite's snapshot into ROOT's directory dir,
# each file of edits changed by its edit, or left out where its edit is
# null, and returns its path.
func _copy(dir: String, suite: String, edits: Dictionary) -> String:
	var to := ROOT.path_join(dir)
	var changes := {}
	for path in edits:
		if edits[path] != null:
			changes[path] = edits[path]
	Conformance.copy_snapshot(suite, to, changes)
	for path in edits:
		if edits[path] == null:
			DirAccess.remove_absolute(to.path_join(path))
	return to


# _with_start_script returns a copy of the choices suite's snapshot whose
# START runs, as it is entered, the script of source and statements.
func _with_start_script(dir: String, source: String, statements: Array) -> String:
	return _copy(dir, "choices", {"boards/main.json": _with_on_enter.bind(source, statements)})


# _with_a_host_function returns a copy of the choices suite's snapshot that
# declares the host function coins, which its START adds to 5 as it is
# entered.
func _with_a_host_function(dir: String) -> String:
	return _copy(dir, "choices", {
		"boards/main.json": _with_on_enter.bind("gold = coins() + 5",
			[_assign(GOLD, "gold", _bin("add", _call("coins", []), _int(5)))]),
		"project/settings.json": _with_key.bind("functions",
			[{"name": "coins", "parameters": [], "pure": true, "returns": "int"}]),
	})


static func _with_on_enter(board: Dictionary, source: String, statements: Array) -> void:
	for n in board.nodes:
		if n.id == START:
			n.onEnter = {"source": source, "ast": {"kind": "script", "statements": statements}}


static func _with_condition(board: Dictionary, id: String, source: String, ast: Dictionary) -> void:
	for c in board.connections:
		if c.id == id:
			c.condition = {"source": source, "ast": ast}


# _with_key sets the key of data, a file's JSON, to value.
static func _with_key(data: Dictionary, key: String, value) -> void:
	data[key] = value


# _with_first sets the key of the first item of the list of data, a file's
# JSON, to value, or leaves the key out where value is null.
static func _with_first(data: Dictionary, list: String, key: String, value) -> void:
	if value == null:
		data[list][0].erase(key)
	else:
		data[list][0][key] = value


# _with_a_long_evaluation reads START's board, as the flow reads it, and
# puts into its second statement a sum of 5,001 zeros, of 10,001 nodes.
func _with_a_long_evaluation(r) -> void:
	var index = r._index(PAGE, "")
	var node: Dictionary = index.nodes[START].duplicate(true)
	node.onEnter.ast.statements[1].value = _sum(5001)
	index.nodes[START] = node


# _sum returns the AST of a sum of n zeros, a balanced tree of 2n − 1 nodes.
static func _sum(n: int) -> Dictionary:
	if n == 1:
		return _int(0)
	return _bin("add", _sum(n / 2), _sum(n - n / 2))


func _start_and_halt(r) -> void:
	r.reset()
	r.get_variable("gone")
	assert_true(r.is_halted(), "a lookup that matches nothing halts the flow")


func _goto_at(r, node: String) -> String:
	var at: String = r.current_node().id
	r.goto("", node)
	return at


func _load_a_newer_state(r) -> StorycreepStateResult:
	var state: Dictionary = r.save_state()
	state.stateVersion = StorycreepRuntime.STATE_VERSION + 1
	return r.load_state(state)


# The checks of the fallbacks.

func _assert_at(r, node: String, ended: bool) -> void:
	assert_not_null(r.current_node())
	if r.current_node() != null:
		assert_eq([r.current_node().id, r.is_finished()], [node, ended])


func _rests_with(r, _got, values: Dictionary) -> void:
	_assert_at(r, START, false)
	for id in values:
		assert_true(Conformance.same_value(r.get_variable(id), values[id]),
			"%s is %s: %s" % [id, values[id], r.get_variable(id)])


func _moved_nowhere(r, at: String) -> void:
	_assert_at(r, at, false)


func _loaded_nothing(r, got, error: Error) -> void:
	assert_eq(got, error)
	assert_eq([r.snapshot_info(), r.save_state(), r.current_node()], [{}, {}, null])


func _gave_null(r, got) -> void:
	assert_null(got)
	_assert_at(r, START, false)


func _wrote_nothing(r, _got, attribute: String, value) -> void:
	assert_eq(r.get_attribute("elara", attribute), value)


func _refused_the_state(r, got) -> void:
	assert_false(got.ok)
	_assert_at(r, START, false)
	assert_eq(r.visits(START), 1)


# The ASTs of the published format (§5.8.8).

static func _int(v: int) -> Dictionary:
	return {"kind": "lit", "type": "int", "value": v}


static func _float(v: float) -> Dictionary:
	return {"kind": "lit", "type": "float", "value": v}


static func _string(v: String) -> Dictionary:
	return {"kind": "lit", "type": "string", "value": v}


static func _var(id: String, key: String) -> Dictionary:
	return {"kind": "var", "ref": id, "name": key}


static func _bin(op: String, left: Dictionary, right: Dictionary) -> Dictionary:
	return {"kind": "binary", "op": op, "left": left, "right": right}


static func _call(function_name: String, args: Array) -> Dictionary:
	return {"kind": "call", "function": function_name, "args": args}


static func _assign(id: String, key: String, value: Dictionary) -> Dictionary:
	return {"kind": "assign", "op": "=", "target": _var(id, key), "value": value}


# _code returns a GDScript file's text without its comments, as far as a line
# comment that no string before it on its line holds a "#" of.
func _code(path: String) -> String:
	var lines := []
	for line in FileAccess.get_file_as_string(path).split("\n"):
		var hash := line.find("#")
		lines.append(line if hash < 0 else line.substr(0, hash))
	return "\n".join(PackedStringArray(lines))
