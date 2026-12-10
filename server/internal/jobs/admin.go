package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/rivertype"

	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
)

// The jobs as an instance admin sees them (PRD FR-JOBS-02, plan note N121):
// the jobs that wait, run, failed an attempt, or are dead, and their retry and
// cancellation. A completed job is not listed.
//
// A retry makes a job that failed an attempt, or is dead, run again at once,
// as the same job, so that it never runs twice at once (AC2): a job that
// waits or runs already is not retried, and a dead job of a unique kind,
// whose equal job waits or runs, is refused rather than run beside it. A
// cancellation ends a job that waits, or runs, whose work learns it through
// its context, as it learns that the server stops. The work of some kinds
// keeps a record that its user sees, as a snapshot's build or an export's,
// which would wait for ever once its job is cancelled, so those kinds fail
// their record first (OnCancel), with the error of a build that failed, and a
// job whose work has finished its record already, or whose record is gone, is
// not cancelled, as its work has nothing left to do but end, or delete what
// it stored. The kinds whose work deletes what the instance says it deletes,
// the expiries of exports and imports, the hard deletions and purges, and the
// retention jobs of FR-GDPR-03, are not cancelled (Uncancellable).

// Category is a category of job that the admin screen lists, of River's
// states.
type Category string

// The categories.
const (
	// CategoryQueued is a job that waits to run: available, scheduled, or
	// pending.
	CategoryQueued Category = "queued"
	// CategoryRunning is a job that a worker runs.
	CategoryRunning Category = "running"
	// CategoryFailed is a job whose last attempt failed, and that waits to be
	// attempted again: River's retryable.
	CategoryFailed Category = "failed"
	// CategoryDead is a job in the dead-letter state (FR-JOBS-01 AC3):
	// discarded, or cancelled.
	CategoryDead Category = "dead"
)

// categoryStates are the states of River of each category.
var categoryStates = map[Category][]rivertype.JobState{
	CategoryQueued:  {rivertype.JobStateAvailable, rivertype.JobStateScheduled, rivertype.JobStatePending},
	CategoryRunning: {rivertype.JobStateRunning},
	CategoryFailed:  {rivertype.JobStateRetryable},
	CategoryDead:    {rivertype.JobStateDiscarded, rivertype.JobStateCancelled},
}

// Categories are the categories, in the order of a job's life.
var Categories = []Category{CategoryQueued, CategoryRunning, CategoryFailed, CategoryDead}

// categoryOf returns the category of a job in state, or "" for a completed
// one.
func categoryOf(state rivertype.JobState) Category {
	for c, states := range categoryStates {
		if slices.Contains(states, state) {
			return c
		}
	}
	return ""
}

// retryStates are the states of a job that a retry makes run again.
var retryStates = []rivertype.JobState{rivertype.JobStateRetryable, rivertype.JobStateDiscarded,
	rivertype.JobStateCancelled}

// cancelStates are the states of a job that a cancellation ends.
var cancelStates = []rivertype.JobState{rivertype.JobStateAvailable, rivertype.JobStateScheduled,
	rivertype.JobStatePending, rivertype.JobStateRetryable, rivertype.JobStateRunning}

// cancelMark is the key of a job's metadata by which River's cancellation
// marks the job: a running one is cancelled once its work returns.
const cancelMark = "cancel_attempted_at"

// errorBytes is how much of the error of a job's last attempt Info holds.
const errorBytes = 2000

var (
	// ErrJobNotFound is returned for a job that does not exist, as one that
	// completed long enough ago for River to have deleted it.
	ErrJobNotFound = errors.New("jobs: no such job")
	// ErrNotRetryable is returned by Retry for a job that neither failed its
	// last attempt nor is dead, as one that waits or runs already.
	ErrNotRetryable = errors.New("jobs: the job is not one that a retry runs again")
	// ErrNotCancellable is returned by Cancel for a job that neither waits
	// nor runs, one that runs whose cancellation has been asked for already,
	// or of a kind that is not cancelled (Uncancellable).
	ErrNotCancellable = errors.New("jobs: the job is not one that can be cancelled")
	// ErrDuplicate is returned by Retry for a dead job of a unique kind
	// whose equal job waits or runs, which a retry would duplicate.
	ErrDuplicate = errors.New("jobs: an equal job waits or runs already")
)

// cancelTimeout is how long a cancellation whose fail has run may take to
// end the job and record that, whether or not its request's client waits.
const cancelTimeout = 30 * time.Second

// FailedError is returned by Cancel for a cancellation whose fail ran, and
// failed the record of the job's work, which its user then sees failed, but
// whose own transaction, which ends the job and records the cancellation,
// failed (Err): the caller records that the cancellation failed, as the fail
// changed what the job's user sees all the same.
type FailedError struct {
	// Job is the job as the cancellation read it, before the fail.
	Job Info
	Err error
}

func (e *FailedError) Error() string { return e.Err.Error() }

func (e *FailedError) Unwrap() error { return e.Err }

// Info is a job as the admin screen shows it.
type Info struct {
	ID   int64
	Kind string
	// State is River's state of the job, and Category the category that the
	// admin screen lists it in.
	State    string
	Category Category
	// Attempt counts the attempts at the job so far, and MaxAttempts is how
	// many it has before it is discarded.
	Attempt, MaxAttempts int
	// CreatedAt is when the job was enqueued, and ScheduledAt when it is due,
	// or was last due.
	CreatedAt, ScheduledAt time.Time
	// AttemptedAt is when its last attempt began, and FinalizedAt when it
	// was discarded or cancelled, each zero if there is none.
	AttemptedAt, FinalizedAt time.Time
	// Args are the job's arguments, which hold identifiers, never content,
	// without those of clientArgs.
	Args json.RawMessage
	// Errors counts the errors of its failed attempts, and LastError is the
	// last one's, with the user and the password of a URL in it redacted
	// (config.RedactCredentials), as the configuration screen redacts them,
	// cut to 2,000 bytes.
	Errors    int
	LastError string
	// Retryable says that a retry runs it again, and Cancellable that a
	// cancellation ends it: not one that runs whose cancellation has been
	// asked for already, which ends once its work returns.
	Retryable, Cancellable bool
}

// OnCancel makes fail the work that a cancellation of a job of kind T does
// first (Queue.Cancel): it fails the record that the job's work keeps, which
// its user sees, as a snapshot's build or an export's, unless the job's work
// has finished it already, which a cancellation does not undo, and returns
// ErrNotCancellable then, or if the record is gone, which Cancel returns as
// it is, changing and recording nothing, as the job's work has nothing left to
// do but end, or delete what it stored. fail runs on the request pool, with
// the job's arguments as Info holds them, without those of clientArgs, and
// must be safe to run while the job's work runs, as the work's own last
// attempt, that fails the record if it is not finished, is. It is given the
// request's context, which ends if its client leaves, so its writes run on a
// context of their own, as a fail that the database committed but answered
// as failed would leave the record failed, its job not cancelled, and nothing
// recorded. OnCancel panics unless kind T has a worker, and if it has a fail
// already.
func OnCancel[T Args](r *Registry, fail func(ctx context.Context, db *database.DB, args T) error) {
	var zero T
	kind := zero.Kind()
	switch {
	case !slices.Contains(r.kinds, kind):
		panic(fmt.Sprintf("jobs: the job %s has no worker to fail the record of; Register one first", kind))
	case r.cancels[kind] != nil:
		panic(fmt.Sprintf("jobs: the kind %s has a fail on cancellation already", kind))
	}
	if r.cancels == nil {
		r.cancels = map[string]func(context.Context, *database.DB, []byte) error{}
	}
	r.cancels[kind] = func(ctx context.Context, db *database.DB, raw []byte) error {
		var args T
		if err := json.Unmarshal(raw, &args); err != nil {
			return fmt.Errorf("jobs: read the arguments of the job %s: %w", kind, err)
		}
		return fail(ctx, db, args)
	}
}

// Uncancellable keeps the jobs of args's kind from being cancelled
// (Queue.Cancel): those whose work deletes what the instance says it deletes
// (PRD FR-JOBS-02), as the expiry of an export's file, the hard deletion of a
// workspace, or a retention job of FR-GDPR-03, as the audit log's. A periodic
// one runs again at its next period, and a retry of a failed one runs it
// again at once. Uncancellable panics unless args's kind has a worker.
func Uncancellable(r *Registry, args Args) {
	kind := args.Kind()
	if !slices.Contains(r.kinds, kind) {
		panic(fmt.Sprintf("jobs: the job %s has no worker; Register one first", kind))
	}
	if !slices.Contains(r.uncancellable, kind) {
		r.uncancellable = append(r.uncancellable, kind)
	}
}

// Filter narrows List.
type Filter struct {
	// Category, if not empty, keeps the jobs of that category, and Kind, if
	// not empty, those of that kind.
	Category Category
	Kind     string
}

// List returns at most limit of the jobs that f keeps, but completed ones,
// the newest first: those enqueued before the job before, or from the newest
// if before is zero. It reads them in tx, a transaction of the request pool,
// as Summary reads its counts on the request pool, so that the admin screen
// never waits for the workers' connections, which PoolSize leaves none spare
// of.
func (q *Queue) List(ctx context.Context, tx pgx.Tx, f Filter, before int64, limit int) ([]Info, error) {
	states := categoryStates[f.Category]
	if f.Category == "" {
		for _, c := range Categories {
			states = append(states, categoryStates[c]...)
		}
	}
	params := river.NewJobListParams().States(states...).OrderBy(river.JobListOrderByID, river.SortOrderDesc).
		First(max(1, min(limit, 10_000)))
	if f.Kind != "" {
		params = params.Kinds(f.Kind)
	}
	if before > 0 {
		params = params.Where("id < @before", river.NamedArgs{"before": before})
	}
	res, err := q.client.JobListTx(ctx, tx, params)
	if err != nil {
		return nil, fmt.Errorf("jobs: list the jobs: %w", err)
	}
	out := make([]Info, len(res.Jobs))
	for i, row := range res.Jobs {
		out[i] = q.info(row)
	}
	return out, nil
}

// Job returns the job id, which it reads on the request pool, as List does,
// in a transaction of scope.
func (q *Queue) Job(ctx context.Context, scope database.Scope, id int64) (Info, error) {
	var info Info
	err := q.db.InTx(ctx, scope, func(tx pgx.Tx) error {
		row, err := q.client.JobGetTx(ctx, tx, id)
		if err != nil {
			return jobError(err)
		}
		info = q.info(row)
		return nil
	})
	return info, err
}

// KindCount counts the jobs of a kind, or of every kind, in each category.
type KindCount struct {
	Kind                          string
	Queued, Running, Failed, Dead int64
}

// Summary is the health of the queue.
type Summary struct {
	// Kinds count the jobs of each kind that has jobs that are not
	// completed, in the order of the kinds, and Total those of every kind.
	Kinds []KindCount
	Total KindCount
	// OldestQueued is when the job that has waited longest to run, of those
	// that are due, became due, or zero if none waits: how far behind the
	// workers are.
	OldestQueued time.Time
}

// Summary returns the health of the queue, which it reads on the request
// pool.
func (q *Queue) Summary(ctx context.Context) (Summary, error) {
	var s Summary
	table := pgx.Identifier{schema, "river_job"}.Sanitize()
	rows, err := q.db.Pool().Query(ctx, `SELECT kind,
		count(*) FILTER (WHERE state IN ('available', 'scheduled', 'pending')),
		count(*) FILTER (WHERE state = 'running'),
		count(*) FILTER (WHERE state = 'retryable'),
		count(*) FILTER (WHERE state IN ('discarded', 'cancelled'))
		FROM `+table+` WHERE state <> 'completed' GROUP BY kind ORDER BY kind`)
	if err != nil {
		return Summary{}, fmt.Errorf("jobs: count the jobs: %w", err)
	}
	s.Kinds, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (KindCount, error) {
		var c KindCount
		err := r.Scan(&c.Kind, &c.Queued, &c.Running, &c.Failed, &c.Dead)
		return c, err
	})
	if err != nil {
		return Summary{}, fmt.Errorf("jobs: count the jobs: %w", err)
	}
	for _, c := range s.Kinds {
		s.Total.Queued += c.Queued
		s.Total.Running += c.Running
		s.Total.Failed += c.Failed
		s.Total.Dead += c.Dead
	}
	var oldest *time.Time
	if err := q.db.Pool().QueryRow(ctx, `SELECT min(scheduled_at) FROM `+table+
		` WHERE state = 'available'`).Scan(&oldest); err != nil {
		return Summary{}, fmt.Errorf("jobs: read the oldest job: %w", err)
	}
	if oldest != nil {
		s.OldestQueued = oldest.UTC()
	}
	return s, nil
}

// Retry makes the job id, which failed its last attempt or is dead, run again
// at once, as the same job, in tx, and calls record in tx with the job as it
// was, as for the audit log, and returns the job as tx leaves it. It returns
// ErrJobNotFound, ErrNotRetryable for a job that waits or runs, or completed,
// and ErrDuplicate for a dead job of a unique kind whose equal job waits or
// runs, and changes nothing then. It locks the job's row in tx before it
// reads it, so that the job stays as it read it until tx ends: River's retry
// makes any job that does not run available again, a completed one too, so a
// job that the queue made due, ran, and completed between the read and the
// retry would otherwise run twice. A retry of a job that a cancellation ended
// takes off the mark that River's cancellation left in its metadata, which
// River's retry keeps, and which would otherwise cancel the job again at its
// first attempt that fails or snoozes, rather than attempt it again.
func (q *Queue) Retry(ctx context.Context, tx pgx.Tx, id int64,
	record func(ctx context.Context, tx pgx.Tx, before Info) error) (Info, error) {
	table := pgx.Identifier{schema, "river_job"}.Sanitize()
	var locked int64
	err := tx.QueryRow(ctx, `SELECT id FROM `+table+` WHERE id = $1 FOR UPDATE`, id).Scan(&locked)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return Info{}, ErrJobNotFound
	case err != nil:
		return Info{}, fmt.Errorf("jobs: lock the job: %w", err)
	}
	row, err := q.client.JobGetTx(ctx, tx, id)
	if err != nil {
		return Info{}, jobError(err)
	}
	before := q.info(row)
	if !before.Retryable {
		return Info{}, ErrNotRetryable
	}
	// A savepoint keeps the unique index's refusal from aborting tx.
	sp, err := tx.Begin(ctx)
	if err != nil {
		return Info{}, err
	}
	row, err = q.client.JobRetryTx(ctx, sp, id)
	var pgErr *pgconn.PgError
	switch {
	case errors.As(err, &pgErr) && pgErr.Code == "23505":
		_ = sp.Rollback(ctx)
		return Info{}, ErrDuplicate
	case err != nil:
		_ = sp.Rollback(ctx)
		return Info{}, jobError(err)
	}
	if _, err := sp.Exec(ctx, `UPDATE `+table+` SET metadata = metadata - $2::text WHERE id = $1`,
		id, cancelMark); err != nil {
		_ = sp.Rollback(ctx)
		return Info{}, fmt.Errorf("jobs: take off the job's cancellation: %w", err)
	}
	if err := sp.Commit(ctx); err != nil {
		return Info{}, err
	}
	if err := record(ctx, tx, before); err != nil {
		return Info{}, err
	}
	return q.info(row), nil
}

// Cancel ends the job id, which waits or runs, and calls record in the
// transaction of the cancellation, which it begins on db, the request pool,
// with scope, with the job as it was, as for the audit log, and returns the
// job as the transaction left it: one that waited is cancelled at once,
// without a notification of the workers, which a retry of the job could
// otherwise meet, and one that runs once its work, whose context is
// cancelled, returns, unless it returns no error, as having finished. Before that, it fails the record of
// the job's work, if the job's kind keeps one (OnCancel), so that it never
// waits for a job that will not run. It returns ErrJobNotFound, and
// ErrNotCancellable for a job that neither waits nor runs, one that runs
// whose cancellation has been asked for already, which ends once its work
// returns, or of a kind that is not cancelled (Uncancellable), and changes
// nothing then, and the fail's error as it is, ErrNotCancellable for a record
// that the job's work has finished already, or that is gone, among them, as
// of a job whose earlier cancellation failed its record. The fail runs before
// the transaction of the cancellation, rather than in it, as it may delete
// what the work stored, and the job may finish meanwhile, as one whose work
// finds its record failed does: the record stays failed then, as the
// cancellation was asked for, and the job's work, if it runs on, finds it
// finished, as a fail is the work's own last attempt's; a fail after the
// cancellation would leave, if it failed, a record that waits for ever. A job
// whose kind has a fail, and which finished once the fail ran, is so returned
// as it is, and record is called all the same, as the fail changed what its
// user sees; a job of any other kind that finished since it was read, as one
// that another cancellation ended meanwhile, or that runs, and whose
// cancellation another asked for meanwhile, is not cancelled
// (ErrNotCancellable), and not recorded, as nothing changed. Once the fail
// has run, the cancellation goes on whether or not ctx, a request's, ends,
// and if its transaction fails all the same, Cancel returns a *FailedError,
// whose caller records the failed cancellation in a transaction of its own.
func (q *Queue) Cancel(ctx context.Context, scope database.Scope, id int64,
	record func(ctx context.Context, tx pgx.Tx, before Info) error) (Info, error) {
	before, err := q.Job(ctx, scope, id)
	if err != nil {
		return Info{}, err
	}
	if !before.Cancellable {
		return Info{}, ErrNotCancellable
	}
	fail := q.cancels[before.Kind]
	if fail != nil {
		if err := fail(ctx, q.db, before.Args); err != nil {
			return Info{}, err
		}
		// The fail changed what the job's user sees, so a client that leaves
		// now does not keep the cancellation from being recorded.
		var stop context.CancelFunc
		ctx, stop = context.WithTimeout(context.WithoutCancel(ctx), cancelTimeout)
		defer stop()
	}
	var after Info
	err = q.db.InTx(ctx, scope, func(tx pgx.Tx) error {
		// The job's row is locked before it is read again, so that it stays
		// as read until the cancellation.
		var state string
		var asked bool
		err := tx.QueryRow(ctx, `SELECT state::text, metadata ? $2::text FROM `+
			pgx.Identifier{schema, "river_job"}.Sanitize()+` WHERE id = $1 FOR UPDATE`, id, cancelMark).
			Scan(&state, &asked)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return ErrJobNotFound
		case err != nil:
			return fmt.Errorf("jobs: lock the job: %w", err)
		}
		switch js := rivertype.JobState(state); {
		case js == rivertype.JobStateRunning:
			// One that runs is cancelled once its work returns, which River's
			// cancellation tells the worker that runs it. One whose
			// cancellation another asked for meanwhile is left to that one,
			// unless a fail ran, as the fail changed what its user sees.
			if fail == nil && asked {
				return ErrNotCancellable
			}
			if _, err := q.client.JobCancelTx(ctx, tx, id); err != nil {
				return jobError(err)
			}
		case slices.Contains(cancelStates, js):
			// One that waits is cancelled at once, without River's
			// notification of the workers, which no worker runs it for:
			// a worker that it reached late, once a retry had made the job
			// run again, would cancel that run, as River's worker keeps a
			// cancellation that comes while it fetches for a job that the
			// fetch then takes.
			if _, err := tx.Exec(ctx, `UPDATE `+pgx.Identifier{schema, "river_job"}.Sanitize()+
				` SET state = 'cancelled', finalized_at = now() WHERE id = $1`, id); err != nil {
				return fmt.Errorf("jobs: cancel the job: %w", err)
			}
		case fail == nil:
			// One that finished since it was read, as one that another
			// cancellation, or its own work, ended meanwhile, is left as it
			// is, which changed nothing.
			return ErrNotCancellable
		}
		// A job whose fail ran, and which finished meanwhile, is returned as
		// it is.
		row, err := q.client.JobGetTx(ctx, tx, id)
		if err != nil {
			return jobError(err)
		}
		after = q.info(row)
		return record(ctx, tx, before)
	})
	switch {
	case err != nil && fail != nil:
		return Info{}, &FailedError{Job: before, Err: err}
	case err != nil:
		return Info{}, err
	}
	return after, nil
}

// clientArgs are the keys of a job's arguments that hold the address and the
// user agent of the request that enqueued it, as an import's run carries them
// for the audit entry that it writes, which Info leaves out: they name no job,
// and are a member's personal data, which the audit log keeps.
var clientArgs = []string{"ip", "user_agent"}

// shownArgs returns the arguments args of a job without those of clientArgs.
func shownArgs(args []byte) json.RawMessage {
	var m map[string]json.RawMessage
	if json.Unmarshal(args, &m) != nil {
		return args
	}
	n := len(m)
	for _, k := range clientArgs {
		delete(m, k)
	}
	if len(m) == n {
		return args
	}
	shown, err := json.Marshal(m)
	if err != nil {
		return json.RawMessage("{}")
	}
	return shown
}

// info returns the job of a row.
func (q *Queue) info(row *rivertype.JobRow) Info {
	i := Info{ID: row.ID, Kind: row.Kind, State: string(row.State), Category: categoryOf(row.State),
		Attempt: row.Attempt, MaxAttempts: row.MaxAttempts, CreatedAt: row.CreatedAt.UTC(),
		ScheduledAt: row.ScheduledAt.UTC(), Args: shownArgs(row.EncodedArgs), Errors: len(row.Errors)}
	if row.AttemptedAt != nil {
		i.AttemptedAt = row.AttemptedAt.UTC()
	}
	if row.FinalizedAt != nil {
		i.FinalizedAt = row.FinalizedAt.UTC()
	}
	if n := len(row.Errors); n > 0 {
		// The credentials are redacted before the cut, which might
		// otherwise leave a URL's password without the @ that marks it.
		i.LastError = cut(config.RedactCredentials(row.Errors[n-1].Error), errorBytes)
	}
	i.Retryable = slices.Contains(retryStates, row.State)
	i.Cancellable = slices.Contains(cancelStates, row.State) && !slices.Contains(q.uncancellable, row.Kind) &&
		!cancelAsked(row)
	return i
}

// cancelAsked reports whether the job of row runs, and its cancellation has
// been asked for already (cancelMark), which ends it once its work returns.
func cancelAsked(row *rivertype.JobRow) bool {
	if row.State != rivertype.JobStateRunning {
		return false
	}
	var metadata map[string]json.RawMessage
	return json.Unmarshal(row.Metadata, &metadata) == nil && metadata[cancelMark] != nil
}

// jobError returns err as ErrJobNotFound if it is River's for a job that does
// not exist.
func jobError(err error) error {
	if errors.Is(err, rivertype.ErrNotFound) {
		return ErrJobNotFound
	}
	return fmt.Errorf("jobs: %w", err)
}

// cut returns s cut to at most n bytes, at a character's boundary.
func cut(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}
