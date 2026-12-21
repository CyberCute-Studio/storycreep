package notification

import (
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/richtext"
)

// publicURL returns the configuration's public URL of v.
func publicURL(t *testing.T, v string) config.PublicURL {
	t.Helper()
	cfg, err := config.Load(config.Options{Env: config.MapEnvironment(map[string]string{
		"STORYCREEP_PUBLIC_URL": v, "STORYCREEP_DATABASE_URL": "postgres://storycreep@localhost/storycreep",
		"STORYCREEP_ASSET_STORAGE": t.TempDir()})})
	if err != nil {
		t.Fatal(err)
	}
	return cfg.PublicURL
}

// TestMentionEmail checks the text of a mention's email (PRD FR-COMMENT-02,
// plan note N146): its recipient's address alone, a subject and a body in
// the locale of the row, the source locale for one that the server has no
// catalog of, which name who mentioned the recipient, or a former member,
// and the project, and hold the preview and the links of the notification
// centre and the account's settings, on the instance's host.
func TestMentionEmail(t *testing.T) {
	u := publicURL(t, "https://stories.example.com")
	row := queries.MentionToEmailRow{Email: "tomas@example.com", ProjectName: "Lighthouse",
		ActorName: pgtype.Text{String: "Hana", Valid: true}}
	for _, tc := range []struct {
		name, locale string
		former       bool
		subject      string
		body         []string
	}{
		{name: "English", locale: "en", subject: "Hana mentioned you in Lighthouse", body: []string{
			"Hello,\n\nHana mentioned you in a comment in the project Lighthouse, of Storycreep at stories.example.com:\n\n" +
				"@Tomas does the lighthouse exist yet?\n\n",
			"\n\nhttps://stories.example.com/app/notifications\n\n", "\n\nhttps://stories.example.com/app/account\n"}},
		{name: "a former member", locale: "en", former: true, subject: "A former member mentioned you in Lighthouse",
			body: []string{"\n\nA former member mentioned you in a comment in the project Lighthouse,"}},
		{name: "Czech", locale: "cs", subject: "Zmínka od uživatele Hana v projektu Lighthouse", body: []string{
			"Dobrý den,\n\nUživatel Hana vás zmínil v komentáři v projektu Lighthouse aplikace Storycreep na serveru " +
				"stories.example.com:\n\n@Tomas does the lighthouse exist yet?\n\n",
			"\n\nhttps://stories.example.com/app/notifications\n\n"}},
		{name: "a former member, in Czech", locale: "cs", former: true,
			subject: "Zmínka od bývalého člena v projektu Lighthouse",
			body:    []string{"Dobrý den,\n\nBývalý člen vás zmínil v komentáři"}},
		{name: "a locale without a catalog", locale: "xx-unknown", subject: "Hana mentioned you in Lighthouse"},
		{name: "no locale", locale: "", subject: "Hana mentioned you in Lighthouse"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := row
			r.Locale = pgtype.Text{String: tc.locale, Valid: tc.locale != ""}
			if tc.former {
				r.ActorName = pgtype.Text{}
			}
			msg := mentionEmail(u, r, "@Tomas does the lighthouse exist yet?")
			if msg.To.Address != "tomas@example.com" || msg.To.Name != "" {
				t.Errorf("the email goes to %v", msg.To)
			}
			if msg.Subject != tc.subject {
				t.Errorf("the subject is %q, want %q", msg.Subject, tc.subject)
			}
			for _, want := range tc.body {
				if !strings.Contains(msg.Body, want) {
					t.Errorf("the body lacks %q:\n%s", want, msg.Body)
				}
			}
			if strings.Contains(msg.Body, "{") || strings.Contains(msg.Subject, "{") {
				t.Errorf("an argument is left unformatted:\n%s\n%s", msg.Subject, msg.Body)
			}
		})
	}
}

// TestPreviewOf checks a comment's preview as its email holds it, as the
// centre derives it: each member whom it mentions by their name, and one
// whose account is deleted, whose name the names lack, as @….
func TestPreviewOf(t *testing.T) {
	tomas, former := ids.Encode(ids.User, ids.New()), ids.Encode(ids.User, ids.New())
	doc, err := richtext.Parse([]byte(`{"type":"doc","content":[{"type":"paragraph","content":[` +
		`{"type":"memberMention","attrs":{"id":"` + tomas + `"}},{"type":"text","text":" and "},` +
		`{"type":"memberMention","attrs":{"id":"` + former + `"}},` +
		`{"type":"text","text":", is the lamp lit?"}]}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if got := MembersOf(doc); len(got) != 2 || got[0] != tomas || got[1] != former {
		t.Fatalf("the comment mentions %v, want %s and %s", got, tomas, former)
	}
	got := previewOf(doc, map[string]string{tomas: "Tomas"})
	if want := "@Tomas and @…, is the lamp lit?"; got != want {
		t.Errorf("the preview is %q, want %q", got, want)
	}
}
