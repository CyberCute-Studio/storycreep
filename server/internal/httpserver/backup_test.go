package httpserver

import (
	"bytes"
	"context"
	"crypto/rand"
	"io"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/backup"
	"github.com/CyberCute-Studio/storycreep/server/internal/backup/backuptest"
	"github.com/CyberCute-Studio/storycreep/server/internal/blob"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/dbtest"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
)

// storeDir returns the directory of the local driver that the server s
// stores its assets' files in.
func storeDir(t *testing.T, s *server) string {
	t.Helper()
	store, err := s.assets.Storage().Store(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	local, ok := store.(*blob.Local)
	if !ok {
		t.Fatalf("the server stores its files in %T, not a directory", store)
	}
	return local.Dir()
}

// restoreInto restores the archive into a new, empty database and a new,
// empty directory, and returns them.
func restoreInto(t *testing.T, archive []byte) (*dbtest.Database, string, *backup.Restored) {
	t.Helper()
	d, dir := dbtest.Empty(t), t.TempDir()
	res, err := backup.Restore(context.Background(), bytes.NewReader(archive), int64(len(archive)),
		backup.RestoreOptions{Options: backup.Options{Admin: d.AdminURL, AssetStorage: &config.AssetStorage{Dir: dir}},
			App: d.AppURL, Maintenance: d.MaintenanceURL})
	if err != nil {
		t.Fatal(err)
	}
	return d, dir, res
}

// getOK returns the body of a GET of path as si, which must answer 200.
func getOK(t *testing.T, h http.Handler, si signedIn, path string) []byte {
	t.Helper()
	res := call(h, http.MethodGet, path, nil, si.header(false))
	if res.status != http.StatusOK {
		t.Fatalf("GET %s: %d %s", path, res.status, res.body)
	}
	return res.body
}

// TestBackupRestore backs up an instance with a workspace of two members,
// a project with a board, nodes, a component, a comment, a play state, an
// asset, a published release, and a ready export, restores it into an empty
// database and an empty directory, and checks that the restored instance
// holds every row and every file of the backed-up one, and serves the same
// projects, releases, members, and assets to the same accounts.
//
// Verifies: FR-DATA-05/AC1, NFR-BAK-01
func TestBackupRestore(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f := newAuthoringFixture(t)
	h := f.s.main
	newAccount(t, h, "jo@example.com")
	jo := signIn(t, h, "jo@example.com")
	link := createInvite(t, h, f.owner, f.ws, "", "editor")
	accepted(t, acceptInvite(t, h, jo, linkToken(t, link.URL)))
	e := waitForExport(t, f, f.owner, askExport(t, h, f.owner, f.project, map[string]any{}).ID)
	// Nothing changes the instance once its workers stop, so that it can be
	// compared with the restored one.
	if err := f.workers.Stop(ctx); err != nil {
		t.Fatal(err)
	}
	srcDir := storeDir(t, f.s)
	var archive bytes.Buffer
	m, err := backup.Backup(ctx, &archive, backup.Options{Admin: f.d.AdminURL,
		AssetStorage: &config.AssetStorage{Dir: srcDir}})
	if err != nil {
		t.Fatal(err)
	}
	if len(m.MissingFiles) != 0 || len(m.Files) < 2 {
		t.Fatalf("the backup's files are %+v, and it misses %v", m.Files, m.MissingFiles)
	}

	d, dir, _ := restoreInto(t, archive.Bytes())
	got, want := backuptest.Tables(t, d.AdminURL), backuptest.Tables(t, f.d.AdminURL)
	for _, name := range slices.Sorted(maps.Keys(want)) {
		if !slices.Equal(got[name], want[name]) {
			t.Errorf("the restored table %s has %d rows, and the backed-up one %d:\n%v\nwant\n%v", name,
				len(got[name]), len(want[name]), got[name], want[name])
		}
	}
	for _, name := range []string{"project", "snapshot", "snapshot_file", "membership", "asset", "authoring_export"} {
		if len(want[name]) == 0 {
			t.Errorf("the backed-up instance has no row of %s to compare", name)
		}
	}
	if got, want := backuptest.Sequences(t, d.AdminURL), backuptest.Sequences(t, f.d.AdminURL); !maps.Equal(got,
		want) {
		t.Errorf("the restored sequences are %v, want %v", got, want)
	}
	srcStore, err := blob.OpenLocal(srcDir)
	if err != nil {
		t.Fatal(err)
	}
	defer srcStore.Close()
	dstStore, err := blob.OpenLocal(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer dstStore.Close()
	if got, want := backuptest.Files(t, dstStore), backuptest.Files(t, srcStore); !maps.Equal(got, want) {
		t.Errorf("the restored files are %v, want %v", got, want)
	}

	// The restored instance answers its accounts as the backed-up one did.
	s := serverOn(t, d, inviteEnv("open", map[string]string{"STORYCREEP_ASSET_STORAGE": dir}))
	owner, editor := signIn(t, s.main, "admin@example.com"), signIn(t, s.main, "jo@example.com")
	for _, c := range []struct {
		si   [2]signedIn
		path string
	}{
		{[2]signedIn{f.owner, owner}, projectsPath(f.ws)},
		{[2]signedIn{f.owner, owner}, membersPath(f.ws)},
		{[2]signedIn{jo, editor}, projectPath(f.project)},
		{[2]signedIn{jo, editor}, snapshotsPath(f.project)},
		{[2]signedIn{jo, editor}, snapshotsPath(f.project) + "/" + f.release.ID},
		{[2]signedIn{jo, editor}, assetPath(f.project, f.coverAssetID)},
		{[2]signedIn{jo, editor}, assetPath(f.project, f.coverAssetID) + "/content"},
		{[2]signedIn{f.owner, owner}, authoringExportsPath(f.project) + "/" + e.ID + "/download"},
	} {
		if before, after := getOK(t, h, c.si[0], c.path), getOK(t, s.main, c.si[1], c.path); !bytes.Equal(before, after) {
			t.Errorf("GET %s answers\n%s\nafter the restore, and\n%s\nbefore", c.path, after, before)
		}
	}
	if content := getOK(t, s.main, editor, assetPath(f.project, f.coverAssetID)+"/content"); !bytes.Equal(content,
		f.cover) {
		t.Error("the restored instance serves another file of the cover")
	}
}

// pausingWriter passes what is written to it on to w, but first, at its
// first write, closes paused and waits until resume is closed.
type pausingWriter struct {
	w              io.Writer
	once           sync.Once
	paused, resume chan struct{}
}

func (p *pausingWriter) Write(b []byte) (int, error) {
	p.once.Do(func() {
		close(p.paused)
		<-p.resume
	})
	return p.w.Write(b)
}

// TestBackupWhileRunning backs an instance up while its users change it:
// the backup holds its snapshot of the database open, and its locks of the
// tables, while a member adds a node and uploads an image, which neither
// waits for the backup; the restored instance holds what the instance held
// when the backup took its snapshot, and not what was added after it, and
// every row of it refers to rows that it holds, as the restore checks.
//
// Verifies: FR-DATA-05/AC3, NFR-BAK-01
func TestBackupWhileRunning(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	f := newAuthoringFixture(t)
	h := f.s.main
	// Enough rows, of text that does not compress well, that the archive's
	// writer is written to while the backup copies the tables, rather than
	// only once it has copied the files.
	var cmds []wireCommand
	for range 120 {
		cmds = append(cmds, wireCommand{Type: "node.create", Payload: map[string]any{"id": newNodeID(),
			"board_id": f.board, "type": "element", "kind": "narration", "title": rand.Text(),
			"text": paragraph(rand.Text() + " " + rand.Text()), "position": map[string]int{"x": 0, "y": 0}}})
	}
	sendBatch(t, h, f.owner, f.project, cmds...)
	nodesBefore := countRows(t, f.d, "SELECT count(*) FROM node")

	srcDir := storeDir(t, f.s)
	path := filepath.Join(t.TempDir(), "storycreep.backup")
	out, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer out.Close()
	w := &pausingWriter{w: out, paused: make(chan struct{}), resume: make(chan struct{})}
	resume := sync.OnceFunc(func() { close(w.resume) })
	defer resume()
	type result struct {
		m   *backup.Manifest
		err error
	}
	done := make(chan result, 1)
	go func() {
		m, err := backup.Backup(ctx, w, backup.Options{Admin: f.d.AdminURL,
			AssetStorage: &config.AssetStorage{Dir: srcDir}})
		done <- result{m, err}
	}()
	select {
	case <-w.paused:
	case r := <-done:
		t.Fatalf("the backup ended before it wrote anything: %v", r.err)
	}
	// The backup's session is in its transaction, which holds its snapshot,
	// and its locks of the tables. The database server is shared with the
	// tests that run in parallel, whose backups read databases of their own.
	if n := countRows(t, f.d, `SELECT count(*) FROM pg_stat_activity
		WHERE application_name = 'storycreep-backup' AND xact_start IS NOT NULL
			AND datname = current_database()`); n != 1 {
		resume()
		t.Fatalf("%d sessions of the backup are in a transaction while it writes the tables", n)
	}
	// The users' changes run on the test's goroutine; one that waited for
	// the backup is let go after a while, so that the test ends, and fails.
	waited := time.AfterFunc(30*time.Second, resume)
	added := newNodeID()
	sendBatch(t, h, f.owner, f.project, wireCommand{Type: "node.create", Payload: map[string]any{"id": added,
		"board_id": f.board, "type": "element", "kind": "narration", "title": "Added meanwhile",
		"position": map[string]int{"x": 0, "y": 0}}})
	upload(t, h, f.owner, f.project, testPNG(t, 7, 9), http.StatusCreated)
	if !waited.Stop() {
		t.Fatal("the users' changes waited for the backup")
	}
	resume()
	r := <-done
	if r.err != nil {
		t.Fatal(r.err)
	}
	if err := out.Close(); err != nil {
		t.Fatal(err)
	}
	archive, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	d, _, _ := restoreInto(t, archive)
	if got := countRows(t, d, "SELECT count(*) FROM node"); got != nodesBefore {
		t.Errorf("the restored instance has %d nodes, and the instance had %d when the backup began", got,
			nodesBefore)
	}
	addedID, err := ids.Decode(ids.Node, added)
	if err != nil {
		t.Fatal(err)
	}
	if got := countRows(t, d, "SELECT count(*) FROM node WHERE id = $1", addedID); got != 0 {
		t.Error("the restored instance has the node that was added after the backup's snapshot")
	}
	if got := countRows(t, d, "SELECT count(*) FROM asset"); got != 1 {
		t.Errorf("the restored instance has %d assets, want the one that the snapshot held", got)
	}
	if got := countRows(t, f.d, "SELECT count(*) FROM node WHERE id = $1", addedID); got != 1 {
		t.Error("the instance does not have the node that was added during the backup")
	}
}
