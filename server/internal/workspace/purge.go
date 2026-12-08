package workspace

import (
	"context"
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
// workspace's identity is (Purger). Cancelling the deletion takes a
// workspace whose grace period has not passed, and the job takes only one
// whose grace period has, so no owner can cancel the deletion of a
// workspace whose blobs the job has begun to delete.

// purgeInterval is how often the hard-deletion job runs. A workspace is
// deleted within this long once its grace period has passed, and until then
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

// Blobs deletes a workspace's blobs from the assets' store, as package
// asset's Service does.
type Blobs interface {
	// DeleteWorkspaceBlobs deletes every blob of the workspace workspaceID,
	// for as long as more reports that the run has time left, and reports
	// whether the store holds none of them any longer.
	DeleteWorkspaceBlobs(ctx context.Context, workspaceID ids.UUID, more func() bool) (bool, error)
}

// PurgeOptions are what the hard-deletion job deletes through.
type PurgeOptions struct {
	// Purger deletes a workspace's rows.
	Purger Purger
	// Blobs returns what deletes a workspace's blobs, reading and writing db,
	// the pool of the job's workers.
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
}

// Purge deletes every workspace whose deletion is pending and whose grace
// period has passed, those that have waited longest first, and returns how
// many it deleted. Of each, it deletes its blobs (Blobs), and only once none
// is left its rows (Purger), and then the blobs that a job of the workspace
// that was running as the deletion began may have stored since, so that the
// rows that name a blob go after it, and a run that stops in between, as one
// whose store fails, or whose time is up, leaves a workspace that the next
// run finds again. It stops starting workspaces once it has run for
// purgeBudget, or its server is stopping, and stops at the first workspace
// whose blobs it cannot delete, as when the store is not this database's, so
// that it does not try every one in vain. So it is safe to repeat.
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
	// tried are the workspaces that the run has tried, which a later listing
	// may find again only if their deletion failed, and which the run does
	// not try again.
	tried := map[ids.UUID]bool{}
	for more() {
		var due []pgtype.UUID
		if err := db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
			var err error
			due, err = queries.New(tx).DueWorkspaceDeletions(ctx, purgeBatch)
			return err
		}); err != nil {
			return purged, fmt.Errorf("workspace: list the workspaces to delete: %w", err)
		}
		fresh := 0
		for _, id := range due {
			if tried[id.Bytes] {
				continue
			}
			tried[id.Bytes] = true
			fresh++
			if !more() {
				return purged, nil
			}
			deleted, done, err := purgeOne(ctx, id.Bytes, purger, blobs, more)
			if err != nil || !done {
				return purged, err
			}
			if deleted {
				purged++
			}
		}
		if fresh == 0 {
			return purged, nil
		}
	}
	return purged, nil
}

// purgeOne deletes the workspace id, as Purge does, and reports whether it
// deleted it, and whether it is done with it: not if more reported that the
// run had no time left before the workspace's blobs were all deleted.
func purgeOne(ctx context.Context, id ids.UUID, purger Purger, blobs Blobs, more func() bool) (deleted, done bool,
	err error) {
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
	if _, err := blobs.DeleteWorkspaceBlobs(ctx, id, func() bool { return ctx.Err() == nil }); err != nil {
		return true, false, fmt.Errorf("workspace: delete the blobs of deleted workspace %s: %w", id, err)
	}
	return true, true, nil
}
