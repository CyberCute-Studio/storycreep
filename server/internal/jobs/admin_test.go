package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/riverqueue/river/rivertype"

	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
)

// recordFn returns a record function of Retry and Cancel that counts its
// calls in n, and keeps the job that it was given in before.
func recordFn(n *atomic.Int32, before *Info) func(context.Context, pgx.Tx, Info) error {
	return func(_ context.Context, _ pgx.Tx, b Info) error {
		n.Add(1)
		*before = b
		return nil
	}
}

// retry is Retry in a transaction of its own.
func retry(t *testing.T, q *Queue, db *database.DB, id int64, record func(context.Context, pgx.Tx, Info) error) (
	Info, error) {
	t.Helper()
	var job Info
	err := db.InTx(context.Background(), database.Scope{}, func(tx pgx.Tx) error {
		var err error
		job, err = q.Retry(context.Background(), tx, id, record)
		return err
	})
	return job, err
}

// list is List, of at most 10 jobs, in a transaction of its own.
func list(t *testing.T, q *Queue, db *database.DB, f Filter, before int64) ([]Info, error) {
	t.Helper()
	var out []Info
	err := db.InTx(context.Background(), database.Scope{}, func(tx pgx.Tx) error {
		var err error
		out, err = q.List(context.Background(), tx, f, before, 10)
		return err
	})
	return out, err
}

// TestRetryRunsTheJobAgainOnce checks that an admin's retry of a dead job
// makes the same job run again once, with one more attempt, and that a retry
// of a job that waits, runs, or completed is refused, so that no retry runs a
// job twice.
//
// Verifies: FR-JOBS-02/AC2
func TestRetryRunsTheJobAgainOnce(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	var runs atomic.Int32
	var fail atomic.Bool
	fail.Store(true)
	release := make(chan struct{})
	Register(reg, func(_ context.Context, job *Job[recordArgs]) error {
		runs.Add(1)
		if fail.Load() {
			return errors.New("the attempt failed")
		}
		<-release
		return nil
	})
	q, db := open(t, d, reg, true)
	e := enqueue(t, q, db, recordArgs{N: 1}, &EnqueueOptions{MaxAttempts: 2})
	waitForState(t, q, e.ID, rivertype.JobStateDiscarded)
	if n := runs.Load(); n != 2 {
		t.Fatalf("the job ran %d times before it was discarded, want 2", n)
	}
	dead, err := q.Job(context.Background(), database.Scope{}, e.ID)
	if err != nil {
		t.Fatal(err)
	}
	if dead.Category != CategoryDead || !dead.Retryable || dead.Cancellable || dead.LastError != "the attempt failed" {
		t.Errorf("the dead job is %+v", dead)
	}

	fail.Store(false)
	var recorded atomic.Int32
	var before Info
	job, err := retry(t, q, db, e.ID, recordFn(&recorded, &before))
	if err != nil {
		t.Fatal(err)
	}
	if job.ID != e.ID || job.State != string(rivertype.JobStateAvailable) || job.MaxAttempts != 3 {
		t.Errorf("the retried job is %+v, want job %d available with 3 attempts", job, e.ID)
	}
	if recorded.Load() != 1 || before.State != string(rivertype.JobStateDiscarded) {
		t.Errorf("the retry recorded %d times, with the job %+v", recorded.Load(), before)
	}
	waitForState(t, q, e.ID, rivertype.JobStateRunning)
	// A retry of the job while it runs, or once it completed, is refused.
	if _, err := retry(t, q, db, e.ID, recordFn(&recorded, &before)); !errors.Is(err, ErrNotRetryable) {
		t.Errorf("retry a running job: %v, want ErrNotRetryable", err)
	}
	close(release)
	waitForState(t, q, e.ID, rivertype.JobStateCompleted)
	if _, err := retry(t, q, db, e.ID, recordFn(&recorded, &before)); !errors.Is(err, ErrNotRetryable) {
		t.Errorf("retry a completed job: %v, want ErrNotRetryable", err)
	}
	if n := runs.Load(); n != 3 {
		t.Errorf("the job ran %d times, want 3: twice, and once more for the retry", n)
	}
	if recorded.Load() != 1 {
		t.Errorf("the refused retries recorded %d times in all, want the first alone", recorded.Load())
	}
	var rows int
	if err := d.Admin(t).QueryRow(context.Background(), "SELECT count(*) FROM river_job").Scan(&rows); err != nil {
		t.Fatal(err)
	}
	if rows != 1 {
		t.Errorf("the queue holds %d jobs, want the one", rows)
	}
}

// TestRetryRefusesADuplicate checks that a retry of a dead job of a unique
// kind, whose equal job waits, is refused, and leaves the transaction usable.
//
// Verifies: FR-JOBS-02/AC2
func TestRetryRefusesADuplicate(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
	q, db := open(t, d, reg, false)
	dead := enqueue(t, q, db, recordArgs{N: 1}, &EnqueueOptions{Unique: true})
	if _, err := d.Admin(t).Exec(context.Background(), `UPDATE river_job SET state = 'discarded',
		finalized_at = now() WHERE id = $1`, dead.ID); err != nil {
		t.Fatal(err)
	}
	waiting := enqueue(t, q, db, recordArgs{N: 1}, &EnqueueOptions{Unique: true})
	if waiting.Duplicate || waiting.ID == dead.ID {
		t.Fatalf("the equal job was not enqueued: %+v", waiting)
	}
	var recorded atomic.Int32
	var before Info
	err := db.InTx(context.Background(), database.Scope{}, func(tx pgx.Tx) error {
		if _, err := q.Retry(context.Background(), tx, dead.ID, recordFn(&recorded, &before)); !errors.Is(err,
			ErrDuplicate) {
			t.Errorf("retry: %v, want ErrDuplicate", err)
		}
		// The transaction still works.
		_, err := tx.Exec(context.Background(), "SELECT 1")
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	job, err := q.Job(context.Background(), database.Scope{}, dead.ID)
	if err != nil {
		t.Fatal(err)
	}
	if job.State != string(rivertype.JobStateDiscarded) || recorded.Load() != 0 {
		t.Errorf("the refused retry left the job %s, and recorded %d times", job.State, recorded.Load())
	}
}

// TestRetryReadsTheJobOnceLocked checks that a retry waits for a change of
// the job's row that another transaction holds, as a worker's completion of
// it, and then reads the job as that change left it, so that it does not run
// a job that completed meanwhile again, which River's retry would do.
//
// Verifies: FR-JOBS-02/AC2
func TestRetryReadsTheJobOnceLocked(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
	q, db := open(t, d, reg, false)
	ctx := context.Background()
	e := enqueue(t, q, db, recordArgs{N: 1}, nil)
	admin := d.Admin(t)
	if _, err := admin.Exec(ctx, `UPDATE river_job SET state = 'retryable', attempt = 1,
		scheduled_at = now() - interval '1 second' WHERE id = $1`, e.ID); err != nil {
		t.Fatal(err)
	}
	// A worker that ran the job completes it, in a transaction that holds
	// its row while the retry asks for it.
	worker, err := d.Admin(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = worker.Rollback(ctx) }()
	if _, err := worker.Exec(ctx, `UPDATE river_job SET state = 'completed', finalized_at = now()
		WHERE id = $1`, e.ID); err != nil {
		t.Fatal(err)
	}
	var recorded atomic.Int32
	var before Info
	done := make(chan error, 1)
	go func() {
		_, err := retry(t, q, db, e.ID, recordFn(&recorded, &before))
		done <- err
	}()
	select {
	case err := <-done:
		t.Fatalf("the retry did not wait for the worker's transaction: %v", err)
	case <-time.After(300 * time.Millisecond):
	}
	if err := worker.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-done; !errors.Is(err, ErrNotRetryable) {
		t.Errorf("retry a job that completed meanwhile: %v, want ErrNotRetryable", err)
	}
	var state string
	if err := admin.QueryRow(ctx, `SELECT state::text FROM river_job WHERE id = $1`, e.ID).Scan(&state); err != nil {
		t.Fatal(err)
	}
	if state != string(rivertype.JobStateCompleted) || recorded.Load() != 0 {
		t.Errorf("the refused retry left the job %s, and recorded %d times", state, recorded.Load())
	}
}

// TestCancelFailsTheRecord checks that a cancellation of a job that waits, or
// runs, fails its kind's record first, with the job's arguments, and ends the
// job cancelled; and that a job of an uncancellable kind, or one that has
// finished, is not cancelled.
func TestCancelFailsTheRecord(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	started := make(chan struct{}, 1)
	Register(reg, func(ctx context.Context, job *Job[recordArgs]) error {
		if job.Args.N == 0 {
			return nil
		}
		started <- struct{}{}
		<-ctx.Done()
		return ctx.Err()
	})
	Register(reg, func(context.Context, *Job[failArgs]) error { return nil })
	var failed []int
	OnCancel(reg, func(_ context.Context, db *database.DB, args recordArgs) error {
		if db == nil {
			t.Error("the fail got no database")
		}
		failed = append(failed, args.N)
		return nil
	})
	Uncancellable(reg, failArgs{})
	q, db := open(t, d, reg, true)
	ctx := context.Background()
	scope := database.Scope{}

	// One that waits, as one scheduled for later.
	later := enqueue(t, q, db, recordArgs{N: 1}, &EnqueueOptions{At: time.Now().Add(time.Hour)})
	var recorded atomic.Int32
	var before Info
	job, err := q.Cancel(ctx, scope, later.ID, recordFn(&recorded, &before))
	if err != nil {
		t.Fatal(err)
	}
	if job.State != string(rivertype.JobStateCancelled) || before.State != string(rivertype.JobStateScheduled) {
		t.Errorf("the cancelled job is %s, and was %s", job.State, before.State)
	}

	// One that runs.
	running := enqueue(t, q, db, recordArgs{N: 2}, nil)
	receive(t, started)
	if _, err := q.Cancel(ctx, scope, running.ID, recordFn(&recorded, &before)); err != nil {
		t.Fatal(err)
	}
	waitForState(t, q, running.ID, rivertype.JobStateCancelled)
	if len(failed) != 2 || failed[0] != 1 || failed[1] != 2 || recorded.Load() != 2 {
		t.Errorf("the cancellations failed the records %v, and recorded %d times", failed, recorded.Load())
	}

	// One that has finished, and one of a kind that is never cancelled.
	done := enqueue(t, q, db, recordArgs{N: 0}, nil)
	waitForState(t, q, done.ID, rivertype.JobStateCompleted)
	if _, err := q.Cancel(ctx, scope, done.ID, recordFn(&recorded, &before)); !errors.Is(err, ErrNotCancellable) {
		t.Errorf("cancel a completed job: %v, want ErrNotCancellable", err)
	}
	kept := enqueue(t, q, db, failArgs{}, &EnqueueOptions{At: time.Now().Add(time.Hour)})
	info, err := q.Job(ctx, scope, kept.ID)
	if err != nil {
		t.Fatal(err)
	}
	if info.Cancellable {
		t.Error("a job of an uncancellable kind says it is cancellable")
	}
	if _, err := q.Cancel(ctx, scope, kept.ID, recordFn(&recorded, &before)); !errors.Is(err, ErrNotCancellable) {
		t.Errorf("cancel an uncancellable job: %v, want ErrNotCancellable", err)
	}
	if _, err := q.Cancel(ctx, scope, 1<<40, recordFn(&recorded, &before)); !errors.Is(err, ErrJobNotFound) {
		t.Errorf("cancel a job that does not exist: %v, want ErrJobNotFound", err)
	}
	if len(failed) != 2 || recorded.Load() != 2 {
		t.Errorf("the refused cancellations failed records %v, and recorded %d times", failed, recorded.Load())
	}
}

// TestCancelRecordsAFailOfAJobThatFinished checks that a cancellation whose
// fail ran, and whose job then finished before the cancellation reached it,
// as one whose work found its record failed, is answered with the job as it
// is, and recorded, as the fail changed what the job's user sees; and that a
// job of a kind without a fail that finished so is not cancelled, and not
// recorded.
func TestCancelRecordsAFailOfAJobThatFinished(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
	Register(reg, func(context.Context, *Job[failArgs]) error { return nil })
	admin := d.Admin(t)
	ctx := context.Background()
	// finish completes the job id, as its work would once it found its
	// record failed.
	finish := func(id int64) {
		t.Helper()
		if _, err := admin.Exec(ctx, `UPDATE river_job SET state = 'completed', finalized_at = now()
			WHERE id = $1`, id); err != nil {
			t.Fatal(err)
		}
	}
	var failing atomic.Int64
	OnCancel(reg, func(context.Context, *database.DB, recordArgs) error {
		finish(failing.Load())
		return nil
	})
	q, db := open(t, d, reg, false)
	scope := database.Scope{}

	e := enqueue(t, q, db, recordArgs{N: 1}, &EnqueueOptions{At: time.Now().Add(time.Hour)})
	failing.Store(e.ID)
	var recorded atomic.Int32
	var before Info
	job, err := q.Cancel(ctx, scope, e.ID, recordFn(&recorded, &before))
	if err != nil {
		t.Fatalf("cancel a job that finished once its record was failed: %v", err)
	}
	if job.State != string(rivertype.JobStateCompleted) || before.State != string(rivertype.JobStateScheduled) ||
		recorded.Load() != 1 {
		t.Errorf("the job is %s, was %s, and the cancellation recorded %d times, want completed, scheduled, "+
			"and once", job.State, before.State, recorded.Load())
	}

	// A kind without a fail, whose job finishes between the read and the
	// cancellation, as its work completes it, or another cancellation
	// cancels it: the record function, which runs in the cancellation's
	// transaction, never runs, as the cancellation is refused first.
	for _, state := range []rivertype.JobState{rivertype.JobStateCompleted, rivertype.JobStateCancelled} {
		other := enqueue(t, q, db, failArgs{}, &EnqueueOptions{At: time.Now().Add(time.Hour)})
		hold, err := admin.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := hold.Exec(ctx, `UPDATE river_job SET state = $2, finalized_at = now() WHERE id = $1`,
			other.ID, string(state)); err != nil {
			_ = hold.Rollback(ctx)
			t.Fatal(err)
		}
		done := make(chan error, 1)
		go func() {
			_, err := q.Cancel(ctx, scope, other.ID, recordFn(&recorded, &before))
			done <- err
		}()
		// The cancellation reads the job as scheduled, and then waits for the
		// transaction that finishes it.
		for waiting := 0; waiting == 0; {
			if err := admin.QueryRow(ctx, `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()
				AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`).Scan(&waiting); err != nil {
				_ = hold.Rollback(ctx)
				t.Fatal(err)
			}
			select {
			case err := <-done:
				_ = hold.Rollback(ctx)
				t.Fatalf("the cancellation ended before the job was %s: %v", state, err)
			case <-time.After(10 * time.Millisecond):
			}
		}
		if err := hold.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		if err := <-done; !errors.Is(err, ErrNotCancellable) {
			t.Errorf("cancel a job without a fail that was %s meanwhile: %v, want ErrNotCancellable", state, err)
		}
	}
	if recorded.Load() != 1 {
		t.Errorf("the refused cancellations recorded, %d times in all", recorded.Load())
	}
}

// TestCancelRefusesARepeatWhileTheJobRuns checks that a job that runs, whose
// cancellation has been asked for already, which ends it once its work
// returns, is no longer cancellable, and that its cancellation is refused,
// and not recorded, also where another cancellation asked for it between the
// read and the lock of the job's row.
func TestCancelRefusesARepeatWhileTheJobRuns(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	Register(reg, func(context.Context, *Job[failArgs]) error { return nil })
	admin := d.Admin(t)
	ctx := context.Background()
	q, db := open(t, d, reg, false)
	scope := database.Scope{}
	// run makes the job id run, as a worker takes it, whose work then runs
	// on, as one that does not stop at its context's end does.
	run := func(id int64) {
		t.Helper()
		if _, err := admin.Exec(ctx, `UPDATE river_job SET state = 'running', attempt = 1, attempted_at = now()
			WHERE id = $1`, id); err != nil {
			t.Fatal(err)
		}
	}

	e := enqueue(t, q, db, failArgs{}, nil)
	run(e.ID)
	var recorded atomic.Int32
	var before Info
	job, err := q.Cancel(ctx, scope, e.ID, recordFn(&recorded, &before))
	if err != nil {
		t.Fatal(err)
	}
	if job.State != string(rivertype.JobStateRunning) || job.Cancellable || !before.Cancellable {
		t.Errorf("the job whose cancellation was asked for is %+v, and was %+v", job, before)
	}
	if read, err := q.Job(ctx, scope, e.ID); err != nil || read.Cancellable {
		t.Errorf("the job read again is %+v, %v, want one that is not cancellable", read, err)
	}
	if _, err := q.Cancel(ctx, scope, e.ID, recordFn(&recorded, &before)); !errors.Is(err, ErrNotCancellable) {
		t.Errorf("cancel the job again: %v, want ErrNotCancellable", err)
	}

	// Another cancellation asks for it between the read and the lock.
	other := enqueue(t, q, db, failArgs{}, nil)
	run(other.ID)
	hold, err := admin.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := hold.Exec(ctx, `UPDATE river_job SET metadata = metadata || jsonb_build_object($2::text, now())
		WHERE id = $1`, other.ID, cancelMark); err != nil {
		_ = hold.Rollback(ctx)
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		_, err := q.Cancel(ctx, scope, other.ID, recordFn(&recorded, &before))
		done <- err
	}()
	for waiting := 0; waiting == 0; {
		if err := admin.QueryRow(ctx, `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()
			AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`).Scan(&waiting); err != nil {
			_ = hold.Rollback(ctx)
			t.Fatal(err)
		}
		select {
		case err := <-done:
			_ = hold.Rollback(ctx)
			t.Fatalf("the cancellation ended before the other asked for it: %v", err)
		case <-time.After(10 * time.Millisecond):
		}
	}
	if err := hold.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-done; !errors.Is(err, ErrNotCancellable) {
		t.Errorf("cancel a running job whose cancellation another asked for meanwhile: %v, want ErrNotCancellable",
			err)
	}
	if recorded.Load() != 1 {
		t.Errorf("the cancellations recorded %d times in all, want the first alone", recorded.Load())
	}
}

// TestRetryOfACancelledJobAttemptsItAgain checks that a retry of a job that a
// cancellation ended runs it as a retry of any other job does: an attempt of
// it that fails is attempted again, rather than cancelled once more, as the
// mark that River's cancellation leaves would have it.
//
// Verifies: FR-JOBS-02/AC2
func TestRetryOfACancelledJobAttemptsItAgain(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	var runs atomic.Int32
	Register(reg, func(context.Context, *Job[recordArgs]) error {
		if runs.Add(1) == 1 {
			return errors.New("the attempt failed")
		}
		return nil
	})
	q, db := open(t, d, reg, true)
	ctx := context.Background()
	e := enqueue(t, q, db, recordArgs{N: 1}, &EnqueueOptions{At: time.Now().Add(time.Hour)})
	var recorded atomic.Int32
	var before Info
	if _, err := q.Cancel(ctx, database.Scope{}, e.ID, recordFn(&recorded, &before)); err != nil {
		t.Fatal(err)
	}
	if _, err := retry(t, q, db, e.ID, recordFn(&recorded, &before)); err != nil {
		t.Fatal(err)
	}
	// The retried job's first attempt fails, and its second completes it.
	for deadline := time.Now().Add(time.Minute); ; time.Sleep(20 * time.Millisecond) {
		job, err := q.client.JobGet(ctx, e.ID)
		if err != nil {
			t.Fatal(err)
		}
		if job.FinalizedAt != nil {
			if job.State != rivertype.JobStateCompleted || runs.Load() != 2 {
				t.Errorf("the retried job ended %s after %d attempts, want completed after 2", job.State,
					runs.Load())
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("the retried job is %s after %d attempts", job.State, runs.Load())
		}
	}
}

// TestCancelNotifiesOnlyARunningJob checks that the cancellation of a job
// that waits sends River's workers no notification, which one of them that
// it reached late, as a retry made the job run again, would take for the
// rerun's (TestRetryOfACancelledJobAttemptsItAgain); and that the
// cancellation of a job that runs sends the one that cancels its work, by
// which the test knows that it listens where River notifies.
func TestCancelNotifiesOnlyARunningJob(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	started := make(chan struct{}, 1)
	Register(reg, func(ctx context.Context, job *Job[recordArgs]) error {
		started <- struct{}{}
		<-ctx.Done()
		return ctx.Err()
	})
	q, db := open(t, d, reg, true)
	ctx := context.Background()
	listener := d.Admin(t)
	if _, err := listener.Exec(ctx, `LISTEN "public.river_control"`); err != nil {
		t.Fatal(err)
	}
	var recorded atomic.Int32
	var before Info
	waiting := enqueue(t, q, db, recordArgs{N: 1}, &EnqueueOptions{At: time.Now().Add(time.Hour)})
	if _, err := q.Cancel(ctx, database.Scope{}, waiting.ID, recordFn(&recorded, &before)); err != nil {
		t.Fatal(err)
	}
	running := enqueue(t, q, db, recordArgs{N: 2}, nil)
	receive(t, started)
	if _, err := q.Cancel(ctx, database.Scope{}, running.ID, recordFn(&recorded, &before)); err != nil {
		t.Fatal(err)
	}
	waitForState(t, q, running.ID, rivertype.JobStateCancelled)
	// The notifications come in the order of their transactions, so one of
	// the waiting job's would come before the running job's.
	for {
		waitCtx, cancel := context.WithTimeout(ctx, time.Minute)
		n, err := listener.WaitForNotification(waitCtx)
		cancel()
		if err != nil {
			t.Fatalf("no notification of the running job's cancellation: %v", err)
		}
		var p struct {
			Action string `json:"action"`
			JobID  int64  `json:"job_id"`
		}
		if json.Unmarshal([]byte(n.Payload), &p) != nil || p.Action != "cancel" {
			continue
		}
		if p.JobID == waiting.ID {
			t.Errorf("the cancellation of the waiting job %d notified the workers", waiting.ID)
		}
		if p.JobID == running.ID {
			break
		}
	}
}

// TestCancelGoesOnOnceTheFailRan checks that a cancellation whose fail ran
// ends the job, and records that, whether or not its request's context ends
// meanwhile, as a client that leaves ends it; and that one whose transaction
// fails once the fail ran returns a *FailedError, which names the job as it
// was, so that its caller records the failed cancellation, as the fail
// changed what the job's user sees.
func TestCancelGoesOnOnceTheFailRan(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
	// The fail ends the request's context, as a client that leaves once it
	// has run does.
	var leave context.CancelFunc
	OnCancel(reg, func(context.Context, *database.DB, recordArgs) error {
		leave()
		return nil
	})
	q, db := open(t, d, reg, false)
	scope := database.Scope{}

	e := enqueue(t, q, db, recordArgs{N: 1}, &EnqueueOptions{At: time.Now().Add(time.Hour)})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	leave = cancel
	var recorded atomic.Int32
	var before Info
	job, err := q.Cancel(ctx, scope, e.ID, recordFn(&recorded, &before))
	if err != nil {
		t.Fatalf("cancel a job whose request ended once the fail ran: %v", err)
	}
	if job.State != string(rivertype.JobStateCancelled) || recorded.Load() != 1 {
		t.Errorf("the job is %s, and the cancellation recorded %d times, want cancelled, and once", job.State,
			recorded.Load())
	}

	other := enqueue(t, q, db, recordArgs{N: 2}, &EnqueueOptions{At: time.Now().Add(time.Hour)})
	ctx, cancel = context.WithCancel(context.Background())
	defer cancel()
	leave = cancel
	refused := errors.New("the record was refused")
	_, err = q.Cancel(ctx, scope, other.ID, func(context.Context, pgx.Tx, Info) error { return refused })
	var failed *FailedError
	if !errors.As(err, &failed) || !errors.Is(err, refused) || failed.Job.ID != other.ID ||
		failed.Job.State != string(rivertype.JobStateScheduled) {
		t.Errorf("a cancellation whose transaction failed once the fail ran: %v, want a *FailedError of the job "+
			"as it was", err)
	}
	if info, err := q.Job(context.Background(), scope, other.ID); err != nil || info.State != string(
		rivertype.JobStateScheduled) {
		t.Errorf("the job whose cancellation failed is %+v, %v, want it still scheduled", info, err)
	}
}

// TestListAndSummary checks the list of jobs by category and kind, newest
// first, paged, and the summary's counts.
func TestListAndSummary(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
	Register(reg, func(context.Context, *Job[failArgs]) error { return nil })
	q, db := open(t, d, reg, false)
	ctx := context.Background()
	a := enqueue(t, q, db, recordArgs{N: 1}, nil)
	b := enqueue(t, q, db, recordArgs{N: 2}, nil)
	c := enqueue(t, q, db, failArgs{}, nil)
	if _, err := d.Admin(t).Exec(ctx, `UPDATE river_job SET state = 'discarded', finalized_at = now(),
		errors = ARRAY['{"at":"2026-01-01T00:00:00Z","attempt":1,"error":"broken: dial s3://key:secret@host","trace":""}'::jsonb]
		WHERE id = $1`, c.ID); err != nil {
		t.Fatal(err)
	}
	// The arguments of a request's client, as an import's run carries them,
	// are not shown.
	if _, err := d.Admin(t).Exec(ctx, `UPDATE river_job
		SET args = '{"n": 2, "ip": "203.0.113.7", "user_agent": "Mozilla/5.0", "request_id": "r1"}'
		WHERE id = $1`, b.ID); err != nil {
		t.Fatal(err)
	}
	all, err := list(t, q, db, Filter{}, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 3 || all[0].ID != c.ID || all[1].ID != b.ID || all[2].ID != a.ID {
		t.Fatalf("the list is %+v, want the three newest first", all)
	}
	if got := string(all[1].Args); got != `{"n":2,"request_id":"r1"}` {
		t.Errorf("the arguments of a job whose client they name are shown as %s", got)
	}
	// The credentials of a URL that the error quotes are redacted.
	if all[0].LastError != "broken: dial s3://<redacted>@host" || all[0].Errors != 1 ||
		all[0].Category != CategoryDead {
		t.Errorf("the dead job is %+v", all[0])
	}
	page, err := list(t, q, db, Filter{Category: CategoryQueued}, b.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(page) != 1 || page[0].ID != a.ID {
		t.Errorf("the queued jobs before %d are %+v, want %d", b.ID, page, a.ID)
	}
	kind, err := list(t, q, db, Filter{Kind: "test_fail"}, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(kind) != 1 || kind[0].ID != c.ID {
		t.Errorf("the jobs of test_fail are %+v", kind)
	}
	s, err := q.Summary(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if s.Total != (KindCount{Queued: 2, Dead: 1}) || len(s.Kinds) != 2 || s.OldestQueued.IsZero() {
		t.Errorf("the summary is %+v", s)
	}
}
