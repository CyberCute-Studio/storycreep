package addonrelease

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// AssetStoreFile is the addon's entry in the Godot Asset Store, from the
// repository's root: what a maintainer enters in the store's forms of an
// asset (CONTRIBUTING.md). The store, which the editor of Godot 4.7 and
// newer lists in place of the Asset Library, carries no asset of the Asset
// Library over, and takes a release's zip as an upload, rather than its URL.
const AssetStoreFile = "godot/release/asset-store.json"

// AssetStore is the addon's entry in the Godot Asset Store: the values that
// the store's guide to submitting an asset names
// (docs.godotengine.org/en/4.7/community/asset_store).
type AssetStore struct {
	Name string `json:"name"`
	// Slug is the name in the asset's URL.
	Slug        string   `json:"slug"`
	Summary     string   `json:"summary"`
	Description string   `json:"description"`
	Type        string   `json:"type"`
	Tags        []string `json:"tags"`
	License     string   `json:"license"`
	// SourceURL is the addon's directory in the repository, which holds the
	// licence that the addon is under, rather than the repository, whose own
	// is the server's: the store asks that an asset's licence be its
	// source's.
	SourceURL string `json:"source_url"`
	// MinimumGodotVersion is the oldest Godot minor that the addon supports.
	// The entry has no maximum (Markdown).
	MinimumGodotVersion string `json:"minimum_godot_version"`
	// AIDisclosure says how AI was used, which the store requires where it
	// was.
	AIDisclosure string `json:"ai_disclosure"`
	// Thumbnail is the path of the asset's picture, from the repository's
	// root, which the maintainer uploads.
	Thumbnail string `json:"thumbnail"`
}

// storeSlug is a slug of the store's URLs, in lower case.
var storeSlug = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)

// ReadAssetStore returns the addon's entry, AssetStoreFile, of the
// repository at root, refusing a key that AssetStore lacks.
func ReadAssetStore(root string) (AssetStore, error) {
	b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(AssetStoreFile)))
	if err != nil {
		return AssetStore{}, err
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	var a AssetStore
	if err := d.Decode(&a); err != nil {
		return AssetStore{}, fmt.Errorf("%s: %w", AssetStoreFile, err)
	}
	return a, nil
}

// Problems returns what is wrong with the entry, of the addon in the
// repository at root, whose entry in the Asset Library is library: a name,
// a licence, or an oldest Godot minor other than that entry's, which its own
// Problems holds to the addon; a description that does not name the range
// of Godot minors that the addon declares; a source other than the addon's
// directory; a tag that is the asset's name, or is there twice, which the
// store's guidelines refuse; a value that is missing; or a thumbnail other
// than a PNG of 16:9. The error is of the repository, which Problems cannot
// read.
func (a AssetStore) Problems(root string, library AssetLibrary) ([]string, error) {
	var problems []string
	add := func(format string, args ...any) { problems = append(problems, fmt.Sprintf(format, args...)) }
	minimum, newest, err := Declared(root)
	if err != nil {
		return nil, err
	}
	if a.Name != library.Title {
		add("its name is %q, and the Asset Library's entry's title %q", a.Name, library.Title)
	}
	if !storeSlug.MatchString(a.Slug) {
		add("its slug is %q, want words of a to z and 0 to 9, joined by hyphens", a.Slug)
	}
	if strings.TrimSpace(a.Summary) == "" {
		add("it has no summary")
	}
	if want := supports(minimum, newest); !strings.Contains(a.Description, want) {
		add("its description does not say %q, the range of Godot minors that the addon declares", want)
	}
	if a.Type != "Addon" {
		add("its type is %q, want Addon, rather than a full project", a.Type)
	}
	if len(a.Tags) == 0 {
		add("it has no tags")
	}
	seen := map[string]bool{}
	for _, tag := range a.Tags {
		key := strings.ToLower(strings.TrimSpace(tag))
		switch {
		case key == "":
			add("a tag of it is blank")
		case key == strings.ToLower(a.Name):
			add("its tag %q is its name, which the store refuses", tag)
		case seen[key]:
			add("its tag %q is there twice", tag)
		}
		seen[key] = true
	}
	if a.License != library.License {
		add("its licence is %q, and the Asset Library's entry's %q", a.License, library.License)
	}
	if want := library.RepositoryURL + "/tree/main/" + AddonDir; a.SourceURL != want {
		add("its source is %q, want the addon's directory, which holds its licence, %q", a.SourceURL, want)
	}
	if a.MinimumGodotVersion != minimum.String() {
		add("its minimum Godot version is %q, and the oldest Godot minor that the addon supports is %s", a.MinimumGodotVersion, minimum)
	}
	if strings.TrimSpace(a.AIDisclosure) == "" {
		add("it does not say how AI was used, which the store requires")
	}
	if msg := checkThumbnail(root, a.Thumbnail); msg != "" {
		add("its thumbnail, %s, %s", a.Thumbnail, msg)
	}
	return problems, nil
}

// checkThumbnail returns what is wrong with the thumbnail at path, from the
// repository's root, or "": it is a PNG of 16:9, as the store's guidelines
// ask, of at least 1280 by 720 pixels, which is ours, as they name none.
func checkThumbnail(root, path string) string {
	if !filepath.IsLocal(filepath.FromSlash(path)) {
		return "is not a path of the repository"
	}
	f, err := os.Open(filepath.Join(root, filepath.FromSlash(path)))
	if err != nil {
		return err.Error()
	}
	defer f.Close()
	c, format, err := image.DecodeConfig(f)
	switch {
	case err != nil:
		return "is not a PNG: " + err.Error()
	case format != "png":
		return "is a " + format + ", not a PNG"
	case c.Width*9 != c.Height*16 || c.Width < 1280:
		return fmt.Sprintf("is %d×%d pixels, want 16:9, of at least 1280×720", c.Width, c.Height)
	}
	return ""
}

// Markdown returns the entry of the release of the version, of the addon
// whose repository on GitHub is repo, as a table of what the maintainer
// enters in the store, by the tab of the store's form that each is in: the
// asset's own values, and those of its new version, whose file is the
// release's zip. The maximum Godot version stays empty: the addon works in a
// newer Godot than it is tested in, with a notice, and Godot 4.7's editor
// reads a maximum of 4.7 as 4.7.0, and so would not offer the version to
// 4.7.1.
func (a AssetStore) Markdown(version, repo string) string {
	cell := strings.NewReplacer("|", `\|`, "\n", " ")
	var b strings.Builder
	b.WriteString("| Tab | Field | Value |\n| --- | --- | --- |\n")
	for _, row := range [][3]string{
		{"New asset", "Asset Name", a.Name},
		{"New asset", "Asset URL", a.Slug},
		{"Settings", "Asset Summary", a.Summary},
		{"Settings", "Detailed description", a.Description},
		{"Settings", "Tags", strings.Join(a.Tags, ", ")},
		{"Settings", "Asset type", a.Type},
		{"Settings", "License", a.License},
		{"Settings", "Link to source code", a.SourceURL},
		{"Settings", "AI usage disclosure", a.AIDisclosure},
		{"Media", "Thumbnail", "Upload " + repo + "/blob/" + Tag(version) + "/" + a.Thumbnail},
		{"Versions", "Name", version},
		{"Versions", "File", "Upload " + repo + "/releases/download/" + Tag(version) + "/" + ZipName(version)},
		{"Versions", "Changelog", "The changes in the notes of " + repo + "/releases/tag/" + Tag(version)},
		{"Versions", "Minimum Godot version", a.MinimumGodotVersion},
		{"Versions", "Maximum Godot version", "Leave it empty"},
	} {
		fmt.Fprintf(&b, "| %s | %s | %s |\n", row[0], row[1], cell.Replace(row[2]))
	}
	return b.String()
}
