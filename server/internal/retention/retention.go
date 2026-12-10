// Package retention says how long a workspace keeps what its retention
// settings bound (PRD FR-GDPR-03, plan note N119): its operation log, before
// the compaction job folds the older operations into the summaries of their
// entities' history (package commands), its projects' trash and its own,
// before the purges delete what has been there for longer (packages trash
// and project), and its idempotency records, before the pruning job deletes
// them (package commands). The audit log's retention is the instance's,
// STORYCREEP_AUDIT_RETENTION_DAYS, as its entries outlive their workspaces,
// and some belong to none (package audit).
//
// A workspace's settings hold what its owners and admins set of them, under
// retention, each setting that they never set left out, so that it follows
// the default, which a later release may change. A setting outside its
// bounds, or that is not a whole number, which only a change of the database
// by hand could store, is taken for the default too, alone.
package retention

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/input"
)

// The defaults and the bounds of the settings. The operation log is kept for
// a month at least, longer than any idempotency record, so that a batch sent
// again while its record is kept is answered with its undo, which the log
// holds (PRD FR-EDIT-08), and a client that was away for less finds the
// operations that it missed; the idempotency records for a day at least
// (FR-API-03 AC4).
const (
	DefaultOperationLogDays = 180
	MinOperationLogDays     = 30
	MaxOperationLogDays     = 3650

	DefaultTrashDays = 30
	MinTrashDays     = 1
	MaxTrashDays     = 365

	DefaultIdempotencyHours = 24
	MinIdempotencyHours     = 24
	MaxIdempotencyHours     = 168
)

// Settings are a workspace's retention settings, as they apply.
type Settings struct {
	// OperationLogDays is how many days of 24 hours an operation stays in
	// the operation log, from when its batch applied, before the compaction
	// job folds it into its entities' history summaries.
	OperationLogDays int
	// TrashDays is how many days of 24 hours what is deleted stays in its
	// trash, a project's or the workspace's, from its deletion, before the
	// purge deletes it for good.
	TrashDays int
	// IdempotencyHours is how many hours a batch's idempotency record is
	// kept, from when the batch was answered, before the pruning job deletes
	// it.
	IdempotencyHours int
}

// Default are the settings of a workspace that set none.
var Default = Settings{OperationLogDays: DefaultOperationLogDays, TrashDays: DefaultTrashDays,
	IdempotencyHours: DefaultIdempotencyHours}

// OperationLog returns OperationLogDays as a duration.
func (s Settings) OperationLog() time.Duration {
	return time.Duration(s.OperationLogDays) * 24 * time.Hour
}

// Trash returns TrashDays as a duration.
func (s Settings) Trash() time.Duration { return time.Duration(s.TrashDays) * 24 * time.Hour }

// Idempotency returns IdempotencyHours as a duration.
func (s Settings) Idempotency() time.Duration { return time.Duration(s.IdempotencyHours) * time.Hour }

// Stored are a workspace's retention settings as its settings hold them:
// each that its owners and admins set, and nil for one that follows the
// default. As a change of the settings, nil is one that stays as it is.
type Stored struct {
	OperationLogDays *int `json:"operation_log_days,omitempty"`
	TrashDays        *int `json:"trash_days,omitempty"`
	IdempotencyHours *int `json:"idempotency_hours,omitempty"`
}

// Settings returns the settings that s applies: each that it sets within
// its bounds, and the default of every other.
func (s Stored) Settings() Settings {
	out := Default
	pick := func(v *int, lo, hi int, to *int) {
		if v != nil && *v >= lo && *v <= hi {
			*to = *v
		}
	}
	pick(s.OperationLogDays, MinOperationLogDays, MaxOperationLogDays, &out.OperationLogDays)
	pick(s.TrashDays, MinTrashDays, MaxTrashDays, &out.TrashDays)
	pick(s.IdempotencyHours, MinIdempotencyHours, MaxIdempotencyHours, &out.IdempotencyHours)
	return out
}

// Apply returns s with each setting that change sets set to it.
func (s Stored) Apply(change Stored) Stored {
	if change.OperationLogDays != nil {
		s.OperationLogDays = change.OperationLogDays
	}
	if change.TrashDays != nil {
		s.TrashDays = change.TrashDays
	}
	if change.IdempotencyHours != nil {
		s.IdempotencyHours = change.IdempotencyHours
	}
	return s
}

// Equal reports whether s and o set the same settings to the same values.
func (s Stored) Equal(o Stored) bool {
	same := func(a, b *int) bool { return (a == nil) == (b == nil) && (a == nil || *a == *b) }
	return same(s.OperationLogDays, o.OperationLogDays) && same(s.TrashDays, o.TrashDays) &&
		same(s.IdempotencyHours, o.IdempotencyHours)
}

// Check returns the settings that s sets outside their bounds, each as a
// field of the object field, such as retention.trash_days, or nil if it
// sets none.
func (s Stored) Check(field string) input.FieldErrors {
	var errs input.FieldErrors
	check := func(name string, v *int, lo, hi int) {
		if v != nil && (*v < lo || *v > hi) {
			errs = append(errs, input.FieldError{Field: field + "." + name,
				Message: fmt.Sprintf("must be from %d to %d", lo, hi)})
		}
	}
	check("operation_log_days", s.OperationLogDays, MinOperationLogDays, MaxOperationLogDays)
	check("trash_days", s.TrashDays, MinTrashDays, MaxTrashDays)
	check("idempotency_hours", s.IdempotencyHours, MinIdempotencyHours, MaxIdempotencyHours)
	return errs
}

// Decode returns the settings that doc, the retention object of a
// workspace's settings, holds as whole numbers, each on its own, and none of
// a doc that is null, or is not such an object, as no code writes: a setting
// that it holds as anything else, as a string, which only a change of the
// database by hand could store, is left out, and follows its default, as do
// all of those of such a doc, while the others apply.
func Decode(doc []byte) Stored {
	var fields map[string]json.RawMessage
	if json.Unmarshal(doc, &fields) != nil {
		return Stored{}
	}
	var s Stored
	pick := func(name string, to **int) {
		// A null leaves v nil, as a key left out does.
		var v *int
		if raw, ok := fields[name]; ok && json.Unmarshal(raw, &v) == nil {
			*to = v
		}
	}
	pick("operation_log_days", &s.OperationLogDays)
	pick("trash_days", &s.TrashDays)
	pick("idempotency_hours", &s.IdempotencyHours)
	return s
}

// Of returns, in q, a transaction of any scope, the retention settings of
// the workspace workspaceID, whatever its status, and the defaults if it no
// longer exists. The workspace table has no row-level security (§5.4).
func Of(ctx context.Context, q *queries.Queries, workspaceID ids.UUID) (Settings, error) {
	doc, err := q.WorkspaceRetention(ctx, pgtype.UUID{Bytes: workspaceID, Valid: true})
	return settingsOf(doc, err)
}

// Locked is Of, of a workspace that is active or suspended, as an instance
// admin's suspension pauses no retention (FR-ADMIN-03), or whose deletion's
// grace period has not passed, and locks the workspace's row FOR SHARE until
// the transaction ends (queries.LockWorkspaceRetention), so that a change of
// the settings, which locks the row first (workspace.Service.Update), either
// commits before Locked reads them, or waits until the transaction ends. A
// job that deletes what has passed its time, or sets anew when it passes, in
// the transaction, does so as the settings say until it ends, and never
// undoes a change that committed meanwhile, which its owner or admin was told
// of, as one that read them without the lock could, between its read and its
// deletion. The transaction takes it before any other lock of the
// workspace's rows, as a change of the settings takes the row's before it
// changes the projects in the trash, so that neither waits for the other
// while the other waits for it. Locked reports false, without settings, and
// without waiting, of a workspace that no longer exists, or whose deletion is
// due, whose hard deletion deletes every row of it, and holds its row for as
// long as its cascade takes, minutes of a large one: the job does nothing of
// it, rather than wait for it.
func Locked(ctx context.Context, q *queries.Queries, workspaceID ids.UUID) (Settings, bool, error) {
	doc, err := q.LockWorkspaceRetention(ctx, pgtype.UUID{Bytes: workspaceID, Valid: true})
	if errors.Is(err, pgx.ErrNoRows) {
		return Settings{}, false, nil
	}
	s, err := settingsOf(doc, err)
	return s, err == nil, err
}

// settingsOf returns the settings of doc, which a query returned with err.
func settingsOf(doc []byte, err error) (Settings, error) {
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return Default, nil
	case err != nil:
		return Settings{}, fmt.Errorf("retention: read the workspace's retention settings: %w", err)
	}
	return Decode(doc).Settings(), nil
}
