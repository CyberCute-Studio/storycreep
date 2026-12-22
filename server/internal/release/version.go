// Package release checks a release of Storycreep, as the release workflow
// (.github/workflows/release.yml) does before it publishes anything (plan
// item 119, note N127), and finds the release before a commit, which CI
// compares the API with and upgrades a database from (PRD FR-API-01 AC3,
// FR-ADMIN-04 AC2).
//
// A release is the commit of the main branch that a tag v<version> names, as
// v0.1.0. The Godot addon has releases of its own, of package addonrelease.
package release

import (
	"cmp"
	"context"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/CyberCute-Studio/storycreep/server/internal/gitexec"
)

// Version is a release's version, MAJOR.MINOR.PATCH.
type Version struct{ Major, Minor, Patch int }

// versionRE is a release's version: three numbers without leading zeros. A
// pre-release's suffix, as 0.2.0-rc.1, is none: the release workflow drafts
// releases alone.
var versionRE = regexp.MustCompile(`^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$`)

// Parse returns the version that s is, as 0.1.0, or ok false where it is
// none.
func Parse(s string) (v Version, ok bool) {
	m := versionRE.FindStringSubmatch(s)
	if m == nil {
		return Version{}, false
	}
	v.Major, _ = strconv.Atoi(m[1])
	v.Minor, _ = strconv.Atoi(m[2])
	v.Patch, _ = strconv.Atoi(m[3])
	return v, true
}

// ParseTag returns the version of the release that a tag names, as v0.1.0,
// or ok false where it names none.
func ParseTag(tag string) (v Version, ok bool) {
	s, ok := strings.CutPrefix(tag, "v")
	if !ok {
		return Version{}, false
	}
	return Parse(s)
}

func (v Version) String() string { return fmt.Sprintf("%d.%d.%d", v.Major, v.Minor, v.Patch) }

// Tag returns the tag of v's release, as v0.1.0.
func (v Version) Tag() string { return "v" + v.String() }

// MinorVersion returns v's minor version, as 0.1, which its archived
// documentation and its device results are named after.
func (v Version) MinorVersion() string { return fmt.Sprintf("%d.%d", v.Major, v.Minor) }

// Compare returns -1, 0, or 1 as v is older than o, the same, or newer.
func (v Version) Compare(o Version) int {
	return cmp.Or(cmp.Compare(v.Major, o.Major), cmp.Compare(v.Minor, o.Minor), cmp.Compare(v.Patch, o.Patch))
}

// Previous returns the release before the commit rev of the repository that
// holds dir: the newest whose tag names a commit that rev descends from,
// other than rev itself, or ok false where there is none, as before the
// first release. It needs the history of rev and its tags. A user's git may
// be set to list tags in columns (column.ui), several on a line, which
// --no-column turns off.
func Previous(ctx context.Context, dir, rev string) (v Version, ok bool, err error) {
	before, err := Before(ctx, dir, rev)
	if err != nil || len(before) == 0 {
		return Version{}, false, err
	}
	return before[len(before)-1], true, nil
}

// Before returns every release before the commit rev, as Previous finds the
// newest of them, the oldest first.
func Before(ctx context.Context, dir, rev string) ([]Version, error) {
	out, err := gitexec.Run(ctx, dir, "", "tag", "--list", "--no-column", "--merged", rev, "--no-contains", rev, "v*")
	if err != nil {
		return nil, fmt.Errorf("list the releases before %s: %w", rev, err)
	}
	var before []Version
	for tag := range strings.Lines(out) {
		if v, ok := ParseTag(strings.TrimSpace(tag)); ok {
			before = append(before, v)
		}
	}
	slices.SortFunc(before, Version.Compare)
	return before, nil
}
