// Package migrationcheck enforces that a migration is immutable once it is on
// the main branch (PRD FR-ADMIN-04 AC2). A database that applied a migration
// never applies it again, so an edited migration would run in its new form
// only on fresh installs, and the upgrade test, which seeds a database from
// older migrations (Seed), would never run it either. Deleting or renaming
// one breaks every database that applied it. Adding migrations is the only
// change allowed.
package migrationcheck

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"testing/fstest"

	"github.com/CyberCute-Studio/storycreep/server/internal/gitexec"
	"github.com/CyberCute-Studio/storycreep/server/internal/release"
)

// Problem is a migration on the base that the change edits or removes.
type Problem struct {
	Name string
	Msg  string
}

func (p Problem) String() string {
	return p.Name + ": " + p.Msg
}

// Compare returns a problem for each migration, a .sql file, in base that
// head does not have with the same content. Migrations that only head has
// are new, which is allowed.
func Compare(base, head fs.FS) ([]Problem, error) {
	names, err := fs.Glob(base, "*.sql")
	if err != nil {
		return nil, err
	}
	var problems []Problem
	for _, name := range names {
		was, err := fs.ReadFile(base, name)
		if err != nil {
			return nil, err
		}
		is, err := fs.ReadFile(head, name)
		switch {
		case errors.Is(err, fs.ErrNotExist):
			problems = append(problems, Problem{name, "is on the main branch and was deleted or renamed; " +
				"a merged migration is never removed, so restore it"})
		case err != nil:
			return nil, err
		case !bytes.Equal(was, is):
			problems = append(problems, Problem{name, "is on the main branch and was changed; a merged migration " +
				"is never edited, so restore it and add a new migration for the change"})
		}
	}
	return problems, nil
}

// Result is the outcome of Check.
type Result struct {
	// Base is the commit the migrations were compared with.
	Base string
	// Checked is the number of migrations on Base.
	Checked  int
	Problems []Problem
}

// Check compares the migrations in the directory dir, as they are in the
// working tree, with the ones at the commit where the current branch forked
// from base, such as origin/main. Comparing with the fork point rather than
// base itself keeps migrations that base gained since from counting as
// deleted. dir must exist, in a git repository with the history of both, so a
// shallow clone needs its full history fetched first.
func Check(ctx context.Context, dir, base string) (Result, error) {
	// git keeps no empty directory, so a change that deletes every migration
	// deletes the directory too, and git cannot run in it.
	if _, err := os.Stat(dir); errors.Is(err, fs.ErrNotExist) {
		return Result{}, fmt.Errorf("the migrations directory %s does not exist; if the change deleted every "+
			"migration, restore the ones on %s, because a merged migration is never deleted", dir, base)
	}
	fork, err := gitexec.ForkPoint(ctx, dir, base)
	if err != nil {
		return Result{}, err
	}
	baseFS, err := Tree(ctx, dir, fork)
	if err != nil {
		return Result{}, err
	}
	head, err := Tree(ctx, dir, "")
	if err != nil {
		return Result{}, err
	}
	problems, err := Compare(baseFS, head)
	if err != nil {
		return Result{}, err
	}
	names, _ := fs.Glob(baseFS, "*.sql")
	return Result{Base: fork, Checked: len(names), Problems: problems}, nil
}

// Seeded describes the migrations that Seed wrote.
type Seeded struct {
	// From says whose they are: "the release v0.1.0", or, before the first
	// release, "origin/main at <commit>".
	From       string
	Migrations int
}

// Seed writes the migrations that the upgrade test seeds a database with to
// the directory out, which it makes: the previous release's
// (release.Previous), of the directory dir, or, before the first release,
// those at the commit where the current branch forked from base, so that
// every new migration is still tested as an upgrade (PRD FR-ADMIN-04 AC2).
// A release without migrations in dir, as where the directory was moved
// since, fails it, as nothing would be upgraded. out must be new or empty. It
// needs the history of both and the releases' tags.
func Seed(ctx context.Context, dir, base, out string) (Seeded, error) {
	var from, rev string
	previous, released, err := release.Previous(ctx, dir, "HEAD")
	if err != nil {
		return Seeded{}, err
	}
	if released {
		from, rev = "the release "+previous.Tag(), "refs/tags/"+previous.Tag()
	} else {
		if rev, err = gitexec.ForkPoint(ctx, dir, base); err != nil {
			return Seeded{}, err
		}
		from = fmt.Sprintf("%s at %.12s", base, rev)
	}
	tree, err := Tree(ctx, dir, rev)
	if err != nil {
		return Seeded{}, err
	}
	names, err := fs.Glob(tree, "*.sql")
	if err != nil {
		return Seeded{}, err
	}
	if released && len(names) == 0 {
		return Seeded{}, fmt.Errorf("%s has no migrations in %s: have this command read them where the release has them", from, dir)
	}
	if err := os.MkdirAll(out, 0o755); err != nil {
		return Seeded{}, err
	}
	if was, err := os.ReadDir(out); err != nil {
		return Seeded{}, err
	} else if len(was) > 0 {
		return Seeded{}, fmt.Errorf("%s is not empty", out)
	}
	for _, name := range names {
		b, err := fs.ReadFile(tree, name)
		if err != nil {
			return Seeded{}, err
		}
		if err := os.WriteFile(filepath.Join(out, name), b, 0o644); err != nil {
			return Seeded{}, err
		}
	}
	return Seeded{From: from, Migrations: len(names)}, nil
}

// Tree returns the files directly in the directory dir as they are at the
// commit rev, or in the working tree if rev is empty. A directory that does
// not exist at rev, such as before the first migration, has no files.
func Tree(ctx context.Context, dir, rev string) (fs.FS, error) {
	if rev == "" {
		return os.DirFS(dir), nil
	}
	files := fstest.MapFS{}
	out, err := gitexec.Run(ctx, dir, "", "ls-tree", "-z", rev, "--", ".")
	if err != nil {
		return nil, fmt.Errorf("list the migrations at %s: %w", rev, err)
	}
	var names, objects []string
	for entry := range strings.SplitSeq(strings.TrimSuffix(out, "\x00"), "\x00") {
		if entry == "" {
			continue
		}
		// <mode> SP <type> SP <object> TAB <path>
		meta, name, ok := strings.Cut(entry, "\t")
		fields := strings.Fields(meta)
		if !ok || len(fields) != 3 {
			return nil, fmt.Errorf("list the migrations at %s: unexpected git ls-tree output %q", rev, entry)
		}
		if fields[1] != "blob" || path.Base(name) != name {
			continue
		}
		names = append(names, name)
		objects = append(objects, fields[2])
	}
	contents, err := readBlobs(ctx, dir, objects)
	if err != nil {
		return nil, fmt.Errorf("read the migrations at %s: %w", rev, err)
	}
	for i, name := range names {
		files[name] = &fstest.MapFile{Data: contents[i]}
	}
	return files, nil
}

// readBlobs returns the contents of the blobs named by objects, read with a
// single git cat-file --batch, whatever their number. For each object, its
// output is a line "<object> <type> <size>", the content, and a newline.
func readBlobs(ctx context.Context, dir string, objects []string) ([][]byte, error) {
	if len(objects) == 0 {
		return nil, nil
	}
	out, err := gitexec.Run(ctx, dir, strings.Join(objects, "\n")+"\n", "cat-file", "--batch")
	if err != nil {
		return nil, err
	}
	contents := make([][]byte, len(objects))
	for i, object := range objects {
		header, rest, ok := strings.Cut(out, "\n")
		fields := strings.Fields(header)
		if !ok || len(fields) != 3 || fields[0] != object || fields[1] != "blob" {
			return nil, fmt.Errorf("unexpected git cat-file output %q for %s", header, object)
		}
		size, err := strconv.Atoi(fields[2])
		if err != nil || size < 0 || size > len(rest)-1 || rest[size] != '\n' {
			return nil, fmt.Errorf("unexpected git cat-file output %q for %s", header, object)
		}
		contents[i] = []byte(rest[:size])
		out = rest[size+1:]
	}
	return contents, nil
}
