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
// nothing finds it, as though it were purged already.
const purgeInterval = time.Hour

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
	jobs.Periodic(r, purgeInterval, purge{})
}

// Purge deletes every project whose time in the trash has passed, its
// hard_delete_after, which its workspace's retention of the trash set
// (retention.Settings.TrashDays, FR-GDPR-03), with every
// row of its content, which the cascade of their foreign keys to the project
// deletes, and records each deletion in the audit log, without an actor, and
// returns how many projects it deleted. Of each workspace, the transaction
// of its first project's purge first sets anew when the time in the trash of
// each project that can still be restored ends, from its deletion, as the
// workspace's retention says now, as a change of the retention does at once:
// a project whose deletion committed after a change, which read the retention
// before it, has its time from the change by the next run. It reads the
// retention under the lock of the workspace's row that a change waits for
// (retention.Locked), so that it never sets back the time that a change set
// meanwhile, which it would then purge, and a change waits for that
// transaction alone. It works on each workspace in
// transactions of the workspace (§5.4), one for each project, so that a
// project's purge commits whole, as package sweep runs them, and stops once
// it has run for sweep.Budget, which leaves the projects that it does not
// reach for its next run. It skips a project whose row a transaction has
// locked, as a batch of commands of the project holds it, which the next run
// purges. So it is safe to repeat.
func Purge(ctx context.Context, db sweep.DB) (int, error) {
	more := sweep.Within(sweep.Budget)
	purged := 0
	err := sweep.Workspaces(ctx, db, more, func(workspaceID ids.UUID) error {
		stamped := false
		for more() {
			var done bool
			err := db.InTx(ctx, database.Scope{WorkspaceID: workspaceID}, func(tx pgx.Tx) error {
				q := queries.New(tx)
				if !stamped {
					if err := restamp(ctx, q, workspaceID); err != nil {
						return err
					}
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
			stamped = true
			purged++
		}
		return nil
	})
	return purged, err
}

// restamp sets anew, in q, a transaction of the workspace workspaceID, when
// the time in the trash of each of its projects that can still be restored
// ends, as its retention says, which it reads under the lock of the
// workspace's row (retention.Locked), as Purge does first.
func restamp(ctx context.Context, q *queries.Queries, workspaceID ids.UUID) error {
	kept, err := retention.Locked(ctx, q, workspaceID)
	if err == nil {
		_, err = q.RestampTrashedProjects(ctx, queries.RestampTrashedProjectsParams{
			WorkspaceID: nullUUID(workspaceID), Trash: database.Interval(kept.Trash())})
	}
	if err != nil {
		return fmt.Errorf("project: set anew when the time of the projects in the trash of workspace %s ends: %w",
			workspaceID, err)
	}
	return nil
}
