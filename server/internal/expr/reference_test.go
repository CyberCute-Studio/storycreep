package expr

import (
	"flag"
	"go/ast"
	goparser "go/parser"
	gotoken "go/token"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/semantics"
)

var update = flag.Bool("update", false, "rewrite the expression language's reference from this package")

// repositoryRoot is the repository's root, from this package's directory.
var repositoryRoot = filepath.Join("..", "..", "..")

// TestReference checks that the expression language's reference, a page of
// the public site's documentation, is the one that Reference generates from
// this package, so that a change of the language that the page does not
// have fails the build (PRD FR-PUB-06 AC1). Run it with -update to write the
// page again.
//
// Verifies: FR-PUB-06/AC1
func TestReference(t *testing.T) {
	want := Reference()
	path := filepath.Join(repositoryRoot, filepath.FromSlash(ReferencePath))
	if *update {
		if err := os.WriteFile(path, []byte(want), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	// A checkout made without .gitattributes may have CRLF.
	if got := strings.ReplaceAll(string(b), "\r\n", "\n"); got != want {
		t.Errorf("%s is out of date; run \"go test ./internal/expr -run TestReference -update\" in server/", ReferencePath)
	}
}

// TestReferenceContents checks that the reference has each built-in, with
// the call that its arguments make, each operator, and each limit.
//
// Verifies: FR-PUB-06/AC1
func TestReferenceContents(t *testing.T) {
	ref := Reference()
	for _, name := range Builtins() {
		f := builtins[name]
		if !strings.Contains(ref, "| `"+cell(f.call(name))+"` |") {
			t.Errorf("the reference has no row of %s", name)
		}
	}
	for _, want := range []string{
		"| `clamp(x, lo, hi)` | `x`: `int` or `float`; `lo`: `int` or `float`; `hi`: `int` or `float` | an `int` of `int`s, and otherwise a `float` |",
		"| `signal(name[, value])` | `name`: `string`; `value`: any value | nothing: a statement of a script |",
		"| `to_int(x)` | `x`: `int`, `float`, or `string` | `int` |",
		"| 1 | `\\|\\|`, `or` |",
		"| 6 | `*` |",
		"| 7 | `!`, `not` |",
		"`=`, `+=`, `-=`, `*=`, `/=`, `%=`",
		"| Steps of an evaluation | 10000 |",
		"| `division_by_zero` |",
		"`true`, `false`, `and`, `or`, `not`, `global`, `board`, `null`, `if`, `else`, `elseif`",
		"```ebnf\nscript          = ",
	} {
		if !strings.Contains(ref, want) {
			t.Errorf("the reference does not contain %q", want)
		}
	}
	// The grammar's comments point at sections of the page, not of the PRD.
	if strings.Contains(ref, "§") {
		t.Error("the reference points at a section of the PRD")
	}
	for _, m := range regexp.MustCompile(`see ([^*]+?) \*\)`).FindAllStringSubmatch(ref, -1) {
		if !strings.Contains(ref, "\n## "+m[1]+"\n") {
			t.Errorf("the reference's grammar points at %q, which the page has no section of", m[1])
		}
	}
	// Reference leaves this package's tables as they were: a second call
	// writes the same page.
	if again := Reference(); again != ref {
		t.Error("a second call of Reference wrote another page")
	}
}

// unlisted are the constants Max… of this package that are no limit of an
// expression, which the reference's table of limits leaves out, with why.
var unlisted = map[string]string{
	"MaxSuggestions": "how many names the editor suggests for one that resolves to nothing",
}

// declared returns the names of the constants that the Go files of dir,
// but its tests, declare, of which keep holds.
func declared(t *testing.T, dir string, keep func(name string, spec *ast.ValueSpec) bool) []string {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(dir, "*.go"))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		f, err := goparser.ParseFile(gotoken.NewFileSet(), file, nil, goparser.SkipObjectResolution)
		if err != nil {
			t.Fatal(err)
		}
		for _, d := range f.Decls {
			g, ok := d.(*ast.GenDecl)
			if !ok || g.Tok != gotoken.CONST {
				continue
			}
			for _, s := range g.Specs {
				spec := s.(*ast.ValueSpec)
				for _, n := range spec.Names {
					if keep(n.Name, spec) {
						names = append(names, n.Name)
					}
				}
			}
		}
	}
	return names
}

// listed returns the names that the value of the variable name of
// reference.go refers to, as semantics.DivisionByZero refers to
// DivisionByZero.
func listed(t *testing.T, name string) map[string]bool {
	t.Helper()
	f, err := goparser.ParseFile(gotoken.NewFileSet(), "reference.go", nil, goparser.SkipObjectResolution)
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]bool{}
	found := false
	for _, d := range f.Decls {
		g, ok := d.(*ast.GenDecl)
		if !ok || g.Tok != gotoken.VAR {
			continue
		}
		for _, s := range g.Specs {
			spec := s.(*ast.ValueSpec)
			if len(spec.Names) != 1 || spec.Names[0].Name != name {
				continue
			}
			found = true
			for _, v := range spec.Values {
				ast.Inspect(v, func(n ast.Node) bool {
					switch n := n.(type) {
					case *ast.Ident:
						names[n.Name] = true
					case *ast.SelectorExpr:
						names[n.Sel.Name] = true
					}
					return true
				})
			}
		}
	}
	if !found {
		t.Fatalf("reference.go declares no variable %s", name)
	}
	return names
}

// TestReferenceTables checks that the reference's table of limits lists
// every constant Max… of this package but those of unlisted, and its table
// of runtime errors every runtime error that this package and semantics
// declare, so that a new one fails until the page says it, and that the
// largest int is 2^53 − 1, as the page says (PRD FR-PUB-06 AC1).
//
// Verifies: FR-PUB-06/AC1
func TestReferenceTables(t *testing.T) {
	// The reference writes the largest int as 2^53 − 1 beside its digits.
	if semantics.MaxInt != 1<<53-1 {
		t.Errorf("the reference says that the largest int, %d, is 2^53 − 1", semantics.MaxInt)
	}
	inLimits := listed(t, "limitRows")
	for _, name := range declared(t, ".", func(name string, _ *ast.ValueSpec) bool {
		return strings.HasPrefix(name, "Max")
	}) {
		if !inLimits[name] && unlisted[name] == "" {
			t.Errorf("the reference's table of limits does not list %s", name)
		}
	}
	isRuntimeError := func(_ string, spec *ast.ValueSpec) bool {
		switch typ := spec.Type.(type) {
		case *ast.Ident:
			return typ.Name == "RuntimeError"
		case *ast.SelectorExpr:
			return typ.Sel.Name == "RuntimeError"
		}
		return false
	}
	inErrors := listed(t, "runtimeErrors")
	codes := append(declared(t, ".", isRuntimeError), declared(t, filepath.Join("..", "semantics"), isRuntimeError)...)
	if len(codes) < len(runtimeErrors) {
		t.Errorf("found %d declarations of runtime errors, and the reference lists %d", len(codes), len(runtimeErrors))
	}
	for _, name := range codes {
		if !inErrors[name] {
			t.Errorf("the reference's table of runtime errors does not list %s", name)
		}
	}
}

// TestBuiltinDocs checks that each built-in names each of its parameters and
// says what it does, as its row of the reference does.
func TestBuiltinDocs(t *testing.T) {
	for _, name := range Builtins() {
		f := builtins[name]
		if len(f.args) != len(f.params) {
			t.Errorf("%s names %d parameters, and has %d", name, len(f.args), len(f.params))
		}
		if strings.TrimSpace(f.doc) == "" {
			t.Errorf("%s says nothing of what it does", name)
		}
	}
}

// TestSpellings checks that the lexer reads each spelling of an operator as
// the operator's token, so that the reference writes each operator as a
// source does, and that the reference documents each binary operator that
// the parser reads.
func TestSpellings(t *testing.T) {
	for kind, words := range spellings {
		for _, w := range words {
			l := &lexer{src: w, ctx: ContextScript}
			if tok := l.next(); tok.kind != kind {
				t.Errorf("the lexer reads %q as a token of kind %d, and the reference as one of kind %d", w, tok.kind, kind)
			}
		}
	}
	for _, level := range levels {
		for kind, op := range level {
			if op == "" {
				continue
			}
			if len(spellings[tokenKind(kind)]) == 0 {
				t.Errorf("the reference has no spelling of %s", op)
			}
			if operatorDocs[op] == "" {
				t.Errorf("the reference says nothing of %s", op)
			}
		}
	}
}

// ebnfRE is the grammar's block of §5.8.2 of the PRD.
var ebnfRE = regexp.MustCompile("(?s)#### 5\\.8\\.2 Grammar[^\n]*\n.*?```ebnf\n(.*?)```")

// TestGrammarPRD checks that Grammar, which the reference shows, is the
// grammar of the PRD's §5.8.2, so that the specification, the reference,
// and this package agree.
//
// Verifies: FR-PUB-06/AC1
func TestGrammarPRD(t *testing.T) {
	b, err := os.ReadFile(filepath.Join(repositoryRoot, "docs", "PRD.md"))
	if err != nil {
		t.Fatal(err)
	}
	m := ebnfRE.FindSubmatch([]byte(strings.ReplaceAll(string(b), "\r\n", "\n")))
	if m == nil {
		t.Fatal("the PRD has no grammar in §5.8.2")
	}
	if got := string(m[1]); got != Grammar {
		t.Errorf("the grammar of the PRD's §5.8.2 is not Grammar:\n%s\nwant:\n%s", got, Grammar)
	}
}
