@tool
extends RefCounted

## The export presets' check of Validate (validate.gd, PRD FR-GODOT-04 AC2,
## §8.7): whether each export preset of the game, as res://export_presets.cfg
## holds them, would leave a JSON file of res://storycreep/ out of the game
## that it exports, which the runtime reads, and Godot then has no other
## copy of. It reads a preset as Godot's exporter does, which Godot 4.3 and
## 4.7 do alike:
##
## - its resources, by its export_filter: every file of the project that
##   Godot reads as a resource, a JSON file among them ("all_resources"); every
##   such file but those that it selects ("exclude"); those that it selects,
##   and what they depend on, which no JSON file is of ("resources"); the
##   scenes that it selects and what they depend on, which leaves every JSON
##   file out ("scenes"); or, for a dedicated server, every file but those
##   whose mode, or whose nearest folder's, of the res://…/ folders that end
##   in /, is "remove" ("customized");
## - then each file that its include filter names, a pattern of a list
##   separated by commas, as storycreep/*.json, matched with res:// and
##   without, ignoring case, where * is any text, / too, and ? any character;
## - and then not one that its exclude filter names so.
##
## A preset of another export_filter, which no Godot of the addon's range
## writes, is passed over. The patterns are matched against the paths of the
## files, not against the folders that hold them.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Disk := preload("../pull/disk.gd")

## The presets of a project.
const PATH := "res://export_presets.cfg"
## The include filter that keeps the game's narrative in an export, which the
## addon's README gives.
const FILTER := "storycreep/*.json"

## Why a preset leaves a file out: its export_filter does not take it, and its
## include filter does not name it; or its exclude filter names it.
const NOT_INCLUDED := "not_included"
const EXCLUDED := "excluded"


## Returns the presets of the file at path, a ConfigFile, as Godot writes
## export_presets.cfg, that would leave out a file of paths, each a res://
## path: each {"preset": its name, "paths": the paths that it leaves out, in
## the order of paths, "cause": NOT_INCLUDED, or EXCLUDED where the exclude
## filter leaves out the first of them, "pattern": that filter's pattern
## then, or ""}, in the order of the file's presets; or {"ok": false} where
## the file is there but cannot be read, and {"ok": true, "presets": []}
## where it is not there, as in a project with no preset yet. A file that
## another program holds locked is one that cannot be read (Disk.file_exists).
static func check(path: String, paths: Array) -> Dictionary:
	if not Disk.file_exists(path):
		return {"ok": true, "presets": []}
	var cfg := ConfigFile.new()
	if cfg.load(path) != OK:
		return {"ok": false}
	var out := []
	var section := RegEx.create_from_string("^preset\\.(\\d+)\\z")
	var sections := []
	for name in cfg.get_sections():
		var m := section.search(name)
		if m != null:
			sections.append([int(m.get_string(1)), name])
	sections.sort()
	for s in sections:
		var name: String = s[1]
		var mode := String(cfg.get_value(name, "export_filter", "all_resources"))
		if not mode in ["all_resources", "exclude", "resources", "scenes", "customized"]:
			continue
		var selected := PackedStringArray(cfg.get_value(name, "export_files", PackedStringArray()))
		var customized = cfg.get_value(name, "customized_files", {})
		var include := String(cfg.get_value(name, "include_filter", ""))
		var exclude := String(cfg.get_value(name, "exclude_filter", ""))
		var left := []
		var cause := ""
		var by := ""
		for p in paths:
			var kept := false
			match mode:
				"all_resources":
					kept = true
				"exclude":
					kept = not String(p) in selected
				"resources":
					kept = String(p) in selected
				"customized":
					kept = _customized(customized, String(p)) != "remove"
			if not kept and matching(String(p), include) != "":
				kept = true
			var excluded := matching(String(p), exclude)
			if excluded != "":
				kept = false
			if not kept:
				if left.is_empty():
					cause = EXCLUDED if excluded != "" else NOT_INCLUDED
					by = excluded
				left.append(p)
		if not left.is_empty():
			out.append({"preset": String(cfg.get_value(name, "name", "")), "paths": left, "cause": cause,
				"pattern": by})
	return {"ok": true, "presets": out}


## Returns the first pattern of filter, a list separated by commas, that
## names the file at path, a res:// path, as Godot's exporter matches one,
## or "" where none does.
static func matching(path: String, filter: String) -> String:
	for pattern in filter.split(","):
		pattern = pattern.strip_edges()
		if pattern != "" and (path.matchn(pattern) or path.trim_prefix("res://").matchn(pattern)):
			return pattern
	return ""


# _customized returns the mode of the file at path in a dedicated server's
# customized_files, files, as Godot reads it: the file's own, or else its
# nearest folder's, each as res://…/, or "".
static func _customized(files, path: String) -> String:
	if typeof(files) != TYPE_DICTIONARY:
		return ""
	if files.has(path):
		return String(files[path])
	var at := path.get_base_dir()
	while true:
		var folder := at if at.ends_with("/") else at + "/"
		if files.has(folder):
			return String(files[folder])
		if at == "res://" or at.get_base_dir() == at:
			return ""
		at = at.get_base_dir()
	return ""
