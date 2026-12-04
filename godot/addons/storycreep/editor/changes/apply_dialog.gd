@tool
extends ConfirmationDialog

## The Apply changes dialog of the Storycreep dock (PRD §7.5 step 5, §8.2,
## FR-SYNC-03 AC3): the confirmation of an apply, which names the release
## that it writes, or the release that a rollback goes back to (FR-SYNC-05),
## counts its changes, lists the game's files that it overwrites that were
## changed by hand, and offers to back them up first, on at first (§7.7).
## Nothing is applied until the developer confirms it with the dialog's
## button, which names the release too; the Changes tab then applies it
## (changes_tab.gd). A text of more than LINES lines, as the dialog wraps
## them, as of a long list of files, or of long paths, or at a larger editor
## scale, scrolls, so that the dialog, which is as tall as what it holds,
## never puts its buttons below the screen. The Status tab's Repair confirms
## its repair in one too (status/status_tab.gd, show_text).
##
## The working draft has a confirmation of its own (§7.8, FR-SYNC-06 AC1):
## its title and its button name the working draft, and a line above its
## text, in the editor's warning colour, names the project and when the
## draft was exported, and says that the data is a draft that no release
## pins. Where the Changes tab compares the files one by one, as no entity
## diff is available (§7.5 step 4), the dialog counts the files that the
## apply adds, removes, and writes again, and its button is enabled only
## once the developer ticks that they apply it without an entity diff, the
## extra confirmation of §7.5. Where the connection settings' policy pin
## names another release than the one applied, or the target is the draft,
## which none passes (§7.6), or its pinnedVersion is no version, the dialog
## says that Validate will fail.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const LocalFiles := preload("../pull/local_files.gd")

## How many lines of its text, as it wraps them, the dialog shows before the
## text scrolls.
const LINES := 16

var _warning := Label.new()
var _scroll := ScrollContainer.new()
var _text := Label.new()
var _acknowledge := CheckBox.new()
var _backup := CheckBox.new()


func _init() -> void:
	var box := VBoxContainer.new()
	_warning.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_warning.custom_minimum_size.x = 420
	_warning.visible = false
	box.add_child(_warning)
	_text.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_text.custom_minimum_size.x = 420
	_text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_scroll.add_child(_text)
	box.add_child(_scroll)
	for check in [_acknowledge, _backup]:
		# A button wraps its text from Godot 4.3, and this script parses in 4.2.
		check.set("autowrap_mode", TextServer.AUTOWRAP_WORD_SMART)
		box.add_child(check)
	_backup.button_pressed = true
	_acknowledge.visible = false
	_acknowledge.toggled.connect(func(_on: bool): _update_ok())
	add_child(box)


## Shows the dialog, in messages, for an apply of target, {"kind": "release",
## "rollback", or "draft", "version", the release's, or "", "project", the
## draft's project's name, "time", when the draft was exported, as the dock
## shows a time, "fallback", "" or why no entity diff is available}, over
## the game's files in dir, as res://storycreep, whose diff summary is the
## diff's counts, as EntityDiff.compare gives them, or, where compared, the
## comparison of the files one by one (ChangesTab.file_comparison), is not
## {}, its counts; that overwrites the files that local, as LocalFiles.check
## returns them, lists, with the backup on, where it overwrites any; and
## that the policy pin pinned, the version that the connection settings pin,
## or "" where they pin none or pin the target, makes Validate fail on, as
## does a pinnedVersion that is not a version, where valid is not set.
func open(messages, target: Dictionary, dir: String, summary: Dictionary, local: Dictionary,
		compared: Dictionary = {}, pinned: String = "", valid: bool = true) -> void:
	var kind := String(target.get("kind", "release"))
	if not kind in ["rollback", "draft"]:
		kind = "release"
	var args := {"target": kind, "version": String(target.get("version", "")),
		"project": String(target.get("project", "")), "time": String(target.get("time", "")), "dir": dir + "/"}
	var text := ""
	if not compared.is_empty():
		args.merge({"added": compared.added, "removed": compared.removed, "changed": compared.changed})
		text = messages.t("apply.dialog.files", args)
	else:
		var total: int = summary.added + summary.removed + summary.modified + summary.moved + summary.cosmetic
		args.merge({"total": total, "added": summary.added, "modified": summary.modified, "moved": summary.moved,
			"removed": summary.removed, "cosmetic": summary.cosmetic})
		text = messages.t("apply.dialog.text", args)
	if pinned != "" or not valid:
		text += "\n\n" + messages.t("apply.dialog.pinned", {"pinned": pinned, "target": kind,
			"version": args.version, "valid": "yes" if valid else "no"})
	show_text(messages, messages.t("apply.dialog.title", args), messages.t("apply.dialog.ok", args),
			text + "\n\n" + LocalFiles.text(messages, local, dir + "/"), not local.files.is_empty(),
			messages.t("apply.dialog.draft", args) if kind == "draft" else "",
			messages.t("apply.dialog.acknowledge") if not compared.is_empty() else "")


## Shows the dialog, in messages, with the title heading, whose button says
## ok, and which says text, with the backup on, and shown where backup is
## set; warning, where it is not "", above the text in the editor's warning
## colour; and acknowledge, where it is not "", as a checkbox that enables
## the button once it is ticked.
func show_text(messages, heading: String, ok: String, text: String, backup: bool, warning: String = "",
		acknowledge: String = "") -> void:
	title = heading
	get_ok_button().text = ok
	get_cancel_button().text = messages.t("apply.dialog.cancel")
	_warning.text = warning
	_warning.visible = warning != ""
	if is_inside_tree():
		_warning.add_theme_color_override("font_color", get_theme_color("warning_color", "Editor"))
	_text.text = text
	# Past LINES lines, as the label wraps them at its narrowest, the text
	# scrolls in a box of LINES lines; up to them, the dialog is as tall as the
	# text. A long path wraps, and so does every line sooner at a larger
	# editor scale, whose font is larger while the label's width is not.
	var font := _text.get_theme_font("font")
	var font_size := _text.get_theme_font_size("font_size")
	var width := _text.custom_minimum_size.x - _text.get_theme_stylebox("normal").get_minimum_size().x
	var wrapped := font.get_multiline_string_size(_text.text, HORIZONTAL_ALIGNMENT_LEFT, width, font_size, -1,
			TextServer.BREAK_MANDATORY | TextServer.BREAK_WORD_BOUND | TextServer.BREAK_ADAPTIVE)
	var long := wrapped.y > (LINES + 0.5) * font.get_height(font_size)
	_scroll.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_AUTO if long else ScrollContainer.SCROLL_MODE_DISABLED
	var line := int(font.get_height(font_size)) + _text.get_theme_constant("line_spacing")
	_scroll.custom_minimum_size.y = LINES * line if long else 0
	_scroll.scroll_vertical = 0
	_backup.text = messages.t("apply.dialog.backup")
	_backup.button_pressed = true
	_backup.visible = backup
	_acknowledge.text = acknowledge
	_acknowledge.set_pressed_no_signal(false)
	_acknowledge.visible = acknowledge != ""
	_update_ok()
	# As tall as what it holds now, not as the last list that it showed.
	reset_size()
	popup_centered()


## What the dialog says, its warning, whether its text scrolls, whether the
## backup is on, and whether the developer ticked that they apply it without
## an entity diff, where the dialog asks.
func text_shown() -> String:
	return _text.text


func warning_shown() -> String:
	return _warning.text if _warning.visible else ""


## Whether the dialog's warning is in the editor's warning colour.
func warning_colored() -> bool:
	return _warning.visible and _warning.has_theme_color_override("font_color") \
			and _warning.get_theme_color("font_color") == get_theme_color("warning_color", "Editor")


func scrolls() -> bool:
	return _scroll.vertical_scroll_mode != ScrollContainer.SCROLL_MODE_DISABLED


func backup_on() -> bool:
	return _backup.visible and _backup.button_pressed


func acknowledged() -> bool:
	return _acknowledge.visible and _acknowledge.button_pressed


## Whether the dialog asks the developer to tick that they apply it without
## an entity diff, and whether its button is enabled.
func asks_acknowledgement() -> bool:
	return _acknowledge.visible


func ok_enabled() -> bool:
	return not get_ok_button().disabled


## Turns the backup off, or on, as the developer does with its checkbox.
func set_backup(on: bool) -> void:
	_backup.button_pressed = on


## Ticks that the developer applies it without an entity diff, or not, as
## they do with its checkbox.
func set_acknowledged(on: bool) -> void:
	_acknowledge.button_pressed = on


func _update_ok() -> void:
	get_ok_button().disabled = _acknowledge.visible and not _acknowledge.button_pressed
