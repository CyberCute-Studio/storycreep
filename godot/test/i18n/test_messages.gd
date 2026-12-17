extends GutTest

# The addon's catalogs, and how its messages pick a locale and fall back to
# English.

const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const MessageFormat := preload("res://addons/storycreep/editor/i18n/message_format.gd")
const CATALOGS := "res://addons/storycreep/editor/i18n"

var _dir := ""


func before_each():
	_dir = ""


func after_each():
	if _dir != "":
		for file in DirAccess.get_files_at(_dir):
			DirAccess.remove_absolute(_dir.path_join(file))
		DirAccess.remove_absolute(_dir)


# _catalogs writes catalogs, JSON text by locale, to a directory of their own
# under user://, and returns it.
func _catalogs(catalogs: Dictionary) -> String:
	_dir = "user://storycreep-test-catalogs-%d" % Time.get_ticks_usec()
	DirAccess.make_dir_recursive_absolute(_dir)
	for tag in catalogs:
		var f := FileAccess.open(_dir.path_join(tag + ".json"), FileAccess.WRITE)
		f.store_string(catalogs[tag])
		f.close()
	return _dir


# Every catalog of the addon is of a locale whose plural rules and number
# format the addon has, and each of its messages parses, as the server's
# parser, which extraction checks them with, parses them.
func test_the_addons_catalogs_parse():
	var files := DirAccess.get_files_at(CATALOGS)
	assert_has(files, "en.json", "the source catalog")
	for file in files:
		if file.get_extension() != "json":
			continue
		assert_true(MessageFormat.has_rules(file.get_basename()), "%s is of a locale with rules" % file)
		var catalog = JSON.parse_string(FileAccess.get_file_as_string(CATALOGS.path_join(file)))
		assert_eq(typeof(catalog), TYPE_DICTIONARY, file)
		if typeof(catalog) != TYPE_DICTIONARY:
			continue
		for key in catalog:
			assert_eq(MessageFormat.parse(catalog[key]).error, "", "%s: %s" % [file, key])


func test_a_locale_is_read_as_godot_and_bcp_47_write_it():
	var available := ["en", "cs", "pt-BR"]
	assert_eq(Messages.resolve("cs", available), "cs")
	assert_eq(Messages.resolve("cs_CZ", available), "cs")
	assert_eq(Messages.resolve("CS-cz", available), "cs")
	assert_eq(Messages.resolve("pt_BR", available), "pt-BR")
	assert_eq(Messages.resolve("pt", available), "en", "no catalog of Portuguese alone")
	assert_eq(Messages.resolve("de_DE", available), "en")
	assert_eq(Messages.resolve("", available), "en")


# The addon's Czech catalog (PRD FR-I18N-03) shows a Czech editor the dock
# in Czech, and an editor of a language that the addon has no catalog of in
# English.
func test_the_editors_messages_are_in_the_editors_language():
	var czech := Messages.new("cs_CZ")
	assert_eq(czech.locale, "cs")
	assert_eq(czech.t("dock.tab.connection"), "Připojení")
	assert_eq(czech.t("dock.title"), "Storycreep")
	var german := Messages.new("de_DE")
	assert_eq(german.locale, "en")
	assert_eq(german.t("dock.tab.connection"), "Connection")
	assert_eq(czech.problems, PackedStringArray())
	assert_eq(german.problems, PackedStringArray())


# A message that a translation lacks, or has empty, is shown in English, and
# formatted as English, the locale that its options are written for; one
# that it has is formatted in its locale.
func test_a_message_that_a_translation_lacks_is_english():
	var dir := _catalogs({
		"en": JSON.stringify({
			"boards": "{n, plural, one {# board} other {# boards}}",
			"empty": "{n, plural, one {# file} other {# files}}",
			"files": "{n, plural, one {# file} other {# files}}",
		}),
		"cs": JSON.stringify({
			"empty": "",
			"files": "{n, plural, one {# soubor} few {# soubory} many {# souboru} other {# souborů}}",
		}),
	})
	var messages := Messages.new("cs_CZ", dir)
	assert_eq(messages.locale, "cs")
	assert_eq(messages.t("boards", {"n": 1200}), "1,200 boards")
	assert_eq(messages.t("empty", {"n": 1200}), "1,200 files")
	assert_eq(messages.t("files", {"n": 1200}), "1 200 souborů")
	assert_eq(messages.t("files", {"n": 3}), "3 soubory")
	assert_eq(Messages.new("de", dir).t("files", {"n": 3}), "3 files")


# A key that no catalog has, and a message that lacks an argument, are shown
# as their key, and reported once.
func test_a_message_that_cannot_be_shown_is_its_key():
	var dir := _catalogs({"en": JSON.stringify({"hello": "Hello, {name}!"})})
	var messages := Messages.new("en", dir)
	messages.quiet = true
	assert_eq(messages.t("hello", {"name": "Ada"}), "Hello, Ada!")
	assert_eq(messages.t("missing"), "missing")
	assert_eq(messages.t("missing"), "missing")
	assert_eq(messages.t("hello"), "hello")
	assert_eq(messages.problems.size(), 2, str(messages.problems))
