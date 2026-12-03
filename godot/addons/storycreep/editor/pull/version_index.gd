@tool
extends RefCounted

## The local version index (PRD §6.3, §7.5 step 7): the history of the
## releases that the developer's applies wrote into a game, by project, at
## user://storycreep/index.json, outside the game's source tree, which every
## checkout of the game shares, as it shares the snapshot cache. It is
## {"projects": {<project ID>: [{"snapshotId", "version", "schemaVersion",
## "appliedAt", an RFC 3339 time in UTC}, …]}}, each project's oldest first.
## Plan item 101 lists it as the versions that a game can roll back to.
##
## An apply records its release once its commit point is passed, and so
## does the recovery of an apply that the editor's process stopped after it
## (recovery.gd), from the manifest that it wrote; a release that is the
## project's last entry already is not recorded again, so that the recovery
## of an apply that recorded it adds nothing.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Disk := preload("disk.gd")

## The index's path.
const PATH := "user://storycreep/index.json"


## Appends the release snapshot_id, version, at the version schema of the
## published format, to the history of the project project_id in the index at
## path, applied at the Unix time at, or now, unless it is the project's last
## entry already, and returns OK, or the error that stopped the write. An
## index that is not one, as one cut short, is written anew, of this release
## alone. The index is written whole beside itself and then moved into place.
static func record(project_id: String, snapshot_id: String, version: String, schema: int,
		path: String = PATH, at: float = -1.0) -> Error:
	var index := read(path)
	var projects: Dictionary = index.projects
	var history: Array = projects.get(project_id, [])
	if not history.is_empty() and history.back().get("snapshotId") == snapshot_id:
		return OK
	var when := Time.get_datetime_string_from_unix_time(int(at if at >= 0.0 else Time.get_unix_time_from_system())) + "Z"
	history.append({"snapshotId": snapshot_id, "version": version, "schemaVersion": schema, "appliedAt": when})
	projects[project_id] = history
	var temp := "%s.%s.tmp" % [path, Crypto.new().generate_random_bytes(6).hex_encode()]
	var err := Disk.write_file(temp, (JSON.stringify(index, "  ") + "\n").to_utf8_buffer())
	if err == OK:
		# Godot on Windows removes the file that a move takes the place of
		# first.
		err = DirAccess.rename_absolute(temp, path)
	if err != OK:
		Disk.remove_tree(temp)
	return err


## Returns the index at path: {"projects": the history of each project, by
## its ID, each entry as record writes it}, with no project where there is
## no index, or where it is not one.
static func read(path: String = PATH) -> Dictionary:
	var json := JSON.new()
	if not FileAccess.file_exists(path) or json.parse(Disk.text_of(FileAccess.get_file_as_bytes(path))) != OK \
			or typeof(json.data) != TYPE_DICTIONARY or typeof(json.data.get("projects")) != TYPE_DICTIONARY:
		return {"projects": {}}
	var projects := {}
	for project in json.data.projects:
		var history = json.data.projects[project]
		if typeof(history) != TYPE_ARRAY:
			continue
		var kept := []
		for entry in history:
			if typeof(entry) == TYPE_DICTIONARY and typeof(entry.get("snapshotId")) == TYPE_STRING:
				# JSON reads every number as a float, which would be written
				# back as 1.0.
				if typeof(entry.get("schemaVersion")) == TYPE_FLOAT:
					entry.schemaVersion = int(entry.schemaVersion)
				kept.append(entry)
		projects[String(project)] = kept
	return {"projects": projects}
