extends GutTest

# The dock's Releases tab (PRD FR-GODOT-02, FR-SYNC-03, §7.5): the
# workspaces, projects, and releases that a token reads from test instances
# that serve the API's contract fixtures, the release that the game's files
# pin, and the check for updates, which the developer may have made
# automatically, and which reads the newest release's details alone and
# writes nothing into the game.

const Dock := preload("res://addons/storycreep/editor/dock.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const ConnectionSettings := preload("res://addons/storycreep/editor/connection/connection_settings.gd")
const DeveloperSettings := preload("res://addons/storycreep/editor/connection/developer_settings.gd")
const FakeInstance := preload("res://test/support/fake_instance.gd")
const FakeEditorSettings := preload("res://test/support/fake_editor_settings.gd")

const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const OTHER_PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWQ"
const WORKSPACE := "ws_01HQ8Z1A3B5C7D9EFGHJKMNPQR"
# The releases of the fixtures, newest first, and one newer than any.
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
const R130 := "snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9"
const R150 := "snp_01HQ8ZH0A1B2C3D4E5F6G7H8J9"
# The dock's connection settings and the manifest of the game's files in
# these tests, beside the game's project's own.
const FILE := "res://storycreep/connection.test.json"
const MANIFEST := "res://storycreep/storycreep.test.json"
const SUPPORTED := {"major": 4, "minor": 4, "patch": 0, "status": "stable"}

const UPDATE := "Release 1.4.0 available — currently pinned to 1.3.0."

var _messages
var _editor
var _settings
# The tokens of a test, which each test makes anew, at random, so that no file
# of the project holds one.
var _mine := ""
var _others := ""
var _shared := ""


static func _random_token() -> String:
	var b64 := Marshalls.raw_to_base64(Crypto.new().generate_random_bytes(32))
	return "scp_" + b64.replace("+", "-").replace("/", "_").trim_suffix("=")


func before_each():
	_mine = _random_token()
	_others = _random_token()
	_shared = _random_token()
	_messages = Messages.new("en")
	_editor = FakeEditorSettings.new()
	_settings = DeveloperSettings.new(_editor)


func after_each():
	for path in [FILE, MANIFEST]:
		if FileAccess.file_exists(path):
			DirAccess.remove_absolute(path)
	if DirAccess.dir_exists_absolute("res://storycreep") and DirAccess.get_files_at("res://storycreep").is_empty() \
			and DirAccess.get_directories_at("res://storycreep").is_empty():
		DirAccess.remove_absolute("res://storycreep")
	assert_eq(_messages.problems.size(), 0, str(_messages.problems))


# _instance returns a test instance over plain HTTP that serves the fixtures
# of names.
func _instance(names: Array) -> Node:
	var instance := FakeInstance.new()
	add_child_autofree(instance)
	assert_ne(instance.listen(), 0, "the instance listens")
	for name in names:
		instance.serve(name)
	return instance


# _dock returns the dock in the editor of version, with the developer's
# settings of the test, the connection settings of the file at path, FILE
# unless a test names another, and the manifest MANIFEST, whose Releases tab
# lists two releases a page, as the fixtures do.
func _dock(version: Dictionary = SUPPORTED, path: String = FILE) -> Control:
	var dock := Dock.new()
	add_child_autofree(dock)
	dock.setup(version, _messages, _settings, path, MANIFEST)
	dock.http().timeout_seconds = 10.0
	dock.releases().page_size = 2
	return dock


# _settle waits until the tab's reads and its check have finished.
func _settle(tab) -> void:
	await wait_until(func(): return not tab.cancel_enabled(), 15, "the tab's requests finish")
	await wait_process_frames(1)


func _keep_token(url: String, project: String, token: String) -> void:
	assert_true(_settings.set_token(ConnectionSettings.instance_of(url).origin, project, token))


# _write_connection writes FILE, the connection settings of url and project,
# as a game's repository holds them.
func _write_connection(url: String, project: String = PROJECT) -> void:
	_write(FILE, JSON.stringify({"instanceUrl": url, "projectId": project}))


# _pin writes MANIFEST, the manifest of the files of release version, by its
# ID id, of the project project_id named name, as a pull writes it.
func _pin(id: String, version: String, project_id: String = PROJECT, name: String = "The Lighthouse Keeper") -> void:
	_write(MANIFEST, JSON.stringify({
		"astVersion": 1,
		"boards": [],
		"counts": {"boards": 0, "components": 0, "connections": 0, "nodes": 0, "variables": 0},
		"files": {},
		"generator": {"name": "storycreep", "version": "0.9.0"},
		"project": {"id": project_id, "name": name, "slug": "the-lighthouse-keeper"},
		"schemaVersion": 1,
		"snapshot": {"channel": "release", "contentHash": "sha256:" + "0".repeat(64), "id": id,
			"note": "", "publishedAt": "2026-11-20T09:30:00Z", "version": version},
	}))


func _write(path: String, text: String) -> void:
	DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	var f := FileAccess.open(path, FileAccess.WRITE)
	f.store_string(text)
	f.close()


func _paths(instance: Node) -> Array:
	var out := []
	for r in instance.requests + instance.unexpected:
		out.append("%s %s" % [r.method, r.path])
	return out


static func _path_of(fixture: String) -> String:
	var f: Dictionary = FakeInstance.fixture(fixture)
	return "%s %s" % [f.request.method, f.request.path]


# _answer returns the answer of a route of the test's instance with the body
# body, as JSON.
static func _answer(status: int, body) -> Dictionary:
	return {"status": status, "headers": {"Content-Type": "application/json"}, "body": JSON.stringify(body)}


# _newest_answer returns the answer of a check for updates that finds the
# release 1.5.0, newer than the fixtures'.
static func _newest_answer() -> Dictionary:
	var body: Dictionary = FakeInstance.fixture("list-newest-release").response.body
	body.items[0].id = R150
	body.items[0].version = "1.5.0"
	body.next_cursor = Marshalls.utf8_to_base64(JSON.stringify({"id": R150})).replace("=", "")
	return _answer(200, body)


func _focus(dock: Control) -> void:
	dock.notification(Node.NOTIFICATION_APPLICATION_FOCUS_IN)


# _hashes returns the SHA-256 of every file under dir, hidden ones too, by
# its path, but for the editor's own cache, .godot.
func _hashes(dir: String) -> Dictionary:
	var out := {}
	var d := DirAccess.open(dir)
	if d == null:
		return out
	d.include_hidden = true
	for file in d.get_files():
		out[dir.path_join(file)] = FileAccess.get_sha256(dir.path_join(file))
	for sub in d.get_directories():
		if dir == "res://" and sub == ".godot":
			continue
		out.merge(_hashes(dir.path_join(sub)))
	return out


# The rows of the fixtures' releases, newest first, as the tab shows them.
static func _rows() -> Array:
	return [
		["1.4.0", "2026-11-29 17:45", "Tomáš Novák", "Harbour intro + keeper gate",
			"4 boards, 120 nodes, 140 connections, 15 variables, 3 components"],
		["1.3.0 (pinned)", "2026-11-20 09:30", "Hana Dvořáková", "The keeper's first meeting",
			"3 boards, 88 nodes, 101 connections, 12 variables, 3 components"],
		["1.2.0", "2026-11-10 14:05", "Tomáš Novák", "Lantern puzzle",
			"3 boards, 64 nodes, 77 connections, 9 variables, 2 components"],
		["1.0.0", "2026-11-01 08:00", "A former member", "First release",
			"2 boards, 26 nodes, 30 connections, 4 variables, 1 component"],
	]


# A token narrowed to one project lists its workspace and that project alone,
# and the project's releases, newest first, a page at a time, with their
# versions, when and by whom they were published, their notes' first lines,
# and their counts, and the release that the files pin marked, with whether
# a newer one exists. Every request carries the project's token.
#
# Verifies: FR-GODOT-02/AC1, FR-GODOT-01/AC5
func test_a_project_token_lists_its_project_and_its_releases():
	var instance := _instance(["list-workspaces", "list-projects-project-token", "list-releases",
		"list-releases-older"])
	_keep_token(instance.url(), PROJECT, _mine)
	_pin(R130, "1.3.0")
	var dock := _dock()
	var tab = dock.releases()
	dock.connection().set_fields(instance.url(), PROJECT)
	assert_eq(tab.pin_text(), "The game holds release 1.3.0 of The Lighthouse Keeper, which %s pins." % MANIFEST)
	assert_not_null(tab.refresh(), "the refresh starts")
	assert_true(tab.cancel_enabled(), "a read in progress can be cancelled")
	await _settle(tab)
	assert_eq(tab.result_text(), "")
	assert_eq(tab.workspace_names(), ["Harbour Games"])
	assert_eq(tab.project_names(), ["The Lighthouse Keeper"])
	assert_eq([tab.selected_workspace(), tab.selected_project()], [WORKSPACE, PROJECT])
	assert_eq(tab.release_rows(), _rows().slice(0, 2))
	assert_eq(tab.pinned_row(), 1)
	assert_eq(tab.update_text(), UPDATE)
	assert_false(tab.use_enabled(), "the project is the connection's already")
	assert_true(tab.older_enabled(), "the project has older releases")
	var first: TreeItem = tab._tree.get_root().get_child(0)
	first.select(0)
	assert_not_null(tab.show_older(), "the older releases are read")
	await _settle(tab)
	assert_eq(tab.release_rows(), _rows())
	assert_true(is_instance_valid(first) and tab._tree.get_selected() == first,
			"the older releases are added below the rows shown, which stay as the developer selected them")
	assert_eq(tab.pinned_row(), 1)
	assert_false(tab.older_enabled(), "the last page has no older one")
	# A change of the project's files that leaves the manifest as it was, as
	# every save of a scene, leaves the rows as the developer selected them.
	var row: TreeItem = tab._tree.get_root().get_child(3)
	row.select(0)
	assert_true(tab._tree.get_selected() == row, "the developer selects a release")
	dock.reload()
	# A freed item equals null, as get_selected of a tree shown again is.
	assert_true(is_instance_valid(row) and tab._tree.get_selected() == row, "the selected release stays selected")
	_pin(R140, "1.4.0")
	dock.reload()
	assert_eq(tab.pinned_row(), 0, "a pull, which changes the manifest, marks its release")
	assert_eq(tab.release_rows()[0][0], "1.4.0 (pinned)")
	assert_eq(tab.update_text(), "Release 1.4.0 is the newest, and the game is pinned to it.")
	assert_eq(_paths(instance), [_path_of("list-workspaces"), _path_of("list-projects-project-token"),
		_path_of("list-releases"), _path_of("list-releases-older")])
	assert_eq(instance.authorizations(), ["Bearer " + _mine, "Bearer " + _mine, "Bearer " + _mine, "Bearer " + _mine])
	assert_eq(tab.printed(), [], "a read that the developer makes prints nothing")


# The tab reads every request asynchronously: the editor's frames go on
# while an instance does not answer, and Cancel stops the read, or the
# check, whose late end then shows nothing.
#
# Verifies: FR-GODOT-02/AC2
func test_a_read_that_does_not_end_keeps_the_editor_responsive_and_is_cancelled():
	var instance := _instance([])
	instance.routes[_path_of("list-workspaces")] = FakeInstance.HANG
	instance.routes[_path_of("list-newest-release")] = FakeInstance.HANG
	_keep_token(instance.url(), PROJECT, _mine)
	var dock := _dock()
	var tab = dock.releases()
	dock.connection().set_fields(instance.url(), PROJECT)
	assert_false(tab.cancel_enabled(), "nothing runs to cancel")
	var read = tab.refresh()
	await wait_until(func(): return instance.requests.size() == 1, 5, "the instance is asked")
	var frames := Engine.get_process_frames()
	await wait_seconds(0.5)
	assert_gt(Engine.get_process_frames() - frames, 5, "the editor's frames go on")
	assert_true(tab.cancel_enabled())
	assert_eq(tab.result_text(), "Reading the workspaces that the token can read on %s…" % instance.url())
	tab.cancel()
	assert_true(read.done)
	assert_eq(read.result.error, "cancelled")
	assert_false(tab.cancel_enabled())
	assert_eq(tab.result_text(), "The read was cancelled.")
	var check = tab.check_for_updates()
	await wait_until(func(): return instance.requests.size() == 2, 5, "the instance is asked")
	assert_eq(tab.update_text(), "Checking %s for a newer release…" % instance.url())
	assert_true(tab.cancel_enabled())
	tab.cancel()
	assert_true(check.done)
	assert_eq(tab.update_text(), "The check for updates was cancelled.")
	await wait_process_frames(10)
	assert_eq(tab.result_text(), "The read was cancelled.", "the cancelled read shows nothing more")
	assert_eq(tab.update_text(), "The check for updates was cancelled.", "the cancelled check shows nothing more")
	assert_eq(instance.requests.size(), 2, "nothing is tried again")
	assert_eq(instance.unexpected.size(), 0)


# Switching the Connection tab to another connection cancels the read and
# the check of the old one, and empties the lists; the new connection's
# requests carry its token alone.
#
# Verifies: FR-GODOT-02/AC2, FR-GODOT-01/AC5
func test_a_change_of_the_connection_cancels_the_tabs_requests():
	var slow := _instance([])
	slow.routes[_path_of("list-workspaces")] = FakeInstance.HANG
	slow.routes[_path_of("list-newest-release")] = FakeInstance.HANG
	var other := _instance(["list-workspaces", "list-projects-project-token", "list-releases"])
	_keep_token(slow.url(), PROJECT, _mine)
	_keep_token(other.url(), PROJECT, _others)
	var dock := _dock()
	var tab = dock.releases()
	dock.connection().set_fields(slow.url(), PROJECT)
	var read = tab.refresh()
	var check = tab.check_for_updates()
	await wait_until(func(): return slow.requests.size() == 2, 5, "the slow instance is asked")
	dock.connection().set_fields(other.url(), PROJECT)
	assert_true(read.done and check.done, "the change cancels both")
	assert_eq([tab.result_text(), tab.update_text()], ["", ""])
	assert_false(tab.cancel_enabled())
	tab.refresh()
	await _settle(tab)
	assert_eq(tab.release_rows().size(), 2)
	assert_eq(slow.authorizations(), ["Bearer " + _mine, "Bearer " + _mine])
	assert_eq(other.authorizations(), ["Bearer " + _others, "Bearer " + _others, "Bearer " + _others])


# The dock that the editor opens, as plugin.gd opens it, with the automatic
# check on and a release newer than the files' pin, reads the newest
# release's details alone, says that it is available, in the tab and once in
# the Output panel, and writes no file into the game, nor downloads one:
# every file of the project is as it was.
#
# Verifies: FR-SYNC-03/AC1, FR-SYNC-03/AC2
func test_opening_the_editor_with_a_newer_release_changes_no_file():
	var instance := _instance(["list-newest-release"])
	_keep_token(instance.url(), PROJECT, _mine)
	_settings.set_check_for_updates(true)
	_write_connection(instance.url())
	_pin(R130, "1.3.0")
	var before := _hashes("res://")
	assert_true(before.has(MANIFEST) and before.has(FILE), "the project's files are read")
	var dock := _dock()
	var tab = dock.releases()
	dock.opened()
	assert_true(tab.cancel_enabled(), "the check runs")
	await _settle(tab)
	assert_eq(tab.update_text(), UPDATE)
	assert_eq(tab.printed(), ["Storycreep: " + UPDATE])
	assert_eq(_paths(instance), ["GET /api/v1/projects/%s/snapshots?status=ready&limit=1" % PROJECT])
	assert_eq(instance.authorizations(), ["Bearer " + _mine])
	_focus(dock)
	await wait_process_frames(10)
	assert_eq(instance.requests.size(), 1, "the editor's focus within the interval checks nothing")
	assert_eq(tab.release_rows(), [], "nothing is listed but on the developer's action")
	var after := _hashes("res://")
	assert_eq(after.keys(), before.keys(), "no file is added or removed")
	for path in before:
		assert_eq(after.get(path), before[path], "%s is as it was" % path)


# The automatic check is off until the developer turns it on, in their own
# editor settings, and then reads the newest release alone, as the editor
# regains focus too; turned off, it checks nothing again.
#
# Verifies: FR-SYNC-03/AC2
func test_the_automatic_check_is_off_until_the_developer_turns_it_on():
	var instance := _instance(["list-newest-release"])
	_keep_token(instance.url(), PROJECT, _mine)
	_write_connection(instance.url())
	_pin(R130, "1.3.0")
	assert_false(_settings.check_for_updates(), "off by default")
	var dock := _dock()
	var tab = dock.releases()
	tab.check_interval_seconds = 0.0
	assert_false(tab.checks_automatically())
	dock.opened()
	_focus(dock)
	await wait_seconds(0.5)
	assert_eq(instance.requests.size() + instance.unexpected.size(), 0, "nothing is checked while it is off")
	assert_eq(tab.update_text(), "")
	tab.set_check_automatically(true)
	assert_eq(_editor.values.get(DeveloperSettings.CHECK_FOR_UPDATES), true, "the editor's settings keep it")
	_focus(dock)
	await _settle(tab)
	assert_eq(_paths(instance), ["GET /api/v1/projects/%s/snapshots?status=ready&limit=1" % PROJECT])
	assert_eq(tab.update_text(), UPDATE)
	tab.set_check_automatically(false)
	assert_false(_editor.has_setting(DeveloperSettings.CHECK_FOR_UPDATES), "off, the setting is erased")
	_focus(dock)
	dock.opened()
	await wait_seconds(0.3)
	assert_eq(instance.requests.size(), 1, "nothing is checked once it is off")
	var again := _dock()
	assert_false(again.releases().checks_automatically())


# The editor regaining focus checks at most once in the interval, which a
# change of the connection, typed or of the connection settings' file, does
# not start anew, and which starts no check of its own; the developer's own
# check is never held back.
#
# Verifies: FR-SYNC-03/AC2
func test_the_automatic_check_waits_for_its_interval():
	var instance := _instance(["list-newest-release"])
	_keep_token(instance.url(), PROJECT, _mine)
	_settings.set_check_for_updates(true)
	_write_connection(instance.url())
	var dock := _dock()
	var tab = dock.releases()
	assert_eq(tab.check_interval_seconds, 900.0, "15 minutes")
	dock.opened()
	await _settle(tab)
	_focus(dock)
	await wait_process_frames(5)
	assert_eq(instance.requests.size(), 1, "within the interval, the focus checks nothing")
	dock.connection().set_fields(instance.url(), OTHER_PROJECT)
	dock.connection().set_fields(instance.url(), PROJECT)
	_focus(dock)
	_write_connection(instance.url(), OTHER_PROJECT)
	dock.reload()
	_write_connection(instance.url())
	dock.reload()
	_focus(dock)
	await wait_process_frames(5)
	assert_eq(instance.requests.size() + instance.unexpected.size(), 1,
			"a change of the connection checks nothing, nor starts the interval anew")
	tab.check_for_updates()
	await _settle(tab)
	assert_eq(instance.requests.size(), 2, "the developer's check is made at once")
	# The interval is shortened once the checks have ended, so that however
	# long a check takes, it has passed.
	tab.check_interval_seconds = 0.5
	await wait_seconds(0.6)
	_focus(dock)
	await _settle(tab)
	assert_eq(instance.requests.size(), 3, "once the interval has passed, the focus checks")


# An automatic check that fails says why, and makes no other until the
# developer checks, or the connection changes, so that nothing is tried again
# on its own; the developer's check that fails does not stop them.
#
# Verifies: FR-SYNC-03/AC2, FR-GODOT-01/AC2
func test_a_failed_automatic_check_makes_no_other_until_the_developer_checks():
	var instance := _instance(["list-newest-release-not-found"])
	_keep_token(instance.url(), PROJECT, _mine)
	_settings.set_check_for_updates(true)
	_write_connection(instance.url())
	var dock := _dock()
	var tab = dock.releases()
	tab.check_interval_seconds = 0.0
	dock.opened()
	await _settle(tab)
	var failed := ("There is no project %s that this token can read. Check the project ID, and that the token is of " +
		"the project's workspace, or narrowed to the project.") % PROJECT
	assert_eq(tab.update_text(), failed)
	for i in 3:
		_focus(dock)
		await wait_process_frames(5)
	assert_eq(instance.requests.size(), 1, "a failed automatic check is not tried again")
	# A token that is not kept changes no connection, and resumes nothing.
	assert_eq(dock.connection().save_token("scp_not a token", true), ("That is not an API token: a token is scp_ " +
		"followed by 43 letters, digits, - and _. Copy it again from Storycreep."))
	assert_eq(tab.update_text(), failed, "the failure is still shown")
	_focus(dock)
	await wait_process_frames(5)
	assert_eq(instance.requests.size(), 1, "a token that is not kept resumes no automatic check")
	tab.check_for_updates()
	await _settle(tab)
	assert_eq(instance.requests.size(), 2)
	_focus(dock)
	await _settle(tab)
	assert_eq(instance.requests.size(), 3, "the developer's check resumes the automatic ones")
	_focus(dock)
	await wait_process_frames(5)
	assert_eq(instance.requests.size(), 3)
	dock.connection().set_fields(instance.url(), OTHER_PROJECT)
	dock.connection().set_fields(instance.url(), PROJECT)
	_focus(dock)
	await _settle(tab)
	assert_eq(instance.requests.size(), 4, "a change of the connection resumes them")
	# A change of the connection settings' file that keeps the connection, as
	# a checkout of a branch whose file differs in another key alone, changes
	# no connection, and resumes nothing.
	_write(FILE, JSON.stringify({"instanceUrl": instance.url(), "projectId": PROJECT, "pinnedVersion": "1.3.0"}))
	dock.reload()
	_focus(dock)
	await wait_process_frames(5)
	assert_eq(instance.requests.size(), 4, "a file that keeps the connection resumes no automatic check")
	assert_eq(tab.update_text(), failed, "the failure is still shown")
	assert_eq(tab.printed(), [], "a failure is not printed")


# An automatic check prints a release that the files do not hold to the
# Output panel once, and the next newer release once more; a release that the
# files hold is not printed.
#
# Verifies: FR-SYNC-03/AC2
func test_an_available_release_is_printed_once():
	var instance := _instance(["list-newest-release"])
	_keep_token(instance.url(), PROJECT, _mine)
	_settings.set_check_for_updates(true)
	_write_connection(instance.url())
	_pin(R130, "1.3.0")
	var dock := _dock()
	var tab = dock.releases()
	tab.check_interval_seconds = 0.0
	dock.opened()
	await _settle(tab)
	_focus(dock)
	await _settle(tab)
	assert_eq(instance.requests.size(), 2)
	assert_eq(tab.printed(), ["Storycreep: " + UPDATE], "the same release is printed once")
	instance.routes[_path_of("list-newest-release")] = _newest_answer()
	_focus(dock)
	await _settle(tab)
	assert_eq(tab.update_text(), "Release 1.5.0 available — currently pinned to 1.3.0.")
	assert_eq(tab.printed(), ["Storycreep: " + UPDATE, "Storycreep: Release 1.5.0 available — currently pinned to 1.3.0."])
	_pin(R150, "1.5.0")
	dock.reload()
	assert_eq(tab.update_text(), "Release 1.5.0 is the newest, and the game is pinned to it.",
			"a pull, which changes the manifest, shows at once")
	_focus(dock)
	await _settle(tab)
	assert_eq(tab.printed().size(), 2, "a release that the files hold is not printed")


# The editor, regaining focus, checks the connection that the Connection tab
# shows before its scan of the project's files finds that a checkout of
# another branch changed the connection settings: the check of the old
# connection is cancelled, and the new one is checked once.
#
# Verifies: FR-SYNC-03/AC2
func test_a_checkout_that_changes_the_connection_is_checked():
	var instance := _instance(["list-newest-release"])
	instance.routes[_path_of("list-newest-release-none")] = FakeInstance.HANG
	_keep_token(instance.url(), "", _shared)
	_settings.set_check_for_updates(true)
	_write_connection(instance.url(), OTHER_PROJECT)
	_pin(R130, "1.3.0")
	var dock := _dock()
	var tab = dock.releases()
	_focus(dock)
	await wait_until(func(): return instance.requests.size() == 1, 5, "the old connection is checked")
	_write_connection(instance.url(), PROJECT)
	dock.reload()
	await _settle(tab)
	assert_eq(_paths(instance), [_path_of("list-newest-release-none"), _path_of("list-newest-release")])
	assert_eq(tab.update_text(), UPDATE)
	assert_eq(tab.printed(), ["Storycreep: " + UPDATE])
	dock.reload()
	_focus(dock)
	await wait_process_frames(10)
	assert_eq(instance.requests.size(), 2, "files that did not change, and a focus within the interval, check nothing")


# The HTTP layer cancels its requests as the dock leaves the tree, as when
# the developer moves it: the read and the check say that they were
# cancelled, which is no failure, and the automatic checks go on, with the
# cancelled one, which read nothing, not counted against their interval.
#
# Verifies: FR-GODOT-02/AC2, FR-SYNC-03/AC2
func test_requests_that_the_http_layer_cancels_are_no_failures():
	var instance := _instance([])
	instance.routes[_path_of("list-workspaces")] = FakeInstance.HANG
	instance.routes[_path_of("list-newest-release")] = FakeInstance.HANG
	_keep_token(instance.url(), PROJECT, _mine)
	_settings.set_check_for_updates(true)
	_write_connection(instance.url())
	var dock := _dock()
	var tab = dock.releases()
	assert_eq(tab.check_interval_seconds, 900.0, "the interval is the real one")
	tab.refresh()
	dock.opened()
	await wait_until(func(): return instance.requests.size() == 2, 5, "the instance is asked")
	dock.http().cancel_all()
	await wait_process_frames(1)
	assert_false(tab.cancel_enabled())
	assert_eq(tab.result_text(), "The read was cancelled.")
	assert_eq(tab.update_text(), "The check for updates was cancelled.")
	_focus(dock)
	await wait_until(func(): return instance.requests.size() == 3, 5, "the automatic checks go on")
	assert_eq(instance.requests.size(), 3, "the editor's focus checks, within the interval of the cancelled check")
	tab.cancel()
	assert_eq(instance.unexpected.size(), 0)


# The developer's read of the releases of the connection's project, whose
# newest release the tab shows the files' status against, as a check does,
# is their check too: it resumes the automatic checks that a failed one
# paused.
#
# Verifies: FR-SYNC-03/AC2, FR-GODOT-01/AC2
func test_the_developers_read_of_the_releases_resumes_the_automatic_checks():
	var instance := _instance(["list-workspaces", "list-projects-project-token", "list-releases"])
	var limited: Dictionary = FakeInstance.fixture("whoami-rate-limited").response
	instance.routes[_path_of("list-newest-release")] = {"status": int(limited.status), "headers": limited.headers,
		"body": JSON.stringify(limited.body)}
	_keep_token(instance.url(), PROJECT, _mine)
	_settings.set_check_for_updates(true)
	_write_connection(instance.url())
	_pin(R130, "1.3.0")
	var dock := _dock()
	var tab = dock.releases()
	tab.check_interval_seconds = 0.0
	dock.opened()
	await _settle(tab)
	assert_true(tab.update_text().begins_with("The instance is limiting the requests of this token."), tab.update_text())
	_focus(dock)
	await wait_process_frames(5)
	assert_eq(instance.requests.size(), 1, "the failed check pauses the automatic ones")
	tab.refresh()
	await _settle(tab)
	assert_eq(tab.update_text(), UPDATE)
	instance.routes[_path_of("list-newest-release")] = "list-newest-release"
	_focus(dock)
	await _settle(tab)
	assert_eq(_paths(instance), [_path_of("list-newest-release"), _path_of("list-workspaces"),
		_path_of("list-projects-project-token"), _path_of("list-releases"), _path_of("list-newest-release")],
		"the automatic checks go on")
	assert_eq(tab.printed(), ["Storycreep: " + UPDATE])


# An automatic check that the developer turns off while it runs says how the
# files stand in the tab, and prints nothing to the Output panel.
#
# Verifies: FR-SYNC-03/AC2
func test_an_automatic_check_turned_off_while_it_runs_prints_nothing():
	var instance := _instance(["list-newest-release"])
	_keep_token(instance.url(), PROJECT, _mine)
	_settings.set_check_for_updates(true)
	_write_connection(instance.url())
	_pin(R130, "1.3.0")
	var dock := _dock()
	var tab = dock.releases()
	dock.opened()
	assert_true(tab.cancel_enabled(), "the check runs")
	tab.set_check_automatically(false)
	await _settle(tab)
	assert_eq(tab.update_text(), UPDATE)
	assert_eq(tab.printed(), [], "nothing is printed once the check is off")
	assert_eq(instance.requests.size(), 1)


# An instance admin's token, of a workspace that they act in as its owner
# without being a member of it, is shown no workspace (listWorkspaces): the
# tab reads the projects of the workspace that the connection names, shown
# by its ID, and, while it names none, says how to find it.
#
# Verifies: FR-GODOT-02/AC1
func test_an_instance_admins_token_reads_the_connections_workspace():
	var instance := _instance(["list-projects", "list-releases"])
	instance.routes[_path_of("list-workspaces")] = _answer(200, {"items": [], "next_cursor": null})
	_keep_token(instance.url(), "", _shared)
	_write_connection(instance.url())
	var dock := _dock()
	var tab = dock.releases()
	tab.refresh()
	await _settle(tab)
	assert_eq(tab.result_text(), ("The token can read no workspace. A token acts in its own workspace alone: make " +
		"one in the workspace of the game's project. An instance admin's token, of a workspace that they are not a " +
		"member of, lists none: test the connection in the Connection tab, which finds the project's workspace, then " +
		"refresh."))
	assert_eq(tab.workspace_names(), [])
	_write(FILE, JSON.stringify({"instanceUrl": instance.url(), "projectId": PROJECT, "workspaceId": WORKSPACE}))
	dock.reload()
	tab.refresh()
	await _settle(tab)
	assert_eq(tab.result_text(), "")
	assert_eq(tab.workspace_names(), [WORKSPACE], "the workspace is shown by its ID")
	assert_eq([tab.selected_workspace(), tab.selected_project()], [WORKSPACE, PROJECT])
	assert_eq(tab.project_names(), ["The Lighthouse Keeper", "Harbour Tales"])
	assert_eq(tab.release_rows().size(), 2)
	assert_eq(_paths(instance), [_path_of("list-workspaces"), _path_of("list-workspaces"), _path_of("list-projects"),
		_path_of("list-releases")])
	assert_eq(instance.authorizations(), ["Bearer " + _shared, "Bearer " + _shared, "Bearer " + _shared,
		"Bearer " + _shared])
	# A workspace that the token does not read, as one that the file names
	# wrongly, says so.
	var unknown := "ws_01HQ8Z1A3B5C7D9EFGHJKMNPQS"
	var missing: Dictionary = FakeInstance.fixture("list-newest-release-not-found").response
	instance.routes["GET /api/v1/workspaces/%s/projects?limit=200" % unknown] = {"status": 404,
		"headers": missing.headers, "body": JSON.stringify(missing.body)}
	_write(FILE, JSON.stringify({"instanceUrl": instance.url(), "projectId": PROJECT, "workspaceId": unknown}))
	dock.reload()
	tab.refresh()
	await _settle(tab)
	assert_eq(tab.result_text(), ("The token cannot read the projects of the workspace %s: the workspace does not " +
		"exist, or the token is of another one.") % unknown)
	assert_eq(tab.project_names(), [])
	assert_eq(instance.unexpected.size(), 0)


# How the files stand against the newest release follows their manifest, as
# a pull or a checkout of another branch changes it: none, the working draft,
# another project's files, a manifest of no format, the newest release, and
# one that the instance no longer lists.
#
# Verifies: FR-GODOT-02/AC1
func test_the_status_follows_the_manifest_of_the_files():
	var instance := _instance(["list-newest-release"])
	_keep_token(instance.url(), PROJECT, _mine)
	_write_connection(instance.url())
	var dock := _dock()
	var tab = dock.releases()
	assert_eq(tab.pin_text(), "No release has been pulled into the game yet: it has no %s." % MANIFEST)
	tab.check_for_updates()
	await _settle(tab)
	assert_eq(tab.update_text(), "Release 1.4.0 available — nothing has been pulled into the game yet.")
	var draft := {"project": {"id": PROJECT, "name": "The Lighthouse Keeper"},
		"snapshot": {"channel": "draft", "contentHash": "sha256:" + "1".repeat(64), "pulledAt": "2026-11-30T10:15:07Z"}}
	_write(MANIFEST, JSON.stringify(draft))
	dock.reload()
	assert_eq(tab.pin_text(), ("The game holds the working draft of The Lighthouse Keeper, pulled on 2026-11-30 " +
		"10:15 (UTC), which no release pins."))
	assert_eq(tab.update_text(), "Release 1.4.0 available — the game holds the working draft.")
	_pin("snp_01HQ8ZC0A1B2C3D4E5F6G7H8J9", "0.9.0", OTHER_PROJECT, "Harbour Tales")
	dock.reload()
	assert_eq(tab.pin_text(), "The game holds release 0.9.0 of Harbour Tales, which %s pins." % MANIFEST)
	assert_eq(tab.update_text(), "Release 1.4.0 available — the game holds the data of another project, Harbour Tales.")
	for text in ["{", "[]", JSON.stringify({"project": {"id": PROJECT, "name": "x"}, "snapshot": {"channel": "release"}}),
			JSON.stringify({"project": {"id": "nope", "name": "x"}, "snapshot": draft.snapshot})]:
		_write(MANIFEST, text)
		dock.reload()
		assert_eq(tab.pin_text(), ("%s is not a manifest of the Storycreep format, so the addon cannot tell which " +
			"release the game holds.") % MANIFEST, text)
		assert_eq(tab.update_text(), ("Release 1.4.0 is the newest. Which release the game holds is unknown: %s " +
			"is not a manifest of the Storycreep format.") % MANIFEST, text)
	_pin(R140, "1.4.0")
	dock.reload()
	assert_eq(tab.update_text(), "Release 1.4.0 is the newest, and the game is pinned to it.")
	_pin(R150, "1.5.0")
	dock.reload()
	assert_eq(tab.update_text(), ("The game is pinned to release 1.5.0, which the instance no longer lists. Its " +
		"newest release is 1.4.0."))
	assert_eq(instance.requests.size(), 1, "the manifest is read again without a request")


# A project without a release says so, and a check of it too, and that the
# release that the files pin is no longer listed, if they pin one of its.
#
# Verifies: FR-GODOT-02/AC1
func test_a_project_without_a_release_says_so():
	var instance := _instance(["list-workspaces", "list-projects", "list-releases-none", "list-newest-release-none"])
	_keep_token(instance.url(), "", _shared)
	var dock := _dock()
	var tab = dock.releases()
	dock.connection().set_fields(instance.url(), OTHER_PROJECT)
	tab.refresh()
	await _settle(tab)
	assert_eq(tab.selected_project(), OTHER_PROJECT, "the connection's project is picked")
	assert_eq(tab.release_rows(), [])
	assert_eq(tab.result_text(), "The project has no release yet. Publish one in Storycreep, under Releases.")
	assert_eq(tab.update_text(), "The project has no release yet.")
	tab.check_for_updates()
	await _settle(tab)
	assert_eq(tab.update_text(), "The project has no release yet.")
	_pin(R130, "1.3.0", OTHER_PROJECT, "Harbour Tales")
	dock.reload()
	assert_eq(tab.pin_text(), "The game holds release 1.3.0 of Harbour Tales, which %s pins." % MANIFEST)
	assert_eq(tab.update_text(), ("The game is pinned to release 1.3.0, which the instance no longer lists. The " +
		"project has no release now."))


# A workspace's token lists its projects, and the releases of a project that
# has a token of its own are read with that token, never with the
# workspace's, nor the other project's with the project's.
#
# Verifies: FR-GODOT-01/AC5, FR-GODOT-02/AC1
func test_each_projects_releases_are_read_with_its_own_token():
	var instance := _instance(["list-workspaces", "list-projects", "list-releases", "list-releases-none"])
	_keep_token(instance.url(), "", _shared)
	_keep_token(instance.url(), PROJECT, _mine)
	var dock := _dock()
	var tab = dock.releases()
	dock.connection().set_fields(instance.url(), OTHER_PROJECT)
	tab.refresh()
	await _settle(tab)
	assert_eq(tab.project_names(), ["The Lighthouse Keeper", "Harbour Tales"])
	tab.select_project(PROJECT)
	await _settle(tab)
	assert_eq(tab.release_rows().size(), 2)
	assert_eq(tab.update_text(), "The project has no release yet.", "the status is of the connection's project")
	tab.select_project(OTHER_PROJECT)
	await _settle(tab)
	assert_eq(_paths(instance), [_path_of("list-workspaces"), _path_of("list-projects"), _path_of("list-releases-none"),
		_path_of("list-releases"), _path_of("list-releases-none")])
	assert_eq(instance.authorizations(), ["Bearer " + _shared, "Bearer " + _shared, "Bearer " + _shared,
		"Bearer " + _mine, "Bearer " + _shared])


# Use this project makes the listed project the connection's: the
# Connection tab shows it, and the connection settings' file names it, with
# its workspace, and no token; the tab then lists the lists again.
#
# Verifies: FR-GODOT-02/AC1, FR-GODOT-01/AC1
func test_use_this_project_makes_it_the_connections():
	var instance := _instance(["list-workspaces", "list-projects", "list-releases", "list-releases-none"])
	_keep_token(instance.url(), "", _shared)
	var dock := _dock()
	var tab = dock.releases()
	dock.connection().set_fields(instance.url(), PROJECT)
	tab.refresh()
	await _settle(tab)
	assert_false(tab.use_enabled(), "the connection's project is shown")
	tab.select_project(OTHER_PROJECT)
	await _settle(tab)
	assert_true(tab.use_enabled())
	var out: Dictionary = tab.use_project()
	assert_eq(out, {"ok": true, "text": ("Saved to %s, which the game's repository commits. It holds no token."
		% FILE)})
	assert_eq(dock.connection().shown().project, OTHER_PROJECT)
	var saved := ConnectionSettings.new()
	assert_eq(saved.read(FILE).error, "")
	assert_eq([saved.instance_url, saved.project_id, saved.workspace_id], [instance.url(), OTHER_PROJECT, WORKSPACE])
	assert_false(FileAccess.get_file_as_string(FILE).contains(_shared), "the file holds no token")
	await _settle(tab)
	assert_eq([tab.selected_workspace(), tab.selected_project()], [WORKSPACE, OTHER_PROJECT])
	assert_false(tab.use_enabled(), "the project is the connection's now")
	assert_eq(tab.update_text(), "The project has no release yet.")
	assert_eq(instance.requests.size(), 7, "the lists are read again, once")
	# A file that names the project already, but no workspace, as one written
	# by hand, gets the workspace too, while the Connection tab shows another
	# project, which the developer has not saved.
	_write_connection(instance.url(), PROJECT)
	dock.connection().reload()
	dock.connection().set_fields(instance.url(), OTHER_PROJECT)
	tab.refresh()
	await _settle(tab)
	tab.select_project(PROJECT)
	await _settle(tab)
	assert_true(tab.use_project().ok)
	assert_eq(saved.read(FILE).error, "")
	assert_eq([saved.instance_url, saved.project_id, saved.workspace_id], [instance.url(), PROJECT, WORKSPACE])
	await _settle(tab)
	assert_eq(instance.requests.size(), 14)


# Use this project that cannot write the connection settings' file says why,
# and leaves the connection as it was: the Connection tab shows its project
# still, and the Releases tab its lists, from which it may be tried again.
#
# Verifies: FR-GODOT-02/AC1
func test_use_this_project_that_cannot_write_the_file_keeps_the_connection():
	var instance := _instance(["list-workspaces", "list-projects", "list-releases", "list-releases-none"])
	_keep_token(instance.url(), "", _shared)
	var path := "res://storycreepy/connection.json"
	var dock := _dock(SUPPORTED, path)
	var tab = dock.releases()
	dock.connection().set_fields(instance.url(), PROJECT)
	tab.refresh()
	await _settle(tab)
	tab.select_project(OTHER_PROJECT)
	await _settle(tab)
	var told := [0]
	dock.connection().changed.connect(func(): told[0] += 1)
	var refused := "The addon writes only under res://storycreep/, and %s is not." % path
	assert_eq(tab.use_project(), {"ok": false, "text": refused})
	assert_eq(tab.result_text(), refused)
	assert_eq(dock.connection().file_text(), refused)
	assert_eq(dock.connection().shown().project, PROJECT, "the connection is as it was")
	assert_eq(told[0], 0, "the connection did not change")
	assert_eq([tab.selected_workspace(), tab.selected_project()], [WORKSPACE, OTHER_PROJECT], "the lists stay")
	assert_true(tab.use_enabled(), "it may be tried again")
	assert_false(FileAccess.file_exists(path))
	await wait_process_frames(5)
	assert_eq(instance.requests.size(), 4, "nothing is read again")


# A project other than the connection's, whose releases are read with its own
# token, says where that token is saved when it has none, or when the
# instance refuses it, since the Connection tab saves the token of the
# connection's project: for every project of the instance, or for the
# project once Use this project makes it the connection's. Picked again in
# the list, as once a token is saved, the project is read again.
#
# Verifies: FR-GODOT-01/AC2, FR-GODOT-01/AC5
func test_another_projects_missing_or_refused_token_says_where_to_save_it():
	var instance := _instance(["list-workspaces", "list-projects", "list-releases"])
	var refused: Dictionary = FakeInstance.fixture("whoami-invalid-token").response
	instance.routes[_path_of("list-releases-none")] = _answer(401, refused.body)
	_keep_token(instance.url(), PROJECT, _mine)
	var dock := _dock()
	var tab = dock.releases()
	dock.connection().set_fields(instance.url(), PROJECT)
	tab.refresh()
	await _settle(tab)
	assert_eq(tab.project_names(), ["The Lighthouse Keeper", "Harbour Tales"])
	tab.select_project(OTHER_PROJECT)
	await _settle(tab)
	assert_eq(tab.result_text(), ("No API token is saved for the project Harbour Tales or for this instance. Make one " +
		"in Storycreep, under Account, API tokens, with the scope snapshot:read, then paste it in the Connection tab " +
		"and save it for every project of this instance, or press Use this project first, to save it for this " +
		"project alone."))
	assert_eq(instance.requests.size(), 3, "no request is made without a token")
	_keep_token(instance.url(), OTHER_PROJECT, _others)
	tab._project.get_popup().index_pressed.emit(1)
	await _settle(tab)
	assert_eq(tab.result_text(), ("The instance refused the token of the project Harbour Tales, saved for it alone: " +
		"it is mistyped, revoked, or expired, or its owner left the workspace. Make a new token, then press Use this " +
		"project, paste it in the Connection tab, and save it for this project."))
	_settings.remove_token(ConnectionSettings.instance_of(instance.url()).origin, OTHER_PROJECT)
	_keep_token(instance.url(), "", _shared)
	tab._project.get_popup().index_pressed.emit(1)
	await _settle(tab)
	assert_eq(tab.result_text(), ("The instance refused the token of the project Harbour Tales, saved for every " +
		"project of this instance: it is mistyped, revoked, or expired, or its owner left the workspace. Make a new " +
		"token, then paste it in the Connection tab and save it for every project of this instance, or press Use " +
		"this project first, to save it for this project alone."))
	await wait_seconds(0.3)
	assert_eq(instance.authorizations(), ["Bearer " + _mine, "Bearer " + _mine, "Bearer " + _mine, "Bearer " + _others,
		"Bearer " + _shared], "a refused request is not tried again")


# A list of more projects than a read lists whole says that the tab shows the
# first of them; one whose cursor repeats one that the read followed, which
# would read its pages again and again, is no answer of the API.
#
# Verifies: FR-GODOT-02/AC1, FR-GODOT-01/AC2
func test_a_list_that_goes_on_says_so_and_a_repeated_cursor_is_refused():
	var page: Dictionary = FakeInstance.fixture("list-projects").response.body
	page.next_cursor = "bW9yZQ"
	var instance := _instance(["list-workspaces", "list-releases"])
	instance.routes[_path_of("list-projects")] = _answer(200, page)
	var next := _path_of("list-projects") + "&cursor=bW9yZQ"
	instance.routes[next] = _answer(200, page)
	_keep_token(instance.url(), "", _shared)
	var dock := _dock()
	var tab = dock.releases()
	tab.list_pages = 1
	dock.connection().set_fields(instance.url(), PROJECT)
	tab.refresh()
	await _settle(tab)
	assert_eq(tab.project_names(), ["The Lighthouse Keeper", "Harbour Tales"])
	assert_eq(tab.release_rows().size(), 2)
	assert_eq(tab.result_text(), "The workspace has more projects than the tab lists: it shows the first 2.")
	tab.list_pages = 50
	tab.refresh()
	await _settle(tab)
	assert_eq(tab.result_text(), ("The answer of %s is not one of the Storycreep API. Check the instance URL, and " +
		"that the instance is of a version that the addon supports.") % instance.url())
	assert_eq(tab.project_names(), [])
	assert_eq(_paths(instance), [_path_of("list-workspaces"), _path_of("list-projects"), _path_of("list-releases"),
		_path_of("list-workspaces"), _path_of("list-projects"), next])


# A token that the developer changes in the editor's settings dialog, not in
# the Connection tab, changes the connection too: the Connection tab shows
# where it is kept, and the Releases tab empties its lists, which the old
# token read. A change of the connection settings' file in another key alone
# then changes nothing, and nor does a change of another setting.
#
# Verifies: FR-GODOT-01/AC5
func test_a_token_changed_in_the_editors_settings_changes_the_connection():
	var instance := _instance(["list-workspaces", "list-projects-project-token", "list-releases"])
	_keep_token(instance.url(), "", _shared)
	_write_connection(instance.url())
	var dock := _dock()
	var tab = dock.releases()
	tab.refresh()
	await _settle(tab)
	assert_eq(tab.release_rows().size(), 2)
	assert_eq(dock.connection().token_text(), ("A token for every project of this instance is saved in your editor " +
		"settings, never in the project."))
	var told := [0]
	dock.connection().changed.connect(func(): told[0] += 1)
	var origin: String = ConnectionSettings.instance_of(instance.url()).origin
	_editor.set_setting("%s/%s/%s" % [DeveloperSettings.TOKENS, DeveloperSettings.instance_key(origin), PROJECT], _mine)
	assert_eq(told[0], 1, "the connection changed")
	assert_eq(dock.connection().token_text(), ("A token for this project is saved in your editor settings, never in " +
		"the project."))
	assert_eq(tab.release_rows(), [], "the lists that the old token read are emptied")
	_write(FILE, JSON.stringify({"instanceUrl": instance.url(), "projectId": PROJECT, "pinnedVersion": "1.3.0"}))
	dock.reload()
	_editor.set_setting("interface/theme/preset", "Default")
	assert_eq(told[0], 1, "a file that keeps the connection, and another setting, change nothing")
	tab.refresh()
	await _settle(tab)
	assert_eq(instance.authorizations(), ["Bearer " + _shared, "Bearer " + _shared, "Bearer " + _shared,
		"Bearer " + _mine, "Bearer " + _mine, "Bearer " + _mine])


# A missing token, and a refused one, say what to do in the Connection tab,
# with no request made without a token, and none tried again.
#
# Verifies: FR-GODOT-01/AC2
func test_a_missing_or_refused_token_says_what_to_do_in_the_connection_tab():
	var instance := _instance([])
	var refused: Dictionary = FakeInstance.fixture("whoami-invalid-token").response
	instance.routes[_path_of("list-workspaces")] = _answer(401, refused.body)
	instance.routes[_path_of("list-newest-release")] = _answer(401, refused.body)
	var dock := _dock()
	var tab = dock.releases()
	dock.connection().set_fields(instance.url(), PROJECT)
	var missing := ("No API token is saved for this project or this instance. Make one in Storycreep, under " +
		"Account, API tokens, with the scope snapshot:read, then paste it in the Connection tab and save it.")
	tab.refresh()
	await _settle(tab)
	assert_eq(tab.result_text(), missing)
	tab.check_for_updates()
	await _settle(tab)
	assert_eq(tab.update_text(), missing)
	await wait_process_frames(10)
	assert_eq(instance.requests.size() + instance.unexpected.size(), 0, "no request is made without a token")
	_keep_token(instance.url(), PROJECT, _mine)
	var refusal := ("The instance refused the token: it is mistyped, revoked, or expired, or its owner left the " +
		"workspace. Make a new token, then paste it in the Connection tab and save it.")
	tab.refresh()
	await _settle(tab)
	assert_eq(tab.result_text(), refusal)
	tab.check_for_updates()
	await _settle(tab)
	assert_eq(tab.update_text(), refusal)
	await wait_seconds(0.5)
	assert_eq(instance.requests.size(), 2, "a refused request is not tried again")


# The tab needs the Connection tab's instance, and its project for a check.
func test_the_tab_says_what_the_connection_lacks():
	var dock := _dock()
	var tab = dock.releases()
	assert_null(tab.refresh())
	assert_eq(tab.result_text(), "Enter the instance URL in the Connection tab first.")
	dock.connection().set_fields("http://127.0.0.1:9", "")
	assert_null(tab.check_for_updates())
	assert_eq(tab.update_text(), "Enter the instance URL and the project ID in the Connection tab first.")


# Answers that are not lists of the API, as a release of another project, a
# snapshot that is not ready, or a page without its cursor, are refused.
func test_answers_that_are_not_lists_of_the_api_are_refused():
	var page: Dictionary = FakeInstance.fixture("list-releases").response.body
	var other: Dictionary = page.duplicate(true)
	other.items[1].project_id = OTHER_PROJECT
	var building: Dictionary = page.duplicate(true)
	building.items[0].status = "building"
	var uncounted: Dictionary = page.duplicate(true)
	uncounted.items[0].counts.erase("nodes")
	var cursorless: Dictionary = page.duplicate(true)
	cursorless.erase("next_cursor")
	for body in [other, building, uncounted, cursorless, {"items": "none", "next_cursor": null}]:
		var instance := _instance(["list-workspaces", "list-projects-project-token"])
		instance.routes[_path_of("list-releases")] = _answer(200, body)
		_keep_token(instance.url(), PROJECT, _mine)
		var dock := _dock()
		var tab = dock.releases()
		dock.connection().set_fields(instance.url(), PROJECT)
		tab.refresh()
		await _settle(tab)
		assert_eq(tab.result_text(), ("The answer of %s is not one of the Storycreep API. Check the instance URL, and " +
			"that the instance is of a version that the addon supports.") % instance.url(), str(body))
		assert_eq(tab.release_rows(), [], str(body))


# A note's first line is shown, whether its lines end in LF, CR LF, or CR.
#
# Verifies: FR-GODOT-02/AC1
func test_a_notes_first_line_is_shown_whatever_ends_its_lines():
	var page: Dictionary = FakeInstance.fixture("list-releases").response.body
	page.items[0].note = "Harbour intro\r\nWith the keeper's gate."
	page.items[1].note = "The keeper's first meeting\rWith a new ending for the storm."
	var instance := _instance(["list-workspaces", "list-projects-project-token"])
	instance.routes[_path_of("list-releases")] = _answer(200, page)
	_keep_token(instance.url(), PROJECT, _mine)
	var dock := _dock()
	var tab = dock.releases()
	dock.connection().set_fields(instance.url(), PROJECT)
	tab.refresh()
	await _settle(tab)
	var notes := []
	for row in tab.release_rows():
		notes.append(row[3])
	assert_eq(notes, ["Harbour intro", "The keeper's first meeting"])


# The tab scrolls, as the Connection tab does, so that its controls never
# hold the editor's bottom panel taller than the developer makes it.
func test_the_tab_scrolls_within_the_bottom_panel():
	var dock := _dock()
	var tab = dock.releases()
	assert_true(tab is ScrollContainer)
	assert_lt(tab.get_combined_minimum_size().y, 120.0, "the tab is shorter than its list of releases")


# In an editor older than the minimum, the tab's actions that reach the
# network are disabled, and so is the automatic check.
#
# Verifies: FR-GODOT-10/AC2
func test_an_unsupported_editor_makes_no_request():
	var instance := _instance(["list-workspaces", "list-newest-release"])
	_keep_token(instance.url(), PROJECT, _mine)
	_settings.set_check_for_updates(true)
	_write_connection(instance.url())
	var dock := _dock({"major": 4, "minor": 2, "patch": 2, "status": "stable"})
	var tab = dock.releases()
	dock.opened()
	_focus(dock)
	assert_null(tab.refresh())
	assert_null(tab.check_for_updates())
	assert_false(tab.refresh_enabled())
	assert_false(tab.check_enabled())
	await wait_seconds(0.3)
	assert_eq(instance.requests.size() + instance.unexpected.size(), 0)
