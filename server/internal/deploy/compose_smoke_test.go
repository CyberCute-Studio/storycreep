package deploy

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/flow"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// smokeSession is a session of an account of a composeInstance, as its
// browser holds it: the session's cookie and its CSRF token.
type smokeSession struct {
	c      *composeInstance
	client *http.Client
	csrf   string
}

// call sends a request of the API with the session, whose body is body as
// JSON, unless it is nil, and returns the answer's body, which it decodes
// into out, unless that is nil. An answer of another status than want fails
// the test.
func (s *smokeSession) call(method, path string, body any, want int, out any) []byte {
	s.c.t.Helper()
	var payload io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			s.c.t.Fatal(err)
		}
		payload = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(s.c.ctx, method, s.c.base+path, payload)
	if err != nil {
		s.c.t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if s.csrf != "" {
		req.Header.Set("X-CSRF-Token", s.csrf)
	}
	res, err := s.client.Do(req)
	if err != nil {
		s.c.t.Fatal(err)
	}
	defer res.Body.Close()
	b, err := io.ReadAll(res.Body)
	if err != nil {
		s.c.t.Fatal(err)
	}
	if res.StatusCode != want {
		s.c.t.Fatalf("%s %s: %d %s; want %d", method, path, res.StatusCode, b, want)
	}
	if out != nil {
		if err := json.Unmarshal(b, out); err != nil {
			s.c.t.Fatalf("%s %s: %v\n%s", method, path, err, b)
		}
	}
	return b
}

// TestComposeSmoke is the smoke test of the published compose file (PRD
// FR-ADMIN-07 AC3), run with the image that STORYCREEP_TEST_IMAGE names,
// which CI's image job builds for each platform: an owner, whom unattended
// setup created, signs in, as the web app does, creates a project, writes a
// conversation of two nodes in it, publishes a release of it, and exports
// the release, whose files a game's runtime then plays from its entry to its
// ending. The web app's own way through these, from the docs, is the
// walkthrough's (web/app/walkthrough).
//
// Verifies: FR-ADMIN-07/AC3
func TestComposeSmoke(t *testing.T) {
	image := os.Getenv("STORYCREEP_TEST_IMAGE")
	if image == "" {
		t.Skip("STORYCREEP_TEST_IMAGE names no image to run the smoke test with; CI's image job sets it")
	}
	ctx := context.Background()
	if deadline, ok := t.Deadline(); ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithDeadline(ctx, deadline.Add(-2*time.Minute))
		defer cancel()
	}
	const email = "owner@example.com"
	password := "a smoke test " + rand.Text()
	c := startInstance(t, ctx, image, "STORYCREEP_SETUP_OWNER_EMAIL="+email, "STORYCREEP_SETUP_OWNER_NAME=Smoke Owner",
		"STORYCREEP_SETUP_OWNER_PASSWORD="+password, "STORYCREEP_SETUP_WORKSPACE_NAME=Smoke")

	// Sign in.
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	s := &smokeSession{c: c, client: &http.Client{Timeout: 30 * time.Second, Jar: jar}}
	var signedIn struct {
		CSRFToken string `json:"csrf_token"`
	}
	s.call(http.MethodPost, "/api/v1/auth/login", map[string]string{"email": email, "password": password},
		http.StatusOK, &signedIn)
	s.csrf = signedIn.CSRFToken

	// Create a project, with something to publish.
	var workspaces struct {
		Items []struct{ ID, Name string }
	}
	s.call(http.MethodGet, "/api/v1/workspaces", nil, http.StatusOK, &workspaces)
	if len(workspaces.Items) != 1 || workspaces.Items[0].Name != "Smoke" {
		t.Fatalf("the owner's workspaces are %+v, want the one that setup named", workspaces.Items)
	}
	var project struct{ ID string }
	s.call(http.MethodPost, "/api/v1/workspaces/"+workspaces.Items[0].ID+"/projects",
		map[string]string{"name": "Harbour"}, http.StatusCreated, &project)
	base := "/api/v1/projects/" + project.ID
	board, quay, gate := ids.Encode(ids.Board, ids.New()), ids.Encode(ids.Node, ids.New()), ids.Encode(ids.Node, ids.New())
	choice := ids.Encode(ids.Connection, ids.New())
	paragraph := func(text string) map[string]any {
		return map[string]any{"type": "doc", "content": []any{map[string]any{"type": "paragraph",
			"content": []any{map[string]any{"type": "text", "text": text}}}}}
	}
	var commands []map[string]any
	add := func(kind string, payload map[string]any) {
		commands = append(commands, map[string]any{"command_id": ids.New().String(), "type": kind, "payload": payload})
	}
	add("board.create", map[string]any{"id": board, "name": "Harbour"})
	add("node.create", map[string]any{"id": quay, "board_id": board, "type": "element", "kind": "narration", "title": "Quay",
		"position": map[string]int{"x": 0, "y": 0}, "text": paragraph("The boats come in.")})
	add("node.create", map[string]any{"id": gate, "board_id": board, "type": "element", "kind": "narration", "title": "Gate",
		"position": map[string]int{"x": 400, "y": 0}, "text": paragraph("The gate is open."), "is_ending": true})
	add("connection.create", map[string]any{"id": choice, "from_node_id": quay, "to_node_id": gate,
		"label": paragraph("Go ashore")})
	add("board.set_entry_node", map[string]any{"id": board, "node_id": quay})
	add("project.update_settings", map[string]any{"entry": map[string]string{"board_id": board, "node_id": quay}})
	s.call(http.MethodPost, base+"/commands", map[string]any{"commands": commands}, http.StatusOK, nil)

	// Publish.
	var report struct {
		Seq      int64             `json:"seq"`
		Findings []json.RawMessage `json:"findings"`
	}
	s.call(http.MethodGet, base+"/validation", nil, http.StatusOK, &report)
	if len(report.Findings) != 0 {
		t.Errorf("the validation finds %s, want nothing", report.Findings)
	}
	var release struct{ ID, Version, Status string }
	s.call(http.MethodPost, base+"/snapshots", map[string]any{"version": "0.1.0", "note": "The smoke test's release",
		"acknowledged_seq": report.Seq, "acknowledged_warnings": []any{}}, http.StatusAccepted, &release)
	for deadline := time.Now().Add(2 * time.Minute); release.Status != "ready"; time.Sleep(time.Second) {
		s.call(http.MethodGet, base+"/snapshots/"+release.ID, nil, http.StatusOK, &release)
		if release.Status == "failed" || time.Now().After(deadline) {
			t.Fatalf("the release's build ended as %s", release.Status)
		}
	}

	// Export, and play what a game reads.
	archive := s.call(http.MethodGet, base+"/snapshots/"+release.ID+"/export", nil, http.StatusOK, nil)
	files, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil {
		t.Fatalf("the export is no zip: %v", err)
	}
	snapshot, err := flow.Load(files)
	if err != nil {
		t.Fatal(err)
	}
	game := flow.New(snapshot, true)
	game.Start("", "")
	if got := game.Text(); got != "The boats come in." {
		t.Errorf("the game starts with %q, want the entry's text", got)
	}
	if got, want := game.Choices(), []flow.Choice{{ID: choice, Text: "Go ashore"}}; !slices.Equal(got, want) {
		t.Fatalf("the game offers %+v, want %+v", got, want)
	}
	game.Choose(choice)
	if got := game.Text(); got != "The gate is open." || !game.IsFinished() {
		t.Errorf("the game comes to %q, finished: %t; want the ending's text", got, game.IsFinished())
	}
}
