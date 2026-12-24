package release

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"go.yaml.in/yaml/v3"

	"github.com/CyberCute-Studio/storycreep/server/internal/gitexec"
)

// Where a release's files are, from the repository's root.
const (
	// NotesDir holds each release's note, <version>.md.
	NotesDir = "docs/release-notes"
	// ResultsDir holds each minor release's device results, <minor>.md.
	ResultsDir = "docs/release-results"
	// ExitReviewFile is the review of the MVP's exit criteria (PRD §12.1),
	// which holds every release.
	ExitReviewFile = "docs/exit-review.md"
	// V1ExitReviewFile is the review of v1's exit criteria (PRD §12.2),
	// which holds 1.0.0, the release of v1, and every later one.
	V1ExitReviewFile = "docs/exit-review-v1.md"
	// ComposeFile is the published compose file, which runs the release.
	ComposeFile = "deploy/docker-compose.yml"
	// ArchivesDir holds each minor release's documentation, <minor>/.
	ArchivesDir = "web/site/docs-versions"
)

// Image is the container image's name, whose tag is a release's version.
const Image = "ghcr.io/cybercute-studio/storycreep"

// DeviceCheck is a check that is made by hand on a device.
type DeviceCheck struct {
	// Name is the requirement, or the check's name.
	Name string
	// Device is the device that the check is for, as a results file's table
	// of the devices names it.
	Device string
}

// DeviceChecks are the checks of a minor release that CI cannot make, as a
// results file lists them, in its order: the targets of PRD §9.1 on the
// reference devices, the canvas's criteria there, the journeys on the
// reference tablet (§12.1, exit criterion 1), and the pass with each screen
// reader (NFR-A11Y-08). docs/release-checklist.md says how to make each.
var DeviceChecks = []DeviceCheck{
	{"NFR-PERF-01", "Tablet"},
	{"NFR-PERF-02", "Desktop"},
	{"NFR-PERF-03", "Tablet"},
	{"NFR-PERF-04", "Tablet"},
	{"NFR-PERF-05", "Desktop"},
	{"NFR-PERF-06", "Tablet"},
	{"NFR-PERF-11", "Tablet"},
	{"NFR-PERF-14", "Phone"},
	{"NFR-PERF-15", "Phone"},
	{"NFR-PERF-18", "Tablet"},
	{"FR-EDIT-01 AC3", "Tablet"},
	{"FR-EDIT-11 AC1", "Tablet"},
	{"FR-EDIT-11 AC2", "Tablet"},
	{"The canvas by hand", "Tablet"},
	{"Journeys J1–J4 and J7", "Tablet"},
	{"NVDA", "Desktop"},
	{"VoiceOver", "Mac"},
}

// The states of a row of a results file or of an exit review: one that is
// passed, met, landed, or dropped holds nothing up, and an open one, or a failed one,
// holds the release up.
const (
	statePass   = "pass"
	stateFail   = "fail"
	stateMet    = "met"
	stateLanded = "landed"
	// stateDropped is a change that the maintainer decided not to land.
	stateDropped = "dropped"
	stateOpen    = "open"
)

// Check returns what holds up the release v of the commit that the
// repository at root has checked out, or nothing where it may go: the commit
// is one of the history of main, the main branch, as origin/main; v is newer
// than the release before it; the repository holds its note, its archived
// documentation, and a compose file that runs it; every device check of its
// minor version passed, on its device, which the results describe; and the
// exit reviews that hold v are closed. It reads the files of the working
// tree.
func Check(ctx context.Context, root string, v Version, main string) ([]string, error) {
	var problems []string
	for _, check := range []func() ([]string, error){
		func() ([]string, error) { return checkCommit(ctx, root, v, main) },
		func() ([]string, error) { return checkNote(root, v) },
		func() ([]string, error) { return checkArchive(root, v) },
		func() ([]string, error) { return checkCompose(root, v) },
		func() ([]string, error) { return checkResults(root, v) },
		func() ([]string, error) { return checkExitReviews(root, v) },
	} {
		found, err := check()
		if err != nil {
			return nil, err
		}
		problems = append(problems, found...)
	}
	return problems, nil
}

// checkCommit checks that the commit checked out is of the main branch's own
// history, its first parents, as the merge of a pull request, which is what
// CI ran on, rather than a commit of a branch that it merged, and that v is
// newer than the release before it.
func checkCommit(ctx context.Context, root string, v Version, main string) ([]string, error) {
	head, err := gitexec.Run(ctx, root, "", "rev-parse", "--verify", "HEAD^{commit}")
	if err != nil {
		return nil, err
	}
	history, err := gitexec.Run(ctx, root, "", "rev-list", "--first-parent", main)
	if err != nil {
		return nil, err
	}
	var problems []string
	head = strings.TrimSpace(head)
	if !slices.Contains(strings.Fields(history), head) {
		problems = append(problems, fmt.Sprintf("%.12s is not a commit of %s's own history, as its merge of a pull request; "+
			"a release is", head, main))
	}
	if previous, ok, err := Previous(ctx, root, "HEAD"); err != nil {
		return nil, err
	} else if ok && v.Compare(previous) <= 0 {
		problems = append(problems, fmt.Sprintf("%s is not newer than %s, the release before this commit", v, previous))
	}
	return problems, nil
}

// readFile returns the repository's file at name, a path from its root with
// slashes, or ok false where there is none.
func readFile(root, name string) (text string, ok bool, err error) {
	b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(name)))
	if errors.Is(err, fs.ErrNotExist) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return strings.ReplaceAll(string(b), "\r\n", "\n"), true, nil
}

// Note is a release's note, as docs/release-notes/README.md describes it.
type Note struct {
	Version string `yaml:"version"`
	Date    string `yaml:"date"`
	// Body is the note's Markdown, after its frontmatter.
	Body string `yaml:"-"`
}

// frontmatterRE matches a note: its frontmatter, and its body.
var frontmatterRE = regexp.MustCompile(`(?s)\A---\n(.*?\n)---\n(.*)\z`)

// ReadNote returns the note of the release v, or ok false where the
// repository at root has none.
func ReadNote(root string, v Version) (n Note, ok bool, err error) {
	name := path.Join(NotesDir, v.String()+".md")
	text, ok, err := readFile(root, name)
	if err != nil || !ok {
		return Note{}, false, err
	}
	m := frontmatterRE.FindStringSubmatch(text)
	if m == nil {
		return Note{}, false, fmt.Errorf("%s has no frontmatter", name)
	}
	if err := yaml.Unmarshal([]byte(m[1]), &n); err != nil {
		return Note{}, false, fmt.Errorf("%s: its frontmatter: %w", name, err)
	}
	n.Body = strings.TrimSpace(m[2])
	return n, true, nil
}

// Newest returns the newest release that the repository at root has a note
// of, or ok false where it has none, as before the first release.
func Newest(root string) (v Version, ok bool, err error) {
	entries, err := os.ReadDir(filepath.Join(root, filepath.FromSlash(NotesDir)))
	if err != nil {
		return Version{}, false, err
	}
	for _, e := range entries {
		name, isNote := strings.CutSuffix(e.Name(), ".md")
		if n, is := Parse(name); isNote && is && (!ok || n.Compare(v) > 0) {
			v, ok = n, true
		}
	}
	return v, ok, nil
}

func checkNote(root string, v Version) ([]string, error) {
	name := path.Join(NotesDir, v.String()+".md")
	n, ok, err := ReadNote(root, v)
	if err != nil {
		return nil, err
	}
	if !ok {
		return []string{fmt.Sprintf("%s is missing: the changelog and the release's notes are made of it", name)}, nil
	}
	var problems []string
	if n.Version != v.String() {
		problems = append(problems, fmt.Sprintf("%s gives the version %q, want %s", name, n.Version, v))
	}
	if _, err := time.Parse(time.DateOnly, n.Date); err != nil {
		problems = append(problems, fmt.Sprintf("%s gives the date %q, want the day of the release, as 2027-03-01", name, n.Date))
	}
	if n.Body == "" {
		problems = append(problems, fmt.Sprintf("%s says nothing", name))
	}
	return problems, nil
}

// checkArchive checks that the repository holds the archived documentation
// of v, in its minor version's directory. Each release has documentation of
// its own, a patch release too, as deploy/README.md, which the documentation
// shows, names the release's image.
func checkArchive(root string, v Version) ([]string, error) {
	name := path.Join(ArchivesDir, v.MinorVersion(), "manifest.json")
	text, ok, err := readFile(root, name)
	if err != nil {
		return nil, err
	}
	archive := fmt.Sprintf("archive the documentation with pnpm --filter @storycreep/site docs:version %s", v)
	if !ok {
		return []string{fmt.Sprintf("%s is missing: %s", name, archive)}, nil
	}
	var manifest struct {
		Release string `json:"release"`
	}
	if err := json.Unmarshal([]byte(text), &manifest); err != nil {
		return nil, fmt.Errorf("%s: %w", name, err)
	}
	if manifest.Release != v.String() {
		return []string{fmt.Sprintf("%s is of %q, and not of %s: %s", name, manifest.Release, v, archive)}, nil
	}
	return nil, nil
}

// composeImageRE matches the image that the compose file runs by default.
var composeImageRE = regexp.MustCompile(`(?m)^ +image: \$\{STORYCREEP_IMAGE:-([^}]+)\}$`)

// ComposeImage returns the image that the published compose file of the
// repository at root runs unless STORYCREEP_IMAGE names another.
func ComposeImage(root string) (string, error) {
	text, ok, err := readFile(root, ComposeFile)
	if err != nil {
		return "", err
	}
	m := composeImageRE.FindStringSubmatch(text)
	if !ok || m == nil {
		return "", fmt.Errorf("%s runs no ${STORYCREEP_IMAGE:-<image>}", ComposeFile)
	}
	return m[1], nil
}

func checkCompose(root string, v Version) ([]string, error) {
	image, err := ComposeImage(root)
	if err != nil {
		return nil, err
	}
	if want := Image + ":" + v.String(); image != want {
		return []string{fmt.Sprintf("%s runs %s, want %s", ComposeFile, image, want)}, nil
	}
	return nil, nil
}

// separatorRE matches the line of a table between its header and its rows.
var separatorRE = regexp.MustCompile(`^\|( *:?-+:? *\|)+$`)

// table returns the rows of the one table of the section of text under the
// heading "## <heading>", without its header and separator. It fails where a
// row has not n cells, as one whose text holds a |, where a line that is no
// row follows one, as a row without its first |, where the table ends before
// another row of the section, as at a blank line, and where the section
// holds no row, so that no row goes unread.
func table(name, text, heading string, n int) ([][]string, error) {
	var out [][]string
	in, at, ended := false, 0, false // at is a line's place in the table, from 1
	for line := range strings.Lines(text) {
		line = strings.TrimSpace(line)
		h, isHeading := strings.CutPrefix(line, "## ")
		if isHeading || line == "" {
			ended = ended || at > 0
			at = 0
		}
		if isHeading {
			in = h == heading
		}
		if !in || !strings.HasPrefix(line, "|") {
			if at > 0 {
				return nil, fmt.Errorf("%s: the table of its section %q holds a line that is no row: %s", name, heading, line)
			}
			continue
		}
		if ended {
			return nil, fmt.Errorf("%s: the table of its section %q ends before this row: %s", name, heading, line)
		}
		if at++; at == 2 && !separatorRE.MatchString(line) {
			return nil, fmt.Errorf("%s: the table of its section %q has no line of dashes under its header, but %s", name, heading, line)
		}
		if at <= 2 {
			continue
		}
		cells := strings.Split(strings.TrimSuffix(strings.TrimPrefix(line, "|"), "|"), "|")
		if len(cells) != n {
			return nil, fmt.Errorf("%s: a row of its section %q has %d cells, want %d: %s", name, heading, len(cells), n, line)
		}
		for i := range cells {
			cells[i] = strings.TrimSpace(cells[i])
		}
		out = append(out, cells)
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("%s: its section %q has no table, or is missing", name, heading)
	}
	return out, nil
}

// hasSection reports whether text has a section of heading, as table reads it.
func hasSection(text, heading string) bool {
	for line := range strings.Lines(text) {
		if strings.TrimSpace(line) == "## "+heading {
			return true
		}
	}
	return false
}

// checkResults checks that the results file of v's minor version, a table
// of each check, its device, what it measured, and its result, lists every
// one of DeviceChecks once, in order, with its device, and that each passed,
// on a device whose model, software, and commit, the one whose image it ran,
// the file's table of the devices gives.
func checkResults(root string, v Version) ([]string, error) {
	name := path.Join(ResultsDir, v.MinorVersion()+".md")
	text, ok, err := readFile(root, name)
	if err != nil {
		return nil, err
	}
	if !ok {
		return []string{fmt.Sprintf("%s is missing: it records the checks of the reference devices", name)}, nil
	}
	devices, err := table(name, text, "Devices", 4)
	if err != nil {
		return nil, err
	}
	var described []string
	for _, cells := range devices {
		if !slices.Contains(cells, "") {
			described = append(described, cells[0])
		}
	}
	results, err := table(name, text, "Results", 4)
	if err != nil {
		return nil, err
	}
	var problems, undescribed []string
	var listed []DeviceCheck
	for _, cells := range results {
		check, device, measured, result := cells[0], cells[1], cells[2], cells[3]
		listed = append(listed, DeviceCheck{check, device})
		if result == statePass && !slices.Contains(described, device) && !slices.Contains(undescribed, device) {
			undescribed = append(undescribed, device)
			problems = append(problems, fmt.Sprintf("%s: %s passed on the device %q, whose model, software, and commit its section Devices does not give",
				name, check, device))
		}
		switch {
		case result == stateOpen:
			problems = append(problems, fmt.Sprintf("%s: %s has not been checked", name, check))
		case result == stateFail:
			problems = append(problems, fmt.Sprintf("%s: %s failed: %s", name, check, measured))
		case result != statePass:
			problems = append(problems, fmt.Sprintf("%s: %s has the result %q, want pass, fail, or open", name, check, result))
		case measured == "":
			problems = append(problems, fmt.Sprintf("%s: %s passed, and the row does not say what was measured", name, check))
		}
	}
	if !slices.Equal(listed, DeviceChecks) {
		problems = append(problems, fmt.Sprintf("%s lists the checks, each with its device, %q, want %q", name, listed, DeviceChecks))
	}
	return problems, nil
}

// waitsSection is the section of an exit review whose table is of the
// changes that the release waits for. The MVP's review has one, and v1's has
// had none to list.
const waitsSection = "Before the release"

// checkExitReviews checks the exit reviews that hold the release v: the
// MVP's, with the changes that its release waits for, and, from 1.0.0 on,
// v1's.
func checkExitReviews(root string, v Version) ([]string, error) {
	problems, err := checkExitReview(root, ExitReviewFile, true)
	if err != nil || v.Major < 1 {
		return problems, err
	}
	ofV1, err := checkExitReview(root, V1ExitReviewFile, false)
	if err != nil {
		return nil, err
	}
	return append(problems, ofV1...), nil
}

// checkExitReview checks that the exit review of the file name has no open
// row: of its criteria, with their numbers, their states, met or open, and
// their evidence, and of the changes that the release waits for, with what
// the main branch lacks, and their states, landed, dropped, or open. With
// waits, the review must have the table of these changes; without, it is read
// where the review has its section.
func checkExitReview(root, name string, waits bool) ([]string, error) {
	text, ok, err := readFile(root, name)
	if err != nil {
		return nil, err
	}
	if !ok {
		return []string{name + " is missing"}, nil
	}
	criteria, err := table(name, text, "Criteria", 4)
	if err != nil {
		return nil, err
	}
	var changes [][]string
	if waits || hasSection(text, waitsSection) {
		if changes, err = table(name, text, waitsSection, 3); err != nil {
			return nil, err
		}
	}
	var problems []string
	check := func(what, state string, done ...string) {
		switch {
		case slices.Contains(done, state):
		case state == stateOpen:
			problems = append(problems, fmt.Sprintf("%s: %s is open", name, what))
		default:
			problems = append(problems, fmt.Sprintf("%s: the state of %s is %q, want %s or open", name, what, state, strings.Join(done, ", ")))
		}
	}
	for _, cells := range criteria {
		check("exit criterion "+cells[0], cells[2], stateMet)
	}
	for _, cells := range changes {
		check(cells[0], cells[2], stateLanded, stateDropped)
	}
	return problems, nil
}
