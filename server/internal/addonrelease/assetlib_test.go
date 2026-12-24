package addonrelease

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// TestTutorialGodotRange checks that the documentation's tutorial, Make your
// first game, in English and in Czech, has its reader take a Godot of the
// range that the addon declares, from its oldest minor to its newest.
func TestTutorialGodotRange(t *testing.T) {
	minimum, newest, err := Declared(root)
	if err != nil {
		t.Fatal(err)
	}
	for path, want := range map[string]string{
		"docs/first-game.md":    fmt.Sprintf("Godot, from version %s to %s,", minimum, newest),
		"docs-cs/first-game.md": fmt.Sprintf("Godot ve verzi %s až %s,", minimum, newest),
	} {
		b, err := os.ReadFile(filepath.Join(root, "web", "site", "src", "content", filepath.FromSlash(path)))
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(b), want) {
			t.Errorf("%s does not say %q, the range of Godot minors that the addon declares", path, want)
		}
	}
}

// TestAssetLibrary checks that the addon's entry in the Godot Asset Library
// is the addon's: its name, licence, the oldest Godot minor that it supports,
// the range that it declares in its description, the release's zip as its
// download, and an icon of the repository at the release's tag; and that a
// release's entry and notes name its version, its tag, and its zip.
func TestAssetLibrary(t *testing.T) {
	a, err := ReadAssetLibrary(root)
	if err != nil {
		t.Fatal(err)
	}
	if problems, err := a.Problems(root); err != nil || len(problems) > 0 {
		t.Errorf("the entry's problems are %q, %v, want none", problems, err)
	}
	minimum, newest, err := Declared(root)
	if err != nil {
		t.Fatal(err)
	}

	r := a.For("1.2.3")
	if want := a.RepositoryURL + "/releases/download/godot-addon-v1.2.3/storycreep-godot-1.2.3.zip"; r.DownloadURL != want {
		t.Errorf("the release's download is %q, want %q", r.DownloadURL, want)
	}
	if strings.Contains(r.IconURL, "{") || !strings.Contains(r.IconURL, "/godot-addon-v1.2.3/") {
		t.Errorf("the release's icon is %q, want the icon at its tag", r.IconURL)
	}
	// The rows are the Asset Library's form's fields, by their labels there
	// (templates/_asset_fields.phtml of godotengine/godot-asset-library), in
	// its order.
	md := a.Markdown("1.2.3")
	var labels []string
	for line := range strings.Lines(md) {
		if cells := strings.Split(line, " | "); len(cells) > 1 && cells[0] != "| ---" {
			labels = append(labels, strings.TrimPrefix(cells[0], "| "))
		}
	}
	if want := []string{"Field", "Asset Name", "Description", "Category", "License", "Repository host", "Repository URL", "Issues URL",
		"Minimum Godot version", "Asset Version", "Download Commit/URL", "Icon URL"}; !slices.Equal(labels, want) {
		t.Errorf("the release's entry's fields are %q, want the Asset Library's form's, %q", labels, want)
	}
	for _, want := range []string{"| Asset Version | 1.2.3 |", "| Download Commit/URL | " + r.DownloadURL + " |",
		"| Minimum Godot version | " + minimum.String() + " |"} {
		if !strings.Contains(md, want) {
			t.Errorf("the release's entry does not hold %q:\n%s", want, md)
		}
	}
	notes := a.Notes("1.2.3", minimum, newest)
	for _, want := range []string{"version 1.2.3", "storycreep-godot-1.2.3.zip", fmt.Sprintf("every Godot %d minor from %s to %s", minimum.Major, minimum, newest),
		"To update it, disable the plugin and delete the game's addons/storycreep/ first",
		a.RepositoryURL + "/blob/godot-addon-v1.2.3/godot/addons/storycreep/README.md"} {
		if !strings.Contains(notes, want) {
			t.Errorf("the release's notes do not hold %q:\n%s", want, notes)
		}
	}

	for _, c := range []struct {
		name string
		edit func(*AssetLibrary)
		want string
	}{
		{"another title", func(a *AssetLibrary) { a.Title = "Storycreep Godot" }, "its title is"},
		{"no category of the Asset Library", func(a *AssetLibrary) { a.Category = "Narrative" }, "its category is"},
		{"another Godot version", func(a *AssetLibrary) { a.GodotVersion = "4.2" }, "its Godot version is"},
		{"another licence", func(a *AssetLibrary) { a.License = "AGPLv3" }, "its licence is"},
		{"a description of another range", func(a *AssetLibrary) {
			a.Description = strings.ReplaceAll(a.Description, newest.String(), fmt.Sprintf("%d.%d", newest.Major, newest.Minor-1))
		}, "its description does not say"},
		{"a repository elsewhere", func(a *AssetLibrary) { a.RepositoryURL = "https://example.com/storycreep" }, "its repository is"},
		{"a download of the whole repository", func(a *AssetLibrary) { a.RepositoryHost = "GitHub" }, "its repository host is"},
		{"another download", func(a *AssetLibrary) { a.DownloadURL = strings.Replace(a.DownloadURL, "{tag}", "{version}", 1) }, "its download is"},
		{"issues elsewhere", func(a *AssetLibrary) { a.IssuesURL = "https://example.com/issues" }, "its issues are at"},
		{"an icon elsewhere", func(a *AssetLibrary) { a.IconURL = "https://example.com/icon.png" }, "its icon is"},
		{"an icon that the repository lacks", func(a *AssetLibrary) { a.IconURL = strings.Replace(a.IconURL, "icon-192", "icon-0", 1) }, "its icon, "},
		{"an icon that is no PNG", func(a *AssetLibrary) {
			a.IconURL = a.IconURL[:strings.Index(a.IconURL, "{tag}/")+len("{tag}/")] + "web/app/public/favicon.svg"
		}, "is not a PNG"},
		{"an icon outside the repository", func(a *AssetLibrary) {
			a.IconURL = a.IconURL[:strings.Index(a.IconURL, "{tag}/")+len("{tag}/")] + "../icon.png"
		}, "is not a path of the repository"},
	} {
		t.Run(c.name, func(t *testing.T) {
			b := a
			c.edit(&b)
			problems, err := b.Problems(root)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.ContainsFunc(problems, func(p string) bool { return strings.Contains(p, c.want) }) {
				t.Errorf("Problems = %q, want one that says %q", problems, c.want)
			}
		})
	}
}
