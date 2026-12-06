extends GutTest

# The example game (PRD FR-GODOT-09, plan item 106; godot/example): the
# project's main scene, which runs the release of the sample project that
# res://storycreep/ holds with no configuration, shows each node's speaker
# and text, offers its choices as buttons, which a second click in a frame
# finds gone once one is taken, and which play the sample through to its
# ending, in strict mode without a runtime error, or to where a choice leads
# nowhere, which halts the story, offers Play again where the story cannot
# start, and saves and loads the narrative's state, of an earlier release
# too, and of one whose place is gone where the story cannot start, says why
# a save that cannot be written was not, and refuses a newer game's, which
# halts the story; whose status line names each event of a step; and that
# release, as the addon pulled it, which Validate passes, and the project's
# export preset keeps in the game.

const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const Validate := preload("res://addons/storycreep/editor/validate/validate.gd")

const MAIN := "res://example/main.tscn"
const SAVE := "user://storycreep-example-test.save"
const MANIFEST := "res://storycreep/storycreep.json"
# A copy of the release that a test changes.
const GAME := "user://storycreep-example-test-game"

# The entry node of the sample, which the example starts at.
const ARRIVAL := "The ferry leaves you on the harbour wall as the last of the light goes. Out on the point, the " + \
		"lighthouse stands dark."
# The harbour at dusk, which shows the player's coins, and the harbourmaster's
# choices, two of them gated on what happened on Elara's board.
const DUSK := "The path to the point climbs to the left. To the right, a lamp burns in the harbourmaster's " + \
		"window.\nYou have "
const GREETED := ["The keeper sent me.", "I've been up the lighthouse.", "Ask about the wreck", "Ask what he's writing",
		"Leave"]
const PRICE := "If Elara vouches for you, that's good enough. Oil's two coins a can. I'm not running a charity."

# The runtime errors that the game's runtime reported.
var _errors: Array = []


# A runtime that records each runtime error that it would print, as
# test_runtime.gd's does, since GUT 9.5 and newer fail a test in which an
# error that it does not expect is pushed.
class QuietRuntime extends StorycreepRuntime:
	var printed := PackedStringArray()

	func _print(text: String) -> void:
		printed.append(text)


# A quiet runtime that reads the copy of the release in GAME, which a test
# changes, as the game's _ready loads it.
class CopyRuntime extends QuietRuntime:
	func load_project(path: String = GAME) -> Error:
		return super(path)


func before_each():
	_errors = []
	_remove_files()


func after_each():
	_remove_files()
	# The buttons of the choices before, which the game takes out of the tree
	# as a choice is taken and frees at the end of the frame, are freed before
	# GUT counts the test's orphans, among which they would hide a leak.
	await wait_process_frames(1)


func _remove_files() -> void:
	DirAccess.remove_absolute(ProjectSettings.globalize_path(SAVE))
	Disk.remove_tree(GAME)


# Verifies: FR-GODOT-09/AC1
func test_the_example_is_the_main_scene_and_starts_with_no_configuration():
	var main: String = ProjectSettings.get_setting("application/run/main_scene", "")
	if main.begins_with("uid://"):
		main = ResourceUID.get_id_path(ResourceUID.text_to_id(main))
	assert_eq(main, MAIN, "pressing Play in the editor runs the example")
	var game := _game()
	assert_eq(_story(game).snapshot_info().get("version"), "1.0.0", "the runtime read the release in res://storycreep/")
	assert_eq(_shown(game), ["", ARRIVAL], "the sample's entry node, which no one speaks")
	assert_eq(_buttons(game), ["Continue"])
	var first := _button(game, "Continue")
	assert_not_null(first)
	if first != null:
		assert_true(first.has_focus(), "the keyboard picks the first choice")
	assert_false(game.get_node("%Save").disabled)
	assert_true(game.get_node("%Load").disabled, "nothing is saved yet")
	assert_eq(_errors, [])


# Verifies: FR-GODOT-09/AC1
func test_the_choices_play_the_sample_to_its_ending():
	var game := _game()
	# Each step presses a button and checks the node that the flow comes to
	# rest at, its speaker and the start of its text, its choices, the hidden
	# ones left out, and the status line, across the sample's three boards.
	var steps := [
		["Continue", "Mira", "Off the ferry? You picked a poor night.",
			["Ask about the lighthouse", "Ask about the harbour", "Say nothing"], ""],
		["Ask about the lighthouse", "Mira", "Elara keeps the light.", ["Continue"], ""],
		["Continue", "", DUSK + "3 coins.",
			["Climb to the lighthouse", "Knock at the harbourmaster's door", "Look out to sea"], ""],
		["Climb to the lighthouse", "", "Two hundred steps wind up inside the tower.", ["Continue"], ""],
		["Continue", "Elara", "Mind the glass. Mira sent you, I suppose.",
			["What happened to the lamp?", "Your sister is worried about you.", "Look out of the window", "Can I help?",
				"Go back down to the harbour"], ""],
		["Can I help?", "Elara", "Then bring me a can of clean oil from the storehouse.",
			["Go down to the harbourmaster"], ""],
		["Go down to the harbourmaster", "", "You knock. A bolt slides back,", ["Continue"], ""],
		["Continue", "Tomas", "Harbour's closed to strangers.", GREETED, ""],
		["I've been up the lighthouse.", "Tomas", "Up all those steps?", ["Continue"], ""],
		["Continue", "Tomas", "Harbour's closed to strangers.", GREETED, ""],
		["The keeper sent me.", "Tomas", PRICE, ["Pay two coins"], ""],
		["Pay two coins", "", "He unlocks the storehouse with the Brass Key", ["Take the oil up to Elara"], ""],
		["Take the oil up to Elara", "", "You set the oil can down beside the lamp.", ["Continue"], ""],
		["Continue", "Elara", "She fills the reservoir, trims the wick, and strikes a match.",
			["Go back down to the harbour"], "The narrative signalled lighthouse_lit."],
		["Go back down to the harbour", "", DUSK + "1 coins.",
			["Climb to the lighthouse", "Knock at the harbourmaster's door", "Help Mira with the nets", "Talk to Mira",
				"Look out to sea"], ""],
		["Look out to sea", "", "The beam sweeps out over the water.", ["Play again"], ""],
	]
	for step in steps:
		_press(game, step[0])
		var shown := _shown(game)
		assert_eq(shown[0], step[1], "the speaker after %s" % step[0])
		assert_string_starts_with(shown[1], step[2])
		assert_eq(_buttons(game), step[3], "the choices after %s" % step[0])
		assert_eq(_status(game), step[4], "the status line after %s" % step[0])
	var ending: Label = game.get_node("%Ending")
	assert_true(ending.visible)
	assert_eq(ending.text, "The end.")
	assert_true(_story(game).is_finished())
	assert_eq(_errors, [], "the sample plays without a runtime error, in strict mode")

	_press(game, "Play again")
	assert_eq(_shown(game), ["", ARRIVAL], "the story starts again")
	assert_false(ending.visible)
	assert_eq(_story(game).get_variable("lamp_quest"), 0)


# Verifies: FR-GODOT-09/AC1
func test_a_choice_takes_the_buttons_of_before_away_at_once():
	# Rather than at the end of the frame, when they are freed, so that a
	# second click in the frame takes none of the choices that the flow no
	# longer offers.
	var game := _game()
	var pressed := _button(game, "Continue")
	_press(game, "Continue")
	assert_not_null(pressed)
	if pressed != null:
		assert_false(pressed.is_inside_tree(), "the button pressed is gone from the choices")
	assert_eq(game.get_node("%Choices").get_child_count(), 3, "the buttons of the node after alone")
	assert_eq(_errors, [])


# Verifies: FR-GODOT-09/AC1
func test_a_choice_that_leads_nowhere_ends_the_story_with_play_again():
	# The release without the file of Elara's board, into which the
	# harbour's jumper to the lighthouse leads: the runtime reports the file,
	# and ends the flow at the harbour, as at a jumper without a target,
	# which emits no node_ready (§5.8.5).
	_copy_release_without("boards/elara-first-meeting.json")
	var game := _game(true)
	var story := _story(game)
	assert_eq(story.load_project(GAME), OK)
	story.start()
	for choice in ["Continue", "Ask about the lighthouse", "Continue", "Climb to the lighthouse"]:
		_press(game, choice)
	assert_true(story.is_finished())
	# The story stops at the harbour.
	assert_string_starts_with(_shown(game)[1], DUSK)
	assert_eq(_buttons(game), ["Play again"], "the harbour's choices are gone")
	var ending: Label = game.get_node("%Ending")
	assert_true(ending.visible)
	assert_eq(ending.text, "The story stops here.")
	assert_eq(_errors.size(), 1, "the board's file that does not load")
	if _errors.size() == 1:
		assert_string_starts_with(_status(game), "%s: " % _errors[0])
	# The error of the step halts the story in strict mode.
	assert_true(story.is_halted())
	assert_string_ends_with(_status(game), ". The story is halted: Restart, or Load a save.")

	_press(game, "Play again")
	assert_eq(_shown(game), ["", ARRIVAL], "the story starts again, which strict mode's halt does not stop")
	assert_false(ending.visible)
	assert_eq(_status(game), "")


# Verifies: FR-GODOT-09/AC1
func test_a_start_that_leads_nowhere_offers_play_again():
	# A copy of the release without the file of the entry's board, which the
	# runtime loads, since it reads a board's file as the flow first needs it,
	# but cannot start at: the scene offers Play again, as at a load that has
	# nowhere to start, and the status line says why.
	var entry := _entry_file()
	assert_ne(entry, "")
	_copy_release_without(entry)
	var game := _game(true, CopyRuntime)
	assert_null(_story(game).current_node(), "the story did not start")
	assert_eq(_shown(game), ["", ""])
	assert_eq(_buttons(game), ["Play again"])
	assert_eq(_errors.size(), 1, "the entry's board's file that does not load")
	if _errors.size() == 1:
		assert_string_starts_with(_status(game), "%s: " % _errors[0])
	assert_string_ends_with(_status(game), ". The story is halted: Restart, or Load a save.")


# Verifies: FR-GODOT-09/AC1
func test_a_save_loads_back_where_it_was():
	var game := _game()
	for choice in ["Continue", "Ask about the lighthouse", "Continue", "Climb to the lighthouse", "Continue",
			"Can I help?", "Go down to the harbourmaster", "Continue", "I've been up the lighthouse.", "Continue",
			"The keeper sent me."]:
		_press(game, choice)
	assert_eq(_shown(game), ["Tomas", PRICE])
	game.get_node("%Save").pressed.emit()
	assert_eq(_status(game), "Saved.")
	assert_true(FileAccess.file_exists(SAVE))
	assert_false(game.get_node("%Load").disabled)

	_press(game, "Pay two coins")
	assert_eq(_story(game).get_variable("coins"), 1)
	_load(game)
	assert_eq(_status(game), "Loaded.")
	assert_eq(_shown(game), ["Tomas", PRICE], "back at the node that was saved")
	assert_eq(_buttons(game), ["Pay two coins"])
	assert_eq(_story(game).get_variable("coins"), 3)
	_press(game, "Pay two coins")
	assert_string_starts_with(_shown(game)[1], "He unlocks the storehouse")

	# A game that starts again, as after the player quits, reads the save
	# where the last left it.
	var again := _game()
	_load(again)
	assert_eq(_shown(again), ["Tomas", PRICE])
	assert_eq(_errors, [])


# Verifies: FR-GODOT-09/AC1
func test_a_save_that_cannot_be_written_says_why():
	# A directory in the save's place, which no file can be written over.
	assert_eq(DirAccess.make_dir_absolute(SAVE), OK)
	var game := _game()
	game.get_node("%Save").pressed.emit()
	assert_string_starts_with(_status(game), "The game could not be saved: ")
	assert_true(game.get_node("%Load").disabled, "no save was written")
	assert_eq(_shown(game), ["", ARRIVAL], "the story stays where it was")
	assert_eq(_errors, [])


# Verifies: FR-GODOT-09/AC1
func test_a_save_of_an_earlier_release_says_what_changed():
	var state := _story(_game()).save_state()
	# A save of an earlier release, of a variable deleted since and without
	# one added since, at a node that the release no longer has, which it
	# visited, whose visit count, dropped too, is no value.
	state["snapshotId"] = "snp_" + "0".repeat(22) + "PREV"
	state["snapshotVersion"] = "0.9.0"
	state["variables"]["var_" + "0".repeat(22) + "DEAD"] = true
	state["variables"].erase(_variable_id("coins"))
	state["visits"]["nd_" + "0".repeat(22) + "DEAD"] = 1
	state["cursor"]["nodeId"] = "nd_" + "0".repeat(22) + "DEAD"
	_write_save(state)
	var game := _game()
	_load(game)
	assert_eq(_status(game), "Loaded. The story has changed since this save: of its values, 1 dropped, 1 new, at " +
			"their starting values. Its place is gone, so the story goes on from the start of that part.")
	assert_eq(_shown(game), ["", ARRIVAL], "the entry of the cursor's board")
	assert_eq(_story(game).get_variable("coins"), 3)
	assert_eq(_errors, [])


# Verifies: FR-GODOT-09/AC1
func test_a_save_whose_place_is_gone_where_the_story_cannot_start_says_so():
	# A save on a board deleted since gives way to the project's entry, which
	# a copy of the release without the file of the entry's board cannot
	# start at: the status line says that the story has nowhere to start,
	# rather than that it starts again, and the runtime error why.
	var state := _story(_game()).save_state()
	state["cursor"]["boardId"] = "bd_" + "0".repeat(22) + "DEAD"
	state["cursor"]["nodeId"] = "nd_" + "0".repeat(22) + "DEAD"
	_write_save(state)
	var entry := _entry_file()
	assert_ne(entry, "")
	_copy_release_without(entry)
	var game := _game(true)
	assert_eq(_story(game).load_project(GAME), OK)
	_load(game)
	assert_eq(_errors.size(), 1, "the entry's board's file that does not load")
	assert_string_starts_with(_status(game), "Loaded. Its place is gone, and the story has nowhere to start. ")
	assert_string_ends_with(_status(game), " The story is halted: Restart, or Load a save.")
	assert_eq(_shown(game), ["", ""])
	assert_eq(_buttons(game), ["Play again"])


# Verifies: FR-GODOT-09/AC1
func test_a_save_that_does_not_load_changes_nothing():
	var game := _game()
	_press(game, "Continue")
	game.get_node("%Save").pressed.emit()
	var state := _story(game).save_state()
	state["projectId"] = "prj_" + "0".repeat(20) + "ANTHER"
	_write_save(state)
	_load(game)
	assert_string_starts_with(_status(game), "The save could not be loaded: ")
	# The story stays where it was.
	assert_string_starts_with(_shown(game)[1], "Off the ferry?")

	_write_save("not a state")
	_load(game)
	assert_eq(_status(game), "The save is not whole, or not one of this game's.")
	assert_string_starts_with(_shown(game)[1], "Off the ferry?")
	assert_eq(_errors, [])


# Verifies: FR-GODOT-09/AC1
func test_a_save_of_a_newer_game_halts_the_story_and_says_so():
	var game := _game(true)
	_press(game, "Continue")
	game.get_node("%Save").pressed.emit()
	var state := _story(game).save_state()
	state["stateVersion"] = StorycreepRuntime.STATE_VERSION + 1
	_write_save(state)
	_load(game)
	assert_eq(_errors, [StorycreepRuntime.STATE_VERSION_UNSUPPORTED])
	assert_eq(_status(game), ("The save could not be loaded: the state's stateVersion is %d, newer than this " +
			"runtime's, %d: update the Storycreep addon. The story is halted: Restart, or Load a save.") %
			[StorycreepRuntime.STATE_VERSION + 1, StorycreepRuntime.STATE_VERSION])
	# The story stays where it was.
	assert_string_starts_with(_shown(game)[1], "Off the ferry?")

	game.get_node("%Restart").pressed.emit()
	assert_eq(_shown(game), ["", ARRIVAL])
	assert_false(_story(game).is_halted())


# Verifies: FR-GODOT-09/AC1
func test_the_status_line_names_each_event_of_a_step():
	# A runtime error and a signal of one step, as of a node's on-exit and the
	# next's on-enter, which the sample has none of: each is said, in the
	# order that they came, and the next step clears them.
	var game := _game()
	var story := _story(game)
	_press(game, "Continue")
	story.runtime_error.emit("type_mismatch", "a test's error", {})
	story.narrative_signal.emit("lit", null)
	assert_eq(_status(game), "type_mismatch: a test's error. The narrative signalled lit.")
	_press(game, "Ask about the lighthouse")
	assert_eq(_status(game), "")
	assert_eq(_errors, ["type_mismatch"])


# Verifies: FR-GODOT-09/AC1
func test_the_release_is_whole_and_exported():
	var manifest = JSON.parse_string(FileAccess.get_file_as_string(MANIFEST))
	assert_eq(manifest.project.slug, "the-lighthouse-keeper")
	assert_eq(manifest.snapshot.channel, "release")
	assert_eq(manifest.snapshot.version, "1.0.0")
	# The files as they were pulled, each of its hash, which a checkout that
	# changed their line endings would fail, and which the project's export
	# preset keeps in the game.
	var r := Validate.run("res://storycreep")
	assert_true(r.ok)
	assert_eq(r.errors, [])
	assert_eq(r.warnings.filter(func(w): return w.code == Validate.EXPORT_EXCLUDED), [])


# _game returns the example's scene, in the tree, whose _ready has loaded
# the narrative and started it, and which saves at SAVE; the runtime errors
# of its runtime are kept in _errors, and printed unless quiet is set, of a
# test that expects them, whose runtime is then of the script runtime,
# QuietRuntime or one that extends it.
func _game(quiet: bool = false, runtime: Script = QuietRuntime) -> Control:
	var game: Control = load(MAIN).instantiate()
	if quiet:
		_story(game).set_script(runtime)
	game.save_path = SAVE
	_story(game).runtime_error.connect(func(code, _message, _context): _errors.append(code))
	add_child_autofree(game)
	return game


func _story(game: Control) -> StorycreepRuntime:
	return game.get_node("%Story")


# _shown returns the speaker that the game shows, "" where it shows none,
# and the text.
func _shown(game: Control) -> Array:
	var speaker: Label = game.get_node("%Speaker")
	var text: RichTextLabel = game.get_node("%Text")
	return [speaker.text if speaker.visible else "", text.get_parsed_text()]


func _status(game: Control) -> String:
	return game.get_node("%Status").text


# _buttons returns the texts of the choices' buttons that the game shows.
func _buttons(game: Control) -> Array:
	var out := []
	for b in game.get_node("%Choices").get_children():
		out.append(b.text)
	return out


func _button(game: Control, text: String) -> Button:
	for b in game.get_node("%Choices").get_children():
		if b.text == text:
			return b
	return null


# _press presses the button of the text among the choices, as a player
# does, or fails the test where the game shows none.
func _press(game: Control, text: String) -> void:
	var b := _button(game, text)
	assert_not_null(b, "a button %s among %s" % [text, _buttons(game)])
	if b != null:
		b.pressed.emit()


# _load presses Load, as a player does, or fails the test where it is
# disabled, which a player cannot press.
func _load(game: Control) -> void:
	var button: Button = game.get_node("%Load")
	assert_false(button.disabled, "Load is enabled, since a save is there")
	if not button.disabled:
		button.pressed.emit()


# _variable_id returns the ID of the global variable of the key in the
# release.
func _variable_id(key: String) -> String:
	var variables = JSON.parse_string(FileAccess.get_file_as_string("res://storycreep/project/variables.json"))
	for v in variables.variables:
		if v.key == key and v.scope == "global":
			return v.id
	return ""


# _entry_file returns the path of the file of the entry's board in the
# release, from res://storycreep/.
func _entry_file() -> String:
	var manifest = JSON.parse_string(FileAccess.get_file_as_string(MANIFEST))
	for board in manifest.boards:
		if board.id == manifest.entry.boardId:
			return board.file
	return ""


# _copy_release_without copies the release to GAME, all but the file at
# path, from res://storycreep/.
func _copy_release_without(path: String) -> void:
	var manifest = JSON.parse_string(FileAccess.get_file_as_string(MANIFEST))
	for p in ["storycreep.json"] + manifest.files.keys():
		if p != path:
			assert_eq(Disk.copy_file("res://storycreep".path_join(p), GAME.path_join(p)), OK)


func _write_save(state) -> void:
	var file := FileAccess.open(SAVE, FileAccess.WRITE)
	file.store_var(state)
	file.close()
