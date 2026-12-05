@tool
class_name StorycreepNode
extends RefCounted

## A node of a Storycreep project's narrative, as the runtime hands it to a
## game (PRD §8.4.4, plan note N110): current_node() returns the node that the
## flow is at, and node_entered and node_ready carry the node that they are
## of. Its fields say what the node is, as its board's file holds it; its
## text, which may show the values of variables and attributes
## (FR-TEXT-02), is read when text() or bbcode() is called, with the values
## as they are then, so that a value that a game sets while the flow awaits a
## choice shows at once (§5.8.5).
##
## A branch is the current node only where the flow ended at it (§5.8.5): it
## has no kind, speaker, tags, or text.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The node's ID, as nd_….
var id := ""
## The ID of the board that it is on.
var board_id := ""
## Its title, or "" for none.
var title := ""
## "dialogue" or "narration" of an element, or "" of a branch.
var kind := ""
## Who speaks it, the component that is its speaker: {"id", "key", "name",
## "image_path": the path of the component's image in the snapshot's
## directory, as res://storycreep/assets/….webp, where the snapshot holds its
## file, or ""}, or {} for none.
var speaker := {}
## Whether it is an ending, at which the flow ends (§5.8.5).
var is_ending := false
## Its tags, in their order.
var tags := PackedStringArray()

var _runtime = null
var _segments: Array = []


## Returns the node's text, as plain text, its values resolved as they are
## now, each as to_string writes it, or a number with its format specifier's
## digits (§5.8.9), and each mention as its component's name: "" of a node
## without text, and once the runtime that it is of is freed.
func text() -> String:
	return _runtime._plain_of(_segments) if is_instance_valid(_runtime) else ""


## Returns the node's text as BBCode for a RichTextLabel: as text() lays it
## out, with its marks as tags, as [b] or [url=…], and each [ that it shows
## as [lb].
func bbcode() -> String:
	return _runtime._bbcode_of(_segments) if is_instance_valid(_runtime) else ""


## Returns the segments of the node's text, as its board's file holds them
## (schema/rich-text/README.md), read-only, for a game that renders them
## itself, or [] of a node without text.
func segments() -> Array:
	return _segments
