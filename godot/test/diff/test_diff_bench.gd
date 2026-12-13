extends GutTest

# The time of the local diff (PRD FR-GODOT-03 AC4): the diff of two releases
# of a project as large as the `large` fixture of §9.1, 100 boards of 100
# nodes, 1,000 variables, and 100 components, which differ in about 2,000
# changes on every board and of the project's, runs off the editor's main
# thread, which draws frames meanwhile, and ends in under five seconds; and
# it looks at whether it was cancelled every LOOK milliseconds at most. Both
# are bounds on the reference desktop of PRD §9.1, which are longer on a CI
# runner slower than it (timing.gd).

const DiffJob := preload("res://addons/storycreep/editor/diff/diff_job.gd")
const EntityDiff := preload("res://addons/storycreep/editor/diff/entity_diff.gd")
const Words := preload("res://addons/storycreep/editor/diff/words.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const LargeSnapshot := preload("res://test/support/large_snapshot.gd")
const Archives := preload("res://test/support/archives.gd")
const Timing := preload("res://test/support/timing.gd")

const ROOT := "user://storycreep-bench"
const FROM := "user://storycreep-bench/game"
const TO := "user://storycreep-bench/release"
# AC4's bound, in milliseconds.
const LIMIT := 5000
# The longest that the diff goes without looking at whether it was
# cancelled, in milliseconds: Cancel waits for it that long at most.
const LOOK := 250


func before_all():
	if Timing.factor() != 1.0:
		gut.p("the bounds of time are %s times as long on this machine (STORYCREEP_TEST_TIME_FACTOR)" % Timing.factor())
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
	assert_lt(returned, Timing.bound(100.0), "start returns at once: %.1f ms" % returned)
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
	assert_lt(float(r.msec), Timing.bound(LIMIT), "the diff ends in under five seconds")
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
	var l := _looking(func(cancelled: Callable): return EntityDiff.compare(from.files, to.files, cancelled),
		["longest"])
	assert_true(l.result.ok, str(l.result))
	gut.p("the diff of two large releases looked whether it was cancelled %d times, at most %.1f ms apart"
		% [l.looks, l.longest])
	assert_lt(l.longest, Timing.bound(LOOK), "the diff looks at whether it was cancelled every %d ms" % LOOK)


# The diff looks at whether it was cancelled before each entity that it
# compares, as each of many long texts rewritten whole, whose words it
# compares, takes milliseconds: here the texts of 120 words of a board of
# 300 nodes.
func test_the_diff_of_long_texts_rewritten_looks_at_whether_it_was_cancelled_every_moment():
	var from := _long_texts(LargeSnapshot.release(false, 1, 300, 10, 2), 0)
	var to := _long_texts(LargeSnapshot.release(false, 1, 300, 10, 2), 1)
	var l := _looking(func(cancelled: Callable): return EntityDiff.compare(from, to, cancelled))
	assert_true(l.result.ok, str(l.result))
	if not l.result.ok:
		return
	var texts: int = l.result.diff.summary.kinds.node.modified
	assert_gt(texts, 200, "the texts changed")
	gut.p("the diff of %d long texts rewritten took %.1f ms, and looked whether it was cancelled at most %.1f ms apart"
		% [texts, l.msec, maxf(l.longest, l.tail)])
	assert_lt(l.longest, Timing.bound(LOOK), "the diff looks at whether it was cancelled every %d ms" % LOOK)
	assert_lt(l.tail, Timing.bound(LOOK), "and ends within %d ms of its last look" % LOOK)


# The diff looks at whether it was cancelled as it compares the words of a
# text, which for a text of nearly a mebibyte, as a rich text of the format
# may hold, rewritten whole, take a second, and as it finds the shortest edit
# script of two long texts that differ in few words; cancelled meanwhile, it
# stops at once, and says so.
func test_the_words_of_a_text_of_a_mebibyte_look_at_whether_they_were_cancelled_every_moment():
	var from := _long_texts(LargeSnapshot.release(false, 1, 1, 1, 1), 0, 100000)
	var to := _long_texts(LargeSnapshot.release(false, 1, 1, 1, 1), 1, 100000)
	assert_gt(to["boards/board-0.json"].length(), 800 * 1024, "a text of nearly a mebibyte")
	var l := _looking(func(cancelled: Callable): return EntityDiff.compare(from, to, cancelled))
	assert_true(l.result.ok, str(l.result))
	if not l.result.ok:
		return
	assert_eq(l.result.diff.summary.kinds.node.modified, 1, "the text changed")
	gut.p("the diff of a text of %d characters rewritten took %.1f ms, and looked whether it was cancelled at most "
		% [to["boards/board-0.json"].length(), l.msec] + "%.1f ms apart" % maxf(l.longest, l.tail))
	assert_lt(l.longest, Timing.bound(LOOK), "the diff looks at whether it was cancelled every %d ms" % LOOK)
	assert_lt(l.tail, Timing.bound(LOOK), "and ends within %d ms of its last look" % LOOK)
	var before := "start " + "ha ".repeat(100000) + "end"
	var after := "begin " + "ha ".repeat(100200) + "finish"
	var w := _looking(func(cancelled: Callable): return Words.runs(before, after, cancelled))
	var texts := ["", ""]
	for run in w.result:
		if run.op != Words.INSERT:
			texts[0] += run.text
		if run.op != Words.DELETE:
			texts[1] += run.text
	assert_true(texts[0] == before and texts[1] == after, "the runs are the two texts")
	assert_eq(w.result.slice(0, 2), [{"op": "delete", "text": "start"}, {"op": "insert", "text": "begin"}])
	gut.p("the words of two texts of 100,002 and 100,202 words took %.1f ms, and looked whether they were cancelled "
		% w.msec + "at most %.1f ms apart" % maxf(w.longest, w.tail))
	assert_lt(w.longest, Timing.bound(LOOK), "the words look at whether they were cancelled every %d ms" % LOOK)
	assert_lt(w.tail, Timing.bound(LOOK), "and end within %d ms of their last look" % LOOK)
	var started := Time.get_ticks_usec()
	var cancelled := EntityDiff.compare(from, to, func(): return Time.get_ticks_usec() - started > 20000)
	var took := (Time.get_ticks_usec() - started) / 1000.0
	assert_eq(cancelled, {"ok": false, "error": EntityDiff.CANCELLED})
	assert_lt(took, 20.0 + Timing.bound(LOOK), "the diff stopped once it was cancelled: %.1f ms" % took)


# The read of a side looks at whether it was cancelled as it checks that a
# large file of the game's that was changed by hand is UTF-8, which it does
# byte by byte, and, cancelled meanwhile, stops at once, and says so, and not
# that the file is not UTF-8.
func test_the_read_of_a_large_file_changed_by_hand_looks_at_whether_it_was_cancelled_every_moment():
	var dir := ROOT.path_join("edited")
	var files := LargeSnapshot.release(false, 1, 3000, 10, 2)
	var board := "boards/board-0.json"
	files[board] = files[board] + " ".to_utf8_buffer()
	Archives.write_game(dir, files)
	assert_gt(files[board].size(), 1024 * 1024, "a board's file of more than 1 MiB")
	var l := _looking(func(cancelled: Callable): return DiffJob.read_side(dir, "from", false, cancelled))
	assert_true(l.result.ok, str(l.result))
	assert_eq(typeof(l.result.files.get(board)), TYPE_STRING, "the file changed by hand is UTF-8")
	gut.p("the read of a file changed by hand of %d bytes took %.1f ms, and looked whether it was cancelled at most "
		% [files[board].size(), l.msec] + "%.1f ms apart" % maxf(l.longest, l.tail))
	assert_lt(l.longest, Timing.bound(LOOK), "the read looks at whether it was cancelled every %d ms" % LOOK)
	assert_lt(l.tail, Timing.bound(LOOK), "and ends within %d ms of its last look" % LOOK)
	var started := Time.get_ticks_usec()
	var cancelled := DiffJob.read_side(dir, "from", false, func(): return Time.get_ticks_usec() - started > 20000)
	var took := (Time.get_ticks_usec() - started) / 1000.0
	assert_eq(cancelled, {"ok": false, "error": EntityDiff.CANCELLED})
	assert_lt(took, 20.0 + Timing.bound(LOOK), "the read stopped once it was cancelled: %.1f ms" % took)


# _long_texts returns files, a release of LargeSnapshot's, as text, with the
# text of each element of its board, which it parses, a text of count words,
# of words of its own for each version.
static func _long_texts(files: Dictionary, version: int, count: int = 120) -> Dictionary:
	var out := {}
	for path in files:
		out[path] = files[path].get_string_from_utf8()
	var json := JSON.new()
	json.parse(out["boards/board-0.json"])
	var board: Dictionary = json.data
	for node in board.nodes:
		if node.type != "element":
			continue
		var words := PackedStringArray()
		for i in count:
			words.append("w%d_%d" % [version, i])
		node.text = {"preview": "", "segments": [{"kind": "text", "marks": [], "value": " ".join(words)}]}
	out["boards/board-0.json"] = JSON.stringify(board)
	return out


# _looking returns what run returns, called with a cancel that records each
# time that it is asked and returns false, as "result", with "looks", how
# many times it was asked, "msec", how long run took, "longest", the longest
# time between run's start and each look, and "tail", the time between the
# last look and run's end, in milliseconds: how long Cancel would wait at
# most. The tail of a diff of two large releases holds the time that Godot
# takes to free what it read of them, so their test bounds its longest alone
# (bounded). A moment in which the machine ran something else adds to the
# time that it fell in, as once on CI's macOS runner, whose longest is 73 ms
# as a rule and was 295: while one of the bounded times is past the bound,
# run is called again, twice at most, and each of them is the shortest that
# it was in any call, which of a diff that looks too seldom is past the
# bound all the same.
static func _looking(run: Callable, bounded: Array = ["longest", "tail"]) -> Dictionary:
	var l := _looking_once(run)
	for again in 2:
		if bounded.all(func(time: String): return l[time] < Timing.bound(LOOK)):
			break
		var other := _looking_once(run)
		for time in bounded:
			l[time] = minf(l[time], other[time])
	return l


# _looking_once returns what _looking does, of one call of run.
static func _looking_once(run: Callable) -> Dictionary:
	var looks := []
	var started := Time.get_ticks_usec()
	var result = run.call(func():
		looks.append(Time.get_ticks_usec())
		return false)
	var ended := Time.get_ticks_usec()
	var longest := 0.0
	var last := started
	for at in looks:
		longest = maxf(longest, (at - last) / 1000.0)
		last = at
	return {"result": result, "looks": looks.size(), "msec": (ended - started) / 1000.0, "longest": longest,
		"tail": (ended - last) / 1000.0}
