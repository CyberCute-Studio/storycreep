package account

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base32"
	"errors"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/config"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/ratelimit"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
	"github.com/CyberCute-Studio/storycreep/server/internal/totp"
)

// keyOf returns the authenticator's secret of setup, decoded from the base32
// that a user types into an app.
func keyOf(t *testing.T, setup Setup) []byte {
	t.Helper()
	key, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(setup.Secret.Reveal())
	if err != nil || len(key) != totp.SecretBytes {
		t.Fatalf("the setup's secret %q is not %d bytes in base32: %v", setup.Secret.Reveal(), totp.SecretBytes, err)
	}
	return key
}

// enableAt sets up an authenticator for the account of the session cur, with
// a code of the time now, and returns its secret and what EnableTwoFactor
// returned.
func enableAt(t *testing.T, s *Service, cur Session, now time.Time) ([]byte, Enabled) {
	t.Helper()
	ctx := context.Background()
	setup, err := s.BeginTwoFactor(ctx, cur.UserID)
	if err != nil {
		t.Fatal(err)
	}
	key := keyOf(t, setup)
	enabled, err := s.EnableTwoFactor(ctx, cur, secret.New(testPassword), totp.Code(key, totp.Step(now)), now,
		testClient)
	if err != nil {
		t.Fatalf("EnableTwoFactor: %v", err)
	}
	return key, enabled
}

// challengeOf returns the second step of a sign-in that Login returned with
// err, and fails the test if it returned none.
func challengeOf(t *testing.T, err error) secret.Value {
	t.Helper()
	var c *ChallengeError
	if !errors.As(err, &c) {
		t.Fatalf("Login = %v, want a *ChallengeError", err)
	}
	if left := time.Until(c.ExpiresAt); left <= ChallengeLifetime-time.Minute || left > ChallengeLifetime {
		t.Errorf("the second step ends in %v, want %v", left, ChallengeLifetime)
	}
	return c.Challenge
}

// startChallenge signs in to the account of email with testPassword, which
// starts the sign-in's second step, and returns its secret.
func startChallenge(t *testing.T, s *Service, email string) secret.Value {
	t.Helper()
	_, err := s.Login(context.Background(), email, secret.New(testPassword), testClient)
	return challengeOf(t, err)
}

// auditCount counts the audit entries of action with result, of the account
// id, whose metadata holds meta.
func auditCount(t *testing.T, admin *pgx.Conn, action audit.Action, result audit.Result, id ids.UUID,
	meta string) int {
	t.Helper()
	return count(t, admin, `SELECT count(*) FROM audit_entry WHERE action = $1 AND result = $2 AND subject_id = $3
		AND metadata @> $4::jsonb`, string(action), string(result), id, meta)
}

// TestEnableTwoFactor checks that setting up an authenticator needs one of
// its codes, of the setup that is in progress and has not lasted an hour,
// and the account's password, each refusal of which the audit log records,
// and then makes the setup's secret the account's, gives it 10 recovery
// codes, revokes its other sessions, and gives the session that set it up a
// new secret; and that a second setup replaces the authenticator and the
// recovery codes.
//
// Verifies: FR-AUTH-06/AC1, FR-TEN-07/AC2
func TestEnableTwoFactor(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, admin := setup(t, config.SignupOpen)
	id := register(t, s, admin, "jo@example.com")
	cur, other := login(t, s, "jo@example.com"), login(t, s, "jo@example.com")
	if tf, err := s.TwoFactor(ctx, id); err != nil || tf.Enabled || tf.RecoveryCodesRemaining != 0 {
		t.Fatalf("TwoFactor before = %+v, %v; want it off", tf, err)
	}
	now := time.Now()
	if _, err := s.EnableTwoFactor(ctx, cur.Session, secret.New(testPassword), "123456", now,
		testClient); !errors.Is(err, ErrWrongCode) {
		t.Errorf("EnableTwoFactor without a setup = %v, want ErrWrongCode", err)
	}
	setup, err := s.BeginTwoFactor(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	key := keyOf(t, setup)
	if left := time.Until(setup.ExpiresAt); left <= SetupLifetime-time.Minute || left > SetupLifetime {
		t.Errorf("the setup ends in %v, want %v", left, SetupLifetime)
	}
	u, err := url.Parse(setup.URI.Reveal())
	if err != nil || u.Query().Get("secret") != setup.Secret.Reveal() || u.Query().Get("issuer") != Issuer ||
		!strings.HasSuffix(u.Path, ":jo@example.com") {
		t.Errorf("the setup's URI is %s, %v", setup.URI.Reveal(), err)
	}
	wrong := totp.Code(key, totp.Step(now)+5)
	if _, err := s.EnableTwoFactor(ctx, cur.Session, secret.New(testPassword), wrong, now,
		testClient); !errors.Is(err, ErrWrongCode) {
		t.Errorf("EnableTwoFactor with another step's code = %v, want ErrWrongCode", err)
	}
	right := totp.Code(key, totp.Step(now))
	if _, err := s.EnableTwoFactor(ctx, cur.Session, secret.New("not the password"), right, now,
		testClient); !errors.Is(err, ErrWrongPassword) {
		t.Errorf("EnableTwoFactor with a wrong password = %v, want ErrWrongPassword", err)
	}
	later := setup.ExpiresAt
	if _, err := s.EnableTwoFactor(ctx, cur.Session, secret.New(testPassword), totp.Code(key, totp.Step(later)),
		later, testClient); !errors.Is(err, ErrWrongCode) {
		t.Errorf("EnableTwoFactor an hour after the setup began = %v, want ErrWrongCode", err)
	}
	if tf, err := s.TwoFactor(ctx, id); err != nil || tf.Enabled {
		t.Fatalf("TwoFactor after the refusals = %+v, %v; want it off", tf, err)
	}
	if n := auditCount(t, admin, audit.ActionTwoFactorEnable, audit.ResultFailure, id,
		`{"reason":"wrong_code"}`); n != 3 {
		t.Errorf("%d refusals of a code recorded, want 3", n)
	}
	if n := auditCount(t, admin, audit.ActionTwoFactorEnable, audit.ResultFailure, id,
		`{"reason":"wrong_password"}`); n != 1 {
		t.Errorf("%d refusals of a password recorded, want 1", n)
	}

	enabled, err := s.EnableTwoFactor(ctx, cur.Session, secret.New(testPassword), right, now, testClient)
	if err != nil {
		t.Fatal(err)
	}
	if !enabled.TwoFactor.Enabled || enabled.TwoFactor.RecoveryCodesRemaining != RecoveryCodes ||
		len(enabled.RecoveryCodes) != RecoveryCodes {
		t.Errorf("EnableTwoFactor = %+v, with %d codes", enabled.TwoFactor, len(enabled.RecoveryCodes))
	}
	var held []byte
	if err := admin.QueryRow(ctx, `SELECT secret FROM two_factor WHERE user_id = $1 AND pending_secret IS NULL`,
		id).Scan(&held); err != nil || !bytes.Equal(held, key) {
		t.Errorf("the account's secret is %x, %v; want the setup's", held, err)
	}
	if _, err := s.Session(ctx, other.Secret); !errors.Is(err, ErrNoSession) {
		t.Errorf("the other session after the setup: %v, want ErrNoSession", err)
	}
	if _, err := s.Session(ctx, cur.Secret); !errors.Is(err, ErrNoSession) {
		t.Errorf("the setup's session's old secret: %v, want ErrNoSession", err)
	}
	if got, err := s.Session(ctx, enabled.Session.Secret); err != nil || got.ID != cur.ID {
		t.Errorf("the setup's session's new secret: %+v, %v", got, err)
	}
	if n := auditCount(t, admin, audit.ActionTwoFactorEnable, audit.ResultSuccess, id, `{"replaced":false}`); n != 1 {
		t.Errorf("%d setups recorded, want 1", n)
	}
	if n := count(t, admin, `SELECT count(*) FROM audit_entry WHERE action = $1 AND subject_id = $2
		AND metadata->>'reason' = 'two_factor_enabled'`, string(audit.ActionSessionRevoke), other.ID); n != 1 {
		t.Errorf("%d revocations of the other session recorded, want 1", n)
	}

	// A second setup replaces the authenticator and the recovery codes.
	next := now.Add(totp.Period)
	key2, again := enableAt(t, s, enabled.Session.Session, next)
	if bytes.Equal(key2, key) {
		t.Error("the second setup has the first's secret")
	}
	for _, old := range enabled.RecoveryCodes {
		normalized, _ := NormalizeRecoveryCode(old.Reveal())
		if n := count(t, admin, `SELECT count(*) FROM recovery_code WHERE code_hash = $1`,
			recoveryCodeHash(normalized)); n != 0 {
			t.Errorf("the first setup's recovery code %s is still the account's", old.Reveal())
		}
	}
	if len(again.RecoveryCodes) != RecoveryCodes || count(t, admin,
		`SELECT count(*) FROM recovery_code WHERE user_id = $1`, id) != RecoveryCodes {
		t.Error("the second setup did not give the account 10 recovery codes alone")
	}
	if n := auditCount(t, admin, audit.ActionTwoFactorEnable, audit.ResultSuccess, id, `{"replaced":true}`); n != 1 {
		t.Errorf("%d replacements recorded, want 1", n)
	}
}

// TestLoginTwoFactor checks that the password of an account with an
// authenticator starts no session, but the sign-in's second step, which a
// code of the authenticator completes, once: a wrong code, a code that was
// accepted already, and the code that set the authenticator up are refused,
// and recorded, as failed sign-ins of the address; 5 wrong codes, the step's
// 5 minutes, and a change of the password end it.
//
// Verifies: FR-AUTH-06/AC1, FR-AUTH-05/AC1
func TestLoginTwoFactor(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, admin := setup(t, config.SignupOpen)
	id := register(t, s, admin, "jo@example.com")
	now := time.Now()
	key, enabled := enableAt(t, s, login(t, s, "jo@example.com").Session, now)
	sessions := count(t, admin, `SELECT count(*) FROM session WHERE user_id = $1`, id)
	logins := `SELECT count(*) FROM audit_entry WHERE action = $1 AND subject_id = $2`
	before := count(t, admin, logins, string(audit.ActionLogin), id)

	challenge := startChallenge(t, s, "jo@example.com")
	if n := count(t, admin, `SELECT count(*) FROM session WHERE user_id = $1`, id); n != sessions {
		t.Errorf("the password started a session: %d, want %d", n, sessions)
	}
	if n := count(t, admin, logins, string(audit.ActionLogin), id); n != before {
		t.Errorf("the password's step recorded %d logins, want none", n-before)
	}
	if _, err := s.CompleteLogin(ctx, challenge, totp.Code(key, totp.Step(now)), now,
		testClient); !errors.Is(err, ErrInvalidCredentials) {
		t.Errorf("the setup's code signed in: %v, want ErrInvalidCredentials", err)
	}
	if _, err := s.CompleteLogin(ctx, challenge, "000000", now, testClient); !errors.Is(err, ErrInvalidCredentials) {
		t.Errorf("a wrong code: %v, want ErrInvalidCredentials", err)
	}
	if n := auditCount(t, admin, audit.ActionLogin, audit.ResultFailure, id, `{"reason":"invalid_code"}`); n != 2 {
		t.Errorf("%d wrong codes recorded, want 2", n)
	}
	at := now.Add(totp.Period)
	code := totp.Code(key, totp.Step(at))
	issued, err := s.CompleteLogin(ctx, challenge, code[:3]+" "+code[3:], at, testClient)
	if err != nil || issued.UserID != id {
		t.Fatalf("CompleteLogin = %+v, %v; want a session of the account", issued.Session, err)
	}
	if got, err := s.Session(ctx, issued.Secret); err != nil || got.ID != issued.ID {
		t.Errorf("the session that the code started: %+v, %v", got, err)
	}
	if n := auditCount(t, admin, audit.ActionLogin, audit.ResultSuccess, id, `{"two_factor":"totp"}`); n != 1 {
		t.Errorf("%d sign-ins with a code recorded, want 1", n)
	}
	if _, err := s.CompleteLogin(ctx, challenge, code, at, testClient); !errors.Is(err, ErrChallengeInvalid) {
		t.Errorf("the completed step again: %v, want ErrChallengeInvalid", err)
	}
	// The code signs in once.
	if _, err := s.CompleteLogin(ctx, startChallenge(t, s, "jo@example.com"), code, at,
		testClient); !errors.Is(err, ErrInvalidCredentials) {
		t.Errorf("a code that signed in already: %v, want ErrInvalidCredentials", err)
	}

	for _, bad := range []string{"", "not a secret", strings.Repeat("A", 43)} {
		if _, err := s.CompleteLogin(ctx, secret.New(bad), code, at, testClient); !errors.Is(err,
			ErrChallengeInvalid) {
			t.Errorf("CompleteLogin(%q) = %v, want ErrChallengeInvalid", bad, err)
		}
	}

	// 5 wrong codes end the step.
	ended := startChallenge(t, s, "jo@example.com")
	for i := range ChallengeFailures {
		if _, err := s.CompleteLogin(ctx, ended, "000000", at, testClient); !errors.Is(err, ErrInvalidCredentials) {
			t.Fatalf("wrong code %d: %v, want ErrInvalidCredentials", i+1, err)
		}
	}
	if _, err := s.CompleteLogin(ctx, ended, totp.Code(key, totp.Step(at)+1), at.Add(totp.Period),
		testClient); !errors.Is(err, ErrChallengeInvalid) {
		t.Errorf("a step after 5 wrong codes: %v, want ErrChallengeInvalid", err)
	}

	// A step that has lasted its 5 minutes.
	expired := startChallenge(t, s, "jo@example.com")
	exec(t, admin, `UPDATE login_challenge SET expires_at = now() - interval '1 second'`)
	if _, err := s.CompleteLogin(ctx, expired, totp.Code(key, totp.Step(at)+1), at.Add(totp.Period),
		testClient); !errors.Is(err, ErrChallengeExpired) {
		t.Errorf("an expired step: %v, want ErrChallengeExpired", err)
	}

	// A change of the password ends every step in progress.
	pending := startChallenge(t, s, "jo@example.com")
	if _, err := s.ChangePassword(ctx, enabled.Session.Session, secret.New(testPassword),
		secret.New("a brand new passphrase"), testClient); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CompleteLogin(ctx, pending, totp.Code(key, totp.Step(at)+1), at.Add(totp.Period),
		testClient); !errors.Is(err, ErrChallengeInvalid) {
		t.Errorf("a step that the old password started: %v, want ErrChallengeInvalid", err)
	}
}

// TestLoginTwoFactorLocks checks that the wrong codes of the second step
// count, with the password's steps, as the failed sign-ins of the account's
// address, so that the address is locked after 10 in a row, whichever step
// failed, and a right code is refused then too (FR-AUTH-05 AC1).
//
// Verifies: FR-AUTH-05/AC1, FR-AUTH-06/AC1
func TestLoginTwoFactorLocks(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, admin := setup(t, config.SignupOpen)
	register(t, s, admin, "jo@example.com")
	now := time.Now()
	key, _ := enableAt(t, s, login(t, s, "jo@example.com").Session, now)
	// The setup's own sign-in forgot the address's failures; each password's
	// step counts one, and each wrong code one more.
	for range 3 {
		challenge := startChallenge(t, s, "jo@example.com")
		for range 2 {
			if _, err := s.CompleteLogin(ctx, challenge, "000000", now, testClient); !errors.Is(err,
				ErrInvalidCredentials) {
				t.Fatalf("a wrong code: %v", err)
			}
		}
	}
	challenge := startChallenge(t, s, "jo@example.com")
	at := now.Add(totp.Period)
	var locked *ratelimit.LockedError
	if _, err := s.CompleteLogin(ctx, challenge, totp.Code(key, totp.Step(at)), at, testClient); !errors.As(err,
		&locked) {
		t.Errorf("the right code after 10 failures in a row: %v, want a *ratelimit.LockedError", err)
	}
}

// TestRecoveryCodes checks that recovery codes are held as their hashes, sign
// in once each, in any case and with or without their hyphens, and that new
// ones replace the old ones, with the account's password alone.
//
// Verifies: FR-AUTH-06/AC2, FR-TEN-07/AC2
func TestRecoveryCodes(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, admin := setup(t, config.SignupOpen)
	id := register(t, s, admin, "jo@example.com")
	now := time.Now()
	_, enabled := enableAt(t, s, login(t, s, "jo@example.com").Session, now)
	rows, err := admin.Query(ctx, `SELECT code_hash, recovery_code::text FROM recovery_code WHERE user_id = $1`, id)
	if err != nil {
		t.Fatal(err)
	}
	type row struct {
		hash []byte
		text string
	}
	held, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (row, error) {
		var x row
		return x, r.Scan(&x.hash, &x.text)
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(held) != RecoveryCodes {
		t.Fatalf("%d recovery codes held, want %d", len(held), RecoveryCodes)
	}
	for _, code := range enabled.RecoveryCodes {
		plain := strings.ReplaceAll(code.Reveal(), "-", "")
		if len(code.Reveal()) != 19 || len(plain) != 16 {
			t.Errorf("the recovery code %q is not four groups of four", code.Reveal())
		}
		sum := sha256.Sum256([]byte(plain))
		found := false
		for _, h := range held {
			found = found || bytes.Equal(h.hash, sum[:])
			if strings.Contains(h.text, plain) || strings.Contains(strings.ToLower(h.text), strings.ToLower(plain)) {
				t.Errorf("a recovery code's row holds the code: %s", h.text)
			}
		}
		if !found {
			t.Errorf("no hash of the recovery code %s is held", code.Reveal())
		}
	}

	first := enabled.RecoveryCodes[0].Reveal()
	typed := strings.ToLower(strings.ReplaceAll(first, "-", " "))
	issued, err := s.CompleteLogin(ctx, startChallenge(t, s, "jo@example.com"), typed, now, testClient)
	if err != nil || issued.UserID != id {
		t.Fatalf("a recovery code: %+v, %v; want a session", issued.Session, err)
	}
	if n := auditCount(t, admin, audit.ActionLogin, audit.ResultSuccess, id,
		`{"two_factor":"recovery_code","recovery_codes_remaining":9}`); n != 1 {
		t.Errorf("%d sign-ins with a recovery code recorded, want 1", n)
	}
	if tf, _ := s.TwoFactor(ctx, id); tf.RecoveryCodesRemaining != RecoveryCodes-1 {
		t.Errorf("%d recovery codes left, want %d", tf.RecoveryCodesRemaining, RecoveryCodes-1)
	}
	if _, err := s.CompleteLogin(ctx, startChallenge(t, s, "jo@example.com"), first, now,
		testClient); !errors.Is(err, ErrInvalidCredentials) {
		t.Errorf("a used recovery code: %v, want ErrInvalidCredentials", err)
	}

	if _, _, err := s.RegenerateRecoveryCodes(ctx, id, secret.New("not the password"),
		testClient); !errors.Is(err, ErrWrongPassword) {
		t.Errorf("RegenerateRecoveryCodes with a wrong password = %v, want ErrWrongPassword", err)
	}
	pending := startChallenge(t, s, "jo@example.com")
	codes, tf, err := s.RegenerateRecoveryCodes(ctx, id, secret.New(testPassword), testClient)
	if err != nil || len(codes) != RecoveryCodes || tf.RecoveryCodesRemaining != RecoveryCodes {
		t.Fatalf("RegenerateRecoveryCodes = %d codes, %+v, %v", len(codes), tf, err)
	}
	if _, err := s.CompleteLogin(ctx, pending, codes[1].Reveal(), now, testClient); !errors.Is(err,
		ErrChallengeInvalid) {
		t.Errorf("a step in progress as the recovery codes were replaced: %v, want ErrChallengeInvalid", err)
	}
	if _, err := s.CompleteLogin(ctx, startChallenge(t, s, "jo@example.com"), enabled.RecoveryCodes[1].Reveal(),
		now, testClient); !errors.Is(err, ErrInvalidCredentials) {
		t.Errorf("a replaced recovery code: %v, want ErrInvalidCredentials", err)
	}
	if _, err := s.CompleteLogin(ctx, startChallenge(t, s, "jo@example.com"), codes[0].Reveal(), now,
		testClient); err != nil {
		t.Errorf("a new recovery code: %v", err)
	}
	if n := auditCount(t, admin, audit.ActionRecoveryCodesRegenerate, audit.ResultSuccess, id, `{}`); n != 1 {
		t.Errorf("%d replacements of the recovery codes recorded, want 1", n)
	}
	if n := auditCount(t, admin, audit.ActionRecoveryCodesRegenerate, audit.ResultFailure, id, `{}`); n != 1 {
		t.Errorf("%d refused replacements recorded, want 1", n)
	}
}

// TestNormalizeRecoveryCode checks the forms of a recovery code that sign in
// as it: in any case, with spaces or hyphens or none, and I, L, and O read as
// Crockford's base32 reads them, and the forms that are none.
func TestNormalizeRecoveryCode(t *testing.T) {
	t.Parallel()
	for in, want := range map[string]string{
		"ABCD-EFGH-JKMN-PQRS": "ABCDEFGHJKMNPQRS",
		"abcd efgh jkmn pqrs": "ABCDEFGHJKMNPQRS",
		"abcdefghjkmnpqrs":    "ABCDEFGHJKMNPQRS",
		"o1lI-0000-0000-0000": "0111000000000000",
	} {
		if got, ok := NormalizeRecoveryCode(in); !ok || got != want {
			t.Errorf("NormalizeRecoveryCode(%q) = %q, %v; want %q", in, got, ok, want)
		}
	}
	for _, in := range []string{"", "ABCD-EFGH-JKMN", "ABCD-EFGH-JKMN-PQRS-T", "ABCD-EFGH-JKMN-PQRU",
		"123456", "ÁBCD-EFGH-JKMN-PQRS"} {
		if got, ok := NormalizeRecoveryCode(in); ok {
			t.Errorf("NormalizeRecoveryCode(%q) = %q, want none", in, got)
		}
	}
	codes, hashes := newRecoveryCodes()
	for i, c := range codes {
		normalized, ok := NormalizeRecoveryCode(c.Reveal())
		if !ok || !bytes.Equal(recoveryCodeHash(normalized), hashes[i]) {
			t.Errorf("the new code %q does not normalize to its hash", c.Reveal())
		}
	}
}

// TestDisableTwoFactor checks that turning two-factor authentication off
// needs the account's password, and then deletes the authenticator, the
// recovery codes, and the sign-ins' second steps, after which the password
// alone signs in, and that the audit log records both.
//
// Verifies: FR-TEN-07/AC2
func TestDisableTwoFactor(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, admin := setup(t, config.SignupOpen)
	id := register(t, s, admin, "jo@example.com")
	enableAt(t, s, login(t, s, "jo@example.com").Session, time.Now())
	pending := startChallenge(t, s, "jo@example.com")
	if err := s.DisableTwoFactor(ctx, id, secret.New("not the password"), testClient); !errors.Is(err,
		ErrWrongPassword) {
		t.Errorf("DisableTwoFactor with a wrong password = %v, want ErrWrongPassword", err)
	}
	if err := s.DisableTwoFactor(ctx, id, secret.New(testPassword), testClient); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"two_factor", "recovery_code", "login_challenge"} {
		if n := count(t, admin, `SELECT count(*) FROM `+table+` WHERE user_id = $1`, id); n != 0 {
			t.Errorf("%d rows of %s are left", n, table)
		}
	}
	if _, err := s.CompleteLogin(ctx, pending, "000000", time.Now(), testClient); !errors.Is(err,
		ErrChallengeInvalid) {
		t.Errorf("a step in progress: %v, want ErrChallengeInvalid", err)
	}
	login(t, s, "jo@example.com")
	if _, _, err := s.RegenerateRecoveryCodes(ctx, id, secret.New(testPassword), testClient); !errors.Is(err,
		ErrTwoFactorOff) {
		t.Errorf("RegenerateRecoveryCodes without it = %v, want ErrTwoFactorOff", err)
	}
	// Turning it off again changes and records nothing.
	if err := s.DisableTwoFactor(ctx, id, secret.New(testPassword), testClient); err != nil {
		t.Fatal(err)
	}
	if n := auditCount(t, admin, audit.ActionTwoFactorDisable, audit.ResultSuccess, id, `{}`); n != 1 {
		t.Errorf("%d removals recorded, want 1", n)
	}
	if n := auditCount(t, admin, audit.ActionTwoFactorDisable, audit.ResultFailure, id, `{}`); n != 1 {
		t.Errorf("%d refused removals recorded, want 1", n)
	}
}

// TestResetTwoFactor checks that an instance admin, and the operator, turn
// an account's two-factor authentication off without its password, which a
// user who is not an instance admin cannot, and that the audit log records
// the admin's as theirs, and the operator's without an actor.
//
// Verifies: FR-TEN-07/AC2
func TestResetTwoFactor(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, admin := setup(t, config.SignupOpen)
	jo := register(t, s, admin, "jo@example.com")
	mo := register(t, s, admin, "mo@example.com")
	exec(t, admin, `UPDATE "user" SET is_instance_admin = true WHERE id = $1`, mo)
	enableAt(t, s, login(t, s, "jo@example.com").Session, time.Now())
	if _, err := s.AdminResetTwoFactor(ctx, jo, jo, testClient); !errors.Is(err, ErrNotInstanceAdmin) {
		t.Errorf("a user who is not an instance admin: %v, want ErrNotInstanceAdmin", err)
	}
	u, err := s.AdminResetTwoFactor(ctx, mo, jo, testClient)
	if err != nil || u.TwoFactor {
		t.Fatalf("AdminResetTwoFactor = %+v, %v; want the account without it", u, err)
	}
	login(t, s, "jo@example.com")
	if n := count(t, admin, `SELECT count(*) FROM audit_entry WHERE action = $1 AND actor_user_id = $2
		AND subject_id = $3`, string(audit.ActionTwoFactorReset), mo, jo); n != 1 {
		t.Errorf("%d resets by the admin recorded, want 1", n)
	}

	enableAt(t, s, login(t, s, "jo@example.com").Session, time.Now())
	db := dbOf(t, s)
	got, had, err := ResetTwoFactor(ctx, db, "JO@example.com")
	if err != nil || got != jo || !had {
		t.Fatalf("ResetTwoFactor = %s, %v, %v", got, had, err)
	}
	if _, had, err := ResetTwoFactor(ctx, db, "jo@example.com"); err != nil || had {
		t.Errorf("ResetTwoFactor again = %v, %v; want nothing to do", had, err)
	}
	if _, _, err := ResetTwoFactor(ctx, db, "nobody@example.com"); !errors.Is(err, ErrNoAccount) {
		t.Errorf("ResetTwoFactor of no account = %v, want ErrNoAccount", err)
	}
	login(t, s, "jo@example.com")
	if n := count(t, admin, `SELECT count(*) FROM audit_entry WHERE action = $1 AND actor_user_id IS NULL
		AND subject_id = $2`, string(audit.ActionTwoFactorReset), jo); n != 1 {
		t.Errorf("%d resets by the operator recorded, want 1", n)
	}
}

// TestSuspensionAndDeletionEndSignIns checks that an instance admin's
// suspension of an account, and its deletion, by the admin or by its user,
// end the second steps of its sign-ins in progress, which no code completes
// then, even once the suspension is lifted.
func TestSuspensionAndDeletionEndSignIns(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, admin := setup(t, config.SignupOpen)
	jo := register(t, s, admin, "jo@example.com")
	mo := register(t, s, admin, "mo@example.com")
	bo := register(t, s, admin, "bo@example.com")
	exec(t, admin, `UPDATE "user" SET is_instance_admin = true WHERE id = $1`, mo)
	now := time.Now()
	key, _ := enableAt(t, s, login(t, s, "jo@example.com").Session, now)
	steps := func(id ids.UUID) int {
		return count(t, admin, `SELECT count(*) FROM login_challenge WHERE user_id = $1`, id)
	}

	pending := startChallenge(t, s, "jo@example.com")
	if _, err := s.AdminSuspend(ctx, mo, jo, testClient); err != nil {
		t.Fatal(err)
	}
	if n := steps(jo); n != 0 {
		t.Errorf("%d steps are left once the account is suspended, want none", n)
	}
	if _, err := s.AdminUnsuspend(ctx, mo, jo, testClient); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CompleteLogin(ctx, pending, totp.Code(key, totp.Step(now)+1), now, testClient); !errors.Is(err,
		ErrChallengeInvalid) {
		t.Errorf("a step in progress as the account was suspended: %v, want ErrChallengeInvalid", err)
	}

	issued, err := s.CompleteLogin(ctx, startChallenge(t, s, "jo@example.com"), totp.Code(key, totp.Step(now)+1), now,
		testClient)
	if err != nil {
		t.Fatal(err)
	}
	startChallenge(t, s, "jo@example.com")
	if _, err := s.RequestDeletion(ctx, issued.Session, secret.New(testPassword), testClient); err != nil {
		t.Fatal(err)
	}
	if n := steps(jo); n != 0 {
		t.Errorf("%d steps are left once the user deleted the account, want none", n)
	}

	enableAt(t, s, login(t, s, "bo@example.com").Session, now)
	startChallenge(t, s, "bo@example.com")
	if _, err := s.AdminDelete(ctx, mo, bo, testClient); err != nil {
		t.Fatal(err)
	}
	if n := steps(bo); n != 0 {
		t.Errorf("%d steps are left once an admin deleted the account, want none", n)
	}
}

// dbOf returns the database of the Service s.
func dbOf(t *testing.T, s *Service) DB {
	t.Helper()
	return s.db
}

// TestCleanUpTwoFactor checks that the cleanup deletes the sign-ins' second
// steps that have ended and ends the setups that have lasted an hour,
// keeping an authenticator that was set up, and nothing else.
func TestCleanUpTwoFactor(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	s, admin := setup(t, config.SignupOpen)
	jo := register(t, s, admin, "jo@example.com")
	mo := register(t, s, admin, "mo@example.com")
	enableAt(t, s, login(t, s, "jo@example.com").Session, time.Now())
	startChallenge(t, s, "jo@example.com")
	startChallenge(t, s, "jo@example.com")
	exec(t, admin, `UPDATE login_challenge SET expires_at = now() - interval '1 second'
		WHERE id = (SELECT id FROM login_challenge ORDER BY id LIMIT 1)`)
	if _, err := s.BeginTwoFactor(ctx, jo); err != nil {
		t.Fatal(err)
	}
	if _, err := s.BeginTwoFactor(ctx, mo); err != nil {
		t.Fatal(err)
	}
	exec(t, admin, `UPDATE two_factor SET pending_at = now() - interval '61 minutes'`)
	challenges, setups, err := cleanUpTwoFactor(ctx, dbOf(t, s))
	if err != nil || challenges != 1 || setups != 2 {
		t.Errorf("cleanUpTwoFactor = %d, %d, %v; want 1 step and 2 setups", challenges, setups, err)
	}
	if n := count(t, admin, `SELECT count(*) FROM login_challenge`); n != 1 {
		t.Errorf("%d steps left, want the one in progress", n)
	}
	if n := count(t, admin, `SELECT count(*) FROM two_factor WHERE user_id = $1 AND secret IS NOT NULL
		AND pending_secret IS NULL`, jo); n != 1 {
		t.Error("the cleanup did not keep jo's authenticator alone")
	}
	if n := count(t, admin, `SELECT count(*) FROM two_factor WHERE user_id = $1`, mo); n != 0 {
		t.Error("the cleanup kept mo's ended setup")
	}
}
