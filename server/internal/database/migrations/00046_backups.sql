-- +goose Up

-- Backups (PRD FR-DATA-05, NFR-BAK-01, R13, plan item 113, note N120): when
-- the instance's last backup was taken, which `storycreep backup` records once
-- it has written the whole archive, as the time of the database's snapshot
-- that the archive holds, and `storycreep restore` records as the restored
-- archive's, or null until a backup is taken. `storycreep doctor` says how old
-- it is, and the instance admin screen of plan item 114 is to warn while there
-- is none (FR-ADMIN-03). Both commands connect as the admin login, a superuser,
-- so the
-- application needs no grant to change it; it reads it as it reads the rest
-- of the row.
ALTER TABLE instance ADD COLUMN last_backup_at timestamptz;
