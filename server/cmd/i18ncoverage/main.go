// Command i18ncoverage reports the coverage of each translation of the
// message catalogs (PRD FR-I18N-03 AC1): for each part of the code, as the
// web app, the public site, the server, and the Godot addon, the share of
// the keys that it uses that each translation has a message for. It prints
// the report as Markdown, and with -missing, the keys that a locale's
// translations lack. See package extract.
//
// It exits with status 1 if a translation of a gated part covers less than
// extract.MinCoverage percent of its keys, or if extraction cannot read every
// key, or a catalog, so that the counts may be wrong; and with status 2 if a
// file cannot be read. Run it from the server directory, or pass the root.
package main

import (
	"flag"
	"fmt"
	"os"
	"strings"

	"github.com/CyberCute-Studio/storycreep/server/internal/i18n/extract"
)

func main() {
	root := flag.String("root", "..", "the repository root")
	missing := flag.String("missing", "", "list the keys that the translations of these locales lack, separated by commas, as cs")
	flag.Parse()

	coverage, problems, err := extract.CoverageOf(*root, extract.Catalogs)
	if err != nil {
		fmt.Fprintln(os.Stderr, "i18ncoverage:", err)
		os.Exit(2)
	}
	var locales []string
	for locale := range strings.SplitSeq(*missing, ",") {
		if locale = strings.TrimSpace(locale); locale != "" {
			locales = append(locales, locale)
		}
	}
	fmt.Print(extract.Markdown(coverage, locales))
	failed := len(problems) > 0
	for _, p := range problems {
		fmt.Fprintln(os.Stderr, p)
	}
	for _, c := range coverage {
		if !c.Passes() {
			failed = true
			fmt.Fprintf(os.Stderr, "%s: the %s translation of the %s covers %d of its %d keys, less than %d%%; "+
				"translate the keys that go run ./cmd/i18ncoverage -missing %s lists\n",
				c.Catalog, c.Locale, c.Surface, c.Translated, c.Keys, extract.MinCoverage, c.Locale)
		}
	}
	if failed {
		os.Exit(1)
	}
}
