package godot

import (
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"go.yaml.in/yaml/v3"

	"github.com/CyberCute-Studio/storycreep/server/internal/addonrelease"
	"github.com/CyberCute-Studio/storycreep/server/internal/gitexec/gitexectest"
)

// TestReleaseWorkflow checks the addon's release workflow
// (.github/workflows/godot-addon-release.yml, plan note N114): that only the
// addon's tag, godot-addon-v<version>, runs it; and that it drafts the
// release only after each of the release checklist's checks has passed, none
// of which may fail without failing the release: the tagged commit is of the
// main branch, the tests of the addon's release and of CI's Godot matrix
// pass, every stable Godot minor released more than 30 days ago is in that
// matrix (PRD FR-GODOT-10 AC4), and the zip, built of the tag's version,
// holds the addon alone; that it attests the zip's build; and that the
// release is a draft, of that zip.
//
// Verifies: FR-GODOT-10/AC4
func TestReleaseWorkflow(t *testing.T) {
	b, err := os.ReadFile(filepath.Join(root, ".github", "workflows", "godot-addon-release.yml"))
	if err != nil {
		t.Fatal(err)
	}
	var workflow struct {
		On struct {
			Push map[string][]string `yaml:"push"`
		} `yaml:"on"`
		Permissions map[string]string `yaml:"permissions"`
		Jobs        map[string]struct {
			If              string            `yaml:"if"`
			ContinueOnError string            `yaml:"continue-on-error"`
			Permissions     map[string]string `yaml:"permissions"`
			Env             map[string]string `yaml:"env"`
		} `yaml:"jobs"`
	}
	if err := yaml.Unmarshal(b, &workflow); err != nil {
		t.Fatal(err)
	}
	var triggers struct {
		On map[string]any `yaml:"on"`
	}
	if err := yaml.Unmarshal(b, &triggers); err != nil {
		t.Fatal(err)
	}
	if len(triggers.On) != 1 || len(workflow.On.Push) != 1 || !slices.Equal(workflow.On.Push["tags"], []string{"godot-addon-v*"}) {
		t.Errorf("the release workflow runs on %v, want a push of a tag godot-addon-v* alone", triggers.On)
	}
	if !maps.Equal(workflow.Permissions, map[string]string{"contents": "read"}) {
		t.Errorf("the release workflow's permissions are %v, want contents: read, but for its job's", workflow.Permissions)
	}
	job, ok := workflow.Jobs["release"]
	if !ok || len(workflow.Jobs) != 1 {
		t.Fatalf("the release workflow's jobs are %v, want release alone", workflow.Jobs)
	}
	if job.If != "" || job.ContinueOnError != "" {
		t.Errorf("the release job runs if %q, and may fail with %q, want always, and never", job.If, job.ContinueOnError)
	}
	if want := map[string]string{"contents": "write", "attestations": "write", "id-token": "write"}; !maps.Equal(job.Permissions, want) {
		t.Errorf("the release job's permissions are %v, want %v alone, which drafting the release and attesting its zip need", job.Permissions, want)
	}
	if job.Env["TAG"] != "${{ github.ref_name }}" {
		t.Errorf("the release job's TAG is %q, want the pushed tag, ${{ github.ref_name }}", job.Env["TAG"])
	}

	steps := jobSteps(t, "godot-addon-release.yml")["release"]
	released, release := findStep(steps, "gh release create")
	if released < 0 {
		t.Fatal("the release job drafts no release: no step runs gh release create")
	}
	for _, flag := range []string{`"$TAG"`, "--verify-tag", "--draft", "--latest=false", `"$RUNNER_TEMP"/addon/storycreep-godot-*.zip`} {
		if !strings.Contains(release.Run, flag) {
			t.Errorf("the step %q runs %q, without %s", release.Name, release.Run, flag)
		}
	}
	for _, c := range []struct{ what, command, dir string }{
		{"a check that the tagged commit is of the main branch", mainBranchCheck, ""},
		{"the tests of the addon's release and of CI's Godot matrix", "go test ./internal/addonrelease ./internal/godot", "server"},
		{"the list of Godot's releases", fetchReleases, "server"},
		{"the check of the Godot minors", checkMinors, "server"},
		{"the zip's build and check, of the tag's version", `go run ./cmd/addonrelease zip -tag "$TAG" -out "$RUNNER_TEMP/addon"`, "server"},
	} {
		i, s := findStep(steps, c.command)
		switch {
		case i < 0:
			t.Errorf("the release job runs no %s: no step runs %s", c.what, c.command)
		case i > released:
			t.Errorf("the release job runs %s after it drafts the release", c.what)
		case s.If != "" || s.ContinueOnError != "":
			t.Errorf("the step %q runs if %q, and may fail with %q, want always, and never, so that a release fails with it",
				s.Name, s.If, s.ContinueOnError)
		case s.WorkingDirectory != c.dir:
			t.Errorf("the step %q runs in %q, want %q", s.Name, s.WorkingDirectory, c.dir)
		}
	}
	checkMinorsStep(t, steps)
	built, _ := findStep(steps, "go run ./cmd/addonrelease zip")
	attested := slices.IndexFunc(steps, func(s step) bool {
		return strings.HasPrefix(s.Uses, "actions/attest@") && s.With["subject-path"] == "${{ runner.temp }}/addon/storycreep-godot-*.zip"
	})
	if attested < built || attested > released {
		t.Errorf("the release job attests the zip at step %d, want between its build, step %d, and the release's draft, step %d", attested, built, released)
	} else if s := steps[attested]; s.If != "" || s.ContinueOnError != "" {
		t.Errorf("the step %q runs if %q, and may fail with %q, want always, and never, as the zip's users check its attestation",
			s.Name, s.If, s.ContinueOnError)
	}
	for _, s := range steps {
		if strings.HasPrefix(s.Uses, "actions/checkout@") && s.With["fetch-depth"] != "0" {
			t.Errorf("the release job checks the repository out with a fetch-depth of %q, want 0, the main branch's history", s.With["fetch-depth"])
		}
	}
}

// mainBranchCheck is the command of the release workflow's check that the
// tagged commit is of the main branch: of its first-parent history.
const mainBranchCheck = `git rev-list --first-parent origin/main`

// TestReleaseMainBranch runs the release workflow's check that the tagged
// commit is of the main branch in a repository whose main branch merged a
// pull request's branch with a merge commit, as this repository's does: a
// commit of the main branch's own history passes, as its merge, and one of
// the merged branch, which that history holds too, but which CI need not
// have passed, fails, as does one of a branch that it never merged.
func TestReleaseMainBranch(t *testing.T) {
	// bash on a Windows PATH may be WSL's, which runs in another file system.
	if runtime.GOOS == "windows" {
		t.Skip("the release workflow's steps run in bash on Linux, which this test needs")
	}
	bash, err := exec.LookPath("bash")
	if err != nil {
		t.Skip("bash is not installed")
	}
	_, s := findStep(jobSteps(t, "godot-addon-release.yml")["release"], mainBranchCheck)
	if s.Run == "" {
		t.Fatalf("the release job runs no %s", mainBranchCheck)
	}
	repo, git := gitexectest.Repo(t)
	commit := func(message string) string {
		git("commit", "-q", "--allow-empty", "-m", message)
		return strings.TrimSpace(git("rev-parse", "HEAD"))
	}
	first := commit("The first commit")
	git("switch", "-q", "-c", "feature")
	branch := commit("A commit of a pull request's branch")
	git("switch", "-q", "main")
	other := commit("A commit that the main branch merged meanwhile")
	git("merge", "-q", "--no-ff", "-m", "Merge pull request #1", "feature")
	merge := strings.TrimSpace(git("rev-parse", "HEAD"))
	git("switch", "-q", "-c", "unmerged", first)
	unmerged := commit("A commit of a branch that the main branch never merged")
	// As actions/checkout fetches the main branch, of fetch-depth 0.
	git("update-ref", "refs/remotes/origin/main", "main")
	// A tag's object, which the check takes as the commit that it tags.
	git("tag", "-a", "-m", "The release", "godot-addon-v0.1.0", merge)
	tagObject := strings.TrimSpace(git("rev-parse", "godot-addon-v0.1.0"))
	for _, c := range []struct {
		what, sha string
		passes    bool
	}{
		{"the main branch's first commit", first, true},
		{"a commit of the main branch", other, true},
		{"the main branch's merge of a pull request", merge, true},
		{"an annotated tag of that merge", tagObject, true},
		{"a commit of the merged pull request's branch", branch, false},
		{"a commit of a branch that the main branch never merged", unmerged, false},
	} {
		cmd := exec.Command(bash, "-e", "-c", s.Run)
		cmd.Dir = repo
		cmd.Env = append(os.Environ(), "GITHUB_SHA="+c.sha, "TAG=godot-addon-v0.1.0")
		out, err := cmd.CombinedOutput()
		if passes := err == nil; passes != c.passes {
			t.Errorf("the step %q of %s passes: %v, want %v\n%s", s.Name, c.what, passes, c.passes, out)
		}
	}
}

// TestCIAddonZip checks that CI's godot job builds the addon's release zip,
// with the command that checks it, in the entry that exports the game, the
// newest stable minor's, once it has checked that Godot changed no file of
// the project, uploads it, and installs it in an empty project, whose import
// fails the step on a script's error, one that the addon reported, or a
// plugin that does not load (PRD §8.1, plan item 107).
func TestCIAddonZip(t *testing.T) {
	steps := jobSteps(t, "ci.yml")["godot"]
	const exportEntry = "${{ matrix.export }}"
	built, build := findStep(steps, `go run ./cmd/addonrelease zip -out "$RUNNER_TEMP/addon"`)
	if built < 0 {
		t.Fatal("the godot job does not build the addon's release zip")
	}
	if build.If != exportEntry || build.WorkingDirectory != "server" {
		t.Errorf("the step %q builds the zip if %q in %q, want if %q in server", build.Name, build.If, build.WorkingDirectory, exportEntry)
	}
	// The zip holds the addon's files as the working tree has them, so it is
	// built once the job has checked that Godot changed and added none.
	if unchanged, _ := findStep(steps, `git status --porcelain -- godot`); unchanged < 0 || unchanged > built {
		t.Errorf("the godot job builds the zip at step %d, and checks that Godot changed no file of the project at step %d, want before", built, unchanged)
	}
	uploaded := slices.IndexFunc(steps, func(s step) bool {
		return strings.HasPrefix(s.Uses, "actions/upload-artifact@") && s.With["path"] == "${{ runner.temp }}/addon/"
	})
	if uploaded < built || steps[uploaded].If != exportEntry || steps[uploaded].With["if-no-files-found"] != "error" {
		t.Errorf("the godot job does not upload the zip that it built, if %q, failing where there is none", exportEntry)
	}
	// Godot only warns of an enabled plugin whose directory it does not find,
	// and reports a plugin.cfg's script that it cannot load as a resource's.
	checkRun(t, steps, "the installed release zip", `"$GODOT_BIN" --headless --path "$project" --import`, exportEntry,
		[]failsOn{{"SCRIPT ERROR", false}, {"ERROR:.*Storycreep:", false}, {"Failed loading resource", false},
			{`failed to load\. No directory found`, false}})
	installed, install := findStep(steps, `"$GODOT_BIN" --headless --path "$project" --import`)
	if installed < built {
		t.Errorf("the godot job installs the zip at step %d, and builds it at step %d, want after", installed, built)
	}
	for _, want := range []string{`unzip -q "$RUNNER_TEMP"/addon/storycreep-godot-*.zip`, `enabled=PackedStringArray("res://addons/storycreep/plugin.cfg")`} {
		if !strings.Contains(install.Run, want) {
			t.Errorf("the step %q does not run %s", install.Name, want)
		}
	}
}

// TestCIGodotMinors checks that CI's weekly run checks that every stable
// Godot minor released more than 30 days ago is in the godot job's matrix,
// as the addon's release does, with the workflow's token, and that a pull
// request, which a new release of Godot would otherwise fail, does not.
func TestCIGodotMinors(t *testing.T) {
	b, err := os.ReadFile(filepath.Join(root, ".github", "workflows", "ci.yml"))
	if err != nil {
		t.Fatal(err)
	}
	var workflow struct {
		Jobs map[string]struct {
			If              string `yaml:"if"`
			ContinueOnError string `yaml:"continue-on-error"`
		} `yaml:"jobs"`
	}
	if err := yaml.Unmarshal(b, &workflow); err != nil {
		t.Fatal(err)
	}
	job, ok := workflow.Jobs["godot-minors"]
	if !ok {
		t.Fatal("CI has no godot-minors job")
	}
	if want := "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'"; job.If != want || job.ContinueOnError != "" {
		t.Errorf("the godot-minors job runs if %q, and may fail with %q, want if %q, and never", job.If, job.ContinueOnError, want)
	}
	steps := jobSteps(t, "ci.yml")["godot-minors"]
	if i, s := findStep(steps, checkMinors); i < 0 || s.WorkingDirectory != "server" || s.If != "" || s.ContinueOnError != "" {
		t.Errorf("the godot-minors job does not run %s in server, always: %+v", checkMinors, s)
	}
	checkMinorsStep(t, steps)
}

// fetchReleases and checkMinors are the commands that check the Godot
// minors: gh, which reads every page of GitHub's list of Godot's releases
// into a file, and the command that reads it.
const (
	fetchReleases = `gh api --paginate '` + addonrelease.ReleasesAPI + `' > "$RUNNER_TEMP/godot-releases.json"`
	checkMinors   = `go run ./cmd/addonrelease godot -annotate -releases "$RUNNER_TEMP/godot-releases.json"`
)

// checkMinorsStep checks that the step of steps that checks the Godot minors
// reads GitHub's list of Godot's releases, with the workflow's token, as
// GitHub answers few requests without one, before it checks them, in one
// step, which fails where gh fails.
func checkMinorsStep(t *testing.T, steps []step) {
	t.Helper()
	_, s := findStep(steps, checkMinors)
	fetched, checked := strings.Index(s.Run, fetchReleases), strings.Index(s.Run, checkMinors)
	if fetched < 0 || checked < fetched {
		t.Errorf("the step %q does not run %s before it checks the minors", s.Name, fetchReleases)
	}
	if s.Env["GH_TOKEN"] != "${{ secrets.GITHUB_TOKEN }}" {
		t.Errorf("the step %q reads Godot's releases without the workflow's token, GH_TOKEN", s.Name)
	}
	if s.Shell != "" && s.Shell != "bash" {
		t.Errorf("the step %q runs in %s, want bash, which stops at a command that fails", s.Name, s.Shell)
	}
}
