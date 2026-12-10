package errorreport

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/getsentry/sentry-go"

	"github.com/CyberCute-Studio/storycreep/server/internal/logging"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
	"github.com/CyberCute-Studio/storycreep/server/internal/version"
)

// transport is a Sentry transport that keeps the events that it is sent.
type transport struct {
	mu     sync.Mutex
	events []*sentry.Event
}

func (tr *transport) Flush(time.Duration) bool              { return true }
func (tr *transport) FlushWithContext(context.Context) bool { return true }
func (tr *transport) Configure(sentry.ClientOptions)        {}
func (tr *transport) Close()                                {}

func (tr *transport) SendEvent(e *sentry.Event) {
	tr.mu.Lock()
	defer tr.mu.Unlock()
	tr.events = append(tr.events, e)
}

// sent returns the events that were sent.
func (tr *transport) sent() []*sentry.Event {
	tr.mu.Lock()
	defer tr.mu.Unlock()
	return tr.events
}

// reset forgets the events that were sent.
func (tr *transport) reset() {
	tr.mu.Lock()
	defer tr.mu.Unlock()
	tr.events = nil
}

// only returns the one event that was sent, or fails the test.
func (tr *transport) only(t *testing.T) *sentry.Event {
	t.Helper()
	es := tr.sent()
	if len(es) != 1 {
		t.Fatalf("%d events were sent, want one", len(es))
	}
	return es[0]
}

// pgError stands in for an error of a type of its own, as a database's.
type pgError struct{ code string }

func (e *pgError) Error() string {
	return "ERROR: the statement was cancelled (SQLSTATE " + e.code + ")"
}

// TestReportsErrorRecords checks that the handler of a Reporter hands each
// record to the handler that it wraps, and reports each of the error level
// as an event: the record's message, which is its fingerprint too, its
// fields, under the groups that were open as they were added, the error of
// its fields as the event's exception, and the IDs of its request,
// workspace, and user as its tags, with the server's version as its
// release; and that it reports no record of a lower level.
//
// Verifies: NFR-OBS-04
func TestReportsErrorRecords(t *testing.T) {
	tr := &transport{}
	info := version.Info{Version: "1.2.3"}
	r, err := New(secret.New("https://public@sentry.example.com/42"), info, Options{Transport: tr})
	if err != nil {
		t.Fatal(err)
	}
	var handled []string
	inner := recordingHandler{handled: &handled}
	log := slog.New(r.Handler(inner)).With("job", "snapshot_build").WithGroup("build")
	ctx := logging.WithUserID(logging.WithWorkspaceID(logging.WithRequestID(context.Background(), "req-1"),
		"ws_1"), "usr_1")

	log.WarnContext(ctx, "the build is slow", "seconds", 12)
	if len(tr.sent()) != 0 {
		t.Errorf("a warning was reported")
	}
	cause := &pgError{code: "57014"}
	log.ErrorContext(ctx, "the build failed", "error", fmt.Errorf("snapshot: read the draft: %w", cause),
		"attempt", 3, slog.Group("project", "id", "prj_1", "boards", 4), "took", 2*time.Second, "ok", false)
	e := tr.only(t)
	if e.Message != "the build failed" || e.Level != sentry.LevelError || len(e.Fingerprint) != 1 ||
		e.Fingerprint[0] != "the build failed" || e.Release != "1.2.3" || e.Logger != "storycreep" {
		t.Errorf("the event is %+v", e)
	}
	for k, want := range map[string]string{"request_id": "req-1", "workspace_id": "ws_1", "user_id": "usr_1"} {
		if e.Tags[k] != want {
			t.Errorf("the event's tag %s is %q, want %q", k, e.Tags[k], want)
		}
	}
	fields := e.Contexts["record"]
	for k, want := range map[string]any{
		"job":                  "snapshot_build",
		"build.error":          "snapshot: read the draft: ERROR: the statement was cancelled (SQLSTATE 57014)",
		"build.attempt":        int64(3),
		"build.project.id":     "prj_1",
		"build.project.boards": int64(4),
		"build.took":           "2s",
		"build.ok":             false,
	} {
		if fields[k] != want {
			t.Errorf("the event's field %s is %#v, want %#v", k, fields[k], want)
		}
	}
	if len(e.Exception) == 0 || e.Exception[len(e.Exception)-1].Value != fields["build.error"] {
		t.Errorf("the event's exception is %+v", e.Exception)
	}
	if len(handled) != 2 || handled[0] != "the build is slow" || handled[1] != "the build failed" {
		t.Errorf("the wrapped handler handled %v", handled)
	}

	// A record above the error level is fatal.
	tr.reset()
	log.Log(ctx, slog.LevelError+4, "the server cannot go on")
	if e := tr.only(t); e.Level != sentry.LevelFatal {
		t.Errorf("a record above the error level is reported at %s", e.Level)
	}
	if !r.Close(context.Background()) {
		t.Error("Close did not send what waited")
	}
}

// TestOffWithoutDSN checks that without a DSN there is no Reporter, whose
// handler is the one that it is given, and that reports nothing.
//
// Verifies: NFR-OBS-04
func TestOffWithoutDSN(t *testing.T) {
	r, err := New(secret.Value{}, version.Get(), Options{})
	if err != nil || r != nil {
		t.Fatalf("New without a DSN = %v, %v; want no reporter", r, err)
	}
	inner := recordingHandler{handled: new([]string)}
	if h := r.Handler(inner); h != slog.Handler(inner) {
		t.Errorf("the handler of no reporter is %T, want the one given", h)
	}
	if !r.Close(context.Background()) {
		t.Error("the Close of no reporter failed")
	}
	// The SDK's refusal, which may quote the DSN, is not repeated.
	if _, err := New(secret.New("ftp://s3cr3t@sentry.example.com/42"), version.Get(), Options{}); err == nil ||
		strings.Contains(err.Error(), "s3cr3t") {
		t.Errorf("New with a DSN that is none = %v", err)
	}
}

// recordingHandler records the messages of the records that it handles.
type recordingHandler struct{ handled *[]string }

func (h recordingHandler) Enabled(context.Context, slog.Level) bool { return true }
func (h recordingHandler) Handle(_ context.Context, r slog.Record) error {
	*h.handled = append(*h.handled, r.Message)
	return nil
}
func (h recordingHandler) WithAttrs([]slog.Attr) slog.Handler { return h }
func (h recordingHandler) WithGroup(string) slog.Handler      { return h }
