-- Account deletion (package account, PRD FR-GDPR-02, plan note N118). The
-- user table has no row-level security, so a transaction of the user's own
-- reads and changes the account's row; the workspaces that the account owns
-- are read and changed in a transaction of each, which the deletion's moves
-- from one to the next (database.Rescope).

-- name: LockAccountForDeletion :one
-- LockAccountForDeletion returns the hash of an active account's password,
-- and locks the account's row until the transaction ends, against every
-- change, a sign-in's start of a session among them (LockPasswordHash), so
-- that no session starts once the deletion has signed the account out, and
-- two requests of the account run one after the other. The lock is FOR NO KEY
-- UPDATE, which lets the foreign keys of other rows check the account
-- meanwhile, as a notification of a mention of it does, so that nothing that
-- names the account waits for the deletion, which may wait for the lock of a
-- workspace.
SELECT password_hash FROM "user" WHERE id = @id AND status = 'active' FOR NO KEY UPDATE;

-- name: RequestAccountDeletion :one
-- RequestAccountDeletion makes the deletion of the active account pending
-- (FR-GDPR-02), which every sign-in, session, and API token refuses at once,
-- as each reads an account whose status is active, until grace has passed,
-- when the hard-deletion job deletes it, unless the user cancels it first
-- (RestoreAccount). It returns when the deletion was requested and when its
-- grace period ends, and no row if the account is not active. It changes
-- neither the account's updated_at, which is when its profile last changed,
-- nor anything else of it.
UPDATE "user" SET status = 'pending_deletion', deleted_at = now(), hard_delete_after = now() + @grace::interval
WHERE id = @id AND status = 'active'
RETURNING deleted_at, hard_delete_after;

-- name: AccountWorkspaces :many
-- AccountWorkspaces returns the workspaces of which a user is a member,
-- whatever their role, in the order of their IDs, through
-- auth_user_memberships, which returns them only to a transaction whose
-- app.user_id is the user (§5.4). The deletion of the user's account locks
-- each, and only then reads the user's role in it (WorkspaceOwnership), so that
-- a role that another owner gives the user meanwhile, which takes the lock of
-- the workspace first, is the role that it reads.
SELECT m.workspace_id::uuid AS workspace_id
FROM auth_user_memberships(@user_id::uuid) m
ORDER BY m.workspace_id;

-- name: LockOwnedWorkspace :one
-- LockOwnedWorkspace returns a workspace, whatever its status, and locks its
-- row until the transaction ends, as LockWorkspace does, which every change of
-- the workspace's owners takes first (package workspace), and so do a
-- cancellation of its deletion and the deletion of another owner's account.
-- Adding a member takes the row FOR SHARE first (ShareWorkspace), which
-- conflicts with this lock. So the owners and the members that an account's
-- deletion counts stay as it counted them until it ends. No row if there is
-- no such workspace.
SELECT id, name, slug, status FROM workspace WHERE id = @id FOR NO KEY UPDATE;

-- name: WorkspaceOwnership :one
-- WorkspaceOwnership returns the user's role in the workspace, or '' if they
-- are no longer a member, how many members the workspace has besides the
-- user, guests included, and how many of them are owners whose accounts are
-- active: the owners that would be left if the user's account were deleted
-- (FR-GDPR-02 AC4). An owner whose account's deletion is pending does not
-- count, nor does one whose account an instance admin suspended, which only
-- an instance admin may make active again (FR-ADMIN-03).
SELECT
    coalesce((SELECT m.role FROM membership m WHERE m.workspace_id = @workspace_id AND m.user_id = @user_id),
        '')::text AS role,
    (SELECT count(*) FROM membership m WHERE m.workspace_id = @workspace_id AND m.user_id <> @user_id)::bigint
        AS other_members,
    (SELECT count(*) FROM membership m JOIN "user" u ON u.id = m.user_id
        WHERE m.workspace_id = @workspace_id AND m.user_id <> @user_id AND m.role = 'owner'
            AND u.status = 'active')::bigint AS other_owners;

-- name: DeleteWorkspaceWithAccount :one
-- DeleteWorkspaceWithAccount makes the deletion of the active or suspended
-- workspace pending with that of the account of its only member, until the
-- account's hard_delete_after, as RequestWorkspaceDeletion does, and names
-- the account, so that the account's cancellation cancels it too. It returns
-- when its grace period ends, and no row if the workspace is neither active
-- nor suspended.
UPDATE workspace SET status = 'pending_deletion', deleted_at = now(), hard_delete_after = @hard_delete_after,
    deleted_with_account = @user_id
WHERE id = @id AND status IN ('active', 'suspended')
RETURNING hard_delete_after;

-- name: LockAccountDeletion :one
-- LockAccountDeletion returns the deletion of an account, pending or taken
-- by the hard-deletion job, with whether its grace period has passed, by the
-- clock as it finds the row, rather than when the transaction began, and
-- locks the row until the transaction ends, so that the job, which takes the
-- account once its grace period has passed (TakeAccountDeletion), waits for a
-- cancellation that locked it before, and then finds it active, and a
-- cancellation that finds the row after the job took it finds it taken. The
-- lock is FOR NO KEY UPDATE, as LockAccountForDeletion's is. It also returns
-- whether an instance admin deleted the account, which only an instance admin
-- may then cancel (FR-ADMIN-03). No row if the account's deletion is neither.
SELECT id, email, locale, status, deleted_at, hard_delete_after,
    (status = 'pending_deletion' AND hard_delete_after > clock_timestamp())::boolean AS cancellable,
    deleted_by_instance_admin
FROM "user" WHERE id = @id AND status IN ('pending_deletion', 'deleted')
FOR NO KEY UPDATE;

-- name: RestoreAccount :exec
-- RestoreAccount cancels the pending deletion of an account, which
-- LockAccountDeletion locked, and makes it what it was, with everything that
-- it held but its sessions, which the deletion revoked (FR-GDPR-02 AC3):
-- active again, or suspended, if an instance admin suspended it and has not
-- lifted the suspension (FR-ADMIN-03).
UPDATE "user" SET status = CASE WHEN suspended_at IS NULL THEN 'active' ELSE 'suspended' END,
    deleted_at = NULL, hard_delete_after = NULL, deleted_by_instance_admin = false
WHERE id = @id AND status = 'pending_deletion';

-- name: WorkspacesDeletedWithAccount :many
-- WorkspacesDeletedWithAccount returns the workspaces whose deletion is
-- pending with that of the account, in the order of their IDs.
SELECT id FROM workspace WHERE deleted_with_account = @user_id AND status = 'pending_deletion' ORDER BY id;

-- name: LockWorkspaceDeletedWithAccount :one
-- LockWorkspaceDeletedWithAccount returns a workspace whose deletion is
-- pending with that of the account, and locks its row until the transaction
-- ends, as LockDeletedWorkspace does. Its grace period is the account's, which
-- the account's cancellation checks, and the hard-deletion job takes no such
-- workspace while the account's deletion is pending (TakeWorkspaceDeletion).
SELECT id, name, slug, settings, created_at, updated_at FROM workspace
WHERE id = @id AND deleted_with_account = @user_id AND status = 'pending_deletion'
FOR NO KEY UPDATE;

-- name: DueAccountDeletions :many
-- DueAccountDeletions returns the accounts whose deletion is pending and whose
-- grace period has passed, and those that the hard-deletion job has taken and
-- not yet deleted, which it deletes, those that have waited longest first, but
-- those of tried, which the job's run has tried already.
SELECT id FROM "user"
WHERE (status = 'deleted' OR (status = 'pending_deletion' AND hard_delete_after <= now()))
    AND id <> ALL (@tried::uuid[])
ORDER BY hard_delete_after, id
LIMIT @max_rows;

-- name: TakeAccountDeletion :execrows
-- TakeAccountDeletion takes the account whose deletion is pending and whose
-- grace period has passed for the hard-deletion job, before the job deletes
-- any of its files, by setting its status to deleted, which no cancellation
-- undoes (LockAccountDeletion), and which waits for a cancellation that holds
-- the row, and then finds it active. It reports no row if the account's
-- deletion is not pending, as once the user cancelled it, or the job took it
-- already, which the job then goes on deleting.
UPDATE "user" SET status = 'deleted'
WHERE id = @id AND status = 'pending_deletion' AND hard_delete_after <= clock_timestamp();

-- name: TakenAccountDeletion :one
-- TakenAccountDeletion reports whether the hard-deletion job has taken the
-- account, whose files and row it then deletes.
SELECT (status = 'deleted')::boolean FROM "user" WHERE id = @id;

-- name: PersonalDataExportsOfAccount :many
-- PersonalDataExportsOfAccount returns the IDs of every export of the
-- account, whatever its time, in the order of their IDs, whose files the
-- account's hard deletion deletes.
SELECT id FROM personal_data_export WHERE user_id = @user_id ORDER BY id;

-- name: AccountDeletionKey :one
-- AccountDeletionKey returns the key that signs the links that cancel an
-- account's deletion (migration 00044).
SELECT key FROM instance_key WHERE name = 'account_deletion';
