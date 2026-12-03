@tool
extends RefCounted

## What the game holds of its Storycreep project, as the manifest of its
## files, res://storycreep/storycreep.json, says (PRD §6.3, §7.6, §7.8): the
## pin is the manifest's snapshot, a release, by its ID and version, or the
## working draft, by when it was pulled, so that the files on disk and the
## version recorded are one fact. read reads the manifest and writes
## nothing (FR-SYNC-03), and status_of says how the files stand against the
## newest release of a project, whether an update exists (FR-GODOT-02).
##
## A snapshot's ID is UUIDv7 in Crockford's base32 (PRD §5.2), whose
## alphabet is in the order of its characters' codes, so of two IDs as the
## server writes them, the later one is the greater string; the API lists a
## project's releases newest first by their IDs.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const ConnectionSettings := preload("../connection/connection_settings.gd")
const Timestamps := preload("../timestamps.gd")

## The manifest of the game's files.
const PATH := "res://storycreep/storycreep.json"

## What the manifest says that the files are: there are none, as before the
## first pull; a release; the working draft; or the manifest cannot be read
## as one of the format, so that what the files are is unknown.
const NONE := "none"
const RELEASE := "release"
const DRAFT := "draft"
const INVALID := "invalid"

## How the files stand against the newest release of a project (status_of):
## the project has no release; it has none, but the files pin one of its
## releases, which the instance no longer lists; the newest is pinned; it is
## newer than the pinned release; the pinned release is newer than any that
## the instance lists, as one that it no longer has; the files are the
## project's working draft; nothing is pulled; the files are another
## project's; or what the files are is unknown.
const NO_RELEASE := "no_release"
const UNLISTED := "unlisted"
const CURRENT := "current"
const UPDATE := "update"
const AHEAD := "ahead"
const OVER_DRAFT := "over_draft"
const NOT_PULLED := "not_pulled"
const OTHER_PROJECT := "other_project"
const UNKNOWN := "unknown"


## Reads the manifest at path, and returns what it says: {"state": NONE,
## RELEASE, DRAFT, or INVALID, "project_id", the ID of the project that the
## files are of, as the server writes it, "project_name", its name, and, for
## a release, "snapshot_id", as the server writes it, and "version", and, for
## the draft, "pulled_at", the RFC 3339 timestamp of its pull}, each "" where
## the state has none. A manifest that is not JSON, or lacks its project or
## its snapshot, or holds them otherwise than the format does, is INVALID.
static func read(path: String = PATH) -> Dictionary:
	var out := {"state": NONE, "project_id": "", "project_name": "", "snapshot_id": "", "version": "",
		"pulled_at": ""}
	if not FileAccess.file_exists(path):
		return out
	out.state = INVALID
	var json := JSON.new()
	if json.parse(FileAccess.get_file_as_string(path)) != OK or typeof(json.data) != TYPE_DICTIONARY:
		return out
	var project = json.data.get("project")
	var snapshot = json.data.get("snapshot")
	if typeof(project) != TYPE_DICTIONARY or typeof(snapshot) != TYPE_DICTIONARY \
			or typeof(project.get("id")) != TYPE_STRING or typeof(project.get("name")) != TYPE_STRING \
			or typeof(snapshot.get("channel")) != TYPE_STRING:
		return out
	var project_id := ConnectionSettings.id_of(project.id, "prj")
	if project_id == "":
		return out
	var named := {"project_id": project_id, "project_name": project.name}
	if snapshot.channel == RELEASE:
		var id := ConnectionSettings.id_of(snapshot.id, "snp") if typeof(snapshot.get("id")) == TYPE_STRING else ""
		if id == "" or typeof(snapshot.get("version")) != TYPE_STRING or snapshot.version == "":
			return out
		out.merge(named, true)
		out.merge({"state": RELEASE, "snapshot_id": id, "version": snapshot.version}, true)
	elif snapshot.channel == DRAFT:
		if typeof(snapshot.get("pulledAt")) != TYPE_STRING or Timestamps.utc_minute(snapshot.pulledAt) == "":
			return out
		out.merge(named, true)
		out.merge({"state": DRAFT, "pulled_at": snapshot.pulledAt}, true)
	return out


## Returns how the files whose pin is pin, as read returns one, stand against
## newest, the newest release of the project project_id, as the Releases tab
## reads one (pages.gd), or {} if the project has none.
static func status_of(pin: Dictionary, project_id: String, newest: Dictionary) -> String:
	if newest.is_empty():
		return UNLISTED if pin.state == RELEASE and pin.project_id == project_id else NO_RELEASE
	if pin.state == NONE:
		return NOT_PULLED
	if pin.state == INVALID:
		return UNKNOWN
	if pin.project_id != project_id:
		return OTHER_PROJECT
	if pin.state == DRAFT:
		return OVER_DRAFT
	if newest.id == pin.snapshot_id:
		return CURRENT
	return UPDATE if String(newest.id) > String(pin.snapshot_id) else AHEAD


## Whether status, as status_of returns one, says that the newest release is
## one that the files do not hold, and that the game could pull: an update.
static func offers_update(status: String) -> bool:
	return status in [UPDATE, OVER_DRAFT, NOT_PULLED, OTHER_PROJECT]
