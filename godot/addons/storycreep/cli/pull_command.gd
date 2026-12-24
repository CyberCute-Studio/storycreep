extends RefCounted

## What the headless pull does (PRD FR-GODOT-11, pull.gd): it pulls the
## release of the connection's project whose version it is given, through the
## code of the dock's own pull, whose guarantees it keeps, and asks nothing.
## Its steps, each of which ends it where it fails, are these:
##
## 1. The arguments (arguments): --version, the release's version, and
##    --token-env, the name of the environment variable that holds the API
##    token, both of them needed, and no other. The token is read from there
##    alone (AC2): an argument that holds what is shaped as one is refused,
##    before the -- too, since every user of the machine can list the
##    arguments of its processes. It is kept in memory, and is neither written
##    nor printed.
## 2. The connection, of res://storycreep/connection.json, as the dock's
##    Connection tab writes it, and its policy pin, pinnedVersion (§7.6),
##    which must be the release's version where the file has one.
## 3. The recovery of an apply that did not end (editor/pull/recovery.gd), as
##    the plugin runs it at its start, as of a pull that a CI job was stopped
##    in, where the next runs in the same checkout.
## 4. The release's ID, which the project's releases name by its version: the
##    API lists them, and looks none up by its version, so the list is read
##    from the newest as far as it.
## 5. The download (editor/pull/review_fetch.gd): the version of the published
##    format is negotiated, and the archive passes every check of a pull's,
##    the hash of each of its files among them (AC1). It goes into a directory
##    of the run's own, in DOWNLOADS, and not into the snapshot cache, so that
##    what a pull does is the same whatever the machine pulled before, and a
##    developer's cache keeps what it holds. The directory is removed at the
##    end.
## 6. The game's files (editor/pull/local_files.gd): one that was changed by
##    hand, or that no pull wrote, and that the apply would write over or
##    remove, refuses the pull, which names each, since nobody is there to
##    confirm it (FR-SYNC-04 AC2). One that holds what the release writes there
##    already is no such file, and one that is missing is written again. One
##    that cannot be read, as one that another program holds open, refuses the
##    pull as one that cannot be read, and not as one that was changed.
## 7. The apply (editor/pull/apply.gd), all or nothing, which checks the files
##    of step 6 again as it starts, and leaves the files as they were where it
##    fails. Files that are the release's already are not written.
## 8. Validate (editor/validate/validate.gd), of the files that the game then
##    holds: their hashes, their schemas, and the policy pin.
##
## Nothing is tried again: a CI job runs the pull again. It talks to the
## instance as the dock does: plain HTTP goes to a private address alone, and
## the developer's opt-in to any other is not read, which is in the settings of
## their editor.
##
## What it does goes to print_line, a line at a time, and what went wrong to
## print_error, in the language of the machine. A CI system may read commands
## in what a job prints, so nothing that the instance or the command line says
## is printed as one (_print, _words).
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const ApiClient := preload("../editor/connection/api_client.gd")
const ConnectionSettings := preload("../editor/connection/connection_settings.gd")
const DeveloperSettings := preload("../editor/connection/developer_settings.gd")
const Failures := preload("../editor/connection/failures.gd")
const GodotSupport := preload("../editor/godot_support.gd")
const Apply := preload("../editor/pull/apply.gd")
const Archive := preload("../editor/pull/archive.gd")
const Confirmation := preload("../editor/pull/confirmation.gd")
const Disk := preload("../editor/pull/disk.gd")
const FetchText := preload("../editor/pull/fetch_text.gd")
const LocalFiles := preload("../editor/pull/local_files.gd")
const Negotiation := preload("../editor/pull/negotiation.gd")
const PathRules := preload("../editor/pull/path_rules.gd")
const Recovery := preload("../editor/pull/recovery.gd")
const ReviewFetch := preload("../editor/pull/review_fetch.gd")
const SnapshotCache := preload("../editor/pull/snapshot_cache.gd")
const VersionIndex := preload("../editor/pull/version_index.gd")
const Pages := preload("../editor/releases/pages.gd")
const ExportPresets := preload("../editor/validate/export_presets.gd")
const Validate := preload("../editor/validate/validate.gd")
const SchemaVersions := preload("../runtime/schema_versions.gd")

## Emitted once the pull ends, with its exit code.
signal finished(code: int)

## The exit codes: the game's files are the release's, and pass Validate; the
## pull failed, or was refused, which is after the release's files were written
## where Validate refuses them, or the apply's folder cannot be removed; or its
## command is wrong, as an argument that it does not have, or an environment
## variable that holds no API token, and it did nothing.
const PULLED := 0
const FAILED := 1
const WRONG_COMMAND := 2

## The arguments, each written --name=value.
const VERSION := "--version"
const TOKEN_ENV := "--token-env"
## What an environment variable's name is, as a shell sets one.
const VARIABLE_PATTERN := "^[A-Za-z_][A-Za-z0-9_]*\\z"
## A whole API token, as DeveloperSettings.TOKEN_PATTERN is one, and no longer
## word, anywhere in an argument: a variable's name, and a path before the --,
## may hold what ConnectionSettings.has_token takes for part of one.
const WHOLE_TOKEN := "scp_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])"
## The characters that end a line, that a terminal reads as a command, or that
## are not seen, or change the order of those that are: those of Unicode's
## categories of controls, formats, and separators of lines and paragraphs; and
## the first character of what a CI system reads as the start of one: of the ::
## that starts a line, after blanks or none, in GitHub Actions, as
## ::add-mask::, and of the ## anywhere in one in Azure Pipelines and TeamCity,
## as ##vso[…].
const CONTROL_PATTERN := "[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+"
const COMMAND_PATTERN := "(?m)(^\\s*:(?=:)|#(?=#))"

## The problems of the arguments: one holds what is shaped as an API token;
## one is none of the pull's; one is given twice; one is missing, or has no
## value; or --token-env's is not the name of an environment variable.
const TOKEN_GIVEN := "token_given"
const UNKNOWN := "unknown"
const REPEATED := "repeated"
const MISSING := "missing"
const NOT_VARIABLE := "not_variable"

## The failure of a project that the token does not read.
const PROJECT_NOT_FOUND := "project_not_found"

## The directory of the runs' downloads, and how old one is, in seconds, once
## another run removes it, as of a run that was stopped: a day.
const DOWNLOADS := "user://storycreep/pull"
const STALE_DOWNLOAD := 86400.0
## The most pages of releases that the pull reads to find its own: of 200
## each, more than a project has.
const MAX_PAGES := 1000

## The game's files, its connection settings, its export presets, the
## directory of the downloads, and the index of the releases applied, which a
## test gives others of; the versions of the published format that the addon
## reads; the version of Godot; how many releases a page of the list has; and
## the steps of the apply and of its recovery (editor/pull/steps.gd), or null
## for new ones.
var dir := "res://storycreep"
var connection_path := ConnectionSettings.PATH
var presets_path := ExportPresets.PATH
var downloads := DOWNLOADS
var index_path := VersionIndex.PATH
var versions = SchemaVersions.new()
var godot: Dictionary = Engine.get_version_info()
var page_size := 200
var steps = null
## Print a line of what the pull does, and of what went wrong.
var print_line: Callable = func(line: String) -> void: print(line)
var print_error: Callable = func(line: String) -> void: printerr(line)

## Whether the pull has ended, and its exit code once it has.
var done := false
var code := FAILED

var _http
var _messages
var _instance := {}
var _project := ""
var _version := ""
var _variable := ""
var _token := ""
var _download := ""
var _pages = null
var _fetch = null


## Makes the pull whose requests go through http, a node of the HTTP layer
## (http.gd), and whose texts are of messages.
func _init(http, messages) -> void:
	_http = http
	_messages = messages


## Reads args, the arguments of the command after its --, and returns {"ok":
## true, "version", "variable": the name of the environment variable}, or
## {"ok": false, "error": a problem above, "argument": the argument that it is
## of, without its value, which is = for one that starts with it, or ""}.
## engine_args are those before the --, which are Godot's, and of which only a
## token is a problem.
static func arguments(args: PackedStringArray, engine_args: PackedStringArray = PackedStringArray()) -> Dictionary:
	var whole := RegEx.create_from_string(WHOLE_TOKEN)
	for arg in engine_args + args:
		if whole.search(arg) != null:
			return {"ok": false, "error": TOKEN_GIVEN, "argument": ""}
	for arg in args:
		if not arg.begins_with(TOKEN_ENV + "=") and ConnectionSettings.has_token(arg):
			return {"ok": false, "error": TOKEN_GIVEN, "argument": ""}
	var values := {}
	for arg in args:
		var name: String = arg.get_slice("=", 0)
		if not name in [VERSION, TOKEN_ENV]:
			return {"ok": false, "error": UNKNOWN, "argument": name if name != "" else arg.left(1)}
		if values.has(name):
			return {"ok": false, "error": REPEATED, "argument": name}
		values[name] = arg.substr(name.length() + 1)
	for name in [VERSION, TOKEN_ENV]:
		if values.get(name, "") == "":
			return {"ok": false, "error": MISSING, "argument": name}
	if RegEx.create_from_string(VARIABLE_PATTERN).search(values[TOKEN_ENV]) == null:
		return {"ok": false, "error": NOT_VARIABLE, "argument": TOKEN_ENV}
	return {"ok": true, "version": values[VERSION], "variable": values[TOKEN_ENV]}


## Runs the pull of args, the arguments of the command after its --, and
## engine_args, those before it, and then emits finished with its exit code,
## which code holds.
func run(args: PackedStringArray, engine_args: PackedStringArray = PackedStringArray()) -> void:
	var given := arguments(args, engine_args)
	if not given.ok:
		_fail(_argument_text(given), WRONG_COMMAND)
		return
	_version = given.version
	_variable = given.variable
	var support := GodotSupport.status_of(godot)
	var notice := GodotSupport.notice(support, godot, _messages)
	if not GodotSupport.network_allowed(support):
		_fail(notice)
		return
	if notice != "":
		_print(print_error, notice)
	if not _read_connection() or not _read_token() or not _recover():
		return
	_print(print_line, _messages.t("cli.pulling", {"version": PathRules.shown(_version), "project": _project,
		"url": _instance.url}))
	var settings := DeveloperSettings.new()
	settings.set_token(_instance.origin, _project, _token)
	var client := ApiClient.new(_http, settings, _instance, _project,
			GodotSupport.user_agent(get_script().resource_path.get_base_dir().get_base_dir(), godot), _messages.locale)
	var snapshot: String = await _find(client)
	if snapshot == "":
		return
	var entry: Dictionary = await _fetch_release(client, snapshot)
	if entry.is_empty() or not _apply(entry):
		return
	_validate()


## Ends the pull, unless it has ended, as one that took longer than seconds.
func expire(seconds: float) -> void:
	_stop(_messages.t("cli.timed_out", {"minutes": int(seconds / 60.0)}))


## Ends the pull, unless it has ended, as one whose scene tree ends before it,
## as where an autoload quits it, or a script of the pull failed.
func interrupt() -> void:
	_stop(_messages.t("cli.interrupted"))


# _stop ends the pull, unless it has ended, for the reason text, and the
# request that it waits for.
func _stop(text: String) -> void:
	if done:
		return
	_fail(text)
	if _pages != null:
		_pages.cancel()
	if _fetch != null:
		_fetch.cancel()


# _read_connection reads the instance, the project, and the policy pin, and
# reports whether the pull goes on.
func _read_connection() -> bool:
	if not _readable(connection_path):
		return false
	var settings := ConnectionSettings.new()
	var read := settings.read(connection_path)
	if read.error != "":
		return _fail_connection(ConnectionSettings.file_problem(_messages, read, connection_path))
	if settings.instance_url == "":
		return _fail(_messages.t("cli.connection.missing", {"path": connection_path, "key": "instanceUrl"}))
	_instance = ConnectionSettings.instance_of(settings.instance_url)
	if _instance.error != "":
		return _fail_connection(ConnectionSettings.url_problem(_messages, _instance.error))
	# As in the Connection tab, the URL may be that of the project's page.
	var project: String = settings.project_id if settings.project_id != "" else _instance.project_id
	if project == "":
		return _fail(_messages.t("cli.connection.missing", {"path": connection_path, "key": "projectId"}))
	_project = ConnectionSettings.id_of(project, "prj")
	if _project == "":
		return _fail_connection(_messages.t("connection.project.invalid"))
	var pin := ConnectionSettings.policy_pin_of(connection_path)
	if pin.pinned and pin.version != _version:
		return _fail(_messages.t("cli.pin", {"path": connection_path, "version": PathRules.shown(_version),
			"pinned": PathRules.shown(pin.version), "valid": "yes" if pin.valid else "no"}))
	return true


# _fail_connection ends the pull for the problem text of the connection's
# settings, which is worded as the dock shows it, beside their fields, and
# says where they are, and returns false.
func _fail_connection(text: String) -> bool:
	return _fail(text + "\n" + _messages.t("cli.connection.fix", {"path": connection_path}))


# _readable reports whether the file at path can be read, or is not there, and
# ends the pull for one that cannot, as one that another program holds open,
# which what reads it takes for one that is not there, or that holds nothing.
func _readable(path: String) -> bool:
	if not Disk.file_exists(path) or Disk.hash_of_file(path) != "":
		return true
	return _fail(Apply.text(_messages, {"ok": false, "error": Apply.UNREADABLE, "path": path.get_file()}, _version,
			path.get_base_dir(), index_path))


# _read_token reads the token from its environment variable, and reports
# whether it is one.
func _read_token() -> bool:
	# A secret that a file or a pipe gave the variable may end with a newline.
	var token := OS.get_environment(_variable).strip_edges()
	if not DeveloperSettings.valid_token(token):
		# A name shaped as a token that was cut, and that no variable has, is
		# taken for one, and not shown.
		if token == "" and ConnectionSettings.has_token(_variable):
			return _fail(_argument_text({"error": TOKEN_GIVEN, "argument": ""}), WRONG_COMMAND)
		return _fail(_messages.t("cli.token", {"variable": _variable, "set": "no" if token == "" else "yes"}),
				WRONG_COMMAND)
	_token = token
	return true


# _recover recovers an apply that did not end, and reports whether none is
# left.
func _recover() -> bool:
	var recovered := Recovery.run(dir, steps, index_path)
	var text := Recovery.text(_messages, recovered, dir, index_path)
	if Recovery.pending(recovered):
		return _fail(text + "\n" + _messages.t("cli.recovery"))
	if text != "":
		_print(print_line, text)
	return true


# _find returns the ID of the release of the pull's version, or "" once the
# pull has ended without it.
func _find(client) -> String:
	# No release's version holds another character than printable ASCII, so one
	# that does is not looked for, and what names the release that was found
	# prints its version as it is.
	if PathRules.shown(_version) != _version:
		_fail(_not_found_text())
		return ""
	_pages = Pages.new(client, "/api/v1/projects/%s/snapshots" % _project, [["status", "ready"], ["limit", page_size]],
			Pages.RELEASES, true, PROJECT_NOT_FOUND)
	_pages.max_pages = MAX_PAGES
	_pages.until = _is_wanted
	# Its run, and not its signal, which an error in it would never emit.
	await _pages.run()
	if done:
		return ""
	var read: Dictionary = _pages.result
	# Plain HTTP that connected, or tried to, which the call of a failure says,
	# went to a private address: any other is refused before it connects.
	var plain: bool = _instance.scheme == "http" if read.ok else read.get("call", {}).has("plain")
	if plain:
		_print(print_error, _messages.t("connection.warning.plain_private", {"host": _instance.host}))
	if not read.ok:
		_fail(_failure_text(read, _http.timeout_seconds))
		return ""
	var found: Array = read.items.filter(_is_wanted)
	if found.is_empty():
		_fail(_not_found_text())
		return ""
	return found[0].id


func _is_wanted(release: Dictionary) -> bool:
	return release.version == _version and release.project_id == _project


# _fetch_release downloads the release snapshot, checks it, and returns its
# entry in the run's own cache, or {} once the pull has ended without it.
func _fetch_release(client, snapshot: String) -> Dictionary:
	_remove_stale()
	_download = downloads.path_join("%d-%s" % [int(Time.get_unix_time_from_system()),
		Crypto.new().generate_random_bytes(6).hex_encode()])
	_fetch = ReviewFetch.new(client, SnapshotCache.new(_download), versions, Callable(), 1)
	_fetch.start({"kind": ReviewFetch.KIND_RELEASE, "project_id": _project, "snapshot_id": snapshot}, "")
	var fetched: Dictionary = await _fetch.finished
	if not fetched.ok:
		_fail(_fetch_text(fetched))
		return {}
	var entry: Dictionary = fetched.entry
	if entry.manifest.version != _version:
		_fail(_messages.t("cli.other_version", {"version": PathRules.shown(_version),
			"other": PathRules.shown(entry.manifest.version)}))
		return {}
	return entry


# _apply applies the release that entry holds, and reports whether the game's
# files are then its files, with nothing of the apply left.
func _apply(entry: Dictionary) -> bool:
	var manifest_path := dir.path_join(PathRules.MANIFEST)
	var files: Dictionary = entry.manifest.files
	if not _readable(manifest_path):
		return false
	var local := LocalFiles.check(manifest_path, files.keys())
	if local.manifest == LocalFiles.INVALID:
		return _fail(_messages.t("cli.manifest", {"dir": dir + "/"}))
	# A file without a hash is missing, which the apply writes again, or cannot
	# be read, for which the apply refuses, and names it, before it writes.
	var lost := PackedStringArray()
	for file in local.files:
		if file.hash != "" and file.hash != files.get(file.path, ""):
			lost.append(_messages.t("pull.local.file", {"path": file.path, "kind": file.kind}))
	if not lost.is_empty():
		return _fail(_messages.t("cli.local", {"count": lost.size(), "dir": dir + "/"}) + "\n" + "\n".join(lost))
	# --version names the release, and no file is lost: that is what a
	# developer confirms in the dock. The apply checks as it starts that the
	# files are still as they were found.
	var confirmation := Confirmation.new({"project_id": _project, "snapshot_id": entry.manifest.snapshot_id,
		"version": _version, "paths": files.keys()}, local, true)
	confirmation.backup = false
	confirmation.confirm()
	var applied := Apply.run(dir, entry, steps, index_path,
			func() -> Dictionary: return confirmation.prepare(manifest_path))
	if not applied.ok:
		return _fail(_apply_text(applied))
	var text := Apply.text(_messages, applied, _version, dir, index_path)
	if not applied.cleanup.is_empty():
		return _fail(text + "\n" + _messages.t("cli.recovery"))
	_print(print_line, text)
	return true


# _validate ends the pull by whether the game's files pass Validate.
func _validate() -> void:
	var checked := Validate.run(dir, versions, presets_path, "res://storycreep", Callable(), connection_path)
	var text := Validate.text(_messages, checked, dir)
	if not checked.ok:
		_fail(text)
		return
	_print(print_line, text)
	_finish(PULLED)


# _argument_text returns the text of given, a problem of the arguments, as
# arguments returns one: an argument that is empty, as a shell gives of a
# quoted variable that is not set, or blank, is shown in quotes.
func _argument_text(given: Dictionary) -> String:
	var argument := PathRules.shown(String(given.argument))
	var problem: String = _messages.t("cli.argument", {"problem": String(given.error),
		"argument": argument if argument.strip_edges() != "" else "\"%s\"" % argument})
	return problem + "\n" + _messages.t("cli.usage")


func _fetch_text(fetched: Dictionary) -> String:
	var r: Dictionary = fetched.r
	match String(fetched.stage):
		ReviewFetch.NEGOTIATE:
			if String(r.get("error", "")) == Negotiation.NO_COMMON:
				return Negotiation.text(_messages, r)
			return _failure_text(Failures.of(r, Failures.NOT_STORYCREEP), _http.timeout_seconds)
		ReviewFetch.KEEP:
			if String(r.error) in [Archive.HASH, Archive.CORRUPT]:
				return _messages.t("cli.damaged", {"version": _version,
					"path": PathRules.shown(String(r.get("path", "")))})
			if String(r.error) == Archive.WRITE_FAILED:
				# The run's own directory is removed as the pull ends, so the one
				# that holds every run's is named. On Windows, the write fails
				# where another program holds a file of it open for a moment too,
				# since the cache's last step, a rename, is then refused.
				return _messages.t("cli.download", {"version": _version,
					"dir": ProjectSettings.globalize_path(downloads)})
			return FetchText.archive(_messages, r, _version, _download)
	var failure := Failures.of(r, FetchText.RELEASE_NOT_FOUND)
	if failure.error == FetchText.RELEASE_NOT_FOUND:
		return _not_found_text()
	var refused := FetchText.refusal(_messages, r, _version, int(fetched.schema))
	return refused if refused != "" else _failure_text(failure, FetchText.EXPORT_SECONDS)


func _not_found_text() -> String:
	return _messages.t("cli.not_found", {"version": PathRules.shown(_version), "project": _project})


# _failure_text returns the text of a failure of a call, as Failures.of
# returns one, whose request had seconds to answer: what a developer does
# about some of them in the dock, a CI job's settings do here.
func _failure_text(failure: Dictionary, seconds: float) -> String:
	for said in [failure, failure.get("call", {})]:
		for key in ["message", "request_id", "location", "code", "scope"]:
			if said.has(key):
				said[key] = _words(str(said[key]))
	match String(failure.error):
		"insecure":
			return _messages.t("cli.insecure", {"host": _instance.host})
		"tls":
			return _messages.t("cli.tls", {"host": _instance.host})
		Failures.UNAUTHENTICATED:
			return _messages.t("cli.unauthenticated", {"variable": _variable})
		PROJECT_NOT_FOUND:
			return _messages.t("connection.error.project_not_found", {"project": _project})
	return Failures.text(_messages, failure, _instance, seconds, Failures.IN_OTHER_TAB)


func _apply_text(applied: Dictionary) -> String:
	match String(applied.error):
		Confirmation.CHANGED, Apply.IN_PROGRESS, Apply.TARGET_CHANGED:
			return _messages.t("cli.changed", {"dir": dir + "/"})
	var text := Apply.text(_messages, applied, _version, dir, index_path)
	return text + "\n" + _messages.t("cli.recovery") if applied.error == Apply.INCOMPLETE else text


# _remove_stale removes the downloads of runs that were stopped, by the time
# that starts their names.
func _remove_stale() -> void:
	if not DirAccess.dir_exists_absolute(downloads):
		return
	for name in DirAccess.get_directories_at(downloads):
		var at: String = name.get_slice("-", 0)
		if at.is_valid_int() and at.to_int() < Time.get_unix_time_from_system() - STALE_DOWNLOAD:
			Disk.remove_tree(downloads.path_join(name))


# _words returns text, which the instance wrote, in one line, without the
# characters of CONTROL_PATTERN, so that none of it starts a line of its own,
# or is hidden. It is not cut, since a cut could leave part of a token that
# _print then does not take out.
static func _words(text: String) -> String:
	return RegEx.create_from_string(CONTROL_PATTERN).sub(text, " ", true)


# _print prints text with to, without the token, which an instance could write
# in the message of an error, and with a space in what a CI system would read as
# the start of a command, which no text of the addon's own has: in an argument,
# a file's name, or what the instance says.
func _print(to: Callable, text: String) -> void:
	var shown := text.replace(_token, "scp_***") if _token != "" else text
	to.call(RegEx.create_from_string(COMMAND_PATTERN).sub(shown, "$1 ", true))


# _fail ends the pull with exit_code, for the reason text, and returns false.
func _fail(text: String, exit_code: int = FAILED) -> bool:
	if not done:
		_print(print_error, text)
		_finish(exit_code)
	return false


func _finish(exit_code: int) -> void:
	done = true
	code = exit_code
	if _download != "":
		Disk.remove_tree(_download)
	finished.emit(exit_code)
