@tool
extends RefCounted

## The fetch of what a review compares (PRD §7.5 steps 2 to 4, FR-SYNC-05,
## FR-SYNC-06, FR-SYNC-07, FR-SYNC-08): the target, a release of the
## connection's project that Review changes or Roll back to… picks, or the
## project's working draft that Pull working draft fetches, in the snapshot
## cache, at the version of the published format that the instance and the
## addon both read; and the game's own files at that version, which the
## entity diff compares the target with. Its steps, each asynchronous, through
## the dock's HTTP layer, which cancel stops:
##
## 1. A rollback whose release the cache holds whole, at a version that the
##    addon reads, takes it from the cache, at that version, and reaches no
##    instance, so that a rollback with a warm cache needs no network
##    (FR-SYNC-05 AC1, §7.6). Any other review negotiates first: it reads the
##    instance's versions at GET /version, and takes the newest that both
##    read, or refuses, before anything is downloaded or written, where they
##    read none in common (negotiation.gd, FR-SYNC-07 AC1, AC2).
## 2. The target, at that version: from the cache, where it holds the release
##    whole at it, or else downloaded, the release's export or the draft's
##    (GET /api/v1/projects/{id}/draft/export?schema=n, which needs a token of
##    project:read, FR-SYNC-01 AC4), and kept in the cache once its archive
##    passed every check (archive.gd), as one whose expressions are of a
##    newer version of the language than the addon's does not (FR-EXPR-04
##    AC4). The cache is then pruned, keeping the target and the game's own
##    release. The cache counts the whole fetch as one that runs into it, which
##    Clear cache waits for (SnapshotCache.busy).
## 3. The game's own files, as res://storycreep/storycreep.json names them:
##    the game's files themselves, where they are at that version, or hold no
##    snapshot yet, or none that a pull reads, which the diff then names; and
##    otherwise the release that they pin, at that version, from the cache, or
##    else downloaded and kept, so that the diff compares the two at one
##    version (§7.5 step 4, FR-SYNC-07 AC4); a rollback taken from the cache
##    takes it from the cache alone, as it reaches no instance. Where that
##    cannot be had, the review compares the files file by file, labelled as
##    a schema upgrade whose entity diff is unavailable, and says why
##    (fallback): the game's files are the working draft, which no instance
##    gives again as it was; they are another project's, whose token the
##    connection does not hold; the instance no longer has their release, as
##    one deleted by retention; the instance cannot be reached and the cache
##    does not hold it; a rollback from the cache, which reaches no instance,
##    finds the cache without it; or its download failed otherwise. A
##    download of it that the HTTP layer cancels, as the dock leaves the
##    tree, cancels the fetch.
##
## Nothing under res:// is written: the apply alone writes the game's files.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const ApiClient := preload("../connection/api_client.gd")
const Failures := preload("../connection/failures.gd")
const SnapshotCache := preload("snapshot_cache.gd")
const Manifest := preload("manifest.gd")
const Archive := preload("archive.gd")
const Disk := preload("disk.gd")
const FetchText := preload("fetch_text.gd")
const Negotiation := preload("negotiation.gd")

## Emitted once the fetch ends, unless it was cancelled, with its result:
## {"ok": true, "entry": the target's entry in the cache, as
## SnapshotCache.lookup returns one, "schema": the version that it is at,
## "from": the directory of the game's own release at that version in the
## cache, or "" for the game's files themselves, "fallback": "" or why the
## review compares the files file by file, "fallback_call": the failed
## download of the game's own release, for FALLBACK_FAILED, and "game": the
## game's manifest that the fetch found them by, as Manifest.parse reads it,
## or {"ok": false}}; or {"ok":
## false, "stage": what failed, and "r": its result: NEGOTIATE, the read of
## /version as the API client gives it, with its error, or what
## Negotiation.negotiate or range_of returned; TARGET, the download of the
## target, as the API client gives it; KEEP, the cache's refusal of the
## archive or of its entry, as SnapshotCache.keep or lookup returns it, as
## of Archive.AST_UNSUPPORTED; or NO_NETWORK, where the target needs a
## download and the review may reach no instance, and "schema", the version
## that it negotiated, or 0}. A download of the game's own release that the
## HTTP layer cancelled ends the fetch as TARGET, with its error CANCELLED.
signal finished(result: Dictionary)

## What a review is of: a release of the project; a release that the game
## held before, as the version index records it, which a rollback writes
## again; or the project's working draft.
const KIND_RELEASE := "release"
const KIND_ROLLBACK := "rollback"
const KIND_DRAFT := "draft"

## The step that failed.
const NEGOTIATE := "negotiate"
const TARGET := "target"
const KEEP := "keep"
const NO_NETWORK := "no_network"

## Why the review compares the files file by file.
const FALLBACK_DRAFT := "draft"
const FALLBACK_OTHER_PROJECT := "other_project"
const FALLBACK_NOT_FOUND := "not_found"
const FALLBACK_OFFLINE := "offline"
const FALLBACK_NOT_CACHED := "not_cached"
const FALLBACK_FAILED := "failed"

## The failures of the HTTP layer of an instance that cannot be reached.
const UNREACHABLE := ["cant_resolve", "cant_connect", "connection_lost", "timeout"]

var _client = null
var _cache
var _versions
var _kept := Callable()
var _retention := 10
var _target := {}
var _manifest_path := ""
var _call = null
var _cancelled := false
var _schema := 0
# _negotiated is set once the fetch read the instance's versions, which a
# rollback taken from the cache never does, as it reaches no instance.
var _negotiated := false
var _entry := {}
var _game := {"ok": false}
var _local := {}
var _running := false


## Makes the fetch of a review that downloads through client, an API client
## of the connection's instance and project, or null where it may reach no
## instance, as in an editor whose network actions are disabled, or a
## connection without an instance URL; keeps what it downloads in cache, a
## SnapshotCache, whose pruning to retention keeps the releases whose IDs
## kept, a Callable, returns; and reads the versions that versions, a
## StorycreepSchemaVersions, reads.
func _init(client, cache, versions, kept: Callable, retention: int) -> void:
	_client = client
	_cache = cache
	_versions = versions
	_kept = kept
	_retention = retention


## Starts the fetch of target, {"kind": KIND_RELEASE, KIND_ROLLBACK, or
## KIND_DRAFT, "project_id", "snapshot_id", "" for the draft}, of the game
## whose manifest is at manifest_path, or, for "", of the target alone, which
## nothing is compared with, as the headless pull's (cli/pull_command.gd).
## finished tells what it found, in a frame after it started, even where it
## needs no request.
func start(target: Dictionary, manifest_path: String) -> void:
	_target = target
	_manifest_path = manifest_path
	_running = true
	_cache.fetch_started()
	if target.kind == KIND_ROLLBACK:
		var v: int = _cache.version_of(target.project_id, target.snapshot_id)
		if v > 0 and _versions.reads(v):
			var cached: Dictionary = _cache.lookup(target.project_id, target.snapshot_id, v)
			if cached.ok:
				_schema = v
				_have_target.call_deferred(cached)
				return
			if cached.error == Archive.AST_UNSUPPORTED:
				_finish.call_deferred({"ok": false, "stage": KEEP, "r": cached})
				return
	if _client == null:
		_finish.call_deferred({"ok": false, "stage": NO_NETWORK, "r": {}})
		return
	_request(_client.get_version(), _on_version)


## Stops the fetch: the request that runs is cancelled, and finished tells
## nothing.
func cancel() -> void:
	_cancelled = true
	if _call != null:
		var c = _call
		_call = null
		c.cancel()
	_end()


## Whether the fetch runs: it started, and was neither cancelled nor told
## finished. The cache counts it as a fetch that runs into it.
func running() -> bool:
	return _running


func _on_version(r: Dictionary) -> void:
	if not r.ok:
		_finish({"ok": false, "stage": NEGOTIATE, "r": r})
		return
	var declared := Negotiation.range_of(r.body)
	if not declared.ok:
		_finish({"ok": false, "stage": NEGOTIATE, "r": {"ok": false, "error": Failures.NOT_STORYCREEP, "call": r}})
		return
	var negotiated := Negotiation.negotiate(declared, _versions.supported_schema())
	if not negotiated.ok:
		_finish({"ok": false, "stage": NEGOTIATE, "r": negotiated})
		return
	_schema = negotiated.schema
	_negotiated = true
	if _target.kind != KIND_DRAFT:
		var cached: Dictionary = _cache.lookup(_target.project_id, _target.snapshot_id, _schema)
		if cached.ok:
			_have_target(cached)
			return
		if cached.error == Archive.AST_UNSUPPORTED:
			_finish({"ok": false, "stage": KEEP, "r": cached})
			return
	_start_download(_client.get_file(_export_path(_target.snapshot_id), "application/zip", FetchText.EXPORT_LIMIT,
			FetchText.EXPORT_SECONDS), _on_target)


func _on_target(r: Dictionary) -> void:
	if not r.ok:
		_finish({"ok": false, "stage": TARGET, "r": r})
		return
	var stored: Dictionary = _cache.keep(_target.project_id, _target.snapshot_id, _schema, r.body)
	if not stored.ok:
		_finish({"ok": false, "stage": KEEP, "r": stored})
		return
	_prune([_target.snapshot_id])
	_have_target(stored)


# _have_target goes on with the game's own files, once the cache holds the
# target, entry, at the version of the fetch.
func _have_target(entry: Dictionary) -> void:
	if _cancelled:
		return
	_entry = entry
	var manifest := _manifest()
	_game = manifest
	if not manifest.ok or manifest.schema_version == _schema:
		_done("", "")
		return
	if manifest.channel == Manifest.DRAFT:
		_done("", FALLBACK_DRAFT)
		return
	if manifest.project_id != _target.project_id:
		_done("", FALLBACK_OTHER_PROJECT)
		return
	_local = manifest
	var cached: Dictionary = _cache.lookup(manifest.project_id, manifest.snapshot_id, _schema)
	if cached.ok:
		_done(cached.path, "")
		return
	# A rollback taken from the cache reaches no instance (FR-SYNC-05), not
	# even for the game's own release, at a version that it did not
	# negotiate.
	if not _negotiated or _client == null:
		_done("", FALLBACK_NOT_CACHED)
		return
	_start_download(_client.get_file(_export_path(manifest.snapshot_id), "application/zip", FetchText.EXPORT_LIMIT,
			FetchText.EXPORT_SECONDS), _on_local)


func _on_local(r: Dictionary) -> void:
	if not r.ok:
		# The HTTP layer cancels its requests as the dock leaves the tree:
		# the review is cancelled, not compared file by file.
		if String(r.error) == Failures.CANCELLED:
			_finish({"ok": false, "stage": TARGET, "r": r})
			return
		var failure := Failures.of(r, FetchText.RELEASE_NOT_FOUND)
		if String(r.error) in UNREACHABLE:
			_done("", FALLBACK_OFFLINE)
		elif failure.error == FetchText.RELEASE_NOT_FOUND:
			_done("", FALLBACK_NOT_FOUND)
		else:
			_done("", FALLBACK_FAILED, r)
		return
	var stored: Dictionary = _cache.keep(_local.project_id, _local.snapshot_id, _schema, r.body)
	if not stored.ok:
		_done("", FALLBACK_FAILED, {"ok": false, "error": "archive", "kept": stored})
		return
	_prune([_target.snapshot_id, _local.snapshot_id])
	_done(stored.path, "")


func _done(from: String, fallback: String, failed: Dictionary = {}) -> void:
	_finish({"ok": true, "entry": _entry, "schema": _schema, "from": from, "fallback": fallback,
		"fallback_call": failed, "game": _game})


func _finish(result: Dictionary) -> void:
	if _cancelled:
		return
	_call = null
	_end()
	if not result.has("schema"):
		result.schema = _schema
	finished.emit(result)


# _request runs c, a call of the API client, as the fetch's, whose result
# reaches handler unless the fetch was cancelled; an error CANCELLED, of a
# request that the HTTP layer cancelled as the dock left the tree, reaches
# it as any failure does.
func _request(c, handler: Callable) -> void:
	_call = c
	# The call's ID, not the call, which its own signal would then hold.
	c.finished.connect(_on_answered.bind(c.get_instance_id(), handler))


func _on_answered(r: Dictionary, call_id: int, handler: Callable) -> void:
	if _cancelled or _call == null or _call.get_instance_id() != call_id:
		return
	_call = null
	handler.call(r)


func _start_download(c, handler: Callable) -> void:
	_request(c, handler)


# _end tells the cache that the fetch no longer runs, once.
func _end() -> void:
	if _running:
		_running = false
		_cache.fetch_ended()


func _prune(also: Array) -> void:
	var kept: Array = _kept.call() if _kept.is_valid() else []
	kept.append_array(also)
	_cache.prune(_target.project_id, _retention, kept)


# _export_path returns the path of the export of the release snapshot_id of
# the target's project, or of its working draft for "", at the version of
# the fetch.
func _export_path(snapshot_id: String) -> String:
	if snapshot_id == "":
		return "/api/v1/projects/%s/draft/export?schema=%d" % [_target.project_id, _schema]
	return "/api/v1/projects/%s/snapshots/%s/export?schema=%d" % [_target.project_id, snapshot_id, _schema]


# _manifest reads the game's manifest, as a pull reads one, or {"ok": false}
# where it is not there, or cannot be read as one, or the fetch is of the
# target alone.
func _manifest() -> Dictionary:
	if _manifest_path == "":
		return {"ok": false}
	var f := FileAccess.open(_manifest_path, FileAccess.READ)
	if f == null:
		return {"ok": false}
	return Manifest.parse(Disk.text_of(f.get_buffer(f.get_length())))
