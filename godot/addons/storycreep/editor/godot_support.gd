@tool
extends RefCounted

## The Godot editors that the addon supports, and what it does in the others
## (PRD FR-GODOT-10, §8.1). It supports every Godot 4 minor from MINIMUM to
## NEWEST_TESTED, the range that it declares, in each of which CI runs its
## GUT suite, as it does in the newest pre-release, which may fail; a Go test
## holds CI's matrix to the range (server/internal/godot). An editor older
## than MINIMUM is unsupported: the addon warns, and disables every action
## that reaches the network. One newer than NEWEST_TESTED is untested, not
## unsupported: the addon shows a notice, and keeps working.
##
## A new stable minor joins the range here, and CI's matrix, within 30 days of
## its release, and MINIMUM rises only in a new major version of the addon.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The oldest Godot minor that the addon supports.
const MINIMUM := "4.3"
## The newest Godot minor that CI tests the addon in.
const NEWEST_TESTED := "4.7"

## How the addon runs in an editor: supported, older than MINIMUM, or newer
## than NEWEST_TESTED.
enum Status { SUPPORTED, OLDER, NEWER }


## Returns the status of the editor whose version is version, as
## Engine.get_version_info() returns it, by its major and minor version: a
## pre-release of a minor is that minor.
static func status_of(version: Dictionary) -> int:
	var running := [int(version.get("major", 0)), int(version.get("minor", 0))]
	if _before(running, _minor(MINIMUM)):
		return Status.OLDER
	if _before(_minor(NEWEST_TESTED), running):
		return Status.NEWER
	return Status.SUPPORTED


## Whether the addon's actions that reach the network are enabled in an editor
## of the status: in every editor but one older than MINIMUM.
static func network_allowed(status: int) -> bool:
	return status != Status.OLDER


## Returns the version of the editor whose version is version, as
## Engine.get_version_info() returns it, as its people know it: its major,
## minor, and patch versions, without a patch of 0, and its status but for a
## stable release's, as 4.2.2 or 4.8-rc1.
static func shown(version: Dictionary) -> String:
	var s := "%d.%d" % [int(version.get("major", 0)), int(version.get("minor", 0))]
	if int(version.get("patch", 0)) != 0:
		s += ".%d" % int(version.get("patch", 0))
	var status := String(version.get("status", "stable"))
	if status != "stable":
		s += "-" + status
	return s


## Returns the notice that an editor of the status shows, in the messages
## given, of the editor whose version is version: a warning in one older than
## MINIMUM, a notice in one newer than NEWEST_TESTED, and nothing in one that
## the addon supports.
static func notice(status: int, version: Dictionary, messages) -> String:
	var args := {"running": shown(version), "minimum": MINIMUM, "newest": NEWEST_TESTED}
	if status == Status.OLDER:
		return messages.t("godot.older", args)
	if status == Status.NEWER:
		return messages.t("godot.newer", args)
	return ""


## Returns the version of the addon that is installed in dir, as its
## plugin.cfg declares it, or "?" where that cannot be read.
static func addon_version(dir: String) -> String:
	var cfg := ConfigFile.new()
	if cfg.load(dir.path_join("plugin.cfg")) != OK:
		return "?"
	return String(cfg.get_value("plugin", "version", "?"))


## Returns the User-Agent header of the requests of the addon that is
## installed in dir, in the editor whose version is version, as
## Engine.get_version_info() returns it.
static func user_agent(dir: String, version: Dictionary) -> String:
	return "Storycreep-Godot/%s Godot/%s" % [addon_version(dir), shown(version)]


# _minor returns a minor version, as "4.3", as its major and minor numbers.
static func _minor(v: String) -> Array:
	return [v.get_slice(".", 0).to_int(), v.get_slice(".", 1).to_int()]


# _before reports whether the version a, as _minor returns one, is older than
# b.
static func _before(a: Array, b: Array) -> bool:
	return a[0] < b[0] or a[0] == b[0] and a[1] < b[1]
