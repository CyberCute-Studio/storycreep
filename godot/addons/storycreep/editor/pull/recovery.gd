@tool
extends RefCounted

## The recovery of an apply that did not end (PRD §7.5 step 6, FR-GODOT-03
## AC1, AC8): an apply works in its game's own res://storycreep/.apply/,
## never in user://, which every checkout of a game shares, so recovery
## reads that folder alone, of the checkout that it runs in. It runs when a
## step of an apply fails before its commit point (apply.gd), which has it
## roll back the operations that it started alone (rollback), and at every
## start of the addon while .apply/ exists, before anything else
## (plugin.gd), and again when the developer retries it in the dock, where
## it reconciles every operation of the plan (run). It never trusts a
## record of progress, of which there is none: it works out how far the
## apply got from the files themselves, by the hashes of its plan
## (apply_plan.gd), so that each of its steps can run again, and a recovery
## that stops part of the way is run again whole.
##
## - committed is there: every file of the release is in place, so it never
##   rolls back. It checks that the files are those that the manifest
##   records (consistent), records the release of its plan, while the plan
##   is there, in the local version index (version_index.gd), and finishes
##   the apply's cleanup, in the order that the apply cleans up: COMPLETED,
##   or CLEANUP_FAILED where a file of .apply/ cannot be removed, which
##   blocks nothing but the next apply, since the game's files are those that
##   their manifest records.
## - the plan is there and its checksum matches: it rolls back, each
##   operation in reverse order, from the files (rollback), and then removes
##   .apply/ as clean_up does: ROLLED_BACK.
## - the plan is missing or damaged: no file is out of its place, since an
##   apply moves none before its plan is verified, and its plan is removed
##   only once every file is back, or the apply committed, but after a power
##   loss, which may lose writes and keep later ones. It moves back each file
##   that .apply/old/ holds, removes .apply/new/ and the plan, and checks that
##   the files are those that the manifest records: DISCARDED once it then
##   removes .apply/.
##
## Every removal of .apply/, an apply's own among them, is clean_up's, which
## removes the plan only once the files moved aside and staged are gone, so
## that a removal that stops before then leaves the plan, whose apply the
## next recovery rolls back again. One that stops after it, as the folder's
## ignore files are removed, leaves a folder without its plan, as an apply
## stopped while it writes its plan does, whose check of the files blocks on
## a file that the developer changed before the apply (PRD §7.5).
##
## Anything that it cannot settle so leaves .apply/ as it is, BLOCKED, and
## nothing is deleted, which the dock shows as the blocking state, with Retry
## recovery: a file at a planned path that is neither the file before the
## apply nor the one after it, as one edited during the apply, or a link
## there or at a folder above it, which it names (EDITED), whose message
## says to put back what was there before the apply, which a restore from
## version control alone does not do for a file changed by hand and not
## committed, nor for one that the apply added; a copy in .apply/old/ that
## is not the file that the plan records, as a file that was changed during
## the apply, which the apply moved aside and could not move back, and which
## holds that change, so that the dock says to keep it (DAMAGED); a step
## that failed, or a file that cannot be read, as one that another program
## holds locked, the plan among them (FAILED); files that do not match their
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
	if Disk.is_link(apply) or Disk.file_exists(apply):
		return _blocked(out, UNEXPECTED, DIR)
	if not DirAccess.dir_exists_absolute(apply):
		return out
	if Disk.file_exists(dir.path_join(COMMITTED)):
		return _completed(dir, steps, out, index_path)
	var plan := ApplyPlan.read(dir.path_join(ApplyPlan.PATH))
	if plan.state == ApplyPlan.INVALID:
		return _blocked(out, UNEXPECTED, ApplyPlan.PATH)
	if plan.state == ApplyPlan.UNREADABLE:
		return _blocked(out, FAILED, ApplyPlan.PATH)
	if plan.state == "ok":
		out.version = plan.target.version
		var back := rollback(dir, plan.operations, steps)
		if not back.ok:
			return _blocked(out, back.reason, back.path)
		var cleaned := clean_up(dir, steps)
		if not cleaned.ok:
			return _blocked(out, FAILED, cleaned.path)
		out.state = ROLLED_BACK
		return out
	return _discard(dir, steps, out)


## Rolls the operations of a plan back, as ApplyPlan.read returns them, in
## reverse order, in the game whose files are in dir, with steps, by what
## the files are: a file that the apply moved aside is moved back, once the
## file that it put in its place, if it is there, is removed; a file that it
## added is removed; and an operation that never started is left. A file
## that is there but cannot be read, as one that another program holds
## locked, is a step that failed, which a retry reads again; and a link or a
## folder at a planned path, or a link at a folder above it, in the game
## (EDITED) or in .apply/old/ (UNEXPECTED), which a removal or a move would
## reach through, stops it, so that nothing that a link points to is
## touched. Returns {"ok": true}, or {"ok": false, "reason": EDITED,
## DAMAGED, FAILED, or UNEXPECTED, "path"}, having stopped at that file, and
## changed nothing of it. Each step can run again, so a rollback that
## stopped is run again whole.
static func rollback(dir: String, operations: Array, steps) -> Dictionary:
	if Disk.is_link(dir.path_join(OLD)):
		return {"ok": false, "reason": UNEXPECTED, "path": OLD}
	for i in range(operations.size() - 1, -1, -1):
		var op: Dictionary = operations[i]
		var target := dir.path_join(op.path)
		var copy := dir.path_join(OLD).path_join(op.path)
		var above := Disk.link_above(dir, op.path)
		if above != "":
			return {"ok": false, "reason": EDITED, "path": above}
		if Disk.is_link(target) or DirAccess.dir_exists_absolute(target):
			return {"ok": false, "reason": EDITED, "path": op.path}
		var linked := Disk.link_above(dir.path_join(OLD), op.path)
		if linked != "":
			return {"ok": false, "reason": UNEXPECTED, "path": OLD.path_join(linked)}
		if Disk.is_link(copy) or DirAccess.dir_exists_absolute(copy):
			return {"ok": false, "reason": UNEXPECTED, "path": OLD.path_join(op.path)}
		var has_copy := Disk.file_exists(copy)
		var has_target := Disk.file_exists(target)
		var held := Disk.hash_of_file(target) if has_target else ""
		if has_target and held == "":
			return {"ok": false, "reason": FAILED, "path": op.path}
		if op.op == ApplyPlan.ADD:
			if has_copy:
				return {"ok": false, "reason": UNEXPECTED, "path": OLD.path_join(op.path)}
			if has_target:
				if held != op.new:
					return {"ok": false, "reason": EDITED, "path": op.path}
				if steps.remove(target) != OK:
					return {"ok": false, "reason": FAILED, "path": op.path}
			continue
		var moved := Disk.hash_of_file(copy) if has_copy else ""
		if has_copy and moved == "":
			return {"ok": false, "reason": FAILED, "path": OLD.path_join(op.path)}
		if held == op.old:
			# The file before the apply is in its place: the operation never
			# started, or was rolled back already, or the developer restored the
			# file, as from their version control, which leaves the copy that the
			# apply moved aside, the same file, to remove; a copy that is not the
			# same file is no copy that the apply made, and stays.
			if has_copy and moved != op.old:
				return {"ok": false, "reason": DAMAGED, "path": OLD.path_join(op.path)}
			if has_copy and steps.remove(copy) != OK:
				return {"ok": false, "reason": FAILED, "path": OLD.path_join(op.path)}
			continue
		if not has_copy or (has_target and (op.op == ApplyPlan.DELETE or held != op.new)):
			return {"ok": false, "reason": EDITED, "path": op.path}
		if moved != op.old:
			return {"ok": false, "reason": DAMAGED, "path": OLD.path_join(op.path)}
		if has_target and steps.remove(target) != OK:
			return {"ok": false, "reason": FAILED, "path": op.path}
		if steps.make_dir(target.get_base_dir()) != OK or steps.move(copy, target) != OK:
			return {"ok": false, "reason": FAILED, "path": op.path}
	var left := Disk.files_under(dir.path_join(OLD))
	if not left.is_empty():
		return {"ok": false, "reason": UNEXPECTED, "path": OLD.path_join(left[0])}
	return {"ok": true}


## Removes .apply/ of the game whose files are in dir, with steps, once its
## apply is committed, rolled back, or discarded, or failed before its plan
## was verified, in the order that §7.5 gives a committed apply's: the files
## moved aside, the files staged, the plan, any other file in the folder
## itself, as the .DS_Store that macOS's Finder leaves in a folder that it
## opens, the commit marker, if it is there, then the folder's own ignore
## files, and the folder, with the folders left in it, which must then hold
## no file. So the plan outlives the files that it moved and staged, the
## marker every other file that a recovery reads, and the ignore files every
## file that Godot and Git would otherwise see. Before the commit point,
## .apply/old/ holds no file once its apply is rolled back or discarded, and
## one that is there was moved aside by an apply that is not done, as one
## that another editor of the checkout runs while this one takes its .apply/
## for one that stopped: only the folders of .apply/old/ are removed then,
## and never such a file. Returns {"ok": true}, or {"ok": false, "path": what
## it could not remove, or the first file left in a folder of .apply/ that no
## apply writes, which it never removes}. Each step can run again.
static func clean_up(dir: String, steps) -> Dictionary:
	var old := dir.path_join(OLD)
	var removed: Error = steps.remove_tree(old) if Disk.file_exists(dir.path_join(COMMITTED)) \
			else steps.remove_folders(old)
	if removed != OK:
		return {"ok": false, "path": OLD}
	if steps.remove_tree(dir.path_join(NEW)) != OK:
		return {"ok": false, "path": NEW}
	var files := [ApplyPlan.PATH]
	var d := DirAccess.open(dir.path_join(DIR))
	if d != null:
		d.include_hidden = true
		for name in d.get_files():
			if not DIR.path_join(name) in [ApplyPlan.PATH, COMMITTED, GDIGNORE, GITIGNORE]:
				files.append(DIR.path_join(name))
	files += [COMMITTED, GDIGNORE, GITIGNORE]
	for file in files:
		if Disk.file_exists(dir.path_join(file)) and steps.remove(dir.path_join(file)) != OK:
			return {"ok": false, "path": file}
	if steps.remove_folders(dir.path_join(DIR)) != OK:
		var left := Disk.files_under(dir.path_join(DIR))
		return {"ok": false, "path": DIR.path_join(left[0]) if not left.is_empty() else DIR}
	return {"ok": true}


## Returns whether the game's files in dir are those that their manifest
## records, as Validate checks them (FR-GODOT-04): {"ok": true} where there
## is no manifest, as before the first pull, or where each file of its files
## map is there, of the hash that it records, or else {"ok": false, "path":
## the manifest, where it is not one, or the first file that is not, and
## "unreadable": true where that file is there but cannot be read, as one
## that another program holds locked}.
static func consistent(dir: String) -> Dictionary:
	var manifest_path := dir.path_join(PathRules.MANIFEST)
	if not Disk.file_exists(manifest_path):
		return {"ok": true}
	var f := FileAccess.open(manifest_path, FileAccess.READ)
	if f == null:
		return {"ok": false, "path": PathRules.MANIFEST, "unreadable": true}
	var manifest := Manifest.parse(Disk.text_of(f.get_buffer(f.get_length())))
	if not manifest.ok:
		return {"ok": false, "path": PathRules.MANIFEST}
	var paths: Array = manifest.files.keys()
	paths.sort()
	for path in paths:
		var full := dir.path_join(path)
		if Disk.is_link(full):
			return {"ok": false, "path": String(path)}
		var held := Disk.hash_of_file(full)
		if held == "" and Disk.file_exists(full):
			return {"ok": false, "path": String(path), "unreadable": true}
		if held != manifest.files[path]:
			return {"ok": false, "path": String(path)}
	return {"ok": true}


## Returns what the dock shows of result, as run returns one, in messages,
## of the game whose files are in dir, as res://storycreep, which records a
## release in the index at index_path: "" for NONE. A file that it says to
## remove whose name starts with a dot, as the .DS_Store that macOS's Finder
## leaves in a folder that it opens, is one that a file manager may not
## show, which it says. Of a copy in .apply/old/, it names the planned path
## too, where the file before the apply belongs; and where storycreep.json
## is what does not match, it says that it is missing or cannot be read.
static func text(messages, result: Dictionary, dir: String, index_path: String = VersionIndex.PATH) -> String:
	var path := String(result.path)
	var args := {"version": String(result.version), "known": "yes" if result.version != "" else "no",
		"dir": dir + "/", "path": PathRules.shown(path), "reason": String(result.reason),
		"hidden": "yes" if path.get_file().begins_with(".") else "no",
		"planned": PathRules.shown(path.trim_prefix(OLD + "/")),
		"manifest": "yes" if path == PathRules.MANIFEST else "no"}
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
		lines.append(messages.t("apply.index_failed", {"path": ProjectSettings.globalize_path(index_path)}))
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


# _completed finishes the apply whose commit marker is there. The release
# that it records, and names, is its plan's, while the plan is there,
# whatever storycreep.json holds by then, as after a checkout of another
# branch while a cleanup that failed waits: once the plan is removed, the
# apply, or an earlier recovery, has recorded it, as each records it before
# it cleans up.
static func _completed(dir: String, steps, out: Dictionary, index_path: String) -> Dictionary:
	var plan := ApplyPlan.read(dir.path_join(ApplyPlan.PATH))
	if plan.state == "ok":
		out.version = plan.target.version
	var check := consistent(dir)
	if check.get("unreadable", false):
		return _blocked(out, FAILED, check.path)
	if not check.ok or not Disk.file_exists(dir.path_join(PathRules.MANIFEST)):
		return _blocked(out, INCONSISTENT, check.get("path", PathRules.MANIFEST))
	if plan.state == "ok":
		var target: Dictionary = plan.target
		out.recorded = VersionIndex.record(target.project_id, target.snapshot_id, target.version,
				target.schema_version, index_path)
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
	# files_under follows no link below old, but opens old itself.
	if Disk.is_link(old):
		return _blocked(out, UNEXPECTED, OLD)
	var moved := Array(Disk.files_under(old))
	moved.sort()
	for path in moved:
		var target := dir.path_join(path)
		var copy := old.path_join(path)
		if PathRules.problem_of(String(path)) != "" or Disk.is_link(copy):
			return _blocked(out, UNEXPECTED, OLD.path_join(path))
		var above := Disk.link_above(dir, String(path))
		if above != "":
			return _blocked(out, EDITED, above)
		if DirAccess.dir_exists_absolute(target) or Disk.is_link(target):
			return _blocked(out, EDITED, path)
		if Disk.file_exists(target):
			# The same file in its place, as one that the developer restored from
			# their version control, leaves the copy to remove. A file that
			# cannot be read is a step that failed, which a retry reads again.
			var held := Disk.hash_of_file(target)
			var aside := Disk.hash_of_file(copy)
			if held == "":
				return _blocked(out, FAILED, path)
			if aside == "":
				return _blocked(out, FAILED, OLD.path_join(path))
			if held != aside:
				return _blocked(out, EDITED, path)
			if steps.remove(copy) != OK:
				return _blocked(out, FAILED, OLD.path_join(path))
			continue
		if steps.make_dir(target.get_base_dir()) != OK or steps.move(copy, target) != OK:
			return _blocked(out, FAILED, path)
	if steps.remove_tree(dir.path_join(NEW)) != OK:
		return _blocked(out, FAILED, NEW)
	if Disk.file_exists(dir.path_join(ApplyPlan.PATH)) and steps.remove(dir.path_join(ApplyPlan.PATH)) != OK:
		return _blocked(out, FAILED, ApplyPlan.PATH)
	var check := consistent(dir)
	if not check.ok:
		return _blocked(out, FAILED if check.get("unreadable", false) else INCONSISTENT, check.path)
	var cleaned := clean_up(dir, steps)
	if not cleaned.ok:
		return _blocked(out, FAILED, cleaned.path)
	out.state = DISCARDED
	return out
