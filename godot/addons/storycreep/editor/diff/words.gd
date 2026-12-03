@tool
extends RefCounted

## The word-level diff of two plain texts (PRD §7.4, FR-SNAP-04), as
## schema/diff-corpus/README.md makes it in its steps, and as the server's
## diff makes it (server/internal/diff/words.go), so that a text's change in
## the Godot dock is the web's: each text split into its runs of white space
## and of the other code points, the tokens that the two start and end with
## alike equal, and between them the shortest edit script that Myers's greedy
## algorithm finds, of at most MAX_EDITS tokens deleted and inserted, or else
## every token of the one deleted and of the other inserted; then the regions
## of equal and of changed tokens, two changes and an equal region of white
## space alone between them joined into one, and a run of each. The equal and
## delete runs, in order, are the text before, and the equal and insert runs
## the text after.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The operations of a run.
const EQUAL := "equal"
const DELETE := "delete"
const INSERT := "insert"

## The most tokens deleted and inserted that an edit script has: past them,
## the tokens between those that the texts start and end with alike are all
## deleted and inserted, so that the diff of two long texts takes its time in
## proportion to their length.
const MAX_EDITS := 500

## How many code points, tokens, or steps of its edit script the diff reads
## between its looks at whether it was cancelled (runs): the words of a text
## of a megabyte, as a rich text of the format may derive, take a second to
## compare.
const LOOK_EVERY := 4096

## Unicode's White_Space, as schema/unicode/tables.json has it, of Unicode
## 18.0.0, which the server's tables are: each range of code points, first and
## last, in order.
const WHITE_SPACE := [[9, 13], [32, 32], [133, 133], [160, 160], [5760, 5760], [8192, 8202], [8232, 8233],
	[8239, 8239], [8287, 8287], [12288, 12288]]


## Returns the runs of the diff of the plain text before into the plain text
## after, each {"op": EQUAL, DELETE, or INSERT, "text"}, in order, none of
## them empty: none at all for two empty texts. cancelled, if valid, is
## called every LOOK_EVERY code points, tokens, or steps that the diff reads,
## and once it returns true, runs returns [] at once, which its caller, that
## then finds it cancelled itself (EntityDiff.compare), throws away.
static func runs(before: String, after: String, cancelled: Callable = Callable()) -> Array:
	# stop is the caller's cancelled and whether it returned true (_stopped).
	var stop := [cancelled, false]
	var a := tokens(before, stop)
	var b := tokens(after, stop)
	if stop[1]:
		return []
	var prefix := 0
	while prefix < a.size() and prefix < b.size() and a[prefix] == b[prefix]:
		prefix += 1
	var suffix := 0
	while suffix < a.size() - prefix and suffix < b.size() - prefix \
			and a[a.size() - 1 - suffix] == b[b.size() - 1 - suffix]:
		suffix += 1
	var middle_a := a.slice(prefix, a.size() - suffix)
	var middle_b := b.slice(prefix, b.size() - suffix)
	var script = _edit_script(middle_a, middle_b, stop)
	if stop[1]:
		return []
	if script == null:
		script = []
		for i in middle_a.size():
			if i % LOOK_EVERY == 0 and _stopped(stop):
				return []
			script.append([DELETE, middle_a[i]])
		for i in middle_b.size():
			if i % LOOK_EVERY == 0 and _stopped(stop):
				return []
			script.append([INSERT, middle_b[i]])
	var all := []
	for i in prefix:
		if i % LOOK_EVERY == 0 and _stopped(stop):
			return []
		all.append([EQUAL, a[i]])
	all.append_array(script)
	for i in range(a.size() - suffix, a.size()):
		if i % LOOK_EVERY == 0 and _stopped(stop):
			return []
		all.append([EQUAL, a[i]])
	var regions := _regions_of(all, stop)
	if stop[1]:
		return []
	return _runs_of(_joined(regions))


## Returns the tokens of s: each maximal run of white space, and each maximal
## run of the other code points, in order; or, once the cancelled of stop, as
## runs makes it, returns true, those found so far.
static func tokens(s: String, stop: Array = []) -> PackedStringArray:
	var out := PackedStringArray()
	var start := 0
	var space := false
	for i in s.length():
		if i % LOOK_EVERY == 0 and _stopped(stop):
			return out
		var ws := is_white_space(s.unicode_at(i))
		if i > start and ws != space:
			out.append(s.substr(start, i - start))
			start = i
		space = ws
	if start < s.length():
		out.append(s.substr(start))
	return out


## Whether the code point c is Unicode's White_Space.
static func is_white_space(c: int) -> bool:
	for r in WHITE_SPACE:
		if c < r[0]:
			return false
		if c <= r[1]:
			return true
	return false


# _edit_script returns the shortest edit script of the tokens a into b, each
# [the operation, the token], that Myers's greedy algorithm finds going
# forward, or null if it needs more than MAX_EDITS tokens deleted and
# inserted. v holds the furthest x of each diagonal k, x - y, at v[offset +
# k], and trace a copy of what of it each d reads, from k = -d - 1 to d + 1,
# before the d. It returns null too once the cancelled of stop returns true,
# which it looks at every LOOK_EVERY steps, of which it may take as many as
# MAX_EDITS times the tokens.
static func _edit_script(a: PackedStringArray, b: PackedStringArray, stop: Array = []):
	var n := a.size()
	var m := b.size()
	var most := mini(n + m, MAX_EDITS)
	if absi(n - m) > most:
		return null
	var offset := most + 1
	var v := PackedInt32Array()
	v.resize(2 * most + 3)
	v.fill(0)
	var trace := []
	var steps := 0
	for d in most + 1:
		trace.append(v.slice(offset - d - 1, offset + d + 2))
		for k in range(-d, d + 1, 2):
			var x: int
			if k == -d or (k != d and v[offset + k - 1] < v[offset + k + 1]):
				x = v[offset + k + 1]
			else:
				x = v[offset + k - 1] + 1
			var y := x - k
			while x < n and y < m and a[x] == b[y]:
				x += 1
				y += 1
				steps += 1
				if steps % LOOK_EVERY == 0 and _stopped(stop):
					return null
			steps += 1
			if steps % LOOK_EVERY == 0 and _stopped(stop):
				return null
			v[offset + k] = x
			if x >= n and y >= m:
				return _backtrack(trace, a, b, stop)
	return null


# _backtrack returns the edit script that trace, of _edit_script, found, from
# its end to its start, reversed: at each d, the equal tokens of the
# diagonal's snake, then the token that the step onto it inserted or deleted;
# or null once the cancelled of stop returns true.
static func _backtrack(trace: Array, a: PackedStringArray, b: PackedStringArray, stop: Array = []):
	var x := a.size()
	var y := b.size()
	var script := []
	for d in range(trace.size() - 1, -1, -1):
		var v: PackedInt32Array = trace[d]
		var offset := d + 1
		var k := x - y
		var prev := k - 1
		if k == -d or (k != d and v[offset + k - 1] < v[offset + k + 1]):
			prev = k + 1
		var prev_x := v[offset + prev]
		var prev_y := prev_x - prev
		while x > prev_x and y > prev_y:
			if script.size() % LOOK_EVERY == 0 and _stopped(stop):
				return null
			script.append([EQUAL, a[x - 1]])
			x -= 1
			y -= 1
		if d > 0:
			if x == prev_x:
				script.append([INSERT, b[y - 1]])
			else:
				script.append([DELETE, a[x - 1]])
		x = prev_x
		y = prev_y
	script.reverse()
	return script


# _regions_of returns the regions of script: each run of equal tokens an
# equal region, {"change": false, "equal": its tokens}, and each run of the
# others a change, {"change": true, "deleted", "inserted": its tokens of each,
# in their order}, each an Array, which _runs_of joins, so that a long text is
# not copied once a token; or, once the cancelled of stop returns true, those
# found so far.
static func _regions_of(script: Array, stop: Array = []) -> Array:
	var out := []
	for i in script.size():
		if i % LOOK_EVERY == 0 and _stopped(stop):
			return out
		var e: Array = script[i]
		var change: bool = e[0] != EQUAL
		if out.is_empty() or out[-1].change != change:
			out.append({"change": change, "equal": [], "deleted": [], "inserted": []})
		var r: Dictionary = out[-1]
		match e[0]:
			EQUAL:
				r.equal.append(e[1])
			DELETE:
				r.deleted.append(e[1])
			_:
				r.inserted.append(e[1])
	return out


# _joined returns regions with each equal region of white space alone that a
# change comes right before and right after joined with the two into one
# change, which deletes the first's deleted text, the white space, and the
# second's, and inserts the first's inserted text, the white space, and the
# second's, from the first region to the last.
static func _joined(regions: Array) -> Array:
	var out := []
	for r in regions:
		var n := out.size()
		if r.change and n >= 2 and not out[n - 1].change and out[n - 2].change \
				and _blank(_text(out[n - 1].equal)):
			var space := _text(out[n - 1].equal)
			out.pop_back()
			var prev: Dictionary = out[n - 2]
			prev.deleted.append(space)
			prev.deleted.append_array(r.deleted)
			prev.inserted.append(space)
			prev.inserted.append_array(r.inserted)
			continue
		out.append(r)
	return out


# _blank reports whether every code point of s is white space.
static func _blank(s: String) -> bool:
	for i in s.length():
		if not is_white_space(s.unicode_at(i)):
			return false
	return true


# _runs_of returns the runs of regions: an equal run of each equal region, and
# of each change a delete run of its deleted text, if it has any, and then an
# insert run of its inserted text, if it has any.
static func _runs_of(regions: Array) -> Array:
	var out := []
	for r in regions:
		if not r.change:
			out.append({"op": EQUAL, "text": _text(r.equal)})
			continue
		var deleted := _text(r.deleted)
		var inserted := _text(r.inserted)
		if deleted != "":
			out.append({"op": DELETE, "text": deleted})
		if inserted != "":
			out.append({"op": INSERT, "text": inserted})
	return out


# _text returns the tokens of parts, an Array of them, joined.
static func _text(parts: Array) -> String:
	return "".join(PackedStringArray(parts))


# _stopped reports whether the diff was cancelled: stop is [the caller's
# cancelled, whether it returned true], as runs makes it, or [] for none. It
# calls cancelled, if valid, until it returns true, and then reports true
# without calling it again.
static func _stopped(stop: Array) -> bool:
	if stop.is_empty():
		return false
	if not stop[1] and stop[0].is_valid() and stop[0].call():
		stop[1] = true
	return stop[1]
