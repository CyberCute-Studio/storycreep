extends GutTest

# The time of the local diff (PRD FR-GODOT-03 AC4): the diff of two releases
# of a project as large as the `large` fixture of §9.1, 100 boards of 100
# nodes, 1,000 variables, and 100 components, which differ in about 2,000
# changes on every board and of the project's, runs off the editor's main
# thread, which draws frames meanwhile, and ends in under five seconds; and
# it looks at whether it was cancelled every LOOK milliseconds at most.

const DiffJob := preload("res://addons/storycreep/editor/diff/diff_job.gd")
const EntityDiff := preload("res://addons/storycreep/editor/diff/entity_diff.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const LargeSnapshot := preload("res://test/support/large_snapshot.gd")
const Archives := preload("res://test/support/archives.gd")

const ROOT := "user://storycreep-bench"
const FROM := "user://storycreep-bench/game"
const TO := "user://storycreep-bench/release"
# AC4's bound, in milliseconds.
const LIMIT := 5000
# The longest that the diff goes without looking at whether it was
# cancelled, in milliseconds: Cancel waits for it that long at most.
const LOOK := 250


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


# The diff looks at whether its caller cancelled it every moment, as it reads
# the boards' files as well as when it compares what they hold, since Cancel,
# and a review that takes the place of another, wait for it to stop on the
# editor's main thread.
func test_the_diff_of_two_large_releases_looks_at_whether_it_was_cancelled_every_moment():
	var from := DiffJob.read_side(FROM, "from", true)
	var to := DiffJob.read_side(TO, "to", false)
	var looks := []
	var started := Time.get_ticks_usec()
	var r := EntityDiff.compare(from.files, to.files, func():
		looks.append(Time.get_ticks_usec())
		return false)
	assert_true(r.ok, str(r))
	var longest := 0.0
	var last := started
	for at in looks:
		longest = maxf(longest, (at - last) / 1000.0)
		last = at
	gut.p("the diff of two large releases looked whether it was cancelled %d times, at most %.1f ms apart"
		% [looks.size(), longest])
	assert_lt(longest, float(LOOK), "the diff looks at whether it was cancelled every %d ms" % LOOK)
