package release

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/gitexec/gitexectest"
)

// root is the repository's root.
var root = filepath.Join("..", "..", "..")

// fixture is a repository whose release 0.2.0 may go.
func fixture() map[string]string {
	results := "# Results\n\n| Field | Value |\n| --- | --- |\n| Tablet | One |\n\n## Devices\n\n" +
		"| Device | Model | Software | Commit |\n| --- | --- | --- | --- |\n| Tablet | One | Chrome 150 | abc123 |\n" +
		"| Desktop | Two | Chrome 150 | abc123 |\n| Phone | Three | Godot 4.7 | abc123 |\n| Mac | Four | Safari 27 | abc123 |\n\n" +
		"## Results\n\n| Check | Device | Measured | Result |\n| --- | --- | --- | --- |\n"
	for _, c := range DeviceChecks {
		results += "| " + c.Name + " | " + c.Device + " | 20 ms | pass |\n"
	}
	return map[string]string{
		"docs/release-notes/README.md": "# Release notes\n",
		"docs/release-notes/0.1.0.md":  "---\nversion: 0.1.0\ndate: 2027-01-10\n---\n\nThe first release.\n",
		"docs/release-notes/0.2.0.md":  "---\nversion: 0.2.0\ndate: 2027-03-01\nsecurity: true\n---\n\nThe second release.\n\n### Fixed\n\n- A fault.\n",
		"docs/release-results/0.2.md":  results,
		"docs/exit-review.md": "# Review\n\n## Criteria\n\n| # | Criterion | State | Evidence |\n| --- | --- | --- | --- |\n" +
			"| 1 | Journeys | met | CI |\n\n## Performance\n\n| Target | Result |\n| --- | --- |\n| open | open |\n\n" +
			"## Before the release\n\n| Pull request | What the main branch lacks | State |\n| --- | --- | --- |\n| #24 | A fix | landed |\n",
		"deploy/docker-compose.yml":                "services:\n  app:\n    image: ${STORYCREEP_IMAGE:-ghcr.io/cybercute-studio/storycreep:0.2.0}\n",
		"web/site/docs-versions/0.2/manifest.json": `{"version": "0.2", "release": "0.2.0", "pages": []}`,
	}
}

// v1Review is a closed review of v1's exit criteria.
const v1Review = "# Review of v1\n\n## Criteria\n\n| # | Criterion | State | Evidence |\n| --- | --- | --- | --- |\n" +
	"| 1 | Czech | met | CI |\n| 2 | The demo | met | CI |\n\n" +
	"## Before the release\n\n| What | What is missing | State |\n| --- | --- | --- |\n| The addon | Its zip | landed |\n"

// ofV1 makes the fixture's release 1.0.0, which may go too: the release of
// v1, which the review of v1's exit criteria holds beside the MVP's.
func ofV1(files map[string]string) {
	for _, name := range []string{"docs/release-notes/0.2.0.md", "deploy/docker-compose.yml"} {
		files[name] = strings.ReplaceAll(files[name], "0.2.0", "1.0.0")
	}
	files["docs/release-notes/1.0.0.md"] = files["docs/release-notes/0.2.0.md"]
	delete(files, "docs/release-notes/0.2.0.md")
	files["docs/release-results/1.0.md"] = files["docs/release-results/0.2.md"]
	files["web/site/docs-versions/1.0/manifest.json"] = `{"version": "1.0", "release": "1.0.0", "pages": []}`
	files["docs/exit-review-v1.md"] = v1Review
}

// TestCheck checks that a release goes only once the repository holds what
// it is made of, every device check has passed, and the exit reviews that
// hold it are closed, v1's from 1.0.0 on, and that each thing that is
// missing is named.
func TestCheck(t *testing.T) {
	replace := func(file, old, new string) func(map[string]string) {
		return func(files map[string]string) {
			if !strings.Contains(files[file], old) {
				t.Fatalf("%s of the fixture holds no %q", file, old)
			}
			files[file] = strings.Replace(files[file], old, new, 1)
		}
	}
	remove := func(file string) func(map[string]string) {
		return func(files map[string]string) { delete(files, file) }
	}
	for _, tt := range []struct {
		name    string
		version string
		change  func(map[string]string)
		want    []string // what each problem says, in order
		err     string
	}{
		{name: "ready", change: func(map[string]string) {}},
		{name: "a checkout of CRLF", change: func(files map[string]string) {
			for name, text := range files {
				files[name] = strings.ReplaceAll(text, "\n", "\r\n")
			}
		}},
		{name: "an older version", version: "0.1.0", change: func(files map[string]string) {
			files["docs/release-results/0.1.md"] = files["docs/release-results/0.2.md"]
			files["web/site/docs-versions/0.1/manifest.json"] = `{"release": "0.1.0"}`
			replace("deploy/docker-compose.yml", "0.2.0", "0.1.0")(files)
		}, want: []string{"0.1.0 is not newer than 0.1.0"}},
		{name: "no note", change: remove("docs/release-notes/0.2.0.md"), want: []string{"docs/release-notes/0.2.0.md is missing"}},
		{name: "a note of another version", change: replace("docs/release-notes/0.2.0.md", "version: 0.2.0", "version: 0.2.1"),
			want: []string{`gives the version "0.2.1"`}},
		{name: "a note without a day", change: replace("docs/release-notes/0.2.0.md", "2027-03-01", "2027-02-30"),
			want: []string{`gives the date "2027-02-30"`}},
		{name: "a note without a frontmatter", change: replace("docs/release-notes/0.2.0.md", "---\nversion", "version"),
			err: "0.2.0.md has no frontmatter"},
		{name: "no archive", change: remove("web/site/docs-versions/0.2/manifest.json"), want: []string{"docs:version 0.2.0"}},
		{name: "an archive of another release", change: replace("web/site/docs-versions/0.2/manifest.json", "0.2.0", "0.2.1"),
			want: []string{`is of "0.2.1"`}},
		{name: "a patch release", version: "0.2.3", change: func(files map[string]string) {
			replace("deploy/docker-compose.yml", "0.2.0", "0.2.3")(files)
			replace("web/site/docs-versions/0.2/manifest.json", "0.2.0", "0.2.3")(files)
			files["docs/release-notes/0.2.3.md"] = "---\nversion: 0.2.3\ndate: 2027-03-02\n---\n\nA fix.\n"
		}},
		{name: "a patch release with the archive of the release before it", version: "0.2.3", change: func(files map[string]string) {
			replace("deploy/docker-compose.yml", "0.2.0", "0.2.3")(files)
			files["docs/release-notes/0.2.3.md"] = "---\nversion: 0.2.3\ndate: 2027-03-02\n---\n\nA fix.\n"
		}, want: []string{"docs:version 0.2.3"}},
		{name: "another image", change: replace("deploy/docker-compose.yml", ":0.2.0}", ":main}"), want: []string{"storycreep:main, want"}},
		{name: "no device results", change: remove("docs/release-results/0.2.md"), want: []string{"docs/release-results/0.2.md is missing"}},
		{name: "open, failed, and unmeasured device checks", change: func(files map[string]string) {
			replace("docs/release-results/0.2.md", "NFR-PERF-01 | Tablet | 20 ms | pass", "NFR-PERF-01 | Tablet | | open")(files)
			replace("docs/release-results/0.2.md", "NFR-PERF-02 | Desktop | 20 ms | pass", "NFR-PERF-02 | Desktop | 40 fps | fail")(files)
			replace("docs/release-results/0.2.md", "NFR-PERF-03 | Tablet | 20 ms | pass", "NFR-PERF-03 | Tablet | | pass")(files)
			replace("docs/release-results/0.2.md", "NVDA | Desktop | 20 ms | pass", "NVDA | Desktop | Read | passed")(files)
		}, want: []string{"NFR-PERF-01 has not been checked", "NFR-PERF-02 failed: 40 fps", "does not say what was measured",
			`NVDA has the result "passed"`}},
		{name: "checks that passed on devices that the results do not describe", change: func(files map[string]string) {
			replace("docs/release-results/0.2.md", "| Desktop | Two | Chrome 150 | abc123 |", "| Desktop | Two | | |")(files)
			replace("docs/release-results/0.2.md", "| Mac | Four | Safari 27 | abc123 |\n", "")(files)
		}, want: []string{`NFR-PERF-02 passed on the device "Desktop"`, `VoiceOver passed on the device "Mac"`}},
		{name: "a device check that is not listed", change: replace("docs/release-results/0.2.md", "| VoiceOver | Mac | 20 ms | pass |\n", ""),
			want: []string{"lists the checks"}},
		{name: "a check of the tablet that was made on the desktop", change: replace("docs/release-results/0.2.md", "NFR-PERF-01 | Tablet", "NFR-PERF-01 | Desktop"),
			want: []string{`{"NFR-PERF-01" "Desktop"}`}},
		{name: "an open criterion and an open change", change: func(files map[string]string) {
			replace("docs/exit-review.md", "| met |", "| open |")(files)
			replace("docs/exit-review.md", "| landed |", "| open |")(files)
		}, want: []string{"exit criterion 1 is open", "#24 is open"}},
		{name: "a dropped change", change: replace("docs/exit-review.md", "| landed |", "| dropped |")},
		{name: "a dropped criterion", change: replace("docs/exit-review.md", "| met |", "| dropped |"), want: []string{`is "dropped", want met or open`}},
		{name: "another state", change: replace("docs/exit-review.md", "| met |", "| mostly |"), want: []string{`is "mostly", want met or open`}},
		{name: "a row of more cells", change: replace("docs/exit-review.md", "| #24 | A fix | landed |", "| #24 | A | fix | open |"),
			err: "has 4 cells, want 3"},
		{name: "a row after a blank line", change: replace("docs/exit-review.md", "| #24 | A fix | landed |\n", "| #24 | A fix | landed |\n\n| #57 | A fix | open |\n"),
			err: "ends before this row: | #57 |"},
		{name: "a row without its first |", change: replace("docs/exit-review.md", "| #24 | A fix | landed |\n", "| #24 | A fix | landed |\n#57 | A fix | open |\n"),
			err: "a line that is no row: #57 |"},
		{name: "a section given twice", change: replace("docs/exit-review.md", "| #24 | A fix | landed |\n", "| #24 | A fix | landed |\n## Criteria\n| 8 | Another | open | CI |\n"),
			err: "ends before this row: | 8 |"},
		{name: "a row in place of the line of dashes", change: replace("docs/exit-review.md", "| --- | --- | --- |\n| #24 |", "| #57 | A fix | open |\n| #24 |"),
			err: "has no line of dashes under its header, but | #57 |"},
		{name: "no table of the changes that the MVP's release waits for", change: replace("docs/exit-review.md", "## Before the release", "## Later"),
			err: `docs/exit-review.md: its section "Before the release" has no table`},
		{name: "no exit review", change: remove("docs/exit-review.md"), want: []string{"docs/exit-review.md is missing"}},
		{name: "a release before v1 with an open review of v1", change: func(files map[string]string) {
			files["docs/exit-review-v1.md"] = v1Review
			replace("docs/exit-review-v1.md", "| met |", "| open |")(files)
		}},
		{name: "v1", version: "1.0.0", change: ofV1},
		{name: "v1 with an open criterion of its own", version: "1.0.0", change: func(files map[string]string) {
			ofV1(files)
			replace("docs/exit-review-v1.md", "| The demo | met |", "| The demo | open |")(files)
		}, want: []string{"docs/exit-review-v1.md: exit criterion 2 is open"}},
		{name: "v1 with a thing open that it waits for", version: "1.0.0", change: func(files map[string]string) {
			ofV1(files)
			replace("docs/exit-review-v1.md", "| landed |", "| open |")(files)
		}, want: []string{"docs/exit-review-v1.md: The addon is open"}},
		{name: "v1 without the table of what it waits for", version: "1.0.0", change: func(files map[string]string) {
			ofV1(files)
			replace("docs/exit-review-v1.md", "## Before the release", "## Later")(files)
		}, err: `docs/exit-review-v1.md: its section "Before the release" has no table`},
		{name: "v1 with an open criterion of the MVP's", version: "1.0.0", change: func(files map[string]string) {
			ofV1(files)
			replace("docs/exit-review.md", "| met |", "| open |")(files)
		}, want: []string{"docs/exit-review.md: exit criterion 1 is open"}},
		{name: "v1 without its exit review", version: "1.0.0", change: func(files map[string]string) {
			ofV1(files)
			remove("docs/exit-review-v1.md")(files)
		}, want: []string{"docs/exit-review-v1.md is missing"}},
		{name: "v1 with a review without criteria", version: "1.0.0", change: func(files map[string]string) {
			ofV1(files)
			files["docs/exit-review-v1.md"] = "# Review of v1\n"
		}, err: `docs/exit-review-v1.md: its section "Criteria" has no table`},
		{name: "a release after v1 with an open criterion of v1's", version: "1.0.1", change: func(files map[string]string) {
			ofV1(files)
			replace("docs/exit-review-v1.md", "| The demo | met |", "| The demo | open |")(files)
			replace("deploy/docker-compose.yml", "1.0.0", "1.0.1")(files)
			replace("web/site/docs-versions/1.0/manifest.json", "1.0.0", "1.0.1")(files)
			files["docs/release-notes/1.0.1.md"] = "---\nversion: 1.0.1\ndate: 2027-03-02\n---\n\nA fix.\n"
		}, want: []string{"docs/exit-review-v1.md: exit criterion 2 is open"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			repo, git := gitexectest.Repo(t)
			git("commit", "-q", "--allow-empty", "-m", "The first release")
			git("tag", "v0.1.0")
			files := fixture()
			tt.change(files)
			for name, text := range files {
				path := filepath.Join(repo, filepath.FromSlash(name))
				if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			git("add", ".")
			git("commit", "-q", "-m", "The second release")
			version := "0.2.0"
			if tt.version != "" {
				version = tt.version
			}
			v, ok := Parse(version)
			if !ok {
				t.Fatal(version)
			}
			problems, err := Check(context.Background(), repo, v, "main")
			if tt.err != "" {
				if err == nil || !strings.Contains(err.Error(), tt.err) {
					t.Fatalf("Check failed with %v, want %q", err, tt.err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if len(problems) != len(tt.want) {
				t.Fatalf("problems: %q, want %q", problems, tt.want)
			}
			for i, want := range tt.want {
				if !strings.Contains(problems[i], want) {
					t.Errorf("problem %q, want one that says %q", problems[i], want)
				}
			}
		})
	}
}

// TestCheckMainBranch checks that a release is a commit of the main branch's
// own history, as its merge of a pull request, and not one of the merged
// branch, which that history holds too, but which CI need not have passed.
func TestCheckMainBranch(t *testing.T) {
	repo, git := gitexectest.Repo(t)
	commit := func(message string) string {
		git("commit", "-q", "--allow-empty", "-m", message)
		return strings.TrimSpace(git("rev-parse", "HEAD"))
	}
	first := commit("The first commit")
	git("switch", "-q", "-c", "feature")
	branch := commit("A commit of a pull request's branch")
	git("switch", "-q", "main")
	other := commit("A commit that the main branch merged meanwhile")
	git("merge", "-q", "--no-ff", "-m", "Merge pull request #1", "feature")
	merge := strings.TrimSpace(git("rev-parse", "HEAD"))
	for _, c := range []struct {
		what, rev string
		passes    bool
	}{
		{"the main branch's first commit", first, true},
		{"a commit of the main branch", other, true},
		{"the main branch's merge of a pull request", merge, true},
		{"a commit of the merged pull request's branch", branch, false},
	} {
		git("switch", "-q", "--detach", c.rev)
		problems, err := checkCommit(context.Background(), repo, Version{0, 1, 0}, "main")
		if err != nil {
			t.Fatal(err)
		}
		if passes := len(problems) == 0; passes != c.passes {
			t.Errorf("a release of %s passes: %v, want %v: %q", c.what, passes, c.passes, problems)
		}
	}
	if _, err := checkCommit(context.Background(), repo, Version{0, 1, 0}, "origin/main"); err == nil {
		t.Error("a check against a main branch that was not fetched succeeded")
	}
}

func TestNewest(t *testing.T) {
	dir := t.TempDir()
	notes := filepath.Join(dir, filepath.FromSlash(NotesDir))
	if err := os.MkdirAll(notes, 0o755); err != nil {
		t.Fatal(err)
	}
	for i, name := range []string{"README.md", "0.9.0.md", "0.10.0.md", "0.11.0-rc.1.md", "1.0.0.txt"} {
		if v, ok, err := Newest(dir); err != nil || ok != (i > 1) {
			t.Errorf("before %s, the newest release is %v, %v, %v", name, v, ok, err)
		}
		if err := os.WriteFile(filepath.Join(notes, name), nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if v, ok, err := Newest(dir); err != nil || !ok || v != (Version{0, 10, 0}) {
		t.Errorf("the newest release is %v, %v, %v; want 0.10.0", v, ok, err)
	}
}

// TestNotes checks the notes of a release on GitHub: its note, and the image
// that it runs.
func TestNotes(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, filepath.FromSlash(NotesDir), "0.2.0.md")
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := Notes(dir, Version{0, 2, 0}); err == nil {
		t.Error("Notes of a release without a note succeeded")
	}
	if err := os.WriteFile(file, []byte(fixture()["docs/release-notes/0.2.0.md"]), 0o644); err != nil {
		t.Fatal(err)
	}
	notes, err := Notes(dir, Version{0, 2, 0})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(notes, "The second release.\n\n### Fixed\n\n- A fault.\n\n### ") {
		t.Errorf("the notes do not start with the release's note:\n%s", notes)
	}
	for _, want := range []string{"`ghcr.io/cybercute-studio/storycreep:0.2.0`", "/blob/v0.2.0/deploy/README.md"} {
		if !strings.Contains(notes, want) {
			t.Errorf("the notes do not hold %s:\n%s", want, notes)
		}
	}
}

// TestRepository checks that the checklist reads this repository's own
// files: its newest results file lists every device check, in order, with
// its device, and its exit reviews, the MVP's and v1's, parse, whatever is
// still open in them.
// An older file is the record of a release that went with the checks of its
// time.
func TestRepository(t *testing.T) {
	files, err := filepath.Glob(filepath.Join(root, filepath.FromSlash(ResultsDir), "*.md"))
	if err != nil {
		t.Fatal(err)
	}
	var newest Version
	read := 0
	for _, f := range files {
		name := strings.TrimSuffix(filepath.Base(f), ".md")
		if name == "README" {
			continue
		}
		v, ok := Parse(name + ".0")
		if !ok {
			t.Errorf("%s is not named after a minor version, as 0.1.md", f)
			continue
		}
		if read++; v.Compare(newest) > 0 {
			newest = v
		}
	}
	if read == 0 {
		t.Fatalf("%s holds no results", ResultsDir)
	}
	problems, err := checkResults(root, newest)
	if err != nil {
		t.Error(err)
	}
	for _, p := range problems {
		if strings.Contains(p, "lists the checks") || strings.Contains(p, "has the result") {
			t.Error(p)
		}
	}
	problems, err = checkExitReviews(root, Version{1, 0, 0})
	if err != nil {
		t.Fatal(err)
	}
	if i := slices.IndexFunc(problems, func(p string) bool { return !strings.HasSuffix(p, " is open") }); i >= 0 {
		t.Error(problems[i])
	}
}
