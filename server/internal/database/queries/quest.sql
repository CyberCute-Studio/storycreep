-- Quests and their tasks (package quest, PRD FR-QUEST-01). They are tenant
-- tables, which a transaction of their workspace reads. The commands of a
-- project apply one batch at a time, under the lock of the project's row, so
-- what these queries read of the project's quests stays as it is until the
-- batch changes it. What is not in the project's trash is read through the
-- live views, live_quest and live_quest_task (package trash).

-- name: InsertQuest :exec
-- InsertQuest adds a quest.
INSERT INTO quest (id, workspace_id, project_id, folder_id, "order", key, name, description, completes_itself,
    created_by, updated_by)
VALUES (@id, @workspace_id, @project_id, sqlc.narg(folder_id), @sort_key, @key, @name, @description,
    @completes_itself, @created_by, @created_by);

-- name: QuestAny :one
-- QuestAny returns a quest of the project, whether or not it is in the
-- trash, and no row if the project has no such quest.
SELECT sqlc.embed(quest) FROM quest
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id;

-- name: QuestsByID :many
-- QuestsByID returns the quests of the project whose IDs are among ids,
-- whether or not they are in the trash.
SELECT sqlc.embed(quest) FROM quest
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = ANY(@ids::uuid[]);

-- name: QuestRevs :many
-- QuestRevs returns the revisions of the project's quests whose IDs are
-- among ids, those in the trash included, for the pipeline's check of the
-- revisions that a batch expects.
SELECT id, rev FROM quest
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = ANY(@ids::uuid[]);

-- name: Quests :many
-- Quests returns the project's quests that are not in the trash, in the
-- order of their IDs, after the quest after, or from the first if after is
-- null, each without its description, which alone may be long.
SELECT id, folder_id, "order", key, name, completes_itself, rev, created_at, updated_at FROM live_quest
WHERE workspace_id = @workspace_id AND project_id = @project_id
    AND (sqlc.narg(after)::uuid IS NULL OR id > sqlc.narg(after)::uuid)
ORDER BY id
LIMIT @max_rows;

-- name: Quest :one
-- Quest returns a quest of the project that is not in the trash, and no row
-- if the project has no such quest, or it is.
SELECT sqlc.embed(live_quest) FROM live_quest
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id;

-- name: QuestWithKey :one
-- QuestWithKey returns the ID of the project's quest that is not in the
-- trash whose key is key, and no row if none has it.
SELECT id FROM quest
WHERE workspace_id = @workspace_id AND project_id = @project_id AND deleted_at IS NULL AND key = @key;

-- name: QuestKeysFrom :many
-- QuestKeysFrom returns the keys of the project's quests that are not in the
-- trash that start with stem, as ComponentTypeKeysFrom does.
SELECT key FROM quest
WHERE workspace_id = @workspace_id AND project_id = @project_id AND deleted_at IS NULL
    AND key >= @stem::text AND key < @stem::text || '~';

-- name: QuestCount :one
-- QuestCount returns how many of the project's quests are not in the trash.
SELECT count(*) FROM quest
WHERE workspace_id = @workspace_id AND project_id = @project_id AND deleted_at IS NULL;

-- name: UpdateQuestName :one
-- UpdateQuestName renames the quest, unless it has the name already, and
-- returns its new revision, or no row if it does.
UPDATE quest SET name = @name, rev = rev + 1, updated_at = now(), updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id AND name <> @name
RETURNING rev;

-- name: UpdateQuestKey :one
-- UpdateQuestKey changes the quest's key, unless it has the key already, and
-- returns its new revision, or no row if it does.
UPDATE quest SET key = @key, rev = rev + 1, updated_at = now(), updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id AND key <> @key
RETURNING rev;

-- name: UpdateQuestDescription :one
-- UpdateQuestDescription changes the quest's description, unless it has the
-- description already, and returns its new revision, or no row if it does.
UPDATE quest SET description = @description, rev = rev + 1, updated_at = now(), updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id AND description <> @description
RETURNING rev;

-- name: UpdateQuestCompletesItself :one
-- UpdateQuestCompletesItself sets or unsets the quest's completes_itself,
-- unless it is so already, and returns its new revision, or no row if it is.
UPDATE quest SET completes_itself = @completes_itself, rev = rev + 1, updated_at = now(), updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id
    AND completes_itself <> @completes_itself
RETURNING rev;

-- name: MoveQuest :one
-- MoveQuest moves the quest into the folder folder_id, or to the top if it
-- is null, at the order sort_key, unless it is there already, and returns
-- its new revision, or no row if it is.
UPDATE quest SET folder_id = sqlc.narg(folder_id), "order" = @sort_key, rev = rev + 1, updated_at = now(),
    updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id
    AND (folder_id IS DISTINCT FROM sqlc.narg(folder_id) OR "order" <> @sort_key)
RETURNING rev;

-- name: TrashQuest :one
-- TrashQuest deletes the quest to the project's trash, unless it is there
-- already, and returns its new revision, or no row if it is. Its tasks are
-- in the trash with it, as live_quest_task reads them, and keep what they
-- are, a deletion of their own among it.
UPDATE quest SET deleted_at = now(), rev = rev + 1, updated_at = now(), updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id AND deleted_at IS NULL
RETURNING rev;

-- name: RestoreQuest :one
-- RestoreQuest takes the quest out of the project's trash, unless it is not
-- there, and returns its new revision, or no row if it is not. The tasks
-- that are not deleted themselves come back with it.
UPDATE quest SET deleted_at = NULL, rev = rev + 1, updated_at = now(), updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id AND deleted_at IS NOT NULL
RETURNING rev;

-- name: InsertQuestTask :exec
-- InsertQuestTask adds a task of a quest.
INSERT INTO quest_task (id, workspace_id, project_id, quest_id, "order", key, name, optional, created_by, updated_by)
VALUES (@id, @workspace_id, @project_id, @quest_id, @sort_key, @key, @name, @optional, @created_by, @created_by);

-- name: QuestTaskAny :one
-- QuestTaskAny returns a task of a quest of the project, whether or not it
-- is in the trash, and whether its quest is, which quest_deleted says, and
-- no row if the project has no such task.
SELECT sqlc.embed(quest_task), (q.deleted_at IS NOT NULL)::boolean AS quest_deleted
FROM quest_task
JOIN quest q ON q.workspace_id = quest_task.workspace_id AND q.project_id = quest_task.project_id
    AND q.id = quest_task.quest_id
WHERE quest_task.workspace_id = @workspace_id AND quest_task.project_id = @project_id AND quest_task.id = @id;

-- name: QuestTasksByID :many
-- QuestTasksByID returns the tasks of the project's quests whose IDs are
-- among ids, whether or not they are in the trash, each with when its quest
-- was deleted to the trash, as quest_deleted_at, if it is there, which a
-- task is in with it.
SELECT sqlc.embed(quest_task), q.deleted_at AS quest_deleted_at
FROM quest_task
JOIN quest q ON q.workspace_id = quest_task.workspace_id AND q.project_id = quest_task.project_id
    AND q.id = quest_task.quest_id
WHERE quest_task.workspace_id = @workspace_id AND quest_task.project_id = @project_id
    AND quest_task.id = ANY(@ids::uuid[]);

-- name: QuestTaskRevs :many
-- QuestTaskRevs returns the revisions of the tasks of the project's quests
-- whose IDs are among ids, those in the trash included.
SELECT id, rev FROM quest_task
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = ANY(@ids::uuid[]);

-- name: QuestTasks :many
-- QuestTasks returns the tasks that are not deleted themselves of the
-- project's quests whose IDs are among quest_ids, whether or not the quests
-- are in the trash, by their quests, each quest's in their order: by their
-- orders, then by their IDs. Its callers read the quests themselves first.
SELECT sqlc.embed(quest_task) FROM quest_task
WHERE workspace_id = @workspace_id AND project_id = @project_id AND quest_id = ANY(@quest_ids::uuid[])
    AND deleted_at IS NULL
ORDER BY quest_id, "order", id;

-- name: QuestTaskWithKey :one
-- QuestTaskWithKey returns the ID of the task of the quest quest_id that is
-- not deleted whose key is key, and no row if none has it.
SELECT id FROM quest_task
WHERE workspace_id = @workspace_id AND project_id = @project_id AND quest_id = @quest_id AND deleted_at IS NULL
    AND key = @key;

-- name: QuestTaskKeysFrom :many
-- QuestTaskKeysFrom returns the keys of the tasks of the quest quest_id that
-- are not deleted that start with stem, as ComponentTypeKeysFrom does.
SELECT key FROM quest_task
WHERE workspace_id = @workspace_id AND project_id = @project_id AND quest_id = @quest_id AND deleted_at IS NULL
    AND key >= @stem::text AND key < @stem::text || '~';

-- name: QuestTaskCount :one
-- QuestTaskCount returns how many tasks of the quest quest_id are not
-- deleted.
SELECT count(*) FROM quest_task
WHERE workspace_id = @workspace_id AND project_id = @project_id AND quest_id = @quest_id AND deleted_at IS NULL;

-- name: LastQuestTaskSortKeys :one
-- LastQuestTaskSortKeys returns the greatest order of the tasks of the quest
-- quest_id, but for the task moved, if it is not null, which moves among
-- them, the deleted ones included, so that one restored later keeps its
-- place, as last, or an empty string if there is none, and the last of those
-- that are not deleted, in their order, by their orders and then their IDs,
-- as last_live, with its ID as last_live_id, or an empty string and null if
-- there is none.
WITH t (id, sort_key, deleted) AS (
    SELECT k.id, k."order", k.deleted_at IS NOT NULL FROM quest_task k
    WHERE k.workspace_id = @workspace_id AND k.project_id = @project_id AND k.quest_id = @quest_id
        AND k.id IS DISTINCT FROM sqlc.narg(moved)::uuid
), live AS (
    SELECT t.id, t.sort_key FROM t WHERE NOT t.deleted ORDER BY t.sort_key DESC, t.id DESC LIMIT 1
)
SELECT coalesce((SELECT max(t.sort_key) FROM t), '')::text AS last,
    coalesce((SELECT live.sort_key FROM live), '')::text AS last_live,
    (SELECT live.id FROM live)::uuid AS last_live_id;

-- name: UpdateQuestTaskName :one
-- UpdateQuestTaskName renames the task, unless it has the name already, and
-- returns its new revision, or no row if it does.
UPDATE quest_task SET name = @name, rev = rev + 1, updated_at = now(), updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id AND name <> @name
RETURNING rev;

-- name: UpdateQuestTaskKey :one
-- UpdateQuestTaskKey changes the task's key, unless it has the key already,
-- and returns its new revision, or no row if it does.
UPDATE quest_task SET key = @key, rev = rev + 1, updated_at = now(), updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id AND key <> @key
RETURNING rev;

-- name: UpdateQuestTaskOptional :one
-- UpdateQuestTaskOptional makes the task optional, or not, unless it is so
-- already, and returns its new revision, or no row if it is.
UPDATE quest_task SET optional = @optional, rev = rev + 1, updated_at = now(), updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id AND optional <> @optional
RETURNING rev;

-- name: MoveQuestTask :one
-- MoveQuestTask places the task at the order sort_key among its quest's,
-- unless it is there already, and returns its new revision, or no row if it
-- is.
UPDATE quest_task SET "order" = @sort_key, rev = rev + 1, updated_at = now(), updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id AND "order" <> @sort_key
RETURNING rev;

-- name: TrashQuestTask :one
-- TrashQuestTask deletes the task to the project's trash, unless it is there
-- already, and returns its new revision, or no row if it is.
UPDATE quest_task SET deleted_at = now(), rev = rev + 1, updated_at = now(), updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id AND deleted_at IS NULL
RETURNING rev;

-- name: RestoreQuestTask :one
-- RestoreQuestTask takes the task out of the project's trash, unless it is
-- not there, and returns its new revision, or no row if it is not.
UPDATE quest_task SET deleted_at = NULL, rev = rev + 1, updated_at = now(), updated_by = @updated_by
WHERE workspace_id = @workspace_id AND project_id = @project_id AND id = @id AND deleted_at IS NOT NULL
RETURNING rev;
