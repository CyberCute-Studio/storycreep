package deploy

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	stdimage "image"
	"image/color"
	"image/png"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// sampleArchive is the authoring export of the sample project, which the
// drill imports into the instance that it backs up.
var sampleArchive = filepath.Join("..", "sample", "the-lighthouse-keeper.zip")

// composeInstance is an instance that the published compose file runs, in a
// directory and a Compose project of its own.
type composeInstance struct {
	t       *testing.T
	ctx     context.Context
	dir     string
	project string
	env     []string
	base    string
}

// startInstance starts an instance of the published compose file with the
// image, published on a free port, with the settings of extra, and waits
// until it is healthy. Its containers and volumes are removed when the test
// ends.
func startInstance(t *testing.T, ctx context.Context, image string, extra ...string) *composeInstance {
	t.Helper()
	return startInstanceOf(t, ctx, image, []string{"docker-compose.yml"}, extra...)
}

// upArgs are the arguments of docker compose that start an instance, and
// wait until it is healthy.
var upArgs = []string{"up", "--detach", "--wait", "--wait-timeout", "300"}

// startInstanceOf starts an instance as startInstance does, in a directory
// that holds the files of the deploy directory that files names, which the
// settings of extra may choose among with COMPOSE_FILE, as a user does.
func startInstanceOf(t *testing.T, ctx context.Context, image string, files []string,
	extra ...string) *composeInstance {
	t.Helper()
	c := newInstanceOf(t, ctx, image, files, extra...)
	c.compose(upArgs...)
	return c
}

// newInstanceOf prepares an instance as startInstanceOf does, and removes its
// containers and volumes when the test ends, but does not start it, which
// docker compose with upArgs does.
func newInstanceOf(t *testing.T, ctx context.Context, image string, files []string,
	extra ...string) *composeInstance {
	t.Helper()
	dir := t.TempDir()
	for _, name := range files {
		b, err := os.ReadFile(filepath.Join(deployDir, name))
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name), b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	publish := ln.Addr().String()
	ln.Close()
	c := &composeInstance{t: t, ctx: ctx, dir: dir, project: "storycreep-drill-" + strings.ToLower(rand.Text()[:8]),
		base: "http://" + publish}
	c.env = append(cleanEnvironment(), "POSTGRES_PASSWORD=pw-"+rand.Text(), "STORYCREEP_IMAGE="+image,
		"STORYCREEP_PUBLISH="+publish)
	c.env = append(c.env, extra...)
	t.Cleanup(func() {
		if t.Failed() {
			logs, _ := c.run(context.Background(), nil, "logs", "--no-color")
			t.Logf("the services' logs of %s:\n%s", c.project, logs)
		}
		if _, err := c.run(context.Background(), nil, "down", "--volumes", "--remove-orphans"); err != nil {
			t.Error(err)
		}
	})
	return c
}

// run runs docker compose with args until ctx ends, with its standard output
// written to stdout, if set, and returns it otherwise.
func (c *composeInstance) run(ctx context.Context, stdout io.Writer, args ...string) (string, error) {
	args = append([]string{"compose", "--project-name", c.project, "--project-directory", c.dir}, args...)
	cmd := exec.CommandContext(ctx, "docker", args...)
	cmd.Env = c.env
	// In the instance's directory, as a user runs it, which COMPOSE_FILE's
	// relative paths are read from.
	cmd.Dir = c.dir
	cmd.WaitDelay = 10 * time.Second
	var out, errOut bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errOut
	if stdout != nil {
		cmd.Stdout = stdout
	}
	err := cmd.Run()
	if err != nil {
		err = fmt.Errorf("docker %s: %w\n%s%s", strings.Join(args, " "), errors.Join(err, ctx.Err()), out.Bytes(),
			errOut.Bytes())
	}
	return out.String(), err
}

// compose runs docker compose with args, and fails the test if it fails.
func (c *composeInstance) compose(args ...string) string {
	c.t.Helper()
	out, err := c.run(c.ctx, nil, args...)
	if err != nil {
		c.t.Fatal(err)
	}
	return out
}

// api sends a request of the API to the instance with the token, and
// returns the answer's status and body.
func (c *composeInstance) api(method, path, token, contentType string, body []byte) (int, []byte) {
	c.t.Helper()
	req, err := http.NewRequestWithContext(c.ctx, method, c.base+path, bytes.NewReader(body))
	if err != nil {
		c.t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	res, err := (&http.Client{Timeout: 30 * time.Second}).Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	b, err := io.ReadAll(res.Body)
	if err != nil {
		c.t.Fatal(err)
	}
	return res.StatusCode, b
}

// get returns the body of a GET of path with the token, which must answer
// 200.
func (c *composeInstance) get(path, token string) []byte {
	c.t.Helper()
	status, body := c.api(http.MethodGet, path, token, "", nil)
	if status != http.StatusOK {
		c.t.Fatalf("GET %s: %d %s", path, status, body)
	}
	return body
}

// drillPNG returns a small PNG image.
func drillPNG(t *testing.T) []byte {
	t.Helper()
	img := stdimage.NewRGBA(stdimage.Rect(0, 0, 5, 3))
	img.Set(1, 1, color.RGBA{R: 200, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// TestBackupRestoreDrill runs the backup and restore drill that the docs'
// page Backup and restore documents (web/site/src/content/docs/
// backup-and-restore.md), with the published compose file and the image that
// STORYCREEP_TEST_IMAGE names, as an operator does: it sets up an instance
// unattended, imports the sample project into it, uploads an image and
// publishes a release with an API token, backs it up with storycreep backup
// while it runs, through standard output, starts a second instance on
// volumes of its own, stops its server, restores the archive with storycreep
// restore from a read-only mount, starts it, and checks that it answers the
// same token with the same project, image, and release, and that
// storycreep doctor finds nothing wrong with it.
//
// Verifies: FR-DATA-05/AC1, FR-DATA-05/AC3, NFR-BAK-01, FR-ADMIN-06/AC2
func TestBackupRestoreDrill(t *testing.T) {
	image := os.Getenv("STORYCREEP_TEST_IMAGE")
	if image == "" {
		t.Skip("STORYCREEP_TEST_IMAGE names no image to run the drill with; CI's image job sets it")
	}
	ctx := context.Background()
	if deadline, ok := t.Deadline(); ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithDeadline(ctx, deadline.Add(-2*time.Minute))
		defer cancel()
	}
	sample, err := filepath.Abs(sampleArchive)
	if err != nil {
		t.Fatal(err)
	}
	const owner, slug = "owner@example.com", "drill"
	a := startInstance(t, ctx, image, "STORYCREEP_SETUP_OWNER_EMAIL="+owner,
		"STORYCREEP_SETUP_OWNER_NAME=Drill Owner", "STORYCREEP_SETUP_OWNER_PASSWORD=a drill of backups "+rand.Text(),
		"STORYCREEP_SETUP_WORKSPACE_NAME=Drill", "STORYCREEP_SETUP_WORKSPACE_SLUG="+slug)
	lines := strings.Fields(a.compose("run", "--rm", "-T", "-v", sample+":/seed/sample.zip:ro", "app", "import", owner,
		slug, "/seed/sample.zip"))
	if len(lines) == 0 {
		t.Fatal("the import printed no project's ID")
	}
	project := lines[len(lines)-1]
	token := strings.TrimSpace(a.compose("exec", "-T", "app", "storycreep", "create-token", "--scopes",
		"project:write,snapshot:write", owner, slug, "drill"))

	picture := drillPNG(t)
	status, body := a.api(http.MethodPost, "/api/v1/projects/"+project+"/assets", token, "image/png", picture)
	var asset struct{ ID string }
	if status != http.StatusCreated || json.Unmarshal(body, &asset) != nil {
		t.Fatalf("upload an image: %d %s", status, body)
	}
	var report struct {
		Seq      int64 `json:"seq"`
		Findings []struct {
			Code     string          `json:"code"`
			Severity string          `json:"severity"`
			EntityID string          `json:"entity_id"`
			Field    string          `json:"field,omitempty"`
			Target   json.RawMessage `json:"target,omitempty"`
		} `json:"findings"`
	}
	if err := json.Unmarshal(a.get("/api/v1/projects/"+project+"/validation", token), &report); err != nil {
		t.Fatal(err)
	}
	acks := []map[string]any{}
	for _, f := range report.Findings {
		if f.Severity != "warning" {
			continue
		}
		ack := map[string]any{"code": f.Code, "entity_id": f.EntityID}
		if f.Field != "" {
			ack["field"] = f.Field
		}
		if len(f.Target) > 0 && string(f.Target) != "null" {
			ack["target"] = f.Target
		}
		acks = append(acks, ack)
	}
	publish, err := json.Marshal(map[string]any{"version": "1.0.0", "note": "The drill's release",
		"acknowledged_seq": report.Seq, "acknowledged_warnings": acks})
	if err != nil {
		t.Fatal(err)
	}
	status, body = a.api(http.MethodPost, "/api/v1/projects/"+project+"/snapshots", token, "application/json", publish)
	var release struct{ ID, Status string }
	if status != http.StatusAccepted || json.Unmarshal(body, &release) != nil {
		t.Fatalf("publish a release: %d %s", status, body)
	}
	releasePath := "/api/v1/projects/" + project + "/snapshots/" + release.ID
	for deadline := time.Now().Add(2 * time.Minute); release.Status != "ready"; time.Sleep(time.Second) {
		if err := json.Unmarshal(a.get(releasePath, token), &release); err != nil {
			t.Fatal(err)
		}
		if release.Status == "failed" || time.Now().After(deadline) {
			t.Fatalf("the release's build ended as %s", release.Status)
		}
	}

	// The backup, while the instance runs, through standard output, as the
	// docs write it with a shell's redirection.
	archive := filepath.Join(t.TempDir(), "storycreep.backup")
	f, err := os.Create(archive)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.run(ctx, f, "exec", "-T", "app", "storycreep", "backup", "--output", "-"); err != nil {
		f.Close()
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	// The file is read by the restore's container, whose user is not this
	// machine's.
	if err := os.Chmod(archive, 0o644); err != nil {
		t.Fatal(err)
	}

	// The restore into a new instance, as the docs write it.
	b := startInstance(t, ctx, image)
	b.compose("stop", "app")
	b.compose("run", "--rm", "-v", archive+":/backup/storycreep.backup:ro", "app", "restore",
		"/backup/storycreep.backup")
	b.compose("up", "--detach", "--wait", "--wait-timeout", "300")

	for _, path := range []string{"/api/v1/projects/" + project, "/api/v1/projects/" + project + "/snapshots",
		releasePath, "/api/v1/projects/" + project + "/assets/" + asset.ID} {
		if before, after := a.get(path, token), b.get(path, token); !bytes.Equal(before, after) {
			t.Errorf("GET %s answers\n%s\nafter the restore, and\n%s\nbefore", path, after, before)
		}
	}
	if got := b.get("/api/v1/projects/"+project+"/assets/"+asset.ID+"/content", token); !bytes.Equal(got, picture) {
		t.Error("the restored instance serves another file of the image")
	}
	out, err := b.run(ctx, nil, "exec", "-T", "app", "storycreep", "doctor")
	if err != nil || !strings.Contains(out, "0 failed") {
		t.Errorf("storycreep doctor on the restored instance: %v\n%s", err, out)
	}
	backupChecked := false
	for line := range strings.Lines(out) {
		if fields := strings.Fields(line); len(fields) > 2 && fields[1] == "last" && fields[2] == "backup" {
			backupChecked = fields[0] == "OK"
		}
	}
	if !backupChecked {
		t.Errorf("doctor does not find the restored backup's time:\n%s", out)
	}
}
