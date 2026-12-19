package node

import (
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/danielgtaylor/huma/v2"
)

// TestNumberSchemas checks that each field of a position and of a size is
// described by its own doc in the OpenAPI document, which huma writes into
// the schema that the field's type gives it.
func TestNumberSchemas(t *testing.T) {
	t.Parallel()
	r := huma.NewMapRegistry("#/components/schemas/", huma.DefaultSchemaNamer)
	r.Schema(reflect.TypeFor[NodePosition](), true, "")
	r.Schema(reflect.TypeFor[NodeSize](), true, "")
	for _, c := range []struct{ schema, a, b string }{{"NodePosition", "x", "y"}, {"NodeSize", "width", "height"}} {
		s := r.Map()[c.schema]
		if s == nil {
			t.Fatalf("%s is not registered", c.schema)
		}
		if a, b := s.Properties[c.a].Description, s.Properties[c.b].Description; a == "" || a == b {
			t.Errorf("%s's %s is described as %q, and its %s as %q", c.schema, c.a, a, c.b, b)
		}
	}
}

// TestTags checks that a node's tags are refused when two are the same tag but
// for their case or their normalization, as ΐ and Ϊ́, a capital and a mark,
// which folding leaves in different forms, are, and that the suggestions
// merge the spellings of a tag, as the most of its nodes write it, the most
// used first.
func TestTags(t *testing.T) {
	t.Parallel()
	if errs := checkTags("tags", []string{"Quest", "Harbour", "Lighthouse"}); len(errs) != 0 {
		t.Errorf("distinct tags: %v", errs)
	}
	for _, tags := range [][]string{{"Quest", "quest"}, {"Straße", "STRASSE"}, {"Café", "café"},
		{"\u0390", "\u03aa\u0301"}, {" Quest"}, {""}, {"a‮b"}, {strings.Repeat("a", 51)}} {
		if errs := checkTags("tags", tags); len(errs) == 0 {
			t.Errorf("%q are taken as a node's tags", tags)
		}
	}
	many := make([]string, MaxTags+1)
	for i := range many {
		many[i] = strings.Repeat("t", i+1)[:min(i+1, MaxTagLength)]
	}
	if errs := checkTags("tags", many); len(errs) == 0 {
		t.Errorf("%d tags are taken", len(many))
	}
	got := suggest([]spelling{{"QUEST", 1}, {"Quest", 3}, {"quest", 3}, {"Harbour", 5}, {"Hidden", 1}, {"Lore", 9}},
		"q", 10)
	if want := []Tag{{"Quest", 7}}; !slices.Equal(got, want) {
		t.Errorf("the suggestions for q are %v, want %v", got, want)
	}
	got = suggest([]spelling{{"QUEST", 1}, {"Quest", 3}, {"Harbour", 5}, {"Hidden", 1}, {"Lore", 9}}, "", 3)
	if want := []Tag{{"Lore", 9}, {"Harbour", 5}, {"Quest", 4}}; !slices.Equal(got, want) {
		t.Errorf("the first 3 suggestions are %v, want %v", got, want)
	}
	if got = suggest([]spelling{{"Lore", 9}}, "", -1); len(got) != 0 {
		t.Errorf("the suggestions for a limit of -1 are %v, want none", got)
	}
	if problem := CheckTagQuery("a\u0007"); problem == "" {
		t.Error("a prefix with a control character is taken")
	}
}
