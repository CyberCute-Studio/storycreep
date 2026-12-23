extends GutTest

# The GDScript evaluator held to the expression corpus, schema/expr-corpus,
# whose every case of an operation the Go and TypeScript evaluators run too
# (PRD §5.8.9, FR-EXPR-04 AC1, plan note N110): each case of numbers.json,
# strings.json, and formatting.json evaluated as an AST of the case's
# operator or built-in of literals, as Go's TestEvaluatorCorpus evaluates
# it, its value compared by its type and, of a float, its bits, and its
# runtime errors; and each case of interpolate shown as a text's value
# shows it.

const Conformance := preload("res://test/support/conformance.gd")
const Evaluator := preload("res://addons/storycreep/runtime/evaluator.gd")
const Semantics := preload("res://addons/storycreep/runtime/semantics.gd")
const Builtins := preload("res://addons/storycreep/runtime/builtins.gd")

const FILES := ["numbers.json", "strings.json", "formatting.json"]
# The AST's operators of the corpus's.
const OPERATORS := {"+": "add", "-": "sub", "*": "mul", "/": "div", "%": "mod", "==": "eq", "!=": "ne", "<": "lt",
	"<=": "lte", ">": "gt", ">=": "gte"}


# Env is an evaluator's env of no state, which records the runtime errors
# that an evaluation reports.
class Env:
	var errors := []

	func _env_variable(_id):
		return null

	func _env_set_variable(_id, _v) -> void:
		pass

	func _env_attribute(_component, _attribute):
		return null

	func _env_set_attribute(_component, _attribute, _v) -> void:
		pass

	func _env_visits(_node) -> int:
		return 0

	func _env_signal(_name: String, _has_value: bool, _value) -> void:
		pass

	func _env_function(_name) -> Dictionary:
		return {}

	func _env_call(_function: Dictionary, _args: Array, _statement: bool):
		return null

	func _env_error(code: String) -> void:
		errors.append(code)


# Verifies: FR-EXPR-04/AC1
func test_every_case_of_an_operation_evaluates_as_the_corpus_says():
	var failures := []
	var ran := 0
	for name in FILES:
		var file = Conformance.read_json(Conformance.CORPUS.path_join(name))
		assert_typeof(file, TYPE_DICTIONARY, name)
		if typeof(file) != TYPE_DICTIONARY:
			continue
		for c in file.cases:
			var where := "%s: %s" % [name, c.note]
			var args := []
			for a in c.args:
				args.append(Conformance.typed(a.value, a.type))
			var want = Conformance.typed(c.result.value, c.result.type)
			if c.op == "interpolate":
				var shown := Semantics.interpolate(args[0], int(c.get("decimals", -1)))
				if shown != want:
					failures.append("%s: %s; want %s" % [where, shown, want])
				ran += 1
				continue
			var lits := []
			for v in args:
				lits.append({"kind": "lit", "type": Conformance.TYPES[typeof(v)], "value": v})
			var ast: Dictionary
			if c.op == "-" and lits.size() == 1:
				ast = {"kind": "unary", "op": "neg", "operand": lits[0]}
			elif OPERATORS.has(c.op) and lits.size() == 2:
				ast = {"kind": "binary", "op": OPERATORS[c.op], "left": lits[0], "right": lits[1]}
			else:
				ast = {"kind": "call", "function": c.op, "args": lits}
			var env := Env.new()
			var got = Evaluator.new(env).value(ast)
			var errors := [] if c.get("error", "") == "" else [c.error]
			if not Conformance.same_value(got, want) or env.errors != errors:
				failures.append("%s: %s = %s (%s), %s; want %s (%s), %s" % [where, c.op, var_to_str(got),
					type_string(typeof(got)), env.errors, var_to_str(want), type_string(typeof(want)), errors])
			ran += 1
	assert_eq(failures, [], "\n".join(PackedStringArray(failures)))
	assert_gt(ran, 200, "the corpus's cases ran")


# Every built-in that the loader takes a call of evaluates, of the number of
# arguments that it takes, and the evaluator knows no other.
func test_every_builtin_evaluates():
	var names := Evaluator.ARGUMENTS.keys()
	names.sort()
	assert_eq(names, Builtins.FUNCTIONS)


# A call of more or fewer arguments than its built-in takes, which the
# server's checker refuses, and a node that is none of an AST's, as a file
# changed by hand may hold, are none, and an ill-typed operation reads its
# operands as Go's evaluator reads them, without a script error.
func test_an_ast_that_no_checker_accepts_evaluates_to_none_without_an_error():
	var env := Env.new()
	var e := Evaluator.new(env)
	var one := {"kind": "lit", "type": "int", "value": 1}
	var text := {"kind": "lit", "type": "string", "value": "a"}
	assert_null(e.value({"kind": "call", "function": "abs", "args": [one, one]}))
	assert_null(e.value({"kind": "call", "function": "nowhere", "args": []}))
	assert_null(e.value({"kind": "frobnicate"}))
	assert_null(e.value(null))
	assert_eq(e.value({"kind": "binary", "op": "add", "left": one, "right": text}), 1.0, "a string read as 0.0")
	assert_eq(e.value({"kind": "binary", "op": "lt", "left": text, "right": one}), false, "a number read as \"\"")
	assert_eq(e.value({"kind": "unary", "op": "neg", "operand": text}), 0.0)
	assert_false(e.condition(one), "a condition that is not a bool does not hold")
	assert_eq(env.errors, [])


# An int beyond ±(2^53 − 1), which no value of the language is, and which
# neither the loader nor set_variable lets in, overflows as an operand or a
# result of arithmetic: the least int64 among them, whose absi() is itself,
# below 0.
func test_an_int_beyond_the_languages_range_overflows():
	var env := Env.new()
	var e := Evaluator.new(env)
	var least := {"kind": "lit", "type": "int", "value": -9223372036854775807 - 1}
	var zero := {"kind": "lit", "type": "int", "value": 0}
	var one := {"kind": "lit", "type": "int", "value": 1}
	assert_eq(e.value({"kind": "binary", "op": "add", "left": least, "right": zero}), 0)
	assert_eq(e.value({"kind": "binary", "op": "mul", "left": one, "right": least}), 0)
	assert_eq(e.value({"kind": "unary", "op": "neg", "operand": least}), 0)
	assert_eq(env.errors, [Semantics.INTEGER_OVERFLOW, Semantics.INTEGER_OVERFLOW, Semantics.INTEGER_OVERFLOW])


func test_the_step_budget_stops_an_evaluation_beyond_it():
	# No AST that the loader takes comes near the budget, so it is tried of
	# a balanced sum of 10,001 literals, which the evaluator reaches a node of
	# at a time: a condition of it is false, and a script stops at the
	# statement that the step beyond is in, with no effect of it or after it.
	var env := Env.new()
	var e := Evaluator.new(env)
	var sum := _sum(5001)
	assert_eq(e.value(sum), null, "the evaluation stops")
	assert_eq(env.errors, [Evaluator.STEP_BUDGET_EXCEEDED], "and reports it once")
	assert_false(e.condition({"kind": "binary", "op": "eq", "left": sum, "right": sum}))
	var small := _sum(10)
	assert_eq(e.value(small), 10, "a new evaluation counts its steps again")


# _sum returns an AST of n literals of 1 added, balanced, of 2n − 1 nodes.
func _sum(n: int) -> Dictionary:
	if n == 1:
		return {"kind": "lit", "type": "int", "value": 1}
	return {"kind": "binary", "op": "add", "left": _sum(n / 2), "right": _sum(n - n / 2)}
