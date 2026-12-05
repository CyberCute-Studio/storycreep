extends SceneTree

# A game that a test runs from a pack, as an exported game runs (PRD
# FR-GODOT-05 AC2, test_project.gd): it loads the snapshot that its pack
# holds in res://storycreep/ with the runtime, and prints what a game reads
# of it, everything, one line that starts with PREFIX, which the test
# compares with what it reads of the same files in the editor.

const PREFIX := "STORYCREEP-PACK "


func _init() -> void:
	var error := {}
	var p = StorycreepProject.load("res://storycreep/", error)
	if p == null:
		print(PREFIX + "error " + str(error))
	else:
		print(PREFIX + Marshalls.variant_to_base64(everything(p)))
	quit()


# everything returns all that a game reads of the project p, a
# StorycreepProject: what it is, its boards index, each board, the variables
# by key and by scope, and its signals, with their types, as
# Marshalls.variant_to_base64 writes them.
static func everything(p) -> Dictionary:
	var boards := {}
	for b in p.list_boards():
		boards[b.id] = p.get_board(b.id)
	var variables := {}
	for key in ["coins", "luck", "motto", "met_elara", "negzero"]:
		variables[key] = p.get_variable_def(key)
	return {"info": [p.schema_version, p.project_id, p.snapshot_id, p.version, p.is_draft, p.entry],
		"index": p.list_boards(), "boards": boards, "variables": variables, "signals": p.list_signals(),
		"scoped": p.get_variable_def("gate_word", "keepers-gate")}
