extends GutTest

# The headless pull (PRD FR-GODOT-11, addons/storycreep/cli): its arguments,
# its token, which it reads from an environment variable alone, the policy pin
# that it holds the version to, the release that it finds, checks, and
# applies, the files that it never writes over, and its exit codes, against a
# test instance; and, last, the command itself, as a CI job runs it, in a
# process of its own, in a project that no editor has opened.

const Pull := preload("res://addons/storycreep/cli/pull.gd")
const PullCommand := preload("res://addons/storycreep/cli/pull_command.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const Http := preload("res://addons/storycreep/editor/connection/http.gd")
const Archive := preload("res://addons/storycreep/editor/pull/archive.gd")
const ReviewFetch := preload("res://addons/storycreep/editor/pull/review_fetch.gd")
const SnapshotCache := preload("res://addons/storycreep/editor/pull/snapshot_cache.gd")
const Steps := preload("res://addons/storycreep/editor/pull/steps.gd")
const VersionIndex := preload("res://addons/storycreep/editor/pull/version_index.gd")
const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")
const FakeInstance := preload("res://test/support/fake_instance.gd")
const Archives := preload("res://test/support/archives.gd")

const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const R140 := "snp_01HQ8ZG0A1B2C3D4E5F6G7H8J9"
const R130 := "snp_01HQ8ZF0A1B2C3D4E5F6G7H8J9"
const R120 := "snp_01HQ8ZE0A1B2C3D4E5F6G7H8J9"
const SNAPSHOTS := "/api/v1/projects/prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP/snapshots"
const FILE := "res://storycreep/connection.test.json"
const GAME := "res://storycreep/test-game"
const ROOT := "user://storycreep-test"
const DOWNLOADS := "user://storycreep-test/pull"
const INDEX := "user://storycreep-test/index.jsonl"
const VARIABLE := "STORYCREEP_TEST_PULL_TOKEN"
const HARBOUR := "boards/harbour-intro.json"
const ARGS := ["--version=1.4.0", "--token-env=STORYCREEP_TEST_PULL_TOKEN"]
const SUPPORTED := {"major": 4, "minor": 4, "patch": 0, "status": "stable"}

var _messages
var _mine := ""
var _out := []
var _err := []


func before_each():
	_mine = "scp_" + Marshalls.raw_to_base64(Crypto.new().generate_random_bytes(32)).replace("+", "-") \
		.replace("/", "_").trim_suffix("=")
	OS.set_environment(VARIABLE, _mine)
	_messages = Messages.new("en")
	_out = []
	_err = []
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)


func after_each():
	OS.unset_environment(VARIABLE)
	Disk.remove_tree(ROOT)
	Disk.remove_tree(GAME)
	if FileAccess.file_exists(FILE):
		DirAccess.remove_absolute(FILE)
	assert_eq(_messages.problems.size(), 0, str(_messages.problems))


# Verifies: FR-GODOT-11/AC2
func test_the_arguments_name_a_version_and_a_variable_and_never_hold_a_token():
	assert_eq(PullCommand.arguments(ARGS), {"ok": true, "version": "1.4.0", "variable": VARIABLE})
	assert_eq(PullCommand.arguments(["--token-env=T", "--version=a=b"]), {"ok": true, "version": "a=b", "variable": "T"})
	for c in [
			[[], PullCommand.MISSING, "--version"],
			[["--version=1.4.0"], PullCommand.MISSING, "--token-env"],
			[["--version=", "--token-env=T"], PullCommand.MISSING, "--version"],
			[["--version", "--token-env=T"], PullCommand.MISSING, "--version"],
			[["--version", "1.4.0", "--token-env=T"], PullCommand.UNKNOWN, "1.4.0"],
			[["--version=1", "--version=2", "--token-env=T"], PullCommand.REPEATED, "--version"],
			[["--version=1", "--token-env=T", "--token=secret"], PullCommand.UNKNOWN, "--token"],
			[["--version=1", "--token-env=MY TOKEN"], PullCommand.NOT_VARIABLE, "--token-env"],
			[["--version=1", "--token-env=1T"], PullCommand.NOT_VARIABLE, "--token-env"],
			[["--version=1", "--token-env=" + _mine], PullCommand.TOKEN_GIVEN, ""],
			[["--version=1", "--token-env=T", "--token=" + _mine], PullCommand.TOKEN_GIVEN, ""],
			[["--nothing", _mine], PullCommand.TOKEN_GIVEN, ""],
			[["--version=1", "--token-env=T", ""], PullCommand.UNKNOWN, ""],
			[["--version=1", "--token-env=T", "=secret"], PullCommand.UNKNOWN, "="]]:
		assert_eq(PullCommand.arguments(PackedStringArray(c[0])), {"ok": false, "error": c[1], "argument": c[2]},
				str(c[0]))
	# One before the --, where Godot takes it, is in the process listing too. A
	# variable's name, and a path, may start as a token does.
	assert_eq(PullCommand.arguments(ARGS, ["--script", "pull.gd", "--token=" + _mine]), {"ok": false,
		"error": PullCommand.TOKEN_GIVEN, "argument": ""})
	assert_eq(PullCommand.arguments(["--version=1", "--token-env=scp_storycreep_ci_token"],
			["--script", "D:/scp_containment_breach_remake_for_godot_engine_ci/pull.gd"]), {"ok": true, "version": "1",
		"variable": "scp_storycreep_ci_token"})
	# Each refusal does nothing, exits with the code of a wrong command, says
	# how the command is written, and shows no token, whole or not.
	var instance := _instance()
	_connect(instance)
	for args in [["--version=1.4.0", "--token=" + _mine], ["--version=1.4.0", "--token-env=" + _mine], []]:
		var pull = await _pull(args)
		assert_eq(pull.code, PullCommand.WRONG_COMMAND)
		assert_eq(_out, [])
		assert_string_contains(_said(), "Usage: godot --headless --script addons/storycreep/cli/pull.gd -- ")
		assert_eq(_said().find(_mine.substr(4, 20)), -1, "the token is not shown")
	assert_eq(_err[0].get_slice("\n", 0), "An argument holds what looks like an API token. Every user of a machine " +
		"can list the arguments of its processes, so revoke that token in Storycreep, under Account, API tokens, " +
		"and give a new one in an environment variable.")
	assert_eq(_err[2].get_slice("\n", 0), "--version is missing, or has no value.")
	# An argument that a CI system would run as a command starts no line so, and
	# one that is empty or blank is seen.
	for c in [["", "\"\""], [" ", "\" \""], ["::stop-commands::x", ": :stop-commands::x"],
			["  ::add-mask::a", "  : :add-mask::a"], ["##vso[task.complete]", "# #vso[task.complete]"]]:
		_err = []
		assert_eq((await _pull([ARGS[0], c[0]])).code, PullCommand.WRONG_COMMAND)
		assert_string_starts_with(_said(), c[1] + " is not an argument of the pull.\n")
	assert_eq(instance.requests + instance.unexpected, [], "nothing was asked of the instance")


# Verifies: FR-GODOT-11/AC2
func test_the_token_is_read_from_the_variable_alone():
	var instance := _instance()
	_connect(instance)
	for c in [["", "The environment variable %s is not set, or is empty. " % VARIABLE],
			["  \n", "The environment variable %s is not set, or is empty. " % VARIABLE],
			[_mine.substr(0, 40), "The environment variable %s does not hold an API token, " % VARIABLE]]:
		_err = []
		OS.set_environment(VARIABLE, c[0])
		assert_eq((await _pull()).code, PullCommand.WRONG_COMMAND)
		assert_string_starts_with(_said(), c[1])
		assert_eq(_said().find(_mine.substr(4, 20)), -1, "what the variable holds is not shown")
	# A name shaped as a token that was cut is taken for one, unless it is that
	# of a variable that is set.
	_err = []
	var cut := "scp_" + "a".repeat(40)
	assert_eq((await _pull([ARGS[0], "--token-env=" + cut])).code, PullCommand.WRONG_COMMAND)
	assert_string_starts_with(_said(), "An argument holds what looks like an API token. ")
	assert_eq(_said().find("aaaa"), -1, "it is not shown")
	OS.set_environment(cut, "no token")
	_err = []
	assert_eq((await _pull([ARGS[0], "--token-env=" + cut])).code, PullCommand.WRONG_COMMAND)
	assert_string_starts_with(_said(), "The environment variable %s does not hold an API token, " % cut)
	OS.unset_environment(cut)
	assert_eq(instance.requests + instance.unexpected, [])
	# A secret that ends with a newline, as a file's, is the token before it.
	_err = []
	OS.set_environment(VARIABLE, _mine + "\n")
	_export(instance, R140, Archives.release(PROJECT, R140))
	assert_eq((await _pull()).code, PullCommand.PULLED, _said())
	assert_eq(instance.authorizations(), ["Bearer " + _mine, "", "Bearer " + _mine],
			"the token goes with each request but /version's")
	assert_eq("\n".join(PackedStringArray(_out + _err)).find(_mine), -1, "the token is not printed")
	for dir in [ROOT, GAME]:
		for path in Disk.files_under(dir):
			assert_false(_holds(dir.path_join(path), _mine), "%s does not hold the token" % path)
	assert_true(_holds(FILE, PROJECT), "a file is searched")


# Verifies: FR-GODOT-11/AC1
func test_a_pull_writes_the_release_and_a_second_writes_nothing():
	var instance := _instance()
	_connect(instance, {"pinnedVersion": "1.4.0"})
	var files := Archives.release(PROJECT, R140)
	_export(instance, R140, files)
	var pull = await _pull()
	assert_eq(pull.code, PullCommand.PULLED, _said())
	assert_eq(_game(), _hashes(files), "the game's files are the release's, byte for byte")
	assert_eq(_out, ["Pulling release 1.4.0 of the project %s from %s…" % [PROJECT, instance.url()],
		"Release 1.4.0 was applied to res://storycreep/test-game/: 8 files written, 0 files removed. The game's " +
		"files hold release 1.4.0 now.",
		"The files in res://storycreep/test-game/ pass every check: release 1.4.0, 7 files, as storycreep.json " +
		"records them."])
	assert_eq(_err, ["The connection to 127.0.0.1 is plain HTTP, which is not encrypted: anyone on its network can " +
		"read the token. Plain HTTP suits a local network only."])
	assert_eq(DirAccess.get_directories_at(DOWNLOADS), PackedStringArray(), "the download is removed")
	assert_eq(VersionIndex.history(PROJECT, INDEX).map(func(e): return e.snapshotId), [R140],
			"the release is in the history of those applied")
	_out = []
	assert_eq((await _pull()).code, PullCommand.PULLED, _said())
	assert_eq(_game(), _hashes(files))
	assert_eq(_out[1], "Release 1.4.0 was applied: the files in res://storycreep/test-game/ were its files already, " +
		"so none was written.")


# The files of an earlier release are replaced, a file of it that is missing
# is no refusal, one that the release no longer has is removed, and one that no
# pull wrote, at no path of the release, stays.
func test_a_pull_replaces_an_earlier_release():
	var instance := _instance()
	_connect(instance)
	Archives.write_game(GAME, Archives.release_of("texts", PROJECT, R130, "1.3.0"))
	DirAccess.remove_absolute(GAME.path_join("boards/empty.json"))
	Disk.write_file(GAME.path_join("notes.txt"), "Mine.".to_utf8_buffer())
	var files := Archives.release(PROJECT, R140)
	_export(instance, R140, files)
	assert_eq((await _pull()).code, PullCommand.PULLED, _said())
	var want := _hashes(files)
	want["notes.txt"] = Disk.hash_of("Mine.".to_utf8_buffer())
	assert_eq(_game(), want)


# The release is found by its version in the list of releases, which is read
# from the newest as far as it.
func test_the_release_is_found_by_its_version():
	var instance := _instance()
	_connect(instance)
	var files := Archives.release(PROJECT, R120, "1.2.0")
	_export(instance, R120, files)
	assert_eq((await _pull(["--version=1.2.0", ARGS[1]])).code, PullCommand.PULLED, _said())
	assert_eq(_game(), _hashes(files))
	assert_eq(_lists(instance), 2, "the second page has it")
	instance.requests.clear()
	_export(instance, R130, Archives.release(PROJECT, R130, "1.3.0"))
	assert_eq((await _pull(["--version=1.3.0", ARGS[1]])).code, PullCommand.PULLED, _said())
	assert_eq(_lists(instance), 1, "no page is read after the one that has it")
	# No release of the version, which may only start as one does, is none.
	_err = []
	var before := _game()
	assert_eq((await _pull(["--version=1.2", ARGS[1]])).code, PullCommand.FAILED)
	assert_eq(_err[-1], "The project %s has no release 1.2 that is ready. Check the version, and the release in " %
		PROJECT + "Storycreep: one published a moment ago may still be building, and one whose build failed was not " +
		"published.")
	assert_eq(_game(), before)
	# One of characters that no version has is not looked for, and starts no
	# line of the log.
	instance.requests.clear()
	assert_eq((await _pull(["--version=1.2.0\n::add-mask::a", ARGS[1]])).code, PullCommand.FAILED)
	assert_string_starts_with(_err[-1], "The project %s has no release 1.2.0\\n::add-mask::a that is ready. " % PROJECT)
	assert_eq("\n".join(PackedStringArray(_out + _err)).find("\n::"), -1)
	assert_eq(instance.requests, [])


# Verifies: FR-GODOT-11/AC1
func test_a_policy_pin_of_another_version_refuses_the_pull():
	var instance := _instance()
	_export(instance, R140, Archives.release(PROJECT, R140))
	for c in [["1.3.0", FILE + " pins release 1.3.0, and --version names release 1.4.0. Pull the release that it " +
				"pins, or change its pinnedVersion."],
			["", "the pinnedVersion of %s is not a release's version. Write one there, or remove it." % FILE],
			[14, "the pinnedVersion of %s is not a release's version. Write one there, or remove it." % FILE]]:
		_err = []
		_connect(instance, {"pinnedVersion": c[0]})
		assert_eq((await _pull()).code, PullCommand.FAILED)
		assert_eq(_err, ["Nothing was pulled: " + c[1]])
	assert_eq(instance.requests + instance.unexpected, [], "nothing was asked of the instance")
	assert_false(DirAccess.dir_exists_absolute(GAME), "nothing was written")


func test_a_connection_that_is_not_whole_refuses_the_pull():
	var url := "https://storycreep.example.com"
	for c in [[null, FILE + " has no instanceUrl, or is not there. "],
			["{", FILE + " is not a JSON object ("],
			["[]", FILE + " holds JSON that is not an object. "],
			[JSON.stringify({"projectId": PROJECT}), FILE + " has no instanceUrl, or is not there. "],
			[JSON.stringify({"instanceUrl": url}), FILE + " has no projectId, or is not there. "],
			[JSON.stringify({"instanceUrl": "ftp://x", "projectId": PROJECT}), "The instance URL starts with "],
			[JSON.stringify({"instanceUrl": url, "projectId": "prj_1"}), "A project ID is prj_ followed by "],
			[JSON.stringify({"instanceUrl": url, "projectId": PROJECT, "token": _mine}),
				FILE + " holds what looks like an API token. "]]:
		_err = []
		if c[0] != null:
			Disk.write_file(FILE, String(c[0]).to_utf8_buffer())
		assert_eq((await _pull()).code, PullCommand.FAILED)
		assert_string_starts_with(_said(), c[1])
		assert_string_contains(_said(), FILE, "the file to set right is named")
		assert_string_contains(_said(), "commit ")
		assert_eq(_said().find(_mine), -1)
	# As in the Connection tab, the URL may be that of the project's page.
	var instance := _instance()
	_export(instance, R140, Archives.release(PROJECT, R140))
	Disk.write_file(FILE, JSON.stringify({"instanceUrl": instance.url() + "/app/projects/" + PROJECT}).to_utf8_buffer())
	assert_eq((await _pull()).code, PullCommand.PULLED, _said())


# A file that the pull would lose, as one changed by hand, refuses it, whether
# the release writes it or not, and so does a manifest that cannot be read,
# against which none can be checked; one that holds what the release writes
# there is none of them (FR-SYNC-04 AC2).
func test_a_file_changed_by_hand_is_never_written_over():
	var instance := _instance()
	_connect(instance)
	var files := Archives.release(PROJECT, R140)
	_export(instance, R140, files)
	Archives.write_game(GAME, Archives.release_of("texts", PROJECT, R130, "1.3.0"))
	Disk.write_file(GAME.path_join(HARBOUR), "{}".to_utf8_buffer())
	var before := _game()
	assert_eq((await _pull()).code, PullCommand.FAILED)
	assert_eq(_err[-1], "Nothing was written: 1 file in res://storycreep/test-game/ was changed by hand, or written by " +
		"no pull, and the pull would lose it. Restore it from your version control, or remove it, and pull again. If " +
		"your version control changes line endings as it checks files out, the addon's README says how to stop it.\n" +
		"boards/harbour-intro.json (changed)")
	assert_eq(_game(), before)
	assert_eq(DirAccess.get_directories_at(DOWNLOADS), PackedStringArray(), "the download is removed")
	# Files that no pull wrote, as where storycreep.json is not committed.
	DirAccess.remove_absolute(GAME.path_join("storycreep.json"))
	Archives.write_game(GAME, {"boards/empty.json": files["boards/empty.json"],
		"project/settings.json": "{}".to_utf8_buffer()})
	before = _game()
	assert_eq((await _pull()).code, PullCommand.FAILED)
	assert_string_contains(_err[-1], "\nboards/harbour-intro.json (not written by a pull)")
	assert_string_contains(_err[-1], "\nproject/settings.json (not written by a pull)")
	assert_eq(_err[-1].find("boards/empty.json"), -1, "the release's own file is not lost")
	assert_eq(_game(), before)
	Disk.write_file(GAME.path_join("storycreep.json"), "<<<<<<< HEAD".to_utf8_buffer())
	before = _game()
	assert_eq((await _pull()).code, PullCommand.FAILED)
	assert_string_starts_with(_err[-1], "Nothing was written: res://storycreep/test-game/storycreep.json is not a " +
		"manifest of the Storycreep format, ")
	assert_eq(_game(), before)
	# Every file is the release's, but for its manifest: none is lost.
	Archives.write_game(GAME, files)
	DirAccess.remove_absolute(GAME.path_join("storycreep.json"))
	assert_eq((await _pull()).code, PullCommand.PULLED, _said())
	assert_eq(_game(), _hashes(files))


# A file that cannot be read, as one that another program holds open, refuses
# the pull as such, and not as one changed by hand, as a manifest that is
# none, or as connection settings that are not JSON, which the developer would
# restore, remove, or fix.
func test_a_file_that_cannot_be_read_is_not_called_changed():
	var instance := _instance()
	_connect(instance)
	_export(instance, R140, Archives.release(PROJECT, R140))
	Archives.write_game(GAME, Archives.release_of("texts", PROJECT, R130, "1.3.0"))
	var before := _game()
	for path in [GAME.path_join(HARBOUR), GAME.path_join("storycreep.json"), FILE]:
		if not _unreadable(path, true):
			_unreadable(path, false)
			pass_test("this user reads every file")
			return
		assert_eq((await _pull()).code, PullCommand.FAILED)
		assert_true(_unreadable(path, false), "it can be read again")
		assert_eq(_err[-1], "Nothing was applied: %s could not be read, as when another program holds it open. Fix " %
			path + "that, and apply again.")
		assert_eq(_game(), before)


# Verifies: FR-GODOT-11/AC1
func test_a_release_that_is_not_what_its_manifest_records_writes_nothing():
	var instance := _instance()
	_connect(instance)
	Archives.write_game(GAME, Archives.release(PROJECT, R130, "1.3.0"))
	var before := _game()
	var files := Archives.release(PROJECT, R140)
	var changed := files.duplicate()
	changed[HARBOUR] = Archives.release_of("texts", PROJECT, R140)[HARBOUR]
	for c in [
			[Archives.zip_of(changed), "Release 1.4.0 was not pulled: its file boards/harbour-intro.json is not the " +
				"one that its storycreep.json records, as when a download is damaged. Nothing was written."],
			[Archives.zip_of(Archives.release(PROJECT, R140, "1.5.0")), "The instance answered with release 1.5.0 in " +
				"place of release 1.4.0. Nothing was written."],
			[Archives.zip_of(Archives.release(PROJECT, R130)), "Release 1.4.0 was not kept: its storycreep.json is of " +
				"another snapshot (%s %s). Nothing was written." % [PROJECT, R130]],
			["No zip.".to_utf8_buffer(), "Release 1.4.0 was not kept: the instance did not answer with a zip archive " +
				"that the addon reads. Nothing was written."]]:
		instance.routes["GET %s/%s/export?schema=1" % [SNAPSHOTS, R140]] = {"status": 200,
			"headers": {"Content-Type": "application/zip"}, "body": c[0]}
		assert_eq((await _pull()).code, PullCommand.FAILED)
		assert_eq(_err[-1], c[1])
		assert_eq(_game(), before)
	assert_eq(DirAccess.get_directories_at(DOWNLOADS), PackedStringArray())
	# A file that does not unpack, which Godot prints an error of (test_cache.gd),
	# is damaged too.
	var command = _command()
	command._version = "1.4.0"
	assert_eq(command._fetch_text({"stage": ReviewFetch.KEEP, "r": {"ok": false, "error": Archive.CORRUPT,
		"path": HARBOUR}}), "Release 1.4.0 was not pulled: its file boards/harbour-intro.json is not the one that its " +
		"storycreep.json records, as when a download is damaged. Nothing was written.")


# A release whose files are those that its manifest records, but which Validate
# refuses, as one whose content hash is not that of its files, fails the pull,
# though its files are written, as the dock's pull writes them.
func test_a_release_that_fails_validate_fails_the_pull():
	var instance := _instance()
	_connect(instance)
	_export(instance, R140, Archives.with_manifest(Archives.release(PROJECT, R140), func(manifest: Dictionary):
		manifest.snapshot.contentHash = "sha256:" + "0".repeat(64)))
	assert_eq((await _pull()).code, PullCommand.FAILED)
	assert_string_starts_with(_err[-1], "Validate found 1 problem in res://storycreep/test-game/:\nstorycreep.json: its " +
		"snapshot's contentHash is not that of its files map")


# What the instance refuses fails the pull, with what a CI job does about it,
# and writes nothing. What the instance says of it starts no line of the log,
# and holds no ##, which CI systems read their commands after.
func test_a_refusal_of_the_instance_fails_the_pull():
	var export_path := "GET %s/%s/export?schema=1" % [SNAPSHOTS, R140]
	var list := "GET %s?status=ready&limit=2" % SNAPSHOTS
	var error := func(status: int, code: String, message: String) -> Dictionary:
		return {"status": status, "headers": {"Content-Type": "application/json"}, "body": JSON.stringify({"error":
			{"code": code, "message": message, "details": {}, "request_id": "r1"}})}
	for c in [
			[{list: error.call(401, "unauthenticated", "No.")}, "The instance refused the token in the environment " +
				"variable %s: it is mistyped, revoked, or expired, or its owner left the workspace. " % VARIABLE],
			[{list: error.call(404, "not_found", "No.")}, "There is no project %s that this token can read. " % PROJECT],
			[{list: error.call(500, "internal", "It holds %s." % _mine)}, "The instance answered with an error (500): " +
				"It holds scp_***. Its log records the request as r1."],
			[{list: error.call(500, "internal", "Něco\n::add-mask::a\r\n\u001b[2J###vso[task.complete]\u202e\u200b.")},
				"The instance answered with an error (500): Něco ::add-mask::a [2J# # #vso[task.complete] . Its log "],
			[{list: {"status": 200, "headers": {"Content-Type": "application/json"}, "body": "{}"}}, "The answer of "],
			[{"GET /version": "get-version-newer"}, "Update the Storycreep addon: "],
			[{"GET /version": {"status": 200, "headers": {"Content-Type": "application/json"}, "body": "{}"}},
				"The answer of "],
			[{export_path: "export-release-not-found"}, "The project %s has no release 1.4.0 that " % PROJECT],
			[{export_path: "export-release-schema-unsupported"}, "The instance cannot export release 1.4.0 at version 1 "],
			[{export_path: {"status": 502, "body": "Bad gateway"}}, "http://127.0.0.1:"]]:
		var instance := _instance()
		_connect(instance)
		instance.routes.merge(c[0], true)
		_err = []
		assert_eq((await _pull()).code, PullCommand.FAILED, str(c))
		assert_eq(_err.size(), 2)
		assert_string_starts_with(_err[0], "The connection to 127.0.0.1 is plain HTTP, which is not encrypted: ")
		assert_string_starts_with(_err[-1], c[1])
		assert_eq(_said().find(_mine), -1, "the token is not printed")
		assert_false(DirAccess.dir_exists_absolute(GAME), "nothing was written")


# A release that was downloaded, but could not be written, as on a full disk,
# which Godot prints an error of (test_cache.gd), or where another program
# holds a file of it open, names the folder of the runs' downloads, and not the
# run's own, which the pull removes.
func test_a_download_that_cannot_be_written_names_the_folder():
	var command = _command()
	command._version = "1.4.0"
	command._download = DOWNLOADS.path_join("1-a")
	assert_eq(command._fetch_text({"stage": ReviewFetch.KEEP, "r": {"ok": false, "error": Archive.WRITE_FAILED}}),
			"Release 1.4.0 was downloaded, but could not be written to a folder of its own in %s. Another " %
			ProjectSettings.globalize_path(DOWNLOADS) + "program, as an antivirus, may have held a file of it open for a " +
			"moment: pull again. If that fails too, check that the disk has room, that the folder can be written, and, on " +
			"Windows, that its path is not too long: the path of a file there may be limited to 260 characters. The " +
			"game's files are as they were.")


# A certificate that is not trusted fails the pull, which says that the roots
# are the machine's, and not those of the editor's setting.
func test_a_certificate_that_is_not_trusted_fails_the_pull():
	var command = _command()
	command._instance = {"host": "storycreep.example.com", "url": "https://storycreep.example.com"}
	assert_string_starts_with(command._failure_text({"ok": false, "error": Http.TLS, "call": {}}, 30.0), "The secure " +
		"connection to storycreep.example.com failed: its certificate is not valid for storycreep.example.com, has " +
		"expired, or is not signed by an authority that this machine trusts. The pull does not read the editor's setting")


# Plain HTTP goes to a private address alone, and an instance that is not
# there fails the pull.
func test_an_instance_that_cannot_be_reached_safely_fails_the_pull():
	Disk.write_file(FILE, JSON.stringify({"instanceUrl": "http://192.0.2.1", "projectId": PROJECT}).to_utf8_buffer())
	assert_eq((await _pull()).code, PullCommand.FAILED)
	assert_eq(_err, ["The instance's host, 192.0.2.1, is not on your local network, and plain HTTP would send the " +
		"token to it unencrypted, so the pull did not connect. Use the instance's https:// URL."])
	# An IPv6 address that starts with :: is named as it is.
	Disk.write_file(FILE, JSON.stringify({"instanceUrl": "http://[::ffff:192.0.2.1]", "projectId": PROJECT})
		.to_utf8_buffer())
	_err = []
	assert_eq((await _pull()).code, PullCommand.FAILED)
	assert_string_starts_with(_said(), "The instance's host, ::ffff:c000:201, is not on your local network, ")
	# A port that nothing listens at, whose refusal Godot tells as a connection
	# that failed, that was lost, or, on Windows, that did not end in its time.
	var server := TCPServer.new()
	assert_eq(server.listen(0, "127.0.0.1"), OK)
	var url := "http://127.0.0.1:%d" % server.get_local_port()
	server.stop()
	Disk.write_file(FILE, JSON.stringify({"instanceUrl": url, "projectId": PROJECT}).to_utf8_buffer())
	_err = []
	assert_eq((await _pull(ARGS, func(command): command._http.timeout_seconds = 1.0)).code, PullCommand.FAILED)
	assert_eq(_err.size(), 2)
	assert_string_starts_with(_err[0], "The connection to 127.0.0.1 is plain HTTP, which is not encrypted: ")
	assert_true(_err[1].begins_with("Could not connect to %s. " % url) or _err[1].begins_with("The connection to %s " %
		url + "closed before it answered. ") or _err[1].begins_with("%s did not answer within 1 second. " % url), _err[1])
	assert_false(DirAccess.dir_exists_absolute(GAME), "nothing was written")


# An apply that a stopped pull left is recovered first, and one whose recovery
# cannot end refuses the pull.
func test_a_pull_recovers_the_one_before_it():
	var instance := _instance()
	_connect(instance)
	var before := Archives.release_of("texts", PROJECT, R130, "1.3.0")
	Archives.write_game(GAME, before)
	var files := Archives.release(PROJECT, R140)
	_export(instance, R140, files)
	var stopped := Steps.new()
	stopped.fault = func(_i: int, kind: String, to: String) -> int:
		return Steps.KILL if kind == Steps.MOVE and to == GAME.path_join("storycreep.json") \
				and FileAccess.file_exists(GAME.path_join(".apply/new/storycreep.json")) else OK
	var first = await _pull(ARGS, func(command): command.steps = stopped)
	assert_eq(first.code, PullCommand.FAILED)
	assert_string_starts_with(_err[-1], "Release 1.4.0 was not applied, and undoing what the apply had done stopped " +
		"part of the way.")
	assert_string_ends_with(_err[-1], "\nEvery pull starts with the recovery: run the pull again to retry it.")
	assert_true(DirAccess.dir_exists_absolute(GAME.path_join(".apply")), "the pull stopped as it applied")
	_out = []
	assert_eq((await _pull()).code, PullCommand.PULLED, _said())
	assert_string_starts_with(_out[0], "An apply of release 1.4.0 into res://storycreep/test-game/ that stopped part of " +
		"the way was undone")
	assert_eq(_game(), _hashes(files))
	Disk.write_file(GAME.path_join(".apply/old/boards/empty.json"), "{}".to_utf8_buffer())
	instance.requests.clear()
	assert_eq((await _pull()).code, PullCommand.FAILED)
	assert_string_ends_with(_err[-1], "\nEvery pull starts with the recovery: run the pull again to retry it.")
	assert_eq(instance.requests, [], "nothing was asked of the instance")


# An apply that cannot start leaves the files as they were.
func test_an_apply_that_fails_fails_the_pull():
	var instance := _instance()
	_connect(instance)
	Archives.write_game(GAME, Archives.release_of("texts", PROJECT, R130, "1.3.0"))
	var before := _game()
	_export(instance, R140, Archives.release(PROJECT, R140))
	var full := Steps.new()
	full.fault = func(_i: int, kind: String, _to: String) -> int:
		return ERR_FILE_CANT_WRITE if kind == Steps.WRITE else OK
	assert_eq((await _pull(ARGS, func(command): command.steps = full)).code, PullCommand.FAILED)
	assert_string_starts_with(_err[-1], "Nothing was applied: ")
	assert_eq(_game(), before)


# A file of the game that changes while the pull runs, another apply that starts
# first, and a download that is gone as it is applied, as where an editor or
# another pull works in the same folder, refuse the pull as such, and nothing
# is written.
func test_files_that_change_while_the_pull_runs_refuse_it():
	var instance := _instance()
	_connect(instance)
	_export(instance, R140, Archives.release(PROJECT, R140))
	var changes := Steps.new()
	changes.space = func(_dir: String) -> int:
		Disk.write_file(GAME.path_join(HARBOUR), "{}".to_utf8_buffer())
		return 0
	var another := Steps.new()
	another.fault = func(_i: int, kind: String, to: String) -> int:
		if kind == Steps.MAKE_DIR and to == GAME.path_join(".apply"):
			DirAccess.make_dir_absolute(to)
		return OK
	var gone := Steps.new()
	gone.fault = func(_i: int, kind: String, _to: String) -> int: return ERR_FILE_CANT_READ if kind == Steps.COPY else OK
	for steps in [changes, another, gone]:
		Disk.remove_tree(GAME)
		Archives.write_game(GAME, Archives.release_of("texts", PROJECT, R130, "1.3.0"))
		var want := _game()
		if steps == changes:
			want[HARBOUR] = Disk.hash_of("{}".to_utf8_buffer())
		_err = []
		assert_eq((await _pull(ARGS, func(command): command.steps = steps)).code, PullCommand.FAILED)
		assert_eq(_err[-1], "Nothing was applied: the files in res://storycreep/test-game/, or the download, changed " +
			"while the pull ran, as when an editor or another pull works in the same folder. Pull again once it has ended.")
		assert_eq(_game(), want)


# An apply whose own folder cannot be removed fails the pull, though the
# release's files are written, and the next pull removes it.
func test_an_apply_whose_folder_stays_fails_the_pull():
	var instance := _instance()
	_connect(instance)
	Archives.write_game(GAME, Archives.release_of("texts", PROJECT, R130, "1.3.0"))
	var files := Archives.release(PROJECT, R140)
	_export(instance, R140, files)
	var held := Steps.new()
	held.fault = func(_i: int, kind: String, _to: String) -> int:
		return ERR_FILE_CANT_WRITE if kind == Steps.REMOVE_TREE \
				and FileAccess.file_exists(GAME.path_join(".apply/committed")) else OK
	assert_eq((await _pull(ARGS, func(command): command.steps = held)).code, PullCommand.FAILED)
	assert_string_starts_with(_err[-1], "Release 1.4.0 was applied to res://storycreep/test-game/: ")
	assert_string_contains(_err[-1], "but its working folder, res://storycreep/test-game/.apply/, could not be removed")
	assert_string_ends_with(_err[-1], "\nEvery pull starts with the recovery: run the pull again to retry it.")
	assert_true(DirAccess.dir_exists_absolute(GAME.path_join(".apply")), "the folder stays")
	assert_eq((await _pull()).code, PullCommand.PULLED, _said())
	assert_eq(_game(), _hashes(files))


# The pull removes the downloads of stopped pulls a day after them, and none
# that may still run.
func test_a_pull_leaves_the_downloads_of_others():
	var instance := _instance()
	_connect(instance)
	var files := Archives.release(PROJECT, R140)
	_export(instance, R140, files)
	var now := int(Time.get_unix_time_from_system())
	for name in ["%d-old" % (now - 90000), "%d-running" % (now - 60), "other"]:
		Disk.write_file(DOWNLOADS.path_join(name).path_join("a.json"), "{}".to_utf8_buffer())
	assert_eq((await _pull()).code, PullCommand.PULLED, _said())
	var left := Array(DirAccess.get_directories_at(DOWNLOADS))
	left.sort()
	assert_eq(left, ["%d-running" % (now - 60), "other"])


# A pull that does not end is stopped, which ends its request, and ends once.
func test_a_pull_that_takes_too_long_is_stopped():
	var instance := _instance()
	_connect(instance)
	for route in ["GET %s?status=ready&limit=2" % SNAPSHOTS, "GET %s/%s/export?schema=1" % [SNAPSHOTS, R140]]:
		instance.serve("list-releases")
		instance.routes[route] = FakeInstance.HANG
		instance.requests.clear()
		_err = []
		var codes := []
		var command = _command()
		command.finished.connect(func(code: int): codes.append(code))
		command.run(ARGS)
		var path: String = route.trim_prefix("GET ")
		await wait_until(func(): return instance.requests.any(func(r): return r.path == path), 15, "it asked")
		assert_false(command.done)
		command.expire(Pull.TIME_LIMIT)
		command.expire(Pull.TIME_LIMIT)
		await wait_process_frames(3)
		assert_eq(codes, [PullCommand.FAILED])
		assert_eq(_err[-1], "The pull took longer than 15 minutes, and was stopped.")
		assert_eq(DirAccess.get_directories_at(DOWNLOADS) if DirAccess.dir_exists_absolute(DOWNLOADS) else
			PackedStringArray(), PackedStringArray())
	assert_false(DirAccess.dir_exists_absolute(GAME))


# A pull whose scene tree ends before it fails, and removes its download; one
# that had ended keeps its code.
func test_a_pull_that_is_interrupted_removes_its_download():
	var command = _command()
	command._download = DOWNLOADS.path_join("1-a")
	Disk.write_file(command._download.path_join("a.json"), "{}".to_utf8_buffer())
	command.interrupt()
	assert_true(command.done)
	assert_eq(command.code, PullCommand.FAILED)
	assert_string_starts_with(_said(), "The pull stopped before it ended, ")
	assert_false(DirAccess.dir_exists_absolute(command._download))
	command.code = PullCommand.PULLED
	command.interrupt()
	assert_eq(command.code, PullCommand.PULLED)
	assert_eq(_err.size(), 1)


# An editor older than the addon's range pulls nothing, and a newer one pulls,
# with the notice that it is untested (FR-GODOT-10).
func test_an_older_godot_pulls_nothing():
	var instance := _instance()
	_connect(instance)
	_export(instance, R140, Archives.release(PROJECT, R140))
	assert_eq((await _pull(ARGS, func(command): command.godot = {"major": 4, "minor": 2})).code, PullCommand.FAILED)
	assert_string_starts_with(_err[-1], "Storycreep needs Godot 4.3 or newer")
	assert_eq(instance.requests, [])
	_err = []
	assert_eq((await _pull(ARGS, func(command): command.godot = {"major": 4, "minor": 99})).code, PullCommand.PULLED)
	assert_string_starts_with(_err[0], "Storycreep is tested with Godot 4.3 to ")


# The command, as a CI job runs it, in a checkout that no editor has opened,
# and in a second of the same commit: it exits with 0, both hold the same
# files, the release's, byte for byte, and it left nothing else in either; and
# its exit code says each way that it fails, in a game whose autoload pauses
# the tree, or quits it.
#
# Verifies: FR-GODOT-11/AC1
# Verifies: FR-GODOT-11/AC2
func test_the_command_in_a_process_of_its_own():
	var instance := _instance()
	instance.routes["GET %s?status=ready&limit=200" % SNAPSHOTS] = "list-releases"
	var files := Archives.release(PROJECT, R140)
	_export(instance, R140, files)
	var home := _child_dir()
	Disk.remove_tree(home)
	var trees := []
	for name in ["one", "two"]:
		var checkout := _checkout(name, instance, "get_tree().paused = true")
		var before := _tree(checkout)
		var ran: Dictionary = await _run(checkout, ARGS)
		assert_eq(ran.code, PullCommand.PULLED, ran.said)
		assert_string_contains(ran.said, "1.4.0")
		assert_eq(ran.said.find(_mine), -1, "the token is not printed")
		var after := _tree(checkout)
		var want := before.duplicate()
		for path in files:
			want["storycreep/" + path] = Disk.hash_of(files[path])
		assert_eq(after, want, "the release's files alone are written")
		trees.append(after)
	assert_eq(trees[0], trees[1], "the two checkouts hold the same files")
	assert_eq(instance.authorizations().count("Bearer " + _mine), 4, "the token went with the requests of both, which " +
			"both downloaded the release")
	for path in Disk.files_under(home):
		assert_false(_holds(home.path_join(path), _mine), "%s does not hold the token" % path)
	assert_true(DirAccess.dir_exists_absolute(home.path_join("storycreep/pull")), "the downloads were there")
	assert_false(DirAccess.dir_exists_absolute(home.path_join(SnapshotCache.DIR.trim_prefix("user://"))),
			"the snapshot cache is not used")

	instance.requests.clear()
	var one := ROOT.path_join("one")
	var refused: Dictionary = await _run(one, ["--version=1.3.0", ARGS[1]])
	assert_eq(refused.code, PullCommand.FAILED, "a version that the policy pin does not name: " + refused.said)
	var given: Dictionary = await _run(one, ARGS, ["--token=" + _mine])
	assert_eq(given.code, PullCommand.WRONG_COMMAND, "a token before the --: " + given.said)
	assert_eq(given.said.find(_mine), -1, "the token is not shown")
	assert_eq(instance.requests, [], "neither asked anything of the instance")
	var quits: Dictionary = await _run(_checkout("three", instance, "get_tree().quit(0)"), ARGS)
	assert_eq(quits.code, PullCommand.FAILED, "an autoload that quits is no success: " + quits.said)
	assert_string_contains(quits.said, Messages.new(OS.get_locale()).t("cli.interrupted"))
	assert_eq(quits.said.find("SCRIPT ERROR"), -1, quits.said)
	# A script of the addon that does not load ends the command too, which a CI
	# job waits for, and on macOS with a code that Godot would not give of its
	# own: one that does not parse, one that is not there, and one whose types
	# are wrong.
	var broken := _checkout("four", instance, "pass")
	for change in [["cli/pull_command.gd", "extends"], ["editor/i18n/messages.gd", ""],
			["editor/connection/http.gd", "extends Node\n\n\nfunc a() -> int:\n\treturn \"a\"\n"]]:
		var script := broken.path_join("addons/storycreep").path_join(change[0])
		var whole := FileAccess.get_file_as_bytes(script)
		if change[1] == "":
			DirAccess.remove_absolute(script)
		else:
			Disk.write_file(script, String(change[1]).to_utf8_buffer())
		var stopped: Dictionary = await _run(broken, ARGS)
		assert_eq(stopped.code, PullCommand.FAILED, "%s does not load: %s" % [change[0], stopped.said])
		Disk.write_file(script, whole)
	assert_eq(Pull.FAILED, PullCommand.FAILED)
	# So does one that fails as the command runs, at once, as of an addon that
	# was updated in part, whose fetch names the release that it downloaded
	# otherwise, and the download is removed.
	var parted := _checkout("five", instance, "pass")
	var fetch := parted.path_join("addons/storycreep/editor/pull/review_fetch.gd")
	var other := FileAccess.get_file_as_string(fetch).replace("\"entry\": _entry", "\"found\": _entry")
	assert_string_contains(other, "\"found\": _entry")
	Disk.write_file(fetch, other.to_utf8_buffer())
	instance.requests.clear()
	var fails: Dictionary = await _run(parted, ARGS)
	assert_eq(fails.code, PullCommand.FAILED, fails.said)
	assert_string_contains(fails.said, "SCRIPT ERROR")
	assert_true(fails.ended, "it ends once the script fails")
	assert_eq(instance.requests.size(), 3, "it had downloaded the release")
	assert_eq(DirAccess.get_directories_at(home.path_join("storycreep/pull")), PackedStringArray(), "which is removed")
	Disk.remove_tree(home)


# _instance returns a test instance over plain HTTP that serves the fixtures'
# releases, two of a page, and /version of version 1 alone.
func _instance() -> Node:
	var instance := FakeInstance.new()
	add_child_autofree(instance)
	assert_ne(instance.listen(), 0, "the instance listens")
	for fixture in ["list-releases", "list-releases-older"]:
		instance.serve(fixture)
	return instance


static func _export(instance: Node, snapshot_id: String, files: Dictionary) -> void:
	instance.routes["GET %s/%s/export?schema=1" % [SNAPSHOTS, snapshot_id]] = {"status": 200,
		"headers": {"Content-Type": "application/zip"}, "body": Archives.zip_of(files)}


# _connect writes the connection settings of the project of the fixtures on
# instance, with the keys of other.
func _connect(instance: Node, other: Dictionary = {}) -> void:
	var settings := {"instanceUrl": instance.url(), "projectId": PROJECT}
	settings.merge(other)
	Disk.write_file(FILE, JSON.stringify(settings).to_utf8_buffer())


# _command returns a pull of the test's game, whose lines the test keeps.
func _command():
	var http := Http.new()
	add_child_autofree(http)
	http.timeout_seconds = 10.0
	var command = PullCommand.new(http, _messages)
	command.dir = GAME
	command.connection_path = FILE
	command.presets_path = "res://storycreep/none.cfg"
	command.downloads = DOWNLOADS
	command.index_path = INDEX
	command.godot = SUPPORTED
	command.page_size = 2
	command.print_line = func(line: String) -> void: _out.append(line)
	command.print_error = func(line: String) -> void: _err.append(line)
	return command


# _pull runs a pull of args, as change changes it first, and returns it once
# it has ended.
func _pull(args: Array = ARGS, change: Callable = Callable()):
	var command = _command()
	if change.is_valid():
		change.call(command)
	command.run(PackedStringArray(args))
	await wait_until(func(): return command.done, 30, "the pull ends")
	return command


func _said() -> String:
	return "\n".join(PackedStringArray(_err))


static func _lists(instance: Node) -> int:
	return instance.requests.filter(func(r): return String(r.path).begins_with(SNAPSHOTS + "?")).size()


static func _game() -> Dictionary:
	return _tree(GAME)


# _tree returns the hash of each file in dir, by its path from it.
static func _tree(dir: String) -> Dictionary:
	var out := {}
	for path in Disk.files_under(dir):
		out[path] = Disk.hash_of_file(dir.path_join(path))
	return out


static func _hashes(files: Dictionary) -> Dictionary:
	var out := {}
	for path in files:
		out[path] = Disk.hash_of(files[path])
	return out


# _holds reports whether the file at path holds text, of ASCII, wherever in
# its bytes: as text, they would end at the first that is 0.
static func _holds(path: String, text: String) -> bool:
	return FileAccess.get_file_as_bytes(path).hex_encode().find(text.to_ascii_buffer().hex_encode()) >= 0


# _child_dir returns the user:// folder of the project that the command's own
# process runs in: one beside this project's, whose name is this project's
# with more after it, so that a copy of the project of another name, as of a
# second run of the suite at once, has another.
static func _child_dir() -> String:
	return OS.get_user_data_dir() + " headless pull test"


# _checkout makes the checkout name of a game, which pins release 1.4.0 of the
# project of the fixtures on instance, and whose autoload runs line as the
# game starts, and returns its folder.
func _checkout(name: String, instance: Node, line: String) -> String:
	var checkout := ROOT.path_join(name)
	for path in Disk.files_under("res://addons/storycreep"):
		Disk.copy_file("res://addons/storycreep".path_join(path), checkout.path_join("addons/storycreep").path_join(path))
	Disk.write_file(checkout.path_join("project.godot"), ("config_version=5\n\n[application]\n\nconfig/name=\"%s\"\n\n" %
		_child_dir().get_file() + "[autoload]\n\nGame=\"*res://game.gd\"\n").to_utf8_buffer())
	Disk.write_file(checkout.path_join("game.gd"), ("extends Node\n\n\nfunc _ready() -> void:\n\t%s\n" % line)
		.to_utf8_buffer())
	Disk.write_file(checkout.path_join("storycreep/connection.json"), JSON.stringify({"instanceUrl": instance.url(),
		"projectId": PROJECT, "pinnedVersion": "1.4.0"}).to_utf8_buffer())
	return checkout


# _run runs the command in checkout with args, and with before, arguments
# before its --, while the test's instance, a node of this process, goes on
# answering, and returns its exit code, what it printed, and whether it ended:
# one that has not after a minute is killed, so that it fails its test, and
# does not hold the others. What it prints is read from its log. On Linux and
# macOS, it would write to this process's output too, in which CI looks for
# the errors of scripts, and some runs have one on purpose: a shell starts it
# there without an output, and gives it its own process ID.
func _run(checkout: String, args: Array, before: Array = []) -> Dictionary:
	var log_file := ProjectSettings.globalize_path(ROOT.path_join("run.log"))
	if FileAccess.file_exists(log_file):
		DirAccess.remove_absolute(log_file)
	var path := OS.get_executable_path()
	var all := ["--headless", "--log-file", log_file, "--path", ProjectSettings.globalize_path(checkout), "--script",
		"addons/storycreep/cli/pull.gd"] + before + ["--"] + args
	if OS.get_name() != "Windows":
		all = ["-c", "exec \"$0\" \"$@\" > /dev/null 2>&1", path] + all
		path = "/bin/sh"
	var pid := OS.create_process(path, PackedStringArray(all))
	assert_gt(pid, 0, "the command starts")
	await wait_until(func(): return not OS.is_process_running(pid), 60, "the command ends")
	var ended := not OS.is_process_running(pid)
	if not ended:
		OS.kill(pid)
	var code := OS.get_process_exit_code(pid) if ended else -1
	# Before 4.5, Godot on Linux and macOS may return the status that the system
	# gives of a process that ended, which holds its exit code times 256.
	if code > 255:
		code = code >> 8
	return {"code": code, "ended": ended,
		"said": FileAccess.get_file_as_string(log_file)}


# _unreadable has the file at path refuse to be read, where on is set, or be
# read again, and returns whether it is so, as test_apply.gd's does.
static func _unreadable(path: String, on: bool) -> bool:
	var full := ProjectSettings.globalize_path(path)
	if OS.get_name() == "Windows":
		OS.execute("icacls", [full, "/deny", "*S-1-1-0:(RD)"] if on else [full, "/remove:d", "*S-1-1-0"])
	else:
		FileAccess.set_unix_permissions(full, 0 if on else FileAccess.UNIX_READ_OWNER | FileAccess.UNIX_WRITE_OWNER
				| FileAccess.UNIX_READ_GROUP | FileAccess.UNIX_READ_OTHER)
	return (FileAccess.open(path, FileAccess.READ) == null) == on
