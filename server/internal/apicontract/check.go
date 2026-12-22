package apicontract

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/gitexec"
	"github.com/CyberCute-Studio/storycreep/server/internal/release"
)

// OverrideTrailer is the trailer with which a commit of a pull request says
// why the pull request may break the API. Until the first release, no
// client depends on v1, so a breaking change needs only a recorded reason
// (PRD FR-API-01 AC3). Once there is one, Check reads no reason.
const OverrideTrailer = "API-Break"

// Override is a reason, which a commit gives, for breaking the API.
type Override struct {
	Commit string
	Reason string
}

// Result is the outcome of Check.
type Result struct {
	// Release is the tag of the release that the document was compared
	// with, the one before the commit checked out, as v0.1.0, or "" before
	// the first release.
	Release string
	// Base is the commit that the document was compared with: the
	// release's, or, before the first release, where the current branch
	// forked from the main branch, or "" where Check was given none.
	Base string
	// Missing is set if, before the first release, the document did not
	// exist at Base, so that there was nothing to compare it with.
	Missing bool
	// Changes are the changes since Base that break a client, but Removals,
	// and, once there is a release, the deprecations that are new to an
	// operation's clients, and do not say so (unannounced).
	Changes []Change
	// Removals are those since the release that only remove a deprecated
	// part of the API whose support is over (PRD FR-API-05), which a release
	// may do.
	Removals []Change
	// Overrides are the reasons for breaking the API that the commits since
	// Base give in their API-Break trailers, before the first release alone.
	Overrides []Override
}

// Check compares the OpenAPI document at path, as it is in the working tree,
// with the previous release's (release.Previous), and returns the changes
// that break a client, and, on their own, the removals of what that release
// had deprecated for long enough. A deprecation that is new to an operation,
// and names that release or an earlier one, is such a change too, as the
// operation's clients would have less of the part's support than PRD
// FR-API-05 gives them. Before the first release, it compares with the
// document at the commit where the current branch forked from base, such as
// origin/main, and returns the overrides that the branch's commits give too,
// or, with an empty base, compares it with nothing. It fails where a release
// has no document at path, as one that was moved since, which would leave
// every change until the next release compared with nothing.
// Comparing with the fork point rather than base itself keeps what base
// gained since from counting as the branch's removals. path must be in a git
// repository with the history of both and the releases' tags, so a shallow
// clone needs its full history fetched first.
func Check(ctx context.Context, path, base string) (Result, error) {
	head, err := loadFile(path)
	if err != nil {
		return Result{}, err
	}
	dir, _ := split(path)
	var res Result
	releases, err := release.Before(ctx, dir, "HEAD")
	if err != nil {
		return Result{}, err
	}
	if len(releases) > 0 {
		previous := releases[len(releases)-1]
		res.Release = previous.Tag()
		if res.Base, err = commitOf(ctx, dir, previous); err != nil {
			return Result{}, err
		}
		was, err := ofRelease(ctx, path, previous)
		if err != nil {
			return Result{}, err
		}
		now := time.Now()
		compared := compareAll(was, head)
		for _, c := range compared.changes {
			switch {
			case c.Removed == nil:
				res.Changes = append(res.Changes, c)
			case c.Removed.over(releases, now):
				res.Removals = append(res.Removals, c)
			default:
				c.Msg += "; " + c.Removed.window()
				res.Changes = append(res.Changes, c)
			}
		}
		res.Changes = append(res.Changes, compared.unannounced(previous)...)
		return res, nil
	}
	if base == "" {
		return res, nil
	}
	if res.Base, err = gitexec.ForkPoint(ctx, dir, base); err != nil {
		return Result{}, err
	}
	was, err := loadAt(ctx, path, res.Base)
	if err != nil {
		return Result{}, err
	}
	if was == nil {
		res.Missing = true
		return res, nil
	}
	res.Changes = Breaking(was, head)
	res.Overrides, err = overrides(ctx, dir, res.Base)
	if err != nil {
		return Result{}, err
	}
	return res, nil
}

// loadFile loads the document at path in the working tree.
func loadFile(path string) (*Document, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf("the OpenAPI document %s does not exist; the API's clients depend on it, so "+
			"restore it", path)
	}
	if err != nil {
		return nil, err
	}
	d, err := Load(b)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	return d, nil
}

// split returns the directory of path, and its file's name.
func split(path string) (dir, file string) {
	dir, file = filepath.Split(path)
	if dir == "" {
		dir = "."
	}
	return dir, file
}

// commitOf returns the commit that the tag of the release v names, in the
// repository that holds dir.
func commitOf(ctx context.Context, dir string, v release.Version) (string, error) {
	commit, err := gitexec.Run(ctx, dir, "", "rev-parse", "--verify", "refs/tags/"+v.Tag()+"^{commit}")
	return strings.TrimSpace(commit), err
}

// ofRelease loads the document at path as the release v has it. It fails
// where the release has none there.
func ofRelease(ctx context.Context, path string, v release.Version) (*Document, error) {
	dir, _ := split(path)
	commit, err := commitOf(ctx, dir, v)
	if err != nil {
		return nil, err
	}
	d, err := loadAt(ctx, path, commit)
	if err == nil && d == nil {
		return nil, fmt.Errorf("the release %s has no OpenAPI document at %s, so its clients cannot be checked: "+
			"have this check read the document where the release has it", v.Tag(), path)
	}
	return d, err
}

// loadAt loads the document at path as commit has it, or returns nil where
// the commit has none there.
func loadAt(ctx context.Context, path, commit string) (*Document, error) {
	dir, file := split(path)
	// A path in a revision is relative to the repository's root, unless it
	// starts with ./, which makes it relative to dir.
	listed, err := gitexec.Run(ctx, dir, "", "ls-tree", "--name-only", commit, "--", file)
	if err != nil || strings.TrimSpace(listed) == "" {
		return nil, err
	}
	text, err := gitexec.Run(ctx, dir, "", "cat-file", "blob", commit+":./"+file)
	if err != nil {
		return nil, err
	}
	d, err := Load([]byte(text))
	if err != nil {
		return nil, fmt.Errorf("%s at %.12s: %w", path, commit, err)
	}
	return d, nil
}

// overrides returns the API-Break trailers of the commits since base, which
// git finds whatever their case. A signature check, which log.showSignature
// turns on, would write its output into the records.
func overrides(ctx context.Context, dir, base string) ([]Override, error) {
	out, err := gitexec.Run(ctx, dir, "", "log", "-z", "--no-show-signature",
		"--format=%H%x1f%(trailers:key="+OverrideTrailer+",valueonly,separator=%x1e,unfold)", base+"..HEAD")
	if err != nil {
		return nil, err
	}
	var found []Override
	for record := range strings.SplitSeq(out, "\x00") {
		commit, values, ok := strings.Cut(record, "\x1f")
		if !ok {
			continue
		}
		for reason := range strings.SplitSeq(values, "\x1e") {
			if reason = strings.TrimSpace(reason); reason != "" {
				found = append(found, Override{Commit: strings.TrimSpace(commit), Reason: reason})
			}
		}
	}
	return found, nil
}
