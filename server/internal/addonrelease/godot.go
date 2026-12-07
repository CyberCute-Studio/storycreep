package addonrelease

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"

	"go.yaml.in/yaml/v3"
)

// AddonDir is the addon's directory, from the repository's root.
const AddonDir = "godot/addons/storycreep"

// Minor is a Godot minor version, as 4.3.
type Minor struct{ Major, Minor int }

func (m Minor) String() string { return fmt.Sprintf("%d.%d", m.Major, m.Minor) }

// Less reports whether m is older than o.
func (m Minor) Less(o Minor) bool {
	return m.Major < o.Major || m.Major == o.Major && m.Minor < o.Minor
}

// Compare returns -1, 0, or 1 as m is older than o, the same, or newer, as
// slices.SortFunc takes it.
func (m Minor) Compare(o Minor) int {
	switch {
	case m.Less(o):
		return -1
	case o.Less(m):
		return 1
	}
	return 0
}

// Declared returns the range of Godot minors that the addon in the
// repository at root declares, MINIMUM and NEWEST_TESTED of its
// editor/godot_support.gd (PRD FR-GODOT-10).
func Declared(root string) (minimum, newest Minor, err error) {
	b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(AddonDir), "editor", "godot_support.gd"))
	if err != nil {
		return Minor{}, Minor{}, err
	}
	read := func(name string) (Minor, error) {
		// \r? reads a checkout of CRLF line endings too.
		m := regexp.MustCompile(`(?m)^const ` + name + ` := "(\d{1,4})\.(\d{1,4})"\r?$`).FindSubmatch(b)
		if m == nil {
			return Minor{}, fmt.Errorf("godot_support.gd declares no %s, as const %s := \"4.3\"", name, name)
		}
		major, _ := strconv.Atoi(string(m[1]))
		mi, _ := strconv.Atoi(string(m[2]))
		return Minor{major, mi}, nil
	}
	if minimum, err = read("MINIMUM"); err != nil {
		return Minor{}, Minor{}, err
	}
	if newest, err = read("NEWEST_TESTED"); err != nil {
		return Minor{}, Minor{}, err
	}
	return minimum, newest, nil
}

// Entry is an entry of the matrix of CI's godot job: a Godot release, as
// godot-builds tags it, the SHA-512 sum of its download, the commit of the
// GUT release that its tests run with, and whether it is the pre-release,
// which may fail, the older editor, below the range, which only opens the
// addon, or the newest stable minor, which exports the project's game.
type Entry struct {
	Godot      string `yaml:"godot"`
	SHA512     string `yaml:"sha512"`
	GUT        string `yaml:"gut"`
	Prerelease bool   `yaml:"prerelease"`
	Older      bool   `yaml:"older"`
	Export     bool   `yaml:"export"`
}

// Job is CI's godot job, as .github/workflows/ci.yml has it.
type Job struct {
	ContinueOnError string `yaml:"continue-on-error"`
	Strategy        struct {
		FailFast *bool `yaml:"fail-fast"`
		Matrix   struct {
			Include []Entry `yaml:"include"`
		} `yaml:"matrix"`
	} `yaml:"strategy"`
}

// GodotJob returns CI's godot job, of .github/workflows/ci.yml in the
// repository at root.
func GodotJob(root string) (Job, error) {
	b, err := os.ReadFile(filepath.Join(root, ".github", "workflows", "ci.yml"))
	if err != nil {
		return Job{}, err
	}
	var workflow struct {
		Jobs map[string]Job `yaml:"jobs"`
	}
	if err := yaml.Unmarshal(b, &workflow); err != nil {
		return Job{}, fmt.Errorf("ci.yml: %w", err)
	}
	job, ok := workflow.Jobs["godot"]
	if !ok {
		return Job{}, errors.New("CI has no godot job")
	}
	return job, nil
}

// Tested returns the Godot minors whose stable releases the job's matrix
// runs the addon's suite in: each entry's but the pre-release's and the
// older editor's, as a stable release of its minor, in the matrix's order.
func (j Job) Tested() []Minor {
	var out []Minor
	for _, e := range j.Strategy.Matrix.Include {
		if m, stable, ok := ParseRelease(e.Godot); ok && stable && !e.Older && !e.Prerelease {
			out = append(out, m)
		}
	}
	return out
}

// release is a Godot release's tag, as godot-builds and godotengine/godot
// name them, as 4.3-stable, 4.4.1-stable, or 4.8-rc1.
var release = regexp.MustCompile(`^(\d{1,4})\.(\d{1,4})(?:\.(\d{1,4}))?-(stable|dev\d+|beta\d+|rc\d+)$`)

// ParseRelease returns the minor of the Godot release that a tag names, and
// whether the release is stable, or ok false for a tag that names none.
func ParseRelease(tag string) (m Minor, stable, ok bool) {
	s := release.FindStringSubmatch(tag)
	if s == nil {
		return Minor{}, false, false
	}
	major, _ := strconv.Atoi(s[1])
	mi, _ := strconv.Atoi(s[2])
	return Minor{major, mi}, s[4] == "stable", true
}
