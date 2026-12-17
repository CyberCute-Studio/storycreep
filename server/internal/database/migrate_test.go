package database_test

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/slug"
)

// withMigrations returns the embedded migrations plus extra, which maps file
// names to their SQL after the -- +goose Up line.
func withMigrations(t *testing.T, extra map[string]string) fs.FS {
	t.Helper()
	m := fstest.MapFS{}
	err := fs.WalkDir(database.Migrations(), ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		data, err := fs.ReadFile(database.Migrations(), p)
		m[p] = &fstest.MapFile{Data: data}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	for name, sql := range extra {
		m[name] = &fstest.MapFile{Data: []byte("-- +goose Up\n" + sql + "\n")}
	}
	return m
}

func embeddedVersions(t *testing.T) []int64 {
	t.Helper()
	names, err := fs.Glob(database.Migrations(), "*.sql")
	if err != nil {
		t.Fatal(err)
	}
	vs := make([]int64, len(names))
	for i := range names {
		vs[i] = int64(i + 1)
	}
	return vs
}

func versionsOf(applied []database.AppliedMigration) []int64 {
	var vs []int64
	for _, m := range applied {
		vs = append(vs, m.Version)
	}
	return vs
}

func TestMigrateFreshDatabase(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)
	want := embeddedVersions(t)

	res, err := database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if got := versionsOf(res.Applied); !slices.Equal(got, want) || res.Version != want[len(want)-1] {
		t.Errorf("applied %v up to version %d, want %v", got, res.Version, want)
	}
	if res.Applied[0].Name != "00001_roles.sql" {
		t.Errorf("the first migration is named %q", res.Applied[0].Name)
	}

	// Applying again does nothing. The admin URL may carry the pool
	// parameters that the application's URL accepts.
	admin, err := config.ParseDatabaseURL(d.AdminURL.Reveal() + "&pool_max_conns=2")
	if err != nil {
		t.Fatal(err)
	}
	res, err = database.Migrate(ctx, admin, d.AppURL, database.MigrateOptions{})
	if err != nil || len(res.Applied) != 0 || res.Version != want[len(want)-1] {
		t.Errorf("the second run applied %v up to version %d, %v; want nothing", res.Applied, res.Version, err)
	}
	if p, err := d.Open(t).Pending(ctx); err != nil || len(p) != 0 {
		t.Errorf("Pending() = %v, %v; want none", p, err)
	}
}

// TestConcurrentMigrate starts several migrations of one database at once,
// as instances starting together do, and checks that each migration ran
// exactly once (PRD FR-ADMIN-04). A slow migration keeps the first run busy
// while the others start.
func TestConcurrentMigrate(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)
	fsys := withMigrations(t, map[string]string{
		"90001_count.sql": "CREATE TABLE migration_runs (n int);\nINSERT INTO migration_runs VALUES (1);\nSELECT pg_sleep(1);",
	})

	const instances = 4
	results := make([]database.MigrateResult, instances)
	errs := make([]error, instances)
	var wg sync.WaitGroup
	for i := range instances {
		wg.Go(func() {
			results[i], errs[i] = database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{Migrations: fsys})
		})
	}
	wg.Wait()

	ran := 0
	for i := range instances {
		if errs[i] != nil {
			t.Errorf("instance %d: %v", i, errs[i])
			continue
		}
		if len(results[i].Applied) > 0 {
			ran++
		}
		if results[i].Version != 90001 {
			t.Errorf("instance %d: version %d, want 90001", i, results[i].Version)
		}
	}
	if ran != 1 {
		t.Errorf("%d instances applied migrations, want exactly 1", ran)
	}
	admin := d.Admin(t)
	var runs, duplicates int
	if err := admin.QueryRow(ctx, "SELECT count(*) FROM migration_runs").Scan(&runs); err != nil {
		t.Fatal(err)
	}
	if err := admin.QueryRow(ctx, `SELECT count(*) FROM (
		SELECT version_id FROM goose_db_version GROUP BY version_id HAVING count(*) > 1) d`).Scan(&duplicates); err != nil {
		t.Fatal(err)
	}
	if runs != 1 || duplicates != 0 {
		t.Errorf("the counting migration ran %d times, and %d versions were recorded twice; want 1 and 0", runs, duplicates)
	}
}

// waitForLockWaiter waits until a session of conn's database waits for an
// advisory lock, as Migrate does for the migration lock.
func waitForLockWaiter(t *testing.T, conn *pgx.Conn) {
	t.Helper()
	waitForLockWaiters(t, conn, 1)
}

// waitForLockWaiters waits until n sessions of conn's database wait for an
// advisory lock.
func waitForLockWaiters(t *testing.T, conn *pgx.Conn, n int) {
	t.Helper()
	for deadline := time.Now().Add(30 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		var waiting int
		if err := conn.QueryRow(context.Background(), `SELECT count(*) FROM pg_locks
			WHERE locktype = 'advisory' AND NOT granted
				AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting >= n {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("%d sessions wait for the migration lock, want %d", waiting, n)
		}
	}
}

// assertLockFree fails the test unless conn's session takes the migration
// lock at its first try, and then releases it.
func assertLockFree(t *testing.T, conn *pgx.Conn) {
	t.Helper()
	var free bool
	if err := conn.QueryRow(context.Background(), "SELECT pg_try_advisory_lock($1)", database.MigrationLock).
		Scan(&free); err != nil {
		t.Fatal(err)
	}
	if !free {
		t.Fatal("the migration lock is held still once Migrate has returned")
	}
	if _, err := conn.Exec(context.Background(), "SELECT pg_advisory_unlock($1)", database.MigrationLock); err != nil {
		t.Fatal(err)
	}
}

// TestMigrateWaitsForTheLock holds the migration lock and checks that
// Migrate waits for it, saying so first, and that a cancelled wait gives up.
func TestMigrateWaitsForTheLock(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)
	holder := d.Admin(t)
	if _, err := holder.Exec(ctx, "SELECT pg_advisory_lock($1)", database.MigrationLock); err != nil {
		t.Fatal(err)
	}

	// The wait is cancelled once it has started, however long connecting
	// took.
	short, cancel := context.WithCancel(ctx)
	defer cancel()
	cancelled := make(chan error, 1)
	go func() {
		_, err := database.Migrate(short, d.AdminURL, d.AppURL, database.MigrateOptions{})
		cancelled <- err
	}()
	waitForLockWaiter(t, holder)
	cancel()
	if err := <-cancelled; err == nil || !strings.Contains(err.Error(), "migration lock") {
		t.Errorf("with the lock held and the wait cancelled, Migrate returned %v; want a failure to take the lock", err)
	}

	var waited atomic.Int32
	done := make(chan error, 1)
	go func() {
		_, err := database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{
			Waiting: func() { waited.Add(1) },
		})
		done <- err
	}()
	select {
	case err := <-done:
		t.Fatalf("Migrate finished while another session held the lock: %v", err)
	case <-time.After(time.Second):
	}
	if _, err := holder.Exec(ctx, "SELECT pg_advisory_unlock($1)", database.MigrationLock); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Errorf("Migrate failed after the lock was released: %v", err)
		}
	case <-time.After(30 * time.Second):
		t.Fatal("Migrate did not finish after the lock was released")
	}
	if n := waited.Load(); n != 1 {
		t.Errorf("Migrate said %d times that it waits for the lock, want once", n)
	}

	// The Migrate that finished released the lock before it returned, rather
	// than by closing its connection alone, whose session the server ends a
	// moment later, so another session takes it at once, as a Migrate right
	// after it does without saying that it waits.
	assertLockFree(t, holder)
	_, err := database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{
		Waiting: func() { t.Errorf("Migrate said that it waits for a lock that no one holds") },
	})
	if err != nil {
		t.Errorf("Migrate with the lock free: %v", err)
	}
	assertLockFree(t, holder)
}

// TestMigrateLockIgnoresSessionTimeouts checks that timeouts set for the
// database's sessions neither end Migrate's wait for the migration lock nor
// end the idle session that holds the lock while goose migrates on
// connections of its own, which would release the lock to another instance.
// The timeouts of a statement, a lock, and a transaction are shorter than the
// wait for the lock, and the idle session's is shorter than the slow
// migration, during which the session that holds the lock idles. The database
// has the embedded migrations before the timeouts are set, so that only the
// test's slow migration, which switches them off for itself, runs under them:
// the migrations keep the session's timeouts (gooseLocker), and on a busy
// runner a real migration can take longer than the transaction_timeout below.
// goose's own statements still run under them, as its check that its version
// table exists, which on a busy runner has taken longer than 200ms, so the
// statement_timeout leaves them a second. For the same reason the application
// login is exempt from them: once it has migrated, Migrate connects as that
// login to check it (checkAppDatabase), as the server does, with the login's
// own settings and not under the lock, and on a busy runner the check of its
// roles' catalog can take longer than the statement_timeout below.
func TestMigrateLockIgnoresSessionTimeouts(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.New(t)
	ident := pgx.Identifier{d.Name}.Sanitize()
	app := pgx.Identifier{d.AppURL.User()}.Sanitize()
	admin := d.Admin(t)
	// The wait for the lock is lockWait, and the slow migration sleeps for
	// slowMigration.
	const lockWait, slowMigration = 2 * time.Second, 3 * time.Second
	timeouts := map[string]string{
		"lock_timeout":         "250ms",
		"statement_timeout":    "1s",
		"idle_session_timeout": "1500ms",
		// PostgreSQL 17 and later only.
		"transaction_timeout": "1500ms",
	}
	for name, value := range timeouts {
		var exists bool
		if err := admin.QueryRow(ctx, "SELECT EXISTS (SELECT FROM pg_settings WHERE name = $1)", name).
			Scan(&exists); err != nil {
			t.Fatal(err)
		}
		if !exists {
			continue
		}
		if _, err := admin.Exec(ctx, "ALTER DATABASE "+ident+" SET "+name+" = '"+value+"'"); err != nil {
			t.Fatal(err)
		}
		// A login's setting in the database overrides the database's.
		if _, err := admin.Exec(ctx, "ALTER ROLE "+app+" IN DATABASE "+ident+" SET "+name+" = '0'"); err != nil {
			t.Fatal(err)
		}
	}
	// noTimeouts switches the timeouts off for the session, or with local
	// for the transaction, as the holder and the slow migration need.
	noTimeouts := func(local bool) string {
		return fmt.Sprintf(`SELECT set_config(name, '0', %t) FROM pg_settings
			WHERE name IN ('lock_timeout', 'statement_timeout', 'idle_session_timeout', 'transaction_timeout');`, local)
	}
	// The holder connects after the settings, and keeps its own session.
	holder := d.Admin(t)
	if _, err := holder.Exec(ctx, noTimeouts(false)); err != nil {
		t.Fatal(err)
	}
	if _, err := holder.Exec(ctx, "SELECT pg_advisory_lock($1)", database.MigrationLock); err != nil {
		t.Fatal(err)
	}
	slow := withMigrations(t, map[string]string{
		"90001_slow.sql": noTimeouts(true) + fmt.Sprintf("\nSELECT pg_sleep(%g);", slowMigration.Seconds()),
	})
	done := make(chan error, 1)
	go func() {
		_, err := database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{Migrations: slow})
		done <- err
	}()
	waitForLockWaiter(t, holder)
	select {
	case err := <-done:
		t.Fatalf("Migrate stopped waiting for the lock: %v", err)
	case <-time.After(lockWait):
	}
	if _, err := holder.Exec(ctx, "SELECT pg_advisory_unlock($1)", database.MigrationLock); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Errorf("Migrate failed while it held the lock: %v", err)
		}
	case <-time.After(30 * time.Second):
		t.Fatal("Migrate did not finish after the lock was released")
	}
}

// TestFailedMigration checks that a failed migration leaves the database at
// the last migration that succeeded, with no trace of the failed one, and
// that a fixed migration then applies.
func TestFailedMigration(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)
	good := map[string]string{"90001_good.sql": "CREATE TABLE good (x int);"}
	bad := maps.Clone(good)
	bad["90002_bad.sql"] = "CREATE TABLE half (x int);\nSELECT 1/0;"

	res, err := database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{Migrations: withMigrations(t, bad)})
	var merr *database.MigrationError
	if !errors.As(err, &merr) {
		t.Fatalf("Migrate returned %v, want a *MigrationError", err)
	}
	if merr.Version != 90002 || merr.Name != "90002_bad.sql" || merr.DatabaseVersion != 90001 || res.Version != 90001 ||
		!strings.Contains(err.Error(), "division by zero") || !strings.Contains(err.Error(), "stays at version 90001") {
		t.Errorf("error %v (version %d, name %q, database version %d), result version %d", err, merr.Version,
			merr.Name, merr.DatabaseVersion, res.Version)
	}
	if got := versionsOf(res.Applied); got[len(got)-1] != 90001 {
		t.Errorf("applied %v, want the migrations up to 90001", got)
	}
	admin := d.Admin(t)
	var good1, half bool
	if err := admin.QueryRow(ctx, "SELECT to_regclass('good') IS NOT NULL, to_regclass('half') IS NOT NULL").
		Scan(&good1, &half); err != nil {
		t.Fatal(err)
	}
	if !good1 || half {
		t.Errorf("table good exists: %v, table half exists: %v; want the failed migration rolled back", good1, half)
	}

	fixed := maps.Clone(good)
	fixed["90002_bad.sql"] = "CREATE TABLE half (x int);"
	res, err = database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{Migrations: withMigrations(t, fixed)})
	if err != nil || !slices.Equal(versionsOf(res.Applied), []int64{90002}) {
		t.Errorf("the fixed migration: applied %v, %v; want 90002", res.Applied, err)
	}
}

// endLockSession is a migration statement that ends the session of Migrate
// that holds the migration lock, which is the only session in the database
// besides goose's own that holds an advisory lock. It waits until the session
// has ended.
const endLockSession = "SELECT pg_terminate_backend(pid, 10000) FROM pg_locks\n" +
	"WHERE locktype = 'advisory' AND granted AND pid <> pg_backend_pid()\n" +
	"\tAND database = (SELECT oid FROM pg_database WHERE datname = current_database());"

// TestFailedMigrationWithoutTheLockSession checks that a failed migration
// reports the version the database stays at also when the session that holds
// the migration lock ends with it, as when the database server restarts.
func TestFailedMigrationWithoutTheLockSession(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)
	fsys := withMigrations(t, map[string]string{
		"90001_good.sql": "CREATE TABLE good (x int);",
		"90002_bad.sql":  endLockSession + "\nSELECT 1/0;",
	})

	res, err := database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{Migrations: fsys})
	var merr *database.MigrationError
	if !errors.As(err, &merr) || merr.Version != 90002 || merr.DatabaseVersion != 90001 || res.Version != 90001 ||
		!strings.Contains(err.Error(), "stays at version 90001") {
		t.Errorf("Migrate returned %v, version %d; want a *MigrationError for 90002 that leaves the database at 90001",
			err, res.Version)
	}
}

// TestMigrateAfterTheLockSessionEnds checks that the migrations stay applied
// one instance at a time when the session that holds the migration lock ends
// while goose migrates: the instance that takes the lock next waits for the
// first one's goose to finish, and then has nothing to apply.
func TestMigrateAfterTheLockSessionEnds(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)
	fsys := withMigrations(t, map[string]string{
		"90001_runs.sql": "CREATE TABLE migration_runs (n int);",
		// Each run of it adds a row, and it keeps running after the session
		// that holds the migration lock has ended.
		"90002_count.sql": "INSERT INTO migration_runs VALUES (1);\n" + endLockSession + "\nSELECT pg_sleep(2);",
	})
	// Both instances wait for the migration lock before either migrates.
	holder := d.Admin(t)
	if _, err := holder.Exec(ctx, "SELECT pg_advisory_lock($1)", database.MigrationLock); err != nil {
		t.Fatal(err)
	}
	const instances = 2
	results := make([]database.MigrateResult, instances)
	errs := make([]error, instances)
	var wg sync.WaitGroup
	for i := range instances {
		wg.Go(func() {
			results[i], errs[i] = database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{Migrations: fsys})
		})
	}
	waitForLockWaiters(t, holder, instances)
	if _, err := holder.Exec(ctx, "SELECT pg_advisory_unlock($1)", database.MigrationLock); err != nil {
		t.Fatal(err)
	}
	wg.Wait()

	// The instance whose session ended fails once its goose is done, and the
	// other one finds every migration applied.
	succeeded := 0
	for i := range instances {
		if errs[i] == nil {
			succeeded++
			if len(results[i].Applied) != 0 || results[i].Version != 90002 {
				t.Errorf("instance %d applied %v up to version %d; want nothing, up to 90002", i,
					versionsOf(results[i].Applied), results[i].Version)
			}
		}
	}
	if succeeded != 1 {
		t.Errorf("Migrate returned %v; want one instance to fail and the other to succeed", errs)
	}
	admin := d.Admin(t)
	var runs, duplicates int
	if err := admin.QueryRow(ctx, "SELECT count(*) FROM migration_runs").Scan(&runs); err != nil {
		t.Fatal(err)
	}
	if err := admin.QueryRow(ctx, `SELECT count(*) FROM (
		SELECT version_id FROM goose_db_version GROUP BY version_id HAVING count(*) > 1) d`).Scan(&duplicates); err != nil {
		t.Fatal(err)
	}
	if runs != 1 || duplicates != 0 {
		t.Errorf("the counting migration ran %d times, and %d versions were recorded twice; want 1 and 0", runs, duplicates)
	}
}

// TestBackupWaitsForGoose checks that a backup waits, saying so, for a goose
// that applies migrations still after the session that held the migration
// lock has ended, which the backup's share of the migration lock alone would
// not wait for, and that it keeps goose's lock from the goose of a later
// Migrate until it has read the database.
func TestBackupWaitsForGoose(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)
	goose := d.Admin(t)
	if _, err := goose.Exec(ctx, "SELECT pg_advisory_lock($1)", database.GooseLock); err != nil {
		t.Fatal(err)
	}
	type result struct {
		locks *database.BackupLocks
		err   error
	}
	backup := d.Admin(t)
	waited := make(chan string, 3)
	done := make(chan result, 1)
	go func() {
		l, err := database.LockForBackup(ctx, backup, func(what string) { waited <- what })
		done <- result{l, err}
	}()
	waitForLockWaiter(t, goose)
	if what := <-waited; !strings.Contains(what, "migrations") {
		t.Errorf("the backup says that it waits for %q", what)
	}
	if _, err := goose.Exec(ctx, "SELECT pg_advisory_unlock($1)", database.GooseLock); err != nil {
		t.Fatal(err)
	}
	r := <-done
	if r.err != nil {
		t.Fatal(r.err)
	}
	var free bool
	if err := goose.QueryRow(ctx, "SELECT pg_try_advisory_lock($1)", database.GooseLock).Scan(&free); err != nil ||
		free {
		t.Fatalf("goose took its lock while the backup read the database: %t, %v", free, err)
	}
	if err := r.locks.ReleaseMigrations(ctx); err != nil {
		t.Fatal(err)
	}
	if err := goose.QueryRow(ctx, "SELECT pg_try_advisory_lock($1)", database.GooseLock).Scan(&free); err != nil ||
		!free {
		t.Errorf("goose could not take its lock once the backup had read the database: %t, %v", free, err)
	}
	if err := r.locks.Release(ctx); err != nil {
		t.Fatal(err)
	}
}

// TestBackupWaitsForBackup checks that a backup that waits for another, which
// copies the files, says so, and holds no migration lock meanwhile, so that a
// server that starts then applies its migrations at once.
func TestBackupWaitsForBackup(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)
	first, err := database.LockForBackup(ctx, d.Admin(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := first.ReleaseMigrations(ctx); err != nil {
		t.Fatal(err)
	}
	second := d.Admin(t)
	waited := make(chan string, 3)
	done := make(chan error, 1)
	go func() {
		l, err := database.LockForBackup(ctx, second, func(what string) { waited <- what })
		if err == nil {
			err = l.Release(ctx)
		}
		done <- err
	}()
	server := d.Admin(t)
	waitForLockWaiter(t, server)
	if what := <-waited; !strings.Contains(what, "another backup") {
		t.Errorf("the backup says that it waits for %q", what)
	}
	var free bool
	if err := server.QueryRow(ctx, "SELECT pg_try_advisory_lock($1)", database.MigrationLock).Scan(&free); err != nil {
		t.Fatal(err)
	}
	if !free {
		t.Error("a backup that waits for another holds the migration lock")
	} else if _, err := server.Exec(ctx, "SELECT pg_advisory_unlock($1)", database.MigrationLock); err != nil {
		t.Fatal(err)
	}
	if err := first.Release(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

// TestBackupLocksLost checks that releasing a backup's locks fails once its
// session no longer holds the backup lock, as one that ended, as when the
// database server restarted, which released the lock, and let the deletions
// of blobs go on, so that the backup fails rather than write its archive.
func TestBackupLocksLost(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)
	for name, lose := range map[string]func(t *testing.T, backup *pgx.Conn) error{
		"unlocked": func(_ *testing.T, backup *pgx.Conn) error {
			_, err := backup.Exec(ctx, "SELECT pg_advisory_unlock_all()")
			return err
		},
		"ended": func(t *testing.T, backup *pgx.Conn) error {
			var ended bool
			err := d.Admin(t).QueryRow(ctx, "SELECT pg_terminate_backend($1, 10000)", backup.PgConn().PID()).
				Scan(&ended)
			if err == nil && !ended {
				err = errors.New("the session did not end")
			}
			return err
		},
	} {
		t.Run(name, func(t *testing.T) {
			backup := d.Admin(t)
			locks, err := database.LockForBackup(ctx, backup, nil)
			if err != nil {
				t.Fatal(err)
			}
			if err := locks.ReleaseMigrations(ctx); err != nil {
				t.Fatal(err)
			}
			if err := lose(t, backup); err != nil {
				t.Fatal(err)
			}
			if err := locks.Release(ctx); err == nil {
				t.Error("the backup's locks were released without an error, though its session no longer held them")
			}
		})
	}
}

// TestNewerDatabase checks that a database migrated by a newer version of
// Storycreep is refused, by Migrate and by Pending, instead of being run
// against.
func TestNewerDatabase(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)
	newer := withMigrations(t, map[string]string{"90001_newer.sql": "CREATE TABLE newer (x int);"})
	if _, err := database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{Migrations: newer}); err != nil {
		t.Fatal(err)
	}

	_, err := database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{})
	var uerr *database.UnknownMigrationsError
	if !errors.As(err, &uerr) || !slices.Equal(uerr.Versions, []int64{90001}) || !strings.Contains(err.Error(), "newer") {
		t.Errorf("Migrate returned %v, want an *UnknownMigrationsError for 90001", err)
	}
	if _, err := d.Open(t).Pending(ctx); !errors.As(err, &uerr) {
		t.Errorf("Pending returned %v, want an *UnknownMigrationsError", err)
	}
}

func TestMigrateNeedsTheAdminLogin(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)

	if _, err := database.Migrate(ctx, config.DatabaseURL{}, d.AppURL, database.MigrateOptions{}); !errors.Is(err, database.ErrNoAdminURL) {
		t.Errorf("without an admin URL: %v, want ErrNoAdminURL", err)
	}

	// An ordinary login could not create the roles, and could not even
	// grant most of what the migrations grant: PostgreSQL only warns then.
	plain := d.NewLogin(t, "")
	_, err := database.Migrate(ctx, plain, d.AppURL, database.MigrateOptions{})
	if err == nil || !strings.Contains(err.Error(), "is not a superuser") || !strings.Contains(err.Error(), plain.User()) {
		t.Errorf("with an ordinary admin login: %v, want a refusal naming it", err)
	}
	// A role parameter makes the superuser's session act as an ordinary
	// role, which the migrations would run as.
	asPlain, err := config.ParseDatabaseURL(d.AdminURL.Reveal() + "&role=" + plain.User())
	if err != nil {
		t.Fatal(err)
	}
	_, err = database.Migrate(ctx, asPlain, d.AppURL, database.MigrateOptions{})
	if err == nil || !strings.Contains(err.Error(), `acts as the role "`+plain.User()+`", which is not a superuser`) {
		t.Errorf("with the superuser acting as an ordinary role: %v, want a refusal naming the role", err)
	}
	// The first migration makes the server's roles unable to log in, and
	// takes SUPERUSER away from them, so an admin login that is, or acts as,
	// one of them would lose both partway through.
	_, err = database.Migrate(ctx, d.URL(t, "storycreep_maintenance", "pw"), d.AppURL, database.MigrateOptions{})
	if err == nil || !strings.Contains(err.Error(), `connects as "storycreep_maintenance", a role that is reserved`) {
		t.Errorf("with an admin login named after a server role: %v, want a refusal", err)
	}
	asReserved, err := config.ParseDatabaseURL(d.AdminURL.Reveal() + "&role=storycreep_definer")
	if err != nil {
		t.Fatal(err)
	}
	_, err = database.Migrate(ctx, asReserved, d.AppURL, database.MigrateOptions{})
	if err == nil || !strings.Contains(err.Error(), `acts as the role "storycreep_definer", which is reserved`) {
		t.Errorf("with the superuser acting as a server role: %v, want a refusal naming the role", err)
	}
	// The application login must not be the admin login, nor the superuser
	// that it acts as, which provision would refuse only once the migrations
	// were applied.
	_, err = database.Migrate(ctx, d.AdminURL, d.AdminURL, database.MigrateOptions{})
	if err == nil || !strings.Contains(err.Error(), "as STORYCREEP_DATABASE_ADMIN_URL does") {
		t.Errorf("with the admin login as the application login: %v, want a refusal", err)
	}
	other := d.NewLogin(t, "SUPERUSER")
	asOther, err := config.ParseDatabaseURL(d.AdminURL.Reveal() + "&role=" + other.User())
	if err != nil {
		t.Fatal(err)
	}
	_, err = database.Migrate(ctx, asOther, other, database.MigrateOptions{})
	if err == nil || !strings.Contains(err.Error(), "the role that the login in STORYCREEP_DATABASE_ADMIN_URL acts as") {
		t.Errorf("with the role that the admin login acts as as the application login: %v, want a refusal", err)
	}
	var exists bool
	if err := d.Admin(t).QueryRow(ctx, "SELECT to_regclass('goose_db_version') IS NOT NULL").Scan(&exists); err != nil {
		t.Fatal(err)
	}
	if exists {
		t.Errorf("the refused run created the version table")
	}
}

// TestMigrateUsesThePublicSchema checks that the migrations create goose's
// version table, and with it the server's objects, in the public schema
// whatever search_path the admin session would have, and that the
// application login finds the applied migrations there whatever its own
// session's search_path.
func TestMigrateUsesThePublicSchema(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)
	admin := d.Admin(t)
	// The default search_path, "$user", public, finds a schema named after
	// the admin login first.
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+pgx.Identifier{d.AdminURL.User()}.Sanitize()+
		"; CREATE SCHEMA elsewhere"); err != nil {
		t.Fatal(err)
	}
	withSearchPath := func(u config.DatabaseURL) config.DatabaseURL {
		t.Helper()
		v, err := config.ParseDatabaseURL(u.Reveal() + "&search_path=elsewhere")
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	for _, u := range []config.DatabaseURL{d.AdminURL, withSearchPath(d.AdminURL)} {
		if _, err := database.Migrate(ctx, u, d.AppURL, database.MigrateOptions{}); err != nil {
			t.Fatalf("Migrate as %s: %v", u, err)
		}
	}
	var schemas string
	if err := admin.QueryRow(ctx, `SELECT coalesce(string_agg(relnamespace::regnamespace::text, ', '), '')
		FROM pg_class WHERE relname = 'goose_db_version'`).Scan(&schemas); err != nil {
		t.Fatal(err)
	}
	if schemas != "public" {
		t.Errorf("goose_db_version is in the schemas %s, want only public", schemas)
	}

	db, err := database.Open(ctx, withSearchPath(d.AppURL))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if p, err := db.Pending(ctx); err != nil || len(p) != 0 {
		t.Errorf("with another search_path, Pending() = %v, %v; want none", p, err)
	}
}

// schemaOf describes the public schema of the database: its columns,
// indexes, row-level security policies, and privileges.
func schemaOf(t *testing.T, conn *pgx.Conn) string {
	t.Helper()
	var s string
	err := conn.QueryRow(context.Background(), `
		SELECT string_agg(x, E'\n' ORDER BY x) FROM (
			SELECT format('column %s.%s %s %s %s', table_name, column_name, data_type, is_nullable, column_default) AS x
			FROM information_schema.columns WHERE table_schema = 'public'
			UNION ALL
			SELECT format('privilege %s on %s: %s', grantee, table_name, privilege_type)
			FROM information_schema.table_privileges WHERE table_schema = 'public'
			UNION ALL
			SELECT format('index %s', indexdef) FROM pg_indexes WHERE schemaname = 'public'
			UNION ALL
			SELECT format('policy %s on %s: %s %s %s', policyname, tablename, cmd, qual, with_check)
			FROM pg_policies WHERE schemaname = 'public'
			UNION ALL
			SELECT format('rls %s %s %s', relname, relrowsecurity, relforcerowsecurity)
			FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
			UNION ALL
			SELECT format('schema %s', nspacl) FROM pg_namespace WHERE nspname = 'public'
		) s`).Scan(&s)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// TestUpgradeMatchesFreshInstall upgrades a database from a seed, an earlier
// set of migrations, as CI's upgrade test does with the main branch's, and
// checks that it applies only the newer migrations and ends up with the
// schema a fresh install of the same set has.
//
// Verifies: FR-ADMIN-04/AC2
func TestUpgradeMatchesFreshInstall(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	newer := withMigrations(t, map[string]string{
		"90001_items.sql": "CREATE TABLE items (workspace_id uuid NOT NULL, id uuid PRIMARY KEY);\n" +
			"ALTER TABLE items ENABLE ROW LEVEL SECURITY;\nALTER TABLE items FORCE ROW LEVEL SECURITY;\n" +
			"CREATE POLICY items_workspace ON items " +
			"USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);\n" +
			"GRANT SELECT, INSERT ON items TO storycreep_app;",
		"90002_item_names.sql": "ALTER TABLE items ADD COLUMN name text NOT NULL DEFAULT '';\n" +
			"CREATE INDEX items_by_workspace ON items (workspace_id, name);",
	})

	upgraded := dbtest.Empty(t)
	if _, err := database.Migrate(ctx, upgraded.AdminURL, upgraded.AppURL, database.MigrateOptions{}); err != nil {
		t.Fatal(err)
	}
	res, err := database.Migrate(ctx, upgraded.AdminURL, upgraded.AppURL, database.MigrateOptions{Migrations: newer})
	if err != nil {
		t.Fatal(err)
	}
	if got := versionsOf(res.Applied); !slices.Equal(got, []int64{90001, 90002}) {
		t.Errorf("the upgrade applied %v, want only the newer migrations", got)
	}

	fresh := dbtest.Empty(t)
	if _, err := database.Migrate(ctx, fresh.AdminURL, fresh.AppURL, database.MigrateOptions{Migrations: newer}); err != nil {
		t.Fatal(err)
	}
	if u, f := schemaOf(t, upgraded.Admin(t)), schemaOf(t, fresh.Admin(t)); u != f {
		t.Errorf("the upgraded schema differs from a fresh install's:\nupgraded:\n%s\nfresh:\n%s", u, f)
	} else if !strings.Contains(u, "policy items_workspace") {
		t.Errorf("the schema description misses the policy:\n%s", u)
	}
}

// TestProjectSlugBackfill upgrades a database whose projects have no slugs
// yet, as the migrations before the boards' left them, and checks that the
// boards' migration gives each project the slug that a project of its name
// is given when it is created (slug.Derive), so that a name in Czech, German,
// or Danish keeps its words whole, rather than having them split at each
// letter outside ASCII, and a mark that is not an accent is dropped, or
// splits the name, as slug.Derive has it.
func TestProjectSlugBackfill(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)
	if _, err := database.Migrate(ctx, d.AdminURL, d.AppURL,
		database.MigrateOptions{Migrations: migrationsBefore(t, "00018")}); err != nil {
		t.Fatal(err)
	}
	admin := d.Admin(t)
	var ws string
	if err := admin.QueryRow(ctx, `INSERT INTO workspace (id, name, slug, plan_key)
		VALUES (gen_random_uuid(), 'Harbour', 'harbour', 'unlimited') RETURNING id::text`).Scan(&ws); err != nil {
		t.Fatal(err)
	}
	projects := map[string]string{}
	for _, name := range []string{
		"Příliš žluťoučký kůň", "Tomáš Novák", "Straße am Hafen", "ØRESUND — Łódź", "Þingvellir Ærø", "İstanbul",
		"ǅemal Ⅻ", "ＦＵＬＬ ｗｉｄｔｈ", "最初の出会い", "CON", "Com0", "Harbour Intro",
		// A variation selector is dropped, as a nonspacing mark, and an
		// enclosing mark, as a keycap's, splits the name.
		"Act x️y", "Keycap 1️⃣ Two", "A⃝B", "v⃗ field",
		strings.TrimSpace(strings.Repeat("Lighthouse ", 9)),
	} {
		var id string
		if err := admin.QueryRow(ctx, `INSERT INTO project (id, workspace_id, name)
			VALUES (gen_random_uuid(), $1, $2) RETURNING id::text`, ws, name).Scan(&id); err != nil {
			t.Fatal(err)
		}
		projects[id] = name
	}
	if _, err := database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{}); err != nil {
		t.Fatal(err)
	}
	for id, name := range projects {
		var got string
		if err := admin.QueryRow(ctx, "SELECT slug FROM project WHERE id = $1", id).Scan(&got); err != nil {
			t.Fatal(err)
		}
		if want := slug.Derive(name, "project"); got != want {
			t.Errorf("the project %q has the slug %q, want %q", name, got, want)
		}
	}
}

// TestExpressionNamesBackfill upgrades a database whose expressions have no
// names yet (expression_name), as the migrations before the names' left
// them, and checks that the names' migration gives each expression a name of
// each UUID of its refs and of each key of its keys, with its board, as
// compiling it gives them, whether it compiles or not, and none to one that
// names nothing.
func TestExpressionNamesBackfill(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)
	if _, err := database.Migrate(ctx, d.AdminURL, d.AppURL,
		database.MigrateOptions{Migrations: migrationsBefore(t, "00026")}); err != nil {
		t.Fatal(err)
	}
	admin := d.Admin(t)
	ws, project, folder, board, keeper, lookout := ids.New(), ids.New(), ids.New(), ids.New(), ids.New(), ids.New()
	seen, buoy := ids.New(), ids.New()
	for _, c := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO workspace (id, name, slug, plan_key) VALUES ($1, 'Harbour', 'harbour', 'unlimited')`,
			[]any{ws}},
		{`INSERT INTO project (id, workspace_id, name) VALUES ($1, $2, 'Harbour')`, []any{project, ws}},
		{`INSERT INTO folder (id, workspace_id, project_id, kind, name, "order")
			VALUES ($1, $2, $3, 'board', 'Act 1', 'V')`, []any{folder, ws, project}},
		{`INSERT INTO board (id, workspace_id, project_id, folder_id, "order", name, slug)
			VALUES ($1, $2, $3, $4, 'V', 'Harbour', 'harbour')`, []any{board, ws, project, folder}},
		{`INSERT INTO node (id, workspace_id, project_id, board_id, type, kind, text, x, y)
			VALUES ($1, $2, $3, $4, 'element', 'dialogue', $5, 0, 0), ($6, $2, $3, $4, 'element', 'dialogue', $5, 0, 0)`,
			[]any{keeper, ws, project, board, `{"type": "doc", "content": [{"type": "paragraph"}]}`, lookout}},
		// A script that compiles, of a variable and a node, one that does not,
		// of the node and a key that the project lacks, and one that names
		// nothing, as compiling them left them.
		{`INSERT INTO expression (workspace_id, project_id, board_id, node_id, field, context, source, ast,
				ast_version, is_valid, error, refs, keys)
			VALUES ($1, $2, $3, $4, 'on_enter', 'script', 'seen = 1', '{"kind": "script"}', 1, true, NULL,
					ARRAY[$6::uuid, $7::uuid], ARRAY['seen']),
				($1, $2, $3, $4, 'on_exit', 'script', 'nope = 1', NULL, NULL, false,
					'{"code": "unknown_identifier", "start": 0, "end": 4}', ARRAY[$7::uuid], ARRAY['nope']),
				($1, $2, $3, $5, 'on_enter', 'script', '', '{"kind": "script"}', 1, true, NULL, '{}', '{}')`,
			[]any{ws, project, board, keeper, lookout, seen, buoy}},
	} {
		if _, err := admin.Exec(ctx, c.sql, c.args...); err != nil {
			t.Fatalf("%s: %v", c.sql, err)
		}
	}
	if _, err := database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{}); err != nil {
		t.Fatal(err)
	}
	rows, err := admin.Query(ctx, `SELECT e.field || ' ' || coalesce(n.ref::text, n.key) || ' ' ||
			(n.board_id = e.board_id AND n.project_id = e.project_id)::text
		FROM expression_name n JOIN expression e ON e.id = n.expression_id ORDER BY 1`)
	if err != nil {
		t.Fatal(err)
	}
	got, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"on_enter " + seen.String() + " true", "on_enter " + buoy.String() + " true",
		"on_enter seen true", "on_exit " + buoy.String() + " true", "on_exit nope true"}
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Errorf("the names are %q, want %q", got, want)
	}
}

// TestRoleMigrationCorrectsRoles checks that the first migration corrects the
// attributes of server roles that exist already with the wrong ones, as roles
// another database in the cluster created could. It changes roles that every
// database of the test server shares, so it does not run in parallel.
func TestRoleMigrationCorrectsRoles(t *testing.T) {
	ctx := context.Background()
	d := dbtest.Empty(t)
	admin := d.Admin(t)
	restore := func() {
		for _, stmt := range []string{
			"ALTER ROLE storycreep_app NOLOGIN NOBYPASSRLS NOCREATEDB",
			"ALTER ROLE storycreep_maintenance NOLOGIN BYPASSRLS",
		} {
			if _, err := admin.Exec(ctx, stmt); err != nil {
				t.Error(err)
			}
		}
	}
	t.Cleanup(restore)
	for _, stmt := range []string{
		"ALTER ROLE storycreep_app LOGIN BYPASSRLS CREATEDB",
		"ALTER ROLE storycreep_maintenance NOBYPASSRLS",
	} {
		if _, err := admin.Exec(ctx, stmt); err != nil {
			t.Fatal(err)
		}
	}

	if _, err := database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{}); err != nil {
		t.Fatal(err)
	}
	checkRoles(t, admin)
}

// TestMigrateWithoutTheServerRoles checks that migrating a database that has
// applied migrations, on a database server that lacks the roles the first
// migration creates, fails before it changes anything, and says how to
// recover, and that Start without auto-migrate refuses the database too, but
// not a rebuild, as a restore's, which creates the roles anew. A
// dump of the database restored into another server is such a
// database: roles belong to the server, so the dump has none. It renames a
// role that every database of the test server shares, so it does not run in
// parallel.
func TestMigrateWithoutTheServerRoles(t *testing.T) {
	ctx := context.Background()
	d := dbtest.New(t)
	admin := d.Admin(t)
	login := d.FreshLogin(t)
	if _, err := admin.Exec(ctx, "ALTER ROLE storycreep_app RENAME TO storycreep_app_elsewhere"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := admin.Exec(ctx, "ALTER ROLE storycreep_app_elsewhere RENAME TO storycreep_app"); err != nil {
			t.Error(err)
		}
	})

	newer := withMigrations(t, map[string]string{"90001_newer.sql": "CREATE TABLE newer (x int);"})
	_, err := database.Migrate(ctx, d.AdminURL, d.URL(t, login, "pw"), database.MigrateOptions{Migrations: newer})
	if err == nil || !strings.Contains(err.Error(), "lacks roles that the first migration creates (storycreep_app)") ||
		!strings.Contains(err.Error(), "pg_dumpall --roles-only") {
		t.Fatalf("Migrate returned %v, want a refusal that names the missing role and how to restore it", err)
	}
	var applied, created bool
	if err := admin.QueryRow(ctx, `SELECT EXISTS (SELECT FROM goose_db_version WHERE version_id = 90001),
		EXISTS (SELECT FROM pg_roles WHERE rolname = $1)`, login).Scan(&applied, &created); err != nil {
		t.Fatal(err)
	}
	if applied || created {
		t.Errorf("the refused run applied the newer migration: %v, or created the login: %v", applied, created)
	}

	// A server that does not apply migrations itself refuses the database
	// too, rather than serving it without the privileges that the
	// migrations gave the roles.
	_, err = database.Start(ctx, &config.Config{DatabaseURL: d.AppURL}, database.StartOptions{})
	if err == nil || !strings.Contains(err.Error(), "lacks roles that the first migration creates (storycreep_app)") {
		t.Errorf("Start returned %v, want a refusal that names the missing role", err)
	}

	// A rebuild, as a restore's, drops the schema and applies the first
	// migration again, which creates the roles, so it is not refused, and
	// comes to its check of the database, which here refuses it in turn.
	checked := errors.New("checked")
	_, err = database.Migrate(ctx, d.AdminURL, d.URL(t, login, "pw"), database.MigrateOptions{
		Rebuild: &database.Rebuild{Version: 1, Check: func(context.Context, *pgx.Conn) error { return checked }}})
	if !errors.Is(err, checked) {
		t.Errorf("Migrate with a rebuild returned %v, want its check's error", err)
	}
}

// checkRoles checks the attributes of the server's roles.
func checkRoles(t *testing.T, conn *pgx.Conn) {
	t.Helper()
	rows, err := conn.Query(context.Background(), `
		SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
		FROM pg_roles WHERE rolname LIKE 'storycreep\_%' AND rolname <> ALL ($1::name[]) ORDER BY rolname`,
		[]string{dbtest.AppLogin, dbtest.MaintenanceLogin})
	if err != nil {
		t.Fatal(err)
	}
	type role struct {
		name                                             string
		login, super, createDB, createRole, repl, bypass bool
	}
	roles, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (role, error) {
		var x role
		err := r.Scan(&x.name, &x.login, &x.super, &x.createDB, &x.createRole, &x.repl, &x.bypass)
		return x, err
	})
	if err != nil {
		t.Fatal(err)
	}
	want := []role{
		{name: "storycreep_app"},
		{name: "storycreep_definer"},
		{name: "storycreep_maintenance", bypass: true},
	}
	if len(roles) != len(want) {
		t.Fatalf("roles = %+v, want %+v", roles, want)
	}
	for i := range want {
		if roles[i] != want[i] {
			t.Errorf("role %+v, want %+v", roles[i], want[i])
		}
	}
}

// TestAuditProjectBackfill upgrades a database whose audit entries have no
// project yet, as the migrations before the audit log's screen left them,
// and checks that its migration gives each entry the project that
// audit.Record gives one now (PRD FR-TEN-08): its subject, if that is a
// project, or the project that its metadata's project_id names, by its UUID
// or by its ID, of any UUID, the greatest too, and none to an entry that
// names no project so, or that names the zero UUID, which no project has,
// and which Record writes as null.
func TestAuditProjectBackfill(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.Empty(t)
	if _, err := database.Migrate(ctx, d.AdminURL, d.AppURL,
		database.MigrateOptions{Migrations: migrationsBefore(t, "00050")}); err != nil {
		t.Fatal(err)
	}
	admin := d.Admin(t)
	ws := ids.New()
	add := func(kind string, subject ids.UUID, metadata string) ids.UUID {
		t.Helper()
		id := ids.New()
		var k any
		if kind != "" {
			k = kind
		}
		if _, err := admin.Exec(ctx, `INSERT INTO audit_entry (id, workspace_id, action, subject_kind, subject_id,
			result, metadata) VALUES ($1, $2, 'test.event', $3, $4, 'success', $5)`, id, ws, k,
			pgtypeUUID(subject), metadata); err != nil {
			t.Fatal(err)
		}
		return id
	}
	want := map[ids.UUID]ids.UUID{}
	projects := []ids.UUID{{}, {0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
		0xff, 0xff}}
	for range 50 {
		projects = append(projects, ids.New())
	}
	for _, p := range projects {
		want[add("project", p, `{}`)] = p
		want[add("membership", ids.New(), `{"project_id": "`+p.String()+`", "role": "viewer"}`)] = p
		want[add("snapshot", ids.New(), `{"project_id": "`+ids.Encode(ids.Project, p)+`", "version": "1.0.0"}`)] = p
		want[add("snapshot", ids.New(), `{"project_id": "`+strings.ToLower(ids.Encode(ids.Project, p))+`"}`)] = p
	}
	for _, metadata := range []string{`{}`, `{"project_id": "nope"}`, `{"project_id": 7}`, `{"project_id": null}`,
		`{"project_id": "` + ids.Encode(ids.Board, ids.New()) + `"}`, `{"duplicated_from": "prj_01"}`} {
		want[add("api_token", ids.New(), metadata)] = ids.UUID{}
	}
	want[add("", ids.UUID{}, `{}`)] = ids.UUID{}
	if _, err := database.Migrate(ctx, d.AdminURL, d.AppURL, database.MigrateOptions{}); err != nil {
		t.Fatal(err)
	}
	for id, p := range want {
		var got *ids.UUID
		if err := admin.QueryRow(ctx, "SELECT project_id FROM audit_entry WHERE id = $1", id).Scan(&got); err != nil {
			t.Fatal(err)
		}
		switch {
		case p == (ids.UUID{}) && got != nil:
			t.Errorf("entry %s has the project %s, want none", id, *got)
		case p != (ids.UUID{}) && (got == nil || *got != p):
			t.Errorf("entry %s has the project %v, want %s", id, got, p)
		}
	}
}

// pgtypeUUID returns id, or nil for the zero UUID, which a query writes as
// null.
func pgtypeUUID(id ids.UUID) any {
	if id == (ids.UUID{}) {
		return nil
	}
	return id
}
