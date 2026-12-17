@tool
extends RefCounted

## The Storycreep API of one connection, an instance and a project of it
## (PRD FR-GODOT-01, FR-API-02): its reads of JSON, and its downloads of a
## file, as a release's export (FR-SYNC-01), through the HTTP layer
## (http.gd), each made with the API token that the developer keeps for the
## connection (DeveloperSettings.token_for), which it reads as the request
## starts, so that a request carries the token of its own connection and no
## other (AC5), and sends to the connection's instance alone. A request
## without a token is not made: it finishes with NO_TOKEN; but GET /version,
## which every client reads, is sent without one (get_version). The layer is hand
## written, and its tests serve it the API's contract fixtures
## (schema/api/v1/fixtures), which the server's tests hold to the OpenAPI
## document.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The errors of a call that the HTTP layer's do not cover: no token is kept
## for the connection, the instance answered with the API's error envelope,
## an answer of another status than 2xx is not one, and an answer of 2xx is
## not JSON.
const NO_TOKEN := "no_token"
const API_ERROR := "api_error"
const HTTP_STATUS := "http_status"
const NOT_STORYCREEP := "not_storycreep"

## The instance's URL and origin, as ConnectionSettings.instance_of returns
## them, and the project's ID, or "".
var url := ""
var origin := ""
var project_id := ""

# _http is the HTTP layer's node, untyped, since a Node has no fetch.
var _http
var _settings
var _user_agent := ""
var _locale := ""


## A call of the API: finished is emitted with its result once it has one, in
## a frame after the call started, and then done is true and result holds
## it. A result is a Dictionary of "ok", whether the call was answered with
## 2xx and JSON, or for a download, the file's media type, then "body", the
## JSON, or the file's bytes, and otherwise "error", NO_TOKEN,
## API_ERROR, HTTP_STATUS, NOT_STORYCREEP, or one of the HTTP layer's, with
## "status" for an answer, and, for API_ERROR, "code", "message", "details",
## and "request_id" of the envelope, and "retry_after", the seconds of the
## Retry-After header, or 0; for a redirect, "location". It has "plain" and
## "address" for an answer over plain HTTP, as the layer gives them, and
## "token_for", where the token was found (DeveloperSettings).
class Call extends RefCounted:
	signal finished(result: Dictionary)

	var done := false
	var result := {}

	var _request = null
	# _client is the API client that made the call, which the call keeps
	# until it is freed: a Callable of the client's, as the one that the
	# request's signal calls, does not keep it, so a call that whoever made it
	# holds alone still finishes.
	var _client = null

	## Cancels the call, which then finishes as the HTTP layer's request
	## does, with its error CANCELLED, unless it has finished already.
	func cancel() -> void:
		if _request != null:
			_request.cancel()


## Makes the API of the connection to the instance, as
## ConnectionSettings.instance_of returns it, and the project project_id,
## whose requests go through http, a node of the HTTP layer, with the tokens
## and the opt-ins of settings, a DeveloperSettings, and send the User-Agent
## header user_agent, and the Accept-Language header locale, the locale of
## the addon's messages, where it is not "", so that the instance writes the
## messages of its errors, which the dock shows within its own, in it.
func _init(http, settings, instance: Dictionary, project: String, user_agent: String, locale: String = "") -> void:
	_http = http
	_settings = settings
	url = String(instance.get("url", ""))
	origin = String(instance.get("origin", ""))
	project_id = project
	_user_agent = user_agent
	_locale = locale


## Starts a GET request of the JSON at path, under /api/v1/ of the instance,
## and returns its call.
func get_json(path: String) -> Call:
	return _send(path, "application/json", 0, 0.0)


## Starts a GET request of the instance's GET /version, the versions of the
## published format that it reads among what it says of its build, which a
## pull negotiates its version with (PRD §6.4, §7.5 step 2, negotiation.gd),
## and returns its call. Every client reads it, so it is sent without the
## connection's token, and made whether or not a token is kept.
func get_version() -> Call:
	return _send("/version", "application/json", 0, 0.0, false)


## Starts a GET request of the file at path, under /api/v1/ of the instance,
## of the media type media, as application/zip, which the API answers with
## its error envelope of JSON where it refuses, and returns its call, which
## takes an answer of at most limit bytes, in at most seconds.
func get_file(path: String, media: String, limit: int, seconds: float) -> Call:
	return _send(path, media, limit, seconds)


# _send starts a GET request of path, with the connection's token where
# authorized is set, which every path but /version is.
func _send(path: String, media: String, limit: int, seconds: float, authorized: bool = true) -> Call:
	var c := Call.new()
	c._client = self
	var found: Dictionary = _settings.token_for(origin, project_id) if authorized else {"token": "", "for": ""}
	if not (path.begins_with("/api/v1/") if authorized else path == "/version") or url == "":
		_finish.call_deferred(c, {"ok": false, "error": "invalid_url"})
		return c
	if authorized and found.token == "":
		_finish.call_deferred(c, {"ok": false, "error": NO_TOKEN})
		return c
	var headers := PackedStringArray([
		"Accept: " + (media if media == "application/json" else media + ", application/json"),
		"User-Agent: " + _user_agent,
	])
	if _locale != "":
		headers.append("Accept-Language: " + _locale)
	if authorized:
		headers.insert(0, "Authorization: Bearer " + found.token)
	c._request = _http.fetch(url + path, headers, _settings.insecure_http_allowed(origin), limit, seconds)
	c._request.finished.connect(_answered.bind(c, found["for"], media))
	return c


func _answered(response: Dictionary, c: Call, token_for: String, wanted: String) -> void:
	var result := {"ok": false, "token_for": token_for}
	for key in ["plain", "address", "location", "code"]:
		if response.has(key):
			result[key] = response[key]
	if response.error != "":
		result.error = response.error
		_finish(c, result)
		return
	var status: int = response.status
	result.status = status
	# A media type is of any case, and its parameters, as charset, follow a ;.
	var media := String(response.headers.get("content-type", "")).get_slice(";", 0).strip_edges().to_lower()
	var is_json := media == "application/json"
	if status >= 200 and status < 300 and wanted != "application/json":
		# A file's bytes are not read as text, which Godot reports an error of
		# decoding where they are not UTF-8.
		if media == wanted:
			result.ok = true
			result.body = response.body
		else:
			result.error = NOT_STORYCREEP
		_finish(c, result)
		return
	var json := JSON.new()
	var parsed: bool = json.parse((response.body as PackedByteArray).get_string_from_utf8()) == OK
	if status >= 200 and status < 300:
		if parsed and is_json:
			result.ok = true
			result.body = json.data
		else:
			result.error = NOT_STORYCREEP
		_finish(c, result)
		return
	var envelope = json.data.get("error") if parsed and typeof(json.data) == TYPE_DICTIONARY else null
	if typeof(envelope) != TYPE_DICTIONARY or typeof(envelope.get("code")) != TYPE_STRING:
		result.error = HTTP_STATUS
		_finish(c, result)
		return
	result.error = API_ERROR
	result.code = envelope.code
	result.message = String(envelope.get("message", "")) if typeof(envelope.get("message")) == TYPE_STRING else ""
	result.details = envelope.details if typeof(envelope.get("details")) == TYPE_DICTIONARY else {}
	result.request_id = String(envelope.get("request_id", "")) if typeof(envelope.get("request_id")) == TYPE_STRING \
			else ""
	var retry := String(response.headers.get("retry-after", ""))
	result.retry_after = retry.to_int() if retry.is_valid_int() and retry.to_int() > 0 else 0
	_finish(c, result)


func _finish(c: Call, result: Dictionary) -> void:
	if c.done:
		return
	c.done = true
	c.result = result
	# The request's signal holds the call, so the call lets go of the
	# request, and both are freed.
	c._request = null
	c.finished.emit(result)
