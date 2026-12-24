@tool
extends RefCounted

## The evaluator of the expression language (PRD §5.8.3–§5.8.9, plan note
## N110): it evaluates a condition's AST and runs a script's, as the published
## format holds them (§5.8.8), against an env, the runtime's state by IDs,
## which it reports a script's signals and the evaluation's runtime errors to.
## It walks the AST's Dictionaries as the loader checked and typed them, and
## builds nothing of them: no expression is parsed at run time (FR-GODOT-06
## AC4, NFR-PERF-15). The Go reference evaluator is server/internal/expr's
## eval.go, which this one follows step for step.
##
## An operation that fails reports its runtime error, as a division by zero,
## and yields the zero value of its result's type, which the evaluation goes
## on with, so that 1 / 0 + 5 is 5 (§5.8.7). && and || evaluate their right
## operand only when the left one does not decide the result. Each node that
## the evaluation reaches is a step, an assignment's target among them, and
## beyond MAX_STEPS the evaluator reports step_budget_exceeded and evaluates
## nothing more of the AST: a condition is false, and the statement that the
## step is in, and those after it, have no effect (§5.8.6).
##
## Values are Godot's: a bool, an int, a float, or a String, as their types
## are the language's, and null for none, which no value of the language is.
## The loader checks an AST's shape, but not its types, which are Validate's
## and the server's (FR-GODOT-05), so an AST of a file changed by hand may
## add a bool to a string: the evaluator then reads a value as Go's reads one,
## a number's float, a string's text, and a bool's truth, each zero of a
## value of another type, rather than raise a script error.
##
## The env is an object with the methods _env_variable(id),
## _env_set_variable(id, value), _env_attribute(component, attribute),
## _env_set_attribute(component, attribute, value), _env_visits(node),
## _env_signal(name, has_value, value), _env_function(name), which returns the
## declaration of the project's host function of the name, or {},
## _env_call(function, args, statement), which calls the host function
## declared so, and returns its value, of its type (FR-EXPR-05), and
## _env_error(code), as the runtime (storycreep_runtime.gd) has.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Semantics := preload("semantics.gd")

## The evaluation step budget of an AST (§5.8.6).
const MAX_STEPS := 10000
## The runtime error of an evaluation beyond MAX_STEPS.
const STEP_BUDGET_EXCEEDED := "step_budget_exceeded"

## The number of arguments that each built-in takes, as [the fewest, the
## most], by its name (§5.8.4): a call of another number, which the server's
## checker refuses, is evaluated as none.
const ARGUMENTS := {
	"abs": [1, 1], "ceil": [1, 1], "clamp": [3, 3], "contains": [2, 2], "ends_with": [2, 2], "floor": [1, 1],
	"len": [1, 1], "lower": [1, 1], "max": [2, 2], "min": [2, 2], "round": [1, 1], "signal": [1, 2],
	"starts_with": [2, 2], "to_float": [1, 1], "to_int": [1, 1], "to_string": [1, 1], "trim": [1, 1],
	"upper": [1, 1], "visited": [1, 1], "visits": [1, 1],
}

# The binary operator of each op=.
const _ASSIGN_OPS := {"+=": "add", "-=": "sub", "*=": "mul", "/=": "div", "%=": "mod"}

var _env
var _steps := 0
var _stopped := false


func _init(env) -> void:
	_env = env


## Evaluates ast, a condition's, and returns whether it holds: false where
## its evaluation goes beyond MAX_STEPS, as the zero value of a bool.
func condition(ast) -> bool:
	var v = value(ast)
	return typeof(v) == TYPE_BOOL and v


## Evaluates ast, an expression's, and returns its value, or null where it is
## none, or where its evaluation goes beyond MAX_STEPS.
func value(ast):
	_steps = 0
	_stopped = false
	var v = _eval(ast)
	return null if _stopped else v


## Runs script, a script's AST: its statements in order, each assignment of
## its value to its target, and each signal reported. An assignment's value
## is of its target's type, an int widened for a float, and op= is op of the
## target's value and the assignment's, as a + b is for += (§5.8.3).
func run(script) -> void:
	_steps = 0
	_stopped = false
	if typeof(script) != TYPE_DICTIONARY or not _step():
		return
	for st in script.get("statements", []):
		if _stopped:
			return
		if typeof(st) != TYPE_DICTIONARY:
			continue
		match st.get("kind"):
			"assign":
				_assign(st)
			"call":
				if _step():
					_call(st, true)


# _step counts a step of the evaluation, and stops it, reporting
# STEP_BUDGET_EXCEEDED, beyond MAX_STEPS.
func _step() -> bool:
	if _stopped:
		return false
	_steps += 1
	if _steps > MAX_STEPS:
		_stopped = true
		_env._env_error(STEP_BUDGET_EXCEEDED)
		return false
	return true


# _report reports the runtime error code, unless the evaluation stopped.
func _report(code: String) -> void:
	if not _stopped:
		_env._env_error(code)


# _eval evaluates the expression n and returns its value, or null of a node
# that is no expression.
func _eval(n):
	if typeof(n) != TYPE_DICTIONARY or not _step():
		return null
	match n.get("kind"):
		"lit":
			return n.get("value")
		"var":
			return _env._env_variable(n.get("ref"))
		"attr":
			return _env._env_attribute(n.get("ref"), n.get("attribute"))
		"unary":
			var v = _eval(n.get("operand"))
			if _stopped:
				return null
			if n.get("op") == "not":
				return not _truth(v)
			if typeof(v) == TYPE_INT:
				return _int_result(-v)
			return _float_result(-_number(v))
		"binary":
			return _binary(n)
		"call":
			return _call(n, false)
	return null


# _binary evaluates the binary operation n, its left operand first, as the
# types of its operands say (§5.8.3): an int beside a float is widened, + of
# two strings concatenates them, and && and || short-circuit.
func _binary(n: Dictionary):
	var op = n.get("op")
	var l = _eval(n.get("left"))
	if _stopped:
		return null
	if op == "and":
		if not _truth(l):
			return false
		var right = _eval(n.get("right"))
		return null if _stopped else _truth(right)
	if op == "or":
		if _truth(l):
			return true
		var right = _eval(n.get("right"))
		return null if _stopped else _truth(right)
	var r = _eval(n.get("right"))
	if _stopped:
		return null
	match op:
		"eq":
			return _order(l, r) == 0
		"ne":
			return _order(l, r) != 0
		"lt":
			return _order(l, r) < 0
		"lte":
			return _order(l, r) <= 0
		"gt":
			return _order(l, r) > 0
		"gte":
			return _order(l, r) >= 0
	return _arithmetic(op, l, r)


# _order returns -1, 0, or 1 as l is less than, equal to, or greater than r,
# two values that the language compares: numbers by their values, an int
# beside a float widened, strings by their code points, and bools, which only
# == and != compare, false before true.
func _order(l, r) -> int:
	if typeof(l) == TYPE_INT and typeof(r) == TYPE_INT:
		return 0 if l == r else (-1 if l < r else 1)
	if typeof(l) == TYPE_STRING:
		return Semantics.compare(l, _text(r))
	if typeof(l) == TYPE_BOOL:
		var b := _truth(r)
		if l == b:
			return 0
		return -1 if b else 1
	var x := _number(l)
	var y := _number(r)
	if x == y:
		return 0
	return -1 if x < y else 1


# _arithmetic applies the operator op, add, sub, mul, div, or mod, to l and
# r: of two ints an int, of a string + a string their concatenation, of at
# most MAX_STRING code points, and otherwise a float, an int widened, each
# operation checked as §5.8.9 says, its runtime error reported, and the zero
# value of its type its result.
func _arithmetic(op: String, l, r):
	if typeof(l) == TYPE_STRING:
		var t := _text(r)
		if l.length() + t.length() > Semantics.MAX_STRING:
			_report(Semantics.STRING_TOO_LONG)
			return ""
		return l + t
	if typeof(l) == TYPE_INT and typeof(r) == TYPE_INT:
		if not Semantics.is_int(l) or not Semantics.is_int(r):
			_report(Semantics.INTEGER_OVERFLOW)
			return 0
		match op:
			"add":
				return _int_result(l + r)
			"sub":
				return _int_result(l - r)
			"mul":
				# Checked before it multiplies, so that no product wraps
				# (§5.8.9).
				if l != 0 and absi(r) > Semantics.MAX_INT / absi(l):
					_report(Semantics.INTEGER_OVERFLOW)
					return 0
				return l * r
			"div":
				if r == 0:
					_report(Semantics.DIVISION_BY_ZERO)
					return 0
				# Truncated toward zero, as GDScript's / of two ints does.
				return l / r
		if r == 0:
			_report(Semantics.DIVISION_BY_ZERO)
			return 0
		# The sign of the dividend, as GDScript's % of two ints takes.
		return l % r
	var x := _number(l)
	var y := _number(r)
	match op:
		"add":
			return _float_result(x + y)
		"sub":
			return _float_result(x - y)
		"mul":
			return _float_result(x * y)
	if y == 0.0:
		_report(Semantics.DIVISION_BY_ZERO)
		return 0.0
	return _float_result(x / y)


# _int_result returns n, an int result, or reports INTEGER_OVERFLOW and
# returns 0 where it is beyond ±MAX_INT.
func _int_result(n: int) -> int:
	if not Semantics.is_int(n):
		_report(Semantics.INTEGER_OVERFLOW)
		return 0
	return n


# _float_result returns f, a float result, -0.0 as 0.0, or reports
# FLOAT_NOT_FINITE and returns 0.0 where it is NaN or an infinity.
func _float_result(f: float) -> float:
	if is_nan(f) or is_inf(f):
		_report(Semantics.FLOAT_NOT_FINITE)
		return 0.0
	return 0.0 if f == 0.0 else f


# _assign runs the assignment a: it reads its target, evaluates its value,
# and sets the target to the value, or, of op=, to op of the two, of the
# target's type, an int widened for a float (§5.8.3).
func _assign(a: Dictionary) -> void:
	if not _step():
		return
	var t = a.get("target")
	if typeof(t) != TYPE_DICTIONARY:
		return
	var kind = t.get("kind")
	var target
	if kind == "var":
		if not _step():
			return
		target = _env._env_variable(t.get("ref"))
	elif kind == "attr":
		if not _step():
			return
		target = _env._env_attribute(t.get("ref"), t.get("attribute"))
	else:
		return
	var v = _eval(a.get("value"))
	if _stopped:
		return
	var op = _ASSIGN_OPS.get(a.get("op"))
	if op != null:
		v = _arithmetic(op, target, v)
	if typeof(target) == TYPE_FLOAT and typeof(v) == TYPE_INT:
		v = float(v)
	if kind == "var":
		_env._env_set_variable(t.get("ref"), v)
	else:
		_env._env_set_attribute(t.get("ref"), t.get("attribute"), v)


# _call evaluates the call n, a script's statement if statement is set, of a
# host function that the project declares, or else of a built-in (§5.8.4), of
# the number of arguments that it takes, or returns none.
func _call(n: Dictionary, statement: bool):
	var f = n.get("function")
	var args = n.get("args")
	var host: Dictionary = _env._env_function(f)
	if not host.is_empty():
		return _host(host, args, statement)
	var takes = ARGUMENTS.get(f)
	if takes == null or typeof(args) != TYPE_ARRAY or args.size() < takes[0] or args.size() > takes[1]:
		return null
	match f:
		"min", "max":
			var vs := _numbers(args)
			if _stopped:
				return null
			if typeof(vs[0]) == TYPE_INT:
				return mini(vs[0], vs[1]) if f == "min" else maxi(vs[0], vs[1])
			return minf(vs[0], vs[1]) if f == "min" else maxf(vs[0], vs[1])
		"clamp":
			# min(max(x, lo), hi), so that it is hi when lo is greater than hi.
			var vs := _numbers(args)
			if _stopped:
				return null
			if typeof(vs[0]) == TYPE_INT:
				return mini(maxi(vs[0], vs[1]), vs[2])
			return minf(maxf(vs[0], vs[1]), vs[2])
		"abs":
			var v = _eval(args[0])
			if typeof(v) == TYPE_INT:
				return absi(v)
			return absf(_number(v))
		"floor", "ceil", "round":
			var v = _eval(args[0])
			if typeof(v) == TYPE_INT:
				return v
			var x := _number(v)
			if f == "floor":
				return _integral(floorf(x))
			if f == "ceil":
				return _integral(ceilf(x))
			# Half away from zero, by how far x lies from its floor or ceiling,
			# which subtraction gives exactly, rather than roundf: Godot's
			# official Windows x86_64 build rounds as floor(x + 0.5), which
			# makes 1 of the double just below 0.5.
			if x >= 0.0:
				var down := floorf(x)
				return _integral(down + 1.0 if x - down >= 0.5 else down)
			var up := ceilf(x)
			return _integral(up - 1.0 if up - x >= 0.5 else up)
		"to_int":
			var v = _eval(args[0])
			if typeof(v) == TYPE_INT:
				return v
			if typeof(v) == TYPE_STRING:
				var parsed := Semantics.parse_int(v)
				if parsed[1] != "":
					_report(parsed[1])
				return parsed[0]
			var x := _number(v)
			# Truncated toward zero.
			return _integral(floorf(x) if x >= 0.0 else ceilf(x))
		"to_float":
			var v = _eval(args[0])
			if typeof(v) == TYPE_STRING:
				var parsed := Semantics.parse_float(v)
				if parsed[1] != "":
					_report(parsed[1])
				return parsed[0]
			return _number(v)
		"to_string":
			return Semantics.to_text(_eval(args[0]))
		"len":
			return _text(_eval(args[0])).length()
		"contains", "starts_with", "ends_with":
			var s := _text(_eval(args[0]))
			var t := _text(_eval(args[1]))
			if f == "contains":
				return Semantics.contains(s, t)
			if f == "starts_with":
				return Semantics.starts_with(s, t)
			return Semantics.ends_with(s, t)
		"lower":
			return Semantics.lower(_text(_eval(args[0])))
		"upper":
			return Semantics.upper(_text(_eval(args[0])))
		"trim":
			return Semantics.trim(_text(_eval(args[0])))
		"visited":
			return _env._env_visits(_node(args)) > 0
		"visits":
			return _env._env_visits(_node(args))
		"signal":
			# The signal of its first argument's name, a string literal, with
			# its second argument's value, if it has one, and no value itself.
			var name := _text(_eval(args[0]))
			if args.size() == 1:
				if not _stopped:
					_env._env_signal(name, false, null)
				return null
			var v = _eval(args[1])
			if not _stopped:
				_env._env_signal(name, true, v)
			return null
	return null


# _host evaluates args, those of a call of the host function declared as
# host, in order, each as a value of its parameter's type, an int widened for
# a float, and calls the function with them (FR-EXPR-05), or returns none of
# another number of arguments than it has parameters, or where the evaluation
# stopped, when it calls nothing.
func _host(host: Dictionary, args, statement: bool):
	var parameters: Array = host.parameters
	if typeof(args) != TYPE_ARRAY or args.size() != parameters.size():
		return null
	var given := []
	for i in args.size():
		var v = _eval(args[i])
		if _stopped:
			return null
		match String(parameters[i].type):
			"bool":
				given.append(_truth(v))
			"int":
				given.append(v if typeof(v) == TYPE_INT else 0)
			"float":
				given.append(_number(v))
			_:
				given.append(_text(v))
	return _env._env_call(host, given, statement)


# _numbers returns the values of args, numbers, of their widened type: ints
# of ints, and otherwise floats, each int widened, as min, max, and clamp take
# them.
func _numbers(args: Array) -> Array:
	var vs := []
	var ints := true
	for a in args:
		var v = _eval(a)
		vs.append(v)
		ints = ints and typeof(v) == TYPE_INT
	if not ints:
		for i in vs.size():
			vs[i] = _number(vs[i])
	return vs


# _integral returns t, an integral float, as an int, or reports
# INTEGER_OVERFLOW and returns 0 where it is beyond ±MAX_INT, compared as a
# double before it is converted (§5.8.9).
func _integral(t: float) -> int:
	if not (absf(t) <= float(Semantics.MAX_INT)):
		_report(Semantics.INTEGER_OVERFLOW)
		return 0
	return int(t)


# _node returns the ID of the node that args[0] references, a node
# reference, which it counts as a step, or "" of anything else.
func _node(args: Array) -> String:
	if not _step():
		return ""
	var r = args[0]
	if typeof(r) == TYPE_DICTIONARY and r.get("kind") == "node_ref":
		return String(r.get("ref", ""))
	return ""


# _number returns v as a number: an int widened, a float, or 0.0 of anything
# else, as Go's Value.float reads a value.
static func _number(v) -> float:
	if typeof(v) == TYPE_INT or typeof(v) == TYPE_FLOAT:
		return float(v)
	return 0.0


# _text returns v, a string, or "" of anything else.
static func _text(v) -> String:
	return v if typeof(v) == TYPE_STRING else ""


# _truth returns v, a bool, or false of anything else.
static func _truth(v) -> bool:
	return typeof(v) == TYPE_BOOL and v
