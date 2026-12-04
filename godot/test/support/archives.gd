extends RefCounted

# A test's releases and their archives (PRD §6.3, §7.5): the files of the
# published format's fixture project, schema/fixtures/v1, outside the addon's
# project, with a manifest that names the project, the release, and the
# version that a test gives, as the export of that release writes them, a
# zip of them as the instance answers an export, and the zips that a hostile
# instance could answer with, whose central directory a test changes.

const Disk := preload("res://addons/storycreep/editor/pull/disk.gd")

# FIXTURE is the directory of the published format's fixture project, and
# CORPUS that of the diff corpus's sets, the fixture's files changed.
const FIXTURE := "../schema/fixtures/v1"
const CORPUS := "../schema/diff-corpus/sets"
# SYNTHETIC is the directory of the fixture project at the test-only
# synthetic version of the published format.
const SYNTHETIC := "../testdata/synthetic-schema/fixtures/v2"
# The fixture's files but its manifest, by their paths.
const FILES := ["boards/empty.json", "boards/harbour-intro.json", "boards/keepers-gate.json",
	"project/component_types.json", "project/components.json", "project/settings.json", "project/variables.json"]


# release returns the files of the release snapshot_id, version, of the
# project project_id, by their paths, as bytes: the fixture's, with a
# manifest of the release, whose files map is the fixture's.
static func release(project_id: String, snapshot_id: String, version: String = "1.4.0") -> Dictionary:
	var out := {}
	for path in FILES:
		out[path] = FileAccess.get_file_as_bytes(_fixture(path))
	var manifest = manifest_of(FileAccess.get_file_as_bytes(_fixture("storycreep.json")))
	manifest.project.id = project_id
	manifest.snapshot.id = snapshot_id
	manifest.snapshot.version = version
	out["storycreep.json"] = JSON.stringify(manifest, "  ", true).to_utf8_buffer()
	return out


# release_of returns the files of the release snapshot_id, version, of the
# project project_id, as release does, but of the diff corpus's set name
# (schema/diff-corpus/sets), the fixture's files changed, with its manifest's
# files map, which records them.
static func release_of(set_name: String, project_id: String, snapshot_id: String, version: String = "1.4.0") \
		-> Dictionary:
	var dir := ProjectSettings.globalize_path("res://").path_join(CORPUS).path_join(set_name).simplify_path()
	var out := {}
	for path in Disk.files_under(dir):
		out[path] = FileAccess.get_file_as_bytes(dir.path_join(path))
	return with_manifest(out, func(manifest: Dictionary):
		manifest.project.id = project_id
		manifest.snapshot.id = snapshot_id
		manifest.snapshot.version = version)


# synthetic_release returns the files of the release snapshot_id, version, of
# the project project_id, as release does, but at the test-only synthetic
# version of the published format, the migration of the fixture project to
# it (testdata/synthetic-schema/fixtures/v2, plan note N84): the same
# release, rendered at the version that a server of both serves it at.
static func synthetic_release(project_id: String, snapshot_id: String, version: String = "1.4.0") -> Dictionary:
	var dir := ProjectSettings.globalize_path("res://").path_join(SYNTHETIC).simplify_path()
	var out := {}
	for path in Disk.files_under(dir):
		out[path] = FileAccess.get_file_as_bytes(dir.path_join(path))
	return with_manifest(out, func(manifest: Dictionary):
		manifest.project.id = project_id
		manifest.snapshot.id = snapshot_id
		manifest.snapshot.version = version)


# draft_of returns files, a release's, as release returns them, as the
# export of the project's working draft writes them (PRD §7.8): its manifest's
# snapshot has the channel draft, the draft's content hash, and when it was
# exported, pulled_at, and neither an ID, a version, a note, nor when it was
# published.
static func draft_of(files: Dictionary, pulled_at: String = "2026-12-04T10:15:00Z") -> Dictionary:
	return with_manifest(files, func(manifest: Dictionary):
		var hash: String = manifest.snapshot.contentHash
		manifest.snapshot = {"channel": "draft", "contentHash": hash, "pulledAt": pulled_at})


# sealed returns files with the file path's text changed by replacing from
# with to, once, and their manifest's files map and content hash computed
# again, as the serializer writes them (PRD §7.3).
static func sealed(files: Dictionary, path: String, from: String, to: String) -> Dictionary:
	var out := files.duplicate()
	var text := (out[path] as PackedByteArray).get_string_from_utf8()
	assert(text.count(from) == 1)
	out[path] = text.replace(from, to).to_utf8_buffer()
	return with_manifest(out, func(manifest: Dictionary):
		var lines := ""
		var paths: Array = manifest.files.keys()
		paths.sort()
		for p in paths:
			manifest.files[p] = Disk.hash_of(out[p])
			lines += "%s %s\n" % [p, manifest.files[p]]
		manifest.snapshot.contentHash = Disk.hash_of(lines.to_utf8_buffer()))


# manifest_of returns the manifest of bytes, parsed.
static func manifest_of(bytes: PackedByteArray) -> Dictionary:
	var json := JSON.new()
	json.parse(bytes.get_string_from_utf8())
	return json.data


# with_manifest returns files with their manifest changed by change, a
# Callable that takes the parsed manifest and changes it.
static func with_manifest(files: Dictionary, change: Callable) -> Dictionary:
	var out := files.duplicate()
	var manifest := manifest_of(files["storycreep.json"])
	change.call(manifest)
	out["storycreep.json"] = JSON.stringify(manifest, "  ", true).to_utf8_buffer()
	return out


# zip_of returns a zip of files, each a member at its path, in the order of
# names, or of the files' paths, sorted, each a String or bytes, as the
# server's export writes one: no member of a directory, which Godot's
# ZIPPacker would add, each compressed with Deflate, or stored, if deflate is
# not set, with the time that the export gives every member.
static func zip_of(files: Dictionary, names: Array = [], deflate: bool = true) -> PackedByteArray:
	var order := names if not names.is_empty() else files.keys()
	if names.is_empty():
		order.sort()
	var out := PackedByteArray()
	var directory := PackedByteArray()
	for name in order:
		var data = files[name]
		var bytes: PackedByteArray = data if typeof(data) == TYPE_PACKED_BYTE_ARRAY else String(data).to_utf8_buffer()
		var packed := bytes
		if deflate and not bytes.is_empty():
			# Godot's Deflate is zlib's, whose two bytes of header and four of
			# checksum wrap the raw stream that a zip holds.
			var z := bytes.compress(FileAccess.COMPRESSION_DEFLATE)
			packed = z.slice(2, z.size() - 4)
		var raw := String(name).to_utf8_buffer()
		var crc := crc32(bytes)
		var method := 8 if deflate and not bytes.is_empty() else 0
		var head := _fields([[4, 0x04034b50], [2, 20], [2, 0], [2, method], [2, 0], [2, 0x21], [4, crc],
			[4, packed.size()], [4, bytes.size()], [2, raw.size()], [2, 0]])
		directory.append_array(_fields([[4, 0x02014b50], [2, 20], [2, 20], [2, 0], [2, method], [2, 0], [2, 0x21],
			[4, crc], [4, packed.size()], [4, bytes.size()], [2, raw.size()], [2, 0], [2, 0], [2, 0], [2, 0], [4, 0],
			[4, out.size()]]))
		directory.append_array(raw)
		out.append_array(head)
		out.append_array(raw)
		out.append_array(packed)
	var at := out.size()
	out.append_array(directory)
	out.append_array(_fields([[4, 0x06054b50], [2, 0], [2, 0], [2, order.size()], [2, order.size()],
		[4, directory.size()], [4, at], [2, 0]]))
	return out


# crc32 returns the CRC-32 of bytes, as a zip records it.
static func crc32(bytes: PackedByteArray) -> int:
	var crc := 0xFFFFFFFF
	for b in bytes:
		crc = crc ^ b
		for k in 8:
			crc = (crc >> 1) ^ (0xEDB88320 if crc & 1 else 0)
	return crc ^ 0xFFFFFFFF


# _fields returns the little-endian bytes of fields, each [its size in bytes,
# its value].
static func _fields(fields: Array) -> PackedByteArray:
	var out := PackedByteArray()
	for f in fields:
		var at := out.size()
		out.resize(at + f[0])
		if f[0] == 2:
			out.encode_u16(at, f[1])
		else:
			out.encode_u32(at, f[1])
	return out


# changed returns zip with the central directory's entry of the member name
# changed by change, a Callable that takes the zip's bytes and the offset of
# the entry, and changes the bytes in place.
static func changed(zip: PackedByteArray, name: String, change: Callable) -> PackedByteArray:
	var out := zip.duplicate()
	var at := 0
	while at + 46 <= out.size():
		if out.decode_u32(at) == 0x02014b50:
			var length := out.decode_u16(at + 28)
			if out.slice(at + 46, at + 46 + length).get_string_from_ascii() == name:
				change.call(out, at)
				return out
		at += 1
	return out


# as_link returns zip with its member name marked, in the central directory,
# as a link of a Unix zip, as a zip of a symbolic link is.
static func as_link(zip: PackedByteArray, name: String) -> PackedByteArray:
	return changed(zip, name, func(b: PackedByteArray, at: int):
		b.encode_u16(at + 4, (3 << 8) | 20)
		b.encode_u32(at + 38, 0xA1FF0000))


# as_directory returns zip with its member name marked as a directory of a
# Unix zip.
static func as_directory(zip: PackedByteArray, name: String) -> PackedByteArray:
	return changed(zip, name, func(b: PackedByteArray, at: int):
		b.encode_u16(at + 4, (3 << 8) | 20)
		b.encode_u32(at + 38, 0x41ED0000))


# as_encrypted returns zip with its member name marked as encrypted.
static func as_encrypted(zip: PackedByteArray, name: String) -> PackedByteArray:
	return changed(zip, name, func(b: PackedByteArray, at: int):
		b.encode_u16(at + 8, b.decode_u16(at + 8) | 0x1))


# as_size returns zip with the size unpacked of its member name declared as
# size.
static func as_size(zip: PackedByteArray, name: String, size: int) -> PackedByteArray:
	return changed(zip, name, func(b: PackedByteArray, at: int):
		b.encode_u32(at + 24, size))


# damaged returns zip with a byte of the data of its member name changed, as
# in transit, which the member's CRC then does not match.
static func damaged(zip: PackedByteArray, name: String) -> PackedByteArray:
	return changed(zip, name, func(b: PackedByteArray, at: int):
		var local := b.decode_u32(at + 42)
		var data := local + 30 + b.decode_u16(local + 26) + b.decode_u16(local + 28)
		var i := data + (b.decode_u32(at + 20) >> 1)
		b[i] = b[i] ^ 0x5A)


# with_comment returns zip with comment as its comment, which its end record
# then declares.
static func with_comment(zip: PackedByteArray, comment: PackedByteArray) -> PackedByteArray:
	var out := zip.duplicate()
	out.encode_u16(out.size() - 2, comment.size())
	out.append_array(comment)
	return out


# hidden_directory returns a comment for zip, as with_comment adds one, that
# holds a copy of zip's central directory, but with its member name declaring
# size unpacked, an end record of it, and a byte after that, so that only the
# archive's own record ends it: an archive that minizip would read by the
# copy.
static func hidden_directory(zip: PackedByteArray, name: String, size: int) -> PackedByteArray:
	var end := zip.size() - 22
	var at := zip.decode_u32(end + 16)
	var out := as_size(zip, name, size).slice(at, at + zip.decode_u32(end + 12))
	var record := zip.slice(end, end + 22)
	record.encode_u32(16, zip.size())
	out.append_array(record)
	out.append(0)
	return out


# with_gap returns zip as an archive whose end record names its central
# directory, but which minizip reads by another: the archive's members after
# as many bytes as its central directory has, its central directory, and,
# between it and the end record, a copy of it in which the member name
# declares size unpacked. minizip reads the central directory that ends where
# the end record starts, and takes the bytes that this puts before the
# archive as bytes before it, which shift every offset that it reads.
static func with_gap(zip: PackedByteArray, name: String, size: int) -> PackedByteArray:
	var end := zip.size() - 22
	var length := zip.decode_u32(end + 12)
	var at := zip.decode_u32(end + 16)
	var out := PackedByteArray()
	out.resize(length)
	out.fill(0)
	out.append_array(zip.slice(0, at))
	# The directory that the end record names, whose members' offsets are
	# past the bytes before them.
	var named := zip.slice(at, at + length)
	var i := 0
	while i + 46 <= named.size():
		named.encode_u32(i + 42, named.decode_u32(i + 42) + length)
		i += 46 + named.decode_u16(i + 28) + named.decode_u16(i + 30) + named.decode_u16(i + 32)
	out.append_array(named)
	out.append_array(as_size(zip, name, size).slice(at, at + length))
	var record := zip.slice(end, end + 22)
	record.encode_u32(16, length + at)
	out.append_array(record)
	return out


# zip64_locator returns the bytes of a ZIP64 end of central directory
# record's signature, as at the offset at of an archive, and after them a
# locator of that record, of one disk, as a member's bytes may hold them.
static func zip64_locator(at: int) -> PackedByteArray:
	var out := _fields([[4, 0x06064b50], [4, 0x07064b50], [4, 0]])
	var offset := PackedByteArray()
	offset.resize(8)
	offset.encode_u64(0, at)
	out.append_array(offset)
	out.append_array(_fields([[4, 1]]))
	return out


# write_game writes files into dir, a game's res://storycreep/, as a pull
# writes them.
static func write_game(dir: String, files: Dictionary) -> void:
	for path in files:
		Disk.write_file(dir.path_join(path), files[path])


static func _fixture(path: String) -> String:
	return ProjectSettings.globalize_path("res://").path_join(FIXTURE).path_join(path).simplify_path()
