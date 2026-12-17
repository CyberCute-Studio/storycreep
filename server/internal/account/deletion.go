package account

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"net/mail"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"golang.org/x/text/language"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/email"
	"github.com/CyberCute-Studio/storycreep/server/internal/i18n"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/jobs"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
	"github.com/CyberCute-Studio/storycreep/server/internal/workspace"
)

// Account deletion (PRD FR-GDPR-02, plan note N118). A signed-in user deletes
// their account by giving its password (RequestDeletion), which makes its
// deletion pending for DeletionGrace: every sign-in, session, and API token of
// the account is refused from then on, as each reads an account whose status
// is active, and the request revokes the account's sessions. A user who is
// the only owner, whose account is active, of a workspace that has other
// members, which is not itself being deleted, must first hand it over, by
// making another member an owner, or delete it, and the request is refused
// until then (workspace.SoleOwnerError, AC4); a workspace whose only member
// the user is would be left to no one, so it is deleted with the account
// (workspace.DeleteWithAccount).
//
// The request returns, and emails, where the instance sends email, a link
// that cancels the deletion without signing in, which the account could no
// longer do (CancelDeletion, AC3). Its token is the account's ID and an
// HMAC-SHA256, with a key of the instance (migration 00044), of the ID and of
// the moment that the deletion was requested, so that it works for that
// deletion alone, for as long as it is pending, and the database holds no
// copy of the link. It is unpadded base64url, as the other links' secrets are, in the link's
// fragment, which no request sends to the server.
//
// Once the grace period has passed, the hard-deletion job deletes the
// account for good (purge.go).

// DeletionGrace is how long an account whose deletion its user asked for
// waits before it is deleted for good (FR-GDPR-02).
const DeletionGrace = 30 * 24 * time.Hour

// cancelDeletionPath is the path of the web app's page that a link that
// cancels an account's deletion opens.
const cancelDeletionPath = "/app/cancel-deletion"

// deletionTokenDomain is what the HMAC of a link that cancels an account's
// deletion is of first, so that the key signs nothing else alike.
const deletionTokenDomain = "storycreep account deletion cancel\x00"

// deletionEmailAttempts is how many times the job tries to email the link
// that cancels an account's deletion: with the queue's backoff, which waits
// an hour at most between attempts, over about a day, as the job of an
// account's links does. An attempt once the deletion is no longer pending
// sends nothing, and ends the job.
const deletionEmailAttempts = 36

// Deletion is an account whose deletion is pending.
type Deletion struct {
	// DeletedAt is when the deletion was requested, and HardDeleteAfter when
	// its grace period ends, until which the user may cancel it, and after
	// which the hard-deletion job, which runs every hour, deletes the account
	// for good.
	DeletedAt, HardDeleteAfter time.Time
	// CancelURL is the link that cancels the deletion, which works without
	// signing in, for whoever holds it, until HardDeleteAfter.
	CancelURL secret.Value
	// Workspaces are the workspaces whose only member the user was, which
	// are deleted with the account, and restored with it, each with its ID,
	// name, and slug alone, in the order of their IDs.
	Workspaces []workspace.Workspace
}

// Restored is an account whose deletion was cancelled.
type Restored struct {
	// Email is the account's address, which its user signs in with.
	Email string
	// Workspaces are the workspaces restored with the account, each with its
	// ID, name, and slug alone, in the order of their IDs.
	Workspaces []workspace.Workspace
}

// RequestDeletion deletes the account of the session current, which client
// asks for, giving the account's password: it makes the deletion pending
// until DeletionGrace has passed, revokes every session of the account,
// deletes with it each active workspace of which the user is the only member,
// records all of that in the audit log, and enqueues the email of the link
// that cancels it, where the instance sends email, in one transaction, and
// returns the deletion. It returns ErrWrongPassword, which it records in the
// audit log, if password is not the account's, ErrNoSession if the account is
// no longer active, or the session current has ended, and a
// *workspace.SoleOwnerError if the user is the only owner whose account is
// active of workspaces that have other members, and changes nothing then.
func (s *Service) RequestDeletion(ctx context.Context, current Session, password secret.Value, client Client) (
	Deletion, error) {
	for attempt := 1; ; attempt++ {
		d, err := s.requestDeletion(ctx, current, password, client)
		switch {
		case !errors.Is(err, errCredentialsChanged):
			return d, err
		case attempt == passwordAttempts:
			return Deletion{}, s.deletionFailed(ctx, current.UserID, client)
		}
	}
}

// requestDeletion is one attempt of RequestDeletion, which returns
// errCredentialsChanged, and changes nothing, if the password's hash changed
// since it checked password against it.
func (s *Service) requestDeletion(ctx context.Context, current Session, password secret.Value, client Client) (
	Deletion, error) {
	var old pgtype.Text
	err := s.db.InTx(ctx, database.Scope{UserID: current.UserID}, func(tx pgx.Tx) error {
		var err error
		old, err = queries.New(tx).UserPasswordHash(ctx, nullUUID(current.UserID))
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNoSession
		}
		return err
	})
	if errors.Is(err, ErrNoSession) {
		return Deletion{}, err
	}
	if err != nil {
		return Deletion{}, fmt.Errorf("account: read the password's hash: %w", err)
	}
	hash := s.decoy
	if old.Valid {
		hash = old.String
	}
	match, _, err := s.hasher.Verify(ctx, hash, password)
	if err != nil {
		return Deletion{}, err
	}
	if !match || !old.Valid {
		return Deletion{}, s.deletionFailed(ctx, current.UserID, client)
	}
	var d Deletion
	err = s.db.InTx(ctx, database.Scope{UserID: current.UserID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		now, err := q.LockAccountForDeletion(ctx, nullUUID(current.UserID))
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return ErrNoSession
		case err != nil:
			return fmt.Errorf("account: read the account: %w", err)
		case now != old:
			// The password changed since it was checked.
			return errCredentialsChanged
		}
		// The request's own session must still be active, as a change of the
		// password's must (rotate), so that a session revoked elsewhere since
		// the request was authenticated deletes nothing; the others follow.
		n, err := q.RevokeSession(ctx, queries.RevokeSessionParams{ID: nullUUID(current.ID),
			UserID: nullUUID(current.UserID), Lifetime: database.Interval(s.lifetime),
			Idle: database.Interval(s.idle)})
		switch {
		case err != nil:
			return fmt.Errorf("account: revoke the session: %w", err)
		case n == 0:
			return ErrNoSession
		}
		if err := recordRevocation(ctx, tx, current.UserID, current.ID, revokedByDeletion, client); err != nil {
			return err
		}
		times, err := q.RequestAccountDeletion(ctx, queries.RequestAccountDeletionParams{
			Grace: database.Interval(DeletionGrace), ID: nullUUID(current.UserID)})
		if err != nil {
			return fmt.Errorf("account: request the deletion: %w", err)
		}
		d = Deletion{DeletedAt: times.DeletedAt.Time, HardDeleteAfter: times.HardDeleteAfter.Time}
		if d.Workspaces, err = workspace.DeleteWithAccount(ctx, tx, current.UserID, current.UserID, d.HardDeleteAfter,
			client); err != nil {
			return err
		}
		if _, err := s.revokeOthers(ctx, tx, current, revokedByDeletion, client); err != nil {
			return err
		}
		// A sign-in in progress ends too (FR-AUTH-06), rather than wait for
		// the deletion's cancellation.
		if err := q.DeleteLoginChallenges(ctx, nullUUID(current.UserID)); err != nil {
			return fmt.Errorf("account: end the sign-ins in progress: %w", err)
		}
		if err := audit.Record(ctx, tx, audit.Entry{Action: audit.ActionAccountDelete, ActorUserID: current.UserID,
			SubjectID: current.UserID, Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent,
			Metadata: map[string]any{"hard_delete_after": d.HardDeleteAfter.UTC().Format(time.RFC3339Nano),
				"workspaces": len(d.Workspaces)}}); err != nil {
			return err
		}
		key, err := q.AccountDeletionKey(ctx)
		if err != nil {
			return fmt.Errorf("account: read the key of the links: %w", err)
		}
		d.CancelURL = secret.New(LinkURL(s.publicURL, cancelDeletionPath,
			deletionToken(key, current.UserID, d.DeletedAt)))
		if s.email == nil {
			return nil
		}
		if s.queue == nil {
			return errors.New("account: the Service has no job queue to email the link with")
		}
		_, err = s.queue.Enqueue(ctx, tx, deletionEmail{User: current.UserID.String(),
			DeletedAt: d.DeletedAt.UnixMicro()}, &jobs.EnqueueOptions{MaxAttempts: deletionEmailAttempts})
		return err
	})
	if err != nil {
		return Deletion{}, err
	}
	return d, nil
}

// deletionFailed records that the user userID failed to delete the account,
// because the password given is not the account's, and returns
// ErrWrongPassword, or the error that recording it failed with.
func (s *Service) deletionFailed(ctx context.Context, userID ids.UUID, client Client) error {
	if err := s.db.InTx(ctx, database.Scope{UserID: userID}, func(tx pgx.Tx) error {
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionAccountDelete, ActorUserID: userID,
			SubjectID: userID, Result: audit.ResultFailure, IP: client.IP, UserAgent: client.UserAgent})
	}); err != nil {
		return err
	}
	return ErrWrongPassword
}

// CancelDeletion uses the link whose token is value to cancel the pending
// deletion of its account, which client asks for, without a session: it
// makes the account active again, with all that it held but its sessions,
// which the deletion revoked, restores the workspaces deleted with it, and
// records that in the audit log, in one transaction, and returns the account's
// address and the workspaces (FR-GDPR-02 AC3). It returns ErrTokenInvalid for
// a token that no deletion that is pending, or that the hard-deletion job has
// taken, signed, as one of a deletion that was cancelled, or of an account
// deleted for good, or of a deletion that an instance admin has made the
// admins' alone to cancel since (AdminDelete), and ErrTokenExpired for one
// whose deletion's grace period has passed, and changes nothing then.
func (s *Service) CancelDeletion(ctx context.Context, value secret.Value, client Client) (Restored, error) {
	userID, mac, ok := parseDeletionToken(value)
	if !ok {
		return Restored{}, ErrTokenInvalid
	}
	var r Restored
	err := s.db.InTx(ctx, database.Scope{UserID: userID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		row, err := q.LockAccountDeletion(ctx, nullUUID(userID))
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return ErrTokenInvalid
		case err != nil:
			return fmt.Errorf("account: read the account: %w", err)
		}
		key, err := q.AccountDeletionKey(ctx)
		if err != nil {
			return fmt.Errorf("account: read the key of the links: %w", err)
		}
		if !hmac.Equal(mac, deletionMAC(key, userID, row.DeletedAt.Time)) || row.DeletedByInstanceAdmin {
			return ErrTokenInvalid
		}
		if !row.Cancellable {
			return ErrTokenExpired
		}
		if err := q.RestoreAccount(ctx, nullUUID(userID)); err != nil {
			return fmt.Errorf("account: cancel the deletion: %w", err)
		}
		if r.Workspaces, err = workspace.RestoreWithAccount(ctx, tx, userID, userID, client); err != nil {
			return err
		}
		r.Email = row.Email
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionAccountRestore, ActorUserID: userID,
			SubjectID: userID, Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent,
			Metadata: map[string]any{"workspaces": len(r.Workspaces)}})
	})
	if err != nil {
		return Restored{}, err
	}
	return r, nil
}

// deletionToken returns the token of the link that cancels the deletion of
// the account userID requested at deletedAt, signed with key: the account's ID
// and deletionMAC, in unpadded base64url.
func deletionToken(key []byte, userID ids.UUID, deletedAt time.Time) secret.Value {
	b := make([]byte, 0, len(userID)+sha256.Size)
	b = append(append(b, userID[:]...), deletionMAC(key, userID, deletedAt)...)
	return secret.New(base64.RawURLEncoding.EncodeToString(b))
}

// deletionMAC returns the HMAC-SHA256, with key, of the deletion of the
// account userID requested at deletedAt, to the microsecond, as the database
// holds it.
func deletionMAC(key []byte, userID ids.UUID, deletedAt time.Time) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(deletionTokenDomain))
	m.Write(userID[:])
	var at [8]byte
	binary.BigEndian.PutUint64(at[:], uint64(deletedAt.UnixMicro()))
	m.Write(at[:])
	return m.Sum(nil)
}

// parseDeletionToken returns the account and the HMAC of a token that
// deletionToken could have made, and false for any other.
func parseDeletionToken(value secret.Value) (ids.UUID, []byte, bool) {
	b, err := base64.RawURLEncoding.Strict().DecodeString(value.Reveal())
	if err != nil || len(b) != len(ids.UUID{})+sha256.Size {
		return ids.UUID{}, nil, false
	}
	var id ids.UUID
	copy(id[:], b)
	return id, b[len(id):], true
}

// deletionEmail is the job that emails the link that cancels an account's
// deletion (sendDeletionEmail).
type deletionEmail struct {
	// User is the account's ID, and DeletedAt when its deletion was
	// requested, in microseconds since the Unix epoch, as the database holds
	// it, so that the job sends nothing for a deletion that was cancelled,
	// although the account's next one is pending.
	User      string `json:"user"`
	DeletedAt int64  `json:"deleted_at"`
}

func (deletionEmail) Kind() string { return "account_deletion_email" }

// registerDeletionJobs registers the job that emails the link that cancels an
// account's deletion in r.
func (s *Service) registerDeletionJobs(r *jobs.Registry) {
	jobs.Register(r, func(ctx context.Context, job *jobs.Job[deletionEmail]) error {
		id, err := ids.ParseUUID(job.Args.User)
		if err != nil {
			// The job's arguments are the server's own, so this is a bug,
			// which no attempt would mend.
			return fmt.Errorf("account: the job's account %q is not a UUID: %w", job.Args.User, err)
		}
		return s.sendDeletionEmail(ctx, job.DB, id, time.UnixMicro(job.Args.DeletedAt))
	})
}

// sendDeletionEmail emails the link that cancels the deletion of the account
// userID requested at deletedAt to the account's address, in the account's
// locale, or the source locale if it has none, while that deletion is still
// pending, its grace period has not passed, and no instance admin has made it
// the admins' alone to cancel, and sends nothing otherwise, nor on an
// instance that no longer sends email. The job reads the SMTP settings, as it
// does the account, on the workers' pool that it carries, db.
func (s *Service) sendDeletionEmail(ctx context.Context, db DB, userID ids.UUID, deletedAt time.Time) error {
	if s.email == nil {
		return nil
	}
	mailer := s.email.WithDB(db)
	settings, configured, err := mailer.Settings(ctx)
	if err != nil || !configured {
		return err
	}
	var row queries.LockAccountDeletionRow
	var key []byte
	found := false
	err = db.InTx(ctx, database.Scope{UserID: userID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		var err error
		row, err = q.LockAccountDeletion(ctx, nullUUID(userID))
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return nil
		case err != nil:
			return err
		}
		if !row.Cancellable || !row.DeletedAt.Time.Equal(deletedAt) || row.DeletedByInstanceAdmin {
			return nil
		}
		if key, err = q.AccountDeletionKey(ctx); err != nil {
			return err
		}
		found = true
		return nil
	})
	if err != nil {
		return fmt.Errorf("account: read the account's deletion: %w", err)
	}
	if !found {
		return nil
	}
	msg := deletionEmailMessage(s.publicURL, row.Locale.String, deletionToken(key, userID, row.DeletedAt.Time),
		row.HardDeleteAfter.Time, row.Email)
	if err := mailer.Deliver(ctx, settings, msg); err != nil {
		return email.JobError(ctx, fmt.Errorf("account: email the link that cancels the deletion: %w", err))
	}
	return nil
}

// deletionEmailMessage returns the email of the link that cancels an
// account's deletion, with the token value, whose grace period ends at
// until, to the address address, in locale, a BCP 47 tag, or the source
// locale if the server has no catalog for it. Like the other links' emails,
// it names the recipient by their address alone.
func deletionEmailMessage(u config.PublicURL, locale string, value secret.Value, until time.Time,
	address string) email.Message {
	tag, err := language.Parse(locale)
	if err != nil {
		tag = i18n.Source
	}
	l := i18n.Default().Localizer(tag)
	args := i18n.Args{"site": u.URL().Host, "url": LinkURL(u, cancelDeletionPath, value),
		"date": until.UTC().Format("2006-01-02 15:04 UTC"), "days": int(DeletionGrace / (24 * time.Hour))}
	return email.Message{To: mail.Address{Address: address},
		Subject: l.Format(i18n.Message{Key: i18n.K("email.account_deletion.subject")}),
		Body:    l.Format(i18n.Message{Key: i18n.K("email.account_deletion.body"), Args: args})}
}
