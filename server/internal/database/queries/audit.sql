-- name: InsertAuditEntry :exec
-- InsertAuditEntry appends an entry to the audit log (package audit). It has
-- no RETURNING clause, because the application may add an entry that belongs
-- to no workspace but not read it back.
INSERT INTO audit_entry (
    id, workspace_id, actor_user_id, actor_token_id, action, subject_kind, subject_id, project_id, result, ip,
    user_agent, request_id, metadata
) VALUES (
    @id, @workspace_id, @actor_user_id, @actor_token_id, @action, @subject_kind, @subject_id, @project_id, @result,
    @ip, @user_agent, @request_id, @metadata
);

-- name: AuditEmailHashInput :one
-- AuditEmailHashInput returns the key of the hash that an audit entry records
-- instead of an email address (package audit), and the address in lower
-- case, as citext compares addresses, so that two spellings that the database
-- takes for one address have one hash.
SELECT key, lower(@email::text)::text AS email FROM instance_key WHERE name = 'audit_email';

-- name: WorkspaceAuditLog :many
-- WorkspaceAuditLog returns at most max_rows of the workspace's audit entries
-- that the filters keep, newest first, by when each was made and then by
-- their IDs (PRD FR-TEN-08): from the newest, unless after_at is set, or else
-- those after the one made at after_at whose ID is after_id. Each filter that
-- is null keeps every entry: actor_id the entries of what the account did,
-- action those of the action, project_id those of the project (package audit,
-- Record), and from_at and to_at those made at from_at or later and before
-- to_at. Each has its actor's display name, as their account has it now, or
-- null for an entry without an actor or of an account that no longer exists.
-- Its transaction forces custom plans (workspace.readAuditLog), so that each
-- filter that is null drops out of the plan, and each that is set reads its
-- index (migration 00050).
SELECT e.id, e.actor_user_id, e.actor_token_id, e.action, e.subject_kind, e.subject_id, e.project_id, e.result,
    e.ip, e.user_agent, e.request_id, e.metadata, e.created_at, u.display_name AS actor_name
FROM audit_entry e
LEFT JOIN "user" u ON u.id = e.actor_user_id
WHERE e.workspace_id = @workspace_id
    AND (sqlc.narg('actor_id')::uuid IS NULL OR e.actor_user_id = sqlc.narg('actor_id')::uuid)
    AND (sqlc.narg('action')::text IS NULL OR e.action = sqlc.narg('action')::text)
    AND (sqlc.narg('project_id')::uuid IS NULL OR e.project_id = sqlc.narg('project_id')::uuid)
    AND e.created_at >= coalesce(sqlc.narg('from_at')::timestamptz, '-infinity'::timestamptz)
    AND e.created_at < coalesce(sqlc.narg('to_at')::timestamptz, 'infinity'::timestamptz)
    AND (e.created_at, e.id) < (coalesce(sqlc.narg('after_at')::timestamptz, 'infinity'::timestamptz),
        @after_id::uuid)
ORDER BY e.created_at DESC, e.id DESC
LIMIT @max_rows;
