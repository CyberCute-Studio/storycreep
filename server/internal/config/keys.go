package config

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"golang.org/x/text/language"

	"github.com/CyberCute-Studio/storycreep/server/internal/entitlements"
	"github.com/CyberCute-Studio/storycreep/server/internal/i18n"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
)

// fileKey names the configuration file. It is read from the environment only,
// before the file, so it is not one of the keys below.
const fileKey = "STORYCREEP_CONFIG_FILE"

// key declares one configuration key. The declarations below are the single
// source for validation, defaults, and the generated reference.
type key struct {
	name string
	// doc describes the key in the reference, in Markdown.
	doc string
	// values lists the accepted values of an enumerated key. Any other value
	// is rejected before parse is called, and the reference lists them.
	values []string
	// valuesDoc describes the accepted values of a key that is not
	// enumerated, in Markdown.
	valuesDoc string
	// example is a valid value, shown when a required key is missing.
	example  string
	required bool
	// secret keys are redacted wherever the configuration is displayed, and
	// their values are never repeated in an error.
	secret bool
	// def returns the default for a mode, or "" if there is none. A key whose
	// default depends on the mode must come after STORYCREEP_MODE.
	def func(m mode) string
	// parse stores a value in c, or explains why it is invalid. The value is
	// never empty. The explanation must not repeat the value: Load adds it
	// for keys that are not secret, unless the error is a hiddenValueError.
	// For a secret key, Load shows the explanation only if parse returns a
	// hiddenValueError, which it does when the reason helps the operator and
	// cannot contain the value.
	parse func(c *Config, v string) error
	// effective returns the value in effect, for display, when parse
	// normalizes it. Without it, the value is shown as it was set.
	effective func(c *Config) string
	// capability names the field of Capabilities that the key changes, if
	// it changes one, and capabilityLimit says when it can, such as
	// "self-hosted only". The reference's capability table shows both.
	capability, capabilityLimit string
	// group names the keys that configure one thing together, such as
	// unattended setup. If any key of a group is set, every key of the group
	// that is groupRequired must be set too.
	group         string
	groupRequired bool
	// needs names the keys that must be set too when this one is, such as
	// the address that email is sent from with the server that sends it.
	needs []string
	// requiredIn is the mode that requires the key, as hosted mode, which
	// always sends email, requires an SMTP server, or "" if none does. A
	// required key is required in both.
	requiredIn mode
}

// setupGroup is the group of the keys of unattended first-run setup.
const setupGroup = "STORYCREEP_SETUP_"

func constant(v string) func(mode) string {
	return func(mode) string { return v }
}

// mode is the deployment mode, STORYCREEP_MODE. It is unexported, like its
// values, so that no code outside this package can branch on it: what differs
// between the modes is in Capabilities.
type mode string

const (
	modeSelfHosted mode = "self-hosted"
	modeHosted     mode = "hosted"
)

// keys are the configuration keys, in the order of the reference.
var keys = []key{
	{
		name: "STORYCREEP_MODE",
		doc: "The deployment mode: `self-hosted` for an instance run by its own operator, `hosted` for the " +
			"operated multi-tenant service. It decides the [capabilities](#capabilities), and no other code reads it.",
		values: []string{string(modeSelfHosted), string(modeHosted)},
		def:    constant(string(modeSelfHosted)),
		parse: func(c *Config, v string) error {
			c.mode = mode(v)
			c.Capabilities = modeCapabilities(c.mode)
			return nil
		},
	},
	{
		name: "STORYCREEP_PUBLIC_URL",
		doc: "The URL users open Storycreep at: `http` or `https`, a host name or IP address, and an optional port, " +
			"with no path. Behind a reverse proxy that terminates TLS, it is the proxy's `https` URL, not the address " +
			"the server listens on. Write an internationalized domain name in its `xn--` (Punycode) form, and an IPv4 " +
			"address as four decimal numbers. Hosted mode requires `https`.",
		valuesDoc: "An `http` or `https` URL",
		example:   "https://storycreep.example.com",
		required:  true,
		parse: func(c *Config, v string) error {
			u, err := parsePublicURL(v)
			if err != nil {
				return err
			}
			if c.mode == modeHosted && !u.HTTPS() {
				return errors.New("hosted mode requires an https URL")
			}
			c.PublicURL = u
			return nil
		},
		effective: func(c *Config) string { return c.PublicURL.String() },
	},
	{
		name: "STORYCREEP_PUBLIC_SITE",
		doc: "Whether the instance serves the public site, which the binary embeds: the marketing pages, and the " +
			"documentation once the site has it (PRD FR-PUB-04). `on` serves the site's home page at `/`, its pages, " +
			"the demo at `/demo`, which runs in the visitor's browser alone (PRD FR-PUB-03), its `sitemap.xml`, " +
			"and a `robots.txt` that keeps crawlers out of `/app/` and `/api/`, with `STORYCREEP_PUBLIC_URL` in " +
			"their canonical URLs and their sitemap. `off` serves the sign-in screen at `/`, which no search " +
			"engine indexes, none of the site's pages, nor the demo, and a `robots.txt` that keeps crawlers out of every path. " +
			"A signed-in user who opens `/` is taken to the tool either way (PRD FR-PUB-05).",
		values: []string{"on", "off"},
		def:    func(m mode) string { return onOff(modeCapabilities(m).PublicSite) },
		parse: func(c *Config, v string) error {
			c.Capabilities.PublicSite = v == "on"
			return nil
		},
		capability: "PublicSite",
	},
	{
		name: "STORYCREEP_SIGNUP",
		doc: "Who can register an account: `closed` (no one), `invite` (people holding an invitation), or " +
			"`open` (anyone). Not set, self-hosted mode uses the policy that first-run setup chose (PRD " +
			"FR-ADMIN-02), or `closed` if setup chose none, which the `Signup` capability shows as `setup`; set, " +
			"it overrides that choice for as long as it is set. Until setup has completed, nobody can register, " +
			"whatever the policy. Hosted mode always uses `open`, and another value is an error there.",
		values: []string{string(SignupClosed), string(SignupInvite), string(SignupOpen)},
		// Without the key, the capability is the mode's: the policy that
		// setup chose, or open in hosted mode.
		parse: func(c *Config, v string) error {
			if c.mode == modeHosted && SignupPolicy(v) != SignupOpen {
				return errors.New("hosted mode always uses open signup; remove the setting or set it to open")
			}
			c.Capabilities.Signup = SignupPolicy(v)
			return nil
		},
		capability:      "Signup",
		capabilityLimit: "self-hosted only",
	},
	{
		name: "STORYCREEP_INSTANCE_ADMIN_ACCESS",
		doc: "Whether an instance admin acts as the owner of every workspace and project, without being a member " +
			"(PRD §5.5): `on` lets them read and manage any workspace, as when its last owner has left, and `off` " +
			"resolves their role by their memberships, like anyone else's. The first server to start with `off` " +
			"after a server last started with `on` revokes the open invitations that instance admins made, or were " +
			"given the link of, whose roles their own roles may not give (FR-TEN-02 AC4). A server that runs with " +
			"`on` while another starts with `off`, as during a rolling restart, can make more such invitations, " +
			"which no later start revokes, so stop every server before any starts with `off`; after a rolling " +
			"restart, `storycreep grant-role --revoke` revokes them for each instance admin, which it makes no " +
			"longer one. Hosted mode, where instance admin is restricted to operator accounts, refuses `on`.",
		values: []string{"on", "off"},
		def:    func(m mode) string { return onOff(modeCapabilities(m).InstanceAdminAccess) },
		parse: func(c *Config, v string) error {
			if c.mode == modeHosted && v == "on" {
				return errors.New("hosted mode never lets an instance admin act as a workspace's owner; remove the " +
					"setting or set it to off")
			}
			c.Capabilities.InstanceAdminAccess = v == "on"
			return nil
		},
		capability:      "InstanceAdminAccess",
		capabilityLimit: "self-hosted only",
	},
	{
		name: "STORYCREEP_WORKSPACE_LIMITS",
		doc: "Caps on what each workspace may use (PRD FR-ENT-01). Self-hosted mode gives every workspace the " +
			"unlimited plan, so without this key no workspace has a limit. Each entry is a limit and a whole number " +
			"from 1 to 9007199254740991, joined by `=`: `members`, the most members that a workspace may have, " +
			"`projects`, the most projects, and `storage_bytes`, the most bytes that its stored files may take up. A " +
			"limit that the key does not name stays unlimited. A change that would take a workspace past a cap is " +
			"refused with 409 `limit_exceeded`, whose details name the limit, the workspace's usage, and the cap, " +
			"and which offers no upgrade. For `members`, which counts guests too, that is accepting an invitation " +
			"to a workspace that has as many members as the cap allows, `storycreep grant-role`, which then " +
			"fails, and registering with the link of a link invitation, which any address may register with; " +
			"registering with the link of an invitation to an address adds the account, which accepts the " +
			"invitation once a member has left. Inviting someone is not such a change, because it adds no member. " +
			"For `projects`, it is creating a project, and unarchiving or restoring one, which make it count again. " +
			"For `storage_bytes`, it is uploading a file that the workspace does not store already, which is " +
			"refused with 413 `storage_limit_exceeded` instead, with the same details. A workspace that is past a " +
			"cap already, as after the cap is lowered, keeps what it has, but cannot add more. Hosted mode, where " +
			"each workspace's plan sets its limits, refuses the key.",
		valuesDoc: "Limits and whole numbers joined by `=`, separated by commas, such as `members=20, projects=50`",
		parse: func(c *Config, v string) error {
			if c.mode == modeHosted {
				return errors.New("hosted mode limits each workspace by its plan; remove the setting")
			}
			caps, err := entitlements.ParseCaps(v)
			if err != nil {
				return err
			}
			c.WorkspaceLimits = caps
			return nil
		},
		effective: func(c *Config) string { return c.WorkspaceLimits.String() },
	},
	{
		name: "STORYCREEP_SMTP_URL",
		doc: "The SMTP server that the instance sends its email through (PRD FR-AUTH-03): the links that verify " +
			"an email address and reset a password, invitations, and the mentions of its users in comments. " +
			"`smtp://` connects with STARTTLS, which the server must " +
			"offer, on port 587 unless the URL names another port; `smtp://` with `?security=none` sends without " +
			"TLS, for a relay on the same host or network, and then cannot sign in to it unless its host is " +
			"`localhost`, `127.0.0.1`, or `::1`; and `smtps://` uses TLS from the start, on port 465 unless the URL " +
			"names another. A username and a password in the URL, percent-encoded, sign in with PLAIN or LOGIN. With " +
			"`STORYCREEP_SMTP_FROM`, which it needs, it overrides the SMTP settings that first-run setup chose " +
			"(PRD FR-ADMIN-02), for as long as it is set. When neither sets a server, the instance sends no " +
			"email, says so to its users, and an instance admin gives them the links as text instead " +
			"(`POST /api/v1/admin/password-reset-links`, or `storycreep reset-password`). Hosted mode always " +
			"sends email (the `EmailRequired` [capability](#capabilities)), so it requires this key. Where the " +
			"URL is shown, its password is `" + secret.Redacted + "`.",
		valuesDoc:  "An `smtp://` or `smtps://` URL",
		example:    "smtp://apikey:password@smtp.example.com:587",
		needs:      []string{"STORYCREEP_SMTP_FROM"},
		requiredIn: modeHosted,
		parse: func(c *Config, v string) error {
			s, err := ParseSMTPURL(v)
			if err != nil {
				return err
			}
			s.From = c.smtp().From
			*c.SMTP = s
			return nil
		},
		effective: func(c *Config) string { return c.SMTP.URL() },
	},
	{
		name: "STORYCREEP_SMTP_FROM",
		doc: "The address that the instance's email comes from, alone or with a name, with " +
			"`STORYCREEP_SMTP_URL`, which needs it. The SMTP server must let the instance send from it.",
		valuesDoc:  "An email address, alone or with a name",
		example:    "Storycreep <noreply@example.com>",
		needs:      []string{"STORYCREEP_SMTP_URL"},
		requiredIn: modeHosted,
		parse: func(c *Config, v string) error {
			if _, msg := ParseSMTPFrom(v); msg != "" {
				return errors.New(msg)
			}
			c.smtp().From = v
			return nil
		},
	},
	{
		name: "STORYCREEP_ASSET_STORAGE",
		doc: "Where the instance stores the files of its assets, the images that its users upload (PRD " +
			"FR-ASSET-01): the absolute path of a directory, for the local driver, or an `s3://` URL of a bucket of " +
			"an S3-compatible object storage, such as Amazon S3, MinIO, or Cloudflare R2, for the S3 driver. The " +
			"URL is `s3://access_key_id:secret_access_key@host[:port]/bucket`, with the keys percent-encoded, as " +
			"`%2F` for `/`, over HTTPS on port 443 unless it names another port, and takes two query parameters: " +
			"`region`, the bucket's region, `" + DefaultS3Region + "` unless it names one, and `security=none` for " +
			"plain HTTP, on port 80 unless it names another. The bucket must exist, and the keys must let the " +
			"server read, write, list, and delete its objects; the server addresses it in the path of its URLs, " +
			"as `https://host/bucket/key`. A file is stored under `{workspace}/{sha256}.{ext}`, the same key in " +
			"either driver, so switching drivers needs only this key, once the files are copied to the new place " +
			"with their keys: the server moves none. The local driver serves a file through the API, after it " +
			"checks the user's access, and the S3 driver through a URL of this host that it signs for 5 minutes, " +
			"after the same check, which the users' browsers then read the file from. So the host must be one " +
			"that the browsers reach too, not only the server: a MinIO beside the server needs a host name that " +
			"both resolve, behind a reverse proxy of its own. A URL of `security=none` is plain HTTP for the " +
			"browsers too, whose images a page of the application over HTTPS does not load, so it suits only an " +
			"instance that is itself served over plain HTTP, as on a local network. A client of the API that reads " +
			"a file with fetch, rather than showing it as an image, needs the bucket's CORS rules to allow GET " +
			"from `STORYCREEP_PUBLIC_URL`'s origin. Set, the key overrides the bucket that first-run setup chose " +
			"(PRD FR-ADMIN-02) for as long as it is set; not set, self-hosted mode stores the files in the bucket " +
			"that setup chose, or else in `" + DefaultAssetDir + "`, which the `BlobDriver` capability shows as " +
			"`setup`. The directory is created if it does not exist. Hosted mode, which stores no file on the " +
			"instance's disk, requires an `s3://` URL. The server deletes every file of its workspaces that its own " +
			"database does not refer to, once the file is a day old, and writes the store's object " +
			"`storycreep-owner`, which names its database, with a token that the database records, each hour, " +
			"unless the object names another database that wrote it within the week, when it deletes nothing, so " +
			"that an instance that runs on a copy of another's database restored from a dump, which names the " +
			"bucket that setup chose, deletes none of the other's files. But the other deletes the copy's, and a " +
			"copy of the database's files, as a snapshot, a point-in-time restore, or a branch of a managed " +
			"database, is the same database until the two find each other's tokens, within the hour, after which " +
			"neither deletes any file for a week, and before which neither finds the files that the other's users " +
			"uploaded since the copy was made a day old, so two instances never share a bucket: such an instance " +
			"sets this key to a bucket or a directory of its own. Where the URL is shown, its secret key is `" +
			secret.Redacted + "`.",
		valuesDoc:  "The absolute path of a directory, or an `s3://` URL",
		example:    "s3://AKIAEXAMPLE:secret@s3.eu-central-1.amazonaws.com/storycreep?region=eu-central-1",
		requiredIn: modeHosted,
		parse: func(c *Config, v string) error {
			st, err := ParseAssetStorage(v)
			if err != nil {
				return err
			}
			if c.mode == modeHosted && st.S3 == nil {
				return hiddenValueError{errors.New("hosted mode stores no files on the instance's disk; set an " +
					"s3:// URL of a bucket")}
			}
			c.AssetStorage = &st
			c.Capabilities.BlobDriver = st.Driver()
			return nil
		},
		effective:  func(c *Config) string { return c.AssetStorage.String() },
		capability: "BlobDriver",
	},
	{
		name: "STORYCREEP_ASSET_MAX_BYTES",
		doc: "The largest file, in bytes, that an upload of an asset takes (PRD FR-ASSET-02): a larger one is " +
			"refused with 413 `request_too_large`. It is at most 52428800 (50 MB), the most that the body of an " +
			"upload may have (NFR-SEC-07). An SVG file is measured as it was uploaded, before the server removes " +
			"what it does not allow from it, and then as the server would store it, which may take more bytes, as " +
			"some of its characters are written as references: one that would then be larger is refused so too.",
		valuesDoc: "A whole number from 1 to 52428800",
		def:       constant(strconv.Itoa(DefaultAssetMaxBytes)),
		parse: func(c *Config, v string) error {
			n, err := strconv.ParseInt(v, 10, 64)
			if err != nil || n < 1 || n > MaxAssetMaxBytes {
				return fmt.Errorf("must be a whole number from 1 to %d", MaxAssetMaxBytes)
			}
			c.AssetMaxBytes = n
			return nil
		},
	},
	{
		name: "STORYCREEP_IMPORT_MAX_BYTES",
		doc: "The largest project archive, in bytes, that the instance imports (PRD FR-DATA-01). The authoring " +
			"export shows an archive's size, and warns when it is larger than this, as this instance could not " +
			"import it again. It is at most 4503599627370496 (4 PiB).",
		valuesDoc: "A whole number from 1 to 4503599627370496",
		def:       constant(strconv.Itoa(DefaultImportMaxBytes)),
		parse: func(c *Config, v string) error {
			n, err := strconv.ParseInt(v, 10, 64)
			if err != nil || n < 1 || n > MaxImportMaxBytes {
				return fmt.Errorf("must be a whole number from 1 to %d", int64(MaxImportMaxBytes))
			}
			c.ImportMaxBytes = n
			return nil
		},
	},
	{
		name: "STORYCREEP_WORKSPACE_DELETION_GRACE",
		doc: "How long a workspace that its owner deleted waits before it is deleted for good (PRD FR-TEN-05). " +
			"Its members lose access to it at once, and its owners can cancel the deletion until this has passed, " +
			"when a job that runs every hour deletes every row and every file of the workspace, and the accounts " +
			"that its imported archives made, keeping only its entries of the audit log. A change applies to the " +
			"deletions requested after it.",
		valuesDoc: "A duration from `1h` to `8760h` (a year), in hours, minutes, and seconds, such as `720h` for 30 " +
			"days",
		def: constant("720h"),
		parse: func(c *Config, v string) error {
			d, err := time.ParseDuration(v)
			switch {
			case err != nil:
				return errors.New("not a duration, such as 720h for 30 days")
			case d < MinWorkspaceDeletionGrace || d > MaxWorkspaceDeletionGrace:
				return errors.New("must be from 1h to 8760h")
			}
			c.WorkspaceDeletionGrace = d
			return nil
		},
	},
	{
		name: "STORYCREEP_AUDIT_RETENTION_DAYS",
		doc: "How many days the audit log keeps an entry before a job that runs every hour deletes it (PRD " +
			"FR-TEN-07, FR-GDPR-03): the entries of every workspace, those of the workspaces deleted for good, and " +
			"those of no workspace, such as sign-ins. It is the instance's, rather than each workspace's, so that " +
			"the admins whom the log records cannot shorten it; each workspace's settings show it beside the " +
			"retention that its owners and admins set. A change applies to every entry at the job's next run.",
		valuesDoc: fmt.Sprintf("A whole number of days from `%d` to `%d`", MinAuditRetentionDays,
			MaxAuditRetentionDays),
		def: constant(strconv.Itoa(DefaultAuditRetentionDays)),
		parse: func(c *Config, v string) error {
			n, err := strconv.Atoi(v)
			if err != nil || n < MinAuditRetentionDays || n > MaxAuditRetentionDays {
				return fmt.Errorf("must be a whole number from %d to %d", MinAuditRetentionDays, MaxAuditRetentionDays)
			}
			c.AuditRetentionDays = n
			return nil
		},
	},
	{
		name: "STORYCREEP_SETUP_OWNER_EMAIL",
		doc: "The email address of the first owner, for unattended first-run setup (PRD FR-ADMIN-02). With " +
			"`STORYCREEP_SETUP_OWNER_NAME`, `STORYCREEP_SETUP_OWNER_PASSWORD`, and `STORYCREEP_SETUP_WORKSPACE_NAME`, " +
			"which it needs, it makes the server complete first-run setup itself when it starts on a database " +
			"whose setup is pending, instead of waiting for someone to complete it with the setup code that it " +
			"logs. Unattended setup makes the same changes as the setup API: it creates the owner's account, " +
			"which is an instance admin, and the first workspace, which the owner owns and which is the owner's " +
			"personal workspace, and records the signup policy of `STORYCREEP_SETUP_SIGNUP`. A value that the " +
			"setup API would refuse, such as an address that is not one or a weak password, stops the server " +
			"with an error that names its key, and `storycreep validate-config` reports it too. Once setup has " +
			"completed, either way, the server ignores these keys.",
		valuesDoc:     "An email address",
		example:       "jo@example.com",
		group:         setupGroup,
		groupRequired: true,
		parse: func(c *Config, v string) error {
			c.unattendedSetup().OwnerEmail = v
			return nil
		},
	},
	{
		name: "STORYCREEP_SETUP_OWNER_NAME",
		doc: "The display name of the first owner, for unattended first-run setup, which other people see: 1 to " +
			"100 characters, not all of them blank, and without control characters.",
		valuesDoc:     "A display name",
		example:       "Jo Novak",
		group:         setupGroup,
		groupRequired: true,
		parse: func(c *Config, v string) error {
			c.unattendedSetup().OwnerName = v
			return nil
		},
	},
	{
		name: "STORYCREEP_SETUP_OWNER_PASSWORD",
		doc: "The password of the first owner, for unattended first-run setup: at least 12 characters, and not " +
			"one of the 10,000 most common passwords. The server reads it only while setup is pending, so remove " +
			"it from the configuration once setup has completed.",
		valuesDoc:     "A password",
		secret:        true,
		group:         setupGroup,
		groupRequired: true,
		parse: func(c *Config, v string) error {
			c.unattendedSetup().OwnerPassword = secret.New(v)
			return nil
		},
	},
	{
		name: "STORYCREEP_SETUP_WORKSPACE_NAME",
		doc: "The name of the first workspace, for unattended first-run setup: 1 to 100 characters, not all of " +
			"them blank, and without control characters. Its default locale is `STORYCREEP_DEFAULT_LOCALE`.",
		valuesDoc:     "A workspace name",
		example:       "Harbour Studio",
		group:         setupGroup,
		groupRequired: true,
		parse: func(c *Config, v string) error {
			c.unattendedSetup().WorkspaceName = v
			return nil
		},
	},
	{
		name: "STORYCREEP_SETUP_WORKSPACE_SLUG",
		doc: "The slug of the first workspace, for unattended first-run setup: groups of lowercase ASCII letters " +
			"and digits joined by single hyphens, of at most 64 characters, and not a reserved word. Not set, it " +
			"is derived from `STORYCREEP_SETUP_WORKSPACE_NAME`, as the setup API derives it.",
		valuesDoc: "A slug, such as `harbour-studio`",
		group:     setupGroup,
		parse: func(c *Config, v string) error {
			c.unattendedSetup().WorkspaceSlug = v
			return nil
		},
	},
	{
		name: "STORYCREEP_SETUP_SIGNUP",
		doc: "The signup policy that unattended first-run setup records, as the setup API's `signup_policy` " +
			"does: `closed` if it is not set. `STORYCREEP_SIGNUP` overrides it for as long as that is set.",
		values: []string{string(SignupClosed), string(SignupInvite), string(SignupOpen)},
		group:  setupGroup,
		parse: func(c *Config, v string) error {
			c.unattendedSetup().Signup = SignupPolicy(v)
			return nil
		},
	},
	{
		name: "STORYCREEP_SETUP_SMTP_URL",
		doc: "The SMTP server that unattended first-run setup records, written like `STORYCREEP_SMTP_URL`, as " +
			"the setup API's `smtp` does, with `STORYCREEP_SETUP_SMTP_FROM`, which it needs. Not set, setup " +
			"records none, and the instance sends no email unless `STORYCREEP_SMTP_URL` is set, which overrides " +
			"the recorded server for as long as it is set. The server reads it only while setup is pending, so " +
			"remove it from the configuration once setup has completed. Where it is shown, its password is `" +
			secret.Redacted + "`.",
		valuesDoc: "An `smtp://` or `smtps://` URL",
		group:     setupGroup,
		needs:     []string{"STORYCREEP_SETUP_SMTP_FROM"},
		parse: func(c *Config, v string) error {
			s, err := ParseSMTPURL(v)
			if err != nil {
				return err
			}
			u := c.unattendedSetup()
			if u.SMTP != nil {
				s.From = u.SMTP.From
			}
			u.SMTP = &s
			return nil
		},
		effective: func(c *Config) string { return c.Setup.SMTP.URL() },
	},
	{
		name: "STORYCREEP_SETUP_SMTP_FROM",
		doc: "The address that the email of the SMTP server of `STORYCREEP_SETUP_SMTP_URL`, which needs it, " +
			"comes from, written like `STORYCREEP_SMTP_FROM`.",
		valuesDoc: "An email address, alone or with a name",
		group:     setupGroup,
		needs:     []string{"STORYCREEP_SETUP_SMTP_URL"},
		parse: func(c *Config, v string) error {
			if _, msg := ParseSMTPFrom(v); msg != "" {
				return errors.New(msg)
			}
			u := c.unattendedSetup()
			if u.SMTP == nil {
				u.SMTP = &SMTP{}
			}
			u.SMTP.From = v
			return nil
		},
	},
	{
		name: "STORYCREEP_SETUP_ASSET_STORAGE",
		doc: "The bucket that unattended first-run setup records for the files of the instance's assets, written " +
			"as an `s3://` URL of `STORYCREEP_ASSET_STORAGE`, as the setup API's `storage` does. Setup records " +
			"only a bucket: not set, it records none, and the files are stored in `" + DefaultAssetDir + "` unless " +
			"`STORYCREEP_ASSET_STORAGE` is set, which overrides the recorded bucket for as long as it is set. The " +
			"server reads it only while setup is pending, so remove it from the configuration once setup has " +
			"completed. Where it is shown, its secret key is `" + secret.Redacted + "`.",
		valuesDoc: "An `s3://` URL",
		group:     setupGroup,
		parse: func(c *Config, v string) error {
			s, err := ParseS3URL(v)
			if err != nil {
				return err
			}
			c.unattendedSetup().S3 = &s
			return nil
		},
		effective: func(c *Config) string { return c.Setup.S3.URL() },
	},
	{
		name: "STORYCREEP_SESSION_IDLE_TIMEOUT",
		doc: "How long a session lasts without being used before it ends, and its user must sign in again " +
			"(PRD FR-AUTH-02). A request made with the session counts as using it, although the server records " +
			"the use at most once a minute. A change applies to the sessions that exist already, too.",
		valuesDoc: sessionDurationDoc,
		def:       constant("720h"),
		parse: func(c *Config, v string) error {
			d, err := parseSessionDuration(v)
			c.SessionIdleTimeout = d
			return err
		},
	},
	{
		name: "STORYCREEP_SESSION_LIFETIME",
		doc: "How long a session lasts at most, from when its user signed in, however often it is used (PRD " +
			"FR-AUTH-02). The session's cookie expires then too. A shorter value applies to the sessions that exist " +
			"already, too, but a longer one only to those that start after the change, whose cookies are made " +
			"to last that long.",
		valuesDoc: sessionDurationDoc,
		def:       constant("2160h"),
		parse: func(c *Config, v string) error {
			d, err := parseSessionDuration(v)
			c.SessionLifetime = d
			return err
		},
	},
	{
		name: "STORYCREEP_DEFAULT_LOCALE",
		doc: "The instance's default locale, as a BCP 47 language tag (PRD FR-I18N-02). The server writes its " +
			"messages, such as those of the API's errors, in the locale that the request's `Accept-Language` header " +
			"prefers among those that the server has a catalog for, or else in this one. A tag with a region, such " +
			"as `en-GB`, selects the catalog of that region if the server has one, and else the catalog of its " +
			"language in the same script, so `zh-TW`, which is written in Traditional Chinese, would not select " +
			"a `zh` catalog of Simplified Chinese. Only a locale that the server has a catalog for is accepted, so that a mistake is found when " +
			"the server starts.",
		valuesDoc: "A locale that the server has a catalog for: " + localeNames("`"),
		def:       constant(i18n.Source.String()),
		parse: func(c *Config, v string) error {
			tag, err := language.Parse(v)
			if err != nil {
				return errors.New("not a BCP 47 language tag, such as en")
			}
			locale, ok := i18n.Default().Match(tag)
			if !ok {
				return fmt.Errorf("the server has no catalog for that locale, only for %s", localeNames(""))
			}
			c.DefaultLocale = locale
			return nil
		},
		effective: func(c *Config) string { return c.DefaultLocale.String() },
	},
	{
		name: "STORYCREEP_DATABASE_URL",
		doc: "The PostgreSQL database, and the login the server connects to it as: " +
			"`postgres://user:password@host:port/database`, with the scheme (`postgres` or `postgresql`) in " +
			"lowercase and characters such as `@`, `:`, `/`, `?`, and `#` in the password percent-encoded. The " +
			"database server must run PostgreSQL 15 or newer. The login must be an ordinary role with a name of " +
			"its own: migrations refuse one named `storycreep_app`, `storycreep_definer`, or " +
			"`storycreep_maintenance`, the roles they create, or starting with `pg_`, which PostgreSQL reserves. " +
			"The server refuses to use one that is a superuser, has `BYPASSRLS`, `CREATEROLE`, or `REPLICATION`, " +
			"or owns the database or objects in it, or that is a member of a role that does, of one of the " +
			"server's privileged roles, or of `pg_execute_server_program`, `pg_read_server_files`, or " +
			"`pg_write_server_files`, which give access to the database server's files and programs, because " +
			"row-level security would not hold it, or of `pg_write_all_data`, which may change the rows of every " +
			"table past what the migrations grant. Migrations create the login if it does not exist, set its " +
			"password to the one the server logs in with (this URL's, or else the one `PGPASSWORD`, a service " +
			"file, or a password file supplies), and grant it the `storycreep_app` role. When the server logs in " +
			"with a password, they refuse a login whose `VALID UNTIL` has passed, which PostgreSQL would refuse as " +
			"if the password were wrong. They also revoke `CONNECT` on the database from `PUBLIC` and from the " +
			"server's roles, `storycreep_app`, `storycreep_definer`, and `storycreep_maintenance`, and grant it to " +
			"the login, to the maintenance login of `STORYCREEP_DATABASE_MAINTENANCE_URL` if that is set, and to " +
			"the admin login if that took its `CONNECT`, so that no other role can connect unless it is a " +
			"superuser, or it is, or inherits the privileges of, one of those logins, the database's owner, or a " +
			"role granted `CONNECT`, as a monitoring role may need to be. They fail if `PUBLIC` or one of the " +
			"server's roles can still connect afterwards, as through a grant that a role other than the database's " +
			"owner made, and a server that does not apply migrations itself refuses a migrated database that they " +
			"can connect to again, as after a dump is restored into a new database, until migrations run again. " +
			"A login belongs to the whole PostgreSQL server, not to one database, and " +
			"so does the `storycreep_app` role, which every Storycreep database on the server grants its " +
			"privileges to. So give each Storycreep database on a server a login of its own, which can connect " +
			"only to its own database: a shared login would reach all of them, and migrating one would change the " +
			"password the others log in with. The pool parameters, such as `pool_max_conns`, configure the pool " +
			"that serves requests. A server that runs the background jobs opens a second pool of the login for " +
			"them, configured the same way but with at most 14 connections, whatever `pool_max_conns` says. The " +
			"real-time channel's hub keeps one more connection of the login, beside the pools, from the first " +
			"subscription of one of the server's WebSockets on, which `LISTEN`s for the batches of commands that " +
			"commit (PRD ADR-005), so a connection pooler between the server and PostgreSQL must run in session " +
			"mode, as PgBouncer's `pool_mode = session`, in which each of the server's connections has a session " +
			"of the database to itself: in transaction mode, the `LISTEN` hears nothing, without an error, and " +
			"the other sessions of a project are sent each of its batches only once their server reads the " +
			"projects' seqs, every 30 seconds, rather than at once. Query " +
			"parameters, such as `sslmode`, are read as libpq reads them, " +
			"with an `=` in a value percent-encoded as `%3D`, and the libpq environment variables, such as " +
			"`PGSSLMODE`, fill in settings the URL leaves out. A space anywhere in the URL is written as `%20`. " +
			"The URL is checked as the server's connections read it, so a setting they could not use, such as an " +
			"unknown `sslmode`, a certificate file that cannot be read, or a libpq parameter that they do not " +
			"support, such as `gssencmode` or `keepalives`, is an error. Where the URL is shown, its " +
			"password is `" + secret.Redacted + "`, and so is the value of every query parameter except the libpq " +
			"and pgx settings that hold no secret, such as `sslmode`, and `application_name`, `search_path`, " +
			"`timezone`, and `client_encoding`.",
		valuesDoc: "A `postgres://` URL",
		example:   "postgres://storycreep:password@db:5432/storycreep",
		required:  true,
		parse: func(c *Config, v string) error {
			d, err := ParseDatabaseURL(v)
			if err != nil {
				return err
			}
			c.DatabaseURL = d
			return nil
		},
		effective: func(c *Config) string { return c.DatabaseURL.String() },
	},
	{
		name: "STORYCREEP_DATABASE_ADMIN_URL",
		doc: "A PostgreSQL superuser login for the same database, written like `STORYCREEP_DATABASE_URL`. Applying " +
			"migrations uses it, as `storycreep migrate` does, and so do `storycreep backup` and `storycreep restore`, " +
			"which read and write every row, `storycreep doctor`, which checks it, and `storycreep support-bundle`, " +
			"which counts the rows of every workspace with it. Migrations need a superuser because they " +
			"create the server's database roles, and one of them bypasses row-level security. It must name a " +
			"different login from `STORYCREEP_DATABASE_URL`, and the same database. Migrations refuse a login " +
			"that is, or acts as, `storycreep_app`, `storycreep_definer`, or `storycreep_maintenance`, because " +
			"they make those roles unable to log in and take `SUPERUSER` away from them. Migrations create the " +
			"server's tables in the `public` schema, whatever `search_path` this URL, the login, or the database " +
			"sets. It is shown redacted in the same way.",
		valuesDoc: "A `postgres://` URL",
		parse: func(c *Config, v string) error {
			d, err := ParseDatabaseURL(v)
			if err != nil {
				return err
			}
			if c.DatabaseURL.IsSet() && d.User() == c.DatabaseURL.User() {
				return hiddenValueError{errors.New("names the same login as STORYCREEP_DATABASE_URL; migrations " +
					"need a superuser and the server an ordinary login, so they must be different logins")}
			}
			// A superuser URL often names the postgres database, which would
			// migrate that database and leave the server's unmigrated.
			if c.DatabaseURL.IsSet() && d.Database() != c.DatabaseURL.Database() {
				return hiddenValueError{errors.New("names a different database from STORYCREEP_DATABASE_URL; " +
					"migrations must be applied to the database the server uses, so name the same one")}
			}
			c.DatabaseAdminURL = d
			return nil
		},
		effective: func(c *Config) string { return c.DatabaseAdminURL.String() },
	},
	{
		name: "STORYCREEP_DATABASE_MAINTENANCE_URL",
		doc: "The login of the maintenance jobs, for the same database, written like `STORYCREEP_DATABASE_URL`. " +
			"The jobs that must see the rows of every workspace, or of workspaces that no longer exist, such as " +
			"hard deletion and the audit log's retention, work as the `storycreep_maintenance` role, which " +
			"bypasses row-level security. This login acts as that role, in transactions of its own, which no " +
			"request uses. It must name a login different from `STORYCREEP_DATABASE_URL` and " +
			"`STORYCREEP_DATABASE_ADMIN_URL`, and the same database. When it is set, migrations create the login " +
			"if it does not exist, set its password as they set the application login's, grant it the " +
			"`storycreep_maintenance` role, and grant it `CONNECT` on the database, and they refuse a login " +
			"named like one of the server's roles, or starting with `pg_`, or that could do more than bypass " +
			"row-level security as `storycreep_maintenance`: one that is a superuser, has `BYPASSRLS` itself, " +
			"`CREATEROLE`, or `REPLICATION`, owns the database or objects in it, or is a member of a role that " +
			"does, `storycreep_maintenance` included but for its own `BYPASSRLS`, of `storycreep_app` or " +
			"`storycreep_definer`, of one of the roles that give access to the database server's files and " +
			"programs, or of `pg_write_all_data`. Give each Storycreep database on a server a maintenance login of " +
			"its own, as for `STORYCREEP_DATABASE_URL`. The `storycreep_maintenance` role belongs to the whole " +
			"PostgreSQL server, and so does its `BYPASSRLS`, so the login could also bypass row-level security in " +
			"another database on the server that it can connect to, as PostgreSQL lets every role do by default: " +
			"on a server shared with other applications, revoke `CONNECT` on their databases from `PUBLIC`. " +
			"`storycreep serve` and `storycreep import` need it, for the check of whether an archive's IDs are in use " +
			"(PRD §5.2), and `storycreep serve` for the personal-data export too, which reads a user's own rows of " +
			"every workspace (PRD FR-GDPR-01), and they refuse to run without it. It is shown redacted in the same " +
			"way.",
		valuesDoc: "A `postgres://` URL",
		parse: func(c *Config, v string) error {
			d, err := ParseDatabaseURL(v)
			if err != nil {
				return err
			}
			for _, other := range []struct {
				key string
				url DatabaseURL
			}{{"STORYCREEP_DATABASE_URL", c.DatabaseURL}, {"STORYCREEP_DATABASE_ADMIN_URL", c.DatabaseAdminURL}} {
				if other.url.IsSet() && d.User() == other.url.User() {
					return hiddenValueError{fmt.Errorf("names the same login as %s; the maintenance jobs need a "+
						"login of their own, because they bypass row-level security", other.key)}
				}
			}
			if c.DatabaseURL.IsSet() && d.Database() != c.DatabaseURL.Database() {
				return hiddenValueError{errors.New("names a different database from STORYCREEP_DATABASE_URL; " +
					"the maintenance jobs work on the database the server uses, so name the same one")}
			}
			c.DatabaseMaintenanceURL = d
			return nil
		},
		effective: func(c *Config) string { return c.DatabaseMaintenanceURL.String() },
	},
	{
		name: "STORYCREEP_HTTP_ADDR",
		doc: "The address the server listens on for HTTP: `host:port`, or `:port` for every network interface. " +
			"The host is an IP address or a host name, and the port a number. It serves the API, the health " +
			"endpoints `/healthz`, `/readyz`, and `/version`, and everything else except `/metrics`. Behind a " +
			"reverse proxy, the proxy forwards to this address, and users open `STORYCREEP_PUBLIC_URL`.",
		valuesDoc: "`host:port` or `:port`",
		def:       constant(":8080"),
		parse: func(c *Config, v string) error {
			if err := checkListenAddr(v); err != nil {
				return err
			}
			c.HTTPAddr = v
			return nil
		},
	},
	{
		name: "STORYCREEP_TRUSTED_PROXIES",
		doc: "The reverse proxies in front of the server, whose `X-Forwarded-For` header it believes. The server " +
			"takes as a request's client the address that its connection comes from, unless that is one of " +
			"these: then it takes the rightmost address in the request's `X-Forwarded-For` header that is not one " +
			"of these, because each proxy appends the address that it received the request from, or the leftmost " +
			"address if every one is. An entry that is not an IP address, such as `unknown`, ends the search, " +
			"because what lies to its left cannot be checked, and the listed proxy to its right, which wrote it, is " +
			"taken for the client. The client's address is what the rate limits of an IP address count (PRD " +
			"NFR-SEC-06), and what a session and the audit log record. Without this setting, behind a reverse " +
			"proxy, every request seems to come from the proxy, so all clients share the rate limits of one " +
			"address, which count every request of the API: one client that uses up the limit of signing in " +
			"refuses everybody's sign-ins until it resets, and one busy client, such as a CI job, that uses up the " +
			"address's limit of reading or of changing something gets everybody's such requests refused " +
			"likewise. List only the addresses that the proxies " +
			"connect from, as the server sees them, because whoever connects from a listed address can claim to " +
			"be any client. Nor may a listed range hold a client's address, as the proxies see it, such as the " +
			"addresses of a local network or a VPN that uses the same range: the server skips over every listed " +
			"address in the header, a client's as well as a proxy's, so that client too can claim to be any " +
			"client. The proxy must set the header or append to it, as nginx's " +
			"`$proxy_add_x_forwarded_for` does, and Caddy and Traefik do unasked. A proxy on the same machine " +
			"as a container connects to it from the gateway of the container's network, such as `172.18.0.1`, " +
			"which `docker network inspect` shows, and a proxy in a container from that container's address.",
		valuesDoc: "IP addresses and CIDR prefixes, separated by commas, such as `172.18.0.1` or " +
			"`10.0.0.0/8, 192.168.1.7`",
		parse: func(c *Config, v string) error {
			proxies, err := parseProxies(v)
			c.TrustedProxies = proxies
			return err
		},
		effective: func(c *Config) string { return proxiesString(c.TrustedProxies) },
	},
	{
		name: "STORYCREEP_ADMIN_ADDR",
		doc: "The address of the admin port, which serves only `/metrics`, in Prometheus's text format, written " +
			"like `STORYCREEP_HTTP_ADDR`, or `off` for no admin port. Its port must differ from the port of " +
			"`STORYCREEP_HTTP_ADDR`, unless both name a host, and different ones. The default listens on the " +
			"loopback interface only, so that only the machine itself can reach it; in a container, set it to " +
			"`:9090` to let a Prometheus on the container's network scrape it. How `/metrics` answers depends on the " +
			"`MetricsEndpoint` [capability](#capabilities): `unauthenticated` serves it to anyone who can reach " +
			"the port, and `protected` only to a request with `STORYCREEP_METRICS_TOKEN` as its bearer token. " +
			"With `protected` and no token set, there are no metrics, and the admin port is not opened.",
		valuesDoc: "`host:port`, `:port`, or `off`",
		def:       constant("127.0.0.1:9090"),
		parse: func(c *Config, v string) error {
			if v == "off" {
				return nil
			}
			if err := checkListenAddr(v); err != nil {
				if errors.Is(err, errListenForm) {
					return errors.New("must be host:port, :port for every network interface, or off for no admin " +
						"port, with an IPv6 address in brackets")
				}
				return err
			}
			// An invalid STORYCREEP_HTTP_ADDR leaves HTTPAddr empty, and is
			// reported on its own.
			if c.HTTPAddr != "" && listenersOverlap(v, c.HTTPAddr) {
				return errors.New("listens on the port of STORYCREEP_HTTP_ADDR, on the same network interface or on " +
					"every one; the admin port needs an address of its own, such as another port, or off")
			}
			c.AdminAddr = v
			return nil
		},
	},
	{
		name: "STORYCREEP_METRICS_TOKEN",
		doc: "The bearer token that a scraper sends to `/metrics` on the admin port, in an " +
			"`Authorization: Bearer` header, when the `MetricsEndpoint` capability is `protected`. Setting it " +
			"also makes the capability `protected` in self-hosted mode. It is at least 16 characters of " +
			"letters, digits, and `-._~+/`, optionally followed by `=` characters, as RFC 6750 allows; " +
			"`openssl rand -hex 32` makes one. Hosted mode protects `/metrics` whether or not it is set, so " +
			"without it, hosted mode serves no metrics.",
		valuesDoc: "A token of at least 16 characters",
		secret:    true,
		parse: func(c *Config, v string) error {
			if err := checkBearerToken(v); err != nil {
				return err
			}
			c.MetricsToken = secret.New(v)
			c.Capabilities.MetricsEndpoint = MetricsProtected
			return nil
		},
		capability:      "MetricsEndpoint",
		capabilityLimit: "`protected` when set",
	},
	{
		name: "STORYCREEP_LOG_LEVEL",
		doc: "The lowest level that is logged. The record that gives the setup code, which the server writes " +
			"as a warning at each start while first-run setup is pending (PRD FR-ADMIN-02), is logged whatever " +
			"the level, because setup cannot complete through the API without the code.",
		values: []string{"debug", "info", "warn", "error"},
		def:    constant("info"),
		// slog.Level reads the names in any case; values admits only these.
		parse: func(c *Config, v string) error {
			return c.LogLevel.UnmarshalText([]byte(v))
		},
	},
	{
		name: "STORYCREEP_OTLP_TRACES_URL",
		doc: "The OTLP/HTTP endpoint of an OpenTelemetry collector, or of a tracing service that takes OTLP, that " +
			"the server exports its traces to (PRD NFR-OBS-03), used as it is written, path and all, such as " +
			"`http://otel-collector:4318/v1/traces`: a URL without a path, or with `/` alone, as a collector's " +
			"base URL, is refused. Not set, tracing is off: the server records no trace, and sends nothing " +
			"anywhere. Set, it traces each request, but those of " +
			"`/healthz`, `/readyz`, `/metrics`, and the real-time channel's socket, each batch of commands, each " +
			"attempt at a job, and the database queries of each, and sends the spans to the URL in batches, in " +
			"protobuf. The spans hold routes, paths, without their queries, methods, statuses, IDs, and SQL " +
			"statements, without their arguments, and, of one that failed, its error's type, and a query's " +
			"SQLSTATE, but not the error's message, so they hold no content of a project, no email address, and " +
			"no secret. A request from a proxy of `STORYCREEP_TRUSTED_PROXIES` continues the trace of its " +
			"`traceparent` header (W3C Trace Context), and the server ignores that header from any other client. " +
			"A proxy that does not trace passes its client's header on unless it is told to drop it, as with " +
			"`header_up -traceparent` in Caddy's `reverse_proxy`, or `proxy_set_header traceparent \"\";` in " +
			"nginx, which would let a client choose whether its requests are traced, whatever the sampler says, " +
			"and their trace's ID, so have such a proxy drop it. The URL may hold no user, password, or query: " +
			"the OpenTelemetry SDK's own variables tune the rest, as " +
			"`OTEL_EXPORTER_OTLP_TRACES_HEADERS` for the credentials that a service asks for, " +
			"`OTEL_EXPORTER_OTLP_TRACES_CERTIFICATE` for a collector's certificate authority, " +
			"`OTEL_TRACES_SAMPLER` and `OTEL_TRACES_SAMPLER_ARG` for how many traces to keep, every one by " +
			"default, `OTEL_SERVICE_NAME`, `storycreep` by default, and `OTEL_RESOURCE_ATTRIBUTES`, but none of " +
			"them turns tracing on, and their endpoints are ignored.",
		valuesDoc: "An `http` or `https` URL",
		parse: func(c *Config, v string) error {
			u, err := parseTracesURL(v)
			c.TracesURL = u
			return err
		},
	},
	{
		name: "STORYCREEP_ERROR_REPORTING_DSN",
		doc: "The DSN of a Sentry project, or of a service that takes Sentry's protocol, such as GlitchTip or a " +
			"self-hosted Sentry, that the server reports its errors to (PRD NFR-OBS-04). Not set, error reporting " +
			"is off, and the server sends nothing anywhere. Set, the server sends each record that it logs at the " +
			"`error` level, as a request whose handler panicked, with the panic's stack, or a job whose work " +
			"panicked, as an event: the record's message, which groups the events, its fields, and the IDs of its " +
			"request, workspace, user, and trace, as the log has them, so an event holds what its record holds, " +
			"which the log keeps free of narrative content and of secrets (NFR-OBS-01). An attempt at a job " +
			"that fails otherwise is counted by the metrics, and logged by the job queue at the `info` level, so " +
			"it is not reported, unless its work logs an error of its own. It sends the events in the background, " +
			"and drops some while too many wait to be sent, and those that come while the service asks it to " +
			"wait. As the server stops, it sends those that wait for 5 seconds at most. The events' release is " +
			"the server's version, and the server's host name is their server; `SENTRY_ENVIRONMENT` names their " +
			"environment, `production` by default.",
		valuesDoc: "A Sentry DSN, such as `https://<key>@<host>/<project>`",
		secret:    true,
		parse: func(c *Config, v string) error {
			if err := checkDSN(v); err != nil {
				return err
			}
			c.ErrorReportingDSN = secret.New(v)
			return nil
		},
	},
}

// The bounds of a session's idle timeout and lifetime.
const (
	minSessionDuration = 5 * time.Minute
	maxSessionDuration = 365 * 24 * time.Hour
)

// The default, the shortest, and the longest retention of the audit log, in
// days (STORYCREEP_AUDIT_RETENTION_DAYS, PRD §9.6).
const (
	DefaultAuditRetentionDays = 365
	MinAuditRetentionDays     = 30
	MaxAuditRetentionDays     = 3650
)

// The shortest and the longest grace period of a workspace's deletion
// (STORYCREEP_WORKSPACE_DELETION_GRACE).
const (
	MinWorkspaceDeletionGrace = time.Hour
	MaxWorkspaceDeletionGrace = 8760 * time.Hour
)

// sessionDurationDoc describes the values of the session keys.
const sessionDurationDoc = "A duration from `5m` to `8760h` (a year), in hours, minutes, and seconds, such as `720h` or " +
	"`1h30m`"

// parseSessionDuration parses the value of a session key.
func parseSessionDuration(v string) (time.Duration, error) {
	d, err := time.ParseDuration(v)
	switch {
	case err != nil:
		return 0, errors.New("not a duration, such as 720h for 30 days")
	case d < minSessionDuration || d > maxSessionDuration:
		return 0, errors.New("must be from 5m to 8760h")
	}
	return d, nil
}

// localeNames lists the locales that the server has a catalog for, each
// between quote, separated by commas.
func localeNames(quote string) string {
	var names []string
	for _, tag := range i18n.Default().Locales() {
		names = append(names, quote+tag.String()+quote)
	}
	return strings.Join(names, ", ")
}
