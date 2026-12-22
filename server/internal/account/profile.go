package account

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"golang.org/x/text/language"

	"github.com/CyberCute-Studio/storycreep/server/internal/database"
	"github.com/CyberCute-Studio/storycreep/server/internal/database/queries"
	"github.com/CyberCute-Studio/storycreep/server/internal/i18n"
	"github.com/CyberCute-Studio/storycreep/server/internal/ids"
	"github.com/CyberCute-Studio/storycreep/server/internal/input"
)

// The account's own settings: what its user sees of it, the locale that the
// user prefers (PRD FR-I18N-02), which the web app shows its pages in, before
// the browser's languages and the instance's default, and which the account's
// email is written in, the keyboard shortcuts that the user remapped
// (FR-EDIT-10, shortcuts.go), and whether the account is emailed the
// mentions of its user (FR-COMMENT-02, package notification).

// Profile is what an account's own user sees of it.
type Profile struct {
	ID          ids.UUID
	Email       string
	DisplayName string
	// Locale is the locale that the user prefers, one that the server has a
	// catalog for, or language.Und if the user has none, when each request's
	// own languages choose.
	Locale        language.Tag
	EmailVerified bool
	// InstanceAdmin says that the account is an instance admin, whose pages
	// lead to the instance-admin area (FR-ADMIN-03 AC1).
	InstanceAdmin bool
	// TwoFactor is what the account's two-factor authentication shows of
	// itself (FR-AUTH-06).
	TwoFactor TwoFactor
	// Shortcuts are the keyboard shortcuts that the user remapped, never nil
	// (FR-EDIT-10).
	Shortcuts Shortcuts
	// MentionEmails says that the account is emailed the mentions of its
	// user, where the instance sends email and its address is verified
	// (FR-COMMENT-02).
	MentionEmails bool
}

// Profile returns the profile of the active account userID, or ErrNoSession
// if the account is no longer active, as when it was suspended since the
// session of the request was read.
func (s *Service) Profile(ctx context.Context, userID ids.UUID) (Profile, error) {
	var row queries.AccountProfileRow
	var tf TwoFactor
	err := s.db.InTx(ctx, database.Scope{UserID: userID}, func(tx pgx.Tx) error {
		var err error
		q := queries.New(tx)
		if row, err = q.AccountProfile(ctx, nullUUID(userID)); err != nil {
			return err
		}
		tf, err = twoFactorIn(ctx, q, userID)
		return err
	})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return Profile{}, ErrNoSession
	case err != nil:
		return Profile{}, fmt.Errorf("account: read the account: %w", err)
	}
	p, err := newProfile(row)
	if err != nil {
		return Profile{}, err
	}
	p.TwoFactor = tf
	return p, nil
}

// Settings is a change of an account's own settings, which UpdateSettings
// makes in one transaction, all of it or none: of each setting that it names,
// and of no other.
type Settings struct {
	// Locale, unless nil, is the BCP 47 tag of the locale that the user
	// prefers, which is stored as the locale with a catalog that it asks for,
	// as a workspace's default locale is set (i18n.Bundle.MatchString), or ""
	// for none.
	Locale *string
	// Shortcuts are the keys of each command that they name, which replace
	// those that the account had of it (FR-EDIT-10).
	Shortcuts Shortcuts
	// ResetShortcuts are the IDs of the commands whose keys the account no
	// longer remaps, which then have their default keys again; one that it
	// does not remap is no error. A command is in Shortcuts or here, not in
	// both.
	ResetShortcuts []string
	// MentionEmails, unless nil, says whether the account is emailed the
	// mentions of its user (FR-COMMENT-02).
	MentionEmails *bool
}

// UpdateSettings makes the change of the settings of the active account
// userID, and returns the account's profile. The locale, if the change names
// one, whether mentions are emailed, if it names that, and the shortcuts
// change in one statement, which merges the change of the shortcuts into what
// the account has as the statement runs, so that two changes of different
// commands, as two tabs make, both keep theirs. It returns input.FieldErrors,
// and changes nothing, the locale included, if any part of the change is not
// valid: a locale that is neither a BCP 47 tag that a catalog matches nor "",
// a shortcut that normalShortcuts refuses, or a change that would leave the
// account more than MaxShortcutCommands commands. It returns ErrNoSession if
// the account is no longer active.
func (s *Service) UpdateSettings(ctx context.Context, userID ids.UUID, change Settings) (Profile, error) {
	var problems input.FieldErrors
	var tag pgtype.Text
	if change.Locale != nil && *change.Locale != "" {
		if m, ok := i18n.Default().MatchString(*change.Locale); ok {
			tag = pgtype.Text{String: m.String(), Valid: true}
		} else {
			problems = append(problems, input.FieldError{Field: "locale", Message: i18n.Default().UnmatchedProblem()})
		}
	}
	set, errs := normalShortcuts(change.Shortcuts, change.ResetShortcuts)
	if problems = append(problems, errs...); problems != nil {
		return Profile{}, problems
	}
	if change.Locale == nil && change.MentionEmails == nil && len(set) == 0 && len(change.ResetShortcuts) == 0 {
		return s.Profile(ctx, userID)
	}
	setJSON, err := json.Marshal(set)
	if err != nil {
		return Profile{}, fmt.Errorf("account: write the shortcuts: %w", err)
	}
	// An empty list rather than nil, which pgx sends as null, and which would
	// make the whole object null.
	reset := append([]string{}, change.ResetShortcuts...)
	var p Profile
	err = s.db.InTx(ctx, database.Scope{UserID: userID}, func(tx pgx.Tx) error {
		q := queries.New(tx)
		row, err := q.UpdateUserSettings(ctx, queries.UpdateUserSettingsParams{SetLocale: change.Locale != nil,
			Locale: tag, ResetShortcuts: reset, SetShortcuts: setJSON, SetMentionEmails: change.MentionEmails != nil,
			MentionEmails: change.MentionEmails != nil && *change.MentionEmails, ID: nullUUID(userID)})
		if err != nil {
			return err
		}
		if p, err = newProfile(queries.AccountProfileRow(row)); err != nil {
			return err
		}
		// What the account remaps once the change is merged, which another
		// change may have added to since the request was sent: the change
		// rolls back if it would be too many.
		if len(p.Shortcuts) > MaxShortcutCommands {
			return input.FieldErrors{{Field: "shortcuts", Message: fmt.Sprintf("would leave the account more "+
				"than %d commands with keys of their own", MaxShortcutCommands)}}
		}
		p.TwoFactor, err = twoFactorIn(ctx, q, userID)
		return err
	})
	var fields input.FieldErrors
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return Profile{}, ErrNoSession
	case errors.As(err, &fields):
		return Profile{}, fields
	case err != nil:
		return Profile{}, fmt.Errorf("account: change the settings: %w", err)
	}
	return p, nil
}

func newProfile(row queries.AccountProfileRow) (Profile, error) {
	p := Profile{ID: row.ID.Bytes, Email: row.Email, DisplayName: row.DisplayName, Locale: language.Und,
		EmailVerified: row.EmailVerified, InstanceAdmin: row.IsInstanceAdmin, MentionEmails: row.MentionEmails}
	if row.Locale.Valid {
		// A stored locale is one that a catalog matched; one that no catalog
		// matches any longer, as of a catalog that a release removed, is none.
		if m, ok := i18n.Default().MatchString(row.Locale.String); ok {
			p.Locale = m
		}
	}
	var err error
	p.Shortcuts, err = readShortcuts(row.Shortcuts)
	return p, err
}
