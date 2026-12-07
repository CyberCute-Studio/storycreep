@tool
extends RefCounted

## The local snapshot cache (PRD FR-SYNC-08, §6.3, §7.5 step 3): the releases
## that the developer fetched, outside the game's source tree, at
## user://storycreep/cache/<project ID>/<snapshot ID>/, each holding the
## release's files at their paths, as the archive that the instance exported
## holds them, once it passed every check (archive.gd), and its record,
## cache.json, of when it was fetched. It exists for the local diff and the
## offline rollback (plan items 98 and 101), and is never needed for the game
## to run: nothing of the runtime reads it (FR-SYNC-08 AC1).
##
## A release is unpacked into a directory of its project's that is no
## entry's, staging-<time>-<random>, and renamed into place once every file
## is there, so that an entry is there whole or not at all, and two editors
## that fetch one release at once each keep a whole one. A release is kept at
## the version of the published format that it was fetched at, which its
## manifest names: a lookup at another version misses, and the fetch then
## replaces it. A lookup re-hashes the entry's files against its manifest, so
## that an entry changed or cut short since it was kept misses too.
##
## A project's working draft, which a draft pull fetches (§7.8, FR-SYNC-06),
## has one entry of the project's, at user://storycreep/cache/<project
## ID>/draft/, which the next draft pull replaces, and Clear cache removes:
## it is no release, so the cache neither counts nor prunes it (entries).
##
## Retention (FR-SYNC-08 AC2) keeps the entries of each project that were
## fetched last, as many as the developer's retention count
## (DeveloperSettings.cache_retention), and removes the others, those
## fetched longest ago first, but never one that it is told to keep: the
## release that the game's files pin, and the one that a review fetched.
## Godot keys user:// by the project's name, so two checkouts of one game
## share the cache, and the pin that retention keeps is the pin of the
## checkout that prunes. Clear cache removes every entry, of every project,
## and what an interrupted fetch left.
##
## The cache follows no link below its directory: a project's or a
## release's directory that is a link holds no entry, which a lookup misses,
## and retention and the Status tab pass over, and a fetch, as Clear cache,
## removes the link alone, never what it points to (Disk.remove_tree).
##
## changed is emitted when the cache's entries change, and when a fetch into
## it starts or ends, which the dock's Status tab shows (status_tab.gd);
## clearing as Clear cache starts, before it removes anything, and as a fetch
## replaces an entry that is there, as Repair's of the game's own release at
## its files' version, before it removes it, so that the dock's Changes tab
## stops its diff, which reads the files of a release that the cache holds,
## first: Windows refuses to remove a file that is open (changes_tab.gd).
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

signal changed
signal clearing

const Archive := preload("archive.gd")
const Manifest := preload("manifest.gd")
const PathRules := preload("path_rules.gd")
const Disk := preload("disk.gd")
const ConnectionSettings := preload("../connection/connection_settings.gd")
const Builtins := preload("../../runtime/builtins.gd")

## The cache's directory.
const DIR := "user://storycreep/cache"
## The record of an entry: when it was fetched.
const RECORD := "cache.json"
## The directory of a project's working draft, in place of a release's ID.
const DRAFT := "draft"
## How old a staging directory is, in seconds, once retention removes it as
## one that an interrupted fetch left: a day, far longer than a fetch takes.
const STALE_STAGING := 86400.0

## The problems of the cache's that an archive's (archive.gd) do not cover:
## the release is not in the cache, or not whole, or not at the version asked
## for; a project's or a release's ID is not one; a fetch into the cache
## runs, which Clear cache waits for; the cache could not be written; or it,
## or the entry that a fetch replaces, could not be removed. A lookup of an
## entry whose expressions are of a newer version of the language than the
## addon reads, as one that a newer addon fetched into the cache that two
## checkouts share, is Archive.AST_UNSUPPORTED.
const NOT_CACHED := "not_cached"
const DAMAGED := "damaged"
const OTHER_VERSION := "other_version"
const INVALID_ID := "invalid_id"
const BUSY := "busy"
const WRITE_FAILED := "write_failed"
const REMOVE_FAILED := "remove_failed"

## The cache's directory, DIR unless a test gives another.
var dir := DIR

var _fetching := 0


func _init(root: String = DIR) -> void:
	dir = root


## Returns the directory of the entry of the release snapshot_id of the
## project project_id, or of its working draft for "".
func entry_dir(project_id: String, snapshot_id: String) -> String:
	return dir.path_join(project_id).path_join(snapshot_id if snapshot_id != "" else DRAFT)


## Returns the entry of the release snapshot_id of the project project_id, or
## of its working draft for "", at the version schema of the published
## format, re-hashed against its manifest: {"ok": true, "path": its
## directory, "manifest": its manifest, as Manifest.parse reads it}, or
## {"ok": false, "error": NOT_CACHED, OTHER_VERSION, DAMAGED, INVALID_ID, or
## Archive.AST_UNSUPPORTED, with "detail", the manifest's astVersion}.
func lookup(project_id: String, snapshot_id: String, schema: int) -> Dictionary:
	if not _ids(project_id, snapshot_id):
		return {"ok": false, "error": INVALID_ID}
	var path := entry_dir(project_id, snapshot_id)
	var manifest_path := path.path_join(PathRules.MANIFEST)
	if _linked(project_id) or Disk.is_link(path) or not DirAccess.dir_exists_absolute(path):
		return {"ok": false, "error": NOT_CACHED}
	if not FileAccess.file_exists(manifest_path):
		return {"ok": false, "error": DAMAGED}
	var manifest := Manifest.parse(Disk.text_of(FileAccess.get_file_as_bytes(manifest_path)))
	if not manifest.ok or manifest.project_id != project_id or manifest.snapshot_id != snapshot_id:
		return {"ok": false, "error": DAMAGED}
	if manifest.schema_version != schema:
		return {"ok": false, "error": OTHER_VERSION}
	# An entry whose manifest names no astVersion was not kept by a fetch,
	# which refuses such an archive.
	if manifest.ast_version < 1:
		return {"ok": false, "error": DAMAGED}
	if manifest.ast_version > Builtins.AST_VERSION:
		return {"ok": false, "error": Archive.AST_UNSUPPORTED, "detail": str(manifest.ast_version)}
	for file in manifest.files:
		if Disk.hash_of_file(path.path_join(file)) != manifest.files[file]:
			return {"ok": false, "error": DAMAGED}
	return {"ok": true, "path": path, "manifest": manifest}


## Returns the version of the published format that the cache keeps the
## release snapshot_id of the project project_id at, or its working draft
## for "", as its manifest names it, whole or not, or 0 where it keeps none,
## as a rollback looks the release up at the version that the cache has it
## at (plan item 101).
func version_of(project_id: String, snapshot_id: String) -> int:
	if not _ids(project_id, snapshot_id) or _linked(project_id):
		return 0
	var path := entry_dir(project_id, snapshot_id)
	if Disk.is_link(path):
		return 0
	var manifest_path := path.path_join(PathRules.MANIFEST)
	if not FileAccess.file_exists(manifest_path):
		return 0
	var manifest := Manifest.parse(Disk.text_of(FileAccess.get_file_as_bytes(manifest_path)))
	return manifest.schema_version if manifest.ok else 0


## Checks the archive zip, the export of the release snapshot_id of the
## project project_id, or of its working draft for "", at the version
## schema, as Archive.unpack does, and
## keeps it as the release's entry, fetched at the Unix time at, or now,
## in place of any entry of the release that is there. Returns the entry, as
## lookup returns one, or {"ok": false, "error": a problem of the archive's,
## WRITE_FAILED, REMOVE_FAILED, where the entry that is there, or a link in
## the place of its project's directory, could not be removed, with "dir",
## its directory, or INVALID_ID, and what else Archive.unpack returns}.
## Nothing of an archive that fails is kept.
func keep(project_id: String, snapshot_id: String, schema: int, zip: PackedByteArray, at: float = -1.0) -> Dictionary:
	if not _ids(project_id, snapshot_id):
		return {"ok": false, "error": INVALID_ID}
	var project_dir := dir.path_join(project_id)
	# A link in the place of the project's directory is removed alone, as one
	# in the place of an entry's is below, and a directory made there.
	if _linked(project_id) and Disk.remove_tree(project_dir) != OK:
		return {"ok": false, "error": REMOVE_FAILED, "path": "", "dir": project_dir}
	if DirAccess.make_dir_recursive_absolute(project_dir) != OK:
		return {"ok": false, "error": WRITE_FAILED, "path": ""}
	var now := Time.get_unix_time_from_system()
	var stage := project_dir.path_join("staging-%d-%s" % [int(now), Crypto.new().generate_random_bytes(6).hex_encode()])
	var zip_path := stage + ".zip"
	var out := Archive.unpack(zip, zip_path, stage, project_id, snapshot_id, schema)
	Disk.remove_tree(zip_path)
	if out.ok and Disk.write_file(stage.path_join(RECORD), JSON.stringify({"cachedAt": at if at >= 0.0 else now})
			.to_utf8_buffer()) != OK:
		out = {"ok": false, "error": WRITE_FAILED, "path": RECORD}
	# Another editor, which shares user://, may have cleared the cache while
	# the release was unpacked, and Disk.write_file then made the stage's
	# directories again for the files after: a stage that lacks a file is
	# not kept.
	if out.ok and not _holds(stage, out.manifest):
		out = {"ok": false, "error": WRITE_FAILED, "path": ""}
	if not out.ok:
		Disk.remove_tree(stage)
		return out
	var path := entry_dir(project_id, snapshot_id)
	# What reads the entry that this one replaces, as the Changes tab's diff of
	# the game's own release at another version, stops first, as for Clear
	# cache: Windows refuses to remove a file that is open.
	var replaces := DirAccess.dir_exists_absolute(path) or Disk.is_link(path)
	if replaces:
		clearing.emit()
	var removed := Disk.remove_tree(path)
	var moved := DirAccess.rename_absolute(stage, path) if removed == OK else removed
	if moved != OK:
		Disk.remove_tree(stage)
		# Another editor may have kept the release meanwhile, which is then
		# the entry.
		var kept := lookup(project_id, snapshot_id, schema)
		if not kept.ok:
			# The entry that this one replaces may be gone in part, and what
			# stopped reading it reads the cache again.
			if replaces:
				changed.emit()
			# An entry that is not removed whole, as of a file that another
			# program holds open, is named, which a write that failed is not.
			return {"ok": false, "error": REMOVE_FAILED if removed != OK else WRITE_FAILED, "path": "", "dir": path}
		changed.emit()
		return kept
	changed.emit()
	return {"ok": true, "path": path, "manifest": out.manifest}


## Returns the entries of the project project_id, or of every project for "",
## each {"project_id", "snapshot_id", "path", "cached_at", the Unix time that
## its record names, or 0 where it names none}, those fetched longest ago
## first, and of one time by their IDs.
func entries(project_id: String = "") -> Array:
	var out := []
	var projects := [project_id] if project_id != "" else Array(_names(dir))
	for project in projects:
		if ConnectionSettings.id_of(project, "prj") != project or _linked(project):
			continue
		var project_dir := dir.path_join(project)
		for name in _names(project_dir):
			if ConnectionSettings.id_of(name, "snp") != name:
				continue
			var path := project_dir.path_join(name)
			out.append({"project_id": project, "snapshot_id": name, "path": path, "cached_at": _cached_at(path)})
	out.sort_custom(func(a, b): return a.cached_at < b.cached_at \
			or (a.cached_at == b.cached_at and a.snapshot_id < b.snapshot_id))
	return out


## Removes the entries of the project project_id that retention leaves no
## room for: all but the retention fetched last, those fetched longest ago
## first, but none whose snapshot ID is in kept, as the release that the
## game's files pin, and one that it cannot remove counts as kept. It
## removes what an interrupted fetch left there too,
## once it is STALE_STAGING old. Returns the IDs of the releases that it
## removed, in the order that it removed them.
func prune(project_id: String, retention: int, kept: Array) -> Array:
	var removed := []
	if ConnectionSettings.id_of(project_id, "prj") != project_id or _linked(project_id):
		return removed
	var all := entries(project_id)
	var over := all.size() - maxi(retention, 1)
	for entry in all:
		if over <= 0:
			break
		if entry.snapshot_id in kept:
			continue
		# One that is not removed, as of a file that another program holds
		# open, leaves no room: the next is removed in its place.
		if Disk.remove_tree(entry.path) == OK:
			removed.append(entry.snapshot_id)
			over -= 1
	var now := Time.get_unix_time_from_system()
	var project_dir := dir.path_join(project_id)
	for name in _names(project_dir, true):
		var m := RegEx.create_from_string("^staging-(\\d+)-[0-9a-f]+(?:\\.zip)?\\z").search(name)
		if m != null and now - m.get_string(1).to_float() > STALE_STAGING:
			Disk.remove_tree(project_dir.path_join(name))
	if not removed.is_empty():
		changed.emit()
	return removed


## Prunes the entries of every project in the cache, as prune does, keeping
## those whose IDs are in kept, and returns the IDs that it removed.
func prune_all(retention: int, kept: Array) -> Array:
	var removed := []
	for project in _names(dir):
		removed.append_array(prune(project, retention, kept))
	return removed


## Returns what the cache holds: {"projects": how many projects it holds
## releases of, "snapshots": how many releases, "bytes": the bytes of every
## file under its directory, those of its records and of what an interrupted
## fetch left too}.
func usage() -> Dictionary:
	var all := entries()
	var projects := {}
	for entry in all:
		projects[entry.project_id] = true
	return {"projects": projects.size(), "snapshots": all.size(), "bytes": Disk.size_under(dir)}


## Removes every entry of the cache, of every project, and what an
## interrupted fetch left, unless a fetch into it runs, having emitted
## clearing before it removes anything. Returns {"ok": true,
## "snapshots": how many releases it removed}, or {"ok": false, "error":
## BUSY, or REMOVE_FAILED, which leaves what it did not reach}.
func clear() -> Dictionary:
	if busy():
		return {"ok": false, "error": BUSY}
	clearing.emit()
	var count := entries().size()
	var err := Disk.remove_tree(dir)
	changed.emit()
	if err != OK:
		return {"ok": false, "error": REMOVE_FAILED}
	return {"ok": true, "snapshots": count}


## Tells the cache that a fetch into it starts, and then that it ended,
## whatever its end: Clear cache waits while one runs.
func fetch_started() -> void:
	_fetching += 1
	changed.emit()


func fetch_ended() -> void:
	_fetching = maxi(0, _fetching - 1)
	changed.emit()


## Whether a fetch into the cache runs.
func busy() -> bool:
	return _fetching > 0


# _ids reports whether project_id and snapshot_id are a project's and a
# release's IDs as the server writes them, or "" for the draft, which name
# the entry's directories, and so never a path of another.
static func _ids(project_id: String, snapshot_id: String) -> bool:
	return ConnectionSettings.id_of(project_id, "prj") == project_id \
			and (snapshot_id == "" or ConnectionSettings.id_of(snapshot_id, "snp") == snapshot_id)


# _linked reports whether the directory of the project project_id in the
# cache is a link, which the cache does not follow.
func _linked(project_id: String) -> bool:
	return Disk.is_link(dir.path_join(project_id))


# _holds reports whether the directory path holds the files of manifest, as
# Manifest.parse reads it, the manifest itself, and the record: whether
# nothing removed any of them since they were written.
static func _holds(path: String, manifest: Dictionary) -> bool:
	for file in [PathRules.MANIFEST, RECORD] + manifest.files.keys():
		if not FileAccess.file_exists(path.path_join(file)):
			return false
	return true


# _cached_at returns the Unix time that the record of the entry at path
# names, or 0.
static func _cached_at(path: String) -> float:
	var record_path := path.path_join(RECORD)
	var json := JSON.new()
	# JSON.parse_string would report an error of a record that is not JSON.
	if not FileAccess.file_exists(record_path) \
			or json.parse(Disk.text_of(FileAccess.get_file_as_bytes(record_path))) != OK \
			or typeof(json.data) != TYPE_DICTIONARY or typeof(json.data.get("cachedAt")) != TYPE_FLOAT:
		return 0.0
	return maxf(0.0, json.data.cachedAt)


# _names returns the names of the directories in path, but its links, or,
# with files, of its files too.
static func _names(path: String, files: bool = false) -> PackedStringArray:
	var out := PackedStringArray()
	var d := DirAccess.open(path)
	if d == null:
		return out
	d.include_hidden = true
	d.include_navigational = false
	for name in d.get_directories():
		if not Disk.link_in(d, name):
			out.append(name)
	if files:
		out.append_array(d.get_files())
	return out
