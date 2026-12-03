extends GutTest

# Local modification detection, the developer's confirmation of an apply,
# and the backup before it (PRD FR-SYNC-04, §7.7): the game's files
# re-hashed against their manifest, each that an apply would overwrite named,
# an apply of them refused until the developer confirms it, and again once
# they change after, and the files backed up to user://, with the path shown.

const LocalFiles := preload("res://addons/storycreep/editor/pull/local_files.gd")
const Confirmation := preload("res://addons/storycreep/editor/pull/confirmation.gd")
const Backup := preload("res://addons/storycreep/editor/pull/backup.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const Archives := preload("res://test/support/archives.gd")

const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const R130 := "snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9"
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
# A game's files, beside the game's project's own, and the test's backups.
const GAME := "res://storycreep/test-game"
const MANIFEST := "res://storycreep/test-game/storycreep.json"
const ROOT := "user://storycreep-test"
const BACKUPS := "user://storycreep-test/backup"

var _messages


func before_each():
	_messages = Messages.new("en")
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	Archives.write_game(GAME, Archives.release(PROJECT, R130, "1.3.0"))


func after_each():
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	if DirAccess.dir_exists_absolute("res://storycreep") and DirAccess.get_files_at("res://storycreep").is_empty() \
			and DirAccess.get_directories_at("res://storycreep").is_empty():
		DirAccess.remove_absolute("res://storycreep")
	assert_eq(_messages.problems.size(), 0, str(_messages.problems))


# _flip changes one byte of the game's file path, as an edit by hand does.
func _flip(path: String, at: int = 40) -> void:
	var bytes := FileAccess.get_file_as_bytes(GAME.path_join(path))
	bytes[at] = bytes[at] ^ 1
	Disk.write_file(GAME.path_join(path), bytes)


# _target returns the target of a review of release 1.4.0, with the paths of
# its files.
static func _target() -> Dictionary:
	return {"project_id": PROJECT, "snapshot_id": R140, "version": "1.4.0", "paths": Archives.FILES.duplicate()}


# Editing one byte of a pulled board file causes it to be listed as locally
# modified, as a file that an apply will overwrite, by its path; the other
# files, which are as the pull wrote them, are not.
#
# Verifies: FR-SYNC-04/AC1
func test_editing_one_byte_of_a_board_lists_it_as_modified():
	var clean := LocalFiles.check(MANIFEST, Archives.FILES)
	assert_eq(clean.manifest, LocalFiles.READ)
	assert_eq(clean.files, [], "the files are as the pull wrote them")
	assert_eq(LocalFiles.text(_messages, clean, "res://storycreep/"), "No file in res://storycreep/ was changed by hand.")
	_flip("boards/harbour-intro.json")
	var local := LocalFiles.check(MANIFEST, Archives.FILES)
	assert_eq(local.files, [{"path": "boards/harbour-intro.json", "kind": LocalFiles.MODIFIED,
		"hash": Disk.hash_of_file(GAME.path_join("boards/harbour-intro.json"))}])
	assert_eq(LocalFiles.text(_messages, local, "res://storycreep/"),
			"1 file in res://storycreep/ was modified locally and will be overwritten:\n" +
			"boards/harbour-intro.json (changed)")


# A file that the manifest lists and that is gone is listed as deleted, where
# the target writes it, and a file at a path that the target writes, which
# the manifest does not list, as not written by a pull, as is every file that
# the target writes where the manifest cannot be read, or there is none. A
# file that the target does not write and the manifest does not list, as
# connection.json, is never listed, nor is the manifest, which every apply
# writes.
func test_deleted_and_unrecorded_files_are_listed_too():
	DirAccess.remove_absolute(GAME.path_join("project/components.json"))
	Disk.write_file(GAME.path_join("boards/new-board.json"), "{}".to_utf8_buffer())
	Disk.write_file(GAME.path_join("boards/notes.json"), "{}".to_utf8_buffer())
	Disk.write_file(GAME.path_join("connection.json"), "{}".to_utf8_buffer())
	var local := LocalFiles.check(MANIFEST, Archives.FILES + ["boards/new-board.json", "../x.gd"])
	assert_eq(local.files, [
		{"path": "boards/new-board.json", "kind": LocalFiles.UNRECORDED, "hash": Disk.hash_of("{}".to_utf8_buffer())},
		{"path": "project/components.json", "kind": LocalFiles.MISSING, "hash": ""},
	])
	assert_eq(LocalFiles.text(_messages, local, "res://storycreep/"),
			"2 files in res://storycreep/ were modified locally and will be overwritten:\n" +
			"boards/new-board.json (not written by a pull)\nproject/components.json (deleted)")
	# A file that the manifest lists that is gone, which the target does not
	# write, is not listed, since no apply touches it; one changed by hand,
	# which an apply of a target that does not write it removes, is.
	DirAccess.remove_absolute(GAME.path_join("boards/harbour-intro.json"))
	_flip("boards/keepers-gate.json")
	assert_eq(LocalFiles.check(MANIFEST, ["boards/new-board.json", "project/components.json"]).files, [
		{"path": "boards/keepers-gate.json", "kind": LocalFiles.MODIFIED,
			"hash": Disk.hash_of_file(GAME.path_join("boards/keepers-gate.json"))},
		{"path": "boards/new-board.json", "kind": LocalFiles.UNRECORDED, "hash": Disk.hash_of("{}".to_utf8_buffer())},
		{"path": "project/components.json", "kind": LocalFiles.MISSING, "hash": ""},
	])
	Disk.write_file(MANIFEST, "not a manifest".to_utf8_buffer())
	var unread := LocalFiles.check(MANIFEST, ["boards/empty.json", "boards/gone.json"])
	assert_eq(unread.manifest, LocalFiles.INVALID)
	assert_eq(unread.files, [{"path": "boards/empty.json", "kind": LocalFiles.UNRECORDED,
		"hash": Disk.hash_of_file(GAME.path_join("boards/empty.json"))}])
	assert_true(LocalFiles.text(_messages, unread, "res://storycreep/").ends_with(
			"res://storycreep/storycreep.json is not a manifest of the Storycreep format, so no file can be checked " +
			"against it: every file there that the release writes is listed as not written by a pull."))
	var nameless := Archives.with_manifest(Archives.release(PROJECT, R130, "1.3.0"), func(m): m.snapshot.channel = null)
	Disk.write_file(MANIFEST, nameless["storycreep.json"])
	assert_eq(LocalFiles.check(MANIFEST, ["boards/empty.json"]).manifest, LocalFiles.INVALID, "a channel of null")
	DirAccess.remove_absolute(MANIFEST)
	var none := LocalFiles.check(MANIFEST, ["boards/empty.json"])
	assert_eq([none.manifest, none.manifest_hash, none.files.size()], [LocalFiles.NONE, "", 1])


# An apply that overwrites a file changed by hand is impossible without the
# developer's confirmation: prepare refuses it, and writes nothing; once the
# developer confirms it, it goes ahead; and a confirmation covers the files
# that the developer was shown alone, so a file changed after it is refused
# too, which the developer must review and confirm again.
#
# Verifies: FR-SYNC-04/AC2
func test_an_apply_over_modified_files_needs_a_confirmation():
	_flip("boards/keepers-gate.json")
	var local := LocalFiles.check(MANIFEST, Archives.FILES)
	var confirmation := Confirmation.new(_target(), local, true)
	assert_true(confirmation.overwrites_local_files())
	assert_false(confirmation.confirmed())
	var refused: Dictionary = confirmation.prepare(MANIFEST, BACKUPS)
	assert_eq(refused, {"ok": false, "error": Confirmation.NOT_CONFIRMED})
	assert_eq(confirmation.text(_messages, refused), "Confirm the apply of release 1.4.0 first.")
	assert_false(DirAccess.dir_exists_absolute(BACKUPS), "a refused apply backs nothing up")
	confirmation.confirm()
	_flip("boards/empty.json", 5)
	var changed: Dictionary = confirmation.prepare(MANIFEST, BACKUPS)
	assert_eq([changed.ok, changed.error], [false, Confirmation.CHANGED])
	assert_eq(changed.local.files.size(), 2, "the file changed after the confirmation is found")
	assert_eq(confirmation.text(_messages, changed),
			"The game's files changed since the changes of release 1.4.0 were reviewed. Review them again before applying.")
	assert_false(confirmation.confirmed(), "the confirmation no longer holds")
	assert_eq(confirmation.prepare(MANIFEST, BACKUPS).error, Confirmation.NOT_CONFIRMED)
	assert_false(DirAccess.dir_exists_absolute(BACKUPS))
	# The developer reviews the files again, and confirms them.
	var again := Confirmation.new(_target(), LocalFiles.check(MANIFEST, Archives.FILES), true)
	again.confirm()
	var prepared: Dictionary = again.prepare(MANIFEST, BACKUPS)
	assert_true(prepared.ok)
	assert_eq(prepared.backup.copied, ["boards/empty.json", "boards/keepers-gate.json"])
	# A change of the manifest alone, as a checkout of another release's, is a
	# change too.
	var other := Confirmation.new(_target(), LocalFiles.check(MANIFEST, Archives.FILES), true)
	other.confirm()
	Disk.write_file(MANIFEST, FileAccess.get_file_as_bytes(MANIFEST) + " ".to_utf8_buffer())
	assert_eq(other.prepare(MANIFEST, BACKUPS).error, Confirmation.CHANGED)


# With the backup on, as it is unless the developer turns it off, the files
# that the apply overwrites are copied as they are before it, at their paths,
# to user://storycreep/backup/<timestamp>/, and the dock shows the path, as
# the system shows it. A deleted file has nothing to copy. A second backup of
# the same second takes the next name, and with the backup off, nothing is
# copied.
#
# Verifies: FR-SYNC-04/AC3
func test_the_backup_holds_the_files_before_the_apply_and_its_path_is_shown():
	_flip("boards/harbour-intro.json")
	_flip("project/variables.json")
	Disk.write_file(GAME.path_join("boards/new-board.json"), "{\"mine\": true}".to_utf8_buffer())
	DirAccess.remove_absolute(GAME.path_join("boards/empty.json"))
	var before := {}
	for path in ["boards/harbour-intro.json", "project/variables.json", "boards/new-board.json"]:
		before[path] = FileAccess.get_file_as_bytes(GAME.path_join(path))
	var target := _target()
	target.paths.append("boards/new-board.json")
	var confirmation := Confirmation.new(target, LocalFiles.check(MANIFEST, target.paths), true)
	assert_true(confirmation.backup, "the backup is on by default")
	confirmation.confirm()
	# 2026-12-03 14:30:05 UTC.
	var at := 1796308205.0
	var prepared: Dictionary = confirmation.prepare(MANIFEST, BACKUPS, at)
	assert_true(prepared.ok)
	var path := BACKUPS.path_join("20261203T143005Z")
	assert_eq(prepared.backup.path, path)
	assert_eq(prepared.backup.global, ProjectSettings.globalize_path(path))
	var copied := Array(Disk.files_under(path))
	copied.sort()
	assert_eq(copied, ["boards/harbour-intro.json", "boards/new-board.json", "project/variables.json"])
	for file in before:
		assert_eq(FileAccess.get_file_as_bytes(path.path_join(file)), before[file], file)
	assert_eq(confirmation.text(_messages, prepared),
			"Backed up 3 files that the apply overwrites to %s." % ProjectSettings.globalize_path(path))
	var second: Dictionary = confirmation.prepare(MANIFEST, BACKUPS, at)
	assert_eq(second.backup.path, path + "-2", "a backup of the same second takes the next name")
	confirmation.backup = false
	var off: Dictionary = confirmation.prepare(MANIFEST, BACKUPS, at + 60.0)
	assert_eq(off, {"ok": true, "backup": {}})
	assert_eq(confirmation.text(_messages, off), "", "nothing was backed up")
	assert_false(DirAccess.dir_exists_absolute(BACKUPS.path_join("20261203T143105Z")))
	assert_eq(Backup.stamp(0.0), "19700101T000000Z")


# A backup that fails refuses the apply, leaves no backup, and says why: a
# file that cannot be read, as one that another program holds locked, here
# one gone since the check, or a backup that cannot be written, as on a full
# disk, here where a file is in the place of the backups' directory.
#
# Verifies: FR-SYNC-04/AC3
func test_a_backup_that_fails_refuses_the_apply_and_says_why():
	_flip("boards/harbour-intro.json")
	var gone := {"files": [{"path": "boards/harbour-intro.json", "kind": LocalFiles.MODIFIED, "hash": ""},
		{"path": "boards/gone.json", "kind": LocalFiles.MODIFIED, "hash": ""}]}
	assert_eq(Backup.write(GAME, gone, BACKUPS), {"ok": false, "error": Backup.READ_FAILED, "path": "boards/gone.json"})
	assert_eq(Array(Disk.files_under(BACKUPS)), [], "no backup is left")
	var confirmation := Confirmation.new(_target(), LocalFiles.check(MANIFEST, Archives.FILES), true)
	var unread := {"ok": false, "error": Confirmation.BACKUP_FAILED, "path": "boards/gone.json",
		"reason": Backup.READ_FAILED}
	assert_eq(confirmation.text(_messages, unread),
			"Nothing was applied: boards/gone.json could not be backed up. It could not be read: close any program " +
			"that has it open.")
	assert_true(Disk.remove_tree(BACKUPS) == OK)
	assert_true(Disk.write_file(BACKUPS, PackedByteArray([1])) == OK)
	confirmation.confirm()
	var failed: Dictionary = confirmation.prepare(MANIFEST, BACKUPS)
	assert_eq(failed, {"ok": false, "error": Confirmation.BACKUP_FAILED, "path": "boards/harbour-intro.json",
		"reason": Backup.WRITE_FAILED})
	assert_eq(confirmation.text(_messages, failed),
			"Nothing was applied: boards/harbour-intro.json could not be backed up. Check that the disk has room.")
	assert_true(FileAccess.file_exists(BACKUPS), "nothing was backed up")


# An apply that overwrites no file changed by hand backs nothing up, and
# still needs the confirmation that every apply needs.
func test_an_apply_over_unchanged_files_backs_nothing_up():
	var confirmation := Confirmation.new(_target(), LocalFiles.check(MANIFEST, Archives.FILES), true)
	assert_false(confirmation.overwrites_local_files())
	assert_eq(confirmation.prepare(MANIFEST, BACKUPS).error, Confirmation.NOT_CONFIRMED)
	confirmation.confirm()
	var prepared: Dictionary = confirmation.prepare(MANIFEST, BACKUPS)
	assert_eq([prepared.ok, prepared.backup.path, prepared.backup.copied], [true, "", []])
	assert_false(DirAccess.dir_exists_absolute(BACKUPS))
