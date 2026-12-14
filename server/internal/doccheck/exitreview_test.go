package doccheck

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"testing"
)

// exitCriterion matches an exit criterion of PRD §12.1, as "1. Journeys …".
var exitCriterion = regexp.MustCompile(`^(\d+)\. `)

// TestExitReview checks the review of the MVP's exit criteria
// (docs/exit-review.md, plan item 119): that it has a row for each exit
// criterion of PRD §12.1, and one for each performance target that they
// name, in order, and for no other; that each criterion's row gives its
// evidence; that it has a row for each change that the MVP's release waits
// for; and that every Go test that the review cites exists. Package release
// holds a release to the rows' states.
func TestExitReview(t *testing.T) {
	t.Parallel()
	read := func(name string) *document {
		t.Helper()
		b, err := os.ReadFile(filepath.Join(repoRoot, "docs", name))
		if err != nil {
			t.Fatal(err)
		}
		return newDocument(string(b))
	}
	review := read("exit-review.md")
	// table returns the rows of the table of a section, and their first cells.
	table := func(heading string) (rows []tableRow, first []string) {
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

	prd := read("PRD.md")
	section, ok := prd.findSection(3, "12.1 ")
	if !ok {
		t.Fatal("the PRD has no §12.1")
	}
	var want []string
	for n := section.start; n < section.end; n++ {
		if m := exitCriterion.FindStringSubmatch(prd.line(n)); m != nil {
			want = append(want, m[1])
		}
	}
	if len(want) < 7 || want[len(want)-1] != strconv.Itoa(len(want)) {
		t.Fatalf("read the exit criteria %v of §12.1", want)
	}
	criteria, got := table("Criteria")
	if !slices.Equal(got, want) {
		t.Errorf("the review's criteria are %v, want §12.1's, %v", got, want)
	}
	for _, r := range criteria {
		if len(r.cells) != 4 || r.cells[3] == "" {
			t.Errorf("line %d: the row of criterion %s gives no evidence", r.line, r.cells[0])
		}
	}

	targets := prdTargets(t)
	if _, got := table("Performance"); !slices.Equal(got, targets) {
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
	if _, got := table("Before the release"); !slices.Equal(got, waits) {
		t.Errorf("the review's changes that the release waits for are %v, want %v", got, waits)
	}

	tests := goTests(t)
	for _, l := range review.lines {
		for _, m := range citedGoTest.FindAllStringSubmatch(l, -1) {
			if !tests[m[1]] {
				t.Errorf("the review cites %s, which is no Go test of the server", m[1])
			}
		}
	}
}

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
