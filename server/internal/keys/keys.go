// Package keys derives and checks the keys of a project's entities that a
// name gives one: a component type's, an attribute definition's, a
// component's, a quest's, and a quest's task's (PRD FR-COMP-02, FR-QUEST-01),
// each an identifier of the expression language (package ident), unique among
// the entities of its scope that are not in the project's trash. A package of
// such an entity reads the scope's keys, and this one says which key a new
// entity is given, and which one it may not have.
package keys

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/commands"
	"github.com/CyberCute-Studio/storycreep/server/internal/ident"
	"github.com/CyberCute-Studio/storycreep/server/internal/slug"
)

// suffixDigits is the most digits of the number that a derived key is
// given to make it unique: more than the entities that a project can hold.
const suffixDigits = 9

// Base returns the key that an entity named name is given when a command
// gives none (FR-COMP-02), before its scope's other keys are read: the name's
// letters and digits in lowercase ASCII, without their accents, each run of
// other characters an underscore, as tomas_novak for Tomáš Novák (slug.Base),
// with an underscore before it if it starts with a digit, as _1st_mate for
// 1st Mate, cut to ident.MaxLength characters, or fallback, an identifier,
// for a name without one, as one in a script other than Latin. It may be a
// reserved word of the expression language, which the caller takes for a key
// that another entity has.
func Base(name, fallback string) string {
	k := strings.ReplaceAll(slug.Base(name), "-", "_")
	switch {
	case k == "":
		return fallback
	case k[0] >= '0' && k[0] <= '9':
		k = "_" + k
	}
	return strings.TrimRight(k[:min(len(k), ident.MaxLength)], "_")
}

// From returns the keys of the entities of a scope that start with stem,
// those that a key derived from stem may collide with.
type From func(ctx context.Context, stem string) ([]string, error)

// Derive returns the key that an entity named name is given in a scope of
// keys (Base), with fallback for a name without letters or digits: that key,
// unless an entity of the scope that is not in the trash has it, or it is a
// reserved word, and otherwise the first of that with _2, _3, and so on, cut
// to leave room for the number, that is neither. It reads only the keys that
// start as each of those does (from), so that a batch that creates many
// entities of different names reads few keys for each.
func Derive(ctx context.Context, from From, name, fallback string) (string, error) {
	base := Base(name, fallback)
	stem := strings.TrimRight(base[:min(len(base), ident.MaxLength-1-suffixDigits)], "_")
	keys, err := from(ctx, stem)
	if err != nil {
		return "", err
	}
	used := make(map[string]bool, len(keys))
	for _, k := range keys {
		used[k] = true
	}
	for _, w := range ident.ReservedWords() {
		used[w] = true
	}
	// Fewer entities have the keys read than the numbers tried, so one is
	// free.
	for n := 1; ; n++ {
		k := base
		if n > 1 {
			suffix := "_" + strconv.Itoa(n)
			k = strings.TrimRight(base[:min(len(base), ident.MaxLength-len(suffix))], "_") + suffix
		}
		if !used[k] {
			return k, nil
		}
	}
}

// Owner returns the UUID of the entity of the scope that is not in the
// trash whose key is key, or pgx.ErrNoRows if none has it.
type Owner func(ctx context.Context, key string) (pgtype.UUID, error)

// Check refuses the batch, for the payload's field at, unless key is a key
// that the entity self of the scope, or a new entity if self is null, may
// have: an identifier (package ident), which the API answers with
// key_invalid, as it answers a slug that is not one with slug_invalid, and
// which no other entity of the scope that is not in the trash has (Free),
// whose kind what names.
func Check(ctx context.Context, owner Owner, at, key string, self pgtype.UUID, what string) error {
	var invalid *ident.Error
	if errors.As(ident.Check(key), &invalid) {
		return commands.Refuse(at, invalid.Problem(), invalid)
	}
	return Free(ctx, owner, at, key, self, fmt.Sprintf("is the key of another %s, which is not in the "+
		"project's trash", what))
}

// Free refuses the batch, for the payload's field at, with the message
// msg and ident.ErrTaken, if an entity of the scope other than self, which is
// not in the trash, has the key key.
func Free(ctx context.Context, owner Owner, at, key string, self pgtype.UUID, msg string) error {
	id, err := owner(ctx, key)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return nil
	case err != nil:
		return fmt.Errorf("keys: read the entity with the key: %w", err)
	case id != self:
		return commands.Refuse(at, msg, ident.ErrTaken)
	}
	return nil
}
