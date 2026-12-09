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
// It records, for each workspace that the account was a member of, that the
// workspace has one member less (package usage), as a removal of a member
// does, and the deletion in the audit log, as the maintenance run that it is,
// without an actor, with how many memberships, accounts, and invitations it
// deleted (audit.ActionAccountPurge). The entries of the audit log keep the
// account's ID alone, which names no one once the row is gone (AC1). The
// job takes the account first, which no cancellation undoes, and nothing else
// changes the row of an account so taken; the deletion checks that it is
// still taken all the same. The transaction switches off the timeouts that an
// operator may set (keepLongStatements), as setting what the account wrote to
// name no one may update many rows, so only the job's time ends it.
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
		var workspaces []pgtype.UUID
		list, err := tx.Query(ctx, `SELECT workspace_id FROM membership WHERE user_id = $1 ORDER BY workspace_id`, id)
		if err == nil {
			workspaces, err = pgx.CollectRows(list, pgx.RowTo[pgtype.UUID])
		}
		if err != nil {
			return fmt.Errorf("maintenance: read the account's memberships: %w", err)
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
		for _, w := range workspaces {
			if err := usage.Record(ctx, tx, w.Bytes, usage.Members, -1); err != nil {
				return err
			}
		}
		if err := audit.Record(ctx, tx, audit.Entry{Action: audit.ActionAccountPurge, SubjectID: id,
			Result: audit.ResultSuccess, Metadata: map[string]any{"memberships": len(workspaces),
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
