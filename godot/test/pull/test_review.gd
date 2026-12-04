extends GutTest

# The dock's review of a release and its Status tab (PRD §7.5 step 3,
# FR-SYNC-04, FR-SYNC-08, FR-GODOT-03 AC5, §8.2): Review changes fetches the
# release that the developer selected into the snapshot cache, from a test
# instance that serves the API's contract fixtures and the release's export,
# checks it before it keeps any of it, and lists the game's files that an
# apply of it would overwrite, writing nothing into the game; the Status tab
# shows the cache, prunes it to the developer's retention, and clears it,
# which changes nothing of the game.

const Dock := preload("res://addons/storycreep/editor/dock.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const ConnectionSettings := preload("res://addons/storycreep/editor/connection/connection_settings.gd")
const DeveloperSettings := preload("res://addons/storycreep/editor/connection/developer_settings.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const FakeInstance := preload("res://test/support/fake_instance.gd")
const FakeEditorSettings := preload("res://test/support/fake_editor_settings.gd")
const Archives := preload("res://test/support/archives.gd")

const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const OTHER_PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWQ"
# The releases of the fixtures, newest first.
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
const R130 := "snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9"
# The dock's connection settings, the game's files, which pin release 1.3.0,
# and the dock's snapshot cache in these tests, beside the game's project's
# own.
const FILE := "res://storycreep/connection.test.json"
const GAME := "res://storycreep/test-game"
const MANIFEST := "res://storycreep/test-game/storycreep.json"
const ROOT := "user://storycreep-test"
const CACHE := "user://storycreep-test/cache"
const SUPPORTED := {"major": 4, "minor": 4, "patch": 0, "status": "stable"}
# The request of the export of release 1.4.0, at version 1 of the published
# format, which the addon reads.
const EXPORT := "GET /api/v1/projects/prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP/snapshots/snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9/export?schema=1"

var _messages
var _editor
var _settings
var _mine := ""


static func _random_token() -> String:
	var b64 := Marshalls.raw_to_base64(Crypto.new().generate_random_bytes(32))
	return "scp_" + b64.replace("+", "-").replace("/", "_").trim_suffix("=")


func before_each():
	_mine = _random_token()
	_messages = Messages.new("en")
	_editor = FakeEditorSettings.new()
	_settings = DeveloperSettings.new(_editor)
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


# _instance returns a test instance over plain HTTP that serves the fixtures
# of names, and, unless export is false, the export of release 1.4.0.
func _instance(names: Array, export: bool = true) -> Node:
	var instance := FakeInstance.new()
	add_child_autofree(instance)
	assert_ne(instance.listen(), 0, "the instance listens")
	for name in names:
		instance.serve(name)
	if export:
		_export(instance, Archives.release(PROJECT, R140))
	return instance


# _export has instance answer the export of release 1.4.0 with a zip of
# files.
static func _export(instance: Node, files: Dictionary) -> void:
	instance.routes[EXPORT] = {"status": 200, "headers": {"Content-Type": "application/zip"},
		"body": Archives.zip_of(files)}


# _dock returns the dock in the editor of version, connected to the project
# of the fixtures on instance, with the project's token, whose Releases tab
# lists the project's releases, as Refresh does.
func _dock(instance: Node, version: Dictionary = SUPPORTED) -> Control:
	assert_true(_settings.set_token(ConnectionSettings.instance_of(instance.url()).origin, PROJECT, _mine))
	Disk.write_file(FILE, JSON.stringify({"instanceUrl": instance.url(), "projectId": PROJECT}).to_utf8_buffer())
	var dock := Dock.new()
	add_child_autofree(dock)
	dock.setup(version, _messages, _settings, FILE, MANIFEST, CACHE)
	dock.http().timeout_seconds = 10.0
	dock.releases().page_size = 2
	if dock.network_allowed:
		dock.releases().refresh()
		await _settle(dock.releases())
	return dock


# _settle waits until the tab's reads, its check, and its review's fetch
# have finished, and the diff that a review starts in the dock's Changes
# tab, which reads the cache's files and the game's, which a test then
# removes: Windows refuses to remove a file that the diff holds open.
func _settle(tab) -> void:
	await wait_until(func(): return not tab.cancel_enabled(), 15, "the tab's requests finish")
	var dock = tab.get_parent().get_parent() if tab.get_parent() != null else null
	if dock is Dock:
		await wait_until(func(): return not dock.changes().computing(), 30, "the diff is computed")
	await wait_process_frames(1)


# _game returns the hash of every file of the game, by its path.
static func _game() -> Dictionary:
	var out := {}
	for path in Disk.files_under(GAME):
		out[path] = Disk.hash_of_file(GAME.path_join(path))
	return out


# _flip changes one byte of the game's file path, as an edit by hand does.
static func _flip(path: String) -> void:
	var bytes := FileAccess.get_file_as_bytes(GAME.path_join(path))
	bytes[40] = bytes[40] ^ 1
	Disk.write_file(GAME.path_join(path), bytes)


func _paths(instance: Node) -> Array:
	var out := []
	for r in instance.requests + instance.unexpected:
		out.append("%s %s" % [r.method, r.path])
	return out


static func _path_of(fixture: String) -> String:
	var f: Dictionary = FakeInstance.fixture(fixture)
	return "%s %s" % [f.request.method, f.request.path]


# Review changes fetches the selected release into the cache, with the
# project's token, and checks it, asynchronously, with Cancel; then it lists
# the game's file that was changed by hand, by its path, as one that an apply
# will overwrite, and again as the project's files change. Nothing of the
# game changes, and the Status tab shows the release that the cache holds.
#
# Verifies: FR-SYNC-04/AC1, FR-GODOT-01/AC5
func test_review_fetches_the_release_and_lists_the_files_changed_by_hand():
	var instance := _instance(["list-workspaces", "list-projects-project-token", "list-releases"])
	_flip("boards/harbour-intro.json")
	var dock: Control = await _dock(instance)
	var tab = dock.releases()
	assert_false(tab.review_enabled(), "no release is selected")
	assert_null(tab.review_changes())
	tab.select_release(R140)
	assert_true(tab.review_enabled())
	var game := _game()
	var fetch = tab.review_changes()
	assert_not_null(fetch, "the release is downloaded")
	assert_true(tab.cancel_enabled(), "the download can be cancelled")
	assert_false(tab.review_enabled())
	assert_false(dock.status().clear_enabled(), "the cache is not cleared while a release is downloaded into it")
	assert_eq(tab.review_text(), "Downloading release 1.4.0…")
	await _settle(tab)
	var entry := ProjectSettings.globalize_path(CACHE.path_join(PROJECT).path_join(R140))
	assert_eq(tab.review_text(), "Release 1.4.0 is in the cache, at %s.\n" % entry +
			"The Changes tab shows what applying it would change.\n" +
			"1 file in res://storycreep/test-game/ was modified locally and will be overwritten:\n" +
			"boards/harbour-intro.json (changed)")
	assert_eq(_paths(instance).back(), EXPORT)
	var export: Dictionary = instance.requests.back()
	assert_eq(export.headers.authorization, "Bearer " + _mine)
	assert_eq(export.headers.accept, "application/zip, application/json")
	assert_true(dock.cache().lookup(PROJECT, R140, 1).ok, "the cache holds the release")
	assert_eq(tab.last_review().local.files.size(), 1)
	assert_eq(_game(), game, "the review writes nothing into the game")
	assert_true(dock.status().clear_enabled())
	assert_string_starts_with(dock.status().summary_text(), "The cache holds 1 release of 1 project, ")
	assert_string_ends_with(dock.status().summary_text(), " KiB, at %s." % ProjectSettings.globalize_path(CACHE))
	# A change of the project's files, which the editor's scan finds, is shown.
	_flip("project/settings.json")
	dock.reload()
	assert_eq(tab.review_text(), "Release 1.4.0 is in the cache, at %s.\n" % entry +
			"The Changes tab shows what applying it would change.\n" +
			"2 files in res://storycreep/test-game/ were modified locally and will be overwritten:\n" +
			"boards/harbour-intro.json (changed)\nproject/settings.json (changed)")
	assert_eq(tab.kept_releases(), [R130, R140], "retention keeps the pinned release and the one reviewed")
	# A release that the cache holds is reviewed again without downloading it:
	# only the instance's versions are read, which the review negotiates.
	instance.routes.erase(EXPORT)
	var requests: int = instance.requests.size()
	assert_not_null(tab.review_changes())
	await _settle(tab)
	assert_string_starts_with(tab.review_text(), "Release 1.4.0 is in the cache")
	assert_eq(instance.requests.size(), requests + 1)
	assert_eq(_paths(instance).back(), "GET /version", "the cache holds the release, so nothing is downloaded")
	assert_eq(instance.unexpected.size(), 0)
	# The review starts the diff in the Changes tab, which reads the game's
	# files that after_each removes.
	await _settle(tab)


# An archive whose member's path the path rules refuse is refused before
# anything of it is kept, and the dock names the path; so is an archive whose
# file is not of its manifest's hash, as one damaged in transit. Nothing of
# either is kept, and nothing of the game changes.
#
# Verifies: FR-GODOT-03/AC5
func test_a_refused_archive_is_named_and_nothing_is_kept():
	var instance := _instance(["list-workspaces", "list-projects-project-token", "list-releases"])
	var files := Archives.release(PROJECT, R140)
	files["../x.gd"] = "extends Node"
	_export(instance, files)
	var dock: Control = await _dock(instance)
	var tab = dock.releases()
	var game := _game()
	tab.select_release(R140)
	tab.review_changes()
	await _settle(tab)
	assert_eq(tab.review_text(), "Release 1.4.0 was not kept: its archive holds ../x.gd, a path with ... " +
			"Nothing was written.")
	assert_eq(Array(Disk.files_under(CACHE)), [], "nothing of the archive is kept")
	assert_eq(tab.last_review(), {})
	# A path that the manifest lists, of no member, is named as the manifest's.
	_export(instance, Archives.with_manifest(Archives.release(PROJECT, R140), func(m): m.files["../x.gd"] = m.files[
		"boards/empty.json"]))
	tab.review_changes()
	await _settle(tab)
	assert_eq(tab.review_text(), "Release 1.4.0 was not kept: its storycreep.json lists ../x.gd, a path with ... " +
			"Nothing was written.")
	assert_eq(Array(Disk.files_under(CACHE)), [])
	var damaged := Archives.release(PROJECT, R140)
	var board: PackedByteArray = damaged["boards/keepers-gate.json"].duplicate()
	board[20] = board[20] ^ 1
	damaged["boards/keepers-gate.json"] = board
	_export(instance, damaged)
	tab.review_changes()
	await _settle(tab)
	assert_eq(tab.review_text(), "Release 1.4.0 was not kept: its file boards/keepers-gate.json is not the one that " +
			"its storycreep.json records, as when a download is damaged. Nothing was written: review the changes again.")
	assert_eq(Array(Disk.files_under(CACHE)), [])
	assert_eq(_game(), game, "nothing of the game changes")
	assert_string_starts_with(dock.status().summary_text(), "The cache holds no release.")


# The instance's refusals of an export say what to do: a release that the
# instance no longer has, or that the token does not read, and a version of
# the published format that the instance does not export, which names both
# ranges and the side to update; an answer that is not a zip is not kept.
# None is tried again.
#
# Verifies: FR-GODOT-01/AC2
func test_the_refusals_of_an_export_say_what_to_do():
	var instance := _instance(["list-workspaces", "list-projects-project-token", "list-releases",
		"export-release-not-found"], false)
	var dock: Control = await _dock(instance)
	var tab = dock.releases()
	tab.select_release(R140)
	tab.review_changes()
	await _settle(tab)
	assert_eq(tab.review_text(), "The instance has no release 1.4.0 of the project, or the token cannot read it. " +
			"Refresh the releases.")
	instance.serve("export-release-schema-unsupported")
	tab.review_changes()
	await _settle(tab)
	assert_eq(tab.review_text(), "The instance cannot export release 1.4.0 at version 1 of the published format, " +
			"which this addon reads: it exports versions 2 to 3. Update the Storycreep addon.")
	instance.routes[EXPORT] = {"status": 200, "headers": {"Content-Type": "application/json"}, "body": "{}"}
	tab.review_changes()
	await _settle(tab)
	assert_eq(tab.review_text(), "Release 1.4.0 was not kept: the instance did not answer with a zip archive that " +
			"the addon reads. Nothing was written.")
	instance.routes[EXPORT] = {"status": 200, "headers": {"Content-Type": "application/zip"},
		"body": "not a zip".to_utf8_buffer()}
	tab.review_changes()
	await _settle(tab)
	assert_eq(tab.review_text(), "Release 1.4.0 was not kept: the instance did not answer with a zip archive that " +
			"the addon reads. Nothing was written.")
	var exports := _paths(instance).filter(func(p): return p == EXPORT)
	assert_eq(exports.size(), 4, "each review asks once")
	assert_eq(Array(Disk.files_under(CACHE)), [])


# A download that does not end leaves the editor's frames going on, and
# Cancel stops it, as a change of the connection does: nothing is kept, and
# the cache can be cleared again.
#
# Verifies: FR-GODOT-02/AC2
func test_a_download_that_does_not_end_is_cancelled():
	var instance := _instance(["list-workspaces", "list-projects-project-token", "list-releases"])
	instance.routes[EXPORT] = FakeInstance.HANG
	var dock: Control = await _dock(instance)
	var tab = dock.releases()
	tab.select_release(R140)
	var fetch = tab.review_changes()
	await wait_until(func(): return EXPORT in _paths(instance), 5, "the instance is asked")
	var frames := Engine.get_process_frames()
	await wait_seconds(0.5)
	assert_gt(Engine.get_process_frames() - frames, 5, "the editor's frames go on")
	assert_true(dock.cache().busy())
	assert_eq(dock.status().clear_cache().error, "busy")
	assert_eq(dock.status().result_text(), "A release is being downloaded into the cache. Clear the cache once " +
			"the download ends, or cancel it.")
	tab.cancel()
	assert_eq(tab.review_text(), "The download was cancelled.")
	await wait_process_frames(2)
	assert_false(fetch.running(), "the fetch no longer runs, cancelled")
	assert_false(dock.cache().busy())
	assert_true(dock.status().clear_enabled())
	assert_false(tab.cancel_enabled())
	tab.review_changes()
	await wait_until(func(): return _paths(instance).count(EXPORT) == 2, 5, "the instance is asked again")
	dock.connection().set_fields(instance.url(), OTHER_PROJECT)
	assert_false(dock.cache().busy(), "a change of the connection cancels the download")
	assert_eq(tab.review_text(), "")
	await wait_process_frames(10)
	assert_eq(tab.review_text(), "", "the cancelled download shows nothing more")
	assert_eq(Array(Disk.files_under(CACHE)), [])


# A game pulls the releases of its connection's project alone, so a release
# of another listed project is not reviewed until Use this project makes it
# the connection's.
func test_a_review_is_of_the_connections_project_alone():
	var instance := _instance(["list-workspaces", "list-projects", "list-releases"])
	assert_true(_settings.set_token(ConnectionSettings.instance_of(instance.url()).origin, "", _random_token()))
	var other: Dictionary = FakeInstance.fixture("list-releases").response.body
	other.items = [other.items[0].duplicate()]
	other.items[0].project_id = OTHER_PROJECT
	other.next_cursor = ""
	instance.routes["GET /api/v1/projects/%s/snapshots?status=ready&limit=2" % OTHER_PROJECT] = {"status": 200,
		"headers": {"Content-Type": "application/json"}, "body": JSON.stringify(other)}
	var dock: Control = await _dock(instance)
	var tab = dock.releases()
	tab.select_project(OTHER_PROJECT)
	await _settle(tab)
	tab.select_release(other.items[0].id)
	assert_false(tab.review_enabled())
	assert_eq(tab._review_button.tooltip_text, "Press Use this project first: a game pulls the releases of the " +
			"project of its connection.")
	assert_null(tab.review_changes())
	await wait_process_frames(5)
	assert_false(EXPORT in _paths(instance))
	assert_eq(instance.unexpected.size(), 0)


# Clear cache removes every release that the cache holds, and changes
# nothing of the game: its files, what they pin, and which of them were
# changed by hand stay as they were, and the review that the Releases tab
# showed says that its release is gone, which a review downloads again.
#
# Verifies: FR-SYNC-08/AC1
func test_clear_cache_changes_nothing_of_the_game():
	var instance := _instance(["list-workspaces", "list-projects-project-token", "list-releases"])
	_flip("boards/empty.json")
	var dock: Control = await _dock(instance)
	var tab = dock.releases()
	tab.select_release(R140)
	tab.review_changes()
	await _settle(tab)
	var game := _game()
	var pin: String = tab.pin_text()
	var local: Dictionary = tab.last_review().local
	assert_eq(dock.status().clear_cache(), {"ok": true, "snapshots": 1})
	assert_eq(dock.status().result_text(), "Removed 1 release from the cache. Nothing in the game changed.")
	assert_false(DirAccess.dir_exists_absolute(CACHE), "the cache is gone")
	assert_eq(_game(), game, "every file of the game is as it was")
	assert_eq(tab.pin_text(), pin)
	assert_eq(tab.review_text(), "The cache no longer holds release 1.4.0. Review its changes again.")
	assert_string_starts_with(dock.status().summary_text(), "The cache holds no release.")
	dock.reload()
	assert_eq(tab.pin_text(), pin)
	tab.review_changes()
	await _settle(tab)
	assert_eq(_paths(instance).count(EXPORT), 2, "a review downloads the release again")
	assert_eq(tab.last_review().local, local, "the files changed by hand are found as before")


# A review whose release the cache no longer holds whole, as after a Clear
# cache that stopped part of the way, at a file that another program holds
# open, which leaves the entry's directory, is forgotten too, and the tab
# says so.
func test_a_review_of_a_release_removed_in_part_is_forgotten():
	var instance := _instance(["list-workspaces", "list-projects-project-token", "list-releases"])
	var dock: Control = await _dock(instance)
	var tab = dock.releases()
	tab.select_release(R140)
	tab.review_changes()
	await _settle(tab)
	assert_false(tab.last_review().is_empty())
	# A removal takes an entry's own files before those below them.
	var entry := CACHE.path_join(PROJECT).path_join(R140)
	DirAccess.remove_absolute(entry.path_join("cache.json"))
	DirAccess.remove_absolute(entry.path_join("storycreep.json"))
	dock.cache().changed.emit()
	assert_true(DirAccess.dir_exists_absolute(entry))
	assert_eq(tab.review_text(), "The cache no longer holds release 1.4.0. Review its changes again.")
	assert_eq(tab.last_review(), {})
	assert_eq(tab.kept_releases(), [R130], "retention no longer keeps the release")
	# Another checkout of the game, which shares user://, clears the cache,
	# which this editor's cache does not tell: the dock finds it as it reads
	# the project's files again, in the review and in the Status tab, shown.
	tab.review_changes()
	await _settle(tab)
	assert_false(tab.last_review().is_empty())
	var status = dock.status()
	status.get_parent().current_tab = status.get_index()
	assert_string_starts_with(status.summary_text(), "The cache holds 1 release of 1 project, ")
	assert_true(Disk.remove_tree(CACHE) == OK)
	assert_string_starts_with(status.summary_text(), "The cache holds 1 release", "the tab has not looked again yet")
	dock.reload()
	assert_eq(tab.review_text(), "The cache no longer holds release 1.4.0. Review its changes again.")
	assert_eq(tab.last_review(), {})
	assert_string_starts_with(status.summary_text(), "The cache holds no release.")


# The Status tab sets how many releases of each project the cache keeps, as
# the developer's editor settings keep it, 10 by default, and prunes the
# cache to it at once, those fetched longest ago first, never the release
# that the game pins, which was fetched first here; a review's download
# prunes the cache to it too, keeping the pinned release and the one
# reviewed.
#
# Verifies: FR-SYNC-08/AC2
func test_the_status_tab_sets_the_retention_and_prunes_at_once():
	var instance := _instance(["list-workspaces", "list-projects-project-token", "list-releases"])
	var dock: Control = await _dock(instance)
	var cache = dock.cache()
	var status = dock.status()
	assert_eq(status.retention(), 10)
	assert_eq(_settings.cache_retention(), 10)
	var older := []
	for n in 4:
		older.append("snp_01HQ8ZE0A1B2C3D4E5F6G7H8%02d" % n)
	for id in [R130] + older:
		assert_true(cache.keep(PROJECT, id, 1, Archives.zip_of(Archives.release(PROJECT, id)),
				100.0 + cache.entries().size()).ok)
	assert_eq(status.set_retention(2), [older[0], older[1], older[2]])
	assert_eq(status.result_text(), "Removed 3 releases from the cache.")
	assert_eq(_settings.cache_retention(), 2)
	assert_eq(status.retention(), 2)
	var ids := []
	for entry in cache.entries(PROJECT):
		ids.append(entry.snapshot_id)
	assert_eq(ids, [R130, older[3]], "the pinned release stays")
	assert_string_starts_with(status.summary_text(), "The cache holds 2 releases of 1 project, ")
	assert_eq(status.set_retention(3), [])
	assert_eq(status.result_text(), "", "a change that removes nothing shows no earlier removal")
	status.set_retention(1)
	var tab = dock.releases()
	tab.select_release(R140)
	tab.review_changes()
	await _settle(tab)
	ids = []
	for entry in cache.entries(PROJECT):
		ids.append(entry.snapshot_id)
	assert_eq(ids, [R130, R140], "a review keeps the pinned release and the one reviewed")
	status.set_retention(10)
	assert_false(_editor.has_setting(DeveloperSettings.CACHE_RETENTION), "the default is no setting")
	status.set_retention(0)
	assert_eq(status.retention(), 1)
	status.set_retention(500)
	assert_eq(status.retention(), DeveloperSettings.RETENTION_MAX)


# Retention keeps the release that the game's files pin as they are now, not
# as the dock last read them: a checkout of another branch, while the editor
# is not in focus, which the editor finds only once it is again, may change
# the pin before a review's download ends, or the developer changes the
# retention.
#
# Verifies: FR-SYNC-08/AC2
func test_retention_keeps_the_release_that_the_files_pin_now():
	var instance := _instance(["list-workspaces", "list-projects-project-token", "list-releases"])
	var dock: Control = await _dock(instance)
	var cache = dock.cache()
	var older := "snp_01HQ8ZE0A1B2C3D4E5F6G7H800"
	for id in [older, R130]:
		assert_true(cache.keep(PROJECT, id, 1, Archives.zip_of(Archives.release(PROJECT, id)),
				100.0 + cache.entries().size()).ok)
	var tab = dock.releases()
	var pin: String = tab.pin_text()
	Archives.write_game(GAME, Archives.release(PROJECT, older, "1.0.0"))
	assert_eq(tab.pin_text(), pin, "the dock has not read the files again")
	assert_eq(tab.kept_releases(), [older])
	assert_eq(dock.status().set_retention(1), [R130], "the release that the files pinned before is not kept")
	tab.select_release(R140)
	tab.review_changes()
	await _settle(tab)
	var ids := []
	for entry in cache.entries(PROJECT):
		ids.append(entry.snapshot_id)
	assert_eq(ids, [older, R140], "a review's download keeps the release that the files pin now")


# In an editor older than the minimum, Review changes, which reaches the
# network, is disabled, and the Status tab, which does not, works.
#
# Verifies: FR-GODOT-10/AC2
func test_an_unsupported_editor_reviews_nothing():
	var instance := _instance(["list-workspaces"])
	var dock: Control = await _dock(instance, {"major": 4, "minor": 2, "patch": 2, "status": "stable"})
	var tab = dock.releases()
	assert_false(tab.review_enabled())
	assert_null(tab.review_changes())
	assert_true(dock.status().clear_enabled())
	assert_true(dock.status().clear_cache().ok)
	await wait_seconds(0.2)
	assert_eq(instance.requests.size() + instance.unexpected.size(), 0)
