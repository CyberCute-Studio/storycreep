@tool
extends RefCounted

## The path rules of a pull (PRD §7.5, FR-GODOT-03 AC5): the paths that a
## snapshot's files may have, from the directory that holds them,
## res://storycreep/ in a game (§6.3). A downloaded archive's members and the
## paths of its manifest's files map come from the network, so they are
## untrusted, and each must be one of these, which the manifest's JSON Schema
## names too (schema/published/v1/storycreep.schema.json):
##
## - storycreep.json, the manifest, which its own files map does not list;
## - project/settings.json, project/variables.json,
##   project/component_types.json, and project/components.json;
## - boards/<slug>.json, where the slug is [a-z0-9]+(-[a-z0-9]+)*, of at most
##   64 characters, and not a name that Windows reserves for a device, as
##   con, which a file of any extension cannot have there;
## - assets/<the asset's ID>.<png, jpg, webp, gif, or svg>, its ID the 26
##   characters of Crockford's base32 that the server writes (§5.2).
##
## Every other path is refused, and its problem named: an absolute one, one
## with a backslash, one that starts with a drive letter, one with an empty
## segment, as a directory's, which ends in /, one with .., and any other,
## as of an unknown top-level directory. Two paths that differ only by case
## are refused too, as two members of one name are, since a Windows or a
## macOS disk holds them as one file.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The path of the manifest.
const MANIFEST := "storycreep.json"
## The paths of the project's files.
const PROJECT_FILES := ["project/settings.json", "project/variables.json", "project/component_types.json",
	"project/components.json"]
## The most characters of a board's slug.
const SLUG_LIMIT := 64
## The names that Windows reserves for devices, as a file's name before its
## first dot.
const RESERVED := ["con", "prn", "aux", "nul",
	"com0", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9",
	"lpt0", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9"]

## The problems of a path: it is absolute; it has a backslash; it starts with
## a drive letter; it has an empty segment; it has a segment ..; its board's
## slug is a name that Windows reserves; it is of no file of a snapshot; or
## it is a second path of a name, or of one that differs only by case.
const ABSOLUTE := "absolute"
const BACKSLASH := "backslash"
const DRIVE := "drive"
const EMPTY_SEGMENT := "empty_segment"
const PARENT := "parent"
const RESERVED_NAME := "reserved_name"
const NOT_ALLOWED := "not_allowed"
const DUPLICATE := "duplicate"

const _BOARD := "^boards/([a-z0-9]+(?:-[a-z0-9]+)*)\\.json\\z"
const _ASSET := "^assets/[01234567][0123456789ABCDEFGHJKMNPQRSTVWXYZ]{25}\\.(?:png|jpg|webp|gif|svg)\\z"


## Returns the problem of path, a snapshot's file's path, or "" if a
## snapshot's file may have it. The manifest's own path is one.
static func problem_of(path: String) -> String:
	if path.begins_with("/"):
		return ABSOLUTE
	if path.find("\\") >= 0:
		return BACKSLASH
	if RegEx.create_from_string("^[A-Za-z]:").search(path) != null:
		return DRIVE
	var segments := path.split("/")
	if "" in segments:
		return EMPTY_SEGMENT
	if ".." in segments:
		return PARENT
	if path == MANIFEST or path in PROJECT_FILES or RegEx.create_from_string(_ASSET).search(path) != null:
		return ""
	var board := RegEx.create_from_string(_BOARD).search(path)
	if board != null and board.get_string(1).length() <= SLUG_LIMIT:
		return RESERVED_NAME if board.get_string(1) in RESERVED else ""
	return NOT_ALLOWED


## Returns the first problem of paths, in their order, as {"path": the path,
## "problem": its problem}, or {} if there is none: a path's own problem, as
## problem_of returns it, or DUPLICATE for a path that differs from one before
## it only by case, or not at all.
static func first_problem(paths: Array) -> Dictionary:
	var seen := {}
	for path in paths:
		var problem := problem_after(String(path), seen)
		if problem != "":
			return {"path": String(path), "problem": problem}
	return {}


## Returns the problem of path, as first_problem names one, after the paths
## that seen holds, by their lowercase forms, which it adds path to, so that
## a list is checked once through, one path at a time.
static func problem_after(path: String, seen: Dictionary) -> String:
	var problem := problem_of(path)
	if problem != "":
		return problem
	var folded := path.to_lower()
	if seen.has(folded):
		return DUPLICATE
	seen[folded] = true
	return ""


## Returns path as the dock shows it in a message, cut to 200 characters,
## since a path from the network may hold any: printable ASCII as it is, and
## each other character as an escape, as \n, \x01, or \u202e, so that a
## path that is escaped already, as Archive names a member whose name is not
## text, is shown as it is.
static func shown(path: String) -> String:
	var out := ""
	for i in path.length():
		if out.length() > 200:
			break
		var c := path.unicode_at(i)
		if c >= 0x20 and c <= 0x7E:
			out += char(c)
		elif c == 0x0A:
			out += "\\n"
		elif c == 0x0D:
			out += "\\r"
		elif c == 0x09:
			out += "\\t"
		elif c < 0x80:
			out += "\\x%02x" % c
		else:
			out += "\\u%04x" % c
	return out if out.length() <= 200 else out.substr(0, 200) + "…"
