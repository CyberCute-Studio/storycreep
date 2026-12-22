package release

import (
	"context"
	"slices"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/gitexec/gitexectest"
)

func TestParse(t *testing.T) {
	for s, want := range map[string]Version{"0.1.0": {0, 1, 0}, "1.20.3": {1, 20, 3}} {
		v, ok := Parse(s)
		if !ok || v != want || v.String() != s {
			t.Errorf("Parse(%q) = %v, %v; want %v", s, v, ok, want)
		}
		if tagged, ok := ParseTag("v" + s); !ok || tagged != want || tagged.Tag() != "v"+s {
			t.Errorf("ParseTag(%q) = %v, %v; want %v", "v"+s, tagged, ok, want)
		}
	}
	for _, s := range []string{"", "0.1", "0.1.0.0", "01.2.3", "0.2.0-rc.1", "0.1.0\n", " 0.1.0", "1.2.9999999999"} {
		if v, ok := Parse(s); ok {
			t.Errorf("Parse(%q) = %v; want none", s, v)
		}
	}
	for _, tag := range []string{"0.1.0", "godot-addon-v0.1.0", "vv0.1.0", "v0.1.0-rc.1"} {
		if v, ok := ParseTag(tag); ok {
			t.Errorf("ParseTag(%q) = %v; want none", tag, v)
		}
	}
	sorted := []Version{{0, 1, 0}, {0, 1, 2}, {0, 2, 0}, {0, 10, 0}, {1, 0, 0}}
	shuffled := []Version{sorted[3], sorted[0], sorted[4], sorted[2], sorted[1]}
	slices.SortFunc(shuffled, Version.Compare)
	if !slices.Equal(shuffled, sorted) {
		t.Errorf("sorted to %v, want %v", shuffled, sorted)
	}
}

// TestPrevious checks that the release before a commit is the newest one
// that the commit descends from, by its version rather than its tag's name
// or its date, and is neither the commit's own, nor one of a branch that the
// commit lacks, nor a tag of the addon's or of no release, however the
// user's git is set to list tags.
//
// Verifies: FR-API-01/AC3, FR-ADMIN-04/AC2
func TestPrevious(t *testing.T) {
	repo, git := gitexectest.Repo(t)
	previous := func(rev, want string) {
		t.Helper()
		v, ok, err := Previous(context.Background(), repo, rev)
		if err != nil {
			t.Fatal(err)
		}
		got := ""
		if ok {
			got = v.Tag()
		}
		if got != want {
			t.Errorf("the release before %s is %q, want %q", rev, got, want)
		}
	}
	commit := func(message string) { git("commit", "-q", "--allow-empty", "-m", message) }

	git("config", "column.ui", "always")
	commit("Before any release")
	git("tag", "godot-addon-v9.0.0")
	git("tag", "v0.1.0-rc.1")
	git("tag", "vision")
	commit("The first release")
	previous("HEAD", "")
	git("tag", "v0.9.0")
	previous("HEAD", "")
	commit("A change")
	previous("HEAD", "v0.9.0")
	// An annotated tag, of a release whose tag sorts before the last one's.
	git("tag", "-a", "-m", "The release", "v0.10.0")
	previous("v0.10.0", "v0.9.0")
	commit("Another change")
	previous("HEAD", "v0.10.0")
	git("tag", "v0.10.1", "HEAD^")
	previous("HEAD", "v0.10.1")

	// A branch that left main before the last release is compared with the
	// one that it has.
	git("switch", "-q", "-c", "feature", "v0.9.0")
	commit("A change of a branch")
	previous("HEAD", "v0.9.0")

	if _, _, err := Previous(context.Background(), repo, "no-such-rev"); err == nil {
		t.Error("Previous of a revision that does not exist succeeded")
	}

	// Every one of them, which tells how many have had a deprecated part of
	// the API, the oldest first.
	before, err := Before(context.Background(), repo, "main")
	if want := []Version{{0, 9, 0}, {0, 10, 0}, {0, 10, 1}}; err != nil || !slices.Equal(before, want) {
		t.Errorf("the releases before main are %v, %v; want %v", before, err, want)
	}
}
