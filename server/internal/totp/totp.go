// Package totp computes and checks the time-based one-time passwords of RFC
// 6238, which an authenticator app shows, for two-factor authentication (PRD
// FR-AUTH-06): codes of 6 digits, from HMAC-SHA-1 of the number of 30-second
// steps since the Unix epoch (RFC 4226's HOTP, with that number as its
// counter), with a secret of 20 bytes, which every authenticator app reads
// from the otpauth URI of a QR code, or from the secret's base32, typed in.
//
// A code is accepted for the step of the moment that it is checked, and for
// the step before and the step after it, so that a clock of the server's or
// the phone's that is up to 30 seconds off, or a code typed as its step
// ends, still signs in (RFC 6238 §5.2), and the caller keeps the last step
// whose code it accepted, which Match accepts no code of, or of any step
// before it, so that no code signs in twice (§5.2).
package totp

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1" //nolint:gosec // RFC 6238's default, which every authenticator app computes.
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"fmt"
	"net/url"
	"strings"
	"time"
)

// The parameters of the codes, which the otpauth URI names too, so that an
// app that reads them computes the same codes.
const (
	// SecretBytes is the length of a secret: 160 bits, the length of
	// HMAC-SHA-1's output, which RFC 4226 §4 recommends.
	SecretBytes = 20
	// Digits is how many digits a code has.
	Digits = 6
	// Period is how long each step lasts, and so each code.
	Period = 30 * time.Second
	// Skew is how many steps either side of the current one a code may be
	// of.
	Skew = 1
)

// NewSecret returns a new secret, from the operating system's
// cryptographically secure random source.
func NewSecret() []byte {
	b := make([]byte, SecretBytes)
	// crypto/rand.Read never fails; the program crashes if the operating
	// system's source does.
	_, _ = rand.Read(b)
	return b
}

// encoding is the base32 of the secret as an authenticator app takes it: RFC
// 4648's alphabet, in upper case, without padding.
var encoding = base32.StdEncoding.WithPadding(base32.NoPadding)

// EncodeSecret returns secret in base32, as a user types it into an app that
// cannot read a QR code.
func EncodeSecret(secret []byte) string {
	return encoding.EncodeToString(secret)
}

// URI returns the otpauth URI of secret, which a QR code gives an
// authenticator app (the Key Uri Format of Google Authenticator, which the
// other apps read too): an app lists it as issuer and account, as
// Storycreep and the account's email address, and computes its codes with
// the parameters of this package.
func URI(issuer, account string, secret []byte) string {
	q := url.Values{}
	q.Set("secret", EncodeSecret(secret))
	q.Set("issuer", issuer)
	q.Set("algorithm", "SHA1")
	q.Set("digits", fmt.Sprint(Digits))
	q.Set("period", fmt.Sprint(int(Period/time.Second)))
	// The label is the issuer and the account, joined by a colon, each
	// escaped as a path segment, whose spaces the apps read as %20, not as
	// the query's +.
	label := url.PathEscape(issuer) + ":" + url.PathEscape(account)
	return "otpauth://totp/" + label + "?" + strings.ReplaceAll(q.Encode(), "+", "%20")
}

// Step returns the step that t is in.
func Step(t time.Time) int64 {
	return t.Unix() / int64(Period/time.Second)
}

// Code returns the code of secret for step.
func Code(secret []byte, step int64) string {
	return hotp(secret, uint64(step), Digits)
}

// hotp returns the HOTP value of secret for counter, with digits digits
// (RFC 4226 §5.3): the dynamic truncation of HMAC-SHA-1 of the counter, in
// big-endian bytes, modulo 10 to the power of digits, padded with zeros.
func hotp(secret []byte, counter uint64, digits int) string {
	mac := hmac.New(sha1.New, secret)
	var msg [8]byte
	binary.BigEndian.PutUint64(msg[:], counter)
	mac.Write(msg[:])
	sum := mac.Sum(nil)
	offset := sum[len(sum)-1] & 0x0f
	value := binary.BigEndian.Uint32(sum[offset:offset+4]) & 0x7fffffff
	mod := uint32(1)
	for range digits {
		mod *= 10
	}
	return fmt.Sprintf("%0*d", digits, value%mod)
}

// Normalize returns code as Match compares it: without the spaces and
// hyphens that a user may type between its digits, as an app shows them in
// groups, and false if what is left is not Digits ASCII digits.
func Normalize(code string) (string, bool) {
	code = strings.Map(func(r rune) rune {
		if r == ' ' || r == '-' || r == '\t' || r == '\u00a0' {
			return -1
		}
		return r
	}, code)
	if len(code) != Digits {
		return "", false
	}
	for i := range len(code) {
		if code[i] < '0' || code[i] > '9' {
			return "", false
		}
	}
	return code, true
}

// Match returns the step, of the step of t and the Skew steps either side of
// it, whose code of secret is code, and true, or false if there is none. If
// hasLast is set, it accepts no step up to last, the last step whose code
// was accepted, so that a code, once accepted, is never accepted again. It
// compares each code in a time that does not depend on how much of it
// matches, and checks every step either way.
func Match(secret []byte, code string, t time.Time, last int64, hasLast bool) (int64, bool) {
	code, ok := Normalize(code)
	if !ok {
		return 0, false
	}
	now := Step(t)
	var found int64
	matched := false
	for step := now - Skew; step <= now+Skew; step++ {
		eq := subtle.ConstantTimeCompare([]byte(Code(secret, step)), []byte(code)) == 1
		if eq && (!hasLast || step > last) && !matched {
			found, matched = step, true
		}
	}
	return found, matched
}
