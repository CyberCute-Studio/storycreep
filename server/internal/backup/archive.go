// Package backup backs a Storycreep instance up into one archive while it
// runs, and restores such an archive into an instance (PRD FR-DATA-05,
// NFR-BAK-01, FR-ADMIN-06, plan note N120): `storycreep backup` and
// `storycreep restore`.
//
// An instance keeps everything in two places: its PostgreSQL database and the
// store of its assets' files, a directory or an S3 bucket (package blob). The
// archive is a zip of both, which `storycreep restore` alone reads, since the
// server's image has no pg_dump: each table's rows, as COPY writes them, read
// in one snapshot of the database, the values of its sequences, and the
// migration that the database had applied last, so that a restore builds the
// tables with the server's own migrations up to that one, loads the rows into
// them, and then applies the migrations after it; and every blob of the store,
// copied once the database has been read, while no blob is deleted
// (database.HoldOffBackup), so that the archive holds every file that a row
// of the snapshot refers to.
//
// The archive's members:
//
//	storycreep-backup.json   the manifest (Manifest), written last
//	database/<table>.copy    a table's rows, in COPY's text format, compressed
//	files/<key>              a blob of the store, under its key, as it is
package backup

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"io/fs"
	"slices"
	"strings"
	"time"

	"github.com/pressly/goose/v3"

	"github.com/CyberCute-Studio/storycreep/server/internal/asset"
	"github.com/CyberCute-Studio/storycreep/server/internal/blob"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
)

// The archive's format.
const (
	// ManifestName is the name of the manifest's member.
	ManifestName = "storycreep-backup.json"
	// Format names the format in the manifest.
	Format = "storycreep-backup"
	// FormatVersion is the version of the format that this package writes,
	// and the only one that it reads.
	FormatVersion = 1
)

// The prefixes of the members of a table's rows and of a blob.
const (
	tablePrefix = "database/"
	tableSuffix = ".copy"
	filePrefix  = "files/"
)

// maxManifestBytes is the largest manifest that a restore reads: far more
// than the manifest of an instance of millions of files takes.
const maxManifestBytes = 1 << 30

// Manifest describes an archive.
type Manifest struct {
	// Format is Format, and FormatVersion the format's version.
	Format        string `json:"format"`
	FormatVersion int    `json:"format_version"`
	// TakenAt is when the backup took its snapshot of the database, which
	// the archive holds as it was then.
	TakenAt time.Time `json:"taken_at"`
	// Version is the release of Storycreep that took the backup, as /version
	// reports it, and Commit its revision, if it records one.
	Version string `json:"version"`
	Commit  string `json:"commit,omitempty"`
	// Migration is the migration that the database had applied last.
	Migration int64 `json:"migration"`
	// PostgreSQL is the version of the database's server.
	PostgreSQL string `json:"postgresql"`
	// Tables are the database's tables, in the order of their names.
	Tables []Table `json:"tables"`
	// Sequences are the values of the database's sequences.
	Sequences []Sequence `json:"sequences"`
	// Files are the blobs of the store, in the order of their keys.
	Files []File `json:"files"`
	// MissingFiles are the keys of the blobs that a row of the snapshot
	// refers to and that the store did not have, in their order: a blob that
	// the server had deleted with the rows that refer to it still to go, as
	// the hard deletion of a workspace or the expiry of an export does, or
	// one that the store lost.
	MissingFiles []string `json:"missing_files"`
}

// Table is a table of the archive.
type Table struct {
	// Name is the table's name, in the public schema.
	Name string `json:"name"`
	// Columns are the columns that its member holds, in their order: every
	// column of the table but a generated one, which PostgreSQL computes.
	Columns []string `json:"columns"`
	// Rows is how many rows it holds.
	Rows int64 `json:"rows"`
	// Bytes and SHA256 are the size and the hash of the member's content,
	// uncompressed.
	Bytes  int64  `json:"bytes"`
	SHA256 string `json:"sha256"`
}

// Sequence is the value of a sequence of the database, as setval sets it: its
// last value, and whether nextval gave that out already (sequences).
type Sequence struct {
	Name   string `json:"name"`
	Value  int64  `json:"value"`
	Called bool   `json:"called"`
}

// File is a blob of the store.
type File struct {
	Key    string `json:"key"`
	Bytes  int64  `json:"bytes"`
	SHA256 string `json:"sha256"`
}

// Rows returns how many rows the archive's tables hold.
func (m *Manifest) Rows() int64 {
	var n int64
	for _, t := range m.Tables {
		n += t.Rows
	}
	return n
}

// FileBytes returns how many bytes the archive's files hold.
func (m *Manifest) FileBytes() int64 {
	var n int64
	for _, f := range m.Files {
		n += f.Bytes
	}
	return n
}

func tableMember(name string) string { return tablePrefix + name + tableSuffix }
func fileMember(key string) string   { return filePrefix + key }

// summer counts and hashes what is written to it.
type summer struct {
	h hash.Hash
	n int64
}

func newSummer() *summer { return &summer{h: sha256.New()} }

func (s *summer) Write(p []byte) (int, error) {
	s.h.Write(p)
	s.n += int64(len(p))
	return len(p), nil
}

func (s *summer) sum() string { return "sha256:" + hex.EncodeToString(s.h.Sum(nil)) }

// InvalidError is an archive that a restore refuses, and why: before it
// changes anything, as one that is not whole, or, for what only the tables
// that the migrations built can show, as rows that refer to rows that it does
// not hold, once it has dropped the database's schema, so that its error is a
// *database.SchemaDroppedError.
type InvalidError struct{ Reason string }

func (e *InvalidError) Error() string {
	return "the archive is not a backup that this version of Storycreep can restore: " + e.Reason
}

func invalid(format string, args ...any) error {
	return &InvalidError{Reason: fmt.Sprintf(format, args...)}
}

// NewerError is an archive of a database that a newer version of Storycreep
// migrated, whose tables this one's migrations cannot build.
type NewerError struct {
	Migration, Latest int64
	Version           string
}

func (e *NewerError) Error() string {
	return fmt.Sprintf("the backup was taken by Storycreep %s, of a database that had applied migration %d, and this "+
		"version has migrations up to %d alone: restore it with the version that took it, or a newer one",
		e.Version, e.Migration, e.Latest)
}

// archive is an archive that openArchive has checked.
type archive struct {
	manifest *Manifest
	members  map[string]*zip.File
}

// openArchive reads the archive of r, of size bytes, and checks it whole
// before anything is restored from it: its manifest, which must describe a
// backup of this format, of a migration that this version of Storycreep has,
// and every member that it names, each read through, whose size and hash must
// be the manifest's, and none other. A member that the zip compressed with
// another method than Store or Deflate, or whose CRC fails, is refused too.
func openArchive(r io.ReaderAt, size int64) (*archive, error) {
	zr, err := zip.NewReader(r, size)
	if err != nil {
		return nil, invalid("it is not a zip: %v", err)
	}
	a := &archive{members: make(map[string]*zip.File, len(zr.File))}
	for _, f := range zr.File {
		if _, dup := a.members[f.Name]; dup {
			return nil, invalid("it has two members named %q", f.Name)
		}
		if f.Method != zip.Store && f.Method != zip.Deflate {
			return nil, invalid("its member %q is compressed with the method %d", f.Name, f.Method)
		}
		a.members[f.Name] = f
	}
	mf, ok := a.members[ManifestName]
	if !ok {
		return nil, invalid("it has no %s", ManifestName)
	}
	if mf.UncompressedSize64 > maxManifestBytes {
		return nil, invalid("its manifest has %d bytes", mf.UncompressedSize64)
	}
	rc, err := mf.Open()
	if err != nil {
		return nil, invalid("read its manifest: %v", err)
	}
	dec := json.NewDecoder(io.LimitReader(rc, maxManifestBytes))
	dec.DisallowUnknownFields()
	var m Manifest
	err = dec.Decode(&m)
	_ = rc.Close()
	if err != nil {
		return nil, invalid("read its manifest: %v", err)
	}
	if err := checkManifest(&m); err != nil {
		return nil, err
	}
	a.manifest = &m
	want := map[string]bool{ManifestName: true}
	for _, t := range m.Tables {
		want[tableMember(t.Name)] = true
	}
	for _, f := range m.Files {
		want[fileMember(f.Key)] = true
	}
	for name := range a.members {
		if !want[name] {
			return nil, invalid("its member %q is not in its manifest", name)
		}
	}
	for _, t := range m.Tables {
		if err := a.verify(tableMember(t.Name), t.Bytes, t.SHA256); err != nil {
			return nil, err
		}
	}
	for _, f := range m.Files {
		if err := a.verify(fileMember(f.Key), f.Bytes, f.SHA256); err != nil {
			return nil, err
		}
	}
	return a, nil
}

// checkManifest checks what the manifest says of itself.
func checkManifest(m *Manifest) error {
	switch {
	case m.Format != Format:
		return invalid("its manifest's format is %q, not %q", m.Format, Format)
	case m.FormatVersion != FormatVersion:
		return invalid("its format's version is %d, and this version of Storycreep reads version %d alone",
			m.FormatVersion, FormatVersion)
	case m.TakenAt.IsZero():
		return invalid("its manifest does not say when it was taken")
	case m.Migration <= 0:
		return invalid("its manifest does not say which migration the database had applied")
	case len(m.Tables) == 0:
		return invalid("it holds no table")
	}
	latest, err := latestMigration()
	if err != nil {
		return err
	}
	if m.Migration > latest {
		return &NewerError{Migration: m.Migration, Latest: latest, Version: m.Version}
	}
	tables := map[string]bool{}
	for _, t := range m.Tables {
		switch {
		case t.Name == "" || strings.ContainsAny(t.Name, "/\\"):
			return invalid("it holds a table named %q", t.Name)
		case tables[t.Name]:
			return invalid("it holds the table %q twice", t.Name)
		case len(t.Columns) == 0:
			return invalid("its table %q has no column", t.Name)
		case t.Rows < 0 || t.Bytes < 0:
			return invalid("its table %q has a negative size", t.Name)
		}
		tables[t.Name] = true
		if slices.Contains(t.Columns, "") || len(slices.Compact(slices.Sorted(slices.Values(t.Columns)))) !=
			len(t.Columns) {
			return invalid("its table %q names a column twice, or one without a name", t.Name)
		}
	}
	sequences := map[string]bool{}
	for _, s := range m.Sequences {
		if s.Name == "" || sequences[s.Name] {
			return invalid("it holds the sequence %q twice, or one without a name", s.Name)
		}
		sequences[s.Name] = true
	}
	keys := map[string]bool{}
	for _, f := range m.Files {
		switch {
		case blob.CheckKey(f.Key) != nil || f.Key == asset.OwnerKey:
			return invalid("it holds a file under the key %q, which no blob of the assets has", f.Key)
		case keys[f.Key]:
			return invalid("it holds the file %q twice", f.Key)
		case f.Bytes < 0:
			return invalid("its file %q has a negative size", f.Key)
		}
		keys[f.Key] = true
	}
	return nil
}

// latestMigration returns the newest of this version's migrations.
func latestMigration() (int64, error) {
	names, err := fs.Glob(database.Migrations(), "*.sql")
	if err != nil {
		return 0, fmt.Errorf("read the migrations: %w", err)
	}
	var latest int64
	for _, name := range names {
		v, err := goose.NumericComponent(name)
		if err != nil {
			return 0, fmt.Errorf("read the migrations: %s: %w", name, err)
		}
		latest = max(latest, v)
	}
	return latest, nil
}

// verify reads the member name through, and returns an error unless it has
// size bytes, whose hash is sum.
func (a *archive) verify(name string, size int64, sum string) error {
	f := a.members[name]
	if f == nil {
		return invalid("it has no member %q, which its manifest names", name)
	}
	if f.UncompressedSize64 != uint64(size) {
		return invalid("its member %q has %d bytes, and its manifest says %d", name, f.UncompressedSize64, size)
	}
	rc, err := f.Open()
	if err != nil {
		return invalid("read its member %q: %v", name, err)
	}
	defer rc.Close()
	s := newSummer()
	if _, err := io.Copy(s, io.LimitReader(rc, size+1)); err != nil {
		return invalid("read its member %q: %v", name, err)
	}
	if s.n != size || s.sum() != sum {
		return invalid("its member %q is not what its manifest says, as a copy that was cut short or changed", name)
	}
	return nil
}

// open opens the member name, which openArchive has checked.
func (a *archive) open(name string) (io.ReadCloser, error) {
	f := a.members[name]
	if f == nil {
		return nil, errors.New("backup: no member " + name)
	}
	return f.Open()
}
