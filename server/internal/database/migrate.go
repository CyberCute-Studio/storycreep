package database

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"hash/fnv"
	"io/fs"
	"path"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// embedded holds the migrations, in migrations/. They are forward-only:
// each file has an Up section and no Down section, and a migration that has
// reached the main branch is never changed or deleted (PRD FR-ADMIN-04), which
// cmd/migrationcheck enforces in CI.
//
//go:embed migrations/*.sql
var embedded embed.FS

// Migrations returns the embedded migrations, one .sql file each.
func Migrations() fs.FS {
	sub, err := fs.Sub(embedded, "migrations")
	if err != nil {
		panic(err) // the directory is embedded, so this cannot fail
	}
	return sub
}

// versionTable is the table in which goose records the applied migrations.
// goose creates it in the public schema, which is the only schema that the
// migrations' sessions search (migrate).
const versionTable = goose.DefaultTablename

// The keys of the session-level advisory locks that migrations run under, in
// the single-bigint key space of pg_advisory_lock. Every advisory lock the
// server takes has its key declared in this package, so that no two share one.
const (
	// migrationLock is held by Migrate's own session for the whole of
	// Migrate. It spells "storycrp" in ASCII.
	migrationLock int64 = 0x73746f7279637270
	// gooseLock is held by the session that goose applies the migrations
	// on, while it applies them (gooseLocker), and shared by a backup's while
	// it reads the database (LockForBackup). It spells "storycrq".
	gooseLock int64 = 0x73746f7279637271
	// BackupLock is held exclusively by a backup's session while it backs
	// the instance up, and shared by each transaction that deletes a blob of
	// the assets' store, for as long as it deletes it (LockForBackup,
	// HoldOffBackup). It spells "storybkp".
	BackupLock int64 = 0x73746f7279626b70
)

// UsageLock is the class of the transaction-scoped advisory locks that
// package usage takes of a workspace's key that it counts exactly (PRD
// FR-ENT-02): the first integer of the two-integer key space of
// pg_advisory_xact_lock, which the single-bigint keys above never meet, and
// whose second integer is the workspace's key's own. It spells "usag".
const UsageLock int32 = 0x75736167

// BlobLock is the class of the transaction-scoped advisory locks that
// package asset takes of a workspace's blob, by its content's hash, whose
// second integer is the blob's own (PRD FR-ASSET-01): an upload holds it
// while it stores the blob and adds the row that refers to it, the
// thumbnail job while it stores a thumbnail and records it, and the orphan
// reconciliation while it checks that no row refers to a blob and deletes
// the blob, so that it never deletes a blob that a row is about to refer
// to. It spells "blob".
const BlobLock int32 = 0x626c6f62

// StoreClaimLock is the class of the transaction-scoped advisory lock that
// package asset's orphan reconciliation takes, with 0 as its second
// integer, while it reads the store's owner blob and records its claim of
// the store in the instance's row, so that two runs of it at once take
// turns, without locking that row, which first-run setup locks too, for as
// long as the store takes to answer. It spells "ownr".
const StoreClaimLock int32 = 0x6f776e72

// SnapshotLock is the class of the transaction-scoped advisory locks that
// package snapshot takes of a project's snapshots, whose second integer is
// the project's own (PRD FR-SNAP-01 AC4): a publication holds it while it
// reads the project's newest version and adds a snapshot of a greater one,
// so that two publications of a project take turns, without locking the
// project's row, which every batch of its commands changes. It spells "snap".
const SnapshotLock int32 = 0x736e6170

// LockObject returns the second integer of the key of a lock of the class
// UsageLock, BlobLock, or SnapshotLock: a hash of the workspace and of name,
// the key that it counts, the hash of the blob's content, or the project's
// ID, so that the locks of two workspaces, or of two of a workspace's keys,
// blobs, or projects, may share one, which only makes their changes take
// turns.
func LockObject(workspaceID ids.UUID, name []byte) int32 {
	h := fnv.New32a()
	h.Write(workspaceID[:])
	h.Write(name)
	return int32(h.Sum32())
}

// timeoutsOff switches off the timeouts that the server, the database, or the
// login set and that would end a wait for an advisory lock early, or end an
// idle session and with it the locks it holds: for the session, or, if $1 is
// true, for the current transaction only. Each of them that the server has is
// switched off; PostgreSQL 17 added transaction_timeout.
const timeoutsOff = `SELECT set_config(name, '0', $1) FROM pg_settings
	WHERE name IN ('lock_timeout', 'statement_timeout', 'idle_session_timeout', 'transaction_timeout')`

// MigrateOptions configure Migrate.
type MigrateOptions struct {
	// Migrations are the migrations to apply, one .sql file each. Nil means
	// the embedded ones; tests apply other sets.
	Migrations fs.FS
	// Waiting, if set, is called when another session holds the migration
	// lock, before Migrate waits for it. The wait has no timeout, so it is
	// for saying why nothing happens meanwhile.
	Waiting func()
	// Maintenance, if set, is the maintenance login's URL,
	// STORYCREEP_DATABASE_MAINTENANCE_URL. Migrate provisions that login too,
	// and checks it, as it does the application login.
	Maintenance config.DatabaseURL
	// Rebuild, if set, makes Migrate build the database anew from a backup's
	// rows before it applies the pending migrations, as `storycreep restore`
	// does (package backup).
	Rebuild *Rebuild
}

// Rebuild is how Migrate builds the database anew, for a restore (PRD
// FR-DATA-05): under the migration lock, so that no server that starts
// meanwhile migrates the database while it is rebuilt, it calls Check, then
// drops the public schema, with every object of the server's in it and the
// rows of every table, and makes it anew as PostgreSQL makes it for a new
// database (wipeSchema), then applies the migrations up to Version, then calls
// Load, which loads the backup's rows into the tables that they built, and
// then applies the migrations after Version, provisions the logins, and
// checks them, as Migrate always does. The database's roles belong to its
// server, so they stay, as do the database's own privileges.
type Rebuild struct {
	// Version is the migration that the backup's database had applied last,
	// which must be one of the migrations that Migrate applies.
	Version int64
	// Check, if set, is called first, on the admin login's session that
	// holds the migration lock: an error that it returns ends Migrate, which
	// then has changed nothing. A restore refuses a database that holds data
	// there (package backup).
	Check func(ctx context.Context, conn *pgx.Conn) error
	// Load, if set, loads the backup's rows, on the same session, once the
	// tables are those of Version. An error that it returns ends Migrate, and
	// leaves the database with the migrations up to Version, and whatever Load
	// committed; Migrate returns it, as it does one of those migrations, as a
	// *SchemaDroppedError.
	Load func(ctx context.Context, conn *pgx.Conn) error
}

// wipeSchema drops the public schema, where the migrations create every
// object of the server's, with all of them, the extensions that they created
// in it, the version table of goose, and whatever of another schema depends
// on them, as a column of an extension's type, which a restore refuses to
// drop without being told to (package backup, Rebuild.Check), and makes it
// anew as initdb makes it for a new database since PostgreSQL 15: owned by
// pg_database_owner, which every role may use, and none may create objects
// in, which the first migration takes away from PUBLIC again on an older
// cluster.
const wipeSchema = `
	DROP SCHEMA public CASCADE;
	CREATE SCHEMA public AUTHORIZATION pg_database_owner;
	GRANT USAGE ON SCHEMA public TO PUBLIC;
	COMMENT ON SCHEMA public IS 'standard public schema'`

// MigrateResult says what Migrate did.
type MigrateResult struct {
	// Applied are the migrations that this call applied, in order. It is
	// empty if the database was up to date, which includes the case where
	// another instance applied them while this one waited for the lock.
	Applied []AppliedMigration
	// Version is the newest migration the database has applied afterwards.
	Version int64
}

// AppliedMigration is one migration that Migrate applied.
type AppliedMigration struct {
	Version  int64
	Name     string
	Duration time.Duration
}

// ErrNoAdminURL is returned by Migrate when STORYCREEP_DATABASE_ADMIN_URL is
// not set.
var ErrNoAdminURL = errors.New("STORYCREEP_DATABASE_ADMIN_URL is not set; applying migrations needs a superuser login")

// UnknownMigrationsError reports migrations that the database has applied but
// the server does not have, because a newer version of Storycreep migrated
// the database. The server refuses to run against it.
type UnknownMigrationsError struct {
	Versions []int64
}

func (e *UnknownMigrationsError) Error() string {
	return fmt.Sprintf("the database has applied migrations that this version of Storycreep does not have (%s); "+
		"a newer version migrated it, and migrations cannot be undone, so run that version or a newer one",
		joinVersions(e.Versions))
}

// MigrationError reports a migration that failed. Each migration runs in its
// own transaction, so the failed one left no trace, and the database stays at
// the version of the last one that succeeded.
type MigrationError struct {
	Version int64
	Name    string
	// DatabaseVersion is the version the database stays at.
	DatabaseVersion int64
	Err             error
}

func (e *MigrationError) Error() string {
	return fmt.Sprintf("migration %d (%s) failed, and the database stays at version %d: %v",
		e.Version, e.Name, e.DatabaseVersion, e.Err)
}

func (e *MigrationError) Unwrap() error { return e.Err }

// Migrate applies the pending migrations as the admin login, provisions the
// application login, and the maintenance login if MigrateOptions.Maintenance
// is set (provision), and then connects as each of them, as the server does,
// to check that the login works and that the database it reaches has the
// migrations (checkAppDatabase, checkMaintenanceDatabase). All of it runs
// while Migrate holds the migration lock, so instances that migrate at the
// same time wait for each other, and the database ends up with each
// migration applied exactly once (PRD FR-ADMIN-04). The session that goose
// applies the migrations on holds a lock of its own while it does, so that
// they stay applied one instance at a time even if Migrate's session, and
// with it the migration lock, ends while goose is still at work. The admin
// login must be a superuser, because the migrations create roles.
//
// A failed migration is a *MigrationError: the migrations before it stay
// applied, and the server's logins are left as they were. A database that a
// newer version of Storycreep migrated is an *UnknownMigrationsError, and
// Migrate changes nothing then, nor when the database server runs a version
// of PostgreSQL older than 15 (checkServerVersion), when the application
// login or the maintenance login has the name of one of the server's roles or
// PostgreSQL's reserved pg_ prefix (checkLoginName), when the two are one
// login, or either is the admin login or the role it acts as, when the admin
// login is, or acts as, one of the server's roles, or does not act as a
// superuser, or when the database has applied migrations but its server lacks
// the server's roles, as after a dump of it is restored into another server
// (checkServerRoles), unless opts.Rebuild builds it anew.
func Migrate(ctx context.Context, admin, app config.DatabaseURL, opts MigrateOptions) (MigrateResult, error) {
	res, db, err := migrate(ctx, admin, app, opts)
	if db != nil {
		db.Close()
	}
	return res, err
}

// migrate is Migrate, and also returns the application login's pool that
// checkAppDatabase opened, which Start keeps. The pool is nil if migrate
// returns an error.
func migrate(ctx context.Context, admin, app config.DatabaseURL, opts MigrateOptions) (MigrateResult, *DB, error) {
	if !admin.IsSet() {
		return MigrateResult{}, nil, ErrNoAdminURL
	}
	if !app.IsSet() {
		return MigrateResult{}, nil, errNoURL
	}
	// The names are checked before anything changes: the first migration
	// makes the server's roles unable to log in, so it would lock out a login
	// that had the name of one of them. It also takes SUPERUSER away from
	// them, so an admin login with such a name would lose it partway through,
	// and the migrations' grants after that would only warn.
	if err := checkLoginName(appLoginRules, app.User()); err != nil {
		return MigrateResult{}, nil, err
	}
	// The configuration refuses this too, but provision would only refuse
	// the superuser once the migrations were applied.
	if app.User() == admin.User() {
		return MigrateResult{}, nil, fmt.Errorf("%s connects as %q, as %s does; migrations need a superuser and the "+
			"server an ordinary login, so they must be different logins", appURLKey, app.User(), adminURLKey)
	}
	maint := opts.Maintenance
	if maint.IsSet() {
		if err := checkLoginName(maintenanceLoginRules, maint.User()); err != nil {
			return MigrateResult{}, nil, err
		}
		// The application login must not have storycreep_maintenance, and
		// the admin login would keep it.
		for _, other := range []struct{ key, login string }{{appURLKey, app.User()}, {adminURLKey, admin.User()}} {
			if maint.User() == other.login {
				return MigrateResult{}, nil, fmt.Errorf("%s connects as %q, as %s does; the maintenance jobs need a "+
					"login of their own", maintenanceURLKey, maint.User(), other.key)
			}
		}
	}
	if slices.Contains(reservedRoles, admin.User()) {
		return MigrateResult{}, nil, fmt.Errorf("STORYCREEP_DATABASE_ADMIN_URL connects as %q, a role that is reserved "+
			"for the server's own use, which the first migration makes unable to log in and takes SUPERUSER away from; "+
			"apply the migrations as another superuser, such as postgres", admin.User())
	}
	ms, err := loadMigrations(opts.Migrations)
	if err != nil {
		return MigrateResult{}, nil, err
	}
	// Both URLs were read as a pool's URL, as the application's is, so the
	// admin URL may carry the same pool parameters, which pgx alone would send
	// to PostgreSQL as settings.
	connConfig := admin.PoolConfig().ConnConfig
	setApplicationName(connConfig, applicationName)
	// The server's objects live in the public schema, which the first
	// migration lets the server's roles use, so the migrations' sessions
	// search only it. A search_path from the URL, the login, or the database,
	// or a schema named after the admin login, which the default "$user"
	// finds first, would otherwise receive goose's version table and the
	// objects of the migrations, where the application login cannot reach
	// them. A setting sent at connection overrides those of the login and the
	// database.
	connConfig.RuntimeParams["search_path"] = "public"
	// The application login's password is the one its connections send: the
	// URL's, or else the one PGPASSWORD, a service file, or a password file
	// supplies.
	appPassword := app.Password()

	// The lock is held by this connection's session, so it is released when
	// the connection closes, however Migrate ends, and before then once it is
	// taken (below).
	conn, err := pgx.ConnectConfig(ctx, connConfig)
	if err != nil {
		return MigrateResult{}, nil, fmt.Errorf("connect to %s: %w", admin, err)
	}
	defer conn.Close(context.WithoutCancel(ctx))
	// The migrations run as the current user, which a role parameter in the
	// URL or a default of the login can make a role other than the login.
	var role, version string
	var super bool
	var versionNum int
	if err := conn.QueryRow(ctx, "SELECT current_user, rolsuper, "+serverVersionColumns+
		" FROM pg_roles WHERE rolname = current_user").Scan(&role, &super, &versionNum, &version); err != nil {
		return MigrateResult{}, nil, fmt.Errorf("check the admin login: %w", err)
	}
	if err := checkServerVersion(versionNum, version); err != nil {
		return MigrateResult{}, nil, err
	}
	switch {
	case slices.Contains(reservedRoles, role):
		return MigrateResult{}, nil, fmt.Errorf("the login %q in STORYCREEP_DATABASE_ADMIN_URL acts as the role %q, "+
			"which is reserved for the server's own use, and which the first migration makes unable to log in and "+
			"takes SUPERUSER away from; apply the migrations as another superuser, such as postgres", admin.User(), role)
	case !super && role != admin.User():
		return MigrateResult{}, nil, fmt.Errorf("the login %q in STORYCREEP_DATABASE_ADMIN_URL acts as the role %q, "+
			"which is not a superuser; applying migrations needs one, because they create the server's database roles",
			admin.User(), role)
	case !super:
		return MigrateResult{}, nil, fmt.Errorf("the login %q in STORYCREEP_DATABASE_ADMIN_URL is not a superuser; "+
			"applying migrations needs one, because they create the server's database roles", admin.User())
	case app.User() == role:
		return MigrateResult{}, nil, fmt.Errorf("%s connects as %q, the role that the login in %s acts as; the "+
			"server needs an ordinary login of its own", appURLKey, app.User(), adminURLKey)
	case maint.IsSet() && maint.User() == role:
		return MigrateResult{}, nil, fmt.Errorf("%s connects as %q, the role that the login in %s acts as; the "+
			"maintenance jobs need a login of their own", maintenanceURLKey, maint.User(), adminURLKey)
	}
	// This session waits for the lock for as long as another instance
	// migrates, and then sits idle while goose migrates on connections of its
	// own. Timeouts would end the wait early, or end the idle session and
	// with it the lock, so they are switched off for the session. The wait
	// runs in a transaction of its own, so PostgreSQL 17's
	// transaction_timeout would end it too.
	if _, err := conn.Exec(ctx, timeoutsOff, false); err != nil {
		return MigrateResult{}, nil, fmt.Errorf("prepare the session for the migration lock: %w", err)
	}
	// pg_advisory_lock waits for as long as another instance migrates. If ctx
	// ends first, pgx cancels the wait. The lock is tried first, so that the
	// caller can say that it waits.
	var locked bool
	if err := conn.QueryRow(ctx, "SELECT pg_try_advisory_lock($1)", migrationLock).Scan(&locked); err != nil {
		return MigrateResult{}, nil, fmt.Errorf("take the migration lock: %w", err)
	}
	if !locked {
		if opts.Waiting != nil {
			opts.Waiting()
		}
		if _, err := conn.Exec(ctx, "SELECT pg_advisory_lock($1)", migrationLock); err != nil {
			return MigrateResult{}, nil, fmt.Errorf("take the migration lock: %w", err)
		}
	}
	// The lock is released before Migrate returns, not by the connection's
	// close alone: PostgreSQL releases a session's locks only once its
	// backend has exited, a moment after the client has gone, so that a
	// Migrate that starts as soon as this one returns, as an instance that
	// starts once `storycreep migrate` has run, could find the lock held still
	// and wait, saying that it waits for another instance that is not there.
	// An unlock that fails, as on a connection that failed, leaves the close
	// to release the lock. This runs before the close, which was deferred
	// first.
	defer func() {
		_, _ = conn.Exec(context.WithoutCancel(ctx), "SELECT pg_advisory_unlock($1)", migrationLock)
	}()

	applied, err := appliedVersions(ctx, conn)
	if err != nil {
		return MigrateResult{}, nil, err
	}
	// A database that is rebuilt may have applied migrations that this
	// server does not have, which the rebuild drops with the rest.
	if opts.Rebuild == nil {
		if _, err := pending(ms, applied); err != nil {
			return MigrateResult{}, nil, err
		}
	} else if !slices.Contains(ms.versions, opts.Rebuild.Version) {
		return MigrateResult{}, nil, fmt.Errorf("the backup's database had applied migration %d last, which is not "+
			"one of this version of Storycreep's", opts.Rebuild.Version)
	}
	// A database that has applied a migration has applied the first, which
	// creates the server's roles, so they must exist on its server: the
	// newer migrations grant them privileges, and provision grants
	// storycreep_app to the login. A rebuild drops the database's schema,
	// and applies the first migration again, which creates them.
	if len(applied) > 0 && opts.Rebuild == nil {
		if err := checkServerRoles(ctx, conn); err != nil {
			return MigrateResult{}, nil, err
		}
	}

	// goose works on database/sql. Its connections are opened only while
	// this one holds the lock. goose applies the migrations on one of them,
	// which holds gooseLock meanwhile (gooseLocker), so that if this session
	// ends early, an instance that then takes the migration lock waits for
	// this goose to finish before it applies anything.
	gooseDB := stdlib.OpenDB(*connConfig)
	defer gooseDB.Close()
	var res MigrateResult
	if opts.Rebuild != nil {
		res.Applied, err = rebuild(ctx, conn, gooseDB, ms, opts.Rebuild)
	}
	if err == nil {
		var more []AppliedMigration
		more, err = runGoose(ctx, gooseDB, ms, 0)
		res.Applied = append(res.Applied, more...)
	}
	// The version is read again on this connection, which a failed migration
	// leaves usable. If the connection failed too, as when the database
	// server restarted, the database had, when goose stopped, the migrations
	// it had before and the ones goose applied, because goose held gooseLock
	// throughout.
	after, verr := appliedVersions(context.WithoutCancel(ctx), conn)
	if verr == nil {
		applied = after
	}
	if len(applied) > 0 {
		res.Version = applied[len(applied)-1]
	}
	for _, m := range res.Applied {
		res.Version = max(res.Version, m.Version)
	}
	var merr *MigrationError
	if errors.As(err, &merr) {
		merr.DatabaseVersion = res.Version
	}
	switch {
	case err != nil:
		return res, nil, err
	case verr != nil:
		return res, nil, verr
	}
	logins := []serverLogin{appLogin(app.User(), appPassword)}
	if maint.IsSet() {
		logins = append(logins, maintenanceLogin(maint.User(), maint.Password()))
	}
	if err := provision(ctx, conn, logins...); err != nil {
		return res, nil, err
	}
	db, err := checkAppDatabase(ctx, app, ms)
	if err != nil {
		return res, nil, err
	}
	if maint.IsSet() {
		if err := checkMaintenanceDatabase(ctx, maint, ms); err != nil {
			db.Close()
			return res, nil, err
		}
	}
	return res, db, nil
}

// checkAppDatabase connects as the application login, as the server does,
// and returns the login's pool, or an error unless row-level security holds
// the login (Open) and the database it reaches has applied every migration
// in ms. The admin URL names the same database, but it can still reach
// another database of that name, such as one on another server.
func checkAppDatabase(ctx context.Context, app config.DatabaseURL, ms migrationSet) (*DB, error) {
	db, err := Open(ctx, app)
	if err != nil {
		return nil, err
	}
	db.migrations = ms.fsys
	p, err := db.pendingIn(ctx, ms)
	switch {
	case err != nil:
		db.Close()
		return nil, err
	case len(p) > 0:
		db.Close()
		return nil, fmt.Errorf("the database that STORYCREEP_DATABASE_URL connects to still has pending migrations "+
			"(%s) after migrating; STORYCREEP_DATABASE_ADMIN_URL must connect to the same database", joinVersions(p))
	}
	return db, nil
}

// checkMaintenanceDatabase connects as the maintenance login, as the
// maintenance jobs do (package maintenance), and returns an error unless the
// login is safe (CheckMaintenanceLogin), can act as storycreep_maintenance
// (SetMaintenanceRole), and reaches a database that has applied every
// migration in ms. It keeps no connection: only package maintenance keeps a
// pool of the login (PRD §5.4).
func checkMaintenanceDatabase(ctx context.Context, maint config.DatabaseURL, ms migrationSet) error {
	connConfig := maint.PoolConfig().ConnConfig
	setApplicationName(connConfig, MaintenanceApplicationName)
	conn, err := pgx.ConnectConfig(ctx, connConfig)
	if err != nil {
		return fmt.Errorf("connect to %s: %w", maint, err)
	}
	defer conn.Close(context.WithoutCancel(ctx))
	return pgx.BeginFunc(ctx, conn, func(tx pgx.Tx) error {
		if err := CheckMaintenanceLogin(ctx, tx); err != nil {
			return err
		}
		if err := SetMaintenanceRole(ctx, tx); err != nil {
			return err
		}
		applied, err := appliedVersions(ctx, tx)
		if err != nil {
			return err
		}
		p, err := pending(ms, applied)
		switch {
		case err != nil:
			return err
		case len(p) > 0:
			return fmt.Errorf("the database that %s connects to still has pending migrations (%s) after migrating; "+
				"it must connect to the same database as STORYCREEP_DATABASE_URL", maintenanceURLKey, joinVersions(p))
		}
		return nil
	})
}

// migrationSet is a set of migrations.
type migrationSet struct {
	fsys fs.FS
	// versions are the migrations' versions, in ascending order.
	versions []int64
}

// loadMigrations lists the migrations in fsys, or the embedded ones if fsys
// is nil: the .sql files at its root, each named by its version, an
// underscore, and a description, as goose reads them.
func loadMigrations(fsys fs.FS) (migrationSet, error) {
	if fsys == nil {
		fsys = Migrations()
	}
	names, err := fs.Glob(fsys, "*.sql")
	if err != nil {
		return migrationSet{}, fmt.Errorf("read the migrations: %w", err)
	}
	ms := migrationSet{fsys: fsys}
	for _, name := range names {
		v, err := goose.NumericComponent(name)
		if err != nil {
			return migrationSet{}, fmt.Errorf("read the migrations: %s: %w", name, err)
		}
		if slices.Contains(ms.versions, v) {
			return migrationSet{}, fmt.Errorf("read the migrations: two migrations have version %d", v)
		}
		ms.versions = append(ms.versions, v)
	}
	slices.Sort(ms.versions)
	return ms, nil
}

// rebuild builds the database anew as r says (Rebuild), on conn, the admin
// login's session that holds the migration lock, and returns the migrations
// that it applied, up to r.Version, also when one fails.
func rebuild(ctx context.Context, conn *pgx.Conn, gooseDB *sql.DB, ms migrationSet, r *Rebuild) (
	[]AppliedMigration, error) {
	if r.Check != nil {
		if err := r.Check(ctx, conn); err != nil {
			return nil, err
		}
	}
	// One transaction, so that a failure leaves the schema as it was.
	if err := pgx.BeginFunc(ctx, conn, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, wipeSchema)
		return err
	}); err != nil {
		return nil, fmt.Errorf("drop the database's schema: %w", err)
	}
	applied, err := runGoose(ctx, gooseDB, ms, r.Version)
	if err == nil && r.Load != nil {
		err = r.Load(ctx, conn)
	}
	if err != nil {
		return applied, &SchemaDroppedError{Err: err}
	}
	return applied, nil
}

// SchemaDroppedError is an error that ended a rebuild once it had dropped the
// database's schema (Rebuild): the database then holds none of the rows that
// it held before, only the migrations that the rebuild applied, and what Load
// committed.
type SchemaDroppedError struct{ Err error }

func (e *SchemaDroppedError) Error() string { return e.Err.Error() }

func (e *SchemaDroppedError) Unwrap() error { return e.Err }

// runGoose applies the pending migrations of ms with goose, on db, up to the
// version upTo, or all of them if it is 0. It returns the migrations it
// applied, also when one fails.
func runGoose(ctx context.Context, db *sql.DB, ms migrationSet, upTo int64) ([]AppliedMigration, error) {
	p, err := goose.NewProvider(goose.DialectPostgres, db, ms.fsys,
		goose.WithDisableGlobalRegistry(true),
		goose.WithTableName(versionTable),
		goose.WithSessionLocker(gooseLocker{}),
	)
	if err != nil {
		return nil, fmt.Errorf("read the migrations: %w", err)
	}
	var results []*goose.MigrationResult
	if upTo > 0 {
		results, err = p.UpTo(ctx, upTo)
	} else {
		results, err = p.Up(ctx)
	}
	var partial *goose.PartialError
	if errors.As(err, &partial) {
		results = partial.Applied
	}
	var applied []AppliedMigration
	for _, r := range results {
		applied = append(applied, AppliedMigration{
			Version:  r.Source.Version,
			Name:     path.Base(r.Source.Path),
			Duration: r.Duration,
		})
	}
	switch {
	case partial != nil && partial.Failed != nil:
		return applied, &MigrationError{
			Version: partial.Failed.Source.Version,
			Name:    path.Base(partial.Failed.Source.Path),
			Err:     partial.Err,
		}
	case err != nil:
		return applied, fmt.Errorf("apply the migrations: %w", err)
	}
	return applied, nil
}

// gooseLocker is goose's session locker. goose takes it on the connection
// that it then applies the migrations on, and releases it when it is done, so
// gooseLock is held by the session that migrates for as long as it migrates.
// The migration lock alone is held by another session, which can end while
// goose is still at work.
type gooseLocker struct{}

// SessionLock waits for gooseLock. Normally it is free, because Migrate holds
// the migration lock, but an instance whose session took the migration lock
// after another instance's session ended waits here until that instance's
// goose is done. The wait runs in a transaction that switches the timeouts
// off for itself alone, so the migrations keep the session's timeouts, and
// the lock, which belongs to the session, outlives the transaction.
func (gooseLocker) SessionLock(ctx context.Context, conn *sql.Conn) error {
	tx, err := conn.BeginTx(ctx, nil)
	if err == nil {
		// After Commit, Rollback does nothing.
		defer func() { _ = tx.Rollback() }()
		_, err = tx.ExecContext(ctx, timeoutsOff, true)
	}
	if err == nil {
		_, err = tx.ExecContext(ctx, "SELECT pg_advisory_lock($1)", gooseLock)
	}
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		return fmt.Errorf("take the lock for applying migrations: %w", err)
	}
	return nil
}

// SessionUnlock releases gooseLock.
func (gooseLocker) SessionUnlock(ctx context.Context, conn *sql.Conn) error {
	if _, err := conn.ExecContext(ctx, "SELECT pg_advisory_unlock($1)", gooseLock); err != nil {
		return fmt.Errorf("release the lock for applying migrations: %w", err)
	}
	return nil
}

// appliedVersions returns the versions of the migrations the database has
// applied, in ascending order, or none if migrations never ran. It reads the
// version table in the public schema, whatever search_path the session has,
// so that the application login finds it there too.
func appliedVersions(ctx context.Context, q querier) ([]int64, error) {
	table := pgx.Identifier{"public", versionTable}.Sanitize()
	var exists bool
	if err := q.QueryRow(ctx, "SELECT to_regclass($1) IS NOT NULL", table).Scan(&exists); err != nil {
		return nil, fmt.Errorf("read the applied migrations: %w", err)
	}
	if !exists {
		return nil, nil
	}
	// goose adds a row each time it applies a migration, and its version 0
	// marks the table's creation.
	rows, err := q.Query(ctx, fmt.Sprintf(`
		SELECT version_id FROM (
			SELECT DISTINCT ON (version_id) version_id, is_applied FROM %s ORDER BY version_id, id DESC
		) latest
		WHERE is_applied AND version_id > 0
		ORDER BY version_id`, table))
	if err != nil {
		return nil, fmt.Errorf("read the applied migrations: %w", err)
	}
	versions, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return nil, fmt.Errorf("read the applied migrations: %w", err)
	}
	return versions, nil
}

// pending returns the versions in ms that are not in applied, or an
// *UnknownMigrationsError if applied has versions that ms does not.
func pending(ms migrationSet, applied []int64) ([]int64, error) {
	var unknown []int64
	for _, v := range applied {
		if !slices.Contains(ms.versions, v) {
			unknown = append(unknown, v)
		}
	}
	if len(unknown) > 0 {
		return nil, &UnknownMigrationsError{Versions: unknown}
	}
	var p []int64
	for _, v := range ms.versions {
		if !slices.Contains(applied, v) {
			p = append(p, v)
		}
	}
	return p, nil
}

func joinVersions(vs []int64) string {
	s := make([]string, len(vs))
	for i, v := range vs {
		s[i] = fmt.Sprint(v)
	}
	return strings.Join(s, ", ")
}
