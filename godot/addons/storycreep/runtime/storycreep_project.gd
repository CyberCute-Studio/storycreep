@tool
class_name StorycreepProject
extends RefCounted

## A Storycreep project's narrative, as a snapshot of the published format
## holds it, which a game keeps in res://storycreep/ (PRD §6.3, §8.4.1,
## FR-GODOT-05, plan note N109).
##
## load reads the manifest, storycreep.json, and the project's files, and
## nothing else: a board's file is read the first time that the board is
## asked for, through the manifest's boards index (§6.5), and kept, so that
## what a project costs grows with the boards that a game enters, not with
## the project. Each file is checked as it is read (runtime/loader.gd, whose
## doc comment lists the checks), its numbers typed by their declarations
## (§5.8.9): an int is an int, as 2 is, though Godot's JSON reads every
## number as a float. What the project returns is read-only, so that what a
## game reads of it is what the runtime runs: a Dictionary or an Array of it
## refuses a change, but one under a key that the format does not define,
## which the runtime ignores (§7.9), and duplicate(true) gives one that a
## game may change.
## Its fields, as entry, say what the snapshot is, for a game to read: the
## project reads none of them back, but what it keeps of the files, so that
## a game that sets one changes what it reads of that field alone.
##
## The project reads its files through FileAccess, by their paths, which
## reads them alike in the editor, in a debug export, and in a release
## export, from the project's folder or from the game's pack, and it writes
## no file, under res:// or anywhere (FR-GODOT-05 AC2, AC3). An exported game
## carries the files of res://storycreep/ once its export preset keeps them
## (the addon's README.md).
##
## A project that loads the working draft (§7.8), which no release pins,
## gives one warning, as push_warning prints one, each time that it loads
## (FR-SYNC-06 AC3); is_draft says so to a game, as for a debug badge.
##
## Its boards may be asked for from several threads at once: one reads a
## board's file while the others that ask for that board wait for it, and
## those that ask for another do not.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Loader := preload("loader.gd")
const Reader := preload("reader.gd")

## The directory of a game's snapshot.
const DIR := "res://storycreep/"
## The characters of an ID's body, after its prefix (§5.2), and those that
## may start it.
const ID_CHARACTERS := "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
const ID_FIRST := "01234567"

## The snapshot's version of the published format (§6.4).
var schema_version := 0
## The project's ID, as prj_….
var project_id := ""
## The release's snapshot ID, as snp_…, or "" for the working draft, which
## has none (§7.8).
var snapshot_id := ""
## The release's version, as 1.4.0, or "" for the working draft.
var version := ""
## Whether the snapshot is the working draft, not a release (§7.8).
var is_draft := false
## Where the project's flow starts, {"board_id", "node_id"}, or {} for a
## project without an entry.
var entry := {}

var _dir := ""
var _reader = null
var _manifest := {}
# _schema is the snapshot's version, which each board's file has.
var _schema := 0
# _boards are the boards index's entries by board ID, and _slugs their IDs
# by slug.
var _boards := {}
var _slugs := {}
var _settings := {}
# _functions are the declarations of the project's host functions, by name.
var _functions := {}
# _variables, _component_types, and _components are what Loader's
# variables, component_types, and components return of their files.
var _variables := {}
var _component_types := {}
var _components := {}
# _references is what a board's references resolve to, as Loader.board
# takes them.
var _references := {}
# _locks are, by board ID, a Mutex of each board of the index, and _kept
# each board's {"board": the board, once its file is read and loads,
# "error": the error of its file, once it is read and does not load}, which
# a board keeps: its files do not change as a game runs. A thread holds a
# board's lock as it reads and writes the board's entry of _kept, and reads
# its file, so that a thread that asks for a board waits for one that reads
# its file, and for no other. Neither _locks nor _kept changes after the
# load, but each entry of _kept, under its board's lock.
var _locks := {}
var _kept := {}


## Loads the snapshot in the directory path, as res://storycreep/, and
## returns it, or null where it does not load, with error, if given, set to
## why: {"code": schema_unsupported, ast_unsupported, unknown_construct,
## schema_invalid, or file_unreadable, "message": what is wrong, in English,
## naming the file, "context": {"path": the directory, "file": the file, as
## project/variables.json, "pointer": the JSON Pointer of what is wrong in
## it, or ""}}, as runtime_error reports one (§7.9). A snapshot that does
## not load loads nothing.
static func load(path: String = DIR, error: Dictionary = {}) -> StorycreepProject:
	return _load(path, error, Reader.new())


## Returns the board whose ID or slug is board_id_or_slug, as its file holds
## it, read the first time that it is asked for and kept: {"board": its ID,
## name, slug, and entry node, "nodes", "connections"}, its literals typed by
## their types, read-only. Returns {} for a board that the boards index does
## not have, and for one whose file does not load, with error, if given, set
## to why, as load sets it, with the board's ID as its context's "board": a
## board that does not load does not load again.
func get_board(board_id_or_slug: String, error: Dictionary = {}) -> Dictionary:
	error.clear()
	var id := _board_id(board_id_or_slug)
	if id == "":
		return {}
	var lock: Mutex = _locks[id]
	lock.lock()
	var kept: Dictionary = _kept[id]
	if not (kept.has("board") or kept.has("error")):
		_read_board(id, kept)
	var board: Dictionary = kept.get("board", {})
	if kept.has("error"):
		error.merge(kept.error.duplicate(true))
	lock.unlock()
	return board


## Returns the boards of the manifest's boards index, in its order, each
## {"id", "name", "slug", "file", and "entryNodeId" where the board has an
## entry node}, read-only. It reads no board's file.
func list_boards() -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	out.assign(_manifest.get("boards", []))
	out.make_read_only()
	return out


## Returns the declaration of a variable, as project/variables.json holds it,
## its default typed by its type, read-only, or {} where none matches:
## key_or_id is a variable's ID, as var_…, with board "", or the key of a
## global variable, with board "", or the key of a variable of the board
## whose ID or slug is board (§8.4.2, "Addressing variables"). A key never
## names a variable of another scope. A key that is spelled as an ID is read
## as an ID.
func get_variable_def(key_or_id: String, board: String = "") -> Dictionary:
	if _is_id(key_or_id, "var_"):
		return {} if board != "" else _variables.get("by_id", {}).get(key_or_id, {})
	if board == "":
		return _variables.get("globals", {}).get(key_or_id, {})
	return _variables.get("scoped", {}).get(_board_id(board), {}).get(key_or_id, {})


## Returns the ID of the variable that key names, with board as
## get_variable_def reads it, or "" where none matches.
func variable_id(key: String, board: String = "") -> String:
	return String(get_variable_def(key, board).get("id", ""))


## Returns the names of the signals that the project's scripts emit with
## signal(), sorted by their code points (project/settings.json), as the
## server writes them.
func list_signals() -> PackedStringArray:
	var out := PackedStringArray(_settings.get("signals", []))
	out.sort()
	return out


## Returns the host functions that the project declares (FR-EXPR-05), sorted
## by their names, each as project/settings.json holds it, {"name",
## "parameters": each {"name", "type"}, in order, "returns": the type of its
## value, "pure", and "description" where it has one}, read-only: what the
## game registers with StorycreepRuntime.register_function().
func list_functions() -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	var names := _functions.keys()
	names.sort()
	for name in names:
		out.append(_functions[name])
	out.make_read_only()
	return out


# _load is load, of the files that reader reads, at the versions of its
# registry, which a test gives.
static func _load(path: String, error: Dictionary, reader) -> StorycreepProject:
	error.clear()
	var project := StorycreepProject.new()
	if not project._open(path, error, reader):
		return null
	return project


# _open loads the snapshot in path, as load does, into the project, or sets
# error and returns false.
func _open(path: String, error: Dictionary, reader) -> bool:
	_dir = path
	_reader = reader
	var loader := Loader.new()
	var manifest = _read(loader, Loader.MANIFEST)
	if manifest != null:
		manifest = loader.manifest(manifest, reader.versions)
	if manifest == null:
		return _failed_with(loader, error)
	var schema: int = manifest.schemaVersion
	var boards := {}
	var slugs := {}
	var locks := {}
	var kept := {}
	for b in manifest.boards:
		boards[b.id] = b
		slugs[b.slug] = b.id
		locks[b.id] = Mutex.new()
		kept[b.id] = {}
	var settings = _read(loader, Loader.SETTINGS)
	if settings != null:
		settings = loader.settings(settings, schema)
	if settings == null:
		return _failed_with(loader, error)
	var variables = _read(loader, Loader.VARIABLES)
	if variables != null:
		variables = loader.variables(variables, schema, boards)
	if variables == null:
		return _failed_with(loader, error)
	var types = _read(loader, Loader.COMPONENT_TYPES)
	if types != null:
		types = loader.component_types(types, schema)
	if types == null:
		return _failed_with(loader, error)
	var components = _read(loader, Loader.COMPONENTS)
	if components != null:
		components = loader.components(components, schema, types)
	if components == null:
		return _failed_with(loader, error)
	var snapshot: Dictionary = manifest.snapshot
	_manifest = manifest
	_schema = schema
	_boards = boards
	_slugs = slugs
	_locks = locks
	_kept = kept
	_settings = settings
	for f in settings.functions:
		_functions[f.name] = f
	_variables = variables
	_component_types = types
	_components = components
	_references = {"variables": variables.by_id, "components": components.by_id, "definitions": types.definitions,
		"functions": _functions, "boards": boards, "release": snapshot.channel == "release"}
	schema_version = schema
	project_id = manifest.project.id
	is_draft = snapshot.channel == "draft"
	snapshot_id = String(snapshot.get("id", ""))
	version = String(snapshot.get("version", ""))
	if manifest.has("entry"):
		entry = {"board_id": manifest.entry.boardId, "node_id": manifest.entry.nodeId}
	entry.make_read_only()
	if snapshot.channel == "draft":
		reader.warn(("Storycreep: %s holds the working draft of %s, as it was exported at %s, and no release: it may "
				+ "hold unfinished work, so test with it, and ship a game with a release.")
				% [path, manifest.project.name, snapshot.pulledAt])
	return true


# _read returns the JSON of the snapshot's file at path, from its directory,
# or null, with loader's problem.
func _read(loader, path: String):
	var bytes = _reader.bytes_of(_dir.path_join(path))
	if typeof(bytes) != TYPE_PACKED_BYTE_ARRAY:
		loader.unreadable(path, bytes == ERR_FILE_NOT_FOUND)
		return null
	return loader.json(path, bytes)


# _peek_board returns the board whose ID is id, as get_board does, but
# without keeping it where its file has not been read yet, or {} of one
# whose file does not load, so that a runtime that looks for a node on the
# boards that it has not read (StorycreepRuntime.load_state) holds no more
# of them than before.
func _peek_board(id: String) -> Dictionary:
	var lock: Mutex = _locks[id]
	lock.lock()
	var kept: Dictionary = _kept[id].duplicate()
	lock.unlock()
	if not (kept.has("board") or kept.has("error")):
		_read_board(id, kept)
	return kept.get("board", {})


# _read_board reads the board whose ID is id, and keeps it in kept, its
# entry of _kept, as "board", or the error of its file as "error".
func _read_board(id: String, kept: Dictionary) -> void:
	var info: Dictionary = _boards[id]
	var loader := Loader.new()
	var data = _read(loader, info.file)
	if data != null:
		data = loader.board(data, _schema, info, _references)
	if data == null:
		kept.error = _error_of(loader.problem, id)
	else:
		kept.board = data


func _failed_with(loader, error: Dictionary) -> bool:
	error.merge(_error_of(loader.problem, ""))
	return false


# _error_of returns the error of problem, a Loader's, as load sets one, of
# the board whose ID is board, or of none, for "".
func _error_of(problem: Dictionary, board: String) -> Dictionary:
	var where: String = _dir.path_join(problem.file)
	if problem.pointer != "":
		where += " at " + problem.pointer
	var context := {"path": _dir, "file": problem.file, "pointer": problem.pointer}
	if board != "":
		context.board = board
	return {"code": problem.code, "message": "%s %s" % [where, problem.message], "context": context}


# _board_id returns the ID of the board whose ID or slug is s, or "".
func _board_id(s: String) -> String:
	if _boards.has(s):
		return s
	return String(_slugs.get(s, ""))


# _is_id reports whether s is spelled as an ID of prefix, as var_: the
# prefix, and 26 characters of Crockford's Base32, in capitals, of which the
# first is 0 to 7 (§5.2).
static func _is_id(s: String, prefix: String) -> bool:
	if s.length() != prefix.length() + 26 or not s.begins_with(prefix):
		return false
	if ID_FIRST.find(s[prefix.length()]) < 0:
		return false
	for i in range(prefix.length() + 1, s.length()):
		if ID_CHARACTERS.find(s[i]) < 0:
			return false
	return true
