@tool
extends VBoxContainer

## The Storycreep dock, a panel at the bottom of the editor (PRD §8.2): the
## notice of an editor that the addon does not support, or has not been tested
## in (FR-GODOT-10), and its tabs: Connection (connection/connection_tab.gd),
## with the addon's version, the Godot editors that it supports, and the
## versions of the published format that it reads (§8.1), below it. The other
## tabs of §8.2 join it with the plan items that build them, each of which
## keeps its actions that reach the network disabled while network_allowed is
## false. The dock holds the node of the HTTP layer (connection/http.gd),
## whose requests it cancels when it leaves the tree. It follows the editor's
## theme.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const GodotSupport := preload("godot_support.gd")
const SchemaVersions := preload("../runtime/schema_versions.gd")
const ConnectionTab := preload("connection/connection_tab.gd")
const DeveloperSettings := preload("connection/developer_settings.gd")
const ConnectionSettings := preload("connection/connection_settings.gd")
const Http := preload("connection/http.gd")

## Whether the dock's actions that reach the network are enabled: in every
## editor but one older than the addon's minimum.
var network_allowed := true

var _status: int = GodotSupport.Status.SUPPORTED
var _notice := Label.new()
var _about := Label.new()
var _tabs := TabContainer.new()
var _connection := ConnectionTab.new()
var _http := Http.new()


func _init() -> void:
	_notice.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_notice.visible = false
	add_child(_notice)
	_tabs.size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_child(_tabs)
	_tabs.add_child(_connection)
	_about.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_connection.add_footer(_about)
	add_child(_http)


## Shows the dock in the editor whose version is version, as
## Engine.get_version_info() returns it, in the messages given, with the
## developer's settings, a DeveloperSettings of the editor's settings, or,
## without them, settings kept in memory, as a test's, and the connection
## settings of the file at connection_path.
func setup(version: Dictionary, messages, settings = null,
		connection_path: String = ConnectionSettings.PATH) -> void:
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
	var agent := "Storycreep-Godot/%s Godot/%s" % [addon_version(), GodotSupport.shown(version)]
	_connection.setup(messages, settings if settings != null else DeveloperSettings.new(), _http,
			network_allowed, agent, connection_path)
	_color_notice()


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


# _color_notice shows the warning of an editor older than the minimum in the
# editor theme's warning colour, and any other notice as the theme's text.
func _color_notice() -> void:
	if _status == GodotSupport.Status.OLDER and is_inside_tree():
		_notice.add_theme_color_override("font_color", get_theme_color("warning_color", "Editor"))
	else:
		_notice.remove_theme_color_override("font_color")
