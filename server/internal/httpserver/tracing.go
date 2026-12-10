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

// untracedPaths are the paths whose requests are not traced: those that
// probes ask every few seconds, which would drown the others, and the
// real-time channel's socket, whose request lasts as long as the socket.
var untracedPaths = map[string]bool{"/healthz": true, "/readyz": true, realtimePath: true}

// traceRequests traces each request but those of untracedPaths, as a span of
// the server's kind (PRD NFR-OBS-03), named by its method and its route, as
// "GET /api/v1/projects/{project_id}", with its status, and failed if it is
// 5xx. A request from a proxy of trusted (STORYCREEP_TRUSTED_PROXIES)
// continues the trace of its traceparent header, and that of any other
// client starts a trace of its own, so that a client cannot have a request
// traced that the sampler would not. The server installs it only once
// tracing is on.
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
				trace.WithAttributes(semconv.HTTPRequestMethodKey.String(method), semconv.URLPath(r.URL.Path)))
			if id := logging.RequestID(ctx); id != "" {
				span.SetAttributes(requestIDAttr.String(id))
			}
			ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
			defer func() {
				route := api.RoutePattern(r)
				if route == "" {
					route = unmatchedRoute
				}
				span.SetName(name + " " + route)
				status := ww.Status()
				if status == 0 {
					status = http.StatusOK
				}
				span.SetAttributes(semconv.HTTPRoute(route), semconv.HTTPResponseStatusCode(status))
				if status >= http.StatusInternalServerError {
					span.SetStatus(codes.Error, http.StatusText(status))
				}
				span.End()
			}()
			next.ServeHTTP(ww, r.WithContext(ctx))
		})
	}
}
