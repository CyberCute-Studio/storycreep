// Command release runs the checks of a release of Storycreep, which the
// release workflow runs before it publishes anything
// (.github/workflows/release.yml, docs/release-checklist.md):
//
//	release check -tag v0.1.0 [-main origin/main]
//	release notes -tag v0.1.0
//
// check fails unless the commit checked out may be released as the tag
// names: it is a commit of the main branch, and the repository holds the
// release's note, its archived documentation, a compose file that runs it,
// the passed checks of the reference devices, and a closed exit review, from
// 1.0.0 on of v1 too, and the note lists what the release deprecates of the
// API, whose sunset is far enough away. It reads the files of the working
// tree, committed or not. Run it before you push the tag too. notes prints
// the release's notes for GitHub.
//
// Each takes -root, the repository's root, ".." from the server directory,
// where the workflow runs it. check prints each problem, and exits with
// status 1 if there is any; both exit with status 2 if they cannot run.
package main

import (
	"context"
	"flag"
	"fmt"
	"os"

	"github.com/CyberCute-Studio/storycreep/server/internal/apicontract"
	"github.com/CyberCute-Studio/storycreep/server/internal/release"
)

const usage = `usage, each with [-root dir] too:
  release check -tag v<version> [-main <the main branch>]
  release notes -tag v<version>`

func main() {
	if len(os.Args) < 2 || os.Args[1] != "check" && os.Args[1] != "notes" {
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}
	fs := flag.NewFlagSet("release "+os.Args[1], flag.ExitOnError)
	root := fs.String("root", "..", "the repository's root")
	tag := fs.String("tag", "", "the release's tag, v<version>, as v0.1.0")
	mainBranch := "origin/main"
	if os.Args[1] == "check" {
		fs.StringVar(&mainBranch, "main", mainBranch, "the main branch, which the release must be a commit of")
	}
	_ = fs.Parse(os.Args[2:])
	if fs.NArg() != 0 {
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}
	v, ok := release.ParseTag(*tag)
	if !ok {
		fmt.Fprintf(os.Stderr, "release: the tag %q names no release: want v<MAJOR.MINOR.PATCH>, as v0.1.0\n", *tag)
		os.Exit(2)
	}
	if os.Args[1] == "notes" {
		notes, err := release.Notes(*root, v)
		if err != nil {
			fail(err)
		}
		fmt.Print(notes)
		return
	}
	problems, err := release.Check(context.Background(), *root, v, mainBranch)
	if err != nil {
		fail(err)
	}
	ofAPI, err := apicontract.CheckRelease(context.Background(), *root, v)
	if err != nil {
		fail(err)
	}
	problems = append(problems, ofAPI...)
	for _, p := range problems {
		fmt.Fprintln(os.Stderr, p)
	}
	if len(problems) > 0 {
		fmt.Fprintf(os.Stderr, "release: %d thing(s) hold up %s\n", len(problems), v.Tag())
		os.Exit(1)
	}
	fmt.Printf("release: %s may go\n", v.Tag())
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "release:", err)
	os.Exit(2)
}
