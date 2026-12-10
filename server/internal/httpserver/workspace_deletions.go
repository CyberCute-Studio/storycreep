package httpserver

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/i18n"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/input"
	"github.com/CyberCute-Studio/storycreep/server/internal/workspace"
)

// deletedWorkspaceBody is a workspace whose deletion is pending.
type deletedWorkspaceBody struct {
	ID              string    `json:"id" doc:"The workspace's ID"`
	Name            string    `json:"name" doc:"The workspace's name"`
	Slug            string    `json:"slug" doc:"The workspace's slug, which no other workspace may take until the workspace is deleted for good"`
	DeletedAt       time.Time `json:"deleted_at" doc:"When its owner deleted it"`
	HardDeleteAfter time.Time `json:"hard_delete_after" doc:"When its grace period ends: until then its owners may cancel the deletion, with POST /api/v1/workspaces/{workspace_id}/restore, and after it a job that runs every hour deletes the workspace for good, at its next run, or later, as over several runs for a workspace of many files, with every project, release, file, member, invitation, and API token of it, and the accounts that its imported archives made, keeping only its entries of the audit log"`
}

func newDeletedWorkspaceBody(d workspace.Deletion) deletedWorkspaceBody {
	return deletedWorkspaceBody{ID: ids.Encode(ids.Workspace, d.Workspace.ID), Name: d.Workspace.Name,
		Slug: d.Workspace.Slug, DeletedAt: d.DeletedAt, HardDeleteAfter: d.HardDeleteAfter}
}

type deletedWorkspaceOutput struct {
	Body deletedWorkspaceBody
}

type deletedWorkspacesOutput struct {
	Body api.Page[deletedWorkspaceBody]
}

type deleteWorkspaceInput struct {
	CSRFInput
	WorkspaceID string `path:"workspace_id" doc:"The workspace's ID"`
	Confirm     string `query:"confirm" required:"true" maxLength:"64" doc:"The workspace's slug, which confirms that the request means to delete this workspace; another value is answered with 422 validation_failed, and deletes nothing"`
}

type restoreWorkspaceInput struct {
	CSRFInput
	WorkspaceID string `path:"workspace_id" doc:"The workspace's ID"`
}

// registerWorkspaceDeletions registers the routes of a workspace's deletion
// (PRD FR-TEN-05, plan note N117): deleting it, listing the deletions that
// the signed-in user may cancel, and cancelling one.
func registerWorkspaceDeletions(m *api.Mux, workspaces *workspace.Service) {
	api.Register(m, api.DeleteWorkspace, huma.Operation{
		OperationID: "deleteWorkspace",
		Method:      http.MethodDelete,
		Path:        "/api/v1/workspaces/{workspace_id}",
		Summary:     "Delete a workspace",
		Description: "Deletes a workspace, which its slug, in confirm, confirms. Its deletion is pending until " +
			"hard_delete_after, as STORYCREEP_WORKSPACE_DELETION_GRACE sets, 30 days by default, during which " +
			"every route of the workspace, of its projects, of its API tokens, and of its invitations answers every " +
			"member, its owners too, with 404 not_found, as though it did not exist, but for " +
			"POST /api/v1/workspaces/{workspace_id}/restore, by which an owner cancels the deletion, and " +
			"GET /api/v1/workspaces/deleted, which lists it to its owners (PRD FR-TEN-05). Then it is deleted for " +
			"good, with every project, release, file, member, invitation, and API token of it, and the accounts " +
			"that its imported archives made, keeping only its entries of the audit log. Only an owner may: an " +
			"admin is answered with 403 owner_required, and anyone else with a role in it with 403 " +
			"insufficient_role." + notFoundDoc + " So is a workspace whose deletion is pending already." + csrfDoc,
		Tags: []string{"Workspaces"},
	}, func(ctx context.Context, in *deleteWorkspaceInput) (*deletedWorkspaceOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		id, err := ids.Decode(ids.Workspace, in.WorkspaceID)
		if err != nil {
			return nil, err
		}
		d, err := workspaces.Delete(ctx, cur.session.UserID, id, in.Confirm, clientFrom(ctx))
		if err != nil {
			return nil, workspaceDeletionError(err)
		}
		return &deletedWorkspaceOutput{Body: newDeletedWorkspaceBody(d)}, nil
	}, api.SessionOnly())

	api.Register(m, api.OwnAccount, huma.Operation{
		OperationID: "listDeletedWorkspaces",
		Method:      http.MethodGet,
		Path:        "/api/v1/workspaces/deleted",
		Summary:     "List the workspaces that the account may restore",
		Description: "Lists the workspaces whose deletion is pending, and whose grace period has not ended, of " +
			"which the signed-in user is an owner, but those that an instance admin deleted, which only an " +
			"instance admin may restore (PRD FR-ADMIN-03), or, for an instance admin when " +
			"STORYCREEP_INSTANCE_ADMIN_ACCESS is on, every one, but, for either, those that an instance admin " +
			"suspended, whose deletion only the instance-admin area cancels, and those deleted with their only " +
			"member's account, which the account's cancellation alone restores (PRD FR-GDPR-02), in the order " +
			"of their IDs, oldest first: the deletions that the user may cancel (PRD FR-TEN-05). Nothing else of " +
			"these workspaces is found, by any member, until the deletion is cancelled." + sessionAuthDoc,
		Tags: []string{"Workspaces"},
	}, func(ctx context.Context, in *workspacesInput) (*deletedWorkspacesOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		after, err := cursorID(in.Cursor)
		if err != nil {
			return nil, err
		}
		deleted, err := workspaces.Deleted(ctx, cur.session.UserID, after, in.Fetch())
		if err != nil {
			return nil, err
		}
		page, err := api.NewPage(in.PageParams, deleted, func(d workspace.Deletion) idKey {
			return idKey{ID: d.Workspace.ID.String()}
		})
		if err != nil {
			return nil, err
		}
		out := &deletedWorkspacesOutput{Body: api.Page[deletedWorkspaceBody]{
			Items: make([]deletedWorkspaceBody, len(page.Items)), NextCursor: page.NextCursor}}
		for i, d := range page.Items {
			out.Body.Items[i] = newDeletedWorkspaceBody(d)
		}
		return out, nil
	}, api.SessionOnly())

	api.Register(m, api.DeleteWorkspace, huma.Operation{
		OperationID: "restoreWorkspace",
		Method:      http.MethodPost,
		Path:        "/api/v1/workspaces/{workspace_id}/restore",
		Summary:     "Cancel a workspace's deletion",
		Description: "Cancels the pending deletion of a workspace, before its grace period ends, which makes it " +
			"what it was, with everything that it held, and returns it, with the role that the signed-in user acts " +
			"with in it (PRD FR-TEN-05 AC3). Only an owner may, and of a workspace that an instance admin " +
			"deleted, only an instance admin, when STORYCREEP_INSTANCE_ADMIN_ACCESS is on (PRD FR-ADMIN-03). " +
			"A workspace whose deletion is not pending, or whose grace period has ended, one that the " +
			"signed-in user may not restore, one that an instance admin suspended, whose deletion only the " +
			"instance-admin area cancels, as it stays suspended, and one deleted with its only member's " +
			"account, which the account's cancellation alone restores (PRD FR-GDPR-02), is answered with 404 " +
			"not_found, as every route of a workspace whose deletion is pending answers its other members. One " +
			"none of whose owners' accounts is active or suspended, as the deletion of each is pending, which " +
			"their hard deletion would leave without an owner, or without a member, is answered with 409 " +
			"last_owner, as in the instance-admin area; only an instance admin acting as its owner meets it." +
			csrfDoc,
		Tags: []string{"Workspaces"},
	}, func(ctx context.Context, in *restoreWorkspaceInput) (*workspaceOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		id, err := ids.Decode(ids.Workspace, in.WorkspaceID)
		if err != nil {
			return nil, err
		}
		w, r, err := workspaces.Restore(ctx, cur.session.UserID, id, clientFrom(ctx))
		if err != nil {
			return nil, workspaceDeletionError(err)
		}
		return &workspaceOutput{Body: newWorkspaceBody(w, r)}, nil
	}, api.SessionOnly())
}

// workspaceDeletionError returns the error that the API answers err with, an
// error of a workspace's deletion, as workspaceError does: an admin is told
// that only an owner may delete the workspace, and a slug that does not
// confirm it is a problem of the query's confirm.
func workspaceDeletionError(err error) error {
	switch {
	case errors.Is(err, workspace.ErrOwnerRequired):
		return api.NewError(api.CodeOwnerRequired)
	case errors.Is(err, workspace.ErrConfirmation):
		return queryFieldErrors(input.FieldErrors{{Field: "confirm", Message: "is not the workspace's slug"}})
	case errors.Is(err, workspace.ErrNoOwner):
		return &api.Error{Code: api.CodeLastOwner, Message: i18n.Message{Key: i18n.K("error.last_owner.restore")}}
	}
	return workspaceError(err)
}
