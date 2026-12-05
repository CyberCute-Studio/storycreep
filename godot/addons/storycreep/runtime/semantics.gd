@tool
extends RefCounted

## The numeric and string semantics of the expression language (PRD §5.8.9,
## plan note N110), which the Go, TypeScript, and GDScript evaluators share, so
## that the three give the same result for the same expression where a
## platform's own operations differ: a string converts to a number by an exact
## grammar, and to the double nearest it, correctly rounded, which Godot's
## String.to_float() and JSON are not (they keep 18 digits and multiply by
## powers of 10 that are themselves rounded); a float is written as the
## shortest decimal that reads as it again, as JavaScript's String writes it,
## which Godot's str() is not; and a string is cased and trimmed by the tables
## of one version of Unicode (unicode_tables.gd), not by String.to_upper(). The
## Go twin is server/internal/semantics, and the expression corpus,
## schema/expr-corpus, holds the cases of each rule.
##
## A number's conversions are computed exactly, with integers of any size that
## this script keeps as arrays of 28-bit limbs, least significant first,
## whenever the double's own arithmetic could round more than once: a decimal
## of at most 15 digits times a power of 10 of at most 22, which a double holds
## exactly, is one multiplication or division of two exact doubles, which
## rounds once, and every other is a division of two integers, whose
## quotient's bits and remainder say how it rounds. The shortest decimal of a
## double is that of Burger and Dybvig's free-format algorithm (1996), with
## the digit nearest the double last.
##
## Values are those of the language: a bool, an int within ±MAX_INT, a finite
## float other than -0.0, and a String of code points, which Godot's String
## holds as UTF-32, so that length() and unicode_at() count and read code
## points, and < compares them.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const UnicodeTables := preload("unicode_tables.gd")

## The greatest int, 2^53 − 1, and the least, its negation (§5.8.9).
const MAX_INT := 9007199254740991
## The most code points of a string (§5.8.1, §5.8.3).
const MAX_STRING := 4096
## The most digits after the point of a format specifier (FR-TEXT-02).
const MAX_DECIMALS := 6

## The runtime errors of the operations (§5.8.7).
const INTEGER_OVERFLOW := "integer_overflow"
const FLOAT_NOT_FINITE := "float_not_finite"
const DIVISION_BY_ZERO := "division_by_zero"
const CONVERSION_FAILED := "conversion_failed"
const STRING_TOO_LONG := "string_too_long"

## The powers of 10 that a double holds exactly, 10^0 to 10^22, by power.
const POW10 := [1.0, 10.0, 100.0, 1000.0, 10000.0, 100000.0, 1000000.0, 10000000.0, 100000000.0,
	1000000000.0, 10000000000.0, 100000000000.0, 1000000000000.0, 10000000000000.0, 100000000000000.0,
	1000000000000000.0, 10000000000000000.0, 100000000000000000.0, 1000000000000000000.0, 1e19, 1e20, 1e21,
	1e22]

# The bits of a limb of a big integer, and the limb's mask.
const _LIMB := 28
const _MASK := (1 << 28) - 1
# The powers of 10 by which a big integer is multiplied, 10^0 to 10^9, as
# ints.
const _POW10_INT := [1, 10, 100, 1000, 10000, 100000, 1000000, 10000000, 100000000, 1000000000]
# The most significant digits of a decimal that a conversion reads: more
# than the 768 that the exact value of a double, or of a point halfway
# between two, has, so that two decimals whose first _MAX_DIGITS digits are
# the same, and whose others are all 0 or not all 0, read as one double, as
# Go's semantics.nearest reads them.
const _MAX_DIGITS := 800
# The bits of a double: its fraction, and the bit of its implicit 1.
const _FRACTION := (1 << 52) - 1
const _HIDDEN := 1 << 52


## Reports whether n is within ±MAX_INT, an int of the language (§5.8.9),
## compared with each bound, as absi() is not: absi() of the least int64 is
## that int64 itself, below 0.
static func is_int(n: int) -> bool:
	return n >= -MAX_INT and n <= MAX_INT


## Returns v as to_string writes it (§5.8.9): a bool as true or false, an
## int as a plain decimal, a float as format_float writes it, and a string as
## it is; "" of anything else, which no value of the language is.
static func to_text(v) -> String:
	match typeof(v):
		TYPE_BOOL:
			return "true" if v else "false"
		TYPE_INT:
			return str(v)
		TYPE_FLOAT:
			return format_float(v)
		TYPE_STRING:
			return v
	return ""


## Returns v as a text's value reference shows it (FR-TEXT-02): as to_text
## writes it, or, where decimals is from 0 to MAX_DECIMALS and v a number, as
## format_fixed writes it of decimals digits. A decimals below 0 is none.
static func interpolate(v, decimals: int) -> String:
	if decimals >= 0 and typeof(v) == TYPE_INT:
		return format_fixed(float(v), decimals)
	if decimals >= 0 and typeof(v) == TYPE_FLOAT:
		return format_fixed(v, decimals)
	return to_text(v)


## Returns f, a finite double, as to_string writes a float (§5.8.9): the
## shortest decimal that reads as f again, with . as its point, in positional
## notation for a magnitude from 1e-6 to less than 1e21, with one digit after
## the point for an integral value, as 2.0, and otherwise as the shortest
## digits, with a point after the first only when there are more, e, the
## exponent's sign, and the exponent without leading zeros, as 1e+21 or
## 1.5e-7, as JavaScript's String writes them. 0.0 and -0.0 are 0.0.
static func format_float(f: float) -> String:
	if f == 0.0:
		return "0.0"
	var a := absf(f)
	var shortest := _shortest(a)
	var digits: String = shortest[0]
	var k: int = shortest[1]
	var sign := "-" if f < 0.0 else ""
	if a >= 1e-6 and a < 1e21:
		if k <= 0:
			return sign + "0." + "0".repeat(-k) + digits
		if k < digits.length():
			return sign + digits.substr(0, k) + "." + digits.substr(k)
		return sign + digits + "0".repeat(k - digits.length()) + ".0"
	var mantissa := digits.substr(0, 1)
	if digits.length() > 1:
		mantissa += "." + digits.substr(1)
	return sign + mantissa + "e" + ("+" if k - 1 >= 0 else "-") + str(absi(k - 1))


## Returns f, a finite double, as a text value reference whose format
## specifier is decimals digits shows a number (FR-TEXT-02, §5.8.9): the
## decimal that format_float writes, rounded half away from zero to decimals
## digits after the point, in positional notation however large or small it
## is, with exactly decimals digits after the point, and without a point when
## decimals is 0, and without a sign when it rounds to zero, so that 1.005,
## whose double is a little less than 1.005, shows as 1.01 with 2 digits. A
## decimals beyond 0 to MAX_DECIMALS is the nearer of the two.
static func format_fixed(f: float, decimals: int) -> String:
	decimals = clampi(decimals, 0, MAX_DECIMALS)
	# The shortest digits of |f|, the first of which stands for 10^e.
	var digits := "0"
	var e := 0
	if f != 0.0:
		var shortest := _shortest(absf(f))
		digits = shortest[0]
		e = int(shortest[1]) - 1
	# The digits down to 10^-decimals, rounded up when the first digit after
	# them is 5 or more: a tie is rounded away from zero, which for |f| is up.
	var keep := e + 1 + decimals
	var kept := ""
	if keep < 0:
		kept = ""
	elif keep >= digits.length():
		kept = digits + "0".repeat(keep - digits.length())
	elif digits.unicode_at(keep) >= 53:
		kept = _increment(digits.substr(0, keep))
	else:
		kept = digits.substr(0, keep)
	kept = kept.lstrip("0")
	var sign := "-" if f < 0.0 and kept != "" else ""
	if kept.length() <= decimals:
		kept = "0".repeat(decimals + 1 - kept.length()) + kept
	var whole := kept.substr(0, kept.length() - decimals)
	if decimals == 0:
		return sign + whole
	return sign + whole + "." + kept.substr(kept.length() - decimals)


## Returns [the int that s writes, ""], as to_int reads a string (§5.8.4,
## §5.8.9): s is exactly [+-]?[0-9]+, of ASCII digits and nothing else, or it
## returns [0, CONVERSION_FAILED], and its value is within ±MAX_INT, however
## many leading zeros it has, or it returns [0, INTEGER_OVERFLOW]. "-0" is 0.
static func parse_int(s: String) -> Array:
	var negative := s.begins_with("-")
	var body := s.substr(1) if negative or s.begins_with("+") else s
	if not _is_digits(body):
		return [0, CONVERSION_FAILED]
	var digits := body.lstrip("0")
	# MAX_INT has 16 digits, which an int64 holds with room to spare.
	if digits.length() > 16:
		return [0, INTEGER_OVERFLOW]
	var n := digits.to_int() if digits != "" else 0
	if n > MAX_INT:
		return [0, INTEGER_OVERFLOW]
	return [-n if negative else n, ""]


## Returns [the float that s writes, ""], as to_float reads a string (§5.8.4,
## §5.8.9): s is exactly [+-]?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?, or it
## returns [0.0, CONVERSION_FAILED], and its value is the double nearest it,
## correctly rounded, half to even, however many digits it has and however
## large its exponent, or it returns [0.0, FLOAT_NOT_FINITE] when that is
## beyond a double's range. A value too small for a double is 0.0, or the
## subnormal nearest it, and -0 is 0.0. The grammar is checked before
## anything converts, so that no leniency of Godot's String.to_float(), which
## reads "3abc" as 3.0, is reached.
static func parse_float(s: String) -> Array:
	if not is_float_form(s):
		return [0.0, CONVERSION_FAILED]
	var f = _nearest(s)
	if f == null:
		return [0.0, FLOAT_NOT_FINITE]
	return [0.0 if f == 0.0 else f, ""]


## Reports whether s is of the grammar of a string that to_float reads,
## [+-]?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?, over the whole of it: no white
## space, no inf or nan, no hexadecimal, no _ between digits, no point without
## digits on both sides of it, and nothing after it.
static func is_float_form(s: String) -> bool:
	var n := s.length()
	var i := 0
	if i < n and (s.unicode_at(i) == 43 or s.unicode_at(i) == 45):
		i += 1
	var start := i
	while i < n and _is_digit(s.unicode_at(i)):
		i += 1
	if i == start:
		return false
	if i < n and s.unicode_at(i) == 46:
		i += 1
		var fraction := i
		while i < n and _is_digit(s.unicode_at(i)):
			i += 1
		if i == fraction:
			return false
	if i < n and (s.unicode_at(i) == 101 or s.unicode_at(i) == 69):
		i += 1
		if i < n and (s.unicode_at(i) == 43 or s.unicode_at(i) == 45):
			i += 1
		var exponent := i
		while i < n and _is_digit(s.unicode_at(i)):
			i += 1
		if i == exponent:
			return false
	return i == n


## Returns the number of code points of s, as len counts them (§5.8.4).
static func length_of(s: String) -> int:
	return s.length()


## Returns -1, 0, or 1 as a is before, equal to, or after b in the
## lexicographic order of their code points (§5.8.3, §5.8.9), which Godot's
## < of two Strings, of UTF-32, is: the string of U+FFFF is before "😀".
static func compare(a: String, b: String) -> int:
	if a == b:
		return 0
	return -1 if a < b else 1


## Reports whether s holds sub, starts with prefix, or ends with suffix, as
## contains, starts_with, and ends_with do (§5.8.4), comparing code points.
## Every string holds "", which Godot's find does not find.
static func contains(s: String, sub: String) -> bool:
	return sub == "" or s.find(sub) >= 0


static func starts_with(s: String, prefix: String) -> bool:
	return prefix == "" or s.begins_with(prefix)


static func ends_with(s: String, suffix: String) -> bool:
	return suffix == "" or s.ends_with(suffix)


## Returns s with each code point mapped to its simple uppercase mapping, as
## upper does (§5.8.4, §5.8.9), by the tables of unicode_tables.gd rather
## than by Godot's String.to_upper(), so that upper("ß") is "ß" and a string's
## length never changes. lower maps to the simple lowercase mapping alike.
static func upper(s: String) -> String:
	return _map_case(s, UnicodeTables.UPPER)


static func lower(s: String) -> String:
	return _map_case(s, UnicodeTables.LOWER)


## Returns s without the code points of White_Space, of unicode_tables.gd,
## that it starts or ends with, as trim does (§5.8.4, §5.8.9): neither U+FEFF
## nor U+200B is of it.
static func trim(s: String) -> String:
	var n := s.length()
	var first := 0
	while first < n and is_white_space(s.unicode_at(first)):
		first += 1
	var end := n
	while end > first and is_white_space(s.unicode_at(end - 1)):
		end -= 1
	return s.substr(first, end - first)


## Reports whether the code point c is of White_Space, of unicode_tables.gd,
## whose ranges are in their order, so that the first that ends at c or after
## it says.
static func is_white_space(c: int) -> bool:
	var ranges: Array = UnicodeTables.WHITE_SPACE
	for i in range(0, ranges.size(), 2):
		if c <= ranges[i + 1]:
			return c >= ranges[i]
	return false


## Returns the bits of the double f, as an int, the sign bit its own.
static func bits_of(f: float) -> int:
	var b := PackedByteArray()
	b.resize(8)
	b.encode_double(0, f)
	return b.decode_s64(0)


## Returns the double of the bits, as bits_of returns them.
static func double_of(bits: int) -> float:
	var b := PackedByteArray()
	b.resize(8)
	b.encode_s64(0, bits)
	return b.decode_double(0)


# _map_case returns s with each code point that table maps mapped, and s
# itself when it maps none, as UTF-32 that Godot reads into a String, so that
# no code point is built as a String of its own.
static func _map_case(s: String, table: Dictionary) -> String:
	var n := s.length()
	var first := 0
	while first < n and not table.has(s.unicode_at(first)):
		first += 1
	if first == n:
		return s
	var points := PackedInt32Array()
	points.resize(n)
	for i in n:
		var c := s.unicode_at(i)
		points[i] = table.get(c, c) if i >= first else c
	return points.to_byte_array().get_string_from_utf32()


static func _is_digit(c: int) -> bool:
	return c >= 48 and c <= 57


# _is_digits reports whether s is one or more ASCII digits.
static func _is_digits(s: String) -> bool:
	if s == "":
		return false
	for i in s.length():
		if not _is_digit(s.unicode_at(i)):
			return false
	return true


# _increment returns the decimal digits n, which may be none, plus one.
static func _increment(n: String) -> String:
	var points := n.to_ascii_buffer()
	for i in range(points.size() - 1, -1, -1):
		if points[i] < 57:
			points[i] += 1
			return points.get_string_from_ascii()
		points[i] = 48
	return "1" + points.get_string_from_ascii()


# _nearest returns s, a string of the grammar that is_float_form checks, as
# the double nearest it, 0.0 for one too small for a double, or null for one
# beyond a double's range, however many digits it has and however large its
# exponent, as Go's semantics.nearest reads it: its digits without the zeros
# around them, at most _MAX_DIGITS of them and then a 1 standing for the
# rest, when any of the rest is not 0, which reads as the same double, as
# 0.ddd times 10 to the power of point.
static func _nearest(s: String):
	var negative := s.begins_with("-")
	var body := s.substr(1) if negative or s.begins_with("+") else s
	var mantissa := body
	var exponent := ""
	var e_at := body.find("e")
	if e_at < 0:
		e_at = body.find("E")
	if e_at >= 0:
		mantissa = body.substr(0, e_at)
		exponent = body.substr(e_at + 1)
	var whole := mantissa
	var fraction := ""
	var point_at := mantissa.find(".")
	if point_at >= 0:
		whole = mantissa.substr(0, point_at)
		fraction = mantissa.substr(point_at + 1)
	# The digits of whole and of fraction, from the first that is not 0, are
	# lead and then tail.
	var lead := whole.lstrip("0")
	var tail := fraction if lead != "" else fraction.lstrip("0")
	var digits := lead.length() + tail.length()
	var significant := lead + tail
	if significant.length() > _MAX_DIGITS:
		var rest := significant.substr(_MAX_DIGITS)
		significant = significant.substr(0, _MAX_DIGITS)
		if rest.lstrip("0") != "":
			significant += "1"
		else:
			significant = significant.rstrip("0")
	else:
		significant = significant.rstrip("0")
	if significant == "":
		return 0.0
	var e := 0
	if exponent != "":
		var negative_exponent := exponent.begins_with("-")
		var magnitude := exponent.substr(1) if negative_exponent or exponent.begins_with("+") else exponent
		magnitude = magnitude.lstrip("0")
		# An exponent of more than 9 digits brings no digits that a string
		# holds back within a double's range.
		e = 1000000000 if magnitude.length() > 9 else (magnitude.to_int() if magnitude != "" else 0)
		if negative_exponent:
			e = -e
	# The value is 0.significant times 10 to the power of point: at least
	# 1e310, past a double's range, if point is more than 310, and less than
	# 1e-400, which rounds to 0, if it is less than -400.
	var point := digits - fraction.length() + e
	if point > 310:
		return null
	if point < -400:
		return 0.0
	var f = _decimal(significant, point - significant.length())
	if f == null:
		return null
	return -f if negative else f


# _decimal returns the double nearest n times 10^k, n a string of digits
# that does not start with 0, or null where it is beyond a double's range.
static func _decimal(n: String, k: int):
	var size := n.length()
	if size <= 15 and absi(k) <= 22:
		# n and 10^|k| are exact doubles, whose product or quotient rounds
		# once.
		var m := float(n.to_int())
		return m * POW10[k] if k >= 0 else m / POW10[-k]
	if size <= 15 and k > 22 and size + k - 22 <= 15:
		# n times 10^(k − 22) is an int of at most 15 digits, exact.
		return float(n.to_int() * int(POW10[k - 22])) * POW10[22]
	var a := _big_of_digits(n)
	var b := _big(1)
	if k >= 0:
		_mul_pow10(a, k)
	else:
		_mul_pow10(b, -k)
	return _ratio(a, b)


# _ratio returns the double nearest a / b, two big integers above 0,
# correctly rounded, half to even, or null where it is beyond a double's
# range: its binary exponent E, such that 2^E ≤ a / b < 2^(E + 1), and then
# its p bits, 53 of a normal double and fewer of a subnormal, the quotient of
# a times 2^t by b, whose remainder says how it rounds.
static func _ratio(a: PackedInt64Array, b: PackedInt64Array):
	var e := _bit_length(a) - _bit_length(b)
	var at_least: bool
	if e >= 0:
		at_least = _compare(a, _shifted(b, e)) >= 0
	else:
		at_least = _compare(_shifted(a, -e), b) >= 0
	var binary := e if at_least else e - 1
	if binary > 1023:
		return null
	if binary < -1075:
		return 0.0
	if binary == -1075:
		# a / b is from half the least subnormal to less than it: half, a tie,
		# rounds to the even 0.0, and more to the least subnormal.
		return 0.0 if _compare(_shifted(a, 1075), b) == 0 else double_of(1)
	var p := 53 if binary >= -1022 else binary + 1075
	var t := p - 1 - binary
	var numerator := a.duplicate()
	var denominator := b.duplicate()
	if t >= 0:
		numerator = _shifted(a, t)
	else:
		denominator = _shifted(b, -t)
	# The quotient's p bits, from its highest, by long division.
	var q := 0
	var d := _shifted(denominator, p - 1)
	for bit in range(p - 1, -1, -1):
		q <<= 1
		if _compare(numerator, d) >= 0:
			_subtract(numerator, d)
			q |= 1
		if bit > 0:
			_halve(d)
	var half := _compare(_shifted(numerator, 1), denominator)
	if half > 0 or half == 0 and q & 1 == 1:
		q += 1
	if binary < -1022:
		# A subnormal's bits are its quotient, which rounding may carry to
		# 2^52, the least normal double's bits.
		return double_of(q)
	if q == 1 << 53:
		q = 1 << 52
		binary += 1
		if binary > 1023:
			return null
	return double_of(((binary + 1023) << 52) | (q & _FRACTION))


# _shortest returns the shortest digits of v, a finite double above 0, that
# read as v again, the last of them the nearest to v of those that do, and
# the power k of 10 that they are written at: v is about 0.digits times
# 10^k. A whole v below 2^53 is its own digits, which no shorter decimal reads
# as; any other is Burger and Dybvig's free-format algorithm, of exact
# integers: r / s is v scaled to [0.1, 1), m+ and m- the gaps to the points
# halfway to its neighbours, scaled alike, and each digit the next of r / s,
# until the digits read as v. The points halfway are v's own when its bits
# are even, as a reader that rounds half to even reads them.
static func _shortest(v: float) -> Array:
	if v < 9007199254740992.0 and v == floorf(v):
		var whole := str(int(v))
		return [whole.rstrip("0"), whole.length()]
	var bits := bits_of(v)
	var biased := (bits >> 52) & 0x7FF
	var f := bits & _FRACTION
	var e := -1074
	if biased > 0:
		f |= _HIDDEN
		e = biased - 1075
	var even := f % 2 == 0
	var r: PackedInt64Array
	var s: PackedInt64Array
	var plus: PackedInt64Array
	var minus: PackedInt64Array
	if e >= 0:
		if f != _HIDDEN:
			r = _shifted(_big(f), e + 1)
			s = _big(2)
			plus = _shifted(_big(1), e)
			minus = _shifted(_big(1), e)
		else:
			# The gap below a power of 2 is half the gap above it.
			r = _shifted(_big(f), e + 2)
			s = _big(4)
			plus = _shifted(_big(1), e + 1)
			minus = _shifted(_big(1), e)
	elif biased <= 1 or f != _HIDDEN:
		r = _big(f * 2)
		s = _shifted(_big(1), 1 - e)
		plus = _big(1)
		minus = _big(1)
	else:
		r = _big(f * 4)
		s = _shifted(_big(1), 2 - e)
		plus = _big(2)
		minus = _big(1)
	# k, the power of 10 of v's first digit plus one, estimated no greater
	# than it, and then corrected by the fix-up.
	var k := int(ceil(log(v) / log(10.0) - 1e-10))
	if k >= 0:
		_mul_pow10(s, k)
	else:
		_mul_pow10(r, -k)
		_mul_pow10(plus, -k)
		_mul_pow10(minus, -k)
	var high := _compare(_sum(r, plus), s)
	if high > 0 or even and high == 0:
		k += 1
	else:
		_mul_small(r, 10)
		_mul_small(plus, 10)
		_mul_small(minus, 10)
	var digits := PackedByteArray()
	while true:
		var d := 0
		while _compare(r, s) >= 0:
			_subtract(r, s)
			d += 1
		var low_cmp := _compare(r, minus)
		var low := low_cmp < 0 or even and low_cmp == 0
		var high_cmp := _compare(_sum(r, plus), s)
		var high_ok := high_cmp > 0 or even and high_cmp == 0
		if not low and not high_ok:
			digits.append(48 + d)
			_mul_small(r, 10)
			_mul_small(plus, 10)
			_mul_small(minus, 10)
			continue
		if low and high_ok:
			# Both d and d + 1 read as v: the nearer to it, and of a tie, the
			# even one, as JavaScript's String picks.
			var c := _compare(_shifted(r, 1), s)
			if c > 0 or c == 0 and d % 2 == 1:
				d += 1
		elif high_ok:
			d += 1
		digits.append(48 + d)
		break
	return [digits.get_string_from_ascii(), k]


# The big integers: PackedInt64Arrays of 28-bit limbs, least significant
# first, without a leading limb of 0, and none for 0.

# _big returns the big integer of n, from 0 to 2^62.
static func _big(n: int) -> PackedInt64Array:
	var a := PackedInt64Array()
	while n > 0:
		a.append(n & _MASK)
		n >>= _LIMB
	return a


# _big_of_digits returns the big integer of the decimal digits n, nine at a
# time.
static func _big_of_digits(n: String) -> PackedInt64Array:
	var a := PackedInt64Array()
	var at := 0
	var first := n.length() % 9
	if first == 0:
		first = 9
	while at < n.length():
		var size := first if at == 0 else 9
		_mul_small(a, _POW10_INT[size])
		_add_small(a, n.substr(at, size).to_int())
		at += size
	return a


# _mul_small multiplies a by m, from 0 to 2^31, in place.
static func _mul_small(a: PackedInt64Array, m: int) -> void:
	var carry := 0
	for i in a.size():
		var t: int = a[i] * m + carry
		a[i] = t & _MASK
		carry = t >> _LIMB
	while carry > 0:
		a.append(carry & _MASK)
		carry >>= _LIMB
	_trim(a)


# _add_small adds m, from 0 to 2^31, to a, in place.
static func _add_small(a: PackedInt64Array, m: int) -> void:
	var carry := m
	var i := 0
	while carry > 0:
		if i == a.size():
			a.append(0)
		var t: int = a[i] + carry
		a[i] = t & _MASK
		carry = t >> _LIMB
		i += 1


# _mul_pow10 multiplies a by 10^k, k ≥ 0, in place.
static func _mul_pow10(a: PackedInt64Array, k: int) -> void:
	while k >= 9:
		_mul_small(a, _POW10_INT[9])
		k -= 9
	if k > 0:
		_mul_small(a, _POW10_INT[k])


# _shifted returns a times 2^bits, bits ≥ 0.
static func _shifted(a: PackedInt64Array, bits: int) -> PackedInt64Array:
	var out := PackedInt64Array()
	if a.is_empty():
		return out
	out.resize(bits / _LIMB)
	out.fill(0)
	out.append_array(a)
	_mul_small(out, 1 << (bits % _LIMB))
	return out


# _halve divides a by 2, in place, dropping its lowest bit.
static func _halve(a: PackedInt64Array) -> void:
	var n := a.size()
	for i in n:
		var next: int = a[i + 1] if i + 1 < n else 0
		a[i] = (a[i] >> 1) | ((next & 1) << (_LIMB - 1))
	_trim(a)


# _sum returns a + b.
static func _sum(a: PackedInt64Array, b: PackedInt64Array) -> PackedInt64Array:
	var out := PackedInt64Array()
	var carry := 0
	for i in maxi(a.size(), b.size()):
		var t: int = (a[i] if i < a.size() else 0) + (b[i] if i < b.size() else 0) + carry
		out.append(t & _MASK)
		carry = t >> _LIMB
	if carry > 0:
		out.append(carry)
	return out


# _subtract subtracts b from a, in place, a being at least b.
static func _subtract(a: PackedInt64Array, b: PackedInt64Array) -> void:
	var borrow := 0
	for i in a.size():
		var t: int = a[i] - (b[i] if i < b.size() else 0) - borrow
		borrow = 1 if t < 0 else 0
		a[i] = t + (1 << _LIMB) if t < 0 else t
		if i >= b.size() and borrow == 0:
			break
	_trim(a)


# _compare returns -1, 0, or 1 as a is less than, equal to, or greater than
# b.
static func _compare(a: PackedInt64Array, b: PackedInt64Array) -> int:
	if a.size() != b.size():
		return -1 if a.size() < b.size() else 1
	for i in range(a.size() - 1, -1, -1):
		if a[i] != b[i]:
			return -1 if a[i] < b[i] else 1
	return 0


# _bit_length returns the number of bits of a, 0 for 0.
static func _bit_length(a: PackedInt64Array) -> int:
	if a.is_empty():
		return 0
	var top: int = a[a.size() - 1]
	var bits := 0
	while top > 0:
		bits += 1
		top >>= 1
	return (a.size() - 1) * _LIMB + bits


# _trim drops the leading limbs of 0 of a, in place.
static func _trim(a: PackedInt64Array) -> void:
	var n := a.size()
	while n > 0 and a[n - 1] == 0:
		n -= 1
	a.resize(n)
