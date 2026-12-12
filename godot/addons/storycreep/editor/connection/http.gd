@tool
extends Node

## The addon's HTTP layer (PRD FR-GODOT-01, NFR-SEC-18, §8.2): GET requests of
## the Storycreep API, each asynchronous, so that the editor does not wait
## for the network, with a cancel, and each made once: nothing here tries a
## request again (AC2).
##
## The layer looks the host name of a request up itself, over HTTPS and plain
## HTTP alike, on a thread of its own (IP.resolve_hostname_addresses), whose
## answer is of that host alone, and not through Godot's queue of lookups,
## which can give a lookup the answer of another host's that was erased while
## it waited, as a cancelled request's is. Godot keeps each address that it
## resolved a host name to until the editor quits, so each request of a host
## name forgets the host's first (IP.clear_cache) and looks it up afresh, so
## that an instance that moved to another address, as a machine of a local
## network given another by DHCP, is found there. A request connects only to
## the addresses that the layer found, or to the address that its URL is, an
## IPv6 one written whole, since Godot's HTTP client refuses a host shorter
## than four characters, as ::1: one after another until one takes the
## connection, before any byte of the request goes, each given
## attempt_seconds while another is left, IPv4 ones first (ordered), and
## each that took none in that time once more after the others, with its
## share of the time that is left, as one over a slow link may need, with the
## host in the Host header, so that a resolver that answers otherwise the
## second time cannot send the request elsewhere. A lookup that has not
## ended when the request's time is up, as where the machine's DNS server
## does not answer, found no address.
##
## HTTPS validates the instance's certificate for the URL's host, a name or
## an address as the URL writes it, and not for the address that it connects
## to, against the authorities that Godot trusts (TLSOptions.client), and a
## request that fails the validation fails with TLS. Plain HTTP goes only to
## a private address (addresses.gd) unless the developer allows it for the
## instance (DeveloperSettings), which a request is given: the layer tries
## the host's private addresses first, as a host of a local network that has
## a global IPv6 address too has, and its others then only if the developer
## allowed the instance, and refuses with INSECURE, before it connects, where
## that leaves none (plain_targets). No request follows a redirect, which would
## carry its Authorization header to another place: a redirect is the error
## REDIRECT, with the place that it names.
##
## The layer is a node, which polls its lookups and holds an HTTPRequest for
## each request, and cancels its requests when it leaves the tree. A lookup
## cannot be stopped, and Godot asks that a thread be waited for: the layer
## waits for the thread of a cancelled request's once it ends, and, when it
## is freed, as disabling the plugin frees it, leaves those that have not
## ended to a node that it adds to the scene tree's root, which waits for
## each once it ends (Reaper), so that freeing it does not keep the editor
## waiting for a resolver that does not answer. Where the root is ending, as
## when the editor quits, the layer waits for them itself.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const Addresses := preload("addresses.gd")

## The errors of a request that got no answer that the layer gives: it was
## cancelled, its URL is not one, its host was not found, or not in the
## request's time, it is plain HTTP to a host that is not private and the
## developer did not allow it, it could not connect, the connection closed
## before the answer, TLS failed, it timed out, the answer is a redirect, the
## answer is larger than the layer takes, or Godot failed it otherwise.
const CANCELLED := "cancelled"
const INVALID_URL := "invalid_url"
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

## The most bytes of an answer's body that a request reads in a frame of the
## editor: 1 MiB. An HTTPRequest that runs on the main thread reads one chunk
## a frame, of 64 KiB unless it is told otherwise, and an editor that is not
## in focus draws some ten frames a second, which would hold a download of a
## release's export to some 640 KiB a second.
const READ_CHUNK := 1024 * 1024

## The most that a frame of the editor counts of a request's time, in
## milliseconds: more than one of an editor that is not in focus takes. In a
## longer one, as while the editor opens a project or imports its files,
## nothing connects, sends, or reads, so that a request that the instance has
## answered meanwhile, or that has not gone yet, is not given up for it.
const FRAME_MSEC := 250

## The certificate that HTTPS trusts in place of the authorities that Godot
## trusts, as a test's server's, or null for those.
var trusted_chain: X509Certificate = null
## How long a request may take, in seconds, from its start to its answer,
## of which a frame counts FRAME_MSEC at most, unless it is given a time of
## its own, as a download is.
var timeout_seconds := 30.0
## How long a connection to an address of a host that has another to try may
## take to be taken, its TLS handshake included, in seconds, before the layer
## tries the next: Godot on Windows sees no refused connection before its own
## timeout of 30 seconds. An address that took none in that time is tried
## once more after the others, with its share of the time that is then left,
## so that one that is only slow to take it is reached where the others take
## none. Where Godot reports a connection that an address refuses as a lost
## connection, or over HTTPS as a failed handshake, as it does on CI's
## macos-latest runner, the layer cannot tell that no byte of the request
## went, and so tries no other address: the request ends with that error.
var attempt_seconds := 3.0
## The largest body of an answer that a request takes, in bytes, unless it is
## given a limit of its own, as a download is.
var body_limit := 4 * 1024 * 1024

# _requests are the requests that have not finished, and _lookups the
# threads of the lookups of finished ones that the layer has not waited for.
var _requests: Array = []
var _lookups: Array = []


## A request of the layer: finished is emitted with the response once it has
## one, in a frame after the request started, and then done is true and
## response holds it. A response is a Dictionary of "error", "" for an answer
## or one of the layer's errors, and, for an answer, "status", "headers", by
## their lowercase names, and "body", the bytes of the body, and, for a
## redirect, "location", and, for plain HTTP, "plain", how it went to the
## address that it connected to, or tried last (plain_of), and "address",
## that address. A request whose layer is freed before it finishes finishes
## with CANCELLED, and emits finished all the same.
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
	var _body_limit := 0
	var _plain := ""
	var _address := ""
	# _deadline is when the request's time is up, and _counted until when the
	# layer has counted its time (_count).
	var _deadline := 0
	var _counted := 0
	# _candidates are the addresses that the request has not tried yet, in
	# order, _try_until when the connection to the one that it tries must be
	# taken for it to try no other, or 0, and _slow the addresses that took
	# none in their time, each of which it tries once more, after the others.
	var _candidates: Array = []
	var _try_until := 0
	var _slow: Array = []
	var _node: HTTPRequest = null
	var _lookup: Thread = null

	## Cancels the request, which then finishes with CANCELLED, unless it
	## has finished already.
	func cancel() -> void:
		if not done and is_instance_valid(_layer):
			_layer.cancel(self)

	# _emit emits finished, which the layer defers to the request, and not to
	# itself, so that a layer freed meanwhile does not drop it.
	func _emit() -> void:
		finished.emit(response)


## The node that waits for the threads of the lookups that a layer that was
## freed left, each once it ends, and then frees itself. Those that are left
## when it is freed, as when the editor quits, it waits for then.
class Reaper extends Node:
	var lookups: Array = []

	func _process(_delta: float) -> void:
		for lookup in lookups.duplicate():
			if not lookup.is_alive():
				lookup.wait_to_finish()
				lookups.erase(lookup)
		if lookups.is_empty():
			queue_free()

	func _notification(what: int) -> void:
		if what != NOTIFICATION_PREDELETE:
			return
		for lookup in lookups:
			lookup.wait_to_finish()
		lookups.clear()


## Starts a GET request of url, an http or https URL, with the headers given,
## each as "Name: value", and returns it. insecure_allowed allows plain HTTP to
## a host that is not at a private address. A request takes an answer of at
## most limit bytes, and seconds to answer, or, where they are 0, body_limit
## and timeout_seconds.
func fetch(url: String, headers: PackedStringArray, insecure_allowed: bool = false, limit: int = 0,
		seconds: float = 0.0) -> Request:
	var r := Request.new()
	r._layer = self
	r._headers = headers
	r._insecure_allowed = insecure_allowed
	r._body_limit = limit if limit > 0 else body_limit
	r._counted = Time.get_ticks_msec()
	r._deadline = r._counted + int((seconds if seconds > 0.0 else timeout_seconds) * 1000.0)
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
	if r._port < 1 or r._port > 65535 or (r._host.find(":") >= 0 and not Addresses.is_address(r._host)):
		_finish(r, {"error": INVALID_URL})
		return r
	if Addresses.is_address(r._host):
		_send_to(r, [r._host])
	else:
		IP.clear_cache(r._host)
		var lookup := Thread.new()
		if lookup.start(Callable(IP, "resolve_hostname_addresses").bind(r._host, IP.TYPE_ANY)) != OK:
			_finish(r, {"error": CANT_RESOLVE})
		else:
			r._lookup = lookup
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
	for lookup in _lookups.duplicate():
		if not lookup.is_alive():
			lookup.wait_to_finish()
			_lookups.erase(lookup)
	for r in _requests.duplicate():
		if r.done:
			continue
		_count(r)
		if r._lookup == null:
			# The request's time is up as the layer counts it (_count), and not
			# as HTTPRequest's own timeout does, which in Godot 4.7 counts all
			# of a long frame, though it went before the request was made.
			if Time.get_ticks_msec() > r._deadline:
				_completed(HTTPRequest.RESULT_TIMEOUT, 0, PackedStringArray(), PackedByteArray(), r)
				continue
			if r._try_until > 0 and Time.get_ticks_msec() > r._try_until and is_instance_valid(r._node) \
					and r._node.get_http_client_status() == HTTPClient.STATUS_CONNECTING:
				# The address has not taken the connection, and no byte of the
				# request has gone, so the next is tried, and this one once more
				# after the others: a connection tried again, not the request
				# (AC2).
				if not r._address in r._slow:
					r._slow.append(r._address)
					r._candidates.append(r._address)
				r._node.cancel_request()
				r._node.queue_free()
				r._node = null
				_send_next(r)
			continue
		if r._lookup.is_alive():
			# The request's time is up before its host was found: the lookup,
			# and not the instance, did not answer.
			if Time.get_ticks_msec() > r._deadline:
				_finish(r, {"error": CANT_RESOLVE})
			continue
		var got = r._lookup.wait_to_finish()
		r._lookup = null
		var found: Array = []
		if typeof(got) == TYPE_PACKED_STRING_ARRAY:
			for a in got:
				if Addresses.is_address(String(a)):
					found.append(String(a).get_slice("%", 0))
		if found.is_empty():
			_finish(r, {"error": CANT_RESOLVE})
		else:
			_send_to(r, found)


# _count counts the time since the layer looked at r last, or since r was
# made, as r's, and as the time of the connection that it tries, but no more
# than FRAME_MSEC of it: both end later by the rest.
static func _count(r: Request) -> void:
	var now := Time.get_ticks_msec()
	var rest := now - r._counted - FRAME_MSEC
	r._counted = now
	if rest <= 0:
		return
	r._deadline += rest
	if r._try_until > 0:
		r._try_until += rest


func _exit_tree() -> void:
	cancel_all()


func _notification(what: int) -> void:
	if what != NOTIFICATION_PREDELETE:
		return
	# Godot asks that a thread be waited for before it is freed, and a
	# lookup cannot be stopped: the layer waits for those that have ended,
	# and leaves the others to a Reaper of the tree's root, or, where the
	# root has left the tree, as it has when the editor quits, or does not
	# take the Reaper, waits for them too.
	var left: Array = _lookups.duplicate()
	_lookups.clear()
	for r in _requests:
		if r._lookup != null:
			left.append(r._lookup)
			r._lookup = null
	var alive := []
	for lookup in left:
		if lookup.is_alive():
			alive.append(lookup)
		else:
			lookup.wait_to_finish()
	if alive.is_empty():
		return
	var tree := Engine.get_main_loop() as SceneTree
	var root: Node = tree.root if tree != null else null
	if root != null and root.is_inside_tree():
		var reaper := Reaper.new()
		reaper.lookups = alive
		root.add_child(reaper)
		if reaper.get_parent() == root:
			return
		reaper.lookups = []
		reaper.free()
	for lookup in alive:
		lookup.wait_to_finish()


## Returns the addresses that a request over plain HTTP to a host of
## addresses, those that its name resolves to or the address that it is,
## connects to, in the order that it tries them, each once, until one takes
## the connection, and how it goes to the first: {"addresses": them, or []
## for none, "plain": plain_of the first, or "" for none}. They are the
## private addresses of them, and then, if insecure_allowed is set, the
## others, each in the order of ordered, so that a host of a local network
## is reached at a private address where one takes the connection, and at
## another that the developer allowed where none does. HTTPS connects to all
## of them, in the order of ordered.
static func plain_targets(addresses: Array, insecure_allowed: bool) -> Dictionary:
	var near := []
	var others := []
	for a in addresses:
		if Addresses.is_private(String(a)):
			near.append(String(a))
		else:
			others.append(String(a))
	var out := ordered(near)
	if insecure_allowed:
		out.append_array(ordered(others))
	if out.is_empty():
		return {"addresses": [], "plain": ""}
	return {"addresses": out, "plain": plain_of(out[0])}


## Returns how a request over plain HTTP to address goes: PLAIN_PRIVATE to a
## private address, and PLAIN_ALLOWED to another, which the developer allowed.
static func plain_of(address: String) -> String:
	return PLAIN_PRIVATE if Addresses.is_private(address) else PLAIN_ALLOWED


## Returns addresses in the order that a request tries them, each once: IPv4
## addresses first, then IPv6 ones, then link-local ones, an IPv4 one of
## 169.254.0.0/16, which a host gives itself when no DHCP server answers it,
## before an IPv6 one of fe80::/10, which the resolver gives without the zone
## that reaches it.
static func ordered(addresses: Array) -> Array:
	var out := []
	for rank in range(4):
		for a in addresses:
			if _rank(String(a)) == rank and not String(a) in out:
				out.append(String(a))
	return out


# _rank returns the place of address in the order of ordered: 0 for an IPv4
# address that is not link-local, 1 for an IPv6 one, 2 for a link-local IPv4
# one, and 3 for a link-local IPv6 one.
static func _rank(address: String) -> int:
	var v4 := Addresses.ipv4(address)
	if not v4.is_empty():
		return 2 if v4[0] == 169 and v4[1] == 254 else 0
	return 3 if Addresses.is_link_local6(address) else 1


# _send_to sends r to the addresses of addresses, those of its host: over
# HTTPS to all of them, in order (ordered), and over plain HTTP to those that
# plain_targets gives, finishing it with INSECURE if there are none.
func _send_to(r: Request, addresses: Array) -> void:
	if r._scheme == "https":
		r._candidates = ordered(addresses)
	else:
		var picked := plain_targets(addresses, r._insecure_allowed)
		if picked.addresses.is_empty():
			_finish(r, {"error": INSECURE})
			return
		r._candidates = picked.addresses
	_send_next(r)


# _send_next sends r to the first of the addresses that it has not tried,
# with its host in the Host header. While another is left to try, the
# address has attempt_seconds to take the connection, or, where it is tried
# once more (_slow), its share of the time that is left, and the last has
# all of it.
func _send_next(r: Request) -> void:
	var pick: String = r._candidates.pop_front()
	r._address = pick
	if r._scheme == "http":
		r._plain = plain_of(pick)
	var now := Time.get_ticks_msec()
	if r._candidates.is_empty():
		r._try_until = 0
	elif pick in r._slow:
		r._try_until = now + int(maxi(0, r._deadline - now) / float(r._candidates.size() + 1))
	else:
		r._try_until = now + int(attempt_seconds * 1000.0)
	var target := "[%s]" % Addresses.ipv6_full(pick) if pick.find(":") >= 0 else pick
	var headers := r._headers.duplicate()
	headers.append(_host_header(r))
	_send(r, "%s://%s:%d%s" % [r._scheme, target, r._port, r._path], headers)


# _host_header returns the Host header of r: its host as its URL writes it,
# an IPv6 address in brackets, with its port, unless the port is the
# scheme's own.
static func _host_header(r: Request) -> String:
	var host := "[%s]" % r._host if r._host.find(":") >= 0 else r._host
	var own := 443 if r._scheme == "https" else 80
	return "Host: " + (host if r._port == own else "%s:%d" % [host, r._port])


# _send sends r to url, with the headers, through an HTTPRequest of its own,
# which follows no redirect, and over HTTPS validates the certificate for
# r's host.
func _send(r: Request, url: String, headers: PackedStringArray) -> void:
	var node := HTTPRequest.new()
	node.use_threads = false
	node.max_redirects = 0
	node.accept_gzip = false
	node.body_size_limit = r._body_limit
	node.download_chunk_size = READ_CHUNK
	if r._scheme == "https":
		node.set_tls_options(TLSOptions.client(trusted_chain, r._host))
	r._node = node
	add_child(node)
	node.request_completed.connect(_completed.bind(r))
	var err := node.request(url, headers, HTTPClient.METHOD_GET)
	# A connection that fails at once is answered with RESULT_CANT_CONNECT
	# too, in a later frame, which _completed takes.
	if err != OK and err != ERR_CANT_CONNECT:
		_finish(r, {"error": FAILED, "code": err})


func _completed(result: int, status: int, headers: PackedStringArray, body: PackedByteArray, r: Request) -> void:
	if r.done:
		return
	if result == HTTPRequest.RESULT_CANT_CONNECT and not r._candidates.is_empty():
		# No byte of the request has gone, so the next address of the host is
		# a connection tried, not the request again (AC2).
		r._node.queue_free()
		r._node = null
		_send_next(r)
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


# _finish finishes r with response: it stops r's connection, leaves its
# lookup, which cannot be stopped, for the layer to wait for, and emits its
# finished in a later frame, so that whoever started it has connected to it,
# through r itself, which whoever awaits it holds: a layer freed in the tree
# cancels its requests as it leaves the tree, and a call deferred to the
# layer would then be dropped with it.
func _finish(r: Request, response: Dictionary) -> void:
	if r.done:
		return
	r.done = true
	r.response = response
	_requests.erase(r)
	r._candidates = []
	if r._lookup != null:
		_lookups.append(r._lookup)
		r._lookup = null
	if is_instance_valid(r._node):
		r._node.cancel_request()
		r._node.queue_free()
	r._node = null
	r._emit.call_deferred()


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
