@tool
extends RefCounted

## A test of a connection (PRD FR-GODOT-01, §8.2), which the dock's Test
## connection runs: who the API token is of, and what it is
## (GET /api/v1/auth/whoami), the project, as the token reads it
## (GET /api/v1/projects/{id}), and its workspace
## (GET /api/v1/workspaces/{id}), each once, one after the other, each
## awaiting the last, with nothing tried again (AC2), and none at all without
## a token. A token narrowed to another project fails before the project is
## read. A workspace that the token's owner does not read, as a guest of it
## with a grant of the project does not (PRD §5.5), whose read is answered
## with 404 not_found, is shown by its ID, as the project names it. The IDs
## that the instance answers with are compared as the server writes them
## (ConnectionSettings.id_of), in whatever case they come. A project or a
## workspace of another ID than the one asked for, an ID of a project's
## workspace or of a token's project that is not one, and a token whose
## scopes are not a list of names, are answers that are not of the API.
##
## finished is emitted with the result once there is one: a Dictionary of
## "ok", and then "user", the display name of the token's owner, "token",
## the token as whoami shows it, with "for", where it was found
## (DeveloperSettings), "project" and "workspace", each as the API shows it,
## with its "id" as the server writes it, the workspace with its "id" alone
## if the token's owner does not read it, and "plain" and "address" for a
## connection over plain HTTP (http.gd); or else "error", one of this
## script's, or the API client's or the HTTP layer's (api_client.gd,
## http.gd), with the call's result in "call".
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

signal finished(result: Dictionary)

const ApiClient := preload("api_client.gd")
const ConnectionSettings := preload("connection_settings.gd")

## The errors of a test that its calls' do not cover: the token's owner left
## its workspace, which the server answers as an invalid token, or another
## refusal of the token; the token lacks the scope that a call needs; the
## project is not one that the token reads; the token is narrowed to another
## project; the instance limits the token's requests; and an answer is not
## of the API.
const UNAUTHENTICATED := "unauthenticated"
const INSUFFICIENT_SCOPE := "insufficient_scope"
const PROJECT_NOT_FOUND := "project_not_found"
const TOKEN_OTHER_PROJECT := "token_other_project"
const RATE_LIMITED := "rate_limited"
const SERVER_ERROR := "server_error"
const NOT_STORYCREEP := "not_storycreep"
const CANCELLED := "cancelled"

## Whether the test has finished, and its result once it has.
var done := false
var result := {}

var _client
var _call = null


## Makes the test of the connection of client, an API client (api_client.gd).
func _init(client) -> void:
	_client = client


## Runs the test, which then emits finished, unless it is cancelled first.
func run() -> void:
	var who: Dictionary = await _fetch_json("/api/v1/auth/whoami")
	if done:
		return
	if not who.ok:
		# An instance without whoami, older than the addon, answers it with
		# not_found.
		_end(_failed(who, NOT_STORYCREEP))
		return
	var body = who.body
	if not _has_strings(body, ["user"], []) or not _has_strings(body.get("user"), [], ["id", "display_name"]) \
			or not _has_strings(body.get("token"), [], ["id", "name", "workspace_id"]) \
			or not _is_strings(body.token.get("scopes")):
		_end({"ok": false, "error": NOT_STORYCREEP, "call": who})
		return
	var token: Dictionary = body.token.duplicate()
	token["for"] = who.token_for
	var narrowed := ""
	if token.has("project_id"):
		if typeof(token.project_id) == TYPE_STRING:
			narrowed = ConnectionSettings.id_of(token.project_id, "prj")
		if narrowed == "":
			_end({"ok": false, "error": NOT_STORYCREEP, "call": who})
			return
	if narrowed != "" and narrowed != _client.project_id:
		_end({"ok": false, "error": TOKEN_OTHER_PROJECT, "other": narrowed, "call": who})
		return
	var project: Dictionary = await _fetch_json("/api/v1/projects/" + _client.project_id)
	if done:
		return
	if not project.ok:
		_end(_failed(project, PROJECT_NOT_FOUND))
		return
	var workspace_id := ""
	if _has_strings(project.body, [], ["id", "name", "workspace_id"]) \
			and ConnectionSettings.id_of(project.body.id, "prj") == _client.project_id:
		workspace_id = ConnectionSettings.id_of(project.body.workspace_id, "ws")
	if workspace_id == "":
		_end({"ok": false, "error": NOT_STORYCREEP, "call": project})
		return
	var workspace: Dictionary = await _fetch_json("/api/v1/workspaces/" + workspace_id)
	if done:
		return
	var shown := {"id": workspace_id}
	if workspace.ok:
		if not _has_strings(workspace.body, [], ["id", "name"]) \
				or ConnectionSettings.id_of(workspace.body.id, "ws") != workspace_id:
			_end({"ok": false, "error": NOT_STORYCREEP, "call": workspace})
			return
		shown = workspace.body.duplicate()
		shown["id"] = workspace_id
	elif workspace.error != ApiClient.API_ERROR or String(workspace.code) != "not_found":
		_end(_failed(workspace, SERVER_ERROR))
		return
	var read: Dictionary = project.body.duplicate()
	read["id"] = _client.project_id
	var out := {"ok": true, "user": String(body.user.display_name), "token": token, "project": read,
		"workspace": shown}
	for key in ["plain", "address"]:
		if workspace.has(key):
			out[key] = workspace[key]
	_end(out)


## Cancels the test, which then finishes with CANCELLED, unless it has
## finished already.
func cancel() -> void:
	if done:
		return
	var pending = _call
	_end({"ok": false, "error": CANCELLED})
	if pending != null:
		pending.cancel()


func _fetch_json(path: String) -> Dictionary:
	_call = _client.get_json(path)
	var r: Dictionary = await _call.finished
	_call = null
	return r


# _failed returns the result of a test whose call failed with answer: of the
# API's refusal, by its code, or of the call's error. A 404 not_found is the
# error not_found: PROJECT_NOT_FOUND of the project's read, which the token
# does not read, and NOT_STORYCREEP of whoami's. The workspace's read, whose
# not_found is no failure, passes SERVER_ERROR.
static func _failed(answer: Dictionary, not_found: String) -> Dictionary:
	var out := {"ok": false, "error": String(answer.error), "call": answer}
	if answer.error != "api_error":
		return out
	match String(answer.code):
		"unauthenticated":
			out.error = UNAUTHENTICATED
		"insufficient_scope":
			out.error = INSUFFICIENT_SCOPE
			out.scope = String(answer.details.get("scope", "")) if typeof(answer.details.get("scope")) == TYPE_STRING \
					else ""
		"not_found":
			out.error = not_found
		"rate_limited":
			out.error = RATE_LIMITED
		_:
			out.error = SERVER_ERROR
	return out


func _end(r: Dictionary) -> void:
	if done:
		return
	done = true
	result = r
	finished.emit(r)


# _has_strings reports whether value is a Dictionary with a Dictionary at
# each key of dictionaries and a String at each of strings.
static func _has_strings(value, dictionaries: Array, strings: Array) -> bool:
	if typeof(value) != TYPE_DICTIONARY:
		return false
	for key in dictionaries:
		if typeof(value.get(key)) != TYPE_DICTIONARY:
			return false
	for key in strings:
		if typeof(value.get(key)) != TYPE_STRING:
			return false
	return true


# _is_strings reports whether value is an Array of Strings alone, as a
# token's scopes are.
static func _is_strings(value) -> bool:
	if typeof(value) != TYPE_ARRAY:
		return false
	for item in value:
		if typeof(item) != TYPE_STRING:
			return false
	return true
