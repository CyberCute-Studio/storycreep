extends GutTest

# The versions of the published game format that the addon reads: version 1
# alone, but in a test that registers the synthetic version with its hook
# (plan note N84).

const SchemaVersions := preload("res://addons/storycreep/runtime/schema_versions.gd")
const HOOK := "../testdata/synthetic-schema/register.gd"


# _hook returns the synthetic version's registration hook, which is outside
# the addon's project.
func _hook():
	var path := ProjectSettings.globalize_path("res://").path_join(HOOK).simplify_path()
	var script = load(path)
	assert_not_null(script, path)
	return script.new() if script != null else null


func test_the_addon_reads_version_1_alone():
	var versions := SchemaVersions.new()
	assert_eq(versions.supported_schema(), {"min": 1, "max": 1})
	assert_true(versions.reads(1))
	assert_false(versions.reads(2))
	assert_false(versions.reads(0))


func test_the_hook_registers_the_synthetic_version_after_version_1():
	var hook = _hook()
	if hook == null:
		return
	assert_eq(hook.SYNTHETIC_VERSION, 2)
	var versions := SchemaVersions.new()
	assert_eq(hook.register(versions), OK)
	assert_eq(versions.supported_schema(), {"min": 1, "max": hook.SYNTHETIC_VERSION})
	assert_true(versions.reads(hook.SYNTHETIC_VERSION))
	var schemas := versions.schemas_of(hook.SYNTHETIC_VERSION)
	assert_eq(schemas.keys().size(), SchemaVersions.FILES.size())
	for file in SchemaVersions.FILES:
		var id := String(schemas[file].get("$id", ""))
		assert_true(id.ends_with("/testdata/synthetic-schema/published/v%d/%s" % [hook.SYNTHETIC_VERSION, hook.SCHEMAS[file]]), "%s: %s" % [file, id])
	# A registry that the test did not give the hook reads version 1 alone.
	assert_eq(SchemaVersions.new().supported_schema(), {"min": 1, "max": 1})


func test_a_version_is_registered_only_after_the_newest_with_every_schema():
	var versions := SchemaVersions.new()
	var schemas := {}
	for file in SchemaVersions.FILES:
		schemas[file] = {}
	assert_ne(versions.register(1, schemas), OK)
	assert_ne(versions.register(3, schemas), OK)
	var partial := schemas.duplicate()
	partial.erase("board")
	assert_ne(versions.register(2, partial), OK)
	assert_eq(versions.supported_schema(), {"min": 1, "max": 1})
	assert_eq(versions.register(2, schemas), OK)
	assert_eq(versions.supported_schema(), {"min": 1, "max": 2})
	assert_ne(versions.register(2, schemas), OK, "a version is registered once")


# The registry keeps its own copy of a version's schemas, which neither the
# caller that registered them nor one that read them can change.
func test_the_registry_keeps_its_own_copy_of_the_schemas():
	var versions := SchemaVersions.new()
	var schemas := {}
	for file in SchemaVersions.FILES:
		schemas[file] = {"title": file}
	assert_eq(versions.register(2, schemas), OK)
	schemas.board.title = "changed after registering"
	var read := versions.schemas_of(2)
	read.board.title = "changed after reading"
	assert_eq(versions.schemas_of(2).board.title, "board")
