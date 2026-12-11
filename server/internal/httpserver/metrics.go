package httpserver

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
)

// metrics are the server's Prometheus metrics (PRD FR-ADMIN-05). Plan item
// 115 adds the rest of NFR-OBS-02.
type metrics struct {
	registry *prometheus.Registry
	requests *prometheus.CounterVec
	duration *prometheus.HistogramVec
}

func newMetrics() *metrics {
	m := &metrics{
		registry: prometheus.NewRegistry(),
		requests: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "storycreep_http_requests_total",
			Help: "HTTP requests answered, by route, method, and status.",
		}, []string{"route", "method", "code"}),
		duration: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name:    "storycreep_http_request_duration_seconds",
			Help:    "How long HTTP requests took to answer, by route and method.",
			Buckets: prometheus.DefBuckets,
		}, []string{"route", "method"}),
	}
	m.registry.MustRegister(
		collectors.NewGoCollector(),
		collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}),
		m.requests,
		m.duration,
	)
	return m
}

// unmatchedRoute is the route label of the requests that no route matched.
// Labelling them by path would let any client add series without end.
const unmatchedRoute = "unmatched"

// observe counts a request that the route answered with status after
// elapsed. A method that no route takes (api.Methods) is labelled "other",
// for the same reason as an unmatched path. A request that switched
// protocols, as a WebSocket of the real-time channel does, is counted, but
// its duration, which is the socket's life, minutes or hours of it, rather
// than how long the server took to answer, is not observed, so that it does
// not skew the latency of the requests.
func (m *metrics) observe(method, route string, status int, elapsed time.Duration) {
	if route == "" {
		route = unmatchedRoute
	}
	if !slices.Contains(api.Methods, method) {
		method = "other"
	}
	m.requests.WithLabelValues(route, method, strconv.Itoa(status)).Inc()
	if status != http.StatusSwitchingProtocols {
		m.duration.WithLabelValues(route, method).Observe(elapsed.Seconds())
	}
}

// scrapeErrorMessage is the message of the records of what /metrics failed
// at (scrapeErrorLog).
const scrapeErrorMessage = "the metrics could not all be served"

// scrapeSendFailure is what promhttp says first of a metric family that it
// could not write to the scraper (scrapeErrorLog).
const scrapeSendFailure = "error encoding and sending metric family:"

// scrapeErrorLog logs what /metrics fails at (promhttp.HandlerOpts.ErrorLog),
// with one message, scrapeErrorMessage, whatever failed, so that error
// reporting, which groups its events by their messages, groups the failures
// of every scrape as one, and promhttp's text, which says what failed, as
// the record's error: at the error level, which error reporting reports,
// what the server fails at, as a collector that cannot read the database
// while it is down; but at the warning level a metric family that it could
// not write to the scraper, as one that went away before the response
// ended, which is no failure of the server's, and which promhttp, going on
// with the others, logs once for each family after it.
type scrapeErrorLog struct{ log *slog.Logger }

func (l scrapeErrorLog) Println(v ...any) {
	level := slog.LevelError
	if len(v) > 0 && v[0] == scrapeSendFailure {
		level = slog.LevelWarn
	}
	l.log.Log(context.Background(), level, scrapeErrorMessage, "error",
		strings.TrimSuffix(fmt.Sprintln(v...), "\n"))
}
