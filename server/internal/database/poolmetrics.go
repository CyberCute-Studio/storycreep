package database

import (
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
)

// PoolCollector is a Prometheus collector of the saturation of the server's
// pools of database connections (PRD NFR-OBS-02): of each, the connections
// in use, idle, and being opened, the most that it opens, and how many
// acquires of a connection it has had, how many of them waited for one, as
// none was idle, for one to be released or opened, for how long in all, and
// how many gave up waiting. A pool that waits often, or long, with as many
// connections in use as it opens at most, is saturated: the server needs
// more connections than it has, as the reference of STORYCREEP_DATABASE_URL
// says how to give it. One that waits with fewer opens connections anew, as
// once those that were idle for long have closed.
type PoolCollector struct {
	pools       []NamedPool
	connections *prometheus.Desc
	max         *prometheus.Desc
	acquires    *prometheus.Desc
	waits       *prometheus.Desc
	waited      *prometheus.Desc
	canceled    *prometheus.Desc
}

// NamedPool is a pool of the server's, by the name that labels it: Stat
// returns its statistics, or nil while it is not open, when it has no
// series. The collector reads nothing but them.
type NamedPool struct {
	Name string
	Stat func() *pgxpool.Stat
}

// NewPoolCollector returns the collector of pools.
func NewPoolCollector(pools ...NamedPool) *PoolCollector {
	labels := []string{"pool"}
	return &PoolCollector{
		pools: pools,
		connections: prometheus.NewDesc("storycreep_db_pool_connections",
			"The connections of a pool of this instance's connections to the database, by state: acquired, in use; "+
				"idle; or constructing, being opened. The pools are requests, which the API's requests and the "+
				"real-time hub use, workers, the job workers' own, while this instance runs jobs, and maintenance, "+
				"the maintenance login's, once the instance first needs it, as for a job or the instance admin "+
				"screens' overview.",
			[]string{"pool", "state"}, nil),
		max: prometheus.NewDesc("storycreep_db_pool_max_connections",
			"The most connections that a pool of this instance opens to the database, past which an acquire "+
				"waits for one to be released.", labels, nil),
		acquires: prometheus.NewDesc("storycreep_db_pool_acquires_total",
			"The connections that a pool of this instance has handed out.", labels, nil),
		waits: prometheus.NewDesc("storycreep_db_pool_acquire_waits_total",
			"The acquires of a pool of this instance that waited for a connection, as none was idle, for one "+
				"to be released or opened: a pool that waits often, with as many connections in use as it opens "+
				"at most, is saturated.", labels, nil),
		waited: prometheus.NewDesc("storycreep_db_pool_acquire_wait_seconds_total",
			"How long the acquires of a pool of this instance that waited for a connection waited, in all.",
			labels, nil),
		canceled: prometheus.NewDesc("storycreep_db_pool_canceled_acquires_total",
			"The acquires of a pool of this instance that gave up waiting for a connection, as the context of "+
				"what asked for it, a request or a job, ended.", labels, nil),
	}
}

func (c *PoolCollector) Describe(ch chan<- *prometheus.Desc) {
	for _, d := range []*prometheus.Desc{c.connections, c.max, c.acquires, c.waits, c.waited, c.canceled} {
		ch <- d
	}
}

func (c *PoolCollector) Collect(ch chan<- prometheus.Metric) {
	for _, p := range c.pools {
		s := p.Stat()
		if s == nil {
			continue
		}
		gauge := func(d *prometheus.Desc, v float64, labels ...string) {
			ch <- prometheus.MustNewConstMetric(d, prometheus.GaugeValue, v, append([]string{p.Name}, labels...)...)
		}
		counter := func(d *prometheus.Desc, v float64) {
			ch <- prometheus.MustNewConstMetric(d, prometheus.CounterValue, v, p.Name)
		}
		gauge(c.connections, float64(s.AcquiredConns()), "acquired")
		gauge(c.connections, float64(s.IdleConns()), "idle")
		gauge(c.connections, float64(s.ConstructingConns()), "constructing")
		gauge(c.max, float64(s.MaxConns()))
		counter(c.acquires, float64(s.AcquireCount()))
		counter(c.waits, float64(s.EmptyAcquireCount()))
		counter(c.waited, s.EmptyAcquireWaitTime().Seconds())
		counter(c.canceled, float64(s.CanceledAcquireCount()))
	}
}
