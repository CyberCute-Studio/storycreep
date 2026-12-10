package asset

import (
	"context"
	"fmt"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/blob"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
)

// DeleteBlob deletes the blob of key from store in a transaction of db that
// holds a backup off until the store has deleted it, or returns
// database.ErrBackupRunning, deleting nothing, while a backup runs
// (database.HoldOffBackup), which its caller leaves to a later attempt, as it
// does a deletion that the store fails. Every deletion of a blob of the
// assets' store goes through it, but those of the orphan reconciliation and
// of the hard deletion of workspaces, whose batches hold a backup off
// themselves, so that a backup finds every blob that a row of its snapshot of
// the database refers to, an export's archive or an upload's chunk as much as
// an asset's file, however long it takes to copy them (PRD FR-DATA-05 AC3).
// The transaction waits idle while the store deletes the blob, so it sets the
// session's timeouts as the batches do (queries.KeepSession), which an
// operator may set short enough to end the session, and with it the lock,
// while the deletion goes on.
func DeleteBlob(ctx context.Context, db DB, store blob.Store, key string) error {
	return db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
		if err := queries.New(tx).KeepSession(ctx, strconv.FormatInt(keepSessionIdle.Milliseconds(), 10)); err != nil {
			return fmt.Errorf("asset: set the timeouts of the session: %w", err)
		}
		if err := database.HoldOffBackup(ctx, tx); err != nil {
			return err
		}
		return store.Delete(ctx, key)
	})
}

// Owner is what a store's owner blob, OwnerKey, says (claimStore).
type Owner struct {
	// Found is set if the store has the blob.
	Found bool
	// Identity is the identity of the database that claimed the store
	// (queries.DatabaseIdentity), and Token the token that it recorded, or ""
	// for a blob that names none.
	Identity, Token string
	// Written is when the blob was last written.
	Written time.Time
}

// Fresh reports whether the database that o names claimed the store within
// the week, after which another database's orphan reconciliation takes the
// store over (ownerTakeover).
func (o Owner) Fresh() bool {
	return o.Found && o.Identity != "" && time.Since(o.Written) < ownerTakeover
}

// ReadOwner reads the store's owner blob.
func ReadOwner(ctx context.Context, store blob.Store) (Owner, error) {
	o, err := readOwner(ctx, store)
	if err != nil {
		return Owner{}, err
	}
	return Owner{Found: o.found, Identity: o.identity, Token: o.token, Written: o.written}, nil
}

// OwnerContent is what the store's owner blob holds once the database whose
// identity it is has claimed the store with token, as the orphan
// reconciliation writes it (claimStore), and `storycreep restore` writes it
// for the restored database, which records token as its last claim
// (queries.ClaimRestoredStore).
func OwnerContent(identity, token string) []byte {
	return []byte(identity + " " + token + "\n")
}
