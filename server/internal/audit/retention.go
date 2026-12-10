package audit

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/jobs"
	"github.com/CyberCute-Studio/storycreep/server/internal/sweep"
)

// The audit log's retention (PRD FR-TEN-07, FR-GDPR-03, §9.6, plan note
// N119): a job that runs every hour deletes the entries that are older than
// the instance's retention of the log, STORYCREEP_AUDIT_RETENTION_DAYS, of
// every workspace, of none, as a sign-in's, and of the workspaces deleted for
// good, whose entries outlive them until then (FR-TEN-05 AC2). It is the one
// deletion of the log, which the application may neither change nor delete
// (FR-TEN-07 AC1), so it deletes through the maintenance path (§5.4), whose
// role alone may, and records each of its deletions in an entry of its own,
// as the maintenance run that it is (ActionAuditRetention).

// retentionInterval is how often the retention job runs, so that an entry is
// deleted within this long once it is older than the retention.
const retentionInterval = time.Hour

// retentionRows is how many entries the retention job deletes in a
// transaction at most, so that a transaction takes about as long however
// many entries are due at once, as on the first run after the retention is
// shortened.
const retentionRows = 10000

// retentionJob is the audit log's retention job (FR-JOBS-01).
type retentionJob struct{}

func (retentionJob) Kind() string { return "audit_retention" }

// Pruner deletes the old entries of the audit log through the maintenance
// path, as the server's pool of the maintenance login does (package
// maintenance), which no other package may import.
type Pruner interface {
	// PruneAuditLog deletes, in one transaction, at most maxRows of the
	// entries of the audit log that were recorded more than days days of 24
	// hours before the transaction started, of every workspace and of none,
	// the oldest first, and records that in an entry of its own if it
	// deleted any (ActionAuditRetention), and returns how many it deleted.
	PruneAuditLog(ctx context.Context, days, maxRows int) (int64, error)
}

// RetentionOptions configure the retention job.
type RetentionOptions struct {
	// Pruner deletes the entries. It is required.
	Pruner Pruner
	// Days is how many days the log keeps an entry, as
	// STORYCREEP_AUDIT_RETENTION_DAYS says. It is required.
	Days int
	// Log is where each run logs what it deleted, as each retention job
	// does (FR-GDPR-03). It is required.
	Log *slog.Logger
}

// RegisterRetentionJobs registers the retention job in r, which runs every
// hour. It panics if opts lacks what the job needs.
func RegisterRetentionJobs(r *jobs.Registry, opts RetentionOptions) {
	if opts.Pruner == nil || opts.Days <= 0 || opts.Log == nil {
		panic("audit: the retention job needs the maintenance path, the retention, and a log")
	}
	jobs.Register(r, func(ctx context.Context, _ *jobs.Job[retentionJob]) error {
		n, err := Prune(ctx, opts.Pruner, opts.Days)
		opts.Log.InfoContext(ctx, "deleted the audit log's entries older than its retention",
			"job", retentionJob{}.Kind(), "rows", n, "retention_days", opts.Days, "failed", err != nil)
		return err
	})
	jobs.Periodic(r, retentionInterval, retentionJob{})
	// It is a retention job of FR-GDPR-03, whose run deletes for good, so an
	// instance admin does not cancel it (PRD FR-JOBS-02).
	jobs.Uncancellable(r, retentionJob{})
}

// Prune deletes the entries of the audit log that are older than days days
// of 24 hours, as of each of its transactions, through pruner, retentionRows
// at a time, until a transaction finds fewer, and returns how many it
// deleted. It stops starting transactions once it has run for sweep.Budget,
// or its server is stopping, which leaves the entries that it does not reach
// for the next run. So it is safe to repeat.
func Prune(ctx context.Context, pruner Pruner, days int) (int64, error) {
	within, stopping := sweep.Within(sweep.Budget), jobs.Stopping(ctx)
	var pruned int64
	for {
		select {
		case <-stopping:
			return pruned, nil
		default:
		}
		if !within() {
			return pruned, nil
		}
		if err := ctx.Err(); err != nil {
			return pruned, err
		}
		n, err := pruner.PruneAuditLog(ctx, days, retentionRows)
		if err != nil {
			return pruned, fmt.Errorf("audit: delete the entries older than %d days: %w", days, err)
		}
		pruned += n
		if n < retentionRows {
			return pruned, nil
		}
	}
}
