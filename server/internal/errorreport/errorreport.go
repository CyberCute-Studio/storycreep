// Package errorreport reports the errors that the server logs to a Sentry
// project, or a service that takes Sentry's protocol (PRD NFR-OBS-04, plan
// note N122): off by default, and on only once STORYCREEP_ERROR_REPORTING_DSN
// names one.
//
// What it reports is what the server logs at the error level, which the
// logger hands it (Reporter.Handler): each record, as an event, with its
// message, which groups the events, its fields, and the IDs of its request,
// workspace, user, and trace. A record holds no content of a project, no
// email address, and no secret (NFR-OBS-01), so an event holds none either.
package errorreport

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"

	"github.com/getsentry/sentry-go"

	"github.com/CyberCute-Studio/storycreep/server/internal/logging"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
	"github.com/CyberCute-Studio/storycreep/server/internal/version"
)

// loggerName is the logger that the events name.
const loggerName = "storycreep"

// recordContext is the context of an event that holds the fields of its
// record.
const recordContext = "record"

// defaultEnvironment is the events' environment where SENTRY_ENVIRONMENT,
// which the SDK reads, names none.
const defaultEnvironment = "production"

// Reporter sends the errors that the server logs to a Sentry project.
type Reporter struct {
	client *sentry.Client
	// halt ends the sends to the service that are under way, and fails
	// those after at once, which Close does once its context ends, so that
	// a service that does not answer holds Close no longer.
	halt context.CancelFunc
	// environment is the events' environment, defaultEnvironment, where
	// SENTRY_ENVIRONMENT names none, or else "", where the SDK gives them
	// the one that it names.
	environment string
}

// Options configure a Reporter.
type Options struct {
	// Transport, if set, sends the events in place of the SDK's own
	// transport, as a test's does.
	Transport sentry.Transport
}

// New returns a Reporter that sends the events to the project of dsn, the
// configuration's STORYCREEP_ERROR_REPORTING_DSN, or nil if dsn is not set,
// when nothing is reported, and nothing sent. The events' release is the
// server's version, and their environment the one that SENTRY_ENVIRONMENT
// names, which the SDK reads, or else production.
func New(dsn secret.Value, info version.Info, opts Options) (*Reporter, error) {
	if !dsn.IsSet() {
		return nil, nil
	}
	// The SDK's own transport would send as http.DefaultTransport does,
	// through the proxy of the environment, as this does.
	base := http.DefaultTransport
	if t, ok := base.(*http.Transport); ok {
		base = t.Clone()
	}
	sends, halt := context.WithCancel(context.Background())
	client, err := sentry.NewClient(sentry.ClientOptions{
		Dsn:           dsn.Reveal(),
		Release:       info.Version,
		Transport:     opts.Transport,
		HTTPTransport: haltable{base: base, halted: sends},
	})
	if err != nil {
		halt()
		// The SDK's error may quote the DSN.
		return nil, errors.New("errorreport: the Sentry client refused STORYCREEP_ERROR_REPORTING_DSN")
	}
	r := &Reporter{client: client, halt: halt}
	if client.Options().Environment == "" {
		r.environment = defaultEnvironment
	}
	return r, nil
}

// haltable is the transport of the SDK's requests to the service: base's,
// until halted ends, which ends those under way, and fails those after at
// once.
type haltable struct {
	base   http.RoundTripper
	halted context.Context
}

func (h haltable) RoundTrip(req *http.Request) (*http.Response, error) {
	ctx, cancel := context.WithCancel(req.Context())
	stop := context.AfterFunc(h.halted, cancel)
	end := func() {
		stop()
		cancel()
	}
	res, err := h.base.RoundTrip(req.WithContext(ctx))
	if err != nil {
		end()
		return nil, err
	}
	// The response's body is read under the request's context, so it ends
	// only once the body is closed, as the SDK closes each.
	res.Body = haltableBody{ReadCloser: res.Body, end: end}
	return res, nil
}

// haltableBody is the body of a response of haltable, which ends its
// request's context as it is closed.
type haltableBody struct {
	io.ReadCloser
	end func()
}

func (b haltableBody) Close() error {
	err := b.ReadCloser.Close()
	b.end()
	return err
}

// Handler returns a handler that hands each record to next, and reports
// each of the error level, or above, that next is enabled for. r may be nil,
// when it returns next.
func (r *Reporter) Handler(next slog.Handler) slog.Handler {
	if r == nil {
		return next
	}
	return &handler{next: next, r: r}
}

// Close sends the events that wait to be sent, and then stops sending,
// waiting until ctx ends at most, and reports whether it was through them
// before ctx ended: the SDK tells no one of a send that failed, as one that
// the service refused, or that could not reach it, so true says only that
// none waited still, not that the service took them all. Once ctx ends, the
// sends that the service has yet to answer end, and the events that wait
// are dropped, so that the SDK's own waits, which ctx does not bound, as its
// transport's for a send that the service does not answer, end with it. r
// may be nil.
func (r *Reporter) Close(ctx context.Context) bool {
	if r == nil {
		return true
	}
	stop := context.AfterFunc(ctx, r.halt)
	defer stop()
	sent := r.client.FlushWithContext(ctx)
	r.client.Close()
	r.halt()
	return sent
}

// report reports the record rec, logged with ctx, whose logger had the
// attributes attrs, each under the groups that were open as it was added.
func (r *Reporter) report(ctx context.Context, rec slog.Record, attrs []groupedAttr, groups []string) {
	event := sentry.NewEvent()
	event.Level = sentry.LevelError
	if rec.Level > slog.LevelError {
		event.Level = sentry.LevelFatal
	}
	event.Message = rec.Message
	event.Environment = r.environment
	// A message is a constant of the code that logged it, so the events of
	// one place group together, whatever their fields say.
	event.Fingerprint = []string{rec.Message}
	event.Logger = loggerName
	if !rec.Time.IsZero() {
		event.Timestamp = rec.Time
	}
	extra := map[string]any{}
	var reported error
	add := func(prefix string, a slog.Attr) {
		if err := flatten(extra, prefix, a); err != nil && reported == nil {
			reported = err
		}
	}
	for _, a := range attrs {
		add(a.prefix, a.attr)
	}
	prefix := groupPrefix(groups)
	rec.Attrs(func(a slog.Attr) bool {
		add(prefix, a)
		return true
	})
	for _, a := range logging.ContextAttrs(ctx) {
		event.Tags[a.Key] = a.Value.String()
	}
	if len(extra) > 0 {
		// The record's fields, which the service shows as a context of the
		// event.
		event.Contexts[recordContext] = extra
	}
	if reported != nil {
		setException(event, reported)
	}
	r.client.CaptureEvent(event, nil, nil)
}

// setException sets err as event's exception, unless reading err panics,
// as that of a nil pointer whose type's Error does not guard against one
// does, which the record's field holds as "<nil>" (flatten), as the log does,
// so that reporting an error never fails where logging it does not.
func setException(event *sentry.Event, err error) {
	defer func() {
		if recover() != nil {
			event.Exception = nil
		}
	}()
	event.SetException(err, 10)
}

// groupedAttr is an attribute that a logger was given, with the prefix of
// the groups that were open then.
type groupedAttr struct {
	prefix string
	attr   slog.Attr
}

// groupPrefix returns the prefix of the keys of the attributes inside the
// groups, as "job.args." inside job and args.
func groupPrefix(groups []string) string {
	var prefix string
	for _, g := range groups {
		prefix += g + "."
	}
	return prefix
}

// flatten adds a to extra under prefix and its key, a group's attributes
// each under its own, as the JSON log nests them, and returns the value of
// an attribute that is an error, which the event reports as its exception.
// Each value is its text, as slog.Value.String writes it, so that every
// event encodes as JSON, whatever its fields hold, as a number that is not
// finite, or a value that encoding/json refuses, which would have the SDK
// drop the whole event, and so that a value whose Error or String panics,
// as on a nil pointer, is written as fmt writes it, "<nil>", rather than
// failing the record's report.
func flatten(extra map[string]any, prefix string, a slog.Attr) error {
	v := a.Value.Resolve()
	if a.Key == "" && v.Kind() != slog.KindGroup {
		return nil
	}
	key := prefix + a.Key
	if v.Kind() == slog.KindGroup {
		if a.Key != "" {
			prefix = key + "."
		}
		var first error
		for _, g := range v.Group() {
			if err := flatten(extra, prefix, g); err != nil && first == nil {
				first = err
			}
		}
		return first
	}
	extra[key] = v.String()
	if v.Kind() == slog.KindAny {
		if err, ok := v.Any().(error); ok {
			return err
		}
	}
	return nil
}

// handler is the handler of Reporter.Handler.
type handler struct {
	next   slog.Handler
	r      *Reporter
	attrs  []groupedAttr
	groups []string
}

func (h *handler) Enabled(ctx context.Context, level slog.Level) bool {
	return h.next.Enabled(ctx, level)
}

func (h *handler) Handle(ctx context.Context, rec slog.Record) error {
	err := h.next.Handle(ctx, rec)
	if rec.Level >= slog.LevelError {
		h.r.report(ctx, rec, h.attrs, h.groups)
	}
	return err
}

func (h *handler) WithAttrs(as []slog.Attr) slog.Handler {
	c := *h
	prefix := groupPrefix(h.groups)
	c.attrs = append(h.attrs[:len(h.attrs):len(h.attrs)], make([]groupedAttr, len(as))...)
	for i, a := range as {
		c.attrs[len(h.attrs)+i] = groupedAttr{prefix: prefix, attr: a}
	}
	c.next = h.next.WithAttrs(as)
	return &c
}

func (h *handler) WithGroup(name string) slog.Handler {
	if name == "" {
		return h
	}
	c := *h
	c.groups = append(h.groups[:len(h.groups):len(h.groups)], name)
	c.next = h.next.WithGroup(name)
	return &c
}
