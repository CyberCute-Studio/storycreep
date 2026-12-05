@tool
extends RefCounted

## A rich text's text, as the runtime shows a node's or a choice's (PRD
## §5.8.5, §8.4.4, FR-TEXT-02, plan note N110), of its segments as the
## published format holds them (schema/rich-text/README.md), each value shown
## by a Callable of the segment, as the runtime shows it when the text is
## read: plain, laid out as the README's plain text, which the Go reference
## runtime's richtext.Render and play mode's render lay out too, and BBCode,
## for Godot's RichTextLabel, laid out alike, with each inline segment's
## marks as BBCode's tags around it, and each [ that it shows written as
## [lb], so that no text of a project is read as a tag.
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

## The deepest list of the format, whose indentation a depth beyond it, which
## no file that the loader takes has, is read as.
const MAX_DEPTH := 5

## The BBCode tags of the marks, but a link's, by mark.
const TAGS := {"bold": "b", "code": "code", "italic": "i", "strike": "s"}


## Returns the plain text of segments, each value as value, a Callable of the
## value's segment that returns a String, shows it: the texts and the
## mentions' names, a line feed for each paragraph and break segment, and for
## each item segment but one that is the first segment. A list item starts
## with "• ", or its number and ". ", after two spaces for each list that
## holds its list, and a paragraph or a line break within an item is
## indented by two spaces for each depth.
static func plain(segments: Array, value: Callable) -> String:
	return _render(segments, value, false)


## Returns the BBCode of segments, laid out as plain lays them out, each
## inline segment's text escaped, [ as [lb], and within its marks' tags: [b],
## [code], [i], [s], and [url=…] of a link, whose href holds no [ or ], which
## would end the tag, and which a link that holds one is shown without.
static func bbcode(segments: Array, value: Callable) -> String:
	return _render(segments, value, true)


static func _render(segments: Array, value: Callable, tags: bool) -> String:
	var out := PackedStringArray()
	var depth := 0
	for i in segments.size():
		var s: Dictionary = segments[i]
		match s.get("kind"):
			"text", "mention":
				out.append(_inline(s, String(s.get("value", "")), tags))
			"value":
				out.append(_inline(s, String(value.call(s)), tags))
			"break":
				out.append("\n" + _indent(depth))
			"paragraph":
				depth = int(s.get("depth", 0))
				out.append("\n" + _indent(depth))
			"item":
				depth = int(s.get("depth", 1))
				var item := "\n" if i > 0 else ""
				item += _indent(depth - 1)
				item += "%d. " % int(s.get("number", 0)) if s.get("list") == "ordered" else "• "
				out.append(item)
	return "".join(out)


# _inline returns text, the text of the inline segment s, as plain shows it,
# or, of BBCode, escaped and within its marks' tags.
static func _inline(s: Dictionary, text: String, tags: bool) -> String:
	if not tags:
		return text
	text = text.replace("[", "[lb]")
	var marks: Array = s.get("marks", [])
	var open := ""
	var close := ""
	for mark in marks:
		var tag := ""
		if mark == "link":
			var href := String(s.get("href", ""))
			if href == "" or href.contains("[") or href.contains("]"):
				continue
			open += "[url=%s]" % href
			close = "[/url]" + close
			continue
		tag = TAGS.get(mark, "")
		if tag != "":
			open += "[%s]" % tag
			close = "[/%s]" % tag + close
	return open + text + close


# _indent returns two spaces for each of n levels, none below 1, and no more
# than MAX_DEPTH of them.
static func _indent(n: int) -> String:
	return "  ".repeat(clampi(n, 0, MAX_DEPTH))
