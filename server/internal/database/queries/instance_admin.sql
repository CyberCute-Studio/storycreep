-- The instance admin screens (PRD FR-ADMIN-03, plan item 114, note N121): the
-- lists of the instance's accounts and workspaces, and their suspension,
-- deletion, and restoration by an instance admin (packages account and
-- workspace). "user" and workspace span workspaces and have no row-level
-- security (§5.4), so these name rows by ID, in a transaction of the admin's
-- own; the counts of what the workspaces hold come through the maintenance
-- path instead (package maintenance).

-- name: AdminUsers :many
-- AdminUsers returns at most max_rows of the instance's accounts, but the
-- tombstones of the hard deletion and the accounts of imported identities,
-- which no one signs in as: those whose email address or display name holds
-- query, in any case, if it is not empty, and whose status is status, if it
-- is not empty, in the order of their IDs, after the account after, or from
-- the first if after is null, each with when the latest used of the sessions
-- that the server still keeps of it was last used: signing out deletes a
-- session, and the session cleanup one that has ended, so null says that the
-- account holds no session, not that it was never used; and whether it has
-- two-factor authentication (PRD FR-AUTH-06), which an admin may turn off.
SELECT u.id, u.email::text AS email, u.display_name, u.status, u.is_instance_admin, u.email_verified_at,
    u.created_at, u.suspended_at, u.deleted_at, u.hard_delete_after,
    (SELECT max(s.last_seen_at) FROM session s WHERE s.user_id = u.id)::timestamptz AS last_seen_at,
    EXISTS (SELECT FROM two_factor t WHERE t.user_id = u.id AND t.secret IS NOT NULL)::boolean AS two_factor
FROM "user" u
WHERE u.status IN ('active', 'suspended', 'pending_deletion')
    AND (@query::text = '' OR strpos(lower(u.email::text), lower(@query::text)) > 0
        OR strpos(lower(u.display_name), lower(@query::text)) > 0)
    AND (@status::text = '' OR u.status = @status::text)
    AND (sqlc.narg(after)::uuid IS NULL OR u.id > sqlc.narg(after)::uuid)
ORDER BY u.id
LIMIT @max_rows;

-- name: AdminUser :one
-- AdminUser returns an account as AdminUsers does, and no row if it does not
-- exist, or is a tombstone or an imported identity's.
SELECT u.id, u.email::text AS email, u.display_name, u.status, u.is_instance_admin, u.email_verified_at,
    u.created_at, u.suspended_at, u.deleted_at, u.hard_delete_after,
    (SELECT max(s.last_seen_at) FROM session s WHERE s.user_id = u.id)::timestamptz AS last_seen_at,
    EXISTS (SELECT FROM two_factor t WHERE t.user_id = u.id AND t.secret IS NOT NULL)::boolean AS two_factor
FROM "user" u
WHERE u.id = @id AND u.status IN ('active', 'suspended', 'pending_deletion');

-- name: LockAdminUser :one
-- LockAdminUser returns the status of an account that an instance admin may
-- act on, when it was suspended, and whether an instance admin deleted it,
-- and locks its row against changes until the transaction ends, as
-- LockAccountForDeletion does, and no row if it does not exist, is a
-- tombstone or an imported identity's, or its deletion is due, by the clock
-- as it finds the row, as the hard deletion takes such an account, which
-- nothing cancels (TakeAccountDeletion).
SELECT status, suspended_at, deleted_by_instance_admin FROM "user"
WHERE id = @id AND (status IN ('active', 'suspended')
    OR (status = 'pending_deletion' AND hard_delete_after > clock_timestamp()))
FOR NO KEY UPDATE;

-- name: ShareInstanceAdmin :one
-- ShareInstanceAdmin is InstanceAdmin, and locks the active account's row FOR
-- SHARE until the transaction ends, so that an instance admin's change of an
-- account, which locks the account's row FOR NO KEY UPDATE (LockAdminUser),
-- and a change of the admin's own account at once, as two admins' suspension
-- of each other, wait for each other: the second then finds its admin no
-- longer active. An operation that an instance admin's access to every
-- workspace authorises takes it too, so that making the account no longer an
-- instance admin waits for the operation (package workspace). No row if the
-- account is not active.
SELECT is_instance_admin FROM "user" WHERE id = @id AND status = 'active' FOR SHARE;

-- name: SuspendUser :exec
-- SuspendUser suspends an account that LockAdminUser locked: an active one
-- becomes suspended, and one whose deletion is pending is suspended once the
-- deletion is cancelled.
UPDATE "user" SET suspended_at = now(), updated_at = now(),
    status = CASE WHEN status = 'active' THEN 'suspended' ELSE status END
WHERE id = @id AND status IN ('active', 'pending_deletion') AND suspended_at IS NULL;

-- name: UnsuspendUser :exec
-- UnsuspendUser lifts the suspension of an account that LockAdminUser locked:
-- a suspended one becomes active, and one whose deletion is pending is active
-- once the deletion is cancelled.
UPDATE "user" SET suspended_at = NULL, updated_at = now(),
    status = CASE WHEN status = 'suspended' THEN 'active' ELSE status END
WHERE id = @id AND suspended_at IS NOT NULL;

-- name: AdminRequestAccountDeletion :one
-- AdminRequestAccountDeletion is RequestAccountDeletion for an instance
-- admin, of an account that is active or suspended, whose suspended_at stays,
-- and which only an instance admin may cancel, and makes a deletion that is
-- pending already, as its user's, the admins' alone to cancel, keeping its
-- times, so that its user's link no longer cancels it. It returns the
-- deletion's times, and no row if its deletion's grace period has passed.
UPDATE "user" SET deleted_by_instance_admin = true,
    deleted_at = CASE WHEN status = 'pending_deletion' THEN deleted_at ELSE now() END,
    hard_delete_after = CASE WHEN status = 'pending_deletion' THEN hard_delete_after
        ELSE now() + @grace::interval END,
    status = 'pending_deletion'
WHERE id = @id AND (status IN ('active', 'suspended')
    OR (status = 'pending_deletion' AND hard_delete_after > clock_timestamp()))
RETURNING deleted_at, hard_delete_after;

-- name: AdminWorkspaces :many
-- AdminWorkspaces returns at most max_rows of the instance's workspaces:
-- those whose name or slug holds query, in any case, if it is not empty, and
-- whose status is status, if it is not empty, in the order of their IDs,
-- after the workspace after, or from the first if after is null.
SELECT w.id, w.name, w.slug, w.status, w.plan_key, w.created_at, w.suspended_at, w.deleted_at,
    w.hard_delete_after, w.deleted_by_instance_admin, (w.deleted_with_account IS NOT NULL)::boolean AS with_account
FROM workspace w
WHERE (@query::text = '' OR strpos(lower(w.name), lower(@query::text)) > 0
        OR strpos(lower(w.slug), lower(@query::text)) > 0)
    AND (@status::text = '' OR w.status = @status::text)
    AND (sqlc.narg(after)::uuid IS NULL OR w.id > sqlc.narg(after)::uuid)
ORDER BY w.id
LIMIT @max_rows;

-- name: LockAdminWorkspace :one
-- LockAdminWorkspace returns a workspace as AdminWorkspaces does, and locks
-- its row as LockWorkspace does, which every change of its owners and of its
-- settings takes first, and no row if it does not exist, or its deletion is
-- due, by the clock as it finds the row, as LockWorkspaceRetention passes
-- over such a row, which nothing cancels, and whose hard deletion holds the
-- row for as long as its cascade takes, minutes of a large workspace
-- (maintenance.DB.PurgeWorkspace), rather than wait for it.
SELECT w.id, w.name, w.slug, w.status, w.plan_key, w.created_at, w.suspended_at, w.deleted_at,
    w.hard_delete_after, w.deleted_by_instance_admin, (w.deleted_with_account IS NOT NULL)::boolean AS with_account
FROM workspace w WHERE w.id = @id AND (w.status <> 'pending_deletion' OR w.hard_delete_after > clock_timestamp())
FOR NO KEY UPDATE;

-- name: SuspendWorkspace :exec
-- SuspendWorkspace suspends a workspace that LockAdminWorkspace locked: an
-- active one becomes suspended, and one whose deletion is pending is
-- suspended once the deletion is cancelled.
UPDATE workspace SET suspended_at = now(),
    status = CASE WHEN status = 'active' THEN 'suspended' ELSE status END
WHERE id = @id AND suspended_at IS NULL;

-- name: UnsuspendWorkspace :exec
-- UnsuspendWorkspace lifts the suspension of a workspace that
-- LockAdminWorkspace locked: a suspended one becomes active, and one whose
-- deletion is pending is active once the deletion is cancelled.
UPDATE workspace SET suspended_at = NULL,
    status = CASE WHEN status = 'suspended' THEN 'active' ELSE status END
WHERE id = @id AND suspended_at IS NOT NULL;

-- name: AdminWorkspace :one
-- AdminWorkspace returns a workspace as AdminWorkspaces does, whatever its
-- status, as an instance admin's change, which LockAdminWorkspace locked it
-- for, left it, and no row if it does not exist.
SELECT w.id, w.name, w.slug, w.status, w.plan_key, w.created_at, w.suspended_at, w.deleted_at,
    w.hard_delete_after, w.deleted_by_instance_admin, (w.deleted_with_account IS NOT NULL)::boolean AS with_account
FROM workspace w WHERE w.id = @id;

-- name: WorkspaceKeepsOwner :one
-- WorkspaceKeepsOwner reports whether the workspace has an owner whose
-- account is active or suspended: one whose deletion is not pending, which
-- the account's hard deletion would remove (FR-GDPR-02). A cancellation of a
-- workspace's deletion, an instance admin's, which LockAdminWorkspace locked,
-- or an owner's (FR-TEN-05), which LockDeletedWorkspace locked, as
-- the deletion of an owner's account locks it before it reads the owner's
-- role (LockOwnedWorkspace), reads it, so that a workspace that its owners
-- deleted before their own accounts is not restored to be left without an
-- owner, or a member, once those accounts are deleted (FR-ADMIN-03).
SELECT EXISTS (SELECT FROM membership m JOIN "user" u ON u.id = m.user_id
    WHERE m.workspace_id = @workspace_id AND m.role = 'owner'
        AND u.status IN ('active', 'suspended'))::boolean AS keeps_owner;

-- name: AdminDeleteWorkspace :one
-- AdminDeleteWorkspace makes the deletion of a workspace that is active or
-- suspended pending, as RequestWorkspaceDeletion does, by an instance admin,
-- whom alone it leaves the deletion to cancel, and makes a deletion that is
-- pending already the admin's to cancel alone, keeping its times. It returns
-- the deletion's times, and no row if its deletion's grace period has passed.
UPDATE workspace SET deleted_by_instance_admin = true,
    deleted_at = CASE WHEN status = 'pending_deletion' THEN deleted_at ELSE now() END,
    hard_delete_after = CASE WHEN status = 'pending_deletion' THEN hard_delete_after
        ELSE now() + @grace::interval END,
    status = 'pending_deletion'
WHERE id = @id AND (status IN ('active', 'suspended') OR hard_delete_after > clock_timestamp())
RETURNING deleted_at, hard_delete_after;

-- name: AdminOverview :one
-- AdminOverview returns what the instance admin screens' overview reads of
-- the tables that span workspaces: how many accounts and workspaces have
-- each status, but the tombstones of the hard deletion and the accounts of
-- imported identities, when the last backup was taken, and PostgreSQL's
-- version.
SELECT
    count(*) FILTER (WHERE u.status = 'active')::bigint AS active_users,
    count(*) FILTER (WHERE u.status = 'suspended')::bigint AS suspended_users,
    count(*) FILTER (WHERE u.status = 'pending_deletion')::bigint AS deleted_users,
    (SELECT count(*) FROM workspace w WHERE w.status = 'active')::bigint AS active_workspaces,
    (SELECT count(*) FROM workspace w WHERE w.status = 'suspended')::bigint AS suspended_workspaces,
    (SELECT count(*) FROM workspace w WHERE w.status = 'pending_deletion')::bigint AS deleted_workspaces,
    (SELECT i.last_backup_at FROM instance i)::timestamptz AS last_backup_at,
    current_setting('server_version')::text AS postgres_version
FROM "user" u;
