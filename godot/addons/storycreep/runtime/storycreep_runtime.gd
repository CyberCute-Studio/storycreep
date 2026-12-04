class_name StorycreepRuntime
extends Node

## The node that runs a Storycreep project's narrative in a game (PRD §8.4.2,
## plan note N109): load_project loads a snapshot, as StorycreepProject.load
## does, and reports one that does not load with runtime_error. Its flow, its
## state, and the rest of §8.4's API are plan item 103's.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Loader := preload("loader.gd")
const Reader := preload("reader.gd")

## Reported of a problem as the runtime runs (§8.4.3): its code, as
## schema_unsupported, a message, in English, and its context. A load that
## fails reports exactly one, with the context that StorycreepProject.load
## gives its error, and loads nothing (§7.9).
signal runtime_error(code: String, message: String, context: Dictionary)

var _project: StorycreepProject = null


## Loads the snapshot in the directory path, as StorycreepProject.load does,
## and returns OK, or, where it does not load, reports why with runtime_error,
## once, holds no project, and returns ERR_FILE_UNRECOGNIZED for a snapshot
## of a version that the runtime does not read (schema_unsupported,
## ast_unsupported, FR-SYNC-07 AC3, FR-EXPR-04 AC4), ERR_FILE_CANT_READ for a
## file that is not there or cannot be read (file_unreadable), and else
## ERR_INVALID_DATA (schema_invalid, unknown_construct).
func load_project(path: String = "res://storycreep/") -> Error:
	var error := {}
	_project = StorycreepProject._load(path, error, _reader())
	if _project != null:
		return OK
	runtime_error.emit(error.code, error.message, error.context)
	var code := String(error.code)
	if code == Loader.SCHEMA_UNSUPPORTED or code == Loader.AST_UNSUPPORTED:
		return ERR_FILE_UNRECOGNIZED
	if code == Loader.FILE_UNREADABLE:
		return ERR_FILE_CANT_READ
	return ERR_INVALID_DATA


## Returns what the loaded snapshot is: {"id": its snapshot ID, "version",
## each "" for the working draft, "channel": release or draft,
## "schema_version", "is_draft"}, or {} where no project is loaded.
func snapshot_info() -> Dictionary:
	if _project == null:
		return {}
	return {"id": _project.snapshot_id, "version": _project.version,
		"channel": "draft" if _project.is_draft else "release", "schema_version": _project.schema_version,
		"is_draft": _project.is_draft}


# _reader returns how load_project reads a snapshot: a new Reader, whose
# registry reads version 1 alone, or, in a test's runtime, the test's.
func _reader():
	return Reader.new()
