package errorreport

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"net/http/httptest"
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
// fields, each as its text, under the groups that were open as they were
// added, the error of its fields as the event's exception, and the IDs of
// its request, workspace, and user as its tags, with the server's version as
// its release, and production as its environment, unless SENTRY_ENVIRONMENT
// names another; that a field that is a nil pointer whose Error panics, or
// a number that JSON cannot hold, is written as its text, as the log writes
// it, in an event that encodes as JSON; and that it reports no record of a
// lower level.
//
// Verifies: NFR-OBS-04
func TestReportsErrorRecords(t *testing.T) {
	t.Setenv("SENTRY_ENVIRONMENT", "")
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
		e.Fingerprint[0] != "the build failed" || e.Release != "1.2.3" || e.Logger != "storycreep" ||
		e.Environment != "production" {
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
		"build.attempt":        "3",
		"build.project.id":     "prj_1",
		"build.project.boards": "4",
		"build.took":           "2s",
		"build.ok":             "false",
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

	// A nil pointer whose Error panics, which slog writes as <nil>, and a
	// number that is not finite, which encoding/json refuses, are written as
	// their text, and the event is reported, without an exception.
	tr.reset()
	var none *pgError
	log.ErrorContext(ctx, "the build's fields are odd", "error", error(none), "ratio", math.NaN())
	e = tr.only(t)
	if fields := e.Contexts["record"]; fields["build.error"] != "<nil>" || fields["build.ratio"] != "NaN" ||
		len(e.Exception) != 0 {
		t.Errorf("the event of the odd fields holds %v, exception %+v", fields, e.Exception)
	}
	if _, err := json.Marshal(e); err != nil {
		t.Errorf("the event of the odd fields does not encode as JSON: %v", err)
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

	// SENTRY_ENVIRONMENT names the events' environment.
	t.Setenv("SENTRY_ENVIRONMENT", "staging")
	tr.reset()
	staging, err := New(secret.New("https://public@sentry.example.com/42"), info, Options{Transport: tr})
	if err != nil {
		t.Fatal(err)
	}
	slog.New(staging.Handler(inner)).Error("the build failed")
	if e := tr.only(t); e.Environment != "staging" {
		t.Errorf("the event's environment with SENTRY_ENVIRONMENT=staging is %q", e.Environment)
	}
	staging.Close(context.Background())
}

// TestCloseEndsWithItsContext checks that Close, whose context ends while
// the service has yet to answer an event, returns once it ends, rather than
// as the SDK's own waits for the service would, and reports that not every
// event was sent.
//
// Verifies: NFR-OBS-04
func TestCloseEndsWithItsContext(t *testing.T) {
	received := make(chan struct{}, 1)
	service := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		// The server notices that the client went away only once it has
		// read the body.
		_, _ = io.Copy(io.Discard, r.Body)
		select {
		case received <- struct{}{}:
		default:
		}
		// The service never answers: the request ends once the reporter
		// stops waiting for it.
		<-r.Context().Done()
	}))
	defer service.Close()
	dsn := strings.Replace(service.URL, "http://", "http://public@", 1) + "/42"
	r, err := New(secret.New(dsn), version.Info{Version: "1.2.3"}, Options{})
	if err != nil {
		t.Fatal(err)
	}
	slog.New(r.Handler(recordingHandler{handled: new([]string)})).Error("the build failed")
	select {
	case <-received:
	case <-time.After(10 * time.Second):
		t.Fatal("the event was not sent to the service")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	start := time.Now()
	if r.Close(ctx) {
		t.Error("Close reported the event that the service did not answer as sent")
	}
	// The SDK alone would wait for its transport's send, 30 seconds.
	if took := time.Since(start); took > 5*time.Second {
		t.Errorf("Close took %v once its context ended after 200ms", took)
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
