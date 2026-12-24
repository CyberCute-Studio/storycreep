package godot

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"go.yaml.in/yaml/v3"

	"github.com/CyberCute-Studio/storycreep/server/internal/addonrelease"
)

// root is the repository's root.
var root = filepath.Join("..", "..", "..")

// declared returns the range of Godot minors that the addon declares, from
// godot/addons/storycreep/editor/godot_support.gd.
func declared(t *testing.T) (minimum, newest addonrelease.Minor) {
	t.Helper()
	minimum, newest, err := addonrelease.Declared(root)
	if err != nil {
		t.Fatal(err)
	}
	return minimum, newest
}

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
	if minimum.Major != 4 || newest.Major != 4 || newest.Minor < minimum.Minor {
		t.Fatalf("the addon declares Godot %s to %s, want a range of Godot 4 minors", minimum, newest)
	}
	job, err := addonrelease.GodotJob(root)
	if err != nil {
		t.Fatal(err)
	}
	if want := "${{ matrix.prerelease == true }}"; job.ContinueOnError != want {
		t.Errorf("the godot job's continue-on-error is %q, want %q, so that only the pre-release may fail", job.ContinueOnError, want)
	}
	if ff := job.Strategy.FailFast; ff == nil || *ff {
		t.Error("the godot job's matrix fails fast, so that one minor's failure cancels the others' runs")
	}
	sha := regexp.MustCompile(`^[0-9a-f]{128}$`)
	commit := regexp.MustCompile(`^[0-9a-f]{40}$`)
	tested := map[addonrelease.Minor]string{}
	var prereleases, older, exports []string
	newestStable := ""
	for _, e := range job.Strategy.Matrix.Include {
		v, stable, ok := addonrelease.ParseRelease(e.Godot)
		if !ok {
			t.Errorf("the matrix's Godot %q is not a release's tag of godot-builds, as 4.4.1-stable or 4.8-rc1", e.Godot)
			continue
		}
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
			if before := (addonrelease.Minor{Major: minimum.Major, Minor: minimum.Minor - 1}); !stable || v != before {
				t.Errorf("the older editor, Godot %s, is not a stable release of %s, the newest minor below the minimum, %s", e.Godot, before, minimum)
			}
		case e.Prerelease:
			prereleases = append(prereleases, e.Godot)
			if after := (addonrelease.Minor{Major: newest.Major, Minor: newest.Minor + 1}); stable || v != after {
				t.Errorf("the pre-release, Godot %s, is not a pre-release of %s, the minor after the newest, %s", e.Godot, after, newest)
			}
		case !stable:
			t.Errorf("Godot %s is a pre-release, and the matrix does not mark it prerelease, so it may not fail", e.Godot)
		default:
			if v.Major != minimum.Major || v.Less(minimum) || newest.Less(v) {
				t.Errorf("the matrix tests Godot %s, outside the range that the addon declares, %s to %s", e.Godot, minimum, newest)
			}
			if prev, ok := tested[v]; ok {
				t.Errorf("the matrix tests Godot %s twice, as %s and %s", v, prev, e.Godot)
			}
			tested[v] = e.Godot
			if v == newest {
				newestStable = e.Godot
			}
		}
	}
	for mi := minimum.Minor; mi <= newest.Minor; mi++ {
		if _, ok := tested[addonrelease.Minor{Major: minimum.Major, Minor: mi}]; !ok {
			t.Errorf("the matrix does not test Godot %d.%d, which the addon declares it supports", minimum.Major, mi)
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

// TestCIJourneysGodot checks that CI's e2e job, whose journeys J5 and J6 of
// PRD §3 drive the addon's dock in Godot's editor
// (web/app/e2e/journey-godot.spec.ts, plan item 118), installs, before they
// run, the newest stable Godot that the godot job tests the addon in, its
// download checked against the same sum, and names its binary in the
// variable that the journeys read, without which a run in CI fails them.
//
// Verifies: NFR-Q-03
func TestCIJourneysGodot(t *testing.T) {
	job, err := addonrelease.GodotJob(root)
	if err != nil {
		t.Fatal(err)
	}
	steps := jobSteps(t, "ci.yml")["e2e"]
	installed, install := findStep(steps, "godot-builds/releases/download/$GODOT/Godot_v${GODOT}_linux.x86_64.zip")
	if installed < 0 {
		t.Fatal("the e2e job installs no Godot")
	}
	if run, _ := findStep(steps, "pnpm e2e"); run < installed {
		t.Errorf("the e2e job runs its tests in step %d, before it installs Godot, in step %d", run, installed)
	}
	for _, want := range []string{
		`echo "$SHA512  $zip" | sha512sum --check --strict`,
		`echo "STORYCREEP_E2E_GODOT=$RUNNER_TEMP/godot/Godot_v${GODOT}_linux.x86_64" >> "$GITHUB_ENV"`,
	} {
		if !strings.Contains(install.Run, want) {
			t.Errorf("the e2e job installs Godot without %s", want)
		}
	}
	if install.If != "" || install.ContinueOnError != "" {
		t.Errorf("the e2e job installs Godot if %q, and continues on error %q, want always, failing on an error",
			install.If, install.ContinueOnError)
	}
	for _, e := range job.Strategy.Matrix.Include {
		if e.Export && (install.Env["GODOT"] != e.Godot || install.Env["SHA512"] != e.SHA512) {
			t.Errorf("the e2e job installs Godot %s, want %s, the newest stable of the godot job's matrix, with its sum",
				install.Env["GODOT"], e.Godot)
		}
	}
}

// TestCITutorialGodot checks that CI's image job, whose walkthrough of the
// docs' tutorial builds a scene in Godot's editor and runs it
// (web/app/walkthrough/tutorial.spec.ts, PRD §12.2, plan item 138), installs,
// before it runs, the newest stable Godot that the godot job tests the addon
// in, each runner the download of its platform, checked against the sum that
// the godot job, on x64, or the godot-platforms job, on ARM64, has of it, and
// names its binary in the variable that the walkthrough reads, without which
// a run in CI fails it.
func TestCITutorialGodot(t *testing.T) {
	b, err := os.ReadFile(filepath.Join(root, ".github", "workflows", "ci.yml"))
	if err != nil {
		t.Fatal(err)
	}
	type entry struct {
		Runner   string `yaml:"runner"`
		OS       string `yaml:"os"`
		Godot    string `yaml:"godot"`
		Platform string `yaml:"platform"`
		SHA512   string `yaml:"sha512"`
		Export   bool   `yaml:"export"`
	}
	var workflow struct {
		Jobs map[string]struct {
			Strategy struct {
				Matrix struct {
					Include []entry `yaml:"include"`
				} `yaml:"matrix"`
			} `yaml:"strategy"`
		} `yaml:"jobs"`
	}
	if err := yaml.Unmarshal(b, &workflow); err != nil {
		t.Fatal(err)
	}
	entries := func(job string) []entry { return workflow.Jobs[job].Strategy.Matrix.Include }
	newest := ""
	sums := map[string]string{}
	for _, e := range entries("godot") {
		if e.Export {
			newest, sums["linux.x86_64"] = e.Godot, e.SHA512
		}
	}
	for _, e := range entries("godot-platforms") {
		sums[e.Platform] = e.SHA512
	}
	editors := map[string]string{"ubuntu-latest": "linux.x86_64", "ubuntu-24.04-arm": "linux.arm64"}
	runners := entries("image")
	if len(runners) != len(editors) {
		t.Errorf("the image job runs on %d runners, want %d", len(runners), len(editors))
	}
	for _, e := range runners {
		if want := editors[e.Runner]; want == "" || e.Godot != want || e.SHA512 != sums[want] {
			t.Errorf("the image job runs Godot's %q editor on %s, of the sum %s, want its %q, of the sum %s",
				e.Godot, e.Runner, e.SHA512, want, sums[want])
		}
	}

	steps := jobSteps(t, "ci.yml")["image"]
	installed, install := findStep(steps, "godot-builds/releases/download/$GODOT/Godot_v${GODOT}_${PLATFORM}.zip")
	if installed < 0 {
		t.Fatal("the image job installs no Godot")
	}
	run, walkthrough := findStep(steps, "pnpm walkthrough")
	if run < installed {
		t.Errorf("the image job runs the walkthroughs in step %d, before it installs Godot, in step %d", run, installed)
	}
	for _, want := range []string{
		`echo "$SHA512  $zip" | sha512sum --check --strict`,
		`echo "STORYCREEP_E2E_GODOT=$RUNNER_TEMP/godot/Godot_v${GODOT}_${PLATFORM}" >> "$GITHUB_ENV"`,
	} {
		if !strings.Contains(install.Run, want) {
			t.Errorf("the image job installs Godot without %s", want)
		}
	}
	if install.If != walkthrough.If || install.ContinueOnError != "" {
		t.Errorf("the image job installs Godot if %q, and continues on error %q, want whenever it runs the walkthroughs, %q, "+
			"failing on an error", install.If, install.ContinueOnError, walkthrough.If)
	}
	for name, want := range map[string]string{
		"GODOT": newest, "PLATFORM": "${{ matrix.godot }}", "SHA512": "${{ matrix.sha512 }}",
	} {
		if got := install.Env[name]; got != want {
			t.Errorf("the image job installs Godot with %s %q, want %q", name, got, want)
		}
	}
}

// TestCIGodotSuite checks that CI's godot job runs the addon's GUT suite,
// headless, in each entry but the older editor's, failing on a script error
// and on a run of no test, as GUT itself fails on a test that fails, and that
// the suite is every test under godot/test, the runtime's, the conformance
// scenarios', and the example game's among them (PRD FR-GODOT-09 AC2); and
// that it runs the example game, the project's main scene, without GUT,
// which a clone lacks, headless, in those entries too, on the import that
// the job made with GUT, and the game that it exports from the pack, each
// failing on an error that it prints (AC1). Each run's check is an if of
// grep, on the log that the run wrote, which exits with 1.
//
// Verifies: FR-GODOT-09/AC1, FR-GODOT-09/AC2
func TestCIGodotSuite(t *testing.T) {
	steps := jobSteps(t, "ci.yml")["godot"]
	find := func(command string) (int, step) { return findStep(steps, command) }
	const everyEntry, exportEntry = "${{ !matrix.older }}", "${{ matrix.export }}"
	for _, c := range []struct {
		what, command, cond string
		fails               []failsOn
	}{
		{"the GUT suite", `"$GODOT_BIN" --headless --path godot -s addons/gut/gut_cmdln.gd`, everyEntry,
			[]failsOn{{"SCRIPT ERROR", false}, {"Tests +[1-9]", true}}},
		{"the example game", `"$GODOT_BIN" --headless --path godot --quit-after`, everyEntry,
			[]failsOn{{"SCRIPT ERROR", false}, {"ERROR:", false}}},
		{"the exported game", `"$GODOT_BIN" --headless --main-pack "$RUNNER_TEMP/game.pck" --quit-after`, exportEntry,
			[]failsOn{{"SCRIPT ERROR", false}, {"ERROR:", false}}},
	} {
		checkRun(t, steps, c.what, c.command, c.cond, c.fails)
	}
	exported, _ := find(`--export-pack Linux "$RUNNER_TEMP/game.pck"`)
	ran, _ := find("--main-pack")
	if exported < 0 || ran < exported {
		t.Errorf("the godot job runs the exported game at step %d, and exports it at step %d, want after", ran, exported)
	}
	// A clone holds no GUT, which the example runs without: its step moves
	// it aside before it runs the example, and back after.
	const example, aside, back = `"$GODOT_BIN" --headless --path godot --quit-after`,
		`mv godot/addons/gut "$RUNNER_TEMP/gut"`, `mv "$RUNNER_TEMP/gut" godot/addons/gut`
	if _, s := find(example); s.Run != "" {
		at, moved, restored := strings.Index(s.Run, example), strings.Index(s.Run, aside), strings.Index(s.Run, back)
		if moved < 0 || moved > at || restored < at {
			t.Errorf("the step %q runs the example with GUT in godot/addons/gut, which a clone lacks: want %s before "+
				"it runs, and %s after", s.Name, aside, back)
		}
	}

	b, err := os.ReadFile(filepath.Join(root, "godot", ".gutconfig.json"))
	if err != nil {
		t.Fatal(err)
	}
	var config struct {
		Dirs       []string `json:"dirs"`
		Subdirs    bool     `json:"include_subdirs"`
		Prefix     string   `json:"prefix"`
		Suffix     string   `json:"suffix"`
		ShouldExit bool     `json:"should_exit"`
	}
	if err := json.Unmarshal(b, &config); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(config.Dirs, []string{"res://test/"}) || !config.Subdirs || config.Prefix != "test_" ||
		config.Suffix != ".gd" || !config.ShouldExit {
		t.Errorf("godot/.gutconfig.json is %+v, want every test_*.gd under res://test/, and GUT to exit", config)
	}
	for _, f := range []string{"runtime/test_runtime.gd", "runtime/test_conformance.gd", "example/test_example.gd"} {
		if _, err := os.Stat(filepath.Join(root, "godot", "test", filepath.FromSlash(f))); err != nil {
			t.Errorf("the GUT suite has no godot/test/%s: %v", f, err)
		}
	}
}

// step is a step of a job of a workflow.
type step struct {
	Name             string            `yaml:"name"`
	If               string            `yaml:"if"`
	Run              string            `yaml:"run"`
	Uses             string            `yaml:"uses"`
	With             map[string]string `yaml:"with"`
	Env              map[string]string `yaml:"env"`
	WorkingDirectory string            `yaml:"working-directory"`
	ContinueOnError  string            `yaml:"continue-on-error"`
	Shell            string            `yaml:"shell"`
}

// jobSteps returns the steps of each job of the workflow of
// .github/workflows, by the job's name.
func jobSteps(t *testing.T, workflow string) map[string][]step {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(root, ".github", "workflows", workflow))
	if err != nil {
		t.Fatal(err)
	}
	var w struct {
		Jobs map[string]struct {
			Steps []step `yaml:"steps"`
		} `yaml:"jobs"`
	}
	if err := yaml.Unmarshal(b, &w); err != nil {
		t.Fatal(err)
	}
	out := map[string][]step{}
	for name, job := range w.Jobs {
		out[name] = job.Steps
	}
	return out
}

// findStep returns the first of steps whose run holds command, and its
// index, or -1 and no step.
func findStep(steps []step, command string) (int, step) {
	for i, s := range steps {
		if strings.Contains(s.Run, command) {
			return i, s
		}
	}
	return -1, step{}
}

// failsOn is what a step's check of a log fails on: a line of pattern, or,
// of none, no line of it.
type failsOn struct {
	pattern string
	none    bool
}

// grepCheck is a check that fails a step where grep finds a line of its
// pattern in the log, or, of none, finds none: an if of grep -E, whose body
// exits with 1, once it has said why.
var grepCheck = regexp.MustCompile(`(?m)^[ \t]*if (! )?grep -q?E '([^']*)' "\$log"; then\n(?:[ \t]*echo [^\n]*\n)*` +
	`[ \t]*exit 1\n[ \t]*fi$`)

// checkRun checks that one of steps runs command, if cond, writing what it
// prints to the log, "$log", which checks after it read, failing the step on
// each of fails.
func checkRun(t *testing.T, steps []step, what, command, cond string, fails []failsOn) {
	t.Helper()
	_, s := findStep(steps, command)
	if s.Run == "" {
		t.Errorf("the job does not run %s: no step runs %s", what, command)
		return
	}
	if s.If != cond {
		t.Errorf("the step %q runs %s if %q, want %q", s.Name, what, s.If, cond)
	}
	// The run writes what Godot prints to the log that the checks read.
	at := strings.Index(s.Run, command)
	line, _, _ := strings.Cut(s.Run[at:], "\n")
	if !strings.HasSuffix(line, ` 2>&1 | tee "$log"`) {
		t.Errorf("the step %q runs %s as %q, want it to end 2>&1 | tee \"$log\", the log that its checks read",
			s.Name, what, line)
	}
	checks := grepCheck.FindAllStringSubmatchIndex(s.Run, -1)
	for _, f := range fails {
		found := false
		for _, m := range checks {
			none := m[2] >= 0
			if m[0] > at && none == f.none && slices.Contains(strings.Split(s.Run[m[4]:m[5]], "|"), f.pattern) {
				found = true
			}
		}
		if !found {
			has, want := "a line of", "if grep -E"
			if f.none {
				has, want = "no line of", "if ! grep -E"
			}
			t.Errorf("the step %q, of %s, does not fail where its output has %s %s: want, after the run, "+
				"%s '…' \"$log\"; then … exit 1; fi", s.Name, what, has, f.pattern, want)
		}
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
		addonrelease.Entry `yaml:",inline"`
		OS                 string `yaml:"os"`
		Platform           string `yaml:"platform"`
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
	var newest addonrelease.Entry
	for _, e := range workflow.Jobs["godot"].Strategy.Matrix.Include {
		if e.Export {
			newest = e.Entry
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
// addon: none of the editor plugin's or of the headless pull's (PRD §8.4,
// §8.7); and that the game is the example, its main scene, with every file of
// the release that it runs, in godot/storycreep (FR-GODOT-09).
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
			t.Errorf("the exported game carries %s, which is not the addon's runtime's", f)
		}
	}
	if runtime == 0 {
		t.Errorf("the exported game carries none of the addon's runtime: %v", files)
	}
	// A scene of text is exported as it is, or as a binary one that a remap
	// file names, as the preset converts it.
	if !slices.Contains(files, "example/main.tscn") && !slices.Contains(files, "example/main.tscn.remap") {
		t.Errorf("the exported game carries no example/main.tscn, the example's scene: %v", files)
	}
	for _, name := range exampleSnapshot(t) {
		if !slices.Contains(files, "storycreep/"+name) {
			t.Errorf("the exported game carries no storycreep/%s, which the example's narrative needs", name)
		}
	}
}

// exampleSnapshot returns the paths of the files of the release that the
// example game runs, in godot/storycreep, from that directory: its manifest
// and each file of its files map.
func exampleSnapshot(t *testing.T) []string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(root, "godot", "storycreep", "storycreep.json"))
	if err != nil {
		t.Fatal(err)
	}
	var manifest struct {
		Files map[string]string `json:"files"`
	}
	if err := json.Unmarshal(b, &manifest); err != nil || len(manifest.Files) == 0 {
		t.Fatalf("godot/storycreep/storycreep.json lists no files: %v", err)
	}
	return append([]string{"storycreep.json"}, slices.Sorted(maps.Keys(manifest.Files))...)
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
