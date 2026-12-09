-- +goose Up

-- Retention (PRD FR-GDPR-03, FR-TEN-07, plan item 112, note N119). Each
-- workspace keeps its operation log, its trash, and its idempotency records
-- for as long as its settings say (package retention), and the instance keeps
-- its audit log for as long as STORYCREEP_AUDIT_RETENTION_DAYS says. A job of
-- each deletes what has passed its time, every hour.

-- The operation log's compaction: once an operation is older than its
-- workspace's retention of the log, the compaction job of package commands
-- deletes it and folds what it said of each entity that it changed into the
-- entity's row of entity_history, in one statement, in a transaction of the
-- workspace. It is not among the maintenance role's jobs (§5.4), so the
-- application may now delete the log's rows; it still never changes one. The
-- record of the applied commands, applied_command, stays whole (AC3).
GRANT DELETE ON operation TO storycreep_app;

-- The job finds the operations of each project that are older than the
-- retention, by when they were applied: a batch's operation is added with the
-- time that its transaction started, which may come a moment before the
-- time of the batch before it, whose lock it waited for, so the times of a
-- project's seqs are not in order, and the job deletes exactly those that are
-- old enough, whatever their seqs (AC1).
CREATE INDEX operation_created ON operation (workspace_id, project_id, created_at);

-- The summary of the compacted history of each entity that a compacted
-- operation changed: how many of the compacted batches changed it, and the
-- first and the last of them, each with its seq, when it was applied, and by
-- whom, and the entity's revision after the last. An entity has one row,
-- which each compaction adds its batches to, whether it still exists or not,
-- as the operation log keeps the operations of an entity purged from the
-- trash. Nothing reads it yet: it keeps who changed what, and when, of the
-- history that compaction drops, for the activity feed (FR-TEN-09), which
-- reads the history of a project. The project's hard deletion deletes it with
-- the project, and an account's deletion clears the account from it, as from
-- the operation log.
CREATE TABLE entity_history (
	workspace_id uuid NOT NULL REFERENCES workspace ON DELETE CASCADE,
	project_id uuid NOT NULL,
	-- The entity's kind, as the operation log's entity_refs name it, such as
	-- node, and its ID.
	entity_kind text NOT NULL,
	entity_id uuid NOT NULL,
	-- How many compacted batches changed the entity.
	changes bigint NOT NULL CHECK (changes > 0),
	-- The first of them, and the user who applied it, or null once the
	-- account is deleted.
	first_seq bigint NOT NULL CHECK (first_seq > 0),
	first_changed_at timestamptz NOT NULL,
	first_changed_by uuid REFERENCES "user" ON DELETE SET NULL,
	-- The last of them, the entity's revision after it, and the user who
	-- applied it.
	last_seq bigint NOT NULL CHECK (last_seq >= first_seq),
	last_rev bigint NOT NULL,
	last_changed_at timestamptz NOT NULL,
	last_changed_by uuid REFERENCES "user" ON DELETE SET NULL,
	PRIMARY KEY (workspace_id, project_id, entity_kind, entity_id),
	FOREIGN KEY (workspace_id, project_id) REFERENCES project (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX entity_history_first_changed_by ON entity_history (first_changed_by);
CREATE INDEX entity_history_last_changed_by ON entity_history (last_changed_by);
-- Analyzed after 50 changed rows, however large it is, as every table with a
-- project_id is (00037).
ALTER TABLE entity_history SET (autovacuum_analyze_scale_factor = 0, autovacuum_analyze_threshold = 50);

ALTER TABLE entity_history ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON entity_history TO storycreep_app
	USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON entity_history TO storycreep_app;
GRANT SELECT ON entity_history TO storycreep_maintenance;

-- The audit log's retention: the retention job deletes, through the
-- maintenance path (§5.4), the entries older than
-- STORYCREEP_AUDIT_RETENTION_DAYS, of every workspace, of none, and of the
-- workspaces deleted for good, and records each of its deletions in an entry
-- of its own, which belongs to no workspace. The application still may
-- neither change nor delete an entry (FR-TEN-07 AC1). The job reads the
-- oldest entries first.
GRANT DELETE ON audit_entry TO storycreep_maintenance;
CREATE INDEX audit_entry_created ON audit_entry (created_at);
