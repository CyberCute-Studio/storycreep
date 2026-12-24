---
title: Instance administration
description: The instance admin screens of a Storycreep instance, under Instance admin in the web app, that show its version, database, jobs, storage, backups, and configuration, test its email, suspend, delete, and restore accounts and workspaces, and turn off an account's two-factor authentication.
section: run
order: 30
---

An instance admin looks after the instance as a whole, rather than one workspace: the first account, which first-run setup makes, is one, and `storycreep grant-role <email> instance-admin` makes another. An instance admin sees **Instance admin** in the web app's navigation, which nobody else does, and its screens are under `/app/admin`. A workspace's owners and admins are not instance admins, and the screens refuse them.

## Overview

The overview shows the server's version and build, PostgreSQL's version and the migrations that the database has applied, the background jobs by kind and state, and how long the oldest job that is due has waited, how many accounts, workspaces, projects, assets, and releases the instance has, and the storage that the workspaces' uploads take up. These counts name nothing that the workspaces hold.

It warns while no backup has been taken, or the last one is more than 7 days old: take one with `storycreep backup`, as [Backup and restore](/docs/backup-and-restore) says. **Send a test email** sends a message to your own address through the instance's SMTP server, and shows the server's refusal if it does not take it.

## Accounts

The accounts screen lists every account, with a search of addresses and names, and when its session was last used. An account shows no session once it has signed out everywhere, or its sessions have ended, which does not mean that it was never used. For an account, you can:

- **Suspend** it: it is signed out everywhere, and cannot sign in, nor use its API tokens, until you lift the suspension, and the playtest links that it made do not work meanwhile. Its workspaces stay as they are, but it does not count as an owner of them meanwhile: a workspace's other owner cannot leave it, stop being its owner, or delete their own account, if that would leave it no owner but a suspended one.
- **Delete** it: as when its user deletes it, it is deleted for good after 30 days, with the workspaces of which it is the only member, and it cannot sign in meanwhile. Its user gets no link that cancels the deletion; only an instance admin can, from this screen, until the 30 days have passed. An account that is the only owner of a workspace with other members is not deleted until another member is made an owner of it, or the workspace is deleted; a suspended workspace counts too, which its owners cannot reach until you lift the suspension.
- **Cancel its deletion**, whoever asked for it, which is all that the screen offers for an account whose deletion is pending. An account that was suspended stays suspended.
- **Turn off two-factor authentication**, for a user who lost both their authenticator app and their recovery codes, which the screen offers for an account that has it on, yours too. Make sure first that whoever asks is the account's user: the account then signs in with its password alone, until its user sets [two-factor authentication](/docs/two-factor-authentication) up again. If you are the one locked out, of your own account, run `storycreep reset-2fa <email>` on the server instead, as `docker compose exec app storycreep reset-2fa jo@example.com`.

You cannot suspend or delete your own account here. Where the instance sends no email, the screen also gives you an account's links that reset its password or verify its address, as text, for you to pass to the account's user alone: whoever holds a link can use it.

## Workspaces

The workspaces screen lists every workspace, with its members, projects, and storage. For a workspace, you can:

- **Suspend** it: nobody can reach it, its owners included, until you lift the suspension, and nobody can cancel a pending deletion of it meanwhile but an instance admin, from this screen. Everything in it stays, and its retention settings still apply, but an export of the workspace, or an import into it, that is on its way may fail, and is not resumed when you lift the suspension: ask for it again then.
- **Delete** it: as when its owner deletes it, it is deleted for good once `STORYCREEP_WORKSPACE_DELETION_GRACE` has passed, 30 days by default, but its owners can neither see nor cancel your deletion.
- **Cancel its deletion**, whoever asked for it, which is all that the screen offers for a workspace whose deletion is pending. A workspace that was suspended stays suspended. A workspace that was deleted with its only member's account goes and comes back with the account: delete the account, or cancel its deletion, rather than the workspace's. A workspace whose every owner's account is being deleted is not restored, as it would be left without an owner once the accounts are gone: cancel the deletion of an owner's account first.

## Jobs

The jobs screen lists the background jobs that wait, run, failed their last attempt, or are dead, which means that their attempts are over, or they were cancelled; dead jobs stay listed for 7 days. A job's last error says why it failed.

- **Retry** runs a failed or dead job again at once, as the same job, never twice.
- **Cancel** stops a job that waits or runs. The build of a release, an export, or an import fails, and its user sees it as failed, which the audit log records even if the job then cannot be stopped. A job that runs stays listed as running until its work stops, and cannot be cancelled again meanwhile. A build whose release, export, or import has finished already, or is gone, is not cancelled, as its job has nothing left to do but end, or clean up. The jobs that delete what the instance says it deletes cannot be cancelled: the expiries of exports and imports, the deletions of accounts and workspaces whose grace period has passed, the purges of the trash, the deletion of uploads that nothing uses, and the retention jobs of the operation log, the audit log, and the idempotency records.

The users of a workspace see their own jobs where they asked for them: a release's build on the releases page, and an export's or an import's progress in its dialog.

## Configuration

The configuration screen shows every setting's effective value and where it came from, the environment, the configuration file, or the default, with a secret's value replaced by `[REDACTED]`, and the user and the password of a URL in any other value replaced by `<redacted>`. `storycreep validate-config` shows a URL's user, which the screen does not.

## Hosted mode

In hosted mode, only the operator's accounts are instance admins: only `storycreep create-user --instance-admin` and `storycreep grant-role` make one, and the audit log records every request that an instance admin makes to these screens, as well as each change.
