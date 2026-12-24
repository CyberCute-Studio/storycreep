extends GutTest

# The negotiation of a pull's version of the published format (PRD §6.4,
# §7.5 steps 2 to 4, §7.9, FR-SYNC-07, FR-EXPR-04 AC4): a review reads the
# instance's versions at GET /version, fetches the release at the newest
# version that both read, or refuses, naming the side to update, before
# anything is downloaded or written; where the game's files are at another
# version, it fetches their own release at that version, so that the diff
# compares the two at one version, and the apply writes the release at it.
# A test instance serves the synthetic version, which a test registers with
# the addon's registry (testdata/synthetic-schema, plan note N84).

const Dock := preload("res://addons/storycreep/editor/dock.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const ConnectionSettings := preload("res://addons/storycreep/editor/connection/connection_settings.gd")
const DeveloperSettings := preload("res://addons/storycreep/editor/connection/developer_settings.gd")
const SchemaVersions := preload("res://addons/storycreep/runtime/schema_versions.gd")
const Negotiation := preload("res://addons/storycreep/editor/pull/negotiation.gd")
const SnapshotCache := preload("res://addons/storycreep/editor/pull/snapshot_cache.gd")
const Archive := preload("res://addons/storycreep/editor/pull/archive.gd")
const Recovery := preload("res://addons/storycreep/editor/pull/recovery.gd")
const Validate := preload("res://addons/storycreep/editor/validate/validate.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const FakeInstance := preload("res://test/support/fake_instance.gd")
const FakeEditorSettings := preload("res://test/support/fake_editor_settings.gd")
const Archives := preload("res://test/support/archives.gd")

const HOOK := "../testdata/synthetic-schema/register.gd"
const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
const R130 := "snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9"
const FILE := "res://storycreep/connection.test.json"
const GAME := "res://storycreep/test-game"
const MANIFEST := "res://storycreep/test-game/storycreep.json"
const ROOT := "user://storycreep-test"
const CACHE := "user://storycreep-test/cache"
const BACKUPS := "user://storycreep-test/backup"
const INDEX := "user://storycreep-test/index.jsonl"
const SUPPORTED := {"major": 4, "minor": 4, "patch": 0, "status": "stable"}
const HARBOUR := "boards/harbour-intro.json"


# OnlyTwo stands in for an addon that reads version 2 of the published format
# alone, newer than any server of the fixtures.
class OnlyTwo extends RefCounted:
	func supported_schema() -> Dictionary:
		return {"min": 2, "max": 2}

	func reads(version: int) -> bool:
		return version == 2

	func schemas_of(_version: int) -> Dictionary:
		return {}


var _messages
var _settings
var _mine := ""


func before_each():
	_mine = "scp_" + Marshalls.raw_to_base64(Crypto.new().generate_random_bytes(32)).replace("+", "-") \
		.replace("/", "_").trim_suffix("=")
	_messages = Messages.new("en")
	_settings = DeveloperSettings.new(FakeEditorSettings.new())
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


# The newest version that both read is negotiated, as the server's
# Range.Negotiate does, and where they read none in common, the side to
# update is the server where the addon's oldest is newer than its newest,
# and otherwise the addon; /version's range is read only where it is one.
func test_the_newest_version_that_both_read_is_negotiated():
	var r := func(low: int, high: int) -> Dictionary: return {"min": low, "max": high}
	for c in [[r.call(1, 2), r.call(1, 1), 1], [r.call(1, 2), r.call(1, 2), 2], [r.call(1, 2), r.call(1, 5), 2],
			[r.call(1, 2), r.call(2, 3), 2], [r.call(2, 3), r.call(1, 2), 2], [r.call(1, 1), r.call(1, 1), 1]]:
		assert_eq(Negotiation.negotiate(c[0], c[1]), {"ok": true, "schema": c[2]}, str(c))
	var server := Negotiation.negotiate(r.call(1, 2), r.call(3, 4))
	assert_false(server.ok)
	assert_eq(server.update, Negotiation.UPDATE_SERVER)
	assert_eq([server.server, server.addon], [r.call(1, 2), r.call(3, 4)], "both ranges")
	assert_eq(Negotiation.negotiate(r.call(2, 3), r.call(1, 1)).update, Negotiation.UPDATE_ADDON)
	assert_eq(Negotiation.range_of({"published_schema": {"min": 1.0, "max": 2.0}}), {"ok": true, "min": 1, "max": 2})
	for body in [{}, {"published_schema": {"min": 2.0, "max": 1.0}}, {"published_schema": {"min": 0.0, "max": 1.0}},
			{"published_schema": {"min": 1.5, "max": 2.0}}, {"published_schema": {"min": "1", "max": 2.0}}, []]:
		assert_false(Negotiation.range_of(body).ok, str(body))


# A server that reads versions 2 and 3 alone, newer than the addon, which
# reads version 1 alone, refuses the review before anything is downloaded:
# the tab says to update the addon, with both ranges, and nothing is written,
# neither into the game nor into the cache.
#
# Verifies: FR-SYNC-07/AC1
func test_a_newer_server_has_the_addon_updated_and_writes_nothing():
	var instance := _instance()
	instance.serve("get-version-newer")
	_export(instance, R140, 1, Archives.release(PROJECT, R140))
	var before := _game()
	var dock: Control = await _dock(instance)
	await _review(dock, R140)
	assert_eq(dock.releases().review_text(), "Update the Storycreep addon: the instance writes versions 2 to 3 of " +
		"the published format, and needs at least version 2, while this addon reads version 1. They read no " +
		"version in common, so nothing was downloaded or written.")
	assert_false(_requested(instance, "/export"), "no export is downloaded")
	assert_eq(_game(), before, "the game's files are as they were")
	assert_false(DirAccess.dir_exists_absolute(CACHE), "nothing is kept in the cache")
	assert_true(dock.releases().last_review().is_empty())
	assert_false(dock.changes().apply_enabled())


# A server older than the addon, of version 1 alone, while the addon reads 1
# and the synthetic 2, is pulled from at version 1, which both read; an
# addon that reads version 2 alone, newer than any version that the server
# reads, is refused, which says to update the server, before anything is
# downloaded or written.
#
# Verifies: FR-SYNC-07/AC2
func test_an_older_server_is_pulled_from_at_its_version_or_updated():
	var instance := _instance()
	_export(instance, R140, 1, Archives.release_of("texts", PROJECT, R140))
	var dock: Control = await _dock(instance, _synthetic())
	await _review(dock, R140)
	assert_true(_requested(instance, "/snapshots/%s/export?schema=1" % R140), "the release is fetched at version 1")
	assert_false(_requested(instance, "schema=2"), "never at a version that the server does not read")
	assert_string_starts_with(dock.releases().review_text(), "Release 1.4.0 is in the cache")
	assert_eq(int(dock.changes().diff().schemaVersion), 1)
	assert_true(dock.changes().apply_enabled())

	Disk.remove_tree(ROOT)
	var before := _game()
	var newer: Control = await _dock(instance, OnlyTwo.new())
	var exports := _count(instance, "/export")
	await _review(newer, R140)
	assert_eq(newer.releases().review_text(), "Update the Storycreep server: it writes version 1 of the published " +
		"format, and this addon reads version 2. They read no version in common, so nothing was downloaded or " +
		"written.")
	assert_eq(_count(instance, "/export"), exports, "no export is downloaded")
	assert_eq(_game(), before)
	assert_false(DirAccess.dir_exists_absolute(CACHE), "nothing is kept in the cache")


# The game's files are at version 1, and the server and the addon both read
# versions 1 and 2, the synthetic one. Reviewing the next release fetches it
# at version 2, and the game's own release, 1.3.0, at version 2 too, whose
# entity diff with the target the Changes tab shows: the one change between
# them, not the version's. The apply writes the release at version 2, whose
# files then pass Validate. Once the server drops version 1, the project
# still pulls normally, at version 2: a review of 1.3.0 again shows the one
# change back, and applies it.
#
# Verifies: FR-SYNC-07/AC4
func test_a_pull_upgrades_the_files_to_the_newest_common_version():
	var versions = _synthetic()
	var instance := _instance()
	instance.serve_version(1, 2)
	var target := Archives.sealed(Archives.synthetic_release(PROJECT, R140), HARBOUR, "\"title\": \"Arrival\"",
		"\"title\": \"Arrival at dawn\"")
	_export(instance, R140, 2, target)
	_export(instance, R130, 2, Archives.synthetic_release(PROJECT, R130, "1.3.0"))
	_export(instance, R140, 1, Archives.release(PROJECT, R140))
	var dock: Control = await _dock(instance, versions)
	await _review(dock, R140)
	assert_true(_requested(instance, "/snapshots/%s/export?schema=2" % R140), "the target at version 2")
	assert_true(_requested(instance, "/snapshots/%s/export?schema=2" % R130), "the game's release at version 2")
	assert_false(_requested(instance, "schema=1"), "nothing at the game's version")
	var tab = dock.changes()
	var d: Dictionary = tab.diff()
	assert_eq(int(d.schemaVersion), 2)
	assert_eq(String(d.from.get("version", "")), "1.3.0", "the diff is of the game's release")
	assert_eq([d.summary.added, d.summary.modified, d.summary.moved, d.summary.removed],
		[0, 1, 0, 0], "the one change between the releases, not the version's")
	assert_string_contains(tab.status_text(), "their release at version 2, from the cache, is what is compared")
	assert_eq(tab.file_comparison(), {}, "an entity diff, not a comparison of the files")
	assert_true(tab.apply_enabled())
	assert_true(tab.open_apply())
	assert_false(tab.apply_dialog().asks_acknowledgement(), "no extra confirmation for an entity diff")
	tab.apply_dialog().get_ok_button().pressed.emit()
	assert_true(tab.apply_text().begins_with("Release 1.4.0 was applied"), tab.apply_text())
	var manifest := Archives.manifest_of(FileAccess.get_file_as_bytes(MANIFEST))
	assert_eq(int(manifest.schemaVersion), 2, "the release is applied at version 2")
	assert_eq(Recovery.consistent(GAME), {"ok": true})
	var validated := Validate.run(GAME, versions, "res://storycreep/none.cfg")
	assert_true(validated.ok, str(validated.errors))

	instance.serve_version(2, 2)
	await _review(dock, R130)
	assert_false(_requested(instance, "/snapshots/%s/export?schema=1" % R130), "nothing at version 1")
	d = tab.diff()
	assert_eq(int(d.schemaVersion), 2)
	assert_eq(String(d.from.get("version", "")), "1.4.0", "the game's files themselves, at version 2 already")
	assert_eq(d.summary.modified, 1)
	assert_true(tab.open_apply())
	tab.apply_dialog().get_ok_button().pressed.emit()
	assert_true(tab.apply_text().begins_with("Release 1.3.0 was applied"), tab.apply_text())
	assert_eq(int(Archives.manifest_of(FileAccess.get_file_as_bytes(MANIFEST)).schemaVersion), 2)


# A release whose expressions call a built-in of a newer version of the
# expression language than the addon's, whose manifest declares that
# version as its astVersion, is refused before anything is written: the tab
# says to update the addon, and neither the game's files nor the cache
# change. The same project without that call, of the addon's astVersion,
# is reviewed and applied normally. A release of a newer astVersion that the
# cache holds, as a newer addon of another checkout may have kept, is
# refused too.
#
# Verifies: FR-EXPR-04/AC4
func test_a_release_of_newer_expressions_is_refused_before_any_write():
	var instance := _instance()
	var newer := Archives.sealed(Archives.release(PROJECT, R140), HARBOUR, "\"function\": \"visited\"",
		"\"function\": \"visited_since\"")
	newer = Archives.sealed(newer, HARBOUR, "not visited(node(", "not visited_since(node(")
	newer = Archives.with_manifest(newer, func(m: Dictionary): m.astVersion = 99)
	_export(instance, R140, 1, newer)
	var before := _game()
	var dock: Control = await _dock(instance)
	await _review(dock, R140)
	assert_eq(dock.releases().review_text(), "Update the Storycreep addon: release 1.4.0 uses expression features " +
		"of version 99 of the expression language, and this addon supports version 2 at most. Nothing was written.")
	assert_eq(_game(), before, "the game's files are as they were")
	assert_eq(SnapshotCache.new(CACHE).entries(), [], "nothing is kept in the cache")
	assert_false(dock.changes().apply_enabled())

	_export(instance, R140, 1, Archives.release(PROJECT, R140))
	await _review(dock, R140)
	assert_true(dock.changes().apply_enabled(), "the release without the call is reviewed")
	assert_true(dock.changes().open_apply())
	dock.changes().apply_dialog().get_ok_button().pressed.emit()
	assert_true(dock.changes().apply_text().begins_with("Release 1.4.0 was applied"), dock.changes().apply_text())

	var cache := SnapshotCache.new(CACHE)
	var entry := cache.entry_dir(PROJECT, R130)
	for path in newer:
		Disk.write_file(entry.path_join(path), Archives.with_manifest(newer, func(m: Dictionary):
			m.snapshot.id = R130)[path])
	assert_eq(cache.lookup(PROJECT, R130, 1), {"ok": false, "error": Archive.AST_UNSUPPORTED, "detail": "99"})


# A release whose manifest declares no astVersion, which every manifest
# does, cannot be checked against the addon's language, and is refused
# before anything is written; an entry of the cache without one misses.
func test_a_release_without_an_ast_version_is_refused():
	var instance := _instance()
	var none := Archives.with_manifest(Archives.release(PROJECT, R140), func(m: Dictionary): m.erase("astVersion"))
	_export(instance, R140, 1, none)
	var before := _game()
	var dock: Control = await _dock(instance)
	await _review(dock, R140)
	assert_eq(dock.releases().review_text(), "Release 1.4.0 was not kept: its storycreep.json is not a manifest of " +
		"the Storycreep format. Nothing was written.")
	assert_eq(_game(), before)
	assert_eq(SnapshotCache.new(CACHE).entries(), [], "nothing is kept in the cache")
	var cache := SnapshotCache.new(CACHE)
	for path in none:
		Disk.write_file(cache.entry_dir(PROJECT, R140).path_join(path), none[path])
	assert_eq(cache.lookup(PROJECT, R140, 1), {"ok": false, "error": SnapshotCache.DAMAGED})


# An instance whose /version answers with no range of versions, as a program
# other than Storycreep may, is refused before anything is downloaded, and
# the tab says that it is not a Storycreep instance.
func test_an_instance_that_declares_no_range_of_versions_is_refused():
	var instance := _instance()
	instance.routes["GET /version"] = {"status": 200, "headers": {"Content-Type": "application/json"},
		"body": JSON.stringify({"version": "1.0.0"})}
	_export(instance, R140, 1, Archives.release(PROJECT, R140))
	var dock: Control = await _dock(instance)
	await _review(dock, R140)
	assert_eq(dock.releases().review_text(), _messages.t("connection.error.not_storycreep",
		{"url": dock.connection().shown().instance.url}))
	assert_false(_requested(instance, "/export"), "no export is downloaded")
	assert_true(dock.releases().last_review().is_empty())


# A review of an upgrade compares the target with the game's own release at
# the target's version, which the cache keeps in place of the release at the
# files' version, as it keeps a release at one version. Once that entry is
# the release at the files' version again, as after Repair, the review is
# dropped, and the tab says so, rather than comparing two versions.
func test_a_review_whose_games_release_the_cache_replaces_is_dropped():
	var instance := _instance()
	instance.serve_version(1, 2)
	_export(instance, R140, 2, Archives.synthetic_release(PROJECT, R140))
	_export(instance, R130, 2, Archives.synthetic_release(PROJECT, R130, "1.3.0"))
	var dock: Control = await _dock(instance, _synthetic())
	await _review(dock, R140)
	assert_true(dock.changes().apply_enabled(), "the diff at version 2 is shown")
	# The diff, computed again, reads the entry that the fetch replaces, and
	# stops before it is removed, as Windows refuses to remove a file that is
	# open.
	var changes = dock.changes()
	var review: Dictionary = dock.releases().last_review()
	changes.show_review({})
	changes.show_review(review)
	assert_true(changes.computing())
	var computing := []
	dock.cache().clearing.connect(func(): computing.append(changes.computing()))
	assert_true(dock.cache().keep(PROJECT, R130, 1, Archives.zip_of(Archives.release(PROJECT, R130, "1.3.0"))).ok)
	assert_eq(computing, [false], "the diff stopped before the entry was replaced")
	assert_eq(dock.releases().review_text(), "The cache no longer holds the game's own release at the version of " +
		"the published format that release 1.4.0 is compared at. Review its changes again.")
	assert_true(dock.releases().last_review().is_empty())
	await wait_process_frames(2)
	assert_false(changes.computing())
	assert_false(changes.apply_enabled())


# A review of an upgrade whose game's own release at the target's version
# is gone from the cache, as another checkout's retention, which shares it,
# removed it before this dock read the files again, names the entry as its
# diff is computed again, and leaves Apply disabled, rather than comparing
# the target with a game that holds no files.
func test_a_games_release_gone_from_the_cache_is_named_not_compared_as_no_files():
	var instance := _instance()
	instance.serve_version(1, 2)
	_export(instance, R140, 2, Archives.synthetic_release(PROJECT, R140))
	_export(instance, R130, 2, Archives.synthetic_release(PROJECT, R130, "1.3.0"))
	var dock: Control = await _dock(instance, _synthetic())
	await _review(dock, R140)
	var review: Dictionary = dock.releases().last_review()
	assert_eq(String(review.from), CACHE.path_join(PROJECT).path_join(R130), "the game's release at version 2")
	assert_eq(Disk.remove_tree(String(review.from)), OK)
	var changes = dock.changes()
	changes.show_review({})
	changes.show_review(review)
	await wait_until(func(): return not changes.computing(), 30, "the diff is computed")
	assert_true(changes.diff().is_empty(), "no diff of a game without files")
	assert_false(changes.apply_enabled())
	assert_string_contains(changes.status_text(), "storycreep.json is missing. Clear the cache in the Status tab, " +
		"and review the release again.")


# _synthetic returns the addon's registry of versions with the synthetic
# version registered by its hook, outside the addon's project.
func _synthetic():
	var versions := SchemaVersions.new()
	var hook = load(ProjectSettings.globalize_path("res://").path_join(HOOK).simplify_path()).new()
	assert_eq(hook.register(versions), OK)
	return versions


# _instance returns a test instance over plain HTTP that serves the lists of
# the fixtures, and /version of version 1 alone.
func _instance() -> Node:
	var instance := FakeInstance.new()
	add_child_autofree(instance)
	assert_ne(instance.listen(), 0, "the instance listens")
	for fixture in ["list-workspaces", "list-projects-project-token", "list-releases"]:
		instance.serve(fixture)
	return instance


# _export has instance answer the export of the release snapshot_id at the
# version schema with a zip of files.
static func _export(instance: Node, snapshot_id: String, schema: int, files: Dictionary) -> void:
	instance.routes["GET /api/v1/projects/%s/snapshots/%s/export?schema=%d" % [PROJECT, snapshot_id, schema]] = {
		"status": 200, "headers": {"Content-Type": "application/zip"}, "body": Archives.zip_of(files)}


# _dock returns the dock connected to the project of the fixtures on
# instance, with the project's token, reading versions, or the addon's own,
# once its Releases tab lists the project's releases.
func _dock(instance: Node, versions = null) -> Control:
	assert_true(_settings.set_token(ConnectionSettings.instance_of(instance.url()).origin, PROJECT, _mine))
	Disk.write_file(FILE, JSON.stringify({"instanceUrl": instance.url(), "projectId": PROJECT}).to_utf8_buffer())
	var dock := Dock.new()
	add_child_autofree(dock)
	dock.setup(SUPPORTED, _messages, _settings, FILE, MANIFEST, CACHE, BACKUPS, INDEX, "res://storycreep/none.cfg",
			versions)
	dock.http().timeout_seconds = 10.0
	dock.releases().page_size = 2
	dock.releases().refresh()
	await wait_until(func(): return not dock.releases().cancel_enabled(), 15, "the lists are read")
	return dock


# _review reviews the release snapshot_id in dock, as Review changes does,
# and waits until its fetch and its diff end, and the diff is displayed.
func _review(dock: Control, snapshot_id: String) -> void:
	dock.releases().select_release(snapshot_id)
	dock.releases().review_changes()
	await wait_until(func(): return not dock.releases().cancel_enabled(), 15, "the review's fetch ends")
	await wait_until(func(): return not dock.changes().computing(), 30, "the diff is computed")
	await wait_process_frames(2)


func _requested(instance: Node, part: String) -> bool:
	return _count(instance, part) > 0


func _count(instance: Node, part: String) -> int:
	var n := 0
	for r in instance.requests + instance.unexpected:
		if String(r.path).find(part) >= 0:
			n += 1
	return n


static func _game() -> Dictionary:
	var out := {}
	for path in Disk.files_under(GAME):
		out[path] = Disk.hash_of_file(GAME.path_join(path))
	return out
