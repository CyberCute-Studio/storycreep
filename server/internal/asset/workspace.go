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

// DeleteWorkspaceBlobs deletes every blob of the workspace workspaceID from
// the instance's store, every one whose key starts with its prefix, the
// assets' files and thumbnails, the exports' archives, and the imports'
// chunks alike, for the workspace's hard deletion (PRD FR-TEN-05 AC2,
// FR-ASSET-01 AC3), a batch at a time for as long as more reports that the
// run has time left, and reports whether the store holds none of them any
// longer. It deletes only while the store is this database's, as the orphan
// reconciliation does (claimStore), which it checks before each batch, so
// that an instance that runs on a copy of another's database, or another
// database that shares its store, never deletes the files that the other
// stores; it returns the *OwnerError then, as the cancellation of the job
// that calls it (jobs.Cancel), as the orphan reconciliation's run ends, since
// no attempt of the run would mend it, and the next run tries again. An
// instance whose setup has not chosen a store has no blob to delete. So it
// is safe to repeat.
func (s *Service) DeleteWorkspaceBlobs(ctx context.Context, workspaceID ids.UUID, more func() bool) (bool, error) {
	store, err := s.storage.FinalStore(ctx)
	switch {
	case errors.Is(err, ErrSetupRequired):
		return true, nil
	case err != nil:
		return false, err
	}
	cl, err := s.claimStore(ctx, store)
	if err != nil {
		return false, err
	}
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
			return true, nil
		}
		if err := s.checkClaim(ctx, store, cl); err != nil {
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
