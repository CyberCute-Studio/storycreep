@tool
extends RefCounted

## A downloaded snapshot's archive (PRD FR-SYNC-01, §7.5 step 3, FR-GODOT-03
## AC5): the zip that the export endpoint writes, a member of each file of
## the published layout at its path, which unpack checks whole before it
## writes any of it, and then checks each file of as it writes it into a
## directory of the cache's, which the cache keeps only once every file is
## there (snapshot_cache.gd), so that nothing of an archive that fails a
## check is kept, and nothing under res:// is ever touched.
##
## The archive comes from the network, so it is untrusted. Its central
## directory, which lists its members, is read here, and not only through
## Godot's ZIPReader, which tells neither a member's kind nor its flags: an
## archive is refused, and its offending member named where there is one,
## if it is not one zip of one disk, or is of ZIP64, or has a comment, or
## bytes between its central directory and its end record, none of which an
## export writes, and
## any of which could have ZIPReader read another central directory than
## this one (entries, _end_of, _zip64_of); if a member's path is
## one that the path rules refuse (path_rules.gd), or a second of a name, or
## of one that differs only by case; if a member is not a file, as a
## directory, or a link, which a Unix zip marks in its attributes, is
## encrypted, or is compressed otherwise than stored or with Deflate; if a
## member is larger than MEMBER_LIMIT, or the members together than
## TOTAL_LIMIT, as their sizes declare them, which is all that ZIPReader
## reads of one, so that no archive has the editor hold more; or if it has no
## manifest. The manifest must then be one of the snapshot asked for, of its
## project, the release, or the working draft (§7.8), and the version of the
## published format asked for, of a version of the expression language that
## the addon reads (runtime/builtins.gd, PRD FR-EXPR-04 AC4), which its
## astVersion, a whole number of 1 or more, names, and list every
## other member in its files map, and no file that is not a member. Each member is then read, and must be of its declared size, and
## each file of its manifest's hash. A member whose bytes were damaged, as in
## transit, which its CRC then does not match, has ZIPReader report an error
## of its own to the editor as it reads it, which no API of Godot's that reads
## a member's bytes avoids, before unpack refuses the archive (CORRUPT).
##
## This script parses in Godot 4.2, as every script of the addon does
## (plugin.gd).

const PathRules := preload("path_rules.gd")
const Manifest := preload("manifest.gd")
const Disk := preload("disk.gd")
const Builtins := preload("../../runtime/builtins.gd")
const Timestamps := preload("../timestamps.gd")

## The largest member that an archive may have, in bytes, as it declares its
## size unpacked: 64 MiB, above the largest asset that an instance takes
## (STORYCREEP_ASSET_MAX_BYTES, 50 MB).
const MEMBER_LIMIT := 64 * 1024 * 1024
## The most bytes that an archive's members may have together, unpacked.
const TOTAL_LIMIT := 512 * 1024 * 1024

## The problems of an archive: it is not a zip that unpack reads; a member's
## path is refused by the path rules; a member is a link, or another thing
## that is not a file; it is encrypted; it is compressed otherwise; it is too
## large, or the members together are; there is no manifest; the manifest is
## not one; it is of another snapshot, project, or channel than the one asked
## for; it is of another version of the published format; its expressions
## use a newer version of the expression language than the addon reads; a
## member is not in the manifest's files map; a file of the map is no member;
## a member is not of its declared size; a file is not of its manifest's
## hash; or a file could not be written.
const NOT_ZIP := "not_zip"
const PATH := "path"
const LINK := "link"
const NOT_FILE := "not_file"
const ENCRYPTED := "encrypted"
const METHOD := "method"
const TOO_LARGE := "too_large"
const NO_MANIFEST := "no_manifest"
const BAD_MANIFEST := "bad_manifest"
const OTHER_SNAPSHOT := "other_snapshot"
const OTHER_VERSION := "other_version"
const AST_UNSUPPORTED := "ast_unsupported"
const UNLISTED := "unlisted"
const MISSING := "missing"
const CORRUPT := "corrupt"
const HASH := "hash"
const WRITE_FAILED := "write_failed"

const _END := 0x06054b50
const _END64_LOCATOR := 0x07064b50
const _END64 := 0x06064b50
const _ENTRY := 0x02014b50
const _STORED := 0
const _DEFLATE := 8
# The hosts of a member's "version made by" whose attributes are Unix modes:
# Unix, and macOS's.
const _UNIX_HOSTS := [3, 19]


## Checks the archive zip, of the release snapshot_id of the project
## project_id, or of its working draft for "", at the version schema of the
## published format, and writes its
## files into dir, a directory that does not exist yet, through the file at
## zip_path, which it writes the archive to for ZIPReader, and which the
## caller removes after, as it removes dir if the check fails. Returns
## {"ok": true, "manifest": the manifest, as Manifest.parse reads it}, or
## {"ok": false, "error": the problem, "path": the member's or file's path,
## or "", "problem": the path rules' problem, for PATH, with "listed": true
## where the path is one that the manifest's files map lists, not a
## member's, "detail": what was found, for OTHER_SNAPSHOT, OTHER_VERSION, and
## BAD_MANIFEST, and the manifest's astVersion for AST_UNSUPPORTED}. An
## archive whose expressions the addon cannot evaluate is refused before any
## of its files is written: the addon is to be updated first (§7.9).
static func unpack(zip: PackedByteArray, zip_path: String, dir: String, project_id: String,
		snapshot_id: String, schema: int) -> Dictionary:
	var listed := entries(zip)
	if not listed.ok:
		return listed
	var by_name := {}
	for entry in listed.entries:
		by_name[entry.name] = entry
	if not by_name.has(PathRules.MANIFEST):
		return _refused(NO_MANIFEST, "")
	if Disk.write_file(zip_path, zip) != OK:
		return _refused(WRITE_FAILED, "")
	var reader := ZIPReader.new()
	if reader.open(zip_path) != OK:
		return _refused(NOT_ZIP, "")
	var out := _unpack(reader, by_name, dir, project_id, snapshot_id, schema)
	reader.close()
	return out


## Returns the members of the archive zip as its central directory lists
## them, once each is one that unpack takes: {"ok": true, "entries": each
## {"name", "size", its size unpacked}, in the order of the directory}, or a
## refusal, as unpack returns one, of every problem that the directory shows,
## the first in its order.
static func entries(zip: PackedByteArray) -> Dictionary:
	var end := _end_of(zip)
	if end < 0 or _zip64_of(zip):
		return _refused(NOT_ZIP, "")
	var count := zip.decode_u16(end + 10)
	var size := zip.decode_u32(end + 12)
	var at := zip.decode_u32(end + 16)
	# minizip reads the central directory that ends where the end record
	# starts, whatever offset the record names, and takes the bytes between
	# them as bytes before the archive, which shift every offset that it
	# reads: a directory that does not end at the record is refused.
	if zip.decode_u16(end + 4) != 0 or zip.decode_u16(end + 6) != 0 or zip.decode_u16(end + 8) != count \
			or count == 0xFFFF or size == 0xFFFFFFFF or at == 0xFFFFFFFF or at + size != end \
			or (end >= 20 and zip.decode_u32(end - 20) == _END64_LOCATOR):
		return _refused(NOT_ZIP, "")
	var out := []
	var seen := {}
	var total := 0
	var stop := at + size
	for i in count:
		if at + 46 > stop or zip.decode_u32(at) != _ENTRY:
			return _refused(NOT_ZIP, "")
		var made_by := zip.decode_u16(at + 4)
		var flags := zip.decode_u16(at + 8)
		var method := zip.decode_u16(at + 10)
		var packed := zip.decode_u32(at + 20)
		var unpacked := zip.decode_u32(at + 24)
		var name_length := zip.decode_u16(at + 28)
		var next := at + 46 + name_length + zip.decode_u16(at + 30) + zip.decode_u16(at + 32)
		var attributes := zip.decode_u32(at + 38)
		if next > stop:
			return _refused(NOT_ZIP, "")
		var raw := zip.slice(at + 46, at + 46 + name_length)
		var name := raw.get_string_from_ascii() if _printable(raw) else ""
		if name == "":
			# A name of other bytes is of no file of a snapshot: the dock shows
			# its bytes, each that is not printable ASCII as an escape.
			return {"ok": false, "error": PATH, "path": _escaped(raw), "problem": PathRules.NOT_ALLOWED}
		var problem := PathRules.problem_after(name, seen)
		if problem != "":
			return {"ok": false, "error": PATH, "path": name, "problem": problem}
		if made_by >> 8 in _UNIX_HOSTS:
			var kind := (attributes >> 16) & 0xF000
			if kind == 0xA000:
				return _refused(LINK, name)
			if kind != 0 and kind != 0x8000:
				return _refused(NOT_FILE, name)
		if attributes & 0x10:
			return _refused(NOT_FILE, name)
		if flags & 0x1:
			return _refused(ENCRYPTED, name)
		if method != _STORED and method != _DEFLATE:
			return _refused(METHOD, name)
		if packed == 0xFFFFFFFF or unpacked == 0xFFFFFFFF:
			return _refused(NOT_ZIP, "")
		if unpacked > MEMBER_LIMIT:
			return _refused(TOO_LARGE, name)
		total += unpacked
		if total > TOTAL_LIMIT:
			return _refused(TOO_LARGE, "")
		out.append({"name": name, "size": unpacked})
		at = next
	return {"ok": true, "entries": out}


static func _unpack(reader: ZIPReader, by_name: Dictionary, dir: String, project_id: String,
		snapshot_id: String, schema: int) -> Dictionary:
	# ZIPReader finds the members by a central directory of its own reading,
	# which must be the one read here.
	var found := Array(reader.get_files())
	var names := by_name.keys()
	found.sort()
	names.sort()
	if found != names:
		return _refused(NOT_ZIP, "")
	var text := reader.read_file(PathRules.MANIFEST)
	if text.size() != by_name[PathRules.MANIFEST].size:
		return _refused(CORRUPT, PathRules.MANIFEST)
	var manifest := Manifest.parse(Disk.text_of(text))
	if not manifest.ok:
		if manifest.error == Manifest.BAD_PATH:
			return {"ok": false, "error": PATH, "path": manifest.path, "problem": manifest.problem, "listed": true}
		return {"ok": false, "error": BAD_MANIFEST, "path": PathRules.MANIFEST, "detail": manifest.error}
	var channel := Manifest.RELEASE if snapshot_id != "" else Manifest.DRAFT
	if manifest.project_id != project_id or manifest.channel != channel or manifest.snapshot_id != snapshot_id:
		var named: String = manifest.snapshot_id if manifest.channel == Manifest.RELEASE else manifest.channel
		return {"ok": false, "error": OTHER_SNAPSHOT, "path": PathRules.MANIFEST,
			"detail": "%s %s" % [manifest.project_id, named]}
	# The draft's manifest records when it was exported (§7.8), an RFC 3339
	# time, which its confirmation names, and the dock's indicator, as the
	# game's manifest reads it (LocalPin.read).
	if channel == Manifest.DRAFT and Timestamps.utc_minute(manifest.pulled_at) == "":
		return {"ok": false, "error": BAD_MANIFEST, "path": PathRules.MANIFEST, "detail": "pulledAt"}
	if manifest.schema_version != schema:
		return {"ok": false, "error": OTHER_VERSION, "path": PathRules.MANIFEST, "detail": str(manifest.schema_version)}
	# Every manifest declares its astVersion, a whole number of 1 or more:
	# one that declares none cannot be checked against the addon's.
	if manifest.ast_version < 1:
		return {"ok": false, "error": BAD_MANIFEST, "path": PathRules.MANIFEST, "detail": "astVersion"}
	if manifest.ast_version > Builtins.AST_VERSION:
		return {"ok": false, "error": AST_UNSUPPORTED, "path": PathRules.MANIFEST, "detail": str(manifest.ast_version)}
	for name in names:
		if name != PathRules.MANIFEST and not manifest.files.has(name):
			return _refused(UNLISTED, name)
	var paths: Array = manifest.files.keys()
	paths.sort()
	for path in paths:
		if not by_name.has(path):
			return _refused(MISSING, path)
	for path in paths:
		var bytes := reader.read_file(path)
		if bytes.size() != by_name[path].size:
			return _refused(CORRUPT, path)
		if Disk.hash_of(bytes) != manifest.files[path]:
			return _refused(HASH, path)
		if Disk.write_file(dir.path_join(path), bytes) != OK:
			return _refused(WRITE_FAILED, path)
	if Disk.write_file(dir.path_join(PathRules.MANIFEST), text) != OK:
		return _refused(WRITE_FAILED, PathRules.MANIFEST)
	return {"ok": true, "manifest": manifest}


# _end_of returns where the archive's end of central directory record starts,
# or -1 if it has none that ends the archive without a comment. ZIPReader
# reads an archive with minizip, which takes the last signature of a record
# in its last 64 KiB for its record, whatever its comment says, so a comment
# may hold a record of another central directory, which entries would not
# have checked: an archive with a comment, which no export writes, is
# refused. A signature that minizip finds after this record's start stops it
# opening the archive, as a record cut short.
static func _end_of(zip: PackedByteArray) -> int:
	var at := zip.size() - 22
	if at < 0 or zip.decode_u32(at) != _END or zip.decode_u16(at + 20) != 0:
		return -1
	return at


# _zip64_of reports whether minizip would read zip as one of ZIP64, which it
# does if its last 64 KiB hold a ZIP64 end of central directory locator,
# wherever it is there, of one disk, whose offset holds a ZIP64 record's
# signature: minizip looks for one before the end record, and would then
# read that record's central directory, not the one that entries checks.
# Each locator in a little more than those 64 KiB is looked at, not only the
# last, which minizip takes, and no export holds one.
static func _zip64_of(zip: PackedByteArray) -> bool:
	var size := zip.size()
	if size < 20:
		return false
	var stop := maxi(0, size - 0x10000 - 64)
	var at := zip.rfind(0x50, size - 4)
	while at >= stop:
		if zip.decode_u32(at) == _END64_LOCATOR and at + 20 <= size and zip.decode_u32(at + 4) == 0 \
				and zip.decode_u32(at + 16) == 1:
			var record := zip.decode_u64(at + 8)
			if record >= 0 and record + 4 <= size and zip.decode_u32(record) == _END64:
				return true
		# rfind counts a negative start from the end of the array.
		at = zip.rfind(0x50, at - 1) if at > 0 else -1
	return false


static func _refused(problem: String, path: String) -> Dictionary:
	return {"ok": false, "error": problem, "path": path}


# _printable reports whether raw is a name of printable ASCII alone, without
# a space, as every path of a snapshot is.
static func _printable(raw: PackedByteArray) -> bool:
	if raw.is_empty():
		return false
	for b in raw:
		if b < 0x21 or b > 0x7E:
			return false
	return true


# _escaped returns the bytes of a name, as the dock shows them: printable
# ASCII as it is, and each other byte as \xNN, which PathRules.shown then
# leaves as it is.
static func _escaped(raw: PackedByteArray) -> String:
	var out := ""
	for b in raw:
		out += char(b) if b >= 0x20 and b <= 0x7E else "\\x%02x" % b
	return out

