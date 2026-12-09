package maintenance

import (
	"context"
	"fmt"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// TestPurgeWorkspaceOutlastsTimeouts checks that the hard deletion of a
// workspace deletes it however long the deletion of its rows takes, whatever
// timeouts of a statement, of a wait for a lock, and of a transaction the
// database sets for the maintenance login, which would otherwise end the
// deletion of a large workspace on every run of the job.
//
// Verifies: FR-TEN-05/AC2
func TestPurgeWorkspaceOutlastsTimeouts(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.New(t)
	admin := d.Admin(t)
	var name string
	if err := admin.QueryRow(ctx, "SELECT current_database()").Scan(&name); err != nil {
		t.Fatal(err)
	}
	// The timeouts that the server has, as PostgreSQL 17 added
	// transaction_timeout, for the maintenance login in this database alone.
	rows, err := admin.Query(ctx, "SELECT name FROM pg_catalog.pg_settings WHERE name IN "+
		"('statement_timeout', 'lock_timeout', 'transaction_timeout') ORDER BY name")
	var timeouts []string
	if err == nil {
		timeouts, err = pgx.CollectRows(rows, pgx.RowTo[string])
	}
	if err != nil {
		t.Fatal(err)
	}
	for _, timeout := range timeouts {
		if _, err := admin.Exec(ctx, fmt.Sprintf("ALTER ROLE %s IN DATABASE %s SET %s = '1s'",
			pgx.Identifier{dbtest.MaintenanceLogin}.Sanitize(), pgx.Identifier{name}.Sanitize(), timeout)); err != nil {
			t.Fatal(err)
		}
	}
	// A due workspace, whose row's deletion takes longer than the timeouts.
	ws := ids.New()
	if _, err := admin.Exec(ctx, "INSERT INTO workspace (id, name, slug, plan_key, status, deleted_at, "+
		"hard_delete_after) VALUES ($1, 'Due', $2, 'unlimited', 'pending_deletion', now() - interval '31 days', "+
		"now() - interval '1 second')", ws, "due-"+ws.String()[24:]); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, `CREATE FUNCTION slow_deletion() RETURNS trigger LANGUAGE plpgsql
		AS $$ BEGIN PERFORM pg_sleep(1.5); RETURN OLD; END $$;
		CREATE TRIGGER slow_deletion BEFORE DELETE ON workspace FOR EACH ROW EXECUTE FUNCTION slow_deletion()`); err != nil {
		t.Fatal(err)
	}

	db := open(t, d.MaintenanceURL)
	if purged, err := db.PurgeWorkspace(ctx, ws); err != nil || !purged {
		t.Fatalf("PurgeWorkspace = %t, %v, want the workspace deleted", purged, err)
	}
	var n int
	if err := admin.QueryRow(ctx, "SELECT count(*) FROM workspace WHERE id = $1", ws).Scan(&n); err != nil || n != 0 {
		t.Errorf("the workspace's rows once it is deleted: %d, %v", n, err)
	}
}
