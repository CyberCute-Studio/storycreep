@tool
extends RefCounted

# What the developer of a journey, in the editor, and its player, in the
# game, have in common (developer.gd, player.gd): the script of the steps
# that they take, eyes, which read the text that a control shows, and hands,
# which press a button that is shown and enabled, by what it says, and
# nothing else, as a person does.
#
# The journey's script is a JSON file, whose path STORYCREEP_JOURNEY holds:
# an array of steps, each an array of a verb and what it acts on. Beside it,
# at the same path and ".said", the steps that were taken are written as the
# journey ends, as JSON: {"error": "", "steps": [{"step", "shown"}]}, each
# with the texts that were shown once it was done, and the error what kept a
# step from being taken, which ends the journey.

const VARIABLE := "STORYCREEP_JOURNEY"


# steps returns the steps of the journey's script, or null without one.
static func steps():
	var path := OS.get_environment(VARIABLE)
	if path == "":
		return null
	var read = JSON.parse_string(FileAccess.get_file_as_string(path))
	return read if typeof(read) == TYPE_ARRAY else []


# say writes what the journey's steps showed, and error, beside its script.
static func say(taken: Array, error: String) -> void:
	var f := FileAccess.open(OS.get_environment(VARIABLE) + ".said", FileAccess.WRITE)
	f.store_string(JSON.stringify({"error": error, "steps": taken}))
	f.close()


# shown returns the texts that node and what it holds show, in their order:
# of each label and button that is visible, and the rows of each tree, their
# columns joined by " | ", those of a collapsed row left out.
static func shown(node: Node) -> Array:
	var out := []
	for n in [node] + node.find_children("*", "", true, false):
		if n is Window and not n.visible:
			continue
		if not (n is Control) or not n.is_visible_in_tree():
			continue
		if n is Label or n is Button:
			if n.text != "":
				out.append(n.text)
		elif n is RichTextLabel:
			if n.get_parsed_text() != "":
				out.append(n.get_parsed_text())
		elif n is Tree and n.get_root() != null:
			_rows(n, n.get_root(), out)
	return out


static func _rows(tree: Tree, item: TreeItem, out: Array) -> void:
	for child in item.get_children():
		var columns := PackedStringArray()
		for column in tree.columns:
			columns.append(child.get_text(column))
		out.append(" | ".join(columns))
		if not child.collapsed:
			_rows(tree, child, out)


# press presses the button under node that says text, which is shown and
# enabled, and returns "", or why it cannot.
static func press(node: Node, text: String) -> String:
	var button = find(node, text)
	if button == null:
		return "no button says \"%s\": %s" % [text, shown(node)]
	if button.disabled:
		return "the button \"%s\" is disabled: %s" % [text, shown(node)]
	button.pressed.emit()
	return ""


# find returns the button under node that is shown and says text, or null.
static func find(node: Node, text: String):
	for button in node.find_children("*", "BaseButton", true, false):
		if button.is_visible_in_tree() and "text" in button and button.text == text:
			return button
	return null
