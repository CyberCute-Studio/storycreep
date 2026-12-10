package httpserver

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/account"
	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/blob"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/workspace"
)

// The deletion of an account (PRD FR-GDPR-02, plan note N118).

const (
	accountDeletionPath       = "/api/v1/auth/account-deletion"
	cancelAccountDeletionPath = accountDeletionPath + "/cancel"
)

// workspaceRef is a workspace that the routes of an account's deletion name,
// and whether an instance admin suspended it, which a refusal of sole_owner
// says.
type workspaceRef struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Slug      string `json:"slug"`
	Suspended bool   `json:"suspended"`
}

// accountDeletion is an account whose deletion is pending, as the API
// answers it.
type accountDeletion struct {
	DeletedAt       time.Time      `json:"deleted_at"`
	HardDeleteAfter time.Time      `json:"hard_delete_after"`
	CancelURL       string         `json:"cancel_url"`
	Workspaces      []workspaceRef `json:"workspaces"`
}

// requestAccountDeletion asks to delete the account of si, with password.
func requestAccountDeletion(t *testing.T, h http.Handler, si signedIn, password string) response {
	t.Helper()
	return call(h, http.MethodPost, accountDeletionPath, jsonBody(t, map[string]string{"current_password": password}),
		si.header(true))
}

// deleteAccount deletes the account of si, which must succeed.
func deleteAccount(t *testing.T, h http.Handler, si signedIn) accountDeletion {
	t.Helper()
	res := requestAccountDeletion(t, h, si, testPassword)
	var d accountDeletion
	if res.status != http.StatusOK || json.Unmarshal(res.body, &d) != nil {
		t.Fatalf("delete the account: %d %s", res.status, res.body)
	}
	return d
}

// cancelToken returns the token of a link that cancels an account's deletion.
func cancelToken(t *testing.T, url string) string {
	t.Helper()
	token, ok := strings.CutPrefix(url, "http://localhost:8080/app/cancel-deletion#token=")
	if !ok || token == "" {
		t.Fatalf("the link that cancels the deletion is %q", url)
	}
	return token
}

// cancelAccountDeletion cancels a deletion with the token of its link,
// without a session.
func cancelAccountDeletion(t *testing.T, h http.Handler, token string) response {
	t.Helper()
	return call(h, http.MethodPost, cancelAccountDeletionPath, jsonBody(t, map[string]string{"token": token}), nil)
}

// soleOwnerOf returns the workspaces that a 409 sole_owner names.
func soleOwnerOf(t *testing.T, res response) []workspaceRef {
	t.Helper()
	wantCode(t, "the deletion of a sole owner's account", res, http.StatusConflict, api.CodeSoleOwner)
	var env struct {
		Error struct {
			Details struct {
				Workspaces []workspaceRef `json:"workspaces"`
			} `json:"details"`
		} `json:"error"`
	}
	if err := json.Unmarshal(res.body, &env); err != nil {
		t.Fatal(err)
	}
	return env.Error.Details.Workspaces
}

// accountAudit returns the actions of the audit log that belong to no
// workspace and whose actor or subject is the account id, oldest first, as
// "action result".
func accountAudit(t *testing.T, admin *pgx.Conn, id ids.UUID) []string {
	t.Helper()
	rows, err := admin.Query(t.Context(), `SELECT action || ' ' || result FROM audit_entry
		WHERE workspace_id IS NULL AND (actor_user_id = $1 OR subject_id = $1)
			AND action NOT IN ('auth.login', 'auth.session_revoke') ORDER BY created_at, id`, id)
	var out []string
	if err == nil {
		out, err = pgx.CollectRows(rows, pgx.RowTo[string])
	}
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// personalWorkspaces returns the workspaces of which the account id is the
// only member, as its personal workspace, in the order of their IDs.
func personalWorkspaces(t *testing.T, admin *pgx.Conn, id ids.UUID) []string {
	t.Helper()
	rows, err := admin.Query(t.Context(), `SELECT m.workspace_id FROM membership m WHERE m.user_id = $1
		AND NOT EXISTS (SELECT FROM membership o WHERE o.workspace_id = m.workspace_id AND o.user_id <> $1)
		ORDER BY m.workspace_id`, id)
	var list []ids.UUID
	if err == nil {
		list, err = pgx.CollectRows(rows, pgx.RowTo[ids.UUID])
	}
	if err != nil {
		t.Fatal(err)
	}
	out := make([]string, len(list))
	for i, w := range list {
		out[i] = ids.Encode(ids.Workspace, w)
	}
	return out
}

func refIDs(list []workspaceRef) []string {
	out := make([]string, len(list))
	for i, w := range list {
		out[i] = w.ID
	}
	return out
}

// TestDeleteAccount checks that a user deletes their account with its
// password, which signs it out everywhere and refuses its sign-ins and API
// tokens at once, deletes with it the workspace of which the user is the only
// member, and gives a link that cancels the deletion without signing in,
// which gives back the account and the workspace, once, and only until the
// grace period ends; that a wrong password deletes nothing; and that the audit
// log records each step, and the link is emailed.
//
// Verifies: FR-GDPR-02/AC3, FR-TEN-07/AC2
func TestDeleteAccount(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, d, owner, ws := inviteServer(t, "open", nil)
	openMaintenance(t, s, d)
	h, admin := s.main, d.Admin(t)
	jo := newNamedAccount(t, h, "jo@example.com", "Jo")
	join(t, d, jo, ws, "editor")
	other := signIn(t, h, "jo@example.com")
	u := decode(t, ids.User, jo.body.UserID)
	tok := makeToken(t, h, jo, workspaceTokensPath(ws), "snapshot:read")
	personal := personalWorkspaces(t, admin, u)
	if len(personal) != 1 {
		t.Fatalf("Jo is the only member of %v, want their personal workspace", personal)
	}

	res := requestAccountDeletion(t, h, jo, "not the password at all")
	wantCode(t, "a wrong password", res, http.StatusForbidden, api.CodeWrongPassword)
	if res := call(h, http.MethodGet, sessionPath, nil, jo.header(false)); res.status != http.StatusOK {
		t.Fatalf("the session after a wrong password: %d %s", res.status, res.body)
	}

	res = requestAccountDeletion(t, h, jo, testPassword)
	var first accountDeletion
	if res.status != http.StatusOK || json.Unmarshal(res.body, &first) != nil {
		t.Fatalf("delete the account: %d %s", res.status, res.body)
	}
	if !clears(t, res.header) {
		t.Error("the deletion does not clear the session cookie")
	}
	if got := first.HardDeleteAfter.Sub(first.DeletedAt); got != account.DeletionGrace {
		t.Errorf("the grace period is %s, want %s", got, account.DeletionGrace)
	}
	if got := refIDs(first.Workspaces); !slices.Equal(got, personal) {
		t.Errorf("the workspaces deleted with the account are %v, want %v", got, personal)
	}
	for name, si := range map[string]signedIn{"the deleting session": jo, "the other session": other} {
		res := call(h, http.MethodGet, sessionPath, nil, si.header(false))
		wantCode(t, name+" after the deletion", res, http.StatusUnauthorized, api.CodeUnauthenticated)
	}
	res = send(h, http.MethodPost, loginPath, credentials(t, "jo@example.com", testPassword), "", nil)
	wantCode(t, "a sign-in after the deletion", res, http.StatusUnauthorized, api.CodeInvalidCredentials)
	if res := call(h, http.MethodGet, workspacesPath+"/"+ws, nil, bearer(tok.Secret)); res.status !=
		http.StatusUnauthorized {
		t.Errorf("the account's token after the deletion: %d %s", res.status, res.body)
	}
	if res := call(h, http.MethodGet, workspacesPath+"/"+personal[0], nil, owner.header(false)); res.status !=
		http.StatusNotFound {
		t.Errorf("the personal workspace after the deletion: %d %s", res.status, res.body)
	}
	// The owner's workspace keeps Jo as a member until the hard deletion.
	if got := membershipOf(t, membersOf(t, h, owner, ws), jo); got == "" {
		t.Error("Jo is no longer a member of the owner's workspace")
	}

	token := cancelToken(t, first.CancelURL)
	tampered := token[:len(token)-2] + map[bool]string{true: "AA", false: "AB"}[!strings.HasSuffix(token, "AA")]
	for name, bad := range map[string]string{"a tampered token": tampered, "another account's": token[:10] +
		strings.Repeat("A", 12) + token[22:], "a short one": token[:40], "not base64url": strings.Repeat("*", 64)} {
		wantCode(t, name, cancelAccountDeletion(t, h, bad), http.StatusBadRequest, api.CodeTokenInvalid)
	}

	res = cancelAccountDeletion(t, h, token)
	var restored struct {
		Email      string         `json:"email"`
		Workspaces []workspaceRef `json:"workspaces"`
	}
	if res.status != http.StatusOK || json.Unmarshal(res.body, &restored) != nil {
		t.Fatalf("cancel the deletion: %d %s", res.status, res.body)
	}
	if restored.Email != "jo@example.com" || !slices.Equal(refIDs(restored.Workspaces), personal) {
		t.Errorf("the cancellation answers %+v", restored)
	}
	again := signIn(t, h, "jo@example.com")
	for _, w := range []string{ws, personal[0]} {
		if res := call(h, http.MethodGet, workspacesPath+"/"+w, nil, again.header(false)); res.status != http.StatusOK {
			t.Errorf("workspace %s after the cancellation: %d %s", w, res.status, res.body)
		}
	}
	if res := call(h, http.MethodGet, workspacesPath+"/"+ws, nil, bearer(tok.Secret)); res.status != http.StatusOK {
		t.Errorf("the account's token after the cancellation: %d %s", res.status, res.body)
	}
	res = call(h, http.MethodGet, sessionPath, nil, other.header(false))
	wantCode(t, "a session that the deletion revoked", res, http.StatusUnauthorized, api.CodeUnauthenticated)
	wantCode(t, "the link once more", cancelAccountDeletion(t, h, token), http.StatusBadRequest,
		api.CodeTokenInvalid)

	// A later deletion has a link of its own, which the earlier one is not.
	second := deleteAccount(t, h, again)
	wantCode(t, "the earlier deletion's link", cancelAccountDeletion(t, h, token), http.StatusBadRequest,
		api.CodeTokenInvalid)
	// Once its grace period has passed, the link has expired, and the hard
	// deletion of the workspace deleted with it waits for the account's.
	if _, err := admin.Exec(ctx, `UPDATE "user" SET hard_delete_after = now() - interval '1 second' WHERE id = $1`,
		u); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, `UPDATE workspace SET hard_delete_after = now() - interval '1 second'
		WHERE deleted_with_account = $1`, u); err != nil {
		t.Fatal(err)
	}
	wantCode(t, "the link after the grace period", cancelAccountDeletion(t, h, cancelToken(t, second.CancelURL)),
		http.StatusBadRequest, api.CodeTokenExpired)
	if n, err := workspace.Purge(ctx, d.Open(t), s.maintenance, s.assets.WorkspaceBlobs()); err != nil || n != 0 {
		t.Errorf("the workspaces' hard deletion before the account's: %d, %v, want 0", n, err)
	}

	want := []string{"account.delete failure", "account.delete success", "account.restore success",
		"account.delete success"}
	if got := accountAudit(t, admin, u); !slices.Equal(got, want) {
		t.Errorf("the audit log of the account is %q, want %q", got, want)
	}
	var revoked int
	if err := admin.QueryRow(ctx, `SELECT count(*) FROM audit_entry WHERE action = 'auth.session_revoke'
		AND actor_user_id = $1 AND metadata ->> 'reason' = 'account_deleted'`, u).Scan(&revoked); err != nil {
		t.Fatal(err)
	}
	if revoked != 3 {
		t.Errorf("the deletions revoked %d sessions, want both of the first's and the one of the second's", revoked)
	}
	entries := auditOf(t, admin, decode(t, ids.Workspace, personal[0]))
	if got := entries[len(entries)-3:]; !slices.Equal(got, []string{u.String() + " workspace.delete",
		u.String() + " workspace.restore", u.String() + " workspace.delete"}) {
		t.Errorf("the personal workspace's audit log ends with %q", got)
	}
	var emails int
	if err := admin.QueryRow(ctx, `SELECT count(*) FROM river_job WHERE kind = 'account_deletion_email'
		AND args ->> 'user' = $1`, u.String()).Scan(&emails); err != nil {
		t.Fatal(err)
	}
	if emails != 2 {
		t.Errorf("%d emails of the links are enqueued, want one of each deletion", emails)
	}
}

// TestAccountDeletionSoleOwner checks that the deletion of the account of a
// workspace's only owner whose account is active is refused while the
// workspace has other members, guests too, naming it, and that an owner whose
// own account's deletion is pending does not count, for that refusal nor for
// the rule that a workspace keeps an owner: of two owners, one deletes their
// account, after which the other may neither delete theirs nor demote
// themselves, until the first cancels. A workspace whose deletion is pending
// holds no deletion back.
//
// Verifies: FR-GDPR-02/AC4, FR-TEN-02/AC2
func TestAccountDeletionSoleOwner(t *testing.T) {
	t.Parallel()
	s, d, a, ws := inviteServer(t, "open", nil)
	h := s.main
	b := newNamedAccount(t, h, "bea@example.com", "Bea")
	c := newNamedAccount(t, h, "cy@example.com", "Cy")
	join(t, d, b, ws, "admin")
	join(t, d, c, ws, "guest")
	slug := slugOf(t, h, a, ws)

	got := soleOwnerOf(t, requestAccountDeletion(t, h, a, testPassword))
	if len(got) != 1 || got[0].ID != ws || got[0].Slug != slug || got[0].Name == "" {
		t.Errorf("the refusal names %+v, want the workspace %s", got, ws)
	}
	if res := call(h, http.MethodGet, sessionPath, nil, a.header(false)); res.status != http.StatusOK {
		t.Fatalf("the session after the refusal: %d %s", res.status, res.body)
	}

	// Another member made an owner, the first owner's deletion succeeds.
	bm := membershipOf(t, membersOf(t, h, a, ws), b)
	if res := changeRole(t, h, a, ws, bm, "owner"); res.status != http.StatusOK {
		t.Fatalf("make Bea an owner: %d %s", res.status, res.body)
	}
	first := deleteAccount(t, h, a)
	if len(first.Workspaces) != 0 {
		t.Errorf("the workspaces deleted with the account are %+v, want none", first.Workspaces)
	}
	if got := soleOwnerOf(t, requestAccountDeletion(t, h, b, testPassword)); len(got) != 1 || got[0].ID != ws {
		t.Errorf("Bea's refusal names %+v, want %s", got, ws)
	}
	wantCode(t, "Bea's demotion of herself", changeRole(t, h, b, ws, bm, "admin"), http.StatusConflict,
		api.CodeLastOwner)
	if res := cancelAccountDeletion(t, h, cancelToken(t, first.CancelURL)); res.status != http.StatusOK {
		t.Fatalf("cancel the deletion: %d %s", res.status, res.body)
	}
	deleteAccount(t, h, b)

	// The first owner, again the only one, deletes the workspace instead of
	// handing it over, and then their account.
	again := signIn(t, h, "admin@example.com")
	if got := soleOwnerOf(t, requestAccountDeletion(t, h, again, testPassword)); len(got) != 1 {
		t.Errorf("the refusal names %+v", got)
	}
	deleteWorkspace(t, h, again, ws)
	deleteAccount(t, h, again)
}

// TestAccountDeletionsOfTwoOwnersAtOnce checks that two owners of a workspace
// with another member who ask to delete their accounts at once cannot both
// leave it: one deletion waits for the other, and is then refused.
//
// Verifies: FR-GDPR-02/AC4
func TestAccountDeletionsOfTwoOwnersAtOnce(t *testing.T) {
	t.Parallel()
	s, d, a, ws := inviteServer(t, "open", nil)
	h := s.main
	b := newNamedAccount(t, h, "bea@example.com", "Bea")
	join(t, d, b, ws, "owner")
	join(t, d, newNamedAccount(t, h, "cy@example.com", "Cy"), ws, "viewer")

	statuses := make([]int, 2)
	var wg sync.WaitGroup
	for i, si := range []signedIn{a, b} {
		wg.Go(func() {
			res := call(h, http.MethodPost, accountDeletionPath, jsonBodyOf(map[string]string{
				"current_password": testPassword}), si.header(true))
			statuses[i] = res.status
		})
	}
	wg.Wait()
	slices.Sort(statuses)
	if !slices.Equal(statuses, []int{http.StatusOK, http.StatusConflict}) {
		t.Errorf("the two deletions answer %v, want one 200 and one 409", statuses)
	}
	var owners int
	if err := d.Admin(t).QueryRow(t.Context(), `SELECT count(*) FROM membership m JOIN "user" u ON u.id = m.user_id
		WHERE m.workspace_id = $1 AND m.role = 'owner' AND u.status = 'active'`,
		decode(t, ids.Workspace, ws)).Scan(&owners); err != nil {
		t.Fatal(err)
	}
	if owners != 1 {
		t.Errorf("the workspace has %d owners whose accounts are active, want 1", owners)
	}
}

// TestAccountDeletionWaitsForJoins checks that a member who joins a
// workspace, and a workspace that the account creates, while the account's
// deletion holds the locks that it takes, of the account's row and of the
// workspace's, wait for the deletion, and then find the workspace's deletion
// pending with the account's, and the account's deletion pending, so that
// neither commits a row that the deletion did not count: the deletion of a
// sole owner whose workspace someone joined meanwhile is refused instead, and
// no workspace of the account escapes its deletion.
//
// Verifies: FR-GDPR-02/AC4
func TestAccountDeletionWaitsForJoins(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, d, a, ws := inviteServer(t, "open", nil)
	h := s.main
	cy := newNamedAccount(t, h, "cy@example.com", "Cy")
	token := linkToken(t, createInvite(t, h, a, ws, "cy@example.com", "editor").URL)
	u, w := decode(t, ids.User, a.body.UserID), decode(t, ids.Workspace, ws)
	admin := d.Admin(t)
	var before int
	if err := admin.QueryRow(ctx, `SELECT count(*) FROM membership WHERE user_id = $1`, u).Scan(&before); err != nil {
		t.Fatal(err)
	}

	// What the deletion of the account of the workspace's only member locks.
	tx, err := admin.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(context.Background()) })
	if _, err := tx.Exec(ctx, `SELECT FROM "user" WHERE id = $1 FOR NO KEY UPDATE`, u); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `SELECT FROM workspace WHERE id = $1 FOR NO KEY UPDATE`, w); err != nil {
		t.Fatal(err)
	}
	type answer struct {
		what string
		res  response
	}
	answers := make(chan answer, 2)
	go func() {
		answers <- answer{"join", call(h, http.MethodPost, acceptInvitePath,
			jsonBodyOf(map[string]string{"token": token}), cy.header(true))}
	}()
	go func() {
		answers <- answer{"creation", call(h, http.MethodPost, workspacesPath,
			jsonBodyOf(map[string]string{"name": "Late Studio"}), a.header(true))}
	}()
	select {
	case got := <-answers:
		t.Fatalf("the %s answered %d %s while the deletion held its locks", got.what, got.res.status, got.res.body)
	case <-time.After(300 * time.Millisecond):
	}
	if _, err := tx.Exec(ctx, `UPDATE "user" SET status = 'pending_deletion', deleted_at = now(),
		hard_delete_after = now() + interval '30 days' WHERE id = $1`, u); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `UPDATE workspace SET status = 'pending_deletion', deleted_at = now(),
		hard_delete_after = now() + interval '30 days', deleted_with_account = $2 WHERE id = $1`, w, u); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		got := <-answers
		if got.what == "join" {
			wantCode(t, "the join", got.res, http.StatusBadRequest, api.CodeTokenInvalid)
		} else {
			wantCode(t, "the creation", got.res, http.StatusUnauthorized, api.CodeUnauthenticated)
		}
	}
	var joined, after int
	if err := admin.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM membership WHERE workspace_id = $1 AND user_id = $2),
		(SELECT count(*) FROM membership WHERE user_id = $3)`, w, decode(t, ids.User, cy.body.UserID),
		u).Scan(&joined, &after); err != nil {
		t.Fatal(err)
	}
	if joined != 0 || after != before {
		t.Errorf("Cy joined %d times, and the account is a member of %d workspaces, want none and %d", joined,
			after, before)
	}
}

// jsonBodyOf returns v as JSON, for a goroutine of a test, which may not
// fail it.
func jsonBodyOf(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}

// markerPlaces returns each column, of every table of every schema but
// PostgreSQL's own, as "schema.table.column", that holds any of markers, as
// its text, without regard to case, or, of a bytea column, as its bytes.
func markerPlaces(t *testing.T, admin *pgx.Conn, markers ...string) []string {
	t.Helper()
	ctx := t.Context()
	rows, err := admin.Query(ctx, `SELECT n.nspname::text, c.relname::text, a.attname::text,
			(a.atttypid = 'bytea'::regtype)
		FROM pg_catalog.pg_class c
		JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
		JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
		WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition AND a.attnum > 0 AND NOT a.attisdropped
			AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\_%'
		ORDER BY 1, 2, 3`)
	type column struct {
		schema, table, name string
		bytea               bool
	}
	var columns []column
	if err == nil {
		columns, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (column, error) {
			var c column
			err := r.Scan(&c.schema, &c.table, &c.name, &c.bytea)
			return c, err
		})
	}
	if err != nil {
		t.Fatal(err)
	}
	if len(columns) < 300 {
		t.Fatalf("the scan found %d columns", len(columns))
	}
	var found []string
	for _, c := range columns {
		col := pgx.Identifier{c.name}.Sanitize()
		where := "strpos(lower(" + col + "::text), lower($1)) > 0"
		if c.bytea {
			where = "position(convert_to($1, 'UTF8') IN " + col + ") > 0"
		}
		for _, m := range markers {
			var n int
			if err := admin.QueryRow(ctx, fmt.Sprintf("SELECT count(*) FROM %s WHERE %s",
				pgx.Identifier{c.schema, c.table}.Sanitize(), where), m).Scan(&n); err != nil {
				t.Fatalf("scan %s.%s.%s: %v", c.schema, c.table, c.name, err)
			}
			if n > 0 {
				found = append(found, c.schema+"."+c.table+"."+c.name)
			}
		}
	}
	return found
}

// snapshotFiles returns the SHA-256 of each file of the snapshot id, by its
// path.
func snapshotFiles(t *testing.T, admin *pgx.Conn, id ids.UUID) map[string][32]byte {
	t.Helper()
	rows, err := admin.Query(t.Context(), `SELECT path, bytes FROM snapshot_file WHERE snapshot_id = $1`, id)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string][32]byte{}
	for rows.Next() {
		var path string
		var content []byte
		if err := rows.Scan(&path, &content); err != nil {
			t.Fatal(err)
		}
		out[path] = sha256.Sum256(content)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

// TestAccountHardDeletionInASuspendedWorkspace checks that the hard deletion
// of an account revokes the open invitation that it made in a workspace that
// an instance admin suspended, and counts one member less there, as in an
// active one, which the admin may make active again (FR-ADMIN-03).
func TestAccountHardDeletionInASuspendedWorkspace(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f := newRolesFixture(t)
	openMaintenance(t, f.s, f.d)
	h, admin := f.s.main, f.admin
	user := f.as["editor"]
	u, ws := decode(t, ids.User, user.body.UserID), decode(t, ids.Workspace, f.ws)
	held := ids.New()
	if _, err := admin.Exec(ctx, `INSERT INTO invite (id, workspace_id, role, token_hash, expires_at, created_by,
		link_holder) VALUES ($1, $2, 'viewer', $3, now() + interval '14 days', $4, $4)`, held, ws,
		bytes.Repeat([]byte{9}, 32), u); err != nil {
		t.Fatal(err)
	}
	members := func() int64 {
		var n int64
		if err := admin.QueryRow(ctx, `SELECT coalesce(sum(delta), 0) FROM usage_delta WHERE workspace_id = $1
			AND key = 'members'`, ws).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	before := members()
	deleteAccount(t, h, user)
	adminAs(t, h, f.as["owner"], http.MethodPost, adminWorkspacePath(f.ws)+"/suspend", http.StatusOK)
	if _, err := admin.Exec(ctx, `UPDATE "user" SET hard_delete_after = now() - interval '1 second' WHERE id = $1`,
		u); err != nil {
		t.Fatal(err)
	}
	if n, err := account.Purge(ctx, f.d.Open(t), f.s.maintenance, f.s.authoring); err != nil || n != 1 {
		t.Fatalf("account.Purge = %d, %v, want 1", n, err)
	}
	var revoked bool
	if err := admin.QueryRow(ctx, `SELECT revoked_at IS NOT NULL FROM invite WHERE id = $1`, held).
		Scan(&revoked); err != nil {
		t.Fatal(err)
	}
	if !revoked {
		t.Error("the invitation that the account made in the suspended workspace is not revoked")
	}
	if got := members(); got != before-1 {
		t.Errorf("the suspended workspace's members are counted %d, want %d", got, before-1)
	}
}

// TestAccountHardDeletion seeds an account with an email address, a display
// name, and a password whose hash are unique markers, and with what it
// writes and what is about it, in a workspace that it is a member of and in
// another that it is not, which invited its address and imported an archive
// that names it, and checks that once its deletion has outlived its grace
// period, the hard-deletion job leaves none of the markers in any column of
// any table, nor in any file of a snapshot, which stay byte for byte as they
// were; that the account's audit entries keep its ID alone; that what it
// wrote stays, and names no one, which the API shows as a former member's;
// that its notifications are deleted, and those that it made kept without an
// actor; that its personal-data export's file is deleted; that the open
// invitation that it made, and whose link it held, is revoked, as the removal
// of a member revokes it; and that the workspace of which it was the only
// member is deleted after it.
//
// Verifies: FR-GDPR-02/AC1, FR-GDPR-02/AC2, FR-TEN-07/AC2
func TestAccountHardDeletion(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f := newRolesFixture(t)
	openMaintenance(t, f.s, f.d)
	h, admin := f.s.main, f.admin
	owner, user := f.as["owner"], f.as["editor"]
	u, o := decode(t, ids.User, user.body.UserID), decode(t, ids.User, owner.body.UserID)
	ws := decode(t, ids.Workspace, f.ws)

	// The markers, which no content holds.
	tag := strings.ToLower(ids.New().String()[24:])
	email, name := "gone-"+tag+"@example.com", "Marker "+tag
	if _, err := admin.Exec(ctx, `UPDATE "user" SET email = $1, display_name = $2, locale = 'en-GB',
		email_verified_at = now() WHERE id = $3`, email, name, u); err != nil {
		t.Fatal(err)
	}
	var hash string
	if err := admin.QueryRow(ctx, `SELECT password_hash FROM "user" WHERE id = $1`, u).Scan(&hash); err != nil {
		t.Fatal(err)
	}
	user = signIn(t, h, email)
	personal := personalWorkspaces(t, admin, u)

	// What the account wrote: a node, a comment that mentions the owner, and
	// a snapshot that it published; and a comment of the owner's that
	// mentions it.
	p := f.project(t, "")
	project := decode(t, ids.Project, p)
	node := decode(t, ids.Node, f.node(t, p))
	if _, err := admin.Exec(ctx, `UPDATE node SET created_by = $1, updated_by = $1 WHERE id = $2`, u,
		node); err != nil {
		t.Fatal(err)
	}
	mention := func(id ids.UUID) []byte {
		b, err := json.Marshal(map[string]any{"type": "doc", "content": []any{map[string]any{"type": "paragraph",
			"content": []any{map[string]any{"type": "memberMention", "attrs": map[string]string{
				"id": ids.Encode(ids.User, id)}}, map[string]any{"type": "text", "text": " look"}}}}})
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	byUser, byOwner := decode(t, ids.Comment, f.comment(t, p, user)), decode(t, ids.Comment, f.comment(t, p, owner))
	for c, who := range map[ids.UUID]ids.UUID{byUser: o, byOwner: u} {
		if _, err := admin.Exec(ctx, `UPDATE comment SET body = $1 WHERE id = $2`, mention(who), c); err != nil {
			t.Fatal(err)
		}
	}
	made, received := ids.New(), ids.New()
	for _, n := range []struct{ id, recipient, comment, actor ids.UUID }{{made, o, byUser, u},
		{received, u, byOwner, o}} {
		if _, err := admin.Exec(ctx, `INSERT INTO notification (id, workspace_id, project_id, user_id, comment_id,
			actor_id, kind) VALUES ($1, $2, $3, $4, $5, $6, 'mention')`, n.id, ws, project, n.recipient, n.comment,
			n.actor); err != nil {
			t.Fatal(err)
		}
	}
	snapshot := decode(t, ids.Snapshot, addSnapshot(t, admin, ws, project, "1.0.0", "ready", u, fixtureFiles(t)))
	files := snapshotFiles(t, admin, snapshot)

	// What is the account's own: an API token, an email link, a personal-data
	// export with its file; and an invitation that it accepted.
	makeToken(t, h, user, workspaceTokensPath(f.ws), "snapshot:read")
	if _, err := admin.Exec(ctx, `INSERT INTO email_token (id, kind, user_id, email, locale, expires_at, sent_at)
		VALUES ($1, 'email_verification', $2, $3, 'en', now() + interval '1 day', now())`, ids.New(), u,
		email); err != nil {
		t.Fatal(err)
	}
	personalArchive(t, f.s, user)
	var exportKey string
	if err := admin.QueryRow(ctx, `SELECT storage_key FROM personal_data_export WHERE user_id = $1`,
		u).Scan(&exportKey); err != nil {
		t.Fatal(err)
	}
	accepted := ids.New()
	if _, err := admin.Exec(ctx, `INSERT INTO invite (id, workspace_id, email, role, token_hash, expires_at,
		created_by, accepted_at, accepted_by) VALUES ($1, $2, upper($3), 'editor', $4, now() + interval '14 days', $5,
		now(), $6)`, accepted, ws, email, bytes.Repeat([]byte{8}, 32), o, u); err != nil {
		t.Fatal(err)
	}

	// An open link invitation that the account made, and whose link it was
	// given as text.
	held := ids.New()
	if _, err := admin.Exec(ctx, `INSERT INTO invite (id, workspace_id, role, token_hash, expires_at, created_by,
		link_holder) VALUES ($1, $2, 'viewer', $3, now() + interval '14 days', $4, $4)`, held, ws,
		bytes.Repeat([]byte{9}, 32), u); err != nil {
		t.Fatal(err)
	}

	// Another workspace that the account is no member of, which invited its
	// address, and imported an archive that names it.
	other := ids.New()
	if _, err := admin.Exec(ctx, `INSERT INTO workspace (id, name, slug, plan_key) VALUES ($1, 'Quay', $2, 'free')`,
		other, "quay-"+other.String()[:8]); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, `INSERT INTO invite (id, workspace_id, email, role, token_hash, expires_at,
		created_by) VALUES ($1, $2, $3, 'viewer', $4, now() + interval '14 days', $5)`, ids.New(), other, email,
		bytes.Repeat([]byte{7}, 32), o); err != nil {
		t.Fatal(err)
	}
	imported := ids.New()
	if _, err := admin.Exec(ctx, `INSERT INTO "user" (id, email, display_name, status) VALUES ($1, $2, $3,
		'imported')`, imported, imported.String()+"@imported.invalid", name); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, `INSERT INTO imported_user (workspace_id, source_user_id, display_name, user_id)
		VALUES ($1, $2, $3, $4)`, other, u, name, imported); err != nil {
		t.Fatal(err)
	}
	if found := markerPlaces(t, admin, email, name, hash); len(found) < 5 {
		t.Fatalf("before the deletion, the markers are in %v alone", found)
	}
	members := func() int64 {
		var n int64
		if err := admin.QueryRow(ctx, `SELECT coalesce(sum(delta), 0) FROM usage_delta WHERE workspace_id = $1
			AND key = 'members'`, ws).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	before := members()

	deleteAccount(t, h, user)
	if _, err := admin.Exec(ctx, `UPDATE "user" SET hard_delete_after = now() - interval '1 second' WHERE id = $1`,
		u); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, `UPDATE workspace SET hard_delete_after = now() - interval '1 second'
		WHERE deleted_with_account = $1`, u); err != nil {
		t.Fatal(err)
	}
	if n, err := account.Purge(ctx, f.d.Open(t), f.s.maintenance, f.s.authoring); err != nil || n != 1 {
		t.Fatalf("account.Purge = %d, %v, want 1", n, err)
	}
	if n, err := workspace.Purge(ctx, f.d.Open(t), f.s.maintenance, f.s.assets.WorkspaceBlobs()); err != nil ||
		n != len(personal) {
		t.Fatalf("workspace.Purge = %d, %v, want %d, the account's personal workspace", n, err, len(personal))
	}
	if n, err := account.Purge(ctx, f.d.Open(t), f.s.maintenance, f.s.authoring); err != nil || n != 0 {
		t.Errorf("a second run: account.Purge = %d, %v, want 0", n, err)
	}

	// AC1: no marker anywhere, and the snapshot's files as they were.
	if found := markerPlaces(t, admin, email, name, hash); len(found) > 0 {
		t.Errorf("after the hard deletion, the markers are in %v", found)
	}
	if got := snapshotFiles(t, admin, snapshot); len(got) == 0 || !maps.Equal(got, files) {
		t.Errorf("the snapshot's files changed: %d files, want %d as they were", len(got), len(files))
	}
	var actors, accounts, imports, invites, notifications int
	if err := admin.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM audit_entry WHERE actor_user_id = $1),
		(SELECT count(*) FROM "user" WHERE id = ANY($2::uuid[])),
		(SELECT count(*) FROM imported_user WHERE source_user_id = $1),
		(SELECT count(*) FROM invite WHERE id = $3),
		(SELECT count(*) FROM notification WHERE id = $4)`, u, []ids.UUID{u, imported}, accepted,
		received).Scan(&actors, &accounts, &imports, &invites, &notifications); err != nil {
		t.Fatal(err)
	}
	if actors == 0 || accounts != 0 || imports != 0 || invites != 0 || notifications != 0 {
		t.Errorf("after the hard deletion: %d audit entries of the account, %d accounts, %d imported identities, "+
			"%d invitations, %d notifications of it; want its entries alone", actors, accounts, imports, invites,
			notifications)
	}
	var actor, subject *string
	var metadata map[string]any
	if err := admin.QueryRow(ctx, `SELECT actor_user_id::text, subject_id::text, metadata FROM audit_entry
		WHERE action = 'account.purge' AND workspace_id IS NULL`).Scan(&actor, &subject, &metadata); err != nil {
		t.Fatal(err)
	}
	if want := map[string]any{"memberships": float64(1 + len(personal)), "accounts": float64(1),
		"invites": float64(2)}; actor != nil || subject == nil || *subject != u.String() ||
		fmt.Sprint(metadata) != fmt.Sprint(want) {
		t.Errorf("the hard deletion's entry has the actor %v, the subject %v, and the metadata %v, want none, the "+
			"account, and %v", actor, subject, metadata, want)
	}
	if got := members(); got != before-1 {
		t.Errorf("the workspace's members are counted %d, want %d", got, before-1)
	}
	var revoked, anonymous bool
	if err := admin.QueryRow(ctx, `SELECT revoked_at IS NOT NULL, created_by IS NULL AND link_holder IS NULL
		FROM invite WHERE id = $1`, held).Scan(&revoked, &anonymous); err != nil {
		t.Fatal(err)
	}
	var revocations int
	if err := admin.QueryRow(ctx, `SELECT count(*) FROM audit_entry WHERE action = 'invite.revoke'
		AND workspace_id = $1 AND subject_id = $2 AND actor_user_id IS NULL AND metadata ? 'membership_id'`, ws,
		held).Scan(&revocations); err != nil {
		t.Fatal(err)
	}
	if !revoked || !anonymous || revocations != 1 {
		t.Errorf("the invitation that the account made is revoked %v, names no one %v, and has %d entries of its "+
			"revocation, want revoked, naming no one, and one entry without an actor", revoked, anonymous,
			revocations)
	}
	store, err := f.s.assets.Storage().Store(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Stat(ctx, exportKey); !errors.Is(err, blob.ErrNotFound) {
		t.Errorf("the personal-data export's file: %v, want it gone from the store", err)
	}

	// AC2: what the account wrote stays, and names no one.
	var createdBy, actorID, publishedBy *string
	var body []byte
	if err := admin.QueryRow(ctx, `SELECT
		(SELECT created_by::text FROM node WHERE id = $1),
		(SELECT actor_id::text FROM notification WHERE id = $2),
		(SELECT published_by::text FROM snapshot WHERE id = $3),
		(SELECT body FROM comment WHERE id = $4)`, node, made, snapshot, byOwner).Scan(&createdBy, &actorID,
		&publishedBy, &body); err != nil {
		t.Fatal(err)
	}
	if createdBy != nil || actorID != nil || publishedBy != nil {
		t.Errorf("the node's creator is %v, the notification's actor %v, and the snapshot's publisher %v, want "+
			"none", createdBy, actorID, publishedBy)
	}
	if !bytes.Contains(body, []byte(ids.Encode(ids.User, u))) {
		t.Errorf("the owner's comment no longer mentions the account by its ID: %s", body)
	}
	res := call(h, http.MethodGet, commentsPath(p), nil, owner.header(false))
	if res.status != http.StatusOK {
		t.Fatalf("list the comments: %d %s", res.status, res.body)
	}
	var page struct {
		Items []struct {
			ID     string          `json:"id"`
			Author json.RawMessage `json:"author"`
		} `json:"items"`
	}
	if err := json.Unmarshal(res.body, &page); err != nil {
		t.Fatal(err)
	}
	authors := map[string]string{}
	for _, c := range page.Items {
		authors[c.ID] = string(c.Author)
	}
	if a, ok := authors[ids.Encode(ids.Comment, byUser)]; !ok || a != "" {
		t.Errorf("the account's comment is listed %v with the author %s, want it without one", ok, a)
	}
	res = call(h, http.MethodGet, projectPath(p)+"/snapshots/"+ids.Encode(ids.Snapshot, snapshot), nil,
		owner.header(false))
	if res.status != http.StatusOK || bytes.Contains(res.body, []byte("published_by")) {
		t.Errorf("the snapshot reads %d %s, want it without a publisher", res.status, res.body)
	}
}
