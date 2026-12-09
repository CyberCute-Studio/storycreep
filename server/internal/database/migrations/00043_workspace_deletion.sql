-- +goose Up

-- Workspace deletion (PRD FR-TEN-05, FR-ASSET-01 AC3, plan item 110, note
-- N117). An owner deletes a workspace by setting its status to
-- pending_deletion (package workspace), which every query that finds a
-- workspace for a request refuses at once (AC1), with when the deletion was
-- requested and when the grace period that STORYCREEP_WORKSPACE_DELETION_GRACE
-- sets ends. An owner may cancel it until then (AC3), which sets the status
-- back to active and clears both. Once the grace period has passed, the
-- hard-deletion job takes the workspace, which no cancellation may then,
-- deletes the workspace's blobs, and then the workspace's row through the
-- maintenance path (§5.4), whose foreign keys delete every row of every tenant
-- table with it, and the accounts of its imported identities, and records that
-- in the audit log, whose entries outlive the workspace (AC2).

-- The deletion's two times are set together, and only while it is pending.
ALTER TABLE workspace ADD CONSTRAINT workspace_deletion
	CHECK ((status = 'pending_deletion') = (deleted_at IS NOT NULL)
		AND (deleted_at IS NULL) = (hard_delete_after IS NULL));

-- The hard-deletion job reads the workspaces whose grace period has passed.
CREATE INDEX workspace_hard_delete ON workspace (hard_delete_after) WHERE status = 'pending_deletion';

-- The workspaces whose rows the hard deletion deleted, until the job has
-- deleted the blobs that a job of the workspace stored under its prefix of the
-- assets' store meanwhile, as one that retried a thumbnail: nothing else would
-- ever find those, as the orphan reconciliation reaches only the workspaces
-- that exist. The maintenance path adds the workspace's row with the deletion
-- of its rows, and the job deletes it once the store holds none of its blobs,
-- and purged_at is long enough ago that no job of the workspace stores
-- another, retrying each run until then. It spans workspaces, of which it holds only
-- the IDs, so it has no workspace_id and no row-level security (§5.4).
CREATE TABLE purged_workspace (
	id uuid PRIMARY KEY,
	purged_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, DELETE ON purged_workspace TO storycreep_app;

-- The hard deletion deletes the workspace's row, the accounts of its imported
-- identities, which no other workspace's identity is, and records an entry of
-- the audit log of the workspace, as the maintenance run that it is, and the
-- workspace's row of purged_workspace. The foreign keys' cascades delete the
-- rest as the owners of the tables, whom row-level security does not hold in
-- them, so the role needs no privilege of the tenant tables but the SELECT
-- that counts their rows.
GRANT DELETE ON workspace, "user" TO storycreep_maintenance;
GRANT INSERT ON audit_entry TO storycreep_maintenance;
GRANT SELECT, INSERT ON purged_workspace TO storycreep_maintenance;
