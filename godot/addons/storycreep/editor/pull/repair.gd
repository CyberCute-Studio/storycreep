@tool
extends RefCounted

## Repair (PRD FR-GODOT-04 AC3, §7.5): re-pulls the release that the game's
## files pin, as their manifest, storycreep.json, names it, and applies it
## through the planned apply (apply.gd), over every file that is not the
## release's, so that the files pass Validate after. The release is fetched
## into the snapshot cache first, unless the cache holds it whole
## (status/status_tab.gd), at the manifest's version of the published
## format, where the addon reads it, or else at the newest that it reads.
##
## Repair is offered only for a pin that it can re-pull (pin_of): not before
## the first pull, nor where storycreep.json cannot be read as a manifest,
## as a pull reads one, and as the Releases tab reads its pin, whose pin is
## unknown, which restoring it from version control, or reviewing and
## applying a release, settles; nor for the working draft, whose pull is
## plan item 101's.
##
## Where an apply waits for its recovery, as the dock's blocking state
## shows, what the apply's preflight refuses is checked first
## (Apply.preflight), the files that the repair overwrites that were changed
## by hand backed up, and the room that the apply needs checked again, which
## that backup may have taken, so that a repair that either refuses, as of a
## disk too full, leaves the wait for the recovery as it is. Its .apply/ is
## then set aside (set_aside), before the apply: every file that it holds
## but its ignore files is copied into a new backup,
## user://storycreep/backup/<timestamp>/.apply/, as backup.gd names one,
## and each copy checked to be its file, before those files, and nothing
## else, are removed, in §7.5's order, and the folder with them. A file that
## .apply/old/ holds may be the only copy of a file that was changed by
## hand, or during the apply, which the backup keeps. A link in .apply/,
## which no apply makes, refuses the repair, which never reaches through
## one, and so does a file that cannot be read, or copied, or removed, which
## leaves the files and their backup as they are for a repair, or a
## recovery, to run again. A file that the apply had added already, which
## storycreep.json does not list, stays, as every file that it does not list
## does, and Validate then lists it. An .apply/ that is there while no
## recovery waits, as of an apply that another editor runs, or one that its
## recovery has not seen yet, is refused, as an apply refuses one
## (Apply.IN_PROGRESS), which changes nothing, and the dock then runs its
## recovery.
##
## Like an apply, a repair holds a confirmation (confirmation.gd), of the
## files that it overwrites that were changed by hand, which the developer
## saw in its dialog, and which it backs up, unless the developer turned the
## backup off; it displays no diff, since it writes the release that the
## files already pin.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Manifest := preload("manifest.gd")
const PathRules := preload("path_rules.gd")
const Disk := preload("disk.gd")
const Steps := preload("steps.gd")
const Recovery := preload("recovery.gd")
const Apply := preload("apply.gd")
const Backup := preload("backup.gd")
const VersionIndex := preload("version_index.gd")
const LocalPin := preload("../releases/local_pin.gd")

## Why the files' pin cannot be re-pulled: there is no manifest; it cannot be
## read as one; or it pins the working draft.
const NO_MANIFEST := "no_manifest"
const INVALID := "invalid"
const DRAFT := "draft"

## Why .apply/ could not be set aside: a link is in it; a file of it could
## not be read; its backup could not be written; or a file of it could not
## be removed, or something is left in it that was not backed up.
const LINK := "link"
const READ_FAILED := "read_failed"
const WRITE_FAILED := "write_failed"
const REMOVE_FAILED := "remove_failed"

## The refusal of a repair whose .apply/ could not be set aside.
const SET_ASIDE := "set_aside"


## Returns the release that the manifest at manifest_path pins: {"ok": true,
## "project_id", "snapshot_id", "version", "schema_version"}, or {"ok":
## false, "reason": NO_MANIFEST, INVALID, or DRAFT}.
static func pin_of(manifest_path: String) -> Dictionary:
	return manifest_of(manifest_path).pin


## Reads the manifest at manifest_path once, as the Status tab shows it:
## returns {"pin": what pin_of returns of it, "local": what LocalPin.read
## returns of it, as the Releases tab reads the files' pin, or {} where it is
## not there or cannot be read as a manifest, and "files": how many files
## its files map lists, or 0}. A manifest is one that can be read where a
## pull reads it (Manifest.parse), and LocalPin.read reads its pin, of a
## release or of the draft, as with the project's name, so that what the
## Status tab says of the files and whether Repair re-pulls them agree.
static func manifest_of(manifest_path: String) -> Dictionary:
	var out := {"pin": {"ok": false, "reason": NO_MANIFEST}, "local": {}, "files": 0}
	if not Disk.file_exists(manifest_path):
		return out
	out.pin = {"ok": false, "reason": INVALID}
	var f := FileAccess.open(manifest_path, FileAccess.READ)
	if f == null:
		return out
	var manifest := Manifest.parse(Disk.text_of(f.get_buffer(f.get_length())))
	f = null
	if not manifest.ok:
		return out
	var local := LocalPin.read(manifest_path)
	if not String(local.state) in [LocalPin.RELEASE, LocalPin.DRAFT] \
			or (local.state == LocalPin.RELEASE) != (manifest.channel == Manifest.RELEASE):
		return out
	out.local = local
	out.files = manifest.files.size()
	if manifest.channel != Manifest.RELEASE:
		out.pin = {"ok": false, "reason": DRAFT}
	else:
		out.pin = {"ok": true, "project_id": manifest.project_id, "snapshot_id": manifest.snapshot_id,
			"version": manifest.version, "schema_version": manifest.schema_version}
	return out


## Returns the version of the published format that a repair of pin, as
## pin_of returns one, fetches the release at: the pin's, where versions, a
## SchemaVersions, reads it, or else the newest that it reads.
static func schema_of(pin: Dictionary, versions) -> int:
	if versions.reads(int(pin.schema_version)):
		return int(pin.schema_version)
	return versions.supported_schema().max


## Repairs the game whose files are in dir, as res://storycreep, with the
## release that entry, a cache entry as SnapshotCache.lookup returns one,
## holds, which its pin names, with steps, a Steps, or new ones: applies the
## release, as Apply.run does, which prepares confirmation, a Confirmation of
## the repair, which the developer confirmed, as its preflight passes,
## backing up into root, at the Unix time at, or now, the files that it
## overwrites, and records the release in the index at index_path. Where
## .apply/ is there, and blocked is set, as where the dock shows the
## blocking state of the apply that left it, the apply's preflight, the
## confirmation's prepare, and the room that the apply needs, come first,
## then .apply/ is set aside into a backup in root, and the apply checks the
## confirmation again; where blocked is not set, the repair is refused as an
## apply refuses it, and changes nothing. Returns what Apply.run returned,
## with "aside": what set_aside returned, or {} where .apply/ was not there,
## "prepared": what the confirmation's prepare returned, or {}, and, where
## the check of a confirmation prepared before .apply/ was set aside refused
## after it, "refused": what that check returned, with "error"
## "confirmation"; or the refusal of the preflight, or of the room, with
## "aside" {} and "prepared"; or {"ok": false, "error": Apply.IN_PROGRESS,
## "path": Recovery.DIR, "aside": {}, "prepared": {}}; or {"ok": false,
## "error": SET_ASIDE, "aside": what set_aside returned, "prepared"}. A
## refusal of the confirmation's prepare is {"ok": false, "error":
## "confirmation", "prepared": the refusal, "aside"}, which changes nothing.
static func run(dir: String, entry: Dictionary, confirmation, steps = null,
		index_path: String = VersionIndex.PATH, root: String = Backup.DIR, at: float = -1.0,
		blocked: bool = false) -> Dictionary:
	if steps == null:
		steps = Steps.new()
	var manifest_path := dir.path_join(PathRules.MANIFEST)
	var prepared := {}
	var aside := {}
	var apply := dir.path_join(Recovery.DIR)
	if Disk.is_link(apply) or Disk.file_exists(apply) or DirAccess.dir_exists_absolute(apply):
		if not blocked:
			return {"ok": false, "error": Apply.IN_PROGRESS, "path": Recovery.DIR, "aside": {}, "prepared": {}}
		# What the apply refuses, and the backup of the files that it
		# overwrites, come before .apply/ is set aside, so that a repair that
		# they refuse, as of a disk too full, leaves the wait for the recovery
		# as it is; and so does the room that the apply needs, checked again
		# once that backup took its own, where it is on the game's volume.
		var pre := Apply.preflight(dir, entry, steps)
		if not pre.ok:
			pre.merge({"aside": {}, "prepared": {}})
			return pre
		prepared = confirmation.prepare(manifest_path, root, at)
		if not prepared.ok:
			return {"ok": false, "error": "confirmation", "prepared": prepared, "aside": {}}
		var fits := Apply.room(dir, pre, steps)
		if not fits.ok:
			fits.merge({"aside": {}, "prepared": prepared})
			return fits
		aside = set_aside(dir, root, steps, at)
		if not aside.ok:
			return {"ok": false, "error": SET_ASIDE, "aside": aside, "prepared": prepared}
	# A confirmation prepared before .apply/ was set aside is checked again:
	# the files must still be those that it backed up.
	var refused := {}
	var result := Apply.run(dir, entry, steps, index_path, func() -> Dictionary:
		if not prepared.is_empty():
			var again: Dictionary = confirmation.check(manifest_path)
			if again.ok:
				return {"ok": true}
			refused.merge(again)
			return {"ok": false, "error": "confirmation", "prepared": again}
		prepared.merge(confirmation.prepare(manifest_path, root, at))
		return {"ok": true} if prepared.ok else {"ok": false, "error": "confirmation", "prepared": prepared})
	result.aside = aside
	result.prepared = prepared
	if not refused.is_empty():
		result.refused = refused
	return result


## Sets the .apply/ of the game whose files are in dir aside, as Repair
## does, with steps: copies each of its files but its ignore files into a
## new backup in root, made at the Unix time at, or now, under .apply/,
## checks each copy against its file, and removes those files, the files
## moved aside and staged first, the plan, any other, and the commit marker
## last, then the ignore files, and the folder, which must then hold
## nothing. A file at .apply/, where a folder belongs, is set aside alike.
## Returns {"ok": true, "path": the backup's directory, or "" where there
## was nothing to copy, as where no .apply/ is there, "global": the path of
## it that the system shows, or "", "copied": the files copied, from
## .apply/}, or {"ok": false, "error": LINK, READ_FAILED, WRITE_FAILED, or
## REMOVE_FAILED, "path": the file, from dir, as .apply/old/boards/a.json,
## "backup" and "global": the backup, which a failure to remove keeps, and
## any other leaves none of}.
static func set_aside(dir: String, root: String = Backup.DIR, steps = null, at: float = -1.0) -> Dictionary:
	if steps == null:
		steps = Steps.new()
	var apply := dir.path_join(Recovery.DIR)
	var none := {"ok": true, "path": "", "global": "", "copied": []}
	if Disk.is_link(apply):
		return {"ok": false, "error": LINK, "path": Recovery.DIR, "backup": "", "global": ""}
	var files := []
	if Disk.file_exists(apply):
		files = [""]
	elif DirAccess.dir_exists_absolute(apply):
		var link := _link_below(apply, "")
		if link != "":
			return {"ok": false, "error": LINK, "path": Recovery.DIR.path_join(link), "backup": "", "global": ""}
		files = _ordered(Array(Disk.files_under(apply)))
	else:
		return none
	var kept := []
	for file in files:
		if not file in [".gdignore", ".gitignore"]:
			kept.append(file)
	var backup := ""
	if not kept.is_empty():
		backup = Backup.make(root, at)
		if backup == "":
			return {"ok": false, "error": WRITE_FAILED, "path": _shown(kept[0]), "backup": "", "global": ""}
		for file in kept:
			var from := apply.path_join(file) if file != "" else apply
			var to := backup.path_join(Recovery.DIR).path_join(file) if file != "" else backup.path_join(Recovery.DIR)
			var copied := Disk.copy_file(from, to)
			# A copy is its file's only where both hashes could be read: ""
			# is the hash of a file that cannot be.
			if copied == OK:
				var held := Disk.hash_of_file(to)
				if held == "" or held != Disk.hash_of_file(from):
					copied = ERR_FILE_CANT_READ
			if copied != OK:
				Disk.remove_tree(backup)
				return {"ok": false, "error": READ_FAILED if copied == ERR_FILE_CANT_READ else WRITE_FAILED,
					"path": _shown(file), "backup": "", "global": ""}
	var global := ProjectSettings.globalize_path(backup) if backup != "" else ""
	var failed := {"ok": false, "error": REMOVE_FAILED, "backup": backup, "global": global}
	for file in files:
		if steps.remove(apply.path_join(file) if file != "" else apply) != OK:
			failed.path = _shown(file)
			return failed
	if files != [""] and steps.remove_folders(apply) != OK:
		var left := Disk.files_under(apply)
		failed.path = _shown(left[0]) if not left.is_empty() else Recovery.DIR
		return failed
	return {"ok": true, "path": backup, "global": global, "copied": kept}


# _ordered returns the files of .apply/, from it, in the order that set_aside
# removes them: those moved aside and staged, the plan, any other, the
# commit marker, and the ignore files.
static func _ordered(files: Array) -> Array:
	var rank := func(file: String) -> int:
		if file.begins_with("old/") or file.begins_with("new/"):
			return 0
		if file == "plan.json":
			return 1
		if file == "committed":
			return 3
		if file in [".gdignore", ".gitignore"]:
			return 4
		return 2
	files.sort_custom(func(a, b):
		var ra: int = rank.call(a)
		var rb: int = rank.call(b)
		return ra < rb or (ra == rb and a < b))
	return files


# _link_below returns the first link below dir, the folder at, from dir, as
# old/boards, a file's or a folder's, in the order of their names, or "".
static func _link_below(dir: String, at: String) -> String:
	var d := DirAccess.open(dir.path_join(at) if at != "" else dir)
	if d == null:
		return ""
	d.include_hidden = true
	d.include_navigational = false
	var names := []
	for name in d.get_files():
		names.append(name)
	for name in d.get_directories():
		names.append(name)
	names.sort()
	for name in names:
		var path: String = at.path_join(name) if at != "" else name
		if Disk.link_in(d, name):
			return path
		if d.dir_exists(name):
			var below := _link_below(dir, path)
			if below != "":
				return below
	return ""


# _shown returns a file of .apply/, from it, from the game's folder.
static func _shown(file: String) -> String:
	return Recovery.DIR.path_join(file) if file != "" else Recovery.DIR
