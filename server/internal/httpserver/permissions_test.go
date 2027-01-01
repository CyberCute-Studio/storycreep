package httpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/danielgtaylor/huma/v2"
	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/authz"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/isolationtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/ratelimit"
	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
)

// The permission matrix on the wire (PRD §5.6, FR-TEN-03): every operation
// that exists so far, tried by a member of each role, and a guest and a
// user who is not a member, whose role in a workspace is none (§5.5).

// matrixRoles are the roles that the permission tests act with: the columns
// of §5.6, then a guest and a user who is not a member.
var matrixRoles = []string{"owner", "admin", "editor", "commenter", "viewer", "guest", "none"}

// rolesFixture is a workspace with a signed-in account of each of
// matrixRoles, the owner's from first-run setup.
type rolesFixture struct {
	s *server
	d *dbtest.Database
	// admin is a connection to the database as the superuser, which the
	// fixture's helpers share, rather than each open one that lasts as long
	// as the test.
	admin *pgx.Conn
	ws    string
	as    map[string]signedIn
	// grants are the grants that each project that the fixture adds
	// (project) gives the accounts of matrixRoles: the role of the grant of
	// each account's membership, by the account's role in the workspace, as
	// {"guest": "admin"}.
	grants map[string]string
	// workspaceExportID is the owner's ready export of the workspace, once
	// workspaceExport has made it.
	workspaceExportID string
	// routes records the route of every request that the server serves once
	// a test has started it.
	routes *routeRecorder
}

// routeRecorder is a handler of a server's log that records the route of
// each request that the server logs (logRequest), as "METHOD pattern", the
// form of api.Route's String, once start has been called, so that a test
// can tell which routes the requests that it made reached, and not those of
// the fixture's setup. A request that an operation of the matrix makes to
// set itself up, as importOf's, counts as one of the operation's: a route
// that only such a request reaches passes for one that an operation tries.
type routeRecorder struct {
	mu      sync.Mutex
	started bool
	routes  map[string]bool
}

// start starts recording the routes.
func (h *routeRecorder) start() {
	h.mu.Lock()
	h.started = true
	h.mu.Unlock()
}

func (h *routeRecorder) Enabled(context.Context, slog.Level) bool { return true }

func (h *routeRecorder) Handle(_ context.Context, r slog.Record) error {
	if r.Message != "request" {
		return nil
	}
	var method, route string
	r.Attrs(func(a slog.Attr) bool {
		switch a.Key {
		case "method":
			method = a.Value.String()
		case "route":
			route = a.Value.String()
		}
		return true
	})
	h.mu.Lock()
	if h.started && route != "" {
		h.routes[method+" "+route] = true
	}
	h.mu.Unlock()
	return nil
}

func (h *routeRecorder) WithAttrs([]slog.Attr) slog.Handler { return h }

func (h *routeRecorder) WithGroup(string) slog.Handler { return h }

// reached reports whether a request reached the route r.
func (h *routeRecorder) reached(r api.Route) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.routes[r.String()]
}

// newRolesFixture returns a server whose workspace has an account of each of
// matrixRoles. The tests of the roles try every operation as each account,
// many of which, as making, listing, and revoking tokens and inviting
// someone, count in the auth bucket, whose limit of 10 a minute for each
// account would refuse them, so the server's limiter allows each account
// 1,000 of them a minute; the tests of the limits use servers of their own,
// or a policy of their own.
func newRolesFixture(t *testing.T) *rolesFixture {
	t.Helper()
	return newRolesFixtureWith(t, nil)
}

// newRolesFixtureWith is newRolesFixture of a server with the configuration
// extra too, as an SMTP server's.
func newRolesFixtureWith(t *testing.T, extra map[string]string) *rolesFixture {
	t.Helper()
	s, d, owner, ws := inviteServer(t, "open", extra)
	policy := ratelimit.DefaultPolicy()
	policy.Rates[ratelimit.Auth].Limits[ratelimit.User] = 1000
	policy.Rates[ratelimit.Export].Limits[ratelimit.User] = 1000
	s.limits = ratelimit.New(readyDB{s.ready}, policy)
	f := &rolesFixture{s: s, d: d, admin: d.Admin(t), ws: ws, as: map[string]signedIn{"owner": owner},
		routes: &routeRecorder{routes: map[string]bool{}}}
	s.log = slog.New(slog.NewMultiHandler(s.log.Handler(), f.routes))
	for _, r := range matrixRoles[1:] {
		// Not admin@example.com, which is the owner's.
		email := "as-" + r + "@example.com"
		// Each request comes from a client of its own (call), so that the
		// rate limit of one address does not count them all.
		if res := call(s.main, http.MethodPost, registerPath, registration(t, email, strings.ToUpper(r[:1])+r[1:],
			testPassword), nil); res.status != http.StatusAccepted {
			t.Fatalf("register %s: %d %s", email, res.status, res.body)
		}
		si := signedInFrom(t, call(s.main, http.MethodPost, loginPath, credentials(t, email, testPassword), nil))
		if r != "none" {
			join(t, d, si, ws, r)
		}
		f.as[r] = si
	}
	return f
}

// member adds a member of the workspace with the role, as the superuser, and
// returns the ID of the membership.
func (f *rolesFixture) member(t *testing.T, role string) string {
	t.Helper()
	return f.memberIn(t, f.ws, role)
}

// memberIn adds a member of the workspace ws with the role, as the
// superuser, and returns the ID of the membership.
func (f *rolesFixture) memberIn(t *testing.T, ws, role string) string {
	t.Helper()
	ctx := context.Background()
	admin := f.admin
	user, id := ids.New(), ids.New()
	if _, err := admin.Exec(ctx, `INSERT INTO "user" (id, email, display_name) VALUES ($1, $2, 'Member')`, user,
		user.String()+"@example.com"); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, `INSERT INTO membership (id, workspace_id, user_id, role) VALUES ($1, $2, $3, $4)`,
		id, decode(t, ids.Workspace, ws), user, role); err != nil {
		t.Fatal(err)
	}
	return ids.Encode(ids.Membership, id)
}

// invite adds an open link invitation of the workspace with the role, which
// the owner made and holds the link of, as the superuser, and returns its ID.
func (f *rolesFixture) invite(t *testing.T, role string) string {
	t.Helper()
	id := ids.New()
	owner := decode(t, ids.User, f.as["owner"].body.UserID)
	if _, err := f.admin.Exec(context.Background(), `INSERT INTO invite
		(id, workspace_id, role, token_hash, expires_at, created_by, link_holder)
		VALUES ($1, $2, $3, $4, now() + interval '14 days', $5, $5)`, id, decode(t, ids.Workspace, f.ws), role,
		isolationtest.TokenHash(), owner); err != nil {
		t.Fatal(err)
	}
	return ids.Encode(ids.Invite, id)
}

// importArchive is the whole upload of the imports that the matrix tries:
// one chunk, which no job reads, as the fixture runs none.
var importArchive = []byte("not a zip.")

// importRequest returns the body that begins an import of importArchive.
func importRequest(t *testing.T) []byte {
	t.Helper()
	return jsonBody(t, map[string]any{"file_name": "harbour.zip", "size_bytes": len(importArchive)})
}

// dropImports deletes si's imports of the workspace, as the superuser, so
// that si may begin another: a user has one import on its way at a time.
func (f *rolesFixture) dropImports(t *testing.T, si signedIn) {
	t.Helper()
	if _, err := f.admin.Exec(context.Background(), `DELETE FROM project_import WHERE workspace_id = $1 AND
		requested_by = $2`, decode(t, ids.Workspace, f.ws), decode(t, ids.User, si.body.UserID)); err != nil {
		t.Fatal(err)
	}
}

// importOf returns the ID of an import that is uploading, with all of its
// chunks if uploaded says so: si's own, new, if si may import, and the
// owner's otherwise, which si's role refuses before it is looked for, as a
// route of the workspace refuses a role (authoring.Service.ownImport).
func (f *rolesFixture) importOf(t *testing.T, si signedIn, uploaded bool) string {
	t.Helper()
	by := si
	f.dropImports(t, by)
	res := call(f.s.main, http.MethodPost, importsPath(f.ws), importRequest(t), by.header(true))
	if res.status != http.StatusCreated {
		by = f.as["owner"]
		f.dropImports(t, by)
		res = call(f.s.main, http.MethodPost, importsPath(f.ws), importRequest(t), by.header(true))
	}
	if res.status != http.StatusCreated {
		t.Fatalf("begin an import: %d %s", res.status, res.body)
	}
	var i ProjectImportBody
	if err := json.Unmarshal(res.body, &i); err != nil {
		t.Fatal(err)
	}
	if uploaded {
		putChunks(t, f.s.main, by, f.ws, i, importArchive)
	}
	return i.ID
}

// project adds a project to the workspace, as the superuser, archived or in
// the trash as state says, if it is "archived" or "deleted", with the
// fixture's grants on it, and returns its ID.
func (f *rolesFixture) project(t *testing.T, state string) string {
	t.Helper()
	id := ids.New()
	if _, err := f.admin.Exec(context.Background(), `INSERT INTO project
		(id, workspace_id, name, settings, archived_at, deleted_at, hard_delete_after)
		VALUES ($1, $2, 'Lighthouse', '{"default_locale": "en", "publish_min_role": "editor", "entry": {}}',
			CASE WHEN $3 = 'archived' THEN now() END, CASE WHEN $3 = 'deleted' THEN now() END,
			CASE WHEN $3 = 'deleted' THEN now() + interval '30 days' END)`,
		id, decode(t, ids.Workspace, f.ws), state); err != nil {
		t.Fatal(err)
	}
	p := ids.Encode(ids.Project, id)
	for r, g := range f.grants {
		f.grant(t, f.membership(t, r), p, g)
	}
	return p
}

// membership returns the ID of the membership of the fixture's account of
// the role r.
func (f *rolesFixture) membership(t *testing.T, r string) string {
	t.Helper()
	var id ids.UUID
	if err := f.admin.QueryRow(context.Background(), `SELECT id FROM membership
		WHERE workspace_id = $1 AND user_id = $2`, decode(t, ids.Workspace, f.ws),
		decode(t, ids.User, f.as[r].body.UserID)).Scan(&id); err != nil {
		t.Fatalf("the membership of the %s: %v", r, err)
	}
	return ids.Encode(ids.Membership, id)
}

// grant gives the membership the role on the project, as the superuser.
func (f *rolesFixture) grant(t *testing.T, membership, project, role string) {
	t.Helper()
	if _, err := f.admin.Exec(context.Background(), `INSERT INTO project_grant
		(id, workspace_id, membership_id, project_id, role) VALUES ($1, $2, $3, $4, $5)`, ids.New(),
		decode(t, ids.Workspace, f.ws), decode(t, ids.Membership, membership), decode(t, ids.Project, project),
		role); err != nil {
		t.Fatal(err)
	}
}

// grantedMember adds a member of the workspace with the role, as the
// superuser, with a grant of grant on a project that it adds, and returns
// the IDs of the project and of the membership.
func (f *rolesFixture) grantedMember(t *testing.T, role, grant string) (project, membership string) {
	t.Helper()
	project, membership = f.project(t, ""), f.member(t, role)
	f.grant(t, membership, project, grant)
	return project, membership
}

// memberPath returns the path of the membership of the workspace ws.
func memberPath(ws, membership string) string { return membersPath(ws) + "/" + membership }

// changeRole changes the role of the membership of the workspace ws to role,
// as si.
func changeRole(t *testing.T, h http.Handler, si signedIn, ws, membership, role string) response {
	t.Helper()
	return call(h, http.MethodPatch, memberPath(ws, membership), jsonBody(t, map[string]string{"role": role}),
		si.header(true))
}

// addresses returns how many of the members on the first page that res
// answered with have an email address, and how many members it has.
func addresses(t *testing.T, res response) (shown, all int) {
	t.Helper()
	var page struct {
		Items []memberBody `json:"items"`
	}
	if err := json.Unmarshal(res.body, &page); err != nil {
		t.Fatalf("the members: %v\n%s", err, res.body)
	}
	for _, m := range page.Items {
		if m.Email != "" {
			shown++
		}
	}
	return shown, len(page.Items)
}

// matrixOp is an operation of the API that a row of §5.6 allows.
type matrixOp struct {
	name string
	// do tries the operation as si, on rows of its own that it adds, and
	// returns the answer.
	do func(t *testing.T, f *rolesFixture, si signedIn) response
	// success is the status that the operation answers with.
	success int
	// addresses says that the operation is seeing the members' email
	// addresses, which a role that the row does not allow is refused by
	// being shown the member list without them, rather than with 403.
	addresses bool
	// project says that the operation is a route of a project that it adds
	// (rolesFixture.project), on which the fixture's grants give a guest a
	// role, so that the project's routes no longer answer them with 404, as
	// a route of the workspace does.
	project bool
}

// permissionMatrix is §5.6, for the operations that exist so far: each row,
// named as §5.6 names it, with its explicit allow (✓) or deny (✗) for each
// of its columns, owner, admin, editor, commenter, and viewer, and the
// operations of the API that the row covers. A row resolved by the workspace
// role (W) refuses a guest and a user who is not a member every operation
// with 404, which does not tell them that the workspace exists, and so does
// a row resolved by the effective role on the project (P), because the
// fixture's guest has no grant on its projects (§5.5). The two rows that
// manage members are separate: an admin
// does all of the first, and is refused the second with 403 owner_required
// (FR-TEN-03 AC4). Each row names its operation of package authz, and a
// later operation of §5.6 adds its row here, or TestPermissionMatrix fails
// (plan item 20, standing checklist).
var permissionMatrix = []struct {
	row     string
	op      authz.Operation
	allowed [5]bool
	ops     []matrixOp
}{
	{
		row:     "List members and their roles",
		op:      authz.ListMembers,
		allowed: [5]bool{true, true, true, true, true},
		ops: []matrixOp{{name: "list the members", success: http.StatusOK,
			do: func(t *testing.T, f *rolesFixture, si signedIn) response {
				return call(f.s.main, http.MethodGet, membersPath(f.ws), nil, si.header(false))
			}}},
	},
	{
		row: "Invite/remove members, see the invitations and members' email addresses, change roles, for roles " +
			"up to admin",
		op:      authz.ManageMembers,
		allowed: [5]bool{true, true, false, false, false},
		ops: []matrixOp{
			{name: "invite as admin", success: http.StatusCreated,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, invitesPath(f.ws),
						jsonBody(t, map[string]string{"role": "admin"}), si.header(true))
				}},
			{name: "list the invitations", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, invitesPath(f.ws), nil, si.header(false))
				}},
			{name: "send an invitation anew", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, invitesPath(f.ws)+"/"+f.invite(t, "editor")+"/resend", nil,
						si.header(true))
				}},
			{name: "revoke an invitation", success: http.StatusNoContent,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodDelete, invitesPath(f.ws)+"/"+f.invite(t, "viewer"), nil,
						si.header(true))
				}},
			{name: "see the members' email addresses", success: http.StatusOK, addresses: true,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, membersPath(f.ws), nil, si.header(false))
				}},
			{name: "remove a member", success: http.StatusNoContent,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodDelete, memberPath(f.ws, f.member(t, "editor")), nil,
						si.header(true))
				}},
			{name: "make a member admin", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return changeRole(t, f.s.main, si, f.ws, f.member(t, "editor"), "admin")
				}},
			{name: "make an admin a viewer", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return changeRole(t, f.s.main, si, f.ws, f.member(t, "admin"), "viewer")
				}},
		},
	},
	{
		row:     "Grant the owner role (by role change or invite), demote or remove an owner",
		op:      authz.ManageOwners,
		allowed: [5]bool{true, false, false, false, false},
		ops: []matrixOp{
			{name: "invite as owner", success: http.StatusCreated,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, invitesPath(f.ws),
						jsonBody(t, map[string]string{"role": "owner"}), si.header(true))
				}},
			{name: "send an invitation as owner anew", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, invitesPath(f.ws)+"/"+f.invite(t, "owner")+"/resend", nil,
						si.header(true))
				}},
			{name: "make a member owner", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return changeRole(t, f.s.main, si, f.ws, f.member(t, "editor"), "owner")
				}},
			{name: "demote an owner", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return changeRole(t, f.s.main, si, f.ws, f.member(t, "owner"), "admin")
				}},
			{name: "remove an owner", success: http.StatusNoContent,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodDelete, memberPath(f.ws, f.member(t, "owner")), nil,
						si.header(true))
				}},
			// A grant replaces the owner's role on its project, which
			// demotes them there.
			{name: "give an owner a grant", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return setGrant(t, f.s.main, si, f.project(t, ""), f.member(t, "owner"), "viewer")
				}},
			{name: "change an owner's grant", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p, m := f.grantedMember(t, "owner", "viewer")
					return setGrant(t, f.s.main, si, p, m, "admin")
				}},
			{name: "remove an owner's grant", project: true, success: http.StatusNoContent,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p, m := f.grantedMember(t, "owner", "viewer")
					return call(f.s.main, http.MethodDelete, grantPath(p, m), nil, si.header(true))
				}},
		},
	},
	{
		row:     "Workspace settings, retention, 2FA policy",
		op:      authz.ManageWorkspaceSettings,
		allowed: [5]bool{true, true, false, false, false},
		ops: []matrixOp{
			{name: "rename the workspace", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPatch, workspacesPath+"/"+f.ws,
						jsonBody(t, map[string]string{"name": "Harbour"}), si.header(true))
				}},
			// The workspace's retention settings (FR-GDPR-03).
			{name: "change the retention", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPatch, workspacesPath+"/"+f.ws,
						jsonBody(t, map[string]any{"retention": map[string]int{"trash_days": 14}}), si.header(true))
				}},
			// The settings show the workspace's usage against its plan's
			// limits (FR-ENT-02 AC2).
			{name: "read the usage", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, usagePath(f.ws), nil, si.header(false))
				}},
		},
	},
	{
		row:     "Export the workspace",
		op:      authz.ExportWorkspace,
		allowed: [5]bool{true, false, false, false, false},
		ops: []matrixOp{
			{name: "ask for a workspace export", success: http.StatusAccepted,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, workspaceExportsPath(f.ws), nil, si.header(true))
				}},
			{name: "list the workspace exports", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, workspaceExportsPath(f.ws), nil, si.header(false))
				}},
			// The owner's own export, which only they read.
			{name: "read a workspace export", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, workspaceExportsPath(f.ws)+"/"+f.workspaceExport(t), nil,
						si.header(false))
				}},
			{name: "download a workspace export", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet,
						workspaceExportsPath(f.ws)+"/"+f.workspaceExport(t)+"/download", nil, si.header(false))
				}},
		},
	},
	{
		row:     "View audit log",
		op:      authz.ViewAuditLog,
		allowed: [5]bool{true, true, false, false, false},
		ops: []matrixOp{
			{name: "list the audit log", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, auditLogPath(f.ws), nil, si.header(false))
				}},
			{name: "export the audit log", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, auditLogPath(f.ws)+"/export", nil, si.header(false))
				}},
		},
	},
	{
		row:     "Transfer ownership, delete workspace, billing",
		op:      authz.DeleteWorkspace,
		allowed: [5]bool{true, false, false, false, false},
		ops: []matrixOp{
			// A workspace of its own, which an owner's deletion takes away.
			// Cancelling a deletion answers every other member 404, as every
			// route of a workspace whose deletion is pending does (FR-TEN-05
			// AC1), which TestRestoreWorkspace checks.
			{name: "delete a workspace", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					ws, slug := f.spareWorkspace(t)
					return call(f.s.main, http.MethodDelete, deleteWorkspacePath(ws, slug), nil, si.header(true))
				}},
		},
	},
	{
		row:     "Transfer ownership, delete workspace, billing",
		op:      authz.TransferOwnership,
		allowed: [5]bool{true, false, false, false, false},
		ops: []matrixOp{
			// A workspace of its own, whose owner the transfer makes an admin,
			// to a member of its own.
			{name: "transfer the ownership", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					ws, slug := f.spareWorkspace(t)
					return transferOwnership(t, f.s.main, si, ws, f.memberIn(t, ws, "editor"), slug)
				}},
		},
	},
	{
		row:     "Create/delete projects",
		op:      authz.ManageProjects,
		allowed: [5]bool{true, true, false, false, false},
		ops: []matrixOp{
			{name: "create a project", success: http.StatusCreated,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, projectsPath(f.ws),
						jsonBody(t, map[string]string{"name": "Lighthouse"}), si.header(true))
				}},
			{name: "list the trash", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, trashPath(f.ws), nil, si.header(false))
				}},
			{name: "delete a project", project: true, success: http.StatusNoContent,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodDelete, projectPath(f.project(t, "")), nil, si.header(true))
				}},
			{name: "restore a project", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, projectPath(f.project(t, "deleted"))+"/restore", nil,
						si.header(true))
				}},
			{name: "delete a project with a batch of commands", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, commandsPath(f.project(t, "")),
						commandBatch(t, wireCommand{Type: "project.delete"}), si.header(true))
				}},
			// Duplicating reads the project and creates one (FR-PROJ-01).
			{name: "duplicate a project", project: true, success: http.StatusCreated,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return duplicate(t, f.s.main, si, f.project(t, ""), "Lighthouse, again")
				}},
			// Opening the sample imports it, which creates a project
			// (FR-PROJ-05, "Import a project").
			{name: "open the sample project", success: http.StatusCreated,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, samplePath(f.ws), nil, si.header(true))
				}},
			// Importing a project creates one, so it needs the permission to
			// create one (§5.6, "Import a project", FR-DATA-01), at every
			// step of the upload, each of which is the importer's own: a role
			// that may not import is tried on the owner's import, which its
			// role refuses before the import is looked for (importOf).
			{name: "begin an import", success: http.StatusCreated,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					f.dropImports(t, si)
					return call(f.s.main, http.MethodPost, importsPath(f.ws), importRequest(t), si.header(true))
				}},
			{name: "list the imports", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, importsPath(f.ws), nil, si.header(false))
				}},
			{name: "read an import", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, importsPath(f.ws)+"/"+f.importOf(t, si, false), nil,
						si.header(false))
				}},
			{name: "upload a chunk of an import", success: http.StatusNoContent,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPut, importsPath(f.ws)+"/"+f.importOf(t, si, false)+"/chunks/0",
						importArchive, withOctets(si.header(true)))
				}},
			{name: "complete an import", success: http.StatusAccepted,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, importsPath(f.ws)+"/"+f.importOf(t, si, true)+"/complete",
						nil, si.header(true))
				}},
			{name: "cancel an import", success: http.StatusNoContent,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodDelete, importsPath(f.ws)+"/"+f.importOf(t, si, false), nil,
						si.header(true))
				}},
		},
	},
	{
		row:     "Manage project grants",
		op:      authz.ManageProjectGrants,
		allowed: [5]bool{true, true, false, false, false},
		ops: []matrixOp{
			{name: "list a project's grants", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p, _ := f.grantedMember(t, "guest", "editor")
					return call(f.s.main, http.MethodGet, grantsPath(p), nil, si.header(false))
				}},
			{name: "list a member's grants", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					_, m := f.grantedMember(t, "guest", "editor")
					return call(f.s.main, http.MethodGet, memberGrantsPath(f.ws, m), nil, si.header(false))
				}},
			{name: "give a guest a grant", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return setGrant(t, f.s.main, si, f.project(t, ""), f.member(t, "guest"), "editor")
				}},
			{name: "raise a viewer to admin on a project", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return setGrant(t, f.s.main, si, f.project(t, ""), f.member(t, "viewer"), "admin")
				}},
			{name: "change a grant", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p, m := f.grantedMember(t, "editor", "viewer")
					return setGrant(t, f.s.main, si, p, m, "commenter")
				}},
			{name: "remove a grant", project: true, success: http.StatusNoContent,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p, m := f.grantedMember(t, "admin", "viewer")
					return call(f.s.main, http.MethodDelete, grantPath(p, m), nil, si.header(true))
				}},
		},
	},
	{
		row:     "Read project content, run play mode, view dependencies",
		op:      authz.ReadProject,
		allowed: [5]bool{true, true, true, true, true},
		ops: []matrixOp{
			{name: "read a project", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, projectPath(f.project(t, "")), nil, si.header(false))
				}},
			// §5.6's row "Export text / project data", which needs what reading
			// the project does.
			{name: "export the draft's text", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, projectPath(f.project(t, ""))+"/draft/text-export", nil,
						si.header(false))
				}},
			{name: "ask for an authoring export", project: true, success: http.StatusAccepted,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, projectPath(f.project(t, ""))+"/authoring-exports",
						jsonBody(t, map[string]any{}), si.header(true))
				}},
			{name: "list a project's boards", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, boardsPath(f.project(t, "")), nil, si.header(false))
				}},
			{name: "read a board", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, boardPath(p, f.board(t, p)), nil, si.header(false))
				}},
			{name: "list a project's folders", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, foldersPath(f.project(t, "")), nil, si.header(false))
				}},
			{name: "list a project's trash", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, projectTrashPath(f.project(t, "")), nil, si.header(false))
				}},
			{name: "validate a project", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, validationPath(f.project(t, "")), nil, si.header(false))
				}},
			{name: "search a project", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, searchPath(f.project(t, ""), "harbour"), nil, si.header(false))
				}},
			{name: "list a project's variables", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, variablesPath(f.project(t, "")), nil, si.header(false))
				}},
			{name: "read a variable", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, variablePath(p, f.variable(t, p)), nil, si.header(false))
				}},
			{name: "list a project's comments", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					f.comment(t, p, f.as["owner"])
					return call(f.s.main, http.MethodGet, commentsPath(p), nil, si.header(false))
				}},
			{name: "count the threads of a project's comments", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					f.comment(t, p, f.as["owner"])
					return call(f.s.main, http.MethodGet, commentCountsPath(p), nil, si.header(false))
				}},
			{name: "list the authors of a project's comments", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					f.comment(t, p, f.as["owner"])
					return call(f.s.main, http.MethodGet, commentAuthorsPath(p), nil, si.header(false))
				}},
			{name: "list a project's play states", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, playStatesPath(f.project(t, "")), nil, si.header(false))
				}},
			{name: "read a play state", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, playStatePath(p, f.playState(t, p)), nil, si.header(false))
				}},
			{name: "list a variable's usages", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, variableUsagesPath(p, f.variable(t, p), "read"), nil,
						si.header(false))
				}},
			{name: "preview a variable's rename", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, renamePreviewPath(variablePath(p, f.variable(t, p)), "trust",
						"renamed"), nil, si.header(false))
				}},
			{name: "list a project's component types", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, componentTypesPath(f.project(t, "")), nil, si.header(false))
				}},
			{name: "read a component type", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, componentTypePath(p, f.componentType(t, p)), nil,
						si.header(false))
				}},
			{name: "list the values that a retype would not convert", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					ct := f.componentType(t, p)
					return call(f.s.main, http.MethodGet, conversionPath(p, ct, f.attribute(t, p, ct))+"?type=bool", nil,
						si.header(false))
				}},
			{name: "list a project's components", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, componentsPath(f.project(t, "")), nil, si.header(false))
				}},
			{name: "read a component", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, componentPath(p, f.component(t, p, f.componentType(t, p))), nil,
						si.header(false))
				}},
			{name: "list a component's usages", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, componentUsagesPath(p, f.component(t, p, f.componentType(t, p)),
						"speaker"), nil, si.header(false))
				}},
			{name: "list a project's quests", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, questsPath(f.project(t, "")), nil, si.header(false))
				}},
			{name: "read a quest", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, questPath(p, f.quest(t, p)), nil, si.header(false))
				}},
			{name: "read the dependencies between a project's boards", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, dependenciesPath(f.project(t, "")), nil, si.header(false))
				}},
			{name: "list the contributions to an edge between two boards", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, contributionsPath(p, f.board(t, p), f.board(t, p), "variable"),
						nil, si.header(false))
				}},
			{name: "preview a change of a component's key", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, renamePreviewPath(componentPath(p,
						f.component(t, p, f.componentType(t, p))), "mira", "renamed"), nil, si.header(false))
				}},
			{name: "preview a change of an attribute definition's key", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					ct := f.componentType(t, p)
					return call(f.s.main, http.MethodGet, renamePreviewPath(attributePath(p, ct, f.attribute(t, p, ct)),
						"loyalty", "renamed"), nil, si.header(false))
				}},
			{name: "list a board's nodes", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, boardNodesPath(p, f.board(t, p)), nil, si.header(false))
				}},
			{name: "read a node", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, nodePath(p, f.node(t, p)), nil, si.header(false))
				}},
			{name: "list a board's annotations", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, boardAnnotationsPath(p, f.board(t, p)), nil, si.header(false))
				}},
			{name: "read an annotation", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, annotationPath(p, f.annotation(t, p)), nil, si.header(false))
				}},
			{name: "list the jumpers that target a node", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, nodePath(p, f.node(t, p))+"/referenced-by", nil, si.header(false))
				}},
			{name: "list the jumpers that target a board's nodes", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, boardPath(p, f.board(t, p))+"/referenced-by", nil,
						si.header(false))
				}},
			{name: "suggest a project's tags", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, tagsPath(f.project(t, ""))+"?prefix=q", nil, si.header(false))
				}},
			{name: "list a board's connections", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, boardConnectionsPath(p, f.board(t, p)), nil, si.header(false))
				}},
			{name: "read a connection", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodGet, connectionPath(p, f.connection(t, p)), nil, si.header(false))
				}},
		},
	},
	{
		row:     "Create/rename/archive boards",
		op:      authz.ManageBoards,
		allowed: [5]bool{true, true, true, false, false},
		ops: []matrixOp{
			{name: "create a board", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, commandsPath(f.project(t, "")), commandBatch(t,
						wireCommand{Type: "board.create", Payload: map[string]string{
							"id": ids.Encode(ids.Board, ids.New()), "name": "Pier"}}), si.header(true))
				}},
			{name: "rename a board", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "board.rename", Payload: map[string]string{"id": f.board(t, p), "name": "Docks"}}),
						si.header(true))
				}},
			{name: "delete a board", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "board.delete", Payload: map[string]string{"id": f.board(t, p)}}), si.header(true))
				}},
			{name: "set a board's entry node", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					b := f.board(t, p)
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "board.set_entry_node", Payload: map[string]string{"id": b, "node_id": f.boardNode(t, p, b)}}),
						si.header(true))
				}},
		},
	},
	{
		row:     "Edit nodes, connections, text, expressions",
		op:      authz.EditContent,
		allowed: [5]bool{true, true, true, false, false},
		ops: []matrixOp{
			{name: "create a node", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "node.create", Payload: map[string]any{"id": newNodeID(), "board_id": f.board(t, p),
							"type": "element", "position": map[string]int{"x": 0, "y": 0}}}), si.header(true))
				}},
			{name: "change a node", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "node.update", Payload: map[string]any{"id": f.node(t, p), "title": "Greeting"}}),
						si.header(true))
				}},
			{name: "move a node", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "node.move", Payload: map[string]any{"nodes": []map[string]any{{"id": f.node(t, p),
							"position": map[string]int{"x": 8, "y": 8}}}}}), si.header(true))
				}},
			{name: "delete a node", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "node.delete", Payload: map[string]string{"id": f.node(t, p)}}), si.header(true))
				}},
			{name: "create a connection", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					n := f.node(t, p)
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "connection.create", Payload: map[string]any{"id": newConnectionID(), "from_node_id": n,
							"to_node_id": n}}), si.header(true))
				}},
			{name: "change a connection's label", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "connection.update", Payload: map[string]any{"id": f.connection(t, p),
							"label": paragraph("Ask about the lighthouse")}}), si.header(true))
				}},
			{name: "reconnect a connection", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					c, b := f.boardConnection(t, p)
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "connection.reconnect", Payload: map[string]any{"id": c,
							"to_node_id": f.boardNode(t, p, b)}}), si.header(true))
				}},
			{name: "reorder a connection", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "connection.reorder", Payload: map[string]any{"id": f.connection(t, p), "order": "W"}}),
						si.header(true))
				}},
			{name: "delete a connection", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "connection.delete", Payload: map[string]string{"id": f.connection(t, p)}}), si.header(true))
				}},
			{name: "restore a connection", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "connection.restore", Payload: map[string]string{"id": f.deletedConnection(t, p)}}),
						si.header(true))
				}},
			{name: "mute a finding of the validation", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "validation.mute", Payload: map[string]string{"entity_id": f.node(t, p), "code": "dead_end",
							"reason": "The scene ends here"}}), si.header(true))
				}},
			{name: "unmute a finding of the validation", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "validation.unmute", Payload: map[string]string{"entity_id": f.node(t, p),
							"code": "dead_end"}}), si.header(true))
				}},
			{name: "create an annotation", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t,
						createAnnotation(newAnnotationID(), f.board(t, p), "note", 0, 0, "Lit?")), si.header(true))
				}},
			{name: "change an annotation", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "annotation.update", Payload: map[string]any{"id": f.annotation(t, p),
							"text": paragraph("Act two")}}), si.header(true))
				}},
			{name: "move an annotation", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "annotation.move", Payload: map[string]any{"annotations": []map[string]any{
							{"id": f.annotation(t, p), "position": map[string]int{"x": 8, "y": 8}}}}}), si.header(true))
				}},
			{name: "delete an annotation", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "annotation.delete", Payload: map[string]string{"id": f.annotation(t, p)}}), si.header(true))
				}},
			{name: "restore an annotation", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "annotation.restore", Payload: map[string]string{"id": f.deletedAnnotation(t, p)}}), si.header(true))
				}},
			{name: "save a play state", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "play_state.create", Payload: map[string]any{"id": newPlayStateID(),
							"name": "After act 1", "state": emptyState(p)}}), si.header(true))
				}},
			{name: "rename a play state", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "play_state.rename", Payload: map[string]string{"id": f.playState(t, p),
							"name": "Romance path"}}), si.header(true))
				}},
			{name: "replace a play state's state", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					st := emptyState(p)
					st["visits"] = map[string]int{f.node(t, p): 1}
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "play_state.set_state", Payload: map[string]any{"id": f.playState(t, p),
							"state": st}}), si.header(true))
				}},
			{name: "delete a play state", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "play_state.delete", Payload: map[string]string{"id": f.playState(t, p)}}),
						si.header(true))
				}},
			{name: "restore a play state", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "play_state.restore", Payload: map[string]string{"id": f.deletedPlayState(t, p)}}),
						si.header(true))
				}},
		},
	},
	{
		// Anyone whose role allows it replies to any thread and resolves any,
		// but edits, deletes, and restores only their own comments, which
		// package comment checks of the author (TestCommentThreads).
		row:     "Create/resolve comments",
		op:      authz.Comment,
		allowed: [5]bool{true, true, true, true, false},
		ops: []matrixOp{
			{name: "start a thread on a node", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "comment.create", Payload: map[string]any{"id": newCommentID(), "target": f.node(t, p),
							"body": paragraph("Does the lighthouse exist yet?")}}), si.header(true))
				}},
			{name: "start a thread on a connection", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "comment.create", Payload: map[string]any{"id": newCommentID(),
							"target": f.connection(t, p), "body": paragraph("Should this choice wait?")}}),
						si.header(true))
				}},
			{name: "start a thread on a board", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "comment.create", Payload: map[string]any{"id": newCommentID(), "target": f.board(t, p),
							"body": paragraph("Too long for one scene.")}}), si.header(true))
				}},
			{name: "start a thread on a variable", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "comment.create", Payload: map[string]any{"id": newCommentID(),
							"target": f.variable(t, p), "body": paragraph("Who reads this?")}}), si.header(true))
				}},
			{name: "reply to another user's thread", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "comment.create", Payload: map[string]any{"id": newCommentID(),
							"parent_id": f.comment(t, p, f.as["owner"]), "body": paragraph("Not yet.")}}),
						si.header(true))
				}},
			{name: "resolve another user's thread", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "comment.resolve", Payload: map[string]string{"id": f.comment(t, p, f.as["owner"])}}),
						si.header(true))
				}},
			{name: "unresolve another user's thread", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "comment.unresolve", Payload: map[string]string{"id": f.resolvedComment(t, p,
							f.as["owner"])}}), si.header(true))
				}},
			{name: "edit one's own comment", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "comment.edit", Payload: map[string]any{"id": f.comment(t, p, si),
							"body": paragraph("Does the lighthouse stand yet?")}}), si.header(true))
				}},
			{name: "delete one's own comment", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "comment.delete", Payload: map[string]string{"id": f.comment(t, p, si)}}),
						si.header(true))
				}},
			{name: "restore one's own comment", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "comment.restore", Payload: map[string]string{"id": f.deletedComment(t, p, si)}}),
						si.header(true))
				}},
		},
	},
	{
		row:     "Create, rename, move, and delete folders",
		op:      authz.ManageFolders,
		allowed: [5]bool{true, true, true, false, false},
		ops: []matrixOp{
			{name: "create a folder of variables", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, commandsPath(f.project(t, "")), commandBatch(t,
						wireCommand{Type: "folder.create", Payload: map[string]string{
							"id": ids.Encode(ids.Folder, ids.New()), "kind": "variable", "name": "Quests"}}),
						si.header(true))
				}},
			{name: "delete a folder of boards", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "folder.delete", Payload: map[string]string{"id": f.folder(t, p)}}), si.header(true))
				}},
		},
	},
	{
		// Publishing a snapshot (plan item 78) is this row's, and so is
		// forcing the deletion of a variable that the content uses
		// (FR-VAR-04), and publish_min_role, which TestPublishRole and
		// TestForcedDeletionRole check, raises its editor's ✓.
		row:     "Publish a snapshot",
		op:      authz.PublishSnapshot,
		allowed: [5]bool{true, true, true, false, false},
		ops: []matrixOp{
			{name: "publish a snapshot", project: true, success: http.StatusAccepted,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, snapshotsPath(f.project(t, "")), jsonBody(t,
						map[string]any{"version": "1.0.0", "note": "Harbour intro", "acknowledged_seq": 0}),
						si.header(true))
				}},
			{name: "force the deletion of a variable that the content uses", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "variable.delete", Payload: map[string]any{"id": f.usedVariable(t, p), "force": true}}),
						si.header(true))
				}},
		},
	},
	{
		row:     "Restore draft from snapshot",
		op:      authz.RestoreDraft,
		allowed: [5]bool{true, true, false, false, false},
		ops: []matrixOp{
			{name: "restore the draft from a snapshot", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p, cmd := f.restoration(t)
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, cmd), si.header(true))
				}},
			{name: "undo the restoration of the draft", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p, cmd := f.restoration(t)
					undo := undoOf(t, call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, cmd),
						f.as["owner"].header(true)))
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, undo...), si.header(true))
				}},
		},
	},
	{
		row:     "Manage variables, components, component types, quests, host functions",
		op:      authz.ManageVariablesAndComponents,
		allowed: [5]bool{true, true, true, false, false},
		ops: []matrixOp{
			{name: "create a variable", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, commandsPath(f.project(t, "")), commandBatch(t,
						wireCommand{Type: "variable.create", Payload: map[string]string{
							"id": newVariableID(), "key": "met_elara", "type": "bool", "scope": "global"}}),
						si.header(true))
				}},
			{name: "declare a host function", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, commandsPath(f.project(t, "")), commandBatch(t,
						wireCommand{Type: "project.add_function", Payload: map[string]any{"function": hasItem}}),
						si.header(true))
				}},
			{name: "change a host function", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, commandsPath(f.declaring(t)), commandBatch(t,
						wireCommand{Type: "project.change_function", Payload: map[string]any{"name": "has_item",
							"function": giveItem}}), si.header(true))
				}},
			{name: "declare a host function no more", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, commandsPath(f.declaring(t)), commandBatch(t,
						wireCommand{Type: "project.delete_function", Payload: map[string]any{"name": "has_item"}}),
						si.header(true))
				}},
			{name: "retype a variable", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "variable.retype", Payload: map[string]string{"id": f.variable(t, p), "type": "string"}}),
						si.header(true))
				}},
			{name: "delete a variable", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "variable.delete", Payload: map[string]string{"id": f.variable(t, p)}}), si.header(true))
				}},
			{name: "create a quest", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, commandsPath(f.project(t, "")), commandBatch(t,
						wireCommand{Type: "quest.create", Payload: map[string]string{
							"id": newQuestID(), "name": "The ferryman's debt"}}), si.header(true))
				}},
			{name: "add a task to a quest", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "quest_task.create", Payload: map[string]string{"id": newQuestTaskID(),
							"quest_id": f.quest(t, p), "name": "Find the oar"}}), si.header(true))
				}},
			{name: "delete a quest", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "quest.delete", Payload: map[string]string{"id": f.quest(t, p)}}), si.header(true))
				}},
			{name: "create a component type", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, commandsPath(f.project(t, "")), commandBatch(t,
						wireCommand{Type: "component_type.create", Payload: map[string]string{
							"id": newComponentTypeID(), "name": "Ship"}}), si.header(true))
				}},
			{name: "add an attribute definition", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "attribute.create", Payload: map[string]string{"id": newAttributeID(),
							"component_type_id": f.componentType(t, p), "name": "Mood", "type": "string"}}),
						si.header(true))
				}},
			{name: "retype an attribute definition", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "attribute.retype", Payload: map[string]string{
							"id": f.attribute(t, p, f.componentType(t, p)), "type": "float", "conversion": "convert"}}),
						si.header(true))
				}},
			{name: "create a component", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type: "component.create", Payload: map[string]string{"id": newComponentID(),
							"component_type_id": f.componentType(t, p), "name": "Elara"}}), si.header(true))
				}},
			{name: "delete a component", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, commandsPath(p), commandBatch(t, wireCommand{
						Type:    "component.delete",
						Payload: map[string]string{"id": f.component(t, p, f.componentType(t, p))}}), si.header(true))
				}},
		},
	},
	{
		row:     "Upload images (assets)",
		op:      authz.UploadAssets,
		allowed: [5]bool{true, true, true, false, false},
		ops: []matrixOp{{name: "upload an image", project: true, success: http.StatusCreated,
			do: func(t *testing.T, f *rolesFixture, si signedIn) response {
				return call(f.s.main, http.MethodPost, assetPath(f.project(t, ""), ""), testPNG(t, 2, 2),
					si.header(true))
			}}},
	},
	{
		row:     "Change project settings, including publish_min_role",
		op:      authz.ChangeProjectSettings,
		allowed: [5]bool{true, true, false, false, false},
		ops: []matrixOp{
			{name: "rename a project", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPatch, projectPath(f.project(t, "")),
						jsonBody(t, map[string]string{"name": "Harbour"}), si.header(true))
				}},
			{name: "raise publish_min_role", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPatch, projectPath(f.project(t, "")),
						jsonBody(t, map[string]string{"publish_min_role": "admin"}), si.header(true))
				}},
			{name: "archive a project", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, projectPath(f.project(t, ""))+"/archive", nil,
						si.header(true))
				}},
			{name: "unarchive a project", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, projectPath(f.project(t, "archived"))+"/unarchive", nil,
						si.header(true))
				}},
			{name: "rename a project with a batch of commands", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, commandsPath(f.project(t, "")),
						commandBatch(t, wireCommand{Type: "project.rename", Payload: map[string]string{"name": "Pier"}}),
						si.header(true))
				}},
		},
	},
	{
		row:     "Manage own API tokens narrowed to this project",
		op:      authz.ManageOwnProjectTokens,
		allowed: [5]bool{true, true, true, false, false},
		ops: []matrixOp{
			{name: "make a token narrowed to a project", project: true, success: http.StatusCreated,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, projectTokensPath(f.project(t, "")),
						tokenRequest(t, "project:read"), si.header(true))
				}},
			{name: "list a project's tokens", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, projectTokensPath(f.project(t, "")), nil, si.header(false))
				}},
			{name: "revoke one's own token narrowed to a project", project: true, success: http.StatusNoContent,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					token := f.tokenFor(t, decode(t, ids.User, si.body.UserID), p)
					return call(f.s.main, http.MethodDelete, projectTokenPath(p, token), nil, si.header(true))
				}},
		},
	},
	{
		row:     "Create/revoke playtest links",
		op:      authz.ManagePlaytestLinks,
		allowed: [5]bool{true, true, true, false, false},
		ops: []matrixOp{
			{name: "make a playtest link", project: true, success: http.StatusCreated,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodPost, playtestLinksPath(p), playtestLinkRequest(t, f.snapshot(t, p),
						nil), si.header(true))
				}},
			{name: "list a project's playtest links", project: true, success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, playtestLinksPath(f.project(t, "")), nil, si.header(false))
				}},
			{name: "revoke another member's playtest link", project: true, success: http.StatusNoContent,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodDelete, playtestLinkPath(p, f.playtestLink(t, p)), nil,
						si.header(true))
				}},
		},
	},
	{
		row:     "Manage own workspace-wide API tokens",
		op:      authz.ManageOwnWorkspaceTokens,
		allowed: [5]bool{true, true, true, false, false},
		ops: []matrixOp{
			{name: "make a token of the workspace", success: http.StatusCreated,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodPost, workspaceTokensPath(f.ws), tokenRequest(t, "snapshot:read"),
						si.header(true))
				}},
			{name: "list the workspace's tokens", success: http.StatusOK,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodGet, workspaceTokensPath(f.ws), nil, si.header(false))
				}},
			{name: "revoke one's own token of the workspace", success: http.StatusNoContent,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					token := f.tokenFor(t, decode(t, ids.User, si.body.UserID), "")
					return call(f.s.main, http.MethodDelete, workspaceTokenPath(f.ws, token), nil, si.header(true))
				}},
		},
	},
	{
		row:     "Manage API tokens (others')",
		op:      authz.ManageTokens,
		allowed: [5]bool{true, true, false, false, false},
		ops: []matrixOp{
			{name: "revoke another member's token of the workspace", success: http.StatusNoContent,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					return call(f.s.main, http.MethodDelete, workspaceTokenPath(f.ws, f.otherToken(t, "")), nil,
						si.header(true))
				}},
			// A grant on the project shows it, but authorises nothing of the
			// workspace (FR-TEN-04 AC4).
			{name: "revoke another member's token narrowed to a project", project: true,
				success: http.StatusNoContent,
				do: func(t *testing.T, f *rolesFixture, si signedIn) response {
					p := f.project(t, "")
					return call(f.s.main, http.MethodDelete, projectTokenPath(p, f.otherToken(t, p)), nil,
						si.header(true))
				}},
		},
	},
}

// TestPermissionMatrix checks that permissionMatrix has a row for each
// operation of package authz, tries every operation of the API in it as each
// of matrixRoles, and checks that the role that its row of §5.6 allows does
// it, and that every other role is refused: with 403 insufficient_role, or
// owner_required for an admin, or with 404 for a guest and a user who is not
// a member. Every route of a workspace or of a project that changes
// something must be reached by an operation of the matrix, or be one of
// unmatrixed, with its reason. TestMatrixFollowsPRD of package authz holds
// the operations to the rows of §5.6 in the PRD itself.
//
// Verifies: FR-TEN-03/AC1
func TestPermissionMatrix(t *testing.T) {
	t.Parallel()
	var named []authz.Operation
	for _, row := range permissionMatrix {
		named = append(named, row.op)
	}
	slices.Sort(named)
	if want := authz.Operations(); !slices.Equal(named, want) {
		t.Errorf("the rows are those of %v, want one of each operation of package authz, %v", named, want)
	}
	f := newRolesFixture(t)
	f.routes.start()
	for _, row := range permissionMatrix {
		for _, op := range row.ops {
			for i, r := range matrixRoles {
				res := op.do(t, f, f.as[r])
				where := fmt.Sprintf("%s: %s, as %s", row.row, op.name, r)
				status, code := http.StatusForbidden, api.CodeInsufficientRole
				switch {
				case r == "guest" || r == "none":
					status, code = http.StatusNotFound, api.CodeNotFound
				case r == "admin":
					code = api.CodeOwnerRequired
				}
				wantAnswer(t, where, op, res, i < len(row.allowed) && row.allowed[i], status, code)
			}
		}
	}
	// Every route of a workspace or of a project that changes something is
	// an operation of a row, so that a route added without one fails here,
	// as the routes of the project imports once were missing. The routes
	// that only read need what reading the workspace or the project needs,
	// which every role allows, as ReadProject's row tries on some of them,
	// TestViewerReadsOnly on every one as a viewer, and TestNoRoleNotFound
	// refuses every one to a user without a role.
	for r, c := range f.s.main.Routes() {
		if c == api.ManageInstance || r.Method == http.MethodGet || postReads[r] || !tenantRoute(r) {
			continue
		}
		if reason, ok := unmatrixed[r]; ok {
			if reason == "" {
				t.Errorf("%s is left out of the matrix without a reason", r)
			}
			continue
		}
		if !f.routes.reached(r) {
			t.Errorf("%s (%s) changes a workspace or a project, and no operation of permissionMatrix reaches it", r, c)
		}
	}
}

// tenantRoute reports whether r is a route of a workspace or of a project.
func tenantRoute(r api.Route) bool {
	return strings.Contains(r.Pattern, "{workspace_id}") || strings.Contains(r.Pattern, "{project_id}")
}

// unmatrixed are the routes of a workspace or of a project that change
// something but are not operations of permissionMatrix, each with why, and
// the test that checks who may use it.
var unmatrixed = map[api.Route]string{
	// Only a workspace whose deletion is pending has a deletion to cancel, and
	// every route of such a workspace answers every member but its owners 404
	// (FR-TEN-05 AC1), an admin too, rather than the matrix's 403
	// owner_required: TestRestoreWorkspace tries it as each role, the guest
	// and the viewer with an admin grant on a project of the workspace too.
	restoreWorkspaceRoute: "a cancellation of a pending deletion, which TestRestoreWorkspace checks",
}

// workspaceCapabilities are the capabilities of the routes, each with
// whether a route of it is an operation of a workspace, which only the
// user's role in the workspace authorises, never a project grant (§5.5,
// FR-TEN-04 AC4): managing the members, the settings, the projects, the
// grants, and the API tokens, exporting the workspace, deleting it, and
// transferring its ownership, and reading its audit log.
// Reading the workspace and listing its projects is not, as a guest with a
// grant reads it and lists the projects of its grants (FR-TEN-04 AC2), nor
// is what a project's role authorises. A capability that is not here fails
// TestGrantAuthorizesNoWorkspaceOperation, so that it is classified when it
// is added.
var workspaceCapabilities = map[api.Capability]bool{
	api.ListMembers:             true,
	api.ManageMembers:           true,
	api.ManageWorkspaceSettings: true,
	api.ManageProjects:          true,
	api.ManageProjectGrants:     true,
	// One's own tokens of the workspace, and the other members'.
	api.ManageWorkspaceTokens: true,
	// One's own tokens narrowed to a project are the project's, and the
	// other members' the workspace's (ManageTokens).
	api.ManageProjectTokens:   true,
	api.ExportWorkspace:       true,
	api.DeleteWorkspace:       true,
	api.TransferOwnership:     true,
	api.ViewAuditLog:          true,
	api.ReadWorkspace:         false,
	api.ListProjects:          false,
	api.ReadProject:           false,
	api.ApplyCommands:         false,
	api.UploadAssets:          false,
	api.ChangeProjectSettings: false,
	api.PublishSnapshots:      false,
	api.ManagePlaytestLinks:   false,
	// What belongs to no workspace.
	api.Public:          false,
	api.ScrapeMetrics:   false,
	api.OwnAccount:      false,
	api.CreateWorkspace: false,
	api.ManageInstance:  false,
}

// wantAnswer checks res, the answer of the operation op, which where names:
// op's success if allowed is set, and otherwise its refusal with status and
// code, or, for seeing the members' email addresses, which a role is refused
// with 403 by being shown the member list without them, that list.
func wantAnswer(t *testing.T, where string, op matrixOp, res response, allowed bool, status int, code api.Code) {
	t.Helper()
	switch {
	case allowed:
		shown, all := 0, 0
		if op.addresses && res.status == op.success {
			shown, all = addresses(t, res)
		}
		if res.status != op.success || shown != all {
			t.Errorf("%s: %d %s, want %d", where, res.status, res.body, op.success)
		}
	case op.addresses && status == http.StatusForbidden:
		if shown, _ := addresses(t, res); res.status != http.StatusOK || shown != 0 {
			t.Errorf("%s: %d, with %d addresses, want 200 without any", where, res.status, shown)
		}
	default:
		wantCode(t, where, res, status, code)
	}
}

// TestGrantAuthorizesNoWorkspaceOperation tries every operation of
// permissionMatrix as a guest and as a viewer, each with an admin grant on
// every project of the workspace, and checks that the grants give them the
// operations of those projects that §5.6 gives an admin, and nothing of the
// workspace: every operation that the workspace authorises (W) answers them
// as it would without a grant, the viewer as its column of the row says, and
// the guest, whose role in the workspace is none (§5.5), with 404, as the
// workspace's routes answer every user whose role there is none, but for the
// routes of a project, which the grant shows to them, which answer 403
// insufficient_role. A later operation of the workspace joins this test with
// its row of permissionMatrix (standing checklist), and every route whose
// capability is an operation of a workspace (workspaceCapabilities) must be
// one that the test tried, or be one of unmatrixed: deleting the workspace
// is tried on a spare workspace, with the grants on a project of its own.
//
// Verifies: FR-TEN-04/AC4
func TestGrantAuthorizesNoWorkspaceOperation(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	f.grants = map[string]string{"guest": "admin", "viewer": "admin"}
	x := f.project(t, "")
	for _, r := range []string{"guest", "viewer"} {
		if got := projectFrom(t, call(f.s.main, http.MethodGet, projectPath(x), nil, f.as[r].header(false)),
			http.StatusOK); got.Role != "admin" {
			t.Errorf("the %s's role on the granted project is %q, want admin", r, got.Role)
		}
	}
	workspaceOps := 0
	f.routes.start()
	for _, row := range permissionMatrix {
		for _, op := range row.ops {
			for _, r := range []string{"guest", "viewer"} {
				res := op.do(t, f, f.as[r])
				where := fmt.Sprintf("%s: %s, as a %s with admin grants", row.row, op.name, r)
				if row.op.Scope() == authz.Project {
					wantAnswer(t, where, op, res, row.allowed[1], http.StatusForbidden, api.CodeInsufficientRole)
					continue
				}
				workspaceOps++
				status, code := http.StatusForbidden, api.CodeInsufficientRole
				if r == "guest" && !op.project {
					status, code = http.StatusNotFound, api.CodeNotFound
				}
				wantAnswer(t, where, op, res, r == "viewer" && row.allowed[4], status, code)
			}
		}
	}
	// Guard against a matrix that silently has no operation of the workspace.
	if workspaceOps < 20 {
		t.Errorf("the test tried %d operations of the workspace", workspaceOps)
	}
	// Every route that is an operation of a workspace was tried, so that one
	// added without its row of permissionMatrix fails here.
	for r, c := range f.s.main.Routes() {
		ofWorkspace, ok := workspaceCapabilities[c]
		switch {
		case !ok:
			t.Errorf("%s has the capability %s, which workspaceCapabilities does not classify", r, c)
		case ofWorkspace && unmatrixed[r] == "" && !f.routes.reached(r):
			t.Errorf("%s (%s) is an operation of the workspace that the test did not try", r, c)
		}
	}
}

// viewerReads are the capabilities of the routes of a workspace, each with
// whether a viewer may use it to read (§5.6). Reading the workspace and its
// member list needs only a role in it; seeing the invitations belongs to the
// row of managing members. A route of a workspace whose capability is not
// here fails TestViewerReadsOnly, so that it says which it is.
var viewerReads = map[api.Capability]bool{
	api.ReadWorkspace:           true,
	api.ListMembers:             true,
	api.ManageMembers:           false,
	api.ManageWorkspaceSettings: false,
	api.ListProjects:            true,
	api.ManageProjects:          false,
	api.ManageProjectGrants:     false,
	api.ReadProject:             true,
	api.ChangeProjectSettings:   false,
	api.PublishSnapshots:        false,
	// Listing tokens is managing them, which needs editor at least.
	api.ManageWorkspaceTokens: false,
	api.ManageProjectTokens:   false,
	// So does listing the playtest links.
	api.ManagePlaytestLinks: false,
	// Reading the workspace's exports is exporting it, which needs owner.
	api.ExportWorkspace: false,
	// The audit log is its owners' and admins' to read (§5.6).
	api.ViewAuditLog: false,
}

// sampleValue returns a value that the schema s accepts, with registry for
// the schemas that it refers to: an object with its required properties, an
// enum's first value, an email address, and so on, so that a request's body
// passes validation and reaches the operation.
func sampleValue(t *testing.T, registry huma.Registry, s *huma.Schema) any {
	t.Helper()
	if ref := s.Ref; ref != "" {
		if s = registry.SchemaFromRef(ref); s == nil {
			t.Fatalf("no schema for %s", ref)
		}
	}
	switch {
	case len(s.Enum) > 0:
		return s.Enum[0]
	case s.Type == "object":
		v := map[string]any{}
		for _, name := range s.Required {
			v[name] = sampleValue(t, registry, s.Properties[name])
		}
		return v
	case s.Type == "string" && (s.Format == "email" || s.Format == "idn-email"):
		return "sample@example.com"
	case s.Type == "string":
		return "Sample"
	case s.Type == "integer" || s.Type == "number":
		if s.Minimum != nil {
			return *s.Minimum
		}
		return 1
	case s.Type == "boolean":
		return true
	case s.Type == "array" && s.MinItems != nil && *s.MinItems > 0 && s.Items != nil:
		v := make([]any, *s.MinItems)
		for i := range v {
			v[i] = sampleValue(t, registry, s.Items)
		}
		return v
	case s.Type == "array":
		return []any{}
	}
	t.Fatalf("no sample value for a schema of type %q", s.Type)
	return nil
}

// sampleBodies are the bodies of the routes whose schema sampleValue cannot
// sample, each of which reaches the operation, as a sample does: the command
// endpoint's, whose body is one of several schemas, of commands whose
// payloads a sample of the schema would not make valid, and an upload's,
// which is a file. The command endpoint's sample is a batch of a new
// command, which unarchives the project, so that it is answered the same
// whether a route walked before it archived the project, and needs owner or
// admin, as the project's settings do. The upload's is a small PNG image.
// The clipboard's routes take the IDs of the project's entities, which params
// holds (routeParams): a copy of its node, and a report of a clipboard of
// another node onto its board. A publication's is of a version of its own,
// greater than any before it, since a project's versions increase, which a
// sample of the schema's pattern would not be, and acknowledges the
// project's report as its owner reads it, every warning of it, so that the
// publish gate lets it through. A diff's is of the project's snapshot into
// itself, which a sample of the schema would not name, and a playtest link's
// names the snapshot too.
var sampleBodies = map[api.Route]func(t *testing.T, f *rolesFixture, params map[string]string) []byte{
	{Method: http.MethodPut, Pattern: "/api/v1/workspaces/{workspace_id}/project-imports/{import_id}/chunks/{index}"}: func(
		_ *testing.T, _ *rolesFixture, _ map[string]string) []byte {
		return []byte("0123456789")
	},
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/diff"}: func(t *testing.T,
		_ *rolesFixture, params map[string]string) []byte {
		return jsonBody(t, map[string]any{"from": params["snapshot_id"], "to": params["snapshot_id"]})
	},
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/playtest-links"}: func(t *testing.T,
		_ *rolesFixture, params map[string]string) []byte {
		return playtestLinkRequest(t, params["snapshot_id"], nil)
	},
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/snapshots"}: func(t *testing.T,
		f *rolesFixture, params map[string]string) []byte {
		report := validationReport(t, f.s.main, f.as["owner"], params["project_id"])
		return publishBody(t, fmt.Sprintf("2.0.%d", fixtureVersions.Add(1)), report)
	},
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/commands"}: func(t *testing.T,
		_ *rolesFixture, _ map[string]string) []byte {
		return jsonBody(t, map[string]any{"commands": []any{map[string]any{"command_id": ids.New().String(),
			"type": "project.unarchive", "payload": map[string]any{}}}})
	},
	{Method: http.MethodPost, Pattern: assetsPath}: func(t *testing.T, _ *rolesFixture, _ map[string]string) []byte {
		return testPNG(t, 4, 3)
	},
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/clipboard/copy"}: func(t *testing.T,
		_ *rolesFixture, params map[string]string) []byte {
		return jsonBody(t, map[string]any{"node_ids": []string{params["node_id"]}})
	},
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/clipboard/resolve"}: func(t *testing.T,
		_ *rolesFixture, params map[string]string) []byte {
		return jsonBody(t, map[string]any{"board_id": params["board_id"], "clipboard": map[string]any{
			"format": "storycreep.clipboard", "version": 1, "project_id": params["project_id"],
			"board_id": params["board_id"], "nodes": []any{map[string]any{"id": newNodeID(), "type": "element",
				"position": map[string]any{"x": 0, "y": 0}}}, "connections": []any{}, "variables": []any{},
			"components": []any{}}})
	},
}

// postReads are the routes that read, and change nothing, but are POSTs, as
// what they read does not fit in a URL: the clipboard's and the diff's, which
// a role that reads the project's content may use, as a GET of it.
var postReads = map[api.Route]bool{
	// Asking for an authoring export changes no content of the project.
	createAuthoringExportRoute: true,
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/clipboard/copy"}:    true,
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/clipboard/resolve"}: true,
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/diff"}:              true,
}

// routeCall is a request of a route of a workspace or of a project, with a
// valid value for each of its parameters and a body that its schema
// accepts, so that it reaches the service.
type routeCall struct {
	route      api.Route
	capability api.Capability
	path       string
	body       []byte
}

// routeCalls returns a call of every route of a workspace, whose role
// authorises it (§5.6 W), and of a project, whose effective role authorises
// it (P), of the fixture's server, in the order of the routes, with the
// values of params for the parameters of their paths. It fails the test on
// a route with a parameter that params has no value for, so that the route
// joins the tests that walk them. The routes of the instance-admin area,
// which name a workspace that an instance admin acts on whatever its members'
// roles (FR-ADMIN-03), are none of them: TestInstanceAdminAreaRefusesOthers
// walks those.
func routeCalls(t *testing.T, f *rolesFixture, params map[string]string) []routeCall {
	t.Helper()
	var routes []api.Route
	for r, c := range f.s.main.Routes() {
		if c != api.ManageInstance &&
			(strings.Contains(r.Pattern, "{workspace_id}") || strings.Contains(r.Pattern, "{project_id}")) {
			routes = append(routes, r)
		}
	}
	return callsOf(t, f, params, routes)
}

// tokenRouteCalls returns a call of every route that takes an API token
// (api.TokenScope), as routeCalls does, those without a parameter of a
// workspace or a project included, such as the list of workspaces.
func tokenRouteCalls(t *testing.T, f *rolesFixture, params map[string]string) []routeCall {
	t.Helper()
	return callsOf(t, f, params, slices.Collect(maps.Keys(f.s.main.TokenScopes())))
}

// callsOf returns a call of each of routes, in their order, but the routes
// that archive the project last, with the values of params for the
// parameters of their paths, as routeCalls describes.
func callsOf(t *testing.T, f *rolesFixture, params map[string]string, routes []api.Route) []routeCall {
	t.Helper()
	doc := f.s.main.OpenAPI()
	// Archiving the project makes it read-only, so that every route walked
	// after it that changes the project would refuse the change, as an
	// upload does: it comes last.
	archives := func(r api.Route) bool { return strings.HasSuffix(r.Pattern, "/archive") }
	slices.SortFunc(routes, func(a, b api.Route) int {
		if archives(a) != archives(b) {
			if archives(a) {
				return 1
			}
			return -1
		}
		return strings.Compare(a.String(), b.String())
	})
	var out []routeCall
	for _, r := range routes {
		item := doc.Paths[r.Pattern]
		if item == nil || api.Operations(item)[r.Method] == nil {
			t.Errorf("%s is not in the OpenAPI document", r)
			continue
		}
		op := api.Operations(item)[r.Method]
		path, query := r.Pattern, url.Values{}
		for _, p := range op.Parameters {
			switch p.In {
			case "path":
				v, ok := params[p.Name]
				if !ok {
					t.Errorf("%s: the test has no value for the parameter %s; add one to params", r, p.Name)
					continue
				}
				path = strings.ReplaceAll(path, "{"+p.Name+"}", url.PathEscape(v))
			case "query":
				if p.Required {
					query.Set(p.Name, validValue(p.Schema))
				}
			}
		}
		if len(query) > 0 {
			path += "?" + query.Encode()
		}
		var body []byte
		if sample, ok := sampleBodies[r]; ok {
			body = sample(t, f, params)
		} else if op.RequestBody != nil {
			mt := op.RequestBody.Content["application/json"]
			if mt == nil || mt.Schema == nil {
				t.Errorf("%s takes a body that is not JSON", r)
				continue
			}
			body = jsonBody(t, sampleValue(t, doc.Components.Schemas, mt.Schema))
		}
		out = append(out, routeCall{route: r, capability: f.s.main.Routes()[r], path: path, body: body})
	}
	return out
}

// routeParams returns a value for each parameter of the paths of the
// fixture's routes: its workspace, and a membership, an invitation, a
// project, the owner's API token narrowed to the project, an asset of the
// project, which the owner uploads, and a board, a variable, a component
// type with an int attribute definition, a component of it, a node, a
// connection, an annotation, a playtest link, and the two boards of an edge between boards, of
// the project, which the fixture adds.
func routeParams(t *testing.T, f *rolesFixture) map[string]string {
	t.Helper()
	p := f.project(t, "")
	ct := f.componentType(t, p)
	return map[string]string{
		"workspace_id":      f.ws,
		"membership_id":     f.member(t, "editor"),
		"invite_id":         f.invite(t, "editor"),
		"project_id":        p,
		"token_id":          f.token(t, "owner", p),
		"asset_id":          upload(t, f.s.main, f.as["owner"], p, testPNG(t, 5, 5), http.StatusCreated).ID,
		"board_id":          f.board(t, p),
		"variable_id":       f.variable(t, p),
		"component_type_id": ct,
		"attribute_id":      f.attribute(t, p, ct),
		"component_id":      f.component(t, p, ct),
		"quest_id":          f.quest(t, p),
		"node_id":           f.node(t, p),
		"connection_id":     f.connection(t, p),
		"annotation_id":     f.annotation(t, p),
		"play_state_id":     f.playState(t, p),
		"snapshot_id":       f.snapshot(t, p),
		"link_id":           f.playtestLink(t, p),
		"export_id":         f.authoringExport(t, p),
		"import_id":         f.projectImport(t),
		"index":             "0",
		"from_board_id":     f.board(t, p),
		"to_board_id":       f.board(t, p),
		// No account has the notification, which the routes of the
		// notification centre answer with 404.
		"notification_id": ids.Encode(ids.Notification, ids.New()),
	}
}

// authoringExport returns the ID of a ready authoring export of the project
// p, which its owner asked for, and which nobody else reads.
// projectImport begins an import of a small archive, as the owner, and
// returns its ID.
func (f *rolesFixture) projectImport(t *testing.T) string {
	t.Helper()
	res := call(f.s.main, http.MethodPost, importsPath(f.ws), jsonBody(t, map[string]any{"file_name": "a.zip",
		"size_bytes": 10}), f.as["owner"].header(true))
	if res.status == http.StatusConflict {
		// The owner's import that an earlier walk of the routes began.
		if id, ok := res.details(t)["import_id"].(string); ok {
			return id
		}
	}
	if res.status != http.StatusCreated {
		t.Fatalf("begin an import: %d %s", res.status, res.body)
	}
	var i ProjectImportBody
	if err := json.Unmarshal(res.body, &i); err != nil {
		t.Fatal(err)
	}
	return i.ID
}

// workspaceExport returns the ID of a ready export of the fixture's workspace,
// which its owner asked for, or the one that is on its way, which it builds.
func (f *rolesFixture) workspaceExport(t *testing.T) string {
	t.Helper()
	if f.workspaceExportID != "" {
		return f.workspaceExportID
	}
	res := call(f.s.main, http.MethodPost, workspaceExportsPath(f.ws), nil, f.as["owner"].header(true))
	var id string
	switch res.status {
	case http.StatusConflict:
		// The owner's export that an earlier operation asked for.
		id, _ = res.details(t)["export_id"].(string)
	case http.StatusAccepted:
		var e WorkspaceExportBody
		if err := json.Unmarshal(res.body, &e); err != nil {
			t.Fatal(err)
		}
		id = e.ID
	}
	if id == "" {
		t.Fatalf("ask for a workspace export: %d %s", res.status, res.body)
	}
	if err := f.s.authoring.BuildWorkspaceExport(t.Context(), decode(t, ids.Workspace, f.ws),
		decode(t, ids.Job, id)); err != nil {
		t.Fatal(err)
	}
	f.workspaceExportID = id
	return id
}

func (f *rolesFixture) authoringExport(t *testing.T, p string) string {
	t.Helper()
	res := call(f.s.main, http.MethodPost, projectPath(p)+"/authoring-exports", jsonBody(t, map[string]any{}),
		f.as["owner"].header(true))
	if res.status != http.StatusAccepted {
		t.Fatalf("ask for an authoring export: %d %s", res.status, res.body)
	}
	var e AuthoringExportBody
	if err := json.Unmarshal(res.body, &e); err != nil {
		t.Fatal(err)
	}
	if err := f.s.authoring.Build(t.Context(), decode(t, ids.Workspace, f.ws), decode(t, ids.Job, e.ID)); err != nil {
		t.Fatal(err)
	}
	return e.ID
}

// auditEntriesOf returns how many entries of the fixture's workspace's audit
// log si's account is the actor of.
func auditEntriesOf(t *testing.T, f *rolesFixture, si signedIn) int {
	t.Helper()
	return countRows(t, f.d, `SELECT count(*) FROM audit_entry WHERE actor_user_id = $1::uuid
		AND workspace_id = $2::uuid`, decode(t, ids.User, si.body.UserID).String(),
		decode(t, ids.Workspace, f.ws).String())
}

// createAuthoringExportRoute asks for an authoring export, which a viewer may.
var createAuthoringExportRoute = api.Route{Method: http.MethodPost,
	Pattern: "/api/v1/projects/{project_id}/authoring-exports"}

// TestViewerReadsOnly walks every route of a workspace and of a project
// (routeCalls), and calls it as a viewer. Each route that changes something
// is refused with 403 insufficient_role, and each that reads answers 200,
// unless §5.6 keeps the read from viewers too (viewerReads), and nothing
// that the viewer did is in the audit log. A route with a parameter that the
// test has no value for fails, so that the route joins the test.
//
// Verifies: FR-TEN-03/AC3
func TestViewerReadsOnly(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	viewer := f.as["viewer"]
	var mutating, reads, exports int
	for _, c := range routeCalls(t, f, routeParams(t, f)) {
		r := c.route
		res := call(f.s.main, r.Method, c.path, c.body, viewer.header(r.Method != http.MethodGet))
		if r == restoreWorkspaceRoute {
			// The workspace's deletion is not pending, so there is none to
			// cancel, which the route answers its owners too with 404, as it
			// answers every other member while it is (FR-TEN-05 AC1).
			wantCode(t, "a viewer's "+r.String(), res, http.StatusNotFound, api.CodeNotFound)
			continue
		}
		if r.Method != http.MethodGet && !postReads[r] {
			mutating++
			wantCode(t, "a viewer's "+r.String(), res, http.StatusForbidden, api.CodeInsufficientRole)
			continue
		}
		reads++
		allowed, ok := viewerReads[c.capability]
		switch {
		case !ok:
			t.Errorf("%s requires %s, which viewerReads does not name; add it", r, c.capability)
		case c.capability == api.ReadProject && strings.Contains(r.Pattern, "{export_id}"):
			// An authoring export is read by the user who asked for it alone
			// (note N90), and the walk's is the owner's.
			wantCode(t, "a viewer's "+r.String()+" of the owner's export", res, http.StatusNotFound, api.CodeNotFound)
		case r == createAuthoringExportRoute:
			// §5.6 lets a viewer export, which a job then does.
			if res.status != http.StatusAccepted {
				t.Errorf("a viewer's %s: %d %s, want 202", r, res.status, res.body)
			}
			exports++
		case allowed && res.status != http.StatusOK:
			t.Errorf("a viewer's %s: %d %s, want 200", r, res.status, res.body)
		case !allowed:
			wantCode(t, "a viewer's "+r.String(), res, http.StatusForbidden, api.CodeInsufficientRole)
		}
	}
	// Guard against a walk that silently finds nothing.
	if mutating < 6 || reads < 3 {
		t.Errorf("the test tried %d routes that change something and %d that read", mutating, reads)
	}
	// The one thing that a viewer's reads record is asking for an export.
	if n := auditEntriesOf(t, f, viewer); n != exports || exports != 1 {
		t.Errorf("the workspace's audit log has %d entries of the viewer, and it asked for %d exports, want one of each",
			n, exports)
	}
}

// TestNoRoleNotFound walks every route of a workspace and of a project
// (routeCalls), and calls it as a signed-in user who is not a member of the
// workspace, and as a guest without a grant, whose role in it is none
// (§5.5): each route answers them with 404 not_found, never 403 or 500, so
// that it does not tell that the workspace or the project exists, but for
// the guest's list of the workspace's projects, which a membership allows,
// and which shows them none. Nothing that either did is in the audit log.
//
// Verifies: FR-TEN-04/AC6
func TestNoRoleNotFound(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	calls := routeCalls(t, f, routeParams(t, f))
	if len(calls) < 9 {
		t.Errorf("the test tried %d routes", len(calls))
	}
	for _, who := range []string{"none", "guest"} {
		si := f.as[who]
		for _, c := range calls {
			r := c.route
			res := call(f.s.main, r.Method, c.path, c.body, si.header(r.Method != http.MethodGet))
			where := fmt.Sprintf("%s, as %s", r, who)
			if who == "guest" && c.capability == api.ListProjects {
				if got := projectIDs(t, f.s.main, si, c.path); len(got) != 0 {
					t.Errorf("%s: lists %v, want none", where, got)
				}
				continue
			}
			wantCode(t, where, res, http.StatusNotFound, api.CodeNotFound)
		}
		if n := auditEntriesOf(t, f, si); n != 0 {
			t.Errorf("the workspace's audit log has %d entries of the %s, want none", n, who)
		}
	}
}

// commandCapabilities is the operation of the permission matrix that each
// type of command needs, by the kind of entity that the type is of, the part
// of its name before the dot: each row of §5.6 that the command endpoint
// carries, whose operations permissionMatrix tries with commands of these
// kinds.
var commandCapabilities = map[string]authz.Operation{
	"annotation":     authz.EditContent,
	"attribute":      authz.ManageVariablesAndComponents,
	"board":          authz.ManageBoards,
	"branch_output":  authz.EditContent,
	"clipboard":      authz.EditContent,
	"comment":        authz.Comment,
	"component":      authz.ManageVariablesAndComponents,
	"component_type": authz.ManageVariablesAndComponents,
	"connection":     authz.EditContent,
	"draft":          authz.RestoreDraft,
	"folder":         authz.ManageFolders,
	"node":           authz.EditContent,
	"play_state":     authz.EditContent,
	"project":        authz.ChangeProjectSettings,
	"quest":          authz.ManageVariablesAndComponents,
	"quest_task":     authz.ManageVariablesAndComponents,
	"validation":     authz.EditContent,
	"variable":       authz.ManageVariablesAndComponents,
}

// sessionOnlyCommands are the types of command that no API token may apply,
// with the operation that they need instead of their kind's: deleting a
// project to the trash and restoring it, which are the workspace's, as
// "Create/delete projects", and session-only, as their routes are (PRD
// FR-AUTH-04).
var sessionOnlyCommands = map[commands.Type]authz.Operation{
	"project.delete":  authz.ManageProjects,
	"project.restore": authz.ManageProjects,
}

// commandsOfOtherRows are the types of command that need another operation of
// the permission matrix than their kind's, which an API token may apply as it
// may their kind's: the host functions that a project declares, which its
// settings hold, but whose row is that of the variables and the components, as
// whoever writes the expressions declares what they call (PRD §5.6,
// FR-EXPR-05).
var commandsOfOtherRows = map[commands.Type]authz.Operation{
	"project.add_function":    authz.ManageVariablesAndComponents,
	"project.change_function": authz.ManageVariablesAndComponents,
	"project.delete_function": authz.ManageVariablesAndComponents,
}

// TestCommandAccess checks how every type of command that the server applies
// is authorised (PRD §5.6, FR-AUTH-04): the operation of the permission
// matrix that it needs, as commandCapabilities, commandsOfOtherRows, and
// sessionOnlyCommands say, the scope that an API token needs for it,
// project:write, as every command changes a project's draft, and whether only
// a session may apply it, so that a type that changes either, or is added of
// a kind that is not classified, fails here rather than pass the role and the
// token tests, which try a command of each row.
//
// Verifies: FR-TEN-03/AC1, FR-AUTH-04/AC6
func TestCommandAccess(t *testing.T) {
	t.Parallel()
	registry := newCommandRegistry()
	for _, typ := range registry.Types() {
		got, ok := registry.Access(typ)
		if !ok {
			t.Errorf("%s is a type of the registry that it has no access of", typ)
			continue
		}
		kind, _, _ := strings.Cut(string(typ), ".")
		want := commands.Access{Capability: commandCapabilities[kind], Scope: scope.ProjectWrite}
		if op, ok := commandsOfOtherRows[typ]; ok {
			want.Capability = op
		}
		if op, ok := sessionOnlyCommands[typ]; ok {
			want.Capability, want.SessionOnly = op, true
		}
		if want.Capability == "" {
			t.Errorf("%s is of the kind %q, which commandCapabilities does not classify", typ, kind)
			continue
		}
		if got != want {
			t.Errorf("%s is authorised as %+v, want %+v", typ, got, want)
		}
	}
	for _, listed := range []map[commands.Type]authz.Operation{commandsOfOtherRows, sessionOnlyCommands} {
		for typ := range listed {
			if _, ok := registry.Access(typ); !ok {
				t.Errorf("%s is not a type of the registry", typ)
			}
		}
	}
	if n := len(registry.Types()); n < 80 {
		t.Errorf("the registry has %d types", n)
	}
}
