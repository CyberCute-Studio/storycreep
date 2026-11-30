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


func after_each():
	for path in [FILE, ConnectionSettings.PATH]:
		if FileAccess.file_exists(path):
			DirAccess.remove_absolute(path)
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
	if not has_method("get_errors"):
		return
	for e in call("get_errors"):
		var text := str(e.to_s() if e.has_method("to_s") else e).to_lower()
		if e.has_method("is_engine_error") and e.is_engine_error() and (text.find("tls") >= 0 \
				or text.find("handshake") >= 0 or text.find("ssl") >= 0 or text.find("x509") >= 0):
			e.handled = true


# Verifies: FR-GODOT-01/AC3, FR-GODOT-01/AC4, NFR-SEC-18
func test_plain_http_to_a_private_address_connects_with_a_warning():
	var instance := _instance()
	var dock := _dock()
	_keep_token(instance.url(), PROJECT, _mine)
	assert_eq(await _test(dock, instance.url()), _connected())
	assert_eq(dock.connection().warning_text(), ("The connection to 127.0.0.1 is plain HTTP, which is not " +
		"encrypted: anyone on its network can read the token. Plain HTTP suits a local network only."))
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


# Verifies: FR-GODOT-01/AC3, FR-GODOT-01/AC4, NFR-SEC-18
func test_https_connects_with_a_certificate_that_it_validates():
	var tls := FakeInstance.certificate("127.0.0.1")
	var instance := _instance(tls)
	var dock := _dock(tls.certificate)
	_keep_token(instance.url(), PROJECT, _mine)
	assert_eq(await _test(dock, instance.url()), _connected())
	assert_eq(dock.connection().warning_text(), "")
	assert_eq(instance.authorizations(), ["Bearer " + _mine, "Bearer " + _mine, "Bearer " + _mine])
	assert_false(dock.connection().insecure_shown(), "HTTPS needs no opt-in")


# Verifies: NFR-SEC-18
func test_https_refuses_a_certificate_that_it_does_not_trust():
	var tls := FakeInstance.certificate("127.0.0.1")
	var instance := _instance(tls)
	var dock := _dock(FakeInstance.certificate("127.0.0.1").certificate)
	_keep_token(instance.url(), PROJECT, _mine)
	assert_eq(await _test(dock, instance.url()), ("The secure connection to 127.0.0.1 failed: its certificate " +
		"is not valid for 127.0.0.1, has expired, or is not signed by an authority that Godot trusts."))
	assert_eq(instance.requests.size() + instance.unexpected.size(), 0, "no request reaches the instance")
	await wait_process_frames(5)
	_forgive_tls_errors()


# Verifies: NFR-SEC-18
func test_https_refuses_a_certificate_of_another_host():
	var tls := FakeInstance.certificate("storycreep.example.com")
	var instance := _instance(tls)
	var dock := _dock(tls.certificate)
	_keep_token(instance.url(), PROJECT, _mine)
	assert_string_starts_with(await _test(dock, instance.url()), "The secure connection to 127.0.0.1 failed")
	assert_eq(instance.requests.size() + instance.unexpected.size(), 0, "no request reaches the instance")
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
		"The token expires on 2027-02-28."))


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
	second.routes["GET /api/v1/projects/" + OTHER_PROJECT] = "get-project"
	await _test(dock, second.url(), OTHER_PROJECT)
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


# The address of a project's page in the web app, pasted as the instance URL,
# names the project too.
func test_a_project_page_connects_to_its_instance_and_project():
	var instance := _instance()
	var dock := _dock()
	var page: String = instance.url() + "/app/projects/" + PROJECT + "/boards/bd_01HQ8ZAX6P3R9T1K7MWVND2CQJ"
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
	assert_eq([saved.instance_url, saved.project_id], [instance.url(), PROJECT])


# No file that the dock writes into the game's project holds a token: the
# connection settings, which it saves and then completes with the
# workspace's ID once a test reads it, and every other file of the project,
# however the developer saves the tokens, and whichever connection they
# test, over plain HTTP and over HTTPS. The tokens are in the editor's
# settings alone.
#
# Verifies: FR-GODOT-01/AC1, NFR-SEC-18
func test_no_file_in_the_project_holds_the_token():
	assert_false(FileAccess.file_exists(ConnectionSettings.PATH), "the project has no connection settings yet")
	var plain := _instance()
	var tls := FakeInstance.certificate("127.0.0.1")
	var secure := _instance(tls)
	var dock := _dock(tls.certificate, ConnectionSettings.PATH)
	var tab = dock.connection()
	for instance in [plain, secure]:
		tab.set_fields(instance.url(), PROJECT)
		assert_eq(tab.save_connection(), ("Saved to res://storycreep/connection.json, which the game's " +
			"repository commits. It holds no token."))
		assert_eq(tab.save_token(_mine, true),
				"A token for this project is saved in your editor settings, never in the project.")
		assert_eq(tab.save_token(_shared, false),
				"A token for this project is saved in your editor settings, never in the project.")
		assert_eq(await _test(dock, instance.url()), _connected())
	var saved := ConnectionSettings.new()
	assert_eq(saved.read().error, "")
	assert_eq([saved.instance_url, saved.project_id, saved.workspace_id], [secure.url(), PROJECT, WORKSPACE],
			"the test completed the settings with the workspace")
	assert_eq(tab.save_token("scp_not a token", true), ("That is not an API token: a token is scp_ followed by " +
		"43 letters, digits, - and _. Copy it again from Storycreep."))
	var files := _files("res://")
	assert_gt(files.size(), 10, "the project's files are read")
	for path in files:
		var bytes := FileAccess.get_file_as_bytes(path)
		var text := bytes.get_string_from_ascii()
		for token in [_mine, _shared]:
			assert_eq(text.find(token), -1, "%s holds a token" % path)
	assert_eq(Array(_settings.tokens()).size(), 4, "the editor's settings hold the tokens")
	for name in _editor.set_names:
		assert_true(name.begins_with("storycreep/"), name)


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
