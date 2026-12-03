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
## An apply records its release once its commit point is passed, or at once
## where the game's files are the release's already, and so does the
## recovery of an apply that the editor's process stopped after it
## (recovery.gd), from the manifest that it wrote; a release that is the
## project's last entry already is not recorded again, so that the recovery
## of an apply that recorded it adds nothing.
##
## A record writes the index whole beside it, moves the index aside, to
## index.json.previous, and the new one into its place, and then removes the
## old one: Godot on Windows removes the file that a move takes the place of
## first, so a move onto the index that then failed would leave none. Where
## the index is not there, read reads the one moved aside. The editors of
## two checkouts of a game share the index, and no record waits for
## another's: two that record at the same moment may lose one of their two
## entries, which nothing reads until plan item 101, but never the history
## before them.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Disk := preload("disk.gd")

## The index's path.
const PATH := "user://storycreep/index.json"
## Beside the index: the index moved aside while a record moves the new one
## into place.
const PREVIOUS := ".previous"


## Appends the release snapshot_id, version, at the version schema of the
## published format, to the history of the project project_id in the index at
## path, applied at the Unix time at, or now, unless it is the project's last
## entry already, and returns OK, or the error that stopped the write. An
## index that is not one, as one cut short, is written anew, of this release
## alone.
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
	var previous := path + PREVIOUS
	var err := Disk.write_file(temp, (JSON.stringify(index, "  ") + "\n").to_utf8_buffer())
	if err == OK and FileAccess.file_exists(path):
		err = DirAccess.rename_absolute(path, previous)
	if err == OK:
		err = DirAccess.rename_absolute(temp, path)
		if err != OK and not FileAccess.file_exists(path):
			# The index moved aside is put back, or else read reads it there.
			DirAccess.rename_absolute(previous, path)
	Disk.remove_tree(temp)
	if err == OK:
		Disk.remove_tree(previous)
	return err


## Returns the index at path, or, where it is not there, the index that a
## record moved aside: {"projects": the history of each project, by its ID,
## each entry as record writes it}, with no project where there is no
## index, or where it is not one.
static func read(path: String = PATH) -> Dictionary:
	if not FileAccess.file_exists(path):
		path += PREVIOUS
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
