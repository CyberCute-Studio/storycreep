@tool
extends RefCounted

## The negotiation of the version of the published format that a pull
## fetches a snapshot at (PRD §6.4, §7.5 step 2, FR-SYNC-07): the newest
## version that the instance and the addon both read, min(the instance's
## newest, the addon's newest), as the server's Range.Negotiate picks it
## (server/internal/schemaversion). The instance declares the versions that
## it reads at GET /version, as published_schema {min, max}, which every
## client reads without a token (ApiClient.get_version), and the addon its
## own (runtime/schema_versions.gd). Where that version is older than
## either's oldest, they read none in common, and the pull is refused before
## anything is downloaded or written, naming the side to upgrade: the
## server, where the addon's oldest is newer than the server's newest, and
## otherwise the addon (§7.9, AC1, AC2). The target is then always fetched
## at the negotiated version, so that a project moves to a newer version on
## its next pull, and the game's own files, where they are at another, are
## fetched at it too, for the entity diff (§7.5 step 4, AC4).
##
## The snapshot's astVersion, which the instance does not declare there, is
## checked in the manifest of the archive that the pull downloads, before
## anything of it is kept (Archive.AST_UNSUPPORTED, FR-EXPR-04 AC4).
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The failure of a negotiation: the two read no version in common, or the
## instance's answer of /version names no range of versions.
const NO_COMMON := "no_common_version"
const NO_RANGE := "no_range"

## The side that is to be upgraded where the two read no version in common.
const UPDATE_ADDON := "addon"
const UPDATE_SERVER := "server"


## Returns the newest version that an instance that reads the range server,
## {"min", "max"}, and an addon that reads the range addon, as
## StorycreepSchemaVersions.supported_schema returns one, both read:
## {"ok": true, "schema": the version}, or {"ok": false, "error": NO_COMMON,
## "update": UPDATE_SERVER or UPDATE_ADDON, "server", "addon": the ranges}.
static func negotiate(server: Dictionary, addon: Dictionary) -> Dictionary:
	var v := mini(int(server.max), int(addon.max))
	if v < int(server.min) or v < int(addon.min):
		return {"ok": false, "error": NO_COMMON,
			"update": UPDATE_SERVER if int(addon.min) > int(server.max) else UPDATE_ADDON,
			"server": {"min": int(server.min), "max": int(server.max)},
			"addon": {"min": int(addon.min), "max": int(addon.max)}}
	return {"ok": true, "schema": v}


## Returns the range of versions that body, the JSON of an instance's answer
## of GET /version, declares as published_schema: {"ok": true, "min", "max"},
## or {"ok": false, "error": NO_RANGE} where it declares none, each a whole
## number of 1 or more, the oldest no newer than the newest.
static func range_of(body) -> Dictionary:
	var declared = body.get("published_schema") if typeof(body) == TYPE_DICTIONARY else null
	if typeof(declared) != TYPE_DICTIONARY:
		return {"ok": false, "error": NO_RANGE}
	var low = declared.get("min")
	var high = declared.get("max")
	if not _whole(low) or not _whole(high) or low > high:
		return {"ok": false, "error": NO_RANGE}
	return {"ok": true, "min": int(low), "max": int(high)}


## Returns what the dock shows, in messages, of r, a negotiation that found
## no version in common, as negotiate returns one: "Update the Storycreep
## addon", or the server, with both ranges, and that nothing was written.
static func text(messages, r: Dictionary) -> String:
	return messages.t("pull.negotiate.no_common", {"update": String(r.update),
		"serverMin": int(r.server.min), "serverMax": int(r.server.max),
		"serverRange": "single" if r.server.min == r.server.max else "range",
		"addonMin": int(r.addon.min), "addonMax": int(r.addon.max),
		"addonRange": "single" if r.addon.min == r.addon.max else "range"})


# _whole reports whether value is a whole number of 1 or more, as JSON gives
# one, a float.
static func _whole(value) -> bool:
	if typeof(value) == TYPE_INT:
		return value >= 1
	return typeof(value) == TYPE_FLOAT and value >= 1.0 and value == floorf(value) and value < 9007199254740992.0
