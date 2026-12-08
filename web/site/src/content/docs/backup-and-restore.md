---
title: Backup and restore
description: Back up a Storycreep instance's database and uploaded files with Docker Compose, and restore them into a new instance, or into the same one after a failed upgrade.
section: run
order: 20
---

An instance keeps everything in two places: its PostgreSQL database, in the `db` volume, and the files that its users upload, in the `assets` volume or in an S3 bucket. Back up both, one right after the other. Nothing else holds state: keep a copy of `.env` too, for its settings.

The commands below run in the directory of the instance's `docker-compose.yml`, as [Self-hosting](../../../../../deploy/README.md) sets it up. A later release adds `storycreep backup` and `storycreep restore` commands, which will replace them.

## Back up

While the instance runs, back up the database first, and then the files, so that the archive holds every file that the database refers to:

```sh
docker compose exec db pg_dump -U postgres -Fc -f /tmp/storycreep.dump storycreep
docker compose cp db:/tmp/storycreep.dump storycreep.dump
docker compose exec db rm /tmp/storycreep.dump
docker run --rm --volumes-from "$(docker compose ps --all --quiet app):ro" -v "$PWD":/backup alpine tar -czf /backup/assets.tar.gz -C /var/lib/storycreep/assets .
```

`pg_dump` takes a consistent copy of the database while the server runs, inside the database's container, and `docker compose cp` copies it out as it is. Redirecting `pg_dump`'s output into a file with `>` would not work in every shell: Windows PowerShell 5.1 rewrites the bytes that it redirects, which leaves a backup that cannot be restored. `--volumes-from` gives the archiving container the volumes of the instance's server, read-only, whatever the Compose project is named.

If the files are in a bucket, back up the bucket with its provider's tools, as a copy or a versioned bucket, instead of the last command.

Keep `storycreep.dump` and `assets.tar.gz` together, and away from the machine that they come from.

## Restore into a new instance

On the machine to restore on, with Docker as [Self-hosting](../../../../../deploy/README.md) asks for:

1. Put `docker-compose.yml`, a `.env`, and the two files of the backup in a directory of their own. `.env` may have a new `POSTGRES_PASSWORD`. Leave out the `STORYCREEP_SETUP_` settings: the backup holds the accounts and the workspaces. Set `STORYCREEP_IMAGE` to the version that the backup was taken with, or a newer one, never an older one, whose server refuses a database that a newer one has migrated.
2. Start the instance once, so that the server creates the database's logins, and wait until `docker compose ps` shows both services as `healthy`:

   ```sh
   docker compose up -d
   ```

   Its log says that first-run setup is pending, which the restore completes.
3. Stop the server:

   ```sh
   docker compose stop app
   ```

4. Replace its database with the backup:

   ```sh
   docker compose cp storycreep.dump db:/tmp/storycreep.dump
   docker compose exec db dropdb -U postgres storycreep
   docker compose exec db createdb -U postgres storycreep
   docker compose exec db pg_restore -U postgres -d storycreep --exit-on-error /tmp/storycreep.dump
   docker compose exec db rm /tmp/storycreep.dump
   ```

5. Replace its files with the archive's:

   ```sh
   docker run --rm --volumes-from "$(docker compose ps --all --quiet app)" -v "$PWD":/backup alpine sh -c 'find /var/lib/storycreep/assets -mindepth 1 -delete && tar -xzf /backup/assets.tar.gz -C /var/lib/storycreep/assets && rm -f /var/lib/storycreep/assets/storycreep-owner'
   ```

   This removes the archive's `storycreep-owner`, by which the backed-up database claimed the files: the restored database is another one to the job that deletes the files that no row refers to, which would otherwise delete none for a week. The restored instance claims them as it starts.
6. Start the server:

   ```sh
   docker compose up -d
   ```

   It applies the migrations that its version has and the backup lacks. Sign in with an account of the backup.

If the files are in a bucket, skip step 5, and set `STORYCREEP_ASSET_STORAGE` to the bucket that holds them: the restored database names the bucket of the instance that it was backed up from. Never let two running instances share a bucket. A restore that takes the place of an instance that is gone may use its bucket, once you delete `storycreep-owner` from it; one that runs beside it, as one to rehearse a restore on, needs a bucket of its own, with a copy of the files. [Uploaded files](../../../../../deploy/README.md#uploaded-files) explains why.

## Go back after an upgrade

The server migrates its database forward as a new version starts, and migrations never go back: the way back from a failed upgrade is the backup taken before it, as [Upgrading](../../../../../deploy/README.md#upgrading) asks. Set `STORYCREEP_IMAGE` in `.env` to the version that the backup was taken with, and restore the backup into the same instance from step 3.
