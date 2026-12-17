package extract

import (
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// coverageFixture is a web app and a public site that share a catalog, with
// a Czech translation that lacks some of the app's keys and all of the
// site's, has one message empty, and keeps a key that no code uses.
func coverageFixture() map[string]string {
	en := map[string]string{"site.title": "Site", "board.title": "Board", "board.hint": "Hint", "shared.ok": "OK"}
	cs := map[string]string{"board.title": "Tabule", "board.hint": "", "unused": "Nepoužito"}
	var app strings.Builder
	for i := range 50 {
		key := fmt.Sprintf("app.k%02d", i)
		en[key] = "Message"
		if i < 48 {
			cs[key] = "Zpráva"
		}
		fmt.Fprintf(&app, "t(%q);\n", key)
	}
	return map[string]string{
		"web/app/src/board.tsx":          `t("board.title"); t("board.hint");` + "\n" + app.String(),
		"web/site/src/pages/index.astro": "---\nconst title = t(\"site.title\");\n---\n",
		// Code of web/shared is in both bundles.
		"web/shared/src/ok.ts":    `t("shared.ok");`,
		"web/shared/i18n/en.json": encodeMap(en),
		"web/shared/i18n/cs.json": encodeMap(cs),
		"web/shared/i18n/de.json": `{"board.title": "Brett", "shared.ok": "OK"}`,
	}
}

func encodeMap(m map[string]string) string { return string(encode(m)) }

func webCatalog() []Catalog {
	return []Catalog{Catalogs[slices.IndexFunc(Catalogs, func(c Catalog) bool { return c.Dir == "web/shared/i18n" })]}
}

// TestCoverageOf checks that the coverage counts, for each surface, the keys
// that its code uses, and those of them that a translation has a message for
// that is not empty, and gates the surfaces that are gated at MinCoverage.
func TestCoverageOf(t *testing.T) {
	root := t.TempDir()
	writeTree(t, root, coverageFixture())
	got, problems, err := CoverageOf(root, webCatalog())
	if err != nil {
		t.Fatal(err)
	}
	if len(problems) != 0 {
		t.Fatalf("problems: %v", problems)
	}
	appMissing := []string{"app.k48", "app.k49", "board.hint", "shared.ok"}
	appKeys := make([]string, 0, 52)
	for i := range 50 {
		appKeys = append(appKeys, fmt.Sprintf("app.k%02d", i))
	}
	appKeys = append(appKeys, "board.hint", "board.title", "shared.ok")
	slices.Sort(appKeys)
	deMissing := slices.DeleteFunc(slices.Clone(appKeys), func(k string) bool { return k == "board.title" || k == "shared.ok" })
	want := []Coverage{
		{Catalog: "web/shared/i18n", Surface: "web app", Gated: true, Locale: "cs", Keys: 53, Translated: 49, Missing: appMissing},
		{Catalog: "web/shared/i18n", Surface: "web app", Gated: true, Locale: "de", Keys: 53, Translated: 2, Missing: deMissing},
		{Catalog: "web/shared/i18n", Surface: "public site", Gated: true, Locale: "cs", Keys: 2, Translated: 0,
			Missing: []string{"shared.ok", "site.title"}},
		{Catalog: "web/shared/i18n", Surface: "public site", Gated: true, Locale: "de", Keys: 2, Translated: 1,
			Missing: []string{"site.title"}},
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("coverage =\n%v\nwant\n%v", got, want)
	}
	// 49 of 53 keys is 92%, and 1 of 2 is 50%: below the gate, which the
	// site's translations are held to too (PRD FR-PUB-08).
	for _, c := range got {
		if !c.Gated || c.Passes() {
			t.Errorf("%s %s: Gated = %v, Passes() = %v", c.Surface, c.Locale, c.Gated, c.Passes())
		}
	}

	report := Markdown(got, []string{"cs", "fr"})
	for _, line := range []string{
		"| `web/shared/i18n` | web app | cs | 49 of 53 | 92.4% | 98%: **fails** |",
		"| `web/shared/i18n` | public site | de | 1 of 2 | 50.0% | 98%: **fails** |",
		"## Keys that cs lacks",
		"### `web/shared/i18n`, web app: 4",
		"- `app.k49`",
		"### `web/shared/i18n`, public site: 2",
		"No catalog has a translation of fr.",
	} {
		if !strings.Contains(report, line) {
			t.Errorf("the report lacks %q:\n%s", line, report)
		}
	}
	if strings.Contains(report, "Keys that de lacks") {
		t.Errorf("the report lists the keys of a locale that was not asked for:\n%s", report)
	}
}

// TestCoverageGate checks the gate at its edge: a translation that lacks one
// key of 50 covers 98%, which passes, and one that lacks two, 96%, which
// does not; the report never rounds a translation that lacks a key up to
// 100%.
func TestCoverageGate(t *testing.T) {
	for _, tc := range []struct {
		keys, translated int
		passes           bool
		shown            string
	}{
		{50, 50, true, "100.0%"},
		{50, 49, true, "98.0%"},
		{50, 48, false, "96.0%"},
		{2000, 1999, true, "99.9%"},
		{100000, 99999, true, "99.9%"},
		{0, 0, true, "100.0%"},
	} {
		c := Coverage{Gated: true, Keys: tc.keys, Translated: tc.translated}
		if c.Passes() != tc.passes || percent(c) != tc.shown {
			t.Errorf("%d of %d: Passes() = %v, shown %s; want %v, %s",
				tc.translated, tc.keys, c.Passes(), percent(c), tc.passes, tc.shown)
		}
	}
}

// TestCoverageUngated checks that a surface that is not gated, as a new
// part of the code may be until its translations are written, passes at any
// coverage, and that the report says that it is not gated.
func TestCoverageUngated(t *testing.T) {
	c := Coverage{Catalog: "web/shared/i18n", Surface: "public site", Locale: "de", Keys: 2, Translated: 1}
	if !c.Passes() {
		t.Errorf("a surface that is not gated fails at %s", percent(c))
	}
	line := "| `web/shared/i18n` | public site | de | 1 of 2 | 50.0% | not gated |"
	if report := Markdown([]Coverage{c}, nil); !strings.Contains(report, line) {
		t.Errorf("the report lacks %q:\n%s", line, report)
	}
}

// TestCoverageUnreadable checks that a key that extraction cannot read, and
// a translation that is not a catalog, are reported, since the counts may be
// wrong.
func TestCoverageUnreadable(t *testing.T) {
	root := t.TempDir()
	files := coverageFixture()
	files["web/app/src/dynamic.tsx"] = "t(key);\n"
	files["web/shared/i18n/de.json"] = `["not", "a", "catalog"]`
	writeTree(t, root, files)
	got, problems, err := CoverageOf(root, webCatalog())
	if err != nil {
		t.Fatal(err)
	}
	var ps []string
	for _, p := range problems {
		ps = append(ps, p.String())
	}
	if len(ps) != 2 || !strings.HasPrefix(ps[0], "web/app/src/dynamic.tsx:1: ") ||
		!strings.HasPrefix(ps[1], "web/shared/i18n/de.json:1: ") {
		t.Errorf("problems = %q", ps)
	}
	for _, c := range got {
		if c.Locale == "de" {
			t.Errorf("a translation that cannot be read has coverage: %v", c)
		}
	}
}

// TestCoverage checks that every gated part of the code, the web app, the
// public site, the server, and the Godot addon, uses keys and has a Czech
// translation, and that each of their translations has a message for at
// least MinCoverage percent of the keys that it uses, so that what it lacks,
// shown in English, stays rare.
//
// Verifies: FR-I18N-03/AC1
func TestCoverage(t *testing.T) {
	coverage, problems, err := CoverageOf(filepath.Join("..", "..", "..", ".."), Catalogs)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range problems {
		t.Error(p)
	}
	czech := map[string]bool{}
	for _, c := range coverage {
		if c.Locale == "cs" && c.Gated {
			czech[c.Surface] = true
		}
		// A gated part whose directories hold no key, as one moved or
		// misspelt in Surfaces, would pass the gate without a count.
		if c.Gated && c.Keys == 0 {
			t.Errorf("%s: the %s uses no key, so its %s translation passes unchecked; "+
				"check its directories in Surfaces", c.Catalog, c.Surface, c.Locale)
		}
		if !c.Passes() {
			t.Errorf("%s: the %s translation of the %s covers %d of its %d keys, less than %d%%",
				c.Catalog, c.Locale, c.Surface, c.Translated, c.Keys, MinCoverage)
		}
	}
	for _, c := range Catalogs {
		for _, s := range c.Surfaces {
			if s.Gated && !czech[s.Name] {
				t.Errorf("the %s has no Czech translation in %s", s.Name, c.Dir)
			}
		}
	}
}
