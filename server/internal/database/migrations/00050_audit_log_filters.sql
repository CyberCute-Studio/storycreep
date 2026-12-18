-- +goose Up

-- The audit log's own screen and export (PRD FR-TEN-08, plan note N138): a
-- workspace's owners and admins list its entries newest first, a page at a
-- time, by when each was made and then by its ID (keyset pagination,
-- FR-API-04), filtered by who acted, by the action, by the project, and by a
-- range of times, and export the same entries as CSV or JSON Lines a page at
-- a time (package workspace, WorkspaceAuditLog).

-- The project that an entry is of: its subject, if that is a project, or else
-- the project that its metadata's project_id names, as a grant's, a token's,
-- or a release's does, which package audit writes as it records the entry
-- (Record), and which the project filter reads. It is a column of its own,
-- rather than an index of the metadata, because row-level security, which
-- holds audit_entry, lets an index's condition use only operators that are
-- leakproof, and jsonb's ->> is not one, so that a filter of the metadata
-- would read every entry of the workspace that names a project. Like the
-- entry's other IDs, it has no foreign key, so that it outlives its project.
ALTER TABLE audit_entry ADD COLUMN project_id uuid;

-- The entries made before it get the project that Record would have given
-- them. Their metadata names a project by its UUID, as a grant's and a
-- token's do, or by its ID, prj_ and the UUID in Crockford's base32, as a
-- release's does (package ids), which the function reads; anything else
-- names none, and so does the zero UUID, which no project has, and which
-- Record writes as null.
-- +goose StatementBegin
CREATE FUNCTION pg_temp.audit_project_id(s text) RETURNS uuid LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
	v numeric := 0;
	hex text := '';
BEGIN
	IF s ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
		RETURN NULLIF(s::uuid, '00000000-0000-0000-0000-000000000000');
	END IF;
	IF s IS NULL OR upper(s) !~ '^PRJ_[0-7][0-9ABCDEFGHJKMNPQRSTVWXYZ]{25}$' THEN
		RETURN NULL;
	END IF;
	FOR i IN 5..30 LOOP
		v := v * 32 + strpos('0123456789ABCDEFGHJKMNPQRSTVWXYZ', upper(substr(s, i, 1))) - 1;
	END LOOP;
	FOR i IN 1..32 LOOP
		hex := substr('0123456789abcdef', mod(v, 16)::int + 1, 1) || hex;
		v := div(v, 16);
	END LOOP;
	RETURN NULLIF(hex::uuid, '00000000-0000-0000-0000-000000000000');
END
$$;
-- +goose StatementEnd
UPDATE audit_entry SET project_id = CASE WHEN subject_kind = 'project' THEN subject_id
	ELSE pg_temp.audit_project_id(metadata ->> 'project_id') END
WHERE subject_kind = 'project' OR metadata ? 'project_id';
DROP FUNCTION pg_temp.audit_project_id(text);

-- Each filter reads an index that leads with the workspace and ends with the
-- list's order, so that a page reads the entries that it shows and the next
-- one, rather than the workspace's whole log, however rare what the filter
-- keeps: the workspace's entries by their order, which takes the place of the
-- index of 00004 that lacks the ID; its entries of one actor; its entries of
-- one action; and its entries of one project. audit_entry_actor (00041) does
-- not serve the actor's filter, as it holds the account's entries of every
-- workspace, and of none, as its sign-ins, which a page would read through to
-- reach the few of the workspace's.
CREATE INDEX audit_entry_workspace_order ON audit_entry (workspace_id, created_at, id);
DROP INDEX audit_entry_workspace;
CREATE INDEX audit_entry_workspace_actor ON audit_entry (workspace_id, actor_user_id, created_at, id)
	WHERE actor_user_id IS NOT NULL;
CREATE INDEX audit_entry_workspace_action ON audit_entry (workspace_id, action, created_at, id);
CREATE INDEX audit_entry_workspace_project ON audit_entry (workspace_id, project_id, created_at, id)
	WHERE project_id IS NOT NULL;
