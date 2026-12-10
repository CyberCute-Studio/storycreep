// Package tracing is the server's OpenTelemetry tracing (PRD NFR-OBS-03,
// plan note N122): off by default, and on only once
// STORYCREEP_OTLP_TRACES_URL names an OTLP/HTTP endpoint, which Start makes
// the process's tracer provider export to.
//
// The code that traces asks for its tracer at each span (Tracer), so that it
// traces with the provider of the moment: OpenTelemetry's global provider,
// which records nothing until Start sets one, and again once its stop has
// run. A span of the database is only ever a child of another (DB), so that
// what runs on its own, as the job queue's polls of its table or the
// real-time hub's reads, starts no trace of its own, while a request's, a
// batch's, or a job's queries are traced as theirs.
//
// A span holds what the logs hold (NFR-OBS-01): routes, methods, statuses,
// IDs, and SQL statements, whose arguments are never part of them, and never
// a project's content, an email address, or a secret.
package tracing

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.40.0"
	"go.opentelemetry.io/otel/trace"
	"go.opentelemetry.io/otel/trace/noop"

	"github.com/CyberCute-Studio/storycreep/server/internal/version"
)

// scope is the instrumentation scope of the server's spans.
const scope = "github.com/CyberCute-Studio/storycreep/server"

// serviceName is the service that the spans are of, unless
// OTEL_SERVICE_NAME names another.
const serviceName = "storycreep"

// maxQueryText is the most of a statement's SQL that its span holds, in
// bytes. The longest of the server's statements run to a few kilobytes.
const maxQueryText = 4 << 10

// Tracer returns the tracer of the process's provider as of now.
func Tracer() trace.Tracer {
	return otel.Tracer(scope)
}

// Start sets the process's tracer provider, if url, the configuration's
// STORYCREEP_OTLP_TRACES_URL, is set, to one that exports the spans to it,
// in batches, as OTLP over HTTP in protobuf, and returns the function that
// sends the spans that wait and stops it, after which the process traces
// nothing again. Without url, it changes nothing, and returns a function
// that does nothing: the process records no span, and sends nothing. The
// exporter and the SDK read the OpenTelemetry variables that tune them, as
// OTEL_EXPORTER_OTLP_TRACES_HEADERS or OTEL_TRACES_SAMPLER, but url always
// names the endpoint. What the exporter fails at is logged to log as a
// warning, as a collector that does not answer.
func Start(ctx context.Context, url string, info version.Info, log *slog.Logger) (func(context.Context) error,
	error) {
	if url == "" {
		return func(context.Context) error { return nil }, nil
	}
	exporter, err := otlptracehttp.New(ctx, otlptracehttp.WithEndpointURL(url))
	if err != nil {
		return nil, fmt.Errorf("tracing: the OTLP exporter: %w", err)
	}
	// OTEL_SERVICE_NAME and OTEL_RESOURCE_ATTRIBUTES take precedence over
	// the server's own.
	res, err := resource.Merge(resource.NewSchemaless(
		semconv.ServiceName(serviceName), semconv.ServiceVersion(info.Version)), resource.Environment())
	if err != nil {
		_ = exporter.Shutdown(ctx)
		return nil, fmt.Errorf("tracing: the resource of the spans: %w", err)
	}
	provider := sdktrace.NewTracerProvider(sdktrace.WithBatcher(exporter), sdktrace.WithResource(res))
	otel.SetErrorHandler(otel.ErrorHandlerFunc(func(err error) {
		log.Warn("OpenTelemetry's tracing failed, so the spans of the moment may be lost", "error", err)
	}))
	otel.SetTracerProvider(provider)
	log.InfoContext(ctx, "tracing is on, and exports to STORYCREEP_OTLP_TRACES_URL")
	return func(ctx context.Context) error {
		otel.SetTracerProvider(noop.NewTracerProvider())
		err := provider.Shutdown(ctx)
		otel.SetErrorHandler(otel.ErrorHandlerFunc(func(error) {}))
		return err
	}, nil
}

// propagator reads a parent's trace from the traceparent header of W3C
// Trace Context.
var propagator = propagation.TraceContext{}

// Extract returns ctx with the trace that header continues, as a proxy's
// traceparent header gives it, if it gives one.
func Extract(ctx context.Context, header http.Header) context.Context {
	return propagator.Extract(ctx, propagation.HeaderCarrier(header))
}

// Fail records err on span, and marks the span failed.
func Fail(span trace.Span, err error) {
	span.RecordError(err)
	span.SetStatus(codes.Error, err.Error())
}

// DB is the tracer of a pool's queries (pgx.ConnConfig.Tracer): it traces a
// query as a span of the client's kind, a child of the span of its context,
// if that records, and traces nothing otherwise.
type DB struct{}

var _ pgx.QueryTracer = DB{}

type querySpanKey struct{}

func (DB) TraceQueryStart(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData) context.Context {
	if !trace.SpanFromContext(ctx).IsRecording() {
		return ctx
	}
	text, name := queryText(data.SQL)
	ctx, span := Tracer().Start(ctx, name, trace.WithSpanKind(trace.SpanKindClient),
		trace.WithAttributes(semconv.DBSystemNamePostgreSQL, semconv.DBQueryText(text)))
	return context.WithValue(ctx, querySpanKey{}, span)
}

func (DB) TraceQueryEnd(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryEndData) {
	span, ok := ctx.Value(querySpanKey{}).(trace.Span)
	if !ok {
		return
	}
	switch {
	case data.Err != nil && !errors.Is(data.Err, pgx.ErrNoRows):
		Fail(span, data.Err)
	case data.Err == nil:
		span.SetAttributes(attribute.Int64("db.response.affected_rows", data.CommandTag.RowsAffected()))
	}
	span.End()
}

// queryText returns the SQL of a statement as its span holds it, at most
// maxQueryText bytes of it, and the span's name: the query's name, as sqlc
// writes it in a comment that starts the statement (-- name: GetProject
// :one); or else the statement's first word, whatever space follows it, in
// capitals, if it is a word of letters alone, as SELECT or LISTEN; or else
// query, as of a statement that starts with a comment of its own, as pgx's
// ping does (-- ping), or with a parenthesis.
func queryText(sql string) (text, name string) {
	text = strings.TrimSpace(sql)
	if rest, ok := strings.CutPrefix(text, "-- name: "); ok {
		if fields := strings.Fields(rest); len(fields) > 0 {
			name = fields[0]
		}
	}
	if fields := strings.Fields(text); name == "" && len(fields) > 0 {
		word := strings.TrimRight(fields[0], ";")
		if word != "" && strings.IndexFunc(word, func(r rune) bool {
			return (r < 'a' || r > 'z') && (r < 'A' || r > 'Z')
		}) < 0 {
			name = strings.ToUpper(word)
		}
	}
	if name == "" {
		name = "query"
	}
	if len(text) > maxQueryText {
		cut := maxQueryText
		for cut > 0 && !utf8Start(text[cut]) {
			cut--
		}
		text = text[:cut]
	}
	return text, name
}

// utf8Start reports whether b starts a character of UTF-8, rather than
// continues one.
func utf8Start(b byte) bool {
	return b&0xC0 != 0x80
}
