@tool
extends RefCounted

## The backup of the game's files that an apply would overwrite (PRD
## FR-SYNC-04 AC3, §6.3, §7.7): a copy of each file that was changed by hand,
## or that the manifest does not record, as LocalFiles.check lists them, at
## its path, in user://storycreep/backup/<timestamp>/, outside the game's
## source tree, which the apply then names, so that nobody loses work by
## accident. A missing file has nothing to copy. The timestamp is the time of
## the backup in UTC, as 20261203T143005Z, which a name of Windows may hold,
## and a backup of a second that has one already takes the next free name,
## as 20261203T143005Z-2: two checkouts of one game share user://. Backups
## are never removed by the addon.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const LocalFiles := preload("local_files.gd")
const Disk := preload("disk.gd")

## The directory of the backups.
const DIR := "user://storycreep/backup"

## The problems of a backup: a file could not be read, as one that another
## program holds locked, or the backup could not be written, as on a full
## disk.
const READ_FAILED := "read_failed"
const WRITE_FAILED := "write_failed"


## Copies the files of local, as LocalFiles.check returns them, that are
## there, of the game whose files are in game_dir, to a new backup in root,
## made at the Unix time at, or now. Returns {"ok": true, "path": the
## backup's directory, or "" where there was nothing to copy, "global": the
## path of it that the system shows, "copied": the paths copied}, or
## {"ok": false, "error": READ_FAILED or WRITE_FAILED, "path": the path that
## was not copied}, which leaves no backup.
static func write(game_dir: String, local: Dictionary, root: String = DIR, at: float = -1.0) -> Dictionary:
	var copied := []
	var paths := []
	for file in local.files:
		if file.kind != LocalFiles.MISSING:
			paths.append(file.path)
	if paths.is_empty():
		return {"ok": true, "path": "", "global": "", "copied": copied}
	var path := make(root, at)
	if path == "":
		return {"ok": false, "error": WRITE_FAILED, "path": paths[0]}
	for file in paths:
		var err := Disk.copy_file(game_dir.path_join(file), path.path_join(file))
		if err != OK:
			Disk.remove_tree(path)
			return {"ok": false, "error": READ_FAILED if err == ERR_FILE_CANT_READ else WRITE_FAILED, "path": file}
		copied.append(file)
	return {"ok": true, "path": path, "global": ProjectSettings.globalize_path(path), "copied": copied}


## Makes the directory of a new backup in root, named after the Unix time
## at, or now, and returns its path, or "" where it could not be made. A
## backup's directory is made before anything is copied into it, which fails
## where one is there already, as another checkout's of that second, so that
## no two backups share one. Godot on Windows reports a directory that it may
## not make as one that is there, so the next name is tried only where
## something is.
static func make(root: String = DIR, at: float = -1.0) -> String:
	var name := stamp(at if at >= 0.0 else Time.get_unix_time_from_system())
	if DirAccess.make_dir_recursive_absolute(root) != OK:
		return ""
	var path := root.path_join(name)
	var n := 2
	var made := DirAccess.make_dir_absolute(path)
	while made == ERR_ALREADY_EXISTS and (DirAccess.dir_exists_absolute(path) or FileAccess.file_exists(path)):
		path = root.path_join("%s-%d" % [name, n])
		n += 1
		made = DirAccess.make_dir_absolute(path)
	return path if made == OK else ""


## Returns the name of a backup made at the Unix time unix: the time in UTC,
## as 20261203T143005Z.
static func stamp(unix: float) -> String:
	var t := Time.get_datetime_dict_from_unix_time(int(unix))
	return "%04d%02d%02dT%02d%02d%02dZ" % [t.year, t.month, t.day, t.hour, t.minute, t.second]
