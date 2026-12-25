package doccheck

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// exitCriterion matches an exit criterion of PRD §12.1 or §12.2, as
// "1. Journeys …".
var exitCriterion = regexp.MustCompile(`^(\d+)\. `)

// TestExitReview checks the review of the MVP's exit criteria
// (docs/exit-review.md, plan item 119): that it has a row for each exit
// criterion of PRD §12.1, and one for each performance target that they
// name, in order, and for no other; that each criterion's row gives its
// evidence; that it has a row for each change that the MVP's release waits
// for; and that every Go test and web test that the review cites exists.
// Package release holds a release to the rows' states.
func TestExitReview(t *testing.T) {
	t.Parallel()
	review := readDoc(t, "exit-review.md")
	checkCriteria(t, review, "12.1", 7)

	targets := prdTargets(t)
	if _, got := reviewTable(t, review, "Performance"); !slices.Equal(got, targets) {
		t.Errorf("the review's performance targets are %v, want those of exit criterion 3, %v", got, targets)
	}

	// The pull requests that never reached the main branch, which the
	// maintainer decided that the release waits for: a row that is lost, as
	// in a merge of two pull requests that each close one, would hold
	// nothing up.
	var waits []string
	for _, n := range []int{24, 57, 60, 82, 106, 111, 131, 135, 140} {
		waits = append(waits, fmt.Sprintf("[#%d](https://github.com/CyberCute-Studio/storycreep/pull/%[1]d)", n))
	}
	if _, got := reviewTable(t, review, "Before the release"); !slices.Equal(got, waits) {
		t.Errorf("the review's changes that the release waits for are %v, want %v", got, waits)
	}
	checkCitedTests(t, review)
}

// TestV1ExitReview checks the review of v1's exit criteria
// (docs/exit-review-v1.md, plan item 139): that it has a row for each exit
// criterion of PRD §12.2, in order, and for no other; that each gives its
// evidence; that it has a row for what else v1's release waits for; and that
// every Go test and web test that the review cites exists. Package release
// holds 1.0.0 and every later release to the rows' states.
func TestV1ExitReview(t *testing.T) {
	t.Parallel()
	review := readDoc(t, "exit-review-v1.md")
	checkCriteria(t, review, "12.2", 4)
	// As for the MVP's, a row that is lost would hold nothing up.
	waits := []string{"The Godot addon's first release"}
	if _, got := reviewTable(t, review, "Before the release"); !slices.Equal(got, waits) {
		t.Errorf("the review says that the release waits for %v, want %v", got, waits)
	}
	checkCitedTests(t, review)
}

// readDoc reads a document of the repository's docs.
func readDoc(t *testing.T, name string) *document {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(repoRoot, "docs", name))
	if err != nil {
		t.Fatal(err)
	}
	return newDocument(string(b))
}

// reviewTable returns the rows of the table of a review's section, and
// their first cells.
func reviewTable(t *testing.T, review *document, heading string) (rows []tableRow, first []string) {
	t.Helper()
	s, ok := review.findSection(2, heading)
	if !ok {
		t.Fatalf("the review has no section %q", heading)
	}
	rows, ok = review.table(s.start, s.end)
	if !ok {
		t.Fatalf("the review's section %q has no table", heading)
	}
	for _, r := range rows {
		first = append(first, r.cells[0])
	}
	return rows, first
}

// checkCriteria checks that review has a row for each exit criterion of the
// PRD's section, at least atLeast of them, numbered from 1, in order, and
// for no other, and that each gives its evidence.
func checkCriteria(t *testing.T, review *document, section string, atLeast int) {
	t.Helper()
	prd := readDoc(t, "PRD.md")
	s, ok := prd.findSection(3, section+" ")
	if !ok {
		t.Fatalf("the PRD has no §%s", section)
	}
	n := s.start
	for n < s.end && !strings.HasPrefix(prd.line(n), "**Exit criteria.**") {
		n++
	}
	var want []string
	for ; n < s.end; n++ {
		if m := exitCriterion.FindStringSubmatch(prd.line(n)); m != nil {
			want = append(want, m[1])
		}
	}
	if len(want) < atLeast || want[len(want)-1] != strconv.Itoa(len(want)) {
		t.Fatalf("read the exit criteria %v of §%s", want, section)
	}
	criteria, got := reviewTable(t, review, "Criteria")
	if !slices.Equal(got, want) {
		t.Errorf("the review's criteria are %v, want those of §%s, %v", got, section, want)
	}
	for _, r := range criteria {
		if len(r.cells) != 4 || r.cells[3] == "" {
			t.Errorf("line %d: the row of criterion %s gives no evidence", r.line, r.cells[0])
		}
	}
}

// citedWebTest matches a test of the web packages that a document cites, by
// its name, in quotes: “a visitor …”.
var citedWebTest = regexp.MustCompile(`“([^”]+)”`)

// checkCitedTests checks that every Go test of the server that review cites
// exists, and every test of the web packages, by its whole name, declared
// with test or it at the start of a line, so that one that is commented out
// or skipped by its declaration does not count. Another test, as a script of
// the Godot addon's, is not checked.
func checkCitedTests(t *testing.T, review *document) {
	t.Helper()
	tests := goTests(t)
	var web string
	for _, l := range review.lines {
		for _, m := range citedGoTest.FindAllStringSubmatch(l, -1) {
			if !tests[m[1]] {
				t.Errorf("the review cites %s, which is no Go test of the server", m[1])
			}
		}
		for _, m := range citedWebTest.FindAllStringSubmatch(l, -1) {
			if web == "" {
				web = webTests(t)
			}
			if !regexp.MustCompile(`(?m)^[ \t]*(?:it|test)\("` + regexp.QuoteMeta(m[1]) + `"`).MatchString(web) {
				t.Errorf("the review cites “%s”, which is no test of the web packages", m[1])
			}
		}
	}
}

// webTests returns the text of the test files of the web packages: their
// unit tests, the end-to-end tests, and the documentation's walkthroughs. It
// passes over what a run of theirs writes, and may delete meanwhile.
func webTests(t *testing.T) string {
	t.Helper()
	var text strings.Builder
	err := filepath.WalkDir(filepath.Join(repoRoot, "web"), func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() && (d.Name() == "node_modules" || d.Name() == "test-results") {
			return filepath.SkipDir
		}
		if d.IsDir() || !webTestFile.MatchString(d.Name()) {
			return nil
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		text.Write(b)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return text.String()
}

var webTestFile = regexp.MustCompile(`\.(?:test|spec)\.tsx?$`)

// prdTargets returns the performance targets that the exit criteria of the
// PRD name.
func prdTargets(t *testing.T) []string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(repoRoot, "docs", "PRD.md"))
	if err != nil {
		t.Fatal(err)
	}
	p := parsePRD("PRD.md", string(b), &reporter{})
	if len(p.perfTargets) == 0 {
		t.Fatal("the exit criteria name no performance target")
	}
	return p.perfTargets
}
