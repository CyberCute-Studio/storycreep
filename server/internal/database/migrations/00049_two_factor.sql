-- +goose Up

-- Two-factor authentication (PRD FR-AUTH-06): an account may add a second
-- factor to its password, a time-based one-time password (RFC 6238) of an
-- authenticator app, with recovery codes for when the app is lost; and a
-- workspace may require it of its members (package account, package
-- workspace).
--
-- The three tables belong to accounts, which span workspaces, as "user" and
-- session do, so they have no workspace_id and no row-level security (§5.4).
-- Each refers to its account with a foreign key that deletes its rows with
-- the account, and that an index leads with, as every foreign key to "user"
-- has.

-- An account's authenticator, and the one that it is setting up. secret is
-- the key that the account's authenticator app holds, which the server needs
-- as it is to compute the codes that it checks, so it is the one credential
-- that the database holds that is not a hash: no answer, log, or export
-- holds it (FR-GDPR-01 AC3), and only setting it up shows it, once, as
-- pending_secret, which proving one of its codes makes the account's secret
-- (FR-AUTH-06 AC1). last_step is the time step of the last code that the
-- server accepted, so that no code is accepted twice.
CREATE TABLE two_factor (
	user_id uuid PRIMARY KEY REFERENCES "user" ON DELETE CASCADE,
	secret bytea CHECK (octet_length(secret) = 20),
	enabled_at timestamptz,
	last_step bigint,
	pending_secret bytea CHECK (octet_length(pending_secret) = 20),
	pending_at timestamptz,
	CHECK ((secret IS NULL) = (enabled_at IS NULL)),
	CHECK ((pending_secret IS NULL) = (pending_at IS NULL))
);

-- An account's recovery codes, each a code that signs in once in place of
-- the authenticator's (FR-AUTH-06 AC2): the database holds the SHA-256 hash
-- of each, and used_at marks one used, which signs in no more.
CREATE TABLE recovery_code (
	user_id uuid NOT NULL REFERENCES "user" ON DELETE CASCADE,
	code_hash bytea NOT NULL CHECK (octet_length(code_hash) = 32),
	created_at timestamptz NOT NULL DEFAULT now(),
	used_at timestamptz,
	PRIMARY KEY (user_id, code_hash)
);

-- A sign-in of an account with two-factor authentication whose password
-- matched, and which a code of the account's authenticator, or a recovery
-- code, completes, within minutes, once: the client holds its secret, of
-- which the database holds the SHA-256 hash, as of a session's. failures
-- counts the wrong codes given, a few of which end it.
CREATE TABLE login_challenge (
	id uuid PRIMARY KEY,
	user_id uuid NOT NULL REFERENCES "user" ON DELETE CASCADE,
	token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
	failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
	created_at timestamptz NOT NULL DEFAULT now(),
	expires_at timestamptz NOT NULL
);
CREATE INDEX login_challenge_user_id ON login_challenge (user_id);
CREATE INDEX login_challenge_expires_at ON login_challenge (expires_at);

-- The personal-data export reads what it holds of them through the
-- application's login, as it reads the account and its sessions: whether
-- two-factor authentication is on, since when, and how many recovery codes
-- are left, never the secret or a code's hash (FR-GDPR-01 AC3). The
-- maintenance jobs need nothing of them: the hard deletion of an account
-- deletes them by the foreign keys' cascade.
GRANT SELECT, INSERT, UPDATE, DELETE ON two_factor, recovery_code, login_challenge TO storycreep_app;
