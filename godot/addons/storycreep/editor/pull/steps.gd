@tool
extends RefCounted

## The steps of an apply and of its recovery that change files (PRD §7.5
## step 6, FR-GODOT-03 AC1): each write, copy, move, removal, and folder that
## they make goes through these steps, one at a time, which count them, so
## that a test can have any of them fail, or stop the process at it, and hold
## the files to the state before the apply or after it.
##
## fault, if valid, is called before each step with its number, from 0, its
## kind, and its path, and returns OK, which has the step run; an Error,
## which has it fail without running, as a failed write or a move of a file
## that another program holds open does; SHORT, which has a write or a copy
## write half its bytes and fail, as on a full disk; or KILL, which has it
## and every step after it do nothing and fail, as if the editor's process
## had died there: an apply or a recovery that goes on after it changes
## nothing more, and a test then runs the recovery of the next start. Without
## fault every step runs.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Disk := preload("disk.gd")

## What fault returns to have a write or a copy write half its bytes and
## fail, and to stop the process at a step.
const SHORT := -1
const KILL := -2

## The kinds of a step.
const WRITE := "write"
const COPY := "copy"
const MOVE := "move"
const REMOVE := "remove"
const REMOVE_TREE := "remove_tree"
const REMOVE_FOLDERS := "remove_folders"
const MAKE_DIR := "make_dir"

## Called before each step, as above, or not valid for none.
var fault := Callable()
## How many steps were asked for.
var count := 0
## Whether a fault stopped the process.
var killed := false
## Each step that ran, as "kind path", or "kind from -> to" for a move, in
## order, which a test reads.
var log := PackedStringArray()
## The free space of a folder, in bytes, as space_left returns it, or a
## Callable of the folder's path that returns it, as a test gives one; null
## for the system's.
var space = null


## Writes bytes to the file at path, as Disk.write_file does.
func write(path: String, bytes: PackedByteArray) -> Error:
	var f := _fault(WRITE, path)
	if f == SHORT:
		Disk.write_file(path, bytes.slice(0, bytes.size() >> 1))
		return ERR_FILE_CANT_WRITE
	if f != OK:
		return f
	log.append("%s %s" % [WRITE, path])
	return Disk.write_file(path, bytes)


## Copies the file at from to the path to, as Disk.copy_file does.
func copy(from: String, to: String) -> Error:
	var f := _fault(COPY, to)
	if f == SHORT:
		var bytes := FileAccess.get_file_as_bytes(from)
		Disk.write_file(to, bytes.slice(0, bytes.size() >> 1))
		return ERR_FILE_CANT_WRITE
	if f != OK:
		return f
	log.append("%s %s" % [COPY, to])
	return Disk.copy_file(from, to)


## Moves the file at from to the path to, whose folder exists, and where
## nothing is: Godot on Windows removes a file that is there first, so a move
## never takes the place of one, and fails where one is, whether it can be
## read or not (Disk.file_exists).
func move(from: String, to: String) -> Error:
	var f := _fault(MOVE, to)
	if f != OK:
		return f if f != SHORT else ERR_FILE_CANT_WRITE
	if Disk.file_exists(to) or DirAccess.dir_exists_absolute(to) or Disk.is_link(to):
		return ERR_ALREADY_EXISTS
	log.append("%s %s -> %s" % [MOVE, from, to])
	return DirAccess.rename_absolute(from, to)


## Removes the file at path.
func remove(path: String) -> Error:
	var f := _fault(REMOVE, path)
	if f != OK:
		return f if f != SHORT else ERR_FILE_CANT_WRITE
	log.append("%s %s" % [REMOVE, path])
	return DirAccess.remove_absolute(path)


## Removes what is at path, a folder with everything in it, as
## Disk.remove_tree does. Nothing at path is no error.
func remove_tree(path: String) -> Error:
	var f := _fault(REMOVE_TREE, path)
	if f != OK:
		return f if f != SHORT else ERR_FILE_CANT_WRITE
	log.append("%s %s" % [REMOVE_TREE, path])
	return Disk.remove_tree(path)


## Removes the folder at path and the folders in it, as Disk.remove_folders
## does, never a file, which fails it. Nothing at path is no error.
func remove_folders(path: String) -> Error:
	var f := _fault(REMOVE_FOLDERS, path)
	if f != OK:
		return f if f != SHORT else ERR_FILE_CANT_WRITE
	log.append("%s %s" % [REMOVE_FOLDERS, path])
	return Disk.remove_folders(path)


## Makes the folder at path, with the folders above it that do not exist; or,
## where fresh is set, fails with ERR_ALREADY_EXISTS where something is at
## path already, so that of two that make it at once, one alone makes it.
## Godot on Windows reports a folder that it may not make as one that is
## there, which its caller tells apart by looking.
func make_dir(path: String, fresh: bool = false) -> Error:
	if DirAccess.dir_exists_absolute(path) and not killed and not fresh:
		return OK
	var f := _fault(MAKE_DIR, path)
	if f != OK:
		return f if f != SHORT else ERR_FILE_CANT_WRITE
	log.append("%s %s" % [MAKE_DIR, path])
	if not fresh:
		return DirAccess.make_dir_recursive_absolute(path)
	var above := DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	return above if above != OK else DirAccess.make_dir_absolute(path)


## Returns the free space of the volume of the folder at dir, in bytes, as
## Godot reports it, which is 0 where it cannot read it, or -1 where the
## folder cannot be opened.
func space_left(dir: String) -> int:
	if space is Callable:
		return space.call(dir)
	if space != null:
		return int(space)
	var d := DirAccess.open(dir)
	return d.get_space_left() if d != null else -1


# _fault returns what the step of kind at path does, as fault says, and
# counts it.
func _fault(kind: String, path: String) -> int:
	var at := count
	count += 1
	if killed:
		return ERR_UNAVAILABLE
	if not fault.is_valid():
		return OK
	var f: int = fault.call(at, kind, path)
	if f == KILL:
		killed = true
		return ERR_UNAVAILABLE
	return f
