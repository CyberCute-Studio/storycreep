extends GutTest

# The addon's message format, held to the vectors that hold the server's and
# the web app's to the same output (schema/i18n), and to the server's tests of
# what they leave out.

const MessageFormat := preload("res://addons/storycreep/editor/i18n/message_format.gd")


func _vectors() -> Dictionary:
	var path := ProjectSettings.globalize_path("res://").path_join("../schema/i18n/vectors.json").simplify_path()
	var vectors = JSON.parse_string(FileAccess.get_file_as_string(path))
	assert_eq(typeof(vectors), TYPE_DICTIONARY, "schema/i18n/vectors.json is read")
	return vectors if typeof(vectors) == TYPE_DICTIONARY else {"format": [], "invalid": []}


func _render(message: String, locale: String, args: Dictionary) -> String:
	var parsed := MessageFormat.parse(message)
	if parsed.error != "":
		return "parse error: " + parsed.error
	var formatted := MessageFormat.format(parsed.nodes, locale, args)
	if formatted.error != "":
		return "format error: " + formatted.error
	return formatted.text


# Each vector renders as the web app's i18next-icu and the server render it,
# English's and Czech's plurals and numbers among them.
#
# Verifies: FR-I18N-01/AC2
func test_vectors_render_as_the_server_and_the_web_app_render_them():
	var vectors := _vectors()
	assert_gt(vectors.format.size(), 0, "the vectors have messages")
	for v in vectors.format:
		assert_eq(_render(v.message, v.locale, v.args), v.output, "%s: %s" % [v.note, v.message])


func test_messages_that_the_server_and_the_web_app_refuse_do_not_parse():
	var vectors := _vectors()
	assert_gt(vectors.invalid.size(), 0, "the vectors have invalid messages")
	for v in vectors.invalid:
		assert_ne(MessageFormat.parse(v.message).error, "", "%s: %s" % [v.note, v.message])


# The arguments that the vectors cannot hold, as the server's tests have
# them: Godot's integers, which are exact, and NaN and the infinities, which
# render as Intl.NumberFormat writes them, and pick a plural's other option.
func test_integers_and_numbers_that_are_not_finite():
	for c in [
		["{n}", 1152921504606846976, "1152921504606846976"],
		["{n}", 1e-7, "1e-7"],
		["{n}", 0.000001, "0.000001"],
		["{n}", -0.0, "0"],
		["{n}", -INF, "-Infinity"],
		["{n}", NAN, "NaN"],
		["{n}", 0.1 + 0.2, "0.30000000000000004"],
		["{n}", 1.5e300, "1.5e+300"],
		["{n}", -2.0, "-2"],
		["{n, number}", 1152921504606846976, "1,152,921,504,606,846,976"],
		["{n, number}", 999.9996, "1,000"],
		["{n, number}", 0.0004, "0"],
		["{n, number}", -0.0, "-0"],
		["{n, select, 2 {two} other {other}}", 2, "two"],
		["{n, plural, =1 {one exactly} other {#}}", 1.0, "one exactly"],
		["{n, plural, one {} other {#}}", 1, ""],
		["{n, number}", NAN, "NaN"],
		["{n, number, integer}", -INF, "-∞"],
		["{n, plural, one {# one} other {# other}}", INF, "∞ other"],
		["{n, plural, offset:1 one {# one} other {# other}}", -INF, "-∞ other"],
		["{n, selectordinal, one {#st} other {#th}}", NAN, "NaNth"],
		["{n, plural, other {#}}", 1e23, "100,000,000,000,000,000,000,000"],
	]:
		assert_eq(_render(c[0], "en", {"n": c[1]}), c[2], "%s with %s" % [c[0], c[1]])


# A float that no fewer than 17 digits read back as has the nearest 17, as
# JavaScript writes it, which String.to_float may not read back as it, as
# with these. Each is made of its bits, since Godot reads a literal of the
# first two's digits as the float beside it.
func test_a_float_of_17_digits_has_the_nearest_17():
	for c in [
		[4596390468232996787, "0.20046319999692983"],
		[4655959720997192500, "1874.6744787769394"],
		[4884892467461627700, "3836964361922832400"],
	]:
		var bytes := PackedByteArray()
		bytes.resize(8)
		bytes.encode_s64(0, c[0])
		assert_eq(_render("{n}", "en", {"n": bytes.decode_double(0)}), c[1], c[1])


# A float below 1e-15, of which String.num shows too few digits, and below
# 1e-32 none, has the digits of a copy multiplied up by powers of ten. One
# below 1e-308, which String.to_float reads no decimal back as, has the
# nearest 17 of them, which are its own to some 15 significant digits: the
# least float, 2^-1074, is made of its bits, since Godot reads a literal of
# it as 0.
func test_a_float_below_1e_15():
	for c in [
		["{n}", 1e-16, "1e-16"],
		["{n}", 1.5e-33, "1.5e-33"],
		["{n}", -2.5e-35, "-2.5e-35"],
		["{n}", 1e-40, "1e-40"],
		["{n}", 1e-300, "1e-300"],
		["{n, number}", 1e-40, "0"],
		["{n, plural, one {# one} other {# other}}", -1e-40, "-0 other"],
	]:
		assert_eq(_render(c[0], "en", {"n": c[1]}), c[2], "%s with %s" % [c[0], c[1]])
	var bytes := PackedByteArray()
	bytes.resize(8)
	bytes.encode_s64(0, 1)
	var least := _render("{n}", "en", {"n": bytes.decode_double(0)})
	assert_true(least.begins_with("4.94065645841246") and least.ends_with("e-324") and least.length() == 23, least)


func test_a_missing_argument_or_one_of_another_type_is_an_error():
	for c in [
		["{name}", {}],
		["{name}", {"other": "x"}],
		["{name}", {"name": true}],
		["{n, number}", {"n": "12"}],
		["{n, plural, other {#}}", {"n": "1"}],
		["{g, select, other {x}}", {"g": ["a"]}],
	]:
		var parsed := MessageFormat.parse(c[0])
		assert_eq(parsed.error, "", c[0])
		assert_ne(MessageFormat.format(parsed.nodes, "en", c[1]).error, "", "%s with %s" % c)


func test_a_locale_without_rules_is_an_error():
	assert_true(MessageFormat.has_rules("en"))
	assert_true(MessageFormat.has_rules("cs_CZ"))
	assert_true(MessageFormat.has_rules("CS-cz"))
	assert_false(MessageFormat.has_rules("de"))
	var parsed := MessageFormat.parse("{n, plural, other {#}}")
	assert_ne(MessageFormat.format(parsed.nodes, "de", {"n": 1}).error, "")
