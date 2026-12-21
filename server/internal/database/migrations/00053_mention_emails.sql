-- +goose Up

-- Whether an account's user is emailed the mentions of them (PRD
-- FR-COMMENT-02, plan item 130, note N146), which package account keeps as
-- the account's own setting, and the job of each mention's notification reads
-- as it emails it (package notification): on, for the accounts made before it
-- too, until the user turns it off.
--
-- "user" is no tenant table, and the application's login may already read and
-- change each of its columns, as the maintenance login may read them, so the
-- column needs no grant and no view of its own.
ALTER TABLE "user" ADD COLUMN mention_emails boolean NOT NULL DEFAULT true;
