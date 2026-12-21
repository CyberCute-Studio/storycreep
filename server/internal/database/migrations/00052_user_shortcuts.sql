-- +goose Up

-- The keyboard shortcuts that an account's user remapped (PRD FR-EDIT-10,
-- plan item 129, note N145), which are kept with the account, so that they
-- follow its user to every device that they sign in on, and which package
-- account keeps: an object of the ID of each command of the web app's
-- catalog that the user gave keys of their own, as canvas.tidy_board, to the
-- list of those keys, each a binding in its canonical form, which replaces
-- the catalog's default keys of the command; an empty list is a command
-- without a key. A command that the object does not name has its default
-- keys. The server checks only the shape of each binding: the web app decides
-- which keys are allowed, and ignores a stored binding that it refuses, as of
-- a command that its catalog no longer has.
--
-- "user" is no tenant table, and the application's login may already read and
-- change each of its columns, as the maintenance login may read them, so the
-- column needs no grant and no view of its own.
ALTER TABLE "user" ADD COLUMN shortcuts jsonb NOT NULL DEFAULT '{}'::jsonb
	CHECK (jsonb_typeof(shortcuts) = 'object');
