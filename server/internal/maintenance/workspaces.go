package maintenance

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// The hard deletion of a workspace (PRD FR-TEN-05 AC2, plan note N117), which
// the hard-deletion job of package workspace runs, once it has deleted the
// workspace's blobs, through the maintenance path, as §5.4 lists it: the
// application deletes no workspace and no account.

// tenantTables lists the tables that hold rows of a workspace, by their
// workspace_id, but audit_entry, whose entries outlive the workspace, in the
// order of their names: every table of the public schema with that column,
// as FR-TEN-01 AC1 has every tenant table carry it, so that a table that a
// later migration adds is counted too.
const tenantTables = `SELECT c.relname::text FROM pg_catalog.pg_class c
	JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
	JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
	WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND a.attname = 'workspace_id' AND NOT a.attisdropped
		AND c.relname <> 'audit_entry'
	ORDER BY c.relname`

// PurgeWorkspace deletes the workspace id for good, if its deletion is
// pending and its grace period has passed, and reports whether it did, in
// one transaction: it deletes the workspace's row, whose foreign keys delete
// every row that refers to it, of every tenant table but audit_entry, whose
// entries outlive it, snapshots as whole rows; the accounts of the
// workspace's imported identities (N91), which no sign-in reads, unless
// another workspace's identity is the same account; and records that in the
// audit log, as the maintenance run that it is, without an actor, with how
// many rows of the workspace it deleted, its own among them, and how many
// accounts (audit.ActionWorkspacePurge). The workspace's blobs are the
// caller's to delete first. It locks the workspace's row first, so that a
// cancellation of the deletion that read the workspace while its grace
// period had not passed ends first, and the workspace is then active, and not
// deleted.
func (db *DB) PurgeWorkspace(ctx context.Context, id ids.UUID) (bool, error) {
	purged := false
	err := db.inTx(ctx, func(tx pgx.Tx) error {
		var due bool
		err := tx.QueryRow(ctx, `SELECT true FROM workspace
			WHERE id = $1 AND status = 'pending_deletion' AND hard_delete_after <= now() FOR UPDATE`, id).Scan(&due)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return nil
		case err != nil:
			return fmt.Errorf("maintenance: lock the workspace: %w", err)
		}
		rows, err := workspaceRows(ctx, tx, id)
		if err != nil {
			return err
		}
		var accounts []pgtype.UUID
		list, err := tx.Query(ctx, `SELECT user_id FROM imported_user WHERE workspace_id = $1 ORDER BY user_id`, id)
		if err == nil {
			accounts, err = pgx.CollectRows(list, pgx.RowTo[pgtype.UUID])
		}
		if err != nil {
			return fmt.Errorf("maintenance: read the workspace's imported identities: %w", err)
		}
		if _, err := tx.Exec(ctx, `DELETE FROM workspace WHERE id = $1`, id); err != nil {
			return fmt.Errorf("maintenance: delete the workspace: %w", err)
		}
		// The workspace's imported_user rows went with it, so an identity
		// that is left is another workspace's.
		tag, err := tx.Exec(ctx, `DELETE FROM "user" u WHERE u.id = ANY($1::uuid[]) AND u.status = 'imported'
			AND NOT EXISTS (SELECT FROM imported_user i WHERE i.user_id = u.id)`, accounts)
		if err != nil {
			return fmt.Errorf("maintenance: delete the accounts of the workspace's imported identities: %w", err)
		}
		if err := audit.Record(ctx, tx, audit.Entry{Action: audit.ActionWorkspacePurge, WorkspaceID: id,
			SubjectID: id, Result: audit.ResultSuccess,
			Metadata: map[string]any{"rows": rows + 1, "accounts": tag.RowsAffected()}}); err != nil {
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

// workspaceRows returns how many rows of the tenant tables but audit_entry
// the workspace id has (tenantTables).
func workspaceRows(ctx context.Context, tx pgx.Tx, id ids.UUID) (int64, error) {
	var tables []string
	list, err := tx.Query(ctx, tenantTables)
	if err == nil {
		tables, err = pgx.CollectRows(list, pgx.RowTo[string])
	}
	if err != nil {
		return 0, fmt.Errorf("maintenance: list the tenant tables: %w", err)
	}
	var total int64
	for _, table := range tables {
		var n int64
		if err := tx.QueryRow(ctx, fmt.Sprintf("SELECT count(*) FROM %s WHERE workspace_id = $1",
			pgx.Identifier{table}.Sanitize()), id).Scan(&n); err != nil {
			return 0, fmt.Errorf("maintenance: count the workspace's rows of %s: %w", table, err)
		}
		total += n
	}
	return total, nil
}
