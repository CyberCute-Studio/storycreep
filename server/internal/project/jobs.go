package project

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/jobs"
	"github.com/CyberCute-Studio/storycreep/server/internal/retention"
	"github.com/CyberCute-Studio/storycreep/server/internal/sweep"
)

// purgeInterval is how often the purge job runs. A project in the trash is
// purged within this long once its time there has passed, and until then
// nothing finds it, as though it were purged already, unless a longer
// retention of the trash, set meanwhile, makes its time end later
// (workspace.Service.Update).
const purgeInterval = time.Hour

// purgeTimeout is how long a run of the job has before its context is
// cancelled, rather than a minute, and purgeBudget how long it starts
// purging projects for, so that a project's purge, which deletes its row in
// one statement whose cascade deletes every row of its content, has the rest
// of purgeTimeout to end, however large the project: with a minute, a project
// whose cascade took longer would be rolled back on every run, never purged,
// and would keep its workspace's later projects in the trash behind it, which
// the purge takes in the order of their times.
const (
	purgeTimeout = 30 * time.Minute
	purgeBudget  = 20 * time.Minute
)

// purge is the job that purges the projects whose time in the trash has
// passed (FR-JOBS-01, FR-PROJ-01 AC3).
type purge struct{}

func (purge) Kind() string { return "project_purge" }

// RegisterJobs registers the purge job in r, which runs every hour, and logs
// in log what each run deleted, as each retention job does (FR-GDPR-03).
func RegisterJobs(r *jobs.Registry, log *slog.Logger) {
	jobs.Register(r, func(ctx context.Context, job *jobs.Job[purge]) error {
		n, err := Purge(ctx, job.DB)
		log.InfoContext(ctx, "purged the workspaces' trash", "job", purge{}.Kind(), "projects", n,
			"failed", err != nil)
		return err
	})
	jobs.Timeout(r, purge{}, purgeTimeout)
	jobs.Periodic(r, purgeInterval, purge{})
	// Its run deletes for good, so an instance admin does not cancel it (PRD
	// FR-JOBS-02).
	jobs.Uncancellable(r, purge{})
}

// Purge deletes every project whose time in the trash has passed, its
// hard_delete_after, which its workspace's retention of the trash set
// (retention.Settings.TrashDays, FR-GDPR-03), with every row of its content,
// which the cascade of their foreign keys to the project deletes, and records
// each deletion in the audit log, without an actor, and returns how many
// projects it deleted. Of each workspace, it first sets anew when the time in
// the trash of each project in the trash ends, from its deletion, as the
// workspace's retention says now, as a change of the retention does at once: a
// project whose deletion committed after a change, which read the retention
// before it, has its time from the change by the next run, long before that
// time passes, as the trash keeps a project for a day at least, or, if no run
// came before its time passed, by the first that does, before it purges
// anything; and so does a project whose row a purge that did not commit held
// while a change passed over it. It does so in a transaction of its own, which
// reads the retention under the lock of the workspace's row that a change
// waits for (retention.Locked), so that it never sets back the time that a
// change set meanwhile, which it would then purge, and a change waits for that
// transaction alone, and not for a project's purge, whose cascade may take
// long; it passes over a workspace whose deletion is due, which its hard
// deletion deletes whole. It works on each workspace in transactions of the
// workspace (§5.4), one for each project, so that a project's purge commits
// whole, which switches off the timeouts that an operator may set on a
// statement, on a wait for a lock, and on a transaction
// (queries.KeepLongStatements), so that only the job's own time ends a large
// project's cascade, as package sweep runs them, and stops starting them once
// it has run for purgeBudget, or its server is stopping, which leaves the
// projects that it does not reach for its next run. It skips a project whose
// row a transaction has locked, as a batch of commands of the project holds
// it, which the next run purges. So it is safe to repeat.
func Purge(ctx context.Context, db sweep.DB) (int, error) {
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
	err := sweep.Workspaces(ctx, db, more, func(workspaceID ids.UUID) error {
		kept := false
		if err := db.InTx(ctx, database.Scope{WorkspaceID: workspaceID}, func(tx pgx.Tx) error {
			var err error
			kept, err = restamp(ctx, queries.New(tx), workspaceID)
			return err
		}); err != nil || !kept {
			return err
		}
		for more() {
			var done bool
			err := db.InTx(ctx, database.Scope{WorkspaceID: workspaceID}, func(tx pgx.Tx) error {
				q := queries.New(tx)
				if err := q.KeepLongStatements(ctx); err != nil {
					return fmt.Errorf("project: switch off the timeouts of the purge's transaction: %w", err)
				}
				id, err := q.PurgeProject(ctx, nullUUID(workspaceID))
				switch {
				case errors.Is(err, pgx.ErrNoRows):
					done = true
					return nil
				case err != nil:
					return fmt.Errorf("project: purge a project of workspace %s: %w", workspaceID, err)
				}
				return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionProjectPurge, WorkspaceID: workspaceID,
					SubjectID: id.Bytes, Result: audit.ResultSuccess})
			})
			if err != nil || done {
				return err
			}
			purged++
		}
		return nil
	})
	return purged, err
}

// restamp sets anew, in q, a transaction of the workspace workspaceID, when
// the time in the trash of each of its projects in the trash ends, those whose
// time has passed among them (queries.RestampTrashedProjects), as its
// retention says, which it reads under the lock of the workspace's row
// (retention.Locked), as Purge does first, and reports false, having set
// none, if the workspace no longer exists, or its deletion is due, which its
// hard deletion deletes whole, and which Purge passes over then.
func restamp(ctx context.Context, q *queries.Queries, workspaceID ids.UUID) (bool, error) {
	kept, ok, err := retention.Locked(ctx, q, workspaceID)
	if err == nil && ok {
		_, err = q.RestampTrashedProjects(ctx, queries.RestampTrashedProjectsParams{
			WorkspaceID: nullUUID(workspaceID), Trash: database.Interval(kept.Trash())})
	}
	if err != nil {
		return false, fmt.Errorf("project: set anew when the time of the projects in the trash of workspace %s "+
			"ends: %w", workspaceID, err)
	}
	return ok, nil
}
