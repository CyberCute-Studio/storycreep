package httpserver

import (
	"net/http"
	"net/netip"
	"slices"

	"github.com/go-chi/chi/v5/middleware"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	semconv "go.opentelemetry.io/otel/semconv/v1.40.0"
	"go.opentelemetry.io/otel/trace"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/logging"
	"github.com/CyberCute-Studio/storycreep/server/internal/tracing"
)

// requestIDAttr is the attribute of a request's span that holds its ID, as
// its log records and its error envelope do.
const requestIDAttr = attribute.Key("storycreep.request_id")

// abortedAttr is the attribute of a request's span whose response a panic
// aborted, as the request's log record's aborted is.
const abortedAttr = attribute.Key("storycreep.aborted")

// untracedPaths are the paths whose requests are not traced: those that
// probes ask every few seconds, which would drown the others, and the
// real-time channel's socket, whose request lasts as long as the socket.
var untracedPaths = map[string]bool{"/healthz": true, "/readyz": true, realtimePath: true}

// traceRequests traces each request but those of untracedPaths, as a span of
// the server's kind (PRD NFR-OBS-03), named by its method and its route, as
// "GET /api/v1/projects/{project_id}", or by its method alone, as "GET", if
// no route matched it, with its status, and failed if it is 5xx, or if a
// panic aborted its response, which the span marks aborted, as observe's
// record does, and with its path, of which it holds as much as
// tracing.URLPath does. A request from a proxy of trusted
// (STORYCREEP_TRUSTED_PROXIES) continues the trace of its traceparent
// header, and that of any other client starts a trace of its own, so that a
// client cannot have a request traced that the sampler would not, unless a
// proxy passes its client's header on, which the configuration reference of
// STORYCREEP_OTLP_TRACES_URL tells the operator to have it drop. The server
// installs it only once tracing is on.
func traceRequests(trusted []netip.Prefix) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if untracedPaths[r.URL.Path] {
				next.ServeHTTP(w, r)
				return
			}
			ctx := r.Context()
			if ap, err := netip.ParseAddrPort(r.RemoteAddr); err == nil &&
				trustedProxy(ap.Addr().Unmap().WithZone(""), trusted) {
				ctx = tracing.Extract(ctx, r.Header)
			}
			// A method that no route takes is named as the semantic
			// conventions of OpenTelemetry name it, so that a client adds no
			// names of spans.
			method, name := r.Method, r.Method
			if !slices.Contains(api.Methods, method) {
				method, name = "_OTHER", "HTTP"
			}
			ctx, span := tracing.Tracer().Start(ctx, name, trace.WithSpanKind(trace.SpanKindServer),
				trace.WithAttributes(semconv.HTTPRequestMethodKey.String(method), tracing.URLPath(r.URL.Path)))
			if id := logging.RequestID(ctx); id != "" {
				span.SetAttributes(requestIDAttr.String(id))
			}
			ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
			defer func() {
				// A response that a panic aborts, as recoverPanics aborts one
				// whose handler panicked once its status was sent, is broken,
				// whatever its status said.
				aborted := recover()
				// A request that no route matched keeps the name of its
				// method alone, without http.route, which holds a route's
				// template, as the semantic conventions have it, rather
				// than a name of a route that is none.
				if route := api.RoutePattern(r); route != "" {
					span.SetName(name + " " + route)
					span.SetAttributes(semconv.HTTPRoute(route))
				}
				status := ww.Status()
				if status == 0 && aborted == nil {
					status = http.StatusOK
				}
				if status != 0 {
					span.SetAttributes(semconv.HTTPResponseStatusCode(status))
				}
				switch {
				case aborted != nil:
					span.SetAttributes(abortedAttr.Bool(true))
					span.SetStatus(codes.Error, "the response was aborted")
				case status >= http.StatusInternalServerError:
					span.SetStatus(codes.Error, http.StatusText(status))
				}
				span.End()
				if aborted != nil {
					// net/http ends the connection, which tells the client
					// that the response is broken.
					panic(aborted)
				}
			}()
			next.ServeHTTP(ww, r.WithContext(ctx))
		})
	}
}
