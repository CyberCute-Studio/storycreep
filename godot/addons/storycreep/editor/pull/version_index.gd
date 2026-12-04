@tool
extends RefCounted

## The local version index (PRD §6.3, §7.5 step 7): the history of the
## releases that the developer's applies wrote into a game, of every project,
## at user://storycreep/index.jsonl, outside the game's source tree, which
## every checkout of the game shares, as it shares the snapshot cache. Each
## line is one release applied, oldest first, a JSON object: {"projectId",
## "snapshotId", "version", "schemaVersion", "appliedAt", an RFC 3339 time in
## UTC}. The Releases tab lists a project's releases in it as the versions
## that a game can roll back to (history, PRD FR-SYNC-05). The working draft,
## which has neither an ID nor a version, and which no game can pin (§7.8),
## is never recorded.
##
## An apply records its release once its commit point is passed, or at once
## where the game's files are the release's already, and so does the
## recovery of an apply that the editor's process stopped after it
## (recovery.gd), from the apply's plan, while it is there; a release that
## is the project's last entry already, at the same version of the published
## format, is not recorded again, so that the recovery of an apply that
## recorded it adds nothing, unless another checkout recorded one in between,
## as both share the index.
##
## A record appends its line to the end of the file, and never writes over
## what is there, so that nothing that a record does, nor its failure, nor a
## record of another editor's at the same moment, loses more than the line
## that it writes: a line that is not one of the index's, as one that the
## editor's process cut short, or two written over each other, is passed
## over as the index is read, and a record that finds the last line cut
## short starts its own on a new line. An index that is there but cannot be
## read, as one that another program holds locked, or whose access refuses
## it, fails the record, which writes nothing.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Disk := preload("disk.gd")

## The index's path.
const PATH := "user://storycreep/index.jsonl"


## Appends the release snapshot_id, version, at the version schema of the
## published format, to the history of the project project_id in the index at
## path, applied at the Unix time at, or now, unless it is the project's last
## entry already, at that version, or the working draft, whose snapshot_id is
## "", and returns OK, or the error that stopped the write,
## ERR_FILE_CANT_READ where the index is there but cannot be read.
static func record(project_id: String, snapshot_id: String, version: String, schema: int,
		path: String = PATH, at: float = -1.0) -> Error:
	if snapshot_id == "":
		return OK
	var index := _load(path)
	if index.unreadable:
		return ERR_FILE_CANT_READ
	var history: Array = index.projects.get(project_id, [])
	if not history.is_empty() and history.back().snapshotId == snapshot_id and history.back().schemaVersion == schema:
		return OK
	var when := Time.get_datetime_string_from_unix_time(int(at if at >= 0.0 else Time.get_unix_time_from_system())) + "Z"
	var line := JSON.stringify({"projectId": project_id, "snapshotId": snapshot_id, "version": version,
		"schemaVersion": schema, "appliedAt": when}) + "\n"
	var made := DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	if made != OK:
		return made
	var f := FileAccess.open(path, FileAccess.READ_WRITE if Disk.file_exists(path) else FileAccess.WRITE)
	if f == null:
		return FileAccess.get_open_error()
	var length := f.get_length()
	if length > 0:
		f.seek(length - 1)
		if f.get_8() != 0x0A:
			line = "\n" + line
	var bytes := line.to_utf8_buffer()
	f.seek_end()
	f.store_buffer(bytes)
	var err := f.get_error()
	f.close()
	if err != OK:
		return err
	# Godot before 4.4 reports no write that falls short, as on a full disk.
	var written := FileAccess.open(path, FileAccess.READ)
	return OK if written != null and written.get_length() >= length + bytes.size() else ERR_FILE_CANT_WRITE


## Returns the releases of the project project_id that the index at path
## records, each once, as its last entry records it, {"snapshotId", "version",
## "schemaVersion", "appliedAt"}, those applied last first, as the versions
## that a game can roll back to (FR-SYNC-05).
static func history(project_id: String, path: String = PATH) -> Array:
	var entries: Array = read(path).projects.get(project_id, [])
	var out := []
	var seen := {}
	for i in range(entries.size() - 1, -1, -1):
		var entry: Dictionary = entries[i]
		if seen.has(entry.snapshotId):
			continue
		seen[entry.snapshotId] = true
		out.append(entry)
	return out


## Returns the index at path: {"projects": the history of each project, by its
## ID, each entry {"snapshotId", "version", "schemaVersion", "appliedAt"},
## oldest first}, with no project where there is no index, or where it cannot
## be read, and no entry of a line that is not one of the index's.
static func read(path: String = PATH) -> Dictionary:
	return {"projects": _load(path).projects}


# _load reads the index as read does: {"projects", "unreadable": whether the
# index is there but cannot be read}.
static func _load(path: String) -> Dictionary:
	if not Disk.file_exists(path):
		return {"projects": {}, "unreadable": false}
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return {"projects": {}, "unreadable": true}
	var bytes := f.get_buffer(f.get_length())
	var projects := {}
	var start := 0
	while start < bytes.size():
		var end := bytes.find(0x0A, start)
		if end < 0:
			end = bytes.size()
		var entry := _entry(bytes.slice(start, end))
		if not entry.is_empty():
			var project: String = entry.projectId
			entry.erase("projectId")
			if not projects.has(project):
				projects[project] = []
			projects[project].append(entry)
		start = end + 1
	return {"projects": projects, "unreadable": false}


# _entry returns the entry of the index's line of bytes, or {} where it is
# not one, as a line cut short.
static func _entry(bytes: PackedByteArray) -> Dictionary:
	var json := JSON.new()
	# JSON.parse_string would report an error of a line that is not JSON.
	if bytes.is_empty() or json.parse(Disk.text_of(bytes)) != OK or typeof(json.data) != TYPE_DICTIONARY:
		return {}
	var e: Dictionary = json.data
	for key in ["projectId", "snapshotId", "version", "appliedAt"]:
		if typeof(e.get(key)) != TYPE_STRING:
			return {}
	if typeof(e.get("schemaVersion")) != TYPE_FLOAT or e.projectId == "" or e.snapshotId == "":
		return {}
	return {"projectId": String(e.projectId), "snapshotId": String(e.snapshotId), "version": String(e.version),
		"schemaVersion": int(e.schemaVersion), "appliedAt": String(e.appliedAt)}
