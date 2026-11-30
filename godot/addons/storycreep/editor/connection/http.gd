@tool
extends Node

## The addon's HTTP layer (PRD FR-GODOT-01, NFR-SEC-18, §8.2): GET requests of
## the Storycreep API, each asynchronous, so that the editor never waits for
## the network, with a cancel, and each made once: nothing here tries a
## request again (AC2).
##
## HTTPS validates the instance's certificate, against the authorities that
## Godot trusts (TLSOptions.client), and a request that fails the
## validation fails with TLS. Godot's HTTP client refuses a host shorter
## than four characters, as ::1, so the layer connects to an IPv6 address
## written whole, over HTTPS too, where it validates the certificate for the
## address as the URL writes it, and refuses a host name that short over
## HTTPS with SHORT_HOST, before it connects. Plain HTTP goes only to a
## private address (addresses.gd) unless the developer allows it for the
## instance (DeveloperSettings), which a request is given: the layer
## resolves the host itself, picks a private address of it, if it has one,
## as a host of a local network that has a global IPv6 address too does, and
## otherwise refuses with INSECURE, before it connects, and connects to the
## address that it picked, with the host in the Host header, so that a
## resolver that answers otherwise the second time cannot send the request
## elsewhere. Godot keeps each address that it resolved a host name to until
## the editor quits, so each request of a host name, over HTTPS too, forgets
## the host's first (IP.clear_cache) and looks it up afresh, so that an
## instance that moved to another address, as a machine of a local network
## given another by DHCP, is found there. No request follows a redirect,
## which would carry its Authorization header to another place: a redirect
## is the error REDIRECT, with the place that it names. The layer is a node,
## which polls the resolver and holds an HTTPRequest for each request, and
## cancels its requests when it leaves the tree.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Addresses := preload("addresses.gd")

## The errors of a request that got no answer that the layer gives: it was
## cancelled, its URL is not one, it is HTTPS to a host name shorter than
## four characters, its host was not found, it is plain HTTP to a host that
## is not private and the developer did not allow it, it could not connect,
## the connection closed before the answer, TLS failed, it timed out, the
## answer is a redirect, the answer is larger than the layer takes, or Godot
## failed it otherwise.
const CANCELLED := "cancelled"
const INVALID_URL := "invalid_url"
const SHORT_HOST := "short_host"
const CANT_RESOLVE := "cant_resolve"
const INSECURE := "insecure"
const CANT_CONNECT := "cant_connect"
const CONNECTION_LOST := "connection_lost"
const TLS := "tls"
const TIMEOUT := "timeout"
const REDIRECT := "redirect"
const TOO_LARGE := "too_large"
const FAILED := "failed"

## How a request went over plain HTTP: to a private address, or to another
## that the developer allowed.
const PLAIN_PRIVATE := "private"
const PLAIN_ALLOWED := "allowed"

# HOST_MIN_LENGTH is the length of the shortest host that Godot's HTTP
# client connects to.
const HOST_MIN_LENGTH := 4

## The certificate that HTTPS trusts in place of the authorities that Godot
## trusts, as a test's server's, or null for those.
var trusted_chain: X509Certificate = null
## How long a request may take, in seconds, from its start to its answer.
var timeout_seconds := 30.0
## The largest body of an answer that a request takes, in bytes.
var body_limit := 4 * 1024 * 1024

# _requests are the requests that have not finished.
var _requests: Array = []


## A request of the layer: finished is emitted with the response once it has
## one, in a frame after the request started, and then done is true and
## response holds it. A response is a Dictionary of "error", "" for an answer
## or one of the layer's errors, and, for an answer, "status", "headers", by
## their lowercase names, and "body", the bytes of the body, and, for a
## redirect, "location", and, for plain HTTP, "plain", how it went, and
## "address", the address that it connected to.
class Request extends RefCounted:
	signal finished(response: Dictionary)

	## Whether the request has finished, and its response once it has.
	var done := false
	var response := {}

	# _layer is the layer that made the request, untyped, since a Node has no
	# cancel of its own.
	var _layer
	var _scheme := ""
	var _host := ""
	var _port := 0
	var _path := ""
	var _headers := PackedStringArray()
	var _insecure_allowed := false
	# _tls_name is the name that HTTPS validates the certificate for, or ""
	# for the host that the request connects to.
	var _tls_name := ""
	var _plain := ""
	var _address := ""
	var _node: HTTPRequest = null
	var _resolve_id := -1
	var _deadline := 0

	## Cancels the request, which then finishes with CANCELLED, unless it
	## has finished already.
	func cancel() -> void:
		if not done and is_instance_valid(_layer):
			_layer.cancel(self)


## Starts a GET request of url, an http or https URL, with the headers given,
## each as "Name: value", and returns it. insecure_allowed allows plain HTTP to
## a host that is not at a private address.
func fetch(url: String, headers: PackedStringArray, insecure_allowed: bool = false) -> Request:
	var r := Request.new()
	r._layer = self
	r._headers = headers
	r._insecure_allowed = insecure_allowed
	r._deadline = Time.get_ticks_msec() + int(timeout_seconds * 1000.0)
	_requests.append(r)
	var m := RegEx.create_from_string("^(https?)://(\\[[0-9a-fA-F:.]+\\]|[^/:\\[\\]]+)(?::(\\d{1,5}))?(/[^#]*)?$") \
			.search(url)
	if m == null:
		_finish(r, {"error": INVALID_URL})
		return r
	r._scheme = m.get_string(1)
	r._host = m.get_string(2).trim_prefix("[").trim_suffix("]")
	r._port = m.get_string(3).to_int() if m.get_string(3) != "" else (443 if r._scheme == "https" else 80)
	r._path = m.get_string(4) if m.get_string(4) != "" else "/"
	if r._port < 1 or r._port > 65535:
		_finish(r, {"error": INVALID_URL})
		return r
	if r._scheme == "https" and r._host.find(":") >= 0:
		var whole := Addresses.ipv6_full(r._host)
		if whole == "":
			_finish(r, {"error": INVALID_URL})
			return r
		r._tls_name = r._host
		var with_host := headers.duplicate()
		with_host.append(_host_header(r))
		_send(r, "https://[%s]:%d%s" % [whole, r._port, r._path], with_host)
	elif r._scheme == "https" and r._host.length() < HOST_MIN_LENGTH:
		_finish(r, {"error": SHORT_HOST})
	elif r._scheme == "https":
		IP.clear_cache(r._host)
		_send(r, url, headers)
	elif Addresses.is_address(r._host):
		_send_plain(r, [r._host])
	else:
		IP.clear_cache(r._host)
		r._resolve_id = IP.resolve_hostname_queue_item(r._host, IP.TYPE_ANY)
		if r._resolve_id == IP.RESOLVER_INVALID_ID:
			r._resolve_id = -1
			_finish(r, {"error": CANT_RESOLVE})
	return r


## Cancels the request r of the layer, which then finishes with CANCELLED,
## unless it has finished already.
func cancel(r: Request) -> void:
	if not r.done:
		_finish(r, {"error": CANCELLED})


## Cancels every request of the layer that has not finished.
func cancel_all() -> void:
	for r in _requests.duplicate():
		cancel(r)


func _process(_delta: float) -> void:
	for r in _requests.duplicate():
		if r.done or r._resolve_id < 0:
			continue
		var status := IP.get_resolve_item_status(r._resolve_id)
		if status == IP.RESOLVER_STATUS_WAITING:
			if Time.get_ticks_msec() > r._deadline:
				_finish(r, {"error": TIMEOUT})
			continue
		var addresses: Array = []
		if status == IP.RESOLVER_STATUS_DONE:
			addresses = IP.get_resolve_item_addresses(r._resolve_id)
		IP.erase_resolve_item(r._resolve_id)
		r._resolve_id = -1
		var found: Array = []
		for a in addresses:
			if Addresses.is_address(String(a)):
				found.append(String(a).get_slice("%", 0))
		if found.is_empty():
			_finish(r, {"error": CANT_RESOLVE})
		else:
			_send_plain(r, found)


func _exit_tree() -> void:
	cancel_all()


## Returns the address that a request over plain HTTP to a host of
## addresses, those that its name resolves to or the address that it is,
## connects to, and how it goes: {"address": the address, or "" for none,
## "plain": PLAIN_PRIVATE, PLAIN_ALLOWED, or ""}. It is a private address of
## them, if there is one, and else, if insecure_allowed is set, another: of
## each, an IPv4 address first, then an IPv6 address that is not link-local,
## since the resolver gives no zone, without which a link-local address is
## reached through no interface, and a link-local one last.
static func plain_target(addresses: Array, insecure_allowed: bool) -> Dictionary:
	var pool := []
	for a in addresses:
		if Addresses.is_private(String(a)):
			pool.append(String(a))
	var plain := PLAIN_PRIVATE
	if pool.is_empty():
		if not insecure_allowed or addresses.is_empty():
			return {"address": "", "plain": ""}
		pool = addresses
		plain = PLAIN_ALLOWED
	var pick := ""
	for a in pool:
		if not Addresses.ipv4(String(a)).is_empty():
			pick = String(a)
			break
	if pick == "":
		for a in pool:
			if not Addresses.is_link_local6(String(a)):
				pick = String(a)
				break
	if pick == "":
		pick = String(pool[0])
	return {"address": pick, "plain": plain}


# _send_plain sends r over plain HTTP to the address of addresses, those of
# its host, that plain_target picks, with its host in the Host header, and
# finishes it with INSECURE if there is none.
func _send_plain(r: Request, addresses: Array) -> void:
	var picked := plain_target(addresses, r._insecure_allowed)
	if picked.address == "":
		_finish(r, {"error": INSECURE})
		return
	var pick: String = picked.address
	r._plain = picked.plain
	r._address = pick
	var target := "[%s]" % Addresses.ipv6_full(pick) if pick.find(":") >= 0 else pick
	var headers := r._headers.duplicate()
	headers.append(_host_header(r))
	_send(r, "http://%s:%d%s" % [target, r._port, r._path], headers)


# _host_header returns the Host header of r: its host as its URL writes it,
# an IPv6 address in brackets, with its port, unless the port is the
# scheme's own.
static func _host_header(r: Request) -> String:
	var host := "[%s]" % r._host if r._host.find(":") >= 0 else r._host
	var own := 443 if r._scheme == "https" else 80
	return "Host: " + (host if r._port == own else "%s:%d" % [host, r._port])


# _send sends r to url, with the headers, through an HTTPRequest of its own,
# which follows no redirect.
func _send(r: Request, url: String, headers: PackedStringArray) -> void:
	var node := HTTPRequest.new()
	node.use_threads = false
	node.max_redirects = 0
	node.accept_gzip = false
	node.body_size_limit = body_limit
	node.timeout = maxf(0.001, (r._deadline - Time.get_ticks_msec()) / 1000.0)
	if r._scheme == "https":
		node.set_tls_options(TLSOptions.client(trusted_chain, r._tls_name))
	r._node = node
	add_child(node)
	node.request_completed.connect(_completed.bind(r))
	var err := node.request(url, headers, HTTPClient.METHOD_GET)
	if err != OK:
		_finish(r, {"error": FAILED, "code": err})


func _completed(result: int, status: int, headers: PackedStringArray, body: PackedByteArray, r: Request) -> void:
	if r.done:
		return
	var response := {"error": "", "status": status, "headers": _named(headers), "body": body}
	if r._plain != "":
		response.plain = r._plain
		response.address = r._address
	if result == HTTPRequest.RESULT_SUCCESS or result == HTTPRequest.RESULT_REDIRECT_LIMIT_REACHED:
		if status >= 300 and status < 400:
			response.error = REDIRECT
			response.location = String(response.headers.get("location", ""))
	elif result == HTTPRequest.RESULT_CANT_RESOLVE:
		response.error = CANT_RESOLVE
	elif result == HTTPRequest.RESULT_CANT_CONNECT:
		response.error = CANT_CONNECT
	elif result == HTTPRequest.RESULT_TLS_HANDSHAKE_ERROR:
		response.error = TLS
	elif result == HTTPRequest.RESULT_TIMEOUT:
		response.error = TIMEOUT
	elif result == HTTPRequest.RESULT_BODY_SIZE_LIMIT_EXCEEDED:
		response.error = TOO_LARGE
	elif result in [HTTPRequest.RESULT_CONNECTION_ERROR, HTTPRequest.RESULT_NO_RESPONSE,
			HTTPRequest.RESULT_CHUNKED_BODY_SIZE_MISMATCH]:
		response.error = CONNECTION_LOST
	else:
		response.error = FAILED
		response.code = result
	if response.error != "" and response.error != REDIRECT:
		response.erase("status")
		response.erase("headers")
		response.erase("body")
	_finish(r, response)


# _finish finishes r with response: it stops what r waits for, and emits its
# finished in a later frame, so that whoever started it has connected to it.
func _finish(r: Request, response: Dictionary) -> void:
	if r.done:
		return
	r.done = true
	r.response = response
	_requests.erase(r)
	if r._resolve_id >= 0:
		IP.erase_resolve_item(r._resolve_id)
		r._resolve_id = -1
	if is_instance_valid(r._node):
		r._node.cancel_request()
		r._node.queue_free()
	r._node = null
	_emit.call_deferred(r)


func _emit(r: Request) -> void:
	r.finished.emit(r.response)


# _named returns the headers of an answer by their lowercase names, a header
# that the answer has twice as its values joined by ", ".
static func _named(headers: PackedStringArray) -> Dictionary:
	var out := {}
	for h in headers:
		var colon := h.find(":")
		if colon < 0:
			continue
		var name := h.substr(0, colon).strip_edges().to_lower()
		var value := h.substr(colon + 1).strip_edges()
		out[name] = value if not out.has(name) else "%s, %s" % [out[name], value]
	return out
