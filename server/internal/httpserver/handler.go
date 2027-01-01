package httpserver

import (
	"cmp"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"log/slog"
	"net/http"
	"strings"
	"sync"

	"github.com/danielgtaylor/huma/v2"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus/promhttp"

	"github.com/CyberCute-Studio/storycreep/server/internal/account"
	"github.com/CyberCute-Studio/storycreep/server/internal/annotation"
	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/apitoken"
	"github.com/CyberCute-Studio/storycreep/server/internal/asset"
	"github.com/CyberCute-Studio/storycreep/server/internal/authoring"
	"github.com/CyberCute-Studio/storycreep/server/internal/board"
	"github.com/CyberCute-Studio/storycreep/server/internal/clipboard"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/comment"
	"github.com/CyberCute-Studio/storycreep/server/internal/component"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/connection"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/dependency"
	"github.com/CyberCute-Studio/storycreep/server/internal/email"
	"github.com/CyberCute-Studio/storycreep/server/internal/entitlements"
	"github.com/CyberCute-Studio/storycreep/server/internal/expression"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/instanceadmin"
	"github.com/CyberCute-Studio/storycreep/server/internal/invite"
	"github.com/CyberCute-Studio/storycreep/server/internal/node"
	"github.com/CyberCute-Studio/storycreep/server/internal/notification"
	"github.com/CyberCute-Studio/storycreep/server/internal/playstate"
	"github.com/CyberCute-Studio/storycreep/server/internal/playtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
	"github.com/CyberCute-Studio/storycreep/server/internal/quest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ratelimit"
	"github.com/CyberCute-Studio/storycreep/server/internal/realtime"
	"github.com/CyberCute-Studio/storycreep/server/internal/restoration"
	"github.com/CyberCute-Studio/storycreep/server/internal/role"
	"github.com/CyberCute-Studio/storycreep/server/internal/schemaversion"
	"github.com/CyberCute-Studio/storycreep/server/internal/search"
	"github.com/CyberCute-Studio/storycreep/server/internal/setup"
	"github.com/CyberCute-Studio/storycreep/server/internal/snapshot"
	"github.com/CyberCute-Studio/storycreep/server/internal/statistics"
	"github.com/CyberCute-Studio/storycreep/server/internal/trash"
	"github.com/CyberCute-Studio/storycreep/server/internal/validation"
	"github.com/CyberCute-Studio/storycreep/server/internal/variable"
	"github.com/CyberCute-Studio/storycreep/server/internal/version"
	"github.com/CyberCute-Studio/storycreep/server/internal/webassets"
	"github.com/CyberCute-Studio/storycreep/server/internal/workspace"
)

// server holds the handlers of the two listeners.
type server struct {
	log     *slog.Logger
	ready   *readiness
	metrics *metrics
	// main serves everything but /metrics, and admin serves /metrics. admin
	// is nil if there are no metrics to serve, and metricsOff says why.
	main, admin *api.Mux
	metricsOff  string
	// accounts keeps the accounts and their sessions.
	accounts *account.Service
	// entitlements answers what the workspaces' plans allow.
	entitlements *entitlements.Service
	// workspaces keeps the workspaces.
	workspaces *workspace.Service
	// invites keeps the workspaces' invitations.
	invites *invite.Service
	// commands applies the batches of commands that change the projects'
	// content (package commands).
	commands *commands.Pipeline
	// hub serves the real-time channel's sockets, which it tells of the
	// batches that commit (package realtime).
	hub *realtime.Hub
	// projects keeps the projects.
	projects *project.Service
	// boards reads the projects' boards and folders, which their commands
	// change (package board).
	boards *board.Service
	// variables reads the projects' variables, which their commands change
	// (package variable).
	variables *variable.Service
	// components reads the projects' component types and components, which
	// their commands change (package component).
	components *component.Service
	// quests reads the projects' quests, with their tasks, which their
	// commands change (package quest).
	quests *quest.Service
	// nodes reads the projects' nodes, which their commands change (package
	// node).
	nodes *node.Service
	// connections reads the projects' connections, which their commands
	// change (package connection).
	connections *connection.Service
	// dependencies answers the usage queries of the projects' variables and
	// components, from the index that their commands keep (package
	// dependency).
	dependencies *dependency.Service
	// validation validates the projects' drafts, whose mutes their commands
	// change (package validation).
	validation *validation.Service
	// snapshots publishes the projects' drafts as snapshots, builds them, and
	// reads them (package snapshot).
	snapshots *snapshot.Service
	// playtests manages the playtest links to the projects' snapshots, and
	// answers the requests made with them.
	playtests *playtest.Service
	authoring *authoring.Service
	// search searches the projects' content, from the index that their
	// commands keep (package search).
	search *search.Service
	// statistics reads the projects' writing statistics, which their
	// commands keep (package statistics).
	statistics *statistics.Service
	// annotations reads the canvas annotations of the projects' boards,
	// which their commands change (package annotation).
	annotations *annotation.Service
	// playStates reads the projects' saved play states, which their
	// commands change (package playstate).
	playStates *playstate.Service
	// comments reads the projects' threaded comments, which their commands
	// change (package comment).
	comments *comment.Service
	// notifications reads the accounts' notifications, which the comments'
	// commands make, and marks them read (package notification).
	notifications *notification.Service
	// mentionEmails emails the notifications of mentions (FR-COMMENT-02).
	mentionEmails *notification.Emails
	// clipboard copies nodes as a clipboard, and reports what of one a paste
	// would resolve to nothing.
	clipboard *clipboard.Service
	// trash lists the projects' trash, from which their commands restore
	// what it holds (package trash).
	trash *trash.Service
	// assets keeps the projects' assets, and their files.
	assets *asset.Service
	// tokens keeps the API tokens, and authenticates the requests made with
	// them.
	tokens *apitoken.Service
	// setups completes first-run setup.
	setups *setup.Service
	// unattended is the configuration's unattended first-run setup, or nil
	// if it has none.
	unattended *config.UnattendedSetup
	// limits counts the requests of the rate limits.
	limits *ratelimit.Limiter
	// email sends the instance's email.
	email *email.Service
	// queue is the job queue, once Run has opened it.
	queue *queueRef
	// maintenance is the maintenance path, which opens when it is first used.
	maintenance *maintenanceRef
	// instanceAdmin is the instance-admin area's own work (FR-ADMIN-03).
	instanceAdmin *instanceadmin.Service
	// auditRetentionDays is how many days the audit log keeps an entry
	// (STORYCREEP_AUDIT_RETENTION_DAYS), which its retention job applies.
	auditRetentionDays int
}

// newCommandRegistry returns the registry of every type of command that the
// server applies, and of the kinds of entity that they change.
func newCommandRegistry() *commands.Registry {
	registry := commands.NewRegistry()
	project.Register(registry)
	board.Register(registry)
	variable.Register(registry)
	component.Register(registry)
	quest.Register(registry)
	node.Register(registry)
	connection.Register(registry)
	annotation.Register(registry)
	clipboard.Register(registry)
	playstate.Register(registry)
	comment.Register(registry)
	restoration.Register(registry)
	expression.Register(registry)
	dependency.Register(registry)
	validation.Register(registry)
	search.Register(registry)
	statistics.Register(registry)
	return registry
}

func newServer(cfg *config.Config, log *slog.Logger) *server {
	s := &server{
		log:                log,
		ready:              &readiness{log: log},
		metrics:            newMetrics(),
		auditRetentionDays: cmp.Or(cfg.AuditRetentionDays, config.DefaultAuditRetentionDays),
	}
	s.entitlements = entitlements.New(EntitlementOptions(cfg))
	s.workspaces = workspace.New(readyDB{s.ready}, workspace.Options{
		Policy:        role.Policy{InstanceAdminAccess: cfg.Capabilities.InstanceAdminAccess},
		Entitlements:  s.entitlements,
		PlanKey:       s.entitlements.NewWorkspacePlan(),
		DefaultLocale: cfg.DefaultLocale,
		// An instance that always sends email can require a verified
		// address (FR-AUTH-03).
		RequireVerifiedEmail: cfg.Capabilities.EmailRequired,
		DeletionGrace:        cfg.WorkspaceDeletionGrace,
		AuditRetentionDays:   cfg.AuditRetentionDays,
	})
	s.queue = &queueRef{}
	s.maintenance = &maintenanceRef{cfg: cfg}
	s.commands = commands.New(readyDB{s.ready}, commands.Options{
		Registry:     newCommandRegistry(),
		Policy:       role.Policy{InstanceAdminAccess: cfg.Capabilities.InstanceAdminAccess},
		Entitlements: s.entitlements,
		Jobs:         s.queue,
		// Each batch that commits is told of to the real-time hub of every
		// server of the instance (PRD FR-RT-02).
		Notifier: realtime.NewNotifier(readyDB{s.ready}, log),
	})
	s.metrics.registry.MustRegister(s.commands.Collector())
	s.projects = project.New(readyDB{s.ready}, project.Options{
		Policy:       role.Policy{InstanceAdminAccess: cfg.Capabilities.InstanceAdminAccess},
		Entitlements: s.entitlements,
		Pipeline:     s.commands,
		Seed:         component.Seed,
	})
	s.hub = realtime.New(realtime.Options{DB: readyDB{s.ready}, Projects: s.projects, Log: log})
	s.metrics.registry.MustRegister(s.hub.Collector())
	// The saturation of the pools of the database's connections (PRD
	// NFR-OBS-02), each once it is open.
	s.metrics.registry.MustRegister(database.NewPoolCollector(
		database.NamedPool{Name: "requests", Stat: func() *pgxpool.Stat {
			if db := s.ready.db.Load(); db != nil {
				return db.Stat()
			}
			return nil
		}},
		database.NamedPool{Name: "workers", Stat: func() *pgxpool.Stat {
			if q := s.queue.queue.Load(); q != nil {
				return q.WorkersStat()
			}
			return nil
		}},
		database.NamedPool{Name: "maintenance", Stat: s.maintenance.stat},
	))
	s.boards = board.New(readyDB{s.ready}, board.Options{Projects: s.projects})
	s.variables = variable.New(readyDB{s.ready}, variable.Options{Projects: s.projects})
	s.components = component.New(readyDB{s.ready}, component.Options{Projects: s.projects})
	s.quests = quest.New(readyDB{s.ready}, quest.Options{Projects: s.projects})
	s.nodes = node.New(readyDB{s.ready}, node.Options{Projects: s.projects})
	s.connections = connection.New(readyDB{s.ready}, connection.Options{Projects: s.projects})
	s.dependencies = dependency.New(readyDB{s.ready}, dependency.Options{Projects: s.projects})
	s.validation = validation.New(readyDB{s.ready}, validation.Options{Projects: s.projects})
	s.snapshots = snapshot.New(readyDB{s.ready}, snapshot.Options{Projects: s.projects, Queue: s.queue, Log: log})
	s.metrics.registry.MustRegister(s.snapshots.Collector())
	s.search = search.New(readyDB{s.ready}, search.Options{Projects: s.projects})
	s.statistics = statistics.New(readyDB{s.ready}, statistics.Options{Projects: s.projects})
	s.clipboard = clipboard.New(readyDB{s.ready}, clipboard.Options{Projects: s.projects})
	s.annotations = annotation.New(readyDB{s.ready}, annotation.Options{Projects: s.projects})
	s.playStates = playstate.New(readyDB{s.ready}, playstate.Options{Projects: s.projects})
	s.comments = comment.New(readyDB{s.ready}, comment.Options{Projects: s.projects})
	s.notifications = notification.New(readyDB{s.ready},
		role.Policy{InstanceAdminAccess: cfg.Capabilities.InstanceAdminAccess})
	s.trash = trash.New(readyDB{s.ready}, trash.Options{Projects: s.projects})
	s.assets = asset.New(readyDB{s.ready}, asset.Options{
		Projects:     s.projects,
		Entitlements: s.entitlements,
		Storage:      asset.NewStorage(readyDB{s.ready}, asset.StorageOptions{Configured: cfg.AssetStorage}),
		Queue:        s.queue,
		MaxBytes:     cfg.AssetMaxBytes,
		Log:          log,
	})
	s.authoring = authoring.New(readyDB{s.ready}, authoring.Options{Projects: s.projects, Queue: s.queue,
		Storage: s.assets.Storage(), ImportMaxBytes: cfg.ImportMaxBytes, Assets: s.assets, Pipeline: s.commands,
		IDsInUse: s.maintenance.AnyIDInUse, Personal: s.maintenance, Log: log})
	s.tokens = apitoken.New(readyDB{s.ready}, apitoken.Options{
		Policy: role.Policy{InstanceAdminAccess: cfg.Capabilities.InstanceAdminAccess},
	})
	s.limits = ratelimit.New(readyDB{s.ready}, ratelimit.DefaultPolicy())
	s.email = email.New(readyDB{s.ready}, email.Options{SMTP: cfg.SMTP, Hostname: cfg.PublicURL.URL().Hostname()})
	s.accounts = account.New(readyDB{s.ready}, account.Options{
		Signup:      cfg.Capabilities.Signup,
		IdleTimeout: cfg.SessionIdleTimeout,
		Lifetime:    cfg.SessionLifetime,
		Limits:      s.limits,
		// The first sign-in gives the account its personal workspace
		// (FR-TEN-01).
		Authenticated: s.workspaces.EnsurePersonal,
		Email:         s.email,
		Queue:         s.queue,
		PublicURL:     cfg.PublicURL,
		// Where a workspace needs a verified address, the verification gives
		// the account the personal workspace that its first sign-in could
		// not. The address is verified, and the link used, by then, so a
		// failure to give the workspace is logged rather than answered, which
		// would tell the user that the link failed when a second use of it
		// can only be refused, and the account's next sign-in gives the
		// workspace instead.
		Verified: func(ctx context.Context, userID ids.UUID, client account.Client) error {
			if err := s.workspaces.EmailVerified(ctx, userID, client); err != nil {
				s.log.ErrorContext(ctx, "the verified account's personal workspace could not be created, so its "+
					"next sign-in creates it", "error", err)
			}
			return nil
		},
	})
	s.invites = invite.New(readyDB{s.ready}, invite.Options{
		Workspaces: s.workspaces,
		Accounts:   s.accounts,
		Email:      s.email,
		Queue:      s.queue,
		Limits:     s.limits,
		PublicURL:  cfg.PublicURL,
	})
	// The email of each mention's notification (FR-COMMENT-02), which its
	// job sends.
	s.mentionEmails = notification.NewEmails(notification.EmailOptions{
		Email:     s.email,
		Limits:    s.limits,
		PublicURL: cfg.PublicURL,
		Policy:    role.Policy{InstanceAdminAccess: cfg.Capabilities.InstanceAdminAccess},
	})
	s.setups = setup.New(readyDB{s.ready}, setup.Options{
		Signup:        cfg.Capabilities.Signup,
		SMTPFixed:     s.email.Fixed(),
		StorageFixed:  s.assets.Storage().Fixed(),
		DefaultLocale: cfg.DefaultLocale,
		Workspaces:    s.workspaces,
		Hasher:        s.accounts.Hasher(),
	})
	s.playtests = playtest.New(readyDB{s.ready}, playtest.Options{
		Projects:  s.projects,
		Snapshots: s.snapshots,
		Pipeline:  s.commands,
		Hasher:    s.accounts.Hasher(),
		PublicURL: cfg.PublicURL,
		CountFeedback: func(ctx context.Context, link ids.UUID) error {
			_, err := s.limits.Take(ctx, ratelimit.PlaytestFeedback, ratelimit.PlaytestLink(link))
			return err
		},
	})
	s.unattended = cfg.Setup
	s.instanceAdmin = instanceadmin.New(readyDB{s.ready}, instanceadmin.Options{Queue: s.queue,
		Counter: s.maintenance, Mailer: s.email, Config: cfg})
	cookie := newSessionCookie(cfg.PublicURL)
	chain := []func(http.Handler) http.Handler{requestID}
	if cfg.TracesURL != "" {
		// Each request is traced once tracing is on (PRD NFR-OBS-03), with
		// its ID, and its log records carry its trace's.
		chain = append(chain, traceRequests(cfg.TrustedProxies))
	}
	s.main = api.NewMux(api.MuxOptions{
		Log:           log,
		DefaultLocale: cfg.DefaultLocale,
		Middleware: append(chain,
			s.observe(s.metrics),
			s.recoverPanics,
			securityHeaders(cfg.PublicURL.HTTPS()),
			noindexApp,
			refuseCrossSite,
			s.ready.gate,
			withClient(cfg.TrustedProxies),
		),
		Authenticate: authenticator(s.accounts, s.tokens, cookie),
		RateLimit:    limiter{s},
	})
	// Where only operator accounts may use the instance-admin area, the audit
	// log records every request of it (FR-ADMIN-03 AC3).
	operatorOnly := cfg.Capabilities.InstanceAdminUI == config.InstanceAdminOperatorOnly
	s.registerOperational(s.main)
	registerAccounts(s.main, s.accounts)
	registerSessions(s.main, s.accounts, cookie)
	registerTwoFactor(s.main, s.accounts, cookie)
	registerOwnAccount(s.main, s.accounts, cookie)
	registerAccountDeletion(s.main, s.accounts, cookie)
	registerWorkspaces(s.main, s.workspaces)
	registerWorkspaceDeletions(s.main, s.workspaces)
	registerUsage(s.main, s.workspaces)
	registerAuditLog(s.main, s.workspaces, s.accounts, s.log)
	registerProjects(s.main, s.projects)
	registerCommands(s.main, s.commands)
	registerRealtime(s.main, s, cfg.PublicURL)
	registerBoards(s.main, s.boards)
	registerVariables(s.main, s.variables)
	registerComponents(s.main, s.components)
	registerQuests(s.main, s.quests)
	registerNodes(s.main, s.nodes)
	registerConnections(s.main, s.connections)
	registerDependencies(s.main, s.dependencies)
	registerValidation(s.main, s.validation)
	registerSnapshots(s.main, s.snapshots)
	registerPlaytests(s.main, s.playtests)
	registerDiffs(s.main, s.snapshots)
	registerTextExport(s.main, s.snapshots)
	registerAuthoringExports(s.main, s.authoring)
	registerWorkspaceExports(s.main, s.authoring)
	registerPersonalExports(s.main, s.authoring)
	// One budget of memory for the two routes that hold a file's bytes.
	uploads := newSlots(uploadSlots(max(s.assets.MaxBytes(), authoring.ChunkBytes)))
	registerProjectImports(s.main, s.authoring, uploads)
	registerDuplicates(s.main, s.authoring)
	registerSearch(s.main, s.search)
	registerStatistics(s.main, s.statistics)
	registerClipboard(s.main, s.clipboard)
	registerAnnotations(s.main, s.annotations)
	registerPlayStates(s.main, s.playStates)
	registerComments(s.main, s.comments)
	registerNotifications(s.main, s.notifications)
	registerRenames(s.main, s.variables, s.components)
	registerTrash(s.main, s.trash)
	registerAssets(s.main, s.assets, uploads)
	registerGrants(s.main, s.projects)
	registerTokens(s.main, s.tokens)
	registerWhoAmI(s.main, s.accounts, s.tokens, cookie)
	registerInvites(s.main, s.workspaces, s.invites, s.accounts)
	registerSetup(s.main, s.setups)
	registerEmail(s.main, s.accounts, s.instanceAdmin, operatorOnly)
	registerInstanceAdmin(s.main, adminServices{accounts: s.accounts, workspaces: s.workspaces,
		admin: s.instanceAdmin, counts: s.maintenance, operatorOnly: operatorOnly})
	registerInstance(s.main, s.accounts, cfg.DefaultLocale)
	registerDocument(s.main)
	registerPages(s.main, webassets.App(), webassets.Site(), cfg.Capabilities.PublicSite, cfg.PublicURL.String(),
		s.landing(cookie))
	s.main.Deprecate(deprecations...)

	switch {
	case cfg.AdminAddr == "":
		s.metricsOff = "STORYCREEP_ADMIN_ADDR is off"
	case cfg.Capabilities.MetricsEndpoint == config.MetricsProtected && !cfg.MetricsToken.IsSet():
		s.metricsOff = "the MetricsEndpoint capability is protected, and STORYCREEP_METRICS_TOKEN is not set"
	default:
		s.admin = api.NewMux(api.MuxOptions{
			Log:           log,
			DefaultLocale: cfg.DefaultLocale,
			Middleware: []func(http.Handler) http.Handler{
				requestID,
				s.observe(nil),
				s.recoverPanics,
				securityHeaders(false),
			},
		})
		var token []byte
		if cfg.Capabilities.MetricsEndpoint == config.MetricsProtected {
			token = []byte(cfg.MetricsToken.Reveal())
		}
		s.admin.Handle(api.ScrapeMetrics, http.MethodGet, "/metrics", requireBearer(token,
			promhttp.HandlerFor(s.metrics.registry, promhttp.HandlerOpts{
				ErrorLog:      scrapeErrorLog{log},
				ErrorHandling: promhttp.ContinueOnError,
			})))
	}
	return s
}

// statusBody is the body of /healthz and /readyz.
type statusBody struct {
	Status string `json:"status" enum:"ok,ready" doc:"ok for /healthz, and ready for /readyz"`
}

type statusOutput struct {
	Body statusBody
}

// versionBody is the body of /version.
type versionBody struct {
	Version    string `json:"version" doc:"The release version, or (devel) for any other build, such as the main branch's image"`
	Commit     string `json:"commit,omitempty" doc:"The revision of the source the binary was built from"`
	CommitTime string `json:"commit_time,omitempty" doc:"The time of that revision, in RFC 3339"`
	GoVersion  string `json:"go_version" doc:"The version of Go the binary was built with"`
	// PublishedSchema is schemaversion.Supported (PRD §6.4, FR-SYNC-07).
	PublishedSchema schemaRange `json:"published_schema" doc:"The versions of the published game format, its schemaVersion, that the server reads, migrates a snapshot to, and renders a snapshot at, which a pull negotiates with the addon's: the newest version that both read (PRD §6.4, FR-SYNC-07)"`
}

// schemaRange is a range of versions of the published game format.
type schemaRange struct {
	Min int `json:"min" minimum:"1" doc:"The oldest version"`
	Max int `json:"max" minimum:"1" doc:"The newest version"`
}

type versionOutput struct {
	Body versionBody
}

// registerOperational registers /healthz, /readyz, and /version (PRD
// FR-ADMIN-05), which no rate limit counts, because they answer without the
// database, in which the limits count: the probes must answer while it is
// being migrated, or does not answer.
func (s *server) registerOperational(m *api.Mux) {
	api.Register(m, api.Public, huma.Operation{
		OperationID: "getHealth",
		Method:      http.MethodGet,
		Path:        "/healthz",
		Summary:     "Report that the process is alive",
		Tags:        []string{"Operations"},
	}, func(context.Context, *struct{}) (*statusOutput, error) {
		return &statusOutput{Body: statusBody{Status: "ok"}}, nil
	}, api.Unlimited())

	api.Register(m, api.Public, huma.Operation{
		OperationID: "getReadiness",
		Method:      http.MethodGet,
		Path:        "/readyz",
		Summary:     "Report whether the server can serve",
		Description: "Answers 200 when the server has finished starting, the database has every migration " +
			"applied, and the database answers. Otherwise it answers 503 with not_ready, and details.reason " +
			"says why.",
		Tags: []string{"Operations"},
	}, func(ctx context.Context, _ *struct{}) (*statusOutput, error) {
		if err := s.ready.notReady(ctx, true); err != nil {
			return nil, err
		}
		return &statusOutput{Body: statusBody{Status: "ready"}}, nil
	}, api.Unlimited())

	api.Register(m, api.Public, huma.Operation{
		OperationID: "getVersion",
		Method:      http.MethodGet,
		Path:        "/version",
		Summary:     "Describe the server's build",
		Tags:        []string{"Operations"},
	}, func(context.Context, *struct{}) (*versionOutput, error) {
		info := version.Get()
		schema := schemaversion.Supported()
		return &versionOutput{Body: versionBody{
			Version:         info.Version,
			Commit:          info.Commit,
			CommitTime:      info.CommitTime,
			GoVersion:       info.GoVersion,
			PublishedSchema: schemaRange{Min: schema.Min, Max: schema.Max},
		}}, nil
	}, api.Unlimited())
}

// openAPIPath is where the server serves its OpenAPI document (PRD
// FR-API-02).
const openAPIPath = "/api/v1/openapi.json"

type documentInput struct {
	IfNoneMatch string `header:"If-None-Match" doc:"The ETag of the copy of the document that the client has"`
}

type documentOutput struct {
	ETag         string `header:"ETag" doc:"The document's entity tag, which If-None-Match takes"`
	CacheControl string `header:"Cache-Control" doc:"private, no-cache: a client may keep a copy, and revalidates it"`
	// ContentType is the type of Body, which huma writes as it is.
	ContentType string `header:"Content-Type" hidden:"true"`
	Body        []byte
}

// registerDocument registers GET /api/v1/openapi.json, which serves the
// OpenAPI document of m's operations, this one included, as Document renders
// it (PRD FR-API-02). The document is rendered at the first request, so m's
// operations are all registered by then, and an ETag lets a client keep a
// copy until the server changes.
func registerDocument(m *api.Mux) {
	type rendered struct {
		doc  []byte
		etag string
	}
	render := sync.OnceValues(func() (rendered, error) {
		doc, err := m.Document()
		return rendered{doc: doc, etag: api.ETag(doc)}, err
	})
	api.Register(m, api.Public, huma.Operation{
		OperationID: "getOpenAPIDocument",
		Method:      http.MethodGet,
		Path:        openAPIPath,
		Summary:     "Get the API's OpenAPI document",
		Description: "The OpenAPI 3.1 document of the server's operations, this one included. It is the same " +
			"for every server of a release, and is committed to the repository as schema/api/v1/openapi.json.",
		Tags: []string{"Operations"},
		Responses: map[string]*huma.Response{
			"200": {
				Description: "OK",
				Content: map[string]*huma.MediaType{"application/json": {
					Schema: &huma.Schema{Type: huma.TypeObject, Description: "An OpenAPI 3.1 document"},
				}},
			},
			"304": api.NotModifiedResponse(),
		},
	}, func(_ context.Context, in *documentInput) (*documentOutput, error) {
		r, err := render()
		if err != nil {
			return nil, err
		}
		if api.IfNoneMatch(in.IfNoneMatch, r.etag) {
			return nil, api.NotModified(r.etag)
		}
		return &documentOutput{ETag: r.etag, CacheControl: api.CacheRevalidate, ContentType: "application/json",
			Body: r.doc}, nil
	})
}

// bearerCredential returns the credential of the Bearer scheme (RFC 6750
// §2.1) that r's Authorization header holds, without the white space around
// it, and false if the header holds none, as when it names another scheme.
func bearerCredential(r *http.Request) (string, bool) {
	scheme, credential, ok := strings.Cut(r.Header.Get("Authorization"), " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") {
		return "", false
	}
	return strings.TrimSpace(credential), true
}

// requireBearer passes on only the requests that carry token as their bearer
// token (RFC 6750), and answers the others with unauthenticated. With no
// token, it passes on every request.
func requireBearer(token []byte, next http.Handler) http.Handler {
	if len(token) == 0 {
		return next
	}
	want := sha256.Sum256(token)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got, ok := bearerCredential(r)
		if !ok {
			w.Header().Set("WWW-Authenticate", `Bearer realm="metrics"`)
			api.WriteError(w, r, api.NewError(api.CodeUnauthenticated))
			return
		}
		// Comparing hashes takes the same time whatever the token's length.
		sum := sha256.Sum256([]byte(got))
		if subtle.ConstantTimeCompare(sum[:], want[:]) != 1 {
			w.Header().Set("WWW-Authenticate", `Bearer realm="metrics", error="invalid_token"`)
			api.WriteError(w, r, api.NewError(api.CodeUnauthenticated))
			return
		}
		next.ServeHTTP(w, r)
	})
}
