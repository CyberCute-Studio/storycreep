package extract

import (
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/CyberCute-Studio/storycreep/server/internal/doccheck"
	"github.com/CyberCute-Studio/storycreep/server/internal/i18n"
)

// MinCoverage is the share of a gated surface's keys, in percent, that every
// translation of its catalog has a message for (PRD FR-I18N-03 AC1). A key
// that a translation lacks is shown in English.
const MinCoverage = 98

// Surface is a part of a catalog's code whose translations the coverage
// report counts apart, as the web app's of the catalog that it shares with
// the public site.
type Surface struct {
	// Name is how the report names it, as "web app".
	Name string
	// Dirs are the directories of the catalog's Sources whose keys the
	// surface uses, relative to the root, with slashes. A key used in any of
	// them is the surface's.
	Dirs []string
	// Gated is set for a surface that every translation must cover to
	// MinCoverage.
	Gated bool
}

// Coverage is how many of a surface's keys a translation has a message for.
type Coverage struct {
	// Catalog is the catalog's directory, as Catalog.Dir.
	Catalog string
	// Surface is the surface's name, and Gated whether it is gated.
	Surface string
	Gated   bool
	// Locale is the translation's locale, as cs.
	Locale string
	// Keys is the number of keys that the surface's code uses, and
	// Translated the number of them that the translation has a message for,
	// one that is not empty.
	Keys, Translated int
	// Missing are the keys that the translation has no message for, sorted.
	Missing []string
}

// Passes reports whether the translation covers MinCoverage percent of the
// surface's keys, or the surface is not gated.
func (c Coverage) Passes() bool {
	return !c.Gated || c.Translated*100 >= MinCoverage*c.Keys
}

// CoverageOf returns the coverage of each translation of each catalog, for
// each of the catalog's surfaces, in the order of catalogs, their surfaces,
// and the translations' locales. Its problems are keys that the code uses
// but extraction cannot read, which may be missing from the counts, and
// catalogs that cannot be read; a translation that cannot be read has no
// coverage. An error means a file could not be read.
func CoverageOf(root string, catalogs []Catalog) ([]Coverage, []doccheck.Problem, error) {
	var (
		all      []Coverage
		problems []doccheck.Problem
	)
	for _, c := range catalogs {
		uses, scanned, err := c.uses(root)
		if err != nil {
			return nil, nil, err
		}
		problems = append(problems, scanned...)
		translations, bad, err := c.translations(root)
		if err != nil {
			return nil, nil, err
		}
		problems = append(problems, bad...)
		for _, s := range c.Surfaces {
			keys := s.keys(uses)
			for _, locale := range slices.Sorted(maps.Keys(translations)) {
				cov := Coverage{Catalog: c.Dir, Surface: s.Name, Gated: s.Gated, Locale: locale, Keys: len(keys)}
				for _, key := range keys {
					if translations[locale][key] != "" {
						cov.Translated++
					} else {
						cov.Missing = append(cov.Missing, key)
					}
				}
				all = append(all, cov)
			}
		}
	}
	return all, problems, nil
}

// keys returns the keys of uses that the surface's code uses, sorted.
func (s Surface) keys(uses map[string][]use) []string {
	var keys []string
	for key, us := range uses {
		if slices.ContainsFunc(us, func(u use) bool {
			return slices.ContainsFunc(s.Dirs, func(dir string) bool {
				return strings.HasPrefix(u.file, dir+"/")
			})
		}) {
			keys = append(keys, key)
		}
	}
	slices.Sort(keys)
	return keys
}

// translations reads the catalog's translations, every catalog of its
// directory but the source locale's, by locale, with the problems of those
// that cannot be read.
func (c Catalog) translations(root string) (map[string]map[string]string, []doccheck.Problem, error) {
	dir := filepath.Join(root, filepath.FromSlash(c.Dir))
	entries, err := os.ReadDir(dir)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, nil, err
	}
	translations := map[string]map[string]string{}
	var problems []doccheck.Problem
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, ".json") || name == sourceFile {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			return nil, nil, err
		}
		messages, err := i18n.ReadCatalog(b)
		if err != nil {
			problems = append(problems, doccheck.Problem{File: c.Dir + "/" + name, Line: 1, Msg: err.Error()})
			continue
		}
		translations[strings.TrimSuffix(name, ".json")] = messages
	}
	return translations, problems, nil
}

// Markdown returns the coverage as a Markdown report: a table of every
// translation of every surface, and for each locale in missing, the keys
// that its translations lack.
func Markdown(coverage []Coverage, missing []string) string {
	var b strings.Builder
	b.WriteString("# Translation coverage\n\n")
	fmt.Fprintf(&b, "The share of the keys that each part's code uses that a translation has a message for. "+
		"A gated part needs %d%% in every translation (PRD FR-I18N-03 AC1); a key that a translation lacks "+
		"is shown in English.\n\n", MinCoverage)
	if len(coverage) == 0 {
		b.WriteString("There are no translations.\n")
		return b.String()
	}
	b.WriteString("| Catalog | Part | Locale | Translated | Coverage | Gate |\n| --- | --- | --- | --- | --- | --- |\n")
	for _, c := range coverage {
		gate := "not gated"
		if c.Gated {
			gate = fmt.Sprintf("%d%%: passes", MinCoverage)
			if !c.Passes() {
				gate = fmt.Sprintf("%d%%: **fails**", MinCoverage)
			}
		}
		fmt.Fprintf(&b, "| `%s` | %s | %s | %d of %d | %s | %s |\n",
			c.Catalog, c.Surface, c.Locale, c.Translated, c.Keys, percent(c), gate)
	}
	for _, locale := range missing {
		fmt.Fprintf(&b, "\n## Keys that %s lacks\n", locale)
		found := false
		for _, c := range coverage {
			if c.Locale != locale {
				continue
			}
			found = true
			fmt.Fprintf(&b, "\n### `%s`, %s: %d\n", c.Catalog, c.Surface, len(c.Missing))
			if len(c.Missing) > 0 {
				b.WriteString("\n")
			}
			for _, key := range c.Missing {
				fmt.Fprintf(&b, "- `%s`\n", key)
			}
		}
		if !found {
			fmt.Fprintf(&b, "\nNo catalog has a translation of %s.\n", locale)
		}
	}
	return b.String()
}

// percent writes the coverage in percent with one decimal, rounded down, so
// that a translation that lacks a key never reads as 100.0%.
func percent(c Coverage) string {
	if c.Keys == 0 {
		return "100.0%"
	}
	tenths := c.Translated * 1000 / c.Keys
	return fmt.Sprintf("%d.%d%%", tenths/10, tenths%10)
}
