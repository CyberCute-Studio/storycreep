extends GutTest

# Draft pulls and the policy pin (PRD FR-SYNC-06, §7.5 step 4, §7.6, §7.8):
# Pull working draft, apart from the releases and in the editor's warning
# colour, fetches the project's working draft into the cache and reviews it
# through the same flow, whose apply has a confirmation of its own that names
# the project and when the draft was exported; the dock then shows that draft
# data is applied, above its tabs, until a release is applied; Pin, which
# writes the policy pin of connection.json, is disabled while it is, and
# Validate fails against a draft. Where the game's own files cannot be had
# at the version that a review fetches, as the working draft, the Changes
# tab compares the files one by one, labelled, and the apply needs an extra
# confirmation.

const Dock := preload("res://addons/storycreep/editor/dock.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const ConnectionSettings := preload("res://addons/storycreep/editor/connection/connection_settings.gd")
const DeveloperSettings := preload("res://addons/storycreep/editor/connection/developer_settings.gd")
const SchemaVersions := preload("res://addons/storycreep/runtime/schema_versions.gd")
const VersionIndex := preload("res://addons/storycreep/editor/pull/version_index.gd")
const Recovery := preload("res://addons/storycreep/editor/pull/recovery.gd")
const Validate := preload("res://addons/storycreep/editor/validate/validate.gd")
const LocalPin := preload("res://addons/storycreep/editor/releases/local_pin.gd")
const Confirmation := preload("res://addons/storycreep/editor/pull/confirmation.gd")
const SnapshotCache := preload("res://addons/storycreep/editor/pull/snapshot_cache.gd")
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
const DRAFT_EXPORT := "GET /api/v1/projects/prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP/draft/export?schema=%d"
const EXPORT_140 := "GET /api/v1/projects/prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP/snapshots/snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9/export?schema=%d"
# The fixture project's name, as its manifest holds it.
const NAME := "Harbour <Tales> & \"Sea\" 🐚"
const PULLED := "2026-12-04T10:15:00Z"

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


# Pull working draft stands apart from the releases' actions, below a line,
# in the editor's warning colour. It fetches the working draft, at the
# version that the review negotiates, into the cache, and the Changes tab
# shows its diff, whose Apply opens a confirmation of its own: its title and
# its button name the working draft, and a line above its text, in the
# warning colour, names the project and when the draft was exported. Only
# its button applies the draft, which the version index does not record, as
# no release pins it.
#
# Verifies: FR-SYNC-06/AC1
func test_the_draft_has_an_action_and_a_confirmation_of_its_own():
	var instance := _instance()
	var dock: Control = await _dock(instance)
	var tab = dock.releases()
	assert_true(tab.draft_distinct(), "Pull working draft is apart, in the warning colour")
	assert_true(tab.draft_enabled())
	var before := _game()
	assert_not_null(tab.pull_draft())
	await _settle(dock)
	assert_true(DRAFT_EXPORT % 1 in _paths(instance), "the draft is fetched at the negotiated version")
	var entry := ProjectSettings.globalize_path(CACHE.path_join(PROJECT).path_join("draft"))
	assert_string_starts_with(tab.review_text(), "The working draft, as it was at 2026-12-04 10:15 (UTC), is in " +
		"the cache, at %s." % entry)
	assert_eq(_game(), before, "the review writes nothing into the game")
	assert_string_starts_with(dock.status().summary_text(), "The cache holds no release, but ")
	assert_string_contains(dock.status().summary_text(), "of other files, as a project's working draft, which " +
		"Clear cache removes too.")
	var changes = dock.changes()
	assert_true(changes.apply_enabled())
	assert_eq(changes.apply_tooltip(), "Write the working draft into the game's files, after a confirmation that " +
		"names it.")
	assert_true(changes.open_apply())
	var dialog = changes.apply_dialog()
	assert_eq(dialog.title, "Apply the working draft")
	assert_eq(dialog.get_ok_button().text, "Apply the working draft")
	assert_eq(dialog.warning_shown(), "Draft data: this is the working draft of %s, as it was exported at " % NAME +
		"2026-12-04 10:15 (UTC). It may hold unfinished work, no release pins it, and a game should not ship with it.")
	assert_true(dialog.warning_colored(), "in the warning colour")
	assert_string_starts_with(changes.apply_dialog_text(), "Apply the working draft of %s, as it was at " % NAME +
		"2026-12-04 10:15 (UTC), to res://storycreep/test-game/?")
	dialog.get_cancel_button().pressed.emit()
	await wait_process_frames(1)
	assert_eq(changes.confirm_apply().error, "confirmation", "nothing applies without the dialog")
	assert_eq(_game(), before)
	assert_true(changes.open_apply())
	dialog.get_ok_button().pressed.emit()
	assert_true(changes.apply_text().begins_with("The working draft was applied to res://storycreep/test-game/"),
		changes.apply_text())
	var pin := LocalPin.read(MANIFEST)
	assert_eq([pin.state, pin.pulled_at], [LocalPin.DRAFT, PULLED])
	assert_eq(Recovery.consistent(GAME), {"ok": true})
	assert_false(VersionIndex.read(INDEX).projects.has(PROJECT), "the draft is not recorded")


# While the game's files are the working draft, Pin is disabled, and says
# why; once a release is applied over it, Pin writes the release's version
# into connection.json as its policy pin, which Validate passes, keeping the
# file's other keys, and Unpin removes it. The draft applied over a pinned
# release fails Validate, as no policy pin passes a draft, and Pin is
# disabled again.
#
# Verifies: FR-SYNC-06/AC2
func test_pin_is_disabled_while_a_draft_is_applied():
	var instance := _instance()
	var dock: Control = await _dock(instance)
	var status = dock.status()
	assert_true(status.pin_enabled(), "the files are release 1.3.0, which may be pinned")
	await _apply_draft(dock)
	assert_false(status.pin_enabled(), "Pin is disabled while the files are the working draft")
	assert_eq(status.pin_tooltip(), "The game holds the working draft, which has no version to pin. Apply a " +
		"release first.")
	assert_eq(status.pin().ok, false)
	assert_false(ConnectionSettings.policy_pin_of(FILE).pinned, "nothing is pinned")

	await _apply_release(dock)
	assert_true(status.pin_enabled())
	var pinned: Dictionary = status.pin()
	assert_true(pinned.ok, pinned.text)
	assert_eq(status.policy_result_text(), "%s pins release 1.4.0 now." % FILE)
	assert_false(status.policy_result_colored(), "a change that was written is no failure")
	assert_eq(ConnectionSettings.policy_pin_of(FILE), {"pinned": true, "version": "1.4.0", "valid": true,
		"readable": true})
	var saved := Archives.manifest_of(FileAccess.get_file_as_bytes(FILE))
	assert_eq([saved.instanceUrl, saved.projectId], [instance.url(), PROJECT], "the connection is kept")
	assert_false(status.pin_enabled(), "the release is the one pinned")
	assert_string_starts_with(status.policy_text(), "%s pins release 1.4.0, which the files hold" % FILE)
	assert_true(_validated().ok)

	await _apply_draft(dock)
	assert_false(status.pin_enabled())
	var failed := _validated()
	assert_false(failed.ok, "a policy pin fails against a draft")
	assert_eq(failed.errors.map(func(e): return e.code), [Validate.POLICY_PIN])
	assert_string_contains(Validate.text(_messages, failed, GAME), "%s: it pins release 1.4.0, and the files are " % FILE +
		"the working draft, which no policy pin passes.")
	assert_true(status.unpin_enabled())
	assert_true(status.unpin().ok)
	assert_false(ConnectionSettings.policy_pin_of(FILE).pinned)
	assert_true(_validated().ok, "nothing is pinned")


# While the game's files are the working draft, the dock says so above its
# tabs, whichever is shown, in the editor's warning colour, as it reads the
# files again; once a release is applied over the draft, it no longer does.
#
# Verifies: FR-SYNC-06/AC4
func test_the_dock_shows_draft_data_while_it_is_applied():
	var instance := _instance()
	var dock: Control = await _dock(instance)
	assert_eq(dock.draft_text(), "", "release 1.3.0 is no draft")
	await _apply_draft(dock)
	var shown := "Draft data applied: res://storycreep/test-game/ holds the working draft of %s, as it was " % NAME + \
		"at 2026-12-04 10:15 (UTC), which no release pins. Apply a release before you ship the game."
	assert_eq(dock.draft_text(), shown)
	assert_true(dock.draft_colored(), "in the warning colour")
	for index in 4:
		dock.show_tab(index)
		await wait_process_frames(1)
		assert_eq(dock.draft_text(), shown, "whichever tab is shown")
	dock.reload()
	assert_eq(dock.draft_text(), shown, "as the dock reads the files again")
	await _apply_release(dock)
	assert_eq(dock.draft_text(), "", "a release applied over the draft")


# A token that reads releases alone, snapshot:read, is refused the draft,
# which needs project:read, and the tab says so; nothing is kept.
func test_a_token_that_reads_releases_alone_is_refused_the_draft():
	var instance := _instance()
	instance.serve("export-draft-insufficient-scope")
	var dock: Control = await _dock(instance)
	dock.releases().pull_draft()
	await _settle(dock)
	assert_eq(dock.releases().review_text(), _messages.t("connection.error.insufficient_scope",
		{"scope": "project:read"}))
	assert_true(dock.releases().last_review().is_empty())
	assert_false(DirAccess.dir_exists_absolute(CACHE.path_join(PROJECT).path_join("draft")))


# The game's files are the working draft at version 1, and the server and the
# addon both read versions 1 and 2: a review of release 1.4.0, at version 2,
# cannot have the game's own files at version 2, as no instance gives the
# draft again as it was, so the Changes tab compares the files one by one,
# labelled as a schema upgrade whose entity diff is unavailable, and says
# why, listing each file that the apply adds, removes, or writes again: a
# file of the draft's manifest that the release lacks is removed where it is
# there, and one that is gone is not listed, as the apply removes only what
# is there; a file of both that is gone is added, as the apply adds it. Its
# Apply needs an extra confirmation: the dialog's button is
# enabled only once the developer ticks it, and an apply without it is
# refused; with it, the release is applied at version 2.
func test_a_schema_upgrade_without_an_entity_diff_needs_an_extra_confirmation():
	var versions := SchemaVersions.new()
	var hook = load(ProjectSettings.globalize_path("res://").path_join(HOOK).simplify_path()).new()
	assert_eq(hook.register(versions), OK)
	var draft := Archives.draft_of(Archives.release(PROJECT, R130, "1.3.0"), PULLED)
	draft["boards/extra.json"] = "{}".to_utf8_buffer()
	draft = Archives.with_manifest(draft, func(m: Dictionary):
		m.files["boards/extra.json"] = Disk.hash_of("{}".to_utf8_buffer())
		m.files["boards/gone.json"] = Disk.hash_of("{}".to_utf8_buffer()))
	Archives.write_game(GAME, draft)
	# A file of both manifests that is gone from the disk, which the apply
	# adds, as it is not there to write again.
	assert_eq(DirAccess.remove_absolute(GAME.path_join("boards/empty.json")), OK)
	var instance := _instance()
	instance.serve_version(1, 2)
	instance.routes[EXPORT_140 % 2] = {"status": 200, "headers": {"Content-Type": "application/zip"},
		"body": Archives.zip_of(Archives.synthetic_release(PROJECT, R140))}
	var dock: Control = await _dock(instance, versions)
	dock.releases().select_release(R140)
	dock.releases().review_changes()
	await _settle(dock)
	var changes = dock.changes()
	assert_true(changes.diff().is_empty(), "no entity diff")
	var compared: Dictionary = changes.file_comparison()
	assert_eq([compared.added, compared.removed, compared.changed], [1, 1, 6], "every other file is written again")
	assert_true({"path": "boards/empty.json", "kind": "added"} in compared.files, "a file that is not there is added")
	assert_false({"path": "boards/gone.json", "kind": "removed"} in compared.files, "a file that is gone stays gone")
	assert_eq(changes.status_text(), "Schema upgrade — entity diff unavailable: release 1.4.0 is compared with " +
		"the files in res://storycreep/test-game/ one by one, 1 file added, 1 file removed, and 6 files written " +
		"again. Apply asks for an extra confirmation.\nThe game's files are the working draft, at version 1 of the " +
		"published format, which no instance gives again as it was, at version 2.")
	assert_true(["Files of the schema upgrade", "", "8 files"] in changes.group_rows(), str(changes.group_rows()))
	assert_true(changes.apply_enabled(), "the comparison is displayed")
	assert_true(changes.open_apply())
	var dialog = changes.apply_dialog()
	assert_true(dialog.asks_acknowledgement())
	assert_false(dialog.ok_enabled(), "the button waits for the extra confirmation")
	var before := _game()
	var refused: Dictionary = changes.confirm_apply(true, false)
	assert_eq(refused.prepared.error, Confirmation.NOT_CONFIRMED, "an apply without it is refused")
	assert_eq(_game(), before)
	assert_true(changes.open_apply())
	dialog.set_acknowledged(true)
	assert_true(dialog.ok_enabled())
	dialog.get_ok_button().pressed.emit()
	assert_true(changes.apply_text().begins_with("Release 1.4.0 was applied"), changes.apply_text())
	assert_eq(int(Archives.manifest_of(FileAccess.get_file_as_bytes(MANIFEST)).schemaVersion), 2)
	assert_eq(Recovery.consistent(GAME), {"ok": true})


# A policy pin fails Validate before the first pull, which names it; the
# pin's version is named whole, though it holds a colon, as a manifest
# changed by hand may. Where storycreep.json cannot be read as a manifest,
# the Status tab says so, rather than that the files hold no release, and
# Pin says why it is disabled.
func test_a_policy_pin_of_files_that_hold_no_release_is_named():
	Disk.remove_tree(GAME)
	DirAccess.make_dir_recursive_absolute(GAME)
	Disk.write_file(FILE, JSON.stringify({"pinnedVersion": "1.4.0"}).to_utf8_buffer())
	var none := _validated()
	assert_false(none.ok, "the pin fails files that hold no release")
	assert_eq(none.state, Validate.NOT_PULLED)
	assert_eq(Validate.text(_messages, none, GAME), "%s/ holds no release yet, so only the export presets " % GAME +
		"and the policy pin were checked:\n%s: it pins release 1.4.0, and no release has been pulled." % FILE)
	Archives.write_game(GAME, Archives.with_manifest(Archives.release(PROJECT, R130, "1.3.0"),
		func(m: Dictionary): m.snapshot.version = "1.3.0:rc"))
	var other := _validated()
	assert_eq(other.errors.map(func(e): return e.code), [Validate.POLICY_PIN])
	assert_string_contains(Validate.text(_messages, other, GAME), "%s: it pins release 1.4.0, and the files are " % FILE +
		"release 1.3.0:rc.")

	var instance := _instance()
	var dock: Control = await _dock(instance)
	Disk.write_file(FILE, JSON.stringify({"instanceUrl": instance.url(), "projectId": PROJECT,
		"pinnedVersion": "1.4.0"}).to_utf8_buffer())
	Disk.write_file(MANIFEST, "{".to_utf8_buffer())
	dock.reload()
	var status = dock.status()
	assert_eq(status.policy_text(), "%s pins release 1.4.0, and the files hold a storycreep.json that cannot be " % FILE +
		"read as a manifest: Validate fails until they hold release 1.4.0, or the pin names the release that they hold.")
	assert_false(status.pin_enabled())
	assert_eq(status.pin_tooltip(), "%s/storycreep.json cannot be read as a manifest, so the release that the game " % GAME +
		"holds is unknown. Restore it from your version control first.")


# Pin writes the policy pin into connection.json as the file is: where it
# changed since the dock read it, as on a checkout that the editor has not
# scanned yet, the Connection tab reads it again first, so that it shows the
# connection that the file it writes names, and a later save never writes
# the one before it back.
func test_pin_reads_a_changed_connection_file_first():
	var instance := _instance()
	var dock: Control = await _dock(instance)
	var other := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWQ"
	Disk.write_file(FILE, JSON.stringify({"instanceUrl": instance.url(), "projectId": other}).to_utf8_buffer())
	var pinned: Dictionary = dock.status().pin()
	assert_true(pinned.ok, pinned.text)
	assert_eq(dock.connection().shown().project, other, "the tab shows the file's connection")
	var saved := Archives.manifest_of(FileAccess.get_file_as_bytes(FILE))
	assert_eq([saved.projectId, saved.pinnedVersion], [other, "1.3.0"])
	dock.connection().save_connection()
	assert_eq(Archives.manifest_of(FileAccess.get_file_as_bytes(FILE)).projectId, other, "a save keeps it")


# Pin pins the release that the game's files hold as it pins it: where a
# checkout changed them since the dock read them, before the editor scans
# them, it reads their manifest again first, and pins the release that they
# hold now, which the tab names, not the one that it showed.
func test_pin_pins_the_release_that_the_files_hold_now():
	var instance := _instance()
	var dock: Control = await _dock(instance)
	var status = dock.status()
	assert_true(status.pin_enabled(), "the files are release 1.3.0, as the dock read them")
	Archives.write_game(GAME, Archives.release(PROJECT, R140, "1.4.0"))
	var pinned: Dictionary = status.pin()
	assert_true(pinned.ok, pinned.text)
	assert_eq(ConnectionSettings.policy_pin_of(FILE).version, "1.4.0", "the release that the files hold now")
	assert_eq(status.policy_result_text(), "%s pins release 1.4.0 now." % FILE)
	assert_false(status.pin_enabled(), "the release is the one pinned")


# A connection settings' file that names pinnedVersion but cannot be read as
# JSON, as one that a merge left conflict markers in, fails Validate, as its
# pin cannot be checked, rather than pass it unchecked, and the Status tab
# says so; one that names no pinnedVersion pins nothing.
func test_a_policy_pin_that_cannot_be_read_fails_validate():
	var instance := _instance()
	var dock: Control = await _dock(instance)
	var merged := "{\n<<<<<<< HEAD\n  \"pinnedVersion\": \"1.3.0\"\n=======\n  \"pinnedVersion\": \"1.4.0\"\n" + \
		">>>>>>> other\n}\n"
	Disk.write_file(FILE, merged.to_utf8_buffer())
	assert_eq(ConnectionSettings.policy_pin_of(FILE), {"pinned": true, "version": "", "valid": false,
		"readable": false})
	var failed := _validated()
	assert_false(failed.ok, "the pin is not passed unchecked")
	assert_eq(failed.errors.map(func(e): return e.code), [Validate.POLICY_PIN])
	assert_string_contains(Validate.text(_messages, failed, GAME), "%s: it names pinnedVersion, but cannot be " % FILE +
		"read as JSON, as when a merge left conflict markers in it, so its policy pin cannot be checked.")
	dock.reload()
	assert_eq(dock.status().policy_text(), "%s names pinnedVersion, but cannot be read as JSON, as when a merge " % FILE +
		"left conflict markers in it: Validate fails until it can, as from your version control.")
	# Unpin does not write over a file that is not JSON, and says why, as a
	# failure, in the error colour.
	assert_true(dock.status().unpin_enabled())
	assert_false(dock.status().unpin().ok)
	assert_ne(dock.status().policy_result_text(), "")
	assert_true(dock.status().policy_result_colored(), "in the error colour")
	assert_eq(FileAccess.get_file_as_string(FILE), merged, "the file is as it was")
	Disk.write_file(FILE, "{\n<<<<<<< HEAD\n".to_utf8_buffer())
	assert_false(ConnectionSettings.policy_pin_of(FILE).pinned, "a file that names no pinnedVersion pins nothing")
	assert_true(_validated().ok)


# A review of the working draft whose entry in the cache another checkout's
# draft pull replaced, at the same version, as two checkouts of the game
# share the cache, is dropped as the dock reads the files again, rather than
# compared under the time of the draft that was reviewed.
func test_a_draft_pulled_again_by_another_checkout_drops_the_review():
	var instance := _instance()
	var dock: Control = await _dock(instance)
	dock.releases().pull_draft()
	await _settle(dock)
	assert_true(dock.changes().apply_enabled())
	var later := Archives.draft_of(Archives.release(PROJECT, R130, "1.3.0"), "2026-12-04T11:00:00Z")
	assert_true(SnapshotCache.new(CACHE).keep(PROJECT, "", 1, Archives.zip_of(later)).ok)
	dock.reload()
	assert_true(dock.releases().last_review().is_empty())
	assert_eq(dock.releases().review_text(), "The cache no longer holds the working draft as it was pulled. Pull " +
		"the working draft again.")
	await wait_process_frames(2)
	assert_false(dock.changes().apply_enabled())


# _apply_draft pulls the working draft in dock, and applies it.
func _apply_draft(dock: Control) -> void:
	dock.releases().pull_draft()
	await _settle(dock)
	assert_true(dock.changes().open_apply(), "the draft's diff is shown")
	dock.changes().apply_dialog().get_ok_button().pressed.emit()
	assert_true(dock.changes().apply_text().begins_with("The working draft was applied"), dock.changes().apply_text())
	await _settle(dock)


# _apply_release reviews release 1.4.0 in dock, and applies it.
func _apply_release(dock: Control) -> void:
	dock.releases().select_release(R140)
	dock.releases().review_changes()
	await _settle(dock)
	assert_true(dock.changes().open_apply(), "the release's diff is shown")
	dock.changes().apply_dialog().get_ok_button().pressed.emit()
	assert_true(dock.changes().apply_text().begins_with("Release 1.4.0 was applied"), dock.changes().apply_text())
	await _settle(dock)


func _validated() -> Dictionary:
	return Validate.run(GAME, null, "res://storycreep/none.cfg", "res://storycreep", Callable(), FILE)


# _instance returns a test instance over plain HTTP that serves the lists of
# the fixtures, the export of release 1.4.0, of the diff corpus's set texts,
# and the working draft, release 1.3.0's files with a node's title changed,
# as exported at PULLED.
func _instance() -> Node:
	var instance := FakeInstance.new()
	add_child_autofree(instance)
	assert_ne(instance.listen(), 0, "the instance listens")
	for fixture in ["list-workspaces", "list-projects-project-token", "list-releases"]:
		instance.serve(fixture)
	instance.routes[EXPORT_140 % 1] = {"status": 200, "headers": {"Content-Type": "application/zip"},
		"body": Archives.zip_of(Archives.release_of("texts", PROJECT, R140))}
	var draft := Archives.draft_of(Archives.sealed(Archives.release(PROJECT, R130, "1.3.0"), "boards/harbour-intro.json",
		"\"title\": \"Arrival\"", "\"title\": \"Arrival, draft\""), PULLED)
	instance.routes[DRAFT_EXPORT % 1] = {"status": 200, "headers": {"Content-Type": "application/zip"},
		"body": Archives.zip_of(draft)}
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


func _settle(dock: Control) -> void:
	await wait_until(func(): return not dock.releases().cancel_enabled(), 15, "the review's fetch ends")
	await wait_until(func(): return not dock.changes().computing(), 30, "the diff is computed")
	await wait_process_frames(2)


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
