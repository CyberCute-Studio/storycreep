package addonrelease

import (
	"slices"
	"strings"
	"testing"
	"time"
)

// TestMissingMinors checks the release checklist's item of PRD FR-GODOT-10
// AC4: a stable Godot minor released more than 30 days ago that CI's matrix
// does not test is overdue, which fails the addon's release; one released
// since is missing, and not overdue; and a pre-release, a draft, another
// major, and a minor below the minimum are none of the range's.
//
// Verifies: FR-GODOT-10/AC4
func TestMissingMinors(t *testing.T) {
	now := time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC)
	const day = 24 * time.Hour
	release := func(tag string, ago time.Duration) GodotRelease {
		return GodotRelease{Tag: tag, Published: now.Add(-ago)}
	}
	// Godot's stable minors from 4.2 to 4.7, and patches of two.
	base := []GodotRelease{
		release("4.2-stable", 700*day), release("4.2.2-stable", 600*day),
		release("4.3-stable", 480*day), release("4.4-stable", 280*day), release("4.4.1-stable", 250*day),
		release("4.5-stable", 200*day), release("4.6-stable", 120*day), release("4.7-stable", 60*day),
	}
	minimum := Minor{4, 3}
	tested := []Minor{{4, 3}, {4, 4}, {4, 5}, {4, 6}, {4, 7}}
	for _, c := range []struct {
		name   string
		extra  []GodotRelease
		tested []Minor
		want   []Missing
	}{
		{"every stable minor in the matrix", nil, tested, nil},
		{"a minor released 31 days ago", []GodotRelease{release("4.8-stable", 31*day)}, tested,
			[]Missing{{Minor{4, 8}, now.Add(-31 * day), true}}},
		{"a minor released 30 days ago, which may join the matrix until it is older", []GodotRelease{release("4.8-stable", 30*day)}, tested,
			[]Missing{{Minor{4, 8}, now.Add(-30 * day), false}}},
		{"a minor released 29 days ago", []GodotRelease{release("4.8-stable", 29*day)}, tested,
			[]Missing{{Minor{4, 8}, now.Add(-29 * day), false}}},
		{"a minor released since its patch, which is not when the minor was",
			[]GodotRelease{release("4.8.1-stable", 5*day), release("4.8-stable", 40*day)}, tested,
			[]Missing{{Minor{4, 8}, now.Add(-40 * day), true}}},
		{"a minor of the range that the matrix lost", nil, slices.Delete(slices.Clone(tested), 2, 3),
			[]Missing{{Minor{4, 5}, now.Add(-200 * day), true}}},
		{"pre-releases, drafts, other majors, and tags of no release", []GodotRelease{
			release("4.8-rc1", 100*day), release("4.8-beta3", 100*day), release("4.8-dev1", 100*day),
			{Tag: "4.8-stable", Published: now.Add(-100 * day), Prerelease: true},
			{Tag: "4.8-stable", Published: now.Add(-100 * day), Draft: true},
			{Tag: "4.9-stable"},
			release("5.0-stable", 100*day), release("3.6-stable", 100*day),
			release("4.8-stable-mono", 100*day), release("v4.8", 100*day),
		}, tested, nil},
	} {
		t.Run(c.name, func(t *testing.T) {
			got, err := MissingMinors(append(slices.Clone(base), c.extra...), minimum, c.tested, now)
			if err != nil || !slices.Equal(got, c.want) {
				t.Errorf("MissingMinors = %+v, %v, want %+v", got, err, c.want)
			}
		})
	}

	// A list without a minor that the matrix tests is not Godot's.
	if got, err := MissingMinors(base[:7], minimum, tested, now); err == nil || !strings.Contains(err.Error(), "4.7") {
		t.Errorf("MissingMinors of a list without Godot 4.7 = %+v, %v, want an error that names 4.7", got, err)
	}
	if got, err := MissingMinors(nil, minimum, tested, now); err == nil {
		t.Errorf("MissingMinors of no release = %+v, want an error", got)
	}
}

// TestReadGodotReleases checks that the releases of every page of GitHub's
// list are read, as gh api --paginate writes them, one JSON array after
// another, and that what is not such a list, as GitHub's answer of an error,
// fails.
func TestReadGodotReleases(t *testing.T) {
	got, err := ReadGodotReleases(strings.NewReader(`[{"tag_name":"4.7-stable","published_at":"2026-10-01T10:00:00Z","name":"4.7"},` +
		`{"tag_name":"4.6-stable","published_at":"2026-06-01T10:00:00Z","draft":false}]
[{"tag_name":"4.5-stable","published_at":"2026-02-01T10:00:00Z","prerelease":true}][]`))
	want := []GodotRelease{
		{Tag: "4.7-stable", Published: time.Date(2026, 10, 1, 10, 0, 0, 0, time.UTC)},
		{Tag: "4.6-stable", Published: time.Date(2026, 6, 1, 10, 0, 0, 0, time.UTC)},
		{Tag: "4.5-stable", Published: time.Date(2026, 2, 1, 10, 0, 0, 0, time.UTC), Prerelease: true},
	}
	if err != nil || len(got) != len(want) {
		t.Fatalf("ReadGodotReleases = %+v, %v, want %+v", got, err, want)
	}
	for i := range want {
		if got[i].Tag != want[i].Tag || !got[i].Published.Equal(want[i].Published) || got[i].Prerelease != want[i].Prerelease {
			t.Errorf("release %d = %+v, want %+v", i, got[i], want[i])
		}
	}
	for _, text := range []string{
		"", " ",
		`{"message":"Bad credentials","status":"401"}`,
		`[{"tag_name":"4.7-stable"}] {"message":"API rate limit exceeded"}`,
		`[{"tag_name":"4.7-stable","published_at":"yesterday"}]`,
		`[{"tag_name":"4.7-stable"}`,
	} {
		if got, err := ReadGodotReleases(strings.NewReader(text)); err == nil {
			t.Errorf("ReadGodotReleases(%q) = %+v, want an error", text, got)
		}
	}
}

func TestParseRelease(t *testing.T) {
	for tag, want := range map[string]struct {
		m          Minor
		stable, ok bool
	}{
		"4.3-stable":      {Minor{4, 3}, true, true},
		"4.4.1-stable":    {Minor{4, 4}, true, true},
		"4.8-rc1":         {Minor{4, 8}, false, true},
		"4.8-beta2":       {Minor{4, 8}, false, true},
		"4.8-dev3":        {Minor{4, 8}, false, true},
		"4.8":             {},
		"v4.8-stable":     {},
		"4.8-stable.mono": {},
	} {
		m, stable, ok := ParseRelease(tag)
		if m != want.m || stable != want.stable || ok != want.ok {
			t.Errorf("ParseRelease(%q) = %v, %v, %v, want %v, %v, %v", tag, m, stable, ok, want.m, want.stable, want.ok)
		}
	}
}
