package workspace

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
	"github.com/CyberCute-Studio/storycreep/server/internal/jobs"
	"github.com/CyberCute-Studio/storycreep/server/internal/sweep"
)

// The hard deletion of the workspaces whose deletion is pending once their
// grace period has passed (PRD FR-TEN-05 AC2, FR-ASSET-01 AC3, plan note
// N117): a job that runs every hour, and deletes, of each such workspace,
// first every blob of the assets' store under its prefix, and then, through
// the maintenance path (§5.4), its row, whose foreign keys delete every row
// of every tenant table with it but its entries of the audit log, which
// outlive it, and the accounts of its imported identities that no other
// workspace's identity is (Purger). A cancellation takes a workspace only
// while its grace period has not passed by the clock as it reads the row, and
// the job takes the workspace before it deletes any blob of it, which waits
// for a cancellation that holds the row, and which a cancellation that read
// the row before waits for, and then reads it again
// (queries.TakeWorkspaceDeletion), so no owner can cancel the deletion of a
// workspace whose blobs the job has begun to delete.

// purgeInterval is how often the hard-deletion job runs. A run starts within
// this long once a workspace's grace period has passed, and deletes it, if it
// has the time, unless the workspace's blobs take more than the run's budget,
// or its deletion fails, when the runs after go on with it; until then
// nothing finds it but the job, as though it were deleted already.
const purgeInterval = time.Hour

// purgeTimeout is how long a run of the job has before its context is
// cancelled, and purgeBudget how long it starts deleting workspaces' blobs
// and rows for, so that a workspace's deletion, which deletes its rows in one
// transaction, has the rest of purgeTimeout to end. A run that deletes no
// more within its budget, as one of a workspace of many blobs, leaves the
// rest to the next, which goes on where it stopped.
const (
	purgeTimeout = 30 * time.Minute
	purgeBudget  = 20 * time.Minute
)

// purgeBatch is how many workspaces' IDs a run reads at once.
const purgeBatch = 100

// purgedKept is how long after the hard deletion deleted a workspace's rows
// the runs of the job keep deleting the blobs under its prefix at least,
// before they forget it (purged_workspace): a job of the workspace that read
// its rows before they were deleted may store a blob after, as a thumbnail's
// job that decodes its image meanwhile does, and no job runs for an hour
// (jobs.Timeout), and the local driver removes a file that a Put of it left
// behind, as when the process died while it wrote, in a listing an hour after
// it was last written (blob.Local.List). So a run two hours after the
// deletion finds every blob that such a job stored.
const purgedKept = 2 * time.Hour

// Purger deletes a workspace for good through the maintenance path, which
// the server's pool of the maintenance login does (package maintenance),
// which no other package may import.
type Purger interface {
	// PurgeWorkspace deletes the workspace id, if its deletion is pending and
	// its grace period has passed, with every row of it but its entries of the
	// audit log, and the accounts of its imported identities that no other
	// workspace's identity is, and records that in the audit log, in one
	// transaction, and reports whether it deleted it.
	PurgeWorkspace(ctx context.Context, id ids.UUID) (bool, error)
}

// Blobs deletes workspaces' blobs from the assets' store for a run of the
// hard-deletion job, as package asset's WorkspaceBlobs does.
type Blobs interface {
	// DeleteWorkspaceBlobs deletes every blob of the workspace workspaceID,
	// for as long as more reports that the run has time left, and reports
	// whether the store holds none of them any longer.
	DeleteWorkspaceBlobs(ctx context.Context, workspaceID ids.UUID, more func() bool) (bool, error)
	// RemoveWorkspaceDirectories removes the directories of the workspace
	// workspaceID's prefix that hold no file, in a store that keeps them, once
	// DeleteWorkspaceBlobs has reported in the run that none of its blobs is
	// left, and nothing stores under the prefix any longer, leaving one that
	// still holds a file, as one that no key may name, and, with a warning in
	// the log, one that the store fails to remove.
	RemoveWorkspaceDirectories(ctx context.Context, workspaceID ids.UUID)
}

// PurgeOptions are what the hard-deletion job deletes through.
type PurgeOptions struct {
	// Purger deletes a workspace's rows.
	Purger Purger
	// Blobs returns what deletes workspaces' blobs for a run of the job,
	// reading and writing db, the pool of the job's workers.
	Blobs func(db *database.DB) Blobs
}

// purge is the hard-deletion job (FR-JOBS-01, FR-TEN-05 AC2).
type purge struct{}

func (purge) Kind() string { return "workspace_purge" }

// RegisterJobs registers the hard-deletion job in r, which runs every hour.
// It panics if opts lacks what the job deletes through.
func RegisterJobs(r *jobs.Registry, opts PurgeOptions) {
	if opts.Purger == nil || opts.Blobs == nil {
		panic("workspace: the hard-deletion job needs the maintenance path and the assets' store")
	}
	jobs.Register(r, func(ctx context.Context, job *jobs.Job[purge]) error {
		_, err := Purge(ctx, job.DB, opts.Purger, opts.Blobs(job.DB))
		return err
	})
	jobs.Timeout(r, purge{}, purgeTimeout)
	jobs.Periodic(r, purgeInterval, purge{})
	// Its run deletes for good, so an instance admin does not cancel it (PRD
	// FR-JOBS-02).
	jobs.Uncancellable(r, purge{})
}

// Purge deletes every workspace whose deletion is pending and whose grace
// period has passed, those that have waited longest first, and returns how
// many it deleted. Of each, it takes it (queries.TakeWorkspaceDeletion), so
// that no owner may cancel its deletion any longer, deletes its blobs
// (Blobs), and only once none is left its rows (Purger), and then the blobs
// that a job of the workspace that was running as the deletion began may have
// stored since, so that the rows that name a blob go after it, and a run that
// stops in between, as one whose store fails, or whose time is up, leaves a
// workspace that the next run finds again. The Purger records each workspace
// whose rows it deleted (purged_workspace), and a run first deletes the blobs
// that are left of those, as when that last pass failed, or a job stored one
// after it, and forgets each once none is, and its rows were deleted at least
// purgedKept ago, removing then the directories that held its blobs, in a
// store that keeps them. It goes on past a workspace that it fails to
// delete, which the next run tries again, so that no workspace holds back the
// others, and returns the errors joined, but ends its run at the first whose
// blobs it may not delete, as when the store is not this database's
// (jobs.Cancel), as none of the others' blobs could be either. It stops
// starting workspaces, and deleting blobs, once it has run for purgeBudget,
// or its server is stopping. So it is safe to repeat.
func Purge(ctx context.Context, db DB, purger Purger, blobs Blobs) (int, error) {
	within, stopping := sweep.Within(purgeBudget), jobs.Stopping(ctx)
	more := func() bool {
		select {
		case <-stopping:
			return false
		default:
			return within() && ctx.Err() == nil
		}
	}
	purged := 0
	var errs []error
	// fail records the error of a workspace, and reports whether the run ends
	// at it.
	fail := func(err error) bool {
		errs = append(errs, err)
		return jobs.Cancels(err)
	}
	err := each(ctx, db, more, func(q *queries.Queries, tried []pgtype.UUID) ([]pgtype.UUID, error) {
		return q.PurgedWorkspaces(ctx, queries.PurgedWorkspacesParams{Tried: tried, MaxRows: purgeBatch})
	}, func(id ids.UUID) bool {
		err := sweepPurged(ctx, db, id, blobs, more)
		return err != nil && fail(err)
	})
	if err != nil {
		return purged, errors.Join(append(errs, fmt.Errorf("workspace: list the deleted workspaces: %w", err))...)
	}
	if len(errs) > 0 && jobs.Cancels(errs[len(errs)-1]) {
		return purged, errors.Join(errs...)
	}
	err = each(ctx, db, more, func(q *queries.Queries, tried []pgtype.UUID) ([]pgtype.UUID, error) {
		return q.DueWorkspaceDeletions(ctx, queries.DueWorkspaceDeletionsParams{Tried: tried, MaxRows: purgeBatch})
	}, func(id ids.UUID) bool {
		deleted, done, err := purgeOne(ctx, db, id, purger, blobs, more)
		if deleted {
			purged++
		}
		if err != nil {
			return fail(err)
		}
		return !done
	})
	if err != nil {
		errs = append(errs, fmt.Errorf("workspace: list the workspaces to delete: %w", err))
	}
	return purged, errors.Join(errs...)
}

// each calls fn with each workspace that list returns, a batch at a time,
// passing it those that the run has tried already, which it leaves out, until
// it returns none, more reports that the run has no time left, or fn reports
// that the run ends.
func each(ctx context.Context, db DB, more func() bool,
	list func(q *queries.Queries, tried []pgtype.UUID) ([]pgtype.UUID, error), fn func(id ids.UUID) bool) error {
	// tried is never nil, which the query would take for null, and leave
	// every workspace out.
	tried := []pgtype.UUID{}
	for more() {
		var batch []pgtype.UUID
		if err := db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
			var err error
			batch, err = list(queries.New(tx), tried)
			return err
		}); err != nil {
			return err
		}
		if len(batch) == 0 {
			return nil
		}
		for _, id := range batch {
			tried = append(tried, id)
			if !more() || fn(id.Bytes) {
				return nil
			}
		}
	}
	return nil
}

// purgeOne deletes the workspace id, as Purge does, and reports whether it
// deleted its rows, and whether it is done with it: not if more reported that
// the run had no time left before the workspace's blobs were all deleted.
func purgeOne(ctx context.Context, db DB, id ids.UUID, purger Purger, blobs Blobs, more func() bool) (deleted,
	done bool, err error) {
	taken := false
	if err := db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
		_, err := queries.New(tx).TakeWorkspaceDeletion(ctx, nullUUID(id))
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		taken = err == nil
		return err
	}); err != nil {
		return false, false, fmt.Errorf("workspace: take workspace %s: %w", id, err)
	}
	if !taken {
		// An owner cancelled the deletion, or another run deleted it.
		return false, true, nil
	}
	gone, err := blobs.DeleteWorkspaceBlobs(ctx, id, more)
	if err != nil {
		return false, false, fmt.Errorf("workspace: delete the blobs of workspace %s: %w", id, err)
	}
	if !gone {
		return false, false, nil
	}
	if deleted, err = purger.PurgeWorkspace(ctx, id); err != nil {
		return false, false, fmt.Errorf("workspace: delete workspace %s: %w", id, err)
	}
	if !deleted {
		// Another run deleted it meanwhile.
		return false, true, nil
	}
	// The blobs that a job stored meanwhile, which the runs after delete too,
	// and those that one stores later, until they forget the workspace
	// (sweepPurged).
	if _, err := blobs.DeleteWorkspaceBlobs(ctx, id, more); err != nil {
		return true, true, fmt.Errorf("workspace: delete the blobs of deleted workspace %s: %w", id, err)
	}
	return true, true, nil
}

// sweepPurged deletes the blobs of the workspace id, whose rows the hard
// deletion deleted, which a job of the workspace stored since its blobs were
// deleted, for as long as more reports that the run has time left, and, once
// none is left, forgets the workspace (purged_workspace), if its rows were
// deleted at least purgedKept ago, by when no job stores another, and only
// then removes the directories that held its blobs, in a store that keeps
// them, which a job's Put needs until then. The removal is the last thing
// done for the workspace, and done once, after the transaction that forgets
// it has committed, so that no transaction waits idle on the file system: a
// run that ends in between leaves the empty directories, as a directory that
// the store does not remove is left.
func sweepPurged(ctx context.Context, db DB, id ids.UUID, blobs Blobs, more func() bool) error {
	gone, err := blobs.DeleteWorkspaceBlobs(ctx, id, more)
	if err != nil {
		return fmt.Errorf("workspace: delete the blobs of deleted workspace %s: %w", id, err)
	}
	if !gone {
		return nil
	}
	var forgot int64
	if err := db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
		var err error
		forgot, err = queries.New(tx).ForgetPurgedWorkspace(ctx, queries.ForgetPurgedWorkspaceParams{
			ID: nullUUID(id), Kept: database.Interval(purgedKept)})
		return err
	}); err != nil {
		return fmt.Errorf("workspace: forget deleted workspace %s: %w", id, err)
	}
	if forgot > 0 {
		blobs.RemoveWorkspaceDirectories(ctx, id)
	}
	return nil
}
