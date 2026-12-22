package apicontract

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/release"
)

// How long a deprecated part of the API is supported at least, both from the
// release that deprecates it (PRD FR-API-05, plan note N147).
const (
	// SupportMinors is how many minor releases after that one still have it.
	SupportMinors = 2
	// SupportMonths is how many months from its day its sunset is.
	SupportMonths = 6
)

// Deprecation is the deprecation of an operation, a parameter, or a
// property, which package api writes under x-deprecation
// (api.DeprecationMark): the release that deprecates it, the day from which
// it is deprecated, and the day from which a release may lack it.
type Deprecation struct {
	Since  string `json:"since"`
	Date   string `json:"date"`
	Sunset string `json:"sunset"`
}

// checkDeprecation checks that a part of the document has a Deprecation
// exactly where it is deprecated, of a release, and of a date and a sunset
// that is SupportMonths later at least.
func checkDeprecation(deprecated bool, d *Deprecation) error {
	switch {
	case !deprecated && d == nil:
		return nil
	case d == nil:
		return errors.New("it is deprecated without an x-deprecation; declare its deprecation with api.Mux's Deprecate")
	case !deprecated:
		return errors.New("it has an x-deprecation, and is not deprecated")
	}
	if _, ok := release.Parse(d.Since); !ok {
		return fmt.Errorf("it is deprecated since %q, which is no release's version, as 0.3.0", d.Since)
	}
	date, err := time.Parse(time.DateOnly, d.Date)
	if err != nil {
		return fmt.Errorf("the date of its deprecation, %q, is not a day, as 2027-03-01", d.Date)
	}
	sunset, err := time.Parse(time.DateOnly, d.Sunset)
	if err != nil {
		return fmt.Errorf("its sunset, %q, is not a day, as 2027-10-01", d.Sunset)
	}
	return checkSunset(sunset, date)
}

// checkSunset checks that sunset is SupportMonths after the day from, at
// least.
func checkSunset(sunset, from time.Time) error {
	if first := from.AddDate(0, SupportMonths, 0); sunset.Before(first) {
		return fmt.Errorf("its sunset, %s, is less than %d months after %s: make it %s or later",
			sunset.Format(time.DateOnly), SupportMonths, from.Format(time.DateOnly), first.Format(time.DateOnly))
	}
	return nil
}

// over reports whether the support of a part with the deprecation d is over
// at now, for the release that follows releases, all those before it: its
// sunset has come, and SupportMinors minor releases after the one that
// deprecated it have had it. A new major version's first release is a minor
// release too.
func (d *Deprecation) over(releases []release.Version, now time.Time) bool {
	since, ok := release.Parse(d.Since)
	sunset, err := time.Parse(time.DateOnly, d.Sunset)
	if !ok || err != nil || now.Before(sunset) {
		return false
	}
	minors := map[string]bool{}
	for _, v := range releases {
		if v.Compare(since) > 0 && v.MinorVersion() != since.MinorVersion() {
			minors[v.MinorVersion()] = true
		}
	}
	return len(minors) >= SupportMinors
}

// window says how long a part with the deprecation d is supported.
func (d *Deprecation) window() string {
	return fmt.Sprintf("%s deprecated it, and it is supported until %s, and in the %d minor releases after %s, at least",
		d.Since, d.Sunset, SupportMinors, d.Since)
}

// unannounced returns a change for each place of an operation where the
// release previous, c's base, has a part without a deprecation, and head has
// it with one of that release or an earlier one: the part's support counts
// from the release that its deprecation names, so the operation's clients
// would have less of it than those that the deprecation was new to then.
func (c *comparer) unannounced(previous release.Version) []Change {
	var changes []Change
	for _, p := range c.fresh {
		if since, ok := release.Parse(p.deprecation.Since); ok && since.Compare(previous) > 0 {
			continue
		}
		changes = append(changes, Change{Operation: p.operation, Msg: fmt.Sprintf("%s is deprecated since %s, and %s has it "+
			"here without a deprecation: deprecate it since the next release instead, and, where it is a field whose schema had "+
			"that deprecation elsewhere, in a schema of its own", p.name, p.deprecation.Since, previous.Tag())})
	}
	return changes
}

// deprecations returns the deprecated parts of the document, by the name
// that a release's note gives each: `GET /api/v1/things` of an operation,
// `sort` of `GET /api/v1/things` of a parameter, and `Thing.name` of a
// property of a named schema, each with its backticks.
func (d *Document) deprecations() map[string]*Deprecation {
	out := map[string]*Deprecation{}
	for _, l := range locate(d) {
		op := fmt.Sprintf("`%s %s`", l.method, l.path)
		if l.op.Deprecation != nil {
			out[op] = l.op.Deprecation
		}
		for _, p := range l.op.Parameters {
			if p.Deprecation != nil {
				out[fmt.Sprintf("`%s` of %s", p.Name, op)] = p.Deprecation
			}
		}
	}
	if d.Components != nil {
		for name, s := range d.Components.Schemas {
			for property, p := range s.Properties {
				if p != nil && p.Deprecation != nil {
					out[fmt.Sprintf("`%s.%s`", name, property)] = p.Deprecation
				}
			}
		}
	}
	return out
}

// DocumentFile is the API's OpenAPI document, from the repository's root.
const DocumentFile = "schema/api/v1/openapi.json"

// CheckRelease returns what holds up the release v of the commit that the
// repository at root has checked out, for the deprecations of its API (PRD
// FR-API-05): each that the release before it did not have, and each that names
// v, names v as the release that deprecates it, has its sunset SupportMonths
// after the day of v's note at least, and is an item of the note's section
// "Deprecated", so that the changelog lists it; and a patch release has all
// that the release before it had, deprecated or not. release.Check checks
// that the note is there, and Check, which CI runs, that the API breaks no
// client otherwise. It reads the files of the working tree.
func CheckRelease(ctx context.Context, root string, v release.Version) ([]string, error) {
	file := filepath.Join(root, filepath.FromSlash(DocumentFile))
	head, err := loadFile(file)
	if err != nil {
		return nil, err
	}
	base := &Document{}
	previous, released, err := release.Previous(ctx, root, "HEAD")
	if err != nil {
		return nil, err
	}
	if released {
		if base, err = ofRelease(ctx, file, previous); err != nil {
			return nil, err
		}
	}
	note, noted, err := release.ReadNote(root, v)
	if err != nil {
		return nil, err
	}
	day, dayErr := time.Parse(time.DateOnly, note.Date)
	listed := deprecatedItems(note.Body)

	var problems []string
	compared := compareAll(base, head)
	was, is := base.deprecations(), head.deprecations()
	for _, part := range slices.Sorted(maps.Keys(is)) {
		d := is[part]
		b := was[part]
		if d.Since != v.String() && (compared.kept[d] || b != nil && b.Since == d.Since) {
			// The release before had it, by this name, or by another at the
			// same place of an operation, as no client sees the name of a
			// schema or of a path's parameter. Check holds it to what that
			// release said, and refuses it where that release had the part
			// without it.
			continue
		}
		if d.Since != v.String() {
			problems = append(problems, fmt.Sprintf("%s: %s is deprecated since %s, and %s is the first release that says so: "+
				"change its Since in server/internal/httpserver/deprecations.go, and regenerate the document",
				DocumentFile, part, d.Since, v))
		}
		if !noted {
			continue
		}
		if dayErr == nil {
			if sunset, err := time.Parse(time.DateOnly, d.Sunset); err != nil {
				return nil, err
			} else if err := checkSunset(sunset, day); err != nil {
				problems = append(problems, fmt.Sprintf("%s: the deprecation of %s, which %s brings: %v", DocumentFile, part, v, err))
			}
		}
		if !slices.ContainsFunc(listed, func(item string) bool {
			return strings.HasPrefix(item, part) && strings.Contains(item, d.Sunset)
		}) {
			problems = append(problems, fmt.Sprintf("%s does not list the deprecation of %s: its section \"### Deprecated\" needs "+
				"an item that starts with \"- %s\", and gives its sunset, %s", path.Join(release.NotesDir, v.String()+".md"),
				part, part, d.Sunset))
		}
	}
	if v.Patch > 0 {
		for _, c := range compared.changes {
			if c.Removed != nil {
				problems = append(problems, fmt.Sprintf("%s: %s: %s is a patch release, which removes nothing", DocumentFile, c, v))
			}
		}
	}
	return problems, nil
}

var (
	// sectionRE matches a heading that ends a section of a release's note,
	// rather than one inside it, as "####" is.
	sectionRE = regexp.MustCompile(`^#{1,3} `)
	// itemRE matches the start of an item of a list, at the margin.
	itemRE = regexp.MustCompile(`^[-*+] +`)
)

// deprecatedItems returns the items of the lists of the section "###
// Deprecated" of a release's note, each on one line. An item is one
// paragraph, so it ends at an empty line. It reads lines, and not Markdown,
// so a section in a block of code or a comment counts too.
func deprecatedItems(note string) []string {
	var items []string
	section, item := false, false
	for line := range strings.Lines(note) {
		line = strings.TrimRight(line, " \r\n")
		switch start := itemRE.FindString(line); {
		case sectionRE.MatchString(line):
			section, item = line == "### Deprecated", false
		case !section:
		case start != "":
			items, item = append(items, line[len(start):]), true
		case line == "":
			item = false
		case item:
			items[len(items)-1] += " " + strings.TrimSpace(line)
		}
	}
	return items
}
