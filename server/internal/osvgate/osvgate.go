// Package osvgate decides which of osv-scanner's findings fail CI (PRD
// NFR-SEC-16, SECURITY.md). CI's audit job scans the lockfiles, the
// JavaScript packages' and the Go module's, and its image job the container
// image, with osv-scanner, which exits with 1 on any advisory, whatever its
// severity, so each job reads what osv-scanner found, from its JSON output,
// and cmd/osvgate fails on an advisory of high or critical severity alone,
// one whose CVSS base score is Threshold or more, as pnpm audit
// --audit-level high does, since SECURITY.md has those patched within 7
// days. One of a lower score, or of none, as the Go vulnerability database's
// advisories, which govulncheck checks, have none, is reported in the job's
// summary, and fails nothing.
//
// osv-scanner groups an advisory with its aliases, as a GHSA with its CVE,
// and scores the group by the highest base score of its members
// (max_severity), which the gate reads. Without --all-vulns, osv-scanner
// leaves out of its report, and of its exit status, a group that its call
// analysis finds that the code never calls, or that the distribution rates
// unimportant, as Debian rates an issue that does not affect its build; its
// JSON output has them all, marked so (experimental_analysis), and the gate
// counts them as osv-scanner does: it fails where osv-scanner would, of
// high and critical advisories alone, and reports the rest.
//
// An advisory that osv-scanner.toml, the repository's configuration of
// osv-scanner, ignores is left out of the JSON output altogether.
// SECURITY.md lets a high or critical advisory be ignored only where no fix
// exists, with a reason, until a date, after which osv-scanner reports it
// again, so CheckConfig refuses a configuration of anything else: an entry
// without its reason or its date, and every other setting, as a package
// override, which would hide a package's advisories without either, or the
// Go version whose standard library osv-scanner checks.
package osvgate

import (
	"bufio"
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Threshold is the CVSS base score from which an advisory fails the check:
// high, 7.0 to 8.9, and critical, 9.0 to 10.0, as CVSS rates scores.
const Threshold = 7.0

// Status is what the gate makes of a group of advisories.
type Status string

const (
	// Fails is a group of a score of Threshold or more, which fails the
	// check.
	Fails Status = "fails"
	// Below is a group of a score under Threshold.
	Below Status = "below 7.0"
	// Unscored is a group with no CVSS score.
	Unscored Status = "unscored"
	// NotCalled is a group that osv-scanner's call analysis finds that the
	// code never calls.
	NotCalled Status = "not called"
	// Unimportant is a group that the distribution rates unimportant.
	Unimportant Status = "unimportant"
)

// statuses are the statuses in the order that the report lists them.
var statuses = []Status{Fails, Below, Unscored, NotCalled, Unimportant}

// Finding is a group of advisories of a package that osv-scanner found: an
// advisory and its aliases.
type Finding struct {
	// Source is the file that osv-scanner found the package in: a lockfile,
	// or a file of the image, as the binary or a Debian package's status.
	Source    string
	Package   string
	Version   string
	Ecosystem string
	// IDs are the advisories of the group, without their aliases.
	IDs []string
	// Score is the group's CVSS base score, or NaN if it has none.
	Score  float64
	Status Status
}

// output is the part of osv-scanner's JSON output that the gate reads.
type output struct {
	// Results is a pointer so that a file without it, which is not
	// osv-scanner's output, is not taken for one that found nothing.
	Results *[]struct {
		Source struct {
			Path string `json:"path"`
		} `json:"source"`
		Packages []struct {
			Package struct {
				Name      string `json:"name"`
				Version   string `json:"version"`
				Ecosystem string `json:"ecosystem"`
			} `json:"package"`
			Groups []struct {
				IDs         []string `json:"ids"`
				MaxSeverity string   `json:"max_severity"`
				Analysis    map[string]struct {
					Called      bool `json:"called"`
					Unimportant bool `json:"unimportant"`
				} `json:"experimental_analysis"`
			} `json:"groups"`
		} `json:"packages"`
	} `json:"results"`
}

// Read reads osv-scanner's JSON output, of osv-scanner scan source or scan
// image with --format json, and returns its findings, in its order.
func Read(r io.Reader) ([]Finding, error) {
	var out output
	if err := json.NewDecoder(r).Decode(&out); err != nil {
		return nil, err
	}
	if out.Results == nil {
		return nil, errors.New(`it has no "results", as osv-scanner's JSON output has`)
	}
	var findings []Finding
	for _, src := range *out.Results {
		for _, pkg := range src.Packages {
			for _, g := range pkg.Groups {
				f := Finding{
					Source:    src.Source.Path,
					Package:   pkg.Package.Name,
					Version:   pkg.Package.Version,
					Ecosystem: pkg.Package.Ecosystem,
					IDs:       g.IDs,
					Score:     math.NaN(),
				}
				if g.MaxSeverity != "" {
					score, err := strconv.ParseFloat(g.MaxSeverity, 64)
					if err != nil || score < 0 || score > 10 {
						return nil, fmt.Errorf("%s %s has the max_severity %q, which is no CVSS score",
							f.Package, strings.Join(f.IDs, ", "), g.MaxSeverity)
					}
					f.Score = score
				}
				// As osv-scanner reads its analysis (models.GroupInfo's
				// IsCalled and IsGroupUnimportant): a group without one is
				// called, and is unimportant if any member is.
				called, unimportant := len(g.Analysis) == 0, false
				for _, a := range g.Analysis {
					called = called || a.Called
					unimportant = unimportant || a.Unimportant
				}
				switch {
				case unimportant:
					f.Status = Unimportant
				case !called:
					f.Status = NotCalled
				case math.IsNaN(f.Score):
					f.Status = Unscored
				case f.Score >= Threshold:
					f.Status = Fails
				default:
					f.Status = Below
				}
				findings = append(findings, f)
			}
		}
	}
	return findings, nil
}

// Failures returns the findings that fail the check.
func Failures(findings []Finding) []Finding {
	var failed []Finding
	for _, f := range findings {
		if f.Status == Fails {
			failed = append(failed, f)
		}
	}
	return failed
}

// Report writes a Markdown report of findings to w, under a heading of
// title, for a CI job's summary: what fails first, then the rest, each with
// its source relative to root, if it is in root, and its advisories linked
// to osv.dev.
func Report(w io.Writer, title string, findings []Finding, root string) error {
	var b strings.Builder
	fmt.Fprintf(&b, "### osv-scanner: %s\n\n", title)
	count := map[Status]int{}
	for _, f := range findings {
		count[f.Status]++
	}
	switch {
	case len(findings) == 0:
		b.WriteString("osv-scanner found no known vulnerability.\n")
	case count[Fails] > 0:
		fmt.Fprintf(&b, "%d advisory group(s) of high or critical severity, a CVSS score of %.1f or more, fail the "+
			"check: patch each within 7 days, or, where no fix exists, ignore it in osv-scanner.toml with a reason "+
			"and an expiry date (SECURITY.md).", count[Fails], Threshold)
	default:
		fmt.Fprintf(&b, "No advisory of high or critical severity, a CVSS score of %.1f or more.", Threshold)
	}
	if len(findings) > 0 {
		var parts []string
		for _, s := range statuses {
			if count[s] > 0 {
				parts = append(parts, fmt.Sprintf("%d %s", count[s], s))
			}
		}
		fmt.Fprintf(&b, " osv-scanner found %d: %s.\n\n", len(findings), strings.Join(parts, ", "))
		b.WriteString("| Source | Package | Advisory | CVSS | |\n| --- | --- | --- | ---: | --- |\n")
		sorted := slices.Clone(findings)
		slices.SortStableFunc(sorted, func(a, b Finding) int {
			return cmp.Compare(slices.Index(statuses, a.Status), slices.Index(statuses, b.Status))
		})
		for _, f := range sorted {
			links := make([]string, len(f.IDs))
			for i, id := range f.IDs {
				links[i] = fmt.Sprintf("[%s](https://osv.dev/vulnerability/%s)", cell(id), id)
			}
			score := "–"
			if !math.IsNaN(f.Score) {
				score = strconv.FormatFloat(f.Score, 'f', 1, 64)
			}
			mark := string(f.Status)
			if f.Status == Fails {
				mark = "⚠ fails"
			}
			fmt.Fprintf(&b, "| %s | %s %s (%s) | %s | %s | %s |\n", cell(Relative(f.Source, root)), cell(f.Package),
				cell(f.Version), cell(f.Ecosystem), strings.Join(links, ", "), score, mark)
		}
	}
	_, err := io.WriteString(w, b.String())
	return err
}

// cell escapes s for a cell of a Markdown table.
func cell(s string) string {
	return strings.ReplaceAll(s, "|", `\|`)
}

// Relative returns path relative to root, with forward slashes, if root is
// given and path is in it, or path itself otherwise.
func Relative(path, root string) string {
	if root == "" {
		return path
	}
	rel, err := filepath.Rel(root, path)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return path
	}
	return filepath.ToSlash(rel)
}

// Ignore is an entry of osv-scanner.toml's [[IgnoredVulns]]: an advisory, by
// any of its IDs or aliases, that osv-scanner leaves out of its findings
// until the start of Until, in the machine's time zone, as osv-scanner reads
// a date.
type Ignore struct {
	ID     string
	Reason string
	Until  time.Time
	// Line is the line of the entry's [[IgnoredVulns]].
	Line int
}

var (
	configKey  = regexp.MustCompile(`^([A-Za-z]+)\s*=\s*(.*)$`)
	configDate = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
)

// CheckConfig reads osv-scanner.toml, and returns its entries, or an error
// that names the line of the first thing in it that SECURITY.md does not
// allow, or that is not of the form that the gate reads. The file holds
// comments, and entries of [[IgnoredVulns]] alone, each with an id and a
// reason, strings in double quotes, and an effectiveUntil, a date, as
//
//	[[IgnoredVulns]]
//	id = "GHSA-xxxx-xxxx-xxxx"
//	reason = "No release fixes it yet; the server never calls the function."
//	effectiveUntil = 2027-01-31
//
// on a line of its own each, a subset of TOML that osv-scanner reads as the
// gate does. An entry without one of the three, one of an ID that another
// entry has, osv-scanner's deprecated ignoreUntil in place of
// effectiveUntil, and any other table or key, as [[PackageOverrides]],
// GoVersionOverride, or ScanGoModVersion, are errors. How far ahead an
// effectiveUntil is, the check does not bound: the review of the change
// that adds the entry holds it to a date near enough for its reason.
func CheckConfig(r io.Reader) ([]Ignore, error) {
	var (
		entries []Ignore
		current *Ignore
		seen    map[string]bool
	)
	finish := func() error {
		if current == nil {
			return nil
		}
		for _, key := range []string{"id", "reason", "effectiveUntil"} {
			if !seen[key] {
				return fmt.Errorf("line %d: the [[IgnoredVulns]] entry has no %s: each has an id, a reason, and "+
					"an effectiveUntil date (SECURITY.md)", current.Line, key)
			}
		}
		for _, e := range entries {
			if e.ID == current.ID {
				return fmt.Errorf("line %d: the entry of %s at line %d ignores it already", current.Line, e.ID, e.Line)
			}
		}
		entries = append(entries, *current)
		return nil
	}
	sc := bufio.NewScanner(r)
	for n := 1; sc.Scan(); n++ {
		line := strings.TrimSpace(sc.Text())
		switch {
		case line == "" || strings.HasPrefix(line, "#"):
			continue
		case line == "[[IgnoredVulns]]":
			if err := finish(); err != nil {
				return nil, err
			}
			current, seen = &Ignore{Line: n}, map[string]bool{}
			continue
		case strings.HasPrefix(line, "["):
			return nil, fmt.Errorf("line %d: %s: the file holds [[IgnoredVulns]] entries alone, each of an "+
				"advisory, with a reason and an expiry date (SECURITY.md)", n, line)
		}
		m := configKey.FindStringSubmatch(line)
		if m == nil {
			return nil, fmt.Errorf("line %d: %q is neither a comment, an [[IgnoredVulns]], nor a key = value", n, line)
		}
		key, value := m[1], strings.TrimSpace(m[2])
		if current == nil {
			return nil, fmt.Errorf("line %d: %s is outside an [[IgnoredVulns]] entry: the file holds such entries "+
				"alone (SECURITY.md)", n, key)
		}
		if seen[key] {
			return nil, fmt.Errorf("line %d: the entry has a second %s", n, key)
		}
		seen[key] = true
		switch key {
		case "id", "reason":
			s, err := strconv.Unquote(value)
			if err != nil || !strings.HasPrefix(value, `"`) {
				return nil, fmt.Errorf("line %d: the %s is %s, not a string in double quotes alone", n, key, value)
			}
			if strings.TrimSpace(s) == "" {
				return nil, fmt.Errorf("line %d: the %s is empty", n, key)
			}
			if key == "id" {
				current.ID = s
			} else {
				current.Reason = s
			}
		case "effectiveUntil":
			until, err := time.ParseInLocation(time.DateOnly, value, time.Local)
			if err != nil || !configDate.MatchString(value) {
				return nil, fmt.Errorf("line %d: the effectiveUntil is %s, not a date, as 2027-01-31", n, value)
			}
			current.Until = until
		case "ignoreUntil":
			return nil, fmt.Errorf("line %d: ignoreUntil is deprecated: give the date as effectiveUntil, which "+
				"osv-scanner reads in its place", n)
		default:
			return nil, fmt.Errorf("line %d: %s: an [[IgnoredVulns]] entry has an id, a reason, and an "+
				"effectiveUntil alone", n, key)
		}
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	if err := finish(); err != nil {
		return nil, err
	}
	return entries, nil
}
