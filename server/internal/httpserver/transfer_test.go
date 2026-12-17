package httpserver

import (
	"encoding/json"
	"maps"
	"net/http"
	"slices"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// transferOwnershipPath returns the path that transfers the ownership of
// the workspace ws to the membership.
func transferOwnershipPath(ws, membership string) string {
	return memberPath(ws, membership) + "/transfer-ownership"
}

// transferOwnership transfers the ownership of the workspace ws to the
// membership, as si, confirming it with confirm.
func transferOwnership(t *testing.T, h http.Handler, si signedIn, ws, membership, confirm string) response {
	t.Helper()
	return call(h, http.MethodPost, transferOwnershipPath(ws, membership),
		jsonBody(t, map[string]string{"confirm": confirm}), si.header(true))
}

// transferFrom returns the transfer that res answered with, which must be
// 200.
func transferFrom(t *testing.T, res response) ownershipTransferBody {
	t.Helper()
	var out ownershipTransferBody
	if res.status != http.StatusOK || json.Unmarshal(res.body, &out) != nil {
		t.Fatalf("transfer the ownership: %d %s, want 200 and a transfer", res.status, res.body)
	}
	return out
}

// TestTransferOwnershipRoute checks the transfer of a workspace's ownership
// on the wire: that it needs the workspace's slug as its confirmation, at
// the body's confirm, and an owner, and refuses the owner's own membership
// and a member whose account is suspended, each changing nothing; that the
// owner's transfer makes the member an owner and the owner an admin, so that
// the workspace has an owner throughout, answers with both, revokes the
// owner's open invitations as owner alone, and is recorded in the audit log,
// with each role change; and that the previous owner, an admin now, can
// transfer it no more, while the new owner hands it back.
//
// Verifies: FR-TEN-06/AC1, FR-TEN-07/AC2
func TestTransferOwnershipRoute(t *testing.T) {
	t.Parallel()
	s, d, owner, ws := inviteServer(t, "open", nil)
	admin := newNamedAccount(t, s.main, "ada@example.com", "Ada")
	join(t, d, admin, ws, "admin")
	editor := newNamedAccount(t, s.main, "eda@example.com", "Eda")
	join(t, d, editor, ws, "editor")
	sid := newNamedAccount(t, s.main, "sid@example.com", "Sid")
	join(t, d, sid, ws, "viewer")
	if _, err := d.Admin(t).Exec(t.Context(), `UPDATE "user" SET status = 'suspended', suspended_at = now()
		WHERE id = $1`, decode(t, ids.User, sid.body.UserID)); err != nil {
		t.Fatal(err)
	}
	slug := slugOf(t, s.main, owner, ws)
	members := membersOf(t, s.main, owner, ws)
	owners, editors, sids := membershipOf(t, members, owner), membershipOf(t, members, editor),
		membershipOf(t, members, sid)
	asOwner := createInvite(t, s.main, owner, ws, "", "owner")
	asEditor := createInvite(t, s.main, owner, ws, "", "editor")
	roles := func() map[string]string {
		out := map[string]string{}
		for _, m := range membersOf(t, s.main, owner, ws) {
			out[m.ID] = m.Role
		}
		return out
	}
	before := roles()

	for name, confirm := range map[string]string{"another slug": slug + "-x", "its name": "Studio", "none": ""} {
		res := transferOwnership(t, s.main, owner, ws, editors, confirm)
		if got := problems(t, res); !slices.Equal(got, []string{"body.confirm"}) {
			t.Errorf("%s: the problems are at %v, want body.confirm", name, got)
		}
	}
	res := call(s.main, http.MethodPost, transferOwnershipPath(ws, editors), jsonBody(t, map[string]any{}),
		owner.header(true))
	wantCode(t, "a transfer without confirm", res, http.StatusUnprocessableEntity, api.CodeValidationFailed)
	wantCode(t, "an admin's transfer", transferOwnership(t, s.main, admin, ws, editors, slug),
		http.StatusForbidden, api.CodeOwnerRequired)
	wantCode(t, "an editor's transfer", transferOwnership(t, s.main, editor, ws, editors, slug),
		http.StatusForbidden, api.CodeInsufficientRole)
	if got := problems(t, transferOwnership(t, s.main, owner, ws, owners, slug)); !slices.Equal(got,
		[]string{"path.membership_id"}) {
		t.Errorf("a transfer to the owner's own membership: the problems are at %v, want path.membership_id", got)
	}
	wantCode(t, "a transfer to a suspended member", transferOwnership(t, s.main, owner, ws, sids, slug),
		http.StatusConflict, api.CodeMemberInactive)
	wantCode(t, "a transfer to a membership of no workspace's",
		transferOwnership(t, s.main, owner, ws, ids.Encode(ids.Membership, ids.New()), slug),
		http.StatusNotFound, api.CodeNotFound)
	if after := roles(); !maps.Equal(before, after) {
		t.Errorf("the refusals changed the roles from %v to %v", before, after)
	}

	got := transferFrom(t, transferOwnership(t, s.main, owner, ws, editors, slug))
	if got.Owner.ID != editors || got.Owner.Role != "owner" || got.Owner.Email != "eda@example.com" {
		t.Errorf("the new owner = %+v", got.Owner)
	}
	if got.PreviousOwner.ID != owners || got.PreviousOwner.Role != "admin" ||
		got.PreviousOwner.Email != "admin@example.com" {
		t.Errorf("the previous owner = %+v", got.PreviousOwner)
	}
	if after := roles(); after[owners] != "admin" || after[editors] != "owner" || after[sids] != "viewer" {
		t.Errorf("after the transfer, the roles are %v", after)
	}
	// The previous owner, an admin now, may no longer give the role owner,
	// so their invitation as owner is revoked, and the other stays.
	var open []string
	for _, inv := range invitesOf(t, s.main, editor, ws) {
		open = append(open, inv.ID)
	}
	if !slices.Contains(open, asEditor.ID) || slices.Contains(open, asOwner.ID) {
		t.Errorf("the open invitations after the transfer are %v, want %s and not %s", open, asEditor.ID,
			asOwner.ID)
	}
	ownerID := decode(t, ids.User, owner.body.UserID).String()
	entries := auditOf(t, d.Admin(t), decode(t, ids.Workspace, ws))
	for _, want := range []string{
		ownerID + " " + string(audit.ActionWorkspaceOwnershipTransfer),
		ownerID + " " + string(audit.ActionMembershipRoleChange),
		ownerID + " " + string(audit.ActionInviteRevoke),
	} {
		if !slices.Contains(entries, want) {
			t.Errorf("the audit log %v lacks %q", entries, want)
		}
	}

	wantCode(t, "the previous owner's transfer", transferOwnership(t, s.main, owner, ws, editors, slug),
		http.StatusForbidden, api.CodeOwnerRequired)
	back := transferFrom(t, transferOwnership(t, s.main, editor, ws, owners, slug))
	if back.Owner.ID != owners || back.PreviousOwner.ID != editors {
		t.Errorf("the transfer back = %+v", back)
	}
}
