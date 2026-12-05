@tool
extends RefCounted

## How the runtime's loader reads a snapshot (PRD §8.4.1, FR-GODOT-05, plan
## note N109): the versions of the published format that it reads its files
## at, a registry of them (schema_versions.gd), each file that it opens, read
## whole, and where it gives its warning of draft data (FR-SYNC-06 AC3).
## StorycreepProject.load reads with a new one, of a new registry, which
## reads version 1 alone; a test gives one whose registry holds the synthetic
## version too, and reads which files a load opened, and which warnings it
## gave.
##
## It opens files to read them alone, never to write them, so that the
## runtime writes nothing under res:// (FR-GODOT-05 AC3), and it opens them
## by their paths, through FileAccess, which reads a file in a game's
## exported pack as it reads one in the project's folder (AC2).
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const SchemaVersions := preload("schema_versions.gd")

## The versions that a load reads, a StorycreepSchemaVersions.
var versions = SchemaVersions.new()
## The path of each file that a load opened, or tried to, in order, which a
## test reads.
var opened := PackedStringArray()
## Each warning that a load gave, in order, which a test reads.
var warned := PackedStringArray()
## Whether a warning is recorded alone, and not printed, as a test that
## loads draft data but does not test its warning sets it: GUT 9.5 fails a
## test of a warning that it did not expect.
var quiet := false
# _lock is held as opened or warned changes, which threads that read boards
# of a project at once do.
var _lock := Mutex.new()


## Returns the bytes of the file at path, read whole, or the Error of a file
## that cannot be: ERR_FILE_NOT_FOUND for one that is not there, and else
## ERR_FILE_CANT_READ. FileAccess.open, unlike get_file_as_bytes, reports no
## error of its own of a file that it cannot open.
func bytes_of(path: String):
	_lock.lock()
	opened.append(path)
	_lock.unlock()
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		var e := FileAccess.get_open_error()
		return ERR_FILE_NOT_FOUND if e == ERR_FILE_NOT_FOUND else ERR_FILE_CANT_READ
	var length := f.get_length()
	var bytes := f.get_buffer(length)
	return bytes if bytes.size() == length else ERR_FILE_CANT_READ


## Gives the warning text, as push_warning does, which prints it to the
## Output panel and the game's log, but where quiet is set, and records it.
func warn(text: String) -> void:
	_lock.lock()
	warned.append(text)
	_lock.unlock()
	if not quiet:
		push_warning(text)
