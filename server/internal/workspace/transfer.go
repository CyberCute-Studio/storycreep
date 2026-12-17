package workspace

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/authz"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/role"
)

// The transfer of a workspace's ownership (PRD FR-TEN-06, plan note N137).
// An owner hands their own ownership over to another member, confirming it
// with the workspace's slug, as a deletion is confirmed: in one transaction,
// the member becomes an owner and the owner an admin, so that the workspace
// has an owner whose account is active at every moment, the owner before the
// change and the member after it (AC1), and the member takes over the
// responsibility for the workspace's billing, through the entitlements' hook,
// which is inert until FR-ENT-04 (entitlements.Billing). The transfer takes
// the lock of the workspace first, as every change of its owners does
// (LockWorkspace), so that it and a removal, a demotion, another transfer, or
// the deletion of an owner's account, which locks the workspace before it
// counts its owners, see each other's owners as they are once the other has
// committed.

var (
	// ErrOwnMembership is returned by TransferOwnership for a transfer to the
	// user's own membership, which has the ownership already.
	ErrOwnMembership = errors.New("workspace: the ownership is transferred to the owner's own membership")
	// ErrMemberInactive is returned by TransferOwnership for a transfer to a
	// member whose account is not active, as one that an instance admin
	// suspended (FR-ADMIN-03), or whose deletion is pending (FR-GDPR-02):
	// such an owner does not count as one (FR-TEN-02 AC2), so the transfer
	// would leave the workspace's ownership with nobody who may act on it.
	ErrMemberInactive = errors.New("workspace: the member's account is not active")
)

// Transfer is a transfer of a workspace's ownership, as TransferOwnership
// returns it: the two members, with their email addresses.
type Transfer struct {
	// Owner is the member who took the ownership over, whose role is owner,
	// and PreviousOwner the user who handed it over, whose role is admin.
	Owner, PreviousOwner Member
}

// TransferOwnership hands the ownership of the workspace id over from the
// user userID, one of its owners, to the member of the membership
// membershipID, which the user asks for, as client, naming the workspace's
// slug as confirm (FR-TEN-06 AC1). In one transaction, it makes the member an
// owner, unless they are one already, and the user an admin, which revokes
// the open invitations as owner that the user made or was last given the
// link of, as ChangeRole does, moves the responsibility for the workspace's
// billing from the user to the member (entitlements.Service's
// TransferBillingResponsibility, which does nothing until FR-ENT-04), and
// records all of that in the audit log: the transfer
// (audit.ActionWorkspaceOwnershipTransfer), each role change, and each
// revoked invitation. It returns the two members.
//
// It returns ErrNotFound if the workspace does not exist, or the user's role
// in it is none, ErrTwoFactorRequired if its requirement of two-factor
// authentication holds the user back, ErrOwnerRequired for an admin, and for
// a user who acts as the owner only as an instance admin, whose own
// membership holds no ownership to hand over, and ErrInsufficientRole for the
// roles below admin (§5.6); then ErrConfirmation if confirm is not the
// workspace's slug, ErrNotFound if the workspace has no such membership,
// ErrOwnMembership if it is the user's own, and ErrMemberInactive if the
// member's account is not active; and changes nothing then. A member whom the
// workspace's requirement of two-factor authentication holds back, a guest
// too, may take it over, and acts as its owner once their account sets it
// up.
func (s *Service) TransferOwnership(ctx context.Context, userID, id, membershipID ids.UUID, confirm string,
	client audit.Client) (Transfer, error) {
	var out Transfer
	err := s.db.InTx(ctx, database.Scope{WorkspaceID: id, UserID: userID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		w, err := q.LockWorkspace(ctx, nullUUID(id))
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("workspace: read the workspace: %w", err)
		}
		member, err := q.LockMembershipRole(ctx, queries.LockMembershipRoleParams{WorkspaceID: nullUUID(id),
			UserID: nullUUID(userID)})
		// Without the lock of the account, as Delete: a transfer makes no
		// invitation that the end of the user's instance admin role would
		// revoke, and the account's own deletion locks the account and then
		// its workspaces, the other way around, which would deadlock.
		r, err := s.resolve(ctx, q, userID, queries.MembershipRoleRow(member), err, false)
		if err != nil {
			return err
		}
		if err := authz.Check(r, authz.TransferOwnership); err != nil {
			return err
		}
		// An instance admin acts as the owner of every workspace while the
		// policy lets them, but their own membership, if they have one, holds
		// no ownership to hand over unless it is an owner's.
		if role.Role(member.Role) != role.Owner {
			return ErrOwnerRequired
		}
		if confirm != w.Slug {
			return ErrConfirmation
		}
		// The user's membership is locked against every change now, as
		// ChangeRole's lockTarget locks the membership that it demotes, before
		// its invitations as owner are revoked: an invitation that the user
		// makes meanwhile, whose authorisation locks the membership FOR SHARE,
		// is made either before, and revoked with the others, or after the
		// transfer, which then refuses it to the admin that they are.
		own, err := q.LockMembership(ctx, queries.LockMembershipParams{WorkspaceID: nullUUID(id),
			UserID: nullUUID(userID)})
		if err != nil {
			return fmt.Errorf("workspace: read the membership: %w", err)
		}
		target, err := lockTarget(ctx, q, id, membershipID)
		if err != nil {
			return err
		}
		if ids.UUID(target.UserID.Bytes) == userID {
			return ErrOwnMembership
		}
		active, err := q.MemberAccountActive(ctx, queries.MemberAccountActiveParams{WorkspaceID: nullUUID(id),
			ID: nullUUID(membershipID)})
		if err != nil {
			return fmt.Errorf("workspace: read the member's account: %w", err)
		}
		if !active {
			return ErrMemberInactive
		}
		// The member becomes an owner first, and only then the user an admin,
		// whose check that the workspace keeps an owner whose account is
		// active counts the member.
		if err := setRole(ctx, tx, roleChange{workspaceID: id, membershipID: membershipID,
			userID: target.UserID.Bytes, previous: role.Role(target.Role), role: role.Owner, actor: userID,
			client: client}); err != nil {
			return err
		}
		if err := setRole(ctx, tx, roleChange{workspaceID: id, membershipID: own.ID.Bytes, userID: userID,
			previous: role.Owner, role: role.Admin, actor: userID, client: client}); err != nil {
			return err
		}
		if err := s.ent.TransferBillingResponsibility(ctx, tx, id, userID, target.UserID.Bytes); err != nil {
			return fmt.Errorf("workspace: transfer the billing responsibility: %w", err)
		}
		if err := audit.Record(ctx, tx, audit.Entry{Action: audit.ActionWorkspaceOwnershipTransfer,
			WorkspaceID: id, ActorUserID: userID, SubjectID: membershipID, Result: audit.ResultSuccess,
			IP: client.IP, UserAgent: client.UserAgent, Metadata: map[string]any{
				"user_id":                      ids.UUID(target.UserID.Bytes).String(),
				"previous_owner_membership_id": ids.UUID(own.ID.Bytes).String()}}); err != nil {
			return err
		}
		if out.Owner, err = workspaceMember(ctx, q, id, membershipID); err != nil {
			return err
		}
		out.PreviousOwner, err = workspaceMember(ctx, q, id, own.ID.Bytes)
		return err
	})
	if err != nil {
		return Transfer{}, err
	}
	return out, nil
}

// workspaceMember returns the member of the membership membershipID of the
// workspace id, whose transaction q's is, with their email address.
func workspaceMember(ctx context.Context, q *queries.Queries, id, membershipID ids.UUID) (Member, error) {
	row, err := q.WorkspaceMember(ctx, queries.WorkspaceMemberParams{WorkspaceID: nullUUID(id),
		ID: nullUUID(membershipID)})
	if err != nil {
		return Member{}, fmt.Errorf("workspace: read the member: %w", err)
	}
	return Member{MembershipID: row.ID.Bytes, UserID: row.UserID.Bytes, Role: role.Role(row.Role),
		DisplayName: row.DisplayName, Email: row.Email, JoinedAt: row.JoinedAt.Time}, nil
}
