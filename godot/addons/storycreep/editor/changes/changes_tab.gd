@tool
extends ScrollContainer

## The Changes tab of the Storycreep dock (PRD §8.2, FR-GODOT-03): the diff
## of the release that the Releases tab reviews, which the addon computes of
## the game's files in res://storycreep/ and the release's in the snapshot
## cache, off the editor's main thread (diff/diff_job.gd), as the review ends
## and again whenever the game's files that it reads change; and the game's
## files that an apply would overwrite that were changed by hand, as the
## review found them (pull/local_files.gd). Cancel stops the computation,
## which then stays stopped as the review finds the game's files again, until
## the developer reviews the release again.
##
## The diff is listed in a tree grouped by board, after the project's own
## changes and its variables', component types', and components', each group
## with its changes, each by what names it, what happened to it, and its
## kind. A group's rows are made only as the developer expands it, PAGE at a
## time, so that a diff of thousands of changes is shown at once and never
## freezes the editor (AC4). Selecting a row shows what changed of it, each
## field's value before and after, a text's change word by word, what went
## struck through and what came underlined, and the counts of every change of
## each kind while no row is selected. Three filters, as §8.2 has them: Hide
## changes of position only, on at first, which hides cosmetic changes (§7.4);
## Only breaking changes, the removed entities and the variables whose type
## changed, the changes that the web's publish dialog suggests a new major
## version for (plan note N105); and Only text changes, of a node's text or a
## connection's label, and the nodes and connections added or removed with
## one.
##
## Apply is enabled only once the diff of its target has been displayed
## (AC2): the tab records the diff that it showed while it was visible, of a
## target and of the game's files as they were (diff_shown), which the
## confirmation of an apply needs (confirmation()), and a diff computed again,
## as after the game's files changed, or of a target reviewed again, needs to
## be displayed again. A diff that cannot be computed, as of a game's file
## that is not JSON, says why, and is never displayed: Apply stays disabled
## until it can be computed. Apply is disabled too while an earlier apply
## waits for its recovery, which the dock shows (set_blocked).
##
## The diff compares the target with the game's own files at the version of
## the format that the review fetched the target at: the game's files
## themselves, or, where they are at another, the release that they pin at
## that version, which the review fetched into the cache (§7.5 step 4,
## FR-SYNC-07 AC4). Where the review could not have that, the tab compares
## the files one by one instead, labelled as a schema upgrade whose entity
## diff is unavailable, says why, and lists each file that the apply adds,
## removes, or writes again; its Apply then needs an extra confirmation, in
## its dialog, that the developer applies it without an entity diff.
##
## Apply opens the Apply changes dialog (apply_dialog.gd, §8.2), which names
## the release, or the release that a rollback goes back to, or the working
## draft, by its project and when it was exported, in a confirmation of its
## own (FR-SYNC-06 AC1), counts its changes, lists the files that it
## overwrites that were changed by hand, and offers to back them up, says
## where the connection settings' policy pin names another release (§7.6),
## which Validate then fails on, and whose button applies it
## (confirm_apply): an apply whose diff is not the one displayed is
## refused, and the planned apply (pull/apply.gd) writes the release, once
## its preflight passes and its confirmation (pull/confirmation.gd), which
## refuses an apply whose files changed since the review, has backed the
## files up. The tab then says what the apply did, or why it was refused,
## until a review of another release, and, as a wait for a recovery that the
## apply left ends (set_blocked), keeps only what a committed apply wrote,
## and where the apply backed files up; and it tells the dock (applied),
## which has the editor scan the game's files where the apply swapped any.
##
## The tab scrolls, as the Connection tab does, so that its controls never
## hold the editor's bottom panel taller than the developer makes it.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const EntityDiff := preload("../diff/entity_diff.gd")
const Format := preload("../diff/format.gd")
const DiffJob := preload("../diff/diff_job.gd")
const LocalFiles := preload("../pull/local_files.gd")
const Confirmation := preload("../pull/confirmation.gd")
const PathRules := preload("../pull/path_rules.gd")
const Words := preload("../diff/words.gd")
const Apply := preload("../pull/apply.gd")
const Backup := preload("../pull/backup.gd")
const VersionIndex := preload("../pull/version_index.gd")
const ApplyDialog := preload("apply_dialog.gd")
const Manifest := preload("../pull/manifest.gd")
const Disk := preload("../pull/disk.gd")
const ConnectionSettings := preload("../connection/connection_settings.gd")
const ReviewFetch := preload("../pull/review_fetch.gd")
const Timestamps := preload("../timestamps.gd")

## Emitted when an apply that the developer confirmed has run, whatever its
## end, with what Apply.run returned, or, for an apply that its confirmation
## refused, {"ok": false, "error": "confirmation"}: the dock then has the
## editor scan the game's files, and shows a recovery that the apply left.
signal applied(result: Dictionary)
## Emitted as an apply that the developer confirmed is about to start, so
## that the dock stops what else reads the game's files, as the Status
## tab's validation: Windows refuses to move a file that is open.
signal applying

## How many rows a group of the tree adds at a time, as it is expanded, and
## as the developer selects the row that shows the next.
const PAGE := 200

## The columns of the tree.
const COLUMN_NAME := 0
const COLUMN_CHANGE := 1
const COLUMN_KIND := 2

# The kinds of a row of the tree, its metadata's "row".
const _GROUP := "group"
const _CHANGE := "change"
const _FILE := "file"
const _MORE := "more"
const _COMPARED := "compared"
# The kinds of a group.
const _LOCAL := "local"
const _PROJECT := "project"
const _BOARD := "board"
const _FILES := "files"

## The steps of the tab's applies, a Steps (pull/steps.gd) whose faults a
## test gives, or null for new ones.
var apply_steps = null

var _messages
var _manifest_path := ""
# _review is the review whose diff the tab shows, as ReleasesTab.last_review
# returns it, or {}; _key the key of its diff, of its target and of the
# game's files that it found; _job the job that computes it, or null; and
# _result what the job found, {} while none has; _shown_key the key of the
# diff that the tab displayed since the job that computed it started, or "".
var _review := {}
var _key := ""
var _job = null
var _result := {}
var _shown_key := ""
var _cancelled := false
var _failed := false
# _blocked is whether an earlier apply did not end, whose recovery the dock
# shows, and which no apply goes ahead of; _pending the review and the
# confirmation that the Apply changes dialog shows, or {}; _backup_dir and
# _index_path where an apply backs files up and records its release;
# _apply_failed whether the last apply failed; and _kept what the tab keeps
# of the last apply as a wait for a recovery ends (set_blocked).
var _blocked := false
var _pending := {}
var _backup_dir := Backup.DIR
var _index_path := VersionIndex.PATH
var _connection_path := ConnectionSettings.PATH
var _apply_failed := false
var _kept := ""
# _groups are the tree's groups: each {"kind", "title", "change", the
# group's own change or "", "fields", its own fields' changes, "rows", the
# changes that the filters pass, or the files, "index", its place among
# them, "item", its TreeItem, and "loaded", how many of its rows the tree
# holds}.
var _groups := []

var _box := VBoxContainer.new()
var _status := Label.new()
var _filters := HFlowContainer.new()
var _hide_cosmetic := CheckBox.new()
var _only_breaking := CheckBox.new()
var _only_text := CheckBox.new()
var _cancel := Button.new()
var _apply := Button.new()
var _apply_label := Label.new()
var _dialog := ApplyDialog.new()
var _split := HSplitContainer.new()
var _tree := Tree.new()
var _details := RichTextLabel.new()


func _init() -> void:
	horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	# The box fills the tab, and the tree and the details what the box leaves.
	_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_box.size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_child(_box)
	_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_status.custom_minimum_size.x = 240
	_box.add_child(_status)
	_apply_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_apply_label.custom_minimum_size.x = 240
	_apply_label.visible = false
	_box.add_child(_apply_label)
	_hide_cosmetic.button_pressed = true
	for control in [_apply, _hide_cosmetic, _only_breaking, _only_text, _cancel]:
		_filters.add_child(control)
	_box.add_child(_filters)
	_split.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_box.add_child(_split)
	_tree.columns = 3
	_tree.hide_root = true
	_tree.column_titles_visible = true
	_tree.select_mode = Tree.SELECT_ROW
	_tree.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_tree.size_flags_stretch_ratio = 3.0
	_tree.custom_minimum_size = Vector2(240, 80)
	for column in 3:
		_tree.set_column_expand(column, column == COLUMN_NAME)
		_tree.set_column_clip_content(column, true)
	_tree.set_column_custom_minimum_width(COLUMN_CHANGE, 110)
	_tree.set_column_custom_minimum_width(COLUMN_KIND, 130)
	_split.add_child(_tree)
	_details.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_details.size_flags_stretch_ratio = 2.0
	_details.custom_minimum_size = Vector2(200, 80)
	_details.selection_enabled = true
	_details.context_menu_enabled = true
	_split.add_child(_details)
	for box in [_hide_cosmetic, _only_breaking, _only_text]:
		box.toggled.connect(func(_on: bool): _show_tree())
	_cancel.pressed.connect(cancel)
	_apply.pressed.connect(open_apply)
	_dialog.confirmed.connect(func(): confirm_apply(_dialog.backup_on(), _dialog.acknowledged()))
	_dialog.canceled.connect(func(): _pending = {})
	add_child(_dialog)
	_tree.item_collapsed.connect(_on_item_collapsed)
	_tree.item_selected.connect(_on_item_selected)
	_tree.nothing_selected.connect(_on_nothing_selected)


## Shows the tab in the messages given, of the game's files whose manifest is
## at manifest_path, whose applies back the files that they overwrite up in
## the folder backup_dir, and record their releases in the version index at
## index_path, and whose policy pin the connection settings' file at
## connection_path names.
func setup(messages, manifest_path: String, backup_dir: String = Backup.DIR,
		index_path: String = VersionIndex.PATH, connection_path: String = ConnectionSettings.PATH) -> void:
	_messages = messages
	_manifest_path = manifest_path
	_backup_dir = backup_dir
	_index_path = index_path
	_connection_path = connection_path
	_apply.text = messages.t("changes.apply")
	_hide_cosmetic.text = messages.t("changes.filter.hide_cosmetic")
	_only_breaking.text = messages.t("changes.filter.only_breaking")
	_only_breaking.tooltip_text = messages.t("changes.filter.only_breaking.tooltip")
	_only_text.text = messages.t("changes.filter.only_text")
	_only_text.tooltip_text = messages.t("changes.filter.only_text.tooltip")
	_cancel.text = messages.t("changes.cancel")
	_tree.set_column_title(COLUMN_NAME, messages.t("changes.column.name"))
	_tree.set_column_title(COLUMN_CHANGE, messages.t("changes.column.change"))
	_tree.set_column_title(COLUMN_KIND, messages.t("changes.column.kind"))
	_show()


## Shows the diff of review, as ReleasesTab.last_review returns one, or no
## diff for {}: computes it, unless it is the diff that the tab shows or
## computes already, of the same target and the same files of the game, and
## cancels the computation of any other. A diff that could not be computed
## is computed again, even of the same files: the review does not find every
## change of a file that the diff reads, as one that could not be read only
## at the time; and so is one of a game's file that its manifest does not
## record, which only a manifest changed by hand leaves (DiffJob.read_side),
## and which the review does not find changed either. A computation that the
## developer cancelled is not started again by a review of the same target,
## as the Releases tab gives one as it finds the game's files again, but only
## by a review of another, or after {}, as a review that starts gives; a
## review that compares the files one by one, which computes nothing, is
## shown in its place.
func show_review(review: Dictionary) -> void:
	var key := _key_of(review)
	if key == _key and (key == "" or _job != null or _cancelled
			or _result.get("ok", false) and not _result.get("unrecorded", false)):
		return
	if _target_of(review) != _target_of(_review):
		_show_applied("", false)
	# A comparison of the files one by one needs no computation, so a review
	# that has one is shown whether or not the diff before it was cancelled.
	if _cancelled and key != "" and _target_of(review) == _target_of(_review) \
			and String(review.get("fallback", "")) == "":
		_review = review
		_key = key
		_show()
		return
	_stop_job()
	_review = review
	_key = key
	_result = {}
	_cancelled = false
	if key != "" and _fallback() != "":
		_shown_key = ""
		_result = _compare_files()
	elif key != "":
		_start_job()
	_show()


## Cancels the computation of the diff, as Cancel does.
func cancel() -> void:
	if _stop_job():
		_cancelled = true
		_show()


## Stops the computation of the diff and waits for its thread, which reads
## the release's files in the snapshot cache, as Clear cache in the Status
## tab starts, or a fetch replaces an entry of the cache, as Repair's
## (SnapshotCache.clearing): Windows refuses to remove a file that is open.
## The dock shows the tab the Releases tab's review again once the
## cache changed (show_review), which is none once the cache no longer holds
## its release, and whose diff is otherwise computed again.
func stop_reading() -> void:
	_stop_job()


## Whether the diff is being computed.
func computing() -> bool:
	return _job != null


## The diff that the tab shows, as EntityDiff.compare returns it, or {} while
## there is none.
func diff() -> Dictionary:
	return _result.get("diff", {}) if _result.get("ok", false) else {}


## The comparison of the files one by one that the tab shows in place of a
## diff, where the review could not have the game's own release at the
## target's version: each file that the apply adds, removes, or writes again,
## {"path", "kind": "added", "removed", or "changed"}, by their paths, and
## the counts of each kind, {"files", "added", "removed", "changed"}, or {}
## while there is none.
func file_comparison() -> Dictionary:
	return _result if _result.get("ok", false) and _result.has("files") else {}


## Whether the diff of the review's target, of the game's files as they are,
## or the comparison of the files that stands in for it, has been displayed,
## as Apply needs (AC2).
func diff_shown() -> bool:
	return (not diff().is_empty() or not file_comparison().is_empty()) and _shown_key == _key


## Whether Apply is enabled: the diff of its target has been displayed, and
## no earlier apply waits for its recovery.
func apply_enabled() -> bool:
	return diff_shown() and not _blocked


## Opens the Apply changes dialog of the review's target, as Apply does, and
## returns whether it opened: Apply is enabled.
func open_apply() -> bool:
	if not apply_enabled():
		return false
	_pending = {"review": _review, "confirmation": confirmation()}
	var dir := _manifest_path.get_base_dir()
	var compared := file_comparison()
	# A connection settings' file that cannot be read pins no release that the
	# dialog can name, which the Status tab and Validate say of it.
	var pin := ConnectionSettings.policy_pin_of(_connection_path)
	var valid: bool = pin.valid or not pin.pinned or not pin.readable
	_dialog.open(_messages, _dialog_target(), dir, diff().get("summary", {}), _review.local, compared,
			pin.version if pin.valid and not _pins(pin.version) else "", valid)
	return true


## What the Apply changes dialog says, whether it is open, and the dialog,
## which a test drives as the developer does.
func apply_dialog_text() -> String:
	return _dialog.text_shown()


func apply_dialog_open() -> bool:
	return _dialog.visible


func apply_dialog():
	return _dialog


## Applies the review's target, as the Apply changes dialog's button does,
## with the files that it overwrites backed up first if backup is set: the
## developer confirmed it, and, where the tab compares the files one by one,
## that they apply it without an entity diff, as acknowledged says, which
## the dialog's checkbox sets, and without which it is refused, as one that
## the developer did not confirm. An apply whose diff is no longer the one
## displayed is refused; the apply (Apply.run) then runs its preflight, and
## once that passes prepares its confirmation (Confirmation.prepare), which
## refuses an apply whose files changed since the review, and backs the
## files up, so that an apply that the preflight refuses backs nothing up,
## and then writes the release. Returns what Apply.run returned, or {"ok":
## false, "error": "confirmation", "prepared": what prepare returned} for a
## refusal of the confirmation's, and shows it, and tells the dock
## (applied).
func confirm_apply(backup: bool = true, acknowledged: bool = false) -> Dictionary:
	if _pending.is_empty():
		return {"ok": false, "error": "confirmation", "prepared": {"ok": false, "error": Confirmation.NOT_CONFIRMED}}
	var review: Dictionary = _pending.review
	var c = _pending.confirmation
	_pending = {}
	_dialog.hide()
	var version := String(review.release.version)
	var draft: bool = review.get("kind", "") == ReviewFetch.KIND_DRAFT
	var dir := _manifest_path.get_base_dir()
	if String(review.get("fallback", "")) != "" and not acknowledged:
		var refused := {"ok": false, "error": Confirmation.NOT_CONFIRMED}
		var out := {"ok": false, "error": "confirmation", "prepared": refused}
		_show_applied(c.text(_messages, refused), true)
		applied.emit(out)
		return out
	c.confirm()
	c.backup = backup
	# A diff computed again since the dialog opened, as after the game's files
	# changed, needs to be displayed again (AC2).
	var prepared := {}
	var result := {"ok": false, "error": "confirmation", "prepared": prepared}
	if apply_enabled() and _target_of(review) == _target_of(_review):
		applying.emit()
		result = Apply.run(dir, review.entry, apply_steps, _index_path, func() -> Dictionary:
			prepared.merge(c.prepare(_manifest_path, _backup_dir))
			return {"ok": true} if prepared.ok else {"ok": false, "error": "confirmation", "prepared": prepared})
	else:
		prepared.merge({"ok": false, "error": Confirmation.NOT_SHOWN})
	if result.get("error", "") == "confirmation":
		_show_applied(c.text(_messages, prepared), true)
		applied.emit(result)
		return result
	var text := Apply.text(_messages, result, version, dir, _index_path, draft)
	var saved: String = c.text(_messages, prepared) if prepared.get("ok", false) else ""
	# What the tab keeps as a wait for the recovery that the apply left ends,
	# as after a cleanup that failed: what a committed apply wrote, without
	# its cleanup's text, and where the apply backed files up.
	var kept := saved
	if result.ok:
		var done := result.duplicate()
		done.cleanup = {}
		kept = Apply.text(_messages, done, version, dir, _index_path, draft) + ("\n" + saved if saved != "" else "")
	_show_applied(text + ("\n" + saved if saved != "" else ""), not result.ok, kept)
	applied.emit(result)
	return result


## What the tab says of the last apply, or "".
func apply_text() -> String:
	return _apply_label.text


## Disables Apply while an earlier apply waits for its recovery, which the
## dock shows, as blocked says, or enables it again. What the tab said of the
## last apply, which an apply that left the recovery, or was refused for it,
## says waits for it, is dropped as the wait ends, but for what a committed
## apply wrote, and where the apply backed files up: the dock then shows what
## the recovery did.
func set_blocked(blocked: bool) -> void:
	if _blocked and not blocked:
		_show_applied(_kept, false, _kept)
	_blocked = blocked
	_update_apply()


## Returns the confirmation of an apply of the review's target, over the
## game's files that it found, which the apply holds (confirm_apply), and
## which refuses an apply whose diff was not displayed; or null while no
## review is shown.
func confirmation():
	if _review.is_empty():
		return null
	var target := {"project_id": _review.project_id, "snapshot_id": String(_review.release.id),
		"version": String(_review.release.version), "paths": _review.entry.manifest.files.keys(),
		"draft": _review.get("kind", "") == ReviewFetch.KIND_DRAFT}
	return Confirmation.new(target, _review.local, diff_shown())


## What the tab shows: its status, the details of the selected row, or the
## counts of the diff while none is selected, what Apply's tooltip says, and
## the filters' states.
func status_text() -> String:
	return _status.text


func details_text() -> String:
	return _details.get_parsed_text()


func apply_tooltip() -> String:
	return _apply.tooltip_text


func cancel_enabled() -> bool:
	return _cancel.visible and not _cancel.disabled


## Sets a filter, as its checkbox does.
func set_hide_cosmetic(on: bool) -> void:
	_hide_cosmetic.button_pressed = on


func set_only_breaking(on: bool) -> void:
	_only_breaking.button_pressed = on


func set_only_text(on: bool) -> void:
	_only_text.button_pressed = on


## The tree, which a test reads and drives as the developer does.
func tree() -> Tree:
	return _tree


## The texts of the tree's groups' rows, each its columns' texts, in order.
func group_rows() -> Array:
	var out := []
	for g in _groups:
		out.append(_texts(g.item))
	return out


## Expands the group at index, as the developer does, and returns the texts
## of the rows that the tree holds of it, each its columns' texts, the row
## that shows more of them last, where there are more.
func expand(index: int) -> Array:
	var item: TreeItem = _groups[index].item
	item.collapsed = false
	var out := []
	for child in item.get_children():
		out.append(_texts(child))
	return out


## Selects the row of the change of the entity id, as the developer does,
## expanding its group and showing more of its rows until the tree holds it,
## and returns whether it does.
func select_change(id: String) -> bool:
	for g in _groups:
		for i in g.rows.size():
			if g.kind in [_LOCAL, _FILES] or g.rows[i].get("id") != id:
				continue
			g.item.collapsed = false
			while g.loaded <= i:
				_load(g)
			for child in g.item.get_children():
				var meta = child.get_metadata(0)
				if meta.row == _CHANGE and meta.change.get("id") == id:
					child.select(0)
					return true
	return false


## Selects the row of the group at index, as the developer does.
func select_group(index: int) -> void:
	_groups[index].item.select(0)


func _notification(what: int) -> void:
	match what:
		NOTIFICATION_VISIBILITY_CHANGED:
			_mark_shown()
		NOTIFICATION_THEME_CHANGED:
			_color_status()
			_show_details(_tree.get_selected())
		NOTIFICATION_ENTER_TREE:
			if _key != "" and _job == null and _result.is_empty() and not _cancelled:
				_start_job()
				_show()
		NOTIFICATION_EXIT_TREE, NOTIFICATION_PREDELETE:
			# The job's thread ends before the tab lets go of it, as when the
			# dock leaves the editor: a diff that the tab left is computed again
			# as it enters the tree again.
			_stop_job()


# _key_of returns the key of the diff of review: of its project, its release,
# and the version that the cache keeps it at, and of the game's files that
# it found, by the hash of their manifest, the files that an apply would
# overwrite, and those that the manifest lists that are gone, which no apply
# touches, as a board's file that the release removes, which the diff reads,
# or "" for no review.
static func _key_of(review: Dictionary) -> String:
	if review.is_empty():
		return ""
	var local: Dictionary = review.local
	return "%s/%s/%s/%s/%s/%s" % [_target_of(review), local.manifest_hash, JSON.stringify(local.files),
		JSON.stringify(local.get("gone", [])), String(review.get("from", "")), String(review.get("fallback", ""))]


# _target_of returns the key of review's target alone: of its project, its
# release, or the draft, by when it was exported, and the version that the
# cache keeps it at, or "" for no review.
static func _target_of(review: Dictionary) -> String:
	if review.is_empty():
		return ""
	var manifest: Dictionary = review.entry.manifest
	return "%s/%s/%d/%s" % [review.project_id, review.release.id, manifest.schema_version,
		String(manifest.get("pulled_at", ""))]


# _fallback returns why the review shown compares the files one by one, or "",
# and _fallback_text what the Releases tab worded of it.
func _fallback() -> String:
	return String(_review.get("fallback", "")) if not _review.is_empty() else ""


func _fallback_text() -> String:
	return String(_review.get("fallback_text", "")) if not _review.is_empty() else ""


# _compare_files compares the game's files with the review's target one by
# one, by the hashes that their manifests record, as the tab shows them in
# place of a diff (file_comparison): a file of the target's that the game's
# manifest lacks is added, one of the game's manifest that the target lacks
# is removed where it is there, as the apply removes only such a file
# (Apply.operations), and one of both whose hashes differ is written again,
# or added where it is not there, as the apply adds it. A file changed by
# hand that the apply overwrites, or one gone that it writes again, is the
# review's own (LocalFiles.check). The manifests themselves, which every
# apply writes, are left out.
func _compare_files() -> Dictionary:
	var f := FileAccess.open(_manifest_path, FileAccess.READ)
	var game := Manifest.parse(Disk.text_of(f.get_buffer(f.get_length()))) if f != null else {"ok": false}
	var before: Dictionary = game.files if game.ok else {}
	var after: Dictionary = _review.entry.manifest.files
	var dir := _manifest_path.get_base_dir()
	var paths := before.keys()
	for path in after:
		if not before.has(path):
			paths.append(path)
	paths.sort()
	var files := []
	var counts := {"added": 0, "removed": 0, "changed": 0}
	for path in paths:
		var there := Disk.file_exists(dir.path_join(path))
		var differs: bool = before.has(path) and after.has(path) and before[path] != after[path]
		var kind := "added" if not before.has(path) or (differs and not there) \
				else "changed" if differs \
				else "removed" if not after.has(path) and there else ""
		if kind != "":
			files.append({"path": path, "kind": kind})
			counts[kind] += 1
	return {"ok": true, "files": files, "added": counts.added, "removed": counts.removed, "changed": counts.changed}


# _dialog_target returns what the Apply changes dialog names of the review's
# target: {"kind", "version", "project", "time", "fallback"}.
func _dialog_target() -> Dictionary:
	var release: Dictionary = _review.release
	return {"kind": String(_review.get("kind", ReviewFetch.KIND_RELEASE)), "version": String(release.version),
		"project": String(release.get("project_name", "")),
		"time": Timestamps.utc_minute(String(release.get("pulled_at", ""))), "fallback": _fallback()}


# _pins reports whether the review's target is the release of version, as
# the policy pin names one: never the working draft (§7.8).
func _pins(version: String) -> bool:
	return _review.get("kind", "") != ReviewFetch.KIND_DRAFT and String(_review.release.version) == version


func _start_job() -> void:
	# A diff computed again is displayed again before Apply is enabled, even
	# one of the key of a diff that the tab displayed before, as of a target
	# reviewed again (AC2).
	_shown_key = ""
	_job = DiffJob.new()
	var job = _job
	# The key, not the job, which its own signal would then hold.
	job.finished.connect(_on_finished.bind(_key))
	# The game's own release at the target's version, where the review fetched
	# it, stands in for the game's files, which are at another: an entry of
	# the cache that is gone, as one that another checkout pruned, is named,
	# never compared as a game that holds no files.
	var from := String(_review.get("from", ""))
	job.start(from if from != "" else _manifest_path.get_base_dir(), _review.entry.path, from == "")


# _stop_job cancels the job that runs, if one does, waits for its thread, and
# reports whether one ran.
func _stop_job() -> bool:
	if _job == null:
		return false
	_job.cancel()
	_job.wait()
	_job = null
	return true


func _on_finished(result: Dictionary, key: String) -> void:
	if key != _key or _job == null:
		return
	_job = null
	if result.get("error", "") == EntityDiff.CANCELLED:
		_cancelled = true
	else:
		_result = result
	_show()


# _show shows what the tab has: no review, a diff being computed, one that
# was cancelled or cannot be computed, or the diff, with the files that the
# apply would overwrite, and marks the diff as displayed if the tab is
# visible.
func _show() -> void:
	if _messages == null:
		return
	_failed = false
	_cancel.visible = _job != null
	var version := String(_review.release.version) if not _review.is_empty() else ""
	var target := _target_kind()
	if _review.is_empty():
		_status.text = _messages.t("changes.none")
	elif _job != null:
		_status.text = _messages.t("changes.comparing", {"version": version, "target": target})
	elif _cancelled:
		_status.text = _messages.t("changes.cancelled", {"version": version, "target": target})
	elif not file_comparison().is_empty():
		var compared := file_comparison()
		var why := _fallback_text()
		_status.text = _messages.t("changes.fallback", {"version": version, "target": target,
			"dir": _manifest_path.get_base_dir() + "/", "added": compared.added, "removed": compared.removed,
			"changed": compared.changed}) + "\n" + why
	elif not _result.get("ok", false):
		_failed = true
		_status.text = _unavailable_text(_result, version)
	else:
		_status.text = _compared_text(diff(), version)
	_color_status()
	_show_tree()
	_mark_shown()
	_update_apply()


# _mark_shown records the diff that the tab shows, or the comparison of the
# files that stands in for it, as displayed, once the tab is visible.
func _mark_shown() -> void:
	if is_visible_in_tree() and (not diff().is_empty() or not file_comparison().is_empty()) and _messages != null:
		_shown_key = _key
	_update_apply()


# _update_apply enables Apply as apply_enabled says, and says why it is not,
# in its tooltip.
func _update_apply() -> void:
	if _messages == null:
		return
	_apply.disabled = not apply_enabled()
	var why := "blocked" if _blocked else "none" if _review.is_empty() else "shown" if diff_shown() else "not_shown"
	_apply.tooltip_text = _messages.t("changes.apply.tooltip", {"why": why, "target": _target_kind()})


# _show_applied shows what the last apply did, or why it was refused, in the
# editor's colour of errors where it failed, of which the tab keeps kept as
# a wait for a recovery ends.
func _show_applied(text: String, failed: bool, kept: String = "") -> void:
	_apply_label.text = text
	_apply_label.visible = text != ""
	_apply_failed = failed
	_kept = kept
	_color_status()


# _target_kind returns the target of the messages that name what the review
# shown is of: draft, rollback, or release.
func _target_kind() -> String:
	var kind := String(_review.get("kind", ""))
	return kind if kind in [ReviewFetch.KIND_DRAFT, ReviewFetch.KIND_ROLLBACK] else "release"


func _compared_text(d: Dictionary, version: String) -> String:
	var s: Dictionary = d.summary
	var total: int = s.added + s.removed + s.modified + s.moved + s.cosmetic
	var from: Dictionary = d.from
	var text: String = _messages.t("changes.compared", {"from": from.kind, "fromVersion": String(from.get("version", "")),
		"version": version, "dir": _manifest_path.get_base_dir() + "/", "target": _target_kind(),
		"schema": int(d.get("schemaVersion", Format.SCHEMA_VERSION)),
		"upgrade": "yes" if String(_review.get("from", "")) != "" else "no"})
	if total == 0:
		return text + "\n" + _messages.t("changes.identical", {"version": version, "target": _target_kind()})
	return text + "\n" + _messages.t("changes.total", {"total": total, "added": s.added, "modified": s.modified,
		"moved": s.moved, "removed": s.removed, "cosmetic": s.cosmetic})


# _unavailable_text returns why the diff r, which failed, cannot be computed:
# the file that it could not read, of the release's in the cache, where the
# system shows it, as the Releases tab shows the cache's directory, or the
# game's, with the path that the snapshot names escaped (PathRules.shown);
# or that its thread did not start (DiffJob.NOT_STARTED).
func _unavailable_text(r: Dictionary, version: String) -> String:
	var dir := _manifest_path.get_base_dir()
	var side := String(r.get("side", ""))
	var from := String(_review.get("from", ""))
	if side == "to":
		dir = ProjectSettings.globalize_path(String(_review.entry.path))
	elif side == "from" and from != "":
		# The game's own release at the target's version, which the review
		# fetched into the cache, as the target is.
		dir = ProjectSettings.globalize_path(from)
		side = "to"
	var path := dir.path_join(PathRules.shown(String(r.get("path", ""))))
	var error := String(r.get("error", ""))
	var text: String = _messages.t("changes.unavailable", {"version": version, "path": path,
		"reason": error, "detail": String(r.get("detail", "")), "target": _target_kind(),
		"schema": int(_review.entry.manifest.get("schema_version", Format.SCHEMA_VERSION))})
	# A file of another version than its manifest's is one changed by hand,
	# or of a manifest that names the wrong version: restoring it fixes it.
	if error == EntityDiff.OTHER_VERSION:
		return text + " " + _messages.t("changes.unavailable.fix", {"side": side, "reason": EntityDiff.NOT_FORMAT,
			"target": _target_kind()})
	return text + " " + _messages.t("changes.unavailable.fix", {"side": side, "reason": error,
		"target": _target_kind()})


func _color_status() -> void:
	if _failed and is_inside_tree():
		_status.add_theme_color_override("font_color", get_theme_color("error_color", "Editor"))
	else:
		_status.remove_theme_color_override("font_color")
	if _apply_failed and is_inside_tree():
		_apply_label.add_theme_color_override("font_color", get_theme_color("error_color", "Editor"))
	else:
		_apply_label.remove_theme_color_override("font_color")


# _show_tree lists the groups of what the tab has, each collapsed, but the
# game's files that the apply would overwrite, with the rows that the
# filters pass, and shows the counts of the diff, as no row is selected.
func _show_tree() -> void:
	_tree.clear()
	_groups = []
	var root := _tree.create_item()
	if not _review.is_empty() and _review.local.files.size() > 0:
		_add_group(root, {"kind": _LOCAL, "title": _messages.t("changes.local", {"count": _review.local.files.size(),
			"dir": _manifest_path.get_base_dir() + "/"}), "change": "", "fields": [], "rows": _review.local.files})
	var compared := file_comparison()
	if not compared.is_empty():
		_add_group(root, {"kind": _FILES, "title": _messages.t("changes.fallback.files",
			{"count": compared.files.size()}), "change": "", "fields": [], "rows": compared.files})
		_groups.back().item.collapsed = false
	var d := diff()
	if not d.is_empty():
		var p: Dictionary = d.project
		var rows := []
		for list in [p.variables, p.componentTypes, p.attributes, p.components]:
			rows.append_array(_passing(list))
		var own := {"kind": EntityDiff.KIND_PROJECT, "change": EntityDiff.MODIFIED, "fields": p.fields}
		var fields: Array = p.fields if not p.fields.is_empty() and _passes(own) else []
		# The project's own fields changed is the project modified, as a
		# board's are the board.
		if not rows.is_empty() or not fields.is_empty():
			_add_group(root, {"kind": _PROJECT, "title": _messages.t("changes.project"),
				"change": EntityDiff.MODIFIED if not fields.is_empty() else "", "fields": fields, "rows": rows})
		for b in d.boards:
			var change := String(b.get("change", ""))
			var board := {"kind": EntityDiff.KIND_BOARD, "change": change, "fields": b.get("fields", [])}
			if change == "" or not _passes(board):
				change = ""
			rows = _passing(b.changes)
			if change != "" or not rows.is_empty():
				_add_group(root, {"kind": _BOARD, "title": String(b.board.name), "change": change,
					"fields": b.get("fields", []) if change != "" else [], "rows": rows, "board": b.board})
	if not _groups.is_empty() and _groups[0].kind == _LOCAL:
		_groups[0].item.collapsed = false
	_show_details(null)


func _add_group(root: TreeItem, g: Dictionary) -> void:
	var item := _tree.create_item(root)
	item.set_text(COLUMN_NAME, g.title)
	item.set_tooltip_text(COLUMN_NAME, g.title)
	if g.change != "":
		item.set_text(COLUMN_CHANGE, _messages.t("changes.change", {"change": g.change}))
	if g.kind == _LOCAL:
		item.set_text(COLUMN_KIND, _messages.t("changes.local.count", {"count": g.rows.size()}))
	elif g.kind == _FILES:
		item.set_text(COLUMN_KIND, _messages.t("changes.local.count", {"count": g.rows.size()}))
	else:
		item.set_text(COLUMN_KIND, _messages.t("changes.count", {"count": g.rows.size()}))
	g.index = _groups.size()
	item.set_metadata(0, {"row": _GROUP, "group": g.index})
	g.item = item
	g.loaded = 0
	_groups.append(g)
	# A row of no text, which shows that the group may be expanded, stands in
	# for its rows until it is.
	if not g.rows.is_empty():
		_tree.create_item(item).set_metadata(0, {"row": _MORE, "group": g.index})
	item.collapsed = true


# _passing returns the changes of list that the filters pass.
func _passing(list: Array) -> Array:
	var out := []
	for e in list:
		if _passes(e):
			out.append(e)
	return out


func _passes(e: Dictionary) -> bool:
	if _hide_cosmetic.button_pressed and e.get("cosmetic", false):
		return false
	if _only_breaking.button_pressed and not _breaking(e):
		return false
	if _only_text.button_pressed and not _textual(e):
		return false
	return true


# _breaking reports whether e is a breaking change: an entity removed, or a
# variable whose type changed, which a game's code that reads it may need to
# follow.
static func _breaking(e: Dictionary) -> bool:
	if e.change == EntityDiff.REMOVED:
		return true
	if e.kind != EntityDiff.KIND_VARIABLE:
		return false
	for field in e.get("fields", []):
		if field.field == "type":
			return true
	return false


# _textual reports whether e is a change of text: of a rich text, a node's
# text or a connection's label, or a node or a connection added or removed
# with one.
static func _textual(e: Dictionary) -> bool:
	for field in e.get("fields", []):
		if field.has("words"):
			return true
	return e.change in [EntityDiff.ADDED, EntityDiff.REMOVED] and (e.has("preview") or e.has("label"))


func _on_item_collapsed(item: TreeItem) -> void:
	var meta = item.get_metadata(0)
	if item.collapsed or typeof(meta) != TYPE_DICTIONARY or meta.row != _GROUP:
		return
	var g: Dictionary = _groups[meta.group]
	if g.loaded == 0:
		_load(g)


# _load adds the next PAGE of the group g's rows to the tree, in place of the
# row that stood in for them, and a row that shows the next PAGE after them,
# where there are more.
func _load(g: Dictionary) -> void:
	var item: TreeItem = g.item
	var last := item.get_child(item.get_child_count() - 1) if item.get_child_count() > 0 else null
	if last != null and last.get_metadata(0).row == _MORE:
		item.remove_child(last)
		last.free()
	var end := mini(g.loaded + PAGE, g.rows.size())
	for i in range(g.loaded, end):
		var row := _tree.create_item(item)
		if g.kind == _LOCAL:
			var file: Dictionary = g.rows[i]
			row.set_text(COLUMN_NAME, file.path)
			row.set_tooltip_text(COLUMN_NAME, file.path)
			row.set_text(COLUMN_CHANGE, _messages.t("changes.local.kind", {"kind": file.kind}))
			row.set_metadata(0, {"row": _FILE, "file": file})
			continue
		if g.kind == _FILES:
			var compared: Dictionary = g.rows[i]
			row.set_text(COLUMN_NAME, PathRules.shown(String(compared.path)))
			row.set_tooltip_text(COLUMN_NAME, PathRules.shown(String(compared.path)))
			row.set_text(COLUMN_CHANGE, _messages.t("changes.fallback.kind", {"kind": compared.kind}))
			row.set_metadata(0, {"row": _COMPARED, "file": compared})
			continue
		var e: Dictionary = g.rows[i]
		var name := _name_of(e)
		row.set_text(COLUMN_NAME, name)
		row.set_tooltip_text(COLUMN_NAME, name)
		row.set_text(COLUMN_CHANGE, _messages.t("changes.change",
			{"change": "cosmetic" if e.get("cosmetic", false) else e.change}))
		row.set_text(COLUMN_KIND, _messages.t("changes.kind", {"kind": e.kind}))
		row.set_metadata(0, {"row": _CHANGE, "change": e})
	g.loaded = end
	if end < g.rows.size():
		var more := _tree.create_item(item)
		more.set_text(COLUMN_NAME, _messages.t("changes.more", {"count": mini(PAGE, g.rows.size() - end),
			"left": g.rows.size() - end}))
		more.set_metadata(0, {"row": _MORE, "group": g.index})


func _on_item_selected() -> void:
	var item := _tree.get_selected()
	var meta = item.get_metadata(0) if item != null else null
	if typeof(meta) == TYPE_DICTIONARY and meta.row == _MORE:
		# The row that shows more is freed as the rows that it shows take its
		# place, which the tree, as it selects the row, must not see: Tree goes
		# on reading the row once this signal returns.
		_show_more.call_deferred(item)
		return
	_show_details(item)


# _show_more adds the next PAGE of the rows of the group of the row more,
# which shows them and which the developer selected, unless the tree was
# listed again since, which freed the row, and selects the first of them.
func _show_more(more) -> void:
	if not is_instance_valid(more):
		return
	var g: Dictionary = _groups[more.get_metadata(0).group]
	var at: int = g.loaded
	_load(g)
	if at < g.item.get_child_count():
		g.item.get_child(at).select(0)


func _on_nothing_selected() -> void:
	_tree.deselect_all()
	_show_details(null)


# _show_details shows what changed of the row item: a change's fields, a
# group's own changes, or a file that an apply would overwrite, or the
# counts of the diff for no row.
func _show_details(item) -> void:
	_details.clear()
	if _messages == null:
		return
	var meta = item.get_metadata(0) if item != null else null
	if typeof(meta) != TYPE_DICTIONARY:
		_show_counts()
		return
	match meta.row:
		_CHANGE:
			_show_change(meta.change)
		_FILE:
			_details.add_text(_messages.t("changes.local.file", {"kind": meta.file.kind,
				"path": _manifest_path.get_base_dir().path_join(meta.file.path)}))
		_COMPARED:
			_details.add_text(_messages.t("changes.fallback.file", {"kind": meta.file.kind,
				"path": _manifest_path.get_base_dir().path_join(PathRules.shown(String(meta.file.path)))}))
		_GROUP:
			var g: Dictionary = _groups[meta.group]
			_bold(g.title)
			if g.kind == _LOCAL:
				_details.newline()
				_details.add_text(LocalFiles.text(_messages, _review.local, _manifest_path.get_base_dir() + "/"))
				return
			if g.kind == _FILES:
				_details.newline()
				_details.add_text(_fallback_text())
				return
			if g.kind == _BOARD and g.change != "":
				_details.newline()
				_details.add_text(_messages.t("changes.board_change", {"change": g.change}))
			_show_fields(g.fields)


# _show_counts shows the counts of the changes of each kind that changed, and
# of every change, as the web's diff does.
func _show_counts() -> void:
	var d := diff()
	if d.is_empty():
		return
	var s: Dictionary = d.summary
	var keys := ["added", "modified", "moved", "removed", "cosmetic"]
	_details.push_table(6)
	_cell(_messages.t("changes.column.kind"), true)
	for key in keys:
		_cell(_messages.t("changes.change", {"change": key}), true)
	for kind in [EntityDiff.KIND_BOARD, EntityDiff.KIND_NODE, EntityDiff.KIND_BRANCH_OUTPUT, EntityDiff.KIND_CONNECTION,
			EntityDiff.KIND_VARIABLE, EntityDiff.KIND_COMPONENT_TYPE, EntityDiff.KIND_ATTRIBUTE, EntityDiff.KIND_COMPONENT,
			EntityDiff.KIND_PROJECT]:
		var counts: Dictionary = s.kinds[kind]
		if counts.added + counts.modified + counts.moved + counts.removed + counts.cosmetic == 0:
			continue
		_cell(_messages.t("changes.kinds", {"kind": kind}), false)
		for key in keys:
			_cell(_messages.t("changes.number", {"count": counts[key]}), false)
	_cell(_messages.t("changes.all"), true)
	for key in keys:
		_cell(_messages.t("changes.number", {"count": s[key]}), true)
	_details.pop()


func _cell(text: String, bold: bool) -> void:
	_details.push_cell()
	if bold:
		_bold(text)
	else:
		_details.add_text(text)
	_details.pop()


# _show_change shows what changed of the entity of the change e: what names
# it, its kind, what happened to it, where it is, and each field's change.
func _show_change(e: Dictionary) -> void:
	_bold(_name_of(e))
	_details.newline()
	_details.add_text(_messages.t("changes.entity", {"change": "cosmetic" if e.get("cosmetic", false) else e.change,
		"kind": e.kind, "type": String(e.get("type", "none")), "id": e.id}))
	var place := ""
	match e.kind:
		EntityDiff.KIND_ATTRIBUTE:
			place = _messages.t("changes.attribute_of", {"type": String(e.get("componentType", ""))})
		EntityDiff.KIND_BRANCH_OUTPUT:
			place = _messages.t("changes.output_of", {"branch": String(e.get("branch", ""))})
		EntityDiff.KIND_CONNECTION:
			place = _messages.t("changes.connection_ends", {"from": String(e.get("from", "")), "to": String(e.get("to", ""))})
	if place != "":
		_details.newline()
		_details.add_text(place)
	if e.has("fromBoard") and e.has("toBoard"):
		_details.newline()
		_details.add_text(_messages.t("changes.moved_boards", {"from": String(e.fromBoard.name), "to": String(e.toBoard.name)}))
	_show_fields(e.get("fields", []))


# _show_fields shows each field's change of fields: its value on either side,
# or a rich text's word by word, and whether what an expression names
# changed.
func _show_fields(fields: Array) -> void:
	for f in fields:
		_details.newline()
		_details.newline()
		var of := String(f.get("attribute", f.get("function", "")))
		_bold(String(f.field) + (" · " + of if of != "" else ""))
		_details.newline()
		var runs: Array = f.get("words", [])
		if not runs.is_empty():
			_show_words(runs)
			var same := true
			for run in runs:
				if run.op != Words.EQUAL:
					same = false
			if same:
				_details.newline()
				_details.add_text(_messages.t("changes.same_words"))
		else:
			_details.add_text(_messages.t("changes.before", {"value": _value_text(f, "before")}))
			_details.newline()
			_details.add_text(_messages.t("changes.after", {"value": _value_text(f, "after")}))
		if f.get("refsChanged", false):
			_details.newline()
			_details.add_text(_messages.t("changes.refs_changed"))


# _show_words shows the runs of a text's change: what went struck through, in
# the editor's colour of errors, and what came underlined, in its colour of
# success, so that a run's change is told by its mark as well as its colour.
func _show_words(runs: Array) -> void:
	for run in runs:
		match run.op:
			Words.DELETE:
				_details.push_color(get_theme_color("error_color", "Editor"))
				_details.push_strikethrough()
				_details.add_text(run.text)
				_details.pop()
				_details.pop()
			Words.INSERT:
				_details.push_color(get_theme_color("success_color", "Editor"))
				_details.push_underline()
				_details.add_text(run.text)
				_details.pop()
				_details.pop()
			_:
				_details.add_text(run.text)


func _bold(text: String) -> void:
	_details.push_bold()
	_details.add_text(text)
	_details.pop()


# _value_text returns the value of the side side of the field's change f as
# text: a string as it is, any other value as its JSON, a whole number as
# one, or that the side does not have the field.
func _value_text(f: Dictionary, side: String) -> String:
	if not f.has(side):
		return _messages.t("changes.no_value")
	var value = f[side]
	return value if typeof(value) == TYPE_STRING else _json_text(value)


# _json_text returns value as JSON, each number that is whole and within a
# double's integers as an integer, as the server writes 2 rather than 2.0.
static func _json_text(value) -> String:
	match typeof(value):
		TYPE_FLOAT:
			if value == floorf(value) and absf(value) < 9007199254740992.0:
				return str(int(value))
			return JSON.stringify(value)
		TYPE_ARRAY:
			var parts := PackedStringArray()
			for item in value:
				parts.append(_json_text(item))
			return "[" + ",".join(parts) + "]"
		TYPE_DICTIONARY:
			var keys: Array = value.keys()
			keys.sort()
			var parts := PackedStringArray()
			for key in keys:
				parts.append(JSON.stringify(String(key)) + ":" + _json_text(value[key]))
			return "{" + ",".join(parts) + "}"
	return JSON.stringify(value)


# _name_of returns what names the change's entity, as what its kind shows of
# it, as the web's diff names it, or its ID, which tells apart those that
# have no name.
static func _name_of(e: Dictionary) -> String:
	match e.kind:
		EntityDiff.KIND_VARIABLE:
			return String(e.get("key", e.id))
		EntityDiff.KIND_COMPONENT_TYPE, EntityDiff.KIND_ATTRIBUTE, EntityDiff.KIND_COMPONENT:
			return String(e.get("name", e.get("key", e.id)))
		EntityDiff.KIND_NODE:
			return String(e.get("title", e.get("preview", e.id)))
		EntityDiff.KIND_CONNECTION:
			return String(e.get("label", e.id))
	return String(e.id)


static func _texts(item: TreeItem) -> Array:
	var out := []
	for column in 3:
		out.append(item.get_text(column))
	return out
