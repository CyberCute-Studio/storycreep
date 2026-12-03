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
## Status (status/status_tab.gd), of the cache, which the dock holds, and the
## Releases and Status tabs show. Each keeps its actions that reach the
## network disabled while network_allowed is false. The dock holds the node
## of the HTTP layer (connection/http.gd), whose requests it cancels when it
## leaves the tree. It follows the editor's theme.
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

## Whether the dock's actions that reach the network are enabled: in every
## editor but one older than the addon's minimum.
var network_allowed := true

var _status: int = GodotSupport.Status.SUPPORTED
var _notice := Label.new()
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
## at manifest_path, and the snapshot cache in the directory cache_dir.
func setup(version: Dictionary, messages, settings = null,
		connection_path: String = ConnectionSettings.PATH, manifest_path: String = LocalPin.PATH,
		cache_dir: String = SnapshotCache.DIR) -> void:
	_status = GodotSupport.status_of(version)
	network_allowed = GodotSupport.network_allowed(_status)
	var notice := GodotSupport.notice(_status, version, messages)
	_notice.text = notice
	_notice.visible = notice != ""
	var schemas: Dictionary = SchemaVersions.new().supported_schema()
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
	_releases.setup(messages, developer, _http, network_allowed, agent, _connection, manifest_path, _cache)
	_changes.setup(messages, manifest_path)
	if not _releases.review_changed.is_connected(_on_review_changed):
		_releases.review_changed.connect(_on_review_changed)
	# Clear cache stops the diff before it removes the release's files that
	# the diff reads, and the Changes tab shows the review again once the
	# cache changed, after the Releases tab, which connected first, dropped
	# it if the cache no longer holds its release.
	_cache.clearing.connect(_changes.stop_reading)
	_cache.changed.connect(_on_review_changed.bind(false))
	_status_tab.setup(messages, developer, _cache, _releases.kept_releases)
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
## by the review that the Releases tab shows and by the Status tab.
func reload() -> void:
	var changed: bool = _connection.reload()
	_releases.reload_pin()
	_status_tab.reload()
	if changed:
		_releases.connection_reloaded()


## The notice that the dock shows, or "".
func notice_text() -> String:
	return _notice.text if _notice.visible else ""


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


# _color_notice shows the warning of an editor older than the minimum in the
# editor theme's warning colour, and any other notice as the theme's text.
func _color_notice() -> void:
	if _status == GodotSupport.Status.OLDER and is_inside_tree():
		_notice.add_theme_color_override("font_color", get_theme_color("warning_color", "Editor"))
	else:
		_notice.remove_theme_color_override("font_color")
