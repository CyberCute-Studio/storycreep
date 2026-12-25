package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/authoring"
	"github.com/CyberCute-Studio/storycreep/server/internal/comment"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/isolationtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/playtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ratelimit"
	"github.com/CyberCute-Studio/storycreep/server/internal/richtext"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
)

// Shareable playtest links on the wire (PRD FR-PLAY-07).

const (
	playtestContentPath  = "/api/v1/playtests/content"
	playtestFeedbackPath = "/api/v1/playtests/feedback"
)

func playtestLinksPath(project string) string      { return projectPath(project) + "/playtest-links" }
func playtestLinkPath(project, link string) string { return playtestLinksPath(project) + "/" + link }

// playtestLinkRequest returns the body that makes a link of a week to the
// snapshot, with the fields of extra.
func playtestLinkRequest(t *testing.T, snapshot string, extra map[string]any) []byte {
	t.Helper()
	b := map[string]any{"snapshot_id": snapshot, "name": "Friends", "expires_in_days": 7}
	maps.Copy(b, extra)
	return jsonBody(t, b)
}

// playtestLink adds a playtest link of the owner's to a new snapshot of the
// project, as the superuser, and returns its ID.
func (f *rolesFixture) playtestLink(t *testing.T, project string) string {
	t.Helper()
	id := ids.New()
	if _, err := f.admin.Exec(context.Background(), `INSERT INTO playtest_link (id, workspace_id, project_id,
		snapshot_id, name, token_hash, expires_at, created_by) VALUES ($1, $2, $3, $4, 'Friends', $5,
		now() + interval '7 days', $6)`, id, decode(t, ids.Workspace, f.ws), decode(t, ids.Project, project),
		decode(t, ids.Snapshot, f.snapshot(t, project)), isolationtest.TokenHash(),
		decode(t, ids.User, f.as["owner"].body.UserID)); err != nil {
		t.Fatal(err)
	}
	return ids.Encode(ids.PlaytestLink, id)
}

// playtestToken returns the token in the URL of a link that was just made.
func playtestToken(t *testing.T, link createdPlaytestLinkBody) string {
	t.Helper()
	u, err := url.Parse(link.URL)
	if err != nil {
		t.Fatal(err)
	}
	fragment, err := url.ParseQuery(u.Fragment)
	if err != nil || u.Path != "/app/playtest" || u.RawQuery != "" || fragment.Get("token") == "" {
		t.Fatalf("the link's URL is %q, want one of /app/playtest with the token in its fragment", link.URL)
	}
	return fragment.Get("token")
}

// makePlaytestLink makes a link to the snapshot of the project through the
// API, as si, with the fields of extra, and returns it and its token.
func makePlaytestLink(t *testing.T, h http.Handler, si signedIn, project, snapshot string,
	extra map[string]any) (playtestLinkBody, string) {
	t.Helper()
	res := call(h, http.MethodPost, playtestLinksPath(project), playtestLinkRequest(t, snapshot, extra),
		si.header(true))
	var b createdPlaytestLinkBody
	if res.status != http.StatusCreated || json.Unmarshal(res.body, &b) != nil {
		t.Fatalf("making a playtest link: %d %s", res.status, res.body)
	}
	return b.Link, playtestToken(t, b)
}

// loadPlaytest asks for the files of the link of the token, with the
// password, or none for "", without an account.
func loadPlaytest(t *testing.T, h http.Handler, token, password string) response {
	t.Helper()
	b := map[string]any{"token": token}
	if password != "" {
		b["password"] = password
	}
	return call(h, http.MethodPost, playtestContentPath, jsonBody(t, b), nil)
}

// leaveFeedback leaves feedback with the link of the token, without an
// account, with the fields of extra.
func leaveFeedback(t *testing.T, h http.Handler, token, body string, extra map[string]any) response {
	t.Helper()
	b := map[string]any{"token": token, "body": body}
	maps.Copy(b, extra)
	return call(h, http.MethodPost, playtestFeedbackPath, jsonBody(t, b), nil)
}

// wantPlays fails the test unless the link of the token plays.
func wantPlays(t *testing.T, what string, h http.Handler, token string) {
	t.Helper()
	if res := loadPlaytest(t, h, token, ""); res.status != http.StatusOK {
		t.Errorf("%s: %d %s, want the snapshot", what, res.status, res.body)
	}
}

// wantDead fails the test unless both requests made with the link of the
// token are refused alike, as those of a link that does not work.
func wantDead(t *testing.T, what string, h http.Handler, token string) {
	t.Helper()
	wantCode(t, what+": the snapshot", loadPlaytest(t, h, token, ""), http.StatusNotFound,
		api.CodePlaytestLinkInvalid)
	wantCode(t, what+": feedback", leaveFeedback(t, h, token, "Still here", nil), http.StatusNotFound,
		api.CodePlaytestLinkInvalid)
}

// TestPlaytestLinkOpensOnlyItsSnapshot checks that a playtest link grants
// nothing of the API but its snapshot's play data, and the box that leaves
// feedback. The files that it loads, without an account, are those of the
// snapshot's export, byte for byte, and stay so once the draft and the
// project's releases have changed. Its token is refused as an API token, as
// a session, and as a CSRF token on every route that needs credentials, with
// the answer that a token that is no token's gets, and as the token of every
// other route that takes one in its body, and the bodies of its own two
// routes take no field that would name another snapshot or project.
//
// Verifies: FR-PLAY-07/AC1
func TestPlaytestLinkOpensOnlyItsSnapshot(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	h, owner := f.s.main, f.as["owner"]
	params := routeParams(t, f)
	p, snap := params["project_id"], params["snapshot_id"]
	_, token := makePlaytestLink(t, h, f.as["editor"], p, snap, nil)

	res := loadPlaytest(t, h, token, "")
	if res.status != http.StatusOK || res.header.Get("Cache-Control") != "no-store" {
		t.Fatalf("the link's snapshot: %d %s %v", res.status, res.body, res.header)
	}
	exported := call(h, http.MethodGet, snapshotsPath(p)+"/"+snap+"/export", nil, owner.header(false))
	if !bytes.Equal(res.body, exported.body) {
		t.Errorf("the link loads %d bytes, which are not the %d of the snapshot's export", len(res.body),
			len(exported.body))
	}
	files, _ := unzip(t, res.body)
	if want := fixtureFiles(t); !maps.EqualFunc(files, want, bytes.Equal) {
		t.Errorf("the link loads the files %q, want those of the snapshot, %q", slices.Sorted(maps.Keys(files)),
			slices.Sorted(maps.Keys(want)))
	}

	// Every route that needs credentials refuses the link's token.
	session := http.Header{"Cookie": {owner.cookie.Name + "=" + token}}
	session.Set(csrfHeader, token)
	sessionOnly := f.s.main.SessionOnlyRoutes()
	walked := 0
	for _, c := range routeCalls(t, f, params) {
		as := bearer(token)
		if res := call(h, c.route.Method, c.path, c.body, as); res.code() != api.CodeUnauthenticated &&
			(!sessionOnly[c.route] || res.code() != api.CodeSessionRequired) {
			t.Errorf("%s with the link's token as an API token: %d %s", c.route, res.status, res.body)
		}
		if res := call(h, c.route.Method, c.path, c.body, session); res.code() != api.CodeUnauthenticated &&
			res.code() != api.CodeCSRFFailed {
			t.Errorf("%s with the link's token as a session: %d %s", c.route, res.status, res.body)
		}
		walked++
	}
	if walked < 80 {
		t.Errorf("the test tried %d routes", walked)
	}
	for path, body := range map[string]map[string]any{
		"/api/v1/invites/lookup":               {"token": token},
		"/api/v1/auth/verify-email":            {"token": token},
		"/api/v1/auth/account-deletion/cancel": {"token": token},
		"/api/v1/auth/password-reset/confirm":  {"token": token, "password": testPassword},
		"/api/v1/invites/register":             {"token": token, "display_name": "Eve", "password": testPassword},
	} {
		if res := call(h, http.MethodPost, path, jsonBody(t, body), nil); res.status < 400 || res.status >= 500 {
			t.Errorf("%s with the link's token: %d %s", path, res.status, res.body)
		}
	}

	// Nor do its own routes take anything that names another snapshot.
	other := f.snapshot(t, p)
	for _, field := range []string{"snapshot_id", "project_id"} {
		value := map[string]string{"snapshot_id": other, "project_id": p}[field]
		wantCode(t, "the link's snapshot with "+field, call(h, http.MethodPost, playtestContentPath,
			jsonBody(t, map[string]any{"token": token, field: value}), nil), http.StatusUnprocessableEntity,
			api.CodeValidationFailed)
	}

	// The draft's changes and later releases are none of the link's.
	sendBatch(t, h, owner, p, wireCommand{Type: "board.create", Payload: map[string]any{
		"id": ids.Encode(ids.Board, ids.New()), "name": "A secret chapter"}})
	if again := loadPlaytest(t, h, token, ""); !bytes.Equal(again.body, res.body) {
		t.Error("the link loads other files once the draft has changed")
	}
}

// TestPlaytestLinkRevoked checks that a link stops working with the very next
// request once it is revoked, for its snapshot and for feedback alike, which
// a member other than the one who made it may do, and that revoking one
// leaves another as it is.
//
// Verifies: FR-PLAY-07/AC2
func TestPlaytestLinkRevoked(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	h := f.s.main
	p := f.project(t, "")
	f.board(t, p)
	snap := f.snapshot(t, p)
	link, token := makePlaytestLink(t, h, f.as["owner"], p, snap, nil)
	_, kept := makePlaytestLink(t, h, f.as["owner"], p, snap, nil)
	wantPlays(t, "a link that works", h, token)
	if res := leaveFeedback(t, h, token, "Lovely", nil); res.status != http.StatusNoContent {
		t.Fatalf("feedback with a link that works: %d %s", res.status, res.body)
	}
	if res := call(h, http.MethodDelete, playtestLinkPath(p, link.ID), nil, f.as["editor"].header(true)); res.status !=
		http.StatusNoContent {
		t.Fatalf("revoking the link: %d %s", res.status, res.body)
	}
	wantDead(t, "the revoked link", h, token)
	wantPlays(t, "the other link", h, kept)
	if got := listComments(t, h, f.as["owner"], p); len(got) != 1 {
		t.Errorf("the project has %d comments, want the one that was left before the link was revoked", len(got))
	}
	wantCode(t, "revoking it again", call(h, http.MethodDelete, playtestLinkPath(p, link.ID), nil,
		f.as["editor"].header(true)), http.StatusNotFound, api.CodeNotFound)
}

// awaitLocks waits until n requests of the server's wait for a lock of the
// database, and fails the test, once it has called release, if one of them,
// which answers on done, was answered instead.
func (f *rolesFixture) awaitLocks(t *testing.T, n int, done <-chan response, release func()) {
	t.Helper()
	for countRows(t, f.d, `SELECT count(*) FROM pg_stat_activity
		WHERE datname = current_database() AND wait_event_type = 'Lock'`) < n {
		select {
		case res := <-done:
			release()
			t.Fatalf("a request was answered rather than wait: %d %s", res.status, res.body)
		case <-time.After(10 * time.Millisecond):
		}
	}
}

// TestPlaytestFeedbackWaitsPastRevocation checks that feedback that was sent
// while its link worked, but waits for the project behind another batch while
// the link is revoked, or expires, or the role of the user who made it falls
// below editor, is refused as one sent after is, and leaves no comment.
//
// Verifies: FR-PLAY-07/AC2
func TestPlaytestFeedbackWaitsPastRevocation(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	h, ctx := f.s.main, t.Context()
	p := f.project(t, "")
	f.board(t, p)
	snap := f.snapshot(t, p)
	for _, c := range []struct{ what, end string }{
		{"was revoked", "UPDATE playtest_link SET revoked_at = now() WHERE id = $1"},
		{"expired", "UPDATE playtest_link SET expires_at = now() WHERE id = $1"},
		// The last, as the editor makes no more links.
		{"lost the role that it works by", `UPDATE membership m SET role = 'commenter' FROM playtest_link l
			WHERE l.id = $1 AND m.workspace_id = l.workspace_id AND m.user_id = l.created_by`},
	} {
		link, token := makePlaytestLink(t, h, f.as["editor"], p, snap, nil)
		hold, err := f.d.Admin(t).Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := hold.Exec(ctx, "SELECT FROM project WHERE id = $1 FOR UPDATE", decode(t, ids.Project,
			p)); err != nil {
			t.Fatal(err)
		}
		done := make(chan response, 1)
		go func() { done <- leaveFeedback(t, h, token, "Too late", nil) }()
		f.awaitLocks(t, 1, done, func() { _ = hold.Rollback(ctx) })
		if _, err := f.admin.Exec(ctx, c.end, decode(t, ids.PlaytestLink, link.ID)); err != nil {
			t.Fatal(err)
		}
		if err := hold.Rollback(ctx); err != nil {
			t.Fatal(err)
		}
		wantCode(t, "the feedback that waited while its link "+c.what, <-done, http.StatusNotFound,
			api.CodePlaytestLinkInvalid)
	}
	if got := listComments(t, h, f.as["owner"], p); len(got) != 0 {
		t.Errorf("the project has the comments %+v, want none", got)
	}
}

// TestPlaytestRevocationAndFeedbackWait checks that a link's revocation and
// feedback that is left with it at the same moment wait for each other, so
// that none is written once the revocation has been answered: feedback that
// finds the revocation under way waits for it, and is refused, and a
// revocation that finds feedback being written is answered only once that is
// a comment.
//
// Verifies: FR-PLAY-07/AC2
func TestPlaytestRevocationAndFeedbackWait(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	h, owner, ctx := f.s.main, f.as["owner"], t.Context()
	p := f.project(t, "")
	f.board(t, p)
	snap := f.snapshot(t, p)
	// hold runs sql in a transaction, and returns what ends it.
	hold := func(sql string, args ...any) (commit, release func()) {
		t.Helper()
		tx, err := f.d.Admin(t).Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
		return func() {
			t.Helper()
			if err := tx.Commit(ctx); err != nil {
				t.Fatal(err)
			}
		}, func() { _ = tx.Rollback(ctx) }
	}

	link, token := makePlaytestLink(t, h, owner, p, snap, nil)
	commit, release := hold("UPDATE playtest_link SET revoked_at = now() WHERE id = $1", decode(t, ids.PlaytestLink,
		link.ID))
	left := make(chan response, 1)
	go func() { left <- leaveFeedback(t, h, token, "Too late", nil) }()
	f.awaitLocks(t, 1, left, release)
	commit()
	wantCode(t, "the feedback that found its link being revoked", <-left, http.StatusNotFound,
		api.CodePlaytestLinkInvalid)
	if got := listComments(t, h, owner, p); len(got) != 0 {
		t.Errorf("the project has the comments %+v, want none", got)
	}

	link, token = makePlaytestLink(t, h, owner, p, snap, nil)
	// The feedback finds its link open, and then waits to write its comment.
	commit, release = hold("LOCK TABLE comment IN SHARE MODE")
	go func() { left <- leaveFeedback(t, h, token, "Just in time", nil) }()
	f.awaitLocks(t, 1, left, release)
	revoked := make(chan response, 1)
	go func() { revoked <- call(h, http.MethodDelete, playtestLinkPath(p, link.ID), nil, owner.header(true)) }()
	f.awaitLocks(t, 2, revoked, release)
	commit()
	if res := <-left; res.status != http.StatusNoContent {
		t.Errorf("the feedback before the revocation: %d %s", res.status, res.body)
	}
	if res := <-revoked; res.status != http.StatusNoContent {
		t.Errorf("the revocation: %d %s", res.status, res.body)
	}
	if got := listComments(t, h, owner, p); len(got) != 1 {
		t.Errorf("the project has the comments %+v, want the one left before the revocation", got)
	}
	wantDead(t, "the revoked link", h, token)
}

// TestPlaytestPasswordWaitsPastRevocation checks that a request whose link is
// revoked while the link's password is checked, a check that may wait for
// others, is refused, though the password is right and the link worked as the
// request came.
//
// Verifies: FR-PLAY-07/AC2
func TestPlaytestPasswordWaitsPastRevocation(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	h, ctx := f.s.main, t.Context()
	p := f.project(t, "")
	link, token := makePlaytestLink(t, h, f.as["owner"], p, f.snapshot(t, p),
		map[string]any{"password": "lighthouse 7"})
	id := decode(t, ids.PlaytestLink, link.ID)
	const lock = "LOCK TABLE playtest_link IN ACCESS EXCLUSIVE MODE"
	begin := func() pgx.Tx {
		t.Helper()
		tx, err := f.d.Admin(t).Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = tx.Rollback(context.Background()) })
		return tx
	}
	hold, revoke := begin(), begin()
	if _, err := hold.Exec(ctx, lock); err != nil {
		t.Fatal(err)
	}
	// The request waits to read its link, and the revocation behind it, which
	// so commits once the request has found the link open, and before the
	// request can read it again.
	loaded := make(chan response, 1)
	go func() { loaded <- loadPlaytest(t, h, token, "lighthouse 7") }()
	release := func() { _ = hold.Rollback(ctx) }
	f.awaitLocks(t, 1, loaded, release)
	revoked := make(chan error, 1)
	go func() {
		_, err := revoke.Exec(ctx, lock)
		if err == nil {
			_, err = revoke.Exec(ctx, "UPDATE playtest_link SET revoked_at = now() WHERE id = $1", id)
		}
		if err == nil {
			err = revoke.Commit(ctx)
		}
		revoked <- err
	}()
	f.awaitLocks(t, 2, loaded, release)
	release()
	if err := <-revoked; err != nil {
		t.Fatal(err)
	}
	wantCode(t, "the snapshot of a link that was revoked while its password was checked", <-loaded,
		http.StatusNotFound, api.CodePlaytestLinkInvalid)
}

// TestPlaytestLinkFollowsItsCreator checks that a link works only while it
// has not expired and the user who made it could make it: not once their role
// is below editor, their account is suspended, the project is in the trash,
// the workspace requires the two-factor authentication that they have not set
// up, or its deletion is pending, and again once each of those is undone; and
// that removing them from the workspace revokes it for good, which the audit
// log records, whether or not they join again. The project's list says of the
// link whether it works each time. A link of an archived project plays, and
// takes no feedback. A link that fails answers as a token that was never one.
//
// Verifies: FR-PLAY-07/AC2, FR-TEN-07/AC2
func TestPlaytestLinkFollowsItsCreator(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	h, owner, editor := f.s.main, f.as["owner"], f.as["editor"]
	p := f.project(t, "")
	f.board(t, p)
	link, token := makePlaytestLink(t, h, editor, p, f.snapshot(t, p), nil)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := f.admin.Exec(t.Context(), sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	// listed checks how the owner's list shows the link.
	listed := func(what string, expired, works bool) {
		t.Helper()
		links := allPagesOf[playtestLinkBody](t, h, owner, playtestLinksPath(p), 50)
		if len(links) != 1 || links[0].ID != link.ID || links[0].Expired != expired || links[0].Works != works {
			t.Errorf("%s is listed as %+v, want one that expired: %t, and works: %t", what, links, expired, works)
		}
	}
	project, user, id := decode(t, ids.Project, p), decode(t, ids.User, editor.body.UserID),
		decode(t, ids.PlaytestLink, link.ID)
	workspace := decode(t, ids.Workspace, f.ws)
	membership := f.membership(t, "editor")
	for _, c := range []struct {
		what         string
		end, restore string
		of           ids.UUID
		expired      bool
	}{
		{"an expired link", "UPDATE playtest_link SET expires_at = now() WHERE id = $1",
			"UPDATE playtest_link SET expires_at = now() + interval '1 day' WHERE id = $1", id, true},
		{"the link of a commenter", "UPDATE membership SET role = 'commenter' WHERE id = $1",
			"UPDATE membership SET role = 'editor' WHERE id = $1", decode(t, ids.Membership, membership), false},
		{"the link of a suspended account", `UPDATE "user" SET status = 'suspended', suspended_at = now()
			WHERE id = $1`, `UPDATE "user" SET status = 'active', suspended_at = NULL WHERE id = $1`, user, false},
		{"the link of a project in the trash", `UPDATE project SET deleted_at = now(),
			hard_delete_after = now() + interval '30 days' WHERE id = $1`,
			"UPDATE project SET deleted_at = NULL, hard_delete_after = NULL WHERE id = $1", project, false},
		{"the link of a member without the two-factor authentication that the workspace requires",
			`UPDATE workspace SET settings = settings || '{"two_factor_required": true}' WHERE id = $1`,
			"UPDATE workspace SET settings = settings - 'two_factor_required' WHERE id = $1", workspace, false},
		{"the link of a workspace whose deletion is pending", `UPDATE workspace SET status = 'pending_deletion',
			deleted_at = now(), hard_delete_after = now() + interval '30 days' WHERE id = $1`,
			`UPDATE workspace SET status = 'active', deleted_at = NULL, hard_delete_after = NULL WHERE id = $1`,
			workspace, false},
	} {
		wantPlays(t, "before "+c.what, h, token)
		listed("the link before "+c.what, false, true)
		exec(c.end, c.of)
		wantDead(t, c.what, h, token)
		// A project in the trash has no list, nor has one of a workspace whose
		// deletion is pending, and the owner, without two-factor authentication
		// too, reads none of a workspace that requires it.
		if c.of != project && c.of != workspace {
			listed(c.what, c.expired, false)
		}
		exec(c.restore, c.of)
	}
	wantPlays(t, "once all is undone", h, token)

	exec("UPDATE project SET archived_at = now() WHERE id = $1", project)
	wantPlays(t, "the link of an archived project", h, token)
	listed("the link of an archived project", false, true)
	wantCode(t, "feedback on an archived project", leaveFeedback(t, h, token, "Hello", nil), http.StatusConflict,
		api.CodePlaytestFeedbackClosed)
	exec("UPDATE project SET archived_at = NULL WHERE id = $1", project)

	if res := call(h, http.MethodDelete, memberPath(f.ws, membership), nil, owner.header(true)); res.status !=
		http.StatusNoContent {
		t.Fatalf("removing the editor: %d %s", res.status, res.body)
	}
	wantDead(t, "the link of a removed member", h, token)
	join(t, f.d, editor, f.ws, "editor")
	wantDead(t, "the link once its creator joined again", h, token)
	if n := f.count(t, `SELECT count(*) FROM audit_entry WHERE action = 'playtest_link.revoke' AND subject_id = $1
		AND actor_user_id = $2 AND metadata->>'user_id' = $3 AND metadata->>'project_id' = $4`, id,
		decode(t, ids.User, owner.body.UserID), user.String(), project.String()); n != 1 {
		t.Errorf("the audit log has %d entries of the revocation by the removal, want 1", n)
	}

	secret := strings.Repeat("A", 43)
	for _, never := range []string{"", "x", token[:len(token)-1], p + "." + secret, p + "." + secret + ".A",
		ids.Encode(ids.Project, ids.New()) + "." + secret, ids.Encode(ids.Workspace, ids.New()) + "." + secret,
		strings.TrimPrefix(token, p+".")} {
		wantDead(t, fmt.Sprintf("the token %q", never), h, never)
	}
}

// TestPlaytestLinkLifecycle checks making, listing, and revoking a project's
// links: the answer that makes one holds its URL, with a token in the
// fragment whose secret the database holds only a hash of, as it does of the
// password, and no other answer holds either; the list is of every member's
// links, newest first, page by page, expired ones included, as such, and
// revoked ones left out; a value that a field does not allow, a snapshot that is not the
// project's or is not ready, and an archived project are refused; and the
// audit log records that each link was made and revoked, without its name.
//
// Verifies: FR-TEN-07/AC2
func TestPlaytestLinkLifecycle(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	h, owner, editor := f.s.main, f.as["owner"], f.as["editor"]
	p := f.project(t, "")
	snap := f.snapshot(t, p)
	before := time.Now()
	first, token := makePlaytestLink(t, h, editor, p, snap, map[string]any{"name": "  Friends of the pier ",
		"password": "sea shanty", "expires_in_days": 30})
	if first.Name != "Friends of the pier" || !first.HasPassword || first.SnapshotID != snap || first.ProjectID != p ||
		first.Expired || !first.Works || first.CreatedBy.ID != editor.body.UserID || first.CreatedBy.DisplayName != "Editor" ||
		first.ExpiresAt.Sub(first.CreatedAt) != 30*24*time.Hour ||
		first.CreatedAt.Before(before.Add(-time.Minute)) || first.CreatedAt.After(time.Now().Add(time.Minute)) {
		t.Errorf("the link is %+v", first)
	}
	secret := strings.TrimPrefix(token, p+".")
	if len(secret) != 43 {
		t.Errorf("the token is %q, want the project's ID and a secret of 43 characters", token)
	}
	if places := markerPlaces(t, f.d.Admin(t), secret, "sea shanty"); len(places) != 0 {
		t.Errorf("the database holds the link's secret or its password in %q", places)
	}
	second, _ := makePlaytestLink(t, h, owner, p, snap, nil)
	third, _ := makePlaytestLink(t, h, owner, p, snap, nil)
	if _, err := f.admin.Exec(t.Context(), "UPDATE playtest_link SET expires_at = now() WHERE id = $1",
		decode(t, ids.PlaytestLink, second.ID)); err != nil {
		t.Fatal(err)
	}
	// Another project's link is none of this one's.
	elsewhere := f.project(t, "")
	foreign := f.snapshot(t, elsewhere)
	makePlaytestLink(t, h, owner, elsewhere, foreign, nil)

	links := allPagesOf[playtestLinkBody](t, h, f.as["admin"], playtestLinksPath(p), 2)
	var got []string
	for _, l := range links {
		got = append(got, fmt.Sprintf("%s %t %t %t", l.ID, l.Expired, l.Works, l.HasPassword))
	}
	if want := []string{third.ID + " false true false", second.ID + " true false false",
		first.ID + " false true true"}; !slices.Equal(got, want) {
		t.Errorf("the links are %q, want %q", got, want)
	}
	if res := call(h, http.MethodGet, playtestLinksPath(p), nil, editor.header(false)); bytes.Contains(res.body,
		[]byte(secret)) || bytes.Contains(res.body, []byte("argon2")) {
		t.Errorf("the list holds a secret: %s", res.body)
	}

	building := addSnapshot(t, f.admin, decode(t, ids.Workspace, f.ws), decode(t, ids.Project, p), "9.0.0", "building",
		ids.UUID{}, nil)
	for what, c := range map[string]struct {
		snapshot string
		extra    map[string]any
		status   int
		code     api.Code
	}{
		"a blank name":               {snap, map[string]any{"name": "  "}, 422, api.CodeValidationFailed},
		"a name of 101 characters":   {snap, map[string]any{"name": strings.Repeat("a", 101)}, 422, api.CodeValidationFailed},
		"a name with a control":      {snap, map[string]any{"name": "a\u0007b"}, 422, api.CodeValidationFailed},
		"no days":                    {snap, map[string]any{"expires_in_days": 0}, 422, api.CodeValidationFailed},
		"91 days":                    {snap, map[string]any{"expires_in_days": 91}, 422, api.CodeValidationFailed},
		"a password of 7 characters": {snap, map[string]any{"password": "1234567"}, 422, api.CodeValidationFailed},
		// Eight code points, but what is hashed of them has four.
		"a password of 4 letters whose accents are apart": {snap, map[string]any{"password": "e\u0301e\u0301e\u0301e\u0301"},
			422, api.CodeValidationFailed},
		"a common password, in capitals": {snap, map[string]any{"password": "PASSWORD"}, 422, api.CodeValidationFailed},
		"a password of 257 characters":   {snap, map[string]any{"password": strings.Repeat("a", 257)}, 422, api.CodeValidationFailed},
		"another project's snapshot":     {foreign, nil, 404, api.CodeNotFound},
		"another's, with a password":     {foreign, map[string]any{"password": "sea shanty"}, 404, api.CodeNotFound},
		"a snapshot that is not there":   {ids.Encode(ids.Snapshot, ids.New()), nil, 404, api.CodeNotFound},
		"a snapshot that is not ready":   {building, nil, 409, api.CodeSnapshotNotReady},
		"an ID that is not a snapshot's": {p, nil, 422, api.CodeInvalidID},
	} {
		res := call(h, http.MethodPost, playtestLinksPath(p), playtestLinkRequest(t, c.snapshot, c.extra),
			editor.header(true))
		if c.code == api.CodeInvalidID {
			c.status = c.code.Status()
		}
		wantCode(t, "a link with "+what, res, c.status, c.code)
	}
	wantCode(t, "revoking another project's link", call(h, http.MethodDelete, playtestLinkPath(elsewhere, first.ID), nil,
		owner.header(true)), http.StatusNotFound, api.CodeNotFound)

	// An archived project's links are revoked, and none is made.
	if res := call(h, http.MethodPost, projectPath(p)+"/archive", nil, owner.header(true)); res.status != http.StatusOK {
		t.Fatalf("archiving the project: %d %s", res.status, res.body)
	}
	wantCode(t, "a link of an archived project", call(h, http.MethodPost, playtestLinksPath(p),
		playtestLinkRequest(t, snap, nil), editor.header(true)), http.StatusConflict, api.CodeProjectArchived)
	if res := call(h, http.MethodDelete, playtestLinkPath(p, first.ID), nil, owner.header(true)); res.status !=
		http.StatusNoContent {
		t.Errorf("revoking a link of an archived project: %d %s", res.status, res.body)
	}
	left := allPagesOf[playtestLinkBody](t, h, editor, playtestLinksPath(p), 50)
	if len(left) != 2 || left[0].ID != third.ID || left[1].ID != second.ID {
		t.Errorf("the links once the first is revoked are %+v", left)
	}

	subject := decode(t, ids.PlaytestLink, first.ID)
	for action, metadata := range map[string]map[string]any{
		"playtest_link.create": {"project_id": decode(t, ids.Project, p).String(),
			"snapshot_id": decode(t, ids.Snapshot, snap).String(), "password": true},
		"playtest_link.revoke": {"project_id": decode(t, ids.Project, p).String(),
			"snapshot_id": decode(t, ids.Snapshot, snap).String(),
			"user_id":     decode(t, ids.User, editor.body.UserID).String()},
	} {
		if n := f.count(t, `SELECT count(*) FROM audit_entry WHERE action = $1 AND subject_id = $2
			AND workspace_id = $3 AND metadata @> $4::jsonb AND metadata::text NOT LIKE '%pier%'`, action, subject,
			decode(t, ids.Workspace, f.ws), string(jsonBody(t, metadata))); n != 1 {
			t.Errorf("the audit log has %d entries of %s, want 1 with %v", n, action, metadata)
		}
	}
}

// TestPlaytestPassword checks that a link with a password opens neither its
// snapshot nor the feedback box without it, or with another, which 403
// playtest_password_required says, and both with it; that a link without one
// takes any; and that a revoked link does not tell that it had one.
func TestPlaytestPassword(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	h, editor := f.s.main, f.as["editor"]
	p := f.project(t, "")
	f.board(t, p)
	snap := f.snapshot(t, p)
	link, token := makePlaytestLink(t, h, editor, p, snap, map[string]any{"password": "příliš žluťoučký"})
	for what, password := range map[string]string{"no password": "", "another password": "prilis zlutoucky"} {
		wantCode(t, "the snapshot with "+what, loadPlaytest(t, h, token, password), http.StatusForbidden,
			api.CodePlaytestPassword)
		wantCode(t, "feedback with "+what, leaveFeedback(t, h, token, "Hello", map[string]any{"password": password}),
			http.StatusForbidden, api.CodePlaytestPassword)
	}
	if res := loadPlaytest(t, h, token, "příliš žluťoučký"); res.status != http.StatusOK {
		t.Errorf("the snapshot with the password: %d %s", res.status, res.body)
	}
	if res := leaveFeedback(t, h, token, "Hello", map[string]any{"password": "příliš žluťoučký"}); res.status !=
		http.StatusNoContent {
		t.Errorf("feedback with the password: %d %s", res.status, res.body)
	}
	if n := len(listComments(t, h, editor, p)); n != 1 {
		t.Errorf("the project has %d comments, want the one left with the password", n)
	}
	_, open := makePlaytestLink(t, h, editor, p, snap, map[string]any{"password": ""})
	if res := loadPlaytest(t, h, open, "anything"); res.status != http.StatusOK {
		t.Errorf("a link without a password, sent one: %d %s", res.status, res.body)
	}
	if res := call(h, http.MethodDelete, playtestLinkPath(p, link.ID), nil, editor.header(true)); res.status !=
		http.StatusNoContent {
		t.Fatalf("revoking the link: %d %s", res.status, res.body)
	}
	wantDead(t, "the revoked link with a password", h, token)
}

// TestPlaytestFeedback checks that feedback is a comment of the project that
// starts a thread on the node where the tester was, with its lines as
// paragraphs, without an author, naming the version, the link, and the
// tester, if they gave a name; that it is on the node's board once the node
// is in the trash, and otherwise on the project's entry board, or its oldest,
// and refused for a project without one; that what is not valid is refused;
// that the operation log names nobody, and nobody is notified; that members
// answer and resolve its thread, that nobody edits it, and that an editor
// deletes it, and undoes that, and a commenter does not.
func TestPlaytestFeedback(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	h, owner, editor, commenter := f.s.main, f.as["owner"], f.as["editor"], f.as["commenter"]
	p := f.project(t, "")
	_, token := makePlaytestLink(t, h, editor, p, f.snapshot(t, p), map[string]any{"name": "Round one"})
	wantCode(t, "feedback on a project without a board", leaveFeedback(t, h, token, "Hello", nil),
		http.StatusConflict, api.CodePlaytestFeedbackClosed)
	oldest, entry, far := f.board(t, p), f.board(t, p), f.board(t, p)
	node := f.boardNode(t, p, far)

	// leave leaves feedback, and returns the comment that it became.
	seen := map[string]bool{}
	leave := func(body string, extra map[string]any) comment.CommentBody {
		t.Helper()
		if res := leaveFeedback(t, h, token, body, extra); res.status != http.StatusNoContent || len(res.body) != 0 {
			t.Fatalf("leaving feedback: %d %s", res.status, res.body)
		}
		for _, c := range listComments(t, h, commenter, p) {
			if !seen[c.ID] {
				seen[c.ID] = true
				return c
			}
		}
		t.Fatal("the feedback is not among the project's comments")
		return comment.CommentBody{}
	}

	c := leave("  The keeper scared me.\r\n\nMore of him!\n", map[string]any{"node_id": node, "tester_name": " Ida "})
	if c.TargetID != node || c.ParentID != "" || c.Author != nil || c.Playtest == nil ||
		*c.Playtest != (comment.CommentPlaytest{Version: c.Playtest.Version, Link: "Round one", TesterName: "Ida"}) ||
		c.Playtest.Version == "" || len(c.Mentions) != 0 {
		t.Errorf("the feedback is %+v of %+v", c, c.Playtest)
	}
	var lines []string
	for _, b := range c.Body.Blocks {
		line := ""
		for _, in := range b.(*richtext.Paragraph).Inlines {
			line += in.(*richtext.Text).Text
		}
		lines = append(lines, line)
	}
	if want := []string{"The keeper scared me.", "", "More of him!"}; !slices.Equal(lines, want) {
		t.Errorf("the feedback's paragraphs are %q, want %q", lines, want)
	}
	if n := f.count(t, `SELECT count(*) FROM operation WHERE project_id = $1 AND type = 'comment.create'
		AND actor_user_id IS NULL AND actor_token_id IS NULL`, decode(t, ids.Project, p)); n != 1 {
		t.Errorf("the log has %d operations of the feedback that name nobody, want 1", n)
	}
	if n := f.count(t, "SELECT count(*) FROM notification"); n != 0 {
		t.Errorf("the feedback notified %d users, want none", n)
	}

	// Its thread is one that members answer and resolve.
	reply := newCommentID()
	resultFrom(t, postComment(t, h, commenter, p, reply, "", c.ID, "Thank you"))
	seen[reply] = true
	resultFrom(t, commentCommand(t, h, commenter, p, "comment.resolve", c.ID, nil))
	resultFrom(t, commentCommand(t, h, commenter, p, "comment.unresolve", c.ID, nil))

	// Nobody edits it, and who may manage the links deletes it.
	for who, si := range map[string]signedIn{"owner": owner, "editor": editor, "commenter": commenter} {
		wantCode(t, "the edit by the "+who, commentCommand(t, h, si, p, "comment.edit", c.ID,
			map[string]any{"body": paragraph("Mine now")}), http.StatusForbidden, api.CodeAuthorRequired)
	}
	wantCode(t, "the deletion by a commenter", commentCommand(t, h, commenter, p, "comment.delete", c.ID, nil),
		http.StatusForbidden, api.CodeAuthorRequired)
	undo := undoOf(t, commentCommand(t, h, owner, p, "comment.delete", c.ID, nil))
	for _, x := range listComments(t, h, editor, p) {
		if x.ID == c.ID && (!x.Deleted || x.Playtest != nil || x.Body != nil) {
			t.Errorf("the deleted feedback is shown as %+v", x)
		}
	}
	wantCode(t, "a commenter's restoration", call(h, http.MethodPost, commandsPath(p), commandBatch(t, undo...),
		commenter.header(true)), http.StatusForbidden, api.CodeAuthorRequired)
	resultFrom(t, call(h, http.MethodPost, commandsPath(p), commandBatch(t, undo...), owner.header(true)))
	for _, x := range listComments(t, h, editor, p) {
		if x.ID == c.ID && (x.Deleted || x.Playtest == nil || x.Playtest.TesterName != "Ida") {
			t.Errorf("the restored feedback is shown as %+v", x)
		}
	}

	// Without the node, it is on what is nearest.
	project := decode(t, ids.Project, p)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := f.admin.Exec(t.Context(), sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	if c := leave("No node, no entry", nil); c.TargetID != oldest || c.Playtest == nil || c.Playtest.TesterName != "" {
		t.Errorf("the feedback without a node is on %s, want the oldest board, %s", c.TargetID, oldest)
	}
	exec(`UPDATE project SET settings = jsonb_set(settings, '{entry}', jsonb_build_object('board_id', $2::text))
		WHERE id = $1`, project, entry)
	stranger := f.node(t, f.project(t, ""))
	for what, extra := range map[string]map[string]any{"without a node": nil,
		"with a node that is not there":  {"node_id": newNodeID()},
		"with a node of another project": {"node_id": stranger}} {
		if c := leave("On the entry board", extra); c.TargetID != entry {
			t.Errorf("the feedback %s is on %s, want the entry board, %s", what, c.TargetID, entry)
		}
	}
	exec("UPDATE node SET deleted_at = now() WHERE id = $1", decode(t, ids.Node, node))
	if c := leave("The node is gone", map[string]any{"node_id": node}); c.TargetID != far {
		t.Errorf("the feedback on a node in the trash is on %s, want its board, %s", c.TargetID, far)
	}

	// A name of characters that show nothing is no name.
	if c := leave("Nobody's", map[string]any{"tester_name": " \u200b\u2060 "}); c.Playtest == nil ||
		c.Playtest.TesterName != "" {
		t.Errorf("the feedback of a tester whose name shows nothing is of %+v, want no name", c.Playtest)
	}

	count := len(listComments(t, h, owner, p))
	for what, c := range map[string]struct {
		body  string
		extra map[string]any
	}{
		"nothing":                      {"", nil},
		"blanks alone":                 {" \n\t\u200b ", nil},
		"a control character":          {"a\u0000b", nil},
		"10,001 characters":            {strings.Repeat("a", comment.MaxBodyLength+1), nil},
		"a tester's name of 101":       {"Hi", map[string]any{"tester_name": strings.Repeat("a", 101)}},
		"a tester's name of two lines": {"Hi", map[string]any{"tester_name": "a\nb"}},
		"a board's ID as the node's":   {"Hi", map[string]any{"node_id": oldest}},
	} {
		wantCode(t, "feedback of "+what, leaveFeedback(t, h, token, c.body, c.extra), http.StatusUnprocessableEntity,
			api.CodeValidationFailed)
	}
	if n := len(listComments(t, h, owner, p)); n != count {
		t.Errorf("the refused feedback left %d comments", n-count)
	}
	if c := leave(strings.Repeat("é", comment.MaxBodyLength), nil); len(c.Body.Blocks) != 1 {
		t.Errorf("the longest feedback has %d paragraphs", len(c.Body.Blocks))
	}
}

// trashingDB runs the transactions of a playtest.Service, and calls trash
// after each.
type trashingDB struct {
	playtest.DB
	trash func()
}

func (d trashingDB) InTx(ctx context.Context, scope database.Scope, fn func(tx pgx.Tx) error) error {
	err := d.DB.InTx(ctx, scope, fn)
	d.trash()
	return err
}

// TestPlaytestFeedbackPastTheTrash checks that feedback whose board goes to
// the trash after it was found, and before the comment is posted, is on the
// board that is nearest then, and that a project whose boards go faster than
// that is answered as one that takes no feedback, rather than with a refusal
// of a target, which the tester named none of.
func TestPlaytestFeedbackPastTheTrash(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	h, owner := f.s.main, f.as["owner"]
	p := f.project(t, "")
	_, token := makePlaytestLink(t, h, owner, p, f.snapshot(t, p), nil)
	// leave leaves feedback while the oldest board of the project goes to the
	// trash after each of the service's first trashed transactions: the one
	// that reads the link, and one for each board that it finds.
	leave := func(trashed int) error {
		db := trashingDB{DB: readyDB{f.s.ready}, trash: func() {
			if trashed--; trashed < 0 {
				return
			}
			if _, err := f.admin.Exec(t.Context(), `UPDATE board SET deleted_at = now() WHERE id = (SELECT id FROM board
				WHERE project_id = $1 AND deleted_at IS NULL ORDER BY created_at, id LIMIT 1)`,
				decode(t, ids.Project, p)); err != nil {
				t.Error(err)
			}
		}}
		return playtest.New(db, playtest.Options{Projects: f.s.projects, Snapshots: f.s.snapshots, Pipeline: f.s.commands,
			CountFeedback: func(context.Context, ids.UUID) error { return nil }}).Feedback(t.Context(),
			playtest.Pass{Token: secret.New(token)}, playtest.Feedback{Body: "Where am I?"})
	}
	for range 3 {
		f.board(t, p)
	}
	last := f.board(t, p)
	if err := leave(3); err != nil {
		t.Fatalf("feedback whose boards went to the trash twice: %v", err)
	}
	if got := listComments(t, h, owner, p); len(got) != 1 || got[0].TargetID != last {
		t.Errorf("the project has the comments %+v, want one on the board %s", got, last)
	}
	for range 4 {
		f.board(t, p)
	}
	if err := leave(4); !errors.Is(err, playtest.ErrFeedbackClosed) {
		t.Errorf("feedback whose boards went to the trash each time: %v, want ErrFeedbackClosed", err)
	}
	if n := f.count(t, "SELECT count(*) FROM comment WHERE project_id = $1", decode(t, ids.Project, p)); n != 1 {
		t.Errorf("the project has %d comments, want the first alone", n)
	}
}

// TestPlaytestFeedbackLimit checks that a link takes only so much feedback in
// an hour, that another link of the project takes its own, and that feedback
// that the project takes none of, as it has no board or is archived, uses up
// nothing of it (PRD NFR-SEC-06).
//
// Verifies: NFR-SEC-06
func TestPlaytestFeedbackLimit(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	h := f.s.main
	p := f.project(t, "")
	snap := f.snapshot(t, p)
	_, one := makePlaytestLink(t, h, f.as["owner"], p, snap, nil)
	_, two := makePlaytestLink(t, h, f.as["owner"], p, snap, nil)
	policy := ratelimit.DefaultPolicy()
	if got := policy.Rates[ratelimit.PlaytestFeedback]; got.Period != time.Hour || got.Limits[ratelimit.Link] != 200 {
		t.Errorf("the policy allows a link's feedback %+v, want 200 an hour", got)
	}
	policy.Rates[ratelimit.PlaytestFeedback] = ratelimit.Rate{Period: time.Hour,
		Limits: map[ratelimit.Kind]int{ratelimit.Link: 2}}
	f.s.limits = ratelimit.New(readyDB{f.s.ready}, policy)
	// The requests must fall in one window of an hour.
	f.d.AwaitWindow(t, time.Hour, time.Minute)
	// closed leaves more feedback than the limit, which the project refuses.
	closed := func(what string) {
		t.Helper()
		for range 3 {
			wantCode(t, "feedback on "+what, leaveFeedback(t, h, one, "Hello", nil), http.StatusConflict,
				api.CodePlaytestFeedbackClosed)
		}
	}
	closed("a project without a board")
	f.board(t, p)
	for _, c := range []struct{ action, what string }{{"archive", "an archived project"}, {"unarchive", ""}} {
		if res := call(h, http.MethodPost, projectPath(p)+"/"+c.action, nil, f.as["owner"].header(true)); res.status !=
			http.StatusOK {
			t.Fatalf("%s: %d %s", c.action, res.status, res.body)
		}
		if c.what != "" {
			closed(c.what)
		}
	}
	for i := range 2 {
		if res := leaveFeedback(t, h, one, "Hello", nil); res.status != http.StatusNoContent {
			t.Fatalf("feedback %d: %d %s", i+1, res.status, res.body)
		}
	}
	res := leaveFeedback(t, h, one, "Hello", nil)
	if res.status != http.StatusTooManyRequests || res.code() != api.CodeRateLimited ||
		res.details(t)["bucket"] != "playtest_feedback" || headerInt(res, "Retry-After") < 1 {
		t.Errorf("the third feedback of a link: %d %s %v", res.status, res.body, res.header)
	}
	wantPlays(t, "the link whose feedback is used up", h, one)
	if res := leaveFeedback(t, h, two, "Hello", nil); res.status != http.StatusNoContent {
		t.Errorf("the other link's feedback: %d %s", res.status, res.body)
	}
	if n := len(listComments(t, h, f.as["owner"], p)); n != 3 {
		t.Errorf("the project has %d comments, want 3", n)
	}
}

// TestPlaytestFeedbackRoundTrip checks that an authoring export holds the
// feedback of a playtest with what it says of the playtest, and no playtest
// link, and that the import of the archive gives the copy the same feedback,
// without a link.
func TestPlaytestFeedbackRoundTrip(t *testing.T) {
	t.Parallel()
	f := newAuthoringFixture(t)
	openMaintenance(t, f.s, f.d)
	h := f.s.main
	_, token := makePlaytestLink(t, h, f.owner, f.project, f.release.ID, map[string]any{"name": "Round one"})
	for _, extra := range []map[string]any{{"node_id": f.node, "tester_name": "Ida"}, {"node_id": f.node}} {
		if res := leaveFeedback(t, h, token, "The keeper scared me.", extra); res.status != http.StatusNoContent {
			t.Fatalf("leaving feedback: %d %s", res.status, res.body)
		}
	}
	files := exportedArchive(t, f)
	validateArchive(t, files)
	var exported []authoring.Playtest
	for _, c := range items[authoring.Comment](t, files, "comments.json") {
		if c.Playtest != nil {
			if c.AuthorID != "" {
				t.Errorf("the exported feedback has the author %s", c.AuthorID)
			}
			exported = append(exported, *c.Playtest)
		}
	}
	want := []authoring.Playtest{{Version: "1.0.0", Link: "Round one", TesterName: "Ida"},
		{Version: "1.0.0", Link: "Round one"}}
	if !slices.Equal(exported, want) {
		t.Errorf("the archive's feedback is of %+v, want %+v", exported, want)
	}
	for name, data := range files {
		if bytes.Contains(data, []byte(strings.TrimPrefix(token, f.project+"."))) ||
			bytes.Contains(data, []byte("ptl_")) {
			t.Errorf("%s holds the link", name)
		}
	}
	got := mustImport(t, f.s, f.owner, f.ws, zipOf(t, files), "")
	var imported []comment.CommentPlaytest
	for _, c := range listComments(t, h, f.owner, got.ProjectID) {
		if c.Playtest != nil {
			imported = append(imported, *c.Playtest)
		}
	}
	slices.SortFunc(imported, func(a, b comment.CommentPlaytest) int { return strings.Compare(b.TesterName, a.TesterName) })
	if !slices.Equal(imported, []comment.CommentPlaytest{{Version: "1.0.0", Link: "Round one", TesterName: "Ida"},
		{Version: "1.0.0", Link: "Round one"}}) {
		t.Errorf("the copy's feedback is of %+v", imported)
	}
	if links := allPagesOf[playtestLinkBody](t, h, f.owner, playtestLinksPath(got.ProjectID), 50); len(links) != 0 {
		t.Errorf("the copy has the links %+v, want none", links)
	}
}
