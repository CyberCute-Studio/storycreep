-- +goose Up

-- Quests and their tasks (PRD FR-QUEST-01, §5.3, plan item 141, notes N157
-- and N158): what a player sets out to do, each with its tasks, in order,
-- which package quest keeps. Every change of them is a command of the
-- pipeline (package commands), which increments the changed row's rev (§5.7,
-- ADR-006).

-- A folder may hold quests, as it may components.
ALTER TABLE folder DROP CONSTRAINT folder_kind_check,
	ADD CONSTRAINT folder_kind_check CHECK (kind IN ('board', 'variable', 'component', 'quest'));

-- A quest of a project (FR-QUEST-01): its key, an identifier of the
-- expression language (§5.8.1, package ident), compared by its bytes, unique
-- among the project's quests that are not in the trash, and apart from every
-- other kind's; its name; its description, a rich-text document in its
-- canonical form (package richtext); and whether it completes itself once its
-- tasks are done (FR-QUEST-05). It sits in a folder of quests, or at the
-- top, ordered among the folder's children by its order, a key of package
-- orderkey, as a component is among a folder of components'. A deleted quest
-- is in the project's trash, with deleted_at, and its tasks are in the trash
-- with it. A project has at most 500 quests that are not in the trash, which
-- the commands hold it to (package quest, MaxQuests).
CREATE TABLE quest (
	id uuid PRIMARY KEY,
	workspace_id uuid NOT NULL REFERENCES workspace ON DELETE CASCADE,
	project_id uuid NOT NULL,
	folder_id uuid,
	-- The kind of the quest's folder, which the foreign key to the folder
	-- holds to folders of quests.
	folder_kind text NOT NULL DEFAULT 'quest' CHECK (folder_kind = 'quest'),
	"order" text COLLATE "C" NOT NULL CHECK ("order" ~ '^[0-9A-Za-z]*[1-9A-Za-z]$' AND length("order") <= 128),
	key text COLLATE "C" NOT NULL CHECK (
		key ~ '^[A-Za-z_][A-Za-z0-9_]*$' AND length(key) <= 64
		AND key NOT IN ('true', 'false', 'and', 'or', 'not', 'global', 'board', 'null', 'if', 'else', 'elseif')
	),
	-- At most 100 characters, as the commands' payloads take (package quest,
	-- MaxNameLength), as a component's name is (00022).
	name text NOT NULL CHECK (length(name) <= 100),
	description jsonb NOT NULL DEFAULT '{"type": "doc", "content": [{"type": "paragraph"}]}'
		CHECK (jsonb_typeof(description) = 'object'),
	completes_itself boolean NOT NULL DEFAULT true,
	-- Incremented by every command that changes the quest.
	rev bigint NOT NULL DEFAULT 1 CHECK (rev >= 1),
	deleted_at timestamptz,
	created_by uuid REFERENCES "user" ON DELETE SET NULL,
	updated_by uuid REFERENCES "user" ON DELETE SET NULL,
	created_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now(),
	UNIQUE (workspace_id, id),
	UNIQUE (workspace_id, project_id, id),
	FOREIGN KEY (workspace_id, project_id) REFERENCES project (workspace_id, id) ON DELETE CASCADE,
	-- A folder that is deleted for good leaves its quests at the top.
	FOREIGN KEY (workspace_id, project_id, folder_kind, folder_id)
		REFERENCES folder (workspace_id, project_id, kind, id) ON DELETE SET NULL (folder_id)
);
-- The keys of the quests that are not in the trash, unique within their
-- project, and the quests that the limit counts.
CREATE UNIQUE INDEX quest_key ON quest (workspace_id, project_id, key) WHERE deleted_at IS NULL;
CREATE INDEX quest_folder ON quest (workspace_id, project_id, folder_id);
CREATE INDEX quest_created_by ON quest (created_by);
CREATE INDEX quest_updated_by ON quest (updated_by);
-- The quests of each project's trash, by when they were deleted, which the
-- trash's list reads, newest first, and its purge, oldest first.
CREATE INDEX quest_trash ON quest (workspace_id, project_id, deleted_at) WHERE deleted_at IS NOT NULL;
-- Analyzed after 50 changed rows, however large it is, as every table with a
-- project_id is (00037).
ALTER TABLE quest SET (autovacuum_analyze_scale_factor = 0, autovacuum_analyze_threshold = 50);

-- A task of a quest (FR-QUEST-01), which is fixed once it is created: its
-- key, an identifier unique among its quest's tasks that are not in the
-- trash, its name, and whether the quest completes without it. It sits among
-- its quest's tasks, ordered by its order, a key of package orderkey, then by
-- its ID. A deleted task is in the project's trash, unlisted, with
-- deleted_at; a task of a quest in the trash is in the trash with it, without
-- a deleted_at of its own, so that restoring the quest brings back the tasks
-- that its deletion took, and no task that was deleted before it. The purge
-- of a quest deletes its tasks, by the cascade of their foreign key to it. A
-- quest has at most 50 tasks that are not deleted, which the commands hold it
-- to (package quest, MaxTasks).
CREATE TABLE quest_task (
	id uuid PRIMARY KEY,
	workspace_id uuid NOT NULL REFERENCES workspace ON DELETE CASCADE,
	project_id uuid NOT NULL,
	quest_id uuid NOT NULL,
	"order" text COLLATE "C" NOT NULL CHECK ("order" ~ '^[0-9A-Za-z]*[1-9A-Za-z]$' AND length("order") <= 128),
	key text COLLATE "C" NOT NULL CHECK (
		key ~ '^[A-Za-z_][A-Za-z0-9_]*$' AND length(key) <= 64
		AND key NOT IN ('true', 'false', 'and', 'or', 'not', 'global', 'board', 'null', 'if', 'else', 'elseif')
	),
	name text NOT NULL CHECK (length(name) <= 100),
	optional boolean NOT NULL DEFAULT false,
	-- Incremented by every command that changes the task.
	rev bigint NOT NULL DEFAULT 1 CHECK (rev >= 1),
	deleted_at timestamptz,
	created_by uuid REFERENCES "user" ON DELETE SET NULL,
	updated_by uuid REFERENCES "user" ON DELETE SET NULL,
	created_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now(),
	UNIQUE (workspace_id, id),
	UNIQUE (workspace_id, project_id, id),
	FOREIGN KEY (workspace_id, project_id) REFERENCES project (workspace_id, id) ON DELETE CASCADE,
	FOREIGN KEY (workspace_id, project_id, quest_id) REFERENCES quest (workspace_id, project_id, id)
		ON DELETE CASCADE
);
-- The keys of each quest's tasks that are not deleted, unique within it, and
-- the tasks that the limit counts.
CREATE UNIQUE INDEX quest_task_key ON quest_task (workspace_id, project_id, quest_id, key) WHERE deleted_at IS NULL;
CREATE INDEX quest_task_quest ON quest_task (workspace_id, project_id, quest_id);
CREATE INDEX quest_task_created_by ON quest_task (created_by);
CREATE INDEX quest_task_updated_by ON quest_task (updated_by);
CREATE INDEX quest_task_trash ON quest_task (workspace_id, project_id, deleted_at) WHERE deleted_at IS NOT NULL;
ALTER TABLE quest_task SET (autovacuum_analyze_scale_factor = 0, autovacuum_analyze_threshold = 50);

ALTER TABLE quest ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON quest TO storycreep_app
	USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
ALTER TABLE quest_task ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON quest_task TO storycreep_app
	USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

-- What is not in the project's trash (package trash), which everything that
-- reads the project's content reads it through: the quests that are not
-- deleted, and the tasks that are not deleted themselves, nor of a quest that
-- is.
CREATE VIEW live_quest WITH (security_invoker = true) AS
	SELECT q.* FROM quest q WHERE q.deleted_at IS NULL;
CREATE VIEW live_quest_task WITH (security_invoker = true) AS
	SELECT t.* FROM quest_task t
	WHERE t.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM quest q WHERE q.workspace_id = t.workspace_id
		AND q.project_id = t.project_id AND q.id = t.quest_id AND q.deleted_at IS NOT NULL);

-- The application adds the rows and changes them, deletes them to the trash
-- by a change of their deleted_at, and for good in the trash's purge.
GRANT SELECT, INSERT, UPDATE, DELETE ON quest, quest_task TO storycreep_app;
GRANT SELECT ON quest, quest_task TO storycreep_maintenance;
GRANT SELECT ON live_quest, live_quest_task TO storycreep_app, storycreep_maintenance;

-- The index of what the project's content reads (00027, package dependency)
-- holds what a quest's description names too, by the quest, of no board, as
-- it holds what a component's does.
ALTER TABLE expression_ref
	ADD COLUMN quest_id uuid,
	ADD FOREIGN KEY (workspace_id, project_id, quest_id) REFERENCES quest (workspace_id, project_id, id)
		ON DELETE CASCADE,
	DROP CONSTRAINT expression_ref_check,
	ADD CONSTRAINT expression_ref_site_check
		CHECK (num_nonnulls(expression_id, node_id, connection_id, component_id, quest_id) = 1),
	DROP CONSTRAINT expression_ref_check1,
	ADD CONSTRAINT expression_ref_board_check
		CHECK ((board_id IS NULL) = (num_nonnulls(component_id, quest_id) = 1)),
	DROP CONSTRAINT expression_ref_workspace_id_expression_id_node_id_connectio_key,
	ADD CONSTRAINT expression_ref_site_key UNIQUE NULLS NOT DISTINCT (workspace_id, expression_id, node_id,
		connection_id, component_id, quest_id, target_kind, target_id, attribute_def_id, access);
-- The rows of each quest's description, which the derivation replaces, and
-- the cascade of the quest's purge deletes.
CREATE INDEX expression_ref_quest ON expression_ref (workspace_id, quest_id) WHERE quest_id IS NOT NULL;

-- Project search finds quests too (FR-PROJ-03): a document of each quest,
-- whose title is its name, and whose body its key, its description, and its
-- tasks' names and keys (package search).
ALTER TABLE search_entry DROP CONSTRAINT search_entry_kind_check,
	ADD CONSTRAINT search_entry_kind_check
		CHECK (kind IN ('node', 'connection', 'variable', 'component', 'comment', 'quest')),
	ADD COLUMN quest_id uuid GENERATED ALWAYS AS (CASE WHEN kind = 'quest' THEN entity_id END) STORED,
	ADD FOREIGN KEY (workspace_id, project_id, quest_id) REFERENCES quest (workspace_id, project_id, id)
		ON DELETE CASCADE;
-- The cascade of the quests' purges.
CREATE INDEX search_entry_quest ON search_entry (workspace_id, project_id, quest_id) WHERE quest_id IS NOT NULL;
