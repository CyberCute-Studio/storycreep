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
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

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

// Reporter sends the errors that the server logs to a Sentry project.
type Reporter struct {
	client *sentry.Client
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
// server's version.
func New(dsn secret.Value, info version.Info, opts Options) (*Reporter, error) {
	if !dsn.IsSet() {
		return nil, nil
	}
	client, err := sentry.NewClient(sentry.ClientOptions{
		Dsn:       dsn.Reveal(),
		Release:   info.Version,
		Transport: opts.Transport,
	})
	if err != nil {
		// The SDK's error may quote the DSN.
		return nil, errors.New("errorreport: the Sentry client refused STORYCREEP_ERROR_REPORTING_DSN")
	}
	return &Reporter{client: client}, nil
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

// Close sends the events that wait to be sent, waiting until ctx ends at
// most, and then stops sending, and reports whether every event was sent. r
// may be nil.
func (r *Reporter) Close(ctx context.Context) bool {
	if r == nil {
		return true
	}
	sent := r.client.FlushWithContext(ctx)
	r.client.Close()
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
		event.SetException(reported, 10)
	}
	r.client.CaptureEvent(event, nil, nil)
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
func flatten(extra map[string]any, prefix string, a slog.Attr) error {
	v := a.Value.Resolve()
	if a.Key == "" && v.Kind() != slog.KindGroup {
		return nil
	}
	key := prefix + a.Key
	switch v.Kind() {
	case slog.KindGroup:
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
	case slog.KindString:
		extra[key] = v.String()
	case slog.KindInt64:
		extra[key] = v.Int64()
	case slog.KindUint64:
		extra[key] = v.Uint64()
	case slog.KindFloat64:
		extra[key] = v.Float64()
	case slog.KindBool:
		extra[key] = v.Bool()
	case slog.KindDuration:
		extra[key] = v.Duration().String()
	case slog.KindTime:
		extra[key] = v.Time().Format(time.RFC3339Nano)
	default:
		switch x := v.Any().(type) {
		case error:
			extra[key] = x.Error()
			return x
		case json.Marshaler, fmt.Stringer:
			// As the JSON log writes it: a Marshaler as its JSON, and a
			// Stringer as itself, which the event's JSON calls.
			extra[key] = x
		default:
			if _, err := json.Marshal(x); err != nil {
				extra[key] = fmt.Sprintf("%+v", x)
			} else {
				extra[key] = x
			}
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
