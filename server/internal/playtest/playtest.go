// Package playtest keeps the shareable playtest links (PRD FR-PLAY-07, plan
// note N149): links that a project's owners, admins, and editors make to one
// of its snapshots, with which whoever holds one plays the snapshot in the
// browser, without an account, until the link expires or is revoked, and
// leaves feedback, which is a comment of the project.
//
// A link is a credential. Its token holds the project's ID and a secret of
// its own, which the link's URL carries in its fragment, so that no log of a
// request holds it, and of which the database holds only the SHA-256 hash:
// making the link returns the URL, and nothing ever returns it again. The
// project's ID is what finds the link's workspace, as it does for every
// request of a project (route_project_workspace, §5.4), so that a link needs
// no way past row-level security of its own; it grants nothing without the
// secret. A link may ask for a password too, of which the database holds the
// argon2id hash, as it does of an account's.
//
// A link opens two things, and nothing else of the API (AC1): the files of
// its snapshot (Content), and the box that leaves feedback (Feedback). It is
// no API token, and no session: no other route takes it. Each request that
// it makes is checked in the database as it is made, so that revoking it
// takes effect at once (AC2): that the link is neither revoked nor expired,
// and that its creator could make it still, as a user whose account is
// active, and whose role on the project, which is not in the trash, allows
// authz.ManagePlaytestLinks. A link is thus never worth more than the access
// of the user who made it, as an API token is not (FR-AUTH-04), and removing
// the user from the workspace revokes it (package workspace). A link that
// does not work is answered alike for every reason, ErrInvalidLink, so that
// what is left of it tells nothing of the project.
//
// Managing links (§5.6, "Create/revoke playtest links"): a member whose
// effective role on a project is owner, admin, or editor makes links to its
// snapshots, and lists and revokes every link of the project, whoever made
// it, so that a link that leaked is anyone's of them to close. The routes are
// session-only, so that an API token cannot make a link, which is a
// credential too.
//
// Feedback is a comment that no account wrote (package comment), which a
// batch of the pipeline posts as any other (commands.Actor.Tester): it names
// the version that was played, the link, and the tester, if they gave a
// name, and starts a thread on the node where the tester was, or on what of
// the draft is nearest to it still (PlaytestFeedbackTarget). It is plain
// text, which notifies nobody, and whoever may manage the links deletes it.
package playtest

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/account"
	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/authz"
	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/input"
	"github.com/CyberCute-Studio/storycreep/server/internal/project"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
	"github.com/CyberCute-Studio/storycreep/server/internal/snapshot"
)

// The bounds of a link.
const (
	// MaxNameLength is the most characters that a link's name may have.
	MaxNameLength = 100
	// MaxDays is the most days that a link may last.
	MaxDays = 90
	// MinPasswordLength is the fewest characters that a link's password may
	// have, fewer than an account's, as the password is shared by whoever
	// plays, beside a secret of 256 bits, without which it opens nothing. They
	// are counted as an account's are (account.PasswordLength), and one of the
	// most common passwords is refused as an account's is
	// (account.CommonPassword).
	MinPasswordLength = 8
	// MaxPasswordLength is the most characters that it may have, which the
	// API's schema checks, as an account's (account.MaxPasswordLength).
	MaxPasswordLength = account.MaxPasswordLength
)

// path is the path of the web app's page that plays with a link.
const path = "/app/playtest"

var (
	// ErrNotFound is returned for a project that does not exist, is in the
	// trash, or on which the user's role is none, for a snapshot that the
	// project does not have, and for a link that is not one of the project's
	// that works or has expired.
	ErrNotFound = errors.New("playtest: no such project, snapshot, or link, or the user has no role there")
	// ErrInvalidLink is returned for a token that is no link's, or whose link
	// does not work: one that is revoked or has expired, or whose creator
	// could not make it now, as once their account is suspended, their role on
	// the project does not allow it, or the project is in the trash.
	ErrInvalidLink = errors.New("playtest: the playtest link does not work")
	// ErrPasswordRequired is returned for a link that asks for a password, of
	// a request without it, or with another.
	ErrPasswordRequired = errors.New("playtest: the playtest link needs its password")
	// ErrFeedbackClosed is returned for feedback that the project takes none
	// of: it is archived, and so read-only, or has no board outside its trash
	// that a comment could be of, or none for long enough (feedbackAttempts).
	ErrFeedbackClosed = errors.New("playtest: the project takes no feedback")
)

// DB runs a transaction of the application login, as *database.DB does.
type DB interface {
	InTx(ctx context.Context, scope database.Scope, fn func(tx pgx.Tx) error) error
}

// Options configure a Service.
type Options struct {
	// Projects authorise the management of links, and their use, by the role
	// of the user who made them.
	Projects *project.Service
	// Snapshots export the files that a link opens.
	Snapshots *snapshot.Service
	// Pipeline applies the batch that posts a tester's feedback.
	Pipeline *commands.Pipeline
	// Hasher hashes the links' passwords, as it does the accounts'
	// (NFR-SEC-02), in the slots that bound how much memory all of them take.
	Hasher *account.Hasher
	// PublicURL is the instance's, which a link's URL is on.
	PublicURL config.PublicURL
	// CountFeedback counts feedback left with the link against the link's
	// limit (ratelimit.PlaytestFeedback), and returns the error that refuses
	// it once the limit is used up.
	CountFeedback func(ctx context.Context, link ids.UUID) error
}

// Service manages the playtest links, and answers the requests made with
// them.
type Service struct {
	db   DB
	opts Options
}

// New returns a Service that keeps the links in db.
func New(db DB, opts Options) *Service {
	return &Service{db: db, opts: opts}
}

// Link is a playtest link, without its secret and its password.
type Link struct {
	ID         ids.UUID
	SnapshotID ids.UUID
	// Version is the snapshot's version.
	Version string
	// Name is what the link is for, which its feedback shows.
	Name string
	// HasPassword says whether the link asks for a password.
	HasPassword bool
	ExpiresAt   time.Time
	// Expired says whether the link had expired as it was read, by the
	// database's clock, which its use is held to.
	Expired bool
	// Works says whether a request made with the link would be answered as it
	// was read: it had not expired, and its creator could make it still.
	Works bool
	// CreatedBy is the user who made the link, and CreatorName their display
	// name, as it is now.
	CreatedBy   ids.UUID
	CreatorName string
	CreatedAt   time.Time
}

// Created is a link that was just made, with the URL that opens it, which
// only its creator then holds.
type Created struct {
	Link
	URL secret.Value
}

// Spec is the link that a user asks for.
type Spec struct {
	SnapshotID ids.UUID
	Name       string
	// Days is how many days of 24 hours the link lasts, from 1 to MaxDays,
	// rather than when it expires, so that the server's clock alone decides.
	Days int
	// Password is the link's password, or unset for a link without.
	Password secret.Value
}

// check returns spec as a link is made with it, its name without the white
// space around it, or input.FieldErrors if a field of it is not valid.
func check(spec Spec) (Spec, error) {
	var errs input.FieldErrors
	spec.Name = strings.TrimSpace(spec.Name)
	if msg := input.CheckName(spec.Name, MaxNameLength); msg != "" {
		errs = append(errs, input.FieldError{Field: "name", Message: msg})
	}
	if spec.Days < 1 || spec.Days > MaxDays {
		errs = append(errs, input.FieldError{Field: "expires_in_days",
			Message: fmt.Sprintf("is not from 1 to %d", MaxDays)})
	}
	if spec.Password.IsSet() {
		switch {
		case account.PasswordLength(spec.Password) < MinPasswordLength:
			errs = append(errs, input.FieldError{Field: "password",
				Message: fmt.Sprintf("has fewer than %d characters", MinPasswordLength)})
		case utf8.RuneCountInString(spec.Password.Reveal()) > MaxPasswordLength:
			errs = append(errs, input.FieldError{Field: "password",
				Message: fmt.Sprintf("has more than %d characters", MaxPasswordLength)})
		case account.CommonPassword(spec.Password):
			errs = append(errs, input.FieldError{Field: "password", Message: "is one of the most common passwords"})
		}
	}
	if len(errs) > 0 {
		return Spec{}, errs
	}
	return spec, nil
}

// Create makes a link to a snapshot of the project projectID with spec, for
// the user userID, who may make one (authz.ManagePlaytestLinks), asked for by
// client, and records that in the audit log. It returns input.FieldErrors if
// spec is not valid; the errors of project.Service.Get; ErrInsufficientRole
// (package authz) for a user whose role does not allow it;
// commands.ErrProjectArchived for an archived project, which is read-only,
// and whose links work still, but take no feedback; ErrNotFound for a
// snapshot that the project does not have; and a *snapshot.NotReadyError for
// one that is not ready, which has nothing to play.
func (s *Service) Create(ctx context.Context, userID, projectID ids.UUID, spec Spec, client audit.Client) (Created,
	error) {
	spec, err := check(spec)
	if err != nil {
		return Created{}, err
	}
	actor := commands.Actor{UserID: userID}
	ws, err := s.opts.Projects.ActorWorkspace(ctx, actor, projectID)
	if err != nil {
		return Created{}, err
	}
	// The user is authorised before the password is hashed, which takes a
	// slot of the hasher's and a good part of a second, outside a transaction.
	var hash pgtype.Text
	if spec.Password.IsSet() {
		if err := s.db.InTx(ctx, database.Scope{WorkspaceID: ws, UserID: userID}, func(tx pgx.Tx) error {
			_, err := s.creatable(ctx, tx, actor, ws, projectID, spec.SnapshotID)
			return err
		}); err != nil {
			return Created{}, err
		}
		encoded, err := s.opts.Hasher.Hash(ctx, spec.Password)
		if err != nil {
			return Created{}, fmt.Errorf("playtest: hash the password: %w", err)
		}
		hash = pgtype.Text{String: encoded, Valid: true}
	}
	value, tokenHash := account.NewSecret()
	id := ids.New()
	var out Created
	err = s.db.InTx(ctx, database.Scope{WorkspaceID: ws, UserID: userID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		// The membership is locked, so that its removal, which revokes the
		// links that the user made, waits for the link, or else is seen here
		// (package workspace). An instance admin who acts as owner may have
		// none.
		if _, err := q.LockMembershipOf(ctx, queries.LockMembershipOfParams{WorkspaceID: nullUUID(ws),
			UserID: nullUUID(userID)}); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("playtest: read the membership: %w", err)
		}
		version, err := s.creatable(ctx, tx, actor, ws, projectID, spec.SnapshotID)
		if err != nil {
			return err
		}
		created, err := q.InsertPlaytestLink(ctx, queries.InsertPlaytestLinkParams{ID: nullUUID(id),
			WorkspaceID: nullUUID(ws), ProjectID: nullUUID(projectID), SnapshotID: nullUUID(spec.SnapshotID),
			Name: spec.Name, TokenHash: tokenHash, PasswordHash: hash, Days: int32(spec.Days),
			CreatedBy: nullUUID(userID)})
		if err != nil {
			return fmt.Errorf("playtest: add the link: %w", err)
		}
		out = Created{Link: Link{ID: id, SnapshotID: spec.SnapshotID, Version: version, Name: spec.Name,
			HasPassword: hash.Valid, ExpiresAt: created.ExpiresAt.Time, Works: true, CreatedBy: userID,
			CreatorName: created.CreatorName, CreatedAt: created.CreatedAt.Time},
			URL: secret.New(account.LinkURL(s.opts.PublicURL, path, tokenOf(projectID, value)))}
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionPlaytestLinkCreate, WorkspaceID: ws,
			ActorUserID: userID, SubjectID: id, Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent,
			Metadata: map[string]any{"project_id": projectID.String(), "snapshot_id": spec.SnapshotID.String(),
				"expires_at": created.ExpiresAt.Time.UTC().Format(time.RFC3339Nano), "password": hash.Valid}})
	})
	if err != nil {
		return Created{}, err
	}
	return out, nil
}

// creatable returns the version of the snapshot snapshotID of the project
// projectID, once it has checked in tx, a transaction of the project's
// workspace ws, that the actor may make a link to it, or the error that
// Create refuses it with.
func (s *Service) creatable(ctx context.Context, tx pgx.Tx, actor commands.Actor, ws, projectID,
	snapshotID ids.UUID) (string, error) {
	p, err := s.opts.Projects.GetIn(ctx, tx, actor, ws, projectID)
	if err != nil {
		return "", err
	}
	if err := authz.Check(p.Role, authz.ManagePlaytestLinks); err != nil {
		return "", err
	}
	if p.ArchivedAt != nil {
		return "", commands.ErrProjectArchived
	}
	row, err := queries.New(tx).PlaytestSnapshot(ctx, queries.PlaytestSnapshotParams{WorkspaceID: nullUUID(ws),
		ProjectID: nullUUID(projectID), ID: nullUUID(snapshotID)})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return "", ErrNotFound
	case err != nil:
		return "", fmt.Errorf("playtest: read the snapshot: %w", err)
	case snapshot.Status(row.Status) != snapshot.Ready:
		return "", &snapshot.NotReadyError{Status: snapshot.Status(row.Status)}
	}
	return row.Version, nil
}

// List returns at most limit of the links of the project projectID that are
// not revoked, expired ones included, whoever made them, newest first: from
// the newest, if before is zero, or else those before the link before. Each
// says whether it works, by what open holds a request made with it to, so
// that the project's members see why a link that has not expired is refused.
// It returns the errors of project.Service.Get, and ErrInsufficientRole for a
// user whose role does not allow authz.ManagePlaytestLinks.
func (s *Service) List(ctx context.Context, userID, projectID, before ids.UUID, limit int) ([]Link, error) {
	var out []Link
	err := s.manage(ctx, userID, projectID, func(tx pgx.Tx, ws ids.UUID) error {
		rows, err := queries.New(tx).PlaytestLinks(ctx, queries.PlaytestLinksParams{WorkspaceID: nullUUID(ws),
			ProjectID: nullUUID(projectID), Before: nullUUID(before), MaxRows: int32(min(limit, 1<<20))})
		if err != nil {
			return fmt.Errorf("playtest: list the links: %w", err)
		}
		out = make([]Link, len(rows))
		// The user who asks may make a link, as manage has checked, and each
		// other creator is asked for once, however many links they made.
		may := map[ids.UUID]bool{userID: true}
		for i, r := range rows {
			creator := ids.UUID(r.CreatedBy.Bytes)
			works, known := may[creator]
			if !known && r.CreatorActive {
				_, err := s.creatorProject(ctx, tx, ws, projectID, creator)
				if err != nil && !errors.Is(err, ErrInvalidLink) {
					return err
				}
				works = err == nil
				may[creator] = works
			}
			out[i] = Link{ID: r.ID.Bytes, SnapshotID: r.SnapshotID.Bytes, Version: r.Version, Name: r.Name,
				HasPassword: r.HasPassword, ExpiresAt: r.ExpiresAt.Time, Expired: r.Expired, Works: works && !r.Expired,
				CreatedBy: creator, CreatorName: r.CreatorName, CreatedAt: r.CreatedAt.Time}
		}
		return nil
	})
	return out, err
}

// Revoke revokes the link linkID of the project projectID, whoever made it,
// after which every request made with it is refused, which the user userID
// asks for, as client, and records that in the audit log. It returns the
// errors that List returns, and ErrNotFound for a link that is not one of the
// project's, or that is revoked already. A link of an archived project is
// revoked as any other.
func (s *Service) Revoke(ctx context.Context, userID, projectID, linkID ids.UUID, client audit.Client) error {
	return s.manage(ctx, userID, projectID, func(tx pgx.Tx, ws ids.UUID) error {
		row, err := queries.New(tx).RevokePlaytestLink(ctx, queries.RevokePlaytestLinkParams{
			WorkspaceID: nullUUID(ws), ProjectID: nullUUID(projectID), ID: nullUUID(linkID)})
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("playtest: revoke the link: %w", err)
		}
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionPlaytestLinkRevoke, WorkspaceID: ws,
			ActorUserID: userID, SubjectID: linkID, Result: audit.ResultSuccess, IP: client.IP,
			UserAgent: client.UserAgent, Metadata: map[string]any{"user_id": ids.UUID(row.CreatedBy.Bytes).String(),
				"project_id": projectID.String(), "snapshot_id": ids.UUID(row.SnapshotID.Bytes).String()}})
	})
}

// manage runs fn in a transaction of the workspace of the project projectID,
// once it has checked there that the user userID may manage the project's
// links.
func (s *Service) manage(ctx context.Context, userID, projectID ids.UUID,
	fn func(tx pgx.Tx, ws ids.UUID) error) error {
	actor := commands.Actor{UserID: userID}
	ws, err := s.opts.Projects.ActorWorkspace(ctx, actor, projectID)
	if err != nil {
		return err
	}
	return s.db.InTx(ctx, database.Scope{WorkspaceID: ws, UserID: userID}, func(tx pgx.Tx) error {
		p, err := s.opts.Projects.GetIn(ctx, tx, actor, ws, projectID)
		if err != nil {
			return err
		}
		if err := authz.Check(p.Role, authz.ManagePlaytestLinks); err != nil {
			return err
		}
		return fn(tx, ws)
	})
}

// nullUUID returns u as a uuid column, or null if it is zero.
func nullUUID(u ids.UUID) pgtype.UUID {
	return pgtype.UUID{Bytes: u, Valid: u != ids.UUID{}}
}
