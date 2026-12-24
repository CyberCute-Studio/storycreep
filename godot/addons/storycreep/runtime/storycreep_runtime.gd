class_name StorycreepRuntime
extends Node

## The node that runs a Storycreep project's narrative in a game (PRD §8.4.2,
## FR-GODOT-06, plan notes N109 and N110): load_project loads a snapshot, as
## StorycreepProject.load does, and the flow runs its boards as §5.8.5 says,
## which the Go reference runtime, server/internal/flow, and play mode run
## too, scenario for scenario of the conformance suite, schema/conformance.
##
## start() puts the flow at a node, where it comes to rest awaiting a choice,
## which choose() takes, or advance() where one connection without a
## condition leaves the node, or ended, at an ending, a dead end, or a node
## whose choices' conditions all failed. Each call runs to its end before it
## returns, emitting its signals in order (§8.4.3), so that between two calls
## the flow is at rest: before it starts, awaiting a choice, or ended. A call
## that a handler of a signal makes while another call runs, from its start
## to its end, one that it refuses or that fails among them, as a game's
## start() in its flow_ended handler, or advance() in node_ready's, runs once
## that call has ended, before it returns, in the order made, as if the game
## made it next, each once the one before it has ended, however many there
## are: start(), reset(), choose(), advance(), goto(), load_project(), which
## then returns ERR_BUSY, and load_state(), whose result is filled in as it
## runs. One that a handler makes of a signal that set_variable(),
## set_attribute(), get_variable(), or get_attribute() emits while no call
## runs runs at once, once that one has done what it does. save_state() made
## so before the flow has come to rest returns the state before the call, at
## rest, without what the call has changed so far, a value that a handler
## set meanwhile among it. A
## branch never awaits a choice, and a jumper is never the current node: the
## flow passes through both. Each node's scripts and each condition are
## evaluated from their ASTs (evaluator.gd), which no step parses (FR-GODOT-06
## AC4).
##
## The runtime reads a board's file the first time that the flow needs the
## board, as StorycreepProject.get_board reads it: a board whose file does not
## load is reported with its error, as runtime_error carries it, and the flow
## then does as at a jumper without a target: a connection to it is not
## taken, and the flow ends at the node that the connection leaves, as a dead
## end, and a start(), goto(), or reset() of it moves the flow nowhere. A node
## named without its board is found among the boards read so far, and then
## among the others, in the order of the manifest's boards index: a game that
## passes the board, as the conformance suite's scenarios need not, reads its
## file alone. A board on the way whose file does not load is reported, and
## the call moves the flow nowhere.
##
## A runtime error is reported with runtime_error, of a code of ERROR_CODES,
## a message, and its context, each time that it happens, and the runtime
## goes on with the error's fallback, which the addon's README lists of each
## code (FR-GODOT-08, plan note N111). In strict mode, the default of a debug
## build, a call that reports a runtime error runs to its end as it runs in
## non-strict mode, and then halts the flow: until start(), reset(), or a
## load_state() that loads its state, choose(), advance(), and goto() report
## flow_halted and do nothing. Reading and setting a variable or an attribute, and saving the
## state, still work. A load_project() that fails, and a call made before a
## project is loaded, leave no flow to halt. Each error is also printed, with
## push_error, in either mode, but once: the first time that its code is
## reported at its place (_print_once), so that a game that repeats a call
## each frame prints its error once, MAX_PRINTED errors at most.
##
## register_function() registers the game's function for a host function that
## the project declares (FR-EXPR-05), which an expression's call of it calls,
## and gets its value of.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Loader := preload("loader.gd")
const Reader := preload("reader.gd")
const Evaluator := preload("evaluator.gd")
const Semantics := preload("semantics.gd")
const Text := preload("text.gd")

## The runtime errors of the flow (§5.8.5, §5.8.7) and of the calls that read
## and set the state (§8.4.2), beside the evaluation's (evaluator.gd,
## semantics.gd) and the load's (loader.gd).
const UNKNOWN_NODE := "unknown_node"
const INVALID_CHOICE := "invalid_choice"
const CANNOT_ADVANCE := "cannot_advance"
const JUMPER_BROKEN := "jumper_broken"
const FLOW_LOOP := "flow_loop"
const FLOW_HALTED := "flow_halted"
const UNKNOWN_VARIABLE := "unknown_variable"
const UNKNOWN_ATTRIBUTE := "unknown_attribute"
const ATTRIBUTE_NOT_RUNTIME := "attribute_not_runtime"
const TYPE_MISMATCH := "type_mismatch"
const STATE_VERSION_UNSUPPORTED := "state_version_unsupported"
const FUNCTION_UNREGISTERED := "function_unregistered"
const FUNCTION_RESULT_INVALID := "function_result_invalid"

## Every code that runtime_error reports, which stay as they are, so that a
## game may match on them (FR-GODOT-08): the evaluation's, the flow's, a
## load's, and those of the calls that read and set the state (§5.8.7,
## §8.4.2, §8.5). The addon's README gives each one's fallback.
const ERROR_CODES := [
	Semantics.DIVISION_BY_ZERO, Semantics.INTEGER_OVERFLOW, Semantics.FLOAT_NOT_FINITE, Semantics.STRING_TOO_LONG,
	Semantics.CONVERSION_FAILED, Evaluator.STEP_BUDGET_EXCEEDED, FUNCTION_UNREGISTERED, FUNCTION_RESULT_INVALID,
	JUMPER_BROKEN, FLOW_LOOP, UNKNOWN_NODE, INVALID_CHOICE, CANNOT_ADVANCE, FLOW_HALTED,
	Loader.SCHEMA_UNSUPPORTED, Loader.AST_UNSUPPORTED, Loader.UNKNOWN_CONSTRUCT, Loader.SCHEMA_INVALID,
	Loader.FILE_UNREADABLE,
	UNKNOWN_VARIABLE, UNKNOWN_ATTRIBUTE, ATTRIBUTE_NOT_RUNTIME, TYPE_MISMATCH, STATE_VERSION_UNSUPPORTED,
]

## The most runtime errors that a runtime prints (_print_once): the error
## after them prints a notice that no more are printed instead, and then
## none is, though runtime_error still reports each.
const MAX_PRINTED := 100
## The most characters of an expression's source, on one line, that the
## message of its runtime error holds, followed by an ellipsis where the
## source is longer.
const MAX_SOURCE := 200

# What each runtime error of an evaluation is, and what the evaluation went
# on with (§5.8.3, §5.8.4, §5.8.6, §5.8.7), as its message says them.
const _EVALUATION_ERRORS := {
	Semantics.DIVISION_BY_ZERO: ["a division by zero",
		"it gave its type's zero value, 0 or 0.0, and the evaluation went on"],
	Semantics.INTEGER_OVERFLOW: ["an int beyond ±(2^53 − 1)", "it gave 0, and the evaluation went on"],
	Semantics.FLOAT_NOT_FINITE: ["a float that is infinite or not a number", "it gave 0.0, and the evaluation went on"],
	Semantics.STRING_TOO_LONG: ["a string longer than 4,096 characters", "it gave \"\", and the evaluation went on"],
	Semantics.CONVERSION_FAILED: ["a string that does not convert to a number",
		"it gave 0, or 0.0 of to_float(), and the evaluation went on"],
	Evaluator.STEP_BUDGET_EXCEEDED: ["more than 10,000 evaluation steps", "the evaluation stopped there: a "
		+ "condition is false, and the statement of a script that the step is in, and those after it, have no effect"],
	FUNCTION_UNREGISTERED: ["a call of a host function that the game registered nothing for",
		"it gave its type's zero value, and the evaluation went on"],
	FUNCTION_RESULT_INVALID: ["a call of a host function that gave no value of its type",
		"it gave its type's zero value, and the evaluation went on"],
}
# What a function_result_invalid of a script's statement is, whose value is
# dropped: the call of a callable that does not take the arguments.
const _ARGUMENTS_NOT_TAKEN := ["a call of a host function whose callable does not take the call's arguments",
	"it called nothing, and the evaluation went on"]
# The signal of the object that calls the callable of a statement's call
# (_takes).
const _CALLED := "called"
# The zero value of each type that a host function gives.
const _ZEROS := {"bool": false, "int": 0, "float": 0.0, "string": ""}
# The name of each field of an expression, as a message says it.
const _FIELDS := {"onEnter": "on-enter script", "onExit": "on-exit script", "onTraverse": "on-traverse script",
	"condition": "condition"}
# The code points of the line breaks other than LF that an expression's
# message writes as an LF, once it has written each CRLF as one, before it
# writes each LF as "; ": CR, VT, FF, NEL, LINE SEPARATOR, and PARAGRAPH
# SEPARATOR.
const _BREAKS := [0x0d, 0x0b, 0x0c, 0x85, 0x2028, 0x2029]
# The types of a save state's values, as its schema takes them: a boolean, a
# number, or a string.
const _SCALARS := [TYPE_BOOL, TYPE_INT, TYPE_FLOAT, TYPE_STRING]

## The reasons of flow_ended (§5.8.5).
const ENDING := "ending"
const DEAD_END := "dead_end"
const NO_CHOICES := "no_choices"

## The phases of the flow at rest, as a save state's cursor names them (§8.5).
const AWAITING_CHOICE := "awaiting_choice"
const ENDED := "ended"

## The most branches that the flow passes through in one call (§5.8.5).
const MAX_PASSES := 100
## The version of the save state that save_state writes (§8.5).
const STATE_VERSION := 1

## Emitted when the flow enters node, after its visit count and before its
## on-enter. A jumper is never entered.
signal node_entered(node: StorycreepNode)
## Emitted when the flow comes to rest at node, after its on-enter: it awaits
## a choice there, or ends there, when node_exited and flow_ended follow. Its
## text and choices are final. A branch that the flow passes through has none.
signal node_ready(node: StorycreepNode)
## Emitted when the flow leaves the node node_id, after its on-exit.
signal node_exited(node_id: String)
## Emitted once at the end of a call whose choices, get_choices(), differ
## from those before the call, with them.
signal choices_changed(choices: Array)
## Emitted for each write that changes a variable's value: of a script, of
## set_variable, and of the defaults that a board's entry and reset() set,
## but not of the values that load_state sets, which emits state_loaded,
## though of a board's entry where it starts the flow instead of at the
## state's cursor. board_id is "" for a global variable.
signal variable_changed(variable_id: String, key: String, board_id: String, old_value, new_value)
## Emitted for each write that changes a runtime attribute's value, as
## variable_changed is: attribute is the attribute definition's ID.
signal attribute_changed(component_id: String, attribute: String, old_value, new_value)
## Emitted when a script calls signal(name) or signal(name, value): value is
## null of the first.
signal narrative_signal(name: String, value)
## Emitted when the flow ends, after the on-exit of the node that it ended
## at: reason is ending, dead_end, or no_choices.
signal flow_ended(reason: String)
## Reported of a problem as the runtime runs (§5.8.7, §8.4.3): its code, as
## division_by_zero, a message, in English, and its context. An evaluation's
## names the "board" and the "node" of the expression, the ID of the entity
## whose expression it is, "at", a node, a connection, or a branch's output,
## the expression's field, "field", onEnter, onExit, onTraverse, or
## condition, and its source, "expression", and, of a host function's call,
## its "function", with the "value" that it gave where that is not of its
## type, but none of a statement's call, whose value is dropped; a
## jumper_broken's and a flow_loop's name the jumper or the branch as "at"; a
## call's own name what it was given; and a board's file that does not load is
## reported with its error, as StorycreepProject.get_board gives it. A load
## that fails reports exactly one, with the context that
## StorycreepProject.load gives its error, and loads nothing (§7.9). The code
## is one of ERROR_CODES. It is emitted each time that the error happens, and
## printed the first time alone, of MAX_PRINTED errors at most.
signal runtime_error(code: String, message: String, context: Dictionary)
## Emitted after each load_state, with what it returns.
signal state_loaded(result: StorycreepStateResult)

## Whether a call that reports a runtime error halts the flow (FR-GODOT-08),
## by default in a debug build, which is the one difference that the runtime
## makes between builds (FR-GODOT-05).
var strict_mode: bool = OS.is_debug_build()
## Whether load_state loads a state saved against a snapshot of another
## project, by its entities' IDs, rather than refuse it (§8.5): of a project
## duplicated from the one that saved it, whose entities have new IDs, it
## keeps no value; false unless set.
var allow_cross_project := false

var _project: StorycreepProject = null
var _evaluator = null
# What the game registered for the host functions, by their names, which is
# no state of the flow, and which no load, reset, or state changes.
var _callables := {}
# The state: the variables' values by ID, the runtime attributes' by
# component ID and then by definition ID, and the visit counts by node ID.
var _values := {}
var _attributes := {}
var _visits := {}
# Where the flow is: the current node, "" before the flow starts, its phase,
# AWAITING_CHOICE or ENDED at rest, "" between two nodes within a call, and
# its choices, the connections whose conditions held when the flow arrived
# at it, by their IDs in _held, and why each other was hidden, by its ID.
var _current := ""
var _phase := ""
var _choices: Array = []
var _held := {}
var _reasons := {}
var _halted := false
# What a call that runs has done: whether it reported a runtime error, how
# many branches it passed through, and the IDs of the choices before it.
var _errored := false
var _passes := 0
var _before := PackedStringArray()
# Whether a call runs, from its start to its end, as start() between _begin
# and _end, and whether the flow has come to rest in it; the calls that the
# handlers of its signals made meanwhile, which run once it has ended; and
# whether they run, in the loop of _run_queued that runs each in turn.
var _running := false
var _at_rest := true
var _queued: Array[Callable] = []
var _draining := false
# The state before the call that runs, which save_state writes until the
# flow has come to rest: the dictionaries of the values and the visit counts
# that the call began with, which reset() and load_state() replace rather
# than change, the value of each entry that the call changed in them before
# its first change, by ID, an attribute's by its component's ID and then by
# its definition's, a visit count of none as 0, and where the flow was.
var _was_values := {}
var _was_attributes := {}
var _was_visits := {}
var _undo_values := {}
var _undo_attributes := {}
var _undo_visits := {}
var _was_current := ""
var _was_phase := ""
# What an expression that the evaluator evaluates is of, for its runtime
# errors' context: its board, its node, its entity, its field, and its
# source; and the codes that its evaluation reported.
var _context := {}
var _reported := PackedStringArray()
# The boards that the flow has read, by ID, each {"nodes": its nodes by ID,
# "ports": by node ID, each port's connections in their order, "reset": the
# IDs of its variables reset on its entry}, the board of each of their nodes
# by node ID, and the speakers by component ID.
var _indexes := {}
var _boards_of := {}
var _speakers := {}
# The runtime errors that the runtime has printed, by their places
# (_place), for its whole life, and the notice that it prints no more.
var _printed := {}


func _init() -> void:
	_evaluator = Evaluator.new(self)


## Loads the snapshot in the directory path, as StorycreepProject.load does,
## and returns OK, with every variable and runtime attribute at its value in
## the snapshot, no node visited, and the flow not started; or, where it does
## not load, reports why with runtime_error, once, holds no project, and
## returns ERR_FILE_UNRECOGNIZED for a snapshot of a version that the runtime
## does not read (schema_unsupported, ast_unsupported, FR-SYNC-07 AC3,
## FR-EXPR-04 AC4), ERR_FILE_CANT_READ for a file that is not there or cannot
## be read (file_unreadable), and else ERR_INVALID_DATA (schema_invalid,
## unknown_construct). Whatever it returns, the project loaded before, and the
## flow and state of it, are gone, and choices_changed then carries the
## choices, none, where the flow awaited one. Called by a handler of a signal
## while another call runs, it returns ERR_BUSY, and loads the project once
## that call has ended.
func load_project(path: String = "res://storycreep/") -> Error:
	if _running:
		_queued.append(load_project.bind(path))
		return ERR_BUSY
	var dropped := not _choices.is_empty()
	var error := {}
	var project := StorycreepProject._load(path, error, _reader())
	_clear()
	_project = project
	# The call's signals follow, whose handlers' calls run once it has ended.
	_running = true
	var result: Error = OK
	if project != null:
		_defaults(false)
	else:
		var code := String(error.code)
		_report(code, error.message, error.context)
		if code == Loader.SCHEMA_UNSUPPORTED or code == Loader.AST_UNSUPPORTED:
			result = ERR_FILE_UNRECOGNIZED
		elif code == Loader.FILE_UNREADABLE:
			result = ERR_FILE_CANT_READ
		else:
			result = ERR_INVALID_DATA
	if dropped:
		choices_changed.emit(get_choices())
	_run_queued()
	return result


## Starts the flow at the node of the board, each by its ID, the board by its
## slug too: at the board's entry node when node is "", and at the project's
## entry when both are "", at a jumper's target when the node is a jumper,
## wherever the flow was, without the on-exit of the node that was current,
## as a board's entry, which resets its variables that are reset on entry
## (§5.8.5). A board or a node that the snapshot does not have, or a node of
## another board than the one named, reports unknown_node, and a jumper
## without a target jumper_broken, and neither moves the flow. It clears a
## halt.
func start(board: String = "", node: String = "") -> void:
	if _running:
		_queued.append(start.bind(board, node))
		return
	if not _begin(true):
		return
	var id := _resolve(board, node)
	if id != "":
		_settle(id, true)
	_end()


## Sets every variable and runtime attribute to its value in the snapshot,
## clears every visit count, and starts the flow at the project's entry, as
## start() does, once it has resolved the entry, so that one that start()
## would not move to changes nothing (§5.8.5). It clears a halt.
func reset() -> void:
	if _running:
		_queued.append(reset)
		return
	if not _begin(true):
		return
	var id := _resolve("", "")
	if id != "":
		_defaults(true)
		_visits = {}
		_rest("", "")
		_settle(id, true)
	_end()


## Returns the node that the flow is at, which it awaits a choice at or ended
## at, or null before it starts.
func current_node() -> StorycreepNode:
	return null if _current == "" else _node_object(_current)


## Returns the choices that the flow awaits, in their order, or none while it
## awaits none: the connections that leave the current node whose conditions
## held when the flow arrived at it, or when load_state loaded the state. A
## value set since changes none of them (§5.8.5).
func get_choices() -> Array[StorycreepChoice]:
	var out: Array[StorycreepChoice] = []
	for c in _choices:
		out.append(_choice_object(c, ""))
	return out


## Returns every connection that leaves the node that the flow awaits a
## choice at, in their order, the hidden ones among them, unavailable, with
## why (§8.4.4, FR-GODOT-06 AC3): the condition that failed when the flow
## arrived at the node, and the runtime error that it reported, if any. It
## does so in every build.
func get_choices_debug() -> Array[StorycreepChoice]:
	var out: Array[StorycreepChoice] = []
	if _phase != AWAITING_CHOICE:
		return out
	for c in _out_of(_current):
		out.append(_choice_object(c, "" if _held.has(c.id) else String(_reasons.get(c.id, ""))))
	return out


## Takes the choice whose connection's ID is choice_id: the current node's
## on-exit, then the connection's on-traverse, then the flow arrives at its
## node (§5.8.5). One that is not among the current choices, or any while the
## flow awaits none, reports invalid_choice and moves nothing.
func choose(choice_id: String) -> void:
	if _running:
		_queued.append(choose.bind(choice_id))
		return
	if not _begin(false):
		return
	var chosen = null
	if _phase == AWAITING_CHOICE and _held.has(choice_id):
		for c in _choices:
			if c.id == choice_id:
				chosen = c
	if chosen == null:
		_fail(INVALID_CHOICE, "", "%s is not one of the current choices" % choice_id, {"choice": choice_id})
	else:
		_leave(chosen)
	_end()


## Reports whether the flow awaits a choice at a node that one connection
## leaves, without a condition, which advance() takes.
func can_advance() -> bool:
	if _phase != AWAITING_CHOICE:
		return false
	var out := _out_of(_current)
	return out.size() == 1 and not out[0].has("condition")


## Takes the one connection that leaves the current node, as choose() takes
## a choice, or reports cannot_advance and moves nothing when can_advance()
## is false.
func advance() -> void:
	if _running:
		_queued.append(advance)
		return
	if not _begin(false):
		return
	if not can_advance():
		_fail(CANNOT_ADVANCE, "", "the flow cannot advance: it awaits no choice of one connection without a "
				+ "condition", {})
	else:
		_leave(_out_of(_current)[0])
	_end()


## Moves the flow to the node of the board, as start() does, but that it
## leaves the current node first, running its on-exit, but for one that the
## flow ended at, which it left already, and runs no connection's on-traverse
## (§5.8.5). A node that start() would not move to moves the flow nowhere,
## without the on-exit.
func goto(board: String, node: String) -> void:
	if _running:
		_queued.append(goto.bind(board, node))
		return
	if not _begin(false):
		return
	var id := _resolve(board, node)
	if id != "":
		if _current != "" and _phase == AWAITING_CHOICE:
			_exit()
		_settle(id, true)
	_end()


## Reports whether the flow ended, at an ending, a dead end, or a node whose
## choices all failed.
func is_finished() -> bool:
	return _phase == ENDED


## Reports whether strict mode halted the flow, which start(), reset(), and a
## load_state() that loads its state clear.
func is_halted() -> bool:
	return _halted


## Returns the value of a variable, addressed as §8.4.2 says: key_or_id is a
## variable's ID, as var_…, with board "", or the key of a global variable,
## with board "", or the key of a variable of the board whose ID or slug is
## board, never of another scope. One that matches nothing reports
## unknown_variable and returns null.
func get_variable(key_or_id: String, board: String = "") -> Variant:
	var d := _variable(key_or_id, board)
	return null if d.is_empty() else _values.get(d.id)


## Sets a variable, addressed as get_variable addresses it, to value, of its
## type: an int for an int, which a whole float within ±(2^53 − 1) is too, a
## float or an int for a float, a bool, or a string of at most 4,096 code
## points without a NUL (§5.8.9). It reports unknown_variable of one that
## matches nothing, and type_mismatch of a value of another type, and then
## writes nothing. The choices of the current node stay as they are
## (§5.8.5).
func set_variable(key_or_id: String, value: Variant, board: String = "") -> void:
	var d := _variable(key_or_id, board)
	if d.is_empty():
		return
	var typed := _typed(value, d.type, [])
	if typed.is_empty():
		_api_error(TYPE_MISMATCH, "%s is no value of the variable %s, a %s" % [_shown(value), d.key, d.type],
				{"variable": d.id, "value": value})
		return
	_write_variable(d.id, typed[0])


## Registers callable for the host function name that the project declares
## (FR-EXPR-05), instead of what was registered for it, or nothing, for an
## empty callable, Callable(). Each call of the function that an expression
## evaluates calls it, with the values of the call's arguments, each of its
## parameter's type, a bool, an int, a float, or a String, and gets the value
## that it returns, of the function's type, which is read as set_variable
## reads one: a whole float for an int, and an int for a float, too. A call of a
## function of which nothing is registered, or whose object was freed,
## reports function_unregistered, and one whose value is of another type, as
## the null of a callable that returns nothing, or does not take the
## arguments, reports function_result_invalid, and each then gives the zero
## value of the function's type: false, 0, 0.0, or "". A script's statement
## that is such a call drops the value, whatever it is, so that a function
## that is only called so may return nothing, and reports
## function_result_invalid only of a callable that does not take the
## arguments, which it does not call.
##
## What it registers stays, whatever load_project(), reset(), and load_state()
## do, so register the functions before start(), and before load_project() if
## need be: a name that the loaded project does not declare is never called.
## StorycreepProject.list_functions() lists those that it does. The function
## runs within the call that moves the flow, so it must return at once: one
## that awaits returns no value. A call that it makes of start(), choose(),
## and the others that move the flow runs once that call has ended, as one of
## a signal's handler does. The choices of the current node stay as they are
## (§5.8.5).
func register_function(name: String, callable: Callable) -> void:
	if callable.is_null():
		_callables.erase(name)
	else:
		_callables[name] = callable


## Returns the value of a component's attribute: component is the component's
## ID or key, and attribute the attribute definition's ID or key. A runtime
## attribute's value is the flow's, and a static one's that of the snapshot.
## One that matches nothing reports unknown_attribute and returns null.
## Code that must survive a rename passes IDs (§8.4.2).
func get_attribute(component: String, attribute: String) -> Variant:
	var found := _attribute(component, attribute)
	if found.is_empty():
		return null
	var c: Dictionary = found.component
	var def: Dictionary = found.definition
	if def.runtime:
		return _attributes[c.id][def.id]
	return c.attributes[def.id]


## Sets a runtime attribute, addressed as get_attribute addresses it, to
## value, of its type, an enum's one of its options, as set_variable sets a
## variable. It reports unknown_attribute of one that matches nothing,
## attribute_not_runtime of a static one, and type_mismatch of a value of
## another type, and then writes nothing.
func set_attribute(component: String, attribute: String, value: Variant) -> void:
	var found := _attribute(component, attribute)
	if found.is_empty():
		return
	var c: Dictionary = found.component
	var def: Dictionary = found.definition
	if not def.runtime:
		_api_error(ATTRIBUTE_NOT_RUNTIME, "%s of %s is not a runtime attribute, which the flow does not change"
				% [def.key, c.key], {"component": c.id, "attribute": def.id})
		return
	var typed := _typed(value, def.type, def.get("options", []))
	if typed.is_empty():
		_api_error(TYPE_MISMATCH, "%s is no value of %s of %s, a %s" % [_shown(value), def.key, c.key, def.type],
				{"component": c.id, "attribute": def.id, "value": value})
		return
	_write_attribute(c.id, def.id, typed[0])


## Returns how many times the flow has entered the node whose ID is node_id,
## 0 for none.
func visits(node_id: String) -> int:
	return _visits.get(node_id, 0)


## Returns the state as a save state (§8.5), a Dictionary that JSON holds as
## it is: its stateVersion, the snapshot's projectId, its release's
## snapshotId and snapshotVersion, or neither of the working draft, its
## schemaVersion, the cursor, unless the flow has not started, the value of
## every variable and of every component's runtime attribute, by ID, and the
## visit count of every node that the flow has entered. Neither a halt nor
## the current choices are part of it: load_state builds the choices again.
## It returns {} while no project is loaded.
##
## It writes the flow at rest, which load_state loads: called by a handler of
## a signal of a call before the flow has come to rest in it, as node_entered's
## handler, or node_ready's at a node that the flow ends at, it returns the
## state before the call, without what the call has changed so far, a value
## that a handler set meanwhile, with set_variable or set_attribute, among
## it; and once the flow is at rest, as in node_ready's handler at a node
## that awaits a choice, or in flow_ended's, the state that the call leaves,
## with such a value.
func save_state() -> Dictionary:
	if _project == null:
		return {}
	var before: bool = _running and not _at_rest
	var values: Dictionary = (_was_values if before else _values).duplicate()
	var visits: Dictionary = (_was_visits if before else _visits).duplicate()
	var attributes := {}
	var of_components: Dictionary = _was_attributes if before else _attributes
	for c in of_components:
		attributes[c] = of_components[c].duplicate()
	var current: String = _was_current if before else _current
	var phase: String = _was_phase if before else _phase
	if before:
		values.merge(_undo_values, true)
		for c in _undo_attributes:
			attributes[c].merge(_undo_attributes[c], true)
		for id in _undo_visits:
			if _undo_visits[id] == 0:
				visits.erase(id)
			else:
				visits[id] = _undo_visits[id]
	var m: Dictionary = _project._manifest
	var state := {"stateVersion": STATE_VERSION, "projectId": m.project.id, "schemaVersion": m.schemaVersion,
		"variables": values, "attributes": attributes, "visits": visits}
	# Each key a String, as JSON reads one back, which Godot's state.key = v
	# would make a StringName.
	if m.snapshot.channel == "release":
		state["snapshotId"] = m.snapshot.id
		state["snapshotVersion"] = m.snapshot.version
	if current != "":
		state["cursor"] = {"boardId": _boards_of[current], "nodeId": current, "phase": phase}
	return state


## Sets the state to state, a save state of the project (§8.5, FR-GODOT-07),
## as save_state returns it, or as JSON reads it back, with every number a
## float, which its declaration types (§5.8.9), saved against the loaded
## snapshot or another of its project, a release or a draft: the values, the
## visit counts, and the cursor, without the on-exit of the node that was
## current, as no board's entry, and without the visit count, node_entered,
## or the on-enter of the cursor's node, whose choices it builds again where
## the cursor awaits one, from the conditions as they hold of the state, and
## which it does not end where none holds (§5.8.5). It clears a halt, and
## returns, and emits with state_loaded, what it did.
##
## What the snapshot has changed since the state was saved, it reads by
## §8.5's rules, and lists in the result (StorycreepStateResult): each value
## of a variable or a runtime attribute of the snapshot that the state holds,
## and that its declaration reads, an int for a float and 2.0 for an int
## among them, is the state's; each other is the snapshot's, defaulted where
## the state holds none of it, and retyped where its declaration does not read
## the state's; a value of the state that the snapshot has no variable or
## runtime attribute of, and a visit count of a node that it does not have,
## or of a jumper, are dropped; and a cursor where the flow can no longer
## rest, at a node that is not of its board, at a jumper, or awaiting a
## choice at a branch, an ending, or an element that no connection leaves,
## gives way to a start, a board's entry, as start() makes, once the values
## and the visit counts are set, at its board's entry node, or else at the
## project's entry, or else at no node. A state of the snapshot itself is
## read by the same rules, and so loses nothing.
##
## To find the nodes of the visit counts of a state saved against another
## snapshot than the loaded release, it reads the files of the boards that
## the flow has not read, in the order of the boards index, until it has
## found them all, without keeping the boards that it reads so: a node that
## it finds on none is dropped, unless a board's file does not load, which
## may hold it, when its count is kept. A state of the loaded release has
## the nodes of its visit counts, which it does not look for.
##
## It refuses, changing nothing, a state of another stateVersion, a newer one
## of which it reports as state_version_unsupported, which halts the flow in
## strict mode, as every runtime error of a loaded project does, a state of
## another project, unless allow_cross_project is set, and one that is no
## save state: without a schemaVersion, a whole number from 1, with
## variables, attributes, or visits that are no object, of a value that is no
## boolean, number, or string, as null, which the save-state schema takes
## none of, of a visit count that is not a whole number from 1 to 2^53 − 1,
## or of a cursor that is not a boardId, a nodeId, and a phase,
## awaiting_choice or ended, or that is on a board whose file does not load.
## Called by a handler of a signal while another call runs, it loads the
## state once that call has ended, and the result that it returns is filled
## in then.
##
## Godot's JSON does not keep every float of a state: JSON.stringify writes 14
## significant digits unless its full_precision is set, and JSON.parse_string
## reads some decimals of 17 digits as a double next to the one that they
## write; var_to_bytes() and FileAccess.store_var() keep every value.
func load_state(state: Dictionary) -> StorycreepStateResult:
	var result := StorycreepStateResult.new()
	if _running:
		result.error = "the state is loaded once the call that ran when load_state was called has ended"
		_queued.append(_load_state.bind(state, result))
		return result
	_load_state(state, result)
	return result


# _load_state loads state as load_state says, setting result to what it did,
# a call from its start, so that a handler of the runtime_error of a state
# that it refuses makes its calls once it has ended.
func _load_state(state: Dictionary, result: StorycreepStateResult) -> void:
	result.error = ""
	_running = true
	var read := _read_state(state, result)
	if not read.is_empty() and _begin(true):
		_values = read.values
		_attributes = read.attributes
		_visits = read.visits
		_rest("", "")
		var cursor: Dictionary = read.cursor
		var fallback: String = read.fallback
		if read.rests:
			_current = cursor.nodeId
			if cursor.phase == AWAITING_CHOICE:
				_hold(_out_of(_current))
			_phase = cursor.phase
		elif fallback == StorycreepStateResult.FALLBACK_BOARD or fallback == StorycreepStateResult.FALLBACK_PROJECT:
			var id := _resolve(cursor.boardId if fallback == StorycreepStateResult.FALLBACK_BOARD else "", "")
			if id != "":
				_settle(id, true)
		result.ok = true
		result.dropped = read.dropped
		result.defaulted = read.defaulted
		result.retyped = read.retyped
		result.cursor_fallback = fallback
		_end(true)
	# state_loaded is the call's last signal, after which the calls that the
	# handlers of its signals made run.
	state_loaded.emit(result)
	_run_queued()


## Returns what the loaded snapshot is: {"id": its snapshot ID, "version",
## each "" for the working draft, "channel": release or draft,
## "schema_version", "is_draft"}, or {} where no project is loaded.
func snapshot_info() -> Dictionary:
	if _project == null:
		return {}
	return {"id": _project.snapshot_id, "version": _project.version,
		"channel": "draft" if _project.is_draft else "release", "schema_version": _project.schema_version,
		"is_draft": _project.is_draft}


# _reader returns how load_project reads a snapshot: a new Reader, whose
# registry reads version 1 alone, or, in a test's runtime, the test's.
func _reader():
	return Reader.new()


# _clear drops the project, its state, its flow, and what the runtime read
# of its boards.
func _clear() -> void:
	_project = null
	_values = {}
	_attributes = {}
	_visits = {}
	_rest("", "")
	_halted = false
	_indexes = {}
	_boards_of = {}
	_speakers = {}


# _rest puts the flow at the node id, at rest in the phase, without choices,
# or before its start, of "".
func _rest(id: String, phase: String) -> void:
	_current = id
	_phase = phase
	_choices = []
	_held = {}
	_reasons = {}


# _defaults sets every variable and runtime attribute to its value in the
# snapshot, emitting variable_changed and attribute_changed of each value
# that it changes, where emit is set.
func _defaults(emit: bool) -> void:
	for id in _project._variables.by_id:
		var d: Dictionary = _project._variables.by_id[id]
		if emit:
			_write_variable(id, d.default)
		else:
			_values[id] = d.default
	for id in _project._components.by_id:
		var c: Dictionary = _project._components.by_id[id]
		var definitions: Dictionary = _project._component_types.definitions[c.componentTypeId]
		for def_id in definitions:
			if not definitions[def_id].runtime:
				continue
			if emit:
				_write_attribute(id, def_id, c.attributes[def_id])
			else:
				if not _attributes.has(id):
					_attributes[id] = {}
				_attributes[id][def_id] = c.attributes[def_id]


# _begin begins a call that moves the flow, of no project, which reports
# unknown_node, or after the halt that it clears, if clears is set, or that
# refuses it, which reports flow_halted, and returns whether the call goes
# on; _end ends it, as _begin does one that does not go on. It keeps the
# state as the call begins it, for save_state, without copying it.
func _begin(clears: bool) -> bool:
	_running = true
	if _project == null:
		_report(UNKNOWN_NODE, "no project is loaded: load_project loads one", {})
		_run_queued()
		return false
	_at_rest = false
	_was_values = _values
	_was_attributes = _attributes
	_was_visits = _visits
	_was_current = _current
	_was_phase = _phase
	_undo_values.clear()
	_undo_attributes.clear()
	_undo_visits.clear()
	_errored = false
	_passes = 0
	_context = {}
	_before = _choice_ids()
	if clears:
		_halted = false
	if _halted:
		_fail(FLOW_HALTED, "", "strict mode halted the flow at an earlier runtime error, and start(), reset(), "
				+ "or a load_state() that loads its state resumes it", {})
		_end()
		return false
	return true


# _end ends the call, at rest: in strict mode, a call that reported a runtime
# error halts the flow, and a call that changed the choices emits them; then
# the calls that the handlers of its signals made run, unless keep is set, as
# load_state's, which runs them once it has emitted state_loaded.
func _end(keep: bool = false) -> void:
	_at_rest = true
	if strict_mode and _errored:
		_halted = true
	if _choice_ids() != _before:
		choices_changed.emit(get_choices())
	if not keep:
		_run_queued()


# _run_queued ends the call that runs, and runs the calls that the handlers
# of its signals made, in the order made, each as the game would, once the
# one before it has ended: a call that is one of them leaves the next to
# the loop that runs it, so that however many there are, none runs within
# another.
func _run_queued() -> void:
	_running = false
	if _draining:
		return
	_draining = true
	while not _queued.is_empty():
		var next: Callable = _queued.pop_front()
		next.call()
	_draining = false


func _choice_ids() -> PackedStringArray:
	var ids := PackedStringArray()
	for c in _choices:
		ids.append(c.id)
	return ids


# _fail reports the runtime error code of the flow, of the entity at, or ""
# for the call's own, with its message and context.
func _fail(code: String, at: String, message: String, context: Dictionary) -> void:
	_errored = true
	if at != "":
		context.at = at
	_report(code, message, context)


# _api_error reports the runtime error code of a call that reads or sets the
# state, which, in strict mode, halts the flow of a loaded project, before
# the report, so that a call that a handler of it makes, as start(), runs
# after the halt.
func _api_error(code: String, message: String, context: Dictionary) -> void:
	if strict_mode and _project != null:
		_halted = true
	_report(code, message, context)


# _report reports the runtime error code, with its message and context: it
# prints it, if it is the first of its code at its place (_print_once), and
# emits runtime_error, each time. Every runtime error of the runtime is
# reported here.
func _report(code: String, message: String, context: Dictionary) -> void:
	_print_once(code, message, context)
	runtime_error.emit(code, message, context)


# _print_once prints the runtime error code, with its message, the first
# time that the runtime reports its code at its place, and never again, as
# FR-GODOT-08 asks: its place is what its context names, as the board,
# node, entity, and field of an expression, the jumper or the branch that the
# flow was at, the file that a load refused, or what a call was given, but
# for the value that type_mismatch refuses, or function_result_invalid got,
# so that a game that repeats a call each frame, with a value that does not
# fit or not, prints its error once. Beyond MAX_PRINTED errors, it prints a
# notice once, and then nothing.
func _print_once(code: String, message: String, context: Dictionary) -> void:
	if _printed.size() > MAX_PRINTED:
		return
	var place := _place(code, context)
	if _printed.has(place):
		return
	_printed[place] = true
	if _printed.size() > MAX_PRINTED:
		_print(("Storycreep: the runtime has printed %d runtime errors and prints no more; runtime_error still "
				+ "reports each") % MAX_PRINTED)
	else:
		_print("Storycreep: %s: %s" % [code, message])


# _print prints text as an error, as push_error does, to the Output panel,
# the debugger's Errors, and the game's log. A test's runtime records it.
func _print(text: String) -> void:
	push_error(text)


# _place returns the place of the runtime error code of context, as
# _print_once tells errors apart: its code and its context, without a value,
# each key with its value, in the order of the keys.
static func _place(code: String, context: Dictionary) -> String:
	var keys := context.keys()
	keys.erase("value")
	keys.sort()
	var pairs := []
	for k in keys:
		pairs.append([k, context[k]])
	return var_to_str([code, pairs])


# _resolve returns the node that a start or a goto of the board and the node
# moves the flow to, which is no jumper, or reports why it moves it to none
# and returns "".
func _resolve(board: String, node: String) -> String:
	var context := {"board": board, "node": node}
	if node != "":
		var b := ""
		if board != "":
			b = _project._board_id(board)
			if b == "":
				_fail(UNKNOWN_NODE, "", "%s is no board of the snapshot" % board, context)
				return ""
			var index = _index(b, "")
			if index == null:
				return ""
			if not index.nodes.has(node):
				_fail(UNKNOWN_NODE, "", "%s is no node of the board %s" % [node, b], context)
				return ""
		else:
			b = _board_of(node, context)
			if b == "":
				return ""
		return _destination(b, node)
	if board != "":
		var b := _project._board_id(board)
		if b == "":
			_fail(UNKNOWN_NODE, "", "%s is no board of the snapshot" % board, context)
			return ""
		var entry := String(_project._boards[b].get("entryNodeId", ""))
		if entry == "":
			_fail(UNKNOWN_NODE, "", "the board %s has no entry node" % b, context)
			return ""
		if _index(b, "") == null:
			return ""
		return _destination(b, entry)
	var e: Dictionary = _project._manifest.get("entry", {})
	if e.is_empty():
		_fail(UNKNOWN_NODE, "", "the project has no entry", context)
		return ""
	var index = _index(e.boardId, "")
	if index == null:
		return ""
	if not index.nodes.has(e.nodeId):
		_fail(UNKNOWN_NODE, "", "the project's entry, %s, is no node of its board %s" % [e.nodeId, e.boardId],
				{"board": e.boardId, "node": e.nodeId})
		return ""
	return _destination(e.boardId, e.nodeId)


# _board_of returns the ID of the board of the node, found among the boards
# read so far, and then among the others, in the order of the boards index,
# or reports unknown_node, or the error of a board that does not load on the
# way, and returns "".
func _board_of(node: String, context: Dictionary) -> String:
	if _boards_of.has(node):
		return _boards_of[node]
	for info in _project._manifest.boards:
		if _indexes.has(info.id):
			continue
		var index = _index(info.id, "")
		if index == null:
			return ""
		if index.nodes.has(node):
			return info.id
	_fail(UNKNOWN_NODE, "", "%s is no node of the snapshot" % node, context)
	return ""


# _index returns what the flow reads of the board whose ID is b, reading
# its file the first time, or reports the error of a file that does not load,
# of the entity at, if it is one's, and returns null.
func _index(b: String, at: String):
	if _indexes.has(b):
		return _indexes[b]
	var error := {}
	var board := _project.get_board(b, error)
	if board.is_empty():
		if error.is_empty():
			_fail(UNKNOWN_NODE, at, "%s is no board of the snapshot" % b, {"board": b})
		else:
			_fail(String(error.code), at, error.message, error.context)
		return null
	var nodes := {}
	var ports := {}
	for n in board.nodes:
		nodes[n.id] = n
		_boards_of[n.id] = b
		var p := {}
		if n.type == "element":
			p.out = []
		elif n.type == "branch":
			for o in n.outputs:
				p[o.id] = []
		ports[n.id] = p
	for c in board.connections:
		ports[c.from][c.fromPort].append(c)
	for id in ports:
		for port in ports[id]:
			ports[id][port].sort_custom(func(x, y): return x.order < y.order)
	var reset := []
	var scoped: Dictionary = _project._variables.scoped.get(b, {})
	for key in scoped:
		if scoped[key].get("resetOnEnter", false):
			reset.append(scoped[key].id)
	var index := {"nodes": nodes, "ports": ports, "reset": reset}
	_indexes[b] = index
	return index


# _node_of returns the node id of a board that the flow has read.
func _node_of(id: String) -> Dictionary:
	return _indexes[_boards_of[id]].nodes[id]


# _out_of returns the connections that leave the element id's out, in their
# order, or none of another node.
func _out_of(id: String) -> Array:
	return _indexes[_boards_of[id]].ports[id].get("out", [])


# _destination returns the node that the flow arrives at when it reaches the
# node id of the board b: id, or a jumper's target, or reports why it is
# none, of the jumper: jumper_broken of a jumper without a target, or of one
# to a jumper, unknown_node of one to a node that its board does not have,
# and the error of its board's file, where it does not load.
func _destination(b: String, id: String) -> String:
	var n: Dictionary = _indexes[b].nodes[id]
	if n.type != "jumper":
		return id
	if not n.has("target"):
		_fail(JUMPER_BROKEN, id, "the jumper %s has no target" % id, {"board": b, "node": id})
		return ""
	var target_board := String(n.target.boardId)
	var target := String(n.target.nodeId)
	var index = _index(target_board, id)
	if index == null:
		return ""
	var t = index.nodes.get(target)
	if t == null:
		_fail(UNKNOWN_NODE, id, "the jumper %s leads to %s, which is no node of its board %s"
				% [id, target, target_board], {"board": b, "node": id})
		return ""
	if t.type == "jumper":
		_fail(JUMPER_BROKEN, id, "the jumper %s leads to the jumper %s" % [id, target], {"board": b, "node": id})
		return ""
	return target


# _leave takes the connection c from the current node, which awaits a
# choice: when c leads nowhere, as to a jumper without a target, the flow
# ends at the node, as at a dead end, without its node_ready, which it
# emitted already; otherwise the node's on-exit, then c's on-traverse, then
# the flow arrives at c's node.
func _leave(c: Dictionary) -> void:
	var dest := _destination(_boards_of[_current], c.to)
	if dest == "":
		_finish(DEAD_END)
		return
	_exit()
	_traverse(c)
	_settle(dest, false)


# _exit leaves the current node, at which the flow then awaits no choice,
# and runs its on-exit and emits node_exited.
func _exit() -> void:
	var id := _current
	_rest(id, "")
	_run(id, id, "onExit", _node_of(id).get("onExit"))
	node_exited.emit(id)


# _traverse runs the on-traverse of c, the connection that the flow takes.
func _traverse(c: Dictionary) -> void:
	_run(c.id, c.from, "onTraverse", c.get("onTraverse"))


# _settle has the flow arrive at the node id, which is no jumper, as a
# board's entry when entry is set or the node's board is not the current
# node's, and go on through each branch that it passes until it is at rest.
# A branch whose connection leads nowhere ends the flow at the branch, as a
# dead end, and one that the flow would leave once it has left MAX_PASSES
# branches in the call ends it there with flow_loop, once its connection's
# destination is resolved (§5.8.5).
func _settle(id: String, entry: bool) -> void:
	while true:
		var next = _arrive(id, entry)
		if next == null:
			return
		var dest := _destination(_boards_of[_current], next.to)
		if dest == "":
			_end_flow(DEAD_END)
			return
		if _passes >= MAX_PASSES:
			_fail(FLOW_LOOP, _current, "the flow passed through %d branches in one call" % MAX_PASSES,
					{"board": _boards_of[_current], "node": _current})
			_end_flow(DEAD_END)
			return
		_passes += 1
		_exit()
		_traverse(next)
		id = dest
		entry = false


# _arrive has the flow enter the node id (§5.8.5): its board's entry, when it
# is one, which resets its variables reset on entry, then its visit count,
# node_entered, and its on-enter; then an element's choices, at which it
# awaits a choice, or ends; or a branch's output, of which it returns the
# connection that the flow passes on by, or null where it ends there.
func _arrive(id: String, entry: bool):
	var b: String = _boards_of[id]
	if entry or _current == "" or _boards_of[_current] != b:
		for v in _indexes[b].reset:
			_write_variable(v, _project._variables.by_id[v].default)
	_rest(id, "")
	var count: int = _visits.get(id, 0)
	if count < Semantics.MAX_INT:
		if is_same(_visits, _was_visits) and not _undo_visits.has(id):
			_undo_visits[id] = count
		_visits[id] = count + 1
	node_entered.emit(_node_object(id))
	var n := _node_of(id)
	_run(id, id, "onEnter", n.get("onEnter"))
	if n.type == "branch":
		return _branch(n)
	_element(n)
	return null


# _element builds the choices of the element n, the current node, at which
# the flow awaits a choice, or ends: at an ending, whose connections it does
# not read, at a dead end, which no connection leaves, or at a node whose
# connections' conditions all failed.
func _element(n: Dictionary) -> void:
	var out := _out_of(n.id)
	if n.isEnding:
		_end_flow(ENDING)
		return
	if out.is_empty():
		_end_flow(DEAD_END)
		return
	_hold(out)
	if _choices.is_empty():
		_end_flow(NO_CHOICES)
		return
	_phase = AWAITING_CHOICE
	_at_rest = true
	node_ready.emit(_node_object(n.id))


# _hold sets the choices to the connections of out whose conditions hold, in
# their order, a connection without one among them, and keeps why each
# other was hidden, once it has evaluated every condition, as Go's hold
# builds them, so that a handler of a condition's runtime_error reads none,
# as the flow awaits none yet.
func _hold(out: Array) -> void:
	var choices := []
	var held := {}
	var reasons := {}
	for c in out:
		if _holds(c.id, c.from, c.get("condition")):
			choices.append(c)
			held[c.id] = true
		else:
			reasons[c.id] = _hidden_reason(c.condition)
	_choices = choices
	_held = held
	_reasons = reasons


# _branch picks the output of the branch n, the current node: its first if
# or elseif whose condition holds, or else its else, and returns the first
# connection of the output whose condition holds, which the flow passes on
# by, evaluating no condition after it, or ends the flow at the branch, at a
# dead end where it picks no output or none leaves the output, or at no
# choices where no connection's condition holds, and returns null.
func _branch(n: Dictionary):
	var picked = null
	for o in n.outputs:
		if o.kind == "else" or _holds(o.id, n.id, o.get("condition")):
			picked = o
			break
	var ports: Dictionary = _indexes[_boards_of[n.id]].ports[n.id]
	if picked == null or ports[picked.id].is_empty():
		_end_flow(DEAD_END)
		return null
	for c in ports[picked.id]:
		if _holds(c.id, n.id, c.get("condition")):
			return c
	_end_flow(NO_CHOICES)
	return null


# _end_flow ends the flow at the current node, for the reason: its
# node_ready, its choices none, then its on-exit, node_exited, and
# flow_ended.
func _end_flow(reason: String) -> void:
	node_ready.emit(_node_object(_current))
	_finish(reason)


# _finish ends the flow at the current node, as _end_flow does, but for its
# node_ready: its phase is ENDED once its on-exit has run.
func _finish(reason: String) -> void:
	_exit()
	_phase = ENDED
	_at_rest = true
	flow_ended.emit(reason)


# _run runs script, an expression of a script of the entity at, which is or
# leaves the node owner, as field names it, if it is one.
func _run(at: String, owner: String, field: String, script) -> void:
	if script == null:
		return
	_evaluating(at, owner, field, script)
	_evaluator.run(script.ast)
	_context = {}


# _holds reports whether the condition, of the entity at, of or leaving the
# node owner, holds, as one that is null does.
func _holds(at: String, owner: String, condition) -> bool:
	if condition == null:
		return true
	_evaluating(at, owner, "condition", condition)
	var held: bool = _evaluator.condition(condition.ast)
	_context = {}
	return held


# _evaluating sets the context of the runtime errors of the expression e, of
# the field of the entity at, of or leaving the node owner.
func _evaluating(at: String, owner: String, field: String, e: Dictionary) -> void:
	_context = {"board": _boards_of.get(owner, ""), "node": owner, "at": at, "field": field,
		"expression": e.source}
	_reported = PackedStringArray()


# _hidden_reason returns why a choice of the condition was hidden: its
# source, and the runtime errors that its evaluation reported.
func _hidden_reason(condition: Dictionary) -> String:
	# Typed: Godot 4.2 infers no type of a String % a Variant.
	var reason: String = "condition is false: %s" % condition.source
	if not _reported.is_empty():
		reason += " (%s)" % ", ".join(_reported)
	return reason


# _node_object returns a StorycreepNode of the node id, as the flow hands one
# to a game, of its own: a game that changes one changes no other.
func _node_object(id: String) -> StorycreepNode:
	var n := _node_of(id)
	var o := StorycreepNode.new()
	o.id = id
	o.board_id = _boards_of[id]
	o.title = String(n.get("title", ""))
	if n.type == "element":
		o.kind = n.kind
		o.is_ending = n.isEnding
		o.tags = PackedStringArray(n.get("tags", []))
		if n.has("speaker"):
			o.speaker = _speaker(n.speaker)
		if n.has("text"):
			o._segments = n.text.segments
	o._runtime = self
	return o


# _choice_object returns a StorycreepChoice of the connection c, available
# where reason is "", and otherwise hidden for the reason.
func _choice_object(c: Dictionary, reason: String) -> StorycreepChoice:
	var o := StorycreepChoice.new()
	o.id = c.id
	o.target_node_id = c.to
	o.order = c.order
	o.available = reason == ""
	o.hidden_reason = reason
	if c.has("label"):
		o._segments = c.label.segments
	o._runtime = self
	return o


# _speaker returns the speaker of the component whose ID is id, as a
# StorycreepNode holds it, read-only, kept by the component's ID.
func _speaker(id: String) -> Dictionary:
	if _speakers.has(id):
		return _speakers[id]
	var c: Dictionary = _project._components.by_id[id]
	var image_path := ""
	if c.has("image"):
		var body := String(c.image).get_slice("_", 1)
		for path in _project._manifest.files:
			if path.begins_with("assets/%s." % body):
				image_path = _project._dir.path_join(path)
	var speaker := {"id": c.id, "key": c.key, "name": c.name, "image_path": image_path}
	speaker.make_read_only()
	_speakers[id] = speaker
	return speaker


# _plain_of returns the plain text of segments, a node's text or a choice's
# label, with the values as they are now (StorycreepNode.text).
func _plain_of(segments: Array) -> String:
	return Text.plain(segments, _shown_value)


func _bbcode_of(segments: Array) -> String:
	return Text.bbcode(segments, _shown_value)


# _shown_value returns the value of the value segment s as a text shows it
# (FR-TEXT-02, §5.8.9).
func _shown_value(s: Dictionary) -> String:
	var v = _attributes.get(s.ref, {}).get(s.attribute) if s.has("attribute") else _values.get(s.ref)
	return Semantics.interpolate(v, int(s.get("decimals", -1)))


# _variable returns the declaration of the variable addressed by key_or_id
# and board, as get_variable says, or reports unknown_variable and returns
# {}.
func _variable(key_or_id: String, board: String) -> Dictionary:
	var d := {} if _project == null else _project.get_variable_def(key_or_id, board)
	if d.is_empty():
		var where := " of the board %s" % board if board != "" else ""
		_api_error(UNKNOWN_VARIABLE, "%s is no variable%s of the snapshot" % [key_or_id, where],
				{"variable": key_or_id, "board": board})
	return d


# _attribute returns {"component", "definition"} of the attribute addressed
# by component and attribute, each by its ID or key, or reports
# unknown_attribute and returns {}.
func _attribute(component: String, attribute: String) -> Dictionary:
	var c = null
	var def = null
	if _project != null:
		if StorycreepProject._is_id(component, "cmp_"):
			c = _project._components.by_id.get(component)
		else:
			c = _project._components.by_key.get(component)
	if c != null:
		var t: String = c.componentTypeId
		if StorycreepProject._is_id(attribute, "atr_"):
			def = _project._component_types.definitions[t].get(attribute)
		else:
			def = _project._component_types.keys[t].get(attribute)
	if def == null:
		_api_error(UNKNOWN_ATTRIBUTE, "%s of %s is no attribute of the snapshot" % [attribute, component],
				{"component": component, "attribute": attribute})
		return {}
	return {"component": c, "definition": def}


# _write_variable sets the variable id to v, emitting variable_changed where
# that changes its value, and keeps its value before the call, of a call in
# which the flow has not come to rest, for save_state.
func _write_variable(id: String, v) -> void:
	var old = _values.get(id)
	if not _at_rest and is_same(_values, _was_values) and not _undo_values.has(id):
		_undo_values[id] = old
	_values[id] = v
	if not _same(old, v):
		var d: Dictionary = _project._variables.by_id[id]
		variable_changed.emit(id, d.key, String(d.get("boardId", "")), old, v)


# _write_attribute sets the runtime attribute to v, emitting
# attribute_changed where that changes its value, and keeps its value before
# the call, as _write_variable does.
func _write_attribute(component: String, attribute: String, v) -> void:
	if not _attributes.has(component):
		_attributes[component] = {}
	var old = _attributes[component].get(attribute)
	if not _at_rest and is_same(_attributes, _was_attributes):
		if not _undo_attributes.has(component):
			_undo_attributes[component] = {}
		if not _undo_attributes[component].has(attribute):
			_undo_attributes[component][attribute] = old
	_attributes[component][attribute] = v
	if not _same(old, v):
		attribute_changed.emit(component, attribute, old, v)


# _same reports whether a and b are one value, of one type.
static func _same(a, b) -> bool:
	return typeof(a) == typeof(b) and a == b


# _typed returns [value] as a value of the type, an enum's one of options,
# as set_variable and set_attribute take one, and load_state reads a save
# state's (§5.8.9): an int, which a whole float within ±(2^53 − 1) is too,
# a finite float, which such an int widens to, -0.0 as 0.0, a bool, a string
# of at most 4,096 code points without a NUL, or an enum's option; or [] of
# anything else.
static func _typed(value, type: String, options: Array) -> Array:
	match type:
		"bool":
			if typeof(value) == TYPE_BOOL:
				return [value]
		"int":
			var n = _whole(value)
			if n != null:
				return [n]
		"float":
			if typeof(value) == TYPE_INT and Semantics.is_int(value):
				return [float(value)]
			if typeof(value) == TYPE_FLOAT and is_finite(value):
				return [0.0 if value == 0.0 else value]
		"string", "text":
			if typeof(value) == TYPE_STRING and value.length() <= Semantics.MAX_STRING \
					and not value.to_utf8_buffer().has(0):
				return [value]
		"enum":
			if typeof(value) == TYPE_STRING and value in options:
				return [value]
	return []


# _whole returns value as an int where it is a whole number within ±(2^53 −
# 1), written as an int or as a float, or null.
static func _whole(value):
	if typeof(value) == TYPE_INT:
		return value if Semantics.is_int(value) else null
	if typeof(value) == TYPE_FLOAT and is_finite(value) and value == floorf(value) \
			and absf(value) <= float(Semantics.MAX_INT):
		return int(value)
	return null


# _shown returns value as a message names it.
static func _shown(value) -> String:
	return JSON.stringify(value).left(80) if typeof(value) != TYPE_OBJECT else str(value)


# _read_state returns what load_state sets of state, a save state of the
# project, as {"values", "attributes", "visits", "cursor": {} or {boardId,
# nodeId, phase}, "rests": whether the flow rests at the cursor, "fallback":
# a FALLBACK_ of StorycreepStateResult or "", and "dropped", "defaulted",
# and "retyped", each sorted}, or sets why it loads none in result and
# returns {} (load_state).
func _read_state(state: Dictionary, result: StorycreepStateResult) -> Dictionary:
	if _project == null:
		result.error = "no project is loaded"
		return {}
	var m: Dictionary = _project._manifest
	var version = _whole(state.get("stateVersion"))
	if version == null or version < 1:
		result.error = "the state has no stateVersion, a whole number of 1 or more"
		return {}
	if version > STATE_VERSION:
		result.error = "the state's stateVersion is %d, newer than this runtime's, %d: update the Storycreep addon" \
				% [version, STATE_VERSION]
		_api_error(STATE_VERSION_UNSUPPORTED, result.error, {"stateVersion": version})
		return {}
	var project = state.get("projectId")
	if typeof(project) != TYPE_STRING:
		result.error = "the state has no projectId, a string"
		return {}
	if project != m.project.id and not allow_cross_project:
		result.error = "the state was saved against another project, %s, which allow_cross_project loads" % project
		return {}
	var schema = _whole(state.get("schemaVersion"))
	var saved_values = state.get("variables")
	var saved_attributes = state.get("attributes")
	var saved_visits = state.get("visits")
	if schema == null or schema < 1 or typeof(saved_values) != TYPE_DICTIONARY \
			or typeof(saved_attributes) != TYPE_DICTIONARY or typeof(saved_visits) != TYPE_DICTIONARY:
		result.error = "the state is no save state: it has no schemaVersion, a whole number of 1 or more, or its " \
				+ "variables, attributes, or visits are no object"
		return {}
	for c in saved_attributes:
		if typeof(saved_attributes[c]) != TYPE_DICTIONARY:
			result.error = "the state's attributes of %s are no object" % c
			return {}
	# A value is a boolean, a number, or a string, as the schema takes one,
	# which its declaration reads or not.
	for id in saved_values:
		if not typeof(saved_values[id]) in _SCALARS:
			result.error = "the state's value of %s is no boolean, number, or string" % id
			return {}
	for c in saved_attributes:
		for a in saved_attributes[c]:
			if not typeof(saved_attributes[c][a]) in _SCALARS:
				result.error = "the state's value of %s of %s is no boolean, number, or string" % [a, c]
				return {}
	for id in saved_visits:
		var n = _whole(saved_visits[id])
		if n == null or n < 1:
			result.error = "the state's visit count of %s is not a whole number from 1 to %d" % [id, Semantics.MAX_INT]
			return {}
	var cursor := {}
	if state.has("cursor"):
		cursor = _read_cursor(state.cursor, result)
		if cursor.is_empty():
			return {}
	var lists := {"dropped": [], "defaulted": [], "retyped": []}
	var values := {}
	for id in _project._variables.by_id:
		var d: Dictionary = _project._variables.by_id[id]
		values[id] = _pick(id, saved_values, id, d.type, [], d.default, lists)
	for id in saved_values:
		if not _project._variables.by_id.has(id):
			lists.dropped.append(str(id))
	var attributes := {}
	for c in _project._components.by_id:
		var component: Dictionary = _project._components.by_id[c]
		var definitions: Dictionary = _project._component_types.definitions[component.componentTypeId]
		var saved: Dictionary = saved_attributes.get(c, {})
		for a in definitions:
			var def: Dictionary = definitions[a]
			if not def.runtime:
				continue
			if not attributes.has(c):
				attributes[c] = {}
			attributes[c][a] = _pick("%s/%s" % [c, a], saved, a, def.type, def.get("options", []),
					component.attributes[a], lists)
	for c in saved_attributes:
		for a in saved_attributes[c]:
			if not attributes.has(c) or not attributes[c].has(a):
				lists.dropped.append("%s/%s" % [c, a])
	var visits := {}
	# The nodes of a state of the loaded release are its own.
	var own: bool = m.snapshot.channel == "release" and _same(state.get("snapshotId"), m.snapshot.id) \
			and _same(state.get("snapshotVersion"), m.snapshot.version) and _same(schema, m.schemaVersion)
	var found := {} if own else _node_types(saved_visits.keys())
	for id in saved_visits:
		var node := typeof(id) == TYPE_STRING and StorycreepProject._is_id(id, "nd_")
		if node and not own:
			var type: String = found.types.get(id, "")
			node = type != "jumper" and (type != "" or found.unread)
		if node:
			visits[id] = _whole(saved_visits[id])
		else:
			lists.dropped.append(str(id))
	var rests := not cursor.is_empty() and _rests(cursor)
	var fallback := ""
	if not cursor.is_empty() and not rests:
		if String(_project._boards.get(cursor.boardId, {}).get("entryNodeId", "")) != "":
			fallback = StorycreepStateResult.FALLBACK_BOARD
		elif not m.get("entry", {}).is_empty():
			fallback = StorycreepStateResult.FALLBACK_PROJECT
		else:
			fallback = StorycreepStateResult.FALLBACK_NONE
	var read := {"values": values, "attributes": attributes, "visits": visits, "cursor": cursor, "rests": rests,
		"fallback": fallback}
	for key in lists:
		lists[key].sort()
		read[key] = PackedStringArray(lists[key])
	return read


# _pick returns the value of the key, of saved, a state's values, at at,
# whose declaration types type, an enum's one of options: saved's, where it
# holds one that the type reads, or else initial, the snapshot's, which it
# lists as defaulted or retyped in lists.
static func _pick(key: String, saved: Dictionary, at: String, type: String, options: Array, initial,
		lists: Dictionary):
	if not saved.has(at):
		lists.defaulted.append(key)
		return initial
	var typed := _typed(saved[at], type, options)
	if typed.is_empty():
		lists.retyped.append(key)
		return initial
	return typed[0]


# _read_cursor returns the cursor c of a save state, or sets why it is none
# in result and returns {}: a boardId, a nodeId, and a phase, awaiting_choice
# or ended, on a board that the snapshot does not have or whose file loads.
func _read_cursor(c, result: StorycreepStateResult) -> Dictionary:
	if typeof(c) != TYPE_DICTIONARY or typeof(c.get("boardId")) != TYPE_STRING \
			or typeof(c.get("nodeId")) != TYPE_STRING or not c.get("phase") in [AWAITING_CHOICE, ENDED]:
		result.error = "the state's cursor is not a boardId, a nodeId, and a phase, awaiting_choice or ended"
		return {}
	var b: String = c.boardId
	if _project._boards.has(b) and not _indexes.has(b):
		var error := {}
		if _project.get_board(b, error).is_empty():
			result.error = "the state's cursor is on %s, whose file does not load: %s" % [b, error.get("message", "")]
			return {}
	return {"boardId": b, "nodeId": c.nodeId, "phase": c.phase}


# _rests reports whether the flow can rest at the cursor c, as the flow is
# at rest there (§5.8.5): at a node of its board, which the runtime reads,
# that is no jumper, and, awaiting a choice, at an element that is no ending
# and that a connection leaves.
func _rests(c: Dictionary) -> bool:
	var b: String = c.boardId
	if not _project._boards.has(b):
		return false
	var node = _index(b, "").nodes.get(c.nodeId)
	if node == null or node.type == "jumper":
		return false
	return c.phase == ENDED or (node.type == "element" and not node.isEnding
			and not _indexes[b].ports[node.id].out.is_empty())


# _node_types returns the type of each node of ids that the snapshot has, by
# its ID, as {"types", "unread": whether a board's file does not load, which
# may hold one of the others}: of the boards that the flow has read, and
# then of the others, in the order of the boards index, each read as
# StorycreepProject.get_board reads it, but not kept where it was not,
# until it has found every one.
func _node_types(ids: Array) -> Dictionary:
	var types := {}
	var wanted := {}
	for id in ids:
		if typeof(id) != TYPE_STRING or not StorycreepProject._is_id(id, "nd_"):
			continue
		if _boards_of.has(id):
			types[id] = _node_of(id).type
		else:
			wanted[id] = true
	var unread := false
	for info in _project._manifest.boards:
		if wanted.is_empty():
			break
		if _indexes.has(info.id):
			continue
		var board := _project._peek_board(info.id)
		if board.is_empty():
			unread = true
			continue
		for n in board.nodes:
			if wanted.has(n.id):
				types[n.id] = n.type
				wanted.erase(n.id)
	return {"types": types, "unread": unread}


# The evaluator's env (evaluator.gd): the state by IDs, and what an
# evaluation reports.

func _env_variable(id):
	return _values.get(id)


func _env_set_variable(id, v) -> void:
	if _values.has(id):
		_write_variable(id, v)


func _env_attribute(component, attribute):
	return _attributes.get(component, {}).get(attribute)


func _env_set_attribute(component, attribute, v) -> void:
	if _attributes.has(component) and _attributes[component].has(attribute):
		_write_attribute(component, attribute, v)


func _env_visits(node) -> int:
	return _visits.get(node, 0)


func _env_signal(name: String, has_value: bool, value) -> void:
	narrative_signal.emit(name, value if has_value else null)


func _env_function(name) -> Dictionary:
	return _project._functions.get(name, {})


# _env_call calls what the game registered for the host function declared as
# f with args, and returns its value as one of f's type, or reports why there
# is none, and returns the type's zero value; it drops the value of a
# statement's call, whatever it is, but reports a callable that does not take
# args, which would otherwise do nothing without a word. callv returns null of
# such a callable, where call would end this function.
func _env_call(f: Dictionary, args: Array, statement: bool):
	var callable: Callable = _callables.get(f.name, Callable())
	if not callable.is_valid():
		_env_error(FUNCTION_UNREGISTERED, {"function": f.name})
		return _ZEROS[f.returns]
	if statement:
		if not _takes(callable, args):
			_env_error(FUNCTION_RESULT_INVALID, {"function": f.name})
		return null
	var given = callable.callv(args)
	var typed := _typed(given, f.returns, [])
	if typed.is_empty():
		_env_error(FUNCTION_RESULT_INVALID, {"function": f.name, "value": given})
		return _ZEROS[f.returns]
	return typed[0]


# _takes calls callable with args, drops what it returns, and reports whether
# it takes them: false of a callable of another number of parameters, or of
# one of another type, which it does not call. callv returns null of such a
# callable, as of one that returns nothing, and no method of a Callable says
# which arguments it takes in every version of Godot from 4.2 on, but the
# emission of a signal returns an error where a callable connected to it does
# not take them. The signal is of an object of this call's own, since the
# callable may lead to another call. A callable of no object, as a static
# method of C#'s, is one that Godot 4.2 does not connect, and so is not
# checked.
static func _takes(callable: Callable, args: Array) -> bool:
	if callable.get_object() == null:
		callable.callv(args)
		return true
	var caller := RefCounted.new()
	caller.add_user_signal(_CALLED)
	caller.connect(_CALLED, callable)
	return caller.callv("emit_signal", [_CALLED] + args) == OK


func _env_error(code: String, more: Dictionary = {}) -> void:
	_errored = true
	_reported.append(code)
	var c: Dictionary = _context.duplicate()
	c.merge(more)
	_report(code, _evaluation_message(code, c), c)


# _evaluation_message returns the message of the runtime error code of an
# evaluation, of the expression that context names: what happened, where,
# the expression's source on one line, each line break of it written as
# "; ", of its first MAX_SOURCE characters and an ellipsis where it is
# longer, and what the evaluation went on with (§5.8.7); of a host
# function's call, the function's name too, and the value that it gave, but
# of a statement's, which has none.
static func _evaluation_message(code: String, context: Dictionary) -> String:
	var what: Array = _EVALUATION_ERRORS.get(code, [code, "the evaluation went on"])
	if code == FUNCTION_RESULT_INVALID and not context.has("value"):
		what = _ARGUMENTS_NOT_TAKEN
	if context.has("function"):
		what = [what[0] + ", " + String(context.function), what[1]]
	if context.has("value"):
		what[0] += ", but %s" % _shown(context.value)
	var at := String(context.get("at", ""))
	var node := String(context.get("node", ""))
	var where: String = "the %s of %s" % [_FIELDS.get(context.get("field", ""), "expression"), at]
	if node != at:
		where += ", from %s" % node
	var source := String(context.get("expression", "")).replace("\r\n", "\n")
	for c in _BREAKS:
		source = source.replace(String.chr(c), "\n")
	source = source.replace("\n", "; ")
	if source.length() > MAX_SOURCE:
		source = source.left(MAX_SOURCE) + "…"
	return "%s in %s, on the board %s: %s; %s" % [what[0], where, context.get("board", ""), source, what[1]]
