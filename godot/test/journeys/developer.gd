@tool
extends EditorPlugin

# The developer of journeys J5 and J6 of PRD §3 (plan item 118): a second
# plugin of the game's editor, beside the addon's, which drives the
# Storycreep dock as its developer does, through its controls alone, by what
# they say, in the script that STORYCREEP_JOURNEY names (hands.gd), and quits
# the editor once it is done. web/app/e2e/journey-godot.spec.ts writes the
# script, and checks what the dock showed. Without the variable, as while the
# project is imported, it does nothing. The reader of the documentation's
# tutorial is one too (plan item 138, web/app/walkthrough/tutorial.spec.ts),
# who enables the addon, and builds a scene, by the steps of scene.gd.
#
# Its steps: ["open"] shows the dock in the editor's bottom panel, ["tab",
# title] a tab of it, ["fill", label, text] types in the field that the label
# names, before it or as its placeholder, ["press", text] presses a button,
# of the dialog that is open, if one is, ["select", text] picks the row of the
# tab's list, as a release by its version, or of its tree, whose groups are
# expanded, ["pick", menu, text] an entry of the menu that the button menu
# opens, the first that starts with text, and ["expand"] expands the groups
# of the tab's tree. Each waits until the dock and the editor have done what
# it started, and so do those of scene.gd, which need no dock.

const Hands := preload("hands.gd")
const Scene := preload("scene.gd")
const Dock := preload("res://addons/storycreep/editor/dock.gd")

# The longest that a step may take, in seconds.
const TIMEOUT := 60.0

var _dock: Control = null


func _enter_tree() -> void:
	var steps = Hands.steps()
	if steps != null:
		_journey.call_deferred(steps)


func _journey(steps: Array) -> void:
	var taken := []
	var error := ""
	for step in steps:
		error = await _take(step)
		if error == "":
			error = await _done()
		taken.append({"step": step, "shown": Hands.shown(_view()) if _dock != null else []})
		if error != "":
			error = "%s: %s" % [step, error]
			break
	Hands.say(taken, error)
	get_tree().quit(0 if error == "" else 1)


# _view returns what the developer looks at: the dialog that is open over the
# dock, or the dock.
func _view() -> Node:
	for dialog in _dock.find_children("*", "AcceptDialog", true, false):
		if dialog.visible:
			return dialog
	return _dock


func _take(step: Array) -> String:
	if step[0] in Scene.VERBS:
		return await Scene.take(step)
	if _dock == null and step[0] != "open":
		return "the dock is not open"
	match step[0]:
		"open":
			return await _open()
		"tab":
			var tabs: TabContainer = _dock.find_children("*", "TabContainer", true, false)[0]
			for i in tabs.get_tab_count():
				if tabs.get_tab_title(i) == step[1] and not tabs.is_tab_disabled(i) and not tabs.is_tab_hidden(i):
					tabs.current_tab = i
					return ""
			return "the dock has no such tab that can be opened"
		"fill":
			var field := _field(step[1])
			if field == null or not field.editable:
				return "no field that takes a text is named so: %s" % [Hands.shown(_view())]
			field.text = step[2]
			field.text_changed.emit(field.text)
			return ""
		"press":
			return Hands.press(_view(), step[1])
		"select":
			for tree in _trees():
				var item := _row(tree.get_root(), step[1])
				if item != null:
					item.select(0)
					return ""
			return "no list has such a row: %s" % [Hands.shown(_view())]
		"pick":
			return _pick(step[1], step[2])
		"expand":
			for tree in _trees():
				for item in tree.get_root().get_children():
					item.collapsed = false
			return ""
	return "no such step"


# _open shows the dock, once the editor has read the project's files and the
# addon's plugin has added it.
func _open() -> String:
	var until := Time.get_ticks_msec() + TIMEOUT * 1000
	while Time.get_ticks_msec() < until:
		await get_tree().process_frame
		if EditorInterface.get_resource_filesystem().is_scanning():
			continue
		for panel in EditorInterface.get_base_control().find_children("*", "VBoxContainer", true, false):
			if panel.get_script() == Dock:
				_dock = panel
				make_bottom_panel_item_visible(_dock)
				return ""
	return "the addon added no dock"


# _field returns the field that is shown after a label of text, or whose
# placeholder starts with text, or null.
func _field(text: String) -> LineEdit:
	for field in _view().find_children("*", "LineEdit", true, false):
		if not field.is_visible_in_tree():
			continue
		var before = field.get_parent().get_child(field.get_index() - 1) if field.get_index() > 0 else null
		if (before is Label and before.text == text) or field.placeholder_text.begins_with(text):
			return field
	return null


# _row returns the row under item that is shown and whose first column says
# text, or null.
func _row(item: TreeItem, text: String) -> TreeItem:
	for child in item.get_children():
		if child.get_text(0) == text:
			return child
		var row := _row(child, text) if not child.collapsed else null
		if row != null:
			return row
	return null


func _trees() -> Array:
	return _view().find_children("*", "Tree", true, false).filter(
			func(tree): return tree.is_visible_in_tree() and tree.get_root() != null)


func _pick(menu: String, text: String) -> String:
	var button = Hands.find(_view(), menu)
	if not (button is MenuButton) or button.disabled:
		return "no menu that is enabled is named so: %s" % [Hands.shown(_view())]
	button.show_popup()
	var popup: PopupMenu = button.get_popup()
	for i in popup.item_count:
		if popup.get_item_text(i).begins_with(text) and not popup.is_item_disabled(i):
			popup.hide()
			popup.id_pressed.emit(popup.get_item_id(i))
			return ""
	popup.hide()
	return "the menu has no such entry: %s" % [range(popup.item_count).map(popup.get_item_text)]


# _done waits until the dock and the editor have done what a step started:
# the requests and the diffs of the dock's tabs, and the editor's scan of the
# project's files, which an apply asks for.
func _done() -> String:
	var until := Time.get_ticks_msec() + TIMEOUT * 1000
	var quiet := 0
	while Time.get_ticks_msec() < until:
		await get_tree().process_frame
		quiet = 0 if _busy() else quiet + 1
		if quiet >= 5:
			return ""
	return "the editor was still at work %d seconds later: %s" % [
			int(TIMEOUT), Hands.shown(_view()) if _dock != null else []]


func _busy() -> bool:
	if EditorInterface.get_resource_filesystem().is_scanning():
		return true
	if _dock == null:
		return false
	for tab in [_dock.releases(), _dock.changes(), _dock.status()]:
		if tab.cancel_enabled():
			return true
	# The Connection tab's Cancel is enabled while it tests the connection.
	for button in _dock.connection().find_children("*", "Button", true, false):
		if button.text == "Cancel" and not button.disabled:
			return true
	return false
