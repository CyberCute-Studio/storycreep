package maintenance

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/usage"
)

// The hard deletion of an account (PRD FR-GDPR-02, plan note N118), which the
// hard-deletion job of package account runs, once it has taken the account
// and deleted its personal-data exports' files, through the maintenance path,
// as §5.4 lists it: the application deletes no account, and the account's rows
// span workspaces.

// PurgeAccount deletes the account id for good, if the hard-deletion job has
// taken it, and reports whether it did, in one transaction. It deletes:
//
//   - the accounts of the imported identities that stand for the account in
//     the imports of every workspace (N91), which hold its display name as an
//     archive gave it, and which no sign-in reads, unless another identity is
//     the same account; their imported_user rows go with them, by their
//     foreign key, and what they wrote names no one then, as what the
//     account wrote does;
//   - the invitations of every workspace to the account's email address,
//     open or not, which hold the address;
//   - the account's row, whose foreign keys delete its sessions, memberships
//     and their project grants, API tokens, links, notifications, of which it
//     is the recipient, personal-data exports, and the exports and imports
//     that it asked for, and set every column that names it as who wrote,
//     changed, published, uploaded, invited, accepted, or mentioned
//     something, or made a notification, to null, which the API shows as a
//     former member, the tombstone, so that what it wrote stays with its
//     workspaces (AC2).
//
// It records, for each active or suspended workspace that the account was a
// member of, that the workspace has one member less (package usage), as a
// removal of a member does, a suspended workspace being one that an instance
// admin may make active again (FR-ADMIN-03), and the deletion in the audit
// log, as the maintenance run that it is, without an actor, with how many
// memberships, accounts, and invitations it deleted
// (audit.ActionAccountPurge). A workspace whose deletion is pending gets no
// delta, as the workspaces' hard deletion may be deleting it at once, as one
// deleted with the account, whose rows the delta would wait for, and then
// refer to none; the reconciliation of the usage corrects one that is
// restored. The entries of the audit log keep the account's ID, without its
// name or address, which names no one once the row is gone (AC1). Before it
// deletes the row, it revokes the open invitations of the active or
// suspended workspaces that the account made, or whose link it was last
// given as text, as the removal of a member does, so that no link that it
// held lets anyone in once it is gone, nor once a suspension is lifted, and
// records each revocation in its workspace's audit log, without an actor.
// The job takes the account first, which no cancellation undoes, and nothing
// else changes the row of an account so taken; the deletion checks that it
// is still taken all the same. The transaction switches off the timeouts
// that an operator may set (keepLongStatements), as setting what the account
// wrote to name no one may update many rows, so only the job's time ends it.
func (db *DB) PurgeAccount(ctx context.Context, id ids.UUID) (bool, error) {
	purged := false
	err := db.inTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, keepLongStatements); err != nil {
			return fmt.Errorf("maintenance: switch off the timeouts of the transaction: %w", err)
		}
		var email string
		err := tx.QueryRow(ctx, `SELECT email::text FROM "user" WHERE id = $1 AND status = 'deleted'`, id).Scan(&email)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return nil
		case err != nil:
			return fmt.Errorf("maintenance: read the account: %w", err)
		}
		type membership struct {
			ID, WorkspaceID pgtype.UUID
			Active          bool
		}
		var memberships []membership
		list, err := tx.Query(ctx, `SELECT m.id, m.workspace_id, w.status IN ('active', 'suspended')
			FROM membership m JOIN workspace w ON w.id = m.workspace_id
			WHERE m.user_id = $1 ORDER BY m.workspace_id`, id)
		if err == nil {
			memberships, err = pgx.CollectRows(list, pgx.RowToStructByPos[membership])
		}
		if err != nil {
			return fmt.Errorf("maintenance: read the account's memberships: %w", err)
		}
		of := make(map[pgtype.UUID]pgtype.UUID, len(memberships))
		for _, m := range memberships {
			of[m.WorkspaceID] = m.ID
		}
		type revokedInvite struct {
			ID, WorkspaceID pgtype.UUID
			Email           pgtype.Text
			Role            string
		}
		var revoked []revokedInvite
		list, err = tx.Query(ctx, `UPDATE invite i SET revoked_at = now(), updated_at = now() FROM workspace w
			WHERE w.id = i.workspace_id AND w.status IN ('active', 'suspended') AND i.accepted_at IS NULL
				AND i.revoked_at IS NULL
				AND (i.created_by = $1 OR i.link_holder = $1)
			RETURNING i.id, i.workspace_id, i.email::text, i.role`, id)
		if err == nil {
			revoked, err = pgx.CollectRows(list, pgx.RowToStructByPos[revokedInvite])
		}
		if err != nil {
			return fmt.Errorf("maintenance: revoke the account's invitations: %w", err)
		}
		for _, inv := range revoked {
			// The kinds of invitation are package invite's: email, to an
			// address, and link, to whoever holds the link.
			kind := "link"
			if inv.Email.Valid {
				kind = "email"
			}
			metadata := map[string]any{"role": inv.Role, "kind": kind}
			if m, ok := of[inv.WorkspaceID]; ok {
				metadata["membership_id"] = ids.UUID(m.Bytes).String()
			}
			if err := audit.Record(ctx, tx, audit.Entry{Action: audit.ActionInviteRevoke,
				WorkspaceID: inv.WorkspaceID.Bytes, SubjectID: inv.ID.Bytes, Result: audit.ResultSuccess,
				Metadata: metadata}); err != nil {
				return err
			}
		}
		tag, err := tx.Exec(ctx, `DELETE FROM "user" u WHERE u.status = 'imported'
			AND u.id IN (SELECT i.user_id FROM imported_user i WHERE i.source_user_id = $1)
			AND NOT EXISTS (SELECT FROM imported_user i WHERE i.user_id = u.id AND i.source_user_id <> $1)`, id)
		if err != nil {
			return fmt.Errorf("maintenance: delete the accounts of the account's imported identities: %w", err)
		}
		accounts := tag.RowsAffected()
		tag, err = tx.Exec(ctx, `DELETE FROM invite WHERE email = $1`, email)
		if err != nil {
			return fmt.Errorf("maintenance: delete the invitations to the account's address: %w", err)
		}
		invites := tag.RowsAffected()
		tag, err = tx.Exec(ctx, `DELETE FROM "user" WHERE id = $1 AND status = 'deleted'`, id)
		switch {
		case err != nil:
			return fmt.Errorf("maintenance: delete the account: %w", err)
		case tag.RowsAffected() == 0:
			return errors.New("maintenance: the account is no longer taken for its deletion")
		}
		for _, m := range memberships {
			if !m.Active {
				continue
			}
			if err := usage.Record(ctx, tx, m.WorkspaceID.Bytes, usage.Members, -1); err != nil {
				return err
			}
		}
		if err := audit.Record(ctx, tx, audit.Entry{Action: audit.ActionAccountPurge, SubjectID: id,
			Result: audit.ResultSuccess, Metadata: map[string]any{"memberships": len(memberships),
				"accounts": accounts, "invites": invites}}); err != nil {
			return err
		}
		purged = true
		return nil
	})
	if err != nil {
		return false, err
	}
	return purged, nil
}
