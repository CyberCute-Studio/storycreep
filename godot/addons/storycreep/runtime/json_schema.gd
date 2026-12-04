@tool
extends RefCounted

## A validator of JSON against a JSON Schema of the published format (PRD
## §6, FR-GODOT-04): a document of a version that the registry reads
## (schema_versions.gd), of draft 2020-12, of the keywords that KEYWORDS
## lists, which are those that the format's schemas use, and a test of the
## addon holds every registered schema to (test_json_schema.gd). Validate
## (editor/validate/validate.gd) checks each file of a snapshot with it. The
## runtime's loader does not, which checks what the runtime runs on as a
## game loads a board, in a fraction of the time (loader.gd, plan note N109).
##
## A value is checked against the schema as draft 2020-12 checks it, but:
##
## - null is refused wherever it is, whatever the schema says, as §6.2 says
##   that the format never holds it;
## - a pattern's $ anchors at the end of the string alone, \z, as ECMA-262's
##   does, and not before a line feed at its end, as Godot's RegEx, which is
##   PCRE2's, would read it;
## - a number is an integer where it is a whole number, of a float as
##   Godot's JSON reads it or of an int, as JSON Schema says, and compared
##   with minimum and maximum as a double;
## - a string's length is of its code points, as Godot's String counts them.
##
## The check walks the value with a stack of its own, never by recursion, so
## that a value nested deep, as an AST of 64 levels, or one of many levels
## under a key that the format does not define, which AnyValue takes,
## overflows no thread's stack, whose size Godot does not set: macOS gives
## one 512 KiB. A oneOf is resolved by what each of its forms requires of the
## value itself, its type, and the properties that it requires and their
## const values, and those that it forbids, as each form of the format's
## oneOfs has its own: the value is then checked against the one form that
## takes it, on the same stack; only where two forms take it so, as a text's
## value segment of a variable's or of an attribute's, are both checked in
## full, each on a stack of its own, and it passes if exactly one passes.
##
## The first problem that the check finds is its result, in the order of the
## value's own keys and items, an object's names that propertyNames refuses
## before its members' values: UNKNOWN_CONSTRUCT where a value of a key
## kind, type, or op is a string that the schema does not have there, which
## §6.4 says a consumer refuses loudly, and SCHEMA_INVALID for any other.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The keywords that the validator reads: the annotations, which change
## nothing, and the assertions and applicators.
const KEYWORDS := ["$schema", "$id", "$comment", "$defs", "title", "description", "examples", "default",
	"$ref", "type", "const", "enum", "properties", "required", "additionalProperties", "propertyNames",
	"items", "minItems", "maxItems", "minLength", "maxLength", "minimum", "maximum", "pattern", "oneOf"]

## The problems of a value: a value of kind, type, or op that the format does
## not have, or anything else that its schema refuses; and a check that its
## caller cancelled.
const UNKNOWN_CONSTRUCT := "unknown_construct"
const SCHEMA_INVALID := "schema_invalid"
const CANCELLED := "cancelled"

## The keys whose string values name a construct of the format (§6.4).
const CONSTRUCT_KEYS := ["kind", "type", "op"]

## How many values the check looks at between two looks at whether its
## caller cancelled it.
const LOOK := 4096

var _root = {}
var _patterns := {}


## Makes a validator of the schema root, a parsed JSON Schema document,
## whose $refs are of the form #/$defs/<name>.
func _init(root) -> void:
	_root = root


## Returns the keywords of the validator's schema that KEYWORDS does not
## list, each as "<keyword> at <where>", which a test of the addon holds the
## registered schemas to having none of.
func unknown_keywords() -> Array:
	var out := []
	var stack := [[_root, "#"]]
	while not stack.is_empty():
		var task: Array = stack.pop_back()
		var s = task[0]
		if typeof(s) != TYPE_DICTIONARY:
			continue
		for key in s:
			if not key in KEYWORDS:
				out.append("%s at %s" % [key, task[1]])
		for key in ["properties", "$defs"]:
			if typeof(s.get(key)) == TYPE_DICTIONARY:
				for name in s[key]:
					stack.append([s[key][name], "%s/%s/%s" % [task[1], key, name]])
		for key in ["items", "additionalProperties", "propertyNames"]:
			if s.has(key):
				stack.append([s[key], "%s/%s" % [task[1], key]])
		if typeof(s.get("oneOf")) == TYPE_ARRAY:
			for i in s.oneOf.size():
				stack.append([s.oneOf[i], "%s/oneOf/%d" % [task[1], i]])
	out.sort()
	return out


## Checks value, as Godot's JSON parses one, against the validator's schema,
## and returns {} where it passes, or its first problem: {"code":
## SCHEMA_INVALID or UNKNOWN_CONSTRUCT, "pointer": the JSON Pointer of the
## value that fails, as /nodes/3/kind, or of the member whose name
## propertyNames refuses, "keyword": the keyword that refused it, as
## required, "detail": for required, the property that is missing, for
## propertyNames, the name, for UNKNOWN_CONSTRUCT, the value that the format
## does not have, and else ""}, or {"code": CANCELLED} once cancelled, if
## valid, returned true, which it asks every LOOK values.
func first_problem(value, cancelled: Callable = Callable()) -> Dictionary:
	return _check(value, _root, "", cancelled, [0])


# _check walks value against schema, from the pointer at, on a stack of its
# own. looked counts the values that it looked at, in an Array so that a
# check of a oneOf's form counts with the check that it is part of.
func _check(value, schema, at: String, cancelled: Callable, looked: Array) -> Dictionary:
	var stack := [[value, schema, at]]
	while not stack.is_empty():
		var task: Array = stack.pop_back()
		looked[0] += 1
		if looked[0] % LOOK == 0 and cancelled.is_valid() and cancelled.call():
			return {"code": CANCELLED}
		var problem := _one(task[0], task[1], task[2], stack, cancelled, looked)
		if not problem.is_empty():
			return problem
	return {}


# _one checks the value v against the schema s, at the pointer p, as far as
# s alone says, and pushes what it holds onto stack, the last first, so that
# its first key or item is checked first. Returns the first problem, or {}.
func _one(v, s, p: String, stack: Array, cancelled: Callable, looked: Array) -> Dictionary:
	if typeof(v) == TYPE_NIL:
		return _problem(SCHEMA_INVALID, p, "type", "null")
	if typeof(s) == TYPE_BOOL:
		return {} if s else _problem(SCHEMA_INVALID, p, "false", "")
	if typeof(s) != TYPE_DICTIONARY:
		return _problem(SCHEMA_INVALID, p, "schema", "")
	if s.has("type") and not _is_type(v, String(s.type)):
		return _problem(SCHEMA_INVALID, p, "type", String(s.type))
	if s.has("const") and not _same(v, s.const):
		return _refused(v, p, "const")
	if s.has("enum"):
		var found := false
		for option in s.enum:
			if _same(v, option):
				found = true
				break
		if not found:
			return _refused(v, p, "enum")
	match typeof(v):
		TYPE_STRING:
			var length: int = v.length()
			if s.has("minLength") and length < s.minLength:
				return _problem(SCHEMA_INVALID, p, "minLength", "")
			if s.has("maxLength") and length > s.maxLength:
				return _problem(SCHEMA_INVALID, p, "maxLength", "")
			if s.has("pattern") and _regex(String(s.pattern)).search(v) == null:
				return _problem(SCHEMA_INVALID, p, "pattern", "")
		TYPE_INT, TYPE_FLOAT:
			if s.has("minimum") and float(v) < float(s.minimum):
				return _problem(SCHEMA_INVALID, p, "minimum", "")
			if s.has("maximum") and float(v) > float(s.maximum):
				return _problem(SCHEMA_INVALID, p, "maximum", "")
		TYPE_ARRAY:
			if s.has("minItems") and v.size() < s.minItems:
				return _problem(SCHEMA_INVALID, p, "minItems", "")
			if s.has("maxItems") and v.size() > s.maxItems:
				return _problem(SCHEMA_INVALID, p, "maxItems", "")
			if s.has("items"):
				for i in range(v.size() - 1, -1, -1):
					stack.append([v[i], s.items, "%s/%d" % [p, i]])
		TYPE_DICTIONARY:
			if s.has("required"):
				for key in s.required:
					if not v.has(key):
						return _problem(SCHEMA_INVALID, p, "required", String(key))
			var properties: Dictionary = s.get("properties", {})
			var keys: Array = v.keys()
			# A name that propertyNames refuses is refused as the name of its
			# member, at the member's pointer, not as the member's value.
			if s.has("propertyNames"):
				for key in keys:
					var named := _check(key, s.propertyNames, _pointer(p, String(key)), cancelled, looked)
					if named.get("code", "") == CANCELLED:
						return named
					if not named.is_empty():
						return _problem(SCHEMA_INVALID, _pointer(p, String(key)), "propertyNames", String(key))
			for i in range(keys.size() - 1, -1, -1):
				var key = keys[i]
				var below := _pointer(p, String(key))
				if properties.has(key):
					stack.append([v[key], properties[key], below])
				elif s.has("additionalProperties"):
					stack.append([v[key], s.additionalProperties, below])
	if s.has("$ref"):
		var target = _resolve(String(s["$ref"]))
		if target == null:
			return _problem(SCHEMA_INVALID, p, "$ref", String(s["$ref"]))
		stack.append([v, target, p])
	if s.has("oneOf"):
		return _one_of(v, s.oneOf, p, stack, cancelled, looked)
	return {}


# _one_of checks v against the forms of a oneOf, at the pointer p: the one
# form that takes it by what it requires of v itself is pushed onto stack;
# where several take it so, each is checked in full, and v passes where
# exactly one passes.
func _one_of(v, forms: Array, p: String, stack: Array, cancelled: Callable, looked: Array) -> Dictionary:
	var all := _forms(forms)
	var taking := []
	for form in all:
		if _takes(form, v):
			taking.append(form)
	if taking.size() == 1:
		stack.append([v, taking[0], p])
		return {}
	if taking.is_empty():
		return _unmatched(v, all, p, cancelled, looked)
	var passed := 0
	var first := {}
	for form in taking:
		var problem := _check(v, form, p, cancelled, looked)
		if problem.get("code", "") == CANCELLED:
			return problem
		if problem.is_empty():
			passed += 1
		elif first.is_empty():
			first = problem
	if passed == 1:
		return {}
	return first if passed == 0 else _problem(SCHEMA_INVALID, p, "oneOf", "")


# _forms returns the forms of a oneOf, each through its $refs, with a form
# that is a oneOf alone, as ASTExpression in AST, replaced by its own forms.
func _forms(forms: Array) -> Array:
	var out := []
	var queue := forms.duplicate()
	while not queue.is_empty():
		var form = _through(queue.pop_front())
		if typeof(form) == TYPE_DICTIONARY and form.has("oneOf") and _only_one_of(form):
			var inner: Array = form.oneOf
			for i in range(inner.size() - 1, -1, -1):
				queue.push_front(inner[i])
		else:
			out.append(form)
	return out


# _only_one_of reports whether the schema s says nothing but its oneOf, and
# annotations.
func _only_one_of(s: Dictionary) -> bool:
	for key in s:
		if not key in ["oneOf", "$comment", "title", "description", "examples", "default"]:
			return false
	return true


# _through returns s, or what its $ref names, through every $ref of a schema
# that says nothing else, or null for a $ref that names nothing.
func _through(s):
	var seen := 0
	while typeof(s) == TYPE_DICTIONARY and s.has("$ref") and seen < 64:
		var other := false
		for key in s:
			if not key in ["$ref", "$comment", "title", "description", "examples", "default"]:
				other = true
		if other:
			break
		s = _resolve(String(s["$ref"]))
		seen += 1
	return s


# _takes reports whether form may take v by what it requires of v itself:
# its type, the properties that it requires, the const values of its
# properties, and the properties that it forbids. A form that it says may
# take v may still refuse it below; one that it says does not take v
# refuses it.
func _takes(form, v) -> bool:
	if typeof(form) == TYPE_BOOL:
		return form
	if typeof(form) != TYPE_DICTIONARY:
		return false
	if form.has("type") and not _is_type(v, String(form.type)):
		return false
	if form.has("const") and not _same(v, form.const):
		return false
	if typeof(v) != TYPE_DICTIONARY:
		return true
	for key in form.get("required", []):
		if not v.has(key):
			return false
	var properties: Dictionary = form.get("properties", {})
	for key in properties:
		var below = properties[key]
		if typeof(below) == TYPE_BOOL:
			if not below and v.has(key):
				return false
		elif typeof(below) == TYPE_DICTIONARY and below.has("const") and v.has(key) \
				and not _same(v[key], below.const):
			return false
	return true


# _unmatched returns the problem of v that no form of a oneOf, all, takes:
# UNKNOWN_CONSTRUCT where v is an object whose kind, type, or op is a string
# that no form has as its const there, of the keys that some form has one
# of; else the first problem of the one form whose const values v has, where
# one alone has, as an element that lacks a property that it requires; and
# SCHEMA_INVALID of the oneOf otherwise.
func _unmatched(v, all: Array, p: String, cancelled: Callable, looked: Array) -> Dictionary:
	if typeof(v) == TYPE_DICTIONARY:
		for key in CONSTRUCT_KEYS:
			if typeof(v.get(key)) != TYPE_STRING:
				continue
			var known := []
			for form in all:
				if typeof(form) != TYPE_DICTIONARY:
					continue
				var below = form.get("properties", {}).get(key)
				if typeof(below) == TYPE_DICTIONARY and below.has("const"):
					known.append(below.const)
			if not known.is_empty() and not v[key] in known:
				return _problem(UNKNOWN_CONSTRUCT, _pointer(p, key), "oneOf", v[key])
		var named := []
		for form in all:
			if _has_consts_of(form, v):
				named.append(form)
		if named.size() == 1:
			var problem := _check(v, named[0], p, cancelled, looked)
			if not problem.is_empty():
				return problem
	return _problem(SCHEMA_INVALID, p, "oneOf", "")


# _has_consts_of reports whether form, a form of a oneOf, has a property of a
# const value, and v, an object, has every such property, of its value.
func _has_consts_of(form, v: Dictionary) -> bool:
	if typeof(form) != TYPE_DICTIONARY:
		return false
	var consts := 0
	var properties: Dictionary = form.get("properties", {})
	for key in properties:
		var below = properties[key]
		if typeof(below) == TYPE_DICTIONARY and below.has("const"):
			consts += 1
			if not v.has(key) or not _same(v[key], below.const):
				return false
	return consts > 0


# _refused returns the problem of v that a const or an enum, keyword, refused
# at p: UNKNOWN_CONSTRUCT where v is a string under a key kind, type, or op,
# and SCHEMA_INVALID otherwise.
func _refused(v, p: String, keyword: String) -> Dictionary:
	var key := p.get_slice("/", p.get_slice_count("/") - 1)
	if typeof(v) == TYPE_STRING and key in CONSTRUCT_KEYS:
		return _problem(UNKNOWN_CONSTRUCT, p, keyword, v)
	return _problem(SCHEMA_INVALID, p, keyword, "")


func _resolve(ref: String):
	if not ref.begins_with("#/$defs/"):
		return null
	var defs = _root.get("$defs") if typeof(_root) == TYPE_DICTIONARY else null
	if typeof(defs) != TYPE_DICTIONARY:
		return null
	return defs.get(ref.trim_prefix("#/$defs/"))


static func _problem(code: String, pointer: String, keyword: String, detail: String) -> Dictionary:
	return {"code": code, "pointer": pointer, "keyword": keyword, "detail": detail}


# _pointer returns the JSON Pointer of the key key below the pointer p.
static func _pointer(p: String, key: String) -> String:
	return p + "/" + key.replace("~", "~0").replace("/", "~1")


# _is_type reports whether v is of the JSON type type, as JSON Schema says:
# an integer is a number that is whole, and a number is one that is finite,
# which a float that Godot's JSON read as infinite is not.
static func _is_type(v, type: String) -> bool:
	match type:
		"object":
			return typeof(v) == TYPE_DICTIONARY
		"array":
			return typeof(v) == TYPE_ARRAY
		"string":
			return typeof(v) == TYPE_STRING
		"boolean":
			return typeof(v) == TYPE_BOOL
		"number":
			return typeof(v) == TYPE_INT or (typeof(v) == TYPE_FLOAT and is_finite(v))
		"integer":
			return typeof(v) == TYPE_INT or (typeof(v) == TYPE_FLOAT and is_finite(v) and v == floorf(v))
		"null":
			return typeof(v) == TYPE_NIL
	return false


# _same reports whether a and b are the same JSON value, as const and enum
# compare them: a number by its value, whether an int or a float, and every
# other by its type and value.
static func _same(a, b) -> bool:
	var na := typeof(a) == TYPE_INT or typeof(a) == TYPE_FLOAT
	var nb := typeof(b) == TYPE_INT or typeof(b) == TYPE_FLOAT
	if na or nb:
		return na and nb and float(a) == float(b)
	return typeof(a) == typeof(b) and a == b


# _regex returns pattern compiled, once, with each $ outside a character
# class that no backslash escapes read as \z.
func _regex(pattern: String) -> RegEx:
	if _patterns.has(pattern):
		return _patterns[pattern]
	var out := ""
	var escaped := false
	var in_class := false
	for c in pattern:
		if escaped:
			escaped = false
			out += c
		elif c == "\\":
			escaped = true
			out += c
		elif c == "[":
			in_class = true
			out += c
		elif c == "]":
			in_class = false
			out += c
		elif c == "$" and not in_class:
			out += "\\z"
		else:
			out += c
	var regex := RegEx.create_from_string(out)
	_patterns[pattern] = regex
	return regex
