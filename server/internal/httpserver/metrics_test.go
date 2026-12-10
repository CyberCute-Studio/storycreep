package httpserver

import (
	"bytes"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	dto "github.com/prometheus/client_model/go"

	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// metricValue returns the value of the series of the metric name whose
// labels include labels, of families: a counter's or a gauge's value, or a
// histogram's count of observations, and whether there is such a series.
func metricValue(families []*dto.MetricFamily, name string, labels map[string]string) (float64, bool) {
	for _, f := range families {
		if f.GetName() != name {
			continue
		}
	series:
		for _, m := range f.GetMetric() {
			for k, v := range labels {
				found := false
				for _, l := range m.GetLabel() {
					if l.GetName() == k && l.GetValue() == v {
						found = true
					}
				}
				if !found {
					continue series
				}
			}
			switch {
			case m.Counter != nil:
				return m.GetCounter().GetValue(), true
			case m.Gauge != nil:
				return m.GetGauge().GetValue(), true
			case m.Histogram != nil:
				return float64(m.GetHistogram().GetSampleCount()), true
			}
		}
	}
	return 0, false
}

// TestInstanceMetrics checks that the admin port's /metrics reports what
// PRD FR-ADMIN-05 AC2 and NFR-OBS-02 ask, once an instance has served the
// requests that make them: the requests' rate, latency, and errors by route;
// the command throughput and the conflict rate; the WebSocket connections,
// and the lag of an operation broadcast to one; the job queue's depth,
// failures, and durations; the snapshot builds' duration; the saturation of
// the pools of database connections, of each pool once it is open; and the
// results of the batches that a client kept offline, the conflicts of
// offline replay among them, in either form of the command endpoint's body,
// and of none that it sent at once.
//
// Verifies: FR-ADMIN-05/AC2, NFR-OBS-02
func TestInstanceMetrics(t *testing.T) {
	t.Parallel()
	s, d, owner, ws := inviteServer(t, "open", nil)
	// The instance runs its jobs, as Run's does, with the queue whose
	// metrics, and pool, the metrics report.
	q := startWorkers(t, s, d)
	s.queue.queue.Store(q)
	s.metrics.registry.MustRegister(q.Collector())
	srv := realtimeServer(t, s)
	h := s.main
	p := createProject(t, h, owner, ws, "Harbour").ID

	sock := dialSocket(t, srv, owner.header(false))
	sock.subscribe(p, -1)
	seq := sock.next("subscribed").Seq
	board, start, end := ids.Encode(ids.Board, ids.New()), ids.Encode(ids.Node, ids.New()),
		ids.Encode(ids.Node, ids.New())
	pos := map[string]int{"x": 0, "y": 0}
	element := func(n, title string, ending bool) wireCommand {
		return wireCommand{Type: "node.create", Payload: map[string]any{"id": n, "board_id": board, "type": "element",
			"kind": "narration", "title": title, "text": paragraph(title + " at night."), "position": pos,
			"is_ending": ending}}
	}
	sendBatch(t, h, owner, p,
		wireCommand{Type: "board.create", Payload: map[string]any{"id": board, "name": "Harbour"}},
		element(start, "Quay", false), element(end, "Home", true),
		wireCommand{Type: "connection.create", Payload: map[string]any{"id": ids.Encode(ids.Connection, ids.New()),
			"from_node_id": start, "to_node_id": end}})
	if m := sock.next("operation"); m.Seq != seq+1 {
		t.Fatalf("the socket was sent the operation of seq %d, want %d", m.Seq, seq+1)
	}

	// Batches that the client kept offline, each a rename of the board as it
	// was created: in a list, the first applies, and the second conflicts,
	// and alone, one conflicts too. One sent at once conflicts as well, but
	// is no offline replay.
	rename := func(name string) []wireCommand {
		return withIDs([]wireCommand{{Type: "board.rename", Payload: map[string]any{"id": board, "name": name},
			ExpectedRev: map[string]int64{board: 1}}})
	}
	res := call(h, http.MethodPost, commandsPath(p), jsonBody(t, map[string]any{"batches": []map[string]any{
		{"commands": rename("Quay"), "offline_replay": true}, {"commands": rename("Pier"), "offline_replay": true},
	}}), owner.header(true))
	if res.status != http.StatusOK || !bytes.Contains(res.body, []byte(`"status":"applied"`)) ||
		!bytes.Contains(res.body, []byte(`"revision_conflict"`)) {
		t.Fatalf("the list of batches kept offline: %d %s", res.status, res.body)
	}
	wantCode(t, "a batch kept offline", call(h, http.MethodPost, commandsPath(p), jsonBody(t, map[string]any{
		"commands": rename("Dock"), "offline_replay": true}), owner.header(true)), http.StatusConflict,
		"revision_conflict")
	wantCode(t, "a batch sent at once", call(h, http.MethodPost, commandsPath(p), commandBatch(t, rename("Mole")...),
		owner.header(true)), http.StatusConflict, "revision_conflict")
	// A mark of the whole list, rather than of its batches, is refused.
	wantCode(t, "a list marked whole", call(h, http.MethodPost, commandsPath(p), jsonBody(t, map[string]any{
		"batches": []map[string]any{{"commands": rename("Slip")}}, "offline_replay": true}), owner.header(true)),
		http.StatusUnprocessableEntity, "validation_failed")

	// A socket that catches up on the project's log as it subscribes, which
	// is no broadcast, whose lag is not observed.
	whole := dialSocket(t, srv, owner.header(false))
	whole.subscribe(p, 0)
	wholeSeq := whole.next("subscribed").Seq
	for want := int64(1); want <= wholeSeq; want++ {
		if m := whole.next("operation"); m.Seq != want {
			t.Fatalf("the catch-up's operation is of seq %d, want %d", m.Seq, want)
		}
	}

	rel := snapshotFrom(t, call(h, http.MethodPost, snapshotsPath(p), publishBody(t, "1.0.0",
		validationReport(t, h, owner, p)), owner.header(true)), http.StatusAccepted)
	awaitBuilt(t, h, owner, p, rel.ID)
	// Each operation after a socket's subscription is broadcast to it.
	last := projectFrom(t, call(h, http.MethodGet, projectPath(p), nil, owner.header(false)), http.StatusOK).Seq
	broadcasts := float64(last - seq + last - wholeSeq)

	const route = "/api/v1/projects/{project_id}/commands"
	type want struct {
		name   string
		labels map[string]string
		// min is the least value, and max the most, or any if it is
		// negative.
		min, max float64
	}
	wants := []want{
		// The requests' rate, latency, and errors.
		{"storycreep_http_requests_total", map[string]string{"route": route, "method": "POST", "code": "200"}, 2, -1},
		{"storycreep_http_requests_total", map[string]string{"route": route, "method": "POST", "code": "409"}, 2, 2},
		{"storycreep_http_request_duration_seconds", map[string]string{"route": route, "method": "POST"}, 5, -1},
		// The command throughput and the conflict rate.
		{"storycreep_commands_applied_total", map[string]string{"type": "board.rename"}, 1, 1},
		{"storycreep_commands_applied_total", map[string]string{"type": "node.create"}, 2, 2},
		{"storycreep_command_batches_total", map[string]string{"result": "revision_conflict"}, 3, 3},
		{"storycreep_command_revision_conflicts_total", map[string]string{"type": "board.rename"}, 3, 3},
		// The conflicts of offline replay, which the batch sent at once is not
		// among, nor the list refused whole.
		{"storycreep_offline_replay_batches_total", map[string]string{"result": "applied"}, 1, 1},
		{"storycreep_offline_replay_batches_total", map[string]string{"result": "revision_conflict"}, 2, 2},
		{"storycreep_offline_replay_batches_total", map[string]string{"result": "invalid"}, 0, 0},
		// The WebSocket connections, and the broadcast's lag.
		{"storycreep_websocket_connections", nil, 2, 2},
		{"storycreep_websocket_subscriptions", nil, 2, 2},
		{"storycreep_websocket_broadcast_lag_seconds", nil, broadcasts, broadcasts},
		// The job queue's depth, its dead letters, and its attempts.
		{"storycreep_jobs", map[string]string{"queue": "snapshot_build", "state": "available"}, 0, -1},
		{"storycreep_jobs", map[string]string{"queue": "default", "state": "discarded"}, 0, -1},
		{"storycreep_job_attempts_total", map[string]string{"kind": "snapshot_build", "outcome": "completed"}, 1, 1},
		{"storycreep_job_duration_seconds", map[string]string{"kind": "snapshot_build"}, 1, 1},
		// The snapshot build's duration.
		{"storycreep_snapshot_build_duration_seconds", map[string]string{"outcome": "ready"}, 1, 1},
		{"storycreep_snapshot_build_duration_seconds", map[string]string{"outcome": "error"}, 0, 0},
		// The pools' saturation.
		{"storycreep_db_pool_max_connections", map[string]string{"pool": "requests"}, 1, -1},
		{"storycreep_db_pool_max_connections", map[string]string{"pool": "workers"}, 1, -1},
		{"storycreep_db_pool_acquires_total", map[string]string{"pool": "requests"}, 1, -1},
		{"storycreep_db_pool_connections", map[string]string{"pool": "requests", "state": "idle"}, 0, -1},
		{"storycreep_db_pool_acquire_waits_total", map[string]string{"pool": "workers"}, 0, -1},
		{"storycreep_db_pool_acquire_wait_seconds_total", map[string]string{"pool": "requests"}, 0, -1},
		{"storycreep_db_pool_canceled_acquires_total", map[string]string{"pool": "requests"}, 0, -1},
	}
	// What is observed once a message is sent, or a job's attempt has
	// ended, may come a little after the answer that the test waited for.
	var failed []string
	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		families, err := s.metrics.registry.Gather()
		if err != nil {
			t.Fatal(err)
		}
		failed = nil
		for _, w := range wants {
			v, ok := metricValue(families, w.name, w.labels)
			if !ok || v < w.min || (w.max >= 0 && v > w.max) {
				failed = append(failed, w.name+" "+labelText(w.labels)+": "+formatValue(v, ok))
			}
		}
		// The maintenance login's pool has not opened, so it has no series.
		if _, ok := metricValue(families, "storycreep_db_pool_max_connections",
			map[string]string{"pool": "maintenance"}); ok {
			failed = append(failed, "the maintenance pool, which has not opened, has a series")
		}
		if len(failed) == 0 || time.Now().After(deadline) {
			break
		}
	}
	for _, f := range failed {
		t.Error(f)
	}
	// The admin port serves each of them.
	scrape := do(s.admin, http.MethodGet, "/metrics", nil)
	if scrape.status != http.StatusOK {
		t.Fatalf("/metrics: %d %s", scrape.status, scrape.body)
	}
	for _, w := range wants {
		if !bytes.Contains(scrape.body, []byte("# TYPE "+w.name+" ")) {
			t.Errorf("/metrics has no %s", w.name)
		}
	}
}

// labelText returns labels as Prometheus writes them, for a message.
func labelText(labels map[string]string) string {
	var b bytes.Buffer
	b.WriteByte('{')
	first := true
	for k, v := range labels {
		if !first {
			b.WriteByte(',')
		}
		first = false
		b.WriteString(k + "=\"" + v + "\"")
	}
	b.WriteByte('}')
	return b.String()
}

// formatValue returns a series' value, or that there is none, for a message.
func formatValue(v float64, ok bool) string {
	if !ok {
		return "no series"
	}
	return "got " + strconv.FormatFloat(v, 'g', -1, 64)
}

// failingCollector is a collector whose one metric fails with err, as the
// job queue's does while the database is down.
type failingCollector struct {
	desc *prometheus.Desc
	err  *error
}

func (c failingCollector) Describe(ch chan<- *prometheus.Desc) { ch <- c.desc }
func (c failingCollector) Collect(ch chan<- prometheus.Metric) {
	ch <- prometheus.NewInvalidMetric(c.desc, *c.err)
}

// goneScraper is the response of a scraper that went away: each write to it
// fails.
type goneScraper struct{ header http.Header }

func (w goneScraper) Header() http.Header     { return w.header }
func (goneScraper) Write([]byte) (int, error) { return 0, errors.New("write: broken pipe") }
func (goneScraper) WriteHeader(int)           {}

// TestScrapeErrorLog checks that what /metrics fails at is logged with one
// message, whatever failed, which error reporting groups its events by, and
// with promhttp's text, which names the failure, as the record's error: at
// the error level, which error reporting reports, what the server failed at,
// but at the warning level what it could not send to a scraper that went
// away.
//
// Verifies: NFR-OBS-04
func TestScrapeErrorLog(t *testing.T) {
	t.Parallel()
	log, logged := newTestLog()
	var err error
	registry := prometheus.NewRegistry()
	registry.MustRegister(failingCollector{desc: prometheus.NewDesc("test_failing", "A metric that fails.", nil,
		nil), err: &err})
	handler := promhttp.HandlerFor(registry, promhttp.HandlerOpts{ErrorLog: scrapeErrorLog{log},
		ErrorHandling: promhttp.ContinueOnError})
	for _, e := range []string{"the database is down", "the database is still down"} {
		err = errors.New(e)
		do(handler, http.MethodGet, "/metrics", nil)
	}
	rs := logged.records(t, scrapeErrorMessage)
	if len(rs) != 2 {
		t.Fatalf("the failed scrapes were logged as %d records of %q, want 2", len(rs), scrapeErrorMessage)
	}
	for i, want := range []string{"the database is down", "the database is still down"} {
		if text, _ := rs[i]["error"].(string); rs[i]["level"] != "ERROR" || !strings.Contains(text, want) {
			t.Errorf("the record of failed scrape %d is %v, want an error that says %q", i, rs[i], want)
		}
	}

	log, logged = newTestLog()
	registry = prometheus.NewRegistry()
	registry.MustRegister(prometheus.NewCounter(prometheus.CounterOpts{Name: "test_one", Help: "A counter."}),
		prometheus.NewCounter(prometheus.CounterOpts{Name: "test_two", Help: "Another counter."}))
	handler = promhttp.HandlerFor(registry, promhttp.HandlerOpts{ErrorLog: scrapeErrorLog{log},
		ErrorHandling: promhttp.ContinueOnError})
	handler.ServeHTTP(goneScraper{header: http.Header{}}, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	rs = logged.records(t, scrapeErrorMessage)
	if len(rs) == 0 {
		t.Fatal("the scrape whose scraper went away was not logged")
	}
	for _, r := range rs {
		if text, _ := r["error"].(string); r["level"] != "WARN" || !strings.Contains(text, "broken pipe") {
			t.Errorf("the scrape whose scraper went away was logged as %v, want a warning that says why", r)
		}
	}
}
