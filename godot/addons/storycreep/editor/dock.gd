@tool
extends VBoxContainer

## The Storycreep dock, a panel at the bottom of the editor (PRD §8.2): the
## notice of an editor that the addon does not support, or has not been tested
## in (FR-GODOT-10), and its tabs: Connection (connection/connection_tab.gd),
## with the addon's version, the Godot editors that it supports, and the
## versions of the published format that it reads (§8.1), below it, and
## Releases (releases/releases_tab.gd), which checks for updates, if the
## developer has it check automatically, when the editor opens the project
## (opened) and regains focus (FR-SYNC-03), and reviews a release, which it
## fetches into the snapshot cache (FR-SYNC-08), Changes
## (changes/changes_tab.gd), which shows the diff of the release that the
## Releases tab reviews, and which the dock switches to as a review ends, and
## Status (status/status_tab.gd), of the game's files, with Validate and
## Repair, and of the cache, which the dock holds, and the Releases and
## Status tabs show. Each keeps its actions that reach the network disabled
## while network_allowed is false.
##
## Above the tabs, the dock shows what the recovery of an apply that did not
## end found (pull/recovery.gd), which the plugin runs as the addon starts,
## and an apply that stopped part of the way leaves: the blocking "incomplete
## apply" state, which disables Apply until Retry recovery settles it, or
## Repair, which the Status tab runs, re-pulls the release that the files pin
## (FR-GODOT-04), offered where they pin one that it can re-pull
## (Repair.pin_of), or a cleanup that failed, which Retry the cleanup finishes,
## or what a recovery did, until the developer dismisses it. Before a
## recovery, an apply, or a repair moves the game's files, the dock stops
## what reads them on a thread, the Changes tab's diff and the Status tab's
## validation: Windows refuses to move a file that is open. An apply, or a
## repair, refused because an earlier one did not end, as one that another
## editor left, has the dock run that recovery, and show what it found; a
## repair sets an apply's .apply/ aside only while the dock shows its
## blocking state (StatusTab.recovery_blocked). After an apply that swapped
## any of the game's files, even one that it rolled back, or whose rollback
## stopped, or a recovery that may have changed them, any but one that found
## nothing, unless it ran for an apply refused for an earlier one, which
## changed them, the dock has the editor scan them (rescan), and reads them
## again (reload). The dock holds the node of the HTTP layer
## (connection/http.gd), whose requests it cancels when it leaves the tree.
## It follows the editor's theme.
##
## While the game's files are the working draft, as a draft pull applied it
## (§7.8, FR-SYNC-06 AC4), the dock shows so above its tabs, whichever tab is
## shown, in the editor's warning colour: the project, when the draft was
## exported, and that no release pins it, until a release is applied over
## it. The dock reads it again whenever it reads the game's files again.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const GodotSupport := preload("godot_support.gd")
const SchemaVersions := preload("../runtime/schema_versions.gd")
const ConnectionTab := preload("connection/connection_tab.gd")
const DeveloperSettings := preload("connection/developer_settings.gd")
const ConnectionSettings := preload("connection/connection_settings.gd")
const Http := preload("connection/http.gd")
const ReleasesTab := preload("releases/releases_tab.gd")
const LocalPin := preload("releases/local_pin.gd")
const StatusTab := preload("status/status_tab.gd")
const ChangesTab := preload("changes/changes_tab.gd")
const SnapshotCache := preload("pull/snapshot_cache.gd")
const Recovery := preload("pull/recovery.gd")
const Apply := preload("pull/apply.gd")
const Backup := preload("pull/backup.gd")
const Repair := preload("pull/repair.gd")
const Disk := preload("pull/disk.gd")
const VersionIndex := preload("pull/version_index.gd")
const ExportPresets := preload("validate/export_presets.gd")
const Timestamps := preload("timestamps.gd")

## Whether the dock's actions that reach the network are enabled: in every
## editor but one older than the addon's minimum.
var network_allowed := true
## Called to have the editor scan the project's files, after an apply or a
## recovery changed them: the plugin's, of the editor's filesystem, or not
## valid, as in a test.
var rescan := Callable()

var _status: int = GodotSupport.Status.SUPPORTED
var _notice := Label.new()
var _draft_notice := Label.new()
var _recovery_box := HFlowContainer.new()
var _recovery_label := Label.new()
var _recovery_button := Button.new()
var _recovery_repair := Button.new()
# _recovery is what the recovery shown found, as Recovery.run returns it, or
# {}; _game_dir the game's res://storycreep, _manifest_path its manifest,
# and _index_path the version index that a recovery records a release in.
var _recovery := {}
var _game_dir := ""
var _manifest_path := LocalPin.PATH
var _index_path := VersionIndex.PATH
var _messages
var _about := Label.new()
var _tabs := TabContainer.new()
var _connection := ConnectionTab.new()
var _releases := ReleasesTab.new()
var _changes := ChangesTab.new()
var _status_tab := StatusTab.new()
var _http := Http.new()
var _cache = null


func _init() -> void:
	_notice.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_notice.visible = false
	add_child(_notice)
	_draft_notice.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_draft_notice.visible = false
	add_child(_draft_notice)
	_recovery_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_recovery_label.custom_minimum_size.x = 240
	_recovery_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_recovery_box.add_child(_recovery_label)
	_recovery_box.add_child(_recovery_button)
	_recovery_box.add_child(_recovery_repair)
	_recovery_box.visible = false
	add_child(_recovery_box)
	_recovery_button.pressed.connect(_on_recovery_pressed)
	_recovery_repair.pressed.connect(press_recovery_repair)
	_tabs.size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_child(_tabs)
	_tabs.add_child(_connection)
	_tabs.add_child(_releases)
	_tabs.add_child(_changes)
	_tabs.add_child(_status_tab)
	_about.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_connection.add_footer(_about)
	add_child(_http)


## Shows the dock in the editor whose version is version, as
## Engine.get_version_info() returns it, in the messages given, with the
## developer's settings, a DeveloperSettings of the editor's settings, or,
## without them, settings kept in memory, as a test's, the connection
## settings of the file at connection_path, the manifest of the game's files
## at manifest_path, the snapshot cache in the directory cache_dir, the
## backups of an apply in backup_dir, the version index at index_path, the
## export presets that Validate checks at presets_path, and the versions of
## the published format that versions, a StorycreepSchemaVersions, or a new
## one, reads, which a test registers the synthetic version with.
func setup(version: Dictionary, messages, settings = null,
		connection_path: String = ConnectionSettings.PATH, manifest_path: String = LocalPin.PATH,
		cache_dir: String = SnapshotCache.DIR, backup_dir: String = Backup.DIR,
		index_path: String = VersionIndex.PATH, presets_path: String = ExportPresets.PATH, versions = null) -> void:
	_messages = messages
	_game_dir = manifest_path.get_base_dir()
	_manifest_path = manifest_path
	_index_path = index_path
	_status = GodotSupport.status_of(version)
	network_allowed = GodotSupport.network_allowed(_status)
	var notice := GodotSupport.notice(_status, version, messages)
	_notice.text = notice
	_notice.visible = notice != ""
	var read_versions = versions if versions != null else SchemaVersions.new()
	var schemas: Dictionary = read_versions.supported_schema()
	_about.text = messages.t("dock.about", {
		"version": addon_version(),
		"minimum": GodotSupport.MINIMUM,
		"newest": GodotSupport.NEWEST_TESTED,
		"schemas": "single" if schemas.min == schemas.max else "range",
		"schemaMin": schemas.min,
		"schemaMax": schemas.max,
	})
	_tabs.set_tab_title(0, messages.t("dock.tab.connection"))
	_tabs.set_tab_title(_releases.get_index(), messages.t("dock.tab.releases"))
	_tabs.set_tab_title(_changes.get_index(), messages.t("dock.tab.changes"))
	_tabs.set_tab_title(_status_tab.get_index(), messages.t("dock.tab.status"))
	var agent := "Storycreep-Godot/%s Godot/%s" % [addon_version(), GodotSupport.shown(version)]
	var developer = settings if settings != null else DeveloperSettings.new()
	_connection.setup(messages, developer, _http, network_allowed, agent, connection_path)
	_cache = SnapshotCache.new(cache_dir)
	_releases.setup(messages, developer, _http, network_allowed, agent, _connection, manifest_path, _cache,
			index_path, read_versions)
	_changes.setup(messages, manifest_path, backup_dir, index_path, connection_path)
	if not _changes.applied.is_connected(_on_applied):
		_changes.applied.connect(_on_applied)
	if not _changes.applying.is_connected(_status_tab.stop_reading):
		_changes.applying.connect(_status_tab.stop_reading)
	if not _releases.review_changed.is_connected(_on_review_changed):
		_releases.review_changed.connect(_on_review_changed)
	# Clear cache, and a fetch that replaces an entry, as Repair's, stop the
	# diff before they remove the release's files that the diff reads, and
	# the Changes tab shows the review again once the cache changed, after
	# the Releases tab, which connected first, dropped it if the cache no
	# longer holds its release.
	_cache.clearing.connect(_changes.stop_reading)
	_cache.changed.connect(_on_review_changed.bind(false))
	_status_tab.setup(messages, developer, _cache, _releases.kept_releases, _http, network_allowed, agent,
			_connection, manifest_path, backup_dir, index_path, presets_path, read_versions)
	if not _status_tab.repairing.is_connected(_changes.stop_reading):
		_status_tab.repairing.connect(_changes.stop_reading)
	if not _status_tab.repaired.is_connected(_on_repaired):
		_status_tab.repaired.connect(_on_repaired)
	_recovery_repair.text = messages.t("recovery.repair")
	_recovery_repair.tooltip_text = messages.t("recovery.repair.tooltip")
	_show_draft()
	_color_notice()


## Tells the dock that the editor opened the project with the addon, as the
## plugin does once it shows the dock, which then checks for updates, if the
## developer has it check automatically.
func opened() -> void:
	_releases.opened()


## Reads the project's files that the dock shows again, as the plugin does
## when the editor's filesystem changes, as on a checkout of another branch:
## the connection settings, and the manifest of the game's files. The editor
## finds such a change by a scan that it starts as it regains focus, and that
## ends after the focus's check for updates has started, so a connection that
## the scan found changed is checked then, in place of the check of the old
## one that the change cancelled (ReleasesTab.connection_reloaded); a file
## that changed in another key alone changes no connection. The snapshot
## cache, which another checkout of the game shares, is looked at again too,
## by the review that the Releases tab shows and by the Status tab. The
## blocking state offers Repair again where the manifest read again pins a
## release that it can re-pull, and no longer where not.
func reload() -> void:
	var changed: bool = _connection.reload()
	_releases.reload_pin()
	_status_tab.reload()
	_show_draft()
	if _recovery.get("state", "") == Recovery.BLOCKED:
		show_recovery(_recovery)
	if changed:
		_releases.connection_reloaded()


## Shows what result, as Recovery.run returns it, found: nothing for NONE;
## the blocking state, with Repair where the game's files pin a release that
## it can re-pull, or a cleanup that failed, which disable Apply until the
## recovery is retried; or what the recovery did, until the developer
## dismisses it.
func show_recovery(result: Dictionary) -> void:
	_recovery = result
	_status_tab.recovery_blocked = result.get("state", "") == Recovery.BLOCKED
	var text: String = Recovery.text(_messages, result, _game_dir, _index_path) if not result.is_empty() else ""
	var repairable: bool = _status_tab.recovery_blocked and Repair.pin_of(_manifest_path).ok
	if repairable:
		text += "\n" + _messages.t("recovery.repair.hint", {"dir": _game_dir + "/"})
	_recovery_label.text = text
	_recovery_box.visible = text != ""
	var pending := not result.is_empty() and Recovery.pending(result)
	_changes.set_blocked(pending)
	if pending:
		_recovery_button.text = _messages.t("recovery.retry", {"state": String(result.state)})
	else:
		_recovery_button.text = _messages.t("recovery.dismiss")
	_recovery_repair.visible = repairable
	_color_notice()


## Runs the recovery of the apply that did not end again, as Retry recovery
## does, and returns what it found, which the dock shows, and has the editor
## scan the game's files where it found an apply, which it may have changed
## part of the way even where it stopped. The Changes tab's diff, whose
## thread reads the game's files that the recovery moves, as Windows refuses
## to move one that is open, is stopped first, as Clear cache stops it, and
## computed again after, and so is the Status tab's validation.
func retry_recovery() -> Dictionary:
	_changes.stop_reading()
	_status_tab.stop_reading()
	var result := Recovery.run(_game_dir, null, _index_path)
	show_recovery(result)
	if result.state != Recovery.NONE:
		_files_changed()
	_on_review_changed(false)
	return result


## What the dock shows of a recovery, "" for nothing, and its button's text.
func recovery_text() -> String:
	return _recovery_label.text if _recovery_box.visible else ""


func recovery_button_text() -> String:
	return _recovery_button.text


## Presses the recovery's button, as the developer does: Retry recovery, or
## Dismiss.
func press_recovery_button() -> void:
	_on_recovery_pressed()


## Whether the blocking state offers Repair, and presses it, as the developer
## does: the Status tab, which the dock shows, re-pulls the release that the
## game's files pin, and returns its download, or null (StatusTab.repair).
func recovery_repair_shown() -> bool:
	return _recovery_box.visible and _recovery_repair.visible


func press_recovery_repair():
	_tabs.current_tab = _status_tab.get_index()
	return _status_tab.repair()


## The notice that the dock shows, or "".
func notice_text() -> String:
	return _notice.text if _notice.visible else ""


## What the dock shows of the working draft that the game's files hold, or
## "" while they are no draft, and whether it shows it in the editor's
## warning colour.
func draft_text() -> String:
	return _draft_notice.text if _draft_notice.visible else ""


func draft_colored() -> bool:
	return _draft_notice.visible and _draft_notice.has_theme_color_override("font_color") \
			and _draft_notice.get_theme_color("font_color") == get_theme_color("warning_color", "Editor")


## The line of the addon's version, the editors that it supports, and the
## versions of the published format that it reads.
func about_text() -> String:
	return _about.text


## The Connection tab.
func connection():
	return _connection


## The Releases tab.
func releases():
	return _releases


## The Changes tab.
func changes():
	return _changes


## The Status tab.
func status():
	return _status_tab


## Shows the tab at index, as the developer does by clicking its title: 0 is
## Connection, then Releases, Changes, and Status.
func show_tab(index: int) -> void:
	_tabs.current_tab = index


## The snapshot cache, which the Releases tab fetches releases into, and the
## Status tab shows.
func cache():
	return _cache


## The node of the HTTP layer, whose requests the dock's tabs make.
func http() -> Node:
	return _http


## Returns the addon's version, as its plugin.cfg declares it, in the
## directory above this script's, wherever the addon is installed.
func addon_version() -> String:
	var cfg := ConfigFile.new()
	if cfg.load(get_script().resource_path.get_base_dir().get_base_dir().path_join("plugin.cfg")) != OK:
		return "?"
	return String(cfg.get_value("plugin", "version", "?"))


func _notification(what: int) -> void:
	if what == NOTIFICATION_THEME_CHANGED:
		_color_notice()
	elif what == NOTIFICATION_APPLICATION_FOCUS_IN:
		# The editor regained focus: the scene tree tells every node.
		_releases.focused()


# _on_review_changed shows the diff of the review that the Releases tab shows
# in the Changes tab, which the dock switches to as a review of the
# developer's ends, so that they see what applying it changes; and again as
# the cache changes, as after Clear cache, which stopped the diff.
func _on_review_changed(fresh: bool) -> void:
	var review: Dictionary = _releases.last_review()
	_changes.show_review(review)
	if fresh and not review.is_empty():
		_tabs.current_tab = _changes.get_index()


func _on_recovery_pressed() -> void:
	if not _recovery.is_empty() and Recovery.pending(_recovery):
		retry_recovery()
	else:
		show_recovery({})


# _on_applied shows a recovery that an apply left, and has the editor scan
# the game's files, which an apply that moved any changed, even one that it
# then rolled back, as a folder that it made, and reads them again; an apply
# refused because an earlier one did not end, which the dock did not know
# of, has it run that recovery, and scan the game's files, whatever it found.
func _on_applied(result: Dictionary) -> void:
	if result.get("error", "") == Apply.IN_PROGRESS:
		# The apply that .apply/ held changed the game's files, even one that
		# ended before its recovery ran, as another editor's, which then found
		# nothing.
		if retry_recovery().state == Recovery.NONE:
			_files_changed()
		return
	if result.get("error", "") == Apply.INCOMPLETE:
		show_recovery(result.recovery)
	elif result.ok and not result.cleanup.is_empty():
		show_recovery(result.cleanup)
	if (result.ok and result.written > 0) or result.get("error", "") in [Apply.INCOMPLETE, Apply.ROLLED_BACK]:
		_files_changed()


# _on_repaired shows what a repair, as Repair.run returns it, left: the
# recovery of an apply whose rollback stopped, or of a cleanup that failed;
# a repair that set .apply/ aside ends the wait for its recovery, which the
# dock no longer shows, while nothing is at .apply. A repair refused because
# an earlier apply did not end, while no recovery of it waited, has the dock
# run that recovery, as an apply that it refuses does (_on_applied). The
# editor then scans the game's files, which the repair may have changed, and
# the Changes tab computes its diff again.
func _on_repaired(result: Dictionary) -> void:
	if result.get("error", "") == Apply.IN_PROGRESS:
		if retry_recovery().state == Recovery.NONE:
			_files_changed()
		return
	var apply := _game_dir.path_join(Recovery.DIR)
	if result.get("error", "") == Apply.INCOMPLETE:
		show_recovery(result.recovery)
	elif result.ok and not result.cleanup.is_empty():
		show_recovery(result.cleanup)
	elif result.get("error", "") != Repair.SET_ASIDE and not _recovery.is_empty() and not Disk.is_link(apply) \
			and not Disk.file_exists(apply) and not DirAccess.dir_exists_absolute(apply):
		show_recovery({})
	if (result.ok and result.written > 0) or result.get("error", "") in [Apply.INCOMPLETE, Apply.ROLLED_BACK]:
		_files_changed()
	_on_review_changed(false)


# _files_changed has the editor scan the game's files, and reads them again.
func _files_changed() -> void:
	if rescan.is_valid():
		rescan.call()
	reload()


# _show_draft shows that the game's files are the working draft, as their
# manifest says, or nothing where they are not.
func _show_draft() -> void:
	if _messages == null:
		return
	var pin := LocalPin.read(_manifest_path)
	var draft: bool = pin.state == LocalPin.DRAFT
	_draft_notice.text = _messages.t("dock.draft", {"project": String(pin.project_name),
		"time": Timestamps.utc_minute(String(pin.pulled_at)), "dir": _game_dir + "/"}) if draft else ""
	_draft_notice.visible = draft
	_color_notice()


# _color_notice shows the warning of an editor older than the minimum in the
# editor theme's warning colour, and any other notice as the theme's text,
# the working draft's in its warning colour, and the blocking state of a
# recovery in its error colour.
func _color_notice() -> void:
	if _status == GodotSupport.Status.OLDER and is_inside_tree():
		_notice.add_theme_color_override("font_color", get_theme_color("warning_color", "Editor"))
	else:
		_notice.remove_theme_color_override("font_color")
	if is_inside_tree():
		_draft_notice.add_theme_color_override("font_color", get_theme_color("warning_color", "Editor"))
	if is_inside_tree() and _recovery.get("state", "") == Recovery.BLOCKED:
		_recovery_label.add_theme_color_override("font_color", get_theme_color("error_color", "Editor"))
	else:
		_recovery_label.remove_theme_color_override("font_color")
