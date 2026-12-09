package commands

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/jobs"
	"github.com/CyberCute-Studio/storycreep/server/internal/retention"
	"github.com/CyberCute-Studio/storycreep/server/internal/sweep"
)

// A batch's idempotency record is kept for as many hours as its workspace's
// retention says (retention.Settings.IdempotencyHours, PRD FR-API-03 AC4,
// FR-GDPR-03), 24 at least: for as long, a batch sent again is answered as it
// was, refused or applied, and after that, a batch whose commands were
// applied is answered as already applied, and one that was refused is
// checked anew.

// pruneInterval is how often the pruning job runs, so that a record is
// pruned within this long once it is older than its workspace's retention.
const pruneInterval = time.Hour

// pruneRows is about how many rows of records the pruning job deletes in a
// transaction: it stops at the batch that reaches it, whose rows it deletes
// whole, so that a transaction takes about as long however many commands the
// batches have, as many as an importer's (PRD FR-DATA-01).
const pruneRows = 10000

// prune is the job that prunes the idempotency records (FR-JOBS-01).
type prune struct{}

func (prune) Kind() string { return "idempotency_prune" }

// RegisterJobs registers the pruning job and the compaction of the operation
// log in r, each of which runs every hour, and logs in log what each run
// deleted, as each retention job does (FR-GDPR-03).
func RegisterJobs(r *jobs.Registry, log *slog.Logger) {
	jobs.Register(r, func(ctx context.Context, job *jobs.Job[prune]) error {
		n, err := Prune(ctx, job.DB)
		log.InfoContext(ctx, "pruned the idempotency records", "job", prune{}.Kind(), "batches", n,
			"failed", err != nil)
		return err
	})
	jobs.Periodic(r, pruneInterval, prune{})
	jobs.Register(r, func(ctx context.Context, job *jobs.Job[compaction]) error {
		c, err := Compact(ctx, job.DB)
		log.InfoContext(ctx, "compacted the operation log", "job", compaction{}.Kind(), "operations", c.Operations,
			"entities", c.Entities, "failed", err != nil)
		return err
	})
	jobs.Periodic(r, compactionInterval, compaction{})
}

// Prune deletes the idempotency records of every workspace's batches that
// are older than the workspace's retention of them
// (retention.Settings.IdempotencyHours), each batch's whole, and returns how many
// batches' records it deleted (FR-API-03 AC4). It works on each workspace in
// transactions of the workspace (§5.4), about pruneRows rows at a time, as
// package sweep runs them, and stops once it has run for sweep.Budget, which
// leaves the records that it does not reach for its next run. It skips a
// record that a batch of commands holds, as one that deletes it, which a
// later run prunes. A command that was applied stays recognised by its row of
// applied_command, which nothing prunes, so pruning changes no answer but
// that of a batch sent again, and it is safe to repeat.
func Prune(ctx context.Context, db sweep.DB) (int64, error) {
	more := sweep.Within(sweep.Budget)
	var pruned int64
	err := sweep.Workspaces(ctx, db, more, func(workspaceID ids.UUID) error {
		kept, err := retentionOf(ctx, db, workspaceID)
		if err != nil {
			return err
		}
		for more() {
			var n queries.PruneBatchRecordsRow
			err := db.InTx(ctx, database.Scope{WorkspaceID: workspaceID}, func(tx pgx.Tx) error {
				var err error
				n, err = queries.New(tx).PruneBatchRecords(ctx, queries.PruneBatchRecordsParams{
					WorkspaceID: nullUUID(workspaceID), Retention: database.Interval(kept.Idempotency()),
					MaxRows: pruneRows})
				return err
			})
			if err != nil {
				return fmt.Errorf("commands: prune the idempotency records of workspace %s: %w", workspaceID, err)
			}
			pruned += n.Batches
			// A transaction that stops short of pruneRows found no more but
			// those that batches held, which the next run prunes.
			if n.Rows < pruneRows {
				return nil
			}
		}
		return nil
	})
	return pruned, err
}

// retentionOf returns the retention settings of the workspace workspaceID,
// which it reads in a transaction of the workspace.
func retentionOf(ctx context.Context, db sweep.DB, workspaceID ids.UUID) (retention.Settings, error) {
	var kept retention.Settings
	err := db.InTx(ctx, database.Scope{WorkspaceID: workspaceID}, func(tx pgx.Tx) error {
		var err error
		kept, err = retention.Of(ctx, queries.New(tx), workspaceID)
		return err
	})
	if err != nil {
		return retention.Settings{}, fmt.Errorf("commands: read the retention of workspace %s: %w", workspaceID, err)
	}
	return kept, nil
}
