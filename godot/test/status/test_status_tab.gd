extends GutTest

# The Status tab's game's files, Validate, and Repair (PRD §8.2, FR-GODOT-04;
# editor/status/status_tab.gd), and Repair in the dock's blocking state of an
# apply that waits for its recovery (§7.5, editor/dock.gd).

const Dock := preload("res://addons/storycreep/editor/dock.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const ConnectionSettings := preload("res://addons/storycreep/editor/connection/connection_settings.gd")
const DeveloperSettings := preload("res://addons/storycreep/editor/connection/developer_settings.gd")
const LocalPin := preload("res://addons/storycreep/editor/releases/local_pin.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const Apply := preload("res://addons/storycreep/editor/pull/apply.gd")
const Recovery := preload("res://addons/storycreep/editor/pull/recovery.gd")
const Steps := preload("res://addons/storycreep/editor/pull/steps.gd")
const SnapshotCache := preload("res://addons/storycreep/editor/pull/snapshot_cache.gd")
const Validate := preload("res://addons/storycreep/editor/validate/validate.gd")
const FakeInstance := preload("res://test/support/fake_instance.gd")
const FakeEditorSettings := preload("res://test/support/fake_editor_settings.gd")
const Archives := preload("res://test/support/archives.gd")

const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const OTHER_PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWQ"
const R130 := "snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9"
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
const FILE := "res://storycreep/connection.test.json"
const GAME := "res://storycreep/test-game"
const MANIFEST := "res://storycreep/test-game/storycreep.json"
const ROOT := "user://storycreep-status-test"
const CACHE := "user://storycreep-status-test/cache"
const BACKUPS := "user://storycreep-status-test/backup"
const INDEX := "user://storycreep-status-test/index.jsonl"
const PRESETS := "res://export_presets.cfg"
const SUPPORTED := {"major": 4, "minor": 4, "patch": 0, "status": "stable"}
const EXPORT := "GET /api/v1/projects/prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP/snapshots/snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9/export?schema=1"
const HARBOUR := "boards/harbour-intro.json"

var _messages
var _settings
var _mine := ""
var _scans := {"count": 0}
var _release := {}


func before_each():
	_mine = "scp_" + Marshalls.raw_to_base64(Crypto.new().generate_random_bytes(32)).replace("+", "-") \
		.replace("/", "_").trim_suffix("=")
	_messages = Messages.new("en")
	_settings = DeveloperSettings.new(FakeEditorSettings.new())
	_scans.count = 0
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	_release = Archives.release(PROJECT, R130, "1.3.0")
	Archives.write_game(GAME, _release)


func after_each():
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	if FileAccess.file_exists(FILE):
		DirAccess.remove_absolute(FILE)
	if DirAccess.dir_exists_absolute("res://storycreep") and DirAccess.get_files_at("res://storycreep").is_empty() \
			and DirAccess.get_directories_at("res://storycreep").is_empty():
		DirAccess.remove_absolute("res://storycreep")
	assert_eq(_messages.problems.size(), 0, str(_messages.problems))


# The tab says what the game's files are, and Validate, on a thread of its
# own, says that they pass, or names the file that does not.
func test_the_tab_shows_and_validates_the_files():
	var dock := _dock()
	var status = dock.status()
	var pin := LocalPin.read(MANIFEST)
	assert_eq(status.files_text(), "%s/ holds release 1.3.0 of %s (%s), of 7 files." % [GAME, pin.project_name, PROJECT])
	assert_eq(status.repair_button_text(), "Repair (re-pull 1.3.0)")
	assert_true(status.repair_enabled())
	status.validate()
	assert_true(status.validating())
	assert_false(status.validate_enabled())
	assert_true(status.cancel_enabled())
	assert_eq(status.validation_text(), "Validating the files in %s/…" % GAME)
	await wait_until(func(): return not status.validating(), 30, "the validation ends")
	assert_string_starts_with(status.validation_text(), "The files in %s/ pass every check: release 1.3.0" % GAME)
	_cut(HARBOUR)
	status.validate()
	await wait_until(func(): return not status.validating(), 30, "the validation ends")
	assert_false(status.validated().ok)
	assert_string_contains(status.validation_text(), HARBOUR + ": its bytes are not those that storycreep.json records")
	# Cancel stops it.
	status.validate()
	status.cancel()
	assert_false(status.validating())
	assert_eq(status.validation_text(), "The validation was cancelled.")


# Repair opens its dialog once the cache holds the pinned release, which
# lists the file that it overwrites; its button repairs, and Validate then
# passes.
# Verifies: FR-GODOT-04/AC3
func test_repair_from_the_cache_passes_validation_after():
	var dock := _dock()
	var status = dock.status()
	_keep(_release, R130)
	_cut(HARBOUR)
	assert_null(status.repair(), "the cache holds the release: nothing is downloaded")
	var dialog = status.repair_dialog()
	assert_true(dialog.visible)
	assert_eq(status.repair_text(), "Release 1.3.0 is in the cache. Confirm the repair in its dialog.")
	# Cancelled, it repairs nothing, and the tab no longer asks to confirm it.
	dialog.canceled.emit()
	assert_eq(status.repair_text(), "")
	assert_eq(status.confirm_repair().prepared.error, "not_confirmed")
	assert_null(status.repair())
	assert_true(dialog.visible)
	assert_eq(dialog.title, "Repair release 1.3.0")
	assert_string_starts_with(dialog.text_shown(), "Write release 1.3.0 again into %s/, which storycreep.json pins?" % GAME)
	assert_string_contains(dialog.text_shown(), "1 file in %s/ was modified locally and will be overwritten:\n%s (changed)"
			% [GAME, HARBOUR])
	assert_true(dialog.backup_on())
	var r: Dictionary = status.confirm_repair(dialog.backup_on())
	assert_true(r.ok, str(r))
	assert_false(dialog.visible)
	assert_string_starts_with(status.repair_text(), "Release 1.3.0 was written again into %s/: 1 file written, " % GAME
			+ "0 files removed.")
	assert_string_contains(status.repair_text(), "Backed up 1 file that the apply overwrites to ")
	assert_eq(_scans.count, 1, "the editor scans the files that the repair wrote")
	assert_true(status.validating(), "the repair validates the files again")
	await wait_until(func(): return not status.validating(), 30, "the validation ends")
	assert_true(status.validated().ok, str(status.validated().errors))


# A release that the cache does not hold is downloaded, with the
# connection's token; Repair, clicked again, then opens its dialog, which
# never opens by itself as a download ends, as over another dialog that the
# developer has open, which Godot refuses.
func test_repair_downloads_the_pinned_release():
	var instance := _instance()
	var dock := _dock(instance)
	var status = dock.status()
	_cut(HARBOUR)
	var fetch = status.repair()
	assert_not_null(fetch)
	assert_eq(status.repair_text(), "Downloading release 1.3.0…")
	assert_false(status.repair_enabled())
	await wait_until(func(): return not status.cancel_enabled(), 15, "the release is downloaded")
	assert_false(status.repair_dialog().visible, "no dialog opens as the download ends")
	assert_eq(status.repair_text(), "Release 1.3.0 is in the cache now. Click Repair again to see what it overwrites, "
			+ "and confirm it in its dialog.")
	assert_true(status.repair_enabled())
	assert_eq(instance.requests.map(func(r): return "%s %s" % [r.method, r.path]), [EXPORT])
	assert_eq(instance.authorizations(), ["Bearer " + _mine])
	assert_true(SnapshotCache.new(CACHE).lookup(PROJECT, R130, 1).ok, "the cache keeps it")
	assert_eq(status.confirm_repair().prepared.error, "not_confirmed", "no repair waits for its dialog yet")
	assert_null(status.repair(), "the cache holds the release now")
	assert_true(status.repair_dialog().visible)
	assert_eq(instance.requests.size(), 1, "nothing is downloaded again")
	assert_true(status.confirm_repair(false).ok)
	await wait_until(func(): return not status.validating(), 30, "the validation ends")
	assert_true(status.validated().ok)


# A release downloaded for a repair, after which the files pin another, as
# after an apply or a checkout of another branch during the download, opens
# no dialog: a repair never writes a release that the files do not pin.
func test_a_download_after_which_the_files_pin_another_release():
	var instance := _instance()
	var dock := _dock(instance)
	var status = dock.status()
	assert_not_null(status.repair())
	Archives.write_game(GAME, _target())
	await wait_until(func(): return status.cancel_enabled() == false, 15, "the download ends")
	assert_false(status.repair_dialog().visible)
	assert_eq(status.repair_text(), "Release 1.3.0 is in the cache now, but %s/storycreep.json no longer pins it, " % GAME
			+ "as after an apply or a checkout of another branch during the download, so nothing was repaired. Repair "
			+ "again to write the release that it pins now.")
	assert_eq(status.confirm_repair().prepared.error, "not_confirmed")
	dock.reload()
	assert_eq(status.repair_button_text(), "Repair (re-pull 1.4.0)")
	# A manifest that pins no release by the download's end is said so.
	assert_true(status.clear_cache().ok)
	Archives.write_game(GAME, _release)
	assert_not_null(status.repair())
	Disk.write_file(MANIFEST, "{".to_utf8_buffer())
	await wait_until(func(): return status.cancel_enabled() == false, 15, "the download ends")
	assert_false(status.repair_dialog().visible)
	assert_string_ends_with(status.repair_text(), "so nothing was repaired. It pins no release now that Repair can "
			+ "write again.")


# Repair says why it cannot re-pull the files' pin, or download it.
func test_repair_says_why_it_cannot():
	var dock := _dock()
	var status = dock.status()
	# A release that the cache does not hold, with a connection of another
	# project.
	Disk.write_file(FILE, JSON.stringify({"instanceUrl": "http://127.0.0.1:9", "projectId": OTHER_PROJECT}).to_utf8_buffer())
	dock.reload()
	assert_null(status.repair())
	assert_string_starts_with(status.repair_text(), "The cache does not hold release 1.3.0, which Repair writes again, " +
			"and the connection is not of the project that the game's files are of, %s." % PROJECT)
	DirAccess.remove_absolute(FILE)
	dock.reload()
	assert_null(status.repair())
	assert_string_starts_with(status.repair_text(), "The cache does not hold release 1.3.0, which Repair writes again. " +
			"Enter the instance URL in the Connection tab")
	Disk.write_file(MANIFEST, "{".to_utf8_buffer())
	dock.reload()
	assert_eq(status.files_text(), "%s/storycreep.json cannot be read as a manifest, so what the files in %s/ are is "
			% [GAME, GAME] + "unknown.")
	assert_false(status.repair_enabled())
	assert_eq(status.repair_button_text(), "Repair (re-pull pinned)")
	assert_null(status.repair())
	assert_string_starts_with(status.repair_text(), "Repair writes the release that %s/storycreep.json pins, and it " % GAME
			+ "cannot be read as a manifest.")
	# A manifest whose files map a pull refuses, as of a name that Windows
	# reserves, cannot be read as one either.
	var manifest = Archives.manifest_of(_release["storycreep.json"])
	manifest.files["boards/CON.json"] = manifest.files[HARBOUR]
	Disk.write_file(MANIFEST, JSON.stringify(manifest).to_utf8_buffer())
	dock.reload()
	assert_eq(status.files_text(), "%s/storycreep.json cannot be read as a manifest, so what the files in %s/ are is "
			% [GAME, GAME] + "unknown.")
	assert_false(status.repair_enabled())
	# So does one whose pin the Releases tab does not read, as without the
	# project's name: the summary and Repair agree.
	manifest = Archives.manifest_of(_release["storycreep.json"])
	manifest.project.erase("name")
	Disk.write_file(MANIFEST, JSON.stringify(manifest).to_utf8_buffer())
	dock.reload()
	assert_eq(status.files_text(), "%s/storycreep.json cannot be read as a manifest, so what the files in %s/ are is "
			% [GAME, GAME] + "unknown.")
	assert_false(status.repair_enabled())
	assert_eq(status.repair_button_text(), "Repair (re-pull pinned)")
	DirAccess.remove_absolute(MANIFEST)
	dock.reload()
	assert_eq(status.files_text(), "%s/ holds no release yet." % GAME)
	assert_null(status.repair())
	assert_eq(status.repair_text(), "%s/ holds no release yet, so there is nothing to repair. Review and apply one in " % GAME
			+ "the Releases tab.")


# The blocking state of an apply that a power loss left inconsistent offers
# Repair, which copies .apply/ to a backup, writes the pinned release, ends
# the wait, enables Apply again, and the files then pass Validate.
# Verifies: FR-GODOT-03/AC1, FR-GODOT-04/AC3
func test_the_blocking_state_offers_repair():
	_power_loss()
	var dock := _dock()
	dock.show_recovery(Recovery.run(GAME, Steps.new(), INDEX))
	# Where storycreep.json cannot be read, Repair has no release to re-pull,
	# and the blocking state leaves it out, until it can be read again.
	var pinned := FileAccess.get_file_as_bytes(MANIFEST)
	Disk.write_file(MANIFEST, "{".to_utf8_buffer())
	dock.reload()
	assert_false(dock.recovery_repair_shown())
	assert_false(dock.recovery_text().contains("Repair"), dock.recovery_text())
	assert_ne(dock.recovery_text(), "", "the blocking state stays")
	Disk.write_file(MANIFEST, pinned)
	dock.reload()
	assert_true(dock.recovery_repair_shown())
	assert_string_ends_with(dock.recovery_text(), "\nOr click Repair, which copies what %s/.apply/ holds to a new " % GAME
			+ "backup, and writes the release that %s/storycreep.json pins again, from the cache or the instance, " % GAME
			+ "over every file of it that is missing or changed.")
	assert_false(dock.changes().apply_enabled())
	assert_null(dock.press_recovery_repair())
	var status = dock.status()
	assert_true(status.repair_dialog().visible)
	assert_string_contains(status.repair_dialog().text_shown(), "An apply into %s/ did not end: what it left in " % GAME
			+ "%s/.apply/ is copied to a new backup in %s first, and then removed." % [GAME,
				ProjectSettings.globalize_path(BACKUPS)])
	assert_string_contains(status.repair_dialog().text_shown(), "A file that it had added already, which "
			+ "storycreep.json does not list, stays, and Validate lists it after.")
	var r: Dictionary = status.confirm_repair()
	assert_true(r.ok, str(r))
	assert_string_starts_with(status.repair_text(), "Copied ")
	assert_eq(dock.recovery_text(), "", "the wait for the recovery ends")
	assert_false(dock.changes()._blocked, "Apply is no longer blocked")
	await wait_until(func(): return not status.validating(), 30, "the validation ends")
	assert_true(status.validated().ok, str(status.validated().errors))


# A repair that finds .apply/ while the dock shows no recovery waiting, as of
# an apply that another editor runs, or that stopped after this editor's
# recovery ran, sets nothing aside: it is refused, as an apply is, and the
# dock runs the recovery, and shows the blocking state, whose Repair then
# repairs.
func test_a_repair_that_finds_an_apply_runs_its_recovery():
	_power_loss()
	var dock := _dock()
	var status = dock.status()
	assert_eq(dock.recovery_text(), "")
	assert_null(status.repair())
	assert_false(status.repair_dialog().text_shown().contains(".apply/"), "the dialog sets nothing aside")
	var r: Dictionary = status.confirm_repair()
	assert_eq([r.ok, r.error, r.aside], [false, Apply.IN_PROGRESS, {}])
	assert_eq(status.repair_text(), "Release 1.4.0 was not written again: an earlier apply into %s/ had not ended. " % GAME
			+ "Its recovery ran, and the dock shows what it found above its tabs, unless that apply had ended meanwhile. "
			+ "Repair again once it has ended, or, where the dock offers Repair there, with that Repair.")
	assert_true(dock.recovery_repair_shown(), "the recovery ran, and blocks")
	assert_null(dock.press_recovery_repair())
	assert_true(status.confirm_repair().ok)
	assert_eq(dock.recovery_text(), "")
	await wait_until(func(): return not status.validating(), 30, "the validation ends")
	assert_true(status.validated().ok, str(status.validated().errors))


# A repair that is refused in the blocking state of an .apply that is a
# file, which no apply makes, leaves the blocking state as it is.
func test_a_refused_repair_keeps_the_blocking_state():
	Disk.write_file(GAME.path_join(".apply"), "x".to_utf8_buffer())
	_keep(_release, R130)
	_cut(HARBOUR)
	var dock := _dock()
	dock.show_recovery(Recovery.run(GAME, Steps.new(), INDEX))
	assert_true(dock.recovery_repair_shown())
	var status = dock.status()
	status.repair_steps = Steps.new()
	status.repair_steps.space = 1
	assert_null(dock.press_recovery_repair())
	var r: Dictionary = status.confirm_repair()
	assert_eq([r.ok, r.error], [false, Apply.NO_SPACE])
	assert_true(dock.recovery_repair_shown(), "the recovery still waits")
	assert_true(FileAccess.file_exists(GAME.path_join(".apply")))


# A repair in the blocking state that is refused once it set .apply/ aside,
# as of a file changed meanwhile, ends the wait, as .apply/ is no longer
# there, and validates the files, which the apply that did not end left
# part of the way, so that the tab names them.
func test_a_repair_refused_after_apply_is_set_aside_validates():
	_power_loss()
	var dock := _dock()
	dock.show_recovery(Recovery.run(GAME, Steps.new(), INDEX))
	var status = dock.status()
	var changed := [false]
	status.repair_steps = Steps.new()
	status.repair_steps.fault = func(_i: int, kind: String, _path: String) -> int:
		if kind == Steps.REMOVE and not changed[0]:
			changed[0] = true
			Disk.write_file(GAME.path_join(HARBOUR), "{}".to_utf8_buffer())
		return OK
	assert_null(dock.press_recovery_repair())
	var r: Dictionary = status.confirm_repair()
	assert_eq([r.ok, r.error, r.refused.error], [false, "confirmation", "changed"])
	assert_eq(dock.recovery_text(), "", "the wait for the recovery ends")
	assert_true(status.validating(), "the files are validated again")
	await wait_until(func(): return not status.validating(), 30, "the validation ends")
	assert_false(status.validated().ok)
	assert_string_contains(status.validation_text(), HARBOUR + ": its bytes are not those that storycreep.json records")


# A repair whose files changed since its dialog listed them says so, and
# writes nothing.
func test_a_repair_whose_files_changed_says_so():
	var dock := _dock()
	var status = dock.status()
	_keep(_release, R130)
	_cut(HARBOUR)
	assert_null(status.repair())
	DirAccess.remove_absolute(GAME.path_join("boards/empty.json"))
	var r: Dictionary = status.confirm_repair()
	assert_eq([r.ok, r.error], [false, "confirmation"])
	assert_eq(status.repair_text(), "The game's files changed since the repair's dialog listed them, so release 1.3.0 "
			+ "was not written again. Repair again to see what it overwrites now.")


# An apply in the Changes tab, and a retry of a recovery, stop the
# validation first, which reads the files that they move.
func test_what_moves_files_stops_the_validation():
	var dock := _dock()
	var status = dock.status()
	status.validate()
	dock.changes().applying.emit()
	assert_false(status.validating())
	status.validate()
	dock.retry_recovery()
	assert_false(status.validating())


func _dock(instance: Node = null) -> Control:
	if instance != null:
		assert_true(_settings.set_token(ConnectionSettings.instance_of(instance.url()).origin, PROJECT, _mine))
		Disk.write_file(FILE, JSON.stringify({"instanceUrl": instance.url(), "projectId": PROJECT}).to_utf8_buffer())
	var dock := Dock.new()
	add_child_autofree(dock)
	dock.setup(SUPPORTED, _messages, _settings, FILE, MANIFEST, CACHE, BACKUPS, INDEX, PRESETS)
	var scans := _scans
	dock.rescan = func(): scans.count += 1
	dock.http().timeout_seconds = 10.0
	dock.show_tab(dock.status().get_index())
	return dock


# _power_loss leaves the game, of release 1.3.0, as a power loss after the
# commit point of an apply of release 1.4.0 leaves it, with a board changed
# after, so that its recovery blocks, and returns the cache's entry of
# release 1.4.0, which storycreep.json pins.
func _power_loss() -> Dictionary:
	var entry := _keep(_target(), R140)
	var steps := Steps.new()
	assert_true(Apply.run(GAME, entry, steps, INDEX).ok)
	var commit := Array(steps.log).find("write %s/.apply/committed" % GAME) + 1
	Disk.remove_tree(GAME)
	Archives.write_game(GAME, _release)
	var killed := Steps.new()
	killed.fault = func(i: int, _kind: String, _path: String) -> int: return Steps.KILL if i == commit + 1 else OK
	Apply.run(GAME, entry, killed, INDEX)
	Disk.write_file(GAME.path_join("boards/lighthouse.json"), PackedByteArray())
	return entry


func _instance() -> Node:
	var instance := FakeInstance.new()
	add_child_autofree(instance)
	assert_ne(instance.listen(), 0, "the instance listens")
	instance.routes[EXPORT] = {"status": 200, "headers": {"Content-Type": "application/zip"},
		"body": Archives.zip_of(_release)}
	return instance


func _keep(files: Dictionary, snapshot_id: String) -> Dictionary:
	var entry: Dictionary = SnapshotCache.new(CACHE).keep(PROJECT, snapshot_id, 1, Archives.zip_of(files))
	assert_true(entry.ok, str(entry))
	return entry


# _target returns the files of release 1.4.0, release 1.3.0's with a board
# added, whose manifest records them, with their content hash.
func _target() -> Dictionary:
	var files := Archives.release(PROJECT, R140, "1.4.0")
	files["boards/lighthouse.json"] = FileAccess.get_file_as_bytes(ProjectSettings.globalize_path("res://")
			.path_join(Archives.CORPUS).path_join("boards/boards/lighthouse.json").simplify_path())
	return Archives.with_manifest(files, func(manifest: Dictionary):
		var map := {}
		for path in files:
			if path != "storycreep.json":
				map[path] = Disk.hash_of(files[path])
		manifest.files = map
		manifest.snapshot.contentHash = Validate._content_hash(map))


static func _cut(path: String) -> void:
	var bytes := FileAccess.get_file_as_bytes(GAME.path_join(path))
	Disk.write_file(GAME.path_join(path), bytes.slice(0, 40))
