extends GutTest

# The addon in the Godot editors that it supports, in older ones, which it
# warns in, with its actions that reach the network disabled, and in newer,
# untested ones, which it keeps working in (PRD FR-GODOT-10).

const GodotSupport := preload("res://addons/storycreep/editor/godot_support.gd")
const Dock := preload("res://addons/storycreep/editor/dock.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")


# _version returns a version as Engine.get_version_info() returns it.
func _version(major: int, minor: int, patch: int = 0, status: String = "stable") -> Dictionary:
	return {"major": major, "minor": minor, "patch": patch, "status": status}


# _minor returns a minor version that the addon declares, as "4.3", as its
# version, with a minor moved by delta.
func _minor(v: String, delta: int = 0) -> Dictionary:
	return _version(v.get_slice(".", 0).to_int(), v.get_slice(".", 1).to_int() + delta)


# _dock returns the dock as it shows itself in an editor of the version.
func _dock(version: Dictionary) -> Control:
	var dock := Dock.new()
	add_child_autofree(dock)
	dock.setup(version, Messages.new("en"))
	return dock


func test_the_declared_range_is_of_minors_of_godot_4():
	for v in [GodotSupport.MINIMUM, GodotSupport.NEWEST_TESTED]:
		assert_true(RegEx.create_from_string("^4\\.\\d+$").search(v) != null, v)
	assert_eq(GodotSupport.MINIMUM, "4.3", "the minimum rises only in a new major version of the addon")
	var newest := _minor(GodotSupport.NEWEST_TESTED)
	var minimum := _minor(GodotSupport.MINIMUM)
	assert_true(newest.minor >= minimum.minor, "the newest tested minor is not older than the minimum")


func test_every_minor_of_the_range_is_supported():
	var minimum := _minor(GodotSupport.MINIMUM)
	var newest := _minor(GodotSupport.NEWEST_TESTED)
	for minor in range(minimum.minor, newest.minor + 1):
		for v in [_version(4, minor), _version(4, minor, 3), _version(4, minor, 0, "rc1")]:
			assert_eq(GodotSupport.status_of(v), GodotSupport.Status.SUPPORTED, str(v))
			assert_true(GodotSupport.network_allowed(GodotSupport.status_of(v)), str(v))
			var dock := _dock(v)
			assert_eq(dock.notice_text(), "", "no notice in %s" % v)
			assert_true(dock.network_allowed, str(v))


# Verifies: FR-GODOT-10/AC2
func test_an_older_editor_warns_and_disables_network_actions():
	for v in [_minor(GodotSupport.MINIMUM, -1), _version(4, 2, 2), _version(4, 0), _version(3, 6, 3)]:
		var status := GodotSupport.status_of(v)
		assert_eq(status, GodotSupport.Status.OLDER, str(v))
		assert_false(GodotSupport.network_allowed(status), str(v))
	var older := _version(4, 2, 2)
	var messages := Messages.new("en")
	var warning := GodotSupport.notice(GodotSupport.Status.OLDER, older, messages)
	assert_eq(warning, (
		"Storycreep needs Godot %s or newer, and this editor is Godot 4.2.2. Its actions that reach the " +
		"network are disabled until you open the project in Godot %s to %s."
	) % [GodotSupport.MINIMUM, GodotSupport.MINIMUM, GodotSupport.NEWEST_TESTED])
	assert_eq(messages.problems.size(), 0, str(messages.problems))


# Verifies: FR-GODOT-10/AC2
func test_the_dock_of_an_older_editor_shows_the_warning_with_network_actions_disabled():
	var dock := _dock(_version(4, 2, 2))
	assert_eq(dock.notice_text(), GodotSupport.notice(GodotSupport.Status.OLDER, _version(4, 2, 2), Messages.new("en")))
	assert_false(dock.network_allowed)
	dock.connection().set_fields("https://storycreep.example.com", "")
	assert_false(dock.connection().test_enabled(), "Test connection is disabled")
	assert_false(dock.connection().make_enabled(), "Make a token is disabled")


# Verifies: FR-GODOT-10/AC3
func test_a_newer_editor_shows_a_notice_and_keeps_working():
	for v in [_minor(GodotSupport.NEWEST_TESTED, 1), _version(4, 99, 1), _version(5, 0, 0, "beta2")]:
		var status := GodotSupport.status_of(v)
		assert_eq(status, GodotSupport.Status.NEWER, str(v))
		assert_true(GodotSupport.network_allowed(status), str(v))
	var newer := _version(4, 8, 0, "rc1")
	assert_eq(GodotSupport.notice(GodotSupport.Status.NEWER, newer, Messages.new("en")), (
		"Storycreep is tested with Godot %s to %s, and this editor is Godot 4.8-rc1, which is newer. It " +
		"keeps working, but tell us about anything that does not."
	) % [GodotSupport.MINIMUM, GodotSupport.NEWEST_TESTED])


# Verifies: FR-GODOT-10/AC3
func test_the_dock_of_a_newer_editor_shows_the_notice_with_network_actions_enabled():
	var newer := _minor(GodotSupport.NEWEST_TESTED, 1)
	var dock := _dock(newer)
	assert_eq(dock.notice_text(), GodotSupport.notice(GodotSupport.Status.NEWER, newer, Messages.new("en")))
	assert_true(dock.network_allowed)
	dock.connection().set_fields("https://storycreep.example.com", "")
	assert_true(dock.connection().test_enabled(), "Test connection is enabled")
	assert_true(dock.connection().make_enabled(), "Make a token is enabled")


func test_the_version_is_shown_as_godot_names_it():
	assert_eq(GodotSupport.shown(_version(4, 2, 2)), "4.2.2")
	assert_eq(GodotSupport.shown(_version(4, 3)), "4.3")
	assert_eq(GodotSupport.shown(_version(4, 8, 0, "rc1")), "4.8-rc1")
	assert_eq(GodotSupport.shown(Engine.get_version_info()).begins_with("4."), true)


# The dock names the addon's version, the editors that it supports, and the
# versions of the published format that it reads (PRD §8.1).
func test_the_dock_names_the_addons_version_and_ranges():
	var dock := _dock(_minor(GodotSupport.MINIMUM))
	var cfg := ConfigFile.new()
	assert_eq(cfg.load("res://addons/storycreep/plugin.cfg"), OK)
	assert_eq(dock.addon_version(), cfg.get_value("plugin", "version"), "plugin.cfg declares the version")
	assert_ne(dock.addon_version(), "?")
	assert_eq(dock.about_text(), "Storycreep %s, for Godot %s to %s, reads version 1 of the published format." % [
		dock.addon_version(), GodotSupport.MINIMUM, GodotSupport.NEWEST_TESTED,
	])
