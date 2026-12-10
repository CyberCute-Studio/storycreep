package asset

import (
	"context"
	"errors"
	"fmt"
	"strconv"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/blob"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/jobs"
)

// workspaceDeleteBatch is how many of a workspace's blobs the hard deletion
// deletes at once, once it has checked the store's claim again.
const workspaceDeleteBatch = 256

// errNoTime ends a listing of a workspace's blobs once the run has no time
// left, and errBatch one whose batch of deletions failed, which says why.
var (
	errNoTime = errors.New("asset: the run has no time left")
	errBatch  = errors.New("asset: the batch of deletions failed")
)

// WorkspaceBlobs deletes workspaces' blobs for one run of the hard deletion
// of workspaces (PRD FR-TEN-05 AC2, FR-ASSET-01 AC3), under one claim of the
// store, which its first deletion makes, as a run of the orphan
// reconciliation does (claimStore), so that a run of each, which start at the
// same moment each hour, record no more tokens than the claim's tolerates.
type WorkspaceBlobs struct {
	s *Service
	// store is the store, and cl the run's claim of it, once a deletion has
	// claimed it.
	store blob.Store
	cl    *claim
}

// WorkspaceBlobs returns what deletes workspaces' blobs for one run of the
// hard deletion of workspaces.
func (s *Service) WorkspaceBlobs() *WorkspaceBlobs {
	return &WorkspaceBlobs{s: s}
}

// emptyRemover is a store that keeps directories, as the local driver does,
// which removes those of a prefix that hold no file (blob.Local.RemoveEmpty).
type emptyRemover interface {
	RemoveEmpty(ctx context.Context, prefix string) error
}

// DeleteWorkspaceBlobs deletes every blob of the workspace workspaceID from
// the instance's store, every one whose key starts with its prefix, the
// assets' files and thumbnails, the exports' archives, and the imports'
// chunks alike, a batch at a time for as long as more reports that the run
// has time left, as one listing of the prefix finds them, and lists it again
// until a listing finds none, and reports whether the store holds none of
// them any longer. It goes on past a blob that the store fails to delete, so
// that one that the store refuses every time keeps no other from being
// deleted, and returns, once the listing has ended, how many failed, and the
// first failure. It leaves out a file that no key may name, as one that a
// NAS's indexer adds to the local driver's directory, which is no blob of the
// workspace's, and which the store would refuse to delete, as the S3 driver's
// listing leaves out such a key. It removes no directory, which a Put under
// the prefix at the same time needs (RemoveWorkspaceDirectories). It deletes
// only while the store is this database's, as the orphan reconciliation does
// (claimStore), which the run claims once, at its first call, and checks
// before each batch, so that it deletes nothing once another database has
// claimed the store, nor once an instance that runs on a copy of this
// database's files has, and the two have found each other's claims; it
// returns the *OwnerError then, as the cancellation of the job that calls it
// (jobs.Cancel), and says so in the server's log, as the orphan
// reconciliation's run ends, since no attempt of the run would mend it, and
// the next run tries again. It deletes nothing while a backup runs, and
// leaves the workspace to a later run, as it does once the run has no time
// left (database.HoldOffBackup). The claim cannot tell such a copy from the
// database that it was copied from until the other claims the store again,
// so a copy that runs before then, as one started on a snapshot while the
// other is stopped, deletes the blobs of a workspace whose deletion it made
// due, which the other may still hold, as its orphan reconciliation deletes
// the files of a project that it purged. An instance whose setup has not
// chosen a store has no blob to delete. So it is safe to repeat.
func (w *WorkspaceBlobs) DeleteWorkspaceBlobs(ctx context.Context, workspaceID ids.UUID, more func() bool) (bool,
	error) {
	if w.store == nil {
		store, err := w.s.storage.FinalStore(ctx)
		switch {
		case errors.Is(err, ErrSetupRequired):
			return true, nil
		case err != nil:
			return false, err
		}
		cl, err := w.s.claimStore(ctx, store)
		if err != nil {
			return false, err
		}
		w.store, w.cl = store, cl
	}
	store, cl := w.store, w.cl
	prefix := workspaceID.String() + "/"
	// keys is the batch that the listing has found, which deleteBatch
	// deletes, once the run has time left, and the claim is still the
	// database's; failed is how many of the listing's blobs the store failed
	// to delete, and failure the first such failure.
	var keys []string
	failed := 0
	var failure error
	deleteBatch := func() error {
		if !more() {
			return errNoTime
		}
		if err := w.s.checkClaim(ctx, store, cl); err != nil {
			return err
		}
		if cl.refused != nil {
			return w.refused(ctx)
		}
		// A blob that the store fails to delete, as one that it refuses every
		// time, keeps none after it from being deleted, as in the orphan
		// reconciliation: the listing goes on, and the next run tries the blob
		// again. The batch's transaction holds a backup off until the store
		// has deleted its blobs (database.HoldOffBackup), and the session's
		// timeouts are those of the reconciliation's batches.
		err := w.s.db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
			q := queries.New(tx)
			if err := q.KeepSession(ctx, strconv.FormatInt(keepSessionIdle.Milliseconds(), 10)); err != nil {
				return fmt.Errorf("asset: set the timeouts of the session: %w", err)
			}
			if err := database.HoldOffBackup(ctx, tx); err != nil {
				return err
			}
			for _, key := range keys {
				if err := store.Delete(ctx, key); err != nil {
					if ctx.Err() != nil {
						return fmt.Errorf("asset: delete the blob %s: %w", key, err)
					}
					if failed++; failure == nil {
						failure = fmt.Errorf("asset: delete the blob %s: %w", key, err)
					}
				}
			}
			return nil
		})
		switch {
		case errors.Is(err, database.ErrBackupRunning):
			// The run deletes no more, and leaves the workspace to a run after
			// the backup, as one that has no time left does.
			return errNoTime
		case err != nil:
			return err
		}
		keys = keys[:0]
		return nil
	}
	for {
		if cl.refused != nil {
			return false, w.refused(ctx)
		}
		if !more() {
			return false, nil
		}
		// A listing deletes each batch as it finds it, rather than lists the
		// prefix anew for each, so that the deletion of a workspace of many
		// blobs reads the local driver's directory of them once a listing,
		// rather than once a batch; the next listing finds those that a job
		// stored meanwhile.
		keys = keys[:0]
		found := false
		var stop error
		err := store.List(ctx, prefix, "", func(i blob.Info) error {
			if blob.CheckKey(i.Key) != nil {
				return nil
			}
			found = true
			keys = append(keys, i.Key)
			if len(keys) < workspaceDeleteBatch {
				return nil
			}
			if stop = deleteBatch(); stop != nil {
				return errBatch
			}
			return nil
		})
		if err != nil && stop == nil {
			return false, errors.Join(fmt.Errorf("asset: list the blobs of workspace %s: %w", workspaceID, err), failure)
		}
		if stop == nil && len(keys) > 0 {
			stop = deleteBatch()
		}
		switch {
		case errors.Is(stop, errNoTime) && failure == nil:
			return false, nil
		case stop != nil && !errors.Is(stop, errNoTime):
			return false, stop
		case failure != nil:
			// The next listing would find the blobs that failed again.
			return false, fmt.Errorf("asset: %d of the blobs of workspace %s were not deleted, the first: %w", failed,
				workspaceID, failure)
		case !found:
			return true, nil
		}
	}
}

// refused returns the cancellation of the job whose run's claim of the store
// is refused, and says so in the server's log, as the orphan reconciliation
// does, since River logs a cancelled job's error only at its debug level: the
// operator learns why the hard deletion deletes no workspace.
func (w *WorkspaceBlobs) refused(ctx context.Context) error {
	w.s.log.WarnContext(ctx, "the hard deletion of workspaces deletes none of them, nor their files, because "+
		"this database does not hold the claim of the assets' store", "error", w.cl.refused)
	return jobs.Cancel(w.cl.refused)
}

// RemoveWorkspaceDirectories removes the directories of the workspace
// workspaceID's prefix that hold no file, in a store that keeps directories,
// as the local driver does (blob.Local.RemoveEmpty), once DeleteWorkspaceBlobs
// has reported in the run that the store holds none of its blobs, and nothing
// stores under the prefix any longer, as once the hard deletion has forgotten
// the workspace: a Put under it at the same time may find its directory
// removed, and fail. It does what it can, so that no directory keeps a
// workspace from being deleted, nor forgotten: a directory that still holds a
// file, as one that no key may name, which a NAS's indexer adds, and
// DeleteWorkspaceBlobs leaves, stays without a word in the log; one that the
// store fails to remove, as one in a directory of another user's, stays, and
// the server's log says why.
func (w *WorkspaceBlobs) RemoveWorkspaceDirectories(ctx context.Context, workspaceID ids.UUID) {
	r, ok := w.store.(emptyRemover)
	if !ok || w.cl == nil || w.cl.refused != nil {
		return
	}
	if err := r.RemoveEmpty(ctx, workspaceID.String()+"/"); err != nil && ctx.Err() == nil {
		w.s.log.WarnContext(ctx, "the hard deletion of workspaces leaves directories of a deleted workspace in "+
			"the assets' store, which hold no file of it, as the store does not remove them", "workspace",
			workspaceID.String(), "error", err)
	}
}
