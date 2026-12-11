package httpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
	"github.com/CyberCute-Studio/storycreep/server/internal/trash"
)

// trashTimes returns when the project id was deleted, and when its time in
// the trash ends, as the superuser reads them.
func trashTimes(t *testing.T, d *dbtest.Database, id string) (deleted, until time.Time) {
	t.Helper()
	if err := d.Admin(t).QueryRow(context.Background(), `SELECT deleted_at, hard_delete_after FROM project
		WHERE id = $1`, decode(t, ids.Project, id)).Scan(&deleted, &until); err != nil {
		t.Fatal(err)
	}
	return deleted, until
}

// TestWorkspaceRetention checks a workspace's retention settings (PRD
// FR-GDPR-03): every member reads them, with the instance's retention of the
// audit log, the defaults until its owners or admins change them; only they
// change them, within their bounds, which is recorded in the audit log, once
// for each change; and a change of the trash's applies at once to the
// projects in the workspace's trash, counted from their deletions, so that
// the purge deletes exactly those that have been there for longer, and to the
// projects deleted after it.
//
// Verifies: FR-GDPR-03/AC1, FR-TEN-07/AC2
func TestWorkspaceRetention(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, d, owner, ws := inviteServer(t, "open", map[string]string{"STORYCREEP_AUDIT_RETENTION_DAYS": "400"})
	path := workspacesPath + "/" + ws
	defaults := retentionBody{OperationLogDays: 180, TrashDays: 30, IdempotencyHours: 24, AuditLogDays: 400}
	if got := workspaceFrom(t, send(s.main, http.MethodGet, path, nil, "", owner.header(false)),
		http.StatusOK); got.Retention != defaults {
		t.Errorf("the retention of a new workspace = %+v, want %+v", got.Retention, defaults)
	}

	for _, c := range []struct {
		field string
		value int
	}{
		{"operation_log_days", 29}, {"operation_log_days", 3651}, {"trash_days", 0}, {"trash_days", 366},
		{"idempotency_hours", 23}, {"idempotency_hours", 169},
	} {
		body := jsonBody(t, map[string]any{"retention": map[string]int{c.field: c.value}})
		res := send(s.main, http.MethodPatch, path, body, "", owner.header(true))
		if res.status != http.StatusUnprocessableEntity || res.code() != api.CodeValidationFailed ||
			!strings.Contains(string(res.body), `"location":"body.retention.`+c.field+`"`) {
			t.Errorf("%s of %d: %d %s, want validation_failed at body.retention.%s", c.field, c.value, res.status,
				res.body, c.field)
		}
	}
	editor := newNamedAccount(t, s.main, "editor@example.com", "Editor")
	join(t, d, editor, ws, "editor")
	wantCode(t, "an editor's change", send(s.main, http.MethodPatch, path, jsonBody(t, map[string]any{
		"retention": map[string]int{"trash_days": 7}}), "", editor.header(true)), http.StatusForbidden,
		api.CodeInsufficientRole)
	if got := workspaceFrom(t, send(s.main, http.MethodGet, path, nil, "", editor.header(false)),
		http.StatusOK); got.Retention != defaults {
		t.Errorf("the editor reads %+v, want %+v", got.Retention, defaults)
	}

	// Three projects in the trash: one deleted 8 days ago, whose time ends
	// once the trash is kept for 7 days, one 6 days and 23 hours ago, whose
	// time does not, and one deleted 31 days ago, whose time has passed, and
	// which the change does not bring back.
	admin := d.Admin(t)
	projects := map[string]projectBody{}
	for name, ago := range map[string]string{"old": "8 days", "young": "6 days 23 hours", "gone": "31 days"} {
		p := createProject(t, s.main, owner, ws, name)
		if res := call(s.main, http.MethodDelete, projectPath(p.ID), nil, owner.header(true)); res.status !=
			http.StatusNoContent {
			t.Fatalf("delete the project %s: %d %s", name, res.status, res.body)
		}
		deleted, until := trashTimes(t, d, p.ID)
		if got := until.Sub(deleted); got != 30*24*time.Hour {
			t.Errorf("the project %s stays in the trash for %v, want 30 days", name, got)
		}
		if _, err := admin.Exec(ctx, `UPDATE project SET deleted_at = now() - $2::interval,
			hard_delete_after = now() - $2::interval + interval '30 days' WHERE id = $1`,
			decode(t, ids.Project, p.ID), ago); err != nil {
			t.Fatal(err)
		}
		projects[name] = p
	}
	if _, err := admin.Exec(ctx, `UPDATE project SET hard_delete_after = now() - interval '1 day' WHERE id = $1`,
		decode(t, ids.Project, projects["gone"].ID)); err != nil {
		t.Fatal(err)
	}

	member := newNamedAccount(t, s.main, "admin2@example.com", "Admin")
	join(t, d, member, ws, "admin")
	changed := workspaceFrom(t, send(s.main, http.MethodPatch, path, jsonBody(t, map[string]any{
		"retention": map[string]any{"trash_days": 7, "operation_log_days": nil}}), "", member.header(true)),
		http.StatusOK)
	want := defaults
	want.TrashDays = 7
	if changed.Retention != want {
		t.Errorf("after the change, the retention = %+v, want %+v", changed.Retention, want)
	}
	for name, p := range projects {
		deleted, until := trashTimes(t, d, p.ID)
		if wantFor := 7 * 24 * time.Hour; name != "gone" && until.Sub(deleted) != wantFor {
			t.Errorf("the project %s stays in the trash for %v after the change, want %v", name,
				until.Sub(deleted), wantFor)
		}
		if name == "gone" && until.After(time.Now()) {
			t.Errorf("the change brought back the project whose time had passed, until %v", until)
		}
	}
	if got := projectIDs(t, s.main, owner, trashPath(ws)); !slices.Equal(got, []string{projects["young"].ID}) {
		t.Errorf("the trash holds %v, want the project deleted 6 days and 23 hours ago", got)
	}
	if purged, err := project.Purge(ctx, d.Open(t)); err != nil || purged != 2 {
		t.Errorf("the purge deleted %d projects, %v; want 2", purged, err)
	}
	if left := projectRows(t, d, decode(t, ids.Project, projects["young"].ID)); len(left) == 0 {
		t.Errorf("the purge deleted the project whose time had not passed")
	}

	// A project deleted after the change stays for 7 days.
	later := createProject(t, s.main, owner, ws, "later")
	if res := call(s.main, http.MethodDelete, projectPath(later.ID), nil, owner.header(true)); res.status !=
		http.StatusNoContent {
		t.Fatalf("delete the project: %d %s", res.status, res.body)
	}
	if deleted, until := trashTimes(t, d, later.ID); until.Sub(deleted) != 7*24*time.Hour {
		t.Errorf("a project deleted after the change stays in the trash for %v, want 7 days", until.Sub(deleted))
	}

	// A project whose deletion read the retention before the change, and
	// committed after it, keeps its time of 30 days until the next purge,
	// which sets it anew from the retention, and deletes it once it has
	// passed.
	raced := map[string]projectBody{}
	for name, ago := range map[string]string{"raced old": "8 days", "raced young": "1 day"} {
		p := createProject(t, s.main, owner, ws, name)
		if res := call(s.main, http.MethodDelete, projectPath(p.ID), nil, owner.header(true)); res.status !=
			http.StatusNoContent {
			t.Fatalf("delete the project %s: %d %s", name, res.status, res.body)
		}
		if _, err := admin.Exec(ctx, `UPDATE project SET deleted_at = now() - $2::interval,
			hard_delete_after = now() - $2::interval + interval '30 days' WHERE id = $1`,
			decode(t, ids.Project, p.ID), ago); err != nil {
			t.Fatal(err)
		}
		raced[name] = p
	}
	if purged, err := project.Purge(ctx, d.Open(t)); err != nil || purged != 1 {
		t.Errorf("the purge of a project stamped before the change deleted %d projects, %v; want 1", purged, err)
	}
	if left := projectRows(t, d, decode(t, ids.Project, raced["raced old"].ID)); len(left) > 0 {
		t.Errorf("the purge kept the project deleted 8 days ago, stamped before the change: %v", left)
	}
	if deleted, until := trashTimes(t, d, raced["raced young"].ID); until.Sub(deleted) != 7*24*time.Hour {
		t.Errorf("the project deleted a day ago, stamped before the change, stays for %v after the purge, want 7 "+
			"days", until.Sub(deleted))
	}

	// The change is recorded once, by the admin who made it, with the
	// settings before and after it; a change that changes no setting's
	// value, as one to what is set already, or one that sets a setting that
	// follows its default to the default, is not.
	for _, change := range []map[string]int{{"trash_days": 7}, {"operation_log_days": 180}} {
		same := workspaceFrom(t, send(s.main, http.MethodPatch, path, jsonBody(t, map[string]any{
			"retention": change}), "", owner.header(true)), http.StatusOK)
		if same.Retention != want {
			t.Errorf("after setting %v, the retention = %+v, want %+v", change, same.Retention, want)
		}
	}
	rows, err := admin.Query(ctx, `SELECT actor_user_id::text, subject_id::text, metadata FROM audit_entry
		WHERE action = 'workspace.retention_change' AND workspace_id = $1`, decode(t, ids.Workspace, ws))
	if err != nil {
		t.Fatal(err)
	}
	type entry struct {
		Actor, Subject string
		Metadata       []byte
	}
	entries, err := pgx.CollectRows(rows, pgx.RowToStructByPos[entry])
	if err != nil {
		t.Fatal(err)
	}
	wantMetadata := `{"retention": {"trash_days": 7, "idempotency_hours": 24, "operation_log_days": 180}, ` +
		`"previous_retention": {"trash_days": 30, "idempotency_hours": 24, "operation_log_days": 180}}`
	if len(entries) != 1 || entries[0].Actor != decode(t, ids.User, member.body.UserID).String() ||
		entries[0].Subject != decode(t, ids.Workspace, ws).String() || !sameJSONText(entries[0].Metadata,
		wantMetadata) {
		t.Errorf("the audit log records %s, want one change by the admin with %s", fmt.Sprint(entries),
			wantMetadata)
	}
}

// sameJSONText reports whether the JSON documents a and b are equal.
func sameJSONText(a []byte, b string) bool {
	var x, y any
	if json.Unmarshal(a, &x) != nil || json.Unmarshal([]byte(b), &y) != nil {
		return false
	}
	ex, _ := json.Marshal(x)
	ey, _ := json.Marshal(y)
	return string(ex) == string(ey)
}

// TestRetentionSetBack checks that a longer retention of the trash, set
// before the purge has run, brings back a project in the workspace's trash
// whose time a shorter one ended, as it does what is in a project's trash,
// whose time the purge counts as it runs: the purge has not deleted it yet,
// so a shorter setting set back loses nothing.
//
// Verifies: FR-GDPR-03/AC1
func TestRetentionSetBack(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, d, owner, ws := inviteServer(t, "open", nil)
	path := workspacesPath + "/" + ws
	p := createProject(t, s.main, owner, ws, "Harbour")
	if res := call(s.main, http.MethodDelete, projectPath(p.ID), nil, owner.header(true)); res.status !=
		http.StatusNoContent {
		t.Fatalf("delete the project: %d %s", res.status, res.body)
	}
	if _, err := d.Admin(t).Exec(ctx, `UPDATE project SET deleted_at = now() - interval '8 days',
		hard_delete_after = now() - interval '8 days' + interval '30 days' WHERE id = $1`,
		decode(t, ids.Project, p.ID)); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		days   int
		listed []string
	}{{7, nil}, {30, []string{p.ID}}} {
		workspaceFrom(t, send(s.main, http.MethodPatch, path, jsonBody(t, map[string]any{
			"retention": map[string]int{"trash_days": c.days}}), "", owner.header(true)), http.StatusOK)
		if got := projectIDs(t, s.main, owner, trashPath(ws)); !slices.Equal(got, c.listed) {
			t.Errorf("with the trash kept for %d days, it holds %v, want %v", c.days, got, c.listed)
		}
	}
	if deleted, until := trashTimes(t, d, p.ID); until.Sub(deleted) != 30*24*time.Hour {
		t.Errorf("the project stays in the trash for %v once set back, want 30 days", until.Sub(deleted))
	}
	if purged, err := project.Purge(ctx, d.Open(t)); err != nil || purged != 0 {
		t.Errorf("the purge deleted %d projects, %v; want none", purged, err)
	}
}

// TestRetentionChangePassesOverAPurge checks that a change of the trash's
// retention passes over a project whose time in the trash passed while the
// change waited for the workspace's row, which a job held FOR SHARE, as the
// purges of the trash and the compaction do (retention.Locked), and which the
// purge of the projects holds then, rather than wait for the purge's cascade,
// minutes of a large project, while it holds the workspace's row; and that
// the purge's next run brings the project back, as the change says, if that
// purge does not commit.
//
// Verifies: FR-GDPR-03/AC1
func TestRetentionChangePassesOverAPurge(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, d, owner, ws := inviteServer(t, "open", nil)
	p := createProject(t, s.main, owner, ws, "Harbour")
	if res := call(s.main, http.MethodDelete, projectPath(p.ID), nil, owner.header(true)); res.status !=
		http.StatusNoContent {
		t.Fatalf("delete the project: %d %s", res.status, res.body)
	}
	admin := d.Admin(t)
	id := decode(t, ids.Project, p.ID)
	if _, err := admin.Exec(ctx, `UPDATE project SET deleted_at = now() - interval '10 days',
		hard_delete_after = now() + interval '20 days' WHERE id = $1`, id); err != nil {
		t.Fatal(err)
	}
	sharing, err := d.Admin(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = sharing.Rollback(ctx) }()
	if _, err := sharing.Exec(ctx, "SELECT FROM workspace WHERE id = $1 FOR SHARE",
		decode(t, ids.Workspace, ws)); err != nil {
		t.Fatal(err)
	}
	body, header := jsonBody(t, map[string]any{"retention": map[string]int{"trash_days": 60}}), owner.header(true)
	var res response
	changed := make(chan error, 1)
	go func() {
		res = send(s.main, http.MethodPatch, workspacesPath+"/"+ws, body, "", header)
		changed <- nil
	}()
	dbtest.AwaitWaiter(t, sharing, changed, "the change of the retention")

	// The project's time passes once the change's transaction has begun,
	// and the purge takes it, whose cascade holds its row.
	if _, err := admin.Exec(ctx, "UPDATE project SET hard_delete_after = now() WHERE id = $1", id); err != nil {
		t.Fatal(err)
	}
	purging, err := d.Admin(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = purging.Rollback(ctx) }()
	if _, err := purging.Exec(ctx, "DELETE FROM project WHERE id = $1", id); err != nil {
		t.Fatal(err)
	}
	if err := sharing.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(time.Minute); ; time.Sleep(20 * time.Millisecond) {
		select {
		case <-changed:
		default:
			var waiting int
			if err := purging.QueryRow(ctx, `SELECT count(*) FROM pg_locks WHERE NOT granted
				AND locktype = 'transactionid' AND transactionid::text = pg_current_xact_id()::text`).Scan(
				&waiting); err != nil {
				t.Fatal(err)
			}
			if waiting > 0 {
				t.Fatal("the change of the retention waits for the purge of a project")
			}
			if time.Now().After(deadline) {
				t.Fatal("the change of the retention never answers")
			}
			continue
		}
		break
	}
	want := retentionBody{OperationLogDays: 180, TrashDays: 60, IdempotencyHours: 24, AuditLogDays: 365}
	if got := workspaceFrom(t, res, http.StatusOK); got.Retention != want {
		t.Errorf("after the change, the retention = %+v, want %+v", got.Retention, want)
	}
	if err := purging.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if purged, err := project.Purge(ctx, d.Open(t)); err != nil || purged != 0 {
		t.Errorf("the purge after one that did not commit deleted %d projects, %v; want none", purged, err)
	}
	if deleted, until := trashTimes(t, d, p.ID); until.Sub(deleted) != 60*24*time.Hour {
		t.Errorf("the project stays in the trash for %v, want the 60 days that the change set", until.Sub(deleted))
	}
}

// TestRetentionKeepsOtherSettings checks that a change of a workspace's
// settings writes what it sets alone: a retention setting that this release
// does not know, as a later one may have stored, stays, and so do one that
// is not a whole number, which only a hand could store, and which follows its
// default alone, and a default locale that the server has no catalog for,
// unless the change sets one, even the instance's, which the workspace shows
// for it.
func TestRetentionKeepsOtherSettings(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, d, owner, ws := inviteServer(t, "open", nil)
	path := workspacesPath + "/" + ws
	admin := d.Admin(t)
	id := decode(t, ids.Workspace, ws)
	if _, err := admin.Exec(ctx, `UPDATE workspace SET settings = settings || '{"default_locale": "tlh",
		"retention": {"trash_days": 7, "operation_log_days": "90", "comment_days": 10}}' WHERE id = $1`,
		id); err != nil {
		t.Fatal(err)
	}
	want := retentionBody{OperationLogDays: 180, TrashDays: 7, IdempotencyHours: 24, AuditLogDays: 365}
	shown := workspaceFrom(t, send(s.main, http.MethodGet, path, nil, "", owner.header(false)), http.StatusOK)
	if shown.Retention != want {
		t.Errorf("the retention = %+v, want %+v", shown.Retention, want)
	}
	for _, change := range []map[string]any{{"name": "Studio"},
		{"retention": map[string]int{"idempotency_hours": 48}}} {
		workspaceFrom(t, send(s.main, http.MethodPatch, path, jsonBody(t, change), "", owner.header(true)),
			http.StatusOK)
	}
	var locale, kept []byte
	if err := admin.QueryRow(ctx, `SELECT settings -> 'default_locale', settings -> 'retention' FROM workspace
		WHERE id = $1`, id).Scan(&locale, &kept); err != nil {
		t.Fatal(err)
	}
	if !sameJSONText(locale, `"tlh"`) || !sameJSONText(kept,
		`{"trash_days": 7, "operation_log_days": "90", "comment_days": 10, "idempotency_hours": 48}`) {
		t.Errorf("the settings hold the default locale %s and the retention %s, want them kept, with "+
			"idempotency_hours 48", locale, kept)
	}

	// The locale that the workspace shows for one that the server has no
	// catalog for, set, is stored, so that a release that has its catalog
	// does not take it back.
	workspaceFrom(t, send(s.main, http.MethodPatch, path, jsonBody(t, map[string]any{
		"default_locale": shown.DefaultLocale}), "", owner.header(true)), http.StatusOK)
	if err := admin.QueryRow(ctx, `SELECT settings -> 'default_locale' FROM workspace WHERE id = $1`,
		id).Scan(&locale); err != nil {
		t.Fatal(err)
	}
	if !sameJSONText(locale, strconv.Quote(shown.DefaultLocale)) {
		t.Errorf("the settings hold the default locale %s once it is set to %q, the one shown", locale,
			shown.DefaultLocale)
	}
}

// TestRetentionJobsPassOverADueDeletion checks that the purges of the trash,
// the pruning of the idempotency records, and the compaction of the log pass
// over a workspace whose deletion is due,
// whose hard deletion holds its row FOR UPDATE for as long as its cascade
// takes (maintenance.DB.PurgeWorkspace), and deletes every row of it, rather
// than wait for the row; and that they do their work of it once it is
// active.
func TestRetentionJobsPassOverADueDeletion(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, d, owner, ws := inviteServer(t, "open", nil)
	admin := d.Admin(t)
	id := decode(t, ids.Workspace, ws)
	// A board deleted 31 days ago, the operations and the idempotency
	// records of a year ago, and a project whose time in the trash has
	// passed.
	live := createProject(t, s.main, owner, ws, "Live")
	board := createBoard(t, s.main, owner, live.ID, "Harbour")
	gone := createProject(t, s.main, owner, ws, "Gone")
	if res := call(s.main, http.MethodDelete, projectPath(gone.ID), nil, owner.header(true)); res.status !=
		http.StatusNoContent {
		t.Fatalf("delete the project: %d %s", res.status, res.body)
	}
	for _, c := range []struct {
		sql string
		id  ids.UUID
	}{
		{"UPDATE board SET deleted_at = now() - interval '31 days' WHERE id = $1", decode(t, ids.Board, board)},
		{"UPDATE operation SET created_at = now() - interval '1 year' WHERE project_id = $1",
			decode(t, ids.Project, live.ID)},
		{"UPDATE idempotency_record SET created_at = now() - interval '1 year' WHERE project_id = $1",
			decode(t, ids.Project, live.ID)},
		{`UPDATE project SET deleted_at = now() - interval '31 days', hard_delete_after = now() - interval '1 day'
			WHERE id = $1`, decode(t, ids.Project, gone.ID)},
		{`UPDATE workspace SET status = 'pending_deletion', deleted_at = now() - interval '31 days',
			hard_delete_after = now() - interval '1 second' WHERE id = $1`, id},
	} {
		if _, err := admin.Exec(ctx, c.sql, c.id); err != nil {
			t.Fatal(err)
		}
	}
	db := d.Open(t)
	type done struct {
		rows       int64
		projects   int
		batches    int64
		operations int64
	}
	run := func() done {
		t.Helper()
		within, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
		var r done
		var err error
		if r.rows, err = trash.Purge(within, db); err != nil {
			t.Errorf("the trash's purge: %v", err)
		}
		if r.projects, err = project.Purge(within, db); err != nil {
			t.Errorf("the projects' purge: %v", err)
		}
		if r.batches, err = commands.Prune(within, db); err != nil {
			t.Errorf("the pruning: %v", err)
		}
		c, err := commands.Compact(within, db)
		if err != nil {
			t.Errorf("the compaction: %v", err)
		}
		r.operations = c.Operations
		return r
	}
	holding, err := d.Admin(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = holding.Rollback(ctx) }()
	if _, err := holding.Exec(ctx, "SELECT FROM workspace WHERE id = $1 FOR UPDATE", id); err != nil {
		t.Fatal(err)
	}
	if r := run(); r != (done{}) {
		t.Errorf("the jobs of a workspace whose deletion is due did %+v, want nothing", r)
	}
	if err := holding.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, `UPDATE workspace SET status = 'active', deleted_at = NULL, hard_delete_after = NULL
		WHERE id = $1`, id); err != nil {
		t.Fatal(err)
	}
	if r := run(); r.rows == 0 || r.projects != 1 || r.batches == 0 || r.operations == 0 {
		t.Errorf("the jobs of the active workspace did %+v, want the board, the project, the records, and the "+
			"operations", r)
	}
}
