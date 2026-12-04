package godot

import (
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/expr"
)

// TestBuiltins checks that what the addon knows of the expression language,
// godot/addons/storycreep/runtime/builtins.gd, is the Go language's: its
// AST_VERSION is expr.ASTVersion, and its FUNCTIONS are the names of
// expr.Builtins, sorted, so that the addon's Validate refuses a snapshot's
// astVersion and calls as the Go runtime does (PRD §6.4, FR-GODOT-04).
func TestBuiltins(t *testing.T) {
	b, err := os.ReadFile(filepath.Join(root, "godot", "addons", "storycreep", "runtime", "builtins.gd"))
	if err != nil {
		t.Fatal(err)
	}
	// \r? reads a checkout of CRLF line endings too.
	m := regexp.MustCompile(`(?m)^const AST_VERSION := (\d+)\r?$`).FindSubmatch(b)
	if m == nil {
		t.Fatal("builtins.gd declares no AST_VERSION, as const AST_VERSION := 1")
	}
	if v, _ := strconv.Atoi(string(m[1])); v != expr.ASTVersion {
		t.Errorf("builtins.gd's AST_VERSION is %d; want expr.ASTVersion, %d", v, expr.ASTVersion)
	}
	list := regexp.MustCompile(`(?s)\nconst FUNCTIONS := \[(.*?)\]`).FindSubmatch(b)
	if list == nil {
		t.Fatal("builtins.gd declares no FUNCTIONS, as const FUNCTIONS := [...]")
	}
	var names []string
	for _, n := range regexp.MustCompile(`"([^"]*)"`).FindAllSubmatch(list[1], -1) {
		names = append(names, string(n[1]))
	}
	if want := expr.Builtins(); !slices.Equal(names, want) {
		t.Errorf("builtins.gd's FUNCTIONS are %v; want expr.Builtins(), %v", names, want)
	}
}
