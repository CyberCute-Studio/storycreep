@tool
extends RefCounted

## The addon's settings of one developer, which Godot's EditorSettings keeps
## for every project that the developer opens on the machine, and which are
## never in a game's project (PRD FR-GODOT-01, §8.3, NFR-SEC-18): the API
## tokens, the opt-in to plain HTTP to an instance that is not at a private
## address, the automatic check for updates (FR-SYNC-03), and how many
## releases of each project the snapshot cache keeps (FR-SYNC-08).
##
## EditorSettings is shared by every Godot project of the machine, so a token
## is kept under the instance and the project that it is for:
## storycreep/tokens/<instance key>/<project ID>, or
## storycreep/tokens/<instance key>/default for every project of the
## instance, and token_for reads the project's first, then the instance's.
## The instance key is the lowercase hex SHA-256 of the instance's origin,
## its scheme, host, and port, with the port written even where it is the
## scheme's own (ConnectionSettings.instance_of), so that two projects of two
## instances, or two projects of one, never read each other's tokens (AC5).
## Godot's per-project metadata of the editor (set_project_metadata) is not
## used, because it writes under res://.godot/. The settings dialog of the
## editor shows a token as a password, hidden.
##
## Godot writes EditorSettings to the machine whole, as one editor holds
## them, when it quits or when its settings dialog changes them, and reads
## them as an editor starts, so with two editors open, the one that writes
## them last writes over what the other kept since it started, a token or an
## opt-in among them: the addon's README tells the developer to save a token
## with no other editor open.
##
## The opt-in is storycreep/insecure_http/<instance key>, true for an
## instance that plain HTTP may reach, which the dock sets for the
## developer, and which a game's repository therefore cannot set for anyone
## who clones it.
##
## The automatic check for updates (FR-SYNC-03) is storycreep/check_for_updates,
## true once the developer turns it on in the Releases tab, for every project
## that they open on the machine, and off while it is not there: a new
## developer's, and every test's, is off (AC2).
##
## The cache's retention (FR-SYNC-08) is storycreep/cache_retention, the
## number of releases of each project that the snapshot cache keeps, from
## 1 to RETENTION_MAX, which the dock's Status tab sets, and RETENTION while
## the setting is not there, or holds no such number.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## Emitted when EditorSettings changes a setting, as its settings dialog does
## when the developer changes a token or an opt-in there, and as this
## object's own changes of a setting do, but for a removal: Godot erases a
## setting without telling. Settings kept in memory never emit it.
signal changed

## The settings that hold the tokens, under each instance's key.
const TOKENS := "storycreep/tokens"
## The settings that hold the opt-in to plain HTTP, by instance key.
const INSECURE_HTTP := "storycreep/insecure_http"
## The setting that turns the automatic check for updates on.
const CHECK_FOR_UPDATES := "storycreep/check_for_updates"
## The setting of the cache's retention.
const CACHE_RETENTION := "storycreep/cache_retention"
## How many releases of each project the cache keeps by default, and at
## most.
const RETENTION := 10
const RETENTION_MAX := 100
## The name of the token of every project of an instance.
const DEFAULT := "default"
## An API token's secret: scp_ and 43 characters of base64url, the 32 bytes
## that the server makes (apitoken.Prefix, account.NewSecret), and nothing
## after them, a line feed neither, which $ would let through.
const TOKEN_PATTERN := "^scp_[A-Za-z0-9_-]{43}\\z"

## Where token_for found a token: the project's, or the instance's.
const FOR_PROJECT := "project"
const FOR_INSTANCE := "instance"

# _settings is the EditorSettings that keeps the settings, or null for
# settings kept in _memory, for as long as this object lives, as in a dock
# outside the editor, as a test's.
var _settings: Object
var _memory := {}


## Makes the settings of EditorSettings, or, without it, settings kept in
## memory.
func _init(settings: Object = null) -> void:
	_settings = settings
	if settings != null and settings.has_signal("settings_changed"):
		settings.connect("settings_changed", _on_settings_changed)


## Returns the key of the instance whose origin is origin, as
## ConnectionSettings.instance_of returns one: the lowercase hex SHA-256 of
## it.
static func instance_key(origin: String) -> String:
	return origin.sha256_text()


## Whether token is an API token's secret.
static func valid_token(token: String) -> bool:
	return RegEx.create_from_string(TOKEN_PATTERN).search(token) != null


## Returns the token of the project project_id of the instance whose origin is
## origin, and where it was found: {"token": the token, or "", "for":
## FOR_PROJECT, FOR_INSTANCE, or ""}. The project's token comes first, then
## the instance's. A setting that does not hold a token is none.
func token_for(origin: String, project_id: String) -> Dictionary:
	if project_id != "":
		var own := _token(_token_key(origin, project_id))
		if own != "":
			return {"token": own, "for": FOR_PROJECT}
	var shared := _token(_token_key(origin, DEFAULT))
	if shared != "":
		return {"token": shared, "for": FOR_INSTANCE}
	return {"token": "", "for": ""}


## Keeps token as the token of the project project_id of the instance whose
## origin is origin, or of every project of the instance if project_id is "",
## and returns whether it did: it keeps nothing that is not a token.
func set_token(origin: String, project_id: String, token: String) -> bool:
	if not valid_token(token) or origin == "":
		return false
	var key := _token_key(origin, project_id if project_id != "" else DEFAULT)
	_write(key, token)
	if _settings != null:
		_settings.add_property_info({"name": key, "type": TYPE_STRING, "hint": PROPERTY_HINT_PASSWORD})
	return true


## Removes the token of the project project_id of the instance whose origin is
## origin, or of every project of the instance if project_id is "".
func remove_token(origin: String, project_id: String) -> void:
	_delete(_token_key(origin, project_id if project_id != "" else DEFAULT))


## Returns every token that these settings keep, of every instance and
## project, which no file that the addon writes into a game's project may
## hold.
func tokens() -> PackedStringArray:
	var out := PackedStringArray()
	for name in _names():
		if name.begins_with(TOKENS + "/"):
			var token := _token(name)
			if token != "":
				out.append(token)
	return out


## Shows each token that these settings keep as a password in the settings
## dialog of the editor, hidden, as set_token does a new one.
func hide_tokens() -> void:
	if _settings == null:
		return
	for name in _names():
		if name.begins_with(TOKENS + "/"):
			_settings.add_property_info({"name": name, "type": TYPE_STRING, "hint": PROPERTY_HINT_PASSWORD})


## Whether the developer allows plain HTTP to the instance whose origin is
## origin, which is not at a private address.
func insecure_http_allowed(origin: String) -> bool:
	var value = _read(_insecure_key(origin))
	return typeof(value) == TYPE_BOOL and value


## Allows plain HTTP to the instance whose origin is origin, or no longer
## does.
func set_insecure_http_allowed(origin: String, allowed: bool) -> void:
	if allowed:
		_write(_insecure_key(origin), true)
	else:
		_delete(_insecure_key(origin))


## Whether the developer turned the automatic check for updates on, which is
## off until they do.
func check_for_updates() -> bool:
	var value = _read(CHECK_FOR_UPDATES)
	return typeof(value) == TYPE_BOOL and value


## Turns the automatic check for updates on, or off, which removes the
## setting, as a new developer's lacks it.
func set_check_for_updates(on: bool) -> void:
	if on:
		_write(CHECK_FOR_UPDATES, true)
	else:
		_delete(CHECK_FOR_UPDATES)


## Returns how many releases of each project the snapshot cache keeps:
## RETENTION, unless the developer set another number.
func cache_retention() -> int:
	var value = _read(CACHE_RETENTION)
	if typeof(value) == TYPE_FLOAT and value == floorf(value):
		value = int(value)
	if typeof(value) != TYPE_INT or value < 1 or value > RETENTION_MAX:
		return RETENTION
	return value


## Sets how many releases of each project the snapshot cache keeps, which it
## clamps to 1 to RETENTION_MAX, or removes the setting for RETENTION, as a
## new developer's lacks it.
func set_cache_retention(count: int) -> void:
	var kept := clampi(count, 1, RETENTION_MAX)
	if kept == RETENTION:
		_delete(CACHE_RETENTION)
	else:
		_write(CACHE_RETENTION, kept)


func _on_settings_changed() -> void:
	changed.emit()


func _token_key(origin: String, name: String) -> String:
	return "%s/%s/%s" % [TOKENS, instance_key(origin), name]


func _insecure_key(origin: String) -> String:
	return "%s/%s" % [INSECURE_HTTP, instance_key(origin)]


# _token returns the token of the setting name, or "" if it holds none.
func _token(name: String) -> String:
	var value = _read(name)
	if typeof(value) != TYPE_STRING or not valid_token(value):
		return ""
	return value


func _read(name: String):
	if _settings == null:
		return _memory.get(name)
	if not _settings.has_setting(name):
		return null
	return _settings.get_setting(name)


func _write(name: String, value) -> void:
	if _settings == null:
		_memory[name] = value
	else:
		_settings.set_setting(name, value)


func _delete(name: String) -> void:
	if _settings == null:
		_memory.erase(name)
	elif _settings.has_setting(name):
		_settings.erase(name)


# _names returns the names of the settings.
func _names() -> Array:
	if _settings == null:
		return _memory.keys()
	var out := []
	for property in _settings.get_property_list():
		out.append(String(property.name))
	return out
