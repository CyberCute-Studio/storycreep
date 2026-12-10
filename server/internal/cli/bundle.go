package cli

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"regexp"
	"runtime"
	"strings"
	"text/tabwriter"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/version"
)

// bundleReadme is the support bundle's README.
const bundleReadme = `This is a support bundle of a Storycreep instance, which 'storycreep
support-bundle' wrote for a bug report (PRD NFR-OBS-05). It holds:

  doctor.txt          what 'storycreep doctor' found
  configuration.txt   the effective configuration, its secrets redacted, and
                      the values of the first-run setup's settings and of
                      the addresses that email comes from left out, and the
                      capabilities that it resolves to
  system.json         the build of Storycreep, and the platform it runs on
  database.json       PostgreSQL's version and settings, the applied
                      migrations, and each table's size and estimated rows
  jobs.json           how many background jobs of each kind are in each
                      state, and the kinds, states, and attempts of the
                      latest that failed, but not their errors, which may
                      quote a user's content
  instance.json       what first-run setup chose, as yes or no, how many
                      accounts, workspaces, projects, assets, and releases
                      the instance has, and when its last backup was taken

It holds no content, no names or email addresses of users, no secrets, and
no file of the instance's. Read it before you send it.
`

var supportBundleCommand = &command{
	name:    "support-bundle",
	summary: "Write a redacted support bundle for a bug report",
	help: `
Writes a zip of redacted diagnostics for a bug report to the file that
--output names, or to standard output with --output -: what 'storycreep
doctor' finds, the effective configuration with its secrets redacted, and the
values of the first-run setup's settings and of the senders left out, the
build and the platform, PostgreSQL's version and settings, the applied
migrations, the tables' sizes, the background jobs' counts and their latest
failures, without their errors, and the instance's counts, with no content,
no names or email addresses of users, and no secrets. Its README lists what
it holds; read it before you send it.

It reads the database as the login in STORYCREEP_DATABASE_ADMIN_URL, if it
is set, which sees every workspace's rows, or else as the server's login,
which leaves the counts out. With Docker Compose:

  docker compose exec -T app storycreep support-bundle --output - > support.zip

It fails only if the file exists already, or cannot be written: what it
cannot read, it says in the bundle.`,
	loadsConfig: true,
	flags: func(fs *flag.FlagSet) {
		fs.String("output", "", "the file to write the bundle to, which must not exist, or - for standard output "+
			"(required)")
	},
	run: func(ctx context.Context, inv *invocation) error {
		output := inv.stringFlag("output")
		if output == "" {
			return usageError{"--output is required"}
		}
		if output == "-" {
			if isTerminal(inv.stdout) {
				return usageError{"standard output is a terminal, which shows no zip; redirect it to a file"}
			}
			data, err := supportBundle(ctx, inv.cfg)
			if err != nil {
				return err
			}
			_, err = inv.stdout.Write(data)
			return err
		}
		// The file is made before the checks, which may take minutes where a
		// server does not answer, so that one that exists fails at once.
		f, err := os.OpenFile(output, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err != nil {
			return err
		}
		data, err := supportBundle(ctx, inv.cfg)
		if err == nil {
			_, err = f.Write(data)
		}
		if closeErr := f.Close(); err == nil {
			err = closeErr
		}
		if err != nil {
			_ = os.Remove(output)
			return err
		}
		fmt.Fprintf(inv.stderr, "Wrote the support bundle to %s, %d bytes. Read its README before you send it.\n",
			output, len(data))
		return nil
	},
}

// supportBundle returns the support bundle of the instance that cfg
// configures, as a zip.
func supportBundle(ctx context.Context, cfg *config.Config) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	now := time.Now().UTC()
	add := func(name string, data []byte) error {
		w, err := zw.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Deflate, Modified: now})
		if err != nil {
			return err
		}
		_, err = w.Write(data)
		return err
	}
	addJSON := func(name string, v any) error {
		data, err := json.MarshalIndent(v, "", "  ")
		if err != nil {
			return err
		}
		return add(name, append(data, '\n'))
	}
	var doctor bytes.Buffer
	printDoctor(&doctor, runDoctor(ctx, cfg))
	info := version.Get()
	conn, connErr := bundleConn(ctx, cfg)
	if conn != nil {
		defer conn.Close(context.WithoutCancel(ctx))
	}
	steps := []func() error{
		func() error { return add("README.txt", []byte(bundleReadme)) },
		func() error { return add("doctor.txt", redact(doctor.Bytes())) },
		func() error { return add("configuration.txt", configurationText(cfg)) },
		func() error {
			return addJSON("system.json", map[string]any{
				"written_at": now, "version": info.Version, "commit": info.Commit, "commit_time": info.CommitTime,
				"go": info.GoVersion, "os": runtime.GOOS, "arch": runtime.GOARCH, "cpus": runtime.NumCPU()})
		},
		func() error { return addJSON("database.json", databaseStats(ctx, conn, connErr)) },
		func() error { return addJSON("jobs.json", jobStats(ctx, conn, connErr)) },
		func() error { return addJSON("instance.json", instanceStats(ctx, conn, connErr, cfg)) },
	}
	for _, step := range steps {
		if err := step(); err != nil {
			return nil, fmt.Errorf("write the support bundle: %w", err)
		}
	}
	if err := zw.Close(); err != nil {
		return nil, fmt.Errorf("write the support bundle: %w", err)
	}
	return buf.Bytes(), nil
}

// configurationText is the effective configuration, as validate-config prints
// it, with its secrets redacted, and the values that leftOut names left out.
func configurationText(cfg *config.Config) []byte {
	var buf bytes.Buffer
	w := tabwriter.NewWriter(&buf, 0, 0, 2, ' ', 0)
	for _, msg := range cfg.Warnings() {
		fmt.Fprintf(w, "warning: %s\n", msg)
	}
	fmt.Fprint(w, "KEY\tVALUE\tSOURCE\n")
	for _, e := range cfg.Entries() {
		v := e.Value
		if v != "" && leftOut(e.Key) {
			v = "(left out)"
		}
		fmt.Fprintf(w, "%s\t%s\t%s\n", e.Key, v, e.Source)
	}
	fmt.Fprint(w, "\nCAPABILITY\tVALUE\n")
	for _, c := range cfg.Capabilities.Describe() {
		fmt.Fprintf(w, "%s\t%s\n", c.Name, c.Value)
	}
	_ = w.Flush()
	return redact(buf.Bytes())
}

// leftOut says whether the support bundle leaves out the value of the
// configuration's key, as one that may name a person or a workspace: the keys
// of unattended first-run setup, as the first owner's name and the first
// workspace's, and the addresses that email comes from, which may carry a
// name.
func leftOut(key string) bool {
	return strings.HasPrefix(key, "STORYCREEP_SETUP_") || strings.HasSuffix(key, "_SMTP_FROM")
}

// bundleConn connects as the admin login if it is set, which reads every
// workspace's rows, or else as the server's login.
func bundleConn(ctx context.Context, cfg *config.Config) (*pgx.Conn, error) {
	url := cfg.DatabaseURL
	if cfg.DatabaseAdminURL.IsSet() {
		url = cfg.DatabaseAdminURL
	}
	ctx, cancel := context.WithTimeout(ctx, doctorTimeout)
	defer cancel()
	conn, err := pgx.ConnectConfig(ctx, url.PoolConfig().ConnConfig)
	if err != nil {
		return nil, fmt.Errorf("connect as %s: %w", url.User(), err)
	}
	return conn, nil
}

// unavailable is what a section of the bundle says that it could not read.
func unavailable(err error) map[string]any {
	return map[string]any{"error": string(redact([]byte(err.Error())))}
}

// databaseStats returns PostgreSQL's version and settings, the applied
// migrations, and the tables' sizes.
func databaseStats(ctx context.Context, conn *pgx.Conn, connErr error) any {
	if conn == nil {
		return unavailable(connErr)
	}
	ctx, cancel := context.WithTimeout(ctx, doctorTimeout)
	defer cancel()
	out := map[string]any{}
	var errs []error
	settings := map[string]string{}
	// current_setting writes a size in its unit, as 128MB, which the setting
	// of pg_settings counts in blocks of its unit, as 16384 of 8kB.
	rows, err := conn.Query(ctx, `SELECT name, current_setting(name) FROM pg_catalog.pg_settings
		WHERE name IN ('server_version', 'max_connections', 'shared_buffers', 'work_mem', 'maintenance_work_mem',
			'effective_cache_size', 'statement_timeout', 'lock_timeout', 'idle_in_transaction_session_timeout',
			'transaction_timeout', 'TimeZone', 'server_encoding', 'default_transaction_isolation', 'jit')`)
	if err == nil {
		for rows.Next() {
			var k, v string
			if err = rows.Scan(&k, &v); err != nil {
				break
			}
			settings[k] = v
		}
		rows.Close()
		err = errors.Join(err, rows.Err())
	}
	errs = append(errs, err)
	out["settings"] = settings
	type migration struct {
		Version int64     `json:"version"`
		Applied time.Time `json:"applied_at"`
	}
	var migrations []migration
	rows, err = conn.Query(ctx, `SELECT version_id, tstamp FROM public.goose_db_version
		WHERE is_applied AND version_id > 0 ORDER BY id`)
	if err == nil {
		migrations, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (migration, error) {
			var m migration
			err := r.Scan(&m.Version, &m.Applied)
			return m, err
		})
	}
	errs = append(errs, err)
	out["migrations"] = migrations
	type table struct {
		Name          string `json:"name"`
		EstimatedRows int64  `json:"estimated_rows"`
		Bytes         int64  `json:"bytes"`
	}
	var tables []table
	rows, err = conn.Query(ctx, `SELECT c.relname::text, greatest(c.reltuples, 0)::bigint,
			pg_catalog.pg_total_relation_size(c.oid)
		FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname COLLATE "C"`)
	if err == nil {
		tables, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (table, error) {
			var t table
			err := r.Scan(&t.Name, &t.EstimatedRows, &t.Bytes)
			return t, err
		})
	}
	errs = append(errs, err)
	out["tables"] = tables
	var size int64
	err = conn.QueryRow(ctx, "SELECT pg_catalog.pg_database_size(current_database())").Scan(&size)
	errs = append(errs, err)
	out["database_bytes"] = size
	if err := errors.Join(errs...); err != nil {
		out["error"] = string(redact([]byte(err.Error())))
	}
	return out
}

// jobStats returns how many jobs of each kind are in each state, and the
// kind, the state, and the attempts of the latest 20 jobs that failed, but
// not their errors, whose texts may quote a user's content, as an import's
// refusal quotes the names of its archive's files.
func jobStats(ctx context.Context, conn *pgx.Conn, connErr error) any {
	if conn == nil {
		return unavailable(connErr)
	}
	ctx, cancel := context.WithTimeout(ctx, doctorTimeout)
	defer cancel()
	type count struct {
		Kind  string `json:"kind"`
		State string `json:"state"`
		Count int64  `json:"count"`
	}
	type failure struct {
		Kind        string     `json:"kind"`
		State       string     `json:"state"`
		Attempt     int        `json:"attempt"`
		MaxAttempts int        `json:"max_attempts"`
		AttemptedAt *time.Time `json:"attempted_at"`
	}
	out := map[string]any{}
	var errs []error
	rows, err := conn.Query(ctx, `SELECT kind, state::text, count(*) FROM public.river_job
		GROUP BY kind, state ORDER BY kind, state`)
	var counts []count
	if err == nil {
		counts, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (count, error) {
			var c count
			err := r.Scan(&c.Kind, &c.State, &c.Count)
			return c, err
		})
	}
	errs = append(errs, err)
	out["counts"] = counts
	rows, err = conn.Query(ctx, `SELECT kind, state::text, attempt, max_attempts, attempted_at
		FROM public.river_job WHERE errors IS NOT NULL AND cardinality(errors) > 0
		ORDER BY coalesce(attempted_at, created_at) DESC LIMIT 20`)
	var failures []failure
	if err == nil {
		failures, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (failure, error) {
			var f failure
			err := r.Scan(&f.Kind, &f.State, &f.Attempt, &f.MaxAttempts, &f.AttemptedAt)
			return f, err
		})
	}
	errs = append(errs, err)
	out["latest_failures"] = failures
	if err := errors.Join(errs...); err != nil {
		out["error"] = string(redact([]byte(err.Error())))
	}
	return out
}

// instanceStats returns what first-run setup chose, as yes or no, the
// instance's counts, and when its last backup was taken.
func instanceStats(ctx context.Context, conn *pgx.Conn, connErr error, cfg *config.Config) any {
	if conn == nil {
		return unavailable(connErr)
	}
	ctx, cancel := context.WithTimeout(ctx, doctorTimeout)
	defer cancel()
	out := map[string]any{"store_configured": cfg.AssetStorage != nil, "smtp_configured": cfg.SMTP != nil}
	var setup, smtp, s3 bool
	var policy *string
	var last *time.Time
	// A database that has not applied migration 46 yet, as when a server
	// of a new version failed before it migrated, has no last_backup_at,
	// which the row's JSON then lacks.
	err := conn.QueryRow(ctx, `SELECT setup_completed_at IS NOT NULL, signup_policy, smtp_host IS NOT NULL,
		s3_host IS NOT NULL, (to_jsonb(i) ->> 'last_backup_at')::timestamptz FROM public.instance i`).
		Scan(&setup, &policy, &smtp, &s3, &last)
	if err != nil {
		out["error"] = string(redact([]byte(err.Error())))
		return out
	}
	out["setup_completed"], out["signup_policy"], out["smtp_chosen"], out["store_chosen"] = setup, policy, smtp, s3
	out["last_backup_at"] = last
	if !cfg.DatabaseAdminURL.IsSet() {
		out["counts"] = "left out: STORYCREEP_DATABASE_ADMIN_URL is not set, and the server's login sees no " +
			"workspace's rows"
		return out
	}
	counts := map[string]int64{}
	for name, query := range map[string]string{
		"accounts":          `SELECT count(*) FROM public."user"`,
		"active_accounts":   `SELECT count(*) FROM public."user" WHERE status = 'active'`,
		"workspaces":        `SELECT count(*) FROM public.workspace`,
		"projects":          `SELECT count(*) FROM public.project`,
		"assets":            `SELECT count(*) FROM public.asset`,
		"asset_bytes":       `SELECT coalesce(sum(bytes), 0) FROM public.asset`,
		"releases":          `SELECT count(*) FROM public.snapshot`,
		"operations_logged": `SELECT count(*) FROM public.operation`,
	} {
		var n int64
		if err := conn.QueryRow(ctx, query).Scan(&n); err != nil {
			out["counts_error"] = string(redact([]byte(err.Error())))
			continue
		}
		counts[name] = n
	}
	out["counts"] = counts
	return out
}

// The patterns that redact replaces: an email address, and the user and the
// password of a URL.
var (
	emailPattern    = regexp.MustCompile(`[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}`)
	userInfoPattern = regexp.MustCompile(`(://)[^/@\s]+@`)
)

// redact replaces the email addresses in b, and the user and the password of
// a URL, which an error of a job or of a check may quote.
func redact(b []byte) []byte {
	b = userInfoPattern.ReplaceAll(b, []byte("${1}<redacted>@"))
	return emailPattern.ReplaceAll(b, []byte("<email>"))
}
