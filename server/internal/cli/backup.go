package cli

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/backup"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
)

// adminHelp says, in the help of a command that connects to the database as
// the admin login, how it connects.
const adminHelp = `
It connects to the database as the login in STORYCREEP_DATABASE_ADMIN_URL, a
superuser, which reads and writes every row, and finds the assets' store as
the server does: STORYCREEP_ASSET_STORAGE, or the bucket that first-run setup
chose, or the default directory. Run it where the server runs, as in its
container, which has both.`

var backupCommand = &command{
	name:    "backup",
	summary: "Back the instance up into one archive, while it runs",
	help: `
Backs the instance up into one archive, a zip, which --output names: the rows
of every table of its database, read in one snapshot of it, and every file of
its assets' store, the uploaded images, their thumbnails, and the exports'
archives. Only 'storycreep restore' reads it. --output - writes it to
standard output, as in

  docker compose exec -T app storycreep backup --output - > storycreep.backup

where a shell writes it to a file of the host. Windows PowerShell 5.1 rewrites
the bytes that it redirects: use PowerShell 7.4 or newer, or another shell.

It runs while the server serves, whose users go on as before: it reads the
database without locking any row, and while it copies the files, the server
deletes none, leaving those that it would delete to a later run, so that the
archive holds every file that a row of the snapshot refers to. A server that
starts meanwhile applies its migrations once the backup has read the database.
Once it has written the whole archive, onto the disk, or to standard output,
past which it cannot see whether the shell kept all of it, it records the
snapshot's time as the instance's last backup, which 'storycreep doctor'
shows.

The archive holds everything that the instance does: content, personal data,
and secrets, as the hashes of passwords and tokens and the settings that
first-run setup chose. Keep it as safely as the database, and away from the
machine that it comes from.

It fails if the file exists already, or if the database cannot be read, or
has no migrations applied, or if its session of the database ends before it
has copied the files, which the server may then have deleted. Write the file
outside the directory of the assets' store, whose files it copies: the
archive, growing there as it copies it, fails it.
` + adminHelp,
	loadsConfig: true,
	flags: func(fs *flag.FlagSet) {
		fs.String("output", "", "the file to write the archive to, which must not exist, or - for standard output "+
			"(required)")
	},
	run: func(ctx context.Context, inv *invocation) error {
		output := inv.stringFlag("output")
		if output == "" {
			return usageError{"--output is required"}
		}
		var w io.Writer
		var f *os.File
		if output == "-" {
			if isTerminal(inv.stdout) {
				return usageError{"standard output is a terminal, which shows no archive; redirect it to a file"}
			}
			w = inv.stdout
		} else {
			var err error
			if f, err = os.OpenFile(output, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600); err != nil {
				return err
			}
			w = f
		}
		counted := &countingWriter{w: w}
		m, err := backup.Backup(ctx, counted, backup.Options{Admin: inv.cfg.DatabaseAdminURL,
			AssetStorage: inv.cfg.AssetStorage, Waiting: waitingFor(inv, "backup")})
		if f != nil {
			// The archive is on the disk before the backup counts as taken.
			if err == nil {
				err = f.Sync()
			}
			if closeErr := f.Close(); err == nil {
				err = closeErr
			}
			if err != nil {
				_ = os.Remove(output)
			}
		}
		if err != nil {
			return err
		}
		where := output
		if output == "-" {
			where = "standard output"
		}
		fmt.Fprintf(inv.stderr, "Backed up the instance as it was at %s, at migration %d: %d tables of %d rows, and "+
			"%d files of %d bytes, to %s, %d bytes.\n", m.TakenAt.Format(time.RFC3339), m.Migration, len(m.Tables),
			m.Rows(), len(m.Files), m.FileBytes(), where, counted.n)
		if n := len(m.MissingFiles); n > 0 {
			fmt.Fprintf(inv.stderr, "storycreep backup: warning: the assets' store did not have %d files that the "+
				"database refers to, which the archive lacks: files of a workspace or an export that the server was "+
				"deleting, or files that the store lost: %s\n", n, listSome(m.MissingFiles, 5))
		}
		fmt.Fprintln(inv.stderr, "The archive holds the instance's content, personal data, and secrets: keep it as "+
			"safely as the database.")
		if err := backup.RecordTaken(ctx, inv.cfg.DatabaseAdminURL, m.TakenAt); err != nil {
			fmt.Fprintf(inv.stderr, "storycreep backup: warning: the archive is whole, but its time was not recorded "+
				"as the last backup's: %v\n", err)
		}
		return nil
	},
}

var restoreCommand = &command{
	name:    "restore",
	summary: "Restore an archive of 'storycreep backup' into the instance",
	args:    "<archive>",
	help: `
Restores the archive that 'storycreep backup' wrote, at the path that the
argument names, into the instance: its database, and its assets' store. Stop
every server of the instance first, as with 'docker compose stop app': it
refuses a database that the server's logins are connected to. With Docker
Compose, mount the archive into a container of its own, read-only:

  docker compose run --rm -v "$PWD/storycreep.backup:/backup/storycreep.backup:ro" app restore /backup/storycreep.backup

It checks the whole archive first, and restores nothing from one that is not
whole, or that a newer version of Storycreep took, whose migrations this one
does not have. It refuses an instance that holds data, unless --replace: a
database with an account or a workspace, which first-run setup by the
configuration makes, so leave the STORYCREEP_SETUP_ settings out, or with
tables but not those of Storycreep's migrations, as another program's, or a
store that holds files, or that another database claimed within the week, as
an instance that runs on it does every hour. Never restore into the store of
an instance that still runs: the restored instance deletes the files of its
store that its own database does not refer to.

It drops everything of the database's public schema, builds the tables with
the migrations up to the backup's, loads the backup's rows, checks every
reference between them, and writes the backup's files to the store, which it
claims for the restored database. Then it applies the migrations that this
version has and the backup's did not, and records the backup's time as the
instance's last backup. The accounts, their passwords, and their API tokens
are the backup's. A restore that fails once it has dropped the schema says
so: it leaves the database without data, and files that it wrote in the
store, which a restore with --replace then replaces. One that fails once it
has loaded the backup says so too: 'storycreep migrate' finishes it.
` + adminHelp,
	loadsConfig: true,
	flags: func(fs *flag.FlagSet) {
		fs.Bool("replace", false, "replace an instance that holds data, or a store that holds files, with the backup")
	},
	run: func(ctx context.Context, inv *invocation) error {
		if len(inv.args) != 1 {
			return usageError{"expected the archive's path"}
		}
		path := inv.args[0]
		f, err := os.Open(path)
		if err != nil {
			return err
		}
		defer func() { _ = f.Close() }()
		info, err := f.Stat()
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return fmt.Errorf("%s is not a file", path)
		}
		fmt.Fprintln(inv.stderr, "Checking the archive.")
		res, err := backup.Restore(ctx, f, info.Size(), backup.RestoreOptions{
			Options: backup.Options{Admin: inv.cfg.DatabaseAdminURL, AssetStorage: inv.cfg.AssetStorage,
				Waiting: waitingFor(inv, "restore")},
			App:         inv.cfg.DatabaseURL,
			Maintenance: inv.cfg.DatabaseMaintenanceURL,
			Replace:     inv.boolFlag("replace"),
		})
		var dropped *database.SchemaDroppedError
		var notEmpty *backup.NotEmptyError
		var invalid *backup.InvalidError
		var newer *backup.NewerError
		var running *backup.ServerRunningError
		switch {
		case errors.As(err, &dropped) && errors.As(err, &notEmpty):
			// The store, which the restored rows may name, is refused before
			// the restore writes any file to it.
			return fmt.Errorf("%w; the restore had found no account and no workspace in the database, and dropped "+
				"its tables already, so the database holds no data now, but it wrote no file to the store", err)
		case errors.As(err, &dropped):
			return fmt.Errorf("%w; the restore had dropped the database's tables already, so the database holds no "+
				"data now, and the store may hold files that the restore wrote", err)
		case errors.As(err, &invalid), errors.As(err, &newer), errors.As(err, &running), errors.As(err, &notEmpty):
			return fmt.Errorf("%w; nothing was restored, and nothing was changed", err)
		case err != nil:
			// A restore that failed once it had loaded the backup says what
			// it restored all the same.
			if res != nil && res.Loaded {
				restoreWarnings(inv, res)
			}
			return err
		}
		m := res.Manifest
		fmt.Fprintf(inv.stderr, "Restored the backup of %s, which Storycreep %s took at migration %d: %d tables of %d "+
			"rows, and %d files of %d bytes.\n", m.TakenAt.Format(time.RFC3339), m.Version, m.Migration, res.Tables,
			res.Rows, len(m.Files), m.FileBytes())
		restoreWarnings(inv, res)
		fmt.Fprintln(inv.stderr, "Start the server, and sign in with an account of the backup.")
		return nil
	},
}

// restoreWarnings says, on standard error, which migrations the restore res
// applied after the backup's, and what it did not restore, or could not do.
func restoreWarnings(inv *invocation, res *backup.Restored) {
	for _, a := range res.Applied {
		fmt.Fprintf(inv.stderr, "Applied %s, which the backup's database did not have.\n", a.Name)
	}
	if n := len(res.Manifest.MissingFiles); n > 0 {
		fmt.Fprintf(inv.stderr, "storycreep restore: warning: the backup lacks %d files that its database refers "+
			"to, which its store did not have: files of a workspace or an export that the server was deleting, "+
			"or files that the store had lost: %s\n", n, listSome(res.Manifest.MissingFiles, 5))
	}
	if len(res.Skipped) > 0 {
		fmt.Fprintf(inv.stderr, "storycreep restore: warning: the backup holds tables, columns, or sequences that "+
			"Storycreep does not make, as ones made by hand in its database, which were not restored: %s\n",
			listSome(res.Skipped, 5))
	}
	if res.ClaimError != nil {
		fmt.Fprintf(inv.stderr, "storycreep restore: warning: %v; the server deletes none of the store's files that "+
			"its database does not refer to until it has claimed the store, within the hour, or, if the store holds a "+
			"claim from within the week of another database, or of this one before the restore, about a week after "+
			"that claim\n", res.ClaimError)
	}
	if res.FinishError != nil {
		fmt.Fprintf(inv.stderr, "storycreep restore: warning: the backup's rows and files are restored, but: %v\n",
			res.FinishError)
	}
}

// waitingFor returns what a command, name, says when it waits for a lock.
func waitingFor(inv *invocation, name string) func(string) {
	return func(what string) {
		fmt.Fprintf(inv.stderr, "storycreep %s: waiting for %s.\n", name, what)
	}
}

// isTerminal reports whether w is a terminal.
func isTerminal(w io.Writer) bool {
	f, ok := w.(*os.File)
	if !ok {
		return false
	}
	fi, err := f.Stat()
	return err == nil && fi.Mode()&os.ModeCharDevice != 0
}

// countingWriter counts what is written through it.
type countingWriter struct {
	w io.Writer
	n int64
}

func (c *countingWriter) Write(p []byte) (int, error) {
	n, err := c.w.Write(p)
	c.n += int64(n)
	return n, err
}

// listSome returns the first n of items, and how many more there are.
func listSome(items []string, n int) string {
	if len(items) <= n {
		return strings.Join(items, ", ")
	}
	return fmt.Sprintf("%s, and %d more", strings.Join(items[:n], ", "), len(items)-n)
}
