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
		{String, "one # not a comment", 0, 2},
		{String, "it's", 0, 3},
		{String, "tab\tnew\nline\u00e9\U0001F600", 0, 3},
		{String, `raw \" and \n`, 'r', 4},
		{String, "x", 'r', 4},
		{String, "name", '&', 5},
		{String, "Node/Path", '^', 5},
		{String, "three\nquotes \" ' ", 0, 6},
		{String, "single", 0, 7},
		{String, "unpaired", 0, 11},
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

	if _, unclosed := Lex("var a := 1\nvar b := \"\"\"never\nclosed\n"); unclosed != 2 {
		t.Errorf("a string of three quotes that never closes: unclosed = %d, want 2", unclosed)
	}
}

func TestHasLetter(t *testing.T) {
	for s, want := range map[string]bool{"": false, "4.3": false, "%d.%d": true, "Příliš": true, "日本": true, "…": false} {
		if got := HasLetter(s); got != want {
			t.Errorf("HasLetter(%q) = %v, want %v", s, got, want)
		}
	}
}
