@tool
extends ConfirmationDialog

## The Apply changes dialog of the Storycreep dock (PRD §7.5 step 5, §8.2,
## FR-SYNC-03 AC3): the confirmation of an apply, which names the release
## that it writes, counts its changes, lists the game's files that it
## overwrites that were changed by hand, and offers to back them up first,
## on at first (§7.7). Nothing is applied until the developer confirms it
## with the dialog's button, which names the release too; the Changes tab
## then applies it (changes_tab.gd). A text of more than LINES lines, as the
## dialog wraps them, as of a long list of files, or of long paths, or at a
## larger editor scale, scrolls, so that the dialog, which is as tall as what
## it holds, never puts its buttons below the screen. The Status tab's
## Repair confirms its repair in one too (status/status_tab.gd, show_text).
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const LocalFiles := preload("../pull/local_files.gd")

## How many lines of its text, as it wraps them, the dialog shows before the
## text scrolls.
const LINES := 16

var _scroll := ScrollContainer.new()
var _text := Label.new()
var _backup := CheckBox.new()


func _init() -> void:
	var box := VBoxContainer.new()
	_text.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_text.custom_minimum_size.x = 420
	_text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_scroll.add_child(_text)
	box.add_child(_scroll)
	_backup.button_pressed = true
	# A button wraps its text from Godot 4.3, and this script parses in 4.2.
	_backup.set("autowrap_mode", TextServer.AUTOWRAP_WORD_SMART)
	box.add_child(_backup)
	add_child(box)


## Shows the dialog, in messages, for an apply of the release version over
## the game's files in dir, as res://storycreep, whose diff summary is the
## diff's counts, as EntityDiff.compare gives them, and that overwrites the
## files that local, as LocalFiles.check returns them, lists, with the
## backup on, where it overwrites any.
func open(messages, version: String, dir: String, summary: Dictionary, local: Dictionary) -> void:
	var total: int = summary.added + summary.removed + summary.modified + summary.moved + summary.cosmetic
	show_text(messages, messages.t("apply.dialog.title", {"version": version}),
			messages.t("apply.dialog.ok", {"version": version}),
			messages.t("apply.dialog.text", {"version": version, "dir": dir + "/", "total": total,
				"added": summary.added, "modified": summary.modified, "moved": summary.moved,
				"removed": summary.removed, "cosmetic": summary.cosmetic}) + "\n\n"
				+ LocalFiles.text(messages, local, dir + "/"),
			not local.files.is_empty())


## Shows the dialog, in messages, with the title heading, whose button says
## ok, and which says text, with the backup on, and shown where backup is
## set.
func show_text(messages, heading: String, ok: String, text: String, backup: bool) -> void:
	title = heading
	get_ok_button().text = ok
	get_cancel_button().text = messages.t("apply.dialog.cancel")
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
	# As tall as what it holds now, not as the last list that it showed.
	reset_size()
	popup_centered()


## What the dialog says, whether its text scrolls, and whether the backup
## is on.
func text_shown() -> String:
	return _text.text


func scrolls() -> bool:
	return _scroll.vertical_scroll_mode != ScrollContainer.SCROLL_MODE_DISABLED


func backup_on() -> bool:
	return _backup.visible and _backup.button_pressed


## Turns the backup off, or on, as the developer does with its checkbox.
func set_backup(on: bool) -> void:
	_backup.button_pressed = on
