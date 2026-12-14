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
// report, and that a report without one passes.
//
// Verifies: NFR-Q-02
func TestGate(t *testing.T) {
	out := t.TempDir()
	var stdout, stderr bytes.Buffer
	status := run([]string{"-prd", filepath.Join(fixtures, "PRD.md"), "-root", filepath.Join(fixtures, "repo"), "-out", out}, &stdout, &stderr)
	if status != 1 {
		t.Errorf("with two criteria without a test, the status is %d, want 1", status)
	}
	for _, want := range []string{"no test verifies FR-A-01/AC2", "no test verifies FR-A-02/AC2", "traceability: 2 problem(s)"} {
		if !strings.Contains(stderr.String(), want) {
			t.Errorf("the errors do not say %q:\n%s", want, &stderr)
		}
	}
	for _, name := range []string{"traceability.md", "traceability.json"} {
		if _, err := os.Stat(filepath.Join(out, name)); err != nil {
			t.Error(err)
		}
	}

	// The same PRD with a test of each criterion.
	root := t.TempDir()
	test := "package a\n\nimport \"testing\"\n\n// Verifies: FR-A-01/AC1, FR-A-01/AC2, FR-A-02/AC1, FR-A-02/AC2, FR-A-03/AC1\nfunc TestAll(t *testing.T) {}\n"
	if err := os.WriteFile(filepath.Join(root, "a_test.go"), []byte(test), 0o644); err != nil {
		t.Fatal(err)
	}
	stdout.Reset()
	stderr.Reset()
	args := []string{"-prd", filepath.Join(fixtures, "PRD.md"), "-root", root}
	if status := run(args, &stdout, &stderr); status != 0 || stderr.Len() > 0 {
		t.Errorf("with a test of each criterion, the status is %d, want 0:\n%s", status, &stderr)
	}
	if status := run(append(slices.Clone(args), "-phase", "none"), &stdout, &stderr); status != 2 {
		t.Errorf("with an unknown phase, the status is %d, want 2", status)
	}
}
