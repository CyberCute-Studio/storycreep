extends RefCounted

# The conformance suite, schema/conformance, and the expression corpus,
# schema/expr-corpus, outside the addon's project, as the GDScript runtime
# runs them (PRD §8.6, FR-GODOT-06 AC1, plan note N110), as the Go reference
# runtime's TestConformance and play mode's web/shared/src/flow/testing.ts
# run them: each scenario a new runtime of its suite's snapshot, each step's
# call emitting the events of the step, in order, calling the host functions
# that the step's calls say, and leaving the view of the step, and the state,
# where the step has one; every number read as the
# double nearest it, correctly rounded, as the suite's README asks, which
# Godot's JSON alone does not read it as (runtime/loader.gd, exact_numbers);
# and each value typed by its declaration, never by its JSON form.

const Loader := preload("res://addons/storycreep/runtime/loader.gd")
const Reader := preload("res://addons/storycreep/runtime/reader.gd")
const Semantics := preload("res://addons/storycreep/runtime/semantics.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")

const SUITES := "../schema/conformance"
const CORPUS := "../schema/expr-corpus"

# The names of the language's types, by Godot's.
const TYPES := {TYPE_BOOL: "bool", TYPE_INT: "int", TYPE_FLOAT: "float", TYPE_STRING: "string"}


# QuietRuntime is a runtime whose loads record the warning of draft data, as
# of the jumpers suite's snapshot, and print none, which GUT 9.5 would fail
# a test of, and that records the runtime errors that it would print, which
# GUT 9.5 and newer would fail a test of too.
class QuietRuntime extends StorycreepRuntime:
	var printed := PackedStringArray()

	func _reader():
		var reader := Reader.new()
		reader.quiet = true
		return reader

	func _print(text: String) -> void:
		printed.append(text)


# Recorder records the events of a runtime as a scenario writes them: the
# signals that the suite observes, in the order that the runtime emits them.
class Recorder:
	var events := []

	func _init(r: StorycreepRuntime) -> void:
		r.node_entered.connect(func(n): events.append({"event": "enter", "node": n.id}))
		r.node_ready.connect(func(n): events.append({"event": "ready", "node": n.id}))
		r.node_exited.connect(func(id): events.append({"event": "exit", "node": id}))
		r.flow_ended.connect(func(reason): events.append({"event": "end", "reason": reason}))
		r.narrative_signal.connect(_signal)
		r.runtime_error.connect(_error)

	func _signal(name: String, value) -> void:
		var e := {"event": "signal", "name": name}
		if value != null:
			e.value = value
		events.append(e)

	func _error(code: String, _message: String, context: Dictionary) -> void:
		var e := {"event": "error", "code": code}
		if context.has("at"):
			e.at = context.at
		if context.has("field"):
			e.expression = context.field
		events.append(e)

	# take returns the events recorded since it was last called.
	func take() -> Array:
		var out := events
		events = []
		return out


# quiet returns a reader that records a load's warning of draft data and
# prints none.
static func quiet():
	var reader := Reader.new()
	reader.quiet = true
	return reader


# copy_snapshot writes the files of the suite's snapshot to the directory
# to, each file at a path of edits changed by its edit, a Callable that
# takes the file's JSON and changes it, which it writes as json_of does, so
# that each float of it reads back as the double that it is. The runtime
# checks no file's hash, so that the manifest's need not change.
static func copy_snapshot(suite: String, to: String, edits: Dictionary = {}) -> void:
	Disk.remove_tree(to)
	var from := snapshot(suite)
	for path in Disk.files_under(from):
		var bytes := FileAccess.get_file_as_bytes(from.path_join(path))
		if edits.has(path):
			var data = read_json(from.path_join(path))
			edits[path].call(data)
			bytes = json_of(data).to_utf8_buffer()
		Disk.write_file(to.path_join(path), bytes)


# json_of returns the JSON of data, as JSON.stringify writes it, indented,
# but each float as its shortest decimal, as format_float writes it, which
# reads back as that double in every Godot version, as the digits that
# JSON.stringify writes do not: 14 significant ones, and in Godot 4.3 not
# every double's even with its full_precision.
static func json_of(data) -> String:
	var floats := []
	var marker := String.chr(0xE000)
	var text := JSON.stringify(_marked(data, floats, marker), "  ")
	for i in floats.size():
		text = text.replace("\"%s%d\"" % [marker, i], Semantics.format_float(floats[i]))
	return text


# _marked returns a copy of v with each float in it, which it appends to
# floats, as the string of marker and its index there.
static func _marked(v, floats: Array, marker: String):
	match typeof(v):
		TYPE_FLOAT:
			floats.append(v)
			return "%s%d" % [marker, floats.size() - 1]
		TYPE_ARRAY:
			var out := []
			for item in v:
				out.append(_marked(item, floats, marker))
			return out
		TYPE_DICTIONARY:
			var out := {}
			for key in v:
				out[key] = _marked(v[key], floats, marker)
			return out
	return v


# read_json returns the JSON of the file at path, each number the double
# nearest it, or null where Godot's JSON refuses it.
static func read_json(path: String):
	var text := FileAccess.get_file_as_string(path)
	var exact := Loader.exact_numbers(text)
	var json := JSON.new()
	if json.parse(exact.text) != OK:
		return null
	return Loader.with_numbers(json.data, exact.numbers)


# suites returns the names of the suites, sorted.
static func suites() -> PackedStringArray:
	var names := PackedStringArray()
	for name in DirAccess.get_directories_at(SUITES):
		if FileAccess.file_exists(SUITES.path_join(name).path_join("scenarios.json")):
			names.append(name)
	names.sort()
	return names


# snapshot returns the directory of the suite's snapshot.
static func snapshot(suite: String) -> String:
	return SUITES.path_join(suite).path_join("snapshot")


# scenarios returns the scenarios of the suite.
static func scenarios(suite: String) -> Array:
	var file = read_json(SUITES.path_join(suite).path_join("scenarios.json"))
	return file.scenarios if typeof(file) == TYPE_DICTIONARY else []


# typed returns the value v of a scenario or of the corpus, as JSON wrote it,
# typed by the type: a whole float as an int for an int, an int widened for
# a float, and the rest as they are.
static func typed(v, type: String):
	match type:
		"int":
			return int(v)
		"float":
			return float(v)
	return v


# same_value reports whether a and b are one value: of one type, and equal,
# a float by its bits, so that -0.0 is not 0.0.
static func same_value(a, b) -> bool:
	if typeof(a) != typeof(b):
		return false
	if typeof(a) == TYPE_FLOAT:
		return Semantics.bits_of(a) == Semantics.bits_of(b)
	return a == b


# run_scenario runs the scenario sc of the suite on r, a new runtime that
# loaded the suite's snapshot, of the scenario's allowCrossProject, recorded
# by recorder, and returns what went otherwise than it says, [] for nothing.
static func run_scenario(suite: String, sc: Dictionary, r: StorycreepRuntime, recorder: Recorder) -> Array:
	var failures := []
	var steps: Array = sc.steps
	# The registered functions keep the array, and append to it.
	var calls := []
	for i in steps.size():
		var st: Dictionary = steps[i]
		var where := "%s: %s: step %d (%s)" % [suite, sc.note, i + 1, st.input.call]
		recorder.take()
		var loaded := {}
		calls.clear()
		var problem := call_of(r, st.input, loaded, calls)
		if problem != "":
			failures.append("%s: %s" % [where, problem])
			break
		if loaded.is_empty() == st.has("loaded"):
			failures.append("%s: a load_state step has loaded, and no other" % where)
		elif not loaded.is_empty() and JSON.stringify(loaded, "", true) != JSON.stringify(st.loaded, "", true):
			failures.append("%s: loaded %s; want %s" % [where, JSON.stringify(loaded, "", true),
				JSON.stringify(st.loaded, "", true)])
		var events := recorder.take()
		if not same_events(events, st.events):
			failures.append("%s: events %s; want %s" % [where, JSON.stringify(events), JSON.stringify(st.events)])
		if not same_calls(calls, st.get("calls", [])):
			failures.append("%s: calls %s; want %s" % [where, JSON.stringify(calls), JSON.stringify(st.get("calls", []))])
		var view := view_of(r)
		if JSON.stringify(view, "", true) != JSON.stringify(st.view, "", true):
			failures.append("%s: view %s; want %s" % [where, JSON.stringify(view, "", true),
				JSON.stringify(st.view, "", true)])
		if st.has("state"):
			var difference := state_difference(r, r.save_state(), st.state)
			if difference != "":
				failures.append("%s: state: %s" % [where, difference])
	return failures


# call_of makes the input's call of r, its values typed by their
# declarations, and returns why it could not, or "", setting loaded, of a
# load_state, to what it could not keep of its state, as a step writes it.
# What a register_function registers appends each of its calls to calls.
static func call_of(r: StorycreepRuntime, input: Dictionary, loaded: Dictionary = {}, calls: Array = []) -> String:
	var board := String(input.get("board", ""))
	var node := String(input.get("node", ""))
	match input.call:
		"start":
			r.start(board, node)
		"goto":
			r.goto(board, node)
		"reset":
			r.reset()
		"choose":
			r.choose(input.choice)
		"advance":
			r.advance()
		"set_variable":
			var d := r._project.get_variable_def(input.variable)
			if d.is_empty():
				return "set_variable of %s, which is no variable" % input.variable
			r.set_variable(input.variable, typed(input.value, d.type))
		"set_attribute":
			var def := definition(r, input.component, input.attribute)
			if def.is_empty():
				return "set_attribute of %s of %s, which is no attribute" % [input.attribute, input.component]
			r.set_attribute(input.component, input.attribute, typed(input.value, def.type))
		"register_function":
			r.register_function(input.function, callable_of(input, calls))
		"load_state":
			var result := r.load_state(input.state)
			if not result.ok:
				return "load_state refused the state: %s" % result.error
			loaded.merge({"dropped": Array(result.dropped), "defaulted": Array(result.defaulted),
				"retyped": Array(result.retyped)})
			if result.cursor_fallback != "":
				loaded.cursor = result.cursor_fallback
		_:
			return "%s is no call" % input.call
	return ""


# callable_of returns the function that input, a register_function's,
# registers: one that appends its call to calls, as {"function", "args": its
# arguments' values}, and returns the input's result, typed by its type, or
# nothing where it has none.
static func callable_of(input: Dictionary, calls: Array) -> Callable:
	var name: String = input.function
	var result = typed(input.result.value, input.result.type) if input.has("result") else null
	# As many arguments as a function of the suite's has, null for one that
	# the call does not give, which no value of the language is.
	return func(a = null, b = null):
		calls.append({"function": name, "args": [a, b].filter(func(v): return v != null)})
		return result


# same_calls reports whether got, as callable_of records them, are want, a
# step's: calls of the same functions in the same order, each with arguments
# of the same types and values.
static func same_calls(got: Array, want: Array) -> bool:
	if got.size() != want.size():
		return false
	for i in got.size():
		var args: Array = got[i].args
		if got[i].function != want[i].function or args.size() != want[i].args.size():
			return false
		for k in args.size():
			var w: Dictionary = want[i].args[k]
			if TYPES.get(typeof(args[k]), "") != w.type or not same_value(args[k], typed(w.value, w.type)):
				return false
	return true


# definition returns the attribute definition of the attribute of the
# component, each by its ID, or {}.
static func definition(r: StorycreepRuntime, component: String, attribute: String) -> Dictionary:
	var c = r._project._components.by_id.get(component)
	if c == null:
		return {}
	return r._project._component_types.definitions[c.componentTypeId].get(attribute, {})


# same_events reports whether got, as a Recorder records them, are want, a
# step's: the same kinds in the same order, each with the same fields, a
# signal's value compared by its type and the value that the type reads, so
# that 2 and 2.0 are one float.
static func same_events(got: Array, want: Array) -> bool:
	if got.size() != want.size():
		return false
	for i in got.size():
		var g: Dictionary = got[i].duplicate()
		var w: Dictionary = want[i].duplicate()
		var gv = g.get("value")
		var wv = w.get("value")
		g.erase("value")
		w.erase("value")
		if JSON.stringify(g, "", true) != JSON.stringify(w, "", true):
			return false
		if (gv == null) != (wv == null):
			return false
		if gv != null and (TYPES.get(typeof(gv), "") != wv.type or not same_value(gv, typed(wv.value, wv.type))):
			return false
	return true


# view_of returns the view of r's flow, as a scenario writes it.
static func view_of(r: StorycreepRuntime) -> Dictionary:
	var view := {"canAdvance": r.can_advance(), "choices": [], "halted": r.is_halted(), "text": ""}
	for c in r.get_choices():
		view.choices.append({"id": c.id, "text": c.text()})
	var n := r.current_node()
	if n != null:
		view.node = n.id
		view.phase = r.ENDED if r.is_finished() else r.AWAITING_CHOICE
		view.text = n.text()
	return view


# state_difference returns why got, a save state of r's snapshot, is not
# want, a step's, or "": each key, and each value compared as its
# declaration types it.
static func state_difference(r: StorycreepRuntime, got: Dictionary, want: Dictionary) -> String:
	for key in ["stateVersion", "projectId", "schemaVersion", "snapshotId", "snapshotVersion"]:
		var g = got.get(key)
		var w = want.get(key)
		if typeof(w) == TYPE_FLOAT:
			w = int(w)
		if g != w:
			return "%s is %s; want %s" % [key, g, w]
	if JSON.stringify(got.get("cursor"), "", true) != JSON.stringify(want.get("cursor"), "", true):
		return "the cursor is %s; want %s" % [JSON.stringify(got.get("cursor")), JSON.stringify(want.get("cursor"))]
	var visits := {}
	for id in want.visits:
		visits[id] = int(want.visits[id])
	if JSON.stringify(got.visits, "", true) != JSON.stringify(visits, "", true):
		return "the visits are %s; want %s" % [JSON.stringify(got.visits), JSON.stringify(visits)]
	if _sorted(got.variables.keys()) != _sorted(want.variables.keys()):
		return "the variables differ"
	for id in want.variables:
		var type: String = r._project.get_variable_def(id).type
		if not same_value(got.variables[id], typed(want.variables[id], type)):
			return "the variable %s is %s; want %s" % [id, got.variables[id], want.variables[id]]
	if _sorted(got.attributes.keys()) != _sorted(want.attributes.keys()):
		return "the attributes' components differ"
	for c in want.attributes:
		if _sorted(got.attributes[c].keys()) != _sorted(want.attributes[c].keys()):
			return "the attributes of %s differ" % c
		for a in want.attributes[c]:
			var type: String = definition(r, c, a).type
			var w = typed(want.attributes[c][a], "string" if type == "enum" else type)
			if not same_value(got.attributes[c][a], w):
				return "%s of %s is %s; want %s" % [a, c, got.attributes[c][a], w]
	return ""


static func _sorted(keys: Array) -> Array:
	var out := keys.duplicate()
	out.sort()
	return out
