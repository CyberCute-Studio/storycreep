-- name: ProjectWorkspace :one
-- ProjectWorkspace returns the workspace of the project, through the context
-- bootstrap (PRD §5.4), and no row if there is no such project, or if its
-- workspace's deletion is pending, which blocks every access to it at once
-- (FR-TEN-05 AC1), as it does to the workspaces that the queries of package
-- workspace find. A transaction without a workspace calls it, to find the
-- workspace that the request's transaction then acts in; the workspace table
-- has no row-level security, so the transaction reads its status.
SELECT w.id FROM workspace w
WHERE w.id = route_project_workspace(@project_id::uuid) AND w.status = 'active';

-- name: ProjectGrantRole :one
-- ProjectGrantRole returns the role of the membership's grant on the project
-- (FR-TEN-04), and no row if it has none. It locks nothing, as MembershipOf,
-- which a batch of commands reads the membership with, does not (package
-- commands says why).
SELECT role FROM project_grant
WHERE workspace_id = @workspace_id AND membership_id = @membership_id AND project_id = @project_id;

-- name: ProjectInTrash :one
-- ProjectInTrash returns whether the project is in the trash (FR-PROJ-01),
-- and no row if it does not exist, its time in the trash has passed, or its
-- workspace's deletion is pending (FR-TEN-05 AC1), which a batch of commands
-- reads, in one statement, before it authorises the actor, so that a deletion
-- of the workspace requested since the batch found the project refuses the
-- batch, whatever the actor's role would allow, and a project in the trash is
-- not found by a batch that may not apply to it, whoever sends it. It locks
-- nothing.
SELECT (p.deleted_at IS NOT NULL)::boolean AS deleted
FROM project p
JOIN workspace w ON w.id = p.workspace_id AND w.status = 'active'
WHERE p.workspace_id = @workspace_id AND p.id = @id
    AND (p.hard_delete_after IS NULL OR p.hard_delete_after > now());

-- name: LockProjectSeq :one
-- LockProjectSeq returns the seq of the project's latest operation, and
-- whether it is archived and in the trash, as ProjectInTrash does, and locks
-- the project's row until the transaction ends, so that the project's
-- batches of commands are applied one at a time, in the order of their seqs.
-- The lock is FOR NO KEY UPDATE, which lets the foreign keys of other rows
-- check the project meanwhile.
SELECT seq, (archived_at IS NOT NULL)::boolean AS archived, (deleted_at IS NOT NULL)::boolean AS deleted
FROM project
WHERE workspace_id = @workspace_id AND id = @id AND (hard_delete_after IS NULL OR hard_delete_after > now())
FOR NO KEY UPDATE;

-- name: SetProjectSeq :exec
-- SetProjectSeq sets the seq of the project's latest operation.
UPDATE project SET seq = @seq WHERE workspace_id = @workspace_id AND id = @id;

-- name: InsertOperation :one
-- InsertOperation appends a batch of commands to the project's operation log,
-- and returns its inverse as the log keeps it, so that the batch's answer
-- holds the undo that a replay of it reads again (OperationInverse).
INSERT INTO operation (id, workspace_id, project_id, seq, command_ids, actor_user_id, actor_token_id, type,
    payload, inverse, entity_refs)
VALUES (@id, @workspace_id, @project_id, @seq, @command_ids::uuid[], @actor_user_id, @actor_token_id, @type,
    @payload, @inverse, @entity_refs)
RETURNING inverse;

-- name: OperationInverse :one
-- OperationInverse returns the inverse of the project's operation of the seq,
-- or null for one that cannot be undone.
SELECT inverse FROM operation WHERE workspace_id = @workspace_id AND project_id = @project_id AND seq = @seq;

-- name: InsertAppliedCommands :exec
-- InsertAppliedCommands records the commands of an applied batch, with its
-- seq.
INSERT INTO applied_command (workspace_id, project_id, command_id, seq)
SELECT @workspace_id, @project_id, c.command_id, @seq
FROM unnest(@command_ids::uuid[]) AS c (command_id);

-- name: BatchRecord :one
-- BatchRecord returns the idempotency record of the batch whose first
-- command is command_id (FR-API-03): the commands of the batch, in order,
-- and what it was answered with, and no row if the command is no batch's
-- first, or has no record, as when its record has been pruned.
SELECT command_ids::uuid[] AS command_ids, response::jsonb AS response
FROM idempotency_record
WHERE workspace_id = @workspace_id AND project_id = @project_id AND command_id = @command_id
    AND command_id = batch_command_id;

-- name: CommandStates :many
-- CommandStates returns those of the commands that were applied, or that an
-- idempotency record holds, each with the seq of the batch that applied it,
-- if one did, and the first command of the batch of its record, if it has
-- one (FR-API-03), so that a new batch, of commands that neither holds, costs
-- one read.
SELECT c.command_id::uuid AS command_id, a.seq, r.batch_command_id
FROM unnest(@command_ids::uuid[]) AS c (command_id)
LEFT JOIN applied_command a
    ON a.workspace_id = @workspace_id AND a.project_id = @project_id AND a.command_id = c.command_id
LEFT JOIN idempotency_record r
    ON r.workspace_id = @workspace_id AND r.project_id = @project_id AND r.command_id = c.command_id
WHERE a.command_id IS NOT NULL OR r.command_id IS NOT NULL;

-- name: DeleteBatchRecords :exec
-- DeleteBatchRecords deletes the idempotency records of the batches that
-- any of the commands is in, whole: the row of each batch's first command,
-- whose deletion deletes the batch's other rows. A batch whose commands are
-- applied anew no longer answers as the batch that they were refused in.
DELETE FROM idempotency_record d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.command_id IN (
    SELECT r.batch_command_id FROM idempotency_record r
    WHERE r.workspace_id = @workspace_id AND r.project_id = @project_id AND r.command_id = ANY(@command_ids::uuid[]));

-- name: InsertBatchRecord :exec
-- InsertBatchRecord records what the batch of the commands, in order, was
-- answered with: a row for each command, which points to the first's, which
-- holds the commands and the answer.
INSERT INTO idempotency_record (workspace_id, project_id, command_id, batch_command_id, command_ids, response)
SELECT @workspace_id, @project_id, c.command_id, (@command_ids::uuid[])[1],
    CASE WHEN c.n = 1 THEN @command_ids::uuid[] END, CASE WHEN c.n = 1 THEN @response::jsonb END
FROM unnest(@command_ids::uuid[]) WITH ORDINALITY AS c (command_id, n);

-- name: OperationEntityRefs :many
-- OperationEntityRefs returns the entities that the project's operations of
-- the seqs changed, as their entity_refs hold them, in the order of the
-- seqs.
SELECT entity_refs FROM operation
WHERE workspace_id = @workspace_id AND project_id = @project_id AND seq = ANY(@seqs::bigint[])
ORDER BY seq;

-- name: OperationsAfter :many
-- OperationsAfter returns the project's operations whose seqs come after
-- @after, in the order of their seqs: the first of them, whatever its size,
-- and each that follows the one before it, of the next seq, at most @max_rows
-- in all, while the ones before it take less than @max_bytes as the JSON of
-- their payloads and entity refs, which is what a reader holds of them,
-- rather than the room that the log keeps them in, which compression makes
-- far less for a batch that repeats itself, so that a page of the log that
-- the real-time hub holds in memory and sends a session is bounded however
-- large its batches are, and holds one at least (package realtime). It reads
-- one operation at a time, by its seq, and stops at the first past either
-- bound, or at a seq that the log no longer holds, as once compaction
-- (FR-GDPR-03) has dropped it, so that it reads the values of no operation
-- that the page leaves out.
WITH RECURSIVE page AS (
    (SELECT o.seq, o.payload, o.entity_refs, o.created_at,
        (octet_length(o.payload::text) + octet_length(o.entity_refs::text))::bigint AS through, 1 AS n
    FROM operation o
    WHERE o.workspace_id = @workspace_id AND o.project_id = @project_id AND o.seq > @after
    ORDER BY o.seq
    LIMIT 1)
    UNION ALL
    SELECT o.seq, o.payload, o.entity_refs, o.created_at,
        page.through + octet_length(o.payload::text) + octet_length(o.entity_refs::text), page.n + 1
    FROM page
    JOIN operation o ON o.workspace_id = @workspace_id AND o.project_id = @project_id AND o.seq = page.seq + 1
    WHERE page.through < @max_bytes::bigint AND page.n < @max_rows::integer
)
SELECT page.seq, page.payload, page.entity_refs, page.created_at FROM page
ORDER BY page.seq;

-- name: FirstOperationAfter :one
-- FirstOperationAfter returns the seq of the project's first operation whose
-- seq comes after @after, without reading what the operation holds.
SELECT seq FROM operation
WHERE workspace_id = @workspace_id AND project_id = @project_id AND seq > @after
ORDER BY seq
LIMIT 1;

-- name: ProjectSeqs :many
-- ProjectSeqs returns the seq of the latest operation of each of the
-- workspace's projects among @ids, without locking their rows, as of the
-- statement's start, and nothing of an ID that is no project of the
-- workspace's.
SELECT id, seq FROM project WHERE workspace_id = @workspace_id AND id = ANY(@ids::uuid[]);

-- name: PruneBatchRecords :one
-- PruneBatchRecords deletes the workspace's oldest batches' idempotency
-- records that are older than retention, each whole, by the row of its first
-- command, which deletes the batch's other rows, until it has deleted
-- max_rows rows, of which the last batch may take it past by its own rows
-- alone, and returns how many batches' records and how many rows it deleted.
-- It reads the oldest batches without locking them, and locks only those
-- that it deletes, skipping a record that a batch of commands holds, as one
-- that deletes it, which a later run deletes.
WITH oldest AS (
    -- Each batch has a row at least, so no more than max_rows can be needed.
    SELECT r.project_id, r.command_id, r.created_at, cardinality(r.command_ids) AS n
    FROM idempotency_record r
    WHERE r.workspace_id = @workspace_id AND r.command_id = r.batch_command_id
        AND r.created_at < now() - @retention::interval
    ORDER BY r.created_at, r.project_id, r.command_id
    LIMIT @max_rows::bigint
), ordered AS (
    -- The rows of the batches before each.
    SELECT o.project_id, o.command_id,
        sum(o.n) OVER (ORDER BY o.created_at, o.project_id, o.command_id) - o.n AS before
    FROM oldest o
), chosen AS (
    SELECT r.project_id, r.command_id
    FROM idempotency_record r
    JOIN ordered o ON o.project_id = r.project_id AND o.command_id = r.command_id
    WHERE r.workspace_id = @workspace_id AND o.before < @max_rows::bigint
    FOR UPDATE OF r SKIP LOCKED
), deleted AS (
    DELETE FROM idempotency_record d
    USING chosen
    WHERE d.workspace_id = @workspace_id AND d.project_id = chosen.project_id
        AND d.command_id = chosen.command_id
    RETURNING cardinality(d.command_ids) AS n
)
SELECT count(*)::bigint AS batches, coalesce(sum(n), 0)::bigint AS rows FROM deleted;

-- name: ProjectsToCompact :many
-- ProjectsToCompact returns the workspace's projects whose operation log
-- holds an operation that was applied longer than retention ago, which the
-- compaction drops (FR-GDPR-03), in the order of their IDs, those in the
-- trash too, but those whose time in the trash has passed, which the purge of
-- the projects deletes with their logs (PurgeProject).
SELECT p.id FROM project p
WHERE p.workspace_id = @workspace_id AND (p.hard_delete_after IS NULL OR p.hard_delete_after > now())
    AND EXISTS (SELECT FROM operation o WHERE o.workspace_id = p.workspace_id AND o.project_id = p.id
        AND o.created_at < now() - @retention::interval)
ORDER BY p.id;

-- name: ShareProjectToCompact :one
-- ShareProjectToCompact locks the project's row FOR KEY SHARE until the
-- transaction ends, as the foreign key of the summaries that
-- CompactOperations writes would once it has deleted the operations, and
-- returns its ID, or no row if the project no longer exists, or its time in
-- the trash has passed, by the clock as it finds the row, which may be later
-- than the transaction's start, as the read of the retention may have waited
-- for a change of it, or if a transaction holds the row FOR UPDATE, as the
-- purge of the projects holds that of a project whose time has passed while
-- its cascade deletes it (PurgeProject), which may take minutes: such a row
-- it passes over, rather than wait for it, or keep the purge, which skips a
-- project whose row a transaction has locked, from it. Taken before the
-- deletion, it keeps the order of the locks of the project's hard deletion,
-- which locks the row before the operations that its cascade deletes, so
-- that neither waits for the other while the other waits for it. A batch's
-- lock of the row (LockProjectSeq) allows it.
SELECT id FROM project
WHERE workspace_id = @workspace_id AND id = @id
    AND (hard_delete_after IS NULL OR hard_delete_after > clock_timestamp())
FOR KEY SHARE SKIP LOCKED;

-- name: OperationsToCompact :many
-- OperationsToCompact returns the IDs of the project's operations that were
-- applied longer than retention ago, the oldest first, max_rows at most, and
-- of those, each whose earlier ones changed fewer than max_refs entities, by
-- their entity_refs, so that the last may take it past by its own alone, and
-- one at least, each with how many entities it and the earlier ones changed,
-- which CompactOperations deletes, once ShareUsersToCompact has locked the
-- users whom they, or the summaries that they add to, name (UsersToCompact).
WITH oldest AS (
    SELECT o.id, o.created_at, o.seq, jsonb_array_length(o.entity_refs) AS refs
    FROM operation o
    WHERE o.workspace_id = @workspace_id AND o.project_id = @project_id
        AND o.created_at < now() - @retention::interval
    ORDER BY o.created_at, o.seq
    LIMIT @max_rows::integer
), ordered AS (
    SELECT oldest.id, oldest.created_at, oldest.seq, oldest.refs,
        sum(oldest.refs) OVER (ORDER BY oldest.created_at, oldest.seq) AS through
    FROM oldest
)
SELECT ordered.id, ordered.through::bigint AS refs FROM ordered
WHERE ordered.through - ordered.refs < @max_refs::bigint
ORDER BY ordered.created_at, ordered.seq;

-- name: UsersToCompact :many
-- UsersToCompact returns, in the order of their IDs, the users who applied
-- the operations operation_ids, and those whom the summaries of the entities
-- that they changed name as who made their first or last compacted change:
-- the rows of "user" that the foreign keys of the summaries that
-- CompactOperations writes check, and whose accounts' hard deletion clears
-- them from the operations and the summaries that it deletes or changes.
SELECT DISTINCT n.id::uuid AS id FROM (
    SELECT o.actor_user_id AS id FROM operation o
    WHERE o.workspace_id = @workspace_id AND o.id = ANY(@operation_ids::uuid[])
    UNION ALL
    SELECT unnest(ARRAY[h.first_changed_by, h.last_changed_by]) AS id
    FROM operation o
    CROSS JOIN LATERAL jsonb_array_elements(o.entity_refs) AS r
    JOIN entity_history h ON h.workspace_id = o.workspace_id AND h.project_id = o.project_id
        AND h.entity_kind = r.value ->> 'kind' AND h.entity_id = (r.value ->> 'id')::uuid
    WHERE o.workspace_id = @workspace_id AND o.id = ANY(@operation_ids::uuid[])
) n
WHERE n.id IS NOT NULL
ORDER BY 1;

-- name: ShareUsersToCompact :many
-- ShareUsersToCompact locks FOR KEY SHARE until the transaction ends the
-- rows of the users ids that it can lock at once, in the order of their
-- IDs, and returns those that it locked, passing over one whose row is gone,
-- or that a transaction holds FOR UPDATE, rather than wait for it, as an
-- account's hard deletion holds it while its cascade clears the account from
-- what names it, which may take minutes. Only FOR UPDATE conflicts with it,
-- which a change of the account's email address takes too, for a moment,
-- as its unique index holds it.
SELECT id FROM "user" WHERE id = ANY(@ids::uuid[]) ORDER BY id FOR KEY SHARE SKIP LOCKED;

-- name: CompactOperations :one
-- CompactOperations deletes the project's operations operation_ids, which
-- OperationsToCompact found, and folds what those that it deleted said of
-- each entity that they changed into its row of entity_history: how many of
-- them changed it, the first and the last of them, by their seqs, each with
-- when it was applied and by whom, and the entity's revision after the last,
-- adding them to what earlier compactions folded there. It returns how many
-- operations it deleted, and how many entities' summaries it wrote. The rows
-- that the summaries' foreign keys check, and that they name already, are
-- locked before it, by ShareProjectToCompact and ShareUsersToCompact, and
-- the workspace's by the read of its retention (LockWorkspaceRetention). It
-- locks no operation before it deletes it, which would need the privilege to
-- change the log, which the application does not have: of two compactions
-- at once, the one that deletes an operation second, once the first has
-- committed, finds it gone, and folds it no more. It never touches
-- applied_command, which keeps the seq of every command of the batches that
-- it deletes (AC3). It deletes what the restorations of the draft among the
-- commands of those batches keep of what they replaced with them
-- (draft_restoration), which nothing undoes any more.
WITH deleted AS (
    DELETE FROM operation o
    WHERE o.workspace_id = @workspace_id AND o.project_id = @project_id AND o.id = ANY(@operation_ids::uuid[])
    RETURNING o.seq, o.command_ids, o.actor_user_id, o.created_at, o.entity_refs
), replaced AS (
    DELETE FROM draft_restoration r
    WHERE r.workspace_id = @workspace_id AND r.project_id = @project_id
        AND r.command_id IN (SELECT unnest(d.command_ids) FROM deleted d)
), changes AS (
    -- An entity once for each batch that changed it.
    SELECT r.value ->> 'kind' AS kind, (r.value ->> 'id')::uuid AS entity_id, d.seq,
        max((r.value ->> 'rev')::bigint) AS rev, d.created_at, d.actor_user_id
    FROM deleted d
    CROSS JOIN LATERAL jsonb_array_elements(d.entity_refs) AS r
    GROUP BY r.value ->> 'kind', (r.value ->> 'id')::uuid, d.seq, d.created_at, d.actor_user_id
), summaries AS (
    SELECT c.kind, c.entity_id, count(*) AS changes,
        min(c.seq) AS first_seq,
        (array_agg(c.created_at ORDER BY c.seq))[1] AS first_changed_at,
        (array_agg(c.actor_user_id ORDER BY c.seq))[1] AS first_changed_by,
        max(c.seq) AS last_seq,
        (array_agg(c.rev ORDER BY c.seq DESC))[1] AS last_rev,
        (array_agg(c.created_at ORDER BY c.seq DESC))[1] AS last_changed_at,
        (array_agg(c.actor_user_id ORDER BY c.seq DESC))[1] AS last_changed_by
    FROM changes c
    GROUP BY c.kind, c.entity_id
), written AS (
    INSERT INTO entity_history AS h (workspace_id, project_id, entity_kind, entity_id, changes, first_seq,
        first_changed_at, first_changed_by, last_seq, last_rev, last_changed_at, last_changed_by)
    SELECT @workspace_id, @project_id, s.kind, s.entity_id, s.changes, s.first_seq, s.first_changed_at,
        s.first_changed_by, s.last_seq, s.last_rev, s.last_changed_at, s.last_changed_by
    FROM summaries s
    ON CONFLICT (workspace_id, project_id, entity_kind, entity_id) DO UPDATE SET
        changes = h.changes + excluded.changes,
        first_seq = least(h.first_seq, excluded.first_seq),
        first_changed_at = CASE WHEN excluded.first_seq < h.first_seq
            THEN excluded.first_changed_at ELSE h.first_changed_at END,
        first_changed_by = CASE WHEN excluded.first_seq < h.first_seq
            THEN excluded.first_changed_by ELSE h.first_changed_by END,
        last_seq = greatest(h.last_seq, excluded.last_seq),
        last_rev = CASE WHEN excluded.last_seq > h.last_seq THEN excluded.last_rev ELSE h.last_rev END,
        last_changed_at = CASE WHEN excluded.last_seq > h.last_seq
            THEN excluded.last_changed_at ELSE h.last_changed_at END,
        last_changed_by = CASE WHEN excluded.last_seq > h.last_seq
            THEN excluded.last_changed_by ELSE h.last_changed_by END
    RETURNING 1
)
SELECT (SELECT count(*) FROM deleted)::bigint AS operations, (SELECT count(*) FROM written)::bigint AS entities;
