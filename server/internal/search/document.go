package search

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/input"
	"github.com/CyberCute-Studio/storycreep/server/internal/richtext"
)

// The lengths of a document's title and body, in characters, at most, as
// the database's checks of search_entry hold them too (migration 00029): a
// title is as long as a node's title may be, the longest of the titles, and
// a body as many characters as a node's text may hold (richtext.MaxChars),
// so that a document's vector stays below the megabyte that a tsvector holds
// at most, which a body of a hundred thousand distinct words of four bytes
// each would not pass. A body is cut there, so a node's text whose plain
// text is longer, as the line breaks, the indentation, and the bullets and
// numbers of its list items that richtext.Render writes make a text near the
// limit, is searched as far as that, and so is a component's body, its key,
// its description, and its values, which may be longer.
const (
	MaxTitleLength = 200
	MaxBodyLength  = richtext.MaxChars
)

// Source is what the document of an entity is made of, as its rows hold it
// (queries.NodeSearchSources and the other kinds'): a node's title and text,
// a connection's label, a variable's key and description, a component's
// name, key, description, and values of text, a comment's body, and a quest's
// name, key, and description, and its tasks' names and keys.
type Source struct {
	Kind Kind
	ID   ids.UUID
	// Title is a node's title, a variable's key, or a component's or a
	// quest's name, and "" for a connection and a comment, which have none.
	Title string
	// Doc is the rich text of a node's text, a connection's label, a
	// component's or a quest's description, or a comment's body, as it is
	// stored, or nil for a node that has none, a branch or a jumper, and for
	// a variable.
	Doc []byte
	// Key is a component's or a quest's key.
	Key string
	// Description is a variable's description.
	Description string
	// Values are a component's values of the definitions of text that are
	// not deleted themselves, of the types string, text, and enum, in the
	// order of the definitions' IDs, or as many of them as start within
	// their first MaxBodyLength characters, each cut there, as
	// queries.ComponentSearchSources reads them, which make the same
	// document, since a body holds them after the key and the description,
	// and is cut there too; or the names and the keys of a quest's tasks that
	// are not deleted themselves, each task's name and then its key, in the
	// order of the tasks' IDs.
	Values []string
}

// Document is what the index holds of an entity, which a search matches its
// query's words against, and marks them in: its title and its body.
type Document struct {
	Kind Kind
	ID   ids.UUID
	// Title is a node's title, a variable's key, a component's or a quest's
	// name, or "" for a connection and a comment.
	Title string
	// Body is the plain text of a node's text, a connection's label, or a
	// comment's body, a variable's description, or a component's or a
	// quest's key, the plain text of its description, and the component's
	// values, or the quest's tasks' names and keys, each on a line of its own,
	// but for those that are empty.
	Body string
}

// NewDocument returns the document of the entity that s is of. A text's
// plain text is the text export's (richtext.Render), but each value
// reference and each mention is a space, since only what its author wrote
// is searched, rather than a name that changes as its entity's does, and
// the usage queries find what a text shows or mentions. A control
// character, which a component's value of text may hold, is a space too,
// but a line feed or a tab, so that a document never holds the characters
// that a search's highlights are marked with (Search). A title or a body
// longer than MaxTitleLength or MaxBodyLength is cut there. It returns an
// error for a stored document that richtext.Parse refuses, which no command
// stores, and for a kind that has no document.
func NewDocument(s Source) (Document, error) {
	var parts []string
	switch s.Kind {
	case Node, Connection, Comment:
		text, err := plainText(s.Doc)
		if err != nil {
			return Document{}, fmt.Errorf("search: the text of the %s %s: %w", s.Kind, s.ID, err)
		}
		parts = []string{text}
	case Variable:
		parts = []string{s.Description}
	case Component, Quest:
		text, err := plainText(s.Doc)
		if err != nil {
			return Document{}, fmt.Errorf("search: the description of the %s %s: %w", s.Kind, s.ID, err)
		}
		parts = append([]string{s.Key, text}, s.Values...)
	default:
		return Document{}, fmt.Errorf("search: no document of the kind %q", s.Kind)
	}
	var lines []string
	for _, p := range parts {
		if p != "" {
			lines = append(lines, p)
		}
	}
	return Document{Kind: s.Kind, ID: s.ID, Title: clean(s.Title, MaxTitleLength),
		Body: clean(strings.Join(lines, "\n"), MaxBodyLength)}, nil
}

// plainText returns the plain text of the stored rich text doc, as
// NewDocument says, or "" for none.
func plainText(doc []byte) (string, error) {
	if doc == nil {
		return "", nil
	}
	d, err := richtext.Parse(doc)
	if err != nil {
		return "", err
	}
	return richtext.Render(d.Segments(blank{}), func(richtext.Segment) string { return " " }), nil
}

// blank names each mention a space, which richtext.Render writes where the
// mention is (plainText).
type blank struct{}

func (blank) Value(string, string) string { return " " }
func (blank) Component(string) string     { return " " }

// clean returns s with each control character but a line feed and a tab
// written as a space (input.IsControl), cut after max characters.
func clean(s string, max int) string {
	s = strings.Map(func(r rune) rune {
		if r != '\n' && r != '\t' && input.IsControl(r) {
			return ' '
		}
		return r
	}, s)
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	n := 0
	for i := range s {
		if n == max {
			return s[:i]
		}
		n++
	}
	return s
}
