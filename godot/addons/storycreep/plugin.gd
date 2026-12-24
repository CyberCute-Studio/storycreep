@tool
extends EditorPlugin

## The Storycreep editor plugin (PRD §8.2): the Storycreep dock. Its files are
## the addon's but those of runtime/, and of cli/, the headless pull, which
## runs without the plugin. A game's export preset leaves out the plugin's
## files and the headless pull's, as README.md says, so that an exported game
## carries the runtime alone (§8.4, §8.7).
##
## The addon supports the Godot editors that editor/godot_support.gd declares
## (FR-GODOT-10). In an older one, it warns, in the Output panel and the dock,
## and disables its actions that reach the network, rather than failing to
## parse code that needs a newer editor; in a newer one, it shows a notice, and
## keeps working. An editor's first scan of a project loads every script in
## it, not only those that the plugin preloads, so every script of the addon
## uses no GDScript or API newer than Godot 4.2, the newest minor below the
## minimum, which CI opens the addon in, and checks that none fails to parse
## or to run as the editor opens there, but DirAccess's is_link, which
## editor/pull/disk.gd calls only where the editor has it; an editor older
## than 4.2 is not checked.
##
## As the addon starts, before anything else, it recovers an apply that did
## not end, which its res://storycreep/.apply/ holds, of this checkout alone
## (editor/pull/recovery.gd, PRD §7.5), and the dock shows what it found.

const GodotSupport := preload("editor/godot_support.gd")
const Messages := preload("editor/i18n/messages.gd")
const Dock := preload("editor/dock.gd")
const DeveloperSettings := preload("editor/connection/developer_settings.gd")
const Recovery := preload("editor/pull/recovery.gd")
const LocalPin := preload("editor/releases/local_pin.gd")

var _status: int = GodotSupport.Status.SUPPORTED
var _dock: Control


func _enter_tree() -> void:
	# An apply that the editor's process stopped part of the way is recovered
	# first, so that nothing reads the game's files halfway.
	var recovered := Recovery.run(LocalPin.PATH.get_base_dir())
	var version := Engine.get_version_info()
	_status = GodotSupport.status_of(version)
	var messages = Messages.new(TranslationServer.get_tool_locale())
	var notice := GodotSupport.notice(_status, version, messages)
	if notice != "":
		push_warning(notice)
	# The developer's settings of the addon, as the API tokens, are the
	# editor's, which no file of the project holds (PRD FR-GODOT-01, §8.3).
	var settings := DeveloperSettings.new(EditorInterface.get_editor_settings())
	settings.hide_tokens()
	_dock = Dock.new()
	_dock.setup(version, messages, settings)
	add_control_to_bottom_panel(_dock, messages.t("dock.title"))
	# scan_sources, not scan, which does nothing while a scan runs, as one
	# that the editor started as it regained focus, which may have read the
	# game's files before the apply changed them: scan_sources scans again
	# once that one ends.
	_dock.rescan = func(): EditorInterface.get_resource_filesystem().scan_sources()
	_dock.show_recovery(recovered)
	var recovery := Recovery.text(messages, recovered, LocalPin.PATH.get_base_dir())
	if Recovery.pending(recovered):
		push_warning(messages.t("recovery.output", {"text": recovery}))
	elif recovery != "":
		print(messages.t("recovery.output", {"text": recovery}))
	# A recovery that found an apply may have changed the game's files, even
	# one that stopped part of the way.
	if recovered.state != Recovery.NONE:
		_dock.rescan.call()
	# The developer may have the dock check for updates as the editor opens
	# the project, which reads metadata alone, and writes nothing (FR-SYNC-03).
	_dock.opened()
	# A change of the project's files, as a checkout of another branch, may
	# change res://storycreep/connection.json, and the manifest of the game's
	# files, which the dock reads again.
	EditorInterface.get_resource_filesystem().filesystem_changed.connect(_on_filesystem_changed)


func _exit_tree() -> void:
	var files := EditorInterface.get_resource_filesystem()
	if files.filesystem_changed.is_connected(_on_filesystem_changed):
		files.filesystem_changed.disconnect(_on_filesystem_changed)
	remove_control_from_bottom_panel(_dock)
	_dock.queue_free()
	_dock = null


func _on_filesystem_changed() -> void:
	if is_instance_valid(_dock):
		_dock.reload()


## Whether the addon's actions that reach the network are enabled in this
## editor: in every editor but one older than the addon's minimum.
func network_allowed() -> bool:
	return GodotSupport.network_allowed(_status)
