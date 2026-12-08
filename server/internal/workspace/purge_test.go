package workspace

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/role"
)

// fakePurge records what Purge asks of the store and of the maintenance path,
// in order, and answers as its fields say.
type fakePurge struct {
	calls []string
	// pending is the workspace whose blobs a call leaves, as when the run has
	// no time left; failing the one whose blobs the store fails to delete;
	// and gone the one that another run deleted.
	pending, failing, gone ids.UUID
}

func (f *fakePurge) DeleteWorkspaceBlobs(_ context.Context, id ids.UUID, more func() bool) (bool, error) {
	f.calls = append(f.calls, "blobs "+id.String())
	switch id {
	case f.failing:
		return false, errors.New("the store failed")
	case f.pending:
		return false, nil
	}
	return more(), nil
}

func (f *fakePurge) PurgeWorkspace(_ context.Context, id ids.UUID) (bool, error) {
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
		id := ids.New()
		passed := fmt.Sprintf("now() - interval '1 hour' + interval '%d minutes'", i)
		if i == n {
			passed = "now() + interval '1 hour'"
		} else {
			due = append(due, id)
		}
		if _, err := d.Admin(t).Exec(context.Background(), "INSERT INTO workspace (id, name, slug, plan_key, "+
			"status, deleted_at, hard_delete_after) VALUES ($1, 'Gone', $2, 'unlimited', 'pending_deletion', now(), "+
			passed+")", id, "gone-"+id.String()[24:]); err != nil {
			t.Fatal(err)
		}
	}
	return due
}

// TestPurgeOrder checks that the hard-deletion job deletes the workspaces
// whose grace period has passed, those that have waited longest first, and
// none other: of each, its blobs first, its rows only once none of its blobs
// is left, and then the blobs that a job may have stored meanwhile; that it
// stops at a workspace whose blobs it cannot delete, or has no time to,
// before its rows; and that it counts no workspace that another run deleted.
func TestPurgeOrder(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	_, d := newService(t, role.Policy{})
	due := dueWorkspaces(t, d, 3)
	a, b, c := due[0].String(), due[1].String(), due[2].String()

	f := &fakePurge{pending: due[1]}
	if n, err := Purge(ctx, d.Open(t), f, f); err != nil || n != 1 {
		t.Errorf("Purge = %d, %v, want 1", n, err)
	}
	if want := []string{"blobs " + a, "rows " + a, "blobs " + a, "blobs " + b}; !slices.Equal(f.calls, want) {
		t.Errorf("a run that has no time for b's blobs: %v, want %v", f.calls, want)
	}

	f = &fakePurge{failing: due[1]}
	if n, err := Purge(ctx, d.Open(t), f, f); err == nil || n != 1 {
		t.Errorf("Purge = %d, %v, want 1 and the store's error", n, err)
	}
	if want := []string{"blobs " + a, "rows " + a, "blobs " + a, "blobs " + b}; !slices.Equal(f.calls, want) {
		t.Errorf("a run whose store fails for b: %v, want %v", f.calls, want)
	}

	f = &fakePurge{gone: due[0]}
	if n, err := Purge(ctx, d.Open(t), f, f); err != nil || n != 2 {
		t.Errorf("Purge = %d, %v, want 2", n, err)
	}
	if want := []string{"blobs " + a, "rows " + a, "blobs " + b, "rows " + b, "blobs " + b, "blobs " + c,
		"rows " + c, "blobs " + c}; !slices.Equal(f.calls, want) {
		t.Errorf("a run that another run beat to a: %v, want %v", f.calls, want)
	}
}
