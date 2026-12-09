package commands

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/retention"
)

// ageOperation makes the world's operation of the seq as old as interval, a
// PostgreSQL interval such as '180 days 1 minute'.
func (w *world) ageOperation(t *testing.T, seq int64, interval string) {
	t.Helper()
	w.exec(t, "UPDATE operation SET created_at = now() - $3::interval WHERE project_id = $1 AND seq = $2",
		w.project, seq, interval)
}

// seqs returns the seqs of the world's operations, in order.
func (w *world) seqs(t *testing.T) []int64 {
	t.Helper()
	rows, err := w.admin.Query(context.Background(), "SELECT seq FROM operation WHERE project_id = $1 ORDER BY seq",
		w.project)
	if err != nil {
		t.Fatal(err)
	}
	seqs, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		t.Fatal(err)
	}
	return seqs
}

// historyRow is a row of entity_history, as the superuser reads it.
type historyRow struct {
	changes, firstSeq, lastSeq, lastRev int64
	firstBy, lastBy                     *ids.UUID
	firstAt, lastAt                     time.Time
}

// history returns the summary of the compacted history of the note id, and
// false if it has none.
func (w *world) history(t *testing.T, id ids.UUID) (historyRow, bool) {
	t.Helper()
	var h historyRow
	err := w.admin.QueryRow(context.Background(), "SELECT changes, first_seq, last_seq, last_rev, first_changed_by, "+
		"last_changed_by, first_changed_at, last_changed_at FROM entity_history "+
		"WHERE workspace_id = $1 AND project_id = $2 AND entity_kind = 'node' AND entity_id = $3",
		w.ws, w.project, id).Scan(&h.changes, &h.firstSeq, &h.lastSeq, &h.lastRev, &h.firstBy, &h.lastBy, &h.firstAt,
		&h.lastAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return historyRow{}, false
	}
	if err != nil {
		t.Fatal(err)
	}
	return h, true
}

// appliedAt returns when the world's operation of the seq applied.
func (w *world) appliedAt(t *testing.T, seq int64) time.Time {
	t.Helper()
	var at time.Time
	if err := w.admin.QueryRow(context.Background(), "SELECT created_at FROM operation WHERE project_id = $1 "+
		"AND seq = $2", w.project, seq).Scan(&at); err != nil {
		t.Fatal(err)
	}
	return at
}

// TestCompactionBoundary checks that the compaction deletes exactly the
// operations that applied longer ago than the workspace's retention of the
// log, the default's of 180 days and then one that the workspace sets, and
// keeps those that applied a minute later, and folds what the deleted ones
// said of each note into its summary: how many of them changed it, the first
// and the last of them, by seq, with when and by whom, and its revision after
// the last, which later compactions add to.
//
// Verifies: FR-GDPR-03/AC1
func TestCompactionBoundary(t *testing.T) {
	ctx := context.Background()
	w := newWorld(t)
	p := w.pipeline(t, nil)
	a, aID := newNote()
	b, bID := newNote()
	for _, step := range []struct {
		user string
		cmd  Command
	}{
		{ownerUser, command(t, noteCreate, notePayload{ID: aID, Body: "one"}, nil)},
		{adminUser, command(t, noteUpdate, notePayload{ID: aID, Body: "two"}, nil)},
		{ownerUser, command(t, noteCreate, notePayload{ID: bID, Body: "bee"}, nil)},
		{editorUser, command(t, noteUpdate, notePayload{ID: aID, Body: "three"}, nil)},
	} {
		if _, err := p.Apply(ctx, w.as(step.user), w.project, []Command{step.cmd}); err != nil {
			t.Fatal(err)
		}
	}
	w.ageOperation(t, 1, "180 days 1 minute")
	w.ageOperation(t, 2, "180 days 1 minute")
	w.ageOperation(t, 3, "179 days 23 hours 59 minutes")
	first, second := w.appliedAt(t, 1), w.appliedAt(t, 2)

	c, err := Compact(ctx, w.db)
	if err != nil {
		t.Fatal(err)
	}
	if c != (Compaction{Operations: 2, Entities: 1}) {
		t.Errorf("Compact = %+v, want 2 operations and 1 entity", c)
	}
	if got := w.seqs(t); !slices.Equal(got, []int64{3, 4}) {
		t.Errorf("the log holds the seqs %v, want 3 and 4", got)
	}
	owner, admin, editor := w.users[ownerUser], w.users[adminUser], w.users[editorUser]
	h, ok := w.history(t, a)
	if !ok || h.changes != 2 || h.firstSeq != 1 || h.lastSeq != 2 || h.lastRev != 2 || h.firstBy == nil ||
		*h.firstBy != owner || h.lastBy == nil || *h.lastBy != admin || !h.firstAt.Equal(first) ||
		!h.lastAt.Equal(second) {
		t.Errorf("the summary of the note a = %+v, %v, want 2 changes, from seq 1 by the owner at %v to seq 2 by "+
			"the admin at %v, at revision 2", h, ok, first, second)
	}
	if _, ok := w.history(t, b); ok {
		t.Errorf("the note b, whose operation is kept, has a summary")
	}
	if c, err := Compact(ctx, w.db); err != nil || c != (Compaction{}) {
		t.Errorf("Compact again = %+v, %v, want nothing done", c, err)
	}

	// A workspace that keeps its log for 30 days has its operations of 30
	// days and a minute compacted, those of a minute less kept, and the
	// summaries that the compaction wrote before added to.
	w.exec(t, `UPDATE workspace SET settings = jsonb_set(settings, '{retention}', '{"operation_log_days": 30}')
		WHERE id = $1`, w.ws)
	w.ageOperation(t, 3, "30 days 1 minute")
	w.ageOperation(t, 4, "29 days 23 hours 59 minutes")
	if c, err := Compact(ctx, w.db); err != nil || c != (Compaction{Operations: 1, Entities: 1}) {
		t.Errorf("Compact with a retention of 30 days = %+v, %v, want 1 operation and 1 entity", c, err)
	}
	if h, ok := w.history(t, b); !ok || h.changes != 1 || h.firstSeq != 3 || h.lastSeq != 3 || h.lastRev != 1 {
		t.Errorf("the summary of the note b = %+v, %v, want 1 change at seq 3", h, ok)
	}
	w.ageOperation(t, 4, "30 days 1 minute")
	if _, err := Compact(ctx, w.db); err != nil {
		t.Fatal(err)
	}
	h, ok = w.history(t, a)
	if !ok || h.changes != 3 || h.firstSeq != 1 || h.lastSeq != 4 || h.lastRev != 3 || *h.firstBy != owner ||
		h.lastBy == nil || *h.lastBy != editor || !h.firstAt.Equal(first) {
		t.Errorf("the summary of the note a after the last compaction = %+v, %v, want 3 changes, from seq 1 by "+
			"the owner to seq 4 by the editor, at revision 3", h, ok)
	}
	if got := w.seqs(t); len(got) != 0 {
		t.Errorf("the log holds the seqs %v, want none", got)
	}
}

// TestCompactionKeepsUndoAndState checks that the compaction changes no
// entity, and breaks no undo: of a batch inside the retention, whose
// operation the log keeps, nor of one outside it, whose undo the client
// holds, and which applies once its operation is gone, as any batch does
// whose entities have not changed since; and that a batch sent again while
// its idempotency record is kept, whose operation the compaction dropped, is
// answered as it was, without its undo.
//
// Verifies: FR-GDPR-03/AC2
func TestCompactionKeepsUndoAndState(t *testing.T) {
	ctx := context.Background()
	w := newWorld(t)
	p := w.pipeline(t, nil)
	a, aID := newNote()
	b, bID := newNote()
	apply := func(cmds ...Command) Result {
		t.Helper()
		res, err := p.Apply(ctx, w.as(ownerUser), w.project, cmds)
		if err != nil {
			t.Fatal(err)
		}
		return res
	}
	apply(command(t, noteCreate, notePayload{ID: aID, Body: "one"}, nil))
	apply(command(t, noteCreate, notePayload{ID: bID, Body: "bee"}, nil))
	renameB := []Command{sentCommand(t, noteUpdate, notePayload{ID: bID, Body: "bee two"}, nil)}
	oldUndo := apply(renameB...).Undo
	newUndo := apply(command(t, noteUpdate, notePayload{ID: aID, Body: "two"}, nil)).Undo
	for seq := int64(1); seq <= 3; seq++ {
		w.ageOperation(t, seq, "181 days")
	}
	before := map[ids.UUID][2]any{}
	for _, id := range []ids.UUID{a, b} {
		body, rev := w.body(t, id)
		before[id] = [2]any{body, rev}
	}

	if c, err := Compact(ctx, w.db); err != nil || c.Operations != 3 {
		t.Fatalf("Compact = %+v, %v, want 3 operations", c, err)
	}
	for id, was := range before {
		if body, rev := w.body(t, id); body != was[0] || rev != was[1] {
			t.Errorf("the note %s is %q at revision %d after the compaction, want %q at %d", id, body, rev, was[0],
				was[1])
		}
	}

	// The batch sent again, while its record is kept, is answered as it was,
	// but for its undo, which the log no longer holds.
	replay := apply(renameB...)
	if replay.Status != Applied || replay.Seq != 3 || replay.Undo != nil {
		t.Errorf("the replay of a compacted batch = %+v, want applied at seq 3 without an undo", replay)
	}
	// The undo of the batch inside the retention applies.
	if _, err := p.Apply(ctx, w.as(ownerUser), w.project, undoBatch(newUndo)); err != nil {
		t.Fatalf("the undo of the batch inside the retention: %v", err)
	}
	if body, _ := w.body(t, a); body != "one" {
		t.Errorf("the note a is %q after its undo, want one", body)
	}
	// So does the undo of the compacted batch, which the client holds.
	if _, err := p.Apply(ctx, w.as(ownerUser), w.project, undoBatch(oldUndo)); err != nil {
		t.Fatalf("the undo of the compacted batch: %v", err)
	}
	if body, _ := w.body(t, b); body != "bee" {
		t.Errorf("the note b is %q after its undo, want bee", body)
	}
}

// TestCompactionKeepsAppliedCommands checks that the compaction never touches
// applied_command, so that a batch whose operation it dropped, and whose
// idempotency record is pruned, sent again is answered as already applied,
// with its original seq, and creates nothing.
//
// Verifies: FR-GDPR-03/AC3
func TestCompactionKeepsAppliedCommands(t *testing.T) {
	ctx := context.Background()
	w := newWorld(t)
	p := w.pipeline(t, nil)
	_, aID := newNote()
	_, bID := newNote()
	create := []Command{sentCommand(t, noteCreate, notePayload{ID: aID, Body: "one"}, nil),
		sentCommand(t, noteCreate, notePayload{ID: bID, Body: "two"}, nil)}
	if _, err := p.Apply(ctx, w.as(ownerUser), w.project, create); err != nil {
		t.Fatal(err)
	}
	applied := func() []string {
		t.Helper()
		rows, err := w.admin.Query(ctx, "SELECT command_id::text || ' ' || seq FROM applied_command "+
			"WHERE project_id = $1 ORDER BY command_id", w.project)
		if err != nil {
			t.Fatal(err)
		}
		out, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	was := applied()
	w.ageOperation(t, 1, "1 year")
	w.age(t, create[0].ID, "1 year")
	if _, err := Prune(ctx, w.db); err != nil {
		t.Fatal(err)
	}
	if c, err := Compact(ctx, w.db); err != nil || c.Operations != 1 {
		t.Fatalf("Compact = %+v, %v, want 1 operation", c, err)
	}
	if got := applied(); len(got) != 2 || !slices.Equal(got, was) {
		t.Errorf("applied_command holds %v after the compaction, want %v", got, was)
	}
	before := w.written(t)
	res, err := p.Apply(ctx, w.as(ownerUser), w.project, create)
	if err != nil {
		t.Fatal(err)
	}
	if !sameResult(res, Result{Status: AlreadyApplied, Seq: 1}) {
		t.Errorf("the replay of the compacted batch = %+v, want already applied at seq 1", res)
	}
	if after := w.written(t); after != before {
		t.Errorf("the replay wrote %+v, where there was %+v", after, before)
	}
}

// TestCompactionTakesNoProjectLock checks that the compaction does not wait
// for the lock of a project that a batch holds, FOR NO KEY UPDATE
// (queries.LockProjectSeq), which the foreign keys of the summaries that it
// writes let them check, so that it never holds up the project's edits, nor
// they it.
func TestCompactionTakesNoProjectLock(t *testing.T) {
	ctx := context.Background()
	w := newWorld(t)
	p := w.pipeline(t, nil)
	_, aID := newNote()
	if _, err := p.Apply(ctx, w.as(ownerUser), w.project, []Command{command(t, noteCreate,
		notePayload{ID: aID, Body: "one"}, nil)}); err != nil {
		t.Fatal(err)
	}
	w.ageOperation(t, 1, "1 year")
	tx, err := w.admin.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, "SELECT FROM project WHERE id = $1 FOR NO KEY UPDATE", w.project); err != nil {
		t.Fatal(err)
	}
	within, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if c, err := Compact(within, w.db); err != nil || c.Operations != 1 {
		t.Errorf("Compact while a transaction holds the project's lock = %+v, %v, want 1 operation", c, err)
	}
}

// TestCompactionPassesOverADeletion checks that the compaction waits for no
// hard deletion's lock, and holds the workspace's row no longer than its own
// work takes: it passes over, until a later run, a project whose operations
// name a user whose account's hard deletion holds the user's row FOR UPDATE,
// as its cascade does while it clears the account from the log and the
// summaries, and one whose summaries name such a user, which the cascade
// changes too; a project whose row a transaction holds FOR UPDATE, as the
// purge of the projects holds that of a project whose time in the trash
// passed, maybe once the compaction's transaction began, while its cascade
// deletes it; and a project whose time in the trash has passed, which the
// purge deletes with its log; and compacts them once nothing holds them so.
func TestCompactionPassesOverADeletion(t *testing.T) {
	ctx := context.Background()
	w := newWorld(t)
	p := w.pipeline(t, nil)
	a, aID := newNote()
	if _, err := p.Apply(ctx, w.as(adminUser), w.project, []Command{command(t, noteCreate,
		notePayload{ID: aID, Body: "one"}, nil)}); err != nil {
		t.Fatal(err)
	}
	w.ageOperation(t, 1, "1 year")
	if c, err := Compact(ctx, w.db); err != nil || c.Operations != 1 {
		t.Fatalf("Compact = %+v, %v, want 1 operation", c, err)
	}
	if _, err := p.Apply(ctx, w.as(ownerUser), w.project, []Command{command(t, noteUpdate,
		notePayload{ID: aID, Body: "two"}, nil)}); err != nil {
		t.Fatal(err)
	}
	w.ageOperation(t, 2, "1 year")

	// compact runs the compaction while a transaction holds the row that
	// the statement lock locks with id, or none if lock is empty, and returns
	// what it did, failing if it waits for the row.
	compact := func(lock string, id ids.UUID) Compaction {
		t.Helper()
		holding, err := w.d.Admin(t).Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = holding.Rollback(ctx) }()
		if lock != "" {
			if _, err := holding.Exec(ctx, lock, id); err != nil {
				t.Fatal(err)
			}
		}
		within, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
		c, err := Compact(within, w.db)
		if err != nil {
			t.Fatalf("Compact while %q holds %s: %v", lock, id, err)
		}
		return c
	}
	// The operation's user, and the user whom the note's summary names as
	// who made its first change.
	for _, name := range []string{ownerUser, adminUser} {
		if c := compact(`SELECT FROM "user" WHERE id = $1 FOR UPDATE`, w.users[name]); c != (Compaction{}) {
			t.Errorf("Compact while the row of %s is held = %+v, want nothing done", name, c)
		}
	}
	// The project's row, which the purge of the projects holds while its
	// cascade runs, though its time in the trash had not passed when the
	// compaction's transaction began.
	if c := compact("SELECT FROM project WHERE id = $1 FOR UPDATE", w.project); c != (Compaction{}) {
		t.Errorf("Compact while the project's row is held = %+v, want nothing done", c)
	}
	if got := w.seqs(t); !slices.Equal(got, []int64{2}) {
		t.Errorf("the log holds the seqs %v, want 2", got)
	}

	// A project whose time in the trash has passed is passed over, whose row
	// the purge of the projects locks while its cascade runs.
	w.exec(t, `UPDATE project SET deleted_at = now() - interval '31 days', hard_delete_after = now() - interval '1 day'
		WHERE id = $1`, w.project)
	if c := compact("", ids.UUID{}); c != (Compaction{}) {
		t.Errorf("Compact of a project whose time in the trash has passed = %+v, want nothing done", c)
	}
	w.exec(t, "UPDATE project SET deleted_at = NULL, hard_delete_after = NULL WHERE id = $1", w.project)
	if c := compact("", ids.UUID{}); c != (Compaction{Operations: 1, Entities: 1}) {
		t.Errorf("Compact once nothing holds the rows = %+v, want 1 operation and 1 entity", c)
	}
	if h, ok := w.history(t, a); !ok || h.changes != 2 || h.lastBy == nil || *h.lastBy != w.users[ownerUser] {
		t.Errorf("the summary of the note = %+v, %v, want 2 changes, the last by the owner", h, ok)
	}
}

// TestCompactionBoundsEntities checks that a transaction of the compaction
// picks the oldest of the operations that are due, until those that it picked
// changed as many entities as its bound, the last taking it past by its own
// alone, and one at least, however many entities that one changed, so that a
// transaction takes about as long however many entities each batch changed;
// and as many operations as its bound of them at most.
func TestCompactionBoundsEntities(t *testing.T) {
	ctx := context.Background()
	w := newWorld(t)
	p := w.pipeline(t, nil)
	for _, notes := range []int{3, 1, 1} {
		batch := make([]Command, notes)
		for i := range batch {
			_, id := newNote()
			batch[i] = command(t, noteCreate, notePayload{ID: id, Body: "a note"}, nil)
		}
		if _, err := p.Apply(ctx, w.as(ownerUser), w.project, batch); err != nil {
			t.Fatal(err)
		}
	}
	w.exec(t, "UPDATE operation SET created_at = now() - interval '1 year' WHERE project_id = $1", w.project)
	rows, err := w.admin.Query(ctx, "SELECT jsonb_array_length(entity_refs) FROM operation WHERE project_id = $1 "+
		"ORDER BY seq", w.project)
	if err != nil {
		t.Fatal(err)
	}
	refs, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(refs, []int64{3, 1, 1}) {
		t.Fatalf("the operations changed %v entities, want 3, 1, and 1", refs)
	}
	for _, c := range []struct {
		maxRows int32
		maxRefs int64
		// want is how many entities each operation that it picks and the
		// earlier ones changed.
		want []int64
	}{
		{compactionRows, 1, []int64{3}},
		{compactionRows, 3, []int64{3}},
		{compactionRows, 4, []int64{3, 4}},
		{compactionRows, 5, []int64{3, 4, 5}},
		{compactionRows, compactionRefs, []int64{3, 4, 5}},
		{2, compactionRefs, []int64{3, 4}},
	} {
		var got []int64
		if err := w.db.InTx(ctx, database.Scope{WorkspaceID: w.ws}, func(tx pgx.Tx) error {
			ops, err := queries.New(tx).OperationsToCompact(ctx, queries.OperationsToCompactParams{
				WorkspaceID: nullUUID(w.ws), ProjectID: nullUUID(w.project),
				Retention: database.Interval(retention.Default.OperationLog()), MaxRows: c.maxRows,
				MaxRefs: c.maxRefs})
			for _, o := range ops {
				got = append(got, o.Refs)
			}
			return err
		}); err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(got, c.want) {
			t.Errorf("the operations picked of %d at most, until %d entities, changed %v entities, want %v",
				c.maxRows, c.maxRefs, got, c.want)
		}
	}
}
