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

// content is the directory of the site's content, which holds the pages of
// the documentation, and their Czech translations (PRD FR-PUB-08).
var content = filepath.Join("..", "..", "..", "web", "site", "src", "content")

// scalePages are the pages of the documentation that state the supported
// scale (PRD §9.1): the narrative model's page and its Czech translation,
// each with its statement of the scale, which captures its three figures,
// what it writes between a figure's groups of three digits, the word that
// it would call a figure a maximum with, and how it says that the figures
// are not limits.
var scalePages = []struct {
	path      string
	statement *regexp.Regexp
	separator string
	maximum   string
	notLimits string
}{
	{
		path: filepath.Join(content, "docs", "narrative-model.md"),
		statement: regexp.MustCompile(
			`tested up to ([0-9,]+) nodes and ([0-9,]+) boards per project, ([0-9,]+) nodes per board`),
		separator: ",",
		maximum:   "maximum",
		notLimits: "not limits",
	},
	{
		path: filepath.Join(content, "docs-cs", "narrative-model.md"),
		statement: regexp.MustCompile(
			`testován až do ([0-9 ]+) uzlů a ([0-9 ]+) tabulí na projekt a ([0-9 ]+) uzlů na tabuli`),
		separator: " ",
		// "maximum", and "maximální" and "maximálně" too.
		maximum:   "maxim",
		notLimits: "ne limity",
	},
}

// TestDocumentedScale holds the documentation's "tested up to" figures, in
// English and in Czech, to the reference fixtures that CI generates (PRD
// §9.1): the large fixture's nodes and boards per project, and the dense
// fixture's nodes on its one board, so that the documented figure rises
// only with the fixtures, and the Czech page never states another than the
// English page. Each page says that they are not limits, and never calls
// them a maximum.
func TestDocumentedScale(t *testing.T) {
	large, dense := fixture.Large.Spec(), fixture.Dense.Spec()
	for _, p := range scalePages {
		b, err := os.ReadFile(p.path)
		if err != nil {
			t.Fatal(err)
		}
		page := string(b)
		m := p.statement.FindStringSubmatch(page)
		if m == nil {
			t.Errorf("%s does not say that Storycreep is tested up to so many nodes and boards per project, so many "+
				"nodes per board, as %s matches", p.path, p.statement)
			continue
		}
		for i, want := range []int{large.Nodes, large.Boards, dense.Nodes} {
			got, err := strconv.Atoi(strings.ReplaceAll(m[i+1], p.separator, ""))
			if err != nil || got != want || m[i+1] != grouped(want, p.separator) {
				t.Errorf("%s says %q, want %s, the reference fixtures' figure written with %q between its groups of "+
					"digits", p.path, m[0], grouped(want, p.separator), p.separator)
			}
		}
		if strings.Contains(strings.ToLower(page), p.maximum) {
			t.Errorf("%s calls something a maximum (%q), which the supported scale never is", p.path, p.maximum)
		}
		if !strings.Contains(page, p.notLimits) {
			t.Errorf("%s does not say that the figures are not limits (%q)", p.path, p.notLimits)
		}
	}
}

// grouped writes n with separator between each group of three digits, as
// the English documentation writes numbers with a comma, and the Czech with
// a space.
func grouped(n int, separator string) string {
	s := strconv.Itoa(n)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + separator + s[i:]
	}
	return s
}
