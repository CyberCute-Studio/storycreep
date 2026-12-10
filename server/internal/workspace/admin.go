package workspace

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/notification"
)

// The instance admin's workspaces (PRD FR-ADMIN-03, plan note N121): the
// list of the instance's workspaces, and their suspension, deletion, and
// restoration, by an instance admin, who need not be a member of them.
//
// A suspended workspace is one that an instance admin suspended, until one
// lifts the suspension: every query that finds a workspace for a request
// reads only an active one, so every route of the workspace, of its projects,
// of its API tokens, and of its invitations answers every member as though
// it did not exist, as while its deletion is pending, and the notification
// centre shows none of its notifications, nor do its owners list or cancel a
// pending deletion of it (Deleted, Restore). Its rows stay as they are, and
// its retention still applies (package retention). An instance admin's
// deletion of a workspace is the deletion of an owner (Delete), whose grace
// period only an instance admin may cancel, so that the owners of a workspace
// that an admin deleted, or suspended, cannot undo it; a workspace suspended
// when its deletion is cancelled is suspended again. A workspace deleted with
// its only member's account is the account's: an instance admin neither
// deletes nor restores it, but the account, which it goes and comes back
// with.

// The statuses of a workspace.
const (
	statusActive    = "active"
	statusSuspended = "suspended"
)

var (
	// ErrNotInstanceAdmin is returned by the instance admin's functions for
	// a user who is not an instance admin, or whose account is not active.
	ErrNotInstanceAdmin = errors.New("workspace: the user is not an instance admin")
	// ErrDeletedWithAccount is returned by AdminRestore and AdminDelete for
	// a workspace that was deleted with the account of its only member, whose
	// cancellation restores it, and which the account's hard deletion would
	// otherwise leave without a member (FR-GDPR-02): an instance admin
	// deletes, or restores, the account instead.
	ErrDeletedWithAccount = errors.New("workspace: the workspace was deleted with its only member's account")
	// ErrNoOwner is returned by AdminRestore for a workspace that has no
	// owner whose account is active or suspended, as each owner's account's
	// deletion is pending, which the accounts' hard deletion would leave
	// without an owner, or without a member (FR-GDPR-02 AC4): an instance
	// admin cancels an owner's account deletion first.
	ErrNoOwner = errors.New("workspace: no owner of the workspace keeps their account")
)

// AdminWorkspace is a workspace as the instance admin screens show it.
type AdminWorkspace struct {
	ID        ids.UUID
	Name      string
	Slug      string
	CreatedAt time.Time
	// Status is active, suspended, or pending_deletion.
	Status string
	// PlanKey is the key of the workspace's plan (FR-ENT-01).
	PlanKey string
	// SuspendedAt is when an instance admin suspended the workspace, which
	// stays suspended until one lifts the suspension, or zero if it is not
	// suspended, as one whose deletion is pending may be, to be suspended
	// again once the deletion is cancelled.
	SuspendedAt time.Time
	// DeletedAt and HardDeleteAfter are when its deletion was requested and
	// when its grace period ends, or zero if it is not pending.
	DeletedAt, HardDeleteAfter time.Time
	// ByInstanceAdmin says that an instance admin deleted it, which only an
	// instance admin may cancel, and WithAccount that it was deleted with
	// the account of its only member, which the account's cancellation
	// restores.
	ByInstanceAdmin, WithAccount bool
}

// AdminFilter narrows AdminList.
type AdminFilter struct {
	// Query, if not empty, keeps the workspaces whose name or slug holds it,
	// in any case.
	Query string
	// Status, if not empty, keeps the workspaces of that status.
	Status string
}

// AdminList returns at most limit of the instance's workspaces that f keeps,
// whatever their status, in the order of their IDs: the first, if after is
// zero, or else those after the workspace after. It returns
// ErrNotInstanceAdmin unless the user adminID is an instance admin.
func (s *Service) AdminList(ctx context.Context, adminID ids.UUID, f AdminFilter, after ids.UUID, limit int) (
	[]AdminWorkspace, error) {
	var out []AdminWorkspace
	err := s.db.InTx(ctx, database.Scope{UserID: adminID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		if err := checkInstanceAdmin(ctx, q, adminID); err != nil {
			return err
		}
		rows, err := q.AdminWorkspaces(ctx, queries.AdminWorkspacesParams{Query: f.Query, Status: f.Status,
			After: nullUUID(after), MaxRows: int32(min(limit, 1<<20))})
		if err != nil {
			return fmt.Errorf("workspace: list the workspaces: %w", err)
		}
		out = make([]AdminWorkspace, len(rows))
		for i, r := range rows {
			out[i] = adminWorkspace(queries.LockAdminWorkspaceRow(r))
		}
		return nil
	})
	return out, err
}

// AdminSuspend suspends the workspace id, which the instance admin adminID
// asks for, from client, records that in its audit log, and returns it. A
// workspace whose deletion is pending is suspended once the deletion is
// cancelled, and one that is suspended already is left as it is, which
// records nothing. It returns ErrNotInstanceAdmin unless adminID is an
// instance admin, and ErrNotFound if the workspace does not exist, or its
// deletion's grace period has passed (adminChange), and changes nothing
// then.
func (s *Service) AdminSuspend(ctx context.Context, adminID, id ids.UUID, client audit.Client) (AdminWorkspace,
	error) {
	return s.adminChange(ctx, adminID, id, func(ctx context.Context, tx pgx.Tx, w AdminWorkspace) (bool, error) {
		if !w.SuspendedAt.IsZero() {
			return false, nil
		}
		if err := queries.New(tx).SuspendWorkspace(ctx, nullUUID(id)); err != nil {
			return false, fmt.Errorf("workspace: suspend the workspace: %w", err)
		}
		return true, audit.Record(ctx, tx, audit.Entry{Action: audit.ActionWorkspaceSuspend, WorkspaceID: id,
			ActorUserID: adminID, SubjectID: id, Result: audit.ResultSuccess, IP: client.IP,
			UserAgent: client.UserAgent})
	})
}

// AdminUnsuspend lifts the suspension of the workspace id, which the instance
// admin adminID asks for, from client, records that in its audit log, and
// returns it, as AdminSuspend does: a workspace whose deletion is pending is
// active once the deletion is cancelled, and one that is not suspended is
// left as it is, which records nothing.
func (s *Service) AdminUnsuspend(ctx context.Context, adminID, id ids.UUID, client audit.Client) (AdminWorkspace,
	error) {
	return s.adminChange(ctx, adminID, id, func(ctx context.Context, tx pgx.Tx, w AdminWorkspace) (bool, error) {
		if w.SuspendedAt.IsZero() {
			return false, nil
		}
		if err := queries.New(tx).UnsuspendWorkspace(ctx, nullUUID(id)); err != nil {
			return false, fmt.Errorf("workspace: lift the suspension: %w", err)
		}
		return true, audit.Record(ctx, tx, audit.Entry{Action: audit.ActionWorkspaceUnsuspend, WorkspaceID: id,
			ActorUserID: adminID, SubjectID: id, Result: audit.ResultSuccess, IP: client.IP,
			UserAgent: client.UserAgent})
	})
}

// AdminDelete deletes the workspace id, which the instance admin adminID asks
// for, from client, as an owner's Delete does, but that only an instance
// admin may cancel (AdminRestore), records that in its audit log, and returns
// it. A workspace whose deletion is pending already, whose grace period has
// not passed, keeps its times, and becomes the admins' alone to cancel; one
// that an instance admin deleted already is left as it is, which records
// nothing. It returns ErrNotInstanceAdmin unless adminID is an instance
// admin, ErrNotFound if the workspace does not exist, or its deletion's
// grace period has passed, and ErrDeletedWithAccount if it was deleted with
// its only member's account, whose cancellation would restore it, and changes
// nothing then.
func (s *Service) AdminDelete(ctx context.Context, adminID, id ids.UUID, client audit.Client) (AdminWorkspace,
	error) {
	return s.adminChange(ctx, adminID, id, func(ctx context.Context, tx pgx.Tx, w AdminWorkspace) (bool, error) {
		switch {
		case w.WithAccount:
			return false, ErrDeletedWithAccount
		case w.ByInstanceAdmin:
			return false, nil
		}
		times, err := queries.New(tx).AdminDeleteWorkspace(ctx, queries.AdminDeleteWorkspaceParams{
			Grace: database.Interval(s.grace), ID: nullUUID(id)})
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return false, ErrNotFound
		case err != nil:
			return false, fmt.Errorf("workspace: request the deletion: %w", err)
		}
		return true, audit.Record(ctx, tx, audit.Entry{Action: audit.ActionWorkspaceDelete, WorkspaceID: id,
			ActorUserID: adminID, SubjectID: id, Result: audit.ResultSuccess, IP: client.IP,
			UserAgent: client.UserAgent, Metadata: map[string]any{
				"hard_delete_after": times.HardDeleteAfter.Time.UTC().Format(time.RFC3339Nano),
				"by_instance_admin": true}})
	})
}

// AdminRestore cancels the pending deletion of the workspace id, whoever
// asked for it, which the instance admin adminID asks for, from client,
// before its grace period has passed, as an owner's Restore does, records
// that in its audit log, and returns it, active again, or suspended, if it
// was suspended. It returns ErrNotInstanceAdmin unless adminID is an instance
// admin, ErrNotFound if the workspace does not exist, its deletion is not
// pending, or its grace period has passed, ErrDeletedWithAccount if it was
// deleted with its only member's account, and ErrNoOwner if each of its
// owners' accounts' deletion is pending, as when a sole owner deleted the
// workspace and then their account, and changes nothing then.
func (s *Service) AdminRestore(ctx context.Context, adminID, id ids.UUID, client audit.Client) (AdminWorkspace,
	error) {
	return s.adminChange(ctx, adminID, id, func(ctx context.Context, tx pgx.Tx, w AdminWorkspace) (bool, error) {
		q := queries.New(tx)
		_, err := q.LockDeletedWorkspace(ctx, nullUUID(id))
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return false, ErrNotFound
		case err != nil:
			return false, fmt.Errorf("workspace: read the workspace: %w", err)
		case w.WithAccount:
			return false, ErrDeletedWithAccount
		}
		// The deletion of an owner's account locks the workspace before it
		// reads the owners, so one that commits after this read finds the
		// workspace restored, which holds the account back as an active one
		// does (DeleteWithAccount).
		switch owned, err := q.WorkspaceKeepsOwner(ctx, nullUUID(id)); {
		case err != nil:
			return false, fmt.Errorf("workspace: read the workspace's owners: %w", err)
		case !owned:
			return false, ErrNoOwner
		}
		if err := q.RestoreWorkspace(ctx, nullUUID(id)); err != nil {
			return false, fmt.Errorf("workspace: cancel the deletion: %w", err)
		}
		return true, audit.Record(ctx, tx, audit.Entry{Action: audit.ActionWorkspaceRestore, WorkspaceID: id,
			ActorUserID: adminID, SubjectID: id, Result: audit.ResultSuccess, IP: client.IP,
			UserAgent: client.UserAgent, Metadata: map[string]any{"by_instance_admin": true}})
	})
}

// adminChange runs change, in a transaction of the workspace id, once it has
// checked that the user adminID is an instance admin and locked the
// workspace's row, as every change of its owners and its settings does
// first, and returns the workspace as the transaction leaves it. change
// reports whether it changed the workspace's status, which the notification
// centre then reads again. It returns ErrNotFound, without waiting, for a
// workspace whose deletion's grace period has passed, whose hard deletion
// may hold its row for minutes (queries.LockAdminWorkspace), as for one that
// does not exist. It reads the admin without locking their row, unlike
// account.Service's admin changes: those lock it so that two admins who
// suspend each other cannot leave the instance without one, which a change
// of a workspace, which writes no account's row, cannot do; one that commits
// beside its admin's suspension is as if it had committed first.
func (s *Service) adminChange(ctx context.Context, adminID, id ids.UUID,
	change func(ctx context.Context, tx pgx.Tx, w AdminWorkspace) (bool, error)) (AdminWorkspace, error) {
	var w AdminWorkspace
	err := s.db.InTx(ctx, database.Scope{WorkspaceID: id, UserID: adminID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		if err := checkInstanceAdmin(ctx, q, adminID); err != nil {
			return err
		}
		row, err := q.LockAdminWorkspace(ctx, nullUUID(id))
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return ErrNotFound
		case err != nil:
			return fmt.Errorf("workspace: read the workspace: %w", err)
		}
		changed, err := change(ctx, tx, adminWorkspace(row))
		if err != nil || !changed {
			w = adminWorkspace(row)
			return err
		}
		// Read again without LockAdminWorkspace's clock, which a grace period
		// that passed since the lock would find no row by.
		after, err := q.AdminWorkspace(ctx, nullUUID(id))
		if err != nil {
			return fmt.Errorf("workspace: read the workspace: %w", err)
		}
		w = adminWorkspace(queries.LockAdminWorkspaceRow(after))
		// The centre shows the workspace's notifications only while it is
		// active.
		return notification.WorkspaceChanged(ctx, tx, id)
	})
	if err != nil {
		return AdminWorkspace{}, err
	}
	return w, nil
}

// checkInstanceAdmin returns ErrNotInstanceAdmin unless the user userID is
// an active instance admin.
func checkInstanceAdmin(ctx context.Context, q *queries.Queries, userID ids.UUID) error {
	admin, err := q.InstanceAdmin(ctx, nullUUID(userID))
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return ErrNotInstanceAdmin
	case err != nil:
		return fmt.Errorf("workspace: read whether the user is an instance admin: %w", err)
	case !admin:
		return ErrNotInstanceAdmin
	}
	return nil
}

// adminWorkspace returns the workspace of a row of LockAdminWorkspace.
func adminWorkspace(r queries.LockAdminWorkspaceRow) AdminWorkspace {
	return AdminWorkspace{ID: r.ID.Bytes, Name: r.Name, Slug: r.Slug, CreatedAt: r.CreatedAt.Time,
		Status: r.Status, PlanKey: r.PlanKey, SuspendedAt: timeOf(r.SuspendedAt), DeletedAt: timeOf(r.DeletedAt),
		HardDeleteAfter: timeOf(r.HardDeleteAfter), ByInstanceAdmin: r.DeletedByInstanceAdmin,
		WithAccount: r.WithAccount}
}

// timeOf returns the time of a column, zero if it is null.
func timeOf(t pgtype.Timestamptz) time.Time {
	if !t.Valid {
		return time.Time{}
	}
	return t.Time
}
