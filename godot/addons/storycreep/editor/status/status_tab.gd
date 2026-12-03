@tool
extends ScrollContainer

## The Status tab of the Storycreep dock (PRD §8.2, FR-SYNC-08): the local
## snapshot cache (pull/snapshot_cache.gd), outside the game's source tree,
## as how many releases of how many projects it holds, the bytes that they
## take, and where it is; how many releases of each project it keeps, which
## the developer sets, as their editor settings keep it
## (DeveloperSettings.cache_retention), and which prunes the cache at once,
## never pruning the release that the game's files pin nor the one that the
## Releases tab shows the review of; and Clear cache, which removes every
## release that it holds, of every project, while no review fetches one into
## it. The cache is never needed for the game to run: clearing it leaves
## every file of the game as it is, and a review fetches a release again
## (AC1). The summary is read again as the cache changes, and as the dock
## reads the project's files again, where another checkout of the game,
## which shares user://, changed the cache (reload). Plan item 100 adds the
## manifest's summary, Validate, and Repair.
##
## The tab scrolls, as the dock's other tabs do.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const SnapshotCache := preload("../pull/snapshot_cache.gd")
const DeveloperSettings := preload("../connection/developer_settings.gd")

var _messages
var _settings
var _cache
# _kept returns the IDs of the releases that retention never prunes: the
# one that the game's files pin, and the one whose review is shown.
var _kept := Callable()
var _result_failed := false
# _stale is whether the cache changed since the summary was read, and _shown
# the cache's entries that the summary was read of.
var _stale := true
var _shown := []

var _box := VBoxContainer.new()
var _summary := Label.new()
var _retention_label := Label.new()
var _retention := SpinBox.new()
var _clear := Button.new()
var _result := Label.new()


func _init() -> void:
	horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	add_child(_box)
	for label in [_summary, _result]:
		label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		label.custom_minimum_size.x = 240
	_box.add_child(_summary)
	var row := HFlowContainer.new()
	_retention.min_value = 1
	_retention.max_value = DeveloperSettings.RETENTION_MAX
	_retention.step = 1
	_retention.rounded = true
	for control in [_retention_label, _retention, _clear]:
		row.add_child(control)
	_box.add_child(row)
	_box.add_child(_result)
	_retention.value_changed.connect(func(value: float): set_retention(int(value)))
	_clear.pressed.connect(clear_cache)


## Shows the tab in the messages given, with the retention of settings, a
## DeveloperSettings, of the snapshot cache cache, a SnapshotCache, whose
## pruning keeps the releases whose IDs kept, a Callable, returns.
func setup(messages, settings, cache, kept: Callable) -> void:
	_messages = messages
	_settings = settings
	_cache = cache
	_kept = kept
	_retention_label.text = messages.t("status.retention")
	_retention.tooltip_text = messages.t("status.retention.tooltip")
	_clear.text = messages.t("status.clear")
	_clear.tooltip_text = messages.t("status.clear.tooltip")
	_retention.set_value_no_signal(settings.cache_retention())
	if not cache.changed.is_connected(_on_cache_changed):
		cache.changed.connect(_on_cache_changed)
	_on_cache_changed()


## Removes every release that the cache holds, as Clear cache does, unless a
## review fetches one into it, and returns what SnapshotCache.clear returned.
func clear_cache() -> Dictionary:
	var out: Dictionary = _cache.clear()
	if out.ok:
		_show_result(_messages.t("status.cleared", {"count": out.snapshots}), false)
	elif out.error == SnapshotCache.BUSY:
		_show_result(_messages.t("status.clear.busy"), true)
	else:
		_show_result(_messages.t("status.clear.failed", {"dir": ProjectSettings.globalize_path(_cache.dir)}), true)
	return out


## Keeps count releases of each project in the cache, as the developer sets
## it, and prunes the cache to it at once, and returns the IDs of the
## releases that it removed, which the tab shows, or nothing, in place of the
## result of its last action, where it removed none.
func set_retention(count: int) -> Array:
	_settings.set_cache_retention(count)
	_retention.set_value_no_signal(_settings.cache_retention())
	var removed: Array = _cache.prune_all(_settings.cache_retention(), _kept.call() if _kept.is_valid() else [])
	_show_result(_messages.t("status.pruned", {"count": removed.size()}) if not removed.is_empty() else "", false)
	return removed


## Shows the cache's summary again if its releases changed otherwise than
## through this editor, as when another checkout of the game, which shares
## user://, cleared it, which the dock finds as it reads the project's files
## again (Dock.reload): at once while the tab is shown, or else once it is
## shown. Only the releases' records are read to find it, not every file of
## the cache, since the dock reads the project's files again on every save of
## a scene.
func reload() -> void:
	if not is_visible_in_tree():
		_stale = true
	elif _cache.entries() != _shown:
		_show_summary()


## What the tab shows: the cache's summary, the result of its last action,
## how many releases of each project the cache keeps, and whether Clear
## cache is enabled.
func summary_text() -> String:
	if _stale:
		_show_summary()
	return _summary.text


func result_text() -> String:
	return _result.text


func retention() -> int:
	return int(_retention.value)


func clear_enabled() -> bool:
	return not _clear.disabled


# _on_cache_changed shows whether Clear cache is enabled, and the cache's
# summary, which opens every file of the cache, while the tab is shown, or
# else once it is shown again: the cache changes as every review starts and
# ends.
func _on_cache_changed() -> void:
	_clear.disabled = _cache.busy()
	_stale = true
	if is_visible_in_tree():
		_show_summary()


func _show_summary() -> void:
	_stale = false
	_shown = _cache.entries()
	var usage: Dictionary = _cache.usage()
	var path := ProjectSettings.globalize_path(_cache.dir)
	if usage.snapshots == 0:
		_summary.text = _messages.t("status.cache.empty", {"path": path})
	else:
		var bytes: int = usage.bytes
		var unit := "kb" if bytes < 1024 * 1024 else "mb"
		var amount: float = ceilf(bytes / 1024.0) if unit == "kb" else roundf(bytes * 10.0 / (1024.0 * 1024.0)) / 10.0
		_summary.text = _messages.t("status.cache", {"snapshots": usage.snapshots, "projects": usage.projects,
			"amount": amount, "unit": unit, "path": path})


func _show_result(text: String, failed: bool) -> void:
	_result.text = text
	_result_failed = failed
	_color()


func _notification(what: int) -> void:
	if what == NOTIFICATION_THEME_CHANGED:
		_color()
	elif (what == NOTIFICATION_VISIBILITY_CHANGED or what == NOTIFICATION_ENTER_TREE) and _stale and _cache != null \
			and is_visible_in_tree():
		_show_summary()


# _color shows a failure in the editor theme's error colour.
func _color() -> void:
	if not is_inside_tree():
		return
	if _result_failed:
		_result.add_theme_color_override("font_color", get_theme_color("error_color", "Editor"))
	else:
		_result.remove_theme_color_override("font_color")
