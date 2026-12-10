// Package instanceadmin is the instance-admin area's own work (PRD
// FR-ADMIN-03, FR-JOBS-02, plan note N121): the overview of the instance,
// its effective configuration with its secrets redacted, the test of its
// email, the list, retry, and cancellation of its jobs, and the audit log's
// record of an instance admin's every request where only operator accounts
// may use the area. The accounts and the workspaces that an admin suspends and
// deletes are packages account's and workspace's, and the counts of what the
// workspaces hold come through the maintenance path, which this package does
// not open (Counter).
//
// Every function checks that the user that it acts for is an active
// instance admin, in the transaction that it reads or changes in, so that a
// route's own check is not the only one.
package instanceadmin

import (
	"context"
	"errors"
	"fmt"
	"net/mail"
	"runtime"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"golang.org/x/text/language"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/email"
	"github.com/CyberCute-Studio/storycreep/server/internal/i18n"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/jobs"
	"github.com/CyberCute-Studio/storycreep/server/internal/version"
)

// BackupAge is the age of the last backup past which the overview warns, as
// storycreep doctor does (PRD R13).
const BackupAge = 7 * 24 * time.Hour

var (
	// ErrNotInstanceAdmin is returned for a user who is not an active
	// instance admin.
	ErrNotInstanceAdmin = errors.New("instanceadmin: the user is not an instance admin")
	// ErrEmailNotConfigured is returned by TestEmail on an instance that
	// sends no email.
	ErrEmailNotConfigured = errors.New("instanceadmin: the instance sends no email")
)

// EmailError is TestEmail's error for a message that the SMTP server did not
// take. Reason says why, with the user and the password of a URL redacted.
type EmailError struct {
	Reason string
}

func (e *EmailError) Error() string { return "instanceadmin: the test message failed: " + e.Reason }

// DB is the database that the Service reads, the application login's.
type DB interface {
	InTx(ctx context.Context, scope database.Scope, fn func(tx pgx.Tx) error) error
	// Pending returns the migrations that the database has not applied
	// (database.DB.Pending).
	Pending(ctx context.Context) ([]int64, error)
}

// Queue is the job queue (package jobs).
type Queue interface {
	Summary(ctx context.Context) (jobs.Summary, error)
	List(ctx context.Context, tx pgx.Tx, f jobs.Filter, before int64, limit int) ([]jobs.Info, error)
	Retry(ctx context.Context, tx pgx.Tx, id int64,
		record func(ctx context.Context, tx pgx.Tx, before jobs.Info) error) (jobs.Info, error)
	Cancel(ctx context.Context, scope database.Scope, id int64,
		record func(ctx context.Context, tx pgx.Tx, before jobs.Info) error) (jobs.Info, error)
}

// Counter counts what the instance's workspaces hold, through the
// maintenance path (maintenance.DB.InstanceCounts).
type Counter interface {
	InstanceCounts(ctx context.Context) (Counts, error)
}

// Counts are what the instance's workspaces hold.
type Counts struct {
	Projects, Assets, Releases, StorageBytes int64
}

// WorkspaceCounts are what a workspace holds, which the list of the
// instance's workspaces shows, through the maintenance path
// (maintenance.DB.WorkspaceCounts).
type WorkspaceCounts struct {
	Members, Projects, StorageBytes int64
}

// Mailer sends the instance's email (package email).
type Mailer interface {
	Settings(ctx context.Context) (config.SMTP, bool, error)
	Deliver(ctx context.Context, settings config.SMTP, msg email.Message) error
}

// Options configure a Service.
type Options struct {
	Queue   Queue
	Counter Counter
	Mailer  Mailer
	// Config is the instance's configuration, which Configuration shows.
	Config *config.Config
}

// Service is the instance-admin area's work.
type Service struct {
	db      DB
	queue   Queue
	counter Counter
	mailer  Mailer
	cfg     *config.Config
}

// New returns a Service that reads db, with opts.
func New(db DB, opts Options) *Service {
	return &Service{db: db, queue: opts.Queue, counter: opts.Counter, mailer: opts.Mailer, cfg: opts.Config}
}

// Overview is the instance as the overview of the instance admin screens
// shows it.
type Overview struct {
	Version version.Info
	// OS and Arch are the platform that the server runs on.
	OS, Arch string
	// PostgresVersion is the database server's version, Migration the last
	// migration that the database applied, and Pending those that it has yet
	// to apply, of the server's, in ascending order.
	PostgresVersion string
	Migration       int64
	Pending         []int64
	// Jobs is the health of the job queue.
	Jobs jobs.Summary
	// Counts are what the workspaces hold, and Users and Workspaces how many
	// accounts and workspaces have each status.
	Counts     Counts
	Users      StatusCounts
	Workspaces StatusCounts
	// LastBackup is when the last backup was taken, or zero if none has
	// been, and BackupWarning says that none has been, or that the last is
	// older than BackupAge (PRD R13).
	LastBackup    time.Time
	BackupWarning bool
	// EmailConfigured says that the instance sends email.
	EmailConfigured bool
}

// StatusCounts count accounts or workspaces by their status.
type StatusCounts struct {
	Active, Suspended, PendingDeletion int64
}

// Overview returns the overview of the instance, which the instance admin
// adminID asks for. It returns ErrNotInstanceAdmin unless adminID is one.
func (s *Service) Overview(ctx context.Context, adminID ids.UUID) (Overview, error) {
	o := Overview{Version: version.Get(), OS: runtime.GOOS, Arch: runtime.GOARCH}
	err := s.db.InTx(ctx, database.Scope{UserID: adminID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		if err := checkInstanceAdmin(ctx, q, adminID); err != nil {
			return err
		}
		row, err := q.AdminOverview(ctx)
		if err != nil {
			return fmt.Errorf("instanceadmin: read the instance: %w", err)
		}
		o.Users = StatusCounts{Active: row.ActiveUsers, Suspended: row.SuspendedUsers,
			PendingDeletion: row.DeletedUsers}
		o.Workspaces = StatusCounts{Active: row.ActiveWorkspaces, Suspended: row.SuspendedWorkspaces,
			PendingDeletion: row.DeletedWorkspaces}
		o.PostgresVersion = row.PostgresVersion
		if row.LastBackupAt.Valid {
			o.LastBackup = row.LastBackupAt.Time.UTC()
		}
		// goose's table is no table of the queries' schema. It adds a row
		// each time it applies a migration, or rolls one back, so a
		// version's latest row says whether it is applied, as Pending reads
		// them.
		return tx.QueryRow(ctx, `SELECT coalesce(max(version_id), 0) FROM (
			SELECT DISTINCT ON (version_id) version_id, is_applied FROM public.goose_db_version
			ORDER BY version_id, id DESC
		) latest WHERE is_applied`).Scan(&o.Migration)
	})
	if err != nil {
		return Overview{}, err
	}
	o.BackupWarning = o.LastBackup.IsZero() || time.Since(o.LastBackup) > BackupAge
	if o.Pending, err = s.db.Pending(ctx); err != nil {
		return Overview{}, fmt.Errorf("instanceadmin: read the pending migrations: %w", err)
	}
	if o.Jobs, err = s.queue.Summary(ctx); err != nil {
		return Overview{}, err
	}
	if o.Counts, err = s.counter.InstanceCounts(ctx); err != nil {
		return Overview{}, err
	}
	if _, o.EmailConfigured, err = s.mailer.Settings(ctx); err != nil {
		return Overview{}, fmt.Errorf("instanceadmin: read the email settings: %w", err)
	}
	return o, nil
}

// Configuration is the instance's effective configuration, as the instance
// admin screens show it.
type Configuration struct {
	// Entries are every key's effective value and where it came from, a
	// secret key's redacted, and the user and the password of a URL in a
	// value that is not redacted (FR-ADMIN-03 AC2), in the order of the
	// reference.
	Entries []config.Entry
	// Capabilities are what the configuration resolves to (PRD §10.3).
	Capabilities []config.Capability
	// Warnings are the settings that are valid but probably not what the
	// operator meant.
	Warnings []string
	// File is the configuration file that was read, or "" if none was.
	File string
}

// Configuration returns the instance's effective configuration, which the
// instance admin adminID asks for, with its secrets redacted. It returns
// ErrNotInstanceAdmin unless adminID is one.
func (s *Service) Configuration(ctx context.Context, adminID ids.UUID) (Configuration, error) {
	if err := s.check(ctx, adminID); err != nil {
		return Configuration{}, err
	}
	c := Configuration{Entries: s.cfg.Entries(), Capabilities: s.cfg.Capabilities.Describe(),
		Warnings: s.cfg.Warnings(), File: s.cfg.File()}
	for i, e := range c.Entries {
		c.Entries[i].Value = config.RedactCredentials(e.Value)
	}
	for i, w := range c.Warnings {
		c.Warnings[i] = config.RedactCredentials(w)
	}
	return c, nil
}

// TestEmail sends a test message to the address of the instance admin
// adminID, which the admin asks for, from client, through the instance's SMTP
// server, and records that in the audit log, whether or not the server took
// it, and whether or not the request's client still waits once it has been
// sent, as the message may have gone. It returns ErrNotInstanceAdmin unless
// adminID is one, ErrEmailNotConfigured on an instance that sends no email,
// and an *EmailError if the server did not take the message, but the error of
// the record, rather than the test's outcome, if the audit log did not take
// it, as an unrecorded test is a failure of its own, whose error the API
// answers and logs as the server's, as a failed cancellation's record does
// (CancelJob); a test sent again goes to the admin's own address alone.
func (s *Service) TestEmail(ctx context.Context, adminID ids.UUID, client audit.Client) error {
	var to mail.Address
	var locale string
	err := s.db.InTx(ctx, database.Scope{UserID: adminID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		if err := checkInstanceAdmin(ctx, q, adminID); err != nil {
			return err
		}
		p, err := q.AccountProfile(ctx, uuid(adminID))
		if err != nil {
			return fmt.Errorf("instanceadmin: read the admin's address: %w", err)
		}
		to = mail.Address{Name: p.DisplayName, Address: p.Email}
		locale = p.Locale.String
		return nil
	})
	if err != nil {
		return err
	}
	settings, configured, err := s.mailer.Settings(ctx)
	switch {
	case err != nil:
		return fmt.Errorf("instanceadmin: read the email settings: %w", err)
	case !configured:
		return ErrEmailNotConfigured
	}
	sendErr := s.mailer.Deliver(ctx, settings, testMessage(s.cfg.PublicURL, locale, to))
	result := audit.ResultSuccess
	if sendErr != nil {
		result = audit.ResultFailure
	}
	rctx, stop := context.WithTimeout(context.WithoutCancel(ctx), recordTimeout)
	defer stop()
	if err := s.Record(rctx, audit.Entry{Action: audit.ActionEmailTest, ActorUserID: adminID, SubjectID: adminID,
		Result: result, IP: client.IP, UserAgent: client.UserAgent}); err != nil {
		return err
	}
	if sendErr != nil {
		return &EmailError{Reason: config.RedactCredentials(sendErr.Error())}
	}
	return nil
}

// testMessage returns the test message to the address to, in the locale, a
// BCP 47 tag, or the source locale if it is none.
func testMessage(u config.PublicURL, locale string, to mail.Address) email.Message {
	tag, err := language.Parse(locale)
	if err != nil {
		tag = i18n.Source
	}
	l := i18n.Default().Localizer(tag)
	return email.Message{To: to, Subject: l.Format(i18n.Message{Key: i18n.K("email.test.subject")}),
		Body: l.Format(i18n.Message{Key: i18n.K("email.test.body"), Args: i18n.Args{"site": u.URL().Host}})}
}

// ListJobs returns at most limit of the jobs that f keeps, but completed
// ones, the newest first, before the job before, if it is not zero, which the
// instance admin adminID asks for (FR-JOBS-02), as jobs.Queue.List does. It
// returns ErrNotInstanceAdmin unless adminID is one.
func (s *Service) ListJobs(ctx context.Context, adminID ids.UUID, f jobs.Filter, before int64, limit int) (
	[]jobs.Info, error) {
	var list []jobs.Info
	err := s.db.InTx(ctx, database.Scope{UserID: adminID}, func(tx pgx.Tx) error {
		if err := checkInstanceAdmin(ctx, queries.New(tx), adminID); err != nil {
			return err
		}
		var err error
		list, err = s.queue.List(ctx, tx, f, before, limit)
		return err
	})
	return list, err
}

// RetryJob makes the job id, which failed its last attempt or is dead, run
// again at once, which the instance admin adminID asks for, from client, and
// records that in the audit log, in one transaction (FR-JOBS-02 AC2), and
// returns the job. It returns ErrNotInstanceAdmin unless adminID is one, and
// what jobs.Queue.Retry returns.
func (s *Service) RetryJob(ctx context.Context, adminID ids.UUID, id int64, client audit.Client) (jobs.Info,
	error) {
	var job jobs.Info
	err := s.db.InTx(ctx, database.Scope{UserID: adminID}, func(tx pgx.Tx) error {
		if err := checkInstanceAdmin(ctx, queries.New(tx), adminID); err != nil {
			return err
		}
		var err error
		job, err = s.queue.Retry(ctx, tx, id, s.recordJob(audit.ActionJobRetry, audit.ResultSuccess, adminID, client))
		return err
	})
	return job, err
}

// CancelJob ends the job id, which waits or runs, which the instance admin
// adminID asks for, from client, failing the record of its work first where
// it keeps one, and records that in the audit log, in the transaction of the
// cancellation (FR-JOBS-02), and returns the job. A cancellation whose fail
// ran, but whose transaction then failed (jobs.FailedError), is recorded as
// failed, in a transaction of its own, as the fail changed what the job's
// user sees. It returns ErrNotInstanceAdmin unless adminID is one, and what
// jobs.Queue.Cancel returns.
func (s *Service) CancelJob(ctx context.Context, adminID ids.UUID, id int64, client audit.Client) (jobs.Info,
	error) {
	if err := s.check(ctx, adminID); err != nil {
		return jobs.Info{}, err
	}
	info, err := s.queue.Cancel(ctx, database.Scope{UserID: adminID}, id,
		func(ctx context.Context, tx pgx.Tx, before jobs.Info) error {
			if err := checkInstanceAdmin(ctx, queries.New(tx), adminID); err != nil {
				return err
			}
			return s.recordJob(audit.ActionJobCancel, audit.ResultSuccess, adminID, client)(ctx, tx, before)
		})
	var failed *jobs.FailedError
	if errors.As(err, &failed) {
		rctx, stop := context.WithTimeout(context.WithoutCancel(ctx), recordTimeout)
		defer stop()
		if rerr := s.db.InTx(rctx, database.Scope{UserID: adminID}, func(tx pgx.Tx) error {
			return s.recordJob(audit.ActionJobCancel, audit.ResultFailure, adminID, client)(rctx, tx, failed.Job)
		}); rerr != nil {
			return jobs.Info{}, errors.Join(err, fmt.Errorf("instanceadmin: record the failed cancellation: %w",
				rerr))
		}
	}
	return info, err
}

// recordTimeout is how long the record of a failed cancellation, or of an
// email test, may take, whether or not its request's client waits.
const recordTimeout = 30 * time.Second

// recordJob returns what records action, of an instance admin's retry or
// cancellation of a job, with result, in the audit log.
func (s *Service) recordJob(action audit.Action, result audit.Result, adminID ids.UUID,
	client audit.Client) func(ctx context.Context, tx pgx.Tx, before jobs.Info) error {
	return func(ctx context.Context, tx pgx.Tx, before jobs.Info) error {
		return audit.Record(ctx, tx, audit.Entry{Action: action, ActorUserID: adminID, Result: result,
			IP: client.IP, UserAgent: client.UserAgent, Metadata: map[string]any{"job_id": before.ID,
				"kind": before.Kind, "state": before.State}})
	}
}

// RecordAccess records the instance admin adminID's request, from client, of
// the route of the instance-admin area whose operation is operation, as the
// audit log records every request of the area where only operator accounts
// may use it (FR-ADMIN-03 AC3), before the route runs, whether or not it then
// changes something, which records its own event as well.
func (s *Service) RecordAccess(ctx context.Context, adminID ids.UUID, operation string, client audit.Client) error {
	return s.Record(ctx, audit.Entry{Action: audit.ActionAdminAccess, ActorUserID: adminID,
		Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent,
		Metadata: map[string]any{"operation": operation}})
}

// Record records e, an event of the instance-admin area that belongs to no
// workspace, by its actor, in a transaction of its own.
func (s *Service) Record(ctx context.Context, e audit.Entry) error {
	return s.db.InTx(ctx, database.Scope{UserID: e.ActorUserID}, func(tx pgx.Tx) error {
		return audit.Record(ctx, tx, e)
	})
}

// check returns ErrNotInstanceAdmin unless the user userID is an active
// instance admin.
func (s *Service) check(ctx context.Context, userID ids.UUID) error {
	return s.db.InTx(ctx, database.Scope{UserID: userID}, func(tx pgx.Tx) error {
		return checkInstanceAdmin(ctx, queries.New(tx), userID)
	})
}

// checkInstanceAdmin returns ErrNotInstanceAdmin unless the user userID is
// an active instance admin. It locks no row, unlike account.Service's admin
// changes, which lock the admin's so that two admins who suspend each other
// cannot leave the instance without one: an email test, a retry, or a
// cancellation writes no account's row, so one that commits beside its
// admin's suspension is as if it had committed first.
func checkInstanceAdmin(ctx context.Context, q *queries.Queries, userID ids.UUID) error {
	admin, err := q.InstanceAdmin(ctx, uuid(userID))
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return ErrNotInstanceAdmin
	case err != nil:
		return fmt.Errorf("instanceadmin: read whether the user is an instance admin: %w", err)
	case !admin:
		return ErrNotInstanceAdmin
	}
	return nil
}

func uuid(id ids.UUID) pgtype.UUID {
	return pgtype.UUID{Bytes: id, Valid: id != (ids.UUID{})}
}
