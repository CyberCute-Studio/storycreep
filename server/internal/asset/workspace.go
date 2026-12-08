package asset

import (
	"context"
	"errors"
	"fmt"

	"github.com/CyberCute-Studio/storycreep/server/internal/blob"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/jobs"
)

// workspaceDeleteBatch is how many of a workspace's blobs the hard deletion
// lists at once, and deletes before it checks the store's claim again.
const workspaceDeleteBatch = 256

// errBatch ends a listing once it holds a batch.
var errBatch = errors.New("asset: the batch is full")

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
// has time left, and reports whether the store holds none of them any longer,
// once it has removed the prefix's directories too, in a store that keeps
// them. It leaves out a file that no key may name, as one that a NAS's
// indexer adds to the local driver's directory, which is no blob of the
// workspace's, and which the store would refuse to delete, as the S3
// driver's listing leaves out such a key. It deletes only while the store is
// this database's, as the orphan reconciliation does (claimStore), which the
// run claims once, at its first call, and checks before each batch, so that
// it deletes nothing once another database has claimed the store, nor once
// an instance that runs on a copy of this database's files has, and the two
// have found each other's claims; it returns the *OwnerError then, as the
// cancellation of the job that calls it (jobs.Cancel), as the orphan
// reconciliation's run ends, since no attempt of the run would mend it, and
// the next run tries again. The claim cannot tell such a copy from the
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
	for {
		if cl.refused != nil {
			return false, jobs.Cancel(cl.refused)
		}
		if !more() {
			return false, nil
		}
		var keys []string
		err := store.List(ctx, prefix, "", func(i blob.Info) error {
			if blob.CheckKey(i.Key) != nil {
				return nil
			}
			keys = append(keys, i.Key)
			if len(keys) == workspaceDeleteBatch {
				return errBatch
			}
			return nil
		})
		if err != nil && !errors.Is(err, errBatch) {
			return false, fmt.Errorf("asset: list the blobs of workspace %s: %w", workspaceID, err)
		}
		if len(keys) == 0 {
			if r, ok := store.(emptyRemover); ok {
				if err := r.RemoveEmpty(ctx, prefix); err != nil {
					return false, fmt.Errorf("asset: remove the directories of workspace %s: %w", workspaceID, err)
				}
			}
			return true, nil
		}
		if err := w.s.checkClaim(ctx, store, cl); err != nil {
			return false, err
		}
		if cl.refused != nil {
			return false, jobs.Cancel(cl.refused)
		}
		for _, key := range keys {
			if err := store.Delete(ctx, key); err != nil {
				return false, fmt.Errorf("asset: delete the blob %s: %w", key, err)
			}
		}
	}
}
