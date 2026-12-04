@tool
extends RefCounted

## The developer's confirmation of an apply (PRD FR-SYNC-04 AC2 and AC3,
## FR-GODOT-03 AC2, §7.5 step 5, §7.7), which an apply holds, and prepares
## before it writes anything: a confirmation of one target, a release of a
## project, and of the game's files that the review of it found that the
## apply would overwrite (LocalFiles.check), which the developer saw. prepare
## refuses an apply whose diff the Changes tab did not display
## (ChangesTab.confirmation), one that the developer did not confirm, and
## one whose files are no longer as the review found them, as when someone
## changed another file since, which the confirmation does not cover, so
## that no file that the developer was not shown is overwritten: the
## developer reviews and confirms again. It then backs the files up, unless
## the developer turned the backup off (backup.gd), and the apply names
## where (text).
##
## The apply is apply.gd's, and its dialog, which names the target's version
## and lists the files, the Changes tab's (changes/apply_dialog.gd), which
## displays its diff, and makes its confirmation (changes_tab.gd); the review
## that finds the files is the Releases tab's (releases_tab.gd).
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const LocalFiles := preload("local_files.gd")
const Backup := preload("backup.gd")

## The problems of prepare: the diff of the target was not displayed; the
## developer did not confirm the apply; the game's files changed since the
## review; or the backup failed.
const NOT_SHOWN := "not_shown"
const NOT_CONFIRMED := "not_confirmed"
const CHANGED := "changed"
const BACKUP_FAILED := "backup_failed"

## The target: {"project_id", "snapshot_id", "version", "paths": the paths of
## its manifest's files map, and "draft": whether it is the working draft,
## whose snapshot_id and version are ""}.
var target := {}
## The game's files that the apply would overwrite, as the review found them,
## as LocalFiles.check returns them.
var local := {}
## Whether prepare backs those files up: on unless the developer turns it
## off, as §7.7 says.
var backup := true
## Whether the Changes tab displayed the diff of the target, of the game's
## files as the review found them, without which no apply is made (AC2).
var diff_shown := false

var _confirmed := false


## Makes the confirmation of an apply of review_target, as target says, over
## the game's files that review_local, as LocalFiles.check returns them,
## lists, whose diff was displayed if shown is set.
func _init(review_target: Dictionary, review_local: Dictionary, shown: bool = false) -> void:
	target = review_target
	local = review_local
	diff_shown = shown


## Confirms the apply, as the developer does in its dialog.
func confirm() -> void:
	_confirmed = true


## Whether the developer confirmed the apply.
func confirmed() -> bool:
	return _confirmed


## Whether the apply overwrites a file that someone changed by hand, or that
## the manifest does not record, which the developer must be shown.
func overwrites_local_files() -> bool:
	return not local.files.is_empty()


## Checks, as an apply starts and before it writes anything, that the diff
## of its target was displayed, that the developer confirmed it, and that
## the files of the game whose manifest is at manifest_path are as the review
## found them, re-hashed, and those that the manifest lists that are gone
## the same, as the diff that was displayed read them (changes_tab.gd), and
## then backs up those that it overwrites, if backup is set, into root, at
## the Unix time at, or now. Returns {"ok":
## true, "backup": what Backup.write returned, or {} without a backup}, or
## {"ok": false, "error": NOT_SHOWN, NOT_CONFIRMED, CHANGED, with "local", the
## files as they are now, or BACKUP_FAILED, with "path", the file that was
## not copied, and "reason", Backup.READ_FAILED or Backup.WRITE_FAILED}. A
## confirmation whose files changed is no longer confirmed.
func prepare(manifest_path: String, root: String = Backup.DIR, at: float = -1.0) -> Dictionary:
	var checked := check(manifest_path)
	if not checked.ok:
		return checked
	var now: Dictionary = checked.local
	if not backup:
		return {"ok": true, "backup": {}}
	var saved := Backup.write(manifest_path.get_base_dir(), now, root, at)
	if not saved.ok:
		return {"ok": false, "error": BACKUP_FAILED, "path": saved.path, "reason": saved.error}
	return {"ok": true, "backup": saved}


## Checks what prepare checks before it backs anything up: that the diff of
## the target was displayed, that the developer confirmed the apply, and
## that the game's files whose manifest is at manifest_path are as the review
## found them. Returns {"ok": true, "local": the files, as LocalFiles.check
## found them now}, or the refusal that prepare returns. A confirmation whose
## files changed is no longer confirmed. A repair (repair.gd) checks it
## before it sets an apply's .apply/ aside, so that a repair that the
## developer must confirm again changes nothing.
func check(manifest_path: String) -> Dictionary:
	if not diff_shown:
		return {"ok": false, "error": NOT_SHOWN}
	if not _confirmed:
		return {"ok": false, "error": NOT_CONFIRMED}
	var now := LocalFiles.check(manifest_path, target.get("paths", []))
	if now.manifest_hash != local.manifest_hash or now.files != local.files \
			or now.gone != local.get("gone", []):
		_confirmed = false
		return {"ok": false, "error": CHANGED, "local": now}
	return {"ok": true, "local": now}


## Returns what the dock shows, in messages, of result, as prepare returns
## one: why the apply was refused, a backup's failure by whether a file could
## not be read or the backup not written, or where the files were backed up,
## by the path that the system shows, or "" for an apply that backed nothing
## up.
func text(messages, result: Dictionary) -> String:
	var version := String(target.get("version", ""))
	var kind := "draft" if target.get("draft", false) else "release"
	if result.ok:
		var saved: Dictionary = result.backup
		if saved.is_empty() or saved.path == "":
			return ""
		return messages.t("pull.backup.written", {"count": saved.copied.size(), "path": saved.global})
	match String(result.error):
		NOT_SHOWN:
			return messages.t("pull.confirm.not_shown", {"version": version, "target": kind})
		NOT_CONFIRMED:
			return messages.t("pull.confirm.needed", {"version": version, "target": kind})
		CHANGED:
			return messages.t("pull.confirm.changed", {"version": version, "target": kind})
	return messages.t("pull.backup.failed", {"path": String(result.get("path", "")),
		"reason": "read" if result.get("reason", "") == Backup.READ_FAILED else "write"})
