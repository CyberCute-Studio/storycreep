# Deploy

The container image's Dockerfile, the published `docker-compose.yml` and its Caddy variant, the development compose file, and example configuration (PRD §10.7, §10.8).

The server is configured with `STORYCREEP_*` environment variables and an optional file. [`docs/configuration.md`](../docs/configuration.md) lists every key with its default, and `storycreep validate-config` checks a configuration without starting the server.

## Running Storycreep with Docker Compose

[`docker-compose.yml`](docker-compose.yml) runs two services: `app`, the Storycreep server, and `db`, PostgreSQL 17. It needs Docker Engine 25 or newer and Docker Compose 2.20.2 or newer (the `docker compose` command), and nothing else on the machine.

1. Put `docker-compose.yml` and [`.env.example`](.env.example) in a directory of their own.
2. Copy `.env.example` to `.env` in the same directory, and set `POSTGRES_PASSWORD` in it. `openssl rand -hex 32` makes a good one.
3. Start it:

   ```sh
   docker compose up -d
   ```

4. Complete first-run setup, as [First-run setup](#first-run-setup) says, and open <http://localhost:7777>.

On its first start, the server applies the database migrations, and creates its own database logins with the same password: `storycreep`, which it serves requests as, and `storycreep_maintainer`, which its maintenance jobs, such as hard deletion, connect as. `docker compose ps` shows every service as `healthy` once the server is ready to serve.

The data lives in two named volumes: `db`, the database, and `assets`, mounted at `/var/lib/storycreep/assets`, for the files that users upload. `docker compose down` keeps them; `docker compose down -v` deletes them, and with them everything stored in Storycreep, and, with the [Caddy variant](#with-caddy), Caddy's volumes too, `caddy_data` and `caddy_config`, with its certificates and its local authority.

The compose file names its Compose project `storycreep`, and the containers and volumes are named after the project, whatever directory the file is in. So a second copy of the directory on the same machine runs the same instance: its `docker compose up -d` recreates the first copy's containers on the same volumes, and its `docker compose down -v` deletes them. To run a second instance, such as one to try a new version on, set `COMPOSE_PROJECT_NAME` to a name of its own in its `.env` before its first start, and `STORYCREEP_PUBLISH` to a port of its own, such as `127.0.0.1:7778`, with `STORYCREEP_PUBLIC_URL` to match: the first instance has `127.0.0.1:7777`, so the second one's server would not start. Leave `COMPOSE_FILE` out of the second one's `.env` too: the [Caddy variant](#with-caddy) of the first holds ports 80 and 443, and its network's range.

### Settings

`.env.example` describes every setting the compose file and its Caddy variant take. Besides `POSTGRES_PASSWORD`, and `STORYCREEP_DOMAIN`, which the Caddy variant requires, they all have defaults:

| Variable | Default | What it sets |
| --- | --- | --- |
| `STORYCREEP_IMAGE` | `ghcr.io/cybercute-studio/storycreep:main` | The image to run: by default, that of the release that the compose file came with, or, before the first release, the newest of the main branch. See [The image](#the-image). |
| `STORYCREEP_PUBLISH` | `127.0.0.1:7777` | Where Docker publishes the server's HTTP port, as `[address:]port`. The default reaches it from this machine only. A port without an address, such as `8000`, publishes it on every network interface, as `0.0.0.0:8000` does, so to change only the port, keep the address, as in `127.0.0.1:8000`. Another port is another URL, so set `STORYCREEP_PUBLIC_URL` with it, as in `http://localhost:8000`. |
| `STORYCREEP_PUBLIC_URL` | `http://localhost:7777` | The URL users open Storycreep at, which the Caddy variant sets. |
| `STORYCREEP_TRUSTED_PROXIES` | Not set | The addresses that a reverse proxy in front of the server connects from, whose `X-Forwarded-For` header the server believes. See [Behind your own reverse proxy](#behind-your-own-reverse-proxy). |
| `STORYCREEP_WORKSPACE_LIMITS` | Not set | Caps on what each workspace may use, as limits and whole numbers joined by `=`, separated by commas, such as `members=20, projects=50`, of `members`, `projects`, and `storage_bytes`. Without it, no workspace has a limit. A workspace that has as many members as its `members` cap allows, guests included, lets no one else in: accepting an invitation, `storycreep grant-role`, and registering with a link invitation's link are refused, while registering with the link of an invitation to an address adds the account alone, which accepts the invitation once a member has left. A workspace at its `projects` cap creates no project, and one at its `storage_bytes` cap stores no new file, which an upload is refused with `413 storage_limit_exceeded`. |
| `STORYCREEP_SMTP_URL`, `STORYCREEP_SMTP_FROM` | Not set | The SMTP server that the instance sends its email through, and the address that the email comes from. See [Email](#email). |
| `STORYCREEP_ASSET_STORAGE` | Not set | Where the files that users upload are stored: an `s3://` URL of a bucket, or the `assets` volume when it is not set, unless first-run setup chose a bucket. See [Uploaded files](#uploaded-files). |
| `STORYCREEP_ASSET_MAX_BYTES` | `10485760` | The largest file, in bytes, that an upload takes, at most `52428800` (50 MB). |
| `STORYCREEP_IMPORT_MAX_BYTES` | `2147483648` | The largest project archive, in bytes, that the instance imports, at most `4503599627370496` (4 PiB). The authoring export warns of a larger one. |
| `STORYCREEP_WORKSPACE_DELETION_GRACE` | `720h` | How long a workspace that its owner deleted waits, from `1h` to `8760h`, before a job deletes it for good, with its files and the accounts of its imported identities, keeping its entries of the audit log. Until then its owners can cancel the deletion. |
| `STORYCREEP_AUDIT_RETENTION_DAYS` | `365` | How many days, from `30` to `3650`, the audit log keeps an entry before a job that runs every hour deletes it: the entries of every workspace, of the workspaces deleted for good, and of none, such as sign-ins. Each workspace's owners and admins set how long it keeps its operation log, its trash, and its idempotency records in its settings. |
| `STORYCREEP_SETUP_OWNER_EMAIL`, `STORYCREEP_SETUP_OWNER_NAME`, `STORYCREEP_SETUP_OWNER_PASSWORD`, `STORYCREEP_SETUP_WORKSPACE_NAME`, `STORYCREEP_SETUP_WORKSPACE_SLUG`, `STORYCREEP_SETUP_SIGNUP`, `STORYCREEP_SETUP_SMTP_URL`, `STORYCREEP_SETUP_SMTP_FROM`, `STORYCREEP_SETUP_ASSET_STORAGE` | Not set | Unattended first-run setup. See [First-run setup](#first-run-setup). |
| `STORYCREEP_OTLP_TRACES_URL`, `STORYCREEP_ERROR_REPORTING_DSN` | Not set | Where to send traces and error reports, which are off without them. See [Tracing and error reporting](#tracing-and-error-reporting). |
| `STORYCREEP_MODE`, `STORYCREEP_PUBLIC_SITE`, `STORYCREEP_SIGNUP`, `STORYCREEP_INSTANCE_ADMIN_ACCESS`, `STORYCREEP_SESSION_IDLE_TIMEOUT`, `STORYCREEP_SESSION_LIFETIME`, `STORYCREEP_DEFAULT_LOCALE`, `STORYCREEP_LOG_LEVEL`, `STORYCREEP_ADMIN_ADDR`, `STORYCREEP_METRICS_TOKEN` | The server's | The server keys of the same names, which [`docs/configuration.md`](../docs/configuration.md) describes, as it does `STORYCREEP_TRUSTED_PROXIES`, `STORYCREEP_WORKSPACE_LIMITS`, the `STORYCREEP_SMTP_` keys, the `STORYCREEP_ASSET_` keys, and the `STORYCREEP_SETUP_` keys. |
| `COMPOSE_FILE`, `STORYCREEP_DOMAIN`, `STORYCREEP_TLS`, `STORYCREEP_PROXY_SUBNET` | `public` for `STORYCREEP_TLS` and `172.16.255.240/28` for `STORYCREEP_PROXY_SUBNET`; the others are not set, and the variant requires `STORYCREEP_DOMAIN` | The Caddy variant's: the compose files to read, the domain that Caddy serves, where its certificate comes from, and the range of the network that it reaches the server over. See [With Caddy](#with-caddy). |
| `COMPOSE_PROJECT_NAME` | `storycreep` | The Compose project's name, which the containers' and volumes' names start with. Another name is another instance, with volumes of its own, so set it before the first start. |

The compose file sets the database URLs itself. The three logins in them take their password from `POSTGRES_PASSWORD`, through `PGPASSWORD`, so that a password with characters such as `@` or `/` needs no escaping.

### First-run setup

A new instance has no accounts. Until its first-run setup has completed, nobody can register one, whatever `STORYCREEP_SIGNUP` says. Setup creates the first owner, who is an instance admin, and the first workspace, which is the owner's, and records who can register afterwards: nobody (`closed`, the default), people holding an invitation (`invite`), or anyone (`open`). `STORYCREEP_SIGNUP` overrides that choice for as long as it is set. Setup can also record the SMTP server that the instance sends its email through (see [Email](#email)), which `STORYCREEP_SMTP_URL` overrides in the same way, and a bucket that stores the files that users upload (see [Uploaded files](#uploaded-files)), which `STORYCREEP_ASSET_STORAGE` overrides.

Completing setup asks for a setup code, so that whoever reaches a new instance first cannot make themselves its administrator. While setup is pending, the server writes the code to its log at every start:

```sh
docker compose logs app | grep setup_code
```

In PowerShell, `docker compose logs app | Select-String setup_code` does the same.

Open the instance in a browser, at <http://localhost:7777> on the machine that runs it, or at its `https` URL once it is served over HTTPS (see [Serving over HTTPS](#serving-over-https)): while setup is pending, every page leads to the setup screen, **Set up Storycreep**. Enter the **Setup code**, your account's name, email address, and password, of at least 12 characters, twice, the first workspace's name, and who can register, and, if you like, tick **Send email through an SMTP server** or **Store uploaded files in an S3-compatible bucket** and fill in their settings. **Complete setup** creates the account and the workspace, and signs you in.

To complete setup from a script instead, send the same to the API, from the machine that runs the server. Write the request to a file, `setup.json`, with the code, the owner's account, the first workspace's name, and, if you like, who can register:

```json
{
  "setup_code": "7K2M-Q9XD-4RTB-H8VW",
  "owner": {"email": "jo@example.com", "display_name": "Jo Novak", "password": "at least 12 characters"},
  "workspace": {"name": "Harbour Studio"},
  "signup_policy": "closed",
  "smtp": {"host": "smtp.example.com", "port": 587, "security": "starttls", "username": "storycreep",
           "password": "the SMTP password", "from": "Storycreep <noreply@example.com>"}
}
```

and send it:

```sh
curl -H 'Content-Type: application/json' --data-binary @setup.json http://localhost:7777/api/v1/setup
```

Leave out `smtp` for an instance that sends no email. To store the uploaded files in a bucket rather than in the `assets` volume, add `"storage": {"host": "s3.eu-central-1.amazonaws.com", "region": "eu-central-1", "bucket": "storycreep", "access_key_id": "…", "secret_access_key": "…"}`, with `"security": "none"` and a `port` for a storage on the same network without TLS. The answer is `201`, with the owner's account ID and the workspace, or an error that names what to change. Then delete `setup.json`, which holds the passwords. The API's OpenAPI document, at `/api/v1/openapi.json`, describes `POST /api/v1/setup` in full.

To complete setup without anyone visiting the instance, set `STORYCREEP_SETUP_OWNER_EMAIL`, `STORYCREEP_SETUP_OWNER_NAME`, `STORYCREEP_SETUP_OWNER_PASSWORD`, and `STORYCREEP_SETUP_WORKSPACE_NAME` in `.env` before the first start, and optionally `STORYCREEP_SETUP_WORKSPACE_SLUG`, `STORYCREEP_SETUP_SIGNUP`, the SMTP server, with `STORYCREEP_SETUP_SMTP_URL` and `STORYCREEP_SETUP_SMTP_FROM`, which are written as `STORYCREEP_SMTP_URL` and `STORYCREEP_SMTP_FROM` are, and a bucket, with `STORYCREEP_SETUP_ASSET_STORAGE`, written as an `s3://` URL of `STORYCREEP_ASSET_STORAGE`. The server then completes setup itself, as the setup API would, and needs no code. A value that setup refuses, such as a password of fewer than 12 characters, stops the server, and its log names the setting. Once setup has completed, the server ignores these settings, so remove them from `.env`, the passwords above all, and run `docker compose up -d` again.

### Email

The instance emails the links that verify an account's email address and reset its password, which last 24 hours and an hour, invitations, and the mentions of its users in comments, through the SMTP server that first-run setup chose, or that `STORYCREEP_SMTP_URL` and `STORYCREEP_SMTP_FROM` set, which override it:

```sh
STORYCREEP_SMTP_URL=smtp://username:password@smtp.example.com:587
STORYCREEP_SMTP_FROM=Storycreep <noreply@example.com>
```

`smtp://` connects with STARTTLS, which the server must offer, on port 587 unless the URL names another port, and `smtps://` with TLS from the start, on port 465 unless it names another. For a relay on the same machine or network that speaks neither, add `?security=none`, as in `smtp://relay:25?security=none`; the instance then signs in to it only on `localhost`, `127.0.0.1`, or `::1`, so that a password never crosses a network in the clear. Percent-encode the username and the password, as `%40` for `@`.

Without an SMTP server, the instance sends no email, and says so to its users. Registering then sends nothing, and an account's user who has forgotten their password asks an instance admin, who takes a link that resets it with `POST /api/v1/admin/password-reset-links`, and gives it to the user alone, as text. On the machine that runs the server, the operator can print one instead:

```sh
docker compose exec app storycreep reset-password jo@example.com
```

A user who has lost both the authenticator app of their two-factor authentication and its recovery codes asks an instance admin, who turns it off for them in the instance-admin area. An instance admin who is locked out of their own account, which keeps them out of that area too, has it turned off on the machine that runs the server, after which the account signs in with its password alone:

```sh
docker compose exec app storycreep reset-2fa jo@example.com
```

### Uploaded files

The images that users upload, such as the covers of nodes and the portraits of characters, are stored in the `assets` volume, at `/var/lib/storycreep/assets` in the container, unless they are stored in a bucket of an S3-compatible object storage, such as Amazon S3, MinIO, or Cloudflare R2: the bucket that first-run setup chose, or the one that `STORYCREEP_ASSET_STORAGE` sets, which overrides it:

```sh
STORYCREEP_ASSET_STORAGE=s3://access-key-id:secret-access-key@s3.eu-central-1.amazonaws.com/storycreep?region=eu-central-1
```

The URL is over HTTPS, on port 443 unless it names another. Percent-encode the keys, as `%2F` for `/`. The bucket must exist, and the keys must let the server read, write, list, and delete its objects. The users' browsers read the files from the bucket, through URLs of the same host that the server signs for 5 minutes once it has checked their access, so the bucket's host must be one that they reach too, not only the server: a MinIO beside the server needs a host name that both resolve, behind a reverse proxy of its own, which passes the `Host` header on, because the signatures name the host. `security=none`, as in `s3://key:secret@minio.lan:9000/storycreep?security=none`, connects over plain HTTP, and gives the browsers URLs of plain HTTP too, whose images a page over HTTPS does not load, so it suits only an instance that is itself served over plain HTTP, as on a local network. The bucket's objects are never public. A page shows a file through an `img` element, which needs nothing more; a client of the API that reads one with `fetch` follows the redirect to the bucket, whose CORS rules must then allow `GET` from the origin of `STORYCREEP_PUBLIC_URL`.

A file is stored under `{workspace}/{sha256}.{ext}`, the same key in the volume and in a bucket, so switching from one to the other is a matter of copying the files, with their paths as their keys, and then setting `STORYCREEP_ASSET_STORAGE`: the server copies nothing itself. `storycreep backup` backs the volume or the bucket up with the database, as [Backup and restore](../web/site/src/content/docs/backup-and-restore.md) says. Once no asset refers to a file any longer, as after its project is deleted for good, an hourly job deletes it, and its thumbnail, if it was stored at least a day before; the same job makes again a thumbnail that is missing, as one that was not copied with the files. That job deletes every file of the instance's workspaces that its own database does not refer to, so it deletes files only in a bucket or a volume that its database owns: each run writes the object `storycreep-owner`, which names the database, with a token that the database records, and a run that finds there another database's name deletes nothing, and says why in the server's log and as the error of its job, until the database that it names has not written it for a week. So a second instance that runs on a copy of this one's database, as one to try a new version on, or to rehearse a restore, which has the same workspaces, and the bucket that first-run setup chose with them, does not delete the files that this one stored after the copy was made, if the copy was restored into another database, which `storycreep restore` makes one of its own, and which it refuses to restore into a bucket or a volume that this one claimed within the week; but this one still deletes the files that the second one's users upload, which this one's database does not refer to. A copy of PostgreSQL's files, as of the `db` volume, or a managed database's snapshot, point-in-time restore, or branch, is the same database to the job, with the same token, until one of the two writes `storycreep-owner` again, which each does within the hour: until then, the copy deletes files as this one does, but none that this one's users uploaded since the copy was made, which the bucket or the volume says are less than a day old, and once each has found the other's token, neither deletes any file until a week after the last time. So never let two instances share a bucket: give such an instance a bucket or a volume of its own, with `STORYCREEP_ASSET_STORAGE`, which overrides the bucket that the copied database names, and copy the files into it. `storycreep restore` claims the bucket or the volume for the database that it restores, as to go back to the previous version, or on another machine once this one is gone, so that the restored instance deletes files at once; it refuses one that another database claimed within the week, unless `--replace`, which a restore that takes the place of an instance that is gone gives. A database that PostgreSQL was upgraded to a new major version under, or that was restored otherwise, is another database to the job too, so it deletes files again a week after this one's last run. To let it delete them at once, or this one once the copy that kept it from deleting is gone, delete `storycreep-owner` from the bucket, or from the volume, which the server's image, having no shell, cannot do itself:

```sh
docker run --rm --volumes-from "$(docker compose ps --all --quiet app)" alpine rm /var/lib/storycreep/assets/storycreep-owner
```

In a bucket, a project's authoring export is written as a multipart upload. The server discards the parts of one that fails, but a server that is killed midway leaves them behind, where they take up storage without being listed as objects, and the hourly job does not see them. On Amazon S3 they stay until a lifecycle rule aborts them, so add one that does so after a day (`AbortIncompleteMultipartUpload`). On another S3-compatible storage, check how it expires incomplete uploads. A finished export takes up room in the store for the seven days that it is kept, and does not count towards a workspace's storage limit, so leave room for them when you size the volume or the bucket.

An upload takes PNG, JPEG, GIF, WebP, and SVG images of at most `STORYCREEP_ASSET_MAX_BYTES`, and tells their type from their content. An SVG file is stored without its scripts and its references to anything outside it. The server holds an upload's file, or a chunk of an imported archive, in memory while it checks and stores it, and the uploads in progress, of both kinds, take turns for 256 MiB of them, of which one user's take a quarter at most, so that a burst of them waits rather than takes more. It makes the thumbnails one at a time, and decodes no image whose decoding would take more than 256 MiB of memory, which is then its own thumbnail.

### API tokens

Programs, such as a CI job that pulls a project's releases, use API tokens, which a member of a workspace makes for themselves through the API, or the operator with `storycreep create-token`, for a member of a workspace by its slug:

```sh
docker compose exec app storycreep create-token --scopes snapshot:read jo@example.com harbour "CI releases"
```

It prints the token's secret alone, once: the database keeps only its hash. A program sends it as `Authorization: Bearer scp_…`, so a reverse proxy in front of the server must pass that header on, as Caddy, Traefik, and nginx do unasked. A token acts only with the scopes that it holds, and never does more than its member's role allows at the time; removing the member revokes it. With any scope but `export:read`, it lists its workspace and the projects that it acts on, and reads them; the routes of accounts, members, and the administration of a workspace take a session alone, and answer a token with 403 `session_required`. Its requests count against its own rate limits and its member's, and in its workspace's usage, as `api_requests`.

### Exporting and importing projects

Owners and admins of a workspace import a project from its page. The operator can do both from the command line, as a member of the workspace:

```sh
docker compose exec app storycreep export --output /tmp/harbour.zip jo@example.com prj_01HQ8Z3XK4F7NAWR5TCQ9M2BVD
docker compose exec app storycreep import jo@example.com harbour /tmp/harbour.zip
```

A full export contains personal data, so keep the file accordingly. An import checks the whole archive first, and creates the project all or nothing. Archives are limited by `STORYCREEP_IMPORT_MAX_BYTES`. The server needs `STORYCREEP_DATABASE_MAINTENANCE_URL`, which the published compose file sets, to check whether an archive's IDs are in use.

Each server process runs one import at a time. A worst-case archive takes close to 2 GiB of heap, about 3 GiB of process memory, on top of what the server already holds. Lowering `STORYCREEP_IMPORT_MAX_BYTES` does not reduce this, because a small archive can unpack to as much JSON. On a host with less memory, an owner or admin who imports a crafted archive can run the server out of memory.

### Serving over HTTPS

The server speaks plain HTTP, which is enough on the machine that runs it, whose browsers trust `localhost`. Anyone who opens Storycreep from another machine needs HTTPS. Over plain HTTP, passwords and session cookies travel unencrypted, and a browser gives a page that is neither served over HTTPS nor from `localhost` no service worker, so the web app cannot be installed, keep projects available offline, or edit offline there, and it says so at the top of every page. The Godot addon sends its API token unencrypted over plain HTTP, and does so only to an address of a local network unless its user allows another.

Serve Storycreep over HTTPS with Caddy, which the published files run as a third service ([With Caddy](#with-caddy)), or behind a reverse proxy of your own that terminates TLS ([Behind your own reverse proxy](#behind-your-own-reverse-proxy)). Either way, `STORYCREEP_PUBLIC_URL` is then an `https` URL, and the server sends `Strict-Transport-Security` with every response, which tells browsers to open the host over HTTPS alone for a year: once you have served a host over HTTPS, keep it so.

To reach the server from other machines without a proxy, set `STORYCREEP_PUBLISH=0.0.0.0:7777` and `STORYCREEP_PUBLIC_URL` to the URL they use, and leave `STORYCREEP_TRUSTED_PROXIES` unset. Their traffic is then unencrypted, and a port that Docker publishes is open even where a host firewall, such as ufw, would block it.

#### With Caddy

[`docker-compose.caddy.yml`](docker-compose.caddy.yml) adds [Caddy](https://caddyserver.com), a web server that gets and renews its certificates itself, as a third service. It publishes ports 80 and 443 on every network interface of the machine, serves Storycreep over HTTPS at a domain of yours, redirects plain HTTP there, and passes every request on to the server, with the client's address and the real-time channel's WebSocket. It sets the server's `STORYCREEP_PUBLIC_URL` and `STORYCREEP_TRUSTED_PROXIES` itself, whatever `.env` says.

1. Put [`docker-compose.caddy.yml`](docker-compose.caddy.yml) and [`Caddyfile`](Caddyfile) next to `docker-compose.yml`.
2. In `.env`, set `COMPOSE_FILE`, so that every `docker compose` command reads both compose files, this guide's commands among them, and `STORYCREEP_DOMAIN`, the domain that users open Storycreep at:

   ```sh
   COMPOSE_FILE=docker-compose.yml:docker-compose.caddy.yml
   STORYCREEP_DOMAIN=storycreep.example.com
   ```

   Where `docker compose` runs on Windows itself, as in PowerShell, rather than in WSL, separate the two files with `;` rather than `:`. Docker Compose then reads a `docker-compose.override.yml` only if `COMPOSE_FILE` names it too, after the others, as `docker-compose.yml:docker-compose.caddy.yml:docker-compose.override.yml`.
3. Start the instance, or restart it, with `docker compose up -d`, and open `https://storycreep.example.com`.

`STORYCREEP_TLS` says where Caddy gets its certificate:

- `public`, the default: from a public authority, Let's Encrypt or ZeroSSL, which every browser and the Godot addon trust. The authority checks that the domain is yours over ports 80 and 443, so the domain must resolve to the machine, and the ports must be open to the internet. `docker compose logs caddy` says how it went: `docker compose ps` shows Caddy as `healthy` once it runs, whether or not it has its certificate.
- `internal`: from Caddy's own local authority, for a machine that only a local network reaches, at a name or an IPv4 address of that network, as `STORYCREEP_DOMAIN=192.168.1.20`. Each device that opens Storycreep must then trust the authority's root certificate, which Caddy keeps in its `caddy_data` volume. Copy it out:

  ```sh
  docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt storycreep-root.crt
  ```

  Then add `storycreep-root.crt` to the trusted root certificates of each device's operating system, as its documentation says: on Android, install it as a CA certificate in the security settings, and on iOS, install it as a profile, then turn it on under the certificate trust settings. A browser or a program that keeps a list of trusted roots of its own needs the root in that list too, as its documentation says. The Godot addon trusts the roots that the Godot editor does, which need not be the operating system's: the editor's setting [`network/tls/editor_tls_certificates`](https://docs.godotengine.org/en/stable/classes/class_editorsettings.html#class-editorsettings-property-network-tls-editor-tls-certificates) names a file of the roots that it trusts instead, as Godot's documentation says. The addon's headless pull, which a CI build runs, does not read that setting: it trusts the operating system's roots, or those of the file that the game's project setting `network/tls/certificate_bundle_override` names instead, as [the addon's README](../godot/addons/storycreep/README.md#pulling-in-a-ci-build) says. The root lasts about ten years. Keep the `caddy_data` volume, which [Backup and restore](../web/site/src/content/docs/backup-and-restore.md) says how to back up: a new one has a new root, which every device must trust anew.

Caddy takes no other value of `STORYCREEP_TLS`: with another, it does not start, and `docker compose logs caddy` says `File to import not found: tls_` and the value.

Caddy reaches the server over a network of its own, `proxy`, which reaches nothing else, on which Docker gives the machine itself no address, and whose range, `172.16.255.240/28`, the server trusts to name the client's address. The range is outside those that Docker gives the networks that it creates, `172.17.0.0/16` to `172.31.0.0/16` and then `192.168.0.0/16`, unless its daemon is configured otherwise, so that no other network takes it first, this instance's own included. If `docker compose up` says that the network's pool overlaps another, set `STORYCREEP_PROXY_SUBNET` in `.env` to a range that no network holds, outside those too, as `172.16.254.0/28`. Nor may the range hold the address of a client, or of a server that the instance reaches, such as its SMTP server or its bucket: inside Caddy's container and the server's, the range is the proxy network's, so they would look for that address there, and never reach it. Where a client's network or a server's has addresses in the range, as a network of `172.16.0.0/16` may, set `STORYCREEP_PROXY_SUBNET` to a range outside it too. The server stays published at `STORYCREEP_PUBLISH` too, `127.0.0.1:7777` by default, for programs on the machine itself: if you set it to reach the server from other machines without a proxy, as above, set it back, so that they reach it through Caddy alone, over HTTPS.

Docker passes a connection that reaches Caddy over IPv6 on from an address of its own, as Caddy's networks have no IPv6, so the server sees every client that connects over IPv6 at that one address, whose rate limits they then share. On a machine that has a public IPv6 address, give the domain no `AAAA` record, so that clients connect over IPv4. Docker Desktop, on Windows and macOS, passes every connection on from an address of its own, over IPv4 too, so that all clients share one address there: run an instance that others reach on Docker Engine, on Linux.

The `Caddyfile` is yours to change, as Caddy's documentation describes, and `docker compose restart caddy` applies a change. Caddy passes a request's body on as it arrives: on an instance where anyone may register, add `request_buffers` to its `reverse_proxy`, as [Behind your own reverse proxy](#behind-your-own-reverse-proxy) explains. `docker compose pull` updates Caddy's image with the others.

#### Behind your own reverse proxy

The server speaks plain HTTP, and expects a reverse proxy in front of it to terminate TLS. Run the proxy on the same machine, forward it to `127.0.0.1:7777`, and set `STORYCREEP_PUBLIC_URL` to the proxy's `https` URL, such as `https://storycreep.example.com`.

A proxy that runs in a container cannot reach `127.0.0.1:7777`, because its `127.0.0.1` is its own container's. Connect it to the compose project's network, `storycreep_default`, or `<name>_default` for a project that `COMPOSE_PROJECT_NAME` names, as an external network of the proxy's own compose file, for example, and forward it to `app:8080`.

Either way, every request then reaches the server from the proxy, so set `STORYCREEP_TRUSTED_PROXIES` to tell the server to take the client's address from the `X-Forwarded-For` header that the proxy sets, as Caddy and Traefik do unasked, and nginx with `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`. Without it, all clients share the rate limits of the proxy's address, which count every request of the API: one client that uses up the limit of signing in, 20 requests a minute, keeps everyone from signing in until the minute ends, one busy client, such as a CI job, that uses up the address's limit of reading or of changing something does the same to everyone's such requests, and the sessions that users list show the proxy's address. The proxy's connections come from the compose project's network: from its gateway for a proxy on the same machine, and from the proxy's container for one on the network. Docker gives the networks that it creates addresses in `172.17.0.0/16` to `172.31.0.0/16`, all in `172.16.0.0/12`, and then in `192.168.0.0/16`, unless its daemon is configured otherwise, and Compose may give the network other addresses each time it creates it, as after `docker compose down`, so set the range rather than one address:

```sh
STORYCREEP_TRUSTED_PROXIES=172.16.0.0/12
```

`docker network inspect storycreep_default --format '{{range .IPAM.Config}}{{.Subnet}}{{end}}'` prints the network's addresses, to check that the range holds them. Whoever connects from a trusted address can claim any address, so trust only addresses that nothing but the proxy connects from: with the default `STORYCREEP_PUBLISH`, only programs on this machine reach the server. Nor may the range hold the addresses of the clients themselves, as the proxy sees them, because the server skips over every trusted address in `X-Forwarded-For`, a client's as well as a proxy's, and takes the one to its left, which the client wrote. If the users' own network or VPN has addresses in `172.16.0.0/12`, such as `172.20.0.0/16`, any of them could claim any address and slip past the rate limits of an IP address, so trust only the subnet that the command above prints, and set it again whenever Compose creates the network anew.

The proxy must pass on a request body as large as an upload's, `STORYCREEP_ASSET_MAX_BYTES`: nginx refuses one of more than a megabyte unless `client_max_body_size` says more, as `client_max_body_size 10m;`, while Caddy and Traefik set no limit unless told to. The server reads only so many uploads' files at once (see [Uploaded files](#uploaded-files)), so on an instance where anyone may register, have the proxy receive a request's body whole before it passes it on, as nginx does unasked, Caddy with `request_buffers` of the same size in its `reverse_proxy`, and Traefik with its `buffering` middleware: otherwise a few accounts that send their files slowly may hold every turn, and keep everyone else's uploads waiting.

The proxy must also pass on the real-time channel's WebSocket, `GET /api/v1/ws`, which upgrades its connection (PRD FR-RT-01): Caddy and Traefik do unasked, and nginx with `proxy_http_version 1.1;`, `proxy_set_header Upgrade $http_upgrade;`, and `proxy_set_header Connection "upgrade";` where it forwards `/api/v1/ws`. Otherwise the server answers each socket with 426 `upgrade_required`, and no tab is told of the changes that other sessions make. The server sends each socket a heartbeat every 25 seconds, so a proxy's timeout of a connection that carries nothing, as nginx's `proxy_read_timeout` of 60 seconds, need not be raised. A pooler in front of the database, as PgBouncer, must run in session mode for the server's connections, since one of them listens for the batches that commit (see `STORYCREEP_DATABASE_URL` in [`docs/configuration.md`](../docs/configuration.md)).

### Metrics

The server serves `/metrics` on an admin port, which listens inside the container only by default. Set `STORYCREEP_ADMIN_ADDR=:9090` to let a Prometheus on the compose network scrape `app:9090`, and `STORYCREEP_METRICS_TOKEN` to require a bearer token from it. The documentation's [Monitoring](../web/site/src/content/docs/monitoring.md) page lists the metrics.

### Tracing and error reporting

Neither is on, and the server sends nothing anywhere for them, until you set where to send them. `STORYCREEP_OTLP_TRACES_URL` sends traces to an OpenTelemetry collector's OTLP/HTTP endpoint, path and all, such as `http://otel-collector:4318/v1/traces`, and `STORYCREEP_ERROR_REPORTING_DSN` sends each error that the server logs to a Sentry project, or a service that takes Sentry's protocol, such as GlitchTip. The OpenTelemetry SDK's own `OTEL_` variables, such as `OTEL_EXPORTER_OTLP_TRACES_HEADERS` for a service's credentials or `OTEL_TRACES_SAMPLER` for sampling, and `SENTRY_ENVIRONMENT`, are not in the compose file: set them in a `docker-compose.override.yml` next to it, under `services.app.environment`, which Docker Compose reads with it, or, with the Caddy variant, once `COMPOSE_FILE` names it too ([With Caddy](#with-caddy)).

With tracing on, the server continues the trace of the `traceparent` header of a proxy of `STORYCREEP_TRUSTED_PROXIES`. A proxy that does not trace passes its client's header on, as Caddy, Traefik, and nginx do unasked, which would let a client choose whether its requests are traced, whatever the sampler says: have the proxy drop it, with `header_up -traceparent` in Caddy's `reverse_proxy`, or `proxy_set_header traceparent "";` in nginx.

### Changing the database password

The database takes `POSTGRES_PASSWORD` when it is created, and ignores it afterwards. To change the password later, set the new one in the database, then in `.env`, and restart the server, which updates its own logins' passwords at startup:

```sh
docker compose exec db psql -U postgres -c '\password postgres'
docker compose up -d
```

## Upgrading

To hear of a new version, watch the [releases on GitHub](https://github.com/CyberCute-Studio/storycreep/releases). Your own instance does not tell of a newer one: where it serves the public site (`STORYCREEP_PUBLIC_SITE=on`), it has a changelog, with an Atom feed at `/changelog.atom`, and in Czech at `/cs/changelog.atom`, but both end with the version that it runs. They have an entry for each release up to it, and the title of a security release says that it is one, so the people who use your instance can subscribe to the feed to hear what each upgrade brings.

The server applies the migrations a new version brings when it starts, under a lock. Migrations only move forward, so back up first: the way back to the previous version is restoring the backup with `storycreep restore --replace`, which claims the uploaded files for the restored database (see [Uploaded files](#uploaded-files)). After upgrading PostgreSQL to a new major version, the job that deletes the uploaded files that no row refers to deletes none for a week, and says so in the server's log, unless you delete the object `storycreep-owner`.

1. Back up the instance, as [Backup and restore](../web/site/src/content/docs/backup-and-restore.md) says, which also says how to restore it:

   ```sh
   docker compose exec -T app storycreep backup --output - > storycreep.backup
   ```

2. Replace `docker-compose.yml` with the new release's, which names the release's image, and, with the Caddy variant, `docker-compose.caddy.yml` too, and `Caddyfile`, keeping what you changed in yours. The release's `.env.example` describes its new settings. Where your `.env` sets `STORYCREEP_IMAGE`, which overrides the compose file's image, name the new image there, or delete the line. An instance that runs `main` keeps its files: the next step takes the newest one.
3. Pull the new image and restart the server:

   ```sh
   docker compose pull app
   docker compose up -d
   ```

4. Check that every service, two, or three with the Caddy variant, is `healthy` with `docker compose ps`. `docker compose logs app` lists the migrations that were applied.

## The image

The image is published as `ghcr.io/cybercute-studio/storycreep`, for `linux/amd64` and `linux/arm64`. Each release has an image of its own, tagged with the release's version, as `0.1.0`, which never changes, and which the release's `docker-compose.yml` runs. So an instance moves to another release only as you [upgrade](#upgrading) it. The release workflow signs where it built a release's image, which the [GitHub CLI](https://cli.github.com) checks:

```sh
gh attestation verify oci://ghcr.io/cybercute-studio/storycreep:0.1.0 --repo CyberCute-Studio/storycreep
```

CI also publishes the newest commit on the main branch each time it passes there, after a push and weekly, tagged `main` and `sha-<commit>`, for trying what the next release brings. `main` never moves back to an older commit, whose server would refuse a database that a newer one has migrated, and neither can an instance that ran `main` go back to a release older than it. The weekly build picks up its base images' updates.

The image holds the `storycreep` binary, with the web interface embedded in it, on a [distroless](https://github.com/GoogleContainerTools/distroless) base: there is no shell, package manager, or build toolchain in it, and it runs as the non-root user 65532 (PRD FR-ADMIN-01 AC4). It runs `storycreep serve` unless given another command, as in `docker run --rm ghcr.io/cybercute-studio/storycreep:main --help`. Its health check runs `storycreep healthcheck`, which requests `/readyz`. The health check runs without arguments, so name a configuration file with `STORYCREEP_CONFIG_FILE`, which it reads as `serve` does, rather than with `serve --config`, which it does not see.

To build it, from the repository's root:

```sh
docker build -f deploy/Dockerfile -t storycreep .
```

The build makes the web app's bundle in a Node stage of its own, once, and the binary, which embeds it, in a Go stage. The binary is cross-compiled, so building for both platforms needs no emulation:

```sh
docker buildx build --platform linux/amd64,linux/arm64 -f deploy/Dockerfile .
```

The build arguments `STORYCREEP_VERSION`, `STORYCREEP_COMMIT`, and `STORYCREEP_COMMIT_TIME` set what `/version` reports, because the build has no Git checkout to read them from. `STORYCREEP_VERSION`, if set, is a release's version, as `v1.2.0` or `1.2.0`, whose documentation the image's `/docs` is, and the build fails on any other value.

## Development

[`dev/docker-compose.yml`](dev/docker-compose.yml) runs PostgreSQL with its port published on this machine, and the server, built from the source tree, rebuilding and restarting it whenever its sources change. It needs Docker Compose 2.32.0 or newer. From the repository's root:

```sh
docker compose -f deploy/dev/docker-compose.yml up --watch
```

The server is at <http://localhost:8080>, its metrics at <http://localhost:9090/metrics>, and the database at `localhost:5432`, with the password `storycreep-dev`. Never use this file for a deployment. It has a directory of its own, so that it reads the `.env` there, if there is one, and not the `.env` of an instance run from `deploy/`, whose `COMPOSE_PROJECT_NAME` would make the development project that instance's.

To run the server natively, start only the database with `docker compose -f deploy/dev/docker-compose.yml up -d db`, and run the server in `server/` with:

```sh
export STORYCREEP_DATABASE_URL=postgres://storycreep:storycreep-dev@localhost:5432/storycreep
export STORYCREEP_DATABASE_ADMIN_URL=postgres://postgres:storycreep-dev@localhost:5432/storycreep
export STORYCREEP_DATABASE_MAINTENANCE_URL=postgres://storycreep_maintainer:storycreep-dev@localhost:5432/storycreep
export STORYCREEP_PUBLIC_URL=http://localhost:8080
export STORYCREEP_ASSET_STORAGE="$PWD/.dev-assets"
go run ./cmd/storycreep serve
```

A server built from the source tree, by the development compose file or `go run`, has no web app: `/app/` serves a page that says so. To work on the app, run its development server, as [`CONTRIBUTING.md`](../CONTRIBUTING.md#the-web-app) describes, which passes the API's requests to this server. To have the server serve the app itself, as the image does, build the app first, and the server with the `webdist` tag, in `server/`:

```sh
pnpm --filter @storycreep/app build
go run -tags webdist ./cmd/storycreep serve
```
