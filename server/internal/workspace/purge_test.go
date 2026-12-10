package workspace

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/text/language"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/entitlements"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/jobs"
	"github.com/CyberCute-Studio/storycreep/server/internal/role"
	"github.com/CyberCute-Studio/storycreep/server/internal/usage"
)

// fakePurge records what Purge asks of the store and of the maintenance path,
// in order, and answers as its fields say.
type fakePurge struct {
	mu    sync.Mutex
	calls []string
	// pending is the workspace whose blobs a call leaves, as when the run has
	// no time left; failing the one whose blobs the store fails to delete;
	// refused the one whose store is not the database's; failingAfter the one
	// whose blobs the store fails to delete once its rows are deleted; and
	// gone the one that another run deleted.
	pending, failing, refused, failingAfter, gone ids.UUID
	// blobs counts the calls for each workspace's blobs.
	blobs map[ids.UUID]int
}

func (f *fakePurge) DeleteWorkspaceBlobs(_ context.Context, id ids.UUID, more func() bool) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, "blobs "+id.String())
	if f.blobs == nil {
		f.blobs = map[ids.UUID]int{}
	}
	f.blobs[id]++
	switch {
	case id == f.failing, id == f.failingAfter && f.blobs[id] > 1:
		return false, errors.New("the store failed")
	case id == f.refused:
		return false, jobs.Cancel(errors.New("the store is another database's"))
	case id == f.pending:
		return false, nil
	}
	return more(), nil
}

func (f *fakePurge) RemoveWorkspaceDirectories(_ context.Context, id ids.UUID) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, "dirs "+id.String())
}

func (f *fakePurge) PurgeWorkspace(_ context.Context, id ids.UUID) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, "rows "+id.String())
	return id != f.gone, nil
}

// dueWorkspaces adds n workspaces whose deletion is pending and whose grace
// period has passed, the first longest ago, and one whose grace period has
// not, and returns those whose grace period has passed, in that order.
func dueWorkspaces(t *testing.T, d *dbtest.Database, n int) []ids.UUID {
	t.Helper()
	var due []ids.UUID
	for i := range n + 1 {
		passed := fmt.Sprintf("now() - interval '1 hour' + interval '%d minutes'", i)
		if i == n {
			passed = "now() + interval '1 hour'"
		}
		id := pendingWorkspace(t, d, passed)
		if i < n {
			due = append(due, id)
		}
	}
	return due
}

// pendingWorkspace adds a workspace whose deletion is pending, whose grace
// period ends at the SQL expression end, and returns its ID.
func pendingWorkspace(t *testing.T, d *dbtest.Database, end string) ids.UUID {
	t.Helper()
	id := ids.New()
	if _, err := d.Admin(t).Exec(context.Background(), "INSERT INTO workspace (id, name, slug, plan_key, "+
		"status, deleted_at, hard_delete_after) VALUES ($1, 'Gone', $2, 'unlimited', 'pending_deletion', now(), "+
		end+")", id, "gone-"+id.String()[24:]); err != nil {
		t.Fatal(err)
	}
	return id
}

// TestPurgeOrder checks that the hard-deletion job deletes the workspaces
// whose grace period has passed, those that have waited longest first, and
// none other: of each, its blobs first, its rows only once none of its blobs
// is left, and then the blobs that a job may have stored meanwhile; that it
// stops at a workspace whose blobs it has no time to delete, before its rows,
// and at one whose store is not the database's, but goes on past one whose
// blobs it fails to delete, returning the error; that it counts a workspace
// whose rows it deleted though the blobs after fail; and that it counts no
// workspace that another run deleted.
func TestPurgeOrder(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	_, d := newService(t, role.Policy{})
	due := dueWorkspaces(t, d, 3)
	a, b, c := due[0].String(), due[1].String(), due[2].String()
	all := []string{"blobs " + a, "rows " + a, "blobs " + a, "blobs " + b, "rows " + b, "blobs " + b, "blobs " + c,
		"rows " + c, "blobs " + c}

	f := &fakePurge{pending: due[1]}
	if n, err := Purge(ctx, d.Open(t), f, f); err != nil || n != 1 {
		t.Errorf("Purge = %d, %v, want 1", n, err)
	}
	if want := []string{"blobs " + a, "rows " + a, "blobs " + a, "blobs " + b}; !slices.Equal(f.calls, want) {
		t.Errorf("a run that has no time for b's blobs: %v, want %v", f.calls, want)
	}

	f = &fakePurge{failing: due[1]}
	if n, err := Purge(ctx, d.Open(t), f, f); err == nil || n != 2 {
		t.Errorf("Purge = %d, %v, want 2 and the store's error", n, err)
	}
	if want := slices.Delete(slices.Clone(all), 4, 6); !slices.Equal(f.calls, want) {
		t.Errorf("a run whose store fails for b: %v, want %v", f.calls, want)
	}

	f = &fakePurge{refused: due[1]}
	if n, err := Purge(ctx, d.Open(t), f, f); !jobs.Cancels(err) || n != 1 {
		t.Errorf("Purge = %d, %v, want 1 and the store's refusal", n, err)
	}
	if want := all[:4]; !slices.Equal(f.calls, want) {
		t.Errorf("a run whose store is not the database's: %v, want %v", f.calls, want)
	}

	f = &fakePurge{failingAfter: due[0]}
	if n, err := Purge(ctx, d.Open(t), f, f); err == nil || n != 3 {
		t.Errorf("Purge = %d, %v, want 3 and the store's error", n, err)
	}
	if !slices.Equal(f.calls, all) {
		t.Errorf("a run whose store fails for a once its rows are deleted: %v, want %v", f.calls, all)
	}

	f = &fakePurge{gone: due[0]}
	if n, err := Purge(ctx, d.Open(t), f, f); err != nil || n != 2 {
		t.Errorf("Purge = %d, %v, want 2", n, err)
	}
	if want := slices.Delete(slices.Clone(all), 2, 3); !slices.Equal(f.calls, want) {
		t.Errorf("a run that another run beat to a: %v, want %v", f.calls, want)
	}
}

// TestPurgeSweepsDeletedWorkspaces checks that a run of the hard-deletion job
// first deletes the blobs that are left of the workspaces whose rows a run
// deleted, as when its last pass over their blobs failed, and forgets each
// once none of its blobs is left, and its rows were deleted purgedKept ago,
// removing then its directories, but keeps one whose rows were deleted since,
// of which a job that was running then may yet store a blob, and so needs its
// directories, and one whose blobs it fails to delete, which the next run
// tries again; and that no run removes the directories of a workspace whose
// rows it deletes.
func TestPurgeSweepsDeletedWorkspaces(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	_, d := newService(t, role.Policy{})
	due := dueWorkspaces(t, d, 1)
	left, recent, failing := ids.New(), ids.New(), ids.New()
	if _, err := d.Admin(t).Exec(ctx, `INSERT INTO purged_workspace (id, purged_at) VALUES
		($1, now() - $4::interval), ($2, now() - $5::interval), ($3, now() - $6::interval)`, left, recent, failing,
		database.Interval(purgedKept+time.Hour), database.Interval(purgedKept-time.Minute),
		database.Interval(time.Minute)); err != nil {
		t.Fatal(err)
	}
	f := &fakePurge{failing: failing}
	if n, err := Purge(ctx, d.Open(t), f, f); err == nil || n != 1 {
		t.Errorf("Purge = %d, %v, want 1 and the store's error", n, err)
	}
	want := []string{"blobs " + left.String(), "dirs " + left.String(), "blobs " + recent.String(),
		"blobs " + failing.String(), "blobs " + due[0].String(), "rows " + due[0].String(), "blobs " + due[0].String()}
	if !slices.Equal(f.calls, want) {
		t.Errorf("the run: %v, want %v", f.calls, want)
	}
	for id, want := range map[ids.UUID]int{left: 0, recent: 1, failing: 1} {
		if n := count(t, d, "SELECT count(*) FROM purged_workspace WHERE id = $1", id); n != want {
			t.Errorf("%s is recorded %d times, want %d: the one whose blobs are all deleted, and whose rows were "+
				"deleted long enough ago, is forgotten, and the one whose rows were deleted since, and the one "+
				"whose blobs the store failed to delete, are kept", id, n, want)
		}
	}
}

// TestPurgeTakesNoCancelledWorkspace checks that the hard-deletion job and
// the cancellation of a deletion as its grace period ends never both take a
// workspace: a cancellation that holds the row as the job lists the workspace
// ends first, and the job then deletes none of its blobs, and a cancellation
// that began before the grace period passed, but reads the row after, finds
// none to cancel, as the job may have begun to delete the workspace's blobs.
func TestPurgeTakesNoCancelledWorkspace(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	_, d := newService(t, role.Policy{})
	admin := d.Admin(t)
	// The grace period ends a second from now, by the database's clock.
	var now, end time.Time
	if err := admin.QueryRow(ctx, "SELECT clock_timestamp(), clock_timestamp() + interval '1 second'").Scan(&now,
		&end); err != nil {
		t.Fatal(err)
	}
	ends := fmt.Sprintf("'%s'::timestamptz", end.UTC().Format(time.RFC3339Nano))
	cancelled, late := pendingWorkspace(t, d, ends), pendingWorkspace(t, d, ends)

	// The cancellation that holds the row, and the one that has only begun,
	// both before the grace period passes.
	holding, err := d.Admin(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = holding.Rollback(ctx) }()
	if _, err := queries.New(holding).LockDeletedWorkspace(ctx, nullUUID(cancelled)); err != nil {
		t.Fatalf("the cancellation before the grace period passed: %v", err)
	}
	begun, err := d.Admin(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = begun.Rollback(ctx) }()
	var began time.Time
	if err := begun.QueryRow(ctx, "SELECT now()").Scan(&began); err != nil {
		t.Fatal(err)
	}
	if !began.Before(end) {
		t.Fatalf("the cancellation began at %s, after the grace period ended at %s", began, end)
	}
	time.Sleep(end.Sub(now) + 200*time.Millisecond)

	f := &fakePurge{}
	done := make(chan error, 1)
	go func() {
		_, err := Purge(ctx, d.Open(t), f, f)
		done <- err
	}()
	// The job waits for the cancellation that holds the row.
	for waiting := 0; waiting == 0; {
		if err := admin.QueryRow(ctx, `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()
			AND wait_event_type = 'Lock' AND query LIKE '%TakeWorkspaceDeletion%'`).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		select {
		case err := <-done:
			t.Fatalf("Purge ended before the cancellation did: %v", err)
		case <-time.After(10 * time.Millisecond):
		}
	}
	if err := queries.New(holding).RestoreWorkspace(ctx, nullUUID(cancelled)); err != nil {
		t.Fatal(err)
	}
	if err := holding.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if slices.Contains(f.calls, "blobs "+cancelled.String()) {
		t.Errorf("the job deleted the blobs of the workspace whose deletion was cancelled: %v", f.calls)
	}
	if !slices.Contains(f.calls, "blobs "+late.String()) {
		t.Errorf("the job did not delete the blobs of the other workspace: %v", f.calls)
	}
	if _, err := queries.New(begun).LockDeletedWorkspace(ctx, nullUUID(late)); !errors.Is(err, pgx.ErrNoRows) {
		t.Errorf("a cancellation that began before the grace period passed, and reads the row after: %v, want "+
			"none", err)
	}
}

// TestDeletedForInstanceAdmin checks that an instance admin whom the policy
// lets act as the owner of every workspace finds every deletion that they
// may cancel, as they may delete any workspace, those of workspaces that they
// are not a member of among them, and, without that policy, only those of
// which they are an owner, as every user does; and that neither finds, nor
// cancels, the deletion of a workspace deleted with its only member's
// account, which the account's cancellation alone restores, nor of one that
// an instance admin suspended, which only the instance-admin area restores.
func TestDeletedForInstanceAdmin(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, d := newService(t, role.Policy{InstanceAdminAccess: true})
	owner, admin := addUser(t, d, "Jo"), addUser(t, d, "Sam")
	if _, err := d.Admin(t).Exec(ctx, `UPDATE "user" SET is_instance_admin = true WHERE id = $1`, admin); err != nil {
		t.Fatal(err)
	}
	theirs, err := s.Create(ctx, owner, Settings{Name: "Jo", Slug: "harbour"}, audit.Client{})
	if err != nil {
		t.Fatal(err)
	}
	own, err := s.Create(ctx, admin, Settings{Name: "Sam", Slug: "lighthouse"}, audit.Client{})
	if err != nil {
		t.Fatal(err)
	}
	withAccount, err := s.Create(ctx, owner, Settings{Name: "Jo's own", Slug: "jo-own"}, audit.Client{})
	if err != nil {
		t.Fatal(err)
	}
	// Jo's account's deletion deletes the workspace whose only member Jo is.
	if _, err := d.Admin(t).Exec(ctx, `UPDATE workspace SET status = 'pending_deletion', deleted_at = now(),
		hard_delete_after = now() + interval '30 days', deleted_with_account = $2 WHERE id = $1`,
		withAccount.ID, owner); err != nil {
		t.Fatal(err)
	}
	// Jo deletes a workspace that an instance admin suspended, which stays
	// suspended once restored, so that only the instance-admin area cancels
	// its deletion.
	suspended, err := s.Create(ctx, owner, Settings{Name: "Jo's shed", Slug: "jo-shed"}, audit.Client{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := d.Admin(t).Exec(ctx, `UPDATE workspace SET status = 'pending_deletion', deleted_at = now(),
		hard_delete_after = now() + interval '30 days', suspended_at = now() WHERE id = $1`,
		suspended.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Delete(ctx, admin, theirs.ID, theirs.Slug, audit.Client{}); err != nil {
		t.Fatalf("the instance admin deletes a workspace that they are not a member of: %v", err)
	}
	if _, err := s.Delete(ctx, admin, own.ID, own.Slug, audit.Client{}); err != nil {
		t.Fatal(err)
	}
	listed := func(s *Service, user ids.UUID) []ids.UUID {
		t.Helper()
		deleted, err := s.Deleted(ctx, user, ids.UUID{}, 10)
		if err != nil {
			t.Fatal(err)
		}
		var out []ids.UUID
		for _, x := range deleted {
			out = append(out, x.Workspace.ID)
		}
		return out
	}
	both := []ids.UUID{theirs.ID, own.ID}
	slices.SortFunc(both, func(x, y ids.UUID) int { return bytes.Compare(x[:], y[:]) })
	if got := listed(s, admin); !slices.Equal(got, both) {
		t.Errorf("the instance admin finds %v, want both deletions, %v", got, both)
	}
	if got := listed(s, owner); !slices.Equal(got, []ids.UUID{theirs.ID}) {
		t.Errorf("the owner finds %v, want their workspace's deletion alone", got)
	}
	without := New(d.Open(t), Options{PlanKey: "unlimited", DefaultLocale: language.English,
		Entitlements: entitlements.New(entitlements.Options{Meter: usage.Meter{}})})
	if got := listed(without, admin); !slices.Equal(got, []ids.UUID{own.ID}) {
		t.Errorf("without the policy, the instance admin finds %v, want their own workspace's deletion alone", got)
	}
	if _, _, err := s.Restore(ctx, admin, withAccount.ID, audit.Client{}); !errors.Is(err, ErrNotFound) {
		t.Errorf("the instance admin restores a workspace deleted with its only member's account: %v, want "+
			"ErrNotFound", err)
	}
	if n := count(t, d, `SELECT count(*) FROM workspace WHERE id = $1 AND status = 'pending_deletion'
		AND deleted_with_account = $2`, withAccount.ID, owner); n != 1 {
		t.Error("the refused restoration changed the workspace")
	}
	if _, _, err := s.Restore(ctx, admin, suspended.ID, audit.Client{}); !errors.Is(err, ErrNotFound) {
		t.Errorf("the instance admin restores a suspended workspace as its owner: %v, want ErrNotFound", err)
	}
	if n := count(t, d, `SELECT count(*) FROM workspace WHERE id = $1 AND status = 'pending_deletion'`,
		suspended.ID); n != 1 {
		t.Error("the refused restoration of the suspended workspace changed it")
	}
}
