package backup

import (
	"bufio"
	"bytes"
	"context"
	crand "crypto/rand"
	"errors"
	"fmt"
	"io"
	"maps"
	"mime"
	"path"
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
)

// RestoreOptions configure Restore.
type RestoreOptions struct {
	Options
	// App and Maintenance are the application login's URL, which Restore
	// needs, and the maintenance login's, or an unset URL for none,
	// STORYCREEP_DATABASE_URL and STORYCREEP_DATABASE_MAINTENANCE_URL, which
	// the migrations provision, as `storycreep migrate` does.
	App, Maintenance config.DatabaseURL
	// Replace lets the restore replace an instance that holds data already
	// (NotEmptyError).
	Replace bool
}

// Restored is what Restore did.
type Restored struct {
	// Manifest is the archive's manifest.
	Manifest *Manifest
	// Loaded is set once the restore has loaded the archive's rows and
	// written its files, which the database and the store then hold whatever
	// fails after.
	Loaded bool
	// Tables and Rows are how many tables the restore loaded, and how many
	// rows they hold: the archive's, but those of the tables that it left
	// out (Skipped).
	Tables int
	Rows   int64
	// Applied are the migrations that the restore applied after the
	// archive's, which the server has and the backup's database had not.
	Applied []database.AppliedMigration
	// ClaimError, if set, says why the restore could not write the store's
	// claim for the restored database, which it recorded nonetheless: the
	// orphan reconciliation deletes none of the store's blobs until it has
	// claimed the store, at its next run, or, if the store holds a claim from
	// within the week of another database, or of this one before it was
	// restored, about a week after that claim.
	ClaimError error
	// Skipped are the tables, the columns, as "table.column", and the
	// sequences of the archive that the migrations do not make, as one that an
	// operator made, or added to a table of the server's, by hand in the
	// database's public schema, which the backup read with the rest, and which
	// the restore leaves out (sameTables).
	Skipped []string
	// FinishError, if set, says what the restore could not do once it had
	// loaded the backup, and applied the migrations, or failed to: record the
	// backup's time as the last backup's, or analyze the tables, neither of
	// which the restored instance needs to run.
	FinishError error
}

// NotEmptyError is an instance that holds data already, which a restore
// refuses without RestoreOptions.Replace (PRD FR-DATA-05 AC2), and says what
// it found. A restore refuses a database before it changes anything, and a
// store once it has dropped the database's schema, which then held no
// account and no workspace, so its error is a *database.SchemaDroppedError.
type NotEmptyError struct {
	// Accounts and Workspaces are how many of each the database holds, and
	// Tables how many tables its public schema holds, but those of
	// extensions, of a database that lacks goose's table of the applied
	// migrations or the instance's table, which Storycreep's migrations make,
	// as another program's. Elsewhere is how many tables its other schemas
	// hold, but those of extensions and PostgreSQL's own, which the
	// migrations never make, as another program's, whose columns of a type
	// that an extension made in the public schema its drop drops too.
	Accounts, Workspaces, Tables, Elsewhere int64
	// Files is set if the store holds a blob, and Owner, if it is set, is
	// the identity of another database that claimed the store within the
	// week, with when.
	Files bool
	Owner string
	Since time.Time
}

func (e *NotEmptyError) Error() string {
	var found []string
	if e.Accounts > 0 || e.Workspaces > 0 {
		found = append(found, fmt.Sprintf("the database holds %d accounts and %d workspaces", e.Accounts, e.Workspaces))
	}
	if e.Tables > 0 {
		found = append(found, fmt.Sprintf("the database holds %d tables, but not both goose's table of the applied "+
			"migrations and the instance's, which Storycreep's migrations make, as the database of another program, "+
			"which STORYCREEP_DATABASE_ADMIN_URL may name by mistake, or one whose migrations stopped before they "+
			"made the instance's, as a restore that failed may leave", e.Tables))
	}
	if e.Elsewhere > 0 {
		found = append(found, fmt.Sprintf("the database holds %d tables outside its public schema, which Storycreep's "+
			"migrations do not make, as another program's, and the restore drops the public schema, and with it any "+
			"of their columns of a type that an extension made there", e.Elsewhere))
	}
	if e.Files {
		found = append(found, "the assets' store holds files")
	}
	if e.Owner != "" {
		found = append(found, fmt.Sprintf("another database, %q, claimed the assets' store at %s, as an instance "+
			"that runs on it does every hour", e.Owner, e.Since.UTC().Format(time.RFC3339)))
	}
	return "the instance is not empty: " + strings.Join(found, ", and ") + "; a restore replaces what is there with " +
		"the backup only with --replace, and the restored instance would delete the files of the store that its " +
		"database does not refer to, so never restore into the store of an instance that still runs"
}

// ServerRunningError is a database that sessions of the server's logins are
// connected to, which a restore refuses, as a server that runs would read
// and write it while it is replaced.
type ServerRunningError struct{ Sessions int64 }

func (e *ServerRunningError) Error() string {
	return fmt.Sprintf("%d sessions of the server's logins are connected to the database: stop every server of the "+
		"instance, as with 'docker compose stop app', and restore again", e.Sessions)
}

// Restore restores the archive of r, of size bytes, into the instance whose
// database opts.Admin names, and whose store the restored database names
// (PRD FR-DATA-05). It checks the archive whole first (openArchive), and then
// builds the database anew as package database's Migrate does for it
// (database.Rebuild), under the migration lock, so that a server that starts
// meanwhile waits for it:
//
//   - It refuses a database that a session of the server's logins is
//     connected to (ServerRunningError), and, unless opts.Replace, one that
//     holds an account or a workspace, as first-run setup completed by the
//     configuration makes one, or tables but not those of Storycreep's
//     migrations, nor an extension's, as another program's in the public
//     schema, or in another (NotEmptyError), before it changes anything.
//   - It drops the database's public schema, with every row of the server's,
//     builds the tables with the migrations up to the archive's, and loads the
//     archive's rows into them in one transaction, without the triggers and
//     the checks of the foreign keys, which would refuse a row that refers to
//     one loaded later, and then checks every foreign key itself, and sets the
//     sequences, but leaves out the archive's tables, columns, and sequences
//     that the migrations do not make, as an operator's by hand, and names
//     them (Restored.Skipped). An error from here on is a
//     *database.SchemaDroppedError.
//   - It finds the store as the restored instance will (asset.Storage): the
//     configuration's, or the bucket that the restored database names, or the
//     default directory; refuses one that holds a blob, or that another
//     database claimed within the week, unless opts.Replace (NotEmptyError),
//     which leaves the database built anew without the archive's rows, though
//     with its sequences' values, which PostgreSQL does not roll back; and
//     writes the archive's blobs to it.
//   - It records a new claim of the store, commits, and writes the store's
//     owner blob, which names the restored database, whose identity is not
//     the backed-up database's, or, restored over that database in place, as
//     after a failed upgrade, is its identity with a token that the archive's
//     rows do not hold, so that its orphan reconciliation deletes the blobs
//     that it does not refer to, which another claim of the store within the
//     week would keep it from for a week (asset.OwnerContent).
//   - It applies the migrations after the archive's, provisions the logins,
//     and checks them, as `storycreep migrate` does, which finishes a restore
//     that one of those steps failed, as its error says, then records the
//     archive's time as the last backup's, in a column that an archive of an
//     older version may not have, and analyzes the tables, whose statistics
//     PostgreSQL does not keep with their rows, which it does once it has
//     loaded the archive whatever failed after.
func Restore(ctx context.Context, r io.ReaderAt, size int64, opts RestoreOptions) (*Restored, error) {
	a, err := openArchive(r, size)
	if err != nil {
		return nil, err
	}
	res := &Restored{Manifest: a.manifest}
	waiting := func() {
		if opts.Waiting != nil {
			opts.Waiting("a server that applies migrations to the database, or a backup that reads it")
		}
	}
	migrated, err := database.Migrate(ctx, opts.Admin, opts.App, database.MigrateOptions{
		Maintenance: opts.Maintenance,
		Waiting:     waiting,
		Rebuild: &database.Rebuild{
			Version: a.manifest.Migration,
			Check: func(ctx context.Context, conn *pgx.Conn) error {
				return checkTarget(ctx, conn, opts)
			},
			Load: func(ctx context.Context, conn *pgx.Conn) error {
				err := load(ctx, conn, a, opts, res)
				res.Loaded = err == nil
				return err
			},
		},
	})
	for _, m := range migrated.Applied {
		if m.Version > a.manifest.Migration {
			res.Applied = append(res.Applied, m)
		}
	}
	switch {
	case err != nil && res.Loaded:
		// The rows are in all the same, so their backup's time is recorded,
		// and they are analyzed, as far as the database lets, which
		// `storycreep migrate` does not do.
		res.FinishError = finish(ctx, opts.Admin, a.manifest.TakenAt)
		return res, fmt.Errorf("the backup's rows and files are restored, but the restore could not finish: %w; once "+
			"that is fixed, run 'storycreep migrate', which applies the migrations that the backup's database lacked, "+
			"and provisions and checks the server's logins, as the restore would have", err)
	case err != nil:
		return res, err
	}
	res.FinishError = finish(ctx, opts.Admin, a.manifest.TakenAt)
	return res, nil
}

// finish records takenAt as the last backup's time in the restored database
// that admin names, and analyzes its tables.
func finish(ctx context.Context, admin config.DatabaseURL, takenAt time.Time) error {
	conn, err := connect(ctx, admin)
	if err != nil {
		return err
	}
	defer conn.Close(context.WithoutCancel(ctx))
	var errs []error
	if err := queries.New(conn).SetLastBackup(ctx, pgtype.Timestamptz{Time: takenAt, Valid: true}); err != nil {
		errs = append(errs, fmt.Errorf("record the backup's time as the last backup's: %w", err))
	}
	if _, err := conn.Exec(ctx, "ANALYZE"); err != nil {
		errs = append(errs, fmt.Errorf("analyze the restored tables: %w", err))
	}
	return errors.Join(errs...)
}

// checkTarget refuses the database that conn reaches unless no session of
// the server's logins is connected to it, and, unless opts.Replace, it holds
// no account and no workspace, and its public schema holds no table, but
// those of extensions (notExtensionMember), as a new database whose template
// has PostGIS does, or has goose's table of the applied migrations and the
// instance's table, as a database of Storycreep's does, whose migrations made
// its tables, and another program's that applies its own migrations with
// goose does not, and its other schemas hold no table, but those of
// extensions and PostgreSQL's own, as another program's may, whose columns
// of an extension's type the drop of the public schema would drop with the
// extension.
func checkTarget(ctx context.Context, conn *pgx.Conn, opts RestoreOptions) error {
	if err := database.TimeoutsOff(ctx, conn); err != nil {
		return err
	}
	var logins []string
	for _, u := range []config.DatabaseURL{opts.App, opts.Maintenance} {
		if u.IsSet() {
			logins = append(logins, u.User())
		}
	}
	var sessions int64
	if err := conn.QueryRow(ctx, `SELECT count(*) FROM pg_catalog.pg_stat_activity
		WHERE datname = current_database() AND pid <> pg_backend_pid() AND usename = ANY($1::text[])`, logins).
		Scan(&sessions); err != nil {
		return fmt.Errorf("read the sessions of the database: %w", err)
	}
	if sessions > 0 {
		return &ServerRunningError{Sessions: sessions}
	}
	if opts.Replace {
		return nil
	}
	var tables, elsewhere int64
	var migrated bool
	if err := conn.QueryRow(ctx, `SELECT count(*) FILTER (WHERE n.nspname = 'public'),
			count(*) FILTER (WHERE n.nspname <> 'public'),
			to_regclass($1) IS NOT NULL AND to_regclass('public.instance') IS NOT NULL
		FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\_%'
			AND c.relkind IN ('r', 'p') AND `+notExtensionMember,
		pgx.Identifier{"public", versionTable}.Sanitize()).Scan(&tables, &elsewhere, &migrated); err != nil {
		return fmt.Errorf("read whether the database holds data: %w", err)
	}
	if migrated {
		tables = 0
	}
	if tables > 0 || elsewhere > 0 {
		return &NotEmptyError{Tables: tables, Elsewhere: elsewhere}
	}
	var accounts, workspaces int64
	for _, c := range []struct {
		table string
		n     *int64
	}{{`public."user"`, &accounts}, {"public.workspace", &workspaces}} {
		var exists bool
		if err := conn.QueryRow(ctx, "SELECT to_regclass($1) IS NOT NULL", c.table).Scan(&exists); err != nil {
			return fmt.Errorf("read whether the database holds data: %w", err)
		}
		if !exists {
			continue
		}
		if err := conn.QueryRow(ctx, "SELECT count(*) FROM "+c.table).Scan(c.n); err != nil {
			return fmt.Errorf("read whether the database holds data: %w", err)
		}
	}
	if accounts > 0 || workspaces > 0 {
		return &NotEmptyError{Accounts: accounts, Workspaces: workspaces}
	}
	return nil
}

// load loads the archive a into the tables that the migrations up to its
// built, on conn, as Restore says, and its blobs into the store, and records
// what it did in res.
func load(ctx context.Context, conn *pgx.Conn, a *archive, opts RestoreOptions, res *Restored) error {
	m := a.manifest
	var store blob.Store
	var closeStore func()
	defer func() {
		if closeStore != nil {
			closeStore()
		}
	}()
	var identity, token string
	err := pgx.BeginFunc(ctx, conn, func(tx pgx.Tx) error {
		// Neither the triggers nor the checks of the foreign keys, which are
		// triggers too, run for the rows that the transaction loads: the
		// rows are as the server wrote them, which the triggers checked then,
		// and the foreign keys are checked once every row is in.
		if _, err := tx.Exec(ctx, "SET LOCAL session_replication_role = replica"); err != nil {
			return fmt.Errorf("prepare the database for the backup's rows: %w", err)
		}
		// The rows' text is read as the backup wrote it (styleParams).
		for name, value := range styleParams {
			if _, err := tx.Exec(ctx, "SELECT set_config($1, $2, true)", name, value); err != nil {
				return fmt.Errorf("prepare the database for the backup's rows: %w", err)
			}
		}
		tables, err := tableColumns(ctx, tx)
		if err != nil {
			return err
		}
		extra, extraColumns, err := sameTables(tables, m.Tables)
		if err != nil {
			return err
		}
		names := make([]string, len(tables))
		for i, t := range tables {
			names[i] = tableName(t.Name)
		}
		// The migrations add rows of their own, as the instance's, which the
		// backup's replace.
		if _, err := tx.Exec(ctx, "TRUNCATE "+strings.Join(names, ", ")); err != nil {
			return fmt.Errorf("empty the tables: %w", err)
		}
		skipped := slices.Clone(extra)
		for _, t := range m.Tables {
			if slices.Contains(extra, t.Name) {
				continue
			}
			if err := loadTable(ctx, conn, a, t, extraColumns[t.Name]); err != nil {
				return err
			}
			res.Tables++
			res.Rows += t.Rows
			for _, c := range extraColumns[t.Name] {
				skipped = append(skipped, t.Name+"."+c)
			}
		}
		extraSequences, err := setSequences(ctx, tx, m.Sequences)
		if err != nil {
			return err
		}
		res.Skipped = append(skipped, extraSequences...)
		if err := checkForeignKeys(ctx, tx); err != nil {
			return err
		}
		store, closeStore, err = storeOf(ctx, tx, opts.Options)
		if err != nil {
			return err
		}
		q := queries.New(tx)
		if identity, err = q.DatabaseIdentity(ctx); err != nil {
			return fmt.Errorf("read the database's identity: %w", err)
		}
		if err := checkStore(ctx, store, identity, opts.Replace); err != nil {
			return err
		}
		for _, f := range m.Files {
			if err := putFile(ctx, store, a, f); err != nil {
				return err
			}
		}
		token = crand.Text()
		if err := q.ClaimRestoredStore(ctx, token); err != nil {
			return fmt.Errorf("record the claim of the assets' store: %w", err)
		}
		return nil
	})
	if err != nil {
		return err
	}
	// The claim is written once its token is recorded, as the orphan
	// reconciliation writes its own; a write that fails leaves the store to
	// the reconciliation (Restored.ClaimError).
	if err := store.Put(ctx, asset.OwnerKey, asset.OwnerContent(identity, token), "text/plain"); err != nil {
		res.ClaimError = fmt.Errorf("write the claim of the assets' store: %w", err)
	}
	return nil
}

// sameTables returns an error unless the archive holds every table that the
// migrations up to its own built, with each of their columns, in the same
// order: the migrations never change, so it does, unless the archive was made
// by another program, or changed. It returns the archive's tables that the
// migrations do not make, as one that an operator made by hand in the public
// schema, and, by the name of each table that they make, the archive's
// columns of it that they do not, as one that an operator added to it by
// hand, which the backup read with the rest: the restore leaves them out, and
// says so, rather than refuse, once it has dropped the database's schema, an
// archive whose every table and column of the server's is whole, which no
// backup could tell from one that a restore takes.
func sameTables(built, archived []Table) ([]string, map[string][]string, error) {
	have := map[string]Table{}
	for _, t := range built {
		have[t.Name] = t
	}
	var extra []string
	extraColumns := map[string][]string{}
	for _, t := range archived {
		b, ok := have[t.Name]
		if !ok {
			extra = append(extra, t.Name)
			continue
		}
		delete(have, t.Name)
		var kept, more []string
		for _, c := range t.Columns {
			if slices.Contains(b.Columns, c) {
				kept = append(kept, c)
			} else {
				more = append(more, c)
			}
		}
		if !slices.Equal(b.Columns, kept) {
			return nil, nil, invalid("its table %q has the columns %s, and the migrations make %s", t.Name,
				strings.Join(t.Columns, ", "), strings.Join(b.Columns, ", "))
		}
		if len(more) > 0 {
			extraColumns[t.Name] = more
		}
	}
	for _, name := range slices.Sorted(maps.Keys(have)) {
		return nil, nil, invalid("it does not hold the table %q, which the migrations make", name)
	}
	return extra, extraColumns, nil
}

// loadTable loads the archive's rows of t, through conn, in its transaction,
// but the values of the columns skip, which it leaves out (fieldFilter).
func loadTable(ctx context.Context, conn *pgx.Conn, a *archive, t Table, skip []string) error {
	rc, err := a.open(tableMember(t.Name))
	if err != nil {
		return fmt.Errorf("read the archive's table %s: %w", t.Name, err)
	}
	defer rc.Close()
	var src io.Reader = rc
	columns := t.Columns
	if len(skip) > 0 {
		keep := make([]bool, len(t.Columns))
		columns = nil
		for i, c := range t.Columns {
			if keep[i] = !slices.Contains(skip, c); keep[i] {
				columns = append(columns, c)
			}
		}
		src = &fieldFilter{r: bufio.NewReader(rc), keep: keep}
	}
	tag, err := conn.PgConn().CopyFrom(ctx, src,
		fmt.Sprintf("COPY %s (%s) FROM STDIN", tableName(t.Name), columnList(columns)))
	if err != nil {
		return fmt.Errorf("load the table %s: %w", t.Name, err)
	}
	if tag.RowsAffected() != t.Rows {
		return invalid("its table %q holds %d rows, and its manifest says %d", t.Name, tag.RowsAffected(), t.Rows)
	}
	return nil
}

// fieldFilter reads the rows of COPY's text format from r without the values
// of the columns whose positions keep does not hold. COPY writes a tab
// between the values of a row and a newline after it, and writes a tab or a
// newline that a value holds as an escape, so the two split the rows and
// their values exactly. It holds one row at a time.
type fieldFilter struct {
	r    *bufio.Reader
	keep []bool
	// row is what is left of the row that was read last, filtered, and err
	// the error that ended the reading of r.
	row []byte
	err error
}

func (f *fieldFilter) Read(p []byte) (int, error) {
	for len(f.row) == 0 {
		if f.err != nil {
			return 0, f.err
		}
		var line []byte
		line, f.err = f.r.ReadBytes('\n')
		f.row = f.filter(line)
	}
	n := copy(p, f.row)
	f.row = f.row[n:]
	return n, nil
}

// filter returns the row line without the values that keep leaves out.
func (f *fieldFilter) filter(line []byte) []byte {
	if len(line) == 0 {
		return nil
	}
	body, newline := bytes.CutSuffix(line, []byte{'\n'})
	out := make([]byte, 0, len(line))
	kept := 0
	for i, value := range bytes.Split(body, []byte{'\t'}) {
		if i < len(f.keep) && !f.keep[i] {
			continue
		}
		if kept > 0 {
			out = append(out, '\t')
		}
		out = append(out, value...)
		kept++
	}
	if newline {
		out = append(out, '\n')
	}
	return out
}

// setSequences sets each sequence of the database to its value in the
// archive, which must hold every sequence that the migrations make, and
// returns the archive's sequences that they do not make, which it leaves out,
// as sameTables does the tables and the columns.
func setSequences(ctx context.Context, tx pgx.Tx, archived []Sequence) ([]string, error) {
	built, err := sequences(ctx, tx)
	if err != nil {
		return nil, err
	}
	have := map[string]bool{}
	for _, s := range built {
		have[s.Name] = true
	}
	var extra []string
	for _, s := range archived {
		if !have[s.Name] {
			extra = append(extra, s.Name)
			continue
		}
		delete(have, s.Name)
		if _, err := tx.Exec(ctx, "SELECT setval($1::regclass, $2, $3)", pgx.Identifier{"public", s.Name}.Sanitize(),
			s.Value, s.Called); err != nil {
			return nil, fmt.Errorf("set the sequence %s: %w", s.Name, err)
		}
	}
	for _, name := range slices.Sorted(maps.Keys(have)) {
		return nil, invalid("it does not hold the sequence %q, which the migrations make", name)
	}
	return extra, nil
}

// checkStore returns a NotEmptyError, unless replace is set, if the store
// holds a blob, or another database than the one whose identity is self
// claimed it within the week (asset.Owner.Fresh). A file that no key may
// name, as one that a NAS's indexer adds to the local driver's directory, is
// no blob.
func checkStore(ctx context.Context, store blob.Store, self string, replace bool) error {
	if replace {
		return nil
	}
	e := &NotEmptyError{}
	errFound := errors.New("found")
	err := store.List(ctx, "", "", func(i blob.Info) error {
		if i.Key == asset.OwnerKey || blob.CheckKey(i.Key) != nil {
			return nil
		}
		e.Files = true
		return errFound
	})
	if err != nil && !errors.Is(err, errFound) {
		return fmt.Errorf("list the assets' store: %w", err)
	}
	owner, err := asset.ReadOwner(ctx, store)
	if err != nil {
		return err
	}
	if owner.Fresh() && owner.Identity != self {
		e.Owner, e.Since = owner.Identity, owner.Written
	}
	if e.Files || e.Owner != "" {
		return e
	}
	return nil
}

// putFile writes the archive's blob f to the store, with the type of its
// key's extension, as the server stored it.
func putFile(ctx context.Context, store blob.Store, a *archive, f File) error {
	rc, err := a.open(fileMember(f.Key))
	if err != nil {
		return fmt.Errorf("read the archive's file %s: %w", f.Key, err)
	}
	defer rc.Close()
	contentType := mime.TypeByExtension(path.Ext(f.Key))
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	w, err := store.Create(ctx, f.Key, contentType)
	if err != nil {
		return fmt.Errorf("write the file %s to the assets' store: %w", f.Key, err)
	}
	defer func() { _ = w.Abort() }()
	if _, err := io.Copy(w, rc); err != nil {
		return fmt.Errorf("write the file %s to the assets' store: %w", f.Key, err)
	}
	if err := w.Commit(); err != nil {
		return fmt.Errorf("write the file %s to the assets' store: %w", f.Key, err)
	}
	return nil
}
