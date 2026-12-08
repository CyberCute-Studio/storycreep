package maintenance

import (
	"context"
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
// later migration adds is counted too, but a partition, whose rows its
// partitioned table counts.
const tenantTables = `SELECT c.relname::text FROM pg_catalog.pg_class c
	JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
	JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
	WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND a.attname = 'workspace_id'
		AND NOT a.attisdropped AND c.relname <> 'audit_entry'
	ORDER BY c.relname`

// keepLongStatements switches off, until the transaction ends, the timeouts
// that the server, the database, or the login may set on a statement, on a
// wait for a lock, and on a transaction, as queries.KeepLongStatements and
// KeepSession do for an import's long commit, so that the deletion of a large
// workspace, whose cascade is one statement that may take minutes, ends
// within the job's time rather than at an operator's timeout, which would end
// it on every run. It sets each of them that the server has, as PostgreSQL 17
// added transaction_timeout.
const keepLongStatements = `SELECT set_config(name, '0', true) FROM pg_catalog.pg_settings
	WHERE name IN ('statement_timeout', 'lock_timeout', 'transaction_timeout')`

// PurgeWorkspace deletes the workspace id for good, if its deletion is
// pending and its grace period has passed, and reports whether it did, in
// one transaction: it deletes the workspace's row, whose foreign keys delete
// every row that refers to it, of every tenant table but audit_entry, whose
// entries outlive it, snapshots as whole rows; the accounts of the
// workspace's imported identities (N91), which no sign-in reads, unless
// another workspace's identity is the same account; and records that in the
// audit log, as the maintenance run that it is, without an actor, with how
// many rows of the workspace it deleted, its own among them, and how many
// accounts (audit.ActionWorkspacePurge); and adds the workspace to
// purged_workspace, so that the caller deletes the blobs that a job of the
// workspace stored meanwhile, until none is left, however many runs that
// takes. The workspace's blobs are the caller's to delete first, once it has
// taken the workspace, so that no cancellation takes it any longer (package
// workspace); the deletion checks that it is still due all the same, and a
// cancellation that holds its row ends first, and the workspace is then
// active, and not deleted: the role may lock no row of the workspace table
// but by deleting it, as it may not change one. The rows are counted just
// before the deletion, in its transaction, which no request writes to, as
// every request refuses the workspace, but a job may, as the sweeps that
// visit every workspace whatever its status do, so the count is of the rows
// as they were then, and may differ from those deleted by what such a job
// wrote in between. The transaction switches off the timeouts that an
// operator may set (keepLongStatements), so only the job's time ends it.
func (db *DB) PurgeWorkspace(ctx context.Context, id ids.UUID) (bool, error) {
	purged := false
	err := db.inTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, keepLongStatements); err != nil {
			return fmt.Errorf("maintenance: switch off the timeouts of the transaction: %w", err)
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
		// The deletion locks the row, and, if a cancellation holds it, waits
		// for it, and then deletes the row only if it is still due.
		tag, err := tx.Exec(ctx, `DELETE FROM workspace
			WHERE id = $1 AND status = 'pending_deletion' AND hard_delete_after <= now()`, id)
		switch {
		case err != nil:
			return fmt.Errorf("maintenance: delete the workspace: %w", err)
		case tag.RowsAffected() == 0:
			return nil
		}
		// The workspace's imported_user rows went with it, so an identity
		// that is left is another workspace's.
		tag, err = tx.Exec(ctx, `DELETE FROM "user" u WHERE u.id = ANY($1::uuid[]) AND u.status = 'imported'
			AND NOT EXISTS (SELECT FROM imported_user i WHERE i.user_id = u.id)`, accounts)
		if err != nil {
			return fmt.Errorf("maintenance: delete the accounts of the workspace's imported identities: %w", err)
		}
		deletedAccounts := tag.RowsAffected()
		// The job deletes the blobs that a job of the workspace stored
		// meanwhile, and forgets the workspace once none is left, and the
		// deletion is old enough, which counts from now, as the rows are
		// deleted, rather than from when the transaction began, before the
		// counts, which may take minutes of a large workspace.
		if _, err := tx.Exec(ctx, `INSERT INTO purged_workspace (id, purged_at) VALUES ($1, clock_timestamp())`,
			id); err != nil {
			return fmt.Errorf("maintenance: record that the workspace is deleted: %w", err)
		}
		if err := audit.Record(ctx, tx, audit.Entry{Action: audit.ActionWorkspacePurge, WorkspaceID: id,
			SubjectID: id, Result: audit.ResultSuccess,
			Metadata: map[string]any{"rows": rows + 1, "accounts": deletedAccounts}}); err != nil {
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
// the workspace id has (tenantTables), as each table's count reads them.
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
