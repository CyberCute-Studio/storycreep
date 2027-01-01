-- A project's trash (package trash, PRD FR-PROJ-06): the rows of its content
-- with deleted_at, which the live views leave out (migration 00019). The
-- tables whose rows the trash lists are its boards', its nodes', its
-- variables', its components', and its quests'; its folders', its component
-- types', its attribute definitions', its branch outputs', its connections',
-- its play states', its annotations', its comments', and its quests' tasks'
-- rows go to the trash too, but are not listed.
-- Each such table has a branch here, in the list and in the purge, which
-- package trash's tests hold it to. A row that belongs to a board, as a
-- board's node, variable, or annotation, is in the trash with its board too,
-- which lists the board alone, and is purged with it, by the cascade of its
-- foreign key to the board, even one deleted on its own, before its board,
-- which the list holds, and whose own time in the trash ends first. A branch
-- output is in the trash with its node alike, and a connection with either of
-- its nodes, and with the output that it leaves, and each is purged with it,
-- and a quest's task with its quest, and a comment's thread with its target,
-- as the live view of the comments reads it. A comment's root is purged only once none of its replies is
-- outside the trash, or has been in it for less than its time, and its purge
-- deletes its replies, by the cascade of their foreign key to it.

-- name: TrashItems :many
-- TrashItems returns the entities in the project's trash that it lists, the
-- most recently deleted first, then by their kinds and their IDs, after the
-- entity whose deletion, kind, and ID are after_deleted_at, after_kind, and
-- after_id, or from the first if after_deleted_at is null, each with its
-- kind, its ID, its name, a node's title, which may be empty, or a
-- variable's key, and when it was deleted. The
-- bound on deleted_at alone, which the infinite time leaves open for the
-- first page, lets the index of each table's trash start where the page
-- does, rather than read every row that the pages before it held.
SELECT t.kind::text AS kind, t.id::uuid AS id, t.name::text AS name, t.deleted_at::timestamptz AS deleted_at
FROM (
    SELECT 'board' AS kind, b.id, b.name, b.deleted_at FROM board b
    WHERE b.workspace_id = @workspace_id AND b.project_id = @project_id AND b.deleted_at IS NOT NULL
    UNION ALL
    SELECT 'node' AS kind, n.id, n.title, n.deleted_at FROM node n
    WHERE n.workspace_id = @workspace_id AND n.project_id = @project_id AND n.deleted_at IS NOT NULL
    UNION ALL
    SELECT 'variable' AS kind, v.id, v.key::text, v.deleted_at FROM variable v
    WHERE v.workspace_id = @workspace_id AND v.project_id = @project_id AND v.deleted_at IS NOT NULL
    UNION ALL
    SELECT 'component' AS kind, c.id, c.name, c.deleted_at FROM component c
    WHERE c.workspace_id = @workspace_id AND c.project_id = @project_id AND c.deleted_at IS NOT NULL
    UNION ALL
    SELECT 'quest' AS kind, q.id, q.name, q.deleted_at FROM quest q
    WHERE q.workspace_id = @workspace_id AND q.project_id = @project_id AND q.deleted_at IS NOT NULL
) t
WHERE t.deleted_at <= coalesce(sqlc.narg(after_deleted_at)::timestamptz, 'infinity'::timestamptz)
    AND (sqlc.narg(after_deleted_at)::timestamptz IS NULL
        OR t.deleted_at < sqlc.narg(after_deleted_at)::timestamptz
        OR (t.kind, t.id) > (@after_kind::text, @after_id::uuid))
ORDER BY t.deleted_at DESC, t.kind, t.id
LIMIT @max_rows;

-- name: ProjectsToPurge :many
-- ProjectsToPurge returns the workspace's projects whose trash holds a row
-- that has been there for retention, which the purge deletes, in the order
-- of their IDs. It looks for each project's oldest rows in the index of
-- each table's trash, rather than read every row of the workspace's trash.
SELECT p.id FROM project p
WHERE p.workspace_id = @workspace_id AND (
    EXISTS (SELECT 1 FROM board b WHERE b.workspace_id = p.workspace_id AND b.project_id = p.id
        AND b.deleted_at <= now() - @retention::interval)
    OR EXISTS (SELECT 1 FROM node n WHERE n.workspace_id = p.workspace_id AND n.project_id = p.id
        AND n.deleted_at <= now() - @retention::interval)
    OR EXISTS (SELECT 1 FROM branch_output o WHERE o.workspace_id = p.workspace_id AND o.project_id = p.id
        AND o.deleted_at <= now() - @retention::interval)
    OR EXISTS (SELECT 1 FROM connection c WHERE c.workspace_id = p.workspace_id AND c.project_id = p.id
        AND c.deleted_at <= now() - @retention::interval)
    OR EXISTS (SELECT 1 FROM variable v WHERE v.workspace_id = p.workspace_id AND v.project_id = p.id
        AND v.deleted_at <= now() - @retention::interval)
    OR EXISTS (SELECT 1 FROM folder f WHERE f.workspace_id = p.workspace_id AND f.project_id = p.id
        AND f.deleted_at <= now() - @retention::interval)
    OR EXISTS (SELECT 1 FROM component c WHERE c.workspace_id = p.workspace_id AND c.project_id = p.id
        AND c.deleted_at <= now() - @retention::interval)
    OR EXISTS (SELECT 1 FROM attribute_def a WHERE a.workspace_id = p.workspace_id AND a.project_id = p.id
        AND a.deleted_at <= now() - @retention::interval)
    OR EXISTS (SELECT 1 FROM component_type t WHERE t.workspace_id = p.workspace_id AND t.project_id = p.id
        AND t.deleted_at <= now() - @retention::interval)
    OR EXISTS (SELECT 1 FROM quest q WHERE q.workspace_id = p.workspace_id AND q.project_id = p.id
        AND q.deleted_at <= now() - @retention::interval)
    OR EXISTS (SELECT 1 FROM quest_task k WHERE k.workspace_id = p.workspace_id AND k.project_id = p.id
        AND k.deleted_at <= now() - @retention::interval)
    OR EXISTS (SELECT 1 FROM play_state s WHERE s.workspace_id = p.workspace_id AND s.project_id = p.id
        AND s.deleted_at <= now() - @retention::interval)
    OR EXISTS (SELECT 1 FROM annotation a WHERE a.workspace_id = p.workspace_id AND a.project_id = p.id
        AND a.deleted_at <= now() - @retention::interval)
    OR EXISTS (SELECT 1 FROM comment c WHERE c.workspace_id = p.workspace_id AND c.project_id = p.id
        AND c.deleted_at <= now() - @retention::interval
        AND NOT EXISTS (SELECT 1 FROM comment r WHERE r.workspace_id = c.workspace_id AND r.project_id = c.project_id
            AND r.parent_id = c.id AND (r.deleted_at IS NULL OR r.deleted_at > now() - @retention::interval))))
ORDER BY p.id;

-- name: LockProjectToPurge :one
-- LockProjectToPurge locks the project's row as a batch of its commands
-- does (LockProjectSeq), so that the purge changes nothing that a batch has
-- read, and returns its ID, or no row if the workspace has no such project,
-- its time in the workspace's trash has passed, which the purge of projects
-- deletes it for, or a transaction holds the lock, as a batch does while it
-- applies, which a later run of the purge waits out.
SELECT id FROM project
WHERE workspace_id = @workspace_id AND id = @id AND (hard_delete_after IS NULL OR hard_delete_after > now())
FOR NO KEY UPDATE SKIP LOCKED;

-- name: PurgeBoards :execrows
-- PurgeBoards deletes at most max_rows of the project's boards that have
-- been in its trash for retention, those that have been there longest
-- first, and returns how many it deleted.
DELETE FROM board d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.id IN (
    SELECT b.id FROM board b
    WHERE b.workspace_id = @workspace_id AND b.project_id = @project_id
        AND b.deleted_at <= now() - @retention::interval
    ORDER BY b.deleted_at, b.id
    LIMIT @max_rows
);

-- name: PurgeNodes :execrows
-- PurgeNodes deletes at most max_rows of the project's nodes that have been
-- in its trash for retention, those that have been there longest first, and
-- returns how many it deleted. A node of a board in the trash, which is in
-- the trash with it, is purged with its board, by the cascade of its foreign
-- key; one deleted on its own, before its board, once its own time has
-- passed.
DELETE FROM node d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.id IN (
    SELECT n.id FROM node n
    WHERE n.workspace_id = @workspace_id AND n.project_id = @project_id
        AND n.deleted_at <= now() - @retention::interval
    ORDER BY n.deleted_at, n.id
    LIMIT @max_rows
);

-- name: PurgeBranchOutputs :execrows
-- PurgeBranchOutputs deletes at most max_rows of the project's branch
-- outputs that have been in its trash for retention, those that have been
-- there longest first, and returns how many it deleted, and with each, by
-- the cascade of their foreign keys, its condition and the connections that
-- leave it. An output of a node in the trash, which is in the trash with it,
-- is purged with its node, by the cascade of its foreign key; one deleted on
-- its own, before its node, once its own time has passed.
DELETE FROM branch_output d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.id IN (
    SELECT o.id FROM branch_output o
    WHERE o.workspace_id = @workspace_id AND o.project_id = @project_id
        AND o.deleted_at <= now() - @retention::interval
    ORDER BY o.deleted_at, o.id
    LIMIT @max_rows
);

-- name: PurgeConnections :execrows
-- PurgeConnections deletes at most max_rows of the project's connections that
-- have been in its trash for retention, those that have been there longest
-- first, and returns how many it deleted. A connection of a node in the
-- trash, which is in the trash with it, is purged with its node, by the
-- cascade of its foreign key; one deleted on its own, before its node, once
-- its own time has passed.
DELETE FROM connection d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.id IN (
    SELECT c.id FROM connection c
    WHERE c.workspace_id = @workspace_id AND c.project_id = @project_id
        AND c.deleted_at <= now() - @retention::interval
    ORDER BY c.deleted_at, c.id
    LIMIT @max_rows
);

-- name: PurgeVariables :execrows
-- PurgeVariables deletes at most max_rows of the project's variables that
-- have been in its trash for retention, those that have been there longest
-- first, and returns how many it deleted.
DELETE FROM variable d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.id IN (
    SELECT v.id FROM variable v
    WHERE v.workspace_id = @workspace_id AND v.project_id = @project_id
        AND v.deleted_at <= now() - @retention::interval
    ORDER BY v.deleted_at, v.id
    LIMIT @max_rows
);

-- name: PurgePlayStates :execrows
-- PurgePlayStates deletes at most max_rows of the project's play states that
-- have been in its trash for retention, those that have been there longest
-- first, and returns how many it deleted.
DELETE FROM play_state d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.id IN (
    SELECT s.id FROM play_state s
    WHERE s.workspace_id = @workspace_id AND s.project_id = @project_id
        AND s.deleted_at <= now() - @retention::interval
    ORDER BY s.deleted_at, s.id
    LIMIT @max_rows
);

-- name: PurgeAnnotations :execrows
-- PurgeAnnotations deletes at most max_rows of the project's annotations that
-- have been in its trash for retention, those that have been there longest
-- first, and returns how many it deleted. An annotation of a board in the
-- trash, which is in the trash with it, is purged with its board, by the
-- cascade of its foreign key; one deleted on its own, before its board, once
-- its own time has passed.
DELETE FROM annotation d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.id IN (
    SELECT a.id FROM annotation a
    WHERE a.workspace_id = @workspace_id AND a.project_id = @project_id
        AND a.deleted_at <= now() - @retention::interval
    ORDER BY a.deleted_at, a.id
    LIMIT @max_rows
);

-- name: PurgeComments :execrows
-- PurgeComments deletes at most max_rows of the project's comments that have
-- been in its trash for retention, those that have been there longest first,
-- but for a root of which a reply is outside the trash, or has been in it for
-- less, which its thread still shows as deleted, and returns how many it
-- deleted, not counting the replies that the purge of a root deletes with
-- it.
DELETE FROM comment d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.id IN (
    SELECT c.id FROM comment c
    WHERE c.workspace_id = @workspace_id AND c.project_id = @project_id
        AND c.deleted_at <= now() - @retention::interval
        AND NOT EXISTS (SELECT 1 FROM comment r WHERE r.workspace_id = c.workspace_id AND r.project_id = c.project_id
            AND r.parent_id = c.id AND (r.deleted_at IS NULL OR r.deleted_at > now() - @retention::interval))
    ORDER BY c.deleted_at, c.id
    LIMIT @max_rows
);

-- name: PurgeComponents :execrows
-- PurgeComponents deletes at most max_rows of the project's components that
-- have been in its trash for retention, those that have been there longest
-- first, with their values, by the cascade of their foreign key, and returns
-- how many it deleted. It leaves each element whose speaker one of them is,
-- in the trash or not, without one, and increments the element's revision,
-- as every change of a node does (PRD §5.7), so that a client that expects
-- the revision that it read finds that the element changed, which the
-- foreign key's own action, left nothing to do, would not increment.
WITH purged AS (
    SELECT c.id FROM component c
    WHERE c.workspace_id = @workspace_id AND c.project_id = @project_id
        AND c.deleted_at <= now() - @retention::interval
    ORDER BY c.deleted_at, c.id
    LIMIT @max_rows
), unspoken AS (
    UPDATE node n SET speaker_component_id = NULL, rev = n.rev + 1, updated_at = now()
    WHERE n.workspace_id = @workspace_id AND n.project_id = @project_id
        AND n.speaker_component_id IN (SELECT id FROM purged)
)
DELETE FROM component d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.id IN (SELECT id FROM purged);

-- name: PurgeAttributeDefs :execrows
-- PurgeAttributeDefs deletes at most max_rows of the project's attribute
-- definitions that have been in its trash for retention, those that have
-- been there longest first, with the values that its components hold of
-- them, by the cascade of their foreign key, and returns how many it
-- deleted. A definition of a type in the trash, which is in the trash with
-- it, is purged with its type, by the cascade of its foreign key.
DELETE FROM attribute_def d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.id IN (
    SELECT a.id FROM attribute_def a
    WHERE a.workspace_id = @workspace_id AND a.project_id = @project_id
        AND a.deleted_at <= now() - @retention::interval
    ORDER BY a.deleted_at, a.id
    LIMIT @max_rows
);

-- name: PurgeComponentTypes :execrows
-- PurgeComponentTypes deletes at most max_rows of the project's component
-- types that have been deleted for retention and hold no component, in the
-- trash or not, those deleted longest ago first, with their attribute
-- definitions, by the cascade of their foreign key, and returns how many it
-- deleted. A type is deleted only once each of its components is in the
-- trash, and restoring one restores it, so a type whose time has passed
-- holds none once their own times have passed too, which the purge of the
-- components before it deletes.
DELETE FROM component_type d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.id IN (
    SELECT t.id FROM component_type t
    WHERE t.workspace_id = @workspace_id AND t.project_id = @project_id
        AND t.deleted_at <= now() - @retention::interval
        AND NOT EXISTS (SELECT 1 FROM component c WHERE c.workspace_id = @workspace_id
            AND c.project_id = @project_id AND c.component_type_id = t.id)
    ORDER BY t.deleted_at, t.id
    LIMIT @max_rows
);

-- name: PurgeQuests :execrows
-- PurgeQuests deletes at most max_rows of the project's quests that have
-- been in its trash for retention, those that have been there longest first,
-- with their tasks, by the cascade of their foreign key, and returns how many
-- it deleted.
DELETE FROM quest d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.id IN (
    SELECT q.id FROM quest q
    WHERE q.workspace_id = @workspace_id AND q.project_id = @project_id
        AND q.deleted_at <= now() - @retention::interval
    ORDER BY q.deleted_at, q.id
    LIMIT @max_rows
);

-- name: PurgeQuestTasks :execrows
-- PurgeQuestTasks deletes at most max_rows of the tasks of the project's
-- quests that have been in its trash for retention, those that have been
-- there longest first, and returns how many it deleted. A task of a quest in
-- the trash, which is in the trash with it, is purged with its quest, by the
-- cascade of its foreign key; one deleted on its own, before its quest, once
-- its own time has passed.
DELETE FROM quest_task d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.id IN (
    SELECT k.id FROM quest_task k
    WHERE k.workspace_id = @workspace_id AND k.project_id = @project_id
        AND k.deleted_at <= now() - @retention::interval
    ORDER BY k.deleted_at, k.id
    LIMIT @max_rows
);

-- name: PurgeFolders :execrows
-- PurgeFolders deletes at most max_rows of the project's folders that have
-- been deleted for retention and hold nothing, neither a folder, nor a
-- board, nor a variable, nor a component, nor a quest, in the trash or not,
-- those deleted longest ago first, and returns how many it deleted. A folder deleted later
-- than what it holds holds it no longer once the purge has deleted that,
-- which the folder's own purge then waits for: a later statement deletes it.
-- A later table whose rows go into a folder adds its rows here, as it does to
-- FolderHolds, which TestFolderChildren holds it to.
DELETE FROM folder d
WHERE d.workspace_id = @workspace_id AND d.project_id = @project_id AND d.id IN (
    SELECT f.id FROM folder f
    WHERE f.workspace_id = @workspace_id AND f.project_id = @project_id
        AND f.deleted_at <= now() - @retention::interval
        AND NOT EXISTS (SELECT 1 FROM folder c WHERE c.workspace_id = @workspace_id AND c.project_id = @project_id
            AND c.parent_id = f.id)
        AND NOT EXISTS (SELECT 1 FROM board b WHERE b.workspace_id = @workspace_id AND b.project_id = @project_id
            AND b.folder_id = f.id)
        AND NOT EXISTS (SELECT 1 FROM variable v WHERE v.workspace_id = @workspace_id
            AND v.project_id = @project_id AND v.folder_id = f.id)
        AND NOT EXISTS (SELECT 1 FROM component c WHERE c.workspace_id = @workspace_id
            AND c.project_id = @project_id AND c.folder_id = f.id)
        AND NOT EXISTS (SELECT 1 FROM quest q WHERE q.workspace_id = @workspace_id AND q.project_id = @project_id
            AND q.folder_id = f.id)
    ORDER BY f.deleted_at, f.id
    LIMIT @max_rows
);
