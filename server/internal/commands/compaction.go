package commands

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/sweep"
)

// The compaction of the operation log (PRD FR-GDPR-03, plan note N119): once
// an operation is older than its workspace's retention of the log
// (retention.Settings.OperationLogDays), the compaction deletes it, and folds
// what it said of each entity that it changed into the entity's summary of
// its history, entity_history: how many of the dropped batches changed it,
// and the first and the last of them, with when they applied and by whom, and
// the entity's revision after the last.
//
// Nothing that the server reads of a project's content comes from the log:
// its current state is in the entity tables (§5.7), and a batch's undo is in
// its answer, which the client keeps, and which applies, as any batch does,
// if none of the entities that it writes back has changed since, whatever the
// log still holds (FR-EDIT-08). So the compaction breaks neither, for a batch
// inside the retention or outside it (AC2). What reads the log copes with the
// operations that it no longer holds: a client that catches up on it is told
// to load the project again (package realtime), a batch sent again while its
// idempotency record is kept, which is shorter than any retention of the log,
// is answered with its undo, and one whose operation is gone, without, and a
// batch whose commands were all applied, as already applied, with the seq of
// each command, which applied_command keeps for as long as the project
// exists, and which the compaction never touches (AC3).

// compactionInterval is how often the compaction runs, so that an operation
// is dropped within this long once it is older than its workspace's
// retention.
const compactionInterval = time.Hour

// compactionRows is how many operations the compaction deletes in a
// transaction at most, so that a transaction takes about as long however
// many of a project's operations are due at once.
const compactionRows = 500

// compaction is the job that compacts the operation log (FR-JOBS-01,
// FR-GDPR-03).
type compaction struct{}

func (compaction) Kind() string { return "operation_compaction" }

// Compaction is what a run of the compaction did: how many operations it
// deleted, and how many summaries of entities' history it wrote, of which an
// entity that several of its transactions folded counts once for each.
type Compaction struct {
	Operations, Entities int64
}

// Compact deletes, of every project of every workspace, the operations that
// were applied longer ago than the workspace's retention of the log, as of
// each transaction, the oldest first, and folds them into the summaries of
// the history of the entities that they changed, as the compaction does (see
// above), and returns what it did. It works on each workspace in transactions
// of the workspace (§5.4), as package sweep runs them, each of one project,
// which deletes compactionRows operations at most, and which takes no lock of
// the project, so that the project's batches, which add operations of later
// seqs, never wait for it. It goes on past a project whose compaction fails,
// and returns the errors of all of them, and stops once it has run for
// sweep.Budget, which leaves the projects that it does not reach for its next
// run. An operation that two runs delete at once is folded by the one whose
// deletion commits first alone, so each operation is folded once, and it is
// safe to repeat.
func Compact(ctx context.Context, db sweep.DB) (Compaction, error) {
	more := sweep.Within(sweep.Budget)
	var done Compaction
	err := sweep.Workspaces(ctx, db, more, func(workspaceID ids.UUID) error {
		c, err := compactWorkspace(ctx, db, more, workspaceID)
		done.Operations += c.Operations
		done.Entities += c.Entities
		return err
	})
	return done, err
}

// compactWorkspace compacts, as Compact does, the operation log of each
// project of the workspace workspaceID that holds an operation older than
// the workspace's retention of it, for as long as more reports that the run
// has time left, and returns what it did. It goes on past a project whose
// compaction fails, and returns the errors of all of them, but stops at once
// when ctx ends.
func compactWorkspace(ctx context.Context, db sweep.DB, more func() bool, workspaceID ids.UUID) (Compaction,
	error) {
	kept, err := retentionOf(ctx, db, workspaceID)
	if err != nil {
		return Compaction{}, err
	}
	keep := database.Interval(kept.OperationLog())
	var projects []pgtype.UUID
	err = db.InTx(ctx, database.Scope{WorkspaceID: workspaceID}, func(tx pgx.Tx) error {
		var err error
		projects, err = queries.New(tx).ProjectsToCompact(ctx, queries.ProjectsToCompactParams{
			WorkspaceID: nullUUID(workspaceID), Retention: keep})
		return err
	})
	if err != nil {
		return Compaction{}, fmt.Errorf("commands: find the projects of workspace %s whose log to compact: %w",
			workspaceID, err)
	}
	var done Compaction
	var errs []error
	for _, p := range projects {
		for more() {
			if err := ctx.Err(); err != nil {
				return done, errors.Join(append(errs, err)...)
			}
			var n queries.CompactOperationsRow
			err := db.InTx(ctx, database.Scope{WorkspaceID: workspaceID}, func(tx pgx.Tx) error {
				var err error
				n, err = queries.New(tx).CompactOperations(ctx, queries.CompactOperationsParams{
					WorkspaceID: nullUUID(workspaceID), ProjectID: p, Retention: keep, MaxRows: compactionRows})
				return err
			})
			if err != nil {
				errs = append(errs, fmt.Errorf("commands: compact the operation log of project %s: %w",
					ids.UUID(p.Bytes), err))
				break
			}
			done.Operations += n.Operations
			done.Entities += n.Entities
			// A transaction that deletes fewer operations than it may found
			// no more, but those that another run deleted meanwhile.
			if n.Operations < compactionRows {
				break
			}
		}
	}
	return done, errors.Join(errs...)
}
