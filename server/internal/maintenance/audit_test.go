package maintenance

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// TestPruneAuditLog checks the audit log's retention: it deletes exactly the
// entries older than the retention, of a workspace, of none, and of a
// workspace deleted for good, and keeps those a minute younger, at most as
// many in a transaction as it is asked, and records each deletion in an entry
// of its own, without a workspace or an actor, with how many it deleted, and
// none for a run that deleted nothing; the application's login may delete no
// entry.
//
// Verifies: FR-GDPR-03/AC1, FR-TEN-07/AC1, FR-TEN-07/AC2
func TestPruneAuditLog(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.New(t)
	admin := d.Admin(t)
	ws, gone := ids.New(), ids.New()
	if _, err := admin.Exec(ctx, "INSERT INTO workspace (id, name, slug, plan_key) VALUES ($1, 'Harbour', $2, "+
		"'unlimited')", ws, "harbour-"+ws.String()[24:]); err != nil {
		t.Fatal(err)
	}
	add := func(workspace *ids.UUID, age string) ids.UUID {
		t.Helper()
		id := ids.New()
		if _, err := admin.Exec(ctx, "INSERT INTO audit_entry (id, workspace_id, action, result, created_at) "+
			"VALUES ($1, $2, 'isolation.test', 'success', now() - $3::interval)", id, workspace, age); err != nil {
			t.Fatal(err)
		}
		return id
	}
	var kept, expired []ids.UUID
	for _, w := range []*ids.UUID{&ws, nil, &gone} {
		expired = append(expired, add(w, "365 days 1 minute"))
		kept = append(kept, add(w, "364 days 23 hours 59 minutes"))
	}
	entries := func() map[ids.UUID]bool {
		t.Helper()
		rows, err := admin.Query(ctx, "SELECT id FROM audit_entry WHERE action = 'isolation.test'")
		if err != nil {
			t.Fatal(err)
		}
		list, err := pgx.CollectRows(rows, pgx.RowTo[ids.UUID])
		if err != nil {
			t.Fatal(err)
		}
		out := map[ids.UUID]bool{}
		for _, id := range list {
			out[id] = true
		}
		return out
	}

	// The application's login may not delete an entry (FR-TEN-07 AC1).
	var pgErr *pgconn.PgError
	err := d.Open(t).InTx(ctx, database.Scope{WorkspaceID: ws}, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, "DELETE FROM audit_entry WHERE id = $1", expired[0])
		return err
	})
	if !errors.As(err, &pgErr) || pgErr.Code != "42501" {
		t.Errorf("the application deletes an entry: %v, want permission denied", err)
	}

	db := open(t, d.MaintenanceURL)
	start := time.Now()
	n, err := db.PruneAuditLog(ctx, 365, 2)
	if err != nil || n != 2 {
		t.Fatalf("PruneAuditLog of 2 at most = %d, %v, want 2", n, err)
	}
	if n, err := audit.Prune(ctx, db, 365); err != nil || n != 1 {
		t.Fatalf("Prune = %d, %v, want 1", n, err)
	}
	left := entries()
	for _, id := range expired {
		if left[id] {
			t.Errorf("the expired entry %s is kept", id)
		}
	}
	for _, id := range kept {
		if !left[id] {
			t.Errorf("the entry %s, a minute younger than the retention, is deleted", id)
		}
	}
	rows, err := admin.Query(ctx, "SELECT workspace_id IS NULL AND actor_user_id IS NULL AND subject_id IS NULL, "+
		"metadata FROM audit_entry WHERE action = 'audit.retention' ORDER BY created_at, id")
	if err != nil {
		t.Fatal(err)
	}
	type run struct {
		Bare     bool
		Metadata []byte
	}
	runs, err := pgx.CollectRows(rows, pgx.RowToStructByPos[run])
	if err != nil {
		t.Fatal(err)
	}
	if len(runs) != 2 {
		t.Fatalf("the audit log records %d deletions, want 2", len(runs))
	}
	for i, r := range runs {
		var m struct {
			Rows   int64  `json:"rows"`
			Before string `json:"before"`
		}
		if err := json.Unmarshal(r.Metadata, &m); err != nil {
			t.Fatal(err)
		}
		before, err := time.Parse(time.RFC3339Nano, m.Before)
		want := start.Add(-365 * 24 * time.Hour)
		if !r.Bare || m.Rows != []int64{2, 1}[i] || err != nil || before.Sub(want).Abs() > time.Minute {
			t.Errorf("the deletion %d is recorded as %s, want %d rows before %v, without a workspace or an actor",
				i, r.Metadata, []int64{2, 1}[i], want)
		}
	}
	// A run that finds nothing to delete records nothing.
	if n, err := audit.Prune(ctx, db, 365); err != nil || n != 0 {
		t.Errorf("Prune again = %d, %v, want 0", n, err)
	}
	var recorded int
	if err := admin.QueryRow(ctx, "SELECT count(*) FROM audit_entry WHERE action = 'audit.retention'").
		Scan(&recorded); err != nil || recorded != 2 {
		t.Errorf("after a run that deleted nothing, the log records %d deletions, %v; want 2", recorded, err)
	}
}
