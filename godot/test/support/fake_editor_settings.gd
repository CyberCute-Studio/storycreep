extends RefCounted

# The part of Godot's EditorSettings that the addon uses, as a test has it,
# outside the editor: settings by name, with the property infos that the
# addon gives them, and the names of every setting that it ever set. A test
# changes a setting as the editor's settings dialog does with set_setting,
# which emits settings_changed, as EditorSettings does for a value that
# changes, and erase none.

signal settings_changed

var values := {}
var infos := {}
var set_names: Array = []


func has_setting(name: String) -> bool:
	return values.has(name)


func get_setting(name: String):
	return values.get(name)


func set_setting(name: String, value) -> void:
	var changed: bool = not values.has(name) or typeof(values[name]) != typeof(value) or values[name] != value
	values[name] = value
	if not name in set_names:
		set_names.append(name)
	if changed:
		settings_changed.emit()


func erase(name: String) -> void:
	values.erase(name)


func add_property_info(info: Dictionary) -> void:
	infos[info.name] = info


# The settings are this object's properties, as EditorSettings's are, which
# its get_property_list lists.
func _get_property_list() -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for name in values:
		out.append({"name": name, "type": typeof(values[name])})
	return out
