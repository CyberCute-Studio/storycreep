// Package backuptest reads what an instance holds, every row of every table
// of its database and every blob of its assets' store, so that a test of a
// restore compares the restored instance with the one backed up (PRD
// FR-DATA-05 AC1).
package backuptest

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/asset"
	"github.com/CyberCute-Studio/storycreep/server/internal/blob"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
)

// restoredColumns are the columns of the instance's row that a restore sets
// anew: the claim of the store, which names the restored database, and the
// time of the last backup, which is the restored archive's.
var restoredColumns = []string{"asset_store_claim", "asset_store_claim_previous", "asset_store_conflict_at",
	"last_backup_at"}

// Tables returns every row of every table of the public schema of the
// database that admin, a superuser, names, as JSON, by table, sorted, but
// goose's version table, whose rows say when each migration was applied, and
// the columns of the instance's row that a restore sets anew.
func Tables(t testing.TB, admin config.DatabaseURL) map[string][]string {
	t.Helper()
	ctx := context.Background()
	conn, err := pgx.ConnectConfig(ctx, admin.PoolConfig().ConnConfig)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	rows, err := conn.Query(ctx, `SELECT c.relname::text FROM pg_catalog.pg_class c
		JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> 'goose_db_version'`)
	if err != nil {
		t.Fatal(err)
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	out := map[string][]string{}
	for _, name := range names {
		expr := "to_jsonb(r)"
		if name == "instance" {
			for _, c := range restoredColumns {
				expr += " - '" + c + "'"
			}
		}
		rows, err := conn.Query(ctx, "SELECT ("+expr+")::text FROM "+pgx.Identifier{"public", name}.Sanitize()+" r")
		if err != nil {
			t.Fatal(err)
		}
		got, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			t.Fatal(err)
		}
		slices.Sort(got)
		out[name] = got
	}
	return out
}

// Sequences returns the last value of each sequence of the public schema of
// the database that admin names, and whether nextval gave it out, as the
// sequence itself holds them, by its name.
func Sequences(t testing.TB, admin config.DatabaseURL) map[string]string {
	t.Helper()
	ctx := context.Background()
	conn, err := pgx.ConnectConfig(ctx, admin.PoolConfig().ConnConfig)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	rows, err := conn.Query(ctx, `SELECT c.relname::text FROM pg_catalog.pg_class c
		JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'S'`)
	if err != nil {
		t.Fatal(err)
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, name := range names {
		var v int64
		var called bool
		if err := conn.QueryRow(ctx, "SELECT last_value, is_called FROM "+pgx.Identifier{"public", name}.Sanitize()).
			Scan(&v, &called); err != nil {
			t.Fatal(err)
		}
		out[name] = fmt.Sprintf("%d, called %t", v, called)
	}
	return out
}

// Files returns the SHA-256 of every blob of store, by its key, but its
// owner blob, which names the database that claimed it, and the files that no
// key may name, which are no blobs.
func Files(t testing.TB, store blob.Store) map[string]string {
	t.Helper()
	ctx := context.Background()
	out := map[string]string{}
	err := store.List(ctx, "", "", func(i blob.Info) error {
		if i.Key == asset.OwnerKey || blob.CheckKey(i.Key) != nil {
			return nil
		}
		r, _, err := store.Open(ctx, i.Key)
		if err != nil {
			return err
		}
		defer r.Close()
		h := sha256.New()
		if _, err := io.Copy(h, r); err != nil {
			return err
		}
		out[i.Key] = hex.EncodeToString(h.Sum(nil))
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}
