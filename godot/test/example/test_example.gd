extends GutTest

# The example game (PRD FR-GODOT-09, plan item 106; godot/example): the
# project's main scene, which runs the release of the sample project that
# res://storycreep/ holds with no configuration, shows each node's speaker
# and text, offers its choices as buttons, which play the sample through to
# its ending, in strict mode without a runtime error, and saves and loads the
# narrative's state, of an earlier release too; and that release, as the
# addon pulled it, which Validate passes, and the project's export preset
# keeps in the game.

const Validate := preload("res://addons/storycreep/editor/validate/validate.gd")

const MAIN := "res://example/main.tscn"
const SAVE := "user://storycreep-example-test.save"
const MANIFEST := "res://storycreep/storycreep.json"

# The entry node of the sample, which the example starts at.
const ARRIVAL := "The ferry leaves you on the harbour wall as the last of the light goes. Out on the point, the " + \
		"lighthouse stands dark."
# The harbour at dusk, which shows the player's coins, and the harbourmaster's
# choices, two of them gated on what happened on Elara's board.
const DUSK := "The path to the point climbs to the left. To the right, a lamp burns in the harbourmaster's " + 		"window.
You have "
const GREETED := ["The keeper sent me.", "I've been up the lighthouse.", "Ask about the wreck", "Ask what he's writing",
		"Leave"]
const PRICE := "If Elara vouches for you, that's good enough. Oil's two coins a can. I'm not running a charity."

# The runtime errors that the game's runtime reported.
var _errors: Array = []


func before_each():
	_errors = []
	DirAccess.remove_absolute(ProjectSettings.globalize_path(SAVE))


func after_each():
	DirAccess.remove_absolute(ProjectSettings.globalize_path(SAVE))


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
	assert_true(_button(game, "Continue").has_focus(), "the keyboard picks the first choice")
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
	game.get_node("%Load").pressed.emit()
	assert_eq(_status(game), "Loaded.")
	assert_eq(_shown(game), ["Tomas", PRICE], "back at the node that was saved")
	assert_eq(_buttons(game), ["Pay two coins"])
	assert_eq(_story(game).get_variable("coins"), 3)
	_press(game, "Pay two coins")
	assert_string_starts_with(_shown(game)[1], "He unlocks the storehouse")

	# A game that starts again, as after the player quits, reads the save
	# where the last left it.
	var again := _game()
	assert_false(again.get_node("%Load").disabled, "a save is there")
	again.get_node("%Load").pressed.emit()
	assert_eq(_shown(again), ["Tomas", PRICE])
	assert_eq(_errors, [])


# Verifies: FR-GODOT-09/AC1
func test_a_save_of_an_earlier_release_says_what_changed():
	var state := _story(_game()).save_state()
	# A save of an earlier release, of a variable deleted since and without
	# one added since, at a node that the release no longer has.
	state["snapshotId"] = "snp_" + "0".repeat(22) + "PREV"
	state["snapshotVersion"] = "0.9.0"
	state["variables"]["var_" + "0".repeat(22) + "DEAD"] = true
	state["variables"].erase(_variable_id("coins"))
	state["cursor"]["nodeId"] = "nd_" + "0".repeat(22) + "DEAD"
	_write_save(state)
	var game := _game()
	assert_false(game.get_node("%Load").disabled, "the game finds the save")
	game.get_node("%Load").pressed.emit()
	assert_eq(_status(game), "Loaded. The story has changed since this save: of its values, 1 dropped, 1 new, at " +
			"their starting values. Its place is gone, so the story goes on from the start of that part.")
	assert_eq(_shown(game), ["", ARRIVAL], "the entry of the cursor's board")
	assert_eq(_story(game).get_variable("coins"), 3)
	assert_eq(_errors, [])


# Verifies: FR-GODOT-09/AC1
func test_a_save_that_does_not_load_changes_nothing():
	var game := _game()
	_press(game, "Continue")
	game.get_node("%Save").pressed.emit()
	var state := _story(game).save_state()
	state["projectId"] = "prj_" + "0".repeat(20) + "ANTHER"
	_write_save(state)
	game.get_node("%Load").pressed.emit()
	assert_string_starts_with(_status(game), "The save could not be loaded: ")
	assert_string_starts_with(_shown(game)[1], "Off the ferry?", "the story stays where it was")

	_write_save("not a state")
	game.get_node("%Load").pressed.emit()
	assert_eq(_status(game), "The save is not one of this game's.")
	assert_string_starts_with(_shown(game)[1], "Off the ferry?")
	assert_eq(_errors, [])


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
# of its runtime are kept in _errors.
func _game() -> Control:
	var game: Control = load(MAIN).instantiate()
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
		if not b.is_queued_for_deletion():
			out.append(b.text)
	return out


func _button(game: Control, text: String) -> Button:
	for b in game.get_node("%Choices").get_children():
		if not b.is_queued_for_deletion() and b.text == text:
			return b
	return null


# _press presses the button of the text among the choices, as a player
# does, or fails the test where the game shows none.
func _press(game: Control, text: String) -> void:
	var b := _button(game, text)
	assert_not_null(b, "a button %s among %s" % [text, _buttons(game)])
	if b != null:
		b.pressed.emit()


# _variable_id returns the ID of the global variable of the key in the
# release.
func _variable_id(key: String) -> String:
	var variables = JSON.parse_string(FileAccess.get_file_as_string("res://storycreep/project/variables.json"))
	for v in variables.variables:
		if v.key == key and v.scope == "global":
			return v.id
	return ""


func _write_save(state) -> void:
	var file := FileAccess.open(SAVE, FileAccess.WRITE)
	file.store_var(state)
	file.close()
