-- +goose Up

-- Canvas annotations (PRD FR-EDIT-12, §5.3, plan note N140), which package
-- annotation keeps: the labelled frames that a board's authors group its nodes
-- in, and the notes that they leave beside them. They are no part of the
-- story: the published format holds none of them. Every change of an
-- annotation is a command of the pipeline (package commands), which increments
-- its rev (§5.7, ADR-006).

-- An annotation of a board: a frame or a note, as its kind says, which is
-- fixed once it is created, as its board is. Its text is a rich-text document
-- in its canonical form (package richtext), a note's of formatting and links,
-- and a frame's label, one paragraph of plain text, either of which may be
-- empty. Its position and its size, which it always has, are in units of its
-- board's canvas, held to 2 decimal places as a node's are (FR-EDIT-02 AC4).
-- What a frame holds is not stored: it is what lies inside it as the canvas
-- shows the board, which a move of the frame names (annotation.move). A
-- deleted annotation is in the project's trash, unlisted, with deleted_at,
-- from which the undo of its deletion restores it, and which purges it once
-- its time there has passed (package trash); one of a board in the trash is in
-- the trash with it, and comes back with it. The purge of a board deletes its
-- annotations, by the cascade of their foreign key to it.
CREATE TABLE annotation (
	id uuid PRIMARY KEY,
	workspace_id uuid NOT NULL REFERENCES workspace ON DELETE CASCADE,
	project_id uuid NOT NULL,
	board_id uuid NOT NULL,
	kind text NOT NULL CHECK (kind IN ('note', 'frame')),
	text jsonb NOT NULL CHECK (jsonb_typeof(text) = 'object'),
	-- The bounds of package geometry, which the payloads' schemas take: change
	-- both at once.
	x numeric(12, 2) NOT NULL CHECK (abs(x) <= 1000000000),
	y numeric(12, 2) NOT NULL CHECK (abs(y) <= 1000000000),
	width numeric(12, 2) NOT NULL CHECK (width BETWEEN 1 AND 100000),
	height numeric(12, 2) NOT NULL CHECK (height BETWEEN 1 AND 100000),
	-- Incremented by every command that changes the annotation.
	rev bigint NOT NULL DEFAULT 1 CHECK (rev >= 1),
	deleted_at timestamptz,
	-- The users who created the annotation and changed it last, or null once
	-- their accounts are deleted.
	created_by uuid REFERENCES "user" ON DELETE SET NULL,
	updated_by uuid REFERENCES "user" ON DELETE SET NULL,
	created_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now(),
	UNIQUE (workspace_id, id),
	FOREIGN KEY (workspace_id, project_id) REFERENCES project (workspace_id, id) ON DELETE CASCADE,
	FOREIGN KEY (workspace_id, project_id, board_id) REFERENCES board (workspace_id, project_id, id)
		ON DELETE CASCADE
);
-- A board's annotations, which its canvas reads, in the order of their IDs.
CREATE INDEX annotation_board ON annotation (workspace_id, project_id, board_id, id);
CREATE INDEX annotation_created_by ON annotation (created_by);
CREATE INDEX annotation_updated_by ON annotation (updated_by);
-- The annotations of each project's trash, by when they were deleted, which
-- the trash's purge reads, oldest first.
CREATE INDEX annotation_trash ON annotation (workspace_id, project_id, deleted_at) WHERE deleted_at IS NOT NULL;
-- Analyzed after 50 changed rows, however large it is, as every table of a
-- project's rows is (00037_project_table_analyze.sql).
ALTER TABLE annotation SET (autovacuum_analyze_scale_factor = 0, autovacuum_analyze_threshold = 50);

ALTER TABLE annotation ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON annotation TO storycreep_app
	USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid);

-- The annotations that are not in the project's trash: neither deleted
-- themselves, nor of a board that is, which everything that reads them reads
-- them through.
CREATE VIEW live_annotation WITH (security_invoker = true) AS
	SELECT a.* FROM annotation a
	WHERE a.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM board b WHERE b.workspace_id = a.workspace_id
		AND b.project_id = a.project_id AND b.id = a.board_id AND b.deleted_at IS NOT NULL);

-- The application adds the rows and changes them, deletes an annotation to the
-- trash by a change of its deleted_at, and for good in the trash's purge.
GRANT SELECT, INSERT, UPDATE, DELETE ON annotation TO storycreep_app;
GRANT SELECT ON annotation TO storycreep_maintenance;
GRANT SELECT ON live_annotation TO storycreep_app, storycreep_maintenance;
