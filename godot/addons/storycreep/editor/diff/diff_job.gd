@tool
extends RefCounted

## The local diff of a review (PRD §7.5 step 4, FR-GODOT-03 AC4), run off the
## editor's main thread: a thread reads the files of each side, the game's in
## res://storycreep/ and the release's in the snapshot cache, and compares
## them (entity_diff.gd), so that the editor never waits for the diff of two
## large snapshots; finished then tells the main thread what it found. Cancel
## stops it at its next look, and wait waits for its thread, which its owner
## does before it lets go of it, as when the dock leaves the tree.
##
## A file is read as text: one whose hash is the one that its side's manifest
## records was written by the server, as UTF-8, and is decoded at once, and
## any other, as a file of the game that someone changed by hand, only if it
## is UTF-8 (Disk.text_of), so that a large release is not checked byte by
## byte in GDScript.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const EntityDiff := preload("entity_diff.gd")
const Disk := preload("../pull/disk.gd")
const PathRules := preload("../pull/path_rules.gd")

## Emitted on the main thread once the job ends, with what
## EntityDiff.compare returned, or its failure to read a side, as it returns
## one, and "msec", how long the job took, in milliseconds.
signal finished(result: Dictionary)

var _thread := Thread.new()
var _mutex := Mutex.new()
var _cancelled := false
var _running := false
var _started := 0


## Starts the diff of the files of the snapshot in the directory from_dir
## into the one in to_dir. The directory from_dir may hold no snapshot, as a
## game's before its first pull, whose side is then one of no files, and
## to_dir must hold one.
func start(from_dir: String, to_dir: String) -> void:
	_running = true
	_started = Time.get_ticks_msec()
	_thread.start(_run.bind(from_dir, to_dir))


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


func _run(from_dir: String, to_dir: String) -> void:
	var result: Dictionary
	var from := read_side(from_dir, "from", true, _is_cancelled)
	var to := read_side(to_dir, "to", false, _is_cancelled) if from.ok else {}
	if not from.ok:
		result = from
	elif not to.ok:
		result = to
	else:
		result = EntityDiff.compare(from.files, to.files, _is_cancelled)
	call_deferred("_done", result)


func _done(result: Dictionary) -> void:
	if not _running:
		return
	wait()
	result.msec = Time.get_ticks_msec() - _started
	finished.emit(result)


## Returns the files of the snapshot in the directory dir, the side name of a
## diff, as EntityDiff.compare reads them: {"ok": true, "files": the text of
## each file that compare reads, by its path, or null where the file is not
## UTF-8, or null for a directory that holds no snapshot, where none is
## needed}, or {"ok": false, "error": EntityDiff.MISSING, "side": name,
## "path": storycreep.json}, or {"ok": false, "error": EntityDiff.CANCELLED}.
## A board's file that the manifest names at a path that the path rules
## refuse is not read, as one outside dir, so compare finds it missing, and
## so is a file that cannot be read, as one removed since the manifest named
## it, as by Clear cache in the Status tab, without an error to the editor.
static func read_side(dir: String, name: String, optional: bool, cancelled: Callable = Callable()) -> Dictionary:
	var manifest_path := dir.path_join(PathRules.MANIFEST)
	var missing := {"ok": false, "error": EntityDiff.MISSING, "side": name, "path": PathRules.MANIFEST, "detail": ""}
	if not FileAccess.file_exists(manifest_path):
		if optional:
			return {"ok": true, "files": null}
		return missing
	var manifest_bytes = _bytes_of(manifest_path)
	if manifest_bytes == null:
		return missing
	var manifest = _text(manifest_bytes, "")
	var files := {PathRules.MANIFEST: manifest}
	var hashes := {}
	var paths := []
	for path in EntityDiff.PROJECT_FILES:
		if path != PathRules.MANIFEST:
			paths.append(path)
	var json := JSON.new()
	if typeof(manifest) == TYPE_STRING and json.parse(manifest) == OK and typeof(json.data) == TYPE_DICTIONARY:
		if typeof(json.data.get("files")) == TYPE_DICTIONARY:
			hashes = json.data.files
		if typeof(json.data.get("boards")) == TYPE_ARRAY:
			for b in json.data.boards:
				if typeof(b) == TYPE_DICTIONARY and typeof(b.get("file")) == TYPE_STRING \
						and PathRules.problem_of(b.file) == "" and not b.file in paths:
					paths.append(b.file)
	for path in paths:
		if cancelled.is_valid() and cancelled.call():
			return {"ok": false, "error": EntityDiff.CANCELLED}
		var bytes = _bytes_of(dir.path_join(path))
		if bytes != null:
			var recorded = hashes.get(path)
			files[path] = _text(bytes, recorded if typeof(recorded) == TYPE_STRING else "")
	return {"ok": true, "files": files}


# _bytes_of returns the bytes of the file at path, or null if it cannot be
# read whole, as one that does not exist, or no longer does, or that another
# program holds locked: FileAccess.open, unlike get_file_as_bytes, reports no
# error to the editor of a file that it cannot open (pull/disk.gd).
static func _bytes_of(path: String):
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return null
	var length := f.get_length()
	var bytes := f.get_buffer(length)
	if bytes.size() != length:
		return null
	return bytes


# _text returns bytes as text, decoded at once if their hash is recorded, or
# else only if they are UTF-8, or null if they are not.
static func _text(bytes: PackedByteArray, recorded: String):
	if recorded != "" and Disk.hash_of(bytes) == recorded:
		return bytes.get_string_from_utf8()
	var text := Disk.text_of(bytes)
	if text == "" and not bytes.is_empty():
		return null
	return text
