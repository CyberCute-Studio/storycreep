package addonrelease

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"time"
)

// ReleasesAPI is the path of GitHub's API that lists Godot's releases, those
// of godotengine/godot, which has a release of each stable version of Godot,
// 100 to a page, as gh api --paginate reads every page of it.
const ReleasesAPI = "repos/godotengine/godot/releases?per_page=100"

// GodotRelease is a release of Godot, as GitHub lists it.
type GodotRelease struct {
	Tag        string    `json:"tag_name"`
	Published  time.Time `json:"published_at"`
	Draft      bool      `json:"draft"`
	Prerelease bool      `json:"prerelease"`
}

// ReadGodotReleases returns the releases of the pages of GitHub's list that r
// holds, each a JSON array, one after another, as gh api --paginate writes
// them. Anything else, as the error that GitHub answers with, fails.
func ReadGodotReleases(r io.Reader) ([]GodotRelease, error) {
	d := json.NewDecoder(r)
	var out []GodotRelease
	pages := 0
	for {
		var page []GodotRelease
		err := d.Decode(&page)
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("page %d of the list of Godot's releases is not a JSON array of releases: %w", pages+1, err)
		}
		out = append(out, page...)
		pages++
	}
	if pages == 0 {
		return nil, errors.New("the list of Godot's releases is empty")
	}
	return out, nil
}

// Grace is how long a stable Godot minor may be missing from CI's Godot
// matrix after its release: it joins the matrix, and the addon's declared
// range, within 30 days (PRD FR-GODOT-10).
const Grace = 30 * 24 * time.Hour

// Missing is a stable Godot minor that CI's Godot matrix does not test.
type Missing struct {
	Minor Minor
	// Released is when its first stable release was published.
	Released time.Time
	// Overdue reports whether more than Grace has passed since.
	Overdue bool
}

// MissingMinors returns the stable Godot minors that releases hold and tested
// lacks, of minimum's major and from minimum on, oldest first, each with when
// its first stable release was published, and overdue where more than Grace
// has passed since at now. It is the release checklist's item of PRD
// FR-GODOT-10 AC4, which fails an addon release while one is overdue. A
// pre-release, a draft, and a tag that names no stable release of Godot are
// not stable releases. It fails where releases hold no stable release of a
// minor of tested, which Godot's do, so that a list that is not Godot's, or
// that was cut short, is not taken for one with no new minor.
func MissingMinors(releases []GodotRelease, minimum Minor, tested []Minor, now time.Time) ([]Missing, error) {
	first := map[Minor]time.Time{}
	for _, r := range releases {
		m, stable, ok := ParseRelease(r.Tag)
		if !ok || !stable || r.Draft || r.Prerelease || r.Published.IsZero() {
			continue
		}
		if t, seen := first[m]; !seen || r.Published.Before(t) {
			first[m] = r.Published
		}
	}
	for _, m := range tested {
		if _, ok := first[m]; !ok {
			return nil, fmt.Errorf("the list of Godot's releases holds no stable release of Godot %s, which CI's matrix tests", m)
		}
	}
	var out []Missing
	for m, released := range first {
		if m.Major != minimum.Major || m.Less(minimum) || slices.Contains(tested, m) {
			continue
		}
		out = append(out, Missing{Minor: m, Released: released, Overdue: now.Sub(released) > Grace})
	}
	slices.SortFunc(out, func(a, b Missing) int { return a.Minor.Compare(b.Minor) })
	return out, nil
}
