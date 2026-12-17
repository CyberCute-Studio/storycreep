-- Workspaces and their memberships (package workspace, PRD FR-TEN-01, §5.5).
-- The workspace table spans workspaces and has no row-level security, so its
-- queries name the workspace by ID; membership is a tenant table, which a
-- transaction of the workspace reads. A workspace whose deletion is pending
-- is found by none of them (FR-TEN-05).

-- name: InsertWorkspace :execrows
-- InsertWorkspace adds a workspace, unless another workspace has its slug,
-- which it reports as no row, without failing the transaction, so that the
-- caller can try another slug in it.
INSERT INTO workspace (id, name, slug, plan_key, settings)
VALUES (@id, @name, @slug, @plan_key, @settings)
ON CONFLICT (slug) DO NOTHING;

-- name: ClaimPersonalWorkspace :one
-- ClaimPersonalWorkspace marks that the active account's sign-in gives it its
-- personal workspace, and returns its display name, which names the
-- workspace. It returns no row if the account has had one already, or is not
-- active, or, if require_verified is set, has not verified its email address
-- (FR-AUTH-03). Of two sign-ins at once, the second waits for the first's
-- transaction, and then finds the mark set.
UPDATE "user" SET personal_workspace_created_at = now(), updated_at = now()
WHERE id = @id AND personal_workspace_created_at IS NULL AND status = 'active'
    AND (email_verified_at IS NOT NULL OR NOT @require_verified::boolean)
RETURNING display_name;

-- name: InstanceAdmin :one
-- InstanceAdmin returns whether the active account is an instance admin, and
-- no row if the account is not active.
SELECT is_instance_admin FROM "user" WHERE id = @id AND status = 'active';

-- name: ShareActiveAccount :one
-- ShareActiveAccount returns an active account's ID, and locks its row FOR
-- SHARE until the transaction ends, as creating a workspace does first for
-- its owner, so that the creation and the deletion of the account, which
-- locks the row FOR NO KEY UPDATE before it lists the account's workspaces,
-- wait for each other (PRD FR-GDPR-02): the deletion finds the workspace, or
-- the creation finds the account's deletion pending. No row if the account
-- is not active.
SELECT id FROM "user" WHERE id = @id AND status = 'active' FOR SHARE;

-- name: WorkspacesAfter :many
-- WorkspacesAfter returns the IDs of the instance's workspaces, whatever
-- their status, in the order of their IDs, after the workspace after, or from
-- the first if after is null, for work that goes through every workspace,
-- each in a transaction of its own.
SELECT id FROM workspace
WHERE sqlc.narg(after)::uuid IS NULL OR id > sqlc.narg(after)::uuid
ORDER BY id
LIMIT @max_rows;

-- name: Workspace :one
-- Workspace returns a workspace.
SELECT id, name, slug, settings, created_at, updated_at FROM workspace WHERE id = @id AND status = 'active';

-- name: WorkspacePlan :one
-- WorkspacePlan returns the plan of a workspace, which sets its limits and
-- features while entitlements are enforced (package entitlements, PRD
-- FR-ENT-01).
SELECT plan_key FROM workspace WHERE id = @id AND status = 'active';

-- name: LockWorkspace :one
-- LockWorkspace returns a workspace, and locks its row against changes until
-- the transaction ends, so that the transaction can change it from what it
-- read. The lock is FOR NO KEY UPDATE, which lets the foreign keys of the
-- workspace's other rows check the workspace meanwhile, so that adding a
-- project to it waits only for a change of the slug, whose unique index
-- makes PostgreSQL lock the row FOR UPDATE. Adding a member waits for it
-- (ShareWorkspace).
SELECT id, name, slug, settings, created_at, updated_at FROM workspace WHERE id = @id AND status = 'active'
FOR NO KEY UPDATE;

-- name: ShareWorkspace :one
-- ShareWorkspace returns an active workspace's ID, and locks its row FOR
-- SHARE until the transaction ends, as adding a member does first (package
-- workspace), and accepting an invitation before it locks the invitation
-- (package invite). The lock waits for a transaction that locked the row
-- first, as a change of its members does (LockWorkspace), and the deletion
-- of an account that counts its members (LockOwnedWorkspace), which waits
-- for it in turn, so that the deletion counts every member that joins before
-- it commits, and refuses a sole owner whose workspace someone joined
-- meanwhile (PRD FR-GDPR-02 AC4); memberships added at once take it
-- together. No row if the workspace is not active, as once a deletion that
-- held the lock has made its deletion pending.
SELECT id FROM workspace WHERE id = @id AND status = 'active' FOR SHARE;

-- name: MembershipRole :one
-- MembershipRole returns the role of a user's membership of the workspace,
-- and whether the workspace requires two-factor authentication of its
-- members, which the user has not set up (PRD FR-AUTH-06 AC3), and no row if
-- the user is not a member.
SELECT m.role,
    (coalesce((SELECT (w.settings -> 'two_factor_required') = 'true'::jsonb FROM workspace w
        WHERE w.id = m.workspace_id), false)
        AND NOT EXISTS (SELECT FROM two_factor t WHERE t.user_id = m.user_id AND t.secret IS NOT NULL))::boolean
        AS two_factor_missing
FROM membership m WHERE m.workspace_id = @workspace_id AND m.user_id = @user_id;

-- name: LockMembershipRole :one
-- LockMembershipRole is MembershipRole, and locks the membership against
-- changes until the transaction ends, so that a change of the role, or the
-- membership's removal, waits for the operation that the role authorised.
SELECT m.role,
    (coalesce((SELECT (w.settings -> 'two_factor_required') = 'true'::jsonb FROM workspace w
        WHERE w.id = m.workspace_id), false)
        AND NOT EXISTS (SELECT FROM two_factor t WHERE t.user_id = m.user_id AND t.secret IS NOT NULL))::boolean
        AS two_factor_missing
FROM membership m WHERE m.workspace_id = @workspace_id AND m.user_id = @user_id FOR SHARE;

-- name: UpdateWorkspace :one
-- UpdateWorkspace replaces a workspace's name and slug, and of its settings,
-- its default locale, unless default_locale is null, which leaves the one
-- that they hold as it is, even one that the server has no catalog for, and
-- each retention setting that retention, an object of them, sets, and
-- whether it requires two-factor authentication of its members, unless
-- two_factor_required is null, keeping the rest of its settings, its other
-- retention settings among them, those that this release does not know too,
-- as a later one may have stored, and returns when it changed. Retention
-- settings that are not an object, as no code writes, are replaced with
-- those that retention sets.
UPDATE workspace SET
    name = @name,
    slug = @slug,
    settings = settings
        || CASE WHEN sqlc.narg(default_locale)::text IS NULL THEN '{}'::jsonb
            ELSE jsonb_build_object('default_locale', sqlc.narg(default_locale)::text) END
        || CASE WHEN sqlc.narg(two_factor_required)::boolean IS NULL THEN '{}'::jsonb
            ELSE jsonb_build_object('two_factor_required', sqlc.narg(two_factor_required)::boolean) END
        || jsonb_build_object('retention', CASE WHEN jsonb_typeof(settings -> 'retention') = 'object'
            THEN settings -> 'retention' ELSE '{}'::jsonb END || @retention::jsonb),
    updated_at = now()
WHERE id = @id
RETURNING updated_at;

-- name: WorkspaceRetention :one
-- WorkspaceRetention returns the retention settings that a workspace's
-- settings hold, whatever its status (package retention), and null if they
-- hold none.
SELECT (settings -> 'retention')::jsonb AS retention FROM workspace WHERE id = @id;

-- name: LockWorkspaceRetention :one
-- LockWorkspaceRetention is WorkspaceRetention, of a workspace that is
-- active or suspended, as an instance admin's suspension pauses no retention
-- (FR-ADMIN-03), or whose deletion's grace period has not passed, by the clock as it
-- finds the row, and locks the workspace's row FOR SHARE until the
-- transaction ends, which a change of the settings, which locks the row FOR
-- NO KEY UPDATE first (LockWorkspace), waits for, or which waits for the
-- change to end, and then reads what it committed, as it does for a
-- cancellation of the deletion, which may come before a change
-- (LockDeletedWorkspace). The foreign keys of the workspace's other rows, as
-- a batch's, check it meanwhile, and adding a member, which locks it FOR
-- SHARE too (ShareWorkspace), does not wait for it. No row if the workspace
-- no longer exists, or its deletion is due, which nothing cancels, so that
-- its settings no longer change, and whose hard deletion deletes every row
-- of it, holding the workspace's row FOR UPDATE for as long as its cascade
-- takes, minutes of a large workspace (maintenance.DB.PurgeWorkspace): such
-- a row it passes over, rather than wait for it.
SELECT (settings -> 'retention')::jsonb AS retention FROM workspace
WHERE id = @id AND (status IN ('active', 'suspended') OR hard_delete_after > clock_timestamp())
FOR SHARE;

-- name: UserWorkspaces :many
-- UserWorkspaces returns the workspaces that a user is a member of, with
-- each membership, in the order of the workspaces' IDs, after the workspace
-- after, or from the first if after is null, and only the workspace
-- only_workspace if it is not null, as for an API token, which acts in its
-- own alone. It reads the memberships through auth_user_memberships, which
-- returns them only to a transaction whose app.user_id is the user (§5.4).
SELECT
    m.membership_id::uuid AS membership_id, m.role::text AS role,
    w.id, w.name, w.slug, w.settings, w.created_at, w.updated_at
FROM auth_user_memberships(@user_id::uuid) m
JOIN workspace w ON w.id = m.workspace_id
WHERE w.status = 'active'
    AND (sqlc.narg(after)::uuid IS NULL OR w.id > sqlc.narg(after)::uuid)
    AND (sqlc.narg(only_workspace)::uuid IS NULL OR w.id = sqlc.narg(only_workspace)::uuid)
ORDER BY w.id
LIMIT @max_rows;

-- name: WorkspaceBySlug :one
-- WorkspaceBySlug returns the ID of the workspace with the slug, for the
-- commands of the operator (package cli).
SELECT id FROM workspace WHERE slug = @slug AND status = 'active';

-- name: LockMembership :one
-- LockMembership returns a user's membership of the workspace, and locks it
-- against changes until the transaction ends, and no row if the user is not
-- a member.
SELECT id, role FROM membership WHERE workspace_id = @workspace_id AND user_id = @user_id FOR UPDATE;

-- name: UpdateMembershipRole :exec
-- UpdateMembershipRole changes the role of a membership of the workspace.
UPDATE membership SET role = @role, updated_at = now() WHERE workspace_id = @workspace_id AND id = @id;

-- name: WorkspaceMembers :many
-- WorkspaceMembers returns the memberships of the workspace, guests' included,
-- with each member's display name and email address, in the order of the
-- memberships' IDs, after the membership after, or from the first if after
-- is null.
SELECT m.id, m.user_id, m.role, m.joined_at, u.display_name, u.email::text AS email
FROM membership m
JOIN "user" u ON u.id = m.user_id
WHERE m.workspace_id = @workspace_id
    AND (sqlc.narg(after)::uuid IS NULL OR m.id > sqlc.narg(after)::uuid)
ORDER BY m.id
LIMIT @max_rows;

-- name: LockMembershipByID :one
-- LockMembershipByID returns the member and the role of a membership of the
-- workspace, and locks it against changes until the transaction ends, and no
-- row if the workspace has no such membership.
SELECT user_id, role FROM membership WHERE workspace_id = @workspace_id AND id = @id FOR UPDATE;

-- name: WorkspaceMember :one
-- WorkspaceMember returns a membership of the workspace, with its member's
-- display name and email address, as WorkspaceMembers does, and no row if the
-- workspace has no such membership.
SELECT m.id, m.user_id, m.role, m.joined_at, u.display_name, u.email::text AS email
FROM membership m
JOIN "user" u ON u.id = m.user_id
WHERE m.workspace_id = @workspace_id AND m.id = @id;

-- name: CountOtherOwners :one
-- CountOtherOwners returns how many owners the workspace has, besides the
-- membership id, whose accounts are active: the owners that would be left
-- for the rule that a workspace keeps an owner (PRD FR-TEN-02 AC2) if that
-- membership were no longer an owner's. An owner whose account's deletion is
-- pending does not count (FR-GDPR-02 AC4), nor does one whose account an
-- instance admin suspended (FR-ADMIN-03).
SELECT count(*) FROM membership m JOIN "user" u ON u.id = m.user_id
WHERE m.workspace_id = @workspace_id AND m.role = 'owner' AND u.status = 'active' AND m.id <> @id;

-- name: MemberAccountActive :one
-- MemberAccountActive reports whether the account of a membership of the
-- workspace is active: neither suspended by an instance admin (FR-ADMIN-03)
-- nor pending deletion (FR-GDPR-02), as CountOtherOwners counts an owner.
-- No row if the workspace has no such membership. A transfer of the
-- workspace's ownership reads it of the member who would take it over
-- (FR-TEN-06), once it holds the lock of the workspace, which the deletion of
-- the member's account takes before it counts the workspace's owners
-- (LockOwnedWorkspace).
SELECT (u.status = 'active')::boolean AS active
FROM membership m JOIN "user" u ON u.id = m.user_id
WHERE m.workspace_id = @workspace_id AND m.id = @id;

-- name: DeleteMembership :exec
-- DeleteMembership removes a membership of the workspace, and with it the
-- membership's project grants.
DELETE FROM membership WHERE workspace_id = @workspace_id AND id = @id;

-- name: JoinWorkspace :execrows
-- JoinWorkspace makes a user a member of the workspace with a role, invited
-- by the user invited_by, or by nobody if it is null, as the workspace's
-- owner is, unless the user is a member already, which it reports as no row,
-- without failing the transaction. Package workspace adds every membership
-- with it, where it checks the members limit (FR-ENT-01).
INSERT INTO membership (id, workspace_id, user_id, role, invited_by)
VALUES (@id, @workspace_id, @user_id, @role, @invited_by)
ON CONFLICT (user_id, workspace_id) DO NOTHING;

-- name: MembershipOf :one
-- MembershipOf returns a user's membership of the workspace, with whether the
-- workspace requires two-factor authentication of its members, which the
-- user has not set up (PRD FR-AUTH-06 AC3), and no row if the user is not a
-- member.
SELECT m.id, m.role,
    (coalesce((SELECT (w.settings -> 'two_factor_required') = 'true'::jsonb FROM workspace w
        WHERE w.id = m.workspace_id), false)
        AND NOT EXISTS (SELECT FROM two_factor t WHERE t.user_id = m.user_id AND t.secret IS NOT NULL))::boolean
        AS two_factor_missing
FROM membership m WHERE m.workspace_id = @workspace_id AND m.user_id = @user_id;

-- name: RequestWorkspaceDeletion :one
-- RequestWorkspaceDeletion makes the deletion of the active workspace pending
-- (PRD FR-TEN-05), which blocks every access to it at once, as every query
-- that finds a workspace for a request reads only an active one (AC1), until
-- grace has passed, when the hard-deletion job deletes it, unless an owner
-- cancels the deletion first (RestoreWorkspace). It returns when the deletion
-- was requested and when its grace period ends, and no row if the workspace
-- is not active.
UPDATE workspace SET status = 'pending_deletion', deleted_at = now(), hard_delete_after = now() + @grace::interval
WHERE id = @id AND status = 'active'
RETURNING deleted_at, hard_delete_after;

-- name: LockDeletedWorkspace :one
-- LockDeletedWorkspace returns a workspace whose deletion is pending and whose
-- grace period has not passed, which its owners may cancel, and locks its row
-- against changes until the transaction ends, as LockWorkspace does, so that
-- the hard-deletion job, which takes the row once the grace period has passed
-- (TakeWorkspaceDeletion), waits for a cancellation that locked it before,
-- and then finds it active. It reads the clock as it finds the row, rather
-- than when the transaction began, and reads the row again once a job that
-- took it meanwhile has ended, so that a cancellation that began before the
-- grace period passed, and finds the row after, takes no workspace that the
-- job has begun to delete the blobs of. It also returns whether an instance
-- admin deleted the workspace, and when one suspended it, either of which
-- keeps its owners from cancelling the deletion (FR-ADMIN-03), and whether it
-- was deleted with its only member's account, whose cancellation alone
-- restores it (FR-GDPR-02).
SELECT id, name, slug, settings, created_at, updated_at, deleted_at, hard_delete_after, deleted_by_instance_admin,
    suspended_at, (deleted_with_account IS NOT NULL)::boolean AS with_account
FROM workspace
WHERE id = @id AND status = 'pending_deletion' AND hard_delete_after > clock_timestamp()
FOR NO KEY UPDATE;

-- name: RestoreWorkspace :exec
-- RestoreWorkspace cancels the pending deletion of a workspace, which
-- LockDeletedWorkspace locked, and makes it what it was, with everything that
-- it held (FR-TEN-05 AC3): active again, or suspended, if an instance admin
-- suspended it and has not lifted the suspension (FR-ADMIN-03). Neither the
-- deletion nor its cancellation changes the workspace's updated_at, which is
-- when its name, slug, or settings last changed. It clears the account that
-- the workspace was deleted with (FR-GDPR-02), whose cancellation alone
-- restores such a workspace (workspace.RestoreWithAccount).
UPDATE workspace SET status = CASE WHEN suspended_at IS NULL THEN 'active' ELSE 'suspended' END,
    deleted_at = NULL, hard_delete_after = NULL, deleted_with_account = NULL, deleted_by_instance_admin = false
WHERE id = @id AND status = 'pending_deletion';

-- name: UserDeletedWorkspaces :many
-- UserDeletedWorkspaces returns the workspaces whose deletion is pending, and
-- whose grace period has not passed, of which the user is an owner, or, if
-- acts_as_owner is set, as for an instance admin whom the instance lets act
-- as the owner of every workspace (§5.5), every one, whether or not they are
-- a member, in the order of their IDs, after the workspace after, or from the
-- first if after is null, but those that an instance admin deleted, which
-- only an instance admin cancels (FR-ADMIN-03), unless acts_as_owner is set,
-- those that an instance admin suspended, whose deletion only the
-- instance-admin area cancels, as they stay suspended, and those deleted
-- with their only member's account, whose cancellation alone restores them
-- (FR-GDPR-02). They are the deletions that the user may cancel. It reads
-- the memberships through auth_user_memberships, as UserWorkspaces does.
SELECT w.id, w.name, w.slug, w.deleted_at, w.hard_delete_after
FROM workspace w
WHERE w.status = 'pending_deletion' AND w.hard_delete_after > now() AND w.deleted_with_account IS NULL
    AND w.suspended_at IS NULL
    AND (@acts_as_owner::boolean OR (NOT w.deleted_by_instance_admin AND w.id IN (
        SELECT m.workspace_id FROM auth_user_memberships(@user_id::uuid) m WHERE m.role = 'owner')))
    AND (sqlc.narg(after)::uuid IS NULL OR w.id > sqlc.narg(after)::uuid)
ORDER BY w.id
LIMIT @max_rows;

-- name: DueWorkspaceDeletions :many
-- DueWorkspaceDeletions returns the workspaces whose deletion is pending and
-- whose grace period has passed, which the hard-deletion job deletes, those
-- that have waited longest first, but those of tried, which the job's run has
-- tried already, and those deleted with an account whose deletion is still
-- pending, which the account's cancellation would restore (FR-GDPR-02), until
-- the account's hard deletion takes the account.
SELECT w.id FROM workspace w
WHERE w.status = 'pending_deletion' AND w.hard_delete_after <= now() AND w.id <> ALL (@tried::uuid[])
    AND NOT EXISTS (SELECT FROM "user" u WHERE u.id = w.deleted_with_account AND u.status = 'pending_deletion')
ORDER BY w.hard_delete_after, w.id
LIMIT @max_rows;

-- name: TakeWorkspaceDeletion :one
-- TakeWorkspaceDeletion takes the workspace whose deletion is pending and
-- whose grace period has passed for the hard-deletion job, before the job
-- deletes any of its blobs, and returns its ID, or no row if its deletion is
-- no longer pending, as once an owner cancelled it, or it was deleted. It
-- changes no value of the row, but writes it anew, so that it waits for a
-- cancellation that holds the row, and then finds it active, and a
-- cancellation that found the row before, and waits for it, or locks it
-- after, reads it again (LockDeletedWorkspace), when the grace period has
-- passed: once it has returned the workspace, no cancellation takes it. It
-- takes no workspace deleted with an account whose deletion is still pending
-- (FR-GDPR-02): the account's cancellation, which holds the account's row
-- while it restores the workspace, would restore it, and a cancellation that
-- has restored it, and holds its row, makes this wait, and then find it
-- active.
UPDATE workspace w SET hard_delete_after = w.hard_delete_after
WHERE w.id = @id AND w.status = 'pending_deletion' AND w.hard_delete_after <= now()
    AND NOT EXISTS (SELECT FROM "user" u WHERE u.id = w.deleted_with_account AND u.status = 'pending_deletion')
RETURNING w.id;

-- name: PurgedWorkspaces :many
-- PurgedWorkspaces returns the workspaces whose rows the hard deletion
-- deleted, and whose blobs it has yet to find none of, those deleted longest
-- ago first, but those of tried, which the job's run has tried already.
SELECT id FROM purged_workspace WHERE id <> ALL (@tried::uuid[]) ORDER BY purged_at, id LIMIT @max_rows;

-- name: ForgetPurgedWorkspace :execrows
-- ForgetPurgedWorkspace forgets a workspace whose rows the hard deletion
-- deleted, once the store holds none of its blobs, if the rows were deleted
-- at least kept ago, by when no job of the workspace that was running then
-- may store a blob of it any longer, and returns how many it forgot: none if
-- they were deleted since.
DELETE FROM purged_workspace WHERE id = @id AND purged_at <= now() - @kept::interval;
