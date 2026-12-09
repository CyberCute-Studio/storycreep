package httpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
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
// Verifies: FR-GDPR-03/AC1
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
