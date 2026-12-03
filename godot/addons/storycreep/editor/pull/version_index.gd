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
## (recovery.gd), from the apply's plan, while it is there; a release that
## is the project's last entry already is not recorded again, so that the
## recovery of an apply that recorded it adds nothing, unless another
## checkout recorded one in between, as both share the index.
##
## A record writes the index whole beside it, moves the index aside, to
## index.json.previous, and the new one into its place, and then removes the
## old one: Godot on Windows removes the file that a move takes the place of
## first, so a move onto the index that then failed would leave none; each
## removal finds the file whether it can be read or not (Disk.file_exists).
## Where the index is not there, read reads the one moved aside. An index
## that is there but cannot be read, as one that another program holds
## locked, or whose access refuses it, is never written over: the record
## fails, and keeps it. A record first removes the files that an earlier
## one wrote beside the index and left, as when the editor's process
## stopped. The editors of two checkouts of a game share the index, and no
## record waits for another's: two that record at the same moment may lose
## one of their two entries, which nothing reads until plan item 101, and
## three, the history before them, where a read finds neither the index nor
## the one moved aside, as two records of others move it while it looks;
## where it finds neither, a read looks for the index once more, which a
## record that ended meanwhile moved into place.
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
## entry already, and returns OK, or the error that stopped the write,
## ERR_FILE_CANT_READ where the index is there but cannot be read. An index
## that is not one, as one cut short, is written anew, of this release
## alone.
static func record(project_id: String, snapshot_id: String, version: String, schema: int,
		path: String = PATH, at: float = -1.0) -> Error:
	var index := _load(path)
	if index.unreadable:
		return ERR_FILE_CANT_READ
	var projects: Dictionary = index.projects
	var history: Array = projects.get(project_id, [])
	if not history.is_empty() and history.back().get("snapshotId") == snapshot_id:
		return OK
	var when := Time.get_datetime_string_from_unix_time(int(at if at >= 0.0 else Time.get_unix_time_from_system())) + "Z"
	history.append({"snapshotId": snapshot_id, "version": version, "schemaVersion": schema, "appliedAt": when})
	projects[project_id] = history
	var beside := DirAccess.open(path.get_base_dir())
	if beside != null:
		for left in beside.get_files():
			if left.begins_with(path.get_file() + ".") and left.ends_with(".tmp"):
				DirAccess.remove_absolute(path.get_base_dir().path_join(left))
	var temp := "%s.%s.tmp" % [path, Crypto.new().generate_random_bytes(6).hex_encode()]
	var previous := path + PREVIOUS
	var err := Disk.write_file(temp, (JSON.stringify({"projects": projects}, "  ") + "\n").to_utf8_buffer())
	if err == OK and Disk.file_exists(path):
		err = DirAccess.rename_absolute(path, previous)
	if err == OK:
		err = DirAccess.rename_absolute(temp, path)
		if err != OK and not Disk.file_exists(path):
			# The index moved aside is put back, or else read reads it there.
			DirAccess.rename_absolute(previous, path)
	_remove(temp)
	if err == OK:
		_remove(previous)
	return err


## Returns the index at path, or, where it is not there, the index that a
## record moved aside: {"projects": the history of each project, by its ID,
## each entry as record writes it}, with no project where there is no
## index, or where it is not one, or cannot be read.
static func read(path: String = PATH) -> Dictionary:
	return {"projects": _load(path).projects}


# _remove removes the file at path, if one is there, whether it can be read
# or not (Disk.file_exists).
static func _remove(path: String) -> void:
	if Disk.file_exists(path):
		DirAccess.remove_absolute(path)


# _load reads the index as read does: {"projects", "unreadable": whether the
# index that it reads is there but cannot be read}.
static func _load(path: String) -> Dictionary:
	# Neither the index nor the one moved aside is there while another
	# record, which moved the index aside before the first look, moves its
	# new one in and removes the one moved aside before the second: a third
	# look finds that one.
	var found := ""
	for at in [path, path + PREVIOUS, path]:
		if Disk.file_exists(at):
			found = at
			break
	if found == "":
		return {"projects": {}, "unreadable": false}
	path = found
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return {"projects": {}, "unreadable": true}
	var json := JSON.new()
	if json.parse(Disk.text_of(f.get_buffer(f.get_length()))) != OK \
			or typeof(json.data) != TYPE_DICTIONARY or typeof(json.data.get("projects")) != TYPE_DICTIONARY:
		return {"projects": {}, "unreadable": false}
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
	return {"projects": projects, "unreadable": false}
