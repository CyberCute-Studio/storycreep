package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/blob/blobtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/webassets"
)

// modesPassword is the password of the accounts of TestServeModes.
const modesPassword = "a long password for the modes"

// The public URL of TestServeModes's hosted instance, which serves the
// public site, and the origin that the site's build writes its absolute
// URLs with, which the server replaces with its public URL as it serves the
// site: web/site/src/settings.ts's PUBLIC_ORIGIN, as httpserver's
// sitePlaceholderOrigin is, which TestSitePlaceholderOrigin checks.
const (
	modesHostedURL = "https://storycreep.example.com"
	siteOrigin     = "https://public-url.storycreep.invalid"
)

// client makes requests of a server that serve runs, at base.
type client struct {
	t    *testing.T
	base string
}

// answer is a server's answer.
type answer struct {
	status int
	header http.Header
	body   []byte
}

// do sends a request with body as JSON, if it is not nil, and header.
func (c client) do(method, path string, body any, header http.Header) answer {
	c.t.Helper()
	var r io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			c.t.Fatal(err)
		}
		r = bytes.NewReader(data)
	}
	req, err := http.NewRequest(method, c.base+path, r)
	if err != nil {
		c.t.Fatal(err)
	}
	for k, v := range header {
		req.Header[k] = v
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	// A redirect is an answer of its own.
	hc := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := hc.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(res.Body)
	if err != nil {
		c.t.Fatal(err)
	}
	return answer{res.StatusCode, res.Header, data}
}

// signIn signs in as email and returns the headers of the session's
// requests: its cookie, which the client sends whatever the scheme, as a
// proxy that terminates TLS does, and its CSRF token.
func (c client) signIn(email string) http.Header {
	c.t.Helper()
	res := c.do(http.MethodPost, "/api/v1/auth/login", map[string]string{"email": email, "password": modesPassword},
		nil)
	var body struct {
		CSRFToken string `json:"csrf_token"`
	}
	if err := json.Unmarshal(res.body, &body); res.status != http.StatusOK || err != nil {
		c.t.Fatalf("sign in as %s: %d %s", email, res.status, res.body)
	}
	var cookie string
	for _, v := range res.header.Values("Set-Cookie") {
		if ck, err := http.ParseSetCookie(v); err == nil && strings.Contains(ck.Name, "sc_session") {
			cookie = ck.Name + "=" + ck.Value
		}
	}
	if cookie == "" {
		c.t.Fatalf("sign in as %s: no session cookie", email)
	}
	return http.Header{"Cookie": {cookie}, "X-CSRF-Token": {body.CSRFToken}}
}

// projectLimit returns the limit of the projects of the first workspace of
// the session's account, and whether it has one.
func (c client) projectLimit(session http.Header) (int64, bool) {
	c.t.Helper()
	res := c.do(http.MethodGet, "/api/v1/workspaces", nil, session)
	var list struct {
		Items []struct {
			ID string `json:"id"`
		} `json:"items"`
	}
	if err := json.Unmarshal(res.body, &list); res.status != http.StatusOK || err != nil || len(list.Items) == 0 {
		c.t.Fatalf("the account's workspaces: %d %s", res.status, res.body)
	}
	res = c.do(http.MethodGet, "/api/v1/workspaces/"+list.Items[0].ID+"/usage", nil, session)
	var usage struct {
		Projects struct {
			Limit *int64 `json:"limit"`
		} `json:"projects"`
	}
	if err := json.Unmarshal(res.body, &usage); res.status != http.StatusOK || err != nil {
		c.t.Fatalf("the workspace's usage: %d %s", res.status, res.body)
	}
	if usage.Projects.Limit == nil {
		return 0, false
	}
	return *usage.Projects.Limit, true
}

// TestServeModes boots the server, as serve does, in each mode, on a
// database of its own, and checks the differences between the modes that
// docs/configuration.md's capabilities document (PRD FR-ADMIN-01 AC2):
// the public site, which hosted mode serves at / and self-hosted mode does
// not, showing the tool's sign-in screen there and keeping crawlers out
// (FR-PUB-04); signup, open to anyone in hosted mode, and closed in
// self-hosted mode unless setup or STORYCREEP_SIGNUP opens it (FR-AUTH-01);
// and entitlements, a plan's limits on a hosted workspace, and none on a
// self-hosted one (FR-ENT-01).
//
// Verifies: FR-ADMIN-01/AC2
func TestServeModes(t *testing.T) {
	t.Parallel()
	siteIndex, err := fs.ReadFile(webassets.Site(), "index.html")
	if err != nil {
		t.Fatal(err)
	}
	// The site's home page as the hosted instance serves it.
	siteIndex = bytes.ReplaceAll(siteIndex, []byte(siteOrigin), []byte(modesHostedURL))
	for _, mode := range []string{"self-hosted", "hosted"} {
		t.Run(mode, func(t *testing.T) {
			t.Parallel()
			hosted := mode == "hosted"
			d := dbtest.Empty(t)
			env := migrateEnv(d, true)
			env["STORYCREEP_MODE"] = mode
			env["STORYCREEP_DATABASE_MAINTENANCE_URL"] = d.MaintenanceURL.Reveal()
			addr := freeAddr(t)
			env["STORYCREEP_HTTP_ADDR"], env["STORYCREEP_ADMIN_ADDR"] = addr, "off"
			if hosted {
				// Hosted mode requires https, email, and a bucket. The server
				// serves plain HTTP behind the proxy that the public URL names,
				// and the email that it queues goes nowhere in the test.
				s3 := blobtest.S3(t)
				env["STORYCREEP_PUBLIC_URL"] = modesHostedURL
				env["STORYCREEP_SMTP_URL"], env["STORYCREEP_SMTP_FROM"] = "smtp://smtp.example.com:587",
					"noreply@example.com"
				bucket := url.URL{Scheme: "s3", Host: net.JoinHostPort(s3.Host, strconv.Itoa(s3.Port)),
					Path: "/" + s3.Bucket, User: url.UserPassword(s3.AccessKeyID, s3.SecretAccessKey.Reveal()),
					RawQuery: url.Values{"region": {s3.Region}, "security": {string(config.S3None)}}.Encode()}
				env["STORYCREEP_ASSET_STORAGE"] = bucket.String()
			} else {
				env["STORYCREEP_ASSET_STORAGE"] = t.TempDir()
			}
			// Setup completes unattended, in either mode, with the owner and
			// the workspace, and chooses no signup policy, which is closed in
			// self-hosted mode, and which hosted mode does not read.
			env["STORYCREEP_SETUP_OWNER_EMAIL"] = "owner@example.com"
			env["STORYCREEP_SETUP_OWNER_NAME"] = "Owner"
			env["STORYCREEP_SETUP_OWNER_PASSWORD"] = modesPassword
			env["STORYCREEP_SETUP_WORKSPACE_NAME"] = "Harbour"
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			var stdout, stderr syncBuffer
			done := make(chan int, 1)
			go func() {
				done <- Run(ctx, []string{"serve"}, strings.NewReader(""), &stdout, &stderr, config.MapEnvironment(env))
			}()
			defer func() {
				cancel()
				select {
				case <-done:
				case <-time.After(time.Minute):
					t.Error("serve did not stop")
				}
			}()
			c := client{t: t, base: "http://" + addr}
			for deadline := time.Now().Add(2 * time.Minute); ; time.Sleep(50 * time.Millisecond) {
				if res, err := http.Get(c.base + "/readyz"); err == nil {
					res.Body.Close()
					if res.StatusCode == http.StatusOK {
						break
					}
				}
				if time.Now().After(deadline) {
					t.Fatalf("/readyz does not answer 200; the log:\n%s", stderr.String())
				}
			}

			// The public site.
			home := c.do(http.MethodGet, "/", nil, nil)
			site := home.status == http.StatusOK && bytes.Equal(home.body, siteIndex)
			entry := home.status == http.StatusOK &&
				strings.Contains(home.header.Get("Content-Security-Policy"), "'nonce-") &&
				home.header.Get("X-Robots-Tag") == "noindex"
			if site != hosted || entry == hosted {
				t.Errorf("GET /: status %d, the site's home page %t, the tool's entry page %t", home.status, site,
					entry)
			}
			robots := string(c.do(http.MethodGet, "/robots.txt", nil, nil).body)
			if closed := robots == "User-agent: *\nDisallow: /\n"; closed == hosted {
				t.Errorf("GET /robots.txt: %q", robots)
			}

			// Signup.
			res := c.do(http.MethodGet, "/api/v1/instance", nil, nil)
			var instance struct {
				SignupPolicy string `json:"signup_policy"`
			}
			want := map[bool]string{true: "open", false: "closed"}[hosted]
			if err := json.Unmarshal(res.body, &instance); err != nil || instance.SignupPolicy != want {
				t.Errorf("GET /api/v1/instance: %d %s; want the signup policy %s", res.status, res.body, want)
			}
			res = c.do(http.MethodPost, "/api/v1/auth/register", map[string]string{"email": "jo@example.com",
				"display_name": "Jo", "password": modesPassword}, nil)
			if wantStatus := map[bool]int{true: http.StatusAccepted, false: http.StatusForbidden}[hosted]; res.status !=
				wantStatus {
				t.Errorf("POST /api/v1/auth/register: %d %s; want %d", res.status, res.body, wantStatus)
			}

			// Entitlements: the projects of the workspace that setup created.
			session := c.signIn("owner@example.com")
			if limit, limited := c.projectLimit(session); limited != hosted || (hosted && limit <= 0) {
				t.Errorf("the workspace's projects: limit %d, limited %t; want a plan's limit in hosted mode alone",
					limit, limited)
			}
		})
	}
}
