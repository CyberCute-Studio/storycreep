extends GutTest

# The dock's connection to a Storycreep instance (PRD FR-GODOT-01,
# NFR-SEC-18): its test of the connection against test instances that serve
# the API's contract fixtures, over plain HTTP to a private address and over
# HTTPS with a certificate that it validates; what it shows of a token that
# is missing or refused, without trying again; the token of each connection,
# which no other connection's request carries; and the files of the project,
# which never hold a token. CI runs these tests on every operating system
# that the addon supports (CI's godot-platforms job, TestCIGodotPlatforms).

const Dock := preload("res://addons/storycreep/editor/dock.gd")
const Messages := preload("res://addons/storycreep/editor/i18n/messages.gd")
const ConnectionSettings := preload("res://addons/storycreep/editor/connection/connection_settings.gd")
const DeveloperSettings := preload("res://addons/storycreep/editor/connection/developer_settings.gd")
const Http := preload("res://addons/storycreep/editor/connection/http.gd")
const Timestamps := preload("res://addons/storycreep/editor/timestamps.gd")
const FakeInstance := preload("res://test/support/fake_instance.gd")
const FakeEditorSettings := preload("res://test/support/fake_editor_settings.gd")

const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const OTHER_PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWQ"
const WORKSPACE := "ws_01HQ8Z1A3B5C7D9EFGHJKMNPQR"
# FILE is the dock's connection settings in most tests, beside the one of a
# game's project, which the test of AC1 writes.
const FILE := "res://storycreep/connection.test.json"

var _messages
var _editor
var _settings
# The tokens of a test, which each test makes anew, at random, so that no file
# of the project, the tests' own among them, holds one.
var _mine := ""
var _others := ""
var _shared := ""
# The bytes of the game's project's own connection settings, as a test found
# them, or null for none, which after_each puts back as they were.
var _project_file = null


# _token returns a token of 32 random bytes, as the server makes one.
static func _random_token() -> String:
	var b64 := Marshalls.raw_to_base64(Crypto.new().generate_random_bytes(32))
	return "scp_" + b64.replace("+", "-").replace("/", "_").trim_suffix("=")


func before_each():
	_mine = _random_token()
	_others = _random_token()
	_shared = _random_token()
	_messages = Messages.new("en")
	_editor = FakeEditorSettings.new()
	_settings = DeveloperSettings.new(_editor)
	_project_file = null
	if FileAccess.file_exists(ConnectionSettings.PATH):
		_project_file = FileAccess.get_file_as_bytes(ConnectionSettings.PATH)


func after_each():
	if FileAccess.file_exists(FILE):
		DirAccess.remove_absolute(FILE)
	if _project_file == null:
		if FileAccess.file_exists(ConnectionSettings.PATH):
			DirAccess.remove_absolute(ConnectionSettings.PATH)
	elif not FileAccess.file_exists(ConnectionSettings.PATH) \
			or FileAccess.get_file_as_bytes(ConnectionSettings.PATH) != _project_file:
		var f := FileAccess.open(ConnectionSettings.PATH, FileAccess.WRITE)
		f.store_buffer(_project_file)
		f.close()
	if DirAccess.dir_exists_absolute("res://storycreep") and DirAccess.get_files_at("res://storycreep").is_empty():
		DirAccess.remove_absolute("res://storycreep")
	assert_eq(_messages.problems.size(), 0, str(_messages.problems))


# _instance returns a test instance, over HTTPS with the key and certificate
# of tls, or plain HTTP without, which answers whoami, the project, and its
# workspace with the fixtures of a token of the whole workspace.
func _instance(tls: Dictionary = {}) -> Node:
	var instance := FakeInstance.new()
	add_child_autofree(instance)
	assert_ne(instance.listen(tls), 0, "the instance listens")
	for name in ["whoami-workspace-token", "get-project", "get-workspace"]:
		instance.serve(name)
	return instance


# _dock returns the dock, with the developer's settings of the test, whose
# HTTPS trusts the certificate trusted, if any, and its connection settings
# in the file path.
func _dock(trusted: X509Certificate = null, path: String = FILE) -> Control:
	var dock := Dock.new()
	add_child_autofree(dock)
	dock.setup({"major": 4, "minor": 4, "patch": 0, "status": "stable"}, _messages, _settings, path)
	dock.http().trusted_chain = trusted
	dock.http().timeout_seconds = 10.0
	return dock


# _test runs the dock's test of the connection to url and project, with
# token kept for the project if it is not "", and returns what it shows
# once it finishes.
func _test(dock: Control, url: String, project: String = PROJECT) -> String:
	var tab = dock.connection()
	tab.set_fields(url, project)
	var check = tab.test_connection()
	assert_not_null(check, "the test starts")
	if check == null:
		return tab.result_text()
	if not check.done:
		await wait_for_signal(check.finished, 15, "the test finishes")
	await wait_process_frames(1)
	return tab.result_text()


func _keep_token(url: String, project: String, token: String) -> void:
	assert_true(_settings.set_token(ConnectionSettings.instance_of(url).origin, project, token))


# _connected returns what the dock shows of a test that connected with the
# fixtures of a token of the whole workspace.
func _connected() -> String:
	return ("Connected to the project The Lighthouse Keeper in the workspace Harbour Games, as Tomáš Novák, with " +
		"the token Godot on the laptop, which holds snapshot:read.")


# _forgive_tls_errors marks the errors that Godot printed of a TLS handshake
# that failed as expected, in a release of GUT that tracks the engine's
# errors (9.5 and newer), which fails a test of an error that it does not
# expect.
func _forgive_tls_errors() -> void:
	_forgive_engine_errors(["tls", "handshake", "ssl", "x509"])


# _forgive_engine_errors marks the engine's errors of the test that hold one
# of words, in lowercase, or every one for none, as expected, as
# _forgive_tls_errors does.
func _forgive_engine_errors(words: Array) -> void:
	if not has_method("get_errors"):
		return
	for e in call("get_errors"):
		var text := str(e.to_s() if e.has_method("to_s") else e).to_lower()
		var named := words.is_empty()
		for w in words:
			named = named or text.find(w) >= 0
		if e.has_method("is_engine_error") and e.is_engine_error() and named:
			e.handled = true


# Verifies: FR-GODOT-01/AC3, FR-GODOT-01/AC4, NFR-SEC-18
func test_plain_http_to_a_private_address_connects_with_a_warning():
	var instance := _instance()
	var dock := _dock()
	_keep_token(instance.url(), PROJECT, _mine)
	assert_eq(await _test(dock, instance.url()), _connected())
	assert_eq(dock.connection().warning_text(), ("The connection to 127.0.0.1 is plain HTTP, which is not " +
		"encrypted: anyone on its network can read the token. Plain HTTP suits a local network only."))
	assert_false(dock.connection().insecure_shown(), "a private address needs no opt-in")
	assert_eq(instance.requests.size(), 3)
	assert_eq(instance.unexpected.size(), 0)
	assert_eq(instance.authorizations(), ["Bearer " + _mine, "Bearer " + _mine, "Bearer " + _mine])
	assert_eq(instance.requests[0].path, "/api/v1/auth/whoami")
	assert_eq(instance.requests[1].path, "/api/v1/projects/" + PROJECT)
	assert_eq(instance.requests[2].path, "/api/v1/workspaces/" + WORKSPACE)
	assert_eq(instance.requests[0].headers.get("host"), "127.0.0.1:%d" % instance.port)
	assert_true(String(instance.requests[0].headers.get("user-agent")).begins_with("Storycreep-Godot/"))
	assert_true(OS.get_name() in ["Windows", "macOS", "Linux"], OS.get_name())


# The addon resolves a host name itself, checks that its addresses are
# private, and connects to one of them, with the host in the Host header.
#
# Verifies: FR-GODOT-01/AC3, NFR-SEC-18
func test_plain_http_to_a_host_name_connects_to_its_private_address():
	var instance := _instance()
	var dock := _dock()
	var url := "http://localhost:%d" % instance.port
	_keep_token(url, PROJECT, _mine)
	assert_eq(await _test(dock, url), _connected())
	assert_ne(dock.connection().warning_text(), "")
	assert_eq(instance.requests.size(), 3)
	assert_eq(instance.requests[0].headers.get("host"), "localhost:%d" % instance.port)


# Godot's HTTP client refuses ::1 as a host, so the layer connects to it
# written whole, with [::1] in the Host header.
#
# Verifies: FR-GODOT-01/AC3, NFR-SEC-18
func test_plain_http_to_the_ipv6_loopback_address_connects():
	var instance := FakeInstance.new()
	add_child_autofree(instance)
	if instance.listen({}, "::1") == 0:
		_forgive_engine_errors([])
		pending("This machine has no IPv6 loopback address.")
		return
	for name in ["whoami-workspace-token", "get-project", "get-workspace"]:
		instance.serve(name)
	var dock := _dock()
	_keep_token(instance.url(), PROJECT, _mine)
	assert_eq(await _test(dock, instance.url()), _connected())
	assert_eq(instance.requests.size(), 3)
	assert_eq(instance.requests[0].headers.get("host"), "[::1]:%d" % instance.port)


# A host of a local network that has a global IPv6 address too, as many
# have, is reached at its private addresses alone without the opt-in, and a
# host without one needs it; with the opt-in, its other addresses are tried
# after the private ones. The addresses are tried IPv4 first, then IPv6,
# and link-local ones last: one of 169.254.0.0/16, which a host gives itself
# when no DHCP server answers it, and then one of fe80::/10, which the
# resolver gives without the zone that reaches it.
#
# Verifies: FR-GODOT-01/AC3, NFR-SEC-18
func test_plain_http_goes_to_the_private_addresses_of_the_host():
	var cases := [
		[["2a02:8070:1::20", "192.168.1.20"], false, [["192.168.1.20"], "private"]],
		[["2a02:8070:1::20", "fd00::20"], false, [["fd00::20"], "private"]],
		[["203.0.113.10", "10.0.0.5"], true, [["10.0.0.5", "203.0.113.10"], "private"]],
		[["2a02:8070:1::20", "203.0.113.10", "fd00::20"], true,
			[["fd00::20", "203.0.113.10", "2a02:8070:1::20"], "private"]],
		[["203.0.113.10", "2a02:8070:1::20"], false, [[], ""]],
		[["2a02:8070:1::20", "203.0.113.10"], true, [["203.0.113.10", "2a02:8070:1::20"], "allowed"]],
		[[], true, [[], ""]],
		[["0:0:0:0:0:0:0:1", "127.0.0.1"], false, [["127.0.0.1", "0:0:0:0:0:0:0:1"], "private"]],
		[["fe80::20", "fd00::20"], false, [["fd00::20", "fe80::20"], "private"]],
		[["fe80::20", "169.254.1.20", "fd00::20", "192.168.1.20"], false,
			[["192.168.1.20", "fd00::20", "169.254.1.20", "fe80::20"], "private"]],
		[["fe80::20", "2a02:8070:1::20"], false, [["fe80::20"], "private"]],
		[["192.168.1.20", "192.168.1.20"], false, [["192.168.1.20"], "private"]],
	]
	for c in cases:
		var got: Dictionary = Http.plain_targets(c[0], c[1])
		assert_eq([got.addresses, got.plain], c[2], str(c))
	assert_eq([Http.plain_of("10.0.0.5"), Http.plain_of("203.0.113.10")], ["private", "allowed"])


# _refusal_is_lost reports whether Godot on this machine reports a
# connection that an address refuses as a lost connection, or over HTTPS as
# a failed handshake, as it does on CI's macos-latest runner, and not as one
# that it could not make, or by no answer in time: the layer then cannot
# tell that no byte of a request went, and tries no other address, so the
# tests of a host's next address are pending there.
func _refusal_is_lost() -> bool:
	var server := TCPServer.new()
	if server.listen(0, "127.0.0.1") != OK:
		return false
	var port := server.get_local_port()
	server.stop()
	var http := Http.new()
	add_child_autofree(http)
	http.timeout_seconds = 2.0
	var r = http.fetch("http://127.0.0.1:%d/api/v1/auth/whoami" % port, PackedStringArray())
	if not r.done:
		await wait_for_signal(r.finished, 5, "the refused request finishes")
	return String(r.response.get("error", "")) in ["connection_lost", "tls"]


# A host name whose first address takes no connection, as localhost on a
# machine whose instance listens on ::1 alone, is reached at its next one,
# with the request made once: at once where the first refuses it, and once
# the first has had its time where Godot sees no refusal, as on Windows.
#
# Verifies: FR-GODOT-01/AC2, FR-GODOT-01/AC3
func test_plain_http_to_a_host_name_tries_its_next_address():
	var found := Array(IP.resolve_hostname_addresses("localhost", IP.TYPE_ANY))
	var instance := FakeInstance.new()
	add_child_autofree(instance)
	if not ("127.0.0.1" in found and "0:0:0:0:0:0:0:1" in found) or instance.listen({}, "::1") == 0:
		_forgive_engine_errors([])
		pending("localhost is not both 127.0.0.1 and ::1 on this machine.")
		return
	if await _refusal_is_lost():
		pending("Godot on this machine reports a refused connection as a lost one.")
		return
	instance.serve("whoami-workspace-token")
	var dock := _dock()
	dock.http().attempt_seconds = 1.0
	var r = dock.http().fetch("http://localhost:%d/api/v1/auth/whoami" % instance.port, PackedStringArray())
	await wait_for_signal(r.finished, 10, "the request finishes")
	assert_eq([r.response.error, r.response.get("status"), r.response.get("address")], ["", 200, "0:0:0:0:0:0:0:1"],
			str(r.response))
	assert_eq(instance.requests.size(), 1)
	assert_eq(instance.requests[0].headers.get("host"), "localhost:%d" % instance.port)


# A host name whose first address takes the connection only after its time,
# as over a slow link, whose TLS handshake takes long, is tried there once
# more after its next address, which takes none, with the time that is then
# left, and the request is made once.
#
# Verifies: FR-GODOT-01/AC2, FR-GODOT-01/AC3
func test_an_address_slower_than_its_time_is_tried_once_more():
	var found := Array(IP.resolve_hostname_addresses("localhost", IP.TYPE_ANY))
	if not ("127.0.0.1" in found and "0:0:0:0:0:0:0:1" in found):
		pending("localhost is not both 127.0.0.1 and ::1 on this machine.")
		return
	if await _refusal_is_lost():
		pending("Godot on this machine reports a refused connection as a lost one.")
		return
	var tls := FakeInstance.certificate("localhost")
	var instance := FakeInstance.new()
	add_child_autofree(instance)
	instance.handshake_delay = 1.5
	assert_ne(instance.listen(tls), 0, "the instance listens")
	instance.serve("whoami-workspace-token")
	var dock := _dock(tls.certificate)
	dock.http().attempt_seconds = 1.0
	var r = dock.http().fetch("https://localhost:%d/api/v1/auth/whoami" % instance.port, PackedStringArray())
	await wait_for_signal(r.finished, 10, "the request finishes")
	assert_eq([r.response.error, r.response.get("status")], ["", 200], str(r.response))
	assert_eq(instance.requests.size(), 1)
	# The instance's handshake of the connection that the layer gave up on
	# fails.
	await wait_seconds(0.5)
	_forgive_tls_errors()


# A request's time is counted from its start: one that is made at the end of
# a long frame, as the editor's while it imports files, or GUT's first, in
# which it has loaded every script, is answered like any other, though the
# frame alone took longer than the request may. The two seconds of these
# tests' requests are eight frames at least, as a frame counts a quarter of a
# second at most (Http.FRAME_MSEC), however slow the machine is.
func test_a_request_made_in_a_long_frame_has_its_whole_time():
	var instance := _instance()
	var dock := _dock()
	dock.http().timeout_seconds = 2.0
	await wait_process_frames(1)
	OS.delay_msec(2500)
	var r = dock.http().fetch(instance.url() + "/api/v1/auth/whoami", PackedStringArray())
	await wait_for_signal(r.finished, 10, "the request finishes")
	assert_eq([r.response.error, r.response.get("status")], ["", 200], str(r.response))


# Nor does a long frame that a request was made before end it, as one in
# which the editor opens a project whose dock has asked for something as it
# came up: neither a request that has not gone yet, nor one under way.
func test_a_long_frame_ends_no_request():
	var instance := _instance()
	var dock := _dock()
	dock.http().timeout_seconds = 2.0
	var requests := [dock.http().fetch(instance.url() + "/api/v1/auth/whoami", PackedStringArray())]
	await wait_process_frames(2)
	requests.append(dock.http().fetch(instance.url() + "/api/v1/auth/whoami", PackedStringArray()))
	OS.delay_msec(2500)
	for r in requests:
		if not r.done:
			await wait_for_signal(r.finished, 10, "the request finishes")
		assert_eq([r.response.error, r.response.get("status")], ["", 200], str(r.response))


# An instance that takes the connection and never answers is waited for as
# long as a request may take, and the request then ends with a timeout, over
# plain HTTP with the address that it went to.
func test_a_request_that_gets_no_answer_in_its_time_times_out():
	var instance := _instance()
	instance.routes["GET /api/v1/auth/whoami"] = FakeInstance.HANG
	var dock := _dock()
	dock.http().timeout_seconds = 2.0
	var start := Time.get_ticks_msec()
	var r = dock.http().fetch(instance.url() + "/api/v1/auth/whoami", PackedStringArray())
	await wait_for_signal(r.finished, 10, "the request finishes")
	assert_eq(r.response, {"error": "timeout", "plain": "private", "address": "127.0.0.1"})
	assert_true(Time.get_ticks_msec() - start >= 2000, "the request has its whole time")
	assert_eq(instance.requests.size(), 1)


# A host whose lookup has not ended when the request's time is up, as where
# the machine's DNS server does not answer, is not found: it is not the
# instance that did not answer.
func test_a_lookup_that_does_not_end_in_time_finds_no_host():
	var http := Http.new()
	add_child_autofree(http)
	http.timeout_seconds = 0.3
	var r = http.fetch("http://localhost:9/api/v1/auth/whoami", PackedStringArray())
	assert_not_null(r._lookup, "the host is looked up")
	if r._lookup == null:
		return
	# The lookup of localhost ends at once, so the test puts one that does not
	# in its place, and leaves the layer to wait for the real one.
	http._lookups.append(r._lookup)
	var slow := Thread.new()
	assert_eq(slow.start(func(): OS.delay_msec(1000)), OK)
	r._lookup = slow
	await wait_for_signal(r.finished, 5, "the request finishes")
	assert_eq(r.response.error, "cant_resolve")
	await wait_until(func(): return http._lookups.is_empty(), 5, "the lookups are waited for")


# A request cancelled while its host is looked up finishes at once, and the
# next request of the layer is answered with its own host's addresses: the
# layer looks each host up on a thread of its own, which it waits for once
# the lookup ends.
#
# Verifies: FR-GODOT-01/AC5
func test_a_cancelled_lookup_answers_no_other_request():
	var instance := _instance()
	var dock := _dock()
	var http = dock.http()
	var cancelled = http.fetch("http://localhost:%d/api/v1/auth/whoami" % instance.port, PackedStringArray())
	cancelled.cancel()
	var next = http.fetch("http://localhost:%d/api/v1/auth/whoami" % instance.port, PackedStringArray())
	await wait_for_signal(next.finished, 10, "the next request finishes")
	assert_eq(cancelled.response.error, "cancelled")
	assert_eq([next.response.error, next.response.get("status")], ["", 200], str(next.response))
	assert_eq(instance.requests.size(), 1, "the cancelled request reaches no instance")
	await wait_until(func(): return http._lookups.is_empty(), 5, "the cancelled lookup is waited for")
	var left = http.fetch("http://localhost:%d/api/v1/auth/whoami" % instance.port, PackedStringArray())
	assert_false(left.done, "a lookup is left for the layer's end")


# A lookup cannot be stopped, so a layer that is freed, as disabling the
# plugin frees the dock's, leaves the lookups that have not ended to a node of
# the tree's root, which waits for each once it ends, and then frees itself:
# freeing the layer does not wait for a resolver that does not answer.
func test_a_freed_layer_does_not_wait_for_its_lookups():
	var http := Http.new()
	add_child(http)
	var slow := Thread.new()
	assert_eq(slow.start(func(): OS.delay_msec(1500)), OK)
	http._lookups.append(slow)
	var started := Time.get_ticks_msec()
	http.free()
	assert_lt(Time.get_ticks_msec() - started, 1000, "freeing the layer does not wait for the lookup")
	assert_true(slow.is_alive(), "the lookup has not ended")
	await wait_until(func(): return not slow.is_started(), 10, "the lookup is waited for once it ends")
	await wait_process_frames(2)
	var reapers := get_tree().root.get_children().filter(func(n): return n is Http.Reaper)
	assert_eq(reapers.size(), 0, "the node that waited for it is freed")


# A layer freed in the tree, as a dock freed with it is, cancels the requests
# that have not finished, each of which still emits its finished, so that
# whoever awaits one, as a test of the connection, is not left waiting.
func test_a_freed_layer_finishes_its_requests():
	var instance := _instance()
	instance.routes["GET /api/v1/auth/whoami"] = FakeInstance.HANG
	var http := Http.new()
	add_child(http)
	var r = http.fetch(instance.url() + "/api/v1/auth/whoami", PackedStringArray())
	var got := []
	r.finished.connect(func(response): got.append(response))
	await wait_until(func(): return instance.requests.size() == 1, 5, "the instance is asked")
	http.free()
	assert_true(r.done, "the request is cancelled")
	await wait_process_frames(2)
	assert_eq(got.size(), 1, "the request emits its finished")
	assert_eq(got[0].get("error") if got.size() == 1 else null, "cancelled")


# _cn_validates_addresses reports whether Godot's TLS validates a
# certificate for an IP address by its common name, as the certificates that
# Godot makes name a host, which it does before Godot 4.8. From 4.8, it reads
# an address in a certificate's subject alternative names alone, as a real
# certificate of an address holds it, and which Godot cannot write, so the
# tests of HTTPS reach their instances by the name localhost, but for the
# test of an address, which needs one.
static func _cn_validates_addresses() -> bool:
	var v := Engine.get_version_info()
	return int(v.major) == 4 and int(v.minor) < 8


# _by_name returns the URL of the HTTPS instance, by the name localhost.
static func _by_name(instance: Node) -> String:
	return "https://localhost:%d" % instance.port


# Verifies: FR-GODOT-01/AC3, FR-GODOT-01/AC4, NFR-SEC-18
func test_https_connects_with_a_certificate_that_it_validates():
	var tls := FakeInstance.certificate("localhost")
	var instance := _instance(tls)
	var dock := _dock(tls.certificate)
	_keep_token(_by_name(instance), PROJECT, _mine)
	assert_eq(await _test(dock, _by_name(instance)), _connected())
	assert_eq(dock.connection().warning_text(), "")
	assert_eq(instance.authorizations(), ["Bearer " + _mine, "Bearer " + _mine, "Bearer " + _mine])
	assert_false(dock.connection().insecure_shown(), "HTTPS needs no opt-in")


# Verifies: NFR-SEC-18
func test_https_refuses_a_certificate_that_it_does_not_trust():
	var tls := FakeInstance.certificate("localhost")
	var instance := _instance(tls)
	var dock := _dock(FakeInstance.certificate("localhost").certificate)
	_keep_token(_by_name(instance), PROJECT, _mine)
	assert_eq(await _test(dock, _by_name(instance)), ("The secure connection to localhost failed: its " +
		"certificate is not valid for localhost, has expired, or is not signed by an authority that Godot trusts."))
	assert_eq(instance.requests.size() + instance.unexpected.size(), 0, "no request reaches the instance")
	await wait_process_frames(5)
	_forgive_tls_errors()


# Verifies: NFR-SEC-18
func test_https_refuses_a_certificate_of_another_host():
	var tls := FakeInstance.certificate("storycreep.example.com")
	var instance := _instance(tls)
	var dock := _dock(tls.certificate)
	_keep_token(_by_name(instance), PROJECT, _mine)
	assert_string_starts_with(await _test(dock, _by_name(instance)), "The secure connection to localhost failed")
	assert_eq(instance.requests.size() + instance.unexpected.size(), 0, "no request reaches the instance")
	await wait_process_frames(5)
	_forgive_tls_errors()


# Godot's HTTP client refuses ::1 as a host over HTTPS too, so the layer
# connects to it written whole, and validates the certificate for ::1, as
# the URL writes it.
#
# Verifies: FR-GODOT-01/AC3, NFR-SEC-18
func test_https_to_the_ipv6_loopback_address_connects():
	if not _cn_validates_addresses():
		pending("Godot validates a certificate for an address by its subject alternative names alone, which a " +
			"certificate that Godot makes lacks.")
		return
	var tls := FakeInstance.certificate("::1")
	var instance := FakeInstance.new()
	add_child_autofree(instance)
	if instance.listen(tls, "::1") == 0:
		_forgive_engine_errors([])
		pending("This machine has no IPv6 loopback address.")
		return
	for name in ["whoami-workspace-token", "get-project", "get-workspace"]:
		instance.serve(name)
	var dock := _dock(tls.certificate)
	_keep_token(instance.url(), PROJECT, _mine)
	assert_eq(await _test(dock, instance.url()), _connected())
	assert_eq(instance.requests.size(), 3)
	assert_eq(instance.requests[0].headers.get("host"), "[::1]:%d" % instance.port)


# HTTPS to a host name connects to an address that the layer looked the name
# up to itself, as plain HTTP does, and validates the certificate for the
# name, not for the address, with the name in the Host header: a certificate
# of the address alone is refused.
#
# Verifies: FR-GODOT-01/AC3, NFR-SEC-18
func test_https_to_a_host_name_validates_the_certificate_for_the_name():
	var tls := FakeInstance.certificate("localhost")
	var instance := _instance(tls)
	var dock := _dock(tls.certificate)
	var url := "https://localhost:%d" % instance.port
	_keep_token(url, PROJECT, _mine)
	assert_eq(await _test(dock, url), _connected())
	assert_eq(instance.requests.size(), 3)
	assert_eq(instance.requests[0].headers.get("host"), "localhost:%d" % instance.port)

	var of_address := FakeInstance.certificate("127.0.0.1")
	var other := _instance(of_address)
	var refused := _dock(of_address.certificate)
	url = "https://localhost:%d" % other.port
	_keep_token(url, PROJECT, _mine)
	assert_string_starts_with(await _test(refused, url), "The secure connection to localhost failed")
	assert_eq(other.requests.size() + other.unexpected.size(), 0, "no request reaches the instance")
	await wait_process_frames(5)
	_forgive_tls_errors()


# Plain HTTP to an address that is not private is refused before the addon
# connects, unless the developer allows it for the instance.
#
# Verifies: NFR-SEC-18
func test_plain_http_to_another_address_needs_the_developers_opt_in():
	var dock := _dock()
	var url := "http://203.0.113.10:9"
	_keep_token(url, PROJECT, _mine)
	assert_eq(await _test(dock, url), ("203.0.113.10 is not on your local network, and plain HTTP would send the " +
		"token to it unencrypted, so the addon did not connect. Use the instance's https:// URL, or allow plain " +
		"HTTP to this instance above."))
	assert_true(dock.connection().insecure_shown(), "the opt-in is offered")
	var origin: String = ConnectionSettings.instance_of(url).origin
	assert_false(_settings.insecure_http_allowed(origin))
	_settings.set_insecure_http_allowed(origin, true)
	dock.http().timeout_seconds = 0.5
	var r = dock.http().fetch(url + "/api/v1/auth/whoami", PackedStringArray(), true)
	await wait_for_signal(r.finished, 5)
	assert_true(r.done)
	assert_eq(r.response.get("plain"), "allowed", "the request went, as plain HTTP that the developer allowed")
	assert_true(r.response.error in ["timeout", "cant_connect", "connection_lost"], str(r.response))


# A redirect is not followed, so that the token goes nowhere else.
#
# Verifies: NFR-SEC-18
func test_a_redirect_is_not_followed():
	var instance := _instance()
	instance.routes["GET /api/v1/auth/whoami"] = {"status": 302,
		"headers": {"Location": "http://203.0.113.10/api/v1/auth/whoami"}}
	var dock := _dock()
	_keep_token(instance.url(), PROJECT, _mine)
	assert_eq(await _test(dock, instance.url()), ("%s answered with a redirect to " +
		"http://203.0.113.10/api/v1/auth/whoami. Set the instance URL to the address that Storycreep is served at.")
		% instance.url())
	assert_eq(instance.requests.size(), 1)


# Verifies: FR-GODOT-01/AC2
func test_a_missing_token_shows_what_to_do_without_a_request():
	var instance := _instance()
	var dock := _dock()
	assert_eq(await _test(dock, instance.url()), ("No API token is saved for this project or this instance. Make " +
		"one in Storycreep, under Account, API tokens, with the scope snapshot:read, then paste it above and save it."))
	assert_eq(dock.connection().token_text(), "No token is saved for this project or this instance.")
	await wait_process_frames(30)
	assert_eq(instance.requests.size() + instance.unexpected.size(), 0, "no request is made without a token")


# Verifies: FR-GODOT-01/AC2
func test_a_refused_token_shows_what_to_do_and_is_not_tried_again():
	var instance := _instance()
	instance.serve("whoami-invalid-token")
	var dock := _dock()
	_keep_token(instance.url(), PROJECT, _mine)
	assert_eq(await _test(dock, instance.url()), ("The instance refused the token: it is mistyped, revoked, or " +
		"expired, or its owner left the workspace. Make a new token, then paste it above and save it."))
	await wait_seconds(1.0)
	assert_eq(instance.requests.size(), 1, "the refused request is not tried again")
	assert_true(dock.connection().test_enabled(), "the developer may test again once the token is fixed")


# Verifies: FR-GODOT-01/AC2
func test_the_other_refusals_show_what_to_do_once():
	var cases := {
		"whoami-insufficient-scope": ("The token lacks the scope snapshot:read. Make a token with snapshot:read, " +
			"or with project:read, which implies it."),
		"whoami-rate-limited": "The instance is limiting the requests of this token. Try again in 17 seconds.",
		"whoami-internal-error": ("The instance answered with an error (500): An internal error occurred. Its " +
			"log records the request as 019ad2c4-ae41-7d62-8f50-8b1c4d7e9fa0."),
		"get-project-not-found": ("There is no project %s that this token can read. Check the project ID, and " +
			"that the token is of the project's workspace, or narrowed to the project.") % PROJECT,
	}
	for name in cases:
		var instance := _instance()
		instance.serve(name)
		var dock := _dock()
		_keep_token(instance.url(), PROJECT, _mine)
		assert_eq(await _test(dock, instance.url()), cases[name], name)
		await wait_process_frames(10)
		assert_eq(instance.requests.size(), 2 if name == "get-project-not-found" else 1, name)


# A limit whose Retry-After is not a number of seconds, as a proxy's date,
# says to try again later, and an instance without whoami, older than the
# addon, that it is not of a version that the addon supports.
#
# Verifies: FR-GODOT-01/AC2
func test_a_limit_without_a_wait_and_an_older_instance_show_what_to_do():
	var limited: Dictionary = FakeInstance.fixture("whoami-rate-limited").response
	var cases := {
		"limited": {"status": 429,
			"headers": {"Content-Type": "application/json", "Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT"},
			"body": JSON.stringify(limited.body)},
		"older": {"status": 404, "headers": {"Content-Type": "application/json"},
			"body": JSON.stringify({"error": {"code": "not_found", "message": "The resource does not exist.",
				"request_id": "019ad2c4-ae41-7d62-8f50-8b1c4d7e9fa1"}})},
	}
	for name in cases:
		var instance := _instance()
		instance.routes["GET /api/v1/auth/whoami"] = cases[name]
		var dock := _dock()
		_keep_token(instance.url(), PROJECT, _mine)
		var want := "The instance is limiting the requests of this token. Try again later."
		if name == "older":
			want = ("The answer of %s is not one of the Storycreep API. Check the instance URL, and that the " +
				"instance is of a version that the addon supports.") % instance.url()
		assert_eq(await _test(dock, instance.url()), want, name)
		assert_eq(instance.requests.size(), 1, name)


# A connection.json written by hand, which names the instance and the
# project otherwise than the addon writes them, as with a / at the end of
# the URL and the ID in lowercase, is completed with the workspace's ID by a
# test, which saving the same connection then keeps.
func test_a_test_completes_a_file_written_by_hand_with_the_workspace():
	var instance := _instance()
	DirAccess.make_dir_recursive_absolute("res://storycreep")
	var f := FileAccess.open(FILE, FileAccess.WRITE)
	f.store_string(JSON.stringify({"instanceUrl": instance.url() + "/", "projectId": PROJECT.to_lower()}))
	f.close()
	_keep_token(instance.url(), PROJECT, _mine)
	var dock := _dock()
	assert_eq(await _test(dock, instance.url() + "/", PROJECT.to_lower()), _connected())
	var saved := ConnectionSettings.new()
	saved.read(FILE)
	assert_eq([saved.instance_url, saved.project_id, saved.workspace_id],
			[instance.url() + "/", PROJECT.to_lower(), WORKSPACE], "the test wrote the workspace's ID")
	dock.connection().save_connection()
	saved.read(FILE)
	assert_eq([saved.instance_url, saved.project_id, saved.workspace_id], [instance.url(), PROJECT, WORKSPACE],
			"saving the same connection keeps it")


# Verifies: FR-GODOT-01/AC2
func test_a_token_of_another_project_says_so_before_the_project_is_read():
	var instance := _instance()
	instance.serve("whoami-project-token")
	var dock := _dock()
	_keep_token(instance.url(), OTHER_PROJECT, _mine)
	assert_eq(await _test(dock, instance.url(), OTHER_PROJECT), ("The token is narrowed to another project, %s. " +
		"Save a token of the project %s, or of its whole workspace.") % [PROJECT, OTHER_PROJECT])
	assert_eq(instance.requests.size(), 1)


func test_a_token_of_the_project_connects_and_shows_its_expiry():
	var instance := _instance()
	instance.serve("whoami-project-token")
	var dock := _dock()
	_keep_token(instance.url(), PROJECT, _mine)
	assert_eq(await _test(dock, instance.url()), ("Connected to the project The Lighthouse Keeper in the " +
		"workspace Harbour Games, as Tomáš Novák, with the token Lighthouse build, which holds project:read. " +
		"The token expires on 2027-02-28 (UTC)."))


# The expiry is shown as its date in UTC, whatever offset the instance
# writes it with.
func test_a_tokens_expiry_is_its_date_in_utc():
	var cases := {
		"2027-02-28T00:00:00Z": "2027-02-28",
		"2027-02-28T23:30:00.25Z": "2027-02-28",
		"2027-03-01T00:30:00+01:00": "2027-02-28",
		"2027-02-28T23:30:00-01:00": "2027-03-01",
		"2028-02-29T12:00:00z": "2028-02-29",
		"2026-12-31T22:00:00-02:00": "2027-01-01",
		"2027-02-29T00:00:00Z": "",
		"2027-13-01T00:00:00Z": "",
		"2027-02-28T24:00:00Z": "",
		"2027-02-28T00:00:00+24:00": "",
		"2027-02-28": "",
		"2027-02-28T00:00:00": "",
		"tomorrow": "",
	}
	for text in cases:
		assert_eq(Timestamps.utc_date(text), cases[text], text)


# A guest of the workspace, whose grant reads the project with a token
# narrowed to it, does not read the workspace, which the test shows by its
# ID, as the project names it, and writes to the file.
func test_a_guest_connects_with_the_workspace_by_its_id():
	var instance := _instance()
	instance.serve("whoami-project-token")
	instance.serve("get-workspace-not-found")
	DirAccess.make_dir_recursive_absolute("res://storycreep")
	var f := FileAccess.open(FILE, FileAccess.WRITE)
	f.store_string(JSON.stringify({"instanceUrl": instance.url(), "projectId": PROJECT}))
	f.close()
	_keep_token(instance.url(), PROJECT, _mine)
	var dock := _dock()
	assert_eq(await _test(dock, instance.url()), ("Connected to the project The Lighthouse Keeper in the " +
		"workspace %s, as Tomáš Novák, with the token Lighthouse build, which holds project:read. The workspace " +
		"is shown by its ID, since your role in it does not let you read it. The token expires on 2027-02-28 (UTC).")
		% WORKSPACE)
	assert_eq(instance.requests.size(), 3)
	var saved := ConnectionSettings.new()
	saved.read(FILE)
	assert_eq(saved.workspace_id, WORKSPACE, "the test wrote the workspace's ID")


# An answer that is not of the API, as a token whose scopes are not a list,
# a token narrowed to what is not a project's ID, a project of another ID
# than the one asked for, a project whose workspace's ID is a path, or a
# workspace of another ID than the one asked for, is refused: no request
# goes on, to the path neither, and the file keeps no ID of it.
func test_answers_that_are_not_of_the_api_are_refused():
	var who: Dictionary = FakeInstance.fixture("whoami-workspace-token").response.body
	who.token.scopes = "snapshot:read"
	var narrowed: Dictionary = FakeInstance.fixture("whoami-project-token").response.body
	narrowed.token.project_id = "../projects/%s" % PROJECT
	var other: Dictionary = FakeInstance.fixture("get-project").response.body
	other.id = OTHER_PROJECT
	var project: Dictionary = FakeInstance.fixture("get-project").response.body
	project.workspace_id = "../projects/%s?x=" % OTHER_PROJECT
	var workspace: Dictionary = FakeInstance.fixture("get-workspace").response.body
	workspace.id = "ws_01HQ8Z1A3B5C7D9EFGHJKMNPQS"
	var cases := [
		["GET /api/v1/auth/whoami", who, 1],
		["GET /api/v1/auth/whoami", narrowed, 1],
		["GET /api/v1/projects/" + PROJECT, other, 2],
		["GET /api/v1/projects/" + PROJECT, project, 2],
		["GET /api/v1/workspaces/" + WORKSPACE, workspace, 3],
	]
	DirAccess.make_dir_recursive_absolute("res://storycreep")
	for c in cases:
		var instance := _instance()
		instance.routes[c[0]] = {"status": 200, "headers": {"Content-Type": "application/json"},
			"body": JSON.stringify(c[1])}
		var f := FileAccess.open(FILE, FileAccess.WRITE)
		f.store_string(JSON.stringify({"instanceUrl": instance.url(), "projectId": PROJECT}))
		f.close()
		_keep_token(instance.url(), PROJECT, _mine)
		var dock := _dock()
		assert_eq(await _test(dock, instance.url()), ("The answer of %s is not one of the Storycreep API. Check " +
			"the instance URL, and that the instance is of a version that the addon supports.") % instance.url(),
			str(c[1]))
		assert_eq(instance.requests.size(), c[2], str(c[1]))
		assert_eq(instance.unexpected.size(), 0, str(c[1]))
		var saved := ConnectionSettings.new()
		saved.read(FILE)
		assert_eq(saved.workspace_id, "", str(c[1]))


# IDs that an instance answers with in lowercase, as a proxy may write them,
# are read as the server writes them: a token narrowed to the project
# connects, and the test writes the workspace's ID to the file.
func test_ids_in_lowercase_are_read_as_the_server_writes_them():
	var instance := _instance()
	var who: Dictionary = FakeInstance.fixture("whoami-project-token").response.body
	who.token.project_id = PROJECT.to_lower()
	var project: Dictionary = FakeInstance.fixture("get-project").response.body
	project.id = PROJECT.to_lower()
	project.workspace_id = WORKSPACE.to_lower()
	for route in [["GET /api/v1/auth/whoami", who], ["GET /api/v1/projects/" + PROJECT, project]]:
		instance.routes[route[0]] = {"status": 200, "headers": {"Content-Type": "application/json"},
			"body": JSON.stringify(route[1])}
	DirAccess.make_dir_recursive_absolute("res://storycreep")
	var f := FileAccess.open(FILE, FileAccess.WRITE)
	f.store_string(JSON.stringify({"instanceUrl": instance.url(), "projectId": PROJECT}))
	f.close()
	_keep_token(instance.url(), PROJECT, _mine)
	var dock := _dock()
	assert_eq(await _test(dock, instance.url()), ("Connected to the project The Lighthouse Keeper in the " +
		"workspace Harbour Games, as Tomáš Novák, with the token Lighthouse build, which holds project:read. " +
		"The token expires on 2027-02-28 (UTC)."))
	assert_eq(instance.requests.size(), 3)
	var saved := ConnectionSettings.new()
	saved.read(FILE)
	assert_eq(saved.workspace_id, WORKSPACE, "the test wrote the workspace's ID")


# An error envelope without its message or its request's ID, as a proxy's
# may be, is shown without them.
func test_a_server_error_without_its_message_or_request_id_is_shown_whole():
	var cases := {
		"Bad gateway.": "The instance answered with an error (502): Bad gateway.",
		"": "The instance answered with an error (502).",
	}
	for message in cases:
		var instance := _instance()
		var envelope := {"code": "internal_error"}
		if message != "":
			envelope.message = message
		instance.routes["GET /api/v1/auth/whoami"] = {"status": 502,
			"headers": {"Content-Type": "application/json"}, "body": JSON.stringify({"error": envelope})}
		var dock := _dock()
		_keep_token(instance.url(), PROJECT, _mine)
		assert_eq(await _test(dock, instance.url()), cases[message], message)
		assert_eq(instance.requests.size(), 1, message)


# The requests ask for the instance's messages in the locale of the dock's,
# English or Czech, so that the message of an error that the dock shows is in
# the dock's language (PRD FR-I18N-03).
func test_the_requests_ask_for_the_messages_in_the_docks_locale():
	for locale in ["en", "cs"]:
		_messages = Messages.new(locale)
		var instance := _instance()
		var dock := _dock()
		_keep_token(instance.url(), PROJECT, _mine)
		await _test(dock, instance.url())
		assert_eq(instance.requests.size(), 3, locale)
		for r in instance.requests:
			assert_eq(r.headers.get("accept-language"), locale, r.path)
		# Each locale's messages, before the next pass replaces them, and
		# after_each sees only the last.
		assert_eq(_messages.problems.size(), 0, str(_messages.problems))


# A connection.json that is not JSON, or JSON that is not an object, is shown
# as such, with what to do.
func test_a_file_that_is_not_an_object_says_so():
	DirAccess.make_dir_recursive_absolute("res://storycreep")
	var cases := {
		"{": "%s is not a JSON object (" % FILE,
		"[1, 2]": ("%s holds JSON that is not an object. Fix it, or save the settings again to replace it."
			% FILE),
	}
	for text in cases:
		var f := FileAccess.open(FILE, FileAccess.WRITE)
		f.store_string(text)
		f.close()
		var dock := _dock()
		assert_string_starts_with(dock.connection().file_text(), cases[text], text)


# A connection.json that holds what looks like a token is shown as such,
# with what to do, whether or not it is JSON, and Save does not write over
# it, so that the developer, who is told to revoke the token, removes it.
#
# Verifies: FR-GODOT-01/AC1, NFR-SEC-18
func test_a_file_that_holds_a_token_is_not_written_over():
	DirAccess.make_dir_recursive_absolute("res://storycreep")
	for text in ['{"instanceUrl": "http://127.0.0.1:7777", "token": "%s",' % _others,
			'["%s"]' % _others, '{"instanceUrl": "http://127.0.0.1:7777", "token": "%s"}' % _others]:
		var f := FileAccess.open(FILE, FileAccess.WRITE)
		f.store_string(text)
		f.close()
		var dock := _dock()
		var tab = dock.connection()
		var shown := ("%s holds what looks like an API token. The file is committed with the game, so remove " +
			"the token from it, and revoke the token in Storycreep under Account, API tokens.") % FILE
		assert_eq(tab.file_text(), shown, text)
		tab.set_fields("http://127.0.0.1:7777", PROJECT)
		assert_eq(tab.save_connection(), shown, text)
		assert_eq(FileAccess.get_file_as_string(FILE), text, "the file is not written over")


# An answer of another status than 2xx without the API's error, as a
# proxy's page of 502 where the instance is down, is shown with its status,
# and what to check: the instance, for a status of 5xx.
#
# Verifies: FR-GODOT-01/AC2
func test_a_status_without_the_apis_error_is_shown_with_it():
	var cases := {
		502: ("%s answered with the status 502, without an error of the Storycreep API. The instance, or a proxy " +
			"in front of it, failed: check that the instance is running, and its log."),
		404: ("%s answered with the status 404, without an error of the Storycreep API. Check the instance URL, " +
			"and that the instance is of a version that the addon supports."),
	}
	for status in cases:
		var instance := _instance()
		instance.routes["GET /api/v1/auth/whoami"] = {"status": status,
			"headers": {"Content-Type": "text/html"}, "body": "<html><body>Bad Gateway</body></html>"}
		var dock := _dock()
		_keep_token(instance.url(), PROJECT, _mine)
		assert_eq(await _test(dock, instance.url()), cases[status] % instance.url(), str(status))
		assert_eq(instance.requests.size(), 1, str(status))


# The result of a test that failed is shown in the editor theme's error
# colour, and in the new one's once the theme changes.
func test_a_failed_result_follows_the_theme():
	var dock := _dock()
	var tab = dock.connection()
	var theme := Theme.new()
	theme.set_color("error_color", "Editor", Color.RED)
	tab.theme = theme
	tab.set_fields("ftp://storycreep.example.com", PROJECT)
	assert_null(tab.test_connection())
	await wait_process_frames(1)
	assert_eq(tab._result.get_theme_color("font_color"), Color.RED)
	var other := Theme.new()
	other.set_color("error_color", "Editor", Color.BLUE)
	tab.theme = other
	await wait_process_frames(1)
	assert_eq(tab._result.get_theme_color("font_color"), Color.BLUE, "the result follows the new theme")


# Verifies: FR-GODOT-01/AC5
func test_each_connection_sends_its_own_token_to_its_own_instance():
	var first := _instance()
	var second := _instance()
	var dock := _dock()
	_keep_token(first.url(), PROJECT, _mine)
	_keep_token(second.url(), PROJECT, _others)
	_keep_token(second.url(), "", _shared)
	assert_eq(await _test(dock, first.url()), _connected())
	assert_eq(await _test(dock, second.url()), _connected())
	assert_eq(first.authorizations(), ["Bearer " + _mine, "Bearer " + _mine, "Bearer " + _mine])
	assert_eq(second.authorizations(), ["Bearer " + _others, "Bearer " + _others, "Bearer " + _others])
	# Another project of the second instance has no token of its own, and is
	# read with the instance's.
	var other: Dictionary = FakeInstance.fixture("get-project").response.body
	other.id = OTHER_PROJECT
	second.routes["GET /api/v1/projects/" + OTHER_PROJECT] = {"status": 200,
		"headers": {"Content-Type": "application/json"}, "body": JSON.stringify(other)}
	assert_eq(await _test(dock, second.url(), OTHER_PROJECT), _connected())
	assert_eq(second.authorizations().slice(3), ["Bearer " + _shared, "Bearer " + _shared,
		"Bearer " + _shared])
	assert_false(("Bearer " + _others) in first.authorizations())
	assert_false(("Bearer " + _mine) in second.authorizations())


# Switching the dock to another connection while a test is running cancels
# the test, whose late answer then shows nothing, and the next test carries
# the new connection's token alone.
#
# Verifies: FR-GODOT-01/AC5
func test_switching_connections_cancels_the_running_test():
	var slow := _instance()
	slow.routes["GET /api/v1/auth/whoami"] = FakeInstance.HANG
	var other := _instance()
	var dock := _dock()
	_keep_token(slow.url(), PROJECT, _mine)
	_keep_token(other.url(), PROJECT, _others)
	var tab = dock.connection()
	tab.set_fields(slow.url(), PROJECT)
	var check = tab.test_connection()
	await wait_until(func(): return slow.requests.size() == 1, 5, "the slow instance is asked")
	tab.set_fields(other.url(), PROJECT)
	assert_true(check.done, "switching cancels the test")
	assert_eq(check.result.error, "cancelled")
	assert_eq(tab.result_text(), "")
	assert_eq(await _test(dock, other.url()), _connected())
	assert_eq(slow.authorizations(), ["Bearer " + _mine])
	assert_eq(other.authorizations(), ["Bearer " + _others, "Bearer " + _others, "Bearer " + _others])


func test_a_test_can_be_cancelled():
	var slow := _instance()
	slow.routes["GET /api/v1/auth/whoami"] = FakeInstance.HANG
	var dock := _dock()
	_keep_token(slow.url(), PROJECT, _mine)
	var tab = dock.connection()
	tab.set_fields(slow.url(), PROJECT)
	var check = tab.test_connection()
	await wait_until(func(): return slow.requests.size() == 1, 5, "the instance is asked")
	tab.cancel_test()
	assert_true(check.done)
	assert_eq(tab.result_text(), "The test was cancelled.")
	await wait_process_frames(2)
	assert_eq(slow.requests.size(), 1)
	assert_eq(tab.result_text(), "The test was cancelled.", "the cancelled request's end shows nothing more")


# Saving the connection that the tab shows, which the fields then show as the
# file writes it, keeps a test of it: one that is running, which then shows
# its result, and one that has finished, whose result stays.
func test_saving_the_connection_keeps_its_test():
	var instance := _instance()
	var dock := _dock()
	_keep_token(instance.url(), PROJECT, _mine)
	var tab = dock.connection()
	tab.set_fields(instance.url() + "/", PROJECT.to_lower())
	var check = tab.test_connection()
	assert_not_null(check, "the test starts")
	if check == null:
		return
	tab.save_connection()
	assert_false(check.done, "saving does not cancel the test")
	assert_eq([tab._url.text, tab._project.text], [instance.url(), PROJECT], "the fields show the file's")
	await wait_for_signal(check.finished, 15, "the test finishes")
	await wait_process_frames(1)
	assert_eq(tab.result_text(), _connected())
	tab.save_connection()
	assert_eq(tab.result_text(), _connected(), "saving keeps the result")
	assert_eq(instance.requests.size(), 3)


# The address of a project's page in the web app, pasted as the instance URL,
# with its query, names the project too, and saving the connection once a
# test of it found its workspace, in a project without connection settings,
# writes the workspace's ID too.
func test_a_project_page_connects_to_its_instance_and_project():
	var instance := _instance()
	var dock := _dock()
	var page: String = (instance.url() + "/app/projects/" + PROJECT + "/boards/bd_01HQ8ZAX6P3R9T1K7MWVND2CQJ" +
		"?node=nd_01HQ8ZB0V3S5T7W9X1Y3Z5A7B9")
	var tab = dock.connection()
	tab.set_fields(page, "")
	assert_eq(tab.save_token(_mine, true),
			"A token for this project is saved in your editor settings, never in the project.")
	assert_eq(await _test(dock, page, ""), _connected())
	assert_eq(instance.requests[1].path, "/api/v1/projects/" + PROJECT)
	assert_eq(tab.save_connection(), ("Saved to %s, which the game's repository commits. It holds no token.")
			% FILE)
	var saved := ConnectionSettings.new()
	saved.read(FILE)
	assert_eq([saved.instance_url, saved.project_id, saved.workspace_id], [instance.url(), PROJECT, WORKSPACE])


# No file that the dock writes into the game's project holds a token: the
# connection settings, which it saves and then completes with the
# workspace's ID once a test reads it, and every other file of the project,
# however the developer saves the tokens, and whichever connection they
# test, over plain HTTP and over HTTPS. The tokens are in the editor's
# settings alone.
#
# Verifies: FR-GODOT-01/AC1, NFR-SEC-18
func test_no_file_in_the_project_holds_the_token():
	# The test starts from a project without connection settings, and
	# after_each puts back the project's own, if it has them.
	if FileAccess.file_exists(ConnectionSettings.PATH):
		DirAccess.remove_absolute(ConnectionSettings.PATH)
	var plain := _instance()
	var tls := FakeInstance.certificate("localhost")
	var secure := _instance(tls)
	var dock := _dock(tls.certificate, ConnectionSettings.PATH)
	var tab = dock.connection()
	for url in [plain.url(), _by_name(secure)]:
		tab.set_fields(url, PROJECT)
		assert_eq(tab.save_connection(), ("Saved to res://storycreep/connection.json, which the game's " +
			"repository commits. It holds no token."))
		assert_eq(tab.save_token(_mine, true),
				"A token for this project is saved in your editor settings, never in the project.")
		assert_eq(tab.save_token(_shared, false),
				"A token for this project is saved in your editor settings, never in the project.")
		assert_eq(await _test(dock, url), _connected())
	var saved := ConnectionSettings.new()
	assert_eq(saved.read().error, "")
	assert_eq([saved.instance_url, saved.project_id, saved.workspace_id], [_by_name(secure), PROJECT, WORKSPACE],
			"the test completed the settings with the workspace")
	assert_eq(tab.save_token("scp_not a token", true), ("That is not an API token: a token is scp_ followed by " +
		"43 letters, digits, - and _. Copy it again from Storycreep."))
	var files := _files("res://")
	assert_gt(files.size(), 10, "the project's files are read")
	for path in files:
		var bytes := FileAccess.get_file_as_bytes(path)
		for token in [_mine, _shared]:
			assert_false(_holds(bytes, token), "%s holds a token" % path)
	var planted := PackedByteArray([0, 1, 2])
	planted.append_array(("x" + _mine).to_ascii_buffer())
	assert_true(_holds(planted, _mine), "a token after a NUL byte is found")
	assert_eq(Array(_settings.tokens()).size(), 4, "the editor's settings hold the tokens")
	for name in _editor.set_names:
		assert_true(name.begins_with("storycreep/"), name)


# _holds reports whether bytes, a file's whole, hold text, an ASCII one,
# wherever they do, after a NUL byte too, as a binary file has, where a
# String of the bytes would end.
static func _holds(bytes: PackedByteArray, text: String) -> bool:
	var hex := bytes.hex_encode()
	var needle := text.to_ascii_buffer().hex_encode()
	var at := hex.find(needle)
	while at >= 0:
		# A match at an odd place spans two bytes' halves.
		if at % 2 == 0:
			return true
		at = hex.find(needle, at + 1)
	return false


# _files returns the paths of every file under dir, hidden ones included.
func _files(dir: String) -> Array:
	var out := []
	var d := DirAccess.open(dir)
	if d == null:
		return out
	d.include_hidden = true
	for file in d.get_files():
		out.append(dir.path_join(file))
	for sub in d.get_directories():
		out.append_array(_files(dir.path_join(sub)))
	return out
