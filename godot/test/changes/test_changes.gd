extends GutTest

# The dock's Changes tab (PRD §8.2, FR-GODOT-03, §7.5 step 4): the diff of
# the release that the Releases tab reviews, computed of the game's files and
# the release's in the snapshot cache off the editor's main thread, listed in
# a tree grouped by board with its filters, a change's fields and a text's
# change word by word, the game's files that the apply would overwrite, and
# Apply enabled only once the diff of its target was displayed.

const Dock := preload("res://addons/storycreep/editor/dock.gd")
const ChangesTab := preload("res://addons/storycreep/editor/changes/changes_tab.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const ConnectionSettings := preload("res://addons/storycreep/editor/connection/connection_settings.gd")
const DeveloperSettings := preload("res://addons/storycreep/editor/connection/developer_settings.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const LocalFiles := preload("res://addons/storycreep/editor/pull/local_files.gd")
const Confirmation := preload("res://addons/storycreep/editor/pull/confirmation.gd")
const EntityDiff := preload("res://addons/storycreep/editor/diff/entity_diff.gd")
const DiffJob := preload("res://addons/storycreep/editor/diff/diff_job.gd")
const FakeInstance := preload("res://test/support/fake_instance.gd")
const FakeEditorSettings := preload("res://test/support/fake_editor_settings.gd")
const Archives := preload("res://test/support/archives.gd")
const JsonValues := preload("res://test/support/json_values.gd")
const LargeSnapshot := preload("res://test/support/large_snapshot.gd")
const Timing := preload("res://test/support/timing.gd")

const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
const R130 := "snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9"
const R150 := "snp_01HQ8ZH0A1B2C3D4E5F6G7H8J9"
# The dock's connection settings, the game's files, which pin release 1.3.0,
# the dock's snapshot cache in these tests, beside the game's project's own,
# a release that a test shows the tab the diff of without a review, as a
# review would find it in the cache, and where an apply's backups go.
const FILE := "res://storycreep/connection.test.json"
const GAME := "res://storycreep/test-game"
const MANIFEST := "res://storycreep/test-game/storycreep.json"
const ROOT := "user://storycreep-test"
const CACHE := "user://storycreep-test/cache"
const RELEASE := "user://storycreep-test/release"
const BACKUPS := "user://storycreep-test/backup"
const SUPPORTED := {"major": 4, "minor": 4, "patch": 0, "status": "stable"}
const EXPORT := "GET /api/v1/projects/prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP/snapshots/snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9/export?schema=1"
const HARBOUR := "boards/harbour-intro.json"

var _messages
var _settings
var _mine := ""


func before_each():
	_mine = "scp_" + Marshalls.raw_to_base64(Crypto.new().generate_random_bytes(32)).replace("+", "-") \
		.replace("/", "_").trim_suffix("=")
	_messages = Messages.new("en")
	_settings = DeveloperSettings.new(FakeEditorSettings.new())
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	Archives.write_game(GAME, Archives.release(PROJECT, R130, "1.3.0"))


func after_each():
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	if FileAccess.file_exists(FILE):
		DirAccess.remove_absolute(FILE)
	if DirAccess.dir_exists_absolute("res://storycreep") and DirAccess.get_files_at("res://storycreep").is_empty() \
			and DirAccess.get_directories_at("res://storycreep").is_empty():
		DirAccess.remove_absolute("res://storycreep")
	assert_eq(_messages.problems.size(), 0, str(_messages.problems))


# A review of release 1.4.0, the diff corpus's set name, shows its diff in
# the Changes tab, which the dock switches to: the corpus's case of the game's
# files, the corpus's base, into the set, listed by board, with the counts of
# every change, and the game's files that were changed by hand first. Nothing
# is written into the game.
#
# Verifies: FR-GODOT-03/AC7, FR-SNAP-04/AC4
func test_a_review_shows_the_diff_of_its_release_in_the_changes_tab():
	_flip(HARBOUR)
	var dock: Control = await _dock(_instance("fields"))
	var game := _game()
	var tab = dock.changes()
	assert_eq(tab.status_text(), "No release is being reviewed. Select a release in the Releases tab and click " +
		"Review changes to see what applying it would change.")
	dock.releases().select_release(R140)
	dock.releases().review_changes()
	await _settle(dock.releases())
	assert_eq(tab.get_parent().current_tab, tab.get_index(), "the dock shows the Changes tab")
	await _diffed(tab)
	var expected: Dictionary = _case("fields")
	var d: Dictionary = tab.diff().duplicate(true)
	assert_eq(d.from, {"kind": "snapshot", "id": R130, "version": "1.3.0", "contentHash": d.from.contentHash})
	assert_eq([d.to.kind, d.to.id, d.to.version], ["snapshot", R140, "1.4.0"])
	for side in [d, expected]:
		side.erase("from")
		side.erase("to")
	assert_eq(JsonValues.difference(d, expected), "", "the diff is the corpus's")
	assert_eq(tab.status_text(), "What applying release 1.4.0 changes in the game's files, of release 1.3.0.\n" +
		"11 changes: 0 added, 11 modified, 0 moved, 0 removed, 0 of position only.")
	var groups: Array = tab.group_rows()
	assert_eq(groups[0], ["1 file in res://storycreep/test-game/ was modified locally and will be overwritten", "",
		"1 file"])
	assert_eq(tab.expand(0), [[HARBOUR, "Changed by hand", ""]], "the section of the files changed by hand")
	assert_eq(groups[1], ["Project", "Modified", "7 changes"], "the project's name changed, and 7 of what it holds")
	var rows: Array = tab.expand(1)
	assert_eq(rows.size(), 7)
	assert_eq(rows[0][1], "Modified")
	assert_eq(rows[0][2], "Variable")
	var boards := []
	for b in expected.boards:
		boards.append([b.board.name, "Modified" if b.get("change", "") == "modified" else "",
			"%d change%s" % [b.changes.size(), "" if b.changes.size() == 1 else "s"]])
	assert_eq(groups.slice(2), boards, "a group of each board, by its ID")
	assert_string_contains(tab.details_text(), "Variables")
	assert_string_contains(tab.details_text(), "Total")
	assert_true(tab.diff_shown(), "the diff was displayed")
	assert_true(tab.apply_enabled())
	assert_eq(_game(), game, "the diff writes nothing into the game")


# Apply is disabled until the diff of its target has been displayed: a diff
# computed while the developer has the dock hidden, as by collapsing the
# editor's bottom panel, or looks at another of its tabs, is not, and the
# confirmation of its apply refuses it; once the developer sees the Changes
# tab it is, and the confirmation goes on to ask for the developer's
# confirmation. A change of the game's files computes the diff again, which
# needs to be displayed again, and so does the diff of another target.
#
# Verifies: FR-GODOT-03/AC2
func test_apply_stays_disabled_until_the_diff_of_its_target_has_been_displayed():
	var dock: Control = await _dock(_instance("texts"))
	var tab = dock.changes()
	assert_false(tab.apply_enabled(), "nothing is reviewed")
	assert_null(tab.confirmation())
	dock.releases().select_release(R140)
	dock.visible = false
	dock.releases().review_changes()
	await _settle(dock.releases())
	await _diffed(tab)
	assert_eq(tab.get_parent().current_tab, tab.get_index(), "the dock shows the Changes tab, which is hidden")
	assert_false(tab.diff().is_empty(), "the diff is computed")
	assert_false(tab.diff_shown())
	assert_false(tab.apply_enabled())
	var confirmation = tab.confirmation()
	confirmation.confirm()
	var refused: Dictionary = confirmation.prepare(MANIFEST, BACKUPS)
	assert_eq(refused, {"ok": false, "error": Confirmation.NOT_SHOWN})
	assert_eq(confirmation.text(_messages, refused),
		"Release 1.4.0 cannot be applied before its changes are shown: look them over in the Changes tab first.")
	assert_false(DirAccess.dir_exists_absolute(BACKUPS), "a refused apply backs nothing up")
	dock.visible = true
	assert_true(tab.diff_shown(), "the developer saw the diff")
	assert_true(tab.apply_enabled())
	confirmation = tab.confirmation()
	assert_eq(confirmation.target.version, "1.4.0")
	assert_eq(confirmation.prepare(MANIFEST, BACKUPS).error, Confirmation.NOT_CONFIRMED,
		"the apply goes on to ask for the developer's confirmation")
	# A file of the game changes while the developer looks at another tab.
	dock.show_tab(dock.releases().get_index())
	await wait_process_frames(1)
	_flip(HARBOUR)
	dock.reload()
	assert_true(tab.computing(), "the diff is computed again")
	assert_false(tab.apply_enabled())
	await _diffed(tab)
	assert_false(tab.apply_enabled(), "the diff of the files as they are now was not displayed")
	dock.show_tab(tab.get_index())
	await wait_process_frames(1)
	assert_true(tab.apply_enabled())
	# The diff of another target needs to be displayed too.
	var other := ChangesTab.new()
	other.visible = false
	add_child_autofree(other)
	other.setup(_messages, MANIFEST)
	other.show_review(_review_of(Archives.release_of("texts", PROJECT, R140)))
	await _diffed(other)
	assert_false(other.apply_enabled())
	other.visible = true
	assert_true(other.apply_enabled())
	other.show_review(_review_of(Archives.release_of("outputs", PROJECT, R150, "1.5.0"), "1.5.0", R150))
	other.visible = false
	await _diffed(other)
	assert_false(other.apply_enabled(), "the diff of release 1.5.0 was not displayed")
	# Release 1.4.0 reviewed again, over the same files of the game, has its
	# diff computed again, which needs to be displayed again too.
	other.show_review(_review_of(Archives.release_of("texts", PROJECT, R140)))
	assert_true(other.computing())
	await _diffed(other)
	assert_false(other.diff().is_empty())
	assert_false(other.apply_enabled(), "the diff of release 1.4.0 computed again was not displayed")
	other.visible = true
	assert_true(other.apply_enabled())


# The filters: changes of position only are hidden at first, and shown once
# the developer asks; Only breaking changes shows the entities removed and
# the variables whose type changed; Only text changes shows the changes of a
# text and the nodes and connections added or removed with one.
func test_the_filters_hide_cosmetic_changes_and_show_breaking_or_text_changes():
	var tab := _tab()
	tab.show_review(_review_of(_edited()))
	await _diffed(tab)
	assert_eq(_listed(tab), {"Project": ["luck", "coins"], "Harbour Intro\u2028Part one": ["Arrival", "Go on"]},
		"the node moved on its board is hidden")
	tab.set_hide_cosmetic(false)
	assert_eq(_listed(tab).get("Harbour Intro\u2028Part one"), ["Arrival", "The end <3 & \"bye\"", "Go on"])
	assert_eq(tab.expand(1)[1], ["The end <3 & \"bye\"", "Position only", "Node"])
	tab.set_only_breaking(true)
	assert_eq(_listed(tab), {"Project": ["luck", "coins"]}, "a variable removed and one retyped")
	tab.set_only_breaking(false)
	tab.set_only_text(true)
	assert_eq(_listed(tab), {"Harbour Intro\u2028Part one": ["Arrival"]}, "a text changed")
	tab.set_only_breaking(true)
	assert_eq(_listed(tab), {}, "no change is both")
	assert_string_contains(tab.details_text(), "Total", "the counts count every change whatever the filters")


# Selecting a change shows what changed of it: a text's change word by word,
# a field's value on either side, a whole number as one, and whether what an
# expression refers to changed; a board's group, its own changes; and a file
# changed by hand, what the apply does to it.
func test_selecting_a_change_shows_its_fields_and_a_text_word_by_word():
	_flip(HARBOUR)
	var tab := _tab()
	tab.show_review(_review_of(_edited()))
	await _diffed(tab)
	assert_true(tab.select_change("nd_000000000000000000000000N1"))
	var details: String = tab.details_text()
	assert_string_starts_with(details, "Arrival\nNode nd_000000000000000000000000N1 (element): modified.")
	var text := _field(tab, "nd_000000000000000000000000N1", "text")
	var runs := ""
	for run in text.words:
		runs += run.text
	assert_string_contains(details, "text\n" + runs, "the text's runs, what went and what came, in order")
	assert_true(text.words.any(func(run): return run.op == "delete"))
	assert_true(text.words.any(func(run): return run.op == "insert"))
	assert_false(details.contains("Before:"), "a text is shown word by word")
	assert_true(tab.select_change("var_000000000000000000000000V6"))
	assert_string_contains(tab.details_text(), "default\nBefore: 3\nAfter: seven")
	assert_string_contains(tab.details_text(), "type\nBefore: int\nAfter: string")
	assert_true(tab.select_change("cn_000000000000000000000000K1"))
	details = tab.details_text()
	assert_string_contains(details, "From nd_000000000000000000000000N1 to nd_000000000000000000000000N2")
	assert_string_contains(details, "After: visits_here < 4 and not visited(node(\"nd_000000000000000000000000N3\"))")
	assert_false(details.contains("What this expression refers to changed."), "it refers to the same")
	assert_true(tab.select_change("var_000000000000000000000000V2"))
	assert_string_contains(tab.details_text(), "Variable var_000000000000000000000000V2 (float): removed.")
	tab.select_group(0)
	assert_string_contains(tab.details_text(), "boards/harbour-intro.json (changed)")
	tab.expand(0)
	tab.tree().get_root().get_child(0).get_child(0).select(0)
	assert_eq(tab.details_text(), "res://storycreep/test-game/boards/harbour-intro.json was changed by hand since " +
		"the last pull, and applying the release overwrites it.")


# A release that changes the project's own fields alone, as its name, has the
# project's group say that the project was modified, as a board's does, and
# selected, show its fields.
func test_a_change_of_the_project_own_fields_alone_marks_its_group_modified():
	var tab := _tab()
	tab.show_review(_review_of(Archives.with_manifest(Archives.release(PROJECT, R140), func(m: Dictionary):
		m.project.name = "Harbour Tales")))
	await _diffed(tab)
	assert_eq(tab.status_text().get_slice("\n", 1),
		"1 change: 0 added, 1 modified, 0 moved, 0 removed, 0 of position only.")
	assert_eq(tab.group_rows(), [["Project", "Modified", "0 changes"]])
	tab.select_group(0)
	var details: String = tab.details_text()
	assert_string_starts_with(details, "Project\n\nname\nBefore: ")
	assert_string_ends_with(details, "\nAfter: Harbour Tales")
	assert_false(details.contains("board"), "the project is no board")


# A diff of thousands of changes is listed at once: each group's rows are made
# only as the developer expands it, PAGE at a time, so neither showing the
# diff nor expanding a group nor changing a filter freezes the editor.
#
# Verifies: FR-GODOT-03/AC4
func test_a_diff_of_thousands_of_changes_is_listed_a_page_at_a_time():
	Disk.remove_tree(GAME)
	var tab := _tab()
	# A first pull of a board of 2,000 nodes: every node, branch output, and
	# connection of it is added.
	tab.show_review(_review_of(LargeSnapshot.release(false, 1, 2000, 300, 30)))
	await _diffed(tab)
	var d: Dictionary = tab.diff()
	var changes: int = d.boards[0].changes.size()
	assert_gt(changes, 4000, "a board of more than 4,000 changes")
	assert_eq(_items(tab.tree().get_root()), 1 + 2 + 1, "the groups alone, each with the row that stands in for its rows")
	var started := Time.get_ticks_usec()
	var rows: Array = tab.expand(1)
	var took := (Time.get_ticks_usec() - started) / 1000.0
	assert_eq(rows.size(), ChangesTab.PAGE + 1, "a page of rows and the row that shows the next")
	assert_string_starts_with(rows.back()[0], "Show 200 more of the ")
	assert_lt(took, Timing.bound(250.0), "a group expands in a moment: %.1f ms" % took)
	# The row that shows the next page is freed once the tree is done selecting
	# it, which goes on reading it after the tab hears of it.
	var group := tab.tree().get_root().get_child(1)
	var more := group.get_child(ChangesTab.PAGE)
	more.select(0)
	assert_true(is_instance_valid(more), "the row is not freed while the tree selects it")
	assert_eq(group.get_child_count(), ChangesTab.PAGE + 1)
	await wait_process_frames(1)
	assert_false(is_instance_valid(more))
	assert_eq(group.get_child_count(), 2 * ChangesTab.PAGE + 1, "the next page")
	assert_eq(tab.tree().get_selected(), group.get_child(ChangesTab.PAGE),
		"the first of the rows that it shows takes the selection")
	assert_string_starts_with(tab.details_text(), group.get_child(ChangesTab.PAGE).get_text(0) + "\n",
		"and shows what changed of it")
	# The row that shows the next page is selected as a filter lists the diff
	# again, which frees it: it shows nothing more.
	group.get_child(2 * ChangesTab.PAGE).select(0)
	started = Time.get_ticks_usec()
	tab.set_only_text(true)
	took = (Time.get_ticks_usec() - started) / 1000.0
	assert_lt(took, Timing.bound(250.0), "a filter lists the diff again in a moment: %.1f ms" % took)
	await wait_process_frames(1)
	assert_eq(_items(tab.tree().get_root()), 2 * tab.group_rows().size(),
		"the groups listed again, each with the row that stands in for its rows")
	gut.p("a diff of %d changes: a group expanded and a filter changed in under 250 ms each" % changes)


# A game's file that is not JSON, or of another version of the format, has
# the tab say why the diff cannot be computed, which is never displayed, so
# Apply stays disabled; restored, the diff is computed again.
func test_a_diff_that_cannot_be_computed_says_why_and_apply_stays_disabled():
	Disk.write_file(GAME.path_join("project/variables.json"), "{\"variables\": [".to_utf8_buffer())
	var tab := _tab()
	var to := Archives.release(PROJECT, R140)
	tab.show_review(_review_of(to))
	await _diffed(tab)
	assert_eq(tab.status_text(), "Release 1.4.0 cannot be compared with the game's files, so it cannot be applied: " +
		"res://storycreep/test-game/project/variables.json is not JSON. Restore the file, as from your version " +
		"control: the review compares the files again once it changes.")
	assert_true(tab.diff().is_empty())
	assert_false(tab.apply_enabled())
	assert_eq(tab.confirmation().prepare(MANIFEST, BACKUPS).error, Confirmation.NOT_SHOWN)
	assert_eq(tab.group_rows(), [["1 file in res://storycreep/test-game/ was modified locally and will be " +
		"overwritten", "", "1 file"]], "the file changed by hand is listed")
	var game := Archives.release(PROJECT, R130, "1.3.0")
	game["storycreep.json"] = game["storycreep.json"].get_string_from_utf8() \
		.replace("\"schemaVersion\": 1", "\"schemaVersion\": 2").to_utf8_buffer()
	Archives.write_game(GAME, game)
	tab.show_review(_review_of(to))
	await _diffed(tab)
	assert_eq(tab.status_text(), "Release 1.4.0 cannot be compared with the game's files, so it cannot be applied: " +
		"res://storycreep/test-game/storycreep.json is of version 2 of the published format, and the comparison is " +
		"of version 1. Restore the file, as from your version control: the review compares the files again once it " +
		"changes.")
	# A file that names no version of the format holds none of it.
	game = Archives.with_manifest(Archives.release(PROJECT, R130, "1.3.0"), func(m: Dictionary):
		m.erase("schemaVersion"))
	Archives.write_game(GAME, game)
	tab.show_review(_review_of(to))
	await _diffed(tab)
	assert_eq(tab.status_text(), "Release 1.4.0 cannot be compared with the game's files, so it cannot be applied: " +
		"res://storycreep/test-game/storycreep.json does not hold the published format. Restore the file, as from " +
		"your version control: the review compares the files again once it changes.")
	# Nor does a manifest that names a board's file at a path that the path
	# rules refuse, as outside the game's directory, which no restored board's
	# file would make the diff read.
	game = Archives.with_manifest(Archives.release(PROJECT, R130, "1.3.0"), func(m: Dictionary):
		for b in m.boards:
			if b.file == HARBOUR:
				b.file = "../" + HARBOUR)
	assert_true(game["storycreep.json"].get_string_from_utf8().contains("\"../" + HARBOUR + "\""))
	Archives.write_game(GAME, game)
	tab.show_review(_review_of(to))
	await _diffed(tab)
	assert_eq(tab.status_text(), "Release 1.4.0 cannot be compared with the game's files, so it cannot be applied: " +
		"res://storycreep/test-game/storycreep.json does not hold the published format. Restore the file, as from " +
		"your version control: the review compares the files again once it changes.")
	Archives.write_game(GAME, Archives.release(PROJECT, R130, "1.3.0"))
	tab.show_review(_review_of(to))
	await _diffed(tab)
	assert_false(tab.diff().is_empty(), "the files restored are compared")
	assert_true(tab.apply_enabled())


# A diff that could not be computed is computed again as the Releases tab
# finds the game's files again, even where it finds them the same, as one
# that could not be read only at the time; and a board's file that the
# release removes, which no apply touches, and which the review lists as gone
# rather than as one changed by hand, deleted or restored, has it computed
# again too, as one that the diff reads, even after the diff was displayed,
# and refuses an apply that the developer confirmed before.
func test_a_diff_that_could_not_be_computed_is_computed_again_as_the_files_are_found_again():
	var empty := GAME.path_join("boards/empty.json")
	var kept := FileAccess.get_file_as_bytes(empty)
	DirAccess.remove_absolute(empty)
	var tab := _tab()
	var review := _review_of(Archives.release_of("boards", PROJECT, R140))
	assert_false(review.entry.manifest.files.has("boards/empty.json"), "the release removes the board")
	assert_eq(review.local.files, [], "the review lists no file")
	assert_eq(review.local.gone, ["boards/empty.json"], "but the board's file gone")
	tab.show_review(review)
	await _diffed(tab)
	var missing := "Release 1.4.0 cannot be compared with the game's files, so it cannot be applied: " + \
		"res://storycreep/test-game/boards/empty.json is missing. Restore the file, as from your version control: " + \
		"the review compares the files again once it changes."
	assert_eq(tab.status_text(), missing)
	tab.show_review(review)
	assert_true(tab.computing(), "the diff is computed again of the same files")
	await _diffed(tab)
	assert_eq(tab.status_text(), missing)
	Disk.write_file(empty, kept)
	var again := review.duplicate(true)
	again.local = LocalFiles.check(MANIFEST, review.entry.manifest.files.keys())
	assert_eq([again.local.files, again.local.gone], [[], []], "the review lists no file, and none gone")
	tab.show_review(again)
	assert_true(tab.computing(), "the diff is computed again")
	await _diffed(tab)
	assert_eq(tab.diff().summary.kinds.board.removed, 1, "the board that the release removes")
	assert_true(tab.apply_enabled())
	# A diff that the tab shows is not computed again of the same files.
	tab.show_review(again)
	assert_false(tab.computing())
	var confirmation = tab.confirmation()
	confirmation.confirm()
	# The board's file deleted again, after the diff was displayed: the diff
	# of the files as they are now cannot be computed, and Apply is disabled,
	# and the apply that the developer confirmed before is refused.
	DirAccess.remove_absolute(empty)
	assert_eq(confirmation.prepare(MANIFEST, BACKUPS).error, Confirmation.CHANGED,
		"a confirmation of the files before the board's was deleted")
	var gone := review.duplicate(true)
	gone.local = LocalFiles.check(MANIFEST, review.entry.manifest.files.keys())
	assert_eq(gone.local.files, [], "the review lists no file")
	tab.show_review(gone)
	assert_true(tab.computing(), "the diff is computed again")
	assert_false(tab.apply_enabled())
	await _diffed(tab)
	assert_eq(tab.status_text(), missing)
	assert_false(tab.apply_enabled())


# A diff whose thread the system could not start, as one short of memory, is
# one that could not be computed, which the developer did not cancel: the tab
# says so, and computes it again as the Releases tab finds the game's files
# again.
func test_a_diff_whose_thread_did_not_start_says_so_and_is_computed_again():
	var tab := _tab()
	var review := _review_of(Archives.release(PROJECT, R140))
	tab.show_review(review)
	# The job tells finished at once, as one whose thread did not start does.
	var job = tab._job
	job.cancel()
	job.wait()
	job.finished.emit({"ok": false, "error": DiffJob.NOT_STARTED, "unrecorded": false})
	assert_false(tab.computing())
	assert_eq(tab.status_text(), "Release 1.4.0 cannot be compared with the game's files, so it cannot be applied: " +
		"the editor could not start the comparison. Review the release again.")
	assert_false(tab.apply_enabled())
	tab.show_review(review)
	assert_true(tab.computing(), "the review found again computes it again")
	await _diffed(tab)
	assert_false(tab.diff().is_empty())
	assert_true(tab.apply_enabled())


# A file of the release in the cache that cannot be read, as one removed by
# hand, is named where the system shows it, as the Releases tab shows where
# the cache keeps the release: its directory as it is, whatever characters
# it holds, as a user's folder whose name is not ASCII.
func test_a_file_of_the_release_that_cannot_be_read_is_named_where_the_system_shows_it():
	var dir := ROOT.path_join("vydání")
	var to := Archives.release(PROJECT, R140)
	Archives.write_game(dir, to)
	DirAccess.remove_absolute(dir.path_join(HARBOUR))
	var files: Dictionary = Archives.manifest_of(to["storycreep.json"]).files
	var tab := _tab()
	tab.show_review({"project_id": PROJECT, "release": {"id": R140, "version": "1.4.0"},
		"entry": {"path": dir, "manifest": {"schema_version": 1, "files": files}},
		"local": LocalFiles.check(MANIFEST, files.keys())})
	await _diffed(tab)
	assert_eq(tab.status_text(), "Release 1.4.0 cannot be compared with the game's files, so it cannot be applied: " +
		ProjectSettings.globalize_path(dir).path_join(HARBOUR) + " is missing. Clear the cache in the Status tab, " +
		"and review the release again.")


# A diff that read a game's file that the game's manifest does not record,
# which only a manifest changed by hand leaves, as a board's file that it
# names and leaves out of its files map, or any where it cannot be read as
# a manifest, as one of a hash that is not one, is computed again as the
# Releases tab finds the game's files again, as one that could not be
# computed is: the review, which checks the files that the manifest records
# and the release writes, does not find such a file changed.
func test_a_diff_of_a_file_that_the_manifest_does_not_record_is_computed_again():
	var empty := GAME.path_join("boards/empty.json")
	var edits := [func(m: Dictionary): m.files.erase("boards/empty.json"),
		func(m: Dictionary): m.files["project/settings.json"] = "sha256:not-a-hash"]
	for edit in edits:
		Archives.write_game(GAME, Archives.with_manifest(Archives.release(PROJECT, R130, "1.3.0"), edit))
		var tab := _tab()
		var review := _review_of(Archives.release_of("boards", PROJECT, R140))
		assert_false(review.entry.manifest.files.has("boards/empty.json"), "the release removes the board")
		tab.show_review(review)
		await _diffed(tab)
		assert_true(tab.apply_enabled())
		var removed: int = tab.diff().summary.kinds.node.removed
		# A node added by hand to the board that the release removes.
		var board = JSON.parse_string(FileAccess.get_file_as_string(empty))
		board.nodes.append({"id": "nd_000000000000000000000000N9", "type": "element", "kind": "dialogue",
			"isEnding": false, "position": {"x": 0.0, "y": 0.0}})
		Disk.write_file(empty, JSON.stringify(board).to_utf8_buffer())
		var again := review.duplicate(true)
		again.local = LocalFiles.check(MANIFEST, review.entry.manifest.files.keys())
		assert_eq(again.local, review.local, "the review finds the files the same")
		tab.show_review(again)
		assert_true(tab.computing(), "the diff is computed again")
		assert_false(tab.apply_enabled(), "and needs to be displayed again")
		await _diffed(tab)
		assert_eq(tab.diff().summary.kinds.node.removed, removed + 1, "the node added by hand is removed")
		assert_true(tab.apply_enabled())


# Clear cache in the Status tab stops the diff, and waits for its thread,
# before it removes the release's files that the diff reads, which Windows
# refuses to remove while they are open; the Changes tab then shows the
# review again, which the Releases tab dropped with its release.
func test_clear_cache_stops_the_diff_before_it_removes_the_files_that_it_reads():
	var dock: Control = await _dock(_instance("fields"))
	var tab = dock.changes()
	var entry := CACHE.path_join(PROJECT).path_join(R140)
	var to := Archives.release_of("fields", PROJECT, R140)
	Archives.write_game(entry, to)
	var files: Dictionary = Archives.manifest_of(to["storycreep.json"]).files
	tab.show_review({"project_id": PROJECT, "release": {"id": R140, "version": "1.4.0"},
		"entry": {"path": entry, "manifest": {"schema_version": 1, "files": files}},
		"local": LocalFiles.check(MANIFEST, files.keys())})
	assert_true(tab.computing())
	var computing := []
	dock.cache().clearing.connect(func(): computing.append(tab.computing()))
	var cleared: Dictionary = dock.status().clear_cache()
	assert_eq(computing, [false], "the diff stopped before the cache was cleared")
	assert_true(cleared.ok, str(cleared))
	assert_false(DirAccess.dir_exists_absolute(CACHE), "the cache is removed whole")
	assert_false(tab.computing())
	assert_string_starts_with(tab.status_text(), "No release is being reviewed.")
	# The diff of a review whose release the cache still holds, as one that
	# Clear cache could not remove, is computed again once the cache changed.
	dock.releases().select_release(R140)
	dock.releases().review_changes()
	await _settle(dock.releases())
	await _diffed(tab)
	var review: Dictionary = dock.releases().last_review()
	assert_false(review.is_empty())
	tab.show_review({})
	tab.show_review(review)
	assert_true(tab.computing())
	tab.stop_reading()
	assert_false(tab.computing())
	dock.cache().changed.emit()
	assert_true(tab.computing(), "the diff of the review that the cache still holds is computed again")
	await _diffed(tab)
	assert_false(tab.diff().is_empty())


# A game whose files were never pulled has every entity of the release
# added.
func test_a_game_without_files_has_every_entity_of_the_release_added():
	Disk.remove_tree(GAME)
	var tab := _tab()
	tab.show_review(_review_of(Archives.release(PROJECT, R140)))
	await _diffed(tab)
	var s: Dictionary = tab.diff().summary
	assert_eq(tab.status_text(), ("No files were pulled into res://storycreep/test-game/ yet, so every entity of " +
		"release 1.4.0 is new.\n%d changes: %d added, 1 modified, 0 moved, 0 removed, 0 of position only.") \
		% [s.added + 1, s.added])
	assert_eq(s.removed + s.moved + s.cosmetic, 0)
	assert_true(tab.apply_enabled())


# A side whose manifest is not there, as a game's before its first pull, or
# one removed as the diff starts to read it, is a side of no files where none
# is needed, and else one whose manifest is missing: never a side read
# without its files, which the diff's thread could not compare.
func test_a_side_without_a_manifest_is_of_no_files_or_missing():
	Disk.remove_tree(GAME)
	assert_eq(DiffJob.read_side(GAME, "from", true), {"ok": true, "files": null})
	assert_eq(DiffJob.read_side(GAME, "to", false),
		{"ok": false, "error": EntityDiff.MISSING, "side": "to", "path": "storycreep.json", "detail": ""})


# Cancel stops the diff, which a review starts again, but not the game's
# files found again, unless the review then compares them one by one, which
# needs no diff; and the tab waits for the diff's thread as it leaves the
# tree.
func test_cancel_stops_the_diff_and_the_tab_waits_for_it_as_it_leaves():
	var tab := _tab()
	var review := _review_of(LargeSnapshot.release(true, 20, 100, 200, 20))
	Archives.write_game(GAME, LargeSnapshot.release(false, 20, 100, 200, 20))
	review.local = LocalFiles.check(MANIFEST, review.entry.manifest.files.keys())
	tab.show_review(review)
	assert_true(tab.computing())
	assert_true(tab.cancel_enabled())
	assert_eq(tab.status_text(), "Comparing the game's files with release 1.4.0…")
	tab.cancel()
	assert_false(tab.computing())
	assert_false(tab.cancel_enabled())
	assert_eq(tab.status_text(), "The comparison with release 1.4.0 was cancelled. Click Review changes in the " +
		"Releases tab to compare them again.")
	assert_false(tab.apply_enabled())
	# The Releases tab finds the game's files again, as whenever the editor
	# scans them, the same or changed: the comparison stays cancelled, and the
	# tree, as the developer expanded it, is not listed again of the same.
	var root := tab.tree().get_root()
	tab.show_review(review)
	assert_false(tab.computing(), "the files found again do not start it again")
	assert_eq(tab.tree().get_root(), root, "nor list the tree again")
	var changed := review.duplicate(true)
	changed.local.manifest_hash = "sha256:" + "0".repeat(64)
	tab.show_review(changed)
	assert_false(tab.computing(), "nor do the files found changed")
	assert_string_starts_with(tab.status_text(), "The comparison with release 1.4.0 was cancelled.")
	# Files found again that the review compares one by one, as after a
	# checkout of files at another version, need no computation: the
	# comparison is shown, not the cancelled diff.
	var compared := review.duplicate(true)
	compared.fallback = "draft"
	compared.fallback_text = "The game's files are the working draft."
	tab.show_review(compared)
	assert_false(tab.computing())
	assert_false(tab.file_comparison().is_empty(), "the comparison of the files is shown")
	assert_string_starts_with(tab.status_text(), "Schema upgrade — entity diff unavailable: release 1.4.0")
	# A review of the release starts it again: the Releases tab drops the
	# review that it shows as one starts.
	tab.show_review({})
	tab.show_review(review)
	assert_true(tab.computing(), "a review starts it again")
	await _diffed(tab)
	assert_eq(tab.diff().summary.kinds.node.modified, 20 * 8)
	tab.show_review(review)
	assert_false(tab.computing(), "the diff that the tab shows is not computed again")
	tab.show_review({})
	tab.show_review(review)
	assert_true(tab.computing())
	remove_child(tab)
	assert_false(tab.computing(), "the tab waited for the diff as it left the tree")
	add_child(tab)
	assert_true(tab.computing(), "and computes it again as it enters it again")
	remove_child(tab)


# The tab scrolls, as the Connection tab does, so that its controls, as a
# long reason why the diff cannot be computed, never hold the editor's bottom
# panel taller than the developer makes it.
func test_the_tab_scrolls_within_the_bottom_panel():
	Disk.write_file(GAME.path_join("project/variables.json"), "{\"variables\": [".to_utf8_buffer())
	var tab := _tab()
	tab.size = Vector2(300, 100)
	tab.show_review(_review_of(Archives.release(PROJECT, R140)))
	await _diffed(tab)
	assert_string_contains(tab.status_text(), "cannot be compared")
	assert_true(tab is ScrollContainer)
	assert_lt(tab.get_combined_minimum_size().y, 120.0, "the tab is shorter than its status and its tree")


func _tab() -> ChangesTab:
	var tab := ChangesTab.new()
	add_child_autofree(tab)
	tab.setup(_messages, MANIFEST)
	return tab


# _review_of returns a review of the release id of the files to, of version
# version, which it writes where the cache would keep it, as
# ReleasesTab.last_review returns one, with the game's files that it finds.
func _review_of(to: Dictionary, version: String = "1.4.0", id: String = R140) -> Dictionary:
	Disk.remove_tree(RELEASE)
	Archives.write_game(RELEASE, to)
	var files: Dictionary = Archives.manifest_of(to["storycreep.json"]).files
	return {"project_id": PROJECT, "release": {"id": id, "version": version},
		"entry": {"path": RELEASE, "manifest": {"schema_version": 1, "files": files}},
		"local": LocalFiles.check(MANIFEST, files.keys())}


# _edited returns release 1.4.0 of the fixture's files with a change of each
# kind that the filters tell apart: a node moved on its board, a text
# changed, a variable removed, one retyped, and a connection's condition
# changed.
static func _edited() -> Dictionary:
	var files := Archives.release(PROJECT, R140)
	files = _edit(files, HARBOUR, func(board: Dictionary):
		for node in board.nodes:
			if node.id == "nd_000000000000000000000000N3":
				node.position.x += 40.0
			if node.id == "nd_000000000000000000000000N1":
				for segment in node.text.segments:
					if segment.kind == "text":
						segment.value = "Goodbye"
						break
		for connection in board.connections:
			if connection.id == "cn_000000000000000000000000K1":
				connection.condition.source = connection.condition.source.replace("< 3", "< 4")
				connection.condition.ast.left.right.value = 4)
	return _edit(files, "project/variables.json", func(file: Dictionary):
		var kept := []
		for v in file.variables:
			if v.id == "var_000000000000000000000000V6":
				v.type = "string"
				v.default = "seven"
			if v.id != "var_000000000000000000000000V2":
				kept.append(v)
		file.variables = kept)


# _edit returns files with the JSON of the file at path changed by change,
# and its manifest's files map recording it.
static func _edit(files: Dictionary, path: String, change: Callable) -> Dictionary:
	var out := files.duplicate()
	var data = Archives.manifest_of(files[path])
	change.call(data)
	out[path] = JSON.stringify(data, "  ", true).to_utf8_buffer()
	return Archives.with_manifest(out, func(m: Dictionary): m.files[path] = Disk.hash_of(out[path]))


# _listed returns the names of the rows of each group of the tab's diff, by
# the group's name, each group expanded and shown whole.
static func _listed(tab) -> Dictionary:
	var out := {}
	var groups: Array = tab.group_rows()
	for i in groups.size():
		var names := []
		for row in tab.expand(i):
			names.append(row[0])
		out[groups[i][0]] = names
	return out


# _field returns the change of the field field of the change of the entity
# id of the tab's diff.
static func _field(tab, id: String, field: String) -> Dictionary:
	var d: Dictionary = tab.diff()
	for list in [d.project.variables, d.project.components] + d.boards.map(func(b): return b.changes):
		for change in list:
			if change.id == id:
				for f in change.get("fields", []):
					if f.field == field:
						return f
	return {}


static func _items(item: TreeItem) -> int:
	var out := 0
	for child in item.get_children():
		out += 1 + _items(child)
	return out


# _case returns the diff of the diff corpus's case of the base into the set
# name.
static func _case(name: String) -> Dictionary:
	var json := JSON.new()
	json.parse(FileAccess.get_file_as_string(ProjectSettings.globalize_path("res://")
		.path_join("../schema/diff-corpus/cases.json").simplify_path()))
	for c in json.data.cases:
		if c.from == "base" and c.to == name:
			return c.diff
	return {}


# _instance returns a test instance over plain HTTP that serves the
# releases' fixtures and the export of release 1.4.0, of the diff corpus's
# set name.
func _instance(name: String) -> Node:
	var instance := FakeInstance.new()
	add_child_autofree(instance)
	assert_ne(instance.listen(), 0, "the instance listens")
	for fixture in ["list-workspaces", "list-projects-project-token", "list-releases"]:
		instance.serve(fixture)
	instance.routes[EXPORT] = {"status": 200, "headers": {"Content-Type": "application/zip"},
		"body": Archives.zip_of(Archives.release_of(name, PROJECT, R140))}
	return instance


# _dock returns the dock connected to the project of the fixtures on
# instance, with the project's token, whose Releases tab lists its releases.
func _dock(instance: Node) -> Control:
	assert_true(_settings.set_token(ConnectionSettings.instance_of(instance.url()).origin, PROJECT, _mine))
	Disk.write_file(FILE, JSON.stringify({"instanceUrl": instance.url(), "projectId": PROJECT}).to_utf8_buffer())
	var dock := Dock.new()
	add_child_autofree(dock)
	dock.setup(SUPPORTED, _messages, _settings, FILE, MANIFEST, CACHE)
	dock.http().timeout_seconds = 10.0
	dock.releases().page_size = 2
	dock.releases().refresh()
	await _settle(dock.releases())
	return dock


func _settle(tab) -> void:
	await wait_until(func(): return not tab.cancel_enabled(), 15, "the tab's requests finish")
	await wait_process_frames(1)


func _diffed(tab) -> void:
	await wait_until(func(): return not tab.computing(), 30, "the diff is computed")


static func _flip(path: String) -> void:
	var bytes := FileAccess.get_file_as_bytes(GAME.path_join(path))
	bytes[40] = bytes[40] ^ 1
	Disk.write_file(GAME.path_join(path), bytes)


static func _game() -> Dictionary:
	var out := {}
	for path in Disk.files_under(GAME):
		out[path] = Disk.hash_of_file(GAME.path_join(path))
	return out
