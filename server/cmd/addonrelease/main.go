// Command addonrelease builds and checks a release of the Godot addon,
// godot/addons/storycreep (PRD §8.1, FR-GODOT-10, plan note N114), as CI's
// godot job and the addon's release workflow run it
// (.github/workflows/godot-addon-release.yml):
//
//	addonrelease zip [-tag godot-addon-v0.1.0] [-out dir]
//	addonrelease check [-root dir] storycreep-godot-0.1.0.zip
//	addonrelease godot -releases releases.json [-annotate]
//	addonrelease asset-library [-tag godot-addon-v0.1.0]
//	addonrelease asset-store [-tag godot-addon-v0.1.0]
//	addonrelease notes [-tag godot-addon-v0.1.0]
//
// zip builds the release zip of the version that the addon's plugin.cfg
// declares, which -tag, if given, must name, checks it, as check does, and
// writes it to -out. check checks a zip. godot is the release checklist's
// item of FR-GODOT-10 AC4: it fails while a stable Godot minor released more
// than 30 days ago is missing from CI's Godot matrix, and warns of one
// released since, of Godot's releases as GitHub lists them, which -releases
// holds, or standard input of "-", as
//
//	gh api --paginate 'repos/godotengine/godot/releases?per_page=100' > releases.json
//
// writes them, so that the command reads no token, nor the environment,
// which only package config does; -annotate prints each problem as an
// annotation of a GitHub Actions run. asset-library prints the addon's entry
// in the Godot Asset Library for the release, asset-store its entry in the
// Godot Asset Store, and notes the release's notes, each of the version that
// the addon declares, which -tag, if given, must name.
//
// Each subcommand takes -root, the repository's root, ".." from the server
// directory, where CI runs it. Its flags come before check's zip, as Go's
// flag package reads none after it. It prints each problem, and exits with
// status 1 if there is any, or with status 2 if it cannot run.
package main

import (
	"crypto/sha256"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/addonrelease"
)

const usage = `usage, each with [-root dir] too, before check's zip:
  addonrelease zip [-tag godot-addon-v<version>] [-out dir]
  addonrelease check <zip>
  addonrelease godot -releases <file> [-annotate]
  addonrelease asset-library [-tag godot-addon-v<version>]
  addonrelease asset-store [-tag godot-addon-v<version>]
  addonrelease notes [-tag godot-addon-v<version>]`

// errProblems is a run that found problems, which it printed.
var errProblems = errors.New("problems")

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}
	fs := flag.NewFlagSet("addonrelease "+os.Args[1], flag.ExitOnError)
	root := fs.String("root", "..", "the repository's root")
	tag := func() *string {
		return fs.String("tag", "", "the tag of the release, godot-addon-v<version>, which must name the addon's version")
	}
	var run func() error
	switch cmd := os.Args[1]; cmd {
	case "zip":
		tag, out := tag(), fs.String("out", ".", "the directory to write the zip to")
		run = func() error { return buildZip(*root, *tag, *out) }
	case "check":
		run = func() error { return checkZip(*root, fs.Arg(0)) }
	case "godot":
		releases := fs.String("releases", "", "the list of Godot's releases, as gh api --paginate '"+addonrelease.ReleasesAPI+"' writes it, or - of standard input")
		annotate := fs.Bool("annotate", false, "print each problem as an annotation of a GitHub Actions run")
		run = func() error { return checkMinors(*root, *releases, *annotate) }
	case "asset-library", "asset-store", "notes":
		tag := tag()
		run = func() error { return printRelease(*root, *tag, cmd) }
	default:
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}
	_ = fs.Parse(os.Args[2:])
	if want := map[bool]int{true: 1, false: 0}[os.Args[1] == "check"]; fs.NArg() != want {
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}
	if err := run(); errors.Is(err, errProblems) {
		os.Exit(1)
	} else if err != nil {
		fmt.Fprintln(os.Stderr, "addonrelease:", err)
		os.Exit(2)
	}
}

// version returns the addon's version, which tag, if not "", must name.
func version(root, tag string) (string, error) {
	v, err := addonrelease.Version(root)
	if err != nil {
		return "", err
	}
	if tag == "" {
		return v, nil
	}
	if t, ok := addonrelease.VersionOfTag(tag); !ok || t != v {
		fmt.Fprintf(os.Stderr, "the tag %s is not %s, of the version that the addon's plugin.cfg declares\n", tag, addonrelease.Tag(v))
		return "", errProblems
	}
	return v, nil
}

func buildZip(root, tag, out string) error {
	if _, err := version(root, tag); err != nil {
		return err
	}
	name, data, err := addonrelease.Build(root)
	if err != nil {
		return err
	}
	if err := report(addonrelease.Check(root, name, data)); err != nil {
		return err
	}
	if err := os.MkdirAll(out, 0o755); err != nil {
		return err
	}
	path := filepath.Join(out, name)
	if err := os.WriteFile(path, data, 0o644); err != nil {
		return err
	}
	fmt.Printf("addonrelease: wrote %s, of %d bytes, SHA-256 %x\n", path, len(data), sha256.Sum256(data))
	return nil
}

func checkZip(root, path string) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if err := report(addonrelease.Check(root, filepath.Base(path), data)); err != nil {
		return err
	}
	fmt.Printf("addonrelease: %s holds the addon alone\n", path)
	return nil
}

// report prints the problems of a check, and returns errProblems where there
// are any.
func report(problems []addonrelease.Problem, err error) error {
	if err != nil {
		return err
	}
	for _, p := range problems {
		fmt.Fprintln(os.Stderr, p)
	}
	if len(problems) > 0 {
		fmt.Fprintf(os.Stderr, "addonrelease: %d problem(s) with the zip\n", len(problems))
		return errProblems
	}
	return nil
}

func checkMinors(root, list string, annotations bool) error {
	if list == "" {
		return fmt.Errorf("godot needs -releases, the list of Godot's releases, as gh api --paginate '%s' writes it", addonrelease.ReleasesAPI)
	}
	minimum, _, err := addonrelease.Declared(root)
	if err != nil {
		return err
	}
	job, err := addonrelease.GodotJob(root)
	if err != nil {
		return err
	}
	r := os.Stdin
	if list != "-" {
		if r, err = os.Open(list); err != nil {
			return err
		}
		defer r.Close()
	}
	releases, err := addonrelease.ReadGodotReleases(r)
	if err != nil {
		return err
	}
	now := time.Now()
	missing, err := addonrelease.MissingMinors(releases, minimum, job.Tested(), now)
	if err != nil {
		return err
	}
	annotate := func(level string) string {
		if annotations {
			return "::" + level + "::"
		}
		return level + ": "
	}
	overdue := 0
	for _, m := range missing {
		since := now.Sub(m.Released).Hours() / 24
		if m.Overdue {
			overdue++
			fmt.Fprintf(os.Stderr, "%sGodot %s was released on %s, %.0f days ago, and CI's Godot matrix does not test it: a stable minor "+
				"joins the matrix, and the addon's declared range, within 30 days of its release (PRD FR-GODOT-10)\n",
				annotate("error"), m.Minor, m.Released.Format(time.DateOnly), since)
			continue
		}
		fmt.Fprintf(os.Stderr, "%sGodot %s was released on %s, and CI's Godot matrix does not test it yet: it joins the matrix, "+
			"and the addon's declared range, by %s (PRD FR-GODOT-10)\n",
			annotate("warning"), m.Minor, m.Released.Format(time.DateOnly), m.Released.Add(addonrelease.Grace).Format(time.DateOnly))
	}
	if overdue > 0 {
		return errProblems
	}
	fmt.Printf("addonrelease: CI's Godot matrix tests every stable Godot minor from %s released more than 30 days ago\n", minimum)
	return nil
}

func printRelease(root, tag, what string) error {
	v, err := version(root, tag)
	if err != nil {
		return err
	}
	a, err := addonrelease.ReadAssetLibrary(root)
	if err != nil {
		return err
	}
	problems, err := a.Problems(root)
	if err != nil {
		return err
	}
	for _, p := range problems {
		fmt.Fprintf(os.Stderr, "%s: %s\n", addonrelease.AssetLibraryFile, p)
	}
	if len(problems) > 0 {
		return errProblems
	}
	switch what {
	case "asset-library":
		fmt.Print(a.Markdown(v))
		return nil
	case "asset-store":
		return printStore(root, v, a)
	}
	minimum, newest, err := addonrelease.Declared(root)
	if err != nil {
		return err
	}
	fmt.Print(a.Notes(v, minimum, newest))
	return nil
}

// printStore prints the addon's entry in the Asset Store for the release of
// the version v, whose entry in the Asset Library is library.
func printStore(root, v string, library addonrelease.AssetLibrary) error {
	s, err := addonrelease.ReadAssetStore(root)
	if err != nil {
		return err
	}
	problems, err := s.Problems(root, library)
	if err != nil {
		return err
	}
	for _, p := range problems {
		fmt.Fprintf(os.Stderr, "%s: %s\n", addonrelease.AssetStoreFile, p)
	}
	if len(problems) > 0 {
		return errProblems
	}
	fmt.Print(s.Markdown(v, library.RepositoryURL))
	return nil
}
