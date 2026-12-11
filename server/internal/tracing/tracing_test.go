package tracing

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/codes"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"go.opentelemetry.io/otel/trace/noop"
	collectortrace "go.opentelemetry.io/proto/otlp/collector/trace/v1"
	"google.golang.org/protobuf/proto"

	"github.com/CyberCute-Studio/storycreep/server/internal/version"
)

// The tests of this package set the process's tracer provider, so none of
// them runs in parallel.

// record makes the process's provider one that records each span that ends
// in the exporter that it returns, until the test ends.
func record(t *testing.T) *tracetest.InMemoryExporter {
	t.Helper()
	exporter := tracetest.NewInMemoryExporter()
	provider := sdktrace.NewTracerProvider(sdktrace.WithSyncer(exporter))
	otel.SetTracerProvider(provider)
	t.Cleanup(func() {
		otel.SetTracerProvider(noop.NewTracerProvider())
		_ = provider.Shutdown(context.Background())
	})
	return exporter
}

// TestStartOff checks that without STORYCREEP_OTLP_TRACES_URL, Start leaves
// the process's provider as it was, which records nothing, so that nothing
// is traced, or sent.
//
// Verifies: NFR-OBS-03
func TestStartOff(t *testing.T) {
	before := otel.GetTracerProvider()
	stop, err := Start(t.Context(), "", version.Get(), slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	if otel.GetTracerProvider() != before {
		t.Error("Start without a URL changed the process's tracer provider")
	}
	if _, span := Tracer().Start(t.Context(), "request"); span.IsRecording() {
		t.Error("a span records without a URL")
	}
	if err := stop(t.Context()); err != nil {
		t.Errorf("the stop of no tracing: %v", err)
	}
}

// TestStartExports checks that Start with a URL exports the spans that end
// to it, as OTLP over HTTP in protobuf, with the server's service name and
// version, once its stop sends those that wait, after which the process
// traces nothing again.
//
// Verifies: NFR-OBS-03
func TestStartExports(t *testing.T) {
	var mu sync.Mutex
	var paths []string
	var spans []string
	var services []string
	collector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		var req collectortrace.ExportTraceServiceRequest
		if err == nil {
			err = proto.Unmarshal(body, &req)
		}
		if err != nil || r.Header.Get("Content-Type") != "application/x-protobuf" {
			http.Error(w, "not OTLP", http.StatusBadRequest)
			return
		}
		mu.Lock()
		defer mu.Unlock()
		paths = append(paths, r.URL.Path)
		for _, rs := range req.GetResourceSpans() {
			for _, a := range rs.GetResource().GetAttributes() {
				if a.GetKey() == "service.name" {
					services = append(services, a.GetValue().GetStringValue())
				}
			}
			for _, ss := range rs.GetScopeSpans() {
				for _, s := range ss.GetSpans() {
					spans = append(spans, s.GetName())
				}
			}
		}
		w.Header().Set("Content-Type", "application/x-protobuf")
		_, _ = w.Write(nil)
	}))
	defer collector.Close()

	stop, err := Start(t.Context(), collector.URL+"/otlp/v1/traces", version.Get(), slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	ctx, span := Tracer().Start(t.Context(), "GET /api/v1/projects/{project_id}")
	if !span.IsRecording() {
		t.Error("a span does not record once tracing is on")
	}
	_, child := Tracer().Start(ctx, "commands.apply")
	child.End()
	span.End()
	if err := stop(t.Context()); err != nil {
		t.Fatalf("stop: %v", err)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(paths) == 0 || paths[0] != "/otlp/v1/traces" {
		t.Errorf("the spans were sent to %v, want the URL's path, /otlp/v1/traces", paths)
	}
	if strings.Join(spans, ",") != "commands.apply,GET /api/v1/projects/{project_id}" {
		t.Errorf("the collector received the spans %v", spans)
	}
	if len(services) == 0 || services[0] != "storycreep" {
		t.Errorf("the spans are of the services %v, want storycreep", services)
	}
	if _, span := Tracer().Start(t.Context(), "after"); span.IsRecording() {
		t.Error("a span records once tracing has stopped")
	}
}

// TestDBTracesChildrenOnly checks that a query is traced as a span of the
// client's kind, named by its sqlc name, with its SQL, as a child of the
// span of its context, and failed for an error but pgx.ErrNoRows, by its
// type and SQLSTATE, but never its text, and that a query whose context has
// no span that records starts no trace.
//
// Verifies: NFR-OBS-03
func TestDBTracesChildrenOnly(t *testing.T) {
	exporter := record(t)
	var tracer DB
	sql := "-- name: GetProject :one\nSELECT id FROM project WHERE id = $1"

	ctx := tracer.TraceQueryStart(t.Context(), nil, pgx.TraceQueryStartData{SQL: "SELECT 1"})
	tracer.TraceQueryEnd(ctx, nil, pgx.TraceQueryEndData{})
	if got := exporter.GetSpans(); len(got) != 0 {
		t.Errorf("a query without a parent span was traced: %v", got)
	}

	parent, span := Tracer().Start(t.Context(), "request")
	ctx = tracer.TraceQueryStart(parent, nil, pgx.TraceQueryStartData{SQL: sql, Args: []any{"secret-arg"}})
	tracer.TraceQueryEnd(ctx, nil, pgx.TraceQueryEndData{CommandTag: pgconn.NewCommandTag("SELECT 1")})
	ctx = tracer.TraceQueryStart(parent, nil, pgx.TraceQueryStartData{SQL: "LISTEN storycreep_operations"})
	tracer.TraceQueryEnd(ctx, nil, pgx.TraceQueryEndData{Err: fmt.Errorf("listen: %w", &pgconn.PgError{
		Severity: "FATAL", Code: "57P01", Message: "terminating the connection of secret-arg"})})
	ctx = tracer.TraceQueryStart(parent, nil, pgx.TraceQueryStartData{SQL: sql})
	tracer.TraceQueryEnd(ctx, nil, pgx.TraceQueryEndData{Err: pgx.ErrNoRows})
	span.End()

	got := exporter.GetSpans()
	if len(got) != 4 {
		t.Fatalf("got %d spans, want the three queries' and their parent's", len(got))
	}
	for i, want := range []struct {
		name   string
		failed bool
	}{{"GetProject", false}, {"LISTEN", true}, {"GetProject", false}} {
		s := got[i]
		if s.Name != want.name || s.Parent.SpanID() != span.SpanContext().SpanID() ||
			(s.Status.Code == codes.Error) != want.failed {
			t.Errorf("query %d is the span %q of the parent %v, failed %v; want %q of the request, failed %v", i,
				s.Name, s.Parent.SpanID(), s.Status.Code == codes.Error, want.name, want.failed)
		}
		for _, a := range s.Attributes {
			if strings.Contains(a.Value.Emit(), "secret-arg") {
				t.Errorf("query %d's span holds an argument: %v", i, a)
			}
		}
		if strings.Contains(s.Status.Description, "secret-arg") || len(s.Events) != 0 {
			t.Errorf("query %d's span holds its error's text: %v, %v", i, s.Status, s.Events)
		}
	}
	// The failed query's span names its error's type and SQLSTATE.
	failed := map[string]string{}
	for _, a := range got[1].Attributes {
		failed[string(a.Key)] = a.Value.Emit()
	}
	if failed["error.type"] != "*pgconn.PgError" || failed["db.response.status_code"] != "57P01" {
		t.Errorf("the failed query's span has the attributes %v, want error.type *pgconn.PgError and "+
			"db.response.status_code 57P01", failed)
	}
	text := ""
	for _, a := range got[0].Attributes {
		if a.Key == "db.query.text" {
			text = a.Value.AsString()
		}
	}
	if text != sql {
		t.Errorf("the query's text is %q, want its SQL", text)
	}
}

// TestStopEndsExports checks that the stop returns once its context ends,
// though the collector does not answer, and ends the export under way then,
// rather than leave it to go on in the background for as long as the
// batcher's export may take, past the server's stop.
//
// Verifies: NFR-OBS-03
func TestStopEndsExports(t *testing.T) {
	received := make(chan struct{}, 1)
	ended := make(chan struct{}, 1)
	collector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// net/http notices that the client has gone only once the body is
		// read.
		_, _ = io.Copy(io.Discard, r.Body)
		select {
		case received <- struct{}{}:
		default:
		}
		// The collector never answers: the request ends once its client
		// gives it up.
		<-r.Context().Done()
		select {
		case ended <- struct{}{}:
		default:
		}
	}))
	defer collector.Close()

	stop, err := Start(t.Context(), collector.URL+"/v1/traces", version.Get(), slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	_, span := Tracer().Start(t.Context(), "request")
	span.End()
	ctx, cancel := context.WithTimeout(t.Context(), 300*time.Millisecond)
	defer cancel()
	start := time.Now()
	if err := stop(ctx); err == nil {
		t.Error("the stop reported the spans that the collector did not take as sent")
	}
	if took := time.Since(start); took > 2*time.Second {
		t.Errorf("the stop took %v, past its context's 300 ms", took)
	}
	select {
	case <-received:
	case <-time.After(2 * time.Second):
		t.Fatal("the collector was sent nothing")
	}
	// Without the exporter's own stop, the export would go on until the
	// exporter's timeout, 10 seconds, and be tried again after.
	select {
	case <-ended:
	case <-time.After(2 * time.Second):
		t.Error("the export under way went on past the stop")
	}
}

// TestQueryText checks the name of a query's span, sqlc's name of it, or its
// first word, whatever space follows it, if a word of letters, or else query,
// and that its text is bounded without splitting a character.
func TestQueryText(t *testing.T) {
	for sql, want := range map[string]string{
		"-- name: ListBoards :many\nSELECT 1":  "ListBoards",
		"  select * from board":                "SELECT",
		"BEGIN;":                               "BEGIN",
		"":                                     "query",
		"WITH x AS (SELECT 1) SELECT * FROM x": "WITH",
		"-- name: UpdateNode :exec\nUPDATE node...":    "UpdateNode",
		"SELECT\n\t\t\t(SELECT count(*) FROM project)": "SELECT",
		"-- ping":                     "query",
		"(SELECT 1) UNION (SELECT 2)": "query",
		";":                           "query",
	} {
		if _, name := queryText(sql); name != want {
			t.Errorf("the span of %q is named %q, want %q", sql, name, want)
		}
	}
	long := "SELECT '" + strings.Repeat("é", maxQueryText) + "'"
	text, _ := queryText(long)
	if len(text) > maxQueryText || !utf8.ValidString(text) || !strings.HasPrefix(long, text) {
		t.Errorf("the text of a long query is %d bytes, valid UTF-8 %v", len(text), utf8.ValidString(text))
	}
}

// TestURLPath checks that a request's span holds its path as it is, or, of a
// path longer than maxPath, as a client may send one, its first maxPath
// bytes at most, without splitting a character.
//
// Verifies: NFR-OBS-03
func TestURLPath(t *testing.T) {
	const path = "/api/v1/projects/prj_01"
	if got := URLPath(path); string(got.Key) != "url.path" || got.Value.AsString() != path {
		t.Errorf("the path %q is held as %s=%q", path, got.Key, got.Value.AsString())
	}
	long := "/" + strings.Repeat("é", maxPath)
	got := URLPath(long).Value.AsString()
	if len(got) > maxPath || len(got) < maxPath-1 || !utf8.ValidString(got) || !strings.HasPrefix(long, got) {
		t.Errorf("a long path is held as %d bytes, valid UTF-8 %v", len(got), utf8.ValidString(got))
	}
}
