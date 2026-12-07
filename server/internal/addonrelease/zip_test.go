package addonrelease

import (
	"archive/zip"
	"bytes"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// root is the repository's root.
var root = filepath.Join("..", "..", "..")

// file is a file or a directory of a zip, by its name.
type file struct {
	name string
	body []byte
	// mode is the entry's, or 0 for a file's or, of a name that ends in a
	// slash, a directory's.
	mode fs.FileMode
}

// unzip returns the entries of a zip, in order.
func unzip(t *testing.T, data []byte) []file {
	t.Helper()
	r, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	var out []file
	for _, f := range r.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, file{name: f.Name, body: b})
	}
	return out
}

// rezip returns a zip of the entries, a directory's of a name that ends in a
// slash.
func rezip(t *testing.T, files []file) []byte {
	t.Helper()
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, f := range files {
		h := &zip.FileHeader{Name: f.name, Method: zip.Deflate}
		h.SetMode(0o644)
		if strings.HasSuffix(f.name, "/") {
			h.SetMode(fs.ModeDir | 0o755)
		}
		if f.mode != 0 {
			h.SetMode(f.mode)
		}
		fw, err := w.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := fw.Write(f.body); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// TestBuild checks that the addon's release zip holds every file of the
// addon, but the hidden ones, as they are, at addons/storycreep/ in its one
// top-level directory, which is named as the zip, of the version that its
// plugin.cfg declares; that two builds are the same, byte for byte; and that
// Check finds nothing wrong with it.
func TestBuild(t *testing.T) {
	name, data, err := Build(root)
	if err != nil {
		t.Fatal(err)
	}
	version, err := Version(root)
	if err != nil {
		t.Fatal(err)
	}
	if name != ZipName(version) {
		t.Errorf("Build named the zip %s, want %s", name, ZipName(version))
	}
	_, again, err := Build(root)
	if err != nil || !bytes.Equal(data, again) {
		t.Errorf("two builds of the zip differ: %v", err)
	}
	if problems, err := Check(root, name, data); err != nil || len(problems) > 0 {
		t.Errorf("Check of the zip that Build wrote = %v, %v, want nothing wrong", problems, err)
	}

	top := strings.TrimSuffix(name, ".zip") + "/"
	got := map[string][]byte{}
	for _, f := range unzip(t, data) {
		got[f.name] = f.body
	}
	dir := filepath.Join(root, filepath.FromSlash(AddonDir))
	want := []string{top, top + "addons/", top + "addons/storycreep/"}
	err = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || path == dir {
			return err
		}
		if strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		rel, _ := filepath.Rel(dir, path)
		at := top + "addons/storycreep/" + filepath.ToSlash(rel)
		if d.IsDir() {
			want = append(want, at+"/")
			return nil
		}
		want = append(want, at)
		b, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if !bytes.Equal(got[at], b) {
			t.Errorf("the zip's %s is not the addon's %s", at, rel)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if names := slices.Sorted(func(yield func(string) bool) {
		for n := range got {
			if !yield(n) {
				return
			}
		}
	}); !slices.Equal(names, slices.Sorted(slices.Values(want))) {
		t.Errorf("the zip holds %q, want %q", names, want)
	}
}

// TestBuildLeavesOutHiddenFiles checks that the zip of an addon leaves out
// its hidden files and directories, which Godot's editor ignores, and is
// named by the version of its plugin.cfg; and that an addon of a
// pre-release's version, which the release workflow would draft as a
// release, has none.
func TestBuildLeavesOutHiddenFiles(t *testing.T) {
	dir := t.TempDir()
	addon := filepath.Join(dir, filepath.FromSlash(AddonDir))
	write := func(path, text string) {
		p := filepath.Join(addon, filepath.FromSlash(path))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for path, text := range map[string]string{
		"plugin.cfg":        "[plugin]\n\nname=\"Storycreep\"\nversion=\"1.2.3\"\n",
		"runtime/a.gd":      "extends RefCounted\n",
		".gdignore":         "",
		".hidden/b.gd":      "extends RefCounted\n",
		"runtime/.DS_Store": "x",
	} {
		write(path, text)
	}
	name, data, err := Build(dir)
	if err != nil {
		t.Fatal(err)
	}
	if name != "storycreep-godot-1.2.3.zip" {
		t.Errorf("Build named the zip %s, want storycreep-godot-1.2.3.zip", name)
	}
	var names []string
	for _, f := range unzip(t, data) {
		names = append(names, f.name)
	}
	const top = "storycreep-godot-1.2.3/"
	want := []string{top, top + "addons/", top + "addons/storycreep/", top + "addons/storycreep/plugin.cfg",
		top + "addons/storycreep/runtime/", top + "addons/storycreep/runtime/a.gd"}
	if !slices.Equal(names, want) {
		t.Errorf("the zip holds %q, want %q", names, want)
	}

	write("plugin.cfg", "[plugin]\n\nname=\"Storycreep\"\nversion=\"1.2.3-beta.1\"\n")
	if name, _, err := Build(dir); err == nil || !strings.Contains(err.Error(), "MAJOR.MINOR.PATCH") {
		t.Errorf("Build of an addon of version 1.2.3-beta.1 = %s, %v, want an error that wants MAJOR.MINOR.PATCH", name, err)
	}
}

// TestCheck checks that Check refuses a zip that holds anything but the
// addon, laid out as Build lays it out: the synthetic schema version's test
// data, as its registration hook, however it is named or its line endings
// written; a registry of the published format's versions that declares
// another newest version than the newest real one, as the synthetic one; a
// file outside the addon's directory, a hidden one, or one named twice, even
// but for case; and a zip of another version, or not a zip at all (PRD
// FR-DATA-03, plan item 107).
func TestCheck(t *testing.T) {
	name, data, err := Build(root)
	if err != nil {
		t.Fatal(err)
	}
	top := strings.TrimSuffix(name, ".zip") + "/"
	addon := top + "addons/storycreep/"
	base := unzip(t, data)
	read := func(path string) []byte {
		b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(path)))
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	hook := read(TestDataDir + "/register.gd")
	with := func(extra ...file) []file { return append(slices.Clone(base), extra...) }
	edit := func(at string, f func([]byte) []byte) []file {
		out := slices.Clone(base)
		for i := range out {
			if out[i].name == at {
				out[i].body = f(out[i].body)
				return out
			}
		}
		t.Fatalf("the zip has no %s", at)
		return nil
	}
	without := func(at string) []file {
		return slices.DeleteFunc(slices.Clone(base), func(f file) bool { return f.name == at })
	}
	registry := addon + "runtime/schema_versions.gd"
	versions := func(with string) []file {
		return edit(registry, func(b []byte) []byte {
			const init = "var _versions := {1: {}}"
			if !bytes.Contains(b, []byte(init)) {
				t.Fatalf("schema_versions.gd declares no %s", init)
			}
			return bytes.Replace(b, []byte(init), []byte(with), 1)
		})
	}
	for _, c := range []struct {
		name  string
		zip   string
		files []file
		want  string
	}{
		{"the registration hook of the synthetic version", name, with(file{name: addon + "register.gd", body: hook}),
			addon + "register.gd: is testdata/synthetic-schema/register.gd"},
		{"the hook, renamed, of CRLF line endings", name,
			with(file{name: addon + "runtime/versions.gd", body: bytes.ReplaceAll(hook, []byte("\n"), []byte("\r\n"))}),
			addon + "runtime/versions.gd: is testdata/synthetic-schema/register.gd"},
		{"a script that names the hook's constant", name,
			with(file{name: addon + "runtime/extra.gd", body: []byte("extends RefCounted\n\nconst SYNTHETIC_VERSION := 2\n")}),
			addon + "runtime/extra.gd: names SYNTHETIC_VERSION"},
		{"a script that loads the hook", name,
			with(file{name: addon + "runtime/extra.gd", body: []byte("extends RefCounted\n\nvar hook = load(\"res://../testdata/synthetic-schema/register.gd\")\n")}),
			addon + "runtime/extra.gd: names synthetic-schema in a string on line 3"},
		{"a schema of the synthetic version", name,
			with(file{name: addon + "runtime/schemas/v2/board.schema.json", body: read(TestDataDir + "/published/v2/board.schema.json")}),
			addon + "runtime/schemas/v2/board.schema.json: is a schema of version 2"},
		{"a schema of a version named as no directory of /schema/published", name,
			with(file{name: addon + "runtime/schemas/v01/board.schema.json", body: []byte("{}")}),
			addon + "runtime/schemas/v01/board.schema.json: is a schema of version 01"},
		{"a JSON file that names the test data", name,
			with(file{name: addon + "runtime/extra.json", body: []byte(`{"$id": "https://example.com/testdata/synthetic-schema/x.json"}`)}),
			addon + "runtime/extra.json: names synthetic-schema"},
		{"a registry that reads the synthetic version", name, versions("var _versions := {1: {}, 2: {}}"),
			registry + ": declares the versions [1 2] of the published format, and /schema/published holds [1] alone"},
		{"a registry of no version", name, versions("var _versions := {}"),
			registry + ": declares its versions as {}"},
		{"a registry whose versions cannot be read", name, versions("var _versions := _all()"),
			registry + ": declares no var _versions"},
		{"no registry", name, without(registry), "the zip holds no " + registry},
		{"no plugin.cfg", name, without(addon + "plugin.cfg"), "the zip holds no " + addon + "plugin.cfg"},
		{"a file beside the addon", name, with(file{name: top + "README.md", body: []byte("x")}),
			top + "README.md: is not of " + addon},
		{"a top-level directory of another name", name, with(file{name: "other/addons/storycreep/x.gd", body: []byte("x")}),
			"other/addons/storycreep/x.gd: is not of " + addon},
		{"a path that leaves the addon", name, with(file{name: addon + "../../../x.gd", body: []byte("x")}),
			addon + "../../../x.gd: is not a path of the zip's own"},
		{"a path of a backslash", name, with(file{name: addon + `runtime\x.gd`, body: []byte("x")}),
			addon + `runtime\x.gd: is not a path of the zip's own`},
		{"an entry twice", name, with(file{name: addon + "plugin.gd", body: []byte("x")}), addon + "plugin.gd: the zip holds it twice"},
		{"an entry twice but for case", name, with(file{name: addon + "Plugin.gd", body: []byte("x")}), addon + "Plugin.gd: the zip holds it twice"},
		{"a file of a directory's name", name, with(file{name: addon + "runtime", body: []byte("x")}), addon + "runtime: the zip holds it twice"},
		{"a hidden file", name, with(file{name: addon + "runtime/.gdignore"}), addon + "runtime/.gdignore: is hidden"},
		{"a file of a hidden directory", name, with(file{name: addon + ".git/config", body: []byte("x")}), addon + ".git/config: is hidden"},
		{"a link", name, with(file{name: addon + "runtime/link.gd", body: []byte("../../../../etc/passwd"), mode: fs.ModeSymlink | 0o777}),
			addon + "runtime/link.gd: is neither a file nor a directory"},
		{"another version's name", "storycreep-godot-9.9.9.zip", rename(base, top, "storycreep-godot-9.9.9/"),
			`storycreep-godot-9.9.9/addons/storycreep/plugin.cfg: declares the version "` +
				strings.TrimSuffix(strings.TrimPrefix(name, "storycreep-godot-"), ".zip") + `", and the zip's name "9.9.9"`},
		{"a name of no release", "addon.zip", base, `the zip's name is "addon.zip"`},
		{"a version's name, without storycreep-godot-", "9.9.9.zip", rename(base, top, "9.9.9/"), `the zip's name is "9.9.9.zip"`},
		{"a pre-release's name", "storycreep-godot-9.9.9-beta.1.zip", rename(base, top, "storycreep-godot-9.9.9-beta.1/"),
			`the zip's name is "storycreep-godot-9.9.9-beta.1.zip"`},
	} {
		t.Run(c.name, func(t *testing.T) {
			problems, err := Check(root, c.zip, rezip(t, c.files))
			if err != nil {
				t.Fatal(err)
			}
			if c.want == "" {
				if len(problems) > 0 {
					t.Errorf("Check = %v, want nothing wrong", problems)
				}
				return
			}
			if !slices.ContainsFunc(problems, func(p Problem) bool { return strings.HasPrefix(p.String(), c.want) }) {
				t.Errorf("Check = %q, want a problem that starts %q", problems, c.want)
			}
		})
	}

	if problems, err := Check(root, name, []byte("not a zip")); err != nil ||
		!slices.ContainsFunc(problems, func(p Problem) bool { return strings.HasPrefix(p.Msg, "the file is not a zip") }) {
		t.Errorf("Check of a file that is not a zip = %v, %v, want that it is not one", problems, err)
	}
}

// TestCheckNewestVersion checks that Check refuses a registry that reads only
// real versions, but not the newest, of a repository whose /schema/published
// holds a version that the addon's registry does not, as once a real version
// 2 lands.
func TestCheckNewestVersion(t *testing.T) {
	name, data, err := Build(root)
	if err != nil {
		t.Fatal(err)
	}
	fixture := t.TempDir()
	for _, dir := range []string{"schema/published/v1", "schema/published/v2", TestDataDir} {
		if err := os.MkdirAll(filepath.Join(fixture, filepath.FromSlash(dir)), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	hook, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(TestDataDir), "register.gd"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(fixture, filepath.FromSlash(TestDataDir), "register.gd"), hook, 0o644); err != nil {
		t.Fatal(err)
	}
	problems, err := Check(fixture, name, data)
	if err != nil {
		t.Fatal(err)
	}
	registry := strings.TrimSuffix(name, ".zip") + "/addons/storycreep/runtime/schema_versions.gd"
	want := registry + ": declares 1 as the newest version of the published format that it reads, and the newest that /schema/published holds is 2"
	if !slices.ContainsFunc(problems, func(p Problem) bool { return p.String() == want }) {
		t.Errorf("Check = %q, want %q", problems, want)
	}
}

// rename returns the files, each of the top-level directory from instead of
// to.
func rename(files []file, from, to string) []file {
	out := slices.Clone(files)
	for i := range out {
		out[i].name = to + strings.TrimPrefix(out[i].name, from)
	}
	return out
}

// TestRegistryVersions checks how Check reads the versions that the addon's
// registry declares, and that the addon's own declares the newest real one.
func TestRegistryVersions(t *testing.T) {
	for src, want := range map[string][]int{
		"var _versions := {1: {}}\n":           {1},
		"var _versions := {2: {}, 1: { }}\r\n": {1, 2},
	} {
		if got, err := registryVersions([]byte(src)); err != nil || !slices.Equal(got, want) {
			t.Errorf("registryVersions(%q) = %v, %v, want %v", src, got, err, want)
		}
	}
	for _, src := range []string{"", "# var _versions := {1: {}}\n", "var _versions := {1: {\"a\": 1}}\n", "var _versions := {}\n"} {
		if got, err := registryVersions([]byte(src)); err == nil {
			t.Errorf("registryVersions(%q) = %v, want an error", src, got)
		}
	}
	b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(AddonDir), "runtime", "schema_versions.gd"))
	if err != nil {
		t.Fatal(err)
	}
	real, err := realVersions(root)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := registryVersions(b); err != nil || !slices.Equal(got, real) {
		t.Errorf("the addon's registry declares %v, %v, want the real versions %v", got, err, real)
	}
}

func TestPlugin(t *testing.T) {
	got, err := Plugin([]byte("; a comment\n[other]\nx=1\n\n[plugin]\r\n\r\nname=\"Storycreep\"\r\nversion=\"0.1.0\"\r\n"))
	if err != nil || got["name"] != "Storycreep" || got["version"] != "0.1.0" || len(got) != 2 {
		t.Errorf("Plugin = %v, %v, want its name and version", got, err)
	}
	if got, err := Plugin([]byte("[plugin]\nversion=\"0.1.0\" # a comment\n")); err == nil {
		t.Errorf("Plugin of a line that is no value = %v, want an error", got)
	}
}

func TestVersionOfTag(t *testing.T) {
	for tag, want := range map[string]string{
		"godot-addon-v0.1.0":         "0.1.0",
		"godot-addon-v1.0.0-rc.1":    "",
		"godot-addon-v01.0.0":        "",
		"godot-addon-v1.0":           "",
		"v0.1.0":                     "",
		"godot-addon-v0.1.0/../main": "",
	} {
		if got, ok := VersionOfTag(tag); got != want || ok != (want != "") {
			t.Errorf("VersionOfTag(%q) = %q, %v, want %q", tag, got, ok, want)
		}
	}
	if got := Tag("0.1.0"); got != "godot-addon-v0.1.0" {
		t.Errorf("Tag(0.1.0) = %q", got)
	}
}
