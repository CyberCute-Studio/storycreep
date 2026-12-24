package addonrelease

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	_ "image/png" // the icon's format
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// AssetLibraryFile is the addon's entry in the Godot Asset Library, from the
// repository's root: the values of the Asset Library's form of an asset,
// which a maintainer enters there for each release (CONTRIBUTING.md), with
// {version} and {tag} in its URLs for the release's version and tag. It is
// in godot/release, which a .gdignore hides from the Godot project, so that
// the example game does not export it.
const AssetLibraryFile = "godot/release/asset-library.json"

// categories are the Asset Library's categories of an addon.
var categories = []string{"2D Tools", "3D Tools", "Shaders", "Materials", "Tools", "Scripts", "Misc"}

// AssetLibrary is the addon's entry in the Godot Asset Library, by the
// fields of its form.
type AssetLibrary struct {
	Title    string `json:"title"`
	Category string `json:"category"`
	// GodotVersion is the oldest Godot minor that the addon supports, which
	// the Asset Library shows an asset of, and lists it in its editors of.
	GodotVersion string `json:"godot_version"`
	License      string `json:"license"`
	Description  string `json:"description"`
	// RepositoryHost is Custom, whose download is DownloadURL as it is,
	// rather than an archive of the whole repository at a commit, as the
	// Asset Library downloads of a repository on GitHub.
	RepositoryHost string `json:"repository_host"`
	RepositoryURL  string `json:"repository_url"`
	IssuesURL      string `json:"issues_url"`
	DownloadURL    string `json:"download_url"`
	IconURL        string `json:"icon_url"`
}

// ReadAssetLibrary returns the addon's entry, AssetLibraryFile, of the
// repository at root, refusing a key that AssetLibrary lacks.
func ReadAssetLibrary(root string) (AssetLibrary, error) {
	b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(AssetLibraryFile)))
	if err != nil {
		return AssetLibrary{}, err
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	var a AssetLibrary
	if err := d.Decode(&a); err != nil {
		return AssetLibrary{}, fmt.Errorf("%s: %w", AssetLibraryFile, err)
	}
	return a, nil
}

// For returns the entry of the release of the version, with the version and
// its tag in its URLs.
func (a AssetLibrary) For(version string) AssetLibrary {
	r := strings.NewReplacer("{version}", version, "{tag}", Tag(version))
	a.DownloadURL = r.Replace(a.DownloadURL)
	a.IconURL = r.Replace(a.IconURL)
	return a
}

// Problems returns what is wrong with the entry, before For, of the addon in
// the repository at root: a title other than its plugin.cfg's name, a Godot
// version other than its minimum, a licence other than its LICENSE's, a
// description that does not name the range of Godot minors that it
// declares, as its README does, a download other than the zip of the
// release of its tag, or an icon other than a square PNG of the repository
// at that tag. The error is of the repository, which Problems cannot read.
func (a AssetLibrary) Problems(root string) ([]string, error) {
	var problems []string
	add := func(format string, args ...any) { problems = append(problems, fmt.Sprintf(format, args...)) }
	b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(AddonDir), "plugin.cfg"))
	if err != nil {
		return nil, err
	}
	plugin, err := Plugin(b)
	if err != nil {
		return nil, err
	}
	minimum, newest, err := Declared(root)
	if err != nil {
		return nil, err
	}
	licence, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(AddonDir), "LICENSE"))
	if err != nil {
		return nil, err
	}
	if a.Title != plugin["name"] {
		add("its title is %q, and the addon's plugin.cfg names it %q", a.Title, plugin["name"])
	}
	if !slices.Contains(categories, a.Category) {
		add("its category is %q, not one of the Asset Library's categories of an addon, %q", a.Category, categories)
	}
	if a.GodotVersion != minimum.String() {
		add("its Godot version is %q, and the oldest Godot minor that the addon supports is %s", a.GodotVersion, minimum)
	}
	if first, _, _ := strings.Cut(string(licence), "\n"); a.License != "MIT" || strings.TrimSpace(first) != "MIT License" {
		add("its licence is %q, and the addon's LICENSE is %q", a.License, strings.TrimSpace(first))
	}
	if want := supports(minimum, newest); !strings.Contains(a.Description, want) {
		add("its description does not say %q, the range of Godot minors that the addon declares", want)
	}
	repo, ok := strings.CutPrefix(a.RepositoryURL, "https://github.com/")
	if !ok || strings.Count(repo, "/") != 1 || strings.HasSuffix(repo, "/") {
		add("its repository is %q, want a repository on GitHub, as https://github.com/<owner>/<name>", a.RepositoryURL)
	}
	if a.RepositoryHost != "Custom" {
		add("its repository host is %q, want Custom, whose download is the release's zip rather than the whole repository", a.RepositoryHost)
	}
	if want := a.RepositoryURL + "/issues"; a.IssuesURL != want {
		add("its issues are at %q, want %q", a.IssuesURL, want)
	}
	if want := a.RepositoryURL + "/releases/download/{tag}/" + ZipName("{version}"); a.DownloadURL != want {
		add("its download is %q, want the release's zip, %q", a.DownloadURL, want)
	}
	icon, ok := strings.CutPrefix(a.IconURL, "https://raw.githubusercontent.com/"+repo+"/{tag}/")
	if !ok {
		add("its icon is %q, want a file of the repository at the release's tag, https://raw.githubusercontent.com/%s/{tag}/<path>", a.IconURL, repo)
	} else if msg := checkIcon(root, icon); msg != "" {
		add("its icon, %s, %s", icon, msg)
	}
	return problems, nil
}

// checkIcon returns what is wrong with the icon at path, from the
// repository's root, or "": it is a PNG, square, of at least 64 pixels.
func checkIcon(root, path string) string {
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
	case c.Width != c.Height || c.Width < 64:
		return fmt.Sprintf("is %d×%d pixels, want a square of at least 64", c.Width, c.Height)
	}
	return ""
}

// Markdown returns the entry of the release of the version, as a table of
// the Asset Library's form's fields, by their labels there, in its order,
// for the maintainer who enters it there: of a Custom host, its Download
// Commit/URL takes the download's URL.
func (a AssetLibrary) Markdown(version string) string {
	a = a.For(version)
	cell := strings.NewReplacer("|", `\|`, "\n", " ")
	var b strings.Builder
	b.WriteString("| Field | Value |\n| --- | --- |\n")
	for _, row := range [][2]string{
		{"Asset Name", a.Title},
		{"Description", a.Description},
		{"Category", a.Category},
		{"License", a.License},
		{"Repository host", a.RepositoryHost},
		{"Repository URL", a.RepositoryURL},
		{"Issues URL", a.IssuesURL},
		{"Minimum Godot version", a.GodotVersion},
		{"Asset Version", version},
		{"Download Commit/URL", a.DownloadURL},
		{"Icon URL", a.IconURL},
	} {
		fmt.Fprintf(&b, "| %s | %s |\n", row[0], cell.Replace(row[1]))
	}
	return b.String()
}

// Notes returns the notes of the release of the version, of an addon that
// declares the range of Godot minors from minimum to newest: what it is, the
// range, and how to install it, or update it, which the maintainer adds the
// release's changes to before publishing it.
func (a AssetLibrary) Notes(version string, minimum, newest Minor) string {
	tag := Tag(version)
	return fmt.Sprintf(`The Godot addon of Storycreep, version %[1]s: an editor plugin that pulls the releases of a Storycreep project into the game, and a runtime that runs their narrative. It supports %[2]s, which it is tested in.

Install it from the **AssetLib** tab of Godot 4.6 or an earlier version, or, in every version, download %[3]s below and copy its addons/storycreep/ directory into the game's project, as addons/storycreep/; then enable the plugin in **Project → Project Settings → Plugins**. To update it, disable the plugin and delete the game's addons/storycreep/ first: Godot's installer does not overwrite a file that the game already has. The addon's [README](%[4]s/blob/%[5]s/%[6]s/README.md) says how to use it.
`, version, supports(minimum, newest), ZipName(version), a.RepositoryURL, tag, AddonDir)
}

// supports returns how the addon's README, its Asset Library entry's
// description, and a release's notes name the range of Godot minors from
// minimum to newest, as "every Godot 4 minor from 4.3 to 4.7".
func supports(minimum, newest Minor) string {
	return fmt.Sprintf("every Godot %d minor from %s to %s", minimum.Major, minimum, newest)
}
