extends Node

# Runs the runtime's benchmarks of PRD NFR-PERF-14 and NFR-PERF-15 on a
# device, and shows what they measured on its screen: run the scene of this
# script, bench.tscn, in Godot's editor for Android, as the release's
# checklist says (docs/release-checklist.md). Their bounds are the targets
# themselves on the reference device, so a run that passes there meets them;
# the steps' median has a bound of its own, a quarter of the target's, which
# a run may fail and still meet the target.
# CI runs the same tests headless, with the rest of the suite, and does not
# run this scene, which an exported game does not carry.

const TESTS := ["res://test/runtime/test_load_bench.gd", "res://test/runtime/test_step_bench.gd"]


func _ready() -> void:
	var runner: Node = load("res://addons/gut/gui/GutRunner.tscn").instantiate()
	var config = load("res://addons/gut/gut_config.gd").new()
	config.options.tests = TESTS
	# GUT's default text is small on the screen of a phone.
	config.options.font_size = 32
	runner.set_gut_config(config)
	add_child(runner)
	runner.run_tests()
