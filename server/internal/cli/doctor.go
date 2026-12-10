package cli

import (
	"bytes"
	"context"
	crand "crypto/rand"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"text/tabwriter"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/asset"
	"github.com/CyberCute-Studio/storycreep/server/internal/blob"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/email"
	"github.com/CyberCute-Studio/storycreep/server/internal/maintenance"
)

// checkStatus is how a check of doctor ended.
type checkStatus string

const (
	checkOK   checkStatus = "OK"
	checkWarn checkStatus = "WARN"
	checkFail checkStatus = "FAIL"
)

// checkResult is a check of doctor and how it ended, with what it found or
// what to do, which holds no secret.
type checkResult struct {
	name   string
	status checkStatus
	detail string
}

// The thresholds of doctor's checks.
const (
	// lowDiskBytes and lowDiskShare are the free space of a disk below which
	// doctor warns.
	lowDiskBytes = 1 << 30
	lowDiskShare = 0.10
	// backupAge is the age of the last backup past which doctor warns.
	backupAge = 7 * 24 * time.Hour
	// doctorTimeout bounds each check that reaches another server, and each
	// section of the support bundle that reads the database, so that one
	// that a lock keeps waiting, as a migration's or a restore's, fails
	// rather than hangs.
	doctorTimeout = 30 * time.Second
)

var doctorCommand = &command{
	name:    "doctor",
	summary: "Check the instance's database, migrations, storage, email, disk, and backups",
	help: `
Checks what the instance needs, and prints a line for each check: OK, WARN,
or FAIL, with what it found, and what to do about a problem. It checks

  - the configuration, which it reads as the server does;
  - the database, as the login in STORYCREEP_DATABASE_URL, and whether it has
    every migration applied;
  - the logins in STORYCREEP_DATABASE_ADMIN_URL and
    STORYCREEP_DATABASE_MAINTENANCE_URL, which migrations, backups, restores,
    and the maintenance jobs use;
  - the assets' store, by writing a file, reading it back, and deleting it,
    and whether this database holds the store's claim, without which the
    files that no row refers to are not deleted;
  - the SMTP server, if the instance has one, by connecting and signing in,
    sending no email;
  - the free space of the disks of the assets' directory and of the
    temporary directory;
  - when the last backup was taken.

It changes nothing but the file that it writes to the store and deletes, and
the store's directory, which it makes where it is missing, as the server does.
It exits with status 1 if a check failed, and 0 if none did, whatever warned.
Run it where the server runs, as in its container:

  docker compose exec app storycreep doctor`,
	loadsConfig: true,
	run: func(ctx context.Context, inv *invocation) error {
		results := runDoctor(ctx, inv.cfg)
		failed := printDoctor(inv.stdout, results)
		if failed > 0 {
			return fmt.Errorf("%d of the checks failed", failed)
		}
		return nil
	},
}

// printDoctor prints the results, and returns how many failed.
func printDoctor(out io.Writer, results []checkResult) int {
	w := tabwriter.NewWriter(out, 0, 0, 2, ' ', 0)
	counts := map[checkStatus]int{}
	for _, r := range results {
		counts[r.status]++
		fmt.Fprintf(w, "%s\t%s\t%s\n", r.status, r.name, r.detail)
	}
	_ = w.Flush()
	fmt.Fprintf(out, "\n%d checks passed, %d warned, and %d failed.\n", counts[checkOK], counts[checkWarn],
		counts[checkFail])
	return counts[checkFail]
}

// runDoctor runs doctor's checks of the instance that cfg configures.
func runDoctor(ctx context.Context, cfg *config.Config) []checkResult {
	var results []checkResult
	add := func(name string, status checkStatus, format string, args ...any) {
		results = append(results, checkResult{name: name, status: status, detail: fmt.Sprintf(format, args...)})
	}

	if w := cfg.Warnings(); len(w) > 0 {
		add("configuration", checkWarn, "valid, with warnings: %s", strings.Join(w, "; "))
	} else {
		add("configuration", checkOK, "valid")
	}

	dbCtx, cancel := context.WithTimeout(ctx, doctorTimeout)
	db, err := database.Open(dbCtx, cfg.DatabaseURL)
	cancel()
	if err != nil {
		add("database", checkFail, "cannot be used as %s: %v; check STORYCREEP_DATABASE_URL, and that PostgreSQL "+
			"runs", cfg.DatabaseURL.User(), err)
	} else {
		defer db.Close()
		var version string
		vctx, cancel := context.WithTimeout(ctx, doctorTimeout)
		err := db.InTx(vctx, database.Scope{}, func(tx pgx.Tx) error {
			return tx.QueryRow(vctx, "SELECT current_setting('server_version')").Scan(&version)
		})
		cancel()
		if err != nil {
			add("database", checkFail, "does not answer: %v", err)
		} else {
			add("database", checkOK, "PostgreSQL %s, reached as %s", version, cfg.DatabaseURL.User())
		}
		results = append(results, checkMigrations(ctx, db))
	}
	results = append(results, checkAdminLogin(ctx, cfg), checkMaintenanceLogin(ctx, cfg))

	var dirs []string
	if db != nil {
		r, dir := checkStore(ctx, cfg, db)
		results = append(results, r...)
		if dir != "" {
			dirs = append(dirs, dir)
		}
	} else if cfg.AssetStorage != nil && cfg.AssetStorage.Dir != "" {
		dirs = append(dirs, cfg.AssetStorage.Dir)
	}
	results = append(results, checkSMTP(ctx, cfg, db))
	for _, d := range append(dirs, os.TempDir()) {
		results = append(results, checkDisk(d))
	}
	if db != nil {
		results = append(results, checkLastBackup(ctx, db))
	}
	return results
}

// checkMigrations checks that the database has every migration applied.
func checkMigrations(ctx context.Context, db *database.DB) checkResult {
	r := checkResult{name: "migrations"}
	ctx, cancel := context.WithTimeout(ctx, doctorTimeout)
	defer cancel()
	pending, err := db.Pending(ctx)
	var unknown *database.UnknownMigrationsError
	switch {
	case errors.As(err, &unknown):
		r.status, r.detail = checkFail, err.Error()
	case err != nil:
		r.status, r.detail = checkFail, fmt.Sprintf("cannot be read: %v", err)
	case len(pending) > 0:
		versions := make([]string, len(pending))
		for i, v := range pending {
			versions[i] = fmt.Sprint(v)
		}
		r.status, r.detail = checkFail, fmt.Sprintf("%d are pending (%s): run 'storycreep migrate', or start the "+
			"server, which applies them", len(pending), strings.Join(versions, ", "))
	default:
		var last int64
		err := db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
			return tx.QueryRow(ctx, "SELECT coalesce(max(version_id), 0) FROM public.goose_db_version "+
				"WHERE is_applied").Scan(&last)
		})
		r.status, r.detail = checkOK, fmt.Sprintf("all applied, the last %d", last)
		if err != nil {
			r.detail = fmt.Sprintf("all applied, though the last cannot be read: %v", err)
		}
	}
	return r
}

// checkAdminLogin checks the login of STORYCREEP_DATABASE_ADMIN_URL.
func checkAdminLogin(ctx context.Context, cfg *config.Config) checkResult {
	r := checkResult{name: "admin login"}
	if !cfg.DatabaseAdminURL.IsSet() {
		r.status, r.detail = checkWarn, "STORYCREEP_DATABASE_ADMIN_URL is not set: 'storycreep migrate', backup, "+
			"and restore need it, and so does a server that applies its migrations as it starts"
		return r
	}
	ctx, cancel := context.WithTimeout(ctx, doctorTimeout)
	defer cancel()
	conn, err := pgx.ConnectConfig(ctx, cfg.DatabaseAdminURL.PoolConfig().ConnConfig)
	if err != nil {
		r.status, r.detail = checkFail, fmt.Sprintf("cannot connect as %s: %v; check STORYCREEP_DATABASE_ADMIN_URL",
			cfg.DatabaseAdminURL.User(), err)
		return r
	}
	defer conn.Close(context.WithoutCancel(ctx))
	var super bool
	if err := conn.QueryRow(ctx, "SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user").
		Scan(&super); err != nil {
		r.status, r.detail = checkFail, fmt.Sprintf("cannot be checked: %v", err)
		return r
	}
	if !super {
		r.status, r.detail = checkFail, fmt.Sprintf("%s does not act as a superuser, which migrations, backups, and "+
			"restores need", cfg.DatabaseAdminURL.User())
		return r
	}
	r.status, r.detail = checkOK, fmt.Sprintf("%s, a superuser", cfg.DatabaseAdminURL.User())
	return r
}

// checkMaintenanceLogin checks the login of
// STORYCREEP_DATABASE_MAINTENANCE_URL, as the server does when it opens the
// maintenance jobs' pool (maintenance.Open), which it then closes.
func checkMaintenanceLogin(ctx context.Context, cfg *config.Config) checkResult {
	r := checkResult{name: "maintenance login"}
	ctx, cancel := context.WithTimeout(ctx, doctorTimeout)
	defer cancel()
	db, err := maintenance.OpenConfigured(ctx, cfg)
	switch {
	case errors.Is(err, maintenance.ErrNoURL):
		r.status, r.detail = checkFail, "STORYCREEP_DATABASE_MAINTENANCE_URL is not set, without which the server "+
			"does not start, nor does 'storycreep import'"
		return r
	case err != nil:
		r.status, r.detail = checkFail, fmt.Sprintf("%v; check STORYCREEP_DATABASE_MAINTENANCE_URL, whose login "+
			"'storycreep migrate' provisions", err)
		return r
	}
	db.Close()
	r.status, r.detail = checkOK, fmt.Sprintf("%s, which acts as %s", cfg.DatabaseMaintenanceURL.User(),
		database.MaintenanceRole)
	return r
}

// checkStore checks the assets' store, and its claim, and returns the local
// driver's directory, or "".
func checkStore(ctx context.Context, cfg *config.Config, db *database.DB) ([]checkResult, string) {
	storage := asset.NewStorage(db, asset.StorageOptions{Configured: cfg.AssetStorage})
	defer func() { _ = storage.Close() }()
	ctx, cancel := context.WithTimeout(ctx, doctorTimeout)
	defer cancel()
	store, err := storage.Store(ctx)
	if err != nil {
		return []checkResult{{name: "assets' store", status: checkFail, detail: fmt.Sprintf("cannot be opened: %v; "+
			"check STORYCREEP_ASSET_STORAGE, or the bucket that first-run setup chose", err)}}, ""
	}
	var where, dir string
	switch s := store.(type) {
	case *blob.Local:
		dir = s.Dir()
		where = "the directory " + dir
	case *blob.S3:
		where = "a bucket of an S3-compatible storage"
	default:
		where = "a store"
	}
	r := checkResult{name: "assets' store"}
	if err := probeStore(ctx, store); err != nil {
		r.status, r.detail = checkFail, fmt.Sprintf("%s cannot be written, read, and deleted: %v; the server's user "+
			"must be able to write it", where, err)
		return []checkResult{r}, dir
	}
	r.status, r.detail = checkOK, where+", which takes a file, reads it back, and deletes it"
	if _, err := storage.FinalStore(ctx); errors.Is(err, asset.ErrSetupRequired) {
		r.status = checkWarn
		r.detail += "; first-run setup has not completed, and may yet choose another store"
	}
	return []checkResult{r, checkClaim(ctx, db, store)}, dir
}

// probeStore writes a file to the store, reads it back, and deletes it.
func probeStore(ctx context.Context, store blob.Store) error {
	key := "storycreep-doctor-" + strings.ToLower(crand.Text())
	data := []byte("storycreep doctor\n")
	if err := store.Put(ctx, key, data, "text/plain"); err != nil {
		return err
	}
	// The file is no row's, so it is deleted without holding a backup off,
	// which would copy it only if it found it. A check that fails once the
	// file is written deletes it still, past the check's own deadline, but
	// within one of its own, as an S3 store's client waits for an answer
	// without one.
	deleted := false
	defer func() {
		if !deleted {
			dctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), doctorTimeout)
			_ = store.Delete(dctx, key)
			cancel()
		}
	}()
	r, _, err := store.Open(ctx, key)
	if err != nil {
		return err
	}
	got, err := io.ReadAll(io.LimitReader(r, int64(len(data))+1))
	_ = r.Close()
	if err != nil {
		return err
	}
	if !bytes.Equal(got, data) {
		return errors.New("the file read back is not the file written")
	}
	if err := store.Delete(ctx, key); err != nil {
		return err
	}
	deleted = true
	return nil
}

// checkClaim checks whether this database holds the claim of the store,
// without which the orphan reconciliation deletes none of its files.
func checkClaim(ctx context.Context, db *database.DB, store blob.Store) checkResult {
	r := checkResult{name: "store's claim"}
	owner, err := asset.ReadOwner(ctx, store)
	if err != nil {
		r.status, r.detail = checkFail, fmt.Sprintf("cannot be read: %v", err)
		return r
	}
	var self string
	var claim queries.StoreClaimRow
	err = db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		var err error
		if self, err = q.DatabaseIdentity(ctx); err != nil {
			return err
		}
		claim, err = q.StoreClaim(ctx)
		return err
	})
	if err != nil {
		r.status, r.detail = checkFail, fmt.Sprintf("cannot be compared with this database's: %v", err)
		return r
	}
	written := owner.Written.UTC().Format(time.RFC3339)
	switch {
	case !owner.Found || owner.Identity == "":
		r.status, r.detail = checkOK, "no database has claimed the store yet, which the server does within the "+
			"hour, once first-run setup has completed or the configuration names the store"
	// A blob that names this database with no token, as one written by hand,
	// is no claim that it recorded, though a token that it has not recorded
	// reads as empty too: the orphan reconciliation refuses it.
	case owner.Identity == self && owner.Token != "" && (owner.Token == claim.AssetStoreClaim.String ||
		owner.Token == claim.AssetStoreClaimPrevious.String):
		r.status, r.detail = checkOK, "this database claimed the store at "+written
	case owner.Identity == self:
		r.status, r.detail = checkWarn, "another instance that runs on a copy of this database's files claimed the "+
			"store at "+written+", so neither deletes the files that no row refers to: two instances never share a "+
			"store; give the other one a store of its own"
	case owner.Fresh():
		r.status, r.detail = checkWarn, fmt.Sprintf("another database, %q, claimed the store at %s, so this one "+
			"deletes none of its files that no row refers to, until a week after that; if this instance replaces "+
			"that one, delete %s from the store", owner.Identity, written, asset.OwnerKey)
	default:
		r.status, r.detail = checkOK, "another database last claimed the store more than a week ago, at "+written+
			"; this one takes it over within the hour"
	}
	return r
}

// checkSMTP checks the SMTP server, if the instance has one.
func checkSMTP(ctx context.Context, cfg *config.Config, db *database.DB) checkResult {
	r := checkResult{name: "SMTP"}
	var edb email.DB = noDB{}
	if db != nil {
		edb = db
	}
	svc := email.New(edb, email.Options{SMTP: cfg.SMTP, Hostname: cfg.PublicURL.URL().Hostname()})
	// Check bounds its own steps by the service's timeout.
	sctx, cancel := context.WithTimeout(ctx, doctorTimeout)
	settings, ok, err := svc.Settings(sctx)
	cancel()
	switch {
	case err != nil:
		r.status, r.detail = checkWarn, fmt.Sprintf("the server that first-run setup chose cannot be read: %v", err)
		return r
	case !ok:
		r.status, r.detail = checkOK, "none, so the instance sends no email"
		return r
	}
	addr := fmt.Sprintf("%s:%d", settings.Host, settings.Port)
	if err := svc.Check(ctx, settings); err != nil {
		r.status, r.detail = checkFail, fmt.Sprintf("%v; check STORYCREEP_SMTP_URL, or the server that first-run "+
			"setup chose", err)
		return r
	}
	r.status, r.detail = checkOK, addr+" answers, with the security that the settings ask for"
	if settings.Username != "" {
		r.detail += ", and takes the sign-in"
	}
	return r
}

// noDB is the database of a check that has none: it fails each transaction.
type noDB struct{}

func (noDB) InTx(context.Context, database.Scope, func(tx pgx.Tx) error) error {
	return errors.New("the database cannot be used")
}

// checkDisk checks the free space of the disk that holds dir.
func checkDisk(dir string) checkResult {
	r := checkResult{name: "disk"}
	free, total, err := diskSpace(dir)
	if err != nil {
		r.status, r.detail = checkWarn, fmt.Sprintf("the free space of %s cannot be read: %v", dir, err)
		return r
	}
	r.detail = fmt.Sprintf("%s free of %s, which holds %s", formatBytes(free), formatBytes(total), dir)
	r.status = checkOK
	if free < lowDiskBytes || (total > 0 && float64(free) < lowDiskShare*float64(total)) {
		r.status = checkWarn
		r.detail += ": free some space, or make the disk or the volume larger, before it fills"
	}
	return r
}

// formatBytes returns n bytes in the largest binary unit that it fills.
func formatBytes(n uint64) string {
	const unit = 1024
	if n < unit {
		return fmt.Sprintf("%d B", n)
	}
	div, exp := uint64(unit), 0
	for m := n / unit; m >= unit; m /= unit {
		div *= unit
		exp++
	}
	return fmt.Sprintf("%.1f %ciB", float64(n)/float64(div), "KMGTPE"[exp])
}

// checkLastBackup checks when the last backup was taken (PRD R13).
func checkLastBackup(ctx context.Context, db *database.DB) checkResult {
	r := checkResult{name: "last backup"}
	ctx, cancel := context.WithTimeout(ctx, doctorTimeout)
	defer cancel()
	var last time.Time
	var taken bool
	err := db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
		t, err := queries.New(tx).LastBackup(ctx)
		last, taken = t.Time, t.Valid
		return err
	})
	switch {
	case err != nil:
		r.status, r.detail = checkFail, fmt.Sprintf("cannot be read: %v", err)
	case !taken:
		r.status, r.detail = checkWarn, "none has been taken: run 'storycreep backup', and keep the archive away "+
			"from this machine"
	case time.Since(last) > backupAge:
		r.status, r.detail = checkWarn, fmt.Sprintf("taken at %s, %d days ago: take another with 'storycreep backup'",
			last.UTC().Format(time.RFC3339), int(time.Since(last)/(24*time.Hour)))
	default:
		r.status, r.detail = checkOK, "taken at "+last.UTC().Format(time.RFC3339)
	}
	return r
}
