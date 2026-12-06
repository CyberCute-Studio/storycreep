extends GutTest

# The numeric and string semantics of the runtime's evaluator (PRD §5.8.9,
# runtime/semantics.gd, plan note N110) beyond the expression corpus, which
# test_expr_corpus.gd runs: the shortest decimal of every kind of double,
# which reads as it again, the reading of a decimal of any length or power
# as the double nearest it, and the Unicode tables that the evaluator reads,
# which a test of the server holds to the UCD's files.

const Semantics := preload("res://addons/storycreep/runtime/semantics.gd")
const UnicodeTables := preload("res://addons/storycreep/runtime/unicode_tables.gd")
const Conformance := preload("res://test/support/conformance.gd")


func test_the_powers_of_10_are_exact():
	# Each is ten times the one before, which is exact up to 10^22: a
	# literal that Godot's parser read otherwise would differ.
	for k in range(1, Semantics.POW10.size()):
		assert_eq(Semantics.POW10[k], Semantics.POW10[k - 1] * 10.0, str(k))
	assert_eq(Semantics.POW10.size(), 23)


func test_a_float_is_written_as_javascripts_string_writes_it():
	# Doubles whose shortest decimal Godot's str() does not write, as
	# Python's repr and JavaScript's String do, and the bounds of the
	# notations.
	var cases := {
		"0.1": "0.1", "0.30000000000000004": "0.30000000000000004", "1e+21": "1e+21",
		"999999999999999900000": "999999999999999900000.0", "1e-7": "1e-7", "0.000001": "0.000001",
		"5e-324": "5e-324", "2.2250738585072014e-308": "2.2250738585072014e-308",
		"1.7976931348623157e308": "1.7976931348623157e+308", "94.67554092407227": "94.67554092407227",
		"1152921504606846976": "1152921504606847000.0", "9007199254740993": "9007199254740992.0",
		"-1.5": "-1.5", "123456.0": "123456.0", "4.35": "4.35", "1e23": "1e+23",
	}
	for written in cases:
		var parsed := Semantics.parse_float(written)
		assert_eq(parsed[1], "", written)
		assert_eq(Semantics.format_float(parsed[0]), cases[written], written)
	assert_eq(Semantics.format_float(-0.0), "0.0")


func test_every_double_reads_back_as_itself_from_its_shortest_decimal():
	# Seeded doubles of every exponent, normal and subnormal: the decimal
	# that format_float writes reads back as the double, and so does the
	# decimal of the digits that it writes, rounded to one digit fewer only
	# where that reads as another, so that no shorter decimal would do.
	var rng := RandomNumberGenerator.new()
	rng.seed = 103
	var differ := []
	for i in 400:
		var bits := (rng.randi() << 31) ^ rng.randi()
		bits %= 0x7FF0000000000000
		var x := Semantics.double_of(bits)
		if x == 0.0:
			continue
		var written := Semantics.format_float(x)
		var back := Semantics.parse_float(written)
		if back[1] != "" or Semantics.bits_of(back[0]) != Semantics.bits_of(x):
			differ.append([written, back])
	assert_eq(differ, [])


func test_a_decimal_reads_as_the_double_nearest_it_however_long():
	# Halfway between two doubles rounds to the even one, and a digit far
	# beyond the halfway point decides it; 800 digits and more are read as
	# Go's semantics.nearest reads them.
	var halfway := "9007199254740993"
	assert_eq(Semantics.parse_float(halfway)[0], 9007199254740992.0, "half to even")
	assert_eq(Semantics.parse_float(halfway + "." + "0".repeat(900) + "1")[0], 9007199254740994.0,
			"just above half")
	assert_eq(Semantics.parse_float("0." + "0".repeat(400) + "1"), [0.0, ""], "below a double's least")
	assert_eq(Semantics.parse_float("1" + "0".repeat(320)), [0.0, Semantics.FLOAT_NOT_FINITE])
	assert_eq(Semantics.parse_float("1e9999999999"), [0.0, Semantics.FLOAT_NOT_FINITE])
	assert_eq(Semantics.parse_float("1e-9999999999"), [0.0, ""])
	assert_eq(Semantics.parse_float("-0"), [0.0, ""])
	assert_eq(Semantics.bits_of(Semantics.parse_float("-0.0")[0]), 0, "-0 is 0.0")
	assert_eq(Semantics.bits_of(Semantics.parse_float("2.4703282292062328e-324")[0]), 1, "past half the least")
	assert_eq(Semantics.bits_of(Semantics.parse_float("2.4703282292062327e-324")[0]), 0, "half the least")


func test_the_unicode_tables_are_the_schemas():
	# The runtime's copy of schema/unicode/tables.json, which TestTables
	# writes from the UCD's files with it.
	var tables = Conformance.read_json("../schema/unicode/tables.json")
	assert_eq(UnicodeTables.UNICODE_VERSION, tables.unicodeVersion)
	var upper := {}
	for pair in tables.upper:
		upper[int(pair[0])] = int(pair[1])
	var lower := {}
	for pair in tables.lower:
		lower[int(pair[0])] = int(pair[1])
	var spaces := []
	for pair in tables.whiteSpace:
		spaces.append_array([int(pair[0]), int(pair[1])])
	assert_eq(UnicodeTables.UPPER, upper)
	assert_eq(UnicodeTables.LOWER, lower)
	assert_eq(UnicodeTables.WHITE_SPACE, spaces)


func test_strings_are_compared_and_cased_by_code_point():
	# Godot's String is UTF-32, so that a character beyond U+FFFF is one,
	# and < compares code points, as UTF-16 would not.
	var emoji := String.chr(0x1F600)
	assert_eq(Semantics.compare(String.chr(0xFFFF), emoji), -1)
	assert_eq(emoji.length(), 1)
	assert_eq(Semantics.upper("straße " + emoji), "STRAßE " + emoji)
	assert_eq(Semantics.lower(String.chr(0x130)), "i")
	assert_eq(Semantics.trim(String.chr(0x3000) + " a\t" + String.chr(0xFEFF)), "a\t" + String.chr(0xFEFF))
	assert_true(Semantics.contains("abc", ""))
	assert_true(Semantics.starts_with("abc", ""))
	assert_true(Semantics.ends_with("abc", ""))
