package release

import (
	"encoding/json"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"go.yaml.in/yaml/v3"
)

type workflow struct {
	On          map[string]any    `yaml:"on"`
	Permissions map[string]string `yaml:"permissions"`
	Concurrency struct {
		Group            string `yaml:"group"`
		CancelInProgress string `yaml:"cancel-in-progress"`
	} `yaml:"concurrency"`
	Jobs map[string]struct {
		If              string            `yaml:"if"`
		ContinueOnError string            `yaml:"continue-on-error"`
		Permissions     map[string]string `yaml:"permissions"`
		Env             map[string]string `yaml:"env"`
		Steps           []step            `yaml:"steps"`
	} `yaml:"jobs"`
}

type step struct {
	ID               string            `yaml:"id"`
	Name             string            `yaml:"name"`
	If               string            `yaml:"if"`
	ContinueOnError  string            `yaml:"continue-on-error"`
	Uses             string            `yaml:"uses"`
	With             map[string]string `yaml:"with"`
	WorkingDirectory string            `yaml:"working-directory"`
	Shell            string            `yaml:"shell"`
	Env              map[string]string `yaml:"env"`
	Run              string            `yaml:"run"`
}

func readWorkflow(t *testing.T, name string) workflow {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(root, ".github", "workflows", name))
	if err != nil {
		t.Fatal(err)
	}
	var w workflow
	if err := yaml.Unmarshal(b, &w); err != nil {
		t.Fatal(err)
	}
	return w
}

// packageScript returns the script name of the repository's package.json,
// which pnpm runs by it.
func packageScript(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(root, "package.json"))
	if err != nil {
		t.Fatal(err)
	}
	var pkg struct {
		Scripts map[string]string `json:"scripts"`
	}
	if err := json.Unmarshal(b, &pkg); err != nil {
		t.Fatal(err)
	}
	return pkg.Scripts[name]
}

// find returns the first of steps whose run holds each of parts, and its
// index, or -1.
func find(steps []step, parts ...string) (int, step) {
	i := slices.IndexFunc(steps, func(s step) bool {
		return !slices.ContainsFunc(parts, func(p string) bool { return !strings.Contains(s.Run, p) })
	})
	if i < 0 {
		return -1, step{}
	}
	return i, steps[i]
}

// TestReleaseWorkflow checks the release workflow (release.yml): that only a
// release's tag runs it, once at a time, so that no two runs each publish an
// image of one release; that it publishes the image, and then drafts the
// release, only after each check has passed, none of which may be skipped or
// fail without failing the release: the release's checklist, CI's run of the
// tagged commit's push, which alone runs the benchmarks, the tests of the
// image that it built for the release's version, the traceability report's
// gate, and the tag's naming the commit still; that it publishes the archive
// that it tested, whose build it attests first, rather than another build,
// and takes an image that is published already for the release's only where
// it attested it; and that the release has its notes, the report, and the
// API's document, and is a draft, the tag's only one.
//
// Verifies: NFR-Q-02, FR-ADMIN-07/AC2
func TestReleaseWorkflow(t *testing.T) {
	w := readWorkflow(t, "release.yml")
	push, _ := w.On["push"].(map[string]any)
	tags, _ := push["tags"].([]any)
	if len(w.On) != 1 || len(push) != 1 || !slices.Equal(tags, []any{"v[0-9]*"}) {
		t.Errorf("the workflow runs on %v, want a push of a tag v[0-9]* alone", w.On)
	}
	if !maps.Equal(w.Permissions, map[string]string{"contents": "read"}) {
		t.Errorf("the workflow's permissions are %v, want contents: read, but for its job's", w.Permissions)
	}
	if w.Concurrency.Group != "release-${{ github.ref }}" || w.Concurrency.CancelInProgress != "false" {
		t.Errorf("the workflow's concurrency is %+v, want one run of a tag at a time, which no other cancels", w.Concurrency)
	}
	job, ok := w.Jobs["release"]
	if !ok || len(w.Jobs) != 1 || job.If != "" || job.ContinueOnError != "" {
		t.Fatalf("the workflow's jobs are %v, want release alone, always, which may not fail", w.Jobs)
	}
	if want := map[string]string{"actions": "read", "contents": "write", "packages": "write",
		"attestations": "write", "id-token": "write"}; !maps.Equal(job.Permissions, want) {
		t.Errorf("the job's permissions are %v, want %v", job.Permissions, want)
	}
	if job.Env["TAG"] != "${{ github.ref_name }}" {
		t.Errorf("the job's TAG is %q, want the pushed tag", job.Env["TAG"])
	}
	for _, s := range job.Steps {
		if s.If != "" || s.ContinueOnError != "" {
			t.Errorf("the step %q runs if %q, and may fail with %q; want always, and never", s.Name, s.If, s.ContinueOnError)
		}
		if strings.HasPrefix(s.Uses, "actions/checkout@") && s.With["fetch-depth"] != "0" {
			t.Errorf("the checkout's fetch-depth is %q, want 0, the main branch's history and the releases' tags", s.With["fetch-depth"])
		}
	}

	const version = `--build-arg STORYCREEP_VERSION="$TAG"`
	last := -1
	for _, c := range []struct {
		what, dir string
		parts     []string
	}{
		{"the release's checklist", "server", []string{`go run ./cmd/release check -tag "$TAG"`}},
		{"CI's run of the commit", "", []string{"actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=$commit&status=success", "exit 1"}},
		{"the image's build for both platforms", "", []string{"--platform linux/amd64,linux/arm64", version, `--output type=oci,dest="$RUNNER_TEMP/image.tar"`}},
		{"the image's load", "", []string{version, "--load --tag storycreep:release"}},
		{"the image's tests", "server", []string{"go test -v ./internal/deploy"}},
		{"the release's notes and the traceability report", "server", []string{`go run ./cmd/release notes -tag "$TAG" > "$RUNNER_TEMP/notes.md"`,
			`go run ./cmd/traceability -out "$RUNNER_TEMP/release"`, `schema/api/v1/openapi.json "$RUNNER_TEMP/release/"`}},
		{"the check of the tag", "", []string{`gh api "repos/$GITHUB_REPOSITORY/commits/refs/tags/$TAG"`, `[ "$tagged" != "$COMMIT" ]`, "exit 1"}},
		{"the image's digest", "", []string{`tar -xOf "$RUNNER_TEMP/image.tar" index.json`, `echo "digest=$digest" >> "$GITHUB_OUTPUT"`}},
		{"the image's publication", "", []string{`image="ghcr.io/${GITHUB_REPOSITORY,,}:${TAG#v}"`, `gh attestation verify "oci://$image"`,
			`skopeo copy --all --preserve-digests "oci-archive:$RUNNER_TEMP/image.tar" "docker://$image"`, `"linux/amd64 linux/arm64"`}},
		{"the image's anonymous pull", "", []string{"docker logout ghcr.io", `if ! docker buildx imagetools inspect "$image"`, "exit 1"}},
		{"the release's draft", "", []string{`gh api --method DELETE "repos/$GITHUB_REPOSITORY/releases/$id"`, `gh release create "$TAG"`, "--verify-tag", "--draft", `--notes-file "$RUNNER_TEMP/notes.md"`,
			`"$RUNNER_TEMP"/release/*`}},
	} {
		i, s := find(job.Steps, c.parts...)
		if i <= last {
			t.Errorf("%s is step %d, want one after step %d that runs %q", c.what, i, last, c.parts)
			continue
		}
		last = i
		if s.WorkingDirectory != c.dir {
			t.Errorf("the step %q runs in %q, want %q", s.Name, s.WorkingDirectory, c.dir)
		}
	}
	if _, s := find(job.Steps, "./cmd/traceability"); strings.Contains(s.Run, "-phase") {
		t.Errorf("the step %q names the traceability report's phase, want the command's own, whose criteria TestGate checks", s.Name)
	}
	digest, named := find(job.Steps, `echo "digest=$digest" >> "$GITHUB_OUTPUT"`)
	publish, _ := find(job.Steps, "skopeo copy")
	attested := slices.IndexFunc(job.Steps, func(s step) bool { return strings.HasPrefix(s.Uses, "actions/attest@") })
	if attested < digest || attested > publish || named.ID != "image" ||
		job.Steps[attested].With["subject-name"] != "${{ steps.image.outputs.name }}" ||
		job.Steps[attested].With["subject-digest"] != "${{ steps.image.outputs.digest }}" {
		t.Error("the job does not attest the image that it tested, before it publishes it")
	}
	for _, s := range job.Steps {
		if strings.Contains(s.Run, "--push") {
			t.Errorf("the step %q builds an image that it publishes, which no test saw", s.Name)
		}
	}
	_, tests := find(job.Steps, "go test -v ./internal/deploy")
	if tests.Env["STORYCREEP_TEST_IMAGE"] != "storycreep:release" || tests.Env["STORYCREEP_TEST_IMAGE_ARCHIVE"] != "${{ runner.temp }}/image.tar" {
		t.Errorf("the image's tests run with %v, want the images that the job built", tests.Env)
	}
}

// TestCIBaselines checks that CI compares the API with, and upgrades a
// database from, what the commands that find the previous release say, with
// the history and the tags that they read, on a push to the main branch too,
// where the API is compared with a release alone, and that a criterion
// without a test fails it, of the phases that the report's command takes by
// itself, up to v1 (TestGate).
//
// Verifies: FR-API-01/AC3, FR-ADMIN-04/AC2, NFR-Q-02
func TestCIBaselines(t *testing.T) {
	w := readWorkflow(t, "ci.yml")
	steps := w.Jobs["migrations"].Steps
	if !slices.ContainsFunc(steps, func(s step) bool {
		return strings.HasPrefix(s.Uses, "actions/checkout@") && s.With["fetch-depth"] == "0"
	}) {
		t.Error("the migrations job does not check out the history and the releases' tags")
	}
	if i, s := find(steps, `go run ./cmd/apicompat -base "$BASE"`); i < 0 || s.If != "" || s.ContinueOnError != "" ||
		s.Env["BASE"] != "${{ github.event_name != 'push' && 'origin/main' || '' }}" {
		t.Error("the migrations job does not check that the API is compatible, on a push with the previous release alone")
	}
	seeded, _ := find(steps, `go run ./cmd/migrationcheck -base "$BASE" -seed "$RUNNER_TEMP/seed-migrations"`)
	upgraded := slices.IndexFunc(steps, func(s step) bool {
		return s.Run == "go test ./..." && s.Env["STORYCREEP_TEST_UPGRADE_FROM"] == "${{ runner.temp }}/seed-migrations"
	})
	if seeded < 0 || upgraded < seeded {
		t.Errorf("the migrations job seeds the upgrade at step %d, and tests it at step %d", seeded, upgraded)
	}
	// The shell is bash where the workflow names it, with pipefail, without
	// which the report's pipe into the job's summary would hide its failure.
	if i, s := find(w.Jobs["test"].Steps, "pnpm traceability"); i < 0 || s.If != "" || s.ContinueOnError != "" || s.Shell != "bash" {
		t.Error("the test job does not run the traceability report, whose gaps fail it")
	} else if script := packageScript(t, "traceability"); strings.Contains(s.Run+script, "-phase") ||
		!strings.Contains(script, "./cmd/traceability") {
		t.Errorf("the test job runs the traceability report by %q, which is %q; want the command, with its own phase", s.Run, script)
	}
}
