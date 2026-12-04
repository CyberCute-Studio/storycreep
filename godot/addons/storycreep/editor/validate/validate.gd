@tool
extends RefCounted

## Validate (PRD FR-GODOT-04, §6.4, §7.5, §7.9): whether the game's files in
## res://storycreep/ are a snapshot that the addon reads whole, as the
## manifest, storycreep.json, records it, and whether the game's export
## presets keep them in the game that they export. It changes nothing.
##
## Its errors, which fail it, are these, and no other:
##
## - IN_PROGRESS: res://storycreep/.apply/ is there, of an apply that has
##   not ended, as one that waits for its recovery (§7.5), which the dock
##   shows, or one that another editor runs; it checks nothing else of the
##   files, which such an apply left part of the way;
## - UNREADABLE: storycreep.json, or a file of its files map, is there but
##   cannot be read, as one that another program holds locked;
## - SCHEMA_INVALID: storycreep.json, or a JSON file of its files map, is not
##   JSON as every file of the format is (§6.4): UTF-8 without a byte order
##   mark, that Godot's JSON reads, which refuses an escape of a lone
##   surrogate, and nests 1,024 levels at most, without null, and without a
##   number written with an exponent beyond ±999; or its JSON Schema, of the
##   manifest's version, refuses it, as one of another version than the
##   manifest's (runtime/json_schema.gd); or storycreep.json is not one that
##   a pull reads (pull/manifest.gd);
## - SCHEMA_UNSUPPORTED: the manifest's schemaVersion is not one that the
##   addon reads (runtime/schema_versions.gd), which leaves its files' JSON
##   unchecked;
## - AST_UNSUPPORTED: the manifest's astVersion is newer than the addon's
##   language (runtime/builtins.gd);
## - UNKNOWN_CONSTRUCT: a value of kind, type, or op that the format does not
##   have, or an AST's call of a function that the language does not have;
## - BAD_PATH: a path of the files map that the path rules refuse, as a
##   board's slug that Windows reserves (pull/path_rules.gd);
## - NOT_FILE: a link, or a folder, at a path of the files map, or a link at
##   a folder above it;
## - MISSING: a file of the files map is not there;
## - HASH_MISMATCH: a file's bytes are not of the hash that the files map
##   records, as one changed by hand, or cut short (AC1);
## - CONTENT_HASH: the snapshot's contentHash is not that of its files map
##   (§7.3), as of a files map changed by hand;
## - UNRESOLVED, DISAGREES: a check across the files that fails, as
##   references.gd lists them, of a snapshot whose every file passed the
##   checks above;
## - POLICY_PIN: the connection settings' file, connection.json, pins a
##   release by its version, pinnedVersion (§7.6), and the files are not that
##   release: another release, the working draft, which no policy pin passes
##   (§7.8), or none, before the first pull; or its pinnedVersion is not a
##   version, a string that is not empty; or the file names pinnedVersion but
##   cannot be read as JSON, as one that a merge left conflict markers in,
##   whose pin cannot be checked (ConnectionSettings.policy_pin_of). A
##   manifest that cannot be read as one is checked against no pin, as its
##   other errors fail it.
##
## A file of the files map is checked as far as its first problem, whose
## JSON is read only once its hash is the one recorded. Its warnings, which
## fail nothing, are UNMANAGED, a file in res://storycreep/ that the files
## map does not list, but storycreep.json, connection.json, a file or folder
## whose name starts with a dot, as .apply/, and the .import file that Godot
## writes beside a file of the map, which an apply never touches (§7.5); and
## EXPORT_EXCLUDED, an export preset that would leave out a JSON file of the
## snapshot, once for each cause, and each exclude filter's pattern, that
## leaves files out (export_presets.gd, AC2), or PRESETS_UNREADABLE, a
## presets file that cannot be read.
##
## run reads files and computes alone, and touches no node, so that
## validate_job.gd runs it on a thread of its own: a large project's files
## take seconds to check.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const SchemaVersions := preload("../../runtime/schema_versions.gd")
const JsonSchema := preload("../../runtime/json_schema.gd")
const Builtins := preload("../../runtime/builtins.gd")
const Manifest := preload("../pull/manifest.gd")
const PathRules := preload("../pull/path_rules.gd")
const Disk := preload("../pull/disk.gd")
const Recovery := preload("../pull/recovery.gd")
const ConnectionSettings := preload("../connection/connection_settings.gd")
const References := preload("references.gd")
const ExportPresets := preload("export_presets.gd")

## The errors.
const IN_PROGRESS := "in_progress"
const UNREADABLE := "unreadable"
const SCHEMA_INVALID := "schema_invalid"
const SCHEMA_UNSUPPORTED := "schema_unsupported"
const AST_UNSUPPORTED := "ast_unsupported"
const UNKNOWN_CONSTRUCT := "unknown_construct"
const BAD_PATH := "bad_path"
const NOT_FILE := "not_file"
const MISSING := "missing"
const HASH_MISMATCH := "hash_mismatch"
const CONTENT_HASH := "content_hash"
const UNRESOLVED := References.UNRESOLVED
const DISAGREES := References.DISAGREES
const POLICY_PIN := "policy_pin"
## The warnings.
const UNMANAGED := "unmanaged"
const EXPORT_EXCLUDED := "export_excluded"
const PRESETS_UNREADABLE := "presets_unreadable"

## What a file that is not JSON as the format's is: it starts with a byte
## order mark; it is not UTF-8; Godot's JSON does not read it; it holds null;
## or it writes a number with an exponent beyond ±999.
const BOM := "bom"
const NOT_UTF8 := "not_utf8"
const SYNTAX := "syntax"
const NULL := "null"
const EXPONENT := "exponent"

## What a validation found: there is nothing to check, as before the first
## pull; it checked the files; an apply waits for its recovery; it was
## cancelled; or the addon's own JSON Schemas of the manifest's version
## cannot be read, as of an addon installed without them, so that it checked
## none of the files, which is not ok.
const NOT_PULLED := "not_pulled"
const CHECKED := "checked"
const CANCELLED := "cancelled"
const NO_SCHEMAS := "no_schemas"

## The most errors that a validation lists, of what may be a thousand files,
## and the most files that its text lists that the manifest does not.
const LIMIT := 100
const UNMANAGED_SHOWN := 20

const CONNECTION := "connection.json"


## Validates the game's files in dir, as res://storycreep, read by versions,
## a SchemaVersions, or a new one, and the export presets of the file at
## presets, as Godot's exporter would export the files at res_dir, which
## they are in a game. Returns {"ok": whether it found no error, in a state
## but CANCELLED and NO_SCHEMAS, "state": NOT_PULLED, CHECKED, IN_PROGRESS,
## CANCELLED, or NO_SCHEMAS, "manifest": what storycreep.json says, as
## summary returns it, or {}, "errors" and
## "warnings": each {"code", "path": the file, from dir, or "", "pointer":
## the JSON Pointer in it, or "", "detail", for SCHEMA_INVALID of a JSON
## Schema's, "schema:<the keyword that refused it>:<what JsonSchema says of
## it, as the property that required names>", and, for UNRESOLVED and
## DISAGREES, "check", and for EXPORT_EXCLUDED, "preset", "paths", "cause",
## and "pattern", as ExportPresets.check returns them}, "more": how many
## errors it found beyond LIMIT, which it lists none of}. cancelled,
## if valid, is asked between files, and as a large file is checked, and a
## validation that it cancels is CANCELLED, which is not ok. The policy pin
## is read from the connection settings' file at connection, or, for "",
## dir's connection.json, and POLICY_PIN's path is that file's, its detail
## what the files are: release, draft, none, or invalid, for a pin that is
## not a version, or unreadable, for a file that names pinnedVersion but
## cannot be read as JSON, with "pinned", the version pinned, and "version", the
## files' release's, or "", each a key of its own, as a version may hold any
## character. A POLICY_PIN of files that hold no release yet (NOT_PULLED)
## fails the validation too.
static func run(dir: String, versions = null, presets: String = ExportPresets.PATH,
		res_dir: String = "res://storycreep", cancelled: Callable = Callable(), connection: String = "") -> Dictionary:
	if versions == null:
		versions = SchemaVersions.new()
	var out := {"ok": false, "state": CHECKED, "manifest": {}, "errors": [], "warnings": [], "more": 0}
	var exported := [PathRules.MANIFEST] + PathRules.PROJECT_FILES
	var apply := dir.path_join(Recovery.DIR)
	if Disk.is_link(apply) or Disk.file_exists(apply) or DirAccess.dir_exists_absolute(apply):
		out.state = IN_PROGRESS
		_error(out, IN_PROGRESS, Recovery.DIR, "", "")
		return _finish(out, exported, presets, res_dir)
	var manifest_path := dir.path_join(PathRules.MANIFEST)
	var pin_path := connection if connection != "" else dir.path_join(CONNECTION)
	if not Disk.file_exists(manifest_path):
		out.state = NOT_PULLED
		_policy_pin(out, pin_path, {})
		_unmanaged(out, dir, {})
		return _finish(out, exported, presets, res_dir)
	var bytes = _bytes_of(manifest_path)
	if bytes == null:
		_error(out, UNREADABLE, PathRules.MANIFEST, "", "")
		return _finish(out, exported, presets, res_dir)
	var read := _json_of(bytes, "", cancelled)
	if read.get("cancelled", false):
		return _cancelled(out)
	if not read.ok:
		_error(out, SCHEMA_INVALID, PathRules.MANIFEST, "", read.reason)
		return _finish(out, exported, presets, res_dir)
	var data = read.data
	var version = data.get("schemaVersion") if typeof(data) == TYPE_DICTIONARY else null
	if not _whole(version):
		_error(out, SCHEMA_INVALID, PathRules.MANIFEST, "/schemaVersion", "schema::")
		return _finish(out, exported, presets, res_dir)
	var schemas := {}
	var manifest_ok := true
	if not versions.reads(int(version)):
		var supported: Dictionary = versions.supported_schema()
		_error(out, SCHEMA_UNSUPPORTED, PathRules.MANIFEST, "/schemaVersion",
				"%d:%d:%d" % [int(version), supported.min, supported.max])
		manifest_ok = false
	else:
		schemas = versions.schemas_of(int(version))
		if schemas.is_empty():
			out.state = NO_SCHEMAS
			return _finish(out, exported, presets, res_dir)
		var problem: Dictionary = JsonSchema.new(schemas.manifest).first_problem(data, cancelled)
		if problem.get("code", "") == JsonSchema.CANCELLED:
			return _cancelled(out)
		if not problem.is_empty():
			_error(out, problem.code, PathRules.MANIFEST, problem.pointer, _detail(problem))
			manifest_ok = false
		elif int(data.astVersion) > Builtins.AST_VERSION:
			_error(out, AST_UNSUPPORTED, PathRules.MANIFEST, "/astVersion",
					"%d:%d" % [int(data.astVersion), Builtins.AST_VERSION])
	var parsed := Manifest.parse(Disk.text_of(bytes))
	if not parsed.ok:
		if manifest_ok:
			if parsed.error == Manifest.BAD_PATH:
				_error(out, BAD_PATH, PathRules.MANIFEST, "/files", "%s:%s" % [parsed.problem, parsed.path])
			else:
				_error(out, SCHEMA_INVALID, PathRules.MANIFEST, "", "manifest")
		return _finish(out, exported, presets, res_dir)
	out.manifest = summary(data, parsed)
	_policy_pin(out, pin_path, parsed)
	exported = [PathRules.MANIFEST]
	var paths: Array = parsed.files.keys()
	paths.sort()
	for path in paths:
		if String(path).get_extension() == "json":
			exported.append(path)
	var files := {}
	var files_ok := true
	for path in paths:
		if cancelled.is_valid() and cancelled.call():
			return _cancelled(out)
		var checked := _file(dir, path, parsed.files[path], schemas if manifest_ok else {}, cancelled)
		if checked.get("cancelled", false):
			return _cancelled(out)
		if checked.has("error"):
			files_ok = false
			_error(out, checked.error, path, checked.get("pointer", ""), checked.get("detail", ""))
		elif checked.has("data"):
			files[path] = checked.data
	if manifest_ok and _content_hash(parsed.files) != String(data.snapshot.contentHash):
		_error(out, CONTENT_HASH, PathRules.MANIFEST, "/snapshot/contentHash", "")
	if manifest_ok and files_ok:
		var found := References.new().check(data, files, LIMIT, cancelled)
		if cancelled.is_valid() and cancelled.call():
			return _cancelled(out)
		for problem in found.problems:
			_error(out, problem.code, problem.path, problem.pointer, problem.detail, problem.check)
		out.more += found.more
	_unmanaged(out, dir, parsed.files)
	return _finish(out, exported, presets, res_dir)


## Returns what the manifest data, as JSON parses it, and parsed, as
## Manifest.parse reads it, say of the game's files: {"project_id",
## "project_name", "channel", "version", "snapshot_id", "pulled_at", "files":
## how many its files map lists, "schema_version"}, each "" or 0 where it
## has none.
static func summary(data: Dictionary, parsed: Dictionary) -> Dictionary:
	var project = data.get("project")
	var snapshot = data.get("snapshot")
	var name = project.get("name") if typeof(project) == TYPE_DICTIONARY else null
	var pulled = snapshot.get("pulledAt") if typeof(snapshot) == TYPE_DICTIONARY else null
	return {"project_id": parsed.project_id, "project_name": String(name) if typeof(name) == TYPE_STRING else "",
		"channel": parsed.channel, "version": parsed.version, "snapshot_id": parsed.snapshot_id,
		"pulled_at": String(pulled) if typeof(pulled) == TYPE_STRING else "", "files": parsed.files.size(),
		"schema_version": parsed.schema_version}


# _file checks the file of the files map at path, from dir, whose hash the
# map records as hash, and, where schemas has its version's, its JSON, of a
# board's or a project file's path. Returns {"data": its JSON} where it
# passes and is JSON, {} where it passes and is not, as an asset, {"error",
# "pointer", "detail"} of its first problem, or {"cancelled": true}.
static func _file(dir: String, path: String, hash: String, schemas: Dictionary, cancelled: Callable) -> Dictionary:
	var full := dir.path_join(path)
	if Disk.link_above(dir, path) != "" or Disk.is_link(full) or DirAccess.dir_exists_absolute(full):
		return {"error": NOT_FILE}
	if not Disk.file_exists(full):
		return {"error": MISSING}
	var name := _schema_of(path)
	if name == "":
		# An asset may be large: a cancel stops its hash part of the way.
		var held := Disk.hash_of_file(full, cancelled)
		if held == "":
			if cancelled.is_valid() and cancelled.call():
				return {"cancelled": true}
			return {"error": UNREADABLE}
		return {} if held == hash else {"error": HASH_MISMATCH}
	var bytes = _bytes_of(full)
	if bytes == null:
		return {"error": UNREADABLE}
	if Disk.hash_of(bytes) != hash:
		return {"error": HASH_MISMATCH}
	if schemas.is_empty():
		return {}
	var read := _json_of(bytes, hash, cancelled)
	if read.get("cancelled", false):
		return read
	if not read.ok:
		return {"error": SCHEMA_INVALID, "detail": read.reason}
	var problem: Dictionary = JsonSchema.new(schemas[name]).first_problem(read.data, cancelled)
	if problem.get("code", "") == JsonSchema.CANCELLED:
		return {"cancelled": true}
	if not problem.is_empty():
		return {"error": problem.code, "pointer": problem.pointer, "detail": _detail(problem)}
	return {"data": read.data}


# _detail returns the detail of an error of problem, as JsonSchema's
# first_problem returns one: the value that the format does not have, of
# UNKNOWN_CONSTRUCT, or else "schema:<keyword>:<detail>".
static func _detail(problem: Dictionary) -> String:
	if problem.code == UNKNOWN_CONSTRUCT:
		return String(problem.detail)
	return "schema:%s:%s" % [problem.keyword, problem.detail]


# _json_of returns the JSON of bytes, a file's, as {"ok": true, "data"}, or
# {"ok": false, "reason": BOM, NOT_UTF8, SYNTAX, NULL, or EXPONENT}, or
# {"cancelled": true}. Bytes of the hash that their manifest records, hash,
# were written by the server, as UTF-8, and are decoded at once; any other
# only once they are checked to be UTF-8, byte by byte (Disk.text_of). null
# is looked for here alone where no schema is checked: every schema refuses
# it.
static func _json_of(bytes: PackedByteArray, hash: String, cancelled: Callable) -> Dictionary:
	if bytes.size() >= 3 and bytes[0] == 0xEF and bytes[1] == 0xBB and bytes[2] == 0xBF:
		return {"ok": false, "reason": BOM}
	var text := ""
	if hash != "":
		text = bytes.get_string_from_utf8()
	else:
		text = Disk.text_of(bytes, cancelled)
		if text == "" and not bytes.is_empty():
			if cancelled.is_valid() and cancelled.call():
				return {"cancelled": true}
			return {"ok": false, "reason": NOT_UTF8}
	# Godot's JSON reports an error to the editor of an exponent that it
	# cannot hold, so the format's bound is checked first.
	if _exponent_beyond(text):
		return {"ok": false, "reason": EXPONENT}
	var json := JSON.new()
	if json.parse(text) != OK:
		return {"ok": false, "reason": SYNTAX}
	if hash == "" and _holds_null(json.data):
		return {"ok": false, "reason": NULL}
	return {"ok": true, "data": json.data}


# _exponent_beyond reports whether text, of JSON, writes a number with an
# exponent beyond ±999. A text that holds no "e" followed by four digits,
# as nearly every one, is not read token by token.
static func _exponent_beyond(text: String) -> bool:
	if RegEx.create_from_string("[eE][+-]?[0-9]{4}").search(text) == null:
		return false
	var token := RegEx.create_from_string("\"(?:[^\"\\\\]|\\\\.)*\"|[0-9][eE][+-]?([0-9]+)")
	for m in token.search_all(text):
		var digits := m.get_string(1)
		if digits != "" and digits.lstrip("0").length() > 3:
			return true
	return false


# _holds_null reports whether value, of JSON, holds null anywhere, which it
# walks with a stack of its own.
static func _holds_null(value) -> bool:
	var stack := [value]
	while not stack.is_empty():
		var v = stack.pop_back()
		match typeof(v):
			TYPE_NIL:
				return true
			TYPE_ARRAY:
				stack.append_array(v)
			TYPE_DICTIONARY:
				stack.append_array(v.values())
	return false


# _content_hash returns the contentHash of a files map, files (§7.3): the
# SHA-256 of a line of each file, in the order of their paths, of its path,
# a space, its hash, and a line feed.
static func _content_hash(files: Dictionary) -> String:
	var paths := files.keys()
	paths.sort()
	var lines := ""
	for path in paths:
		lines += "%s %s\n" % [path, files[path]]
	return Disk.hash_of(lines.to_utf8_buffer())


# _unmanaged lists the files in dir that the files map, files, does not, as
# UNMANAGED warnings: not storycreep.json, connection.json, a file or folder
# whose name starts with a dot, nor the .import file of a file of the map.
static func _unmanaged(out: Dictionary, dir: String, files: Dictionary) -> void:
	var paths := Array(Disk.files_under(dir))
	paths.sort()
	for path in paths:
		var hidden := false
		for part in String(path).split("/"):
			if part.begins_with("."):
				hidden = true
		if hidden or path in [PathRules.MANIFEST, CONNECTION] or files.has(path) \
				or (path.ends_with(".import") and files.has(path.trim_suffix(".import"))):
			continue
		out.warnings.append({"code": UNMANAGED, "path": path, "pointer": "", "detail": ""})


# _policy_pin checks the policy pin of the connection settings' file at path
# against the files whose manifest is parsed, as Manifest.parse reads it, or
# {} for no files, as POLICY_PIN says.
static func _policy_pin(out: Dictionary, path: String, parsed: Dictionary) -> void:
	var pin := ConnectionSettings.policy_pin_of(path)
	if not pin.pinned:
		return
	if not pin.readable:
		_error(out, POLICY_PIN, path, "", "unreadable", "", {"pinned": "", "version": ""})
		return
	if not pin.valid:
		_error(out, POLICY_PIN, path, "/" + ConnectionSettings.PINNED_VERSION, "invalid", "",
				{"pinned": "", "version": ""})
		return
	var channel: String = parsed.get("channel", "none")
	var version: String = parsed.get("version", "")
	if channel != Manifest.RELEASE or version != pin.version:
		_error(out, POLICY_PIN, path, "/" + ConnectionSettings.PINNED_VERSION, channel, "",
				{"pinned": pin.version, "version": version})


static func _finish(out: Dictionary, exported: Array, presets: String, res_dir: String) -> Dictionary:
	var paths := []
	for path in exported:
		paths.append(res_dir.path_join(path))
	var checked := ExportPresets.check(presets, paths)
	if not checked.ok:
		out.warnings.append({"code": PRESETS_UNREADABLE, "path": presets, "pointer": "", "detail": ""})
	else:
		for preset in checked.presets:
			var warning: Dictionary = preset.duplicate()
			warning.merge({"code": EXPORT_EXCLUDED, "path": presets, "pointer": "", "detail": ""})
			out.warnings.append(warning)
	out.ok = out.errors.is_empty() and not out.state in [CANCELLED, NO_SCHEMAS]
	return out


static func _cancelled(out: Dictionary) -> Dictionary:
	out.state = CANCELLED
	out.ok = false
	return out


static func _error(out: Dictionary, code: String, path: String, pointer: String, detail: String,
		check: String = "", extra: Dictionary = {}) -> void:
	if out.errors.size() >= LIMIT:
		out.more += 1
		return
	var e := {"code": code, "path": path, "pointer": pointer, "detail": detail}
	if check != "":
		e.check = check
	e.merge(extra)
	out.errors.append(e)


# _schema_of returns the name of the schema of the file at path, or "" for
# one that has none, an asset.
static func _schema_of(path: String) -> String:
	if path.begins_with("boards/"):
		return "board"
	if path in PathRules.PROJECT_FILES:
		return path.get_file().get_basename()
	return ""


# _bytes_of returns the bytes of the file at path, or null where it cannot be
# read whole: FileAccess.open, unlike get_file_as_bytes, reports no error to
# the editor of a file that it cannot open.
static func _bytes_of(path: String):
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return null
	var length := f.get_length()
	var bytes := f.get_buffer(length)
	return bytes if bytes.size() == length else null


# _whole reports whether value is a whole number of 1 or more, as a version.
static func _whole(value) -> bool:
	if typeof(value) == TYPE_INT:
		return value >= 1
	return typeof(value) == TYPE_FLOAT and value >= 1.0 and value == floorf(value) and value < 9007199254740992.0


## Returns what the dock shows of result, as run returns one, or as the job
## of validate_job.gd tells it, of the game's files in dir, as
## res://storycreep, in messages: that they pass, or each error, LIMIT at
## most, and how many more, then the files that the manifest does not list,
## UNMANAGED_SHOWN at most, and each export preset that would leave a file
## out. A path or a value that a file holds is shown escaped, as the path
## rules show one (PathRules.shown).
static func text(messages, result: Dictionary, dir: String) -> String:
	var lines := PackedStringArray()
	var shown_dir := dir + "/"
	match String(result.state):
		CANCELLED:
			return messages.t("validate.cancelled")
		"not_started":
			return messages.t("validate.not_started")
		NOT_PULLED:
			# A policy pin fails files that hold no release yet, and is named.
			lines.append(messages.t("validate.not_pulled", {"dir": shown_dir,
				"pinned": "no" if result.errors.is_empty() else "yes"}))
			for e in result.errors:
				lines.append(_error_text(messages, e, shown_dir))
		NO_SCHEMAS:
			lines.append(messages.t("validate.no_schemas", {"dir": shown_dir}))
		_:
			var errors: Array = result.errors
			if errors.is_empty():
				var m: Dictionary = result.manifest
				lines.append(messages.t("validate.passed", {"dir": shown_dir, "channel": String(m.get("channel", "")),
					"version": String(m.get("version", "")), "count": int(m.get("files", 0))}))
			else:
				lines.append(messages.t("validate.failed", {"count": errors.size() + int(result.more),
					"dir": shown_dir}))
				for e in errors:
					lines.append(_error_text(messages, e, shown_dir))
				if int(result.more) > 0:
					lines.append(messages.t("validate.more", {"count": int(result.more)}))
	var unmanaged := []
	for w in result.warnings:
		if w.code == UNMANAGED:
			unmanaged.append(w.path)
	if not unmanaged.is_empty():
		lines.append(messages.t("validate.unmanaged", {"count": unmanaged.size(), "dir": shown_dir}))
		for i in mini(unmanaged.size(), UNMANAGED_SHOWN):
			lines.append(messages.t("validate.unmanaged.file", {"path": PathRules.shown(String(unmanaged[i]))}))
		if unmanaged.size() > UNMANAGED_SHOWN:
			lines.append(messages.t("validate.unmanaged.more", {"count": unmanaged.size() - UNMANAGED_SHOWN}))
	for w in result.warnings:
		if w.code == EXPORT_EXCLUDED:
			lines.append(messages.t("validate.export", {"preset": String(w.preset), "others": w.paths.size() - 1,
				"path": PathRules.shown(String(w.paths[0])), "cause": String(w.cause),
				"pattern": String(w.pattern), "filter": ExportPresets.FILTER}))
		elif w.code == PRESETS_UNREADABLE:
			lines.append(messages.t("validate.presets_unreadable", {"path": String(w.path)}))
	return "\n".join(lines)


# _error_text returns the line of an error e, as run lists one, of the game's
# files in dir.
static func _error_text(messages, e: Dictionary, dir: String) -> String:
	var detail := String(e.detail)
	var args := {"dir": dir, "path": PathRules.shown(String(e.path)), "pointer": PathRules.shown(String(e.pointer)),
		"value": PathRules.shown(detail), "check": String(e.get("check", ""))}
	match String(e.code):
		IN_PROGRESS:
			return messages.t("validate.error.in_progress", args)
		UNREADABLE:
			return messages.t("validate.error.unreadable", args)
		SCHEMA_INVALID:
			# A JSON Schema's refusal names its keyword, and the property that
			# required names, or a null, which the format never holds.
			var parts := detail.split(":", true, 2)
			args.reason = parts[0]
			args.keyword = parts[1] if parts.size() > 1 and parts[1] != "" else "none"
			var said := parts[2] if parts.size() > 2 else ""
			if args.keyword == "type" and said == "null":
				args.keyword = "null"
			args.value = PathRules.shown(said)
			args.at = "yes" if String(e.pointer) != "" else "no"
			return messages.t("validate.error.schema_invalid", args)
		SCHEMA_UNSUPPORTED:
			var parts := detail.split(":")
			return messages.t("validate.error.schema_unsupported", {"path": args.path, "version": int(parts[0]),
				"min": int(parts[1]), "max": int(parts[2])})
		AST_UNSUPPORTED:
			var parts := detail.split(":")
			return messages.t("validate.error.ast_unsupported", {"path": args.path, "version": int(parts[0]),
				"max": int(parts[1])})
		UNKNOWN_CONSTRUCT:
			args.call = "yes" if args.check == References.CALL else "no"
			return messages.t("validate.error.unknown_construct", args)
		BAD_PATH:
			var rule := detail.get_slice(":", 0)
			return messages.t("validate.error.bad_path", {"path": PathRules.shown(detail.substr(rule.length() + 1)),
				"rule": rule})
		NOT_FILE:
			return messages.t("validate.error.not_file", args)
		MISSING:
			return messages.t("validate.error.missing", args)
		HASH_MISMATCH:
			return messages.t("validate.error.hash_mismatch", args)
		CONTENT_HASH:
			return messages.t("validate.error.content_hash", args)
		UNRESOLVED:
			return messages.t("validate.error.unresolved", args)
		POLICY_PIN:
			return messages.t("validate.error.policy_pin", {"path": String(e.path),
				"pinned": PathRules.shown(String(e.get("pinned", ""))), "files": detail if detail != "" else "none",
				"version": PathRules.shown(String(e.get("version", "")))})
	return messages.t("validate.error.disagrees", args)
