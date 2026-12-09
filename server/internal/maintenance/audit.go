package maintenance

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
)

// PruneAuditLog deletes, in one transaction, at most maxRows of the entries
// of the audit log that were recorded more than days days of 24 hours before
// the transaction started, counted in hours rather than in the calendar's
// days of the session's time zone, which a change of the clocks makes 23 or
// 25 hours long, of every workspace, of none, and of the workspaces deleted
// for good, the oldest first, and, if it deleted any, records that in an
// entry of its own, without a workspace and without an actor, with how many
// it deleted and the time before which it deleted them
// (audit.ActionAuditRetention), as the maintenance run that it is (§5.4).
// It returns how many it deleted. It is the audit log's retention job's
// (package audit, PRD FR-TEN-07, FR-GDPR-03). A run that deletes an entry
// that another deleted meanwhile does not count it, so two runs at once
// delete each entry once.
func (db *DB) PruneAuditLog(ctx context.Context, days, maxRows int) (int64, error) {
	var n int64
	err := db.inTx(ctx, func(tx pgx.Tx) error {
		var before time.Time
		err := tx.QueryRow(ctx, `WITH due AS (
				SELECT id FROM audit_entry
				WHERE created_at < now() - make_interval(hours => $1::integer * 24)
				ORDER BY created_at
				LIMIT $2::integer
			), deleted AS (
				DELETE FROM audit_entry a USING due WHERE a.id = due.id RETURNING 1
			)
			SELECT (SELECT count(*) FROM deleted), now() - make_interval(hours => $1::integer * 24)`,
			days, maxRows).Scan(&n, &before)
		if err != nil {
			return fmt.Errorf("maintenance: delete the audit log's old entries: %w", err)
		}
		if n == 0 {
			return nil
		}
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionAuditRetention, Result: audit.ResultSuccess,
			Metadata: map[string]any{"rows": n, "before": before.UTC().Format(time.RFC3339Nano)}})
	})
	if err != nil {
		return 0, err
	}
	return n, nil
}
