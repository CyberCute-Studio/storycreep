// Package csvfile writes CSV files that a spreadsheet opens as they are
// meant: in UTF-8 with a byte order mark, for Excel, records as RFC 4180 has
// them, each ended by CRLF, and text cells guarded, so that a spreadsheet
// evaluates none of them as a formula, however a client chose the text, as
// the text export's rows (PRD FR-TEXT-05 AC4) and the audit log's entries
// (FR-TEN-08) do.
package csvfile

import (
	"bytes"
	"strings"
)

// BOM is the byte order mark that starts a CSV, so that Excel reads it as
// UTF-8.
const BOM = "\uFEFF"

// WriteRecord writes the fields to b as a record of a CSV: separated by
// commas, each quoted where needsQuotes says, its quotes doubled, and ended by
// CRLF. It writes the record itself, as encoding/csv's Writer with UseCRLF
// writes each line feed in a field as CRLF, which would not round-trip.
func WriteRecord(b *bytes.Buffer, fields []string) {
	for i, f := range fields {
		if i > 0 {
			b.WriteByte(',')
		}
		if !needsQuotes(f) {
			b.WriteString(f)
			continue
		}
		b.WriteByte('"')
		b.WriteString(strings.ReplaceAll(f, `"`, `""`))
		b.WriteByte('"')
	}
	b.WriteString("\r\n")
}

// needsQuotes reports whether the field f is quoted: where RFC 4180 asks, and
// where it has white space at either end, which some readers trim unless it
// is quoted.
func needsQuotes(f string) bool {
	return strings.ContainsAny(f, "\",\r\n") || f != strings.TrimSpace(f)
}

// Guard returns the text of a cell of a CSV with a single quote written
// wherever a spreadsheet could start a cell at a formula, so that it shows
// the text and never evaluates it (FR-TEXT-05 AC4): at the cell's start, and
// after each semicolon, carriage return, and line feed within it. A
// spreadsheet whose list separator is a semicolon starts a cell at each of
// those, as it does not read the file's quoting, whose quotes start in the
// middle of what it takes for a cell. A file in a lossless format, as JSON,
// holds the original text.
func Guard(s string) string {
	var b strings.Builder
	from := 0
	for at := 0; at < len(s); at++ {
		if at > 0 && strings.IndexByte(";\r\n", s[at-1]) < 0 {
			continue
		}
		if startsFormula(s[at:], at == 0) {
			b.WriteString(s[from:at])
			b.WriteByte('\'')
			from = at
		}
	}
	if b.Len() == 0 {
		return s
	}
	b.WriteString(s[from:])
	return b.String()
}

// startsFormula reports whether a spreadsheet could read s, which is not
// empty, as a formula where a cell starts at it: if it starts, past any double
// quotes, which a reader takes for the cell's own, with =, +, -, @, or a tab,
// or, of the start of a text cell (first), with a carriage return or a line
// feed. Within a cell those two only end a line, and what follows them is
// checked in turn, so that a blank line between paragraphs gains no quote.
func startsFormula(s string, first bool) bool {
	if first && (s[0] == '\r' || s[0] == '\n') {
		return true
	}
	rest := strings.TrimLeft(s, `"`)
	return rest != "" && strings.IndexByte("=+-@\t", rest[0]) >= 0
}
