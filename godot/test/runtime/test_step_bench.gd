extends GutTest

# The time of the runtime's steps (PRD NFR-PERF-15, FR-GODOT-06 AC4, §9.1):
# advance() and choose() on a project of the `medium` fixture's counts, 20
# boards of 100 nodes, 300 variables, and 30 components, built as
# large_snapshot.gd builds them, with IDs as the server writes them, whose
# nodes run scripts, show values, pass through branches, and jump between
# boards, and whose conditions are evaluated as the flow arrives. Each step
# is measured once every board that the walk enters has been read, so that
# a step's time is the flow's and the evaluation's alone, against
# NFR-PERF-15's 2 ms on a mid-range Android device, which a desktop beats
# by far, so that CI fails only a step that has grown many times slower, and
# the checklist of plan item 119 runs this test on the reference device. The
# walk also checks that a step allocates no parsed expression: it reads no
# file, and keeps no object that it makes, the evaluator walking the ASTs
# that the loader kept. Each run prints what it measured.

const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const LargeSnapshot := preload("res://test/support/large_snapshot.gd")
const Reader := preload("res://addons/storycreep/runtime/reader.gd")
const Timing := preload("res://test/support/timing.gd")

const ROOT := "user://storycreep-step-bench"
# NFR-PERF-15's bound of a step, in milliseconds.
const STEP_MSEC := 2.0
# How many steps the walk takes before it measures, and then measures.
const WARM_UP := 3000
const STEPS := 3000


# TestRuntime is a runtime that reads with the test's reader, and records
# the runtime errors that it would print, which GUT 9.5 and newer would fail
# a test of.
class TestRuntime extends StorycreepRuntime:
	var reader = Reader.new()
	var printed := PackedStringArray()

	func _reader():
		return reader

	func _print(text: String) -> void:
		printed.append(text)


func before_all():
	Disk.remove_tree(ROOT)


func after_all():
	Disk.remove_tree(ROOT)


# Verifies: NFR-PERF-15, FR-GODOT-06/AC4
func test_advance_and_choose_take_under_2_ms_and_parse_no_expression():
	var files := LargeSnapshot.with_server_ids(LargeSnapshot.release(false, 20, 100, 300, 30))
	for path in files:
		Disk.write_file(ROOT.path_join(path), files[path])
	var r: TestRuntime = autofree(TestRuntime.new())
	r.strict_mode = false
	assert_eq(r.load_project(ROOT), OK)
	var boards := r._project.list_boards()
	var walk := {"board": 0, "advance": [], "choose": []}
	r.start()
	for i in WARM_UP:
		_step(r, boards, walk, false)
	var opened: int = r.reader.opened.size()
	var objects := Performance.get_monitor(Performance.OBJECT_COUNT)
	walk.advance = []
	walk.choose = []
	for i in STEPS:
		_step(r, boards, walk, true)
	assert_eq(r.reader.opened.size(), opened, "a step reads no file")
	assert_eq(Performance.get_monitor(Performance.OBJECT_COUNT), objects, "and keeps no object that it makes")
	assert_gt(walk.advance.size(), 500, "the walk advanced")
	assert_gt(walk.choose.size(), 500, "and chose")
	var times: Array = walk.advance + walk.choose
	times.sort()
	var p95: float = times[int(times.size() * 0.95)]
	gut.p("NFR-PERF-15, the medium fixture's counts: advance median %.3f ms, choose median %.3f ms, " % [
		_median(walk.advance), _median(walk.choose)] + "p95 %.3f ms, slowest %.3f ms of %d steps (bound %.0f ms)" % [
		p95, times[-1], times.size(), STEP_MSEC])
	assert_lt(p95, Timing.bound(STEP_MSEC), "the 95th percentile of a step's time")
	assert_lt(_median(times), Timing.bound(STEP_MSEC) / 4.0, "and its median, by far")


# _step takes one step of the walk: in turn, an advance where the flow can
# advance, and a choice of its first choice, which choose() takes of the one
# connection that advance() would take too, each measured where measure is
# set, or, where the flow has ended, a start at the next board's entry.
func _step(r: TestRuntime, boards: Array, walk: Dictionary, measure: bool) -> void:
	if r.is_finished() or r.current_node() == null:
		walk.board = (walk.board + 1) % boards.size()
		r.start(boards[walk.board].id)
		return
	walk.turn = not walk.get("turn", false)
	if r.can_advance() and walk.turn:
		var start := Time.get_ticks_usec()
		r.advance()
		if measure:
			walk.advance.append((Time.get_ticks_usec() - start) / 1000.0)
		return
	var choice: String = r.get_choices()[0].id
	var start := Time.get_ticks_usec()
	r.choose(choice)
	if measure:
		walk.choose.append((Time.get_ticks_usec() - start) / 1000.0)


static func _median(values: Array) -> float:
	if values.is_empty():
		return 0.0
	var sorted := values.duplicate()
	sorted.sort()
	return sorted[sorted.size() / 2]
