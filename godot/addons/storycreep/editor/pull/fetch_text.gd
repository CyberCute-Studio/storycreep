@tool
extends RefCounted

## What the dock says of a fetch of a release into the snapshot cache that
## failed (PRD §7.5 step 3, FR-SYNC-08), as Review changes makes one
## (releases/releases_tab.gd), and Repair (status/status_tab.gd): a refusal
## of the export by the instance, and an archive that the cache refused to
## keep (archive.gd, snapshot_cache.gd).
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const ApiClient := preload("../connection/api_client.gd")
const Failures := preload("../connection/failures.gd")
const Archive := preload("archive.gd")
const PathRules := preload("path_rules.gd")
const SnapshotCache := preload("snapshot_cache.gd")

## The failure of a fetch of a release that the instance does not have, or
## that the token does not read (404).
const RELEASE_NOT_FOUND := "release_not_found"
## The most bytes of an export, and the seconds that its download takes at
## most.
const EXPORT_LIMIT := 256 * 1024 * 1024
const EXPORT_SECONDS := 300.0


## Returns what the dock shows, in messages, of the fetch of the release
## version, at the version schema of the published format, that failed with
## r, as the API client gives one, of a refusal that is the export's: a
## version that the instance does not export, an export too large, an answer
## that is not a zip, or a release that the instance does not have; or ""
## for any other failure, as Failures.of(r, RELEASE_NOT_FOUND) names it,
## which the caller words.
static func refusal(messages, r: Dictionary, version: String, schema: int) -> String:
	if r.get("error", "") == ApiClient.API_ERROR and r.get("code", "") == "schema_unsupported":
		var details: Dictionary = r.get("details", {})
		var low = details.get("min")
		var high = details.get("max")
		if typeof(low) in [TYPE_INT, TYPE_FLOAT] and typeof(high) in [TYPE_INT, TYPE_FLOAT]:
			return messages.t("pull.error.schema_unsupported", {"version": version, "schema": schema,
				"min": int(low), "max": int(high), "update": "addon" if int(low) > schema else "server"})
	if r.get("error", "") == "too_large":
		return messages.t("pull.error.too_large", {"version": version, "megabytes": EXPORT_LIMIT >> 20})
	# An answer of 2xx that is not a zip, as one of JSON, is no archive.
	var status := int(r.get("status", 0))
	if r.get("error", "") == ApiClient.NOT_STORYCREEP and status >= 200 and status < 300:
		return messages.t("pull.archive.not_zip", {"version": version})
	if Failures.of(r, RELEASE_NOT_FOUND).error == RELEASE_NOT_FOUND:
		return messages.t("pull.error.release_not_found", {"version": version})
	return ""


## Returns what the dock shows, in messages, of the archive of the release
## version that the cache, whose directory is cache_dir, did not keep, as
## SnapshotCache.keep returns its refusal r.
static func archive(messages, r: Dictionary, version: String, cache_dir: String) -> String:
	var args := {"version": version, "path": PathRules.shown(String(r.get("path", ""))),
		"detail": String(r.get("detail", ""))}
	match String(r.error):
		Archive.PATH:
			args.rule = String(r.get("problem", ""))
			args.where = "manifest" if r.get("listed", false) else "archive"
			return messages.t("pull.archive.path", args)
		Archive.LINK:
			return messages.t("pull.archive.link", args)
		Archive.NOT_FILE:
			return messages.t("pull.archive.not_file", args)
		Archive.ENCRYPTED:
			return messages.t("pull.archive.encrypted", args)
		Archive.METHOD:
			return messages.t("pull.archive.method", args)
		Archive.TOO_LARGE:
			args.whole = "yes" if args.path == "" else "no"
			args.member = Archive.MEMBER_LIMIT >> 20
			args.total = Archive.TOTAL_LIMIT >> 20
			return messages.t("pull.archive.too_large", args)
		Archive.NO_MANIFEST:
			return messages.t("pull.archive.no_manifest", args)
		Archive.BAD_MANIFEST:
			return messages.t("pull.archive.bad_manifest", args)
		Archive.OTHER_SNAPSHOT:
			return messages.t("pull.archive.other_snapshot", args)
		Archive.OTHER_VERSION:
			return messages.t("pull.archive.other_version", args)
		Archive.UNLISTED:
			return messages.t("pull.archive.unlisted", args)
		Archive.MISSING:
			return messages.t("pull.archive.missing", args)
		Archive.CORRUPT, Archive.HASH:
			return messages.t("pull.archive.hash", args)
		Archive.WRITE_FAILED:
			return messages.t("pull.archive.write_failed", {"version": args.version,
				"dir": ProjectSettings.globalize_path(cache_dir)})
		SnapshotCache.REMOVE_FAILED:
			return messages.t("pull.archive.replace_failed", {"version": args.version,
				"dir": ProjectSettings.globalize_path(String(r.get("dir", cache_dir)))})
	return messages.t("pull.archive.not_zip", args)
