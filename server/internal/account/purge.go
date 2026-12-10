package account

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

// The hard deletion of the accounts whose deletion is pending once their
// grace period has passed (PRD FR-GDPR-02, plan note N118): a job that runs
// every hour and, of each such account, first takes it, which no cancellation
// undoes (queries.TakeAccountDeletion), then deletes its personal-data
// exports' files from the assets' store, which no workspace's orphan
// reconciliation lists, and then, through the maintenance path (§5.4), its row
// (Purger), whose foreign keys delete what was the account's own, and leave
// the content that it wrote to its workspaces, naming no one, which the API
// shows as a former member's, the tombstone (AC1, AC2). The workspaces deleted
// with the account are the workspaces' hard-deletion job's to delete, which
// takes none of them until this job has taken the account.

// purgeInterval is how often the hard-deletion job runs. A run starts within
// this long once an account's grace period has passed, and deletes it, unless
// its deletion fails, when the runs after go on with it; until then nothing
// finds the account but the job.
const purgeInterval = time.Hour

// purgeTimeout is how long a run of the job has before its context is
// cancelled, and purgeBudget how long it starts deleting accounts for, so
// that an account's deletion, which deletes its row in one transaction, has
// the rest of purgeTimeout to end, as the foreign keys that set what the
// account wrote to name no one may update many rows.
const (
	purgeTimeout = 30 * time.Minute
	purgeBudget  = 20 * time.Minute
)

// purgeBatch is how many accounts' IDs a run reads at once.
const purgeBatch = 100

// Purger deletes an account for good through the maintenance path, which the
// server's pool of the maintenance login does (package maintenance), which no
// other package may import.
type Purger interface {
	// PurgeAccount deletes the account id, if the hard-deletion job has taken
	// it, with the accounts of the imported identities that stand for it and
	// the invitations to its address, and records that in the audit log, in
	// one transaction, and reports whether it deleted it.
	PurgeAccount(ctx context.Context, id ids.UUID) (bool, error)
}

// Exports deletes an account's personal-data exports, as package authoring
// does.
type Exports interface {
	// DeleteAccountExports deletes every personal-data export of the account
	// userID, each with its file, the file first.
	DeleteAccountExports(ctx context.Context, userID ids.UUID) error
}

// PurgeOptions are what the hard-deletion job deletes through.
type PurgeOptions struct {
	// Purger deletes an account's row.
	Purger Purger
	// Exports deletes an account's personal-data exports.
	Exports Exports
}

// purge is the hard-deletion job (FR-JOBS-01, FR-GDPR-02).
type purge struct{}

func (purge) Kind() string { return "account_purge" }

// RegisterPurgeJobs registers the hard-deletion job in r, which runs every
// hour. It panics if opts lacks what the job deletes through.
func RegisterPurgeJobs(r *jobs.Registry, opts PurgeOptions) {
	if opts.Purger == nil || opts.Exports == nil {
		panic("account: the hard-deletion job needs the maintenance path and the personal-data exports")
	}
	jobs.Register(r, func(ctx context.Context, job *jobs.Job[purge]) error {
		_, err := Purge(ctx, job.DB, opts.Purger, opts.Exports)
		return err
	})
	jobs.Timeout(r, purge{}, purgeTimeout)
	jobs.Periodic(r, purgeInterval, purge{})
	// Its run deletes for good, so an instance admin does not cancel it (PRD
	// FR-JOBS-02).
	jobs.Uncancellable(r, purge{})
}

// Purge deletes every account whose deletion is pending and whose grace
// period has passed, those that have waited longest first, and every one
// that a run took and did not delete, and returns how many it deleted. Of
// each, it takes it (queries.TakeAccountDeletion), so that its user may no
// longer cancel its deletion, deletes its personal-data exports' files
// (Exports), and only then its row (Purger), so that a run that stops in
// between, as one whose store fails, leaves an account that the next run
// finds again. It goes on past an account that it fails to delete, which the
// next run tries again, so that no account holds back the others, and returns
// the errors joined. It stops starting accounts once it has run for
// purgeBudget, or its server is stopping. So it is safe to repeat.
func Purge(ctx context.Context, db DB, purger Purger, exports Exports) (int, error) {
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
	// tried is never nil, which the query would take for null, and leave
	// every account out.
	tried := []pgtype.UUID{}
	for more() {
		var batch []pgtype.UUID
		if err := db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
			var err error
			batch, err = queries.New(tx).DueAccountDeletions(ctx, queries.DueAccountDeletionsParams{Tried: tried,
				MaxRows: purgeBatch})
			return err
		}); err != nil {
			errs = append(errs, fmt.Errorf("account: list the accounts to delete: %w", err))
			break
		}
		if len(batch) == 0 {
			break
		}
		for _, id := range batch {
			tried = append(tried, id)
			if !more() {
				break
			}
			deleted, err := purgeOne(ctx, db, id.Bytes, purger, exports)
			if deleted {
				purged++
			}
			if err != nil {
				errs = append(errs, err)
			}
		}
	}
	return purged, errors.Join(errs...)
}

// purgeOne deletes the account id, as Purge does, and reports whether it
// deleted its row.
func purgeOne(ctx context.Context, db DB, id ids.UUID, purger Purger, exports Exports) (bool, error) {
	taken := false
	if err := db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		if _, err := q.TakeAccountDeletion(ctx, nullUUID(id)); err != nil {
			return err
		}
		// Taken now, or by a run before, which did not delete it.
		var err error
		taken, err = q.TakenAccountDeletion(ctx, nullUUID(id))
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		return err
	}); err != nil {
		return false, fmt.Errorf("account: take account %s: %w", id, err)
	}
	if !taken {
		// The user cancelled the deletion, or another run deleted it.
		return false, nil
	}
	if err := exports.DeleteAccountExports(ctx, id); err != nil {
		return false, fmt.Errorf("account: delete the personal-data exports of account %s: %w", id, err)
	}
	deleted, err := purger.PurgeAccount(ctx, id)
	if err != nil {
		return false, fmt.Errorf("account: delete account %s: %w", id, err)
	}
	return deleted, nil
}
