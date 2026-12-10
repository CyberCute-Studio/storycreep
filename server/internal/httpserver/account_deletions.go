package httpserver

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/account"
	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
	"github.com/CyberCute-Studio/storycreep/server/internal/workspace"
)

// workspaceRefBody names a workspace by its ID, its name, and its slug.
type workspaceRefBody struct {
	ID   string `json:"id" doc:"The workspace's ID"`
	Name string `json:"name" doc:"The workspace's name"`
	Slug string `json:"slug" doc:"The workspace's slug"`
}

func newWorkspaceRefs(list []workspace.Workspace) []workspaceRefBody {
	out := make([]workspaceRefBody, len(list))
	for i, w := range list {
		out[i] = workspaceRefBody{ID: ids.Encode(ids.Workspace, w.ID), Name: w.Name, Slug: w.Slug}
	}
	return out
}

// soleOwnerWorkspaceBody is a workspace that a refusal of sole_owner names.
type soleOwnerWorkspaceBody struct {
	workspaceRefBody
	// Suspended says that an instance admin suspended the workspace, which
	// its owners can neither hand over nor delete until an instance admin
	// lifts the suspension (PRD FR-ADMIN-03).
	Suspended bool `json:"suspended"`
}

// soleOwnerError returns the API's error of sole, a refusal of an account's
// deletion, which names the workspaces that keep the account from it.
func soleOwnerError(sole *workspace.SoleOwnerError) *api.Error {
	list := make([]soleOwnerWorkspaceBody, len(sole.Workspaces))
	for i, w := range sole.Workspaces {
		list[i] = soleOwnerWorkspaceBody{workspaceRefBody: workspaceRefBody{ID: ids.Encode(ids.Workspace, w.ID),
			Name: w.Name, Slug: w.Slug}, Suspended: slices.Contains(sole.Suspended, w.ID)}
	}
	return &api.Error{Code: api.CodeSoleOwner, Details: map[string]any{"workspaces": list}}
}

// deleteAccountBody is the body of POST /api/v1/auth/account-deletion.
type deleteAccountBody struct {
	CurrentPassword string `json:"current_password" maxLength:"256" doc:"The account's password, which confirms that its user means to delete it"`
}

type deleteAccountInput struct {
	CSRFInput
	Body deleteAccountBody
}

// accountDeletionBody is an account whose deletion is pending.
type accountDeletionBody struct {
	DeletedAt       time.Time          `json:"deleted_at" doc:"When the deletion was requested"`
	HardDeleteAfter time.Time          `json:"hard_delete_after" doc:"When its grace period of 30 days ends: until then cancel_url cancels the deletion, and after it a job that runs every hour deletes the account for good, at its next run"`
	CancelURL       string             `json:"cancel_url" doc:"The link that cancels the deletion until hard_delete_after, without signing in, which the account can no longer do: a page of the web app, which sends the token that follows token= in its fragment to POST /api/v1/auth/account-deletion/cancel. Whoever holds it can cancel the deletion, so it is for the account's user alone. Where the instance sends email, it is emailed to the account's address too"`
	Workspaces      []workspaceRefBody `json:"workspaces" doc:"The workspaces whose only member the user was, which are deleted with the account, until hard_delete_after, and restored with it, in the order of their IDs"`
}

type accountDeletionOutput struct {
	SetCookie string `header:"Set-Cookie" doc:"Clears the session cookie, as the deletion signs the account out everywhere"`
	Body      accountDeletionBody
}

// cancelAccountDeletionBody is the body of POST
// /api/v1/auth/account-deletion/cancel.
type cancelAccountDeletionBody struct {
	Token string `json:"token" maxLength:"64" doc:"The token of the link that cancels the deletion: what follows token= in the fragment of the URL that the link opens"`
}

type cancelAccountDeletionInput struct {
	Body cancelAccountDeletionBody
}

// restoredAccountBody is an account whose deletion was cancelled.
type restoredAccountBody struct {
	Email      string             `json:"email" doc:"The account's email address, which its user signs in with"`
	Workspaces []workspaceRefBody `json:"workspaces" doc:"The workspaces that were deleted with the account, which are restored with it, one that an instance admin suspended as suspended, which no member reaches until an instance admin lifts the suspension, in the order of their IDs"`
}

type restoredAccountOutput struct {
	Body restoredAccountBody
}

// registerAccountDeletion registers the routes of an account's deletion (PRD
// FR-GDPR-02, plan note N118): deleting the signed-in account, and cancelling
// a deletion with its link.
func registerAccountDeletion(m *api.Mux, accounts *account.Service, cookie sessionCookie) {
	api.Register(m, api.OwnAccount, huma.Operation{
		OperationID: "deleteAccount",
		Method:      http.MethodPost,
		Path:        "/api/v1/auth/account-deletion",
		Summary:     "Delete the signed-in account",
		Description: "Deletes the signed-in account, if current_password is the account's, or the answer is 403 " +
			"wrong_password. Its deletion is pending for 30 days, until hard_delete_after: every session of the " +
			"account is revoked at once, its cookie cleared, and no sign-in, session, or API token of the account " +
			"is accepted, until its user cancels the deletion with cancel_url, which needs no sign-in (PRD " +
			"FR-GDPR-02 AC3). Then the account is deleted for good, with its memberships, sessions, API tokens, " +
			"notifications, and personal-data exports, and the invitations to its address, and the open " +
			"invitations that it made are revoked; what its user wrote stays with the workspaces, and names no " +
			"one, which a client shows as a former member's, and the audit log keeps the account's ID, without " +
			"its name or address. A user who is the only owner, whose account is active, of a workspace that " +
			"has other members, guests too, and whose own deletion is not pending, is answered with 409 " +
			"sole_owner, which names the " +
			"workspaces, and nothing is deleted: they make another member an owner first, or delete the " +
			"workspace. An owner whose own account's deletion is pending does not count. Each workspace whose " +
			"only member the user is is deleted with the account, and restored with it." + csrfDoc,
		Tags: []string{"Authentication"},
	}, func(ctx context.Context, in *deleteAccountInput) (*accountDeletionOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		d, err := accounts.RequestDeletion(ctx, cur.session, secret.New(in.Body.CurrentPassword), clientFrom(ctx))
		var sole *workspace.SoleOwnerError
		switch {
		case errors.Is(err, account.ErrWrongPassword):
			return nil, &api.Error{Code: api.CodeWrongPassword, Details: map[string]any{
				"errors": []api.Problem{{Location: "body.current_password", Message: "is not the account's password"}},
			}}
		case errors.Is(err, account.ErrNoSession):
			// The route takes no token.
			return nil, signedOut("", cookie)
		case errors.As(err, &sole):
			return nil, soleOwnerError(sole)
		case err != nil:
			return nil, err
		}
		return &accountDeletionOutput{SetCookie: cookie.clear(), Body: accountDeletionBody{DeletedAt: d.DeletedAt,
			HardDeleteAfter: d.HardDeleteAfter, CancelURL: d.CancelURL.Reveal(),
			Workspaces: newWorkspaceRefs(d.Workspaces)}}, nil
	}, api.RateLimit(api.BucketAuth), api.SessionOnly())

	api.Register(m, api.Public, huma.Operation{
		OperationID: "cancelAccountDeletion",
		Method:      http.MethodPost,
		Path:        "/api/v1/auth/account-deletion/cancel",
		Summary:     "Cancel an account's deletion with its link",
		Description: "Cancels the pending deletion of the account of a link that POST /api/v1/auth/account-deletion " +
			"gave, before its grace period ends, without signing in, which the account cannot do meanwhile (PRD " +
			"FR-GDPR-02 AC3): the account is what it was, with everything that it held but its sessions, which " +
			"the deletion revoked, and its user signs in again, unless an instance admin suspended it while " +
			"the deletion was pending, which it then stays, refusing every sign-in until an instance admin " +
			"lifts the suspension (PRD FR-ADMIN-03). The workspaces deleted with it are restored too, one that " +
			"an instance admin suspended as suspended, which no member reaches until an instance admin lifts " +
			"the suspension. A token " +
			"that no deletion that is still pending signed, as one of a deletion that was cancelled already, or " +
			"of an account deleted for good, and one of a deletion that an instance admin has made the " +
			"instance admins' alone to cancel, is answered with 400 token_invalid, and one whose deletion's " +
			"grace period has ended with 400 token_expired.",
		Tags: []string{"Authentication"},
	}, func(ctx context.Context, in *cancelAccountDeletionInput) (*restoredAccountOutput, error) {
		r, err := accounts.CancelDeletion(ctx, secret.New(in.Body.Token), clientFrom(ctx))
		if err != nil {
			return nil, linkError(err, "")
		}
		return &restoredAccountOutput{Body: restoredAccountBody{Email: r.Email,
			Workspaces: newWorkspaceRefs(r.Workspaces)}}, nil
	}, api.RateLimit(api.BucketAuth))
}
