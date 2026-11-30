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
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const ConnectionSettings := preload("connection_settings.gd")
const DeveloperSettings := preload("developer_settings.gd")
const ApiClient := preload("api_client.gd")
const ConnectionCheck := preload("connection_check.gd")
const Addresses := preload("addresses.gd")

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


## Reads the file of the connection settings again, if it has changed since
## the tab last read or wrote it, as when a branch that the developer checks
## out has another, and shows its settings, which cancels a test.
func reload() -> void:
	var text := FileAccess.get_file_as_string(_path) if FileAccess.file_exists(_path) else ""
	if _file != null and text == _file:
		return
	_file = text
	var read: Dictionary = _saved.read(_path)
	_url.text = _saved.instance_url
	_project.text = _saved.project_id
	_file_status.text = _file_problem(read)
	_on_changed()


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
	var instance := ConnectionSettings.instance_of(_url.text)
	var project := _project_of(instance)
	if instance.error != "":
		_file_status.text = _url_problem(instance.error)
	elif _project.text.strip_edges() != "" and project == "":
		_file_status.text = _messages.t("connection.project.invalid")
	else:
		var settings = ConnectionSettings.new()
		var read: Dictionary = settings.read(_path)
		if read.error == ConnectionSettings.FILE_TOKEN:
			_file_status.text = _file_problem(read)
			return _file_status.text
		if not _names(settings, instance, project):
			settings.workspace_id = ""
			if _tested.get("url", "") == instance.url and _tested.get("project", "") == project:
				settings.workspace_id = _tested.workspace
		settings.instance_url = instance.url
		settings.project_id = project
		_file_status.text = _write(settings)
		# Setting a field's text emits no text_changed, so the test is kept.
		if _url.text != instance.url:
			_url.text = instance.url
		if _project.text != project:
			_project.text = project
	return _file_status.text


## Keeps token as the token of the connection that the tab shows: of its
## project if for_project is set, and otherwise of every project of its
## instance, and returns what the tab shows of it. The field is emptied once
## it is kept.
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
	_client = ApiClient.new(_http, _settings, instance, project, _user_agent)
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
# ConnectionSettings.instance_of returns it, names, or "".
func _project_of(instance: Dictionary) -> String:
	if _project.text.strip_edges() == "":
		return String(instance.get("project_id", ""))
	return ConnectionSettings.id_of(_project.text, "prj")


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


func _on_insecure_toggled(pressed: bool) -> void:
	var instance := ConnectionSettings.instance_of(_url.text)
	if instance.error == "":
		_settings.set_insecure_http_allowed(instance.origin, pressed)
	_stop_test()
	_show("", "", false)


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
		expires = utc_date(token.expires_at)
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
	_file_status.text = _write(settings)


## Returns the date in UTC, as 2027-02-28, of timestamp, an RFC 3339 one, as
## the API writes one, in UTC or with an offset, or "" if it is not one.
static func utc_date(timestamp: String) -> String:
	var m := RegEx.create_from_string(
			"^(\\d{4})-(\\d{2})-(\\d{2})[Tt](\\d{2}):(\\d{2}):(\\d{2})(\\.\\d+)?([Zz]|([+-])(\\d{2}):(\\d{2}))\\z") \
			.search(timestamp)
	if m == null:
		return ""
	var year := m.get_string(1).to_int()
	var month := m.get_string(2).to_int()
	var day := m.get_string(3).to_int()
	var leap := (year % 4 == 0 and year % 100 != 0) or year % 400 == 0
	var days := [31, 29 if leap else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
	# Time reports an error of a value out of its range, so none reaches it.
	if month < 1 or month > 12 or day < 1 or day > days[month - 1] or m.get_string(4).to_int() > 23 \
			or m.get_string(5).to_int() > 59 or m.get_string(6).to_int() > 59 or m.get_string(10).to_int() > 23 \
			or m.get_string(11).to_int() > 59:
		return ""
	var unix := Time.get_unix_time_from_datetime_dict({"year": year, "month": month, "day": day,
		"hour": m.get_string(4).to_int(), "minute": m.get_string(5).to_int(), "second": m.get_string(6).to_int()})
	var offset := (m.get_string(10).to_int() * 60 + m.get_string(11).to_int()) * 60
	unix += -offset if m.get_string(9) == "+" else offset
	return Time.get_date_string_from_unix_time(unix)


# _names reports whether settings, as the file holds them, name the instance,
# as ConnectionSettings.instance_of returns it, and the project's ID, as the
# server writes it, however the file writes them, as with a / at the end of
# the URL, or the ID in lowercase.
static func _names(settings, instance: Dictionary, project: String) -> bool:
	var url := String(ConnectionSettings.instance_of(settings.instance_url).url)
	return url != "" and url == String(instance.url) and project != "" \
			and ConnectionSettings.id_of(settings.project_id, "prj") == project


# _write writes settings to the file, and returns what the tab shows of it.
func _write(settings) -> String:
	var out: Dictionary = settings.save(_settings.tokens(), _path)
	if out.error != "":
		return _write_problem(out)
	_file = settings.text()
	_saved = settings
	if Engine.is_editor_hint():
		EditorInterface.get_resource_filesystem().update_file(_path)
	return _messages.t("connection.saved", {"path": _path})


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
# the instance.
func _error_text(r: Dictionary, instance: Dictionary) -> String:
	var answer: Dictionary = r.get("call", {})
	var args := {"host": instance.host, "url": instance.url}
	match String(r.error):
		"no_token":
			return _messages.t("connection.error.no_token")
		"insecure":
			return _messages.t("connection.error.insecure", args)
		"cant_resolve":
			return _messages.t("connection.error.cant_resolve", args)
		"cant_connect":
			return _messages.t("connection.error.cant_connect", args)
		"connection_lost":
			return _messages.t("connection.error.connection_lost", args)
		"tls":
			return _messages.t("connection.error.tls", args)
		"timeout":
			return _messages.t("connection.error.timeout", {"url": instance.url,
				"seconds": int(_http.timeout_seconds)})
		"redirect":
			return _messages.t("connection.error.redirect", {"url": instance.url,
				"location": String(answer.get("location", ""))})
		"too_large", "not_storycreep":
			return _messages.t("connection.error.not_storycreep", {"url": instance.url})
		"http_status":
			# An answer of another status than 2xx without the API's envelope,
			# as a proxy's page of 502 where the instance is down.
			var status := int(answer.get("status", 0))
			return _messages.t("connection.error.http_status", {"url": instance.url, "status": status,
				"server": "yes" if status >= 500 else "no"})
		"unauthenticated":
			return _messages.t("connection.error.unauthenticated")
		"insufficient_scope":
			return _messages.t("connection.error.insufficient_scope", {"scope": String(r.get("scope", ""))})
		"project_not_found":
			return _messages.t("connection.error.project_not_found", {"project": _client.project_id})
		"token_other_project":
			return _messages.t("connection.error.token_other_project", {"project": _client.project_id,
				"other": String(r.get("other", ""))})
		"rate_limited":
			return _messages.t("connection.error.rate_limited", {"seconds": int(answer.get("retry_after", 0))})
		"server_error":
			# An envelope, as a proxy's, may lack its message or its request's
			# ID, which the message then leaves out.
			var message := String(answer.get("message", ""))
			var request := String(answer.get("request_id", ""))
			return _messages.t("connection.error.server", {"status": int(answer.get("status", 0)),
				"said": "yes" if message != "" else "no", "message": message,
				"logged": "yes" if request != "" else "no", "request": request})
	return _messages.t("connection.error.failed", {"url": instance.url, "code": str(answer.get("code", r.error))})
