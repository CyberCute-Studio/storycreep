package authz

import (
	"bufio"
	"bytes"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/role"
)

// prdPath is the PRD, whose §5.6 is the permission matrix.
var prdPath = filepath.Join("..", "..", "..", "docs", "PRD.md")

// laterPart is a part of a row of §5.6 that a requirement of a later phase
// than the MVP adds, which joins the matrix with that requirement.
type laterPart struct {
	what, requirement string
}

// section56 is how each row of §5.6, named by its Operation cell as the PRD
// writes it, maps to the operations of the matrix: the operations that
// authorise it, which must be resolved by the row's column and allow exactly
// its ✓ roles, and the parts of it that a later phase adds. A row of a later
// phase alone has no operation. Two rows map to an operation that another
// row has too, because the PRD says that they need the same permission:
// exporting a project's text or data is reading it, which every role that
// reads it may, and importing a project creates one.
var section56 = map[string]struct {
	ops   []Operation
	later []laterPart
}{
	"Read project content, run play mode, view dependencies":                {ops: []Operation{ReadProject}},
	"Export text / project data":                                            {ops: []Operation{ReadProject}},
	"Create/resolve comments":                                               {ops: []Operation{Comment}},
	"Edit nodes, connections, text, expressions":                            {ops: []Operation{EditContent}},
	"Manage variables, components, component types, quests, host functions": {ops: []Operation{ManageVariablesAndComponents}},
	"Create/rename/archive boards":                                          {ops: []Operation{ManageBoards}},
	"Create, rename, move, and delete folders":                              {ops: []Operation{ManageFolders}},
	"Upload images (assets)":                                                {ops: []Operation{UploadAssets}},
	"Publish a snapshot":                                                    {ops: []Operation{PublishSnapshot}},
	"Restore draft from snapshot":                                           {ops: []Operation{RestoreDraft}},
	"Create/revoke playtest links":                                          {ops: []Operation{ManagePlaytestLinks}},
	"Change project settings, including `publish_min_role`":                 {ops: []Operation{ChangeProjectSettings}},
	"Manage own API tokens narrowed to this project":                        {ops: []Operation{ManageOwnProjectTokens}},
	"Import a project (creates a project, so it requires the create-project permission)": {
		ops: []Operation{ManageProjects}},
	"Create/delete projects":       {ops: []Operation{ManageProjects}},
	"Manage project grants":        {ops: []Operation{ManageProjectGrants}},
	"List members and their roles": {ops: []Operation{ListMembers}},
	"Invite/remove members, see the invitations and members' email addresses, change roles, for roles up to `admin`": {
		ops: []Operation{ManageMembers}},
	"Grant the `owner` role (by role change or invite), demote or remove an owner": {ops: []Operation{ManageOwners}},
	"Manage own workspace-wide API tokens":                                         {ops: []Operation{ManageOwnWorkspaceTokens}},
	"Manage API tokens (others')":                                                  {ops: []Operation{ManageTokens}},
	"Workspace settings, retention, 2FA policy": {ops: []Operation{ManageWorkspaceSettings},
		later: []laterPart{{"the 2FA policy", "FR-AUTH-06"}}},
	"View audit log": {ops: []Operation{ViewAuditLog}},
	"Export the workspace (FR-DATA-02), and read and download one's own exports of it": {
		ops: []Operation{ExportWorkspace}},
	"Transfer ownership, delete workspace, billing": {ops: []Operation{DeleteWorkspace, TransferOwnership},
		later: []laterPart{{"billing", "FR-ENT-04"}}},
}

// prdRow is a row of §5.6 as the PRD writes it.
type prdRow struct {
	line       int
	operation  string
	resolvedBy string
	// allowed is the row's owner, admin, editor, commenter, and viewer
	// columns: ✓, or ✓ with a condition, as publishing's, or ✗.
	allowed [5]bool
}

// readSection56 returns the rows of §5.6 of the PRD prd, failing t on a row
// that it cannot read.
func readSection56(t *testing.T, prd []byte) []prdRow {
	t.Helper()
	var rows []prdRow
	in, header := false, 0
	sc := bufio.NewScanner(bytes.NewReader(prd))
	sc.Buffer(nil, 1<<20)
	for n := 1; sc.Scan(); n++ {
		line := sc.Text()
		switch {
		case strings.HasPrefix(line, "### "):
			if in {
				return rows
			}
			in = strings.HasPrefix(line, "### 5.6 ")
			continue
		case !in || !strings.HasPrefix(line, "|"):
			if in && header > 0 && len(rows) > 0 {
				return rows
			}
			continue
		}
		// The header and the separator.
		if header < 2 {
			header++
			continue
		}
		cells := strings.Split(strings.Trim(line, "|"), "|")
		if len(cells) != 7 {
			t.Errorf("PRD.md:%d: a row of §5.6 has %d cells, want 7", n, len(cells))
			continue
		}
		row := prdRow{line: n, operation: strings.TrimSpace(cells[0]), resolvedBy: strings.TrimSpace(cells[1])}
		for i, cell := range cells[2:] {
			switch cell = strings.TrimSpace(cell); {
			case strings.HasPrefix(cell, "✓"):
				row.allowed[i] = true
			case cell != "✗":
				t.Errorf("PRD.md:%d: the cell %q of %q is neither ✓ nor ✗", n, cell, row.operation)
			}
		}
		rows = append(rows, row)
	}
	return rows
}

// phaseOf returns the phase of the requirement id as the PRD prd states it,
// or "" if it states none.
func phaseOf(prd []byte, id string) string {
	at := bytes.Index(prd, []byte("\n#### "+id+" "))
	if at < 0 {
		return ""
	}
	m := regexp.MustCompile(`\*\*Phase:\*\* (\w+)`).FindSubmatch(prd[at:min(len(prd), at+2000)])
	if m == nil {
		return ""
	}
	return string(m[1])
}

// TestMatrixFollowsPRD reads §5.6 from the PRD itself and checks the matrix
// against it: that every row of §5.6 is mapped to the operations of the
// matrix that authorise it (section56), or to the requirement of a later
// phase that adds it, which the PRD must still give a phase other than the
// MVP, and that no mapping names a row that §5.6 does not have; that each
// mapped operation is resolved by the row's column, W or P, and allows
// exactly the roles that the row's ✓ allow, publishing's editor as its
// default publish_min_role does (TestCheckPublish checks the raised one);
// and that every operation of the matrix authorises some row of §5.6, so
// that an operation cannot be added, or a row changed, on one side alone.
// TestPermissionMatrix of package httpserver tries the routes of each
// operation as each role.
//
// Verifies: FR-TEN-03/AC1
func TestMatrixFollowsPRD(t *testing.T) {
	t.Parallel()
	prd, err := os.ReadFile(prdPath)
	if err != nil {
		t.Fatal(err)
	}
	rows := readSection56(t, prd)
	if len(rows) < len(section56) {
		t.Fatalf("read %d rows of §5.6, want at least %d", len(rows), len(section56))
	}
	columns := [5]role.Role{role.Owner, role.Admin, role.Editor, role.Commenter, role.Viewer}
	seen := map[string]bool{}
	authorising := map[Operation]bool{}
	for _, row := range rows {
		seen[row.operation] = true
		mapped, ok := section56[row.operation]
		if !ok {
			t.Errorf("PRD.md:%d: the row %q of §5.6 is mapped to no operation of the matrix and no later requirement",
				row.line, row.operation)
			continue
		}
		if len(mapped.ops) == 0 && len(mapped.later) == 0 {
			t.Errorf("PRD.md:%d: the row %q is mapped to nothing", row.line, row.operation)
		}
		for _, part := range mapped.later {
			if phase := phaseOf(prd, part.requirement); phase == "" || phase == "MVP" {
				t.Errorf("PRD.md:%d: %s, of the row %q, is left to %s, whose phase is %q, not a later one",
					row.line, part.what, row.operation, part.requirement, phase)
			}
		}
		scope := map[string]Scope{"W": Workspace, "P": Project}[row.resolvedBy]
		for _, op := range mapped.ops {
			authorising[op] = true
			if op.Scope() != scope {
				t.Errorf("PRD.md:%d: %s is resolved by %q, and the row %q by %q",
					row.line, op, op.Scope(), row.operation, row.resolvedBy)
			}
			for i, r := range columns {
				if got := Allows(r, op); got != row.allowed[i] {
					t.Errorf("PRD.md:%d: Allows(%q, %s) = %v, and the row %q gives %s %v",
						row.line, r, op, got, row.operation, r, row.allowed[i])
				}
			}
		}
	}
	for name := range section56 {
		if !seen[name] {
			t.Errorf("section56 maps %q, which is not a row of §5.6", name)
		}
	}
	for _, op := range Operations() {
		if !authorising[op] {
			t.Errorf("%s authorises no row of §5.6", op)
		}
	}
	// Guard against a parse that silently found too little.
	if i := slices.IndexFunc(rows, func(r prdRow) bool { return r.operation == "Publish a snapshot" }); i < 0 ||
		rows[i].allowed != [5]bool{true, true, true, false, false} {
		t.Errorf("the row of publishing was not read as owner, admin, and editor's")
	}
}
