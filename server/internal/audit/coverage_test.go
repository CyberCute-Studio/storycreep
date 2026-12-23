package audit

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// internalDir is server/internal, whose code records the events, and whose
// tests check that it does.
var internalDir = ".."

// listedEvents are the events that FR-TEN-07 lists, as the PRD names them,
// each with the actions that record it.
var listedEvents = map[string][]Action{
	"login success/failure":           {ActionLogin},
	"session revoke":                  {ActionSessionRevoke},
	"token create/revoke/use-denied":  {ActionTokenCreate, ActionTokenRevoke, ActionTokenUseDenied},
	"playtest link create/revoke":     {ActionPlaytestLinkCreate, ActionPlaytestLinkRevoke},
	"membership and role change":      {ActionMembershipCreate, ActionMembershipRoleChange, ActionMembershipRemove},
	"invite lifecycle":                {ActionInviteCreate, ActionInviteResend, ActionInviteRevoke, ActionInviteAccept},
	"project/workspace create/delete": {ActionProjectCreate, ActionProjectDelete, ActionWorkspaceCreate, ActionWorkspaceDelete},
	"snapshot publish":                {ActionSnapshotPublish},
	"export":                          {ActionProjectExport, ActionWorkspaceExport, ActionPersonalDataExport},
	"import":                          {ActionProjectImport},
	"data deletion": {ActionAccountDelete, ActionAccountPurge, ActionWorkspacePurge, ActionProjectPurge,
		ActionAuditRetention},
}

// verifiesAC2 matches the line of a test's documentation that says that the
// test verifies FR-TEN-07 AC2.
var verifiesAC2 = regexp.MustCompile(`(?m)^Verifies:.*\bFR-TEN-07/AC2\b`)

// actionConstants returns the constants of the actions, by their names, as
// events.go declares them.
func actionConstants(t *testing.T) map[string]Action {
	t.Helper()
	f, err := parser.ParseFile(token.NewFileSet(), "events.go", nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]Action{}
	ast.Inspect(f, func(n ast.Node) bool {
		spec, ok := n.(*ast.ValueSpec)
		if !ok || len(spec.Names) != 1 || len(spec.Values) != 1 {
			return true
		}
		if lit, ok := spec.Values[0].(*ast.BasicLit); ok && lit.Kind == token.STRING {
			if s, err := strconv.Unquote(lit.Value); err == nil {
				out[spec.Names[0].Name] = Action(s)
			}
		}
		return true
	})
	return out
}

// mentions returns the actions that the node n names: by their constants,
// as audit.ActionLogin, or ActionLogin in package audit itself, or, but
// with records set, in a string, as an entry's action alone, a word of a
// description of it, as "token.create success", or a value of SQL, as
// "WHERE action = 'token.create'". With records set, which the server's
// code is read with, it returns the actions that n may record: those named
// by their constants, but as the key of an element of a composite literal,
// as of personaldata's map of every action's labels, and none of a string,
// which in the server's code names a capability, as "workspace.delete", or
// reads the log, as SQL that selects an action.
func mentions(n ast.Node, constants map[string]Action, own, records bool) []Action {
	var out []Action
	ast.Inspect(n, func(n ast.Node) bool {
		switch n := n.(type) {
		case *ast.KeyValueExpr:
			if records {
				out = append(out, mentions(n.Value, constants, own, records)...)
				return false
			}
		case *ast.SelectorExpr:
			if x, ok := n.X.(*ast.Ident); ok && x.Name == "audit" {
				if a, ok := constants[n.Sel.Name]; ok {
					out = append(out, a)
				}
			}
		case *ast.Ident:
			if a, ok := constants[n.Name]; ok && own {
				out = append(out, a)
			}
		case *ast.BasicLit:
			if records || n.Kind != token.STRING {
				break
			}
			s, err := strconv.Unquote(n.Value)
			if err != nil {
				break
			}
			for _, a := range constants {
				if s == string(a) || strings.HasPrefix(s, string(a)+" ") || strings.HasSuffix(s, " "+string(a)) ||
					strings.Contains(s, " "+string(a)+" ") || strings.Contains(s, "'"+string(a)+"'") {
					out = append(out, a)
				}
			}
		}
		return true
	})
	return out
}

// TestEveryEventIsTested checks FR-TEN-07 AC2 over every registered action:
// that the server's code records each, naming its constant outside its
// declaration, but as the key of a composite literal, which tables of every
// action are (mentions), and that a test that says it verifies FR-TEN-07
// AC2 names it, as the action that it reads from the audit log, or by its
// constant. It also checks that each event that FR-TEN-07 lists is an
// action of the registry (listedEvents), as the PRD's list reads, so that an
// event added to the list fails here until it is recorded. The test of each
// action is an integration test of the server: every test that names an
// action reads the audit log of a real database, as dbtest gives. The check
// reads names, not what the code does with them: a constant that the
// server's code compares an action with, rather than records, counts as
// recording it.
//
// Verifies: FR-TEN-07/AC2
func TestEveryEventIsTested(t *testing.T) {
	t.Parallel()
	constants := actionConstants(t)
	written, tested := map[Action][]string{}, map[Action][]string{}
	err := filepath.WalkDir(internalDir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if d.Name() == "testdata" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") {
			return nil
		}
		fset := token.NewFileSet()
		f, err := parser.ParseFile(fset, path, nil, parser.ParseComments)
		if err != nil {
			return err
		}
		own := f.Name.Name == "audit" && filepath.Base(filepath.Dir(path)) == "audit"
		if !strings.HasSuffix(path, "_test.go") {
			if own && filepath.Base(path) == "events.go" {
				return nil
			}
			for _, a := range mentions(f, constants, own, true) {
				written[a] = append(written[a], path)
			}
			return nil
		}
		for _, decl := range f.Decls {
			fd, ok := decl.(*ast.FuncDecl)
			if !ok || fd.Body == nil || !strings.HasPrefix(fd.Name.Name, "Test") || fd.Doc == nil ||
				!verifiesAC2.MatchString(fd.Doc.Text()) {
				continue
			}
			for _, a := range mentions(fd.Body, constants, own, false) {
				tested[a] = append(tested[a], path+": "+fd.Name.Name)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	checked := 0
	for _, a := range Actions() {
		if strings.HasPrefix(string(a), "test.") {
			// The registry's own tests add these.
			continue
		}
		checked++
		if len(written[a]) == 0 {
			t.Errorf("%s is registered, and no code of the server records it", a)
		}
		if len(tested[a]) == 0 {
			t.Errorf("%s is registered, and no test that verifies FR-TEN-07/AC2 names it", a)
		}
	}
	if checked < 45 {
		t.Errorf("the test checked %d actions", checked)
	}

	prd, err := os.ReadFile(filepath.Join(internalDir, "..", "..", "docs", "PRD.md"))
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`(?m)^#### FR-TEN-07 .*\n.*\n- \*\*Requirement:\*\* [^:]*: ([^.]*)\.`).FindSubmatch(prd)
	if m == nil {
		t.Fatal("the PRD has no list of the events of FR-TEN-07")
	}
	var listed []string
	for item := range strings.SplitSeq(string(m[1]), ", ") {
		listed = append(listed, item)
		actions, ok := listedEvents[item]
		if !ok {
			t.Errorf("FR-TEN-07 lists %q, which listedEvents does not map to the actions that record it", item)
		}
		for _, a := range actions {
			if !slices.Contains(Actions(), a) {
				t.Errorf("%q is recorded as %s, which is not registered", item, a)
			}
		}
	}
	for item := range listedEvents {
		if !slices.Contains(listed, item) {
			t.Errorf("listedEvents maps %q, which FR-TEN-07 does not list", item)
		}
	}
}
