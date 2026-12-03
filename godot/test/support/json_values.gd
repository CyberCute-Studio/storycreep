extends RefCounted

# JSON values compared as the diff corpus's README compares two diffs
# (schema/diff-corpus/README.md), which the addon's diff tests hold the
# addon's diffs to.


# difference returns "" where a and b are one JSON value, as the corpus's
# README compares two diffs: objects by their keys, whatever their order,
# arrays by their items in order, strings by their code points, and numbers
# by the double that each is; or else where the first difference is, and
# what each holds there.
static func difference(a, b, at: String = "") -> String:
	var numbers := [TYPE_INT, TYPE_FLOAT]
	if typeof(a) in numbers and typeof(b) in numbers:
		return "" if float(a) == float(b) else "%s: %s, not %s" % [at, a, b]
	if typeof(a) != typeof(b):
		return "%s: %s, not %s" % [at, JSON.stringify(a), JSON.stringify(b)]
	if typeof(a) == TYPE_DICTIONARY:
		var keys: Array = a.keys()
		for key in b:
			if not a.has(key):
				keys.append(key)
		keys.sort()
		for key in keys:
			if not a.has(key) or not b.has(key):
				return "%s/%s: %s, not %s" % [at, key, JSON.stringify(a.get(key)) if a.has(key) else "nothing",
					JSON.stringify(b.get(key)) if b.has(key) else "nothing"]
			var d := difference(a[key], b[key], "%s/%s" % [at, key])
			if d != "":
				return d
		return ""
	if typeof(a) == TYPE_ARRAY:
		for i in mini(a.size(), b.size()):
			var d := difference(a[i], b[i], "%s/%d" % [at, i])
			if d != "":
				return d
		return "" if a.size() == b.size() else "%s: %d items, not %d" % [at, a.size(), b.size()]
	return "" if a == b else "%s: %s, not %s" % [at, JSON.stringify(a), JSON.stringify(b)]
