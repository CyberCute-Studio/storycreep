package workspace

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"
	"golang.org/x/text/language"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/entitlements"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/role"
	"github.com/CyberCute-Studio/storycreep/server/internal/usage"
)

// billingTransfer is a call of a Billing's TransferResponsibility.
type billingTransfer struct {
	workspaceID, from, to ids.UUID
}

// recordingBilling is a Billing that records each transfer of the billing
// responsibility, and fails with err, if it is set.
type recordingBilling struct {
	mu        sync.Mutex
	transfers []billingTransfer
	err       error
}

func (b *recordingBilling) TransferResponsibility(_ context.Context, _ pgx.Tx, workspaceID, from,
	to ids.UUID) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.err != nil {
		return b.err
	}
	b.transfers = append(b.transfers, billingTransfer{workspaceID: workspaceID, from: from, to: to})
	return nil
}

// newBillingService returns a Service on a database of its own, whose
// entitlements' Billing is billing, and the database.
func newBillingService(t *testing.T, policy role.Policy, billing entitlements.Billing) (*Service,
	*dbtest.Database) {
	t.Helper()
	d := dbtest.New(t)
	return New(d.Open(t), Options{Policy: policy, PlanKey: "unlimited", DefaultLocale: language.English,
		Entitlements: entitlements.New(entitlements.Options{Meter: usage.Meter{}, Billing: billing})}), d
}

// roleOf returns the role of the user's membership of the workspace, as the
// superuser, or "" if they are not a member.
func roleOf(t *testing.T, d *dbtest.Database, workspaceID, userID ids.UUID) role.Role {
	t.Helper()
	var r string
	err := d.Admin(t).QueryRow(context.Background(), `SELECT role FROM membership
		WHERE workspace_id = $1 AND user_id = $2`, workspaceID, userID).Scan(&r)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal(err)
	}
	return role.Role(r)
}

// membershipID returns the ID of the user's membership of the workspace.
func membershipID(t *testing.T, d *dbtest.Database, workspaceID, userID ids.UUID) ids.UUID {
	t.Helper()
	var id ids.UUID
	if err := d.Admin(t).QueryRow(context.Background(), `SELECT id FROM membership
		WHERE workspace_id = $1 AND user_id = $2`, workspaceID, userID).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

// TestTransferOwnership checks that an owner hands their ownership over to
// another member, who becomes an owner as the owner becomes an admin, in one
// step, which the workspace's slug alone confirms, and which moves the
// responsibility for its billing through the entitlements' hook, and that
// every refusal changes nothing: a confirmation that is not the slug, an
// admin, a transfer to the owner's own membership, to one that the
// workspace does not have, and to a member whose account is suspended, or
// whose deletion is pending, who would hold an ownership that does not count.
//
// Verifies: FR-TEN-06/AC1
func TestTransferOwnership(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	billing := &recordingBilling{}
	s, d := newBillingService(t, role.Policy{}, billing)
	owner, admin, editor := addUser(t, d, "Owner"), addUser(t, d, "Admin"), addUser(t, d, "Editor")
	suspended, leaving := addUser(t, d, "Suspended"), addUser(t, d, "Leaving")
	w, err := s.Create(ctx, owner, Settings{Name: "Harbour"}, audit.Client{})
	if err != nil {
		t.Fatal(err)
	}
	for user, r := range map[ids.UUID]role.Role{admin: role.Admin, editor: role.Editor, suspended: role.Viewer,
		leaving: role.Owner} {
		if _, err := s.Grant(ctx, w.ID, user, r); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := d.Admin(t).Exec(ctx, `UPDATE "user" SET status = 'suspended', suspended_at = now() WHERE id = $1`,
		suspended); err != nil {
		t.Fatal(err)
	}
	if _, err := d.Admin(t).Exec(ctx, `UPDATE "user" SET status = 'pending_deletion', deleted_at = now(),
		hard_delete_after = now() + interval '30 days' WHERE id = $1`, leaving); err != nil {
		t.Fatal(err)
	}
	editors := membershipID(t, d, w.ID, editor)

	refusals := []struct {
		name       string
		by         ids.UUID
		membership ids.UUID
		confirm    string
		want       error
	}{
		{name: "no confirmation", by: owner, membership: editors, confirm: "", want: ErrConfirmation},
		{name: "the name for the slug", by: owner, membership: editors, confirm: "Harbour", want: ErrConfirmation},
		{name: "another slug", by: owner, membership: editors, confirm: w.Slug + "-2", want: ErrConfirmation},
		{name: "the owner's own membership", by: owner, membership: membershipID(t, d, w.ID, owner),
			confirm: w.Slug, want: ErrOwnMembership},
		{name: "no such membership", by: owner, membership: ids.New(), confirm: w.Slug, want: ErrNotFound},
		{name: "a suspended account", by: owner, membership: membershipID(t, d, w.ID, suspended), confirm: w.Slug,
			want: ErrMemberInactive},
		{name: "an account whose deletion is pending", by: owner, membership: membershipID(t, d, w.ID, leaving),
			confirm: w.Slug, want: ErrMemberInactive},
		{name: "by an admin", by: admin, membership: editors, confirm: w.Slug, want: ErrOwnerRequired},
		{name: "by an editor", by: editor, membership: editors, confirm: w.Slug, want: ErrInsufficientRole},
		{name: "by a user who is not a member", by: addUser(t, d, "Stranger"), membership: editors,
			confirm: w.Slug, want: ErrNotFound},
	}
	for _, c := range refusals {
		if _, err := s.TransferOwnership(ctx, c.by, w.ID, c.membership, c.confirm, audit.Client{}); !errors.Is(err,
			c.want) {
			t.Errorf("%s: %v, want %v", c.name, err, c.want)
		}
		if o, e := roleOf(t, d, w.ID, owner), roleOf(t, d, w.ID, editor); o != role.Owner || e != role.Editor {
			t.Errorf("%s: the owner is %s and the editor %s, want them unchanged", c.name, o, e)
		}
	}
	if n := count(t, d, `SELECT count(*) FROM audit_entry WHERE action = $1`,
		audit.ActionWorkspaceOwnershipTransfer); n != 0 || len(billing.transfers) != 0 {
		t.Errorf("the refusals recorded %d transfers and moved the billing %d times", n, len(billing.transfers))
	}

	got, err := s.TransferOwnership(ctx, owner, w.ID, editors, w.Slug, audit.Client{UserAgent: "Harbour test"})
	if err != nil {
		t.Fatal(err)
	}
	if got.Owner.MembershipID != editors || got.Owner.UserID != editor || got.Owner.Role != role.Owner ||
		got.Owner.Email != editor.String()+"@example.com" {
		t.Errorf("the new owner = %+v", got.Owner)
	}
	if got.PreviousOwner.UserID != owner || got.PreviousOwner.Role != role.Admin || got.PreviousOwner.Email == "" {
		t.Errorf("the previous owner = %+v", got.PreviousOwner)
	}
	if o, e := roleOf(t, d, w.ID, owner), roleOf(t, d, w.ID, editor); o != role.Admin || e != role.Owner {
		t.Errorf("after the transfer, the owner is %s and the editor %s, want admin and owner", o, e)
	}
	if want := []billingTransfer{{workspaceID: w.ID, from: owner, to: editor}}; !slices.Equal(billing.transfers,
		want) {
		t.Errorf("the billing moved %+v, want %+v", billing.transfers, want)
	}
	// The transfer, and its two role changes, by the owner.
	if n := count(t, d, `SELECT count(*) FROM audit_entry WHERE workspace_id = $1 AND action = $2
		AND actor_user_id = $3 AND subject_id = $4 AND metadata ->> 'user_id' = $5
		AND metadata ->> 'previous_owner_membership_id' = $6`, w.ID, audit.ActionWorkspaceOwnershipTransfer, owner,
		editors, editor.String(), got.PreviousOwner.MembershipID.String()); n != 1 {
		t.Errorf("the audit log has %d entries of the transfer, want 1", n)
	}
	if n := count(t, d, `SELECT count(*) FROM audit_entry WHERE workspace_id = $1 AND action = $2
		AND actor_user_id = $3`, w.ID, audit.ActionMembershipRoleChange, owner); n != 2 {
		t.Errorf("the audit log has %d role changes of the transfer, want 2", n)
	}

	// The previous owner is an admin now, who hands nothing over.
	if _, err := s.TransferOwnership(ctx, owner, w.ID, editors, w.Slug, audit.Client{}); !errors.Is(err,
		ErrOwnerRequired) {
		t.Errorf("the previous owner transfers again: %v, want ErrOwnerRequired", err)
	}
	// The new owner hands it back.
	if _, err := s.TransferOwnership(ctx, editor, w.ID, got.PreviousOwner.MembershipID, w.Slug,
		audit.Client{}); err != nil {
		t.Fatal(err)
	}
	if o, e := roleOf(t, d, w.ID, owner), roleOf(t, d, w.ID, editor); o != role.Owner || e != role.Admin {
		t.Errorf("after the transfer back, the owner is %s and the editor %s, want owner and admin", o, e)
	}
}

// TestTransferToAnOwner checks that an owner transfers their ownership to
// another owner, who stays one, as the owner steps down to admin and the
// other takes the billing responsibility over, and that two owners who each
// transfer to the other at once both succeed, one after the other, so that
// the workspace has one owner after them, and never none.
//
// Verifies: FR-TEN-06/AC1
func TestTransferToAnOwner(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	billing := &recordingBilling{}
	s, d := newBillingService(t, role.Policy{}, billing)
	first, second := addUser(t, d, "First"), addUser(t, d, "Second")
	w, err := s.Create(ctx, first, Settings{Name: "Harbour"}, audit.Client{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Grant(ctx, w.ID, second, role.Owner); err != nil {
		t.Fatal(err)
	}
	got, err := s.TransferOwnership(ctx, first, w.ID, membershipID(t, d, w.ID, second), w.Slug, audit.Client{})
	if err != nil {
		t.Fatal(err)
	}
	if got.Owner.Role != role.Owner || got.PreviousOwner.Role != role.Admin {
		t.Errorf("the transfer to an owner = %+v", got)
	}
	// The other owner's role stays, so only the first's changes.
	if n := count(t, d, `SELECT count(*) FROM audit_entry WHERE workspace_id = $1 AND action = $2 AND actor_user_id = $3`,
		w.ID, audit.ActionMembershipRoleChange, first); n != 1 {
		t.Errorf("the audit log has %d role changes of the transfer, want 1", n)
	}

	if _, err := s.Grant(ctx, w.ID, first, role.Owner); err != nil {
		t.Fatal(err)
	}
	// Each holds the other's membership and their own, so that without the
	// lock of the workspace, which the transfers take first, they would
	// deadlock, or both step down.
	results := make(chan error, 2)
	var start sync.WaitGroup
	start.Add(1)
	firsts, seconds := membershipID(t, d, w.ID, first), membershipID(t, d, w.ID, second)
	for _, pair := range []struct{ by, to ids.UUID }{{first, seconds}, {second, firsts}} {
		go func() {
			start.Wait()
			_, err := s.TransferOwnership(ctx, pair.by, w.ID, pair.to, w.Slug, audit.Client{})
			results <- err
		}()
	}
	start.Done()
	for range 2 {
		if err := <-results; err != nil {
			t.Errorf("TransferOwnership at once: %v", err)
		}
	}
	if n := count(t, d, `SELECT count(*) FROM membership WHERE workspace_id = $1 AND role = 'owner'`, w.ID); n != 1 {
		t.Errorf("the workspace has %d owners after the two transfers, want 1", n)
	}
}

// TestTransferOwnershipRollsBack checks that a transfer whose billing hook
// fails changes nothing: the roles stay, and the audit log records nothing
// of it, as the hook runs in the transfer's transaction.
func TestTransferOwnershipRollsBack(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	failure := errors.New("the payment provider's record failed")
	s, d := newBillingService(t, role.Policy{}, &recordingBilling{err: failure})
	owner, editor := addUser(t, d, "Owner"), addUser(t, d, "Editor")
	w, err := s.Create(ctx, owner, Settings{Name: "Harbour"}, audit.Client{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Grant(ctx, w.ID, editor, role.Editor); err != nil {
		t.Fatal(err)
	}
	if _, err := s.TransferOwnership(ctx, owner, w.ID, membershipID(t, d, w.ID, editor), w.Slug,
		audit.Client{}); !errors.Is(err, failure) {
		t.Errorf("TransferOwnership with a failing hook: %v, want %v", err, failure)
	}
	if o, e := roleOf(t, d, w.ID, owner), roleOf(t, d, w.ID, editor); o != role.Owner || e != role.Editor {
		t.Errorf("after a failed transfer, the owner is %s and the editor %s, want them unchanged", o, e)
	}
	if n := count(t, d, `SELECT count(*) FROM audit_entry WHERE workspace_id = $1 AND action IN ($2, $3)`, w.ID,
		audit.ActionWorkspaceOwnershipTransfer, audit.ActionMembershipRoleChange); n != 0 {
		t.Errorf("a failed transfer recorded %d entries", n)
	}
}

// TestTransferOwnershipOfAnInstanceAdmin checks that an instance admin who
// acts as the owner of a workspace through the policy, without an owner's
// membership, has no ownership to hand over, whether they are a member or
// not, while one whose membership is an owner's hands it over as any owner.
func TestTransferOwnershipOfAnInstanceAdmin(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, d := newBillingService(t, role.Policy{InstanceAdminAccess: true}, nil)
	owner, admin, editor := addUser(t, d, "Owner"), addUser(t, d, "Admin"), addUser(t, d, "Editor")
	if _, err := d.Admin(t).Exec(ctx, `UPDATE "user" SET is_instance_admin = true WHERE id = $1`, admin); err != nil {
		t.Fatal(err)
	}
	w, err := s.Create(ctx, owner, Settings{Name: "Harbour"}, audit.Client{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Grant(ctx, w.ID, editor, role.Editor); err != nil {
		t.Fatal(err)
	}
	editors := membershipID(t, d, w.ID, editor)
	if _, err := s.TransferOwnership(ctx, admin, w.ID, editors, w.Slug, audit.Client{}); !errors.Is(err,
		ErrOwnerRequired) {
		t.Errorf("an instance admin who is not a member: %v, want ErrOwnerRequired", err)
	}
	if _, err := s.Grant(ctx, w.ID, admin, role.Viewer); err != nil {
		t.Fatal(err)
	}
	if _, err := s.TransferOwnership(ctx, admin, w.ID, editors, w.Slug, audit.Client{}); !errors.Is(err,
		ErrOwnerRequired) {
		t.Errorf("an instance admin who is a viewer: %v, want ErrOwnerRequired", err)
	}
	if r := roleOf(t, d, w.ID, editor); r != role.Editor {
		t.Errorf("the refusals made the editor %s", r)
	}
	if _, err := s.Grant(ctx, w.ID, admin, role.Owner); err != nil {
		t.Fatal(err)
	}
	if _, err := s.TransferOwnership(ctx, admin, w.ID, editors, w.Slug, audit.Client{}); err != nil {
		t.Errorf("an instance admin who is an owner: %v", err)
	}
	if a, e := roleOf(t, d, w.ID, admin), roleOf(t, d, w.ID, editor); a != role.Admin || e != role.Owner {
		t.Errorf("after the instance admin's transfer, they are %s and the editor %s, want admin and owner", a, e)
	}
}
