// Command traceability writes the requirement traceability report (PRD
// NFR-Q-02): the tests that verify each requirement, and the acceptance
// criteria of the current phase that no test verifies. Tests name what they
// verify in a "Verifies:" comment; see package traceability.
//
// Without -out, it writes the report as Markdown to standard output. With
// -out, it writes traceability.md and traceability.json into that directory
// and a one-line summary to standard output.
//
// It prints each problem as "file:line: message" and exits with status 1 if
// there is any: a Verifies comment it cannot read, one that names an unknown
// requirement or criterion or is not directly above a test, or a problem in
// the PRD; and, as the gate of a release (PRD §12.1 and §12.2, plan items
// 119 and 139), each acceptance criterion in the phase's scope that no test
// verifies. The current phase is v1, so that a criterion of the MVP or of v1
// is in scope unless -phase says otherwise. It exits with status 2 if the
// phase is unknown or a file cannot be read or written. Run it from the
// server directory, or pass the paths.
package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"github.com/CyberCute-Studio/storycreep/server/internal/traceability"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

// run runs the command with args, and returns its exit status.
func run(args []string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("traceability", flag.ContinueOnError)
	flags.SetOutput(stderr)
	prd := flags.String("prd", filepath.Join("..", "docs", "PRD.md"), "path to the PRD")
	root := flags.String("root", "..", "the repository root, which is scanned for tests")
	phase := flags.String("phase", "v1", "the current phase; its acceptance criteria and those of earlier phases are in scope")
	out := flags.String("out", "", "a directory to write traceability.md and traceability.json into")
	if err := flags.Parse(args); errors.Is(err, flag.ErrHelp) {
		return 0
	} else if err != nil {
		return 2
	}
	fail := func(err error) int {
		fmt.Fprintln(stderr, "traceability:", err)
		return 2
	}

	report, problems, err := traceability.Generate(*prd, *root, *phase)
	if err != nil {
		return fail(err)
	}
	if *out == "" {
		if _, err := stdout.Write(report.Markdown()); err != nil {
			return fail(err)
		}
	} else {
		js, err := report.JSON()
		if err != nil {
			return fail(err)
		}
		if err := os.MkdirAll(*out, 0o755); err != nil {
			return fail(err)
		}
		if err := os.WriteFile(filepath.Join(*out, "traceability.md"), report.Markdown(), 0o644); err != nil {
			return fail(err)
		}
		if err := os.WriteFile(filepath.Join(*out, "traceability.json"), js, 0o644); err != nil {
			return fail(err)
		}
		fmt.Fprintln(stdout, report.SummaryLine())
	}
	for _, p := range problems {
		fmt.Fprintln(stderr, p)
	}
	for _, id := range report.Gaps {
		fmt.Fprintf(stderr, "%s: no test verifies %s: tag the test that does with \"Verifies: %s\"\n", *prd, id, id)
	}
	if n := len(problems) + len(report.Gaps); n > 0 {
		fmt.Fprintf(stderr, "traceability: %d problem(s)\n", n)
		return 1
	}
	return 0
}
