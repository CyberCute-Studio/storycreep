package addonrelease

import (
	"archive/zip"
	"bufio"
	"bytes"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

// TagPrefix is the prefix of the tag of a release of the addon, before its
// version, as godot-addon-v0.1.0.
const TagPrefix = "godot-addon-v"

// Tag returns the tag of the release of the addon's version.
func Tag(version string) string { return TagPrefix + version }

// VersionOfTag returns the version of the addon's release that a tag names,
// or ok false where it names none.
func VersionOfTag(tag string) (version string, ok bool) {
	v, ok := strings.CutPrefix(tag, TagPrefix)
	if !ok || !semver.MatchString(v) {
		return "", false
	}
	return v, true
}

// semver is a version of the addon, as its plugin.cfg declares it:
// MAJOR.MINOR.PATCH, each a number without a leading zero, as 0.1.0. A
// pre-release's suffix, as 0.2.0-beta.1, is none: the release workflow
// drafts a release, which the Asset Library's entry offers, and not a
// pre-release.
var semver = regexp.MustCompile(`^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$`)

// pluginLine is a line of a value of a plugin.cfg, as name="Storycreep".
var pluginLine = regexp.MustCompile(`^([A-Za-z_][A-Za-z0-9_]*)="([^"\\]*)"$`)

// Plugin returns the values of the [plugin] section of a plugin.cfg, by
// their keys, as name and version: strings without escapes, which a Godot
// ConfigFile writes as "…", and the addon's plugin.cfg holds alone. A line of
// the section that is no such value, a comment, or blank fails.
func Plugin(b []byte) (map[string]string, error) {
	out := map[string]string{}
	section := ""
	s := bufio.NewScanner(bytes.NewReader(b))
	for n := 1; s.Scan(); n++ {
		line := strings.TrimSpace(s.Text())
		switch {
		case line == "" || strings.HasPrefix(line, ";"):
		case strings.HasPrefix(line, "[") && strings.HasSuffix(line, "]"):
			section = line[1 : len(line)-1]
		case section == "plugin":
			m := pluginLine.FindStringSubmatch(line)
			if m == nil {
				return nil, fmt.Errorf("line %d of plugin.cfg, %q, is not a value of the form key=\"text\"", n, line)
			}
			out[m[1]] = m[2]
		}
	}
	if err := s.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

// Version returns the addon's version, as the plugin.cfg of the addon in the
// repository at root declares it.
func Version(root string) (string, error) {
	b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(AddonDir), "plugin.cfg"))
	if err != nil {
		return "", err
	}
	p, err := Plugin(b)
	if err != nil {
		return "", err
	}
	if v := p["version"]; !semver.MatchString(v) {
		return "", fmt.Errorf("the addon's plugin.cfg declares the version %q, want MAJOR.MINOR.PATCH, as 0.1.0", v)
	}
	return p["version"], nil
}

// ZipName returns the name of the release zip of the addon's version,
// storycreep-godot-<version>.zip, whose one top-level directory is its name
// without .zip.
func ZipName(version string) string { return "storycreep-godot-" + version + ".zip" }

// modified is the time of each entry of a release zip: the earliest that a
// zip's MS-DOS time holds, so that two builds of the same files are the same
// zip, as a clean checkout of a commit builds wherever and whenever it is
// built.
var modified = time.Date(1980, 1, 1, 0, 0, 0, 0, time.UTC)

// Build returns the release zip of the addon in the repository at root, of
// the version that its plugin.cfg declares, and its name, ZipName's. The zip
// holds every file of godot/addons/storycreep, as the working tree has them,
// so a file that git does not track too, which the clean checkout of CI and
// of the release workflow lacks, but the hidden ones, whose names start with
// a dot, which Godot's editor ignores too, at
// addons/storycreep/ in its one top-level directory, with an entry of each
// directory, as GitHub's archive of a commit is laid out: the Godot Asset
// Library's installer leaves an asset's top-level directory out, so that the
// addon installs at res://addons/storycreep/, and not at res://storycreep/,
// which is the game's narrative's (plan note N114). Its entries are sorted
// by path, each of the same time, its files deflated.
func Build(root string) (name string, data []byte, err error) {
	version, err := Version(root)
	if err != nil {
		return "", nil, err
	}
	name = ZipName(version)
	top := strings.TrimSuffix(name, ".zip") + "/"
	dir := filepath.Join(root, filepath.FromSlash(AddonDir))
	// paths are the addon's files and directories, from its directory, with
	// a slash, a directory's ending in one.
	var paths []string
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
		rel, err := filepath.Rel(dir, path)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		switch {
		case d.IsDir():
			paths = append(paths, rel+"/")
		case d.Type().IsRegular():
			paths = append(paths, rel)
		default:
			return fmt.Errorf("%s is neither a file nor a directory", path)
		}
		return nil
	})
	if err != nil {
		return "", nil, err
	}
	slices.Sort(paths)
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, p := range append([]string{"", "addons/", "addons/storycreep/"}, prefixed("addons/storycreep/", paths)...) {
		h := &zip.FileHeader{Name: top + p, Modified: modified}
		if p == "" || strings.HasSuffix(p, "/") {
			h.SetMode(fs.ModeDir | 0o755)
			if _, err := w.CreateHeader(h); err != nil {
				return "", nil, err
			}
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(strings.TrimPrefix(p, "addons/storycreep/"))))
		if err != nil {
			return "", nil, err
		}
		h.Method = zip.Deflate
		h.SetMode(0o644)
		f, err := w.CreateHeader(h)
		if err != nil {
			return "", nil, err
		}
		if _, err := f.Write(b); err != nil {
			return "", nil, err
		}
	}
	if err := w.Close(); err != nil {
		return "", nil, err
	}
	return name, buf.Bytes(), nil
}

// prefixed returns each of paths after prefix.
func prefixed(prefix string, paths []string) []string {
	out := make([]string, len(paths))
	for i, p := range paths {
		out[i] = prefix + p
	}
	return out
}
