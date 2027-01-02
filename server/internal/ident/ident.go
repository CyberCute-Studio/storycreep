// Package ident checks the identifiers of the expression language (PRD
// §5.8.1): the keys of a project's variables (FR-VAR-01 AC1), which its
// expressions name them by, and, as they are added, the other names that an
// expression reads. An identifier is an ASCII letter or an underscore, then
// ASCII letters, digits, and underscores, [A-Za-z_][A-Za-z0-9_]*, of at most
// MaxLength characters, compared case by case, and never a word of the
// language itself, as true or global, which the expression would read as
// that word rather than as the name.
package ident

import (
	"errors"
	"fmt"
	"slices"
)

// MaxLength is the most characters that an identifier may have.
const MaxLength = 64

// Reason says why an identifier is not valid.
type Reason string

const (
	// Format is an identifier that is not an ASCII letter or an underscore,
	// then ASCII letters, digits, and underscores, of at most MaxLength
	// characters.
	Format Reason = "format"
	// Reserved is an identifier that is a word of the expression language
	// (ReservedWords).
	Reserved Reason = "reserved"
)

// ErrTaken is the reason of a command's refusal of a key, an identifier, that
// another entity of its scope has, of those that are not in the project's
// trash (commands.RefusedError): a variable's among its scope's, a component
// type's, a component's, or a quest's among the project's, an attribute
// definition's among its type's, or a task's among its quest's. Each package
// of such an entity refuses with it, so that the API answers each with
// key_taken alike.
var ErrTaken = errors.New("ident: another entity of the scope has the key")

// Error is an identifier that is not valid.
type Error struct {
	Reason Reason
}

func (e *Error) Error() string {
	return "ident: the identifier " + e.Problem()
}

// Problem says what is wrong with the identifier, in English, for programs
// and logs, as the message of a field's problem.
func (e *Error) Problem() string {
	if e.Reason == Reserved {
		return "is a reserved word of the expression language, which no key may be"
	}
	return fmt.Sprintf("is not an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of "+
		"at most %d characters", MaxLength)
}

// reserved are the words of the expression language (§5.8.1), which no
// identifier may be. Identifiers are compared case by case, so True is not
// one of them.
var reserved = []string{"true", "false", "and", "or", "not", "global", "board", "null", "if", "else", "elseif"}

// ReservedWords returns the words of the expression language, which no
// identifier may be, in the order of §5.8.1, as a copy that the caller may
// change.
func ReservedWords() []string {
	return slices.Clone(reserved)
}

// IsReserved reports whether s is one of the words of the expression language
// (ReservedWords), compared case by case.
func IsReserved(s string) bool {
	return slices.Contains(reserved, s)
}

// IsStart reports whether the byte c may start an identifier: an ASCII letter
// or an underscore.
func IsStart(c byte) bool {
	return 'A' <= c && c <= 'Z' || 'a' <= c && c <= 'z' || c == '_'
}

// IsPart reports whether the byte c may be a character of an identifier after
// its first: an ASCII letter, digit, or underscore.
func IsPart(c byte) bool {
	return IsStart(c) || '0' <= c && c <= '9'
}

// Check returns nil if s is an identifier, and otherwise an *Error that says
// why it is not: Format for one that is not of the form, and Reserved for a
// word of the language.
func Check(s string) error {
	if len(s) == 0 || len(s) > MaxLength {
		return &Error{Reason: Format}
	}
	for i := range len(s) {
		if i == 0 && !IsStart(s[i]) || !IsPart(s[i]) {
			return &Error{Reason: Format}
		}
	}
	if IsReserved(s) {
		return &Error{Reason: Reserved}
	}
	return nil
}
