package instanceadmin

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/jobs"
)

// failingQueue is a Queue whose Cancel ran its fail, and then failed with
// err, as jobs.Queue.Cancel does once its transaction fails.
type failingQueue struct {
	Queue
	job jobs.Info
	err error
}

func (q failingQueue) Cancel(context.Context, database.Scope, int64,
	func(context.Context, pgx.Tx, jobs.Info) error) (jobs.Info, error) {
	return jobs.Info{}, &jobs.FailedError{Job: q.job, Err: q.err}
}

// TestCancelJobRecordsAFailedCancellation checks that a cancellation whose
// fail ran, but whose transaction then failed, is recorded as a failed
// instance.job_cancel, with the job as it was, as the fail changed what the
// job's user sees, and is answered with the transaction's error.
func TestCancelJobRecordsAFailedCancellation(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	ctx := context.Background()
	admin := ids.New()
	if _, err := d.Admin(t).Exec(ctx, `INSERT INTO "user" (id, email, display_name, is_instance_admin)
		VALUES ($1, $2, 'Sam', true)`, admin, admin.String()+"@example.com"); err != nil {
		t.Fatal(err)
	}
	refused := errors.New("the transaction failed")
	s := New(d.Open(t), Options{Queue: failingQueue{job: jobs.Info{ID: 7, Kind: "export_build",
		State: "running"}, err: refused}})
	if _, err := s.CancelJob(ctx, admin, 7, audit.Client{}); !errors.Is(err, refused) {
		t.Errorf("the failed cancellation: %v, want the transaction's error", err)
	}
	var result, jobID, kind, state string
	if err := d.Admin(t).QueryRow(ctx, `SELECT result, metadata ->> 'job_id', metadata ->> 'kind',
		metadata ->> 'state' FROM audit_entry WHERE action = 'instance.job_cancel' AND actor_user_id = $1`,
		admin).Scan(&result, &jobID, &kind, &state); err != nil {
		t.Fatalf("read the record of the failed cancellation: %v", err)
	}
	if result != "failure" || jobID != "7" || kind != "export_build" || state != "running" {
		t.Errorf("the failed cancellation is recorded as %s of job %s, %s, %s, want a failure of job 7, "+
			"export_build, running", result, jobID, kind, state)
	}
}
