package httpserver

import (
	"context"
	"errors"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
	"github.com/jackc/pgx/v5"
	"golang.org/x/text/language"

	"github.com/CyberCute-Studio/storycreep/server/internal/account"
	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/i18n"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/input"
	"github.com/CyberCute-Studio/storycreep/server/internal/secret"
)

// readyDB is the server's database, once the database step of startup has
// opened it. A request reaches it only once the server is ready, because the
// readiness gate refuses the API's requests until then.
type readyDB struct {
	ready *readiness
}

// errNotOpened is what the server's database answers before the database
// step of startup has opened it.
var errNotOpened = errors.New("the database step of startup has not finished")

// opened returns the server's database, or errNotOpened before the database
// step of startup has opened it.
func (d readyDB) opened() (*database.DB, error) {
	db := d.ready.db.Load()
	if db == nil {
		return nil, errNotOpened
	}
	return db, nil
}

func (d readyDB) InTx(ctx context.Context, scope database.Scope, fn func(pgx.Tx) error) error {
	db, err := d.opened()
	if err != nil {
		return err
	}
	return db.InTx(ctx, scope, fn)
}

// Pending is database.DB.Pending of the server's database.
func (d readyDB) Pending(ctx context.Context) ([]int64, error) {
	db, err := d.opened()
	if err != nil {
		return nil, err
	}
	return db.Pending(ctx)
}

func (d readyDB) InSnapshot(ctx context.Context, scope database.Scope, fn func(pgx.Tx) error) error {
	db, err := d.opened()
	if err != nil {
		return err
	}
	return db.InSnapshot(ctx, scope, fn)
}

func (d readyDB) Dedicated(ctx context.Context) (*pgx.Conn, error) {
	db, err := d.opened()
	if err != nil {
		return nil, err
	}
	return db.Dedicated(ctx)
}

func (d readyDB) Notify(ctx context.Context, channel, payload string) error {
	db, err := d.opened()
	if err != nil {
		return err
	}
	return db.Notify(ctx, channel, payload)
}

// registerBody is the body of POST /api/v1/auth/register.
type registerBody struct {
	// The format is idn-email, because JSON Schema's email is an address in
	// ASCII (RFC 5321), and the account package takes addresses outside ASCII
	// too (RFC 6531).
	Email string `json:"email" format:"idn-email" maxLength:"254" doc:"The account's email address, which signs in: an address alone, as jo@example.com, of at most 254 bytes, without spaces or characters that are not printed. Addresses compare without regard to case or to how their characters are composed."`
	// The limits are the account package's.
	DisplayName string `json:"display_name" maxLength:"100" doc:"The name that other people see, of 1 to 100 characters, not all of them blank, and without control characters, bidirectional controls and line separators among them. White space around it is removed."`
	Password    string `json:"password" maxLength:"256" doc:"The password: at least 12 characters, and not one of the most common passwords, or the answer is weak_password."`
}

type registerInput struct {
	Body registerBody
}

// registerAccounts registers the routes of accounts (PRD FR-AUTH-01).
func registerAccounts(m *api.Mux, accounts *account.Service) {
	api.Register(m, api.Public, huma.Operation{
		OperationID: "registerAccount",
		Method:      http.MethodPost,
		Path:        "/api/v1/auth/register",
		Summary:     "Register an account",
		Description: "Creates an account with an email address, a display name, and a password, if the instance's " +
			"signup policy lets anyone register: the policy that STORYCREEP_SIGNUP sets, or else the one that " +
			"first-run setup chose. Until setup has completed, the answer is 403 setup_required, whatever the " +
			"policy. Under closed the answer is 403 signup_closed, and under invite 403 invite_required, because " +
			"only an invitation creates an account then; each comes whatever the request holds. An email " +
			"address or a display name that its field does not allow is answered with 422 validation_failed. " +
			"The password must have at least 12 characters, counted as Unicode code points once it is in NFKC, " +
			"and must not be one of the 10,000 most common passwords, compared without regard to case, or the " +
			"answer is 422 weak_password. Otherwise the answer is 202 without a body, whether or not the address " +
			"has an account already, which then stays as it was, so that the answer does not tell whether an " +
			"address has an account. On an instance that sends email, as GET /api/v1/instance says, a new account " +
			"is emailed a link that verifies its address, which POST /api/v1/auth/verify-email uses, and an " +
			"address that has an account already is emailed nothing.",
		Tags:          []string{"Authentication"},
		DefaultStatus: http.StatusAccepted,
		// The policy is checked before the body is read, so that a
		// registration is refused whatever it holds (FR-AUTH-01 AC3), and
		// before the rate limit, which a registration that is refused anyway
		// need not count.
		Middlewares: huma.Middlewares{api.Guard(func(ctx context.Context) error {
			return accountError(accounts.CheckSignup(ctx))
		})},
	}, func(ctx context.Context, in *registerInput) (*struct{}, error) {
		err := accounts.Register(ctx, account.Registration{
			Email:       in.Body.Email,
			DisplayName: in.Body.DisplayName,
			Password:    secret.New(in.Body.Password),
		})
		if err != nil {
			return nil, accountError(err)
		}
		return &struct{}{}, nil
	}, api.RateLimit(api.BucketAuth))
}

// accountBody is the signed-in account, as its own user sees it.
type accountBody struct {
	ID            string            `json:"id" doc:"The account's ID"`
	Email         string            `json:"email" doc:"The account's email address, which signs in"`
	DisplayName   string            `json:"display_name" doc:"The name that other people see"`
	Locale        string            `json:"locale,omitempty" doc:"The locale that the user prefers, as a BCP 47 tag of a locale that the server has a catalog for, which the web app shows its pages in, and which the account's email is written in (PRD FR-I18N-02). Without it, the user prefers none, and the browser's languages choose, and then the instance's default."`
	EmailVerified bool              `json:"email_verified" doc:"Whether the account's email address is verified, with a link that POST /api/v1/auth/verify-email uses"`
	InstanceAdmin bool              `json:"instance_admin" doc:"Whether the account is an instance admin, who may use the instance-admin area, the routes under /api/v1/admin (PRD FR-ADMIN-03), which a page then leads to"`
	TwoFactor     twoFactorBody     `json:"two_factor" doc:"The account's two-factor authentication (PRD FR-AUTH-06)"`
	Shortcuts     account.Shortcuts `json:"shortcuts" doc:"The keyboard shortcuts that the user remapped, which are kept with the account, so that they follow the user to every device (PRD FR-EDIT-10, plan note N145): the keys of each command of the web app's catalog that the user gave keys of their own, by the command's ID, as canvas.tidy_board, each binding in its canonical form, which replace the command's default keys; an empty list is a command without a key. A command that it does not name has its default keys, and it is {} if the user remapped none. The server checks only the shape of each binding: the web app decides which keys are allowed, and ignores a binding that it refuses, as of a command that its catalog does not have, giving that command its default keys, from which a change of the command's keys in its settings then starts, and ignores all of them while two commands would share a key, giving every command its default keys until no two do."`
	MentionEmails bool              `json:"mention_emails" doc:"Whether the account is emailed the mentions of its user (PRD FR-COMMENT-02, plan note N146): each notification of a mention is emailed to the account's address 5 minutes after it is made, unless it is read, or no longer shown, by then, at most 30 of the mentions of an hour, where the instance sends email and the address is verified. It is true unless the user turned the emails off."`
}

func newAccountBody(p account.Profile) accountBody {
	b := accountBody{ID: ids.Encode(ids.User, p.ID), Email: p.Email, DisplayName: p.DisplayName,
		EmailVerified: p.EmailVerified, InstanceAdmin: p.InstanceAdmin, TwoFactor: newTwoFactorBody(p.TwoFactor),
		Shortcuts: p.Shortcuts, MentionEmails: p.MentionEmails}
	if p.Locale != language.Und {
		b.Locale = p.Locale.String()
	}
	if b.Shortcuts == nil {
		b.Shortcuts = account.Shortcuts{}
	}
	return b
}

type accountOutput struct {
	Body accountBody
}

// updateAccountBody is the body of PATCH /api/v1/auth/account. A field that
// it leaves out, or sets to null, which huma takes for a field left out,
// stays as it is.
type updateAccountBody struct {
	Locale         *string           `json:"locale,omitempty" maxLength:"64" doc:"The locale that the user prefers, as a BCP 47 tag of a locale that the server has a catalog for, which is stored as the locale of the catalog that it asks for, as en for en-US; or the empty string for none, so that the browser's languages choose"`
	Shortcuts      account.Shortcuts `json:"shortcuts,omitempty" doc:"The keys of each command that it names, by the command's ID, of at most 64 characters, two or more words of a to z and _, each starting with a letter, joined by dots, as canvas.tidy_board, which replace those that the account had of the command, or its default keys: an empty list leaves the command without a key. It is merged into the account's shortcuts as the change is made, so that the commands that it does not name keep theirs, as another tab changed them meanwhile. A false mod or ctrl is left out of what is stored, and a binding's platforms are stored in the order of their enum."`
	ResetShortcuts []string          `json:"reset_shortcuts,omitempty" nullable:"false" maxItems:"256" doc:"The IDs of the commands whose keys the account no longer remaps, which then have their default keys again; one that the account does not remap is no error. A command is in shortcuts or here, not in both."`
	MentionEmails  *bool             `json:"mention_emails,omitempty" doc:"Whether the account is emailed the mentions of its user (PRD FR-COMMENT-02): false turns the emails off, and true on again"`
}

type updateAccountInput struct {
	CSRFInput
	Body updateAccountBody
}

// registerOwnAccount registers the routes of the signed-in account's own
// settings: what its user sees of it, the locale that the user prefers (PRD
// FR-I18N-02), the keyboard shortcuts that the user remapped (FR-EDIT-10),
// and whether the account is emailed the mentions of its user
// (FR-COMMENT-02).
func registerOwnAccount(m *api.Mux, accounts *account.Service, cookie sessionCookie) {
	api.Register(m, api.OwnAccount, huma.Operation{
		OperationID: "getAccount",
		Method:      http.MethodGet,
		Path:        "/api/v1/auth/account",
		Summary:     "Get the signed-in account",
		Description: "Returns the signed-in account as its own user sees it: its email address, its display name, " +
			"the locale that the user prefers, if any, whether the address is verified, its two-factor " +
			"authentication, the keyboard shortcuts that the user remapped, and whether it is emailed the " +
			"mentions of its user." + sessionAuthDoc,
		Tags: []string{"Authentication"},
	}, func(ctx context.Context, _ *struct{}) (*accountOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		p, err := accounts.Profile(ctx, cur.session.UserID)
		if errors.Is(err, account.ErrNoSession) {
			// The account is no longer active, as one suspended meanwhile.
			return nil, signedOut("", cookie)
		}
		if err != nil {
			return nil, err
		}
		return &accountOutput{Body: newAccountBody(p)}, nil
	}, api.SessionOnly())

	api.Register(m, api.OwnAccount, huma.Operation{
		OperationID: "updateAccount",
		Method:      http.MethodPatch,
		Path:        "/api/v1/auth/account",
		Summary:     "Change the signed-in account's settings",
		Description: "Changes the locale that the signed-in account's user prefers, the keyboard shortcuts " +
			"that the user remapped, and whether the account is emailed the mentions of its user, and returns " +
			"the account as GET /api/v1/auth/account does; a field that the " +
			"body leaves out, or sets to null, stays as it is. shortcuts gives the keys of each command that it " +
			"names, which replace what the account had of it, and reset_shortcuts the commands whose keys the " +
			"account no longer remaps, which have their default keys again: both are merged into the account's " +
			"shortcuts as the change is made, the reset removed and then the keys set, so that a command that " +
			"neither names keeps its keys, as another tab changed them meanwhile. The change is made in one " +
			"transaction, all of it or none: any problem of it is answered with 422 validation_failed at its " +
			"field, as body.shortcuts.canvas.tidy_board[1].key, and changes nothing, the locale included. Those " +
			"are a locale that is not a BCP 47 tag, or that no catalog of the server matches; a command's ID, " +
			"in shortcuts or reset_shortcuts, that is not of at most 64 characters, two or more words of a to z " +
			"and _, each starting with a letter, joined by dots; a command of more than 4 bindings; a binding " +
			"whose key is not one that its doc " +
			"names, whose code is not the place of the digit of its key, or whose platforms are not distinct " +
			"platforms of their enum; a binding equal to an earlier one of its command, at the later, once " +
			"false modifiers are left out and its platforms are in the order of their enum; a command in both " +
			"shortcuts and reset_shortcuts, at its place in reset_shortcuts, as body.reset_shortcuts[0]; and a " +
			"change that would leave the account more than 256 commands with keys of their own, at " +
			"body.shortcuts. The server checks only the shape of the shortcuts: the web app decides which keys " +
			"are allowed." + csrfDoc,
		Tags: []string{"Authentication"},
	}, func(ctx context.Context, in *updateAccountInput) (*accountOutput, error) {
		cur, err := currentFrom(ctx)
		if err != nil {
			return nil, err
		}
		p, err := accounts.UpdateSettings(ctx, cur.session.UserID, account.Settings{Locale: in.Body.Locale,
			Shortcuts: in.Body.Shortcuts, ResetShortcuts: in.Body.ResetShortcuts, MentionEmails: in.Body.MentionEmails})
		var fields input.FieldErrors
		switch {
		case errors.Is(err, account.ErrNoSession):
			return nil, signedOut("", cookie)
		case errors.As(err, &fields):
			return nil, fieldErrors(fields)
		case err != nil:
			return nil, err
		}
		return &accountOutput{Body: newAccountBody(p)}, nil
	}, api.SessionOnly())
}

// accountError returns the error that the API answers err with, an error
// of package account, or of the rate limits that it applies (limitError), or
// err itself if it is none of them.
func accountError(err error) error {
	var fields input.FieldErrors
	var weak *account.PasswordError
	switch {
	case err == nil:
		return nil
	case errors.Is(err, account.ErrSetupRequired):
		return api.NewError(api.CodeSetupRequired)
	case errors.Is(err, account.ErrSignupClosed):
		return api.NewError(api.CodeSignupClosed)
	case errors.Is(err, account.ErrInviteRequired):
		return api.NewError(api.CodeInviteRequired)
	case errors.As(err, &fields):
		return fieldErrors(fields)
	case errors.As(err, &weak):
		return weakPasswordError(weak, "body.password")
	}
	return limitError(err)
}

// weakPasswordError returns the error that the API answers weak with, for
// the password at location, such as body.password.
func weakPasswordError(weak *account.PasswordError, location string) *api.Error {
	msg := i18n.Message{Key: i18n.K("error.weak_password.common")}
	if weak.Reason == account.PasswordTooShort {
		msg = i18n.Message{Key: i18n.K("error.weak_password.too_short"),
			Args: i18n.Args{"min": account.MinPasswordLength}}
	}
	return &api.Error{Code: api.CodeWeakPassword, Message: msg, Details: map[string]any{
		"reason": weak.Reason,
		"errors": []api.Problem{{Location: location, Message: weak.Problem()}},
	}}
}
