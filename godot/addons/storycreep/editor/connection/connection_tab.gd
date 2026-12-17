@tool
extends ScrollContainer

## The Connection tab of the Storycreep dock (PRD FR-GODOT-01, §8.2, §8.3):
## the instance's URL and the project's ID, which res://storycreep/connection.json
## holds (ConnectionSettings), the API token of the connection, which the
## developer's editor settings hold (DeveloperSettings), the opt-in to plain
## HTTP to an instance that is not at a private address, and Test connection,
## which shows who the token is of, the project, and its workspace, or what
## is wrong and what to do about it (ConnectionCheck).
##
## A token is pasted into a field that hides it, kept for the project or for
## every project of the instance, and never shown again: the tab shows only
## where it is kept. Nothing reaches the network but a test, which the
## developer starts, and which a change of the URL or the project cancels, so
## that a test's requests carry the token of the connection that the tab
## shows and no other (AC5), and nothing is tried again (AC2). The tab's
## actions that reach the network, Test connection and Make a token, which
## opens the web app's page of tokens in the browser, are disabled while the
## dock's are (FR-GODOT-10).
##
## The dock's other tabs read the connection that the tab shows (shown), and
## changed tells them that it changed, so that they cancel their requests,
## which carry its token, as when the developer changes its token or its
## opt-in to plain HTTP in the editor's settings dialog, which the tab then
## shows too (DeveloperSettings.changed). The Releases tab makes a project
## that it lists the connection's (use_project).
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## Emitted when the connection that the tab shows changes: its URL, its
## project, its token, or the opt-in to plain HTTP to its instance. A change
## of the fields or of the file that leaves them as they were, as a checkout
## of a branch whose connection settings differ in another key alone, or a
## removal of a token that is not there, is none.
signal changed

const ConnectionSettings := preload("connection_settings.gd")
const DeveloperSettings := preload("developer_settings.gd")
const ApiClient := preload("api_client.gd")
const ConnectionCheck := preload("connection_check.gd")
const Addresses := preload("addresses.gd")
const Failures := preload("failures.gd")
const Timestamps := preload("../timestamps.gd")

## The web app's page of the account's API tokens, under the instance's URL.
const TOKENS_PAGE := "/app/account/tokens"

var _messages
var _settings
# _http is the HTTP layer's node, untyped, since a Node has none of its
# properties.
var _http
var _network_allowed := true
var _path := ConnectionSettings.PATH
var _user_agent := ""
# _file is the text of the file as the tab last read or wrote it, "" for
# none, so that reload reads it again only once it has changed, or null
# before the tab first reads it.
var _file = null
var _saved = ConnectionSettings.new()
var _check = null
var _client = null
# _tested is the connection that a test last connected to, of "url", the
# instance's, "project", and "workspace", the IDs that the instance named,
# which save_connection writes where the file names no workspace of them.
var _tested := {}
# _failed is whether the result that the tab shows is of a test that failed,
# which _color shows in the editor theme's error colour.
var _failed := false
# _told is the connection that changed last told of, as _connection_key
# writes it, or "" before the tab first shows one.
var _told := ""

var _box := VBoxContainer.new()
var _url := LineEdit.new()
var _project := LineEdit.new()
var _save := Button.new()
var _file_status := Label.new()
var _token_status := Label.new()
var _token := LineEdit.new()
var _save_project := Button.new()
var _save_instance := Button.new()
var _remove := Button.new()
var _insecure := CheckBox.new()
var _test := Button.new()
var _cancel := Button.new()
var _make := Button.new()
var _result := Label.new()
var _warning := Label.new()


func _init() -> void:
	horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	add_child(_box)
	var grid := GridContainer.new()
	grid.columns = 2
	_box.add_child(grid)
	for row in [_url, _project]:
		var label := Label.new()
		label.name = "Label"
		grid.add_child(label)
		row.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		grid.add_child(row)
	var file_row := HBoxContainer.new()
	file_row.add_child(_save)
	_file_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_file_status.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	file_row.add_child(_file_status)
	_box.add_child(file_row)
	_box.add_child(HSeparator.new())
	_token_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_box.add_child(_token_status)
	var token_row := HFlowContainer.new()
	_token.secret = true
	_token.custom_minimum_size.x = 240
	_token.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	for control in [_token, _save_project, _save_instance, _remove]:
		token_row.add_child(control)
	_box.add_child(token_row)
	# A button wraps its text from Godot 4.3, and this script parses in 4.2.
	_insecure.set("autowrap_mode", TextServer.AUTOWRAP_WORD_SMART)
	_box.add_child(_insecure)
	_box.add_child(HSeparator.new())
	var test_row := HBoxContainer.new()
	for control in [_test, _cancel, _make]:
		test_row.add_child(control)
	_box.add_child(test_row)
	for label in [_result, _warning]:
		label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		label.custom_minimum_size.x = 240
		_box.add_child(label)
	_url.text_changed.connect(_on_changed.unbind(1))
	_project.text_changed.connect(_on_changed.unbind(1))
	_save.pressed.connect(save_connection)
	_save_project.pressed.connect(func(): save_token(_token.text, true))
	_save_instance.pressed.connect(func(): save_token(_token.text, false))
	_remove.pressed.connect(remove_token)
	_insecure.toggled.connect(_on_insecure_toggled)
	_test.pressed.connect(test_connection)
	_cancel.pressed.connect(cancel_test)
	_make.pressed.connect(_on_make_pressed)


## Shows the tab in the messages given, with the tokens and the opt-ins of
## settings, a DeveloperSettings, requests through http, a node of the HTTP
## layer, which send the User-Agent header user_agent, the network actions
## enabled if network_allowed is set, and the connection settings of the file
## at path.
func setup(messages, settings, http, network_allowed: bool, user_agent: String,
		path: String = ConnectionSettings.PATH) -> void:
	_messages = messages
	_settings = settings
	_http = http
	_network_allowed = network_allowed
	_user_agent = user_agent
	_path = path
	var labels := [messages.t("connection.instance"), messages.t("connection.project")]
	var i := 0
	for child in _box.get_child(0).get_children():
		if child is Label:
			child.text = labels[i]
			i += 1
	_url.placeholder_text = messages.t("connection.instance.placeholder")
	_project.placeholder_text = messages.t("connection.project.placeholder")
	_save.text = messages.t("connection.save")
	_token.placeholder_text = messages.t("connection.token.placeholder")
	_save_project.text = messages.t("connection.token.save_project")
	_save_instance.text = messages.t("connection.token.save_instance")
	_remove.text = messages.t("connection.token.remove")
	_insecure.text = messages.t("connection.insecure")
	_test.text = messages.t("connection.test")
	_cancel.text = messages.t("connection.cancel")
	_make.text = messages.t("connection.make_token")
	if not network_allowed:
		_test.tooltip_text = messages.t("connection.network_disabled")
		_make.tooltip_text = messages.t("connection.network_disabled")
	_file = null
	reload()
	if not settings.changed.is_connected(_on_settings_changed):
		settings.changed.connect(_on_settings_changed)


## Reads the file of the connection settings again, if it has changed since
## the tab last read or wrote it, as when a branch that the developer checks
## out has another, and shows its settings, which cancels a test, and reports
## whether the connection that the tab shows changed with it (changed): a
## file that differs in another key alone leaves it as it was.
func reload() -> bool:
	var text := FileAccess.get_file_as_string(_path) if FileAccess.file_exists(_path) else ""
	if _file != null and text == _file:
		return false
	_file = text
	var read: Dictionary = _saved.read(_path)
	_url.text = _saved.instance_url
	_project.text = _saved.project_id
	_file_status.text = _file_problem(read)
	var before := _told
	_on_changed()
	return _told != before


## Sets the URL and the project's ID that the tab shows, as the developer
## types them, which cancels a test.
func set_fields(url: String, project: String) -> void:
	_url.text = url
	_project.text = project
	_on_changed()


## Writes the URL and the project's ID that the tab shows to the file of the
## connection settings, with the workspace's ID kept while the instance and
## the project stay the same, or else the one that a test of them found, and
## returns what the tab shows of it. The fields then show the connection as
## the file writes it, which is the one that they showed, so a test of it,
## running or finished, and what the tab shows of the test, are kept. A file
## that holds what is shaped as an API token is not written over, so that
## the developer, whom the tab tells to revoke the token, removes it.
func save_connection() -> String:
	return _write_connection(_project.text, "").text


## Writes the connection that the tab shows, with the project project_id, of
## the workspace workspace_id, as the Releases tab lists them, in place of
## its own, to the file of the connection settings, as save_connection does,
## with that workspace where the file names no other of them, and, once the
## file is written, makes the project the connection's, which cancels a
## test. A file that is not written leaves the connection as it was, and the
## tab shows why. Returns {"ok": whether the file was written, "text": what
## the tab shows of it}.
func use_project(project_id: String, workspace_id: String) -> Dictionary:
	var before := _project.text
	var out := _write_connection(project_id, workspace_id)
	if out.ok and _project.text != before:
		_on_changed()
	return out


## Writes the policy pin version (PRD §7.6) to the file of the connection
## settings, as pinnedVersion, or removes it for "", as the Status tab's Pin
## and Unpin do, keeping every other key of the file as it is, and the
## connection as the file names it, through the check that refuses a token,
## as save_connection writes it. Returns {"ok": whether the file was written,
## "text": what the tab shows of it}: a file that holds what is shaped as an
## API token, or that is not JSON, is not written over. A file that changed
## since the tab read it, as on a checkout that the editor has not scanned
## yet, is read again first (reload), so that the tab shows the connection
## that the file it writes names, and never writes the one before it back
## later.
func set_policy_pin(version: String) -> Dictionary:
	reload()
	var settings = ConnectionSettings.new()
	var read: Dictionary = settings.read(_path)
	if read.error != "":
		return {"ok": false, "text": _file_problem(read)}
	if version != "":
		settings.other[ConnectionSettings.PINNED_VERSION] = version
	else:
		settings.other.erase(ConnectionSettings.PINNED_VERSION)
	return _write(settings)


## The file of the connection settings that the tab reads and writes.
func path() -> String:
	return _path


## The connection that the tab shows: {"instance": its URL, as
## ConnectionSettings.instance_of returns it, "project": the project's ID, as
## the server writes it, or "", "workspace": the ID of its workspace that the
## file names for that instance and project, or that a test of them found, or
## ""}.
func shown() -> Dictionary:
	var instance := ConnectionSettings.instance_of(_url.text)
	var project := _project_of(instance)
	var workspace := ""
	if instance.error == "" and project != "":
		if _names(_saved, instance, project):
			workspace = ConnectionSettings.id_of(_saved.workspace_id, "ws")
		if workspace == "" and _tested.get("url", "") == instance.url and _tested.get("project", "") == project:
			workspace = String(_tested.workspace)
	return {"instance": instance, "project": project, "workspace": workspace}


# _write_connection writes the connection that the tab shows, of the project
# that project_text names, as the field does, to the file, as
# save_connection says, with workspace, if it is not "", where the file names
# no workspace of its instance and project, and returns {"ok", "text"}, as
# use_project does. The fields show the connection as the file then writes
# it; a file that is not written leaves them as they were.
func _write_connection(project_text: String, workspace: String) -> Dictionary:
	var instance := ConnectionSettings.instance_of(_url.text)
	var project := _project_in(project_text, instance)
	var ok := false
	if instance.error != "":
		_file_status.text = _url_problem(instance.error)
	elif project_text.strip_edges() != "" and project == "":
		_file_status.text = _messages.t("connection.project.invalid")
	else:
		var settings = ConnectionSettings.new()
		var read: Dictionary = settings.read(_path)
		if read.error == ConnectionSettings.FILE_TOKEN:
			_file_status.text = _file_problem(read)
			return {"ok": false, "text": _file_status.text}
		if not _names(settings, instance, project) or settings.workspace_id == "":
			settings.workspace_id = workspace
			if workspace == "" and _tested.get("url", "") == instance.url and _tested.get("project", "") == project:
				settings.workspace_id = _tested.workspace
		settings.instance_url = instance.url
		settings.project_id = project
		var written: Dictionary = _write(settings)
		ok = written.ok
		_file_status.text = written.text
		# Setting a field's text emits no text_changed, so the test is kept.
		if ok and _url.text != instance.url:
			_url.text = instance.url
		if ok and _project.text != project:
			_project.text = project
	return {"ok": ok, "text": _file_status.text}


## Keeps token as the token of the connection that the tab shows: of its
## project if for_project is set, and otherwise of every project of its
## instance, and returns what the tab shows of it. The field is emptied once
## it is kept. A token that is not kept changes nothing, and the dock's other
## tabs are not told of a change (changed).
func save_token(token: String, for_project: bool) -> String:
	var instance := ConnectionSettings.instance_of(_url.text)
	var project := _project_of(instance)
	var shown := ""
	if instance.error != "":
		shown = _messages.t("connection.token.needs_url")
	elif for_project and project == "":
		shown = _messages.t("connection.token.needs_project")
	elif not DeveloperSettings.valid_token(token.strip_edges()):
		shown = _messages.t("connection.token.invalid")
	else:
		_settings.set_token(instance.origin, project if for_project else "", token.strip_edges())
		_token.text = ""
		_on_changed()
	if shown != "":
		_token_status.text = shown
	return _token_status.text


## Removes the token that the connection that the tab shows is made with:
## its project's, or else its instance's.
func remove_token() -> void:
	var instance := ConnectionSettings.instance_of(_url.text)
	if instance.error == "":
		var project := _project_of(instance)
		var found: Dictionary = _settings.token_for(instance.origin, project)
		_settings.remove_token(instance.origin, project if found["for"] == DeveloperSettings.FOR_PROJECT else "")
	_on_changed()


## Starts a test of the connection that the tab shows, and returns it, or
## null if there is none to test: its URL or its project's ID is not one, or
## the dock's network actions are disabled. The test's result is shown once
## it finishes.
func test_connection():
	_stop_test()
	var instance := ConnectionSettings.instance_of(_url.text)
	var project := _project_of(instance)
	if not _network_allowed:
		return null
	if instance.error != "":
		_show(_url_problem(instance.error), "", true)
		return null
	if project == "":
		_show(_messages.t("connection.project.invalid"), "", true)
		return null
	_client = ApiClient.new(_http, _settings, instance, project, _user_agent, _messages.locale)
	_check = ConnectionCheck.new(_client)
	var check = _check
	# The check's ID, not the check, which its own signal would then hold,
	# and which would never be freed.
	check.finished.connect(_on_checked.bind(check.get_instance_id(), instance))
	_show(_messages.t("connection.testing", {"url": instance.url}), "", false)
	_cancel.disabled = false
	check.run()
	return check


## Adds control, as the dock's line of the addon's versions, below the tab's
## own controls.
func add_footer(control: Control) -> void:
	_box.add_child(HSeparator.new())
	_box.add_child(control)


## Cancels the test that is running, if one is, and shows that it was.
func cancel_test() -> void:
	if _stop_test():
		_show(_messages.t("connection.cancelled"), "", false)


## What the tab shows of the last test: its result, its warning, of plain
## HTTP, and what the tab shows of the file and of the token.
func result_text() -> String:
	return _result.text


func warning_text() -> String:
	return _warning.text


func file_text() -> String:
	return _file_status.text


func token_text() -> String:
	return _token_status.text


## Whether the tab's test is enabled, and its Make a token, and its opt-in to
## plain HTTP shown.
func test_enabled() -> bool:
	return not _test.disabled


func make_enabled() -> bool:
	return not _make.disabled


func insecure_shown() -> bool:
	return _insecure.visible


# _stop_test cancels the test that is running, if one is, whose result then
# shows nothing, and reports whether one was.
func _stop_test() -> bool:
	_cancel.disabled = true
	if _check == null:
		return false
	var check = _check
	_check = null
	check.cancel()
	return true


# _project_of returns the project's ID that the tab shows, as the server
# writes it, or, without one, the ID of the project whose page instance, as
# ConnectionSettings.instance_of returns it, names, or "", and _project_in
# that of text, as the field holds one.
func _project_of(instance: Dictionary) -> String:
	return _project_in(_project.text, instance)


static func _project_in(text: String, instance: Dictionary) -> String:
	if text.strip_edges() == "":
		return String(instance.get("project_id", ""))
	return ConnectionSettings.id_of(text, "prj")


func _on_changed() -> void:
	_stop_test()
	_show("", "", false)
	var instance := ConnectionSettings.instance_of(_url.text)
	var project := _project_of(instance)
	_test.disabled = not _network_allowed
	_make.disabled = not _network_allowed or instance.error != ""
	# A private address needs no opt-in; a host name may resolve to any.
	_insecure.visible = instance.error == "" and instance.scheme == "http" and not Addresses.is_private(instance.host)
	_insecure.set_pressed_no_signal(instance.error == "" and _settings.insecure_http_allowed(instance.origin))
	var has_token := false
	if instance.error != "":
		_token_status.text = _messages.t("connection.token.needs_url")
	else:
		var found: Dictionary = _settings.token_for(instance.origin, project)
		has_token = found.token != ""
		if found["for"] == DeveloperSettings.FOR_PROJECT:
			_token_status.text = _messages.t("connection.token.for_project")
		elif found["for"] == DeveloperSettings.FOR_INSTANCE:
			_token_status.text = _messages.t("connection.token.for_instance")
		else:
			_token_status.text = _messages.t("connection.token.none")
	_remove.disabled = not has_token
	_save_instance.disabled = instance.error != ""
	_save_project.disabled = instance.error != "" or project == ""
	_tell()


func _on_insecure_toggled(pressed: bool) -> void:
	var instance := ConnectionSettings.instance_of(_url.text)
	if instance.error == "":
		_settings.set_insecure_http_allowed(instance.origin, pressed)
	_stop_test()
	_show("", "", false)
	_tell()


# _on_settings_changed follows a change of the developer's settings that the
# tab did not make, as of a token in the editor's settings dialog: one that
# changes the connection that the tab shows is shown and told as a change of
# its fields is, which cancels a test; one of another setting changes
# nothing.
func _on_settings_changed() -> void:
	if _connection_key() != _told:
		_on_changed()


# _tell emits changed if the connection that the tab shows is not the one
# that it last told of.
func _tell() -> void:
	var key := _connection_key()
	if key == _told:
		return
	_told = key
	changed.emit()


# _connection_key returns the connection that the tab shows as one text: its
# instance's URL, or the URL's problem, its project, the SHA-256 of its
# token, which the text never holds itself, and the opt-in to plain HTTP to
# its instance.
func _connection_key() -> String:
	var instance := ConnectionSettings.instance_of(_url.text)
	if instance.error != "":
		return "error\n" + String(instance.error)
	var project := _project_of(instance)
	var token := String(_settings.token_for(instance.origin, project).token)
	return "\n".join(PackedStringArray([instance.url, project, token.sha256_text() if token != "" else "",
		str(_settings.insecure_http_allowed(instance.origin))]))


func _on_make_pressed() -> void:
	var instance := ConnectionSettings.instance_of(_url.text)
	if instance.error == "":
		OS.shell_open(instance.url + TOKENS_PAGE)


func _on_checked(r: Dictionary, check_id: int, instance: Dictionary) -> void:
	if _check == null or _check.get_instance_id() != check_id:
		return
	_check = null
	_cancel.disabled = true
	if r.get("error", "") == ConnectionCheck.CANCELLED:
		_show(_messages.t("connection.cancelled"), "", false)
		return
	var warning := ""
	var plain := String(r.get("plain", r.get("call", {}).get("plain", "")))
	if plain == "private":
		warning = _messages.t("connection.warning.plain_private", {"host": instance.host})
	elif plain == "allowed":
		warning = _messages.t("connection.warning.plain_allowed", {"host": instance.host})
	if not r.ok:
		_show(_error_text(r, instance), warning, true)
		return
	var token: Dictionary = r.token
	var args := {
		"project": String(r.project.name),
		"workspace": String(r.workspace.get("name", r.workspace.id)),
		"user": r.user,
		"token": String(token.name),
		"scopes": ", ".join(PackedStringArray(token.get("scopes", []))),
	}
	# A workspace that the token's owner does not read, as a guest's, is shown
	# by its ID (ConnectionCheck).
	var text: String = _messages.t("connection.connected", args) if r.workspace.has("name") \
			else _messages.t("connection.connected_unread_workspace", args)
	var expires := ""
	if typeof(token.get("expires_at")) == TYPE_STRING:
		expires = Timestamps.utc_date(token.expires_at)
	if expires != "":
		text += " " + _messages.t("connection.expires", {"date": expires})
	_show(text, warning, false)
	_tested = {"url": String(instance.url), "project": String(r.project.id), "workspace": String(r.workspace.id)}
	_keep_workspace(instance, String(r.project.id), String(r.workspace.id))


# _keep_workspace writes the workspace's ID to the file of the connection
# settings, once a test found it, if the file names the instance and the
# project that were tested.
func _keep_workspace(instance: Dictionary, project: String, workspace: String) -> void:
	var settings = ConnectionSettings.new()
	var read: Dictionary = settings.read(_path)
	if read.error != "" or not _names(settings, instance, project) or settings.workspace_id == workspace:
		return
	settings.workspace_id = workspace
	_file_status.text = _write(settings).text


# _names reports whether settings, as the file holds them, name the instance,
# as ConnectionSettings.instance_of returns it, and the project's ID, as the
# server writes it, however the file writes them, as with a / at the end of
# the URL, or the ID in lowercase.
static func _names(settings, instance: Dictionary, project: String) -> bool:
	var url := String(ConnectionSettings.instance_of(settings.instance_url).url)
	return url != "" and url == String(instance.url) and project != "" \
			and ConnectionSettings.id_of(settings.project_id, "prj") == project


# _write writes settings to the file, and returns {"ok": whether it did,
# "text": what the tab shows of it}.
func _write(settings) -> Dictionary:
	var out: Dictionary = settings.save(_settings.tokens(), _path)
	if out.error != "":
		return {"ok": false, "text": _write_problem(out)}
	_file = settings.text()
	_saved = settings
	if Engine.is_editor_hint():
		EditorInterface.get_resource_filesystem().update_file(_path)
	return {"ok": true, "text": _messages.t("connection.saved", {"path": _path})}


func _show(text: String, warning: String, failed: bool) -> void:
	_result.text = text
	_warning.text = warning
	_warning.visible = warning != ""
	_failed = failed
	_color()


func _notification(what: int) -> void:
	if what == NOTIFICATION_THEME_CHANGED:
		_color()


# _color shows the result of a test that failed in the editor theme's error
# colour, and the warning in its warning colour, again whenever the theme
# changes, as when the tab enters the tree.
func _color() -> void:
	if not is_inside_tree():
		return
	if _failed:
		_result.add_theme_color_override("font_color", get_theme_color("error_color", "Editor"))
	else:
		_result.remove_theme_color_override("font_color")
	_warning.add_theme_color_override("font_color", get_theme_color("warning_color", "Editor"))


func _file_problem(read: Dictionary) -> String:
	if read.error == ConnectionSettings.FILE_INVALID:
		return _messages.t("connection.file.invalid", {"path": _path, "detail": String(read.detail)})
	if read.error == ConnectionSettings.FILE_NOT_OBJECT:
		return _messages.t("connection.file.not_object", {"path": _path})
	if read.error == ConnectionSettings.FILE_TOKEN:
		return _messages.t("connection.file.token", {"path": _path})
	return ""


func _write_problem(out: Dictionary) -> String:
	if out.error == ConnectionSettings.WRITE_TOKEN:
		return _messages.t("connection.write.token", {"path": _path})
	if out.error == ConnectionSettings.WRITE_PATH:
		return _messages.t("connection.write.path", {"path": _path})
	return _messages.t("connection.write.failed", {"path": _path, "detail": String(out.detail)})


func _url_problem(error: String) -> String:
	if error == ConnectionSettings.URL_EMPTY:
		return _messages.t("connection.url.empty")
	if error == ConnectionSettings.URL_SCHEME:
		return _messages.t("connection.url.scheme")
	if error == ConnectionSettings.URL_CREDENTIALS:
		return _messages.t("connection.url.credentials")
	if error == ConnectionSettings.URL_PORT:
		return _messages.t("connection.url.port")
	if error == ConnectionSettings.URL_PATH:
		return _messages.t("connection.url.path")
	return _messages.t("connection.url.host")


# _error_text returns what the tab shows of a test that failed with r, of
# the instance: its own failures, and else those of every call of the dock
# (failures.gd).
func _error_text(r: Dictionary, instance: Dictionary) -> String:
	match String(r.error):
		ConnectionCheck.PROJECT_NOT_FOUND:
			return _messages.t("connection.error.project_not_found", {"project": _client.project_id})
		ConnectionCheck.TOKEN_OTHER_PROJECT:
			return _messages.t("connection.error.token_other_project", {"project": _client.project_id,
				"other": String(r.get("other", ""))})
	return Failures.text(_messages, r, instance, _http.timeout_seconds, Failures.IN_CONNECTION_TAB)
