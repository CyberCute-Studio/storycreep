package account

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/audit"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/notification"
	"github.com/CyberCute-Studio/storycreep/server/internal/ratelimit"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
	"github.com/CyberCute-Studio/storycreep/server/internal/totp"
)

// Two-factor authentication (PRD FR-AUTH-06, plan note N136). An account may
// add a second factor to its password: an authenticator app, which shows a
// code of 6 digits every 30 seconds (package totp), and recovery codes, each
// of which signs in once in place of the app's code, for a user who lost
// their phone.
//
// Setting up an authenticator takes two steps. BeginTwoFactor gives the
// account a new secret, which it shows once, as text and as the otpauth URI
// that a QR code gives an app, and keeps as the account's setup in progress
// for SetupLifetime; EnableTwoFactor then takes one of the app's codes,
// which proves that the app holds the secret (AC1), and the account's
// password, so that whoever holds a session alone, as one left signed in,
// cannot lock its user out with an app of their own. It makes the secret the
// account's, replacing the authenticator that the account had, if any, gives
// the account RecoveryCodes new recovery codes, in place of those that it
// had, which it shows once, revokes the account's other sessions, which
// signed in without the second factor, and gives the session that set it up
// a new secret, as changing the password does.
//
// The database holds the authenticator's secret as it is, as the server
// computes its codes, and no answer, log, or export holds it (FR-GDPR-01
// AC3); it holds each recovery code as its SHA-256 hash, and marks one used
// once it has signed in, which it then never does again (AC2). A recovery
// code has 80 random bits, in 16 characters of Crockford's base32 in four
// groups, so that its unsalted hash is as safe as a password's argon2id
// would be, and a sign-in that checks one costs no more than a hash.
//
// Signing in with an account that has an authenticator takes two steps
// (Login, CompleteLogin): the password, which, once it matches, starts no
// session, but a second step, which lasts ChallengeLifetime, whose secret
// the client holds, as of a session's, and which one code completes, of the
// authenticator, or a recovery code. A code is accepted once: the server
// keeps the last time step whose code it accepted, and accepts no code of
// that step or before it. Each wrong code counts as a failed sign-in of the
// account's address, as a wrong password does, and the password's step
// counts as one until the code's step succeeds, so that the address is
// locked after 10 failures in a row whichever step fails (FR-AUTH-05), and
// ChallengeFailures wrong codes end the step, so that the user signs in
// again with the password. A change of the password, or of the two-factor
// authentication, and the account's suspension or deletion, end every step
// in progress.
//
// The user turns two-factor authentication off with the account's password
// (DisableTwoFactor), and replaces the recovery codes so (RegenerateRecovery
// Codes). One who lost both the app and the codes asks an instance admin,
// who turns it off for them (AdminResetTwoFactor), or the operator, with
// storycreep reset-2fa (ResetTwoFactor).

// The lifetimes and limits of two-factor authentication.
const (
	// SetupLifetime is how long a setup in progress takes a code.
	SetupLifetime = time.Hour
	// ChallengeLifetime is how long the second step of a sign-in takes a
	// code.
	ChallengeLifetime = 5 * time.Minute
	// ChallengeFailures is how many wrong codes end the second step of a
	// sign-in.
	ChallengeFailures = 5
	// RecoveryCodes is how many recovery codes an account is given at once.
	RecoveryCodes = 10
	// Issuer is the name that an authenticator app lists the account's
	// codes under, with the account's email address.
	Issuer = "Storycreep"
)

// The reasons that an audit entry of a failed sign-in or setup records, as
// its metadata's reason.
const (
	// failedCode is the second step of a sign-in given a code that is
	// neither one of the account's authenticator's nor one of its recovery
	// codes.
	failedCode = "invalid_code"
	// failedWrongPassword is a setup whose password is not the account's,
	// and failedWrongCode one whose code is not the new authenticator's.
	failedWrongPassword = "wrong_password"
	failedWrongCode     = "wrong_code"
)

// revokedByTwoFactor is the reason of a session that setting up an
// authenticator revoked.
const revokedByTwoFactor = "two_factor_enabled"

// How a sign-in's second step was completed, as its audit entry's
// metadata's two_factor records it.
const (
	byTOTP         = "totp"
	byRecoveryCode = "recovery_code"
)

var (
	// ErrWrongCode is returned by EnableTwoFactor for a code that is not one
	// of the authenticator's of the setup in progress, or when the account
	// has no setup in progress, or the one that it had has ended.
	ErrWrongCode = errors.New("account: the code is not one of the new authenticator's")
	// ErrTwoFactorOff is returned by RegenerateRecoveryCodes for an account
	// without two-factor authentication.
	ErrTwoFactorOff = errors.New("account: the account does not have two-factor authentication")
	// ErrChallengeInvalid is returned by CompleteLogin for a secret that is
	// not the second step's of a sign-in in progress: mistyped, completed
	// already, or ended, as by too many wrong codes, or a change of the
	// account's password or authenticator, or the account's suspension or
	// deletion.
	ErrChallengeInvalid = errors.New("account: no sign-in in progress has that secret")
	// ErrChallengeExpired is returned by CompleteLogin once the second step
	// of the sign-in has lasted ChallengeLifetime.
	ErrChallengeExpired = errors.New("account: the sign-in's second step has ended")
)

// ChallengeError is returned by Login once the password of an account with
// two-factor authentication has matched: the sign-in's second step, whose
// secret only the client then holds, which CompleteLogin completes with a
// code, until ExpiresAt.
type ChallengeError struct {
	Challenge secret.Value
	ExpiresAt time.Time
}

func (e *ChallengeError) Error() string {
	return "account: the account has two-factor authentication, and the sign-in needs one of its codes"
}

// TwoFactor is what an account's two-factor authentication shows of itself,
// and never its secret or a code.
type TwoFactor struct {
	// Enabled is whether the account has an authenticator, which signing
	// in needs a code of.
	Enabled bool
	// EnabledAt is when its authenticator was set up, zero without one.
	EnabledAt time.Time
	// RecoveryCodesRemaining is how many of its recovery codes are left.
	RecoveryCodesRemaining int
}

// Setup is an authenticator's setup in progress, which a code of it
// completes until ExpiresAt (EnableTwoFactor).
type Setup struct {
	// Secret is the authenticator's secret, in base32, which a user types
	// into an app that cannot read a QR code, and URI the otpauth URI of
	// it, which a QR code gives an app.
	Secret, URI secret.Value
	ExpiresAt   time.Time
}

// Enabled is what EnableTwoFactor returns: the session that set up the
// authenticator, with a new secret, the new recovery codes, which only the
// user then holds, and what the account's two-factor authentication is now.
type Enabled struct {
	Session       Issued
	RecoveryCodes []secret.Value
	TwoFactor     TwoFactor
}

// TwoFactor returns what the account userID's two-factor authentication
// shows of itself.
func (s *Service) TwoFactor(ctx context.Context, userID ids.UUID) (TwoFactor, error) {
	var tf TwoFactor
	err := s.db.InTx(ctx, database.Scope{UserID: userID}, func(tx pgx.Tx) error {
		var err error
		tf, err = twoFactorIn(ctx, queries.New(tx), userID)
		return err
	})
	return tf, err
}

// twoFactorIn is TwoFactor in q's transaction.
func twoFactorIn(ctx context.Context, q *queries.Queries, userID ids.UUID) (TwoFactor, error) {
	row, err := q.TwoFactorOf(ctx, nullUUID(userID))
	if err != nil {
		return TwoFactor{}, fmt.Errorf("account: read the two-factor authentication: %w", err)
	}
	return TwoFactor{Enabled: row.EnabledAt.Valid, EnabledAt: timeOf(row.EnabledAt),
		RecoveryCodesRemaining: int(row.RecoveryCodesRemaining)}, nil
}

// BeginTwoFactor gives the active account userID a new authenticator's
// secret, as its setup in progress, in place of one that it had, which
// EnableTwoFactor completes, and returns it. The account keeps the
// authenticator that it has, if any, until then. It returns ErrNoSession if
// the account is no longer active.
func (s *Service) BeginTwoFactor(ctx context.Context, userID ids.UUID) (Setup, error) {
	key := totp.NewSecret()
	var setup Setup
	err := s.db.InTx(ctx, database.Scope{UserID: userID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		profile, err := q.AccountProfile(ctx, nullUUID(userID))
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return ErrNoSession
		case err != nil:
			return fmt.Errorf("account: read the account: %w", err)
		}
		began, err := q.BeginTwoFactorSetup(ctx, queries.BeginTwoFactorSetupParams{UserID: nullUUID(userID),
			PendingSecret: key})
		if err != nil {
			return fmt.Errorf("account: begin the setup: %w", err)
		}
		setup = Setup{Secret: secret.New(totp.EncodeSecret(key)),
			URI: secret.New(totp.URI(Issuer, profile.Email, key)), ExpiresAt: began.Time.Add(SetupLifetime)}
		return nil
	})
	return setup, err
}

// EnableTwoFactor completes the setup in progress of the account of the
// session current, which client asks for, with password, the account's, and
// code, of the new authenticator, at now (FR-AUTH-06 AC1): in one
// transaction, it makes the setup's secret the account's, in place of the one
// that it had, gives it RecoveryCodes new recovery codes, in place of the ones
// that it had, ends the second steps of its sign-ins in progress, revokes its
// other sessions, gives current a new secret, and records all of that in the
// audit log. It returns ErrWrongPassword if password is not the account's,
// and ErrWrongCode if code is not the authenticator's, or the account has no
// setup in progress, or the setup has lasted SetupLifetime, each of which it
// records in the audit log, and ErrNoSession if current has ended, and
// changes nothing then.
func (s *Service) EnableTwoFactor(ctx context.Context, current Session, password secret.Value, code string,
	now time.Time, client Client) (Enabled, error) {
	var out Enabled
	codes, hashes := newRecoveryCodes()
	refused := func() error {
		return s.recordTwoFactorFailure(ctx, current.UserID, audit.ActionTwoFactorEnable, failedWrongPassword,
			ErrWrongPassword, client)
	}
	err := s.withPassword(ctx, current.UserID, password, refused, func(ctx context.Context, tx pgx.Tx) error {
		q := queries.New(tx)
		row, err := q.LockTwoFactor(ctx, nullUUID(current.UserID))
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return ErrWrongCode
		case err != nil:
			return fmt.Errorf("account: read the setup: %w", err)
		case row.PendingSecret == nil || now.Sub(row.PendingAt.Time) >= SetupLifetime:
			return ErrWrongCode
		}
		step, ok := totp.Match(row.PendingSecret, code, now, 0, false)
		if !ok {
			return ErrWrongCode
		}
		if _, err := q.CompleteTwoFactorSetup(ctx, queries.CompleteTwoFactorSetupParams{UserID: nullUUID(current.UserID),
			LastStep: pgtype.Int8{Int64: step, Valid: true}}); err != nil {
			return fmt.Errorf("account: complete the setup: %w", err)
		}
		if err := replaceRecoveryCodes(ctx, q, current.UserID, hashes); err != nil {
			return err
		}
		if err := q.DeleteLoginChallenges(ctx, nullUUID(current.UserID)); err != nil {
			return fmt.Errorf("account: end the sign-ins in progress: %w", err)
		}
		if _, err := s.revokeOthers(ctx, tx, current, revokedByTwoFactor, client); err != nil {
			return err
		}
		if out.Session, err = s.rotate(ctx, tx, current); err != nil {
			return err
		}
		if out.TwoFactor, err = twoFactorIn(ctx, q, current.UserID); err != nil {
			return err
		}
		// The centre shows the notifications of the workspaces that require
		// two-factor authentication now.
		if err := notification.UserChanged(ctx, tx, current.UserID); err != nil {
			return err
		}
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionTwoFactorEnable, ActorUserID: current.UserID,
			SubjectID: current.UserID, Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent,
			Metadata: map[string]any{"replaced": row.Secret != nil}})
	})
	if errors.Is(err, ErrWrongCode) {
		return Enabled{}, s.recordTwoFactorFailure(ctx, current.UserID, audit.ActionTwoFactorEnable,
			failedWrongCode, ErrWrongCode, client)
	}
	if err != nil {
		return Enabled{}, err
	}
	out.RecoveryCodes = codes
	return out, nil
}

// RegenerateRecoveryCodes gives the account userID, which client asks for
// with password, the account's, RecoveryCodes new recovery codes, in place of
// the ones that it had, used ones too, ends the second steps of its sign-ins
// in progress, records that in the audit log, and returns the codes, which
// only the user then holds, and what the account's two-factor
// authentication is now. It returns ErrWrongPassword if password
// is not the account's, which it records in the audit log, ErrTwoFactorOff if
// the account has no authenticator, and ErrNoSession if the account is no
// longer active, and changes nothing then.
func (s *Service) RegenerateRecoveryCodes(ctx context.Context, userID ids.UUID, password secret.Value,
	client Client) ([]secret.Value, TwoFactor, error) {
	codes, hashes := newRecoveryCodes()
	var tf TwoFactor
	refused := func() error {
		return s.recordTwoFactorFailure(ctx, userID, audit.ActionRecoveryCodesRegenerate, "", ErrWrongPassword,
			client)
	}
	err := s.withPassword(ctx, userID, password, refused, func(ctx context.Context, tx pgx.Tx) error {
		q := queries.New(tx)
		row, err := q.LockTwoFactor(ctx, nullUUID(userID))
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return ErrTwoFactorOff
		case err != nil:
			return fmt.Errorf("account: read the two-factor authentication: %w", err)
		case row.Secret == nil:
			return ErrTwoFactorOff
		}
		if err := replaceRecoveryCodes(ctx, q, userID, hashes); err != nil {
			return err
		}
		// A sign-in in progress ends, as with every change of the account's
		// two-factor authentication.
		if err := q.DeleteLoginChallenges(ctx, nullUUID(userID)); err != nil {
			return fmt.Errorf("account: end the sign-ins in progress: %w", err)
		}
		if tf, err = twoFactorIn(ctx, q, userID); err != nil {
			return err
		}
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionRecoveryCodesRegenerate, ActorUserID: userID,
			SubjectID: userID, Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent})
	})
	if err != nil {
		return nil, TwoFactor{}, err
	}
	return codes, tf, nil
}

// DisableTwoFactor turns the two-factor authentication of the account userID
// off, which client asks for with password, the account's: in one
// transaction, it deletes the account's authenticator, its setup in
// progress, and its recovery codes, ends the second steps of its sign-ins in
// progress, and records that in the audit log, if the account had an
// authenticator. It returns ErrWrongPassword if password is not the
// account's, which it records in the audit log, and ErrNoSession if the
// account is no longer active, and changes nothing then.
func (s *Service) DisableTwoFactor(ctx context.Context, userID ids.UUID, password secret.Value,
	client Client) error {
	refused := func() error {
		return s.recordTwoFactorFailure(ctx, userID, audit.ActionTwoFactorDisable, "", ErrWrongPassword, client)
	}
	return s.withPassword(ctx, userID, password, refused, func(ctx context.Context, tx pgx.Tx) error {
		had, err := deleteTwoFactor(ctx, tx, userID)
		if err != nil || !had {
			return err
		}
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionTwoFactorDisable, ActorUserID: userID,
			SubjectID: userID, Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent})
	})
}

// AdminResetTwoFactor turns the two-factor authentication of the account
// userID off, which the instance admin adminID asks for, from client, for a
// user who lost both their authenticator and their recovery codes, as
// DisableTwoFactor does, without the account's password, records that in
// the audit log, and returns the account. An account without an authenticator
// is left as it is, which records nothing. It returns ErrNotInstanceAdmin
// unless adminID is an instance admin, and ErrNoAccount if the account does
// not exist, is a tombstone or an imported identity's, or its deletion's
// grace period has passed, and changes nothing then. An admin may turn off
// their own, as they could with their password.
func (s *Service) AdminResetTwoFactor(ctx context.Context, adminID, userID ids.UUID, client Client) (AdminUser,
	error) {
	return s.adminChange(ctx, adminID, userID, func(ctx context.Context, tx pgx.Tx, _ queries.LockAdminUserRow) error {
		had, err := deleteTwoFactor(ctx, tx, userID)
		if err != nil || !had {
			return err
		}
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionTwoFactorReset, ActorUserID: adminID,
			SubjectID: userID, Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent})
	})
}

// ResetTwoFactor turns the two-factor authentication of the account that
// the email address belongs to off, for storycreep reset-2fa (FR-ADMIN-06),
// as AdminResetTwoFactor does, without an actor, whatever the account's
// status, so that the operator mends a suspended account too, and returns
// the account's ID, and whether it had two-factor authentication, which the
// audit log records only if it had. It returns ErrNoAccount if the address
// belongs to no account.
func ResetTwoFactor(ctx context.Context, db DB, email string) (ids.UUID, bool, error) {
	var id ids.UUID
	had := false
	err := db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
		row, err := lookup(ctx, tx, email)
		if err != nil {
			return err
		}
		id = row.ID.Bytes
		q := queries.New(tx)
		if err := q.LockUser(ctx, row.ID); err != nil {
			return fmt.Errorf("account: lock the account: %w", err)
		}
		if had, err = deleteTwoFactor(ctx, tx, id); err != nil || !had {
			return err
		}
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionTwoFactorReset, SubjectID: id,
			Result: audit.ResultSuccess})
	})
	if err != nil {
		return ids.UUID{}, false, err
	}
	return id, had, nil
}

// deleteTwoFactor deletes the account userID's authenticator, its setup in
// progress, and its recovery codes, and ends the second steps of its sign-ins
// in progress, in tx, and reports whether it had an authenticator, in which
// case it tells the user's sessions that their notifications changed, as
// the centre hides those of the workspaces that require two-factor
// authentication then.
func deleteTwoFactor(ctx context.Context, tx pgx.Tx, userID ids.UUID) (bool, error) {
	q := queries.New(tx)
	had, err := q.DeleteTwoFactor(ctx, nullUUID(userID))
	if err != nil {
		return false, fmt.Errorf("account: delete the two-factor authentication: %w", err)
	}
	if err := q.DeleteLoginChallenges(ctx, nullUUID(userID)); err != nil {
		return false, fmt.Errorf("account: end the sign-ins in progress: %w", err)
	}
	if had {
		if err := notification.UserChanged(ctx, tx, userID); err != nil {
			return false, err
		}
	}
	return had, nil
}

// withPassword runs change in a transaction of the account userID, once
// password has matched the account's password, while the transaction holds
// the account's row locked with the hash that password matched, so that a
// change of the password that commits meanwhile, which updates the row,
// waits, or makes change wait, as starting a session does. If the hash
// changes between the check and the lock, it checks password again, against
// the hash that the account holds then, at most passwordAttempts times in
// all, as ChangePassword does. It returns refused() if password is not the
// account's, and ErrNoSession if the account is no longer active.
func (s *Service) withPassword(ctx context.Context, userID ids.UUID, password secret.Value, refused func() error,
	change func(ctx context.Context, tx pgx.Tx) error) error {
	for attempt := 1; ; attempt++ {
		hash, err := s.matchPassword(ctx, userID, password)
		if errors.Is(err, ErrWrongPassword) {
			return refused()
		}
		if err != nil {
			return err
		}
		err = s.db.InTx(ctx, database.Scope{UserID: userID}, func(tx pgx.Tx) error {
			held, err := queries.New(tx).LockPasswordHash(ctx, nullUUID(userID))
			switch {
			case errors.Is(err, pgx.ErrNoRows):
				return ErrNoSession
			case err != nil:
				return fmt.Errorf("account: lock the account: %w", err)
			case !held.Valid || held.String != hash:
				return errCredentialsChanged
			}
			return change(ctx, tx)
		})
		switch {
		case !errors.Is(err, errCredentialsChanged):
			return err
		case attempt == passwordAttempts:
			return refused()
		}
	}
}

// matchPassword returns the hash of the active account userID's password, if
// password matches it, and else ErrWrongPassword, having checked password
// against a hash all the same, or ErrNoSession if the account is no longer
// active.
func (s *Service) matchPassword(ctx context.Context, userID ids.UUID, password secret.Value) (string, error) {
	var held pgtype.Text
	err := s.db.InTx(ctx, database.Scope{UserID: userID}, func(tx pgx.Tx) error {
		var err error
		held, err = queries.New(tx).UserPasswordHash(ctx, nullUUID(userID))
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNoSession
		}
		return err
	})
	if err != nil {
		if errors.Is(err, ErrNoSession) {
			return "", err
		}
		return "", fmt.Errorf("account: read the password's hash: %w", err)
	}
	hash := s.decoy
	if held.Valid {
		hash = held.String
	}
	match, _, err := s.hasher.Verify(ctx, hash, password)
	switch {
	case err != nil:
		return "", err
	case !match || !held.Valid:
		return "", ErrWrongPassword
	}
	return held.String, nil
}

// recordTwoFactorFailure records, in a transaction of its own, a failed
// attempt of the user userID to change their account's two-factor
// authentication with action, for reason, if it is not "", and returns
// refusal, or the error that recording it failed with.
func (s *Service) recordTwoFactorFailure(ctx context.Context, userID ids.UUID, action audit.Action, reason string,
	refusal error, client Client) error {
	entry := audit.Entry{Action: action, ActorUserID: userID, SubjectID: userID, Result: audit.ResultFailure,
		IP: client.IP, UserAgent: client.UserAgent}
	if reason != "" {
		entry.Metadata = map[string]any{"reason": reason}
	}
	if err := s.db.InTx(ctx, database.Scope{UserID: userID}, func(tx pgx.Tx) error {
		return audit.Record(ctx, tx, entry)
	}); err != nil {
		return err
	}
	return refusal
}

// insertChallenge adds the second step of a sign-in of the account id, in
// tx, and returns it.
func insertChallenge(ctx context.Context, tx pgx.Tx, id ids.UUID) (*ChallengeError, error) {
	value, hash := NewSecret()
	expires, err := queries.New(tx).InsertLoginChallenge(ctx, queries.InsertLoginChallengeParams{ID: nullUUID(ids.New()),
		UserID: nullUUID(id), TokenHash: hash, Lifetime: database.Interval(ChallengeLifetime)})
	if err != nil {
		return nil, fmt.Errorf("account: add the sign-in's second step: %w", err)
	}
	return &ChallengeError{Challenge: value, ExpiresAt: expires.Time}, nil
}

// CompleteLogin completes the second step of a sign-in, whose secret is
// challenge, with code, a code of the account's authenticator, or one of its
// recovery codes, at now, which client signs in with: it starts a session of
// the account, with client, ends the step, forgets the failed sign-ins of the
// account's address (FR-AUTH-05 AC3), and records the login, in one
// transaction (FR-AUTH-06).
//
// A code that is neither counts as a failed sign-in of the account's
// address, which it records in the audit log, and ChallengeFailures of them
// end the step, and it returns ErrInvalidCredentials. A sign-in with an
// address that is locked returns the *ratelimit.LockedError, without checking
// the code, as Login does. It returns ErrChallengeInvalid for a secret of no
// step in progress, and ErrChallengeExpired for one that has ended.
func (s *Service) CompleteLogin(ctx context.Context, challenge secret.Value, code string, now time.Time,
	client Client) (Issued, error) {
	hash, ok := SecretHash(challenge)
	if !ok {
		return Issued{}, ErrChallengeInvalid
	}
	var found queries.LoginChallengeRow
	err := s.db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
		var err error
		found, err = queries.New(tx).LoginChallenge(ctx, hash)
		return err
	})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return Issued{}, ErrChallengeInvalid
	case err != nil:
		return Issued{}, fmt.Errorf("account: read the sign-in's second step: %w", err)
	case found.Expired:
		return Issued{}, ErrChallengeExpired
	}
	userID := ids.UUID(found.UserID.Bytes)
	counted, err := s.limits.BeginLogin(ctx, CanonicalEmail(found.Email))
	var locked *ratelimit.LockedError
	if errors.As(err, &locked) {
		if err := s.recordFailedLogin(ctx, found.Email, userID, failedLocked, client); err != nil {
			return Issued{}, err
		}
		return Issued{}, locked
	}
	if err != nil {
		return Issued{}, err
	}
	var issued Issued
	wrong := false
	err = s.db.InTx(ctx, database.Scope{UserID: userID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		// The account must still be active, which its suspension and its
		// deletion end, and the change of its password or its authenticator
		// deletes the step. The account's row and its authenticator's are
		// locked before the step's, in the order of every change that ends
		// the steps (DeleteLoginChallenges), which locks them first, so that
		// the two wait for each other rather than deadlock.
		if _, err := q.LockPasswordHash(ctx, found.UserID); errors.Is(err, pgx.ErrNoRows) {
			return ErrChallengeInvalid
		} else if err != nil {
			return fmt.Errorf("account: lock the account: %w", err)
		}
		tf, err := q.LockTwoFactor(ctx, found.UserID)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return ErrChallengeInvalid
		case err != nil:
			return fmt.Errorf("account: read the two-factor authentication: %w", err)
		case tf.Secret == nil:
			return ErrChallengeInvalid
		}
		step, err := q.LockLoginChallenge(ctx, found.ID)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			// Completed or ended since it was read.
			return ErrChallengeInvalid
		case err != nil:
			return fmt.Errorf("account: read the sign-in's second step: %w", err)
		case step.Expired:
			return ErrChallengeExpired
		}
		method, err := checkCode(ctx, q, userID, tf, code, now)
		if err != nil {
			return err
		}
		if method == "" {
			wrong = true
			if step.Failures+1 >= ChallengeFailures {
				err = q.DeleteLoginChallenge(ctx, found.ID)
			} else {
				err = q.FailLoginChallenge(ctx, found.ID)
			}
			if err != nil {
				return fmt.Errorf("account: count the wrong code: %w", err)
			}
			return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionLogin, SubjectID: userID,
				Result: audit.ResultFailure, IP: client.IP, UserAgent: client.UserAgent,
				Metadata: map[string]any{"reason": failedCode}})
		}
		if err := q.DeleteLoginChallenge(ctx, found.ID); err != nil {
			return fmt.Errorf("account: end the sign-in's second step: %w", err)
		}
		if issued, err = s.insertSession(ctx, tx, userID, client); err != nil {
			return err
		}
		if err := counted.Succeeded(ctx, tx); err != nil {
			return err
		}
		metadata := map[string]any{"session_id": issued.ID.String(), "two_factor": method}
		if method == byRecoveryCode {
			left, err := twoFactorIn(ctx, q, userID)
			if err != nil {
				return err
			}
			metadata["recovery_codes_remaining"] = left.RecoveryCodesRemaining
		}
		return audit.Record(ctx, tx, audit.Entry{Action: audit.ActionLogin, ActorUserID: userID, SubjectID: userID,
			Result: audit.ResultSuccess, IP: client.IP, UserAgent: client.UserAgent, Metadata: metadata})
	})
	switch {
	case err != nil:
		return Issued{}, err
	case wrong:
		return Issued{}, ErrInvalidCredentials
	}
	return issued, nil
}

// checkCode checks code, at now, against the account userID's authenticator,
// tf, whose row q's transaction holds locked, and its recovery codes: it
// accepts a code of the authenticator once, recording its step, and a
// recovery code once, marking it used. It returns how the code was accepted,
// byTOTP or byRecoveryCode, or "" if it was not.
func checkCode(ctx context.Context, q *queries.Queries, userID ids.UUID, tf queries.LockTwoFactorRow, code string,
	now time.Time) (string, error) {
	if _, ok := totp.Normalize(code); ok {
		step, ok := totp.Match(tf.Secret, code, now, tf.LastStep.Int64, tf.LastStep.Valid)
		if !ok {
			return "", nil
		}
		n, err := q.AcceptTwoFactorStep(ctx, queries.AcceptTwoFactorStepParams{UserID: nullUUID(userID),
			Step: pgtype.Int8{Int64: step, Valid: true}})
		if err != nil {
			return "", fmt.Errorf("account: record the code's use: %w", err)
		}
		if n == 0 {
			return "", nil
		}
		return byTOTP, nil
	}
	normalized, ok := NormalizeRecoveryCode(code)
	if !ok {
		return "", nil
	}
	n, err := q.UseRecoveryCode(ctx, queries.UseRecoveryCodeParams{UserID: nullUUID(userID),
		CodeHash: recoveryCodeHash(normalized)})
	if err != nil {
		return "", fmt.Errorf("account: use the recovery code: %w", err)
	}
	if n == 0 {
		return "", nil
	}
	return byRecoveryCode, nil
}

// crockford is Crockford's base32 alphabet, of the digits and the capital
// letters but I, L, O, and U, which a recovery code is written in.
const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

// recoveryCodeBytes is the random bytes of a recovery code: 80 bits, 16
// characters of base32.
const recoveryCodeBytes = 10

// newRecoveryCodes returns RecoveryCodes new recovery codes, each as the user
// reads it, in four groups of four characters joined by hyphens, and the
// hashes that the database holds of them, in the same order.
func newRecoveryCodes() ([]secret.Value, [][]byte) {
	codes := make([]secret.Value, RecoveryCodes)
	hashes := make([][]byte, RecoveryCodes)
	for i := range codes {
		b := make([]byte, recoveryCodeBytes)
		// crypto/rand.Read never fails; the program crashes if the operating
		// system's source does.
		_, _ = rand.Read(b)
		var plain strings.Builder
		// Each 5 bits of the 80, from the first byte's highest bit on.
		for bit := 0; bit < recoveryCodeBytes*8; bit += 5 {
			v := 0
			for j := range 5 {
				v = v<<1 | int(b[(bit+j)/8]>>(7-(bit+j)%8)&1)
			}
			plain.WriteByte(crockford[v])
		}
		p := plain.String()
		codes[i] = secret.New(p[0:4] + "-" + p[4:8] + "-" + p[8:12] + "-" + p[12:16])
		hashes[i] = recoveryCodeHash(p)
	}
	return codes, hashes
}

// NormalizeRecoveryCode returns code as the hash of a recovery code is of it:
// its 16 characters of Crockford's base32 in upper case, without the hyphens
// and spaces that a user may type between them, with each I or L read as 1
// and each O as 0, as Crockford's base32 reads them, and false if it is not a
// recovery code's form.
func NormalizeRecoveryCode(code string) (string, bool) {
	var out strings.Builder
	for _, r := range code {
		switch {
		case r == '-' || r == ' ' || r == '\t' || r == '\u00a0':
			continue
		case r >= 'a' && r <= 'z':
			r -= 'a' - 'A'
		}
		switch r {
		case 'I', 'L':
			r = '1'
		case 'O':
			r = '0'
		}
		if !strings.ContainsRune(crockford, r) {
			return "", false
		}
		out.WriteRune(r)
	}
	if out.Len() != recoveryCodeBytes*8/5 {
		return "", false
	}
	return out.String(), true
}

// recoveryCodeHash returns the hash that the database holds of the recovery
// code normalized, as NormalizeRecoveryCode returns it.
func recoveryCodeHash(normalized string) []byte {
	sum := sha256.Sum256([]byte(normalized))
	return sum[:]
}

// replaceRecoveryCodes deletes the account userID's recovery codes, used
// ones too, and gives it the codes whose hashes are hashes, in q's
// transaction.
func replaceRecoveryCodes(ctx context.Context, q *queries.Queries, userID ids.UUID, hashes [][]byte) error {
	if err := q.DeleteRecoveryCodes(ctx, nullUUID(userID)); err != nil {
		return fmt.Errorf("account: delete the recovery codes: %w", err)
	}
	if err := q.InsertRecoveryCodes(ctx, queries.InsertRecoveryCodesParams{UserID: nullUUID(userID),
		CodeHashes: hashes}); err != nil {
		return fmt.Errorf("account: add the recovery codes: %w", err)
	}
	return nil
}

// cleanUpTwoFactor deletes the second steps of sign-ins that have ended, in
// batches, each in a transaction of its own, and ends the setups that have
// lasted SetupLifetime, and returns how many of each it deleted, as the
// session cleanup job runs it.
func cleanUpTwoFactor(ctx context.Context, db DB) (int64, int64, error) {
	var challenges int64
	for {
		var n int64
		err := db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
			var err error
			n, err = queries.New(tx).DeleteEndedLoginChallenges(ctx, cleanupBatch)
			return err
		})
		if err != nil {
			return challenges, 0, fmt.Errorf("account: delete the ended sign-ins' second steps: %w", err)
		}
		challenges += n
		if n < cleanupBatch {
			break
		}
	}
	var setups int64
	err := db.InTx(ctx, database.Scope{}, func(tx pgx.Tx) error {
		var err error
		setups, err = queries.New(tx).DeleteEndedTwoFactorSetups(ctx, database.Interval(SetupLifetime))
		return err
	})
	if err != nil {
		return challenges, 0, fmt.Errorf("account: end the setups of authenticators: %w", err)
	}
	return challenges, setups, nil
}
