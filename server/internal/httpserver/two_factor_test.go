package httpserver

import (
	"encoding/base32"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/ratelimit"
	"github.com/CyberCute-Studio/storycreep/server/internal/realtime"
	"github.com/CyberCute-Studio/storycreep/server/internal/totp"
)

// The paths of two-factor authentication.
const (
	loginCodePath        = "/api/v1/auth/login/two-factor"
	twoFactorPath        = "/api/v1/auth/two-factor"
	twoFactorSetupPath   = twoFactorPath + "/setup"
	recoveryCodesPath    = twoFactorPath + "/recovery-codes"
	disableTwoFactorPath = twoFactorPath + "/disable"
)

// twoFactorOn is an account's authenticator, which enableTwoFactor set up.
type twoFactorOn struct {
	key []byte
	// session is the session that set it up, with its new secret.
	session signedIn
	codes   []string
	// step is the step whose code set it up, which signs in nowhere.
	step int64
}

// enableTwoFactor sets up an authenticator for si's account through the API,
// with a code of the step of now.
func enableTwoFactor(t *testing.T, h http.Handler, si signedIn) twoFactorOn {
	t.Helper()
	res := call(h, http.MethodPost, twoFactorSetupPath, nil, si.header(true))
	var setup twoFactorSetupBody
	if res.status != http.StatusOK || json.Unmarshal(res.body, &setup) != nil {
		t.Fatalf("setup: %d %s", res.status, res.body)
	}
	key, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(setup.Secret)
	if err != nil {
		t.Fatal(err)
	}
	step := totp.Step(time.Now())
	res = call(h, http.MethodPost, twoFactorPath, jsonBody(t, map[string]string{"current_password": testPassword,
		"code": totp.Code(key, step)}), si.header(true))
	var enabled twoFactorEnabledBody
	if res.status != http.StatusOK || json.Unmarshal(res.body, &enabled) != nil {
		t.Fatalf("enable: %d %s", res.status, res.body)
	}
	return twoFactorOn{key: key, session: signedIn{cookie: sessionCookieOf(t, res.header), body: enabled.Session},
		codes: enabled.RecoveryCodes, step: step}
}

// challengeFrom returns the secret of the sign-in's second step that res,
// an answer to POST /api/v1/auth/login, starts.
func challengeFrom(t *testing.T, res response) string {
	t.Helper()
	var body struct {
		Error struct {
			Code    api.Code `json:"code"`
			Details struct {
				Challenge string    `json:"challenge"`
				ExpiresAt time.Time `json:"expires_at"`
			} `json:"details"`
		} `json:"error"`
	}
	env := &body.Error
	if res.status != http.StatusUnauthorized || json.Unmarshal(res.body, &body) != nil ||
		env.Code != api.CodeTwoFactorCodeRequired || env.Details.Challenge == "" {
		t.Fatalf("login: %d %s, want 401 two_factor_code_required with a challenge", res.status, res.body)
	}
	if sessionCookieOf(t, res.header) != nil {
		t.Error("the password's step set a session cookie")
	}
	if left := time.Until(env.Details.ExpiresAt); left <= 4*time.Minute || left > 5*time.Minute {
		t.Errorf("the second step ends in %v, want 5 minutes", left)
	}
	return env.Details.Challenge
}

// signInWithCode signs in to the account of email, which has the
// authenticator on, with testPassword and code.
func signInWithCode(t *testing.T, h http.Handler, email, code string) response {
	t.Helper()
	challenge := challengeFrom(t, call(h, http.MethodPost, loginPath, credentials(t, email, testPassword), nil))
	return call(h, http.MethodPost, loginCodePath, jsonBody(t, map[string]string{"challenge": challenge,
		"code": code}), nil)
}

// roomForSignIns raises the limits of the auth bucket of s, whose requests
// in a test come from one address, by the many sign-ins of the tests of
// two-factor authentication, keeping the lock of an address after failures
// in a row (FR-AUTH-05).
func roomForSignIns(s *server) {
	policy := ratelimit.DefaultPolicy()
	policy.Rates[ratelimit.Auth].Limits[ratelimit.IP] = 1000
	policy.Rates[ratelimit.Auth].Limits[ratelimit.User] = 1000
	s.limits = ratelimit.New(readyDB{s.ready}, policy)
}

// TestTwoFactorSignIn checks the API of two-factor authentication: setting
// an authenticator up needs one of its codes (AC1), after which the account
// shows it on, with 10 recovery codes, and its password answers
// two_factor_code_required, starting no session, but a second step, which a
// code of the authenticator, or a recovery code, completes, once each (AC2),
// as a wrong one does not, and which a secret of no step does not find.
//
// Verifies: FR-AUTH-06/AC1, FR-AUTH-06/AC2
func TestTwoFactorSignIn(t *testing.T) {
	t.Parallel()
	s, _ := readyServer(t, openSignup)
	roomForSignIns(s)
	newAccount(t, s.main, "jo@example.com")
	si := signIn(t, s.main, "jo@example.com")
	if a := accountOf(t, s, si); a.TwoFactor.Enabled || a.TwoFactor.RecoveryCodesRemaining != 0 {
		t.Errorf("the new account's two-factor authentication: %+v", a.TwoFactor)
	}
	res := call(s.main, http.MethodPost, twoFactorSetupPath, nil, si.header(true))
	var setup twoFactorSetupBody
	if res.status != http.StatusOK || json.Unmarshal(res.body, &setup) != nil {
		t.Fatalf("setup: %d %s", res.status, res.body)
	}
	wantCode(t, "a wrong code", call(s.main, http.MethodPost, twoFactorPath, jsonBody(t,
		map[string]string{"current_password": testPassword, "code": "000000"}), si.header(true)),
		http.StatusForbidden, api.CodeWrongCode)
	wantCode(t, "a wrong password", call(s.main, http.MethodPost, twoFactorPath, jsonBody(t,
		map[string]string{"current_password": "not the password", "code": "000000"}), si.header(true)),
		http.StatusForbidden, api.CodeWrongPassword)
	on := enableTwoFactor(t, s.main, si)
	if a := accountOf(t, s, on.session); !a.TwoFactor.Enabled || a.TwoFactor.EnabledAt == nil ||
		a.TwoFactor.RecoveryCodesRemaining != 10 || len(on.codes) != 10 {
		t.Errorf("the account after the setup: %+v, %d codes", a.TwoFactor, len(on.codes))
	}
	wantCode(t, "the old session", call(s.main, http.MethodGet, sessionPath, nil, si.header(false)),
		http.StatusUnauthorized, api.CodeUnauthenticated)

	wantCode(t, "a wrong code", signInWithCode(t, s.main, "jo@example.com", "000000"), http.StatusUnauthorized,
		api.CodeInvalidCredentials)
	wantCode(t, "the setup's code", signInWithCode(t, s.main, "jo@example.com", totp.Code(on.key, on.step)),
		http.StatusUnauthorized, api.CodeInvalidCredentials)
	byCode := signedInFrom(t, signInWithCode(t, s.main, "jo@example.com", totp.Code(on.key, on.step+1)))
	if res := call(s.main, http.MethodGet, sessionPath, nil, byCode.header(false)); res.status != http.StatusOK {
		t.Errorf("the session that a code started: %d %s", res.status, res.body)
	}
	byRecovery := signedInFrom(t, signInWithCode(t, s.main, "jo@example.com", on.codes[0]))
	if a := accountOf(t, s, byRecovery); a.TwoFactor.RecoveryCodesRemaining != 9 {
		t.Errorf("%d recovery codes left, want 9", a.TwoFactor.RecoveryCodesRemaining)
	}
	wantCode(t, "a used recovery code", signInWithCode(t, s.main, "jo@example.com", on.codes[0]),
		http.StatusUnauthorized, api.CodeInvalidCredentials)
	wantCode(t, "a secret of no step", call(s.main, http.MethodPost, loginCodePath, jsonBody(t,
		map[string]string{"challenge": "nothing", "code": on.codes[1]}), nil), http.StatusBadRequest,
		api.CodeTokenInvalid)

	res = call(s.main, http.MethodPost, recoveryCodesPath, jsonBody(t, map[string]string{
		"current_password": testPassword}), byRecovery.header(true))
	var codes recoveryCodesBody
	if res.status != http.StatusOK || json.Unmarshal(res.body, &codes) != nil || len(codes.RecoveryCodes) != 10 ||
		codes.TwoFactor.RecoveryCodesRemaining != 10 {
		t.Fatalf("new recovery codes: %d %s", res.status, res.body)
	}
	wantCode(t, "a replaced recovery code", signInWithCode(t, s.main, "jo@example.com", on.codes[1]),
		http.StatusUnauthorized, api.CodeInvalidCredentials)

	wantCode(t, "turning it off with a wrong password", call(s.main, http.MethodPost, disableTwoFactorPath,
		jsonBody(t, map[string]string{"current_password": "not the password"}), byRecovery.header(true)),
		http.StatusForbidden, api.CodeWrongPassword)
	if res := call(s.main, http.MethodPost, disableTwoFactorPath, jsonBody(t, map[string]string{
		"current_password": testPassword}), byRecovery.header(true)); res.status != http.StatusNoContent {
		t.Fatalf("turning it off: %d %s", res.status, res.body)
	}
	signIn(t, s.main, "jo@example.com")
	wantCode(t, "new recovery codes without it", call(s.main, http.MethodPost, recoveryCodesPath, jsonBody(t,
		map[string]string{"current_password": testPassword}), byRecovery.header(true)), http.StatusForbidden,
		api.CodeTwoFactorRequired)
}

// TestWorkspaceRequiresTwoFactor checks a workspace's requirement of
// two-factor authentication: only a user who has it may turn it on, which
// the audit log records; then a member without it reads the workspace, which
// says that it requires it, and their list of workspaces, and is answered
// with two_factor_required on its projects, its members, its commands, and
// with their API token, whose refusal the audit log records, until they set
// it up, while a user who is not a member is still told that nothing is
// there; and an owner who turns their own off is held back too.
//
// Verifies: FR-AUTH-06/AC3, FR-TEN-07/AC2
func TestWorkspaceRequiresTwoFactor(t *testing.T) {
	t.Parallel()
	s, d := readyServer(t, openSignup)
	roomForSignIns(s)
	owner := newNamedAccount(t, s.main, "jo@example.com", "Jo")
	member := newNamedAccount(t, s.main, "mo@example.com", "Mo")
	outsider := newNamedAccount(t, s.main, "eve@example.com", "Eve")
	ws := workspaceFrom(t, call(s.main, http.MethodPost, workspacesPath, jsonBody(t,
		map[string]string{"name": "Studio"}), owner.header(true)), http.StatusCreated).ID
	join(t, d, member, ws, "editor")
	p := createProject(t, s.main, owner, ws, "Harbour").ID
	token := makeToken(t, s.main, member, workspaceTokensPath(ws), "project:write").Secret

	require := jsonBody(t, map[string]bool{"two_factor_required": true})
	wantCode(t, "requiring it without it", call(s.main, http.MethodPatch, workspacesPath+"/"+ws, require,
		owner.header(true)), http.StatusForbidden, api.CodeTwoFactorRequired)
	ownerOn := enableTwoFactor(t, s.main, owner)
	if w := workspaceFrom(t, call(s.main, http.MethodPatch, workspacesPath+"/"+ws, require,
		ownerOn.session.header(true)), http.StatusOK); !w.TwoFactorRequired {
		t.Fatalf("the workspace after requiring it: %+v", w)
	}
	if n := countRows(t, d, `SELECT count(*) FROM audit_entry WHERE action = 'workspace.two_factor_change'
		AND workspace_id = $1 AND metadata->>'two_factor_required' = 'true'`, decode(t, ids.Workspace, ws)); n != 1 {
		t.Errorf("%d changes of the requirement recorded, want 1", n)
	}

	// The member without it.
	if w := workspaceFrom(t, call(s.main, http.MethodGet, workspacesPath+"/"+ws, nil, member.header(false)),
		http.StatusOK); !w.TwoFactorRequired {
		t.Errorf("the workspace as the member reads it: %+v", w)
	}
	listed := false
	for _, m := range workspacesOf(t, s.main, member) {
		listed = listed || m.ID == ws && m.TwoFactorRequired
	}
	if !listed {
		t.Error("the member's list of workspaces does not show the workspace's requirement")
	}
	for what, path := range map[string]string{"the project": projectPath(p), "the projects": projectsPath(ws),
		"the members": membersPath(ws), "the tokens": workspaceTokensPath(ws)} {
		wantCode(t, what, call(s.main, http.MethodGet, path, nil, member.header(false)), http.StatusForbidden,
			api.CodeTwoFactorRequired)
	}
	wantCode(t, "a command", call(s.main, http.MethodPost, commandsPath(p), commandBatch(t,
		wireCommand{Type: "project.rename", Payload: map[string]string{"name": "Pier"}}), member.header(true)),
		http.StatusForbidden, api.CodeTwoFactorRequired)
	wantCode(t, "the member's token", call(s.main, http.MethodGet, projectPath(p), nil, bearer(token)),
		http.StatusForbidden, api.CodeTwoFactorRequired)
	if n := countRows(t, d, `SELECT count(*) FROM audit_entry WHERE action = 'token.use_denied'
		AND metadata->>'reason' = 'two_factor_required'`); n != 1 {
		t.Errorf("%d refusals of the token recorded, want 1", n)
	}
	// A user who is not a member is told that nothing is there, as ever.
	for what, path := range map[string]string{"the workspace": workspacesPath + "/" + ws,
		"the project": projectPath(p)} {
		wantCode(t, what+" to an outsider", call(s.main, http.MethodGet, path, nil, outsider.header(false)),
			http.StatusNotFound, api.CodeNotFound)
	}

	// Once the member sets it up.
	memberOn := enableTwoFactor(t, s.main, member)
	if res := call(s.main, http.MethodGet, projectPath(p), nil, memberOn.session.header(false)); res.status !=
		http.StatusOK {
		t.Errorf("the project once the member set it up: %d %s", res.status, res.body)
	}
	if res := call(s.main, http.MethodGet, projectPath(p), nil, bearer(token)); res.status != http.StatusOK {
		t.Errorf("the member's token once they set it up: %d %s", res.status, res.body)
	}

	// An owner who turns their own off is held back as well, and reads the
	// workspace still.
	if res := call(s.main, http.MethodPost, disableTwoFactorPath, jsonBody(t, map[string]string{
		"current_password": testPassword}), ownerOn.session.header(true)); res.status != http.StatusNoContent {
		t.Fatalf("turning it off: %d %s", res.status, res.body)
	}
	wantCode(t, "the owner's project without it", call(s.main, http.MethodGet, projectPath(p), nil,
		ownerOn.session.header(false)), http.StatusForbidden, api.CodeTwoFactorRequired)
	wantCode(t, "the owner's change of the requirement without it", call(s.main, http.MethodPatch,
		workspacesPath+"/"+ws, jsonBody(t, map[string]bool{"two_factor_required": false}),
		ownerOn.session.header(true)), http.StatusForbidden, api.CodeTwoFactorRequired)
	workspaceFrom(t, call(s.main, http.MethodGet, workspacesPath+"/"+ws, nil, ownerOn.session.header(false)),
		http.StatusOK)
}

// TestNotificationsOfAWorkspaceThatRequiresTwoFactor checks that the
// notification centre of a member whom a workspace's requirement of
// two-factor authentication holds back neither lists nor counts the
// workspace's notifications, whose comments are its projects' content, and
// shows them again once the member sets it up.
//
// Verifies: FR-AUTH-06/AC3
func TestNotificationsOfAWorkspaceThatRequiresTwoFactor(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	roomForSignIns(f.s)
	h := f.s.main
	viewer := f.as["viewer"]
	p := f.project(t, "")
	owner := enableTwoFactor(t, h, f.as["owner"]).session
	_, res := postMention(t, h, owner, p, f.node(t, p), mentioning(viewer.body.UserID))
	resultFrom(t, res)
	if n := len(notificationsOf(t, h, viewer)); n != 1 || unreadOf(t, h, viewer) != 1 {
		t.Fatalf("the viewer has %d notifications before the requirement, want 1", n)
	}
	workspaceFrom(t, call(h, http.MethodPatch, workspacesPath+"/"+f.ws, jsonBody(t,
		map[string]bool{"two_factor_required": true}), owner.header(true)), http.StatusOK)
	if n := len(notificationsOf(t, h, viewer)); n != 0 || unreadOf(t, h, viewer) != 0 {
		t.Errorf("the held-back viewer has %d notifications, want none", n)
	}
	viewerOn := enableTwoFactor(t, h, viewer)
	if n := len(notificationsOf(t, h, viewerOn.session)); n != 1 || unreadOf(t, h, viewerOn.session) != 1 {
		t.Errorf("the viewer has %d notifications once they set it up, want 1", n)
	}
}

// TestTwoFactorRestoreRefusedAlike checks that a workspace's requirement of
// two-factor authentication holds back the cancellation of its deletion only
// of an owner, who may cancel it otherwise, while a member who may not is
// told that the deletion is not there, as ever, rather than that the
// workspace requires it.
//
// Verifies: FR-AUTH-06/AC3
func TestTwoFactorRestoreRefusedAlike(t *testing.T) {
	t.Parallel()
	s, d := readyServer(t, openSignup)
	roomForSignIns(s)
	owner := newNamedAccount(t, s.main, "jo@example.com", "Jo")
	co := newNamedAccount(t, s.main, "bo@example.com", "Bo")
	member := newNamedAccount(t, s.main, "mo@example.com", "Mo")
	ws := workspaceFrom(t, call(s.main, http.MethodPost, workspacesPath, jsonBody(t,
		map[string]string{"name": "Studio"}), owner.header(true)), http.StatusCreated).ID
	join(t, d, co, ws, "owner")
	join(t, d, member, ws, "editor")
	ownerOn := enableTwoFactor(t, s.main, owner).session
	workspaceFrom(t, call(s.main, http.MethodPatch, workspacesPath+"/"+ws, jsonBody(t,
		map[string]bool{"two_factor_required": true}), ownerOn.header(true)), http.StatusOK)
	deleteWorkspace(t, s.main, ownerOn, ws)
	wantCode(t, "the editor's cancellation", call(s.main, http.MethodPost, restoreWorkspacePath(ws), nil,
		member.header(true)), http.StatusNotFound, api.CodeNotFound)
	wantCode(t, "the held-back owner's cancellation", call(s.main, http.MethodPost, restoreWorkspacePath(ws), nil,
		co.header(true)), http.StatusForbidden, api.CodeTwoFactorRequired)
}

// TestTwoFactorInstanceAdminAccess checks that a workspace's requirement of
// two-factor authentication holds back no instance admin while
// STORYCREEP_INSTANCE_ADMIN_ACCESS lets them act as owner of every
// workspace, a member too: they read its projects, and their notification
// centre lists its notifications.
//
// Verifies: FR-AUTH-06/AC3
func TestTwoFactorInstanceAdminAccess(t *testing.T) {
	t.Parallel()
	s, d, admin, ws := inviteServer(t, "open", map[string]string{"STORYCREEP_INSTANCE_ADMIN_ACCESS": "on"})
	roomForSignIns(s)
	f := &rolesFixture{s: s, d: d, admin: d.Admin(t), ws: ws, as: map[string]signedIn{"owner": admin}}
	bo := newNamedAccount(t, s.main, "bo@example.com", "Bo")
	join(t, d, bo, ws, "admin")
	boOn := enableTwoFactor(t, s.main, bo).session
	workspaceFrom(t, call(s.main, http.MethodPatch, workspacesPath+"/"+ws, jsonBody(t,
		map[string]bool{"two_factor_required": true}), boOn.header(true)), http.StatusOK)
	p := f.project(t, "")
	_, res := postMention(t, s.main, boOn, p, f.node(t, p), mentioning(admin.body.UserID))
	resultFrom(t, res)
	if res := call(s.main, http.MethodGet, projectPath(p), nil, admin.header(false)); res.status != http.StatusOK {
		t.Errorf("the project as the instance admin reads it: %d %s", res.status, res.body)
	}
	if n := len(notificationsOf(t, s.main, admin)); n != 1 || unreadOf(t, s.main, admin) != 1 {
		t.Errorf("the instance admin has %d notifications, want 1", n)
	}
}

// TestRealtimeTwoFactorRequired checks the real-time sockets of a member
// whom a workspace's requirement of two-factor authentication comes to hold
// back: the subscription of their session's socket to its project ends with
// two_factor_required at the project's next operation, and a subscription
// anew is refused so, while the socket stays open; and a socket of their API
// token closes with 4001, as of a token that no longer holds.
//
// Verifies: FR-AUTH-06/AC3
func TestRealtimeTwoFactorRequired(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	roomForSignIns(f.s)
	srv := realtimeServer(t, f.s)
	owner := enableTwoFactor(t, f.s.main, f.as["owner"]).session
	editor := f.as["editor"]
	project := createProject(t, f.s.main, owner, f.ws, "Harbour").ID
	token := makeToken(t, f.s.main, editor, workspaceTokensPath(f.ws), "project:read")
	sock := dialSocket(t, srv, editor.header(false))
	byToken := dialSocket(t, srv, bearer(token.Secret))
	for _, s := range []*testSocket{sock, byToken} {
		s.subscribe(project, -1)
		s.next("subscribed")
	}
	workspaceFrom(t, call(f.s.main, http.MethodPatch, workspacesPath+"/"+f.ws, jsonBody(t,
		map[string]bool{"two_factor_required": true}), owner.header(true)), http.StatusOK)
	createBoards(t, f.s.main, owner, project, 1)
	if m := sock.next("unsubscribed"); m.ProjectID != project || m.Reason != "two_factor_required" {
		t.Errorf("the held-back member was sent %+v, want unsubscribed two_factor_required", m)
	}
	sock.subscribe(project, -1)
	if m := sock.next("subscription_failed"); m.ProjectID != project || m.Code != "two_factor_required" {
		t.Errorf("the held-back member's subscription was answered %+v, want two_factor_required", m)
	}
	sock.quiet()
	if code := byToken.closedWith(); code != realtime.CloseUnauthenticated {
		t.Errorf("the held-back member's token's socket closed with %v, want %v", code,
			realtime.CloseUnauthenticated)
	}
}
