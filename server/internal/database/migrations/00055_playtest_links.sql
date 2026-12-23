-- +goose Up

-- Shareable playtest links (PRD FR-PLAY-07, §5.3, plan item 135, note N149),
-- which package playtest keeps: links that a project's owners, admins, and
-- editors make to one of its snapshots, with which whoever holds one plays
-- the snapshot in the browser without an account, and leaves feedback, which
-- is a comment of the project.

-- A playtest link of a snapshot, a credential of the workspace, which nothing
-- but its revocation changes. It is found by the hash of its secret in a
-- transaction of its workspace, which the token that the link carries names
-- by the project's ID (route_project_workspace), so that it needs no way past
-- row-level security of its own (§5.4). It works until it expires or is
-- revoked, while its creator could make it, as package playtest checks at
-- each request.
CREATE TABLE playtest_link (
	id uuid PRIMARY KEY,
	workspace_id uuid NOT NULL REFERENCES workspace ON DELETE CASCADE,
	project_id uuid NOT NULL,
	snapshot_id uuid NOT NULL,
	-- What the link is for, or whom it was given to, which its feedback
	-- shows, of 1 to 100 characters (package playtest, MaxNameLength).
	name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
	-- The SHA-256 hash of the link's secret.
	token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
	-- The argon2id hash of the link's password, or null for a link without.
	password_hash text,
	expires_at timestamptz NOT NULL,
	revoked_at timestamptz,
	-- Who made the link, which works no longer than they may make one.
	created_by uuid NOT NULL REFERENCES "user" ON DELETE CASCADE,
	created_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now(),
	FOREIGN KEY (workspace_id, project_id) REFERENCES project (workspace_id, id) ON DELETE CASCADE,
	FOREIGN KEY (workspace_id, project_id, snapshot_id) REFERENCES snapshot (workspace_id, project_id, id)
		ON DELETE CASCADE
);
-- A project's links that are not revoked, in the order of their IDs, which
-- its list reads.
CREATE INDEX playtest_link_project ON playtest_link (workspace_id, project_id, id) WHERE revoked_at IS NULL;
-- The cascades of the snapshots' and the accounts' deletions, and the links
-- that the removal of a member revokes.
CREATE INDEX playtest_link_snapshot ON playtest_link (workspace_id, project_id, snapshot_id);
CREATE INDEX playtest_link_created_by ON playtest_link (created_by);
-- Analyzed after 50 changed rows, however large it is, as every table with a
-- project_id is (00037).
ALTER TABLE playtest_link SET (autovacuum_analyze_scale_factor = 0, autovacuum_analyze_threshold = 50);

ALTER TABLE playtest_link ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON playtest_link TO storycreep_app
	USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

-- The application adds the links and revokes them. They are deleted with
-- their snapshot, their project, or their creator's account alone.
GRANT SELECT, INSERT ON playtest_link TO storycreep_app;
GRANT UPDATE (revoked_at, updated_at) ON playtest_link TO storycreep_app;
GRANT SELECT ON playtest_link TO storycreep_maintenance;

-- The feedback of a playtest is a comment that no account wrote (FR-PLAY-07):
-- it starts a thread, and holds, in place of its author, the version of the
-- snapshot that was played, the name of the link that it came through, both
-- as they were when it was posted, so that it says so still once the link is
-- gone, and the name that the tester gave, if they gave one.
ALTER TABLE comment
	ADD COLUMN playtest_version text CHECK (length(playtest_version) BETWEEN 1 AND 100),
	ADD COLUMN playtest_link_name text CHECK (length(playtest_link_name) BETWEEN 1 AND 100),
	ADD COLUMN tester_name text CHECK (length(tester_name) BETWEEN 1 AND 100),
	ADD CHECK ((playtest_version IS NULL) = (playtest_link_name IS NULL)),
	ADD CHECK (playtest_version IS NOT NULL OR tester_name IS NULL),
	ADD CHECK (playtest_version IS NULL OR (created_by IS NULL AND parent_id IS NULL));

-- The live view's columns are the table's, the new ones too.
CREATE OR REPLACE VIEW live_comment WITH (security_invoker = true) AS
	SELECT c.* FROM comment c
	JOIN comment_thread_target t ON t.workspace_id = c.workspace_id AND t.project_id = c.project_id
		AND t.thread_id = c.thread_id
	WHERE c.deleted_at IS NULL AND t.target_live;
