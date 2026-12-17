package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"mime"
	"net/http"
	"reflect"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/account"
	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/csvfile"
	"github.com/CyberCute-Studio/storycreep/server/internal/entitlements"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
	"github.com/CyberCute-Studio/storycreep/server/internal/workspace"
)

// auditActionParam is the action that a filter of the audit log keeps.
type auditActionParam string

// Schema gives huma the filter's enum (huma.SchemaProvider): the actions that
// a workspace's audit log holds (audit.WorkspaceActions), so that the
// document lists them, and a value of none of them, as an action of no
// workspace, as a sign-in, is answered with 422 validation_failed. A release
// may add to them, as a request's enum may gain values.
func (auditActionParam) Schema(huma.Registry) *huma.Schema {
	actions := audit.WorkspaceActions()
	enum := make([]any, len(actions))
	for i, a := range actions {
		enum[i] = string(a)
	}
	return &huma.Schema{Type: huma.TypeString, Enum: enum}
}

// AuditFilterParams are the filters of the audit log's list and export (PRD
// FR-TEN-08), each of which keeps every entry when it is left out. Its name
// is exported so that huma reads it where it is embedded.
type AuditFilterParams struct {
	Actor   string           `query:"actor" doc:"The ID of an account, usr_…: keeps the entries of what it did, with a session or with one of its API tokens, whether or not it is still a member, or still exists"`
	Action  auditActionParam `query:"action" doc:"An action of the audit log, as project.create: keeps the entries of the action. Only the actions of a workspace are listed, as a sign-in belongs to none."`
	Project string           `query:"project" doc:"The ID of a project of the workspace, prj_…, in its trash or deleted for good too: keeps the entries of the project, those whose subject it is, as its creation and its deletion, and those whose metadata's project_id names it, as a grant on it, the creation or the revocation of an API token narrowed to it, or a release of it, but not a refused use of such a token, whose metadata names no project"`
	From    auditTimeParam   `query:"from" doc:"A time, as RFC 3339 writes it, with its offset from UTC, as 2026-12-01T00:00:00Z: keeps the entries made at it or later, to the nanosecond, although an entry's time is to the microsecond"`
	To      auditTimeParam   `query:"to" doc:"A time, as for from: keeps the entries made before it, so that a range of days is from the first day's midnight to the midnight after the last"`
}

// auditTimeParam is a time of a filter of the audit log, from or to, and
// whether the request gave it, so that a time that it gives is a filter
// whatever time it is, as 0001-01-01T00:00:00Z, the zero time.Time, before
// which to keeps no entry (huma.ParamWrapper, huma.ParamReactor).
type auditTimeParam struct {
	value time.Time
	set   bool
}

// Schema gives huma the schema of a time, as for a time.Time parameter
// (huma.SchemaProvider).
func (auditTimeParam) Schema(r huma.Registry) *huma.Schema {
	return huma.SchemaFromType(r, reflect.TypeFor[time.Time]())
}

// Receiver returns the time that huma parses the parameter into.
func (p *auditTimeParam) Receiver() reflect.Value {
	return reflect.ValueOf(&p.value).Elem()
}

// OnParamSet records whether the request gave the parameter.
func (p *auditTimeParam) OnParamSet(set bool, _ any) {
	p.set = set
}

// time returns the time that the request gave, or nil if it gave none.
func (p auditTimeParam) time() *time.Time {
	if !p.set {
		return nil
	}
	return &p.value
}

// filter returns the filter that p asks for, or the error of an ID that is
// not of its kind. An ID of the zero UUID, which no entity has, is no filter,
// as with every filter of an ID (optionalID).
func (p AuditFilterParams) filter() (workspace.AuditFilter, error) {
	f := workspace.AuditFilter{Action: audit.Action(p.Action), From: p.From.time(), To: p.To.time()}
	var err error
	if f.ActorID, err = optionalID(ids.User, p.Actor); err != nil {
		return workspace.AuditFilter{}, err
	}
	if f.ProjectID, err = optionalID(ids.Project, p.Project); err != nil {
		return workspace.AuditFilter{}, err
	}
	return f, nil
}

type auditLogInput struct {
	WorkspaceID string `path:"workspace_id" doc:"The workspace's ID"`
	AuditFilterParams
	api.PageParams
}

type auditLogOutput struct {
	Body api.Page[auditEntryBody]
}

type auditExportInput struct {
	WorkspaceID string `path:"workspace_id" doc:"The workspace's ID"`
	Format      string `query:"format" enum:"csv,jsonl" default:"csv" doc:"The format of the file: csv, as RFC 4180 has it, in UTF-8 with a byte order mark, or jsonl, JSON Lines, the lossless format. Without it, csv."`
	AuditFilterParams
}

// The formats of the audit log's export, and their media types.
const (
	auditFormatCSV   = "csv"
	auditFormatJSONL = "jsonl"
	jsonLinesType    = "application/jsonl"
)

// auditEntryBody is an entry of a workspace's audit log, as its list and its
// export's JSON Lines show it, and as its CSV's columns name its fields.
type auditEntryBody struct {
	ID           string        `json:"id" doc:"The entry's ID, a UUID"`
	CreatedAt    time.Time     `json:"created_at" doc:"When the change that it records began, by the database's clock, to the microsecond, as the list's order and the from and to filters read it"`
	Action       string        `json:"action" doc:"What was done, as project.create: one of the actions that the action filter lists, or one that a later release adds, as a client that shows it must expect"`
	Result       string        `json:"result" doc:"How it ended: success, failure, for an attempt that did not happen, as a password change with a wrong password, or denied, for a refusal for want of a permission, as an API token's use"`
	ActorUserID  string        `json:"actor_user_id,omitempty" doc:"The account that did it, usr_…, unless nobody did, as for a job's run"`
	ActorName    string        `json:"actor_name,omitempty" doc:"The display name of the account that did it, as the account has it now, unless nobody did, or the account no longer exists"`
	ActorTokenID string        `json:"actor_token_id,omitempty" doc:"The API token that the account did it with, tok_…, if it used one"`
	SubjectKind  string        `json:"subject_kind,omitempty" doc:"The kind of what it was done to, as project or membership, if the entry names it"`
	SubjectID    string        `json:"subject_id,omitempty" doc:"The ID of what it was done to, of its kind, as prj_…"`
	ProjectID    string        `json:"project_id,omitempty" doc:"The project that the entry is of, prj_…, as the project filter keeps it: its subject, if that is a project, or the project that its metadata names"`
	IP           string        `json:"ip,omitempty" doc:"The IP address that it was asked from, if it is known"`
	UserAgent    string        `json:"user_agent,omitempty" doc:"The User-Agent header of the request that asked for it, if it had one, of at most 512 bytes"`
	RequestID    string        `json:"request_id,omitempty" doc:"The ID of the request that did it, as its X-Request-Id header and the server's log name it"`
	Metadata     auditMetadata `json:"metadata" doc:"What else the entry says, by its action, which names people by their IDs alone, never by their names or email addresses (PRD §9.6)"`
}

// auditMetadata is an entry's metadata, a JSON object as the database holds
// it, which is written as it is, so that its numbers keep every digit.
type auditMetadata json.RawMessage

// Schema gives huma the schema of a JSON object of any members
// (huma.SchemaProvider).
func (auditMetadata) Schema(huma.Registry) *huma.Schema {
	return &huma.Schema{Type: huma.TypeObject, AdditionalProperties: true}
}

// MarshalJSON writes the metadata as it is.
func (m auditMetadata) MarshalJSON() ([]byte, error) {
	if len(m) == 0 {
		return []byte("{}"), nil
	}
	return m, nil
}

// newAuditEntryBody returns the entry e as the API shows it.
func newAuditEntryBody(e workspace.AuditEntry) auditEntryBody {
	b := auditEntryBody{ID: e.ID.String(), CreatedAt: e.At, Action: string(e.Action), Result: string(e.Result),
		ActorName: e.ActorName, UserAgent: e.UserAgent, RequestID: e.RequestID, Metadata: auditMetadata(e.Metadata)}
	var none ids.UUID
	if e.ActorUserID != none {
		b.ActorUserID = ids.Encode(ids.User, e.ActorUserID)
	}
	if e.ActorTokenID != none {
		b.ActorTokenID = ids.Encode(ids.APIToken, e.ActorTokenID)
	}
	if e.SubjectID != none {
		b.SubjectKind, b.SubjectID = e.SubjectKind, audit.SubjectID(e.SubjectKind, e.SubjectID)
	}
	if e.ProjectID != none {
		b.ProjectID = ids.Encode(ids.Project, e.ProjectID)
	}
	if e.IP.IsValid() {
		b.IP = e.IP.String()
	}
	return b
}

// auditColumns are the columns of the export's CSV, its first record, which
// are the JSON's names of an entry's fields, in their order.
var auditColumns = []string{"id", "created_at", "action", "result", "actor_user_id", "actor_name", "actor_token_id",
	"subject_kind", "subject_id", "project_id", "ip", "user_agent", "request_id", "metadata"}

// writeAuditCSV writes the entry b to buf as a record of the export's CSV,
// each text cell guarded, so that a spreadsheet evaluates none, as a user
// agent or a display name that a client chose could otherwise start a
// formula (csvfile.Guard).
func writeAuditCSV(buf *bytes.Buffer, b auditEntryBody) error {
	metadata, err := b.Metadata.MarshalJSON()
	if err != nil {
		return err
	}
	fields := []string{b.ID, b.CreatedAt.Format(time.RFC3339Nano), b.Action, b.Result, b.ActorUserID, b.ActorName,
		b.ActorTokenID, b.SubjectKind, b.SubjectID, b.ProjectID, b.IP, b.UserAgent, b.RequestID, string(metadata)}
	for i, f := range fields {
		fields[i] = csvfile.Guard(f)
	}
	csvfile.WriteRecord(buf, fields)
	return nil
}

// writeAuditJSONLine writes the entry b to buf as a line of the export's JSON
// Lines, without escaping what HTML would need.
func writeAuditJSONLine(buf *bytes.Buffer, b auditEntryBody) error {
	enc := json.NewEncoder(buf)
	enc.SetEscapeHTML(false)
	return enc.Encode(b)
}

// auditKey is the key of the audit log that its pages' cursors hold
// (workspace.AuditKey): when the entry was made, in UTC, and its UUID in its
// text form, as the notification centre's key holds them.
type auditKey struct {
	At time.Time `json:"at"`
	ID string    `json:"id"`
}

// auditCursor returns the key that cursor, a next_cursor of the audit log,
// holds, whatever time it is, the zero time.Time too, or the zero key, before
// the newest entry, for the empty cursor of the first page. A cursor that
// holds no key, or not in the form that the server writes, its UUID in its
// canonical text and its time in UTC, is answered with invalid_cursor.
func auditCursor(cursor string) (workspace.AuditKey, error) {
	if cursor == "" {
		return workspace.AuditKey{}, nil
	}
	key, err := api.DecodeCursor[auditKey](cursor)
	if err != nil {
		return workspace.AuditKey{}, err
	}
	if key.At.Location() != time.UTC {
		return workspace.AuditKey{}, api.NewError(api.CodeInvalidCursor)
	}
	out := workspace.AuditKey{At: key.At, Set: true}
	if err := cursorUUIDs(cursorUUID{key.ID, &out.ID}); err != nil {
		return workspace.AuditKey{}, err
	}
	return out, nil
}

// auditLogDoc says, in the description of the routes of the audit log, who
// reads it, and what the filters keep.
const auditLogDoc = " The audit log holds an entry of each event of the workspace that PRD FR-TEN-07 lists, as a " +
	"member's role change, an invitation, a project's creation or deletion, a release, an export, and a refused " +
	"use of an API token, which nothing changes, and which the instance keeps for as long as its " +
	"STORYCREEP_AUDIT_RETENTION_DAYS says, 365 days by default. The events that belong to no workspace, as a " +
	"sign-in, are in no workspace's log. Only an owner or an admin of the workspace reads it (§5.6), whatever " +
	"grants they have on its projects, and anyone else with a role in it is answered with 403 insufficient_role. " +
	"Each entry holds the IP address and the user agent that it was asked from, and its actor's display name, " +
	"which are personal data. actor, action, project, from, and to narrow it, each left out keeping every entry. " +
	"An ID of the wrong kind is answered with 400 invalid_id, and a time without its offset from UTC with 422 " +
	"validation_failed." + notFoundDoc

// registerAuditLog registers the routes of a workspace's audit log: its list
// and its export (PRD FR-TEN-08), whose session accounts checks again before
// each page. A failure of the export once its answer has begun is logged with
// log.
func registerAuditLog(m *api.Mux, workspaces *workspace.Service, accounts *account.Service, log *slog.Logger) {
	api.Register(m, api.ViewAuditLog, huma.Operation{
		OperationID: "listAuditLog",
		Method:      http.MethodGet,
		Path:        "/api/v1/workspaces/{workspace_id}/audit-log",
		Summary:     "List a workspace's audit log",
		Description: "Lists the entries of the workspace's audit log that the filters keep, newest first, by when " +
			"each was made and then by its ID, a page at a time (PRD FR-TEN-08 AC1). Each entry that the log " +
			"holds as the first page is read is on exactly one page, as entries are added: an entry made after " +
			"a page was read is newer than every entry on it, so a later page, which holds older ones, never " +
			"shows it. An entry has the time at which its change began, so one whose change was still under way " +
			"as a page was read shows on a later page if it is older than every entry on that page, and else on " +
			"none, as one made after the read; a list read again from its first page shows it." + auditLogDoc +
			sessionAuthDoc,
		Tags: []string{"Audit log"},
	}, func(ctx context.Context, in *auditLogInput) (*auditLogOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		id, err := ids.Decode(ids.Workspace, in.WorkspaceID)
		if err != nil {
			return nil, err
		}
		f, err := in.filter()
		if err != nil {
			return nil, err
		}
		after, err := auditCursor(in.Cursor)
		if err != nil {
			return nil, err
		}
		entries, err := workspaces.AuditLog(ctx, cur.session.UserID, id, f, after, in.Fetch())
		if err != nil {
			return nil, auditLogError(err)
		}
		page, err := api.NewPage(in.PageParams, entries, func(e workspace.AuditEntry) auditKey {
			return auditKey{At: e.At, ID: e.ID.String()}
		})
		if err != nil {
			return nil, err
		}
		out := &auditLogOutput{Body: api.Page[auditEntryBody]{Items: make([]auditEntryBody, len(page.Items)),
			NextCursor: page.NextCursor}}
		for i, e := range page.Items {
			out.Body.Items[i] = newAuditEntryBody(e)
		}
		return out, nil
	}, api.SessionOnly())

	header := func(doc string) *huma.Header {
		return &huma.Header{Schema: &huma.Schema{Type: huma.TypeString, Description: doc}}
	}
	file := func() *huma.MediaType {
		return &huma.MediaType{Schema: &huma.Schema{Type: huma.TypeString, Format: "binary"}}
	}
	api.Register(m, api.ViewAuditLog, huma.Operation{
		OperationID: "exportAuditLog",
		Method:      http.MethodGet,
		Path:        "/api/v1/workspaces/{workspace_id}/audit-log/export",
		Summary:     "Export a workspace's audit log",
		Description: "Returns the entries of the workspace's audit log that the filters keep, newest first, as the " +
			"list orders them, as a CSV or a JSON Lines file (PRD FR-TEN-08). The server reads them a page of " +
			"1,000 at a time, and writes each page before it reads the next, so that it never holds the whole " +
			"range (AC2); an entry made after the export began is not in it, nor, unless a later page reaches its " +
			"time, one whose change was still under way as the export began. The CSV, whose records end with CRLF, " +
			"has a record of each entry, after a first record of its columns, the JSON's names of an entry's " +
			"fields, in the order of the list's: id, created_at, action, result, actor_user_id, actor_name, " +
			"actor_token_id, subject_kind, subject_id, project_id, ip, user_agent, request_id, and metadata, a " +
			"JSON object; a single quote is written at the start of a cell, and after each semicolon, carriage " +
			"return, or line feed within one, wherever what follows, past any double quotes, starts with =, +, -, " +
			"@, or a tab, so that a spreadsheet shows it as text and never evaluates it, as for a text export. The " +
			"JSON Lines file has a line of each entry, an object as the list's items are, and is not altered. " +
			"Content-Disposition names the file, as an attachment. The export needs the audit_export feature of " +
			"the workspace's plan, which every workspace of a self-hosted instance has, or is answered with 403 " +
			"feature_unavailable, whose details.feature names it. The session, the user's account and role, and the " +
			"plan's audit_export are checked again before each page, and an export whose session has ended, as " +
			"once its user signs out everywhere or changes their password, whose user may no longer read the log, " +
			"as once they are demoted or their account is suspended, whose workspace's plan no longer has the " +
			"feature, whose read fails, or whose client takes less than 32 KiB more of it in a minute, ends its " +
			"answer early, by closing the connection, so that a file cut short is never taken for a whole one. " +
			"The connection is closed once the answer ends." + auditLogDoc + sessionAuthDoc,
		Tags: []string{"Audit log"},
		Responses: map[string]*huma.Response{"200": {
			Description: "The entries, as a CSV or a JSON Lines file",
			Headers: map[string]*huma.Header{
				"Content-Disposition":    header("attachment, with the file's name: the workspace's slug and audit-log, as harbour-audit-log.csv"),
				"X-Content-Type-Options": header("nosniff"),
			},
			Content: map[string]*huma.MediaType{csvType: file(), jsonLinesType: file()},
		}},
	}, func(ctx context.Context, in *auditExportInput) (*huma.StreamResponse, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		id, err := ids.Decode(ids.Workspace, in.WorkspaceID)
		if err != nil {
			return nil, err
		}
		f, err := in.filter()
		if err != nil {
			return nil, err
		}
		e, err := workspaces.ExportAuditLog(ctx, cur.session.UserID, id, f)
		if err != nil {
			return nil, auditLogError(err)
		}
		return serveAuditExport(e, in.Format, sessionCheck(accounts, cur.secret), log), nil
	}, api.SessionOnly(), api.RateLimit(api.BucketExport))
}

// errAuditWrite is what stops an export whose client no longer reads it.
var errAuditWrite = errors.New("httpserver: the client no longer reads the audit log's export")

// auditWriteTimeout is how long the export gives its client to take each
// auditWriteChunk that it writes, and the end of the answer, once it has
// written the last: a client that keeps its connection open but takes less
// than a chunk more of the answer in that time ends it, as one that has
// gone does.
const auditWriteTimeout = time.Minute

// auditWriteChunk is the most that the export writes under one deadline: a
// page of 1,000 entries is far more, which a client that reads slowly, but
// reads, could take for longer than auditWriteTimeout.
const auditWriteChunk = 32 << 10

// sessionCheck returns a check of the session whose secret is value, which
// returns account.ErrNoSession once the session has ended: once it is revoked,
// as its user signing out everywhere revokes it, once a change of the
// password has given it another secret or revoked it, or once its account is
// no longer active (PRD FR-AUTH-02), as the realtime socket checks its
// session again.
func sessionCheck(accounts *account.Service, value secret.Value) func(context.Context) error {
	return func(ctx context.Context) error {
		_, err := accounts.Session(ctx, value)
		return err
	}
}

// serveAuditExport answers with the export e as a file of the format, csv or
// jsonl, which the route's enum holds to those, writing each page that e
// reads as it reads it, once check, the check of the request's session
// (sessionCheck), finds that it still holds. It writes a page
// auditWriteChunk at a time, each with a deadline of auditWriteTimeout, as
// the server's own timeouts end at the request's headers, so that a client
// that stops reading holds the handler no longer than that; net/http leaves
// the last deadline on the connection, so the answer closes it
// (Connection: close) rather than keep it for another request. Once the
// status is sent, a failure can only end the answer, which it does by
// aborting the connection, so that the client sees a broken answer rather
// than a file that looks whole; a failure other than the client's own is
// logged with log.
func serveAuditExport(e *workspace.AuditExport, format string, check func(context.Context) error,
	log *slog.Logger) *huma.StreamResponse {
	contentType, write := csvType+"; charset=utf-8", writeAuditCSV
	if format == auditFormatJSONL {
		contentType, write = jsonLinesType, writeAuditJSONLine
	}
	disposition := mime.FormatMediaType("attachment",
		map[string]string{"filename": e.Slug + "-audit-log." + format})
	return &huma.StreamResponse{Body: func(hc huma.Context) {
		hc.SetHeader("Content-Type", contentType)
		hc.SetHeader("Content-Disposition", disposition)
		hc.SetHeader("X-Content-Type-Options", "nosniff")
		head := hc.Method() == http.MethodHead
		if !head {
			hc.SetHeader("Connection", "close")
		}
		hc.SetStatus(http.StatusOK)
		if head {
			return
		}
		ctx := hc.Context()
		w := hc.BodyWriter()
		// A writer without a connection, as a test's, takes no deadline, and
		// needs none.
		extend := func() {}
		if rw, ok := w.(http.ResponseWriter); ok {
			rc := http.NewResponseController(rw)
			extend = func() { _ = rc.SetWriteDeadline(time.Now().Add(auditWriteTimeout)) }
		}
		send := func(buf *bytes.Buffer) error {
			for p := buf.Bytes(); len(p) > 0; {
				n := min(len(p), auditWriteChunk)
				extend()
				if _, err := w.Write(p[:n]); err != nil {
					return errors.Join(errAuditWrite, err)
				}
				p = p[n:]
			}
			if f, ok := w.(http.Flusher); ok {
				extend()
				f.Flush()
			}
			return nil
		}
		var buf bytes.Buffer
		if format == auditFormatCSV {
			buf.WriteString(csvfile.BOM)
			csvfile.WriteRecord(&buf, auditColumns)
		}
		err := send(&buf)
		if err == nil {
			err = e.Each(ctx, func(page []workspace.AuditEntry) error {
				// The request's authentication read the session once, as it
				// began: one that has ended since, as a stolen one that its
				// user revokes, sends no more.
				if err := check(ctx); err != nil {
					return err
				}
				buf.Reset()
				for _, entry := range page {
					if err := write(&buf, newAuditEntryBody(entry)); err != nil {
						return err
					}
				}
				return send(&buf)
			})
		}
		if err == nil {
			// The end of the answer, which net/http writes once this returns.
			extend()
			return
		}
		if !errors.Is(err, errAuditWrite) && ctx.Err() == nil {
			// A user who may no longer read the log, a session that has
			// ended, or a plan without the export's feature is no failure of
			// the server's.
			level := slog.LevelError
			var feature *entitlements.FeatureError
			if errors.Is(err, workspace.ErrNotFound) || errors.Is(err, workspace.ErrInsufficientRole) ||
				errors.Is(err, workspace.ErrTwoFactorRequired) || errors.Is(err, account.ErrNoSession) ||
				errors.As(err, &feature) {
				level = slog.LevelInfo
			}
			log.Log(ctx, level, "the audit log's export stopped part of the way", "error", err)
		}
		panic(http.ErrAbortHandler)
	}}
}

// auditLogError returns the error that the API answers err with, an error of
// the audit log's routes: feature_unavailable for a plan without the
// export's feature, or else as for any operation of a workspace
// (workspaceError).
func auditLogError(err error) error {
	var feature *entitlements.FeatureError
	if errors.As(err, &feature) {
		return featureUnavailableError(feature)
	}
	return workspaceError(err)
}
