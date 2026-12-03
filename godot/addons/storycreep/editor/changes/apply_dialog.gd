@tool
extends ConfirmationDialog

## The Apply changes dialog of the Storycreep dock (PRD §7.5 step 5, §8.2,
## FR-SYNC-03 AC3): the confirmation of an apply, which names the release
## that it writes, counts its changes, lists the game's files that it
## overwrites that were changed by hand, and offers to back them up first,
## on at first (§7.7). Nothing is applied until the developer confirms it
## with the dialog's button, which names the release too; the Changes tab
## then applies it (changes_tab.gd).
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const LocalFiles := preload("../pull/local_files.gd")

var _text := Label.new()
var _backup := CheckBox.new()


func _init() -> void:
	var box := VBoxContainer.new()
	_text.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_text.custom_minimum_size.x = 420
	box.add_child(_text)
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
	title = messages.t("apply.dialog.title", {"version": version})
	get_ok_button().text = messages.t("apply.dialog.ok", {"version": version})
	get_cancel_button().text = messages.t("apply.dialog.cancel")
	var total: int = summary.added + summary.removed + summary.modified + summary.moved + summary.cosmetic
	_text.text = messages.t("apply.dialog.text", {"version": version, "dir": dir + "/", "total": total,
		"added": summary.added, "modified": summary.modified, "moved": summary.moved, "removed": summary.removed,
		"cosmetic": summary.cosmetic}) + "\n\n" + LocalFiles.text(messages, local, dir + "/")
	_backup.text = messages.t("apply.dialog.backup")
	_backup.button_pressed = true
	_backup.visible = not local.files.is_empty()
	popup_centered()


## What the dialog says, and whether the backup is on.
func text_shown() -> String:
	return _text.text


func backup_on() -> bool:
	return _backup.visible and _backup.button_pressed


## Turns the backup off, or on, as the developer does with its checkbox.
func set_backup(on: bool) -> void:
	_backup.button_pressed = on
