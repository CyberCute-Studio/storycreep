@tool
extends EditorPlugin

## The Storycreep editor plugin (PRD §8.2): the Storycreep dock. Its files are
## the addon's but those of runtime/, which a game's export preset leaves out,
## as README.md says, so that an exported game carries the runtime alone
## (§8.4, §8.7).
##
## The addon supports the Godot editors that editor/godot_support.gd declares
## (FR-GODOT-10). In an older one, it warns, in the Output panel and the dock,
## and disables its actions that reach the network, rather than failing to
## parse code that needs a newer editor; in a newer one, it shows a notice, and
## keeps working. An editor's first scan of a project loads every script in
## it, not only those that the plugin preloads, so every script of the addon
## uses no GDScript or API newer than Godot 4.2, the newest minor below the
## minimum, which CI opens the addon in, and checks that none fails to parse
## there; an editor older than 4.2 is not checked.

const GodotSupport := preload("editor/godot_support.gd")
const Messages := preload("editor/i18n/messages.gd")
const Dock := preload("editor/dock.gd")

var _status: int = GodotSupport.Status.SUPPORTED
var _dock: Control


func _enter_tree() -> void:
	var version := Engine.get_version_info()
	_status = GodotSupport.status_of(version)
	var messages = Messages.new(TranslationServer.get_tool_locale())
	var notice := GodotSupport.notice(_status, version, messages)
	if notice != "":
		push_warning(notice)
	_dock = Dock.new()
	_dock.setup(version, messages)
	add_control_to_bottom_panel(_dock, messages.t("dock.title"))


func _exit_tree() -> void:
	remove_control_from_bottom_panel(_dock)
	_dock.queue_free()
	_dock = null


## Whether the addon's actions that reach the network are enabled in this
## editor: in every editor but one older than the addon's minimum.
func network_allowed() -> bool:
	return GodotSupport.network_allowed(_status)
