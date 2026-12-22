package notification

import (
	"context"
	"errors"
	"fmt"
	"net/mail"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/text/language"

	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/email"
	"github.com/CyberCute-Studio/storycreep/server/internal/i18n"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/jobs"
	"github.com/CyberCute-Studio/storycreep/server/internal/ratelimit"
	"github.com/CyberCute-Studio/storycreep/server/internal/richtext"
	"github.com/CyberCute-Studio/storycreep/server/internal/role"
)

// The email of a mention (PRD FR-COMMENT-02, plan note N146): each
// notification that a comment's commands make is emailed to its recipient
// too, EmailDelay after it was made, where the instance sends email (package
// email), unless by then it is read, or not shown, as the centre would not
// list it, or its recipient's account is not active, its address is not
// verified, or it has turned mention emails off (account.Settings). So a
// notification is emailed by the job that the transaction that made it
// enqueued alone, which sends nothing on an instance without an SMTP server
// as it runs, and so once at most, but for an email that the SMTP server took
// although its attempt failed, as when the server's reply to it was lost,
// which the next attempt sends again, as the work of any job may run twice
// (package jobs).

// EmailDelay is how long after a notification is made its email is sent,
// unless the recipient has read it by then, as one does who is in the app
// already as they are mentioned.
const EmailDelay = 5 * time.Minute

// emailAttempts is how many times the job tries to email a notification:
// with the queue's backoff, which waits an hour at most between attempts,
// over about a day, as the jobs that email an account's link and an
// invitation do. Each attempt reads the notification anew, so none sends
// one that has been read since.
const emailAttempts = 36

// emailMention is the job that emails a notification (Emails.send).
type emailMention struct {
	// Workspace is the ID of the notification's workspace, and Notification
	// the notification's.
	Workspace    string `json:"workspace"`
	Notification string `json:"notification"`
}

func (emailMention) Kind() string { return "email_mention" }

// Tx is the batch's transaction that a comment's commands make
// notifications in, as *commands.Tx is: its queries, and the jobs that it
// enqueues, which exist only if the batch commits.
type Tx interface {
	queries.DBTX
	Enqueue(ctx context.Context, args jobs.Args, opts *jobs.EnqueueOptions) (jobs.Enqueued, error)
}

// enqueueEmails enqueues in tx the job that emails each of notified, the
// notifications of the workspace workspaceID that tx made, due EmailDelay
// from now.
func enqueueEmails(ctx context.Context, tx Tx, workspaceID ids.UUID, notified []queries.InsertMentionsRow) error {
	at := time.Now().Add(EmailDelay)
	for _, n := range notified {
		_, err := tx.Enqueue(ctx, emailMention{Workspace: workspaceID.String(),
			Notification: ids.UUID(n.ID.Bytes).String()}, &jobs.EnqueueOptions{At: at, MaxAttempts: emailAttempts})
		if err != nil {
			return fmt.Errorf("notification: enqueue the email of a mention: %w", err)
		}
	}
	return nil
}

// EmailOptions configure Emails.
type EmailOptions struct {
	// Email sends the instance's email, or nil for an instance that sends
	// none, whose jobs then send nothing.
	Email *email.Service
	// Limits count the mentions that the instance emails each account
	// (ratelimit.MentionEmail).
	Limits *ratelimit.Limiter
	// PublicURL is the instance's address, which the email's links are of.
	PublicURL config.PublicURL
	// Policy says whether an instance admin acts as the owner of every
	// workspace, whose requirement of two-factor authentication then holds
	// them back nowhere, as the centre has it (Service).
	Policy role.Policy
}

// Emails emails the accounts' notifications.
type Emails struct {
	email     *email.Service
	limits    *ratelimit.Limiter
	publicURL config.PublicURL
	policy    role.Policy
}

// NewEmails returns an Emails with opts.
func NewEmails(opts EmailOptions) *Emails {
	return &Emails{email: opts.Email, limits: opts.Limits, publicURL: opts.PublicURL, policy: opts.Policy}
}

// RegisterJobs registers the job that emails a notification in r, which runs
// one at a time, on a queue of its own (jobs.Serial), so that however many
// mentions one member makes, and however long the SMTP server takes to answer
// each, they hold up no other job, as the email of a link that resets a
// password.
func (e *Emails) RegisterJobs(r *jobs.Registry) {
	jobs.Register(r, func(ctx context.Context, job *jobs.Job[emailMention]) error {
		ws, err := ids.ParseUUID(job.Args.Workspace)
		if err != nil {
			// The job's arguments are the server's own, so this is a bug,
			// which no attempt would mend.
			return fmt.Errorf("notification: the job's workspace %q is not a UUID: %w", job.Args.Workspace, err)
		}
		id, err := ids.ParseUUID(job.Args.Notification)
		if err != nil {
			return fmt.Errorf("notification: the job's notification %q is not a UUID: %w", job.Args.Notification, err)
		}
		return e.send(ctx, job.DB, ws, id)
	})
	jobs.Serial(r, emailMention{})
}

// send is the work of the job that emails the notification id of the
// workspace ws: it reads whether the notification is to be emailed, and what
// its email holds (MentionToEmail), in a transaction of the workspace, and
// sends the email to its recipient, in their preferred locale, or else the
// workspace's default locale. It sends nothing on an instance that sends no
// email, nor of a notification that is read, not shown, or whose recipient
// is not to be emailed it, as one whose mention emails are off.
//
// An attempt that has an email to send counts it against the limit of the
// mention emails of its recipient's account, from every workspace together
// (ratelimit.MentionEmail), and sends nothing if the account is over it: the
// job ends, cancelled, with the limit as its error, as one whose email the
// SMTP server refuses for good does, so that the job's row and metrics tell
// an operator why, and the notification is in the centre alone. The
// notification then records that its email is counted (MentionEmailCounted),
// and a later attempt counts nothing, in whichever hour it sends the email:
// so the retries of an email that an SMTP server that is down refused, or
// that the server's stop cut off, do not use up the account's limit. An
// attempt that failed before its count leaves the email to be counted by the
// next, and so does one over the limit, whose job an instance admin retries,
// so that no email goes uncounted; only one cut off between its count and its
// record counts the email twice. The job reads the SMTP settings, as it does
// the notification, and counts the email, on the workers' pool that it
// carries, db, one connection at a time.
func (e *Emails) send(ctx context.Context, db DB, ws, id ids.UUID) error {
	if e.email == nil {
		return nil
	}
	mailer := e.email.WithDB(db)
	settings, configured, err := mailer.Settings(ctx)
	if err != nil || !configured {
		return err
	}
	var row queries.MentionToEmailRow
	var names map[string]string
	var doc *richtext.Doc
	found := true
	scope := database.Scope{WorkspaceID: ws}
	err = db.InTx(ctx, scope, func(tx pgx.Tx) error {
		q := queries.New(tx)
		var err error
		row, err = q.MentionToEmail(ctx, queries.MentionToEmailParams{WorkspaceID: nullUUID(ws), ID: nullUUID(id),
			GrantRoles: grantRoles, MemberRoles: memberRoles, InstanceAdminAccess: e.policy.InstanceAdminAccess})
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			found = false
			return nil
		case err != nil:
			return err
		}
		if doc, err = richtext.Parse(row.Body); err != nil {
			return fmt.Errorf("the comment's body: %w", err)
		}
		names, err = MemberNames(ctx, q, MembersOf(doc))
		return err
	})
	switch {
	case err != nil:
		return fmt.Errorf("notification: read the notification to email: %w", err)
	case !found:
		return nil
	}
	if !row.EmailCounted {
		if e.limits == nil {
			return errors.New("notification: the Emails have no Limits to count the mentions that they email")
		}
		var over *ratelimit.LimitError
		_, err := e.limits.TakeOn(ctx, db, ratelimit.MentionEmail, ratelimit.UserID(row.UserID.Bytes))
		switch {
		case errors.As(err, &over):
			// The notification is in the centre alone, unless an instance
			// admin retries the job, which counts the email then.
			return jobs.Cancel(fmt.Errorf("notification: the mention's email is over its account's limit: %w", err))
		case err != nil:
			return fmt.Errorf("notification: count the mention's email: %w", err)
		}
		if err := db.InTx(ctx, scope, func(tx pgx.Tx) error {
			_, err := queries.New(tx).MentionEmailCounted(ctx, queries.MentionEmailCountedParams{
				WorkspaceID: nullUUID(ws), ID: nullUUID(id)})
			return err
		}); err != nil {
			return fmt.Errorf("notification: record that the mention's email is counted: %w", err)
		}
	}
	msg := mentionEmail(e.publicURL, row, previewOf(doc, names))
	if err := mailer.Deliver(ctx, settings, msg); err != nil {
		return email.JobError(ctx, fmt.Errorf("notification: email the mention: %w", err))
	}
	return nil
}

// The paths of the web app's pages that the email of a mention links to:
// the notification centre, where the recipient reads the comment, and the
// account's profile, where they turn mention emails off.
const (
	centrePath   = "/app/notifications"
	settingsPath = "/app/account"
)

// pageURL returns the URL of the web app's page at path on the instance at
// u.
func pageURL(u config.PublicURL, path string) string {
	l := u.URL()
	l.Path = path
	return l.String()
}

// mentionEmail returns the email of the notification of row, whose
// comment's preview is preview, on the instance at u, in the locale of row,
// a BCP 47 tag, or the source locale if the server has no catalog for it:
// who mentioned the recipient, or a former member once their account is
// deleted, in which project, the preview, and the links of the centre and of
// the account's settings. The names and the preview are the users' own text,
// which the email holds as text alone: the names, which its subject holds
// too, can add no header to it (package email).
func mentionEmail(u config.PublicURL, row queries.MentionToEmailRow, preview string) email.Message {
	tag, err := language.Parse(row.Locale.String)
	if err != nil {
		tag = i18n.Source
	}
	l := i18n.Default().Localizer(tag)
	// A former member is who mentioned the recipient once their account is
	// deleted, as the centre names them in the web app.
	former := "yes"
	if row.ActorName.Valid {
		former = "no"
	}
	args := i18n.Args{"site": u.URL().Host, "former": former, "actor": row.ActorName.String,
		"project": row.ProjectName, "preview": preview, "url": pageURL(u, centrePath),
		"settings": pageURL(u, settingsPath)}
	return email.Message{To: mail.Address{Address: row.Email},
		Subject: l.Format(i18n.Message{Key: i18n.K("email.mention.subject"), Args: args}),
		Body:    l.Format(i18n.Message{Key: i18n.K("email.mention.body"), Args: args})}
}
