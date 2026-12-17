package httpserver

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/account"
	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/i18n"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/instanceadmin"
	"github.com/CyberCute-Studio/storycreep/server/internal/jobs"
	"github.com/CyberCute-Studio/storycreep/server/internal/workspace"
)

// The instance-admin area on the wire (PRD FR-ADMIN-03, FR-JOBS-02, plan note
// N121): the overview of the instance, its configuration, the test of its
// email, the lists of its accounts, workspaces, and jobs, and an instance
// admin's suspension, deletion, and restoration of accounts and workspaces,
// and retry and cancellation of jobs. Every route is session-only, and
// answers a user who is not an instance admin 403 instance_admin_required
// before it reads its body (AC1); where only operator accounts may use the
// area, as in hosted mode, the audit log records every request of an
// instance admin (AC3).

// adminDoc ends the description of every route of the area.
const adminDoc = " A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 " +
	"instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin " +
	"area, as in hosted mode, the audit log records the request."

// adminAccess returns the middleware of a route of the area, whose operation
// is operation: it answers a user who is not an instance admin with 403
// instance_admin_required, and records an instance admin's request in the
// audit log if operatorOnly is set (audit.ActionAdminAccess).
func adminAccess(accounts *account.Service, admin *instanceadmin.Service, operatorOnly bool,
	operation string) huma.Middlewares {
	return huma.Middlewares{api.Guard(func(ctx context.Context) error {
		cur, err := currentFrom(ctx)
		if err != nil {
			return err
		}
		if err := accounts.CheckInstanceAdmin(ctx, cur.session.UserID); err != nil {
			return adminError(err)
		}
		if operatorOnly {
			return admin.RecordAccess(ctx, cur.session.UserID, operation, clientFrom(ctx))
		}
		return nil
	})}
}

// adminError returns the error that the API answers err with, an error of
// the instance-admin area, or err itself if it is none of them.
func adminError(err error) error {
	var sole *workspace.SoleOwnerError
	var mail *instanceadmin.EmailError
	switch {
	case errors.Is(err, account.ErrNotInstanceAdmin), errors.Is(err, workspace.ErrNotInstanceAdmin),
		errors.Is(err, instanceadmin.ErrNotInstanceAdmin):
		return api.NewError(api.CodeInstanceAdminRequired)
	case errors.Is(err, account.ErrOwnAccount):
		return api.NewError(api.CodeOwnAccount)
	case errors.Is(err, account.ErrNoAccount), errors.Is(err, workspace.ErrNotFound),
		errors.Is(err, jobs.ErrJobNotFound):
		return api.NewError(api.CodeNotFound)
	case errors.Is(err, workspace.ErrDeletedWithAccount):
		return api.NewError(api.CodeDeletedWithAccount)
	case errors.Is(err, workspace.ErrNoOwner):
		return &api.Error{Code: api.CodeLastOwner, Message: i18n.Message{Key: i18n.K("error.last_owner.restore")}}
	case errors.As(err, &sole):
		// The message of the account's own deletion speaks to its user.
		e := soleOwnerError(sole)
		e.Message = i18n.Message{Key: i18n.K("error.sole_owner.admin")}
		return e
	case errors.Is(err, jobs.ErrNotRetryable):
		return api.NewError(api.CodeJobNotRetryable)
	case errors.Is(err, jobs.ErrNotCancellable):
		return api.NewError(api.CodeJobNotCancellable)
	case errors.Is(err, jobs.ErrDuplicate):
		return api.NewError(api.CodeJobDuplicate)
	case errors.Is(err, instanceadmin.ErrEmailNotConfigured):
		return api.NewError(api.CodeEmailNotConfigured)
	case errors.As(err, &mail):
		return &api.Error{Code: api.CodeEmailFailed, Details: map[string]any{"reason": mail.Reason}}
	}
	return err
}

// timeOrNil returns t, or nil if it is zero.
func timeOrNil(t time.Time) *time.Time {
	if t.IsZero() {
		return nil
	}
	t = t.UTC()
	return &t
}

// The overview.

type adminVersionBody struct {
	Version    string `json:"version" doc:"The server's release, or (devel) for a build of a checkout"`
	Commit     string `json:"commit" doc:"The revision that the server was built from, or empty if the build did not record it"`
	CommitTime string `json:"commit_time" doc:"When that revision was made, in RFC 3339, or empty"`
	Go         string `json:"go" doc:"The version of Go that built the server"`
	OS         string `json:"os" doc:"The operating system that the server runs on"`
	Arch       string `json:"arch" doc:"The architecture that the server runs on"`
}

type adminDatabaseBody struct {
	PostgresVersion string  `json:"postgres_version" doc:"PostgreSQL's version"`
	Migration       int64   `json:"migration" doc:"The last migration that the database applied"`
	Pending         []int64 `json:"pending" doc:"The server's migrations that the database has yet to apply, in ascending order; a server that runs serves only once there are none"`
}

type adminJobCountBody struct {
	Kind    string `json:"kind" doc:"The kind of job"`
	Queued  int64  `json:"queued" doc:"How many jobs of the kind wait to run"`
	Running int64  `json:"running" doc:"How many run"`
	Failed  int64  `json:"failed" doc:"How many failed their last attempt, and wait to be attempted again"`
	Dead    int64  `json:"dead" doc:"How many are dead: discarded once their attempts were over, or cancelled"`
}

type adminJobsBody struct {
	Queued       int64               `json:"queued" doc:"How many jobs wait to run"`
	Running      int64               `json:"running" doc:"How many run"`
	Failed       int64               `json:"failed" doc:"How many failed their last attempt, and wait to be attempted again"`
	Dead         int64               `json:"dead" doc:"How many are dead, which the queue keeps for 7 days"`
	OldestQueued *time.Time          `json:"oldest_queued_at,omitempty" doc:"When the job that has waited longest to run, of those that are due, became due: how far behind the workers are. Absent while none waits."`
	Kinds        []adminJobCountBody `json:"kinds" doc:"The counts of each kind that has jobs that are not completed, in the order of the kinds"`
}

type adminStatusCountsBody struct {
	Active          int64 `json:"active" doc:"How many are active"`
	Suspended       int64 `json:"suspended" doc:"How many an instance admin suspended"`
	PendingDeletion int64 `json:"pending_deletion" doc:"How many are to be deleted, once their grace period ends"`
}

type adminCountsBody struct {
	Users        adminStatusCountsBody `json:"users" doc:"The accounts, by their status, but the accounts that imported archives made, which no one signs in as"`
	Workspaces   adminStatusCountsBody `json:"workspaces" doc:"The workspaces, by their status"`
	Projects     int64                 `json:"projects" doc:"How many projects the workspaces have, those in the trash among them"`
	Assets       int64                 `json:"assets" doc:"How many assets they have"`
	Releases     int64                 `json:"releases" doc:"How many releases they have that are ready"`
	StorageBytes int64                 `json:"storage_bytes" doc:"How many bytes the files of their assets take up, each once, as their usage meters it"`
}

type adminBackupBody struct {
	LastBackupAt *time.Time `json:"last_backup_at,omitempty" doc:"When the last backup that storycreep backup took was taken, as the time of the database's snapshot that its archive holds; absent if none has been"`
	Warning      bool       `json:"warning" doc:"Whether the screen warns about backups: none has been taken, or the last is more than 7 days old, as storycreep doctor warns"`
}

type adminOverviewBody struct {
	Version         adminVersionBody  `json:"version" doc:"The server's build, and the platform that it runs on"`
	Database        adminDatabaseBody `json:"database" doc:"The database, and its migrations"`
	Jobs            adminJobsBody     `json:"jobs" doc:"The health of the job queue"`
	Counts          adminCountsBody   `json:"counts" doc:"What the instance holds, counted across its workspaces, which names nothing that they hold"`
	Backup          adminBackupBody   `json:"backup" doc:"The instance's backups"`
	EmailConfigured bool              `json:"email_configured" doc:"Whether the instance sends email, through the SMTP server of STORYCREEP_SMTP_URL or of first-run setup, which POST /api/v1/admin/email-test tests"`
}

type adminOverviewOutput struct {
	Body adminOverviewBody
}

func newAdminOverviewBody(o instanceadmin.Overview) adminOverviewBody {
	b := adminOverviewBody{
		Version: adminVersionBody{Version: o.Version.Version, Commit: o.Version.Commit,
			CommitTime: o.Version.CommitTime, Go: o.Version.GoVersion, OS: o.OS, Arch: o.Arch},
		Database: adminDatabaseBody{PostgresVersion: o.PostgresVersion, Migration: o.Migration,
			Pending: append([]int64{}, o.Pending...)},
		Jobs: adminJobsBody{Queued: o.Jobs.Total.Queued, Running: o.Jobs.Total.Running, Failed: o.Jobs.Total.Failed,
			Dead: o.Jobs.Total.Dead, OldestQueued: timeOrNil(o.Jobs.OldestQueued),
			Kinds: make([]adminJobCountBody, len(o.Jobs.Kinds))},
		Counts: adminCountsBody{
			Users: adminStatusCountsBody{Active: o.Users.Active, Suspended: o.Users.Suspended,
				PendingDeletion: o.Users.PendingDeletion},
			Workspaces: adminStatusCountsBody{Active: o.Workspaces.Active, Suspended: o.Workspaces.Suspended,
				PendingDeletion: o.Workspaces.PendingDeletion},
			Projects: o.Counts.Projects, Assets: o.Counts.Assets, Releases: o.Counts.Releases,
			StorageBytes: o.Counts.StorageBytes},
		Backup:          adminBackupBody{LastBackupAt: timeOrNil(o.LastBackup), Warning: o.BackupWarning},
		EmailConfigured: o.EmailConfigured,
	}
	for i, k := range o.Jobs.Kinds {
		b.Jobs.Kinds[i] = adminJobCountBody{Kind: k.Kind, Queued: k.Queued, Running: k.Running, Failed: k.Failed,
			Dead: k.Dead}
	}
	return b
}

// The configuration.

type adminConfigEntryBody struct {
	Key    string `json:"key" doc:"The configuration key, as STORYCREEP_SIGNUP"`
	Value  string `json:"value" doc:"Its effective value, with a secret key's redacted, and the user and the password of a URL replaced by <redacted>; empty if it is not set"`
	Source string `json:"source" doc:"Where the value came from: environment, the configuration file's path and line, default, or not set"`
}

type adminCapabilityBody struct {
	Name  string `json:"name" doc:"The capability (PRD §10.3), as InstanceAdminUI"`
	Value string `json:"value" doc:"What the configuration resolves it to"`
}

type adminConfigurationBody struct {
	Entries      []adminConfigEntryBody `json:"entries" doc:"Every key's effective value, in the order of the configuration reference"`
	Capabilities []adminCapabilityBody  `json:"capabilities" doc:"The capabilities that the configuration resolves to, in the order of PRD §10.3"`
	Warnings     []string               `json:"warnings" doc:"The settings that are valid but probably not what the operator meant, such as a variable with the STORYCREEP_ prefix that is no key"`
	File         string                 `json:"file,omitempty" doc:"The configuration file that the server read, if any"`
}

type adminConfigurationOutput struct {
	Body adminConfigurationBody
}

// Accounts.

type adminUserBody struct {
	ID              string     `json:"id" doc:"The account's ID"`
	Email           string     `json:"email" doc:"The account's email address, which signs in"`
	DisplayName     string     `json:"display_name" doc:"The name that other people see"`
	Status          string     `json:"status" enum:"active,suspended,pending_deletion" doc:"active; suspended, by an instance admin, which signs in nowhere until an admin lifts the suspension; or pending_deletion, to be deleted for good at hard_delete_after"`
	InstanceAdmin   bool       `json:"instance_admin" doc:"Whether the account is an instance admin"`
	EmailVerified   bool       `json:"email_verified" doc:"Whether the account's email address is verified"`
	TwoFactor       bool       `json:"two_factor" doc:"Whether the account has two-factor authentication, which POST /api/v1/admin/users/{user_id}/two-factor/reset turns off (PRD FR-AUTH-06)"`
	CreatedAt       time.Time  `json:"created_at" doc:"When the account was registered"`
	LastSeenAt      *time.Time `json:"last_seen_at,omitempty" doc:"When the latest used of the account's sessions that the server still keeps was last used. Signing out deletes a session, and the session cleanup deletes one that has ended: revoked, expired, or unused for the idle timeout. So it is absent while the account holds no session, which does not say that the account was never used"`
	SuspendedAt     *time.Time `json:"suspended_at,omitempty" doc:"When an instance admin suspended the account; absent unless it is suspended, as one whose deletion is pending may be, to be suspended again once the deletion is cancelled"`
	DeletedAt       *time.Time `json:"deleted_at,omitempty" doc:"When the account's deletion was requested, by its user or by an instance admin; absent unless it is pending"`
	HardDeleteAfter *time.Time `json:"hard_delete_after,omitempty" doc:"When the deletion's grace period ends, until which an instance admin may cancel it, and after which the account is deleted for good; absent unless the deletion is pending"`
}

func newAdminUserBody(u account.AdminUser) adminUserBody {
	return adminUserBody{ID: ids.Encode(ids.User, u.ID), Email: u.Email, DisplayName: u.DisplayName, Status: u.Status,
		InstanceAdmin: u.InstanceAdmin, EmailVerified: u.EmailVerified, TwoFactor: u.TwoFactor,
		CreatedAt: u.CreatedAt.UTC(), LastSeenAt: timeOrNil(u.LastSeenAt), SuspendedAt: timeOrNil(u.SuspendedAt),
		DeletedAt: timeOrNil(u.DeletedAt), HardDeleteAfter: timeOrNil(u.HardDeleteAfter)}
}

type adminUserOutput struct {
	Body adminUserBody
}

type adminUserDeletionBody struct {
	User       adminUserBody      `json:"user" doc:"The account"`
	Workspaces []workspaceRefBody `json:"workspaces" doc:"The workspaces whose only member the account's user is that the request deleted with the account, or restored with it, in the order of their IDs: none of a deletion that was pending already, whose workspaces were deleted with it then"`
}

type adminUserDeletionOutput struct {
	Body adminUserDeletionBody
}

type adminUsersInput struct {
	api.PageParams
	Query  string `query:"query" maxLength:"254" doc:"Keeps the accounts whose email address or display name holds it, in any case"`
	Status string `query:"status" enum:"active,suspended,pending_deletion" doc:"Keeps the accounts of the status"`
}

type adminUsersOutput struct {
	Body api.Page[adminUserBody]
}

type adminUserChangeInput struct {
	CSRFInput
	UserID string `path:"user_id" doc:"The account's ID"`
}

// Workspaces.

type adminWorkspaceBody struct {
	ID                     string     `json:"id" doc:"The workspace's ID"`
	Name                   string     `json:"name" doc:"The workspace's name"`
	Slug                   string     `json:"slug" doc:"The workspace's slug"`
	Status                 string     `json:"status" enum:"active,suspended,pending_deletion" doc:"active; suspended, by an instance admin, while which every route of the workspace answers every member as though it did not exist; or pending_deletion, to be deleted for good at hard_delete_after"`
	Plan                   string     `json:"plan" doc:"The key of the workspace's plan (PRD FR-ENT-01)"`
	CreatedAt              time.Time  `json:"created_at" doc:"When the workspace was created"`
	SuspendedAt            *time.Time `json:"suspended_at,omitempty" doc:"When an instance admin suspended the workspace; absent unless it is suspended, as one whose deletion is pending may be, to be suspended again once the deletion is cancelled"`
	DeletedAt              *time.Time `json:"deleted_at,omitempty" doc:"When the workspace's deletion was requested; absent unless it is pending"`
	HardDeleteAfter        *time.Time `json:"hard_delete_after,omitempty" doc:"When the deletion's grace period ends, after which the workspace is deleted for good; absent unless the deletion is pending"`
	DeletedByInstanceAdmin bool       `json:"deleted_by_instance_admin" doc:"Whether an instance admin deleted the workspace, which only an instance admin may then cancel, not its owners"`
	DeletedWithAccount     bool       `json:"deleted_with_account" doc:"Whether the workspace was deleted with the account of its only member, which the account's restoration restores"`
	Members                int64      `json:"members" doc:"How many members the workspace has, guests among them"`
	Projects               int64      `json:"projects" doc:"How many projects it has, those in the trash among them"`
	StorageBytes           int64      `json:"storage_bytes" doc:"How many bytes the files of its assets take up, as its usage meters it"`
}

func newAdminWorkspaceBody(w workspace.AdminWorkspace, c instanceadmin.WorkspaceCounts) adminWorkspaceBody {
	return adminWorkspaceBody{ID: ids.Encode(ids.Workspace, w.ID), Name: w.Name, Slug: w.Slug, Status: w.Status,
		Plan: w.PlanKey, CreatedAt: w.CreatedAt.UTC(), SuspendedAt: timeOrNil(w.SuspendedAt),
		DeletedAt: timeOrNil(w.DeletedAt), HardDeleteAfter: timeOrNil(w.HardDeleteAfter),
		DeletedByInstanceAdmin: w.ByInstanceAdmin, DeletedWithAccount: w.WithAccount, Members: c.Members,
		Projects: c.Projects, StorageBytes: c.StorageBytes}
}

type adminWorkspaceOutput struct {
	Body adminWorkspaceBody
}

type adminWorkspacesInput struct {
	api.PageParams
	Query  string `query:"query" maxLength:"254" doc:"Keeps the workspaces whose name or slug holds it, in any case"`
	Status string `query:"status" enum:"active,suspended,pending_deletion" doc:"Keeps the workspaces of the status"`
}

type adminWorkspacesOutput struct {
	Body api.Page[adminWorkspaceBody]
}

type adminWorkspaceChangeInput struct {
	CSRFInput
	WorkspaceID string `path:"workspace_id" doc:"The workspace's ID"`
}

// Jobs.

type adminJobBody struct {
	ID          int64          `json:"id" doc:"The job's ID"`
	Kind        string         `json:"kind" doc:"The kind of job, as snapshot_build"`
	State       string         `json:"state" enum:"available,scheduled,pending,running,retryable,discarded,cancelled,completed" doc:"The job's state in the queue: available, scheduled, or pending, waiting to run; running; retryable, waiting to be attempted again; discarded, once its attempts were over, or cancelled, which are dead; or completed"`
	Category    string         `json:"category,omitempty" enum:"queued,running,failed,dead" doc:"The category that the jobs screen lists it in: queued, running, failed, or dead; absent for a completed job"`
	Attempt     int            `json:"attempt" doc:"How many attempts it has had"`
	MaxAttempts int            `json:"max_attempts" doc:"How many it has before it is discarded"`
	CreatedAt   time.Time      `json:"created_at" doc:"When it was enqueued"`
	ScheduledAt time.Time      `json:"scheduled_at" doc:"When it is due, or was last due"`
	AttemptedAt *time.Time     `json:"attempted_at,omitempty" doc:"When its last attempt began; absent if it has had none"`
	FinalizedAt *time.Time     `json:"finalized_at,omitempty" doc:"When it finished, was discarded, or was cancelled; absent if it has not"`
	Args        map[string]any `json:"args" doc:"Its arguments, which hold identifiers, never content, nor the address and the user agent of the request that enqueued it"`
	Errors      int            `json:"errors" doc:"How many of its attempts failed"`
	LastError   string         `json:"last_error,omitempty" doc:"The error of its last failed attempt, with the user and the password of a URL in it redacted, cut to 2,000 bytes; absent if none failed"`
	Retryable   bool           `json:"retryable" doc:"Whether POST /api/v1/admin/jobs/{job_id}/retry runs it again: it failed its last attempt, or is dead"`
	Cancellable bool           `json:"cancellable" doc:"Whether POST /api/v1/admin/jobs/{job_id}/cancel ends it: it waits, or runs and no cancellation has been asked for it already, which ends it once its work stops, and it is not of a kind that is never cancelled"`
}

func newAdminJobBody(j jobs.Info) adminJobBody {
	b := adminJobBody{ID: j.ID, Kind: j.Kind, State: j.State, Category: string(j.Category), Attempt: j.Attempt,
		MaxAttempts: j.MaxAttempts, CreatedAt: j.CreatedAt, ScheduledAt: j.ScheduledAt,
		AttemptedAt: timeOrNil(j.AttemptedAt), FinalizedAt: timeOrNil(j.FinalizedAt), Errors: j.Errors,
		LastError: j.LastError, Retryable: j.Retryable, Cancellable: j.Cancellable}
	if json.Unmarshal(j.Args, &b.Args) != nil || b.Args == nil {
		b.Args = map[string]any{}
	}
	return b
}

type adminJobOutput struct {
	Body adminJobBody
}

type adminJobsInput struct {
	api.PageParams
	Category string `query:"category" enum:"queued,running,failed,dead" doc:"Keeps the jobs of the category; without it, every job but those completed"`
	Kind     string `query:"kind" maxLength:"100" doc:"Keeps the jobs of the kind, as snapshot_build"`
}

type adminJobsOutput struct {
	Body api.Page[adminJobBody]
}

type adminJobChangeInput struct {
	CSRFInput
	JobID int64 `path:"job_id" minimum:"1" doc:"The job's ID"`
}

// jobKey is the key that the list of jobs, newest first, is paged by.
type jobKey struct {
	ID int64 `json:"id"`
}

// jobCursor returns the ID that cursor, a next_cursor of the list of jobs,
// holds, or zero for the empty cursor of the first page.
func jobCursor(cursor string) (int64, error) {
	if cursor == "" {
		return 0, nil
	}
	key, err := api.DecodeCursor[jobKey](cursor)
	if err != nil {
		return 0, err
	}
	if key.ID <= 0 {
		return 0, api.NewError(api.CodeInvalidCursor)
	}
	return key.ID, nil
}

// adminServices are what the routes of the instance-admin area use.
type adminServices struct {
	accounts   *account.Service
	workspaces *workspace.Service
	admin      *instanceadmin.Service
	counts     *maintenanceRef
	// operatorOnly says that only operator accounts may use the area, whose
	// every request the audit log then records (FR-ADMIN-03 AC3).
	operatorOnly bool
}

// registerInstanceAdmin registers the routes of the instance-admin area.
func registerInstanceAdmin(m *api.Mux, a adminServices) {
	access := func(operation string) huma.Middlewares {
		return adminAccess(a.accounts, a.admin, a.operatorOnly, operation)
	}
	tags := []string{"Instance administration"}

	api.Register(m, api.ManageInstance, huma.Operation{
		OperationID: "getAdminOverview",
		Method:      http.MethodGet,
		Path:        "/api/v1/admin/overview",
		Summary:     "Read the overview of the instance",
		Description: "Returns the server's version and build, the database's version and migrations, the health " +
			"of the job queue, what the instance holds, counted across its workspaces, which names nothing that " +
			"they hold, when the last backup was taken, with a warning where none has been or the last is more " +
			"than 7 days old, and whether the instance sends email (PRD FR-ADMIN-03, R13)." + adminDoc +
			sessionAuthDoc,
		Tags:        tags,
		Middlewares: access("getAdminOverview"),
	}, func(ctx context.Context, _ *struct{}) (*adminOverviewOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		o, err := a.admin.Overview(ctx, cur.session.UserID)
		if err != nil {
			return nil, adminError(err)
		}
		return &adminOverviewOutput{Body: newAdminOverviewBody(o)}, nil
	}, api.SessionOnly())

	api.Register(m, api.ManageInstance, huma.Operation{
		OperationID: "getAdminConfiguration",
		Method:      http.MethodGet,
		Path:        "/api/v1/admin/configuration",
		Summary:     "Read the instance's effective configuration",
		Description: "Returns every configuration key's effective value and where it came from, with the value of " +
			"a secret key redacted, and the user and the password of a URL in any other replaced by <redacted> " +
			"(PRD FR-ADMIN-03 AC2), the capabilities that it resolves to, and its warnings." + adminDoc +
			sessionAuthDoc,
		Tags:        tags,
		Middlewares: access("getAdminConfiguration"),
	}, func(ctx context.Context, _ *struct{}) (*adminConfigurationOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		c, err := a.admin.Configuration(ctx, cur.session.UserID)
		if err != nil {
			return nil, adminError(err)
		}
		out := &adminConfigurationOutput{Body: adminConfigurationBody{
			Entries:      make([]adminConfigEntryBody, len(c.Entries)),
			Capabilities: make([]adminCapabilityBody, len(c.Capabilities)),
			Warnings:     append([]string{}, c.Warnings...), File: c.File}}
		for i, e := range c.Entries {
			out.Body.Entries[i] = adminConfigEntryBody{Key: e.Key, Value: e.Value, Source: e.Source}
		}
		for i, cap := range c.Capabilities {
			out.Body.Capabilities[i] = adminCapabilityBody{Name: cap.Name, Value: cap.Value}
		}
		return out, nil
	}, api.SessionOnly())

	api.Register(m, api.ManageInstance, huma.Operation{
		OperationID: "testAdminEmail",
		Method:      http.MethodPost,
		Path:        "/api/v1/admin/email-test",
		Summary:     "Send a test email to the signed-in admin",
		Description: "Sends a test message to the signed-in instance admin's own address through the instance's " +
			"SMTP server, and answers 204 once the server took it (PRD FR-ADMIN-03). A server that does not take it, " +
			"as one that cannot be reached, refuses to sign in, or refuses the message, is answered with 502 " +
			"email_failed, whose details.reason says why, and an instance that sends no email with 403 " +
			"email_not_configured. The audit log records the test, and whether it failed." + adminDoc + csrfDoc,
		Tags:          tags,
		DefaultStatus: http.StatusNoContent,
		Middlewares:   access("testAdminEmail"),
	}, func(ctx context.Context, _ *CSRFInput) (*struct{}, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		if err := a.admin.TestEmail(ctx, cur.session.UserID, clientFrom(ctx)); err != nil {
			return nil, adminError(err)
		}
		return &struct{}{}, nil
	}, api.SessionOnly())

	registerAdminUsers(m, a, access, tags)
	registerAdminWorkspaces(m, a, access, tags)
	registerAdminJobs(m, a, access, tags)
}

// registerAdminUsers registers the routes of the instance's accounts.
func registerAdminUsers(m *api.Mux, a adminServices, access func(string) huma.Middlewares, tags []string) {
	api.Register(m, api.ManageInstance, huma.Operation{
		OperationID: "listAdminUsers",
		Method:      http.MethodGet,
		Path:        "/api/v1/admin/users",
		Summary:     "List the instance's accounts",
		Description: "Lists the instance's accounts, active, suspended, and those whose deletion is pending, but " +
			"the accounts that imported archives made, which no one signs in as, in the order of their IDs, " +
			"oldest first, with query and status narrowing the list (PRD FR-ADMIN-03)." + adminDoc + sessionAuthDoc,
		Tags:        tags,
		Middlewares: access("listAdminUsers"),
	}, func(ctx context.Context, in *adminUsersInput) (*adminUsersOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		after, err := cursorID(in.Cursor)
		if err != nil {
			return nil, err
		}
		list, err := a.accounts.AdminList(ctx, cur.session.UserID, account.AdminFilter{Query: in.Query,
			Status: in.Status}, after, in.Fetch())
		if err != nil {
			return nil, adminError(err)
		}
		page, err := api.NewPage(in.PageParams, list, func(u account.AdminUser) idKey {
			return idKey{ID: u.ID.String()}
		})
		if err != nil {
			return nil, err
		}
		out := &adminUsersOutput{Body: api.Page[adminUserBody]{Items: make([]adminUserBody, len(page.Items)),
			NextCursor: page.NextCursor}}
		for i, u := range page.Items {
			out.Body.Items[i] = newAdminUserBody(u)
		}
		return out, nil
	}, api.SessionOnly())

	for _, r := range []struct {
		id, path, summary, doc string
		change                 func(ctx context.Context, adminID, userID ids.UUID, client account.Client) (
			account.AdminUser, error)
	}{
		{"suspendUser", "/api/v1/admin/users/{user_id}/suspend", "Suspend an account",
			"Suspends the account, which signs it out everywhere: every sign-in, session, and API token of it is " +
				"refused until an instance admin lifts the suspension, and it is no longer counted among a " +
				"workspace's owners (PRD FR-ADMIN-03). An account whose deletion is pending is suspended once the " +
				"deletion is cancelled. An account that is suspended already is answered as it is. The signed-in " +
				"admin's own account is answered with 409 own_account.",
			a.accounts.AdminSuspend},
		{"unsuspendUser", "/api/v1/admin/users/{user_id}/unsuspend", "Lift an account's suspension",
			"Lifts the account's suspension, after which its user signs in again, and its API tokens work again " +
				"(PRD FR-ADMIN-03). An account whose deletion is pending is active once the deletion is cancelled. " +
				"An account that is not suspended is answered as it is.",
			a.accounts.AdminUnsuspend},
		{"resetUserTwoFactor", "/api/v1/admin/users/{user_id}/two-factor/reset",
			"Turn off an account's two-factor authentication",
			"Turns off the account's two-factor authentication, for a user who lost both their authenticator app " +
				"and their recovery codes (PRD FR-AUTH-06, FR-ADMIN-03): it deletes the account's authenticator " +
				"and its recovery codes, and ends its sign-ins that wait for a code, so that the user signs in " +
				"with the password alone, and sets two-factor authentication up again, as a workspace that " +
				"requires it then asks of them. An account without two-factor authentication is answered as it " +
				"is. The signed-in admin may turn off their own.",
			a.accounts.AdminResetTwoFactor},
	} {
		api.Register(m, api.ManageInstance, huma.Operation{
			OperationID: r.id,
			Method:      http.MethodPost,
			Path:        r.path,
			Summary:     r.summary,
			Description: r.doc + " The audit log records the change. An account that does not exist, or whose " +
				"deletion's grace period has passed, is answered with 404 not_found." + adminDoc + csrfDoc,
			Tags:        tags,
			Middlewares: access(r.id),
		}, func(ctx context.Context, in *adminUserChangeInput) (*adminUserOutput, error) {
			cur, err := currentFrom(ctx)
			if err != nil {
				return nil, err
			}
			id, err := ids.Decode(ids.User, in.UserID)
			if err != nil {
				return nil, err
			}
			u, err := r.change(ctx, cur.session.UserID, id, clientFrom(ctx))
			if err != nil {
				return nil, adminError(err)
			}
			return &adminUserOutput{Body: newAdminUserBody(u)}, nil
		}, api.SessionOnly())
	}

	for _, r := range []struct {
		id, method, path, summary, doc string
		change                         func(ctx context.Context, adminID, userID ids.UUID, client account.Client) (
			account.AdminDeletion, error)
	}{
		{"deleteUser", http.MethodDelete, "/api/v1/admin/users/{user_id}", "Delete an account",
			"Deletes the account as its user's own deletion does (PRD FR-GDPR-02), but without its password, and " +
				"without a link that cancels it: it signs the account out everywhere, refuses its every sign-in, " +
				"session, and API token, and deletes it for good once 30 days have passed, unless an instance " +
				"admin cancels the deletion first (PRD FR-ADMIN-03). The workspaces whose only member the user is " +
				"are deleted with it, and an account that is the only owner whose account is active of workspaces " +
				"that have other members is answered with 409 sole_owner, which names them, deleting nothing. An " +
				"account whose user's own deletion is pending keeps its times and the workspaces deleted with it, " +
				"which the answer does not list, and becomes the instance admins' alone to cancel, so that the " +
				"link of its user's deletion no longer cancels it; one that an instance admin deleted already is " +
				"answered as it is, without its workspaces, and one whose grace period has passed with 404 " +
				"not_found. The signed-in admin's own account is answered with 409 own_account.",
			a.accounts.AdminDelete},
		{"restoreUser", http.MethodPost, "/api/v1/admin/users/{user_id}/restore", "Cancel an account's deletion",
			"Cancels the pending deletion of the account, whoever asked for it, before its grace period ends, " +
				"which makes it what it was, with all that it held but its sessions, active again, or suspended if " +
				"an instance admin suspended it, and restores the workspaces deleted with it (PRD FR-ADMIN-03). An " +
				"account whose deletion is not pending, or whose grace period has ended, is answered with 404 " +
				"not_found.",
			a.accounts.AdminRestore},
	} {
		api.Register(m, api.ManageInstance, huma.Operation{
			OperationID: r.id,
			Method:      r.method,
			Path:        r.path,
			Summary:     r.summary,
			Description: r.doc + " The audit log records the change. An account that does not exist is answered " +
				"with 404 not_found." + adminDoc + csrfDoc,
			Tags:        tags,
			Middlewares: access(r.id),
		}, func(ctx context.Context, in *adminUserChangeInput) (*adminUserDeletionOutput, error) {
			cur, err := currentFrom(ctx)
			if err != nil {
				return nil, err
			}
			id, err := ids.Decode(ids.User, in.UserID)
			if err != nil {
				return nil, err
			}
			d, err := r.change(ctx, cur.session.UserID, id, clientFrom(ctx))
			if err != nil {
				return nil, adminError(err)
			}
			return &adminUserDeletionOutput{Body: adminUserDeletionBody{User: newAdminUserBody(d.User),
				Workspaces: newWorkspaceRefs(d.Workspaces)}}, nil
		}, api.SessionOnly())
	}
}

// registerAdminWorkspaces registers the routes of the instance's workspaces.
func registerAdminWorkspaces(m *api.Mux, a adminServices, access func(string) huma.Middlewares, tags []string) {
	api.Register(m, api.ManageInstance, huma.Operation{
		OperationID: "listAdminWorkspaces",
		Method:      http.MethodGet,
		Path:        "/api/v1/admin/workspaces",
		Summary:     "List the instance's workspaces",
		Description: "Lists the instance's workspaces, whatever their status, in the order of their IDs, oldest " +
			"first, with query and status narrowing the list, each with how many members and projects it has, and " +
			"the storage that it uses, which name nothing that it holds (PRD FR-ADMIN-03)." + adminDoc +
			sessionAuthDoc,
		Tags:        tags,
		Middlewares: access("listAdminWorkspaces"),
	}, func(ctx context.Context, in *adminWorkspacesInput) (*adminWorkspacesOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		after, err := cursorID(in.Cursor)
		if err != nil {
			return nil, err
		}
		list, err := a.workspaces.AdminList(ctx, cur.session.UserID, workspace.AdminFilter{Query: in.Query,
			Status: in.Status}, after, in.Fetch())
		if err != nil {
			return nil, adminError(err)
		}
		page, err := api.NewPage(in.PageParams, list, func(w workspace.AdminWorkspace) idKey {
			return idKey{ID: w.ID.String()}
		})
		if err != nil {
			return nil, err
		}
		counts, err := a.workspaceCounts(ctx, page.Items)
		if err != nil {
			return nil, err
		}
		out := &adminWorkspacesOutput{Body: api.Page[adminWorkspaceBody]{
			Items: make([]adminWorkspaceBody, len(page.Items)), NextCursor: page.NextCursor}}
		for i, w := range page.Items {
			out.Body.Items[i] = newAdminWorkspaceBody(w, counts[w.ID])
		}
		return out, nil
	}, api.SessionOnly())

	for _, r := range []struct {
		id, method, path, summary, doc string
		change                         func(ctx context.Context, adminID, id ids.UUID, client account.Client) (
			workspace.AdminWorkspace, error)
	}{
		{"suspendWorkspace", http.MethodPost, "/api/v1/admin/workspaces/{workspace_id}/suspend",
			"Suspend a workspace",
			"Suspends the workspace: every route of it, of its projects, of its API tokens, and of its invitations " +
				"answers every member, its owners too, with 404 not_found, as though it did not exist, until an " +
				"instance admin lifts the suspension, while what it holds stays as it is (PRD FR-ADMIN-03); an " +
				"export of the workspace, or an import into it, that is on its way may fail, as while its deletion " +
				"is pending, and is not resumed once the suspension is lifted. A workspace whose deletion is " +
				"pending is suspended once the deletion is cancelled. A workspace that is suspended already is " +
				"answered as it is.",
			a.workspaces.AdminSuspend},
		{"unsuspendWorkspace", http.MethodPost, "/api/v1/admin/workspaces/{workspace_id}/unsuspend",
			"Lift a workspace's suspension",
			"Lifts the workspace's suspension, after which its members reach it again (PRD FR-ADMIN-03). A " +
				"workspace whose deletion is pending is active once the deletion is cancelled. A workspace that is " +
				"not suspended is answered as it is.",
			a.workspaces.AdminUnsuspend},
		{"adminDeleteWorkspace", http.MethodDelete, "/api/v1/admin/workspaces/{workspace_id}", "Delete a workspace",
			"Deletes the workspace as its owner's deletion does (PRD FR-TEN-05): every route of it answers every " +
				"member with 404 not_found, and it is deleted for good once its grace period, " +
				"STORYCREEP_WORKSPACE_DELETION_GRACE, has passed, unless an instance admin cancels the deletion " +
				"first, which its owners then may not (PRD FR-ADMIN-03). A workspace whose deletion is pending " +
				"already keeps its times, and becomes the instance admins' alone to cancel; one that an instance " +
				"admin deleted already is answered as it is, one whose grace period has passed with 404 " +
				"not_found, and one deleted with the account of its only member with 409 deleted_with_account, " +
				"as the account's cancellation would restore it: delete the account instead.",
			a.workspaces.AdminDelete},
		{"adminRestoreWorkspace", http.MethodPost, "/api/v1/admin/workspaces/{workspace_id}/restore",
			"Cancel a workspace's deletion",
			"Cancels the pending deletion of the workspace, whoever asked for it, before its grace period ends, " +
				"which makes it what it was, with everything that it held, active again, or suspended if an " +
				"instance admin suspended it (PRD FR-ADMIN-03). A workspace whose deletion is not pending, or whose " +
				"grace period has ended, is answered with 404 not_found, and one deleted with the account of its " +
				"only member with 409 deleted_with_account: restore the account, which restores it too. One none " +
				"of whose owners' accounts is active or suspended, as each owner's account's deletion is pending, " +
				"which their hard deletion would leave without an owner, is answered with 409 last_owner: restore " +
				"an owner's account first.",
			a.workspaces.AdminRestore},
	} {
		api.Register(m, api.ManageInstance, huma.Operation{
			OperationID: r.id,
			Method:      r.method,
			Path:        r.path,
			Summary:     r.summary,
			Description: r.doc + " The audit log of the workspace records the change. A workspace that does not " +
				"exist, or whose deletion's grace period has passed, which nothing then cancels, is answered " +
				"with 404 not_found." + adminDoc + csrfDoc,
			Tags:        tags,
			Middlewares: access(r.id),
		}, func(ctx context.Context, in *adminWorkspaceChangeInput) (*adminWorkspaceOutput, error) {
			cur, err := currentFrom(ctx)
			if err != nil {
				return nil, err
			}
			id, err := ids.Decode(ids.Workspace, in.WorkspaceID)
			if err != nil {
				return nil, err
			}
			// What the workspace holds, which no change of its status
			// changes, is counted before the change, so that a count that
			// fails answers an error before the change, rather than after
			// it was made.
			counts, err := a.counts.WorkspaceCounts(ctx, []ids.UUID{id})
			if err != nil {
				return nil, err
			}
			w, err := r.change(ctx, cur.session.UserID, id, clientFrom(ctx))
			if err != nil {
				return nil, adminError(err)
			}
			return &adminWorkspaceOutput{Body: newAdminWorkspaceBody(w, counts[w.ID])}, nil
		}, api.SessionOnly())
	}
}

// workspaceCounts counts what each of list holds, through the maintenance
// path.
func (a adminServices) workspaceCounts(ctx context.Context, list []workspace.AdminWorkspace) (
	map[ids.UUID]instanceadmin.WorkspaceCounts, error) {
	idList := make([]ids.UUID, len(list))
	for i, w := range list {
		idList[i] = w.ID
	}
	return a.counts.WorkspaceCounts(ctx, idList)
}

// registerAdminJobs registers the routes of the jobs (PRD FR-JOBS-02).
func registerAdminJobs(m *api.Mux, a adminServices, access func(string) huma.Middlewares, tags []string) {
	api.Register(m, api.ManageInstance, huma.Operation{
		OperationID: "listAdminJobs",
		Method:      http.MethodGet,
		Path:        "/api/v1/admin/jobs",
		Summary:     "List the background jobs",
		Description: "Lists the background jobs that wait, run, failed their last attempt, or are dead, newest " +
			"first, but those completed, with category and kind narrowing the list (PRD FR-JOBS-02). A dead job " +
			"stays listed for 7 days." + adminDoc + sessionAuthDoc,
		Tags:        tags,
		Middlewares: access("listAdminJobs"),
	}, func(ctx context.Context, in *adminJobsInput) (*adminJobsOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		before, err := jobCursor(in.Cursor)
		if err != nil {
			return nil, err
		}
		list, err := a.admin.ListJobs(ctx, cur.session.UserID, jobs.Filter{Category: jobs.Category(in.Category),
			Kind: in.Kind}, before, in.Fetch())
		if err != nil {
			return nil, adminError(err)
		}
		page, err := api.NewPage(in.PageParams, list, func(j jobs.Info) jobKey { return jobKey{ID: j.ID} })
		if err != nil {
			return nil, err
		}
		out := &adminJobsOutput{Body: api.Page[adminJobBody]{Items: make([]adminJobBody, len(page.Items)),
			NextCursor: page.NextCursor}}
		for i, j := range page.Items {
			out.Body.Items[i] = newAdminJobBody(j)
		}
		return out, nil
	}, api.SessionOnly())

	for _, r := range []struct {
		id, path, summary, doc string
		change                 func(ctx context.Context, adminID ids.UUID, id int64, client account.Client) (
			jobs.Info, error)
	}{
		{"retryAdminJob", "/api/v1/admin/jobs/{job_id}/retry", "Retry a job",
			"Makes the job, which failed its last attempt or is dead, run again at once, as the same job, so that " +
				"it never runs twice (PRD FR-JOBS-02 AC2): a job that waits or runs already, or completed, is " +
				"answered with 409 job_not_retryable, and a dead job of a kind that runs one job of equal arguments " +
				"at a time, whose equal job waits or runs, with 409 job_duplicate. A dead job has one more attempt. " +
				"A job whose record its work has finished, as a snapshot's build that failed, finds nothing to do, " +
				"and completes.",
			a.admin.RetryJob},
		{"cancelAdminJob", "/api/v1/admin/jobs/{job_id}/cancel", "Cancel a job",
			"Ends the job, which waits or runs: one that waits is cancelled at once, and one that runs once its " +
				"work stops, unless it finishes first (PRD FR-JOBS-02). The build of a snapshot, of an export, or of " +
				"an import fails its record first, so that its user sees it failed; such a job that finishes once " +
				"its record is failed, before the cancellation reaches it, as one whose work finds its record " +
				"failed, is answered as it is, and the cancellation is recorded, as its record stays failed; and " +
				"one whose record was failed, but whose cancellation then could not be made, is recorded as a " +
				"failed cancellation, with the error that it is answered with. A job that neither waits nor runs, " +
				"one that runs whose cancellation has been asked for already, which ends it once its work stops, " +
				"one whose record its work has finished already, or that is gone, as its work has nothing left to " +
				"do but end, or delete what it stored, and one of a kind that is never cancelled, as its run " +
				"deletes what the instance says it deletes, the expiries of exports and imports, the hard " +
				"deletions and purges, and the retention jobs of FR-GDPR-03, is answered with 409 " +
				"job_not_cancellable, which names them, and records no cancellation.",
			a.admin.CancelJob},
	} {
		api.Register(m, api.ManageInstance, huma.Operation{
			OperationID: r.id,
			Method:      http.MethodPost,
			Path:        r.path,
			Summary:     r.summary,
			Description: r.doc + " The audit log records the change. A job that does not exist, as one that " +
				"completed more than a day ago, is answered with 404 not_found." + adminDoc + csrfDoc,
			Tags:        tags,
			Middlewares: access(r.id),
		}, func(ctx context.Context, in *adminJobChangeInput) (*adminJobOutput, error) {
			cur, err := currentFrom(ctx)
			if err != nil {
				return nil, err
			}
			j, err := r.change(ctx, cur.session.UserID, in.JobID, clientFrom(ctx))
			if err != nil {
				return nil, adminError(err)
			}
			return &adminJobOutput{Body: newAdminJobBody(j)}, nil
		}, api.SessionOnly())
	}
}
