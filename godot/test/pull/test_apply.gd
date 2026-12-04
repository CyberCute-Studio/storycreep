extends GutTest

# The planned apply of a release and the recovery of one that did not end
# (PRD §7.5 step 6, FR-GODOT-03 AC1, AC3, AC6, AC8): the release that the
# snapshot cache holds written into a game's res://storycreep/, with the
# manifest last, so that a fault at any step, a failed write or move, a full
# disk, a file held open, or the process stopped, ends with the game's files
# as they were before the apply or as the release has them, once recovery
# has run; deleting only files that the game's manifest lists; and a
# recovery of one checkout that never touches another's.

const Apply := preload("res://addons/storycreep/editor/pull/apply.gd")
const ApplyPlan := preload("res://addons/storycreep/editor/pull/apply_plan.gd")
const Recovery := preload("res://addons/storycreep/editor/pull/recovery.gd")
const Steps := preload("res://addons/storycreep/editor/pull/steps.gd")
const VersionIndex := preload("res://addons/storycreep/editor/pull/version_index.gd")
const SnapshotCache := preload("res://addons/storycreep/editor/pull/snapshot_cache.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const Archives := preload("res://test/support/archives.gd")

const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const R130 := "snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9"
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
# Two checkouts of one game, beside the game's project's own files, and the
# test's cache and version index, in the user:// that they share.
const GAME := "res://storycreep/test-game"
const OTHER := "res://storycreep/test-game-b"
const ROOT := "user://storycreep-test"
const CACHE := "user://storycreep-test/cache"
const INDEX := "user://storycreep-test/index.jsonl"
# The export of the published format's fixture project that the server
# writes (testdata/export/README.md).
const EXPORT_ZIP := "../testdata/export/fixture-v1.zip"
# The files in the game that no pull wrote, which no apply touches.
const UNMANAGED := {
	"connection.json": "{\"instanceUrl\": \"http://127.0.0.1:8080\"}\n",
	"notes.txt": "the writers' notes\n",
	"boards/README.md": "# Boards\n",
	"boards/unlisted.json": "{\"mine\": true}\n",
	"extra/x.json": "{}\n",
}

var _messages
# _before is the game's files before the apply, as bytes by their paths.
var _before := {}


func before_each():
	_messages = Messages.new("en")
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	Disk.remove_tree(OTHER)
	_before = Archives.release(PROJECT, R130, "1.3.0")
	for path in UNMANAGED:
		_before[path] = String(UNMANAGED[path]).to_utf8_buffer()
	_write(GAME, _before)


func after_each():
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	Disk.remove_tree(OTHER)
	if DirAccess.dir_exists_absolute("res://storycreep") and DirAccess.get_files_at("res://storycreep").is_empty() \
			and DirAccess.get_directories_at("res://storycreep").is_empty():
		DirAccess.remove_absolute("res://storycreep")
	assert_eq(_messages.problems.size(), 0, str(_messages.problems))


# _target returns the files of release 1.4.0: release 1.3.0's, with a board
# changed, one removed, and one added, and a manifest that records them.
static func _target() -> Dictionary:
	var files := Archives.release(PROJECT, R140, "1.4.0")
	files.erase("boards/empty.json")
	files["boards/harbour-intro.json"] = files["boards/harbour-intro.json"] + " \n".to_utf8_buffer()
	files["boards/lighthouse.json"] = FileAccess.get_file_as_bytes(_corpus("boards/boards/lighthouse.json"))
	return _recorded(files)


# _recorded returns files with their manifest's files map recording each of
# them.
static func _recorded(files: Dictionary) -> Dictionary:
	return Archives.with_manifest(files, func(manifest: Dictionary):
		var map := {}
		for path in files:
			if path != "storycreep.json":
				map[path] = Disk.hash_of(files[path])
		manifest.files = map)


static func _corpus(path: String) -> String:
	return ProjectSettings.globalize_path("res://").path_join(Archives.CORPUS).path_join(path).simplify_path()


# _keep keeps the release of files in the test's cache, and returns its
# entry, as a review's.
func _keep(files: Dictionary, snapshot_id: String = R140) -> Dictionary:
	var entry: Dictionary = SnapshotCache.new(CACHE).keep(PROJECT, snapshot_id, 1, Archives.zip_of(files))
	assert_true(entry.ok, str(entry))
	return entry


# _write writes files into dir, as bytes by their paths, in place of
# anything that it held.
static func _write(dir: String, files: Dictionary) -> void:
	Disk.remove_tree(dir)
	Archives.write_game(dir, files)


# _state returns the hash of every file in dir, .apply/'s among them, by its
# path.
static func _state(dir: String) -> Dictionary:
	var out := {}
	for path in Disk.files_under(dir):
		out[path] = Disk.hash_of_file(dir.path_join(path))
	return out


# _hashes returns the hash of each of files, by its path.
static func _hashes(files: Dictionary) -> Dictionary:
	var out := {}
	for path in files:
		out[path] = Disk.hash_of(files[path])
	return out


# _after returns the game's files once release files is applied: the files
# that no pull wrote, and the release's.
static func _after(files: Dictionary) -> Dictionary:
	var out := _hashes(files)
	for path in UNMANAGED:
		out[path] = Disk.hash_of(String(UNMANAGED[path]).to_utf8_buffer())
	return out


# _at returns Steps that have the step of number at do what fault says.
static func _at(at: int, fault: int) -> Steps:
	var steps := Steps.new()
	steps.fault = func(i: int, _kind: String, _path: String) -> int: return fault if i == at else OK
	return steps


# _step returns the number of the first step of steps' log that holds text,
# or -1.
static func _step(steps: Steps, text: String) -> int:
	for i in steps.log.size():
		if steps.log[i].find(text) >= 0:
			return i
	return -1


# An apply writes the release into the game's files: the files that it
# changes, those that it adds, and the manifest, which is moved into place
# last, and removes the file that the release no longer has; it leaves the
# file that it does not change, and every file that no pull wrote. After it,
# the hashes of storycreep.json match the files on disk, .apply/ is gone,
# and the release is in the local version index.
#
# Verifies: FR-GODOT-03/AC3
func test_an_apply_writes_the_release_and_its_manifest_last():
	var target := _target()
	var entry := _keep(target)
	var steps := Steps.new()
	var result := Apply.run(GAME, entry, steps, INDEX)
	assert_eq([result.ok, result.written, result.removed, result.recorded, result.cleanup],
			[true, 3, 1, OK, {}], str(result))
	assert_eq(_state(GAME), _after(target), "the game's files are the release's, beside its own")
	assert_eq(Recovery.consistent(GAME), {"ok": true}, "the manifest's hashes match the files")
	assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")))
	var moved_in := []
	for line in steps.log:
		if line.begins_with("move %s/.apply/new/" % GAME):
			moved_in.append(line.get_slice(" -> ", 1).trim_prefix(GAME + "/"))
	assert_eq(moved_in, ["boards/harbour-intro.json", "boards/lighthouse.json", "storycreep.json"],
			"each changed file is moved into place, and the manifest last")
	var history: Array = VersionIndex.read(INDEX).projects[PROJECT]
	assert_eq(history.size(), 1)
	assert_eq([history[0].snapshotId, history[0].version, history[0].schemaVersion], [R140, "1.4.0", 1])
	# An apply of the release that the files hold writes nothing.
	var again := Apply.run(GAME, entry, Steps.new(), INDEX)
	assert_eq([again.ok, again.written], [true, 0])
	assert_eq(Apply.text(_messages, again, "1.4.0", GAME),
			"Release 1.4.0 was applied: the files in res://storycreep/test-game/ were its files already, so none was written.")
	assert_eq(Apply.text(_messages, result, "1.4.0", GAME),
			"Release 1.4.0 was applied to res://storycreep/test-game/: 3 files written, 1 file removed. " +
			"The game's files hold release 1.4.0 now.")
	assert_eq(VersionIndex.read(INDEX).projects[PROJECT].size(), 1, "a release is recorded once")
	# An apply of the release that the files hold already, as one that a
	# teammate applied, whose history this index does not hold, records it.
	DirAccess.remove_absolute(INDEX)
	assert_eq(Apply.run(GAME, entry, Steps.new(), INDEX).recorded, OK)
	assert_eq(VersionIndex.read(INDEX).projects.get(PROJECT, []).size(), 1, "a release found applied is recorded")


# The apply deletes only the files that the game's manifest lists and the
# release does not: connection.json, the files that no pull wrote, at any
# path, those at a board's path among them, and anything outside the
# release's paths survive it; and where the game's manifest cannot be read,
# it deletes none.
#
# Verifies: FR-GODOT-03/AC6
func test_an_apply_deletes_only_files_that_the_manifest_lists():
	var target := _recorded(Archives.release(PROJECT, R140, "1.4.0"))
	target.erase("boards/keepers-gate.json")
	target = _recorded(target)
	_before["assets/01HQ8Z3XK4F7NAWR5TCQ9M2BVD.webp"] = PackedByteArray([1, 2, 3])
	_write(GAME, _before)
	assert_true(Apply.run(GAME, _keep(target), Steps.new(), INDEX).ok)
	for path in UNMANAGED.keys() + ["assets/01HQ8Z3XK4F7NAWR5TCQ9M2BVD.webp"]:
		assert_true(FileAccess.file_exists(GAME.path_join(path)), path + " survives")
	assert_false(FileAccess.file_exists(GAME.path_join("boards/keepers-gate.json")),
			"the board that the manifest lists and the release does not is removed")
	# A manifest that cannot be read lists no file, so none is deleted.
	_write(GAME, _before)
	Disk.write_file(GAME.path_join("storycreep.json"), "not json".to_utf8_buffer())
	assert_true(Apply.run(GAME, _keep(target), Steps.new(), INDEX).ok)
	assert_true(FileAccess.file_exists(GAME.path_join("boards/keepers-gate.json")),
			"a board is kept where the manifest cannot say that a pull wrote it")
	assert_true(FileAccess.file_exists(GAME.path_join("connection.json")))


# Fault injection at every step of an apply: each step fails, writes half of
# what it writes, as on a full disk, or stops the process there. Each ends,
# once the apply has rolled itself back or the next start has recovered it,
# with the game's files byte for byte as they were before the apply, where
# the fault was before the commit point, or as the release has them, where
# it was after, as while .apply/ is partly deleted, which never rolls back;
# and the release is in the version index once, and only once, the commit
# point is passed. The kill points include between the two moves of every
# swap.
#
# Verifies: FR-GODOT-03/AC1
func test_a_fault_at_any_step_ends_in_the_state_before_or_after_the_apply():
	var target := _target()
	var entry := _keep(target)
	var before := _state(GAME)
	var steps := Steps.new()
	assert_true(Apply.run(GAME, entry, steps, INDEX).ok)
	var after := _state(GAME)
	assert_eq(after, _after(target))
	var commit := _step(steps, "write %s/.apply/committed" % GAME)
	assert_gt(commit, 0, "the apply has a commit point")
	assert_eq(steps.count, steps.log.size(), "every step ran")
	var checked := 0
	for at in steps.count:
		for fault in [ERR_FILE_CANT_WRITE, Steps.SHORT, Steps.KILL]:
			_write(GAME, _before)
			Disk.remove_tree(INDEX)
			var faulty := _at(at, fault)
			var result := Apply.run(GAME, entry, faulty, INDEX)
			var where := "%s at step %d, %s" % [fault, at, steps.log[at]]
			if fault == Steps.KILL:
				var recovered := Recovery.run(GAME, Steps.new(), INDEX)
				assert_false(Recovery.pending(recovered), where + ": " + str(recovered))
			else:
				assert_ne(result.get("error", ""), Apply.INCOMPLETE, where + ": " + str(result))
				if result.ok and not result.cleanup.is_empty():
					# A cleanup that failed is finished by the recovery: of the apply
					# that it committed, or, once only its emptied folder is left, of
					# that folder.
					var finished := Recovery.run(GAME, Steps.new(), INDEX)
					assert_true(finished.state in [Recovery.COMPLETED, Recovery.DISCARDED], where + str(finished))
			# The marker holds nothing: half of it is all of it.
			var committed: bool = at > commit or (at == commit and fault == Steps.SHORT)
			assert_eq(_state(GAME), after if committed else before, where)
			# _state lists files alone: an empty .apply/ left is a fault too.
			assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")), where + ": .apply/ is left")
			assert_eq(VersionIndex.read(INDEX).projects.has(PROJECT), committed, where + ": the release is recorded")
			checked += 1
	assert_eq(checked, steps.count * 3)


# A recovery that is stopped itself, at any of its steps, as the editor's
# process dies again, is run whole again at the next start, and ends as the
# first would have: the kill points include during recovery itself, for an
# apply stopped at each of its steps.
#
# Verifies: FR-GODOT-03/AC1
func test_a_recovery_stopped_at_any_step_recovers_at_the_next_start():
	var target := _target()
	var entry := _keep(target)
	var before := _state(GAME)
	var steps := Steps.new()
	assert_true(Apply.run(GAME, entry, steps, INDEX).ok)
	var after := _state(GAME)
	var commit := _step(steps, "write %s/.apply/committed" % GAME)
	var pairs := 0
	for at in steps.count:
		_write(GAME, _before)
		Apply.run(GAME, entry, _at(at, Steps.KILL), INDEX)
		var first := Steps.new()
		Recovery.run(GAME, first, INDEX)
		for again in first.count:
			# The apply stops at the same step each time, which a recovery
			# stopped at another then finds.
			_write(GAME, _before)
			Apply.run(GAME, entry, _at(at, Steps.KILL), INDEX)
			Recovery.run(GAME, _at(again, Steps.KILL), INDEX)
			var recovered := Recovery.run(GAME, Steps.new(), INDEX)
			var where := "apply stopped at step %d (%s), recovery at step %d (%s)" % [at, steps.log[at], again,
				first.log[again]]
			assert_false(Recovery.pending(recovered), where + ": " + str(recovered))
			assert_eq(_state(GAME), after if at > commit else before, where)
			assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")), where + ": .apply/ is left")
			pairs += 1
	assert_gt(pairs, steps.count, "recoveries were stopped part of the way")


# A file that the apply moves aside, held open by another program, or by
# the editor, refuses the apply before any file is replaced, and names the
# file: Windows refuses to move a file that is open, which the test holds
# open there, and elsewhere its move fails. A file held open after the stage,
# between two swaps, rolls the apply back.
#
# Verifies: FR-GODOT-03/AC1
func test_a_file_held_open_refuses_the_apply_or_rolls_it_back():
	var entry := _keep(_target())
	var before := _state(GAME)
	var path := GAME.path_join("boards/harbour-intro.json")
	var held := FileAccess.open(path, FileAccess.READ)
	var steps := Steps.new()
	if OS.get_name() != "Windows":
		steps.fault = func(_i: int, kind: String, to: String) -> int:
			return ERR_FILE_CANT_OPEN if kind == Steps.MOVE and to.ends_with("/.apply/old/boards/harbour-intro.json") \
					else OK
	var refused := Apply.run(GAME, entry, steps, INDEX)
	held = null
	assert_eq([refused.ok, refused.error, refused.path], [false, Apply.LOCKED, "boards/harbour-intro.json"])
	assert_eq(_step(steps, "copy "), -1, "nothing was staged")
	assert_eq(_state(GAME), before)
	assert_eq(Apply.text(_messages, refused, "1.4.0", GAME),
			"Nothing was applied: res://storycreep/test-game/boards/harbour-intro.json could not be moved, as when " +
			"another program, or the editor, holds it open, or its folder cannot be written. Fix that, and apply again.")
	# Held open once the stage is done, as the swaps start: a lambda holds a
	# copy of a local variable, so the file is kept in a Dictionary.
	var hold := {"file": null}
	var later := Steps.new()
	later.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.MOVE and to.ends_with("/.apply/old/storycreep.json") and hold.file == null \
				and FileAccess.file_exists(GAME.path_join(".apply/new/storycreep.json")):
			hold.file = FileAccess.open(GAME.path_join("storycreep.json"), FileAccess.READ)
			return OK if OS.get_name() == "Windows" else ERR_FILE_CANT_OPEN
		return OK
	var rolled := Apply.run(GAME, entry, later, INDEX)
	hold.file = null
	assert_eq([rolled.ok, rolled.error, rolled.cause, rolled.path],
			[false, Apply.ROLLED_BACK, Apply.LOCKED, "storycreep.json"])
	assert_gt(_step(later, "move %s/.apply/new/boards/lighthouse.json" % GAME), 0, "files were swapped")
	assert_eq(_state(GAME), before, "the swaps are rolled back")
	assert_eq(Apply.text(_messages, rolled, "1.4.0", GAME),
			"Release 1.4.0 was not applied, and the game's files are as they were: " +
			"res://storycreep/test-game/storycreep.json could not be moved, as when another program, or the editor, " +
			"holds it open, or its folder cannot be written. Fix that, and apply again.")


# A disk without room for twice the files that the apply writes refuses it
# before anything is written; and a disk that fills as a file is staged,
# which writes half of it, refuses it too, and leaves nothing of it.
#
# Verifies: FR-GODOT-03/AC1
func test_a_full_disk_refuses_the_apply_before_any_file_is_replaced():
	var target := _target()
	var entry := _keep(target)
	var before := _state(GAME)
	var written := 0
	for path in ["boards/harbour-intro.json", "boards/lighthouse.json", "storycreep.json"]:
		written += target[path].size()
	var steps := Steps.new()
	steps.space = 2 * written - 1
	var refused := Apply.run(GAME, entry, steps, INDEX)
	assert_eq([refused.ok, refused.error, refused.free, refused.needed], [false, Apply.NO_SPACE, 2 * written - 1,
		2 * written])
	assert_eq(steps.count, 0, "nothing was written")
	assert_eq(Apply.text(_messages, {"ok": false, "error": Apply.NO_SPACE, "free": 3 << 20, "needed": (5 << 20) + 1},
			"1.4.0", GAME), "Nothing was applied: the disk has 3 MiB free, and the apply needs 6 MiB, twice the size " +
			"of the files that it writes.")
	steps.space = 2 * written
	steps.fault = func(_i: int, kind: String, _to: String) -> int: return Steps.SHORT if kind == Steps.COPY else OK
	var full := Apply.run(GAME, entry, steps, INDEX)
	assert_eq([full.ok, full.error, full.path], [false, Apply.WRITE_FAILED, ".apply/new/boards/harbour-intro.json"])
	assert_eq(_state(GAME), before, "nothing of the apply is left")
	assert_eq(Apply.text(_messages, full, "1.4.0", GAME),
			"Nothing was applied: res://storycreep/test-game/.apply/new/boards/harbour-intro.json could not be " +
			"written. Check that the disk has room, and that the folder can be written, and apply again.")
	# A folder that cannot be made in .apply/ is a write that failed, which
	# names it, and not a file that another program holds open.
	var folder := Steps.new()
	folder.fault = func(_i: int, kind: String, to: String) -> int:
		return ERR_FILE_CANT_WRITE if kind == Steps.MAKE_DIR and to.ends_with("/.apply/old/boards") else OK
	var unmade := Apply.run(GAME, entry, folder, INDEX)
	assert_eq([unmade.ok, unmade.error, unmade.path], [false, Apply.WRITE_FAILED, ".apply/old/boards"])
	assert_eq(_state(GAME), before, "nothing of the apply is left")
	# Each write of the plan's step that fails names what it wrote: .apply/
	# itself, its ignore files, or the plan.
	for failing in [[Steps.MAKE_DIR, GAME.path_join(".apply"), ".apply"],
			[Steps.WRITE, GAME.path_join(".apply/.gdignore"), ".apply/.gdignore"],
			[Steps.WRITE, GAME.path_join(".apply/.gitignore"), ".apply/.gitignore"],
			[Steps.WRITE, GAME.path_join(".apply/plan.json"), ".apply/plan.json"]]:
		var planning := Steps.new()
		planning.fault = func(_i: int, kind: String, to: String) -> int:
			return ERR_FILE_CANT_WRITE if kind == failing[0] and to == failing[1] else OK
		var unplanned := Apply.run(GAME, entry, planning, INDEX)
		assert_eq([unplanned.ok, unplanned.error, unplanned.path], [false, Apply.WRITE_FAILED, failing[2]])
		assert_eq(_state(GAME), before, "nothing of the apply is left")
		assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")))
	assert_eq(Apply.text(_messages, {"ok": false, "error": Apply.WRITE_FAILED, "path": ".apply"}, "1.4.0", GAME),
			"Nothing was applied: res://storycreep/test-game/.apply could not be written. Check that the disk has " +
			"room, and that the folder can be written, and apply again.")
	# Godot reports 0 for a volume whose free space it cannot read, as some
	# network or FUSE mounts, which leaves the room to the apply's writes.
	var unknown := Steps.new()
	unknown.space = 0
	assert_true(Apply.run(GAME, entry, unknown, INDEX).ok, "a volume whose free space is not known is applied to")
	assert_eq(_state(GAME), _after(target))


# Two checkouts of one game, in two folders, share user://, the cache and
# the version index among it. One is stopped mid-apply, between the two
# moves of a swap: the other's recovery, as it starts, finds no apply of its
# own, runs none, and changes none of its files, nor of the first's; the
# stopped checkout still recovers at its next start.
#
# Verifies: FR-GODOT-03/AC8
func test_a_recovery_touches_its_own_checkout_alone():
	var entry := _keep(_target())
	_write(OTHER, _before)
	var steps := Steps.new()
	assert_true(Apply.run(GAME, entry, steps, INDEX).ok)
	var between := _step(steps, "move %s/.apply/new/boards/harbour-intro.json" % GAME)
	assert_gt(between, 0)
	_write(GAME, _before)
	Apply.run(GAME, entry, _at(between, Steps.KILL), INDEX)
	assert_false(FileAccess.file_exists(GAME.path_join("boards/harbour-intro.json")),
			"the apply stopped between the two moves of the board's swap")
	var stopped := _state(GAME)
	var other := _state(OTHER)
	var started := Steps.new()
	assert_eq(Recovery.run(OTHER, started, INDEX).state, Recovery.NONE, "the other checkout runs no recovery")
	assert_eq(started.count, 0)
	assert_eq(_state(OTHER), other, "nor changes its own files")
	assert_eq(_state(GAME), stopped, "nor the stopped checkout's")
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.ROLLED_BACK,
			"the stopped checkout recovers at its next start")
	assert_eq(_state(GAME), before_state())


func before_state() -> Dictionary:
	return _hashes(_before)


# A file at a planned path that is neither the file before the apply nor the
# one that it wrote, as one edited during the apply, stops the recovery
# without deleting anything, in the blocking state, which refuses another
# apply; putting back the files of before the apply, here as from version
# control, which holds them, and retrying the recovery ends it.
func test_a_file_edited_during_the_apply_blocks_until_the_files_are_restored():
	var entry := _keep(_target())
	var steps := Steps.new()
	assert_true(Apply.run(GAME, entry, steps, INDEX).ok)
	var swapped := _step(steps, "move %s/.apply/new/boards/harbour-intro.json" % GAME) + 1
	_write(GAME, _before)
	Apply.run(GAME, entry, _at(swapped, Steps.KILL), INDEX)
	Disk.write_file(GAME.path_join("boards/harbour-intro.json"), "{\"edited\": true}".to_utf8_buffer())
	var stopped := _state(GAME)
	var blocked := Recovery.run(GAME, Steps.new(), INDEX)
	assert_eq([blocked.state, blocked.reason, blocked.path, blocked.version],
			[Recovery.BLOCKED, Recovery.EDITED, "boards/harbour-intro.json", "1.4.0"])
	assert_true(Recovery.pending(blocked))
	assert_eq(_state(GAME), stopped, "nothing is deleted")
	assert_eq(Recovery.text(_messages, blocked, GAME),
			"An apply of release 1.4.0 into res://storycreep/test-game/ did not end, and its recovery stopped " +
			"without deleting anything: res://storycreep/test-game/boards/harbour-intro.json is neither what was " +
			"there before the apply nor what the apply wrote, as when it was changed during the apply. Apply stays " +
			"disabled until the recovery ends. Copy it elsewhere first if it holds a change that you want to keep; " +
			"then put back what was there before the apply, as from your version control, or from the backup of the " +
			"files changed by hand that the apply made, or remove it where nothing was, and retry it.")
	assert_eq(Apply.run(GAME, entry, Steps.new(), INDEX).error, Apply.IN_PROGRESS)
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.BLOCKED, "a retry blocks again")
	# Version control restores the files that it holds, and leaves .apply/,
	# which it ignores, and the files that it does not hold.
	for path in _before:
		if not UNMANAGED.has(path):
			Disk.write_file(GAME.path_join(path), _before[path])
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.ROLLED_BACK)
	assert_eq(_state(GAME), before_state())


# Version control alone does not put back the files of before the apply: it
# keeps a file that the apply added, which it does not track, and restores
# a file changed by hand and not committed as it was committed, which is
# not the file of before the apply, so the recovery blocks on each in turn,
# and says to put back what was there before the apply; once it is, as from
# the backup of the files changed by hand, the recovery ends.
func test_a_recovery_ends_once_the_files_of_before_the_apply_are_put_back():
	var committed := _before.duplicate()
	var by_hand := "{\"changed\": \"by hand\"}".to_utf8_buffer()
	_before["boards/empty.json"] = by_hand
	_write(GAME, _before)
	var entry := _keep(_target())
	var steps := Steps.new()
	assert_true(Apply.run(GAME, entry, steps, INDEX).ok)
	var added := _step(steps, "move %s/.apply/new/boards/lighthouse.json" % GAME) + 1
	_write(GAME, _before)
	Apply.run(GAME, entry, _at(added, Steps.KILL), INDEX)
	Disk.write_file(GAME.path_join("boards/lighthouse.json"), "{\"edited\": true}".to_utf8_buffer())
	var blocked := Recovery.run(GAME, Steps.new(), INDEX)
	assert_eq([blocked.state, blocked.reason, blocked.path], [Recovery.BLOCKED, Recovery.EDITED, "boards/lighthouse.json"])
	# Version control restores the files that it holds, as they were
	# committed, and keeps the file that it does not track.
	for path in committed:
		if not UNMANAGED.has(path):
			Disk.write_file(GAME.path_join(path), committed[path])
	var kept := Recovery.run(GAME, Steps.new(), INDEX)
	assert_eq([kept.state, kept.reason, kept.path], [Recovery.BLOCKED, Recovery.EDITED, "boards/lighthouse.json"],
			"the added file is kept by version control")
	DirAccess.remove_absolute(GAME.path_join("boards/lighthouse.json"))
	var restored := Recovery.run(GAME, Steps.new(), INDEX)
	assert_eq([restored.state, restored.reason, restored.path], [Recovery.BLOCKED, Recovery.EDITED, "boards/empty.json"],
			"the committed board is not the board of before the apply")
	assert_string_ends_with(Recovery.text(_messages, restored, GAME), "Copy it elsewhere first if it holds a change " +
			"that you want to keep; then put back what was there before the apply, as from your version control, or " +
			"from the backup of the files changed by hand that the apply made, or remove it where nothing was, and " +
			"retry it.")
	Disk.write_file(GAME.path_join("boards/empty.json"), by_hand)
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.ROLLED_BACK)
	assert_eq(_state(GAME), before_state())


# A step of the stage that fails, before any file is replaced, refuses the
# apply, and leaves a file that another program changed meanwhile, which the
# stage had moved aside and back, as it is, as any refusal does; and a
# staged file whose place something else took after the file before the
# apply was moved aside rolls the apply back as a file changed during it, as
# does a file put in the place of one that the stage moved aside.
func test_a_failure_before_the_swaps_leaves_a_file_changed_meanwhile():
	var entry := _keep(_target())
	var path := "boards/harbour-intro.json"
	var changed := "{\"changed\": true}".to_utf8_buffer()
	var steps := Steps.new()
	steps.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.MOVE and to == GAME.path_join(".apply/old/storycreep.json"):
			Disk.write_file(GAME.path_join(path), changed)
			return ERR_FILE_CANT_OPEN
		return OK
	var refused := Apply.run(GAME, entry, steps, INDEX)
	assert_eq([refused.ok, refused.error, refused.path], [false, Apply.LOCKED, "storycreep.json"])
	assert_eq(_step(steps, "copy "), -1, "nothing was staged")
	var expected := _hashes(_before)
	expected[path] = Disk.hash_of(changed)
	assert_eq(_state(GAME), expected, "the change is kept, and nothing of the apply is left")
	assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")))
	# The place of a staged file taken, here by the file of before the apply
	# put back, as a sync client puts back a file that it finds gone.
	_write(GAME, _before)
	var taken := [false]
	var swapping := Steps.new()
	swapping.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.MOVE and to == GAME.path_join(path) and not taken[0] \
				and FileAccess.file_exists(GAME.path_join(".apply/new/storycreep.json")):
			taken[0] = true
			Disk.write_file(GAME.path_join(path), _before[path])
		return OK
	var rolled := Apply.run(GAME, entry, swapping, INDEX)
	assert_eq([rolled.ok, rolled.get("error"), rolled.get("cause"), rolled.get("path")],
			[false, Apply.ROLLED_BACK, Apply.EDITED, path])
	assert_eq(_state(GAME), before_state())
	# The place of a file that the stage moved aside taken before it moves it
	# back, as by the same sync client, is a file put there, not one held
	# open: the same file is kept, and its copy removed.
	_write(GAME, _before)
	var restoring := Steps.new()
	restoring.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.MOVE and to == GAME.path_join(path) \
				and FileAccess.file_exists(GAME.path_join(".apply/old").path_join(path)) \
				and not FileAccess.file_exists(GAME.path_join(".apply/new/storycreep.json")):
			Disk.write_file(GAME.path_join(path), _before[path])
		return OK
	var put := Apply.run(GAME, entry, restoring, INDEX)
	assert_eq([put.ok, put.get("error"), put.get("cause"), put.get("path")],
			[false, Apply.ROLLED_BACK, Apply.EDITED, path], str(put))
	assert_eq(_step(restoring, "copy "), -1, "nothing was staged")
	assert_eq(_state(GAME), before_state())


# A swap that fails rolls back the swaps before it, and its own once it
# moved its file aside, and leaves the files of the swaps after it, which
# never started, as a refusal leaves them: one that another program changed
# meanwhile keeps its change, and the apply is rolled back, not blocked. So
# is an apply whose staged file's place something else took where nothing
# was before it, which is left as it is; a staged file that is gone, as one
# that another program removed, names its copy in .apply/new/; and a copy
# that the stage cannot read back, as one that an antivirus holds open, is
# the copy's, not the cache's. The operations, in order: boards/empty.json
# (delete), boards/harbour-intro.json (replace), boards/lighthouse.json
# (add), and storycreep.json (replace).
func test_a_failed_swap_leaves_the_swaps_that_never_started():
	var entry := _keep(_target())
	var changed := "{\"changed\": true}".to_utf8_buffer()
	# The swaps start once the stage copied the manifest, its last file.
	var staged := GAME.path_join(".apply/new/storycreep.json")
	# The board's swap cannot move it aside, once the board that the release
	# removes was swapped, and the manifest, whose swap is last, is changed
	# meanwhile.
	var locked := Steps.new()
	locked.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.MOVE and to == GAME.path_join(".apply/old/boards/harbour-intro.json") \
				and FileAccess.file_exists(staged):
			Disk.write_file(GAME.path_join("storycreep.json"), changed)
			return ERR_FILE_CANT_OPEN
		return OK
	var held := Apply.run(GAME, entry, locked, INDEX)
	assert_eq([held.ok, held.get("error"), held.get("cause"), held.get("path")],
			[false, Apply.ROLLED_BACK, Apply.LOCKED, "boards/harbour-intro.json"], str(held))
	var expected := before_state()
	expected["storycreep.json"] = Disk.hash_of(changed)
	assert_eq(_state(GAME), expected, "the swap before it is rolled back, and the manifest keeps its change")
	# The place of the board that the release adds taken where nothing was.
	_write(GAME, _before)
	var taking := Steps.new()
	taking.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.MOVE and to == GAME.path_join("boards/lighthouse.json") and FileAccess.file_exists(staged):
			Disk.write_file(to, changed)
		return OK
	var taken := Apply.run(GAME, entry, taking, INDEX)
	assert_eq([taken.ok, taken.get("error"), taken.get("cause"), taken.get("path")],
			[false, Apply.ROLLED_BACK, Apply.EDITED, "boards/lighthouse.json"], str(taken))
	expected = before_state()
	expected["boards/lighthouse.json"] = Disk.hash_of(changed)
	assert_eq(_state(GAME), expected, "the swaps are rolled back, and the file put there is left")
	# The staged board removed before it is moved into place.
	_write(GAME, _before)
	var removing := Steps.new()
	removing.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.MOVE and to == GAME.path_join("boards/lighthouse.json") and FileAccess.file_exists(staged):
			DirAccess.remove_absolute(GAME.path_join(".apply/new/boards/lighthouse.json"))
		return OK
	var gone := Apply.run(GAME, entry, removing, INDEX)
	assert_eq([gone.ok, gone.get("error"), gone.get("cause"), gone.get("path")],
			[false, Apply.ROLLED_BACK, Apply.EDITED, ".apply/new/boards/lighthouse.json"], str(gone))
	assert_eq(_state(GAME), before_state())
	assert_eq(Apply.text(_messages, gone, "1.4.0", GAME),
			"Release 1.4.0 was not applied, and the game's files are as they were: " +
			"res://storycreep/test-game/.apply/new/boards/lighthouse.json was changed, moved, removed, or put there " +
			"during the apply by something else, as another program, or another editor that has the project open. " +
			"Apply again.")
	# The staged board made unreadable once it is copied.
	_write(GAME, _before)
	var made := [false]
	var reading := _AfterCopy.new()
	reading.after = func(to: String) -> void:
		if to == GAME.path_join(".apply/new/boards/harbour-intro.json"):
			made[0] = _unreadable(to, true)
	var unread := Apply.run(GAME, entry, reading, INDEX)
	if not made[0]:
		pass_test("no file can be made unreadable here")
		return
	assert_eq([unread.ok, unread.get("error"), unread.get("path")],
			[false, Apply.UNREADABLE, ".apply/new/boards/harbour-intro.json"], str(unread))
	assert_eq(_state(GAME), before_state())
	assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")), ".apply/ is removed")
	assert_eq(Apply.text(_messages, unread, "1.4.0", GAME),
			"Nothing was applied: res://storycreep/test-game/.apply/new/boards/harbour-intro.json could not be read, " +
			"as when another program holds it open. Fix that, and apply again.")


# A file that the stage or a swap moves aside, removed by another program
# since the preflight read it, rolls the apply back as a file changed
# meanwhile, not as one held open; and a link put at a folder above a
# planned path during the apply, here to a folder that holds the same
# files, is never reached through: the apply is rolled back before it moves
# a file below it, and names the link. The operations, in order:
# boards/empty.json (delete), boards/harbour-intro.json (replace),
# boards/lighthouse.json (add), and storycreep.json (replace).
func test_a_file_gone_or_a_link_put_during_the_apply_rolls_it_back():
	var entry := _keep(_target())
	var path := "boards/harbour-intro.json"
	var staged := GAME.path_join(".apply/new/storycreep.json")
	var expected := before_state()
	expected.erase(path)
	# Removed as the stage moves it aside, and as its swap does.
	for swapping in [false, true]:
		_write(GAME, _before)
		var removing := Steps.new()
		removing.fault = func(_i: int, kind: String, to: String) -> int:
			if kind == Steps.MOVE and to == GAME.path_join(".apply/old").path_join(path) \
					and FileAccess.file_exists(staged) == swapping:
				DirAccess.remove_absolute(GAME.path_join(path))
			return OK
		var gone := Apply.run(GAME, entry, removing, INDEX)
		var where := "in the swap" if swapping else "in the stage"
		assert_eq([gone.ok, gone.get("error"), gone.get("cause"), gone.get("path")],
				[false, Apply.ROLLED_BACK, Apply.EDITED, path], where + ": " + str(gone))
		assert_eq(_state(GAME), expected, where + ": the swaps before it are rolled back")
		assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")), where + ": .apply/ is removed")
	# The boards moved away, and a link to them put in their place, as the
	# stage copies the manifest.
	_write(GAME, _before)
	var boards := GAME.path_join("boards")
	var away := OTHER.path_join("boards")
	var held := _state(boards)
	DirAccess.make_dir_recursive_absolute(OTHER)
	var linked := [false]
	var linking := Steps.new()
	linking.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.COPY and to == staged:
			DirAccess.rename_absolute(boards, away)
			linked[0] = _link(away, boards)
		return OK
	var through := Apply.run(GAME, entry, linking, INDEX)
	if not linked[0]:
		if not DirAccess.dir_exists_absolute(boards):
			DirAccess.rename_absolute(away, boards)
		pending("This machine makes no link to a directory.")
		return
	assert_eq([through.ok, through.get("error"), through.get("cause"), through.get("path")],
			[false, Apply.ROLLED_BACK, Apply.EDITED, "boards"], str(through))
	assert_eq(_state(away), held, "nothing is changed through the link")
	assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")), ".apply/ is removed")
	assert_eq(DirAccess.remove_absolute(boards), OK)
	assert_eq(DirAccess.rename_absolute(away, boards), OK)
	assert_eq(_state(GAME), before_state())


# A committed apply whose cleanup failed, finished by a retry once the
# game's files are another release's, as after a checkout of another
# branch, names and records the release of its plan, which it applied, and
# not the one that storycreep.json then holds; and the files that the
# manifest records are what it says the game's files are.
func test_a_committed_apply_records_the_release_of_its_plan():
	var entry := _keep(_target())
	var steps := Steps.new()
	steps.fault = func(_i: int, kind: String, to: String) -> int:
		return ERR_FILE_CANT_WRITE if kind == Steps.REMOVE_TREE and to == GAME.path_join(".apply/old") else OK
	var applied := Apply.run(GAME, entry, steps, INDEX)
	assert_eq([applied.ok, applied.cleanup.get("state")], [true, Recovery.CLEANUP_FAILED])
	assert_string_ends_with(Apply.text(_messages, applied, "1.4.0", GAME), "\nRelease 1.4.0 was applied, but its " +
			"working folder, res://storycreep/test-game/.apply/, could not be removed whole: " +
			"res://storycreep/test-game/.apply/old could not be removed, as when another program holds it open, or " +
			"its folder cannot be written. The game's files are the ones that their storycreep.json records. Retry " +
			"the cleanup before the next apply.")
	# A checkout of a branch whose files are release 1.3.0's.
	for path in _before:
		if not UNMANAGED.has(path):
			Disk.write_file(GAME.path_join(path), _before[path])
	var finished := Recovery.run(GAME, Steps.new(), INDEX)
	assert_eq([finished.state, finished.version, finished.recorded], [Recovery.COMPLETED, "1.4.0", OK])
	assert_eq(Recovery.text(_messages, finished, GAME), "An apply of release 1.4.0 into res://storycreep/test-game/ " +
			"whose files were all written, but which did not end, was finished: the game's files are the ones that " +
			"their storycreep.json records.")
	assert_eq(VersionIndex.read(INDEX).projects[PROJECT].map(func(e): return e.snapshotId), [R140],
			"the release checked out is not recorded as applied")
	assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")))


# A removal of a committed apply's .apply/ that stops at its last files
# leaves the folder's ignore files, the .gitignore last, so that Git never
# sees what is left of it: stopped at the commit marker, it leaves the marker
# and both, and stopped at the .gitignore, nothing but it; the next recovery
# finishes either. A file in a folder of .apply/ that no apply makes, which
# a removal never removes, is named, and kept.
func test_a_removal_of_a_committed_apply_removes_its_ignore_files_last():
	var target := _target()
	var entry := _keep(target)
	for stop in [Recovery.COMMITTED, Recovery.GITIGNORE]:
		_write(GAME, _before)
		var steps := Steps.new()
		steps.fault = func(_i: int, kind: String, to: String) -> int:
			return ERR_FILE_CANT_WRITE if kind == Steps.REMOVE and to == GAME.path_join(stop) else OK
		var applied := Apply.run(GAME, entry, steps, INDEX)
		assert_eq([applied.ok, applied.cleanup.get("state"), applied.cleanup.get("path")],
				[true, Recovery.CLEANUP_FAILED, stop])
		var left := Array(Disk.files_under(GAME.path_join(".apply")))
		left.sort()
		assert_eq(left, [".gdignore", ".gitignore", "committed"] if stop == Recovery.COMMITTED else [".gitignore"],
				stop + " is left, with the ignore files")
		var finished := Recovery.run(GAME, Steps.new(), INDEX)
		assert_eq(finished.state, Recovery.COMPLETED if stop == Recovery.COMMITTED else Recovery.DISCARDED, stop)
		assert_eq(_state(GAME), _after(target), stop)
	_write(GAME, _before)
	var stray := Steps.new()
	stray.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.WRITE and to == GAME.path_join(Recovery.COMMITTED):
			Disk.write_file(GAME.path_join(".apply/tmp/notes.txt"), "mine\n".to_utf8_buffer())
		return OK
	var kept := Apply.run(GAME, entry, stray, INDEX)
	assert_eq([kept.ok, kept.cleanup.get("state"), kept.cleanup.get("path")],
			[true, Recovery.CLEANUP_FAILED, ".apply/tmp/notes.txt"])
	assert_string_contains(Apply.text(_messages, kept, "1.4.0", GAME),
			"res://storycreep/test-game/.apply/tmp/notes.txt could not be removed")
	assert_true(FileAccess.file_exists(GAME.path_join(".apply/tmp/notes.txt")), "the file is kept")
	DirAccess.remove_absolute(GAME.path_join(".apply/tmp/notes.txt"))
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.DISCARDED)
	assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")))
	assert_eq(_state(GAME), _after(target))


# A file that another program changes after the preflight read it, as a
# sync client or an editor that saves it while the apply stages, is never
# removed with .apply/old/, whether the apply replaces it or removes it: its
# swap finds the file moved aside not the one that the plan records, moves
# it back, and rolls the apply back, which leaves the change in place.
func test_a_file_changed_during_the_apply_is_never_removed():
	var entry := _keep(_target())
	var before := _state(GAME)
	for path in ["boards/harbour-intro.json", "boards/empty.json"]:
		_write(GAME, _before)
		var changed := "{\"changed\": true}".to_utf8_buffer()
		var steps := Steps.new()
		steps.fault = func(_i: int, kind: String, to: String) -> int:
			if kind == Steps.MOVE and to == GAME.path_join(".apply/old/" + path) \
					and FileAccess.file_exists(GAME.path_join(".apply/new/storycreep.json")):
				Disk.write_file(GAME.path_join(path), changed)
			return OK
		var result := Apply.run(GAME, entry, steps, INDEX)
		assert_eq([result.ok, result.get("error"), result.get("cause"), result.get("path")],
				[false, Apply.ROLLED_BACK, Apply.EDITED, path])
		assert_eq(_step(steps, "write %s/.apply/committed" % GAME), -1, "the apply did not commit")
		var expected := before.duplicate()
		expected[path] = Disk.hash_of(changed)
		assert_eq(_state(GAME), expected, path + " keeps its change, and the other files are as they were")
	assert_false(VersionIndex.read(INDEX).projects.has(PROJECT), "no apply recorded the release")


# After a power loss, writes may reach the disk out of order: recovery does
# what the files allow, and a result that is not consistent is detected by
# the check of Validate, the manifest's hashes against the files, and
# blocks until the files are repaired: here a commit marker that reached the
# disk before a staged file's bytes, and a swap that reached it while its
# plan did not.
#
# Verifies: FR-GODOT-03/AC1
func test_an_inconsistent_result_after_a_power_loss_blocks_until_repaired():
	var target := _target()
	var entry := _keep(target)
	var steps := Steps.new()
	assert_true(Apply.run(GAME, entry, steps, INDEX).ok)
	var commit := _step(steps, "write %s/.apply/committed" % GAME)
	_write(GAME, _before)
	Apply.run(GAME, entry, _at(commit + 1, Steps.KILL), INDEX)
	Disk.write_file(GAME.path_join("boards/lighthouse.json"), PackedByteArray())
	assert_eq(Recovery.consistent(GAME), {"ok": false, "path": "boards/lighthouse.json"})
	var lost := Recovery.run(GAME, Steps.new(), INDEX)
	assert_eq([lost.state, lost.reason, lost.path], [Recovery.BLOCKED, Recovery.INCONSISTENT, "boards/lighthouse.json"])
	assert_true(FileAccess.file_exists(GAME.path_join(".apply/committed")), "the blocking state is kept")
	Disk.write_file(GAME.path_join("boards/lighthouse.json"), target["boards/lighthouse.json"])
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.COMPLETED, "the repaired files complete it")
	assert_eq(_state(GAME), _after(target))
	# A manifest cut short, which is not one, is named so.
	_write(GAME, _before)
	Apply.run(GAME, entry, _at(commit + 1, Steps.KILL), INDEX)
	var manifest: PackedByteArray = target["storycreep.json"]
	Disk.write_file(GAME.path_join("storycreep.json"), manifest.slice(0, manifest.size() >> 1))
	var cut := Recovery.run(GAME, Steps.new(), INDEX)
	assert_eq([cut.state, cut.reason, cut.path], [Recovery.BLOCKED, Recovery.INCONSISTENT, "storycreep.json"])
	assert_string_contains(Recovery.text(_messages, cut, GAME), "did not end, and its recovery stopped without " +
			"deleting anything: res://storycreep/test-game/storycreep.json is missing, or is not a manifest that the " +
			"addon can read, as one cut short. Apply stays disabled until the recovery ends. Fix that, and retry it; " +
			"or restore res://storycreep/test-game/ from your version control, and retry it.")
	Disk.write_file(GAME.path_join("storycreep.json"), manifest)
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.COMPLETED)
	assert_eq(_state(GAME), _after(target))
	# The plan lost, a swap kept.
	var swapped := _step(steps, "move %s/.apply/new/boards/harbour-intro.json" % GAME) + 1
	_write(GAME, _before)
	Apply.run(GAME, entry, _at(swapped, Steps.KILL), INDEX)
	DirAccess.remove_absolute(GAME.path_join(ApplyPlan.PATH))
	var unplanned := Recovery.run(GAME, Steps.new(), INDEX)
	assert_eq([unplanned.state, unplanned.reason, unplanned.path],
			[Recovery.BLOCKED, Recovery.EDITED, "boards/harbour-intro.json"])
	assert_false(Recovery.consistent(GAME).ok)
	for path in _before:
		if not UNMANAGED.has(path):
			Disk.write_file(GAME.path_join(path), _before[path])
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.DISCARDED)
	assert_eq(_state(GAME), before_state())


# The plan is trusted whole or not at all: one damaged or cut short is read
# as missing, whose apply moved no file, and is discarded; one whose
# checksum matches but that is not of the plan's format, which no apply
# writes, blocks.
func test_a_plan_is_trusted_only_whole():
	var ops := [{"op": ApplyPlan.DELETE, "path": "boards/a.json", "old": Disk.hash_of("a".to_utf8_buffer()), "new": ""},
		{"op": ApplyPlan.ADD, "path": "boards/b.json", "old": "", "new": Disk.hash_of("b".to_utf8_buffer())},
		{"op": ApplyPlan.REPLACE, "path": "storycreep.json", "old": Disk.hash_of("c".to_utf8_buffer()),
			"new": Disk.hash_of("d".to_utf8_buffer())}]
	var target := {"project_id": PROJECT, "snapshot_id": R140, "version": "1.4.0", "schema_version": 1}
	var path := ROOT.path_join("plan.json")
	var bytes := ApplyPlan.encode(target, ops)
	Disk.write_file(path, bytes)
	assert_eq(ApplyPlan.read(path), {"state": "ok", "operations": ops, "target": target})
	Disk.write_file(path, bytes.slice(0, bytes.size() - 9))
	assert_eq(ApplyPlan.read(path).state, ApplyPlan.DAMAGED, "a plan cut short")
	var flipped := bytes.duplicate()
	flipped[bytes.size() - 20] = flipped[bytes.size() - 20] ^ 1
	Disk.write_file(path, flipped)
	assert_eq(ApplyPlan.read(path).state, ApplyPlan.DAMAGED, "a plan damaged")
	assert_eq(ApplyPlan.read(ROOT.path_join("none.json")).state, ApplyPlan.MISSING)
	ops[0].path = "../x.gd"
	Disk.write_file(path, ApplyPlan.encode(target, ops))
	assert_eq(ApplyPlan.read(path).state, ApplyPlan.INVALID, "a path that the rules refuse")
	# An apply stopped as it moves its first file, its plan then damaged.
	var entry := _keep(_target())
	var steps := Steps.new()
	assert_true(Apply.run(GAME, entry, steps, INDEX).ok)
	_write(GAME, _before)
	Apply.run(GAME, entry, _at(_step(steps, "move "), Steps.KILL), INDEX)
	Disk.write_file(GAME.path_join(ApplyPlan.PATH), "{\"checksum\": \"sha256:00\", \"plan\": \"{}\"}".to_utf8_buffer())
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.DISCARDED)
	assert_eq(_state(GAME), before_state())
	_write(GAME, _before)
	Apply.run(GAME, entry, _at(_step(steps, "move "), Steps.KILL), INDEX)
	Disk.write_file(GAME.path_join(ApplyPlan.PATH), ApplyPlan.encode(target, ops))
	var odd := Recovery.run(GAME, Steps.new(), INDEX)
	assert_eq([odd.state, odd.reason, odd.path], [Recovery.BLOCKED, Recovery.UNEXPECTED, ApplyPlan.PATH])
	# Version control ignores .apply/, so restoring the files would change
	# nothing: the recovery says to remove what it does not know, which ends
	# it.
	assert_eq(Recovery.text(_messages, odd, GAME),
			"An apply into res://storycreep/test-game/ did not end, and its recovery stopped without deleting " +
			"anything: res://storycreep/test-game/.apply/plan.json is not something that an apply writes. Apply " +
			"stays disabled until the recovery ends. Remove it, and retry it.")
	DirAccess.remove_absolute(GAME.path_join(ApplyPlan.PATH))
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.DISCARDED)
	assert_eq(_state(GAME), before_state())


# A removal of .apply/ that stops part of the way, as on a staged file that
# another program holds open, leaves the plan, and the folder's ignore files,
# so that Git and Godot never see the staged files: the next recovery rolls
# the apply back again, and a file that the developer changed before the
# apply, which the check of the manifest's hashes of a recovery without its
# plan refuses, blocks nothing.
func test_a_removal_of_the_apply_that_stops_keeps_its_plan():
	_before["boards/keepers-gate.json"] = _before["boards/keepers-gate.json"] + " ".to_utf8_buffer()
	_write(GAME, _before)
	var before := _state(GAME)
	var entry := _keep(_target())
	var steps := Steps.new()
	steps.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.MOVE and to.ends_with("/.apply/old/storycreep.json") \
				and FileAccess.file_exists(GAME.path_join(".apply/new/storycreep.json")):
			return ERR_FILE_CANT_OPEN
		return ERR_FILE_CANT_WRITE if kind == Steps.REMOVE_TREE and to == GAME.path_join(".apply/new") else OK
	var result := Apply.run(GAME, entry, steps, INDEX)
	assert_eq([result.ok, result.error, result.path], [false, Apply.INCOMPLETE, ".apply/new"])
	assert_gt(_step(steps, "move %s/.apply/new/boards/harbour-intro.json" % GAME), 0, "files were swapped")
	for kept in [ApplyPlan.PATH, ".apply/.gitignore", ".apply/.gdignore", ".apply/new/storycreep.json"]:
		assert_true(FileAccess.file_exists(GAME.path_join(kept)), kept + " is kept")
	assert_eq(Recovery.consistent(GAME), {"ok": false, "path": "boards/keepers-gate.json"},
			"the board changed by hand is not the file that the manifest records")
	var retried := Recovery.run(GAME, Steps.new(), INDEX)
	assert_eq(retried.state, Recovery.ROLLED_BACK, str(retried))
	assert_eq(_state(GAME), before)


# A file that the apply moves aside that is read-only, as one that the
# game's version control has not opened for editing, which Windows lets the
# apply move aside but never remove, refuses the apply before anything is
# written, and names the file.
#
# Verifies: FR-GODOT-03/AC1
func test_a_read_only_file_refuses_the_apply():
	var entry := _keep(_target())
	var path := GAME.path_join("boards/harbour-intro.json")
	if FileAccess.set_read_only_attribute(path, true) != OK:
		pass_test("files have no read-only attribute here")
		return
	var before := _state(GAME)
	var steps := Steps.new()
	var refused := Apply.run(GAME, entry, steps, INDEX)
	FileAccess.set_read_only_attribute(path, false)
	assert_eq([refused.ok, refused.error, refused.path], [false, Apply.READ_ONLY, "boards/harbour-intro.json"])
	assert_eq(steps.count, 0, "nothing was written")
	assert_eq(_state(GAME), before)
	assert_eq(Apply.text(_messages, refused, "1.4.0", GAME),
			"Nothing was applied: res://storycreep/test-game/boards/harbour-intro.json is read-only, which release " +
			"1.4.0 replaces or removes, as when your version control has not opened it for editing. Make it " +
			"writable, and apply again.")
	assert_true(Apply.run(GAME, entry, Steps.new(), INDEX).ok, "the file made writable is applied over")


# A folder where the apply writes a file refuses the apply before anything
# is written, and names it.
func test_a_folder_in_the_way_refuses_the_apply():
	var entry := _keep(_target())
	DirAccess.make_dir_recursive_absolute(GAME.path_join("boards/lighthouse.json"))
	var before := _state(GAME)
	var steps := Steps.new()
	var refused := Apply.run(GAME, entry, steps, INDEX)
	assert_eq([refused.ok, refused.error, refused.path], [false, Apply.NOT_FILE, "boards/lighthouse.json"])
	assert_eq(steps.count, 0, "nothing was written")
	assert_eq(_state(GAME), before)
	assert_eq(Apply.text(_messages, refused, "1.4.0", GAME),
			"Nothing was applied: res://storycreep/test-game/boards/lighthouse.json is a folder or a link, or a " +
			"folder above it is a link or a file, at a path of release 1.4.0, or of a file that it removes. Move that " +
			"out of the way, and apply again.")
	DirAccess.remove_absolute(GAME.path_join("boards/lighthouse.json"))
	assert_true(Apply.run(GAME, entry, Steps.new(), INDEX).ok, "the folder moved out of the way is applied over")


# A file of the release that the cache no longer holds as the apply stages
# it, as when another checkout of the game cleared the cache that they
# share, refuses the apply as a release that is not the one reviewed.
func test_a_release_gone_from_the_cache_refuses_the_apply():
	var entry := _keep(_target())
	var before := _state(GAME)
	DirAccess.remove_absolute(String(entry.path).path_join("boards/lighthouse.json"))
	var refused := Apply.run(GAME, entry, Steps.new(), INDEX)
	assert_eq([refused.ok, refused.error, refused.path], [false, Apply.TARGET_CHANGED, "boards/lighthouse.json"])
	assert_eq(_state(GAME), before)
	assert_eq(Apply.text(_messages, refused, "1.4.0", GAME),
			"Nothing was applied: the cache no longer holds release 1.4.0 as it was reviewed, as when another " +
			"checkout of the game cleared it. Review the changes again.")


# A file at a planned path that is there but cannot be read, as one that
# another program holds locked, is a step that failed, which a retry reads
# again, and not a file edited during the apply.
func test_a_file_that_cannot_be_read_blocks_as_a_step_that_failed():
	var entry := _keep(_target())
	var steps := Steps.new()
	assert_true(Apply.run(GAME, entry, steps, INDEX).ok)
	_write(GAME, _before)
	# Stopped as the manifest is moved aside, every board swapped.
	Apply.run(GAME, entry, _at(_step(steps, "move %s/.apply/new/boards/lighthouse.json" % GAME) + 1, Steps.KILL),
			INDEX)
	var path := GAME.path_join("boards/harbour-intro.json")
	if not _unreadable(path, true):
		_unreadable(path, false)
		pass_test("no file can be made unreadable here")
		return
	var blocked := Recovery.run(GAME, Steps.new(), INDEX)
	_unreadable(path, false)
	assert_eq([blocked.state, blocked.reason, blocked.path],
			[Recovery.BLOCKED, Recovery.FAILED, "boards/harbour-intro.json"])
	assert_eq(Recovery.text(_messages, blocked, GAME),
			"An apply of release 1.4.0 into res://storycreep/test-game/ did not end, and its recovery stopped " +
			"without deleting anything: res://storycreep/test-game/boards/harbour-intro.json could not be read, " +
			"moved, or removed, as when another program holds it open, or its folder cannot be written. Apply stays " +
			"disabled until the recovery ends. Fix that, and retry it.")
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.ROLLED_BACK, "a retry reads it again")
	assert_eq(_state(GAME), before_state())


# A file that another program changes during the apply, which its swap moved
# aside, and that the process stopped before it was moved back, is in
# .apply/old/ with that change, and is not the file that the plan records:
# it stays, whether the file before the apply is in its place or not, and
# the recovery blocks, and says to move it out of .apply/ and keep it, which,
# with the game's files restored, ends it, the change kept.
func test_a_changed_file_left_in_the_apply_is_kept():
	var entry := _keep(_target())
	var path := "boards/harbour-intro.json"
	var copy := GAME.path_join(".apply/old/" + path)
	var changed := "{\"changed\": true}".to_utf8_buffer()
	var aside := [false]
	var steps := Steps.new()
	steps.fault = func(_i: int, kind: String, to: String) -> int:
		if kind != Steps.MOVE or not FileAccess.file_exists(GAME.path_join(".apply/new/storycreep.json")):
			return OK
		if to == copy:
			Disk.write_file(GAME.path_join(path), changed)
			aside[0] = true
			return OK
		# The process stops as the swap moves the changed file back.
		return Steps.KILL if aside[0] and to == GAME.path_join(path) else OK
	var stopped := Apply.run(GAME, entry, steps, INDEX)
	assert_eq([stopped.error, stopped.recovery.reason], [Apply.INCOMPLETE, Recovery.DAMAGED])
	assert_eq(Disk.hash_of_file(copy), Disk.hash_of(changed), "the change is in .apply/old/")
	var held := _state(GAME)
	var damaged := Recovery.run(GAME, Steps.new(), INDEX)
	assert_eq([damaged.state, damaged.reason, damaged.path], [Recovery.BLOCKED, Recovery.DAMAGED, ".apply/old/" + path])
	assert_eq(_state(GAME), held, "nothing is deleted")
	assert_eq(Recovery.text(_messages, damaged, GAME),
			"An apply of release 1.4.0 into res://storycreep/test-game/ did not end, and its recovery stopped " +
			"without deleting anything: the file that the apply had moved aside to " +
			"res://storycreep/test-game/.apply/old/boards/harbour-intro.json is not the one that it had read " +
			"before it moved it, as when it was changed during the apply, and holds that change. Apply stays " +
			"disabled until the recovery ends. Move it out of res://storycreep/test-game/.apply/, and keep it if you " +
			"want that change; then make sure that res://storycreep/test-game/boards/harbour-intro.json is the file " +
			"that was there before the apply, as from your version control, or from the backup of the files changed " +
			"by hand that the apply made, and retry it.")
	# The files before the apply put back, as from version control, which
	# ignores .apply/.
	for file in _before:
		if not UNMANAGED.has(file):
			Disk.write_file(GAME.path_join(file), _before[file])
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).reason, Recovery.DAMAGED, "the copy is not the file restored")
	assert_eq(Disk.hash_of_file(copy), Disk.hash_of(changed), "nothing is deleted")
	# The copy moved out of .apply/, as the dock says, keeps the change.
	var kept := ROOT.path_join("kept.json")
	assert_eq(Disk.copy_file(copy, kept), OK)
	DirAccess.remove_absolute(copy)
	# A file that macOS's Finder leaves in a folder that it opens, and hides,
	# is one that the recovery says that a file manager may not show.
	var hidden := GAME.path_join(".apply/old/boards/.DS_Store")
	Disk.write_file(hidden, PackedByteArray([0]))
	var stray := Recovery.run(GAME, Steps.new(), INDEX)
	assert_eq([stray.state, stray.reason, stray.path],
			[Recovery.BLOCKED, Recovery.UNEXPECTED, ".apply/old/boards/.DS_Store"])
	assert_string_ends_with(Recovery.text(_messages, stray, GAME), "res://storycreep/test-game/.apply/old/boards/" +
			".DS_Store is not something that an apply writes. Apply stays disabled until the recovery ends. Remove " +
			"it, though your file manager may not show it, as its name starts with a dot, and retry it.")
	assert_true(FileAccess.file_exists(hidden), "nothing is deleted")
	DirAccess.remove_absolute(hidden)
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.ROLLED_BACK)
	assert_eq(_state(GAME), before_state())
	assert_eq(Disk.hash_of_file(kept), Disk.hash_of(changed), "the change is kept")


# A file that cannot be read once the swap moved it aside, as one that an
# antivirus opens as it is moved, is moved back, and the apply rolled back as
# one that a file held open stopped, not as one that was changed.
func test_a_file_that_cannot_be_read_once_moved_aside_is_held_open():
	var entry := _keep(_target())
	var before := _state(GAME)
	var path := "boards/harbour-intro.json"
	var made := [false]
	var steps := Steps.new()
	steps.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.MOVE and to == GAME.path_join(".apply/old/" + path) and not made[0] \
				and FileAccess.file_exists(GAME.path_join(".apply/new/storycreep.json")):
			made[0] = _unreadable(GAME.path_join(path), true)
		return OK
	var result := Apply.run(GAME, entry, steps, INDEX)
	_unreadable(GAME.path_join(path), false)
	if not made[0]:
		pass_test("no file can be made unreadable here")
		return
	assert_eq([result.ok, result.get("error"), result.get("cause"), result.get("path")],
			[false, Apply.ROLLED_BACK, Apply.LOCKED, path])
	assert_eq(_state(GAME), before, "the files are as they were")


# A link at a folder above a planned path, in the game or in .apply/old/, or
# at .apply/old/ itself, as one that a restore from version control or a
# file manager made while the recovery was blocked, which no apply makes, is
# never reached through: the recovery blocks, and changes nothing of what
# the link points to, with its plan, and, where a copy in .apply/old/ is
# below the link, without it, whose recovery follows no link below
# .apply/old/.
func test_the_recovery_never_reaches_through_a_link():
	var entry := _keep(_target())
	var steps := Steps.new()
	assert_true(Apply.run(GAME, entry, steps, INDEX).ok)
	_write(GAME, _before)
	# Stopped as the manifest is moved aside, every board swapped.
	Apply.run(GAME, entry, _at(_step(steps, "move %s/.apply/new/boards/lighthouse.json" % GAME) + 1, Steps.KILL),
			INDEX)
	var plan := FileAccess.get_file_as_bytes(GAME.path_join(ApplyPlan.PATH))
	# The folder made a link, why the recovery blocks with its plan, and
	# without it, or "" where it is not run without its plan: it names the
	# link, not a file below it.
	var cases := [["boards", Recovery.EDITED, "boards", "boards"],
		[".apply/old/boards", Recovery.UNEXPECTED, ".apply/old/boards", ""],
		[".apply/old", Recovery.UNEXPECTED, ".apply/old", ".apply/old"]]
	DirAccess.make_dir_recursive_absolute(OTHER)
	for c in cases:
		var at := GAME.path_join(c[0])
		var away := OTHER.path_join(String(c[0]).replace("/", "-"))
		assert_eq(DirAccess.rename_absolute(at, away), OK)
		if not _link(away, at):
			DirAccess.rename_absolute(away, at)
			pending("This machine makes no link to a directory.")
			return
		var held := _state(OTHER)
		var planned := Recovery.run(GAME, Steps.new(), INDEX)
		assert_eq([planned.state, planned.reason, planned.path], [Recovery.BLOCKED, c[1], c[2]], c[0] + ", planned")
		assert_eq(_state(OTHER), held, c[0] + ": nothing is changed through the link, with the plan")
		if c[3] != "":
			DirAccess.remove_absolute(GAME.path_join(ApplyPlan.PATH))
			var unplanned := Recovery.run(GAME, Steps.new(), INDEX)
			assert_eq([unplanned.state, unplanned.reason, unplanned.path], [Recovery.BLOCKED, c[1], c[3]],
					c[0] + ", without the plan")
			assert_eq(_state(OTHER), held, c[0] + ": nothing is changed through the link, without the plan")
			Disk.write_file(GAME.path_join(ApplyPlan.PATH), plan)
		assert_eq(DirAccess.remove_absolute(at), OK)
		assert_eq(DirAccess.rename_absolute(away, at), OK)
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.ROLLED_BACK)
	assert_eq(_state(GAME), before_state())


# A recovery that another editor of the checkout runs while an apply is not
# done, which takes .apply/ for an apply that stopped, has the apply commit
# over nothing that it undid, and removes no file that the apply moved
# aside: a swap undone before the commit point rolls the apply back, as a
# plan removed before it does, and a removal of .apply/ before the commit
# point leaves a file that the apply moved aside meanwhile, in .apply/old/
# or as the folder itself is removed, and blocks. Of two applies that start
# at once, one alone goes on.
func test_a_recovery_in_another_editor_never_undoes_an_apply_unseen():
	var entry := _keep(_target())
	var before := _state(GAME)
	# The board's swap undone, as such a recovery undoes it, as the apply
	# moves the manifest, its last, into place.
	var steps := Steps.new()
	steps.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.MOVE and to == GAME.path_join("storycreep.json") \
				and FileAccess.file_exists(GAME.path_join(".apply/new/storycreep.json")):
			DirAccess.remove_absolute(GAME.path_join("boards/harbour-intro.json"))
			DirAccess.rename_absolute(GAME.path_join(".apply/old/boards/harbour-intro.json"),
					GAME.path_join("boards/harbour-intro.json"))
		return OK
	var undone := Apply.run(GAME, entry, steps, INDEX)
	assert_eq([undone.ok, undone.get("error"), undone.get("cause"), undone.get("path")],
			[false, Apply.ROLLED_BACK, Apply.EDITED, "boards/harbour-intro.json"])
	assert_eq(_step(steps, "write %s/.apply/committed" % GAME), -1, "the apply did not commit")
	assert_eq(_state(GAME), before)
	assert_false(VersionIndex.read(INDEX).projects.has(PROJECT), "nor recorded the release")
	assert_eq(Apply.text(_messages, undone, "1.4.0", GAME),
			"Release 1.4.0 was not applied, and the game's files are as they were: " +
			"res://storycreep/test-game/boards/harbour-intro.json was changed, moved, removed, or put there during the " +
			"apply by something else, as another program, or another editor that has the project open. Apply again.")
	# A recovery of an apply that it finds stopped as it staged, which moved
	# nothing, as the apply, still running, moves a board aside for its check
	# of locks.
	var staging := Steps.new()
	staging.fault = func(_i: int, kind: String, _to: String) -> int: return Steps.KILL if kind == Steps.COPY else OK
	Apply.run(GAME, entry, staging, INDEX)
	var board := GAME.path_join("boards/harbour-intro.json")
	var aside := GAME.path_join(".apply/old/boards/harbour-intro.json")
	var recovery := Steps.new()
	recovery.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.REMOVE_FOLDERS and to == GAME.path_join(".apply/old"):
			DirAccess.rename_absolute(board, aside)
		return OK
	var blocked := Recovery.run(GAME, recovery, INDEX)
	assert_eq([blocked.state, blocked.reason, blocked.path], [Recovery.BLOCKED, Recovery.FAILED, ".apply/old"])
	assert_true(FileAccess.file_exists(aside), "the file moved aside is not removed")
	assert_true(FileAccess.file_exists(GAME.path_join(ApplyPlan.PATH)), "nor the plan")
	# The apply moves it back.
	DirAccess.rename_absolute(aside, board)
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.ROLLED_BACK)
	assert_eq(_state(GAME), before)
	# Nor does the removal of .apply/ itself, which ends that removal: a
	# board moved aside as the folder is removed stays, and blocks, and the
	# next recovery moves it back.
	var staged := Steps.new()
	staged.fault = func(_i: int, kind: String, _to: String) -> int: return Steps.KILL if kind == Steps.COPY else OK
	Apply.run(GAME, entry, staged, INDEX)
	assert_true(FileAccess.file_exists(GAME.path_join(ApplyPlan.PATH)), "an apply was stopped as it staged")
	var last := Steps.new()
	last.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.REMOVE_FOLDERS and to == GAME.path_join(".apply"):
			DirAccess.make_dir_recursive_absolute(aside.get_base_dir())
			DirAccess.rename_absolute(board, aside)
		return OK
	var kept := Recovery.run(GAME, last, INDEX)
	assert_eq([kept.state, kept.reason, kept.path],
			[Recovery.BLOCKED, Recovery.FAILED, ".apply/old/boards/harbour-intro.json"], "the file left is named")
	assert_true(FileAccess.file_exists(aside), "the file moved aside is not removed")
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.DISCARDED)
	assert_eq(_state(GAME), before)
	# A plan removed after the swaps were checked, as such a recovery removes
	# it once it has undone them, keeps the apply from its commit point.
	var unplanned := Steps.new()
	unplanned.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.MOVE and to == GAME.path_join("storycreep.json") \
				and FileAccess.file_exists(GAME.path_join(".apply/new/storycreep.json")):
			DirAccess.remove_absolute(GAME.path_join(ApplyPlan.PATH))
		return OK
	var gone := Apply.run(GAME, entry, unplanned, INDEX)
	assert_eq([gone.ok, gone.get("error"), gone.get("cause"), gone.get("path")],
			[false, Apply.ROLLED_BACK, Apply.EDITED, ApplyPlan.PATH])
	assert_eq(_step(unplanned, "write %s/.apply/committed" % GAME), -1, "the apply did not commit")
	assert_eq(_state(GAME), before)
	assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")))
	# Two applies that start at once, as in two editors of the checkout: the
	# one that makes .apply/ second is refused, and leaves it to the first.
	var second := Steps.new()
	second.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.MAKE_DIR and to == GAME.path_join(".apply"):
			Disk.write_file(GAME.path_join(ApplyPlan.PATH), "the first's".to_utf8_buffer())
		return OK
	var refused := Apply.run(GAME, entry, second, INDEX)
	assert_eq([refused.ok, refused.error, refused.path], [false, Apply.IN_PROGRESS, ".apply"])
	assert_eq(second.log.size(), 1, "it wrote nothing")
	assert_eq(FileAccess.get_file_as_string(GAME.path_join(ApplyPlan.PATH)), "the first's", "nor removed the first's")
	Disk.remove_tree(GAME.path_join(".apply"))
	assert_false(VersionIndex.read(INDEX).projects.has(PROJECT), "no apply recorded the release")


# A commit marker or a plan that is there but cannot be read, as one that
# another program holds locked, is never taken for one that is not there:
# the apply whose marker it is completes, and never rolls back; and one
# whose plan cannot be read blocks, as a step that failed, which a retry
# reads again.
func test_a_marker_or_a_plan_that_cannot_be_read_is_there():
	var target := _target()
	var entry := _keep(target)
	var steps := Steps.new()
	assert_true(Apply.run(GAME, entry, steps, INDEX).ok)
	var commit := _step(steps, "write %s/.apply/committed" % GAME)
	_write(GAME, _before)
	Apply.run(GAME, entry, _at(commit + 1, Steps.KILL), INDEX)
	var marker := GAME.path_join(Recovery.COMMITTED)
	if not _unreadable(marker, true):
		_unreadable(marker, false)
		pass_test("no file can be made unreadable here")
		return
	var completed := Recovery.run(GAME, Steps.new(), INDEX)
	if FileAccess.file_exists(marker) or Disk.file_exists(marker):
		_unreadable(marker, false)
	assert_eq(completed.state, Recovery.COMPLETED, str(completed))
	assert_eq(_state(GAME), _after(target))
	# A plan that cannot be read, of an apply stopped as it staged.
	_write(GAME, _before)
	Apply.run(GAME, entry, _at(_step(steps, "copy "), Steps.KILL), INDEX)
	var plan := GAME.path_join(ApplyPlan.PATH)
	_unreadable(plan, true)
	var blocked := Recovery.run(GAME, Steps.new(), INDEX)
	_unreadable(plan, false)
	assert_eq([blocked.state, blocked.reason, blocked.path], [Recovery.BLOCKED, Recovery.FAILED, ApplyPlan.PATH])
	assert_true(FileAccess.file_exists(plan), "nothing is deleted")
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.ROLLED_BACK, "a retry reads it again")
	assert_eq(_state(GAME), before_state())


# The version index never loses its history: a record appends its line, and
# never writes over the lines before it; a line cut short, as by the
# editor's process stopping, is passed over, and the next record starts a
# line of its own; a release that is its project's last entry, at the same
# version of the published format, is not recorded again; and an index that
# cannot be read fails the record, which writes nothing, and which the apply
# names, at its path.
func test_the_version_index_keeps_its_history():
	var other := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWQ"
	assert_eq(VersionIndex.record(PROJECT, R130, "1.3.0", 1, INDEX, 0.0), OK)
	assert_eq(VersionIndex.record(PROJECT, R130, "1.3.0", 1, INDEX, 30.0), OK)
	assert_eq(VersionIndex.read(INDEX).projects[PROJECT].size(), 1, "the project's last entry is not recorded again")
	assert_eq(VersionIndex.record(other, R140, "1.4.0", 1, INDEX, 40.0), OK)
	# A record that the editor's process stopped part of the way.
	var f := FileAccess.open(INDEX, FileAccess.READ_WRITE)
	f.seek_end()
	f.store_buffer('{"projectId": "'.to_utf8_buffer())
	f = null
	assert_eq(VersionIndex.record(PROJECT, R140, "1.4.0", 1, INDEX, 60.0), OK)
	var index := VersionIndex.read(INDEX)
	assert_eq(index.projects[PROJECT].map(func(e): return e.snapshotId), [R130, R140])
	assert_eq(index.projects[other].map(func(e): return e.snapshotId), [R140])
	assert_eq(index.projects[PROJECT][1], {"snapshotId": R140, "version": "1.4.0", "schemaVersion": 1,
		"appliedAt": "1970-01-01T00:01:00Z"})
	assert_eq(FileAccess.get_file_as_string(INDEX).split("\n").size(), 5,
			"four lines, the one cut short among them, each ended")
	assert_eq(Array(DirAccess.get_files_at(ROOT)), ["index.jsonl"], "a record writes nothing beside the index")
	if _unreadable(INDEX, true):
		var unread := VersionIndex.record(PROJECT, R130, "1.3.0", 1, INDEX, 240.0)
		_unreadable(INDEX, false)
		assert_eq(unread, ERR_FILE_CANT_READ, "an index that cannot be read is not written")
	else:
		_unreadable(INDEX, false)
	assert_eq(VersionIndex.read(INDEX).projects[PROJECT].size(), 2, "the history is kept")
	# The last release applied again at another version of the published
	# format is recorded, once.
	for i in 2:
		assert_eq(VersionIndex.record(PROJECT, R140, "1.4.0", 2, INDEX, 300.0), OK)
	assert_eq(VersionIndex.read(INDEX).projects[PROJECT].map(func(e): return [e.snapshotId, e.schemaVersion]),
			[[R130, 1], [R140, 1], [R140, 2]])
	var unrecorded :={"ok": true, "written": 3, "removed": 1, "recorded": ERR_FILE_CANT_READ, "cleanup": {}}
	assert_string_ends_with(Apply.text(_messages, unrecorded, "1.4.0", GAME, INDEX),
			"\nThe history of the releases applied, at " + ProjectSettings.globalize_path(INDEX) +
			", could not be written.")


# The zip that the server exports of a release, which the web app
# downloads, holds byte for byte the files that the addon applies of it, at
# that version of the published format: the export of the published
# format's fixture project, as the server writes it (testdata/export), kept
# in the cache and applied into a game that holds no files yet, leaves the
# game's files its members.
#
# Verifies: FR-SNAP-02/AC1
func test_the_servers_export_is_applied_byte_for_byte():
	var zip := FileAccess.get_file_as_bytes(ProjectSettings.globalize_path("res://").path_join(EXPORT_ZIP)
			.simplify_path())
	assert_gt(zip.size(), 0, "the server's export is there")
	var members := _members(zip)
	if not members.has("storycreep.json"):
		fail_test("the server's export holds no manifest")
		return
	var manifest := Archives.manifest_of(members["storycreep.json"])
	var entry: Dictionary = SnapshotCache.new(CACHE).keep(String(manifest.project.id), String(manifest.snapshot.id),
			int(manifest.schemaVersion), zip)
	assert_true(entry.ok, str(entry))
	Disk.remove_tree(GAME)
	var result := Apply.run(GAME, entry, Steps.new(), INDEX)
	assert_eq([result.ok, result.written, result.removed], [true, members.size(), 0])
	var applied := {}
	for path in Disk.files_under(GAME):
		applied[path] = FileAccess.get_file_as_bytes(GAME.path_join(path))
	var names := members.keys()
	names.sort()
	var written := applied.keys()
	written.sort()
	assert_eq(written, names)
	for path in members:
		assert_eq(applied.get(path), members[path], path)


# _members returns the members of zip, as bytes by their names.
static func _members(zip: PackedByteArray) -> Dictionary:
	var path := ROOT.path_join("export.zip")
	Disk.write_file(path, zip)
	var reader := ZIPReader.new()
	var out := {}
	if reader.open(path) != OK:
		return out
	for name in reader.get_files():
		out[name] = reader.read_file(name)
	reader.close()
	return out


# _unreadable has the file at path refuse to be read, as one that another
# program holds locked, where on is set, or be read again, and returns
# whether it is so: on Windows, with a rule of its access that refuses its
# data to everyone, which leaves its name, its moves, and its removal, and
# elsewhere with its permissions, which a test that runs as root ignores.
static func _unreadable(path: String, on: bool) -> bool:
	var full := ProjectSettings.globalize_path(path)
	if OS.get_name() == "Windows":
		OS.execute("icacls", [full, "/deny", "*S-1-1-0:(RD)"] if on else [full, "/remove:d", "*S-1-1-0"])
	else:
		FileAccess.set_unix_permissions(full, 0 if on else FileAccess.UNIX_READ_OWNER | FileAccess.UNIX_WRITE_OWNER
				| FileAccess.UNIX_READ_GROUP | FileAccess.UNIX_READ_OTHER)
	return (FileAccess.open(path, FileAccess.READ) == null) == on


# _link makes a link at link to the directory target, and reports whether it
# did, as test_cache.gd's does: Windows makes a symbolic link in its
# developer mode alone, and a junction, which Godot takes for a link too,
# always.
static func _link(target: String, link: String) -> bool:
	var from := ProjectSettings.globalize_path(target)
	var to := ProjectSettings.globalize_path(link)
	DirAccess.make_dir_recursive_absolute(link.get_base_dir())
	if DirAccess.open(link.get_base_dir()).create_link(from, to) != OK and OS.get_name() == "Windows":
		OS.execute("cmd.exe", ["/c", "mklink", "/J", to.replace("/", "\\"), from.replace("/", "\\")])
	return Disk.is_link(link)


# _AfterCopy are Steps that call after, if it is valid, with the path of
# each copy that they make, once it is made.
class _AfterCopy extends "res://addons/storycreep/editor/pull/steps.gd":
	var after := Callable()

	func copy(from: String, to: String) -> Error:
		var err: Error = super(from, to)
		if after.is_valid():
			after.call(to)
		return err
