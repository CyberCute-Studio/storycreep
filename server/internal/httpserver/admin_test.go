package httpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/authoring"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/email/emailtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/role"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
)

const (
	adminPath           = "/api/v1/admin"
	adminOverviewPath   = adminPath + "/overview"
	adminConfigPath     = adminPath + "/configuration"
	adminEmailTestPath  = adminPath + "/email-test"
	adminUsersPath      = adminPath + "/users"
	adminWorkspacesPath = adminPath + "/workspaces"
	adminJobsPath       = adminPath + "/jobs"
)

func adminUserPath(id string) string      { return adminUsersPath + "/" + id }
func adminWorkspacePath(id string) string { return adminWorkspacesPath + "/" + id }

// adminAs sends a request of the instance-admin area as si, and fails the
// test unless it is answered with want.
func adminAs(t *testing.T, h http.Handler, si signedIn, method, path string, want int) response {
	t.Helper()
	res := call(h, method, path, nil, si.header(method != http.MethodGet))
	if res.status != want {
		t.Fatalf("%s %s: %d %s, want %d", method, path, res.status, res.body, want)
	}
	return res
}

// adminUserOf returns the account of an answer of the area.
func adminUserOf(t *testing.T, res response) adminUserBody {
	t.Helper()
	var u adminUserBody
	if err := json.Unmarshal(res.body, &u); err != nil {
		t.Fatal(err)
	}
	return u
}

// adminWorkspaceOf returns the workspace of an answer of the area.
func adminWorkspaceOf(t *testing.T, res response) adminWorkspaceBody {
	t.Helper()
	var w adminWorkspaceBody
	if err := json.Unmarshal(res.body, &w); err != nil {
		t.Fatal(err)
	}
	return w
}

// instanceAuditActions returns the actions of the audit log's entries that belong to
// no workspace, oldest first.
func instanceAuditActions(t *testing.T, d *dbtest.Database) []string {
	t.Helper()
	rows, err := d.Admin(t).Query(context.Background(), `SELECT action || coalesce(' ' || (metadata ->> 'operation'),
		'') || coalesce(' ' || (metadata ->> 'reason'), '') FROM audit_entry
		WHERE workspace_id IS NULL ORDER BY created_at, id`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var a string
		if err := rows.Scan(&a); err != nil {
			t.Fatal(err)
		}
		out = append(out, a)
	}
	return out
}

// TestInstanceAdminAreaRefusesOthers checks that every route of the
// instance-admin area answers a user who is not an instance admin, a
// workspace's admin or owner among them, with 403 instance_admin_required,
// and an API token with 403 session_required, and that only an instance
// admin's account says that it may use the area, which the web app's
// navigation reads.
//
// Verifies: FR-ADMIN-03/AC1
func TestInstanceAdminAreaRefusesOthers(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	h := f.s.main
	owner := f.as["owner"]
	editor := f.as["editor"]
	editorID := editor.body.UserID
	routes := []struct{ method, path string }{
		{http.MethodGet, adminOverviewPath}, {http.MethodGet, adminConfigPath},
		{http.MethodPost, adminEmailTestPath}, {http.MethodGet, adminUsersPath},
		{http.MethodPost, adminUserPath(editorID) + "/suspend"}, {http.MethodPost, adminUserPath(editorID) + "/unsuspend"},
		{http.MethodPost, adminUserPath(editorID) + "/two-factor/reset"},
		{http.MethodDelete, adminUserPath(editorID)}, {http.MethodPost, adminUserPath(editorID) + "/restore"},
		{http.MethodGet, adminWorkspacesPath}, {http.MethodPost, adminWorkspacePath(f.ws) + "/suspend"},
		{http.MethodPost, adminWorkspacePath(f.ws) + "/unsuspend"}, {http.MethodDelete, adminWorkspacePath(f.ws)},
		{http.MethodPost, adminWorkspacePath(f.ws) + "/restore"}, {http.MethodGet, adminJobsPath},
		{http.MethodPost, adminJobsPath + "/1/retry"}, {http.MethodPost, adminJobsPath + "/1/cancel"},
		{http.MethodPost, resetLinksPath}, {http.MethodPost, verificationLinksPath},
	}
	declared := 0
	for r := range h.Routes() {
		if strings.HasPrefix(r.Pattern, adminPath+"/") {
			declared++
		}
	}
	if declared != len(routes) {
		t.Errorf("the area has %d routes, and the test tries %d", declared, len(routes))
	}
	for _, r := range matrixRoles {
		if r == "owner" {
			// The fixture's owner is the instance's, an instance admin.
			continue
		}
		for _, rt := range routes {
			res := call(h, rt.method, rt.path, nil, f.as[r].header(rt.method != http.MethodGet))
			wantCode(t, fmt.Sprintf("%s %s as the workspace's %s", rt.method, rt.path, r), res, http.StatusForbidden,
				api.CodeInstanceAdminRequired)
		}
	}
	token := makeToken(t, h, owner, workspaceTokensPath(f.ws), "project:read")
	for _, rt := range routes {
		res := call(h, rt.method, rt.path, nil, bearer(token.Secret))
		wantCode(t, rt.method+" "+rt.path+" with an API token", res, http.StatusForbidden, api.CodeSessionRequired)
	}
	// The instance admin passes the check of every route that changes
	// nothing.
	openMaintenance(t, f.s, f.d)
	for _, path := range []string{adminOverviewPath, adminConfigPath, adminUsersPath, adminWorkspacesPath,
		adminJobsPath} {
		adminAs(t, h, owner, http.MethodGet, path, http.StatusOK)
	}
	for who, want := range map[string]bool{"owner": true, "admin": false, "editor": false} {
		var a accountBody
		res := call(h, http.MethodGet, accountPath, nil, f.as[who].header(false))
		if err := json.Unmarshal(res.body, &a); err != nil || a.InstanceAdmin != want {
			t.Errorf("the %s's account says instance_admin %v, want %v: %s", who, a.InstanceAdmin, want, res.body)
		}
	}
}

// TestAdminConfigurationRedactsSecrets checks that the configuration screen
// shows every key, but no secret: neither a secret key's value nor the
// password of a URL, and that the server logs none of them while it answers.
//
// Verifies: FR-ADMIN-03/AC2
func TestAdminConfigurationRedactsSecrets(t *testing.T) {
	t.Parallel()
	secrets := []string{"smtp-pass-6417", "maintenance-pass-2290", "metrics-token-8841-0123456789abcdef"}
	env := map[string]string{
		"STORYCREEP_SMTP_URL":                 "smtp://jo:" + secrets[0] + "@smtp.example.com:587",
		"STORYCREEP_SMTP_FROM":                "noreply@example.com",
		"STORYCREEP_DATABASE_MAINTENANCE_URL": "postgres://storycreep_maintainer:" + secrets[1] + "@db:5432/storycreep",
		"STORYCREEP_METRICS_TOKEN":            secrets[2],
		"STORYCREEP_ASSET_STORAGE":            "s3://key-id:s3-secret-5512@s3.example.com/bucket",
		"STORYCREEP_DATABASE_ADMIN_URL":       "postgres://postgres:admin-pass-7310@db:5432/storycreep",
		"STORYCREEP_SIGNUP":                   "open",
		"STORYCREEP_NO_SUCH_KEY":              "x",
	}
	secrets = append(secrets, "s3-secret-5512", "admin-pass-7310")
	// The admin registers on a server that sends no email, and signs in to
	// one of the configuration of env, on the same database.
	first, d := readyServer(t, openSignup)
	newAccount(t, first.main, "admin@example.com")
	if _, err := d.Admin(t).Exec(context.Background(), `UPDATE "user" SET is_instance_admin = true`); err != nil {
		t.Fatal(err)
	}
	cfg := loadConfig(t, env)
	var log logBuffer
	s := newServer(cfg, slog.New(slog.NewJSONHandler(&log, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { _ = s.assets.Storage().Close() })
	s.ready.db.Store(d.Open(t))
	s.ready.setPhase(phaseReady)
	admin := signIn(t, s.main, "admin@example.com")
	res := adminAs(t, s.main, admin, http.MethodGet, adminConfigPath, http.StatusOK)
	var c adminConfigurationBody
	if err := json.Unmarshal(res.body, &c); err != nil {
		t.Fatal(err)
	}
	keys := map[string]string{}
	for _, e := range c.Entries {
		keys[e.Key] = e.Value
	}
	if len(c.Entries) != len(cfg.Entries()) || len(c.Capabilities) == 0 || len(c.Warnings) == 0 {
		t.Errorf("the screen shows %d keys, %d capabilities, and %d warnings, want %d keys and some of each",
			len(c.Entries), len(c.Capabilities), len(c.Warnings), len(cfg.Entries()))
	}
	if keys["STORYCREEP_METRICS_TOKEN"] != secret.Redacted || keys["STORYCREEP_SIGNUP"] != "open" ||
		keys["STORYCREEP_SMTP_URL"] != "smtp://<redacted>@smtp.example.com:587" {
		t.Errorf("the screen shows %v", keys)
	}
	for _, s := range secrets {
		if strings.Contains(string(res.body), s) || strings.Contains(log.String(), s) {
			t.Errorf("the screen or the log holds the secret %q", s)
		}
	}
}

// TestOperatorAccessIsAudited checks that in hosted mode, where only operator
// accounts may use the instance-admin area, the audit log records every
// request of an instance admin there, naming its operation, and that in
// self-hosted mode it records only the changes; and that hosted mode refuses
// to let an instance admin act as every workspace's owner.
//
// Verifies: FR-ADMIN-03/AC3, FR-TEN-07/AC2
func TestOperatorAccessIsAudited(t *testing.T) {
	t.Parallel()
	for _, mode := range []string{"hosted", "self-hosted"} {
		env := map[string]string{"STORYCREEP_MODE": mode, "STORYCREEP_SIGNUP": "open",
			"STORYCREEP_PUBLIC_URL": "https://storycreep.example.com"}
		if mode == "self-hosted" {
			env["STORYCREEP_PUBLIC_URL"] = testPublicURL
		}
		s, d := readyServer(t, env)
		openMaintenance(t, s, d)
		newAccount(t, s.main, "operator@example.com")
		newAccount(t, s.main, "jo@example.com")
		if _, err := d.Admin(t).Exec(context.Background(), `UPDATE "user" SET is_instance_admin = true
			WHERE email = 'operator@example.com'`); err != nil {
			t.Fatal(err)
		}
		operator, jo := signIn(t, s.main, "operator@example.com"), signIn(t, s.main, "jo@example.com")
		for _, path := range []string{adminOverviewPath, adminConfigPath, adminUsersPath, adminWorkspacesPath,
			adminJobsPath} {
			adminAs(t, s.main, operator, http.MethodGet, path, http.StatusOK)
		}
		adminAs(t, s.main, operator, http.MethodPost, adminUserPath(jo.body.UserID)+"/suspend", http.StatusOK)
		wantCode(t, "a refused request", call(s.main, http.MethodGet, adminOverviewPath, nil, jo.header(false)),
			http.StatusUnauthorized, api.CodeUnauthenticated)
		var got []string
		for _, a := range instanceAuditActions(t, d) {
			if strings.HasPrefix(a, "instance.") || strings.HasPrefix(a, "account.") {
				got = append(got, a)
			}
		}
		want := []string{"account.suspend"}
		if mode == "hosted" {
			want = []string{"instance.admin_access getAdminOverview", "instance.admin_access getAdminConfiguration",
				"instance.admin_access listAdminUsers", "instance.admin_access listAdminWorkspaces",
				"instance.admin_access listAdminJobs", "instance.admin_access suspendUser", "account.suspend"}
		}
		if !slices.Equal(got, want) {
			t.Errorf("%s: the audit log records %q, want %q", mode, got, want)
		}
	}
	_, err := config.Load(config.Options{Env: config.MapEnvironment(map[string]string{"STORYCREEP_MODE": "hosted",
		"STORYCREEP_PUBLIC_URL": "https://storycreep.example.com", "STORYCREEP_DATABASE_URL": testDatabaseURL,
		"STORYCREEP_SMTP_URL": testSMTPURL, "STORYCREEP_SMTP_FROM": testSMTPFrom,
		"STORYCREEP_ASSET_STORAGE": testS3URL, "STORYCREEP_INSTANCE_ADMIN_ACCESS": "on"})})
	if err == nil || !strings.Contains(err.Error(), "STORYCREEP_INSTANCE_ADMIN_ACCESS") {
		t.Errorf("hosted mode with STORYCREEP_INSTANCE_ADMIN_ACCESS=on: %v, want a refusal that names the key", err)
	}
}

// TestAdminSuspendsAccount checks an account's suspension: it signs the
// account out, revoking and recording its active sessions alone, refuses its
// sign-ins and its API tokens until it is lifted, shows in the list of
// suspended accounts, and is refused for the admin's own account.
//
// Verifies: FR-TEN-07/AC2
func TestAdminSuspendsAccount(t *testing.T) {
	t.Parallel()
	s, d, admin := setUpWithAdmin(t, nil)
	h := s.main
	jo := newNamedAccount(t, h, "jo@example.com", "Jo")
	ws := itemIDs(t, h, jo.header(false), workspacesPath)[0]
	token := makeToken(t, h, jo, workspaceTokensPath(ws), "project:read")
	// A session that ended long ago, past its lifetime and its idle time,
	// though its expires_at has not passed, which the suspension leaves as
	// it is.
	if _, err := d.Admin(t).Exec(context.Background(), `INSERT INTO session (id, user_id, token_hash, created_at,
		last_seen_at, expires_at) VALUES (gen_random_uuid(), $1, sha256(gen_random_uuid()::text::bytea),
		now() - interval '400 days', now() - interval '400 days', now() + interval '1 day')`,
		decode(t, ids.User, jo.body.UserID)); err != nil {
		t.Fatal(err)
	}

	u := adminUserOf(t, adminAs(t, h, admin, http.MethodPost, adminUserPath(jo.body.UserID)+"/suspend",
		http.StatusOK))
	if u.Status != "suspended" || u.SuspendedAt == nil {
		t.Errorf("the suspended account is %+v", u)
	}
	again := adminUserOf(t, adminAs(t, h, admin, http.MethodPost, adminUserPath(jo.body.UserID)+"/suspend",
		http.StatusOK))
	if !again.SuspendedAt.Equal(*u.SuspendedAt) {
		t.Errorf("a second suspension moved its time from %v to %v", u.SuspendedAt, again.SuspendedAt)
	}
	wantCode(t, "the suspended account's session", call(h, http.MethodGet, accountPath, nil, jo.header(false)),
		http.StatusUnauthorized, api.CodeUnauthenticated)
	if res := send(h, http.MethodPost, loginPath, credentials(t, "jo@example.com", testPassword), "", nil); res.status !=
		http.StatusUnauthorized {
		t.Errorf("sign in while suspended: %d %s, want 401", res.status, res.body)
	}
	if res := call(h, http.MethodGet, whoAmIPath, nil, bearer(token.Secret)); res.status != http.StatusUnauthorized {
		t.Errorf("the suspended account's token: %d %s, want 401", res.status, res.body)
	}
	if got := itemIDs(t, h, admin.header(false), adminUsersPath+"?status=suspended"); !slices.Equal(got,
		[]string{jo.body.UserID}) {
		t.Errorf("the suspended accounts are %v", got)
	}
	if got := itemIDs(t, h, admin.header(false), adminUsersPath+"?query=JO%40"); !slices.Equal(got,
		[]string{jo.body.UserID}) {
		t.Errorf("the accounts that hold JO@ are %v", got)
	}
	wantCode(t, "suspend the admin's own account", call(h, http.MethodPost,
		adminUserPath(admin.body.UserID)+"/suspend", nil, admin.header(true)), http.StatusConflict, api.CodeOwnAccount)
	wantCode(t, "delete the admin's own account", call(h, http.MethodDelete, adminUserPath(admin.body.UserID), nil,
		admin.header(true)), http.StatusConflict, api.CodeOwnAccount)

	u = adminUserOf(t, adminAs(t, h, admin, http.MethodPost, adminUserPath(jo.body.UserID)+"/unsuspend",
		http.StatusOK))
	if u.Status != "active" || u.SuspendedAt != nil {
		t.Errorf("the account whose suspension was lifted is %+v", u)
	}
	signIn(t, h, "jo@example.com")
	if res := call(h, http.MethodGet, whoAmIPath, nil, bearer(token.Secret)); res.status != http.StatusOK {
		t.Errorf("the token once the suspension is lifted: %d %s", res.status, res.body)
	}
	var reasons []string
	for _, a := range instanceAuditActions(t, d) {
		if strings.HasPrefix(a, "account.") || a == "auth.session_revoke account_suspended" {
			reasons = append(reasons, a)
		}
	}
	// The entries of one transaction share their time, in no order.
	slices.Sort(reasons)
	if want := []string{"account.suspend", "account.unsuspend", "auth.session_revoke account_suspended"}; !slices.Equal(
		reasons, want) {
		t.Errorf("the audit log records %q, want %q", reasons, want)
	}
}

// TestAdminDeletesAccount checks an instance admin's deletion of an account:
// refused for a sole owner, whose suspended workspace the refusal says is
// suspended, then pending, with the workspace whose only member the account
// is, which the admin neither restores nor deletes apart from the account,
// and whose log names the admin's deletion, without an email of a link, and
// cancelled by the admin, which restores an account that was suspended as
// suspended.
func TestAdminDeletesAccount(t *testing.T) {
	t.Parallel()
	server := emailtest.Start(t, emailtest.Options{})
	env := smtpEnv(server)
	env["STORYCREEP_SIGNUP"] = "open"
	s, d := readyServer(t, env)
	openMaintenance(t, s, d)
	h := s.main
	newAccount(t, h, "admin@example.com")
	if _, err := d.Admin(t).Exec(context.Background(), `UPDATE "user" SET is_instance_admin = true`); err != nil {
		t.Fatal(err)
	}
	admin := signIn(t, h, "admin@example.com")
	jo := newNamedAccount(t, h, "jo@example.com", "Jo")
	personal := itemIDs(t, h, jo.header(false), workspacesPath)[0]
	res := send(h, http.MethodPost, workspacesPath, jsonBody(t, map[string]string{"name": "Shared"}), "",
		jo.header(true))
	var shared workspaceBody
	if res.status != http.StatusCreated || json.Unmarshal(res.body, &shared) != nil {
		t.Fatalf("create a workspace: %d %s", res.status, res.body)
	}
	mo := newNamedAccount(t, h, "mo@example.com", "Mo")
	moID := decode(t, ids.User, mo.body.UserID)
	if _, err := s.workspaces.Grant(context.Background(), decode(t, ids.Workspace, shared.ID), moID,
		role.Editor); err != nil {
		t.Fatal(err)
	}
	if got := soleOwnerOf(t, call(h, http.MethodDelete, adminUserPath(jo.body.UserID), nil,
		admin.header(true))); len(got) != 1 || got[0].ID != shared.ID || got[0].Suspended {
		t.Errorf("the refusal names %+v, want the shared workspace, not suspended", got)
	}
	// A suspended workspace holds the account back as an active one does,
	// and the refusal says so, as its owners cannot reach it.
	adminAs(t, h, admin, http.MethodPost, adminWorkspacePath(shared.ID)+"/suspend", http.StatusOK)
	if got := soleOwnerOf(t, call(h, http.MethodDelete, adminUserPath(jo.body.UserID), nil,
		admin.header(true))); len(got) != 1 || got[0].ID != shared.ID || !got[0].Suspended {
		t.Errorf("the refusal names %+v, want the shared workspace, suspended", got)
	}
	adminAs(t, h, admin, http.MethodPost, adminWorkspacePath(shared.ID)+"/unsuspend", http.StatusOK)
	if _, err := s.workspaces.Grant(context.Background(), decode(t, ids.Workspace, shared.ID), moID,
		role.Owner); err != nil {
		t.Fatal(err)
	}
	adminAs(t, h, admin, http.MethodPost, adminUserPath(jo.body.UserID)+"/suspend", http.StatusOK)
	var del adminUserDeletionBody
	res = adminAs(t, h, admin, http.MethodDelete, adminUserPath(jo.body.UserID), http.StatusOK)
	if err := json.Unmarshal(res.body, &del); err != nil {
		t.Fatal(err)
	}
	if del.User.Status != "pending_deletion" || del.User.HardDeleteAfter == nil || del.User.SuspendedAt == nil ||
		len(del.Workspaces) != 1 || del.Workspaces[0].ID != personal {
		t.Errorf("the deletion is %+v", del)
	}
	if res := send(h, http.MethodPost, loginPath, credentials(t, "jo@example.com", testPassword), "", nil); res.status !=
		http.StatusUnauthorized {
		t.Errorf("sign in while the deletion is pending: %d %s, want 401", res.status, res.body)
	}
	if n := countRows(t, d, "SELECT count(*) FROM river_job WHERE kind = 'account_deletion_email'"); n != 0 {
		t.Errorf("the admin's deletion enqueued %d emails of a cancel link", n)
	}
	var metadata map[string]any
	if err := d.Admin(t).QueryRow(context.Background(), `SELECT metadata FROM audit_entry
		WHERE workspace_id = $1 AND action = 'workspace.delete'`, decode(t, ids.Workspace, personal)).
		Scan(&metadata); err != nil {
		t.Fatal(err)
	}
	if metadata["with_account"] != true || metadata["by_instance_admin"] != true {
		t.Errorf("the deletion of the workspace deleted with the account is recorded with %v", metadata)
	}
	// The workspace deleted with the account goes, and comes back, with it
	// alone.
	wantCode(t, "restore the workspace deleted with the account", call(h, http.MethodPost,
		adminWorkspacePath(personal)+"/restore", nil, admin.header(true)), http.StatusConflict,
		api.CodeDeletedWithAccount)
	wantCode(t, "delete the workspace deleted with the account", call(h, http.MethodDelete,
		adminWorkspacePath(personal), nil, admin.header(true)), http.StatusConflict, api.CodeDeletedWithAccount)
	res = adminAs(t, h, admin, http.MethodPost, adminUserPath(jo.body.UserID)+"/restore", http.StatusOK)
	del = adminUserDeletionBody{}
	if err := json.Unmarshal(res.body, &del); err != nil {
		t.Fatal(err)
	}
	if del.User.Status != "suspended" || del.User.DeletedAt != nil || len(del.Workspaces) != 1 {
		t.Errorf("the restored account is %+v, want it suspended again, with its workspace", del)
	}
	wantCode(t, "restore an account whose deletion is not pending", call(h, http.MethodPost,
		adminUserPath(jo.body.UserID)+"/restore", nil, admin.header(true)), http.StatusNotFound, api.CodeNotFound)
	adminAs(t, h, admin, http.MethodPost, adminUserPath(jo.body.UserID)+"/unsuspend", http.StatusOK)
	signIn(t, h, "jo@example.com")
	if got := itemIDs(t, h, signIn(t, h, "jo@example.com").header(false), workspacesPath); !slices.Contains(got,
		personal) {
		t.Errorf("the restored account's workspaces are %v, without its personal one", got)
	}
	if got := server.Messages(); len(got) != 0 {
		t.Errorf("the server sent %d emails", len(got))
	}
}

// TestAdminDeletesAPendingAccount checks that an instance admin's deletion of
// an account whose user's own deletion is pending keeps its times and the
// workspace deleted with it, and makes it the admins' alone to cancel: the
// link of the user's deletion no longer cancels it, a second deletion records
// nothing, and an admin's cancellation restores the account with its
// workspace.
func TestAdminDeletesAPendingAccount(t *testing.T) {
	t.Parallel()
	s, d, admin := setUpWithAdmin(t, nil)
	openMaintenance(t, s, d)
	h := s.main
	jo := newNamedAccount(t, h, "jo@example.com", "Jo")
	joID := decode(t, ids.User, jo.body.UserID)
	own := deleteAccount(t, h, jo)
	if len(own.Workspaces) != 1 {
		t.Fatalf("the user's deletion deleted %v with the account, want its personal workspace", own.Workspaces)
	}
	before := accountAudit(t, d.Admin(t), joID)
	var del adminUserDeletionBody
	res := adminAs(t, h, admin, http.MethodDelete, adminUserPath(jo.body.UserID), http.StatusOK)
	if err := json.Unmarshal(res.body, &del); err != nil {
		t.Fatal(err)
	}
	if del.User.Status != "pending_deletion" || del.User.HardDeleteAfter == nil ||
		!del.User.HardDeleteAfter.Equal(own.HardDeleteAfter) || len(del.Workspaces) != 0 {
		t.Errorf("the admin's deletion of the pending account is %+v, want the user's times, %v",
			del, own.HardDeleteAfter)
	}
	adminAs(t, h, admin, http.MethodDelete, adminUserPath(jo.body.UserID), http.StatusOK)
	if got := accountAudit(t, d.Admin(t), joID); !slices.Equal(got, append(before, "account.delete success")) {
		t.Errorf("the account's audit log is %q, want %q and the admin's deletion once", got, before)
	}
	wantCode(t, "the user's link", cancelAccountDeletion(t, h, cancelToken(t, own.CancelURL)),
		http.StatusBadRequest, api.CodeTokenInvalid)
	res = adminAs(t, h, admin, http.MethodPost, adminUserPath(jo.body.UserID)+"/restore", http.StatusOK)
	del = adminUserDeletionBody{}
	if err := json.Unmarshal(res.body, &del); err != nil {
		t.Fatal(err)
	}
	if del.User.Status != "active" || len(del.Workspaces) != 1 || del.Workspaces[0].ID != own.Workspaces[0].ID {
		t.Errorf("the restored account is %+v, want it active, with its workspace", del)
	}
	// The account deleted again by its user has a link that cancels that
	// deletion.
	again := deleteAccount(t, h, signIn(t, h, "jo@example.com"))
	if res := cancelAccountDeletion(t, h, cancelToken(t, again.CancelURL)); res.status != http.StatusOK {
		t.Errorf("the link of the user's next deletion: %d %s", res.status, res.body)
	}

	// Once the grace period of an admin's deletion has passed, the hard
	// deletion takes the account, which nothing changes meanwhile.
	adminAs(t, h, admin, http.MethodDelete, adminUserPath(jo.body.UserID), http.StatusOK)
	if _, err := d.Admin(t).Exec(context.Background(), `UPDATE "user" SET deleted_at = now() - interval '31 days',
		hard_delete_after = now() - interval '1 second' WHERE id = $1`, joID); err != nil {
		t.Fatal(err)
	}
	before = accountAudit(t, d.Admin(t), joID)
	for _, r := range []struct{ method, path string }{
		{http.MethodDelete, adminUserPath(jo.body.UserID)},
		{http.MethodPost, adminUserPath(jo.body.UserID) + "/suspend"},
		{http.MethodPost, adminUserPath(jo.body.UserID) + "/unsuspend"},
		{http.MethodPost, adminUserPath(jo.body.UserID) + "/restore"},
	} {
		wantCode(t, r.method+" "+r.path+" once the grace period has passed", call(h, r.method, r.path, nil,
			admin.header(true)), http.StatusNotFound, api.CodeNotFound)
	}
	if got := accountAudit(t, d.Admin(t), joID); !slices.Equal(got, before) {
		t.Errorf("the refused changes of an account whose grace period has passed recorded %q", got[len(before):])
	}
}

// TestAdminChangeLocksTheAdminsAccount checks that an instance admin's change
// of an account waits for a change of the admin's own account that has not
// yet committed, as another admin's suspension of it at once, and then finds
// the admin no longer active, so that two admins who suspend each other at
// once do not both succeed and leave the instance without one: of an account
// whose ID comes after the admin's, and of one whose ID comes before it, as
// the change locks the two rows in the order of their IDs.
func TestAdminChangeLocksTheAdminsAccount(t *testing.T) {
	t.Parallel()
	s, d, admin := setUpWithAdmin(t, nil)
	h := s.main
	ctx := context.Background()
	adminID := decode(t, ids.User, admin.body.UserID)
	// IDs of one millisecond have no order (ids.NewAfter).
	later := ids.NewAfter(adminID)
	earlier := ids.UUID{0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x70, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01}
	if _, err := d.Admin(t).Exec(ctx, `INSERT INTO "user" (id, email, display_name) VALUES ($1, 'jo@example.com',
		'Jo'), ($2, 'sam@example.com', 'Sam')`, later, earlier); err != nil {
		t.Fatal(err)
	}
	for _, other := range []ids.UUID{later, earlier} {
		// Another admin's suspension of this admin, which has not committed.
		hold, err := d.Admin(t).Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := hold.Exec(ctx, `UPDATE "user" SET status = 'suspended', suspended_at = now() WHERE id = $1`,
			adminID); err != nil {
			t.Fatal(err)
		}
		done := make(chan response, 1)
		go func() {
			done <- call(h, http.MethodPost, adminUserPath(ids.Encode(ids.User, other))+"/suspend", nil,
				admin.header(true))
		}()
		// The admin's change waits for the suspension's transaction.
		for waiting := 0; waiting == 0; {
			if err := d.Admin(t).QueryRow(ctx, `SELECT count(*) FROM pg_stat_activity
				WHERE datname = current_database() AND wait_event_type = 'Lock'`).Scan(&waiting); err != nil {
				t.Fatal(err)
			}
			select {
			case res := <-done:
				_ = hold.Rollback(ctx)
				t.Fatalf("the admin's change ended before the admin's own suspension committed: %d %s",
					res.status, res.body)
			case <-time.After(10 * time.Millisecond):
			}
		}
		if err := hold.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		wantCode(t, "the change of a suspended admin", <-done, http.StatusForbidden, api.CodeInstanceAdminRequired)
		if n := countRows(t, d, `SELECT count(*) FROM "user" WHERE id = $1 AND status = 'active'`, other); n != 1 {
			t.Errorf("the suspended admin's change suspended %s", ids.Encode(ids.User, other))
		}
		if _, err := d.Admin(t).Exec(ctx, `UPDATE "user" SET status = 'active', suspended_at = NULL WHERE id = $1`,
			adminID); err != nil {
			t.Fatal(err)
		}
	}
}

// TestAdminChangesOfTheirOwnAccountAtOnce checks that two changes at once of
// an instance admin's own account, which leave it as it is, as a lifting of
// its suspension sent twice, wait for each other rather than deadlock, as
// they would if each locked the row FOR SHARE, as the admin's, before it
// locked it as the account's.
func TestAdminChangesOfTheirOwnAccountAtOnce(t *testing.T) {
	t.Parallel()
	s, d, admin := setUpWithAdmin(t, nil)
	h := s.main
	ctx := context.Background()
	// A change of the admin's account that has not committed, which both
	// changes wait for, so that they reach the row together.
	hold, err := d.Admin(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := hold.Exec(ctx, `SELECT 1 FROM "user" WHERE id = $1 FOR NO KEY UPDATE`,
		decode(t, ids.User, admin.body.UserID)); err != nil {
		t.Fatal(err)
	}
	done := make(chan response, 2)
	for range 2 {
		go func() {
			done <- call(h, http.MethodPost, adminUserPath(admin.body.UserID)+"/unsuspend", nil, admin.header(true))
		}()
	}
	for waiting := 0; waiting < 2; {
		if err := d.Admin(t).QueryRow(ctx, `SELECT count(*) FROM pg_stat_activity
			WHERE datname = current_database() AND wait_event_type = 'Lock'`).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		select {
		case res := <-done:
			_ = hold.Rollback(ctx)
			t.Fatalf("a change of the admin's own account ended before the other change committed: %d %s",
				res.status, res.body)
		case <-time.After(10 * time.Millisecond):
		}
	}
	if err := hold.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if res := <-done; res.status != http.StatusOK {
			t.Errorf("a change of the admin's own account at once with another: %d %s", res.status, res.body)
		}
	}
}

// TestAdminSuspendsWorkspace checks a workspace's suspension: every route of
// the workspace answers every member, its owner too, as though it did not
// exist, nobody lists it, and its owners cannot delete it, until the
// suspension is lifted, and that the audit log records both.
//
// Verifies: FR-TEN-07/AC2
func TestAdminSuspendsWorkspace(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	openMaintenance(t, f.s, f.d)
	params := routeParams(t, f)
	calls := routeCalls(t, f, params)
	h := f.s.main
	owner := f.as["owner"]
	w := adminWorkspaceOf(t, adminAs(t, h, owner, http.MethodPost, adminWorkspacePath(f.ws)+"/suspend",
		http.StatusOK))
	members := countRows(t, f.d, "SELECT count(*) FROM membership WHERE workspace_id = $1",
		decode(t, ids.Workspace, f.ws))
	if w.Status != "suspended" || w.SuspendedAt == nil || w.Members != int64(members) || w.Projects == 0 {
		t.Errorf("the suspended workspace is %+v", w)
	}
	for _, r := range matrixRoles {
		si := f.as[r]
		for _, c := range calls {
			res := call(h, c.route.Method, c.path, c.body, si.header(c.route.Method != http.MethodGet))
			wantCode(t, fmt.Sprintf("%s, as %s", c.route, r), res, http.StatusNotFound, api.CodeNotFound)
		}
		if got := itemIDs(t, h, si.header(false), workspacesPath); slices.Contains(got, f.ws) {
			t.Errorf("the %s's workspaces are %v, with the suspended one", r, got)
		}
	}
	entries := auditOf(t, f.admin, decode(t, ids.Workspace, f.ws))
	if want := decode(t, ids.User, owner.body.UserID).String() + " workspace.suspend"; entries[len(entries)-1] !=
		want {
		t.Errorf("the audit log ends with %q, want %q", entries[len(entries)-1], want)
	}
	adminAs(t, h, owner, http.MethodPost, adminWorkspacePath(f.ws)+"/unsuspend", http.StatusOK)
	if res := call(h, http.MethodGet, workspacesPath+"/"+f.ws, nil, f.as["viewer"].header(false)); res.status !=
		http.StatusOK {
		t.Errorf("the workspace once the suspension is lifted: %d %s", res.status, res.body)
	}
	entries = auditOf(t, f.admin, decode(t, ids.Workspace, f.ws))
	if want := decode(t, ids.User, owner.body.UserID).String() + " workspace.unsuspend"; entries[len(entries)-1] !=
		want {
		t.Errorf("the audit log ends with %q, want %q", entries[len(entries)-1], want)
	}
}

// TestAdminDeletesWorkspace checks an instance admin's deletion of a
// workspace, which its owners neither list nor cancel, and which an admin
// cancels, restoring one that was suspended as suspended; that its owners
// neither list nor cancel their own deletion of it while it is suspended;
// and that a deletion by its owner becomes the admins' alone to cancel.
func TestAdminDeletesWorkspace(t *testing.T) {
	t.Parallel()
	s, d, admin := setUpWithAdmin(t, nil)
	openMaintenance(t, s, d)
	h := s.main
	jo := newNamedAccount(t, h, "jo@example.com", "Jo")
	res := send(h, http.MethodPost, workspacesPath, jsonBody(t, map[string]string{"name": "Harbour"}), "",
		jo.header(true))
	var ws workspaceBody
	if res.status != http.StatusCreated || json.Unmarshal(res.body, &ws) != nil {
		t.Fatalf("create a workspace: %d %s", res.status, res.body)
	}
	w := adminWorkspaceOf(t, adminAs(t, h, admin, http.MethodDelete, adminWorkspacePath(ws.ID), http.StatusOK))
	if w.Status != "pending_deletion" || !w.DeletedByInstanceAdmin || w.HardDeleteAfter == nil {
		t.Errorf("the deleted workspace is %+v", w)
	}
	if got := deletedWorkspaces(t, h, jo); len(got) != 0 {
		t.Errorf("the owner may cancel %v, want none", got)
	}
	wantCode(t, "the owner's cancellation", call(h, http.MethodPost, restoreWorkspacePath(ws.ID), nil,
		jo.header(true)), http.StatusNotFound, api.CodeNotFound)
	w = adminWorkspaceOf(t, adminAs(t, h, admin, http.MethodPost, adminWorkspacePath(ws.ID)+"/restore",
		http.StatusOK))
	if w.Status != "active" || w.DeletedByInstanceAdmin || w.HardDeleteAfter != nil {
		t.Errorf("the restored workspace is %+v", w)
	}

	adminAs(t, h, admin, http.MethodPost, adminWorkspacePath(ws.ID)+"/suspend", http.StatusOK)
	adminAs(t, h, admin, http.MethodDelete, adminWorkspacePath(ws.ID), http.StatusOK)
	w = adminWorkspaceOf(t, adminAs(t, h, admin, http.MethodPost, adminWorkspacePath(ws.ID)+"/restore",
		http.StatusOK))
	if w.Status != "suspended" {
		t.Errorf("the restored workspace is %s, want suspended again", w.Status)
	}
	adminAs(t, h, admin, http.MethodPost, adminWorkspacePath(ws.ID)+"/unsuspend", http.StatusOK)

	own := deleteWorkspace(t, h, jo, ws.ID)
	adminAs(t, h, admin, http.MethodPost, adminWorkspacePath(ws.ID)+"/suspend", http.StatusOK)
	if got := deletedWorkspaces(t, h, jo); len(got) != 0 {
		t.Errorf("the owner may cancel %v while the workspace is suspended, want none", got)
	}
	wantCode(t, "the owner's cancellation while the workspace is suspended", call(h, http.MethodPost,
		restoreWorkspacePath(ws.ID), nil, jo.header(true)), http.StatusNotFound, api.CodeNotFound)
	adminAs(t, h, admin, http.MethodPost, adminWorkspacePath(ws.ID)+"/unsuspend", http.StatusOK)
	if got := deletedWorkspaces(t, h, jo); len(got) != 1 || got[0].ID != ws.ID {
		t.Errorf("the owner may cancel %v once the suspension is lifted, want %s", got, ws.ID)
	}
	w = adminWorkspaceOf(t, adminAs(t, h, admin, http.MethodDelete, adminWorkspacePath(ws.ID), http.StatusOK))
	if !w.DeletedByInstanceAdmin || !w.HardDeleteAfter.Equal(own.HardDeleteAfter) {
		t.Errorf("the admin's deletion of a deleted workspace is %+v, want the owner's times, %v", w,
			own.HardDeleteAfter)
	}
	if got := deletedWorkspaces(t, h, jo); len(got) != 0 {
		t.Errorf("the owner may still cancel %v", got)
	}
	if got := itemIDs(t, h, admin.header(false), adminWorkspacesPath+"?status=pending_deletion"); !slices.Equal(got,
		[]string{ws.ID}) {
		t.Errorf("the workspaces whose deletion is pending are %v", got)
	}
	wantCode(t, "a workspace that does not exist", call(h, http.MethodPost,
		adminWorkspacePath(ids.Encode(ids.Workspace, ids.New()))+"/suspend", nil, admin.header(true)),
		http.StatusNotFound, api.CodeNotFound)

	// Once the grace period has passed, the hard deletion holds the
	// workspace's row for as long as its cascade takes: an admin's change
	// answers that the workspace is not found, rather than wait for it.
	ctx := context.Background()
	purge, err := d.Admin(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = purge.Rollback(ctx) }()
	if _, err := purge.Exec(ctx, `UPDATE workspace SET deleted_at = now() - interval '2 days',
		hard_delete_after = now() - interval '1 second' WHERE id = $1`, decode(t, ids.Workspace, ws.ID)); err != nil {
		t.Fatal(err)
	}
	if err := purge.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	purge, err = d.Admin(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := purge.Exec(ctx, `SELECT FROM workspace WHERE id = $1 FOR UPDATE`,
		decode(t, ids.Workspace, ws.ID)); err != nil {
		t.Fatal(err)
	}
	done := make(chan response, 1)
	go func() {
		done <- call(h, http.MethodPost, adminWorkspacePath(ws.ID)+"/suspend", nil, admin.header(true))
	}()
	select {
	case res := <-done:
		wantCode(t, "suspend a workspace whose hard deletion holds its row", res, http.StatusNotFound,
			api.CodeNotFound)
	case <-time.After(10 * time.Second):
		t.Fatal("the suspension waited for the hard deletion")
	}
}

// TestAdminRestoreKeepsAnOwner checks that an instance admin's cancellation
// of a workspace's deletion refuses a workspace whose only owner deleted it
// and then their own account, which the account's hard deletion would leave
// without an owner, with a message of its own, and restores it once the
// owner's account is no longer being deleted, though suspended; and that the
// admin's deletion of a sole owner's account is refused with a message for
// the admin, not the account's user.
func TestAdminRestoreKeepsAnOwner(t *testing.T) {
	t.Parallel()
	s, d, admin := setUpWithAdmin(t, nil)
	openMaintenance(t, s, d)
	h := s.main
	messageOf := func(res response) string {
		var env struct {
			Error api.ErrorBody `json:"error"`
		}
		if err := json.Unmarshal(res.body, &env); err != nil {
			t.Fatal(err)
		}
		return env.Error.Message
	}
	jo := newNamedAccount(t, h, "jo@example.com", "Jo")
	res := send(h, http.MethodPost, workspacesPath, jsonBody(t, map[string]string{"name": "Shared"}), "",
		jo.header(true))
	var shared workspaceBody
	if res.status != http.StatusCreated || json.Unmarshal(res.body, &shared) != nil {
		t.Fatalf("create a workspace: %d %s", res.status, res.body)
	}
	mo := newNamedAccount(t, h, "mo@example.com", "Mo")
	if _, err := s.workspaces.Grant(context.Background(), decode(t, ids.Workspace, shared.ID),
		decode(t, ids.User, mo.body.UserID), role.Editor); err != nil {
		t.Fatal(err)
	}
	res = call(h, http.MethodDelete, adminUserPath(jo.body.UserID), nil, admin.header(true))
	if got := soleOwnerOf(t, res); len(got) != 1 || got[0].ID != shared.ID {
		t.Errorf("the refusal names %+v, want the shared workspace", got)
	}
	if got := messageOf(res); !strings.HasPrefix(got, "The account is the only owner") {
		t.Errorf("the refusal says %q, want the admin's message", got)
	}

	// FR-GDPR-02 lets a sole owner delete the workspace instead of handing
	// it over, and then their account.
	deleteWorkspace(t, h, jo, shared.ID)
	adminAs(t, h, admin, http.MethodDelete, adminUserPath(jo.body.UserID), http.StatusOK)
	res = call(h, http.MethodPost, adminWorkspacePath(shared.ID)+"/restore", nil, admin.header(true))
	wantCode(t, "restore the workspace whose only owner is being deleted", res, http.StatusConflict,
		api.CodeLastOwner)
	if got := messageOf(res); !strings.HasPrefix(got, "Every owner of this workspace") {
		t.Errorf("the refusal says %q, want the restoration's message", got)
	}
	if got := itemIDs(t, h, admin.header(false), adminWorkspacesPath+"?status=pending_deletion"); !slices.Contains(
		got, shared.ID) {
		t.Errorf("the workspaces whose deletion is pending are %v, without the refused one", got)
	}

	// An owner whose account is suspended stays an owner.
	adminAs(t, h, admin, http.MethodPost, adminUserPath(jo.body.UserID)+"/restore", http.StatusOK)
	adminAs(t, h, admin, http.MethodPost, adminUserPath(jo.body.UserID)+"/suspend", http.StatusOK)
	w := adminWorkspaceOf(t, adminAs(t, h, admin, http.MethodPost, adminWorkspacePath(shared.ID)+"/restore",
		http.StatusOK))
	if w.Status != "active" || w.HardDeleteAfter != nil {
		t.Errorf("the restored workspace is %+v", w)
	}
}

// TestAdminOverview checks the overview's counts, migrations, a rolled-back
// one among them, and backup warning, which it gives while no backup has been
// taken, and once the last is more than 7 days old.
func TestAdminOverview(t *testing.T) {
	t.Parallel()
	s, d, admin := setUpWithAdmin(t, nil)
	openMaintenance(t, s, d)
	h := s.main
	jo := newNamedAccount(t, h, "jo@example.com", "Jo")
	ws := itemIDs(t, h, jo.header(false), workspacesPath)[0]
	createProject(t, h, jo, ws, "Harbour")
	adminAs(t, h, admin, http.MethodPost, adminUserPath(jo.body.UserID)+"/suspend", http.StatusOK)
	overview := func() adminOverviewBody {
		t.Helper()
		var o adminOverviewBody
		if err := json.Unmarshal(adminAs(t, h, admin, http.MethodGet, adminOverviewPath, http.StatusOK).body,
			&o); err != nil {
			t.Fatal(err)
		}
		return o
	}
	// The storage is the workspaces' usage, as their own usage reads it: their
	// counters, and the deltas that no rollup has folded into them yet.
	for _, insert := range []string{`INSERT INTO usage_counter (id, workspace_id, key, value)
		VALUES (gen_random_uuid(), $1, 'storage_bytes', 1000)
		ON CONFLICT (workspace_id, key) DO UPDATE SET value = 1000`, `INSERT INTO usage_delta (id, workspace_id, key,
		delta) VALUES (gen_random_uuid(), $1, 'storage_bytes', 500)`} {
		if _, err := d.Admin(t).Exec(context.Background(), insert, decode(t, ids.Workspace, ws)); err != nil {
			t.Fatal(err)
		}
	}
	o := overview()
	if o.Counts.Users != (adminStatusCountsBody{Active: 1, Suspended: 1}) || o.Counts.Workspaces.Active != 2 ||
		o.Counts.Projects != 1 || o.Counts.StorageBytes != 1500 {
		t.Errorf("the counts are %+v", o.Counts)
	}
	if w := adminWorkspaceOf(t, adminAs(t, h, admin, http.MethodPost, adminWorkspacePath(ws)+"/unsuspend",
		http.StatusOK)); w.StorageBytes != 1500 {
		t.Errorf("the workspace's storage is %d, want 1500", w.StorageBytes)
	}
	if len(o.Database.Pending) != 0 || o.Database.Migration < 47 || o.Database.PostgresVersion == "" ||
		o.Version.Go == "" {
		t.Errorf("the overview is %+v", o)
	}
	if !o.Backup.Warning || o.Backup.LastBackupAt != nil || o.EmailConfigured {
		t.Errorf("before any backup, the overview's backup is %+v", o.Backup)
	}
	for _, c := range []struct {
		age  time.Duration
		warn bool
	}{{time.Hour, false}, {8 * 24 * time.Hour, true}} {
		if _, err := d.Admin(t).Exec(context.Background(),
			"UPDATE instance SET last_backup_at = now() - $1 * interval '1 second'", int64(c.age.Seconds())); err != nil {
			t.Fatal(err)
		}
		if b := overview().Backup; b.Warning != c.warn || b.LastBackupAt == nil {
			t.Errorf("a backup %s old: %+v, want the warning %v", c.age, b, c.warn)
		}
	}

	// A migration that goose rolled back, which adds a row of its own, is
	// pending, and not the last applied.
	last := o.Database.Migration
	if _, err := d.Admin(t).Exec(context.Background(),
		"INSERT INTO goose_db_version (version_id, is_applied) VALUES ($1, false)", last); err != nil {
		t.Fatal(err)
	}
	if db := overview().Database; db.Migration >= last || !slices.Equal(db.Pending, []int64{last}) {
		t.Errorf("once migration %d was rolled back, the overview's database is %+v", last, db)
	}
}

// TestAdminEmailTest checks the test of the instance's email: a message to
// the admin's own address, a refusal that says why, and an instance without
// email, each recorded in the audit log.
//
// Verifies: FR-TEN-07/AC2
func TestAdminEmailTest(t *testing.T) {
	t.Parallel()
	good := emailtest.Start(t, emailtest.Options{})
	s, d, admin := setUpWithAdmin(t, smtpEnv(good))
	adminAs(t, s.main, admin, http.MethodPost, adminEmailTestPath, http.StatusNoContent)
	got := good.Wait(t, 1, 10*time.Second)
	if !slices.Equal(got[0].To, []string{"admin@example.com"}) || !strings.Contains(string(got[0].Data),
		"Storycreep test email") {
		t.Errorf("the test message went to %v: %s", got[0].To, got[0].Data)
	}

	bad := emailtest.Start(t, emailtest.Options{RefuseRecipients: emailtest.RefuseUnknown})
	s2, d2, admin2 := setUpWithAdmin(t, smtpEnv(bad))
	res := call(s2.main, http.MethodPost, adminEmailTestPath, nil, admin2.header(true))
	wantCode(t, "a refused test", res, http.StatusBadGateway, api.CodeEmailFailed)
	if reason, _ := res.details(t)["reason"].(string); reason == "" {
		t.Errorf("the refusal gives no reason: %s", res.body)
	}

	s3, _, admin3 := setUpWithAdmin(t, nil)
	wantCode(t, "a test without email", call(s3.main, http.MethodPost, adminEmailTestPath, nil, admin3.header(true)),
		http.StatusForbidden, api.CodeEmailNotConfigured)
	for db, want := range map[*dbtest.Database]string{d: "success", d2: "failure"} {
		if n := countRows(t, db, "SELECT count(*) FROM audit_entry WHERE action = 'instance.email_test' AND result = $1",
			want); n != 1 {
			t.Errorf("the audit log records %d tests of result %s, want 1", n, want)
		}
	}
}

// TestAdminJobs checks the jobs screen over the API: a user's export's job
// listed among the queued, its cancellation, which fails the export that its
// user sees, its retry, and the refusal to cancel the retried build, whose
// export has ended, or an export's expiry, which deletes its file.
//
// Verifies: FR-JOBS-02/AC2, FR-TEN-07/AC2
func TestAdminJobs(t *testing.T) {
	t.Parallel()
	s, d, admin := setUpWithAdmin(t, nil)
	h := s.main
	jo := newNamedAccount(t, h, "jo@example.com", "Jo")
	ws := itemIDs(t, h, jo.header(false), workspacesPath)[0]
	p := createProject(t, h, jo, ws, "Harbour").ID
	e := askExport(t, h, jo, p, map[string]any{})
	list := func(query string) []adminJobBody {
		t.Helper()
		var page api.Page[adminJobBody]
		if err := json.Unmarshal(adminAs(t, h, admin, http.MethodGet, adminJobsPath+query, http.StatusOK).body,
			&page); err != nil {
			t.Fatal(err)
		}
		return page.Items
	}
	queued := list("?category=queued&kind=authoring_export_build")
	if len(queued) != 1 || queued[0].Category != "queued" || !queued[0].Cancellable || queued[0].Retryable ||
		queued[0].Args["export_id"] == nil {
		t.Fatalf("the queued builds are %+v", queued)
	}
	build := queued[0]
	var job adminJobBody
	if err := json.Unmarshal(adminAs(t, h, admin, http.MethodPost,
		fmt.Sprintf("%s/%d/cancel", adminJobsPath, build.ID), http.StatusOK).body, &job); err != nil {
		t.Fatal(err)
	}
	if job.State != "cancelled" || job.Category != "dead" || !job.Retryable {
		t.Errorf("the cancelled build is %+v", job)
	}
	var got AuthoringExportBody
	if err := json.Unmarshal(call(h, http.MethodGet, authoringExportsPath(p)+"/"+e.ID, nil, jo.header(false)).body,
		&got); err != nil {
		t.Fatal(err)
	}
	if got.Status != authoring.StatusFailed {
		t.Errorf("the export of the cancelled build is %s, want failed", got.Status)
	}
	wantCode(t, "cancel a cancelled job", call(h, http.MethodPost, fmt.Sprintf("%s/%d/cancel", adminJobsPath,
		build.ID), nil, admin.header(true)), http.StatusConflict, api.CodeJobNotCancellable)
	expiry := list("?kind=authoring_export_expire")
	if len(expiry) != 1 || expiry[0].Cancellable {
		t.Fatalf("the export's expiry is %+v", expiry)
	}
	wantCode(t, "cancel an export's expiry", call(h, http.MethodPost, fmt.Sprintf("%s/%d/cancel", adminJobsPath,
		expiry[0].ID), nil, admin.header(true)), http.StatusConflict, api.CodeJobNotCancellable)

	if err := json.Unmarshal(adminAs(t, h, admin, http.MethodPost,
		fmt.Sprintf("%s/%d/retry", adminJobsPath, build.ID), http.StatusOK).body, &job); err != nil {
		t.Fatal(err)
	}
	if job.ID != build.ID || job.State != "available" {
		t.Errorf("the retried build is %+v", job)
	}
	wantCode(t, "retry a queued job", call(h, http.MethodPost, fmt.Sprintf("%s/%d/retry", adminJobsPath, build.ID),
		nil, admin.header(true)), http.StatusConflict, api.CodeJobNotRetryable)
	// The retried build waits, but its export has ended, failed by the
	// cancellation, so that its work has nothing left to do but end: it is
	// not cancelled, and nothing is recorded.
	wantCode(t, "cancel a build whose export has ended", call(h, http.MethodPost,
		fmt.Sprintf("%s/%d/cancel", adminJobsPath, build.ID), nil, admin.header(true)), http.StatusConflict,
		api.CodeJobNotCancellable)
	wantCode(t, "retry a job that does not exist", call(h, http.MethodPost, adminJobsPath+"/999999999/retry", nil,
		admin.header(true)), http.StatusNotFound, api.CodeNotFound)
	if n := countRows(t, d, "SELECT count(*) FROM river_job WHERE kind = 'authoring_export_build'"); n != 1 {
		t.Errorf("the queue holds %d builds, want the one", n)
	}
	// The retried build finds its export failed, and completes.
	startWorkers(t, s, d)
	for deadline := time.Now().Add(30 * time.Second); ; time.Sleep(50 * time.Millisecond) {
		if n := countRows(t, d, "SELECT count(*) FROM river_job WHERE id = $1 AND state = 'completed'",
			build.ID); n == 1 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the retried build did not complete")
		}
	}
	if err := json.Unmarshal(call(h, http.MethodGet, authoringExportsPath(p)+"/"+e.ID, nil, jo.header(false)).body,
		&got); err != nil || got.Status != authoring.StatusFailed {
		t.Errorf("the export after the retry is %+v, want failed still", got)
	}
	var actions []string
	for _, a := range instanceAuditActions(t, d) {
		if strings.HasPrefix(a, "instance.job") {
			actions = append(actions, a)
		}
	}
	if want := []string{"instance.job_cancel", "instance.job_retry"}; !slices.Equal(actions, want) {
		t.Errorf("the audit log records %q, want %q", actions, want)
	}
}

// TestUserSeesTheirExportJob checks that a user who is not an instance admin,
// as a workspace's editor, sees the progress of the export that they asked
// for, and its result, which they download, while the jobs screen refuses
// them.
//
// Verifies: FR-JOBS-02/AC1
func TestUserSeesTheirExportJob(t *testing.T) {
	t.Parallel()
	s, d, owner := setUpWithAdmin(t, nil)
	h := s.main
	ws := itemIDs(t, h, owner.header(false), workspacesPath)[0]
	p := createProject(t, h, owner, ws, "Harbour").ID
	editor := newNamedAccount(t, h, "ed@example.com", "Ed")
	if _, err := s.workspaces.Grant(context.Background(), decode(t, ids.Workspace, ws),
		decode(t, ids.User, editor.body.UserID), role.Editor); err != nil {
		t.Fatal(err)
	}
	e := askExport(t, h, editor, p, map[string]any{})
	read := func() AuthoringExportBody {
		t.Helper()
		var got AuthoringExportBody
		res := call(h, http.MethodGet, authoringExportsPath(p)+"/"+e.ID, nil, editor.header(false))
		if res.status != http.StatusOK || json.Unmarshal(res.body, &got) != nil {
			t.Fatalf("read the export: %d %s", res.status, res.body)
		}
		return got
	}
	if got := read(); got.Status != authoring.StatusQueued {
		t.Errorf("the export before its job runs is %s, want queued", got.Status)
	}
	wantCode(t, "the jobs screen", call(h, http.MethodGet, adminJobsPath, nil, editor.header(false)),
		http.StatusForbidden, api.CodeInstanceAdminRequired)
	startWorkers(t, s, d)
	for deadline := time.Now().Add(30 * time.Second); ; time.Sleep(50 * time.Millisecond) {
		got := read()
		if got.Status == authoring.StatusReady {
			break
		}
		if got.Status == authoring.StatusFailed || time.Now().After(deadline) {
			t.Fatalf("the export ended as %+v", got)
		}
	}
	if files := archiveOf(t, h, editor, p, read()); len(files) == 0 {
		t.Error("the ready export's archive holds no files")
	}
}
