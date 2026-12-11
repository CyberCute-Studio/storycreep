// Package realtime is the real-time channel (PRD FR-RT-01, FR-RT-02,
// ADR-005, plan note N59): the WebSocket hub of each server process, which
// tells the sessions that subscribe to a project of each batch of commands
// that commits to it, wherever it committed, so that other tabs, other
// devices, and other users see it at once.
//
// The operation log is the source of truth, and the socket only a way to be
// told of it sooner (AC3). Each process keeps one connection to PostgreSQL
// that LISTENs on Channel, and the pipeline's Notifier sends a notification
// of each batch once it has committed, with nothing but the project's ID and
// the batch's seq (Payload), however large the batch (FR-RT-02 AC2). A hub
// told of a seq reads the operations that each of the project's subscribers
// has not been sent from the log, as that subscriber, and sends them in the
// order of their seqs, which commit in order without a gap (plan note N30).
// A notification can be lost, as while the LISTEN connection reconnects, so
// once it has LISTENed again, and every 30 seconds, the hub reads the seq of
// each project that its sessions subscribe to, and sends what it missed.
//
// The hub also tells each socket opened with the session cookie that its
// account's notifications changed (PRD FR-COMMENT-02, package
// notification), whatever it subscribes to: the transaction that changes an
// account's notifications sends a notification of the account's UUID on
// notification.Channel, which the LISTEN connection LISTENs on too, and the
// hub marks each of the account's sockets in the process (Hub.inform), which
// sends {"type": "notifications"} once, however many marks came meanwhile,
// once it has checked its credential again. A notification is missed only
// while the LISTEN connection does not LISTEN, so once it LISTENs again, the
// hub marks every socket of a session, which reads its account's
// notifications again. A socket of an API token is never told, as the
// notifications' routes take a session alone (FR-AUTH-04).
//
// A session subscribes to a project with the seq of the latest operation
// that it has, and is sent the operations after it, or, when the log no
// longer has them all, or more than MaxCatchUp follow it, told to reload the
// project instead (resync_required). It may subscribe to a project that it
// can read, and a project that it cannot, or that does not exist, is refused
// alike, so that the refusal does not tell that the project exists (FR-RT-01
// AC2). The socket's credential, its session or its API token, and the
// session's access to each project are checked again before each page of
// operations that it is sent, so that a session that is revoked, or a member
// who is removed, is sent nothing more.
package realtime

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/prometheus/client_golang/prometheus"

	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
)

// Channel is the channel of PostgreSQL's LISTEN and NOTIFY that the
// Notifier sends each committed batch's notification on, and every hub
// LISTENs on.
const Channel = "storycreep_operations"

// The bounds of a hub.
const (
	// MaxSubscriptions is how many projects one socket may subscribe to: the
	// project open in the tab, and those pinned for offline use, which are
	// kept current while online (PRD FR-OFF-02).
	MaxSubscriptions = 100
	// MaxConnectionsPerUser is how many sockets one user may have open to one
	// process at a time, so that a user cannot hold the process's memory with
	// sockets, which the rate limit of connects lets them open 30 a minute.
	MaxConnectionsPerUser = 50
	// MaxCatchUp is how many operations a subscription is sent of those that
	// it missed, as it subscribes, or once its hub hears of them, before it
	// is told to reload the project instead: reading the project anew is then
	// cheaper than replaying them.
	MaxCatchUp = 10_000
	// pageRows and pageBytes bound a page of the log that a subscription is
	// sent at once (commands.ReadLog), pageBytes by its operations' JSON: it
	// is read whole, in one transaction, before it is sent, so the bounds
	// hold how much a socket's delivery holds in memory, whatever its batches
	// hold, however well the log compresses them.
	pageRows  = 100
	pageBytes = 1 << 20
	// maxMessageBytes is the most that a client's message may hold. A
	// subscription's message is a few dozen bytes.
	maxMessageBytes = 4 << 10
	// maxQueued is how many of a client's messages may wait for the socket
	// to handle them, past which the socket reads no more until it has: a
	// client sends a message a project, once.
	maxQueued = 32
	// readSlots is how many of a hub's checks of a credential and reads of
	// the log run at once, so that a batch of a busy project, which each of
	// its many subscribers checks and reads as its own, never takes more of
	// the pool's connections than these from the requests: pgx's pool has 4
	// at least. What else the hub reads takes a connection outside them, as
	// a request does: a subscription's count in the rate limit and its
	// project's workspace (subscribe), one at a time for each socket, as its
	// client sends them, as its requests would, and the poller's seqs, one
	// workspace at a time.
	readSlots = 2
)

// Defaults of a hub's timing (Options).
const (
	defaultHeartbeat = 25 * time.Second
	// defaultSilenceTimeout is how long a socket may hear nothing from its
	// client, neither a message nor a pong, before it is closed: three
	// heartbeats, so that the pong of a client that reads the operations
	// that it was sent, which waits behind them in the connection's buffers,
	// is late by up to a write's WriteTimeout, and a client that has gone
	// without a word, as a laptop that sleeps, is found gone within two
	// minutes, however its project commits.
	defaultSilenceTimeout = 75 * time.Second
	defaultPollInterval   = 30 * time.Second
	defaultWriteTimeout   = 30 * time.Second
	// readTimeout is how long one of the hub's reads of the database may take:
	// a socket's check of its credential, or its read of a project and a page
	// of its log, each in one of the hub's slots of reads, a subscription's
	// count in the rate limit and its read of its project's workspace, and the
	// poll's read of a workspace's seqs, past which the hub takes the database
	// for one that does not answer, as one whose connection failed over
	// without a word, which would otherwise hold the read until the system
	// gives up on the connection, as long as a quarter of an hour, and with it
	// a slot that every socket's deliveries share, the socket's loop, and its
	// heartbeats, or the poll that every lost notification waits for: the
	// socket closes with 1011 then, after which its client connects again, and
	// the poll reads the workspace again at its next. A read of the hub takes
	// milliseconds of a database that answers.
	readTimeout = 30 * time.Second
	// shutdownWriteGrace is how long a socket's write in flight as the hub
	// shuts down may take before it is cut, which leaves the socket without
	// its close of 1001, so that a client that reads too slowly does not hold
	// the server's shutdown, of 20 seconds, with its WriteTimeout.
	shutdownWriteGrace = 5 * time.Second
	// maxListenDelay is the longest that the hub waits before it tries
	// again to LISTEN, once a try has failed: it waits a second after the
	// first failure, and twice as long after each failure after it.
	maxListenDelay = 30 * time.Second
)

// DB is what the hub needs of the database: transactions of the application
// login that only read, as of one moment, and a connection of its own to
// LISTEN on, as *database.DB has them.
type DB interface {
	InSnapshot(ctx context.Context, scope database.Scope, fn func(tx pgx.Tx) error) error
	Dedicated(ctx context.Context) (*pgx.Conn, error)
}

// Projects resolves an actor's access to a project, as *project.Service does.
type Projects interface {
	ActorWorkspace(ctx context.Context, actor commands.Actor, projectID ids.UUID) (ids.UUID, error)
	GetIn(ctx context.Context, tx pgx.Tx, actor commands.Actor, workspaceID, projectID ids.UUID) (project.Visible,
		error)
}

// Options configure a Hub.
type Options struct {
	DB       DB
	Projects Projects
	// Log receives what goes wrong with the LISTEN connection, and with a
	// socket's reads. Nil discards it.
	Log *slog.Logger
	// Heartbeat is how often a socket is sent a heartbeat and pinged, 25
	// seconds if 0. SilenceTimeout is how long a socket may hear nothing from
	// its client, neither a message nor a pong, before it is closed, 75
	// seconds if 0, and WriteTimeout how long a write to a socket may take,
	// past which its client is taken for gone, 30 seconds if 0. A test
	// shortens them.
	Heartbeat, SilenceTimeout, WriteTimeout time.Duration
	// PollInterval is how often the hub reads the seqs of the projects that
	// its sockets subscribe to, in case a notification was lost, 30 seconds
	// if 0.
	PollInterval time.Duration
	// MaxConnectionsPerUser is how many sockets a user may have open,
	// MaxConnectionsPerUser if 0. A benchmark of a thousand sockets raises
	// it.
	MaxConnectionsPerUser int
}

// Hub is the real-time hub of a server process. Its zero value is not
// usable; New makes one.
type Hub struct {
	db                                      DB
	projects                                Projects
	log                                     *slog.Logger
	heartbeat, silenceTimeout, writeTimeout time.Duration
	pollInterval                            time.Duration
	maxConnectionsPerUser                   int

	// ctx ends when the hub shuts down, which closes every socket.
	ctx    context.Context
	cancel context.CancelFunc
	// reads holds a slot for each delivery that reads the database.
	reads chan struct{}
	// pollNow asks the poller to poll at once, as once the hub has LISTENed
	// again.
	pollNow chan struct{}

	mu     sync.Mutex
	closed bool
	// started is whether the LISTEN connection and the poller have started,
	// which the first subscription, or the first socket of a session, does
	// (start).
	started bool
	// channels are the projects that sockets subscribe to, by ID, and users
	// counts each user's open sockets.
	channels map[ids.UUID]*channel
	users    map[ids.UUID]int
	// inboxes are the sockets of the sessions that the hub serves, which it
	// tells of their accounts' notifications, by their users' IDs
	// (Client.Inbox).
	inboxes map[ids.UUID]map[*conn]struct{}
	// running counts the sockets being served, the listener, and the poller,
	// which Shutdown waits for.
	running sync.WaitGroup

	connections, subscriptions prometheus.Gauge
	// lag is the broadcast lag of the operations that the process's sockets
	// are sent (conn.deliver).
	lag prometheus.Histogram
}

// channel is a project that sockets of the hub subscribe to.
type channel struct {
	// workspace is the project's workspace, which the poller reads its seq
	// in: that of the subscription whose read last held (Hub.saw), or, until
	// one has, of the subscription that created the channel (Hub.join).
	workspace ids.UUID
	// latest is the latest seq that the hub was told of, or read, of the
	// project, which each of its subscriptions has heard of too (heard).
	latest int64
	subs   map[*subscription]struct{}
}

// New returns a hub, which listens once its first socket subscribes, or its
// first socket of a session opens.
func New(opts Options) *Hub {
	log := opts.Log
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	ctx, cancel := context.WithCancel(context.Background())
	h := &Hub{db: opts.DB, projects: opts.Projects, log: log, heartbeat: opts.Heartbeat,
		silenceTimeout: opts.SilenceTimeout, writeTimeout: opts.WriteTimeout, pollInterval: opts.PollInterval,
		maxConnectionsPerUser: opts.MaxConnectionsPerUser, ctx: ctx, cancel: cancel,
		reads: make(chan struct{}, readSlots), pollNow: make(chan struct{}, 1), channels: map[ids.UUID]*channel{},
		users: map[ids.UUID]int{}, inboxes: map[ids.UUID]map[*conn]struct{}{},
		connections: prometheus.NewGauge(prometheus.GaugeOpts{Name: "storycreep_websocket_connections",
			Help: "The WebSocket connections that the process has open."}),
		subscriptions: prometheus.NewGauge(prometheus.GaugeOpts{Name: "storycreep_websocket_subscriptions",
			Help: "The subscriptions to projects of the process's WebSocket connections."}),
		lag: prometheus.NewHistogram(prometheus.HistogramOpts{Name: "storycreep_websocket_broadcast_lag_seconds",
			Help: "How long after a batch of commands began to apply, as the operation log records its time, the " +
				"process's WebSocket connections that subscribe to its project were sent its operation, of each " +
				"operation that committed after a connection subscribed, not those that a connection catches up " +
				"on as it subscribes: the batch's own time to apply, the notification's, which the process's " +
				"poll of the projects' seqs stands in for while it is lost, the read of the log, and the write to " +
				"the socket. It reads the database's clock and the process's, so a difference between them " +
				"shifts it.",
			Buckets: []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60}}),
	}
	if h.heartbeat <= 0 {
		h.heartbeat = defaultHeartbeat
	}
	if h.silenceTimeout <= 0 {
		h.silenceTimeout = defaultSilenceTimeout
	}
	if h.writeTimeout <= 0 {
		h.writeTimeout = defaultWriteTimeout
	}
	if h.pollInterval <= 0 {
		h.pollInterval = defaultPollInterval
	}
	if h.maxConnectionsPerUser <= 0 {
		h.maxConnectionsPerUser = MaxConnectionsPerUser
	}
	return h
}

// Collector returns the hub's metrics: its open sockets, their
// subscriptions, and the lag of the operations that they are sent (PRD
// NFR-OBS-02).
func (h *Hub) Collector() prometheus.Collector {
	return collectors{h.connections, h.subscriptions, h.lag}
}

// collectors is a prometheus.Collector of several.
type collectors []prometheus.Collector

func (cs collectors) Describe(ch chan<- *prometheus.Desc) {
	for _, c := range cs {
		c.Describe(ch)
	}
}

func (cs collectors) Collect(ch chan<- prometheus.Metric) {
	for _, c := range cs {
		c.Collect(ch)
	}
}

// ErrTooManyConnections is returned by Admit for a user who has
// MaxConnectionsPerUser sockets open to the process already, or the hub's
// Options.MaxConnectionsPerUser.
var ErrTooManyConnections = errors.New("realtime: the user has too many sockets open")

// ErrClosed is returned by Admit once the hub has shut down.
var ErrClosed = errors.New("realtime: the hub has shut down")

// Admit counts a socket of the user userID that is about to open, before the
// connection is upgraded, and returns the function that stops counting it,
// which Serve's caller calls once the socket has closed, or the upgrade has
// failed. It returns ErrTooManyConnections if the user has
// MaxConnectionsPerUser open already, and ErrClosed once the hub has shut
// down.
func (h *Hub) Admit(userID ids.UUID) (release func(), err error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	switch {
	case h.closed:
		return nil, ErrClosed
	case h.users[userID] >= h.maxConnectionsPerUser:
		return nil, ErrTooManyConnections
	}
	h.users[userID]++
	var once sync.Once
	return func() {
		once.Do(func() {
			h.mu.Lock()
			defer h.mu.Unlock()
			if h.users[userID]--; h.users[userID] <= 0 {
				delete(h.users, userID)
			}
		})
	}, nil
}

// Shutdown closes every socket, with 1001 (going away), so that its client
// connects again to another server, or to this one once it is back, and
// stops listening, and waits until the sockets have closed, or ctx ends.
// http.Server.Shutdown waits for none of them, because their connections
// are no longer the server's once they upgrade.
func (h *Hub) Shutdown(ctx context.Context) error {
	h.mu.Lock()
	h.closed = true
	h.mu.Unlock()
	h.cancel()
	done := make(chan struct{})
	go func() {
		h.running.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// begin counts a goroutine that Shutdown waits for, and reports false once
// the hub has shut down, when it counts nothing.
func (h *Hub) begin() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return false
	}
	h.running.Add(1)
	return true
}

// join adds sub to its project's channel, which it creates, of sub's
// workspace, if the project has none, before sub reads the project, so that
// sub hears of each batch that commits after its read, as the channel's
// other subscriptions do, whether the channel was there before or not, and
// is sent it then, without a read of its own to find it. The subscription
// has heard of the latest seq that the channel had heard of. The first
// subscription starts the LISTEN connection and the poller. A subscription
// that is refused once it has read leaves the channel (leave). The workspace
// of the subscription that creates the channel is not yet known to be the
// project's, since that of an API token's subscription is the token's,
// whatever the project, until the read finds the project there, so the
// channel takes the workspace of each subscription whose read holds (saw).
func (h *Hub) join(sub *subscription) {
	h.mu.Lock()
	defer h.mu.Unlock()
	ch := h.channels[sub.project]
	if ch == nil {
		ch = &channel{workspace: sub.workspace, subs: map[*subscription]struct{}{}}
		h.channels[sub.project] = ch
	}
	ch.subs[sub] = struct{}{}
	sub.heard.Store(ch.latest)
	h.subscriptions.Inc()
	h.start()
}

// start starts the LISTEN connection and the poller, unless they have
// started, or the hub has shut down, as the first subscription (join), or
// the first socket of a session (enter), does. h.mu is held.
func (h *Hub) start() {
	if !h.started && !h.closed {
		h.started = true
		h.running.Add(2)
		go h.listen()
		go h.poll()
	}
}

// enter adds c, a socket of a session (Client.Inbox), to its user's inbox,
// which the hub tells of the user's notifications from now on (inform), and
// starts the LISTEN connection, unless it has, so that the socket hears of
// the notifications that a transaction of any process sends. The socket's
// client reads its notifications as the socket opens, and once the LISTEN
// connection LISTENs, every socket of the inboxes is marked (markAll), so
// that one whose client read them before the LISTEN still reads what came
// between the two.
func (h *Hub) enter(c *conn) {
	h.mu.Lock()
	defer h.mu.Unlock()
	inbox := h.inboxes[c.client.UserID]
	if inbox == nil {
		inbox = map[*conn]struct{}{}
		h.inboxes[c.client.UserID] = inbox
	}
	inbox[c] = struct{}{}
	h.start()
}

// exit removes c from its user's inbox, and the inbox once it has no socket.
func (h *Hub) exit(c *conn) {
	h.mu.Lock()
	defer h.mu.Unlock()
	inbox := h.inboxes[c.client.UserID]
	delete(inbox, c)
	if len(inbox) == 0 {
		delete(h.inboxes, c.client.UserID)
	}
}

// inform marks each socket of the sessions of the user userID that the hub
// serves, which tells its client that the user's notifications changed, once
// (conn.deliverHeard).
func (h *Hub) inform(userID ids.UUID) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.inboxes[userID] {
		c.mark()
	}
}

// markAll marks every socket of a session that the hub serves, as once the
// LISTEN connection LISTENs again, before which a change of any user's
// notifications may have been missed.
func (h *Hub) markAll() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, inbox := range h.inboxes {
		for c := range inbox {
			c.mark()
		}
	}
}

// saw tells the hub that sub, which joined its project's channel, read the
// project's seq as seq, in sub's workspace, which the read found the project
// in, and which the poller reads the project's seq in from then on, rather
// than in that of the subscription that created the channel, which may not
// have been the project's (join): a token's subscription to a project of
// another workspace than the token's, which is refused, would otherwise have
// the poller find the project gone, poll after poll, for as long as the
// channel lasted, and never find a seq that it had not heard of. A seq that
// the channel had not heard of, as one whose notification was lost while the
// LISTEN connection reconnected, wakes the channel's other subscriptions as a
// notification would (hear), since the poller, which compares the project's
// seq with the channel's latest, would find nothing to tell them of once it
// is the channel's.
func (h *Hub) saw(sub *subscription, seq int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if ch := h.channels[sub.project]; ch != nil {
		ch.workspace = sub.workspace
		ch.hear(seq, sub)
	}
}

// hear makes seq the latest seq that the channel has heard of, if it is later
// than that, and has each of the channel's subscriptions hear of it, and
// wakes each of them but except, so that it reads what it has not been sent,
// up to seq at least. A seq that is not later, as one that the poller reads
// once a notification has told of it, wakes none, since each subscription
// has heard of the channel's latest whenever the channel has, and was woken
// as it heard of it, or, as it joined, reads the project itself (join).
func (ch *channel) hear(seq int64, except *subscription) {
	if seq <= ch.latest {
		return
	}
	ch.latest = seq
	for sub := range ch.subs {
		if seq > sub.heard.Load() {
			sub.heard.Store(seq)
		}
		if sub != except {
			sub.conn.signal()
		}
	}
}

// leave removes sub from its project's channel, and the channel once it has
// no subscription.
func (h *Hub) leave(sub *subscription) {
	h.mu.Lock()
	defer h.mu.Unlock()
	ch := h.channels[sub.project]
	if ch == nil {
		return
	}
	if _, ok := ch.subs[sub]; !ok {
		return
	}
	delete(ch.subs, sub)
	h.subscriptions.Dec()
	if len(ch.subs) == 0 {
		delete(h.channels, sub.project)
	}
}

// dispatch tells the subscriptions of the project projectID that its
// operation of the seq seq has committed, so that each reads what it has not
// been sent, up to it at least (hear).
func (h *Hub) dispatch(projectID ids.UUID, seq int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if ch := h.channels[projectID]; ch != nil {
		ch.hear(seq, nil)
	}
}

// rewind tells the subscriptions of the project projectID that the poller
// read its seq as seq, behind the latest that the hub had heard of, which
// only a database restored from a backup older than what the hub heard of
// does, whose seqs after seq, as they commit anew, are other operations
// than those that the subscriptions may have been sent: each that was sent
// more than seq is told to reload the project (conn.deliverHeard), which
// nothing else would tell it, since it hears of no later seq until the
// project has passed what it was sent, after which it would be sent the
// operations that follow, as if nothing had happened. Each has heard of seq
// from then on, rather than of the seqs that the restore undid, after which
// it would read the project at each wake of its socket, to find nothing,
// until the project had passed them; a seq that the hub heard of between the
// poll's read and the rewind, which the rewind takes from what the
// subscriptions heard, the next poll, which the rewind has run at once,
// gives back.
func (h *Hub) rewind(projectID ids.UUID, seq int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	ch := h.channels[projectID]
	if ch == nil {
		return
	}
	ch.latest = seq
	for sub := range ch.subs {
		sub.rewound.Store(&seq)
		sub.heard.Store(seq)
		sub.conn.signal()
	}
	h.pollSoon()
}

// vanish tells the subscriptions of the project projectID that the poller
// found that its workspace no longer has it, as once it is purged, so that
// each reads it, whatever it has heard of, and finds it gone, with
// unsubscribed (conn.deliver), rather than wait for a seq after the last
// that it was sent, which a project that is gone never commits.
func (h *Hub) vanish(projectID ids.UUID) {
	h.mu.Lock()
	defer h.mu.Unlock()
	ch := h.channels[projectID]
	if ch == nil {
		return
	}
	for sub := range ch.subs {
		sub.vanished.Store(true)
		sub.conn.signal()
	}
}

// read runs fn in a transaction of the workspace workspaceID, as the actor,
// once it has checked there that the actor may read the project projectID
// (project.Service.GetIn), with ctx, which fn reads with too, and the
// project's seq, which its caller runs in one of the hub's slots of reads
// (conn.readProject). The transaction reads as of one moment
// (database.DB.InSnapshot), so that the actor's access, the project's seq,
// and what fn reads of the log agree: a batch that commits meanwhile is in
// none of them, and a member removed meanwhile is sent nothing that commits
// after. It returns project.ErrNotFound as GetIn does.
func (h *Hub) read(ctx context.Context, actor commands.Actor, workspaceID, projectID ids.UUID,
	fn func(ctx context.Context, tx pgx.Tx, seq int64) error) error {
	scope := database.Scope{WorkspaceID: workspaceID, UserID: actor.UserID}
	return h.db.InSnapshot(ctx, scope, func(tx pgx.Tx) error {
		v, err := h.projects.GetIn(ctx, tx, actor, workspaceID, projectID)
		if err != nil {
			return err
		}
		return fn(ctx, tx, v.Project.Seq)
	})
}
