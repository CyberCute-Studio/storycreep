package httpserver

import (
	"bytes"
	"encoding/base32"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/logging"
	"github.com/CyberCute-Studio/storycreep/server/internal/totp"
)

// The log of the package's tests (PRD NFR-SEC-14): every server that
// serverOn makes for a test, which is every server of a test on a database,
// logs at the debug level into one file, and TestMain greps it, once the
// tests have run, for every secret that the tests sent or were given
// (suiteLog), and for anything shaped as an API token or a password's hash.
// A benchmark's server logs nothing (secretLog.benchmarking).

// minSecretLength is the length below which a value is not remembered as a
// secret: the passwords that tests of the password policy send, which no
// account has, and the values that a test fills an ID with, are shorter,
// and would be found in a log as parts of its words.
const minSecretLength = 10

// secretFields are the fields of a request's or an answer's JSON that hold a
// secret, or a list of them: a password, a link's token, a token's secret, or
// an authenticator's, which its otpauth URI holds too, the secret of a
// sign-in's second step, an account's recovery codes, a session's CSRF token,
// and the secret key of a bucket that first-run setup chooses. An
// authenticator's code of 6 digits, which signs in once, is shorter than
// minSecretLength.
var secretFields = map[string]bool{
	"password": true, "current_password": true, "new_password": true, "token": true, "secret": true,
	"challenge": true, "recovery_codes": true, "csrf_token": true, "secret_access_key": true,
}

// linkSecret matches the token of a link that an answer holds, as the links
// that an instance admin gives out (account.LinkURL), in a URL's fragment:
// of a playtest link's, the secret alone, without the project's ID before it,
// which is none.
var linkSecret = regexp.MustCompile(`token=(?:prj_[0-9A-Z]+\.)?([A-Za-z0-9_-]{16,})`)

// secretShapes are what no log may hold, whoever's it is: an API token, as
// its prefix and a secret of its length make one (apitoken.Prefix), and a
// password's hash.
var secretShapes = regexp.MustCompile(`scp_[A-Za-z0-9_-]{32,}|\$argon2id\$`)

// suiteLog is the log of the package's tests.
var suiteLog = &secretLog{secrets: map[string]bool{}}

// secretLog is a log that remembers the secrets of the tests that write it.
type secretLog struct {
	mu sync.Mutex
	// file holds the log, from when TestMain opens it; a write before that,
	// as of a test that no TestMain runs, is dropped.
	file    *os.File
	secrets map[string]bool
	// benchmarking is set once a benchmark makes a server (serverOn), which
	// go test does after every test has run. A benchmark's server logs
	// nothing, and the requests' secrets are not remembered from then on, so
	// that a benchmark, which sends its requests through send, times the
	// server's work, not the decoding of every body that it sends and gets.
	benchmarking atomic.Bool
}

func (l *secretLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.file == nil {
		return len(p), nil
	}
	return l.file.Write(p)
}

// secretLogPattern names the files of the logs of the package's tests, in
// the temporary directory.
const secretLogPattern = "storycreep-httpserver-log-*.jsonl"

// staleSecretLog is the time since its last write after which a log of the
// package's tests is an earlier run's that died before TestMain checked and
// removed it, as at a timeout, a panic, or an interrupt.
const staleSecretLog = 24 * time.Hour

// open opens the log's file, in the temporary directory, and removes the
// stale logs of earlier runs (staleSecretLog).
func (l *secretLog) open() error {
	stale, _ := filepath.Glob(filepath.Join(os.TempDir(), secretLogPattern))
	for _, path := range stale {
		if info, err := os.Stat(path); err == nil && time.Since(info.ModTime()) > staleSecretLog {
			os.Remove(path)
		}
	}
	f, err := os.CreateTemp("", secretLogPattern)
	if err != nil {
		return err
	}
	l.mu.Lock()
	l.file = f
	l.mu.Unlock()
	return nil
}

// remember remembers values as secrets, but those shorter than
// minSecretLength.
func (l *secretLog) remember(values ...string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, v := range values {
		if len(v) >= minSecretLength {
			l.secrets[v] = true
		}
	}
}

// rememberRequest remembers the secrets that a request with header and body
// sends: its session's cookie and CSRF token, its API token, and the secret
// fields of its JSON.
func (l *secretLog) rememberRequest(header http.Header, body []byte) {
	if l.benchmarking.Load() {
		return
	}
	for _, c := range (&http.Request{Header: header}).Cookies() {
		l.remember(c.Value)
	}
	l.remember(header.Get(csrfHeader), strings.TrimPrefix(header.Get("Authorization"), "Bearer "))
	l.rememberJSON(body)
}

// rememberResponse remembers the secrets that an answer gives: the cookies
// that it sets, the secret fields of its JSON, and the tokens of the links
// that it holds.
func (l *secretLog) rememberResponse(header http.Header, body []byte) {
	if l.benchmarking.Load() {
		return
	}
	for _, c := range (&http.Response{Header: header}).Cookies() {
		l.remember(c.Value)
	}
	l.rememberJSON(body)
	for _, m := range linkSecret.FindAllSubmatch(body, -1) {
		l.remember(string(m[1]))
	}
}

// rememberJSON remembers the strings of the secret fields of b, and those of
// the lists that they hold, if it is JSON, at any depth.
func (l *secretLog) rememberJSON(b []byte) {
	var v any
	if json.Unmarshal(b, &v) != nil {
		return
	}
	var walk func(v any)
	walk = func(v any) {
		switch v := v.(type) {
		case map[string]any:
			for k, x := range v {
				if secretFields[k] {
					values, ok := x.([]any)
					if !ok {
						values = []any{x}
					}
					for _, value := range values {
						if s, ok := value.(string); ok {
							l.remember(s)
						}
					}
				}
				walk(x)
			}
		case []any:
			for _, x := range v {
				walk(x)
			}
		}
	}
	walk(v)
}

// check returns what the log's file holds of the secrets that it
// remembers, and of secretShapes, and closes and removes the file.
func (l *secretLog) check() ([]string, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.file == nil {
		return nil, nil
	}
	defer os.Remove(l.file.Name())
	defer l.file.Close()
	if _, err := l.file.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	log, err := io.ReadAll(l.file)
	if err != nil {
		return nil, err
	}
	return findSecrets(log, slices.Collect(func(yield func(string) bool) {
		for s := range l.secrets {
			if !yield(s) {
				return
			}
		}
	})), nil
}

// findSecrets returns, for each line of log that holds one of secrets or of
// secretShapes, its number and the line with each masked, as "<secret>", a
// run of the line's bytes that one secret or more cover, so that no part of
// a secret that holds, or overlaps, another is printed.
// Every secret is at least minSecretLength long, so the lines are searched
// for each secret's first bytes alone, which an index of them finds, rather
// than for every secret in turn. A secret is found as it is, byte for byte:
// one that the log writes escaped, as JSON escapes a quotation mark, a
// backslash, or a control character, or percent-encoded, in a URL, is not.
func findSecrets(log []byte, secrets []string) []string {
	const key = 8
	index := map[string][]string{}
	for _, s := range secrets {
		if len(s) >= minSecretLength {
			index[s[:key]] = append(index[s[:key]], s)
		}
	}
	var out []string
	for n, line := range bytes.Split(log, []byte("\n")) {
		// secret holds, once a secret is found, whether each byte of the
		// line is one of a secret's.
		var secret []bool
		mark := func(from, to int) {
			if secret == nil {
				secret = make([]bool, len(line))
			}
			for i := from; i < to; i++ {
				secret[i] = true
			}
		}
		for i := 0; i+key <= len(line); i++ {
			for _, s := range index[string(line[i:i+key])] {
				if bytes.HasPrefix(line[i:], []byte(s)) {
					mark(i, i+len(s))
				}
			}
		}
		for _, m := range secretShapes.FindAllIndex(line, -1) {
			mark(m[0], m[1])
		}
		if secret == nil {
			continue
		}
		var masked strings.Builder
		for i, b := range line {
			switch {
			case !secret[i]:
				masked.WriteByte(b)
			case i == 0 || !secret[i-1]:
				masked.WriteString("<secret>")
			}
		}
		out = append(out, fmt.Sprintf("line %d: %s", n+1, masked.String()))
	}
	return out
}

// rememberConfigSecrets remembers the secrets of a configuration's
// variables vars: the passwords of its URLs, and the values of its tokens,
// passwords, and DSNs.
func rememberConfigSecrets(vars map[string]string) {
	for k, v := range vars {
		if u, err := url.Parse(v); err == nil && u.User != nil {
			if p, ok := u.User.Password(); ok {
				suiteLog.remember(p)
			}
		}
		for _, suffix := range []string{"_TOKEN", "_PASSWORD", "_DSN", "_SECRET"} {
			if strings.HasSuffix(k, suffix) {
				suiteLog.remember(v)
			}
		}
	}
}

// suiteLogger returns a logger that writes to the package's log at the debug
// level.
func suiteLogger() *slog.Logger {
	return logging.New(suiteLog, slog.LevelDebug)
}

// TestLogsHoldNoSecrets checks the grep of the log of the package's tests
// (TestMain): that it finds a secret that a test sent, and an API token and
// a password's hash that no test did, and masks them in what it reports, the
// whole of a secret that holds another too; and that a server's log at the
// debug level, of signing up, signing in, making an API token and using it,
// being refused with a token that is no token's, changing the password,
// setting up two-factor authentication, signing in with a recovery code, and
// signing out, holds none of their secrets, nor those of its configuration,
// its metrics token and its SMTP server's password (NFR-SEC-14). The test
// reads what the server logs as it handles a request, the logger that it
// swaps in; what the components that newServer gave the package's log write,
// as the realtime hub and the snapshots, goes there, and TestMain greps it
// for these secrets too, which send remembers, as it greps the log of every
// test of the package.
//
// Verifies: NFR-SEC-14
func TestLogsHoldNoSecrets(t *testing.T) {
	t.Parallel()
	const sent = "a-secret-that-a-test-sent"
	log := []byte(`{"msg":"request"}` + "\n" + `{"msg":"x","v":"a-secret-that-a-test-sent!"}` + "\n" +
		`{"msg":"y","v":"scp_` + strings.Repeat("Z", 43) + `","h":"$argon2id$v=19"}` + "\n" +
		`{"msg":"z","v":"abcdefghijKLMNOP"}` + "\n")
	got := findSecrets(log, []string{sent, "short", "abcdefghij", "abcdefghijKLMNOP"})
	want := []string{`line 2: {"msg":"x","v":"<secret>!"}`, `line 3: {"msg":"y","v":"<secret>","h":"<secret>v=19"}`,
		`line 4: {"msg":"z","v":"<secret>"}`}
	if !slices.Equal(got, want) {
		t.Errorf("findSecrets = %q, want %q", got, want)
	}

	var l secretLog
	l.secrets = map[string]bool{}
	logger, buf := newTestLog()
	s, _ := readyServer(t, map[string]string{"STORYCREEP_METRICS_TOKEN": testMetricsToken,
		"STORYCREEP_SMTP_URL": "smtp://mailer:smtp-password-0123@127.0.0.1:1", "STORYCREEP_SMTP_FROM": testSMTPFrom,
		"STORYCREEP_SIGNUP": "open"})
	s.log = logger
	l.remember(testMetricsToken, "smtp-password-0123")
	do := func(method, path string, body []byte, header http.Header) response {
		l.rememberRequest(header, body)
		res := call(s.main, method, path, body, header)
		l.rememberResponse(res.header, res.body)
		return res
	}
	if res := do(http.MethodPost, registerPath, registration(t, "secrets@example.com", "Jo", testPassword),
		nil); res.status != http.StatusAccepted {
		t.Fatalf("register: %d %s", res.status, res.body)
	}
	si := signedInFrom(t, do(http.MethodPost, loginPath, credentials(t, "secrets@example.com", testPassword), nil))
	ws := personalWorkspace(t, s.main, si).ID
	tok := createdToken(t, do(http.MethodPost, workspaceTokensPath(ws), tokenRequest(t, "project:read"),
		si.header(true)))
	do(http.MethodGet, workspacesPath+"/"+ws, nil, bearer(tok.Secret))
	do(http.MethodGet, workspacesPath+"/"+ws, nil, bearer("scp_"+strings.Repeat("A", 43)))
	do(http.MethodPost, loginPath, credentials(t, "secrets@example.com", "not the password at all"), nil)
	const newPassword = "a new password, longer still"
	si = signedInFrom(t, do(http.MethodPost, "/api/v1/auth/password", jsonBody(t, map[string]string{
		"current_password": testPassword, "new_password": newPassword}), si.header(true)))
	var setup twoFactorSetupBody
	if res := do(http.MethodPost, twoFactorSetupPath, nil, si.header(true)); res.status != http.StatusOK ||
		json.Unmarshal(res.body, &setup) != nil {
		t.Fatalf("set up two-factor authentication: %d %s", res.status, res.body)
	}
	key, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(setup.Secret)
	if err != nil {
		t.Fatal(err)
	}
	var enabled twoFactorEnabledBody
	if res := do(http.MethodPost, twoFactorPath, jsonBody(t, map[string]string{"current_password": newPassword,
		"code": totp.Code(key, totp.Step(time.Now()))}), si.header(true)); res.status != http.StatusOK ||
		json.Unmarshal(res.body, &enabled) != nil || len(enabled.RecoveryCodes) == 0 {
		t.Fatalf("turn on two-factor authentication: %d %s", res.status, res.body)
	}
	challenge := challengeFrom(t, do(http.MethodPost, loginPath, credentials(t, "secrets@example.com", newPassword),
		nil))
	si = signedInFrom(t, do(http.MethodPost, loginCodePath, jsonBody(t, map[string]string{"challenge": challenge,
		"code": enabled.RecoveryCodes[0]}), nil))
	do(http.MethodPost, "/api/v1/auth/logout", nil, si.header(true))
	for what, value := range map[string]string{"the token's": tok.Secret, "the password": testPassword,
		"the authenticator's": setup.Secret, "the second step's": challenge,
		"the first recovery code": enabled.RecoveryCodes[0],
		"the last recovery code":  enabled.RecoveryCodes[len(enabled.RecoveryCodes)-1]} {
		if !l.secrets[value] {
			t.Errorf("the test did not remember %s, of %d secrets", what, len(l.secrets))
		}
	}
	if !strings.Contains(buf.String(), `"route":"/api/v1/workspaces/{workspace_id}/tokens"`) {
		t.Fatalf("the server's log holds no request: %s", buf.String())
	}
	var secrets []string
	for s := range l.secrets {
		secrets = append(secrets, s)
	}
	if found := findSecrets([]byte(buf.String()), secrets); len(found) > 0 {
		t.Errorf("the server's log holds secrets:\n%s", strings.Join(found, "\n"))
	}
}
