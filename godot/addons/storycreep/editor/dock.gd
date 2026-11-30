@tool
extends VBoxContainer

## The Storycreep dock, a panel at the bottom of the editor (PRD §8.2): the
## notice of an editor that the addon does not support, or has not been tested
## in (FR-GODOT-10), and the addon's version, the Godot editors that it
## supports, and the versions of the published format that it reads (§8.1).
## The tabs of §8.2 join it with the plan items that build them, from item 95,
## each of which keeps its actions that reach the network disabled while
## network_allowed is false. It follows the editor's theme.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const GodotSupport := preload("godot_support.gd")
const SchemaVersions := preload("../runtime/schema_versions.gd")

## Whether the dock's actions that reach the network are enabled: in every
## editor but one older than the addon's minimum.
var network_allowed := true

var _status: int = GodotSupport.Status.SUPPORTED
var _notice := Label.new()
var _about := Label.new()


func _init() -> void:
	_notice.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_notice.visible = false
	add_child(_notice)
	_about.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	add_child(_about)


## Shows the dock in the editor whose version is version, as
## Engine.get_version_info() returns it, in the messages given.
func setup(version: Dictionary, messages) -> void:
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
	_color_notice()


## The notice that the dock shows, or "".
func notice_text() -> String:
	return _notice.text if _notice.visible else ""


## The line of the addon's version, the editors that it supports, and the
## versions of the published format that it reads.
func about_text() -> String:
	return _about.text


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
