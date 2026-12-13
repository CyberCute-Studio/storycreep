extends GutTest

# Apply in the dock (PRD §7.5 steps 5 to 7, §8.2, FR-SYNC-03 AC3, FR-GODOT-03):
# the Changes tab's Apply, once the diff of the review is displayed, opens
# the Apply changes dialog, which names the release, counts its changes,
# lists the files that it overwrites that were changed by hand, and offers
# their backup; only its button applies the release, after which the dock
# has the editor scan the game's files, and the pin is the release's. An
# apply that did not end shows the blocking state above the dock's tabs,
# which disables Apply until Retry recovery ends it.

const Dock := preload("res://addons/storycreep/editor/dock.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const ConnectionSettings := preload("res://addons/storycreep/editor/connection/connection_settings.gd")
const DeveloperSettings := preload("res://addons/storycreep/editor/connection/developer_settings.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const Confirmation := preload("res://addons/storycreep/editor/pull/confirmation.gd")
const Apply := preload("res://addons/storycreep/editor/pull/apply.gd")
const Recovery := preload("res://addons/storycreep/editor/pull/recovery.gd")
const Steps := preload("res://addons/storycreep/editor/pull/steps.gd")
const VersionIndex := preload("res://addons/storycreep/editor/pull/version_index.gd")
const SnapshotCache := preload("res://addons/storycreep/editor/pull/snapshot_cache.gd")
const LocalFiles := preload("res://addons/storycreep/editor/pull/local_files.gd")
const ApplyDialog := preload("res://addons/storycreep/editor/changes/apply_dialog.gd")
const FakeInstance := preload("res://test/support/fake_instance.gd")
const FakeEditorSettings := preload("res://test/support/fake_editor_settings.gd")
const Archives := preload("res://test/support/archives.gd")

const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
const R130 := "snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9"
# The dock's connection settings, the game's files, which pin release 1.3.0,
# beside the game's project's own, and the dock's cache, backups, and
# version index in these tests.
const FILE := "res://storycreep/connection.test.json"
const GAME := "res://storycreep/test-game"
const MANIFEST := "res://storycreep/test-game/storycreep.json"
const ROOT := "user://storycreep-test"
const CACHE := "user://storycreep-test/cache"
const BACKUPS := "user://storycreep-test/backup"
const INDEX := "user://storycreep-test/index.jsonl"
const SUPPORTED := {"major": 4, "minor": 4, "patch": 0, "status": "stable"}
const EXPORT := "GET /api/v1/projects/prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP/snapshots/snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9/export?schema=1"
const HARBOUR := "boards/harbour-intro.json"

var _messages
var _settings
var _mine := ""
# _scans counts the scans of the project's files that the dock asked for.
var _scans := {"count": 0}


func before_each():
	_mine = "scp_" + Marshalls.raw_to_base64(Crypto.new().generate_random_bytes(32)).replace("+", "-") \
		.replace("/", "_").trim_suffix("=")
	_messages = Messages.new("en")
	_settings = DeveloperSettings.new(FakeEditorSettings.new())
	_scans.count = 0
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	Archives.write_game(GAME, Archives.release(PROJECT, R130, "1.3.0"))


func after_each():
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	if FileAccess.file_exists(FILE):
		DirAccess.remove_absolute(FILE)
	if DirAccess.dir_exists_absolute("res://storycreep") and DirAccess.get_files_at("res://storycreep").is_empty() \
			and DirAccess.get_directories_at("res://storycreep").is_empty():
		DirAccess.remove_absolute("res://storycreep")
	assert_eq(_messages.problems.size(), 0, str(_messages.problems))


# Apply opens the Apply changes dialog, which names the release that it
# writes, counts its changes, and lists the file that it overwrites that was
# changed by hand, with its backup on; cancelling it applies nothing, and
# nothing applies without it. Its button applies the release, backs the file
# up, records the release, and has the editor scan the game's files: the
# game's files are the release's, the manifest's hashes match them, and the
# pin is release 1.4.0.
#
# Verifies: FR-SYNC-03/AC3, FR-GODOT-03/AC3
func test_applying_needs_a_confirmation_that_names_the_release():
	_flip(HARBOUR)
	var dock: Control = await _reviewed(_instance("texts"))
	var tab = dock.changes()
	var before := _game()
	assert_true(tab.apply_enabled())
	assert_true(tab.open_apply())
	var dialog = tab.apply_dialog()
	assert_true(tab.apply_dialog_open())
	assert_eq(dialog.title, "Apply release 1.4.0")
	assert_eq(dialog.get_ok_button().text, "Apply release 1.4.0")
	var summary: Dictionary = tab.diff().summary
	assert_eq(tab.apply_dialog_text(), ("Apply release 1.4.0 to res://storycreep/test-game/? It makes %d changes: " +
		"%d added, %d modified, %d moved, %d removed, %d of position only.\n\n" +
		"1 file in res://storycreep/test-game/ was modified locally and will be overwritten:\n" +
		"boards/harbour-intro.json (changed)") % [summary.added + summary.modified + summary.moved + summary.removed +
		summary.cosmetic, summary.added, summary.modified, summary.moved, summary.removed, summary.cosmetic])
	assert_true(dialog.backup_on(), "the backup is on at first")
	dialog.get_cancel_button().pressed.emit()
	# A dialog hides as it is cancelled once the frame ends.
	await wait_process_frames(1)
	assert_false(tab.apply_dialog_open())
	assert_eq(tab.confirm_apply().error, "confirmation", "nothing applies without the dialog")
	assert_eq(_game(), before, "a cancelled apply writes nothing")
	assert_eq(_scans.count, 0)
	# The developer confirms it.
	assert_true(tab.open_apply())
	dialog.get_ok_button().pressed.emit()
	assert_false(tab.apply_dialog_open())
	var release := Archives.release_of("texts", PROJECT, R140)
	var after := {}
	for path in release:
		after[path] = Disk.hash_of(release[path])
	assert_eq(_game(), after, "the game's files are the release's")
	assert_eq(Recovery.consistent(GAME), {"ok": true}, "the manifest's hashes match the files on disk")
	assert_eq(_scans.count, 1, "the editor scans the game's files")
	var backups := DirAccess.get_directories_at(BACKUPS)
	assert_eq(backups.size(), 1, "the file is backed up")
	var backup := ProjectSettings.globalize_path(BACKUPS.path_join(backups[0] if backups.size() > 0 else ""))
	assert_eq(tab.apply_text(), ("Release 1.4.0 was applied to res://storycreep/test-game/: 2 files written, 0 files " +
		"removed. The game's files hold release 1.4.0 now.\nBacked up 1 file that the apply overwrites to %s.") % backup)
	assert_string_contains(dock.releases().pin_text(), "1.4.0")
	assert_eq(VersionIndex.read(INDEX).projects[PROJECT][0].snapshotId, R140)
	await wait_until(func(): return not tab.computing(), 30, "the diff is computed again")
	assert_string_contains(tab.status_text(), "holds the same content")


# The game's files that changed between the dialog and its button refuse the
# apply, as its confirmation covers the files that the developer was shown,
# and nothing is written.
func test_files_changed_since_the_dialog_refuse_the_apply():
	var dock: Control = await _reviewed(_instance("texts"))
	var tab = dock.changes()
	assert_true(tab.open_apply())
	_flip("boards/keepers-gate.json")
	var before := _game()
	var refused: Dictionary = tab.confirm_apply()
	assert_eq([refused.ok, refused.error, refused.prepared.error], [false, "confirmation", Confirmation.CHANGED])
	assert_eq(tab.apply_text(),
		"The game's files changed since the changes of release 1.4.0 were reviewed. Review them again before applying.")
	assert_eq(_game(), before)
	assert_eq(_scans.count, 0)


# An apply that did not end, here one stopped between two swaps whose
# board was then edited, shows the blocking state above the dock's tabs,
# which disables Apply; Retry recovery, which may have moved files back
# before it stopped again, has the editor scan the game's files; once the
# board is restored, it rolls the apply back, even as the diff, which reads
# the game's files, is computed, which it stops first and computes again
# after, says so, and enables Apply again, and Dismiss hides what it said.
# A cleanup that failed offers to retry the cleanup; and an apply that
# rolled itself back has the editor scan the game's files.
func test_an_apply_that_did_not_end_blocks_apply_until_its_recovery_ends():
	var dock: Control = await _reviewed(_instance("texts"))
	var tab = dock.changes()
	var original := FileAccess.get_file_as_bytes(GAME.path_join(HARBOUR))
	var entry: Dictionary = dock.cache().lookup(PROJECT, R140, 1)
	var steps := Steps.new()
	steps.fault = func(_i: int, kind: String, to: String) -> int:
		return Steps.KILL if kind == Steps.MOVE and to == GAME.path_join(".apply/old/storycreep.json") else OK
	Apply.run(GAME, entry, steps, INDEX)
	Disk.write_file(GAME.path_join(HARBOUR), "{\"edited\": true}".to_utf8_buffer())
	dock.show_recovery(Recovery.run(GAME, Steps.new(), INDEX))
	assert_string_starts_with(dock.recovery_text(), "An apply of release 1.4.0 into res://storycreep/test-game/ did not end")
	assert_eq(dock.recovery_button_text(), "Retry recovery")
	assert_false(tab.apply_enabled(), "Apply is disabled while the apply waits for its recovery")
	assert_false(tab.open_apply())
	dock.press_recovery_button()
	assert_string_starts_with(dock.recovery_text(), "An apply of release 1.4.0", "a retry blocks again")
	assert_eq(_scans.count, 1)
	Disk.write_file(GAME.path_join(HARBOUR), original)
	# The editor finds the board changed, and the diff is computed again.
	dock.reload()
	assert_true(tab.computing(), "the diff is computed as the recovery is retried")
	dock.press_recovery_button()
	assert_eq(dock.recovery_text(), "An apply of release 1.4.0 into res://storycreep/test-game/ that stopped part " +
		"of the way was undone: the game's files are as they were before it.")
	assert_true(tab.computing(), "the diff is computed again after the recovery")
	assert_eq(dock.recovery_button_text(), "Dismiss")
	assert_eq(_scans.count, 2)
	assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")))
	await wait_until(func(): return not tab.computing(), 30, "the diff is computed again")
	await wait_process_frames(1)
	assert_true(tab.apply_enabled(), "Apply is enabled again")
	dock.press_recovery_button()
	assert_eq(dock.recovery_text(), "")
	# A cleanup that failed.
	dock.show_recovery({"state": Recovery.CLEANUP_FAILED, "version": "1.4.0", "reason": "", "path": ".apply/old",
		"recorded": OK})
	assert_eq(dock.recovery_button_text(), "Retry the cleanup")
	assert_false(tab.apply_enabled())
	dock.press_recovery_button()
	assert_eq(dock.recovery_text(), "", "nothing was left to recover")
	assert_true(tab.apply_enabled())
	# An apply that rolled itself back, which moved files and moved them back.
	var scans: int = _scans.count
	tab.applied.emit({"ok": false, "error": Apply.ROLLED_BACK, "cause": Apply.LOCKED, "path": HARBOUR})
	assert_eq(_scans.count, scans + 1, "the editor scans the game's files")


# An apply refused because an earlier one did not end, which the dock did
# not know of, as one that another editor of the checkout left part of the
# way through its swaps, has the dock run that recovery, show what it found
# above its tabs, and have the editor scan the game's files; the refused
# apply, whose files that apply changed, backs nothing up.
func test_an_apply_left_by_another_editor_is_recovered_as_apply_is_refused():
	_flip(HARBOUR)
	var dock: Control = await _reviewed(_instance("texts"))
	var tab = dock.changes()
	var entry: Dictionary = dock.cache().lookup(PROJECT, R140, 1)
	var steps := Steps.new()
	steps.fault = func(_i: int, kind: String, to: String) -> int:
		return Steps.KILL if kind == Steps.MOVE and to == GAME.path_join(".apply/old/storycreep.json") \
				and FileAccess.file_exists(GAME.path_join(".apply/new/storycreep.json")) else OK
	Apply.run(GAME, entry, steps, INDEX)
	assert_true(DirAccess.dir_exists_absolute(GAME.path_join(".apply")), "an apply was stopped between its swaps")
	assert_eq(dock.recovery_text(), "")
	assert_true(tab.open_apply())
	var refused: Dictionary = tab.confirm_apply()
	assert_eq([refused.ok, refused.error], [false, Apply.IN_PROGRESS])
	assert_false(DirAccess.dir_exists_absolute(BACKUPS), "nothing is backed up")
	assert_eq(tab.apply_text(), "Nothing was applied: an earlier apply into res://storycreep/test-game/ had not " +
		"ended. Its recovery ran, and the dock shows what it found above its tabs, unless that apply had ended " +
		"meanwhile. Apply again once it has ended.")
	assert_eq(dock.recovery_text(), "An apply of release 1.4.0 into res://storycreep/test-game/ that stopped part " +
		"of the way was undone: the game's files are as they were before it.")
	assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")))
	assert_eq(_scans.count, 1)
	# An apply refused for one that ended before its recovery ran, as another
	# editor's, whose recovery then finds nothing, though that apply changed
	# the game's files.
	tab.applied.emit({"ok": false, "error": Apply.IN_PROGRESS, "path": Recovery.DIR})
	assert_eq(dock.recovery_text(), "")
	assert_eq(_scans.count, 2, "the editor scans the game's files")


# A committed apply whose cleanup failed waits for Retry the cleanup, which
# ends the wait: the Changes tab then keeps what the apply wrote, and where
# it backed the file up, without what it said of the cleanup.
func test_what_the_tab_keeps_of_an_apply_whose_cleanup_failed():
	_flip(HARBOUR)
	var dock: Control = await _reviewed(_instance("texts"))
	var tab = dock.changes()
	var steps := Steps.new()
	steps.fault = func(_i: int, kind: String, path: String) -> int:
		return ERR_FILE_CANT_WRITE if kind == Steps.REMOVE_TREE and path == GAME.path_join(Recovery.OLD) else OK
	tab.apply_steps = steps
	assert_true(tab.open_apply())
	var result: Dictionary = tab.confirm_apply()
	assert_eq([result.ok, result.cleanup.get("state", "")], [true, Recovery.CLEANUP_FAILED])
	var backups := DirAccess.get_directories_at(BACKUPS)
	assert_eq(backups.size(), 1, "the file is backed up")
	var backup := ProjectSettings.globalize_path(BACKUPS.path_join(backups[0] if backups.size() > 0 else ""))
	var applied := "Release 1.4.0 was applied to res://storycreep/test-game/: 2 files written, 0 files removed. " + \
		"The game's files hold release 1.4.0 now."
	var saved := "Backed up 1 file that the apply overwrites to %s." % backup
	assert_string_contains(tab.apply_text(), "could not be removed whole")
	assert_eq(dock.recovery_button_text(), "Retry the cleanup")
	assert_false(tab.apply_enabled())
	dock.press_recovery_button()
	assert_string_starts_with(dock.recovery_text(), "An apply of release 1.4.0 into res://storycreep/test-game/ " +
		"whose files were all written")
	assert_eq(tab.apply_text(), applied + "\n" + saved, "the tab keeps what the apply wrote, and its backup")
	assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")))


# The Apply changes dialog is as tall as its text up to 16 lines, as it wraps
# them; past them, as of a long list of files changed by hand, of files of
# long paths, which wrap, or at a larger editor scale, whose font wraps every
# line sooner, its text scrolls, so that the dialog is no taller with 200
# files than with 20, nor with 13 of long paths, and its buttons stay on the
# screen; and a short list after them is as short as before. Every file is
# listed all the same.
func test_a_long_list_of_files_scrolls_in_the_apply_dialog():
	var dialog = ApplyDialog.new()
	add_child_autofree(dialog)
	# The font at twice its size, as at an editor scale of 2.
	var scaled := Theme.new()
	scaled.default_font_size = 28
	var heights := []
	# Each list: how many files, how long their boards' slugs, the theme, and
	# whether the text scrolls.
	for list in [[2, 9, null, false], [20, 9, null, true], [200, 9, null, true], [8, 9, null, false],
			[13, 63, null, true], [2, 9, null, false], [8, 9, scaled, true], [20, 9, scaled, true]]:
		dialog.theme = list[2]
		var files := []
		for i in list[0]:
			var path := "boards/board-%03d%s.json" % [i, "-a".repeat((list[1] - 9) / 2)]
			files.append({"path": path, "kind": LocalFiles.MODIFIED, "hash": ""})
		dialog.open(_messages, {"kind": "release", "version": "1.4.0"}, GAME, {"added": 1, "removed": 0, "modified": 2,
				"moved": 0, "cosmetic": 0},
				{"manifest": LocalFiles.READ, "manifest_hash": "", "files": files, "gone": []})
		await wait_process_frames(2)
		var where := "%d files of slugs of %d characters%s" % [list[0], list[1],
			" at twice the font's size" if list[2] != null else ""]
		assert_eq(dialog.text_shown().count("(changed)"), list[0], where + ": every file is listed")
		assert_eq(dialog.scrolls(), list[3], where)
		heights.append(dialog.size.y)
		dialog.hide()
	assert_lt(heights[0], heights[1], "2 files")
	assert_lt(heights[3], heights[1], "8 files of short paths")
	assert_eq(heights[2], heights[1], "the dialog is no taller with 200 files than with 20")
	assert_eq(heights[4], heights[1], "the dialog is no taller with 13 files of long paths than with 20")
	assert_eq(heights[5], heights[0], "a short list after a long one is as short as before")
	assert_eq(heights[6], heights[7], "at twice the font's size, 8 files scroll, no taller than 20")


# What the Changes tab says of an apply refused for an earlier one whose
# recovery blocks, that Apply stays disabled until it ends, is dropped as
# Retry recovery ends it: the dock then says what the recovery did, and
# Apply is enabled again.
func test_what_the_tab_says_of_an_apply_that_waits_for_a_recovery_ends_with_it():
	var dock: Control = await _reviewed(_instance("texts"))
	var tab = dock.changes()
	var original := FileAccess.get_file_as_bytes(GAME.path_join(HARBOUR))
	var entry: Dictionary = dock.cache().lookup(PROJECT, R140, 1)
	var steps := Steps.new()
	steps.fault = func(_i: int, kind: String, to: String) -> int:
		return Steps.KILL if kind == Steps.MOVE and to == GAME.path_join(".apply/old/storycreep.json") else OK
	Apply.run(GAME, entry, steps, INDEX)
	Disk.write_file(GAME.path_join(HARBOUR), "{\"edited\": true}".to_utf8_buffer())
	assert_true(tab.open_apply())
	var refused: Dictionary = tab.confirm_apply()
	assert_eq([refused.ok, refused.error], [false, Apply.IN_PROGRESS])
	assert_string_starts_with(dock.recovery_text(), "An apply of release 1.4.0 into res://storycreep/test-game/ did not end")
	assert_string_starts_with(tab.apply_text(), "Nothing was applied: an earlier apply")
	assert_false(tab.apply_enabled())
	Disk.write_file(GAME.path_join(HARBOUR), original)
	dock.press_recovery_button()
	assert_string_starts_with(dock.recovery_text(), "An apply of release 1.4.0 into res://storycreep/test-game/ that " +
		"stopped part of the way was undone")
	assert_eq(tab.apply_text(), "", "the tab no longer says that the apply waits for the recovery")
	await wait_until(func(): return not tab.computing(), 30, "the diff is computed again")
	await wait_process_frames(1)
	assert_true(tab.apply_enabled(), "Apply is enabled again")


# _reviewed returns the dock connected to the project of the fixtures on
# instance, with the project's token, once it reviewed release 1.4.0, whose
# diff it displayed, with its scans of the game's files counted.
func _reviewed(instance: Node) -> Control:
	assert_true(_settings.set_token(ConnectionSettings.instance_of(instance.url()).origin, PROJECT, _mine))
	Disk.write_file(FILE, JSON.stringify({"instanceUrl": instance.url(), "projectId": PROJECT}).to_utf8_buffer())
	var dock := Dock.new()
	add_child_autofree(dock)
	dock.setup(SUPPORTED, _messages, _settings, FILE, MANIFEST, CACHE, BACKUPS, INDEX)
	var scans := _scans
	dock.rescan = func(): scans.count += 1
	dock.http().timeout_seconds = 10.0
	dock.releases().page_size = 2
	dock.releases().refresh()
	await wait_until(func(): return not dock.releases().cancel_enabled(), 15, "the lists are read")
	# Each step says what the dock shows where it failed, as a list that could
	# not be read otherwise shows only as a diff that is not displayed.
	assert_ne(dock.releases().release_rows(), [], "the lists are read: " + dock.releases().result_text())
	dock.releases().select_release(R140)
	dock.releases().review_changes()
	await wait_until(func(): return not dock.releases().cancel_enabled(), 15, "the release is fetched")
	assert_false(dock.releases().last_review().is_empty(), "the release is fetched: " + dock.releases().review_text())
	await wait_until(func(): return not dock.changes().computing(), 30, "the diff is computed")
	await wait_process_frames(2)
	assert_true(dock.changes().diff_shown(), "the diff is displayed: " + dock.changes().status_text())
	return dock


# _instance returns a test instance over plain HTTP that serves the
# releases' fixtures and the export of release 1.4.0, of the diff corpus's
# set name.
func _instance(name: String) -> Node:
	var instance := FakeInstance.new()
	add_child_autofree(instance)
	assert_ne(instance.listen(), 0, "the instance listens")
	for fixture in ["list-workspaces", "list-projects-project-token", "list-releases"]:
		instance.serve(fixture)
	instance.routes[EXPORT] = {"status": 200, "headers": {"Content-Type": "application/zip"},
		"body": Archives.zip_of(Archives.release_of(name, PROJECT, R140))}
	return instance


static func _flip(path: String) -> void:
	var bytes := FileAccess.get_file_as_bytes(GAME.path_join(path))
	bytes[40] = bytes[40] ^ 1
	Disk.write_file(GAME.path_join(path), bytes)


static func _game() -> Dictionary:
	var out := {}
	for path in Disk.files_under(GAME):
		out[path] = Disk.hash_of_file(GAME.path_join(path))
	return out
