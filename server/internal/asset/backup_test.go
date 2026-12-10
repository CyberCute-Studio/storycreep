package asset

import (
	"context"
	"errors"
	"log/slog"
	"testing"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/blob"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// TestDeletionsWaitForBackup checks that while a backup holds its lock, the
// orphan reconciliation deletes no blob that no row refers to, and the hard
// deletion of a workspace none of its blobs, each leaving them to a run after
// the backup without an error, and DeleteBlob none either, and that once the
// backup has released the lock, each deletes them.
//
// Verifies: FR-DATA-05/AC3
func TestDeletionsWaitForBackup(t *testing.T) {
	ctx := context.Background()
	d := dbtest.New(t)
	d.MarkSetUp(t)
	db := d.Open(t)
	dir := t.TempDir()
	storage := NewStorage(db, StorageOptions{Dir: dir})
	t.Cleanup(func() { _ = storage.Close() })
	s := &Service{db: db, storage: storage, log: slog.New(slog.DiscardHandler)}
	local, err := storage.FinalStore(ctx)
	if err != nil {
		t.Fatal(err)
	}
	orphans, deleted := ids.New(), ids.New()
	put := func(w ids.UUID, b byte) string {
		t.Helper()
		sum := [32]byte{b}
		key := blobKey(w, sum[:], "png")
		if err := local.Put(ctx, key, []byte("x"), MimePNG); err != nil {
			t.Fatal(err)
		}
		age(t, dir, key)
		return key
	}
	stored := func(key string) bool {
		_, err := local.Stat(ctx, key)
		return err == nil
	}
	orphan, workspaceBlob, single := put(orphans, 1), put(deleted, 2), put(orphans, 3)
	always := func() bool { return true }

	conn := dbtest.Connect(t, d.AdminURL)
	locks, err := database.LockForBackup(ctx, conn, nil)
	if err != nil {
		t.Fatal(err)
	}
	cl, err := s.claimStore(ctx, local)
	if err != nil || cl.refused != nil {
		t.Fatalf("claimStore = %v, %v", cl, err)
	}
	if n, err := s.reconcileWorkspace(ctx, local, orphans, cl, always); n != 0 || err != nil || !stored(orphan) {
		t.Errorf("during a backup, the reconciliation deleted %d blobs: %v", n, err)
	}
	run := &WorkspaceBlobs{s: s, store: local, cl: cl}
	if ok, err := run.DeleteWorkspaceBlobs(ctx, deleted, always); ok || err != nil || !stored(workspaceBlob) {
		t.Errorf("during a backup, DeleteWorkspaceBlobs = %t, %v, and the blob is stored: %t", ok, err,
			stored(workspaceBlob))
	}
	if err := DeleteBlob(ctx, db, local, single); !errors.Is(err, database.ErrBackupRunning) || !stored(single) {
		t.Errorf("during a backup, DeleteBlob = %v", err)
	}
	if err := locks.Release(ctx); err != nil {
		t.Fatal(err)
	}

	if n, err := s.reconcileWorkspace(ctx, local, orphans, cl, always); n != 2 || err != nil || stored(orphan) ||
		stored(single) {
		t.Errorf("after the backup, the reconciliation deleted %d blobs: %v", n, err)
	}
	if ok, err := run.DeleteWorkspaceBlobs(ctx, deleted, always); !ok || err != nil || stored(workspaceBlob) {
		t.Errorf("after the backup, DeleteWorkspaceBlobs = %t, %v", ok, err)
	}
}

// slowDeletes is a store whose deletions take wait, as a bucket's may.
type slowDeletes struct {
	blob.Store
	wait time.Duration
}

func (s slowDeletes) Delete(ctx context.Context, key string) error {
	time.Sleep(s.wait)
	return s.Store.Delete(ctx, key)
}

// TestDeleteBlobKeepsSession checks that the transaction of DeleteBlob, which
// waits idle while the store deletes the blob, outlasts an
// idle_in_transaction_session_timeout that an operator set shorter than the
// deletion, which would end the session, and with it the lock that holds a
// backup off, while the deletion went on.
func TestDeleteBlobKeepsSession(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.New(t)
	if _, err := dbtest.Connect(t, d.AdminURL).Exec(ctx, `DO $$ BEGIN
		EXECUTE format('ALTER DATABASE %I SET idle_in_transaction_session_timeout = ''100ms''', current_database());
		END $$`); err != nil {
		t.Fatal(err)
	}
	db := d.Open(t)
	local, err := blob.OpenLocal(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = local.Close() })
	key := blobKey(ids.New(), make([]byte, 32), "png")
	if err := local.Put(ctx, key, []byte("x"), MimePNG); err != nil {
		t.Fatal(err)
	}
	if err := DeleteBlob(ctx, db, slowDeletes{Store: local, wait: time.Second}, key); err != nil {
		t.Fatalf("a deletion slower than the session's idle timeout returned %v", err)
	}
	if _, err := local.Stat(ctx, key); !errors.Is(err, blob.ErrNotFound) {
		t.Errorf("the blob is still stored: %v", err)
	}
}
