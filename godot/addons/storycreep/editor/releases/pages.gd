@tool
extends RefCounted

## A list of the Storycreep API that the Releases tab reads (PRD FR-GODOT-02,
## FR-API-04): the token's workspaces (GET /api/v1/workspaces), a
## workspace's projects (GET /api/v1/workspaces/{id}/projects), or a
## project's releases, its ready snapshots, newest first
## (GET /api/v1/projects/{id}/snapshots?status=ready), each of them metadata
## alone, which reads no file of a snapshot (FR-SYNC-03). A list is read
## through an API client (api_client.gd), with the token of its connection,
## a page at a time, each awaiting the last, and nothing is tried again
## (FR-GODOT-01 AC2): a list read whole follows each page's next_cursor, up to
## max_pages pages, after which the cursor of the next says that the list
## goes on, and never to a cursor that it followed already, which would read
## its pages again, and is no answer of the API; it stops at the page that
## has an item that until, if given, is true of, as the headless pull's of
## the release that it looks for (cli/pull_command.gd); one read a page at a
## time stops after its page, whose next_cursor the tab reads the next with,
## as the developer asks.
##
## finished is emitted with the result once there is one: a Dictionary of
## "ok", and then "items", the items of the pages read, each as item_of reads
## it, and "next_cursor", the cursor of the page after them, or "" for none;
## or else a failure (failures.gd), of its not_found for a 404 not_found, and
## NOT_STORYCREEP for an answer that is not a page of the list's items, or
## whose cursor the read followed already.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

signal finished(result: Dictionary)

const Failures := preload("../connection/failures.gd")
const ConnectionSettings := preload("../connection/connection_settings.gd")

## The lists, by what their items are.
const WORKSPACES := "workspaces"
const PROJECTS := "projects"
const RELEASES := "releases"

## The most pages that a list read whole reads: of 200 items each, as the
## tab asks for, 10,000 workspaces or projects.
const MAX_PAGES := 50

## The counts of a release's entities, as the API names them (EntityCounts).
const COUNTS := ["boards", "nodes", "connections", "variables", "components"]

## The most pages that a list read whole reads, MAX_PAGES unless the tab
## sets another number.
var max_pages := MAX_PAGES
## Whether an item, as item_of reads one, is the one that a list read whole is
## read for, which reads no page after it, or none, for every item.
var until := Callable()
## Whether the read has finished, and its result once it has.
var done := false
var result := {}

var _client
var _path := ""
var _query := ""
var _kind := ""
var _whole := false
var _not_found := ""
var _call = null


## Makes the read of the list of kind, WORKSPACES, PROJECTS, or RELEASES, at
## path, under /api/v1/, through client, with the query's parameters, an
## Array of [name, value] pairs, in the order that they are sent, read whole
## if whole is set, and else a page at a time, whose 404 not_found is the
## failure not_found.
func _init(client, path: String, query: Array, kind: String, whole: bool, not_found: String) -> void:
	_client = client
	_path = path
	var parts := PackedStringArray()
	for pair in query:
		parts.append("%s=%s" % [pair[0], str(pair[1]).uri_encode()])
	_query = "&".join(parts)
	_kind = kind
	_whole = whole
	_not_found = not_found


## Reads the list from its first page, or from the page of cursor, a
## next_cursor that an earlier read of it returned, and then emits finished,
## unless the read is cancelled first.
func run(cursor: String = "") -> void:
	var items := []
	var followed := {}
	var pages := 0
	while true:
		var path := _path + "?" + _query
		if cursor != "":
			path += ("&" if _query != "" else "") + "cursor=" + cursor.uri_encode()
		_call = _client.get_json(path)
		var answer: Dictionary = await _call.finished
		_call = null
		if done:
			return
		if not answer.ok:
			_end(Failures.of(answer, _not_found))
			return
		var page := _page_of(answer.body)
		if page.is_empty():
			_end({"ok": false, "error": Failures.NOT_STORYCREEP, "call": answer})
			return
		items.append_array(page.items)
		pages += 1
		var next: String = page.next_cursor
		if not _whole or next == "" or pages >= max_pages or (until.is_valid() and page.items.any(until)):
			_end({"ok": true, "items": items, "next_cursor": next})
			return
		if followed.has(next):
			_end({"ok": false, "error": Failures.NOT_STORYCREEP, "call": answer})
			return
		followed[next] = true
		cursor = next


## Cancels the read, which then finishes with CANCELLED, unless it has
## finished already.
func cancel() -> void:
	if done:
		return
	var pending = _call
	_end({"ok": false, "error": Failures.CANCELLED})
	if pending != null:
		pending.cancel()


## Returns the item of a list of kind that value, an item of an answer's
## page, is, as the tab shows it, or {} if it is not one of the API's: a
## workspace's "id" and "name"; a project's "id", "name", and
## "workspace_id"; a release's "id", "project_id", "version", "note",
## "published_at", "published_by_name", "" for a former member, whose account
## is deleted, and "counts", of each of COUNTS, a ready snapshot's. The IDs
## are as the server writes them (ConnectionSettings.id_of).
static func item_of(kind: String, value) -> Dictionary:
	if typeof(value) != TYPE_DICTIONARY:
		return {}
	match kind:
		WORKSPACES:
			var id := _id(value, "id", "ws")
			if id == "" or typeof(value.get("name")) != TYPE_STRING:
				return {}
			return {"id": id, "name": value.name}
		PROJECTS:
			var id := _id(value, "id", "prj")
			var workspace := _id(value, "workspace_id", "ws")
			if id == "" or workspace == "" or typeof(value.get("name")) != TYPE_STRING:
				return {}
			return {"id": id, "name": value.name, "workspace_id": workspace}
		RELEASES:
			var id := _id(value, "id", "snp")
			var project := _id(value, "project_id", "prj")
			if id == "" or project == "" or typeof(value.get("status")) != TYPE_STRING or value.status != "ready" \
					or typeof(value.get("version")) != TYPE_STRING or value.version == "" \
					or typeof(value.get("note")) != TYPE_STRING or typeof(value.get("published_at")) != TYPE_STRING \
					or typeof(value.get("counts")) != TYPE_DICTIONARY:
				return {}
			var by = value.get("published_by_name", "")
			if typeof(by) != TYPE_STRING:
				return {}
			var counts := {}
			for name in COUNTS:
				var n = value.counts.get(name)
				if (typeof(n) != TYPE_FLOAT and typeof(n) != TYPE_INT) or n < 0 or n != floor(n):
					return {}
				counts[name] = int(n)
			return {"id": id, "project_id": project, "version": value.version, "note": value.note,
				"published_at": value.published_at, "published_by_name": by, "counts": counts}
	return {}


# _page_of returns the page that body is, {"items": its items, each as
# item_of reads it, "next_cursor": its cursor, or ""}, or {} if it is not
# one of the list's.
func _page_of(body) -> Dictionary:
	if typeof(body) != TYPE_DICTIONARY or typeof(body.get("items")) != TYPE_ARRAY or not body.has("next_cursor"):
		return {}
	var next = body.next_cursor
	if next == null:
		next = ""
	elif typeof(next) != TYPE_STRING or next == "":
		return {}
	var items := []
	for value in body.items:
		var item := item_of(_kind, value)
		if item.is_empty():
			return {}
		items.append(item)
	return {"items": items, "next_cursor": next}


# _id returns the ID at key of value, of the type whose prefix is prefix, as
# the server writes it, or "" if it is not one.
static func _id(value: Dictionary, key: String, prefix: String) -> String:
	if typeof(value.get(key)) != TYPE_STRING:
		return ""
	return ConnectionSettings.id_of(value[key], prefix)


func _end(r: Dictionary) -> void:
	if done:
		return
	done = true
	result = r
	finished.emit(r)
