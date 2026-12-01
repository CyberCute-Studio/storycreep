package httpserver

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
)

// whoAmIPath is the path of who makes a request.
const whoAmIPath = "/api/v1/auth/whoami"

// whoAmIFrom returns who res, an answer of whoAmIPath, says makes the
// request, or fails the test if it is not a 200.
func whoAmIFrom(t *testing.T, what string, res response) whoAmIBody {
	t.Helper()
	var b whoAmIBody
	if res.status != http.StatusOK {
		t.Fatalf("%s: %d %s, want 200", what, res.status, res.body)
	}
	if err := json.Unmarshal(res.body, &b); err != nil {
		t.Fatalf("%s: %v", what, err)
	}
	return b
}

// TestWhoAmI checks who a request is made by (PRD FR-GODOT-01, FR-AUTH-04):
// a session's user, with no token, and a token's owner, with the token as
// the lists of tokens show it, of the whole workspace or narrowed to a
// project, with its scopes and its expiry. A token without snapshot:read, or
// a scope that implies it, is refused with 403 insufficient_scope, and a
// revoked token, and a request without credentials, with 401
// unauthenticated.
func TestWhoAmI(t *testing.T) {
	t.Parallel()
	s, _, owner, ws := inviteServer(t, "open", nil)
	p := createProject(t, s.main, owner, ws, "Lighthouse")
	var account accountBody
	if res := call(s.main, http.MethodGet, accountPath, nil, owner.header(false)); json.Unmarshal(res.body,
		&account) != nil {
		t.Fatalf("the account: %d %s", res.status, res.body)
	}
	wantUser := callerUserBody{ID: owner.body.UserID, DisplayName: account.DisplayName}

	session := whoAmIFrom(t, "a session", call(s.main, http.MethodGet, whoAmIPath, nil, owner.header(false)))
	if session.User != wantUser || session.Token != nil {
		t.Errorf("a session is made by %+v with the token %+v, want %+v and none", session.User, session.Token,
			wantUser)
	}

	tok := makeToken(t, s.main, owner, workspaceTokensPath(ws), "snapshot:read")
	whole := whoAmIFrom(t, "a token of the workspace", call(s.main, http.MethodGet, whoAmIPath, nil,
		bearer(tok.Secret)))
	if whole.User != wantUser {
		t.Errorf("a token of the workspace is made by %+v, want %+v", whole.User, wantUser)
	}
	switch b := whole.Token; {
	case b == nil:
		t.Fatal("a token of the workspace is not shown")
	case b.ID != tok.ID || b.WorkspaceID != ws || b.ProjectID != "" || b.UserID != owner.body.UserID ||
		b.Name != "CI" || !slices.Equal(b.Scopes, []string{"snapshot:read"}) || b.ExpiresAt != nil:
		t.Errorf("a token of the workspace is shown as %+v, want %+v", *b, tok.APITokenBody)
	}

	expires := time.Now().Add(48 * time.Hour).UTC().Truncate(time.Second)
	narrowed := createdToken(t, call(s.main, http.MethodPost, projectTokensPath(p.ID), jsonBody(t, map[string]any{
		"name": "Godot", "scopes": []string{"project:read"}, "expires_at": expires}), owner.header(true)))
	one := whoAmIFrom(t, "a token of the project", call(s.main, http.MethodGet, whoAmIPath, nil,
		bearer(narrowed.Secret)))
	switch b := one.Token; {
	case b == nil:
		t.Fatal("a token of the project is not shown")
	case b.ID != narrowed.ID || b.WorkspaceID != ws || b.ProjectID != p.ID || b.Name != "Godot" ||
		!slices.Equal(b.Scopes, []string{"project:read"}) || b.ExpiresAt == nil || !b.ExpiresAt.Equal(expires):
		t.Errorf("a token of the project is shown as %+v, want %+v", *b, narrowed.APITokenBody)
	}

	export := makeToken(t, s.main, owner, workspaceTokensPath(ws), "export:read")
	res := call(s.main, http.MethodGet, whoAmIPath, nil, bearer(export.Secret))
	wantCode(t, "a token of export:read alone", res, http.StatusForbidden, api.CodeInsufficientScope)

	if res := call(s.main, http.MethodDelete, workspaceTokenPath(ws, tok.ID), nil, owner.header(true)); res.status !=
		http.StatusNoContent {
		t.Fatalf("revoking the token: %d %s", res.status, res.body)
	}
	wantCode(t, "a revoked token", call(s.main, http.MethodGet, whoAmIPath, nil, bearer(tok.Secret)),
		http.StatusUnauthorized, api.CodeUnauthenticated)
	res = call(s.main, http.MethodGet, whoAmIPath, nil, nil)
	wantCode(t, "no credentials", res, http.StatusUnauthorized, api.CodeUnauthenticated)
	if got := res.header.Get("WWW-Authenticate"); got != `Bearer realm="storycreep"` {
		t.Errorf("no credentials are challenged with %q", got)
	}
}
