@tool
extends RefCounted

## What the addon knows of the expression language (PRD §5.8.4, §6.4,
## FR-EXPR-04): its ast_version, the newest whose constructs a runtime of the
## addon must evaluate, which a snapshot's astVersion above is refused for as
## ast_unsupported, and the names of its built-in functions, which an AST's
## call of another name is refused for as unknown_construct, unless the
## snapshot declares a host function of it (FR-EXPR-05). Validate
## (editor/validate/validate.gd, plan item 100) and the runtime's loader
## (loader.gd, item 102) check a snapshot against them, and so will its
## evaluator (item 103). A test of the server holds both to the Go language's
## (server/internal/godot, expr.ASTVersion and expr.Builtins).
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The ast_version of the language that the addon evaluates.
const AST_VERSION := 2

## The names of the built-in functions, sorted.
const FUNCTIONS := [
	"abs",
	"ceil",
	"clamp",
	"contains",
	"ends_with",
	"floor",
	"len",
	"lower",
	"max",
	"min",
	"round",
	"signal",
	"starts_with",
	"to_float",
	"to_int",
	"to_string",
	"trim",
	"upper",
	"visited",
	"visits",
]
