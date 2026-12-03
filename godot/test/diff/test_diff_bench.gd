extends GutTest

# The time of the local diff (PRD FR-GODOT-03 AC4): the diff of two releases
# of a project as large as the `large` fixture of §9.1, 100 boards of 100
# nodes, 1,000 variables, and 100 components, which differ in about 2,000
# changes on every board and of the project's, runs off the editor's main
# thread, which draws frames meanwhile, and ends in under five seconds.

const DiffJob := preload("res://addons/storycreep/editor/diff/diff_job.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const LargeSnapshot := preload("res://test/support/large_snapshot.gd")
const Archives := preload("res://test/support/archives.gd")

const ROOT := "user://storycreep-bench"
const FROM := "user://storycreep-bench/game"
const TO := "user://storycreep-bench/release"
# AC4's bound, in milliseconds.
const LIMIT := 5000


func before_all():
	Disk.remove_tree(ROOT)
	Archives.write_game(FROM, LargeSnapshot.release(false))
	Archives.write_game(TO, LargeSnapshot.release(true))


func after_all():
	Disk.remove_tree(ROOT)


# Verifies: FR-GODOT-03/AC4
func test_the_diff_of_two_large_releases_runs_off_the_main_thread_in_under_five_seconds():
	var job := DiffJob.new()
	var results := []
	job.finished.connect(func(r: Dictionary): results.append(r))
	var started := Time.get_ticks_usec()
	job.start(FROM, TO)
	var returned := (Time.get_ticks_usec() - started) / 1000.0
	assert_lt(returned, 100.0, "start returns at once: %.1f ms" % returned)
	var frames := 0
	while results.is_empty():
		await get_tree().process_frame
		frames += 1
	var r: Dictionary = results[0]
	assert_true(r.ok, str(r))
	if not r.ok:
		return
	var s: Dictionary = r.diff.summary
	var total: int = s.added + s.removed + s.modified + s.moved + s.cosmetic
	gut.p("the diff of two large releases: %d changes in %d ms, with %d frames drawn meanwhile" % [total, r.msec,
		frames])
	assert_lt(r.msec, LIMIT, "the diff ends in under five seconds")
	assert_gt(frames, 10, "the main thread drew frames while the diff ran")
	assert_eq(total, 2035)
	var kinds: Dictionary = s.kinds
	assert_eq([kinds.node.modified, kinds.node.cosmetic, kinds.node.added, kinds.node.removed], [800, 300, 200, 100])
	assert_eq([kinds.connection.added, kinds.connection.removed, kinds.connection.modified], [200, 200, 200])
	assert_eq([kinds.variable.modified, kinds.variable.removed, kinds.variable.added], [15, 5, 5])
	assert_eq(kinds.component.modified, 10)
	assert_eq(r.diff.boards.size(), LargeSnapshot.BOARDS, "every board has its changes")
