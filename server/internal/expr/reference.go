package expr

import (
	"fmt"
	"strings"

	"github.com/CyberCute-Studio/storycreep/server/internal/ident"
	"github.com/CyberCute-Studio/storycreep/server/internal/semantics"
)

// ReferencePath is where Reference is written, from the repository's root:
// a page of the public site's documentation (PRD FR-PUB-06), which
// TestReference holds to Reference, so that the reference cannot drift from
// the language that this package reads (AC1).
const ReferencePath = "web/site/src/content/docs/reference/expression-language.md"

// spellings are how the source writes the tokens of the operators, by their
// kinds, the symbol first and then the word, if it has one, which
// TestSpellings holds to what the lexer reads.
var spellings = map[tokenKind][]string{
	tOr: {"||", "or"}, tAnd: {"&&", "and"}, tNot: {"!", "not"},
	tEq: {"=="}, tNe: {"!="}, tLt: {"<"}, tLe: {"<="}, tGt: {">"}, tGe: {">="},
	tPlus: {"+"}, tMinus: {"-"}, tStar: {"*"}, tSlash: {"/"}, tPercent: {"%"},
	tAssign: {"="}, tAddAssign: {"+="}, tSubAssign: {"-="}, tMulAssign: {"*="}, tDivAssign: {"/="},
	tModAssign: {"%="},
}

// operatorDocs say what each binary operator takes and gives, as the
// reference's table of operators says it.
var operatorDocs = map[BinaryOp]string{
	OpOr:  "`bool`s; whether either is `true`, evaluating the right one only if the left one is `false`",
	OpAnd: "`bool`s; whether both are `true`, evaluating the right one only if the left one is `true`",
	OpEq:  "two values of one type, an `int` widened to a `float`; whether they are equal",
	OpNe:  "two values of one type, an `int` widened to a `float`; whether they differ",
	OpLt:  "two numbers, or two `string`s, compared by code point; a `bool`",
	OpLte: "as `<`",
	OpGt:  "as `<`",
	OpGte: "as `<`",
	OpAdd: "two numbers, or two `string`s, which it joins",
	OpSub: "two numbers",
	OpMul: "two numbers",
	OpDiv: "two numbers; of two `int`s, an `int` truncated toward zero",
	OpMod: "two `int`s; the remainder, of the sign of the left one",
}

// limitRows are the limits of an expression (§5.8.6), as the reference lists
// them, which TestReferenceTables holds to the constants Max… of this
// package.
var limitRows = []struct {
	name  string
	value int
}{
	{"How deeply an expression nests", MaxDepth},
	{"Parts of one expression: values, names, operators, and calls", MaxNodes},
	{"Statements of a script", MaxStatements},
	{"Arguments of a call", MaxArguments},
	{"Calls of `signal` in a script", MaxSignals},
	{"Characters of a string", MaxStringLength},
	{"Characters of a name", MaxIdentifierLength},
	{"Steps of an evaluation", MaxSteps},
}

// runtimeErrors are the runtime errors of an evaluation (§5.8.7), with what
// each is, as the reference lists them, which TestReferenceTables holds to
// the runtime errors that this package and semantics declare.
var runtimeErrors = []struct {
	code semantics.RuntimeError
	doc  string
}{
	{semantics.DivisionByZero, "`/` by `0` or `0.0`, or `%` by `0`."},
	{semantics.IntegerOverflow, fmt.Sprintf("An `int` result beyond ±%d, as of arithmetic, of `floor`, `ceil`, or `round` of a `float`, or of `to_int` of a string or a `float`.", semantics.MaxInt)},
	{semantics.FloatNotFinite, "A `float` result that is not a finite number, as of `to_float(\"1e400\")`."},
	{semantics.StringTooLong, fmt.Sprintf("A `string` result of more than %d characters, which only `+` can give.", MaxStringLength)},
	{semantics.ConversionFailed, "`to_int` of a string that is not an integer, or `to_float` of one that is not a number."},
	{FunctionUnregistered, "A call of a function of the game that the game did not register."},
	{FunctionResultInvalid, fmt.Sprintf("A call of a function of the game that gave no value of its declared type, as a `string` of a function that gives an `int`, or a value that no expression holds, as an `int` beyond ±%d, a `float` that is not a finite number, or a `string` of more than %d characters, or that does not take the call's arguments. A statement's call drops what the function gives, so it has this error only of a function that does not take its arguments.", semantics.MaxInt, MaxStringLength)},
	{StepBudgetExceeded, fmt.Sprintf("An evaluation of more than %d steps, which no expression that compiles reaches.", MaxSteps)},
}

// typeNamesOf returns the types of s as the reference writes them, each in
// code, joined as a list: "`int` or `float`".
func typeNamesOf(s typeSet) string {
	if s == tyValue {
		return "any value"
	}
	if s == tyNode {
		return "a node reference, `node(\"nd_…\")`"
	}
	names := s.names()
	for i, n := range names {
		names[i] = "`" + n + "`"
	}
	switch len(names) {
	case 1:
		return names[0]
	case 2:
		return names[0] + " or " + names[1]
	}
	return strings.Join(names[:len(names)-1], ", ") + ", or " + names[len(names)-1]
}

// call returns how the reference writes a call of the built-in name: its
// parameters, of which the optional ones are in brackets.
func (b builtin) call(name string) string {
	required := len(b.params) - b.optional
	call := name + "(" + strings.Join(b.args[:required], ", ")
	for _, a := range b.args[required:] {
		call += "[, " + a + "]"
	}
	return call + ")"
}

// takesDoc returns what the reference says the built-in's parameters take.
func (b builtin) takesDoc() string {
	var parts []string
	for i, p := range b.params {
		parts = append(parts, fmt.Sprintf("`%s`: %s", b.args[i], typeNamesOf(p)))
	}
	return strings.Join(parts, "; ")
}

// returnsDoc returns what the reference says the built-in gives.
func (b builtin) returnsDoc() string {
	switch {
	case b.effect:
		return "nothing: a statement of a script"
	case b.result == 0 && len(b.params) == 1:
		return "an `int` of an `int`, and otherwise a `float`"
	case b.result == 0:
		return "an `int` of `int`s, and otherwise a `float`"
	}
	return typeNamesOf(b.result)
}

// cell escapes s for a cell of a Markdown table, whose columns | separates,
// in code too.
func cell(s string) string {
	return strings.ReplaceAll(s, "|", `\|`)
}

// codes returns the words of ws, each in code, joined by commas.
func codes(ws []string) string {
	coded := make([]string, len(ws))
	for i, w := range ws {
		coded[i] = "`" + w + "`"
	}
	return strings.Join(coded, ", ")
}

// Reference returns the expression language's reference, a page of the
// public site's documentation, at ReferencePath (PRD FR-PUB-06), generated
// from what this package reads and checks: its grammar (Grammar), its
// reserved words, its operators by their precedence, as the parser reads
// them, its built-in functions with their types, its limits, and its
// runtime errors, so that the page cannot drift from the language (AC1).
func Reference() string {
	var b strings.Builder
	b.WriteString(referenceIntro)

	b.WriteString("## Lexical structure\n\n")
	fmt.Fprintf(&b, "- **Names** of variables, components, and attributes: a letter or `_`, then letters, digits, or `_`, as `gold` or `has_key`, of at most %d characters. Case matters.\n", MaxIdentifierLength)
	fmt.Fprintf(&b, "- **Reserved words**, which no name may be: %s.\n", codes(ident.ReservedWords()))
	fmt.Fprintf(&b, "- **Integers**: decimal digits, as `42`, from `-%[1]d` to `%[1]d` (2<sup>53</sup> − 1), which every runtime holds exactly. A negative number is `-` applied to a literal.\n", semantics.MaxInt)
	b.WriteString("- **Floats**: digits, a point, and digits, with an optional exponent, as `1.5` or `2.0e-3`. `1.`, `.5`, and `1e5` are not numbers.\n")
	fmt.Fprintf(&b, "- **Strings**: in double quotes, on one line, with the escapes `\\\"`, `\\\\`, `\\n`, `\\t`, `\\r`, and `\\uXXXX`, of at most %d characters.\n", MaxStringLength)
	b.WriteString("- **Comments**: `//` to the end of the line.\n")
	b.WriteString("- **Line breaks** are white space in a condition. In a script, a line break outside parentheses ends a statement after a name, a literal, or `)`; after an operator, a `,`, or an opening parenthesis, and anywhere inside parentheses, the statement goes on on the next line. `;` ends a statement too.\n\n")

	b.WriteString("## Grammar\n\n")
	b.WriteString("In EBNF: `{ … }` repeats, `[ … ]` is optional, and `(* … *)` is a comment. `IDENT`, `INT`, `FLOAT`, and `STRING` are the names, integers, floats, and strings above.\n\n")
	b.WriteString("```ebnf\n")
	// The grammar's comments point at the PRD's sections, which are this
	// page's.
	b.WriteString(strings.NewReplacer("§5.8.1", "see Lexical structure", "see resolution", "see Names").Replace(Grammar))
	b.WriteString("```\n\n")
	b.WriteString("A unary operator applies to a primary, so `-(-x)` is read and `--x` is not. `node(…)` refers to a node: its one argument is a string literal of the node's ID. A name of three parts starts with `cmp`.\n\n")

	b.WriteString("## Operators\n\n")
	b.WriteString("From the lowest precedence to the highest. The operators of a level are read from left to right, and parentheses group as usual. `and`, `or`, and `not` are the same operators as `&&`, `||`, and `!`.\n\n")
	b.WriteString("| Level | Operator | Takes and gives |\n| --- | --- | --- |\n")
	for i, level := range levels {
		for kind, op := range level {
			if op == "" {
				continue
			}
			fmt.Fprintf(&b, "| %d | %s | %s |\n", i+1, cell(codes(spellings[tokenKind(kind)])), cell(operatorDocs[op]))
		}
	}
	fmt.Fprintf(&b, "| %d | %s | a `bool`; its negation |\n", len(levels)+1, cell(codes(spellings[tNot])))
	fmt.Fprintf(&b, "| %d | %s | a number; its negation |\n\n", len(levels)+1, cell(codes(spellings[tMinus])))
	b.WriteString("A script assigns a variable or a runtime attribute with one of these, where `x op= v` is `x = x op v`:\n\n")
	var assigns []string
	for _, k := range []tokenKind{tAssign, tAddAssign, tSubAssign, tMulAssign, tDivAssign, tModAssign} {
		assigns = append(assigns, spellings[k]...)
	}
	fmt.Fprintf(&b, "%s\n\n", codes(assigns))
	b.WriteString(referenceTypes)

	b.WriteString("## Built-in functions\n\n")
	b.WriteString("Every function but `signal` is pure: a condition may call it, and a call of it alone is no statement. `signal` is a statement of a script, which no condition may call.\n\n")
	b.WriteString("| Call | Takes | Gives | What it does |\n| --- | --- | --- | --- |\n")
	for _, name := range Builtins() {
		f := builtins[name]
		fmt.Fprintf(&b, "| `%s` | %s | %s | %s |\n", cell(f.call(name)), cell(f.takesDoc()), cell(f.returnsDoc()), cell(f.doc))
	}
	b.WriteString("\n")

	b.WriteString(referenceFunctions)

	b.WriteString("## Limits\n\n")
	b.WriteString("The editor and the server refuse an expression beyond these, so that no published project reaches them in a game.\n\n")
	b.WriteString("| Limit | Value |\n| --- | --- |\n")
	for _, l := range limitRows {
		fmt.Fprintf(&b, "| %s | %d |\n", l.name, l.value)
	}
	b.WriteString("\n")

	b.WriteString("## Errors at runtime\n\n")
	b.WriteString("An error while a game evaluates an expression never stops the game. The operation that fails gives its type's zero value, `false`, `0`, `0.0`, or `\"\"`, which the expression goes on with, so that `1 / 0 + 5` is `5`, and the runtime reports the error with its code, the board, the node, and the expression's source. In strict mode, which play mode always uses and the Godot addon uses by default in debug builds, the story halts there too, so that the error is noticed.\n\n")
	b.WriteString("| Code | When |\n| --- | --- |\n")
	for _, e := range runtimeErrors {
		fmt.Fprintf(&b, "| `%s` | %s |\n", e.code, cell(e.doc))
	}
	b.WriteString("\n")
	fmt.Fprintf(&b, "This reference describes version %d of the expressions' syntax tree. The `astVersion` that a published project declares is the highest version that its expressions use, %d if they call a function of the game, and a runtime must support it to load the project.\n", ASTVersion, hostVersion)
	return b.String()
}

const referenceIntro = `---
title: Expression language
description: The language of conditions and scripts, with its syntax, operators, types, functions, and limits.
section: reference
order: 10
---

<!-- Generated from server/internal/expr. Do not edit; run
     "go test ./internal/expr -run TestReference -update" in server/ instead. -->

Conditions and scripts are written in a small language that gates choices and changes the story's state, and nothing else. It has no loops, no functions written in it, and no collections, and it reads nothing but the project's variables, its components' attributes, the built-in functions below, and the functions of the game that the project declares, so every expression ends, and every runtime evaluates it alike: the editor's play mode, the server, and the Godot addon.

## Where expressions are used

| Place | Kind | May change the state | Type |
| --- | --- | --- | --- |
| A connection's condition | expression | no | ` + "`bool`" + ` |
| A branch output's condition | expression | no | ` + "`bool`" + ` |
| A node's on-enter and on-exit scripts | script | yes | — |
| A connection's on-traverse script | script | yes | — |
| A value shown in a text | expression | no | any, written as text |

A condition is one expression. A script is a sequence of statements, each an assignment, a call of ` + "`signal`" + `, or a call of a function of the game that has an effect, separated by ` + "`;`" + ` or by line breaks:

` + "```" + `
gold -= 10
has_key = true
signal("door_opened")
` + "```" + `

When the flow leaves a node along a connection, it runs the node's on-exit script, then the connection's on-traverse script, then enters the next node, which counts a visit, and runs its on-enter script; then it evaluates the conditions of the connections that leave that node, to offer the choices whose conditions hold.

## Names

A name is resolved where its expression is, in this order: a variable of the current board, a global variable, or a component. ` + "`global.x`" + ` names the global variable ` + "`x`" + `, and ` + "`board.x`" + ` the current board's variable ` + "`x`" + `. ` + "`elara.trust`" + ` reads the attribute ` + "`trust`" + ` of the component ` + "`elara`" + `, unless a variable named ` + "`elara`" + ` hides the component, which ` + "`cmp.elara.trust`" + ` names whatever hides it. An expression reads only the attributes that are part of the game's state, its runtime attributes. An ` + "`enum`" + ` attribute is read as a ` + "`string`" + `, and a script sets it only with ` + "`=`" + ` and one of its options. ` + "`node(\"nd_…\")`" + ` refers to a node, for ` + "`visited`" + ` and ` + "`visits`" + `, which the editor shows as the node's board and title.

A name that resolves to nothing, as a misspelt variable, is an error, which the editor shows with the names that it may have meant.

`

const referenceFunctions = `## Functions of the game

A project may declare functions that the game provides, each with its name, its parameters and their types, the type of what it gives, ` + "`bool`" + `, ` + "`int`" + `, ` + "`float`" + `, or ` + "`string`" + `, and whether it is pure. An expression calls one as it calls a built-in function, with a value for every parameter, an ` + "`int`" + ` widened where a ` + "`float`" + ` is declared, and the editor checks the call against the declaration:

` + "```" + `
has_item("lantern") && reputation("guild") >= 3
` + "```" + `

A **pure** function has no effect, and gives the same value for the same arguments until something in the game or the story changes, so a condition may call it, and a script wherever it reads a value, but a call of it alone is no statement. A function that is **not pure** may change something in the game, or give a random value, so no condition may call it: a script does, as a value or as a statement, which drops what the function gives:

` + "```" + `
gold += open_chest("cellar")
play_sound("chest")
` + "```" + `

A function's name is that of no built-in function. In play mode, each function gives the value that you set for it in the inspector, at first ` + "`false`" + `, ` + "`0`" + `, ` + "`0.0`" + `, or ` + "`\"\"`" + `; in Godot, the game registers a callable for each function with ` + "`register_function`" + `.

`

const referenceTypes = `## Types

` + "`bool`" + `, ` + "`int`" + `, ` + "`float`" + `, and ` + "`string`" + `. There is no null: every variable and every runtime attribute has a default, and always has a value.

| Rule | Behaviour |
| --- | --- |
| An ` + "`int`" + ` where a ` + "`float`" + ` is read | widened to a ` + "`float`" + ` |
| A ` + "`float`" + ` where an ` + "`int`" + ` is read | an error; convert it with ` + "`to_int`" + ` |
| ` + "`+`" + ` of a ` + "`string`" + ` and a number | an error; convert the number with ` + "`to_string`" + ` |
| ` + "`==`" + ` of a ` + "`string`" + ` and a number | an error, as of any two types |
| ` + "`!`" + `, ` + "`&&`" + `, ` + "`\\|\\|`" + ` of anything but ` + "`bool`" + ` | an error: no value is true or false but a ` + "`bool`" + ` |
| An assignment | of the target's type, an ` + "`int`" + ` widened for a ` + "`float`" + `, so ` + "`gold += 1.5`" + ` of an ` + "`int`" + ` ` + "`gold`" + ` is an error |

The editor shows a type error over the operand that does not fit, with its type and the types that its place takes.

`
