package apicontract

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/gitexec/gitexectest"
	"github.com/CyberCute-Studio/storycreep/server/internal/release"
)

// deprecated is a deprecation of 0.2.0.
func deprecated(sunset string) *Deprecation {
	return &Deprecation{Since: "0.2.0", Date: "2027-03-01", Sunset: sunset}
}

// TestBreakingDeprecated checks what Breaking says of the deprecated parts of
// the API: the removal of one breaks a client, with the part's deprecation,
// unless a request had to have it; a deprecation that both versions have
// keeps its release, and its sunset, or moves it later; and the headers of a
// deprecation go with it.
//
// Verifies: FR-API-05/AC3
func TestBreakingDeprecated(t *testing.T) {
	was := deprecated("2027-10-01")
	list := func(d *Document) *Operation { return d.Paths["/things"].Get }
	archived := func(d *Document) *Parameter {
		i := slices.IndexFunc(list(d).Parameters, func(p *Parameter) bool { return p.Name == "archived" })
		return list(d).Parameters[i]
	}
	property := func(schema, name string) func(d *Document) *Schema {
		return func(d *Document) *Schema { return d.Components.Schemas[schema].Properties[name] }
	}
	removeProperty := func(schema, name string) func(d *Document) {
		return func(d *Document) {
			s := d.Components.Schemas[schema]
			delete(s.Properties, name)
			s.Required = slices.DeleteFunc(s.Required, func(r string) bool { return r == name })
		}
	}
	for _, tt := range []struct {
		name       string
		base, head func(d *Document)
		want       []string
		// removed says whether each change is the removal of a deprecated
		// part alone.
		removed bool
	}{
		{"an operation", func(d *Document) { list(d).Deprecation = was }, func(d *Document) { d.Paths["/things"].Get = nil },
			[]string{"GET /things: the operation was removed"}, true},
		{"an operation without a deprecation", func(*Document) {}, func(d *Document) { d.Paths["/things"].Get = nil },
			[]string{"GET /things: the operation was removed"}, false},
		{"a parameter", func(d *Document) { archived(d).Deprecation = was }, func(d *Document) {
			list(d).Parameters = slices.DeleteFunc(list(d).Parameters, func(p *Parameter) bool { return p.Name == "archived" })
		}, []string{"GET /things: the query parameter archived was removed"}, true},
		{"a parameter that a request had to have", func(d *Document) {
			archived(d).Deprecation, archived(d).Required = was, true
		}, func(d *Document) {
			list(d).Parameters = slices.DeleteFunc(list(d).Parameters, func(p *Parameter) bool { return p.Name == "archived" })
		}, []string{"GET /things: the query parameter archived was removed"}, false},
		{"a property of an answer", func(d *Document) { property("Thing", "name")(d).Deprecation = was }, removeProperty("Thing", "name"),
			inThings("name was removed"), true},
		{"a property of a request", func(d *Document) { property("ThingInput", "note")(d).Deprecation = was },
			removeProperty("ThingInput", "note"), []string{"POST /things: the request body.note was removed, and is rejected"}, true},
		{"a property that a request had to have", func(d *Document) { property("ThingInput", "name")(d).Deprecation = was },
			removeProperty("ThingInput", "name"), []string{"POST /things: the request body.name was removed, and is rejected"}, false},
		{"another change of a deprecated property", func(d *Document) { property("Thing", "name")(d).Deprecation = was },
			func(d *Document) { property("Thing", "name")(d).Type = Types{"integer"} },
			inThings("name: the type changed from string to integer"), false},

		{"a deprecation that is new", func(*Document) {}, func(d *Document) {
			list(d).Deprecation, archived(d).Deprecation, property("Thing", "name")(d).Deprecation = was, was, was
		}, nil, false},
		{"a deprecation taken back", func(d *Document) {
			list(d).Deprecation, archived(d).Deprecation, property("Thing", "name")(d).Deprecation = was, was, was
		}, func(*Document) {}, nil, false},
		{"a later sunset", func(d *Document) { list(d).Deprecation = was },
			func(d *Document) { list(d).Deprecation = deprecated("2028-01-01") }, nil, false},
		{"an earlier sunset", func(d *Document) { list(d).Deprecation, archived(d).Deprecation = was, was },
			func(d *Document) {
				list(d).Deprecation, archived(d).Deprecation = deprecated("2027-09-30"), deprecated("2027-09-30")
			}, []string{
				"GET /things: the operation has its sunset on 2027-09-30, and had it on 2027-10-01: a sunset may only move later",
				"GET /things: the query parameter archived has its sunset on 2027-09-30, and had it on 2027-10-01: a sunset may " +
					"only move later",
			}, false},
		{"another release", func(d *Document) { property("Thing", "name")(d).Deprecation = was }, func(d *Document) {
			property("Thing", "name")(d).Deprecation = &Deprecation{Since: "0.1.0", Date: was.Date, Sunset: was.Sunset}
		}, inThings("name is now deprecated since 0.1.0, and was since 0.2.0"), false},
		{"an earlier sunset of a property that a request has to have",
			func(d *Document) { property("ThingInput", "name")(d).Deprecation = was },
			func(d *Document) { property("ThingInput", "name")(d).Deprecation = deprecated("2027-09-30") },
			[]string{"POST /things: the request body.name has its sunset on 2027-09-30, and had it on 2027-10-01: a sunset may " +
				"only move later"}, false},
		{"the headers of a deprecation", func(d *Document) {
			list(d).Responses["200"].Headers = map[string]*Header{"Deprecation": {Required: true}, "Sunset": {}, "X-Other": {}}
		}, func(d *Document) { list(d).Responses["200"].Headers = nil },
			[]string{"GET /things: the response 200 no longer has the header X-Other"}, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			base, head := load(t, "base.json"), load(t, "base.json")
			tt.base(base)
			tt.head(head)
			changes := Breaking(base, head)
			if got := messages(changes); !slices.Equal(got, tt.want) {
				t.Fatalf("Breaking = %q, want %q", got, tt.want)
			}
			for _, c := range changes {
				if (c.Removed != nil) != tt.removed || tt.removed && *c.Removed != *was {
					t.Errorf("%s: Removed is %+v, want %v", c, c.Removed, tt.removed)
				}
			}
		})
	}
}

// TestOver checks when the support of a deprecated part is over: from its
// sunset on, and once two minor releases after the one that deprecated it
// have had it, whichever comes last.
//
// Verifies: FR-API-05/AC3
func TestOver(t *testing.T) {
	at := func(s string) time.Time {
		v, err := time.Parse(time.RFC3339, s)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	sunset, before := at("2027-10-01T00:00:00Z"), at("2027-09-30T23:59:59Z")
	for _, tt := range []struct {
		releases string
		now      time.Time
		want     bool
	}{
		{"0.1.0 0.2.0 0.3.0 0.4.0", sunset, true},
		{"0.1.0 0.2.0 0.3.0 0.4.0", before, false},
		// The day starts in UTC, wherever the check runs.
		{"0.1.0 0.2.0 0.3.0 0.4.0", at("2027-10-01T00:30:00+02:00"), false},
		{"0.1.0 0.2.0 0.3.0", sunset, false},
		{"0.2.0 0.2.1 0.2.2 0.2.3", sunset, false},
		{"0.2.0 0.3.0 0.3.1", sunset, false},
		{"0.2.0 0.3.0 1.0.0", sunset, true},
		{"0.2.0 1.0.0 1.0.1", sunset, false},
		{"0.0.1 0.1.0 0.2.0", sunset, false},
		{"", sunset, false},
	} {
		var releases []release.Version
		for _, s := range strings.Fields(tt.releases) {
			v, ok := release.Parse(s)
			if !ok {
				t.Fatal(s)
			}
			releases = append(releases, v)
		}
		if got := deprecated("2027-10-01").over(releases, tt.now); got != tt.want {
			t.Errorf("after the releases %q, at %s: over = %v, want %v", tt.releases, tt.now, got, tt.want)
		}
	}
}

// write writes the fixture to path as change changes it.
func write(t *testing.T, path string, change func(doc map[string]any)) {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("testdata", "base.json"))
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err := json.Unmarshal(b, &doc); err != nil {
		t.Fatal(err)
	}
	change(doc)
	if b, err = json.Marshal(doc); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o644); err != nil {
		t.Fatal(err)
	}
}

// at returns the object of doc that the keys lead to.
func at(doc map[string]any, keys ...string) map[string]any {
	for _, k := range keys {
		doc = doc[k].(map[string]any)
	}
	return doc
}

// markAs marks an object of the document as deprecated.
func markAs(object map[string]any, since, date, sunset string) {
	object["deprecated"] = true
	object["x-deprecation"] = map[string]any{"since": since, "date": date, "sunset": sunset}
}

// TestCheckDeprecated checks that a branch may remove what the previous
// release had deprecated only once its support is over, whether the part was
// deprecated for long enough or for enough releases, and that no reason
// allows it sooner. The fixture deprecates DELETE /things/{id} in 0.1.0, with
// a sunset of the past.
//
// Verifies: FR-API-05/AC3, FR-API-01/AC3
func TestCheckDeprecated(t *testing.T) {
	const removal = "DELETE /things/{id}: the operation was removed"
	for _, tt := range []struct {
		name, sunset string
		releases     int
		allowed      bool
		want         string
	}{
		{"two minor releases later", "2020-07-01", 3, true, removal},
		{"one minor release later", "2020-07-01", 2, false, removal + "; 0.1.0 deprecated it, and it is supported until " +
			"2020-07-01, and in the 2 minor releases after 0.1.0, at least"},
		{"before its sunset", "2999-01-01", 3, false, removal + "; 0.1.0 deprecated it, and it is supported until " +
			"2999-01-01, and in the 2 minor releases after 0.1.0, at least"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			repo, git := gitexectest.Repo(t)
			doc := filepath.Join(repo, filepath.FromSlash(DocumentFile))
			write(t, doc, func(d map[string]any) {
				markAs(at(d, "paths", "/things/{id}", "delete"), "0.1.0", "2020-01-01", tt.sunset)
			})
			git("add", ".")
			git("commit", "-q", "-m", "The document")
			for i := range tt.releases {
				git("commit", "-q", "--allow-empty", "-m", "A release")
				git("tag", fmt.Sprintf("v0.%d.0", i+1))
			}
			write(t, doc, func(d map[string]any) { delete(at(d, "paths", "/things/{id}"), "delete") })
			git("commit", "-q", "-am", "Remove it\n\nAPI-Break: nobody calls it")
			res, err := Check(context.Background(), doc, "main")
			if err != nil {
				t.Fatal(err)
			}
			changes, removals := []string{tt.want}, []string(nil)
			if tt.allowed {
				changes, removals = nil, changes
			}
			if !slices.Equal(messages(res.Changes), changes) || !slices.Equal(messages(res.Removals), removals) ||
				len(res.Overrides) != 0 {
				t.Errorf("Check = %+v; want the changes %q, and the removals %q", res, changes, removals)
			}
		})
	}
}

// TestCheckRelease checks what holds a release up for the deprecations of
// its API: the release's note, which the changelog shows, lists each one that
// the release brings, with its sunset; each names the release, and has its
// sunset six months after the release's day; and a patch release removes
// nothing.
//
// Verifies: FR-API-05/AC2, FR-API-05/AC3
func TestCheckRelease(t *testing.T) {
	list := func(d map[string]any) map[string]any { return at(d, "paths", "/things", "get") }
	archived := func(d map[string]any) map[string]any {
		return list(d)["parameters"].([]any)[3].(map[string]any)
	}
	property := func(d map[string]any, schema, name string) map[string]any {
		return at(d, "components", "schemas", schema, "properties", name)
	}
	name := func(d map[string]any) map[string]any { return property(d, "Thing", "name") }
	all := func(sunset string) func(d map[string]any) {
		return func(d map[string]any) {
			for _, o := range []map[string]any{list(d), archived(d), name(d)} {
				markAs(o, "0.2.0", "2027-02-20", sunset)
			}
		}
	}
	const (
		operation = "- `GET /things`: use `GET /things/{id}`. It works until\n  2027-10-01 at least.\n"
		parameter = "* `archived` of `GET /things`, with its sunset on 2027-10-01.\n"
		field     = "- `Thing.name`, until 2027-10-01.\n"
		section   = "The second release.\n\n### Deprecated\n\n" + operation + parameter + field
	)
	missing := func(part string) string { return "does not list the deprecation of " + part }
	for _, tt := range []struct {
		name          string
		version, note string // 0.2.0 where it is empty; the note has no more than its body
		base, head    func(d map[string]any)
		want          []string
	}{
		{name: "nothing new", note: "The second release.", head: func(map[string]any) {}},
		{name: "each listed", note: section + "\n### Fixed\n\n- A fault.\n", head: all("2027-10-01")},
		{name: "a checkout of CRLF", note: strings.ReplaceAll(section, "\n", "\r\n"), head: all("2027-10-01")},
		{name: "no section", note: "The second release.", head: all("2027-10-01"),
			want: []string{missing("`GET /things`"), missing("`Thing.name`"), missing("`archived` of `GET /things`")}},
		{name: "listed under another heading", note: strings.Replace(section, "### Deprecated", "### Fixed", 1), head: all("2027-10-01"),
			want: []string{missing("`GET /things`"), missing("`Thing.name`"), missing("`archived` of `GET /things`")}},
		{name: "listed after the section", note: strings.Replace(section, operation, "### Fixed\n\n"+operation, 1), head: all("2027-10-01"),
			want: []string{missing("`GET /things`"), missing("`Thing.name`"), missing("`archived` of `GET /things`")}},
		{name: "listed under headings of the section's own", note: "### Deprecated\n\n#### Operations\n\n" + operation + "\n#### The rest\n\n" +
			parameter + "\n" + strings.Replace(field, "-", "+", 1), head: all("2027-10-01")},
		// The sunset is the item's own, and not that of what follows the list.
		{name: "listed without a sunset", note: strings.Replace(section, field, "- `Thing.name`, until its sunset.\n\nAll work until 2027-10-01.\n", 1),
			head: all("2027-10-01"), want: []string{missing("`Thing.name`")}},
		// The parameter's item names the operation too.
		{name: "all but the operation", note: strings.Replace(section, operation, "", 1), head: all("2027-10-01"),
			want: []string{missing("`GET /things`")}},
		{name: "another sunset", note: section, head: all("2027-10-02"),
			want: []string{missing("`GET /things`"), missing("`Thing.name`"), missing("`archived` of `GET /things`")}},
		{name: "a sunset too soon after the release", note: strings.ReplaceAll(section, "2027-10-01", "2027-08-31"), head: all("2027-08-31"),
			want: []string{"less than 6 months after 2027-03-01: make it 2027-09-01 or later", "`Thing.name`", "`archived`"}},
		{name: "a deprecation of another release", note: "- x\n\n### Deprecated\n\n- `GET /things`, until 2027-10-01",
			head: func(d map[string]any) { markAs(list(d), "0.1.0", "2027-02-20", "2027-10-01") },
			want: []string{"`GET /things` is deprecated since 0.1.0, and 0.2.0 is the first release that says so"}},
		{name: "one that the release before had, with a later sunset", note: "The second release.",
			base: func(d map[string]any) { markAs(name(d), "0.1.0", "2026-12-20", "2027-07-20") },
			head: func(d map[string]any) { markAs(name(d), "0.1.0", "2026-12-20", "2027-08-20") }},
		{name: "one of another part, which copies the deprecation of the same field of a schema that the release before had", note: "The second release.",
			base: func(d map[string]any) { markAs(property(d, "Thing", "note"), "0.1.0", "2026-12-20", "2027-07-20") },
			head: func(d map[string]any) {
				markAs(property(d, "Thing", "note"), "0.1.0", "2026-12-20", "2027-07-20")
				markAs(property(d, "ThingInput", "note"), "0.1.0", "2026-12-20", "2027-07-20")
			},
			want: []string{"`ThingInput.note` is deprecated since 0.1.0, and 0.2.0 is the first release that says so",
				"the deprecation of `ThingInput.note`, which 0.2.0 brings: its sunset, 2027-07-20, is less than 6 months",
				missing("`ThingInput.note`")}},
		// The part has its place in the operations still, though neither its
		// name nor its sunset.
		{name: "one whose schema and whose path's parameter have another name, with a later sunset", note: "The second release.",
			base: func(d map[string]any) {
				markAs(name(d), "0.1.0", "2026-12-20", "2027-07-20")
				markAs(at(d, "paths", "/things/{id}", "get"), "0.1.0", "2026-12-20", "2027-07-20")
			},
			head: func(d map[string]any) {
				markAs(name(d), "0.1.0", "2026-12-20", "2027-08-20")
				markAs(at(d, "paths", "/things/{id}", "get"), "0.1.0", "2026-12-20", "2027-08-20")
				b, err := json.Marshal(d)
				if err != nil {
					t.Fatal(err)
				}
				clear(d)
				if err := json.Unmarshal([]byte(strings.NewReplacer(`"Thing"`, `"Item"`, `schemas/Thing"`, `schemas/Item"`,
					"{id}", "{key}", `"name":"id"`, `"name":"key"`).Replace(string(b))), &d); err != nil {
					t.Fatal(err)
				}
			}},
		{name: "a patch release that removes a part", version: "0.1.1", note: "A patch.",
			head: func(d map[string]any) { delete(at(d, "paths", "/things/{id}"), "delete") },
			want: []string{"the operation was removed: 0.1.1 is a patch release"}},
		{name: "a minor release that removes a part", note: "The second release.",
			head: func(d map[string]any) { delete(at(d, "paths", "/things/{id}"), "delete") }},
	} {
		t.Run(tt.name, func(t *testing.T) {
			repo, git := gitexectest.Repo(t)
			doc := filepath.Join(repo, filepath.FromSlash(DocumentFile))
			base := tt.base
			if base == nil {
				base = func(map[string]any) {}
			}
			write(t, doc, base)
			git("add", ".")
			git("commit", "-q", "-m", "The first release")
			git("tag", "v0.1.0")
			write(t, doc, tt.head)
			version := "0.2.0"
			if tt.version != "" {
				version = tt.version
			}
			notes := filepath.Join(repo, filepath.FromSlash(release.NotesDir))
			if err := os.MkdirAll(notes, 0o755); err != nil {
				t.Fatal(err)
			}
			text := "---\nversion: " + version + "\ndate: 2027-03-01\n---\n\n" + tt.note
			if err := os.WriteFile(filepath.Join(notes, version+".md"), []byte(text), 0o644); err != nil {
				t.Fatal(err)
			}
			git("add", ".")
			git("commit", "-q", "-m", "The release")
			v, _ := release.Parse(version)
			problems, err := CheckRelease(context.Background(), repo, v)
			if err != nil {
				t.Fatal(err)
			}
			if len(problems) != len(tt.want) {
				t.Fatalf("problems %q, want %q", problems, tt.want)
			}
			for i, want := range tt.want {
				if !strings.Contains(problems[i], want) {
					t.Errorf("problem %q, want one that says %q", problems[i], want)
				}
			}
		})
	}
}

// oldField returns a document whose operations, GET of each path of schemas,
// each answer the schema that schemas names, whose field old is deprecated
// since the release that since has for the schema, if any: 0.1.0's with a
// sunset less than 6 months after 2027-03-01, and another's with a later one.
func oldField(schemas, since map[string]string) map[string]any {
	paths, components := map[string]any{}, map[string]any{}
	for path, schema := range schemas {
		paths[path] = map[string]any{"get": map[string]any{
			"operationId": "get" + strings.TrimPrefix(path, "/"),
			"responses": map[string]any{"200": map[string]any{"description": "It", "content": map[string]any{
				"application/json": map[string]any{"schema": map[string]any{"$ref": refPrefix + schema}},
			}}},
		}}
		old := map[string]any{"type": "string"}
		switch s := since[schema]; s {
		case "":
		case "0.1.0":
			markAs(old, s, "2026-12-20", "2027-07-20")
		default:
			markAs(old, s, "2027-02-20", "2027-10-01")
		}
		components[schema] = map[string]any{"type": "object", "properties": map[string]any{"old": old}}
	}
	return map[string]any{"openapi": "3.1.0", "info": map[string]any{"title": "Things", "version": "v1"},
		"paths": paths, "components": map[string]any{"schemas": components}}
}

// TestNewDeprecation checks that a deprecation that is new to the clients of
// an operation never passes for one that they were told of, though another
// operation, or another schema of the same name, had it before, and that one
// that they were told of never passes for a new one: Check, which CI runs,
// refuses one that names the previous release or an earlier one where that
// release has the part without it, and CheckRelease has the note list each of
// the release's own.
//
// Verifies: FR-API-05/AC2, FR-API-05/AC3
func TestNewDeprecation(t *testing.T) {
	type names = map[string]string
	const (
		listsA, listsB = "- `A.old`, until 2027-10-01.\n", "- `B.old`, until 2027-10-01.\n"
		untold         = "body.old is deprecated since 0.1.0, and v0.1.0 has it here without a deprecation"
		unlistedA      = "does not list the deprecation of `A.old`"
	)
	// The release before answers /a with A, whose field is deprecated, and /b
	// with B, whose field is not, unless the case has a base of its own.
	apart := oldField(names{"/a": "A", "/b": "B"}, names{"A": "0.1.0"})
	shared := oldField(names{"/a": "A", "/b": "A"}, names{"A": "0.1.0"})
	operation := oldField(names{"/a": "A", "/b": "B"}, names{"A": "0.1.0"})
	markAs(at(operation, "paths", "/b", "get"), "0.1.0", "2026-12-20", "2027-07-20")
	for _, tt := range []struct {
		name       string
		base, head map[string]any
		unreleased bool
		note       string
		// changes and problems are what each of Check's and CheckRelease's
		// says.
		changes, problems []string
	}{
		{name: "an operation that answers the other's schema now", head: oldField(names{"/a": "A", "/b": "A"}, names{"A": "0.1.0"}),
			changes: []string{"GET /b: the response 200 " + untold}},
		{name: "the two schemas made one", head: oldField(names{"/a": "C", "/b": "C"}, names{"C": "0.1.0"}),
			changes: []string{"GET /b: the response 200 " + untold}},
		{name: "a schema that takes the name of the one that had it", head: oldField(names{"/a": "C", "/b": "A"}, names{"C": "0.1.0", "A": "0.1.0"}),
			changes: []string{"GET /b: the response 200 " + untold}},
		{name: "a schema that takes the name, once the deprecation is taken back", head: oldField(names{"/a": "C", "/b": "A"}, names{"A": "0.1.0"}),
			changes: []string{"GET /b: the response 200 " + untold}},
		{name: "a deprecation taken back in the release before", base: oldField(names{"/a": "A"}, nil),
			head: oldField(names{"/a": "A"}, names{"A": "0.1.0"}), changes: []string{"GET /a: the response 200 " + untold},
			problems: []string{"`A.old` is deprecated since 0.1.0, and 0.2.0 is the first release that says so",
				"less than 6 months after 2027-03-01", unlistedA}},
		{name: "an operation", head: operation,
			changes: []string{"GET /b: the operation is deprecated since 0.1.0, and v0.1.0 has it here without a deprecation"},
			problems: []string{"`GET /b` is deprecated since 0.1.0, and 0.2.0 is the first release that says so",
				"less than 6 months after 2027-03-01", "does not list the deprecation of `GET /b`"}},
		{name: "one since a release before the previous one", head: oldField(names{"/a": "A", "/b": "B"}, names{"A": "0.1.0", "B": "0.0.9"}),
			changes: []string{"GET /b: the response 200 body.old is deprecated since 0.0.9, and v0.1.0 has it here without a deprecation"},
			problems: []string{"`B.old` is deprecated since 0.0.9, and 0.2.0 is the first release that says so",
				"does not list the deprecation of `B.old`"}},
		// One schema has one deprecation, which cannot be both.
		{name: "the two schemas made one, since the release", head: oldField(names{"/a": "C", "/b": "C"}, names{"C": "0.2.0"}),
			changes:  []string{"GET /a: the response 200 body.old is now deprecated since 0.2.0, and was since 0.1.0"},
			problems: []string{"does not list the deprecation of `C.old`"}},
		{name: "a schema that takes the name, since the release",
			head: oldField(names{"/a": "C", "/b": "A"}, names{"C": "0.1.0", "A": "0.2.0"}), problems: []string{unlistedA}},
		{name: "a schema that takes the name, since the release, listed", note: listsA,
			head: oldField(names{"/a": "C", "/b": "A"}, names{"C": "0.1.0", "A": "0.2.0"})},
		{name: "a schema that takes the name, since a release after it", note: listsA,
			head:     oldField(names{"/a": "C", "/b": "A"}, names{"C": "0.1.0", "A": "0.3.0"}),
			problems: []string{"`A.old` is deprecated since 0.3.0, and 0.2.0 is the first release that says so"}},

		{name: "one of its own", note: listsB, head: oldField(names{"/a": "A", "/b": "B"}, names{"A": "0.1.0", "B": "0.2.0"})},
		{name: "a schema whose field every operation had with it", base: shared, head: shared},
		{name: "such a schema made two", base: shared, head: oldField(names{"/a": "C", "/b": "D"}, names{"C": "0.1.0", "D": "0.1.0"})},
		{name: "a schema that has another name", head: oldField(names{"/a": "C", "/b": "B"}, names{"C": "0.1.0"})},
		{name: "an operation that is new", head: oldField(names{"/a": "A", "/b": "B", "/c": "A"}, names{"A": "0.1.0"})},
		{name: "before the first release", unreleased: true, head: oldField(names{"/a": "A", "/b": "A"}, names{"A": "0.1.0"}),
			problems: []string{"`A.old` is deprecated since 0.1.0, and 0.2.0 is the first release that says so",
				"less than 6 months after 2027-03-01", unlistedA}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			repo, git := gitexectest.Repo(t)
			doc := filepath.Join(repo, filepath.FromSlash(DocumentFile))
			become := func(d map[string]any) func(map[string]any) {
				return func(doc map[string]any) {
					clear(doc)
					maps.Copy(doc, d)
				}
			}
			if tt.base == nil {
				tt.base = apart
			}
			write(t, doc, become(tt.base))
			git("add", ".")
			git("commit", "-q", "-m", "The first release")
			if !tt.unreleased {
				git("tag", "v0.1.0")
				git("commit", "-q", "--allow-empty", "-m", "The next")
			}
			write(t, doc, become(tt.head))
			notes := filepath.Join(repo, filepath.FromSlash(release.NotesDir))
			if err := os.MkdirAll(notes, 0o755); err != nil {
				t.Fatal(err)
			}
			text := "---\nversion: 0.2.0\ndate: 2027-03-01\n---\n\nThe second release.\n\n### Deprecated\n\n" + tt.note
			if err := os.WriteFile(filepath.Join(notes, "0.2.0.md"), []byte(text), 0o644); err != nil {
				t.Fatal(err)
			}
			res, err := Check(context.Background(), doc, "main")
			if err != nil {
				t.Fatal(err)
			}
			problems, err := CheckRelease(context.Background(), repo, release.Version{Minor: 2})
			if err != nil {
				t.Fatal(err)
			}
			says := func(got, want string) bool { return strings.Contains(got, want) }
			if got := messages(res.Changes); !slices.EqualFunc(got, tt.changes, says) {
				t.Errorf("Check finds %q, want %q", got, tt.changes)
			}
			if !slices.EqualFunc(problems, tt.problems, says) {
				t.Errorf("CheckRelease finds %q, want %q", problems, tt.problems)
			}
		})
	}
}

// TestCheckFirstRelease checks that every deprecation of the first release's
// API is new, and that a release without a note, which release.Check names,
// is not told to list them in it.
func TestCheckFirstRelease(t *testing.T) {
	repo, git := gitexectest.Repo(t)
	write(t, filepath.Join(repo, filepath.FromSlash(DocumentFile)), func(map[string]any) {})
	git("add", ".")
	git("commit", "-q", "-m", "The first release")
	problems, err := CheckRelease(context.Background(), repo, release.Version{Minor: 2})
	if err != nil || len(problems) != 2 || !strings.Contains(problems[0], "`DELETE /things/{id}` is deprecated since 0.1.0, and 0.2.0") ||
		!strings.Contains(problems[1], "`Thing.old-name` is deprecated since 0.1.0, and 0.2.0") {
		t.Errorf("CheckRelease = %q, %v; want the two deprecations of the fixture to name 0.2.0", problems, err)
	}
}
