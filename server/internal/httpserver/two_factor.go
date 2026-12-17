package httpserver

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/CyberCute-Studio/storycreep/server/internal/account"
	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/i18n"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
)

// Two-factor authentication on the wire (PRD FR-AUTH-06, plan note N136):
// the second step of a sign-in of an account that has it, which
// POST /api/v1/auth/login answers with 401 two_factor_code_required and the
// step's secret, and the routes of the signed-in account's own two-factor
// authentication, which are session-only (FR-AUTH-04), so that no API token
// sets it up or turns it off.

// twoFactorBody is an account's two-factor authentication, as its own user
// sees it.
type twoFactorBody struct {
	Enabled                bool       `json:"enabled" doc:"Whether the account has an authenticator app set up, a code of which signing in needs after the password"`
	EnabledAt              *time.Time `json:"enabled_at,omitempty" doc:"When the account's authenticator app was set up; absent without one"`
	RecoveryCodesRemaining int        `json:"recovery_codes_remaining" doc:"How many of the account's recovery codes have not been used, each of which signs in once in place of the app's code"`
}

func newTwoFactorBody(tf account.TwoFactor) twoFactorBody {
	return twoFactorBody{Enabled: tf.Enabled, EnabledAt: timeOrNil(tf.EnabledAt),
		RecoveryCodesRemaining: tf.RecoveryCodesRemaining}
}

// loginCodeBody is the body of POST /api/v1/auth/login/two-factor.
type loginCodeBody struct {
	Challenge string `json:"challenge" maxLength:"64" doc:"The secret of the sign-in's second step, the details.challenge of the answer of 401 two_factor_code_required to POST /api/v1/auth/login"`
	Code      string `json:"code" maxLength:"64" doc:"The code of 6 digits that the account's authenticator app shows now, or one of its recovery codes, with or without the hyphens and spaces between its groups, in any case"`
}

type loginCodeInput struct {
	Body loginCodeBody
}

// twoFactorSetupBody is the answer of POST /api/v1/auth/two-factor/setup.
type twoFactorSetupBody struct {
	Secret    string    `json:"secret" doc:"The new authenticator's secret, in base32, which a user types into an authenticator app that cannot read a QR code. It is shown here alone, once"`
	URI       string    `json:"uri" doc:"The otpauth URI of the secret, which a QR code gives an authenticator app: codes of 6 digits, of HMAC-SHA-1, every 30 seconds (RFC 6238), under the issuer Storycreep and the account's email address"`
	ExpiresAt time.Time `json:"expires_at" doc:"Until when POST /api/v1/auth/two-factor takes a code of the secret, an hour after the setup began"`
}

type twoFactorSetupOutput struct {
	Body twoFactorSetupBody
}

type twoFactorSetupInput struct {
	CSRFInput
}

// enableTwoFactorBody is the body of POST /api/v1/auth/two-factor.
type enableTwoFactorBody struct {
	CurrentPassword string `json:"current_password" maxLength:"256" doc:"The account's password"`
	Code            string `json:"code" maxLength:"64" doc:"The code of 6 digits that the authenticator app shows now, of the secret that POST /api/v1/auth/two-factor/setup gave"`
}

type enableTwoFactorInput struct {
	CSRFInput
	Body enableTwoFactorBody
}

// twoFactorEnabledBody is the answer of POST /api/v1/auth/two-factor.
type twoFactorEnabledBody struct {
	Session       signedInBody  `json:"session" doc:"The session of the request, with its new CSRF token"`
	RecoveryCodes []string      `json:"recovery_codes" nullable:"false" doc:"The account's 10 new recovery codes, each of which signs in once in place of the app's code; the server keeps only their hashes, so they are shown here alone, once"`
	TwoFactor     twoFactorBody `json:"two_factor" doc:"The account's two-factor authentication now"`
}

type twoFactorEnabledOutput struct {
	SetCookie string `header:"Set-Cookie" doc:"The session cookie, with the session's new secret, as POST /api/v1/auth/login sets it"`
	Body      twoFactorEnabledBody
}

// currentPasswordBody is the body of a route that needs the account's
// password alone.
type currentPasswordBody struct {
	CurrentPassword string `json:"current_password" maxLength:"256" doc:"The account's password"`
}

type currentPasswordInput struct {
	CSRFInput
	Body currentPasswordBody
}

// recoveryCodesBody is the answer of POST /api/v1/auth/two-factor/recovery-codes.
type recoveryCodesBody struct {
	RecoveryCodes []string      `json:"recovery_codes" nullable:"false" doc:"The account's 10 new recovery codes, in place of the ones that it had, used ones too; the server keeps only their hashes, so they are shown here alone, once"`
	TwoFactor     twoFactorBody `json:"two_factor" doc:"The account's two-factor authentication now"`
}

type recoveryCodesOutput struct {
	Body recoveryCodesBody
}

// wrongPasswordError is the answer to a current_password that is not the
// account's.
func wrongPasswordError() error {
	return &api.Error{Code: api.CodeWrongPassword, Details: map[string]any{
		"errors": []api.Problem{{Location: "body.current_password", Message: "is not the account's password"}},
	}}
}

// codesOf returns the recovery codes as the API shows them.
func codesOf(values []secret.Value) []string {
	out := make([]string, len(values))
	for i, v := range values {
		out[i] = v.Reveal()
	}
	return out
}

// registerTwoFactor registers the routes of two-factor authentication (PRD
// FR-AUTH-06): the sign-in's second step, and the signed-in account's own.
func registerTwoFactor(m *api.Mux, accounts *account.Service, cookie sessionCookie) {
	api.Register(m, api.Public, huma.Operation{
		OperationID: "loginTwoFactor",
		Method:      http.MethodPost,
		Path:        "/api/v1/auth/login/two-factor",
		Summary:     "Complete a sign-in with a code",
		Description: "Completes the sign-in of an account that has two-factor authentication, whose password " +
			"POST /api/v1/auth/login took, and which it answered with 401 two_factor_code_required, and starts the " +
			"session as that route does for an account without it: with challenge, the answer's details.challenge, " +
			"and a code of 6 digits that the account's authenticator app shows now, or one of its recovery codes. " +
			"A code signs in once: a code of the app that signed in already, as one typed twice, and a recovery " +
			"code that was used, are refused. A wrong code is answered with 401 invalid_credentials, and counts as " +
			"a failed sign-in of the account's email address, which the address's lock after 10 failures in a " +
			"row counts as POST /api/v1/auth/login does, answering 429 rate_limited while it is locked; the step " +
			"takes another code, until 5 wrong ones end it. A challenge of no step in progress is answered with " +
			"400 token_invalid, as of a step that a code completed, that wrong codes ended, or that a change of " +
			"the account's password or two-factor authentication, or its suspension or deletion, ended, and one " +
			"of a step that has lasted 5 " +
			"minutes with 400 token_expired; the user then signs in again with the password.",
		Tags: []string{"Authentication"},
	}, func(ctx context.Context, in *loginCodeInput) (*signedInOutput, error) {
		issued, err := accounts.CompleteLogin(ctx, secret.New(in.Body.Challenge), in.Body.Code, time.Now(),
			clientFrom(ctx))
		// The codes are those of the password's step and of links, with
		// messages of the code's step's own.
		switch {
		case errors.Is(err, account.ErrInvalidCredentials):
			return nil, &api.Error{Code: api.CodeInvalidCredentials,
				Message: i18n.Message{Key: i18n.K("error.invalid_credentials.code")}}
		case errors.Is(err, account.ErrChallengeInvalid):
			return nil, &api.Error{Code: api.CodeTokenInvalid,
				Message: i18n.Message{Key: i18n.K("error.token_invalid.sign_in")}}
		case errors.Is(err, account.ErrChallengeExpired):
			return nil, &api.Error{Code: api.CodeTokenExpired,
				Message: i18n.Message{Key: i18n.K("error.token_expired.sign_in")}}
		case err != nil:
			return nil, limitError(err)
		}
		return &signedInOutput{SetCookie: cookie.set(issued), Body: newSignedInBody(issued.Session, issued.Secret)}, nil
	}, api.RateLimit(api.BucketAuth))

	api.Register(m, api.OwnAccount, huma.Operation{
		OperationID: "beginTwoFactorSetup",
		Method:      http.MethodPost,
		Path:        "/api/v1/auth/two-factor/setup",
		Summary:     "Begin setting up an authenticator app",
		Description: "Begins the setup of an authenticator app for the signed-in account's two-factor " +
			"authentication (PRD FR-AUTH-06): it gives the account a new secret, which the answer shows once, as " +
			"text and as the otpauth URI that a QR code gives an app, and which POST /api/v1/auth/two-factor then " +
			"takes a code of, for an hour, with the account's password, to make it the account's. A setup replaces " +
			"one that was in progress; the account keeps the authenticator that it has, if any, until the setup " +
			"completes." + csrfDoc,
		Tags: []string{"Authentication"},
	}, func(ctx context.Context, _ *twoFactorSetupInput) (*twoFactorSetupOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		setup, err := accounts.BeginTwoFactor(ctx, cur.session.UserID)
		switch {
		case errors.Is(err, account.ErrNoSession):
			return nil, signedOut("", cookie)
		case err != nil:
			return nil, err
		}
		return &twoFactorSetupOutput{Body: twoFactorSetupBody{Secret: setup.Secret.Reveal(), URI: setup.URI.Reveal(),
			ExpiresAt: setup.ExpiresAt.UTC()}}, nil
	}, api.SessionOnly())

	api.Register(m, api.OwnAccount, huma.Operation{
		OperationID: "enableTwoFactor",
		Method:      http.MethodPost,
		Path:        "/api/v1/auth/two-factor",
		Summary:     "Turn on two-factor authentication",
		Description: "Completes the setup that POST /api/v1/auth/two-factor/setup began, with a code that the " +
			"authenticator app shows now, which proves that the app holds the secret (PRD FR-AUTH-06 AC1), and the " +
			"account's password, so that a session alone cannot lock its user out. From then on, signing in needs a " +
			"code of the app after the password. It replaces the authenticator that the account had, if any, gives " +
			"the account 10 new recovery codes, in place of the ones that it had, which the answer shows once, " +
			"revokes every other session of the account, which signed in without the app, and gives the session of " +
			"the request a new secret, in the Set-Cookie header, and a new CSRF token, in the body. A password that " +
			"is not the account's is answered with 403 wrong_password, and a code that is not the app's, or a setup " +
			"that is not in progress, or that began an hour ago or more, with 403 wrong_code; the audit log records " +
			"either." + csrfDoc,
		Tags: []string{"Authentication"},
	}, func(ctx context.Context, in *enableTwoFactorInput) (*twoFactorEnabledOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		out, err := accounts.EnableTwoFactor(ctx, cur.session, secret.New(in.Body.CurrentPassword), in.Body.Code,
			time.Now(), clientFrom(ctx))
		switch {
		case errors.Is(err, account.ErrWrongPassword):
			return nil, wrongPasswordError()
		case errors.Is(err, account.ErrWrongCode):
			return nil, &api.Error{Code: api.CodeWrongCode, Details: map[string]any{
				"errors": []api.Problem{{Location: "body.code", Message: "is not the code that the authenticator app shows now"}},
			}}
		case errors.Is(err, account.ErrNoSession):
			return nil, signedOut("", cookie)
		case err != nil:
			return nil, err
		}
		return &twoFactorEnabledOutput{SetCookie: cookie.set(out.Session), Body: twoFactorEnabledBody{
			Session: newSignedInBody(out.Session.Session, out.Session.Secret), RecoveryCodes: codesOf(out.RecoveryCodes),
			TwoFactor: newTwoFactorBody(out.TwoFactor)}}, nil
	}, api.RateLimit(api.BucketAuth), api.SessionOnly())

	api.Register(m, api.OwnAccount, huma.Operation{
		OperationID: "regenerateRecoveryCodes",
		Method:      http.MethodPost,
		Path:        "/api/v1/auth/two-factor/recovery-codes",
		Summary:     "Replace the recovery codes",
		Description: "Gives the signed-in account 10 new recovery codes, which the answer shows once, in place of " +
			"the ones that it had, used ones too, which then sign in no more (PRD FR-AUTH-06 AC2), with the " +
			"account's password, or the answer is 403 wrong_password. An account without two-factor authentication " +
			"is answered with 403 two_factor_required." + csrfDoc,
		Tags: []string{"Authentication"},
	}, func(ctx context.Context, in *currentPasswordInput) (*recoveryCodesOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		codes, tf, err := accounts.RegenerateRecoveryCodes(ctx, cur.session.UserID,
			secret.New(in.Body.CurrentPassword), clientFrom(ctx))
		switch {
		case errors.Is(err, account.ErrWrongPassword):
			return nil, wrongPasswordError()
		case errors.Is(err, account.ErrTwoFactorOff):
			return nil, &api.Error{Code: api.CodeTwoFactorRequired,
				Message: i18n.Message{Key: i18n.K("error.two_factor_required.off")}}
		case errors.Is(err, account.ErrNoSession):
			return nil, signedOut("", cookie)
		case err != nil:
			return nil, err
		}
		return &recoveryCodesOutput{Body: recoveryCodesBody{RecoveryCodes: codesOf(codes),
			TwoFactor: newTwoFactorBody(tf)}}, nil
	}, api.RateLimit(api.BucketAuth), api.SessionOnly())

	api.Register(m, api.OwnAccount, huma.Operation{
		OperationID: "disableTwoFactor",
		Method:      http.MethodPost,
		Path:        "/api/v1/auth/two-factor/disable",
		Summary:     "Turn off two-factor authentication",
		Description: "Turns off the signed-in account's two-factor authentication, with the account's password, " +
			"or the answer is 403 wrong_password: it deletes the account's authenticator and its recovery codes, " +
			"after which signing in needs the password alone. A workspace that requires two-factor authentication " +
			"of its members then answers the user with 403 two_factor_required, but for its own page, until they " +
			"set it up again. An account without it is answered as it is." + csrfDoc,
		Tags:          []string{"Authentication"},
		DefaultStatus: http.StatusNoContent,
	}, func(ctx context.Context, in *currentPasswordInput) (*struct{}, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		err = accounts.DisableTwoFactor(ctx, cur.session.UserID, secret.New(in.Body.CurrentPassword),
			clientFrom(ctx))
		switch {
		case errors.Is(err, account.ErrWrongPassword):
			return nil, wrongPasswordError()
		case errors.Is(err, account.ErrNoSession):
			return nil, signedOut("", cookie)
		case err != nil:
			return nil, err
		}
		return &struct{}{}, nil
	}, api.RateLimit(api.BucketAuth), api.SessionOnly())
}
