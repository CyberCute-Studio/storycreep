package notification_test

import (
	"bytes"
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/isolationtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/notification"
	"github.com/CyberCute-Studio/storycreep/server/internal/role"
)

func TestMain(m *testing.M) {
	os.Exit(dbtest.Run(m))
}

// TestNotificationIsolation tries the package's queries from another
// workspace's transaction, where row-level security must keep them from
// reading, adding, or changing its notifications (NFR-SEC-01): the centre's
// page and its count of the unread, a notification by its ID, one to email,
// recording that its email is counted, marking one read and all read, and the
// notifications of a comment, which its recipients are told of. Each
// workspace's notification is of its comment, by its user, whom the harness
// makes a reader of the project.
//
// Verifies: NFR-SEC-01
func TestNotificationIsolation(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f := isolationtest.New(t, dbtest.New(t), isolationtest.Tables)
	uuid := func(id ids.UUID) pgtype.UUID { return pgtype.UUID{Bytes: id, Valid: true} }
	var memberRoles, grantRoles []string
	ms, gs := role.Readers()
	for _, r := range ms {
		memberRoles = append(memberRoles, string(r))
	}
	for _, r := range gs {
		grantRoles = append(grantRoles, string(r))
	}
	// recipient is the user of each workspace's notification, a member of it,
	// whose address is verified, so that the notification is to be emailed.
	recipient := map[*isolationtest.Workspace]ids.UUID{}
	for _, w := range []*isolationtest.Workspace{f.A, f.B} {
		var user ids.UUID
		if err := f.Admin().QueryRow(ctx, "SELECT user_id FROM notification WHERE id = $1",
			w.Rows["notification"]).Scan(&user); err != nil {
			t.Fatal(err)
		}
		if _, err := f.Admin().Exec(ctx, "INSERT INTO membership (id, workspace_id, user_id, role) VALUES "+
			"($1, $2, $3, 'viewer')", ids.New(), w.ID, user); err != nil {
			t.Fatal(err)
		}
		if _, err := f.Admin().Exec(ctx, `UPDATE "user" SET email_verified_at = now() WHERE id = $1`,
			user); err != nil {
			t.Fatal(err)
		}
		recipient[w] = user
	}
	for _, op := range []isolationtest.Op{
		{Name: "a recipient's notifications", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			rows, err := queries.New(tx).Notifications(ctx, queries.NotificationsParams{WorkspaceID: uuid(target.ID),
				UserID: uuid(recipient[target]), GrantRoles: grantRoles, MemberRoles: memberRoles,
				AfterAt: pgtype.Timestamptz{Time: time.Now(), Valid: true}, AfterID: uuid(ids.UUID{}), MaxRows: 100})
			var found []ids.UUID
			for _, r := range rows {
				found = append(found, r.ID.Bytes)
			}
			return found, err
		}},
		{Name: "the count of a recipient's unread notifications", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			n, err := queries.New(tx).UnreadNotifications(ctx, queries.UnreadNotificationsParams{
				WorkspaceID: uuid(target.ID), UserID: uuid(recipient[target]), GrantRoles: grantRoles,
				MemberRoles: memberRoles})
			if n == 0 {
				return nil, err
			}
			return []ids.UUID{target.Rows["notification"]}, err
		}},
		{Name: "a notification by its ID", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			row, err := queries.New(tx).NotificationOf(ctx, queries.NotificationOfParams{WorkspaceID: uuid(target.ID),
				UserID: uuid(recipient[target]), ID: uuid(target.Rows["notification"])})
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, nil
			}
			return []ids.UUID{row.ID.Bytes}, err
		}},
		{Name: "a notification to email", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			_, err := queries.New(tx).MentionToEmail(ctx, queries.MentionToEmailParams{WorkspaceID: uuid(target.ID),
				ID: uuid(target.Rows["notification"]), GrantRoles: grantRoles, MemberRoles: memberRoles})
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, nil
			}
			return []ids.UUID{target.Rows["notification"]}, err
		}},
		{Name: "record that a notification's email is counted", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			n, err := queries.New(tx).MentionEmailCounted(ctx, queries.MentionEmailCountedParams{
				WorkspaceID: uuid(target.ID), ID: uuid(target.Rows["notification"])})
			if n == 0 {
				return nil, err
			}
			return []ids.UUID{target.Rows["notification"]}, err
		}},
		{Name: "add a notification", Denied: true, Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			id := ids.New()
			_, err := queries.New(tx).InsertMentions(ctx, queries.InsertMentionsParams{WorkspaceID: uuid(target.ID),
				ProjectID: uuid(target.Rows["project"]), CommentID: uuid(target.Rows["comment"]),
				ActorID: uuid(target.UserID), Ids: []pgtype.UUID{uuid(id)}, UserIds: []pgtype.UUID{uuid(target.UserID)}})
			return []ids.UUID{id}, err
		}},
		{Name: "mark a notification read", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			n, err := queries.New(tx).ReadNotification(ctx, queries.ReadNotificationParams{
				WorkspaceID: uuid(target.ID), UserID: uuid(recipient[target]), ID: uuid(target.Rows["notification"])})
			if n == 0 {
				return nil, err
			}
			return []ids.UUID{target.Rows["notification"]}, err
		}},
		{Name: "mark a recipient's notifications read", Run: func(ctx context.Context, tx pgx.Tx,
			target *isolationtest.Workspace) ([]ids.UUID, error) {
			n, err := queries.New(tx).ReadNotifications(ctx, queries.ReadNotificationsParams{
				WorkspaceID: uuid(target.ID), UserID: uuid(recipient[target]),
				ThroughAt: pgtype.Timestamptz{Time: time.Now().Add(time.Hour), Valid: true},
				ThroughID: uuid(ids.UUID{})})
			if n == 0 {
				return nil, err
			}
			return []ids.UUID{target.Rows["notification"]}, err
		}},
	} {
		f.Check(t, op)
	}
}

// failingDB runs the transactions of db, but fails each of the workspace
// fail, as a workspace whose transaction times out would.
type failingDB struct {
	notification.DB
	fail ids.UUID
}

var errWorkspaceFailed = errors.New("the workspace's transaction failed")

func (d failingDB) InTx(ctx context.Context, scope database.Scope, fn func(tx pgx.Tx) error) error {
	if scope.WorkspaceID == d.fail {
		return errWorkspaceFailed
	}
	return d.DB.InTx(ctx, scope, fn)
}

// TestReadThroughFailsPartWay checks that Mark all as read, whose workspaces'
// marks commit each on their own, still tells the account's sessions of the
// marks of the workspaces before one whose marks failed, as it returns that
// workspace's error, so that their other sessions read their notifications
// again rather than keep showing those unread.
//
// Verifies: FR-COMMENT-02/AC2
func TestReadThroughFailsPartWay(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.New(t)
	f := isolationtest.New(t, d, isolationtest.Tables)
	user, err := isolationtest.NewUser(ctx, f.Admin())
	if err != nil {
		t.Fatal(err)
	}
	// The account's notification in each of two workspaces, of each one's
	// comment; the workspaces are read in the order of their IDs.
	first, second := f.A, f.B
	if bytes.Compare(second.ID[:], first.ID[:]) < 0 {
		first, second = second, first
	}
	notified := map[*isolationtest.Workspace]ids.UUID{}
	for _, w := range []*isolationtest.Workspace{first, second} {
		if _, err := f.Admin().Exec(ctx, "INSERT INTO membership (id, workspace_id, user_id, role) VALUES "+
			"($1, $2, $3, 'viewer')", ids.New(), w.ID, user); err != nil {
			t.Fatal(err)
		}
		id := ids.New()
		if _, err := f.Admin().Exec(ctx, "INSERT INTO notification (id, workspace_id, project_id, user_id, "+
			"comment_id, actor_id, kind) VALUES ($1, $2, $3, $4, $5, $6, 'mention')", id, w.ID, w.Rows["project"],
			user, w.Rows["comment"], w.UserID); err != nil {
			t.Fatal(err)
		}
		notified[w] = id
	}
	listen := d.Admin(t)
	if _, err := listen.Exec(ctx, "LISTEN "+notification.Channel); err != nil {
		t.Fatal(err)
	}

	// Through the first workspace's notification, whose workspace is the
	// only one that finding it reads; the second's marks fail.
	svc := notification.New(failingDB{DB: f.DB, fail: second.ID}, role.Policy{})
	if err := svc.ReadThrough(ctx, user, notified[first]); !errors.Is(err, errWorkspaceFailed) {
		t.Fatalf("ReadThrough with the second workspace failing: %v, want its error", err)
	}
	var read bool
	if err := f.Admin().QueryRow(ctx, "SELECT read_at IS NOT NULL FROM notification WHERE id = $1",
		notified[first]).Scan(&read); err != nil {
		t.Fatal(err)
	}
	if !read {
		t.Fatal("the first workspace's notification is unread, want its mark committed")
	}
	waitCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	n, err := listen.WaitForNotification(waitCtx)
	if err != nil {
		t.Fatalf("no notification of the account's sessions of the marks that committed: %v", err)
	}
	if n.Channel != notification.Channel || n.Payload != user.String() {
		t.Errorf("notified %q on %q, want %q on %q", n.Payload, n.Channel, user, notification.Channel)
	}
}

// TestMentionToEmail checks that a notification is emailed exactly where its
// recipient's centre shows it, unread, for each thing that hides it there:
// its comment's, its thread's target's, or its project's going to the trash,
// the loss of its recipient's membership, or, of a guest, of their grant, its
// workspace's deletion, and the workspace's requirement of two-factor
// authentication, which the recipient has not set up, unless they are an
// instance admin whom it holds back nowhere (PRD FR-AUTH-06 AC3); and that,
// where the centre shows it all the same, it is not emailed to a recipient
// whose address is not verified, whose mention emails are off, or whose
// account is no longer active.
//
// Verifies: FR-COMMENT-02/AC3
func TestMentionToEmail(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f := isolationtest.New(t, dbtest.New(t), isolationtest.Tables)
	w := f.A
	id := w.Rows["notification"]
	exec := func(sql string, args ...any) {
		t.Helper()
		if tag, err := f.Admin().Exec(ctx, sql, args...); err != nil || tag.RowsAffected() != 1 {
			t.Fatalf("%s: %v, %v", sql, tag, err)
		}
	}
	var user ids.UUID
	if err := f.Admin().QueryRow(ctx, "SELECT user_id FROM notification WHERE id = $1", id).Scan(&user); err != nil {
		t.Fatal(err)
	}
	exec(`UPDATE "user" SET email_verified_at = now() WHERE id = $1`, user)
	member := ids.New()
	join := func(role string) {
		t.Helper()
		exec("INSERT INTO membership (id, workspace_id, user_id, role) VALUES ($1, $2, $3, $4)", member, w.ID, user, role)
	}
	join("viewer")

	memberRoles, grantRoles := role.ReaderNames()
	// check checks whether the centre shows the notification, unread, and
	// whether it is to be emailed.
	check := func(state string, policy role.Policy, shown, emailed bool) {
		t.Helper()
		listed, err := notification.New(f.DB, policy).List(ctx, user, notification.Key{}, 10)
		if err != nil {
			t.Fatal(err)
		}
		if got := len(listed) == 1 && listed[0].ReadAt == nil; got != shown {
			t.Errorf("%s: the centre shows the notification, unread: %v, want %v", state, got, shown)
		}
		found := true
		err = f.DB.InTx(ctx, database.Scope{WorkspaceID: w.ID}, func(tx pgx.Tx) error {
			row, err := queries.New(tx).MentionToEmail(ctx, queries.MentionToEmailParams{
				WorkspaceID: pgtype.UUID{Bytes: w.ID, Valid: true}, ID: pgtype.UUID{Bytes: id, Valid: true},
				GrantRoles: grantRoles, MemberRoles: memberRoles, InstanceAdminAccess: policy.InstanceAdminAccess})
			if errors.Is(err, pgx.ErrNoRows) {
				found = false
				return nil
			}
			if err == nil && row.UserID.Bytes != user {
				t.Errorf("%s: the email goes to %v, want the recipient", state, row.UserID)
			}
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
		if found != emailed {
			t.Errorf("%s: the notification is to be emailed: %v, want %v", state, found, emailed)
		}
	}
	none, access := role.Policy{}, role.Policy{InstanceAdminAccess: true}
	check("a member's unread notification", none, true, true)

	for _, s := range []struct {
		state, table, set, back string
		row                     ids.UUID
	}{
		{"read", "notification", "read_at = now()", "read_at = NULL", id},
		{"its comment deleted", "comment", "deleted_at = now()", "deleted_at = NULL", w.Rows["comment"]},
		{"its thread's node deleted", "node", "deleted_at = now()", "deleted_at = NULL", w.Rows["node"]},
		{"its project deleted", "project", "deleted_at = now(), hard_delete_after = now() + interval '1 day'",
			"deleted_at = NULL, hard_delete_after = NULL", w.Rows["project"]},
		{"its workspace's deletion pending", "workspace", "status = 'pending_deletion', deleted_at = now(), " +
			"hard_delete_after = now() + interval '1 day'",
			"status = 'active', deleted_at = NULL, hard_delete_after = NULL", w.ID},
	} {
		exec("UPDATE "+s.table+" SET "+s.set+" WHERE id = $1", s.row)
		check(s.state, none, false, false)
		exec("UPDATE "+s.table+" SET "+s.back+" WHERE id = $1", s.row)
		check(s.state+", and back", none, true, true)
	}

	exec(`UPDATE "user" SET email_verified_at = NULL WHERE id = $1`, user)
	check("the address not verified", none, true, false)
	exec(`UPDATE "user" SET email_verified_at = now(), mention_emails = false WHERE id = $1`, user)
	check("the mention emails off", none, true, false)
	exec(`UPDATE "user" SET mention_emails = true WHERE id = $1`, user)
	// An account that an instance admin suspended, or whose deletion is
	// pending, after the mention: no session reads its centre, and no email
	// leaves the instance to it.
	exec(`UPDATE "user" SET status = 'suspended', suspended_at = now() WHERE id = $1`, user)
	check("the account suspended", none, true, false)
	exec(`UPDATE "user" SET status = 'pending_deletion', suspended_at = NULL, deleted_at = now(),
		hard_delete_after = now() + interval '1 day' WHERE id = $1`, user)
	check("the account's deletion pending", none, true, false)
	exec(`UPDATE "user" SET status = 'active', deleted_at = NULL, hard_delete_after = NULL WHERE id = $1`, user)
	check("the account active again", none, true, true)

	exec(`UPDATE workspace SET settings = settings || '{"two_factor_required": true}' WHERE id = $1`, w.ID)
	check("two-factor authentication required", access, false, false)
	exec(`UPDATE "user" SET is_instance_admin = true WHERE id = $1`, user)
	check("required of an instance admin without access", none, false, false)
	check("required of an instance admin with access", access, true, true)
	exec(`UPDATE "user" SET is_instance_admin = false WHERE id = $1`, user)
	exec("INSERT INTO two_factor (user_id, secret, enabled_at) VALUES ($1, $2, now())", user, make([]byte, 20))
	check("required, and set up", none, true, true)

	exec("DELETE FROM membership WHERE id = $1", member)
	check("the membership removed", none, false, false)
	join("guest")
	check("a guest without a grant", none, false, false)
	exec("INSERT INTO project_grant (id, workspace_id, membership_id, project_id, role) VALUES ($1, $2, $3, $4, "+
		"'viewer')", ids.New(), w.ID, member, w.Rows["project"])
	check("a guest with a grant", none, true, true)
}
