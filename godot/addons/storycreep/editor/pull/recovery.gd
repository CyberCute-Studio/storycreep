@tool
extends RefCounted

## The recovery of an apply that did not end (PRD §7.5 step 6, FR-GODOT-03
## AC1, AC8): an apply works in its game's own res://storycreep/.apply/,
## never in user://, which every checkout of a game shares, so recovery
## reads that folder alone, of the checkout that it runs in. It runs when a
## step of an apply fails before its commit point (apply.gd), and at every
## start of the addon while .apply/ exists, before anything else
## (plugin.gd), and again when the developer retries it in the dock. It never
## trusts a record of progress, of which there is none: it works out how far
## the apply got from the files themselves, by the hashes of its plan
## (apply_plan.gd), so that each of its steps can run again, and a recovery
## that stops part of the way is run again whole.
##
## - committed is there: every file of the release is in place, so it never
##   rolls back. It checks that the files are those that the manifest
##   records (consistent), records the release in the local version index
##   (version_index.gd), and finishes the apply's cleanup, in the order that
##   the apply cleans up: COMPLETED, or CLEANUP_FAILED where a file of
##   .apply/ cannot be removed, which blocks nothing but the next apply,
##   since the game's files are the release's.
## - the plan is there and its checksum matches: it rolls back, each
##   operation in reverse order, from the files (rollback), and then removes
##   .apply/: ROLLED_BACK.
## - the plan is missing or damaged: no file was moved, since an apply moves
##   none before its plan is verified, but after a power loss, which may
##   lose writes and keep later ones. It moves back each file that .apply/old/
##   holds, removes .apply/new/ and the plan, and checks that the files are
##   those that the manifest records: DISCARDED once it then removes .apply/.
##
## Anything that it cannot settle so leaves .apply/ as it is, BLOCKED, and
## nothing is deleted, which the dock shows as the blocking state, with Retry
## recovery: a file at a planned path that is neither the file before the
## apply nor the one after it, as one edited during the apply (EDITED); a
## copy in .apply/old/ that is not the file that the plan moved there
## (DAMAGED); a step that failed (FAILED); files that do not match their
## manifest (INCONSISTENT); something in .apply/ that no apply writes, as a
## link, or a plan whose checksum matches but that is not one of the plan's
## format (UNEXPECTED). Plan item 100 adds Validate and Repair, which
## consistent is the part of that recovery needs: the manifest's hashes
## against the files.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const ApplyPlan := preload("apply_plan.gd")
const Manifest := preload("manifest.gd")
const PathRules := preload("path_rules.gd")
const Disk := preload("disk.gd")
const Steps := preload("steps.gd")
const VersionIndex := preload("version_index.gd")

## The apply's folder and what it holds, from the game's res://storycreep/.
const DIR := ".apply"
const NEW := ".apply/new"
const OLD := ".apply/old"
const COMMITTED := ".apply/committed"
const GDIGNORE := ".apply/.gdignore"
const GITIGNORE := ".apply/.gitignore"

## What a recovery found and did.
const NONE := "none"
const COMPLETED := "completed"
const ROLLED_BACK := "rolled_back"
const DISCARDED := "discarded"
const CLEANUP_FAILED := "cleanup_failed"
const BLOCKED := "blocked"

## Why a recovery is blocked.
const EDITED := "edited"
const DAMAGED := "damaged"
const FAILED := "failed"
const INCONSISTENT := "inconsistent"
const UNEXPECTED := "unexpected"


## Recovers the apply that .apply/ of the game whose files are in dir, as
## res://storycreep, holds, if it holds one, with steps, a Steps, or new
## ones, and records a release whose apply it completes in the index at
## index_path. Returns {"state": NONE, COMPLETED, ROLLED_BACK, DISCARDED,
## CLEANUP_FAILED, or BLOCKED, "version": the release that the apply wrote,
## where the plan or the manifest names it, or "", "reason": why it is
## blocked, or "", "path": the file that it stopped at, or "", and
## "recorded": the error of recording the release, OK for none}.
static func run(dir: String, steps = null, index_path: String = VersionIndex.PATH) -> Dictionary:
	if steps == null:
		steps = Steps.new()
	var apply := dir.path_join(DIR)
	var out := {"state": NONE, "version": "", "reason": "", "path": "", "recorded": OK}
	if Disk.is_link(apply) or FileAccess.file_exists(apply):
		return _blocked(out, UNEXPECTED, DIR)
	if not DirAccess.dir_exists_absolute(apply):
		return out
	if FileAccess.file_exists(dir.path_join(COMMITTED)):
		return _completed(dir, steps, out, index_path)
	var plan := ApplyPlan.read(dir.path_join(ApplyPlan.PATH))
	if plan.state == ApplyPlan.INVALID:
		return _blocked(out, UNEXPECTED, ApplyPlan.PATH)
	if plan.state == "ok":
		out.version = plan.target.version
		var back := rollback(dir, plan.operations, steps)
		if not back.ok:
			return _blocked(out, back.reason, back.path)
		if steps.remove_tree(apply) != OK:
			return _blocked(out, FAILED, DIR)
		out.state = ROLLED_BACK
		return out
	return _discard(dir, steps, out)


## Rolls the operations of a plan back, as ApplyPlan.read returns them, in
## reverse order, in the game whose files are in dir, with steps, by what
## the files are: a file that the apply moved aside is moved back, once the
## file that it put in its place, if it is there, is removed; a file that it
## added is removed; and an operation that never started is left. Returns
## {"ok": true}, or {"ok": false, "reason": EDITED, DAMAGED, FAILED, or
## UNEXPECTED, "path"}, having stopped at that file, and changed nothing of
## it. Each step can run again, so a rollback that stopped is run again
## whole.
static func rollback(dir: String, operations: Array, steps) -> Dictionary:
	for i in range(operations.size() - 1, -1, -1):
		var op: Dictionary = operations[i]
		var target := dir.path_join(op.path)
		var copy := dir.path_join(OLD).path_join(op.path)
		if Disk.is_link(target) or DirAccess.dir_exists_absolute(target):
			return {"ok": false, "reason": EDITED, "path": op.path}
		if Disk.is_link(copy) or DirAccess.dir_exists_absolute(copy):
			return {"ok": false, "reason": UNEXPECTED, "path": OLD.path_join(op.path)}
		var has_copy := FileAccess.file_exists(copy)
		var has_target := FileAccess.file_exists(target)
		if op.op == ApplyPlan.ADD:
			if has_copy:
				return {"ok": false, "reason": UNEXPECTED, "path": OLD.path_join(op.path)}
			if has_target:
				if Disk.hash_of_file(target) != op.new:
					return {"ok": false, "reason": EDITED, "path": op.path}
				if steps.remove(target) != OK:
					return {"ok": false, "reason": FAILED, "path": op.path}
			continue
		var held := Disk.hash_of_file(target) if has_target else ""
		if held == op.old:
			# The file before the apply is in its place: the operation never
			# started, or was rolled back already, or the developer restored the
			# file, as from their version control, which leaves the copy that the
			# apply moved aside, the same file, to remove.
			if has_copy and steps.remove(copy) != OK:
				return {"ok": false, "reason": FAILED, "path": OLD.path_join(op.path)}
			continue
		if not has_copy or (has_target and (op.op == ApplyPlan.DELETE or held != op.new)):
			return {"ok": false, "reason": EDITED, "path": op.path}
		if Disk.hash_of_file(copy) != op.old:
			return {"ok": false, "reason": DAMAGED, "path": OLD.path_join(op.path)}
		if has_target and steps.remove(target) != OK:
			return {"ok": false, "reason": FAILED, "path": op.path}
		if steps.make_dir(target.get_base_dir()) != OK or steps.move(copy, target) != OK:
			return {"ok": false, "reason": FAILED, "path": op.path}
	var left := Disk.files_under(dir.path_join(OLD))
	if not left.is_empty():
		return {"ok": false, "reason": UNEXPECTED, "path": OLD.path_join(left[0])}
	return {"ok": true}


## Removes .apply/ of the game whose files are in dir, once its apply is
## committed, with steps, in the order that §7.5 gives: the files moved
## aside, the files staged, the plan, the folder's own ignore files, then
## the commit marker and the folder. Returns {"ok": true}, or {"ok": false,
## "path": what it could not remove}. Each step can run again.
static func clean_up(dir: String, steps) -> Dictionary:
	for sub in [OLD, NEW]:
		if steps.remove_tree(dir.path_join(sub)) != OK:
			return {"ok": false, "path": sub}
	for file in [ApplyPlan.PATH, GITIGNORE, GDIGNORE, COMMITTED]:
		if FileAccess.file_exists(dir.path_join(file)) and steps.remove(dir.path_join(file)) != OK:
			return {"ok": false, "path": file}
	if steps.remove_tree(dir.path_join(DIR)) != OK:
		return {"ok": false, "path": DIR}
	return {"ok": true}


## Returns whether the game's files in dir are those that their manifest
## records, as Validate checks them (FR-GODOT-04): {"ok": true} where there
## is no manifest, as before the first pull, or where each file of its files
## map is there, of the hash that it records, or else {"ok": false, "path":
## the manifest, where it is not one, or the first file that is not}.
static func consistent(dir: String) -> Dictionary:
	var manifest_path := dir.path_join(PathRules.MANIFEST)
	if not FileAccess.file_exists(manifest_path):
		return {"ok": true}
	var manifest := Manifest.parse(Disk.text_of(FileAccess.get_file_as_bytes(manifest_path)))
	if not manifest.ok:
		return {"ok": false, "path": PathRules.MANIFEST}
	var paths: Array = manifest.files.keys()
	paths.sort()
	for path in paths:
		if Disk.is_link(dir.path_join(path)) or Disk.hash_of_file(dir.path_join(path)) != manifest.files[path]:
			return {"ok": false, "path": String(path)}
	return {"ok": true}


## Returns what the dock shows of result, as run returns one, in messages,
## of the game whose files are in dir, as res://storycreep: "" for NONE.
static func text(messages, result: Dictionary, dir: String) -> String:
	var args := {"version": String(result.version), "known": "yes" if result.version != "" else "no",
		"dir": dir + "/", "path": PathRules.shown(String(result.path)), "reason": String(result.reason)}
	var lines := PackedStringArray()
	match String(result.state):
		NONE:
			return ""
		COMPLETED:
			lines.append(messages.t("recovery.completed", args))
		ROLLED_BACK:
			lines.append(messages.t("recovery.rolled_back", args))
		DISCARDED:
			lines.append(messages.t("recovery.discarded", args))
		CLEANUP_FAILED:
			lines.append(messages.t("recovery.cleanup_failed", args))
		_:
			lines.append(messages.t("recovery.blocked", args))
	if result.get("recorded", OK) != OK:
		lines.append(messages.t("apply.index_failed", {"path": ProjectSettings.globalize_path(VersionIndex.PATH)}))
	return "\n".join(lines)


## Whether result, as run returns one, leaves .apply/ in place: the apply
## that it holds must be recovered before the next.
static func pending(result: Dictionary) -> bool:
	return result.state in [BLOCKED, CLEANUP_FAILED]


static func _blocked(out: Dictionary, reason: String, path: String) -> Dictionary:
	out.state = BLOCKED
	out.reason = reason
	out.path = path
	return out


# _completed finishes the apply whose commit marker is there.
static func _completed(dir: String, steps, out: Dictionary, index_path: String) -> Dictionary:
	var manifest_path := dir.path_join(PathRules.MANIFEST)
	var manifest := Manifest.parse(Disk.text_of(FileAccess.get_file_as_bytes(manifest_path))) \
			if FileAccess.file_exists(manifest_path) else {"ok": false}
	if manifest.ok:
		out.version = manifest.version
	var check := consistent(dir)
	if not check.ok or not manifest.ok:
		return _blocked(out, INCONSISTENT, check.get("path", PathRules.MANIFEST))
	if manifest.channel == Manifest.RELEASE:
		out.recorded = VersionIndex.record(manifest.project_id, manifest.snapshot_id, manifest.version,
				manifest.schema_version, index_path)
	var cleaned := clean_up(dir, steps)
	if not cleaned.ok:
		out.state = CLEANUP_FAILED
		out.path = cleaned.path
		return out
	out.state = COMPLETED
	return out


# _discard recovers an apply whose plan is missing or damaged.
static func _discard(dir: String, steps, out: Dictionary) -> Dictionary:
	var old := dir.path_join(OLD)
	var moved := Array(Disk.files_under(old))
	moved.sort()
	for path in moved:
		var target := dir.path_join(path)
		var copy := old.path_join(path)
		if PathRules.problem_of(String(path)) != "" or Disk.is_link(copy):
			return _blocked(out, UNEXPECTED, OLD.path_join(path))
		if DirAccess.dir_exists_absolute(target) or Disk.is_link(target):
			return _blocked(out, EDITED, path)
		if FileAccess.file_exists(target):
			# The same file in its place, as one that the developer restored from
			# their version control, leaves the copy to remove.
			if Disk.hash_of_file(target) != Disk.hash_of_file(copy) or Disk.hash_of_file(target) == "":
				return _blocked(out, EDITED, path)
			if steps.remove(copy) != OK:
				return _blocked(out, FAILED, OLD.path_join(path))
			continue
		if steps.make_dir(target.get_base_dir()) != OK or steps.move(copy, target) != OK:
			return _blocked(out, FAILED, path)
	if steps.remove_tree(dir.path_join(NEW)) != OK:
		return _blocked(out, FAILED, NEW)
	if FileAccess.file_exists(dir.path_join(ApplyPlan.PATH)) and steps.remove(dir.path_join(ApplyPlan.PATH)) != OK:
		return _blocked(out, FAILED, ApplyPlan.PATH)
	var check := consistent(dir)
	if not check.ok:
		return _blocked(out, INCONSISTENT, check.path)
	if steps.remove_tree(dir.path_join(DIR)) != OK:
		return _blocked(out, FAILED, DIR)
	out.state = DISCARDED
	return out
