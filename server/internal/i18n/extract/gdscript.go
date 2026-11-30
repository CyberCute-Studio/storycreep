package extract

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/CyberCute-Studio/storycreep/server/internal/doccheck"
	"github.com/CyberCute-Studio/storycreep/server/internal/gdlex"
)

// readGD returns the keys of the calls of t in a GDScript file, and where
// each is.
func readGD(file string, src []byte) (uses []use, keys []string, problems []doccheck.Problem) {
	toks, unclosed := gdlex.Lex(string(src))
	if unclosed > 0 {
		problems = append(problems, doccheck.Problem{File: file, Line: unclosed,
			Msg: "cannot find the end of the multi-line string that starts here, so extraction cannot read the code after it"})
	}
	for i, tok := range toks {
		if !tok.Is(gdlex.Ident, "t") || !at(toks, i+1).Is(gdlex.Punct, "(") {
			continue
		}
		if i > 0 && toks[i-1].Is(gdlex.Ident, "func") {
			continue // a declaration of t, not a call
		}
		if key := at(toks, i+2); isKey(key) && (at(toks, i+3).Is(gdlex.Punct, ",") || at(toks, i+3).Is(gdlex.Punct, ")")) {
			uses = append(uses, use{file: file, line: key.Line})
			keys = append(keys, key.Text)
			continue
		}
		problems = append(problems, doccheck.Problem{File: file, Line: tok.Line,
			Msg: "t is called with a key that is not a string literal, which extraction cannot read"})
	}
	return uses, keys, problems
}

// at returns the token at i, or none past the end.
func at(toks []gdlex.Token, i int) gdlex.Token {
	if i < len(toks) {
		return toks[i]
	}
	return gdlex.Token{}
}

// isKey reports whether tok is a string literal that names a key: one that
// is neither a StringName nor a NodePath.
func isKey(tok gdlex.Token) bool {
	return tok.Kind == gdlex.String && (tok.Prefix == 0 || tok.Prefix == 'r')
}

// textProperties are the properties of Godot's controls whose value people
// read, beside those whose names end in _text, as tooltip_text,
// placeholder_text, and dialog_text.
var textProperties = []string{"text", "title"}

// textCalls are the functions and methods whose string arguments people
// read: those that print to the editor's Output panel, the setters of the
// text properties, and those that add or name an item, a tab, a button, or a
// panel that shows its caption.
var textCalls = []string{
	"print", "print_rich", "printerr", "push_error", "push_warning",
	"set_text", "set_title", "set_tooltip_text", "set_placeholder",
	"add_item", "add_check_item", "add_icon_item", "add_icon_check_item", "add_radio_check_item",
	"add_submenu_item", "set_item_text", "set_item_tooltip", "add_tab", "set_tab_title",
	"add_button", "add_cancel_button", "add_control_to_bottom_panel", "add_control_to_dock",
	"add_tool_menu_item",
}

// HardcodedText returns the text that the GDScript code of the catalog c
// writes for people to read without a message of its catalog (PRD
// FR-I18N-01), in the directories of its Sources but those of Skip and
// NoText: each string literal that has a letter outside its format
// placeholders, as %s, and is neither a StringName nor a NodePath, where it
// is
//
//   - in the value assigned, with = or +=, to a property named text or title,
//     or whose name ends in _text, but for a variable or constant that is
//     declared so, up to the end of its statement: of its line, or of the
//     lines that brackets opened on it, a string of three quotes on it, or a
//     backslash at its end carry it on to;
//   - in the arguments of a call of a function or method of textCalls, as
//     push_warning("…") or label.set_text("…"),
//
// but for what a call of t inside them holds, its key and its arguments. The
// rule reads only these places, so text that the code builds elsewhere and
// shows later, as a variable assigned a literal and then shown, is for a
// review to catch.
func HardcodedText(root string, c Catalog) ([]doccheck.Problem, error) {
	var problems []doccheck.Problem
	skip := slices.Concat(c.Skip, c.NoText)
	for _, dir := range c.Sources {
		err := filepath.WalkDir(filepath.Join(root, filepath.FromSlash(dir)), func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			rel, err := filepath.Rel(root, p)
			if err != nil {
				return err
			}
			rel = filepath.ToSlash(rel)
			if d.IsDir() {
				if rel != dir && (c.skipDir(d.Name()) || slices.Contains(skip, rel)) {
					return filepath.SkipDir
				}
				return nil
			}
			if !strings.HasSuffix(d.Name(), ".gd") {
				return nil
			}
			src, err := os.ReadFile(p)
			if err != nil {
				return err
			}
			problems = append(problems, hardcodedGD(rel, src)...)
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	return problems, nil
}

// hardcodedGD returns the text that a GDScript file writes for people to read
// without a message, as HardcodedText describes it.
func hardcodedGD(file string, src []byte) []doccheck.Problem {
	toks, _ := gdlex.Lex(string(src))
	var problems []doccheck.Problem
	report := func(tok gdlex.Token, where string) {
		problems = append(problems, doccheck.Problem{File: file, Line: tok.Line,
			Msg: fmt.Sprintf("the text %q is %s, so people read it in English alone; "+
				"show a message of the addon's catalog instead, with t(\"key\")", tok.Text, where)})
	}
	// read reports the literals among toks[from:to], but for those that a call
	// of t holds.
	read := func(from, to int, where string) {
		for i := from; i < to; i++ {
			if toks[i].Is(gdlex.Ident, "t") && at(toks, i+1).Is(gdlex.Punct, "(") {
				i = closing(toks, i+1)
				continue
			}
			if isKey(toks[i]) && gdlex.HasLetter(placeholderRE.ReplaceAllString(toks[i].Text, "")) {
				report(toks[i], where)
			}
		}
	}
	for i, tok := range toks {
		if tok.Kind != gdlex.Ident {
			continue
		}
		switch {
		case at(toks, i+1).Is(gdlex.Punct, "(") && slices.Contains(textCalls, tok.Text) &&
			!(i > 0 && toks[i-1].Is(gdlex.Ident, "func")):
			read(i+2, closing(toks, i+1), "an argument of "+tok.Text)
		case (slices.Contains(textProperties, tok.Text) || strings.HasSuffix(tok.Text, "_text")) && assigns(toks, i+1) &&
			!(i > 0 && (toks[i-1].Is(gdlex.Ident, "var") || toks[i-1].Is(gdlex.Ident, "const"))):
			start := i + 2
			if at(toks, i+1).Is(gdlex.Punct, "+") {
				start++
			}
			read(start, statementEnd(toks, start), "assigned to "+tok.Text)
		}
	}
	return problems
}

// placeholderRE are the placeholders of GDScript's format strings, as %s,
// %-5d, and %.2f, and %%, which are not text.
var placeholderRE = regexp.MustCompile(`%[-+ 0*]*[0-9*]*(?:\.[0-9*]+)?[scdoxXfv%]`)

// assigns reports whether toks[i:] starts with = or +=, but not ==.
func assigns(toks []gdlex.Token, i int) bool {
	if at(toks, i).Is(gdlex.Punct, "+") {
		i++
	}
	return at(toks, i).Is(gdlex.Punct, "=") && !at(toks, i+1).Is(gdlex.Punct, "=")
}

// closing returns the index of the bracket that closes the one at open, or
// the end of toks.
func closing(toks []gdlex.Token, open int) int {
	depth := 0
	for i := open; i < len(toks); i++ {
		switch {
		case isOpen(toks[i]):
			depth++
		case isClose(toks[i]):
			depth--
			if depth == 0 {
				return i
			}
		}
	}
	return len(toks)
}

// statementEnd returns the index after the last token of the statement that
// starts at start: the tokens of its line, of the lines that brackets opened
// on it span, of those that a string of three quotes on it spans, and of
// those that a backslash at its end joins to it.
func statementEnd(toks []gdlex.Token, start int) int {
	depth := 0
	line := at(toks, start).Line
	for i := start; i < len(toks); i++ {
		if depth == 0 && toks[i].Line != line && !toks[i].Joined {
			return i
		}
		switch {
		case isOpen(toks[i]):
			depth++
		case isClose(toks[i]):
			depth--
		}
		if depth == 0 {
			line = toks[i].End
		}
	}
	return len(toks)
}

func isOpen(t gdlex.Token) bool {
	return t.Is(gdlex.Punct, "(") || t.Is(gdlex.Punct, "[") || t.Is(gdlex.Punct, "{")
}

func isClose(t gdlex.Token) bool {
	return t.Is(gdlex.Punct, ")") || t.Is(gdlex.Punct, "]") || t.Is(gdlex.Punct, "}")
}
