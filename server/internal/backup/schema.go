package backup

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
)

// versionTable is goose's table of the applied migrations, which a backup
// leaves out: a restore's migrations fill it as they build the tables.
const versionTable = "goose_db_version"

// queryer runs queries, as a transaction or a connection does.
type queryer interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// notExtensionMember is a condition of a query of pg_class, aliased c, that
// holds for an object that no extension made: an extension that an operator
// created in the public schema, as PostGIS with its table spatial_ref_sys,
// makes its objects anew where it is created, and a restore drops it with the
// schema, so its tables and sequences are no data of the server's, which a
// backup would archive, and a restore leave out, as tables that the
// migrations do not make, and refuse, in a database that it restores into, as
// another program's (checkTarget).
const notExtensionMember = `NOT EXISTS (SELECT FROM pg_catalog.pg_depend d
	WHERE d.classid = 'pg_catalog.pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')`

// tableColumns returns the tables of the public schema, where the migrations
// create every table of the server's, but goose's and those of extensions
// (notExtensionMember), each with its columns but the generated ones, which
// COPY cannot load, and PostgreSQL computes, in the order of their names, and
// of the columns' positions. A partitioned table, which no migration creates,
// is refused, as COPY reads its rows from its partitions, and so is a table
// that an operator made by hand with a slash or a backslash in its name, or
// with no column but generated ones, which no archive may hold (checkManifest),
// so that the backup fails, and says why, rather than write an archive that
// no restore takes.
func tableColumns(ctx context.Context, q queryer) ([]Table, error) {
	rows, err := q.Query(ctx, `
		SELECT c.relname::text, c.relkind::text,
			array(SELECT a.attname::text FROM pg_catalog.pg_attribute a
				WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
				ORDER BY a.attnum)
		FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND c.relname <> $1
			AND `+notExtensionMember+`
		ORDER BY c.relname COLLATE "C"`, versionTable)
	if err != nil {
		return nil, fmt.Errorf("list the database's tables: %w", err)
	}
	var tables []Table
	for rows.Next() {
		var t Table
		var kind string
		if err := rows.Scan(&t.Name, &kind, &t.Columns); err != nil {
			return nil, fmt.Errorf("list the database's tables: %w", err)
		}
		var refused string
		switch {
		case kind != "r":
			refused = "is partitioned, which a backup does not read"
		case strings.ContainsAny(t.Name, `/\`):
			refused = "has a slash or a backslash in its name, which no table of an archive may have: rename it"
		case len(t.Columns) == 0:
			refused = "has no column but generated ones, which a backup does not read"
		}
		if refused != "" {
			rows.Close()
			return nil, fmt.Errorf("the table %q %s", t.Name, refused)
		}
		tables = append(tables, t)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list the database's tables: %w", err)
	}
	return tables, nil
}

// sequences returns the values of the sequences of the public schema, but
// those of extensions (notExtensionMember), in the order of their names, as
// each sequence itself holds them, which pg_dump reads too, and setval sets:
// its last value, and whether nextval gave that out, which it did not for one
// that gave none out yet, nor for one that ALTER SEQUENCE ... RESTART or
// setval set to give a value out next, whose last value pg_sequences shows
// as null. A sequence gives a value out outside the transaction that asks for
// it, so a value read after the snapshot of a backup is at least every one
// that a row of the snapshot holds.
func sequences(ctx context.Context, q queryer) ([]Sequence, error) {
	rows, err := q.Query(ctx, `
		SELECT c.relname::text
		FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public' AND c.relkind = 'S' AND `+notExtensionMember+`
		ORDER BY c.relname COLLATE "C"`)
	if err != nil {
		return nil, fmt.Errorf("read the database's sequences: %w", err)
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, fmt.Errorf("read the database's sequences: %w", err)
	}
	out := make([]Sequence, len(names))
	for i, name := range names {
		out[i].Name = name
		if err := q.QueryRow(ctx, "SELECT last_value, is_called FROM "+tableName(name)).Scan(&out[i].Value,
			&out[i].Called); err != nil {
			return nil, fmt.Errorf("read the sequence %s: %w", name, err)
		}
	}
	return out, nil
}

// columnList returns the quoted list of the columns, for COPY.
func columnList(columns []string) string {
	quoted := make([]string, len(columns))
	for i, c := range columns {
		quoted[i] = pgx.Identifier{c}.Sanitize()
	}
	return strings.Join(quoted, ", ")
}

// tableName returns the quoted name of the public schema's table.
func tableName(name string) string {
	return pgx.Identifier{"public", name}.Sanitize()
}

// foreignKey is a foreign key of a table of the public schema.
type foreignKey struct {
	name, table, refTable string
	columns, refColumns   []string
	// full is set for MATCH FULL, which refuses a key that is null in some
	// of its columns alone.
	full bool
}

// foreignKeys returns the foreign keys of the public schema's tables.
func foreignKeys(ctx context.Context, q queryer) ([]foreignKey, error) {
	rows, err := q.Query(ctx, `
		SELECT c.conname::text, t.relname::text, r.relname::text,
			array(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k (attnum, i)
				JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.i),
			array(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k (attnum, i)
				JOIN pg_catalog.pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum ORDER BY k.i),
			c.confmatchtype = 'f'
		FROM pg_catalog.pg_constraint c
		JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
		JOIN pg_catalog.pg_class r ON r.oid = c.confrelid
		JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
		JOIN pg_catalog.pg_namespace rn ON rn.oid = r.relnamespace
		WHERE c.contype = 'f' AND n.nspname = 'public' AND rn.nspname = 'public'
		ORDER BY t.relname COLLATE "C", c.conname COLLATE "C"`)
	if err != nil {
		return nil, fmt.Errorf("list the database's foreign keys: %w", err)
	}
	keys, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (foreignKey, error) {
		var k foreignKey
		err := r.Scan(&k.name, &k.table, &k.refTable, &k.columns, &k.refColumns, &k.full)
		return k, err
	})
	if err != nil {
		return nil, fmt.Errorf("list the database's foreign keys: %w", err)
	}
	return keys, nil
}

// violationQuery returns a query of whether a row of k's table has a key
// that no row of the table that it refers to has, as PostgreSQL's own check
// of the key reads it: a key that is null in a column refers to nothing,
// under MATCH SIMPLE, and under MATCH FULL unless it is null in some of its
// columns alone, which is a violation.
func (k foreignKey) violationQuery() string {
	var notNull, anyNull, allNull, match []string
	for i, c := range k.columns {
		col := "c." + pgx.Identifier{c}.Sanitize()
		notNull = append(notNull, col+" IS NOT NULL")
		anyNull = append(anyNull, col+" IS NULL")
		allNull = append(allNull, col+" IS NULL")
		match = append(match, "p."+pgx.Identifier{k.refColumns[i]}.Sanitize()+" = "+col)
	}
	missing := fmt.Sprintf("(%s AND NOT EXISTS (SELECT FROM %s p WHERE %s))", strings.Join(notNull, " AND "),
		tableName(k.refTable), strings.Join(match, " AND "))
	if k.full && len(k.columns) > 1 {
		missing += fmt.Sprintf(" OR ((%s) AND NOT (%s))", strings.Join(anyNull, " OR "), strings.Join(allNull, " AND "))
	}
	return fmt.Sprintf("SELECT EXISTS (SELECT FROM %s c WHERE %s)", tableName(k.table), missing)
}

// checkForeignKeys returns an error unless every row of the public schema's
// tables refers to rows that exist, as the restore loads the rows without
// the checks of their foreign keys, which would refuse rows that refer to
// rows of a table loaded later, so that an archive whose rows were not read
// in one snapshot, or were changed, is refused rather than restored broken.
func checkForeignKeys(ctx context.Context, q queryer) error {
	keys, err := foreignKeys(ctx, q)
	if err != nil {
		return err
	}
	var broken []string
	for _, k := range keys {
		var violated bool
		if err := q.QueryRow(ctx, k.violationQuery()).Scan(&violated); err != nil {
			return fmt.Errorf("check the foreign key %s of %s: %w", k.name, k.table, err)
		}
		if violated {
			broken = append(broken, k.table+"."+k.name)
		}
	}
	if len(broken) > 0 {
		slices.Sort(broken)
		return invalid("rows of it refer to rows that it does not hold, by the foreign keys %s",
			strings.Join(broken, ", "))
	}
	return nil
}

// referencedKeysQuery returns the keys of the blobs of the assets' store that
// a row refers to and that the store must have: the files and the thumbnails
// of the assets, and the archives of the exports that are ready, whose files
// were stored before their rows said so. A queued or building export's key,
// and an upload's chunk, may name a blob that is not stored yet, or no
// longer, and are left out. TestReferencedKeys holds it to every column that
// holds a key.
const referencedKeysQuery = `
	SELECT storage_key FROM asset
	UNION SELECT thumbnail_key FROM asset WHERE thumbnail_key IS NOT NULL
	UNION SELECT storage_key FROM authoring_export WHERE status = 'ready'
	UNION SELECT storage_key FROM workspace_export WHERE status = 'ready'
	UNION SELECT storage_key FROM personal_data_export WHERE status = 'ready'`

// referencedKeys returns the keys of the blobs that the database's rows
// refer to (referencedKeysQuery).
func referencedKeys(ctx context.Context, q queryer) (map[string]bool, error) {
	rows, err := q.Query(ctx, referencedKeysQuery)
	if err != nil {
		return nil, fmt.Errorf("read the files that the database refers to: %w", err)
	}
	keys, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, fmt.Errorf("read the files that the database refers to: %w", err)
	}
	out := make(map[string]bool, len(keys))
	for _, k := range keys {
		out[k] = true
	}
	return out, nil
}

// migrationVersion returns the migration that the database applied last, or
// 0 if it applied none.
func migrationVersion(ctx context.Context, q queryer) (int64, error) {
	var exists bool
	table := pgx.Identifier{"public", versionTable}.Sanitize()
	if err := q.QueryRow(ctx, "SELECT to_regclass($1) IS NOT NULL", table).Scan(&exists); err != nil {
		return 0, fmt.Errorf("read the applied migrations: %w", err)
	}
	if !exists {
		return 0, nil
	}
	var v int64
	// goose adds a row each time it applies a migration, as package database
	// reads them.
	if err := q.QueryRow(ctx, fmt.Sprintf(`
		SELECT coalesce(max(version_id), 0) FROM (
			SELECT DISTINCT ON (version_id) version_id, is_applied FROM %s ORDER BY version_id, id DESC
		) latest WHERE is_applied`, table)).Scan(&v); err != nil {
		return 0, fmt.Errorf("read the applied migrations: %w", err)
	}
	return v, nil
}
