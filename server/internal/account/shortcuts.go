package account

import (
	"encoding/json"
	"fmt"
	"maps"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/input"
)

// The keyboard shortcuts that an account's user remapped (PRD FR-EDIT-10,
// plan item 129, note N145), which are kept with the account, so that they
// follow its user to every device that they sign in on. The server knows
// nothing of the web app's catalog of commands, and checks only the shape of
// each binding: the web app decides which keys are allowed, as of the
// combinations that a browser reserves (FR-EDIT-10 AC2) and of a key that
// another command has already, and ignores a stored binding that it refuses,
// as of a command that its catalog no longer has.

// The limits of an account's shortcuts.
const (
	// MaxShortcutCommands is the most commands whose keys an account remaps,
	// after a change, which is refused if it would remap more.
	MaxShortcutCommands = 256
	// MaxBindings is the most keys that one command is given.
	MaxBindings = 4
	// MaxCommandIDLength is the most characters that a command's ID has.
	MaxCommandIDLength = 64
)

// Platforms are the platforms that a binding may be narrowed to, in the
// order of a binding's canonical form.
var Platforms = []string{"mac", "windows", "chromeos", "linux"}

// commandID is the shape of a command's ID: two or more words of lower-case
// Latin letters and underscores, each starting with a letter, joined by dots,
// as canvas.tidy_board and palette.open.
var commandID = regexp.MustCompile(`^[a-z][a-z_]*(\.[a-z][a-z_]*)+$`)

// keyNames are the keys that a binding may be of that type no character of
// their own, as KeyboardEvent.key names them, of at most 11 characters, as
// ShortcutBinding's maxLength says.
var keyNames = func() map[string]bool {
	m := map[string]bool{"ArrowLeft": true, "ArrowRight": true, "ArrowUp": true, "ArrowDown": true, "Escape": true,
		"Enter": true, "Delete": true, "Backspace": true, "ContextMenu": true}
	for i := 1; i <= 12; i++ {
		m[fmt.Sprintf("F%d", i)] = true
	}
	return m
}()

// The values of a binding's shift other than none, which means that Shift
// is not held.
const (
	// ShiftHeld is a binding of a key with Shift held.
	ShiftHeld = "held"
	// ShiftAny is a binding of a key with Shift held or not.
	ShiftAny = "any"
)

// Shortcuts are an account's remapped keys: the bindings of each command
// that its user gave keys of their own, by the command's ID, which replace
// the catalog's default keys of the command; an empty list is a command
// without a key. A command that they do not name has its default keys. They
// are the same JSON in the API as in the database, in their canonical form
// once stored (normalShortcuts).
type Shortcuts map[string][]ShortcutBinding

// Schema gives huma the schema of Shortcuts (huma.SchemaProvider): an object
// of at most MaxShortcutCommands commands, each a list of at most
// MaxBindings bindings, which is never null. huma writes a field's tags, as
// its doc, into the schema that it is given, so each call returns a new one.
func (Shortcuts) Schema(r huma.Registry) *huma.Schema {
	commands, bindings := MaxShortcutCommands, MaxBindings
	list := &huma.Schema{Type: huma.TypeArray, MaxItems: &bindings,
		Items: r.Schema(reflect.TypeFor[ShortcutBinding](), true, "")}
	// huma computes the messages of a schema's items and properties, but not
	// of its additionalProperties.
	list.PrecomputeMessages()
	return &huma.Schema{Type: huma.TypeObject, MaxProperties: &commands, AdditionalProperties: list}
}

// ShortcutBinding is a key of a command, with the modifiers held with it,
// which the web app matches against what a keyboard sends.
type ShortcutBinding struct {
	Key       string   `json:"key" minLength:"1" maxLength:"11" doc:"The key: a Latin letter from a to z, in lower case; a digit from 0 to 9; one other character, as + or ?, that is neither a letter of any script, nor a digit, nor white space, nor a control or format character; or ArrowLeft, ArrowRight, ArrowUp, ArrowDown, Escape, Enter, Delete, Backspace, ContextMenu, or F1 to F12, as KeyboardEvent.key names them"`
	Code      string   `json:"code,omitempty" enum:"Digit0,Digit1,Digit2,Digit3,Digit4,Digit5,Digit6,Digit7,Digit8,Digit9" doc:"The place of the key, as KeyboardEvent.code names it, which the binding is matched by in place of what the key types, as Shift and 1 are whatever character a layout types with them: only the place of the digit of key, which is then that digit"`
	Mod       bool     `json:"mod,omitempty" doc:"Whether Cmd on macOS, and Ctrl elsewhere, is held with the key; never false once stored, where a binding without it is one without the modifier"`
	Ctrl      bool     `json:"ctrl,omitempty" doc:"Whether Ctrl is held with the key, on every platform; never false once stored, as mod"`
	Shift     string   `json:"shift,omitempty" enum:"held,any" doc:"Whether Shift is held with the key: held; any, for held or not, of a key that has a name, as Enter, alone; or, without it, not held. A binding of one other character, as + or ?, has none, as it is the character whichever a layout types it with, with Shift or without. The web app ignores a binding of one other character with shift, and one of a letter or a digit with any"`
	Platforms []string `json:"platforms,omitempty" nullable:"false" minItems:"1" maxItems:"4" uniqueItems:"true" enum:"mac,windows,chromeos,linux" doc:"The platforms that the binding is a key of, each once, which are stored in the order of the enum; without it, every platform"`
}

// checkCommandID says what is wrong with id as a command's ID, or returns
// "".
func checkCommandID(id string) string {
	switch {
	case len(id) > MaxCommandIDLength:
		return fmt.Sprintf("is longer than %d characters", MaxCommandIDLength)
	case !commandID.MatchString(id):
		return "is not the ID of a command, two or more words of a to z and _, each starting with a letter, joined by " +
			"dots, as canvas.tidy_board"
	}
	return ""
}

// checkKey says what is wrong with key as a binding's key, or returns "".
func checkKey(key string) string {
	if keyNames[key] {
		return ""
	}
	r, size := utf8.DecodeRuneInString(key)
	switch {
	case key == "" || size != len(key) || !utf8.ValidString(key):
		return "is neither one character nor the name of a key"
	case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
		return ""
	case unicode.IsLetter(r):
		return "is a letter other than a to z"
	case unicode.IsDigit(r):
		return "is a digit other than 0 to 9"
	case unicode.IsSpace(r) || unicode.In(r, unicode.Cc, unicode.Cf):
		return "is white space, or a control or format character"
	}
	return ""
}

// normalBinding checks b, the binding at the field at, and returns it in its
// canonical form, with its platforms in the order of Platforms, or what is
// wrong with it. A modifier that is false, as one that is left out, is no
// modifier, and is left out of what the binding is written as.
func normalBinding(at string, b ShortcutBinding) (ShortcutBinding, input.FieldErrors) {
	var problems input.FieldErrors
	if msg := checkKey(b.Key); msg != "" {
		problems = append(problems, input.FieldError{Field: at + ".key", Message: msg})
	}
	if b.Code != "" {
		digit, ok := strings.CutPrefix(b.Code, "Digit")
		switch {
		case !ok || len(digit) != 1 || digit[0] < '0' || digit[0] > '9':
			problems = append(problems, input.FieldError{Field: at + ".code", Message: "is not Digit0 to Digit9"})
		case digit != b.Key:
			problems = append(problems, input.FieldError{Field: at + ".code", Message: "is not the place of the " +
				"digit of key"})
		}
	}
	if b.Shift != "" && b.Shift != ShiftHeld && b.Shift != ShiftAny {
		problems = append(problems, input.FieldError{Field: at + ".shift", Message: "is neither held nor any"})
	}
	var platforms []string
	if b.Platforms != nil {
		if len(b.Platforms) == 0 {
			problems = append(problems, input.FieldError{Field: at + ".platforms", Message: "is empty"})
		}
		seen := map[string]bool{}
		for i, p := range b.Platforms {
			field := fmt.Sprintf("%s.platforms[%d]", at, i)
			switch {
			case !slices.Contains(Platforms, p):
				problems = append(problems, input.FieldError{Field: field, Message: "is not one of " +
					strings.Join(Platforms, ", ")})
			case seen[p]:
				problems = append(problems, input.FieldError{Field: field, Message: "is named twice"})
			}
			seen[p] = true
		}
		for _, p := range Platforms {
			if seen[p] {
				platforms = append(platforms, p)
			}
		}
	}
	if problems != nil {
		return ShortcutBinding{}, problems
	}
	return ShortcutBinding{Key: b.Key, Code: b.Code, Mod: b.Mod, Ctrl: b.Ctrl, Shift: b.Shift,
		Platforms: platforms}, nil
}

// normalShortcuts checks a change of an account's shortcuts, the keys of
// each command of set, which replace what the account has of it, and the
// IDs of the commands of reset, whose keys it no longer remaps, and returns
// set in its canonical form, never nil, with each command's list never nil,
// or what is wrong with them, each at its field, as shortcuts.canvas.tidy_board[1].key
// or reset_shortcuts[0], in the order of the commands' IDs. Two equal
// bindings of one command, as two that differ only in the order of their
// platforms, and a command in both, are refused. That the change leaves the
// account at most MaxShortcutCommands commands, UpdateSettings checks as it
// makes it.
func normalShortcuts(set Shortcuts, reset []string) (Shortcuts, input.FieldErrors) {
	var problems input.FieldErrors
	if len(set) > MaxShortcutCommands {
		problems = append(problems, input.FieldError{Field: "shortcuts", Message: fmt.Sprintf("names more than %d "+
			"commands", MaxShortcutCommands)})
	}
	out := make(Shortcuts, len(set))
	for _, id := range slices.Sorted(maps.Keys(set)) {
		at := "shortcuts." + id
		if msg := checkCommandID(id); msg != "" {
			problems = append(problems, input.FieldError{Field: at, Message: msg})
			continue
		}
		list := set[id]
		if len(list) > MaxBindings {
			problems = append(problems, input.FieldError{Field: at, Message: fmt.Sprintf("has more than %d bindings",
				MaxBindings)})
			continue
		}
		bindings := make([]ShortcutBinding, 0, len(list))
		seen := map[string]bool{}
		for i, b := range list {
			field := fmt.Sprintf("%s[%d]", at, i)
			n, errs := normalBinding(field, b)
			if errs != nil {
				problems = append(problems, errs...)
				continue
			}
			// The canonical form of each binding is one JSON text, so two
			// equal bindings are written alike.
			text, err := json.Marshal(n)
			if err != nil {
				panic("account: a binding is not JSON: " + err.Error())
			}
			if seen[string(text)] {
				problems = append(problems, input.FieldError{Field: field, Message: "is a binding that the command " +
					"has already"})
				continue
			}
			seen[string(text)] = true
			bindings = append(bindings, n)
		}
		out[id] = bindings
	}
	if len(reset) > MaxShortcutCommands {
		problems = append(problems, input.FieldError{Field: "reset_shortcuts", Message: fmt.Sprintf("names more "+
			"than %d commands", MaxShortcutCommands)})
	}
	for i, id := range reset {
		field := fmt.Sprintf("reset_shortcuts[%d]", i)
		if msg := checkCommandID(id); msg != "" {
			problems = append(problems, input.FieldError{Field: field, Message: msg})
		} else if _, ok := set[id]; ok {
			problems = append(problems, input.FieldError{Field: field, Message: "is a command that shortcuts sets " +
				"too"})
		}
	}
	if problems != nil {
		return nil, problems
	}
	return out, nil
}

// readShortcuts returns the shortcuts that an account's row holds, as the
// database holds them, never nil.
func readShortcuts(data []byte) (Shortcuts, error) {
	s := Shortcuts{}
	if err := json.Unmarshal(data, &s); err != nil {
		return nil, fmt.Errorf("account: read the shortcuts: %w", err)
	}
	if s == nil {
		s = Shortcuts{}
	}
	return s, nil
}
