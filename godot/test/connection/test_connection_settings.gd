extends GutTest

# The connection settings of a game's project, in
# res://storycreep/connection.json, which hold no secret (PRD FR-GODOT-01,
# §8.3), and the developer's, in the editor's settings, which hold the
# tokens, under the key of their instance and project.

const ConnectionSettings := preload("res://addons/storycreep/editor/connection/connection_settings.gd")
const DeveloperSettings := preload("res://addons/storycreep/editor/connection/developer_settings.gd")
const FakeEditorSettings := preload("res://test/support/fake_editor_settings.gd")

const PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWP"
const OTHER_PROJECT := "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWQ"
const TOKEN := "scp_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
const OTHER_TOKEN := "scp_BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"
const FILE := "res://storycreep/connection.test.json"


func after_each():
	if FileAccess.file_exists(FILE):
		DirAccess.remove_absolute(FILE)
	if DirAccess.dir_exists_absolute("res://storycreep") and DirAccess.get_files_at("res://storycreep").is_empty():
		DirAccess.remove_absolute("res://storycreep")


func test_an_instance_url_is_its_scheme_host_and_port():
	var cases := {
		"https://storycreep.example.com": ["https://storycreep.example.com", "https://storycreep.example.com:443"],
		"  HTTPS://Storycreep.Example.COM/  ": ["https://storycreep.example.com", "https://storycreep.example.com:443"],
		"https://storycreep.example.com:443": ["https://storycreep.example.com", "https://storycreep.example.com:443"],
		"https://storycreep.example.com.:8443": ["https://storycreep.example.com:8443",
			"https://storycreep.example.com:8443"],
		"http://192.168.1.20:7777": ["http://192.168.1.20:7777", "http://192.168.1.20:7777"],
		"http://nas.local": ["http://nas.local", "http://nas.local:80"],
		"http://[FD00::5]/": ["http://[fd00::5]", "http://[fd00::5]:80"],
		"http://[::1]:7777": ["http://[::1]:7777", "http://[::1]:7777"],
		"http://[fd00:0:0:0:0:0:0:5]:7777": ["http://[fd00::5]:7777", "http://[fd00::5]:7777"],
		"http://[FD00:0::0005]": ["http://[fd00::5]", "http://[fd00::5]:80"],
		"http://[0:0:0:0:0:0:0:1]": ["http://[::1]", "http://[::1]:80"],
		"http://[::ffff:192.168.1.20]": ["http://[::ffff:c0a8:114]", "http://[::ffff:c0a8:114]:80"],
		"http://nas1.local": ["http://nas1.local", "http://nas1.local:80"],
		"https://xn--bcher-kva.example": ["https://xn--bcher-kva.example", "https://xn--bcher-kva.example:443"],
	}
	for text in cases:
		var got := ConnectionSettings.instance_of(text)
		assert_eq(got.error, "", text)
		assert_eq([got.url, got.origin], cases[text], text)
		assert_eq(got.project_id, "", text)
	var v6 := ConnectionSettings.instance_of("http://[fd00::5]:7777")
	assert_eq([v6.scheme, v6.host, v6.port], ["http", "fd00::5", 7777])


func test_a_project_page_names_its_instance_and_its_project():
	var got := ConnectionSettings.instance_of(
			"https://storycreep.example.com/app/projects/prj_01hq8z2yv0c4e8m1t6rn5kqjwp/boards/bd_01HQ8ZAX6P3R9T1K7MWVND2CQJ")
	assert_eq(got.error, "")
	assert_eq(got.url, "https://storycreep.example.com")
	assert_eq(got.project_id, PROJECT)
	# The address of a page as the browser shows it, with its query or its
	# fragment.
	for page in ["/app/projects/%s/boards/bd_01HQ8ZAX6P3R9T1K7MWVND2CQJ?node=nd_01HQ8ZB0V3S5T7W9X1Y3Z5A7B9",
			"/app/projects/%s?comments=true", "/app/projects/%s#top", "/app/projects/%s/"]:
		var text: String = "https://storycreep.example.com" + page % PROJECT
		got = ConnectionSettings.instance_of(text)
		assert_eq([got.error, got.url, got.project_id], ["", "https://storycreep.example.com", PROJECT], text)


func test_an_instance_url_that_is_not_one_is_refused():
	var cases := {
		"": ConnectionSettings.URL_EMPTY,
		"   ": ConnectionSettings.URL_EMPTY,
		"storycreep.example.com": ConnectionSettings.URL_SCHEME,
		"ftp://storycreep.example.com": ConnectionSettings.URL_SCHEME,
		"https://me:" + TOKEN + "@storycreep.example.com": ConnectionSettings.URL_CREDENTIALS,
		"https://" + TOKEN + "@storycreep.example.com": ConnectionSettings.URL_CREDENTIALS,
		"https://": ConnectionSettings.URL_HOST,
		"https://bücher.example": ConnectionSettings.URL_HOST,
		"https://story_creep.example": ConnectionSettings.URL_HOST,
		"https://-storycreep.example": ConnectionSettings.URL_HOST,
		"https://storycreep.example.com\n:8443": ConnectionSettings.URL_HOST,
		"http://[fd00::5": ConnectionSettings.URL_HOST,
		"http://[nothing]": ConnectionSettings.URL_HOST,
		"http://::1": ConnectionSettings.URL_HOST,
		"http://[fe80::1%25eth0]:7777": ConnectionSettings.URL_HOST,
		# The system's resolver reads these as IPv4 addresses, a leading zero as
		# octal: 192.168.001.020 as 192.168.1.16.
		"http://192.168.001.020:7777": ConnectionSettings.URL_HOST,
		"http://127.1": ConnectionSettings.URL_HOST,
		"http://2130706433": ConnectionSettings.URL_HOST,
		"http://0x7f.0.0.1": ConnectionSettings.URL_HOST,
		"http://192.168.1.0x14": ConnectionSettings.URL_HOST,
		"http://256.1.1.1": ConnectionSettings.URL_HOST,
		"http://nas.local.1": ConnectionSettings.URL_HOST,
		"https://storycreep.example.com:": ConnectionSettings.URL_PORT,
		"https://storycreep.example.com:0": ConnectionSettings.URL_PORT,
		"https://storycreep.example.com:65536": ConnectionSettings.URL_PORT,
		"https://storycreep.example.com:+80": ConnectionSettings.URL_PORT,
		"https://storycreep.example.com/storycreep": ConnectionSettings.URL_PATH,
		"https://storycreep.example.com/?token=" + TOKEN: ConnectionSettings.URL_PATH,
		"https://storycreep.example.com/#x": ConnectionSettings.URL_PATH,
		"https://storycreep.example.com/app/projects/prj_nothing": ConnectionSettings.URL_PATH,
		"https://storycreep.example.com/app/projects/?project=" + PROJECT: ConnectionSettings.URL_PATH,
		"https://storycreep.example.com?x=1": ConnectionSettings.URL_PATH,
		"https://storycreep.example.com/\nnotes": ConnectionSettings.URL_PATH,
		"https://storycreep.example.com/app/projects/" + PROJECT + "\nnotes": ConnectionSettings.URL_PATH,
		"https://storycreep.example.com/app/projects/" + PROJECT + "/boards\nnotes": ConnectionSettings.URL_PATH,
	}
	for text in cases:
		assert_eq(ConnectionSettings.instance_of(text).error, cases[text], text)


func test_a_project_id_is_written_as_the_server_writes_it():
	assert_eq(ConnectionSettings.id_of(PROJECT, "prj"), PROJECT)
	assert_eq(ConnectionSettings.id_of(" PRJ_01hq8z2yv0c4e8m1t6rn5kqjwp ", "prj"), PROJECT)
	for text in ["", "prj_", "prj_01HQ8Z2YV0C4E8M1T6RN5KQJW", "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWPX",
			"prj_81HQ8Z2YV0C4E8M1T6RN5KQJWP", "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWU", "prj_01HQ8Z2YV0C4E8M1T6RN5KQJWI",
			"ws_01HQ8Z2YV0C4E8M1T6RN5KQJWP", "prj-01HQ8Z2YV0C4E8M1T6RN5KQJWP"]:
		assert_eq(ConnectionSettings.id_of(text, "prj"), "", text)


func test_the_file_keeps_its_other_keys_and_their_numbers():
	var s := ConnectionSettings.new()
	s.instance_url = "https://storycreep.example.com"
	s.project_id = PROJECT
	s.workspace_id = "ws_01HQ8Z1A3B5C7D9EFGHJKMNPQR"
	s.other = {"pinnedVersion": "1.4.0", "includeAssets": true, "retries": 3.0, "ratio": 0.5, "step": 0.1,
		"scale": 1234567.1}
	assert_eq(s.save(PackedStringArray(), FILE).error, "")
	var text := FileAccess.get_file_as_string(FILE)
	assert_eq(text, "{\n" +
		"  \"includeAssets\": true,\n" +
		"  \"instanceUrl\": \"https://storycreep.example.com\",\n" +
		"  \"pinnedVersion\": \"1.4.0\",\n" +
		"  \"projectId\": \"%s\",\n" % PROJECT +
		"  \"ratio\": 0.5,\n" +
		"  \"retries\": 3,\n" +
		"  \"scale\": 1234567.1,\n" +
		"  \"step\": 0.1,\n" +
		"  \"workspaceId\": \"ws_01HQ8Z1A3B5C7D9EFGHJKMNPQR\"\n" +
		"}\n")
	var back := ConnectionSettings.new()
	var read: Dictionary = back.read(FILE)
	assert_eq([read.exists, read.error], [true, ""])
	assert_eq([back.instance_url, back.project_id, back.workspace_id],
			[s.instance_url, s.project_id, s.workspace_id])
	assert_eq(back.other.keys().size(), 6)
	assert_eq(back.text(), text, "the file is written back as it was")


# A key of the settings whose value is not a string is read as empty, as if
# the file did not have it, and saving leaves it out.
func test_a_key_that_is_not_a_string_is_read_as_empty():
	DirAccess.make_dir_recursive_absolute("res://storycreep")
	var f := FileAccess.open(FILE, FileAccess.WRITE)
	f.store_string(JSON.stringify({"instanceUrl": "https://storycreep.example.com", "projectId": 123,
		"workspaceId": null}))
	f.close()
	var s := ConnectionSettings.new()
	assert_eq(s.read(FILE).error, "")
	assert_eq([s.instance_url, s.project_id, s.workspace_id], ["https://storycreep.example.com", "", ""])
	assert_eq(s.other, {})
	assert_eq(s.text(), "{\n  \"instanceUrl\": \"https://storycreep.example.com\"\n}\n")


func test_a_file_that_does_not_exist_is_empty_settings():
	var s := ConnectionSettings.new()
	var read: Dictionary = s.read("res://storycreep/none.json")
	assert_eq([read.exists, read.error, s.instance_url, s.project_id], [false, "", "", ""])


func test_a_file_that_is_not_an_object_is_a_problem():
	DirAccess.make_dir_recursive_absolute("res://storycreep")
	var cases := {
		"{": ConnectionSettings.FILE_INVALID,
		"[1, 2]": ConnectionSettings.FILE_NOT_OBJECT,
		"\"text\"": ConnectionSettings.FILE_NOT_OBJECT,
	}
	for text in cases:
		var f := FileAccess.open(FILE, FileAccess.WRITE)
		f.store_string(text)
		f.close()
		assert_eq(ConnectionSettings.new().read(FILE).error, cases[text], text)


# Verifies: FR-GODOT-01/AC1, NFR-SEC-18
func test_the_file_is_never_written_with_a_token():
	var s := ConnectionSettings.new()
	s.instance_url = "https://storycreep.example.com"
	s.project_id = PROJECT
	s.other = {"token": TOKEN}
	assert_eq(s.save(PackedStringArray(), FILE).error, ConnectionSettings.WRITE_TOKEN, "a token's shape")
	assert_false(FileAccess.file_exists(FILE))
	s.other = {"note": "kept beside AAAAAAAA"}
	assert_eq(s.save(PackedStringArray(["AAAAAAAA"]), FILE).error, ConnectionSettings.WRITE_TOKEN,
			"a token that the developer keeps")
	assert_false(FileAccess.file_exists(FILE))
	s.other = {}
	for path in ["res://connection.json", "res://storycreep/../connection.json", "user://storycreep/connection.json",
			"res://storycreepy/connection.json"]:
		assert_eq(s.save(PackedStringArray(), path).error, ConnectionSettings.WRITE_PATH, path)
		assert_false(FileAccess.file_exists(path), path)
	assert_eq(s.save(PackedStringArray([TOKEN]), FILE).error, "")
	assert_eq(FileAccess.get_file_as_string(FILE).find("scp_"), -1)


# Verifies: FR-GODOT-01/AC1
func test_a_file_that_holds_a_token_is_a_problem():
	DirAccess.make_dir_recursive_absolute("res://storycreep")
	var f := FileAccess.open(FILE, FileAccess.WRITE)
	f.store_string(JSON.stringify({"instanceUrl": "https://storycreep.example.com", "token": TOKEN}))
	f.close()
	var s := ConnectionSettings.new()
	assert_eq(s.read(FILE).error, ConnectionSettings.FILE_TOKEN)
	assert_eq(s.instance_url, "https://storycreep.example.com")
	assert_eq(s.save(PackedStringArray(), FILE).error, ConnectionSettings.WRITE_TOKEN, "it is not written again")
	# A file that is not JSON, or not an object, is told of the token first.
	for text in ['{"token": "%s",' % TOKEN, '["%s"]' % TOKEN]:
		f = FileAccess.open(FILE, FileAccess.WRITE)
		f.store_string(text)
		f.close()
		assert_eq(ConnectionSettings.new().read(FILE).error, ConnectionSettings.FILE_TOKEN, text)


func test_the_instance_key_is_the_sha256_of_the_origin():
	var cases := {
		"https://storycreep.example.com": "944b7eccf01ca37b1e27a2ac70eea80b839ba44feba90446e4e5120b533627b3",
		"HTTPS://STORYCREEP.example.com:443/": "944b7eccf01ca37b1e27a2ac70eea80b839ba44feba90446e4e5120b533627b3",
		"http://192.168.1.20:7777": "a00a7fe017a22c979aefd60f4cbe8cd5aea5eb969043018ce3dbad5cb38239fc",
		"http://[FD00::5]": "cd689722d7fd06e65df32281fb6dc165cca0fd9632bc2931000a89c4f9fc8113",
	}
	for text in cases:
		assert_eq(DeveloperSettings.instance_key(ConnectionSettings.instance_of(text).origin), cases[text], text)


# Verifies: FR-GODOT-01/AC5
func test_a_token_is_kept_under_its_instance_and_its_project():
	var editor := FakeEditorSettings.new()
	var settings := DeveloperSettings.new(editor)
	var here: String = ConnectionSettings.instance_of("https://storycreep.example.com").origin
	var there: String = ConnectionSettings.instance_of("https://storycreep.example.com:8443").origin
	assert_true(settings.set_token(here, PROJECT, TOKEN))
	var key := "storycreep/tokens/944b7eccf01ca37b1e27a2ac70eea80b839ba44feba90446e4e5120b533627b3/" + PROJECT
	assert_eq(editor.values.keys(), [key])
	assert_eq(editor.infos[key].hint, PROPERTY_HINT_PASSWORD, "the settings dialog hides it")
	assert_eq(settings.token_for(here, PROJECT), {"token": TOKEN, "for": DeveloperSettings.FOR_PROJECT})
	assert_eq(settings.token_for(here, OTHER_PROJECT).token, "", "another project of the instance")
	assert_eq(settings.token_for(there, PROJECT).token, "", "the project on another instance")
	assert_true(settings.set_token(here, "", OTHER_TOKEN))
	assert_eq(settings.token_for(here, OTHER_PROJECT), {"token": OTHER_TOKEN, "for": DeveloperSettings.FOR_INSTANCE})
	assert_eq(settings.token_for(here, PROJECT).token, TOKEN, "the project's token comes first")
	assert_eq(settings.token_for(there, PROJECT).token, "", "another instance has its own default")
	assert_eq(Array(settings.tokens()).size(), 2)
	settings.remove_token(here, PROJECT)
	assert_eq(settings.token_for(here, PROJECT).token, OTHER_TOKEN)
	settings.remove_token(here, "")
	assert_eq(settings.token_for(here, PROJECT).token, "")
	assert_eq(editor.values.keys(), [])
	for name in editor.set_names:
		assert_true(name.begins_with("storycreep/tokens/"), name)


func test_only_a_token_is_kept():
	var settings := DeveloperSettings.new()
	var here: String = ConnectionSettings.instance_of("https://storycreep.example.com").origin
	for text in ["", "scp_", "scp_short", TOKEN + "A", TOKEN + "\n", "SCP_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
			"scp_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA A", "Bearer " + TOKEN]:
		assert_false(settings.set_token(here, PROJECT, text), text)
	assert_false(settings.set_token("", PROJECT, TOKEN), "a token is of an instance")
	assert_eq(settings.token_for(here, PROJECT).token, "")


# Verifies: NFR-SEC-18
func test_plain_http_is_allowed_per_developer_and_instance():
	var editor := FakeEditorSettings.new()
	var settings := DeveloperSettings.new(editor)
	var here: String = ConnectionSettings.instance_of("http://storycreep.example.com").origin
	var there: String = ConnectionSettings.instance_of("http://storycreep.example.com:8080").origin
	assert_false(settings.insecure_http_allowed(here))
	settings.set_insecure_http_allowed(here, true)
	assert_true(settings.insecure_http_allowed(here))
	assert_false(settings.insecure_http_allowed(there))
	assert_eq(editor.values.keys(), ["storycreep/insecure_http/" + DeveloperSettings.instance_key(here)])
	settings.set_insecure_http_allowed(here, false)
	assert_false(settings.insecure_http_allowed(here))
	assert_eq(editor.values.keys(), [])
