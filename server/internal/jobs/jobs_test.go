package jobs

import (
	"context"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/rivertype"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/codes"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"go.opentelemetry.io/otel/trace/noop"

	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
)

// TestMain runs the tests with dbtest.Run, which keeps the libpq environment
// variables out of them, and stops PostgreSQL when they are done.
func TestMain(m *testing.M) {
	os.Exit(dbtest.Run(m))
}

// recordArgs are the arguments of a test job that its worker records.
type recordArgs struct {
	N int `json:"n"`
}

func (recordArgs) Kind() string { return "test_record" }

// failArgs are the arguments of a test job whose worker fails.
type failArgs struct{}

func (failArgs) Kind() string { return "test_fail" }

// cancelArgs are the arguments of a test job whose worker ends it with an
// error of Cancel.
type cancelArgs struct{}

func (cancelArgs) Kind() string { return "test_cancel" }

// serialArgs are the arguments of a test job of a serial kind (Serial).
type serialArgs struct {
	N int `json:"n"`
}

func (serialArgs) Kind() string { return "test_serial" }

// timeoutArgs are the arguments of a test job of a kind with a timeout of
// its own (Timeout).
type timeoutArgs struct{}

func (timeoutArgs) Kind() string { return "test_timeout" }

// testRetry is a retry policy whose waits are short enough for a test.
var testRetry = backoff{first: 100 * time.Millisecond, max: time.Second}

// open opens a queue on the database d, as an instance of the server does,
// with a pool of its own, and a fast retry policy and polling. If work is set,
// it starts the workers. The queue is stopped and closed when the test ends.
func open(t *testing.T, d *dbtest.Database, reg *Registry, work bool) (*Queue, *database.DB) {
	t.Helper()
	db := d.Open(t)
	q, err := Open(context.Background(), db, d.AppURL, Options{
		Registry:     reg,
		Work:         work,
		retryPolicy:  testRetry,
		pollInterval: 50 * time.Millisecond,
		testOnly:     true,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		// A test that fails leaves jobs running that wait for it, which
		// Stop cancels after the timeout.
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := q.Stop(ctx); err != nil {
			t.Error(err)
		}
		q.Close()
	})
	if err := q.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	return q, db
}

// enqueue enqueues a job with args in a transaction of its own, which
// commits.
func enqueue(t *testing.T, q *Queue, db *database.DB, args Args, opts *EnqueueOptions) Enqueued {
	t.Helper()
	var e Enqueued
	err := db.InTx(context.Background(), database.Scope{}, func(tx pgx.Tx) error {
		var err error
		e, err = q.Enqueue(context.Background(), tx, args, opts)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return e
}

// waitForState waits until the job id is in state, and returns its row.
func waitForState(t *testing.T, q *Queue, id int64, state rivertype.JobState) *rivertype.JobRow {
	t.Helper()
	for deadline := time.Now().Add(time.Minute); ; time.Sleep(20 * time.Millisecond) {
		job, err := q.client.JobGet(context.Background(), id)
		if err != nil {
			t.Fatal(err)
		}
		if job.State == state {
			return job
		}
		if time.Now().After(deadline) {
			t.Fatalf("job %d is %s, want %s", id, job.State, state)
		}
	}
}

// receive returns the next value from ch, or fails the test after a minute.
func receive[T any](t *testing.T, ch <-chan T) T {
	t.Helper()
	select {
	case v := <-ch:
		return v
	case <-time.After(time.Minute):
		t.Fatal("timed out")
		var zero T
		return zero
	}
}

// TestRolledBackJobNeverRuns checks that a job enqueued in a transaction that
// rolls back never runs, and does not exist: a job enqueued after it, in a
// transaction that commits, runs alone.
//
// Verifies: FR-JOBS-01/AC1
func TestRolledBackJobNeverRuns(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.New(t)
	ran := make(chan int, 10)
	reg := NewRegistry()
	Register(reg, func(_ context.Context, job *Job[recordArgs]) error {
		ran <- job.Args.N
		return nil
	})
	q, db := open(t, d, reg, true)

	errRollback := errors.New("roll back")
	var rolledBack Enqueued
	err := db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
		var err error
		if rolledBack, err = q.Enqueue(ctx, tx, recordArgs{N: 1}, nil); err != nil {
			return err
		}
		return errRollback
	})
	if !errors.Is(err, errRollback) {
		t.Fatalf("InTx returned %v, want the rollback", err)
	}
	committed := enqueue(t, q, db, recordArgs{N: 2}, nil)
	if n := receive(t, ran); n != 2 {
		t.Errorf("the job of the rolled-back transaction ran")
	}
	waitForState(t, q, committed.ID, rivertype.JobStateCompleted)
	if _, err := q.client.JobGet(ctx, rolledBack.ID); !errors.Is(err, river.ErrNotFound) {
		t.Errorf("JobGet of the rolled-back job returned %v, want river.ErrNotFound", err)
	}
	select {
	case n := <-ran:
		t.Errorf("job %d ran again", n)
	default:
	}
}

// TestInstancesRunEachJobOnce runs workers on two instances, each with pools
// of its own, as two server processes have, and checks that of many jobs
// enqueued at once, each runs exactly once, while both instances run jobs.
//
// Verifies: FR-JOBS-01/AC2
func TestInstancesRunEachJobOnce(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	var mu sync.Mutex
	runs := map[int64][]string{}
	instance := func(name string) (*Queue, *database.DB) {
		reg := NewRegistry()
		Register(reg, func(_ context.Context, job *Job[recordArgs]) error {
			mu.Lock()
			runs[job.ID] = append(runs[job.ID], name)
			mu.Unlock()
			time.Sleep(20 * time.Millisecond)
			return nil
		})
		return open(t, d, reg, true)
	}
	a, db := instance("a")
	instance("b")

	const n = 100
	ids := make([]int64, n)
	err := db.InTx(context.Background(), database.Scope{}, func(tx pgx.Tx) error {
		for i := range ids {
			e, err := a.Enqueue(context.Background(), tx, recordArgs{N: i}, nil)
			if err != nil {
				return err
			}
			ids[i] = e.ID
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range ids {
		if job := waitForState(t, a, id, rivertype.JobStateCompleted); job.Attempt != 1 {
			t.Errorf("job %d was attempted %d times", id, job.Attempt)
		}
	}

	mu.Lock()
	defer mu.Unlock()
	perInstance := map[string]int{}
	for _, id := range ids {
		if len(runs[id]) != 1 {
			t.Errorf("job %d ran on %v, want one instance once", id, runs[id])
		}
		for _, name := range runs[id] {
			perInstance[name]++
		}
	}
	if perInstance["a"] == 0 || perInstance["b"] == 0 {
		t.Errorf("the instances ran %v jobs, want both to run some", perInstance)
	}
}

// TestFailingJobIsDiscarded checks that a job that keeps failing is attempted
// as many times as it may, with the retry policy's growing waits between the
// attempts, and is then discarded with the error of each attempt.
//
// Verifies: FR-JOBS-01/AC3
func TestFailingJobIsDiscarded(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	Register(reg, func(_ context.Context, job *Job[failArgs]) error {
		return fmt.Errorf("attempt %d of %d failed", job.Attempt, job.MaxAttempts)
	})
	q, db := open(t, d, reg, true)

	e := enqueue(t, q, db, failArgs{}, &EnqueueOptions{MaxAttempts: 3})
	job := waitForState(t, q, e.ID, rivertype.JobStateDiscarded)
	if job.Attempt != 3 || len(job.Errors) != 3 {
		t.Fatalf("the job was attempted %d times, with %d errors; want 3 of each", job.Attempt, len(job.Errors))
	}
	for i, ae := range job.Errors {
		if want := fmt.Sprintf("attempt %d of 3 failed", i+1); ae.Error != want || ae.Attempt != i+1 {
			t.Errorf("error %d is %q of attempt %d, want %q", i, ae.Error, ae.Attempt, want)
		}
		if i > 0 {
			// The wait after the nth failure is at least 90% of
			// first × 2ⁿ⁻¹.
			gap := ae.At.Sub(job.Errors[i-1].At)
			if least := time.Duration(float64(testRetry.first) * 0.9 * float64(int(1)<<(i-1))); gap < least {
				t.Errorf("attempt %d came %s after attempt %d, want at least %s", i+1, gap, i, least)
			}
		}
	}
}

// TestCancelledJob checks that a job whose work returns an error of Cancel,
// wrapped, is cancelled after that attempt, however many it has left, and
// keeps the error, as its work wrote it.
func TestCancelledJob(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	Register(reg, func(context.Context, *Job[failArgs]) error {
		return fmt.Errorf("send: %w", Cancel(errors.New("the address does not exist")))
	})
	q, db := open(t, d, reg, true)

	e := enqueue(t, q, db, failArgs{}, &EnqueueOptions{MaxAttempts: 3})
	job := waitForState(t, q, e.ID, rivertype.JobStateCancelled)
	if job.Attempt != 1 || len(job.Errors) != 1 || job.Errors[0].Error != "send: the address does not exist" {
		t.Errorf("the job was attempted %d times, with the errors %+v; want once, with the work's", job.Attempt,
			job.Errors)
	}
}

// TestSnoozedJob checks that a job whose work returns an error of Snooze,
// wrapped, runs again once the wait has passed, without the attempt counting
// or the job keeping an error, however few attempts it has, and that each run
// learns how many times the job has been snoozed, and which run it is.
func TestSnoozedJob(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	var mu sync.Mutex
	runs := 0
	Register(reg, func(_ context.Context, j *Job[failArgs]) error {
		mu.Lock()
		defer mu.Unlock()
		if j.Snoozes != runs {
			t.Errorf("run %d found %d snoozes, want %d", runs+1, j.Snoozes, runs)
		}
		if j.Runs != runs+1 {
			t.Errorf("run %d is told that it is run %d", runs+1, j.Runs)
		}
		if runs++; runs < 3 {
			return fmt.Errorf("left some: %w", Snooze(50*time.Millisecond))
		}
		return nil
	})
	q, db := open(t, d, reg, true)

	e := enqueue(t, q, db, failArgs{}, &EnqueueOptions{MaxAttempts: 1})
	job := waitForState(t, q, e.ID, rivertype.JobStateCompleted)
	mu.Lock()
	defer mu.Unlock()
	if runs != 3 || job.Attempt != 1 || len(job.Errors) != 0 {
		t.Errorf("the job ran %d times, at attempt %d, with the errors %+v; want 3 times, at attempt 1, without one",
			runs, job.Attempt, job.Errors)
	}
}

// TestTracedAttempts checks that each run of a job's work is a span of its
// own once the process traces (PRD NFR-OBS-03), with its kind: failed where
// the work fails or panics, as River counts the attempt failed then, by the
// error's type but not its text, which may hold an email address, as an SMTP
// server's refusal of the sign-in does; but not where it snoozes, which the
// span says instead, nor where it completes. It sets the process's tracer
// provider, so it does not run in parallel.
//
// Verifies: NFR-OBS-03
func TestTracedAttempts(t *testing.T) {
	exporter := tracetest.NewInMemoryExporter()
	otel.SetTracerProvider(sdktrace.NewTracerProvider(sdktrace.WithSyncer(exporter)))
	t.Cleanup(func() { otel.SetTracerProvider(noop.NewTracerProvider()) })
	d := dbtest.New(t)
	reg := NewRegistry()
	var mu sync.Mutex
	runs := 0
	Register(reg, func(context.Context, *Job[failArgs]) error {
		mu.Lock()
		runs++
		run := runs
		mu.Unlock()
		switch run {
		case 1:
			return fmt.Errorf("left some: %w", Snooze(50*time.Millisecond))
		case 2:
			return errors.New("email: sign in to the SMTP server smtp.example.com:587 as ops@example.com: 535")
		case 3:
			panic("the work broke")
		}
		return nil
	})
	q, db := open(t, d, reg, true)

	e := enqueue(t, q, db, failArgs{}, &EnqueueOptions{MaxAttempts: 5})
	waitForState(t, q, e.ID, rivertype.JobStateCompleted)
	var spans tracetest.SpanStubs
	for _, s := range exporter.GetSpans() {
		if s.Name == "job test_fail" {
			spans = append(spans, s)
		}
	}
	if len(spans) != 4 {
		t.Fatalf("the job's runs were traced as %d spans, want 4", len(spans))
	}
	snoozed := false
	for _, a := range spans[0].Attributes {
		if a.Key == "storycreep.job.snoozed" && a.Value.AsBool() {
			snoozed = true
		}
	}
	if spans[0].Status.Code != codes.Unset || !snoozed {
		t.Errorf("the snoozed run's span has the status %v, snoozed %v; want no status, snoozed",
			spans[0].Status, snoozed)
	}
	errorType := ""
	for _, a := range spans[1].Attributes {
		if a.Key == "error.type" {
			errorType = a.Value.AsString()
		}
		if strings.Contains(a.Value.Emit(), "ops@example.com") {
			t.Errorf("the failed run's span holds its error's text: %v", a)
		}
	}
	if spans[1].Status.Code != codes.Error || strings.Contains(spans[1].Status.Description, "ops@example.com") ||
		len(spans[1].Events) != 0 || errorType != "*errors.errorString" {
		t.Errorf("the failed run's span has the status %v, the events %v, and the error.type %q; want it failed "+
			"by its error's type, *errors.errorString, without its text", spans[1].Status, spans[1].Events, errorType)
	}
	if spans[2].Status.Code != codes.Error || spans[2].Status.Description != "the job's work panicked" {
		t.Errorf("the run that panicked has the status %v, want it failed", spans[2].Status)
	}
	if spans[3].Status.Code != codes.Unset {
		t.Errorf("the run that completed has the status %v, want none", spans[3].Status)
	}
}

// TestTracedInterruption checks that the span of a job's run that the stop
// cancels, which River attempts again without counting the attempt, and the
// metrics count as interrupted, is not failed, but says that it was
// interrupted. It sets the process's tracer provider, so it does not run in
// parallel.
//
// Verifies: NFR-OBS-03
func TestTracedInterruption(t *testing.T) {
	exporter := tracetest.NewInMemoryExporter()
	otel.SetTracerProvider(sdktrace.NewTracerProvider(sdktrace.WithSyncer(exporter)))
	t.Cleanup(func() { otel.SetTracerProvider(noop.NewTracerProvider()) })
	d := dbtest.New(t)
	started := make(chan struct{}, 1)
	reg := NewRegistry()
	Register(reg, func(ctx context.Context, _ *Job[recordArgs]) error {
		started <- struct{}{}
		<-ctx.Done()
		return fmt.Errorf("stopped: %w", ctx.Err())
	})
	q, db := open(t, d, reg, true)
	e := enqueue(t, q, db, recordArgs{}, nil)
	receive(t, started)

	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	if err := q.Stop(ctx); err != nil {
		t.Fatalf("Stop returned %v, want nil once the cancelled job returned", err)
	}
	var spans tracetest.SpanStubs
	for _, s := range exporter.GetSpans() {
		for _, a := range s.Attributes {
			if a.Key == "storycreep.job.id" && a.Value.AsInt64() == e.ID {
				spans = append(spans, s)
			}
		}
	}
	if len(spans) != 1 {
		t.Fatalf("the job's run was traced as %d spans, want 1", len(spans))
	}
	interrupted := false
	for _, a := range spans[0].Attributes {
		if a.Key == "storycreep.job.interrupted" && a.Value.AsBool() {
			interrupted = true
		}
	}
	if spans[0].Status.Code != codes.Unset || !interrupted {
		t.Errorf("the interrupted run's span has the status %v, interrupted %v; want no status, interrupted",
			spans[0].Status, interrupted)
	}
}

// TestInterrupted checks which returns of a job's work its span takes for
// the stop's cancellation, which River attempts again without counting the
// attempt: the cancellation of its context, as the work returned it, or
// wrapped it, once the queue began to stop; not before, nor another error,
// nor River's cancellation of the job, as an instance admin's, which River
// ends the job by, though it came while the queue stopped.
//
// Verifies: NFR-OBS-03
func TestInterrupted(t *testing.T) {
	stopping := make(chan struct{})
	stopped := func() context.Context {
		ctx, cancel := context.WithCancelCause(context.Background())
		cancel(errors.New("the client stops"))
		return ctx
	}()
	remote := func() context.Context {
		ctx, cancel := context.WithCancelCause(context.Background())
		cancel(rivertype.ErrJobCancelledRemotely)
		return ctx
	}()
	wrapped := fmt.Errorf("stopped: %w", context.Canceled)
	if interrupted(stopped, wrapped, stopping) {
		t.Error("a cancellation before the queue began to stop was taken for the stop's")
	}
	close(stopping)
	for _, tt := range []struct {
		name string
		ctx  context.Context
		err  error
		want bool
	}{
		{"the stop's cancellation", stopped, context.Canceled, true},
		{"the stop's cancellation, wrapped", stopped, wrapped, true},
		{"another error", stopped, errors.New("the work failed"), false},
		{"no error", stopped, nil, false},
		{"a context that was not cancelled", context.Background(), context.Canceled, false},
		{"River's cancellation of the job", remote, context.Canceled, false},
	} {
		if got := interrupted(tt.ctx, tt.err, stopping); got != tt.want {
			t.Errorf("%s: interrupted = %v, want %v", tt.name, got, tt.want)
		}
	}
}

// TestBackoff checks the retry policy: the wait doubles with each failure,
// from a second up to an hour, give or take 10%, and the failures are counted
// by the job's errors.
//
// Verifies: FR-JOBS-01/AC3
func TestBackoff(t *testing.T) {
	t.Parallel()
	b := backoff{first: firstRetry, max: maxRetry}
	for n, want := range map[int]time.Duration{
		1: time.Second, 2: 2 * time.Second, 3: 4 * time.Second, 12: 2048 * time.Second, 13: time.Hour,
		25: time.Hour, 2000: time.Hour,
	} {
		for range 100 {
			if got := b.wait(n); got < want*9/10 || got > want*11/10 {
				t.Errorf("the wait after failure %d is %s, want %s give or take 10%%", n, got, want)
				break
			}
		}
	}

	job := &rivertype.JobRow{Attempt: 5, Errors: make([]rivertype.AttemptError, 2)}
	start := time.Now()
	next := b.NextRetry(job)
	if wait := next.Sub(start); wait < 4*time.Second*9/10 || wait > 4*time.Second*11/10+time.Second {
		t.Errorf("NextRetry after a job's third failure is %s away, want about 4s", wait)
	}
}

// TestUniqueJobs checks that a unique job is not enqueued while an equal one
// waits or runs, but is once that one has completed, and that a job with
// other arguments is.
func TestUniqueJobs(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	started := make(chan int64, 10)
	release := make(chan struct{})
	reg := NewRegistry()
	Register(reg, func(ctx context.Context, job *Job[recordArgs]) error {
		started <- job.ID
		select {
		case <-release:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	})
	q, db := open(t, d, reg, true)
	unique := &EnqueueOptions{Unique: true}

	// Enqueued in one transaction, before any worker can take the first.
	var first, waiting Enqueued
	err := db.InTx(context.Background(), database.Scope{}, func(tx pgx.Tx) error {
		var err error
		if first, err = q.Enqueue(context.Background(), tx, recordArgs{N: 1}, unique); err == nil {
			waiting, err = q.Enqueue(context.Background(), tx, recordArgs{N: 1}, unique)
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	if first.Duplicate || !waiting.Duplicate || waiting.ID != first.ID {
		t.Errorf("enqueued %+v, then %+v while it waited; want the second to be its duplicate", first, waiting)
	}

	if id := receive(t, started); id != first.ID {
		t.Fatalf("job %d started, want %d", id, first.ID)
	}
	if running := enqueue(t, q, db, recordArgs{N: 1}, unique); !running.Duplicate || running.ID != first.ID {
		t.Errorf("enqueued %+v while the job ran, want its duplicate", running)
	}
	other := enqueue(t, q, db, recordArgs{N: 2}, unique)
	if other.Duplicate {
		t.Errorf("a job with other arguments is a duplicate")
	}
	close(release)
	waitForState(t, q, first.ID, rivertype.JobStateCompleted)
	waitForState(t, q, other.ID, rivertype.JobStateCompleted)
	if again := enqueue(t, q, db, recordArgs{N: 1}, unique); again.Duplicate {
		t.Errorf("enqueued %+v after the equal job completed, want a new job", again)
	}
}

// TestScheduledJob checks that a job scheduled for later does not run before
// it is due, and runs once it is.
func TestScheduledJob(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	ran := make(chan time.Time, 1)
	reg := NewRegistry()
	Register(reg, func(context.Context, *Job[recordArgs]) error {
		ran <- time.Now()
		return nil
	})
	q, db := open(t, d, reg, true)

	// River's scheduler makes a job available shortly before it is due, but
	// its workers take it only once it is.
	at := time.Now().Add(2 * time.Second)
	e := enqueue(t, q, db, recordArgs{}, &EnqueueOptions{At: at})
	if job, err := q.client.JobGet(context.Background(), e.ID); err != nil || !job.ScheduledAt.Equal(at.UTC()) &&
		job.ScheduledAt.Sub(at).Abs() > time.Millisecond {
		t.Errorf("the job is %v, %v; want it due at %s", job, err, at)
	}
	if when := receive(t, ran); when.Before(at) {
		t.Errorf("the job ran %s before it was due", at.Sub(when))
	}
}

// TestPeriodicJob runs workers with a periodic job on two instances, and
// checks that the job runs about once per interval: only the leader enqueues
// it.
func TestPeriodicJob(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	ran := make(chan int64, 100)
	instance := func() *Queue {
		reg := NewRegistry()
		Register(reg, func(_ context.Context, job *Job[recordArgs]) error {
			ran <- job.ID
			return nil
		})
		Periodic(reg, time.Second, recordArgs{})
		q, _ := open(t, d, reg, true)
		return q
	}
	a := instance()
	instance()

	var ids []int64
	for len(ids) < 4 {
		ids = append(ids, receive(t, ran))
	}
	var created []time.Time
	for _, id := range ids {
		created = append(created, waitForState(t, a, id, rivertype.JobStateCompleted).CreatedAt)
	}
	slices.SortFunc(created, time.Time.Compare)
	for i := 1; i < len(created); i++ {
		if gap := created[i].Sub(created[i-1]); gap < time.Second/2 {
			t.Errorf("periodic jobs were enqueued %s apart, want about a second: %v", gap, created)
		}
	}
}

// TestSerialJobs checks that the jobs of a serial kind run one at a time, on
// a queue of their own, while a job of another kind runs beside them, rather
// than waiting for a worker that they hold.
func TestSerialJobs(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	started := make(chan int, 10)
	release := make(chan struct{})
	var mu sync.Mutex
	running, most := 0, 0
	Register(reg, func(ctx context.Context, job *Job[serialArgs]) error {
		mu.Lock()
		running++
		most = max(most, running)
		mu.Unlock()
		started <- job.Args.N
		select {
		case <-release:
		case <-ctx.Done():
			return ctx.Err()
		}
		mu.Lock()
		running--
		mu.Unlock()
		return nil
	})
	Serial(reg, serialArgs{})
	ran := make(chan int, 10)
	Register(reg, func(_ context.Context, job *Job[recordArgs]) error {
		ran <- job.Args.N
		return nil
	})
	q, db := open(t, d, reg, true)

	var serial []int64
	for i := range 3 {
		serial = append(serial, enqueue(t, q, db, serialArgs{N: i}, nil).ID)
	}
	receive(t, started)
	enqueue(t, q, db, recordArgs{N: 7}, nil)
	if n := receive(t, ran); n != 7 {
		t.Errorf("the job of another kind ran with %d, want 7", n)
	}
	select {
	case n := <-started:
		t.Errorf("the serial job %d started while another ran", n)
	case <-time.After(300 * time.Millisecond):
	}
	close(release)
	for _, id := range serial {
		if job := waitForState(t, q, id, rivertype.JobStateCompleted); job.Queue != "test_serial" {
			t.Errorf("the serial job %d ran on the queue %q, want test_serial", id, job.Queue)
		}
	}
	mu.Lock()
	defer mu.Unlock()
	if most != 1 {
		t.Errorf("%d serial jobs ran at once, want 1", most)
	}
}

// TestTimeout checks that a job of a kind with a timeout of its own has that
// long to run before its context is cancelled, and that a job of another kind
// has a minute.
func TestTimeout(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	left := make(chan time.Duration, 2)
	until := func(ctx context.Context) {
		deadline, ok := ctx.Deadline()
		if !ok {
			left <- 0
			return
		}
		left <- time.Until(deadline)
	}
	Register(reg, func(ctx context.Context, _ *Job[timeoutArgs]) error {
		until(ctx)
		return nil
	})
	Timeout(reg, timeoutArgs{}, 10*time.Minute)
	Register(reg, func(ctx context.Context, _ *Job[recordArgs]) error {
		until(ctx)
		return nil
	})
	q, db := open(t, d, reg, true)
	enqueue(t, q, db, timeoutArgs{}, nil)
	if got := receive(t, left); got <= 9*time.Minute || got > 10*time.Minute {
		t.Errorf("the job of the kind with a timeout of 10 minutes has %v left as it starts, want nearly 10 minutes",
			got)
	}
	enqueue(t, q, db, recordArgs{}, nil)
	if got := receive(t, left); got <= 0 || got > time.Minute {
		t.Errorf("the job of a kind without a timeout has %v left as it starts, want at most a minute", got)
	}
}

func TestRegistryPanics(t *testing.T) {
	t.Parallel()
	for name, f := range map[string]func(){
		"timeout without a worker": func() { Timeout(NewRegistry(), recordArgs{}, time.Minute) },
		"timeout twice": func() {
			reg := NewRegistry()
			Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
			Timeout(reg, recordArgs{}, 2*time.Minute)
			Timeout(reg, recordArgs{}, 3*time.Minute)
		},
		"timeout of an hour": func() {
			reg := NewRegistry()
			Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
			Timeout(reg, recordArgs{}, time.Hour)
		},
		"timeout of nothing": func() {
			reg := NewRegistry()
			Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
			Timeout(reg, recordArgs{}, 0)
		},
		"periodic without a worker": func() { Periodic(NewRegistry(), time.Minute, recordArgs{}) },
		"periodic too often": func() {
			reg := NewRegistry()
			Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
			Periodic(reg, time.Millisecond, recordArgs{})
		},
		"two periodic jobs of a kind": func() {
			reg := NewRegistry()
			Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
			Periodic(reg, time.Minute, recordArgs{N: 1})
			Periodic(reg, time.Hour, recordArgs{N: 2})
		},
		"serial without a worker": func() { Serial(NewRegistry(), recordArgs{}) },
		"serial twice": func() {
			reg := NewRegistry()
			Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
			Serial(reg, recordArgs{})
			Serial(reg, recordArgs{})
		},
		"two workers of a kind": func() {
			reg := NewRegistry()
			Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
			Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
		},
	} {
		func() {
			defer func() {
				if recover() == nil {
					t.Errorf("%s: no panic", name)
				}
			}()
			f()
		}()
	}
}

// TestJobDB checks that a job's work gets the workers' pool, and can run a
// transaction on it.
func TestJobDB(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	type result struct {
		db  *database.DB
		err error
	}
	ran := make(chan result, 1)
	reg := NewRegistry()
	Register(reg, func(ctx context.Context, job *Job[recordArgs]) error {
		var err error
		if job.DB == nil {
			err = errors.New("the job has no DB")
		} else {
			err = job.DB.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
				var one int
				return tx.QueryRow(ctx, "SELECT 1").Scan(&one)
			})
		}
		ran <- result{job.DB, err}
		return err
	})
	q, db := open(t, d, reg, true)
	enqueue(t, q, db, recordArgs{}, nil)
	if r := receive(t, ran); r.err != nil || r.db != q.workers {
		t.Errorf("the job's DB is %p, and its transaction returned %v; want the workers' pool %p, and nil", r.db, r.err,
			q.workers)
	}
}

// TestStopCancelsJobs checks that Stop cancels the jobs that do not finish
// before its context ends, that a job that returns the context's error then
// is made available again without the attempt counting, and that Start does
// nothing after Stop.
func TestStopCancelsJobs(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	started := make(chan int64, 1)
	reg := NewRegistry()
	Register(reg, func(ctx context.Context, job *Job[recordArgs]) error {
		started <- job.ID
		<-ctx.Done()
		return fmt.Errorf("stopped: %w", ctx.Err())
	})
	q, db := open(t, d, reg, true)
	metrics := prometheus.NewRegistry()
	metrics.MustRegister(q.Collector())
	e := enqueue(t, q, db, recordArgs{}, nil)
	receive(t, started)

	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	if err := q.Stop(ctx); err != nil {
		t.Fatalf("Stop returned %v, want nil once the cancelled job returned", err)
	}
	job, err := q.client.JobGet(context.Background(), e.ID)
	if err != nil {
		t.Fatal(err)
	}
	if job.State != rivertype.JobStateAvailable || job.Attempt != 0 || len(job.Errors) != 0 {
		t.Errorf("the cancelled job is %s, at attempt %d, with %d errors; want available, at 0, with none", job.State,
			job.Attempt, len(job.Errors))
	}
	// Stop waits for the metrics to read the last event.
	if n := gather(t, metrics)[`storycreep_job_attempts_total{kind="test_record",outcome="interrupted"}`]; n != 1 {
		t.Errorf("%v interrupted attempts are counted, want 1", n)
	}

	if err := q.Start(context.Background()); err != nil || q.started {
		t.Errorf("Start after Stop returned %v, and started the workers: %v; want nil, and not", err, q.started)
	}
}

// TestStoppedRunCounts checks that the run after one that the server's stop
// cut off, which gave the attempt back, is told that it is the job's second,
// at the first attempt, so that work that its first run alone may do, as
// counting an email against a limit, is not done again.
func TestStoppedRunCounts(t *testing.T) {
	t.Parallel()
	type run struct{ attempt, runs, snoozes int }
	d := dbtest.New(t)
	started := make(chan run, 1)
	stopped := NewRegistry()
	Register(stopped, func(ctx context.Context, job *Job[recordArgs]) error {
		started <- run{job.Attempt, job.Runs, job.Snoozes}
		<-ctx.Done()
		return ctx.Err()
	})
	q, db := open(t, d, stopped, true)
	enqueue(t, q, db, recordArgs{}, nil)
	if got, want := receive(t, started), (run{attempt: 1, runs: 1}); got != want {
		t.Errorf("the first run is %+v, want %+v", got, want)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	if err := q.Stop(ctx); err != nil {
		t.Fatal(err)
	}

	again := NewRegistry()
	Register(again, func(_ context.Context, job *Job[recordArgs]) error {
		started <- run{job.Attempt, job.Runs, job.Snoozes}
		return nil
	})
	open(t, d, again, true)
	if got, want := receive(t, started), (run{attempt: 1, runs: 2}); got != want {
		t.Errorf("the run after the stop is %+v, want %+v", got, want)
	}
}

// TestStopping checks that a job's work learns that the queue stops as soon
// as Stop is called, while its context still runs, so that it can stop
// sending requests that it must wait for, and finish them, before Stop
// cancels it, and that a context of no job never stops.
func TestStopping(t *testing.T) {
	t.Parallel()
	if ch := Stopping(context.Background()); ch != nil {
		t.Errorf("a context of no job stops on %v, want nil", ch)
	}
	d := dbtest.New(t)
	started := make(chan int64, 1)
	live := make(chan error, 1)
	reg := NewRegistry()
	Register(reg, func(ctx context.Context, job *Job[recordArgs]) error {
		started <- job.ID
		<-Stopping(ctx)
		live <- ctx.Err()
		return nil
	})
	q, db := open(t, d, reg, true)
	e := enqueue(t, q, db, recordArgs{}, nil)
	receive(t, started)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := q.Stop(ctx); err != nil {
		t.Fatalf("Stop returned %v, want nil once the job finished", err)
	}
	if err := receive(t, live); err != nil {
		t.Errorf("the job learnt that the queue stops once its context had ended: %v", err)
	}
	job, err := q.client.JobGet(context.Background(), e.ID)
	if err != nil {
		t.Fatal(err)
	}
	if job.State != rivertype.JobStateCompleted {
		t.Errorf("the job that finished while the queue stopped is %s, want completed", job.State)
	}
}

// TestStopStuckJobs checks that Stop returns an error once a job that does
// not return when it is cancelled has had its time, and that Close does not
// wait for the job then.
func TestStopStuckJobs(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	started := make(chan int64, 1)
	release := make(chan struct{})
	reg := NewRegistry()
	Register(reg, func(_ context.Context, job *Job[recordArgs]) error {
		started <- job.ID
		<-release
		return nil
	})
	db := d.Open(t)
	q, err := Open(context.Background(), db, d.AppURL, Options{
		Registry:     reg,
		Work:         true,
		pollInterval: 50 * time.Millisecond,
		hardStop:     100 * time.Millisecond,
		testOnly:     true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := q.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	enqueue(t, q, db, recordArgs{}, nil)
	receive(t, started)

	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	if err := q.Stop(ctx); err == nil {
		t.Error("Stop returned nil while the job had not returned")
	}
	closed := make(chan struct{})
	go func() {
		q.Close()
		close(closed)
	}()
	receive(t, closed)
	// The job returns, and River stops, before the test's database goes.
	close(release)
	receive(t, q.client.Stopped())
}

// TestStartCancelled checks that Start does not start the workers, and
// returns an error, when ctx ends before the database answers, as when the
// server stops while they start.
func TestStartCancelled(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
	q, err := Open(context.Background(), d.Open(t), d.AppURL, Options{Registry: reg, Work: true, testOnly: true})
	if err != nil {
		t.Fatal(err)
	}
	defer q.Close()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := q.Start(ctx); !errors.Is(err, context.Canceled) || q.started {
		t.Errorf("Start with an ended context returned %v, and started the workers: %v; want context.Canceled, "+
			"and not", err, q.started)
	}
}

// TestEnqueueUnknownKind checks that a job of a kind without a worker is not
// enqueued, by an instance that runs no workers too.
func TestEnqueueUnknownKind(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	reg := NewRegistry()
	Register(reg, func(context.Context, *Job[recordArgs]) error { return nil })
	q, db := open(t, d, reg, false)
	err := db.InTx(context.Background(), database.Scope{}, func(tx pgx.Tx) error {
		_, err := q.Enqueue(context.Background(), tx, failArgs{}, nil)
		return err
	})
	if err == nil {
		t.Error("a job of a kind without a worker was enqueued")
	}
	if e := enqueue(t, q, db, recordArgs{}, nil); e.ID == 0 {
		t.Error("the job has no ID")
	}
}
