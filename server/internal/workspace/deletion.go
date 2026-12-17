package workspace

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/authz"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/notification"
	"github.com/CyberCute-Studio/storycreep/server/internal/role"
)

// The deletion of a workspace (PRD FR-TEN-05, plan note N117). An owner
// deletes it by naming its slug (Delete), which makes its deletion pending:
// every query that finds a workspace for a request reads only an active one,
// so every route of the workspace, of its projects, of its API tokens, and of
// its invitations answers as though it did not exist, for every member, its
// owners too (AC1), and the notification centre shows none of its
// notifications. Its owners find it among the deletions that they may cancel
// (Deleted), and cancel it until its grace period has passed (Restore), which
// makes it what it was, with all that it held (AC3). Then the hard-deletion
// job deletes it for good (Purge, purge.go).

// DefaultDeletionGrace is how long a deleted workspace waits before it is
// deleted for good, unless Options says otherwise.
const DefaultDeletionGrace = 30 * 24 * time.Hour

// ErrConfirmation is returned by Delete and TransferOwnership when the slug
// that is to confirm the deletion, or the transfer, is not the workspace's.
var ErrConfirmation = errors.New("workspace: the slug that confirms the change is not the workspace's")

// Deletion is a workspace whose deletion is pending.
type Deletion struct {
	// Workspace is the workspace, of which only the ID, the name, and the
	// slug are set when Deleted lists it.
	Workspace Workspace
	// DeletedAt is when the deletion was requested, and HardDeleteAfter when
	// its grace period ends, until which its owners may cancel it, and after
	// which the hard-deletion job, which runs every hour, deletes it for good,
	// at its next run, or later, as over several runs for a workspace of many
	// blobs.
	DeletedAt, HardDeleteAfter time.Time
}

// Delete deletes the workspace id, which the user userID asks for, naming its
// slug as confirm, from client: it makes the deletion pending until the
// Service's grace period has passed, and records that in the audit log, in
// one transaction, and returns the deletion. It returns ErrNotFound if the
// workspace does not exist, its deletion is pending already, or the user's
// role in it is none, ErrOwnerRequired for an admin and ErrInsufficientRole
// for the roles below, as only an owner may delete it (§5.6), and then
// ErrConfirmation if confirm is not its slug, and changes nothing then.
func (s *Service) Delete(ctx context.Context, userID, id ids.UUID, confirm string, client audit.Client) (Deletion,
	error) {
	var d Deletion
	err := s.db.InTx(ctx, database.Scope{WorkspaceID: id, UserID: userID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		row, err := q.LockWorkspace(ctx, nullUUID(id))
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("workspace: read the workspace: %w", err)
		}
		member, err := q.LockMembershipRole(ctx, queries.LockMembershipRoleParams{WorkspaceID: nullUUID(id),
			UserID: nullUUID(userID)})
		// Without the lock of the account: a deletion makes no invitation,
		// and the account's own deletion locks the account and then its
		// workspaces, the other way around.
		r, err := s.resolve(ctx, q, userID, queries.MembershipRoleRow(member), err, false)
		if err != nil {
			return err
		}
		if err := authz.Check(r, authz.DeleteWorkspace); err != nil {
			return err
		}
		if confirm != row.Slug {
			return ErrConfirmation
		}
		times, err := q.RequestWorkspaceDeletion(ctx, queries.RequestWorkspaceDeletionParams{
			Grace: database.Interval(s.grace), ID: nullUUID(id)})
		if err != nil {
			return fmt.Errorf("workspace: request the deletion: %w", err)
		}
		d = Deletion{Workspace: s.workspace(row.ID, row.Name, row.Slug, row.Settings, row.CreatedAt, row.UpdatedAt),
			DeletedAt: times.DeletedAt.Time, HardDeleteAfter: times.HardDeleteAfter.Time}
		if err := audit.Record(ctx, tx, audit.Entry{Action: audit.ActionWorkspaceDelete, WorkspaceID: id,
			ActorUserID: userID, SubjectID: id, Result: audit.ResultSuccess, IP: client.IP,
			UserAgent: client.UserAgent, Metadata: map[string]any{
				"hard_delete_after": d.HardDeleteAfter.UTC().Format(time.RFC3339Nano)}}); err != nil {
			return err
		}
		// The centre shows none of the workspace's notifications now.
		return notification.WorkspaceChanged(ctx, tx, id)
	})
	if err != nil {
		return Deletion{}, err
	}
	return d, nil
}

// Restore cancels the pending deletion of the workspace id, which the user
// userID asks for, from client, and records that in the audit log, in one
// transaction, and returns the workspace, as it was before its deletion, and
// the user's role in it (FR-TEN-05 AC3). It returns ErrNotFound if the
// workspace does not exist, its deletion is not pending, its grace period
// has passed, or the user is not one of its owners, as every route of the
// workspace answers its other members while its deletion is pending (AC1),
// or an instance admin deleted it, and the user is not an instance admin whom
// the policy lets act as its owner (FR-ADMIN-03), or an instance admin
// suspended it, as every route of a suspended workspace answers its owners,
// and an instance admin acting as its owner, too, which would find it no
// more once restored, as it stays suspended: an instance admin cancels such
// a deletion in the instance-admin area (AdminRestore). It returns
// ErrNotFound as well if the workspace was deleted with its only member's
// account, whose cancellation alone restores it, as the account's hard
// deletion would otherwise leave it without a member (FR-GDPR-02), and
// ErrNoOwner if each of its owners' accounts' deletion is pending, as
// AdminRestore does, which only an instance admin acting as its owner meets,
// as the account of any other owner who asks is active; and changes nothing
// then.
func (s *Service) Restore(ctx context.Context, userID, id ids.UUID, client audit.Client) (Workspace, role.Role,
	error) {
	var w Workspace
	var r role.Role
	err := s.db.InTx(ctx, database.Scope{WorkspaceID: id, UserID: userID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		row, err := q.LockDeletedWorkspace(ctx, nullUUID(id))
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("workspace: read the workspace: %w", err)
		}
		member, err := q.LockMembershipRole(ctx, queries.LockMembershipRoleParams{WorkspaceID: nullUUID(id),
			UserID: nullUUID(userID)})
		// Without the lock of the account, as Delete.
		var admin bool
		if r, admin, err = s.resolveRole(ctx, q, userID, queries.MembershipRoleRow(member), err, false); err != nil {
			return err
		}
		if !authz.Allows(r, authz.DeleteWorkspace) || row.WithAccount || row.SuspendedAt.Valid {
			// One deleted with its only member's account is the account's:
			// an instance admin whom the policy lets act as its owner
			// restores the account instead, as in the instance-admin area
			// (AdminRestore). One that an instance admin suspended stays
			// suspended once restored, which no route of it then finds, so
			// its deletion is the instance-admin area's alone to cancel.
			return ErrNotFound
		}
		// The requirement of two-factor authentication holds back only one
		// who could cancel the deletion otherwise, so that it tells no one
		// else that the workspace still exists (FR-AUTH-06 AC3).
		if err := authz.RequireTwoFactor(member.TwoFactorMissing, admin); err != nil {
			return err
		}
		if row.DeletedByInstanceAdmin {
			// Only an instance admin cancels an instance admin's deletion
			// (FR-ADMIN-03): one whom the policy lets act as an owner here,
			// or one in the instance-admin area (AdminRestore).
			if !s.policy.InstanceAdminAccess {
				return ErrNotFound
			}
			switch err := checkInstanceAdmin(ctx, q, userID); {
			case errors.Is(err, ErrNotInstanceAdmin):
				return ErrNotFound
			case err != nil:
				return err
			}
		}
		// A workspace none of whose owners keeps their account, as when its
		// sole owner deleted it and then their account, would be left
		// without an owner, or a member, once those accounts are deleted
		// (FR-GDPR-02), as in the instance-admin area (AdminRestore). The
		// deletion of an owner's account locks the workspace, as
		// LockDeletedWorkspace has, before it reads the owners, so one that
		// commits after this read finds the workspace restored.
		switch owned, err := q.WorkspaceKeepsOwner(ctx, nullUUID(id)); {
		case err != nil:
			return fmt.Errorf("workspace: read the workspace's owners: %w", err)
		case !owned:
			return ErrNoOwner
		}
		if err := q.RestoreWorkspace(ctx, nullUUID(id)); err != nil {
			return fmt.Errorf("workspace: cancel the deletion: %w", err)
		}
		w = s.workspace(row.ID, row.Name, row.Slug, row.Settings, row.CreatedAt, row.UpdatedAt)
		if err := audit.Record(ctx, tx, audit.Entry{Action: audit.ActionWorkspaceRestore, WorkspaceID: id,
			ActorUserID: userID, SubjectID: id, Result: audit.ResultSuccess, IP: client.IP,
			UserAgent: client.UserAgent}); err != nil {
			return err
		}
		// The centre shows the workspace's notifications again.
		return notification.WorkspaceChanged(ctx, tx, id)
	})
	if err != nil {
		return Workspace{}, "", err
	}
	return w, r, nil
}

// Deleted returns at most limit of the workspaces whose deletion is pending,
// and whose grace period has not passed, that the user userID may cancel the
// deletion of: those of which they are an owner, but those that an instance
// admin deleted (Restore), or, for an instance admin whom the policy lets act
// as the owner of every workspace (§5.5), every one, whether or not they are
// a member, as they may delete and restore any, but, for either, those that
// an instance admin suspended, whose deletion only the instance-admin area
// cancels, and those deleted with their only member's account, which the
// account's cancellation alone restores (Restore), in the order of their
// IDs: the first, if after is zero, or else those after the workspace after.
// An account that is no longer active has none.
func (s *Service) Deleted(ctx context.Context, userID, after ids.UUID, limit int) ([]Deletion, error) {
	var out []Deletion
	err := s.db.InTx(ctx, database.Scope{UserID: userID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		admin := false
		if s.policy.InstanceAdminAccess {
			var err error
			admin, err = q.InstanceAdmin(ctx, nullUUID(userID))
			switch {
			case errors.Is(err, pgx.ErrNoRows):
				// The account is no longer active.
				return nil
			case err != nil:
				return fmt.Errorf("workspace: read the account: %w", err)
			}
		}
		rows, err := q.UserDeletedWorkspaces(ctx, queries.UserDeletedWorkspacesParams{UserID: nullUUID(userID),
			ActsAsOwner: s.policy.Workspace(admin, role.Guest) == role.Owner, After: nullUUID(after),
			MaxRows: int32(min(limit, 1<<20))})
		if err != nil {
			return fmt.Errorf("workspace: list the deleted workspaces: %w", err)
		}
		for _, r := range rows {
			out = append(out, Deletion{Workspace: Workspace{ID: r.ID.Bytes, Name: r.Name, Slug: r.Slug},
				DeletedAt: r.DeletedAt.Time, HardDeleteAfter: r.HardDeleteAfter.Time})
		}
		return nil
	})
	return out, err
}
