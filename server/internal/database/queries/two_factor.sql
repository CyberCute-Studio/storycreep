-- Two-factor authentication (PRD FR-AUTH-06, package account).

-- name: TwoFactorOf :one
-- TwoFactorOf returns when the account's authenticator was set up, or null
-- if it has none, and how many of its recovery codes are left.
SELECT
    (SELECT t.enabled_at FROM two_factor t WHERE t.user_id = @user_id AND t.secret IS NOT NULL)::timestamptz
        AS enabled_at,
    (SELECT count(*) FROM recovery_code r WHERE r.user_id = @user_id AND r.used_at IS NULL)::integer
        AS recovery_codes_remaining;

-- name: HasTwoFactor :one
-- HasTwoFactor returns whether the account has an authenticator set up.
SELECT EXISTS (SELECT FROM two_factor WHERE user_id = @user_id AND secret IS NOT NULL)::boolean;

-- name: BeginTwoFactorSetup :one
-- BeginTwoFactorSetup gives the account a setup of an authenticator in
-- progress, with its secret, in place of one that it had, and keeps the
-- authenticator that it has, if any, until the setup completes, and returns
-- when the setup began.
INSERT INTO two_factor (user_id, pending_secret, pending_at) VALUES (@user_id, @pending_secret, now())
ON CONFLICT (user_id) DO UPDATE SET pending_secret = excluded.pending_secret, pending_at = excluded.pending_at
RETURNING pending_at;

-- name: LockTwoFactor :one
-- LockTwoFactor returns the account's authenticator and its setup in
-- progress, and locks them against changes until the transaction ends, and
-- no row if it has neither.
SELECT secret, enabled_at, last_step, pending_secret, pending_at FROM two_factor WHERE user_id = @user_id FOR UPDATE;

-- name: CompleteTwoFactorSetup :execrows
-- CompleteTwoFactorSetup makes the secret of the account's setup in
-- progress its authenticator's, set up now, whose code of the time step
-- last_step the setup accepted, so that the code signs in nowhere.
UPDATE two_factor SET secret = pending_secret, enabled_at = now(), last_step = @last_step, pending_secret = NULL,
    pending_at = NULL
WHERE user_id = @user_id AND pending_secret IS NOT NULL;

-- name: AcceptTwoFactorStep :execrows
-- AcceptTwoFactorStep records that the server accepted the code of the time
-- step step of the account's authenticator, unless it accepted that step's,
-- or a later one's, already, as no code is accepted twice.
UPDATE two_factor SET last_step = @step
WHERE user_id = @user_id AND secret IS NOT NULL AND (last_step IS NULL OR last_step < @step);

-- name: DeleteTwoFactor :one
-- DeleteTwoFactor deletes the account's authenticator and its setup in
-- progress, and its recovery codes, and returns whether it had an
-- authenticator.
WITH deleted AS (
    DELETE FROM two_factor t WHERE t.user_id = @user_id::uuid RETURNING t.secret IS NOT NULL AS enabled
), codes AS (
    DELETE FROM recovery_code r WHERE r.user_id = @user_id::uuid
)
SELECT coalesce(bool_or(enabled), false)::boolean AS enabled FROM deleted;

-- name: DeleteRecoveryCodes :exec
-- DeleteRecoveryCodes deletes the account's recovery codes, used ones too.
DELETE FROM recovery_code WHERE user_id = @user_id;

-- name: InsertRecoveryCodes :exec
-- InsertRecoveryCodes gives the account recovery codes, by their hashes.
INSERT INTO recovery_code (user_id, code_hash) SELECT @user_id, unnest(@code_hashes::bytea[]);

-- name: UseRecoveryCode :execrows
-- UseRecoveryCode marks the account's recovery code whose hash is code_hash
-- used, unless it was used already, which signs in no more.
UPDATE recovery_code SET used_at = now() WHERE user_id = @user_id AND code_hash = @code_hash AND used_at IS NULL;

-- name: InsertLoginChallenge :one
-- InsertLoginChallenge adds the second step of a sign-in of the account,
-- which lasts lifetime, and returns when it ends.
INSERT INTO login_challenge (id, user_id, token_hash, expires_at)
VALUES (@id, @user_id, @token_hash, now() + @lifetime::interval)
RETURNING expires_at;

-- name: LoginChallenge :one
-- LoginChallenge returns the second step of a sign-in whose secret's hash is
-- token_hash, with its account's address and status, whether it has ended,
-- and no row if there is none.
SELECT c.id, c.user_id, u.email::text AS email, u.status, (c.expires_at <= now())::boolean AS expired
FROM login_challenge c JOIN "user" u ON u.id = c.user_id
WHERE c.token_hash = @token_hash;

-- name: LockLoginChallenge :one
-- LockLoginChallenge returns how many wrong codes the second step of a
-- sign-in has been given, and whether it has ended, and locks it until the
-- transaction ends, and no row if it no longer exists.
SELECT failures, (expires_at <= now())::boolean AS expired FROM login_challenge WHERE id = @id FOR UPDATE;

-- name: FailLoginChallenge :exec
-- FailLoginChallenge counts a wrong code given to the second step of a
-- sign-in.
UPDATE login_challenge SET failures = failures + 1 WHERE id = @id;

-- name: DeleteLoginChallenge :exec
-- DeleteLoginChallenge deletes the second step of a sign-in.
DELETE FROM login_challenge WHERE id = @id;

-- name: DeleteLoginChallenges :exec
-- DeleteLoginChallenges deletes the second steps of the account's sign-ins
-- in progress, as a change of its password or of its authenticator does.
DELETE FROM login_challenge WHERE user_id = @user_id;

-- name: DeleteEndedLoginChallenges :execrows
-- DeleteEndedLoginChallenges deletes at most max_rows of the second steps of
-- sign-ins that have ended, which nothing completes any more.
DELETE FROM login_challenge WHERE id IN (
    SELECT id FROM login_challenge WHERE expires_at <= now() ORDER BY expires_at LIMIT @max_rows
);

-- name: DeleteEndedTwoFactorSetups :one
-- DeleteEndedTwoFactorSetups ends the setups of authenticators that began
-- longer than lifetime ago, which no code completes any more, and returns
-- how many it ended: of an account without an authenticator, it deletes the
-- row, and of one with an authenticator, it keeps the authenticator.
WITH cleared AS (
    UPDATE two_factor SET pending_secret = NULL, pending_at = NULL
    WHERE secret IS NOT NULL AND pending_at <= now() - @lifetime::interval
    RETURNING user_id
), deleted AS (
    DELETE FROM two_factor WHERE secret IS NULL AND pending_at <= now() - @lifetime::interval
    RETURNING user_id
)
SELECT ((SELECT count(*) FROM cleared) + (SELECT count(*) FROM deleted))::bigint AS ended;
