@tool
extends ScrollContainer

## The Status tab of the Storycreep dock (PRD §8.2, FR-GODOT-04,
## FR-SYNC-08).
##
## Above, the game's files: what their manifest, res://storycreep/
## storycreep.json, says that they are, as release 1.4.0 of a project, of so
## many files; Validate, which checks them, and the game's export presets,
## on a thread of its own, with Cancel, and lists what it found
## (validate/validate.gd, validate_job.gd); and Repair, which re-pulls the
## release that the files pin (pull/repair.gd): where the snapshot cache
## holds the release whole, it opens a dialog that names the release, lists
## the files that it overwrites that were changed by hand, with their
## backup, on at first, and says where an apply that waits for its recovery
## is set aside; else it fetches the release into the cache, as Review
## changes fetches one, at the manifest's version of the format, where the
## addon reads it, of the connection's project alone, with its token,
## asynchronous, with Cancel, and then says that the cache holds it, where
## the files still pin it, as they may not once a download ends, so that
## Repair, clicked again, opens the dialog. No dialog opens by itself as a
## download ends, as over another that the developer has open, which Godot
## refuses: a window has one exclusive child at a time. Only the dialog's
## button repairs, and Validate then runs again, which passes once the
## files are the release's (AC3), as it does after a repair that set an
## apply's .apply/ aside and was then refused. Repair is disabled, and
## says why, where the files pin no release that it can re-pull, as before
## the first pull, where storycreep.json cannot be read, or for the working
## draft (Repair.pin_of); a release that the cache does not hold needs the
## connection to be of the files' project. The dock's blocking state of an
## apply that waits for its recovery offers Repair too (dock.gd), which this
## tab runs, and which sets that apply's .apply/ aside only while the dock
## shows that state (recovery_blocked): a repair that finds .apply/
## otherwise is refused, as an apply is, and the dock runs its recovery.
##
## Then the policy pin of the connection settings' file (PRD §7.6), which
## pins a release by its version, pinnedVersion in connection.json, so that
## Validate fails once the files are another release, or the working draft:
## Pin writes the version of the release that the files hold, as it reads
## them again first, and Unpin removes it, through the Connection tab, which
## refuses to write a token into the file (ConnectionTab.set_policy_pin), and
## a change that the tab does not write is named in the error colour. Pin
## is disabled while the files are the working draft, which has no version
## to pin (§7.8, FR-SYNC-06 AC2), and says why.
##
## Below, the local snapshot cache (pull/snapshot_cache.gd), outside the
## game's source tree, as how many releases of how many projects it holds,
## the bytes that they take, and where it is, or, where it holds no release,
## the bytes of what it holds else, as a working draft; how many releases of
## each project it keeps, which the developer sets, as their editor settings
## keep it (DeveloperSettings.cache_retention), and which prunes the cache at
## once, never pruning the release that the game's files pin nor the one
## that the Releases tab shows the review of; and Clear cache, which removes
## every release that it holds, of every project, while no review fetches
## one into it. The cache is never needed for the game to run: clearing it
## leaves every file of the game as it is, and a review fetches a release
## again (AC1). The summary is read again as the cache changes, and as the
## dock reads the project's files again, where another checkout of the
## game, which shares user://, changed the cache (reload).
##
## The tab scrolls, as the dock's other tabs do.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## Emitted as a repair, which the developer confirmed, is about to move the
## game's files, so that the dock stops what reads them, as the Changes
## tab's diff: Windows refuses to move a file that is open.
signal repairing
## Emitted once a repair ends, with what Repair.run returned, which the dock
## shows the recovery of, and has the editor scan the game's files after.
signal repaired(result: Dictionary)

const SnapshotCache := preload("../pull/snapshot_cache.gd")
const DeveloperSettings := preload("../connection/developer_settings.gd")
const ApiClient := preload("../connection/api_client.gd")
const Failures := preload("../connection/failures.gd")
const FetchText := preload("../pull/fetch_text.gd")
const LocalPin := preload("../releases/local_pin.gd")
const LocalFiles := preload("../pull/local_files.gd")
const Confirmation := preload("../pull/confirmation.gd")
const Repair := preload("../pull/repair.gd")
const Apply := preload("../pull/apply.gd")
const Recovery := preload("../pull/recovery.gd")
const Backup := preload("../pull/backup.gd")
const VersionIndex := preload("../pull/version_index.gd")
const Disk := preload("../pull/disk.gd")
const Validate := preload("../validate/validate.gd")
const ValidateJob := preload("../validate/validate_job.gd")
const ExportPresets := preload("../validate/export_presets.gd")
const ApplyDialog := preload("../changes/apply_dialog.gd")
const SchemaVersions := preload("../../runtime/schema_versions.gd")
const ConnectionSettings := preload("../connection/connection_settings.gd")

## Called before a repair moves a file, as a test's fault injection gives
## them, or null for the steps of the game's files (pull/steps.gd).
var repair_steps = null
## Whether the dock shows the blocking state of an apply that waits for its
## recovery (Dock.show_recovery), whose .apply/ a repair then sets aside.
var recovery_blocked := false

var _messages
var _settings
var _cache
# _kept returns the IDs of the releases that retention never prunes: the
# one that the game's files pin, and the one whose review is shown.
var _kept := Callable()
var _http
var _connection
var _network_allowed := true
var _user_agent := ""
var _manifest_path := LocalPin.PATH
var _backup_dir := Backup.DIR
var _index_path := VersionIndex.PATH
var _presets_path := ExportPresets.PATH
var _versions = null
var _result_failed := false
# _stale is whether the cache changed since the summary was read, and _shown
# the cache's entries that the summary was read of.
var _stale := true
var _shown := []
# _job is the validation that runs, or null; _validated what the last one
# found, or {}; _fetch the download of a repair, or null; _pending the
# repair that its dialog waits for the developer to confirm, or {}.
var _job = null
var _validated := {}
var _fetch = null
var _pending := {}
# _pin is what Repair.pin_of returns of the files' manifest, as the tab read
# it last (_show_files).
var _pin := {"ok": false, "reason": Repair.NO_MANIFEST}
var _validate_failed := false
var _repair_failed := false
var _policy_failed := false
var _policy_result_failed := false
# _policy is the connection settings' policy pin, as
# ConnectionSettings.policy_pin_of reads it.
var _policy := {"pinned": false, "version": "", "valid": false, "readable": true}

var _box := VBoxContainer.new()
var _files := Label.new()
var _validate := Button.new()
var _repair := Button.new()
var _cancel := Button.new()
var _validate_label := Label.new()
var _repair_label := Label.new()
var _policy_label := Label.new()
var _pin_button := Button.new()
var _unpin_button := Button.new()
var _policy_result := Label.new()
var _summary := Label.new()
var _retention_label := Label.new()
var _retention := SpinBox.new()
var _clear := Button.new()
var _result := Label.new()
var _dialog := ApplyDialog.new()


func _init() -> void:
	horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	add_child(_box)
	for label in [_files, _validate_label, _repair_label, _policy_label, _policy_result, _summary, _result]:
		label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		label.custom_minimum_size.x = 240
	_box.add_child(_files)
	var actions := HFlowContainer.new()
	for button in [_validate, _repair, _cancel]:
		actions.add_child(button)
	_box.add_child(actions)
	_box.add_child(_validate_label)
	_box.add_child(_repair_label)
	_box.add_child(HSeparator.new())
	_box.add_child(_policy_label)
	var pins := HFlowContainer.new()
	pins.add_child(_pin_button)
	pins.add_child(_unpin_button)
	_box.add_child(pins)
	_box.add_child(_policy_result)
	_box.add_child(HSeparator.new())
	_box.add_child(_summary)
	var row := HFlowContainer.new()
	_retention.min_value = 1
	_retention.max_value = DeveloperSettings.RETENTION_MAX
	_retention.step = 1
	_retention.rounded = true
	for control in [_retention_label, _retention, _clear]:
		row.add_child(control)
	_box.add_child(row)
	_box.add_child(_result)
	_retention.value_changed.connect(func(value: float): set_retention(int(value)))
	_clear.pressed.connect(clear_cache)
	_validate.pressed.connect(validate)
	_repair.pressed.connect(repair)
	_cancel.pressed.connect(cancel)
	_pin_button.pressed.connect(pin)
	_unpin_button.pressed.connect(unpin)
	_dialog.confirmed.connect(func(): confirm_repair(_dialog.backup_on()))
	_dialog.canceled.connect(_on_repair_canceled)
	add_child(_dialog)


## Shows the tab in the messages given, with the retention of settings, a
## DeveloperSettings, of the snapshot cache cache, a SnapshotCache, whose
## pruning keeps the releases whose IDs kept, a Callable, returns. A repair
## downloads a release through http, the dock's HTTP layer, with the token of
## the connection that connection, the Connection tab, shows, while
## network_allowed, sending user_agent, of the game whose manifest is at
## manifest_path, backs up into backup_dir, and records the release in the
## index at index_path; Validate reads the export presets at presets_path,
## and the versions of the format that versions, a SchemaVersions, or a new
## one, reads.
func setup(messages, settings, cache, kept: Callable, http = null, network_allowed: bool = true,
		user_agent: String = "", connection = null, manifest_path: String = LocalPin.PATH,
		backup_dir: String = Backup.DIR, index_path: String = VersionIndex.PATH,
		presets_path: String = ExportPresets.PATH, versions = null) -> void:
	_messages = messages
	_settings = settings
	_cache = cache
	_kept = kept
	_http = http
	_network_allowed = network_allowed
	_user_agent = user_agent
	_connection = connection
	_manifest_path = manifest_path
	_backup_dir = backup_dir
	_index_path = index_path
	_presets_path = presets_path
	_versions = versions if versions != null else SchemaVersions.new()
	_retention_label.text = messages.t("status.retention")
	_retention.tooltip_text = messages.t("status.retention.tooltip")
	_clear.text = messages.t("status.clear")
	_clear.tooltip_text = messages.t("status.clear.tooltip")
	_validate.text = messages.t("validate.button")
	_validate.tooltip_text = messages.t("validate.button.tooltip")
	_cancel.text = messages.t("status.cancel")
	_unpin_button.text = messages.t("status.unpin")
	_unpin_button.tooltip_text = messages.t("status.unpin.tooltip")
	_retention.set_value_no_signal(settings.cache_retention())
	if not cache.changed.is_connected(_on_cache_changed):
		cache.changed.connect(_on_cache_changed)
	_on_cache_changed()
	_show_files()


## Validates the game's files, as Validate does, on a thread of its own,
## which cancels the validation that runs, and returns the job, whose
## finished tells what it found, which the tab then shows.
func validate():
	_stop_job()
	_job = ValidateJob.new()
	_job.finished.connect(_on_validated.bind(_job.get_instance_id()))
	_show_validated(_messages.t("validate.running", {"dir": _dir() + "/"}), false)
	_job.start(_dir(), _versions, _presets_path, _connection_path())
	_update_controls()
	return _job


## Re-pulls the release that the game's files pin, as Repair does: opens the
## repair's dialog where the cache holds the release whole, or else
## downloads it into the cache, and says once the download ends that Repair,
## clicked again, opens the dialog. Returns the download, an API client's
## call, or null where none is made: the cache holds the release, or the
## files pin none that a repair re-pulls, or the release needs a download
## that the tab cannot make, which the tab says.
func repair():
	if _fetch != null:
		return null
	var pin := Repair.pin_of(_manifest_path)
	if not pin.ok:
		_show_repair(_pin_text(pin), true)
		return null
	var schema := Repair.schema_of(pin, _versions)
	var entry: Dictionary = _cache.lookup(pin.project_id, pin.snapshot_id, schema)
	if entry.ok:
		_open_repair(pin, entry)
		return null
	var shown: Dictionary = _connection.shown() if _connection != null else {}
	if not _network_allowed or _http == null:
		_show_repair(_messages.t("repair.network_disabled", {"version": pin.version}), true)
		return null
	if shown.get("instance", {}).get("error", "missing") != "":
		_show_repair(_messages.t("repair.needs_url", {"version": pin.version}), true)
		return null
	if shown.project != pin.project_id:
		_show_repair(_messages.t("repair.other_project", {"version": pin.version, "project": pin.project_id}), true)
		return null
	var client = ApiClient.new(_http, _settings, shown.instance, pin.project_id, _user_agent, _messages.locale)
	_show_repair(_messages.t("pull.fetching", {"version": pin.version, "target": "release"}), false)
	_fetch = client.get_file("/api/v1/projects/%s/snapshots/%s/export?schema=%d" % [pin.project_id, pin.snapshot_id,
			schema], "application/zip", FetchText.EXPORT_LIMIT, FetchText.EXPORT_SECONDS)
	var fetch = _fetch
	_cache.fetch_started()
	fetch.finished.connect(_on_fetched.bind(fetch.get_instance_id(), pin, schema, shown.instance))
	_update_controls()
	return fetch


## Repairs the game's files, as the repair's dialog's button does, with the
## files that it overwrites backed up first if backup is set: the developer
## confirmed it. The validation that runs is stopped first, and the dock
## stops what else reads the files (repairing). Returns what Repair.run
## returned, or {"ok": false, "error": "confirmation", "prepared": {"ok":
## false, "error": Confirmation.NOT_CONFIRMED}} where no repair waits for its
## dialog, and shows it; Validate then runs again where the repair wrote the
## release, or set an apply's .apply/ aside, which leaves the files as that
## apply left them where the repair was then refused (repaired).
func confirm_repair(backup: bool = true) -> Dictionary:
	if _pending.is_empty():
		return {"ok": false, "error": "confirmation", "prepared": {"ok": false, "error": Confirmation.NOT_CONFIRMED}}
	var pending := _pending
	_pending = {}
	_dialog.hide()
	var c = pending.confirmation
	c.confirm()
	c.backup = backup
	stop_reading()
	repairing.emit()
	var result := Repair.run(_dir(), pending.entry, c, repair_steps, _index_path, _backup_dir, -1.0, recovery_blocked)
	_show_repair(_repair_text(result, c, String(pending.pin.version)), not result.ok)
	_show_files()
	repaired.emit(result)
	if result.ok or result.get("aside", {}).get("ok", false):
		validate()
	return result


## Pins the release that the game's files hold in the connection settings'
## file, as Pin does: writes its version as the policy pin, pinnedVersion
## (§7.6), so that Validate fails once the files are another release, or
## the working draft. The files' manifest is read again first, as a checkout
## of another branch may have changed it since the tab read it, before the
## editor scans the files, so that the release pinned is the one that they
## hold now, which the tab then names. Returns {"ok": whether the file was
## written, "text": what the tab shows of it}, or {"ok": false, "text": ""}
## where Pin is disabled, or is once the manifest is read again: the files
## are no release, as the working draft (FR-SYNC-06 AC2), or no connection
## settings are shown, or the files' release is the one pinned already.
func pin() -> Dictionary:
	if not pin_enabled():
		return {"ok": false, "text": ""}
	_show_files()
	if not pin_enabled():
		return {"ok": false, "text": ""}
	return _write_policy(String(_pin.version))


## Removes the policy pin from the connection settings' file, as Unpin does.
## Returns what pin returns, {"ok": false, "text": ""} where nothing is
## pinned.
func unpin() -> Dictionary:
	if not unpin_enabled():
		return {"ok": false, "text": ""}
	return _write_policy("")


## Whether Pin and Unpin are enabled, and what the tab says of the policy
## pin, and of its last change, whether it shows that change as a failure,
## in the editor's error colour, and why Pin is disabled, in its tooltip.
func pin_enabled() -> bool:
	return not _pin_button.disabled


func unpin_enabled() -> bool:
	return not _unpin_button.disabled


func policy_text() -> String:
	return _policy_label.text


func policy_result_text() -> String:
	return _policy_result.text


func policy_result_colored() -> bool:
	return _policy_result_failed and _policy_result.has_theme_color_override("font_color") \
			and _policy_result.get_theme_color("font_color") == get_theme_color("error_color", "Editor")


func pin_tooltip() -> String:
	return _pin_button.tooltip_text


## Stops the validation that runs, and waits for its thread, which reads the
## game's files, as before anything moves them.
func stop_reading() -> void:
	if _stop_job():
		_show_validated(_messages.t("validate.cancelled"), false)
	_update_controls()


## Stops what runs, as Cancel does: the validation, and the download of a
## repair.
func cancel() -> void:
	stop_reading()
	if _fetch != null:
		var fetch = _fetch
		_fetch = null
		_cache.fetch_ended()
		fetch.cancel()
		_show_repair(_messages.t("pull.cancelled"), false)
	_update_controls()


## Removes every release that the cache holds, as Clear cache does, unless a
## review fetches one into it, and returns what SnapshotCache.clear returned.
func clear_cache() -> Dictionary:
	var out: Dictionary = _cache.clear()
	if out.ok:
		_show_result(_messages.t("status.cleared", {"count": out.snapshots}), false)
	elif out.error == SnapshotCache.BUSY:
		_show_result(_messages.t("status.clear.busy"), true)
	else:
		_show_result(_messages.t("status.clear.failed", {"dir": ProjectSettings.globalize_path(_cache.dir)}), true)
	return out


## Keeps count releases of each project in the cache, as the developer sets
## it, and prunes the cache to it at once, and returns the IDs of the
## releases that it removed, which the tab shows, or nothing, in place of the
## result of its last action, where it removed none.
func set_retention(count: int) -> Array:
	_settings.set_cache_retention(count)
	_retention.set_value_no_signal(_settings.cache_retention())
	var removed: Array = _cache.prune_all(_settings.cache_retention(), _kept.call() if _kept.is_valid() else [])
	_show_result(_messages.t("status.pruned", {"count": removed.size()}) if not removed.is_empty() else "", false)
	return removed


## Shows the game's files, and the cache's summary, again if they changed
## otherwise than through this editor, as when another checkout of the game,
## which shares user://, cleared the cache, which the dock finds as it reads
## the project's files again (Dock.reload): the files' summary at once, and
## the cache's at once while the tab is shown, or else once it is shown.
## Only the releases' records are read to find it, not every file of the
## cache, since the dock reads the project's files again on every save of a
## scene. What the last validation found is kept, of the files as they were.
func reload() -> void:
	_show_files()
	if not is_visible_in_tree():
		_stale = true
	elif _cache.entries() != _shown:
		_show_summary()


## What the tab shows: the game's files, what the last validation found, what
## the last repair did, the cache's summary, the result of its last action,
## how many releases of each project the cache keeps, and whether its
## actions are enabled.
func files_text() -> String:
	return _files.text


func validation_text() -> String:
	return _validate_label.text


func repair_text() -> String:
	return _repair_label.text


func repair_button_text() -> String:
	return _repair.text


func summary_text() -> String:
	if _stale:
		_show_summary()
	return _summary.text


func result_text() -> String:
	return _result.text


func retention() -> int:
	return int(_retention.value)


func clear_enabled() -> bool:
	return not _clear.disabled


func validate_enabled() -> bool:
	return not _validate.disabled


func repair_enabled() -> bool:
	return not _repair.disabled


func cancel_enabled() -> bool:
	return not _cancel.disabled


## Whether a validation runs, and what the last one found, as Validate.run
## returns it, or {}.
func validating() -> bool:
	return _job != null


func validated() -> Dictionary:
	return _validated


## The repair's dialog.
func repair_dialog():
	return _dialog


func _dir() -> String:
	return _manifest_path.get_base_dir()


func _on_validated(result: Dictionary, job_id: int) -> void:
	if _job == null or _job.get_instance_id() != job_id:
		return
	_job = null
	_validated = result
	_show_validated(Validate.text(_messages, result, _dir()), not result.ok and result.state != Validate.CANCELLED)
	_update_controls()


func _on_fetched(r: Dictionary, fetch_id: int, pin: Dictionary, schema: int, instance: Dictionary) -> void:
	if _fetch == null or _fetch.get_instance_id() != fetch_id:
		return
	_fetch = null
	_cache.fetch_ended()
	_update_controls()
	# The HTTP layer cancels its requests as the dock leaves the tree.
	if r.get("error", "") == Failures.CANCELLED:
		_show_repair(_messages.t("pull.cancelled"), false)
		return
	var version := String(pin.version)
	if not r.ok:
		var refused := FetchText.refusal(_messages, r, version, schema)
		if refused == "":
			refused = Failures.text(_messages, Failures.of(r, FetchText.RELEASE_NOT_FOUND), instance,
					FetchText.EXPORT_SECONDS, Failures.IN_OTHER_TAB)
		_show_repair(refused, true)
		return
	var stored: Dictionary = _cache.keep(pin.project_id, pin.snapshot_id, schema, r.body)
	if not stored.ok:
		_show_repair(FetchText.archive(_messages, stored, version, _cache.dir), true)
		return
	# Retention never prunes the release that the files pin, which this is.
	var kept: Array = _kept.call() if _kept.is_valid() else []
	kept.append(pin.snapshot_id)
	_cache.prune(pin.project_id, _settings.cache_retention(), kept)
	# The files may pin another release by now, as one that the Changes tab
	# applied, or a checkout of another branch, during the download: a repair
	# never writes a release that they do not pin.
	var now := Repair.pin_of(_manifest_path)
	if not now.ok or now.project_id != pin.project_id or now.snapshot_id != pin.snapshot_id:
		_show_repair(_messages.t("repair.pin_changed", {"version": version, "dir": _dir() + "/",
			"pinned": "yes" if now.ok else "no"}), true)
		return
	# The dialog opens as Repair is clicked again, never as a download ends,
	# which may be while the developer has another dialog open.
	_show_repair(_messages.t("repair.downloaded", {"version": version}), false)


# _on_repair_canceled forgets the repair whose dialog the developer
# cancelled, and what the tab said of it, which asked to confirm it.
func _on_repair_canceled() -> void:
	_pending = {}
	_show_repair("", false)


# _open_repair opens the dialog of a repair with the release that entry, a
# cache entry, holds, which pin names, over the game's files as they are
# now, which its confirmation holds.
func _open_repair(pin: Dictionary, entry: Dictionary) -> void:
	var paths: Array = entry.manifest.files.keys()
	var local := LocalFiles.check(_manifest_path, paths)
	var target := {"project_id": pin.project_id, "snapshot_id": pin.snapshot_id, "version": pin.version,
		"paths": paths}
	_pending = {"pin": pin, "entry": entry, "confirmation": Confirmation.new(target, local, true)}
	var version := String(pin.version)
	var dir := _dir() + "/"
	var apply := _dir().path_join(Recovery.DIR)
	var aside := recovery_blocked and (Disk.is_link(apply) or Disk.file_exists(apply)
			or DirAccess.dir_exists_absolute(apply))
	var text: String = _messages.t("repair.dialog.text", {"version": version, "dir": dir,
		"aside": "yes" if aside else "no", "backup": ProjectSettings.globalize_path(_backup_dir)})
	_show_repair(_messages.t("repair.ready", {"version": version}), false)
	_dialog.show_text(_messages, _messages.t("repair.dialog.title", {"version": version}),
			_messages.t("repair.dialog.ok", {"version": version}),
			text + "\n\n" + LocalFiles.text(_messages, local, dir), not local.files.is_empty())


# _repair_text returns what the tab shows of a repair of the release version
# that ended with result, as Repair.run returns it, whose confirmation is c.
func _repair_text(result: Dictionary, c, version: String) -> String:
	var dir := _dir()
	var lines := PackedStringArray()
	var aside: Dictionary = result.get("aside", {})
	if result.get("error", "") == Repair.SET_ASIDE:
		var args := {"path": String(aside.get("path", "")), "dir": dir + "/", "backup": String(aside.get("global", ""))}
		match String(aside.error):
			Repair.LINK:
				lines.append(_messages.t("repair.aside.link", args))
			Repair.READ_FAILED:
				lines.append(_messages.t("repair.aside.read_failed", args))
			Repair.REMOVE_FAILED:
				lines.append(_messages.t("repair.aside.remove_failed", args))
			_:
				lines.append(_messages.t("repair.aside.write_failed", args))
		# The files changed by hand, backed up before .apply/ was set aside.
		var backed: String = c.text(_messages, result.prepared) if result.prepared.get("ok", false) else ""
		if backed != "":
			lines.append(backed)
		return "\n".join(lines)
	if aside.get("path", "") != "":
		lines.append(_messages.t("repair.aside", {"count": aside.copied.size(), "path": aside.global}))
	# A repair has no review of its changes, but its dialog: what the apply
	# says of one that changed since its review, or of a cache that no longer
	# holds its release, or of an earlier apply, is said of the repair.
	var error := String(result.get("error", ""))
	var refusal: Dictionary = result.get("refused", result.prepared) if error == "confirmation" else {}
	if refusal.get("error", "") == Confirmation.CHANGED:
		lines.append(_messages.t("repair.changed", {"version": version}))
	elif not refusal.is_empty():
		lines.append(c.text(_messages, refusal))
	elif error == Apply.TARGET_CHANGED:
		lines.append(_messages.t("repair.target_changed", {"version": version}))
	elif error == Apply.IN_PROGRESS:
		lines.append(_messages.t("repair.in_progress", {"version": version, "dir": dir + "/"}))
	elif result.ok:
		lines.append(_messages.t("repair.done", {"version": version, "written": result.written,
			"removed": result.removed, "dir": dir + "/"}))
		if result.recorded != OK:
			lines.append(_messages.t("apply.index_failed", {"path": ProjectSettings.globalize_path(_index_path)}))
		if not result.cleanup.is_empty():
			lines.append(Recovery.text(_messages, result.cleanup, dir, _index_path))
	else:
		lines.append(Apply.text(_messages, result, version, dir, _index_path))
	var saved: String = c.text(_messages, result.prepared) if result.prepared.get("ok", false) else ""
	if saved != "":
		lines.append(saved)
	return "\n".join(lines)


# _pin_text returns what the tab says of a pin that Repair cannot re-pull, as
# Repair.pin_of returns one.
func _pin_text(pin: Dictionary) -> String:
	var dir := _dir() + "/"
	match String(pin.reason):
		Repair.NO_MANIFEST:
			return _messages.t("repair.unavailable.none", {"dir": dir})
		Repair.DRAFT:
			return _messages.t("repair.unavailable.draft", {"dir": dir})
	return _messages.t("repair.unavailable.invalid", {"dir": dir})


# _show_files shows what the game's files are, as their manifest says, and
# whether Repair can re-pull their pin.
func _show_files() -> void:
	var dir := _dir() + "/"
	# One reading of the manifest, which the summary and Repair share
	# (Repair.manifest_of): one that is there but cannot be opened, or that a
	# pull does not read, as of a path of its files map that the path rules
	# refuse, or whose pin the Releases tab does not read, is one that cannot
	# be read. The dock reads the files again on every save of a scene.
	var read := Repair.manifest_of(_manifest_path)
	_pin = read.pin
	var reason := String(_pin.get("reason", ""))
	if reason == Repair.NO_MANIFEST:
		_files.text = _messages.t("status.files.none", {"dir": dir})
	elif reason == Repair.INVALID:
		_files.text = _messages.t("status.files.invalid", {"dir": dir})
	else:
		var local: Dictionary = read.local
		_files.text = _messages.t("status.files", {"dir": dir, "channel": local.state, "version": local.version,
			"project": local.project_name, "id": local.project_id, "count": read.files,
			"pulled": local.pulled_at})
	_repair.text = _messages.t("repair.button", {"version": String(_pin.get("version", "")),
		"known": "yes" if _pin.ok else "no"})
	_repair.tooltip_text = _messages.t("repair.button.tooltip") if _pin.ok else _pin_text(_pin)
	_show_policy()
	_update_controls()


# _show_policy shows the connection settings' policy pin, and what Pin
# would pin, or why it cannot.
func _show_policy() -> void:
	var path := _connection_path()
	_policy = ConnectionSettings.policy_pin_of(path)
	# A manifest that cannot be read holds no release that Pin can name, and
	# Validate checks it against no pin, failing on it for its own errors.
	var reason := String(_pin.get("reason", ""))
	var files := "release" if _pin.ok else "draft" if reason == Repair.DRAFT \
			else "invalid" if reason == Repair.INVALID else "none"
	var state := "none"
	if _policy.pinned and not _policy.readable:
		state = "unreadable"
	elif _policy.pinned and not _policy.valid:
		state = "invalid"
	elif _policy.pinned:
		state = "matches" if files == "release" and String(_pin.version) == _policy.version else "differs"
	_policy_label.text = _messages.t("status.policy", {"state": state, "pinned": _policy.version, "path": path,
		"files": files, "version": String(_pin.get("version", ""))})
	_pin_button.text = _messages.t("status.pin", {"version": String(_pin.get("version", "")),
		"known": "yes" if _pin.ok else "no"})
	if files == "draft":
		_pin_button.tooltip_text = _messages.t("status.pin.draft")
	elif files == "invalid":
		_pin_button.tooltip_text = _messages.t("status.pin.invalid", {"dir": _dir() + "/"})
	elif files == "none":
		_pin_button.tooltip_text = _messages.t("status.pin.none")
	else:
		_pin_button.tooltip_text = _messages.t("status.pin.tooltip", {"version": String(_pin.version)})
	_policy_failed = state in ["unreadable", "invalid", "differs"]
	_color()


# _write_policy writes version as the policy pin, or removes it for "",
# through the Connection tab, and shows what it did, or, in the error
# colour, why it wrote nothing.
func _write_policy(version: String) -> Dictionary:
	var out: Dictionary = _connection.set_policy_pin(version)
	if out.ok:
		out.text = _messages.t("status.pinned", {"version": version, "pinned": "yes" if version != "" else "no",
			"path": _connection_path()})
	_policy_result.text = out.text
	_policy_result_failed = not out.ok
	_show_files()
	return out


# _connection_path returns the connection settings' file whose policy pin
# the tab shows and Validate checks: the Connection tab's.
func _connection_path() -> String:
	return _connection.path() if _connection != null and _connection.has_method("path") else ConnectionSettings.PATH


func _update_controls() -> void:
	_validate.disabled = _job != null
	_repair.disabled = _fetch != null or not _pin.ok
	# A draft has no version to pin (FR-SYNC-06 AC2).
	var writable: bool = _connection != null and _connection.has_method("set_policy_pin")
	_pin_button.disabled = not writable or not _pin.ok \
			or (_policy.valid and _policy.version == String(_pin.version))
	_unpin_button.disabled = not writable or not _policy.pinned
	_cancel.disabled = _job == null and _fetch == null
	if _cache != null:
		_clear.disabled = _cache.busy()


func _stop_job() -> bool:
	if _job == null:
		return false
	var job = _job
	_job = null
	job.cancel()
	job.wait()
	return true


func _show_validated(text: String, failed: bool) -> void:
	_validate_label.text = text
	_validate_failed = failed
	_color()


func _show_repair(text: String, failed: bool) -> void:
	_repair_label.text = text
	_repair_failed = failed
	_color()


# _on_cache_changed shows whether Clear cache is enabled, and the cache's
# summary, which opens every file of the cache, while the tab is shown, or
# else once it is shown again: the cache changes as every review starts and
# ends.
func _on_cache_changed() -> void:
	_clear.disabled = _cache.busy()
	_stale = true
	if is_visible_in_tree():
		_show_summary()


func _show_summary() -> void:
	_stale = false
	_shown = _cache.entries()
	var usage: Dictionary = _cache.usage()
	var path := ProjectSettings.globalize_path(_cache.dir)
	var bytes: int = usage.bytes
	var unit := "kb" if bytes < 1024 * 1024 else "mb"
	var amount: float = ceilf(bytes / 1024.0) if unit == "kb" else roundf(bytes * 10.0 / (1024.0 * 1024.0)) / 10.0
	# A cache of no release may hold a project's working draft, which it
	# neither counts nor prunes as one, and which Clear cache removes.
	if usage.snapshots == 0:
		_summary.text = _messages.t("status.cache.empty", {"path": path, "other": "yes" if bytes > 0 else "no",
			"amount": amount, "unit": unit})
	else:
		_summary.text = _messages.t("status.cache", {"snapshots": usage.snapshots, "projects": usage.projects,
			"amount": amount, "unit": unit, "path": path})


func _show_result(text: String, failed: bool) -> void:
	_result.text = text
	_result_failed = failed
	_color()


func _notification(what: int) -> void:
	if what == NOTIFICATION_THEME_CHANGED:
		_color()
	elif (what == NOTIFICATION_VISIBILITY_CHANGED or what == NOTIFICATION_ENTER_TREE) and _stale and _cache != null \
			and is_visible_in_tree():
		_show_summary()
	elif what == NOTIFICATION_EXIT_TREE:
		# The job's thread ends before the tab lets go of it, as when the dock
		# leaves the editor.
		stop_reading()
	elif what == NOTIFICATION_PREDELETE:
		_stop_job()


# _color shows a failure in the editor theme's error colour.
func _color() -> void:
	if not is_inside_tree():
		return
	for pair in [[_result, _result_failed], [_validate_label, _validate_failed], [_repair_label, _repair_failed],
			[_policy_label, _policy_failed], [_policy_result, _policy_result_failed]]:
		if pair[1]:
			pair[0].add_theme_color_override("font_color", get_theme_color("error_color", "Editor"))
		else:
			pair[0].remove_theme_color_override("font_color")
