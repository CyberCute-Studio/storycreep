// Command apicompat fails if the working tree's OpenAPI document breaks the
// clients of the previous release's (PRD FR-API-01 AC3): of the newest
// release, v<version>, that the commit checked out descends from. It needs
// the git history and its tags; in a shallow clone, fetch them first.
//
// Before the first release, it compares the document with the one at the
// commit where the branch forked from -base, the main branch, and a breaking
// change passes if a commit since then gives a reason for it in an
// "API-Break: <reason>" trailer. With an empty -base, it compares it with a
// release alone, and passes where there is none.
//
// A part of the API that the release had deprecated may be removed once its
// support is over: once its sunset has come, and two minor releases after the
// one that deprecated it have had it (PRD FR-API-05). It prints such a
// removal, and passes.
//
// It prints each change as "operation: message" and exits with status 1 if
// there is any that no such reason allows, or with status 2 if the check
// cannot run. Run it from the server directory, or pass -doc.
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"path/filepath"

	"github.com/CyberCute-Studio/storycreep/server/internal/apicontract"
)

func main() {
	doc := flag.String("doc", filepath.Join("..", "schema", "api", "v1", "openapi.json"), "the OpenAPI document")
	base := flag.String("base", "origin/main", "the main branch, to compare with before the first release, or empty to compare with a release alone")
	flag.Parse()

	res, err := apicontract.Check(context.Background(), *doc, *base)
	if err != nil {
		fmt.Fprintln(os.Stderr, "apicompat:", err)
		os.Exit(2)
	}
	of := fmt.Sprintf("%s at %.12s", *base, res.Base)
	if res.Release != "" {
		of = fmt.Sprintf("the release %s", res.Release)
	}
	for _, c := range res.Removals {
		fmt.Printf("%s, as its support is over: %s deprecated it, with its sunset on %s\n", c, c.Removed.Since, c.Removed.Sunset)
	}
	switch {
	case res.Base == "":
		fmt.Println("apicompat: there is no release yet, so there is nothing to compare with")
	case res.Missing:
		fmt.Printf("apicompat: there is no OpenAPI document of %s, so there is nothing to compare with\n", of)
	case len(res.Changes) == 0:
		fmt.Printf("apicompat: the API is compatible with the one of %s\n", of)
	case len(res.Overrides) > 0:
		for _, c := range res.Changes {
			fmt.Println(c)
		}
		for _, o := range res.Overrides {
			fmt.Printf("apicompat: %.12s allows breaking the API: %s\n", o.Commit, o.Reason)
		}
		fmt.Printf("apicompat: %d change(s) break the clients of the API of %s, as the commits above allow\n",
			len(res.Changes), of)
	default:
		for _, c := range res.Changes {
			fmt.Fprintln(os.Stderr, c)
		}
		fmt.Fprintf(os.Stderr, "apicompat: %d change(s) break the clients of the API of %s. ", len(res.Changes), of)
		if res.Release != "" {
			fmt.Fprintln(os.Stderr, "Undo them, or do what a line above says of a deprecation: any other breaking change needs "+
				"a new version prefix, /api/v2 (PRD FR-API-01 AC3), but the removal of what a release deprecated, once its "+
				"support is over (FR-API-05)")
		} else {
			fmt.Fprintf(os.Stderr, "Undo them, or, until the first release, say why the API may break in a trailer of one "+
				"of the branch's commits: \"%s: <reason>\"\n", apicontract.OverrideTrailer)
		}
		os.Exit(1)
	}
}
