extends GutTest

# Repair (PRD FR-GODOT-04 AC3, §7.5; editor/pull/repair.gd): the release that
# the game's files pin written again through the planned apply, so that the
# files pass Validate after, from the blocking state of an apply that waits
# for its recovery too, whose .apply/ is copied to a backup first and kept
# there, never lost.

const Repair := preload("res://addons/storycreep/editor/pull/repair.gd")
const Apply := preload("res://addons/storycreep/editor/pull/apply.gd")
const Recovery := preload("res://addons/storycreep/editor/pull/recovery.gd")
const Confirmation := preload("res://addons/storycreep/editor/pull/confirmation.gd")
const LocalFiles := preload("res://addons/storycreep/editor/pull/local_files.gd")
const Steps := preload("res://addons/storycreep/editor/pull/steps.gd")
const SnapshotCache := preload("res://addons/storycreep/editor/pull/snapshot_cache.gd")
const VersionIndex := preload("res://addons/storycreep/editor/pull/version_index.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const Validate := preload("res://addons/storycreep/editor/validate/validate.gd")
const SchemaVersions := preload("res://addons/storycreep/runtime/schema_versions.gd")
const Archives := preload("res://test/support/archives.gd")

const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const R130 := "snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9"
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
const GAME := "res://storycreep/test-game"
const ROOT := "user://storycreep-repair-test"
const CACHE := "user://storycreep-repair-test/cache"
const INDEX := "user://storycreep-repair-test/index.jsonl"
const BACKUPS := "user://storycreep-repair-test/backup"
const PRESETS := "res://export_presets.cfg"
const HARBOUR := "boards/harbour-intro.json"

# _release is release 1.3.0's files, which the game pins.
var _release := {}


func before_each():
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	_release = Archives.release(PROJECT, R130, "1.3.0")
	Archives.write_game(GAME, _release)
	Disk.write_file(GAME.path_join("connection.json"), "{}\n".to_utf8_buffer())


func after_each():
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	if DirAccess.dir_exists_absolute("res://storycreep") and DirAccess.get_files_at("res://storycreep").is_empty() \
			and DirAccess.get_directories_at("res://storycreep").is_empty():
		DirAccess.remove_absolute("res://storycreep")


# A corrupted board fails Validate; Repair writes the pinned release again,
# backs the corrupted file up, and the files then pass.
# Verifies: FR-GODOT-04/AC3
func test_repair_restores_the_pinned_release():
	var bytes := FileAccess.get_file_as_bytes(GAME.path_join(HARBOUR))
	Disk.write_file(GAME.path_join(HARBOUR), bytes.slice(0, 40))
	DirAccess.remove_absolute(GAME.path_join("boards/empty.json"))
	assert_false(_validate().ok)
	var pin := Repair.pin_of(GAME.path_join("storycreep.json"))
	assert_eq(pin, {"ok": true, "project_id": PROJECT, "snapshot_id": R130, "version": "1.3.0", "schema_version": 1})
	var entry := _keep(_release, R130)
	var c := _confirmation(entry)
	assert_eq(c.local.files.size(), 2, "the dialog lists the board changed and the one that is gone")
	var r := Repair.run(GAME, entry, c, null, INDEX, BACKUPS)
	assert_true(r.ok, str(r))
	assert_eq([r.written, r.removed, r.aside], [2, 0, {}])
	var v := _validate()
	assert_true(v.ok, str(v.errors))
	assert_eq(_files(), _hashes(_release), "the game holds the release, and connection.json, which it never touches")
	assert_eq(r.prepared.backup.copied, [HARBOUR], "the board changed by hand was backed up")
	assert_eq(FileAccess.get_file_as_bytes(String(r.prepared.backup.path).path_join(HARBOUR)), bytes.slice(0, 40))
	assert_eq(VersionIndex.read(INDEX).projects[PROJECT].back().snapshotId, R130, "the repair records the release")


# A repair of files that are the release's already writes nothing.
func test_a_repair_of_the_release_writes_nothing():
	var entry := _keep(_release, R130)
	var r := Repair.run(GAME, entry, _confirmation(entry), null, INDEX, BACKUPS)
	assert_eq([r.ok, r.written, r.removed], [true, 0, 0])
	assert_true(_validate().ok)


# A power loss that leaves files that do not match their manifest after the
# commit point blocks until repaired: Repair copies .apply/ to a backup, and
# writes the release that storycreep.json pins, release 1.4.0, again; the
# files then pass Validate, and nothing is left to recover.
# Verifies: FR-GODOT-03/AC1, FR-GODOT-04/AC3
func test_repair_ends_the_blocking_state_of_a_power_loss():
	var entry := _power_loss()
	var blocked := _validate()
	assert_eq([blocked.ok, blocked.state], [false, Validate.IN_PROGRESS], "Validate fails until it is repaired")
	var left := _apply_files()
	assert_false(left.is_empty())
	var pin := Repair.pin_of(GAME.path_join("storycreep.json"))
	assert_eq([pin.snapshot_id, pin.version], [R140, "1.4.0"], "the manifest pins the release that it committed")
	var r := Repair.run(GAME, entry, _confirmation(entry), null, INDEX, BACKUPS, -1.0, true)
	assert_true(r.ok, str(r))
	assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")))
	var backup := String(r.aside.path)
	assert_ne(backup, "")
	var kept := {}
	for path in Disk.files_under(backup.path_join(".apply")):
		kept[path] = Disk.hash_of_file(backup.path_join(".apply").path_join(path))
	for path in left:
		if not path in [".gdignore", ".gitignore"]:
			assert_eq(kept.get(path), left[path], "%s is in the backup, as it was" % path)
	assert_true(_validate().ok)
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.NONE)
	assert_eq(r.prepared.backup.copied, ["boards/lighthouse.json"],
			"the file changed after the apply was backed up, before .apply/ was set aside")


# A repair that the apply refuses, as of a disk too full, or of a release
# that the cache no longer holds, is refused before .apply/ is set aside:
# the files, .apply/ among them, are as they were, nothing is backed up, and
# the recovery still waits.
func test_a_repair_that_the_apply_refuses_keeps_apply():
	var entry := _power_loss()
	var before := _all()
	var full := Steps.new()
	full.space = 1
	var r := Repair.run(GAME, entry, _confirmation(entry), full, INDEX, BACKUPS, -1.0, true)
	assert_eq([r.ok, r.error, r.aside, r.prepared], [false, Apply.NO_SPACE, {}, {}])
	assert_eq(full.count, 0, "nothing was moved")
	assert_eq(_all(), before)
	assert_false(DirAccess.dir_exists_absolute(BACKUPS))
	Disk.remove_tree(CACHE)
	r = Repair.run(GAME, entry, _confirmation(entry), null, INDEX, BACKUPS, -1.0, true)
	assert_eq([r.ok, r.error], [false, Apply.TARGET_CHANGED])
	assert_eq(_all(), before)
	assert_false(DirAccess.dir_exists_absolute(BACKUPS))
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.BLOCKED, "the recovery still waits")


# The backup of the files changed by hand, on the game's volume, may take
# the room that the apply needs, which the repair checks again before
# .apply/ is set aside: the recovery still waits, and the backup is kept.
func test_a_backup_that_takes_the_room_keeps_apply():
	var entry := _power_loss()
	var before := _apply_files()
	var asked := [0]
	var steps := Steps.new()
	# The volume has the room before the backup, and not after it.
	steps.space = func(_dir: String) -> int:
		asked[0] += 1
		return 1 << 40 if asked[0] == 1 else 1
	var r := Repair.run(GAME, entry, _confirmation(entry), steps, INDEX, BACKUPS, -1.0, true)
	assert_eq([r.ok, r.error, r.aside], [false, Apply.NO_SPACE, {}])
	assert_eq(asked[0], 2)
	assert_eq(r.prepared.backup.copied, ["boards/lighthouse.json"], "the backup is kept, and the result says where")
	assert_eq(steps.count, 0, "nothing was moved")
	assert_eq(_apply_files(), before)
	assert_eq(Recovery.run(GAME, Steps.new(), INDEX).state, Recovery.BLOCKED, "the recovery still waits")


# A repair that finds .apply/ while no recovery of it waits, as of an apply
# that another editor runs, is refused, as an apply is, and changes
# nothing; the dock then runs its recovery.
func test_an_apply_that_no_recovery_waits_for_refuses_the_repair():
	var entry := _power_loss()
	var before := _all()
	var r := Repair.run(GAME, entry, _confirmation(entry), null, INDEX, BACKUPS)
	assert_eq([r.ok, r.error, r.path, r.aside, r.prepared], [false, Apply.IN_PROGRESS, ".apply", {}, {}])
	assert_eq(_all(), before)
	assert_false(DirAccess.dir_exists_absolute(BACKUPS))


# A file changed as .apply/ is set aside refuses the apply, whose result
# still says where the files changed by hand were backed up before.
func test_a_change_as_apply_is_set_aside_keeps_the_backup():
	var entry := _power_loss()
	var changed := [false]
	var steps := Steps.new()
	steps.fault = func(_i: int, kind: String, _path: String) -> int:
		if kind == Steps.REMOVE and not changed[0]:
			changed[0] = true
			Disk.write_file(GAME.path_join(HARBOUR), "{}".to_utf8_buffer())
		return OK
	var r := Repair.run(GAME, entry, _confirmation(entry), steps, INDEX, BACKUPS, -1.0, true)
	assert_eq([r.ok, r.error, r.refused.error], [false, "confirmation", Confirmation.CHANGED])
	assert_eq(r.prepared.backup.copied, ["boards/lighthouse.json"])
	assert_ne(String(r.aside.path), "", ".apply/ was set aside")
	assert_eq(FileAccess.get_file_as_string(GAME.path_join(HARBOUR)), "{}", "the change is not overwritten")


# A file that the apply moved aside, which holds a change made during the
# apply, whose recovery blocks as DAMAGED, is kept in the repair's backup,
# byte for byte.
func test_a_damaged_copy_in_apply_is_kept():
	var target := _target()
	var entry := _keep(target, R140)
	var steps := Steps.new()
	assert_true(Apply.run(GAME, entry, steps, INDEX).ok)
	# The step after the swap moved the board aside, before its new file is
	# moved into its place.
	var swap := Array(steps.log).rfind("move %s/%s -> %s/.apply/old/%s" % [GAME, HARBOUR, GAME, HARBOUR]) + 1
	assert_gt(swap, 0)
	_write_game(_release)
	Apply.run(GAME, entry, _at(swap, Steps.KILL), INDEX)
	var change := "{\"changed\": \"during the apply\"}\n".to_utf8_buffer()
	Disk.write_file(GAME.path_join(".apply/old").path_join(HARBOUR), change)
	var damaged := Recovery.run(GAME, Steps.new(), INDEX)
	assert_eq([damaged.state, damaged.reason], [Recovery.BLOCKED, Recovery.DAMAGED])
	var r := Repair.run(GAME, _keep(_release, R130), _confirmation(_keep(_release, R130)), null, INDEX, BACKUPS, -1.0,
			true)
	assert_true(r.ok, str(r))
	assert_eq(FileAccess.get_file_as_bytes(String(r.aside.path).path_join(".apply/old").path_join(HARBOUR)), change)
	assert_true(_validate().ok)


# A repair whose files changed since its dialog changes nothing, not even
# .apply/, and asks for its confirmation again.
func test_a_repair_whose_files_changed_changes_nothing():
	DirAccess.make_dir_recursive_absolute(GAME.path_join(".apply/old"))
	Disk.write_file(GAME.path_join(".apply/old/x.json"), "{}".to_utf8_buffer())
	var entry := _keep(_release, R130)
	var c := _confirmation(entry)
	Disk.write_file(GAME.path_join(HARBOUR), "{}".to_utf8_buffer())
	var before := _all()
	var r := Repair.run(GAME, entry, c, null, INDEX, BACKUPS, -1.0, true)
	assert_eq([r.ok, r.error, r.prepared.error], [false, "confirmation", Confirmation.CHANGED])
	assert_eq(_all(), before)
	assert_false(DirAccess.dir_exists_absolute(BACKUPS))


# .apply/ is removed only once every file of it is copied, and the copy
# checked; a removal that fails keeps the backup and what it did not
# remove, which a repair, or a recovery, runs on again; a stop of the
# process part of the way leaves what a recovery and a repair run on
# again.
func test_setting_apply_aside_fails_safely():
	var files := {".apply/plan.json": "{}", ".apply/old/boards/a.json": "a", ".apply/new/boards/a.json": "b",
		".apply/committed": "", ".apply/.gdignore": "", ".apply/.gitignore": "*\n", ".apply/.DS_Store": "x"}
	for path in files:
		Disk.write_file(GAME.path_join(path), String(files[path]).to_utf8_buffer())
	var counted := Steps.new()
	assert_true(Repair.set_aside(GAME, BACKUPS, counted).ok)
	var removes := counted.count
	assert_eq(Array(counted.log).filter(func(l): return l.contains(".gitignore")).size(), 1)
	for at in removes:
		Disk.remove_tree(BACKUPS)
		for path in files:
			Disk.write_file(GAME.path_join(path), String(files[path]).to_utf8_buffer())
		var r := Repair.set_aside(GAME, BACKUPS, _at(at, ERR_FILE_CANT_WRITE))
		assert_eq([r.ok, r.error], [false, Repair.REMOVE_FAILED], "step %d" % at)
		assert_ne(String(r.global), "", "the backup is kept")
		for path in files:
			if path.ends_with("ignore"):
				continue
			var copy := String(r.backup).path_join(path)
			assert_eq(FileAccess.get_file_as_string(copy), files[path], "%s at step %d" % [copy, at])
		# What a failed removal leaves, a repair removes once it can.
		assert_true(Repair.set_aside(GAME, BACKUPS).ok, "step %d, again" % at)
		assert_false(DirAccess.dir_exists_absolute(GAME.path_join(".apply")))


# A link in .apply/, which no apply makes, refuses a repair, which never
# reaches through it, and changes nothing.
func test_a_link_in_apply_refuses_the_repair():
	var outside := ROOT.path_join("outside")
	Disk.write_file(outside.path_join("keep.json"), "keep".to_utf8_buffer())
	DirAccess.make_dir_recursive_absolute(GAME.path_join(".apply/old"))
	if not _link(outside, GAME.path_join(".apply/old/boards")):
		pass_test("this system makes no link")
		return
	var r := Repair.set_aside(GAME, BACKUPS)
	assert_eq([r.ok, r.error, r.path], [false, Repair.LINK, ".apply/old/boards"])
	assert_eq(FileAccess.get_file_as_string(outside.path_join("keep.json")), "keep")
	assert_true(Disk.is_link(GAME.path_join(".apply/old/boards")))
	DirAccess.remove_absolute(GAME.path_join(".apply/old/boards"))


func test_a_pin_that_cannot_be_re_pulled():
	var manifest := GAME.path_join("storycreep.json")
	Disk.write_file(manifest, "{".to_utf8_buffer())
	assert_eq(Repair.pin_of(manifest), {"ok": false, "reason": Repair.INVALID})
	DirAccess.remove_absolute(manifest)
	assert_eq(Repair.pin_of(manifest), {"ok": false, "reason": Repair.NO_MANIFEST})
	var draft = Archives.manifest_of(_release["storycreep.json"])
	draft.snapshot = {"channel": "draft", "contentHash": draft.snapshot.contentHash, "pulledAt": "2026-12-03T10:00:00Z"}
	Disk.write_file(manifest, JSON.stringify(draft).to_utf8_buffer())
	assert_eq(Repair.pin_of(manifest), {"ok": false, "reason": Repair.DRAFT})
	# A manifest that a pull reads, whose pin the Releases tab does not read,
	# as without the project's name, cannot be read either.
	var unnamed = Archives.manifest_of(_release["storycreep.json"])
	unnamed.project.erase("name")
	Disk.write_file(manifest, JSON.stringify(unnamed).to_utf8_buffer())
	assert_eq(Repair.pin_of(manifest), {"ok": false, "reason": Repair.INVALID})


# A pin of a version of the format that the addon does not read is fetched
# at the newest that it reads.
func test_the_version_that_a_repair_fetches():
	var versions := SchemaVersions.new()
	assert_eq(Repair.schema_of({"schema_version": 1}, versions), 1)
	assert_eq(Repair.schema_of({"schema_version": 7}, versions), versions.supported_schema().max)


func _validate() -> Dictionary:
	return Validate.run(GAME, null, PRESETS)


# _power_loss leaves the game, of release 1.3.0, as a power loss after the
# commit point of an apply of release 1.4.0 leaves it, with a board changed
# after, so that its recovery blocks, and returns the cache's entry of
# release 1.4.0, which storycreep.json pins.
func _power_loss() -> Dictionary:
	var entry := _keep(_target(), R140)
	var steps := Steps.new()
	assert_true(Apply.run(GAME, entry, steps, INDEX).ok)
	var commit := _step(steps, "write %s/.apply/committed" % GAME)
	_write_game(_release)
	Apply.run(GAME, entry, _at(commit + 1, Steps.KILL), INDEX)
	Disk.write_file(GAME.path_join("boards/lighthouse.json"), PackedByteArray())
	var lost := Recovery.run(GAME, Steps.new(), INDEX)
	assert_eq([lost.state, lost.reason], [Recovery.BLOCKED, Recovery.INCONSISTENT])
	return entry


# _confirmation returns the developer's confirmation of a repair with the
# release of entry, as its dialog makes and confirms it.
func _confirmation(entry: Dictionary) -> Confirmation:
	var paths: Array = entry.manifest.files.keys()
	var target := {"project_id": PROJECT, "snapshot_id": entry.manifest.snapshot_id, "version": entry.manifest.version,
		"paths": paths}
	var c := Confirmation.new(target, LocalFiles.check(GAME.path_join("storycreep.json"), paths), true)
	c.confirm()
	return c


func _keep(files: Dictionary, snapshot_id: String) -> Dictionary:
	var entry: Dictionary = SnapshotCache.new(CACHE).lookup(PROJECT, snapshot_id, 1)
	if entry.ok:
		return entry
	entry = SnapshotCache.new(CACHE).keep(PROJECT, snapshot_id, 1, Archives.zip_of(files))
	assert_true(entry.ok, str(entry))
	return entry


# _target returns the files of release 1.4.0: release 1.3.0's, with a board
# changed, and one added, whose manifest records them, with their content
# hash.
static func _target() -> Dictionary:
	var files := Archives.release(PROJECT, R140, "1.4.0")
	files[HARBOUR] = files[HARBOUR] + " \n".to_utf8_buffer()
	files["boards/lighthouse.json"] = FileAccess.get_file_as_bytes(ProjectSettings.globalize_path("res://")
			.path_join(Archives.CORPUS).path_join("boards/boards/lighthouse.json").simplify_path())
	return Archives.with_manifest(files, func(manifest: Dictionary):
		var map := {}
		for path in files:
			if path != "storycreep.json":
				map[path] = Disk.hash_of(files[path])
		manifest.files = map
		manifest.snapshot.contentHash = Validate._content_hash(map))


func _write_game(files: Dictionary) -> void:
	Disk.remove_tree(GAME)
	Archives.write_game(GAME, files)
	Disk.write_file(GAME.path_join("connection.json"), "{}\n".to_utf8_buffer())


# _files returns the hash of each file of the game but .apply/'s, by its path.
static func _files() -> Dictionary:
	var out := {}
	for path in Disk.files_under(GAME):
		if not path.begins_with(".apply/") and path != "connection.json":
			out[path] = Disk.hash_of_file(GAME.path_join(path))
	return out


# _all returns the hash of each file of the game, .apply/'s among them.
static func _all() -> Dictionary:
	var out := {}
	for path in Disk.files_under(GAME):
		out[path] = Disk.hash_of_file(GAME.path_join(path))
	return out


static func _apply_files() -> Dictionary:
	var out := {}
	for path in Disk.files_under(GAME.path_join(".apply")):
		out[path] = Disk.hash_of_file(GAME.path_join(".apply").path_join(path))
	return out


static func _hashes(files: Dictionary) -> Dictionary:
	var out := {}
	for path in files:
		out[path] = Disk.hash_of(files[path])
	return out


# _step returns the number of the step of steps whose log line is line.
func _step(steps: Steps, line: String) -> int:
	var i := Array(steps.log).find(line)
	assert_ne(i, -1, line)
	return i + 1


static func _at(at: int, fault: int) -> Steps:
	var steps := Steps.new()
	steps.fault = func(i: int, _kind: String, _path: String) -> int: return fault if i == at else OK
	return steps


static func _link(target: String, link: String) -> bool:
	var from := ProjectSettings.globalize_path(target)
	var to := ProjectSettings.globalize_path(link)
	DirAccess.make_dir_recursive_absolute(link.get_base_dir())
	if DirAccess.open(link.get_base_dir()).create_link(from, to) != OK and OS.get_name() == "Windows":
		OS.execute("cmd.exe", ["/c", "mklink", "/J", to.replace("/", "\\"), from.replace("/", "\\")])
	return Disk.is_link(link)
