package account

import (
	"bytes"
	"context"
	"net/mail"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
)

// TestDeletionToken checks that the token of a link that cancels an account's
// deletion names the account, and that its HMAC is of the account, of the
// moment of the deletion, to the microsecond, and of the key, so that it
// works for that deletion alone, and that a token of another length, or not
// in unpadded base64url, is no token.
func TestDeletionToken(t *testing.T) {
	t.Parallel()
	key, other := bytes.Repeat([]byte{1}, 32), bytes.Repeat([]byte{2}, 32)
	user := ids.New()
	at := time.Date(2026, 12, 9, 10, 0, 0, 123456000, time.UTC)
	token := deletionToken(key, user, at)
	if got := len(token.Reveal()); got != 64 {
		t.Errorf("the token has %d characters, want 64, as the request's body allows", got)
	}
	id, mac, ok := parseDeletionToken(token)
	if !ok || id != user || !bytes.Equal(mac, deletionMAC(key, user, at)) {
		t.Fatalf("parseDeletionToken = %v, %x, %v", id, mac, ok)
	}
	for name, differs := range map[string][]byte{
		"another moment":      deletionMAC(key, user, at.Add(time.Microsecond)),
		"another account":     deletionMAC(key, ids.New(), at),
		"another key":         deletionMAC(other, user, at),
		"the same, in Prague": deletionMAC(key, user, at.In(time.FixedZone("CET", 3600))),
	} {
		if bytes.Equal(mac, differs) != (name == "the same, in Prague") {
			t.Errorf("%s: the HMACs are equal: %v", name, bytes.Equal(mac, differs))
		}
	}
	for _, bad := range []string{"", token.Reveal()[:63], token.Reveal() + "A", strings.Repeat("*", 64),
		token.Reveal()[:62] + "=="} {
		if _, _, ok := parseDeletionToken(secret.New(bad)); ok {
			t.Errorf("%q is taken for a token", bad)
		}
	}
}

// TestDeletionEmail checks the email of the link that cancels an account's
// deletion: it is to the account's address alone, and says when the account is
// deleted for good, and gives the link.
func TestDeletionEmail(t *testing.T) {
	t.Parallel()
	until := time.Date(2027, 1, 8, 9, 30, 0, 0, time.UTC)
	// A locale without a catalog is written in the source locale.
	msg := deletionEmailMessage(testPublicURL, "cs", secret.New("TOKEN"), until, "jo@example.com")
	if msg.To != (mail.Address{Address: "jo@example.com"}) {
		t.Errorf("the email is to %v", msg.To)
	}
	link := LinkURL(testPublicURL, cancelDeletionPath, secret.New("TOKEN"))
	for _, want := range []string{link, "2027-01-08 09:30 UTC", "30 days", testPublicURL.URL().Host} {
		if !strings.Contains(msg.Body, want) {
			t.Errorf("the email does not say %q:\n%s", want, msg.Body)
		}
	}
	if msg.Subject == "" {
		t.Error("the email has no subject")
	}
}

// fakePurge records what the hard-deletion job deletes through.
type fakePurge struct {
	mu    sync.Mutex
	calls []string
}

func (f *fakePurge) PurgeAccount(_ context.Context, id ids.UUID) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, "account "+id.String())
	return true, nil
}

func (f *fakePurge) DeleteAccountExports(_ context.Context, id ids.UUID) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, "exports "+id.String())
	return nil
}

// TestPurgeTakesNoCancelledAccount checks that the hard-deletion job and the
// cancellation of an account's deletion as its grace period ends never both
// take the account: a cancellation that holds the row as the job takes the
// account ends first, and the job then deletes nothing of it, while it
// deletes the files and the row of another, in that order; and a cancellation
// that reads the row once the job has taken it finds it taken, not
// cancellable.
func TestPurgeTakesNoCancelledAccount(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.New(t)
	admin := d.Admin(t)
	// The grace period ends a second from now, by the database's clock.
	var now, end time.Time
	if err := admin.QueryRow(ctx, "SELECT clock_timestamp(), clock_timestamp() + interval '1 second'").Scan(&now,
		&end); err != nil {
		t.Fatal(err)
	}
	pending := func() ids.UUID {
		id := ids.New()
		if _, err := admin.Exec(ctx, `INSERT INTO "user" (id, email, display_name, status, deleted_at,
			hard_delete_after) VALUES ($1, $2, 'Jo', 'pending_deletion', now(), $3)`, id, id.String()+"@example.com",
			end); err != nil {
			t.Fatal(err)
		}
		return id
	}
	cancelled, late := pending(), pending()

	holding, err := d.Admin(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = holding.Rollback(ctx) }()
	row, err := queries.New(holding).LockAccountDeletion(ctx, pgtype.UUID{Bytes: cancelled, Valid: true})
	if err != nil || !row.Cancellable {
		t.Fatalf("the cancellation before the grace period passed: %+v, %v", row, err)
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
			AND wait_event_type = 'Lock' AND query LIKE '%TakeAccountDeletion%'`).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		select {
		case err := <-done:
			t.Fatalf("Purge ended before the cancellation did: %v", err)
		case <-time.After(10 * time.Millisecond):
		}
	}
	if err := queries.New(holding).RestoreAccount(ctx, pgtype.UUID{Bytes: cancelled, Valid: true}); err != nil {
		t.Fatal(err)
	}
	if err := holding.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	want := []string{"exports " + late.String(), "account " + late.String()}
	if !slices.Equal(f.calls, want) {
		t.Errorf("the job deleted %v, want the other account's files and then its row, %v", f.calls, want)
	}

	// The other account is taken, and a cancellation finds it so.
	tx, err := d.Admin(t).Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	row, err = queries.New(tx).LockAccountDeletion(ctx, pgtype.UUID{Bytes: late, Valid: true})
	if err != nil || row.Cancellable || row.Status != "deleted" {
		t.Errorf("a cancellation of the taken account finds %+v, %v, want it taken and not cancellable", row, err)
	}
	var status string
	if err := admin.QueryRow(ctx, `SELECT status FROM "user" WHERE id = $1`, cancelled).Scan(&status); err != nil ||
		status != "active" {
		t.Errorf("the cancelled account is %q, %v, want active", status, err)
	}
}
