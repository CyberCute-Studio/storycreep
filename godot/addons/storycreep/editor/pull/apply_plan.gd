@tool
extends RefCounted

## The plan of an apply (PRD §7.5 step 6), .apply/plan.json in the game's
## res://storycreep/: every operation of the apply, in order, each a
## replace, an add, or a delete of a file by its path, with the hash of the
## file that is there before it (replace, delete) and of the file that it
## puts there (replace, add), and the release that the apply writes. It is
## written once, before any file is moved or staged, and read back, and
## carries a checksum of its own text, so that a plan cut short or damaged
## is never trusted: recovery works out how far the apply got from the files
## themselves, by these hashes, and records no progress anywhere
## (recovery.gd).
##
## The file is JSON: {"checksum": "sha256:" and the lowercase hexadecimal
## SHA-256 of the UTF-8 of plan, "plan": the plan's own JSON, as text:
## {"format": 1, "target": {"projectId", "snapshotId", "version",
## "schemaVersion"}, "operations": [{"op", "path", "old", "new"}, …]}}, an
## operation with "old" for a replace or a delete, and "new" for a replace
## or an add.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const PathRules := preload("path_rules.gd")
const Disk := preload("disk.gd")

## The plan's path, from the game's res://storycreep/.
const PATH := ".apply/plan.json"
## The version of the plan's own format.
const FORMAT := 1

## The operations.
const REPLACE := "replace"
const ADD := "add"
const DELETE := "delete"

## What read finds: no plan; a plan that is there but cannot be read, as one
## that another program holds locked; a plan whose checksum is not its
## text's, or that is not JSON, as one cut short; or a plan whose checksum
## matches but that is not one of this format, which no apply writes.
const MISSING := "missing"
const UNREADABLE := "unreadable"
const DAMAGED := "damaged"
const INVALID := "invalid"

const _HASH := "^sha256:[0-9a-f]{64}\\z"


## Returns the bytes of the plan of operations, each {"op", "path", "old",
## "new"}, as above, with "" for a hash that the operation has none of, of
## target, {"project_id", "snapshot_id", "version", "schema_version"}.
static func encode(target: Dictionary, operations: Array) -> PackedByteArray:
	var ops := []
	for op in operations:
		var o := {"op": op.op, "path": op.path}
		if op.op != ADD:
			o.old = op.old
		if op.op != DELETE:
			o.new = op.new
		ops.append(o)
	var plan := JSON.stringify({"format": FORMAT, "target": {"projectId": target.project_id,
		"snapshotId": target.snapshot_id, "version": target.version,
		"schemaVersion": target.schema_version}, "operations": ops}, "", false)
	var text := JSON.stringify({"checksum": Disk.hash_of(plan.to_utf8_buffer()), "plan": plan}, "", false)
	return (text + "\n").to_utf8_buffer()


## Reads the plan at path, and returns {"state": "ok", "target": {"project_id",
## "snapshot_id", "version", "schema_version"}, "operations": each {"op",
## "path", "old", "new"}, "" for a hash that it has none of}, or {"state":
## MISSING, UNREADABLE, DAMAGED, or INVALID}. A plan is of this format alone
## where each operation is one of the three, of a path that the path rules
## take, each path once, with the hashes that its operation has, and the
## manifest's operation, if it has one, last.
static func read(path: String) -> Dictionary:
	if not Disk.file_exists(path):
		return {"state": MISSING}
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return {"state": UNREADABLE}
	var json := JSON.new()
	if json.parse(Disk.text_of(f.get_buffer(f.get_length()))) != OK \
			or typeof(json.data) != TYPE_DICTIONARY or typeof(json.data.get("plan")) != TYPE_STRING \
			or typeof(json.data.get("checksum")) != TYPE_STRING \
			or Disk.hash_of(String(json.data.plan).to_utf8_buffer()) != json.data.checksum:
		return {"state": DAMAGED}
	var plan := JSON.new()
	if plan.parse(json.data.plan) != OK or typeof(plan.data) != TYPE_DICTIONARY:
		return {"state": INVALID}
	var p: Dictionary = plan.data
	var target = p.get("target")
	var ops = p.get("operations")
	if typeof(p.get("format")) != TYPE_FLOAT or p.format != FORMAT or typeof(target) != TYPE_DICTIONARY \
			or typeof(ops) != TYPE_ARRAY:
		return {"state": INVALID}
	for key in ["projectId", "snapshotId", "version"]:
		if typeof(target.get(key)) != TYPE_STRING:
			return {"state": INVALID}
	if typeof(target.get("schemaVersion")) != TYPE_FLOAT:
		return {"state": INVALID}
	var hash := RegEx.create_from_string(_HASH)
	var out := []
	var seen := {}
	for i in ops.size():
		var op = ops[i]
		if typeof(op) != TYPE_DICTIONARY or typeof(op.get("op")) != TYPE_STRING \
				or not op.op in [REPLACE, ADD, DELETE] or typeof(op.get("path")) != TYPE_STRING:
			return {"state": INVALID}
		var file := String(op.path)
		if PathRules.problem_after(file, seen) != "" or (file == PathRules.MANIFEST and i != ops.size() - 1):
			return {"state": INVALID}
		var o := {"op": String(op.op), "path": file, "old": "", "new": ""}
		for side in ["old", "new"]:
			var wanted: bool = (side == "old" and o.op != ADD) or (side == "new" and o.op != DELETE)
			var value = op.get(side)
			if wanted != (value != null) or (wanted and (typeof(value) != TYPE_STRING or hash.search(value) == null)):
				return {"state": INVALID}
			if wanted:
				o[side] = String(value)
		out.append(o)
	return {"state": "ok", "operations": out, "target": {"project_id": String(target.projectId),
		"snapshot_id": String(target.snapshotId), "version": String(target.version),
		"schema_version": int(target.schemaVersion)}}
