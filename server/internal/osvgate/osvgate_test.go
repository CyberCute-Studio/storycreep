package osvgate

import (
	"math"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"
)

// readFixture returns the findings of testdata/findings.json: osv-scanner's
// JSON output, cut down, of a lockfile scan's source and an image scan's,
// with an advisory of 7.5, and ones of 7.0 and 6.9 either side of the
// threshold, css-what's of 5.3, which the repository's lockfile has, an
// unscored one of Go's standard library, as the image has, one of 9.8 that
// osv-scanner's call analysis finds is never called, and one of 7.8 that
// Debian rates unimportant.
func readFixture(t *testing.T) []Finding {
	t.Helper()
	f, err := os.Open(filepath.Join("testdata", "findings.json"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	findings, err := Read(f)
	if err != nil {
		t.Fatal(err)
	}
	return findings
}

// score returns s's score as the report gives it, or "none".
func score(f Finding) string {
	if math.IsNaN(f.Score) {
		return "none"
	}
	return strconv.FormatFloat(f.Score, 'f', 1, 64)
}

// An advisory fails where osv-scanner would report it by default and its
// CVSS base score is 7.0 or more, and every other is reported alone.
//
// Verifies: NFR-SEC-16
func TestRead(t *testing.T) {
	type got struct {
		Package string
		IDs     string
		Score   string
		Status  Status
	}
	var gots []got
	for _, f := range readFixture(t) {
		gots = append(gots, got{f.Package, strings.Join(f.IDs, ","), score(f), f.Status})
	}
	want := []got{
		{"css-what", "GHSA-2xp8-p559-r942", "5.3", Below},
		{"parse-anything", "GHSA-7777-aaaa-bbbb", "7.5", Fails},
		{"parse-anything", "GHSA-7000-cccc-dddd", "7.0", Fails},
		{"parse-anything", "GHSA-6999-eeee-ffff", "6.9", Below},
		{"stdlib", "GO-2026-7038", "none", Unscored},
		{"golang.org/x/net", "GHSA-9999-gggg-hhhh,GO-2026-7100", "9.8", NotCalled},
		{"tzdata", "DEBIAN-CVE-2026-100003", "7.8", Unimportant},
	}
	if !reflect.DeepEqual(gots, want) {
		t.Errorf("Read:\n got %+v\nwant %+v", gots, want)
	}

	var failed []string
	for _, f := range Failures(readFixture(t)) {
		failed = append(failed, f.IDs[0])
	}
	if want := []string{"GHSA-7777-aaaa-bbbb", "GHSA-7000-cccc-dddd"}; !reflect.DeepEqual(failed, want) {
		t.Errorf("Failures: %v, want %v", failed, want)
	}
}

// Output that is not osv-scanner's, or whose score is no CVSS score, is an
// error, rather than a scan that found nothing, and so passes.
func TestReadRefuses(t *testing.T) {
	for name, input := range map[string]string{
		"empty":                ``,
		"not JSON":             `osv-scanner: no package sources found`,
		"no results":           `{"experimental_config": {}}`,
		"a score of a word":    `{"results": [{"packages": [{"groups": [{"ids": ["X"], "max_severity": "HIGH"}]}]}]}`,
		"a score of 11":        `{"results": [{"packages": [{"groups": [{"ids": ["X"], "max_severity": "11.0"}]}]}]}`,
		"a score of a vector":  `{"results": [{"packages": [{"groups": [{"ids": ["X"], "max_severity": "CVSS:3.1/AV:N"}]}]}]}`,
		"results of an object": `{"results": {}}`,
	} {
		if findings, err := Read(strings.NewReader(input)); err == nil {
			t.Errorf("%s: Read returned %v and no error", name, findings)
		}
	}
	findings, err := Read(strings.NewReader(`{"results": [], "experimental_config": {}}`))
	if err != nil || len(findings) != 0 {
		t.Errorf("a scan that found nothing: %v, %v; want no findings and no error", findings, err)
	}
}

// The report lists what fails first, with the files relative to the root,
// and links each advisory to osv.dev.
func TestReport(t *testing.T) {
	var b strings.Builder
	if err := Report(&b, "the lockfiles", readFixture(t), "/home/runner/work/storycreep/storycreep"); err != nil {
		t.Fatal(err)
	}
	got := b.String()
	for _, want := range []string{
		"### osv-scanner: the lockfiles\n\n",
		"2 advisory group(s) of high or critical severity, a CVSS score of 7.0 or more, fail the check",
		"osv-scanner found 7: 2 fails, 2 below 7.0, 1 unscored, 1 not called, 1 unimportant.\n\n",
		"| Source | Package | Advisory | CVSS | |\n| --- | --- | --- | ---: | --- |\n" +
			"| pnpm-lock.yaml | parse-anything 2.1.0 (npm) | [GHSA-7777-aaaa-bbbb](https://osv.dev/vulnerability/GHSA-7777-aaaa-bbbb) | 7.5 | ⚠ fails |\n" +
			"| pnpm-lock.yaml | parse-anything 2.1.0 (npm) | [GHSA-7000-cccc-dddd](https://osv.dev/vulnerability/GHSA-7000-cccc-dddd) | 7.0 | ⚠ fails |\n" +
			"| pnpm-lock.yaml | css-what 7.0.0 (npm) | [GHSA-2xp8-p559-r942](https://osv.dev/vulnerability/GHSA-2xp8-p559-r942) | 5.3 | below 7.0 |\n",
		"| /usr/local/bin/storycreep | stdlib 1.26.12 (Go) | [GO-2026-7038](https://osv.dev/vulnerability/GO-2026-7038) | – | unscored |\n",
		"| [GHSA-9999-gggg-hhhh](https://osv.dev/vulnerability/GHSA-9999-gggg-hhhh), [GO-2026-7100](https://osv.dev/vulnerability/GO-2026-7100) | 9.8 | not called |\n",
		"| /var/lib/dpkg/status.d/tzdata | tzdata 2026a-1 (Debian:13) |",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("the report has no %q:\n%s", want, got)
		}
	}

	b.Reset()
	if err := Report(&b, "the image (linux/arm64)", readFixture(t)[:1], ""); err != nil {
		t.Fatal(err)
	}
	if want := "No advisory of high or critical severity, a CVSS score of 7.0 or more. osv-scanner found 1: 1 below 7.0."; !strings.Contains(b.String(), want) {
		t.Errorf("the report of a finding below 7.0 has no %q:\n%s", want, b.String())
	}
	b.Reset()
	if err := Report(&b, "the image (linux/arm64)", nil, ""); err != nil {
		t.Fatal(err)
	}
	if want := "### osv-scanner: the image (linux/arm64)\n\nosv-scanner found no known vulnerability.\n"; b.String() != want {
		t.Errorf("the report of no finding is %q, want %q", b.String(), want)
	}
}

func TestRelative(t *testing.T) {
	root := "/home/runner/work/storycreep/storycreep"
	if runtime.GOOS == "windows" {
		root = "C:/work/storycreep"
	}
	for path, want := range map[string]string{
		root + "/pnpm-lock.yaml":       "pnpm-lock.yaml",
		root + "/server/go.mod":        "server/go.mod",
		"/usr/local/bin/storycreep":    "/usr/local/bin/storycreep",
		root + "-other/pnpm-lock.yaml": root + "-other/pnpm-lock.yaml",
	} {
		if got := Relative(path, root); got != want {
			t.Errorf("Relative(%q, %q) = %q, want %q", path, root, got, want)
		}
	}
	if got := Relative("/usr/local/bin/storycreep", ""); got != "/usr/local/bin/storycreep" {
		t.Errorf("Relative without a root = %q", got)
	}
}

// osv-scanner.toml may ignore an advisory only with a reason and an expiry
// date, and holds nothing else.
func TestCheckConfig(t *testing.T) {
	entries, err := CheckConfig(strings.NewReader(`# A comment.

[[IgnoredVulns]]
id = "GHSA-7777-aaaa-bbbb"
# The reason, and the date until which it holds.
reason = "No release fixes it yet, and the server never parses \"anything\"."
effectiveUntil = 2027-01-31

[[IgnoredVulns]]
  id="CVE-2026-100003"
  effectiveUntil=2027-02-15
  reason = "Debian has no fix."
`))
	if err != nil {
		t.Fatal(err)
	}
	want := []Ignore{
		{ID: "GHSA-7777-aaaa-bbbb", Reason: `No release fixes it yet, and the server never parses "anything".`,
			Until: time.Date(2027, 1, 31, 0, 0, 0, 0, time.Local), Line: 3},
		{ID: "CVE-2026-100003", Reason: "Debian has no fix.", Until: time.Date(2027, 2, 15, 0, 0, 0, 0, time.Local),
			Line: 9},
	}
	if !reflect.DeepEqual(entries, want) {
		t.Errorf("CheckConfig:\n got %+v\nwant %+v", entries, want)
	}

	if entries, err := CheckConfig(strings.NewReader("# Nothing is ignored.\n")); err != nil || len(entries) != 0 {
		t.Errorf("a file of comments alone: %v, %v; want no entries and no error", entries, err)
	}

	entry := "[[IgnoredVulns]]\nid = \"GHSA-7777-aaaa-bbbb\"\nreason = \"No fix.\"\neffectiveUntil = 2027-01-31\n"
	for name, c := range map[string]struct{ config, err string }{
		"no reason": {"[[IgnoredVulns]]\nid = \"GHSA-7777-aaaa-bbbb\"\neffectiveUntil = 2027-01-31\n",
			"line 1: the [[IgnoredVulns]] entry has no reason"},
		"an empty reason": {"[[IgnoredVulns]]\nid = \"X\"\nreason = \" \"\neffectiveUntil = 2027-01-31\n",
			"line 3: the reason is empty"},
		"no date": {"[[IgnoredVulns]]\nid = \"GHSA-7777-aaaa-bbbb\"\nreason = \"No fix.\"\n\n" + entry,
			"line 1: the [[IgnoredVulns]] entry has no effectiveUntil"},
		"no id": {"[[IgnoredVulns]]\nreason = \"No fix.\"\neffectiveUntil = 2027-01-31\n",
			"line 1: the [[IgnoredVulns]] entry has no id"},
		"ignoreUntil": {"[[IgnoredVulns]]\nid = \"X\"\nreason = \"No fix.\"\nignoreUntil = 2027-01-31\n",
			"line 4: ignoreUntil is deprecated"},
		"a date and time": {"[[IgnoredVulns]]\nid = \"X\"\nreason = \"No fix.\"\neffectiveUntil = 2027-01-31T00:00:00Z\n",
			"line 4: the effectiveUntil is 2027-01-31T00:00:00Z, not a date"},
		"no such date": {"[[IgnoredVulns]]\nid = \"X\"\nreason = \"No fix.\"\neffectiveUntil = 2027-02-30\n",
			"line 4: the effectiveUntil is 2027-02-30, not a date"},
		"a package override": {entry + "\n[[PackageOverrides]]\nname = \"css-what\"\nignore = true\n",
			"line 6: [[PackageOverrides]]: the file holds [[IgnoredVulns]] entries alone"},
		"a key outside an entry": {"GoVersionOverride = \"1.26.99\"\n" + entry,
			"line 1: GoVersionOverride is outside an [[IgnoredVulns]] entry"},
		"another key in an entry": {entry + "ScanGoModVersion = true\n",
			"line 5: ScanGoModVersion: an [[IgnoredVulns]] entry has an id, a reason, and an effectiveUntil alone"},
		"a second reason": {entry + "reason = \"Another.\"\n", "line 5: the entry has a second reason"},
		"the same advisory twice": {entry + "\n" + entry,
			"line 6: the entry of GHSA-7777-aaaa-bbbb at line 1 ignores it already"},
		"a literal string": {"[[IgnoredVulns]]\nid = 'X'\n", "line 2: the id is 'X', not a string in double quotes alone"},
		"a comment after a value": {"[[IgnoredVulns]]\nid = \"X\" # the advisory\n",
			"line 2: the id is \"X\" # the advisory, not a string in double quotes alone"},
		"a quoted key": {"[[IgnoredVulns]]\n\"id\" = \"X\"\n", "line 2: \"\\\"id\\\" = \\\"X\\\"\" is neither"},
		"a multi-line string": {"[[IgnoredVulns]]\nid = \"X\"\nreason = \"\"\"\nNo fix.\n\"\"\"\n",
			"line 3: the reason is \"\"\", not a string in double quotes alone"},
	} {
		_, err := CheckConfig(strings.NewReader(c.config))
		if err == nil || !strings.HasPrefix(err.Error(), c.err) {
			t.Errorf("%s: CheckConfig returned %v, want an error that starts %q", name, err, c.err)
		}
	}
}

// The repository's osv-scanner.toml is one that the gate reads.
func TestRepositoryConfig(t *testing.T) {
	f, err := os.Open(filepath.Join("..", "..", "..", "osv-scanner.toml"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if _, err := CheckConfig(f); err != nil {
		t.Errorf("osv-scanner.toml: %v", err)
	}
}
