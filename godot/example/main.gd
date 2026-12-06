extends Control

## The example game (PRD FR-GODOT-09, plan item 106): a dialogue UI that runs
## the narrative in res://storycreep/, a release of the sample project, The
## Lighthouse Keeper, with the addon's runtime. It shows the text of the node
## that the flow is at and who speaks it, a button for each choice, and saves
## and loads the narrative's state, as a game does. It needs no configuration:
## the runtime reads the release that the repository holds, and no connection
## to Storycreep. README.md says how to run it.
##
## The scene's Story node is the runtime, a StorycreepRuntime. Its signals
## drive the UI: node_ready shows each node that the flow comes to rest at,
## flow_ended says that the story ended, with Play again in place of the
## choices, and state_loaded shows the node that a loaded save is at.

## Where Save keeps the narrative's state, which Load reads back.
@export var save_path := "user://the-lighthouse-keeper.save"

@onready var story: StorycreepRuntime = %Story
@onready var _speaker: Label = %Speaker
@onready var _text: RichTextLabel = %Text
@onready var _ending: Label = %Ending
@onready var _choices: VBoxContainer = %Choices
@onready var _status: Label = %Status
@onready var _save: Button = %Save
@onready var _load: Button = %Load
@onready var _restart: Button = %Restart


func _ready() -> void:
	story.node_ready.connect(_show)
	story.flow_ended.connect(_on_flow_ended)
	story.state_loaded.connect(_on_state_loaded)
	story.narrative_signal.connect(_on_narrative_signal)
	story.runtime_error.connect(_on_runtime_error)
	_save.pressed.connect(save_game)
	_load.pressed.connect(load_game)
	_restart.pressed.connect(restart)
	_load.disabled = not FileAccess.file_exists(_saved())
	# The runtime reads res://storycreep/ unless it is given another
	# directory, and reports a load that fails with runtime_error, which the
	# status line shows.
	if story.load_project() != OK:
		_text.text = "The narrative could not be loaded."
		_save.disabled = true
		_load.disabled = true
		_restart.disabled = true
		return
	story.start()


## Saves the narrative's state at save_path. store_var keeps every value as
## it is, which Godot's JSON may not: it writes a float with 14 significant
## digits unless told otherwise. It writes the state to a file beside the
## save, and moves that over the save once it is whole, so that a write cut
## short, as when the game is closed while it writes, or on a full disk,
## leaves the save before it as it was. A move that fails keeps that file,
## which Load reads where the save is gone: Godot's move on Windows removes
## the save before it moves the file over it, and a move that then fails
## leaves that file alone. It handles no more than that, as a demonstration
## (README.md): where the save is gone, that file is the only copy, which a
## next save that fails or is cut short loses, and where the move fails with
## the save still in place, as while another program holds it open, Load
## reads the save, the older, and the next save writes over that file.
func save_game() -> void:
	var state := story.save_state()
	var part := save_path + ".part"
	var file := FileAccess.open(part, FileAccess.WRITE)
	if file == null:
		_status.text = "The game could not be saved: %s." % error_string(FileAccess.get_open_error())
		return
	file.store_var(state)
	var error: Error = file.get_error()
	file.close()
	# store_var writes the length of the value's bytes, in 4 bytes, and then
	# the bytes, as var_to_bytes gives them: a file of another length is not
	# whole.
	if error == OK and FileAccess.get_file_as_bytes(part).size() != 4 + var_to_bytes(state).size():
		error = ERR_FILE_CANT_WRITE
	if error != OK:
		DirAccess.remove_absolute(part)
		_status.text = "The game could not be saved: %s." % error_string(error)
		return
	error = DirAccess.rename_absolute(part, save_path)
	_load.disabled = false
	if error != OK:
		_status.text = "The game could not be saved over the save before: %s. It is kept in %s." % [
				error_string(error), part]
		return
	_status.text = "Saved."


## Loads the state that save_game saved, which may be of an earlier release
## of the narrative, as a player's save from before the game's update: the
## runtime keeps what the release still has, and says what it could not keep.
## Where the save is gone, it loads the file beside it of a save that could
## not move over it (_saved).
func load_game() -> void:
	var file := FileAccess.open(_saved(), FileAccess.READ)
	if file == null:
		_status.text = "The game could not be loaded: %s." % error_string(FileAccess.get_open_error())
		return
	# get_var reads no object, which a save could otherwise smuggle code in. Of
	# a file cut short, as the one beside the save that a first save cut short
	# leaves, it reads null, which Godot reports as an error.
	var state = file.get_var()
	file.close()
	if typeof(state) != TYPE_DICTIONARY:
		_status.text = "The save is not whole, or not one of this game's."
		return
	# What the signals of the load say, a runtime error or a narrative signal
	# of the start that it gives way to, follows what the load says.
	_status.text = ""
	var result := story.load_state(state)
	var said := _status.text
	if result.ok:
		_status.text = "Loaded." + _changes(result) + ("" if said == "" else " " + said)
	else:
		_status.text = "The save could not be loaded: %s." % result.error
	# A runtime error of the load halts the story in strict mode, as that of a
	# save of a newer game, whose stateVersion the runtime does not read, and
	# which it refuses, or that of a condition of the choices that a load that
	# loads builds again.
	if story.is_halted():
		_status.text += " The story is halted: Restart, or Load another save."


## Starts the story again from its beginning, every value as the release
## sets it.
func restart() -> void:
	_status.text = ""
	story.reset()


# _saved returns the file that holds the last save: save_path, or, where it
# is gone, the file beside it that save_game kept of a save that could not
# move over it, if there is one.
func _saved() -> String:
	var part := save_path + ".part"
	return part if not FileAccess.file_exists(save_path) and FileAccess.file_exists(part) else save_path


# _show shows the node that the flow came to rest at: its speaker, its text,
# and its choices.
func _show(node: StorycreepNode) -> void:
	_ending.hide()
	var speaker: String = node.speaker.get("name", "") if node != null else ""
	_speaker.text = speaker
	_speaker.visible = speaker != ""
	_text.text = node.bbcode() if node != null else ""
	_show_choices()


# _show_choices shows a button for each of the choices that the flow awaits,
# or one that starts the story again where it awaits none, the first of them
# focused, so that the keyboard picks a choice too.
func _show_choices() -> void:
	# The buttons of before leave the choices at once, rather than when they
	# are freed, at the end of the frame, so that a second click in the frame,
	# as of a double click, takes none of the choices that the flow no longer
	# offers, which halts it in strict mode.
	for button in _choices.get_children():
		_choices.remove_child(button)
		button.queue_free()
	var buttons: Array[Button] = []
	for choice in story.get_choices():
		# A connection without a label, as the one that leaves a line of
		# narration, reads as Continue.
		var label: String = choice.text()
		buttons.append(_button("Continue" if label == "" else label, _choose.bind(choice.id)))
	if buttons.is_empty():
		buttons.append(_button("Play again", restart))
	buttons[0].grab_focus()


# _button adds a button of the text to the choices, which calls action when
# pressed.
func _button(text: String, action: Callable) -> Button:
	var button := Button.new()
	button.text = text
	button.pressed.connect(action)
	_choices.add_child(button)
	return button


# _choose takes the choice whose connection's ID is choice_id, and clears the
# status line, which then says what happened as the flow moved, if anything.
func _choose(choice_id: String) -> void:
	_status.text = ""
	story.choose(choice_id)


# _on_flow_ended says that the story ended, and offers Play again in place of
# the choices: a choice that leads nowhere, as to a jumper without a target,
# or into a board whose file does not load, ends the flow at the node that it
# leaves, which emits no node_ready again.
func _on_flow_ended(reason: String) -> void:
	_ending.text = "The end." if reason == StorycreepRuntime.ENDING else "The story stops here."
	_ending.show()
	_show_choices()


# _on_state_loaded shows the node that a loaded state is at, or that the
# load started the story at instead, which node_ready does not.
func _on_state_loaded(result: StorycreepStateResult) -> void:
	if not result.ok:
		return
	_show(story.current_node())
	if story.is_finished():
		_on_flow_ended(StorycreepRuntime.ENDING if story.current_node().is_ending else "")


# _on_narrative_signal is where a game reacts to its narrative's signals, as
# with a sound or a change of scene: the sample's lighthouse_lit, when the lamp
# is lit. The example says which signal came.
func _on_narrative_signal(signal_name: String, _value) -> void:
	_say("The narrative signalled %s." % signal_name)


func _on_runtime_error(code: String, message: String, _context: Dictionary) -> void:
	_say("%s: %s." % [code, message])


# _say adds text to the status line, after what it says already of the step
# that the player took, which clears it first, so that a runtime error and a
# signal of one step, as of a node's on-exit and the next's on-enter, are both
# said, in the order that they came.
func _say(text: String) -> void:
	_status.text = text if _status.text == "" else _status.text + " " + text


# _changes says what a loaded state could not keep, of a release that has
# changed since it was saved, or "" of one that kept everything.
func _changes(result: StorycreepStateResult) -> String:
	# dropped lists the visit counts of nodes deleted since too, by the nodes'
	# IDs, which are no values: a value is named by its variable's ID, var_…,
	# or as cmp_…/atr_…, an attribute's.
	var dropped := 0
	for key in result.dropped:
		if key.begins_with("var_") or key.begins_with("cmp_"):
			dropped += 1
	var changes := PackedStringArray()
	if dropped > 0:
		changes.append("%d dropped" % dropped)
	if not result.defaulted.is_empty():
		changes.append("%d new, at their starting values" % result.defaulted.size())
	if not result.retyped.is_empty():
		changes.append("%d of a changed type, at their starting values" % result.retyped.size())
	var out := ""
	if not changes.is_empty():
		out += " The story has changed since this save: of its values, %s." % ", ".join(changes)
	var fallback := result.cursor_fallback
	if fallback == "":
		return out
	# The flow is at no node where there is no start to give way to, or where
	# the start moves it nowhere, as to a jumper without a target, or into a
	# board whose file does not load, which the runtime error that follows
	# says.
	if story.current_node() == null:
		out += " Its place is gone, and the story has nowhere to start."
	elif fallback == StorycreepStateResult.FALLBACK_BOARD:
		out += " Its place is gone, so the story goes on from the start of that part."
	else:
		out += " Its place is gone, so the story starts again."
	return out
