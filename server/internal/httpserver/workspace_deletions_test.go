package httpserver

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/asset"
	"github.com/CyberCute-Studio/storycreep/server/internal/blob"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/isolationtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/role"
	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
	"github.com/CyberCute-Studio/storycreep/server/internal/workspace"
)

// The deletion of a workspace (PRD FR-TEN-05, FR-ASSET-01 AC3, plan note
// N117).

const deletedWorkspacesPath = workspacesPath + "/deleted"

// restoreWorkspaceRoute is the route that cancels a workspace's deletion.
var restoreWorkspaceRoute = api.Route{Method: http.MethodPost, Pattern: "/api/v1/workspaces/{workspace_id}/restore"}

func deleteWorkspacePath(ws, slug string) string {
	return workspacesPath + "/" + ws + "?confirm=" + url.QueryEscape(slug)
}

func restoreWorkspacePath(ws string) string { return workspacesPath + "/" + ws + "/restore" }

// deletedWorkspace is a workspace whose deletion is pending, as the API
// answers it.
type deletedWorkspace struct {
	ID              string    `json:"id"`
	Name            string    `json:"name"`
	Slug            string    `json:"slug"`
	DeletedAt       time.Time `json:"deleted_at"`
	HardDeleteAfter time.Time `json:"hard_delete_after"`
}

func deletedWorkspaceFrom(t *testing.T, res response) deletedWorkspace {
	t.Helper()
	var d deletedWorkspace
	if res.status != http.StatusOK || json.Unmarshal(res.body, &d) != nil {
		t.Fatalf("delete the workspace: %d %s", res.status, res.body)
	}
	return d
}

// deletedWorkspaces returns the deletions that si may cancel.
func deletedWorkspaces(t *testing.T, h http.Handler, si signedIn) []deletedWorkspace {
	t.Helper()
	var page struct {
		Items []deletedWorkspace `json:"items"`
	}
	res := call(h, http.MethodGet, deletedWorkspacesPath, nil, si.header(false))
	if res.status != http.StatusOK || json.Unmarshal(res.body, &page) != nil {
		t.Fatalf("list the deleted workspaces: %d %s", res.status, res.body)
	}
	return page.Items
}

// slugOf returns the slug of the workspace ws, which si reads.
func slugOf(t *testing.T, h http.Handler, si signedIn, ws string) string {
	t.Helper()
	return workspaceFrom(t, call(h, http.MethodGet, workspacesPath+"/"+ws, nil, si.header(false)), http.StatusOK).Slug
}

// deleteWorkspace deletes the workspace ws as its owner si.
func deleteWorkspace(t *testing.T, h http.Handler, si signedIn, ws string) deletedWorkspace {
	t.Helper()
	return deletedWorkspaceFrom(t, call(h, http.MethodDelete, deleteWorkspacePath(ws, slugOf(t, h, si, ws)), nil,
		si.header(true)))
}

// spareWorkspace adds a workspace of which each account of the fixture but
// the one with no role has the role that it has in the fixture's, for an
// operation that deletes it, and returns its ID and slug.
func (f *rolesFixture) spareWorkspace(t *testing.T) (string, string) {
	t.Helper()
	id := ids.New()
	// The end of a UUIDv7 is random, unlike its start, which is the time.
	slug := "spare-" + id.String()[24:]
	if _, err := f.admin.Exec(t.Context(), "INSERT INTO workspace (id, name, slug, plan_key) VALUES "+
		"($1, 'Spare', $2, 'unlimited')", id, slug); err != nil {
		t.Fatal(err)
	}
	ws := ids.Encode(ids.Workspace, id)
	for _, r := range matrixRoles {
		if r != "none" {
			join(t, f.d, f.as[r], ws, r)
		}
	}
	// The fixture's grants, as on each project of its own workspace, on a
	// project of this one, so that a guest or a viewer with an admin grant
	// there is refused the workspace's deletion (FR-TEN-04 AC4).
	if len(f.grants) > 0 {
		project := ids.New()
		if _, err := f.admin.Exec(t.Context(), `INSERT INTO project (id, workspace_id, name, settings)
			VALUES ($1, $2, 'Lighthouse', '{"default_locale": "en", "publish_min_role": "editor", "entry": {}}')`,
			project, id); err != nil {
			t.Fatal(err)
		}
		for r, g := range f.grants {
			tag, err := f.admin.Exec(t.Context(), `INSERT INTO project_grant
				(id, workspace_id, membership_id, project_id, role)
				SELECT $1, $2, id, $3, $4 FROM membership WHERE workspace_id = $2 AND user_id = $5`, ids.New(), id,
				project, g, decode(t, ids.User, f.as[r].body.UserID))
			if err != nil {
				t.Fatal(err)
			}
			if tag.RowsAffected() != 1 {
				t.Fatalf("the %s's grant on the spare workspace's project: %d rows, want 1", r, tag.RowsAffected())
			}
		}
	}
	return ws, slug
}

// auditOf returns the actions of the audit log of the workspace ws, oldest
// first, each with its actor, as "actor action", or "- action" for one without
// an actor.
func auditOf(t *testing.T, admin *pgx.Conn, ws ids.UUID) []string {
	t.Helper()
	rows, err := admin.Query(t.Context(), `SELECT coalesce(actor_user_id::text, '-') || ' ' || action
		FROM audit_entry WHERE workspace_id = $1 ORDER BY created_at, id`, ws)
	var out []string
	if err == nil {
		out, err = pgx.CollectRows(rows, pgx.RowTo[string])
	}
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// TestDeleteWorkspaceBlocksAccess checks that an owner's deletion of a
// workspace blocks every access to it at once: every route of the workspace
// and of its projects (routeCalls) answers every member, its owners too,
// with 404 not_found, as though it did not exist, but for the route by which
// an owner cancels the deletion, which answers every other member so too;
// every route that takes an API token answers the workspace's tokens as it
// answers a token that does not hold; and the workspace is no longer among
// its members' workspaces, but among the deletions that its owners may
// cancel. The deletion is in the audit log, and nothing that the members
// tried since.
//
// Verifies: FR-TEN-05/AC1, FR-TEN-07/AC2
func TestDeleteWorkspaceBlocksAccess(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	params := routeParams(t, f)
	calls := routeCalls(t, f, params)
	if len(calls) < 40 {
		t.Errorf("the test tried %d routes", len(calls))
	}
	owner := f.as["owner"]
	tokens := map[scope.Scope]CreatedAPITokenBody{}
	tokenCalls := tokenRouteCalls(t, f, params)
	for _, c := range tokenCalls {
		needed := f.s.main.TokenScopes()[c.route]
		if _, ok := tokens[needed]; !ok {
			tokens[needed] = makeToken(t, f.s.main, owner, workspaceTokensPath(f.ws), string(needed))
		}
	}
	read := tokens[scope.SnapshotRead]
	if res := call(f.s.main, http.MethodGet, workspacesPath+"/"+f.ws, nil, bearer(read.Secret)); res.status !=
		http.StatusOK {
		t.Fatalf("the token before the deletion: %d %s", res.status, res.body)
	}

	before := time.Now()
	d := deleteWorkspace(t, f.s.main, owner, f.ws)
	grace := d.HardDeleteAfter.Sub(d.DeletedAt)
	if d.ID != f.ws || d.DeletedAt.Before(before.Add(-time.Minute)) || grace != workspace.DefaultDeletionGrace {
		t.Errorf("the deletion is %+v, want one of %s now, with %s of grace", d, f.ws, workspace.DefaultDeletionGrace)
	}
	ws := decode(t, ids.Workspace, f.ws)
	entries := auditOf(t, f.admin, ws)
	if want := decode(t, ids.User, owner.body.UserID).String() + " workspace.delete"; entries[len(entries)-1] !=
		want {
		t.Errorf("the audit log ends with %q, want %q", entries[len(entries)-1], want)
	}

	for _, r := range matrixRoles {
		si := f.as[r]
		for _, c := range calls {
			if r == "owner" && c.route == restoreWorkspaceRoute {
				continue
			}
			res := call(f.s.main, c.route.Method, c.path, c.body, si.header(c.route.Method != http.MethodGet))
			wantCode(t, fmt.Sprintf("%s, as %s", c.route, r), res, http.StatusNotFound, api.CodeNotFound)
		}
		if got := itemIDs(t, f.s.main, si.header(false), workspacesPath); slices.Contains(got, f.ws) {
			t.Errorf("the %s's workspaces are %v, with the deleted one", r, got)
		}
		var cancellable []string
		for _, d := range deletedWorkspaces(t, f.s.main, si) {
			cancellable = append(cancellable, d.ID)
		}
		if want := []string{}; r == "owner" {
			want = []string{f.ws}
			if !slices.Equal(cancellable, want) {
				t.Errorf("the owner may cancel %v, want %v", cancellable, want)
			}
		} else if len(cancellable) != 0 {
			t.Errorf("the %s may cancel %v, want none", r, cancellable)
		}
	}
	for _, c := range tokenCalls {
		tok := tokens[f.s.main.TokenScopes()[c.route]]
		res := call(f.s.main, c.route.Method, c.path, c.body, bearer(tok.Secret))
		wantCode(t, c.route.String()+" with a token of the workspace", res, http.StatusUnauthorized,
			api.CodeUnauthenticated)
	}
	if got := auditOf(t, f.admin, ws); !slices.Equal(got, entries) {
		t.Errorf("the audit log is\n%v\nafter the members' requests, want\n%v", got, entries)
	}
}

// TestRestoreKeepsAnOwner checks that an instance admin acting as an owner
// (STORYCREEP_INSTANCE_ADMIN_ACCESS) is refused the cancellation of a
// workspace's deletion with 409 last_owner, restoring nothing, when its sole
// owner deleted it and then their own account, whose hard deletion would
// leave it without an owner; and that it restores the workspace once the
// owner's account deletion is cancelled.
func TestRestoreKeepsAnOwner(t *testing.T) {
	t.Parallel()
	s, d, admin := setUpWithAdmin(t, map[string]string{"STORYCREEP_INSTANCE_ADMIN_ACCESS": "on"})
	h := s.main
	jo := newNamedAccount(t, h, "jo@example.com", "Jo")
	res := send(h, http.MethodPost, workspacesPath, jsonBody(t, map[string]string{"name": "Harbour"}), "",
		jo.header(true))
	var ws workspaceBody
	if res.status != http.StatusCreated || json.Unmarshal(res.body, &ws) != nil {
		t.Fatalf("create a workspace: %d %s", res.status, res.body)
	}
	mo := newNamedAccount(t, h, "mo@example.com", "Mo")
	if _, err := s.workspaces.Grant(context.Background(), decode(t, ids.Workspace, ws.ID),
		decode(t, ids.User, mo.body.UserID), role.Editor); err != nil {
		t.Fatal(err)
	}
	// The workspace's pending deletion holds the account's deletion back no
	// more (FR-GDPR-02 AC4).
	deleteWorkspace(t, h, jo, ws.ID)
	link := deleteAccount(t, h, jo)

	if got := deletedWorkspaces(t, h, admin); !slices.ContainsFunc(got, func(w deletedWorkspace) bool {
		return w.ID == ws.ID
	}) {
		t.Fatalf("the instance admin may cancel %v, without the workspace", got)
	}
	res = call(h, http.MethodPost, restoreWorkspacePath(ws.ID), nil, admin.header(true))
	wantCode(t, "restore a workspace whose every owner's account is being deleted", res, http.StatusConflict,
		api.CodeLastOwner)
	if !strings.Contains(string(res.body), "Cancel the deletion of an owner's account first") {
		t.Errorf("the refusal does not say what to do: %s", res.body)
	}
	if n := countRows(t, d, "SELECT count(*) FROM workspace WHERE id = $1 AND status = 'pending_deletion'",
		decode(t, ids.Workspace, ws.ID)); n != 1 {
		t.Errorf("the refused restore changed the workspace")
	}

	if res := cancelAccountDeletion(t, h, cancelToken(t, link.CancelURL)); res.status != http.StatusOK {
		t.Fatalf("cancel the account's deletion: %d %s", res.status, res.body)
	}
	if res := call(h, http.MethodPost, restoreWorkspacePath(ws.ID), nil, admin.header(true)); res.status !=
		http.StatusOK {
		t.Errorf("restore the workspace once its owner keeps their account: %d %s", res.status, res.body)
	}
}

// TestDeleteWorkspaceConfirmation checks that a deletion whose confirm is not
// the workspace's slug is refused with 422 at the query's confirm, and one
// without it so too, and deletes nothing, and that a second deletion is
// answered with 404, as the workspace is not found any longer.
func TestDeleteWorkspaceConfirmation(t *testing.T) {
	t.Parallel()
	s, owner, ws := inviteServerOwner(t)
	slug := slugOf(t, s.main, owner, ws)
	for name, path := range map[string]string{
		"another slug": deleteWorkspacePath(ws, slug+"-x"),
		"its name":     deleteWorkspacePath(ws, "Studio"),
		"no slug":      workspacesPath + "/" + ws,
	} {
		res := call(s.main, http.MethodDelete, path, nil, owner.header(true))
		wantCode(t, name, res, http.StatusUnprocessableEntity, api.CodeValidationFailed)
		var e struct {
			Error struct {
				Details struct {
					Errors []api.Problem `json:"errors"`
				} `json:"details"`
			} `json:"error"`
		}
		if json.Unmarshal(res.body, &e) != nil || len(e.Error.Details.Errors) != 1 ||
			e.Error.Details.Errors[0].Location != "query.confirm" {
			t.Errorf("%s: %s, want a problem of query.confirm", name, res.body)
		}
	}
	if res := call(s.main, http.MethodGet, workspacesPath+"/"+ws, nil, owner.header(false)); res.status !=
		http.StatusOK {
		t.Fatalf("the workspace after the refusals: %d %s", res.status, res.body)
	}
	deleteWorkspace(t, s.main, owner, ws)
	res := call(s.main, http.MethodDelete, deleteWorkspacePath(ws, slug), nil, owner.header(true))
	wantCode(t, "a second deletion", res, http.StatusNotFound, api.CodeNotFound)
}

// inviteServerOwner returns a server with a workspace, its owner, and the
// workspace's ID.
func inviteServerOwner(t *testing.T) (*server, signedIn, string) {
	t.Helper()
	s, _, owner, ws := inviteServer(t, "open", nil)
	return s, owner, ws
}

// TestRestoreWorkspace checks that an owner who cancels a workspace's
// deletion gets it back with everything that it held: its projects, their
// content and files, its members, and its API tokens, which every read
// answers as it did before the deletion, while no other member may cancel
// it, and no owner once its grace period has passed, nor a guest or a
// viewer with an admin grant on a project of the workspace, whom no grant
// lets do what the workspace's role authorises (FR-TEN-04 AC4). The
// cancellation is in the audit log.
//
// Verifies: FR-TEN-05/AC3, FR-TEN-07/AC2, FR-TEN-04/AC4
func TestRestoreWorkspace(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	owner := f.as["owner"]
	f.grants = map[string]string{"guest": "admin", "viewer": "admin"}
	p := f.project(t, "")
	board := f.board(t, p)
	node := f.node(t, p)
	a := upload(t, f.s.main, owner, p, testPNG(t, 7, 5), http.StatusCreated)
	tok := makeToken(t, f.s.main, owner, workspaceTokensPath(f.ws), string(scope.SnapshotRead))
	reads := []string{
		workspacesPath + "/" + f.ws,
		membersPath(f.ws),
		projectsPath(f.ws),
		projectPath(p),
		projectPath(p) + "/boards/" + board,
		projectPath(p) + "/nodes/" + node,
		assetURL(a) + "/content",
	}
	read := func() map[string]string {
		out := map[string]string{}
		for _, path := range reads {
			res := call(f.s.main, http.MethodGet, path, nil, owner.header(false))
			out[path] = fmt.Sprintf("%d %s", res.status, res.body)
		}
		return out
	}
	want := read()
	for path, got := range want {
		if got[:3] != "200" {
			t.Fatalf("%s before the deletion: %s", path, got)
		}
	}

	deleteWorkspace(t, f.s.main, owner, f.ws)
	for _, r := range []string{"admin", "editor", "viewer", "guest", "none"} {
		res := call(f.s.main, http.MethodPost, restoreWorkspacePath(f.ws), nil, f.as[r].header(true))
		wantCode(t, "a cancellation by the "+r, res, http.StatusNotFound, api.CodeNotFound)
	}
	got := workspaceFrom(t, call(f.s.main, http.MethodPost, restoreWorkspacePath(f.ws), nil, owner.header(true)),
		http.StatusOK)
	if got.ID != f.ws || got.Role != "owner" {
		t.Errorf("the cancellation answers %+v", got)
	}
	if after := read(); !maps.Equal(after, want) {
		t.Errorf("the reads after the cancellation are\n%v\nwant\n%v", after, want)
	}
	if res := call(f.s.main, http.MethodGet, workspacesPath+"/"+f.ws, nil, bearer(tok.Secret)); res.status !=
		http.StatusOK {
		t.Errorf("the token after the cancellation: %d %s", res.status, res.body)
	}
	if got := deletedWorkspaces(t, f.s.main, owner); len(got) != 0 {
		t.Errorf("the owner may cancel %v once the deletion is cancelled", got)
	}
	entries := auditOf(t, f.admin, decode(t, ids.Workspace, f.ws))
	if want := decode(t, ids.User, owner.body.UserID).String() + " workspace.restore"; entries[len(entries)-1] !=
		want {
		t.Errorf("the audit log ends with %q, want %q", entries[len(entries)-1], want)
	}
	res := call(f.s.main, http.MethodPost, restoreWorkspacePath(f.ws), nil, owner.header(true))
	wantCode(t, "a cancellation of no deletion", res, http.StatusNotFound, api.CodeNotFound)

	// Once the grace period has passed, the deletion is the job's.
	deleteWorkspace(t, f.s.main, owner, f.ws)
	if _, err := f.admin.Exec(t.Context(), `UPDATE workspace SET hard_delete_after = now() - interval '1 second'
		WHERE id = $1`, decode(t, ids.Workspace, f.ws)); err != nil {
		t.Fatal(err)
	}
	res = call(f.s.main, http.MethodPost, restoreWorkspacePath(f.ws), nil, owner.header(true))
	wantCode(t, "a cancellation after the grace period", res, http.StatusNotFound, api.CodeNotFound)
	if got := deletedWorkspaces(t, f.s.main, owner); len(got) != 0 {
		t.Errorf("the owner may cancel %v once the grace period has passed", got)
	}
}

// tenantColumns returns each column that refers to a workspace, of every
// table of the public schema, as "table.column": every workspace_id, which
// every tenant table has (FR-TEN-01 AC1), audit_entry's among them, and every
// column of a foreign key to the workspace table, which a table that is not a
// tenant table could have, so that the test finds every row that refers to a
// workspace.
func tenantColumns(t *testing.T, admin *pgx.Conn) [][2]string {
	t.Helper()
	rows, err := admin.Query(t.Context(), `SELECT c.relname::text, a.attname::text FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid
		WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND a.attname = 'workspace_id' AND NOT a.attisdropped
		UNION
		SELECT c.conrelid::regclass::text, a.attname::text FROM pg_constraint c
		JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
		WHERE c.contype = 'f' AND c.confrelid = 'workspace'::regclass AND cardinality(c.conkey) = 1
		ORDER BY 1, 2`)
	var out [][2]string
	if err == nil {
		out, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) ([2]string, error) {
			var c [2]string
			err := r.Scan(&c[0], &c[1])
			return c, err
		})
	}
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// rowsOf returns how many rows of each of columns refer to the workspace ws.
func rowsOf(t *testing.T, admin *pgx.Conn, columns [][2]string, ws ids.UUID) map[string]int64 {
	t.Helper()
	out := map[string]int64{}
	for _, c := range columns {
		var n int64
		if err := admin.QueryRow(t.Context(), fmt.Sprintf("SELECT count(*) FROM %s WHERE %s = $1",
			pgx.Identifier{c[0]}.Sanitize(), pgx.Identifier{c[1]}.Sanitize()), ws).Scan(&n); err != nil {
			t.Fatal(err)
		}
		out[c[0]+"."+c[1]] = n
	}
	return out
}

// TestWorkspaceHardDeletion seeds two workspaces with a row of every tenant
// table, files in the assets' store, and imported identities, one of whose
// accounts the other workspace's identity is too, and checks that once the
// deletion of one of them has outlived its grace period, the hard-deletion
// job leaves no row that refers to it in any table but audit_entry, whose
// entries it keeps, and no file of it in the store, deletes the accounts of
// its imported identities but the one that the other workspace's identity is,
// and records that in the audit log, without touching anything of the other
// workspace, nor of a third whose grace period has not passed; that a run
// whose last pass over the workspace's files fails, once its rows are
// deleted, as a store that fails then would, counts the workspace all the
// same, and leaves it recorded, so that the next run deletes the files that a
// job stored meanwhile, but keeps it, and its directories, while a job may yet
// store one; and that a run once that time has passed deletes nothing,
// forgets it, and removes its directories. The store is the local driver's, whose listing and
// deletion the S3 driver's shared tests hold it to (package blobtest).
//
// Verifies: FR-TEN-05/AC2, FR-ASSET-01/AC3, FR-TEN-07/AC2
func TestWorkspaceHardDeletion(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dir := t.TempDir()
	s, d := readyServer(t, map[string]string{"STORYCREEP_ASSET_STORAGE": dir})
	openMaintenance(t, s, d)
	f := isolationtest.New(t, d, isolationtest.Tables)
	admin := d.Admin(t)
	a, b := f.A, f.B
	waiting := ids.New()
	if _, err := admin.Exec(ctx, "INSERT INTO workspace (id, name, slug, plan_key, status, deleted_at, "+
		"hard_delete_after) VALUES ($1, 'Waiting', $2, 'unlimited', 'pending_deletion', now(), now() + interval "+
		"'1 day')", waiting, "waiting-"+waiting.String()[:8]); err != nil {
		t.Fatal(err)
	}

	// The accounts of the identities, as an import makes them, and one that
	// both workspaces' identities are.
	shared, err := isolationtest.NewUser(ctx, admin)
	if err != nil {
		t.Fatal(err)
	}
	for _, w := range []*isolationtest.Workspace{a, b} {
		if _, err := admin.Exec(ctx, "INSERT INTO imported_user (workspace_id, source_user_id, display_name, "+
			"user_id) VALUES ($1, $2, 'Shared', $3)", w.ID, ids.New(), shared); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := admin.Exec(ctx, `UPDATE "user" SET status = 'imported' WHERE id = ANY($1::uuid[])`,
		[]string{a.Rows["imported_user"].String(), b.Rows["imported_user"].String(), shared.String()}); err != nil {
		t.Fatal(err)
	}

	// More of A's files than a batch of the deletion holds, of each kind of
	// key, and two of B's.
	store, err := s.assets.Storage().Store(ctx)
	if err != nil {
		t.Fatal(err)
	}
	put := func(w ids.UUID, n int) []string {
		var keys []string
		for i := range n {
			sum := sha256.Sum256(fmt.Appendf(nil, "%s %d", w, i))
			suffix := []string{".png", ".thumb.webp", ".export.zip", ".workspace-export.zip", ".import.part"}[i%5]
			key := w.String() + "/" + hex.EncodeToString(sum[:]) + suffix
			if err := store.Put(ctx, key, []byte("file"), "application/octet-stream"); err != nil {
				t.Fatal(err)
			}
			keys = append(keys, key)
		}
		return keys
	}
	put(a.ID, 300)
	// In the order of the keys, as the store lists them.
	bKeys := put(b.ID, 2)
	slices.Sort(bKeys)
	list := func(w ids.UUID) []string {
		var keys []string
		if err := store.List(ctx, w.String()+"/", "", func(i blob.Info) error {
			keys = append(keys, i.Key)
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		return keys
	}

	columns := tenantColumns(t, admin)
	beforeA, beforeB := rowsOf(t, admin, columns, a.ID), rowsOf(t, admin, columns, b.ID)
	var seeded int64
	for c, n := range beforeA {
		if n == 0 || beforeB[c] == 0 {
			t.Errorf("%s has %d rows of A and %d of B: seed every tenant table (isolationtest.Tables)", c, n,
				beforeB[c])
		}
		if c != "audit_entry.workspace_id" {
			seeded += n
		}
	}
	if len(columns) < 40 {
		t.Errorf("the test found %d columns that refer to a workspace", len(columns))
	}

	if _, err := admin.Exec(ctx, "UPDATE workspace SET status = 'pending_deletion', deleted_at = now() - interval "+
		"'31 days', hard_delete_after = now() - interval '1 second' WHERE id = $1", a.ID); err != nil {
		t.Fatal(err)
	}
	failing := &blobsFailingAfter{Blobs: s.assets.WorkspaceBlobs(), workspace: a.ID}
	purged, err := workspace.Purge(ctx, d.Open(t), s.maintenance, failing)
	if !errors.Is(err, errStoreFailed) || purged != 1 {
		t.Fatalf("Purge = %d, %v, want 1 and the store's failure", purged, err)
	}

	afterA, afterB := rowsOf(t, admin, columns, a.ID), rowsOf(t, admin, columns, b.ID)
	for _, c := range columns {
		name := c[0] + "." + c[1]
		switch {
		case name == "audit_entry.workspace_id":
			if afterA[name] != beforeA[name]+1 {
				t.Errorf("A has %d entries of the audit log, want its %d and the deletion's", afterA[name],
					beforeA[name])
			}
		case afterA[name] != 0:
			t.Errorf("%s has %d rows of A once it is deleted", name, afterA[name])
		}
		if afterB[name] != beforeB[name] {
			t.Errorf("%s has %d rows of B, want its %d", name, afterB[name], beforeB[name])
		}
	}
	var workspaces []ids.UUID
	if rows, err := admin.Query(ctx, "SELECT id FROM workspace WHERE id = ANY($1::uuid[]) ORDER BY id",
		[]string{a.ID.String(), b.ID.String(), waiting.String()}); err != nil {
		t.Fatal(err)
	} else if workspaces, err = pgx.CollectRows(rows, pgx.RowTo[ids.UUID]); err != nil {
		t.Fatal(err)
	}
	want := []ids.UUID{b.ID, waiting}
	slices.SortFunc(want, func(x, y ids.UUID) int { return bytes.Compare(x[:], y[:]) })
	if !slices.Equal(workspaces, want) {
		t.Errorf("the workspaces left are %v, want B and the one that waits, %v", workspaces, want)
	}
	if got := list(a.ID); len(got) != 0 {
		t.Errorf("the store holds %d of A's files, as %q", len(got), got[0])
	}
	if got := list(b.ID); !slices.Equal(got, bKeys) {
		t.Errorf("the store holds %v of B's files, want %v", got, bKeys)
	}

	accounts := map[string]bool{}
	users := map[string]ids.UUID{
		"A's identity":        a.Rows["imported_user"],
		"B's identity":        b.Rows["imported_user"],
		"the shared identity": shared,
		"A's user":            a.UserID,
	}
	for name, id := range users {
		var n int
		if err := admin.QueryRow(ctx, `SELECT count(*) FROM "user" WHERE id = $1`, id).Scan(&n); err != nil {
			t.Fatal(err)
		}
		accounts[name] = n == 1
	}
	if want := map[string]bool{"A's identity": false, "B's identity": true, "the shared identity": true,
		"A's user": true}; fmt.Sprint(accounts) != fmt.Sprint(want) {
		t.Errorf("the accounts left are %v, want %v", accounts, want)
	}

	var actor, subject *string
	var metadata map[string]any
	if err := admin.QueryRow(ctx, `SELECT actor_user_id::text, subject_id::text, metadata FROM audit_entry
		WHERE workspace_id = $1 AND action = 'workspace.purge'`, a.ID).Scan(&actor, &subject, &metadata); err != nil {
		t.Fatal(err)
	}
	if actor != nil || subject == nil || *subject != a.ID.String() ||
		fmt.Sprint(metadata) != fmt.Sprint(map[string]any{"rows": float64(seeded + 1), "accounts": float64(1)}) {
		t.Errorf("the deletion's entry has the actor %v, the subject %v, and the metadata %v, want none, A, and "+
			"%d rows and 1 account", actor, subject, metadata, seeded+1)
	}

	// A file that a job of A stored after its files were deleted, which the
	// next run deletes, as the deletion's record keeps A.
	recorded := func() int {
		var n int
		if err := admin.QueryRow(ctx, "SELECT count(*) FROM purged_workspace WHERE id = $1", a.ID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := recorded(); n != 1 {
		t.Errorf("A is recorded as deleted %d times, want once", n)
	}
	put(a.ID, 1)
	if purged, err := workspace.Purge(ctx, d.Open(t), s.maintenance, s.assets.WorkspaceBlobs()); err != nil ||
		purged != 0 {
		t.Errorf("a second run: Purge = %d, %v, want 0", purged, err)
	}
	if got := list(a.ID); len(got) != 0 {
		t.Errorf("the store holds %q of A once the second run has ended", got)
	}
	// A job that was running as A's rows were deleted may yet store a file,
	// so A stays recorded until the deletion is two hours old.
	if n := recorded(); n != 1 {
		t.Errorf("A is forgotten as soon as its files are all deleted, while a job of it may yet store one")
	}
	directories := func(wantA bool) {
		t.Helper()
		for w, want := range map[ids.UUID]bool{a.ID: wantA, b.ID: true} {
			if _, err := os.Stat(filepath.Join(dir, w.String())); (err == nil) != want {
				t.Errorf("the directory of %s: %v, want it to exist: %v", w, err, want)
			}
		}
	}
	directories(true)
	if _, err := admin.Exec(ctx, "UPDATE purged_workspace SET purged_at = now() - interval '3 hours' WHERE id = $1",
		a.ID); err != nil {
		t.Fatal(err)
	}
	if purged, err := workspace.Purge(ctx, d.Open(t), s.maintenance, s.assets.WorkspaceBlobs()); err != nil ||
		purged != 0 {
		t.Errorf("a third run: Purge = %d, %v, want 0", purged, err)
	}
	if n := recorded(); n != 0 {
		t.Errorf("A is still recorded as deleted once its files are all deleted, three hours after its rows")
	}
	directories(false)
}

// errStoreFailed is the failure of blobsFailingAfter.
var errStoreFailed = errors.New("the store failed")

// blobsFailingAfter deletes workspaces' blobs as Blobs does, but fails to
// delete those of workspace once it has deleted them once, as a store that
// fails once the workspace's rows are deleted would.
type blobsFailingAfter struct {
	workspace.Blobs
	workspace ids.UUID
	calls     int
}

func (f *blobsFailingAfter) DeleteWorkspaceBlobs(ctx context.Context, id ids.UUID, more func() bool) (bool, error) {
	if id == f.workspace {
		if f.calls++; f.calls > 1 {
			return false, errStoreFailed
		}
	}
	return f.Blobs.DeleteWorkspaceBlobs(ctx, id, more)
}

// TestWorkspaceHardDeletionKeepsAnotherStore checks that the hard-deletion
// job deletes nothing of a due workspace, neither its files nor its rows,
// while the assets' store belongs to another database, as one whose copy
// this one is, which the store's owner blob names, and ends its run as the
// orphan reconciliation does, so that two instances never delete each
// other's files.
func TestWorkspaceHardDeletionKeepsAnotherStore(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, d := readyServer(t, nil)
	openMaintenance(t, s, d)
	admin := d.Admin(t)
	ws := ids.New()
	if _, err := admin.Exec(ctx, "INSERT INTO workspace (id, name, slug, plan_key, status, deleted_at, "+
		"hard_delete_after) VALUES ($1, 'Due', $2, 'unlimited', 'pending_deletion', now() - interval '31 days', "+
		"now() - interval '1 second')", ws, "due-"+ws.String()[24:]); err != nil {
		t.Fatal(err)
	}
	store, err := s.assets.Storage().Store(ctx)
	if err != nil {
		t.Fatal(err)
	}
	key := ws.String() + "/" + strings.Repeat("ab", 32) + ".png"
	// The owner blob as another database's reconciliation writes it, just
	// now: its identity and its token.
	for k, data := range map[string]string{key: "file", asset.OwnerKey: "another-database its-token\n"} {
		if err := store.Put(ctx, k, []byte(data), "application/octet-stream"); err != nil {
			t.Fatal(err)
		}
	}
	purged, err := workspace.Purge(ctx, d.Open(t), s.maintenance, s.assets.WorkspaceBlobs())
	var owner *asset.OwnerError
	if purged != 0 || !errors.As(err, &owner) || owner.Owner != "another-database" {
		t.Errorf("Purge = %d, %v, want 0 and the store's owner", purged, err)
	}
	if _, err := store.Stat(ctx, key); err != nil {
		t.Errorf("the workspace's file: %v", err)
	}
	var n int
	if err := admin.QueryRow(ctx, "SELECT count(*) FROM workspace WHERE id = $1", ws).Scan(&n); err != nil || n != 1 {
		t.Errorf("the workspace's rows: %d, %v", n, err)
	}
}
