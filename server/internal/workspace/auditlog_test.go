package workspace

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/text/language"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/entitlements"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/role"
	"github.com/CyberCute-Studio/storycreep/server/internal/usage"
)

// auditFixture is a workspace whose owner, admin, and editor are accounts of
// their own, and whose audit log holds only what the test adds to it, with a
// connection to the database as the superuser.
type auditFixture struct {
	s                        *Service
	db                       *pgx.Conn
	ws                       ids.UUID
	owner, adminUser, editor ids.UUID
}

// newAuditFixture returns a fixture of the Service s on the database d,
// whose workspace's log it empties of what creating the workspace and its
// members recorded.
func newAuditFixture(t *testing.T, s *Service, d *dbtest.Database) *auditFixture {
	t.Helper()
	ctx := context.Background()
	f := &auditFixture{s: s, db: d.Admin(t), owner: addUser(t, d, "Owner"), adminUser: addUser(t, d, "Admin"),
		editor: addUser(t, d, "Editor")}
	w, err := s.Create(ctx, f.owner, Settings{Name: "Harbour"}, audit.Client{})
	if err != nil {
		t.Fatal(err)
	}
	f.ws = w.ID
	for user, r := range map[ids.UUID]role.Role{f.adminUser: role.Admin, f.editor: role.Editor} {
		if _, err := s.Grant(ctx, f.ws, user, r); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := f.db.Exec(ctx, "DELETE FROM audit_entry WHERE workspace_id = $1", f.ws); err != nil {
		t.Fatal(err)
	}
	return f
}

// entry is an entry that a test adds to a workspace's log.
type entry struct {
	at      time.Time
	actor   ids.UUID
	action  audit.Action
	kind    string
	subject ids.UUID
	// project is the project that the entry is of, which audit.Record would
	// derive from its subject or its metadata: its subject, if left out of an
	// entry about a project.
	project  ids.UUID
	metadata string
}

// add adds e to the log of the workspace ws, as the superuser, and returns
// its ID.
func (f *auditFixture) add(t *testing.T, ws ids.UUID, e entry) ids.UUID {
	t.Helper()
	id := ids.New()
	var kind, metadata any
	if e.kind != "" {
		kind = e.kind
	}
	metadata = "{}"
	if e.metadata != "" {
		metadata = e.metadata
	}
	if e.project == (ids.UUID{}) && e.kind == ids.Project.String() {
		e.project = e.subject
	}
	if _, err := f.db.Exec(context.Background(), `INSERT INTO audit_entry (id, workspace_id, actor_user_id,
		action, subject_kind, subject_id, project_id, result, ip, user_agent, request_id, metadata, created_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, 'success', '192.0.2.7', 'Probe/1.0', 'req-1', $8, $9)`,
		id, ws, nullUUID(e.actor), string(e.action), kind, nullUUID(e.subject), nullUUID(e.project), metadata,
		e.at); err != nil {
		t.Fatal(err)
	}
	return id
}

// idsOf returns the IDs of the entries.
func idsOf(entries []AuditEntry) []ids.UUID {
	out := make([]ids.UUID, len(entries))
	for i, e := range entries {
		out[i] = e.ID
	}
	return out
}

// TestAuditLogFilters checks the audit log's list (PRD FR-TEN-08 AC1): that
// it holds the workspace's entries alone, newest first, and by ID among
// those made at once; that each filter, by actor, by action, by project, and
// by a range of times, and the filters together, keep exactly the entries
// that they say; that every page of a list, read a few entries at a time, holds
// the entries that a list of them all holds, in its order, once, while an
// entry made between two pages shows on none of the later ones; and that an
// entry names its actor's display name and its project.
//
// Verifies: FR-TEN-08/AC1
func TestAuditLogFilters(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, d := newService(t, role.Policy{})
	f := newAuditFixture(t, s, d)
	other := newAuditFixture(t, s, d)
	t0 := time.Date(2026, 3, 1, 9, 0, 0, 0, time.UTC)
	at := func(minutes int) time.Time { return t0.Add(time.Duration(minutes) * time.Minute) }
	// when returns the time of at(minutes), as a filter of times holds it,
	// and nano the time a nanosecond after it, which the database cannot
	// hold.
	when := func(minutes int) *time.Time { v := at(minutes); return &v }
	nano := func(minutes int) *time.Time { v := at(minutes).Add(time.Nanosecond); return &v }
	zero := &time.Time{}
	p1, p2, ghost := ids.New(), ids.New(), ids.New()
	add := func(e entry) ids.UUID { return f.add(t, f.ws, e) }
	e1 := add(entry{at: at(0), actor: f.owner, action: audit.ActionProjectCreate, kind: "project", subject: p1})
	e2 := add(entry{at: at(1), actor: f.adminUser, action: audit.ActionProjectGrantCreate, kind: "membership",
		subject: ids.New(), project: p1, metadata: `{"project_id": "` + p1.String() + `", "role": "viewer"}`})
	e3 := add(entry{at: at(2), actor: f.owner, action: audit.ActionSnapshotPublish, kind: "snapshot",
		subject: ids.New(), project: p1,
		metadata: `{"project_id": "` + ids.Encode(ids.Project, p1) + `", "version": "1.0.0"}`})
	e4 := add(entry{at: at(3), actor: f.adminUser, action: audit.ActionProjectCreate, kind: "project", subject: p2})
	e5 := add(entry{at: at(4), actor: ghost, action: audit.ActionProjectDelete, kind: "project", subject: p2})
	e6 := add(entry{at: at(5), action: audit.ActionProjectPurge, kind: "project", subject: p2})
	e7 := add(entry{at: at(6), actor: f.editor, action: audit.ActionTokenCreate, kind: "api_token",
		subject: ids.New(), project: p2,
		metadata: `{"user_id": "` + f.editor.String() + `", "project_id": "` + p2.String() + `"}`})
	e8 := add(entry{at: at(7), actor: f.adminUser, action: audit.ActionInviteCreate, kind: "invite",
		subject: ids.New()})
	e9 := add(entry{at: at(7), actor: f.adminUser, action: audit.ActionInviteCreate, kind: "invite",
		subject: ids.New()})
	// Another workspace's entry of the same project and actor is in no list
	// of this workspace's.
	other.add(t, other.ws, entry{at: at(3), actor: f.owner, action: audit.ActionProjectCreate, kind: "project",
		subject: p1})
	// e8 and e9 were made at once, so the greater ID comes first.
	tied := []ids.UUID{e9, e8}
	if e8.String() > e9.String() {
		tied = []ids.UUID{e8, e9}
	}
	all := append(slices.Clone(tied), e7, e6, e5, e4, e3, e2, e1)

	read := func(as ids.UUID, filter AuditFilter, limit int) []ids.UUID {
		t.Helper()
		var out []ids.UUID
		var after AuditKey
		for range 100 {
			page, err := s.AuditLog(ctx, as, f.ws, filter, after, limit)
			if err != nil {
				t.Fatalf("AuditLog(%+v) = %v", filter, err)
			}
			out = append(out, idsOf(page)...)
			if len(page) < limit {
				return out
			}
			after = page[len(page)-1].Key()
		}
		t.Fatalf("AuditLog(%+v) read more than 100 pages", filter)
		return nil
	}
	for _, tt := range []struct {
		name   string
		filter AuditFilter
		want   []ids.UUID
	}{
		{"every entry", AuditFilter{}, all},
		{"an actor", AuditFilter{ActorID: f.adminUser}, append(slices.Clone(tied), e4, e2)},
		{"an account that no longer exists", AuditFilter{ActorID: ghost}, []ids.UUID{e5}},
		{"an action", AuditFilter{Action: audit.ActionProjectCreate}, []ids.UUID{e4, e1}},
		{"a project, whose subject it is or whose metadata names it", AuditFilter{ProjectID: p1},
			[]ids.UUID{e3, e2, e1}},
		{"another project", AuditFilter{ProjectID: p2}, []ids.UUID{e7, e6, e5, e4}},
		{"a range of times, from inclusive, to exclusive", AuditFilter{From: when(2), To: when(5)},
			[]ids.UUID{e5, e4, e3}},
		{"from alone", AuditFilter{From: when(6)}, append(slices.Clone(tied), e7)},
		{"to alone", AuditFilter{To: when(1)}, []ids.UUID{e1}},
		// A bound between two microseconds keeps what it says to the
		// nanosecond, as the driver, which keeps microseconds, would not.
		{"from a nanosecond after an entry", AuditFilter{From: nano(6)}, slices.Clone(tied)},
		{"to a nanosecond after an entry", AuditFilter{To: nano(1)}, []ids.UUID{e2, e1}},
		{"an actor in a range", AuditFilter{ActorID: f.owner, From: when(1)}, []ids.UUID{e3}},
		{"a project and an actor", AuditFilter{ProjectID: p1, ActorID: f.adminUser}, []ids.UUID{e2}},
		{"a project and an action", AuditFilter{ProjectID: p2, Action: audit.ActionProjectPurge}, []ids.UUID{e6}},
		{"a project that none names", AuditFilter{ProjectID: ids.New()}, nil},
		{"an empty range", AuditFilter{From: when(3), To: when(3)}, nil},
		// The zero time is a time as any other, the earliest that a request
		// writes, before which no entry was made.
		{"to at the zero time", AuditFilter{To: zero}, nil},
		{"from at the zero time", AuditFilter{From: zero}, all},
	} {
		for _, limit := range []int{1, 2, 50} {
			for _, as := range []ids.UUID{f.owner, f.adminUser} {
				if got := read(as, tt.filter, limit); !slices.Equal(got, tt.want) {
					t.Errorf("%s, %d a page: %v, want %v", tt.name, limit, got, tt.want)
				}
			}
		}
	}

	// What each entry says of itself.
	page, err := s.AuditLog(ctx, f.owner, f.ws, AuditFilter{}, AuditKey{}, 50)
	if err != nil {
		t.Fatal(err)
	}
	byID := map[ids.UUID]AuditEntry{}
	for _, e := range page {
		byID[e.ID] = e
	}
	for id, want := range map[ids.UUID]struct {
		actor   string
		project ids.UUID
	}{
		e1: {"Owner", p1}, e2: {"Admin", p1}, e3: {"Owner", p1}, e5: {"", p2}, e6: {"", p2}, e7: {"Editor", p2},
		e8: {"Admin", ids.UUID{}},
	} {
		if got := byID[id]; got.ActorName != want.actor || got.ProjectID != want.project {
			t.Errorf("entry %s: actor %q and project %s, want %q and %s", id, got.ActorName, got.ProjectID,
				want.actor, want.project)
		}
	}
	if e := byID[e2]; e.Action != audit.ActionProjectGrantCreate || e.Result != audit.ResultSuccess ||
		e.SubjectKind != "membership" || e.IP.String() != "192.0.2.7" || e.UserAgent != "Probe/1.0" ||
		e.RequestID != "req-1" || !e.At.Equal(at(1)) || e.At.Location() != time.UTC {
		t.Errorf("entry %s is %+v", e2, e)
	}
	if e := byID[e6]; e.ActorUserID != (ids.UUID{}) || e.ActorTokenID != (ids.UUID{}) {
		t.Errorf("an entry without an actor has %+v", e)
	}

	// An entry made between two pages: a newer one shows on no later page,
	// and an older one on the page where its time puts it.
	first, err := s.AuditLog(ctx, f.owner, f.ws, AuditFilter{}, AuditKey{}, 3)
	if err != nil {
		t.Fatal(err)
	}
	newer := add(entry{at: at(60), actor: f.owner, action: audit.ActionProjectCreate, kind: "project",
		subject: ids.New()})
	older := add(entry{at: at(-60), actor: f.owner, action: audit.ActionProjectCreate, kind: "project",
		subject: ids.New()})
	rest, err := s.AuditLog(ctx, f.owner, f.ws, AuditFilter{}, first[2].Key(), 50)
	if err != nil {
		t.Fatal(err)
	}
	got := append(idsOf(first), idsOf(rest)...)
	if want := append(slices.Clone(all), older); !slices.Equal(got, want) || slices.Contains(got, newer) {
		t.Errorf("pages read around new entries: %v, want %v", got, want)
	}
}

// TestAuditLogAccess checks who reads a workspace's audit log (§5.6, "View
// audit log"): its owners and admins, but no editor, nor anyone whose role
// in it is none, as a guest's, who are told that it does not exist, nor a
// member whom the workspace's requirement of two-factor authentication
// holds back; and that the export, which needs the same, is refused alike.
func TestAuditLogAccess(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, d := newService(t, role.Policy{})
	f := newAuditFixture(t, s, d)
	guest, stranger := addUser(t, d, "Guest"), addUser(t, d, "Stranger")
	if _, err := s.Grant(ctx, f.ws, guest, role.Guest); err != nil {
		t.Fatal(err)
	}
	for name, tt := range map[string]struct {
		user ids.UUID
		want error
	}{
		"the owner":    {f.owner, nil},
		"an admin":     {f.adminUser, nil},
		"an editor":    {f.editor, ErrInsufficientRole},
		"a guest":      {guest, ErrNotFound},
		"a non-member": {stranger, ErrNotFound},
	} {
		if _, err := s.AuditLog(ctx, tt.user, f.ws, AuditFilter{}, AuditKey{}, 10); !errors.Is(err, tt.want) {
			t.Errorf("%s: AuditLog = %v, want %v", name, err, tt.want)
		}
		if _, err := s.ExportAuditLog(ctx, tt.user, f.ws, AuditFilter{}); !errors.Is(err, tt.want) {
			t.Errorf("%s: ExportAuditLog = %v, want %v", name, err, tt.want)
		}
	}
	if _, err := s.AuditLog(ctx, f.owner, ids.New(), AuditFilter{}, AuditKey{}, 10); !errors.Is(err, ErrNotFound) {
		t.Errorf("a workspace that does not exist: %v, want ErrNotFound", err)
	}
	if _, err := f.db.Exec(ctx, `UPDATE workspace SET settings = settings || '{"two_factor_required": true}'
		WHERE id = $1`, f.ws); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AuditLog(ctx, f.adminUser, f.ws, AuditFilter{}, AuditKey{}, 10); !errors.Is(err,
		ErrTwoFactorRequired) {
		t.Errorf("an admin without two-factor authentication: %v, want ErrTwoFactorRequired", err)
	}
}

// TestAuditExportStreams checks that an export reads the audit log a page at
// a time and hands each page to its writer before it reads the next (PRD
// FR-TEN-08 AC2): with pages of 3, an entry added as the first page is
// written, older than every other, which no read of the whole range before
// the writing began could have held, is in the last page, and no page holds
// more than 3; that the export holds exactly the entries that the list
// holds, in its order, with the list's filters; that a user demoted part of
// the way is refused the next page, which ends the export, and so is one
// whose account is suspended part of the way; and that a failing writer ends
// it at once.
//
// Verifies: FR-TEN-08/AC2
func TestAuditExportStreams(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, d := newService(t, role.Policy{})
	s.auditPage = 3
	f := newAuditFixture(t, s, d)
	t0 := time.Date(2026, 3, 1, 9, 0, 0, 0, time.UTC)
	var want []ids.UUID
	for i := range 10 {
		actor := f.owner
		if i%2 == 1 {
			actor = f.adminUser
		}
		want = append([]ids.UUID{f.add(t, f.ws, entry{at: t0.Add(time.Duration(i) * time.Minute), actor: actor,
			action: audit.ActionProjectCreate, kind: "project", subject: ids.New()})}, want...)
	}
	e, err := s.ExportAuditLog(ctx, f.adminUser, f.ws, AuditFilter{})
	if err != nil {
		t.Fatal(err)
	}
	if e.Slug != "harbour" {
		t.Errorf("the export's slug is %q, want harbour", e.Slug)
	}
	var pages [][]ids.UUID
	var late ids.UUID
	err = e.Each(ctx, func(page []AuditEntry) error {
		if len(page) > 3 {
			t.Errorf("a page of %d entries, want at most 3", len(page))
		}
		pages = append(pages, idsOf(page))
		if len(pages) == 1 {
			late = f.add(t, f.ws, entry{at: t0.Add(-time.Hour), actor: f.owner, action: audit.ActionProjectDelete,
				kind: "project", subject: ids.New()})
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if got, all := slices.Concat(pages...), append(slices.Clone(want), late); !slices.Equal(got, all) ||
		len(pages) != 4 {
		t.Errorf("the export wrote %v in %d pages, want %v in 4", got, len(pages), all)
	}

	// The list's filters, and its order.
	owners := []ids.UUID{}
	for i, id := range want {
		if i%2 == 1 {
			owners = append(owners, id)
		}
	}
	owners = append(owners, late)
	e, err = s.ExportAuditLog(ctx, f.owner, f.ws, AuditFilter{ActorID: f.owner})
	if err != nil {
		t.Fatal(err)
	}
	var got []ids.UUID
	if err := e.Each(ctx, func(page []AuditEntry) error {
		got = append(got, idsOf(page)...)
		return nil
	}); err != nil || !slices.Equal(got, owners) {
		t.Errorf("the owner's entries: %v, %v; want %v", got, err, owners)
	}

	// Demoted part of the way: the next page is refused.
	e, err = s.ExportAuditLog(ctx, f.adminUser, f.ws, AuditFilter{})
	if err != nil {
		t.Fatal(err)
	}
	written := 0
	err = e.Each(ctx, func([]AuditEntry) error {
		written++
		if written == 2 {
			if _, err := f.db.Exec(ctx, "UPDATE membership SET role = 'editor' WHERE workspace_id = $1 AND "+
				"user_id = $2", f.ws, f.adminUser); err != nil {
				t.Fatal(err)
			}
		}
		return nil
	})
	if !errors.Is(err, ErrInsufficientRole) || written != 2 {
		t.Errorf("an export whose user was demoted after 2 pages: %v after %d pages, want ErrInsufficientRole "+
			"after 2", err, written)
	}

	// A writer that fails ends the export.
	e, err = s.ExportAuditLog(ctx, f.owner, f.ws, AuditFilter{})
	if err != nil {
		t.Fatal(err)
	}
	gone := errors.New("the client went away")
	calls := 0
	if err := e.Each(ctx, func([]AuditEntry) error {
		calls++
		return gone
	}); !errors.Is(err, gone) || calls != 1 {
		t.Errorf("a failing writer: %v after %d calls, want its error after 1", err, calls)
	}

	// Suspended part of the way, which keeps the membership as it was: the
	// next page is refused.
	e, err = s.ExportAuditLog(ctx, f.owner, f.ws, AuditFilter{})
	if err != nil {
		t.Fatal(err)
	}
	written = 0
	err = e.Each(ctx, func([]AuditEntry) error {
		written++
		if written == 2 {
			if _, err := f.db.Exec(ctx, `UPDATE "user" SET status = 'suspended', suspended_at = now()
				WHERE id = $1`, f.owner); err != nil {
				t.Fatal(err)
			}
		}
		return nil
	})
	if !errors.Is(err, ErrNotFound) || written != 2 {
		t.Errorf("an export whose user's account was suspended after 2 pages: %v after %d pages, want "+
			"ErrNotFound after 2", err, written)
	}
}

// TestAuditExportNeedsFeature checks that the export needs the audit_export
// feature of the workspace's plan while entitlements are enforced, as in
// hosted mode (PRD FR-ENT-01, FR-TEN-08), with a link to the plans where the
// instance offers them, before each of its pages too, so that an export whose
// workspace's plan loses the feature part of the way ends, and that the list
// needs none.
func TestAuditExportNeedsFeature(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.New(t)
	const pricing = "https://storycreep.example.com/pricing"
	s := New(d.Open(t), Options{PlanKey: entitlements.Free, DefaultLocale: language.English,
		Entitlements: entitlements.New(entitlements.Options{Enforce: true, UpgradeURL: pricing,
			Meter: usage.Meter{}})})
	owner := addUser(t, d, "Owner")
	w, err := s.Create(ctx, owner, Settings{Name: "Harbour"}, audit.Client{})
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.ExportAuditLog(ctx, owner, w.ID, AuditFilter{})
	var feature *entitlements.FeatureError
	if !errors.As(err, &feature) || feature.Feature != entitlements.AuditExport || feature.UpgradeURL != pricing {
		t.Errorf("an export of a free workspace: %v, want the feature audit_export with the link %s", err, pricing)
	}
	if _, err := s.AuditLog(ctx, owner, w.ID, AuditFilter{}, AuditKey{}, 10); err != nil {
		t.Errorf("the list of a free workspace: %v", err)
	}
	// Every plan that the plan file gives the feature allows it.
	for _, p := range entitlements.Default().Plans() {
		if !p.Has(entitlements.AuditExport) {
			continue
		}
		if _, err := d.Admin(t).Exec(ctx, "UPDATE workspace SET plan_key = $1 WHERE id = $2", p.Key,
			w.ID); err != nil {
			t.Fatal(err)
		}
		if _, err := s.ExportAuditLog(ctx, owner, w.ID, AuditFilter{}); err != nil {
			t.Errorf("an export of a workspace of the plan %s: %v", p.Key, err)
		}
	}

	// A plan that loses the feature part of the way: the next page is
	// refused.
	s.auditPage = 1
	e, err := s.ExportAuditLog(ctx, owner, w.ID, AuditFilter{})
	if err != nil {
		t.Fatal(err)
	}
	written := 0
	err = e.Each(ctx, func([]AuditEntry) error {
		written++
		if _, err := d.Admin(t).Exec(ctx, "UPDATE workspace SET plan_key = $1 WHERE id = $2",
			string(entitlements.Free), w.ID); err != nil {
			t.Fatal(err)
		}
		return nil
	})
	feature = nil
	if !errors.As(err, &feature) || feature.Feature != entitlements.AuditExport || written != 1 {
		t.Errorf("an export whose workspace's plan lost the feature after a page: %v after %d pages, want the "+
			"feature audit_export after 1", err, written)
	}
}

// TestAuditLogZeroTime checks that entries made at the zero time.Time, which
// only rows written outside audit.Record hold, page as any other: the list,
// read an entry at a time from each one's key, and the export, a page of one
// at a time, hold each once, in order, and end, rather than start again from
// the newest.
func TestAuditLogZeroTime(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, d := newService(t, role.Policy{})
	s.auditPage = 1
	f := newAuditFixture(t, s, d)
	add := func(at time.Time) ids.UUID {
		return f.add(t, f.ws, entry{at: at, actor: f.owner, action: audit.ActionProjectCreate, kind: "project",
			subject: ids.New()})
	}
	newest := add(time.Date(2026, 3, 1, 9, 0, 0, 0, time.UTC))
	older, oldest := add(time.Time{}), add(time.Time{})
	if older.String() < oldest.String() {
		older, oldest = oldest, older
	}
	want := []ids.UUID{newest, older, oldest}

	var listed []ids.UUID
	var after AuditKey
	for range 2 * len(want) {
		page, err := s.AuditLog(ctx, f.owner, f.ws, AuditFilter{}, after, 1)
		if err != nil {
			t.Fatal(err)
		}
		if len(page) == 0 {
			break
		}
		listed = append(listed, page[0].ID)
		after = page[0].Key()
	}
	if !slices.Equal(listed, want) {
		t.Errorf("the list, an entry at a time: %v, want %v", listed, want)
	}

	e, err := s.ExportAuditLog(ctx, f.owner, f.ws, AuditFilter{})
	if err != nil {
		t.Fatal(err)
	}
	var exported []ids.UUID
	errLoop := errors.New("the export reads on")
	err = e.Each(ctx, func(page []AuditEntry) error {
		exported = append(exported, idsOf(page)...)
		if len(exported) > len(want) {
			return errLoop
		}
		return nil
	})
	if err != nil || !slices.Equal(exported, want) {
		t.Errorf("the export, a page of one at a time: %v, %v, want %v", exported, err, want)
	}
}
