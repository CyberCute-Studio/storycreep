package deploy

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

// documentedPublish is where docker-compose.yml publishes the server by
// default, which deploy/README.md documents.
const documentedPublish = "127.0.0.1:7777"

// TestComposeUp starts the published compose file as a user does on a clean
// machine, in a directory that holds nothing but the file, with the
// database password as its only setting, and checks that the instance comes
// up healthy and serves on the documented port (PRD FR-ADMIN-07 AC1), and
// that it reports the commit that the image was built from. Then it
// recreates the server's container on the same volumes, as an upgrade does,
// and checks that the instance serves again, with no public site, and then
// once more with STORYCREEP_PUBLIC_SITE on, when the same image serves the
// site from its binary (PRD FR-PUB-04 AC2, FR-PUB-01 AC3), with the demo and
// the tutorial, which §12.2 asks of v1's release.
//
// It runs the image that STORYCREEP_TEST_IMAGE names in place of the
// published one, and publishes the server on another port if something on
// this machine already listens on the documented one.
//
// Verifies: FR-ADMIN-07/AC1, FR-PUB-04/AC2, FR-PUB-01/AC3
func TestComposeUp(t *testing.T) {
	image := os.Getenv("STORYCREEP_TEST_IMAGE")
	if image == "" {
		t.Skip("STORYCREEP_TEST_IMAGE names no image to run docker-compose.yml with; CI's image job sets it")
	}
	dir := t.TempDir()
	b, err := os.ReadFile(filepath.Join(deployDir, "docker-compose.yml"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "docker-compose.yml"), b, 0o644); err != nil {
		t.Fatal(err)
	}

	// The password has characters that a URL would need escaped.
	password := "pw@/:#%?-" + rand.Text()
	env := append(cleanEnvironment(), "POSTGRES_PASSWORD="+password, "STORYCREEP_IMAGE="+image)
	publish := documentedPublish
	if ln, err := net.Listen("tcp", publish); err == nil {
		ln.Close()
	} else {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		publish = ln.Addr().String()
		ln.Close()
		t.Logf("%s is in use, so the server is published on %s", documentedPublish, publish)
		env = append(env, "STORYCREEP_PUBLISH="+publish)
	}

	project := "storycreep-test-" + strings.ToLower(rand.Text()[:8])
	// run runs docker compose until ctx ends, and returns its standard
	// output, which the test parses, without the warnings it writes to
	// standard error.
	run := func(ctx context.Context, args ...string) (string, error) {
		args = append([]string{"compose", "--project-name", project, "--project-directory", dir}, args...)
		cmd := exec.CommandContext(ctx, "docker", args...)
		cmd.Env = env
		// docker runs compose as a child process, which may hold the output
		// open after docker is killed.
		cmd.WaitDelay = 10 * time.Second
		var stdout, stderr bytes.Buffer
		cmd.Stdout, cmd.Stderr = &stdout, &stderr
		err := cmd.Run()
		if err != nil {
			err = fmt.Errorf("docker %s: %w\n%s%s", strings.Join(args, " "), errors.Join(err, ctx.Err()),
				stdout.Bytes(), stderr.Bytes())
		}
		return stdout.String(), err
	}
	// The test's commands end 2 minutes before go test's timeout, whose panic
	// would skip the cleanup and leave the project's containers and volumes
	// behind, so that the cleanup has those 2 minutes to remove them.
	ctx := context.Background()
	if deadline, ok := t.Deadline(); ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithDeadline(ctx, deadline.Add(-2*time.Minute))
		defer cancel()
	}
	compose := func(args ...string) (string, error) {
		return run(ctx, args...)
	}
	t.Cleanup(func() {
		if t.Failed() {
			logs, _ := run(context.Background(), "logs", "--no-color")
			t.Logf("the services' logs:\n%s", logs)
		}
		if _, err := run(context.Background(), "down", "--volumes", "--remove-orphans"); err != nil {
			t.Error(err)
		}
	})

	if _, err := compose("up", "--detach", "--wait", "--wait-timeout", "300"); err != nil {
		t.Fatal(err)
	}
	checkServing(t, "http://"+publish)
	checkHealthy(t, compose, "app", "db")
	checkVersion(ctx, t, "http://"+publish, image)

	// The server runs as the image's user, not root.
	out, err := compose("top", "app")
	if err != nil {
		t.Fatal(err)
	}
	if uid := uidOfTop(out); uid == "" || uid == "0" || uid == "root" {
		t.Errorf("the server runs as the user %q:\n%s", uid, out)
	}

	// An upgrade restarts the server on the volumes it has, and it applies
	// the migrations that are pending, here none.
	if _, err := compose("up", "--detach", "--wait", "--wait-timeout", "300", "--force-recreate", "app"); err != nil {
		t.Fatal(err)
	}
	checkServing(t, "http://"+publish)
	checkHealthy(t, compose, "app", "db")
	checkPublicSite(t, "http://"+publish, false)

	// The same image serves the public site once STORYCREEP_PUBLIC_SITE is
	// on, with no other change.
	env = append(env, "STORYCREEP_PUBLIC_SITE=on")
	if _, err := compose("up", "--detach", "--wait", "--wait-timeout", "300", "--force-recreate", "app"); err != nil {
		t.Fatal(err)
	}
	checkPublicSite(t, "http://"+publish, true)
}

// composePublicURL is the public URL of the published compose file's
// instance, STORYCREEP_PUBLIC_URL's default there, which the public site's
// absolute URLs name, whatever port the test publishes the server on.
const composePublicURL = "http://localhost:7777"

// checkPublicSite checks the public site of the instance at base: with on,
// the site's build that the image's binary embeds, served by the binary
// alone, as the image has no other program (TestImageRunsAsNonRootWithoutToolchain),
// at / and at the path of a page, with the instance's public URL in its
// canonical URLs and its sitemap, and no script, the tutorial from zero to a
// running Godot scene in both of the site's languages among them, and the
// demo's page and its script (PRD §12.2, exit criteria 2 and 3); without on,
// no page of the site, no demo, and a robots.txt that keeps crawlers out
// (PRD FR-PUB-04).
func checkPublicSite(t *testing.T, base string, on bool) {
	t.Helper()
	client := &http.Client{Timeout: 10 * time.Second}
	get := func(path string) (int, string) {
		t.Helper()
		res, err := client.Get(base + path)
		if err != nil {
			t.Fatalf("GET %s: %v", path, err)
		}
		body, err := io.ReadAll(res.Body)
		res.Body.Close()
		if err != nil {
			t.Fatalf("GET %s: %v", path, err)
		}
		return res.StatusCode, string(body)
	}
	status, robots := get("/robots.txt")
	if !on {
		if status != http.StatusOK || robots != "User-agent: *\nDisallow: /\n" {
			t.Errorf("GET /robots.txt: %d %q; want what keeps crawlers out of the instance", status, robots)
		}
		for _, path := range []string{"/features", "/docs/first-game", "/demo"} {
			if status, body := get(path); status != http.StatusNotFound {
				t.Errorf("GET %s: %d %s; want 404 with the public site off", path, status, body)
			}
		}
		return
	}
	if !strings.Contains(robots, "Sitemap: "+composePublicURL+"/sitemap.xml") {
		t.Errorf("GET /robots.txt: %d %q; want the sitemap of the instance's public URL", status, robots)
	}
	for _, path := range []string{"/", "/features", "/docs/first-game", "/cs/docs/first-game"} {
		canonical := composePublicURL + path
		status, body := get(path)
		if status != http.StatusOK || !strings.Contains(body, `<link rel="canonical" href="`+canonical+`">`) ||
			!strings.Contains(body, "<main") {
			t.Errorf("GET %s: %d; want the site's page, with the canonical URL %s:\n%s", path, status, canonical,
				body)
		}
		if strings.Contains(body, "<script src") || strings.Contains(body, `<script type="module"`) {
			t.Errorf("GET %s: the page loads a script", path)
		}
	}
	if status, body := get("/sitemap.xml"); status != http.StatusOK ||
		!strings.Contains(body, "<loc>"+composePublicURL+"/features</loc>") {
		t.Errorf("GET /sitemap.xml: %d %s", status, body)
	}

	// The demo's page has the demo's entry alone, which loads the editor.
	status, body := get("/demo")
	m := demoScriptRE.FindStringSubmatch(body)
	if status != http.StatusOK || m == nil {
		t.Fatalf("GET /demo: %d; want the demo's page, which loads its script:\n%s", status, body)
	}
	if status, _ := get(m[1]); status != http.StatusOK {
		t.Errorf("GET %s: %d; want the demo's script", m[1], status)
	}
}

// demoScriptRE matches the script that the demo's page loads.
var demoScriptRE = regexp.MustCompile(`<script type="module"[^>]* src="(/app/assets/demo-[^"]+\.js)"`)

// cleanEnvironment returns the process environment without the variables
// that would configure the instance or Docker Compose, so that the test
// starts the compose file with the settings it gives alone.
func cleanEnvironment() []string {
	var env []string
	for _, kv := range os.Environ() {
		name, _, _ := strings.Cut(kv, "=")
		upper := strings.ToUpper(name)
		if strings.HasPrefix(upper, "STORYCREEP_") || strings.HasPrefix(upper, "POSTGRES_") ||
			strings.HasPrefix(upper, "COMPOSE_") || strings.HasPrefix(upper, "PG") {
			continue
		}
		env = append(env, kv)
	}
	return env
}

// checkServing checks that the instance at base is ready and serves the
// tool's entry page at /, which is the web app's.
func checkServing(t *testing.T, base string) {
	t.Helper()
	client := &http.Client{Timeout: 10 * time.Second}
	for path, want := range map[string]string{"/readyz": `{"status":"ready"}`, "/": "<!doctype html>"} {
		res, err := client.Get(base + path)
		if err != nil {
			t.Errorf("GET %s: %v", path, err)
			continue
		}
		body, err := io.ReadAll(res.Body)
		res.Body.Close()
		if err != nil || res.StatusCode != http.StatusOK || !bytes.HasPrefix(body, []byte(want)) {
			t.Errorf("GET %s: %d %s, %v; want 200 and %s", path, res.StatusCode, body, err, want)
		}
	}
	checkBundle(t, client, base)
}

// entryScript is the script that the web app's entry page loads, which Vite
// names after a hash of its content.
var entryScript = regexp.MustCompile(`<script type="module" crossorigin src="(/app/assets/[^"]+\.js)"`)

// checkBundle checks that the image's binary embeds the web app's build,
// rather than the page that a binary built without it serves (package
// webassets, deploy/Dockerfile): its entry page holds a nonce of the
// response's Content-Security-Policy in place of the placeholder that the
// build writes, and loads its script, which the server serves for a year.
func checkBundle(t *testing.T, client *http.Client, base string) {
	t.Helper()
	res, err := client.Get(base + "/app/")
	if err != nil {
		t.Fatalf("GET /app/: %v", err)
	}
	body, err := io.ReadAll(res.Body)
	res.Body.Close()
	if err != nil || res.StatusCode != http.StatusOK {
		t.Fatalf("GET /app/: %d, %v", res.StatusCode, err)
	}
	m := regexp.MustCompile(`'nonce-([^']+)'`).FindStringSubmatch(res.Header.Get("Content-Security-Policy"))
	switch {
	case m == nil:
		t.Errorf("GET /app/: the Content-Security-Policy %q has no nonce", res.Header.Get("Content-Security-Policy"))
	case bytes.Contains(body, []byte("__STORYCREEP_CSP_NONCE__")) || !bytes.Contains(body, []byte(`nonce="`+m[1]+`"`)):
		t.Errorf("GET /app/: the page's nonces are not the response's, %s:\n%s", m[1], body)
	}
	script := entryScript.FindSubmatch(body)
	if script == nil {
		t.Fatalf("GET /app/: the page loads no script of the web app's build, as a binary built without it "+
			"does not:\n%s", body)
	}
	res, err = client.Get(base + string(script[1]))
	if err != nil {
		t.Fatalf("GET %s: %v", script[1], err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "text/javascript; charset=utf-8" ||
		res.Header.Get("Cache-Control") != "public, max-age=31536000, immutable" {
		t.Errorf("GET %s: %d, Content-Type %q, Cache-Control %q; want 200, the script, kept for a year", script[1],
			res.StatusCode, res.Header.Get("Content-Type"), res.Header.Get("Cache-Control"))
	}
}

// checkVersion checks that the instance at base reports, at /version, the
// versions of the published format that a release reads, exactly the real
// ones, whose schemas /schema/published holds, while no version's support
// window has ended (PRD §6.4), so that the image has no synthetic version of
// the tests' (PRD FR-DATA-03, plan item 77); and the
// commit that image was built from, which its revision label names. The
// build stamps the commit into the binary with -ldflags -X
// (deploy/Dockerfile), which go build ignores for a variable that does not
// exist, so a renamed variable would drop the commit without an error. An
// image built without STORYCREEP_COMMIT has no revision to compare. An image
// of a release, whose version label names it, as the release workflow builds
// it, reports that version too.
func checkVersion(ctx context.Context, t *testing.T, base, image string) {
	t.Helper()
	res, err := (&http.Client{Timeout: 10 * time.Second}).Get(base + "/version")
	if err != nil {
		t.Fatalf("GET /version: %v", err)
	}
	defer res.Body.Close()
	var v struct {
		Version         string `json:"version"`
		Commit          string `json:"commit"`
		PublishedSchema struct {
			Min int `json:"min"`
			Max int `json:"max"`
		} `json:"published_schema"`
	}
	if err := json.NewDecoder(res.Body).Decode(&v); err != nil || res.StatusCode != http.StatusOK {
		t.Fatalf("GET /version: %d, %v", res.StatusCode, err)
	}
	real := realSchemaVersions(t)
	if got := [2]int{v.PublishedSchema.Min, v.PublishedSchema.Max}; got != [2]int{real[0], real[len(real)-1]} {
		t.Errorf("/version declares the published format's versions %d–%d, and /schema/published holds %v", got[0],
			got[1], real)
	}
	out, err := exec.CommandContext(ctx, "docker", "image", "inspect", "--format",
		`{{index .Config.Labels "org.opencontainers.image.revision"}},{{index .Config.Labels "org.opencontainers.image.version"}}`,
		image).Output()
	if err != nil {
		t.Fatalf("docker image inspect %s: %v", image, err)
	}
	revision, version, _ := strings.Cut(strings.TrimSpace(string(out)), ",")
	if version != "" && v.Version != version {
		t.Errorf("/version reports the version %q, and the image's version label %q; want the same", v.Version, version)
	}
	if revision == "" {
		t.Logf("%s has no revision label, so its /version's commit is not checked", image)
		return
	}
	if v.Commit != revision {
		t.Errorf("/version reports the commit %q, and the image's revision label %q; want the same", v.Commit,
			revision)
	}
}

// realSchemaVersions returns the real versions of the published format, the
// oldest first: those whose JSON Schemas /schema/published holds, in a
// directory v<N> of each, N from 1, as package schemaversion's tests read
// them (realVersions).
func realSchemaVersions(t *testing.T) []int {
	t.Helper()
	entries, err := os.ReadDir(filepath.Join("..", "..", "..", "schema", "published"))
	if err != nil {
		t.Fatal(err)
	}
	versionDir := regexp.MustCompile(`^v([1-9][0-9]*)$`)
	var out []int
	for _, e := range entries {
		if m := versionDir.FindStringSubmatch(e.Name()); e.IsDir() && m != nil {
			n, _ := strconv.Atoi(m[1])
			out = append(out, n)
		}
	}
	slices.Sort(out)
	if len(out) == 0 {
		t.Fatal("/schema/published holds no version")
	}
	return out
}

// checkHealthy checks that the services that names lists, and no others,
// are running and healthy.
func checkHealthy(t *testing.T, compose func(...string) (string, error), names ...string) {
	t.Helper()
	out, err := compose("ps", "--all", "--format", "json")
	if err != nil {
		t.Fatal(err)
	}
	type service struct {
		Service, State, Health string
	}
	// Docker Compose writes one object per line, and before 2.21 an array.
	var services []service
	if json.Unmarshal([]byte(out), &services) != nil {
		services = nil
		for line := range strings.Lines(out) {
			var s service
			if err := json.Unmarshal([]byte(line), &s); err != nil {
				t.Fatalf("docker compose ps: %v\n%s", err, out)
			}
			services = append(services, s)
		}
	}
	healthy := map[string]bool{}
	for _, s := range services {
		healthy[s.Service] = s.State == "running" && s.Health == "healthy"
	}
	if len(healthy) != len(names) || slices.ContainsFunc(names, func(name string) bool { return !healthy[name] }) {
		t.Errorf("the services %q are not all running and healthy:\n%s", names, out)
	}
}

// uidOfTop returns the user of the first process that docker compose top
// lists, from its UID column.
func uidOfTop(out string) string {
	col := -1
	for line := range strings.Lines(out) {
		fields := strings.Fields(line)
		if col < 0 {
			for i, f := range fields {
				if f == "UID" {
					col = i
				}
			}
			continue
		}
		if col < len(fields) {
			return fields[col]
		}
	}
	return ""
}
