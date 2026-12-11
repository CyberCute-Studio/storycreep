package snapshot

import (
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

// outcomeReady and outcomeError are the outcomes of a build, as the metrics
// label them, with the failure codes (FailureCode): ready, a snapshot that a
// build made ready; error, an attempt that failed, as of the database, which
// a later attempt builds again, but not one that a cancellation cut short
// (Build).
const (
	outcomeReady = "ready"
	outcomeError = "error"
)

// outcomes are the outcomes of a build, which the metrics start at zero.
var outcomes = []string{outcomeReady, string(FailureValidation), string(FailureChanged), string(FailureBuild),
	outcomeError}

// metrics are the snapshot builds' Prometheus metrics (PRD FR-ADMIN-05 AC2,
// NFR-OBS-02): how long the builds that this instance's job workers ran
// took, by outcome.
type metrics struct {
	duration *prometheus.HistogramVec
}

func newMetrics() *metrics {
	m := &metrics{duration: prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name: "storycreep_snapshot_build_duration_seconds",
		Help: "How long the builds of snapshots that this instance ran took, from the read of the draft to the " +
			"snapshot's last write, by outcome: ready; validation_failed, validation_changed, or build_failed, " +
			"of a build that failed the snapshot, build_failed also of the last attempt of a job whose every " +
			"build before failed, which fails the snapshot without building it; or error, an attempt that " +
			"failed, as of the database, which a later attempt builds again. A build that found its snapshot no " +
			"longer building, as one that another attempt finished, or that was deleted, is not counted, nor " +
			"one that the instance's stop cut short, which a later attempt builds again, nor one that an " +
			"instance admin's cancellation of its job cut short, nor that cancellation's fail of the snapshot.",
		// From a small project's tenth of a second to the 10 minutes of
		// an attempt (buildTimeout).
		Buckets: []float64{0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 30, 60, 120, 300, 600},
	}, []string{"outcome"})}
	for _, o := range outcomes {
		m.duration.WithLabelValues(o)
	}
	return m
}

// observe counts a build that took elapsed and ended with outcome.
func (m *metrics) observe(outcome string, elapsed time.Duration) {
	m.duration.WithLabelValues(outcome).Observe(elapsed.Seconds())
}

// Collector returns the snapshot builds' metrics.
func (s *Service) Collector() prometheus.Collector {
	return s.metrics.duration
}
