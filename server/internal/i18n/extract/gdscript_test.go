package extract

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestReadGD(t *testing.T) {
	src := "var a := t(\"a.key\")\n" + // 1
		"var b := messages.t('b.key', {\"n\": 2})\n" + // 2
		"var c := t(\"\"\"c.key\"\"\")\n" + // 3
		"var d := t(r\"d.key\")\n" + // 4
		"var e := t(key)\n" + // 5
		"var f := t(\"f.\" + kind)\n" + // 6
		"var g := t()\n" + // 7
		"func t(key: String) -> String:\n" + // 8: a declaration
		"\treturn key\n" + // 9
		"# t(\"in.a.comment\")\n" + // 10
		"var h := \"t('in.a.string')\"\n" + // 11
		"var i := t(&\"a.string_name\")\n" + // 12
		"var j := t(\n\t\"j.key\",\n\t{}\n)\n" // 13, its key on 14
	uses, keys, problems := readGD("x.gd", []byte(src))
	if want := []string{"a.key", "b.key", "c.key", "d.key", "j.key"}; !slices.Equal(keys, want) {
		t.Errorf("keys = %v, want %v", keys, want)
	}
	if want := []use{{"x.gd", 1}, {"x.gd", 2}, {"x.gd", 3}, {"x.gd", 4}, {"x.gd", 14}}; !slices.Equal(uses, want) {
		t.Errorf("uses = %v, want %v", uses, want)
	}
	var lines []int
	for _, p := range problems {
		lines = append(lines, p.Line)
	}
	if want := []int{5, 6, 7, 12}; !slices.Equal(lines, want) {
		t.Errorf("problems on lines %v, want %v: %v", lines, want, problems)
	}

	if _, _, problems := readGD("open.gd", []byte("var a := t(\"a.key\")\nvar s := \"\"\"never closed\nt(\"b.key\")\n")); len(problems) != 1 ||
		problems[0].Line != 2 {
		t.Errorf("a multi-line string that never closes: %v", problems)
	}
}

// TestHardcodedText checks that the rule against text written in the addon's
// code instead of its catalog catches a literal newly added to a fixture, in
// each place that it reads, and nothing else.
//
// Verifies: FR-I18N-01/AC1
func TestHardcodedText(t *testing.T) {
	root := t.TempDir()
	writeTree(t, root, map[string]string{
		"godot/addons/storycreep/editor/dock.gd": `@tool
extends VBoxContainer

func _init() -> void:
	_label.text = "Connected"
	tooltip_text = t("dock.tooltip", {"name": "x"})
	_dialog.dialog_text += "Apply?"
	_hint.placeholder_text = "https://" + t("dock.url")
	_title.title = (
		"Releases"
	)
	push_warning("Storycreep: %s" % reason)
	print(t("dock.ready"), " ", "done")
	_tabs.set_tab_title(0, "Status")
	_menu.add_item(t("menu.check"), 1)
	add_control_to_bottom_panel(self, "Storycreep")
	print("%d.%d" % [4, 3])
	var text = "a local variable"
	if _label.text == "Connected":
		pass
	_label.name = "ConnectionLabel"
	emit_signal(&"text_changed")
	print(&"a_string_name", ^"Node/Path")
	_label.text = t("dock.prefix") + \
		"Online"
	_label.text = """ -
- """ + "Offline"
	_label.name = "OfflineLabel"
	_button.pressed.connect(func(): _label.text = t("dock.done"))
	var scene := load("res://addons/storycreep/editor/tab.tscn")
	get_node("Status").queue_free()
	var handlers := [func(): _label.text = t("dock.done"), "Pending"]
	_label.text = t("dock.ready"); _label.name = "StatusLabel"
	_menu.add_icon_item(get_theme_icon("Reload", "EditorIcons"), t("menu.reload"))
	_menu.add_icon_item(_icon, "Reload")
	_dialog.add_button(t("dialog.apply"), true, "apply")
	add_tool_menu_item(t("menu.tool"), func(): print("Done"))
	_item.set_text(0, "Name")
	var label_text: String
	label_text = "a variable"
	self.text = "Self"
	print($"Panel/Label".text, %"Status".visible)
	print("%s" % "Ready")

func set_text(value: String) -> void:
	pass

func show_status(status_text = "Idle") -> void:
	status_text = "Busy"
`,
		// The catalog's implementation, and the runtime, are not read.
		"godot/addons/storycreep/editor/i18n/messages.gd": `func t(key: String) -> String:
	push_error("Storycreep: no message")
	return key
`,
		"godot/addons/storycreep/runtime/flow.gd": `func fail() -> void:
	push_error("the flow cannot continue")
`,
	})
	problems, err := HardcodedText(root, Catalogs[2])
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, p := range problems {
		got = append(got, p.String())
	}
	want := []string{
		`godot/addons/storycreep/editor/dock.gd:5: the text "Connected" is assigned to text, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
		`godot/addons/storycreep/editor/dock.gd:7: the text "Apply?" is assigned to dialog_text, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
		`godot/addons/storycreep/editor/dock.gd:8: the text "https://" is assigned to placeholder_text, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
		`godot/addons/storycreep/editor/dock.gd:10: the text "Releases" is assigned to title, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
		`godot/addons/storycreep/editor/dock.gd:12: the text "Storycreep: %s" is an argument of push_warning, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
		`godot/addons/storycreep/editor/dock.gd:13: the text "done" is an argument of print, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
		`godot/addons/storycreep/editor/dock.gd:14: the text "Status" is an argument of set_tab_title, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
		`godot/addons/storycreep/editor/dock.gd:16: the text "Storycreep" is an argument of add_control_to_bottom_panel, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
		`godot/addons/storycreep/editor/dock.gd:25: the text "Online" is assigned to text, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
		`godot/addons/storycreep/editor/dock.gd:27: the text "Offline" is assigned to text, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
		`godot/addons/storycreep/editor/dock.gd:35: the text "Reload" is an argument of add_icon_item, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
		`godot/addons/storycreep/editor/dock.gd:37: the text "Done" is an argument of print, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
		`godot/addons/storycreep/editor/dock.gd:38: the text "Name" is an argument of set_text, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
		`godot/addons/storycreep/editor/dock.gd:41: the text "Self" is assigned to text, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
		`godot/addons/storycreep/editor/dock.gd:43: the text "Ready" is an argument of print, so people read it in English alone; show a message of the addon's catalog instead, with t("key")`,
	}
	if !slices.Equal(got, want) {
		t.Errorf("problems:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

// TestAddonText checks that the addon's code writes no text for people to
// read but the messages of its catalog.
//
// Verifies: FR-I18N-01/AC1
func TestAddonText(t *testing.T) {
	problems, err := HardcodedText(filepath.Join("..", "..", "..", ".."), Catalogs[2])
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range problems {
		t.Error(p)
	}
}
