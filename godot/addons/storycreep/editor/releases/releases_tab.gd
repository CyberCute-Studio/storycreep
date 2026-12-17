@tool
extends ScrollContainer

## The Releases tab of the Storycreep dock (PRD FR-GODOT-02, FR-SYNC-03,
## §7.5, §8.2): the workspaces that the connection's token reads, a
## workspace's projects, and a project's releases, newest first, each with
## its version, when it was published and by whom, its note, and its entity
## counts, with the release that the game's files pin marked (local_pin.gd),
## and whether a newer release exists. Use this project makes a listed
## project the connection's (ConnectionTab.use_project).
##
## Every request is asynchronous, through the dock's HTTP layer, so the editor
## never waits for the network, and Cancel stops whichever runs (AC2). The
## workspaces and the projects are read with the token of the connection
## that the Connection tab shows, its project's or else its instance's
## (DeveloperSettings.token_for), and a project's releases with the token of
## that project, so that no project's token is sent for another's
## (FR-GODOT-01 AC5). A project other than the connection's that has no
## token, or whose token the instance refuses, says where its token is
## saved, which the Connection tab does not save for it: for every project
## of the instance, or for it once Use this project makes it the
## connection's. A change of the connection cancels the tab's requests,
## whose late answers then show nothing, and empties its lists. Nothing is
## read but on the developer's action, nor tried again when it fails
## (FR-GODOT-01 AC2): Refresh reads the lists, picking the connection's
## workspace and project where they are listed, and picking another, or the
## one picked again, as after a read of it failed, reads its own, and Show
## older releases the next page of releases, below those shown. A list of
## more projects than a read lists whole (pages.gd) says that it shows the
## first of them; a token lists its own workspace alone. An instance
## admin's token, of a workspace that they act in as its owner without being
## a member of it, is shown no workspace (listWorkspaces), so the tab then
## reads the projects of the workspace that the connection names, which it
## shows by its ID, as the Connection tab shows a workspace that the token's
## owner does not read.
##
## Check for updates reads the newest release of the connection's project
## (GET /api/v1/projects/{id}/snapshots?status=ready&limit=1, §7.5), and says
## how the game's files stand against it, as "Release 1.4.0 available —
## currently pinned to 1.3.0". The developer may have it checked
## automatically (FR-SYNC-03): off until they turn it on, as their editor
## settings keep it (DeveloperSettings.check_for_updates), and then when the
## editor opens the project (opened) and whenever it regains focus (focused),
## at most once every check_interval_seconds, of the connection that the
## editor's scan of the project's files then finds, which ends after the
## focus: a checkout of another branch may change the connection settings'
## file, which cancels the check of the old connection, and the connection
## that the file names is checked in its place (connection_reloaded); a
## change of the connection starts no check of its own, nor the interval
## anew; an automatic check that fails makes no other until the developer
## checks, or reads the releases of the connection's project, which says how
## the files stand as a check does, or the connection changes
## (ConnectionTab.changed), so that nothing loops; one that the HTTP layer
## or a change of the connection cancels read nothing, and is not counted
## against the interval; and one that finds a release
## that the files do not hold says so in the Output panel too, once for each
## release, unless the developer turned the automatic check off while it
## ran. A check, and every read of the tab, is of metadata alone: no file of
## a release is downloaded, and nothing is written into the game, which only
## the developer's apply does (FR-SYNC-03 AC1, AC2). The tab's actions that
## reach the network are disabled while the dock's are (FR-GODOT-10), and so
## is the automatic check.
##
## Review changes fetches the release that the developer selected, of the
## connection's project, into the snapshot cache (§7.5 step 3, FR-SYNC-08),
## unless the cache holds it already, whole, at the version of the published
## format that the instance and the addon both read, the newest, which it
## negotiates first, reading the instance's at GET /version, and refuses
## where they read none in common, naming the side to update with both
## ranges, before anything is downloaded or written (pull/negotiation.gd,
## FR-SYNC-07 AC1, AC2): the export of its files at that version
## (GET /api/v1/projects/{id}/snapshots/{snapshot}/export?schema=n), with that
## project's token, asynchronous, with Cancel, which the cache keeps only
## once the archive passed every check (pull/archive.gd), as one whose
## expressions are of a newer version of the language than the addon's does
## not (FR-EXPR-04 AC4), and prunes to the developer's retention, never
## pruning the release that the files pin, nor the one fetched. Where the
## game's files are at another version, the release that they pin is fetched
## at that version too, so that the diff compares the two at one version,
## and where it cannot be, the Changes tab compares the files one by one,
## labelled as a schema upgrade whose entity diff is unavailable, and says
## why (pull/review_fetch.gd, §7.5 step 4, FR-SYNC-07 AC4). It then
## re-hashes the game's files against their
## manifest, and lists each that an apply of the release would overwrite that
## was changed by hand, as "3 files in res://storycreep/ were modified locally
## and will be overwritten" (pull/local_files.gd, FR-SYNC-04), again as the
## project's files change, as long as the review is shown. Nothing under
## res:// is written. The Changes tab shows the diff of the release, which
## review_changed tells the dock of, as a review ends, is dropped, or finds
## the game's files again (changes/changes_tab.gd), whose Apply follows it,
## with its confirmation (pull/confirmation.gd, pull/apply.gd). A review
## is of the connection's project alone, whose releases a game pulls.
##
## Roll back to… lists the releases of the connection's project that the
## game held before, as the local version index records them
## (pull/version_index.gd), those applied last first, but the one that the
## files pin, and reviews the one that the developer picks through the same
## flow, whose diff then describes the reverse change (FR-SYNC-05 AC2): from
## the cache, at the version that it holds the release at, where it holds it
## whole, without reaching the instance, so that a rollback with a warm cache
## needs no network (AC1, §7.6), and else downloaded as Review changes
## downloads a release; with neither, it says so, and changes nothing. The
## list is read from the index as the menu opens, and needs no network.
##
## Pull working draft, apart from the rest and in the editor's warning
## colour, fetches the connection's project's working draft as it is now
## (GET /api/v1/projects/{id}/draft/export?schema=n), which needs a token of
## project:read, into the cache, which keeps one draft of each project, and
## reviews it through the same flow (§7.8, FR-SYNC-06): its Apply opens a
## confirmation of its own, which names the project and when the draft was
## exported (AC1), and the dock then shows that the game holds draft data
## (AC4), which no release pins.
##
## The tab scrolls, as the Connection tab does, so that its controls never
## hold the editor's bottom panel taller than the developer makes it.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const ApiClient := preload("../connection/api_client.gd")
const ConnectionSettings := preload("../connection/connection_settings.gd")
const DeveloperSettings := preload("../connection/developer_settings.gd")
const Failures := preload("../connection/failures.gd")
const Timestamps := preload("../timestamps.gd")
const Pages := preload("pages.gd")
const LocalPin := preload("local_pin.gd")
const SchemaVersions := preload("../../runtime/schema_versions.gd")
const SnapshotCache := preload("../pull/snapshot_cache.gd")
const LocalFiles := preload("../pull/local_files.gd")
const PathRules := preload("../pull/path_rules.gd")
const FetchText := preload("../pull/fetch_text.gd")
const ReviewFetch := preload("../pull/review_fetch.gd")
const Negotiation := preload("../pull/negotiation.gd")
const VersionIndex := preload("../pull/version_index.gd")
const Manifest := preload("../pull/manifest.gd")
const Disk := preload("../pull/disk.gd")

## Emitted when the review that the tab shows changes (last_review): fresh as
## a review of the developer's ends, with the release in the cache, and not
## as a review is dropped, as when another review starts, the cache no
## longer holds its release, or the connection changes, nor as it finds the
## game's files again (reload_pin).
signal review_changed(fresh: bool)

## How many workspaces or projects a page of their list holds, the most
## that the API gives.
const LIST_LIMIT := 200
## The least time between two automatic checks, in seconds: 15 minutes.
const CHECK_INTERVAL := 900.0
## The failures of a read of the tab's that every call's do not cover: the
## workspace or the project is not one that the token reads, or the release
## is not one that the instance has, or that the token reads.
const WORKSPACE_NOT_FOUND := "workspace_not_found"
const PROJECT_NOT_FOUND := "project_not_found"
const RELEASE_NOT_FOUND := FetchText.RELEASE_NOT_FOUND
## The largest export of a release that a review downloads, in bytes, and how
## long its download may take, in seconds: a release whose files the
## instance takes, its assets among them, over a slow link.
const EXPORT_LIMIT := FetchText.EXPORT_LIMIT
const EXPORT_SECONDS := FetchText.EXPORT_SECONDS

## How many releases a page of their list holds.
var page_size := 50
## The most pages that a list of workspaces or projects is read whole of.
var list_pages := Pages.MAX_PAGES
## The least time between two automatic checks, in seconds.
var check_interval_seconds := CHECK_INTERVAL

var _messages
var _settings
# _http and _connection are the dock's HTTP layer and Connection tab,
# untyped, since a Node has none of their methods.
var _http
var _connection
var _network_allowed := true
var _user_agent := ""
var _manifest_path := LocalPin.PATH
var _cache = null
var _index_path := VersionIndex.PATH
var _versions = null

# _pin is the files' pin, as LocalPin.read returns it.
var _pin := {}
# _instance is the instance of the lists, as ConnectionSettings.instance_of
# returns it, and _lister the API client that read its workspaces and
# projects, of the connection's token, or null before a refresh.
var _instance := {}
var _lister = null
var _workspaces: Array = []
var _projects: Array = []
var _releases: Array = []
var _next_cursor := ""
var _workspace_id := ""
var _project_id := ""
# _read is the read of a list that runs, and _check the check for updates,
# each a read of pages.gd, or null, and _check_automatic whether the check is
# an automatic one.
var _read = null
var _check = null
var _check_automatic := false
# _note is what the tab says of the projects that it lists, "" for nothing:
# that the workspace has more than it lists.
var _note := ""
# _newest is the newest release of the project _newest_of, as the last check
# or the first page of its releases read it, {} for none, or null while it
# is not known.
var _newest = null
var _newest_of := ""
# _automatic_at is when the last automatic check started, in the ticks of
# Time.get_ticks_msec, or -1 for none yet, _automatic_before what it was
# before the check that runs started, which a check that the HTTP layer or a
# change of the connection cancels puts back, _owed whether the last change
# of the connection cancelled an automatic check, which the connection that
# the file then names is owed (connection_reloaded), and _paused whether one
# failed since the developer last checked.
var _automatic_at := -1
var _automatic_before := -1
var _owed := false
var _paused := false
# _reported are the IDs of the releases that an automatic check said were
# available in the Output panel, and _printed the lines that it printed there.
var _reported := {}
var _printed: Array = []
var _result_failed := false
var _update_failed := false
# _selected is the ID of the release that the developer selected, or "",
# _fetch the fetch of what a review compares, a ReviewFetch, or null, and
# _review what the last review found: {"project_id", "kind", one of
# ReviewFetch's, "release", the release that it is of, {"id", "version"},
# or, for the draft, {"id": "", "version": "", "pulled_at", "project_name"},
# "entry", the cache's entry, as SnapshotCache.lookup returns one, "schema",
# the version of the format that it is at, "from", the directory of the
# game's own release at that version in the cache, or "" for the game's
# files, "fallback", "" or why the Changes tab compares the files one by one,
# "fallback_text", what it says of that, "game", the game's manifest as the
# review found it, as Manifest.parse reads it, "local", the game's files,
# as LocalFiles.check returns them, and "known", the hashes of the files that
# its checks read}, or {}; _rollbacks the entries of the version index that
# Roll back to… lists.
var _selected := ""
var _fetch = null
var _review := {}
var _review_failed := false
var _rollbacks: Array = []

var _box := VBoxContainer.new()
var _workspace_label := Label.new()
var _workspace := OptionButton.new()
var _project_label := Label.new()
var _project := OptionButton.new()
var _refresh := Button.new()
var _cancel := Button.new()
var _use := Button.new()
var _pin_label := Label.new()
var _update_label := Label.new()
var _result_label := Label.new()
var _tree := Tree.new()
var _older := Button.new()
var _check_button := Button.new()
var _automatic := CheckBox.new()
var _review_button := Button.new()
var _review_label := Label.new()
var _rollback := MenuButton.new()
var _draft := Button.new()
var _draft_label := Label.new()


func _init() -> void:
	horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	# The box fills the tab, and the list of releases what the box leaves.
	_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_box.size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_child(_box)
	var lists := HFlowContainer.new()
	_box.add_child(lists)
	_workspace.custom_minimum_size.x = 160
	_project.custom_minimum_size.x = 200
	for option in [_workspace, _project]:
		option.clip_text = true
		# Picking the entry that is picked already reads it again, as after a
		# read of it that failed.
		option.set("allow_reselect", true)
	for control in [_workspace_label, _workspace, _project_label, _project, _refresh, _cancel, _use]:
		lists.add_child(control)
	for label in [_pin_label, _update_label, _result_label]:
		label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		label.custom_minimum_size.x = 240
		_box.add_child(label)
	_tree.columns = 5
	_tree.hide_root = true
	_tree.column_titles_visible = true
	_tree.select_mode = Tree.SELECT_ROW
	_tree.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_tree.custom_minimum_size.y = 120
	for column in 5:
		_tree.set_column_expand(column, true)
		_tree.set_column_clip_content(column, true)
	_tree.set_column_expand_ratio(3, 3)
	_tree.set_column_expand_ratio(4, 2)
	_box.add_child(_tree)
	var checks := HFlowContainer.new()
	for control in [_review_button, _rollback, _older, _check_button, _automatic]:
		checks.add_child(control)
	# A button wraps its text from Godot 4.3, and this script parses in 4.2.
	_automatic.set("autowrap_mode", TextServer.AUTOWRAP_WORD_SMART)
	_automatic.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_box.add_child(checks)
	_review_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_review_label.custom_minimum_size.x = 240
	_box.add_child(_review_label)
	# Pull working draft stands apart from the releases, below a line, in the
	# editor's warning colour (_color), with what it does beside it.
	_box.add_child(HSeparator.new())
	var draft_row := HFlowContainer.new()
	_draft_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_draft_label.custom_minimum_size.x = 240
	_draft_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	draft_row.add_child(_draft)
	draft_row.add_child(_draft_label)
	_box.add_child(draft_row)
	_rollback.flat = false
	_rollback.about_to_popup.connect(_list_rollbacks)
	_rollback.get_popup().id_pressed.connect(_on_rollback_picked)
	_draft.pressed.connect(pull_draft)
	_workspace.item_selected.connect(func(index: int): select_workspace(_workspaces[index].id))
	_project.item_selected.connect(func(index: int): select_project(_projects[index].id))
	_refresh.pressed.connect(refresh)
	_cancel.pressed.connect(cancel)
	_use.pressed.connect(use_project)
	_older.pressed.connect(show_older)
	_check_button.pressed.connect(check_for_updates)
	_automatic.toggled.connect(set_check_automatically)
	_review_button.pressed.connect(review_changes)
	_tree.item_selected.connect(_on_row_selected)


## Shows the tab in the messages given, with the tokens and the settings of
## settings, a DeveloperSettings, requests through http, a node of the HTTP
## layer, which send the User-Agent header user_agent, the network actions
## enabled if network_allowed is set, the connection that connection, the
## dock's Connection tab, shows, the pin of the manifest at manifest_path,
## the releases that a review fetches kept in cache, a SnapshotCache, or,
## without it, one of its own, the releases that the game held before in
## the version index at index_path, and the versions of the published format
## that versions, a StorycreepSchemaVersions, or a new one, reads.
func setup(messages, settings, http, network_allowed: bool, user_agent: String, connection,
		manifest_path: String = LocalPin.PATH, cache = null, index_path: String = VersionIndex.PATH,
		versions = null) -> void:
	_messages = messages
	_settings = settings
	_http = http
	_network_allowed = network_allowed
	_user_agent = user_agent
	_connection = connection
	_manifest_path = manifest_path
	_cache = cache if cache != null else SnapshotCache.new()
	_index_path = index_path
	_versions = versions if versions != null else SchemaVersions.new()
	if not _cache.changed.is_connected(_on_cache_changed):
		_cache.changed.connect(_on_cache_changed)
	_workspace_label.text = messages.t("releases.workspace")
	_project_label.text = messages.t("releases.project")
	_refresh.text = messages.t("releases.refresh")
	_cancel.text = messages.t("releases.cancel")
	_use.text = messages.t("releases.use")
	_use.tooltip_text = messages.t("releases.use.tooltip")
	_older.text = messages.t("releases.older")
	_check_button.text = messages.t("releases.check")
	_automatic.text = messages.t("releases.automatic", {"minutes": int(CHECK_INTERVAL / 60.0)})
	_review_button.text = messages.t("pull.review")
	_rollback.text = messages.t("rollback.button")
	_rollback.tooltip_text = messages.t("rollback.tooltip")
	_draft.text = messages.t("draft.button")
	_draft.tooltip_text = messages.t("draft.tooltip")
	_draft_label.text = messages.t("draft.hint")
	var titles := [messages.t("releases.column.version"), messages.t("releases.column.published"),
		messages.t("releases.column.by"), messages.t("releases.column.note"), messages.t("releases.column.contents")]
	for column in 5:
		_tree.set_column_title(column, titles[column])
	if not network_allowed:
		for button in [_refresh, _check_button, _older, _use, _review_button, _draft]:
			button.tooltip_text = messages.t("connection.network_disabled")
	_automatic.set_pressed_no_signal(settings.check_for_updates())
	if not connection.changed.is_connected(_on_connection_changed):
		connection.changed.connect(_on_connection_changed)
	_on_connection_changed()
	_read_pin()


## Reads the token's workspaces, then the projects of the connection's
## workspace, or of the first, then the releases of the connection's
## project, or of the first, and returns the read that runs, or null if
## there is none to make: the Connection tab shows no instance URL, or the
## dock's network actions are disabled.
func refresh():
	if not _network_allowed:
		return null
	var shown: Dictionary = _connection.shown()
	if shown.instance.error != "":
		_stop_read()
		_show_result(_messages.t("releases.needs_url"), true)
		return null
	_stop_read()
	_instance = shown.instance
	_lister = ApiClient.new(_http, _settings, _instance, shown.project, _user_agent, _messages.locale)
	_workspaces = []
	_projects = []
	_releases = []
	_next_cursor = ""
	_workspace_id = ""
	_project_id = ""
	_note = ""
	_show_lists()
	_show_result(_messages.t("releases.reading.workspaces", {"url": _instance.url}), false)
	return _start(Pages.new(_lister, "/api/v1/workspaces", [["limit", LIST_LIMIT]], Pages.WORKSPACES, true,
			Failures.NOT_STORYCREEP), _on_workspaces, "")


## Shows the projects of the listed workspace workspace_id, as the developer
## picks it, and the releases of the connection's project among them, or of
## the first, which cancels the read that runs.
func select_workspace(workspace_id: String) -> void:
	if _lister == null or not _listed(_workspaces, workspace_id) or not _network_allowed:
		return
	_stop_read()
	_workspace_id = workspace_id
	_read_projects()


## Shows the releases of the listed project project_id, as the developer
## picks it, which cancels the read that runs.
func select_project(project_id: String) -> void:
	if _lister == null or not _listed(_projects, project_id) or not _network_allowed:
		return
	_stop_read()
	_project_id = project_id
	_releases = []
	_next_cursor = ""
	_show_lists()
	_read_releases("")


## Reads the next page of the releases that the tab shows, the older ones,
## and returns the read, or null if there is none or a read runs.
func show_older():
	if _next_cursor == "" or _read != null or not _network_allowed:
		return null
	return _read_releases(_next_cursor)


## Makes the project that the tab shows the releases of the connection's
## project, as the Connection tab's use_project does, which writes it to the
## connection settings' file, and then reads the lists again, for the
## connection that it now is. A file that is not written leaves the
## connection and the lists as they were, and the tab shows why. Returns what
## use_project returned, or {} if the tab shows no project.
func use_project() -> Dictionary:
	var project := _listed_item(_projects, _project_id)
	if project.is_empty():
		return {}
	var out: Dictionary = _connection.use_project(project.id, project.workspace_id)
	if not out.ok:
		_show_result(out.text, true)
		return out
	refresh()
	return out


## Starts a check for updates of the connection's project, as the developer
## asks for one, and returns it, or null if there is none to make: the
## Connection tab shows no connection, or the dock's network actions are
## disabled. It makes automatic checks again after one failed.
func check_for_updates():
	if not _network_allowed:
		return null
	var shown: Dictionary = _connection.shown()
	if shown.instance.error != "" or shown.project == "":
		_stop_check()
		_show_update(_messages.t("releases.check.needs_connection"), true)
		return null
	_paused = false
	return _start_check(shown, false)


## Cancels the tab's read, its check, and its review's fetch, whichever
## runs, and shows that they were cancelled.
func cancel() -> void:
	if _stop_read():
		_show_result(_messages.t("releases.cancelled"), false)
	if _stop_check():
		_show_update(_messages.t("releases.check.cancelled"), false)
	if _stop_fetch():
		_show_review(_messages.t("pull.cancelled"), false)


## Selects the listed release release_id, as the developer does by clicking
## its row, which Review changes then fetches.
func select_release(release_id: String) -> void:
	var root := _tree.get_root()
	if root == null:
		return
	var items := root.get_children()
	for i in mini(items.size(), _releases.size()):
		if _releases[i].id == release_id:
			items[i].select(0)
			_selected = release_id
	_update_controls()


## Reviews the release that the developer selected, of the connection's
## project, as Review changes does: negotiates the version of the published
## format, fetches the release into the snapshot cache at it, unless the
## cache holds it already, whole, and the game's own release at it where the
## files are at another, and lists the game's files that an apply of it
## would overwrite that were changed by hand (pull/review_fetch.gd). Returns
## the fetch, a ReviewFetch, whose finished tells what it found, which the
## tab then shows, or null where there is none to make: no release of the
## connection's project is selected, or the dock's network actions are
## disabled. A review cancels the fetch of the one before.
func review_changes():
	var release := _listed_item(_releases, _selected)
	if release.is_empty() or not _network_allowed or _project_id != _connection.shown().project:
		return null
	return _start_review(ReviewFetch.KIND_RELEASE, _project_id, release)


## The releases that Roll back to… lists, each {"snapshotId", "version",
## "schemaVersion", "appliedAt"}, as the version index records them, those
## applied last first: the releases of the connection's project that the
## game held before, but the one that the files pin, and any whose ID is not
## a release's as the server writes it, as of a line of the index changed by
## hand, which a rollback's request would name. Reads the index.
func rollback_versions() -> Array:
	var project: String = _connection.shown().project if _connection != null else ""
	if project == "":
		return []
	var out := []
	for entry in VersionIndex.history(project, _index_path):
		if ConnectionSettings.id_of(entry.snapshotId, "snp") != entry.snapshotId:
			continue
		if not (_pin.get("state", "") == LocalPin.RELEASE and _pin.project_id == project
				and _pin.snapshot_id == entry.snapshotId):
			out.append(entry)
	return out


## Rolls the game's files back to the release snapshot_id of the connection's
## project that the game held before, as Roll back to… does with the release
## that the developer picks: reviews it through the same flow as Review
## changes, whose diff then describes the reverse change (FR-SYNC-05), from
## the cache where it holds the release whole, without reaching the
## instance, and else downloaded, as review_changes does. Returns the fetch,
## a ReviewFetch, or null where the version index lists no such release of
## the connection's project, which the tab then says.
func roll_back(snapshot_id: String):
	var project: String = _connection.shown().project
	for entry in rollback_versions():
		if entry.snapshotId == snapshot_id:
			return _start_review(ReviewFetch.KIND_ROLLBACK, project, {"id": snapshot_id,
				"version": String(entry.version)})
	_show_review(_messages.t("rollback.unknown"), true)
	return null


## Pulls the connection's project's working draft, as Pull working draft
## does: negotiates the version of the published format, fetches the draft
## as it is now into the cache, which keeps one draft of each project, and
## reviews it through the same flow (§7.8, FR-SYNC-06). Returns the fetch, a
## ReviewFetch, or null where there is none to make: the connection names
## no project or instance, or the dock's network actions are disabled.
func pull_draft():
	var shown: Dictionary = _connection.shown()
	if not _network_allowed or shown.project == "" or shown.instance.error != "":
		return null
	return _start_review(ReviewFetch.KIND_DRAFT, shown.project, {"id": "", "version": ""})


## Whether Roll back to… and Pull working draft are enabled.
func rollback_enabled() -> bool:
	return not _rollback.disabled


func draft_enabled() -> bool:
	return not _draft.disabled


## Whether Pull working draft is shown apart from the releases' actions, in
## the editor's warning colour, as FR-SYNC-06 AC1 asks: its own row, below a
## line, and not among the releases' actions.
func draft_distinct() -> bool:
	var warning := get_theme_color("warning_color", "Editor")
	return _draft.get_parent() != _review_button.get_parent() and _draft.has_theme_color_override("font_color") \
			and _draft.get_theme_color("font_color") == warning and _draft.get_theme_color("font_color") \
			!= _review_button.get_theme_color("font_color")


# _start_review starts the fetch of a review of kind of release, of the
# project project_id, and shows it: the fetch of the review before is
# cancelled, and its review dropped.
func _start_review(kind: String, project_id: String, release: Dictionary):
	_stop_fetch()
	_review = {}
	review_changed.emit(false)
	var shown: Dictionary = _connection.shown()
	var instance: Dictionary = shown.instance
	var client = null
	if _network_allowed and instance.error == "":
		client = ApiClient.new(_http, _settings, instance, project_id, _user_agent, _messages.locale)
	_fetch = ReviewFetch.new(client, _cache, _versions, kept_releases, _settings.cache_retention())
	var fetch = _fetch
	# The fetch's ID, not the fetch, which its own signal would then hold.
	fetch.finished.connect(_on_fetched.bind(fetch.get_instance_id(), kind, project_id, release, instance))
	_show_review(_messages.t("pull.fetching", {"version": String(release.version), "target": _target(kind)}), false)
	fetch.start({"kind": kind, "project_id": project_id, "snapshot_id": String(release.id)}, _manifest_path)
	_update_controls()
	return fetch


## Turns the automatic check for updates on, as the developer does with the
## tab's checkbox, or off.
func set_check_automatically(on: bool) -> void:
	_settings.set_check_for_updates(on)
	_automatic.set_pressed_no_signal(on)
	if on:
		_paused = false


## Checks for updates automatically, if the developer turned that on, as the
## editor opens the project.
func opened() -> void:
	_check_automatically()


## Checks for updates automatically, if the developer turned that on, and
## the last automatic check started check_interval_seconds ago or more, as
## the editor regains focus.
func focused() -> void:
	_check_automatically()


## Checks for updates automatically, if the developer turned that on, as the
## dock reads the connection settings' file again and finds that it changed,
## as when the editor, regaining focus, scans the project's files and finds
## a checkout of another branch, if the change cancelled the automatic check
## of the old connection that the focus, or the opening of the project,
## started: the connection that the file now names is checked in its place.
## A change that cancelled none, as of a file that the developer saves in the
## editor, checks nothing, and a file that changed in another key alone
## changes no connection (ConnectionTab.changed), for which the dock does not
## call this.
func connection_reloaded() -> void:
	if _owed:
		_check_automatically()


## Reads the manifest of the game's files again, as when a pull or a checkout
## of another branch changed them, and shows their pin, if it changed: one
## that did not, as on every save of a scene, leaves the releases' rows as the
## developer scrolled and selected them. The files that the review shown
## would overwrite are checked again, since a change of the project's files
## may have changed them too, re-hashing those whose modified time or size
## changed (LocalFiles.check), once the cache still holds its release, which
## another checkout of the game, which shares user://, may have cleared.
func reload_pin() -> void:
	if _read_pin() and _newest != null:
		_show_status(false)
	_on_cache_changed()
	if not _review.is_empty():
		_review.local = LocalFiles.check(_manifest_path, _review.entry.manifest.files.keys(), _review.known)
		if not _follow_game():
			return
		_show_reviewed()
		review_changed.emit(false)


## What the tab shows: the files' pin, how they stand against the newest
## release, the result of the last read, the listed workspaces' and
## projects' names, and the releases' rows, each the texts of its columns,
## and which of them is the pinned release, or -1.
func pin_text() -> String:
	return _pin_label.text


func update_text() -> String:
	return _update_label.text


func review_text() -> String:
	return _review_label.text


## What the last review found, as review_changes says, or {} while none is
## shown.
func last_review() -> Dictionary:
	return _review


## The IDs of the releases that the cache's retention never prunes: the one
## that the game's files pin, and the one whose review is shown. The pin is
## read from the files' manifest again, not taken from what the tab shows,
## which the dock reads once the editor finds that the project's files
## changed: a checkout of another branch, while the editor is not in focus,
## may have changed it before a review's download ends.
func kept_releases() -> Array:
	var out := []
	var pin := LocalPin.read(_manifest_path)
	if pin.state == LocalPin.RELEASE:
		out.append(pin.snapshot_id)
	if not _review.is_empty() and String(_review.release.id) != "":
		out.append(_review.release.id)
	return out


func result_text() -> String:
	return _result_label.text


func workspace_names() -> Array:
	return _names(_workspaces)


func project_names() -> Array:
	return _names(_projects)


func selected_workspace() -> String:
	return _workspace_id


func selected_project() -> String:
	return _project_id


func release_rows() -> Array:
	var out := []
	var root := _tree.get_root()
	if root == null:
		return out
	for item in root.get_children():
		var row := []
		for column in 5:
			row.append(item.get_text(column))
		out.append(row)
	return out


func pinned_row() -> int:
	for i in _releases.size():
		if _is_pinned(_releases[i]):
			return i
	return -1


## Whether the tab's Cancel is enabled, which it is while a read or a check
## runs, and its other controls.
func cancel_enabled() -> bool:
	return not _cancel.disabled


func refresh_enabled() -> bool:
	return not _refresh.disabled


func check_enabled() -> bool:
	return not _check_button.disabled


func older_enabled() -> bool:
	return _older.visible and not _older.disabled


func use_enabled() -> bool:
	return not _use.disabled


func review_enabled() -> bool:
	return not _review_button.disabled


func checks_automatically() -> bool:
	return _automatic.button_pressed


## The lines that the tab printed to the Output panel, in order.
func printed() -> Array:
	return _printed.duplicate()


func _check_automatically() -> void:
	_owed = false
	if not _network_allowed or not _settings.check_for_updates() or _paused or _check != null:
		return
	var now := Time.get_ticks_msec()
	if _automatic_at >= 0 and now - _automatic_at < int(check_interval_seconds * 1000.0):
		return
	var shown: Dictionary = _connection.shown()
	if shown.instance.error != "" or shown.project == "":
		return
	_automatic_before = _automatic_at
	_automatic_at = now
	_start_check(shown, true)


func _start_check(shown: Dictionary, automatic: bool):
	_stop_check()
	var client = ApiClient.new(_http, _settings, shown.instance, shown.project, _user_agent, _messages.locale)
	_check = Pages.new(client, "/api/v1/projects/%s/snapshots" % shown.project, [["status", "ready"], ["limit", 1]],
			Pages.RELEASES, false, PROJECT_NOT_FOUND)
	var check = _check
	_check_automatic = automatic
	_newest = null
	_show_update(_messages.t("releases.checking", {"url": shown.instance.url}), false)
	# The check's ID, not the check, which its own signal would then hold, and
	# which would never be freed.
	check.finished.connect(_on_checked.bind(check.get_instance_id(), shown, automatic))
	_update_controls()
	check.run()
	return check


func _on_checked(r: Dictionary, check_id: int, shown: Dictionary, automatic: bool) -> void:
	if _check == null or _check.get_instance_id() != check_id:
		return
	_check = null
	_update_controls()
	# The HTTP layer cancels its requests as the dock leaves the tree, which
	# is no failure of the check's, and pauses nothing; an automatic check
	# that it cancelled read nothing, and is not counted against the interval.
	if r.get("error", "") == Failures.CANCELLED:
		_show_update(_messages.t("releases.check.cancelled"), false)
		if automatic:
			_automatic_at = _automatic_before
		return
	if r.ok and not _of_project(r.items, shown.project):
		r = {"ok": false, "error": Failures.NOT_STORYCREEP, "call": {}}
	if not r.ok:
		_show_update(_failure_text(r, shown.instance, shown.project), true)
		if automatic:
			_paused = true
		return
	_newest = r.items[0] if not r.items.is_empty() else {}
	_newest_of = shown.project
	_read_pin()
	# A check that the developer turned off while it ran prints nothing.
	_show_status(automatic and _settings.check_for_updates())


func _on_fetched(r: Dictionary, fetch_id: int, kind: String, project_id: String, release: Dictionary,
		instance: Dictionary) -> void:
	if _fetch == null or _fetch.get_instance_id() != fetch_id:
		return
	_fetch = null
	_update_controls()
	if not r.ok:
		var cancelled: bool = r.get("r", {}).get("error", "") == Failures.CANCELLED
		_show_review(_review_failure_text(r, kind, release, project_id, instance), not cancelled)
		return
	var entry: Dictionary = r.entry
	if kind == ReviewFetch.KIND_DRAFT:
		release = {"id": "", "version": "", "pulled_at": entry.manifest.pulled_at,
			"project_name": entry.manifest.project_name}
	_reviewed(kind, release, project_id, entry, r)


# _reviewed shows the review that the fetch fetched found, of the game's files
# as their manifest was as it found them (game), which they may no longer be,
# as after a checkout during the fetch: the review then follows them, as it
# does as the dock reads them again (reload_pin).
func _reviewed(kind: String, release: Dictionary, project_id: String, entry: Dictionary, fetched: Dictionary) -> void:
	var known := {}
	var game: Dictionary = fetched.get("game", {"ok": false})
	_review = {"project_id": project_id, "kind": kind, "release": release, "entry": entry, "known": known,
		"schema": int(fetched.schema), "from": String(fetched.from), "fallback": String(fetched.fallback),
		"fallback_text": _fallback_text(fetched, game), "game": game,
		"local": LocalFiles.check(_manifest_path, entry.manifest.files.keys(), known)}
	if not _follow_game():
		return
	_show_reviewed()
	review_changed.emit(true)


# _follow_game has the review shown follow the game's files, which may now be
# another snapshot than the one that it compared, as after an apply or a
# checkout: the diff compares the target with them as the review compared the
# one before, at the review's version, the files themselves, or else their
# release at it, where the cache holds it. Where it does not, the review is
# dropped, the tab says to review it again, and it returns false.
func _follow_game() -> bool:
	var game := _game_manifest()
	if _identity(game) == _identity(_review.game):
		return true
	var side := _side_of(game)
	if side.is_empty():
		var version := String(_review.release.version)
		var target := _target(_review.kind)
		_review = {}
		_show_review(_messages.t("pull.review.files_changed", {"version": version, "target": target}), false)
		review_changed.emit(false)
		_update_controls()
		return false
	_review.game = game
	_review.from = side.from
	_review.fallback = side.fallback
	_review.fallback_text = _fallback_text(side, game)
	return true


# _show_reviewed shows what the review found: where the cache keeps the
# release, or the draft, that the Changes tab shows its diff, or compares the
# files one by one, and the game's files that an apply of it would
# overwrite.
func _show_reviewed() -> void:
	var text: String = _messages.t("pull.reviewed", {"version": String(_review.release.version),
		"path": ProjectSettings.globalize_path(_review.entry.path), "target": _target(_review.kind),
		"time": Timestamps.utc_minute(String(_review.release.get("pulled_at", "")))})
	if _review.fallback != "":
		text += "\n" + _messages.t("pull.reviewed.files")
	else:
		text += "\n" + _messages.t("pull.reviewed.changes")
	var local: String = LocalFiles.text(_messages, _review.local, _manifest_path.get_base_dir() + "/")
	_show_review(text + "\n" + local, false)


# _target returns the target of messages that name what a review is of:
# draft, rollback, or release.
static func _target(kind: String) -> String:
	return kind if kind in [ReviewFetch.KIND_DRAFT, ReviewFetch.KIND_ROLLBACK] else "release"


# _review_failure_text returns what the tab shows of the fetch of a review
# of kind of release, of the project project_id on instance, that failed
# with r, as ReviewFetch tells it.
func _review_failure_text(r: Dictionary, kind: String, release: Dictionary, project_id: String,
		instance: Dictionary) -> String:
	var version := String(release.version)
	var draft := kind == ReviewFetch.KIND_DRAFT
	var failure: Dictionary = r.r
	# The HTTP layer cancels its requests as the dock leaves the tree.
	if failure.get("error", "") == Failures.CANCELLED:
		return _messages.t("pull.cancelled")
	match String(r.stage):
		ReviewFetch.NO_NETWORK:
			return _messages.t("rollback.offline", {"version": version,
				"why": "disabled" if not _network_allowed else "no_url"})
		ReviewFetch.NEGOTIATE:
			if failure.get("error", "") == Negotiation.NO_COMMON:
				return Negotiation.text(_messages, failure)
			if kind == ReviewFetch.KIND_ROLLBACK and String(failure.get("error", "")) in ReviewFetch.UNREACHABLE:
				return _messages.t("rollback.offline", {"version": version, "why": "unreachable"})
			# A failure of /version, or an answer that names no range of
			# versions, which every Storycreep instance gives, carries its error:
			# of an instance that answers /version as no Storycreep does.
			return _failure_text(Failures.of(failure, Failures.NOT_STORYCREEP), instance, project_id)
		ReviewFetch.KEEP:
			return FetchText.archive(_messages, failure, version, _cache.dir, draft)
	var refused := FetchText.refusal(_messages, failure, version, int(r.get("schema", 0)), draft)
	if refused != "":
		return refused
	if draft and Failures.of(failure, PROJECT_NOT_FOUND).error == PROJECT_NOT_FOUND:
		return _messages.t("connection.error.project_not_found", {"project": project_id})
	return _failure_text(Failures.of(failure, RELEASE_NOT_FOUND), instance, project_id, EXPORT_SECONDS)


# _fallback_text returns what the Changes tab says of why a review, as
# ReviewFetch tells it in fetched, of the game whose manifest is game, as
# Manifest.parse reads it, compares the files one by one, or "".
func _fallback_text(fetched: Dictionary, game: Dictionary) -> String:
	var reason := String(fetched.fallback)
	if reason == "":
		return ""
	var failed: Dictionary = fetched.get("fallback_call", {})
	var version := String(game.get("version", ""))
	var detail := ""
	if reason == ReviewFetch.FALLBACK_FAILED:
		if failed.get("error", "") == "archive":
			detail = FetchText.archive(_messages, failed.kept, version, _cache.dir)
		else:
			detail = FetchText.refusal(_messages, failed, version, int(fetched.schema))
			if detail == "":
				detail = Failures.text(_messages, Failures.of(failed, RELEASE_NOT_FOUND), _connection.shown().instance,
						EXPORT_SECONDS, Failures.IN_OTHER_TAB)
	return _messages.t("changes.fallback.reason", {"reason": reason, "schema": int(fetched.schema),
		"version": version, "local": int(game.get("schema_version", 0)), "detail": detail})


# _side_of returns what the review shown compares the target with, where the
# game's files are now those whose manifest is game, as Manifest.parse reads
# it, as ReviewFetch finds it, but from the cache alone: {"from", "fallback",
# "schema", "fallback_call": {}}, or {} where the cache does not hold the
# files' release at the review's version, which only a review fetches.
func _side_of(game: Dictionary) -> Dictionary:
	var out := {"from": "", "fallback": "", "schema": _review.schema, "fallback_call": {}}
	if not game.ok or game.schema_version == _review.schema:
		return out
	if game.channel == Manifest.DRAFT:
		out.fallback = ReviewFetch.FALLBACK_DRAFT
		return out
	if game.project_id != _review.project_id:
		out.fallback = ReviewFetch.FALLBACK_OTHER_PROJECT
		return out
	var cached: Dictionary = _cache.lookup(game.project_id, game.snapshot_id, _review.schema)
	if not cached.ok:
		return {}
	out.from = cached.path
	return out


# _identity returns what tells the snapshot of a manifest, as Manifest.parse
# reads it, from another, as a review compares the game's files with its
# target.
static func _identity(m: Dictionary) -> Array:
	if not m.get("ok", false):
		return [false]
	return [true, m.project_id, m.channel, m.snapshot_id, m.pulled_at, m.schema_version]


# _game_manifest returns the game's manifest, as Manifest.parse reads it, or
# {"ok": false} where it is not there, or cannot be read as one.
func _game_manifest() -> Dictionary:
	var f := FileAccess.open(_manifest_path, FileAccess.READ)
	if f == null:
		return {"ok": false}
	return Manifest.parse(Disk.text_of(f.get_buffer(f.get_length())))


# _list_rollbacks lists the releases that Roll back to… offers, as its menu
# opens, from the version index as it is then.
func _list_rollbacks() -> void:
	_rollbacks = rollback_versions()
	var popup := _rollback.get_popup()
	popup.clear()
	if _rollbacks.is_empty():
		popup.add_item(_messages.t("rollback.none"), -1)
		popup.set_item_disabled(0, true)
		return
	for i in _rollbacks.size():
		var entry: Dictionary = _rollbacks[i]
		# The version of the format that the release was applied at is not
		# named: a rollback takes it at the version that the cache holds it at,
		# or that the review negotiates.
		popup.add_item(_messages.t("rollback.item", {"version": String(entry.version),
			"time": Timestamps.utc_minute(String(entry.appliedAt))}), i)


func _on_rollback_picked(id: int) -> void:
	if id >= 0 and id < _rollbacks.size():
		roll_back(String(_rollbacks[id].snapshotId))


# _on_cache_changed forgets the review shown if the cache no longer holds
# its release, or the game's own release that its diff compares the release
# with, at the review's version, as after Clear cache, this editor's or
# another checkout's (reload_pin), or after Repair kept the game's release
# at the files' own version in place of the review's, as the cache keeps a
# release at one version, or no longer holds the working draft as it was
# pulled, as after another checkout's draft pull replaced it, and says so. A
# removal that failed part of the way, as of a file that another program
# holds open, leaves the entry's directory, but not its manifest, which is
# removed before any file below it (Disk.remove_tree).
func _on_cache_changed() -> void:
	if not _review.is_empty():
		var from := String(_review.from)
		var side := ""
		var held := _manifest_in(_review.entry.path)
		var pulled := String(_review.entry.manifest.get("pulled_at", ""))
		if int(held.get("schema_version", 0)) != int(_review.schema) or String(held.get("pulled_at", "")) != pulled:
			side = "target"
		elif from != "" and int(_manifest_in(from).get("schema_version", 0)) != int(_review.schema):
			side = "from"
		if side != "":
			var version := String(_review.release.version)
			var target := _target(_review.kind)
			_review = {}
			_show_review(_messages.t("pull.review.dropped", {"version": version, "target": target, "side": side}),
					false)
			review_changed.emit(false)
	_update_controls()


# _manifest_in returns the manifest of the cache's entry in dir, as
# Manifest.parse reads it, or {} where it is not there or cannot be read.
static func _manifest_in(dir: String) -> Dictionary:
	var path := dir.path_join(PathRules.MANIFEST)
	if not FileAccess.file_exists(path):
		return {}
	var manifest := Manifest.parse(Disk.text_of(FileAccess.get_file_as_bytes(path)))
	return manifest if manifest.ok else {}


func _on_row_selected() -> void:
	var item := _tree.get_selected()
	var root := _tree.get_root()
	var index := root.get_children().find(item) if item != null and root != null else -1
	_selected = _releases[index].id if index >= 0 and index < _releases.size() else ""
	_update_controls()


func _read_projects() -> void:
	_projects = []
	_releases = []
	_next_cursor = ""
	_project_id = ""
	_note = ""
	_show_lists()
	var workspace := _listed_item(_workspaces, _workspace_id)
	_show_result(_messages.t("releases.reading.projects", {"workspace": workspace.name}), false)
	_start(Pages.new(_lister, "/api/v1/workspaces/%s/projects" % _workspace_id, [["limit", LIST_LIMIT]],
			Pages.PROJECTS, true, WORKSPACE_NOT_FOUND), _on_projects, "")


func _read_releases(cursor: String):
	# The releases of a project are read with its own token, which may not be
	# the one that listed it (FR-GODOT-01 AC5).
	var client = ApiClient.new(_http, _settings, _instance, _project_id, _user_agent, _messages.locale)
	var project := _listed_item(_projects, _project_id)
	_show_result(_messages.t("releases.reading.releases", {"project": project.name}), false)
	return _start(Pages.new(client, "/api/v1/projects/%s/snapshots" % _project_id,
			[["status", "ready"], ["limit", page_size]], Pages.RELEASES, false, PROJECT_NOT_FOUND),
			_on_releases.bind(cursor), cursor)


# _start runs read, a read of pages.gd, from the page of cursor, as the
# tab's read, whose result reaches handler, with any argument that handler
# binds after it, once it is the tab's read still, has not been cancelled,
# and did not fail, which the tab then shows.
func _start(read, handler: Callable, cursor: String):
	_read = read
	read.max_pages = list_pages
	# The read's ID, not the read, which its own signal would then hold.
	read.finished.connect(_on_read.bind(read.get_instance_id(), handler))
	_update_controls()
	read.run(cursor)
	return read


func _on_read(r: Dictionary, read_id: int, handler: Callable) -> void:
	if _read == null or _read.get_instance_id() != read_id:
		return
	_read = null
	_update_controls()
	# A read that the tab cancels ends above; this one the HTTP layer
	# cancelled, as the dock left the tree.
	if r.get("error", "") == Failures.CANCELLED:
		_show_result(_messages.t("releases.cancelled"), false)
		return
	if not r.ok:
		_show_result(_failure_text(r, _instance, _project_id), true)
		return
	handler.call(r)


func _on_workspaces(r: Dictionary) -> void:
	_workspaces = r.items
	var shown: Dictionary = _connection.shown()
	# A token is shown its own workspace, and an instance admin's, of a
	# workspace that they are not a member of, none (listWorkspaces): the
	# connection's workspace is then read, and shown by its ID.
	if _workspaces.is_empty() and shown.workspace != "":
		_workspaces = [{"id": shown.workspace, "name": shown.workspace}]
	_workspace_id = shown.workspace if _listed(_workspaces, shown.workspace) else ""
	if _workspace_id == "" and not _workspaces.is_empty():
		_workspace_id = _workspaces[0].id
	_show_lists()
	if _workspace_id == "":
		_show_result(_messages.t("releases.no_workspace"), false)
		return
	_read_projects()


func _on_projects(r: Dictionary) -> void:
	for project in r.items:
		if project.workspace_id != _workspace_id:
			_show_result(_failure_text({"ok": false, "error": Failures.NOT_STORYCREEP, "call": {}}, _instance, ""),
					true)
			return
	_projects = r.items
	# A read of the list whole that stopped at its most pages has a cursor of
	# the page after them.
	if r.next_cursor != "":
		_note = _messages.t("releases.projects_cut", {"count": _projects.size()})
	var shown: Dictionary = _connection.shown()
	_project_id = shown.project if _listed(_projects, shown.project) else ""
	if _project_id == "" and not _projects.is_empty():
		_project_id = _projects[0].id
	_show_lists()
	if _project_id == "":
		_show_result(_messages.t("releases.no_project"), false)
		return
	_read_releases("")


func _on_releases(r: Dictionary, cursor: String) -> void:
	if not _of_project(r.items, _project_id):
		_show_result(_failure_text({"ok": false, "error": Failures.NOT_STORYCREEP, "call": {}}, _instance, ""), true)
		return
	# The older releases are added below those shown, which stay as the
	# developer scrolled and selected them.
	var shown_rows := _releases.size() if cursor != "" else 0
	if cursor == "":
		_releases = r.items
	else:
		_releases.append_array(r.items)
	_next_cursor = r.next_cursor
	if shown_rows == 0:
		_show_releases()
	else:
		_add_rows(shown_rows)
	var text: String = _messages.t("releases.none") if _releases.is_empty() else ""
	_show_result((text + " " + _note).strip_edges(), false)
	_update_controls()
	if cursor == "" and _project_id == _connection.shown().project and _check == null:
		_newest = r.items[0] if not r.items.is_empty() else {}
		_newest_of = _project_id
		# The developer's read of the connection's project's newest release,
		# whose status the tab shows as a check's, is their check, which makes
		# automatic checks again after one failed.
		_paused = false
		_read_pin()
		_show_status(false)


# _show_status shows how the files stand against the newest release of the
# connection's project, and, for an automatic check that found one that the
# files do not hold, says so in the Output panel, once for each release.
func _show_status(automatic: bool) -> void:
	var status := LocalPin.status_of(_pin, _newest_of, _newest)
	var newest := String(_newest.get("version", ""))
	var pinned := String(_pin.version)
	var text := ""
	match status:
		LocalPin.NO_RELEASE:
			text = _messages.t("releases.update.no_release")
		LocalPin.UNLISTED:
			text = _messages.t("releases.update.unlisted", {"pinned": pinned})
		LocalPin.CURRENT:
			text = _messages.t("releases.update.current", {"newest": newest})
		LocalPin.UPDATE:
			text = _messages.t("releases.update.update", {"newest": newest, "pinned": pinned})
		LocalPin.AHEAD:
			text = _messages.t("releases.update.ahead", {"newest": newest, "pinned": pinned})
		LocalPin.OVER_DRAFT:
			text = _messages.t("releases.update.over_draft", {"newest": newest})
		LocalPin.NOT_PULLED:
			text = _messages.t("releases.update.not_pulled", {"newest": newest})
		LocalPin.OTHER_PROJECT:
			text = _messages.t("releases.update.other_project", {"newest": newest, "other": String(_pin.project_name)})
		_:
			text = _messages.t("releases.update.unknown", {"newest": newest, "path": _manifest_path})
	_show_update(text, false)
	if automatic and LocalPin.offers_update(status) and not _reported.has(_newest.id):
		_reported[_newest.id] = true
		var line: String = _messages.t("releases.output", {"text": text})
		_printed.append(line)
		print(line)


# _read_pin reads the files' pin from their manifest, and, if it is not the
# one that the tab shows, shows it, and the releases' rows again, with the
# pinned one marked, and reports whether it did.
func _read_pin() -> bool:
	var pin := LocalPin.read(_manifest_path)
	if pin == _pin:
		return false
	_pin = pin
	match String(_pin.state):
		LocalPin.NONE:
			_pin_label.text = _messages.t("releases.pin.none", {"path": _manifest_path})
		LocalPin.RELEASE:
			_pin_label.text = _messages.t("releases.pin.release", {"version": String(_pin.version),
				"project": String(_pin.project_name), "path": _manifest_path})
		LocalPin.DRAFT:
			_pin_label.text = _messages.t("releases.pin.draft", {"project": String(_pin.project_name),
				"time": Timestamps.utc_minute(_pin.pulled_at)})
		_:
			_pin_label.text = _messages.t("releases.pin.invalid", {"path": _manifest_path})
	_show_releases()
	return true


# _on_connection_changed forgets what the tab read of the old connection. The
# files' pin is not the connection's, and is kept, and so is when the last
# automatic check started, but for one that the change cancels, which read
# nothing: the connection that the file now names is owed it
# (connection_reloaded).
func _on_connection_changed() -> void:
	_owed = _check != null and _check_automatic
	if _owed:
		_automatic_at = _automatic_before
	_stop_read()
	_stop_check()
	_instance = {}
	_lister = null
	_workspaces = []
	_projects = []
	_releases = []
	_next_cursor = ""
	_workspace_id = ""
	_project_id = ""
	_newest = null
	_newest_of = ""
	_note = ""
	_paused = false
	_stop_fetch()
	_review = {}
	review_changed.emit(false)
	_selected = ""
	_show_result("", false)
	_show_update("", false)
	_show_review("", false)
	_show_lists()


# _stop_read cancels the read that runs, if one does, whose result then
# shows nothing, and reports whether one did.
func _stop_read() -> bool:
	if _read == null:
		return false
	var read = _read
	_read = null
	read.cancel()
	_update_controls()
	return true


# _stop_fetch cancels the fetch of a review that runs, if one does, whose
# result then shows nothing, and reports whether one did.
func _stop_fetch() -> bool:
	if _fetch == null:
		return false
	var fetch = _fetch
	_fetch = null
	fetch.cancel()
	_update_controls()
	return true


func _stop_check() -> bool:
	if _check == null:
		return false
	var check = _check
	_check = null
	check.cancel()
	_update_controls()
	return true


func _show_lists() -> void:
	_workspace.clear()
	for i in _workspaces.size():
		_workspace.add_item(String(_workspaces[i].name), i)
		if _workspaces[i].id == _workspace_id:
			_workspace.select(i)
	_project.clear()
	for i in _projects.size():
		_project.add_item(String(_projects[i].name), i)
		if _projects[i].id == _project_id:
			_project.select(i)
	_show_releases()
	_update_controls()


func _show_releases() -> void:
	_tree.clear()
	_tree.create_item()
	if not _listed(_releases, _selected):
		_selected = ""
	_add_rows(0)


# _add_rows adds the rows of the releases from the index from on below the
# rows that the tree shows.
func _add_rows(from: int) -> void:
	var root := _tree.get_root()
	for i in range(from, _releases.size()):
		var release: Dictionary = _releases[i]
		var item := _tree.create_item(root)
		var version := String(release.version)
		item.set_text(0, _messages.t("releases.version.pinned", {"version": version}) if _is_pinned(release) \
				else version)
		item.set_text(1, Timestamps.utc_minute(release.published_at))
		var by := String(release.published_by_name)
		item.set_text(2, by if by != "" else _messages.t("releases.former_member"))
		var note := String(release.note)
		# A note's lines may end in CR LF, or CR, as a client other than the
		# web app writes them.
		item.set_text(3, note.replace("\r\n", "\n").replace("\r", "\n").get_slice("\n", 0))
		item.set_tooltip_text(3, note)
		item.set_text(4, _messages.t("releases.counts", release.counts))
		# The release that the developer selected stays selected as the rows
		# are shown again.
		if release.id == _selected:
			item.select(0)
	_color()


func _update_controls() -> void:
	var shown: Dictionary = _connection.shown() if _connection != null else {"project": ""}
	_refresh.disabled = not _network_allowed
	_check_button.disabled = not _network_allowed
	_cancel.disabled = _read == null and _check == null and _fetch == null
	_older.visible = _next_cursor != ""
	_older.disabled = not _network_allowed or _read != null
	_use.disabled = not _network_allowed or _read != null or _project_id == "" or _project_id == shown.project
	_workspace.disabled = _workspaces.is_empty()
	_project.disabled = _projects.is_empty()
	var own: bool = _project_id != "" and _project_id == shown.project
	_review_button.disabled = not _network_allowed or _selected == "" or _fetch != null or not own
	if _network_allowed and not own and _project_id != "":
		_review_button.tooltip_text = _messages.t("pull.review.other_project")
	elif _network_allowed:
		_review_button.tooltip_text = _messages.t("pull.review.tooltip")
	# Roll back to… needs no network where the cache holds the release.
	_rollback.disabled = _fetch != null or shown.project == ""
	var url_ok: bool = shown.has("instance") and shown.instance.get("error", "missing") == ""
	_draft.disabled = not _network_allowed or _fetch != null or shown.project == "" or not url_ok
	if _network_allowed:
		_draft.tooltip_text = _messages.t("draft.tooltip") if shown.project != "" and url_ok \
				else _messages.t("draft.needs_connection")


func _show_result(text: String, failed: bool) -> void:
	_result_label.text = text
	_result_failed = failed
	_color()


func _show_update(text: String, failed: bool) -> void:
	_update_label.text = text
	_update_failed = failed
	_color()


func _show_review(text: String, failed: bool) -> void:
	_review_label.text = text
	_review_failed = failed
	_color()


func _notification(what: int) -> void:
	if what == NOTIFICATION_THEME_CHANGED:
		_color()


# _color shows a failure in the editor theme's error colour, and the pinned
# release's row in its accent colour, again whenever the theme changes, as
# when the tab enters the tree.
func _color() -> void:
	if not is_inside_tree():
		return
	var error := get_theme_color("error_color", "Editor")
	for pair in [[_result_label, _result_failed], [_update_label, _update_failed], [_review_label, _review_failed]]:
		if pair[1]:
			pair[0].add_theme_color_override("font_color", error)
		else:
			pair[0].remove_theme_color_override("font_color")
	# Pull working draft is in the editor's warning colour, as its hint is
	# (FR-SYNC-06 AC1, §8.2).
	var warning := get_theme_color("warning_color", "Editor")
	for control in [_draft, _draft_label]:
		control.add_theme_color_override("font_color", warning)
	_draft.add_theme_color_override("font_hover_color", warning)
	_draft.add_theme_color_override("font_pressed_color", warning)
	var root := _tree.get_root()
	if root == null:
		return
	var accent := get_theme_color("accent_color", "Editor")
	var items := root.get_children()
	for i in items.size():
		for column in 5:
			if i < _releases.size() and _is_pinned(_releases[i]):
				items[i].set_custom_color(column, accent)
			else:
				items[i].clear_custom_color(column)


# _failure_text returns what the tab shows of a read of the instance that
# failed with r, of the project project_id, or of "" for a list of
# workspaces or projects, which the connection's token reads, whose request
# had seconds, or the HTTP layer's time, to answer.
func _failure_text(r: Dictionary, instance: Dictionary, project_id: String, seconds: float = 0.0) -> String:
	match String(r.error):
		PROJECT_NOT_FOUND:
			return _messages.t("connection.error.project_not_found", {"project": project_id})
		WORKSPACE_NOT_FOUND:
			return _messages.t("releases.error.workspace_not_found", {"workspace": _workspace_id})
	# The token of a project other than the connection's is not the one that
	# the Connection tab saves for its project: it is the instance's, or the
	# project's own, which the tab saves once the project is the connection's.
	if project_id != "" and project_id != _connection.shown().project:
		var project := String(_listed_item(_projects, project_id).get("name", project_id))
		if String(r.error) == ApiClient.NO_TOKEN:
			return _messages.t("releases.error.no_token", {"project": project})
		if String(r.error) == Failures.UNAUTHENTICATED:
			var found: Dictionary = _settings.token_for(instance.origin, project_id)
			return _messages.t("releases.error.unauthenticated", {"project": project,
				"kept": "project" if found["for"] == DeveloperSettings.FOR_PROJECT else "instance"})
	return Failures.text(_messages, r, instance, seconds if seconds > 0.0 else _http.timeout_seconds,
			Failures.IN_OTHER_TAB)


func _is_pinned(release: Dictionary) -> bool:
	return _pin.get("state", "") == LocalPin.RELEASE and _pin.project_id == release.project_id \
			and _pin.snapshot_id == release.id


# _of_project reports whether every release of releases is of the project
# project_id, as a list of its releases must be.
static func _of_project(releases: Array, project_id: String) -> bool:
	for release in releases:
		if release.project_id != project_id:
			return false
	return true


static func _listed(items: Array, id: String) -> bool:
	return not _listed_item(items, id).is_empty()


static func _listed_item(items: Array, id: String) -> Dictionary:
	if id == "":
		return {}
	for item in items:
		if item.id == id:
			return item
	return {}


static func _names(items: Array) -> Array:
	var out := []
	for item in items:
		out.append(String(item.name))
	return out
