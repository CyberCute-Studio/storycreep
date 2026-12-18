package httpserver

import (
	"bufio"
	"bytes"
	"encoding/csv"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/danielgtaylor/huma/v2/humatest"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/entitlements"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
	"github.com/CyberCute-Studio/storycreep/server/internal/workspace"
)

// auditLogPath returns the path of the audit log of the workspace ws.
func auditLogPath(ws string) string { return workspacesPath + "/" + ws + "/audit-log" }

// auditItem is an entry of the audit log as a client reads it.
type auditItem struct {
	ID           string         `json:"id"`
	CreatedAt    time.Time      `json:"created_at"`
	Action       string         `json:"action"`
	Result       string         `json:"result"`
	ActorUserID  string         `json:"actor_user_id"`
	ActorName    string         `json:"actor_name"`
	ActorTokenID string         `json:"actor_token_id"`
	SubjectKind  string         `json:"subject_kind"`
	SubjectID    string         `json:"subject_id"`
	ProjectID    string         `json:"project_id"`
	IP           string         `json:"ip"`
	UserAgent    string         `json:"user_agent"`
	RequestID    string         `json:"request_id"`
	Metadata     map[string]any `json:"metadata"`
}

// auditPage is a page of the audit log as a client reads it.
type auditPage struct {
	Items      []auditItem `json:"items"`
	NextCursor *string     `json:"next_cursor"`
}

// readAuditLog reads every page of the audit log of the workspace ws that
// query keeps, limit entries a page, as si, each of which must answer 200.
func readAuditLog(t *testing.T, h http.Handler, si signedIn, ws string, query url.Values, limit int) []auditItem {
	t.Helper()
	var out []auditItem
	q := url.Values{}
	for k, v := range query {
		q[k] = v
	}
	q.Set("limit", strconv.Itoa(limit))
	for range 1000 {
		res := call(h, http.MethodGet, auditLogPath(ws)+"?"+q.Encode(), nil, si.header(false))
		var page auditPage
		if res.status != http.StatusOK || json.Unmarshal(res.body, &page) != nil {
			t.Fatalf("list the audit log with %v: %d %s", q, res.status, res.body)
		}
		out = append(out, page.Items...)
		if page.NextCursor == nil {
			return out
		}
		q.Set("cursor", *page.NextCursor)
	}
	t.Fatalf("the audit log with %v has more than 1000 pages", query)
	return nil
}

// auditIDs returns the IDs of the entries.
func auditIDs(items []auditItem) []string {
	out := make([]string, len(items))
	for i, e := range items {
		out[i] = e.ID
	}
	return out
}

// auditServer is a workspace whose owner did a few things that the audit log
// records, with a user agent that a spreadsheet would read as a formula, and
// whose editor, Eda, did one thing a year before, which the superuser
// recorded.
type auditServer struct {
	s          *server
	d          *dbtest.Database
	owner, eda signedIn
	ws         string
	harbour    projectBody
	lighthouse projectBody
	// old is the entry of a year before, of Eda's deletion of the harbour.
	old string
}

// newAuditServer returns an auditServer.
func newAuditServer(t *testing.T) *auditServer {
	t.Helper()
	s, d, owner, ws := inviteServer(t, "open", nil)
	a := &auditServer{s: s, d: d, owner: owner, ws: ws}
	a.eda = newNamedAccount(t, s.main, "eda@example.com", "Eda")
	join(t, d, a.eda, ws, "editor")
	probe := with(owner.header(true), http.Header{"User-Agent": {"=HYPERLINK(\"https://example.com\")"}})
	newProject := func(name string) projectBody {
		return projectFrom(t, call(s.main, http.MethodPost, projectsPath(ws), jsonBody(t, map[string]string{
			"name": name}), probe), http.StatusCreated)
	}
	a.harbour, a.lighthouse = newProject("Harbour"), newProject("Lighthouse")
	if res := call(s.main, http.MethodPatch, memberPath(ws, membershipOf(t, membersOf(t, s.main, owner, ws), a.eda)),
		jsonBody(t, map[string]string{"role": "viewer"}), probe); res.status != http.StatusOK {
		t.Fatalf("change Eda's role: %d %s", res.status, res.body)
	}
	id := ids.New()
	if _, err := d.Admin(t).Exec(t.Context(), `INSERT INTO audit_entry (id, workspace_id, actor_user_id, action,
		subject_kind, subject_id, project_id, result, metadata, created_at)
		VALUES ($1, $2, $3, 'project.delete', 'project', $4, $4, 'success', '{}', '2025-06-01T12:00:00Z')`, id,
		decode(t, ids.Workspace, ws), decode(t, ids.User, a.eda.body.UserID),
		decode(t, ids.Project, a.harbour.ID)); err != nil {
		t.Fatal(err)
	}
	a.old = id.String()
	return a
}

// TestAuditLogRoute checks the audit log's list on the wire (PRD FR-TEN-08
// AC1): that it holds the workspace's entries newest first, each with its
// actor, by ID and display name, its subject and its project, by their IDs,
// the IP address and the user agent of its request, unaltered, and its
// metadata; that each filter of the query, actor, action, project, from,
// and to, keeps what it says, from and to as instants whatever their offset,
// the zero time.Time too; that its pages, read a few entries at a time through their cursors, hold
// what one page holds, in its order; and that a cursor, an ID, an action, or
// a time that it cannot read is refused.
//
// Verifies: FR-TEN-08/AC1
func TestAuditLogRoute(t *testing.T) {
	t.Parallel()
	a := newAuditServer(t)
	h := a.s.main
	all := readAuditLog(t, h, a.owner, a.ws, nil, 200)
	if len(all) < 4 || all[0].Action != "membership.role_change" || all[len(all)-1].ID != a.old {
		t.Fatalf("the audit log is %+v, want the role change first and the year-old deletion last", all)
	}
	for i := 1; i < len(all); i++ {
		if all[i].CreatedAt.After(all[i-1].CreatedAt) {
			t.Errorf("entry %d, of %s, is newer than the one before it", i, all[i].CreatedAt)
		}
	}
	change := all[0]
	if change.ActorUserID != a.owner.body.UserID || change.ActorName != "Jo Novak" || change.Result != "success" ||
		change.SubjectKind != "membership" || !strings.HasPrefix(change.SubjectID, "mem_") ||
		change.UserAgent != `=HYPERLINK("https://example.com")` || !strings.HasPrefix(change.IP, "10.") ||
		change.RequestID == "" || change.Metadata["role"] != "viewer" || change.Metadata["previous_role"] != "editor" {
		t.Errorf("the role change is %+v", change)
	}
	var created []auditItem
	for _, e := range all {
		if e.Action == "project.create" {
			created = append(created, e)
		}
	}
	if len(created) != 2 || created[0].SubjectID != a.lighthouse.ID || created[0].ProjectID != a.lighthouse.ID ||
		created[1].SubjectID != a.harbour.ID || created[1].ProjectID != a.harbour.ID {
		t.Errorf("the creations of the projects are %+v", created)
	}

	only := func(id string) []string { return []string{id} }
	for name, tt := range map[string]struct {
		query url.Values
		want  []string
	}{
		"an actor":  {url.Values{"actor": {a.eda.body.UserID}}, only(a.old)},
		"an action": {url.Values{"action": {"project.create"}}, auditIDs(created)},
		"a project": {url.Values{"project": {a.harbour.ID}}, []string{created[1].ID, a.old}},
		"a range of days": {url.Values{"from": {"2025-06-01T00:00:00Z"}, "to": {"2025-06-02T00:00:00Z"}},
			only(a.old)},
		"a range that ends where the entry was made": {url.Values{"to": {"2025-06-01T12:00:00Z"}}, nil},
		"a from with an offset, the same instant": {url.Values{"from": {"2025-06-01T14:00:00+02:00"}},
			auditIDs(all)},
		"a from just after it": {url.Values{"from": {"2025-06-01T12:00:00.000001Z"}}, auditIDs(all[:len(all)-1])},
		// The zero time.Time is a time as any other, before which no entry was
		// made.
		"a to of the zero time":   {url.Values{"to": {"0001-01-01T00:00:00Z"}}, nil},
		"a from of the zero time": {url.Values{"from": {"0001-01-01T00:00:00Z"}}, auditIDs(all)},
		"an actor and a project": {url.Values{"actor": {a.owner.body.UserID}, "project": {a.harbour.ID}},
			only(created[1].ID)},
	} {
		for _, limit := range []int{1, 50} {
			if got := auditIDs(readAuditLog(t, h, a.owner, a.ws, tt.query, limit)); !slices.Equal(got, tt.want) {
				t.Errorf("%s, %d a page: %v, want %v", name, limit, got, tt.want)
			}
		}
	}
	if got := auditIDs(readAuditLog(t, h, a.owner, a.ws, nil, 2)); !slices.Equal(got, auditIDs(all)) {
		t.Errorf("pages of 2: %v, want %v", got, auditIDs(all))
	}

	for name, tt := range map[string]struct {
		query  string
		status int
		code   api.Code
	}{
		"a cursor that is none":    {"cursor=xyz", http.StatusBadRequest, api.CodeInvalidCursor},
		"an actor of another kind": {"actor=" + a.harbour.ID, http.StatusBadRequest, api.CodeInvalidID},
		"a project of another kind": {"project=" + url.QueryEscape(a.eda.body.UserID), http.StatusBadRequest,
			api.CodeInvalidID},
		"an action of no workspace": {"action=auth.login", http.StatusUnprocessableEntity, api.CodeValidationFailed},
		"an action that is none":    {"action=project.rename", http.StatusUnprocessableEntity, api.CodeValidationFailed},
		"a time without its offset": {"from=2025-06-01T00:00:00", http.StatusUnprocessableEntity,
			api.CodeValidationFailed},
	} {
		wantCode(t, name, call(h, http.MethodGet, auditLogPath(a.ws)+"?"+tt.query, nil, a.owner.header(false)),
			tt.status, tt.code)
	}
}

// TestAuditLogExportRoute checks the audit log's export on the wire (PRD
// FR-TEN-08 AC2): that the CSV, in UTF-8 with a byte order mark, has the
// columns that the description names and a record of each entry that the
// list holds, in its order, with each cell that a spreadsheet would read as
// a formula guarded, and the JSON Lines file a line of each, as the list
// shows it; that the filters keep what the list's keep; that an export of
// more entries than one page of its reads holds every one of them, in the
// list's order; and that each names its file after the workspace.
//
// Verifies: FR-TEN-08/AC2
func TestAuditLogExportRoute(t *testing.T) {
	t.Parallel()
	a := newAuditServer(t)
	h := a.s.main
	slug := slugOf(t, h, a.owner, a.ws)
	all := readAuditLog(t, h, a.owner, a.ws, nil, 200)

	res := call(h, http.MethodGet, auditLogPath(a.ws)+"/export", nil, a.owner.header(false))
	if res.status != http.StatusOK || res.header.Get("Content-Type") != "text/csv; charset=utf-8" ||
		res.header.Get("Content-Disposition") != "attachment; filename="+slug+"-audit-log.csv" ||
		res.header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("the CSV export: %d %v", res.status, res.header)
	}
	body, ok := bytes.CutPrefix(res.body, []byte("\uFEFF"))
	if !ok {
		t.Errorf("the CSV does not start with a byte order mark")
	}
	records, err := csv.NewReader(bytes.NewReader(body)).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(records[0], auditColumns) || len(records) != len(all)+1 {
		t.Fatalf("the CSV has the columns %v and %d records, want %v and %d", records[0], len(records)-1,
			auditColumns, len(all))
	}
	for i, r := range records[1:] {
		e := all[i]
		var metadata map[string]any
		if err := json.Unmarshal([]byte(r[13]), &metadata); err != nil {
			t.Errorf("record %d's metadata %q: %v", i, r[13], err)
		}
		agent := e.UserAgent
		if strings.HasPrefix(agent, "=") {
			agent = "'" + agent
		}
		want := []string{e.ID, e.CreatedAt.Format(time.RFC3339Nano), e.Action, e.Result, e.ActorUserID, e.ActorName,
			e.ActorTokenID, e.SubjectKind, e.SubjectID, e.ProjectID, e.IP, agent, e.RequestID}
		if !slices.Equal(r[:13], want) || !mapsEqualJSON(metadata, e.Metadata) {
			t.Errorf("record %d is %q, want %q and the metadata %v", i, r, want, e.Metadata)
		}
	}
	if !bytes.Contains(res.body, []byte(`'=HYPERLINK(""https://example.com"")`)) {
		t.Errorf("the CSV does not guard the user agent that starts a formula")
	}

	res = call(h, http.MethodGet, auditLogPath(a.ws)+"/export?format=jsonl", nil, a.owner.header(false))
	if res.status != http.StatusOK || res.header.Get("Content-Type") != "application/jsonl" ||
		res.header.Get("Content-Disposition") != "attachment; filename="+slug+"-audit-log.jsonl" {
		t.Fatalf("the JSON Lines export: %d %v", res.status, res.header)
	}
	if got := jsonLines(t, res.body); !itemsEqual(got, all) {
		t.Errorf("the JSON Lines export holds %v, want the list's %v", got, all)
	}

	res = call(h, http.MethodGet, auditLogPath(a.ws)+"/export?format=jsonl&project="+a.harbour.ID+
		"&from=2025-01-01T00:00:00Z", nil, a.owner.header(false))
	if got, want := auditIDs(jsonLines(t, res.body)), auditIDs(readAuditLog(t, h, a.owner, a.ws,
		url.Values{"project": {a.harbour.ID}}, 200)); res.status != http.StatusOK || len(want) != 2 ||
		!slices.Equal(got, want) {
		t.Errorf("the export of the harbour: %d, %v, want %v", res.status, got, want)
	}

	// More entries than a page of the export's reads.
	if _, err := a.d.Admin(t).Exec(t.Context(), `INSERT INTO audit_entry (id, workspace_id, action, result, metadata,
		created_at) SELECT gen_random_uuid(), $1, 'project.purge', 'success', '{}',
		'2024-01-01T00:00:00Z'::timestamptz + make_interval(secs => n) FROM generate_series(1, 2500) n`,
		decode(t, ids.Workspace, a.ws)); err != nil {
		t.Fatal(err)
	}
	all = readAuditLog(t, h, a.owner, a.ws, nil, 200)
	res = call(h, http.MethodGet, auditLogPath(a.ws)+"/export?format=jsonl", nil, a.owner.header(false))
	if got := jsonLines(t, res.body); len(all) < 2500 || !itemsEqual(got, all) {
		t.Errorf("an export of %d entries holds %d, or not as the list does", len(all), len(got))
	}
}

// TestAuditLogExportStops checks that an export whose user may no longer
// read the audit log once its answer has begun, as an admin demoted since, or
// whose session has ended since, as once its user signs out, ends the answer
// by aborting it, rather than ending it as if it were whole, and has written
// no entry.
func TestAuditLogExportStops(t *testing.T) {
	t.Parallel()
	s, d, owner, ws := inviteServer(t, "open", nil)
	ada := newNamedAccount(t, s.main, "ada@example.com", "Ada")
	join(t, d, ada, ws, "admin")
	createProject(t, s.main, owner, ws, "Harbour")
	// stops checks that the export e, of the session of si, ends its answer
	// by aborting it, once it has written its columns alone.
	stops := func(name string, e *workspace.AuditExport, si signedIn) {
		t.Helper()
		w := httptest.NewRecorder()
		r := httptest.NewRequestWithContext(t.Context(), http.MethodGet, auditLogPath(ws)+"/export", nil)
		aborted := func() (v any) {
			defer func() { v = recover() }()
			serveAuditExport(e, auditFormatCSV, sessionCheck(s.accounts, secret.New(si.cookie.Value)),
				slog.New(slog.DiscardHandler)).Body(humatest.NewContext(nil, r, w))
			return nil
		}()
		if aborted != http.ErrAbortHandler {
			t.Errorf("%s: the export ended with %v, want it aborted", name, aborted)
		}
		if got := w.Body.String(); got != "\uFEFF"+strings.Join(auditColumns, ",")+"\r\n" {
			t.Errorf("%s: the aborted export wrote %q, want its columns alone", name, got)
		}
	}

	e, err := s.workspaces.ExportAuditLog(t.Context(), decode(t, ids.User, ada.body.UserID),
		decode(t, ids.Workspace, ws), workspace.AuditFilter{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := d.Admin(t).Exec(t.Context(), "UPDATE membership SET role = 'editor' WHERE workspace_id = $1 "+
		"AND user_id = $2", decode(t, ids.Workspace, ws), decode(t, ids.User, ada.body.UserID)); err != nil {
		t.Fatal(err)
	}
	stops("an admin demoted since", e, ada)

	// The owner may still read the log, but the session that began the
	// export has ended, as a stolen one that its user revokes.
	e, err = s.workspaces.ExportAuditLog(t.Context(), decode(t, ids.User, owner.body.UserID),
		decode(t, ids.Workspace, ws), workspace.AuditFilter{})
	if err != nil {
		t.Fatal(err)
	}
	if res := call(s.main, http.MethodPost, logoutPath, nil, owner.header(true)); res.status != http.StatusNoContent {
		t.Fatalf("sign the owner out: %d %s", res.status, res.body)
	}
	stops("a session that has ended since", e, owner)
}

// stalledWriter is the ResponseWriter of a connection whose client keeps it
// open but takes nothing of the answer past its first write: a write after
// it fails as a net.Conn's does once its deadline has passed, and records a
// write without a deadline of about auditWriteTimeout ahead.
type stalledWriter struct {
	header    http.Header
	body      bytes.Buffer
	deadline  time.Time
	undated   int
	deadlines int
}

func (w *stalledWriter) Header() http.Header { return w.header }

func (w *stalledWriter) WriteHeader(int) {}

func (w *stalledWriter) Write(p []byte) (int, error) {
	if until := time.Until(w.deadline); until <= 0 || until > auditWriteTimeout {
		w.undated++
	}
	if w.body.Len() > 0 {
		return 0, os.ErrDeadlineExceeded
	}
	return w.body.Write(p)
}

func (w *stalledWriter) SetWriteDeadline(t time.Time) error {
	w.deadline = t
	w.deadlines++
	return nil
}

// TestAuditLogExportStalled checks that an export whose client keeps the
// connection open but stops reading gives each write a deadline, through
// the wrapper of the server's middleware, which ends the answer, by aborting
// it, once a write cannot finish by it, rather than hold the handler
// forever, and that the answer closes its connection, which keeps the
// deadline of its last write.
func TestAuditLogExportStalled(t *testing.T) {
	t.Parallel()
	s, _, owner, ws := inviteServer(t, "open", nil)
	createProject(t, s.main, owner, ws, "Harbour")
	e, err := s.workspaces.ExportAuditLog(t.Context(), decode(t, ids.User, owner.body.UserID),
		decode(t, ids.Workspace, ws), workspace.AuditFilter{})
	if err != nil {
		t.Fatal(err)
	}
	w := &stalledWriter{header: http.Header{}}
	r := httptest.NewRequestWithContext(t.Context(), http.MethodGet, auditLogPath(ws)+"/export", nil)
	aborted := func() (v any) {
		defer func() { v = recover() }()
		serveAuditExport(e, auditFormatCSV, sessionCheck(s.accounts, secret.New(owner.cookie.Value)),
			slog.New(slog.DiscardHandler)).Body(humatest.NewContext(nil, r, middleware.NewWrapResponseWriter(w, 1)))
		return nil
	}()
	if aborted != http.ErrAbortHandler {
		t.Errorf("the stalled export ended with %v, want it aborted", aborted)
	}
	if got := w.body.String(); got != "\uFEFF"+strings.Join(auditColumns, ",")+"\r\n" {
		t.Errorf("the stalled export wrote %q, want its columns alone", got)
	}
	if w.deadlines < 2 || w.undated != 0 {
		t.Errorf("the export set %d deadlines, and wrote %d times without one, want one before each of its 2 "+
			"writes", w.deadlines, w.undated)
	}
	if got := w.header.Get("Connection"); got != "close" {
		t.Errorf("the export's Connection is %q, want close", got)
	}
}

// slowWriter is the ResponseWriter of a connection whose client takes the
// whole answer, however slowly: it records the largest write, and each write
// with no deadline set since the write before.
type slowWriter struct {
	header  http.Header
	body    bytes.Buffer
	dated   bool
	largest int
	undated int
}

func (w *slowWriter) Header() http.Header { return w.header }

func (w *slowWriter) WriteHeader(int) {}

func (w *slowWriter) Write(p []byte) (int, error) {
	if !w.dated {
		w.undated++
	}
	w.dated = false
	w.largest = max(w.largest, len(p))
	return w.body.Write(p)
}

func (w *slowWriter) SetWriteDeadline(time.Time) error {
	w.dated = true
	return nil
}

// TestAuditLogExportSlow checks that an export writes a page larger than
// auditWriteChunk a chunk at a time, each with a deadline of its own, so that
// a client that takes the answer slowly, but takes it, has auditWriteTimeout
// for each chunk rather than for a whole page, and is given the whole file.
func TestAuditLogExportSlow(t *testing.T) {
	t.Parallel()
	s, d, owner, ws := inviteServer(t, "open", nil)
	if _, err := d.Admin(t).Exec(t.Context(), `INSERT INTO audit_entry (id, workspace_id, action, result, metadata,
		created_at) SELECT gen_random_uuid(), $1, 'project.purge', 'success',
		jsonb_build_object('note', repeat('x', 500)), '2024-01-01T00:00:00Z'::timestamptz + make_interval(secs => n)
		FROM generate_series(1, 300) n`, decode(t, ids.Workspace, ws)); err != nil {
		t.Fatal(err)
	}
	e, err := s.workspaces.ExportAuditLog(t.Context(), decode(t, ids.User, owner.body.UserID),
		decode(t, ids.Workspace, ws), workspace.AuditFilter{})
	if err != nil {
		t.Fatal(err)
	}
	w := &slowWriter{header: http.Header{}}
	r := httptest.NewRequestWithContext(t.Context(), http.MethodGet, auditLogPath(ws)+"/export", nil)
	serveAuditExport(e, auditFormatJSONL, sessionCheck(s.accounts, secret.New(owner.cookie.Value)),
		slog.New(slog.DiscardHandler)).Body(humatest.NewContext(nil, r, middleware.NewWrapResponseWriter(w, 1)))
	if got := len(jsonLines(t, w.body.Bytes())); got < 300 {
		t.Errorf("the export holds %d entries, want the 300 made and the workspace's own", got)
	}
	if w.body.Len() <= 3*auditWriteChunk || w.largest > auditWriteChunk || w.undated != 0 {
		t.Errorf("the export wrote %d bytes, at most %d at once, %d times without a deadline of its own, want "+
			"more than 3 chunks of %d, none larger, each with one", w.body.Len(), w.largest, w.undated,
			auditWriteChunk)
	}
}

// TestAuditCursorZeroTime checks that a cursor of an entry made at the zero
// time.Time, which only a row written outside audit.Record holds, is the key
// of that entry, rather than refused, or taken for the first page's.
func TestAuditCursorZeroTime(t *testing.T) {
	t.Parallel()
	id := ids.New()
	cursor, err := api.EncodeCursor(auditKey{ID: id.String()})
	if err != nil {
		t.Fatal(err)
	}
	key, err := auditCursor(cursor)
	if want := (workspace.AuditKey{ID: id, Set: true}); err != nil || key != want {
		t.Errorf("the cursor of an entry of the zero time is %+v, %v, want %+v", key, err, want)
	}
}

// TestAuditLogExportNeedsFeature checks that, on a hosted server, the export
// needs the audit_export feature of the workspace's plan (PRD FR-TEN-08,
// FR-ENT-01): a free workspace's owner is refused it with 403
// feature_unavailable, which names the feature and links to the plans, while
// they still list the log, and a workspace of a plan with the feature
// exports it.
func TestAuditLogExportNeedsFeature(t *testing.T) {
	t.Parallel()
	s, d, owner, ws := inviteServer(t, "open", hostedEntitlements)
	if plan := planOf(t, d, decode(t, ids.Workspace, ws)); plan != entitlements.Free {
		t.Fatalf("the workspace has the plan %s, want free", plan)
	}
	res := call(s.main, http.MethodGet, auditLogPath(ws)+"/export", nil, owner.header(false))
	wantCode(t, "a free workspace's export", res, http.StatusForbidden, api.CodeFeatureUnavailable)
	var env struct {
		Error struct {
			Details struct {
				Feature    string `json:"feature"`
				UpgradeURL string `json:"upgrade_url"`
			} `json:"details"`
		} `json:"error"`
	}
	if err := json.Unmarshal(res.body, &env); err != nil || env.Error.Details.Feature != "audit_export" ||
		env.Error.Details.UpgradeURL != "https://storycreep.example.com/pricing" {
		t.Errorf("the refusal's details: %s", res.body)
	}
	if res := call(s.main, http.MethodGet, auditLogPath(ws), nil, owner.header(false)); res.status != http.StatusOK {
		t.Errorf("a free workspace's list: %d %s", res.status, res.body)
	}
	for _, p := range entitlements.Default().Plans() {
		if !p.Has(entitlements.AuditExport) {
			continue
		}
		if _, err := d.Admin(t).Exec(t.Context(), "UPDATE workspace SET plan_key = $1 WHERE id = $2", p.Key,
			decode(t, ids.Workspace, ws)); err != nil {
			t.Fatal(err)
		}
		if res := call(s.main, http.MethodGet, auditLogPath(ws)+"/export", nil, owner.header(false)); res.status !=
			http.StatusOK {
			t.Errorf("an export of a workspace of the plan %s: %d %s", p.Key, res.status, res.body)
		}
	}
}

// jsonLines returns the entries of a JSON Lines file, each line of which
// must be one.
func jsonLines(t *testing.T, body []byte) []auditItem {
	t.Helper()
	var out []auditItem
	sc := bufio.NewScanner(bytes.NewReader(body))
	sc.Buffer(nil, 1<<20)
	for sc.Scan() {
		var e auditItem
		dec := json.NewDecoder(bytes.NewReader(sc.Bytes()))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&e); err != nil {
			t.Fatalf("the line %q: %v", sc.Text(), err)
		}
		out = append(out, e)
	}
	if !bytes.HasSuffix(body, []byte("\n")) && len(body) > 0 {
		t.Errorf("the JSON Lines file does not end with a line feed")
	}
	return out
}

// itemsEqual reports whether a and b hold the same entries, in one order,
// as JSON writes them.
func itemsEqual(a, b []auditItem) bool {
	ja, errA := json.Marshal(a)
	jb, errB := json.Marshal(b)
	return errA == nil && errB == nil && bytes.Equal(ja, jb)
}

// mapsEqualJSON reports whether a and b encode as the same JSON.
func mapsEqualJSON(a, b map[string]any) bool {
	ja, errA := json.Marshal(a)
	jb, errB := json.Marshal(b)
	return errA == nil && errB == nil && bytes.Equal(ja, jb)
}
