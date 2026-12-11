// Command osvgate reads what osv-scanner found, its JSON output, of
// osv-scanner scan source or scan image with --format json, and fails on an
// advisory of high or critical severity, a CVSS base score of 7.0 or more,
// which SECURITY.md has patched within 7 days (PRD NFR-SEC-16, package
// osvgate). It checks osv-scanner.toml, which the scan read, first: an
// advisory may be ignored there only with a reason and an expiry date.
//
//	osvgate -config ../osv-scanner.toml -title "the lockfiles" -root "$GITHUB_WORKSPACE" osv.json
//
// It writes a Markdown report of every finding to standard output, for the
// CI job's summary, under a heading of -title, with each finding's file
// relative to -root, and an annotation of GitHub Actions to standard error
// of each that fails. It exits with status 1 if any fails, or with status 2
// if the output cannot be read, or the configuration holds anything but
// what SECURITY.md allows.
package main

import (
	"flag"
	"fmt"
	"os"
	"strings"

	"github.com/CyberCute-Studio/storycreep/server/internal/osvgate"
)

func main() {
	config := flag.String("config", "", "the osv-scanner.toml that the scan read")
	title := flag.String("title", "the scan", "what was scanned, for the report's heading")
	root := flag.String("root", "", "the directory that the report shows the scanned files relative to")
	flag.Parse()
	if *config == "" || flag.NArg() != 1 {
		fmt.Fprintln(os.Stderr, "osvgate: -config and one file of osv-scanner's JSON output are needed")
		os.Exit(2)
	}

	f, err := os.Open(*config)
	if err != nil {
		fail(err)
	}
	_, err = osvgate.CheckConfig(f)
	f.Close()
	if err != nil {
		fail(fmt.Errorf("%s: %w", *config, err))
	}

	path := flag.Arg(0)
	f, err = os.Open(path)
	if err != nil {
		fail(err)
	}
	findings, err := osvgate.Read(f)
	f.Close()
	if err != nil {
		fail(fmt.Errorf("%s: %w", path, err))
	}
	if err := osvgate.Report(os.Stdout, *title, findings, *root); err != nil {
		fail(err)
	}
	failed := osvgate.Failures(findings)
	for _, f := range failed {
		fmt.Fprintf(os.Stderr, "::error::%s %s (%s), in %s, has %s, of CVSS %.1f: patch it within 7 days, or, "+
			"where no fix exists, ignore it in osv-scanner.toml with a reason and an expiry date (SECURITY.md).\n",
			f.Package, f.Version, f.Ecosystem, osvgate.Relative(f.Source, *root), strings.Join(f.IDs, ", "), f.Score)
	}
	if len(failed) > 0 {
		os.Exit(1)
	}
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "osvgate:", err)
	os.Exit(2)
}
