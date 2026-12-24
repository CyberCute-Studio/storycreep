extends SceneTree

## The headless pull (PRD FR-GODOT-11), which a CI build runs in the game's
## project before it imports or exports it, in a checkout that no editor has
## opened too:
##
##   godot --headless --script addons/storycreep/cli/pull.gd -- \
##       --version=1.4.0 --token-env=STORYCREEP_TOKEN
##
## It pulls the release --version of the project that
## res://storycreep/connection.json names, with the API token that the
## environment variable --token-env holds, and exits with 0 once the game's
## files are that release's, and pass Validate, and with another code
## otherwise. pull_command.gd is what it does, and says its codes; this script
## is the scene tree that Godot runs it in, which ends it with the code of a
## failure where it does not end itself, since a CI job waits for it, and Godot
## goes on running the tree after a script's error:
##
## - at once, where a script that it needs does not load, as of an addon that
##   was copied in part, or its run ends with an error;
## - after TIME_LIMIT, where anything else holds it, as an error in what
##   answers a request of the download (review_fetch.gd).
##
## So it loads those scripts as it runs, and preloads none: where one that it
## preloads does not load, Godot does not run this one either, and on macOS
## then exits with 0, as of a success, in 4.7 among other versions. It does so
## too where this script itself is not there, which README.md says.
##
## Godot runs the game's autoloads in that tree too, as in every script that
## it runs with --script. One that pauses the tree does not stop the pull, and
## one that quits it ends the pull with the code of a failure, whatever code it
## quits with, since the game's files are then not known to be the release's.
## One that never returns, as one that waits in a loop, holds the tree, and
## the limit with it: the CI job's own limit ends that run.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The scripts that the pull needs, by their paths from this one's directory.
const COMMAND := "pull_command.gd"
const HTTP := "../editor/connection/http.gd"
const MESSAGES := "../editor/i18n/messages.gd"

## The exit code of a pull that ends without one of its own:
## pull_command.gd's FAILED, written here for where that does not load.
const FAILED := 1
## How long the pull may take, in seconds, while the tree runs: 15 minutes,
## more than a release's largest export takes to download
## (FetchText.EXPORT_SECONDS).
const TIME_LIMIT := 900.0

var _command = null


func _initialize() -> void:
	# The limit counts whatever Engine.time_scale the game sets, and while the
	# tree is paused.
	create_timer(TIME_LIMIT, true, false, true).timeout.connect(_expire)
	# The tree's root joins the tree once this returns, and the HTTP layer's
	# requests need it there.
	process_frame.connect(_begin, CONNECT_ONE_SHOT)


func _begin() -> void:
	# An error of a script ends _start, or the command's run, which then returns
	# as one that ended does, and not this.
	await _start()
	if _command == null or not _command.done:
		quit(FAILED)


func _start() -> void:
	var command = _script(COMMAND)
	var http_layer = _script(HTTP)
	var messages = _script(MESSAGES)
	if command == null or http_layer == null or messages == null:
		return
	var http: Node = http_layer.new()
	http.process_mode = Node.PROCESS_MODE_ALWAYS
	root.add_child(http)
	_command = command.new(http, messages.new(OS.get_locale()))
	_command.finished.connect(quit)
	await _command.run(OS.get_cmdline_user_args(), OS.get_cmdline_args())


# _script returns the script at path, from this one's directory, or null where
# it does not load, which Godot then reports.
func _script(path: String):
	var script = load(get_script().resource_path.get_base_dir().path_join(path).simplify_path())
	return script if script is GDScript and script.can_instantiate() else null


func _expire() -> void:
	quit(FAILED)
	if _command != null:
		_command.expire(TIME_LIMIT)


# The code that quit is given last is the one that Godot exits with, so the
# pull's is given again here, over that of an autoload that quit too.
func _finalize() -> void:
	quit(FAILED)
	if _command != null:
		_command.interrupt()
		quit(_command.code)
