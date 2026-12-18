package workspace

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/authz"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/entitlements"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// The audit log's screen and export (PRD FR-TEN-08, plan note N138): a
// workspace's owners and admins list its entries of the audit log
// (FR-TEN-07), newest first, a page at a time, filtered by who acted, by the
// action, by the project, and by a range of times, and export what a filter
// keeps, which needs the audit_export feature of the workspace's plan too
// (FR-ENT-01). Each entry that the log holds as the first page is read is on
// exactly one page, as entries are added (FR-API-04 AC2): an entry made after
// a page was read is newer than every entry that the page holds, so it shows
// on no later page, which reads older ones. An entry has the time at which
// its change's transaction began, by the database's clock, so one whose
// change was still under way as a page was read, and is older than the
// page's last entry, shows on a later page, and one that is newer shows on
// none, as one made after the read: a list read again from the newest holds
// it.
//
// The export reads a page of entries at a time, each in a transaction of its
// own, and hands it to its writer before it reads the next, so that it holds
// one page in memory however many entries it writes (AC2), and holds no
// transaction, nor a connection of the pool, while the client reads what it
// wrote. Each page's transaction checks the user's account and role, and the
// plan's audit_export, again, so that an export stops once its user may no
// longer read the log, as once they are demoted, removed, their account is
// suspended or its deletion requested, or the workspace's deletion is
// requested, and once the workspace's plan no longer has the feature.

// auditExportPage is how many entries an export reads at a time, as the
// workspace's archive reads its audit log (package authoring).
const auditExportPage = 1000

// AuditFilter says which entries of a workspace's audit log a list or an
// export keeps. A field that is zero, or nil, keeps every entry.
type AuditFilter struct {
	// ActorID keeps the entries of what the account did, with a session or
	// with one of its API tokens.
	ActorID ids.UUID
	// Action keeps the entries of the action.
	Action audit.Action
	// ProjectID keeps the entries of the project, which each entry keeps
	// (audit.Record): those whose subject it is, as its creation, and those
	// whose metadata names it as their project_id, as a grant on it, the
	// creation or the revocation of a token narrowed to it, or a release of
	// it, but not a refused use of such a token, whose metadata names no
	// project.
	ProjectID ids.UUID
	// From keeps the entries made at it or later, and To those made before
	// it, whatever time it is, to the nanosecond, although the database
	// keeps an entry's time to the microsecond (boundOrNull): a To of the
	// zero time.Time keeps none.
	From, To *time.Time
}

// AuditKey is the place of an entry in the audit log's order, newest first:
// when it was made, and its ID among the entries made at the same time. The
// zero key is before the newest entry, where a list starts.
type AuditKey struct {
	At time.Time
	ID ids.UUID
	// Set says that the key is an entry's, whatever time and ID it holds, as
	// the zero time.Time of an entry that was written so, outside
	// audit.Record, rather than the zero key.
	Set bool
}

// AuditEntry is an entry of a workspace's audit log, as its screen and its
// export show it.
type AuditEntry struct {
	ID ids.UUID
	// At is when it was made, by the database's clock.
	At     time.Time
	Action audit.Action
	Result audit.Result
	// ActorUserID is the account that acted, or zero for an entry without an
	// actor, as one of a job's, and ActorName its display name as the account
	// has it now, or "" for none or an account that no longer exists.
	// ActorTokenID is the API token that the account acted with, or zero.
	ActorUserID  ids.UUID
	ActorName    string
	ActorTokenID ids.UUID
	// SubjectKind is the kind of what the entry is about, as the name of its
	// table, and SubjectID its ID, each zero for an entry without one.
	SubjectKind string
	SubjectID   ids.UUID
	// ProjectID is the project that the entry is of, which AuditFilter's
	// ProjectID keeps, or zero for none.
	ProjectID ids.UUID
	// IP is the address that the request came from, or zero if it is
	// unknown, and UserAgent and RequestID its User-Agent header and the ID
	// that the server gave it, each "" if it is unknown.
	IP                   netip.Addr
	UserAgent, RequestID string
	// Metadata are what else the entry says, as a JSON object, by its action
	// (package audit), which name people by ID alone.
	Metadata json.RawMessage
}

// Key returns the entry's place in the audit log's order, which the next
// page of a list starts after.
func (e AuditEntry) Key() AuditKey {
	return AuditKey{At: e.At, ID: e.ID, Set: true}
}

// AuditLog returns at most limit of the entries of the audit log of the
// workspace id that f keeps, newest first: from the newest if after is not
// set, or else those after the entry whose key after is, for the user userID
// (PRD FR-TEN-08 AC1). It returns ErrNotFound if the workspace does not exist
// or the user's role in it is none, ErrTwoFactorRequired if its requirement
// of two-factor authentication holds the user back, and ErrInsufficientRole
// unless the role is owner or admin (§5.6).
func (s *Service) AuditLog(ctx context.Context, userID, id ids.UUID, f AuditFilter, after AuditKey,
	limit int) ([]AuditEntry, error) {
	var out []AuditEntry
	err := s.db.InTx(ctx, database.Scope{WorkspaceID: id, UserID: userID}, func(tx pgx.Tx) error {
		if err := s.checkAuditLog(ctx, tx, userID, id); err != nil {
			return err
		}
		var err error
		out, err = readAuditLog(ctx, tx, id, f, after, limit)
		return err
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// AuditExport is an export of the entries of a workspace's audit log that a
// filter keeps, which ExportAuditLog allowed, and which Each reads.
type AuditExport struct {
	s          *Service
	userID, id ids.UUID
	filter     AuditFilter
	pageSize   int
	// Slug is the workspace's slug, as the export began, which names its file.
	Slug string
}

// ExportAuditLog returns the export of the entries of the audit log of the
// workspace id that f keeps, for the user userID, once it has checked that
// the user may read the log, as AuditLog checks it, with the same errors, and
// that the workspace's plan has the audit_export feature, or returns an
// *entitlements.FeatureError (PRD FR-TEN-08, FR-ENT-01). It reads no entry:
// Each does.
func (s *Service) ExportAuditLog(ctx context.Context, userID, id ids.UUID, f AuditFilter) (*AuditExport, error) {
	e := &AuditExport{s: s, userID: userID, id: id, filter: f, pageSize: s.auditPage}
	err := s.db.InTx(ctx, database.Scope{WorkspaceID: id, UserID: userID}, func(tx pgx.Tx) error {
		if err := s.checkAuditLog(ctx, tx, userID, id); err != nil {
			return err
		}
		if err := s.ent.Require(ctx, tx, id, entitlements.AuditExport); err != nil {
			return err
		}
		w, err := queries.New(tx).Workspace(ctx, nullUUID(id))
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		} else if err != nil {
			return fmt.Errorf("workspace: read the workspace: %w", err)
		}
		e.Slug = w.Slug
		return nil
	})
	if err != nil {
		return nil, err
	}
	return e, nil
}

// Each reads the export's entries, newest first, a page at a time, each in a
// transaction of its own that checks the user's account and role, and the
// plan's audit_export, again, and hands each page to write before it reads
// the next (PRD FR-TEN-08 AC2). It returns the error of the first page that
// it cannot read, as ExportAuditLog would, or ErrNotFound once the user's
// account is no longer active, as the request that began the export would be
// refused then, or the error that write returns, and reads no more then.
func (e *AuditExport) Each(ctx context.Context, write func([]AuditEntry) error) error {
	var after AuditKey
	for {
		var page []AuditEntry
		err := e.s.db.InTx(ctx, database.Scope{WorkspaceID: e.id, UserID: e.userID}, func(tx pgx.Tx) error {
			// The request's authentication read the account once, as it
			// began; a suspension, or a deletion requested, since then keeps
			// the membership, which the role reads, as it was.
			if _, err := queries.New(tx).InstanceAdmin(ctx, nullUUID(e.userID)); errors.Is(err, pgx.ErrNoRows) {
				return ErrNotFound
			} else if err != nil {
				return fmt.Errorf("workspace: read the account: %w", err)
			}
			if err := e.s.checkAuditLog(ctx, tx, e.userID, e.id); err != nil {
				return err
			}
			if err := e.s.ent.Require(ctx, tx, e.id, entitlements.AuditExport); err != nil {
				return err
			}
			var err error
			page, err = readAuditLog(ctx, tx, e.id, e.filter, after, e.pageSize)
			return err
		})
		if err != nil {
			return err
		}
		if len(page) > 0 {
			if err := write(page); err != nil {
				return err
			}
		}
		if len(page) < e.pageSize {
			return nil
		}
		after = page[len(page)-1].Key()
	}
}

// checkAuditLog returns nil if the role that the user userID acts with in
// the workspace id, whose transaction tx is, allows reading its audit log, or
// the error that refuses it.
func (s *Service) checkAuditLog(ctx context.Context, tx pgx.Tx, userID, id ids.UUID) error {
	r, err := s.Role(ctx, tx, userID, id)
	if err != nil {
		return err
	}
	return authz.Check(r, authz.ViewAuditLog)
}

// readAuditLog returns at most limit of the entries of the audit log of the
// workspace id, whose transaction tx is, that f keeps, newest first, after
// the entry whose key after is, or from the newest if after is not set.
func readAuditLog(ctx context.Context, tx pgx.Tx, id ids.UUID, f AuditFilter, after AuditKey,
	limit int) ([]AuditEntry, error) {
	// A filter that is not set must drop out of the plan, rather than be
	// read as a condition of every row, so that the filters that are set
	// read their indexes (migration 00050): the generic plan that a prepared
	// statement switches to after a few runs would plan for any filter alike.
	if _, err := tx.Exec(ctx, "SET LOCAL plan_cache_mode = force_custom_plan"); err != nil {
		return nil, fmt.Errorf("workspace: plan the audit log's read: %w", err)
	}
	p := queries.WorkspaceAuditLogParams{WorkspaceID: nullUUID(id), ActorID: nullUUID(f.ActorID),
		ProjectID: nullUUID(f.ProjectID), FromAt: boundOrNull(f.From), ToAt: boundOrNull(f.To),
		AfterAt: pgtype.Timestamptz{Time: after.At, Valid: after.Set},
		AfterID: pgtype.UUID{Bytes: after.ID, Valid: true},
		MaxRows: int32(min(limit, 1<<20))}
	if f.Action != "" {
		p.Action = pgtype.Text{String: string(f.Action), Valid: true}
	}
	rows, err := queries.New(tx).WorkspaceAuditLog(ctx, p)
	if err != nil {
		return nil, fmt.Errorf("workspace: read the audit log: %w", err)
	}
	out := make([]AuditEntry, len(rows))
	for i, row := range rows {
		e := AuditEntry{ID: row.ID.Bytes, At: row.CreatedAt.Time.UTC(), Action: audit.Action(row.Action),
			Result: audit.Result(row.Result), ActorUserID: row.ActorUserID.Bytes, ActorName: row.ActorName.String,
			ActorTokenID: row.ActorTokenID.Bytes, ProjectID: row.ProjectID.Bytes, UserAgent: row.UserAgent.String,
			RequestID: row.RequestID.String, Metadata: json.RawMessage(row.Metadata)}
		if row.SubjectID.Valid {
			e.SubjectKind, e.SubjectID = row.SubjectKind.String, row.SubjectID.Bytes
		}
		if row.Ip != nil {
			e.IP = *row.Ip
		}
		out[i] = e
	}
	return out, nil
}

// boundOrNull returns *t, a bound of a range of times, From or To, as a
// column of the timestamptz type, whatever time it is, or null if t is nil.
// A time between two microseconds is the later of them, rather than the
// earlier, to which the driver would cut it: the database keeps an entry's
// time to the microsecond, so an entry made at or after t is one made at or
// after the later microsecond, and one made before t one made before it, and
// each bound keeps what it says to the nanosecond.
func boundOrNull(t *time.Time) pgtype.Timestamptz {
	if t == nil {
		return pgtype.Timestamptz{}
	}
	v := t.Truncate(time.Microsecond)
	if v.Before(*t) {
		v = v.Add(time.Microsecond)
	}
	return pgtype.Timestamptz{Time: v, Valid: true}
}
