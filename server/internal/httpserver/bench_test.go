package httpserver

import (
	"context"
	"encoding/json"
	"math/rand/v2"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/component"
	"github.com/CyberCute-Studio/storycreep/server/internal/connection"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/fixture"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/node"
	"github.com/CyberCute-Studio/storycreep/server/internal/ratelimit"
	"github.com/CyberCute-Studio/storycreep/server/internal/snapshot"
	"github.com/CyberCute-Studio/storycreep/server/internal/validation"
	"github.com/CyberCute-Studio/storycreep/server/internal/variable"
)

// The server's benchmarks (PRD §9.1, plan note N52) run against a project of
// the large fixture, which an owner, signed in, edits through the API, as the
// web app does, each in a copy of the database that the test binary loaded
// the fixture into once. CI's benchmark job runs them on a pull request's
// base and on its head, on one machine, and fails on a regression of more
// than 20% (cmd/benchgate); a benchmark checks its own target of §9.1.

// commandRoundTripTarget is NFR-PERF-07's target: the p95 of a command's
// round trip, server-side.
const commandRoundTripTarget = 150 * time.Millisecond

// roundTrips are the batches of BenchmarkCommandRoundTrip: what an author
// does most as they edit, each a batch of its own, as the web app sends it.
// Each batch is given n, a number that no other batch of the benchmarks has,
// which its value holds, so that every batch changes what it names: a batch
// that changed nothing, as one that sets a text that the node has already,
// would be timed as the no-op that the server makes of it, with no revision,
// no compilation, and no derivation.
var roundTrips = []struct {
	name  string
	batch func(m *benchModel, r *rand.Rand, n int) []wireCommand
}{
	{"node.update_text", func(m *benchModel, r *rand.Rand, n int) []wireCommand {
		return []wireCommand{{Type: string(node.Update), Payload: obj("id", pickOf(r, m.elements).id,
			"text", paragraph("The tide turns at "+strconv.Itoa(n)+"."))}}
	}},
	{"node.update_script", func(m *benchModel, r *rand.Rand, n int) []wireCommand {
		v := pickOf(r, m.ints)
		return []wireCommand{{Type: string(node.Update), Payload: obj("id", pickOf(r, m.elements).id,
			"on_enter", v.key+" += "+strconv.Itoa(n))}}
	}},
	{"node.move", func(m *benchModel, r *rand.Rand, n int) []wireCommand {
		// A fixture's positions, and a created node's, are whole numbers, and
		// no two batches have the same n, so that x is never the node's.
		return []wireCommand{{Type: string(node.Move), Payload: obj("nodes", []any{obj("id",
			pickOf(r, m.elements).id, "position", obj("x", float64(n)+0.5, "y", float64(r.IntN(20000))))})}}
	}},
	{"node.create_connected", func(m *benchModel, r *rand.Rand, _ int) []wireCommand {
		from := pickOf(r, m.elements)
		id := ids.Encode(ids.Node, ids.New())
		return []wireCommand{
			{Type: string(node.Create), Payload: obj("id", id, "board_id", from.board, "type", "element",
				"text", paragraph("A new line."), "position", obj("x", float64(r.IntN(20000)), "y", 0.0))},
			{Type: string(connection.Create), Payload: obj("id", ids.Encode(ids.Connection, ids.New()),
				"from_node_id", from.id, "to_node_id", id)},
		}
	}},
	{"connection.update_condition", func(m *benchModel, r *rand.Rand, n int) []wireCommand {
		v := pickOf(r, m.ints)
		return []wireCommand{{Type: string(connection.Update), Payload: obj("id", pickOf(r, m.connections),
			"condition", v.key+" >= "+strconv.Itoa(n))}}
	}},
	{"variable.set_default", func(m *benchModel, r *rand.Rand, n int) []wireCommand {
		return []wireCommand{{Type: string(variable.SetDefault), Payload: obj("id", pickOf(r, m.ints).id,
			"default", n)}}
	}},
}

// The targets of the usage queries: the p95 of a variable's (FR-DEP-01 AC2)
// and of a component's (FR-COMP-04 AC2), server-side, for a project of
// 5,000 nodes, which the large fixture's 10,000 exceed.
const (
	variableUsagesTarget  = 200 * time.Millisecond
	componentUsagesTarget = 300 * time.Millisecond
)

// usageQueries are the requests of BenchmarkUsages: a page of the largest
// size of each list of usages, of a variable or a component of the fixture
// that each request picks anew, as the panel of a variable's or a
// component's usages reads it.
var usageQueries = []struct {
	name   string
	target time.Duration
	path   func(m *benchModel, r *rand.Rand, project string) string
}{
	{"variable_reads", variableUsagesTarget, func(m *benchModel, r *rand.Rand, p string) string {
		return variableUsagesPath(p, pickOf(r, m.variables), "read")
	}},
	{"variable_writes", variableUsagesTarget, func(m *benchModel, r *rand.Rand, p string) string {
		return variableUsagesPath(p, pickOf(r, m.variables), "write")
	}},
	{"component_speakers", componentUsagesTarget, func(m *benchModel, r *rand.Rand, p string) string {
		return componentUsagesPath(p, pickOf(r, m.components), "speaker")
	}},
	{"component_mentions", componentUsagesTarget, func(m *benchModel, r *rand.Rand, p string) string {
		return componentUsagesPath(p, pickOf(r, m.components), "mention")
	}},
	{"component_reads", componentUsagesTarget, func(m *benchModel, r *rand.Rand, p string) string {
		return componentUsagesPath(p, pickOf(r, m.components), "read")
	}},
	{"component_writes", componentUsagesTarget, func(m *benchModel, r *rand.Rand, p string) string {
		return componentUsagesPath(p, pickOf(r, m.components), "write")
	}},
}

// firstBatch is the n of the benchmarks' first batch, beyond every number
// that a fixture's texts, scripts, conditions, and defaults hold, so that no
// batch's value is one that the fixture gave.
const firstBatch = 1_000

// Verifies: NFR-PERF-07
func BenchmarkCommandRoundTrip(b *testing.B) {
	bs := newBenchServer(b, fixture.Large)
	n := firstBatch
	for _, rt := range roundTrips {
		// go test runs a sub-benchmark's function again for each of its runs
		// (-count), so the source is the sub-benchmark's own, and a later run
		// edits other entities than the first did.
		r := rand.New(rand.NewPCG(1, 0x45))
		b.Run(rt.name, func(b *testing.B) {
			var took []time.Duration
			for b.Loop() {
				// The batch is made with the timer stopped, so that ns/op,
				// which the build is gated on too, times the round trip
				// alone, as p95-ms does.
				b.StopTimer()
				n++
				body := commandBatch(b, rt.batch(bs.model, r, n)...)
				b.StartTimer()
				// The owner edits from one address, as a person does, and
				// as the fixture was sent from, so that the rate limiter
				// counts each batch in the rows that it counted the
				// others in.
				start := time.Now()
				res := send(bs.s.main, http.MethodPost, bs.path, body, "", bs.header)
				took = append(took, time.Since(start))
				if res.status != http.StatusOK {
					b.Fatalf("%s: %d %s", rt.name, res.status, res.body)
				}
			}
			p95 := percentile(took, 95)
			b.ReportMetric(float64(p95)/float64(time.Millisecond), "p95-ms")
			if p95 >= commandRoundTripTarget {
				b.Errorf("NFR-PERF-07: the p95 of %s is %v, want under %v", rt.name, p95, commandRoundTripTarget)
			}
		})
	}
}

// BenchmarkUsages times the usage queries of a variable and of a component,
// each a page of 200 usages, the largest, as a client reads the first page
// of each list, and checks the p95 of each against its target.
//
// Verifies: FR-DEP-01/AC2, FR-COMP-04/AC2
func BenchmarkUsages(b *testing.B) {
	bs := newBenchServer(b, fixture.Large)
	for _, q := range usageQueries {
		r := rand.New(rand.NewPCG(1, 0x46))
		b.Run(q.name, func(b *testing.B) {
			var took []time.Duration
			for b.Loop() {
				b.StopTimer()
				path := q.path(bs.model, r, bs.project) + "&limit=200"
				b.StartTimer()
				start := time.Now()
				res := send(bs.s.main, http.MethodGet, path, nil, "", bs.header)
				took = append(took, time.Since(start))
				if res.status != http.StatusOK {
					b.Fatalf("%s: %d %s", path, res.status, res.body)
				}
			}
			p95 := percentile(took, 95)
			b.ReportMetric(float64(p95)/float64(time.Millisecond), "p95-ms")
			if p95 >= q.target {
				b.Errorf("the p95 of %s is %v, want under %v (FR-DEP-01 AC2, FR-COMP-04 AC2)", q.name, p95, q.target)
			}
		})
	}
}

// usageCountsTarget is the target of the read of every variable's usage
// counts of the large fixture's project, its 1,000 variables in pages of 200,
// as the variables' list reads them to sort by them (PRD FR-VAR-05), which
// no criterion bounds: the time of the usage query of one variable
// (variableUsagesTarget), as the list's sort waits for them once.
const usageCountsTarget = variableUsagesTarget

// BenchmarkVariableUsageCounts times the read of the usage counts of every
// variable of the large fixture's project, page by page, as the variables'
// list reads them, and checks the p95 of the whole read against its target.
func BenchmarkVariableUsageCounts(b *testing.B) {
	bs := newBenchServer(b, fixture.Large)
	var took []time.Duration
	var counted int
	for b.Loop() {
		start := time.Now()
		counted = 0
		for cursor := ""; ; {
			path := usageCountsPath(bs.project) + "limit=200"
			if cursor != "" {
				path += "&cursor=" + cursor
			}
			res := send(bs.s.main, http.MethodGet, path, nil, "", bs.header)
			var page api.Page[json.RawMessage]
			if res.status != http.StatusOK || json.Unmarshal(res.body, &page) != nil {
				b.Fatalf("%s: %d %s", path, res.status, res.body)
			}
			counted += len(page.Items)
			if page.NextCursor == nil {
				break
			}
			cursor = *page.NextCursor
		}
		took = append(took, time.Since(start))
	}
	if counted != len(bs.model.variables) {
		b.Errorf("the counts are of %d variables, want the fixture's %d", counted, len(bs.model.variables))
	}
	p95 := percentile(took, 95)
	b.ReportMetric(float64(p95)/float64(time.Millisecond), "p95-ms")
	if p95 >= usageCountsTarget {
		b.Errorf("the p95 of the usage counts' read is %v, want under %v", p95, usageCountsTarget)
	}
}

// validationTarget is NFR-PERF-10's target, the validation of the large
// fixture's project, server-side, which is FR-DEP-03 AC2's of a project of
// 5,000 nodes, the large fixture's half.
const validationTarget = 3 * time.Second

// BenchmarkValidation times the validation of the large fixture's project,
// as a client reads its report, and checks the p95 against its target.
//
// Verifies: NFR-PERF-10, FR-DEP-03/AC2
func BenchmarkValidation(b *testing.B) {
	bs := newBenchServer(b, fixture.Large)
	path := validationPath(bs.project)
	var took []time.Duration
	var last response
	for b.Loop() {
		start := time.Now()
		last = send(bs.s.main, http.MethodGet, path, nil, "", bs.header)
		took = append(took, time.Since(start))
		if last.status != http.StatusOK {
			b.Fatalf("%s: %d %s", path, last.status, last.body)
		}
	}
	var report struct {
		Counts   map[string]int `json:"counts"`
		Findings []struct {
			Code string `json:"code"`
		} `json:"findings"`
	}
	if err := json.Unmarshal(last.body, &report); err != nil {
		b.Fatal(err)
	}
	codes := map[string]int{}
	for _, f := range report.Findings {
		codes[f.Code]++
	}
	b.Logf("the report is %d bytes, of %v, by code %v", len(last.body), report.Counts, codes)
	p95 := percentile(took, 95)
	b.ReportMetric(float64(p95)/float64(time.Millisecond), "p95-ms")
	if p95 >= validationTarget {
		b.Errorf("the p95 of the validation is %v, want under %v (NFR-PERF-10, FR-DEP-03 AC2)", p95, validationTarget)
	}
}

// snapshotBuildTarget is NFR-PERF-12's target, the build of a snapshot of
// the large fixture's project, server-side.
const snapshotBuildTarget = 20 * time.Second

// snapshotBuilds is how many builds BenchmarkSnapshotBuild times, whatever
// -benchtime asks: a build of large takes seconds, so the 300 iterations of
// CI's benchmark job would take over 20 minutes, past the ten that a run of
// every benchmark has, while ten builds take about a minute.
const snapshotBuilds = 10

// BenchmarkSnapshotBuild times the build of a snapshot of the large
// fixture's project, as its job builds it: the read of the draft, its
// validation, its serialization, the validation of its files against the
// published format's schemas, and their storage. The owner publishes each
// snapshot first through the API, as a client publishes it, acknowledging
// the report's warnings, which the timed build leaves out, and the build
// must make it ready. It builds snapshotBuilds snapshots, or fewer if the
// loop ends first, and the loop's later iterations do nothing, so it reports
// the mean of the builds as its ns/op, which would otherwise be their total
// spread over every iteration.
//
// Verifies: NFR-PERF-12
func BenchmarkSnapshotBuild(b *testing.B) {
	bs := newBenchServer(b, fixture.Large)
	ctx := context.Background()
	res := send(bs.s.main, http.MethodGet, projectPath(bs.project), nil, "", bs.header)
	var p struct {
		WorkspaceID string `json:"workspace_id"`
	}
	if res.status != http.StatusOK || json.Unmarshal(res.body, &p) != nil {
		b.Fatalf("the project: %d %s", res.status, res.body)
	}
	ws, err := ids.Decode(ids.Workspace, p.WorkspaceID)
	if err != nil {
		b.Fatal(err)
	}
	res = send(bs.s.main, http.MethodGet, validationPath(bs.project), nil, "", bs.header)
	var report validation.Report
	if res.status != http.StatusOK || json.Unmarshal(res.body, &report) != nil {
		b.Fatalf("the report: %d %s", res.status, res.body)
	}
	var took []time.Duration
	version := 0
	for b.Loop() {
		if len(took) == snapshotBuilds {
			continue
		}
		version++
		res := send(bs.s.main, http.MethodPost, snapshotsPath(bs.project),
			publishBody(b, "1.0."+strconv.Itoa(version), report), "", bs.header)
		var published snapshot.Snapshot
		if res.status != http.StatusAccepted || json.Unmarshal(res.body, &published) != nil {
			b.Fatalf("the publication: %d %s", res.status, res.body)
		}
		id, err := ids.Decode(ids.Snapshot, published.ID)
		if err != nil {
			b.Fatal(err)
		}
		start := time.Now()
		if err := bs.s.snapshots.Build(ctx, ws, id); err != nil {
			b.Fatal(err)
		}
		took = append(took, time.Since(start))
		res = send(bs.s.main, http.MethodGet, snapshotsPath(bs.project)+"/"+published.ID, nil, "", bs.header)
		var built snapshot.Snapshot
		if res.status != http.StatusOK || json.Unmarshal(res.body, &built) != nil || built.Status != snapshot.Ready {
			b.Fatalf("the built snapshot: %d %s, want ready", res.status, res.body)
		}
	}
	var total time.Duration
	for _, d := range took {
		total += d
	}
	b.ReportMetric(float64(total)/float64(len(took)), "ns/op")
	p95 := percentile(took, 95)
	b.ReportMetric(float64(p95)/float64(time.Millisecond), "p95-ms")
	b.Logf("timed %d builds", len(took))
	if p95 >= snapshotBuildTarget {
		b.Errorf("NFR-PERF-12: the p95 of the build is %v, want under %v", p95, snapshotBuildTarget)
	}
}

// diffTarget is NFR-PERF-13's target, the diff of two snapshots of the large
// fixture's project, server-side, and FR-SNAP-04 AC3's, of two snapshots of
// 5,000 entities, which large's exceed.
const diffTarget = 2 * time.Second

// diffRuns is how many diffs BenchmarkDiff times, whatever -benchtime asks,
// as BenchmarkSnapshotBuild times snapshotBuilds builds: a diff of large
// reads two snapshots of megabytes, so the 300 iterations of CI's benchmark
// job would take minutes of the ten that a run of every benchmark has.
const diffRuns = 20

// diffEdits is how many times BenchmarkDiff's second release follows the
// first by each of roundTrips' batches, as an author edits between two
// releases: texts, scripts, positions, connected nodes added, conditions,
// and defaults, every edit a change of the diff.
const diffEdits = 40

// BenchmarkDiff times the diff of two releases of the large fixture's
// project through the API, as the web app's diff view reads it: the
// fixture's, and one after diffEdits of each of roundTrips' batches, which
// the owner publishes and the benchmark builds first, as
// BenchmarkSnapshotBuild does. It times diffRuns diffs, or fewer if the loop
// ends first, and the loop's later iterations do nothing, so it reports the
// mean of the diffs as its ns/op, and checks their p95 against the target.
//
// Verifies: NFR-PERF-13, FR-SNAP-04/AC3
func BenchmarkDiff(b *testing.B) {
	bs := newBenchServer(b, fixture.Large)
	res := send(bs.s.main, http.MethodGet, projectPath(bs.project), nil, "", bs.header)
	var p struct {
		WorkspaceID string `json:"workspace_id"`
	}
	if res.status != http.StatusOK || json.Unmarshal(res.body, &p) != nil {
		b.Fatalf("the project: %d %s", res.status, res.body)
	}
	ws, err := ids.Decode(ids.Workspace, p.WorkspaceID)
	if err != nil {
		b.Fatal(err)
	}
	release := func(version string) string {
		b.Helper()
		res := send(bs.s.main, http.MethodGet, validationPath(bs.project), nil, "", bs.header)
		var report validation.Report
		if res.status != http.StatusOK || json.Unmarshal(res.body, &report) != nil {
			b.Fatalf("the report: %d %s", res.status, res.body)
		}
		res = send(bs.s.main, http.MethodPost, snapshotsPath(bs.project), publishBody(b, version, report), "",
			bs.header)
		var published snapshot.Snapshot
		if res.status != http.StatusAccepted || json.Unmarshal(res.body, &published) != nil {
			b.Fatalf("the publication of %s: %d %s", version, res.status, res.body)
		}
		id, err := ids.Decode(ids.Snapshot, published.ID)
		if err != nil {
			b.Fatal(err)
		}
		if err := bs.s.snapshots.Build(context.Background(), ws, id); err != nil {
			b.Fatal(err)
		}
		return published.ID
	}
	from := release("1.0.0")
	r := rand.New(rand.NewPCG(80, 13))
	n := firstBatch
	for range diffEdits {
		var cmds []wireCommand
		for _, rt := range roundTrips {
			n++
			cmds = append(cmds, rt.batch(bs.model, r, n)...)
		}
		if res := send(bs.s.main, http.MethodPost, bs.path, commandBatch(b, cmds...), "", bs.header); res.status !=
			http.StatusOK {
			b.Fatalf("the edits: %d %s", res.status, res.body)
		}
	}
	to := release("1.1.0")
	body := jsonBody(b, map[string]any{"from": from, "to": to})
	var took []time.Duration
	var last response
	for b.Loop() {
		if len(took) == diffRuns {
			continue
		}
		start := time.Now()
		last = send(bs.s.main, http.MethodPost, diffPath(bs.project), body, "", bs.header)
		took = append(took, time.Since(start))
		if last.status != http.StatusOK {
			b.Fatalf("the diff: %d %s", last.status, last.body)
		}
	}
	var d struct {
		Summary   map[string]any `json:"summary"`
		Truncated bool           `json:"truncated"`
	}
	if err := json.Unmarshal(last.body, &d); err != nil {
		b.Fatal(err)
	}
	b.Logf("timed %d diffs; the diff is %d bytes, truncated %v, of %v", len(took), len(last.body), d.Truncated,
		d.Summary)
	var total time.Duration
	for _, t := range took {
		total += t
	}
	b.ReportMetric(float64(total)/float64(len(took)), "ns/op")
	p95 := percentile(took, 95)
	b.ReportMetric(float64(p95)/float64(time.Millisecond), "p95-ms")
	if p95 >= diffTarget {
		b.Errorf("NFR-PERF-13: the p95 of the diff is %v, want under %v", p95, diffTarget)
	}
}

// searchTarget is NFR-PERF-09's target, the p95 of a project search's first
// page, server-side, on large, which is FR-PROJ-03 AC1's of a project of
// 5,000 nodes, the large fixture's half.
const searchTarget = 300 * time.Millisecond

// searchQueries are the queries of BenchmarkSearch, each the first page of
// its results, of the default size, as a client reads it: a word that most
// of the fixture's texts hold, which ranks the most documents; the start of
// several of its words; two words that many texts hold both of; a noun of
// its titles and keys; a cast member's name, which few documents hold; and a
// word of every kind's, filtered to nodes.
var searchQueries = []struct{ name, q, kind string }{
	{"common_word", "the", ""},
	{"prefix", "lan", ""},
	{"two_words", "storm harbour", ""},
	{"noun", "compass", ""},
	{"name", "elara", ""},
	{"nodes", "lantern", "node"},
}

// BenchmarkSearch times the searches of the large fixture's project, each
// the first page of its results, and checks the p95 of each against
// NFR-PERF-09's target.
//
// Verifies: NFR-PERF-09, FR-PROJ-03/AC1
func BenchmarkSearch(b *testing.B) {
	bs := newBenchServer(b, fixture.Large)
	for _, q := range searchQueries {
		b.Run(q.name, func(b *testing.B) {
			var params []string
			if q.kind != "" {
				params = []string{"type", q.kind}
			}
			path := searchPath(bs.project, q.q, params...)
			var took []time.Duration
			var last response
			for b.Loop() {
				start := time.Now()
				last = send(bs.s.main, http.MethodGet, path, nil, "", bs.header)
				took = append(took, time.Since(start))
				if last.status != http.StatusOK {
					b.Fatalf("%s: %d %s", path, last.status, last.body)
				}
			}
			var page struct {
				Items []json.RawMessage `json:"items"`
			}
			if err := json.Unmarshal(last.body, &page); err != nil {
				b.Fatal(err)
			}
			if len(page.Items) == 0 {
				b.Errorf("the search for %q finds nothing in the fixture, so it times no ranking", q.q)
			}
			p95 := percentile(took, 95)
			b.ReportMetric(float64(p95)/float64(time.Millisecond), "p95-ms")
			if p95 >= searchTarget {
				b.Errorf("NFR-PERF-09: the p95 of the search for %q is %v, want under %v", q.q, p95, searchTarget)
			}
		})
	}
}

// statisticsTarget is the p95 of a read of the writing statistics, server
// side, on large, that BenchmarkStatistics holds them under: half of the
// second within which FR-TEXT-06 AC1 has the counts follow an edit, the rest
// left to the batch, the real-time channel, and the page.
const statisticsTarget = 500 * time.Millisecond

// BenchmarkStatistics times the reads of the writing statistics of the large
// fixture's project, the project's and each board's, which add up the
// counts of its 10,000 nodes and their connections, and a node's, and checks
// the p95 of each against statisticsTarget: a read adds up stored counts,
// rather than counting any text.
//
// Verifies: FR-TEXT-06/AC1
func BenchmarkStatistics(b *testing.B) {
	bs := newBenchServer(b, fixture.Large)
	for _, c := range []struct{ name, path string }{
		{"project", projectPath(bs.project) + "/statistics"},
		{"node", projectPath(bs.project) + "/nodes/" + bs.model.elements[0].id + "/statistics"},
	} {
		b.Run(c.name, func(b *testing.B) {
			var took []time.Duration
			for b.Loop() {
				start := time.Now()
				res := send(bs.s.main, http.MethodGet, c.path, nil, "", bs.header)
				took = append(took, time.Since(start))
				if res.status != http.StatusOK {
					b.Fatalf("%s: %d %s", c.path, res.status, res.body)
				}
			}
			p95 := percentile(took, 95)
			b.ReportMetric(float64(p95)/float64(time.Millisecond), "p95-ms")
			if p95 >= statisticsTarget {
				b.Errorf("the p95 of the read of the %s's statistics is %v, want under %v", c.name, p95,
					statisticsTarget)
			}
		})
	}
}

// benchServer is a server with a project of a fixture, which its owner,
// signed in, edits.
type benchServer struct {
	s       *server
	project string
	path    string
	header  http.Header
	model   *benchModel
}

// newBenchServer returns a server with a project of the fixture of the size,
// seed 1, which the owner sent to the command endpoint as cmd/fixturegen
// does, on a database of the benchmark's own, a copy of the one that the
// test binary loaded the fixture into once (benchFixtureOf), and what its
// commands may name.
func newBenchServer(b *testing.B, size fixture.Size) *benchServer {
	b.Helper()
	if testing.Short() {
		b.Skip("skipped with -short: needs PostgreSQL, which the benchmarks run in Docker")
	}
	f := benchFixtureOf(b, size)
	d := f.frozen.New(b)
	s := serverOn(b, d, inviteEnv("open", nil))
	unlimited(s)
	// The owner that inviteServer's setup made, in the database that the
	// fixture was loaded into, which this one copies.
	owner := signIn(b, s.main, "admin@example.com")
	// The copy leaves a checkpoint of what CREATE DATABASE wrote to come,
	// which would land in the timed batches of some runs and not of others,
	// and none of its pages in PostgreSQL's buffers, so the benchmarks start
	// from a database that is vacuumed, analyzed, checkpointed, and read into
	// the buffers, as a project that has been edited a while is. The
	// fixture's database was vacuumed before it was frozen, so the vacuum of
	// the copy skips its pages.
	ctx, admin := context.Background(), d.Admin(b)
	for _, stmt := range []string{"VACUUM (ANALYZE)", "CHECKPOINT", `SELECT count(pg_prewarm(oid)) FROM pg_class
		WHERE relkind IN ('r', 'i', 't', 'm') AND relpersistence <> 't'`} {
		if _, err := admin.Exec(ctx, stmt); err != nil {
			b.Fatalf("%s: %v", stmt, err)
		}
	}
	return &benchServer{s: s, project: f.project, path: commandsPath(f.project), header: owner.header(true),
		model: f.model}
}

// benchFixture is a fixture's project, which its owner sent to the command
// endpoint, in a frozen database that each benchmark's is a copy of
// (newBenchServer), and what its commands may name.
type benchFixture struct {
	frozen  *dbtest.Frozen
	project string
	model   *benchModel
}

// benchFixtures are the fixtures that the test binary's benchmarks have
// loaded, by size (benchFixtureOf).
var benchFixtures = struct {
	sync.Mutex
	of map[fixture.Size]*benchFixture
}{of: map[fixture.Size]*benchFixture{}}

// benchFixtureOf returns the fixture of the size, seed 1, which the first
// benchmark of the test binary that asks for it loads, as cmd/fixturegen
// does, and freezes, so that a run of the benchmarks, a go test of its own in
// CI, loads each fixture once, which takes minutes for large, rather than
// once for each benchmark, while each benchmark has a database of its own.
func benchFixtureOf(b *testing.B, size fixture.Size) *benchFixture {
	b.Helper()
	benchFixtures.Lock()
	defer benchFixtures.Unlock()
	if f := benchFixtures.of[size]; f != nil {
		return f
	}
	s, d, owner, ws := inviteServer(b, "open", nil)
	unlimited(s)
	f, err := fixture.Generate(size, 1)
	if err != nil {
		b.Fatal(err)
	}
	p := createProject(b, s.main, owner, ws, f.Name).ID
	start := time.Now()
	sender := fixture.Sender{Client: &http.Client{Transport: handlerTransport{s.main}},
		Endpoint: "http://localhost:8080" + commandsPath(p), Header: owner.header(true)}
	if err := sender.Send(context.Background(), f); err != nil {
		b.Fatal(err)
	}
	b.Logf("loaded the %s fixture, %d batches, in %v", size, len(f.Batches), time.Since(start).Round(time.Millisecond))
	// The fixture's tests load every size but large, which only the
	// benchmarks do, so they check here that its expressions compile, as
	// the tests do of the others'.
	ctx, admin := context.Background(), d.Admin(b)
	var invalid int
	if err := admin.QueryRow(ctx, `SELECT count(*) FROM expression WHERE project_id = $1 AND NOT is_valid`,
		decode(b, ids.Project, p)).Scan(&invalid); err != nil {
		b.Fatal(err)
	}
	if invalid > 0 {
		b.Fatalf("%d expressions of the %s fixture do not compile", invalid, size)
	}
	// pg_prewarm, which PostgreSQL's images ship, reads a copy's pages into
	// the buffers (newBenchServer).
	for _, stmt := range []string{"VACUUM (ANALYZE)", "CREATE EXTENSION pg_prewarm"} {
		if _, err := admin.Exec(ctx, stmt); err != nil {
			b.Fatalf("%s: %v", stmt, err)
		}
	}
	var bytes string
	if err := admin.QueryRow(ctx, "SELECT pg_size_pretty(pg_database_size(current_database()))").Scan(&bytes); err != nil {
		b.Fatal(err)
	}
	b.Logf("the %s fixture's database is %s", size, bytes)
	loaded := &benchFixture{frozen: d.Freeze(b), project: p, model: newBenchModel(b, f)}
	benchFixtures.of[size] = loaded
	return loaded
}

// unlimited lifts the rate limits of the server's owner: the benchmarks send
// many more batches, and requests that read, in a minute than a person does.
func unlimited(s *server) {
	policy := ratelimit.DefaultPolicy()
	for _, bucket := range []ratelimit.Bucket{ratelimit.Write, ratelimit.Read} {
		policy.Rates[bucket].Limits[ratelimit.User] = 1_000_000
		policy.Rates[bucket].Limits[ratelimit.IP] = 1_000_000
	}
	s.limits = ratelimit.New(readyDB{s.ready}, policy)
}

// handlerTransport is an http.RoundTripper that serves each request with a
// handler, as a server of its own would: with the request's Content-Length,
// which a client's request of a body of its length declares, and closing its
// body once served, as a RoundTripper must.
type handlerTransport struct{ h http.Handler }

func (t handlerTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.Body != nil {
		defer r.Body.Close()
	}
	in := httptest.NewRequestWithContext(r.Context(), r.Method, r.URL.String(), r.Body)
	in.Header = r.Header.Clone()
	in.ContentLength = r.ContentLength
	w := httptest.NewRecorder()
	t.h.ServeHTTP(w, in)
	return w.Result(), nil
}

// benchModel is what the benchmarks' commands and queries name of a
// fixture: its elements, the connections that leave them, its global int
// variables, and the IDs of all its variables and of its components.
type benchModel struct {
	elements    []benchNode
	connections []string
	ints        []benchVariable
	variables   []string
	components  []string
}

type benchNode struct{ id, board string }

type benchVariable struct{ id, key string }

// benchPayload holds the fields of the fixture's payloads that newBenchModel
// reads.
type benchPayload struct {
	ID       string `json:"id"`
	BoardID  string `json:"board_id"`
	Type     string `json:"type"`
	Key      string `json:"key"`
	Scope    string `json:"scope"`
	FromPort string `json:"from_port"`
	IsEnding bool   `json:"is_ending"`
}

// newBenchModel reads the model of the fixture from its commands.
func newBenchModel(b *testing.B, f *fixture.Fixture) *benchModel {
	b.Helper()
	m := &benchModel{}
	for _, batch := range f.Batches {
		for _, c := range batch {
			var p benchPayload
			if err := json.Unmarshal(c.Payload, &p); err != nil {
				b.Fatal(err)
			}
			switch {
			case c.Type == node.Create && p.Type == "element" && !p.IsEnding:
				m.elements = append(m.elements, benchNode{id: p.ID, board: p.BoardID})
			case c.Type == connection.Create && p.FromPort == "":
				m.connections = append(m.connections, p.ID)
			case c.Type == component.Create:
				m.components = append(m.components, p.ID)
			}
			if c.Type == variable.Create {
				m.variables = append(m.variables, p.ID)
				if p.Scope == "global" && p.Type == "int" {
					m.ints = append(m.ints, benchVariable{id: p.ID, key: p.Key})
				}
			}
		}
	}
	if len(m.elements) == 0 || len(m.connections) == 0 || len(m.ints) == 0 || len(m.components) == 0 {
		b.Fatalf("the %s fixture has %d elements, %d connections that leave them, %d global ints, and %d components",
			f.Size, len(m.elements), len(m.connections), len(m.ints), len(m.components))
	}
	return m
}

// pickOf returns a random element of xs, which is not empty.
func pickOf[T any](r *rand.Rand, xs []T) T { return xs[r.IntN(len(xs))] }

// percentile returns the pth percentile of the durations, the smallest that
// p in 100 of them are at most.
func percentile(ds []time.Duration, p int) time.Duration {
	if len(ds) == 0 {
		return 0
	}
	sorted := slices.Clone(ds)
	slices.Sort(sorted)
	return sorted[max((len(sorted)*p+99)/100-1, 0)]
}
