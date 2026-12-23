---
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
| A connection's condition | expression | no | `bool` |
| A branch output's condition | expression | no | `bool` |
| A node's on-enter and on-exit scripts | script | yes | — |
| A connection's on-traverse script | script | yes | — |
| A value shown in a text | expression | no | any, written as text |

A condition is one expression. A script is a sequence of statements, each an assignment, a call of `signal`, or a call of a function of the game that has an effect, separated by `;` or by line breaks:

```
gold -= 10
has_key = true
signal("door_opened")
```

When the flow leaves a node along a connection, it runs the node's on-exit script, then the connection's on-traverse script, then enters the next node, which counts a visit, and runs its on-enter script; then it evaluates the conditions of the connections that leave that node, to offer the choices whose conditions hold.

## Names

A name is resolved where its expression is, in this order: a variable of the current board, a global variable, or a component. `global.x` names the global variable `x`, and `board.x` the current board's variable `x`. `elara.trust` reads the attribute `trust` of the component `elara`, unless a variable named `elara` hides the component, which `cmp.elara.trust` names whatever hides it. An expression reads only the attributes that are part of the game's state, its runtime attributes. An `enum` attribute is read as a `string`, and a script sets it only with `=` and one of its options. `node("nd_…")` refers to a node, for `visited` and `visits`, which the editor shows as the node's board and title.

A name that resolves to nothing, as a misspelt variable, is an error, which the editor shows with the names that it may have meant.

## Lexical structure

- **Names** of variables, components, and attributes: a letter or `_`, then letters, digits, or `_`, as `gold` or `has_key`, of at most 64 characters. Case matters.
- **Reserved words**, which no name may be: `true`, `false`, `and`, `or`, `not`, `global`, `board`, `null`, `if`, `else`, `elseif`.
- **Integers**: decimal digits, as `42`, from `-9007199254740991` to `9007199254740991` (2<sup>53</sup> − 1), which every runtime holds exactly. A negative number is `-` applied to a literal.
- **Floats**: digits, a point, and digits, with an optional exponent, as `1.5` or `2.0e-3`. `1.`, `.5`, and `1e5` are not numbers.
- **Strings**: in double quotes, on one line, with the escapes `\"`, `\\`, `\n`, `\t`, `\r`, and `\uXXXX`, of at most 4096 characters.
- **Comments**: `//` to the end of the line.
- **Line breaks** are white space in a condition. In a script, a line break outside parentheses ends a statement after a name, a literal, or `)`; after an operator, a `,`, or an opening parenthesis, and anywhere inside parentheses, the statement goes on on the next line. `;` ends a statement too.

## Grammar

In EBNF: `{ … }` repeats, `[ … ]` is optional, and `(* … *)` is a comment. `IDENT`, `INT`, `FLOAT`, and `STRING` are the names, integers, floats, and strings above.

```ebnf
script          = { terminator | statement terminator } [ statement ] ;
terminator      = ";" | NEWLINE ;                  (* a line break that ends a statement, see Lexical structure *)
statement       = assignment | call_statement ;
assignment      = lvalue assign_op expression ;
assign_op       = "=" | "+=" | "-=" | "*=" | "/=" | "%=" ;
lvalue          = qualified_name ;
call_statement  = call ;

condition       = expression ;                     (* must be pure and of type bool *)

expression      = or_expr ;
or_expr         = and_expr { ( "||" | "or" ) and_expr } ;
and_expr        = equality { ( "&&" | "and" ) equality } ;
equality        = comparison { ( "==" | "!=" ) comparison } ;
comparison      = additive { ( "<" | "<=" | ">" | ">=" ) additive } ;
additive        = multiplicative { ( "+" | "-" ) multiplicative } ;
multiplicative  = unary { ( "*" | "/" | "%" ) unary } ;
unary           = [ "!" | "not" | "-" ] primary ;
primary         = literal | node_ref | call | qualified_name | "(" expression ")" ;
call            = IDENT "(" [ expression { "," expression } ] ")" ;
node_ref        = "node" "(" STRING ")" ;          (* the STRING holds a node's ID *)
qualified_name  = IDENT [ "." IDENT ] | "cmp" "." IDENT "." IDENT
                | ( "global" | "board" ) "." IDENT ;   (* see Names *)
literal         = INT | FLOAT | STRING | "true" | "false" ;
```

A unary operator applies to a primary, so `-(-x)` is read and `--x` is not. `node(…)` refers to a node: its one argument is a string literal of the node's ID. A name of three parts starts with `cmp`.

## Operators

From the lowest precedence to the highest. The operators of a level are read from left to right, and parentheses group as usual. `and`, `or`, and `not` are the same operators as `&&`, `||`, and `!`.

| Level | Operator | Takes and gives |
| --- | --- | --- |
| 1 | `\|\|`, `or` | `bool`s; whether either is `true`, evaluating the right one only if the left one is `false` |
| 2 | `&&`, `and` | `bool`s; whether both are `true`, evaluating the right one only if the left one is `true` |
| 3 | `==` | two values of one type, an `int` widened to a `float`; whether they are equal |
| 3 | `!=` | two values of one type, an `int` widened to a `float`; whether they differ |
| 4 | `<` | two numbers, or two `string`s, compared by code point; a `bool` |
| 4 | `<=` | as `<` |
| 4 | `>` | as `<` |
| 4 | `>=` | as `<` |
| 5 | `+` | two numbers, or two `string`s, which it joins |
| 5 | `-` | two numbers |
| 6 | `*` | two numbers |
| 6 | `/` | two numbers; of two `int`s, an `int` truncated toward zero |
| 6 | `%` | two `int`s; the remainder, of the sign of the left one |
| 7 | `!`, `not` | a `bool`; its negation |
| 7 | `-` | a number; its negation |

A script assigns a variable or a runtime attribute with one of these, where `x op= v` is `x = x op v`:

`=`, `+=`, `-=`, `*=`, `/=`, `%=`

## Types

`bool`, `int`, `float`, and `string`. There is no null: every variable and every runtime attribute has a default, and always has a value.

| Rule | Behaviour |
| --- | --- |
| An `int` where a `float` is read | widened to a `float` |
| A `float` where an `int` is read | an error; convert it with `to_int` |
| `+` of a `string` and a number | an error; convert the number with `to_string` |
| `==` of a `string` and a number | an error, as of any two types |
| `!`, `&&`, `\|\|` of anything but `bool` | an error: no value is true or false but a `bool` |
| An assignment | of the target's type, an `int` widened for a `float`, so `gold += 1.5` of an `int` `gold` is an error |

The editor shows a type error over the operand that does not fit, with its type and the types that its place takes.

## Built-in functions

Every function but `signal` is pure: a condition may call it, and a call of it alone is no statement. `signal` is a statement of a script, which no condition may call.

| Call | Takes | Gives | What it does |
| --- | --- | --- | --- |
| `abs(x)` | `x`: `int` or `float` | an `int` of an `int`, and otherwise a `float` | `x` without its sign. |
| `ceil(x)` | `x`: `int` or `float` | `int` | The least `int` that is not less than `x`. Beyond an `int`'s range, it gives `0` and the runtime error `integer_overflow`. |
| `clamp(x, lo, hi)` | `x`: `int` or `float`; `lo`: `int` or `float`; `hi`: `int` or `float` | an `int` of `int`s, and otherwise a `float` | `x` held between `lo` and `hi`: `min(max(x, lo), hi)`, which is `hi` when `lo` is greater than `hi`. |
| `contains(s, sub)` | `s`: `string`; `sub`: `string` | `bool` | Whether `sub` is part of `s`, compared code point by code point, without normalising, so that case matters, and an empty `sub` is part of every string. |
| `ends_with(s, suffix)` | `s`: `string`; `suffix`: `string` | `bool` | Whether `s` ends with `suffix`, compared as `contains` compares. |
| `floor(x)` | `x`: `int` or `float` | `int` | The greatest `int` that is not greater than `x`. Beyond an `int`'s range, it gives `0` and the runtime error `integer_overflow`. |
| `len(s)` | `s`: `string` | `int` | How many characters `s` has, counted as Unicode code points. |
| `lower(s)` | `s`: `string` | `string` | `s` in lower case, each character mapped on its own by Unicode's simple case mapping. |
| `max(a, b)` | `a`: `int` or `float`; `b`: `int` or `float` | an `int` of `int`s, and otherwise a `float` | The greater of `a` and `b`. |
| `min(a, b)` | `a`: `int` or `float`; `b`: `int` or `float` | an `int` of `int`s, and otherwise a `float` | The smaller of `a` and `b`. |
| `round(x)` | `x`: `int` or `float` | `int` | `x` rounded to the nearest `int`, a half away from zero: `round(2.5)` is `3`, and `round(-2.5)` is `-3`. Beyond an `int`'s range, it gives `0` and the runtime error `integer_overflow`. |
| `signal(name[, value])` | `name`: `string`; `value`: any value | nothing: a statement of a script | Emits a narrative signal, with an optional value, for the game to react to. `name` is a string literal of a character or more, never a variable, so that the project lists every signal that it emits. |
| `starts_with(s, prefix)` | `s`: `string`; `prefix`: `string` | `bool` | Whether `s` starts with `prefix`, compared as `contains` compares. |
| `to_float(x)` | `x`: `int`, `float`, or `string` | `float` | A number, or a string of a number, digits with an optional sign, an optional point and digits, and an optional exponent, as `-1.5` or `2e3`, and nothing else, as a `float`. Any other string, as `inf`, `.5`, `5.`, or `" 3"`, gives `0.0` and the runtime error `conversion_failed`, and one beyond a `float`'s range, as `"1e400"`, gives `0.0` and the runtime error `float_not_finite`. |
| `to_int(x)` | `x`: `int`, `float`, or `string` | `int` | A number truncated toward zero, or a string of an integer, the digits `0` to `9` with an optional `+` or `-` and nothing else, as an `int`. Any other string, as `"1.5"` or `" 3"`, gives `0` and the runtime error `conversion_failed`, and a value beyond an `int`'s range gives `0` and the runtime error `integer_overflow`. |
| `to_string(x)` | `x`: any value | `string` | Any value as a `string`, written alike by every runtime: `true`, `42`, `1.5`. A whole `float` keeps a point, as `2.0`, and one whose magnitude is `1e21` or more, or is less than `0.000001` but not `0`, has an exponent, as `1e+21` or `1.5e-7`. A `string` is itself. |
| `trim(s)` | `s`: `string` | `string` | `s` without the white space at its start and at its end: the characters of Unicode's `White_Space`, as spaces, tabs, line breaks, and no-break spaces, which a zero width space, U+200B, and a byte order mark, U+FEFF, are not. |
| `upper(s)` | `s`: `string` | `string` | `s` in upper case, each character mapped on its own by Unicode's simple case mapping, so that `upper("ß")` is `"ß"`, not `"SS"`. |
| `visited(node)` | `node`: a node reference, `node("nd_…")` | `bool` | Whether the flow has entered the node at least once. The node is not a jumper, which the flow never enters. |
| `visits(node)` | `node`: a node reference, `node("nd_…")` | `int` | How many times the flow has entered the node. The node is not a jumper, which the flow never enters. |

## Functions of the game

A project may declare functions that the game provides, each with its name, its parameters and their types, the type of what it gives, `bool`, `int`, `float`, or `string`, and whether it is pure. An expression calls one as it calls a built-in function, with a value for every parameter, an `int` widened where a `float` is declared, and the editor checks the call against the declaration:

```
has_item("lantern") && reputation("guild") >= 3
```

A **pure** function has no effect, and gives the same value for the same arguments until something in the game or the story changes, so a condition may call it, and a script wherever it reads a value, but a call of it alone is no statement. A function that is **not pure** may change something in the game, or give a random value, so no condition may call it: a script does, as a value or as a statement, which drops what the function gives:

```
gold += open_chest("cellar")
play_sound("chest")
```

A function's name is that of no built-in function. In play mode, each function gives the value that you set for it in the inspector, at first `false`, `0`, `0.0`, or `""`; in Godot, the game registers a callable for each function with `register_function`.

## Limits

The editor and the server refuse an expression beyond these, so that no published project reaches them in a game.

| Limit | Value |
| --- | --- |
| How deeply an expression nests | 64 |
| Parts of one expression: values, names, operators, and calls | 512 |
| Statements of a script | 64 |
| Arguments of a call | 8 |
| Calls of `signal` in a script | 8 |
| Characters of a string | 4096 |
| Characters of a name | 64 |
| Steps of an evaluation | 10000 |

## Errors at runtime

An error while a game evaluates an expression never stops the game. The operation that fails gives its type's zero value, `false`, `0`, `0.0`, or `""`, which the expression goes on with, so that `1 / 0 + 5` is `5`, and the runtime reports the error with its code, the board, the node, and the expression's source. In strict mode, which play mode always uses and the Godot addon uses by default in debug builds, the story halts there too, so that the error is noticed.

| Code | When |
| --- | --- |
| `division_by_zero` | `/` by `0` or `0.0`, or `%` by `0`. |
| `integer_overflow` | An `int` result beyond ±9007199254740991, as of arithmetic, of `floor`, `ceil`, or `round` of a `float`, or of `to_int` of a string or a `float`. |
| `float_not_finite` | A `float` result that is not a finite number, as of `to_float("1e400")`. |
| `string_too_long` | A `string` result of more than 4096 characters, which only `+` can give. |
| `conversion_failed` | `to_int` of a string that is not an integer, or `to_float` of one that is not a number. |
| `function_unregistered` | A call of a function of the game that the game did not register. |
| `function_result_invalid` | A call of a function of the game that gave no value of its declared type, as a `string` of a function that gives an `int`, or a value that no expression holds, as an `int` beyond ±9007199254740991, a `float` that is not a finite number, or a `string` of more than 4096 characters, or that does not take the call's arguments. A statement's call drops what the function gives, so it has this error only of a function that does not take its arguments. |
| `step_budget_exceeded` | An evaluation of more than 10000 steps, which no expression that compiles reaches. |

This reference describes version 2 of the expressions' syntax tree. The `astVersion` that a published project declares is the highest version that its expressions use, 2 if they call a function of the game, and a runtime must support it to load the project.
