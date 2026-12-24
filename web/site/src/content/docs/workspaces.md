---
title: Workspaces and members
description: Who works on your projects, and what they may do. Inviting members and their roles, handing a workspace over, languages, mentions, the audit log, how long what you delete is kept, and deleting a workspace or an account.
section: start
order: 18
---

A **workspace** is a team's: its members, its projects, its files, and its API tokens. You can have workspaces of your own, and be a member of others.

## Members and roles

Owners and admins invite people on the workspace's **Members** page, with **Invite**: one person, by their email address, or whoever holds the link, and each with a role. A person invited by their address gets the link by email, where the instance sends email. Otherwise, the page shows the link, only once, for you to pass on. It works for 14 days. **Send again** replaces it with a new one, and **Revoke** takes it back.

A member's **role** in the workspace says what they may do:

- An **owner** can do everything. Only an owner makes another member an owner, changes an owner's role, removes an owner, exports the workspace, hands it over, or deletes it.
- An **admin** manages the members who are not owners, the projects, and the workspace's settings, and reads its audit log.
- An **editor** edits the projects, publishes their releases, unless a project leaves that to its admins, and makes playtest links.
- A **commenter** reads and plays the projects, and comments on them.
- A **viewer** reads and plays the projects.

A project may give a member another role there, on its **Access** page, higher or lower than their role in the workspace. So it does for a **guest**, who acts on no project but those that give them a role.

## Hand a workspace over

An owner hands their ownership of a workspace over to another member under *Members*, with **Transfer ownership** on that member, by typing the workspace's slug: the member becomes an owner, and the owner an admin, in one step, so that the workspace never lacks an owner. Only an owner can make the former owner one again. A member whose account an instance admin suspended, or whose deletion is pending, cannot take it over.

## Mentions and notifications

A comment that mentions a member, with **@** and their name, shows in that member's **Notifications**, and, where the instance sends email, is emailed to them too, 5 minutes later, unless they have read it there by then, by following its link or marking it as read, or it is no longer there for them. The email names who mentioned them and the project, and holds the start of the comment. Each user turns these emails off, or on again, under *Account*, in *Email notifications*. Only an address that its user has verified is emailed, and at most 30 of the mentions of an hour are, the rest of which are in *Notifications* alone.

## Languages

Storycreep speaks English and Czech. Each user picks their language under *Account*, in *Language*, which shows the tool in it at once, on every device that they sign in on, and which the instance writes their account's email in. With *The browser's language*, each browser's own settings choose, and where they ask for neither language, the instance's default does: English, unless its operator sets `STORYCREEP_DEFAULT_LOCALE`. The Godot addon speaks the language of the Godot editor, where it is English or Czech, and English otherwise.

The public site and this documentation have a switch of their own, at the top of each page, which shows the same page in the other language. A page that has no Czech version yet is shown in English.

## The audit log

The **audit log** records what is done in a workspace that concerns who has access to it and what leaves it: changes of its members and their roles, invitations, the creation and deletion of its projects, releases, playtest links made and revoked, exports of a project or of the whole workspace, imports, and refused uses of API tokens. Its owners and admins read it under *Audit log*, newest first, narrow it by who did something, by the action, by the project, and by a range of days, and download what they narrowed it to with **Download**, as CSV for a spreadsheet or as JSON Lines. Each entry holds who did it, and the IP address and the browser that it was done from, which are personal data. Nothing changes an entry, and sign-ins, which belong to no workspace, are in none.

## How long things are kept

A workspace keeps what it no longer needs for as long as its **retention** settings say, which its owners and admins change under *Retention* in its settings, and every hour the server deletes what has passed its time. Unless they change them, what is deleted stays in its trash, a project's or the workspace's, for 30 days, and a shorter time applies to what is in the trash already too, which is deleted within the hour once it has been there for longer; the detailed history of each project's changes is kept for 180 days, and then reduced to a summary of who changed each item, how often, and when, while the content itself, and the undo of recent changes, stay as they were; and the server's answers to the changes that clients send are kept for 24 hours, so that a change sent again, as after a lost connection, is not applied twice. The audit log keeps each entry for 365 days, unless the instance's `STORYCREEP_AUDIT_RETENTION_DAYS` sets another, for every workspace alike.

## Delete a workspace

An owner deletes a workspace from its settings, by typing its slug. Every member, its owners too, loses access to it at once. Its owners find it under *Scheduled for deletion*, and can cancel the deletion there, which gives the workspace back as it was, until a grace period ends: 30 days, unless the instance's `STORYCREEP_WORKSPACE_DELETION_GRACE` sets another. Then the workspace is deleted for good, with every project, release, file, member, invitation, and API token of it. Only its entries of the audit log are kept.

## Delete your account

A user deletes their own account under *Your data*, by giving its password. They are signed out everywhere at once, and the page gives them a link that cancels the deletion without signing in, which is emailed to them too where the instance sends email. After 30 days the account is deleted for good, with its memberships, sessions, API tokens, and playtest links. What its user wrote stays in the workspaces, shown as a former member's, and the audit log keeps the account's identifier, without its name or email address. The only owner of a workspace that has other members makes another member an owner, or transfers the ownership to one, or deletes the workspace, first, or, for a workspace that an instance admin suspended, asks an instance admin. A workspace whose only member they are is deleted with the account, and comes back with it if they cancel, suspended still if an instance admin suspended it.
