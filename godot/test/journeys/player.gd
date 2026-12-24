extends Node

# The player of journeys J5 and J6 of PRD §3 (plan item 118), and of the
# documentation's tutorial (plan item 138): an autoload of the game, which
# presses the buttons of its main scene, the example game (godot/example), or
# the scene that the tutorial has its reader build (scene.gd), by what they
# say, in the script that STORYCREEP_JOURNEY names (hands.gd), and quits the
# game once it is done. web/app/e2e/journey-godot.spec.ts and
# web/app/walkthrough/tutorial.spec.ts write the script, and check what the
# game showed. Without the variable, it does nothing.
#
# Its steps: ["look"], ["press", text], which presses a button, a choice, or
# Save or Load, and ["double", text], which presses it, and again in the same
# frame where the scene still shows it, as two clicks in one frame do.

const Hands := preload("hands.gd")


func _ready() -> void:
	var steps = Hands.steps()
	if steps != null:
		_journey.call_deferred(steps)


func _journey(steps: Array) -> void:
	var taken := []
	var error := ""
	for step in steps:
		await get_tree().process_frame
		await get_tree().process_frame
		var scene := get_tree().current_scene
		match step[0]:
			"look":
				pass
			"press":
				error = Hands.press(scene, step[1])
			"double":
				error = Hands.press(scene, step[1])
				# The second presses it only where the scene still shows it.
				Hands.press(scene, step[1])
			_:
				error = "no such step"
		await get_tree().process_frame
		taken.append({"step": step, "shown": Hands.shown(scene)})
		if error != "":
			error = "%s: %s" % [step, error]
			break
	Hands.say(taken, error)
	get_tree().quit(0 if error == "" else 1)
