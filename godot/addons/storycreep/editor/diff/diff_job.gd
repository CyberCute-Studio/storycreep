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
const Manifest := preload("../pull/manifest.gd")
const Format := preload("format.gd")

## Emitted on the main thread once the job ends, with what
## EntityDiff.compare returned, or its failure to read a side, as it returns
## one, "msec", how long the job took, in milliseconds, and "unrecorded",
## whether the side from had a file that its manifest does not record
## (read_side). A job whose thread the system cannot start, as one short of
## memory, ends at once with {"ok": false, "error": NOT_STARTED}.
signal finished(result: Dictionary)

## The problem of a side whose file is there but cannot be read, as one that
## another program holds locked, which read_side returns as compare returns
## its problems (EntityDiff.MISSING and the others).
const UNREADABLE := "unreadable"
## The failure of a job whose thread the system could not start, which
## finished tells.
const NOT_STARTED := "not_started"

var _thread := Thread.new()
var _mutex := Mutex.new()
var _cancelled := false
var _running := false
var _started := 0


## Starts the diff of the files of the snapshot in the directory from_dir
## into the one in to_dir, at the version of the published format that the
## manifest of to_dir names, which every file of both must be at
## (EntityDiff.compare). The directory from_dir may hold no snapshot, as a
## game's before its first pull, whose side is then one of no files, unless
## from_optional is not set, as for the game's own release in the snapshot
## cache, which must then hold one, as to_dir must.
func start(from_dir: String, to_dir: String, from_optional: bool = true) -> void:
	_running = true
	_started = Time.get_ticks_msec()
	if _thread.start(_run.bind(from_dir, to_dir, from_optional)) != OK:
		call_deferred("_done", {"ok": false, "error": NOT_STARTED})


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


func _run(from_dir: String, to_dir: String, from_optional: bool) -> void:
	var result: Dictionary
	var from := read_side(from_dir, "from", from_optional, _is_cancelled)
	var to := read_side(to_dir, "to", false, _is_cancelled) if from.ok else {}
	if not from.ok:
		result = from
	elif not to.ok:
		result = to
	else:
		result = EntityDiff.compare(from.files, to.files, _is_cancelled, version_of(to.files))
	result.unrecorded = from.get("unrecorded", false)
	call_deferred("_done", result)


func _done(result: Dictionary) -> void:
	if not _running:
		return
	wait()
	result.msec = Time.get_ticks_msec() - _started
	finished.emit(result)


## Returns the version of the published format that the manifest of files,
## as read_side reads them, names, the one that the diff compares at, or
## format.gd's where it names none that is a whole number, as of a manifest
## that compare then refuses.
static func version_of(files: Dictionary) -> int:
	var json := JSON.new()
	var text = files.get(PathRules.MANIFEST)
	if typeof(text) != TYPE_STRING or json.parse(text) != OK or typeof(json.data) != TYPE_DICTIONARY:
		return Format.SCHEMA_VERSION
	var version = json.data.get("schemaVersion")
	if typeof(version) != TYPE_FLOAT or version < 1.0 or version != floorf(version) or version > 1e15:
		return Format.SCHEMA_VERSION
	return int(version)


## Returns the files of the snapshot in the directory dir, the side name of a
## diff, as EntityDiff.compare reads them: {"ok": true, "files": the text of
## each file that compare reads, by its path, or null where the file is not
## UTF-8, "unrecorded": whether one of them is a file that the manifest, as
## a pull reads it (Manifest.parse), does not record, as one that a manifest
## changed by hand names as a board's and leaves out of its files map, or
## any where it cannot be read as one, which the files that a review checks
## (LocalFiles.check) then may not hold; or {"ok": true, "files": null} for a
## directory that holds no snapshot, where none is needed}; or {"ok": false,
## "error", "side": name, "path": the file,
## "detail": ""}, whose error is EntityDiff.MISSING, of storycreep.json,
## UNREADABLE, of a file that is there and cannot be read, or
## EntityDiff.NOT_FORMAT, of storycreep.json where it names a board's file at
## a path that the path rules refuse, as one outside dir, which no manifest
## that validates names; or {"ok": false, "error": EntityDiff.CANCELLED},
## which it looks for before each file, and as it checks a file that was
## changed by hand (Disk.text_of). A board's file that is not there, as one
## removed since the manifest named it, as by another editor that shares the
## cache, is not read, without an error to the editor, so compare finds it
## missing. The manifest is opened rather than looked for first, so that one
## removed meanwhile, as by a switch of the game's branch, is one that is not
## there, and never a side read without its files.
static func read_side(dir: String, name: String, optional: bool, cancelled: Callable = Callable()) -> Dictionary:
	var manifest_path := dir.path_join(PathRules.MANIFEST)
	var manifest_bytes = _bytes_of(manifest_path)
	if manifest_bytes == null:
		var failed := _unreadable(manifest_path, name, PathRules.MANIFEST)
		if not failed.ok:
			return failed
		if optional:
			return {"ok": true, "files": null}
		return {"ok": false, "error": EntityDiff.MISSING, "side": name, "path": PathRules.MANIFEST, "detail": ""}
	var manifest = _text(manifest_bytes, "", cancelled)
	var files := {PathRules.MANIFEST: manifest}
	var recorded := Manifest.parse(manifest if typeof(manifest) == TYPE_STRING else "")
	var unrecorded: bool = not recorded.ok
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
				if typeof(b) != TYPE_DICTIONARY or typeof(b.get("file")) != TYPE_STRING or b.file in paths:
					continue
				if PathRules.problem_of(b.file) != "":
					return {"ok": false, "error": EntityDiff.NOT_FORMAT, "side": name, "path": PathRules.MANIFEST,
						"detail": ""}
				paths.append(b.file)
	for path in paths:
		if cancelled.is_valid() and cancelled.call():
			return {"ok": false, "error": EntityDiff.CANCELLED}
		var full := dir.path_join(path)
		var bytes = _bytes_of(full)
		if bytes == null:
			var failed := _unreadable(full, name, path)
			if not failed.ok:
				return failed
			continue
		var hash = hashes.get(path)
		files[path] = _text(bytes, hash if typeof(hash) == TYPE_STRING else "", cancelled)
		if recorded.ok and not recorded.files.has(path):
			unrecorded = true
	# The check of the last file, or of the manifest, may have stopped as it
	# was cancelled, which left a text of null.
	if cancelled.is_valid() and cancelled.call():
		return {"ok": false, "error": EntityDiff.CANCELLED}
	return {"ok": true, "files": files, "unrecorded": unrecorded}


# _unreadable returns the failure of the side name to read the file at
# path, its path in the snapshot at_path, which _bytes_of could not read: if
# it is there, as one that another program holds locked, UNREADABLE; and
# {"ok": true} if it is not, as one removed since the manifest named it, or
# a manifest that is not there.
static func _unreadable(path: String, name: String, at_path: String) -> Dictionary:
	if not FileAccess.file_exists(path):
		return {"ok": true}
	return {"ok": false, "error": UNREADABLE, "side": name, "path": at_path, "detail": ""}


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
# else only if they are UTF-8, or null if they are not, or if cancelled
# returned true as Disk.text_of checked them.
static func _text(bytes: PackedByteArray, recorded: String, cancelled: Callable = Callable()):
	if recorded != "" and Disk.hash_of(bytes) == recorded:
		return bytes.get_string_from_utf8()
	var text := Disk.text_of(bytes, cancelled)
	if text == "" and not bytes.is_empty():
		return null
	return text
