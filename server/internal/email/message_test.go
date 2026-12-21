package email

import (
	"bytes"
	"mime"
	"net/mail"
	"strings"
	"testing"
	"time"
)

// TestComposeLines checks that every line of a composed email ends in CRLF,
// as SMTP's DATA needs, and is at most 78 characters long, as RFC 5322
// recommends, so that a long link is wrapped with quoted-printable's soft
// line breaks rather than by a server that would break it.
func TestComposeLines(t *testing.T) {
	from := &mail.Address{Name: "Storycreep", Address: "noreply@example.com"}
	msg := Message{To: mail.Address{Name: "Jo", Address: "jo@example.com"}, Subject: "Hello",
		Body: "First line\r\nhttps://storycreep.example.com/app/verify-email#token=" + strings.Repeat("A", 120) + "\n"}
	data, err := compose(from, msg, time.Date(2026, 10, 16, 12, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.HasSuffix(data, []byte("\r\n")) {
		t.Errorf("the email does not end with CRLF: %q", data)
	}
	for i, line := range strings.SplitAfter(string(data), "\n") {
		if line == "" {
			continue
		}
		if !strings.HasSuffix(line, "\r\n") {
			t.Errorf("line %d does not end with CRLF: %q", i+1, line)
		}
		if len(line) > 80 {
			t.Errorf("line %d is %d bytes long: %q", i+1, len(line), line)
		}
	}
	if !strings.Contains(string(data), "Date: Fri, 16 Oct 2026 12:00:00 +0000\r\n") {
		t.Errorf("the email has no Date header of the time it was composed: %q", data)
	}
}

// TestComposeLongSubject checks that a subject outside ASCII is folded, so
// that its lines stay as short as an encoded word is, however long the names
// that it holds, as those of a mention's email, which a user and a project
// may have 100 characters of each, where one line of them would be longer
// than the 998 bytes that a server takes at most (RFC 5322), and that it
// reads as it was written, without a header that a line break in it could
// add.
func TestComposeLongSubject(t *testing.T) {
	from := &mail.Address{Address: "noreply@example.com"}
	subject := strings.Repeat("\u706f", 100) + "\nBcc: jo@example.com ?= =? " + strings.Repeat("\u53f0", 100)
	data, err := compose(from, Message{To: mail.Address{Address: "jo@example.com"}, Subject: subject, Body: "Hello\n"},
		time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	// "Subject: " and an encoded word of 75 characters.
	for i, line := range strings.Split(string(data), "\r\n") {
		if len(line) > len("Subject: ")+75 {
			t.Errorf("line %d is %d bytes long: %q", i+1, len(line), line)
		}
	}
	read, err := mail.ReadMessage(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	got, err := new(mime.WordDecoder).DecodeHeader(read.Header.Get("Subject"))
	if want := strings.ReplaceAll(subject, "\n", " "); err != nil || got != want {
		t.Errorf("the subject reads %q, %v; want %q", got, err, want)
	}
	if bcc := read.Header.Get("Bcc"); bcc != "" {
		t.Errorf("the subject added the header Bcc: %q", bcc)
	}
}

// TestComposeSubjectReadsAsWritten checks that a subject of ASCII that holds
// an encoded word (RFC 2047), as the name of a user or a project may, reads
// as it was written, rather than as what the word encodes, such as a control
// character that no name may hold, and that one that holds none is sent as
// it is.
func TestComposeSubjectReadsAsWritten(t *testing.T) {
	from := &mail.Address{Address: "noreply@example.com"}
	for _, tc := range []struct{ subject, sent string }{
		{subject: "Hana mentioned you in Lighthouse", sent: "Hana mentioned you in Lighthouse"},
		{subject: "=?utf-8?q?=E2=80=AEevil=0D=0Atext?= mentioned you in " + strings.Repeat("Lighthouse ", 9)},
		{subject: "Hana mentioned you in =?utf-8?b?RXZpbA==?= =?utf-8?b?RXZpbA==?="},
	} {
		data, err := compose(from, Message{To: mail.Address{Address: "jo@example.com"}, Subject: tc.subject,
			Body: "Hello\n"}, time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC))
		if err != nil {
			t.Fatal(err)
		}
		read, err := mail.ReadMessage(bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		sent := read.Header.Get("Subject")
		if tc.sent != "" && sent != tc.sent {
			t.Errorf("the subject %q is sent as %q", tc.subject, sent)
		}
		if got, err := new(mime.WordDecoder).DecodeHeader(sent); err != nil || got != tc.subject {
			t.Errorf("the subject %q reads %q, %v", tc.subject, got, err)
		}
		for i, line := range strings.Split(string(data), "\r\n") {
			if len(line) > len("Subject: ")+75 {
				t.Errorf("line %d is %d bytes long: %q", i+1, len(line), line)
			}
		}
	}
}
