@tool
extends RefCounted

# The hands of a journey's developer in Godot's own editor, beside the
# Storycreep dock, which developer.gd works: what the documentation's
# tutorial, Make your first game, has its reader do to build a scene (plan
# item 138). A step finds a control of the editor by what it says, or by its
# tooltip, as the page names it, so that the page's names are held to the
# editor's; what the page has the reader do with the keyboard or the mouse
# alone, as selecting a node or renaming it, it does through the editor's API.
#
# Its steps: ["enable", place, column, plugin] enables the plugin that the
# project's settings list as plugin, as its box does, in the column and at the
# place, as "Project → Project Settings → Plugins", that it names, ["root",
# button, name] makes a scene by the button of the Scene dock, and names its
# root, ["add", type, button, name, parent] adds a node of the type, found by
# a search of it in the editor's dialog, whose button it presses, inside the
# node named parent, and names it, ["preset", name, preset] gives the node the
# anchor preset, ["tick", name, property] ticks the box of the node's
# property, as the inspector writes it, ["script", name, path, button, source]
# attaches a new script, at the path that the dialog proposes, which must be
# path, by the dialog's button, and has it hold source, ["save", path] saves
# the scene at path, and ["main", button] makes it the project's main scene,
# as the button does of the dialog that asks for it as the game first runs.

const Hands := preload("hands.gd")

const VERBS := ["enable", "root", "add", "preset", "tick", "script", "save", "main"]

# The buttons of the editor that show an icon alone, by their tooltips.
const ADD_NODE := "Add/Create a New Node."
const ATTACH_SCRIPT := "Attach a new or existing script to the selected node."

# The longest that the editor may take to show what a step opened, in seconds.
const TIMEOUT := 60.0


# take takes step, one of VERBS, and returns "", or why it cannot.
static func take(step: Array) -> String:
	match step[0]:
		"enable":
			return await _enable(step[1].split(" → "), step[2], step[3])
		"root":
			return await _root(step[1], step[2])
		"add":
			return await _add(step[1], step[2], step[3], step[4])
		"preset":
			return await _preset(step[1], step[2])
		"tick":
			return _tick(step[1], step[2])
		"script":
			return await _script(step[1], step[2], step[3], step[4])
		"save":
			EditorInterface.save_scene_as(step[1])
			return "" if FileAccess.file_exists(step[1]) else "the scene was not saved"
		"main":
			return _main(step[1])
	return "no such step"


# _enable enables the plugin that the project's settings list as plugin, by
# the editor's API, as a box of a tree takes no press that a script sends, and
# checks that place, a menu, its entry, and a tab of what that opens, and the
# box's column are named so.
static func _enable(place: PackedStringArray, column: String, plugin: String) -> String:
	var base := EditorInterface.get_base_control()
	var entries := []
	for menu in base.find_children(place[0], "PopupMenu", true, false):
		for i in menu.item_count:
			entries.append(menu.get_item_text(i).trim_suffix("..."))
	if not place[1] in entries:
		return "the menu %s has no %s: %s" % [place[0], place[1], entries]
	var tabs := base.find_children(place[2], "EditorPluginSettings", true, false)
	if tabs.is_empty():
		return "the project's settings have no tab %s" % place[2]
	# The tab lists the plugins that it finds as the window gets the focus.
	tabs[0].notification(Node.NOTIFICATION_WM_WINDOW_FOCUS_IN)
	var trees := tabs[0].find_children("*", "Tree", true, false)
	if trees.is_empty():
		return "the tab %s lists no plugins" % place[2]
	var tree: Tree = trees[0]
	var columns := range(tree.columns).map(func(i): return tree.get_column_title(i))
	if not column in columns:
		return "the plugins have no column %s: %s" % [column, columns]
	for item in tree.get_root().get_children():
		for i in tree.columns:
			if item.get_text(i) == plugin:
				# "res://addons/<its directory>/plugin.cfg", which the row's
				# tooltip says.
				var path: String = item.get_tooltip_text(i).get_slice("res://addons/", 1).get_slice("/", 0)
				EditorInterface.set_plugin_enabled(path, true)
				return "" if EditorInterface.is_plugin_enabled(path) else "the plugin is not enabled"
	return "the project's settings list no plugin %s" % plugin


static func _root(button: String, name: String) -> String:
	# The editor shows its docks a while after it adds the plugins.
	var base := EditorInterface.get_base_control()
	if not await _until(func(): return Hands.find(base, button) != null):
		return "the Scene dock has no such button"
	EditorInterface.set_main_screen_editor("2D")
	var error := Hands.press(base, button)
	if error != "":
		return error
	if not await _until(func(): return EditorInterface.get_edited_scene_root() != null):
		return "the editor made no scene"
	EditorInterface.get_edited_scene_root().name = name
	return ""


static func _add(type: String, button: String, name: String, parent: String) -> String:
	var inside := _node(parent)
	if inside == null:
		return "the scene has no node %s" % parent
	var before := inside.get_child_count()
	var dialog = await _open(inside, ADD_NODE, "CreateDialog")
	if dialog == null:
		return "the editor opened no dialog that adds a node"
	# The dialog's trees have fields of their own, hidden until one is edited.
	var fields: Array = dialog.find_children("*", "LineEdit", true, false).filter(
			func(field): return field.is_visible_in_tree())
	if fields.is_empty():
		return "the dialog that adds a node has no search"
	var search: LineEdit = fields[0]
	search.text = type
	search.text_changed.emit(type)
	if not await _until(func(): return _found(dialog) == type):
		return "the search for %s found %s" % [type, _found(dialog)]
	var error := Hands.press(dialog, button)
	if error != "":
		return error
	if not await _until(func(): return inside.get_child_count() > before):
		return "the editor added no node"
	inside.get_child(-1).name = name
	return ""


# _found returns the type that the dialog that adds a node has picked, which
# it names with the file of its script after it, or "" while it has none.
static func _found(dialog: ConfirmationDialog) -> String:
	if dialog.get_ok_button().disabled:
		return ""
	for tree in dialog.find_children("*", "Tree", true, false):
		if tree.is_visible_in_tree() and tree.get_selected() != null:
			return tree.get_selected().get_text(0).get_slice(" ", 0)
	return ""


static func _preset(name: String, preset: String) -> String:
	var node := _node(name)
	if node == null:
		return "the scene has no node %s" % name
	await _select(node)
	# The preset is in the popup of the toolbar's button, which is closed, so
	# that the button that opens it is the one that is to be shown.
	var button := _by_tooltip(preset, false)
	if button == null:
		return "the editor has no such preset that is enabled"
	var opener := button.get_window().get_parent()
	if not (opener is Button) or not opener.is_visible_in_tree() or opener.disabled:
		return "the toolbar has no button that opens the preset"
	button.pressed.emit()
	return ""


# _tick ticks the property that the inspector writes as label: its words are
# the property's own, but for the case of some, as BBCode.
static func _tick(name: String, label: String) -> String:
	var node := _node(name)
	if node == null:
		return "the scene has no node %s" % name
	for property in node.get_property_list():
		if property.type == TYPE_BOOL and property.name.capitalize().to_lower() == label.to_lower():
			node.set(property.name, true)
			return ""
	return "%s has no such box" % name


static func _script(name: String, path: String, button: String, source: String) -> String:
	var node := _node(name)
	if node == null:
		return "the scene has no node %s" % name
	var dialog = await _open(node, ATTACH_SCRIPT, "ScriptCreateDialog")
	if dialog == null:
		return "the editor opened no dialog that attaches a script"
	var paths: Array = dialog.find_children("*", "LineEdit", true, false).map(func(field): return field.text)
	if not path in paths:
		return "the dialog proposes another path: %s" % [paths]
	var error := Hands.press(dialog, button)
	if error != "":
		return error
	if not await _until(func(): return node.get_script() != null):
		return "the editor attached no script"
	var script: GDScript = node.get_script()
	script.source_code = source
	if ResourceSaver.save(script, path) != OK:
		return "the script was not saved"
	return "" if script.reload(true) == OK else "the script does not compile"


# _main makes the scene the project's main scene, as button does, which the
# editor has in the dialog that it shows as a project without one first runs,
# and which runs the game too, in a window of its own, so that it is only
# looked for.
static func _main(button: String) -> String:
	var buttons := EditorInterface.get_base_control().find_children("*", "Button", true, false)
	if not buttons.any(func(b): return b.text == button):
		return "the editor has no button %s" % button
	ProjectSettings.set_setting(
			"application/run/main_scene", EditorInterface.get_edited_scene_root().scene_file_path)
	return "" if ProjectSettings.save() == OK else "the project's settings were not saved"


# _open selects node, presses the button of the tooltip, and returns the
# dialog of the class that it opens, or null.
static func _open(node: Node, tooltip: String, dialog: String):
	await _select(node)
	var button := _by_tooltip(tooltip, true)
	if button == null:
		return null
	button.pressed.emit()
	var shown := []
	await _until(func():
		for d in EditorInterface.get_base_control().find_children("*", dialog, true, false):
			if d.visible:
				shown.append(d)
				return true
		return false)
	return null if shown.is_empty() else shown[0]


static func _select(node: Node) -> void:
	EditorInterface.get_selection().clear()
	EditorInterface.get_selection().add_node(node)
	await _frames(5)


# _node returns the node of the scene named name, its root among them, or null.
static func _node(name: String) -> Node:
	var root := EditorInterface.get_edited_scene_root()
	if root == null or root.name == name:
		return root
	return root.find_child(name, true, false)


# _by_tooltip returns the button of the editor that is enabled and whose
# tooltip starts with the line tooltip, of those that are shown, if shown is
# set, or null.
static func _by_tooltip(tooltip: String, shown: bool) -> BaseButton:
	for button in EditorInterface.get_base_control().find_children("*", "BaseButton", true, false):
		if (button.tooltip_text.get_slice("\n", 0) == tooltip and not button.disabled
				and (button.is_visible_in_tree() or not shown)):
			return button
	return null


static func _until(done: Callable) -> bool:
	var until := Time.get_ticks_msec() + TIMEOUT * 1000
	while Time.get_ticks_msec() < until:
		if done.call():
			return true
		await _frames(1)
	return done.call()


static func _frames(count: int) -> void:
	for i in count:
		await EditorInterface.get_base_control().get_tree().process_frame
