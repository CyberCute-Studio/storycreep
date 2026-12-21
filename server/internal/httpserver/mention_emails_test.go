package httpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"mime"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/email/emailtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/notification"
	"github.com/CyberCute-Studio/storycreep/server/internal/ratelimit"
)

// The email of a mention (PRD FR-COMMENT-02, plan note N146): each
// notification is emailed to its recipient 5 minutes after it is made,
// unless it is read, or no longer shown, by then, or its recipient's account
// is not to be emailed it, and none is emailed by an instance without SMTP.

// mentionJobs returns how many jobs that email a mention the database of f
// holds in the state, or in any state if it is "".
func mentionJobs(t *testing.T, f *rolesFixture, state string) int {
	t.Helper()
	return countRows(t, f.d, `SELECT count(*) FROM river_job WHERE kind = 'email_mention'
		AND ($1 = '' OR state::text = $1)`, state)
}

// dueMentions makes the jobs of f that email a mention, and wait for it,
// due at once, as if their 5 minutes had passed, and waits until n of them
// in all have finished, whatever became of each.
func dueMentions(t *testing.T, f *rolesFixture, n int) {
	t.Helper()
	if _, err := f.admin.Exec(context.Background(), `UPDATE river_job SET state = 'available', scheduled_at = now()
		WHERE kind = 'email_mention' AND state = 'scheduled'`); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(30 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		done := countRows(t, f.d, `SELECT count(*) FROM river_job WHERE kind = 'email_mention'
			AND state IN ('completed', 'cancelled', 'discarded')`)
		if done >= n {
			if done > n {
				t.Fatalf("%d jobs that email a mention have finished, want %d", done, n)
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("%d jobs that email a mention have finished, want %d", done, n)
		}
	}
}

// mentionEmailsTo returns the email of mentions that server took for the
// address, in the order in which it took them.
func mentionEmailsTo(t *testing.T, server *emailtest.Server, address string) []emailtest.Message {
	t.Helper()
	var out []emailtest.Message
	for _, m := range server.Messages() {
		if slices.Equal(m.To, []string{address}) && strings.Contains(m.Body(t), "/app/notifications") {
			out = append(out, m)
		}
	}
	return out
}

// setMentionEmails turns si's mention emails on or off.
func setMentionEmails(t *testing.T, f *rolesFixture, si signedIn, on bool) {
	t.Helper()
	res := call(f.s.main, http.MethodPatch, accountPath, jsonBody(t, map[string]bool{"mention_emails": on}),
		si.header(true))
	var body accountBody
	if res.status != http.StatusOK || json.Unmarshal(res.body, &body) != nil || body.MentionEmails != on {
		t.Fatalf("set the mention emails to %v: %d %s", on, res.status, res.body)
	}
}

// TestMentionEmails checks the email of a mention: a mention of a member
// whose address is verified is emailed to them once, 5 minutes after it was
// made, in their locale, naming who mentioned them and the project, with
// the comment's preview as it is then, a link to the notification centre,
// and one to the account's settings, while a mention of a member whose
// address is not verified, one that the member read in the meantime, one of
// a comment deleted in the meantime, and one of a member who turned the
// emails off are not emailed; an edit that mentions a member anew emails
// them too; and a mention past the account's limit is not emailed, its job
// cancelled, nor once an instance admin retries the job while the limit is
// used up, nor one whose job's first attempt failed before it counted the
// email, while one whose job counted it before the server's stop cut it off
// is, without being counted again. The account's setting is on until its user
// turns it off, and the jobs wait on a queue of their own.
//
// Verifies: FR-COMMENT-02/AC3
func TestMentionEmails(t *testing.T) {
	t.Parallel()
	mail := emailtest.Start(t, emailtest.Options{})
	f := newRolesFixtureWith(t, smtpEnv(mail))
	// The account's limit is 3 mention emails, in a window far longer than
	// the test, which its run never straddles.
	policy := ratelimit.DefaultPolicy()
	policy.Rates[ratelimit.MentionEmail] = ratelimit.Rate{Period: 10000 * time.Hour,
		Limits: map[ratelimit.Kind]int{ratelimit.User: 3}}
	f.s.mentionEmails = notification.NewEmails(notification.EmailOptions{Email: f.s.email,
		Limits: ratelimit.New(readyDB{f.s.ready}, policy), PublicURL: loadConfig(t, nil).PublicURL})
	startWorkers(t, f.s, f.d)
	ctx := context.Background()
	owner, viewer, editor := f.as["owner"], f.as["viewer"], f.as["editor"]
	p := f.project(t, "")
	node := f.node(t, p)
	// The viewer's address is verified, and the editor's is not.
	if _, err := f.admin.Exec(ctx,
		`UPDATE "user" SET email_verified_at = now() WHERE email = 'as-viewer@example.com'`); err != nil {
		t.Fatal(err)
	}
	var ownerName string
	if err := f.admin.QueryRow(ctx, `SELECT display_name FROM "user" WHERE email = 'admin@example.com'`).Scan(
		&ownerName); err != nil {
		t.Fatal(err)
	}
	// mention posts a comment of the owner's on the node that mentions
	// users, followed by text, and returns its ID.
	mention := func(text string, users ...string) string {
		t.Helper()
		var inlines []string
		for _, u := range users {
			inlines = append(inlines, memberInline(u), textInline(" "))
		}
		id, res := postMention(t, f.s.main, owner, p, node, richText(append(inlines, textInline(text))...))
		resultFrom(t, res)
		return id
	}
	const viewerAddress, editorAddress = "as-viewer@example.com", "as-editor@example.com"

	res := call(f.s.main, http.MethodGet, accountPath, nil, viewer.header(false))
	var account accountBody
	if res.status != http.StatusOK || json.Unmarshal(res.body, &account) != nil || !account.MentionEmails {
		t.Fatalf("the viewer's account, whose mention emails are on until they turn them off: %d %s", res.status,
			res.body)
	}

	// A comment that mentions both: each notification's job is due in 5
	// minutes, and only the verified address is emailed.
	mention("is the lamp lit?", viewer.body.UserID, editor.body.UserID)
	if n := countRows(t, f.d, `SELECT count(*) FROM river_job WHERE kind = 'email_mention' AND state = 'scheduled'
		AND queue = 'email_mention' AND scheduled_at > now() + interval '4 minutes'
		AND scheduled_at < now() + interval '6 minutes'`); n != 2 {
		t.Fatalf("%d mention emails are due in 5 minutes, on a queue of their own, want 2", n)
	}
	dueMentions(t, f, 2)
	got := mentionEmailsTo(t, mail, viewerAddress)
	if len(got) != 1 {
		t.Fatalf("the viewer was emailed %d mentions, want 1", len(got))
	}
	first := got[0]
	body := first.Body(t)
	if subject := first.Header(t).Get("Subject"); subject != ownerName+" mentioned you in Lighthouse" {
		t.Errorf("the email's subject is %q", subject)
	}
	for _, want := range []string{ownerName + " mentioned you in a comment in the project Lighthouse, of Storycreep at " +
		"localhost:8080:", "\n\n@Viewer @Editor is the lamp lit?\n\n", "\n\nhttp://localhost:8080/app/notifications\n\n",
		"\n\nhttp://localhost:8080/app/account\n"} {
		if !strings.Contains(body, want) {
			t.Errorf("the email lacks %q:\n%s", want, body)
		}
	}
	if got := mentionEmailsTo(t, mail, editorAddress); len(got) != 0 {
		t.Errorf("the editor, whose address is not verified, was emailed %d mentions", len(got))
	}

	// A mention that the viewer reads in the app before its email is due.
	read := mention("where is the keeper?", viewer.body.UserID)
	for _, n := range notificationsOf(t, f.s.main, viewer) {
		if n.CommentID == read {
			if res := call(f.s.main, http.MethodPost, readNotificationPath(n.ID), nil,
				viewer.header(true)); res.status != http.StatusNoContent {
				t.Fatalf("mark the notification read: %d %s", res.status, res.body)
			}
		}
	}
	dueMentions(t, f, 3)
	// A mention of a comment deleted before its email is due.
	deleted := mention("never mind", viewer.body.UserID)
	resultFrom(t, commentCommand(t, f.s.main, owner, p, "comment.delete", deleted, nil))
	dueMentions(t, f, 4)
	// A mention while the viewer's mention emails are off.
	setMentionEmails(t, f, viewer, false)
	mention("is the door locked?", viewer.body.UserID)
	dueMentions(t, f, 5)
	setMentionEmails(t, f, viewer, true)
	if got := mentionEmailsTo(t, mail, viewerAddress); len(got) != 1 {
		t.Fatalf("the viewer was emailed %d mentions, want only the first", len(got))
	}

	// An edit that mentions the viewer anew emails them the comment as it is
	// then, in their locale.
	if _, err := f.admin.Exec(ctx, `UPDATE "user" SET locale = 'cs' WHERE email = 'as-viewer@example.com'`); err != nil {
		t.Fatal(err)
	}
	edited, res := postMention(t, f.s.main, owner, p, node, richText(textInline("the keeper")))
	resultFrom(t, res)
	resultFrom(t, commentCommand(t, f.s.main, owner, p, "comment.edit", edited, map[string]any{
		"body": richText(memberInline(viewer.body.UserID), textInline(" found the keeper"))}))
	dueMentions(t, f, 6)
	got = mentionEmailsTo(t, mail, viewerAddress)
	if len(got) != 2 {
		t.Fatalf("the viewer was emailed %d mentions, want 2", len(got))
	}
	subject, err := new(mime.WordDecoder).DecodeHeader(got[1].Header(t).Get("Subject"))
	if err != nil || subject != "Zmínka od uživatele "+ownerName+" v projektu Lighthouse" {
		t.Errorf("the edit's email's subject is %q, %v", subject, err)
	}
	if body := got[1].Body(t); !strings.HasPrefix(body, "Dobrý den,") ||
		!strings.Contains(body, "\n\n@Viewer found the keeper\n\n") {
		t.Errorf("the edit's email is\n%s", body)
	}

	// The third email reaches the account's limit, and the fourth is over it,
	// which ends its job.
	mention("one more", viewer.body.UserID)
	dueMentions(t, f, 7)
	mention("and another", viewer.body.UserID)
	dueMentions(t, f, 8)
	if got := mentionEmailsTo(t, mail, viewerAddress); len(got) != 3 {
		t.Errorf("the viewer was emailed %d mentions, want 3, the account's limit", len(got))
	}
	if n := mentionJobs(t, f, "cancelled"); n != 1 {
		t.Errorf("%d jobs that email a mention were cancelled, want the one over the limit", n)
	}
	if n := countRows(t, f.d, `SELECT count(*) FROM notification WHERE email_counted`); n != 3 {
		t.Errorf("%d notifications record that their email is counted, want the 3 that were emailed", n)
	}
	// An instance admin's retry of that job, which is not its first run, is
	// held to the limit too.
	if _, err := f.admin.Exec(ctx, `UPDATE "user" SET is_instance_admin = true
		WHERE email = 'admin@example.com'`); err != nil {
		t.Fatal(err)
	}
	var cancelled int64
	if err := f.admin.QueryRow(ctx, `SELECT id FROM river_job WHERE kind = 'email_mention'
		AND state = 'cancelled'`).Scan(&cancelled); err != nil {
		t.Fatal(err)
	}
	if res := call(f.s.main, http.MethodPost, fmt.Sprintf("/api/v1/admin/jobs/%d/retry", cancelled), nil,
		owner.header(true)); res.status != http.StatusOK {
		t.Fatalf("retry the job over the limit: %d %s", res.status, res.body)
	}
	dueMentions(t, f, 8)
	// So is a job whose first attempt failed before it counted the email.
	ranBefore := func() {
		t.Helper()
		if _, err := f.admin.Exec(ctx, `UPDATE river_job SET attempted_by = ARRAY['stopped'], attempted_at = now()
			WHERE kind = 'email_mention' AND state = 'scheduled'`); err != nil {
			t.Fatal(err)
		}
	}
	mention("not counted", viewer.body.UserID)
	ranBefore()
	dueMentions(t, f, 9)
	if got := mentionEmailsTo(t, mail, viewerAddress); len(got) != 3 {
		t.Errorf("the viewer was emailed %d mentions, want still 3, the account's limit", len(got))
	}
	if n := mentionJobs(t, f, "cancelled"); n != 2 {
		t.Errorf("%d jobs that email a mention were cancelled, want the 2 over the limit", n)
	}
	// A job that counted the email before the server's stop cut it off sends
	// it, and does not count it again, though the limit is used up.
	counted := mention("the last one", viewer.body.UserID)
	ranBefore()
	if _, err := f.admin.Exec(ctx, `UPDATE notification SET email_counted = true WHERE comment_id = $1`,
		uuidOf(t, counted)); err != nil {
		t.Fatal(err)
	}
	dueMentions(t, f, 10)
	if got := mentionEmailsTo(t, mail, viewerAddress); len(got) != 4 {
		t.Errorf("the viewer was emailed %d mentions, want 4, with the one that a stop cut off", len(got))
	}
	if n := mentionJobs(t, f, "cancelled"); n != 2 {
		t.Errorf("%d jobs that email a mention were cancelled, want still the 2 over the limit", n)
	}
	if n := mentionJobs(t, f, ""); n != 10 {
		t.Errorf("%d jobs that email a mention were enqueued, want 10", n)
	}
}

// TestMentionEmailsWithoutSMTP checks that an instance that sends no email
// emails no mention: the job of a mention of a member whose address is
// verified completes at once, without an error, and so without an attempt
// to send anything, and the notification stays as it was.
//
// Verifies: FR-COMMENT-02/AC3
func TestMentionEmailsWithoutSMTP(t *testing.T) {
	t.Parallel()
	f := newRolesFixture(t)
	startWorkers(t, f.s, f.d)
	owner, viewer := f.as["owner"], f.as["viewer"]
	if _, err := f.admin.Exec(context.Background(),
		`UPDATE "user" SET email_verified_at = now() WHERE email = 'as-viewer@example.com'`); err != nil {
		t.Fatal(err)
	}
	p := f.project(t, "")
	_, res := postMention(t, f.s.main, owner, p, f.node(t, p), mentioning(viewer.body.UserID))
	resultFrom(t, res)
	dueMentions(t, f, 1)
	if n := countRows(t, f.d, `SELECT count(*) FROM river_job WHERE kind = 'email_mention' AND state = 'completed'
		AND attempt = 1 AND errors IS NULL`); n != 1 {
		t.Errorf("%d jobs that email a mention completed at their first attempt without an error, want 1", n)
	}
	if got := notificationsOf(t, f.s.main, viewer); len(got) != 1 || got[0].ReadAt != nil {
		t.Errorf("the viewer's notifications are %+v, want the mention, unread", got)
	}
}
