package addonrelease

import (
	"slices"
	"strings"
	"testing"
)

// TestAssetStore checks that the addon's entry in the Godot Asset Store is
// the addon's, as the Asset Library's entry is: its name, licence, source,
// oldest Godot minor, and the range that its description names, with tags
// and a thumbnail that the store's guidelines take; and that a release's
// entry names its version, its tag, and its zip, and no maximum.
func TestAssetStore(t *testing.T) {
	library, err := ReadAssetLibrary(root)
	if err != nil {
		t.Fatal(err)
	}
	a, err := ReadAssetStore(root)
	if err != nil {
		t.Fatal(err)
	}
	if problems, err := a.Problems(root, library); err != nil || len(problems) > 0 {
		t.Errorf("the entry's problems are %q, %v, want none", problems, err)
	}
	minimum, _, err := Declared(root)
	if err != nil {
		t.Fatal(err)
	}

	md := a.Markdown("1.2.3", library.RepositoryURL)
	for _, want := range []string{
		"| Settings | License | MIT |",
		"| Versions | Name | 1.2.3 |",
		"| Versions | File | Upload " + library.For("1.2.3").DownloadURL + " |",
		"| Versions | Minimum Godot version | " + minimum.String() + " |",
		"| Versions | Maximum Godot version | Leave it empty |",
		library.RepositoryURL + "/blob/godot-addon-v1.2.3/" + a.Thumbnail + " |",
		library.RepositoryURL + "/releases/tag/godot-addon-v1.2.3 |",
	} {
		if !strings.Contains(md, want) {
			t.Errorf("the release's entry does not hold %q:\n%s", want, md)
		}
	}
	for line := range strings.Lines(md) {
		if n := strings.Count(line, " | "); n != 2 {
			t.Errorf("the row %q has %d cells, want 3", line, n+1)
		}
	}

	for _, c := range []struct {
		name string
		edit func(*AssetStore)
		want string
	}{
		{"another name", func(a *AssetStore) { a.Name = "Storycreep Godot" }, "its name is"},
		{"a slug with a space", func(a *AssetStore) { a.Slug = "Story creep" }, "its slug is"},
		{"no summary", func(a *AssetStore) { a.Summary = " " }, "it has no summary"},
		{"a description of another range", func(a *AssetStore) { a.Description = "It supports Godot 4." }, "its description does not say"},
		{"a full project", func(a *AssetStore) { a.Type = "Full Project" }, "its type is"},
		{"no tags", func(a *AssetStore) { a.Tags = nil }, "it has no tags"},
		{"a blank tag", func(a *AssetStore) { a.Tags = []string{""} }, "is blank"},
		{"its name as a tag", func(a *AssetStore) { a.Tags = []string{"storycreep"} }, "is its name"},
		{"a tag twice", func(a *AssetStore) { a.Tags = []string{"Dialogue", "dialogue"} }, "is there twice"},
		{"another licence", func(a *AssetStore) { a.License = "GPL v3" }, "its licence is"},
		{"the whole repository, of another licence, as its source", func(a *AssetStore) { a.SourceURL = library.RepositoryURL }, "its source is"},
		{"another Godot version", func(a *AssetStore) { a.MinimumGodotVersion = "4.2" }, "its minimum Godot version is"},
		{"no disclosure", func(a *AssetStore) { a.AIDisclosure = "" }, "does not say how AI was used"},
		{"a square thumbnail", func(a *AssetStore) { a.Thumbnail = "web/app/public/icons/icon-512.png" }, "want 16:9"},
		{"a thumbnail that is no PNG", func(a *AssetStore) { a.Thumbnail = "web/app/public/favicon.svg" }, "is not a PNG"},
		{"a thumbnail outside the repository", func(a *AssetStore) { a.Thumbnail = "../icon.png" }, "is not a path of the repository"},
	} {
		t.Run(c.name, func(t *testing.T) {
			b := a
			c.edit(&b)
			problems, err := b.Problems(root, library)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.ContainsFunc(problems, func(p string) bool { return strings.Contains(p, c.want) }) {
				t.Errorf("Problems = %q, want one that says %q", problems, c.want)
			}
		})
	}
}

// TestBuildInstallsFromAssetStore checks that Godot 4.7's installer, which
// takes the store's zip, puts the addon at res://addons/storycreep/: it
// leaves out a zip's top-level directory where the zip's first entry is that
// directory, or of it, every other entry is of it too, and it is not
// addons/ (_check_has_toplevel and open_asset of
// editor/asset_library/editor_asset_installer.cpp, at 4.7-stable).
func TestBuildInstallsFromAssetStore(t *testing.T) {
	_, data, err := Build(root)
	if err != nil {
		t.Fatal(err)
	}
	entries := unzip(t, data)
	top, _, ok := strings.Cut(entries[0].name, "/")
	if !ok || top == "addons" {
		t.Fatalf("the zip's first entry is %q, want one of a top-level directory other than addons/", entries[0].name)
	}
	for _, e := range entries {
		at, ok := strings.CutPrefix(e.name, top+"/")
		if !ok {
			t.Errorf("%s is not of %s/, so the installer would leave no directory out", e.name, top)
		}
		if at != "" && at != "addons/" && !strings.HasPrefix(at, "addons/storycreep/") {
			t.Errorf("%s installs at res://%s, want it in res://addons/storycreep/", e.name, at)
		}
	}
}
