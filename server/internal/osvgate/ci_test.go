package osvgate

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"go.yaml.in/yaml/v3"
)

// root is the repository's root.
var root = filepath.Join("..", "..", "..")

// step is a step of a job of a workflow, as the test reads it.
type step struct {
	Name string            `yaml:"name"`
	If   string            `yaml:"if"`
	Run  string            `yaml:"run"`
	Env  map[string]string `yaml:"env"`
}

// ciWorkflow is CI's workflow, as the test reads it.
type ciWorkflow struct {
	On   map[string]any `yaml:"on"`
	Jobs map[string]struct {
		If    string `yaml:"if"`
		Steps []step `yaml:"steps"`
	} `yaml:"jobs"`
}

var (
	// outputFile is the file that a step's osv-scanner writes its output to.
	outputFile = regexp.MustCompile(`--output-file "([^"]+)"`)
	// errorsFile is the file that a step's osv-scanner writes its standard
	// error to, its log of errors, before the step keeps its status.
	errorsFile = regexp.MustCompile(` 2> "([^"]+)" \|\| status=\$\?`)
)

// findRun returns the first of steps whose run holds every one of parts.
func findRun(steps []step, parts ...string) (step, bool) {
	for _, s := range steps {
		found := true
		for _, p := range parts {
			found = found && strings.Contains(s.Run, p)
		}
		if found {
			return s, true
		}
	}
	return step{}, false
}

// TestCIScans holds CI to the policy of SECURITY.md (PRD NFR-SEC-16): the
// audit job, which runs on every pull request and push and weekly, runs
// govulncheck over the Go module, pnpm audit at high, and osv-scanner over
// the lockfiles, whose findings cmd/osvgate gates; the image job scans the
// image of each platform with osv-scanner, and gates it alike; each scan
// reads osv-scanner.toml, which the gate checks, and fails on osv-scanner's
// own failure, as well as on the gate's; and SECURITY.md names the
// scanners and states the rule of 7 days, and of an ignored advisory's
// reason and expiry.
//
// Verifies: NFR-SEC-16
func TestCIScans(t *testing.T) {
	b, err := os.ReadFile(filepath.Join(root, ".github", "workflows", "ci.yml"))
	if err != nil {
		t.Fatal(err)
	}
	var w ciWorkflow
	if err := yaml.Unmarshal(b, &w); err != nil {
		t.Fatal(err)
	}
	for _, event := range []string{"push", "pull_request", "schedule"} {
		if _, ok := w.On[event]; !ok {
			t.Errorf("ci.yml does not run on %s", event)
		}
	}

	audit := w.Jobs["audit"]
	if audit.If != "" {
		t.Errorf("the audit job runs only if %s: want it on every run", audit.If)
	}
	if s, ok := findRun(audit.Steps, "golang.org/x/vuln/cmd/govulncheck@", "./..."); !ok || s.If != "" {
		t.Error("the audit job runs no govulncheck over the Go module, on every run")
	}
	if s, ok := findRun(audit.Steps, "pnpm audit --audit-level high"); !ok || s.If != "" {
		t.Error("the audit job runs no pnpm audit --audit-level high, on every run")
	}

	for _, scan := range []struct {
		job   string
		parts []string
	}{
		{"audit", []string{"scan source", "--lockfile pnpm-lock.yaml", "--lockfile server/go.mod"}},
		{"image", []string{"scan image", "storycreep:test"}},
	} {
		parts := append([]string{
			`GOBIN="$RUNNER_TEMP/bin" go install github.com/google/osv-scanner/v2/cmd/osv-scanner@v`,
			`"$RUNNER_TEMP/bin/osv-scanner" scan `, "--verbosity error",
			"--config osv-scanner.toml", "--format json", "--output-file",
			"go run ./cmd/osvgate -config ../osv-scanner.toml",
			`tee -a "$GITHUB_STEP_SUMMARY"`,
		}, scan.parts...)
		s, ok := findRun(w.Jobs[scan.job].Steps, parts...)
		if !ok {
			t.Errorf("the %s job has no step that runs osv-scanner with %q, and cmd/osvgate on its findings",
				scan.job, parts)
			continue
		}
		// osv-scanner's own failure is any error that it logs, as of a file
		// that it could not read, after which it may write what it found in
		// the rest, and which a status of 1, of an advisory found, hides; go
		// run would exit with 1 whatever osv-scanner's status. So the step
		// runs the binary, keeps its log of errors alone, and fails on a status
		// above 1 or on any error logged, before cmd/osvgate reads the output.
		output, errs := outputFile.FindStringSubmatch(s.Run), errorsFile.FindStringSubmatch(s.Run)
		if output == nil || errs == nil {
			t.Errorf("the %s job's step %q gives osv-scanner no --output-file in double quotes, or keeps no "+
				`log of its errors, as 2> "<file>" || status=$?`, scan.job, s.Name)
		} else {
			check := strings.Index(s.Run, `if [ "$status" -gt 1 ] || [ -s "`+errs[1]+`" ]; then`)
			gate := strings.Index(s.Run, "go run ./cmd/osvgate")
			if check < 0 || gate < check || !strings.Contains(s.Run[gate:], `"`+output[1]+`"`) {
				t.Errorf("the %s job's step %q does not fail on osv-scanner's own failure, a status above 1 or "+
					"an error in %s, before cmd/osvgate reads %s", scan.job, s.Name, errs[1], output[1])
			}
		}
		if !strings.Contains(s.Run, "set -o pipefail") {
			t.Errorf("the %s job's step %q does not fail when cmd/osvgate does: want set -o pipefail", scan.job, s.Name)
		}
		if s.Env["GOTOOLCHAIN"] != "auto" {
			t.Errorf("the %s job's step %q builds osv-scanner with GOTOOLCHAIN %q: want auto, since its module "+
				"needs a newer Go than the job's", scan.job, s.Name, s.Env["GOTOOLCHAIN"])
		}
		if s.If != "" && (strings.Contains(s.If, "matrix") || strings.Contains(s.If, "github.event_name")) {
			t.Errorf("the %s job's step %q runs only if %s: want it on every platform and every run",
				scan.job, s.Name, s.If)
		}
	}

	security, err := os.ReadFile(filepath.Join(root, "SECURITY.md"))
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"govulncheck", "pnpm audit --audit-level high", "osv-scanner", "scans the container image", "within 7 days",
		"CVSS", "7.0", "osv-scanner.toml", "reason", "expiry date"} {
		if !strings.Contains(string(security), want) {
			t.Errorf("SECURITY.md does not say %q", want)
		}
	}
}
