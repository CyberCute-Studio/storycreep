@tool
extends RefCounted

## The addon's messages (PRD FR-I18N-01): the catalogs of this directory, one
## JSON file per locale, named after its BCP 47 tag, as en.json, each of
## messages by key, in the ICU MessageFormat that message_format.gd formats.
## English is the source language: its catalog has every message, and a
## message that another locale's catalog lacks, or has empty, is shown in
## English, and formatted as English, the locale that its options are written
## for. pnpm i18n:extract keeps the catalogs to the keys that the addon's code
## names, each in a call of t with a string literal, as t("dock.title")
## (CONTRIBUTING.md, "Strings and translations").
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const MessageFormat := preload("message_format.gd")

## The source locale, whose catalog has every message.
const SOURCE := "en"

## The locale of the catalog that t reads first: the one that resolve picked
## for the locale that the messages were made for.
var locale: String

## The problems that t found, each once, which it reports as errors too unless
## quiet is set, as in a test of a problem.
var problems: PackedStringArray = []
var quiet := false

# _messages are the catalogs' messages by locale, then by key, as their
# sources; _parsed the messages that t parsed, by locale, then by key, each
# as parse returned it.
var _messages := {}
var _parsed := {}
# _reported are the keys whose problem t has reported, so that each is
# reported once.
var _reported := {}


## Makes the messages of a locale as Godot names one, as cs_CZ, or as BCP 47
## does, as cs-CZ, from the catalogs of the directory dir, by default this
## script's.
func _init(requested: String = "", dir: String = "") -> void:
	if dir == "":
		dir = get_script().resource_path.get_base_dir()
	for file in DirAccess.get_files_at(dir):
		if file.get_extension() != "json":
			continue
		var tag := file.get_basename()
		var catalog = JSON.parse_string(FileAccess.get_file_as_string(dir.path_join(file)))
		if typeof(catalog) != TYPE_DICTIONARY or not MessageFormat.has_rules(tag):
			push_error("Storycreep: the catalog %s is not one of messages by key of a locale with rules" % file)
			continue
		_messages[tag] = catalog
	locale = resolve(requested, _messages.keys())


## Returns the locale among available, BCP 47 tags, that requested, a locale as
## Godot or BCP 47 writes one, is shown in: the one that is requested, or else
## the one of its language, or else the source locale. Tags are compared
## ignoring their case.
static func resolve(requested: String, available: Array) -> String:
	var wanted := requested.replace("_", "-").to_lower()
	var language := wanted.get_slice("-", 0)
	var of_language := ""
	for tag in available:
		var t := String(tag).to_lower()
		if t == wanted:
			return tag
		if t == language:
			of_language = tag
	if of_language != "":
		return of_language
	return SOURCE


## Returns the message of key, formatted with args, whose values are strings
## and numbers by the arguments' names. A key that no catalog has, and a
## message that does not parse or lacks an argument, are reported once, as
## errors, and shown as the key.
func t(key: String, args: Dictionary = {}) -> String:
	var shown := locale
	if not _has(shown, key):
		shown = SOURCE
		if not _has(shown, key):
			return _report(key, "no catalog has the key")
	var parsed := _parse(shown, key)
	if parsed.error != "":
		return _report(key, "its message in %s.json does not parse: %s" % [shown, parsed.error])
	var formatted := MessageFormat.format(parsed.nodes, shown, args)
	if formatted.error != "":
		return _report(key, formatted.error)
	return formatted.text


func _has(tag: String, key: String) -> bool:
	return _messages.has(tag) and typeof(_messages[tag].get(key)) == TYPE_STRING and _messages[tag][key] != ""


func _parse(tag: String, key: String) -> Dictionary:
	if not _parsed.has(tag):
		_parsed[tag] = {}
	if not _parsed[tag].has(key):
		_parsed[tag][key] = MessageFormat.parse(_messages[tag][key])
	return _parsed[tag][key]


func _report(key: String, problem: String) -> String:
	if not _reported.has(key):
		_reported[key] = true
		var why := "the message %s cannot be shown: %s" % [key, problem]
		problems.append(why)
		if not quiet:
			push_error("Storycreep: " + why)
	return key
