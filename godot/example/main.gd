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
	_load.disabled = not FileAccess.file_exists(save_path)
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
## leaves the save before it as it was.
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
	if error == OK:
		error = DirAccess.rename_absolute(part, save_path)
	if error != OK:
		DirAccess.remove_absolute(part)
		_status.text = "The game could not be saved: %s." % error_string(error)
		return
	_load.disabled = false
	_status.text = "Saved."


## Loads the state that save_game saved, which may be of an earlier release
## of the narrative, as a player's save from before the game's update: the
## runtime keeps what the release still has, and says what it could not keep.
func load_game() -> void:
	var file := FileAccess.open(save_path, FileAccess.READ)
	if file == null:
		_status.text = "The game could not be loaded: %s." % error_string(FileAccess.get_open_error())
		return
	# get_var reads no object, which a save could otherwise smuggle code in.
	var state = file.get_var()
	file.close()
	if typeof(state) != TYPE_DICTIONARY:
		_status.text = "The save is not one of this game's."
		return
	# What the signals of the load say, a runtime error or a narrative signal
	# of the start that it gives way to, follows what the load says.
	_status.text = ""
	var result := story.load_state(state)
	var said := _status.text
	if not result.ok:
		# A save of a newer game, whose stateVersion the runtime does not
		# read, is a runtime error too, which halts the story in strict mode.
		_status.text = "The save could not be loaded: %s." % result.error
		if story.is_halted():
			_status.text += " The story is halted: Restart, or Load another save."
		return
	_status.text = "Loaded." + _changes(result) + ("" if said == "" else " " + said)


## Starts the story again from its beginning, every value as the release
## sets it.
func restart() -> void:
	_status.text = ""
	story.reset()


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
	for button in _choices.get_children():
		if not button.is_queued_for_deletion():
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
	_status.text = "The narrative signalled %s." % signal_name


func _on_runtime_error(code: String, message: String, _context: Dictionary) -> void:
	_status.text = "%s: %s" % [code, message]


# _changes says what a loaded state could not keep, of a release that has
# changed since it was saved, or "" of one that kept everything.
func _changes(result: StorycreepStateResult) -> String:
	var changes := PackedStringArray()
	if not result.dropped.is_empty():
		changes.append("%d dropped" % result.dropped.size())
	if not result.defaulted.is_empty():
		changes.append("%d new, at their starting values" % result.defaulted.size())
	if not result.retyped.is_empty():
		changes.append("%d of a changed type, at their starting values" % result.retyped.size())
	var out := ""
	if not changes.is_empty():
		out += " The story has changed since this save: of its values, %s." % ", ".join(changes)
	var fallback := result.cursor_fallback
	if fallback == StorycreepStateResult.FALLBACK_BOARD:
		out += " Its place is gone, so the story goes on from the start of that part."
	elif fallback == StorycreepStateResult.FALLBACK_PROJECT:
		out += " Its place is gone, so the story starts again."
	elif fallback == StorycreepStateResult.FALLBACK_NONE:
		out += " Its place is gone, and the story has nowhere to start."
	return out
