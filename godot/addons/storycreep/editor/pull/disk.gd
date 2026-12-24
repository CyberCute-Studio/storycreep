@tool
extends RefCounted

## The pull's work with files (PRD §6.3, §7.5, §7.7), which Godot's DirAccess
## and FileAccess do in parts that this script puts together: the hash of
## bytes and of a file, as a manifest's files map writes one, whether a file
## is there, a file written whole, with the directories above it, a file
## copied, a directory renamed, though another program opens a file in it for
## a moment, and a directory removed with everything in it, its hidden files
## too, which DirAccess's static listings leave out, and never through a
## link, which it removes alone, so that a link planted in the cache never
## has the addon remove what it points to, or with its empty directories
## alone.
##
## No function here reports an error to the editor of its own, but Godot
## 4.3's of a write that fails, as on a full disk: a test of the addon fails
## on one that it does not expect (CONTRIBUTING.md), and each says what went
## wrong in what it returns instead. A file that is written is read back by
## its length, since Godot before 4.4 reports no write that falls short, and
## none reports one that fails as the file is closed, where the last of its
## bytes are written: a file that is not whole was not written.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd), and runs there too: a link is told from what it points to
## with link_in alone, which calls DirAccess's is_link only where the editor
## has it.

## The bytes that a file is read in to be hashed: 1 MiB.
const CHUNK := 1024 * 1024
## The bytes that text_of checks between two looks at whether its caller
## cancelled it: 64 KiB, some milliseconds' work.
const LOOK := 64 * 1024
## How often rename_folder tries, and how long it waits between two tries, in
## milliseconds: half a second in all.
const RENAMES := 26
const RENAME_WAIT := 20


## Returns the hash of bytes, as a manifest's files map writes one: sha256:
## and the lowercase hexadecimal SHA-256 of them.
static func hash_of(bytes: PackedByteArray) -> String:
	var ctx := HashingContext.new()
	ctx.start(HashingContext.HASH_SHA256)
	# HashingContext refuses an empty chunk, whose hash is that of no chunk.
	if not bytes.is_empty():
		ctx.update(bytes)
	return "sha256:" + ctx.finish().hex_encode()


## Returns bytes as text, if they are UTF-8, or else "": Godot reports an
## error of every sequence that is not UTF-8 as it decodes one, and a file
## that the network or a developer wrote may hold any bytes. It checks them
## byte by byte, a fraction of a second for each MiB: cancelled, if valid,
## is called every LOOK bytes, and text_of returns "" once it returns true,
## which its caller tells from bytes that are not UTF-8 by asking it again,
## as the diff's thread does (diff/diff_job.gd).
static func text_of(bytes: PackedByteArray, cancelled: Callable = Callable()) -> String:
	var i := 0
	var n := bytes.size()
	var look := LOOK
	while i < n:
		if i >= look:
			look = i + LOOK
			if cancelled.is_valid() and cancelled.call():
				return ""
		var b := bytes[i]
		var more := 0
		if b >= 0xC2 and b <= 0xDF:
			more = 1
		elif b >= 0xE0 and b <= 0xEF:
			more = 2
		elif b >= 0xF0 and b <= 0xF4:
			more = 3
		elif b >= 0x80:
			return ""
		if i + more >= n:
			return ""
		for k in range(1, more + 1):
			if bytes[i + k] & 0xC0 != 0x80:
				return ""
		# An overlong form, a surrogate, and a code point above U+10FFFF are
		# not UTF-8.
		if (b == 0xE0 and bytes[i + 1] < 0xA0) or (b == 0xED and bytes[i + 1] > 0x9F) \
				or (b == 0xF0 and bytes[i + 1] < 0x90) or (b == 0xF4 and bytes[i + 1] > 0x8F):
			return ""
		i += more + 1
	return bytes.get_string_from_utf8()


## Returns the hash of the file at path, as hash_of returns one of its bytes,
## or "" if the file cannot be read, as one that does not exist, or one that
## another program holds locked. cancelled, if valid, is asked before each
## CHUNK, as of a large asset, and "" returned once it says so.
static func hash_of_file(path: String, cancelled: Callable = Callable()) -> String:
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return ""
	var ctx := HashingContext.new()
	ctx.start(HashingContext.HASH_SHA256)
	var left := f.get_length()
	while left > 0:
		if cancelled.is_valid() and cancelled.call():
			return ""
		var chunk := f.get_buffer(mini(CHUNK, left))
		if chunk.is_empty() or f.get_error() != OK:
			return ""
		ctx.update(chunk)
		left -= chunk.size()
	return "sha256:" + ctx.finish().hex_encode()


## Writes bytes to the file at path, which it makes, or writes over, with
## the directories above it that do not exist, and returns OK, or the error
## that stopped it, ERR_FILE_CANT_WRITE where the file is not then whole.
static func write_file(path: String, bytes: PackedByteArray) -> Error:
	var made := DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	if made != OK:
		return made
	var f := FileAccess.open(path, FileAccess.WRITE)
	if f == null:
		return FileAccess.get_open_error()
	f.store_buffer(bytes)
	var err := f.get_error()
	f.close()
	return err if err != OK else _whole(path, bytes.size())


## Copies the file at from to the path to, with the directories above it
## that do not exist, and returns OK, ERR_FILE_CANT_READ where from cannot be
## read whole, as one that another program holds locked, or the error that
## stopped the write, ERR_FILE_CANT_WRITE where the copy is not then whole.
static func copy_file(from: String, to: String) -> Error:
	var source := FileAccess.open(from, FileAccess.READ)
	if source == null:
		return ERR_FILE_CANT_READ
	var made := DirAccess.make_dir_recursive_absolute(to.get_base_dir())
	if made != OK:
		return made
	var target := FileAccess.open(to, FileAccess.WRITE)
	if target == null:
		return FileAccess.get_open_error()
	var length := source.get_length()
	var left := length
	while left > 0:
		var chunk := source.get_buffer(mini(CHUNK, left))
		if chunk.is_empty() or source.get_error() != OK:
			return ERR_FILE_CANT_READ
		target.store_buffer(chunk)
		left -= chunk.size()
	var err := target.get_error()
	target.close()
	return err if err != OK else _whole(to, length)


## Renames the directory at from to the path to, where nothing is, and returns
## OK, or the error of the last try. Windows refuses to rename a directory
## while any program holds a file in it open, as one that scans each new file
## does for a moment, so a rename that fails there is tried again, for half a
## second, in which the caller's thread waits. No other system refuses it for
## that, and there it is tried once.
static func rename_folder(from: String, to: String) -> Error:
	var err := DirAccess.rename_absolute(from, to)
	if OS.get_name() != "Windows":
		return err
	for i in RENAMES - 1:
		if err == OK or not DirAccess.dir_exists_absolute(from) or DirAccess.dir_exists_absolute(to):
			break
		OS.delay_msec(RENAME_WAIT)
		err = DirAccess.rename_absolute(from, to)
	return err


## Removes what is at path, a file, a link, or a directory with everything
## in it, and returns OK, or the error that stopped it, which leaves what it
## did not reach yet. Nothing at path is no error. A link is removed itself,
## and what it points to is left as it is.
static func remove_tree(path: String) -> Error:
	if FileAccess.file_exists(path) or is_link(path):
		return DirAccess.remove_absolute(path)
	if not DirAccess.dir_exists_absolute(path):
		return OK
	var dir := DirAccess.open(path)
	if dir == null:
		return DirAccess.get_open_error()
	dir.include_hidden = true
	dir.include_navigational = false
	for name in dir.get_files():
		var err := DirAccess.remove_absolute(path.path_join(name))
		if err != OK:
			return err
	for name in dir.get_directories():
		var sub := path.path_join(name)
		var err := DirAccess.remove_absolute(sub) if link_in(dir, name) else remove_tree(sub)
		if err != OK:
			return err
	return DirAccess.remove_absolute(path)


## Removes the directory at path and the directories in it, deepest first,
## each of which must then be empty, and returns OK, or the error that
## stopped it, as at a directory that holds a file: it never removes a file,
## and refuses one at path. A link is removed itself, as remove_tree removes
## one, and what it points to is left as it is. Nothing at path is no error.
static func remove_folders(path: String) -> Error:
	if is_link(path):
		return DirAccess.remove_absolute(path)
	if file_exists(path):
		return ERR_ALREADY_EXISTS
	if not DirAccess.dir_exists_absolute(path):
		return OK
	var dir := DirAccess.open(path)
	if dir == null:
		return DirAccess.get_open_error()
	dir.include_hidden = true
	dir.include_navigational = false
	for name in dir.get_directories():
		var sub := path.path_join(name)
		var err := DirAccess.remove_absolute(sub) if link_in(dir, name) else remove_folders(sub)
		if err != OK:
			return err
	return DirAccess.remove_absolute(path)


## Whether a file, or a link to one, is at path, whether it can be read or
## not: FileAccess.file_exists opens the file on Windows in some versions of
## Godot, 4.3 among them, and so finds none that another program holds
## locked, or that its access refuses to be read, while a move onto it then
## removes it.
static func file_exists(path: String) -> bool:
	var parent := DirAccess.open(path.get_base_dir())
	return parent != null and parent.file_exists(path.get_file())


## Whether path is a link, to a file or to a directory, as link_in tells.
static func is_link(path: String) -> bool:
	var parent := DirAccess.open(path.get_base_dir())
	return parent != null and link_in(parent, path.get_file())


## Whether name, in the directory that d opened, is a link, to a file or to a
## directory. Godot 4.2, which the addon does not support (godot_support.gd),
## has no DirAccess.is_link, and cannot tell a link from what it points to:
## there, whatever is at name may be one, so that nothing that the addon
## removes or moves there reaches through one. Its actions on a game's files
## then refuse a file or a directory, or stop at it, as they would a link,
## until the project is opened in an editor that the addon supports; what is
## not at name is no link, so that the addon opens there with no error.
static func link_in(d: DirAccess, name: String) -> bool:
	if d.has_method("is_link"):
		return d.is_link(name)
	return d.file_exists(name) or d.dir_exists(name)


## Returns the path, from dir, of the first directory between dir and the
## file at path, from dir, that is a link, as boards of boards/a.json, or ""
## where none is: a removal or a move of the file would reach through it, to
## what it points to.
static func link_above(dir: String, path: String) -> String:
	var parts := path.split("/")
	var at := ""
	for i in parts.size() - 1:
		at = at.path_join(parts[i]) if at != "" else parts[i]
		if is_link(dir.path_join(at)):
			return at
	return ""


## Returns the paths of the files under dir, from dir, as boards/a.json, its
## hidden files among them, but none under a link, which it does not follow.
static func files_under(dir: String) -> PackedStringArray:
	var out := PackedStringArray()
	_collect(dir, "", out)
	return out


## Returns the bytes of the files under dir, as files_under finds them.
static func size_under(dir: String) -> int:
	var total := 0
	for path in files_under(dir):
		var f := FileAccess.open(dir.path_join(path), FileAccess.READ)
		if f != null:
			total += f.get_length()
	return total


# _whole returns OK if the file at path holds length bytes, as one written
# whole does, or else ERR_FILE_CANT_WRITE.
static func _whole(path: String, length: int) -> Error:
	var f := FileAccess.open(path, FileAccess.READ)
	return OK if f != null and f.get_length() == length else ERR_FILE_CANT_WRITE


static func _collect(dir: String, prefix: String, out: PackedStringArray) -> void:
	var d := DirAccess.open(dir.path_join(prefix) if prefix != "" else dir)
	if d == null:
		return
	d.include_hidden = true
	d.include_navigational = false
	for name in d.get_files():
		out.append(prefix.path_join(name) if prefix != "" else name)
	for name in d.get_directories():
		if not link_in(d, name):
			_collect(dir, prefix.path_join(name) if prefix != "" else name, out)
