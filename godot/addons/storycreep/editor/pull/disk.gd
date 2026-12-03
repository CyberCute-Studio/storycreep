@tool
extends RefCounted

## The pull's work with files (PRD §6.3, §7.5, §7.7), which Godot's DirAccess
## and FileAccess do in parts that this script puts together: the hash of
## bytes and of a file, as a manifest's files map writes one, a file written
## whole, with the directories above it, a file copied, and a directory
## removed with everything in it, its hidden files too, which DirAccess's
## static listings leave out, and never through a link, which it removes
## alone, so that a link planted in the cache never has the addon remove
## what it points to.
##
## No function here reports an error to the editor: a test of the addon fails
## on one that it does not expect (CONTRIBUTING.md), and each says what went
## wrong in what it returns instead.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The bytes that a file is read in to be hashed: 1 MiB.
const CHUNK := 1024 * 1024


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
## that the network or a developer wrote may hold any bytes.
static func text_of(bytes: PackedByteArray) -> String:
	var i := 0
	var n := bytes.size()
	while i < n:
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
## another program holds locked.
static func hash_of_file(path: String) -> String:
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return ""
	var ctx := HashingContext.new()
	ctx.start(HashingContext.HASH_SHA256)
	var left := f.get_length()
	while left > 0:
		var chunk := f.get_buffer(mini(CHUNK, left))
		if chunk.is_empty() or f.get_error() != OK:
			return ""
		ctx.update(chunk)
		left -= chunk.size()
	return "sha256:" + ctx.finish().hex_encode()


## Writes bytes to the file at path, which it makes, or writes over, with
## the directories above it that do not exist, and returns OK, or the error
## that stopped it.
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
	return err


## Copies the file at from to the path to, with the directories above it
## that do not exist, and returns OK, or the error that stopped it.
static func copy_file(from: String, to: String) -> Error:
	var made := DirAccess.make_dir_recursive_absolute(to.get_base_dir())
	if made != OK:
		return made
	return DirAccess.copy_absolute(from, to)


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
		var err := DirAccess.remove_absolute(sub) if dir.is_link(name) else remove_tree(sub)
		if err != OK:
			return err
	return DirAccess.remove_absolute(path)


## Whether path is a link, to a file or to a directory.
static func is_link(path: String) -> bool:
	var parent := DirAccess.open(path.get_base_dir())
	return parent != null and parent.is_link(path.get_file())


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


static func _collect(dir: String, prefix: String, out: PackedStringArray) -> void:
	var d := DirAccess.open(dir.path_join(prefix) if prefix != "" else dir)
	if d == null:
		return
	d.include_hidden = true
	d.include_navigational = false
	for name in d.get_files():
		out.append(prefix.path_join(name) if prefix != "" else name)
	for name in d.get_directories():
		if not d.is_link(name):
			_collect(dir, prefix.path_join(name) if prefix != "" else name, out)
