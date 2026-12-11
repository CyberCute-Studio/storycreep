package entitlements

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"maps"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
)

// The packages that the check of the enforcement sites reads, by their
// directories under the server module, and the module's path, under which a
// file imports them.
const (
	modulePath      = "github.com/CyberCute-Studio/storycreep/server"
	entitlementsDir = "internal/entitlements"
	commandsDir     = "internal/commands"
)

// enforcing is a function that enforces a limit (FR-ENT-01 AC1), as
// "internal/project.(*Service).checkProjectsLimit": the directory of its
// package under the module, its receiver's type, if it has one, and its name.
// A test is named as "internal/httpserver.TestProjectsLimit".
type enforcing struct {
	// site is the one function that enforces the limit, which every change
	// that adds to the limit, but for a command's, goes through.
	site string
	// tests are the tests that reach the limit through site, each of which
	// asserts that it is reached and that the error names the limit and the
	// workspace's usage of it.
	tests []string
	// pipelineTests are the tests that reach the limit through the command
	// pipeline, which checks the limits that a type of command declares
	// (commands.Spec.Limits), for a limit that commands declare. Plan note
	// N32 reads the pipeline's check as a site of its own for projects, which
	// unarchiving and restoring a project declare, as they make it count
	// again. A limit without them is one that no command may declare.
	pipelineTests []string
}

// limitRead is a call of the entitlements that reads a limit without
// enforcing it, as the usage endpoint does: method, Limit or Usage, called in
// the function fn, for the reason that reason gives. Its limit is a constant
// of package entitlements, or a variable that a LimitKey.Checked around the
// call guards, so that it is never an inert limit. Check enforces, so no
// read calls it.
type limitRead struct {
	fn, method, reason string
}

// siteTable is where the server enforces and reads each limit of the plan
// file that it checks.
type siteTable struct {
	// pipeline is the command pipeline's function that checks the limits that
	// a batch's commands declare, with a key that is a variable, whose values
	// are the keys of the commands.Limit literals of the server's code.
	pipeline string
	sites    map[LimitKey]enforcing
	reads    []limitRead
}

// enforcementSites is where the server enforces and reads each limit of the
// plan file that it checks, which TestEnforcementSites holds the code to: one
// function for each limit, and for projects the pipeline's check too, as
// plan note N32 reads FR-ENT-01 AC1 for it, each with the tests that reach the
// limit through it. A new limit in the plan file fails the check until it
// has its row, and a new call of Check or Limit until it is one of these.
var enforcementSites = siteTable{
	pipeline: "internal/commands.(*Pipeline).checkLimits",
	sites: map[LimitKey]enforcing{
		// Adding a membership (addMembership: an invitation's acceptance, the
		// operator's grant-role), and registering with a link invitation,
		// before and in the transaction that adds the account (package
		// invite).
		Members: {site: "internal/workspace.(*Service).CheckRoom", tests: []string{
			"internal/workspace.TestMembersLimit",
			"internal/workspace.TestMembersLimitTakesTurns",
			"internal/httpserver.TestMembersLimitThroughInvitations",
			"internal/httpserver.TestMembersLimitLinkRegistration",
			"internal/httpserver.TestMembersLimitLinkRegistrationRace",
			"internal/cli.TestGrantRoleMembersLimit",
		}},
		// Creating a project (create), an import's and a copy's project
		// (FinishImported, last in their transactions, plan note N91), and
		// their checks before an upload is taken or a copy is made
		// (CheckCreate, CheckDuplicate, N92); and in the pipeline, unarchiving
		// and restoring a project, which make it count again (N32).
		Projects: {site: "internal/project.(*Service).checkProjectsLimit", tests: []string{
			"internal/httpserver.TestProjectsLimit",
			"internal/httpserver.TestImportAtProjectsLimit",
			"internal/httpserver.TestDuplicateProjectRefusals",
		}, pipelineTests: []string{
			"internal/httpserver.TestProjectsLimit",
		}},
		// An upload's blob, and an imported asset's, that is new to the
		// workspace (checkStorage), and an import's files before they are
		// stored (StoreImported).
		StorageBytes: {site: "internal/asset.(*Service).checkStorageLimit", tests: []string{
			"internal/httpserver.TestStorageLimit",
			"internal/httpserver.TestImportAtStorageLimit",
		}},
	},
	reads: []limitRead{{
		fn:     "internal/workspace.(*Service).Usage",
		method: "Limit",
		reason: "the usage that the workspace's settings and the invitation dialog show (FR-ENT-02 AC2, FR-ENT-03) " +
			"reads the quota of each limit that the server checks, beside the workspace's usage of it, and changes " +
			"nothing, so it enforces nothing",
	}},
}

// TestEnforcementSites checks, over every Go file of the server but the
// tests, that each limit of the plan file that the server checks has exactly
// one enforcement site, and the command pipeline for a limit that commands
// declare, as plan note N32 reads FR-ENT-01 AC1 for projects; that each site
// has tests that reach the limit through it and carry FR-ENT-01/AC1; and that
// nothing passes an inert limit, snapshot_retention, to Check or Limit, nor
// names it but in a comment (analyseSites, siteAnalysis.check). The limits are
// read from the plan file through its loader, so a new one fails the check
// until enforcementSites gives it its site. TestEnforcementSitesCatches shows
// what the check refuses.
//
// Verifies: FR-ENT-01/AC1
func TestEnforcementSites(t *testing.T) {
	a := analyseSites(os.DirFS(filepath.Join("..", "..")), Default())
	// A walk that missed the server's code would pass without a word.
	if a.files < 100 || len(a.calls) == 0 || len(a.declared) == 0 {
		t.Fatalf("the walk read %d Go files, and found %d calls of the entitlements and %d limits that commands "+
			"declare; want the server's code", a.files, len(a.calls), len(a.declared))
	}
	for _, p := range a.check(enforcementSites) {
		t.Error(p)
	}
}

// fakeServer is a server module in miniature, whose code calls the
// entitlements as the server's does, for TestEnforcementSitesCatches: a site
// of each limit, the pipeline's, a command that declares projects, and a read
// of the usage, through a field, a parameter, a renamed import, and a
// variable that LimitKey.Checked guards.
var fakeServer = map[string]string{
	"internal/entitlements/entitlements.go": `package entitlements

type LimitKey string

const (
	Members      LimitKey = "members"
	Projects     LimitKey = "projects"
	StorageBytes LimitKey = "storage_bytes"
)

type Service struct{}

func New() *Service { return &Service{} }

func (s *Service) Check(ctx, tx any, workspaceID int, key LimitKey, adding int64) error { return nil }

func (s *Service) Limit(ctx, tx any, workspaceID int, key LimitKey) (int64, error) { return 0, nil }

func (k LimitKey) Checked() bool { return k != "" }
`,
	"internal/commands/commands.go": `package commands

import "github.com/CyberCute-Studio/storycreep/server/internal/entitlements"

type Limit[P any] struct{ Key entitlements.LimitKey }

type Pipeline struct{ ent *entitlements.Service }

func (p *Pipeline) checkLimits(keys []entitlements.LimitKey) error {
	for _, key := range keys {
		if err := p.ent.Check(nil, nil, 0, key, 1); err != nil {
			return err
		}
	}
	return nil
}
`,
	"internal/project/project.go": `package project

import (
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/entitlements"
)

type Service struct{ ent *entitlements.Service }

var unarchive = []commands.Limit[struct{}]{{Key: entitlements.Projects}}

func (s *Service) checkProjectsLimit() error {
	return s.ent.Check(nil, nil, 0, entitlements.Projects, 1)
}
`,
	"internal/workspace/workspace.go": `package workspace

import "github.com/CyberCute-Studio/storycreep/server/internal/entitlements"

type Service struct{ ent *entitlements.Service }

func (s *Service) CheckRoom() error {
	return s.ent.Check(nil, nil, 0, entitlements.Members, 1)
}

func (s *Service) Usage(keys []string) error {
	for _, key := range keys {
		if l := entitlements.LimitKey(key); l.Checked() {
			if _, err := s.ent.Limit(nil, nil, 0, l); err != nil {
				return err
			}
		}
	}
	return nil
}
`,
	"internal/asset/asset.go": `package asset

import ent "github.com/CyberCute-Studio/storycreep/server/internal/entitlements"

func checkStorageLimit(e *ent.Service, adding int64) error {
	return e.Check(nil, nil, 0, ent.StorageBytes, adding)
}
`,
	"internal/httpserver/limits_test.go": `package httpserver

import "testing"

// Verifies: FR-ENT-01/AC1
func TestMembers(t *testing.T) {}

// Verifies: FR-ENT-02/AC1, FR-ENT-01/AC1
func TestProjects(t *testing.T) {}

// Verifies: FR-ENT-01/AC1
func TestStorage(t *testing.T) {}
`,
}

// fakeSites is the table of the enforcement sites of fakeServer.
func fakeSites() siteTable {
	return siteTable{
		pipeline: "internal/commands.(*Pipeline).checkLimits",
		sites: map[LimitKey]enforcing{
			Members: {site: "internal/workspace.(*Service).CheckRoom", tests: []string{"internal/httpserver.TestMembers"}},
			Projects: {site: "internal/project.(*Service).checkProjectsLimit",
				tests:         []string{"internal/httpserver.TestProjects"},
				pipelineTests: []string{"internal/httpserver.TestProjects"}},
			StorageBytes: {site: "internal/asset.checkStorageLimit", tests: []string{"internal/httpserver.TestStorage"}},
		},
		reads: []limitRead{{fn: "internal/workspace.(*Service).Usage", method: "Limit", reason: "it shows the quota"}},
	}
}

// TestEnforcementSitesCatches checks that the check of the enforcement sites
// passes fakeServer with its table, and refuses each change of it that would
// break FR-ENT-01 AC1, or that it could not follow, with a problem that says
// what is wrong: a second site of a limit, a command that declares a limit
// whose row does not have the pipeline, a limit that is not a constant, a
// variable outside the pipeline and the reads, the inert limit in any form,
// the Service taken as a value, embedded, or called through another type, a
// read or a site that the table lists and the code does not make, a limit of
// the plan file without a row, and a test that does not exist or does not
// carry FR-ENT-01/AC1.
func TestEnforcementSitesCatches(t *testing.T) {
	inertConst := strings.Replace(fakeServer["internal/entitlements/entitlements.go"],
		`StorageBytes LimitKey = "storage_bytes"`,
		`StorageBytes LimitKey = "storage_bytes"
	SnapshotRetention LimitKey = "snapshot_retention"`, 1)
	// projectFile is a file of package project that holds code.
	projectFile := func(code string) map[string]string {
		return map[string]string{"internal/project/more.go": `package project

import (
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/entitlements"
)

var _ commands.Limit[int]

` + code}
	}
	tests := []struct {
		name  string
		files map[string]string
		table func(*siteTable)
		plans *PlanFile
		// want are what one problem says, each of them.
		want []string
	}{
		{name: "the fake server as it is"},
		{name: "a second site", files: map[string]string{"internal/asset/imported.go": `package asset

import "github.com/CyberCute-Studio/storycreep/server/internal/entitlements"

func storeImported(svc *entitlements.Service) error {
	return svc.Check(nil, nil, 0, entitlements.StorageBytes, 2)
}
`}, want: []string{"storage_bytes is enforced in internal/asset.checkStorageLimit (internal/asset/asset.go:6:9) and " +
			"internal/asset.storeImported (internal/asset/imported.go:6:9); want internal/asset.checkStorageLimit"}},
		{name: "a second site in a function of a package", files: projectFile(`func check(s *Service) error {
	return entitlements.New().Check(nil, nil, 0, entitlements.Projects, 1)
}`), want: []string{"projects is enforced in", "internal/project.check (internal/project/more.go"}},
		{name: "a command that declares a limit whose row lacks the pipeline",
			files: projectFile(`var restore = commands.Limit[int]{Key: entitlements.Members}`),
			want: []string{"members is enforced in internal/commands.(*Pipeline).checkLimits (", "want " +
				"internal/workspace.(*Service).CheckRoom, as the table"}},
		{name: "a row with the pipeline when no command declares its limit",
			files: map[string]string{"internal/project/project.go": strings.Replace(
				fakeServer["internal/project/project.go"], "{{Key: entitlements.Projects}}", "{}", 1)},
			want: []string{"projects is enforced in internal/project.(*Service).checkProjectsLimit (",
				"want internal/project.(*Service).checkProjectsLimit and internal/commands.(*Pipeline).checkLimits"}},
		{name: "a limit that is not a constant", files: projectFile(`func (s *Service) more() error {
	return s.ent.Check(nil, nil, 0, entitlements.LimitKey("projects"), 1)
}`), want: []string{"passes Check the limit entitlements.LimitKey(…), which is neither a constant"}},
		{name: "a variable outside the pipeline", files: projectFile(`func (s *Service) more(k entitlements.LimitKey) error {
	return s.ent.Check(nil, nil, 0, k, 1)
}`), want: []string{"internal/project.(*Service).more passes Check the variable k as its limit"}},
		{name: "a read's variable that Checked does not guard", files: map[string]string{
			"internal/workspace/workspace.go": strings.Replace(fakeServer["internal/workspace/workspace.go"],
				"l.Checked()", "!l.Checked()", 1)},
			want: []string{"internal/workspace.(*Service).Usage passes Limit the variable l as its limit"}},
		{name: "a command that declares a limit that is not a constant",
			files: projectFile(`var restore = commands.Limit[int]{Key: "projects"}`),
			want:  []string{`a command declares the limit "projects", which is not a constant of package entitlements`}},
		{name: "a command that declares no limit", files: projectFile(`var restore = []commands.Limit[int]{{}}`),
			want: []string{"a commands.Limit declares no limit"}},
		{name: "the inert limit as a string", files: projectFile(`func (s *Service) more() {
	s.ent.Limit(nil, nil, 0, "snapshot_retention")
}`), want: []string{"internal/project/more.go:11:27: a string names snapshot_retention, which is inert until " +
			"FR-SNAP-06"}},
		{name: "the inert limit as a constant", files: map[string]string{
			"internal/entitlements/entitlements.go": inertConst,
			"internal/project/more.go": projectFile(`func (s *Service) more() error {
	return s.ent.Check(nil, nil, 0, entitlements.SnapshotRetention, 1)
}`)["internal/project/more.go"]},
			want: []string{"internal/project.(*Service).more passes Check the inert limit snapshot_retention, which " +
				"nothing may check until FR-SNAP-06"}},
		{name: "the inert limit's constant, named", files: map[string]string{
			"internal/entitlements/entitlements.go": inertConst},
			want: []string{"internal/entitlements/entitlements.go:9:2: SnapshotRetention names snapshot_retention"}},
		{name: "the inert limit, declared by a command", files: map[string]string{
			"internal/entitlements/entitlements.go": inertConst,
			"internal/project/more.go": projectFile(
				`var restore = commands.Limit[int]{Key: entitlements.SnapshotRetention}`)["internal/project/more.go"]},
			want: []string{"a command declares the inert limit snapshot_retention"}},
		{name: "a method value", files: projectFile(`func (s *Service) more() any {
	return s.ent.Check
}`), want: []string{"internal/project.(*Service).more takes Check of the entitlements as a value"}},
		{name: "an embedded Service", files: projectFile(`type wrapper struct{ *entitlements.Service }`),
			want: []string{"embeds the entitlements' Service"}},
		{name: "a call through another type", files: projectFile(`type limiter interface {
	Check(ctx, tx any, workspaceID int, key entitlements.LimitKey, adding int64) error
}

func more(l limiter) error {
	return l.Check(nil, nil, 0, entitlements.Projects, 1)
}`), want: []string{"internal/project.more passes a limit to Check, which the check of the enforcement sites does " +
			"not know"}},
		{name: "a call with other arguments", files: projectFile(`func (s *Service) more() error {
	return s.ent.Check(nil, nil, entitlements.Projects, 1)
}`), want: []string{"calls Check of the entitlements with 4 arguments, of its 5"}},
		{name: "a read that the table does not list", table: func(st *siteTable) { st.reads = nil },
			want: []string{"internal/workspace.(*Service).Usage passes Limit the variable l as its limit"}},
		{name: "a read that the code does not make", table: func(st *siteTable) {
			st.reads = append(st.reads, limitRead{fn: "internal/workspace.(*Service).Gone", method: "Limit",
				reason: "gone"})
		}, want: []string{"lists internal/workspace.(*Service).Gone's call of Limit as a read, which the code does " +
			"not make"}},
		{name: "a read of Check", table: func(st *siteTable) {
			st.reads = append(st.reads, limitRead{fn: "internal/workspace.(*Service).CheckRoom", method: "Check",
				reason: "it reads"})
		}, want: []string{"lists internal/workspace.(*Service).CheckRoom's call of Check as a read, which enforces"}},
		{name: "a site that the code does not have", table: func(st *siteTable) {
			st.sites[StorageBytes] = enforcing{site: "internal/asset.(*Service).checkStorage",
				tests: []string{"internal/httpserver.TestStorage"}}
		}, want: []string{"storage_bytes is enforced in internal/asset.checkStorageLimit (",
			"want internal/asset.(*Service).checkStorage"}},
		{name: "a site without a test", table: func(st *siteTable) {
			st.sites[Members] = enforcing{site: "internal/workspace.(*Service).CheckRoom"}
		}, want: []string{"members: the site internal/workspace.(*Service).CheckRoom has no test"}},
		{name: "a limit of the plan file without a row", plans: &PlanFile{
			limits: append(Default().Limits(), Limit{Key: "boards"})},
			want: []string{"the plan file's limit boards has no row in the table of the enforcement sites"}},
		{name: "a row of a limit that the plan file does not have", table: func(st *siteTable) {
			st.sites["boards"] = enforcing{site: "internal/board.check"}
		}, want: []string{"has a row of boards, which is no limit of the plan file"}},
		{name: "a test that does not exist", table: func(st *siteTable) {
			st.sites[Members] = enforcing{site: "internal/workspace.(*Service).CheckRoom",
				tests: []string{"internal/httpserver.TestGone"}}
		}, want: []string{"names the test internal/httpserver.TestGone, which does not exist"}},
		{name: "tests of a directory that cannot be read", table: func(st *siteTable) {
			st.sites[Members] = enforcing{site: "internal/workspace.(*Service).CheckRoom",
				tests: []string{"internal/gone.TestMembers", "internal/gone.TestMore"}}
		}, want: []string{"read the tests of internal/gone, for internal/gone.TestMore"}},
		{name: "a test without the criterion", files: map[string]string{
			"internal/httpserver/limits_test.go": strings.Replace(fakeServer["internal/httpserver/limits_test.go"],
				"// Verifies: FR-ENT-02/AC1, FR-ENT-01/AC1", "// Verifies: FR-ENT-02/AC1, FR-ENT-01/AC10", 1)},
			want: []string{"internal/httpserver.TestProjects reaches a limit at its site", "does not name FR-ENT-01/AC1"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fsys := fstest.MapFS{}
			for name, src := range fakeServer {
				fsys[name] = &fstest.MapFile{Data: []byte(src)}
			}
			for name, src := range tt.files {
				fsys[name] = &fstest.MapFile{Data: []byte(src)}
			}
			table := fakeSites()
			if tt.table != nil {
				tt.table(&table)
			}
			plans := tt.plans
			if plans == nil {
				plans = Default()
			}
			problems := analyseSites(fsys, plans).check(table)
			if tt.want == nil {
				if len(problems) > 0 {
					t.Errorf("problems:\n%s", strings.Join(problems, "\n"))
				}
				return
			}
			if !slices.ContainsFunc(problems, func(p string) bool {
				return !slices.ContainsFunc(tt.want, func(w string) bool { return !strings.Contains(p, w) })
			}) {
				t.Errorf("no problem says %q; the problems:\n%s", tt.want, strings.Join(problems, "\n"))
			}
		})
	}
}

// apiFunc is a function of package entitlements, or a method of its Service,
// that takes a limit: whether it is a method, how many parameters it has,
// which of them is the limit, and whether it enforces the limit, as Check
// does, rather than reading it.
type apiFunc struct {
	method      bool
	arity, key  int
	enforcement bool
}

// limitCall is a call of the entitlements that takes a limit: where it is, in
// which function, which method or function it calls, and its limit, which is
// keys, the constants that it names, or the variable variable, which guarded
// says a LimitKey.Checked around the call guards.
type limitCall struct {
	pos, fn, method string
	keys            []LimitKey
	variable        string
	guarded         bool
}

// declaredLimit is a limit that a type of command declares, with a
// commands.Limit literal.
type declaredLimit struct {
	pos string
	key LimitKey
}

// sourceFile is a Go file of the server, but a test, and the directory of its
// package under the module.
type sourceFile struct {
	dir  string
	file *ast.File
}

// siteAnalysis is what analyseSites finds in the server's code: the calls of
// the entitlements that take a limit, the limits that commands declare, and
// the problems that it could tell from the code alone.
type siteAnalysis struct {
	fsys  fs.FS
	fset  *token.FileSet
	plans *PlanFile
	files int
	// api is the functions and methods of package entitlements that take a
	// limit, by their names: the Service's, which read the workspace's plan
	// and the instance's caps, and the package's own. A Plan's or a
	// PlanFile's read the plan file as data, which is not enforcement
	// (FR-ENT-01 AC1).
	api map[string]apiFunc
	// consts are the constants of package entitlements of type LimitKey, by
	// their names.
	consts map[string]LimitKey
	// holders are the names of the fields, parameters, and variables that
	// hold a *entitlements.Service, through which the code calls it.
	holders  map[string]bool
	calls    []limitCall
	declared []declaredLimit
	problems []string
}

// analyseSites reads the Go files of fsys, a tree of the server module, but
// its tests, its testdata, and its hidden directories, for siteAnalysis.check,
// against the limits of plans. It reads them as syntax, not types, so it
// finds a call of the entitlements through a field, a parameter, or a
// variable declared as a *entitlements.Service, or through
// entitlements.New's result, and fails on a method value of one, an
// embedded one, and a call of a method of the same name through anything
// else that passes a constant of the limits, or a conversion to LimitKey, so
// that such a call is refused rather than missed. Such a call, as through an
// interface or a getter of the Service, that passes its limit in a variable
// is missed: the syntax cannot tell it from a call of another type's method
// of the same name.
func analyseSites(fsys fs.FS, plans *PlanFile) *siteAnalysis {
	a := &siteAnalysis{fsys: fsys, fset: token.NewFileSet(), plans: plans, api: map[string]apiFunc{},
		consts: map[string]LimitKey{}, holders: map[string]bool{}}
	var files []sourceFile
	err := fs.WalkDir(fsys, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() && p != "." && (d.Name() == "testdata" || strings.HasPrefix(d.Name(), ".")) {
			return fs.SkipDir
		}
		if d.IsDir() || !strings.HasSuffix(p, ".go") || strings.HasSuffix(p, "_test.go") {
			return nil
		}
		src, err := fs.ReadFile(fsys, p)
		if err != nil {
			return err
		}
		// Without its comments, which may name anything.
		f, err := parser.ParseFile(a.fset, p, src, parser.SkipObjectResolution)
		if err != nil {
			return err
		}
		a.files++
		files = append(files, sourceFile{dir: path.Dir(p), file: f})
		return nil
	})
	if err != nil {
		a.problem("the walk of the server's code failed: %v", err)
		return a
	}
	for _, f := range files {
		a.inert(f)
		if f.dir == entitlementsDir {
			a.readAPI(f.file)
		} else {
			a.readHolders(f.file)
		}
	}
	if len(a.api) == 0 || len(a.consts) == 0 {
		a.problem("found %d functions of package entitlements that take a limit, and %d constants of the limits, in "+
			"%s; want its code", len(a.api), len(a.consts), entitlementsDir)
	}
	for _, f := range files {
		if f.dir != entitlementsDir {
			a.readCalls(f)
		}
	}
	return a
}

func (a *siteAnalysis) problem(format string, args ...any) {
	a.problems = append(a.problems, fmt.Sprintf(format, args...))
}

func (a *siteAnalysis) pos(p token.Pos) string {
	return a.fset.Position(p).String()
}

// inertKeys returns the limits of the plan file that are inert, with the
// requirements that they wait for.
func (a *siteAnalysis) inertKeys() map[LimitKey]string {
	inert := map[LimitKey]string{}
	for _, l := range a.plans.Limits() {
		if l.InertUntil != "" {
			inert[l.Key] = l.InertUntil
		}
	}
	return inert
}

// activeKeys returns the limits of the plan file that the server checks.
func (a *siteAnalysis) activeKeys() []LimitKey {
	var active []LimitKey
	for _, l := range a.plans.Limits() {
		if l.InertUntil == "" {
			active = append(active, l.Key)
		}
	}
	return active
}

// inert reports each string and each identifier of f that names an inert
// limit, as "snapshot_retention" or SnapshotRetention would: no code names
// one until the requirement that enforces it lands (FR-ENT-01 AC1, plan note
// N9). Comments may, and the plan file holds it as data.
func (a *siteAnalysis) inert(f sourceFile) {
	inert := a.inertKeys()
	squash := func(s string) string { return strings.ToLower(strings.ReplaceAll(s, "_", "")) }
	ast.Inspect(f.file, func(n ast.Node) bool {
		var text, what string
		switch n := n.(type) {
		case *ast.BasicLit:
			if n.Kind != token.STRING {
				return true
			}
			text, _ = strconv.Unquote(n.Value)
			what = "a string"
		case *ast.Ident:
			text, what = squash(n.Name), n.Name
		default:
			return true
		}
		for key, until := range inert {
			if strings.Contains(text, string(key)) || strings.Contains(text, squash(string(key))) {
				a.problem("%s: %s names %s, which is inert until %s, so no code names it", a.pos(n.Pos()), what,
					key, until)
			}
		}
		return true
	})
}

// readAPI reads, from a file of package entitlements, its constants of type
// LimitKey, and its exported functions and Service's exported methods that
// take a LimitKey, which are what enforces or reads a limit.
func (a *siteAnalysis) readAPI(f *ast.File) {
	for _, decl := range f.Decls {
		switch d := decl.(type) {
		case *ast.GenDecl:
			if d.Tok != token.CONST {
				continue
			}
			for _, spec := range d.Specs {
				v := spec.(*ast.ValueSpec)
				if id, ok := v.Type.(*ast.Ident); !ok || id.Name != "LimitKey" {
					continue
				}
				for i, name := range v.Names {
					if i >= len(v.Values) {
						continue
					}
					if lit, ok := v.Values[i].(*ast.BasicLit); ok && lit.Kind == token.STRING {
						s, _ := strconv.Unquote(lit.Value)
						a.consts[name.Name] = LimitKey(s)
					}
				}
			}
		case *ast.FuncDecl:
			if !d.Name.IsExported() {
				continue
			}
			if d.Recv != nil {
				t := d.Recv.List[0].Type
				if s, ok := t.(*ast.StarExpr); ok {
					t = s.X
				}
				if id, ok := t.(*ast.Ident); !ok || id.Name != "Service" {
					continue
				}
			}
			n, key := 0, -1
			for _, field := range d.Type.Params.List {
				if id, ok := field.Type.(*ast.Ident); ok && id.Name == "LimitKey" {
					key = n
				}
				n += max(len(field.Names), 1)
			}
			if key >= 0 {
				a.api[d.Name.Name] = apiFunc{method: d.Recv != nil, arity: n, key: key,
					enforcement: d.Name.Name == "Check"}
			}
		}
	}
}

// importName returns the name under which f imports the package of the
// module's directory dir, or "" if it does not.
func importName(f *ast.File, dir string) string {
	for _, spec := range f.Imports {
		if p, _ := strconv.Unquote(spec.Path.Value); p == modulePath+"/"+dir {
			if spec.Name != nil {
				return spec.Name.Name
			}
			return path.Base(dir)
		}
	}
	return ""
}

// isQualified reports whether e is pkg.name, a name of the package that the
// file imports as pkg, as entitlements.Service is.
func isQualified(e ast.Expr, pkg, name string) bool {
	sel, ok := e.(*ast.SelectorExpr)
	if !ok || pkg == "" {
		return false
	}
	id, ok := sel.X.(*ast.Ident)
	return ok && id.Name == pkg && sel.Sel.Name == name
}

// isService reports whether t is *entitlements.Service or
// entitlements.Service, with ent the file's name of package entitlements.
func isService(t ast.Expr, ent string) bool {
	if s, ok := t.(*ast.StarExpr); ok {
		t = s.X
	}
	return isQualified(t, ent, "Service")
}

// isNew reports whether e calls entitlements.New, whose result is a
// *entitlements.Service.
func isNew(e ast.Expr, ent string) bool {
	call, ok := ast.Unparen(e).(*ast.CallExpr)
	return ok && isQualified(ast.Unparen(call.Fun), ent, "New")
}

// readHolders adds the names of f's fields, parameters, results, and
// variables of type *entitlements.Service, or assigned entitlements.New's
// result, to the holders, and reports an embedded one, whose methods a
// selector of the struct calls, which the check cannot follow.
func (a *siteAnalysis) readHolders(f *ast.File) {
	ent := importName(f, entitlementsDir)
	if ent == "" {
		return
	}
	ast.Inspect(f, func(n ast.Node) bool {
		switch n := n.(type) {
		case *ast.Field:
			if !isService(n.Type, ent) {
				break
			}
			if len(n.Names) == 0 {
				a.problem("%s: embeds the entitlements' Service, whose methods the check of the enforcement sites "+
					"cannot follow through the struct; name the field", a.pos(n.Pos()))
			}
			for _, name := range n.Names {
				a.holders[name.Name] = true
			}
		case *ast.ValueSpec:
			for i, name := range n.Names {
				if isService(n.Type, ent) || i < len(n.Values) && isNew(n.Values[i], ent) {
					a.holders[name.Name] = true
				}
			}
		case *ast.AssignStmt:
			if len(n.Lhs) != len(n.Rhs) {
				break
			}
			for i, rhs := range n.Rhs {
				if id, ok := n.Lhs[i].(*ast.Ident); ok && isNew(rhs, ent) {
					a.holders[id.Name] = true
				}
			}
		}
		return true
	})
}

// funcName names the function of decl as the table does, as
// "internal/project.(*Service).checkProjectsLimit", or the package's
// declarations outside any function as "internal/project.(package level)".
func funcName(dir string, decl ast.Decl) string {
	f, ok := decl.(*ast.FuncDecl)
	if !ok {
		return dir + ".(package level)"
	}
	if f.Recv == nil || len(f.Recv.List) == 0 {
		return dir + "." + f.Name.Name
	}
	t, star := f.Recv.List[0].Type, ""
	if s, ok := t.(*ast.StarExpr); ok {
		t, star = s.X, "*"
	}
	switch x := t.(type) {
	case *ast.IndexExpr:
		t = x.X
	case *ast.IndexListExpr:
		t = x.X
	}
	recv := "?"
	if id, ok := t.(*ast.Ident); ok {
		recv = id.Name
	}
	return fmt.Sprintf("%s.(%s%s).%s", dir, star, recv, f.Name.Name)
}

// fileNames are the names that a file gives what it imports, which are no
// holders of the entitlements.
type fileNames struct {
	ent, commands string
	imports       map[string]bool
}

// readCalls reads the calls of the entitlements in f, and the limits that
// its commands.Limit literals declare.
func (a *siteAnalysis) readCalls(f sourceFile) {
	names := fileNames{ent: importName(f.file, entitlementsDir), imports: map[string]bool{}}
	if f.dir == commandsDir {
		names.commands = "."
	} else {
		names.commands = importName(f.file, commandsDir)
	}
	for _, spec := range f.file.Imports {
		p, _ := strconv.Unquote(spec.Path.Value)
		name := path.Base(p)
		if spec.Name != nil {
			name = spec.Name.Name
		}
		names.imports[name] = true
	}
	for _, decl := range f.file.Decls {
		fn := funcName(f.dir, decl)
		var stack []ast.Node
		called := map[*ast.SelectorExpr]bool{}
		ast.Inspect(decl, func(n ast.Node) bool {
			if n == nil {
				stack = stack[:len(stack)-1]
				return true
			}
			stack = append(stack, n)
			switch n := n.(type) {
			case *ast.CallExpr:
				a.readCall(names, fn, n, stack, called)
			case *ast.SelectorExpr:
				if _, ok := a.apiOf(names, n); ok && !called[n] {
					a.problem("%s: %s takes %s of the entitlements as a value, whose calls the check of the "+
						"enforcement sites cannot follow; call it where it is named", a.pos(n.Pos()), fn, n.Sel.Name)
				}
			case *ast.CompositeLit:
				a.readLimits(names, n)
			}
			return true
		})
	}
}

// holder reports whether e is the entitlements' Service: a holder's name, a
// selector of a holder's name, or entitlements.New's result.
func (a *siteAnalysis) holder(names fileNames, e ast.Expr) bool {
	switch e := ast.Unparen(e).(type) {
	case *ast.Ident:
		return !names.imports[e.Name] && a.holders[e.Name]
	case *ast.SelectorExpr:
		return a.holders[e.Sel.Name]
	case *ast.StarExpr:
		return a.holder(names, e.X)
	case *ast.CallExpr:
		return isNew(e, names.ent)
	}
	return false
}

// apiOf returns the function of the entitlements that sel names: a method of
// the Service, through what holds it, or a function of the package.
func (a *siteAnalysis) apiOf(names fileNames, sel *ast.SelectorExpr) (apiFunc, bool) {
	f, ok := a.api[sel.Sel.Name]
	switch {
	case !ok:
	case f.method && a.holder(names, sel.X):
		return f, true
	case !f.method && isQualified(sel, names.ent, sel.Sel.Name):
		return f, true
	}
	return apiFunc{}, false
}

// keyOf returns the limit that e names, a constant of package entitlements,
// and true, or false for any other expression.
func (a *siteAnalysis) keyOf(names fileNames, e ast.Expr) (LimitKey, bool) {
	sel, ok := ast.Unparen(e).(*ast.SelectorExpr)
	if !ok || !isQualified(sel, names.ent, sel.Sel.Name) {
		return "", false
	}
	key, ok := a.consts[sel.Sel.Name]
	return key, ok
}

// readCall records call if it calls the entitlements with a limit, and
// reports one that the check cannot read: one that passes a limit that is
// neither a constant of package entitlements nor a variable, or a call of a
// method of the same name through something else that passes a constant of
// the limits, or entitlements.LimitKey's conversion, as an interface that
// held the Service would. Such a call that passes a variable is not
// recorded, nor reported (analyseSites).
func (a *siteAnalysis) readCall(names fileNames, fn string, call *ast.CallExpr, stack []ast.Node,
	called map[*ast.SelectorExpr]bool) {
	sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr)
	if !ok {
		return
	}
	f, ok := a.apiOf(names, sel)
	if !ok {
		if _, named := a.api[sel.Sel.Name]; named && slices.ContainsFunc(call.Args, func(arg ast.Expr) bool {
			_, isKey := a.keyOf(names, arg)
			conv, isConv := ast.Unparen(arg).(*ast.CallExpr)
			return isKey || isConv && isQualified(ast.Unparen(conv.Fun), names.ent, "LimitKey")
		}) {
			a.problem("%s: %s passes a limit to %s, which the check of the enforcement sites does not know as the "+
				"entitlements'; call the Service through a field, a parameter, or a variable of its type",
				a.pos(call.Pos()), fn, sel.Sel.Name)
		}
		return
	}
	called[sel] = true
	if len(call.Args) != f.arity {
		a.problem("%s: %s calls %s of the entitlements with %d arguments, of its %d", a.pos(call.Pos()), fn,
			sel.Sel.Name, len(call.Args), f.arity)
		return
	}
	c := limitCall{pos: a.pos(call.Pos()), fn: fn, method: sel.Sel.Name}
	arg := ast.Unparen(call.Args[f.key])
	if key, ok := a.keyOf(names, arg); ok {
		c.keys = []LimitKey{key}
	} else if id, ok := arg.(*ast.Ident); ok {
		c.variable, c.guarded = id.Name, guarded(stack, id.Name)
	} else {
		a.problem("%s: %s passes %s the limit %s, which is neither a constant of package entitlements nor a "+
			"variable that the table of the enforcement sites allows; name the limit's constant", c.pos, fn,
			sel.Sel.Name, spelled(arg))
		return
	}
	a.calls = append(a.calls, c)
}

// spelled writes e for a problem, as the code spells it, as far as the check
// can tell.
func spelled(e ast.Expr) string {
	switch e := e.(type) {
	case *ast.BasicLit:
		return e.Value
	case *ast.Ident:
		return e.Name
	case *ast.SelectorExpr:
		return spelled(e.X) + "." + e.Sel.Name
	case *ast.CallExpr:
		return spelled(e.Fun) + "(…)"
	case *ast.IndexExpr:
		return spelled(e.X) + "[…]"
	}
	return fmt.Sprintf("%T", e)
}

// guarded reports whether the innermost node of stack is in the body of an if
// statement whose condition is name.Checked(), or has it as one of its
// conjuncts, so that the variable name holds a limit that the server checks,
// and never an inert one.
func guarded(stack []ast.Node, name string) bool {
	for i := len(stack) - 2; i >= 0; i-- {
		s, ok := stack[i].(*ast.IfStmt)
		if !ok || stack[i+1] != s.Body {
			continue
		}
		conds := []ast.Expr{s.Cond}
		for len(conds) > 0 {
			c := ast.Unparen(conds[0])
			conds = conds[1:]
			if b, ok := c.(*ast.BinaryExpr); ok && b.Op == token.LAND {
				conds = append(conds, b.X, b.Y)
				continue
			}
			call, ok := c.(*ast.CallExpr)
			if !ok || len(call.Args) != 0 {
				continue
			}
			if sel, ok := call.Fun.(*ast.SelectorExpr); ok && sel.Sel.Name == "Checked" {
				if id, ok := sel.X.(*ast.Ident); ok && id.Name == name {
					return true
				}
			}
		}
	}
	return false
}

// isLimitType reports whether t is commands.Limit, of some payload: the limit
// that a type of command declares (commands.Spec.Limits).
func isLimitType(names fileNames, t ast.Expr) bool {
	switch x := t.(type) {
	case *ast.IndexExpr:
		t = x.X
	case *ast.IndexListExpr:
		t = x.X
	case *ast.StarExpr:
		return isLimitType(names, x.X)
	}
	if names.commands == "." {
		id, ok := t.(*ast.Ident)
		return ok && id.Name == "Limit"
	}
	return isQualified(t, names.commands, "Limit")
}

// readLimits records the limits that lit declares if it is a commands.Limit,
// or holds them as elements whose type it leaves out, as
// []commands.Limit[P]{{Key: …}} does.
func (a *siteAnalysis) readLimits(names fileNames, lit *ast.CompositeLit) {
	if lit.Type != nil && isLimitType(names, lit.Type) {
		a.declare(names, lit)
		return
	}
	var elem ast.Expr
	switch t := lit.Type.(type) {
	case *ast.ArrayType:
		elem = t.Elt
	case *ast.MapType:
		elem = t.Value
	}
	if elem == nil || !isLimitType(names, elem) {
		return
	}
	for _, e := range lit.Elts {
		if kv, ok := e.(*ast.KeyValueExpr); ok {
			e = kv.Value
		}
		if u, ok := e.(*ast.UnaryExpr); ok && u.Op == token.AND {
			e = u.X
		}
		if inner, ok := e.(*ast.CompositeLit); ok && inner.Type == nil {
			a.declare(names, inner)
		}
	}
}

// declare records the limit of lit, a commands.Limit, whose key is a constant
// of package entitlements, or reports it.
func (a *siteAnalysis) declare(names fileNames, lit *ast.CompositeLit) {
	var key ast.Expr
	for i, e := range lit.Elts {
		if kv, ok := e.(*ast.KeyValueExpr); ok {
			if id, ok := kv.Key.(*ast.Ident); ok && id.Name == "Key" {
				key = kv.Value
			}
		} else if i == 0 {
			key = e
		}
	}
	if key == nil {
		a.problem("%s: a commands.Limit declares no limit, which the pipeline would check with its zero value",
			a.pos(lit.Pos()))
		return
	}
	k, ok := a.keyOf(names, key)
	if !ok {
		a.problem("%s: a command declares the limit %s, which is not a constant of package entitlements, so the "+
			"check of the enforcement sites cannot tell which limit the pipeline checks for it", a.pos(key.Pos()),
			spelled(key))
		return
	}
	a.declared = append(a.declared, declaredLimit{pos: a.pos(key.Pos()), key: k})
}

// check returns the problems of the server's code against table: those that
// the analysis found, and every call of the entitlements whose limit is
// inert, or not one of the plan file's, or a variable outside the pipeline
// and the reads; every limit of the plan file that the server checks that
// is enforced elsewhere than at its one site, and the pipeline if its row
// says so, or that has no row; every read that the code no longer makes; and
// every test of a row that does not exist or does not carry FR-ENT-01/AC1.
func (a *siteAnalysis) check(table siteTable) []string {
	problems := slices.Clone(a.problems)
	add := func(format string, args ...any) { problems = append(problems, fmt.Sprintf(format, args...)) }
	active, inert := a.activeKeys(), a.inertKeys()
	// keyProblem reports a limit, which the code at pos passes or declares,
	// that is inert or no limit of the plan file.
	keyProblem := func(pos, what string, key LimitKey) bool {
		if until, ok := inert[key]; ok {
			add("%s: %s the inert limit %s, which nothing may check until %s (FR-ENT-01 AC1)", pos, what, key, until)
			return true
		}
		if !slices.Contains(active, key) {
			add("%s: %s %s, which is no limit of the plan file", pos, what, key)
			return true
		}
		return false
	}
	var declared []LimitKey
	for _, d := range a.declared {
		if !keyProblem(d.pos, "a command declares", d.key) && !slices.Contains(declared, d.key) {
			declared = append(declared, d.key)
		}
	}

	// enforcers holds, for each limit, where each function enforces it.
	enforcers := map[LimitKey]map[string][]string{}
	readsFound := make([]bool, len(table.reads))
	for _, c := range a.calls {
		read := slices.IndexFunc(table.reads, func(r limitRead) bool {
			return r.fn == c.fn && r.method == c.method && !a.api[r.method].enforcement
		})
		keys := c.keys
		switch {
		case c.variable == "":
		case c.fn == table.pipeline && read < 0:
			keys = declared
		case read >= 0 && c.guarded:
			keys = active
		default:
			add("%s: %s passes %s the variable %s as its limit, which only the pipeline (%s) may, with the limits "+
				"that commands declare, and a read that the table of the enforcement sites lists, in the body of an "+
				"if whose condition is %s.Checked(); name the limit's constant", c.pos, c.fn, c.method, c.variable,
				table.pipeline, c.variable)
			continue
		}
		for _, key := range keys {
			if keyProblem(c.pos, fmt.Sprintf("%s passes %s", c.fn, c.method), key) {
				continue
			}
			if read >= 0 {
				continue
			}
			if enforcers[key] == nil {
				enforcers[key] = map[string][]string{}
			}
			enforcers[key][c.fn] = append(enforcers[key][c.fn], c.pos)
		}
		if read >= 0 {
			readsFound[read] = true
		}
	}

	for _, key := range active {
		if _, ok := table.sites[key]; !ok {
			add("the plan file's limit %s has no row in the table of the enforcement sites: give it its one site, "+
				"and the tests that reach the limit through it (FR-ENT-01 AC1)", key)
		}
	}
	var tests []string
	for _, key := range slices.Sorted(maps.Keys(table.sites)) {
		row := table.sites[key]
		if !slices.Contains(active, key) {
			add("the table of the enforcement sites has a row of %s, which is no limit of the plan file that the "+
				"server checks", key)
			continue
		}
		want := []string{row.site}
		if len(row.pipelineTests) > 0 {
			want = append(want, table.pipeline)
		}
		got := slices.Sorted(maps.Keys(enforcers[key]))
		if !sameSet(got, want) {
			var where []string
			for _, fn := range got {
				where = append(where, fmt.Sprintf("%s (%s)", fn, strings.Join(enforcers[key][fn], ", ")))
			}
			if len(where) == 0 {
				where = []string{"nowhere"}
			}
			add("%s is enforced in %s; want %s, as the table of the enforcement sites says: one site, and the "+
				"pipeline only for a limit that commands declare (FR-ENT-01 AC1, plan note N32)", key,
				strings.Join(where, " and "), strings.Join(want, " and "))
		}
		if len(row.tests) == 0 {
			add("%s: the site %s has no test that reaches the limit through it", key, row.site)
		}
		tests = append(tests, row.tests...)
		tests = append(tests, row.pipelineTests...)
	}
	for i, r := range table.reads {
		switch {
		case a.api[r.method].enforcement:
			add("the table of the enforcement sites lists %s's call of %s as a read, which enforces", r.fn, r.method)
		case r.reason == "":
			add("the table of the enforcement sites lists %s's call of %s as a read, without its reason", r.fn,
				r.method)
		case !readsFound[i]:
			add("the table of the enforcement sites lists %s's call of %s as a read, which the code does not make",
				r.fn, r.method)
		}
	}
	slices.Sort(tests)
	return append(problems, a.checkTests(slices.Compact(tests))...)
}

// enforcementTag is the criterion that every test of a site verifies.
const enforcementTag = "FR-ENT-01/AC1"

// checkTests returns a problem for each test of tests, named as
// "internal/httpserver.TestProjectsLimit", that its package's test files do
// not declare, or whose Verifies: line does not name enforcementTag.
func (a *siteAnalysis) checkTests(tests []string) []string {
	var problems []string
	decls := map[string]map[string]*ast.FuncDecl{}
	// unread holds the error of each directory that could not be read, for
	// each of its tests.
	unread := map[string]error{}
	for _, test := range tests {
		i := strings.LastIndex(test, ".")
		dir, name := test[:max(i, 0)], test[i+1:]
		if decls[dir] == nil {
			decls[dir] = map[string]*ast.FuncDecl{}
			entries, err := fs.ReadDir(a.fsys, dir)
			if err != nil {
				unread[dir], entries = err, nil
			}
			for _, e := range entries {
				if e.IsDir() || !strings.HasSuffix(e.Name(), "_test.go") {
					continue
				}
				p := path.Join(dir, e.Name())
				src, err := fs.ReadFile(a.fsys, p)
				if err != nil {
					problems = append(problems, fmt.Sprintf("read %s: %v", p, err))
					continue
				}
				f, err := parser.ParseFile(a.fset, p, src, parser.ParseComments|parser.SkipObjectResolution)
				if err != nil {
					problems = append(problems, fmt.Sprintf("parse %s: %v", p, err))
					continue
				}
				for _, decl := range f.Decls {
					if fd, ok := decl.(*ast.FuncDecl); ok && fd.Recv == nil {
						decls[dir][fd.Name.Name] = fd
					}
				}
			}
		}
		if err := unread[dir]; err != nil {
			problems = append(problems, fmt.Sprintf("read the tests of %s, for %s: %v", dir, test, err))
			continue
		}
		fd, ok := decls[dir][name]
		if !ok {
			problems = append(problems, fmt.Sprintf("the table of the enforcement sites names the test %s, which "+
				"does not exist", test))
			continue
		}
		if !verifies(fd, enforcementTag) {
			problems = append(problems, fmt.Sprintf("%s: %s reaches a limit at its site, as the table of the "+
				"enforcement sites says, but its Verifies: line does not name %s", a.pos(fd.Pos()), test,
				enforcementTag))
		}
	}
	return problems
}

// verifies reports whether the Verifies: line of fd's doc comment names id,
// as CONTRIBUTING.md has the line written: "// Verifies: " and the IDs,
// separated by commas.
func verifies(fd *ast.FuncDecl, id string) bool {
	if fd.Doc == nil {
		return false
	}
	for _, c := range fd.Doc.List {
		ids, ok := strings.CutPrefix(c.Text, "// Verifies:")
		if !ok {
			continue
		}
		for entry := range strings.SplitSeq(ids, ",") {
			if strings.TrimSpace(entry) == id {
				return true
			}
		}
	}
	return false
}
