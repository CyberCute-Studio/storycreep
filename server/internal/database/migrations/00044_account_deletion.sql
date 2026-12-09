-- +goose Up

-- Account deletion (PRD FR-GDPR-02, plan item 111, note N118). A user deletes
-- their account by setting its status to pending_deletion (package account),
-- which every sign-in, session, and API token refuses at once, as each reads
-- an account whose status is active, with when the deletion was requested and
-- when its grace period of 30 days ends. The user may cancel it until then,
-- with a link that a key of the instance signs, which needs no sign-in, and
-- which sets the status back to active and clears both. Once the grace period
-- has passed, the hard-deletion job takes the account, by setting its status
-- to deleted, which no cancellation may then undo, deletes the files of its
-- personal-data exports, and then the account's row through the maintenance
-- path (§5.4), whose foreign keys delete what was the account's own, its
-- sessions, memberships, API tokens, notifications, and exports, and leave the
-- content that it wrote to the workspaces, naming no one, which the API shows
-- as a former member's, the tombstone; and records that in the audit log,
-- whose entries keep the account's ID, without its name or address.

-- The deletion's two times are set together, while it is pending and once
-- the job has taken it, and only then. No code set either status before, so
-- an account that has one had it set by hand, as by an operator: it gets the
-- whole grace period from now, as pending, so that the job, which deletes a
-- taken account at once, deletes none of them before an operator has had 30
-- days to set it back.
ALTER TABLE "user" ADD COLUMN deleted_at timestamptz,
	ADD COLUMN hard_delete_after timestamptz;
UPDATE "user" SET status = 'pending_deletion', deleted_at = now(), hard_delete_after = now() + interval '30 days'
	WHERE status IN ('pending_deletion', 'deleted');
ALTER TABLE "user" ADD CONSTRAINT user_deletion
	CHECK ((status IN ('pending_deletion', 'deleted')) = (deleted_at IS NOT NULL)
		AND (deleted_at IS NULL) = (hard_delete_after IS NULL));

-- The hard-deletion job reads the accounts whose grace period has passed, and
-- those that it took and has not yet deleted.
CREATE INDEX user_hard_delete ON "user" (hard_delete_after) WHERE status IN ('pending_deletion', 'deleted');

-- A workspace whose only member deleted their account is deleted with it, as
-- nobody would be left who could reach it: its deletion is pending until the
-- account's grace period ends, and the account's cancellation cancels it too.
-- deleted_with_account names the account, while the deletion is pending, and
-- the hard deletion of the workspace waits for the account's, so that no
-- cancellation of the account finds its workspace gone.
ALTER TABLE workspace ADD COLUMN deleted_with_account uuid REFERENCES "user" ON DELETE SET NULL,
	ADD CONSTRAINT workspace_deleted_with_account CHECK (deleted_with_account IS NULL OR status = 'pending_deletion');
CREATE INDEX workspace_deleted_with_account ON workspace (deleted_with_account) WHERE deleted_with_account IS NOT NULL;

-- The key that signs the links that cancel an account's deletion, made as the
-- audit_email key is (00006). A link names the account and the moment of its
-- deletion, so that it works for that deletion alone.
INSERT INTO instance_key (name, key)
	VALUES ('account_deletion', sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid())));

-- The hard deletion deletes the account's row, which it may already (00043);
-- the accounts of the imported identities that stand for it in other
-- workspaces' imports (N91), which their imported_user rows go with by their
-- foreign key; the invitations of every workspace to its email address, which
-- hold the address; revokes the open invitations that it made or whose link
-- it was last given, as a membership's removal does; and records, as a
-- membership's removal does too, that each workspace that it was a member of
-- has one member less (package usage).
GRANT DELETE ON invite TO storycreep_maintenance;
GRANT UPDATE (revoked_at, updated_at) ON invite TO storycreep_maintenance;
GRANT INSERT ON usage_delta TO storycreep_maintenance;
