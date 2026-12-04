extends RefCounted

# Two releases of a project of the published format as large as PRD §9.1's
# reference fixtures, for the addon's tests of the diff's time (FR-GODOT-03
# AC4): the files of a project of BOARDS boards of NODES nodes each, VARIABLES
# variables, and COMPONENTS components, as the `large` fixture counts them,
# with its proportions of elements with texts, speakers, and scripts,
# branches with conditions, jumpers, and connections with labels and
# conditions; and the files of the next release, with about 20 changes on
# each board and a few dozen of the project's, of every kind that the diff
# lists. The fixture itself is built through the server's command pipeline
# (server/internal/fixture), which needs PostgreSQL; this project is built
# here, the same for the same counts, so that the addon's tests run alone
# (plan note N105).

const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")

# The counts of the large fixture (PRD §9.1).
const BOARDS := 100
const NODES := 100
const VARIABLES := 1000
const COMPONENTS := 100

const WORDS := ["harbour", "lantern", "keeper", "tide", "rope", "gull", "storm", "quay", "bell", "salt", "night",
	"mist", "anchor", "oar", "net", "shore"]


# release returns the files of a release of a project of boards boards of
# nodes nodes each, variables variables, and components components, by their
# paths, as bytes; of the next release, with its changes, where changed is
# set.
static func release(changed: bool = false, boards: int = BOARDS, nodes: int = NODES, variables: int = VARIABLES,
		components: int = COMPONENTS) -> Dictionary:
	var project := _project(boards, nodes, variables, components)
	if changed:
		_change(project)
	return _files(project, "snp_%026d" % (2 if changed else 1), "1.%d.0" % (5 if changed else 4))


# with_server_ids returns files, a release's, as release returns them, with
# each ID, of a prefix and 26 digits, written as the server writes one, of
# 26 characters of Crockford's Base32 drawn at random, the first of them 0
# to 7 (PRD §5.2), the same for the same ID, so that its text holds what an
# exported project's does, as an E followed by digits. The manifest's hashes
# are left as they were, which the runtime does not read.
static func with_server_ids(files: Dictionary) -> Dictionary:
	var alphabet := "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	var random := RandomNumberGenerator.new()
	random.seed = 102
	var ids := {}
	var id := RegEx.create_from_string("\\b([a-z]+_)[0-9]{26}\\b")
	var out := {}
	for path in files:
		var text: String = files[path].get_string_from_utf8()
		var pieces := PackedStringArray()
		var last := 0
		for m in id.search_all(text):
			var written := m.get_string(0)
			if not ids.has(written):
				var body := alphabet[random.randi_range(0, 7)]
				while body.length() < 26:
					body += alphabet[random.randi_range(0, 31)]
				ids[written] = m.get_string(1) + body
			pieces.append(text.substr(last, m.get_start() - last))
			pieces.append(ids[written])
			last = m.get_end()
		pieces.append(text.substr(last))
		out[path] = "".join(pieces).to_utf8_buffer()
	return out


static func _id(prefix: String, n: int) -> String:
	return "%s_%026d" % [prefix, n]


static func _words(seed: int, count: int) -> String:
	var out := PackedStringArray()
	for i in count:
		out.append(WORDS[(seed * 7 + i * 3) % WORDS.size()])
	return " ".join(out)


# _global returns i, the index of a variable, where its variable is a global
# one, or else the index before it, of a global one: a board's variable is
# read by its own board's texts and expressions alone (§5.8.3).
static func _global(i: int) -> int:
	return i - 1 if i % 5 == 4 else i


static func _text(seed: int) -> Dictionary:
	var first := _words(seed, 9)
	var second := _words(seed + 1, 8)
	var v := _global(seed % 50)
	var segments := [{"kind": "text", "marks": [], "value": first.capitalize() + ", "},
		{"kind": "value", "marks": [], "name": "v_%d" % v, "ref": _id("var", v)},
		{"kind": "text", "marks": ["bold"], "value": " " + second + "."},
		{"kind": "paragraph"},
		{"kind": "text", "marks": [], "value": _words(seed + 2, 6) + "."}]
	return {"preview": (first + ", {v_%d} " % v + second).left(100), "segments": segments}


static func _label(seed: int) -> Dictionary:
	return {"segments": [{"kind": "text", "marks": [], "value": _words(seed, 3).capitalize()}]}


static func _condition(seed: int) -> Dictionary:
	var i := _global(seed % 200)
	return {"ast": {"kind": "binary", "op": "lt", "left": {"kind": "var", "name": "v_%d" % i, "ref": _id("var", i)},
		"right": {"kind": "lit", "type": "int", "value": seed % 7}}, "source": "v_%d < %d" % [i, seed % 7]}


static func _script(seed: int) -> Dictionary:
	var i := _global(seed % 200)
	return {"ast": {"kind": "script", "statements": [{"kind": "assign", "op": "+=",
		"target": {"kind": "var", "name": "v_%d" % i, "ref": _id("var", i)},
		"value": {"kind": "lit", "type": "int", "value": 1}}]}, "source": "v_%d += 1" % i}


# _project returns the project's parts: its variables, component types,
# components, and boards, each board {"info", "nodes", "connections"}.
static func _project(boards: int, nodes: int, variables: int, components: int) -> Dictionary:
	var vars := []
	var types := ["int", "float", "bool", "string"]
	var defaults := [3, 0.5, true, "calm"]
	for i in variables:
		var v := {"id": _id("var", i), "key": "v_%d" % i, "type": types[i % 4], "default": defaults[i % 4],
			"scope": "global"}
		if i % 5 == 4:
			v.scope = "board"
			v.boardId = _id("bd", i % boards)
			v.resetOnEnter = i % 2 == 0
		vars.append(v)
	var component_types := []
	for t in 2:
		var attributes := []
		for a in 5:
			var definition := {"id": _id("atr", t * 10 + a), "key": "a_%d" % a, "name": "Attribute %d" % a,
				"type": ["string", "int", "float", "bool", "enum"][a], "runtime": a % 2 == 0,
				"default": ["", 0, 0.0, false, "one"][a]}
			if a == 4:
				definition.options = ["one", "two", "three"]
			attributes.append(definition)
		component_types.append({"id": _id("ct", t), "key": ["cast", "prop"][t], "name": ["Cast", "Prop"][t],
			"attributes": attributes})
	var cmps := []
	for i in components:
		var t: int = i % 2
		var values := {}
		for a in 5:
			values[_id("atr", t * 10 + a)] = ["Name %d" % i, i, i * 0.25, i % 3 == 0, ["one", "two", "three"][i % 3]][a]
		cmps.append({"id": _id("cmp", i), "componentTypeId": _id("ct", t), "key": "c_%d" % i, "name": "Component %d" % i,
			"attributes": values})
	var out_boards := []
	for b in boards:
		var board_nodes := []
		var connections := []
		var first: int = b * nodes
		for j in nodes:
			var n: int = first + j
			var position := {"x": float(j % 10) * 240.0, "y": floorf(j / 10.0) * 160.0}
			var node: Dictionary
			if j % 10 == 9:
				node = {"id": _id("nd", n), "type": "jumper", "position": position,
					"target": {"boardId": _id("bd", (b + 1) % boards), "nodeId": _id("nd", ((b + 1) % boards) * nodes)}}
			elif j % 10 == 4 or j % 10 == 7:
				node = {"id": _id("nd", n), "type": "branch", "title": "Choice %d" % n, "position": position,
					"outputs": [{"id": _id("bo", n * 2), "kind": "if", "order": 0, "condition": _condition(n)},
						{"id": _id("bo", n * 2 + 1), "kind": "else", "order": 1}]}
			else:
				node = {"id": _id("nd", n), "type": "element", "kind": "dialogue", "isEnding": false,
					"position": position, "text": _text(n)}
				if j % 3 == 0:
					node.title = "Line %d" % n
				if j % 2 == 0:
					node.speaker = _id("cmp", n % components)
				if j % 6 == 1:
					node.onEnter = _script(n)
			board_nodes.append(node)
			# A jumper has no port that a connection leaves by.
			if j + 1 < nodes and node.type != "jumper":
				var connection := {"id": _id("cn", n), "from": _id("nd", n), "to": _id("nd", n + 1), "fromPort": "out",
					"order": 0}
				if node.type == "branch":
					connection.fromPort = node.outputs[0].id
				if j % 4 == 0:
					connection.label = _label(n)
				if j % 8 == 3:
					connection.condition = _condition(n + 1)
				connections.append(connection)
		out_boards.append({"info": {"id": _id("bd", b), "name": "Board %d" % b, "slug": "board-%d" % b,
			"entryNodeId": _id("nd", first)}, "nodes": board_nodes, "connections": connections})
	return {"variables": vars, "componentTypes": component_types, "components": cmps, "boards": out_boards,
		"nodes": nodes}


# _change makes the next release of project: on each board, six texts with a
# word changed, three nodes moved on their board, two titles changed, two
# nodes added with a connection each, one node removed with its two
# connections, and a label and a condition changed; and of the project's, ten
# variables renamed, five retyped, five removed, and five added, and ten
# components' values changed.
static func _change(project: Dictionary) -> void:
	var nodes: int = project.nodes
	for b in project.boards.size():
		var board: Dictionary = project.boards[b]
		var elements := []
		for node in board.nodes:
			if node.type == "element":
				elements.append(node)
		for k in 6:
			var segments: Array = elements[k].text.segments
			segments[2].value = " fog" + segments[2].value
		for k in range(6, 9):
			elements[k].position = {"x": elements[k].position.x + 40.0, "y": elements[k].position.y}
		for k in range(9, 11):
			elements[k].title = "Retitled %s" % elements[k].id
		# The two nodes added are choices of the board's last element, after
		# those that it has, since a jumper has no port.
		var last: Dictionary = elements[elements.size() - 1]
		var choices := 0
		for c in board.connections:
			if c.from == last.id:
				choices += 1
		for k in 2:
			var n: int = 1000000 + b * 10 + k
			board.nodes.append({"id": _id("nd", n), "type": "element", "kind": "dialogue", "isEnding": false,
				"position": {"x": 2400.0 + 240.0 * k, "y": 0.0}, "text": _text(n)})
			board.connections.append({"id": _id("cn", n), "from": last.id, "to": _id("nd", n), "fromPort": "out",
				"order": choices + k})
		# A node in the middle of the chain goes, with the connections into
		# it and out of it.
		var gone: Dictionary = elements[12]
		board.nodes.erase(gone)
		var kept := []
		for c in board.connections:
			if c.from != gone.id and c.to != gone.id:
				kept.append(c)
		board.connections = kept
		for c in board.connections:
			if c.has("label"):
				c.label.segments[0].value = "Now " + c.label.segments[0].value
				break
		for c in board.connections:
			if c.has("condition"):
				c.condition.source += " "
				break
	var vars: Array = project.variables
	for i in 10:
		vars[i * 7].key = "renamed_%d" % i
	for i in 5:
		var v: Dictionary = vars[i * 11 + 1]
		v.type = "string"
		v.default = "retyped"
	for i in 5:
		vars.remove_at(vars.size() - 1 - i * 3)
	for i in 5:
		vars.append({"id": _id("var", 500000 + i), "key": "added_%d" % i, "type": "int", "default": i, "scope": "global"})
	for i in 10:
		var values: Dictionary = project.components[i * 3 % project.components.size()].attributes
		values[values.keys()[1]] = 1000 + i


# _files returns the files of project, a release snapshot_id of version
# version, by their paths, as bytes, with its manifest, whose files map
# records each of them, and whose content hash is theirs (PRD §7.3), which
# Validate checks.
static func _files(project: Dictionary, snapshot_id: String, version: String) -> Dictionary:
	var out := {}
	out["project/variables.json"] = {"schemaVersion": 1, "variables": project.variables}
	out["project/component_types.json"] = {"schemaVersion": 1, "componentTypes": project.componentTypes}
	out["project/components.json"] = {"schemaVersion": 1, "components": project.components}
	out["project/settings.json"] = {"schemaVersion": 1, "signals": ["bell"],
		"entry": {"boardId": _id("bd", 0), "nodeId": _id("nd", 0)}}
	var index := []
	var node_count := 0
	var connection_count := 0
	for board in project.boards:
		var path := "boards/%s.json" % board.info.slug
		out[path] = {"schemaVersion": 1, "board": board.info, "nodes": board.nodes, "connections": board.connections}
		var entry: Dictionary = board.info.duplicate()
		entry.file = path
		index.append(entry)
		node_count += board.nodes.size()
		connection_count += board.connections.size()
	var hashes := {}
	for path in out:
		out[path] = JSON.stringify(out[path], "", true).to_utf8_buffer()
		hashes[path] = Disk.hash_of(out[path])
	var paths := hashes.keys()
	paths.sort()
	var lines := ""
	for path in paths:
		lines += "%s %s\n" % [path, hashes[path]]
	var manifest := {"schemaVersion": 1, "astVersion": 1, "boards": index, "files": hashes,
		"entry": {"boardId": _id("bd", 0), "nodeId": _id("nd", 0)},
		"counts": {"boards": index.size(), "nodes": node_count, "connections": connection_count,
			"variables": project.variables.size(), "components": project.components.size()},
		"generator": {"name": "storycreep-tests", "version": "1"},
		"project": {"id": "prj_%026d" % 1, "name": "Large", "slug": "large"},
		"snapshot": {"channel": "release", "id": snapshot_id, "version": version, "note": "",
			"publishedAt": "2026-12-03T00:00:00Z", "contentHash": Disk.hash_of(lines.to_utf8_buffer())}}
	out["storycreep.json"] = JSON.stringify(manifest, "", true).to_utf8_buffer()
	return out
