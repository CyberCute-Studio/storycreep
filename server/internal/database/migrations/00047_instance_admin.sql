-- +goose Up

-- The instance admin screens (PRD FR-ADMIN-03, plan item 114, note N121): an
-- instance admin suspends and deletes accounts and workspaces.
--
-- A suspended account, as a suspended workspace, is one that an instance
-- admin suspended, at suspended_at, until one lifts the suspension. Its status
-- is suspended, which every query that finds an account or a workspace for a
-- request refuses, as it does one whose deletion is pending, so that the
-- account signs in nowhere and its sessions and API tokens are refused, and
-- every route of the workspace answers every member as though it did not
-- exist. suspended_at stays set while a deletion of the account or the
-- workspace is pending, so that a cancellation of the deletion makes it
-- suspended again, rather than active, and an admin may lift the suspension
-- meanwhile, which clears it.
--
-- No code set an account's status to suspended before, so an account that has
-- it had it set by hand, as by an operator, and is suspended from now.
ALTER TABLE "user" ADD COLUMN suspended_at timestamptz;
UPDATE "user" SET suspended_at = now() WHERE status = 'suspended';
ALTER TABLE "user" ADD CONSTRAINT user_suspension
	CHECK ((status = 'suspended') <= (suspended_at IS NOT NULL)
		AND (status NOT IN ('active', 'imported') OR suspended_at IS NULL));

-- An instance admin's deletion of an account, which only an instance admin
-- may cancel: the link of its user's own deletion, which an admin's deletion
-- makes the admins' alone to cancel, no longer cancels it, and no email of a
-- link is sent for it. It stays set while the hard-deletion job deletes the
-- account, whose row then goes.
ALTER TABLE "user" ADD COLUMN deleted_by_instance_admin boolean NOT NULL DEFAULT false,
	ADD CONSTRAINT user_deleted_by_instance_admin
		CHECK (NOT deleted_by_instance_admin OR status IN ('pending_deletion', 'deleted'));

ALTER TABLE workspace DROP CONSTRAINT workspace_status_check,
	ADD CONSTRAINT workspace_status_check CHECK (status IN ('active', 'suspended', 'pending_deletion')),
	ADD COLUMN suspended_at timestamptz,
	-- An instance admin's deletion of a workspace, which only an instance
	-- admin may cancel: its owners neither list it among the deletions that
	-- they may cancel nor cancel it, so that one whom an admin suspended, or
	-- deleted, cannot undo it.
	ADD COLUMN deleted_by_instance_admin boolean NOT NULL DEFAULT false,
	ADD CONSTRAINT workspace_suspension
		CHECK ((status = 'suspended') <= (suspended_at IS NOT NULL)
			AND (status <> 'active' OR suspended_at IS NULL)),
	ADD CONSTRAINT workspace_deleted_by_instance_admin
		CHECK (NOT deleted_by_instance_admin OR status = 'pending_deletion');
