// Package gdlex splits GDScript source into tokens, well enough for the
// repository's tools to find calls and their literal arguments without a
// parser: catalog extraction finds the Godot addon's message keys with it,
// and the text that the addon writes without its catalog. It reads GDScript
// 4's string literals, of one line and of three quotes, raw and not, and
// StringName and NodePath literals, so that comment markers, quotes, and code
// inside them are not taken for code.
package gdlex

import (
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// The kinds of Token.
const (
	Ident  byte = 'i' // an identifier or keyword
	String byte = 's' // a string literal, a StringName, or a NodePath
	Number byte = 'n'
	Punct  byte = '(' // punctuation, one character per token
)

// Token is a token of GDScript source.
type Token struct {
	Kind byte
	// Text is the identifier, the punctuation, the number as written, or the
	// value of a string: its escapes replaced by the characters they stand
	// for, but in a raw string, whose backslashes are its own.
	Text string
	// Prefix is a string's prefix: '&' of a StringName, '^' of a NodePath,
	// as of the path of the shorthand $"…" or %"…" too, 'r' of a raw string,
	// or 0.
	Prefix byte
	Line   int // the line the token starts on, from 1
	// End is the line the token ends on: Line, but for a string of three
	// quotes that spans lines.
	End int
	// Joined reports whether the token is the first after a line
	// continuation, a backslash at the end of the line before, which joins
	// the token's line to that one, into one statement.
	Joined bool
}

// Is reports whether t is of kind and has the text text.
func (t Token) Is(kind byte, text string) bool {
	return t.Kind == kind && t.Text == text
}

// Lex splits src into tokens, without its comments. A string of one quote
// ends at the end of its line at the latest, so that a quote it cannot pair
// confuses at most that line. unclosed is the line of a string of three
// quotes that the source ends in, or 0.
func Lex(src string) (toks []Token, unclosed int) {
	line := 1
	joined := false
	// add appends the token tok, which starts on the current line and ends
	// lines further down.
	add := func(tok Token, lines int) {
		tok.Line, tok.End, tok.Joined = line, line+lines, joined
		joined = false
		toks = append(toks, tok)
	}
	for i := 0; i < len(src); {
		c := src[i]
		switch {
		case c == '\n':
			line++
			i++
		case c == ' ' || c == '\t' || c == '\r' || c == '\f':
			i++
		case c == '\\' && i+1 < len(src) && (src[i+1] == '\n' || src[i+1] == '\r'):
			// A line continuation.
			joined = true
			i++
		case c == '#':
			end := strings.IndexByte(src[i:], '\n')
			if end < 0 {
				end = len(src) - i
			}
			i += end
		case c == '"' || c == '\'' || strings.ContainsRune("&^r", rune(c)) && i+1 < len(src) &&
			(src[i+1] == '"' || src[i+1] == '\'') && (c != 'r' || i == 0 || !isIdentByte(src[i-1])):
			var prefix byte
			start := i
			if c != '"' && c != '\'' {
				prefix = c
				i++
			}
			text, end, ok := readString(src, i, prefix == 'r')
			lines := strings.Count(src[start:end], "\n")
			if prefix == 0 && nodePath(toks) {
				prefix = '^'
			}
			add(Token{Kind: String, Text: text, Prefix: prefix}, lines)
			if !ok && strings.HasPrefix(src[i:], `"""`) || !ok && strings.HasPrefix(src[i:], `'''`) {
				unclosed = line
			}
			line += lines
			i = end
		case c >= '0' && c <= '9' || c == '.' && i+1 < len(src) && src[i+1] >= '0' && src[i+1] <= '9':
			j := i + 1
			for j < len(src) && (isIdentByte(src[j]) || src[j] == '.' ||
				(src[j] == '+' || src[j] == '-') && (src[j-1] == 'e' || src[j-1] == 'E') && !strings.HasPrefix(src[i:], "0x")) {
				j++
			}
			add(Token{Kind: Number, Text: src[i:j]}, 0)
			i = j
		case isIdentByte(c):
			j := i
			for j < len(src) && isIdentByte(src[j]) {
				j++
			}
			add(Token{Kind: Ident, Text: src[i:j]}, 0)
			i = j
		default:
			_, size := utf8.DecodeRuneInString(src[i:])
			add(Token{Kind: Punct, Text: src[i : i+size]}, 0)
			i += size
		}
	}
	return toks, unclosed
}

// nodePath reports whether a string after the tokens toks is the path of a
// node in GDScript's shorthand of get_node, as $"Panel/Label" or %"Status":
// after a $, or after a % that is no operator, since no operand is before it,
// as at the start of a statement, after an operator or an opening bracket, or
// after a keyword that an expression follows.
func nodePath(toks []Token) bool {
	n := len(toks)
	if n == 0 || !toks[n-1].Is(Punct, "$") && !toks[n-1].Is(Punct, "%") {
		return false
	}
	if toks[n-1].Text == "$" || n == 1 {
		return true
	}
	before := toks[n-2]
	switch {
	case before.End < toks[n-1].Line && !toks[n-1].Joined:
		return true // the start of a statement
	case before.Kind == Punct:
		return !strings.Contains(")]}", before.Text)
	case before.Kind == Ident:
		return expressionKeywords[before.Text]
	}
	return false // a number or a string
}

// expressionKeywords are GDScript's keywords that an expression follows.
var expressionKeywords = map[string]bool{
	"and": true, "or": true, "not": true, "in": true, "if": true, "elif": true, "else": true,
	"while": true, "match": true, "when": true, "return": true, "await": true,
}

// readString reads the string literal at src[i], which starts with its
// quote, and returns its value, the index after it, and whether it closes.
func readString(src string, i int, raw bool) (text string, end int, ok bool) {
	quote := src[i : i+1]
	if strings.HasPrefix(src[i:], strings.Repeat(quote, 3)) {
		quote = strings.Repeat(quote, 3)
	}
	var b strings.Builder
	j := i + len(quote)
	for j < len(src) {
		switch {
		case strings.HasPrefix(src[j:], quote):
			return b.String(), j + len(quote), true
		case len(quote) == 1 && src[j] == '\n':
			return b.String(), j, false
		case src[j] == '\\' && j+1 < len(src):
			if raw {
				// A backslash is itself, but a quote after it does not end
				// the string.
				b.WriteString(src[j : j+2])
				j += 2
				continue
			}
			r, size := unescape(src[j:])
			b.WriteString(r)
			j += size
		default:
			b.WriteByte(src[j])
			j++
		}
	}
	return b.String(), j, false
}

// unescape returns what the escape sequence at the start of s, which starts
// with a backslash, stands for, and its length.
func unescape(s string) (string, int) {
	switch s[1] {
	case 'n':
		return "\n", 2
	case 't':
		return "\t", 2
	case 'r':
		return "\r", 2
	case 'a':
		return "\a", 2
	case 'b':
		return "\b", 2
	case 'f':
		return "\f", 2
	case 'v':
		return "\v", 2
	case '\n':
		return "", 2 // a line continuation
	case '\r':
		if len(s) > 2 && s[2] == '\n' {
			return "", 3 // a line continuation, of a file of CRLF line endings
		}
	case 'u', 'U':
		n := 4
		if s[1] == 'U' {
			n = 6
		}
		if len(s) >= 2+n {
			if v, err := strconv.ParseUint(s[2:2+n], 16, 32); err == nil {
				return string(rune(v)), 2 + n
			}
		}
		return s[1:2], 2
	}
	return s[1:2], 2
}

// isIdentByte reports whether c can be part of an identifier. Bytes of
// non-ASCII characters count, so that such identifiers stay whole.
func isIdentByte(c byte) bool {
	return c == '_' || c >= utf8.RuneSelf ||
		c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9'
}

// HasLetter reports whether s has a letter, in any script.
func HasLetter(s string) bool {
	return strings.IndexFunc(s, unicode.IsLetter) >= 0
}
