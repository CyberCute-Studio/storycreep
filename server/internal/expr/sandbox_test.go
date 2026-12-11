package expr

import (
	goparser "go/parser"
	gotoken "go/token"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// root is the repository's root.
var root = filepath.Join("..", "..", "..")

// pureImports are the packages that this package may import: of the
// standard library, those that compute and touch nothing of the host, and of
// the module, the packages of values, their semantics, and identifiers. Not
// os, net, syscall, unsafe, time, randomness, or a log, through which an
// expression could reach, or depend on, the machine that evaluates it.
var pureImports = map[string]bool{
	"bytes": true, "cmp": true, "encoding/json": true, "errors": true, "fmt": true, "maps": true, "math": true,
	"regexp": true, "slices": true, "sort": true, "strconv": true, "strings": true, "unicode": true,
	"unicode/utf16": true, "unicode/utf8": true, "iter": true,
	"github.com/CyberCute-Studio/storycreep/server/internal/ident":     true,
	"github.com/CyberCute-Studio/storycreep/server/internal/ids":       true,
	"github.com/CyberCute-Studio/storycreep/server/internal/schemagen": true,
	"github.com/CyberCute-Studio/storycreep/server/internal/semantics": true,
	"github.com/CyberCute-Studio/storycreep/server/internal/value":     true,
}

// hostOfScript are what a script of the TypeScript evaluator or of the
// Godot addon's would reach the host with: the browser's and Node's globals
// of the network, the page, storage, the clock, timers, and running code
// from a string, not a member of an object of the evaluator's own that is
// spelled as one, and Godot's classes of the system, files, the network,
// threads, loading resources, the scene tree, calling a method by its name,
// and its own Expression, which runs any method.
var hostOfScript = map[string]*regexp.Regexp{
	".ts": regexp.MustCompile(`(?:^|[^.\w$])(fetch|XMLHttpRequest|WebSocket|EventSource|globalThis|window|self|` +
		`document|navigator|location|process|require|importScripts|eval|Function|localStorage|sessionStorage|` +
		`indexedDB|caches|Date|performance|setTimeout|setInterval|queueMicrotask|crypto|Math\.random)\b|` +
		`(?:^|[^.\w$])import\(`),
	".gd": regexp.MustCompile(`\b(OS|FileAccess|DirAccess|ResourceLoader|ResourceSaver|ProjectSettings|` +
		`HTTPRequest|HTTPClient|StreamPeer\w*|PacketPeer\w*|TCPServer|UDPServer|WebSocketPeer|ENetConnection|` +
		`Thread|Mutex|Semaphore|Time|Engine|ClassDB|JavaScriptBridge|Expression|Callable|Marshalls|Crypto|` +
		`RandomNumberGenerator|randi|randf|randi_range|randf_range|get_tree|get_node|str_to_var|bytes_to_var)\b|` +
		`(^|[^\w])(call|callv|call_deferred|load|instance_from_id)\(`),
}

// methodDeclaration matches a line of TypeScript that declares a method of a
// class, as "  eval(n: Node): Value {", whose name is the class's own, not a
// global of the host's, though it may be spelled as one.
var methodDeclaration = regexp.MustCompile(`^\s*[A-Za-z_$][\w$]*\s*\([^)]*\)\s*:\s*[^;]*\{\s*$`)

// scriptImport matches what a script of the TypeScript evaluator imports,
// and one of the Godot addon's preloads.
var scriptImport = map[string]*regexp.Regexp{
	".ts": regexp.MustCompile(`(?m)^\s*(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"`),
	".gd": regexp.MustCompile(`preload\("([^"]+)"\)`),
}

// scriptsFrom returns the paths of the scripts that the scripts at paths
// import, and those that they import, of the extension ext, with paths.
func scriptsFrom(t *testing.T, ext string, paths ...string) map[string][]byte {
	t.Helper()
	out := map[string][]byte{}
	for len(paths) > 0 {
		path := paths[0]
		paths = paths[1:]
		if _, ok := out[path]; ok {
			continue
		}
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		out[path] = b
		for _, m := range scriptImport[ext].FindAllSubmatch(b, -1) {
			imported := string(m[1])
			switch {
			case strings.HasSuffix(imported, ".json"):
				// Data, which the TypeScript evaluator's tables of Unicode
				// are.
				continue
			case ext == ".ts" && !strings.HasPrefix(imported, "./") && !strings.HasPrefix(imported, "../"):
				t.Errorf("%s imports %q, which is not a module of the evaluator's own", path, imported)
				continue
			case ext == ".ts":
				imported = filepath.Join(filepath.Dir(path), imported+".ts")
			default:
				imported = filepath.Join(filepath.Dir(path), imported)
			}
			paths = append(paths, imported)
		}
	}
	return out
}

// TestEvaluatorsHaveNoHostAccess checks NFR-SEC-12's second half: that the
// evaluator of expressions has no access to the host environment, in every
// implementation. This package, which compiles and evaluates them on the
// server, imports only pureImports; the web app's evaluator
// (web/shared/src/expr/eval.ts), with every module that it imports, imports
// only its own modules and names none of the globals through which a script
// reaches the host (hostOfScript); and the Godot addon's
// (godot/addons/storycreep/runtime/evaluator.gd), with what it preloads, and
// its built-in functions, uses none of Godot's classes and functions that
// do. TestSandboxLimits, TestNodeLimit, and TestStepBudget check the first
// half, the limits of §5.8.6.
//
// Verifies: NFR-SEC-12
func TestEvaluatorsHaveNoHostAccess(t *testing.T) {
	t.Parallel()
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	checked := 0
	for _, name := range files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		f, err := goparser.ParseFile(gotoken.NewFileSet(), name, nil, goparser.ImportsOnly)
		if err != nil {
			t.Fatal(err)
		}
		for _, spec := range f.Imports {
			path, _ := strconv.Unquote(spec.Path.Value)
			if !pureImports[path] {
				t.Errorf("%s imports %q, which pureImports does not hold", name, path)
			}
		}
		checked++
	}
	scripts := map[string]map[string][]byte{
		".ts": scriptsFrom(t, ".ts", filepath.Join(root, "web", "shared", "src", "expr", "eval.ts")),
		".gd": scriptsFrom(t, ".gd", filepath.Join(root, "godot", "addons", "storycreep", "runtime", "evaluator.gd"),
			filepath.Join(root, "godot", "addons", "storycreep", "runtime", "builtins.gd")),
	}
	for ext, of := range scripts {
		for _, path := range slices.Sorted(func(yield func(string) bool) {
			for p := range of {
				if !yield(p) {
					return
				}
			}
		}) {
			for n, line := range strings.Split(string(of[path]), "\n") {
				code := line
				// What a line says after its comment's start is not code. The
				// start is the line's first "//" or "#", even one in a string,
				// after which the check reads nothing of the line.
				if i := strings.Index(code, map[string]string{".ts": "//", ".gd": "#"}[ext]); i >= 0 {
					code = code[:i]
				}
				if ext == ".ts" && methodDeclaration.MatchString(code) {
					code = code[strings.Index(code, "("):]
				}
				if m := hostOfScript[ext].FindString(code); m != "" {
					t.Errorf("%s:%d: %q reaches the host: %s", path, n+1, m, strings.TrimSpace(line))
				}
			}
			checked++
		}
	}
	if checked < 10 {
		t.Errorf("the test checked %d files", checked)
	}
}
