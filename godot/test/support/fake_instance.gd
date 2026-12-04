extends Node

# A test's Storycreep instance: an HTTP/1.1 server on 127.0.0.1, or another
# loopback address, over plain HTTP or HTTPS, which answers each request of a route with the API contract
# fixture that the route names (schema/api/v1/fixtures, PRD FR-API-02), or
# with an answer of the test's own, and records each request, with its
# headers. A request of no route is recorded among the unexpected ones, and
# answered with 418. A route may hang, never answering, as an instance that
# is slow to, and over HTTPS, each connection's handshake may wait, as over a
# slow link. Every instance answers GET /version with the fixture of a
# server that reads version 1 of the published format alone, which a pull
# negotiates with, unless the test gives it another answer.

# FIXTURES is the directory of the API's contract fixtures, outside the
# addon's project.
const FIXTURES := "../schema/api/v1/fixtures"

# HANG is the answer of a route that never answers.
const HANG := "hang"

# The port that the instance listens on, once it does.
var port := 0
# The requests that it was made, each {"method", "path", "headers"}, by
# their lowercase names, in order, and those of no route.
var requests: Array = []
var unexpected: Array = []
# The answers, by "METHOD path": the name of a fixture, HANG, or a
# Dictionary of "status", "headers", and "body", a String, or bytes, as a
# zip of an export.
var routes := {}
# How long, in seconds, the TLS handshake of each connection waits to start
# once the instance takes the connection.
var handshake_delay := 0.0

var _server := TCPServer.new()
var _tls: TLSOptions = null
var _address := "127.0.0.1"
var _peers: Array = []


func _init() -> void:
	serve("get-version")


# serve_version answers GET /version with the build of a server that reads
# the versions low to high of the published format, as the fixture
# get-version describes one.
func serve_version(low: int, high: int) -> void:
	var f := fixture("get-version")
	f.response.body.published_schema = {"min": low, "max": high}
	routes["GET /version"] = {"status": 200, "headers": f.response.headers, "body": JSON.stringify(f.response.body)}


# fixture returns the contract fixture of the file name, without its .json.
static func fixture(name: String) -> Dictionary:
	var path := ProjectSettings.globalize_path("res://").path_join(FIXTURES).path_join(name + ".json")
	var data = JSON.parse_string(FileAccess.get_file_as_string(path.simplify_path()))
	return data if typeof(data) == TYPE_DICTIONARY else {}


# certificate returns a key and a self-signed certificate for the host
# common_name, as {"key", "certificate"}.
static func certificate(common_name: String) -> Dictionary:
	var crypto := Crypto.new()
	var key := crypto.generate_rsa(2048)
	var cert := crypto.generate_self_signed_certificate(key, "CN=%s,O=Storycreep tests,C=CZ" % common_name,
			"20250101000000", "20450101000000")
	return {"key": key, "certificate": cert}


# listen starts the instance, over HTTPS with the key and the certificate of
# tls, as certificate returns them, or over plain HTTP without, on address,
# and returns its port, or 0 if it could not listen.
func listen(tls: Dictionary = {}, address: String = "127.0.0.1") -> int:
	if not tls.is_empty():
		_tls = TLSOptions.server(tls.key, tls.certificate)
	_address = address
	if _server.listen(0, address) != OK:
		return 0
	port = _server.get_local_port()
	return port


# url returns the instance's URL, as its people open it, on its address.
func url() -> String:
	var host := "[%s]" % _address if _address.find(":") >= 0 else _address
	return "%s://%s:%d" % ["https" if _tls != null else "http", host, port]


# serve answers each request of the route of fixture's request with
# fixture's answer, as fixture returns a fixture.
func serve(name: String) -> void:
	var f := fixture(name)
	routes["%s %s" % [f.request.method, f.request.path]] = name


# authorizations returns the Authorization headers of the requests, in
# order.
func authorizations() -> Array:
	var out := []
	for r in requests + unexpected:
		out.append(r.headers.get("authorization", ""))
	return out


func _process(_delta: float) -> void:
	while _server.is_listening() and _server.is_connection_available():
		var tcp := _server.take_connection()
		_peers.append({"tcp": tcp, "stream": tcp, "buffer": PackedByteArray(), "answered": false,
			"until": Time.get_ticks_msec() + 10000,
			"handshake_at": Time.get_ticks_msec() + int(handshake_delay * 1000.0)})
	for peer in _peers.duplicate():
		if _tls != null and not (peer.stream is StreamPeerTLS):
			peer.tcp.poll()
			if Time.get_ticks_msec() < peer.handshake_at:
				continue
			var stream := StreamPeerTLS.new()
			if stream.accept_stream(peer.tcp, _tls) != OK:
				_drop(peer)
				continue
			peer.stream = stream
		_poll(peer)


func _exit_tree() -> void:
	for peer in _peers:
		peer.tcp.disconnect_from_host()
	_peers.clear()
	_server.stop()


func _poll(peer: Dictionary) -> void:
	var stream: StreamPeer = peer.stream
	peer.tcp.poll()
	if stream is StreamPeerTLS:
		stream.poll()
		if stream.get_status() == StreamPeerTLS.STATUS_HANDSHAKING:
			return
		if stream.get_status() != StreamPeerTLS.STATUS_CONNECTED:
			_drop(peer)
			return
	elif peer.tcp.get_status() != StreamPeerTCP.STATUS_CONNECTED:
		_drop(peer)
		return
	if Time.get_ticks_msec() > peer.until:
		_drop(peer)
		return
	if peer.answered:
		return
	var available := stream.get_available_bytes()
	if available > 0:
		var got: Array = stream.get_partial_data(available)
		if got[0] == OK:
			peer.buffer.append_array(got[1])
	var text: String = peer.buffer.get_string_from_utf8()
	var end := text.find("\r\n\r\n")
	if end < 0:
		return
	var lines := text.substr(0, end).split("\r\n")
	var first := lines[0].split(" ")
	var headers := {}
	for i in range(1, lines.size()):
		var colon := lines[i].find(":")
		if colon > 0:
			headers[lines[i].substr(0, colon).strip_edges().to_lower()] = lines[i].substr(colon + 1).strip_edges()
	var request := {"method": first[0], "path": first[1] if first.size() > 1 else "", "headers": headers}
	var route = routes.get("%s %s" % [request.method, request.path])
	if route == null:
		unexpected.append(request)
		_answer(peer, 418, {"Content-Type": "text/plain"}, "No route of the test's instance.")
		return
	requests.append(request)
	if typeof(route) == TYPE_STRING and route == HANG:
		peer.answered = true
		return
	if typeof(route) == TYPE_STRING:
		var f := fixture(route)
		_answer(peer, int(f.response.status), f.response.headers, JSON.stringify(f.response.body))
	else:
		_answer(peer, int(route.status), route.get("headers", {}), route.get("body", ""))


func _answer(peer: Dictionary, status: int, headers: Dictionary, body) -> void:
	var bytes: PackedByteArray = body if typeof(body) == TYPE_PACKED_BYTE_ARRAY else String(body).to_utf8_buffer()
	var head := "HTTP/1.1 %d Answer\r\n" % status
	for name in headers:
		head += "%s: %s\r\n" % [name, headers[name]]
	head += "Content-Length: %d\r\nConnection: close\r\n\r\n" % bytes.size()
	var out := head.to_utf8_buffer()
	out.append_array(bytes)
	peer.stream.put_data(out)
	peer.answered = true


func _drop(peer: Dictionary) -> void:
	if peer.stream is StreamPeerTLS:
		peer.stream.disconnect_from_stream()
	peer.tcp.disconnect_from_host()
	_peers.erase(peer)
