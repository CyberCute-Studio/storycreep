---
title: Backup and restore
description: Back up a Storycreep instance's database and uploaded files with storycreep backup while it runs, and restore them with storycreep restore into a new instance, or into the same one after a failed upgrade.
section: run
order: 20
---

An instance keeps everything in two places: its PostgreSQL database, in the `db` volume, and the files that its users upload, in the `assets` volume or in an S3 bucket. `storycreep backup` writes both into one archive while the instance runs, and `storycreep restore` restores it. Nothing else holds the instance's state: keep a copy of `.env` too, for its settings, and, with the Caddy variant, of its `Caddyfile`, and of Caddy's local authority, if it has one, as [below](#caddys-local-authority).

The commands below run in the directory of the instance's `docker-compose.yml`, as [Self-hosting](../../../../../deploy/README.md) sets it up, in `sh`, `bash`, `zsh`, or PowerShell 7.4 or newer. Windows PowerShell 5.1 rewrites the bytes that it redirects with `>`, which leaves an archive that cannot be restored.

## Back up

While the instance runs:

```sh
docker compose exec -T app storycreep backup --output - > storycreep.backup
```

The archive holds the rows of every table of the database, read in one snapshot of it, and every file of the volume or the bucket. The users go on working meanwhile: the backup locks no row, and the server deletes no file until the backup has copied them all, so that the archive holds every file that the database refers to. The command says on its standard error what it backed up, and records when, which `storycreep doctor` shows.

The archive holds everything that the instance does: the projects, the accounts with the hashes of their passwords, and the settings that first-run setup chose, a bucket's keys among them. Keep it as safely as the database, and away from the machine that it comes from. Only `storycreep restore` reads it.

## Caddy's local authority

With the [Caddy variant](../../../../../deploy/README.md#with-caddy) and `STORYCREEP_TLS=internal`, Caddy's `caddy_data` volume holds its local authority, whose root certificate every device that opens Storycreep trusts. `storycreep backup` does not hold it, so back it up too:

```sh
docker compose exec -T caddy tar -c -C /data caddy > caddy-data.tar
```

The archive holds the authority's private key: keep it as safely as the backup. Restore it into a new instance before the instance first starts, before step 2 below, with `COMPOSE_FILE` and `STORYCREEP_DOMAIN` in its `.env`, and `caddy-data.tar` and the variant's files beside it:

```sh
docker compose run --rm --no-deps -v "$PWD/caddy-data.tar:/caddy-data.tar:ro" caddy tar -x -C /data -f /caddy-data.tar
```

Otherwise the new instance's Caddy makes an authority of its own, whose root every device must trust anew. Certificates of a public authority need no backup: Caddy gets new ones.

## Restore into a new instance

On the machine to restore on, with Docker as [Self-hosting](../../../../../deploy/README.md) asks for:

1. Put `docker-compose.yml`, a `.env`, and `storycreep.backup` in a directory of their own, with `docker-compose.caddy.yml` and the `Caddyfile` too if the `.env` sets `COMPOSE_FILE` for the [Caddy variant](../../../../../deploy/README.md#with-caddy), and `caddy-data.tar` if you backed up [Caddy's local authority](#caddys-local-authority). `.env` may have a new `POSTGRES_PASSWORD`. Leave out the `STORYCREEP_SETUP_` settings: the backup holds the accounts and the workspaces, and the restore refuses a database that has an account already. Set `STORYCREEP_IMAGE` to the image of the version that took the backup, or of a newer one, never of an older one, which cannot build the backup's tables; a release's `docker-compose.yml` names its own already.
2. Start the instance once, so that the server creates the database's logins, and wait until `docker compose ps` shows every service as `healthy`:

   ```sh
   docker compose up -d
   ```

   Its log says that first-run setup is pending, which the restore completes.
3. Stop the server, which the restore checks:

   ```sh
   docker compose stop app
   ```

4. Restore the archive, which a container of its own reads from a read-only mount:

   ```sh
   docker compose run --rm -v "$PWD/storycreep.backup:/backup/storycreep.backup:ro" app restore /backup/storycreep.backup
   ```

   It checks the whole archive first, and restores nothing from one that is not whole. It builds the database with the migrations of the backup's version, loads the backup's rows, checks every reference between them, writes the files to the volume, and applies the migrations that the image has and the backup's database lacked. The container's user is not yours, so the archive must be readable by every user, as a file that `>` made is.
5. Start the server, and sign in with an account of the backup:

   ```sh
   docker compose up -d
   ```

If the files are in a bucket, set `STORYCREEP_ASSET_STORAGE` in `.env` to the bucket to restore them into before step 4: without it, the restored database names the bucket of the instance that it was backed up from, and the restore writes the files there. The restore refuses a bucket or a volume that holds files already, or that another instance claimed within the week, unless `--replace`. Never let two running instances share a bucket: the restored instance deletes the files that its own database does not refer to. A restore that takes the place of an instance that is gone may use its bucket, with `--replace`; one that runs beside it, as one to rehearse a restore on, needs a bucket of its own. [Uploaded files](../../../../../deploy/README.md#uploaded-files) explains why.

## Go back after an upgrade

The server migrates its database forward as a new version starts, and migrations never go back: the way back from a failed upgrade is the backup taken before it, as [Upgrading](../../../../../deploy/README.md#upgrading) asks. Set `STORYCREEP_IMAGE` in `.env` to the image of the version that took the backup, as `ghcr.io/cybercute-studio/storycreep:0.1.0`, and restore it over the instance with `--replace`, which drops everything that the database holds, the newer version's tables among them:

```sh
docker compose stop app
docker compose run --rm -v "$PWD/storycreep.backup:/backup/storycreep.backup:ro" app restore --replace /backup/storycreep.backup
docker compose up -d
```

## Rehearse a restore

Now and then, restore the latest backup into a new instance, as above, in a directory of its own, with a `COMPOSE_PROJECT_NAME` of its own in its `.env` before its first start, without which its `docker compose` commands act on the instance of the same machine, its containers and its volumes, as [Self-hosting](../../../../../deploy/README.md#running-storycreep-with-docker-compose) says, with another `STORYCREEP_PUBLISH`, without `COMPOSE_FILE` if the machine runs an instance of the Caddy variant, which holds ports 80 and 443 and its network's range, and with a volume or a bucket of its own, and sign in to it: a backup is only as good as the restore that it makes. Storycreep's CI runs this drill, with these commands, on every change.

## Check the instance

```sh
docker compose exec app storycreep doctor
```

checks the configuration, the database and its migrations, the server's logins, the volume or the bucket, the SMTP server, the free space of the disks, and how old the last backup is, and says what to do about each problem it finds. For a bug report,

```sh
docker compose exec -T app storycreep support-bundle --output - > support.zip
```

writes a zip of diagnostics, which holds no content, no user's name or address, and no secret. Its `README.txt` lists what it holds: read it before you send it.
