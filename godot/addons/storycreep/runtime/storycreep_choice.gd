@tool
class_name StorycreepChoice
extends RefCounted

## A choice of the node that the flow awaits a choice at (PRD §5.8.5, §8.4.4,
## plan note N110): a connection that leaves the node, whose condition held
## when the flow arrived at it, which choose() takes by its id. get_choices()
## returns the available ones, and get_choices_debug() every connection that
## leaves the node, a hidden one with why. Its text is its connection's
## label, read when text() or bbcode() is called, with its values as they are
## then.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The connection's ID, as cn_…, which choose() takes.
var id := ""
## The ID of the node that the connection leads to: a jumper's, where it
## leads to one, which the flow goes on past, to the jumper's target
## (§5.8.5).
var target_node_id := ""
## The connection's order among those that leave the node, from 0.
var order := 0
## Whether the choice is offered: false only of a hidden choice that
## get_choices_debug() returns.
var available := true
## Why a hidden choice is hidden, in English, as "condition is false: gold >=
## 2", naming its condition's source and the runtime error that it reported,
## if it reported one; "" of an available choice. get_choices_debug() gives
## it in every build of a game.
var hidden_reason := ""

var _runtime = null
var _segments: Array = []


## Returns the choice's text, its connection's label as plain text, laid out
## and with its values as StorycreepNode.text() shows a node's, or "" of a
## connection without a label, and once the runtime that it is of is freed.
func text() -> String:
	return _runtime._plain_of(_segments) if is_instance_valid(_runtime) else ""


## Returns the choice's text as BBCode, as StorycreepNode.bbcode() writes a
## node's.
func bbcode() -> String:
	return _runtime._bbcode_of(_segments) if is_instance_valid(_runtime) else ""
