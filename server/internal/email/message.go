package email

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"mime"
	"mime/quotedprintable"
	"net/mail"
	"slices"
	"strings"
	"time"
)

// Message is an email to send.
type Message struct {
	// To is the recipient: their address, and their name, if any, which the
	// To header shows.
	To mail.Address
	// Subject is the subject, on one line.
	Subject string
	// Body is the text, in lines that end with "\n".
	Body string
}

// compose returns the message msg from from, sent at date, as SMTP's DATA
// command sends it: its header and its body, in lines that end with CRLF.
// The names and the subject in the header are encoded (RFC 2047) where they
// are not ASCII, and a line break in the subject is a space, so that no text,
// such as a display name that a user chose, can add a header, or read as
// anything but itself (encodeSubject). The body is quoted-printable text in
// UTF-8.
func compose(from *mail.Address, msg Message, date time.Time) ([]byte, error) {
	var b bytes.Buffer
	header := func(name, value string) {
		fmt.Fprintf(&b, "%s: %s\r\n", name, value)
	}
	header("From", from.String())
	header("To", msg.To.String())
	header("Subject", encodeSubject(oneLine(msg.Subject)))
	header("Date", date.Format(time.RFC1123Z))
	header("Message-ID", messageID(from.Address))
	header("MIME-Version", "1.0")
	header("Content-Type", "text/plain; charset=utf-8")
	header("Content-Transfer-Encoding", "quoted-printable")
	// The email is sent by the instance itself, not by a person, so an
	// out-of-office reply does not answer it (RFC 3834).
	header("Auto-Submitted", "auto-generated")
	b.WriteString("\r\n")
	w := quotedprintable.NewWriter(&b)
	if _, err := w.Write([]byte(strings.ReplaceAll(msg.Body, "\r\n", "\n"))); err != nil {
		return nil, err
	}
	if err := w.Close(); err != nil {
		return nil, err
	}
	return b.Bytes(), nil
}

// encodeSubject returns the value of the Subject header of s, a text of one
// line: s itself, if it is ASCII, and else its encoded words (RFC 2047),
// folded between them, a line each, so that no line is longer than the 998
// bytes that a server may take at most (RFC 5322), as that of a mention's
// email would be, which holds the names of a user and a project. ASCII text
// that holds what starts an encoded word is encoded too, as a mail client
// would decode a name such as "=?utf-8?q?=0D=0A?=", and show what the name's
// rules refuse (package input).
func encodeSubject(s string) string {
	encoded := mime.QEncoding.Encode("utf-8", s)
	if encoded == s && strings.Contains(s, "=?") {
		// Package mime encodes no text of ASCII alone. An encoded word of 45
		// bytes in base64 is 72 long, of the 75 that one may be.
		var words []string
		for b := range slices.Chunk([]byte(s), 45) {
			words = append(words, "=?utf-8?b?"+base64.StdEncoding.EncodeToString(b)+"?=")
		}
		encoded = strings.Join(words, " ")
	}
	return strings.ReplaceAll(encoded, "?= =?", "?=\r\n =?")
}

// oneLine returns s with every line break, and any other control character,
// replaced by a space.
func oneLine(s string) string {
	return strings.Map(func(r rune) rune {
		if r < ' ' || r == 0x7f {
			return ' '
		}
		return r
	}, s)
}

// messageID returns a new Message-ID, unique on the domain of the address
// that the email comes from (RFC 5322 §3.6.4).
func messageID(from string) string {
	domain := from[strings.LastIndexByte(from, '@')+1:]
	b := make([]byte, 16)
	// crypto/rand.Read never fails; the program crashes if the operating
	// system's source does.
	_, _ = rand.Read(b)
	return "<" + hex.EncodeToString(b) + "@" + domain + ">"
}
