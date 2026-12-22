package httpserver

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/account"
	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/jobs"
)

const registerPath = "/api/v1/auth/register"

// readyServer returns a ready server with the configuration of env, on a new
// database whose first-run setup has completed, as registering needs, and
// the database.
func readyServer(t *testing.T, env map[string]string) (*server, *dbtest.Database) {
	t.Helper()
	s, d := pendingServer(t, env)
	d.MarkSetUp(t)
	return s, d
}

// pendingServer is readyServer, on a database whose first-run setup is
// pending. Its job queue enqueues the server's jobs, and runs none.
func pendingServer(t testing.TB, env map[string]string) (*server, *dbtest.Database) {
	t.Helper()
	d := dbtest.New(t)
	suiteLog.remember(d.AdminURL.Password().Reveal(), d.AppURL.Password().Reveal(),
		d.MaintenanceURL.Password().Reveal())
	return serverOn(t, d, env), d
}

// serverOn returns a server, ready, on the database d, whatever its
// first-run setup's state. Its job queue enqueues the server's jobs, and runs
// none. A test's server logs to the package's log (suiteLog); a benchmark's
// logs nothing, and stops send from remembering secrets
// (secretLog.benchmarking), so that a benchmark times what the server does.
func serverOn(t testing.TB, d *dbtest.Database, env map[string]string) *server {
	t.Helper()
	logger := suiteLogger()
	if _, ok := t.(*testing.B); ok {
		suiteLog.benchmarking.Store(true)
		logger = slog.New(slog.DiscardHandler)
	}
	s := newServer(loadConfig(t, env), logger)
	t.Cleanup(func() { _ = s.assets.Storage().Close() })
	db := d.Open(t)
	s.ready.db.Store(db)
	q, err := jobs.Open(context.Background(), db, config.DatabaseURL{}, jobs.Options{Registry: s.serverJobs()})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(q.Close)
	s.queue.queue.Store(q)
	s.ready.setPhase(phaseReady)
	// The hub closes its sockets, and its LISTEN connection, before the
	// database closes.
	t.Cleanup(func() { _ = s.hub.Shutdown(context.Background()) })
	return s
}

// send sends a request with body, as JSON unless contentType says
// otherwise, and the header.
func send(h http.Handler, method, path string, body []byte, contentType string, header http.Header) response {
	r := httptest.NewRequest(method, path, bytes.NewReader(body))
	maps.Copy(r.Header, header)
	if contentType == "" {
		contentType = "application/json"
	}
	r.Header.Set("Content-Type", contentType)
	suiteLog.rememberRequest(r.Header, body)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	suiteLog.rememberResponse(w.Header(), w.Body.Bytes())
	return response{status: w.Code, header: w.Header(), body: w.Body.Bytes()}
}

// dropCounts removes from h the RateLimit headers that count the client's
// requests, which change from one request to the next, whatever the request
// holds.
func dropCounts(h http.Header) {
	h.Del(remainingHeader)
	h.Del(resetHeader)
}

// registration returns the JSON body of a registration.
func registration(t *testing.T, email, displayName, password string) []byte {
	t.Helper()
	b, err := json.Marshal(map[string]string{"email": email, "display_name": displayName, "password": password})
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// countAccounts returns how many accounts the database has.
func countAccounts(t *testing.T, d *dbtest.Database) int {
	t.Helper()
	var n int
	if err := d.Admin(t).QueryRow(context.Background(), `SELECT count(*) FROM "user"`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// TestRegisterHidesExistingAccounts checks, in hosted mode, that registering
// an address that has an account answers exactly as registering a new one
// does, and creates no second account, nor changes the first.
//
// Verifies: FR-AUTH-01/AC1
func TestRegisterHidesExistingAccounts(t *testing.T) {
	t.Parallel()
	s, d := readyServer(t, map[string]string{"STORYCREEP_MODE": "hosted",
		"STORYCREEP_PUBLIC_URL": "https://storycreep.example.com"})
	header := http.Header{"Accept-Language": {"en"}}
	created := send(s.main, http.MethodPost, registerPath,
		registration(t, "jo@example.com", "Jo", "correct horse battery staple"), "", header)
	if created.status != http.StatusAccepted || len(created.body) != 0 {
		t.Fatalf("a new address: %d %s", created.status, created.body)
	}
	var before string
	admin := d.Admin(t)
	if err := admin.QueryRow(context.Background(), `SELECT "user"::text FROM "user"`).Scan(&before); err != nil {
		t.Fatal(err)
	}
	again := send(s.main, http.MethodPost, registerPath,
		registration(t, "JO@example.com", "Mallory", "another long password"), "", header)
	if again.status != created.status || !bytes.Equal(again.body, created.body) {
		t.Errorf("an address that has an account: %d %s, and a new one: %d %s", again.status, again.body,
			created.status, created.body)
	}
	for _, h := range []http.Header{created.header, again.header} {
		h.Del(requestIDHeader)
		dropCounts(h)
	}
	if !maps.EqualFunc(created.header, again.header, slices.Equal) {
		t.Errorf("the headers differ: %v and %v", created.header, again.header)
	}
	var after string
	if err := admin.QueryRow(context.Background(), `SELECT "user"::text FROM "user"`).Scan(&after); err != nil {
		t.Fatalf("the accounts after the second registration: %v", err)
	}
	if after != before {
		t.Errorf("the account was %s, and is %s", before, after)
	}
}

// TestRegisterWeakPassword checks that a password that is too short, or one
// of the most common passwords, is refused with an error of the password
// field, which says why, and that no account is created.
//
// Verifies: FR-AUTH-01/AC2
func TestRegisterWeakPassword(t *testing.T) {
	t.Parallel()
	s, d := readyServer(t, map[string]string{"STORYCREEP_SIGNUP": "open"})
	for _, c := range []struct {
		password, reason, message string
	}{
		{"elevenchars", "too_short", "The password must have at least 12 characters."},
		{"Unbelievable", "common", "The password is one of the most common passwords."},
	} {
		res := send(s.main, http.MethodPost, registerPath, registration(t, "jo@example.com", "Jo", c.password), "",
			http.Header{"Accept-Language": {"en"}})
		var env struct {
			Error struct {
				Code    api.Code `json:"code"`
				Message string   `json:"message"`
				Details struct {
					Reason string        `json:"reason"`
					Errors []api.Problem `json:"errors"`
				} `json:"details"`
			} `json:"error"`
		}
		if err := json.Unmarshal(res.body, &env); err != nil {
			t.Fatalf("%q: %v: %s", c.password, err, res.body)
		}
		e := env.Error
		if res.status != http.StatusUnprocessableEntity || e.Code != api.CodeWeakPassword ||
			e.Message != c.message || e.Details.Reason != c.reason || len(e.Details.Errors) != 1 ||
			e.Details.Errors[0].Location != "body.password" || e.Details.Errors[0].Message == "" {
			t.Errorf("%q: %d %s", c.password, res.status, res.body)
		}
		if strings.Contains(string(res.body), c.password) {
			t.Errorf("%q: the answer repeats the password: %s", c.password, res.body)
		}
	}
	if n := countAccounts(t, d); n != 0 {
		t.Errorf("%d accounts, want none", n)
	}
}

// TestRegisterInvalidFields checks that an email address or a display name
// that is not valid is refused with validation_failed, at its field, and
// that no account is created.
func TestRegisterInvalidFields(t *testing.T) {
	t.Parallel()
	s, d := readyServer(t, map[string]string{"STORYCREEP_SIGNUP": "open"})
	for _, c := range []struct {
		email, displayName, location string
	}{
		{"Jo <jo@example.com>", "Jo", "body.email"},
		{"jo", "Jo", "body.email"},
		{"jo@example.com", "  ", "body.display_name"},
		{"jo@example.com", "Jo\u0007", "body.display_name"},
		{"jo@example.com", strings.Repeat("x", 101), "body.display_name"},
	} {
		res := send(s.main, http.MethodPost, registerPath,
			registration(t, c.email, c.displayName, "correct horse battery staple"), "", nil)
		var locations []string
		if errs, ok := res.details(t)["errors"].([]any); ok {
			for _, e := range errs {
				if m, ok := e.(map[string]any); ok {
					locations = append(locations, m["location"].(string))
				}
			}
		}
		if res.status != http.StatusUnprocessableEntity || res.code() != api.CodeValidationFailed ||
			!slices.Contains(locations, c.location) {
			t.Errorf("%q, %q: %d %s; want validation_failed at %s", c.email, c.displayName, res.status, res.body,
				c.location)
		}
	}
	if n := countAccounts(t, d); n != 0 {
		t.Errorf("%d accounts, want none", n)
	}
}

// TestRegisterInternationalAddress checks that the route takes the addresses
// outside ASCII that the account package takes, so that the format check of
// its schema, which runs first, refuses none of them, and that the document
// gives the field the format of such addresses, idn-email.
func TestRegisterInternationalAddress(t *testing.T) {
	t.Parallel()
	s, d := readyServer(t, map[string]string{"STORYCREEP_SIGNUP": "open"})
	addresses := []string{"žofie@example.com", "jo@bücher.example", "用户@例子.广告"}
	for _, email := range addresses {
		res := send(s.main, http.MethodPost, registerPath,
			registration(t, email, "Jo", "correct horse battery staple"), "", nil)
		if res.status != http.StatusAccepted {
			t.Errorf("%q: %d %s", email, res.status, res.body)
		}
	}
	if n := countAccounts(t, d); n != len(addresses) {
		t.Errorf("%d accounts, want %d", n, len(addresses))
	}
	schema := s.main.OpenAPI().Components.Schemas.Map()["RegisterBody"]
	if schema == nil || schema.Properties["email"] == nil || schema.Properties["email"].Format != "idn-email" {
		t.Error("the document does not give the email field the format idn-email")
	}
}

// TestRegisterRefusedByPolicy checks that with the closed signup policy,
// self-hosted mode's default, registration answers 403 signup_closed, and
// with the invite policy 403 invite_required, whatever the request holds,
// and creates no account.
//
// Verifies: FR-AUTH-01/AC3
func TestRegisterRefusedByPolicy(t *testing.T) {
	t.Parallel()
	valid := registration(t, "jo@example.com", "Jo", "correct horse battery staple")
	payloads := []struct {
		name, contentType string
		body              []byte
	}{
		{"a valid registration", "", valid},
		{"no body", "", nil},
		{"malformed JSON", "", []byte("{")},
		{"an unknown field", "", []byte(`{"email": "jo@example.com", "role": "owner"}`)},
		{"a weak password", "", registration(t, "jo@example.com", "Jo", "short")},
		{"an invalid address", "", registration(t, "jo", "Jo", "correct horse battery staple")},
		{"another media type", "text/plain", valid},
		{"a body too large", "", bytes.Repeat([]byte(" "), api.DefaultMaxBodyBytes+1)},
	}
	for _, c := range []struct {
		env  map[string]string
		want api.Code
	}{
		{nil, api.CodeSignupClosed},
		{map[string]string{"STORYCREEP_SIGNUP": "closed"}, api.CodeSignupClosed},
		{map[string]string{"STORYCREEP_SIGNUP": "invite"}, api.CodeInviteRequired},
	} {
		s, d := readyServer(t, c.env)
		for _, p := range payloads {
			res := send(s.main, http.MethodPost, registerPath, p.body, p.contentType, nil)
			if res.status != http.StatusForbidden || res.code() != c.want {
				t.Errorf("%v, %s: %d %s; want 403 %s", c.env, p.name, res.status, res.body, c.want)
			}
		}
		if n := countAccounts(t, d); n != 0 {
			t.Errorf("%v: %d accounts, want none", c.env, n)
		}
	}
}

// TestNoEndpointReturnsPasswordHash registers an account, checks that its
// password's hash is an argon2id hash, and then requests every route of both
// listeners, the registration's again included, and checks that no answer
// holds the hash, its salt, or its key, in its body or its headers. Each
// request is made with a new session of the account, and its CSRF token, so
// that a route that needs a signed-in user answers as it does for one, and
// with the metrics token. Each sign-in, and the request made with its
// session, comes from a client address of its own, which a trusted proxy
// forwards, so that the sign-ins, one for each route, do not use up the rate
// limit of one address, however many routes there are. A route that later
// items add is requested too, so an item that adds a route that answers only
// with other credentials, or with a body of its own, requests it so here.
//
// Verifies: FR-AUTH-01/AC4
func TestNoEndpointReturnsPasswordHash(t *testing.T) {
	t.Parallel()
	s, d := readyServer(t, map[string]string{"STORYCREEP_SIGNUP": "open",
		"STORYCREEP_METRICS_TOKEN": testMetricsToken, "STORYCREEP_TRUSTED_PROXIES": "192.0.2.1"})
	body := registration(t, "jo@example.com", "Jo", "correct horse battery staple")
	if res := send(s.main, http.MethodPost, registerPath, body, "", nil); res.status != http.StatusAccepted {
		t.Fatalf("register: %d %s", res.status, res.body)
	}
	var hash string
	if err := d.Admin(t).QueryRow(context.Background(), `SELECT password_hash FROM "user"`).Scan(&hash); err != nil {
		t.Fatal(err)
	}
	parts := strings.Split(hash, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		t.Fatalf("the password's hash %q is not an argon2id hash", hash)
	}
	secrets := map[string]string{"the hash": hash, "the salt": parts[4], "the key": parts[5]}
	for _, name := range []string{"salt", "key"} {
		raw, err := base64.RawStdEncoding.DecodeString(secrets["the "+name])
		if err != nil {
			t.Fatal(err)
		}
		secrets["the "+name+" in hexadecimal"] = hex.EncodeToString(raw)
		secrets["the "+name+" in padded base64"] = base64.StdEncoding.EncodeToString(raw)
		secrets["the "+name+" in URL base64"] = base64.RawURLEncoding.EncodeToString(raw)
		secrets["the raw "+name] = string(raw)
	}

	// The bodies of the routes that take another body than a registration's,
	// so that they answer as they do when they succeed, or, for a password
	// change, as they do without changing the hash.
	bodies := map[string][]byte{
		loginPath:    credentials(t, "jo@example.com", "correct horse battery staple"),
		passwordPath: passwordChange(t, "not the password at all", "a brand new passphrase"),
	}
	requested := 0
	for name, m := range map[string]*api.Mux{"main": s.main, "admin": s.admin} {
		var routes []api.Route
		if err := m.Walk(func(r api.Route) error {
			routes = append(routes, r)
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		for _, r := range routes {
			path := routeParam.ReplaceAllString(r.Pattern, "1")
			var reqBody []byte
			if r.Method != http.MethodGet {
				reqBody = body
				if b, ok := bodies[r.Pattern]; ok {
					reqBody = b
				}
			}
			client := newClient()
			header := signedInFrom(t, send(s.main, http.MethodPost, loginPath, credentials(t, "jo@example.com",
				testPassword), "", client)).header(true)
			header.Set("Authorization", "Bearer "+testMetricsToken)
			res := send(m, r.Method, path, reqBody, "", with(header, client))
			requested++
			for what, v := range secrets {
				if bytes.Contains(res.body, []byte(v)) {
					t.Errorf("%s %s answers with %s in its body", name, r, what)
				}
				for k, values := range res.header {
					for _, hv := range values {
						if strings.Contains(hv, v) {
							t.Errorf("%s %s answers with %s in its %s header", name, r, what, k)
						}
					}
				}
			}
		}
	}
	if requested < 2 {
		t.Errorf("only %d routes were requested", requested)
	}
}

// TestRegisterBodyLimits checks that the limits that the OpenAPI document
// gives a registration's fields are the account package's.
func TestRegisterBodyLimits(t *testing.T) {
	s := newServer(loadConfig(t, nil), slog.New(slog.DiscardHandler))
	schema := s.main.OpenAPI().Components.Schemas.Map()["RegisterBody"]
	if schema == nil {
		t.Fatal("the document has no RegisterBody")
	}
	for field, want := range map[string]int{
		"email":        account.MaxEmailLength,
		"display_name": account.MaxDisplayNameLength,
		"password":     account.MaxPasswordLength,
	} {
		p := schema.Properties[field]
		if p == nil || p.MaxLength == nil || *p.MaxLength != want {
			t.Errorf("%s: the document's maxLength is not %d", field, want)
		}
	}
}

// accountPath is the path of the signed-in account's own settings.
const accountPath = "/api/v1/auth/account"

// accountOf returns what a request made with si reads of its account.
func accountOf(t *testing.T, s *server, si signedIn) accountBody {
	t.Helper()
	res := send(s.main, http.MethodGet, accountPath, nil, "", si.header(false))
	if res.status != http.StatusOK {
		t.Fatalf("GET %s: %d %s", accountPath, res.status, res.body)
	}
	var b accountBody
	if err := json.Unmarshal(res.body, &b); err != nil {
		t.Fatal(err)
	}
	return b
}

// TestAccountLocale checks the locale that a user prefers: the account has
// none at first; setting one stores the locale of the catalog that it asks
// for, which every later read of the account returns, as a page that loads
// again reads it, and which the account's email is written in; the empty
// string sets none again; a body without the field changes nothing; and a
// locale that is not a tag, or that no catalog matches, is refused at its
// field, and changes nothing. A change needs the session's CSRF token.
//
// Verifies: FR-I18N-02/AC1
func TestAccountLocale(t *testing.T) {
	t.Parallel()
	s, d := readyServer(t, openSignup)
	newAccount(t, s.main, "jo@example.com")
	si := signIn(t, s.main, "jo@example.com")
	stored := func() string {
		t.Helper()
		var locale *string
		if err := d.Admin(t).QueryRow(context.Background(), `SELECT locale FROM "user" WHERE email = $1`,
			"jo@example.com").Scan(&locale); err != nil {
			t.Fatal(err)
		}
		if locale == nil {
			return "<null>"
		}
		return *locale
	}
	patch := func(body string, csrf bool) response {
		t.Helper()
		return send(s.main, http.MethodPatch, accountPath, []byte(body), "", si.header(csrf))
	}

	if got, want := accountOf(t, s, si), (accountBody{ID: si.body.UserID, Email: "jo@example.com",
		DisplayName: "Jo", Shortcuts: account.Shortcuts{}, MentionEmails: true}); !reflect.DeepEqual(got, want) {
		t.Fatalf("GET %s: %+v, want %+v", accountPath, got, want)
	}
	if res := patch(`{"locale":"en-US"}`, true); res.status != http.StatusOK {
		t.Fatalf("PATCH en-US: %d %s", res.status, res.body)
	}
	if got := accountOf(t, s, si).Locale; got != "en" || stored() != "en" {
		t.Errorf("after en-US: locale %q, stored %q, want en", got, stored())
	}
	if res := patch(`{}`, true); res.status != http.StatusOK || stored() != "en" {
		t.Errorf("PATCH {}: %d %s, stored %q, want en", res.status, res.body, stored())
	}
	for _, body := range []string{`{"locale":"not a tag"}`, `{"locale":"tlh"}`} {
		res := patch(body, true)
		if got := problems(t, res); !slices.Equal(got, []string{"body.locale"}) || stored() != "en" {
			t.Errorf("PATCH %s: problems at %v, stored %q", body, got, stored())
		}
	}
	if res := patch(`{"locale":""}`, false); res.status != http.StatusForbidden ||
		res.code() != api.CodeCSRFFailed || stored() != "en" {
		t.Errorf("PATCH without the CSRF token: %d %s, stored %q", res.status, res.body, stored())
	}
	res := patch(`{"locale":""}`, true)
	var cleared accountBody
	if res.status != http.StatusOK || json.Unmarshal(res.body, &cleared) != nil || cleared.Locale != "" ||
		stored() != "<null>" {
		t.Errorf("PATCH the empty locale: %d %s, stored %q", res.status, res.body, stored())
	}

	for _, method := range []string{http.MethodGet, http.MethodPatch} {
		if res := send(s.main, method, accountPath, []byte(`{}`), "", nil); res.status != http.StatusUnauthorized ||
			res.code() != api.CodeUnauthenticated {
			t.Errorf("%s %s signed out: %d %s", method, accountPath, res.status, res.body)
		}
	}
}

// TestAccountShortcuts checks the keyboard shortcuts that a user remapped,
// which the account keeps, so that they follow the user to every device: the
// account has none at first; a change sets the keys of the commands that it
// names, which every later read returns in their canonical form; a change of
// another command is merged with them, and a reset takes a command's away,
// of one that has none too; and a change that sets and resets one command,
// or whose shortcuts are not of their shape, or that would leave the account
// more than 256 commands with keys of their own, is refused at its field,
// and changes nothing, the locale that it sets with them included. A change
// needs the session's CSRF token, and a signed-out request is refused.
func TestAccountShortcuts(t *testing.T) {
	t.Parallel()
	s, d := readyServer(t, openSignup)
	newAccount(t, s.main, "jo@example.com")
	si := signIn(t, s.main, "jo@example.com")
	// canon returns the JSON text data in one form, of sorted keys, so that
	// the database's text of a value compares with the API's.
	canon := func(data []byte) string {
		t.Helper()
		var v any
		if err := json.Unmarshal(data, &v); err != nil {
			t.Fatalf("%s: %v", data, err)
		}
		out, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		return string(out)
	}
	// stored returns the account's stored shortcuts, and its locale.
	stored := func() (string, string) {
		t.Helper()
		var shortcuts []byte
		var locale *string
		if err := d.Admin(t).QueryRow(context.Background(), `SELECT shortcuts, locale FROM "user" WHERE email = $1`,
			"jo@example.com").Scan(&shortcuts, &locale); err != nil {
			t.Fatal(err)
		}
		if locale == nil {
			return canon(shortcuts), "<null>"
		}
		return canon(shortcuts), *locale
	}
	// shortcutsOf returns the text of the shortcuts of an answer with the
	// account, as the server wrote it.
	shortcutsOf := func(res response) string {
		t.Helper()
		var b struct {
			Shortcuts json.RawMessage `json:"shortcuts"`
		}
		if err := json.Unmarshal(res.body, &b); err != nil || b.Shortcuts == nil {
			t.Fatalf("%d %s: no shortcuts (%v)", res.status, res.body, err)
		}
		var out bytes.Buffer
		if err := json.Compact(&out, b.Shortcuts); err != nil {
			t.Fatal(err)
		}
		return out.String()
	}
	get := func() string {
		t.Helper()
		res := send(s.main, http.MethodGet, accountPath, nil, "", si.header(false))
		if res.status != http.StatusOK {
			t.Fatalf("GET %s: %d %s", accountPath, res.status, res.body)
		}
		return shortcutsOf(res)
	}
	patch := func(body string, csrf bool) response {
		t.Helper()
		return send(s.main, http.MethodPatch, accountPath, []byte(body), "", si.header(csrf))
	}
	// change sends body, which the server takes, and checks that the
	// answer, every later read, and the database hold want.
	change := func(body, want string) {
		t.Helper()
		res := patch(body, true)
		if res.status != http.StatusOK {
			t.Fatalf("PATCH %s: %d %s", body, res.status, res.body)
		}
		if got := shortcutsOf(res); got != want {
			t.Errorf("PATCH %s answered\n%s\nwant\n%s", body, got, want)
		}
		if got := get(); got != want {
			t.Errorf("after PATCH %s, GET has\n%s\nwant\n%s", body, got, want)
		}
		if got, _ := stored(); got != canon([]byte(want)) {
			t.Errorf("after PATCH %s, the database holds\n%s\nwant\n%s", body, got, want)
		}
	}
	// refused sends body, which the server refuses with problems at want,
	// and checks that it changed nothing.
	refused := func(body string, want ...string) {
		t.Helper()
		beforeShortcuts, beforeLocale := stored()
		res := patch(body, true)
		if got := problems(t, res); !slices.Equal(got, want) {
			t.Errorf("PATCH %s: problems at %q, want %q", body, got, want)
		}
		if gotShortcuts, gotLocale := stored(); gotShortcuts != beforeShortcuts || gotLocale != beforeLocale {
			t.Errorf("PATCH %s changed the account to %s, locale %s, from %s, locale %s", body, gotShortcuts,
				gotLocale, beforeShortcuts, beforeLocale)
		}
	}

	if got := get(); got != `{}` {
		t.Errorf("GET of a new account has the shortcuts %s, want {}", got)
	}
	// Two commands, of which false modifiers are left out, and platforms
	// put in the order of their enum.
	change(`{"shortcuts":{"palette.open":[{"key":"p","ctrl":true,"mod":false,"platforms":["linux","mac"]},`+
		`{"key":"k","mod":true}],"canvas.tidy_board":[{"key":"1","code":"Digit1","shift":"held"}]}}`,
		`{"canvas.tidy_board":[{"key":"1","code":"Digit1","shift":"held"}],`+
			`"palette.open":[{"key":"p","ctrl":true,"platforms":["mac","linux"]},{"key":"k","mod":true}]}`)
	// Another command, without a key, is merged with them.
	change(`{"shortcuts":{"play.start":[]}}`,
		`{"canvas.tidy_board":[{"key":"1","code":"Digit1","shift":"held"}],`+
			`"palette.open":[{"key":"p","ctrl":true,"platforms":["mac","linux"]},{"key":"k","mod":true}],`+
			`"play.start":[]}`)
	// A reset, of a command that has no keys of its own too, and a change of
	// a command's keys, which replace those that it had.
	change(`{"reset_shortcuts":["palette.open","never.remapped"],"shortcuts":{"play.start":[{"key":"?","shift":"any"},`+
		`{"key":"F5","mod":true,"ctrl":true}]}}`,
		`{"canvas.tidy_board":[{"key":"1","code":"Digit1","shift":"held"}],`+
			`"play.start":[{"key":"?","shift":"any"},{"key":"F5","mod":true,"ctrl":true}]}`)
	// A body without either, or of null, changes nothing.
	change(`{}`, `{"canvas.tidy_board":[{"key":"1","code":"Digit1","shift":"held"}],`+
		`"play.start":[{"key":"?","shift":"any"},{"key":"F5","mod":true,"ctrl":true}]}`)
	change(`{"shortcuts":null,"reset_shortcuts":null}`, `{"canvas.tidy_board":[{"key":"1","code":"Digit1",`+
		`"shift":"held"}],"play.start":[{"key":"?","shift":"any"},{"key":"F5","mod":true,"ctrl":true}]}`)

	const at = "body.shortcuts.canvas.tidy_board"
	refused(`{"shortcuts":{"play.start":[{"key":"p"}]},"reset_shortcuts":["canvas.tidy_board","play.start"]}`,
		"body.reset_shortcuts[1]")
	for _, id := range []string{"canvas", "Canvas.tidy", "canvas.tidy-board", "canvas..tidy", ".canvas.tidy",
		"canvas.tidy.", "canvas._tidy", "canvas.tidy1", "palette." + strings.Repeat("o", 57)} {
		refused(fmt.Sprintf(`{"shortcuts":{%q:[]}}`, id), "body.shortcuts."+id)
		refused(fmt.Sprintf(`{"reset_shortcuts":["play.start",%q]}`, id), "body.reset_shortcuts[1]")
	}
	refused(`{"shortcuts":{"canvas.tidy_board":[{"key":"a"},{"key":"b"},{"key":"c"},{"key":"d"},{"key":"e"}]}}`, at)
	refused(`{"shortcuts":{"canvas.tidy_board":null}}`, at)
	// Each key as JSON writes it in a string: no letter but a to z, of any
	// script or case, no digit but 0 to 9, no white space, no control or
	// format character, one character or a key's name.
	for _, key := range []string{``, `A`, `ab`, ` `, `\u00a0`, `\u00e9`, `\u0436`, `\u0663`, `\t`, `\u0000`,
		`\u200b`, `\u00ad`, `Tab`, `F13`, `arrowleft`, `Space`} {
		refused(fmt.Sprintf(`{"shortcuts":{"canvas.tidy_board":[{"key":"a"},{"key":"%s"}]}}`, key), at+"[1].key")
	}
	for _, binding := range []string{`{"key":"!","code":"Digit1"}`, `{"key":"2","code":"Digit1"}`,
		`{"key":"a","code":"KeyA"}`, `{"key":"1","code":""}`} {
		refused(`{"shortcuts":{"canvas.tidy_board":[`+binding+`]}}`, at+"[0].code")
	}
	refused(`{"shortcuts":{"canvas.tidy_board":[{"key":"a","platforms":["mac","amiga"]}]}}`, at+"[0].platforms[1]")
	refused(`{"shortcuts":{"canvas.tidy_board":[{"key":"a","platforms":["mac","mac"]}]}}`, at+"[0].platforms")
	refused(`{"shortcuts":{"canvas.tidy_board":[{"key":"a","platforms":[]}]}}`, at+"[0].platforms")
	refused(`{"shortcuts":{"canvas.tidy_board":[{"key":"a","shift":"always"}]}}`, at+"[0].shift")
	refused(`{"shortcuts":{"canvas.tidy_board":[{"key":"a","alt":true}]}}`, at+"[0].alt")
	refused(`{"shortcuts":{"canvas.tidy_board":[{"key":"t","mod":true},{"key":"t","mod":true,"ctrl":false}]}}`,
		at+"[1]")
	refused(`{"shortcuts":{"canvas.tidy_board":[{"key":"t","platforms":["mac","linux"]},`+
		`{"key":"u"},{"key":"t","platforms":["linux","mac"]}]}}`, at+"[2]")
	// The locale and the shortcuts of one change are one: a problem of
	// either changes neither.
	refused(`{"locale":"cs","shortcuts":{"canvas.tidy_board":[{"key":"A"}]}}`, at+"[0].key")
	refused(`{"locale":"tlh","shortcuts":{"canvas.tidy_board":[{"key":"t"}]}}`, "body.locale")
	refused(`{"locale":"tlh","shortcuts":{"canvas.tidy_board":[{"key":"A"}]}}`, "body.locale", at+"[0].key")

	// At most 256 commands, after the change: the account has 2.
	commands := func(from, n int) string {
		parts := make([]string, n)
		for i := range parts {
			parts[i] = fmt.Sprintf(`"bulk.%c%c":[]`, 'a'+(from+i)/26, 'a'+(from+i)%26)
		}
		return "{" + strings.Join(parts, ",") + "}"
	}
	refused(`{"shortcuts":`+commands(0, 257)+`}`, "body.shortcuts")
	refused(`{"shortcuts":`+commands(0, 255)+`}`, "body.shortcuts")
	if res := patch(`{"shortcuts":`+commands(0, 254)+`}`, true); res.status != http.StatusOK {
		t.Fatalf("PATCH 254 commands more: %d %s", res.status, res.body)
	}
	refused(`{"locale":"cs","shortcuts":`+commands(254, 1)+`}`, "body.shortcuts")
	// A reset makes room for a command that the same change sets.
	if res := patch(`{"reset_shortcuts":["play.start"],"shortcuts":`+commands(254, 1)+`}`, true); res.status !=
		http.StatusOK {
		t.Errorf("PATCH a command in place of another: %d %s", res.status, res.body)
	}
	var count int
	if err := d.Admin(t).QueryRow(context.Background(), `SELECT count(*) FROM "user", jsonb_object_keys(shortcuts)
		WHERE email = $1`, "jo@example.com").Scan(&count); err != nil || count != account.MaxShortcutCommands {
		t.Errorf("the account has %d commands with keys of their own (%v), want %d", count, err,
			account.MaxShortcutCommands)
	}

	before, _ := stored()
	if res := patch(`{"reset_shortcuts":["canvas.tidy_board"]}`, false); res.status != http.StatusForbidden ||
		res.code() != api.CodeCSRFFailed {
		t.Errorf("PATCH without the CSRF token: %d %s", res.status, res.body)
	}
	if after, _ := stored(); after != before {
		t.Errorf("PATCH without the CSRF token changed the shortcuts to %s", after)
	}
	for _, method := range []string{http.MethodGet, http.MethodPatch} {
		if res := send(s.main, method, accountPath, []byte(`{"reset_shortcuts":["canvas.tidy_board"]}`), "",
			nil); res.status != http.StatusUnauthorized || res.code() != api.CodeUnauthenticated {
			t.Errorf("%s %s signed out: %d %s", method, accountPath, res.status, res.body)
		}
	}
}
