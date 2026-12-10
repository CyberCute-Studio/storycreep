package workspace

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/notification"
	"github.com/CyberCute-Studio/storycreep/server/internal/role"
)

// The workspaces of an account whose deletion its user asks for (PRD
// FR-GDPR-02, plan note N118), which package account deletes in one
// transaction with what these functions do. An account may not leave a
// workspace that has other members without an owner whose account is active,
// so the deletion of a sole owner's account is refused while such a workspace
// is not itself being deleted (SoleOwnerError); the user first makes another
// member an owner, or deletes the workspace. A workspace whose only member
// the account is would be left to no one, so it is deleted with the account,
// until the account's grace period ends, and the account's cancellation
// cancels its deletion too. Each workspace of which the account is a member is
// read and changed in a transaction of its own workspace, to which the
// account's moves (database.Rescope), once the transaction holds the lock of
// the workspace that every change of its owners takes first (LockWorkspace),
// and that adding a member waits for (queries.ShareWorkspace), so that the
// account's role, which it reads after, and the owners and the members that
// it counts, stay as it read them until the account's deletion commits.

// SoleOwnerError is returned by DeleteWithAccount when the account is the
// only owner whose account is active of workspaces that have other members,
// which are not being deleted themselves: deleting it would leave them
// without an owner (FR-GDPR-02 AC4). It names the workspaces, in the order of
// their IDs, each with its ID, name, and slug alone.
type SoleOwnerError struct {
	Workspaces []Workspace
	// Suspended are the IDs of those of Workspaces that an instance admin
	// suspended (FR-ADMIN-03), which count as active ones, but which their
	// owners can neither hand over nor delete until an instance admin lifts
	// the suspension, in the order of their IDs.
	Suspended []ids.UUID
}

func (e *SoleOwnerError) Error() string {
	slugs := make([]string, len(e.Workspaces))
	for i, w := range e.Workspaces {
		slugs[i] = w.Slug
	}
	return "workspace: the account is the sole owner of workspaces with other members: " + strings.Join(slugs, ", ")
}

// DeleteWithAccount does, in tx, a transaction of the user userID's own,
// which holds the lock of the account's row and makes its deletion pending
// until hardDeleteAfter, what that deletion does to the workspaces of which
// the user is an owner, as client asks, having locked each workspace of which
// the user is a member before it reads the user's role in it: it returns a
// *SoleOwnerError, having changed nothing that the transaction's rollback does
// not undo, if any is active, has other members, and has no other owner whose
// account is active, and otherwise makes the deletion of each active or
// suspended one of which the user is the only member pending until
// hardDeleteAfter, with the account's, records that in each workspace's audit
// log, by actorID, the user, or the instance admin who deletes the account
// (FR-ADMIN-03), and returns them,
// each with its ID, name, and slug alone, in the order of their IDs. It leaves
// tx scoped to the user alone, as it found it.
func DeleteWithAccount(ctx context.Context, tx pgx.Tx, userID, actorID ids.UUID, hardDeleteAfter time.Time,
	client audit.Client) ([]Workspace, error) {
	q := queries.New(tx)
	list, err := q.AccountWorkspaces(ctx, nullUUID(userID))
	if err != nil {
		return nil, fmt.Errorf("workspace: list the account's workspaces: %w", err)
	}
	var blocked, deleted []Workspace
	var suspended []ids.UUID
	for _, wid := range list {
		id := ids.UUID(wid.Bytes)
		if err := database.Rescope(ctx, tx, database.Scope{WorkspaceID: id, UserID: userID}); err != nil {
			return nil, err
		}
		row, err := q.LockOwnedWorkspace(ctx, nullUUID(id))
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			continue
		case err != nil:
			return nil, fmt.Errorf("workspace: read the workspace: %w", err)
		case row.Status != statusActive && row.Status != statusSuspended:
			// Its deletion is pending: it is being deleted already, as
			// FR-GDPR-02 lets a sole owner do instead of handing it over. A
			// suspended one is the account's as an active one is, which an
			// instance admin may make active again (FR-ADMIN-03).
			continue
		}
		own, err := q.WorkspaceOwnership(ctx, queries.WorkspaceOwnershipParams{WorkspaceID: nullUUID(id),
			UserID: nullUUID(userID)})
		if err != nil {
			return nil, fmt.Errorf("workspace: count the workspace's owners: %w", err)
		}
		w := Workspace{ID: id, Name: row.Name, Slug: row.Slug}
		switch {
		case own.Role != string(role.Owner), own.OtherOwners > 0:
		case own.OtherMembers > 0:
			blocked = append(blocked, w)
			if row.Status == statusSuspended {
				suspended = append(suspended, id)
			}
		case len(blocked) == 0:
			if err := deleteWithAccount(ctx, tx, userID, actorID, id, hardDeleteAfter, client); err != nil {
				return nil, err
			}
			deleted = append(deleted, w)
		}
	}
	if err := database.Rescope(ctx, tx, database.Scope{UserID: userID}); err != nil {
		return nil, err
	}
	if len(blocked) > 0 {
		return nil, &SoleOwnerError{Workspaces: blocked, Suspended: suspended}
	}
	return deleted, nil
}

// deleteWithAccount makes the deletion of the workspace id, of which the
// user userID is the only member, pending with that of their account, in tx,
// a transaction of the workspace that holds its lock, and records that in its
// audit log, by actorID, as Delete does, and as an instance admin's deletion
// (by_instance_admin) where actorID is not the user, as AdminDelete does.
func deleteWithAccount(ctx context.Context, tx pgx.Tx, userID, actorID, id ids.UUID, hardDeleteAfter time.Time,
	client audit.Client) error {
	after, err := queries.New(tx).DeleteWorkspaceWithAccount(ctx, queries.DeleteWorkspaceWithAccountParams{
		HardDeleteAfter: pgtype.Timestamptz{Time: hardDeleteAfter, Valid: true}, UserID: nullUUID(userID),
		ID: nullUUID(id)})
	if err != nil {
		return fmt.Errorf("workspace: request the deletion: %w", err)
	}
	if err := audit.Record(ctx, tx, audit.Entry{Action: audit.ActionWorkspaceDelete, WorkspaceID: id,
		ActorUserID: actorID, SubjectID: id, Result: audit.ResultSuccess, IP: client.IP,
		UserAgent: client.UserAgent, Metadata: withAccountMetadata(userID, actorID, map[string]any{
			"hard_delete_after": after.Time.UTC().Format(time.RFC3339Nano)})}); err != nil {
		return err
	}
	// The centre shows none of the workspace's notifications now.
	return notification.WorkspaceChanged(ctx, tx, id)
}

// RestoreWithAccount cancels, in tx, a transaction of the user userID's own,
// which holds the lock of the account's row and cancels its deletion, the
// deletion of each workspace that was deleted with the account
// (DeleteWithAccount), which nothing else restores, as client asks,
// records that in each workspace's audit log, by actorID, the user, or the
// instance admin who restores the account (FR-ADMIN-03), as Restore does, or
// AdminRestore, and returns
// them, each with its ID, name, and slug alone, in the order of their IDs. Its
// grace period is the account's, which the cancellation checks, and the
// hard-deletion job takes none of them while the account's deletion is
// pending (queries.TakeWorkspaceDeletion). It leaves tx scoped to the user
// alone, as it found it.
func RestoreWithAccount(ctx context.Context, tx pgx.Tx, userID, actorID ids.UUID, client audit.Client) (
	[]Workspace, error) {
	q := queries.New(tx)
	list, err := q.WorkspacesDeletedWithAccount(ctx, nullUUID(userID))
	if err != nil {
		return nil, fmt.Errorf("workspace: list the workspaces deleted with the account: %w", err)
	}
	var restored []Workspace
	for _, wid := range list {
		id := ids.UUID(wid.Bytes)
		if err := database.Rescope(ctx, tx, database.Scope{WorkspaceID: id, UserID: userID}); err != nil {
			return nil, err
		}
		row, err := q.LockWorkspaceDeletedWithAccount(ctx, queries.LockWorkspaceDeletedWithAccountParams{
			ID: nullUUID(id), UserID: nullUUID(userID)})
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			// It is no longer pending with the account, which nothing but
			// this cancellation, which holds the account's row, restores.
			continue
		case err != nil:
			return nil, fmt.Errorf("workspace: read the workspace: %w", err)
		}
		if err := q.RestoreWorkspace(ctx, nullUUID(id)); err != nil {
			return nil, fmt.Errorf("workspace: cancel the deletion: %w", err)
		}
		if err := audit.Record(ctx, tx, audit.Entry{Action: audit.ActionWorkspaceRestore, WorkspaceID: id,
			ActorUserID: actorID, SubjectID: id, Result: audit.ResultSuccess, IP: client.IP,
			UserAgent: client.UserAgent, Metadata: withAccountMetadata(userID, actorID,
				map[string]any{})}); err != nil {
			return nil, err
		}
		// The centre shows the workspace's notifications again.
		if err := notification.WorkspaceChanged(ctx, tx, id); err != nil {
			return nil, err
		}
		restored = append(restored, Workspace{ID: id, Name: row.Name, Slug: row.Slug})
	}
	if err := database.Rescope(ctx, tx, database.Scope{UserID: userID}); err != nil {
		return nil, err
	}
	return restored, nil
}

// withAccountMetadata returns m, the metadata of the audit log's entry of a
// workspace's deletion, or its cancellation, with the account of its only
// member, the user userID, by actorID: with_account, and by_instance_admin
// where actorID is an instance admin who deletes, or restores, the account
// (FR-ADMIN-03), as an instance admin's deletion of the workspace records.
func withAccountMetadata(userID, actorID ids.UUID, m map[string]any) map[string]any {
	m["with_account"] = true
	if actorID != userID {
		m["by_instance_admin"] = true
	}
	return m
}
