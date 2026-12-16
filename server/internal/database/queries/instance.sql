-- First-run setup (package setup, PRD FR-ADMIN-02) and the signup policy that
-- it chose (package account, FR-AUTH-01). The instance table has exactly one
-- row, which spans workspaces and has no row-level security.

-- name: InstanceSetup :one
-- InstanceSetup returns whether first-run setup has completed, and the
-- signup policy that it chose, or null if it chose none.
SELECT (setup_completed_at IS NOT NULL)::boolean AS setup_completed, signup_policy FROM instance;

-- name: InstanceOffer :one
-- InstanceOffer returns what the instance offers before anyone signs in
-- (package account): InstanceSetup's columns, and whether first-run setup
-- chose an SMTP server.
SELECT (setup_completed_at IS NOT NULL)::boolean AS setup_completed, signup_policy,
    (smtp_host IS NOT NULL)::boolean AS smtp_chosen
FROM instance;

-- name: LockInstanceSetup :one
-- LockInstanceSetup is InstanceSetup, and locks the row until the
-- transaction ends, so that of two setups at once, the second waits for the
-- first, and then finds setup completed (FR-ADMIN-02 AC3).
SELECT (setup_completed_at IS NOT NULL)::boolean AS setup_completed, signup_policy FROM instance FOR UPDATE;

-- name: CompleteSetup :exec
-- CompleteSetup marks first-run setup completed, with the signup policy, the
-- SMTP settings, and the bucket of the assets' files that it chose, the
-- settings of each all null if it chose none.
UPDATE instance SET setup_completed_at = now(), signup_policy = @signup_policy, smtp_host = @smtp_host,
    smtp_port = @smtp_port, smtp_security = @smtp_security, smtp_username = @smtp_username,
    smtp_password = @smtp_password, smtp_from = @smtp_from, s3_host = @s3_host, s3_port = @s3_port,
    s3_security = @s3_security, s3_bucket = @s3_bucket, s3_region = @s3_region,
    s3_access_key_id = @s3_access_key_id, s3_secret_access_key = @s3_secret_access_key, updated_at = now();

-- name: InstanceSMTP :one
-- InstanceSMTP returns the SMTP settings that first-run setup chose (package
-- email), whose host is null if it chose none.
SELECT smtp_host, smtp_port, smtp_security, smtp_username, smtp_password, smtp_from FROM instance;

-- name: InstanceS3 :one
-- InstanceS3 returns whether first-run setup has completed, and the bucket
-- that it chose for the files of the assets (package asset), whose host is
-- null if it chose none.
SELECT (setup_completed_at IS NOT NULL)::boolean AS setup_completed, s3_host, s3_port, s3_security, s3_bucket,
    s3_region, s3_access_key_id, s3_secret_access_key
FROM instance;

-- name: DatabaseIdentity :one
-- DatabaseIdentity returns what tells the database apart from a copy of it,
-- which the orphan reconciliation of the assets' blobs names the store's
-- owner with (package asset): the system identifier of its server's cluster,
-- which initdb picks anew for each cluster, and the database's object ID,
-- which each database of a cluster has of its own. So a backup restored with
-- pg_restore, into another server or into another database of the same
-- one, has another identity, and a copy of the cluster's files, as a
-- snapshot of its volume, or a replica of it, has the same, which the claim
-- of the store tells apart once the two have written it (StoreClaim). Every
-- login may call pg_control_system(), which PostgreSQL grants to PUBLIC.
SELECT ((SELECT c.system_identifier FROM pg_catalog.pg_control_system() c)::text || '/' || d.oid::text)::text AS identity
FROM pg_catalog.pg_database d
WHERE d.datname = current_database();

-- name: StoreClaim :one
-- StoreClaim returns the tokens that the orphan reconciliation of the
-- assets' blobs last wrote, with the database's identity, to the store's
-- owner blob (package asset), the last and the one before, and when it last
-- found there a token of the same identity that this database did not
-- write, as a copy of its cluster's files writes, or null.
SELECT asset_store_claim, asset_store_claim_previous, asset_store_conflict_at FROM instance;

-- name: LockStoreClaim :exec
-- LockStoreClaim takes the transaction-scoped advisory lock of the claim of
-- the store (database.StoreClaimLock) until the transaction ends, so that
-- of two runs of the reconciliation that claim the store at once, the
-- second reads the claim that the first recorded (StoreClaim) once the
-- first has ended, while it asks the store for its owner blob, rather than
-- a lock of the instance's row, which first-run setup would wait for.
SELECT pg_advisory_xact_lock(@class::integer, 0);

-- name: SetStoreClaim :exec
-- SetStoreClaim records the token that the orphan reconciliation writes to
-- the store's owner blob next, as the last, and the last as the one before,
-- and when it last found a copy's token there, or null.
UPDATE instance SET asset_store_claim_previous = asset_store_claim, asset_store_claim = @claim::text,
    asset_store_conflict_at = sqlc.narg(conflict_at)::timestamptz;

-- name: SetupCodeKey :one
-- SetupCodeKey returns the key that the setup code is made of.
SELECT key FROM instance_key WHERE name = 'setup_code';

-- name: LastBackup :one
-- LastBackup returns when the instance's last backup was taken, as the time
-- of the snapshot of the database that its archive holds, or null if none was
-- (package backup), as `storycreep doctor` reads it, also in a database that
-- has not applied the migration that adds the column yet, as one whose
-- server of a new version failed before it migrated, whose row's JSON then
-- lacks it.
SELECT (to_jsonb(i) ->> 'last_backup_at')::timestamptz AS last_backup_at FROM instance i;

-- name: SetLastBackup :exec
-- SetLastBackup records when the instance's last backup was taken: by
-- `storycreep backup` once its archive is whole, and by `storycreep restore`
-- as the restored archive's time, over the restored row's, which an earlier
-- backup recorded (package backup), both as the admin login. It never moves
-- the time back, as a backup whose archive took longer to be whole than a
-- later one's would.
UPDATE instance SET last_backup_at = greatest(last_backup_at, @taken_at::timestamptz);

-- name: ClaimRestoredStore :exec
-- ClaimRestoredStore records the token that `storycreep restore` writes to
-- the store's owner blob, with the restored database's identity, as the last
-- of the orphan reconciliation's claim (package asset), with none before it
-- and no copy found, in place of the claim that the backed-up database had
-- recorded, which named another store's blob, or this one's at another time.
UPDATE instance SET asset_store_claim = @claim::text, asset_store_claim_previous = NULL,
    asset_store_conflict_at = NULL;

-- name: InstanceAdminAccess :one
-- InstanceAdminAccess returns the InstanceAdminAccess capability that a
-- server of the instance last started with, or null if none has recorded it
-- (package workspace).
SELECT instance_admin_access FROM instance;

-- name: SetInstanceAdminAccess :exec
-- SetInstanceAdminAccess records the InstanceAdminAccess capability that a
-- server starts with.
UPDATE instance SET instance_admin_access = @enabled, updated_at = now();

-- name: InstanceAdmins :many
-- InstanceAdmins returns the accounts that are instance admins, whatever
-- their status, in the order of their IDs.
SELECT id FROM "user" WHERE is_instance_admin ORDER BY id;
