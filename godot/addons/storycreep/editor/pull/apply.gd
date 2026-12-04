@tool
extends RefCounted

## The planned, all-or-nothing apply of a release (PRD §7.5 step 6,
## FR-GODOT-03 AC1, AC3, AC6): it writes the release that the snapshot cache
## holds, or the project's working draft that a draft pull fetched there
## (§7.8), into the game's res://storycreep/, so that the folder holds either
## the files that it held before or the release's, and never a mix, whatever
## step fails, and wherever the editor's process stops. Its confirmation
## (confirmation.gd) is prepared once the preflight passes, before anything
## is written, which checks that the developer confirmed it and backs up the
## files that it overwrites.
##
## 1. Preflight, which changes nothing: no earlier apply's .apply/ is there;
##    the cache's release is still the one reviewed; no link is at a path of
##    the release, even of a file that it leaves as it is, nor at one that
##    the apply removes, nor at a folder between res://storycreep/ and such a
##    path, and no folder at such a path; every file that the apply moves
##    aside can be read, and is not read-only, which Windows would let the
##    apply move aside but never remove; and the disk has at least twice the
##    bytes of the files that it writes free, where Godot can read its free
##    space. The operations are each file of the release
##    that is not there (add) or not the release's (replace), in the order of
##    their paths, each file that the game's manifest lists that the release
##    does not, which is there (delete), and the manifest, storycreep.json,
##    last: a file that is the release's already is left.
## 2. Plan: .apply/, made afresh, so that of two applies that start at once,
##    as in two editors of the checkout, one alone goes on, with a
##    .gdignore, so that Godot neither imports nor exports it, and a
##    .gitignore of *, so that it is never committed, and .apply/plan.json
##    (apply_plan.gd), written once, read back, and checked, before any file
##    is moved or staged.
## 3. Stage: each file that the apply moves aside is moved to
##    .apply/old/<path> and back, which fails, on Windows, for a file that
##    another program holds open, as the editor or an antivirus, before any
##    is replaced; then each file that it writes is copied from the cache to
##    .apply/new/<path>, on the game's volume, and checked against the hash
##    that the release's manifest records; a file of the cache that cannot be
##    read is a release that the cache no longer holds as it was reviewed.
## 4. Swap: for each operation in order, the file there is moved to
##    .apply/old/<path> (replace, delete), and then the staged file into its
##    place (replace, add). The manifest is last, so that it never records
##    files that are not there. Before the stage or a swap moves a file, a
##    link put at its path, or at a folder above it, since the preflight,
##    which the move would reach through, rolls the apply back, as does a
##    file that it moves aside that is gone, or one put where the stage moves
##    a file back. A file moved aside that is not the one that the plan
##    records, as one that another program changed since the preflight read
##    it, or one that it holds open, which cannot be read, is moved back, and
##    the apply rolled back, so that no change of the developer's is removed
##    with .apply/old/; and so is the apply where a staged file's place was
##    taken meanwhile, which stops the rollback where the file moved aside
##    then cannot go back, unless what took its place is that file or the
##    release's. Each swap is then checked to stand, each file where it moved
##    it, and none where it removed one: a recovery that another editor of
##    the checkout runs meanwhile, which takes .apply/ for an apply that
##    stopped, may have undone one, which the apply then rolls back rather
##    than commit over; and so it does where the plan is no longer the one
##    that it wrote, which such a recovery removes once done.
## 5. Commit: the empty file .apply/committed, whose making is the commit
##    point; the release is then recorded in the local version index
##    (version_index.gd), and .apply/ removed, as Recovery.clean_up does. An
##    apply whose files are the release's already has no operation, and only
##    records the release.
##
## A step that fails before the commit point has recovery roll the apply
## back by its plan (Recovery.rollback), the stage's own move alone where no
## file was replaced yet, and the swaps that started alone after, so that a
## file of a swap that never started is left as it is, or, before the plan
## was verified, remove .apply/, which then holds no file that was moved,
## unless another apply made it first, which it leaves to that one; .apply/
## is removed as Recovery.clean_up does, the plan after the files that it
## moved and staged. The apply deletes only files that the game's manifest
## lists, and the release does not, so connection.json, every file that the
## addon never wrote, and anything outside the release's paths survive it
## (§7.5, AC6).
##
## The apply runs on the editor's main thread, as the confirmation's re-hash
## of the game's files does: a release's JSON applies in a fraction of a
## second, and only its assets take longer (plan note N106).
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const ApplyPlan := preload("apply_plan.gd")
const Recovery := preload("recovery.gd")
const Manifest := preload("manifest.gd")
const PathRules := preload("path_rules.gd")
const Disk := preload("disk.gd")
const Steps := preload("steps.gd")
const VersionIndex := preload("version_index.gd")

## Why an apply was refused before it changed anything: an earlier apply did
## not end, or another, as in another editor of the checkout, made .apply/
## first; the cache no longer holds the release reviewed; a file that the
## apply moves, or a copy that it staged, cannot be read; a file that it
## moves is read-only; a link or a folder is where it writes; the disk has
## too little room; a file that it moves is held open; or a file or a folder
## could not be written. A refusal after it changed something, or of cause
## EDITED, as before any swap: it was rolled back, so that the files are as
## they were, or its rollback stopped, which leaves .apply/ for the recovery
## that the dock retries.
const IN_PROGRESS := "in_progress"
const TARGET_CHANGED := "target_changed"
const UNREADABLE := "unreadable"
const READ_ONLY := "read_only"
const NOT_FILE := "not_file"
const NO_SPACE := "no_space"
const LOCKED := "locked"
const WRITE_FAILED := "write_failed"
const ROLLED_BACK := "rolled_back"
const INCOMPLETE := "incomplete"
## Why an apply rolled back, beside LOCKED and WRITE_FAILED: a file moved
## aside was changed, or one that it moves aside is gone, something was put
## where it writes or moves a file back, or a link where it moves a file, a
## staged file is gone, or a swap did not stand, as one that a recovery in
## another editor undid.
const EDITED := "edited"


## Applies the release that entry, a cache entry as SnapshotCache.lookup
## returns one, holds, as its manifest was reviewed, into the game whose
## files are in dir, as res://storycreep, with steps, a Steps, or new ones,
## and records it in the index at index_path. prepare, if valid, is called
## once the preflight passes, before anything is written, as the developer's
## confirmation is prepared (Confirmation.prepare), and returns {"ok": true}
## to go on, or the refusal that run then returns. Returns {"ok": true,
## "written": how many files it wrote, the manifest among them, "removed":
## how many it removed, "recorded": the error of recording the release, OK
## for none, "cleanup": {} or, where .apply/ could not be removed, the
## recovery's result, which the dock retries}, with "written" 0 where the
## files are the release's already, which records it all the same, or
## {"ok": false, "error": a refusal above, "path": the file that it is of,
## or "", "free" and "needed", in bytes, for NO_SPACE, and "recovery", for
## INCOMPLETE, the recovery's result, and, for ROLLED_BACK, "cause": why the
## step failed, LOCKED, WRITE_FAILED, or EDITED}.
static func run(dir: String, entry: Dictionary, steps = null, index_path: String = VersionIndex.PATH,
		prepare: Callable = Callable()) -> Dictionary:
	if steps == null:
		steps = Steps.new()
	var apply := dir.path_join(Recovery.DIR)
	if _there(apply):
		return {"ok": false, "error": IN_PROGRESS, "path": Recovery.DIR}
	var planned := preflight(dir, entry, steps)
	if not planned.ok:
		return planned
	var target: Dictionary = planned.target
	var ops: Array = planned.operations
	var m: Dictionary = target.manifest
	if prepare.is_valid():
		var prepared: Dictionary = prepare.call()
		if not prepared.ok:
			return prepared
	if ops.is_empty():
		return {"ok": true, "written": 0, "removed": 0, "cleanup": {},
			"recorded": VersionIndex.record(m.project_id, m.snapshot_id, m.version, m.schema_version, index_path)}

	# Plan: .apply/ is made afresh, so that of two applies that start at once,
	# as in two editors of the checkout, one alone goes on, and the other
	# leaves the folder to it.
	var made: Error = steps.make_dir(apply, true)
	if made == ERR_ALREADY_EXISTS and _there(apply):
		return {"ok": false, "error": IN_PROGRESS, "path": Recovery.DIR}
	var failed := ""
	if made != OK:
		failed = Recovery.DIR
	elif steps.write(dir.path_join(Recovery.GDIGNORE), PackedByteArray()) != OK:
		failed = Recovery.GDIGNORE
	elif steps.write(dir.path_join(Recovery.GITIGNORE), "*\n".to_utf8_buffer()) != OK:
		failed = Recovery.GITIGNORE
	elif steps.write(dir.path_join(ApplyPlan.PATH), ApplyPlan.encode(target.manifest, ops)) != OK \
			or not _verified(dir.path_join(ApplyPlan.PATH), ops):
		failed = ApplyPlan.PATH
	if failed != "":
		# No file was moved: the folder holds nothing of the game's.
		var cleaned := Recovery.clean_up(dir, steps)
		if not cleaned.ok:
			return _incomplete(m.version, Recovery.FAILED, cleaned.path)
		return {"ok": false, "error": WRITE_FAILED, "path": failed}

	# Stage: the files that the apply moves aside, moved and moved back, and
	# the files that it writes, copied from the cache. No file is replaced
	# yet, so a step that fails rolls back the stage's own move alone, of a
	# file that it moved aside and could not move back: a file that another
	# program changed meanwhile, which the stage did not move, is left as it
	# is, as a refusal leaves it.
	var old := dir.path_join(Recovery.OLD)
	for op in ops:
		if op.op == ApplyPlan.ADD:
			continue
		var full := dir.path_join(op.path)
		var aside := old.path_join(op.path)
		var link := _link_at(dir, op.path)
		if link != "":
			return _roll_back(dir, [], steps, EDITED, link, target.manifest.version, true)
		if steps.make_dir(aside.get_base_dir()) != OK:
			return _roll_back(dir, [], steps, WRITE_FAILED, Recovery.OLD.path_join(op.path).get_base_dir(),
					target.manifest.version, false)
		if steps.move(full, aside) != OK:
			# A file that is gone was removed or moved by another program since
			# the preflight read it (EDITED); else it is held open (LOCKED).
			if not Disk.file_exists(full):
				return _roll_back(dir, [], steps, EDITED, op.path, target.manifest.version, true)
			return _roll_back(dir, [], steps, LOCKED, op.path, target.manifest.version, false)
		# Something put in its place since it was moved aside, which a move never
		# takes the place of (EDITED), as the swap's move into place tells it;
		# else it could not be moved back (LOCKED).
		var back: Error = steps.move(aside, full)
		if back == ERR_ALREADY_EXISTS:
			return _roll_back(dir, [op], steps, EDITED, op.path, target.manifest.version, true)
		if back != OK:
			return _roll_back(dir, [op], steps, LOCKED, op.path, target.manifest.version, false)
	var staged := dir.path_join(Recovery.NEW)
	for op in ops:
		if op.op == ApplyPlan.DELETE:
			continue
		var copy := staged.path_join(op.path)
		var copied: Error = steps.make_dir(copy.get_base_dir())
		if copied == OK:
			copied = steps.copy(target.dir.path_join(op.path), copy)
		if copied == ERR_FILE_CANT_READ:
			# The cache's copy cannot be read, as when another checkout of the
			# game cleared the cache that it shares.
			return _roll_back(dir, [], steps, TARGET_CHANGED, op.path, target.manifest.version, false)
		if copied != OK:
			return _roll_back(dir, [], steps, WRITE_FAILED, Recovery.NEW.path_join(op.path), target.manifest.version,
					false)
		# A copy that cannot be read back, as one that an antivirus holds open,
		# is the copy's; one that is not the release's file, the cache's.
		var copied_hash := Disk.hash_of_file(copy)
		if copied_hash == "":
			return _roll_back(dir, [], steps, UNREADABLE, Recovery.NEW.path_join(op.path), target.manifest.version,
					false)
		if copied_hash != op.new:
			return _roll_back(dir, [], steps, TARGET_CHANGED, op.path, target.manifest.version, false)

	# Swap. A swap that fails rolls back the swaps before it, and its own once
	# it moved its file aside: the swaps after it never started, and their
	# files, which another program may have changed meanwhile, are left as
	# they are, as a refusal leaves them.
	for i in ops.size():
		var op: Dictionary = ops[i]
		var full := dir.path_join(op.path)
		var begun: Array = ops.slice(0, i)
		# A link put at the path, or at a folder above it, since the preflight,
		# which a move would reach through, named, as the recovery names one.
		var link := _link_at(dir, op.path)
		if link != "":
			return _roll_back(dir, begun, steps, EDITED, link, target.manifest.version, true)
		if op.op != ApplyPlan.ADD:
			var aside := old.path_join(op.path)
			if steps.make_dir(aside.get_base_dir()) != OK:
				return _roll_back(dir, begun, steps, WRITE_FAILED, Recovery.OLD.path_join(op.path).get_base_dir(),
						target.manifest.version, true)
			if steps.move(full, aside) != OK:
				return _roll_back(dir, begun, steps, LOCKED if Disk.file_exists(full) else EDITED, op.path,
						target.manifest.version, true)
			# The file moved aside is the one that the plan records, or another
			# program changed it since the preflight read it, as a sync client
			# or an editor that saves it, or holds it open, so that it cannot be
			# read (LOCKED): it is moved back, and the swaps before it rolled
			# back, so that the change is never removed with .apply/old/. One
			# that cannot be moved back blocks the recovery, which removes no
			# such copy.
			var moved := Disk.hash_of_file(aside)
			if moved != op.old:
				var cause := LOCKED if moved == "" else EDITED
				if steps.move(aside, full) != OK:
					return _roll_back(dir, ops.slice(0, i + 1), steps, cause, op.path, target.manifest.version, true)
				return _roll_back(dir, begun, steps, cause, op.path, target.manifest.version, true)
			begun = ops.slice(0, i + 1)
		if op.op != ApplyPlan.DELETE:
			if steps.make_dir(full.get_base_dir()) != OK:
				return _roll_back(dir, begun, steps, WRITE_FAILED, String(op.path).get_base_dir(),
						target.manifest.version, true)
			# Something there already was put there by something else since the
			# preflight, or since the file before the apply was moved aside,
			# which a move never takes the place of (EDITED): a rollback leaves
			# it where the apply adds the file, and stops at it where the file
			# moved aside cannot go back in its place, unless it is that file or
			# the release's; the staged file gone, as one that another program
			# removed (EDITED); else the staged file could not be moved, as one
			# held open (LOCKED). Each names the file that it is of.
			var from := staged.path_join(op.path)
			var moved_in: Error = steps.move(from, full)
			if moved_in == ERR_ALREADY_EXISTS:
				return _roll_back(dir, begun, steps, EDITED, op.path, target.manifest.version, true)
			if moved_in != OK:
				return _roll_back(dir, begun, steps, LOCKED if Disk.file_exists(from) else EDITED,
						Recovery.NEW.path_join(op.path), target.manifest.version, true)
	# Each swap stands: the file moved aside is in .apply/old/, and the staged
	# one in its place, or none where the apply removes it.
	for op in ops:
		if Disk.file_exists(dir.path_join(op.path)) != (op.op != ApplyPlan.DELETE) \
				or (op.op != ApplyPlan.ADD and not Disk.file_exists(old.path_join(op.path))):
			return _roll_back(dir, ops, steps, EDITED, op.path, target.manifest.version, true)

	# The plan is still there, as it was written: a recovery in another editor
	# that undid the swaps since they were checked removes it, with .apply/,
	# once it is done, which the marker's write would otherwise make again.
	if not _verified(dir.path_join(ApplyPlan.PATH), ops):
		return _roll_back(dir, ops, steps, EDITED, ApplyPlan.PATH, target.manifest.version, true)

	# Commit: the marker is the commit point, made or not, whatever its write
	# says, since it holds nothing.
	var committed := dir.path_join(Recovery.COMMITTED)
	steps.write(committed, PackedByteArray())
	if not Disk.file_exists(committed):
		return _roll_back(dir, ops, steps, WRITE_FAILED, Recovery.COMMITTED, target.manifest.version, true)
	var out := {"ok": true, "written": 0, "removed": 0, "cleanup": {},
		"recorded": VersionIndex.record(m.project_id, m.snapshot_id, m.version, m.schema_version, index_path)}
	for op in ops:
		if op.op == ApplyPlan.DELETE:
			out.removed += 1
		else:
			out.written += 1
	var cleaned := Recovery.clean_up(dir, steps)
	if not cleaned.ok:
		out.cleanup = {"state": Recovery.CLEANUP_FAILED, "version": m.version, "reason": "", "path": cleaned.path,
			"recorded": OK}
	return out


## Checks what run's preflight checks, with steps, but that no earlier
## apply's .apply/ is there, of an apply of the release that entry holds
## into the game whose files are in dir, and changes nothing, as a repair
## does before it sets an apply's .apply/ aside (repair.gd). Returns {"ok":
## true, "target": the release, as _target reads it, "operations" and
## "bytes", as operations returns them}, or the refusal that run returns:
## TARGET_CHANGED, NOT_FILE, UNREADABLE, READ_ONLY, or NO_SPACE.
static func preflight(dir: String, entry: Dictionary, steps = null) -> Dictionary:
	if steps == null:
		steps = Steps.new()
	var target := _target(entry)
	if not target.ok:
		return {"ok": false, "error": TARGET_CHANGED, "path": PathRules.MANIFEST}
	var planned := operations(dir, target)
	if not planned.ok:
		return planned
	var fits := room(dir, planned, steps)
	if not fits.ok:
		return fits
	planned.target = target
	return planned


## Checks, with steps, that the volume of the game's files in dir has the
## room that an apply of planned, as operations returns it, needs, as run's
## preflight checks it: twice the bytes that it writes, where it writes any.
## Returns {"ok": true}, or {"ok": false, "error": NO_SPACE, "path": "",
## "free", "needed"}. A repair checks it again once it has backed up the
## files that it overwrites, which may take that room (repair.gd).
static func room(dir: String, planned: Dictionary, steps) -> Dictionary:
	if not planned.operations.is_empty():
		# Godot reports 0 for a volume whose free space it cannot read, which
		# is left to the apply's first write, as a disk that fills as it runs.
		var free: int = steps.space_left(_existing(dir))
		if free > 0 and free < 2 * planned.bytes:
			return {"ok": false, "error": NO_SPACE, "path": "", "free": free, "needed": 2 * planned.bytes}
	return {"ok": true}


## Returns the operations of an apply of target, as _target reads one, into
## the game whose files are in dir: {"ok": true, "operations": each {"op",
## "path", "old", "new"}, as ApplyPlan.encode takes them, "bytes": the bytes
## of the files that they write}, or {"ok": false, "error": NOT_FILE,
## UNREADABLE, or READ_ONLY, "path"}.
static func operations(dir: String, target: Dictionary) -> Dictionary:
	var files: Dictionary = target.files
	var recorded := {}
	var manifest_path := dir.path_join(PathRules.MANIFEST)
	if FileAccess.file_exists(manifest_path):
		var current := Manifest.parse(Disk.text_of(FileAccess.get_file_as_bytes(manifest_path)))
		if current.ok:
			recorded = current.files
	var paths := files.keys()
	for path in recorded:
		if not files.has(path) and Disk.file_exists(dir.path_join(path)):
			paths.append(path)
	paths.erase(PathRules.MANIFEST)
	paths.sort()
	paths.append(PathRules.MANIFEST)
	var ops := []
	var bytes := 0
	for path in paths:
		if _not_file(dir, path):
			return {"ok": false, "error": NOT_FILE, "path": path}
		var full := dir.path_join(path)
		var old := ""
		if Disk.file_exists(full):
			old = Disk.hash_of_file(full)
			if old == "":
				return {"ok": false, "error": UNREADABLE, "path": path}
		if old != "" and old != files.get(path, "") and FileAccess.get_read_only_attribute(full):
			# Windows moves a read-only file but never removes it, as the
			# cleanup of .apply/old/ would.
			return {"ok": false, "error": READ_ONLY, "path": path}
		if not files.has(path):
			ops.append({"op": ApplyPlan.DELETE, "path": path, "old": old, "new": ""})
		elif old != files[path]:
			ops.append({"op": ApplyPlan.REPLACE if old != "" else ApplyPlan.ADD, "path": path, "old": old,
				"new": files[path]})
			var f := FileAccess.open(target.dir.path_join(path), FileAccess.READ)
			bytes += f.get_length() if f != null else 0
	return {"ok": true, "operations": ops, "bytes": bytes}


## Returns what the dock shows of result, as run returns one, of an apply of
## the release version, or of the working draft where draft is set, into the
## game whose files are in dir, as res://storycreep, which recorded it in the
## index at index_path, in messages.
static func text(messages, result: Dictionary, version: String, dir: String,
		index_path: String = VersionIndex.PATH, draft: bool = false) -> String:
	var target := "draft" if draft else "release"
	var lines := PackedStringArray()
	if result.ok:
		if result.written == 0:
			lines.append(messages.t("apply.unchanged", {"version": version, "dir": dir + "/", "target": target}))
		else:
			lines.append(messages.t("apply.applied", {"version": version, "written": result.written,
				"removed": result.removed, "dir": dir + "/", "target": target}))
		if result.recorded != OK:
			lines.append(messages.t("apply.index_failed", {"path": ProjectSettings.globalize_path(index_path)}))
		if not result.cleanup.is_empty():
			lines.append(Recovery.text(messages, result.cleanup, dir, index_path))
		return "\n".join(lines)
	var args := {"version": version, "dir": dir + "/", "path": PathRules.shown(String(result.get("path", ""))),
		"target": target, "cause": String(result.get("cause", "")), "free": int(result.get("free", 0)) >> 20,
		"needed": (int(result.get("needed", 0)) + (1 << 20) - 1) >> 20}
	match String(result.error):
		IN_PROGRESS:
			return messages.t("apply.in_progress", args)
		TARGET_CHANGED:
			return messages.t("apply.target_changed", args)
		UNREADABLE:
			return messages.t("apply.unreadable", args)
		READ_ONLY:
			return messages.t("apply.read_only", args)
		NOT_FILE:
			return messages.t("apply.not_file", args)
		NO_SPACE:
			return messages.t("apply.no_space", args)
		LOCKED:
			return messages.t("apply.locked", args)
		ROLLED_BACK:
			return messages.t("apply.rolled_back", args)
		INCOMPLETE:
			return messages.t("apply.incomplete", args) + "\n" \
					+ Recovery.text(messages, result.recovery, dir, index_path)
	return messages.t("apply.write_failed", args)


# _target reads the release, or the working draft, that entry holds from the
# cache again: {"ok": true, "dir": the entry's folder, "manifest": its
# manifest, as Manifest.parse reads it, "files": the hash of each file that
# the apply writes, by its path, the manifest's own among them}, or {"ok":
# false} where the cache no longer holds what was reviewed, as when another
# checkout of the game, which shares the cache, cleared it, or a draft pull
# there replaced the draft.
static func _target(entry: Dictionary) -> Dictionary:
	var path := String(entry.path).path_join(PathRules.MANIFEST)
	if not FileAccess.file_exists(path):
		return {"ok": false}
	var bytes := FileAccess.get_file_as_bytes(path)
	var manifest := Manifest.parse(Disk.text_of(bytes))
	var reviewed: Dictionary = entry.manifest
	if not manifest.ok or manifest.channel != reviewed.channel or manifest.project_id != reviewed.project_id \
			or manifest.snapshot_id != reviewed.snapshot_id or manifest.schema_version != reviewed.schema_version \
			or manifest.pulled_at != reviewed.pulled_at or manifest.files != reviewed.files:
		return {"ok": false}
	var files: Dictionary = manifest.files.duplicate()
	files[PathRules.MANIFEST] = Disk.hash_of(bytes)
	return {"ok": true, "dir": String(entry.path), "manifest": manifest, "files": files}


# _there reports whether something is at path, a folder, a file, or a link.
static func _there(path: String) -> bool:
	return Disk.is_link(path) or Disk.file_exists(path) or DirAccess.dir_exists_absolute(path)


# _verified reports whether the plan at path, read back, is the plan of ops.
static func _verified(path: String, ops: Array) -> bool:
	var plan := ApplyPlan.read(path)
	return plan.state == "ok" and plan.operations == ops


# _not_file reports whether a link is at path, of the game whose files are
# in dir, or at a folder between dir and it, or a file at such a folder, or
# a folder at path itself.
static func _not_file(dir: String, path: String) -> bool:
	var at := dir
	var parts := path.split("/")
	for i in parts.size() - 1:
		at = at.path_join(parts[i])
		if Disk.is_link(at) or Disk.file_exists(at):
			return true
	var full := dir.path_join(path)
	return Disk.is_link(full) or DirAccess.dir_exists_absolute(full)


# _link_at returns the path, from dir, of a link at path, of the game whose
# files are in dir, or at a folder between dir and it, or "" where none is.
static func _link_at(dir: String, path: String) -> String:
	var above := Disk.link_above(dir, path)
	if above == "" and Disk.is_link(dir.path_join(path)):
		return path
	return above


# _existing returns dir, or the nearest folder above it that exists, whose
# volume's free space the apply needs.
static func _existing(dir: String) -> String:
	var at := dir
	while not DirAccess.dir_exists_absolute(at) and at.get_base_dir() != at and at != "res://":
		at = at.get_base_dir()
	return at


# _roll_back rolls the apply of the release version back by ops, the
# operations of its plan that started, after the step of the file path
# failed with cause, and removes .apply/: a refusal of cause where swapped
# is not set, as where no file was swapped yet, so that none was replaced,
# and else ROLLED_BACK, as for cause EDITED, whose refusal is ROLLED_BACK
# before any swap too.
static func _roll_back(dir: String, ops: Array, steps, cause: String, path: String, version: String,
		swapped: bool) -> Dictionary:
	var back := Recovery.rollback(dir, ops, steps)
	if not back.ok:
		return _incomplete(version, back.reason, back.path)
	var cleaned := Recovery.clean_up(dir, steps)
	if not cleaned.ok:
		return _incomplete(version, Recovery.FAILED, cleaned.path)
	if not swapped:
		return {"ok": false, "error": cause, "path": path}
	return {"ok": false, "error": ROLLED_BACK, "cause": cause, "path": path}


# _incomplete returns the refusal of an apply of the release version that
# left .apply/, with the blocking state that its recovery is in, as
# Recovery.run would return it: it stopped at the file path, for reason.
static func _incomplete(version: String, reason: String, path: String) -> Dictionary:
	return {"ok": false, "error": INCOMPLETE, "path": path, "recovery": {"state": Recovery.BLOCKED,
		"version": version, "reason": reason, "path": path, "recorded": OK}}
