package backup

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/asset"
	"github.com/CyberCute-Studio/storycreep/server/internal/blob"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/version"
)

// applicationName is the application_name of the sessions of a backup and a
// restore, which pg_stat_activity shows.
const applicationName = "storycreep-backup"

// Options configure Backup and Restore.
type Options struct {
	// Admin is the admin login's URL, STORYCREEP_DATABASE_ADMIN_URL, a
	// superuser, which reads every row whatever row-level security says, and
	// which a restore builds the tables with.
	Admin config.DatabaseURL
	// AssetStorage is the configuration's STORYCREEP_ASSET_STORAGE, or nil,
	// and AssetDir the local driver's directory where neither it nor the
	// bucket that first-run setup chose names a store, config.DefaultAssetDir
	// unless set, as package asset finds the store (asset.Storage).
	AssetStorage *config.AssetStorage
	AssetDir     string
	// Waiting, if set, is called with what a backup or a restore waits for,
	// before it waits.
	Waiting func(what string)
}

// styleParams are the settings of a session that make the text that COPY
// writes and reads the same whatever the defaults of the database, the login,
// or the server, as pg_dump sets them: dates and times in ISO's style, which
// reads back alike whatever order of a date's fields DateStyle names,
// intervals in PostgreSQL's own, and floating-point numbers with every digit.
var styleParams = map[string]string{"DateStyle": "ISO", "IntervalStyle": "postgres", "extra_float_digits": "3"}

// errNoAdminURL is returned by connect when STORYCREEP_DATABASE_ADMIN_URL is
// not set.
var errNoAdminURL = errors.New("STORYCREEP_DATABASE_ADMIN_URL is not set; a backup and a restore connect as that " +
	"superuser login, which reads and writes every row")

// connect connects to the database as the admin login, with the session's
// timeouts off, and returns an error unless the login acts as a superuser.
func connect(ctx context.Context, admin config.DatabaseURL) (*pgx.Conn, error) {
	if !admin.IsSet() {
		return nil, errNoAdminURL
	}
	cc := admin.PoolConfig().ConnConfig
	cc.RuntimeParams["application_name"] = applicationName
	// Every table of the server's is in the public schema, which the
	// queries name; a search_path of the login's would not change them.
	cc.RuntimeParams["search_path"] = "public"
	for name, value := range styleParams {
		cc.RuntimeParams[name] = value
	}
	conn, err := pgx.ConnectConfig(ctx, cc)
	if err != nil {
		return nil, fmt.Errorf("connect to %s: %w", admin, err)
	}
	var super bool
	if err := conn.QueryRow(ctx, "SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user").
		Scan(&super); err != nil {
		conn.Close(context.WithoutCancel(ctx))
		return nil, fmt.Errorf("check the admin login: %w", err)
	}
	if !super {
		conn.Close(context.WithoutCancel(ctx))
		return nil, fmt.Errorf("the login of STORYCREEP_DATABASE_ADMIN_URL, %q, does not act as a superuser, which "+
			"a backup and a restore need to read and write every row", admin.User())
	}
	if err := database.TimeoutsOff(ctx, conn); err != nil {
		conn.Close(context.WithoutCancel(ctx))
		return nil, err
	}
	return conn, nil
}

// txDB runs the transactions of package asset in tx, whose login, a
// superuser, reads every row whatever the scope.
type txDB struct{ tx pgx.Tx }

func (d txDB) InTx(_ context.Context, _ database.Scope, fn func(tx pgx.Tx) error) error {
	return fn(d.tx)
}

// storeOf returns the store of the assets' blobs that the instance of the
// database that tx reads uses, as package asset finds it, whether or not
// first-run setup has completed, and a function that closes it.
func storeOf(ctx context.Context, tx pgx.Tx, opts Options) (blob.Store, func(), error) {
	storage := asset.NewStorage(txDB{tx}, asset.StorageOptions{Configured: opts.AssetStorage, Dir: opts.AssetDir})
	store, err := storage.Store(ctx)
	if err != nil {
		return nil, nil, fmt.Errorf("open the assets' store: %w", err)
	}
	return store, func() { _ = storage.Close() }, nil
}

// Backup writes an archive of the instance whose database opts.Admin names,
// and of its assets' store, to w, while the instance runs (PRD FR-DATA-05
// AC3), and returns its manifest. It takes, on a session of its own, the
// migration lock, shared, so that no migration changes the tables while it
// reads them, and BackupLock, which keeps every blob of the store from being
// deleted until it has copied them (database.LockForBackup), waiting for the
// migrations and the deletions that have begun. Then it reads every table,
// and the sequences, in one snapshot of the database, which locks no row and
// keeps no writer waiting, only a statement that would change a table's
// columns, which no server makes while it serves. Once it has read the
// database, it releases the migration lock, and copies every blob of the
// store, but its owner blob (asset.OwnerKey), which a restore writes anew,
// and says which blobs that a row of the snapshot refers to it did not find
// (Manifest.MissingFiles). Last, it releases BackupLock, and fails unless its
// session held the lock still, and writes the manifest.
//
// The archive holds what the instance holds, secrets among them: the hashes
// of passwords and tokens, the keys that the server keeps in its database,
// and the settings that first-run setup chose. Its caller records the
// backup's time once the archive is whole where it is kept (RecordTaken).
func Backup(ctx context.Context, w io.Writer, opts Options) (*Manifest, error) {
	conn, err := connect(ctx, opts.Admin)
	if err != nil {
		return nil, err
	}
	defer conn.Close(context.WithoutCancel(ctx))
	locks, err := database.LockForBackup(ctx, conn, opts.Waiting)
	if err != nil {
		return nil, err
	}
	defer func() { _ = locks.Release(context.WithoutCancel(ctx)) }()

	info := version.Get()
	m := &Manifest{Format: Format, FormatVersion: FormatVersion, Version: info.Version, Commit: info.Commit,
		Sequences: []Sequence{}, Files: []File{}, MissingFiles: []string{}}
	zw := zip.NewWriter(w)
	var referenced map[string]bool
	var store blob.Store
	var closeStore func()
	err = pgx.BeginTxFunc(ctx, conn, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly},
		func(tx pgx.Tx) error {
			// The transaction's snapshot is taken by its first statement.
			if err := tx.QueryRow(ctx, "SELECT now(), current_setting('server_version')").
				Scan(&m.TakenAt, &m.PostgreSQL); err != nil {
				return fmt.Errorf("read the database's time: %w", err)
			}
			m.TakenAt = m.TakenAt.UTC()
			var err error
			if m.Migration, err = migrationVersion(ctx, tx); err != nil {
				return err
			}
			if m.Migration == 0 {
				return errors.New("the database has no migrations applied, and so no instance to back up")
			}
			if m.Tables, err = tableColumns(ctx, tx); err != nil {
				return err
			}
			// As pg_dump does, so that no table is dropped or changed while
			// the backup reads it, as by an operator's hand.
			names := make([]string, len(m.Tables))
			for i, t := range m.Tables {
				names[i] = tableName(t.Name)
			}
			if _, err := tx.Exec(ctx, "LOCK TABLE "+strings.Join(names, ", ")+" IN ACCESS SHARE MODE"); err != nil {
				return fmt.Errorf("lock the tables: %w", err)
			}
			if m.Sequences, err = sequences(ctx, tx); err != nil {
				return err
			}
			for i := range m.Tables {
				if err := copyTable(ctx, conn, zw, &m.Tables[i], m.TakenAt); err != nil {
					return err
				}
			}
			if referenced, err = referencedKeys(ctx, tx); err != nil {
				return err
			}
			store, closeStore, err = storeOf(ctx, tx, opts)
			return err
		})
	if closeStore != nil {
		defer closeStore()
	}
	if err != nil {
		return nil, err
	}
	if err := locks.ReleaseMigrations(ctx); err != nil {
		return nil, err
	}
	copied := map[string]bool{}
	err = store.List(ctx, "", "", func(i blob.Info) error {
		// A file that no key may name, as one that a NAS's indexer adds to
		// the local driver's directory, is no blob, and the store would
		// refuse to open it.
		if i.Key == asset.OwnerKey || blob.CheckKey(i.Key) != nil {
			return nil
		}
		f, ok, err := copyFile(ctx, store, zw, i)
		if err != nil || !ok {
			return err
		}
		m.Files = append(m.Files, f)
		copied[f.Key] = true
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("copy the assets' files: %w", err)
	}
	for key := range referenced {
		if !copied[key] {
			m.MissingFiles = append(m.MissingFiles, key)
		}
	}
	slices.Sort(m.MissingFiles)
	// A session that ended meanwhile, as when the database server
	// restarted, released BackupLock with it, after which the server may
	// have deleted files of the snapshot's before they were copied: the
	// backup then fails rather than write an archive that may lack them.
	if err := locks.Release(ctx); err != nil {
		return nil, fmt.Errorf("the backup's session of the database may have ended while it copied the files, and "+
			"with it the lock that kept the server from deleting them: %w; take the backup again", err)
	}
	if err := writeManifest(zw, m); err != nil {
		return nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, fmt.Errorf("write the archive: %w", err)
	}
	return m, nil
}

// copyTable writes the rows of t to the archive's member of it, as COPY
// writes them in its text format, through conn, whose transaction's snapshot
// they are read in, and records their number, size, and hash in t.
func copyTable(ctx context.Context, conn *pgx.Conn, zw *zip.Writer, t *Table, modified time.Time) error {
	w, err := zw.CreateHeader(&zip.FileHeader{Name: tableMember(t.Name), Method: zip.Deflate, Modified: modified})
	if err != nil {
		return fmt.Errorf("write the archive: %w", err)
	}
	s := newSummer()
	tag, err := conn.PgConn().CopyTo(ctx, io.MultiWriter(w, s),
		fmt.Sprintf("COPY %s (%s) TO STDOUT", tableName(t.Name), columnList(t.Columns)))
	if err != nil {
		return fmt.Errorf("read the table %s: %w", t.Name, err)
	}
	t.Rows, t.Bytes, t.SHA256 = tag.RowsAffected(), s.n, s.sum()
	return nil
}

// copyFile writes the blob of i to the archive's member of it, as it is, and
// returns what the manifest says of it, or false if the store no longer has
// it, as a blob that no row refers to, which the backup does not keep from
// being deleted, may be gone since the listing. It fails for a file that
// grows past the size that the store gave as it opened it: a store writes
// each of its blobs whole, so that file is none of the server's, as the
// backup's own archive is, written into the local driver's directory, whose
// copy into itself would grow without end until the disk was full.
func copyFile(ctx context.Context, store blob.Store, zw *zip.Writer, i blob.Info) (File, bool, error) {
	r, info, err := store.Open(ctx, i.Key)
	switch {
	case errors.Is(err, blob.ErrNotFound):
		return File{}, false, nil
	case err != nil:
		return File{}, false, err
	}
	defer r.Close()
	w, err := zw.CreateHeader(&zip.FileHeader{Name: fileMember(i.Key), Method: zip.Store, Modified: info.Modified})
	if err != nil {
		return File{}, false, fmt.Errorf("write the archive: %w", err)
	}
	s := newSummer()
	// A size of 0 may be one that the store did not give.
	var src io.Reader = r
	if info.Size > 0 {
		src = io.LimitReader(r, info.Size+1)
	}
	if _, err := io.Copy(io.MultiWriter(w, s), src); err != nil {
		return File{}, false, fmt.Errorf("copy the file %s: %w", i.Key, err)
	}
	if info.Size > 0 && s.n > info.Size {
		return File{}, false, fmt.Errorf("the file %s of the assets' store grew while the backup copied it, as the "+
			"backup's own archive does where it is written into the store's directory: write the archive elsewhere",
			i.Key)
	}
	return File{Key: i.Key, Bytes: s.n, SHA256: s.sum()}, true, nil
}

// writeManifest writes the manifest, the archive's last member.
func writeManifest(zw *zip.Writer, m *Manifest) error {
	w, err := zw.CreateHeader(&zip.FileHeader{Name: ManifestName, Method: zip.Deflate, Modified: m.TakenAt})
	if err != nil {
		return fmt.Errorf("write the archive: %w", err)
	}
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	if err := enc.Encode(m); err != nil {
		return fmt.Errorf("write the archive's manifest: %w", err)
	}
	return nil
}

// RecordTaken records, in the database that admin names, that a backup of it
// was taken at takenAt, the time of its manifest, once the caller has its
// whole archive where it keeps it, for `storycreep doctor`, and for the
// warning of the instance admin screens' overview (PRD R13, FR-ADMIN-03).
func RecordTaken(ctx context.Context, admin config.DatabaseURL, takenAt time.Time) error {
	conn, err := connect(ctx, admin)
	if err != nil {
		return err
	}
	defer conn.Close(context.WithoutCancel(ctx))
	if err := queries.New(conn).SetLastBackup(ctx, pgtype.Timestamptz{Time: takenAt, Valid: true}); err != nil {
		return fmt.Errorf("record the backup's time: %w", err)
	}
	return nil
}
