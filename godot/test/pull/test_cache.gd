extends GutTest

# The path rules of a pull, the checks of a downloaded archive, and the local
# snapshot cache (PRD FR-SYNC-08, FR-GODOT-03 AC5, §7.5): an archive is
# checked whole before anything of it is kept, each refusal naming the
# offending path; a kept release is looked up whole, re-hashed; retention
# prunes the releases fetched longest ago first, never one that it is told to
# keep; and clearing the cache changes nothing of the game.

const PathRules := preload("res://addons/storycreep/editor/pull/path_rules.gd")
const Archive := preload("res://addons/storycreep/editor/pull/archive.gd")
const SnapshotCache := preload("res://addons/storycreep/editor/pull/snapshot_cache.gd")
const LocalFiles := preload("res://addons/storycreep/editor/pull/local_files.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const LocalPin := preload("res://addons/storycreep/editor/releases/local_pin.gd")
const Archives := preload("res://test/support/archives.gd")

const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const OTHER_PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWQ"
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
# The test's cache, and a game's files, beside the game's project's own.
const ROOT := "user://storycreep-test"
const CACHE := "user://storycreep-test/cache"
const GAME := "res://storycreep/test-game"

var _cache


func before_each():
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	_cache = SnapshotCache.new(CACHE)


func after_each():
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	if DirAccess.dir_exists_absolute("res://storycreep") and DirAccess.get_files_at("res://storycreep").is_empty() \
			and DirAccess.get_directories_at("res://storycreep").is_empty():
		DirAccess.remove_absolute("res://storycreep")


# _release returns the ID of the nth release of a test, 1 to 99, in the order
# of their IDs.
static func _release(n: int) -> String:
	return "snp_01HQ8ZG0A1B2C3D4E5F6G7H8%02d" % n


# _left returns the paths of everything under dir, hidden files too.
static func _left(dir: String) -> Array:
	return Array(Disk.files_under(dir))


func _keep(project_id: String, snapshot_id: String, at: float = -1.0) -> Dictionary:
	return _cache.keep(project_id, snapshot_id, 1, Archives.zip_of(Archives.release(project_id, snapshot_id)), at)


# _forgive_engine_errors marks the engine's errors of the test that hold one
# of words, in lowercase, as expected, in a release of GUT that tracks them
# (9.5 and newer), which fails a test of an error that it does not expect.
func _forgive_engine_errors(words: Array) -> void:
	if not has_method("get_errors"):
		return
	for e in call("get_errors"):
		var text := str(e.to_s() if e.has_method("to_s") else e).to_lower()
		var named := false
		for w in words:
			named = named or text.find(w) >= 0
		if e.has_method("is_engine_error") and e.is_engine_error() and named:
			e.handled = true


# The path rules take each path that a snapshot's file may have.
func test_the_path_rules_take_the_paths_of_a_snapshot():
	for path in ["storycreep.json", "project/settings.json", "project/variables.json", "project/component_types.json",
			"project/components.json", "boards/harbour-intro.json", "boards/a.json", "boards/a-1-b.json",
			"boards/%s.json" % "a".repeat(64), "boards/con-1.json", "boards/console.json",
			"assets/01HQ8Z3XK4F7NAWR5TCQ9M2BVD.webp", "assets/01HQ8Z3XK4F7NAWR5TCQ9M2BVD.svg"]:
		assert_eq(PathRules.problem_of(path), "", path)
	assert_eq(PathRules.first_problem(Archives.FILES + ["storycreep.json"]), {})


# The path rules refuse every other path, and name its problem: an absolute
# one, one with .., a backslash, a drive letter, or an empty segment, a
# board named as a device that Windows reserves, an unknown top-level path,
# and two paths that differ only by case.
#
# Verifies: FR-GODOT-03/AC5
func test_the_path_rules_refuse_every_other_path():
	var cases := {
		"../x.gd": PathRules.PARENT,
		"boards/../storycreep.json": PathRules.PARENT,
		"/storycreep.json": PathRules.ABSOLUTE,
		"boards\\harbour-intro.json": PathRules.BACKSLASH,
		"C:/storycreep.json": PathRules.DRIVE,
		"c:storycreep.json": PathRules.DRIVE,
		"boards//a.json": PathRules.EMPTY_SEGMENT,
		"boards/": PathRules.EMPTY_SEGMENT,
		"": PathRules.EMPTY_SEGMENT,
		"boards/con.json": PathRules.RESERVED_NAME,
		"boards/lpt1.json": PathRules.RESERVED_NAME,
		"boards/nul.json": PathRules.RESERVED_NAME,
		"boards/CON.json": PathRules.NOT_ALLOWED,
		"boards/Harbour.json": PathRules.NOT_ALLOWED,
		"boards/a--b.json": PathRules.NOT_ALLOWED,
		"boards/-a.json": PathRules.NOT_ALLOWED,
		"boards/%s.json" % "a".repeat(65): PathRules.NOT_ALLOWED,
		"boards/a.json.gd": PathRules.NOT_ALLOWED,
		"boards/sub/a.json": PathRules.NOT_ALLOWED,
		"x.gd": PathRules.NOT_ALLOWED,
		"scripts/x.gd": PathRules.NOT_ALLOWED,
		"connection.json": PathRules.NOT_ALLOWED,
		"project/other.json": PathRules.NOT_ALLOWED,
		"./storycreep.json": PathRules.NOT_ALLOWED,
		"assets/01HQ8Z3XK4F7NAWR5TCQ9M2BVD.exe": PathRules.NOT_ALLOWED,
		"assets/01hq8z3xk4f7nawr5tcq9m2bvd.webp": PathRules.NOT_ALLOWED,
		"assets/81HQ8Z3XK4F7NAWR5TCQ9M2BVD.webp": PathRules.NOT_ALLOWED,
		"Storycreep.json": PathRules.NOT_ALLOWED,
		"storycreep.json\n": PathRules.NOT_ALLOWED,
	}
	for path in cases:
		assert_eq(PathRules.problem_of(path), cases[path], path.c_escape())
	assert_eq(PathRules.first_problem(["boards/a.json", "boards/b.json", "boards/a.json"]),
			{"path": "boards/a.json", "problem": PathRules.DUPLICATE})
	assert_eq(PathRules.first_problem(["boards/a.json", "x.gd", "../y.gd"]),
			{"path": "x.gd", "problem": PathRules.NOT_ALLOWED}, "the first problem is named")


# A release's archive, as the instance exports it, is checked and kept
# whole: each of its files, at its path, as the export holds it, and its
# record of when it was fetched, and a lookup finds it, re-hashed.
func test_a_release_is_kept_whole_and_looked_up():
	var files := Archives.release(PROJECT, R140)
	var kept: Dictionary = _cache.keep(PROJECT, R140, 1, Archives.zip_of(files), 1000.0)
	assert_true(kept.ok, str(kept))
	var path := CACHE.path_join(PROJECT).path_join(R140)
	assert_eq(kept.path, path)
	assert_eq(kept.manifest.version, "1.4.0")
	var expected := files.keys() + [SnapshotCache.RECORD]
	expected.sort()
	var left := _left(path)
	left.sort()
	assert_eq(left, expected, "the entry holds the release's files and its record, and nothing else")
	for file in files:
		assert_eq(FileAccess.get_file_as_bytes(path.path_join(file)), files[file], file)
	assert_eq(_left(CACHE.path_join(PROJECT)).size(), expected.size(), "no staging is left")
	var found: Dictionary = _cache.lookup(PROJECT, R140, 1)
	assert_true(found.ok)
	assert_eq(found.manifest.files.size(), Archives.FILES.size())
	assert_eq(_cache.entries(), [{"project_id": PROJECT, "snapshot_id": R140, "path": path, "cached_at": 1000.0}])


# A lookup misses an entry that is not there, that is of another version of
# the published format than the one asked for, or that changed since it was
# kept, a file changed by a byte or removed, which a fetch then replaces.
func test_a_lookup_misses_an_entry_that_is_not_whole():
	assert_eq(_cache.lookup(PROJECT, R140, 1).error, SnapshotCache.NOT_CACHED)
	assert_eq(_cache.lookup("../x", R140, 1).error, SnapshotCache.INVALID_ID)
	assert_true(_keep(PROJECT, R140).ok)
	assert_eq(_cache.lookup(PROJECT, R140, 2).error, SnapshotCache.OTHER_VERSION)
	var board := CACHE.path_join(PROJECT).path_join(R140).path_join("boards/harbour-intro.json")
	var bytes := FileAccess.get_file_as_bytes(board)
	bytes[10] = bytes[10] ^ 1
	Disk.write_file(board, bytes)
	assert_eq(_cache.lookup(PROJECT, R140, 1).error, SnapshotCache.DAMAGED, "a byte changed")
	assert_true(_keep(PROJECT, R140).ok, "a fetch replaces the entry")
	assert_true(_cache.lookup(PROJECT, R140, 1).ok)
	DirAccess.remove_absolute(board)
	assert_eq(_cache.lookup(PROJECT, R140, 1).error, SnapshotCache.DAMAGED, "a file removed")
	DirAccess.remove_absolute(CACHE.path_join(PROJECT).path_join(R140).path_join("storycreep.json"))
	assert_eq(_cache.lookup(PROJECT, R140, 1).error, SnapshotCache.DAMAGED, "the manifest removed")


# An archive is refused, and nothing of it is kept, if a member's path is one
# that the path rules refuse, which the refusal names, and the cache's
# directory of the project holds nothing after: no entry, no staging, no zip.
#
# Verifies: FR-GODOT-03/AC5
func test_an_archive_of_a_refused_path_is_refused_before_anything_is_kept():
	var cases := {
		"../x.gd": PathRules.PARENT,
		"/etc/x.json": PathRules.ABSOLUTE,
		"boards\\a.json": PathRules.BACKSLASH,
		"C:/x.json": PathRules.DRIVE,
		"boards/con.json": PathRules.RESERVED_NAME,
		"scripts/x.gd": PathRules.NOT_ALLOWED,
		"boards/": PathRules.EMPTY_SEGMENT,
	}
	for name in cases:
		var files := Archives.release(PROJECT, R140)
		files[name] = "{}"
		var r: Dictionary = _cache.keep(PROJECT, R140, 1, Archives.zip_of(files))
		assert_eq([r.ok, r.error, r.path, r.get("problem")], [false, Archive.PATH, name, cases[name]], name)
		assert_eq(_left(CACHE), [], "nothing of the archive of %s is kept" % name)
	# Two members of one name, which a zip may hold.
	var twice := Archives.release(PROJECT, R140)
	var zip := Archives.zip_of(twice, Archives.FILES + ["storycreep.json", "boards/empty.json"])
	var r: Dictionary = _cache.keep(PROJECT, R140, 1, zip)
	assert_eq([r.error, r.path, r.problem], [Archive.PATH, "boards/empty.json", PathRules.DUPLICATE])
	assert_false(r.has("listed"), "the path is a member's")
	# A path of the manifest's files map is held to the rules too, and named as
	# one that the manifest lists.
	var listed := Archives.with_manifest(Archives.release(PROJECT, R140), func(m): m.files["../x.gd"] = m.files[
		"boards/empty.json"])
	r = _cache.keep(PROJECT, R140, 1, Archives.zip_of(listed))
	assert_eq([r.error, r.path, r.problem, r.get("listed")], [Archive.PATH, "../x.gd", PathRules.PARENT, true])
	assert_eq(_left(CACHE), [])


# An archive is refused, and the offending member named, if a member is a
# link, a directory, encrypted, or larger than the addon unpacks, or the
# archive is not a zip that the addon reads, as one with a comment, a ZIP64
# locator, or bytes after its central directory, or has no manifest.
#
# Verifies: FR-GODOT-03/AC5
func test_an_archive_that_is_not_one_of_files_is_refused():
	var zip := Archives.zip_of(Archives.release(PROJECT, R140))
	var cases := [
		[Archives.as_link(zip, "boards/harbour-intro.json"), Archive.LINK, "boards/harbour-intro.json"],
		[Archives.as_directory(zip, "boards/empty.json"), Archive.NOT_FILE, "boards/empty.json"],
		[Archives.as_encrypted(zip, "project/settings.json"), Archive.ENCRYPTED, "project/settings.json"],
		[Archives.as_size(zip, "boards/empty.json", Archive.MEMBER_LIMIT + 1), Archive.TOO_LARGE, "boards/empty.json"],
		[Archives.as_size(zip, "boards/empty.json", 0xFFFFFFFF), Archive.NOT_ZIP, ""],
		[PackedByteArray(), Archive.NOT_ZIP, ""],
		["not a zip".to_utf8_buffer(), Archive.NOT_ZIP, ""],
		[zip.slice(0, zip.size() - 1), Archive.NOT_ZIP, ""],
	]
	var many := {}
	for i in 9:
		many["boards/b%d.json" % i] = "{}"
	var total := Archives.zip_of(many)
	for i in 9:
		total = Archives.as_size(total, "boards/b%d.json" % i, Archive.MEMBER_LIMIT)
	cases.append([total, Archive.TOO_LARGE, ""])
	var no_manifest := Archives.release(PROJECT, R140)
	no_manifest.erase("storycreep.json")
	cases.append([Archives.zip_of(no_manifest), Archive.NO_MANIFEST, ""])
	# ZIPReader's minizip reads the central directory of the last end record
	# in an archive's tail, and of a ZIP64 locator anywhere there, so neither
	# may hide a directory other than the one checked: here of a member that
	# declares 1 GB.
	cases.append([Archives.with_comment(zip, Archives.hidden_directory(zip, "boards/empty.json", 1 << 30)),
		Archive.NOT_ZIP, ""])
	cases.append([Archives.with_comment(zip, "a comment".to_utf8_buffer()), Archive.NOT_ZIP, ""])
	# Nor may bytes between the central directory and the end record, which
	# minizip takes as bytes before the archive, and so reads a directory of
	# their own.
	cases.append([Archives.with_gap(zip, "boards/empty.json", 1 << 30), Archive.NOT_ZIP, ""])
	# The first member's bytes, stored, follow its local header and its name.
	var stored := Archives.release(PROJECT, R140)
	stored["boards/empty.json"] = Archives.zip64_locator(30 + "boards/empty.json".length())
	cases.append([Archives.zip_of(stored, [], false), Archive.NOT_ZIP, ""])
	for c in cases:
		var r: Dictionary = _cache.keep(PROJECT, R140, 1, c[0])
		assert_eq([r.ok, r.error, r.path], [false, c[1], c[2]], str(c[1]))
		assert_eq(_left(CACHE), [], "nothing is kept of %s" % c[1])


# An archive whose member's bytes were damaged in transit, stored or
# compressed, which its CRC then does not match, is refused, and the member
# named, and nothing of it is kept. Godot's ZIPReader reports the damage as
# an error of its own too, which the test expects.
#
# Verifies: FR-GODOT-03/AC5
func test_an_archive_damaged_in_transit_is_refused():
	for deflate in [false, true]:
		var zip := Archives.zip_of(Archives.release(PROJECT, R140), [], deflate)
		var r: Dictionary = _cache.keep(PROJECT, R140, 1, Archives.damaged(zip, "boards/harbour-intro.json"))
		assert_eq([r.ok, r.error, r.path], [false, Archive.CORRUPT, "boards/harbour-intro.json"], str(deflate))
		assert_eq(_left(CACHE.path_join(PROJECT)), [], "nothing is kept")
	_forgive_engine_errors(["zip"])


# A path is shown with each character that is not printable ASCII escaped,
# and only those, so that the name of a member that is not text, which the
# refusal escapes, is shown as the refusal names it.
func test_a_refused_path_is_shown_escaped_once():
	var u := "\\u"
	assert_eq(PathRules.shown("boards\\a?'\".json"), "boards\\a?'\".json", "printable ASCII is shown as it is")
	assert_eq(PathRules.shown("a" + char(1) + "\n\t" + char(0x7F) + char(0xE9) + char(0x202E) + ".json"),
			"a\\x01\\n\\t\\x7f%s00e9%s202e.json" % [u, u])
	assert_eq(PathRules.shown("a".repeat(300)), "a".repeat(200) + "…")
	var files := Archives.release(PROJECT, R140)
	files["boards/" + char(0xE9) + char(1) + ".json"] = "{}"
	var r: Dictionary = _cache.keep(PROJECT, R140, 1, Archives.zip_of(files))
	assert_eq([r.error, r.path, r.problem], [Archive.PATH, "boards/\\xc3\\xa9\\x01.json", PathRules.NOT_ALLOWED])
	assert_eq(PathRules.shown(r.path), r.path, "the dock shows the name as the refusal escapes it")


# An archive is refused if its manifest is not one, as of a channel that is
# not a string, is of another release,
# project, or channel, or of another version of the published format than the
# one asked for, lists a file that is not a member, or none of a member, or
# if a file is not of its manifest's hash: one byte of a board changed in
# transit.
func test_an_archive_that_is_not_the_release_asked_for_is_refused():
	var release := Archives.release(PROJECT, R140)
	var broken := release.duplicate()
	broken["storycreep.json"] = "{\"schemaVersion\": 1".to_utf8_buffer()
	var latin := release.duplicate()
	latin["storycreep.json"] = PackedByteArray([0x7B, 0xFF, 0x7D])
	var changed := release.duplicate()
	var board: PackedByteArray = changed["boards/harbour-intro.json"].duplicate()
	board[100] = board[100] ^ 1
	changed["boards/harbour-intro.json"] = board
	var extra := release.duplicate()
	extra["boards/extra.json"] = "{}"
	var cases := [
		[broken, Archive.BAD_MANIFEST, "storycreep.json"],
		[latin, Archive.BAD_MANIFEST, "storycreep.json"],
		[Archives.with_manifest(release, func(m): m.snapshot.channel = 5), Archive.BAD_MANIFEST, "storycreep.json"],
		[Archives.with_manifest(release, func(m): m.snapshot.channel = null), Archive.BAD_MANIFEST, "storycreep.json"],
		[Archives.with_manifest(release, func(m): m.snapshot.id = _release(1)), Archive.OTHER_SNAPSHOT, "storycreep.json"],
		[Archives.with_manifest(release, func(m): m.project.id = OTHER_PROJECT), Archive.OTHER_SNAPSHOT,
			"storycreep.json"],
		[Archives.with_manifest(release, func(m):
			m.snapshot.channel = "draft"
			m.snapshot.erase("id")
			m.snapshot.erase("version")
			m.snapshot.pulledAt = "2026-12-01T10:00:00Z"), Archive.OTHER_SNAPSHOT, "storycreep.json"],
		[Archives.with_manifest(release, func(m): m.schemaVersion = 2), Archive.OTHER_VERSION, "storycreep.json"],
		[extra, Archive.UNLISTED, "boards/extra.json"],
		[Archives.with_manifest(release, func(m): m.files["boards/gone.json"] = m.files["boards/empty.json"]),
			Archive.MISSING, "boards/gone.json"],
		[changed, Archive.HASH, "boards/harbour-intro.json"],
	]
	for c in cases:
		var r: Dictionary = _cache.keep(PROJECT, R140, 1, Archives.zip_of(c[0]))
		assert_eq([r.ok, r.error, r.path], [false, c[1], c[2]], str(c[1]))
		assert_eq(_left(CACHE.path_join(PROJECT)), [], "nothing is kept of %s" % c[1])
	assert_eq(_cache.lookup(PROJECT, R140, 1).error, SnapshotCache.NOT_CACHED)


# The working draft's archive must be the draft's: a release is another
# snapshot, and a draft's manifest that does not record when it was
# exported, as an RFC 3339 time, which its confirmation names (PRD §7.8), is
# no manifest of one.
func test_a_draft_archive_must_be_the_drafts_and_record_when_it_was_exported():
	var release := Archives.release(PROJECT, R140)
	var draft := Archives.draft_of(release)
	var undated := Archives.with_manifest(draft, func(m): m.snapshot.erase("pulledAt"))
	# A time that is not RFC 3339's, which neither its confirmation nor the
	# dock's indicator could name, as the game's manifest reads it.
	var misdated := Archives.with_manifest(draft, func(m): m.snapshot.pulledAt = "yesterday")
	var cases := [
		[release, Archive.OTHER_SNAPSHOT, "%s %s" % [PROJECT, R140]],
		[undated, Archive.BAD_MANIFEST, "pulledAt"],
		[misdated, Archive.BAD_MANIFEST, "pulledAt"],
	]
	for c in cases:
		var r: Dictionary = _cache.keep(PROJECT, "", 1, Archives.zip_of(c[0]))
		assert_eq([r.ok, r.error, r.path, r.detail], [false, c[1], "storycreep.json", c[2]], str(c[1]))
		assert_eq(_left(CACHE.path_join(PROJECT)), [], "nothing is kept of %s" % c[1])
	var kept: Dictionary = _cache.keep(PROJECT, "", 1, Archives.zip_of(draft))
	assert_true(kept.ok, str(kept))
	assert_eq(kept.path, CACHE.path_join(PROJECT).path_join(SnapshotCache.DRAFT))


# A fetch that replaces an entry that is there, as Repair's of the game's own
# release at its files' version, emits clearing before it removes it, as
# Clear cache does, so that what reads the entry, as the Changes tab's diff,
# stops first: Windows refuses to remove a file that is open. A fetch of an
# entry that is not there yet emits none.
func test_a_keep_that_replaces_an_entry_emits_clearing_first():
	var seen := []
	_cache.clearing.connect(func(): seen.append(FileAccess.file_exists(_cache.entry_dir(PROJECT, R140)
		.path_join("storycreep.json"))))
	assert_true(_keep(PROJECT, R140).ok)
	assert_eq(seen, [], "nothing is replaced")
	assert_true(_keep(PROJECT, R140).ok)
	assert_eq(seen, [true], "emitted while the entry is still there")


# Retention keeps the releases of a project that were fetched last, as many
# as the developer's count, and removes the others, those fetched longest
# ago first, whatever their releases' own order, but never one that it is
# told to keep, as the release that the game's files pin, which is the one
# fetched longest ago here. Another project's releases are its own, and what
# an interrupted fetch left is removed once it is a day old.
#
# Verifies: FR-SYNC-08/AC2
func test_retention_prunes_oldest_first_and_never_the_pinned_release():
	# Fetched in another order than that of their releases: the 12th first.
	var order := [12, 3, 7, 1, 5, 9, 2, 11, 4, 8, 6, 10]
	for i in order.size():
		assert_true(_keep(PROJECT, _release(order[i]), 100.0 + i).ok)
	assert_true(_keep(OTHER_PROJECT, _release(50), 1.0).ok)
	var stale := CACHE.path_join(PROJECT).path_join("staging-%d-00aa" % int(Time.get_unix_time_from_system() - 90000))
	var fresh := CACHE.path_join(PROJECT).path_join("staging-%d-00bb" % int(Time.get_unix_time_from_system()))
	DirAccess.make_dir_recursive_absolute(stale)
	DirAccess.make_dir_recursive_absolute(fresh)
	var pinned := _release(12)
	var removed: Array = _cache.prune(PROJECT, 10, [pinned])
	assert_eq(removed, [_release(3), _release(7)], "the two fetched longest ago but the pinned one")
	var kept := []
	for entry in _cache.entries(PROJECT):
		kept.append(entry.snapshot_id)
	assert_eq(kept, [_release(12), _release(1), _release(5), _release(9), _release(2), _release(11), _release(4),
		_release(8), _release(6), _release(10)])
	assert_false(DirAccess.dir_exists_absolute(stale), "what an interrupted fetch left a day ago is removed")
	assert_true(DirAccess.dir_exists_absolute(fresh), "a fetch that may run is left")
	assert_eq(_cache.entries(OTHER_PROJECT).size(), 1, "another project's releases are its own")
	removed = _cache.prune(PROJECT, 1, [pinned, _release(10)])
	assert_eq(removed.size(), 8)
	kept = []
	for entry in _cache.entries(PROJECT):
		kept.append(entry.snapshot_id)
	assert_eq(kept, [_release(12), _release(10)], "a count of 1 keeps the pinned release and the one reviewed")
	assert_eq(_cache.prune(PROJECT, 1, [pinned, _release(10)]), [], "nothing more to prune")
	assert_eq(_cache.prune_all(1, []), [_release(12)], "with nothing to keep, a count of 1 keeps the one fetched last")
	assert_eq(_cache.entries(OTHER_PROJECT).size(), 1)


# An entry whose record is gone or not JSON was fetched at no known time, and
# so is pruned first.
func test_an_entry_without_its_record_is_pruned_first():
	assert_true(_keep(PROJECT, _release(1), 10.0).ok)
	assert_true(_keep(PROJECT, _release(2), 20.0).ok)
	assert_true(_keep(PROJECT, _release(3), 30.0).ok)
	Disk.write_file(CACHE.path_join(PROJECT).path_join(_release(3)).path_join(SnapshotCache.RECORD),
			PackedByteArray([0xFF, 0x00]))
	assert_eq(_cache.prune(PROJECT, 2, []), [_release(3)])


# The cache follows no link below its directory: a project's directory that
# is a link, here to another cache's, holds no entry that a lookup, retention,
# or the cache's count finds, and a fetch, as Clear cache, removes the link
# alone, never what it points to.
func test_a_link_in_the_cache_is_never_followed():
	var elsewhere := SnapshotCache.new(ROOT.path_join("elsewhere"))
	for n in 3:
		assert_true(elsewhere.keep(PROJECT, _release(n + 1), 1,
				Archives.zip_of(Archives.release(PROJECT, _release(n + 1))), 10.0 + n).ok)
	var target := elsewhere.dir.path_join(PROJECT)
	var held := _left(target)
	var link := CACHE.path_join(PROJECT)
	if not _link(target, link):
		pending("This machine makes no link to a directory.")
		return
	assert_eq(_cache.entries(PROJECT), [])
	assert_eq(_cache.entries(), [])
	assert_eq(_cache.lookup(PROJECT, _release(1), 1).error, SnapshotCache.NOT_CACHED)
	assert_eq(_cache.prune(PROJECT, 1, []), [])
	assert_eq(_cache.prune_all(1, []), [])
	assert_eq(_cache.usage().snapshots, 0)
	assert_eq(_left(target), held, "nothing is removed through the link")
	assert_eq(_cache.clear(), {"ok": true, "snapshots": 0})
	assert_eq(_left(target), held, "Clear cache removes the link alone")
	assert_true(_link(target, link))
	assert_true(_keep(PROJECT, R140).ok)
	assert_false(Disk.is_link(link), "a fetch makes a directory in the link's place")
	assert_eq(_cache.entries(PROJECT).size(), 1)
	assert_eq(_left(target), held, "what the link pointed to is as it was")


# _link makes a link at link to the directory target, and reports whether it
# did: Windows makes a symbolic link in its developer mode alone, and a
# junction, which Godot takes for a link too, always.
static func _link(target: String, link: String) -> bool:
	var from := ProjectSettings.globalize_path(target)
	var to := ProjectSettings.globalize_path(link)
	DirAccess.make_dir_recursive_absolute(link.get_base_dir())
	if DirAccess.open(link.get_base_dir()).create_link(from, to) != OK and OS.get_name() == "Windows":
		OS.execute("cmd.exe", ["/c", "mklink", "/J", to.replace("/", "\\"), from.replace("/", "\\")])
	return Disk.is_link(link)


# Deleting the cache does not affect the game: its files and their
# manifest stay as they are, byte for byte, which the cache never was a part
# of; what the files pin, and which of them were changed by hand, read the
# same, since neither reads the cache; and no script of the runtime, which a
# game carries, names a path of user://, where the cache is, so a game never
# reads it. The Status tab's Clear cache is the dock's way to delete it
# (test_review.gd).
#
# Verifies: FR-SYNC-08/AC1
func test_deleting_the_cache_leaves_the_game_as_it_is():
	var files := Archives.release(PROJECT, R140)
	Archives.write_game(GAME, files)
	Disk.write_file(GAME.path_join("connection.json"), "{}".to_utf8_buffer())
	var board := GAME.path_join("boards/keepers-gate.json")
	var changed := FileAccess.get_file_as_bytes(board)
	changed[0] = 0x20
	Disk.write_file(board, changed)
	assert_true(_keep(PROJECT, R140).ok)
	var before := {}
	for path in Disk.files_under(GAME):
		before[path] = Disk.hash_of_file(GAME.path_join(path))
	var pin := LocalPin.read(GAME.path_join("storycreep.json"))
	var local := LocalFiles.check(GAME.path_join("storycreep.json"))
	assert_eq(local.files.size(), 1)
	var cleared: Dictionary = _cache.clear()
	assert_eq(cleared, {"ok": true, "snapshots": 1})
	assert_false(DirAccess.dir_exists_absolute(CACHE), "the cache is gone")
	var after := {}
	for path in Disk.files_under(GAME):
		after[path] = Disk.hash_of_file(GAME.path_join(path))
	assert_eq(after, before, "every file of the game is as it was")
	assert_eq(LocalPin.read(GAME.path_join("storycreep.json")), pin)
	assert_eq(LocalFiles.check(GAME.path_join("storycreep.json")), local)
	for path in Disk.files_under("res://addons/storycreep/runtime"):
		if path.get_extension() == "gd":
			var code := FileAccess.get_file_as_string("res://addons/storycreep/runtime".path_join(path))
			assert_eq(code.find("user://"), -1, "the runtime's %s names no path of user://" % path)
	assert_eq(_cache.clear(), {"ok": true, "snapshots": 0}, "clearing an empty cache is no error")


# Clear cache waits while a fetch into the cache runs, which keeps it.
func test_clear_waits_for_a_fetch():
	assert_true(_keep(PROJECT, R140).ok)
	_cache.fetch_started()
	assert_true(_cache.busy())
	assert_eq(_cache.clear(), {"ok": false, "error": SnapshotCache.BUSY})
	assert_true(_cache.lookup(PROJECT, R140, 1).ok)
	_cache.fetch_ended()
	assert_true(_cache.clear().ok)
	var usage: Dictionary = _cache.usage()
	assert_eq([usage.snapshots, usage.projects, usage.bytes], [0, 0, 0])


# What the cache holds is counted by release and by project, and its bytes
# are those of every file under it.
func test_the_cache_counts_what_it_holds():
	assert_true(_keep(PROJECT, _release(1)).ok)
	assert_true(_keep(PROJECT, _release(2)).ok)
	assert_true(_keep(OTHER_PROJECT, _release(3)).ok)
	var usage: Dictionary = _cache.usage()
	assert_eq([usage.snapshots, usage.projects], [3, 2])
	var bytes := 0
	for path in Disk.files_under(CACHE):
		bytes += FileAccess.get_file_as_bytes(CACHE.path_join(path)).size()
	assert_eq(usage.bytes, bytes)
	assert_gt(bytes, 0)


# Windows refuses to rename a directory while a program holds a file in it
# open, as one that scans each new file does for a moment: the rename is tried
# again until the file is closed, and ends with an error where it stays open.
# Other systems rename it at once.
func test_a_folder_whose_file_is_open_for_a_moment_is_renamed():
	var from := ROOT.path_join("from")
	var to := ROOT.path_join("to")
	assert_eq(Disk.write_file(from.path_join("a.json"), "{}".to_utf8_buffer()), OK)
	var held := [FileAccess.open(from.path_join("a.json"), FileAccess.READ)]
	if OS.get_name() == "Windows":
		var started := Time.get_ticks_msec()
		assert_ne(Disk.rename_folder(from, to), OK, "the file is open")
		assert_between(Time.get_ticks_msec() - started, 400, 5000, "it gives up")
		assert_true(FileAccess.file_exists(from.path_join("a.json")), "and leaves the folder as it was")
	var closes := Thread.new()
	assert_eq(closes.start(func():
		OS.delay_msec(100)
		held.clear()), OK)
	assert_eq(Disk.rename_folder(from, to), OK)
	closes.wait_to_finish()
	assert_eq(_left(ROOT), ["to/a.json"])


# A rename that waiting does not help fails at once: of a folder that is not
# there, and onto one that is.
func test_a_rename_that_cannot_succeed_is_not_tried_again():
	var from := ROOT.path_join("from")
	var to := ROOT.path_join("to")
	var started := Time.get_ticks_msec()
	assert_ne(Disk.rename_folder(from, to), OK)
	Disk.write_file(from.path_join("a.json"), "{}".to_utf8_buffer())
	Disk.write_file(to.path_join("b.json"), "{}".to_utf8_buffer())
	assert_ne(Disk.rename_folder(from, to), OK)
	assert_lt(Time.get_ticks_msec() - started, 400)
	assert_eq(_left(ROOT), ["from/a.json", "to/b.json"])
