-- +goose Up

-- What a restoration of a project's draft from a snapshot replaced (PRD
-- FR-SNAP-05, plan item 132, note N148), which package restoration keeps so
-- that the restoration can be undone: a command draft.restore, or the
-- draft.revert that undoes one, may change every entity of the project, and
-- its undo, one command, names the command that it undoes rather than hold
-- the content of each, which the operation log's inverse, and the batch's
-- answer, could not carry.

-- The content of an entity as it was before the command command_id, a
-- command of the project's operation log, changed it: as package restoration
-- writes it, without who changed it or when, and with whether it was in the
-- project's trash. An entity that the command created is kept as one that was
-- in the trash, where the command's undo puts it, as the undo of any creation
-- does. The compaction of the operation log deletes the rows with the
-- operation that they undo, which cannot be undone from then on, and the
-- project's hard deletion deletes them with the project.
CREATE TABLE draft_restoration (
	workspace_id uuid NOT NULL REFERENCES workspace ON DELETE CASCADE,
	project_id uuid NOT NULL,
	command_id uuid NOT NULL,
	-- The entity's kind, as the operation log's entity_refs name it, such as
	-- node, and its ID.
	entity_kind text NOT NULL,
	entity_id uuid NOT NULL,
	content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
	PRIMARY KEY (workspace_id, project_id, command_id, entity_kind, entity_id),
	FOREIGN KEY (workspace_id, project_id) REFERENCES project (workspace_id, id) ON DELETE CASCADE
);
-- Analyzed after 50 changed rows, however large it is, as every table with a
-- project_id is (00037).
ALTER TABLE draft_restoration SET (autovacuum_analyze_scale_factor = 0, autovacuum_analyze_threshold = 50);

ALTER TABLE draft_restoration ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON draft_restoration TO storycreep_app
	USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

-- The application adds the rows, and deletes them as it compacts the log.
GRANT SELECT, INSERT, DELETE ON draft_restoration TO storycreep_app;
GRANT SELECT ON draft_restoration TO storycreep_maintenance;
