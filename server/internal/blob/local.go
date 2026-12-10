package blob

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"slices"
	"strings"
	"time"
)

// Local is the local driver: it keeps each blob as a file of a directory,
// at the path of its key, through an os.Root, so that nothing it does
// reaches outside the directory.
type Local struct {
	root *os.Root
}

var _ Store = (*Local)(nil)

// The permissions of what the local driver creates: the server's user alone
// writes, and its group reads, so that a backup that runs as the group may.
const (
	dirPerm  = 0o750
	filePerm = 0o640
)

// tempPrefix starts the name of a file that Put is writing, which no key
// names, because a key's segment never starts with a dot (CheckKey).
const tempPrefix = ".put-"

// OpenLocal returns a local driver that keeps its blobs in the directory
// dir, which it creates, with its parents, if it does not exist. Close
// releases it.
func OpenLocal(dir string) (*Local, error) {
	if err := os.MkdirAll(dir, dirPerm); err != nil {
		return nil, fmt.Errorf("blob: create the directory of the local driver: %w", err)
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, fmt.Errorf("blob: open the directory of the local driver: %w", err)
	}
	return &Local{root: root}, nil
}

// Dir returns the directory that the driver keeps its blobs in.
func (l *Local) Dir() string {
	return l.root.Name()
}

// Close releases the directory.
func (l *Local) Close() error {
	return l.root.Close()
}

// Put writes data to a new file next to the key's, syncs it, and renames it
// to the key's, which replaces the old file at once, so that a reader opens
// either file whole, and then syncs the file's directory, and each directory
// above it, so that once Put returns, the file survives a crash of the host
// under its key, as the row of an asset that a transaction commits next
// expects. A Put whose context ends before the file is renamed, as an
// upload's whose client went away, stores nothing, as a request of the S3
// driver that is cut short stores nothing, rather than leave a blob that its
// caller will not refer to.
func (l *Local) Put(ctx context.Context, key string, data []byte, contentType string) error {
	w, err := l.Create(ctx, key, contentType)
	if err != nil {
		return err
	}
	defer func() { _ = w.Abort() }()
	if _, err := w.Write(data); err != nil {
		return err
	}
	return w.Commit()
}

// Create opens a new file next to the key's, which Commit syncs and renames
// to the key's, as Put does.
func (l *Local) Create(ctx context.Context, key, _ string) (Writer, error) {
	if err := CheckKey(key); err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	dir := path.Dir(key)
	if err := l.root.MkdirAll(dir, dirPerm); err != nil {
		return nil, fmt.Errorf("blob: create the directory of %s: %w", key, err)
	}
	tmp := path.Join(dir, tempPrefix+rand.Text())
	f, err := l.root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, filePerm)
	if err != nil {
		return nil, fmt.Errorf("blob: create a file for %s: %w", key, err)
	}
	return &localWriter{l: l, ctx: ctx, key: key, dir: dir, tmp: tmp, f: f}, nil
}

// localWriter is the local driver's Writer, of the file tmp.
type localWriter struct {
	l             *Local
	ctx           context.Context
	key, dir, tmp string
	f             *os.File
	// ended says that Commit or Abort has been called.
	ended bool
}

// Write writes p to the file, unless the Writer's context has ended.
func (w *localWriter) Write(p []byte) (int, error) {
	if w.ended {
		return 0, fmt.Errorf("blob: write %s: the writer has ended", w.key)
	}
	if err := w.ctx.Err(); err != nil {
		return 0, err
	}
	n, err := w.f.Write(p)
	if err != nil {
		return n, fmt.Errorf("blob: write %s: %w", w.key, err)
	}
	return n, nil
}

// Commit syncs the file, renames it to the key's, and syncs the directories
// above it, as Put's doc says.
func (w *localWriter) Commit() (err error) {
	if w.ended {
		return fmt.Errorf("blob: store %s: the writer has ended", w.key)
	}
	w.ended = true
	defer func() {
		if err != nil {
			_ = w.f.Close()
			_ = w.l.root.Remove(w.tmp)
		}
	}()
	if err = w.f.Sync(); err != nil {
		return fmt.Errorf("blob: write %s: %w", w.key, err)
	}
	if err = w.f.Close(); err != nil {
		return fmt.Errorf("blob: write %s: %w", w.key, err)
	}
	if err = w.ctx.Err(); err != nil {
		return err
	}
	if err = w.l.root.Rename(w.tmp, w.key); err != nil {
		return fmt.Errorf("blob: store %s: %w", w.key, err)
	}
	// The directory holds the file's new name, and each of its parents the
	// name of the one below, which MkdirAll may have created, here or in a
	// Put into the same directory at the same moment, which has not yet
	// synced it, so every one of them is synced, up to the store's own.
	for d := w.dir; ; d = path.Dir(d) {
		if err = syncDir(w.l.root, d); err != nil {
			return fmt.Errorf("blob: store %s: sync its directory: %w", w.key, err)
		}
		if d == "." {
			return nil
		}
	}
}

// Abort closes and removes the file, unless Commit or Abort has ended the
// Writer already.
func (w *localWriter) Abort() error {
	if w.ended {
		return nil
	}
	w.ended = true
	_ = w.f.Close()
	if err := w.l.root.Remove(w.tmp); err != nil {
		return fmt.Errorf("blob: discard %s: %w", w.key, err)
	}
	return nil
}

// Open opens the key's file.
func (l *Local) Open(ctx context.Context, key string) (io.ReadCloser, Info, error) {
	if err := CheckKey(key); err != nil {
		return nil, Info{}, err
	}
	if err := ctx.Err(); err != nil {
		return nil, Info{}, err
	}
	f, err := l.root.Open(key)
	if err != nil {
		return nil, Info{}, localError(key, err)
	}
	st, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, Info{}, localError(key, err)
	}
	if !st.Mode().IsRegular() {
		_ = f.Close()
		return nil, Info{}, ErrNotFound
	}
	return f, Info{Key: key, Size: st.Size(), Modified: st.ModTime()}, nil
}

// Stat reads the Info of the key's file.
func (l *Local) Stat(ctx context.Context, key string) (Info, error) {
	if err := CheckKey(key); err != nil {
		return Info{}, err
	}
	if err := ctx.Err(); err != nil {
		return Info{}, err
	}
	st, err := l.root.Stat(key)
	if err != nil {
		return Info{}, localError(key, err)
	}
	if !st.Mode().IsRegular() {
		return Info{}, ErrNotFound
	}
	return Info{Key: key, Size: st.Size(), Modified: st.ModTime()}, nil
}

// Delete removes the key's file.
func (l *Local) Delete(ctx context.Context, key string) error {
	if err := CheckKey(key); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := l.root.Remove(key); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("blob: delete %s: %w", key, err)
	}
	return nil
}

// RemoveEmpty removes the directory of prefix, and each directory under it,
// that holds no file, as once every key that starts with prefix is deleted,
// which removes the keys' files alone, and leaves the directories that hold
// a file, as one that a Put writes meanwhile, or one that no key may name,
// without an error. A prefix whose directory does not
// exist has none to remove. It is for a prefix that nothing stores under any
// longer, as a workspace's once it is deleted for good: a Put under it at
// the same time may find its directory removed, and fail.
func (l *Local) RemoveEmpty(ctx context.Context, prefix string) error {
	if err := checkPrefix(prefix); err != nil {
		return err
	}
	if prefix == "" {
		return errors.New("blob: RemoveEmpty takes a prefix, and never removes the directory of the store")
	}
	if _, err := l.removeEmpty(ctx, strings.TrimSuffix(prefix, "/")); err != nil {
		return fmt.Errorf("blob: remove the empty directories of %s: %w", prefix, err)
	}
	return nil
}

// removeEmpty removes each directory under dir that holds no file, and then
// dir, if it holds nothing then, and reports whether it removed dir.
func (l *Local) removeEmpty(ctx context.Context, dir string) (bool, error) {
	if err := ctx.Err(); err != nil {
		return false, err
	}
	entries, err := l.readDir(dir)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return true, nil
	case err != nil:
		return false, err
	}
	empty := true
	for _, e := range entries {
		if !e.IsDir() {
			empty = false
			continue
		}
		removed, err := l.removeEmpty(ctx, path.Join(dir, e.Name()))
		if err != nil {
			return false, err
		}
		empty = empty && removed
	}
	if !empty {
		return false, nil
	}
	if err := l.root.Remove(dir); err != nil && !errors.Is(err, fs.ErrNotExist) {
		// A directory that a Put has written to meanwhile stays.
		if rest, readErr := l.readDir(dir); readErr == nil && len(rest) > 0 {
			return false, nil
		}
		return false, err
	}
	return true, nil
}

// staleTemp is how long after it was last written a file that Put or a Writer
// was writing is left behind, as when the process died while it wrote. Nothing
// still writes it by then: Put writes a file of 50 MB at most, in moments, and
// a Writer, which may stream gigabytes, must write again or finish within this
// time, as the job that holds one does, whose timeout is under an hour
// (jobs.Timeout).
const staleTemp = time.Hour

// List walks the directory of prefix, and each of its directories, in the
// order of the keys, which is not the order of the names of a directory's
// entries: a directory's keys follow its name and a slash, so the keys of a
// directory a follow those of a-1, because a hyphen sorts before a slash. It
// skips the files that Put is writing, and removes those that a Put left
// behind more than staleTemp ago, as when the process died while it wrote,
// which no key names, and nothing else would ever remove, and the files whose
// keys sort before after, and goes into no directory whose keys all do, nor
// into one whose name no segment of a key may have.
func (l *Local) List(ctx context.Context, prefix, after string, fn func(Info) error) error {
	if err := checkPrefix(prefix); err != nil {
		return err
	}
	start := strings.TrimSuffix(prefix, "/")
	if start == "" {
		start = "."
	}
	err := l.walk(ctx, start, after, fn)
	if err != nil {
		return fmt.Errorf("blob: list %s: %w", prefix, err)
	}
	return nil
}

// walk calls fn with the Info of each file of the directory dir, and of its
// directories, whose key sorts after after, in the order of their keys
// (List), and goes into no directory whose keys all sort before it. A
// directory that does not exist lists nothing: the prefix's may not, and one
// under it may have been removed since its parent was read, as RemoveEmpty
// removes those that hold no file, while a walk that copies every file, as a
// backup's, may take hours to reach it.
func (l *Local) walk(ctx context.Context, dir, after string, fn func(Info) error) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	entries, err := l.readDir(dir)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil
	case err != nil:
		return err
	}
	// Only the entries that may hold a key after after are sorted, so that a
	// listing after a key of a directory of many files, as the orphan
	// reconciliation makes first, sorts only those. A listing from the
	// first, which it makes next, until it reaches that key, sorts them all,
	// as List has no key to end at.
	listed := entries[:0]
	for _, e := range entries {
		p := path.Join(dir, e.Name())
		switch {
		case strings.HasPrefix(e.Name(), tempPrefix) && e.Type().IsRegular():
			l.removeStale(e, p)
		case strings.HasPrefix(e.Name(), "."):
		case e.IsDir() && checkSegments(e.Name()) != nil:
			// No key names a blob in a directory that no segment of a key
			// may name, as lost+found at the root of a file system, which
			// the server's user may not read, or a NAS indexer's @eaDir.
		case e.IsDir():
			// Every key of the directory starts with its path and a slash, so
			// all of them sort before after if after sorts after that, and
			// does not start with it.
			if d := p + "/"; after <= d || strings.HasPrefix(after, d) {
				listed = append(listed, e)
			}
		case e.Type().IsRegular() && p > after:
			listed = append(listed, e)
		}
	}
	// A directory sorts as its name and a slash would, which its keys start
	// with.
	sortName := func(e fs.DirEntry) string {
		if e.IsDir() {
			return e.Name() + "/"
		}
		return e.Name()
	}
	slices.SortFunc(listed, func(a, b fs.DirEntry) int { return strings.Compare(sortName(a), sortName(b)) })
	for _, e := range listed {
		p := path.Join(dir, e.Name())
		if e.IsDir() {
			if err := l.walk(ctx, p, after, fn); err != nil {
				return err
			}
			continue
		}
		info, err := e.Info()
		if errors.Is(err, fs.ErrNotExist) {
			// Deleted while the walk went on.
			continue
		}
		if err != nil {
			return err
		}
		if err := fn(Info{Key: p, Size: info.Size(), Modified: info.ModTime()}); err != nil {
			return err
		}
	}
	return nil
}

// readDir returns the entries of the directory dir, in the order that the
// file system keeps them, rather than sorted, as fs.ReadDir returns them.
func (l *Local) readDir(dir string) ([]fs.DirEntry, error) {
	f, err := l.root.Open(dir)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	entries, err := f.ReadDir(-1)
	// Windows answers a listing of a file's entries as it answers a path that
	// does not exist (ERROR_PATH_NOT_FOUND, which syscall.ENOTDIR is there
	// too), which walk takes for a prefix of no keys, where Linux and macOS
	// answer ENOTDIR: a file that stands where the directory would be fails
	// the listing on every system.
	if errors.Is(err, fs.ErrNotExist) {
		if info, statErr := f.Stat(); statErr == nil && !info.IsDir() {
			return nil, &fs.PathError{Op: "readdir", Path: dir, Err: errNotDirectory}
		}
	}
	return entries, err
}

// errNotDirectory is the error of a listing of a file's entries (readDir).
var errNotDirectory = errors.New("not a directory")

// removeStale removes the file e, at p, that Put was writing, if it was last
// written more than staleTemp ago. A file that cannot be removed now is left
// for the next List.
func (l *Local) removeStale(e fs.DirEntry, p string) {
	if info, err := e.Info(); err == nil && time.Since(info.ModTime()) > staleTemp {
		_ = l.root.Remove(p)
	}
}

// SignedURL returns false: the server serves the local driver's blobs
// itself, after it checks the user's access (FR-ASSET-01).
func (l *Local) SignedURL(context.Context, string, time.Duration, string, string) (string, bool, error) {
	return "", false, nil
}

// localError returns ErrNotFound for an error that says that the key's file
// does not exist, and the error, with the key, otherwise.
func localError(key string, err error) error {
	if errors.Is(err, fs.ErrNotExist) {
		return ErrNotFound
	}
	return fmt.Errorf("blob: read %s: %w", key, err)
}
