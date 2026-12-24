package expr

import (
	"maps"
	"slices"

	"github.com/CyberCute-Studio/storycreep/server/internal/value"
)

// TypeNode is the type of a node reference (§5.8.4), which is no value of
// the language: only visited and visits take one, and a TypeMismatch names
// it as an operand's type.
const TypeNode = "node"

// typeSet is a set of types: those of the language's values, bool, int,
// float, and string, and TypeNode. The type of an expression is a set of one.
type typeSet uint8

const (
	tyBool typeSet = 1 << iota
	tyInt
	tyFloat
	tyString
	tyNode

	// tyNumber are the numbers' types, an int widened where a float is read.
	tyNumber = tyInt | tyFloat
	// tyValue are the types of the language's values.
	tyValue = tyBool | tyInt | tyFloat | tyString
)

// typeNames name each type, in the order that an Error's Expected lists them.
var typeNames = [...]struct {
	t    typeSet
	name string
}{
	{tyBool, value.Bool}, {tyInt, value.Int}, {tyFloat, value.Float}, {tyString, value.String},
	{tyNode, TypeNode},
}

// names returns the names of the types of s, in the order of typeNames.
func (s typeSet) names() []string {
	var names []string
	for _, t := range typeNames {
		if s&t.t != 0 {
			names = append(names, t.name)
		}
	}
	return names
}

// name returns the name of the one type of s.
func (s typeSet) name() string {
	for _, t := range typeNames {
		if s == t.t {
			return t.name
		}
	}
	return ""
}

// typeOf returns the type that an expression reads a variable's or an
// attribute's value of the type t as: a value.Enum as a string, as its
// options are. A value.Text, which no expression reads, is a string too.
func typeOf(t string) typeSet {
	switch t {
	case value.Bool:
		return tyBool
	case value.Int:
		return tyInt
	case value.Float:
		return tyFloat
	}
	return tyString
}

// accepts returns the types that a place of the type t takes: its own, and
// an int where a float is read, which is widened (§5.8.3).
func accepts(t typeSet) typeSet {
	if t == tyFloat {
		return tyNumber
	}
	return t
}

// widened returns the type of an arithmetic operation, or of min, max, abs,
// or clamp, of numbers of the types ts: an int of ints, and otherwise a float,
// each int widened.
func widened(ts ...typeSet) typeSet {
	for _, t := range ts {
		if t != tyInt {
			return tyFloat
		}
	}
	return tyInt
}

// builtin is a built-in function (§5.8.4).
type builtin struct {
	// params are the types that each parameter takes.
	params []typeSet
	// args name the parameters, one for each of params, as the expression
	// language's reference writes the function's call (Reference).
	args []string
	// doc says what the function does, in a sentence or two of Markdown, as
	// the reference says it.
	doc string
	// optional is how many of the last params a call may leave out.
	optional int
	// result is the type of the call's value, or 0 for the widened type of
	// its arguments', as min's.
	result typeSet
	// effect is set for a function that has an effect, signal, which only a
	// script's statement calls; a call of any other is pure.
	effect bool
	// version is the ast_version that introduced the function, or last
	// changed what it does (FR-EXPR-04): a change of the pinned Unicode
	// tables changes lower's, upper's, and trim's.
	version int
}

// takes reports whether a call of b may have n arguments: as many as its
// params, or fewer by at most its optional ones, which Check refuses any
// other number of as WrongArgumentCount, and of which the evaluator evaluates
// no call of any other.
func (b builtin) takes(n int) bool {
	return n >= len(b.params)-b.optional && n <= len(b.params)
}

// builtins are the built-in functions, by their names (§5.8.4). A signal's
// first parameter, its name, is a string literal of a character or more,
// which Check reads rather than its type.
var builtins = map[string]builtin{
	"min": {params: []typeSet{tyNumber, tyNumber}, args: []string{"a", "b"}, version: 1,
		doc: "The smaller of `a` and `b`."},
	"max": {params: []typeSet{tyNumber, tyNumber}, args: []string{"a", "b"}, version: 1,
		doc: "The greater of `a` and `b`."},
	"abs": {params: []typeSet{tyNumber}, args: []string{"x"}, version: 1,
		doc: "`x` without its sign."},
	"floor": {params: []typeSet{tyNumber}, args: []string{"x"}, result: tyInt, version: 1,
		doc: "The greatest `int` that is not greater than `x`. Beyond an `int`'s range, it gives `0` and the runtime error `integer_overflow`."},
	"ceil": {params: []typeSet{tyNumber}, args: []string{"x"}, result: tyInt, version: 1,
		doc: "The least `int` that is not less than `x`. Beyond an `int`'s range, it gives `0` and the runtime error `integer_overflow`."},
	"round": {params: []typeSet{tyNumber}, args: []string{"x"}, result: tyInt, version: 1,
		doc: "`x` rounded to the nearest `int`, a half away from zero: `round(2.5)` is `3`, and `round(-2.5)` is `-3`. Beyond an `int`'s range, it gives `0` and the runtime error `integer_overflow`."},
	"clamp": {params: []typeSet{tyNumber, tyNumber, tyNumber}, args: []string{"x", "lo", "hi"}, version: 1,
		doc: "`x` held between `lo` and `hi`: `min(max(x, lo), hi)`, which is `hi` when `lo` is greater than `hi`."},
	"to_int": {params: []typeSet{tyNumber | tyString}, args: []string{"x"}, result: tyInt, version: 1,
		doc: "A number truncated toward zero, or a string of an integer, the digits `0` to `9` with an optional `+` or `-` and nothing else, as an `int`. " +
			"Any other string, as `\"1.5\"` or `\" 3\"`, gives `0` and the runtime error `conversion_failed`, " +
			"and a value beyond an `int`'s range gives `0` and the runtime error `integer_overflow`."},
	"to_float": {params: []typeSet{tyNumber | tyString}, args: []string{"x"}, result: tyFloat, version: 1,
		doc: "A number, or a string of a number, digits with an optional sign, an optional point and digits, and an optional exponent, as `-1.5` or `2e3`, and nothing else, as a `float`. " +
			"Any other string, as `inf`, `.5`, `5.`, or `\" 3\"`, gives `0.0` and the runtime error `conversion_failed`, " +
			"and one beyond a `float`'s range, as `\"1e400\"`, gives `0.0` and the runtime error `float_not_finite`."},
	"to_string": {params: []typeSet{tyValue}, args: []string{"x"}, result: tyString, version: 1,
		doc: "Any value as a `string`, written alike by every runtime: `true`, `42`, `1.5`. " +
			"A whole `float` keeps a point, as `2.0`, and one whose magnitude is `1e21` or more, or is less than `0.000001` but not `0`, has an exponent, as `1e+21` or `1.5e-7`. " +
			"A `string` is itself."},
	"len": {params: []typeSet{tyString}, args: []string{"s"}, result: tyInt, version: 1,
		doc: "How many characters `s` has, counted as Unicode code points."},
	"contains": {params: []typeSet{tyString, tyString}, args: []string{"s", "sub"}, result: tyBool, version: 1,
		doc: "Whether `sub` is part of `s`, compared code point by code point, without normalising, so that case matters, and an empty `sub` is part of every string."},
	"starts_with": {params: []typeSet{tyString, tyString}, args: []string{"s", "prefix"}, result: tyBool, version: 1,
		doc: "Whether `s` starts with `prefix`, compared as `contains` compares."},
	"ends_with": {params: []typeSet{tyString, tyString}, args: []string{"s", "suffix"}, result: tyBool, version: 1,
		doc: "Whether `s` ends with `suffix`, compared as `contains` compares."},
	"lower": {params: []typeSet{tyString}, args: []string{"s"}, result: tyString, version: 1,
		doc: "`s` in lower case, each character mapped on its own by Unicode's simple case mapping."},
	"upper": {params: []typeSet{tyString}, args: []string{"s"}, result: tyString, version: 1,
		doc: "`s` in upper case, each character mapped on its own by Unicode's simple case mapping, so that `upper(\"ß\")` is `\"ß\"`, not `\"SS\"`."},
	"trim": {params: []typeSet{tyString}, args: []string{"s"}, result: tyString, version: 1,
		doc: "`s` without the white space at its start and at its end: the characters of Unicode's `White_Space`, as spaces, tabs, line breaks, and no-break spaces, which a zero width space, U+200B, and a byte order mark, U+FEFF, are not."},
	"visited": {params: []typeSet{tyNode}, args: []string{"node"}, result: tyBool, version: 1,
		doc: "Whether the flow has entered the node at least once. The node is not a jumper, which the flow never enters."},
	"visits": {params: []typeSet{tyNode}, args: []string{"node"}, result: tyInt, version: 1,
		doc: "How many times the flow has entered the node. The node is not a jumper, which the flow never enters."},
	"signal": {params: []typeSet{tyString, tyValue}, args: []string{"name", "value"}, optional: 1, effect: true, version: 1,
		doc: "Emits a narrative signal, with an optional value, for the game to react to. " +
			"`name` is a string literal of a character or more, never a variable, so that the project lists every signal that it emits."},
}

// Builtins returns the names of the built-in functions (§5.8.4), sorted.
func Builtins() []string {
	return slices.Sorted(maps.Keys(builtins))
}

// IsBuiltin reports whether name is a built-in function's, or node, whose
// call is a node reference rather than a function's (§5.8.4): a name that a
// project declares no host function by (FR-EXPR-05).
func IsBuiltin(name string) bool {
	_, ok := builtins[name]
	return ok || name == TypeNode
}

// olderThanHosts names the functions that were built-ins before a project
// could declare a host function (hostVersion), so that no project ever
// declared one of their names. No later built-in joins it, whose name a
// project may have declared before the language had it, and a change of what
// one of them does, which raises its version, takes none out of it.
var olderThanHosts = map[string]bool{"min": true, "max": true, "abs": true, "floor": true, "ceil": true,
	"round": true, "clamp": true, "to_int": true, "to_float": true, "to_string": true, "len": true, "contains": true,
	"starts_with": true, "ends_with": true, "lower": true, "upper": true, "trim": true, "visited": true, "visits": true,
	"signal": true}

// MayBeDeclared reports whether a call of the name may be one of a host
// function, now or once a project declares it (FR-EXPR-05): of any name but
// node and those of olderThanHosts. A later built-in's name is one, as a
// project that declared it before keeps its function (Project.Function).
func MayBeDeclared(name string) bool {
	return name != TypeNode && !olderThanHosts[name]
}

// ASTVersion is the ast_version of this package's language (FR-EXPR-04): the
// highest of its constructs', the newest that Check accepts and that a
// runtime must support to evaluate every AST that it accepts.
const ASTVersion = 2

// hostVersion is the ast_version that introduced the call of a host function
// (FR-EXPR-05), a function that the project declares (Function): a runtime
// of an older one takes each call that is not of a built-in for an unknown
// construct.
const hostVersion = 2

// The ast_version that introduced each node kind and operator, or last
// changed what it does (FR-EXPR-04).
var (
	kindVersions = map[Kind]int{
		KindLit: 1, KindVar: 1, KindAttr: 1, KindNodeRef: 1, KindUnary: 1, KindBinary: 1, KindCall: 1,
		KindAssign: 1, KindScript: 1,
	}
	unaryVersions  = map[UnaryOp]int{OpNot: 1, OpNeg: 1}
	binaryVersions = map[BinaryOp]int{
		OpOr: 1, OpAnd: 1, OpEq: 1, OpNe: 1, OpLt: 1, OpLte: 1, OpGt: 1, OpGte: 1, OpAdd: 1, OpSub: 1,
		OpMul: 1, OpDiv: 1, OpMod: 1,
	}
	assignVersions = map[AssignOp]int{
		OpAssign: 1, OpAddAssign: 1, OpSubAssign: 1, OpMulAssign: 1, OpDivAssign: 1, OpModAssign: 1,
	}
)

// VersionOf returns the ast_version of the ASTs, as a snapshot's manifest
// declares it of its expressions' ASTs, and as an expression stores it of its
// own (FR-EXPR-04, PRD §6.4): the highest of the node kinds, the operators,
// the built-ins, and the calls of host functions that they use, or 1, the
// first, for none, so that a project that uses no construct of a newer
// version stays loadable by an older runtime. declares reports whether the
// project declares a host function of a name, whose call is one of it though
// a later version of the language has a built-in of the name
// (Project.Function); a call of what neither has counts as one of a host
// function. It reads ASTs that Check accepted, of constructs that this
// package knows; a node that is none of an AST's at its place, as a nil one
// or one of a type of another package, counts for nothing, nor do its
// children, and a node that it reaches twice once, so that it never reads
// without end.
func VersionOf(declares func(name string) bool, asts ...Node) int {
	type visit struct {
		n  Node
		at place
	}
	v := 1
	seen := make(map[Node]bool)
	var stack []visit
	for _, n := range asts {
		stack = append(stack, visit{n, atRoot})
	}
	for len(stack) > 0 {
		top := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		// check comes first, since a type of another package may be one that
		// a map cannot take as a key.
		if check(top.n, top.at) != nil || seen[top.n] {
			continue
		}
		seen[top.n] = true
		v = max(v, versionOf(declares, top.n))
		eachChild(top.n, func(c Node, at place) { stack = append(stack, visit{c, at}) })
	}
	return v
}

// versionOf returns the ast_version of n's own construct, a node that is not
// nil: of its kind, and of its operator or its function, if it has one, a
// host function's where declares has its name (VersionOf).
func versionOf(declares func(name string) bool, n Node) int {
	v := kindVersions[n.Kind()]
	switch n := n.(type) {
	case *Unary:
		v = max(v, unaryVersions[n.Op])
	case *Binary:
		v = max(v, binaryVersions[n.Op])
	case *Assign:
		v = max(v, assignVersions[n.Op])
	case *Call:
		if b, ok := builtins[n.Function]; ok && !declares(n.Function) {
			return max(v, b.version)
		}
		v = max(v, hostVersion)
	}
	return v
}
