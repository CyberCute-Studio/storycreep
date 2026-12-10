package database

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
)

// ErrBackupRunning is returned by HoldOffBackup while a backup runs, or waits
// to start: a blob that a row of the backup's snapshot refers to must stay in
// the store until the backup has copied it, so the deletion waits, and its
// caller leaves it to a later attempt, as it does a deletion that the store
// fails.
var ErrBackupRunning = errors.New("a backup of the instance is running, and keeps the files of the assets' store " +
	"until it has copied them; the deletion is left to a later attempt")

// HoldOffBackup takes BackupLock, shared, in tx, until tx ends, or returns
// ErrBackupRunning, taking nothing, while a backup holds the lock or waits for
// it (LockForBackup), as PostgreSQL makes a request for a shared lock wait
// behind one for the exclusive lock, which pg_try_advisory_xact_lock_shared
// then refuses. Every deletion of a blob of the assets' store runs in such a
// transaction, for as long as the store takes to delete the blob (package
// asset, DeleteBlob), so that a backup, which waits for those transactions
// before it takes its snapshot of the database, finds in the store every blob
// that a row of its snapshot refers to, however long it takes to copy them
// (PRD FR-DATA-05 AC3).
func HoldOffBackup(ctx context.Context, tx pgx.Tx) error {
	var held bool
	if err := tx.QueryRow(ctx, "SELECT pg_try_advisory_xact_lock_shared($1)", BackupLock).Scan(&held); err != nil {
		return fmt.Errorf("take the lock that keeps a backup from starting: %w", err)
	}
	if !held {
		return ErrBackupRunning
	}
	return nil
}

// sessionTimeoutsOff switches off, for the session, the timeouts that would
// end a backup's or a restore's wait for a lock, a statement that copies a
// large table, its transaction, which reads every table in one snapshot or
// loads every row, or its session while that transaction waits idle for the
// assets' store; PostgreSQL 17 added transaction_timeout.
const sessionTimeoutsOff = `SELECT set_config(name, '0', false) FROM pg_settings
	WHERE name IN ('lock_timeout', 'statement_timeout', 'idle_session_timeout', 'transaction_timeout',
		'idle_in_transaction_session_timeout')`

// TimeoutsOff switches off the session's timeouts that would end a backup or
// a restore partway (sessionTimeoutsOff).
func TimeoutsOff(ctx context.Context, conn *pgx.Conn) error {
	if _, err := conn.Exec(ctx, sessionTimeoutsOff); err != nil {
		return fmt.Errorf("switch off the session's timeouts: %w", err)
	}
	return nil
}

// BackupLocks are the advisory locks that a backup's session holds
// (LockForBackup).
type BackupLocks struct {
	conn                       *pgx.Conn
	migrations, goose, deletes bool
}

// LockForBackup takes, on conn, the session of a backup's admin login whose
// timeouts are off (TimeoutsOff), the locks that the backup holds: BackupLock,
// exclusively, until Release, so that no blob of the assets' store is deleted
// from before the backup's snapshot until it has copied the blobs
// (HoldOffBackup); and the migration lock and gooseLock, shared, until
// ReleaseMigrations, so that no migration changes the tables while the backup
// reads them, not even one that goose still applies after the session of its
// Migrate, and with it the migration lock, has ended, and a server that
// starts meanwhile applies its migrations once the backup has read the
// database. It waits for each, calling waiting first with what it waits for,
// if it must: the deletions of blobs that have begun, or another backup, and
// then a server that applies migrations. BackupLock comes first, so that a
// backup that waits for another, which may copy the files for hours, holds
// no migration lock meanwhile, which would keep a server that starts waiting
// as long.
func LockForBackup(ctx context.Context, conn *pgx.Conn, waiting func(what string)) (*BackupLocks, error) {
	l := &BackupLocks{conn: conn}
	for _, step := range []struct {
		try, wait, what string
		key             int64
		held            *bool
	}{
		{"SELECT pg_try_advisory_lock($1)", "SELECT pg_advisory_lock($1)",
			"the deletions of files of the assets' store that have begun, or another backup", BackupLock, &l.deletes},
		{"SELECT pg_try_advisory_lock_shared($1)", "SELECT pg_advisory_lock_shared($1)",
			"a server that applies migrations to the database", migrationLock, &l.migrations},
		{"SELECT pg_try_advisory_lock_shared($1)", "SELECT pg_advisory_lock_shared($1)",
			"a server that applies migrations to the database", gooseLock, &l.goose},
	} {
		var held bool
		if err := conn.QueryRow(ctx, step.try, step.key).Scan(&held); err != nil {
			_ = l.Release(context.WithoutCancel(ctx))
			return nil, fmt.Errorf("take the backup's locks: %w", err)
		}
		if !held {
			if waiting != nil {
				waiting(step.what)
			}
			if _, err := conn.Exec(ctx, step.wait, step.key); err != nil {
				_ = l.Release(context.WithoutCancel(ctx))
				return nil, fmt.Errorf("take the backup's locks: %w", err)
			}
		}
		*step.held = true
	}
	return l, nil
}

// ReleaseMigrations releases the migration lock and gooseLock, once the
// backup has read the database.
func (l *BackupLocks) ReleaseMigrations(ctx context.Context) error {
	for _, lock := range []struct {
		held *bool
		key  int64
	}{{&l.goose, gooseLock}, {&l.migrations, migrationLock}} {
		if !*lock.held {
			continue
		}
		if _, err := l.conn.Exec(ctx, "SELECT pg_advisory_unlock_shared($1)", lock.key); err != nil {
			return fmt.Errorf("release the migration lock: %w", err)
		}
		*lock.held = false
	}
	return nil
}

// Release releases the locks that the backup still holds, and returns an
// error unless its session held BackupLock until then. The session's end
// releases them too, so a backup whose session ended, as when the database
// server restarted, holds none, and the deletions of blobs went on from then.
func (l *BackupLocks) Release(ctx context.Context) error {
	err := l.ReleaseMigrations(ctx)
	if l.deletes {
		var held bool
		if uerr := l.conn.QueryRow(ctx, "SELECT pg_advisory_unlock($1)", BackupLock).Scan(&held); uerr != nil {
			return errors.Join(err, fmt.Errorf("release the backup lock: %w", uerr))
		}
		l.deletes = false
		if !held {
			err = errors.Join(err, errors.New("the backup's session no longer held the backup lock"))
		}
	}
	return err
}
