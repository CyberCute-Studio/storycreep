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

// textCalls are the functions and methods whose arguments people read, a
// closed list: those that print to the editor's Output panel, the setters of
// the text properties, and those that add or name an item, a tab, a button,
// or a panel that shows its caption. Each has the positions, from 0, of the
// arguments that people read, of each of Godot's methods of its name, as a
// Control's set_text(text) and a TreeItem's set_text(column, text), or nil
// for every argument.
var textCalls = map[string][]int{
	"print": nil, "print_rich": nil, "printerr": nil, "push_error": nil, "push_warning": nil,
	"set_text": {0, 1}, "set_title": {0}, "set_tooltip_text": {0, 1}, "set_placeholder": {0},
	// PopupMenu's, OptionButton's, and ItemList's, whose add_icon_item takes
	// its icon first.
	"add_item": {0}, "add_check_item": {0}, "add_radio_check_item": {0}, "add_submenu_item": {0},
	"add_icon_item": {1}, "add_icon_check_item": {1}, "set_item_text": {1}, "set_item_tooltip": {1},
	"add_tab": {0}, "set_tab_title": {1},
	// An AcceptDialog's add_button(text, right, action), and a TreeItem's
	// add_button(column, button, id, disabled, tooltip_text).
	"add_button": {0, 4}, "add_cancel_button": {0},
	"add_control_to_bottom_panel": {1}, "add_tool_menu_item": {0},
}

// HardcodedText returns the text that the GDScript code of the catalog c
// writes for people to read without a message of its catalog (PRD
// FR-I18N-01), in the directories of its Sources but those of Skip and
// NoText: each string literal that has a letter outside its format
// placeholders, as %s, and is neither a StringName nor a NodePath, as
// $"Panel/Label", where it is
//
//   - in the value assigned, with = or +=, to a property named text or title,
//     or whose name ends in _text, but for a name that the file declares as a
//     variable, a constant, or a parameter of a function, and assigns without
//     a dot before it, up to the end of its statement: of its line, or of the
//     lines that brackets opened on it, a string of three quotes on it, or a
//     backslash at its end carry it on to, or up to a ; or, outside its own
//     brackets, a , or a closing bracket, as of a call whose one-line lambda
//     it is in;
//   - in an argument that people read of a call of a function or method of
//     textCalls, as push_warning("…") or label.set_text("…"),
//
// but for what a call of t inside them holds, its key and its arguments. The
// rule reads only these places, so text that the code builds elsewhere and
// shows later, as a variable assigned a literal and then shown, text that a
// function returns, and text given to a call that textCalls does not list, as
// a RichTextLabel's append_text, are for a review to catch.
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
	declared := declaredNames(toks)
	for i, tok := range toks {
		if tok.Kind != gdlex.Ident {
			continue
		}
		positions, isCall := textCalls[tok.Text]
		switch {
		case at(toks, i+1).Is(gdlex.Punct, "(") && isCall && !(i > 0 && toks[i-1].Is(gdlex.Ident, "func")):
			for n, arg := range arguments(toks, i+1) {
				if positions == nil || slices.Contains(positions, n) {
					read(arg[0], arg[1], "an argument of "+tok.Text)
				}
			}
		case (slices.Contains(textProperties, tok.Text) || strings.HasSuffix(tok.Text, "_text")) && assigns(toks, i+1) &&
			!(declared[tok.Text] && !(i > 0 && toks[i-1].Is(gdlex.Punct, "."))):
			start := i + 2
			if at(toks, i+1).Is(gdlex.Punct, "+") {
				start++
			}
			read(start, statementEnd(toks, start), "assigned to "+tok.Text)
		}
	}
	return problems
}

// declaredNames returns the names that toks declare as a variable or a
// constant, after var or const, or as a parameter of a function or a lambda,
// which an assignment without a dot before the name assigns, rather than a
// property of the object's.
func declaredNames(toks []gdlex.Token) map[string]bool {
	declared := map[string]bool{}
	for i, tok := range toks {
		switch {
		case (tok.Is(gdlex.Ident, "var") || tok.Is(gdlex.Ident, "const")) && at(toks, i+1).Kind == gdlex.Ident:
			declared[toks[i+1].Text] = true
		case tok.Is(gdlex.Ident, "func"):
			open := i + 1
			if at(toks, open).Kind == gdlex.Ident {
				open++
			}
			if !at(toks, open).Is(gdlex.Punct, "(") {
				continue
			}
			for _, param := range arguments(toks, open) {
				if param[0] < param[1] && toks[param[0]].Kind == gdlex.Ident {
					declared[toks[param[0]].Text] = true
				}
			}
		}
	}
	return declared
}

// arguments returns where each argument of the call, or each parameter of
// the declaration, whose opening bracket is at open is, as the indexes of its
// first token and of the one after its last: the brackets' contents between
// their commas, but for the commas of the brackets inside them.
func arguments(toks []gdlex.Token, open int) [][2]int {
	end := closing(toks, open)
	var args [][2]int
	from, depth := open+1, 0
	for i := open + 1; i < end; i++ {
		switch {
		case isOpen(toks[i]):
			depth++
		case isClose(toks[i]):
			depth--
		case depth == 0 && toks[i].Is(gdlex.Punct, ","):
			args = append(args, [2]int{from, i})
			from = i + 1
		}
	}
	if from < end {
		args = append(args, [2]int{from, end})
	}
	return args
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
// those that a backslash at its end joins to it, up to a ; and, outside the
// brackets that it opens, a , or a closing bracket, which end the brackets
// that it is in, as those of the call whose one-line lambda it is in.
func statementEnd(toks []gdlex.Token, start int) int {
	depth := 0
	line := at(toks, start).Line
	for i := start; i < len(toks); i++ {
		if depth == 0 && (toks[i].Line != line && !toks[i].Joined ||
			toks[i].Is(gdlex.Punct, ";") || toks[i].Is(gdlex.Punct, ",") || isClose(toks[i])) {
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
