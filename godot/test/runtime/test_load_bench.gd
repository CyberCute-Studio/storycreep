extends GutTest

# The time of the runtime's loads (PRD NFR-PERF-14, FR-GODOT-05 AC1, §9.1):
# the manifest's load, with the project's files, and each board's, of a
# project of the `medium` fixture's counts, and the load of a project of
# 5,000 nodes on 40 boards, which reads only the manifest and the project's
# files. Their bounds are NFR-PERF-14's, on a mid-range Android device, which
# a desktop beats by far, so that CI fails only a load that has grown many
# times slower, and the checklist of plan item 119 runs this test on the
# reference device. Each run prints what it measured. The projects are
# built here, as large_snapshot.gd builds them, since the fixtures
# themselves are built through the server, with IDs as the server writes
# them, whose text holds what an exported project's does.

const Reader := preload("res://addons/storycreep/runtime/reader.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const LargeSnapshot := preload("res://test/support/large_snapshot.gd")
const Timing := preload("res://test/support/timing.gd")

const ROOT := "user://storycreep-load-bench"
# NFR-PERF-14's bounds: a manifest's load, and a board's, in milliseconds.
const MANIFEST_MSEC := 100.0
const BOARD_MSEC := 50.0
# How many times each load is measured, of which the median counts.
const RUNS := 7


func before_all():
	Disk.remove_tree(ROOT)


func after_all():
	Disk.remove_tree(ROOT)


# Verifies: NFR-PERF-14
func test_the_medium_fixtures_manifest_and_boards_load_within_their_bounds():
	var dir := _write("medium", LargeSnapshot.with_server_ids(LargeSnapshot.release(false, 20, 100, 300, 30)))
	var loads := []
	var boards := {}
	for run in RUNS:
		var start := Time.get_ticks_usec()
		var p := StorycreepProject.load(dir)
		loads.append((Time.get_ticks_usec() - start) / 1000.0)
		assert_not_null(p)
		if p == null:
			return
		for b in p.list_boards():
			var error := {}
			var at := Time.get_ticks_usec()
			var board := p.get_board(b.id, error)
			if not boards.has(b.id):
				boards[b.id] = []
			boards[b.id].append((Time.get_ticks_usec() - at) / 1000.0)
			assert_ne(board, {}, str(error))
	var manifest := _median(loads)
	var medians := []
	for id in boards:
		medians.append(_median(boards[id]))
	medians.sort()
	gut.p("NFR-PERF-14, the medium fixture's counts: manifest load %.1f ms (bound %.0f ms); " % [manifest,
		MANIFEST_MSEC] + "board load %.1f ms, the slowest of %d boards %.1f ms (bound %.0f ms)" % [
		medians[medians.size() / 2], medians.size(), medians[-1], BOARD_MSEC])
	assert_eq(medians.size(), 20)
	assert_lt(manifest, Timing.bound(MANIFEST_MSEC), "the manifest's load")
	assert_lt(medians[-1], Timing.bound(BOARD_MSEC), "the slowest board's load")


# Verifies: FR-GODOT-05/AC1
func test_a_5000_node_project_loads_only_its_manifest_and_project_files_until_a_board_is_entered():
	var files := LargeSnapshot.with_server_ids(LargeSnapshot.release(false, 40, 125, 500, 50))
	var counts: Dictionary = JSON.parse_string(files["storycreep.json"].get_string_from_utf8()).counts
	assert_eq([counts.nodes, counts.boards], [5000.0, 40.0])
	var dir := _write("ac1", files)
	var loads := []
	var p: StorycreepProject = null
	var reader: Reader = null
	for run in RUNS:
		reader = Reader.new()
		var start := Time.get_ticks_usec()
		p = StorycreepProject._load(dir, {}, reader)
		loads.append((Time.get_ticks_usec() - start) / 1000.0)
	assert_not_null(p)
	if p == null:
		return
	var manifest_files := PackedStringArray()
	for path in ["storycreep.json", "project/settings.json", "project/variables.json", "project/component_types.json",
			"project/components.json"]:
		manifest_files.append(dir.path_join(path))
	assert_eq(reader.opened, manifest_files, "the load reads the manifest and the project's files alone")
	assert_eq(p.list_boards().size(), 40)
	assert_eq(reader.opened, manifest_files, "listing the boards reads no board's file")
	var board := p.get_board(p.entry.board_id)
	assert_eq(board.nodes.size(), 125)
	manifest_files.append(dir.path_join("boards/board-0.json"))
	assert_eq(reader.opened, manifest_files, "entering a board reads its file alone")
	var manifest := _median(loads)
	gut.p("FR-GODOT-05 AC1, 5,000 nodes on 40 boards: manifest load %.1f ms (bound %.0f ms)" % [manifest,
		MANIFEST_MSEC])
	assert_lt(manifest, Timing.bound(MANIFEST_MSEC), "the manifest's load")


# _write writes files, a release's, to a directory of ROOT named name, and
# returns it.
func _write(name: String, files: Dictionary) -> String:
	var dir := ROOT.path_join(name)
	for path in files:
		Disk.write_file(dir.path_join(path), files[path])
	return dir


static func _median(values: Array) -> float:
	var sorted := values.duplicate()
	sorted.sort()
	return sorted[sorted.size() / 2]
