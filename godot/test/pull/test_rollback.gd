extends GutTest

# Rollback (PRD FR-SYNC-05, §7.6): Roll back to… in the Releases tab lists
# the releases of the connection's project that the game held before, as the
# local version index records them, and reviews the one picked through the
# same flow as a pull, from the snapshot cache where it holds it, without the
# network, and else downloaded; its diff describes the reverse change, and
# its apply moves the pin back, after which Validate passes.

const Dock := preload("res://addons/storycreep/editor/dock.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const ConnectionSettings := preload("res://addons/storycreep/editor/connection/connection_settings.gd")
const DeveloperSettings := preload("res://addons/storycreep/editor/connection/developer_settings.gd")
const SnapshotCache := preload("res://addons/storycreep/editor/pull/snapshot_cache.gd")
const VersionIndex := preload("res://addons/storycreep/editor/pull/version_index.gd")
const Recovery := preload("res://addons/storycreep/editor/pull/recovery.gd")
const Validate := preload("res://addons/storycreep/editor/validate/validate.gd")
const EntityDiff := preload("res://addons/storycreep/editor/diff/entity_diff.gd")
const LocalPin := preload("res://addons/storycreep/editor/releases/local_pin.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const SchemaVersions := preload("res://addons/storycreep/runtime/schema_versions.gd")
const FakeInstance := preload("res://test/support/fake_instance.gd")
const FakeEditorSettings := preload("res://test/support/fake_editor_settings.gd")
const Archives := preload("res://test/support/archives.gd")

const HOOK := "../testdata/synthetic-schema/register.gd"
const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
const R130 := "snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9"
const R120 := "snp_01HQ8ZE0A1B2C3D4E5F6G7H8J9"
const FILE := "res://storycreep/connection.test.json"
const GAME := "res://storycreep/test-game"
const MANIFEST := "res://storycreep/test-game/storycreep.json"
const ROOT := "user://storycreep-test"
const CACHE := "user://storycreep-test/cache"
const BACKUPS := "user://storycreep-test/backup"
const INDEX := "user://storycreep-test/index.jsonl"
const SUPPORTED := {"major": 4, "minor": 4, "patch": 0, "status": "stable"}
const EXPORT_140 := "GET /api/v1/projects/prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP/snapshots/snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9/export?schema=1"
const EXPORT_130 := "GET /api/v1/projects/prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP/snapshots/snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9/export?schema=1"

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
	# The game held release 1.3.0, which the index records, and the cache
	# holds, as its pull left them.
	Archives.write_game(GAME, Archives.release(PROJECT, R130, "1.3.0"))
	assert_eq(VersionIndex.record(PROJECT, R130, "1.3.0", 1, INDEX), OK)
	assert_true(SnapshotCache.new(CACHE).keep(PROJECT, R130, 1, Archives.zip_of(Archives.release(PROJECT, R130,
		"1.3.0"))).ok)


func after_each():
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	if FileAccess.file_exists(FILE):
		DirAccess.remove_absolute(FILE)
	if DirAccess.dir_exists_absolute("res://storycreep") and DirAccess.get_files_at("res://storycreep").is_empty() \
			and DirAccess.get_directories_at("res://storycreep").is_empty():
		DirAccess.remove_absolute("res://storycreep")
	assert_eq(_messages.problems.size(), 0, str(_messages.problems))


# Roll back to… lists the releases of the connection's project that the
# version index records, each once, those applied last first, but the one
# that the files pin, and needs no network to list them.
func test_roll_back_lists_the_releases_that_the_game_held_before():
	var instance := _instance()
	var dock: Control = await _dock(instance)
	var tab = dock.releases()
	assert_eq(tab.rollback_versions(), [], "the game holds the one release of the index")
	assert_true(tab.rollback_enabled())
	await _apply_140(dock)
	assert_eq(VersionIndex.record(PROJECT, R120, "1.2.0", 1, INDEX, 1.0), OK)
	assert_eq(VersionIndex.record(PROJECT, R130, "1.3.0", 1, INDEX), OK)
	assert_eq(VersionIndex.record(PROJECT, R140, "1.4.0", 1, INDEX), OK)
	# A line changed by hand whose ID is no release's, which a request would
	# name, is not listed.
	assert_eq(VersionIndex.record(PROJECT, "../../workspaces?x=", "9.9.9", 1, INDEX), OK)
	var listed := []
	for entry in tab.rollback_versions():
		listed.append([entry.snapshotId, entry.version])
	assert_eq(listed, [[R130, "1.3.0"], [R120, "1.2.0"]], "newest first, each once, but the pinned 1.4.0")
	assert_null(tab.roll_back(R140), "the pinned release is no rollback")
	assert_eq(tab.review_text(), "That release is not in this computer's history of the project's applies. Open " +
		"Roll back to… again.")


# With the release in the cache, a rollback completes with the network
# unreachable: the instance is gone, and Roll back to… 1.3.0 reviews it from
# the cache, without a request, shows its diff, which describes the reverse
# change of the pull of 1.4.0, enables Apply, and applies it, still without
# the network.
#
# Verifies: FR-SYNC-05/AC1, FR-SYNC-05/AC2
func test_a_rollback_with_a_warm_cache_needs_no_network():
	var instance := _instance()
	var dock: Control = await _dock(instance)
	var forward: Dictionary = await _apply_140(dock)
	var url: String = instance.url()
	remove_child(instance)
	instance.free()
	var tab = dock.releases()
	assert_eq(dock.connection().shown().instance.url, url, "the connection still names the instance, unreachable")
	var fetch = tab.roll_back(R130)
	assert_not_null(fetch)
	await _settle(dock)
	assert_string_starts_with(tab.review_text(), "Release 1.3.0, which the game held before, is in the cache, at ")
	var changes = dock.changes()
	assert_true(changes.diff_shown(), "the diff is shown")
	assert_true(changes.apply_enabled(), "Apply is enabled")
	var back: Dictionary = changes.diff()
	assert_eq(String(back.from.get("version", "")), "1.4.0")
	assert_eq(String(back.to.get("version", "")), "1.3.0")
	assert_eq([back.summary.added, back.summary.removed, back.summary.modified, back.summary.moved],
		[forward.summary.removed, forward.summary.added, forward.summary.modified, forward.summary.moved],
		"what the pull added the rollback removes, and what it removed the rollback adds")
	var reversed := 0
	var before := _changes_of(forward)
	var after := _changes_of(back)
	assert_eq(after.keys().size(), before.keys().size())
	for id in before:
		var f: Dictionary = before[id]
		var b: Dictionary = after.get(id, {})
		var opposite := {EntityDiff.ADDED: EntityDiff.REMOVED, EntityDiff.REMOVED: EntityDiff.ADDED}
		assert_eq(String(b.get("change", "")), opposite.get(f.change, f.change), id)
		for field in f.get("fields", []):
			for g in b.get("fields", []):
				if g.field == field.field and field.has("before") and field.has("after"):
					assert_eq([g.get("before"), g.get("after")], [field.after, field.before], "%s %s" % [id, field.field])
					reversed += 1
	assert_gt(reversed, 0, "a field's change is shown reversed")
	assert_true(changes.open_apply())
	assert_eq(changes.apply_dialog().title, "Roll back to release 1.3.0")
	assert_string_starts_with(changes.apply_dialog_text(), "Roll the files in res://storycreep/test-game/ back to " +
		"release 1.3.0, which the game held before?")
	changes.apply_dialog().get_ok_button().pressed.emit()
	assert_true(changes.apply_text().begins_with("Release 1.3.0 was applied"), changes.apply_text())
	assert_eq(LocalPin.read(MANIFEST).snapshot_id, R130, "the rollback completes with the network unreachable")
	await _settle(dock)


# After a rollback, the manifest's pin, its files' hashes, and the files on
# disk agree, as Validate checks them: the pin is release 1.3.0 again, the
# version index records it last, and the files are the release's, byte for
# byte.
#
# Verifies: FR-SYNC-05/AC3
func test_after_a_rollback_the_pin_hashes_and_files_agree():
	var instance := _instance()
	var dock: Control = await _dock(instance)
	await _apply_140(dock)
	assert_eq(LocalPin.read(MANIFEST).snapshot_id, R140)
	dock.releases().roll_back(R130)
	await _settle(dock)
	var changes = dock.changes()
	assert_true(changes.open_apply())
	changes.apply_dialog().get_ok_button().pressed.emit()
	assert_true(changes.apply_text().begins_with("Release 1.3.0 was applied"), changes.apply_text())
	var pin := LocalPin.read(MANIFEST)
	assert_eq([pin.state, pin.snapshot_id, pin.version], [LocalPin.RELEASE, R130, "1.3.0"], "the pin moved back")
	assert_eq(Recovery.consistent(GAME), {"ok": true})
	var validated := Validate.run(GAME, null, "res://storycreep/none.cfg", "res://storycreep", Callable(), FILE)
	assert_true(validated.ok, str(validated.errors))
	assert_eq(validated.manifest.snapshot_id, R130)
	var release := Archives.release(PROJECT, R130, "1.3.0")
	for path in release:
		assert_eq(Disk.hash_of_file(GAME.path_join(path)), Disk.hash_of(release[path]), path)
	assert_eq(VersionIndex.read(INDEX).projects[PROJECT].back().snapshotId, R130, "the index records it last")


# A rollback whose release the cache no longer holds downloads it again, as a
# pull does; with neither the cache nor the network, it says so, and nothing
# changes.
func test_a_rollback_without_the_cache_downloads_it_or_changes_nothing():
	var instance := _instance()
	instance.routes[EXPORT_130] = {"status": 200, "headers": {"Content-Type": "application/zip"},
		"body": Archives.zip_of(Archives.release(PROJECT, R130, "1.3.0"))}
	var dock: Control = await _dock(instance)
	await _apply_140(dock)
	assert_eq(dock.status().clear_cache().ok, true)
	dock.releases().roll_back(R130)
	await _settle(dock)
	assert_true(EXPORT_130 in _paths(instance), "the release is downloaded again")
	assert_true(dock.changes().apply_enabled())

	assert_eq(dock.status().clear_cache().ok, true)
	remove_child(instance)
	instance.free()
	var before := _game()
	dock.releases().roll_back(R130)
	await _settle(dock)
	var offline := "The cache does not hold release 1.3.0 whole, at a version of the published format that this " + \
		"addon reads, and the instance cannot be reached, so it cannot be fetched. Nothing changed."
	assert_eq(dock.releases().review_text(), offline)
	assert_true(dock.releases().last_review().is_empty())
	assert_false(dock.changes().apply_enabled())
	assert_eq(_game(), before, "nothing changed")

	# An entry of the release that is not whole, as one damaged on disk, is no
	# rollback from the cache either, which the tab says as it says of none.
	var cache := SnapshotCache.new(CACHE)
	assert_true(cache.keep(PROJECT, R130, 1, Archives.zip_of(Archives.release(PROJECT, R130, "1.3.0"))).ok)
	Disk.write_file(cache.entry_dir(PROJECT, R130).path_join("boards/empty.json"), "{}".to_utf8_buffer())
	dock.releases().roll_back(R130)
	await _settle(dock)
	assert_eq(dock.releases().review_text(), offline)
	assert_true(dock.releases().last_review().is_empty())
	assert_eq(_game(), before, "nothing changed")


# A rollback from the cache reaches no instance, not even for the game's own
# release, where the game's files are at another version of the published
# format than the cache holds the release at, as after an upgrade: the
# Changes tab then compares the files one by one, and says that the cache
# does not hold the game's release at that version.
func test_a_rollback_from_the_cache_fetches_nothing_for_the_games_release():
	var versions := SchemaVersions.new()
	var hook = load(ProjectSettings.globalize_path("res://").path_join(HOOK).simplify_path()).new()
	assert_eq(hook.register(versions), OK)
	Disk.remove_tree(GAME)
	Archives.write_game(GAME, Archives.synthetic_release(PROJECT, R140))
	var instance := _instance()
	instance.serve_version(1, 2)
	var dock: Control = await _dock(instance, versions)
	var requests: int = instance.requests.size() + instance.unexpected.size()
	assert_not_null(dock.releases().roll_back(R130))
	await _settle(dock)
	assert_eq(instance.requests.size() + instance.unexpected.size(), requests, "no request")
	assert_string_starts_with(dock.releases().review_text(), "Release 1.3.0, which the game held before, is in the cache")
	var changes = dock.changes()
	assert_true(changes.diff().is_empty(), "no entity diff")
	assert_false(changes.file_comparison().is_empty())
	assert_string_ends_with(changes.status_text(), "The cache does not hold release 1.4.0, which the game's files " +
		"hold at version 2 of the published format, at version 1, and a rollback from the cache reaches no instance.")
	assert_true(changes.apply_enabled())
	assert_true(changes.open_apply())
	assert_true(changes.apply_dialog().asks_acknowledgement())


# _apply_140 reviews release 1.4.0, of the diff corpus's set texts, in dock,
# and applies it, as the developer does, and returns its diff, the change
# from release 1.3.0.
func _apply_140(dock: Control) -> Dictionary:
	dock.releases().select_release(R140)
	dock.releases().review_changes()
	await _settle(dock)
	var changes = dock.changes()
	assert_true(changes.diff_shown(), "the diff of 1.4.0 is shown")
	var forward: Dictionary = changes.diff()
	assert_true(changes.open_apply())
	changes.apply_dialog().get_ok_button().pressed.emit()
	assert_true(changes.apply_text().begins_with("Release 1.4.0 was applied"), changes.apply_text())
	await _settle(dock)
	return forward


# _instance returns a test instance over plain HTTP that serves the lists of
# the fixtures, and the export of release 1.4.0, of the diff corpus's set
# texts.
func _instance() -> Node:
	var instance := FakeInstance.new()
	add_child_autofree(instance)
	assert_ne(instance.listen(), 0, "the instance listens")
	for fixture in ["list-workspaces", "list-projects-project-token", "list-releases"]:
		instance.serve(fixture)
	instance.routes[EXPORT_140] = {"status": 200, "headers": {"Content-Type": "application/zip"},
		"body": Archives.zip_of(Archives.release_of("texts", PROJECT, R140))}
	return instance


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


# _settle waits until the Releases tab's fetch and the Changes tab's diff end,
# and the diff is displayed.
func _settle(dock: Control) -> void:
	await wait_until(func(): return not dock.releases().cancel_enabled(), 15, "the review's fetch ends")
	await wait_until(func(): return not dock.changes().computing(), 30, "the diff is computed")
	await wait_process_frames(2)


# _changes_of returns the changes of the diff d, of the project's and of
# each board's, by their entities' IDs.
static func _changes_of(d: Dictionary) -> Dictionary:
	var out := {}
	var p: Dictionary = d.project
	for list in [p.variables, p.componentTypes, p.attributes, p.components]:
		for e in list:
			out[e.id] = e
	for b in d.boards:
		if b.has("change"):
			out[b.board.id] = b
		for e in b.changes:
			out[e.id] = e
	return out


func _paths(instance: Node) -> Array:
	var out := []
	for r in instance.requests + instance.unexpected:
		out.append("%s %s" % [r.method, r.path])
	return out


static func _game() -> Dictionary:
	var out := {}
	for path in Disk.files_under(GAME):
		out[path] = Disk.hash_of_file(GAME.path_join(path))
	return out
