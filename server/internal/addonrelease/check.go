package addonrelease

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/CyberCute-Studio/storycreep/server/internal/gdlex"
)

// TestDataDir is the directory of the test-only synthetic version of the
// published format, from the repository's root: its schemas, its fixture,
// and its registration hooks (PRD FR-DATA-03, plan note N84), none of which
// a release of the addon may hold.
const TestDataDir = "testdata/synthetic-schema"

// required are the files, from the addon's directory, that a release zip
// holds: those that its README, its licence, and its plugin's declaration
// need, and the registry of the versions of the published format that it
// reads.
var required = []string{"LICENSE", "README.md", "plugin.cfg", "plugin.gd", "runtime/schema_versions.gd"}

// maxFile bounds the size of a file of a zip that Check reads: the addon's
// largest, its Unicode tables, is some 300 KB.
const maxFile = 16 << 20

// Problem is what Check finds wrong with a release zip: of an entry, by its
// name in the zip, or of the zip as a whole, of Entry "".
type Problem struct{ Entry, Msg string }

func (p Problem) String() string {
	if p.Entry == "" {
		return p.Msg
	}
	return p.Entry + ": " + p.Msg
}

// Check checks a release zip of the addon, named name, of the bytes data,
// against the repository at root (PRD §8.1, FR-DATA-03, plan note N114), and
// returns what it finds wrong, none for a zip that Build wrote of the
// repository. The error is of the repository, which Check cannot read.
//
//   - Its name is ZipName's of a version, and its one top-level directory has
//     its name without .zip. Every other entry is of the directory's
//     addons/storycreep/, or that directory or addons/ itself: a file or a
//     directory, named once, even but for case or a directory's trailing
//     slash, which an install on Windows or macOS would make one, by a path
//     without a "." or ".." segment, a hidden one, whose name starts with a
//     dot, as Build leaves out, a backslash, or a leading slash.
//   - It holds the addon's LICENSE, README.md, plugin.cfg, plugin.gd, and
//     runtime/schema_versions.gd, and its plugin.cfg declares the version of
//     the zip's name.
//   - It holds none of the synthetic version's test data, which
//     testdata/synthetic-schema holds: no file whose text, with LF line
//     endings, is that of one of its files, as the registration hook, and no
//     runtime/schemas/v<N> but of a version that /schema/published holds,
//     named as it is there, as v1;
//     no GDScript that names SYNTHETIC_VERSION, the hook's constant, or holds
//     a string that names synthetic-schema, and no other file that names
//     synthetic-schema, as the version's schemas' $id do.
//   - Its runtime/schema_versions.gd declares the real versions of the
//     published format alone, those that /schema/published holds, and the
//     newest of them as supported_schema's max: the versions of the
//     initializer of its _versions, which supported_schema reads, and which
//     only a registration adds to, as only the hook makes.
func Check(root, name string, data []byte) ([]Problem, error) {
	tests, err := testData(root)
	if err != nil {
		return nil, err
	}
	real, err := realVersions(root)
	if err != nil {
		return nil, err
	}
	var problems []Problem
	add := func(entry, format string, args ...any) {
		problems = append(problems, Problem{entry, fmt.Sprintf(format, args...)})
	}
	version, prefixed := strings.CutPrefix(name, "storycreep-godot-")
	version, suffixed := strings.CutSuffix(version, ".zip")
	if !prefixed || !suffixed || !semver.MatchString(version) {
		add("", "the zip's name is %q, want storycreep-godot-<version>.zip, as storycreep-godot-0.1.0.zip", name)
		version = ""
	}
	r, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		add("", "the file is not a zip: %v", err)
		return problems, nil
	}
	top := strings.TrimSuffix(name, ".zip") + "/"
	addon := top + "addons/storycreep/"
	// files are the required files that the zip holds, by their paths from
	// the addon's directory, with their bytes, which Check reads once it has
	// read every entry; it keeps no other file's.
	files := map[string][]byte{}
	// seen are the entries' names, without a directory's trailing slash, in
	// lower case, as a file system that ignores case, as Windows's and
	// macOS's, names them.
	seen := map[string]bool{}
	for _, f := range r.File {
		n := f.Name
		key := strings.ToLower(strings.TrimSuffix(n, "/"))
		if seen[key] {
			add(n, "the zip holds it twice, of names that are the same but for case or a directory's trailing slash")
			continue
		}
		seen[key] = true
		dir := strings.HasSuffix(n, "/")
		switch mode := f.Mode(); {
		case !cleanPath(n):
			add(n, "is not a path of the zip's own: it has a \".\" or \"..\" segment, an empty one, a backslash, or a leading slash")
			continue
		case hidden(n):
			add(n, "is hidden, or of a hidden directory, whose name starts with a dot, which a release leaves out")
			continue
		case mode.Type() != 0 && mode.Type() != fs.ModeDir, mode.IsDir() != dir:
			add(n, "is neither a file nor a directory")
			continue
		case n == top || n == top+"addons/" || n == addon:
			continue
		case !strings.HasPrefix(n, addon):
			add(n, "is not of %s, the addon's directory in the zip's one top-level directory", addon)
			continue
		case dir:
			continue
		}
		rel := strings.TrimPrefix(n, addon)
		b, err := readFile(f)
		if err != nil {
			add(n, "%v", err)
			continue
		}
		if slices.Contains(required, rel) {
			files[rel] = b
		}
		if path, ok := tests[sum(b)]; ok {
			add(n, "is %s, of the synthetic schema version's test data", path)
		}
		if names, ok := namesTestData(rel, b); ok {
			add(n, "names %s, of the synthetic schema version's test data", names)
		}
		if m := schemaDir.FindStringSubmatch(rel); m != nil {
			if v, err := strconv.Atoi(m[1]); !versionNumber.MatchString(m[1]) || err != nil || !slices.Contains(real, v) {
				add(n, "is a schema of version %s of the published format, which /schema/published does not hold", m[1])
			}
		}
	}
	for _, f := range required {
		if _, ok := files[f]; !ok {
			add("", "the zip holds no %s%s", addon, f)
		}
	}
	if b, ok := files["plugin.cfg"]; ok && version != "" {
		p, err := Plugin(b)
		switch {
		case err != nil:
			add(addon+"plugin.cfg", "%v", err)
		case p["version"] != version:
			add(addon+"plugin.cfg", "declares the version %q, and the zip's name %q", p["version"], version)
		}
	}
	if b, ok := files["runtime/schema_versions.gd"]; ok {
		at := addon + "runtime/schema_versions.gd"
		versions, err := registryVersions(b)
		switch newest := real[len(real)-1]; {
		case err != nil:
			add(at, "%v", err)
		case slices.ContainsFunc(versions, func(v int) bool { return !slices.Contains(real, v) }):
			add(at, "declares the versions %v of the published format, and /schema/published holds %v alone", versions, real)
		case slices.Max(versions) != newest:
			add(at, "declares %d as the newest version of the published format that it reads, and the newest that /schema/published holds is %d",
				slices.Max(versions), newest)
		}
	}
	return problems, nil
}

// cleanPath reports whether a zip's entry's name is a path of the zip's own,
// of segments separated by slashes, none empty, "." or "..", but the empty
// one after a directory's last slash, and without a backslash, which some
// zip readers take for a separator.
func cleanPath(name string) bool {
	segments := strings.Split(strings.TrimSuffix(name, "/"), "/")
	for _, s := range segments {
		if s == "" || s == "." || s == ".." {
			return false
		}
	}
	return !strings.Contains(name, `\`)
}

// hidden reports whether a zip's entry's name has a segment that starts with
// a dot, a hidden file's or directory's, which Build leaves out.
func hidden(name string) bool {
	return slices.ContainsFunc(strings.Split(name, "/"), func(s string) bool { return strings.HasPrefix(s, ".") })
}

// readFile returns the bytes of a zip's file, of at most maxFile.
func readFile(f *zip.File) ([]byte, error) {
	if f.UncompressedSize64 > maxFile {
		return nil, fmt.Errorf("is %d bytes, more than the %d that a file of the addon may be", f.UncompressedSize64, maxFile)
	}
	rc, err := f.Open()
	if err != nil {
		return nil, fmt.Errorf("cannot be read: %w", err)
	}
	defer rc.Close()
	b, err := io.ReadAll(io.LimitReader(rc, maxFile+1))
	if err != nil {
		return nil, fmt.Errorf("cannot be read: %w", err)
	}
	if len(b) > maxFile {
		return nil, fmt.Errorf("is more than the %d bytes that a file of the addon may be", maxFile)
	}
	return b, nil
}

// sum returns the SHA-256 sum of a file's text with LF line endings, so that
// a file and its copy of CRLF line endings have the same.
func sum(b []byte) [sha256.Size]byte {
	return sha256.Sum256(bytes.ReplaceAll(b, []byte("\r\n"), []byte("\n")))
}

// testData returns the files of the synthetic version's test data, by their
// sums, each its path from the repository's root, but for an empty file,
// whose text any empty file has.
func testData(root string) (map[[sha256.Size]byte]string, error) {
	out := map[[sha256.Size]byte]string{}
	dir := filepath.Join(root, filepath.FromSlash(TestDataDir))
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || !d.Type().IsRegular() {
			return err
		}
		b, err := os.ReadFile(path)
		if err != nil || len(b) == 0 {
			return err
		}
		rel, err := filepath.Rel(root, path)
		out[sum(b)] = filepath.ToSlash(rel)
		return err
	})
	if err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("%s holds no file", TestDataDir)
	}
	return out, nil
}

// namesTestData returns how a file of the addon, at the path rel, names the
// synthetic version's test data, and ok true where it does: in GDScript, the
// hook's constant SYNTHETIC_VERSION, or a string that holds synthetic-schema,
// as a path of the hook does; in another file, synthetic-schema anywhere.
// A comment of GDScript that names the test data, as the registry's, which
// says which hook registers the version, is no reference to it.
func namesTestData(rel string, b []byte) (string, bool) {
	const dir = "synthetic-schema"
	if !strings.HasSuffix(rel, ".gd") {
		return dir, bytes.Contains(b, []byte(dir))
	}
	toks, _ := gdlex.Lex(string(b))
	for _, t := range toks {
		switch {
		case t.Is(gdlex.Ident, "SYNTHETIC_VERSION"):
			return fmt.Sprintf("SYNTHETIC_VERSION, the hook's constant, on line %d", t.Line), true
		case t.Kind == gdlex.String && strings.Contains(t.Text, dir):
			return fmt.Sprintf("%s in a string on line %d", dir, t.Line), true
		}
	}
	return "", false
}

// schemaDir is the path of a file of the addon's copy of a version's JSON
// Schemas, from the addon's directory, with what follows the v of its
// directory's name, the version's number.
var schemaDir = regexp.MustCompile(`^runtime/schemas/v([^/]*)/`)

// versionNumber is the number of a version of the published format, as the
// name of its directory of /schema/published has it after the v: without a
// sign or a leading zero.
var versionNumber = regexp.MustCompile(`^[1-9][0-9]{0,8}$`)

// versionsInit is the initializer of the registry's versions in
// schema_versions.gd, as var _versions := {1: {}}, with what its braces hold.
var versionsInit = regexp.MustCompile(`(?m)^var _versions := \{(.*)\}\r?$`)

// versionKey is a version of that initializer, its number and an empty
// Dictionary, which the registry fills with its schemas as it reads them.
var versionKey = regexp.MustCompile(`^\s*(\d{1,9})\s*:\s*\{\s*\}\s*$`)

// registryVersions returns the versions of the published format that a
// schema_versions.gd declares, those of its _versions's initializer, in
// order.
func registryVersions(src []byte) ([]int, error) {
	m := versionsInit.FindSubmatch(src)
	if m == nil {
		return nil, errors.New("declares no var _versions := {…} on a line of its own, the registry's versions, which supported_schema reads")
	}
	var out []int
	for part := range strings.SplitSeq(string(m[1]), ",") {
		k := versionKey.FindStringSubmatch(part)
		if k == nil {
			return nil, fmt.Errorf("declares its versions as {%s}, want each version's number and {}, as {1: {}}", m[1])
		}
		n, _ := strconv.Atoi(k[1])
		out = append(out, n)
	}
	slices.Sort(out)
	return out, nil
}

// realVersions returns the real versions of the published format, those
// whose schemas /schema/published holds, as v1, from the oldest.
func realVersions(root string) ([]int, error) {
	entries, err := os.ReadDir(filepath.Join(root, "schema", "published"))
	if err != nil {
		return nil, err
	}
	var out []int
	for _, e := range entries {
		if number, ok := strings.CutPrefix(e.Name(), "v"); e.IsDir() && ok && versionNumber.MatchString(number) {
			n, _ := strconv.Atoi(number)
			out = append(out, n)
		}
	}
	slices.Sort(out)
	if len(out) == 0 {
		return nil, errors.New("/schema/published holds no version")
	}
	return out, nil
}
