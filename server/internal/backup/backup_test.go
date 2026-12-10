package backup

import (
	"archive/zip"
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/CyberCute-Studio/storycreep/server/internal/account"
	"github.com/CyberCute-Studio/storycreep/server/internal/asset"
	"github.com/CyberCute-Studio/storycreep/server/internal/backup/backuptest"
	"github.com/CyberCute-Studio/storycreep/server/internal/blob"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
)

func TestMain(m *testing.M) {
	os.Exit(dbtest.Run(m))
}

// instance is a database and a store of the test's own.
type instance struct {
	d     *dbtest.Database
	dir   string
	store blob.Store
}

func newInstance(t *testing.T, d *dbtest.Database) *instance {
	t.Helper()
	dir := t.TempDir()
	store, err := blob.OpenLocal(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	return &instance{d: d, dir: dir, store: store}
}

func (i *instance) options() Options {
	return Options{Admin: i.d.AdminURL, AssetStorage: &config.AssetStorage{Dir: i.dir}}
}

func (i *instance) restoreOptions(replace bool) RestoreOptions {
	return RestoreOptions{Options: i.options(), App: i.d.AppURL, Maintenance: i.d.MaintenanceURL, Replace: replace}
}

// addAccount adds an account to the instance's database.
func (i *instance) addAccount(t *testing.T, email string) {
	t.Helper()
	db, err := database.Open(context.Background(), i.d.AppURL)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := account.Create(context.Background(), db, account.NewHasher(), account.Registration{Email: email,
		DisplayName: "Jo", Password: secret.New("correct horse battery staple")}, false); err != nil {
		t.Fatal(err)
	}
}

func (i *instance) put(t *testing.T, key, data string) {
	t.Helper()
	if err := i.store.Put(context.Background(), key, []byte(data), "text/plain"); err != nil {
		t.Fatal(err)
	}
}

// backupOf backs i up into a file, and returns its path and its manifest.
func backupOf(t *testing.T, i *instance) (string, *Manifest) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "storycreep.backup")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	m, err := Backup(context.Background(), f, i.options())
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		t.Fatal(err)
	}
	return path, m
}

func restoreFile(t *testing.T, path string, opts RestoreOptions) (*Restored, error) {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		t.Fatal(err)
	}
	return Restore(context.Background(), f, info.Size(), opts)
}

// TestRoundTrip backs up an instance with an account and files, restores it
// into an empty database and an empty store, and checks that the restored
// instance has every row and every file of the backed-up one, and its
// sequences as they were, that its database has every migration applied,
// that it claims its store with its own identity, and that the backup's time
// is recorded as the last backup's.
//
// Verifies: FR-DATA-05/AC1, NFR-BAK-01
func TestRoundTrip(t *testing.T) {
	t.Parallel()
	src := newInstance(t, dbtest.New(t))
	src.addAccount(t, "jo@example.com")
	src.put(t, "0193e5a4-0000-7000-8000-000000000001/aa.png", "an image")
	src.put(t, "personal-data/0193e5a4-0000-7000-8000-000000000002.zip", "an export")
	src.put(t, asset.OwnerKey, "another-identity token\n")
	// A sequence that ALTER SEQUENCE ... RESTART set to give its value out
	// next, whose last value pg_sequences shows as null, as of one that gave
	// none out yet.
	if _, err := dbtest.Connect(t, src.d.AdminURL).Exec(context.Background(),
		"ALTER SEQUENCE river_job_id_seq RESTART WITH 500"); err != nil {
		t.Fatal(err)
	}
	path, m := backupOf(t, src)
	if len(m.Files) != 2 || m.Rows() == 0 || len(m.MissingFiles) != 0 {
		t.Fatalf("the manifest is %+v", m)
	}

	dst := newInstance(t, dbtest.Empty(t))
	res, err := restoreFile(t, path, dst.restoreOptions(false))
	if err != nil {
		t.Fatal(err)
	}
	if res.ClaimError != nil || len(res.Applied) != 0 {
		t.Errorf("the restore is %+v", res)
	}
	if got, want := backuptest.Tables(t, dst.d.AdminURL), backuptest.Tables(t, src.d.AdminURL); !maps.EqualFunc(got,
		want, slices.Equal) {
		for name := range want {
			if !slices.Equal(got[name], want[name]) {
				t.Errorf("the restored table %s is\n%v\nwant\n%v", name, got[name], want[name])
			}
		}
	}
	if got, want := backuptest.Sequences(t, dst.d.AdminURL), backuptest.Sequences(t, src.d.AdminURL); !maps.Equal(got,
		want) {
		t.Errorf("the restored sequences are %v, want %v", got, want)
	}
	if got, want := backuptest.Files(t, dst.store), backuptest.Files(t, src.store); !maps.Equal(got, want) {
		t.Errorf("the restored files are %v, want %v", got, want)
	}
	if p, err := pendingOf(t, dst.d); err != nil || len(p) > 0 {
		t.Errorf("the restored database has the pending migrations %v, %v", p, err)
	}
	owner, err := asset.ReadOwner(context.Background(), dst.store)
	if err != nil {
		t.Fatal(err)
	}
	var identity, claim string
	var last time.Time
	conn := dbtest.Connect(t, dst.d.AdminURL)
	if err := conn.QueryRow(context.Background(), `SELECT (SELECT c.system_identifier FROM pg_control_system() c)::text
		|| '/' || d.oid::text, i.asset_store_claim, i.last_backup_at
		FROM pg_database d, instance i WHERE d.datname = current_database()`).Scan(&identity, &claim,
		&last); err != nil {
		t.Fatal(err)
	}
	if !owner.Found || owner.Identity != identity || owner.Token != claim {
		t.Errorf("the store's owner is %+v, want %s with the token %s", owner, identity, claim)
	}
	if !last.Equal(m.TakenAt) {
		t.Errorf("the last backup is recorded as %v, want %v", last, m.TakenAt)
	}
}

// pendingOf returns the migrations that the database has not applied.
func pendingOf(t *testing.T, d *dbtest.Database) ([]int64, error) {
	t.Helper()
	db, err := database.Open(context.Background(), d.AppURL)
	if err != nil {
		return nil, err
	}
	defer db.Close()
	return db.Pending(context.Background())
}

// TestRecordTakenKeepsLater checks that a backup whose archive is whole only
// after a later backup's has recorded its time does not move the last
// backup's time back.
func TestRecordTakenKeepsLater(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	later := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	for _, at := range []time.Time{later, later.Add(-time.Hour)} {
		if err := RecordTaken(context.Background(), d.AdminURL, at); err != nil {
			t.Fatal(err)
		}
	}
	var last time.Time
	if err := dbtest.Connect(t, d.AdminURL).QueryRow(context.Background(),
		"SELECT last_backup_at FROM instance").Scan(&last); err != nil || !last.Equal(later) {
		t.Errorf("the last backup is recorded as %v, %v, want %v", last, err, later)
	}
}

// TestRestoreRefusesNonEmpty checks that a restore refuses an instance
// whose database holds an account, or another program's tables, or whose
// store holds a file, or that another database claimed within the week, and
// changes nothing, and that --replace replaces it.
//
// Verifies: FR-DATA-05/AC2
func TestRestoreRefusesNonEmpty(t *testing.T) {
	t.Parallel()
	src := newInstance(t, dbtest.New(t))
	src.addAccount(t, "jo@example.com")
	path, _ := backupOf(t, src)

	t.Run("database", func(t *testing.T) {
		t.Parallel()
		dst := newInstance(t, dbtest.New(t))
		dst.addAccount(t, "kim@example.com")
		before := backuptest.Tables(t, dst.d.AdminURL)
		_, err := restoreFile(t, path, dst.restoreOptions(false))
		var ne *NotEmptyError
		if !errors.As(err, &ne) || ne.Accounts != 1 || ne.Files || ne.Owner != "" {
			t.Fatalf("the restore returned %v, want a NotEmptyError of one account", err)
		}
		if !strings.Contains(err.Error(), "1 accounts") || !strings.Contains(err.Error(), "--replace") {
			t.Errorf("the error does not say what it found, and how to replace it: %v", err)
		}
		if errors.As(err, new(*database.SchemaDroppedError)) {
			t.Errorf("the restore says that it dropped the schema of the database that it refused: %v", err)
		}
		if after := backuptest.Tables(t, dst.d.AdminURL); !maps.EqualFunc(after, before, slices.Equal) {
			t.Error("the refused restore changed the database")
		}
		if _, err := restoreFile(t, path, dst.restoreOptions(true)); err != nil {
			t.Fatal(err)
		}
		if got := accountsOf(t, dst.d); !slices.Equal(got, []string{"jo@example.com"}) {
			t.Errorf("the replaced instance's accounts are %v", got)
		}
	})
	t.Run("store", func(t *testing.T) {
		t.Parallel()
		dst := newInstance(t, dbtest.Empty(t))
		dst.put(t, "0193e5a4-0000-7000-8000-000000000001/bb.png", "a file")
		_, err := restoreFile(t, path, dst.restoreOptions(false))
		var ne *NotEmptyError
		if !errors.As(err, &ne) || !ne.Files || ne.Accounts != 0 {
			t.Fatalf("the restore returned %v, want a NotEmptyError of a store with files", err)
		}
		// The store is found from the restored rows, once the schema is
		// dropped, which the error says.
		if !errors.As(err, new(*database.SchemaDroppedError)) {
			t.Errorf("the restore does not say that it dropped the schema: %v", err)
		}
		if got := accountsOf(t, dst.d); len(got) != 0 {
			t.Errorf("the refused restore left the accounts %v", got)
		}
		if _, err := restoreFile(t, path, dst.restoreOptions(true)); err != nil {
			t.Fatal(err)
		}
		if got := backuptest.Files(t, dst.store); len(got) != 1 {
			t.Errorf("the replaced store holds %v, want the file that it held", got)
		}
	})
	t.Run("claimed", func(t *testing.T) {
		t.Parallel()
		dst := newInstance(t, dbtest.Empty(t))
		dst.put(t, asset.OwnerKey, "1234/5678 token\n")
		_, err := restoreFile(t, path, dst.restoreOptions(false))
		var ne *NotEmptyError
		if !errors.As(err, &ne) || ne.Owner != "1234/5678" || ne.Files {
			t.Fatalf("the restore returned %v, want a NotEmptyError of a store that another database claims", err)
		}
		if _, err := restoreFile(t, path, dst.restoreOptions(true)); err != nil {
			t.Fatal(err)
		}
	})
	// Another program's database, one of a program that applies its
	// migrations with goose too, which has goose's table of them, and one
	// whose tables are in a schema of their own, with a column of a type that
	// an extension made in the public schema, whose drop would drop it.
	for name, tables := range map[string]struct {
		sql, check   string
		n, elsewhere int64
	}{
		"another program's database": {"CREATE TABLE invoice (id int); INSERT INTO invoice VALUES (1)",
			"SELECT count(*) FROM invoice", 1, 0},
		"another program's database migrated by goose": {`CREATE TABLE invoice (id int);
			INSERT INTO invoice VALUES (1);
			CREATE TABLE goose_db_version (id serial PRIMARY KEY, version_id bigint NOT NULL,
				is_applied boolean NOT NULL, tstamp timestamp DEFAULT now());
			INSERT INTO goose_db_version (version_id, is_applied) VALUES (0, true), (1, true)`,
			"SELECT count(*) FROM invoice", 2, 0},
		"another program's database in a schema of its own": {`CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;
			CREATE SCHEMA billing;
			CREATE TABLE billing.invoice (id int, email public.citext);
			INSERT INTO billing.invoice VALUES (1, 'jo@example.com')`,
			"SELECT count(*) FROM billing.invoice WHERE email = 'JO@example.com'", 0, 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dst := newInstance(t, dbtest.Empty(t))
			if _, err := dbtest.Connect(t, dst.d.AdminURL).Exec(context.Background(), tables.sql); err != nil {
				t.Fatal(err)
			}
			_, err := restoreFile(t, path, dst.restoreOptions(false))
			var ne *NotEmptyError
			if !errors.As(err, &ne) || ne.Tables != tables.n || ne.Elsewhere != tables.elsewhere ||
				errors.As(err, new(*database.SchemaDroppedError)) {
				t.Fatalf("the restore returned %v, want a NotEmptyError of %d tables of another program's in the "+
					"public schema, and %d in another", err, tables.n, tables.elsewhere)
			}
			var n int
			if err := dbtest.Connect(t, dst.d.AdminURL).QueryRow(context.Background(),
				tables.check).Scan(&n); err != nil || n != 1 {
				t.Fatalf("the refused restore changed the other program's table: %d rows, %v", n, err)
			}
			if _, err := restoreFile(t, path, dst.restoreOptions(true)); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func accountsOf(t *testing.T, d *dbtest.Database) []string {
	t.Helper()
	rows, err := dbtest.Connect(t, d.AdminURL).Query(context.Background(),
		`SELECT email::text FROM "user" ORDER BY email`)
	if err != nil {
		t.Fatal(err)
	}
	got, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	return got
}

// TestRestoreRefusesRunningServer checks that a restore refuses a database
// that a session of the server's login is connected to.
func TestRestoreRefusesRunningServer(t *testing.T) {
	t.Parallel()
	src := newInstance(t, dbtest.New(t))
	path, _ := backupOf(t, src)
	dst := newInstance(t, dbtest.New(t))
	_ = dbtest.Connect(t, dst.d.AppURL)
	_, err := restoreFile(t, path, dst.restoreOptions(true))
	var re *ServerRunningError
	if !errors.As(err, &re) || re.Sessions != 1 {
		t.Fatalf("the restore returned %v, want a ServerRunningError of one session", err)
	}
}

// rewrite returns a copy of the archive at path whose members edit changes,
// by name, and whose manifest it changes with editManifest, if set.
func rewrite(t *testing.T, path string, edit func(name string, data []byte) []byte,
	editManifest func(m *Manifest)) string {
	t.Helper()
	zr, err := zip.OpenReader(path)
	if err != nil {
		t.Fatal(err)
	}
	defer zr.Close()
	out := filepath.Join(t.TempDir(), "edited.backup")
	f, err := os.Create(out)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	zw := zip.NewWriter(f)
	for _, m := range zr.File {
		rc, err := m.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			t.Fatal(err)
		}
		if m.Name == ManifestName && editManifest != nil {
			var man Manifest
			if err := json.Unmarshal(data, &man); err != nil {
				t.Fatal(err)
			}
			editManifest(&man)
			if data, err = json.Marshal(man); err != nil {
				t.Fatal(err)
			}
		} else if edit != nil {
			data = edit(m.Name, data)
			if data == nil {
				continue
			}
		}
		w, err := zw.Create(m.Name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(data); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return out
}

// TestRestoreRefusesBrokenArchive checks that a restore refuses an archive
// that is not whole, that holds what its manifest does not name, or that a
// newer version took, before it changes anything.
func TestRestoreRefusesBrokenArchive(t *testing.T) {
	t.Parallel()
	src := newInstance(t, dbtest.New(t))
	src.addAccount(t, "jo@example.com")
	src.put(t, "0193e5a4-0000-7000-8000-000000000001/aa.png", "an image")
	path, _ := backupOf(t, src)
	tests := []struct {
		name         string
		edit         func(name string, data []byte) []byte
		editManifest func(m *Manifest)
		newer        bool
	}{
		{name: "changed file", edit: func(name string, data []byte) []byte {
			if strings.HasPrefix(name, filePrefix) {
				return []byte("another image")
			}
			return data
		}},
		{name: "missing table", edit: func(name string, data []byte) []byte {
			if name == tableMember("user") {
				return nil
			}
			return data
		}},
		{name: "extra member", editManifest: func(m *Manifest) {
			m.Files = m.Files[:0]
		}},
		{name: "newer migration", editManifest: func(m *Manifest) { m.Migration += 1000 }, newer: true},
		{name: "other format", editManifest: func(m *Manifest) { m.FormatVersion = 2 }},
		{name: "owner key", editManifest: func(m *Manifest) {
			m.Files = append(m.Files, File{Key: asset.OwnerKey})
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			edited := rewrite(t, path, tt.edit, tt.editManifest)
			dst := newInstance(t, dbtest.New(t))
			dst.addAccount(t, "kim@example.com")
			_, err := restoreFile(t, edited, dst.restoreOptions(true))
			var ie *InvalidError
			var ne *NewerError
			if tt.newer && !errors.As(err, &ne) || !tt.newer && !errors.As(err, &ie) {
				t.Fatalf("the restore returned %v", err)
			}
			if got := accountsOf(t, dst.d); !slices.Equal(got, []string{"kim@example.com"}) {
				t.Errorf("the refused restore left the accounts %v", got)
			}
		})
	}
}

// TestRestoreChecksForeignKeys checks that a restore refuses rows that refer
// to rows that the archive does not hold, as the rows of an archive that
// were not read in one snapshot would.
func TestRestoreChecksForeignKeys(t *testing.T) {
	t.Parallel()
	src := newInstance(t, dbtest.New(t))
	src.addAccount(t, "jo@example.com")
	ctx := context.Background()
	conn := dbtest.Connect(t, src.d.AdminURL)
	// An email token of the account, whose account the edited archive
	// leaves out.
	if _, err := conn.Exec(ctx, `INSERT INTO email_token (id, user_id, kind, token_hash, expires_at)
		SELECT gen_random_uuid(), id, 'password_reset', sha256('x'), now() + interval '1 hour' FROM "user"`); err != nil {
		t.Fatal(err)
	}
	path, _ := backupOf(t, src)
	edited := rewrite(t, path, func(name string, data []byte) []byte {
		if name == tableMember("user") {
			return []byte{}
		}
		return data
	}, func(man *Manifest) {
		for i := range man.Tables {
			if man.Tables[i].Name == "user" {
				s := newSummer()
				man.Tables[i].Rows, man.Tables[i].Bytes, man.Tables[i].SHA256 = 0, 0, s.sum()
			}
		}
	})
	dst := newInstance(t, dbtest.Empty(t))
	_, err := restoreFile(t, edited, dst.restoreOptions(false))
	var ie *InvalidError
	if !errors.As(err, &ie) || !strings.Contains(err.Error(), "email_token.") {
		t.Fatalf("the restore returned %v, want the email tokens' foreign key named", err)
	}
	if !errors.As(err, new(*database.SchemaDroppedError)) {
		t.Errorf("the restore does not say that it dropped the schema before it checked the rows: %v", err)
	}
	if got := accountsOf(t, dst.d); len(got) != 0 {
		t.Errorf("the refused restore left the accounts %v", got)
	}
}

// TestRestoreReplacesNewerSchema checks that a restore with --replace
// replaces a database that has applied a migration that this version does
// not have, as one that a newer version migrated before an upgrade was
// rolled back, which the restore drops with the rest.
func TestRestoreReplacesNewerSchema(t *testing.T) {
	t.Parallel()
	src := newInstance(t, dbtest.New(t))
	src.addAccount(t, "jo@example.com")
	path, _ := backupOf(t, src)
	dst := newInstance(t, dbtest.New(t))
	conn := dbtest.Connect(t, dst.d.AdminURL)
	if _, err := conn.Exec(context.Background(), `CREATE TABLE newer (id int);
		INSERT INTO goose_db_version (version_id, is_applied) VALUES (99999, true)`); err != nil {
		t.Fatal(err)
	}
	conn.Close(context.Background())
	if _, err := restoreFile(t, path, dst.restoreOptions(true)); err != nil {
		t.Fatal(err)
	}
	if got := accountsOf(t, dst.d); !slices.Equal(got, []string{"jo@example.com"}) {
		t.Errorf("the restored accounts are %v", got)
	}
	if p, err := pendingOf(t, dst.d); err != nil || len(p) > 0 {
		t.Errorf("the restored database has the pending migrations %v, %v", p, err)
	}
	var newer bool
	if err := dbtest.Connect(t, dst.d.AdminURL).QueryRow(context.Background(),
		"SELECT to_regclass('public.newer') IS NOT NULL").Scan(&newer); err != nil || newer {
		t.Errorf("the newer version's table is still there: %v %v", newer, err)
	}
}

// migrateTo applies the migrations of this version to the database d, which
// has none, up to the version.
func migrateTo(t *testing.T, d *dbtest.Database, version int64) {
	t.Helper()
	db := stdlib.OpenDB(*d.AdminURL.PoolConfig().ConnConfig)
	defer db.Close()
	p, err := goose.NewProvider(goose.DialectPostgres, db, database.Migrations(),
		goose.WithDisableGlobalRegistry(true))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.UpTo(context.Background(), version); err != nil {
		t.Fatal(err)
	}
}

// TestRestoreOlderArchive checks that an archive of a database that had not
// applied this version's last migration, as one that this version backed up
// before its server migrated the database, restores, with the migrations
// after the archive's, and the backup's time recorded in the column that the
// last one added.
func TestRestoreOlderArchive(t *testing.T) {
	t.Parallel()
	names, err := fs.Glob(database.Migrations(), "*.sql")
	if err != nil {
		t.Fatal(err)
	}
	slices.Sort(names)
	older, err := goose.NumericComponent(names[len(names)-2])
	if err != nil {
		t.Fatal(err)
	}
	src := newInstance(t, dbtest.Empty(t))
	migrateTo(t, src.d, older)
	path, m := backupOf(t, src)
	if m.Migration != older {
		t.Fatalf("the archive is of migration %d, want %d", m.Migration, older)
	}
	dst := newInstance(t, dbtest.Empty(t))
	res, err := restoreFile(t, path, dst.restoreOptions(false))
	if err != nil {
		t.Fatal(err)
	}
	if res.FinishError != nil || len(res.Applied) != 1 {
		t.Errorf("the restore is %+v, want the last migration applied after the archive's", res)
	}
	if p, err := pendingOf(t, dst.d); err != nil || len(p) > 0 {
		t.Errorf("the restored database has the pending migrations %v, %v", p, err)
	}
	var last time.Time
	if err := dbtest.Connect(t, dst.d.AdminURL).QueryRow(context.Background(),
		"SELECT last_backup_at FROM instance").Scan(&last); err != nil || !last.Equal(m.TakenAt) {
		t.Errorf("the last backup is recorded as %v, want %v (%v)", last, m.TakenAt, err)
	}
}

// TestRestoreFailsAfterLoading checks that a restore that fails once it has
// loaded the backup, as when the maintenance login reaches another database,
// says that the backup is restored, and what finishes it, rather than that
// the database holds no data, which it does, and records the backup's time
// all the same, which what finishes it does not.
func TestRestoreFailsAfterLoading(t *testing.T) {
	t.Parallel()
	src := newInstance(t, dbtest.New(t))
	src.addAccount(t, "jo@example.com")
	path, m := backupOf(t, src)
	dst := newInstance(t, dbtest.Empty(t))
	opts := dst.restoreOptions(false)
	opts.Maintenance = dbtest.Empty(t).URL(t, dst.d.FreshLogin(t), "maintenance-password")
	res, err := restoreFile(t, path, opts)
	if err == nil || errors.As(err, new(*database.SchemaDroppedError)) || !strings.Contains(err.Error(), "are restored") ||
		!strings.Contains(err.Error(), "storycreep migrate") {
		t.Fatalf("the restore returned %v, want an error that says that the backup is restored", err)
	}
	if res == nil || !res.Loaded || res.FinishError != nil {
		t.Errorf("the restore is %+v, want it loaded and finished", res)
	}
	if got := accountsOf(t, dst.d); !slices.Equal(got, []string{"jo@example.com"}) {
		t.Errorf("the restored accounts are %v", got)
	}
	var last time.Time
	if err := dbtest.Connect(t, dst.d.AdminURL).QueryRow(context.Background(),
		"SELECT last_backup_at FROM instance").Scan(&last); err != nil || !last.Equal(m.TakenAt) {
		t.Errorf("the last backup is recorded as %v, want %v (%v)", last, m.TakenAt, err)
	}
}

// writeJunk writes, below dir, the local driver's directory, what a NAS's
// indexer or a file system adds to it, which no key of a blob may name, and
// makes lost+found, as at the root of a file system, unreadable, where the
// system lets it.
func writeJunk(t *testing.T, dir string) {
	t.Helper()
	for _, name := range []string{"0193e5a4-0000-7000-8000-000000000001/@eaDir/aa.png@SynoEAStream",
		"0193e5a4-0000-7000-8000-000000000001/aa.png@SynoResource", "lost+found/#12"} {
		p := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("junk"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	lostFound := filepath.Join(dir, "lost+found")
	if err := os.Chmod(lostFound, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(lostFound, 0o700) })
}

// TestStoreJunk checks that a backup and a restore pass over what a NAS's
// indexer or a file system adds to the local driver's directory, which no key
// of a blob may name: the backup leaves it out, and the restore counts no
// such file as one of the store's.
func TestStoreJunk(t *testing.T) {
	t.Parallel()
	src := newInstance(t, dbtest.New(t))
	src.put(t, "0193e5a4-0000-7000-8000-000000000001/aa.png", "an image")
	writeJunk(t, src.dir)
	path, m := backupOf(t, src)
	if len(m.Files) != 1 || m.Files[0].Key != "0193e5a4-0000-7000-8000-000000000001/aa.png" {
		t.Fatalf("the archive's files are %+v, want the image alone", m.Files)
	}
	dst := newInstance(t, dbtest.Empty(t))
	writeJunk(t, dst.dir)
	if _, err := restoreFile(t, path, dst.restoreOptions(false)); err != nil {
		t.Fatal(err)
	}
	if got, want := backuptest.Files(t, dst.store), backuptest.Files(t, src.store); !maps.Equal(got, want) {
		t.Errorf("the restored files are %v, want %v", got, want)
	}
}

// cappedWriter fails once more than n bytes were written to w.
type cappedWriter struct {
	w io.Writer
	n int64
}

func (c *cappedWriter) Write(p []byte) (int, error) {
	if c.n -= int64(len(p)); c.n < 0 {
		return 0, errors.New("the archive grew past its cap")
	}
	return c.w.Write(p)
}

// TestBackupIntoStore checks that a backup whose archive is written into the
// local driver's directory, as --output can name it, fails once it finds the
// archive there, rather than copy the archive into itself until the disk is
// full.
func TestBackupIntoStore(t *testing.T) {
	t.Parallel()
	src := newInstance(t, dbtest.New(t))
	src.put(t, "0193e5a4-0000-7000-8000-000000000001/aa.png", "an image")
	f, err := os.Create(filepath.Join(src.dir, "storycreep.backup"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	_, err = Backup(context.Background(), &cappedWriter{w: f, n: 256 << 20}, src.options())
	if err == nil || !strings.Contains(err.Error(), "storycreep.backup of the assets' store grew") {
		t.Fatalf("the backup returned %v, want an error that its archive grew while it copied it", err)
	}
}

// TestExtensionMembers checks that a backup leaves out the tables and the
// sequences that an extension made in the public schema, as PostGIS makes
// spatial_ref_sys, which the migrations do not make, so that its archive
// restores, and that a restore takes a database whose public schema holds
// such a table alone for an empty one.
func TestExtensionMembers(t *testing.T) {
	t.Parallel()
	src := newInstance(t, dbtest.New(t))
	// citext, which a migration creates in the public schema, stands for an
	// extension that makes a table there.
	if _, err := dbtest.Connect(t, src.d.AdminURL).Exec(context.Background(), `
		CREATE TABLE spatial_ref_sys (srid serial PRIMARY KEY);
		INSERT INTO spatial_ref_sys DEFAULT VALUES;
		ALTER EXTENSION citext ADD TABLE spatial_ref_sys;
		ALTER EXTENSION citext ADD SEQUENCE spatial_ref_sys_srid_seq`); err != nil {
		t.Fatal(err)
	}
	path, m := backupOf(t, src)
	for _, tb := range m.Tables {
		if tb.Name == "spatial_ref_sys" {
			t.Errorf("the archive holds the extension's table %s", tb.Name)
		}
	}
	for _, s := range m.Sequences {
		if s.Name == "spatial_ref_sys_srid_seq" {
			t.Errorf("the archive holds the extension's sequence %s", s.Name)
		}
	}
	// A new database whose template has the extension, which the restore
	// takes for an empty one, not for another program's.
	dst := newInstance(t, dbtest.Empty(t))
	if _, err := dbtest.Connect(t, dst.d.AdminURL).Exec(context.Background(), `
		CREATE EXTENSION citext;
		CREATE TABLE spatial_ref_sys (srid int PRIMARY KEY);
		ALTER EXTENSION citext ADD TABLE spatial_ref_sys`); err != nil {
		t.Fatal(err)
	}
	if _, err := restoreFile(t, path, dst.restoreOptions(false)); err != nil {
		t.Fatal(err)
	}
}

// TestHandMadeTable checks that a table and a sequence that an operator made
// by hand in the public schema, and a column that one added by hand to a
// table of the server's, which the backup reads with the rest, are left out
// of the restore, which names them, rather than make the archive one that no
// restore takes.
func TestHandMadeTable(t *testing.T) {
	t.Parallel()
	src := newInstance(t, dbtest.New(t))
	src.addAccount(t, "jo@example.com")
	// The note's tab, newline, and backslash are escapes in COPY's text,
	// which the restore must not take for the row's separators.
	if _, err := dbtest.Connect(t, src.d.AdminURL).Exec(context.Background(), `
		CREATE TABLE operator_notes (id serial PRIMARY KEY, note text);
		INSERT INTO operator_notes (note) VALUES ('checked the disks');
		ALTER TABLE "user" ADD COLUMN operator_note text;
		UPDATE "user" SET operator_note = E'a\tb\nc\\d'`); err != nil {
		t.Fatal(err)
	}
	path, m := backupOf(t, src)
	dst := newInstance(t, dbtest.Empty(t))
	res, err := restoreFile(t, path, dst.restoreOptions(false))
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"operator_notes", "user.operator_note", "operator_notes_id_seq"}; !slices.Equal(res.Skipped,
		want) {
		t.Errorf("the restore skipped %v, want %v", res.Skipped, want)
	}
	if res.Tables != len(m.Tables)-1 || res.Rows != m.Rows()-1 {
		t.Errorf("the restore loaded %d tables of %d rows, want %d of %d", res.Tables, res.Rows, len(m.Tables)-1,
			m.Rows()-1)
	}
	if got := accountsOf(t, dst.d); !slices.Equal(got, []string{"jo@example.com"}) {
		t.Errorf("the restored accounts are %v", got)
	}
	var table, column bool
	if err := dbtest.Connect(t, dst.d.AdminURL).QueryRow(context.Background(),
		`SELECT to_regclass('public.operator_notes') IS NOT NULL, EXISTS (SELECT FROM pg_attribute
			WHERE attrelid = 'public.user'::regclass AND attname = 'operator_note')`).Scan(&table, &column); err != nil ||
		table || column {
		t.Errorf("the restored database has the hand-made table: %t, or column: %t (%v)", table, column, err)
	}
}

// TestFieldFilter checks that the restore leaves the values of a column out of
// the rows of COPY's text format, wherever the column is, and keeps the
// escapes of a value whole.
func TestFieldFilter(t *testing.T) {
	t.Parallel()
	rows := "1\ta\\tb\tx\n2\t\\N\ty\\n\\\\\n3\t\t\n"
	for _, c := range []struct {
		keep []bool
		want string
	}{
		{[]bool{false, true, true}, "a\\tb\tx\n\\N\ty\\n\\\\\n\t\n"},
		{[]bool{true, false, true}, "1\tx\n2\ty\\n\\\\\n3\t\n"},
		{[]bool{true, true, false}, "1\ta\\tb\n2\t\\N\n3\t\n"},
	} {
		got, err := io.ReadAll(&fieldFilter{r: bufio.NewReaderSize(strings.NewReader(rows), 16), keep: c.keep})
		if err != nil || string(got) != c.want {
			t.Errorf("keeping %v, the rows are %q, %v, want %q", c.keep, got, err, c.want)
		}
	}
}

// TestBackupRefusesUnarchivableTable checks that a backup fails, naming the
// table, for a table that an operator made by hand in the public schema that
// no archive may hold, or that COPY does not read, rather than write an
// archive that no restore takes.
func TestBackupRefusesUnarchivableTable(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	src := newInstance(t, dbtest.New(t))
	admin := dbtest.Connect(t, src.d.AdminURL)
	for _, c := range []struct{ name, create string }{
		{"notes/2026", `CREATE TABLE "notes/2026" (note text)`},
		{`notes\2026`, `CREATE TABLE "notes\2026" (note text)`},
		{"no_columns", `CREATE TABLE no_columns ()`},
		{"parted", `CREATE TABLE parted (id int) PARTITION BY RANGE (id)`},
	} {
		if _, err := admin.Exec(ctx, c.create); err != nil {
			t.Fatal(err)
		}
		_, err := Backup(ctx, io.Discard, src.options())
		if err == nil || !strings.Contains(err.Error(), strconv.Quote(c.name)) {
			t.Errorf("the backup of a database with the table %q returned %v, want an error that names it", c.name,
				err)
		}
		if _, err := admin.Exec(ctx, "DROP TABLE "+pgx.Identifier{c.name}.Sanitize()); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := Backup(ctx, io.Discard, src.options()); err != nil {
		t.Errorf("the backup failed once the tables were dropped: %v", err)
	}
}

// TestBackupHoldsOffDeletions checks that no blob is deleted while a backup
// holds its lock, which it takes before its snapshot and keeps until it has
// copied the files, and that a deletion that has begun keeps a backup
// waiting until it ends.
//
// Verifies: FR-DATA-05/AC3
func TestBackupHoldsOffDeletions(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	src := newInstance(t, dbtest.New(t))
	src.put(t, "0193e5a4-0000-7000-8000-000000000001/aa.png", "an image")
	db, err := database.Open(ctx, src.d.AppURL)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	conn, err := connect(ctx, src.d.AdminURL)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	locks, err := database.LockForBackup(ctx, conn, nil)
	if err != nil {
		t.Fatal(err)
	}
	err = asset.DeleteBlob(ctx, db, src.store, "0193e5a4-0000-7000-8000-000000000001/aa.png")
	if !errors.Is(err, database.ErrBackupRunning) {
		t.Fatalf("a deletion during a backup returned %v", err)
	}
	if _, err := src.store.Stat(ctx, "0193e5a4-0000-7000-8000-000000000001/aa.png"); err != nil {
		t.Fatalf("the blob is gone: %v", err)
	}
	if err := locks.Release(ctx); err != nil {
		t.Fatal(err)
	}

	// A deletion that has begun holds the lock, shared, which the next
	// backup waits for.
	tx, err := db.Pool().Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if err := database.HoldOffBackup(ctx, tx); err != nil {
		t.Fatal(err)
	}
	waited := make(chan string, 2)
	done := make(chan error, 1)
	go func() {
		l, err := database.LockForBackup(ctx, conn, func(what string) { waited <- what })
		if err == nil {
			err = l.Release(ctx)
		}
		done <- err
	}()
	if what := <-waited; !strings.Contains(what, "deletions") {
		t.Errorf("the backup says that it waits for %q", what)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if err := asset.DeleteBlob(ctx, db, src.store, "0193e5a4-0000-7000-8000-000000000001/aa.png"); err != nil {
		t.Fatalf("a deletion after the backup returned %v", err)
	}
}

// TestReferencedKeys checks that the backup's list of the files that rows
// refer to reads every column that holds a key of the assets' store, but the
// chunks of an upload, which may name a file not stored yet.
func TestReferencedKeys(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	rows, err := dbtest.Connect(t, d.AdminURL).Query(context.Background(), `SELECT c.relname || '.' || a.attname
		FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
			AND (a.attname LIKE '%storage_key' OR a.attname LIKE '%thumbnail_key')`)
	if err != nil {
		t.Fatal(err)
	}
	columns, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	leftOut := map[string]bool{"project_import_chunk.storage_key": true}
	query := strings.Join(strings.Fields(referencedKeysQuery), " ")
	for _, c := range columns {
		table, column, _ := strings.Cut(c, ".")
		if leftOut[c] {
			continue
		}
		if !strings.Contains(query, "SELECT "+column+" FROM "+table) {
			t.Errorf("the backup's list of the files that rows refer to does not read %s", c)
		}
	}
}

// TestManifestIsLast checks that the manifest is the archive's last member,
// as a backup writes it once it has copied every file, and that its members
// are those that it names.
func TestManifestIsLast(t *testing.T) {
	t.Parallel()
	src := newInstance(t, dbtest.New(t))
	src.put(t, "0193e5a4-0000-7000-8000-000000000001/aa.png", "an image")
	var buf bytes.Buffer
	m, err := Backup(context.Background(), &buf, src.options())
	if err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatal(err)
	}
	if n := len(zr.File); zr.File[n-1].Name != ManifestName || n != len(m.Tables)+len(m.Files)+1 {
		t.Errorf("the archive's members are %d, the last %s", n, zr.File[n-1].Name)
	}
	if _, err := openArchive(bytes.NewReader(buf.Bytes()), int64(buf.Len())); err != nil {
		t.Errorf("the archive does not pass its own checks: %v", err)
	}
}
