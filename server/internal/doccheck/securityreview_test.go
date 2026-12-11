package doccheck

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// repoRoot is the repository's root.
var repoRoot = filepath.Join("..", "..", "..")

// securityRow matches a row of a table whose first cell is a requirement of
// PRD §9.5, as "| NFR-SEC-01 | …".
var securityRow = regexp.MustCompile(`(?m)^\| (NFR-SEC-\d+) \|(.*)\|\s*$`)

// citedGoTest matches a Go test that a document cites, in backticks.
var citedGoTest = regexp.MustCompile("`((?:Test|Benchmark|Fuzz)[A-Z0-9]\\w*)`")

// goTests returns the names of the tests, benchmarks, and fuzz tests of the
// server's Go module.
func goTests(t *testing.T) map[string]bool {
	t.Helper()
	out := map[string]bool{}
	err := filepath.WalkDir(filepath.Join(repoRoot, "server"), func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() && d.Name() == "testdata" {
			return filepath.SkipDir
		}
		if d.IsDir() || !strings.HasSuffix(path, "_test.go") {
			return nil
		}
		f, err := parser.ParseFile(token.NewFileSet(), path, nil, parser.SkipObjectResolution)
		if err != nil {
			return err
		}
		for _, decl := range f.Decls {
			if fd, ok := decl.(*ast.FuncDecl); ok && fd.Recv == nil {
				out[fd.Name.Name] = true
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// TestSecurityReview checks the record of the review of PRD §9.5 that plan
// item 117 asks for (docs/security-review.md): that it has a row for each
// requirement of §9.5's table, in its order, and for no other; that each
// row cites a test, a Go test in backticks or another in “quotes”, or
// records a review ("Review:") of what no test holds, so that every NFR-SEC
// row has one or the other; and that every Go test that it cites exists, so
// that a renamed or removed test fails here rather than leave the record
// citing nothing.
func TestSecurityReview(t *testing.T) {
	t.Parallel()
	prd, err := os.ReadFile(filepath.Join(repoRoot, "docs", "PRD.md"))
	if err != nil {
		t.Fatal(err)
	}
	review, err := os.ReadFile(filepath.Join(repoRoot, "docs", "security-review.md"))
	if err != nil {
		t.Fatal(err)
	}
	section := string(prd)
	start := strings.Index(section, "\n### 9.5 ")
	if start < 0 {
		t.Fatal("the PRD has no §9.5")
	}
	section = section[start+1:]
	if end := strings.Index(section, "\n### "); end >= 0 {
		section = section[:end]
	}
	var want []string
	for _, m := range securityRow.FindAllStringSubmatch(section, -1) {
		want = append(want, m[1])
	}
	if len(want) < 18 {
		t.Fatalf("read %d requirements of §9.5", len(want))
	}
	var got []string
	tests := goTests(t)
	for _, m := range securityRow.FindAllStringSubmatch(string(review), -1) {
		got = append(got, m[1])
		cited := citedGoTest.FindAllStringSubmatch(m[2], -1)
		if len(cited) == 0 && !strings.Contains(m[2], "Review:") && !strings.Contains(m[2], "“") {
			t.Errorf("the row of %s cites no test and records no review", m[1])
		}
	}
	if !slices.Equal(got, want) {
		t.Errorf("the review's rows are %v, want §9.5's, %v", got, want)
	}
	for _, m := range citedGoTest.FindAllStringSubmatch(string(review), -1) {
		if !tests[m[1]] {
			t.Errorf("the review cites %s, which is no Go test of the server", m[1])
		}
	}
}
