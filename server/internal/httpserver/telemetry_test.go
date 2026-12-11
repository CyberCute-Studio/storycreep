package httpserver

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/codes"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"go.opentelemetry.io/otel/trace/noop"
	collectortrace "go.opentelemetry.io/proto/otlp/collector/trace/v1"
	tracev1 "go.opentelemetry.io/proto/otlp/trace/v1"
	"google.golang.org/protobuf/proto"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
)

// The tests of tracing set the process's tracer provider, so none of them
// runs in parallel: they run before the package's parallel tests, and none
// of those traces anything meanwhile.

// traceParent is a traceparent header of W3C Trace Context, of the trace
// parentTrace and the span parentSpan, sampled.
const (
	parentTrace = "4bf92f3577b34da6a3ce929d0e0e4736"
	parentSpan  = "00f067aa0ba902b7"
	traceParent = "00-" + parentTrace + "-" + parentSpan + "-01"
)

// TestTraceRequests checks the spans of the requests (PRD NFR-OBS-03): each
// request is a span of the server's kind, named by its method and route,
// with its status and its ID; a request from a trusted proxy continues the
// trace of its traceparent header, and one from any other client starts a
// trace of its own; a 5xx fails its span, as a panic that aborts a response
// whose status was sent does, which the span marks aborted; a method that no
// route takes is named as OpenTelemetry's conventions name it, as is a
// request that no route matches, by its method alone; a long path is held
// cut; and the probes and the real-time channel's socket are not traced.
//
// Verifies: NFR-OBS-03
func TestTraceRequests(t *testing.T) {
	exporter := tracetest.NewInMemoryExporter()
	provider := sdktrace.NewTracerProvider(sdktrace.WithSyncer(exporter))
	otel.SetTracerProvider(provider)
	t.Cleanup(func() { otel.SetTracerProvider(noop.NewTracerProvider()) })

	cfg := loadConfig(t, map[string]string{"STORYCREEP_OTLP_TRACES_URL": "http://127.0.0.1:1/v1/traces",
		"STORYCREEP_TRUSTED_PROXIES": "10.0.0.0/8"})
	s := newServer(cfg, newDiscardLog())
	api.Register(s.main, api.Public, huma.Operation{OperationID: "panicTrace", Method: http.MethodGet,
		Path: "/panic/{id}"}, func(context.Context, *struct {
		ID string `path:"id"`
	}) (*statusOutput, error) {
		panic("the handler broke")
	}, api.Unlimited())
	s.main.Handle(api.Public, http.MethodGet, "/aborted", http.HandlerFunc(func(w http.ResponseWriter,
		_ *http.Request) {
		w.WriteHeader(http.StatusOK)
		panic("the handler broke once its status was sent")
	}))
	request := func(method, path, from string, header http.Header) {
		r := httptest.NewRequest(method, path, nil)
		r.RemoteAddr = from
		for k, v := range header {
			r.Header[k] = v
		}
		// net/http ends the connection of a response that a panic aborted.
		defer func() {
			if v := recover(); v != nil && v != http.ErrAbortHandler {
				panic(v)
			}
		}()
		s.main.ServeHTTP(httptest.NewRecorder(), r)
	}
	parent := http.Header{"Traceparent": {traceParent}, "X-Request-Id": {"req-traced"}}
	request(http.MethodGet, "/panic/7", "10.1.2.3:4000", parent)
	request(http.MethodGet, "/panic/8", "192.0.2.7:4000", parent)
	request("PROPFIND", "/version", "192.0.2.7:4000", nil)
	request(http.MethodGet, "/aborted", "192.0.2.7:4000", nil)
	longPath := "/" + strings.Repeat("a", 64<<10)
	request(http.MethodGet, longPath, "192.0.2.7:4000", nil)
	for _, path := range []string{"/healthz", "/readyz", realtimePath} {
		request(http.MethodGet, path, "10.1.2.3:4000", nil)
	}

	spans := exporter.GetSpans()
	if len(spans) != 5 {
		var names []string
		for _, s := range spans {
			names = append(names, s.Name)
		}
		t.Fatalf("the requests were traced as %v, want the two of the route, the one of the unknown method, "+
			"the aborted one, and the one of the long path", names)
	}
	attr := func(s tracetest.SpanStub, key string) string {
		for _, a := range s.Attributes {
			if string(a.Key) == key {
				return a.Value.Emit()
			}
		}
		return ""
	}
	trusted, untrusted, other, aborted, long := spans[0], spans[1], spans[2], spans[3], spans[4]
	if trusted.Name != "GET /panic/{id}" || trusted.SpanKind.String() != "server" ||
		trusted.SpanContext.TraceID().String() != parentTrace || trusted.Parent.SpanID().String() != parentSpan ||
		!trusted.Parent.IsRemote() {
		t.Errorf("the trusted proxy's request is the span %q of the trace %s, parent %s; want GET /panic/{id} of "+
			"the trace %s, parent %s", trusted.Name, trusted.SpanContext.TraceID(), trusted.Parent.SpanID(),
			parentTrace, parentSpan)
	}
	if attr(trusted, "http.route") != "/panic/{id}" || attr(trusted, "http.response.status_code") != "500" ||
		attr(trusted, "storycreep.request_id") != "req-traced" || attr(trusted, "url.path") != "/panic/7" ||
		trusted.Status.Code != codes.Error {
		t.Errorf("the trusted proxy's span holds %v, status %v", trusted.Attributes, trusted.Status)
	}
	if untrusted.SpanContext.TraceID().String() == parentTrace || untrusted.Parent.IsValid() {
		t.Errorf("another client's traceparent was followed: trace %s, parent %v", untrusted.SpanContext.TraceID(),
			untrusted.Parent.SpanID())
	}
	if other.Name != "HTTP" || attr(other, "http.request.method") != "_OTHER" {
		t.Errorf("the request of an unknown method is the span %q, method %q", other.Name,
			attr(other, "http.request.method"))
	}
	if aborted.Name != "GET /aborted" || attr(aborted, "http.response.status_code") != "200" ||
		attr(aborted, "storycreep.aborted") != "true" || aborted.Status.Code != codes.Error {
		t.Errorf("the aborted response's span %q holds %v, status %v; want it failed, and marked aborted",
			aborted.Name, aborted.Attributes, aborted.Status)
	}
	// A client's path is held cut, so that the spans that wait to be
	// exported do not each hold as much as the client sent.
	if path := attr(long, "url.path"); path == "" || len(path) > 2<<10 || !strings.HasPrefix(longPath, path) {
		t.Errorf("the span of a request of a path of %d bytes holds a url.path of %d bytes", len(longPath),
			len(path))
	}
	// A path that no route matches names no route, and the span is named by
	// the method alone.
	if long.Name != "GET" || attr(long, "http.route") != "" {
		t.Errorf("the request that no route matched is the span %q of the route %q, want GET of none", long.Name,
			attr(long, "http.route"))
	}

	// Without the URL, nothing traces the requests.
	exporter.Reset()
	off := newServer(loadConfig(t, nil), newDiscardLog())
	r := httptest.NewRequest(http.MethodGet, "/version", nil)
	r.Header.Set("Traceparent", traceParent)
	off.main.ServeHTTP(httptest.NewRecorder(), r)
	if got := exporter.GetSpans(); len(got) != 0 {
		t.Errorf("a server without tracing traced %d spans", len(got))
	}
}

// otlpCollector is an OTLP/HTTP collector of the spans that it is sent.
type otlpCollector struct {
	mu    sync.Mutex
	spans []*tracev1.Span
}

func (c *otlpCollector) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(r.Body)
	var req collectortrace.ExportTraceServiceRequest
	if err == nil {
		err = proto.Unmarshal(body, &req)
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, rs := range req.GetResourceSpans() {
		for _, ss := range rs.GetScopeSpans() {
			c.spans = append(c.spans, ss.GetSpans()...)
		}
	}
	w.Header().Set("Content-Type", "application/x-protobuf")
}

// TestTracedInstance checks that an instance that Run runs with
// STORYCREEP_OTLP_TRACES_URL sends its traces there: a request from a
// trusted proxy, of the proxy's trace, whose database queries are its
// children, which the request's log record carries the ID of, though another
// request's path was not UTF-8; and that once it has stopped, the process
// traces nothing.
//
// Verifies: NFR-OBS-03
func TestTracedInstance(t *testing.T) {
	collector := &otlpCollector{}
	srv := httptest.NewServer(collector)
	defer srv.Close()
	d := dbtest.New(t)
	d.MarkSetUp(t)
	cfg := loadConfig(t, map[string]string{
		"STORYCREEP_DATABASE_URL":       d.AppURL.Reveal(),
		"STORYCREEP_DATABASE_ADMIN_URL": d.AdminURL.Reveal(),
		"STORYCREEP_OTLP_TRACES_URL":    srv.URL + "/v1/traces",
		"STORYCREEP_TRUSTED_PROXIES":    "127.0.0.1, ::1",
	})
	inst := startInstance(t, cfg, Options{AutoMigrate: true})
	inst.waitFor(t, "/readyz", http.StatusOK)
	// A request whose path decodes to bytes that are not UTF-8, which
	// protobuf refuses in a span, and which must not keep the batch that the
	// sign-in's spans join from being sent.
	stray, err := http.Get(inst.url + "/%ff")
	if err != nil {
		t.Fatal(err)
	}
	_ = stray.Body.Close()
	// A sign-in that the database refuses, as no account has the address.
	req, err := http.NewRequest(http.MethodPost, inst.url+"/api/v1/auth/login",
		strings.NewReader(`{"email": "nobody@example.com", "password": "not-the-password"}`))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Traceparent", traceParent)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	if res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("the sign-in was answered with %d", res.StatusCode)
	}
	inst.stop()
	if err := inst.wait(t); err != nil {
		t.Fatalf("Run: %v", err)
	}

	collector.mu.Lock()
	defer collector.mu.Unlock()
	var request *tracev1.Span
	var queries int
	for _, s := range collector.spans {
		if s.GetName() == "POST /api/v1/auth/login" {
			request = s
		}
	}
	if request == nil {
		t.Fatalf("the collector received no span of the sign-in among %d", len(collector.spans))
	}
	if got := string(bytesHex(request.GetTraceId())); got != parentTrace ||
		string(bytesHex(request.GetParentSpanId())) != parentSpan {
		t.Errorf("the sign-in is of the trace %s, want the proxy's, %s", got, parentTrace)
	}
	for _, s := range collector.spans {
		if bytes.Equal(s.GetParentSpanId(), request.GetSpanId()) && s.GetKind() == tracev1.Span_SPAN_KIND_CLIENT {
			queries++
		}
	}
	if queries == 0 {
		t.Error("the sign-in's queries are not its spans")
	}
	// The log's record of the request names its trace.
	if rs := inst.log.records(t, "request"); !containsRecord(rs, func(r map[string]any) bool {
		return r["route"] == "/api/v1/auth/login" && r["trace_id"] == parentTrace
	}) {
		t.Errorf("no record of the sign-in names its trace: %v", rs)
	}
	if _, span := otel.Tracer("test").Start(t.Context(), "after"); span.IsRecording() {
		t.Error("the process traces once the instance has stopped")
	}
}

// containsRecord reports whether a record of rs passes match.
func containsRecord(rs []map[string]any, match func(map[string]any) bool) bool {
	for _, r := range rs {
		if match(r) {
			return true
		}
	}
	return false
}

// bytesHex returns b in lowercase hexadecimal.
func bytesHex(b []byte) []byte {
	const digits = "0123456789abcdef"
	out := make([]byte, 0, 2*len(b))
	for _, c := range b {
		out = append(out, digits[c>>4], digits[c&0xf])
	}
	return out
}

// sentryEvent is what TestErrorReporting reads of an event that a Sentry
// project received.
type sentryEvent struct {
	Message     string                    `json:"message"`
	Level       string                    `json:"level"`
	Fingerprint []string                  `json:"fingerprint"`
	Release     string                    `json:"release"`
	Tags        map[string]string         `json:"tags"`
	Contexts    map[string]map[string]any `json:"contexts"`
	Exception   json.RawMessage           `json:"exception"`
}

// sentryProject is a Sentry project, which receives the events of the
// envelopes that it is sent.
type sentryProject struct {
	mu     sync.Mutex
	paths  []string
	events []sentryEvent
}

func (p *sentryProject) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.paths = append(p.paths, r.URL.Path)
	// An envelope is a header, and each item's header and payload, one JSON
	// value a line.
	lines := bufio.NewScanner(r.Body)
	lines.Buffer(nil, 1<<20)
	lines.Scan()
	for lines.Scan() {
		var item struct {
			Type string `json:"type"`
		}
		_ = json.Unmarshal(lines.Bytes(), &item)
		if !lines.Scan() {
			break
		}
		if item.Type == "event" {
			var e sentryEvent
			if json.Unmarshal(lines.Bytes(), &e) == nil {
				p.events = append(p.events, e)
			}
		}
	}
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(`{"id":"0"}`))
}

// TestErrorReporting checks that once STORYCREEP_ERROR_REPORTING_DSN names
// a Sentry project, a record of the error level, as of a handler that
// panicked, is reported to it as an event, with its message, which groups
// the events, its fields, the panic's stack among them, and its request's
// ID, while a record of a lower level is not; and that without it, the
// server's log is the one given, and nothing is sent.
//
// Verifies: NFR-OBS-04
func TestErrorReporting(t *testing.T) {
	t.Parallel()
	project := &sentryProject{}
	sentry := httptest.NewServer(project)
	defer sentry.Close()
	dsn := "http://public-key@" + strings.TrimPrefix(sentry.URL, "http://") + "/42"
	panicRoute := func(s *server) {
		api.Register(s.main, api.Public, huma.Operation{OperationID: "panicReport", Method: http.MethodGet,
			Path: "/panic"}, func(context.Context, *struct{}) (*statusOutput, error) {
			panic("the handler broke")
		}, api.Unlimited())
	}

	cfg := loadConfig(t, map[string]string{"STORYCREEP_ERROR_REPORTING_DSN": dsn})
	given, logged := newTestLog()
	log, stop, err := startTelemetry(t.Context(), cfg, given)
	if err != nil {
		t.Fatal(err)
	}
	s := newServer(cfg, log)
	panicRoute(s)
	if res := do(s.main, http.MethodGet, "/panic", http.Header{"X-Request-Id": {"req-reported"}}); res.status !=
		http.StatusInternalServerError {
		t.Fatalf("the panic was answered with %d", res.status)
	}
	stop()
	if rs := logged.records(t, "a handler panicked"); len(rs) != 1 {
		t.Errorf("the log has %d records of the panic, want it logged as before", len(rs))
	}

	project.mu.Lock()
	defer project.mu.Unlock()
	if len(project.events) != 1 {
		t.Fatalf("the project received %d events at %v, want the panic's alone", len(project.events), project.paths)
	}
	if project.paths[0] != "/api/42/envelope/" {
		t.Errorf("the event was sent to %s", project.paths[0])
	}
	e := project.events[0]
	stack, _ := e.Contexts["record"]["stack"].(string)
	if e.Message != "a handler panicked" || e.Level != "error" || len(e.Fingerprint) != 1 ||
		e.Fingerprint[0] != e.Message || e.Tags["request_id"] != "req-reported" ||
		e.Contexts["record"]["panic"] != "the handler broke" || !strings.Contains(stack, "goroutine") {
		t.Errorf("the event is %+v", e)
	}

	// Off: the log is the one given, and a panic is sent nowhere.
	project.events, project.paths = nil, nil
	project.mu.Unlock()
	cfg = loadConfig(t, nil)
	given, _ = newTestLog()
	log, stop, err = startTelemetry(t.Context(), cfg, given)
	if err != nil {
		t.Fatal(err)
	}
	if log.Handler() != given.Handler() {
		t.Error("the log of a server without error reporting is not the one given")
	}
	s = newServer(cfg, log)
	panicRoute(s)
	do(s.main, http.MethodGet, "/panic", nil)
	stop()
	time.Sleep(50 * time.Millisecond)
	project.mu.Lock()
	if len(project.paths) != 0 {
		t.Errorf("a server without error reporting sent %v", project.paths)
	}
}

// newDiscardLog returns a log that keeps nothing.
func newDiscardLog() *slog.Logger {
	return slog.New(slog.DiscardHandler)
}
