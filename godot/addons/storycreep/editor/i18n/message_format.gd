@tool
extends RefCounted

## The addon's messages are in ICU MessageFormat, read as the server reads its
## own (server/internal/i18n/messageformat.go), which reads them as the web
## app's i18next-icu does, so that one message renders the same wherever it is
## shown; the vectors in schema/i18n hold all three to it. The addon formats
## the server's subset of the syntax, and parse refuses a message outside it:
##
## - text, with ICU's apostrophe quoting: '' is an apostrophe, and an
##   apostrophe before {, }, <, >, or, in a plural, #, starts quoted text that
##   ends at the next lone apostrophe;
## - {name}, which renders a string as it is and a number as JavaScript's
##   String does, but for some floats of many significant digits, and some
##   below 1e-15, which _shortest names;
## - {name, number} and {name, number, integer}, a number in the locale's
##   format, with at most three fraction digits or none;
## - {name, plural, …} and {name, selectordinal, …}, with an optional
##   offset:n, exact matches such as =0, the locale's CLDR categories, and #
##   for the number less the offset;
## - {name, select, …}.
##
## A plural or select must have an other option. The plural rules and the
## number formats are those of the locales that RULES lists, English and
## Czech, which the vectors check; a catalog of another locale needs its rules
## here first, which a test of the catalogs checks.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The locales whose plural rules and number formats the addon has: each
## one's grouping and decimal separators.
const RULES := {
	"en": {"group": ",", "decimal": "."},
	"cs": {"group": " ", "decimal": ","},
}

## The kinds of an argument.
enum { SIMPLE, NUMBER, PLURAL, ORDINAL, SELECT }

## The largest integer that intl-messageformat accepts as an offset or an
## exact match, JavaScript's Number.MAX_SAFE_INTEGER.
const MAX_SAFE_INTEGER := 9007199254740991


## Parses the message src. Returns {"nodes": Array, "error": String}: the
## message's nodes, each a String of text or a Dictionary of an argument or
## a #, or, where it does not parse, no nodes and why.
static func parse(src: String) -> Dictionary:
	var p := _Parser.new(src)
	var nodes: Array = p.message(0, SIMPLE)
	if p.error != "":
		return {"nodes": [], "error": "at character %d: %s" % [p.pos + 1, p.error]}
	return {"nodes": nodes, "error": ""}


## Whether the addon has the plural rules and the number format of the locale,
## a BCP 47 tag such as en or cs-CZ, by its language.
static func has_rules(locale: String) -> bool:
	return RULES.has(_language(locale))


## Renders the nodes that parse returned in the locale with args, whose values
## are strings and numbers by the arguments' names. Returns
## {"text": String, "error": String}: the text, or, where an argument is
## missing or of the wrong type, or the locale has no rules, an empty text
## and why.
static func format(nodes: Array, locale: String, args: Dictionary) -> Dictionary:
	var language := _language(locale)
	if not RULES.has(language):
		return {"text": "", "error": "the addon has no plural rules or number format of the locale %s" % locale}
	var parts := []
	var error := _format(parts, language, nodes, args, null)
	if error != "":
		return {"text": "", "error": error}
	return {"text": "".join(PackedStringArray(parts)), "error": ""}


# _language returns the language of a BCP 47 tag, in lowercase, as cs of
# cs-CZ, or of a locale as Godot writes it, as cs of cs_CZ.
static func _language(locale: String) -> String:
	return locale.replace("_", "-").get_slice("-", 0).to_lower()


# _format renders nodes into parts, and returns an error, or "". hash is
# what # shows, the number of the plural in whose option nodes are, or null.
static func _format(parts: Array, language: String, nodes: Array, args: Dictionary, hash) -> String:
	for n in nodes:
		if typeof(n) == TYPE_STRING:
			parts.append(n)
		elif n.has("pound"):
			if hash != null:
				parts.append(hash)
		else:
			if not args.has(n.name):
				return "the argument %s is missing" % n.name
			var error := _format_argument(parts, language, n, args[n.name], args)
			if error != "":
				return error
	return ""


static func _format_argument(parts: Array, language: String, a: Dictionary, v, args: Dictionary) -> String:
	var kind: int = a.kind
	var t := typeof(v)
	if (t == TYPE_STRING or t == TYPE_STRING_NAME) and (kind == SIMPLE or kind == SELECT):
		if kind == SIMPLE:
			parts.append(String(v))
			return ""
		return _format(parts, language, _choose(a, String(v), ""), args, null)
	if t != TYPE_INT and t != TYPE_FLOAT:
		if kind == SIMPLE or kind == SELECT:
			return "the argument %s is not a string or a number" % a.name
		return "the argument %s is not a number" % a.name
	if kind == SIMPLE:
		parts.append(_js_string(v))
		return ""
	if kind == SELECT:
		return _format(parts, language, _choose(a, _js_string(v), ""), args, null)
	if kind == NUMBER:
		parts.append(_format_number(language, v, 0 if a.integer else 3))
		return ""
	# A plural or selectordinal: an exact match on the value, or else the
	# category of the value less the offset, which # shows.
	var less = v
	if a.offset != 0:
		less = float(v) - float(a.offset)
	var d = _decimal(less, 3)
	var hash: String
	var category: String
	if d == null:
		# NaN or an infinity, whose category Intl.PluralRules says is other.
		hash = _non_finite(float(less))
		category = "other"
	else:
		hash = _number(language, d)
		category = _category(language, kind == ORDINAL, d)
	return _format(parts, language, _choose(a, "=" + _js_string(v), category), args, hash)


# _choose returns the message of the option that selector names, or else of
# the one that fallback names, if fallback is set, or else of other, which
# every plural and select has.
static func _choose(a: Dictionary, selector: String, fallback: String) -> Array:
	var other: Array = []
	var fell_back = null
	for option in a.options:
		if option[0] == selector:
			return option[1]
		if fallback != "" and option[0] == fallback:
			fell_back = option[1]
		if option[0] == "other":
			other = option[1]
	if fell_back != null:
		return fell_back
	return other


# _js_string returns the number v as JavaScript's String writes it: an
# integer exactly, and a float in its shortest form, with an exponent below
# 1e-6 and from 1e21.
static func _js_string(v) -> String:
	if typeof(v) == TYPE_INT:
		return str(v)
	var f := float(v)
	if is_nan(f):
		return "NaN"
	if is_inf(f):
		return "Infinity" if f > 0 else "-Infinity"
	if f == 0:
		return "0" # and -0 too
	var s := _shortest(f)
	var a := absf(f)
	if a >= 1e21 or a < 1e-6:
		var mantissa: String = s.digits.substr(0, 1)
		if s.digits.length() > 1:
			mantissa += "." + s.digits.substr(1)
		var sign := "+" if s.exponent >= 0 else "-"
		return ("-" if s.negative else "") + mantissa + "e" + sign + str(absi(s.exponent))
	return _fixed(s)


# _format_number writes the number v in the locale's format, with at most
# max_fraction fraction digits, as Intl.NumberFormat does, NaN and the
# infinities included.
static func _format_number(language: String, v, max_fraction: int) -> String:
	var d = _decimal(v, max_fraction)
	if d == null:
		return _non_finite(float(v))
	return _number(language, d)


# _non_finite writes NaN or an infinity, as Intl.NumberFormat does in English
# and Czech.
static func _non_finite(f: float) -> String:
	if is_nan(f):
		return "NaN"
	return "∞" if f > 0 else "-∞"


# _number writes the decimal d, which _decimal returned, in the locale's
# format, with its grouping and decimal separators, as Intl.NumberFormat
# does: English and Czech group every number of four digits or more, and
# show a negative number that rounds to zero as -0.
static func _number(language: String, d: Dictionary) -> String:
	var symbols: Dictionary = RULES[language]
	var digits: String = d.integer
	var grouped := ""
	var n := digits.length()
	for i in n:
		if i > 0 and (n - i) % 3 == 0:
			grouped += symbols.group
		grouped += digits[i]
	if d.fraction != "":
		grouped += symbols.decimal + d.fraction
	if d.negative:
		grouped = "-" + grouped
	return grouped


# _decimal returns the number v rounded to at most max_fraction fraction
# digits, as Intl.NumberFormat and Intl.PluralRules round it, as
# {"negative": bool, "integer": String, "fraction": String}, the digits
# before the point, without leading zeros, or "0", and those after it,
# without trailing zeros; or null for NaN or an infinity. An integer is
# exact, a float is read in its shortest decimal form, as 1.0005 rather than
# the 1.000499… that the float holds, and a half is rounded away from zero.
static func _decimal(v, max_fraction: int):
	var s: String
	if typeof(v) == TYPE_INT:
		s = str(v)
	else:
		var f := float(v)
		if is_nan(f) or is_inf(f):
			return null
		if f == 0:
			s = "-0" if _negative_zero(f) else "0"
		else:
			s = _fixed(_shortest(f))
	var negative := s.begins_with("-")
	if negative:
		s = s.substr(1)
	var point := s.find(".")
	var integer := s if point < 0 else s.substr(0, point)
	var fraction := "" if point < 0 else s.substr(point + 1)
	if fraction.length() > max_fraction:
		var up := fraction.unicode_at(max_fraction) >= 53 # "5"
		fraction = fraction.substr(0, max_fraction)
		if up:
			var rounded := _increment(integer + fraction)
			var cut := rounded.length() - fraction.length()
			integer = rounded.substr(0, cut)
			fraction = rounded.substr(cut)
	fraction = fraction.rstrip("0")
	integer = integer.lstrip("0")
	if integer == "":
		integer = "0"
	return {"negative": negative, "integer": integer, "fraction": fraction}


# _negative_zero reports whether the zero f is -0, which String.num writes
# as printf does, with its sign.
static func _negative_zero(f: float) -> bool:
	return String.num(f, 0).begins_with("-")


# _increment adds one to the decimal digits s, which may make them one
# longer, as 99 becomes 100.
static func _increment(s: String) -> String:
	var digits := s.to_ascii_buffer()
	var i := digits.size() - 1
	while i >= 0 and digits[i] == 57: # "9"
		digits[i] = 48 # "0"
		i -= 1
	if i < 0:
		return "1" + digits.get_string_from_ascii()
	digits[i] += 1
	return digits.get_string_from_ascii()


# _shortest returns the finite float f, which is not zero, in its shortest
# decimal form, as JavaScript's Number.prototype.toString finds it: the
# fewest significant digits that read back as f, the nearest to f of them,
# as {"negative": bool, "digits": String, "exponent": int}, the digits
# without trailing zeros, of the value d.ddd × 10^exponent.
#
# String.num(f, 32) writes f's value to 32 fraction digits, which, for a
# float from 1e-15 up, are more significant digits than its shortest form
# has. This rounds them to each number of significant digits in turn, up to
# 16, and String.to_float reads each back; 17 digits tell every float apart,
# so a float that no fewer read back as is its nearest 17. A float from 2^53
# up is an integer, which String.num writes with no fraction digits, so that
# its integer's digits, up to 309 of them, fit what String.num writes. A
# float below 1e-15, of which String.num shows fewer digits, and below
# 1e-32 none, is multiplied by 10^22 until it is not, and its digits are
# those of the product, each multiplication of which rounds it to the float
# nearest, so that they are its own to some 15 significant digits.
#
# String.to_float reads a decimal back as the float nearest it only while
# the decimal's digits, as an integer, are at most 2^53, and its power of ten
# at most 10^22, which Godot computes exactly; past those, it may read it as
# the float beside that one. So a float from 1e-7 below 1e21 has the digits
# that JavaScript gives it, but where a candidate of 16 digits above 2^53 is
# read back so: such a float, as 95295379.04157229, whose 16 digits to_float
# does not read back as it, may have 17 digits, or another last digit. A
# float outside that range may have other digits too. to_float reads a power
# of ten beyond 10^308 as an infinity, and so reads no decimal back as a
# float below 1e-308, nor one of 17 digits as a float below 1e-292: a float
# that no decimal is read back as has the nearest 17 of its digits, as
# 4.9406564584124666e-324 rather than JavaScript's 5e-324, which name it to
# some 15 significant digits.
static func _shortest(f: float) -> Dictionary:
	var negative := f < 0
	var a := absf(f)
	var scaled := a
	var shift := 0
	while scaled > 0 and scaled < 1e-15:
		scaled *= 1e22
		shift += 22
	var exact := String.num(scaled, 0 if scaled >= 9007199254740992.0 else 32)
	var point := exact.find(".")
	var whole := exact if point < 0 else exact.substr(0, point)
	var all := whole + ("" if point < 0 else exact.substr(point + 1))
	var lead := 0
	while lead < all.length() and all[lead] == "0":
		lead += 1
	var sig := all.substr(lead).rstrip("0")
	# a is 0.sig × 10^at.
	var at := whole.length() - lead - shift
	for p in range(1, 17):
		for c in _rounded(sig, at, p):
			if _reads_as(c[0], c[1], a):
				return {"negative": negative, "digits": c[0].rstrip("0"), "exponent": c[1] - 1}
	var nearest: Array = _rounded(sig, at, 17)[0]
	return {"negative": negative, "digits": nearest[0].rstrip("0"), "exponent": nearest[1] - 1}


# _rounded returns the decimals of p significant digits nearest to 0.sig ×
# 10^at, each as [digits, at]: sig's first p digits alone when it has no
# more, or else those and those rounded up, the nearer of the two first, and
# on a tie the even one.
static func _rounded(sig: String, at: int, p: int) -> Array:
	var down := sig.substr(0, p)
	var rest := sig.substr(p)
	if rest == "":
		return [[down, at]]
	var up := _increment(down)
	var up_at := at + (1 if up.length() > p else 0)
	if up.length() > p:
		up = up.substr(0, p)
	var up_first := rest.unicode_at(0) > 53 or rest.unicode_at(0) == 53 and rest.length() > 1 # "5"
	if rest == "5":
		up_first = down.unicode_at(p - 1) % 2 == 1
	return [[up, up_at], [down, at]] if up_first else [[down, at], [up, up_at]]


# _reads_as reports whether 0.digits × 10^at reads back as a, by
# String.to_float, within the limits that _shortest gives.
static func _reads_as(digits: String, at: int, a: float) -> bool:
	return ("0.%se%d" % [digits, at]).to_float() == a


# _fixed writes the shortest form s that _shortest returned without an
# exponent, as Go's strconv.FormatFloat(f, 'f', -1, 64) does.
static func _fixed(s: Dictionary) -> String:
	var digits: String = s.digits
	var e: int = s.exponent
	var integer: String
	var fraction: String
	if e >= 0:
		if digits.length() <= e + 1:
			integer = digits + "0".repeat(e + 1 - digits.length())
			fraction = ""
		else:
			integer = digits.substr(0, e + 1)
			fraction = digits.substr(e + 1)
	else:
		integer = "0"
		fraction = "0".repeat(-e - 1) + digits
	var out := integer
	if fraction != "":
		out += "." + fraction
	return ("-" if s.negative else "") + out


# _category returns the plural category of the decimal d in the language by
# its cardinal or ordinal rules, from the digits that are shown, as
# Intl.PluralRules does: 1 is one in English, 1.5 is many in Czech, and
# 1000003 is few in English ordinals, as in 1,000,003rd.
#
# The rules read CLDR's operands of the number's absolute value: i, the
# integer part, and v, the number of fraction digits shown, which _decimal
# leaves without trailing zeros. They read i modulo 10 and 100, and compare it
# with numbers below 10, so a larger i is read as 1000000 plus its last six
# digits, which keeps all of those, as the server reads it.
static func _category(language: String, ordinal: bool, d: Dictionary) -> String:
	var digits: String = d.integer
	var i := int(digits) if digits.length() <= 6 else 1000000 + int(digits.right(6))
	var v: int = d.fraction.length()
	if language == "en":
		if ordinal:
			if v != 0:
				return "other"
			if i % 10 == 1 and i % 100 != 11:
				return "one"
			if i % 10 == 2 and i % 100 != 12:
				return "two"
			if i % 10 == 3 and i % 100 != 13:
				return "few"
			return "other"
		return "one" if i == 1 and v == 0 else "other"
	# Czech, whose ordinals are all other.
	if ordinal:
		return "other"
	if v != 0:
		return "many"
	if i == 1:
		return "one"
	if i >= 2 and i <= 4:
		return "few"
	return "other"


# _Parser parses a message, as intl-messageformat's parser does with
# ignoreTag and requiresOtherClause.
class _Parser:
	# The characters of the syntax, by their code points.
	const LEFT_BRACE := 123
	const RIGHT_BRACE := 125
	const HASH := 35
	const APOSTROPHE := 39
	const COMMA := 44
	const COLON := 58
	const EQUALS := 61
	const LESS := 60
	const GREATER := 62
	const PLUS := 43
	const MINUS := 45
	const ZERO := 48
	const NINE := 57

	# The ranges of Unicode's Pattern_White_Space, White_Space, and
	# Pattern_Syntax, as Go's unicode package has them, which the server's
	# parser reads: no character joins or leaves them in a later version of
	# Unicode.
	const PATTERN_WHITE_SPACE := [[0x09, 0x0D], [0x20, 0x20], [0x85, 0x85], [0x200E, 0x200F], [0x2028, 0x2029]]
	const WHITE_SPACE := [
		[0x09, 0x0D], [0x20, 0x20], [0x85, 0x85], [0xA0, 0xA0], [0x1680, 0x1680], [0x2000, 0x200A],
		[0x2028, 0x2029], [0x202F, 0x202F], [0x205F, 0x205F], [0x3000, 0x3000],
	]
	const PATTERN_SYNTAX := [
		[0x21, 0x2F], [0x3A, 0x40], [0x5B, 0x5E], [0x60, 0x60], [0x7B, 0x7E], [0xA1, 0xA7], [0xA9, 0xA9],
		[0xAB, 0xAC], [0xAE, 0xAE], [0xB0, 0xB1], [0xB6, 0xB6], [0xBB, 0xBB], [0xBF, 0xBF], [0xD7, 0xD7],
		[0xF7, 0xF7], [0x2010, 0x2027], [0x2030, 0x203E], [0x2041, 0x2053], [0x2055, 0x205E],
		[0x2190, 0x245F], [0x2500, 0x2775], [0x2794, 0x2BFF], [0x2E00, 0x2E7F], [0x3001, 0x3003],
		[0x3008, 0x3020], [0x3030, 0x3030], [0xFD3E, 0xFD3F], [0xFE45, 0xFE46],
	]
	# The kinds of an argument, as the script's.
	const SIMPLE := 0
	const NUMBER := 1
	const PLURAL := 2
	const ORDINAL := 3
	const SELECT := 4
	const MAX_SAFE_INTEGER := 9007199254740991
	const UNCLOSED := "an argument is not closed with }"

	var src: String
	var pos := 0
	# error is why the message does not parse, once the parser finds out.
	var error := ""

	func _init(source: String) -> void:
		src = source

	func eof() -> bool:
		return pos >= src.length()

	# at returns the code point of the character at pos+i, or -1 past the
	# end.
	func at(i: int) -> int:
		if pos + i >= src.length():
			return -1
		return src.unicode_at(pos + i)

	func fail(why: String) -> void:
		if error == "":
			error = why

	func is_in(c: int, ranges: Array) -> bool:
		for r in ranges:
			if c >= r[0] and c <= r[1]:
				return true
		return false

	func skip_space() -> void:
		while not eof() and is_in(at(0), PATTERN_WHITE_SPACE):
			pos += 1

	# accept consumes the character c if it is next.
	func accept(c: int) -> bool:
		if at(0) != c:
			return false
		pos += 1
		return true

	# quoted writes the character c for a message, or the end.
	func quoted(c: int) -> String:
		if c < 0:
			return "the end"
		return "\"%s\"" % char(c)

	# identifier reads an argument name, an argument type, or a selector:
	# characters that are neither white space nor pattern syntax, which
	# includes most ASCII punctuation, such as - and ., but not _.
	func identifier() -> String:
		var start := pos
		while not eof():
			var c := at(0)
			if is_in(c, WHITE_SPACE) or is_in(c, PATTERN_SYNTAX):
				break
			pos += 1
		return src.substr(start, pos - start)

	# in_plural reports whether # is the number in a message of the kind of
	# argument parent, which it is directly in a plural's or selectordinal's
	# options only.
	func in_plural(parent: int) -> bool:
		return parent == PLURAL or parent == ORDINAL

	# message reads a message up to the end of the source or, nested in an
	# option (nesting > 0), up to the "}" that closes it.
	func message(nesting: int, parent: int) -> Array:
		var out := []
		var text := ""
		while not eof() and error == "":
			var c := at(0)
			if c == LEFT_BRACE:
				if text != "":
					out.append(text)
					text = ""
				var arg := argument(nesting)
				if error != "":
					return []
				out.append(arg)
			elif c == RIGHT_BRACE and nesting > 0:
				break
			elif c == HASH and in_plural(parent):
				if text != "":
					out.append(text)
					text = ""
				pos += 1
				out.append({"pound": true})
			elif c == APOSTROPHE:
				text += quote(parent)
			else:
				# Everything else is text, "}" at the top level and "<"
				# included: tags are not parsed.
				text += char(c)
				pos += 1
		if error != "":
			return []
		if text != "":
			out.append(text)
		return out

	# quote reads an apostrophe at pos and what it quotes: two apostrophes in
	# a row are one, and an apostrophe before a character that would
	# otherwise be syntax quotes the text up to the next lone apostrophe, or
	# to the end. Any other apostrophe is itself.
	func quote(parent: int) -> String:
		var next := at(1)
		if next == APOSTROPHE:
			pos += 2
			return "'"
		if next == HASH:
			if not in_plural(parent):
				pos += 1
				return "'"
		elif next != LEFT_BRACE and next != RIGHT_BRACE and next != LESS and next != GREATER:
			pos += 1
			return "'"
		pos += 1 # the apostrophe
		var b := char(at(0))
		pos += 1
		while not eof():
			var c := at(0)
			if c == APOSTROPHE:
				if at(1) != APOSTROPHE:
					pos += 1 # the closing apostrophe
					break
				pos += 1 # the first of two
			b += char(c)
			pos += 1
		return b

	# argument reads an argument, from its "{" to its "}".
	func argument(nesting: int) -> Dictionary:
		pos += 1 # {
		skip_space()
		if eof():
			fail(UNCLOSED)
			return {}
		if at(0) == RIGHT_BRACE:
			fail("an argument has no name")
			return {}
		var name := identifier()
		if name == "":
			fail("an argument name cannot start with %s" % quoted(at(0)))
			return {}
		skip_space()
		if eof():
			fail(UNCLOSED)
			return {}
		var arg := {"name": name, "kind": SIMPLE, "integer": false, "offset": 0, "options": []}
		if accept(RIGHT_BRACE):
			return arg
		if not accept(COMMA):
			fail("the argument %s is followed by %s, not , or }" % [name, quoted(at(0))])
			return {}
		skip_space()
		if eof():
			fail(UNCLOSED)
			return {}
		var type := identifier()
		if type == "":
			fail("the argument %s has no type after its comma" % name)
		elif type == "number" or type == "date" or type == "time":
			number_argument(arg, type)
		elif type == "plural" or type == "selectordinal" or type == "select":
			arg.kind = {"plural": PLURAL, "selectordinal": ORDINAL, "select": SELECT}[type]
			choice_argument(arg, nesting, type)
		else:
			fail(("the argument %s has the type \"%s\", which is not number, plural, selectordinal, " +
					"or select") % [name, type])
		if error != "":
			return {}
		return arg

	# number_argument reads the rest of a number, date, or time argument,
	# after its type.
	func number_argument(arg: Dictionary, type: String) -> void:
		var name: String = arg.name
		skip_space()
		var style := ""
		if accept(COMMA):
			skip_space()
			style = simple_style()
			if error != "":
				return
			style = trim_right_space(style)
			if style == "":
				fail("the argument %s has no style after its second comma" % name)
				return
		if not accept(RIGHT_BRACE):
			fail(UNCLOSED)
			return
		if type != "number":
			fail("the argument %s is a %s, which the addon cannot format" % [name, type])
			return
		if style == "integer":
			arg.integer = true
		elif style != "":
			fail(("the argument %s has the number style \"%s\", which the addon cannot format; it " +
					"formats {%s, number} and {%s, number, integer}") % [name, style, name, name])
			return
		arg.kind = NUMBER

	# choice_argument reads the rest of a plural, selectordinal, or select,
	# after its type.
	func choice_argument(arg: Dictionary, nesting: int, type: String) -> void:
		var name: String = arg.name
		skip_space()
		if not accept(COMMA):
			fail("the %s %s has no comma before its options" % [type, name])
			return
		skip_space()
		var selector := identifier()
		if arg.kind != SELECT and selector == "offset":
			if not accept(COLON):
				fail("the offset of %s has no colon" % name)
				return
			skip_space()
			var n := integer()
			if error != "":
				error = "the offset of %s: %s" % [name, error]
				return
			arg.offset = n
			skip_space()
			selector = identifier()
		options(nesting, arg, selector)
		if error != "":
			return
		if not accept(RIGHT_BRACE):
			fail(UNCLOSED)

	# trim_right_space returns s without the white space at its end, as Go's
	# unicode.IsSpace has it.
	func trim_right_space(s: String) -> String:
		var end := s.length()
		while end > 0 and (is_in(s.unicode_at(end - 1), WHITE_SPACE)):
			end -= 1
		return s.substr(0, end)

	# simple_style reads the style of a number, date, or time argument, up to
	# its closing "}": quoted text, and braces in pairs, are part of it.
	func simple_style() -> String:
		var start := pos
		var depth := 0
		while not eof():
			var c := at(0)
			if c == APOSTROPHE:
				pos += 1
				var end := pos
				while end < src.length() and src.unicode_at(end) != APOSTROPHE:
					end += 1
				if end == src.length():
					fail("an argument style has an apostrophe that is not closed")
					return ""
				pos = end + 1
				continue
			if c == LEFT_BRACE:
				depth += 1
			elif c == RIGHT_BRACE:
				if depth == 0:
					return src.substr(start, pos - start)
				depth -= 1
			pos += 1
		return src.substr(start, pos - start)

	# integer reads an integer with an optional sign, which must be a safe
	# integer in JavaScript.
	func integer() -> int:
		var start := pos
		var negative := false
		if not accept(PLUS):
			negative = accept(MINUS)
		var digits := pos
		while not eof() and at(0) >= ZERO and at(0) <= NINE:
			pos += 1
		if pos == digits:
			fail("expected a number")
			return 0
		var magnitude := src.substr(digits, pos - digits).lstrip("0")
		if magnitude.length() > 16 or magnitude.to_int() > MAX_SAFE_INTEGER:
			fail("the number %s is too large" % src.substr(start, pos - start))
			return 0
		return -magnitude.to_int() if negative else magnitude.to_int()

	# options reads the options of a plural, selectordinal, or select, whose
	# first selector has been read.
	func options(nesting: int, arg: Dictionary, selector: String) -> void:
		var name: String = arg.name
		var seen := {}
		while true:
			if selector == "":
				if arg.kind == SELECT or at(0) != EQUALS:
					break
				var start := pos
				pos += 1
				integer()
				if error != "":
					error = "an exact match of %s: %s" % [name, error]
					return
				selector = src.substr(start, pos - start)
			if seen.has(selector):
				fail("%s has the option %s twice" % [name, selector])
				return
			seen[selector] = true
			skip_space()
			if not accept(LEFT_BRACE):
				fail("the option %s of %s has no message in braces" % [selector, name])
				return
			var msg := message(nesting + 1, arg.kind)
			if error != "":
				return
			if not accept(RIGHT_BRACE):
				fail("the option %s of %s is not closed with }" % [selector, name])
				return
			arg.options.append([selector, msg])
			skip_space()
			selector = identifier()
		if arg.options.is_empty():
			fail("%s has no options" % name)
		elif not seen.has("other"):
			fail("%s has no other option" % name)
