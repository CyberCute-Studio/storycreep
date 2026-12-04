@tool
extends RefCounted

## A snapshot's manifest, storycreep.json (PRD §6.5), as a pull reads it: the
## version of the published format that its files are of, the project and
## the snapshot that they are, and the hash of each file by its path, which a
## pull checks a downloaded archive against (§7.5 step 3), and the game's
## files are re-hashed against (§7.7, FR-SYNC-04). The runtime's loader and
## Validate (plan items 100 and 102) read the rest of it.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const PathRules := preload("path_rules.gd")
const ConnectionSettings := preload("../connection/connection_settings.gd")

## The problems of a manifest: it is not JSON, or not an object; it lacks a
## part that parse reads, or holds one otherwise than the format does; or a
## path of its files map is one that the path rules refuse, or its hash is
## not one.
const NOT_JSON := "not_json"
const NOT_MANIFEST := "not_manifest"
const BAD_PATH := "bad_path"
const BAD_HASH := "bad_hash"

## The channels of a snapshot (§7.8).
const RELEASE := "release"
const DRAFT := "draft"

const _HASH := "^sha256:[0-9a-f]{64}\\z"


## Returns what the manifest whose text is text says, as a pull reads it:
## {"ok": true, "schema_version": its schemaVersion, "ast_version": its
## astVersion, the newest version of the expression language that its
## expressions use (PRD FR-EXPR-04), or 0 where it has none that is a whole
## number, "project_id", as the server writes the ID, "project_name", or "",
## "channel", "snapshot_id", as the server writes it, or "" for the draft,
## "version", or "" for the draft, "pulled_at", when the draft was exported,
## or "" for a release (§7.8), "content_hash", or "", and "files", the hash
## of each file by its path}, or {"ok": false, "error": the problem}, with
## "path", the path, and "problem", the path rules' problem, for BAD_PATH,
## and "path" for BAD_HASH.
static func parse(text: String) -> Dictionary:
	var json := JSON.new()
	if json.parse(text) != OK or typeof(json.data) != TYPE_DICTIONARY:
		return {"ok": false, "error": NOT_JSON}
	var m: Dictionary = json.data
	var version = m.get("schemaVersion")
	var project = m.get("project")
	var snapshot = m.get("snapshot")
	var files = m.get("files")
	# A value that is not a String has no String constructor of Godot's, as a
	# number or null, so each is checked as one first.
	if not _whole(version) or typeof(project) != TYPE_DICTIONARY or typeof(snapshot) != TYPE_DICTIONARY \
			or typeof(files) != TYPE_DICTIONARY or typeof(project.get("id")) != TYPE_STRING \
			or typeof(snapshot.get("channel")) != TYPE_STRING or not snapshot.channel in [RELEASE, DRAFT]:
		return {"ok": false, "error": NOT_MANIFEST}
	var ast = m.get("astVersion")
	var out := {"ok": true, "schema_version": int(version), "ast_version": int(ast) if _whole(ast) else 0,
		"project_id": ConnectionSettings.id_of(project.id, "prj"),
		"project_name": String(project.name) if typeof(project.get("name")) == TYPE_STRING else "",
		"channel": String(snapshot.channel), "snapshot_id": "", "version": "", "pulled_at": "",
		"content_hash": String(snapshot.contentHash) if typeof(snapshot.get("contentHash")) == TYPE_STRING else "",
		"files": {}}
	if out.project_id == "":
		return {"ok": false, "error": NOT_MANIFEST}
	if out.channel == DRAFT and typeof(snapshot.get("pulledAt")) == TYPE_STRING:
		out.pulled_at = String(snapshot.pulledAt)
	if out.channel == RELEASE:
		if typeof(snapshot.get("id")) != TYPE_STRING or typeof(snapshot.get("version")) != TYPE_STRING:
			return {"ok": false, "error": NOT_MANIFEST}
		out.snapshot_id = ConnectionSettings.id_of(snapshot.id, "snp")
		out.version = String(snapshot.version)
		if out.snapshot_id == "" or out.version == "":
			return {"ok": false, "error": NOT_MANIFEST}
	var hash := RegEx.create_from_string(_HASH)
	var paths: Array = files.keys()
	paths.sort()
	for path in paths:
		var problem := PathRules.problem_of(String(path)) if String(path) != PathRules.MANIFEST \
				else PathRules.NOT_ALLOWED
		if problem != "":
			return {"ok": false, "error": BAD_PATH, "path": String(path), "problem": problem}
		if typeof(files[path]) != TYPE_STRING or hash.search(files[path]) == null:
			return {"ok": false, "error": BAD_HASH, "path": String(path)}
		out.files[String(path)] = String(files[path])
	return out


# _whole reports whether value is a whole number of 1 or more, as JSON gives
# one, a float.
static func _whole(value) -> bool:
	if typeof(value) == TYPE_INT:
		return value >= 1
	return typeof(value) == TYPE_FLOAT and value >= 1.0 and value == floorf(value) and value < 9007199254740992.0
