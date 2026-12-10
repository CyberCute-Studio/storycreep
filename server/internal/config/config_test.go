package config

import (
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/netip"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"golang.org/x/text/language"

	"github.com/CyberCute-Studio/storycreep/server/internal/entitlements"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
)

// TestMain clears the libpq environment variables and points PGPASSFILE at an
// empty file before the tests run. pgx reads the database URLs with them, and
// with the user's password file, so a developer's PGSERVICE, for one, would
// make every configuration here invalid, and a password from either would
// become the password of a URL that has none. It cannot use dbtest.Run, which
// does the same, because dbtest imports this package.
func TestMain(m *testing.M) {
	for _, kv := range os.Environ() {
		if name, _, _ := strings.Cut(kv, "="); strings.HasPrefix(name, "PG") {
			os.Unsetenv(name)
		}
	}
	os.Setenv("PGPASSFILE", os.DevNull)
	os.Exit(m.Run())
}

const testURL = "https://storycreep.example.com"

// testMetricsToken is a valid STORYCREEP_METRICS_TOKEN.
const testMetricsToken = "Zm9vYmFyYmF6cXV4LTAxMjM0NTY3ODk="

// testDatabaseURL is a valid STORYCREEP_DATABASE_URL, and testDatabaseShown
// is how the configuration shows it.
const (
	testDatabaseURL   = "postgres://storycreep:pw-s3cr3t@db:5432/storycreep"
	testDatabaseShown = "postgres://storycreep:" + secret.Redacted + "@db:5432/storycreep"
)

// testSMTPURL and testSMTPFrom are a valid STORYCREEP_SMTP_URL and
// STORYCREEP_SMTP_FROM, and testS3URL a valid STORYCREEP_ASSET_STORAGE of a
// bucket, which hosted mode requires.
const (
	testSMTPURL  = "smtp://storycreep:pw-s3cr3t@smtp.example.com:587"
	testSMTPFrom = "Storycreep <noreply@example.com>"
	testS3URL    = "s3://AKIAEXAMPLE:s3-s3cr3t@s3.example.com/storycreep"
)

// withRequired returns env with valid values for the required keys it does
// not set, and, in hosted mode, for the keys that the mode requires.
func withRequired(env map[string]string) map[string]string {
	out := map[string]string{"STORYCREEP_PUBLIC_URL": testURL, "STORYCREEP_DATABASE_URL": testDatabaseURL}
	if env["STORYCREEP_MODE"] == "hosted" {
		out["STORYCREEP_SMTP_URL"], out["STORYCREEP_SMTP_FROM"] = testSMTPURL, testSMTPFrom
		out["STORYCREEP_ASSET_STORAGE"] = testS3URL
	}
	maps.Copy(out, env)
	return out
}

func mustLoad(t *testing.T, env map[string]string) *Config {
	t.Helper()
	c, err := Load(Options{Env: MapEnvironment(env)})
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	return c
}

// loadProblems loads a configuration that must be invalid and returns its
// problems.
func loadProblems(t *testing.T, opts Options) []Problem {
	t.Helper()
	c, err := Load(opts)
	var cerr *Error
	if !errors.As(err, &cerr) {
		t.Fatalf("Load returned %v, %v; want an *Error", c, err)
	}
	if c != nil {
		t.Errorf("Load returned a configuration together with an error")
	}
	return cerr.Problems
}

func problemKeys(problems []Problem) []string {
	var keys []string
	for _, p := range problems {
		keys = append(keys, p.Key)
	}
	return keys
}

func entry(t *testing.T, c *Config, key string) Entry {
	t.Helper()
	for _, e := range c.Entries() {
		if e.Key == key {
			return e
		}
	}
	t.Fatalf("no entry for %s", key)
	return Entry{}
}

func TestDefaults(t *testing.T) {
	c := mustLoad(t, withRequired(nil))
	if c.PublicURL.String() != testURL || !c.PublicURL.HTTPS() {
		t.Errorf("PublicURL = %v", c.PublicURL)
	}
	if c.LogLevel != slog.LevelInfo {
		t.Errorf("LogLevel = %v, want info", c.LogLevel)
	}
	if c.Capabilities != modeCapabilities(modeSelfHosted) {
		t.Errorf("Capabilities = %+v, want the self-hosted defaults", c.Capabilities)
	}
	if c.File() != "" || len(c.Warnings()) != 0 {
		t.Errorf("File() = %q, Warnings() = %q; want neither", c.File(), c.Warnings())
	}
	want := []Entry{
		{"STORYCREEP_MODE", "self-hosted", SourceDefault},
		{"STORYCREEP_PUBLIC_URL", testURL, SourceEnvironment},
		{"STORYCREEP_PUBLIC_SITE", "off", SourceDefault},
		{"STORYCREEP_SIGNUP", "", SourceUnset},
		{"STORYCREEP_INSTANCE_ADMIN_ACCESS", "off", SourceDefault},
		{"STORYCREEP_WORKSPACE_LIMITS", "", SourceUnset},
		{"STORYCREEP_SMTP_URL", "", SourceUnset},
		{"STORYCREEP_SMTP_FROM", "", SourceUnset},
		{"STORYCREEP_ASSET_STORAGE", "", SourceUnset},
		{"STORYCREEP_ASSET_MAX_BYTES", "10485760", SourceDefault},
		{"STORYCREEP_IMPORT_MAX_BYTES", "2147483648", SourceDefault},
		{"STORYCREEP_WORKSPACE_DELETION_GRACE", "720h", SourceDefault},
		{"STORYCREEP_AUDIT_RETENTION_DAYS", "365", SourceDefault},
		{"STORYCREEP_SETUP_OWNER_EMAIL", "", SourceUnset},
		{"STORYCREEP_SETUP_OWNER_NAME", "", SourceUnset},
		{"STORYCREEP_SETUP_OWNER_PASSWORD", "", SourceUnset},
		{"STORYCREEP_SETUP_WORKSPACE_NAME", "", SourceUnset},
		{"STORYCREEP_SETUP_WORKSPACE_SLUG", "", SourceUnset},
		{"STORYCREEP_SETUP_SIGNUP", "", SourceUnset},
		{"STORYCREEP_SETUP_SMTP_URL", "", SourceUnset},
		{"STORYCREEP_SETUP_SMTP_FROM", "", SourceUnset},
		{"STORYCREEP_SETUP_ASSET_STORAGE", "", SourceUnset},
		{"STORYCREEP_SESSION_IDLE_TIMEOUT", "720h", SourceDefault},
		{"STORYCREEP_SESSION_LIFETIME", "2160h", SourceDefault},
		{"STORYCREEP_DEFAULT_LOCALE", "en", SourceDefault},
		{"STORYCREEP_DATABASE_URL", testDatabaseShown, SourceEnvironment},
		{"STORYCREEP_DATABASE_ADMIN_URL", "", SourceUnset},
		{"STORYCREEP_DATABASE_MAINTENANCE_URL", "", SourceUnset},
		{"STORYCREEP_HTTP_ADDR", ":8080", SourceDefault},
		{"STORYCREEP_TRUSTED_PROXIES", "", SourceUnset},
		{"STORYCREEP_ADMIN_ADDR", "127.0.0.1:9090", SourceDefault},
		{"STORYCREEP_METRICS_TOKEN", "", SourceUnset},
		{"STORYCREEP_LOG_LEVEL", "info", SourceDefault},
		{"STORYCREEP_OTLP_TRACES_URL", "", SourceUnset},
		{"STORYCREEP_ERROR_REPORTING_DSN", "", SourceUnset},
	}
	if c.TracesURL != "" || c.ErrorReportingDSN.IsSet() {
		t.Errorf("TracesURL %q, ErrorReportingDSN set %v; want tracing and error reporting off by default",
			c.TracesURL, c.ErrorReportingDSN.IsSet())
	}
	if c.HTTPAddr != ":8080" || c.AdminAddr != "127.0.0.1:9090" || c.MetricsToken.IsSet() {
		t.Errorf("HTTPAddr %q, AdminAddr %q, MetricsToken set %v", c.HTTPAddr, c.AdminAddr, c.MetricsToken.IsSet())
	}
	if got := c.Entries(); !slices.Equal(got, want) {
		t.Errorf("Entries() =\n%v\nwant\n%v", got, want)
	}
}

// TestEffectiveValue checks that the entries show the public URL as the
// server uses it, not as it was written.
func TestEffectiveValue(t *testing.T) {
	c := mustLoad(t, withRequired(map[string]string{"STORYCREEP_PUBLIC_URL": "HTTPS://Storycreep.Example.COM:443/"}))
	if e := entry(t, c, "STORYCREEP_PUBLIC_URL"); e.Value != testURL {
		t.Errorf("entry value = %q, want %q", e.Value, testURL)
	}
}

// TestCapabilities checks the table of PRD §10.3 and how the keys refine it.
func TestCapabilities(t *testing.T) {
	tests := []struct {
		name string
		env  map[string]string
		want Capabilities
	}{
		{
			name: "self-hosted",
			env:  map[string]string{"STORYCREEP_MODE": "self-hosted"},
			want: Capabilities{
				PublicSite: false, Signup: SignupSetup, EnforceEntitlements: false, Billing: false,
				EmailRequired: false, BlobDriver: BlobSetup, MetricsEndpoint: MetricsUnauthenticated,
				InstanceAdminUI: InstanceAdminOn, InstanceAdminAccess: false, SSO: SSOOff,
			},
		},
		{
			name: "hosted",
			env:  map[string]string{"STORYCREEP_MODE": "hosted"},
			want: Capabilities{
				PublicSite: true, Signup: SignupOpen, EnforceEntitlements: true, Billing: true,
				EmailRequired: true, BlobDriver: BlobS3, MetricsEndpoint: MetricsProtected,
				InstanceAdminUI: InstanceAdminOperatorOnly, InstanceAdminAccess: false, SSO: SSOPlanFeature,
			},
		},
		{
			name: "self-hosted with the public site and invitations",
			env:  map[string]string{"STORYCREEP_PUBLIC_SITE": "on", "STORYCREEP_SIGNUP": "invite"},
			want: func() Capabilities {
				c := modeCapabilities(modeSelfHosted)
				c.PublicSite, c.Signup = true, SignupInvite
				return c
			}(),
		},
		{
			name: "self-hosted with open signup",
			env:  map[string]string{"STORYCREEP_SIGNUP": "open"},
			want: func() Capabilities {
				c := modeCapabilities(modeSelfHosted)
				c.Signup = SignupOpen
				return c
			}(),
		},
		{
			name: "self-hosted with instance admin access",
			env:  map[string]string{"STORYCREEP_INSTANCE_ADMIN_ACCESS": "on"},
			want: func() Capabilities {
				c := modeCapabilities(modeSelfHosted)
				c.InstanceAdminAccess = true
				return c
			}(),
		},
		{
			name: "hosted with instance admin access off",
			env:  map[string]string{"STORYCREEP_MODE": "hosted", "STORYCREEP_INSTANCE_ADMIN_ACCESS": "off"},
			want: modeCapabilities(modeHosted),
		},
		{
			name: "self-hosted with a metrics token",
			env:  map[string]string{"STORYCREEP_METRICS_TOKEN": testMetricsToken},
			want: func() Capabilities {
				c := modeCapabilities(modeSelfHosted)
				c.MetricsEndpoint = MetricsProtected
				return c
			}(),
		},
		{
			name: "hosted with a metrics token",
			env:  map[string]string{"STORYCREEP_MODE": "hosted", "STORYCREEP_METRICS_TOKEN": testMetricsToken},
			want: modeCapabilities(modeHosted),
		},
		{
			name: "self-hosted with a directory",
			env:  map[string]string{"STORYCREEP_ASSET_STORAGE": testAssetDir},
			want: func() Capabilities {
				c := modeCapabilities(modeSelfHosted)
				c.BlobDriver = BlobLocal
				return c
			}(),
		},
		{
			name: "self-hosted with a bucket",
			env:  map[string]string{"STORYCREEP_ASSET_STORAGE": testS3URL},
			want: func() Capabilities {
				c := modeCapabilities(modeSelfHosted)
				c.BlobDriver = BlobS3
				return c
			}(),
		},
		{
			name: "hosted without the public site",
			env:  map[string]string{"STORYCREEP_MODE": "hosted", "STORYCREEP_PUBLIC_SITE": "off", "STORYCREEP_SIGNUP": "open"},
			want: func() Capabilities {
				c := modeCapabilities(modeHosted)
				c.PublicSite = false
				return c
			}(),
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := mustLoad(t, withRequired(tt.env)).Capabilities; got != tt.want {
				t.Errorf("Capabilities =\n%+v\nwant\n%+v", got, tt.want)
			}
		})
	}
}

func TestDescribeListsEveryCapability(t *testing.T) {
	typ := reflect.TypeFor[Capabilities]()
	got := modeCapabilities(modeHosted).Describe()
	if len(got) != typ.NumField() {
		t.Fatalf("Describe lists %d capabilities, the struct has %d fields", len(got), typ.NumField())
	}
	for i, c := range got {
		if c.Name != typ.Field(i).Name {
			t.Errorf("Describe()[%d] is %s, want %s", i, c.Name, typ.Field(i).Name)
		}
	}
}

// TestMissingRequiredKey checks that a missing required key is a problem
// that names it.
//
// Verifies: FR-ADMIN-01/AC1
func TestMissingRequiredKey(t *testing.T) {
	for _, tt := range []struct{ key, example string }{
		{"STORYCREEP_PUBLIC_URL", testURL},
		{"STORYCREEP_DATABASE_URL", "postgres://storycreep:password@db:5432/storycreep"},
	} {
		unset := withRequired(nil)
		delete(unset, tt.key)
		for _, env := range []map[string]string{unset, withRequired(map[string]string{tt.key: ""})} {
			problems := loadProblems(t, Options{Env: MapEnvironment(env)})
			if len(problems) != 1 || problems[0].Key != tt.key {
				t.Fatalf("problems = %v, want one for %s", problems, tt.key)
			}
			if msg := problems[0].String(); !strings.Contains(msg, "required") || !strings.Contains(msg, tt.example) {
				t.Errorf("message %q should say the key is required and show an example", msg)
			}
		}
	}
}

// TestInvalidValues checks that each invalid value is a problem that names
// the key, where the value came from, and the value.
//
// Verifies: FR-ADMIN-01/AC1
func TestInvalidValues(t *testing.T) {
	tests := []struct {
		key, value, want string
	}{
		{"STORYCREEP_MODE", "staging", "must be self-hosted or hosted"},
		{"STORYCREEP_MODE", "Hosted", "must be self-hosted or hosted"},
		{"STORYCREEP_PUBLIC_URL", "storycreep.example.com", "must start with http:// or https://"},
		{"STORYCREEP_PUBLIC_SITE", "yes", "must be on or off"},
		{"STORYCREEP_SIGNUP", "public", "must be closed, invite, or open"},
		{"STORYCREEP_INSTANCE_ADMIN_ACCESS", "true", "must be on or off"},
		{"STORYCREEP_LOG_LEVEL", "verbose", "must be debug, info, warn, or error"},
		{"STORYCREEP_WORKSPACE_LIMITS", "members", "entry 1 is not a limit and a whole number joined by =, such as members=20"},
		{"STORYCREEP_WORKSPACE_LIMITS", "members=5,", "entry 2 is not a limit and a whole number joined by ="},
		{"STORYCREEP_WORKSPACE_LIMITS", "=5", "entry 1 is not a limit and a whole number joined by ="},
		{"STORYCREEP_WORKSPACE_LIMITS", "members=5, boards=3", "entry 2 names no limit; the limits are members, projects, or storage_bytes"},
		{"STORYCREEP_WORKSPACE_LIMITS", "Members=5", "entry 1 names no limit"},
		{"STORYCREEP_WORKSPACE_LIMITS", "snapshot_retention=3", "entry 1 names snapshot_retention, which nothing checks yet, so it cannot be capped"},
		{"STORYCREEP_WORKSPACE_LIMITS", "members=5, members=6", "entry 2 names members again"},
		{"STORYCREEP_WORKSPACE_LIMITS", "members=0", "entry 1 caps members at a value that is not a whole number from 1 to 9007199254740991"},
		{"STORYCREEP_WORKSPACE_LIMITS", "storage_bytes=9007199254740992", "entry 1 caps storage_bytes at a value that is not a whole number from 1 to 9007199254740991"},
		{"STORYCREEP_WORKSPACE_LIMITS", "projects=+3", "entry 1 caps projects at a value that is not a whole number"},
		{"STORYCREEP_WORKSPACE_LIMITS", "projects=-3", "entry 1 caps projects at a value that is not a whole number"},
		{"STORYCREEP_WORKSPACE_LIMITS", "projects=2.5", "entry 1 caps projects at a value that is not a whole number"},
		{"STORYCREEP_WORKSPACE_LIMITS", "storage_bytes=10GB", "entry 1 caps storage_bytes at a value that is not a whole number"},
		{"STORYCREEP_WORKSPACE_LIMITS", "storage_bytes=9223372036854775808", "entry 1 caps storage_bytes at a value that is not a whole number"},
		{"STORYCREEP_DEFAULT_LOCALE", "english", "not a BCP 47 language tag, such as en"},
		{"STORYCREEP_DEFAULT_LOCALE", "fr", "the server has no catalog for that locale, only for en"},
		{"STORYCREEP_HTTP_ADDR", "8080", "must be host:port"},
		{"STORYCREEP_HTTP_ADDR", ":http", "the port must be a number"},
		{"STORYCREEP_HTTP_ADDR", ":0", "the port must be a number between 1 and 65535"},
		{"STORYCREEP_HTTP_ADDR", ":65536", "the port must be a number between 1 and 65535"},
		{"STORYCREEP_HTTP_ADDR", ":08080", "the port must be a number"},
		{"STORYCREEP_HTTP_ADDR", "::1:8080", "must be host:port"},
		{"STORYCREEP_HTTP_ADDR", "local_host:8080", "the host must be an IP address, such as 127.0.0.1, or a host name"},
		// Not host names, although made of letters, digits, hyphens, and dots.
		{"STORYCREEP_HTTP_ADDR", "-:8080", "or a host name"},
		{"STORYCREEP_HTTP_ADDR", ".:8080", "or a host name"},
		{"STORYCREEP_HTTP_ADDR", "app..internal:8080", "none of them empty"},
		{"STORYCREEP_HTTP_ADDR", "app-.internal:8080", "starting or ending with a hyphen"},
		{"STORYCREEP_HTTP_ADDR", strings.Repeat("a", 64) + ".example:8080", "or a host name"},
		// IPv4 addresses written short, which resolvers read as addresses.
		{"STORYCREEP_HTTP_ADDR", "0:8080", "the last not a number"},
		{"STORYCREEP_HTTP_ADDR", "127.1:8080", "the last not a number"},
		{"STORYCREEP_HTTP_ADDR", "127.000.000.001:8080", "the last not a number"},
		{"STORYCREEP_HTTP_ADDR", "0x7f000001:8080", "the last not a number"},
		{"STORYCREEP_ADMIN_ADDR", "on", "must be host:port"},
		{"STORYCREEP_ADMIN_ADDR", "OFF", "or off for no admin port"},
		{"STORYCREEP_ADMIN_ADDR", ":8080", "the admin port needs an address of its own"},
		// The audit log's retention is a whole number of days within its
		// bounds (FR-GDPR-03).
		{"STORYCREEP_AUDIT_RETENTION_DAYS", "29", "must be a whole number from 30 to 3650"},
		{"STORYCREEP_AUDIT_RETENTION_DAYS", "3651", "must be a whole number from 30 to 3650"},
		{"STORYCREEP_AUDIT_RETENTION_DAYS", "365d", "must be a whole number from 30 to 3650"},
		{"STORYCREEP_AUDIT_RETENTION_DAYS", "8760h", "must be a whole number from 30 to 3650"},
		// The traces' endpoint is an http or https URL (NFR-OBS-03).
		{"STORYCREEP_OTLP_TRACES_URL", "otel-collector:4318", "must be an http or https URL"},
		{"STORYCREEP_OTLP_TRACES_URL", "grpc://otel-collector:4317", "must be an http or https URL"},
		{"STORYCREEP_OTLP_TRACES_URL", "http:///v1/traces", "has no host"},
		{"STORYCREEP_OTLP_TRACES_URL", "http://otel-collector:4318/v1/traces#spans", "must not have a fragment"},
		{"STORYCREEP_OTLP_TRACES_URL", "http://otel collector/v1/traces", "not a URL"},
		// A collector's base URL, which the exporter would send to as it is,
		// at the root, where a collector has no endpoint.
		{"STORYCREEP_OTLP_TRACES_URL", "http://otel-collector:4318", "has no path"},
		// Only the file trims a value, so the space is pointed out.
		{"STORYCREEP_SIGNUP", "invite ", "starts or ends with white space"},
		{"STORYCREEP_PUBLIC_URL", " " + testURL, "starts or ends with white space"},
	}
	for _, tt := range tests {
		t.Run(tt.key+"="+tt.value, func(t *testing.T) {
			env := withRequired(map[string]string{tt.key: tt.value})
			problems := loadProblems(t, Options{Env: MapEnvironment(env)})
			if len(problems) != 1 {
				t.Fatalf("problems = %v, want one", problems)
			}
			p := problems[0]
			if p.Key != tt.key || p.Source != SourceEnvironment {
				t.Errorf("problem names %s from %s, want %s from the environment", p.Key, p.Source, tt.key)
			}
			if !strings.Contains(p.Msg, `"`+tt.value+`"`) || !strings.Contains(p.Msg, tt.want) {
				t.Errorf("message %q should quote the value and say %q", p.Msg, tt.want)
			}
		})
	}
}

func TestEveryProblemIsReported(t *testing.T) {
	env := map[string]string{
		"STORYCREEP_MODE":      "staging",
		"STORYCREEP_SIGNUP":    "public",
		"STORYCREEP_LOG_LEVEL": "verbose",
	}
	got := problemKeys(loadProblems(t, Options{Env: MapEnvironment(env)}))
	want := []string{"STORYCREEP_MODE", "STORYCREEP_PUBLIC_URL", "STORYCREEP_SIGNUP", "STORYCREEP_DATABASE_URL",
		"STORYCREEP_LOG_LEVEL"}
	if !slices.Equal(got, want) {
		t.Errorf("problems name %v, want %v", got, want)
	}
}

// TestCredentialsInPublicURL checks that a public URL that carries a
// password is rejected without repeating the password.
//
// Verifies: NFR-SEC-14
func TestCredentialsInPublicURL(t *testing.T) {
	const password = "pw-s3cr3t"
	for _, v := range []string{
		"https://admin:" + password + "@storycreep.example.com",
		"https://admin:" + password + " x@storycreep.example.com",
		"https://admin:%zz" + password + "@storycreep.example.com",
		"https://" + password + "@storycreep.example.com/path",
		"ftp://admin:" + password + "@storycreep.example.com",
		"admin:" + password + "@storycreep.example.com",
	} {
		problems := loadProblems(t, Options{Env: MapEnvironment(withRequired(map[string]string{"STORYCREEP_PUBLIC_URL": v}))})
		if len(problems) != 1 || problems[0].Key != "STORYCREEP_PUBLIC_URL" {
			t.Errorf("%q: problems = %v, want one for STORYCREEP_PUBLIC_URL", v, problems)
			continue
		}
		if msg := problems[0].String(); strings.Contains(msg, password) || strings.Contains(msg, "zz") {
			t.Errorf("%q: the problem repeats the password: %s", v, msg)
		}
	}
}

// TestWarningsOnError checks that an invalid configuration keeps its
// warnings, because a misspelt variable is often why a key is missing.
func TestWarningsOnError(t *testing.T) {
	_, err := Load(Options{Env: MapEnvironment(map[string]string{
		"STORYCREEP_PUBLIC_ULR":   testURL,
		"STORYCREEP_DATABASE_URL": testDatabaseURL,
	})})
	var cerr *Error
	if !errors.As(err, &cerr) {
		t.Fatalf("Load returned %v, want an *Error", err)
	}
	if len(cerr.Warnings) != 1 || !strings.HasPrefix(cerr.Warnings[0], "STORYCREEP_PUBLIC_ULR ") {
		t.Errorf("warnings = %q, want one about STORYCREEP_PUBLIC_ULR", cerr.Warnings)
	}
	if strings.Contains(cerr.Error(), "STORYCREEP_PUBLIC_ULR") {
		t.Errorf("Error() should list only the problems: %s", cerr)
	}
}

func TestHostedRules(t *testing.T) {
	tests := []struct {
		name, key string
		env       map[string]string
	}{
		{"plain HTTP", "STORYCREEP_PUBLIC_URL", map[string]string{"STORYCREEP_PUBLIC_URL": "http://storycreep.example.com"}},
		{"closed signup", "STORYCREEP_SIGNUP", map[string]string{"STORYCREEP_PUBLIC_URL": testURL, "STORYCREEP_SIGNUP": "closed"}},
		{"invite signup", "STORYCREEP_SIGNUP", map[string]string{"STORYCREEP_PUBLIC_URL": testURL, "STORYCREEP_SIGNUP": "invite"}},
		{"instance admin access", "STORYCREEP_INSTANCE_ADMIN_ACCESS",
			map[string]string{"STORYCREEP_PUBLIC_URL": testURL, "STORYCREEP_INSTANCE_ADMIN_ACCESS": "on"}},
		{"workspace limits", "STORYCREEP_WORKSPACE_LIMITS",
			map[string]string{"STORYCREEP_PUBLIC_URL": testURL, "STORYCREEP_WORKSPACE_LIMITS": "members=5"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			tt.env["STORYCREEP_MODE"] = "hosted"
			problems := loadProblems(t, Options{Env: MapEnvironment(withRequired(tt.env))})
			if len(problems) != 1 || problems[0].Key != tt.key || !strings.Contains(problems[0].Msg, "hosted mode") {
				t.Errorf("problems = %v, want one for %s explaining the hosted-mode rule", problems, tt.key)
			}
		})
	}

	// The same values are valid in self-hosted mode.
	c := mustLoad(t, withRequired(map[string]string{"STORYCREEP_PUBLIC_URL": "http://192.168.1.20:8080", "STORYCREEP_SIGNUP": "closed"}))
	if c.PublicURL.HTTPS() {
		t.Errorf("an http URL is reported as https")
	}
}

func TestLogLevels(t *testing.T) {
	for v, want := range map[string]slog.Level{
		"debug": slog.LevelDebug, "info": slog.LevelInfo, "warn": slog.LevelWarn, "error": slog.LevelError,
	} {
		c := mustLoad(t, withRequired(map[string]string{"STORYCREEP_LOG_LEVEL": v}))
		if c.LogLevel != want {
			t.Errorf("STORYCREEP_LOG_LEVEL=%s gives %v, want %v", v, c.LogLevel, want)
		}
	}
}

// TestSessionDurations checks the session keys: their defaults, 30 and 90
// days (PRD FR-AUTH-02), durations within their bounds, and the refusal of
// anything else.
func TestSessionDurations(t *testing.T) {
	c := mustLoad(t, withRequired(nil))
	if c.SessionIdleTimeout != 30*24*time.Hour || c.SessionLifetime != 90*24*time.Hour {
		t.Errorf("the defaults are %v and %v, want 30 and 90 days", c.SessionIdleTimeout, c.SessionLifetime)
	}
	for v, want := range map[string]time.Duration{"5m": 5 * time.Minute, "1h30m": 90 * time.Minute,
		"8760h": 365 * 24 * time.Hour} {
		c := mustLoad(t, withRequired(map[string]string{"STORYCREEP_SESSION_IDLE_TIMEOUT": v,
			"STORYCREEP_SESSION_LIFETIME": v}))
		if c.SessionIdleTimeout != want || c.SessionLifetime != want {
			t.Errorf("%s gives %v and %v, want %v", v, c.SessionIdleTimeout, c.SessionLifetime, want)
		}
	}
	for _, key := range []string{"STORYCREEP_SESSION_IDLE_TIMEOUT", "STORYCREEP_SESSION_LIFETIME"} {
		for _, v := range []string{"30d", "720", "4m59s", "8761h", "-720h", "0"} {
			problems := loadProblems(t, Options{Env: MapEnvironment(withRequired(map[string]string{key: v}))})
			if len(problems) != 1 || problems[0].Key != key {
				t.Errorf("%s=%s: problems %v, want one for the key", key, v, problems)
			}
		}
	}
}

// TestTrustedProxies checks STORYCREEP_TRUSTED_PROXIES: none by default,
// addresses and prefixes, masked, with IPv4 addresses written as IPv6 ones
// read as IPv4, shown as they are in effect, and the refusal of an entry
// that is neither, which the problem names by its place.
func TestTrustedProxies(t *testing.T) {
	if c := mustLoad(t, withRequired(nil)); c.TrustedProxies != nil {
		t.Errorf("the default is %v, want none", c.TrustedProxies)
	}
	c := mustLoad(t, withRequired(map[string]string{
		"STORYCREEP_TRUSTED_PROXIES": " 172.18.0.1,10.1.2.3/8 , fd00::1/64,::ffff:192.168.1.7, ::ffff:10.0.0.0/104",
	}))
	want := []netip.Prefix{
		netip.MustParsePrefix("172.18.0.1/32"), netip.MustParsePrefix("10.0.0.0/8"),
		netip.MustParsePrefix("fd00::/64"), netip.MustParsePrefix("192.168.1.7/32"),
		netip.MustParsePrefix("10.0.0.0/8"),
	}
	if !slices.Equal(c.TrustedProxies, want) {
		t.Errorf("TrustedProxies = %v, want %v", c.TrustedProxies, want)
	}
	const shown = "172.18.0.1, 10.0.0.0/8, fd00::/64, 192.168.1.7, 10.0.0.0/8"
	if i := slices.IndexFunc(c.Entries(), func(e Entry) bool { return e.Key == "STORYCREEP_TRUSTED_PROXIES" }); i < 0 ||
		c.Entries()[i].Value != shown {
		t.Errorf("Entries() = %v, want STORYCREEP_TRUSTED_PROXIES shown as %q", c.Entries(), shown)
	}
	for _, v := range []string{"proxy.example.com", "10.0.0.0/33", "10.0.0.1,", "10.0.0.1,,10.0.0.2", "10.0.0.1:80"} {
		problems := loadProblems(t, Options{Env: MapEnvironment(withRequired(map[string]string{
			"STORYCREEP_TRUSTED_PROXIES": v}))})
		if len(problems) != 1 || problems[0].Key != "STORYCREEP_TRUSTED_PROXIES" ||
			!strings.Contains(problems[0].Msg, "is not an IP address or a CIDR prefix") {
			t.Errorf("%q: problems %v, want one for the key", v, problems)
		}
	}
}

// TestWorkspaceLimits checks that STORYCREEP_WORKSPACE_LIMITS caps the
// limits that it names, with white space around its entries, and shows them
// in the order of the limits that the server checks, and that its reference
// names every limit that the server checks, which are the ones it takes.
func TestWorkspaceLimits(t *testing.T) {
	if c := mustLoad(t, withRequired(nil)); c.WorkspaceLimits != nil {
		t.Errorf("the default is %v, want no caps", c.WorkspaceLimits)
	}
	c := mustLoad(t, withRequired(map[string]string{
		"STORYCREEP_WORKSPACE_LIMITS": " storage_bytes = 1073741824,members=20 ",
	}))
	want := entitlements.Caps{entitlements.StorageBytes: 1073741824, entitlements.Members: 20}
	if !maps.Equal(c.WorkspaceLimits, want) {
		t.Errorf("WorkspaceLimits = %v, want %v", c.WorkspaceLimits, want)
	}
	if e := entry(t, c, "STORYCREEP_WORKSPACE_LIMITS"); e.Value != "members=20, storage_bytes=1073741824" {
		t.Errorf("the entry shows %q, want the caps in the order of the limits that the server checks", e.Value)
	}
	i := slices.IndexFunc(keys, func(k key) bool { return k.name == "STORYCREEP_WORKSPACE_LIMITS" })
	for _, l := range entitlements.LimitKeys() {
		if !strings.Contains(keys[i].doc, "`"+string(l)+"`") {
			t.Errorf("the reference of STORYCREEP_WORKSPACE_LIMITS does not name the limit %s", l)
		}
	}
}

// TestDefaultLocale checks that a tag selects the catalog of its language,
// whatever its case or region, and is shown as that catalog's locale.
func TestDefaultLocale(t *testing.T) {
	for _, v := range []string{"en", "EN", "en-GB", "en_US"} {
		c := mustLoad(t, withRequired(map[string]string{"STORYCREEP_DEFAULT_LOCALE": v}))
		if c.DefaultLocale != language.English || entry(t, c, "STORYCREEP_DEFAULT_LOCALE").Value != "en" {
			t.Errorf("STORYCREEP_DEFAULT_LOCALE=%s gives %v", v, c.DefaultLocale)
		}
	}
}

// TestDefaultsAreValid checks that every documented default passes its own
// validation in both modes.
func TestDefaultsAreValid(t *testing.T) {
	for _, m := range []mode{modeSelfHosted, modeHosted} {
		c := &Config{mode: m, Capabilities: modeCapabilities(m)}
		for _, k := range keys {
			if k.def == nil {
				continue
			}
			v := k.def(m)
			if v == "" {
				t.Errorf("%s: the default for %s mode is empty; leave def nil for a key without a default", k.name, m)
				continue
			}
			if err := k.set(c, v); err != nil {
				t.Errorf("%s: the default %q is invalid in %s mode: %v", k.name, v, m, err)
			}
		}
	}
}

func TestKeyDeclarations(t *testing.T) {
	seen := map[string]bool{}
	for i, k := range keys {
		switch {
		case !strings.HasPrefix(k.name, "STORYCREEP_") || !isKeyName(k.name):
			t.Errorf("%q is not a STORYCREEP_ key name", k.name)
		case seen[k.name] || k.name == fileKey:
			t.Errorf("%s is declared twice", k.name)
		case k.doc == "" || k.parse == nil:
			t.Errorf("%s needs a doc and a parse function", k.name)
		case len(k.values) == 0 && k.valuesDoc == "":
			t.Errorf("%s needs values or valuesDoc for the reference", k.name)
		case k.required && k.def != nil:
			t.Errorf("%s is required and has a default", k.name)
		case k.required && k.example == "":
			t.Errorf("%s is required but has no example for the error message", k.name)
		case k.capability == "" && k.capabilityLimit != "":
			t.Errorf("%s has a capabilityLimit but no capability", k.name)
		}
		if _, ok := reflect.TypeFor[Capabilities]().FieldByName(k.capability); k.capability != "" && !ok {
			t.Errorf("%s changes %s, which is not a capability", k.name, k.capability)
		}
		seen[k.name] = true
		if i == 0 && k.name != "STORYCREEP_MODE" {
			t.Errorf("the first key is %s; STORYCREEP_MODE must come first, because other defaults depend on it", k.name)
		}
	}
}

func TestUnknownVariables(t *testing.T) {
	vars := map[string]string{
		"STORYCREEP_PUBLIC_URL":   testURL,
		"STORYCREEP_DATABASE_URL": testDatabaseURL,
		"STORYCREEP_SINGUP":       "open",
		"STORYCREEP_TOKEN":        "scp_x",
		"storycreep_log_level":    "debug",
		"STORYCREEP_CONFIG_FILE":  "",
		"PATH":                    "/usr/bin",
	}
	env := MapEnvironment(vars)
	c, err := Load(Options{Env: env})
	if err != nil {
		t.Fatal(err)
	}
	got := c.Warnings()
	if len(got) != 3 {
		t.Fatalf("warnings = %q, want three", got)
	}
	for i, want := range []string{"STORYCREEP_SINGUP", "STORYCREEP_TOKEN", "storycreep_log_level"} {
		if !strings.HasPrefix(got[i], want+" ") {
			t.Errorf("warning %d = %q, want it about %s", i, got[i], want)
		}
	}
	if !strings.Contains(got[2], "did you mean STORYCREEP_LOG_LEVEL") {
		t.Errorf("the warning about a lowercase key should suggest the right name: %q", got[2])
	}
	if c.LogLevel != slog.LevelInfo {
		t.Errorf("a lowercase key was read in a case-sensitive environment")
	}

	// Where names are case-insensitive, as in the process environment on
	// Windows, the lowercase key is read, so it is not reported.
	env.foldCase = true
	env.lookup = func(name string) (string, bool) {
		for k, v := range vars {
			if strings.EqualFold(k, name) {
				return v, true
			}
		}
		return "", false
	}
	c, err = Load(Options{Env: env})
	if err != nil {
		t.Fatal(err)
	}
	if got := c.Warnings(); len(got) != 2 {
		t.Errorf("warnings = %q, want two", got)
	}
	if c.LogLevel != slog.LevelDebug {
		t.Errorf("LogLevel = %v; the lowercase key was not read in a case-insensitive environment", c.LogLevel)
	}
}

// TestSecretKeys checks that a secret key's value is redacted in the entries
// and never repeated in a problem, even escaped.
//
// Verifies: NFR-SEC-14
func TestSecretKeys(t *testing.T) {
	// The quote and the backslash make %q escape the value, so that an echo
	// of it does not contain it verbatim; the tail is in every form.
	const value, tail = `s3cr3t"val\ue-that-must-not-leak`, "that-must-not-leak"
	var got secret.Value
	testKeys := []key{{
		name:   "STORYCREEP_TEST_PASSWORD",
		secret: true,
		parse: func(c *Config, v string) error {
			switch {
			case strings.HasPrefix(v, "weak"):
				return hiddenValueError{errors.New("too weak")}
			case strings.HasPrefix(v, "short"):
				return errors.New("too short")
			case strings.HasPrefix(v, "echo"):
				// A parse function that breaks the rule, as a wrapped
				// error such as url.Parse's would.
				return fmt.Errorf("cannot parse %q", v)
			}
			got = secret.New(v)
			return nil
		},
	}}

	c, err := load(testKeys, Options{Env: MapEnvironment(map[string]string{"STORYCREEP_TEST_PASSWORD": value})})
	if err != nil {
		t.Fatal(err)
	}
	if got.Reveal() != value {
		t.Errorf("the secret was not stored")
	}
	if e := c.Entries()[0]; e.Value != secret.Redacted {
		t.Errorf("entry value = %q, want %q", e.Value, secret.Redacted)
	}

	// Only an explanation that parse vouches for is shown.
	for _, tt := range []struct{ value, reason string }{
		{"weak" + value, "too weak"},
		{"short" + value, "the reason is not shown"},
		{"echo" + value, "the reason is not shown"},
	} {
		_, err = load(testKeys, Options{Env: MapEnvironment(map[string]string{"STORYCREEP_TEST_PASSWORD": tt.value})})
		if err == nil || strings.Contains(err.Error(), tail) || !strings.Contains(err.Error(), "STORYCREEP_TEST_PASSWORD") ||
			!strings.Contains(err.Error(), tt.reason) {
			t.Errorf("error %v should name the key and say %q without the value", err, tt.reason)
		}
	}
}

// TestRedactCredentials checks that the user and the password of each URL in
// a text are redacted, a password with an @, a /, a ?, or a # that is not
// escaped among them, so that what comes before an @ after the path is
// redacted too, and that an @ in other text, after white space, is not.
func TestRedactCredentials(t *testing.T) {
	t.Parallel()
	for in, want := range map[string]string{
		"smtp://jo:secret@smtp.example.com:587":           "smtp://<redacted>@smtp.example.com:587",
		"postgres://storycreep:p@ss@db:5432/storycreep":   "postgres://<redacted>@db:5432/storycreep",
		"postgres://storycreep:p#ss@db/storycreep":        "postgres://<redacted>@db/storycreep",
		"postgres://storycreep:ab/cd@db:5432/storycreep":  "postgres://<redacted>@db:5432/storycreep",
		"smtp://u:p?w@mail:587 refused":                   "smtp://<redacted>@mail:587 refused",
		"dial s3://key:secret@host, then smtp://u:p@h/x":  "dial s3://<redacted>@host, then smtp://<redacted>@h/x",
		"smtp://smtp.example.com:587 refused jo@example.": "smtp://smtp.example.com:587 refused jo@example.",
		"https://example.com/a@b?x=c@d#e@f":               "https://<redacted>@f",
	} {
		if got := RedactCredentials(in); got != want {
			t.Errorf("RedactCredentials(%q) = %q, want %q", in, got, want)
		}
	}
}

// TestTelemetryKeys checks the keys that turn tracing (PRD NFR-OBS-03) and
// error reporting (NFR-OBS-04) on: each is taken as it is written, the DSN
// is a secret that the entries redact, and neither an endpoint with a user
// and a password, or a query, whatever else is wrong with it, nor a DSN that
// is not one has its value in the error.
//
// Verifies: NFR-OBS-03, NFR-OBS-04
func TestTelemetryKeys(t *testing.T) {
	const tracesURL = "https://otlp.example.com:4318/v1/traces"
	const dsn = "https://abc123def456@o12.ingest.example.com/7890"
	c := mustLoad(t, withRequired(map[string]string{"STORYCREEP_OTLP_TRACES_URL": tracesURL,
		"STORYCREEP_ERROR_REPORTING_DSN": dsn}))
	if c.TracesURL != tracesURL || c.ErrorReportingDSN.Reveal() != dsn {
		t.Errorf("TracesURL %q, ErrorReportingDSN %q; want them as they were set", c.TracesURL,
			c.ErrorReportingDSN.Reveal())
	}
	if e := entry(t, c, "STORYCREEP_OTLP_TRACES_URL"); e.Value != tracesURL {
		t.Errorf("STORYCREEP_OTLP_TRACES_URL's entry = %q, want %q", e.Value, tracesURL)
	}
	if e := entry(t, c, "STORYCREEP_ERROR_REPORTING_DSN"); e.Value != secret.Redacted {
		t.Errorf("STORYCREEP_ERROR_REPORTING_DSN's entry = %q, want it redacted", e.Value)
	}
	for _, other := range []string{"http://key@sentry.internal:9000/1", "https://k@sentry.example.com/path/to/42"} {
		if c := mustLoad(t, withRequired(map[string]string{"STORYCREEP_ERROR_REPORTING_DSN": other})); c == nil {
			t.Errorf("%s was refused", other)
		}
	}
	// A service that takes the traces at its root is named with the path /.
	const root = "https://otlp.example.com/"
	if c := mustLoad(t, withRequired(map[string]string{"STORYCREEP_OTLP_TRACES_URL": root})); c.TracesURL != root {
		t.Errorf("TracesURL %q, want %q", c.TracesURL, root)
	}
	for _, tt := range []struct{ key, value, reason, hidden string }{
		{"STORYCREEP_OTLP_TRACES_URL", "https://tenant:t0ps3cr3t@otlp.example.com/v1/traces",
			"must not hold a user or a password", "t0ps3cr3t"},
		{"STORYCREEP_OTLP_TRACES_URL", "https://otlp.example.com/v1/traces?api-key=t0ps3cr3t",
			"must not have a query", "t0ps3cr3t"},
		{"STORYCREEP_OTLP_TRACES_URL", "https://otlp.example.com/v1/traces?", "must not have a query",
			"otlp.example.com"},
		// Wrong otherwise too, which url.Parse finds before the query, or
		// before the user, which it takes for the scheme.
		{"STORYCREEP_OTLP_TRACES_URL", "http://otlp.example.com:x/v1/traces?api-key=t0ps3cr3t", "not a URL",
			"t0ps3cr3t"},
		{"STORYCREEP_OTLP_TRACES_URL", "https://tenant:t0ps3cr3t%zz@otlp.example.com/v1/traces", "not a URL",
			"t0ps3cr3t"},
		{"STORYCREEP_OTLP_TRACES_URL", "tenant:t0ps3cr3t@otlp.example.com/v1/traces",
			"must be an http or https URL", "t0ps3cr3t"},
		{"STORYCREEP_ERROR_REPORTING_DSN", "abc123def456", "is not a Sentry DSN", "abc123def456"},
		{"STORYCREEP_ERROR_REPORTING_DSN", "ftp://abc123def456@example.com/1", "is not a Sentry DSN", "abc123def456"},
		{"STORYCREEP_ERROR_REPORTING_DSN", "https://example.com/1", "has no key", "example.com"},
		{"STORYCREEP_ERROR_REPORTING_DSN", "https://abc123def456@/1", "has no host", "abc123def456"},
		{"STORYCREEP_ERROR_REPORTING_DSN", "https://abc123def456@example.com", "has no project", "abc123def456"},
		{"STORYCREEP_ERROR_REPORTING_DSN", "https://abc123def456@example.com/1/", "has no project", "abc123def456"},
		{"STORYCREEP_ERROR_REPORTING_DSN", "https://abc123def456@example.com:x/1", "is not a Sentry DSN",
			"abc123def456"},
	} {
		problems := loadProblems(t, Options{Env: MapEnvironment(withRequired(map[string]string{tt.key: tt.value}))})
		if len(problems) != 1 || problems[0].Key != tt.key || !strings.Contains(problems[0].Msg, tt.reason) ||
			strings.Contains(problems[0].Msg, tt.hidden) {
			t.Errorf("%s=%s: problems %v, want one of %s that says %q without %q", tt.key, tt.value, problems,
				tt.key, tt.reason, tt.hidden)
		}
	}
	// A traces URL with no @ or ?, which holds no credentials, is quoted, as
	// the value of any key that is not secret is (TestInvalidValues).
	const plain = "ftp://otlp.example.com/v1/traces"
	problems := loadProblems(t, Options{Env: MapEnvironment(withRequired(map[string]string{
		"STORYCREEP_OTLP_TRACES_URL": plain}))})
	if len(problems) != 1 || !strings.Contains(problems[0].Msg, `"`+plain+`"`) {
		t.Errorf("STORYCREEP_OTLP_TRACES_URL=%s: problems %v, want one that quotes it", plain, problems)
	}
}
