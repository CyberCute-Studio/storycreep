package fixture_test

import (
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/fixture"
)

// scalePage is the page of the documentation that states the supported
// scale (PRD §9.1).
var scalePage = filepath.Join("..", "..", "..", "web", "site", "src", "content", "docs", "narrative-model.md")

// documentedScale matches the documentation's statement of the supported
// scale, and captures its three figures.
var documentedScale = regexp.MustCompile(
	`tested up to ([0-9,]+) nodes and ([0-9,]+) boards per project, ([0-9,]+) nodes per board`)

// TestDocumentedScale holds the documentation's "tested up to" figures to
// the reference fixtures that CI generates (PRD §9.1): the large fixture's
// nodes and boards per project, and the dense fixture's nodes on its one
// board, so that the documented figure rises only with the fixtures. The
// page says that they are not limits, and never calls them a maximum.
func TestDocumentedScale(t *testing.T) {
	b, err := os.ReadFile(scalePage)
	if err != nil {
		t.Fatal(err)
	}
	page := string(b)
	m := documentedScale.FindStringSubmatch(page)
	if m == nil {
		t.Fatalf("%s does not say that Storycreep is tested up to so many nodes and boards per project, so many "+
			"nodes per board", scalePage)
	}
	large, dense := fixture.Large.Spec(), fixture.Dense.Spec()
	for i, want := range []int{large.Nodes, large.Boards, dense.Nodes} {
		got, err := strconv.Atoi(strings.ReplaceAll(m[i+1], ",", ""))
		if err != nil || got != want || m[i+1] != thousands(want) {
			t.Errorf("%s says %q, want %s, the reference fixtures' figure written with commas", scalePage, m[0],
				thousands(want))
		}
	}
	if strings.Contains(strings.ToLower(page), "maximum") {
		t.Errorf("%s calls something a maximum, which the supported scale never is", scalePage)
	}
	if !strings.Contains(page, "not limits") {
		t.Errorf("%s does not say that the figures are not limits", scalePage)
	}
}

// thousands writes n with a comma between each group of three digits, as the
// documentation writes numbers.
func thousands(n int) string {
	s := strconv.Itoa(n)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	return s
}
