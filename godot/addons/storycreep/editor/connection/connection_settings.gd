@tool
extends RefCounted

## The connection settings of a game's project (PRD FR-GODOT-01, §8.3): the
## Storycreep instance and the project that the game pulls, which
## res://storycreep/connection.json holds, a file that the game's repository
## commits and that holds no secret. Its keys are instanceUrl, the
## instance's URL, as its people open it, of a scheme, a host, and a port
## only where it is not the scheme's own (STORYCREEP_PUBLIC_URL has no
## path); projectId, the project's ID; and workspaceId, the ID of the
## project's workspace, which a test of the connection writes once the
## instance names it. Other keys, as the policy pin pinnedVersion (§7.6),
## are kept as they are when the addon writes the file.
##
## The addon writes the file through save alone, which refuses a text that
## holds an API token, of the developer's or anything shaped as one, so that
## no token reaches the project (NFR-SEC-18, FR-GODOT-01 AC1), and refuses
## any other path than one under res://storycreep/.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Addresses := preload("addresses.gd")

## The file of the connection settings.
const PATH := "res://storycreep/connection.json"
## The directory that the addon writes the files of a game's project in.
const DIR := "res://storycreep/"
## The key of the policy pin (PRD §7.6), one of the other keys, which the
## Status tab's Pin writes (status/status_tab.gd).
const PINNED_VERSION := "pinnedVersion"

## The problems of an instance URL, a project ID, or the file, which the dock
## shows each with a message of its own.
const URL_EMPTY := "url_empty"
const URL_SCHEME := "url_scheme"
const URL_CREDENTIALS := "url_credentials"
const URL_HOST := "url_host"
const URL_PORT := "url_port"
const URL_PATH := "url_path"
const PROJECT_INVALID := "project_invalid"
const FILE_INVALID := "file_invalid"
const FILE_NOT_OBJECT := "file_not_object"
const FILE_TOKEN := "file_token"
const WRITE_TOKEN := "write_token"
const WRITE_PATH := "write_path"
const WRITE_FAILED := "write_failed"

## Text shaped as an API token, as the server makes one: scp_ and its
## secret, in base64url (apitoken.Prefix), with some characters of the secret
## at least, so that a token pasted in part is found too.
const TOKEN_SHAPE := "scp_[A-Za-z0-9_-]{16,}"

## The instance's URL, as instance_of returns it, or "".
var instance_url := ""
## The project's ID, as id_of returns it, or "".
var project_id := ""
## The ID of the project's workspace, or "".
var workspace_id := ""
## The file's other keys, by name, which save writes back as they are.
var other := {}


## Reads the connection settings of the file at path into these settings,
## and returns {"exists": whether the file exists, "error": "" or the
## problem, "detail": what the problem is}: FILE_INVALID, with the line and
## Godot's error in detail, for a file that is not JSON, and FILE_NOT_OBJECT
## for JSON that is not an object. A file that does not exist is no
## problem: its settings are empty. These settings keep the text of a key
## that is not of its form, so that the dock shows it, and save writes it
## back; a key of theirs whose value is not a string, as null or a number,
## is read as empty, as if the file did not have it, which the dock shows,
## and which save then leaves out. A file that holds what is shaped as an
## API token has the problem FILE_TOKEN, whether or not it is JSON, before
## any other, which the dock shows, and does not write over.
func read(path: String = PATH) -> Dictionary:
	instance_url = ""
	project_id = ""
	workspace_id = ""
	other = {}
	var out := {"exists": FileAccess.file_exists(path), "error": "", "detail": ""}
	if not out.exists:
		return out
	var text := FileAccess.get_file_as_string(path)
	var json := JSON.new()
	if json.parse(text) != OK:
		out.error = FILE_TOKEN if has_token(text) else FILE_INVALID
		out.detail = "%d: %s" % [json.get_error_line(), json.get_error_message()]
		return out
	if typeof(json.data) != TYPE_DICTIONARY:
		out.error = FILE_TOKEN if has_token(text) else FILE_NOT_OBJECT
		return out
	for key in json.data:
		var value = json.data[key]
		match String(key):
			"instanceUrl":
				instance_url = String(value) if typeof(value) == TYPE_STRING else ""
			"projectId":
				project_id = String(value) if typeof(value) == TYPE_STRING else ""
			"workspaceId":
				workspace_id = String(value) if typeof(value) == TYPE_STRING else ""
			_:
				other[key] = value
	if has_token(text):
		out.error = FILE_TOKEN
	return out


## Returns the policy pin of the file at path (PRD §7.6): {"pinned": whether
## the file declares pinnedVersion, "version": the release's version that it
## pins, or "", "valid": whether it pins one, a string that is not empty,
## "readable": whether the file could be read as an object of JSON}, so that
## Validate fails on a game whose files are not that release, or are the
## working draft (§7.8). A file that is not there pins nothing, and so does
## one that is not JSON, or not an object, which the Connection tab shows of
## it, unless its text names pinnedVersion, as one that a merge left
## conflict markers in, or it cannot be opened, whose pin is then unknown: it
## is pinned, not valid, and not readable, which Validate fails on rather
## than pass it unchecked.
static func policy_pin_of(path: String = PATH) -> Dictionary:
	var out := {"pinned": false, "version": "", "valid": false, "readable": true}
	if not FileAccess.file_exists(path):
		return out
	var f := FileAccess.open(path, FileAccess.READ)
	var text := f.get_buffer(f.get_length()).get_string_from_utf8() if f != null else ""
	var json := JSON.new()
	if f == null or json.parse(text) != OK or typeof(json.data) != TYPE_DICTIONARY:
		if f == null or text.find("\"%s\"" % PINNED_VERSION) >= 0:
			out.pinned = true
			out.readable = false
		return out
	if not json.data.has(PINNED_VERSION):
		return out
	var value = json.data[PINNED_VERSION]
	out.pinned = true
	if typeof(value) == TYPE_STRING and value != "":
		out.version = String(value)
		out.valid = true
	return out


## Returns the instance URL that text names, as people write one, with what
## it is made of: {"error": "" or the problem, "url": the URL as the file
## keeps it, "origin": its scheme, host, and port, with the port written even
## where it is the scheme's own, of which the instance's key is made
## (DeveloperSettings.instance_key), "scheme", "host", the host without the
## brackets of an IPv6 address, "port", and "project_id", the ID of the
## project that text names, as the address of a project's page in the web
## app does, https://storycreep.example.com/app/projects/prj_..., or ""}. A
## URL is http or https, with a host name, an IPv4 address in dotted decimal,
## of four numbers from 0 to 255 without leading zeros, or an IPv6 address in
## brackets, without a zone, and a port from 1 to 65535, and no user name or
## password, and no path but /, with no query or fragment, or else a
## project's page, whose path, query, and fragment after the project's ID, as
## the web app's pages have, are left out. Its scheme and host are written in
## lowercase, a host name without a dot at its end, and an IPv6 address as
## browsers write it (Addresses.ipv6_text), so that each instance has one
## URL. A host name that is not ASCII must be given in its xn-- form, as
## STORYCREEP_PUBLIC_URL's is, and one whose last label is a number is
## refused unless it is an IPv4 address.
static func instance_of(text: String) -> Dictionary:
	var out := {"error": "", "url": "", "origin": "", "scheme": "", "host": "", "port": 0, "project_id": ""}
	var s := text.strip_edges()
	if s == "":
		out.error = URL_EMPTY
		return out
	# [\s\S], since . matches no line break, so that a URL with one after its
	# host is refused for its path, and not for its scheme.
	var m := RegEx.create_from_string("^([A-Za-z][A-Za-z0-9+.-]*)://([^/?#]*)([\\s\\S]*)\\z").search(s)
	if m == null or not m.get_string(1).to_lower() in ["http", "https"]:
		out.error = URL_SCHEME
		return out
	out.scheme = m.get_string(1).to_lower()
	var authority := m.get_string(2)
	var rest := m.get_string(3)
	if authority.find("@") >= 0:
		out.error = URL_CREDENTIALS
		return out
	var host := authority
	var port_text := ""
	if authority.begins_with("["):
		var close := authority.find("]")
		if close < 0:
			out.error = URL_HOST
			return out
		host = authority.substr(1, close - 1)
		var after := authority.substr(close + 1)
		if after != "":
			if not after.begins_with(":"):
				out.error = URL_HOST
				return out
			port_text = after.substr(1)
		# A zone, as fe80::1%25eth0, names an interface of one machine, which
		# the file that a game's repository commits cannot.
		if host.find("%") >= 0 or Addresses.ipv6(host).is_empty():
			out.error = URL_HOST
			return out
		host = Addresses.ipv6_text(host)
	else:
		var colon := authority.rfind(":")
		if colon >= 0:
			host = authority.substr(0, colon)
			port_text = authority.substr(colon + 1)
		host = host.to_lower().trim_suffix(".")
		# \z, since $ matches before a line feed at the end too.
		var name := RegEx.create_from_string(
				"^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\\z")
		if name.search(host) == null:
			out.error = URL_HOST
			return out
		# A host whose last label is a number, as 192.168.001.020, 127.1, or
		# 0x7f.0.0.1, is an IPv4 address to the system's resolver, which reads
		# a leading zero as octal, so it is taken only in the dotted decimal
		# that Addresses.ipv4 reads, which the resolver reads alike.
		var last := host.get_slice(".", host.get_slice_count(".") - 1)
		if (_digits(last) or (last.begins_with("0x") and _hex(last.substr(2)))) and Addresses.ipv4(host).is_empty():
			out.error = URL_HOST
			return out
	var port := 443 if out.scheme == "https" else 80
	if port_text != "" or authority.ends_with(":"):
		if port_text == "" or port_text.length() > 5 or not _digits(port_text) or port_text.to_int() < 1 \
				or port_text.to_int() > 65535:
			out.error = URL_PORT
			return out
		port = port_text.to_int()
	var page := RegEx.create_from_string("^/app/projects/([^/?#]+)([/?#].*)?$").search(rest)
	if page != null and id_of(page.get_string(1), "prj") != "":
		out.project_id = id_of(page.get_string(1), "prj")
	elif rest != "" and rest != "/":
		out.error = URL_PATH
		return out
	out.host = host
	out.port = port
	var shown := "[%s]" % host if host.find(":") >= 0 else host
	out.origin = "%s://%s:%d" % [out.scheme, shown, port]
	var own: bool = (out.scheme == "https" and port == 443) or (out.scheme == "http" and port == 80)
	out.url = "%s://%s" % [out.scheme, shown] if own else out.origin
	return out


## Returns what the addon shows, in messages, of the problem error of an
## instance URL, as instance_of returns one.
static func url_problem(messages, error: String) -> String:
	if error == URL_EMPTY:
		return messages.t("connection.url.empty")
	if error == URL_SCHEME:
		return messages.t("connection.url.scheme")
	if error == URL_CREDENTIALS:
		return messages.t("connection.url.credentials")
	if error == URL_PORT:
		return messages.t("connection.url.port")
	if error == URL_PATH:
		return messages.t("connection.url.path")
	return messages.t("connection.url.host")


## Returns what the addon shows, in messages, of the problem of the file at
## path, as read returned it, or "" for none.
static func file_problem(messages, read_result: Dictionary, path: String) -> String:
	if read_result.error == FILE_INVALID:
		return messages.t("connection.file.invalid", {"path": path, "detail": String(read_result.detail)})
	if read_result.error == FILE_NOT_OBJECT:
		return messages.t("connection.file.not_object", {"path": path})
	if read_result.error == FILE_TOKEN:
		return messages.t("connection.file.token", {"path": path})
	return ""


## Returns the ID text, of the entity whose type prefix is prefix, as "prj",
## in the form that the server writes it, its prefix in lowercase and its body
## in uppercase, or "" if it is not one: the prefix, an underscore, and 26
## characters of Crockford's base32, of which the first keeps the value within
## 128 bits (package ids).
static func id_of(text: String, prefix: String) -> String:
	var s := text.strip_edges()
	var m := RegEx.create_from_string("^(?i)" + prefix + "_([0-7][0-9A-HJKMNP-TV-Z]{25})\\z").search(s)
	if m == null:
		return ""
	return prefix + "_" + m.get_string(1).to_upper()


## Whether text holds an API token, or what is shaped as one (TOKEN_SHAPE).
static func has_token(text: String) -> bool:
	return RegEx.create_from_string(TOKEN_SHAPE).search(text) != null


## Returns the file's text of these settings: JSON, of their keys and the
## other keys of the file, in the order of their names, indented by two
## spaces, with a newline at its end. A key without a value is left out. A
## number is written as an integer if it is one, and otherwise with the
## digits that a float holds reliably alone, 15 significant digits at most,
## so that a decimal of the file of no more digits, as 0.1, keeps its value
## and gains no digits.
func text() -> String:
	var data := {}
	for key in other:
		data[key] = _integral(other[key])
	if instance_url != "":
		data["instanceUrl"] = instance_url
	if project_id != "":
		data["projectId"] = project_id
	if workspace_id != "":
		data["workspaceId"] = workspace_id
	return JSON.stringify(data, "  ", true, false) + "\n"


## Writes these settings to the file at path, which must be under
## res://storycreep/, and returns {"error": "" or the problem, "detail": what
## the problem is}: WRITE_PATH for another path, WRITE_TOKEN for a text that
## holds one of tokens, the API tokens that the developer keeps, or what is
## shaped as a token, which it then does not write, and WRITE_FAILED, with
## the error of Godot in detail, for a file that it cannot write.
func save(tokens: PackedStringArray, path: String = PATH) -> Dictionary:
	var out := {"error": "", "detail": ""}
	if not path.begins_with(DIR) or path.simplify_path() != path or path.find("..") >= 0:
		out.error = WRITE_PATH
		return out
	var content := text()
	if has_token(content):
		out.error = WRITE_TOKEN
		return out
	for token in tokens:
		if token != "" and content.find(token) >= 0:
			out.error = WRITE_TOKEN
			return out
	var dir_error := DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	if dir_error != OK:
		out.error = WRITE_FAILED
		out.detail = str(dir_error)
		return out
	var file := FileAccess.open(path, FileAccess.WRITE)
	if file == null:
		out.error = WRITE_FAILED
		out.detail = str(FileAccess.get_open_error())
		return out
	file.store_string(content)
	var write_error := file.get_error()
	file.close()
	if write_error != OK:
		out.error = WRITE_FAILED
		out.detail = str(write_error)
	return out


# _digits reports whether s holds only the digits 0 to 9, and _hex whether
# it holds only those and the letters a to f.
static func _digits(s: String) -> bool:
	for c in s:
		if c < "0" or c > "9":
			return false
	return true


static func _hex(s: String) -> bool:
	for c in s:
		if not (c >= "0" and c <= "9" or c >= "a" and c <= "f"):
			return false
	return true


# _integral returns value with each float of it that is an integer, which
# JSON.parse_string reads every number of the file as, as an int, so that a
# number that the file holds keeps its form when save writes it back.
static func _integral(value):
	match typeof(value):
		TYPE_FLOAT:
			if is_finite(value) and value == floorf(value) and absf(value) <= 9007199254740992.0:
				return int(value)
		TYPE_ARRAY:
			var out := []
			for v in value:
				out.append(_integral(v))
			return out
		TYPE_DICTIONARY:
			var out := {}
			for k in value:
				out[k] = _integral(value[k])
			return out
	return value
