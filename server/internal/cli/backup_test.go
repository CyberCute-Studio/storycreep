package cli

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/asset"
	"github.com/CyberCute-Studio/storycreep/server/internal/blob"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/email/emailtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// instanceEnv returns the configuration of an instance on the database d,
// with every login, and the directory dir for the assets' files.
func instanceEnv(d *dbtest.Database, dir string) map[string]string {
	env := databaseEnv(d)
	env["STORYCREEP_DATABASE_ADMIN_URL"] = d.AdminURL.Reveal()
	env["STORYCREEP_DATABASE_MAINTENANCE_URL"] = d.MaintenanceURL.Reveal()
	env["STORYCREEP_ASSET_STORAGE"] = dir
	return env
}

// prdSubcommands are the subcommands that PRD FR-ADMIN-06 lists.
var prdSubcommands = []string{"serve", "migrate", "create-user", "grant-role", "reset-password", "reset-2fa",
	"create-token", "export", "import", "backup", "restore", "validate-config", "doctor", "support-bundle"}

// TestEverySubcommand runs every subcommand of PRD FR-ADMIN-06, and the
// container's healthcheck, with --help, which exits with status 0 and starts
// with the synopsis, with a flag that it does not have, which exits with
// status 2, and with an input that fails, which exits with status 1 and says
// why: a configuration without its required keys, a database that does not
// answer, a login that is not set, or a file that is missing or exists
// already.
//
// Verifies: FR-ADMIN-06/AC1
func TestEverySubcommand(t *testing.T) {
	var names []string
	for _, c := range commands {
		names = append(names, c.name)
	}
	if want := append(slices.Clone(prdSubcommands), "healthcheck"); !slices.Equal(slices.Sorted(slices.Values(names)),
		slices.Sorted(slices.Values(want))) {
		t.Fatalf("the subcommands are %v, want %v", names, want)
	}
	dir := t.TempDir()
	exists := filepath.Join(dir, "exists")
	if err := os.WriteFile(exists, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	// A database that does not answer: nothing listens on the port.
	down := map[string]string{"STORYCREEP_PUBLIC_URL": testURL,
		"STORYCREEP_DATABASE_URL": "postgres://storycreep:pw@127.0.0.1:1/storycreep?connect_timeout=5"}
	withAdmin := maps.Clone(down)
	withAdmin["STORYCREEP_DATABASE_ADMIN_URL"] = "postgres://postgres:pw@127.0.0.1:1/storycreep?connect_timeout=5"
	failing := map[string]struct {
		env   map[string]string
		stdin string
		args  []string
		want  string
	}{
		"serve":           {env: map[string]string{}, want: "STORYCREEP_PUBLIC_URL"},
		"migrate":         {env: down, want: "STORYCREEP_DATABASE_ADMIN_URL is not set"},
		"create-user":     {env: down, stdin: testPassword + "\n", args: []string{"jo@example.com", "Jo"}},
		"grant-role":      {env: down, args: []string{"jo@example.com", "editor", "studio"}},
		"reset-password":  {env: down, args: []string{"jo@example.com"}},
		"reset-2fa":       {env: down, args: []string{"jo@example.com"}},
		"create-token":    {env: down, args: []string{"--scopes", "project:read", "jo@example.com", "studio", "CI"}},
		"export":          {env: down, args: []string{"--output", filepath.Join(dir, "export.zip"), "jo@example.com", ids.Encode(ids.Project, ids.New())}},
		"import":          {env: down, args: []string{"jo@example.com", "studio", exists}, want: "STORYCREEP_DATABASE_MAINTENANCE_URL"},
		"backup":          {env: withAdmin, args: []string{"--output", filepath.Join(dir, "storycreep.backup")}},
		"restore":         {env: withAdmin, args: []string{filepath.Join(dir, "missing.backup")}},
		"validate-config": {env: map[string]string{"STORYCREEP_PUBLIC_URL": "nope"}, want: "STORYCREEP_PUBLIC_URL"},
		"doctor":          {env: down, want: "failed"},
		"support-bundle":  {env: down, args: []string{"--output", exists}, want: "exists"},
		"healthcheck":     {env: map[string]string{"STORYCREEP_PUBLIC_URL": testURL, "STORYCREEP_DATABASE_URL": testDatabaseURL, "STORYCREEP_HTTP_ADDR": "127.0.0.1:1"}},
	}
	for _, name := range names {
		t.Run(name, func(t *testing.T) {
			code, stdout, stderr := run(t, nil, name, "--help")
			if code != ExitOK || !strings.HasPrefix(stdout, "Usage: storycreep "+name) || stderr != "" {
				t.Errorf("--help: exit %d, stdout %q, stderr %q", code, stdout, stderr)
			}
			code, _, stderr = run(t, nil, name, "--no-such-flag")
			if code != ExitUsage || !strings.Contains(stderr, "flag provided but not defined: -no-such-flag") {
				t.Errorf("an unknown flag: exit %d, stderr %q; want %d", code, stderr, ExitUsage)
			}
			f, ok := failing[name]
			if !ok {
				t.Fatalf("no failing input for %s", name)
			}
			var out, errOut bytes.Buffer
			code = Run(t.Context(), append([]string{name}, f.args...), strings.NewReader(f.stdin), &out, &errOut,
				config.MapEnvironment(f.env))
			if code != ExitFailure || !strings.HasPrefix(errOut.String(), "storycreep") ||
				!strings.Contains(errOut.String()+out.String(), f.want) {
				t.Errorf("a failing input: exit %d, stdout %q, stderr %q; want %d, saying %q", code, out.String(),
					errOut.String(), ExitFailure, f.want)
			}
		})
	}
	if _, err := os.Stat(filepath.Join(dir, "storycreep.backup")); !os.IsNotExist(err) {
		t.Errorf("a backup that failed left its file: %v", err)
	}
}

// TestBackupAndRestore backs an instance up with storycreep backup, to a
// file and to standard output, and restores it with storycreep restore,
// which refuses a store that holds a file, saying that it wrote none, and an
// instance that holds an account until --replace, and then replaces it.
//
// Verifies: FR-DATA-05/AC2, FR-ADMIN-06/AC1
func TestBackupAndRestore(t *testing.T) {
	t.Parallel()
	src := dbtest.New(t)
	env := instanceEnv(src, t.TempDir())
	if code, _, stderr := runWithInput(t, env, testPassword+"\n", "create-user", "jo@example.com", "Jo"); code != ExitOK {
		t.Fatalf("create-user: exit %d, %s", code, stderr)
	}
	archive := filepath.Join(t.TempDir(), "storycreep.backup")
	code, stdout, stderr := run(t, env, "backup", "--output", archive)
	if code != ExitOK || stdout != "" || !strings.Contains(stderr, "Backed up the instance as it was at") ||
		!strings.Contains(stderr, "keep it as safely as the database") {
		t.Fatalf("backup: exit %d, stdout %q, stderr %q", code, stdout, stderr)
	}
	if got := query(t, src, "SELECT (last_backup_at IS NOT NULL)::text FROM instance"); !slices.Equal(got,
		[]string{"true"}) {
		t.Errorf("the backup's time is not recorded: %v", got)
	}
	if code, _, stderr := run(t, env, "backup", "--output", archive); code != ExitFailure ||
		!strings.Contains(stderr, "exists") {
		t.Errorf("a backup to a file that exists: exit %d, %s", code, stderr)
	}
	code, stdout, stderr = run(t, env, "backup", "--output", "-")
	if code != ExitOK {
		t.Fatalf("backup to standard output: exit %d, %s", code, stderr)
	}
	zr, err := zip.NewReader(strings.NewReader(stdout), int64(len(stdout)))
	if err != nil || zr.File[len(zr.File)-1].Name != "storycreep-backup.json" {
		t.Fatalf("standard output is not an archive: %v", err)
	}

	// A store that holds a file is refused once the schema is dropped, as
	// the restored rows may name the store, but before any file is written.
	full := t.TempDir()
	dir := filepath.Join(full, "0193e5a4-0000-7000-8000-000000000001")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "bb.png"), []byte("a file"), 0o644); err != nil {
		t.Fatal(err)
	}
	code, _, stderr = run(t, instanceEnv(dbtest.Empty(t), full), "restore", archive)
	if code != ExitFailure || !strings.Contains(stderr, "the assets' store holds files") ||
		!strings.Contains(stderr, "wrote no file to the store") {
		t.Errorf("a restore into a store that holds a file: exit %d, %s", code, stderr)
	}

	dst := dbtest.New(t)
	dstEnv := instanceEnv(dst, t.TempDir())
	if code, _, stderr := runWithInput(t, dstEnv, testPassword+"\n", "create-user", "kim@example.com", "Kim"); code !=
		ExitOK {
		t.Fatalf("create-user: exit %d, %s", code, stderr)
	}
	code, _, stderr = run(t, dstEnv, "restore", archive)
	if code != ExitFailure || !strings.Contains(stderr, "1 accounts") || !strings.Contains(stderr, "--replace") ||
		!strings.Contains(stderr, "nothing was restored") {
		t.Errorf("a restore into an instance with an account: exit %d, %s", code, stderr)
	}
	if got := accountsOf(t, dst); len(got) != 1 || !strings.HasPrefix(got[0], "kim@example.com") {
		t.Errorf("the refused restore changed the accounts: %v", got)
	}
	code, _, stderr = run(t, dstEnv, "restore", "--replace", archive)
	if code != ExitOK || !strings.Contains(stderr, "Restored the backup of") {
		t.Fatalf("restore --replace: exit %d, %s", code, stderr)
	}
	if got := accountsOf(t, dst); len(got) != 1 || !strings.HasPrefix(got[0], "jo@example.com") {
		t.Errorf("the restored accounts are %v", got)
	}
	if code, _, stderr := run(t, dstEnv, "restore"); code != ExitUsage || !strings.Contains(stderr,
		"expected the archive's path") {
		t.Errorf("restore without an archive: exit %d, %s", code, stderr)
	}
}

// doctorStatus returns the status of doctor's check name in its output, or
// "" if it has none.
func doctorStatus(out, name string) string {
	for line := range strings.Lines(out) {
		status, rest, _ := strings.Cut(line, " ")
		if strings.HasPrefix(strings.TrimSpace(rest), name+"  ") {
			return status
		}
	}
	return ""
}

// TestDoctor checks doctor on an instance whose every check passes but the
// backup's, which has none, and then on instances where a check fails: an
// SMTP server that refuses the sign-in, a database without its migrations,
// or without the one that adds the last backup's column, whose check warns
// still, and a store that cannot be opened, each failing doctor, and that a
// backup answers the backup's check.
//
// Verifies: FR-ADMIN-06/AC2
func TestDoctor(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	dir := t.TempDir()
	smtp := emailtest.Start(t, emailtest.Options{Mechanisms: []string{"PLAIN"}, Username: "storycreep",
		Password: "s3cret"})
	env := instanceEnv(d, dir)
	env["STORYCREEP_SMTP_URL"], env["STORYCREEP_SMTP_FROM"] = smtp.URL(), "noreply@example.com"
	code, stdout, stderr := run(t, env, "doctor")
	if code != ExitOK {
		t.Fatalf("doctor: exit %d, stdout %s, stderr %s", code, stdout, stderr)
	}
	for name, want := range map[string]string{"configuration": "OK", "database": "OK", "migrations": "OK",
		"admin login": "OK", "maintenance login": "OK", "assets' store": "OK", "store's claim": "OK", "SMTP": "OK",
		"last backup": "WARN"} {
		if got := doctorStatus(stdout, name); got != want {
			t.Errorf("the check %q is %q, want %q:\n%s", name, got, want, stdout)
		}
	}
	if got := doctorStatus(stdout, "disk"); (got != "OK" && got != "WARN") || !strings.Contains(stdout, dir) {
		t.Errorf("the disk of the store is not checked:\n%s", stdout)
	}
	if len(smtp.Messages()) != 0 {
		t.Error("doctor sent an email")
	}
	if strings.Contains(stdout, "s3cret") {
		t.Error("doctor printed the SMTP password")
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
		t.Errorf("doctor left %v in the store (%v)", entries, err)
	}

	if code, _, stderr := run(t, env, "backup", "--output", filepath.Join(t.TempDir(), "b")); code != ExitOK {
		t.Fatalf("backup: %s", stderr)
	}
	if _, stdout, _ := run(t, env, "doctor"); doctorStatus(stdout, "last backup") != "OK" {
		t.Errorf("the last backup's check after a backup:\n%s", stdout)
	}

	refused := maps.Clone(env)
	refused["STORYCREEP_SMTP_URL"] = strings.Replace(smtp.URL(), "s3cret", "wrong", 1)
	code, stdout, _ = run(t, refused, "doctor")
	if code != ExitFailure || doctorStatus(stdout, "SMTP") != "FAIL" || !strings.Contains(stdout, "sign in") {
		t.Errorf("doctor with a wrong SMTP password: exit %d\n%s", code, stdout)
	}

	unmigrated := instanceEnv(dbtest.Empty(t), t.TempDir())
	code, stdout, _ = run(t, unmigrated, "doctor")
	if code != ExitFailure || doctorStatus(stdout, "migrations") != "FAIL" ||
		!strings.Contains(stdout, "run 'storycreep migrate'") {
		t.Errorf("doctor on a database without migrations: exit %d\n%s", code, stdout)
	}

	// A database without the migration that adds the last backup's column,
	// as one whose server of a new version failed before it migrated.
	older := dbtest.New(t)
	if _, err := older.Admin(t).Exec(context.Background(), `ALTER TABLE instance DROP COLUMN last_backup_at;
		DELETE FROM goose_db_version WHERE version_id = 46`); err != nil {
		t.Fatal(err)
	}
	code, stdout, _ = run(t, instanceEnv(older, t.TempDir()), "doctor")
	if code != ExitFailure || doctorStatus(stdout, "migrations") != "FAIL" || doctorStatus(stdout, "last backup") !=
		"WARN" {
		t.Errorf("doctor on a database without the last backup's migration: exit %d\n%s", code, stdout)
	}

	file := filepath.Join(t.TempDir(), "a-file")
	if err := os.WriteFile(file, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	broken := maps.Clone(env)
	broken["STORYCREEP_ASSET_STORAGE"] = file
	code, stdout, _ = run(t, broken, "doctor")
	if code != ExitFailure || doctorStatus(stdout, "assets' store") != "FAIL" {
		t.Errorf("doctor with a store that is a file: exit %d\n%s", code, stdout)
	}
}

// TestCheckClaimWithoutToken checks that doctor takes an owner blob that names
// this database with no token, as one written by hand, for no claim of the
// database's, whose tokens are unset, as the orphan reconciliation refuses
// it, and one with the token that the database recorded for its claim.
func TestCheckClaimWithoutToken(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d := dbtest.New(t)
	db := d.Open(t)
	store, err := blob.OpenLocal(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	self, err := queries.New(d.Admin(t)).DatabaseIdentity(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Put(ctx, asset.OwnerKey, []byte(self+"\n"), "text/plain"); err != nil {
		t.Fatal(err)
	}
	if r := checkClaim(ctx, db, store); r.status != checkWarn {
		t.Errorf("the claim of a blob without a token is %s: %s", r.status, r.detail)
	}
	if _, err := d.Admin(t).Exec(ctx, "UPDATE instance SET asset_store_claim = 'a-token'"); err != nil {
		t.Fatal(err)
	}
	if err := store.Put(ctx, asset.OwnerKey, asset.OwnerContent(self, "a-token"), "text/plain"); err != nil {
		t.Fatal(err)
	}
	if r := checkClaim(ctx, db, store); r.status != checkOK {
		t.Errorf("the claim of a blob with the recorded token is %s: %s", r.status, r.detail)
	}
}

// silentStore is a store that takes doctor's file, and then answers no read,
// as an S3 store that stopped answering, and records whether a deletion had a
// deadline, without which such a store's client would wait for it for ever.
type silentStore struct {
	blob.Store
	deletes, bounded int
}

func (s *silentStore) Put(context.Context, string, []byte, string) error { return nil }

func (s *silentStore) Open(context.Context, string) (io.ReadCloser, blob.Info, error) {
	return nil, blob.Info{}, errors.New("no answer")
}

func (s *silentStore) Delete(ctx context.Context, _ string) error {
	s.deletes++
	if _, ok := ctx.Deadline(); ok {
		s.bounded++
	}
	return nil
}

// TestProbeStoreDeletes checks that doctor's check of a store that fails once
// it has taken doctor's file deletes the file within a deadline, rather than
// hang where the store does not answer.
func TestProbeStoreDeletes(t *testing.T) {
	t.Parallel()
	s := &silentStore{}
	if err := probeStore(context.Background(), s); err == nil {
		t.Fatal("the check of a store that answers no read passed")
	}
	if s.deletes != 1 || s.bounded != 1 {
		t.Errorf("the check deleted its file %d times, %d of them within a deadline, want once, within one",
			s.deletes, s.bounded)
	}
}

// TestSupportBundle checks that the support bundle holds what its README
// lists, PostgreSQL's sizes in their units, and none of the configuration's
// secrets, nor an account's email address, nor a job's error, which may quote
// a user's content.
//
// Verifies: NFR-OBS-05
func TestSupportBundle(t *testing.T) {
	t.Parallel()
	d := dbtest.New(t)
	env := instanceEnv(d, t.TempDir())
	env["STORYCREEP_SMTP_URL"] = "smtp://mailer:smtp-pa55word@127.0.0.1:1?security=none"
	env["STORYCREEP_SMTP_FROM"] = "noreply@example.com"
	env["STORYCREEP_METRICS_TOKEN"] = "metrics-t0ken-0123456789abcdef"
	if code, _, stderr := runWithInput(t, env, testPassword+"\n", "create-user", "jo@example.com", "Jo"); code != ExitOK {
		t.Fatalf("create-user: exit %d, %s", code, stderr)
	}
	// The names of a person and of a workspace, in the keys of unattended
	// setup, which an operator may leave set, and in the sender's address.
	env["STORYCREEP_SETUP_OWNER_EMAIL"], env["STORYCREEP_SETUP_OWNER_NAME"] = "owner@example.com", "Ada Quillfeather"
	env["STORYCREEP_SETUP_OWNER_PASSWORD"], env["STORYCREEP_SETUP_WORKSPACE_NAME"] = testPassword, "Lantern Works"
	env["STORYCREEP_SMTP_FROM"] = "Grace Quillfeather <noreply@example.com>"
	// A job whose error quotes a user's content, as an import's refusal
	// quotes the names of its archive's files.
	admin := dbtest.Connect(t, d.AdminURL)
	if _, err := admin.Exec(context.Background(), `INSERT INTO river_job (kind, args, state, attempt, max_attempts,
			attempted_at, finalized_at, errors)
		VALUES ('project_import_run', '{}', 'cancelled', 1, 25, now(), now(), ARRAY[jsonb_build_object('at', now(),
			'attempt', 1, 'error', 'the member "Divorce notes.md" is encrypted')])`); err != nil {
		t.Fatal(err)
	}
	var sharedBuffers string
	if err := admin.QueryRow(context.Background(), "SELECT current_setting('shared_buffers')").
		Scan(&sharedBuffers); err != nil {
		t.Fatal(err)
	}
	code, stdout, stderr := run(t, env, "support-bundle", "--output", "-")
	if code != ExitOK {
		t.Fatalf("support-bundle: exit %d, %s", code, stderr)
	}
	zr, err := zip.NewReader(strings.NewReader(stdout), int64(len(stdout)))
	if err != nil {
		t.Fatal(err)
	}
	var members []string
	for _, f := range zr.File {
		members = append(members, f.Name)
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			t.Fatal(err)
		}
		for _, secret := range []string{"smtp-pa55word", "metrics-t0ken", d.AdminURL.Password().Reveal(),
			"jo@example.com", "noreply@example.com", "Quillfeather", "Lantern Works", testPassword, "Divorce notes"} {
			if bytes.Contains(data, []byte(secret)) {
				t.Errorf("%s holds %q", f.Name, secret)
			}
		}
		if f.Name == "instance.json" && !bytes.Contains(data, []byte(`"accounts": 1`)) {
			t.Errorf("instance.json does not count the account:\n%s", data)
		}
		if f.Name == "jobs.json" && !bytes.Contains(data, []byte(`"kind": "project_import_run"`)) {
			t.Errorf("jobs.json does not list the failed job:\n%s", data)
		}
		if f.Name == "database.json" && !bytes.Contains(data, []byte(`"shared_buffers": "`+sharedBuffers+`"`)) {
			t.Errorf("database.json does not say that shared_buffers is %s:\n%s", sharedBuffers, data)
		}
	}
	want := []string{"README.txt", "doctor.txt", "configuration.txt", "system.json", "database.json", "jobs.json",
		"instance.json"}
	if !slices.Equal(members, want) {
		t.Errorf("the bundle holds %v, want %v", members, want)
	}
}
