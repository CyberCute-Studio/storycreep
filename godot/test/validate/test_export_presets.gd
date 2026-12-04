extends GutTest

# The export presets' check of Validate (PRD FR-GODOT-04 AC2, §8.7;
# editor/validate/export_presets.gd): a preset that would leave a JSON file of
# res://storycreep/ out of the game that it exports is named, with what to
# change, as Godot 4.3 and 4.7 export them.

const ExportPresets := preload("res://addons/storycreep/editor/validate/export_presets.gd")
const Validate := preload("res://addons/storycreep/editor/validate/validate.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const Archives := preload("res://test/support/archives.gd")

const ROOT := "user://storycreep-presets-test"
const PRESETS := "user://storycreep-presets-test/export_presets.cfg"
const GAME := "user://storycreep-presets-test/game"
const PATHS := ["res://storycreep/storycreep.json", "res://storycreep/boards/intro.json",
	"res://storycreep/project/settings.json"]

var _messages


func before_each():
	_messages = Messages.new("en")
	Disk.remove_tree(ROOT)
	DirAccess.make_dir_recursive_absolute(ROOT)


func after_each():
	Disk.remove_tree(ROOT)
	assert_eq(_messages.problems.size(), 0, str(_messages.problems))


# A preset that exports the scenes that it selects leaves every JSON file
# out, and Validate names it, and says what to add.
# Verifies: FR-GODOT-04/AC2
func test_a_preset_that_leaves_the_json_out_is_named():
	_write([{"name": "Web", "export_filter": "scenes"}, {"name": "Linux", "export_filter": "all_resources"}])
	var checked := ExportPresets.check(PRESETS, PATHS)
	assert_eq(checked, {"ok": true, "presets": [{"preset": "Web", "paths": PATHS, "cause": ExportPresets.NOT_INCLUDED,
		"pattern": ""}]})
	Archives.write_game(GAME, Archives.release("prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP", "snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9"))
	var r := Validate.run(GAME, null, PRESETS)
	assert_true(r.ok, "a warning fails nothing")
	assert_eq(r.warnings.size(), 1)
	assert_eq([r.warnings[0].code, r.warnings[0].preset, r.warnings[0].paths.size()],
			[Validate.EXPORT_EXCLUDED, "Web", Archives.FILES.size() + 1])
	assert_eq(Validate.text(_messages, r, GAME).get_slice("\n", 1), "The export preset \"Web\" leaves " +
			"res://storycreep/storycreep.json and 7 other JSON files out of the game that it exports, which the runtime " +
			"then cannot read. Add storycreep/*.json to its include filter, under Resources.")


# The include filter that the addon's README gives keeps them, unless the
# exclude filter names them, which the warning names.
func test_the_include_and_exclude_filters():
	_write([{"name": "Web", "export_filter": "scenes", "include_filter": "*.png, " + ExportPresets.FILTER}])
	assert_eq(ExportPresets.check(PRESETS, PATHS).presets, [])
	_write([{"name": "Web", "export_filter": "scenes", "include_filter": "storycreep/*.json",
		"exclude_filter": "tools/*, res://storycreep/boards/*"}])
	assert_eq(ExportPresets.check(PRESETS, PATHS).presets, [{"preset": "Web", "paths": [PATHS[1]],
		"cause": ExportPresets.EXCLUDED, "pattern": "res://storycreep/boards/*"}])
	_write([{"name": "Linux", "export_filter": "all_resources", "exclude_filter": "*.JSON"}])
	var excluded: Dictionary = ExportPresets.check(PRESETS, PATHS).presets[0]
	assert_eq([excluded.cause, excluded.pattern, excluded.paths], [ExportPresets.EXCLUDED, "*.JSON", PATHS])
	var r := {"state": Validate.NOT_PULLED, "errors": [], "more": 0, "manifest": {},
		"warnings": [{"code": Validate.EXPORT_EXCLUDED, "path": PRESETS, "pointer": "", "detail": ""}]}
	r.warnings[0].merge(excluded)
	assert_eq(Validate.text(_messages, r, GAME).get_slice("\n", 1), "The export preset \"Linux\" leaves " +
			"res://storycreep/storycreep.json and 2 other JSON files out of the game that it exports, which the runtime " +
			"then cannot read. Its exclude filter's pattern \"*.JSON\" names them: remove or narrow that pattern, " +
			"under Resources.")
	assert_eq(ExportPresets.matching("res://storycreep/a.json", "  , storycreep/?.json"), "storycreep/?.json")
	assert_eq(ExportPresets.matching("res://storycreep/ab.json", "storycreep/?.json"), "")


# A preset that leaves files out for several causes, or by several patterns,
# is named once for each, with what to change for those files.
func test_each_cause_is_named_with_its_files():
	_write([{"name": "Web", "export_filter": "scenes",
		"exclude_filter": "storycreep/storycreep.json, storycreep/project/*"}])
	assert_eq(ExportPresets.check(PRESETS, PATHS).presets, [
		{"preset": "Web", "paths": [PATHS[0]], "cause": ExportPresets.EXCLUDED, "pattern": "storycreep/storycreep.json"},
		{"preset": "Web", "paths": [PATHS[1]], "cause": ExportPresets.NOT_INCLUDED, "pattern": ""},
		{"preset": "Web", "paths": [PATHS[2]], "cause": ExportPresets.EXCLUDED, "pattern": "storycreep/project/*"}])
	var r := {"state": Validate.NOT_PULLED, "errors": [], "more": 0, "manifest": {}, "warnings": []}
	for preset in ExportPresets.check(PRESETS, PATHS).presets:
		var w := {"code": Validate.EXPORT_EXCLUDED, "path": PRESETS, "pointer": "", "detail": ""}
		w.merge(preset)
		r.warnings.append(w)
	assert_eq(Validate.text(_messages, r, GAME).get_slice("\n", 2), "The export preset \"Web\" leaves " +
			"res://storycreep/boards/intro.json out of the game that it exports, which the runtime then cannot read. " +
			"Add storycreep/*.json to its include filter, under Resources.")


# A value of another type than Godot writes, as of a file changed by hand,
# is read as Godot reads it, on the validation's thread too, where an error
# would stop the validation: a list of files that is no list as none, and
# any other value as its text.
func test_values_of_another_type():
	_write([{"name": 7, "export_filter": "resources", "export_files": PATHS[0], "include_filter": 5,
		"exclude_filter": ["x"]}, {"name": "Server", "export_filter": "customized",
		"customized_files": {"res://storycreep/": 1}}])
	assert_eq(ExportPresets.check(PRESETS, PATHS).presets, [
		{"preset": "7", "paths": PATHS, "cause": ExportPresets.NOT_INCLUDED, "pattern": ""}])
	var thread := Thread.new()
	thread.start(func(): return ExportPresets.check(PRESETS, PATHS))
	assert_eq(thread.wait_to_finish().presets.size(), 1)


# A preset of the resources that it selects keeps those alone, and one of
# every resource but those that it selects leaves those out.
func test_the_selected_resources():
	_write([{"name": "Some", "export_filter": "resources", "export_files": PackedStringArray([PATHS[0]])},
		{"name": "AllBut", "export_filter": "exclude", "export_files": PackedStringArray([PATHS[1]])}])
	assert_eq(ExportPresets.check(PRESETS, PATHS).presets, [
		{"preset": "Some", "paths": [PATHS[1], PATHS[2]], "cause": ExportPresets.NOT_INCLUDED, "pattern": ""},
		{"preset": "AllBut", "paths": [PATHS[1]], "cause": ExportPresets.NOT_INCLUDED, "pattern": ""}])


# A dedicated server's preset removes the files whose mode, or whose nearest
# folder's, as res://…/, is remove.
func test_a_dedicated_servers_customized_files():
	_write([{"name": "Server", "export_filter": "customized", "dedicated_server": true,
		"customized_files": {"res://": "strip", "res://storycreep/": "remove", PATHS[0]: "keep"}},
		{"name": "NoSlash", "export_filter": "customized", "customized_files": {"res://storycreep": "remove"}}])
	assert_eq(ExportPresets.check(PRESETS, PATHS).presets, [
		{"preset": "Server", "paths": [PATHS[1], PATHS[2]], "cause": ExportPresets.NOT_INCLUDED, "pattern": ""}])


# A project without presets has none to warn of. (A file that Godot cannot
# parse is reported by Godot itself as ConfigFile reads it, which no test
# here may have it do.)
func test_presets_that_are_not_there_or_of_another_mode():
	assert_eq(ExportPresets.check(ROOT.path_join("none.cfg"), PATHS), {"ok": true, "presets": []})
	_write([{"name": "Later", "export_filter": "some_future_mode"}])
	assert_eq(ExportPresets.check(PRESETS, PATHS).presets, [], "a mode that no Godot of the range writes is passed over")


# The addon's own project's preset, which CI exports a game with, keeps the
# game's narrative.
func test_the_addons_own_preset_keeps_the_json():
	assert_eq(ExportPresets.check("res://export_presets.cfg", PATHS), {"ok": true, "presets": []})


# _write writes presets, each the keys of a preset section, to PRESETS.
func _write(presets: Array) -> void:
	var cfg := ConfigFile.new()
	for i in presets.size():
		cfg.set_value("preset.%d" % i, "platform", "Linux")
		for key in presets[i]:
			cfg.set_value("preset.%d" % i, key, presets[i][key])
	assert_eq(cfg.save(PRESETS), OK)
