package instanceadmin

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/email"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/jobs"
)

// addAdmin adds an instance admin's account to the database of d, and
// returns its ID.
func addAdmin(t *testing.T, d *dbtest.Database) ids.UUID {
	t.Helper()
	admin := ids.New()
	if _, err := d.Admin(t).Exec(context.Background(), `INSERT INTO "user" (id, email, display_name,
		is_instance_admin) VALUES ($1, $2, 'Sam', true)`, admin, admin.String()+"@example.com"); err != nil {
		t.Fatal(err)
	}
	return admin
}

// leavingMailer is a Mailer whose SMTP server takes every message, and whose
// Deliver then ends the context of the request that asked for it, with
// leave, as a client that leaves once the message has gone does.
type leavingMailer struct {
	leave context.CancelFunc
}

func (leavingMailer) Settings(context.Context) (config.SMTP, bool, error) {
	return config.SMTP{Host: "smtp.example.com", Port: 587}, true, nil
}

func (m leavingMailer) Deliver(context.Context, config.SMTP, email.Message) error {
	m.leave()
	return nil
}

// TestEmailTestIsRecordedOnceSent checks that an email test whose message the
// SMTP server took is recorded in the audit log, though the request's client
// left once it was sent.
func TestEmailTestIsRecordedOnceSent(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	admin := addAdmin(t, d)
	ctx, leave := context.WithCancel(context.Background())
	defer leave()
	s := New(d.Open(t), Options{Mailer: leavingMailer{leave: leave}, Config: &config.Config{}})
	if err := s.TestEmail(ctx, admin, audit.Client{}); err != nil {
		t.Fatalf("the test of a message that was sent before its client left: %v", err)
	}
	var result string
	if err := d.Admin(t).QueryRow(context.Background(), `SELECT result FROM audit_entry
		WHERE action = 'instance.email_test' AND actor_user_id = $1`, admin).Scan(&result); err != nil ||
		result != "success" {
		t.Errorf("the test is recorded as %q, %v, want a success", result, err)
	}
}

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
	admin := addAdmin(t, d)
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
