package main

import (
	"bytes"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// fixtures is package traceability's test data.
var fixtures = filepath.Join("..", "..", "internal", "traceability", "testdata")

// TestGate checks that an acceptance criterion in scope that no test
// verifies fails the command, which names it, once it has written the
// report, and that a report without one passes. The scope is the MVP's and
// v1's criteria (PRD §12.2, exit criterion 4), and with -phase MVP, the
// MVP's alone.
//
// Verifies: NFR-Q-02
func TestGate(t *testing.T) {
	out := t.TempDir()
	var stdout, stderr bytes.Buffer
	status := run([]string{"-prd", filepath.Join(fixtures, "PRD.md"), "-root", filepath.Join(fixtures, "repo"), "-out", out}, &stdout, &stderr)
	if status != 1 {
		t.Errorf("with three criteria without a test, the status is %d, want 1", status)
	}
	for _, want := range []string{"no test verifies FR-A-01/AC2", "no test verifies FR-A-02/AC2", "no test verifies FR-B-01/AC2", "traceability: 3 problem(s)"} {
		if !strings.Contains(stderr.String(), want) {
			t.Errorf("the errors do not say %q:\n%s", want, &stderr)
		}
	}
	for _, name := range []string{"traceability.md", "traceability.json"} {
		if _, err := os.Stat(filepath.Join(out, name)); err != nil {
			t.Error(err)
		}
	}

	// The same PRD with a test of each criterion of the MVP, which leaves
	// v1's without one, and then with a test of each of v1's too.
	root := t.TempDir()
	args := []string{"-prd", filepath.Join(fixtures, "PRD.md"), "-root", root}
	verified := "FR-A-01/AC1, FR-A-01/AC2, FR-A-02/AC1, FR-A-02/AC2, FR-A-03/AC1"
	for _, c := range []struct {
		verified string
		args     []string
		status   int
		problems string
	}{
		{verified, []string{"-phase", "MVP"}, 0, ""},
		{verified, nil, 1, "traceability: 2 problem(s)"},
		{verified + ", FR-B-01/AC1, FR-B-01/AC2", nil, 0, ""},
	} {
		test := "package a\n\nimport \"testing\"\n\n// Verifies: " + c.verified + "\nfunc TestAll(t *testing.T) {}\n"
		if err := os.WriteFile(filepath.Join(root, "a_test.go"), []byte(test), 0o644); err != nil {
			t.Fatal(err)
		}
		stdout.Reset()
		stderr.Reset()
		if status := run(slices.Concat(args, c.args), &stdout, &stderr); status != c.status ||
			(stderr.Len() > 0) != (c.problems != "") || !strings.Contains(stderr.String(), c.problems) {
			t.Errorf("with %q and a test of %s, the status is %d, want %d, and %q:\n%s",
				c.args, c.verified, status, c.status, c.problems, &stderr)
		}
	}
	if status := run(append(slices.Clone(args), "-phase", "none"), &stdout, &stderr); status != 2 {
		t.Errorf("with an unknown phase, the status is %d, want 2", status)
	}
}
