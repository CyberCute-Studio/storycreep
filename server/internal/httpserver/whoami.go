package httpserver

import (
	"context"
	"errors"
	"net/http"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/account"
	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/apitoken"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/scope"
)

// Who makes a request (PRD FR-GODOT-01, FR-AUTH-04): the signed-in user, and
// the API token of a request made with one, which a client that holds a
// token, as the Godot addon, shows, so that its user sees whose token it is,
// of which workspace, and what it may do. The route takes a token of the
// least scope, snapshot:read, which every scope but export:read implies, and
// a session, whose request has no token.

// callerUserBody is the user who makes a request, as the API shows them to
// themselves through a token: with no more of their account than other
// people see of it.
type callerUserBody struct {
	ID          string `json:"id" doc:"The account's ID"`
	DisplayName string `json:"display_name" doc:"The name that other people see"`
}

// whoAmIBody is who makes a request.
type whoAmIBody struct {
	User  callerUserBody `json:"user" doc:"The signed-in user: the session's, or the owner of the request's API token"`
	Token *APITokenBody  `json:"token,omitempty" doc:"The API token that the request is made with, as the lists of tokens show it, without its secret; a request made with the session cookie has none"`
}

type whoAmIOutput struct {
	Body whoAmIBody
}

// registerWhoAmI registers the route of who makes a request.
func registerWhoAmI(m *api.Mux, accounts *account.Service, tokens *apitoken.Service, cookie sessionCookie) {
	api.Register(m, api.OwnAccount, huma.Operation{
		OperationID: "whoAmI",
		Method:      http.MethodGet,
		Path:        "/api/v1/auth/whoami",
		Summary:     "Get who makes the request",
		Description: "Returns who makes the request: the signed-in user's ID and display name, and the API token that " +
			"the request is made with, if it is, as the lists of tokens show it: its ID, name, workspace, the " +
			"project that it is narrowed to, if any, its scopes, and when it expires, if it does, so that a client " +
			"that holds a token, as the Godot addon, shows whose token it is and what it may do (PRD FR-GODOT-01). " +
			"A token that is revoked, or expires, meanwhile is answered with 401 unauthenticated." +
			tokenAuthDoc(scope.SnapshotRead),
		Tags: []string{"Authentication"},
	}, func(ctx context.Context, _ *struct{}) (*whoAmIOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		p, err := accounts.Profile(ctx, cur.userID)
		switch {
		case errors.Is(err, account.ErrNoSession) && cur.token == nil:
			// The account is no longer active, as one suspended meanwhile: its
			// session is signed out, with the Bearer challenge of a route that
			// takes a token, as the authenticator signs out an ended session.
			return nil, signedOut(scope.SnapshotRead, cookie)
		case errors.Is(err, account.ErrNoSession):
			return nil, unauthenticated(scope.SnapshotRead, `error="invalid_token"`, nil)
		case err != nil:
			return nil, err
		}
		body := whoAmIBody{User: callerUserBody{ID: ids.Encode(ids.User, p.ID), DisplayName: p.DisplayName}}
		if cur.token != nil {
			t, err := tokens.OfRequest(ctx, apitoken.Credential{UserID: cur.userID, Token: *cur.token})
			if errors.Is(err, apitoken.ErrInvalid) {
				return nil, unauthenticated(scope.SnapshotRead, `error="invalid_token"`, nil)
			}
			if err != nil {
				return nil, err
			}
			b := newAPITokenBody(t)
			body.Token = &b
		}
		return &whoAmIOutput{Body: body}, nil
	}, api.TokenScope(scope.SnapshotRead))
}
