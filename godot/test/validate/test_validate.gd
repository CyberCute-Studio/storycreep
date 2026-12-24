extends GutTest

# Validate (PRD FR-GODOT-04, §6.4, §7.9; editor/validate/validate.gd): the
# game's files in res://storycreep/ checked against their manifest, the
# format's schemas, and each other, each problem named with its file, and
# what the files and the export presets warn of.

const Validate := preload("res://addons/storycreep/editor/validate/validate.gd")
const ValidateJob := preload("res://addons/storycreep/editor/validate/validate_job.gd")
const References := preload("res://addons/storycreep/editor/validate/references.gd")
const SchemaVersions := preload("res://addons/storycreep/runtime/schema_versions.gd")
const Builtins := preload("res://addons/storycreep/runtime/builtins.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const Archives := preload("res://test/support/archives.gd")
const LargeSnapshot := preload("res://test/support/large_snapshot.gd")

const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const R130 := "snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9"
const ROOT := "user://storycreep-validate-test"
const GAME := "user://storycreep-validate-test/game"
const PRESETS := "user://storycreep-validate-test/export_presets.cfg"
const HARBOUR := "boards/harbour-intro.json"
const HOOK := "../testdata/synthetic-schema/register.gd"

var _messages


# NoSchemas is the registry of an addon whose JSON Schemas cannot be read.
class NoSchemas extends StorycreepSchemaVersions:
	func schemas_of(_version: int) -> Dictionary:
		return {}


func before_each():
	_messages = Messages.new("en")
	Disk.remove_tree(ROOT)
	Archives.write_game(GAME, Archives.release(PROJECT, R130, "1.3.0"))
	_presets("all_resources", "", "")


func after_each():
	Disk.remove_tree(ROOT)
	assert_eq(_messages.problems.size(), 0, str(_messages.problems))


func test_a_release_as_pulled_passes():
	var r := _run()
	assert_true(r.ok, str(r.errors))
	assert_eq([r.state, r.errors, r.warnings, r.more], [Validate.CHECKED, [], [], 0])
	assert_eq(r.manifest.project_id, PROJECT)
	assert_eq([r.manifest.channel, r.manifest.version, r.manifest.snapshot_id], ["release", "1.3.0", R130])
	assert_eq(r.manifest.files, Archives.FILES.size())
	assert_eq(Validate.text(_messages, r, GAME), "The files in %s/ pass every check: release 1.3.0, 7 files, " % GAME
			+ "as storycreep.json records them.")


# Verifies: FR-GODOT-04/AC1
func test_a_corrupted_or_truncated_board_is_named():
	var bytes := FileAccess.get_file_as_bytes(GAME.path_join(HARBOUR))
	Disk.write_file(GAME.path_join(HARBOUR), bytes.slice(0, bytes.size() / 2))
	var r := _run()
	assert_false(r.ok)
	assert_eq(_codes(r), [[Validate.HASH_MISMATCH, HARBOUR]])
	var text := Validate.text(_messages, r, GAME)
	assert_eq(text, "Validate found 1 problem in %s/:\n%s: its bytes are not those that storycreep.json " % [GAME, HARBOUR]
			+ "records, as when it was changed by hand or cut short.")
	# One byte changed, which leaves the board JSON, is named alike.
	bytes[bytes.size() / 2] = bytes[bytes.size() / 2] ^ 0x01
	Disk.write_file(GAME.path_join(HARBOUR), bytes)
	assert_eq(_codes(_run()), [[Validate.HASH_MISMATCH, HARBOUR]])
	# And so is a board that is gone, or a folder in its place.
	DirAccess.remove_absolute(GAME.path_join(HARBOUR))
	assert_eq(_codes(_run()), [[Validate.MISSING, HARBOUR]])
	DirAccess.make_dir_absolute(GAME.path_join(HARBOUR))
	assert_eq(_codes(_run()), [[Validate.NOT_FILE, HARBOUR]])


func test_nothing_pulled_checks_the_export_presets_alone():
	Disk.remove_tree(GAME)
	DirAccess.make_dir_recursive_absolute(GAME)
	Disk.write_file(GAME.path_join("connection.json"), "{}".to_utf8_buffer())
	var r := _run()
	assert_true(r.ok)
	assert_eq([r.state, r.errors, r.warnings], [Validate.NOT_PULLED, [], []])
	assert_eq(Validate.text(_messages, r, GAME), "%s/ holds no release yet, so only the export presets were checked." % GAME)


# An apply that waits for its recovery fails Validate until it ends (PRD
# §7.5), and nothing else of the files is checked.
func test_an_apply_that_did_not_end_fails():
	DirAccess.make_dir_recursive_absolute(GAME.path_join(".apply/old"))
	Disk.write_file(GAME.path_join(HARBOUR), "{".to_utf8_buffer())
	var r := _run()
	assert_eq([r.ok, r.state], [false, Validate.IN_PROGRESS])
	assert_eq(_codes(r), [[Validate.IN_PROGRESS, ".apply"]])


func test_the_manifest_must_be_json_of_the_format():
	var manifest := FileAccess.get_file_as_bytes(GAME.path_join("storycreep.json"))
	var cases := {
		"bom": PackedByteArray([0xEF, 0xBB, 0xBF]) + manifest,
		"not_utf8": manifest.slice(0, 10) + PackedByteArray([0xFF]) + manifest.slice(10),
		"syntax": manifest.slice(0, manifest.size() - 3),
		"null": _as_ast_version(manifest, "null"),
		"exponent": _as_ast_version(manifest, "1e1000"),
	}
	for reason in cases:
		Disk.write_file(GAME.path_join("storycreep.json"), cases[reason])
		var r := _run()
		assert_eq(r.errors.size(), 1, reason)
		assert_eq([r.errors[0].code, r.errors[0].path, r.errors[0].detail],
				[Validate.SCHEMA_INVALID, "storycreep.json", reason])
		assert_ne(Validate.text(_messages, r, GAME), "", reason)
	# A number of a power of 10 beyond ±400, of which Godot's JSON would warn
	# beyond ±511, which GUT 9.6 and newer fail a test of, is refused before
	# Godot reads it, as the runtime refuses it, here of a key that the
	# format does not define, in a board whose hash the manifest records;
	# one of ±400 at most is left to Godot's JSON, which reads these as 0.
	Archives.write_game(GAME, Archives.sealed(Archives.release(PROJECT, R130, "1.3.0"), HARBOUR,
			"\"schemaVersion\": 1", "\"extra\": [1e-600], \"schemaVersion\": 1"))
	var refused := _run()
	assert_eq(_codes(refused), [[Validate.SCHEMA_INVALID, HARBOUR]])
	if refused.errors.size() == 1:
		assert_eq(refused.errors[0].detail, Validate.EXPONENT)
	Archives.write_game(GAME, Archives.sealed(Archives.release(PROJECT, R130, "1.3.0"), HARBOUR,
			"\"schemaVersion\": 1", "\"extra\": [1e-400, -1e-380], \"schemaVersion\": 1"))
	assert_eq(_codes(_run()), [])
	# JSON nested deeper than Godot's JSON reads is not read, which says so.
	Disk.write_file(GAME.path_join("storycreep.json"), ("[".repeat(1100) + "]".repeat(1100)).to_utf8_buffer())
	assert_eq(Validate.text(_messages, _run(), GAME).get_slice("\n", 1),
			"storycreep.json: it is not JSON, or nests deeper than the 1,024 levels that Godot's JSON reads.")


# A manifest of a version of the format that the addon does not read is
# refused as schema_unsupported, as the runtime refuses it, whose files are
# still checked against their hashes; and one whose expressions need a newer
# language as ast_unsupported.
func test_versions_that_the_addon_does_not_read():
	_change(func(files: Dictionary): files["storycreep.json"].schemaVersion = 99)
	var bytes := FileAccess.get_file_as_bytes(GAME.path_join(HARBOUR))
	Disk.write_file(GAME.path_join(HARBOUR), bytes.slice(1))
	var r := _run()
	assert_eq(_codes(r), [[Validate.SCHEMA_UNSUPPORTED, "storycreep.json"], [Validate.HASH_MISMATCH, HARBOUR]])
	assert_string_starts_with(Validate.text(_messages, r, GAME).get_slice("\n", 1),
			"storycreep.json: it is of version 99 of the published format, and this addon reads versions 1 to 1.")
	Archives.write_game(GAME, Archives.release(PROJECT, R130, "1.3.0"))
	_change(func(files: Dictionary): files["storycreep.json"].astVersion = Builtins.AST_VERSION + 1)
	r = _run()
	assert_eq(_codes(r), [[Validate.AST_UNSUPPORTED, "storycreep.json"]])
	assert_eq(r.errors[0].detail, "%d:%d" % [Builtins.AST_VERSION + 1, Builtins.AST_VERSION])


# The synthetic version, which a test registers, is read as its schemas say.
func test_a_registered_version_is_read_by_its_schemas():
	var versions := SchemaVersions.new()
	var hook = load(ProjectSettings.globalize_path("res://").path_join(HOOK).simplify_path())
	assert_not_null(hook)
	if hook == null:
		return
	assert_eq(hook.new().register(versions), OK)
	Disk.remove_tree(GAME)
	var dir := ProjectSettings.globalize_path("res://").path_join("../testdata/synthetic-schema/fixtures/v2").simplify_path()
	var files := {}
	for path in Disk.files_under(dir):
		files[path] = FileAccess.get_file_as_bytes(dir.path_join(path))
	Archives.write_game(GAME, files)
	assert_false(_run().ok, "the addon does not read the version without the hook")
	var r := Validate.run(GAME, versions, PRESETS)
	assert_true(r.ok, str(r.errors))


# A file that its schema refuses is named, where, and by the keyword that
# refuses it, the property that it lacks, or the null that it holds.
func test_a_file_that_its_schema_refuses_is_named_where():
	_change(func(files: Dictionary): files[HARBOUR].nodes[0].position = null)
	var r := _run()
	assert_eq(_codes(r), [[Validate.SCHEMA_INVALID, HARBOUR]])
	assert_eq(r.errors[0].pointer, "/nodes/0/position")
	assert_eq(Validate.text(_messages, r, GAME).get_slice("\n", 1),
			"%s: the value at /nodes/0/position is null, which the format never holds." % HARBOUR)
	Archives.write_game(GAME, Archives.release(PROJECT, R130, "1.3.0"))
	_change(func(files: Dictionary): files[HARBOUR].nodes[0].position.erase("y"))
	r = _run()
	assert_eq([r.errors[0].pointer, r.errors[0].detail], ["/nodes/0/position", "schema:required:y"])
	assert_eq(Validate.text(_messages, r, GAME).get_slice("\n", 1),
			"%s: the object at /nodes/0/position lacks y, which its schema requires." % HARBOUR)
	Archives.write_game(GAME, Archives.release(PROJECT, R130, "1.3.0"))
	_change(func(files: Dictionary): files[HARBOUR].nodes[0].position.x = 2e9)
	r = _run()
	assert_eq(Validate.text(_messages, r, GAME).get_slice("\n", 1),
			"%s: its schema's maximum refuses the value at /nodes/0/position/x." % HARBOUR)
	Archives.write_game(GAME, Archives.release(PROJECT, R130, "1.3.0"))
	_change(func(files: Dictionary): files["storycreep.json"].schemaVersion = 0, false)
	r = _run()
	assert_eq(Validate.text(_messages, r, GAME).get_slice("\n", 1),
			"storycreep.json: its schema refuses the value at /schemaVersion.")
	# A name that propertyNames refuses is named as the name, not the value.
	Archives.write_game(GAME, Archives.release(PROJECT, R130, "1.3.0"))
	var add := func(files: Dictionary):
		var map: Dictionary = files["storycreep.json"].files
		map["boards/x.txt"] = map[HARBOUR]
	_change(add, false)
	r = _run()
	assert_eq([r.errors[0].pointer, r.errors[0].detail], ["/files/boards~1x.txt", "schema:propertyNames:boards/x.txt"])
	assert_eq(Validate.text(_messages, r, GAME).get_slice("\n", 1),
			"storycreep.json: its schema refuses the name of the member at /files/boards~1x.txt.")


# Where the addon's own JSON Schemas cannot be read, as of an addon installed
# without them, the validation ends, says so, and fails.
func test_schemas_that_the_addon_cannot_read():
	var r := Validate.run(GAME, NoSchemas.new(), PRESETS)
	assert_eq([r.ok, r.state, r.errors], [false, Validate.NO_SCHEMAS, []])
	assert_eq(Validate.text(_messages, r, GAME), "The Storycreep addon's JSON Schemas, in its runtime/schemas/ folder, "
			+ "cannot be read, as of an addon installed without them, so the files in %s/ were not checked. " % GAME
			+ "Reinstall the Storycreep addon.")


# A value of kind, type, or op that the format does not have, and a call of a
# function that the language does not have, are unknown constructs (§7.9).
func test_an_unknown_construct_is_named():
	_change(func(files: Dictionary): files[HARBOUR].nodes[0].type = "cutscene")
	var r := _run()
	assert_eq(_codes(r), [[Validate.UNKNOWN_CONSTRUCT, HARBOUR]])
	assert_eq([r.errors[0].pointer, r.errors[0].detail], ["/nodes/0/type", "cutscene"])
	assert_eq(Validate.text(_messages, r, GAME).get_slice("\n", 1),
			"%s: /nodes/0/type is cutscene, which this addon does not know. Update the Storycreep addon." % HARBOUR)
	Archives.write_game(GAME, Archives.release(PROJECT, R130, "1.3.0"))
	var at := []
	_change(func(files: Dictionary): at.append_array(_first_call(files[HARBOUR])))
	assert_false(at.is_empty(), "the fixture's board calls a function")
	if at.is_empty():
		return
	r = _run()
	assert_eq(_codes(r), [[Validate.UNKNOWN_CONSTRUCT, HARBOUR]])
	assert_eq([r.errors[0].check, r.errors[0].pointer, r.errors[0].detail],
			[References.CALL, at[0] + "/function", "teleport"])
	assert_string_contains(Validate.text(_messages, r, GAME), "calls teleport, a function that this addon does not know.")
	# A function of the game's own is one that the settings declare
	# (FR-EXPR-05).
	_change(func(files: Dictionary): files["project/settings.json"].functions = [
		{"name": "teleport", "parameters": [], "pure": true, "returns": "bool"}])
	r = _run()
	assert_eq(_codes(r), [])


func test_a_files_map_changed_by_hand_is_named():
	_change(func(files: Dictionary): files[HARBOUR].board.name = "Changed", true, false)
	var r := _run()
	assert_eq(_codes(r), [[Validate.CONTENT_HASH, "storycreep.json"], [Validate.DISAGREES, HARBOUR]])


# Each check across the files finds what it names, where it is, of a
# snapshot whose every file passes its schema.
func test_each_check_across_the_files():
	var cases := [
		[References.BOARD_FILE, "storycreep.json", "/boards/0/file"],
		[References.BOARD_INFO, HARBOUR, "/board/name"],
		[References.BOARD_ENTRY, "storycreep.json", ""],
		[References.ENTRY, "storycreep.json", "/entry/nodeId"],
		[References.SETTINGS_ENTRY, "project/settings.json", "/entry"],
		[References.VARIABLE_BOARD, "project/variables.json", ""],
		[References.COMPONENT_TYPE, "project/components.json", "/components/0/componentTypeId"],
		[References.ATTRIBUTE, "project/components.json", "/components/0/attributes"],
		[References.ATTRIBUTE_VALUE, "project/components.json", ""],
		[References.SPEAKER, HARBOUR, ""],
		[References.AST_VARIABLE, HARBOUR, ""],
		[References.JUMPER, "", ""],
		[References.COUNTS, "storycreep.json", "/counts/nodes"],
	]
	for c in cases:
		Archives.write_game(GAME, Archives.release(PROJECT, R130, "1.3.0"))
		_change(_break.bind(c[0]))
		var r := _run()
		assert_true(c[0] in _checks(r), "%s: %s" % [c[0], r.errors])
		for e in r.errors:
			if e.get("check", "") != c[0]:
				continue
			if c[1] != "":
				assert_eq(e.path, c[1], c[0])
			if c[2] != "":
				assert_eq(e.pointer, c[2], c[0])
			assert_false(Validate.text(_messages, r, GAME).contains("{"), "%s: the text is formatted" % c[0])
			break


# _break breaks the files, parsed by their paths, as the check check finds.
static func _break(files: Dictionary, check: String) -> void:
	var node := "nd_01HQ8Z41M9D2PK7VW3RBZZZZZZ"
	match check:
		References.BOARD_FILE:
			files["storycreep.json"].boards[0].file = "boards/other.json"
		References.BOARD_INFO:
			files[HARBOUR].board.name = "Renamed"
		References.BOARD_ENTRY:
			files["storycreep.json"].boards[_index_of(files, HARBOUR)].entryNodeId = node
			files[HARBOUR].board.entryNodeId = node
		References.ENTRY:
			files["storycreep.json"].entry.nodeId = node
			files["project/settings.json"].entry.nodeId = node
		References.SETTINGS_ENTRY:
			files["project/settings.json"].erase("entry")
		References.VARIABLE_BOARD:
			_board_variable(files).boardId = "bd_01HQ8Z3XK4F7NAWR5TCQZZZZZZ"
		References.COMPONENT_TYPE:
			files["project/components.json"].components[0].componentTypeId = "ct_01HQ8Z6Z9K4M1R7XTVNPQ5ZZZZ"
		References.ATTRIBUTE:
			files["project/components.json"].components[0].attributes.clear()
		References.ATTRIBUTE_VALUE:
			_wrong_value(files)
		References.SPEAKER:
			_first_with(files[HARBOUR].nodes, "speaker").speaker = "cmp_01HQ8Z7KD3M9XKDPV6NHAZZZZZ"
		References.AST_VARIABLE:
			_first_kind(files[HARBOUR], "var").ref = "var_01HQ8Z5BRT9C4F2M7XKDPVZZZZ"
		References.JUMPER:
			_first_with(_all_nodes(files), "target").target.nodeId = node
		References.COUNTS:
			files["storycreep.json"].counts.nodes += 1


# A release's jumper needs a target, which only a draft's may lack (§7.8).
func test_a_releases_jumper_needs_a_target():
	_change(func(f): _first_with(_all_nodes(f), "target").erase("target"))
	assert_true(References.JUMPER in _checks(_run()))


func test_files_that_the_manifest_does_not_list_are_warned_of():
	for path in ["notes.txt", "boards/unlisted.json", "assets/x.png", "connection.json", ".gitkeep", "boards/.hidden",
			HARBOUR + ".import"]:
		Disk.write_file(GAME.path_join(path), "x".to_utf8_buffer())
	var r := _run()
	assert_true(r.ok, "a file that the manifest does not list fails nothing")
	var paths := []
	for w in r.warnings:
		assert_eq(w.code, Validate.UNMANAGED)
		paths.append(w.path)
	assert_eq(paths, ["assets/x.png", "boards/unlisted.json", "notes.txt"])
	assert_eq(Validate.text(_messages, r, GAME), ("The files in %s/ pass every check: release 1.3.0, 7 files, as " % GAME
			+ "storycreep.json records them.\n3 files in %s/ are not listed in storycreep.json, which no pull " % GAME
			+ "touches:\nassets/x.png\nboards/unlisted.json\nnotes.txt"))


# A board that names a path that the path rules refuse is named, as a pull
# refuses it.
func test_a_path_that_the_path_rules_refuse_is_named():
	_change(func(f): f["storycreep.json"].files["boards/con.json"] = f["storycreep.json"].files[HARBOUR])
	var r := _run()
	assert_eq(_codes(r), [[Validate.BAD_PATH, "storycreep.json"]])
	assert_eq(Validate.text(_messages, r, GAME).get_slice("\n", 1),
			"storycreep.json lists boards/con.json, a path that a pull refuses (a name that Windows reserves for a device).")


func test_errors_beyond_the_limit_are_counted():
	_change(func(f):
		for i in Validate.LIMIT + 5:
			f["storycreep.json"].boards.append({"file": "boards/b%d.json" % i, "id": "bd_01HQ8Z3XK4F7NAWR5TCQ%06d" % i,
				"name": "B", "slug": "b%d" % i}))
	var r := _run()
	assert_eq(r.errors.size(), Validate.LIMIT)
	# Each board's file is not in the files map, and the count of boards is
	# not theirs.
	assert_eq(r.more, 6)
	var text := Validate.text(_messages, r, GAME)
	assert_string_starts_with(text, "Validate found 106 problems in ")
	assert_string_ends_with(text, "\n…and 6 more problems.")


# A large project's files are checked off the main thread, which a cancel
# stops.
func test_the_job_runs_off_the_main_thread_and_is_cancelled():
	Disk.remove_tree(GAME)
	Archives.write_game(GAME, LargeSnapshot.release())
	var job := ValidateJob.new()
	var ended := []
	job.finished.connect(func(r): ended.append(r))
	job.start(GAME, SchemaVersions.new(), PRESETS)
	assert_true(job.running())
	await wait_until(func(): return not ended.is_empty(), 60, "the validation ends")
	assert_eq(ended.size(), 1)
	if ended.is_empty():
		job.wait()
		return
	assert_true(ended[0].ok, str(ended[0].errors))
	gut.p("the large project validated in %d ms" % ended[0].msec)
	ended.clear()
	job = ValidateJob.new()
	job.finished.connect(func(r): ended.append(r))
	job.start(GAME, SchemaVersions.new(), PRESETS)
	job.cancel()
	await wait_until(func(): return not ended.is_empty(), 60, "the validation ends")
	assert_eq(ended.size(), 1)
	if ended.is_empty():
		job.wait()
		return
	assert_eq(ended[0].state, Validate.CANCELLED)
	assert_eq(Validate.text(_messages, ended[0], GAME), "The validation was cancelled.")


# A cancel stops the hash of a large asset part of the way, as before
# anything moves the files: the editor never waits for the rest of it.
func test_a_cancel_stops_the_hash_of_a_large_asset():
	var path := ROOT.path_join("large.bin")
	var bytes := PackedByteArray()
	bytes.resize(3 * Disk.CHUNK)
	Disk.write_file(path, bytes)
	var asked := [0]
	var cancel := func() -> bool:
		asked[0] += 1
		return asked[0] > 1
	assert_eq(Disk.hash_of_file(path, cancel), "", "the hash stops before its second chunk")
	assert_eq(asked[0], 2)
	assert_eq(Disk.hash_of_file(path, func() -> bool: return false), Disk.hash_of(bytes))


func _run() -> Dictionary:
	return Validate.run(GAME, null, PRESETS)


func _presets(mode: String, include: String, exclude: String) -> void:
	var cfg := ConfigFile.new()
	cfg.set_value("preset.0", "name", "Linux")
	cfg.set_value("preset.0", "platform", "Linux")
	cfg.set_value("preset.0", "export_filter", mode)
	cfg.set_value("preset.0", "include_filter", include)
	cfg.set_value("preset.0", "exclude_filter", exclude)
	DirAccess.make_dir_recursive_absolute(ROOT)
	assert_eq(cfg.save(PRESETS), OK)


# _change parses the game's files of JSON, has change change them, by their
# paths, and writes them back, recording each file's hash in the manifest,
# unless record is false, and the files map's content hash, unless content
# is false.
func _change(change: Callable, record: bool = true, content: bool = true) -> void:
	var files := {}
	for path in Disk.files_under(GAME):
		if path.get_extension() == "json":
			files[path] = JSON.parse_string(FileAccess.get_file_as_string(GAME.path_join(path)))
	var before := {}
	for path in files:
		before[path] = JSON.stringify(files[path])
	change.call(files)
	var manifest: Dictionary = files["storycreep.json"]
	for path in files:
		if path == "storycreep.json" or JSON.stringify(files[path]) == before[path]:
			continue
		var bytes := JSON.stringify(files[path], "  ", true).to_utf8_buffer()
		Disk.write_file(GAME.path_join(path), bytes)
		if record:
			manifest.files[path] = Disk.hash_of(bytes)
	if record and content:
		manifest.snapshot.contentHash = Validate._content_hash(manifest.files)
	Disk.write_file(GAME.path_join("storycreep.json"), JSON.stringify(manifest, "  ", true).to_utf8_buffer())


# _as_ast_version returns the manifest's bytes, manifest, with its astVersion
# written as value.
static func _as_ast_version(manifest: PackedByteArray, value: String) -> PackedByteArray:
	var text := RegEx.create_from_string("\"astVersion\": [0-9.]+").sub(manifest.get_string_from_utf8(),
			"\"astVersion\": " + value)
	assert(text.contains(value))
	return text.to_utf8_buffer()


static func _codes(r: Dictionary) -> Array:
	var out := []
	for e in r.errors:
		out.append([e.code, e.path])
	return out


static func _checks(r: Dictionary) -> Array:
	var out := []
	for e in r.errors:
		out.append(e.get("check", ""))
	return out


static func _index_of(files: Dictionary, path: String) -> int:
	var boards: Array = files["storycreep.json"].boards
	for i in boards.size():
		if boards[i].file == path:
			return i
	return -1


static func _all_nodes(files: Dictionary) -> Array:
	var out := []
	for path in files:
		if path.begins_with("boards/"):
			out.append_array(files[path].nodes)
	return out


static func _first_with(items: Array, key: String) -> Dictionary:
	for item in items:
		if item.has(key):
			return item
	assert(false, "no item has " + key)
	return {}


static func _board_variable(files: Dictionary) -> Dictionary:
	for v in files["project/variables.json"].variables:
		if v.scope == "board":
			return v
	assert(false, "no variable of a board")
	return {}


# _wrong_value sets the first value of a component's attributes to one that
# is not of its definition's type.
static func _wrong_value(files: Dictionary) -> void:
	var definitions := {}
	for t in files["project/component_types.json"].componentTypes:
		for d in t.attributes:
			definitions[d.id] = d
	for c in files["project/components.json"].components:
		for key in c.attributes:
			match String(definitions[key].type):
				"bool", "string", "text":
					c.attributes[key] = 1
				"int", "float":
					c.attributes[key] = "x"
				"enum":
					c.attributes[key] = "not-an-option"
			return
	assert(false, "no value of an attribute")


# _first_kind returns the first AST node of kind in a board, in its
# connections' conditions and scripts and its nodes' scripts.
static func _first_kind(board: Dictionary, kind: String) -> Dictionary:
	var stack := []
	for c in board.connections:
		for key in ["condition", "onTraverse"]:
			if c.has(key):
				stack.append(c[key].ast)
	for n in board.nodes:
		for key in ["onEnter", "onExit"]:
			if n.has(key):
				stack.append(n[key].ast)
	while not stack.is_empty():
		var n = stack.pop_back()
		if typeof(n) == TYPE_DICTIONARY:
			if n.get("kind") == kind:
				return n
			stack.append_array(n.values())
		elif typeof(n) == TYPE_ARRAY:
			stack.append_array(n)
	assert(false, "no AST node of kind " + kind)
	return {}


# _first_call renames the first call of the board's ASTs to teleport, and
# returns its JSON Pointer, or [] where it has none.
static func _first_call(board: Dictionary) -> Array:
	var stack := []
	for i in board.connections.size():
		for key in ["condition", "onTraverse"]:
			if board.connections[i].has(key):
				stack.append([board.connections[i][key].ast, "/connections/%d/%s/ast" % [i, key]])
	for i in board.nodes.size():
		for key in ["onEnter", "onExit"]:
			if board.nodes[i].has(key):
				stack.append([board.nodes[i][key].ast, "/nodes/%d/%s/ast" % [i, key]])
	while not stack.is_empty():
		var task: Array = stack.pop_front()
		var n = task[0]
		if typeof(n) == TYPE_DICTIONARY:
			if n.get("kind") == "call":
				n.function = "teleport"
				return [task[1]]
			for key in n:
				stack.append([n[key], task[1] + "/" + key])
		elif typeof(n) == TYPE_ARRAY:
			for i in n.size():
				stack.append([n[i], "%s/%d" % [task[1], i]])
	return []
