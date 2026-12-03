@tool
extends RefCounted

## Local modification detection (PRD FR-SYNC-04, §7.7): the game's files in
## res://storycreep/ re-hashed against its manifest, storycreep.json, whose
## files map records the SHA-256 of each file that the last pull wrote, so
## that an apply never overwrites a file that someone changed by hand without
## naming it first. Hand-editing pulled files is not a supported workflow, so
## every such file is listed as one that the apply will overwrite:
##
## - MODIFIED: the manifest lists it, and its bytes are not of the hash that
##   it records, or cannot be read, which an apply overwrites, or, where the
##   target does not write it, removes, and the change with it;
## - MISSING: the manifest lists it, a pull of the target writes it again,
##   and it is not there;
## - UNRECORDED: a pull of the target writes it, it is there, and the
##   manifest does not list it, as a file at a board's path that the
##   developer wrote before the first pull, or every file there where the
##   manifest cannot be read, which then records none.
##
## The manifest itself, which the apply always writes, every file that the
## target does not write and the manifest does not list, as connection.json,
## and a file that the manifest lists that is gone, which the target does not
## write, are never listed: no apply touches them (§7.5). The last are named
## apart, as gone, since the diff of the review reads such a file, as a
## board's that the target removes (changes/changes_tab.gd).
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Manifest := preload("manifest.gd")
const PathRules := preload("path_rules.gd")
const Disk := preload("disk.gd")

## What the manifest is: there is none, as before the first pull; it was
## read; or it cannot be read as one.
const NONE := "none"
const READ := "read"
const INVALID := "invalid"

## The kinds of a file that an apply would overwrite.
const MODIFIED := "modified"
const MISSING := "missing"
const UNRECORDED := "unrecorded"


## Re-hashes the files of the game whose manifest is at manifest_path,
## res://storycreep/storycreep.json, against it, and returns what an apply of
## a target that writes the files of target_paths, each a path of its
## manifest's files map, would overwrite: {"manifest": NONE, READ, or
## INVALID, "manifest_hash": the hash of the manifest's bytes, or "" for
## none, "files": each {"path", "kind", "hash", the hash of its bytes, or ""
## for none or one that cannot be read}, in the order of their paths, and
## "gone": the paths of the files that the manifest lists that are gone,
## which the target does not write, in their order}.
##
## known, if given, is a Dictionary that check keeps the hashes that it read
## in, with each file's modified time and size, and takes a file's hash from
## while they are still the file's, in place of reading the file again: a
## review's check, again on every change of the project's files, then reads
## only the files that changed, of what may be hundreds of megabytes of
## assets. A hash is kept only of a file modified two seconds or more before
## it was read, since a modified time counts whole seconds, and a file
## changed again within its second would keep it. An apply's check
## (confirmation.gd) is given none, and reads every file.
static func check(manifest_path: String, target_paths: Array = [], known = null) -> Dictionary:
	var out := {"manifest": NONE, "manifest_hash": "", "files": [], "gone": []}
	var dir := manifest_path.get_base_dir()
	var recorded := {}
	if FileAccess.file_exists(manifest_path):
		var bytes := FileAccess.get_file_as_bytes(manifest_path)
		out.manifest_hash = Disk.hash_of(bytes)
		var manifest := Manifest.parse(Disk.text_of(bytes))
		out.manifest = READ if manifest.ok else INVALID
		if manifest.ok:
			recorded = manifest.files
	var paths := recorded.keys()
	var written := {}
	for path in target_paths:
		written[String(path)] = true
		if not recorded.has(path) and PathRules.problem_of(String(path)) == "" and path != PathRules.MANIFEST:
			paths.append(String(path))
	paths.sort()
	for path in paths:
		var full := dir.path_join(path)
		var there := FileAccess.file_exists(full)
		var hash := _hash_of(full, known) if there else ""
		if recorded.has(path):
			if not there and written.has(path):
				out.files.append({"path": path, "kind": MISSING, "hash": ""})
			elif not there:
				out.gone.append(path)
			elif hash != recorded[path]:
				out.files.append({"path": path, "kind": MODIFIED, "hash": hash})
		elif there:
			out.files.append({"path": path, "kind": UNRECORDED, "hash": hash})
	return out


# _hash_of returns the hash of the file at path, which exists, as
# Disk.hash_of_file does, or the one that known, as check takes it, holds of
# it while the file's modified time and size are the ones that it holds with
# it, and keeps the hash that it read there.
static func _hash_of(path: String, known) -> String:
	if known == null:
		return Disk.hash_of_file(path)
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		known.erase(path)
		return ""
	var stamp := [FileAccess.get_modified_time(path), f.get_length()]
	f.close()
	var kept = known.get(path)
	if kept != null and kept.stamp == stamp:
		return kept.hash
	var now := int(Time.get_unix_time_from_system())
	var hash := Disk.hash_of_file(path)
	if hash != "" and stamp[0] < now - 1:
		known[path] = {"stamp": stamp, "hash": hash}
	else:
		known.erase(path)
	return hash


## Returns what the dock shows of the files that check listed, in messages:
## that none was changed, or how many, and each of them, a line of its path
## and of what was changed, of the directory dir, as res://storycreep/.
static func text(messages, local: Dictionary, dir: String) -> String:
	var files: Array = local.files
	if files.is_empty():
		var none: String = messages.t("pull.local.none", {"dir": dir})
		if local.manifest == INVALID:
			return none + "\n" + messages.t("pull.local.invalid", {"dir": dir})
		return none
	var lines := PackedStringArray([messages.t("pull.local.overwritten", {"count": files.size(), "dir": dir})])
	for file in files:
		lines.append(messages.t("pull.local.file", {"path": file.path, "kind": file.kind}))
	if local.manifest == INVALID:
		lines.append(messages.t("pull.local.invalid", {"dir": dir}))
	return "\n".join(lines)
