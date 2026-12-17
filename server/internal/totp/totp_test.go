package totp

import (
	"net/url"
	"testing"
	"time"
)

// rfcSecret is the SHA-1 secret of RFC 6238's test vectors (Appendix B).
var rfcSecret = []byte("12345678901234567890")

// TestRFC6238Vectors checks the codes against RFC 6238's test vectors of
// SHA-1, which have 8 digits, and against their last 6, which are the codes
// of Code, as a truncation modulo 10^6 of the same value.
func TestRFC6238Vectors(t *testing.T) {
	t.Parallel()
	for _, v := range []struct {
		unix  int64
		eight string
	}{
		{59, "94287082"},
		{1111111109, "07081804"},
		{1111111111, "14050471"},
		{1234567890, "89005924"},
		{2000000000, "69279037"},
		{20000000000, "65353130"},
	} {
		step := Step(time.Unix(v.unix, 0))
		if got := hotp(rfcSecret, uint64(step), 8); got != v.eight {
			t.Errorf("hotp at %d = %s, want %s", v.unix, got, v.eight)
		}
		if got, want := Code(rfcSecret, step), v.eight[2:]; got != want {
			t.Errorf("Code at %d = %s, want %s", v.unix, got, want)
		}
	}
}

// TestRFC4226Vectors checks HOTP itself against RFC 4226's test vectors
// (Appendix D), of the counters 0 to 9.
func TestRFC4226Vectors(t *testing.T) {
	t.Parallel()
	want := []string{"755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871",
		"520489"}
	for counter, w := range want {
		if got := hotp(rfcSecret, uint64(counter), 6); got != w {
			t.Errorf("hotp(%d) = %s, want %s", counter, got, w)
		}
	}
}

// TestMatch checks that a code is accepted for its step and the steps either
// side of it, with spaces typed in it, and never for a step up to the last
// one accepted, nor out of the window, nor in another form.
func TestMatch(t *testing.T) {
	t.Parallel()
	secret := NewSecret()
	now := time.Unix(1_800_000_000, 0)
	step := Step(now)
	for _, d := range []int64{-1, 0, 1} {
		code := Code(secret, step+d)
		got, ok := Match(secret, code, now, 0, false)
		if !ok || got != step+d {
			t.Errorf("Match of step %+d = %d, %v; want %d, true", d, got, ok, step+d)
		}
		for _, sep := range []string{" ", "-"} {
			if _, ok := Match(secret, code[:3]+sep+code[3:], now, 0, false); !ok {
				t.Errorf("Match of step %+d with %q between its groups refused it", d, sep)
			}
		}
		if _, ok := Match(secret, code, now, step+d, true); ok {
			t.Errorf("Match of step %+d accepted it once it was the last step accepted", d)
		}
		if _, ok := Match(secret, code, now, step+d-1, true); !ok {
			t.Errorf("Match of step %+d refused it after the step before it was accepted", d)
		}
	}
	for _, d := range []int64{-3, -2, 2, 3} {
		if _, ok := Match(secret, Code(secret, step+d), now, 0, false); ok {
			t.Errorf("Match accepted the code of step %+d", d)
		}
	}
	code := Code(secret, step)
	for _, bad := range []string{"", code[:5], code + "0", "12345a", "١٢٣٤٥٦", "-12345"} {
		if _, ok := Match(secret, bad, now, 0, false); ok {
			t.Errorf("Match accepted %q", bad)
		}
	}
	if _, ok := Match(NewSecret(), code, now, 0, false); ok {
		// One chance in 3·10^5 for a random secret; a failure here is the
		// secret's source, not chance, run after run.
		t.Error("Match accepted a code of another secret")
	}
}

// TestURI checks the otpauth URI that a QR code gives an authenticator app.
func TestURI(t *testing.T) {
	t.Parallel()
	uri := URI("Storycreep", "jo+test@example.com", rfcSecret)
	u, err := url.Parse(uri)
	if err != nil {
		t.Fatal(err)
	}
	if u.Scheme != "otpauth" || u.Host != "totp" || u.Path != "/Storycreep:jo+test@example.com" {
		t.Errorf("URI = %s", uri)
	}
	q := u.Query()
	for k, want := range map[string]string{"secret": "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", "issuer": "Storycreep",
		"algorithm": "SHA1", "digits": "6", "period": "30"} {
		if q.Get(k) != want {
			t.Errorf("%s = %q, want %q, in %s", k, q.Get(k), want, uri)
		}
	}
	if spaced := URI("Story Creep", "a b", rfcSecret); spaced[:len("otpauth://totp/Story%20Creep:a%20b?")] !=
		"otpauth://totp/Story%20Creep:a%20b?" {
		t.Errorf("URI with spaces = %s", spaced)
	}
}
