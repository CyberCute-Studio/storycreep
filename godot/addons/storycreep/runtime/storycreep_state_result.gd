@tool
class_name StorycreepStateResult
extends RefCounted

## What load_state() did with a save state (PRD §8.5, FR-GODOT-07, plan note
## N112), which it returns and state_loaded carries.
##
## The runtime loads a state saved against its snapshot or another of its
## project, a release or a draft, and, where the snapshot has changed since,
## lists what it could not keep of the state as it was saved, each list
## sorted by its code points: a value named by its variable's ID, or by its
## component's ID and its attribute definition's, joined by a slash, as
## cmp_…/atr_…, and a visit count by its node's ID. It refuses a state of
## another version or project, or one that is no save state, changing
## nothing, and says why in error.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## Where load_state started the flow instead of at the state's cursor, at a
## node where the flow can no longer rest (cursor_fallback): at the entry node
## of the cursor's board, at the project's entry, where the snapshot does not
## have the board, or the board has no entry node, or at no node, where the
## snapshot has no entry either, so that the flow has not started. It starts
## the flow as start() starts it there: where that start moves the flow
## nowhere, as at an entry that is a jumper without a target, which it
## reports, the flow has not started either.
const FALLBACK_BOARD := "board"
const FALLBACK_PROJECT := "project"
const FALLBACK_NONE := "none"

## Whether the state was loaded.
var ok := false
## Why it was not, in English, or "".
var error := ""
## The values and the visit counts of the state that its snapshot has no
## variable, runtime attribute, or node of, which were dropped: of a variable
## deleted since, of a component, or of an attribute definition, or of one
## that is no longer runtime, and the visit counts of a node deleted since,
## or of a jumper, which the flow never enters, but for a count that only a
## board whose file does not load may hold, which is kept (load_state).
var dropped := PackedStringArray()
## The snapshot's values that the state holds none of, as of a variable
## added since, which took their values in the snapshot.
var defaulted := PackedStringArray()
## The snapshot's values whose saved values their declarations no longer
## read, as of a variable whose type changed or of an enum whose options did,
## which took their values in the snapshot. A value that its declaration
## reads is kept, and not listed: an int for a float, which it converts, or
## 2.0 for an int, which it reads as 2, since a state does not say the type
## that a value was saved of, and JSON reads every number back as a float.
var retyped := PackedStringArray()
## Where the flow was started instead of at the state's cursor, at a node
## where it can no longer rest, a FALLBACK_, or "" where the cursor loaded,
## or the state has none.
var cursor_fallback := ""
