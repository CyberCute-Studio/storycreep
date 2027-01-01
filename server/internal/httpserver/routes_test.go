package httpserver

import (
	"context"
	"encoding/json"
	"log/slog"
	"maps"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/ratelimit"
	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
	"github.com/CyberCute-Studio/storycreep/server/internal/usage"
)

// tokenRoutes are the routes that take an API token, each with the scope
// that the token must hold (PRD FR-AUTH-04, plan note N35): the reads of the
// workspaces and their projects with snapshot:read, so that a token that sees
// only releases still finds them, and the changes of a project's settings
// and its batches of commands, which change its draft, with project:write.
// Every other route that needs a signed-in user is
// session-only. A change of this list changes what a leaked token can do, so
// the test makes it here as well as where the route is registered.
var tokenRoutes = map[api.Route]scope.Scope{
	// So is who makes a request, which a client that holds a token shows
	// (PRD FR-GODOT-01): the token's owner, and the token itself.
	{Method: http.MethodGet, Pattern: "/api/v1/auth/whoami"}:                        scope.SnapshotRead,
	{Method: http.MethodGet, Pattern: "/api/v1/workspaces"}:                         scope.SnapshotRead,
	{Method: http.MethodGet, Pattern: "/api/v1/workspaces/{workspace_id}"}:          scope.SnapshotRead,
	{Method: http.MethodGet, Pattern: "/api/v1/workspaces/{workspace_id}/projects"}: scope.SnapshotRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}"}:              scope.SnapshotRead,
	{Method: http.MethodPatch, Pattern: "/api/v1/projects/{project_id}"}:            scope.ProjectWrite,
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/archive"}:     scope.ProjectWrite,
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/unarchive"}:   scope.ProjectWrite,
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/commands"}:    scope.ProjectWrite,
	// A project's assets are its draft's content: reading them needs
	// project:read, and uploading one project:write.
	{Method: http.MethodPost, Pattern: assetsPath}:                          scope.ProjectWrite,
	{Method: http.MethodGet, Pattern: assetsPath + "/{asset_id}"}:           scope.ProjectRead,
	{Method: http.MethodGet, Pattern: assetsPath + "/{asset_id}/content"}:   scope.ProjectRead,
	{Method: http.MethodGet, Pattern: assetsPath + "/{asset_id}/thumbnail"}: scope.ProjectRead,
	// So are its boards and folders, which change through its commands.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/boards"}:            scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/boards/{board_id}"}: scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/folders"}:           scope.ProjectRead,
	// So are its variables, which change through its commands.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/variables"}:                     scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/annotations/{annotation_id}"}:   scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/boards/{board_id}/annotations"}: scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/play-states"}:                   scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/play-states/{play_state_id}"}:   scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/variables/{variable_id}"}:       scope.ProjectRead,
	// So are its comments, which change through its commands.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/comments"}:         scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/comments/authors"}: scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/comments/counts"}:  scope.ProjectRead,
	// So are the members whom its comments may mention.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/members"}: scope.ProjectRead,
	// Its snapshots are its releases: publishing one needs snapshot:write,
	// and listing them, reading one, exporting a ready one's files, or the
	// version that the next is proposed, snapshot:read, but its stored
	// report project:read, as a failed snapshot's is of a draft that was
	// never released, and so does the draft's export (FR-SYNC-01 AC4).
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/snapshots"}:                         scope.SnapshotWrite,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/snapshots"}:                          scope.SnapshotRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/snapshots/next-version"}:             scope.SnapshotRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/snapshots/{snapshot_id}"}:            scope.SnapshotRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/snapshots/{snapshot_id}/export"}:     scope.SnapshotRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/snapshots/{snapshot_id}/validation"}: scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/draft/export"}:                       scope.ProjectRead,
	// The text export needs project:read, of a snapshot's too (FR-AUTH-04,
	// FR-TEXT-05).
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/draft/text-export"}:                   scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/snapshots/{snapshot_id}/text-export"}: scope.ProjectRead,
	// The authoring export needs export:read, which no other scope implies
	// (FR-AUTH-04 AC7).
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/authoring-exports"}:                     scope.ExportRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/authoring-exports"}:                      scope.ExportRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/authoring-exports/{export_id}"}:          scope.ExportRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/authoring-exports/{export_id}/download"}: scope.ExportRead,
	// A diff of two of them needs snapshot:read, and the route checks that a
	// diff into the draft needs project:read too (FR-SYNC-02).
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/diff"}: scope.SnapshotRead,
	// So are its component types and components, which change through its
	// commands.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/component-types"}:                     scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/component-types/{component_type_id}"}: scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/component-types/{component_type_id}/attributes/" +
		"{attribute_id}/conversion"}: scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/components"}:                scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/components/{component_id}"}: scope.ProjectRead,
	// So are its quests, which change through its commands.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/quests"}:            scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/quests/{quest_id}"}: scope.ProjectRead,
	// So are its nodes, which change through its commands, and the tags
	// that they suggest.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/boards/{board_id}/nodes"}:         scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/boards/{board_id}/referenced-by"}: scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/nodes/{node_id}"}:                 scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/nodes/{node_id}/referenced-by"}:   scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/tags"}:                            scope.ProjectRead,
	// So are its connections, which change through its commands.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/boards/{board_id}/connections"}: scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/connections/{connection_id}"}:   scope.ProjectRead,
	// So are the usages of its variables and components, which its commands
	// index, and the counts of its variables' usages.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/variables/{variable_id}/usages"}:   scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/variables/usage-counts"}:           scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/components/{component_id}/usages"}: scope.ProjectRead,
	// So are the previews of what renaming them rewrites, which their
	// commands rewrite.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/variables/{variable_id}/rename-preview"}:                                       scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/components/{component_id}/rename-preview"}:                                     scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/component-types/{component_type_id}/attributes/{attribute_id}/rename-preview"}: scope.ProjectRead,
	// So is its trash, from which its commands restore what it holds.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/trash"}: scope.ProjectRead,
	// So is its validation, whose findings its commands mute, and the list of
	// those mutes.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/validation"}:       scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/validation/mutes"}: scope.ProjectRead,
	// So are the dependencies between its boards, which its commands index.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/dependencies"}:                               scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/dependencies/{from_board_id}/{to_board_id}"}: scope.ProjectRead,
	// So is its search, whose index its commands keep.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/search"}:             scope.ProjectRead,
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/clipboard/copy"}:    scope.ProjectRead,
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/clipboard/resolve"}: scope.ProjectRead,
	// So are its writing statistics, which its commands keep.
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/statistics"}:                 scope.ProjectRead,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/nodes/{node_id}/statistics"}: scope.ProjectRead,
	// So are the operations that the real-time channel sends of the projects
	// that it subscribes to.
	{Method: http.MethodGet, Pattern: realtimePath}: scope.ProjectRead,
}

// upgradeRoutes are the routes that upgrade to a WebSocket, which a
// ResponseRecorder, that the walks of the routes make their requests with,
// cannot hijack: a request of one is answered with 426 upgrade_required, for
// it does not upgrade, once its credentials, its scope, and its rate limit
// have let it through, which tells that the walk reached it (reachedRoute).
var upgradeRoutes = map[api.Route]bool{{Method: http.MethodGet, Pattern: realtimePath}: true}

// reachedRoute reports whether res, the answer to a walk's request of the
// route r, did what the request asked, as far as a walk can: it succeeded,
// or r upgrades (upgradeRoutes), and res refuses the request only because it
// does not.
func reachedRoute(r api.Route, res response) bool {
	return res.status < 300 || upgradeRoutes[r] && res.code() == api.CodeUpgradeRequired
}

// operationOf returns the operation of the route r in the OpenAPI document,
// or nil if the document has none, as for a page.
func operationOf(doc *huma.OpenAPI, r api.Route) *huma.Operation {
	item := doc.Paths[r.Pattern]
	if item == nil {
		return nil
	}
	return api.Operations(item)[r.Method]
}

// TestRouteClassification checks that every route is classified (PRD
// FR-AUTH-04 AC6): a route that needs no credentials takes neither an API
// token nor a session alone, and every other route either takes a token,
// with the scope that tokenRoutes lists, or is session-only, and says so in
// its description. A token that holds every scope is refused on each
// session-only route with 403 session_required, before the route reads its
// parameters, and the audit log records its first refusal alone.
//
// Verifies: FR-AUTH-04/AC6
func TestRouteClassification(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	tokens, sessionOnly := f.s.main.TokenScopes(), f.s.main.SessionOnlyRoutes()
	if !maps.Equal(tokens, tokenRoutes) {
		t.Errorf("the routes that take a token are %v, want %v", tokens, tokenRoutes)
	}
	doc := f.s.main.OpenAPI()
	authenticated := 0
	for r, c := range f.s.main.Routes() {
		needed, token := tokens[r]
		switch {
		case !c.Authenticated() && (token || sessionOnly[r]):
			t.Errorf("%s requires %s, which needs no credentials, and is classified as taking a token (%t) or "+
				"session-only (%t)", r, c, token, sessionOnly[r])
			continue
		case !c.Authenticated():
			continue
		case token == sessionOnly[r]:
			t.Errorf("%s requires %s, and takes a token (%t) and is session-only (%t)", r, c, token, sessionOnly[r])
			continue
		}
		authenticated++
		op := operationOf(doc, r)
		switch {
		case op == nil:
			t.Errorf("%s is not in the OpenAPI document", r)
		case token && !strings.Contains(op.Description, tokenAuthDoc(needed)):
			t.Errorf("the description of %s does not say that it takes a token with %s: %q", r, needed,
				op.Description)
		case sessionOnly[r] && !strings.Contains(op.Description, sessionAuthDoc):
			t.Errorf("the description of %s does not say that it is session-only: %q", r, op.Description)
		}
	}
	if authenticated != len(tokens)+len(sessionOnly) {
		t.Errorf("%d routes need credentials, %d take a token, and %d are session-only", authenticated,
			len(tokens), len(sessionOnly))
	}

	every := makeToken(t, f.s.main, f.as["owner"], workspaceTokensPath(f.ws), scope.Names(scope.All())...)
	for r := range sessionOnly {
		// The token is refused before the route reads its parameters.
		res := call(f.s.main, r.Method, routeParam.ReplaceAllString(r.Pattern, "1"), nil, bearer(every.Secret))
		wantCode(t, r.String()+" with a token of every scope", res, http.StatusForbidden, api.CodeSessionRequired)
	}
	if len(sessionOnly) < 30 {
		t.Errorf("the test tried %d session-only routes", len(sessionOnly))
	}
	if got := f.tokenAudit(t, every.ID); !slices.Equal(got, []string{"token.create success",
		"token.use_denied denied session_required"}) {
		t.Errorf("the audit log of the token of every scope, refused %d times, is %q, want its creation and its "+
			"first refusal", len(sessionOnly), got)
	}
}

// publicRoutes are the routes that need no credentials, of the main
// listener: the pages and the files of the web app and of the public site,
// the probes, the instance's own description and the API's document, first-
// run setup, and what a user without a session does: registering, signing
// in, resetting a password, verifying an address, cancelling the deletion of
// their account with its link, looking up and accepting an invitation, and
// playing a snapshot with a playtest link and leaving feedback with it.
// Every other route needs a session or an API token, which
// TestEveryRouteNeedsCredentials checks, so that a route that loses its
// credentials, as one that a change declares public, fails here.
var publicRoutes = map[api.Route]bool{
	{Method: http.MethodGet, Pattern: "/"}:                                     true,
	{Method: http.MethodGet, Pattern: "/api/v1/instance"}:                      true,
	{Method: http.MethodGet, Pattern: "/api/v1/openapi.json"}:                  true,
	{Method: http.MethodGet, Pattern: "/api/v1/setup"}:                         true,
	{Method: http.MethodGet, Pattern: "/app"}:                                  true,
	{Method: http.MethodGet, Pattern: "/app/*"}:                                true,
	{Method: http.MethodGet, Pattern: "/healthz"}:                              true,
	{Method: http.MethodGet, Pattern: "/login"}:                                true,
	{Method: http.MethodGet, Pattern: "/readyz"}:                               true,
	{Method: http.MethodGet, Pattern: "/robots.txt"}:                           true,
	{Method: http.MethodGet, Pattern: "/version"}:                              true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/account-deletion/cancel"}: true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/login"}:                   true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/login/two-factor"}:        true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/password-reset"}:          true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/password-reset/confirm"}:  true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/register"}:                true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/verify-email"}:            true,
	{Method: http.MethodPost, Pattern: "/api/v1/invites/lookup"}:               true,
	{Method: http.MethodPost, Pattern: "/api/v1/invites/register"}:             true,
	{Method: http.MethodPost, Pattern: "/api/v1/playtests/content"}:            true,
	{Method: http.MethodPost, Pattern: "/api/v1/playtests/feedback"}:           true,
	{Method: http.MethodPost, Pattern: "/api/v1/setup"}:                        true,
}

// TestEveryRouteNeedsCredentials checks that the routes that need no
// credentials are exactly publicRoutes, and that every other route of the
// main listener refuses a request without credentials, one with a session
// cookie that is no session's, and one with an API token that is no token's,
// with 401 unauthenticated, before it reads its parameters, which the walk
// fills with a value that no route takes (PRD NFR-SEC-02, NFR-SEC-04,
// NFR-SEC-05). A session-only route may refuse the token as a token, with 403
// session_required, as TestRouteClassification checks, and a route that
// changes something may refuse the cookie with 403 csrf_failed, as the CSRF
// token, which is the real session's, is not the cookie's. The admin listener's
// /metrics has a token of its own (TestMetricsEndpoint).
//
// Verifies: NFR-SEC-02, FR-AUTH-04/AC6
func TestEveryRouteNeedsCredentials(t *testing.T) {
	t.Parallel()
	s, _, si, _ := inviteServer(t, "open", nil)
	forged := http.Header{"Cookie": {si.cookie.Name + "=" + strings.Repeat("A", len(si.cookie.Value))}}
	forged.Set(csrfHeader, si.body.CSRFToken)
	sessionOnly := s.main.SessionOnlyRoutes()
	checked := 0
	for r, c := range s.main.Routes() {
		if !c.Authenticated() {
			if !publicRoutes[r] {
				t.Errorf("%s needs no credentials (%s), and is not one of publicRoutes", r, c)
			}
			continue
		}
		if publicRoutes[r] {
			t.Errorf("%s is one of publicRoutes, and needs %s", r, c)
		}
		path := routeParam.ReplaceAllString(r.Pattern, "1")
		for _, try := range []struct {
			name   string
			header http.Header
		}{
			{"no credentials", http.Header{}},
			{"a session cookie that is no session's", forged},
			{"a token that is no token's", bearer("scp_" + strings.Repeat("A", 43))},
		} {
			res := call(s.main, r.Method, path, nil, try.header)
			switch {
			case try.name == "a token that is no token's" && sessionOnly[r] && res.code() == api.CodeSessionRequired,
				try.name == "a session cookie that is no session's" && r.Method != http.MethodGet &&
					res.code() == api.CodeCSRFFailed:
				continue
			}
			wantCode(t, r.String()+" with "+try.name, res, http.StatusUnauthorized, api.CodeUnauthenticated)
		}
		checked++
	}
	if checked < 100 {
		t.Errorf("the test tried %d routes", checked)
	}
}

// credentialRefusal reports whether res refuses its request for its
// credentials: for none, or ones that are not valid, a missing CSRF token, a
// token on a session-only route, or a token without the route's scope.
func credentialRefusal(res response) bool {
	switch res.code() {
	case api.CodeUnauthenticated, api.CodeCSRFFailed, api.CodeSessionRequired, api.CodeInsufficientScope:
		return true
	}
	return res.status == http.StatusUnauthorized
}

// TestEveryRouteReachable checks that every route that needs a signed-in
// user is reachable with a session cookie, and every route that takes an
// API token also with a token that holds exactly the scope that the route
// declares (PRD FR-API-01 AC1): its request is not refused for its
// credentials, whatever else its answer says. Each request with a session
// is made with a session of its own, so that signing out, or revoking the
// other sessions, ends no session that a later request is made with.
//
// Verifies: FR-API-01/AC1
func TestEveryRouteReachable(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	params := routeParams(t, f)
	params["session_id"] = ids.Encode(ids.Session, ids.New())
	// The instance-admin area's routes of an account and of a job, which an
	// account or a job that does not exist reaches as well as one that does.
	params["user_id"] = ids.Encode(ids.User, ids.New())
	params["job_id"] = "1"
	var routes []api.Route
	for r, c := range f.s.main.Routes() {
		if c.Authenticated() {
			routes = append(routes, r)
		}
	}
	reached := 0
	for _, c := range callsOf(t, f, params, routes) {
		si := signedInFrom(t, call(f.s.main, http.MethodPost, loginPath, credentials(t, "admin@example.com",
			testPassword), nil))
		if res := call(f.s.main, c.route.Method, c.path, c.body, si.header(true)); credentialRefusal(res) {
			t.Errorf("%s with a session: %d %s", c.route, res.status, res.body)
		}
		reached++
	}
	if reached < 40 {
		t.Errorf("the test reached %d routes with a session", reached)
	}

	// One of the requests revoked the owner's other sessions, so the owner
	// signs in again.
	owner := signedInFrom(t, call(f.s.main, http.MethodPost, loginPath, credentials(t, "admin@example.com",
		testPassword), nil))
	f.as["owner"] = owner
	held := map[scope.Scope]CreatedAPITokenBody{}
	for _, c := range tokenRouteCalls(t, f, routeParams(t, f)) {
		needed := f.s.main.TokenScopes()[c.route]
		tok, ok := held[needed]
		if !ok {
			tok = makeToken(t, f.s.main, owner, workspaceTokensPath(f.ws), string(needed))
			held[needed] = tok
		}
		if res := call(f.s.main, c.route.Method, c.path, c.body, bearer(tok.Secret)); credentialRefusal(res) ||
			!reachedRoute(c.route, res) {
			t.Errorf("%s with a %s token: %d %s", c.route, needed, res.status, res.body)
		}
	}
}

// guardedFirst are the routes whose guards refuse their requests, in the
// configuration of the roles fixture, before their rate limit counts them,
// with the code that they refuse them with: the instance sends no email, its
// first-run setup has completed, and the project of an upload is not one.
var guardedFirst = map[api.Route]api.Code{
	{Method: http.MethodPost, Pattern: "/api/v1/auth/password-reset"}:     api.CodeEmailNotConfigured,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/email-verification"}: api.CodeEmailNotConfigured,
	{Method: http.MethodPost, Pattern: "/api/v1/setup"}:                   api.CodeNotFound,
	// An upload's guard checks the project before the route reads the file,
	// and the walk names it with an ID that is not one.
	{Method: http.MethodPost, Pattern: assetsPath}: api.CodeInvalidID,
}

// authRoutes are the routes that count in the auth bucket (plan notes N23,
// N35), each of which authLimitDoc names, as the description of every one of
// them says: signing in and the other requests about credentials, making a
// playtest link, and making, listing, and revoking API tokens, in which no request made with a
// token counts, so that a token whose requests use up its owner's limits of
// reading and of changing something cannot keep its owner from finding and
// revoking it (TestTokenCannotLockOutItsOwner). Signing out and the routes of
// sessions count in their methods' buckets, so that the sign-ins of the other
// users of an IP address, and the account's other requests about
// credentials, do not use up their limits. A change of this list changes what
// authLimitDoc must say.
var authRoutes = map[api.Route]bool{
	{Method: http.MethodPost, Pattern: "/api/v1/auth/login"}:                                           true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/login/two-factor"}:                                true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/two-factor"}:                                      true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/two-factor/recovery-codes"}:                       true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/two-factor/disable"}:                              true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/register"}:                                        true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/password"}:                                        true,
	{Method: http.MethodPost, Pattern: "/api/v1/setup"}:                                                true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/password-reset"}:                                  true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/password-reset/confirm"}:                          true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/email-verification"}:                              true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/verify-email"}:                                    true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/account-deletion"}:                                true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/account-deletion/cancel"}:                         true,
	{Method: http.MethodPost, Pattern: "/api/v1/admin/password-reset-links"}:                           true,
	{Method: http.MethodPost, Pattern: "/api/v1/admin/verification-links"}:                             true,
	{Method: http.MethodPost, Pattern: "/api/v1/workspaces/{workspace_id}/invites"}:                    true,
	{Method: http.MethodPost, Pattern: "/api/v1/workspaces/{workspace_id}/invites/{invite_id}/resend"}: true,
	{Method: http.MethodPost, Pattern: "/api/v1/invites/lookup"}:                                       true,
	{Method: http.MethodPost, Pattern: "/api/v1/invites/accept"}:                                       true,
	{Method: http.MethodPost, Pattern: "/api/v1/invites/register"}:                                     true,
	{Method: http.MethodPost, Pattern: "/api/v1/workspaces/{workspace_id}/tokens"}:                     true,
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/tokens"}:                         true,
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/playtest-links"}:                 true,
	{Method: http.MethodGet, Pattern: "/api/v1/workspaces/{workspace_id}/tokens"}:                      true,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/tokens"}:                          true,
	{Method: http.MethodDelete, Pattern: "/api/v1/workspaces/{workspace_id}/tokens/{token_id}"}:        true,
	{Method: http.MethodDelete, Pattern: "/api/v1/projects/{project_id}/tokens/{token_id}"}:            true,
}

// playtestRoutes are the routes that whoever holds a playtest link plays with,
// without an account, which count in a bucket of their own (PRD FR-PLAY-07).
var playtestRoutes = map[api.Route]bool{
	{Method: http.MethodPost, Pattern: "/api/v1/playtests/content"}:  true,
	{Method: http.MethodPost, Pattern: "/api/v1/playtests/feedback"}: true,
}

// exportRoutes are the routes that count in the export bucket (PRD
// FR-API-04), whose limits are lower than reads', since each reads a
// project's files whole: the exports of a snapshot and of the draft, of their
// files and of their text, asking for an authoring export, a workspace export,
// or a personal-data export and downloading it, and beginning and completing
// a project import, each of which reads or writes a project, a workspace, or
// all of a user's data, whole.
var exportRoutes = map[api.Route]bool{
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/authoring-exports"}:                        true,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/authoring-exports/{export_id}/download"}:    true,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/snapshots/{snapshot_id}/export"}:            true,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/draft/export"}:                              true,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/snapshots/{snapshot_id}/text-export"}:       true,
	{Method: http.MethodGet, Pattern: "/api/v1/projects/{project_id}/draft/text-export"}:                         true,
	{Method: http.MethodPost, Pattern: "/api/v1/workspaces/{workspace_id}/project-imports"}:                      true,
	{Method: http.MethodPost, Pattern: "/api/v1/workspaces/{workspace_id}/project-imports/{import_id}/complete"}: true,
	// A copy of a project, and the sample, are an export and an import each.
	{Method: http.MethodPost, Pattern: "/api/v1/projects/{project_id}/duplicate"}:                       true,
	{Method: http.MethodPost, Pattern: "/api/v1/workspaces/{workspace_id}/sample-project"}:              true,
	{Method: http.MethodPost, Pattern: "/api/v1/workspaces/{workspace_id}/exports"}:                     true,
	{Method: http.MethodGet, Pattern: "/api/v1/workspaces/{workspace_id}/exports/{export_id}/download"}: true,
	// So is the audit log's, which reads a range of it whole (PRD FR-TEN-08).
	{Method: http.MethodGet, Pattern: "/api/v1/workspaces/{workspace_id}/audit-log/export"}:     true,
	{Method: http.MethodPost, Pattern: "/api/v1/auth/account/data-exports"}:                     true,
	{Method: http.MethodGet, Pattern: "/api/v1/auth/account/data-exports/{export_id}/download"}: true,
}

// TestEveryRouteRateLimited checks that a rate limit counts every route of
// the API (PRD FR-API-04, NFR-SEC-06): each counts in the auth bucket if it
// is one of authRoutes, in the export bucket if it is one of exportRoutes, in
// the playtest bucket if it is one of playtestRoutes, and otherwise in the read bucket if it is a GET and
// in the write bucket if it is not, and only the health and readiness
// probes, /version, and the pages count in none. The description of each
// route of the auth bucket says what its limit is (authLimitDoc), as the
// server's policy has it. With a policy that allows each key one request a
// minute, and an owner who has made theirs of each bucket from a client's
// address, which uses up the limits of both, every route answers 429
// rate_limited, with its bucket in details.bucket, and Retry-After (FR-API-04
// AC3): a public route the client's address, and a route that needs a
// signed-in user the owner, from an address that has made no request, so that
// a route that does not count its requests against their user fails. Only
// the routes whose guards refuse the request before the limit counts it
// answer otherwise (guardedFirst), and an upload that its guard lets through,
// to a project of the owner's, is refused by the limit too.
//
// Verifies: FR-API-04/AC3, NFR-SEC-06
func TestEveryRouteRateLimited(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	buckets := f.s.main.Buckets()
	doc := f.s.main.OpenAPI()
	authDoc := authLimitDoc(ratelimit.DefaultPolicy().Rates[ratelimit.Auth])
	var unlimited []string
	for r := range f.s.main.Routes() {
		b, ok := buckets[r]
		want := api.BucketWrite
		switch {
		case authRoutes[r]:
			want = api.BucketAuth
		case upgradeRoutes[r]:
			// Opening a WebSocket counts in a bucket of its own (NFR-SEC-06).
			want = api.BucketConnect
		case exportRoutes[r]:
			want = api.BucketExport
		case playtestRoutes[r]:
			want = api.BucketPlaytest
		case r.Method == http.MethodGet:
			want = api.BucketRead
		}
		switch {
		case !ok:
			if !f.s.main.IsPage(r) {
				unlimited = append(unlimited, r.String())
			}
		case b != want:
			t.Errorf("%s counts in the %s bucket, want %s", r, b, want)
		case b != api.BucketAuth:
		case operationOf(doc, r) == nil:
			t.Errorf("%s is not in the OpenAPI document", r)
		case !strings.Contains(operationOf(doc, r).Description, authDoc):
			t.Errorf("the description of %s does not say what the auth bucket's limit is", r)
		}
	}
	slices.Sort(unlimited)
	if want := []string{"GET /healthz", "GET /readyz", "GET /version"}; !slices.Equal(unlimited, want) {
		t.Errorf("no rate limit counts %q, want only %q and the pages", unlimited, want)
	}
	for r := range authRoutes {
		if _, ok := f.s.main.Routes()[r]; !ok {
			t.Errorf("authRoutes lists %s, which the server does not have", r)
		}
	}
	for r := range exportRoutes {
		if _, ok := f.s.main.Routes()[r]; !ok {
			t.Errorf("exportRoutes lists %s, which the server does not have", r)
		}
	}

	// A project that an upload may name, whose guard lets it through, which
	// the fixture adds to the database rather than through the API, whose
	// request would count in the owner's write bucket in the window of the
	// requests below, which the policy then lets make one request each.
	project := f.project(t, "")
	once := ratelimit.DefaultPolicy()
	for b, r := range once.Rates {
		for k := range r.Limits {
			r.Limits[k] = 1
		}
		once.Rates[b] = r
	}
	f.s.limits = ratelimit.New(readyDB{f.s.ready}, once)
	owner := f.as["owner"]
	client := newClient()
	// The requests must fall in one window of a minute.
	f.d.AwaitWindow(t, time.Minute, 30*time.Second)
	// The owner makes the one request of each bucket that the policy allows,
	// from the client's address, which counts it too.
	for _, r := range []struct{ method, path string }{
		{http.MethodGet, "/api/v1/auth/session"},
		{http.MethodPatch, workspacesPath + "/" + f.ws},
		{http.MethodGet, workspaceTokensPath(f.ws)},
		{http.MethodGet, realtimePath},
		{http.MethodGet, projectPath(project) + "/draft/export"},
		{http.MethodPost, playtestContentPath},
	} {
		if res := send(f.s.main, r.method, r.path, []byte("{}"), "", with(owner.header(true), client)); res.status ==
			http.StatusTooManyRequests {
			t.Fatalf("%s %s, the first request: %d %s", r.method, r.path, res.status, res.body)
		}
	}
	routes := f.s.main.Routes()
	for r, b := range buckets {
		header := client
		if routes[r].Authenticated() {
			header = with(owner.header(true), newClient())
		}
		res := send(f.s.main, r.Method, routeParam.ReplaceAllString(r.Pattern, "1"), nil, "", header)
		if code, ok := guardedFirst[r]; ok {
			wantCode(t, r.String()+", which a guard refuses first", res, code.Status(), code)
			continue
		}
		if res.status != http.StatusTooManyRequests || res.code() != api.CodeRateLimited ||
			res.details(t)["bucket"] != string(b) || headerInt(res, "Retry-After") < 1 ||
			headerInt(res, limitHeader) != 1 {
			t.Errorf("%s over the limit of the %s bucket: %d %s %v", r, b, res.status, res.body, res.header)
		}
	}
	// The walk's upload names no project, which its guard refuses before the
	// limit counts it; an upload that the guard lets through is counted, and
	// refused over the limit, before it waits for a slot (api.AfterLimit), or
	// its file is read.
	if res := uploadFile(f.s.main, owner, project, []byte("file"), "application/octet-stream"); res.status !=
		http.StatusTooManyRequests || res.code() != api.CodeRateLimited {
		t.Errorf("an upload to the owner's project over the limit: %d %s", res.status, res.body)
	}
}

// TestAPIRequestsMetered checks that a workspace's usage counts the requests
// that its API tokens make (PRD FR-ENT-02, plan note N31), in its
// api_requests, which its admins read through the API: each request that a
// token is accepted for adds one, whatever its answer, and a request that a
// token is refused for, or that is made with a session, adds none. The count
// is the same before and after the rollup job folds it, and a token of
// another workspace counts in its own.
//
// Verifies: FR-ENT-02/AC2
func TestAPIRequestsMetered(t *testing.T) {
	t.Parallel()
	s, _, owner, ws := inviteServer(t, "open", nil)
	p := createProject(t, s.main, owner, ws, "Lighthouse")
	tok := makeToken(t, s.main, owner, workspaceTokensPath(ws), "snapshot:read")
	used := func(ws string) float64 {
		t.Helper()
		return readUsage(t, s.main, owner, ws)["api_requests"]["used"].(float64)
	}
	if n := used(ws); n != 0 {
		t.Fatalf("a new workspace has %v API requests", n)
	}
	for range 3 {
		projectFrom(t, call(s.main, http.MethodGet, projectPath(p.ID), nil, bearer(tok.Secret)), http.StatusOK)
	}
	// A project that does not exist is the operation's answer, after the
	// token was accepted.
	wantCode(t, "a project that does not exist", call(s.main, http.MethodGet,
		projectPath(ids.Encode(ids.Project, ids.New())), nil, bearer(tok.Secret)), http.StatusNotFound,
		api.CodeNotFound)
	// None of these counts: the token is refused, or the request is not made
	// with it.
	wantCode(t, "a change with a snapshot:read token", call(s.main, http.MethodPatch, projectPath(p.ID),
		jsonBody(t, map[string]string{"name": "Harbour"}), bearer(tok.Secret)), http.StatusForbidden,
		api.CodeInsufficientScope)
	wantCode(t, "a session-only route with the token", call(s.main, http.MethodGet, usagePath(ws), nil,
		bearer(tok.Secret)), http.StatusForbidden, api.CodeSessionRequired)
	wantCode(t, "a token that is not one", call(s.main, http.MethodGet, projectPath(p.ID), nil,
		bearer("scp_nothing")), http.StatusUnauthorized, api.CodeUnauthenticated)
	projectFrom(t, call(s.main, http.MethodGet, projectPath(p.ID), nil, owner.header(false)), http.StatusOK)
	if n := used(ws); n != 4 {
		t.Errorf("the workspace has %v API requests before the rollup, want 4", n)
	}
	if err := usage.RollUp(context.Background(), readyDB{s.ready}); err != nil {
		t.Fatal(err)
	}
	if n := used(ws); n != 4 {
		t.Errorf("the workspace has %v API requests after the rollup, want 4", n)
	}

	var other membershipBody
	if err := json.Unmarshal(call(s.main, http.MethodPost, workspacesPath, jsonBody(t,
		map[string]string{"name": "Other", "slug": "other"}), owner.header(true)).body, &other); err != nil {
		t.Fatal(err)
	}
	elsewhere := makeToken(t, s.main, owner, workspaceTokensPath(other.ID), "snapshot:read")
	if got := itemIDs(t, s.main, bearer(elsewhere.Secret), workspacesPath); !slices.Equal(got, []string{other.ID}) {
		t.Errorf("the other workspace's token lists %q", got)
	}
	if a, b := used(ws), used(other.ID); a != 4 || b != 1 {
		t.Errorf("the workspaces have %v and %v API requests, want 4 and 1", a, b)
	}
}

// TestTimestamps checks that every timestamp of the API is written in RFC
// 3339 (PRD FR-API-01): each property whose name ends in _at is a string of
// the format date-time, which JSON Schema defines as RFC 3339's, and which a
// time.Time is encoded as, and so is every other property of that format,
// as hard_delete_after.
func TestTimestamps(t *testing.T) {
	t.Parallel()
	s := newServer(loadConfig(t, nil), slog.New(slog.DiscardHandler))
	doc := s.main.OpenAPI()
	found := 0
	for name, schema := range doc.Components.Schemas.Map() {
		for prop, p := range schema.Properties {
			timestamp := strings.HasSuffix(prop, "_at")
			for p.Ref != "" {
				p = doc.Components.Schemas.SchemaFromRef(p.Ref)
			}
			isTime := p.Format == "date-time"
			if timestamp && !isTime || isTime && p.Type != huma.TypeString {
				t.Errorf("%s.%s has the type %s and the format %q", name, prop, p.Type, p.Format)
			}
			if isTime {
				found++
			}
		}
	}
	if found < 10 {
		t.Errorf("the document has %d timestamps", found)
	}
}
