package keys_test

import (
	"strings"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/ident"
	"github.com/CyberCute-Studio/storycreep/server/internal/keys"
)

// TestBase checks how a key is derived from a name: its letters and
// digits in lowercase ASCII, without accents, each run of other characters
// an underscore, an underscore before a digit, cut to 64 characters, and the
// fallback for a name without letters or digits in Latin script.
func TestBase(t *testing.T) {
	t.Parallel()
	for name, want := range map[string]string{
		"Elara Vance":                 "elara_vance",
		"Tomáš Novák":                 "tomas_novak",
		"1st Mate":                    "_1st_mate",
		"  Old -- sword! ":            "old_sword",
		"Ἀθηνᾶ":                       "component",
		strings.Repeat("ab ", 40):     strings.TrimRight(strings.Repeat("ab_", 22)[:64], "_"),
		"9" + strings.Repeat("a", 70): "_9" + strings.Repeat("a", 62),
	} {
		got := keys.Base(name, "component")
		if got != want || ident.Check(got) != nil && got != "component" {
			t.Errorf("the key of %q is %q, want %q", name, got, want)
		}
	}
}
