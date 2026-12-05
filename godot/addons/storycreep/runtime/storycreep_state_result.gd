@tool
class_name StorycreepStateResult
extends RefCounted

## What load_state() did with a save state (PRD §8.5, plan note N110), which
## it returns and state_loaded carries.
##
## The runtime loads a state saved against its own snapshot, as the Go
## reference runtime does, and refuses any other, changing nothing: a state
## of another version, project, or snapshot, or one that does not hold what
## its snapshot does, each value of its declared type. Loading a state saved
## against another snapshot, with dropped, defaulted, and retyped entries and
## a cursor's fallback, is plan item 105's (FR-GODOT-07), whose lists these
## are, empty until then.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## Whether the state was loaded.
var ok := false
## Why it was not, in English, or "".
var error := ""
## The entries of the state that its snapshot no longer has, which were
## dropped (FR-GODOT-07).
var dropped := PackedStringArray()
## The entries of the snapshot that the state did not hold, which took their
## defaults.
var defaulted := PackedStringArray()
## The entries whose type changed, which were converted or defaulted.
var retyped := PackedStringArray()
## Where the flow was put when the state's cursor names a node that its
## snapshot no longer has, or "".
var cursor_fallback := ""
