package godot

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"go.yaml.in/yaml/v3"
)

// root is the repository's root.
var root = filepath.Join("..", "..", "..")

// minor is a Godot minor version, as 4.3.
type minor struct{ major, minor int }

func (m minor) String() string { return fmt.Sprintf("%d.%d", m.major, m.minor) }

// declared returns the range of Godot minors that the addon declares, from
// godot/addons/storycreep/editor/godot_support.gd.
func declared(t *testing.T) (minimum, newest minor) {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(root, "godot", "addons", "storycreep", "editor", "godot_support.gd"))
	if err != nil {
		t.Fatal(err)
	}
	read := func(name string) minor {
		// \r? reads a checkout of CRLF line endings too.
		m := regexp.MustCompile(`(?m)^const ` + name + ` := "(\d+)\.(\d+)"\r?$`).FindSubmatch(b)
		if m == nil {
			t.Fatalf("godot_support.gd declares no %s, as const %s := \"4.3\"", name, name)
		}
		major, _ := strconv.Atoi(string(m[1]))
		mi, _ := strconv.Atoi(string(m[2]))
		return minor{major, mi}
	}
	return read("MINIMUM"), read("NEWEST_TESTED")
}

// entry is an entry of the matrix of CI's Godot job.
type entry struct {
	Godot      string `yaml:"godot"`
	SHA512     string `yaml:"sha512"`
	GUT        string `yaml:"gut"`
	Prerelease bool   `yaml:"prerelease"`
	Older      bool   `yaml:"older"`
	Export     bool   `yaml:"export"`
}

// release is a Godot release, as its tag in godot-builds names it, as
// 4.4.1-stable or 4.8-rc1.
var release = regexp.MustCompile(`^(\d+)\.(\d+)(?:\.(\d+))?-(stable|dev\d+|beta\d+|rc\d+)$`)

// TestCIGodotMatrix checks that CI's Godot job runs the addon's suite in
// every Godot minor of the range that the addon declares, each once, and in
// one pre-release of the minor after the newest, which may fail, and opens
// the addon in the minor before the minimum, the newest below it; that each
// entry pins its download by its SHA-512 sum and GUT by a commit; and that
// the newest stable minor exports the project's game.
//
// Verifies: FR-GODOT-10/AC1
func TestCIGodotMatrix(t *testing.T) {
	minimum, newest := declared(t)
	if minimum.major != 4 || newest.major != 4 || newest.minor < minimum.minor {
		t.Fatalf("the addon declares Godot %s to %s, want a range of Godot 4 minors", minimum, newest)
	}
	b, err := os.ReadFile(filepath.Join(root, ".github", "workflows", "ci.yml"))
	if err != nil {
		t.Fatal(err)
	}
	var workflow struct {
		Jobs map[string]struct {
			ContinueOnError string `yaml:"continue-on-error"`
			Strategy        struct {
				FailFast *bool `yaml:"fail-fast"`
				Matrix   struct {
					Include []entry `yaml:"include"`
				} `yaml:"matrix"`
			} `yaml:"strategy"`
		} `yaml:"jobs"`
	}
	if err := yaml.Unmarshal(b, &workflow); err != nil {
		t.Fatal(err)
	}
	job, ok := workflow.Jobs["godot"]
	if !ok {
		t.Fatal("CI has no godot job")
	}
	if want := "${{ matrix.prerelease == true }}"; job.ContinueOnError != want {
		t.Errorf("the godot job's continue-on-error is %q, want %q, so that only the pre-release may fail", job.ContinueOnError, want)
	}
	if ff := job.Strategy.FailFast; ff == nil || *ff {
		t.Error("the godot job's matrix fails fast, so that one minor's failure cancels the others' runs")
	}
	sha := regexp.MustCompile(`^[0-9a-f]{128}$`)
	commit := regexp.MustCompile(`^[0-9a-f]{40}$`)
	tested := map[int]string{}
	var prereleases, older, exports []string
	newestStable := ""
	for _, e := range job.Strategy.Matrix.Include {
		m := release.FindStringSubmatch(e.Godot)
		if m == nil {
			t.Errorf("the matrix's Godot %q is not a release's tag of godot-builds, as 4.4.1-stable or 4.8-rc1", e.Godot)
			continue
		}
		major, _ := strconv.Atoi(m[1])
		mi, _ := strconv.Atoi(m[2])
		v, stable := minor{major, mi}, m[4] == "stable"
		if !sha.MatchString(e.SHA512) {
			t.Errorf("Godot %s has no SHA-512 sum of its download, in lowercase hex", e.Godot)
		}
		if !e.Older && !commit.MatchString(e.GUT) {
			t.Errorf("Godot %s runs GUT %q, want the commit of a GUT release that supports it", e.Godot, e.GUT)
		}
		if e.Export {
			exports = append(exports, e.Godot)
		}
		switch {
		case e.Older:
			older = append(older, e.Godot)
			if before := (minor{minimum.major, minimum.minor - 1}); !stable || v != before {
				t.Errorf("the older editor, Godot %s, is not a stable release of %s, the newest minor below the minimum, %s", e.Godot, before, minimum)
			}
		case e.Prerelease:
			prereleases = append(prereleases, e.Godot)
			if after := (minor{newest.major, newest.minor + 1}); stable || v != after {
				t.Errorf("the pre-release, Godot %s, is not a pre-release of %s, the minor after the newest, %s", e.Godot, after, newest)
			}
		case !stable:
			t.Errorf("Godot %s is a pre-release, and the matrix does not mark it prerelease, so it may not fail", e.Godot)
		default:
			if major != minimum.major || mi < minimum.minor || mi > newest.minor {
				t.Errorf("the matrix tests Godot %s, outside the range that the addon declares, %s to %s", e.Godot, minimum, newest)
			}
			if prev, ok := tested[mi]; ok {
				t.Errorf("the matrix tests Godot %s twice, as %s and %s", v, prev, e.Godot)
			}
			tested[mi] = e.Godot
			if mi == newest.minor {
				newestStable = e.Godot
			}
		}
	}
	for mi := minimum.minor; mi <= newest.minor; mi++ {
		if _, ok := tested[mi]; !ok {
			t.Errorf("the matrix does not test Godot %d.%d, which the addon declares it supports", minimum.major, mi)
		}
	}
	if len(prereleases) != 1 {
		t.Errorf("the matrix tests the pre-releases %v, want one, the newest", prereleases)
	}
	if len(older) != 1 {
		t.Errorf("the matrix opens the addon in the older editors %v, want one, the newest minor below the minimum", older)
	}
	if newestStable == "" || !slices.Equal(exports, []string{newestStable}) {
		t.Errorf("the matrix exports the game in %v, want the newest stable minor's, %s", exports, newestStable)
	}
}

// platforms are the runners of CI's godot-platforms job, each with the
// platform of the Godot editor that it runs, as godot-builds names its
// downloads: every operating system and architecture that the addon supports
// (PRD FR-GODOT-01 AC4, §8.1) but Linux on x64, which the godot job runs.
var platforms = map[string]string{
	"windows-latest":   "win64.exe",
	"windows-11-arm":   "windows_arm64.exe",
	"macos-latest":     "macos.universal",
	"macos-15-intel":   "macos.universal",
	"ubuntu-24.04-arm": "linux.arm64",
}

// TestCIGodotPlatforms checks that CI's godot-platforms job runs the addon's
// suite on each platform that the addon supports beside the godot job's, in
// the godot job's newest stable entry, the one that exports the game, with
// its GUT, each editor pinned by its SHA-512 sum, and that no platform's
// failure cancels the others'.
//
// Verifies: FR-GODOT-01/AC4
func TestCIGodotPlatforms(t *testing.T) {
	b, err := os.ReadFile(filepath.Join(root, ".github", "workflows", "ci.yml"))
	if err != nil {
		t.Fatal(err)
	}
	type platform struct {
		entry    `yaml:",inline"`
		OS       string `yaml:"os"`
		Platform string `yaml:"platform"`
	}
	var workflow struct {
		Jobs map[string]struct {
			RunsOn          string `yaml:"runs-on"`
			ContinueOnError string `yaml:"continue-on-error"`
			Strategy        struct {
				FailFast *bool `yaml:"fail-fast"`
				Matrix   struct {
					Include []platform `yaml:"include"`
				} `yaml:"matrix"`
			} `yaml:"strategy"`
		} `yaml:"jobs"`
	}
	if err := yaml.Unmarshal(b, &workflow); err != nil {
		t.Fatal(err)
	}
	var newest entry
	for _, e := range workflow.Jobs["godot"].Strategy.Matrix.Include {
		if e.Export {
			newest = e.entry
		}
	}
	if newest.Godot == "" {
		t.Fatal("the godot job has no entry that exports the game, the newest stable minor's")
	}
	job, ok := workflow.Jobs["godot-platforms"]
	if !ok {
		t.Fatal("CI has no godot-platforms job")
	}
	if job.RunsOn != "${{ matrix.os }}" || job.ContinueOnError != "" {
		t.Errorf("the godot-platforms job runs on %q, and may fail with %q, want each entry's os, and never",
			job.RunsOn, job.ContinueOnError)
	}
	if ff := job.Strategy.FailFast; ff == nil || *ff {
		t.Error("the godot-platforms job's matrix fails fast, so that one platform's failure cancels the others' runs")
	}
	sha := regexp.MustCompile(`^[0-9a-f]{128}$`)
	seen := map[string]bool{}
	sums := map[string]string{}
	for _, e := range job.Strategy.Matrix.Include {
		want, ok := platforms[e.OS]
		switch {
		case !ok:
			t.Errorf("the godot-platforms job runs on %s, which is not one of %v", e.OS, slices.Sorted(maps.Keys(platforms)))
			continue
		case seen[e.OS]:
			t.Errorf("the godot-platforms job runs on %s twice", e.OS)
		case e.Platform != want:
			t.Errorf("the godot-platforms job runs Godot's %s editor on %s, want its %s", e.Platform, e.OS, want)
		}
		seen[e.OS] = true
		if e.Godot != newest.Godot || e.GUT != newest.GUT {
			t.Errorf("the godot-platforms job runs Godot %s with GUT %s on %s, want the godot job's newest stable entry, "+
				"Godot %s with GUT %s", e.Godot, e.GUT, e.OS, newest.Godot, newest.GUT)
		}
		if !sha.MatchString(e.SHA512) {
			t.Errorf("Godot %s on %s has no SHA-512 sum of its download, in lowercase hex", e.Godot, e.OS)
		}
		if prev, ok := sums[e.Platform]; ok && prev != e.SHA512 {
			t.Errorf("the download of Godot's %s editor has two SHA-512 sums", e.Platform)
		}
		sums[e.Platform] = e.SHA512
	}
	for runner := range platforms {
		if !seen[runner] {
			t.Errorf("the godot-platforms job does not run on %s", runner)
		}
	}
}

// TestReadme checks that the addon's README names the range of Godot minors
// that the addon declares.
func TestReadme(t *testing.T) {
	minimum, newest := declared(t)
	b, err := os.ReadFile(filepath.Join(root, "godot", "addons", "storycreep", "README.md"))
	if err != nil {
		t.Fatal(err)
	}
	if want := fmt.Sprintf("every Godot 4 minor from %s to %s", minimum, newest); !bytes.Contains(b, []byte(want)) {
		t.Errorf("the addon's README does not say %q", want)
	}
}

// TestExportedPack checks that a game exported of the addon's project, with
// its export preset, carries the addon's runtime, and no other file of the
// addon: none of the editor plugin's (PRD §8.4, §8.7).
func TestExportedPack(t *testing.T) {
	path := os.Getenv("STORYCREEP_TEST_GODOT_PACK")
	if path == "" {
		t.Skip("STORYCREEP_TEST_GODOT_PACK names no pack to test")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	files, err := packFiles(b)
	if err != nil {
		t.Fatal(err)
	}
	var runtime int
	for _, f := range files {
		rest, ok := strings.CutPrefix(f, "addons/storycreep/")
		switch {
		case !ok:
		case strings.HasPrefix(rest, "runtime/"):
			runtime++
		default:
			t.Errorf("the exported game carries %s, which is the editor plugin's", f)
		}
	}
	if runtime == 0 {
		t.Errorf("the exported game carries none of the addon's runtime: %v", files)
	}
}

func TestPackFiles(t *testing.T) {
	// pack writes a pack of format version, with the paths files.
	pack := func(version uint32, files ...string) []byte {
		var b bytes.Buffer
		w := func(v any) { _ = binary.Write(&b, binary.LittleEndian, v) }
		b.WriteString("GDPC")
		w(version)
		w([3]uint32{4, 3, 0})
		w(uint32(0)) // flags
		w(uint64(0)) // file base
		if version >= 3 {
			w(uint64(b.Len() + 8 + 16*4)) // the directory, after the reserved words
		}
		w([16]uint32{})
		w(uint32(len(files)))
		for _, f := range files {
			name := []byte(f)
			for len(name)%4 != 0 {
				name = append(name, 0)
			}
			w(uint32(len(name)))
			b.Write(name)
			w(uint64(0))
			w(uint64(0))
			w([16]byte{})
			w(uint32(0))
		}
		return b.Bytes()
	}
	for _, version := range []uint32{2, 3} {
		got, err := packFiles(pack(version, "res://project.binary", "addons/storycreep/runtime/a.gdc"))
		if want := []string{"project.binary", "addons/storycreep/runtime/a.gdc"}; err != nil || !slices.Equal(got, want) {
			t.Errorf("format %d: packFiles = %v, %v, want %v", version, got, err, want)
		}
	}
	if _, err := packFiles([]byte("PK\x03\x04")); err == nil {
		t.Error("packFiles reads a file that is not a pack")
	}
	for _, cut := range []int{30, 110, 120} {
		if _, err := packFiles(pack(2, "a")[:cut]); err == nil {
			t.Errorf("packFiles reads a pack that is cut short at %d bytes", cut)
		}
	}
}

// packFiles returns the paths of the files of a Godot pack, b, without
// res://: the directory of format 2, which Godot 4.0 to 4.3 write, and of
// format 3 and later, whose header gives its offset.
func packFiles(b []byte) ([]string, error) {
	r := bytes.NewReader(b)
	var header struct {
		Magic   [4]byte
		Version uint32
		Engine  [3]uint32
		Flags   uint32
		Base    uint64
	}
	if err := binary.Read(r, binary.LittleEndian, &header); err != nil || string(header.Magic[:]) != "GDPC" {
		return nil, errors.New("the file is not a Godot pack")
	}
	if header.Flags&1 != 0 {
		return nil, errors.New("the pack's directory is encrypted")
	}
	if header.Version >= 3 {
		var dir uint64
		if err := binary.Read(r, binary.LittleEndian, &dir); err != nil || dir > uint64(len(b)) {
			return nil, errors.New("the pack's header is cut short")
		}
		if _, err := r.Seek(int64(dir), 0); err != nil {
			return nil, err
		}
	} else if _, err := r.Seek(16*4, 1); err != nil {
		return nil, err
	}
	var n uint32
	if err := binary.Read(r, binary.LittleEndian, &n); err != nil {
		return nil, errors.New("the pack's directory is cut short")
	}
	var files []string
	for range n {
		var size uint32
		if err := binary.Read(r, binary.LittleEndian, &size); err != nil || int64(size) > int64(r.Len()) {
			return nil, errors.New("the pack's directory is cut short")
		}
		name := make([]byte, size)
		if _, err := r.Read(name); err != nil {
			return nil, err
		}
		// Its offset, size, MD5 sum, and flags.
		const rest = 8 + 8 + 16 + 4
		if r.Len() < rest {
			return nil, errors.New("the pack's directory is cut short")
		}
		if _, err := r.Seek(rest, 1); err != nil {
			return nil, err
		}
		files = append(files, strings.TrimPrefix(string(bytes.TrimRight(name, "\x00")), "res://"))
	}
	return files, nil
}
