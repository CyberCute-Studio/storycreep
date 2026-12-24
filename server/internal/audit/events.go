package audit

// Action names a type of event in the audit log, as its entries record it.
// An action, once released, keeps its meaning, because exports of the log
// name it (PRD FR-TEN-08).
type Action string

// The actions. Each is registered in events. The PR that adds a feature
// whose events FR-TEN-07 lists registers them here, and records them (plan
// item 12, standing checklist).
const (
	// ActionLogin is an attempt to sign in with an email address and a
	// password (FR-AUTH-02). It belongs to no workspace, because an account
	// signs in to all of its workspaces at once. Its subject is the account
	// that the address belongs to, if any, and a failed attempt for an
	// address that belongs to no account records the address as its keyed
	// hash instead (Entry.AttemptedEmail). A successful one names the
	// session that it started in its metadata's session_id, and a failed
	// one says why in its metadata's reason: invalid_credentials, or
	// locked, when too many failures in a row had locked the address, and
	// the password was not checked (FR-AUTH-05), or invalid_code, when the
	// second step of a sign-in of an account with two-factor authentication
	// was given a code that is not the account's (FR-AUTH-06). A sign-in that
	// such a step completed says how in its metadata's two_factor: totp, by a
	// code of the account's authenticator, or recovery_code, by one of its
	// recovery codes, of which recovery_codes_remaining are left then. The
	// first step, whose password matched, records nothing: it starts no
	// session.
	ActionLogin Action = "auth.login"
	// ActionSessionRevoke is the end of a session before its time
	// (FR-AUTH-02): its user signed out of it, revoked it, or changed the
	// account's password, which revokes the account's other sessions, or
	// reset it through a link, which revokes all of them (FR-AUTH-03), or
	// deleted the account, which revokes all of them too (FR-GDPR-02), or an
	// instance admin suspended it, which does too (FR-ADMIN-03), or set up
	// an authenticator for two-factor authentication, which revokes the
	// account's other sessions (FR-AUTH-06). Its metadata's reason says
	// which: sign_out, revoked, password_changed, password_reset,
	// account_deleted, account_suspended, or two_factor_enabled. It belongs
	// to no workspace, as a login does.
	ActionSessionRevoke Action = "auth.session_revoke"
	// ActionPasswordChange is an attempt by a signed-in user to change the
	// account's password, which fails when the current password given is
	// not the account's. It belongs to no workspace.
	ActionPasswordChange Action = "auth.password_change"
	// ActionPasswordReset is the replacement of an account's password
	// through a link that resets it (FR-AUTH-03), which signs the account
	// out everywhere. Its actor is the account, whose link it was. It
	// belongs to no workspace.
	ActionPasswordReset Action = "auth.password_reset"
	// ActionEmailVerify is the verification of an account's email address
	// through a link (FR-AUTH-03). Its actor is the account. It belongs to
	// no workspace.
	ActionEmailVerify Action = "auth.email_verify"
	// ActionLinkIssue is the issue of a link that resets an account's
	// password or verifies its email address, as text, on an instance that
	// sends no email (FR-AUTH-03): to an instance admin, who is its actor,
	// or to the operator's storycreep reset-password, without an actor. Its
	// subject is the account, and its metadata's kind says which link:
	// password_reset or email_verification. It belongs to no workspace.
	ActionLinkIssue Action = "auth.link_issue"
	// ActionTwoFactorEnable is a user's setup of an authenticator for their
	// account's two-factor authentication (FR-AUTH-06), which proves one of
	// its codes, by its actor, the user: one that the account had is replaced,
	// as its metadata's replaced says, the account's recovery codes are
	// replaced with new ones, and its other sessions are revoked. A failed
	// one says why in its metadata's reason: wrong_password, or wrong_code,
	// when the code was not one of the authenticator's. It belongs to no
	// workspace, and its subject is the account.
	ActionTwoFactorEnable Action = "auth.two_factor_enable"
	// ActionTwoFactorDisable is a user's removal of their account's two-factor
	// authentication, its authenticator and its recovery codes, by its actor,
	// the user; a failed one is one whose password was not the account's.
	// ActionTwoFactorReset is the same removal by an instance admin, its
	// actor (FR-ADMIN-03), or by the operator's storycreep reset-2fa
	// (FR-ADMIN-06), without an actor, for a user who lost both. Each belongs
	// to no workspace, and its subject is the account.
	ActionTwoFactorDisable Action = "auth.two_factor_disable"
	ActionTwoFactorReset   Action = "auth.two_factor_reset"
	// ActionRecoveryCodesRegenerate is a user's replacement of their
	// account's recovery codes with new ones, by its actor, the user; a
	// failed one is one whose password was not the account's. It belongs to
	// no workspace, and its subject is the account.
	ActionRecoveryCodesRegenerate Action = "auth.recovery_codes_regenerate"
	// ActionWorkspaceCreate is the creation of a workspace (FR-TEN-01), whose
	// creator becomes its owner: by a user, or by the first sign-in of an
	// account, which gives it its personal workspace, as its metadata's
	// personal says. It belongs to the workspace that it creates, which is
	// its subject, and its metadata's membership_id names the owner's
	// membership, which the owner's personal-data export finds the entries
	// about by, once the workspace is gone (FR-GDPR-01). The workspace that
	// first-run setup creates is its owner's personal workspace (FR-ADMIN-02).
	ActionWorkspaceCreate Action = "workspace.create"
	// ActionWorkspaceDelete is the deletion of a workspace by one of its
	// owners, its actor (FR-TEN-05), which blocks every access to it at once,
	// and which its owners may cancel until its metadata's hard_delete_after,
	// when the workspace is deleted for good (ActionWorkspacePurge), and
	// ActionWorkspaceRestore is the cancellation, by an owner, which makes it
	// what it was. Each belongs to the workspace, which is its subject. The
	// deletion of a workspace whose only member deletes their account is
	// requested with the account's, and cancelled with it (FR-GDPR-02), by the
	// member, as each entry's metadata's with_account says.
	ActionWorkspaceDelete  Action = "workspace.delete"
	ActionWorkspaceRestore Action = "workspace.restore"
	// ActionWorkspacePurge is the hard deletion of a workspace whose deletion
	// was requested and not cancelled, once its grace period had passed, by
	// the hard-deletion job, through the maintenance path (§5.4), without an
	// actor: every row of the workspace but its entries of the audit log,
	// which outlive it, and every file of its assets' store, and the accounts
	// of its imported identities (FR-TEN-05 AC2). It belongs to the workspace,
	// which no longer exists, and which is its subject, and its metadata's rows
	// is how many rows of the workspace it deleted, the workspace's own among
	// them, as counted in its transaction just before the deletion, which a
	// job of the workspace that writes in between makes differ by its rows,
	// and accounts how many accounts.
	ActionWorkspacePurge Action = "workspace.purge"
	// ActionWorkspaceRetentionChange is a change of a workspace's retention
	// settings by one of its owners or admins (FR-GDPR-03): how long it keeps
	// its operation log before the compaction, what is in its trash before
	// the purge, and its idempotency records before the pruning. It belongs
	// to the workspace, which is its subject, and its metadata's retention
	// and previous_retention are the settings that apply after it and that
	// applied before it, each with its operation_log_days, trash_days, and
	// idempotency_hours.
	ActionWorkspaceRetentionChange Action = "workspace.retention_change"
	// ActionWorkspaceTwoFactorChange is a change by one of a workspace's
	// owners or admins of whether it requires two-factor authentication of
	// its members (FR-AUTH-06 AC3). It belongs to the workspace, which is its
	// subject, and its metadata's two_factor_required is whether it requires
	// it after the change.
	ActionWorkspaceTwoFactorChange Action = "workspace.two_factor_change"
	// ActionWorkspaceOwnershipTransfer is an owner's transfer of their
	// ownership of a workspace to another member (FR-TEN-06), by the owner,
	// its actor, who confirmed it with the workspace's slug: in one step, the
	// member becomes an owner, unless they are one already, and the owner an
	// admin, each of which is recorded as a role change too
	// (ActionMembershipRoleChange), and the member takes over the
	// responsibility for the workspace's billing, which only the billing
	// integration of FR-ENT-04 acts on. It belongs to the workspace, its
	// subject is the member's membership, and its metadata's user_id is the
	// member's account, and previous_owner_membership_id the actor's
	// membership, which is an admin's after it.
	ActionWorkspaceOwnershipTransfer Action = "workspace.ownership_transfer"
	// ActionMembershipCreate is a user's becoming a member of a workspace,
	// as the operator's storycreep grant-role makes them (FR-ADMIN-06), or
	// their acceptance of an invitation, which its metadata's invite_id names
	// (FR-TEN-02), with the role that its metadata's role names. It belongs
	// to that workspace, and its subject is the membership. Its actor is the
	// user who accepted the invitation, and an entry without an actor is the
	// operator's, who acts through the command line, whose metadata's user_id
	// names the member, as the member's personal-data export finds the
	// entries about the membership by, once it is gone (FR-GDPR-01).
	ActionMembershipCreate Action = "membership.create"
	// ActionMembershipRoleChange is a change of a membership's role, from
	// its metadata's previous_role to its role, by an owner or admin of the
	// workspace, its actor (FR-TEN-03), or by the operator's grant-role,
	// without one. It revokes the workspace's open invitations that the
	// member made, or whose link the member was last given as text, whose
	// role the new role may not give (ActionInviteRevoke). It belongs to the
	// membership's workspace, and its subject is the membership.
	ActionMembershipRoleChange Action = "membership.role_change"
	// ActionMembershipRemove is the removal of a member from a workspace by
	// one of its owners or admins (FR-TEN-02), its actor, which ends the
	// membership and its project grants, and revokes the workspace's open
	// invitations that the member made, whose link the member was last given
	// as text, or that are to the member's address (ActionInviteRevoke). It
	// belongs to the workspace, its subject is the membership, its metadata's
	// user_id names the member, and its role the role that the membership
	// had.
	ActionMembershipRemove Action = "membership.remove"
	// ActionInviteCreate is the invitation of an address, or of whoever holds
	// a link, to join a workspace with the role that its metadata's role
	// names (FR-TEN-02), by an owner or admin of the workspace, its actor. Its
	// metadata's kind says which: email or link, and its emailed whether the
	// instance emails the invitation's link, rather than give it to the actor
	// as text. It belongs to the workspace, and its subject is the
	// invitation. An entry never holds the invited address (§9.6).
	ActionInviteCreate Action = "invite.create"
	// ActionInviteResend is the renewal of an invitation by an owner or admin
	// of its workspace, which gives it a new link, in place of the old one,
	// and 14 days more, with the metadata of ActionInviteCreate.
	ActionInviteResend Action = "invite.resend"
	// ActionInviteRevoke is the revocation of an invitation by an owner or
	// admin of its workspace, after which its link is refused (FR-TEN-02
	// AC1). Its metadata's role and kind are the invitation's. An invitation
	// that the removal of a member revokes, because the member made it, was
	// last given its link as text, or has the address that it invites, has
	// the removal's actor, and its metadata's membership_id names the removed
	// membership (ActionMembershipRemove); one that a change of a member's
	// role revokes has the change's actor, or none for the operator's, and
	// its membership_id names the membership (ActionMembershipRoleChange).
	// One that the hard deletion of an account revokes, because the account
	// made it or was last given its link as text, has no actor, and its
	// membership_id names the account's membership, which the deletion deletes
	// (ActionAccountPurge). And one that the end of an account's instance
	// admin access revokes, by the operator's grant-role or a server's start
	// with the InstanceAdminAccess capability off, has no actor, and its
	// user_id names the account (PRD §5.5).
	ActionInviteRevoke Action = "invite.revoke"
	// ActionInviteAccept is the acceptance of an invitation by the user who
	// accepts it, its actor, who joins the workspace (ActionMembershipCreate)
	// with the membership that its metadata's membership_id names. Its
	// metadata's role and kind are the invitation's, and its new_account
	// says whether the acceptance created the user's account.
	ActionInviteAccept Action = "invite.accept"
	// ActionProjectCreate is the creation of a project by an owner or admin
	// of its workspace, its actor (FR-PROJ-01). It belongs to the workspace,
	// and its subject is the project.
	ActionProjectCreate Action = "project.create"
	// ActionProjectDelete is the deletion of a project to its workspace's
	// trash by an owner or admin of the workspace, its actor, from which it
	// can be restored until it is purged (FR-PROJ-01 AC3), and
	// ActionProjectRestore is its restoration. Each belongs to the workspace,
	// and its subject is the project.
	ActionProjectDelete  Action = "project.delete"
	ActionProjectRestore Action = "project.restore"
	// ActionProjectPurge is the hard deletion of a project whose time in the
	// trash has passed, with every row of its content, by the purge job,
	// without an actor. It belongs to the workspace, and its subject is the
	// project, which no longer exists.
	ActionProjectPurge Action = "project.purge"
	// ActionProjectPublishPolicyChange is a change of the least role that may
	// publish a project's snapshots, from its metadata's
	// previous_publish_min_role to its publish_min_role, by an owner or admin
	// of the project, its actor (FR-SNAP-01 AC6). It belongs to the
	// project's workspace, and its subject is the project.
	ActionProjectPublishPolicyChange Action = "project.publish_policy_change"
	// ActionSnapshotPublish is the publication of a snapshot of a project, a
	// release, by a member whose role the project's publish_min_role allows
	// it, its actor (FR-SNAP-01), once the draft passed the publish gate's
	// pre-check (FR-DEP-04). It belongs to the project's workspace, its
	// subject is the snapshot, which is building then, and its metadata's
	// project_id names the project and its version the version that the
	// actor chose, a number of the grammar MAJOR.MINOR.PATCH. Whether the
	// build made the snapshot ready or failed is the snapshot's own record,
	// not the log's.
	ActionSnapshotPublish Action = "snapshot.publish"
	// ActionProjectExport is a request for an authoring export of a project
	// (FR-DATA-01), which can hold comments and personal data, by its actor.
	// It belongs to the project's workspace, its subject is the project, and
	// its metadata's export_id names the export, source says what it is of,
	// draft or a snapshot's ID, profile whether it is full or content, and
	// include_assets and include_releases what else it holds.
	ActionProjectExport Action = "project.export"
	// ActionWorkspaceExport is a request for an export of a whole workspace
	// (FR-DATA-02), which holds every project's comments, the members' email
	// addresses, and the audit log, by its actor, an owner. It belongs to the
	// workspace, its subject is the workspace, and its metadata's export_id
	// names the export.
	ActionWorkspaceExport Action = "workspace.export"
	// ActionProjectImport is the import of a project from an archive
	// (FR-DATA-01), by its actor, recorded in the transaction that creates the
	// project. It belongs to the workspace, its subject is the new project, and
	// its metadata's import_id names the import, and id_policy says whether it
	// kept the archive's IDs (preserve) or gave fresh ones (remap). The import
	// of the sample project (FR-PROJ-05), which is no upload, has no import_id,
	// and its sample names the sample.
	ActionProjectImport Action = "project.import"
	// ActionProjectDuplicate is the duplication of a project into a new
	// project of its workspace, by its actor (FR-PROJ-01), recorded in the
	// transaction that creates the copy. It belongs to the workspace, its
	// subject is the copy, and its metadata's duplicated_from names the
	// project that it was copied from.
	ActionProjectDuplicate Action = "project.duplicate"
	// ActionProjectGrantCreate is a member's new grant on a project, with the
	// role that its metadata's role names, which replaces the member's role
	// in the workspace on that project, by an owner or admin of the
	// workspace, its actor (FR-TEN-04). ActionProjectGrantChange is a change
	// of a grant's role, from its metadata's previous_role to its role, and
	// ActionProjectGrantRemove is a grant's removal, after which the member
	// acts on the project with their role in the workspace again, with the
	// grant's role as its role. Each belongs to the workspace, its subject is
	// the membership, and its metadata's project_id names the project. The
	// grants that the removal of a membership, or the purge of a project,
	// deletes are recorded by that (ActionMembershipRemove,
	// ActionProjectPurge).
	ActionProjectGrantCreate Action = "project_grant.create"
	ActionProjectGrantChange Action = "project_grant.change"
	ActionProjectGrantRemove Action = "project_grant.remove"
	// ActionTokenCreate is the creation of an API token (FR-AUTH-04), by its
	// owner, its actor, or by the operator's storycreep create-token, without
	// an actor, for the owner that its metadata's user_id names. Its
	// metadata's project_id names the project that it is narrowed to, if
	// any, its scopes the scopes that it holds, and its expires_at when it
	// expires, if it does. It belongs to the token's workspace, and its
	// subject is the token. An entry never holds the token's name, which its
	// owner wrote, nor its secret.
	ActionTokenCreate Action = "token.create"
	// ActionTokenRevoke is the revocation of an API token, after which every
	// request made with it is refused: by its owner, or by an owner or admin
	// of its workspace, its actor, or by the removal of its owner's
	// membership, whose actor it has, and whose membership its metadata's
	// membership_id names (ActionMembershipRemove). Its metadata's user_id
	// names the token's owner, and its project_id the project that it is
	// narrowed to, if any.
	ActionTokenRevoke Action = "token.revoke"
	// ActionTokenUseDenied is a request made with an API token that is
	// refused, though the token is one: its actor is the token, and its
	// owner, and its metadata's reason says why: revoked, expired,
	// owner_inactive, when its owner's account is not active, owner_not_member,
	// when its owner is no longer a member of its workspace,
	// two_factor_required, when its workspace requires two-factor
	// authentication of its members, which its owner has not set up
	// (FR-AUTH-06 AC3), session_required,
	// on a route that takes no token, or for a batch of commands with one that
	// only a session may apply, or insufficient_scope, on one that needs a
	// scope that it does not hold, for a batch with a command that does, or
	// for a diff into the draft, which needs project:read, which its scope
	// names (NFR-SEC-05). It belongs to the token's
	// workspace, and its subject is the token. A token's refusals are recorded
	// once a minute at most, the first of each minute, so that a client that
	// repeats a refused request does not flood the log (packages apitoken and
	// commands, commands.DenyToken for a service's refusal). A request with a
	// secret that is no token's
	// is recorded nowhere, because it belongs to no workspace that the server
	// knows of.
	ActionTokenUseDenied Action = "token.use_denied"
	// ActionPlaytestLinkCreate is the creation of a playtest link of one of a
	// project's snapshots, with which whoever holds it plays the snapshot
	// without an account until it expires (FR-PLAY-07), by its creator, its
	// actor. Its metadata's project_id names the project, its snapshot_id the
	// snapshot, its expires_at when it expires, and its password whether it
	// asks for one. It belongs to the project's workspace, and its subject is
	// the link. An entry never holds the link's name, which its creator wrote,
	// its secret, nor its password.
	ActionPlaytestLinkCreate Action = "playtest_link.create"
	// ActionPlaytestLinkRevoke is the revocation of a playtest link, after
	// which every request made with it is refused: by a member who may make
	// one, its actor, or by the removal of its creator's membership, whose
	// actor it has, and whose membership its metadata's membership_id names
	// (ActionMembershipRemove). Its metadata's user_id names the link's
	// creator, its project_id the project, and its snapshot_id the snapshot.
	// What is done with a link, by someone whom no account names, is recorded
	// nowhere.
	ActionPlaytestLinkRevoke Action = "playtest_link.revoke"
	// ActionInstanceAdminGrant makes an account an instance admin, as the
	// operator's storycreep create-user --instance-admin and grant-role do,
	// and ActionInstanceAdminRevoke makes it no longer one, as grant-role
	// --revoke does. Each belongs to no workspace, and its subject is the
	// account.
	ActionInstanceAdminGrant  Action = "instance.admin_grant"
	ActionInstanceAdminRevoke Action = "instance.admin_revoke"
	// ActionPersonalDataExport is a user's request for an export of their own
	// personal data (FR-GDPR-01), which holds their rows of every workspace,
	// by its actor, the user. It belongs to no workspace, its subject is the
	// account, and its metadata's export_id names the export.
	ActionPersonalDataExport Action = "account.data_export"
	// ActionAccountDelete is a user's request to delete their own account
	// (FR-GDPR-02), by its actor, the user, which signs the account out
	// everywhere and makes its deletion pending until its metadata's
	// hard_delete_after, when the account is deleted for good
	// (ActionAccountPurge), unless the user cancels it first with the link
	// that the request gives them (ActionAccountRestore). A failed one is a
	// request whose password is not the account's. Its metadata's workspaces
	// is how many workspaces, of which the user was the only member, were
	// deleted with it, each of which records its own deletion. Each belongs to
	// no workspace, and its subject is the account.
	ActionAccountDelete  Action = "account.delete"
	ActionAccountRestore Action = "account.restore"
	// ActionAccountPurge is the hard deletion of an account whose deletion was
	// requested and not cancelled, once its grace period had passed, by the
	// hard-deletion job, through the maintenance path (§5.4), without an
	// actor: the files of its personal-data exports, and the account's row,
	// whose foreign keys delete what was the account's own and leave what it
	// wrote to its workspaces, naming no one, which the API shows as a former
	// member's; and the accounts of the imported identities that stood for it,
	// and the invitations to its email address (FR-GDPR-02 AC1). It belongs to
	// no workspace, and its subject is the account, which no longer exists, and
	// whose ID the entries of the audit log keep, without its name or address. Its metadata's
	// memberships, accounts, and invites are how many memberships, imported
	// identities' accounts, and invitations it deleted.
	ActionAccountPurge Action = "account.purge"
	// ActionAuditRetention is a deletion of the entries of the audit log that
	// are older than the instance's retention of it,
	// STORYCREEP_AUDIT_RETENTION_DAYS (FR-TEN-07, FR-GDPR-03), by the
	// retention job, through the maintenance path (§5.4), without an actor,
	// which records each of its transactions that deleted entries, as the
	// maintenance run that it is: of every workspace, of none, and of the
	// workspaces deleted for good. It belongs to no workspace, and has no
	// subject. Its metadata's rows is how many entries it deleted, and before
	// the time before which it deleted every entry that it found, the oldest
	// first.
	ActionAuditRetention Action = "audit.retention"
	// ActionAccountSuspend is an instance admin's suspension of an account
	// (FR-ADMIN-03), by its actor, the admin, which signs the account out
	// everywhere and refuses its every sign-in, session, and API token until
	// an admin lifts it (ActionAccountUnsuspend). Each belongs to no
	// workspace, and its subject is the account. An instance admin's deletion
	// of an account, and its cancellation, are ActionAccountDelete and
	// ActionAccountRestore, whose actor is the admin.
	ActionAccountSuspend   Action = "account.suspend"
	ActionAccountUnsuspend Action = "account.unsuspend"
	// ActionWorkspaceSuspend is an instance admin's suspension of a workspace
	// (FR-ADMIN-03), by its actor, the admin, which every route of the
	// workspace answers every member as though it did not exist until an
	// admin lifts it (ActionWorkspaceUnsuspend). Each belongs to the
	// workspace, which is its subject. An instance admin's deletion of a
	// workspace, and its cancellation, are ActionWorkspaceDelete and
	// ActionWorkspaceRestore, whose metadata's by_instance_admin is true.
	ActionWorkspaceSuspend   Action = "workspace.suspend"
	ActionWorkspaceUnsuspend Action = "workspace.unsuspend"
	// ActionJobRetry is an instance admin's retry of a background job, which
	// makes it run again at once, and ActionJobCancel an instance admin's
	// cancellation of one (FR-JOBS-02), by its actor, the admin. Each belongs
	// to no workspace, and has no subject, as a job is no row of the
	// instance's own tables; its metadata's job_id and kind name the job, and
	// state the state that it was in. A failed cancellation is one that failed
	// the record of the job's work, which its user then sees failed, but did
	// not then end the job, whose transaction failed.
	ActionJobRetry  Action = "instance.job_retry"
	ActionJobCancel Action = "instance.job_cancel"
	// ActionEmailTest is an instance admin's test of the instance's email,
	// which sends a message to the admin's own address (FR-ADMIN-03), by its
	// actor, the admin. A failed one is one whose message the SMTP server did
	// not take. It belongs to no workspace, and its subject is the admin's
	// account.
	ActionEmailTest Action = "instance.email_test"
	// ActionAdminAccess is an instance admin's request of a route of the
	// instance-admin area, or of a link route of FR-AUTH-03 that only an
	// instance admin may use, which the audit log records where only
	// operator accounts may use the area, as in hosted mode (the
	// InstanceAdminUI capability, FR-ADMIN-03 AC3): every such request, once
	// the admin check has passed, before the route runs, whether or not it
	// then changes something, which records its own event as well, or is
	// refused. It belongs to no workspace, and has no subject; its
	// metadata's operation names the route's operation.
	ActionAdminAccess Action = "instance.admin_access"
)

// Result is how an event ended.
type Result string

// The results.
const (
	// ResultSuccess is an action that happened.
	ResultSuccess Result = "success"
	// ResultFailure is an action that was attempted but did not happen, as
	// a login with a wrong password does not.
	ResultFailure Result = "failure"
	// ResultDenied is an action that was refused for want of a permission,
	// as the use of a revoked API token is (FR-TEN-07).
	ResultDenied Result = "denied"
)

// eventSpec registers a type of event: what Record allows its entries to
// hold.
type eventSpec struct {
	action Action
	// inWorkspace says that each event belongs to a workspace. An event that
	// belongs to none, such as a login, is recorded without one, in a
	// transaction without one.
	inWorkspace bool
	// subject is the kind of entity that the event is about, as the name of
	// the table that the subject's ID is a row of, or "" for an event
	// without a subject. An entry of an event with a subject may still lack
	// one, as a failed login for an address of no account does.
	subject string
	// results are the results that the event can have.
	results []Result
	// metadata are the keys that an entry's metadata may hold.
	metadata []string
	// attemptedEmail says that a failed event may record an email address
	// that belongs to no account, as its keyed hash (Entry.AttemptedEmail).
	attemptedEmail bool
}

// events is the registry of event types.
var events = []eventSpec{
	{action: ActionLogin, subject: "user", results: []Result{ResultSuccess, ResultFailure},
		metadata: []string{"session_id", "reason", "two_factor", "recovery_codes_remaining"}, attemptedEmail: true},
	{action: ActionSessionRevoke, subject: "session", results: []Result{ResultSuccess}, metadata: []string{"reason"}},
	{action: ActionPasswordChange, subject: "user", results: []Result{ResultSuccess, ResultFailure}},
	{action: ActionPasswordReset, subject: "user", results: []Result{ResultSuccess}},
	{action: ActionEmailVerify, subject: "user", results: []Result{ResultSuccess}},
	{action: ActionLinkIssue, subject: "user", results: []Result{ResultSuccess}, metadata: []string{"kind"}},
	{action: ActionTwoFactorEnable, subject: "user", results: []Result{ResultSuccess, ResultFailure},
		metadata: []string{"replaced", "reason"}},
	{action: ActionTwoFactorDisable, subject: "user", results: []Result{ResultSuccess, ResultFailure}},
	{action: ActionTwoFactorReset, subject: "user", results: []Result{ResultSuccess}},
	{action: ActionRecoveryCodesRegenerate, subject: "user", results: []Result{ResultSuccess, ResultFailure}},
	{action: ActionWorkspaceCreate, inWorkspace: true, subject: "workspace", results: []Result{ResultSuccess},
		metadata: []string{"personal", "membership_id"}},
	{action: ActionWorkspaceDelete, inWorkspace: true, subject: "workspace", results: []Result{ResultSuccess},
		metadata: []string{"hard_delete_after", "with_account", "by_instance_admin"}},
	{action: ActionWorkspaceRestore, inWorkspace: true, subject: "workspace", results: []Result{ResultSuccess},
		metadata: []string{"with_account", "by_instance_admin"}},
	{action: ActionWorkspacePurge, inWorkspace: true, subject: "workspace", results: []Result{ResultSuccess},
		metadata: []string{"rows", "accounts"}},
	{action: ActionWorkspaceRetentionChange, inWorkspace: true, subject: "workspace", results: []Result{ResultSuccess},
		metadata: []string{"retention", "previous_retention"}},
	{action: ActionWorkspaceTwoFactorChange, inWorkspace: true, subject: "workspace", results: []Result{ResultSuccess},
		metadata: []string{"two_factor_required"}},
	{action: ActionWorkspaceOwnershipTransfer, inWorkspace: true, subject: "membership",
		results: []Result{ResultSuccess}, metadata: []string{"user_id", "previous_owner_membership_id"}},
	{action: ActionMembershipCreate, inWorkspace: true, subject: "membership", results: []Result{ResultSuccess},
		metadata: []string{"role", "invite_id", "user_id"}},
	{action: ActionMembershipRoleChange, inWorkspace: true, subject: "membership", results: []Result{ResultSuccess},
		metadata: []string{"role", "previous_role"}},
	{action: ActionMembershipRemove, inWorkspace: true, subject: "membership", results: []Result{ResultSuccess},
		metadata: []string{"role", "user_id"}},
	{action: ActionInviteCreate, inWorkspace: true, subject: "invite", results: []Result{ResultSuccess},
		metadata: []string{"role", "kind", "emailed"}},
	{action: ActionInviteResend, inWorkspace: true, subject: "invite", results: []Result{ResultSuccess},
		metadata: []string{"role", "kind", "emailed"}},
	{action: ActionInviteRevoke, inWorkspace: true, subject: "invite", results: []Result{ResultSuccess},
		metadata: []string{"role", "kind", "membership_id", "user_id"}},
	{action: ActionInviteAccept, inWorkspace: true, subject: "invite", results: []Result{ResultSuccess},
		metadata: []string{"role", "kind", "membership_id", "new_account"}},
	{action: ActionProjectCreate, inWorkspace: true, subject: "project", results: []Result{ResultSuccess}},
	{action: ActionProjectDelete, inWorkspace: true, subject: "project", results: []Result{ResultSuccess}},
	{action: ActionProjectRestore, inWorkspace: true, subject: "project", results: []Result{ResultSuccess}},
	{action: ActionProjectPurge, inWorkspace: true, subject: "project", results: []Result{ResultSuccess}},
	{action: ActionProjectPublishPolicyChange, inWorkspace: true, subject: "project", results: []Result{ResultSuccess},
		metadata: []string{"publish_min_role", "previous_publish_min_role"}},
	{action: ActionSnapshotPublish, inWorkspace: true, subject: "snapshot", results: []Result{ResultSuccess},
		metadata: []string{"project_id", "version"}},
	{action: ActionProjectExport, inWorkspace: true, subject: "project", results: []Result{ResultSuccess},
		metadata: []string{"export_id", "source", "profile", "include_assets", "include_releases"}},
	{action: ActionWorkspaceExport, inWorkspace: true, subject: "workspace", results: []Result{ResultSuccess},
		metadata: []string{"export_id"}},
	{action: ActionProjectImport, inWorkspace: true, subject: "project", results: []Result{ResultSuccess},
		metadata: []string{"import_id", "id_policy", "sample"}},
	{action: ActionProjectDuplicate, inWorkspace: true, subject: "project", results: []Result{ResultSuccess},
		metadata: []string{"duplicated_from"}},
	{action: ActionProjectGrantCreate, inWorkspace: true, subject: "membership", results: []Result{ResultSuccess},
		metadata: []string{"project_id", "role"}},
	{action: ActionProjectGrantChange, inWorkspace: true, subject: "membership", results: []Result{ResultSuccess},
		metadata: []string{"project_id", "role", "previous_role"}},
	{action: ActionProjectGrantRemove, inWorkspace: true, subject: "membership", results: []Result{ResultSuccess},
		metadata: []string{"project_id", "role"}},
	{action: ActionTokenCreate, inWorkspace: true, subject: "api_token", results: []Result{ResultSuccess},
		metadata: []string{"user_id", "project_id", "scopes", "expires_at"}},
	{action: ActionTokenRevoke, inWorkspace: true, subject: "api_token", results: []Result{ResultSuccess},
		metadata: []string{"user_id", "project_id", "membership_id"}},
	{action: ActionTokenUseDenied, inWorkspace: true, subject: "api_token", results: []Result{ResultDenied},
		metadata: []string{"reason", "scope"}},
	{action: ActionPlaytestLinkCreate, inWorkspace: true, subject: "playtest_link", results: []Result{ResultSuccess},
		metadata: []string{"project_id", "snapshot_id", "expires_at", "password"}},
	{action: ActionPlaytestLinkRevoke, inWorkspace: true, subject: "playtest_link", results: []Result{ResultSuccess},
		metadata: []string{"user_id", "project_id", "snapshot_id", "membership_id"}},
	{action: ActionInstanceAdminGrant, subject: "user", results: []Result{ResultSuccess}},
	{action: ActionInstanceAdminRevoke, subject: "user", results: []Result{ResultSuccess}},
	{action: ActionPersonalDataExport, subject: "user", results: []Result{ResultSuccess},
		metadata: []string{"export_id"}},
	{action: ActionAccountDelete, subject: "user", results: []Result{ResultSuccess, ResultFailure},
		metadata: []string{"hard_delete_after", "workspaces"}},
	{action: ActionAccountRestore, subject: "user", results: []Result{ResultSuccess}, metadata: []string{"workspaces"}},
	{action: ActionAccountPurge, subject: "user", results: []Result{ResultSuccess},
		metadata: []string{"memberships", "accounts", "invites"}},
	{action: ActionAuditRetention, results: []Result{ResultSuccess}, metadata: []string{"rows", "before"}},
	{action: ActionAccountSuspend, subject: "user", results: []Result{ResultSuccess}},
	{action: ActionAccountUnsuspend, subject: "user", results: []Result{ResultSuccess}},
	{action: ActionWorkspaceSuspend, inWorkspace: true, subject: "workspace", results: []Result{ResultSuccess}},
	{action: ActionWorkspaceUnsuspend, inWorkspace: true, subject: "workspace", results: []Result{ResultSuccess}},
	{action: ActionJobRetry, results: []Result{ResultSuccess}, metadata: []string{"job_id", "kind", "state"}},
	{action: ActionJobCancel, results: []Result{ResultSuccess, ResultFailure},
		metadata: []string{"job_id", "kind", "state"}},
	{action: ActionEmailTest, subject: "user", results: []Result{ResultSuccess, ResultFailure}},
	{action: ActionAdminAccess, results: []Result{ResultSuccess}, metadata: []string{"operation"}},
}

// Actions returns every registered action, in the order of the registry, as
// the personal-data export's labels of their actors are held to (package
// personaldata).
func Actions() []Action {
	out := make([]Action, len(events))
	for i, s := range events {
		out[i] = s.action
	}
	return out
}

// WorkspaceActions returns the actions whose events belong to a workspace, in
// the order of the registry: those that a workspace's audit log holds, which
// its list and its export filter by (PRD FR-TEN-08).
func WorkspaceActions() []Action {
	var out []Action
	for _, s := range events {
		if s.inWorkspace {
			out = append(out, s.action)
		}
	}
	return out
}

// lookup returns the registration of a, and false if a is not registered.
func lookup(a Action) (eventSpec, bool) {
	for _, s := range events {
		if s.action == a {
			return s, true
		}
	}
	return eventSpec{}, false
}
