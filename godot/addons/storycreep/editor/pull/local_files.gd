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
##   it records, or cannot be read;
## - MISSING: the manifest lists it, and it is not there;
## - UNRECORDED: a pull of the target writes it, it is there, and the
##   manifest does not list it, as a file at a board's path that the
##   developer wrote before the first pull, or every file there where the
##   manifest cannot be read, which then records none.
##
## The manifest itself, which the apply always writes, and every file that
## the target does not write and the manifest does not list, as
## connection.json, are never listed: no apply touches them (§7.5).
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
## for none or one that cannot be read}, in the order of their paths}.
static func check(manifest_path: String, target_paths: Array = []) -> Dictionary:
	var out := {"manifest": NONE, "manifest_hash": "", "files": []}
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
	for path in target_paths:
		if not recorded.has(path) and PathRules.problem_of(String(path)) == "" and path != PathRules.MANIFEST:
			paths.append(String(path))
	paths.sort()
	for path in paths:
		var full := dir.path_join(path)
		var there := FileAccess.file_exists(full)
		var hash := Disk.hash_of_file(full) if there else ""
		if recorded.has(path):
			if not there:
				out.files.append({"path": path, "kind": MISSING, "hash": ""})
			elif hash != recorded[path]:
				out.files.append({"path": path, "kind": MODIFIED, "hash": hash})
		elif there:
			out.files.append({"path": path, "kind": UNRECORDED, "hash": hash})
	return out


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
