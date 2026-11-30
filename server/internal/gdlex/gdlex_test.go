package gdlex

import (
	"slices"
	"testing"
)

func TestLex(t *testing.T) {
	src := "@tool\n" + // 1
		"var a := \"one # not a comment\" # a comment \"with a quote\n" + // 2
		"var b := 'it\\'s' + \"tab\\tnew\\nline\\u00e9\\U01F600\"\n" + // 3
		"var c := r\"raw \\\" and \\n\" + r'x'\n" + // 4
		"var d := &\"name\" + ^\"Node/Path\"\n" + // 5
		"var e := \"\"\"three\n" + // 6
		"quotes \" ' \"\"\" + '''single'''\n" + // 7
		"var f := 1.5e-3 + 0x1F + .5 + 1_000\n" + // 8
		"var g := a.b(\\\n" + // 9
		"\t2)\n" + // 10
		"var h := \"unpaired\n" + // 11
		"var i := héllo\n" // 12
	toks, unclosed := Lex(src)
	if unclosed != 0 {
		t.Errorf("unclosed = %d, want 0", unclosed)
	}
	var strs []Token
	var idents, numbers []string
	for _, tok := range toks {
		switch tok.Kind {
		case String:
			strs = append(strs, tok)
		case Ident:
			idents = append(idents, tok.Text)
		case Number:
			numbers = append(numbers, tok.Text)
		}
	}
	wantStrs := []Token{
		{String, "one # not a comment", 0, 2, 2, false},
		{String, "it's", 0, 3, 3, false},
		{String, "tab\tnew\nline\u00e9\U0001F600", 0, 3, 3, false},
		{String, `raw \" and \n`, 'r', 4, 4, false},
		{String, "x", 'r', 4, 4, false},
		{String, "name", '&', 5, 5, false},
		{String, "Node/Path", '^', 5, 5, false},
		{String, "three\nquotes \" ' ", 0, 6, 7, false},
		{String, "single", 0, 7, 7, false},
		{String, "unpaired", 0, 11, 11, false},
	}
	if !slices.Equal(strs, wantStrs) {
		t.Errorf("strings =\n%+v\nwant\n%+v", strs, wantStrs)
	}
	if want := []string{"1.5e-3", "0x1F", ".5", "1_000", "2"}; !slices.Equal(numbers, want) {
		t.Errorf("numbers = %v, want %v", numbers, want)
	}
	if !slices.Contains(idents, "héllo") || slices.Contains(idents, "comment") || slices.Contains(idents, "r") {
		t.Errorf("identifiers = %v", idents)
	}
	if last := toks[len(toks)-1]; !last.Is(Ident, "héllo") || last.Line != 12 {
		t.Errorf("the last token is %+v, want héllo on line 12", last)
	}
	// The 2 that the backslash on line 9 joins to that line is joined, and no
	// other token; a token ends on its own line, but a string that spans
	// lines.
	for _, tok := range toks {
		if want := tok.Is(Number, "2"); tok.Joined != want {
			t.Errorf("%+v: Joined = %v, want %v", tok, tok.Joined, want)
		}
		if tok.Kind != String && tok.End != tok.Line {
			t.Errorf("%+v ends on line %d, want its own, %d", tok, tok.End, tok.Line)
		}
	}

	if _, unclosed := Lex("var a := 1\nvar b := \"\"\"never\nclosed\n"); unclosed != 2 {
		t.Errorf("a string of three quotes that never closes: unclosed = %d, want 2", unclosed)
	}
}

// TestLexNodePaths checks that the path of get_node's shorthand, $"…" or
// %"…", is a NodePath, and a string after the operator % is not.
func TestLexNodePaths(t *testing.T) {
	src := "var a = $\"Panel/Label\"\n" +
		"var b = [%\"Status\", $ 'Spaced']\n" +
		"var c = \"%s\" % \"text\" + x % \"y\" + f() % \"z\"\n" +
		"%\"Unique\".show()\n" +
		"return %\"R\" if ok else %\"S\"\n"
	toks, _ := Lex(src)
	var got []string
	for _, tok := range toks {
		if tok.Kind == String {
			prefix := "_"
			if tok.Prefix != 0 {
				prefix = string(rune(tok.Prefix))
			}
			got = append(got, prefix+tok.Text)
		}
	}
	if want := []string{"^Panel/Label", "^Status", "^Spaced", "_%s", "_text", "_y", "_z", "^Unique", "^R", "^S"}; !slices.Equal(got, want) {
		t.Errorf("strings = %q, want %q (^ a NodePath, _ a string)", got, want)
	}
}

// TestLexCRLF checks that a file of CRLF line endings, as a checkout made
// without .gitattributes may have, lexes as one of LF line endings does.
func TestLexCRLF(t *testing.T) {
	toks, _ := Lex("var a := \"one \\\r\ntwo\" + \\\r\n\t\"three\"\r\nvar b := 1\r\n")
	var strs []Token
	for _, tok := range toks {
		if tok.Kind == String {
			strs = append(strs, tok)
		}
	}
	if want := []Token{{String, "one two", 0, 1, 2, false}, {String, "three", 0, 3, 3, true}}; !slices.Equal(strs, want) {
		t.Errorf("strings =\n%+v\nwant\n%+v", strs, want)
	}
	if last := toks[len(toks)-1]; !last.Is(Number, "1") || last.Line != 4 {
		t.Errorf("the last token is %+v, want 1 on line 4", last)
	}
}

func TestHasLetter(t *testing.T) {
	for s, want := range map[string]bool{"": false, "4.3": false, "%d.%d": true, "Příliš": true, "日本": true, "…": false} {
		if got := HasLetter(s); got != want {
			t.Errorf("HasLetter(%q) = %v, want %v", s, got, want)
		}
	}
}
