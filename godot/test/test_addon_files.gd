extends GutTest

# The addon's files: its runtime, which an exported game carries alone, and
# which needs nothing of the editor plugin (PRD §8.4, §8.7), and the
# synthetic schema version's hook, which no file of the project names.

const ADDON := "res://addons/storycreep"
# The patterns of an export preset's exclude filter that leave the editor
# plugin's files, and the headless pull's, out of a game, as the addon's
# README.md gives them.
const EDITOR_FILES := ["addons/storycreep/plugin.gd", "addons/storycreep/editor/*", "addons/storycreep/cli/*"]


# _files returns the paths of the files under dir, a res:// directory, but
# for the hidden directories and those named in skip.
func _files(dir: String, skip: Array = []) -> Array:
	var out := []
	for file in DirAccess.get_files_at(dir):
		out.append(dir.path_join(file))
	for sub in DirAccess.get_directories_at(dir):
		var path := dir.path_join(sub)
		if sub.begins_with(".") or path in skip:
			continue
		out.append_array(_files(path, skip))
	return out


# _code returns a GDScript file's text without its comments, as far as a line
# comment that no string before it on its line holds a "#" of.
func _code(path: String) -> String:
	var lines := []
	for line in FileAccess.get_file_as_string(path).split("\n"):
		var hash := line.find("#")
		lines.append(line if hash < 0 else line.substr(0, hash))
	return "\n".join(PackedStringArray(lines))


# _excluded reports whether an export filter of patterns, separated by
# commas, leaves out the file at path, a res:// path, as Godot's exporter
# matches them: with and without res://, ignoring case, where * is any text.
func _excluded(path: String, filter: String) -> bool:
	for pattern in filter.split(","):
		pattern = pattern.strip_edges()
		if pattern != "" and (path.matchn(pattern) or path.trim_prefix("res://").matchn(pattern)):
			return true
	return false


# The patterns of README.md leave out every file of the addon that a game's
# export could carry but its runtime's, and so does the project's own export
# preset, which CI exports a game with, whose files TestExportedPack lists
# (server/internal/godot): each resource, which an export carries unless its
# preset leaves it out, as a script, and each JSON file, which an include
# filter for the game's narrative, such as *.json, may name. The other files
# of the addon, as its README.md and plugin.cfg, are carried only by an
# include filter that names them.
func test_an_export_filter_leaves_out_every_file_but_the_runtimes():
	var readme := FileAccess.get_file_as_string(ADDON.path_join("README.md"))
	var filter := ", ".join(PackedStringArray(EDITOR_FILES))
	assert_ne(readme.find(filter), -1, "README.md gives the filter")
	var presets := ConfigFile.new()
	assert_eq(presets.load("res://export_presets.cfg"), OK)
	var preset_filter := String(presets.get_value("preset.0", "exclude_filter", ""))
	var runtime := 0
	var editor := 0
	for path in _files(ADDON):
		if not ResourceLoader.exists(path) and path.get_extension() != "json":
			continue
		var kept: bool = path.begins_with(ADDON.path_join("runtime/"))
		if kept:
			runtime += 1
		else:
			editor += 1
		for f in [filter, preset_filter]:
			assert_eq(_excluded(path, f), not kept, "%s with the filter %s" % [path, f])
	assert_gt(runtime, 0, "the runtime has files")
	assert_gt(editor, 0, "the editor plugin has files")


# No script of the runtime names a file of the editor plugin or of the
# headless pull, or a class of the editor's, so that it runs in an exported
# game, which has none of them.
func test_the_runtime_needs_nothing_of_the_editor():
	var editor_class := RegEx.create_from_string("\\bEditor[A-Z]\\w*")
	var scripts := 0
	for path in _files(ADDON.path_join("runtime")):
		if path.get_extension() != "gd":
			continue
		scripts += 1
		var code := _code(path)
		assert_null(editor_class.search(code), "%s names a class of the editor" % path)
		for name in ["editor/", "cli/", "plugin.gd", "plugin.cfg"]:
			assert_eq(code.find(name), -1, "%s names %s" % [path, name])
	assert_gt(scripts, 0, "the runtime has scripts")


# No file of the addon's project but its tests names the synthetic version's
# registration hook, outside a comment, so that no game or editor reads the
# version (plan note N2).
func test_no_file_but_a_test_names_the_synthetic_version():
	var hook := "synthetic-schema"
	for path in _files("res://", ["res://test", "res://addons/gut"]):
		var text := ""
		if path.get_extension() == "gd":
			text = _code(path)
		elif path.get_extension() in ["tscn", "tres", "cfg", "godot", "json"]:
			text = FileAccess.get_file_as_string(path)
		assert_eq(text.find(hook), -1, "%s names %s" % [path, hook])
	assert_ne(FileAccess.get_file_as_string("res://test/test_schema_versions.gd").find(hook), -1,
			"the test of the registry loads the hook")
