@tool
extends RefCounted

## Validate run off the editor's main thread (PRD FR-GODOT-04): a thread
## reads the game's files and checks them (validate.gd), so that the editor
## never waits for the check of a large project's files; finished then tells
## the main thread what it found. Cancel stops it at its next look, and wait
## waits for its thread, which its owner does before it lets go of it, as
## when the dock leaves the tree, or before anything moves the files that it
## reads: Windows refuses to move a file that is open.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Validate := preload("validate.gd")

## Emitted on the main thread once the job ends, with what Validate.run
## returned, and "msec", how long the job took, in milliseconds. A job whose
## thread the system cannot start, as one short of memory, ends at once with
## {"ok": false, "state": NOT_STARTED}.
signal finished(result: Dictionary)

## The state of a job whose thread the system could not start.
const NOT_STARTED := "not_started"

var _thread := Thread.new()
var _mutex := Mutex.new()
var _cancelled := false
var _running := false
var _started := 0


## Starts the validation of the game's files in dir, as Validate.run takes
## them, with the versions that versions reads, the export presets of the
## file at presets, and the policy pin of the connection settings' file at
## connection, or of dir's connection.json for "".
func start(dir: String, versions, presets: String, connection: String = "") -> void:
	_running = true
	_started = Time.get_ticks_msec()
	if _thread.start(_run.bind(dir, versions, presets, connection)) != OK:
		call_deferred("_done", {"ok": false, "state": NOT_STARTED, "manifest": {}, "errors": [], "warnings": [],
			"more": 0})


## Whether the job runs: it started, and has not told finished.
func running() -> bool:
	return _running


## Stops the job at its next look at whether it was cancelled. It then tells
## finished that it was, unless it ended first.
func cancel() -> void:
	_mutex.lock()
	_cancelled = true
	_mutex.unlock()


## Waits for the job's thread to end, as its owner does before it lets go of
## the job. A job that its owner waited for tells finished nothing.
func wait() -> void:
	if _thread.is_started():
		_thread.wait_to_finish()
	_running = false


func _is_cancelled() -> bool:
	_mutex.lock()
	var out := _cancelled
	_mutex.unlock()
	return out


func _run(dir: String, versions, presets: String, connection: String) -> void:
	call_deferred("_done", Validate.run(dir, versions, presets, "res://storycreep", _is_cancelled, connection))


func _done(result: Dictionary) -> void:
	if not _running:
		return
	wait()
	result.msec = Time.get_ticks_msec() - _started
	finished.emit(result)
