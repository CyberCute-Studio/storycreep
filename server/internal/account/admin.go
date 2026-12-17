package account

import (
	"bytes"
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
	"github.com/CyberCute-Studio/storycreep/server/internal/workspace"
)

// The instance admin's accounts (PRD FR-ADMIN-03, plan note N121): the list
// of the instance's accounts, and their suspension, deletion, and
// restoration, by an instance admin.
//
// A suspended account is one that an instance admin suspended, until one
// lifts the suspension: every sign-in, session, and API token of it is
// refused, as each reads an account whose status is active, and the
// suspension revokes its sessions, so that its user signs in again once it is
// lifted. An instance admin's deletion of an account is the user's own
// (RequestDeletion) without the password, the link, or its email, so that only
// an instance admin cancels it, until its grace period ends (AdminRestore):
// the same refusal of a sole owner (workspace.SoleOwnerError), the same
// workspaces deleted with it, and the same hard deletion once the grace
// period has passed. An admin's deletion of an account whose user's own
// deletion is pending makes it the admins' alone to cancel, so that the link
// of the user's deletion no longer cancels it (CancelDeletion). An account
// suspended when its deletion is cancelled is suspended again. No admin acts
// so on their own account, which would lock them out of the area that would
// undo it.

// revokedBySuspension is the reason of a session that an instance admin's
// suspension of its account revoked.
const revokedBySuspension = "account_suspended"

// ErrOwnAccount is returned by AdminSuspend and AdminDelete for an instance
// admin's own account.
var ErrOwnAccount = errors.New("account: an instance admin cannot suspend or delete their own account")

// AdminUser is an account as the instance admin screens show it.
type AdminUser struct {
	ID          ids.UUID
	Email       string
	DisplayName string
	// Status is active, suspended, or pending_deletion.
	Status        string
	InstanceAdmin bool
	EmailVerified bool
	// TwoFactor is whether the account has two-factor authentication (PRD
	// FR-AUTH-06), which an admin may turn off for a user who lost both their
	// authenticator and their recovery codes (AdminResetTwoFactor).
	TwoFactor bool
	CreatedAt time.Time
	// LastSeenAt is when the latest used of the sessions that the server
	// still keeps of the account was last used, or zero if it keeps none:
	// signing out deletes a session, and the session cleanup one that has
	// ended, so zero says that the account holds no session, not that it was
	// never used.
	LastSeenAt time.Time
	// SuspendedAt is when an instance admin suspended the account, which
	// stays suspended until one lifts the suspension, or zero if it is not
	// suspended, as one whose deletion is pending may be, to be suspended
	// again once the deletion is cancelled.
	SuspendedAt time.Time
	// DeletedAt and HardDeleteAfter are when its deletion was requested and
	// when its grace period ends, or zero if it is not pending.
	DeletedAt, HardDeleteAfter time.Time
}

// AdminFilter narrows AdminList.
type AdminFilter struct {
	// Query, if not empty, keeps the accounts whose email address or
	// display name holds it, in any case.
	Query string
	// Status, if not empty, keeps the accounts of that status.
	Status string
}

// AdminDeletion is an account that an instance admin deleted, or restored.
type AdminDeletion struct {
	User AdminUser
	// Workspaces are the workspaces whose only member the user was that the
	// change deleted with the account, or restored with it, each with its
	// ID, name, and slug alone, in the order of their IDs: none of a
	// deletion that was pending already, whose workspaces went with it then.
	Workspaces []workspace.Workspace
}

// AdminList returns at most limit of the instance's accounts that f keeps,
// but the tombstones of the hard deletion and the accounts of imported
// identities, in the order of their IDs: the first, if after is zero, or
// else those after the account after. It returns ErrNotInstanceAdmin unless
// the user adminID is an instance admin.
func (s *Service) AdminList(ctx context.Context, adminID ids.UUID, f AdminFilter, after ids.UUID, limit int) (
	[]AdminUser, error) {
	var out []AdminUser
	err := s.db.InTx(ctx, database.Scope{UserID: adminID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		if err := checkInstanceAdmin(ctx, q, adminID); err != nil {
			return err
		}
		rows, err := q.AdminUsers(ctx, queries.AdminUsersParams{Query: f.Query, Status: f.Status,
			After: nullUUID(after), MaxRows: int32(min(limit, 1<<20))})
		if err != nil {
			return fmt.Errorf("account: list the accounts: %w", err)
		}
		out = make([]AdminUser, len(rows))
		for i, r := range rows {
			out[i] = adminUser(queries.AdminUserRow(r))
		}
		return nil
	})
	return out, err
}

// AdminSuspend suspends the account userID, which the instance admin adminID
// asks for, from client: it revokes every session of the account, and
// records that in the audit log, in one transaction, and returns the account.
// An account whose deletion is pending is suspended once the deletion is
// cancelled, and one that is suspended already is left as it is, which
// records nothing. It returns ErrNotInstanceAdmin unless adminID is an
// instance admin, ErrOwnAccount for adminID's own account, and ErrNoAccount
// if the account does not exist, is a tombstone or an imported identity's, or
// its deletion's grace period has passed, and changes nothing then.
func (s *Service) AdminSuspend(ctx context.Context, adminID, userID ids.UUID, client Client) (AdminUser, error) {
	if adminID == userID {
		return AdminUser{}, ErrOwnAccount
	}
	return s.adminChange(ctx, adminID, userID, func(ctx context.Context, tx pgx.Tx,
		row queries.LockAdminUserRow) error {
		if row.SuspendedAt.Valid {
			return nil
		}
		q := queries.New(tx)
		if err := q.SuspendUser(ctx, nullUUID(userID)); err != nil {
			return fmt.Errorf("account: suspend the account: %w", err)
		}
		if err := s.revokeAll(ctx, tx, adminID, userID, revokedBySuspension, client); err != nil {
			return err
		}
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionAccountSuspend, ActorUserID: adminID,
			SubjectID: userID, Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent})
	})
}

// AdminUnsuspend lifts the suspension of the account userID, which the
// instance admin adminID asks for, from client, records that in the audit
// log, and returns the account, as AdminSuspend does: an account whose
// deletion is pending is active once the deletion is cancelled, and one that
// is not suspended is left as it is, which records nothing.
func (s *Service) AdminUnsuspend(ctx context.Context, adminID, userID ids.UUID, client Client) (AdminUser, error) {
	return s.adminChange(ctx, adminID, userID, func(ctx context.Context, tx pgx.Tx,
		row queries.LockAdminUserRow) error {
		if !row.SuspendedAt.Valid {
			return nil
		}
		if err := queries.New(tx).UnsuspendUser(ctx, nullUUID(userID)); err != nil {
			return fmt.Errorf("account: lift the suspension: %w", err)
		}
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionAccountUnsuspend, ActorUserID: adminID,
			SubjectID: userID, Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent})
	})
}

// AdminDelete deletes the account userID, which the instance admin adminID
// asks for, from client, as its user's RequestDeletion does, but without the
// account's password, and without a link that cancels it, which only an
// instance admin may (AdminRestore): it makes the deletion pending until
// DeletionGrace has passed, revokes every session of the account, deletes
// with it each active or suspended workspace of which the user is the only
// member, and records all of that in the audit log, in one transaction, and
// returns the account and those workspaces. An account whose user's own
// deletion is pending, whose grace period has not passed, keeps its times and
// the workspaces deleted with it, and becomes the admins' alone to cancel, so
// that the link of its user's deletion no longer cancels it, which the audit
// log records; one that an instance admin deleted already is left as it is,
// which records nothing. It returns ErrNotInstanceAdmin unless adminID is an
// instance admin, ErrOwnAccount for adminID's own account, ErrNoAccount if
// the account does not exist, or is a tombstone or an imported identity's, or
// its deletion's grace period has passed, and a *workspace.SoleOwnerError if
// the user is the only owner whose account is active of workspaces that have
// other members, and changes nothing then.
func (s *Service) AdminDelete(ctx context.Context, adminID, userID ids.UUID, client Client) (AdminDeletion,
	error) {
	if adminID == userID {
		return AdminDeletion{}, ErrOwnAccount
	}
	var d AdminDeletion
	var err error
	d.User, err = s.adminChange(ctx, adminID, userID, func(ctx context.Context, tx pgx.Tx,
		row queries.LockAdminUserRow) error {
		if row.DeletedByInstanceAdmin {
			return nil
		}
		times, err := queries.New(tx).AdminRequestAccountDeletion(ctx, queries.AdminRequestAccountDeletionParams{
			Grace: database.Interval(DeletionGrace), ID: nullUUID(userID)})
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return ErrNoAccount
		case err != nil:
			return fmt.Errorf("account: request the deletion: %w", err)
		}
		after := times.HardDeleteAfter.Time.UTC().Format(time.RFC3339Nano)
		if row.Status == "pending_deletion" {
			// The user's own deletion, which revoked the account's sessions
			// and deleted its workspaces with it already, is the admins' now.
			return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionAccountDelete, ActorUserID: adminID,
				SubjectID: userID, Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent,
				Metadata: map[string]any{"hard_delete_after": after}})
		}
		if d.Workspaces, err = workspace.DeleteWithAccount(ctx, tx, userID, adminID, times.HardDeleteAfter.Time,
			client); err != nil {
			return err
		}
		if err := s.revokeAll(ctx, tx, adminID, userID, revokedByDeletion, client); err != nil {
			return err
		}
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionAccountDelete, ActorUserID: adminID,
			SubjectID: userID, Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent,
			Metadata: map[string]any{"hard_delete_after": after, "workspaces": len(d.Workspaces)}})
	})
	if err != nil {
		return AdminDeletion{}, err
	}
	return d, nil
}

// AdminRestore cancels the pending deletion of the account userID, whoever
// asked for it, which the instance admin adminID asks for, from client,
// before its grace period has passed, as the link of its user's deletion
// does (CancelDeletion): it makes the account what it was, active, or
// suspended, if an instance admin suspended it, with all that it held but its
// sessions, restores the workspaces deleted with it, and records that in the
// audit log, in one transaction, and returns the account and the workspaces.
// It returns ErrNotInstanceAdmin unless adminID is an instance admin, and
// ErrNoAccount if the account's deletion is not pending, or its grace period
// has passed, and changes nothing then.
func (s *Service) AdminRestore(ctx context.Context, adminID, userID ids.UUID, client Client) (AdminDeletion,
	error) {
	var d AdminDeletion
	var err error
	d.User, err = s.adminChange(ctx, adminID, userID, func(ctx context.Context, tx pgx.Tx,
		_ queries.LockAdminUserRow) error {
		q := queries.New(tx)
		row, err := q.LockAccountDeletion(ctx, nullUUID(userID))
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return ErrNoAccount
		case err != nil:
			return fmt.Errorf("account: read the account: %w", err)
		case !row.Cancellable:
			return ErrNoAccount
		}
		if err := q.RestoreAccount(ctx, nullUUID(userID)); err != nil {
			return fmt.Errorf("account: cancel the deletion: %w", err)
		}
		if d.Workspaces, err = workspace.RestoreWithAccount(ctx, tx, userID, adminID, client); err != nil {
			return err
		}
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionAccountRestore, ActorUserID: adminID,
			SubjectID: userID, Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent,
			Metadata: map[string]any{"workspaces": len(d.Workspaces)}})
	})
	if err != nil {
		return AdminDeletion{}, err
	}
	return d, nil
}

// adminChange runs change in a transaction of the account userID's own, as
// the account's own deletion runs, which reads its memberships, once it has
// checked that the user adminID is an instance admin and locked the
// account's row, and returns the account as the transaction leaves it.
// change is given the account's row as it locked it: its status, when it was
// suspended, and whether an instance admin deleted it. It locks the admin's
// row too, FOR SHARE, and checks the admin again once it has, the two rows
// in the order of their IDs, so that two admins' changes of each other's
// accounts at once, as their suspension of each other, wait for each other
// rather than deadlock, and the second finds its admin no longer active,
// which would otherwise leave the instance without one. Of the admin's own
// account it locks the row as the account's first, whose lock holds the
// other, so that two such changes at once wait for each other rather than
// each share the row and then deadlock to lock it.
func (s *Service) adminChange(ctx context.Context, adminID, userID ids.UUID,
	change func(ctx context.Context, tx pgx.Tx, row queries.LockAdminUserRow) error) (AdminUser, error) {
	var u AdminUser
	err := s.db.InTx(ctx, database.Scope{UserID: userID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		if err := checkInstanceAdmin(ctx, q, adminID); err != nil {
			return err
		}
		var row queries.LockAdminUserRow
		lockAccount := func() error {
			var err error
			row, err = q.LockAdminUser(ctx, nullUUID(userID))
			switch {
			case errors.Is(err, pgx.ErrNoRows):
				return ErrNoAccount
			case err != nil:
				return fmt.Errorf("account: read the account: %w", err)
			}
			return nil
		}
		shareAdmin := func() error {
			admin, err := q.ShareInstanceAdmin(ctx, nullUUID(adminID))
			switch {
			case errors.Is(err, pgx.ErrNoRows), err == nil && !admin:
				return ErrNotInstanceAdmin
			case err != nil:
				return fmt.Errorf("account: lock the instance admin's account: %w", err)
			}
			return nil
		}
		first, second := shareAdmin, lockAccount
		if bytes.Compare(userID[:], adminID[:]) <= 0 {
			first, second = lockAccount, shareAdmin
		}
		if err := first(); err != nil {
			return err
		}
		if err := second(); err != nil {
			return err
		}
		if err := change(ctx, tx, row); err != nil {
			return err
		}
		r, err := q.AdminUser(ctx, nullUUID(userID))
		if err != nil {
			return fmt.Errorf("account: read the account: %w", err)
		}
		u = adminUser(r)
		return nil
	})
	if err != nil {
		return AdminUser{}, err
	}
	return u, nil
}

// revokeAll revokes every active session of the account userID in tx, as
// resetting the password does, which the instance admin adminID's change of
// the account does, for reason, and records each revocation: a session that
// has ended already, past its lifetime or its idle time, is neither revoked
// nor recorded. It ends the second steps of the account's sign-ins in
// progress too (FR-AUTH-06), which its suspension or deletion would
// otherwise only hold back until it is lifted or cancelled.
func (s *Service) revokeAll(ctx context.Context, tx pgx.Tx, adminID, userID ids.UUID, reason string,
	client Client) error {
	q := queries.New(tx)
	revoked, err := q.RevokeOtherSessions(ctx, queries.RevokeOtherSessionsParams{
		UserID: nullUUID(userID), Lifetime: database.Interval(s.lifetime), Idle: database.Interval(s.idle)})
	if err != nil {
		return fmt.Errorf("account: revoke the sessions: %w", err)
	}
	if err := q.DeleteLoginChallenges(ctx, nullUUID(userID)); err != nil {
		return fmt.Errorf("account: end the sign-ins in progress: %w", err)
	}
	for _, id := range revoked {
		if err := audit.Record(ctx, tx, audit.Entry{Action: audit.ActionSessionRevoke, ActorUserID: adminID,
			SubjectID: id.Bytes, Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent,
			Metadata: map[string]any{"reason": reason}}); err != nil {
			return err
		}
	}
	return nil
}

// checkInstanceAdmin returns ErrNotInstanceAdmin unless the user userID is
// an active instance admin.
func checkInstanceAdmin(ctx context.Context, q *queries.Queries, userID ids.UUID) error {
	admin, err := q.InstanceAdmin(ctx, nullUUID(userID))
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return ErrNotInstanceAdmin
	case err != nil:
		return fmt.Errorf("account: read whether the user is an instance admin: %w", err)
	case !admin:
		return ErrNotInstanceAdmin
	}
	return nil
}

// adminUser returns the account of a row of AdminUser.
func adminUser(r queries.AdminUserRow) AdminUser {
	return AdminUser{ID: r.ID.Bytes, Email: r.Email, DisplayName: r.DisplayName, Status: r.Status,
		InstanceAdmin: r.IsInstanceAdmin, EmailVerified: r.EmailVerifiedAt.Valid, TwoFactor: r.TwoFactor,
		CreatedAt: r.CreatedAt.Time, LastSeenAt: timeOf(r.LastSeenAt), SuspendedAt: timeOf(r.SuspendedAt),
		DeletedAt: timeOf(r.DeletedAt), HardDeleteAfter: timeOf(r.HardDeleteAfter)}
}

// timeOf returns the time of a column, zero if it is null.
func timeOf(t pgtype.Timestamptz) time.Time {
	if !t.Valid {
		return time.Time{}
	}
	return t.Time
}
