// Generated from schema/api/v1/openapi.json. Do not edit; run
// "go test ./internal/httpserver -run TestOpenAPIDocument -update" in server/
// instead.

export interface APITokenBody {
  /** When the token was made */
  created_at: string;
  /** When the token expires, after which every request made with it is answered with 401 unauthenticated; a token without it does not expire */
  expires_at?: string;
  /** The token's ID */
  id: string;
  /** When a request was last made with the token, to the minute; a token without it has not been used */
  last_used_at?: string;
  /** The token's name */
  name: string;
  /** The ID of the project that the token is narrowed to, on which alone it acts; a token without it acts on every project of its workspace */
  project_id?: string;
  /** The scopes that the token holds: snapshot:read reads the published snapshots; project:read reads the draft too, and implies snapshot:read; project:write changes the draft, and implies project:read; snapshot:write publishes snapshots, and implies snapshot:read; and export:read is the authoring-data export, which no other scope implies */
  scopes: Array<"snapshot:read" | "project:read" | "project:write" | "snapshot:write" | "export:read">;
  /** The ID of the account that made the token and owns it: a request made with the token does no more than the owner's role allows at the time */
  user_id: string;
  /** The ID of the workspace that the token belongs to, and acts in alone */
  workspace_id: string;
}

export interface AccountBody {
  /** The name that other people see */
  display_name: string;
  /** The account's email address, which signs in */
  email: string;
  /** Whether the account's email address is verified, with a link that POST /api/v1/auth/verify-email uses */
  email_verified: boolean;
  /** The account's ID */
  id: string;
  /** Whether the account is an instance admin, who may use the instance-admin area, the routes under /api/v1/admin (PRD FR-ADMIN-03), which a page then leads to */
  instance_admin: boolean;
  /** The locale that the user prefers, as a BCP 47 tag of a locale that the server has a catalog for, which the web app shows its pages in, and which the account's email is written in (PRD FR-I18N-02). Without it, the user prefers none, and the browser's languages choose, and then the instance's default. */
  locale?: string;
  /** Whether the account is emailed the mentions of its user (PRD FR-COMMENT-02, plan note N146): each notification of a mention is emailed to the account's address 5 minutes after it is made, unless it is read, or no longer shown, by then, at most 30 of the mentions of an hour, where the instance sends email and the address is verified. It is true unless the user turned the emails off. */
  mention_emails: boolean;
  /** The keyboard shortcuts that the user remapped, which are kept with the account, so that they follow the user to every device (PRD FR-EDIT-10, plan note N145): the keys of each command of the web app's catalog that the user gave keys of their own, by the command's ID, as canvas.tidy_board, each binding in its canonical form, which replace the command's default keys; an empty list is a command without a key. A command that it does not name has its default keys, and it is {} if the user remapped none. The server checks only the shape of each binding: the web app decides which keys are allowed, and ignores a binding that it refuses, as of a command that its catalog does not have, giving that command its default keys, from which a change of the command's keys in its settings then starts, and ignores all of them while two commands would share a key, giving every command its default keys until no two do. */
  shortcuts: Record<string, Array<ShortcutBinding>>;
  /** The account's two-factor authentication (PRD FR-AUTH-06) */
  two_factor: TwoFactorBody;
}

export interface AccountDeletionBody {
  /** The link that cancels the deletion until hard_delete_after, without signing in, which the account can no longer do: a page of the web app, which sends the token that follows token= in its fragment to POST /api/v1/auth/account-deletion/cancel. Whoever holds it can cancel the deletion, so it is for the account's user alone. Where the instance sends email, it is emailed to the account's address too */
  cancel_url: string;
  /** When the deletion was requested */
  deleted_at: string;
  /** When its grace period of 30 days ends: until then cancel_url cancels the deletion, and after it a job that runs every hour deletes the account for good, at its next run */
  hard_delete_after: string;
  /** The workspaces whose only member the user was, which are deleted with the account, until hard_delete_after, and restored with it, in the order of their IDs */
  workspaces: Array<WorkspaceRefBody> | null;
}

export interface Acknowledgement {
  /** The code of the warning (PRD FR-DEP-03), as the report's finding has it */
  code: "port_unconnected" | "var_read_never_written" | "var_written_never_read" | "node_unreachable" | "node_empty" | "choice_duplicate_label" | "dead_end" | "board_entry_missing" | "connection_self" | "connection_parallel";
  /** The ID of the entity that the warning is about, as the report's finding has it */
  entity_id: string;
  /** The field of the entity that the warning is about, as the report's finding has it, if it has one */
  field?: string;
  /** What else the warning names, as the report's finding has it, if it names something */
  target?: Target;
}

export interface AdminBackupBody {
  /** When the last backup that storycreep backup took was taken, as the time of the database's snapshot that its archive holds; absent if none has been */
  last_backup_at?: string;
  /** Whether the screen warns about backups: none has been taken, or the last is more than 7 days old, as storycreep doctor warns */
  warning: boolean;
}

export interface AdminCapabilityBody {
  /** The capability (PRD §10.3), as InstanceAdminUI */
  name: string;
  /** What the configuration resolves it to */
  value: string;
}

export interface AdminConfigEntryBody {
  /** The configuration key, as STORYCREEP_SIGNUP */
  key: string;
  /** Where the value came from: environment, the configuration file's path and line, default, or not set */
  source: string;
  /** Its effective value, with a secret key's redacted, and the user and the password of a URL replaced by <redacted>; empty if it is not set */
  value: string;
}

export interface AdminConfigurationBody {
  /** The capabilities that the configuration resolves to, in the order of PRD §10.3 */
  capabilities: Array<AdminCapabilityBody> | null;
  /** Every key's effective value, in the order of the configuration reference */
  entries: Array<AdminConfigEntryBody> | null;
  /** The configuration file that the server read, if any */
  file?: string;
  /** The settings that are valid but probably not what the operator meant, such as a variable with the STORYCREEP_ prefix that is no key */
  warnings: Array<string> | null;
}

export interface AdminCountsBody {
  /** How many assets they have */
  assets: number;
  /** How many projects the workspaces have, those in the trash among them */
  projects: number;
  /** How many releases they have that are ready */
  releases: number;
  /** How many bytes the files of their assets take up, each once, as their usage meters it */
  storage_bytes: number;
  /** The accounts, by their status, but the accounts that imported archives made, which no one signs in as */
  users: AdminStatusCountsBody;
  /** The workspaces, by their status */
  workspaces: AdminStatusCountsBody;
}

export interface AdminDatabaseBody {
  /** The last migration that the database applied */
  migration: number;
  /** The server's migrations that the database has yet to apply, in ascending order; a server that runs serves only once there are none */
  pending: Array<number> | null;
  /** PostgreSQL's version */
  postgres_version: string;
}

export interface AdminJobBody {
  /** Its arguments, which hold identifiers, never content, nor the address and the user agent of the request that enqueued it */
  args: Record<string, unknown>;
  /** How many attempts it has had */
  attempt: number;
  /** When its last attempt began; absent if it has had none */
  attempted_at?: string;
  /** Whether POST /api/v1/admin/jobs/{job_id}/cancel ends it: it waits, or runs and no cancellation has been asked for it already, which ends it once its work stops, and it is not of a kind that is never cancelled */
  cancellable: boolean;
  /** The category that the jobs screen lists it in: queued, running, failed, or dead; absent for a completed job */
  category?: "queued" | "running" | "failed" | "dead";
  /** When it was enqueued */
  created_at: string;
  /** How many of its attempts failed */
  errors: number;
  /** When it finished, was discarded, or was cancelled; absent if it has not */
  finalized_at?: string;
  /** The job's ID */
  id: number;
  /** The kind of job, as snapshot_build */
  kind: string;
  /** The error of its last failed attempt, with the user and the password of a URL in it redacted, cut to 2,000 bytes; absent if none failed */
  last_error?: string;
  /** How many it has before it is discarded */
  max_attempts: number;
  /** Whether POST /api/v1/admin/jobs/{job_id}/retry runs it again: it failed its last attempt, or is dead */
  retryable: boolean;
  /** When it is due, or was last due */
  scheduled_at: string;
  /** The job's state in the queue: available, scheduled, or pending, waiting to run; running; retryable, waiting to be attempted again; discarded, once its attempts were over, or cancelled, which are dead; or completed */
  state: "available" | "scheduled" | "pending" | "running" | "retryable" | "discarded" | "cancelled" | "completed";
}

export interface AdminJobCountBody {
  /** How many are dead: discarded once their attempts were over, or cancelled */
  dead: number;
  /** How many failed their last attempt, and wait to be attempted again */
  failed: number;
  /** The kind of job */
  kind: string;
  /** How many jobs of the kind wait to run */
  queued: number;
  /** How many run */
  running: number;
}

export interface AdminJobsBody {
  /** How many are dead, which the queue keeps for 7 days */
  dead: number;
  /** How many failed their last attempt, and wait to be attempted again */
  failed: number;
  /** The counts of each kind that has jobs that are not completed, in the order of the kinds */
  kinds: Array<AdminJobCountBody> | null;
  /** When the job that has waited longest to run, of those that are due, became due: how far behind the workers are. Absent while none waits. */
  oldest_queued_at?: string;
  /** How many jobs wait to run */
  queued: number;
  /** How many run */
  running: number;
}

export interface AdminOverviewBody {
  /** The instance's backups */
  backup: AdminBackupBody;
  /** What the instance holds, counted across its workspaces, which names nothing that they hold */
  counts: AdminCountsBody;
  /** The database, and its migrations */
  database: AdminDatabaseBody;
  /** Whether the instance sends email, through the SMTP server of STORYCREEP_SMTP_URL or of first-run setup, which POST /api/v1/admin/email-test tests */
  email_configured: boolean;
  /** The health of the job queue */
  jobs: AdminJobsBody;
  /** The server's build, and the platform that it runs on */
  version: AdminVersionBody;
}

export interface AdminStatusCountsBody {
  /** How many are active */
  active: number;
  /** How many are to be deleted, once their grace period ends */
  pending_deletion: number;
  /** How many an instance admin suspended */
  suspended: number;
}

export interface AdminUserBody {
  /** When the account was registered */
  created_at: string;
  /** When the account's deletion was requested, by its user or by an instance admin; absent unless it is pending */
  deleted_at?: string;
  /** The name that other people see */
  display_name: string;
  /** The account's email address, which signs in */
  email: string;
  /** Whether the account's email address is verified */
  email_verified: boolean;
  /** When the deletion's grace period ends, until which an instance admin may cancel it, and after which the account is deleted for good; absent unless the deletion is pending */
  hard_delete_after?: string;
  /** The account's ID */
  id: string;
  /** Whether the account is an instance admin */
  instance_admin: boolean;
  /** When the latest used of the account's sessions that the server still keeps was last used. Signing out deletes a session, and the session cleanup deletes one that has ended: revoked, expired, or unused for the idle timeout. So it is absent while the account holds no session, which does not say that the account was never used */
  last_seen_at?: string;
  /** active; suspended, by an instance admin, which signs in nowhere until an admin lifts the suspension; or pending_deletion, to be deleted for good at hard_delete_after */
  status: "active" | "suspended" | "pending_deletion";
  /** When an instance admin suspended the account; absent unless it is suspended, as one whose deletion is pending may be, to be suspended again once the deletion is cancelled */
  suspended_at?: string;
  /** Whether the account has two-factor authentication, which POST /api/v1/admin/users/{user_id}/two-factor/reset turns off (PRD FR-AUTH-06) */
  two_factor: boolean;
}

export interface AdminUserDeletionBody {
  /** The account */
  user: AdminUserBody;
  /** The workspaces whose only member the account's user is that the request deleted with the account, or restored with it, in the order of their IDs: none of a deletion that was pending already, whose workspaces were deleted with it then */
  workspaces: Array<WorkspaceRefBody> | null;
}

export interface AdminVersionBody {
  /** The architecture that the server runs on */
  arch: string;
  /** The revision that the server was built from, or empty if the build did not record it */
  commit: string;
  /** When that revision was made, in RFC 3339, or empty */
  commit_time: string;
  /** The version of Go that built the server */
  go: string;
  /** The operating system that the server runs on */
  os: string;
  /** The server's release, or (devel) for a build of a checkout */
  version: string;
}

export interface AdminWorkspaceBody {
  /** When the workspace was created */
  created_at: string;
  /** When the workspace's deletion was requested; absent unless it is pending */
  deleted_at?: string;
  /** Whether an instance admin deleted the workspace, which only an instance admin may then cancel, not its owners */
  deleted_by_instance_admin: boolean;
  /** Whether the workspace was deleted with the account of its only member, which the account's restoration restores */
  deleted_with_account: boolean;
  /** When the deletion's grace period ends, after which the workspace is deleted for good; absent unless the deletion is pending */
  hard_delete_after?: string;
  /** The workspace's ID */
  id: string;
  /** How many members the workspace has, guests among them */
  members: number;
  /** The workspace's name */
  name: string;
  /** The key of the workspace's plan (PRD FR-ENT-01) */
  plan: string;
  /** How many projects it has, those in the trash among them */
  projects: number;
  /** The workspace's slug */
  slug: string;
  /** active; suspended, by an instance admin, while which every route of the workspace answers every member as though it did not exist; or pending_deletion, to be deleted for good at hard_delete_after */
  status: "active" | "suspended" | "pending_deletion";
  /** How many bytes the files of its assets take up, as its usage meters it */
  storage_bytes: number;
  /** When an instance admin suspended the workspace; absent unless it is suspended, as one whose deletion is pending may be, to be suspended again once the deletion is cancelled */
  suspended_at?: string;
}

export interface Annotation {
  /** The ID of the annotation's board, which is fixed once the annotation is created */
  board_id: string;
  /** When the annotation was created */
  created_at: string;
  /** When the annotation went to the project's trash, if it is there: when it was deleted, or, if it was not, but its board is in the trash, with which it is in the trash too, when the board was deleted */
  deleted_at?: string;
  /** The annotation's ID */
  id: string;
  /** The annotation's kind, which is fixed once it is created: note, a free-floating note, or frame, a labelled frame that its authors group the board's nodes in, and whose contents a client moves with it */
  kind: "note" | "frame";
  /** Where the annotation's top left corner is on its board's canvas */
  position: AnnotationPosition;
  /** The ID of the annotation's project */
  project_id: string;
  /** The annotation's revision, which every change of it increments, and which a change expects with expected_rev */
  rev: number;
  /** The annotation's width and height */
  size: AnnotationSize;
  /** A note's text, a rich-text document of formatting and links alone, or a frame's label, a rich-text document of one paragraph of plain text. Either may be an empty paragraph. */
  text: RichTextDoc;
  /** When the annotation last changed */
  updated_at: string;
}

/** A command of the type annotation.create. */
export interface AnnotationCreateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AnnotationCreatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "annotation.create";
}

/** The payload of a command of the type annotation.create. */
export interface AnnotationCreatePayload {
  /** The ID of the annotation's board, which is not in the project's trash, and which is fixed once the annotation is created */
  board_id: string;
  /** The new annotation's ID, an ann_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2) */
  id: string;
  /** The annotation's kind, which is fixed once it is created: note, a free-floating note, or frame, a labelled frame that its authors group the board's nodes in */
  kind: "note" | "frame";
  /** Where the annotation's top left corner goes on its board's canvas */
  position: AnnotationPosition;
  /** The annotation's width and height */
  size: AnnotationSize;
  /** A note's text, a rich-text document of formatting and links alone, without value references and mentions, of at most 10000 characters, or a frame's label, a rich-text document of one paragraph of plain text, without marks and line breaks, of at most 200 characters. Without it, an empty paragraph. */
  text?: RichTextDoc;
}

/** A command of the type annotation.delete. */
export interface AnnotationDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AnnotationDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "annotation.delete";
}

/** The payload of a command of the type annotation.delete. */
export interface AnnotationDeletePayload {
  /** The annotation's ID */
  id: string;
}

/** A command of the type annotation.move. */
export interface AnnotationMoveCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AnnotationMovePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "annotation.move";
}

/** The payload of a command of the type annotation.move. */
export interface AnnotationMovePayload {
  /** The annotations that move, each once, at most 10000, of any of the project's boards that are not in its trash, each with where it goes. One that is there already stays as it is. A frame's move takes nothing with it that the payload does not name: a client names what lies inside the frame, the other annotations here and the nodes at nodes, as it alone knows how large a node without a size of its own is shown. */
  annotations: Array<AnnotationPlace>;
  /** The nodes that move with them, as those inside a frame, each once, at most 10000, of any of the project's boards that are not in its trash, each with where it goes, as node.move moves them. Without them, none. */
  nodes?: Array<NodePlace>;
}

export interface AnnotationPlace {
  /** The annotation's ID */
  id: string;
  /** Where the annotation's top left corner goes on its board's canvas */
  position: AnnotationPosition;
}

export interface AnnotationPosition {
  /** The annotation's left edge on its board's canvas, rightward, in units of the canvas: a number from -1000000000 to 1000000000, read and kept to 2 decimal places as a node's position is (PRD FR-EDIT-02 AC4), and shown without trailing zeros */
  x: number;
  /** The annotation's top edge on its board's canvas, downward, in units of the canvas: a number from -1000000000 to 1000000000, read and kept as x is */
  y: number;
}

/** A command of the type annotation.restore. */
export interface AnnotationRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AnnotationRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "annotation.restore";
}

/** The payload of a command of the type annotation.restore. */
export interface AnnotationRestorePayload {
  /** The annotation's ID */
  id: string;
}

export interface AnnotationSize {
  /** The annotation's height, in units of its board's canvas: a number from 1 to 100000, read and kept as its position's x is */
  height: number;
  /** The annotation's width, in units of its board's canvas: a number from 1 to 100000, read and kept as its position's x is */
  width: number;
}

/** A command of the type annotation.update. */
export interface AnnotationUpdateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AnnotationUpdatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "annotation.update";
}

/** The payload of a command of the type annotation.update. */
export interface AnnotationUpdatePayload {
  /** The annotation's ID */
  id: string;
  /** The annotation's new width and height */
  size?: AnnotationSize;
  /** A note's new text, a rich-text document of formatting and links alone, without value references and mentions, of at most 10000 characters, or a frame's new label, a rich-text document of one paragraph of plain text, without marks and line breaks, of at most 200 characters. Either may be an empty paragraph. */
  text?: RichTextDoc;
}

export interface Asset {
  /** The size of the file as it is stored, in bytes: for an SVG, once the server has removed what it does not allow */
  bytes: number;
  /** The image's type, which the server found from its content */
  content_type: "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/svg+xml";
  /** When it was uploaded */
  created_at: string;
  /** The image's height in pixels, as it is shown, unless it is an SVG that does not say it, or says a size of more than 16,384 pixels on a side */
  height?: number;
  /** The asset's ID */
  id: string;
  /** The ID of the asset's project */
  project_id: string;
  /** The SHA-256 hash of the file as it is stored, in lowercase hex */
  sha256: string;
  /** The ID of the account that uploaded it, unless the account has been deleted */
  uploaded_by?: string;
  /** The image's width in pixels, as it is shown, unless it is an SVG that does not say it, or says a size of more than 16,384 pixels on a side */
  width?: number;
}

export interface Attribute {
  /** The ID of the definition's component type */
  component_type_id: string;
  /** When the definition was created */
  created_at: string;
  /** The definition's default, a value of its type, which a component of its type that is created without a value of it holds, and which each of the type's components is given when the definition is added: true or false for bool, an integer for int, a number for float, which is written without a decimal point when it is integral, as 2, a string for string and for text, and one of its options for enum. A client reads a number by the definition's type, never by how it is written (PRD §5.8.9). */
  default: boolean | number | string;
  /** When the definition went to the project's trash, if it is there: when it was deleted, or, if it was not, but its type is in the trash, with which it is in the trash too, when the type was deleted */
  deleted_at?: string;
  /** The attribute definition's ID, by which saved games record its values (PRD FR-COMP-03 AC3) */
  id: string;
  /** The definition's key, by which expressions name its values, as trust in elara.trust: an identifier of the expression language (PRD §5.8.1), unique among its type's definitions that are not in the project's trash */
  key: string;
  /** The definition's name, as Trust */
  name: string;
  /** An enum's options, which its values are one of, in their order; another type has none */
  options?: Array<string> | null;
  /** The definition's place among its type's: they are ordered by their order, compared by its bytes, then by their IDs without the prefix, atr_, compared by their bytes too (package orderkey) */
  order: string;
  /** The definition's revision, which every change of it increments, and which a change expects with expected_rev */
  rev: number;
  /** Whether the definition's values are part of the game's state, which expressions read and write as component_key.attribute_key, and which saved games record (PRD FR-COMP-03). A text never is. */
  runtime: boolean;
  /** The definition's type: bool, int, float, string, of at most 4096 characters, text, a string of several lines of at most 100000 characters, or enum, one of its options */
  type: "bool" | "int" | "float" | "string" | "text" | "enum";
  /** When the definition last changed */
  updated_at: string;
}

/** A command of the type attribute.create. */
export interface AttributeCreateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AttributeCreatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "attribute.create";
}

/** The payload of a command of the type attribute.create. */
export interface AttributeCreatePayload {
  /** The ID of the component type that the definition is added to, which is not in the project's trash, and which has fewer than 100 definitions that are not */
  component_type_id: string;
  /** The definition's default, which each component of its type is given: a value of its type: true or false for bool; an integer from -9007199254740991 to 9007199254740991 for int, which every runtime holds exactly (PRD §5.8.9), written as 3, 3.0, or 3e0 alike; a number for float, which is read as the nearest double, and is not beyond a double's range; a string of at most 4096 characters for string, and of at most 100000 for text, without control characters but line feeds and tabs; and one of its options for enum. A value of another kind, as a string for an int, is answered with 422 validation_failed, and so is a number written with more than 327 characters, or with an exponent beyond ±999, as a variable's default is. Without it, the type's zero value: false, 0, 0.0, the empty string, or an enum's first option. */
  default?: boolean | number | string;
  /** The new attribute definition's ID, an atr_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2) */
  id: string;
  /** The definition's key, by which expressions name its values, as trust in elara.trust: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as trust, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other attribute definition of its type has, of those that are not in the project's trash, which is answered with 409 key_taken. Without it, the key is derived from the name, as a component type's is, or is attribute for a name without letters or digits. */
  key?: string;
  /** The definition's name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them */
  name: string;
  /** An enum's options, which its values are one of: 1 to 100 options, each of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, line feeds, line separators, and U+FFFD, the replacement character, which an escape of a lone surrogate is read as, among them, no two alike, compared by their characters, as they are. Another type has none. */
  options?: Array<string> | null;
  /** The definition's place among its type's. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the definitions by its bytes, and those with the same key by their IDs without the prefix, atr_, compared by their bytes too: pick one between the keys of the definitions that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the definition goes after the type's last. */
  order?: string;
  /** Whether the definition's values are part of the game's state, which expressions read and write, and which saved games record (PRD FR-COMP-03). A text may not be. Without it, false. */
  runtime?: boolean;
  /** The definition's type: bool, int, float, string, of at most 4096 characters, text, a string of several lines of at most 100000 characters, or enum, one of its options */
  type: "bool" | "int" | "float" | "string" | "text" | "enum";
}

/** A command of the type attribute.delete. */
export interface AttributeDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AttributeDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "attribute.delete";
}

/** The payload of a command of the type attribute.delete. */
export interface AttributeDeletePayload {
  /** The attribute definition's ID */
  id: string;
}

/** A command of the type attribute.move. */
export interface AttributeMoveCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AttributeMovePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "attribute.move";
}

/** The payload of a command of the type attribute.move. */
export interface AttributeMovePayload {
  /** The attribute definition's ID */
  id: string;
  /** The definition's place among its type's. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the definitions by its bytes, and those with the same key by their IDs without the prefix, atr_, compared by their bytes too: pick one between the keys of the definitions that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the definition goes after the type's last, or stays where it is if it is the last already that is not deleted. */
  order?: string;
}

/** A command of the type attribute.rename. */
export interface AttributeRenameCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AttributeRenamePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "attribute.rename";
}

/** The payload of a command of the type attribute.rename. */
export interface AttributeRenamePayload {
  /** The attribute definition's ID */
  id: string;
  /** The definition's new name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them. Its key stays as it is. */
  name: string;
}

/** A command of the type attribute.restore. */
export interface AttributeRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AttributeRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "attribute.restore";
}

/** The payload of a command of the type attribute.restore. */
export interface AttributeRestorePayload {
  /** The attribute definition's ID */
  id: string;
}

/** A command of the type attribute.retype. */
export interface AttributeRetypeCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AttributeRetypePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "attribute.retype";
}

/** The payload of a command of the type attribute.retype. */
export interface AttributeRetypePayload {
  /** What becomes of the values that the type's components hold, those in the project's trash included (PRD FR-COMP-01 AC2): convert converts each to the new type, as the expression language's to_int, to_float, and to_string do (PRD §5.8.4, §5.8.9), a bool as 0 or 1 and an int or a float that is 0 or 1 as a bool, and a string that is true or false as a bool, and gives the new default to each that does not convert, which GET /api/v1/projects/{project_id}/component-types/{component_type_id}/attributes/{attribute_id}/conversion lists beforehand; reset gives every value the new default. */
  conversion: "convert" | "reset";
  /** The definition's default of its new type: a value of its type: true or false for bool; an integer from -9007199254740991 to 9007199254740991 for int, which every runtime holds exactly (PRD §5.8.9), written as 3, 3.0, or 3e0 alike; a number for float, which is read as the nearest double, and is not beyond a double's range; a string of at most 4096 characters for string, and of at most 100000 for text, without control characters but line feeds and tabs; and one of its options for enum. A value of another kind, as a string for an int, is answered with 422 validation_failed, and so is a number written with more than 327 characters, or with an exponent beyond ±999, as a variable's default is. Without it, the type's zero value: false, 0, 0.0, the empty string, or an enum's first option. */
  default?: boolean | number | string;
  /** The attribute definition's ID */
  id: string;
  /** The options of an enum, which the new type then is: 1 to 100 options, each of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, line feeds, line separators, and U+FFFD, the replacement character, which an escape of a lone surrogate is read as, among them, no two alike, compared by their characters, as they are. Another type has none. */
  options?: Array<string> | null;
  /** The definition's new type, which is not its type already: an enum's options change with attribute.set_options. A runtime definition may not become a text: unset runtime first. */
  type: "bool" | "int" | "float" | "string" | "text" | "enum";
  /** The values of the new type that components of the definition's type are given, by their IDs, in place of what the conversion makes of what they hold. A component of another type is refused, and one that the project no longer has, as one that the purge has deleted, is passed over. */
  values?: Record<string, boolean | number | string>;
}

/** A command of the type attribute.set_default. */
export interface AttributeSetDefaultCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AttributeSetDefaultPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "attribute.set_default";
}

/** The payload of a command of the type attribute.set_default. */
export interface AttributeSetDefaultPayload {
  /** The definition's new default, which a component of its type that is created later is given: a value of its type: true or false for bool; an integer from -9007199254740991 to 9007199254740991 for int, which every runtime holds exactly (PRD §5.8.9), written as 3, 3.0, or 3e0 alike; a number for float, which is read as the nearest double, and is not beyond a double's range; a string of at most 4096 characters for string, and of at most 100000 for text, without control characters but line feeds and tabs; and one of its options for enum. A value of another kind, as a string for an int, is answered with 422 validation_failed, and so is a number written with more than 327 characters, or with an exponent beyond ±999, as a variable's default is. The values that the type's components hold stay as they are. */
  default: boolean | number | string;
  /** The attribute definition's ID */
  id: string;
}

/** A command of the type attribute.set_key. */
export interface AttributeSetKeyCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AttributeSetKeyPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "attribute.set_key";
}

/** The payload of a command of the type attribute.set_key. */
export interface AttributeSetKeyPayload {
  /** The attribute definition's ID */
  id: string;
  /** The definition's new key: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as trust, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other attribute definition of its type has, of those that are not in the project's trash, which is answered with 409 key_taken. The definition keeps its ID, by which saved games record its values (PRD FR-COMP-03 AC3). The change rewrites the source of each expression of the project, in its trash or not, that names the definition's attribute of a component of its type, in the shortest form that names it from the expression's board, <component>.<attribute> unless a variable of the board or a global one has the component's key, which cmp.<component>.<attribute> names past, so that each names what it named, each name keeping the white space and the comments between its parts, and so a qualifier that a comment follows (PRD FR-COMP-01 AC4, FR-VAR-03), as GET /api/v1/projects/{project_id}/component-types/{component_type_id}/attributes/{attribute_id}/rename-preview lists them. It rewrites alike the names of the attributes of a component of the type in the project's trash whose key no other component has, in the trash or not, so that restoring it brings back what names them. A change that would make a source longer than 16384 characters is answered with 422 validation_failed, before anything is written. */
  key: string;
  /** The sources that the undo of a change of the key gives back to the expressions of the owners' fields that it lists, those that the change rewrote, and those that it left as they were but made name what a name of theirs did not, exactly as they were: each to its field's expression where the change of the definition's key from key back to the key that it has would rewrite that source to the expression's as it is, which it then names and does exactly as, so that a source that is the expression's as it is keeps the expression as it is, which may then name nothing where it names something now, but never anything that it does not. Every other expression that names the definition's attributes, as one that names them by the key that it has written since the change, and one that it lists whose source has changed since, is rewritten as key says, as without it, and an owner's field that it lists that has no expression is passed over. Without it, the change rewrites the sources as key says. */
  sources?: Array<Source>;
}

/** A command of the type attribute.set_options. */
export interface AttributeSetOptionsCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AttributeSetOptionsPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "attribute.set_options";
}

/** The payload of a command of the type attribute.set_options. */
export interface AttributeSetOptionsPayload {
  /** The enum's new default, one of its new options. Without it, the default stays as it is, which must then be one of them. */
  default?: boolean | number | string;
  /** The ID of the attribute definition, an enum */
  id: string;
  /** The enum's new options, in their order: 1 to 100 options, each of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, line feeds, line separators, and U+FFFD, the replacement character, which an escape of a lone surrogate is read as, among them, no two alike, compared by their characters, as they are. A value that a component holds that is none of them is given the default, unless values gives it another. */
  options: Array<string> | null;
  /** The values, each one of the new options, that components of the definition's type are given, by their IDs, in place of what they hold: a component that holds a value that is none of the new options, and is not given one here, is given the default. A component of another type is refused, and one that the project no longer has, as one that the purge has deleted, is passed over. */
  values?: Record<string, boolean | number | string>;
}

/** A command of the type attribute.set_runtime. */
export interface AttributeSetRuntimeCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: AttributeSetRuntimePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "attribute.set_runtime";
}

/** The payload of a command of the type attribute.set_runtime. */
export interface AttributeSetRuntimePayload {
  /** The attribute definition's ID */
  id: string;
  /** Whether the definition's values are part of the game's state, which expressions read and write, and which saved games record (PRD FR-COMP-03). A text may not be. */
  runtime: boolean;
}

export interface AuditEntryBody {
  /** What was done, as project.create: one of the actions that the action filter lists, or one that a later release adds, as a client that shows it must expect */
  action: string;
  /** The display name of the account that did it, as the account has it now, unless nobody did, or the account no longer exists */
  actor_name?: string;
  /** The API token that the account did it with, tok_…, if it used one */
  actor_token_id?: string;
  /** The account that did it, usr_…, unless nobody did, as for a job's run */
  actor_user_id?: string;
  /** When the change that it records began, by the database's clock, to the microsecond, as the list's order and the from and to filters read it */
  created_at: string;
  /** The entry's ID, a UUID */
  id: string;
  /** The IP address that it was asked from, if it is known */
  ip?: string;
  /** What else the entry says, by its action, which names people by their IDs alone, never by their names or email addresses (PRD §9.6) */
  metadata: Record<string, unknown>;
  /** The project that the entry is of, prj_…, as the project filter keeps it: its subject, if that is a project, or the project that its metadata names */
  project_id?: string;
  /** The ID of the request that did it, as its X-Request-Id header and the server's log name it */
  request_id?: string;
  /** How it ended: success, failure, for an attempt that did not happen, as a password change with a wrong password, or denied, for a refusal for want of a permission, as an API token's use */
  result: string;
  /** The ID of what it was done to, of its kind, as prj_… */
  subject_id?: string;
  /** The kind of what it was done to, as project or membership, if the entry names it */
  subject_kind?: string;
  /** The User-Agent header of the request that asked for it, if it had one, of at most 512 bytes */
  user_agent?: string;
}

export interface AuthoringExportBody {
  /** How many assets a ready archive holds, if it was counted. */
  asset_count?: number;
  /** Whether the archive holds personal data, as a full export does. */
  contains_personal_data: boolean;
  /** When the export was asked for. */
  created_at: string;
  /** Whether this instance could not import the archive: it is larger than import_max_bytes, or holds more than import_max_assets. */
  exceeds_import_limit: boolean;
  /** When the export and its file are deleted. */
  expires_at: string;
  /** The name that a ready archive is downloaded under. */
  file_name?: string;
  /** When its build ended. */
  finished_at?: string;
  /** The export's ID, a job's. */
  id: string;
  /** The most assets that an archive may hold for this instance to import it. */
  import_max_assets: number;
  /** The largest archive that this instance imports (STORYCREEP_IMPORT_MAX_BYTES). */
  import_max_bytes: number;
  /** Whether the archive holds the project's assets, node cover images among them. */
  include_assets: boolean;
  /** Whether the archive holds the release history, with each release's files. */
  include_releases: boolean;
  /** full holds comments, play states, and annotations, and names the people involved; content holds none of them. */
  profile: "full" | "content";
  /** The project's ID. */
  project_id: string;
  /** The archive's size, once it is ready. */
  size_bytes?: number;
  /** The release that the archive holds as its content. Without it, the draft. */
  snapshot_id?: string;
  /** Where the export is: queued, building, ready, with a file to download, or failed. */
  status: "queued" | "building" | "ready" | "failed";
}

export interface Board {
  /** The board's colour, none or a name of the palette */
  color: "none" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "purple" | "pink" | "gray";
  /** When the board was created */
  created_at: string;
  /** When the board was deleted to the project's trash, if it is there */
  deleted_at?: string;
  /** The board's description, which may be empty */
  description: string;
  /** The ID of the board's entry node, if it has one */
  entry_node_id?: string;
  /** The ID of the folder of boards that the board is in, if it is in one, or none for a board at the top */
  folder_id?: string;
  /** The board's ID */
  id: string;
  /** The board's name */
  name: string;
  /** The board's place among the folders and boards of its folder, or of the top: they are ordered by their order, compared by its bytes, then by their IDs without the prefix, bd_ or fld_, compared by their bytes too (package orderkey) */
  order: string;
  /** The ID of the board's project */
  project_id: string;
  /** The board's revision, which every change of it increments, and which a change expects with expected_rev */
  rev: number;
  /** The board's slug, unique within the project, which names its file in the game project (PRD §6.3). It changes only when it is changed itself, never when the board is renamed (PRD FR-PROJ-02 AC1). */
  slug: string;
  /** When the board last changed */
  updated_at: string;
}

export interface BoardChanges {
  /** The board, as the to side has it, or as the from side has it for a board that the to side does not have. */
  board: BoardRef;
  /** What happened to the board itself: added or removed, with each node, branch output, and connection of it that the other side does not have, but not one that the other side has on another board, a node or a connection of which is moved, and a branch output modified if a field of it differs; or modified, with the changes of its fields. Without it, the board itself did not change, and only what it holds did. */
  change?: "added" | "removed" | "modified";
  /** The changes of what the board holds: its nodes, then their branch outputs, then its connections, each kind sorted by ID, [] for none. A change of a node, a branch output, or a connection is listed on the board that the to side has it on, or, of one that was removed, on the board that the from side had it on. */
  changes: Array<EntityChange>;
  /** The changes of the board's fields, its entryNodeId, name, and slug, sorted by field, of a board that was modified. */
  fields?: Array<FieldChange>;
  /** How many changes of what the board holds were left out to size the diff, 0 for none. */
  omitted: number;
}

/** A command of the type board.create. */
export interface BoardCreateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: BoardCreatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "board.create";
}

/** The payload of a command of the type board.create. */
export interface BoardCreatePayload {
  /** The board's colour, none or a name of the palette. Without it, none. */
  color?: "none" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "purple" | "pink" | "gray";
  /** The board's description, of at most 2000 characters, without white space around it, and without control characters but line feeds and tabs. Without it, the board has none. */
  description?: string;
  /** The ID of the folder of boards that the board goes into, which is not deleted. Without it, the board goes at the top. */
  folder_id?: string;
  /** The new board's ID, a bd_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2) */
  id: string;
  /** The board's name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them */
  name: string;
  /** The board's place among the children of its folder, or of the top. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the children by its bytes, and those with the same key by their IDs without the prefix, bd_ or fld_, compared by their bytes too: pick one between the keys of the children that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the board goes after the last child. */
  order?: string;
  /** The board's slug, which names its file in the game project: groups of lowercase ASCII letters and digits joined by single hyphens, as harbour-intro, of at most 64 characters, that no other board of the project has, in its trash or not, and that is not a name that Windows reserves for a device, such as con or com1. A slug that is not one is answered with 422 slug_invalid, and one that another board has with 409 slug_taken. Without it, the server derives one from the name: its letters and digits in lowercase ASCII, without their accents, each run of other characters a hyphen, or board if that leaves nothing, with -board after a name that Windows reserves for a device, as con-board, and then with -2, -3, and so on, the first that no board of the project has (PRD FR-PROJ-02 AC1, AC4). */
  slug?: string;
}

/** A command of the type board.delete. */
export interface BoardDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: BoardDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "board.delete";
}

/** The payload of a command of the type board.delete. */
export interface BoardDeletePayload {
  /** Whether to delete the board even though jumpers on the project's other boards, which are not in its trash, target its nodes that are not deleted themselves, which its deletion leaves dangling, never dropped, for the validation to report (PRD FR-PROJ-02 AC2). Without it, a board that such jumpers target is not deleted: the command is answered with 409 board_referenced, which lists them, as GET /api/v1/projects/{project_id}/boards/{board_id}/referenced-by does, for a client to warn of before it sends the command again with confirm. */
  confirm?: boolean;
  /** The board's ID */
  id: string;
}

/** A command of the type board.describe. */
export interface BoardDescribeCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: BoardDescribePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "board.describe";
}

/** The payload of a command of the type board.describe. */
export interface BoardDescribePayload {
  /** The board's new description, of at most 2000 characters, which may be empty, without white space around it, and without control characters but line feeds and tabs */
  description: string;
  /** The board's ID */
  id: string;
}

/** A command of the type board.move. */
export interface BoardMoveCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: BoardMovePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "board.move";
}

/** The payload of a command of the type board.move. */
export interface BoardMovePayload {
  /** The ID of the folder of boards that the board goes into, which is not deleted. Without it, the board goes to the top. */
  folder_id?: string;
  /** The board's ID */
  id: string;
  /** The board's place among the children of the folder, or of the top. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the children by its bytes, and those with the same key by their IDs without the prefix, bd_ or fld_, compared by their bytes too: pick one between the keys of the children that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the board goes after the last child, or stays where it is if it is the last child of the folder already that is not deleted. */
  order?: string;
}

export interface BoardRef {
  id: string;
  name: string;
  slug: string;
}

/** A command of the type board.rename. */
export interface BoardRenameCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: BoardRenamePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "board.rename";
}

/** The payload of a command of the type board.rename. */
export interface BoardRenamePayload {
  /** The board's ID */
  id: string;
  /** The board's new name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them. The board keeps its slug (PRD FR-PROJ-02 AC1). */
  name: string;
}

/** A command of the type board.restore. */
export interface BoardRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: BoardRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "board.restore";
}

/** The payload of a command of the type board.restore. */
export interface BoardRestorePayload {
  /** The board's ID */
  id: string;
}

/** A command of the type board.set_color. */
export interface BoardSetColorCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: BoardSetColorPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "board.set_color";
}

/** The payload of a command of the type board.set_color. */
export interface BoardSetColorPayload {
  /** The board's new colour, none or a name of the palette */
  color: "none" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "purple" | "pink" | "gray";
  /** The board's ID */
  id: string;
}

/** A command of the type board.set_entry_node. */
export interface BoardSetEntryNodeCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: BoardSetEntryNodePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "board.set_entry_node";
}

/** The payload of a command of the type board.set_entry_node. */
export interface BoardSetEntryNodePayload {
  /** The board's ID */
  id: string;
  /** The ID of the board's new entry node, a node of the board, in the project's trash or not, or the entry node that the board has, which may no longer exist. Without it, the board has none. */
  node_id?: string;
}

/** A command of the type board.set_slug. */
export interface BoardSetSlugCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: BoardSetSlugPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "board.set_slug";
}

/** The payload of a command of the type board.set_slug. */
export interface BoardSetSlugPayload {
  /** The board's ID */
  id: string;
  /** The board's new slug, which renames its file in the game project: groups of lowercase ASCII letters and digits joined by single hyphens, as harbour-intro, of at most 64 characters, that no other board of the project has, in its trash or not, and that is not a name that Windows reserves for a device, such as con or com1. A slug that is not one is answered with 422 slug_invalid, and one that another board has with 409 slug_taken. */
  slug: string;
}

export interface BoardStatistics {
  /** How many characters its texts have, white space among them, as code points: of what their authors wrote, a mention counting as its component's name and a value reference as its name in braces, as words says, but not the line breaks between paragraphs, list items, and lines, nor the bullets, numbers, and indentation of list items. */
  characters: number;
  /** How many choices it has: the connections that leave an element that is not an ending (PRD §5.8.5). */
  choices: number;
  /** Whether every text that it adds up has been counted by this version of the server. A text that predates the statistics is counted by a job that runs as the server starts and then every hour, and until it has, its words and characters are not among these; a text that an older version counted, which the job counts again once a newer version counts otherwise, is among them as that version counted it. */
  complete: boolean;
  /** How many conditions it has that are written: of the connections that leave its nodes, and of its branches' outputs, but for an output's that is empty, as a new output's is until it is written. A condition of white space alone is written, one that does not compile, as the validation reports it. */
  conditions: number;
  /** The board's ID */
  id: string;
  /** The board's name */
  name: string;
  /** How many nodes it has, of every type */
  nodes: number;
  /** How many words its texts have: an element's text and the labels of the connections that leave a node. A word is a run of characters between white space with at least one letter or number among them, a mention counting as its component's name and a value reference as its name in braces, as PRD FR-TEXT-05 and FR-TEXT-06 define them. A value reference's name is its keys, a variable's, or a component's and its attribute's joined by a dot, without the global. or cmp. that an expression writes where one key shadows another. */
  words: number;
}

export interface BranchOutput {
  /** A conditional output's condition, which picks it, the first of its branch's whose condition holds (PRD §5.8.5). An else has none. */
  condition?: Expression;
  /** When the output was created */
  created_at: string;
  /** When the output went to the project's trash, if it is there: when it was deleted, or, if it was not, but its branch, or its board, is in the trash, with which it is in the trash too, when the first of them went there */
  deleted_at?: string;
  /** The output's ID, which the connections that leave it name as their from_port */
  id: string;
  /** The output's kind, which follows its place among its branch's outputs that are not in the project's trash (PRD FR-EDIT-04): the first conditional output is the branch's if, the others its elseifs, and the else, which has no condition, comes after them */
  kind: "if" | "elseif" | "else";
  /** The ID of the output's branch */
  node_id: string;
  /** A conditional output's place among its branch's conditional outputs, which orders the evaluation of their conditions: a key of base-62 digits, 0-9, A-Z, and a-z, which orders them by its bytes, and those with the same key by their IDs without the prefix, bo_, compared by their bytes too. An else has none. */
  order?: string;
  /** The output's revision, which every change of it increments, of its kind among them, and which a change expects with expected_rev */
  rev: number;
  /** When the output last changed */
  updated_at: string;
}

/** A command of the type branch_output.create. */
export interface BranchOutputCreateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: BranchOutputCreatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "branch_output.create";
}

/** The payload of a command of the type branch_output.create. */
export interface BranchOutputCreatePayload {
  /** A conditional output's condition, the source of a condition (PRD §5.8.5), of at most 16384 characters, which may not compile, and is then kept, marked invalid (PRD FR-EDIT-03 AC4). Without it, the empty source, which does not compile, until the condition is written. An else has none. */
  condition?: string;
  /** Whether the output is the branch's else, which the flow takes when the condition of none of its other outputs holds (PRD FR-EDIT-04), which has neither a condition nor an order, and comes after them. A branch has one else at most, and one only while it has a conditional output, so an else for a branch that has one already, or that has no conditional output, is answered with 422 validation_failed. Without it, the output is a conditional one. */
  else?: boolean;
  /** The new output's ID, a bo_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2) */
  id: string;
  /** The ID of the output's branch, a branch of the project that is not in its trash. Another type of node is answered with 422 validation_failed. */
  node_id: string;
  /** A conditional output's place among its branch's conditional outputs, which orders the evaluation of their conditions. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the outputs by its bytes, and those with the same key by their IDs without the prefix, bo_, compared by their bytes too: pick one between the keys of the outputs that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the output goes after the branch's last conditional output. An else has none. */
  order?: string;
}

/** A command of the type branch_output.delete. */
export interface BranchOutputDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: BranchOutputDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "branch_output.delete";
}

/** The payload of a command of the type branch_output.delete. */
export interface BranchOutputDeletePayload {
  /** Whether to delete the output even though connections that are not in the project's trash leave it, which go to the trash with it, and come back with it (PRD FR-EDIT-04 AC3). Without it, an output that such connections leave is not deleted: the command is answered with 409 branch_output_connected, which lists them, for a client to ask to confirm before it sends the command again with confirm. */
  confirm?: boolean;
  /** The output's ID. A branch's last conditional output that is not in the trash, while the branch has an else, which needs one, is answered with 422 validation_failed: delete the else first. */
  id: string;
}

/** A command of the type branch_output.reorder. */
export interface BranchOutputReorderCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: BranchOutputReorderPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "branch_output.reorder";
}

/** The payload of a command of the type branch_output.reorder. */
export interface BranchOutputReorderPayload {
  /** The output's ID, a conditional output's: an else has no place among its branch's conditional outputs, and is answered with 422 validation_failed. */
  id: string;
  /** The output's place among its branch's conditional outputs, a key as branch_output.create's order is. Without it, the output goes after the branch's last conditional output, or stays where it is if it is the last already that is not in the trash. */
  order?: string;
}

/** A command of the type branch_output.restore. */
export interface BranchOutputRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: BranchOutputRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "branch_output.restore";
}

/** The payload of a command of the type branch_output.restore. */
export interface BranchOutputRestorePayload {
  /** The output's ID */
  id: string;
}

/** A command of the type branch_output.update. */
export interface BranchOutputUpdateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: BranchOutputUpdatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "branch_output.update";
}

/** The payload of a command of the type branch_output.update. */
export interface BranchOutputUpdatePayload {
  /** A conditional output's new condition, the source of a condition (PRD §5.8.5), of at most 16384 characters, which may be empty, and may not compile, and is then kept, marked invalid (PRD FR-EDIT-03 AC4). An else has none, and is answered with 422 validation_failed for one. */
  condition?: string;
  /** The output's ID */
  id: string;
}

export interface CallerUserBody {
  /** The name that other people see */
  display_name: string;
  /** The account's ID */
  id: string;
}

export interface CancelAccountDeletionBody {
  /** The token of the link that cancels the deletion: what follows token= in the fragment of the URL that the link opens */
  token: string;
}

export interface ChangeCounts {
  added: number;
  cosmetic: number;
  modified: number;
  moved: number;
  removed: number;
}

export interface ChangeRoleBody {
  /** The membership's new role. Only an owner grants the role owner, and an admin is answered with 403 owner_required. */
  role: "owner" | "admin" | "editor" | "commenter" | "viewer" | "guest";
}

export interface Clipboard {
  /** The ID of the board that the nodes were copied from, whose variables are those of the board scope that the clipboard declares, and at which its expressions' names were read */
  board_id: string;
  /** The components that the nodes' and the connections' texts and expressions name, and the elements' speakers, each once, as they were where they were copied, by which a paste resolves them */
  components: Array<ClipboardComponent>;
  /** The connections between the nodes, those that leave one of them and enter one of them, at most 10000, in the order of the ports that they leave, by their nodes and then their outputs, out first, and of each port's choices (PRD FR-EDIT-03 AC1), which a paste keeps */
  connections: Array<ClipboardConnection>;
  /** What the JSON is, a Storycreep clipboard: always storycreep.clipboard */
  format: "storycreep.clipboard";
  /** The nodes, at most 1000, each once, in the order of their IDs */
  nodes: Array<ClipboardNode>;
  /** The ID of the project that the nodes were copied from */
  project_id: string;
  /** The variables that the nodes' and the connections' texts and expressions name, each once, as they were where they were copied, by which a paste resolves them */
  variables: Array<ClipboardVariable>;
  /** The version of the clipboard's format, which a change of what a clipboard holds increments. A server reads the versions up to the one that it writes, 1, and answers a newer one with 422 validation_failed at it, with what else of it the schema of the version that it writes refuses, as a field that a newer version adds. */
  version: number;
}

export interface ClipboardAttribute {
  /** The attribute definition's default, a value of its type, as attribute.create takes it. Without it, the type's zero value. */
  default?: boolean | number | string;
  /** The attribute definition's ID where it was copied */
  id: string;
  /** The attribute definition's key, an identifier of the expression language (PRD §5.8.1) */
  key: string;
  /** The attribute definition's name */
  name: string;
  /** An enum's options */
  options?: Array<string> | null;
  /** Whether the attribute is runtime, which expressions read and write (PRD FR-COMP-03) */
  runtime?: boolean;
  /** The attribute's type (PRD FR-COMP-01) */
  type: "bool" | "int" | "float" | "string" | "text" | "enum";
}

export interface ClipboardComponent {
  /** The attribute definitions of the component's type that the content names of the component, each once */
  attributes: Array<ClipboardAttribute>;
  /** The component's ID where it was copied */
  id: string;
  /** The component's key, an identifier of the expression language (PRD §5.8.1) */
  key: string;
  /** The component's name */
  name: string;
  /** The component's type */
  type: ClipboardComponentType;
}

export interface ClipboardComponentType {
  /** The component type's ID where it was copied */
  id: string;
  /** The component type's key, by which a paste finds the type of the key, in which a component in the component's place may be created */
  key: string;
  /** The component type's name */
  name: string;
}

export interface ClipboardConnection {
  /** The connection's condition's source, if it has one */
  condition?: string;
  /** The ID of the node of the clipboard that the connection leaves, an element or a branch */
  from_node_id: string;
  /** The port that the connection leaves: out, an element's, or the ID of an output of the branch that it leaves, which a branch's connection has. Without it, out. */
  from_port?: string;
  /** The connection's ID where it was copied, which the paste's ids give a new one */
  id: string;
  /** The connection's label, a rich-text document (PRD FR-TEXT-01), as a node's text is. Without it, an empty paragraph. */
  label?: RichTextDoc;
  /** The connection's on-traverse script's source, if it has one */
  on_traverse?: string;
  /** The ID of the node of the clipboard that the connection enters */
  to_node_id: string;
}

export interface ClipboardCopyInputBody {
  /** The IDs of the nodes to copy, at most 1000, each once, of one board of the project, none of them in its trash, itself or with its board */
  node_ids: Array<string>;
}

export interface ClipboardNode {
  /** The node's colour. Without it, none. */
  color?: "none" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "purple" | "pink" | "gray";
  /** The ID of an element's cover image, an asset of the project that it was copied from, which a paste into another project leaves out, if it has one. Another type has none. */
  cover_asset_id?: string;
  /** The node's ID where it was copied, by which the clipboard's connections, jumpers' targets, and node references name it, and the paste's ids give it a new one */
  id: string;
  /** Whether the flow ends at the element. Another type may not. */
  is_ending?: boolean;
  /** An element's kind. Another type has none. */
  kind?: "dialogue" | "narration";
  /** An element's or a branch's on-enter script's source, if it has one. A jumper has none. */
  on_enter?: string;
  /** An element's or a branch's on-exit script's source, if it has one. A jumper has none. */
  on_exit?: string;
  /** A branch's outputs, at most 1000, in their order: its conditional outputs, the first its if, and its else after them, if it has one (PRD FR-EDIT-04). Another type has none. */
  outputs?: Array<ClipboardOutput> | null;
  /** Where the node was on its board's canvas, which a paste moves by its offset, so that the pasted nodes keep their places relative to each other (PRD FR-EDIT-07 AC2) */
  position: NodePosition;
  /** The node's width and height, if it has a size of its own */
  size?: NodeSize;
  /** The ID of an element's speaker, if it has one: a component that the clipboard declares, or one that it does not, as one in the trash of the project that it was copied from, which a paste keeps where the project that it pastes into has it, in its trash or not. Another type has none. */
  speaker_component_id?: string;
  /** The node's tags, as node.create takes them */
  tags?: Array<string> | null;
  /** A jumper's target, if it has one: a node of the clipboard, or another of the project that it was copied from. Another type has none. */
  target?: NodeTarget;
  /** An element's text, a rich-text document (PRD FR-TEXT-01), whose value references and mentions name variables and components that the clipboard declares, or else name what a paste keeps as it is. Another type has none. */
  text?: RichTextDoc;
  /** The node's title, if it has one, as node.create takes it */
  title?: string;
  /** The node's type: an element, a branch, or a jumper (PRD §5.8.5) */
  type: "element" | "branch" | "jumper";
}

export interface ClipboardOutput {
  /** A conditional output's condition's source. An else has none. */
  condition?: string;
  /** Whether the output is the branch's else, which comes after its conditional outputs, and has no condition */
  else?: boolean;
  /** The output's ID where it was copied, by which the connections that leave it name it as their from_port, and the paste's ids give it a new one */
  id: string;
}

/** A command of the type clipboard.paste. */
export interface ClipboardPasteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ClipboardPastePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "clipboard.paste";
}

/** The payload of a command of the type clipboard.paste. */
export interface ClipboardPastePayload {
  /** The ID of the board that the clipboard is pasted onto, which is not in the project's trash */
  board_id: string;
  /** The clipboard (PRD FR-EDIT-07 AC3), as POST /api/v1/projects/{project_id}/clipboard/copy answers with it, of this project or of another of the workspace's, which a server answers with 422 validation_failed where it is not one that it reads */
  clipboard: Clipboard;
  /** The new ID of each node, output, and connection of the clipboard, by its ID in the clipboard: an ID of the same kind, of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2), as nd_, bo_, and cn_ IDs that a node.create, a branch_output.create, and a connection.create would take, each once */
  ids: Record<string, string>;
  /** What is added to each pasted node's position, as the clipboard holds it, so that the nodes keep their places relative to each other (PRD FR-EDIT-07 AC2): {"x": 0, "y": 0} pastes them where they were copied from. A node whose position is then beyond the bounds of a position is answered with 422 validation_failed at its position. */
  offset: NodePosition;
}

export interface ClipboardReport {
  /** The cover images of the clipboard's elements that are not the board's project's assets, as those of another project are not, each once: the elements are pasted without them */
  assets: Array<string>;
  /** The attribute definitions that the clipboard declares of a component, which the project's component type that a paste resolves it by does not have, neither the same definition nor one of its key: the type of the component that it resolves to, or the one that components lists for a component that resolves to none. Each is listed with that type, once for the type and its key, the first that the clipboard declares, as the components of a type share its definitions, which an attribute.create of the type, with an ID of its own, takes. */
  attributes: Array<MissingAttribute>;
  /** The components that the clipboard declares that resolve to none in the board's project: neither the same component nor one of its key, of those that are not in the project's trash, each with the project's component type that a component.create in its place may take: the same type as its own, or else the one of its type's key, if the project has one. One without a type is created with a component_type.create of its type, as the clipboard declares it, once for each type, and with an attribute.create of that type of each attribute definition that the clipboard declares of it, once for each key. */
  components: Array<MissingComponent>;
  /** The nodes outside the clipboard that its jumpers target or its expressions name by node references, each once, that the board's project does not have, in its trash or not, or not on the board that a target names: a jumper whose target this lists is pasted without one, and a node reference names nothing */
  nodes: Array<string>;
  /** The speakers of the clipboard's elements that it does not declare, as it declares no component that was in the trash where it was copied, that the board's project does not have, in its trash or not, each once: the elements are pasted without them. A speaker that the clipboard declares that resolves to none, which components lists, is pasted as it is where the project has it, in its trash or not, and else left out too. */
  speakers: Array<string>;
  /** The variables that the clipboard declares that resolve to none at the board: neither the same variable, global or of the board, nor one of its key and scope, a global one or one of the board. Each is as the clipboard declares it, which a variable.create of the board's project, of the board for a board's variable, takes, with an ID of its own, and is listed once for its key and scope, the first that the clipboard declares, as the clipboard may declare variables of one key of several boards, which a text names, which each resolve to the one of that key of the board that it is pasted onto. */
  variables: Array<ClipboardVariable>;
}

export interface ClipboardResolveInputBody {
  /** The ID of the board that the clipboard would be pasted onto, a board of the project that is not in its trash */
  board_id: string;
  /** The clipboard (PRD FR-EDIT-07 AC3), as POST /api/v1/projects/{project_id}/clipboard/copy answers with it, of this project or of another of the workspace's */
  clipboard: Clipboard;
}

export interface ClipboardVariable {
  /** The ID of the board whose variable it is, a board's: the clipboard's own, whose expressions read it, or another, whose variable a text names. A global variable has none. */
  board_id?: string;
  /** The variable's default, a value of its type, as variable.create takes it. Without it, the type's zero value. */
  default?: boolean | number | string;
  /** The variable's description, if it has one */
  description?: string;
  /** The variable's ID where it was copied */
  id: string;
  /** The variable's key, an identifier of the expression language (PRD §5.8.1) */
  key: string;
  /** Whether a board's variable is reset to its default each time the flow enters its board */
  reset_on_enter?: boolean;
  /** Whether the variable is global or of a board (PRD FR-VAR-02) */
  scope: "global" | "board";
  /** The variable's type */
  type: "bool" | "int" | "float" | "string";
}

/** A batch of commands, which applies whole, in one transaction, or not at all. */
export interface CommandBatchBody {
  /** The batch's commands, in the order to apply them: at least one, and at most 1000. Every command_id of the batch is its own. */
  commands: Array<CommandBody>;
  /** Whether the client kept the batch in its device's queue while it could not reach the server, and sends it now that it can (PRD FR-OFF-04), which the server counts the result of among the batches of offline replay in its metrics, storycreep_offline_replay_batches_total, the conflicts of offline replay among them (NFR-OBS-02). It changes nothing else of how the batch applies, or of its answer. False if left out. */
  offline_replay?: boolean;
}

/** A list of batches, each of which applies whole, in its own transaction, or not at all, in the order of the list, whatever the batches before it did. */
export interface CommandBatchesBody {
  /** The batches, at least one, and at most 100. */
  batches: Array<CommandBatchBody>;
}

/** A command of the batch: its ID, its type, its payload, as the type's schema says, and the revisions that it expects (PRD FR-API-03). */
export type CommandBody = AnnotationCreateCommand | AnnotationDeleteCommand | AnnotationMoveCommand | AnnotationRestoreCommand | AnnotationUpdateCommand | AttributeCreateCommand | AttributeDeleteCommand | AttributeMoveCommand | AttributeRenameCommand | AttributeRestoreCommand | AttributeRetypeCommand | AttributeSetDefaultCommand | AttributeSetKeyCommand | AttributeSetOptionsCommand | AttributeSetRuntimeCommand | BoardCreateCommand | BoardDeleteCommand | BoardDescribeCommand | BoardMoveCommand | BoardRenameCommand | BoardRestoreCommand | BoardSetColorCommand | BoardSetEntryNodeCommand | BoardSetSlugCommand | BranchOutputCreateCommand | BranchOutputDeleteCommand | BranchOutputReorderCommand | BranchOutputRestoreCommand | BranchOutputUpdateCommand | ClipboardPasteCommand | CommentCreateCommand | CommentDeleteCommand | CommentEditCommand | CommentResolveCommand | CommentRestoreCommand | CommentUnresolveCommand | ComponentCreateCommand | ComponentDeleteCommand | ComponentDescribeCommand | ComponentMoveCommand | ComponentRenameCommand | ComponentRestoreCommand | ComponentSetAttributeCommand | ComponentSetImageCommand | ComponentSetKeyCommand | ComponentTypeCreateCommand | ComponentTypeDeleteCommand | ComponentTypeRenameCommand | ComponentTypeRestoreCommand | ComponentTypeSetIconCommand | ComponentTypeSetKeyCommand | ConnectionCreateCommand | ConnectionDeleteCommand | ConnectionReconnectCommand | ConnectionReorderCommand | ConnectionRestoreCommand | ConnectionUpdateCommand | DraftRestoreCommand | DraftRevertCommand | FolderCreateCommand | FolderDeleteCommand | FolderMoveCommand | FolderRenameCommand | FolderRestoreCommand | NodeCreateCommand | NodeDeleteCommand | NodeDeleteManyCommand | NodeDuplicateCommand | NodeMoveCommand | NodeRestoreCommand | NodeRestoreManyCommand | NodeUpdateCommand | PlayStateCreateCommand | PlayStateDeleteCommand | PlayStateRenameCommand | PlayStateRestoreCommand | PlayStateSetStateCommand | ProjectAddFunctionCommand | ProjectArchiveCommand | ProjectChangeFunctionCommand | ProjectDeleteCommand | ProjectDeleteFunctionCommand | ProjectDescribeCommand | ProjectRenameCommand | ProjectRestoreCommand | ProjectSetSlugCommand | ProjectUnarchiveCommand | ProjectUpdateSettingsCommand | QuestCreateCommand | QuestDeleteCommand | QuestDescribeCommand | QuestMoveCommand | QuestRenameCommand | QuestRestoreCommand | QuestSetCompletesItselfCommand | QuestSetKeyCommand | QuestTaskCreateCommand | QuestTaskDeleteCommand | QuestTaskMoveCommand | QuestTaskRenameCommand | QuestTaskRestoreCommand | QuestTaskSetKeyCommand | QuestTaskSetOptionalCommand | ValidationMuteCommand | ValidationUnmuteCommand | VariableCreateCommand | VariableDeleteCommand | VariableDescribeCommand | VariableMoveCommand | VariableRenameCommand | VariableRestoreCommand | VariableRetypeCommand | VariableSetDefaultCommand | VariableSetResetOnEnterCommand | VariableSetScopeCommand;

export interface CommandOutcomeBody {
  /** Why the batch was rejected: the error that a request of the batch alone would be answered with, as the error envelope holds it */
  error?: ErrorBody;
  /** What the batch could not reconnect of what refers to the entities that it restored, as for a request of one batch; not for a batch that was rejected */
  not_reconnected?: Array<UnreconnectedBody>;
  /** The entities that the batch changed, as for a request of one batch; not for a batch that was rejected */
  revisions?: Array<EntityRevisionBody>;
  /** The project's sequence number after the batch, as for a request of one batch; not for a batch that was rejected */
  seq?: number;
  /** applied or already_applied, as for a request of one batch, or rejected for a batch that was refused, and applied nothing */
  status: "applied" | "already_applied" | "rejected";
  /** The batch's undo, as for a request of one batch, null for a batch that cannot be undone, that was already applied, or whose operation compaction has dropped; not for a batch that was rejected */
  undo?: Array<UndoCommandBody> | null;
}

export interface CommandResultBody {
  /** What refers to the entities that the batch restored from the project's trash that the batch could not reconnect, once all of its commands applied, each once, with what it waits for: the connections of a restored node, or of a node of a restored board, whose node at the other end is in the trash still, deleted on its own, which come back once that node is restored too (PRD FR-PROJ-06 AC1). Empty for a batch that restored nothing that left any, and for a batch already applied. */
  not_reconnected: Array<UnreconnectedBody>;
  /** The entities that the batch changed, each with its revision after the batch, in the order of their first change. Those of a batch already applied are the entities that the batches that applied its commands changed, each with its current revision, without those that no longer exist. */
  revisions: Array<EntityRevisionBody> | null;
  /** The project's sequence number after the batch: the seq of its operation in the project's operation log. That of a batch already applied is the latest seq of the batches that applied its commands. */
  seq: number;
  /** applied for a batch that applied, or that was sent before, while its idempotency record is kept, for at least 24 hours, which is answered as it was then; already_applied for a batch whose commands were all applied before, once that record is pruned, or by batches grouped otherwise */
  status: "applied" | "already_applied";
  /** The batch's undo (PRD FR-EDIT-08): the commands that undo its commands, from its last command's to its first's, each with the revisions that it expects. A command of the batch that changed nothing, as a board's rename to the name that it has, has nothing to undo, and no command here, which would expect no revision, and so write back what the command found over what another user changed since. A client undoes the batch by sending them back as a batch, each with a command_id of its own, which is refused with 409 revision_conflict, and applies nothing, if an entity that the batch changed has changed since, so that an undo never overwrites newer work on what the batch changed. It may still change what the batch did not, as its commands would at any time: the undo of a creation, a deletion, takes to the trash with what it deletes what has been put in it since, as the nodes that another user added to a board that the batch created; the undo of a deletion, a restore, brings back the folders that what it restores is in, and a component's type, which may have gone to the trash since; and the undo of attribute.set_options or attribute.retype gives the default to a value that a component was given since, of an option or a type that the undo takes away. The undo's own undo sets each of them back. The answer to that batch holds the undo that redoes the batch. A client's own undo leaves an entity that it brings back at a new revision, so the client moves what the rest of its undo and redo stacks expect of the entity, from the revision that it had before the batch that the undo undid, to that one: the revision that the client's store holds once it has every operation of the project before that batch's seq, so that another user's change that came between, which the store had not yet heard of when the answer came, is not taken for the batch's. An undo that is refused for its own undo, which would not fit in a request, with 422 validation_failed whose details.reason is undo_too_large, is sent in smaller batches, split wherever the client chooses, in its order, each once the one before it has applied, with what it expects of an entity that those before it brought back moved from the revision that the batch left, which the undo expects, to the one that the answer of the last of them that changed the entity gives in its revisions, and not from the revision that the entity had before the batch, which the undo does not expect, as the stacks move: each is refused, applying nothing, if what it writes back has changed since, though those before it stay applied. null for a batch that cannot be undone, for a batch already applied, and for one answered again once compaction has dropped its operation from the log, and empty for a batch whose commands have nothing to undo, as one that changed nothing. */
  undo: Array<UndoCommandBody> | null;
}

export interface CommandResultsBody {
  /** A result for each batch of the request, in the order of the batches */
  results: Array<CommandOutcomeBody> | null;
}

export interface CommentAuthor {
  /** The user's display name */
  display_name: string;
  /** The user's ID */
  id: string;
}

export interface CommentBody {
  /** The comment's author, the one user who may edit it or delete it. A deleted comment has none, and nor does one whose author's account is deleted, which nobody may change, nor the feedback of a playtest, which has playtest instead. */
  author?: CommentAuthor;
  /** The ID of the target's board: a node's, a connection's, or a board variable's, or the board itself. A global variable has none. */
  board_id?: string;
  /** The name of the target's board, which a comment has exactly when it has board_id */
  board_name?: string;
  /** The comment's body, a rich-text document (PRD FR-TEXT-01) of paragraphs, lists, line breaks, mentions of members (memberMention), and text that may be bold, italic, struck through, code, or a link, without value references or mentions of components. A deleted comment has none. */
  body?: RichTextDoc;
  /** When the comment was posted */
  created_at: string;
  /** Whether the comment is deleted, which a list shows of the first comment of a thread whose replies are not all deleted, without its body and its author, as long as one of them is not */
  deleted: boolean;
  /** When the comment went to the project's trash, if it is there, which only an answer of revision_conflict shows */
  deleted_at?: string;
  /** When the comment's body last changed after it was posted, if it ever did: its author's edit, or the undo of one */
  edited_at?: string;
  /** The comment's ID */
  id: string;
  /** The members that the comment's body mentions, each once, in the order of their first mentions, with their display names as they are now, by which a client shows each mention as @ and the name (PRD FR-COMMENT-02). A comment whose body mentions nobody, and a deleted comment, have none. */
  mentions?: Array<CommentMention> | null;
  /** The ID of the node that a client opens the target by: a node's own, or the node that a connection leaves. A board and a variable have none. */
  node_id?: string;
  /** The title of the target's node, which may be empty, and which a comment has exactly when it has node_id */
  node_title?: string;
  /** The ID of the first comment of the thread that a reply replies to. A thread's first comment has none. */
  parent_id?: string;
  /** The playtest that the comment is the feedback of, which a tester left through a playtest link, without an account (PRD FR-PLAY-07): the first comment of a thread, which nobody edits, and which a user who may create and revoke the project's playtest links deletes. Any other comment, and a deleted one, has none. */
  playtest?: CommentPlaytest;
  /** The ID of the comment's project */
  project_id: string;
  /** Whether the thread is resolved, which its first comment alone holds. A reply has none. */
  resolved?: boolean;
  /** When the thread was resolved, if it is, which its first comment alone holds */
  resolved_at?: string;
  /** Who resolved the thread, if it is resolved, which its first comment alone holds, unless their account is deleted */
  resolved_by?: CommentAuthor;
  /** The comment's revision, which every change of it increments, its thread's resolution included, and which a change expects with expected_rev */
  rev: number;
  /** The ID of the thread's target */
  target_id: string;
  /** The kind of the thread's target, which every comment of the thread names: a node, a connection, a board, or a variable */
  target_type: "node" | "connection" | "board" | "variable";
  /** The ID of the comment's thread, its first comment's: the comment's own for a first comment, and its parent_id for a reply */
  thread_id: string;
  /** When the comment's body last changed, as it was posted or edited */
  updated_at: string;
}

export interface CommentCount {
  /** How many of the target's threads are open */
  open: number;
  /** How many of the target's threads are resolved */
  resolved: number;
  /** The target's ID */
  target_id: string;
  /** The kind of the target: a node, a connection, a board, or a variable */
  target_type: "node" | "connection" | "board" | "variable";
}

/** A command of the type comment.create. */
export interface CommentCreateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: CommentCreatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "comment.create";
}

/** The payload of a command of the type comment.create. */
export interface CommentCreatePayload {
  /** The comment's body, a rich-text document (PRD FR-TEXT-01) of paragraphs, lists, line breaks, mentions of members of the project (memberMention), and text that may be bold, italic, struck through, code, or a link, of at least one character that is not blank, as white space and U+200B ZERO WIDTH SPACE are, or a mention, and of at most 10,000 characters of text, those of its texts, without the line feeds, the bullets, and the numbers of its paragraphs and lists, mentioning at most 50 members. One that is not, or that holds a value reference or a mention of a component, is answered with 422 validation_failed, a value reference, a mention of a component, or the mention of a 51st member at its location in the document's canonical form, as payload.body.content[0].content[1]. Each member that it mentions is notified of it (PRD FR-COMMENT-02): a mention of a user who cannot read the project, who is not a member of its workspace, a guest without a grant of the project, or whose account is not active, is answered with 422 mention_no_access at the mention's location, which does not name the user. */
  body: RichTextDoc;
  /** The new comment's ID, a cmt_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2) */
  id: string;
  /** The ID of the first comment of the thread that the comment replies to. A thread is one level deep, so a reply to a reply is answered with 422 validation_failed, as one to a comment that the project does not have, or of a thread that is not shown: whose comments are all deleted, or whose target is in the project's trash. The first comment of a thread has none. */
  parent_id?: string;
  /** The ID of the entity that the thread that the comment starts is on, a node, a connection, a board, or a variable of the project, as its prefix says: nd_, cn_, bd_, or var_. A reply has none, and a comment that has neither target nor parent_id, or both, is answered with 422 validation_failed, as one whose target the project does not have, or is in its trash, or is there with what is, as a node of a board in the trash. */
  target?: string;
}

/** A command of the type comment.delete. */
export interface CommentDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: CommentDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "comment.delete";
}

/** The payload of a command of the type comment.delete. */
export interface CommentDeletePayload {
  /** The comment's ID: one of the user's own, or, for a user who may create and revoke the project's playtest links (PRD §5.6), the feedback of a playtest, which has no author (FR-PLAY-07). Another user's comment, one whose author's account is deleted, or, for any other user, the feedback of a playtest is answered with 403 author_required. */
  id: string;
}

/** A command of the type comment.edit. */
export interface CommentEditCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: CommentEditPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "comment.edit";
}

/** The payload of a command of the type comment.edit. */
export interface CommentEditPayload {
  /** The comment's new body, a rich-text document (PRD FR-TEXT-01) as a new comment's is. A mention of a member that the comment's body does not mention yet is held to whether the member may be mentioned, as a new comment's, and notifies the member, once: one that the comment mentions already is not, so that the comment of a member who has since lost the project's access keeps the mention. A mention that an edit takes out leaves its notification as it was. */
  body: RichTextDoc;
  /** The comment's ID: one of the user's own, which is not deleted, and of a thread whose target is not in the project's trash. Another user's comment, one whose author's account is deleted, or the feedback of a playtest, which has no author, is answered with 403 author_required. */
  id: string;
}

export interface CommentMention {
  /** The user's display name as it is now. A user whose account is deleted has none. */
  display_name?: string;
  /** The user's ID, as the mention's attrs.id spells it canonically */
  id: string;
}

export interface CommentPlaytest {
  /** The name of the playtest link that the feedback came through */
  link: string;
  /** The name that the tester gave, if they gave one, which nothing vouches for */
  tester_name?: string;
  /** The version of the snapshot that the tester played */
  version: string;
}

/** A command of the type comment.resolve. */
export interface CommentResolveCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: CommentResolvePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "comment.resolve";
}

/** The payload of a command of the type comment.resolve. */
export interface CommentResolvePayload {
  /** The ID of the thread's first comment, of a thread that is shown, one of whose comments is not deleted, and whose target is not in the project's trash. A reply, whose thread its first comment names, is answered with 422 validation_failed. */
  id: string;
}

/** A command of the type comment.restore. */
export interface CommentRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: CommentRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "comment.restore";
}

/** The payload of a command of the type comment.restore. */
export interface CommentRestorePayload {
  /** The comment's ID: one of the user's own, or, for a user who may create and revoke the project's playtest links (PRD §5.6), the feedback of a playtest, which has no author (FR-PLAY-07). Another user's comment, one whose author's account is deleted, or, for any other user, the feedback of a playtest is answered with 403 author_required. */
  id: string;
}

/** A command of the type comment.unresolve. */
export interface CommentUnresolveCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: CommentUnresolvePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "comment.unresolve";
}

/** The payload of a command of the type comment.unresolve. */
export interface CommentUnresolvePayload {
  /** The ID of the thread's first comment, of a thread that is shown, one of whose comments is not deleted, and whose target is not in the project's trash. A reply, whose thread its first comment names, is answered with 422 validation_failed. */
  id: string;
}

export interface CompileError {
  /** The error's stable code, as the expression corpus's README lists them (schema/expr-corpus/README.md) */
  code: string;
  /** The offset of the character after the last that the error covers, counted in code points from 0: start itself for an error that covers none, as the end of a source that ends too early */
  end: number;
  /** The types that a type_mismatch's operand's place takes */
  expected?: Array<string> | null;
  /** The offset of the first character that the error covers, counted in code points from 0 */
  start: number;
  /** What an unknown name or function might be, nearest first, if anything near is */
  suggestions?: Array<string> | null;
  /** A type_mismatch's operand's type: bool, int, float, string, or node */
  type?: string;
}

export interface CompleteSetupBody {
  /** The first owner's account, which is an instance admin */
  owner: SetupOwnerBody;
  /** The setup code, which the server writes to its log while setup is pending, as 7K2M-Q9XD-4RTB-H8VW. Case, hyphens, and spaces do not matter, and O is read as 0, and I and L as 1. */
  setup_code: string;
  /** Who can register an account once setup has completed: closed (no one), invite (people holding an invitation), or open (anyone). Without it, closed. STORYCREEP_SIGNUP overrides it for as long as it is set, as GET /api/v1/setup says. */
  signup_policy?: "closed" | "invite" | "open";
  /** The SMTP server that the instance sends its email through: the links that verify an email address and reset a password, invitations, and the mentions of its users in comments. Without it, the instance sends no email, and an instance admin gives out the links as text. STORYCREEP_SMTP_URL overrides it for as long as it is set, as GET /api/v1/setup says. Setup does not connect to it. */
  smtp?: SetupSMTPBody;
  /** The bucket of an S3-compatible object storage that stores the files of the assets, the images that users upload. Without it, the server stores them in its asset directory, /var/lib/storycreep/assets. STORYCREEP_ASSET_STORAGE overrides it for as long as it is set, as GET /api/v1/setup says. Setup does not connect to it. */
  storage?: SetupStorageBody;
  /** The first workspace, which the owner owns, and which is the owner's personal workspace. Its default locale is STORYCREEP_DEFAULT_LOCALE. */
  workspace: SetupWorkspaceBody;
}

export interface CompletedSetupBody {
  /** The ID of the owner's account, which signs in with POST /api/v1/auth/login */
  owner_id: string;
  /** The first workspace */
  workspace: WorkspaceFields;
}

export interface Component {
  /** The values that the component holds of its type's attribute definitions that are not in the project's trash, by the definitions' IDs: each a value of its definition's type, as the definition's default is written */
  attributes: Record<string, boolean | number | string>;
  /** The ID of the component's type, which is fixed once it is created */
  component_type_id: string;
  /** When the component was created */
  created_at: string;
  /** When the component went to the project's trash, if it is there */
  deleted_at?: string;
  /** The component's description, a rich-text document (PRD FR-TEXT-01) */
  description: RichTextDoc;
  /** The ID of the folder of components that the component is in, if it is in one, or none for a component at the top */
  folder_id?: string;
  /** The component's ID */
  id: string;
  /** The ID of the component's image, an asset of the project, or none */
  image_asset_id?: string;
  /** The component's key, by which expressions name it, as elara in elara.trust: an identifier of the expression language (PRD §5.8.1), unique among the project's components that are not in its trash. A change of the component's name leaves it as it is (PRD FR-COMP-02 AC2). */
  key: string;
  /** The component's name, as Elara */
  name: string;
  /** The component's place among the folders and components of its folder, or of the top: they are ordered by their order, compared by its bytes, then by their IDs without the prefix, cmp_ or fld_, compared by their bytes too (package orderkey) */
  order: string;
  /** The ID of the component's project */
  project_id: string;
  /** The component's revision, which every change of it increments, a change of one of its values or of the attribute definitions whose values it holds among them, and which a change expects with expected_rev */
  rev: number;
  /** When the component last changed */
  updated_at: string;
}

/** A command of the type component.create. */
export interface ComponentCreateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentCreatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component.create";
}

/** The payload of a command of the type component.create. */
export interface ComponentCreatePayload {
  /** The values that the component holds of its type's attribute definitions that are not in the project's trash, by the definitions' IDs, each a value of its type: true or false for bool; an integer from -9007199254740991 to 9007199254740991 for int, which every runtime holds exactly (PRD §5.8.9), written as 3, 3.0, or 3e0 alike; a number for float, which is read as the nearest double, and is not beyond a double's range; a string of at most 4096 characters for string, and of at most 100000 for text, without control characters but line feeds and tabs; and one of its options for enum. A value of another kind, as a string for an int, is answered with 422 validation_failed, and so is a number written with more than 327 characters, or with an exponent beyond ±999, as a variable's default is. A definition that this leaves out gives the component its default. */
  attributes?: Record<string, boolean | number | string>;
  /** The ID of the component's type, which is not in the project's trash, and which is fixed once the component is created */
  component_type_id: string;
  /** The component's description, a rich-text document (PRD FR-TEXT-01). Without it, an empty paragraph. */
  description?: RichTextDoc;
  /** The ID of the folder of components that the component goes into, which is not deleted. Without it, the component goes at the top. */
  folder_id?: string;
  /** The new component's ID, a cmp_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2) */
  id: string;
  /** The ID of the component's image, an asset of the project. Without it, none. */
  image_asset_id?: string;
  /** The component's key, by which expressions name it, as elara in elara.trust: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as elara, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other component of the project has, of those that are not in its trash, which is answered with 409 key_taken. Without it, the key is derived from the name (PRD FR-COMP-02): its letters and digits in lowercase ASCII, without their accents, each run of other characters an underscore, with an underscore before it if it starts with a digit, or component for a name without them, and with _2, _3, and so on after it if another component of the project that is not in its trash has it, or it is a reserved word. */
  key?: string;
  /** The component's name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them */
  name: string;
  /** The component's place among the children of its folder, or of the top. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the children by its bytes, and those with the same key by their IDs without the prefix, cmp_ or fld_, compared by their bytes too: pick one between the keys of the children that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the component goes after the last child. */
  order?: string;
}

/** A command of the type component.delete. */
export interface ComponentDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component.delete";
}

/** The payload of a command of the type component.delete. */
export interface ComponentDeletePayload {
  /** Whether to delete the component even though sites of the project that are not in its trash use it, as its usage lists list them, but for its own description, which goes to the trash with it: the nodes whose speaker it is, which keep it as their speaker, in the trash, the texts that mention it or whose value references show its attributes, which then show nothing, and the expressions that read or write its attributes, which then name what no longer resolves, and are invalid, each a validation error (PRD FR-COMP-04, FR-VAR-04 AC2). Only a role that may publish the project's snapshots may force a deletion, which a role that may not is answered with 403 insufficient_role for; an API token needs project:write for it, as for any deletion, and not snapshot:write. Without it, a component that sites use is not deleted: the command is answered with 409 component_in_use, which counts and lists them, as the project stands once the batch's commands before it have applied (PRD FR-COMP-04 AC1, FR-EDIT-06 AC2). */
  force?: boolean;
  /** The component's ID */
  id: string;
}

/** A command of the type component.describe. */
export interface ComponentDescribeCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentDescribePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component.describe";
}

/** The payload of a command of the type component.describe. */
export interface ComponentDescribePayload {
  /** The component's new description, a rich-text document (PRD FR-TEXT-01), which may be an empty paragraph */
  description: RichTextDoc;
  /** The component's ID */
  id: string;
}

/** A command of the type component.move. */
export interface ComponentMoveCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentMovePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component.move";
}

/** The payload of a command of the type component.move. */
export interface ComponentMovePayload {
  /** The ID of the folder of components that the component goes into, which is not deleted. Without it, the component goes to the top. */
  folder_id?: string;
  /** The component's ID */
  id: string;
  /** The component's place among the children of its folder, or of the top. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the children by its bytes, and those with the same key by their IDs without the prefix, cmp_ or fld_, compared by their bytes too: pick one between the keys of the children that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the component goes after the last child, or stays where it is if it is the last child of the folder already that is not deleted. */
  order?: string;
}

/** A command of the type component.rename. */
export interface ComponentRenameCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentRenamePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component.rename";
}

/** The payload of a command of the type component.rename. */
export interface ComponentRenamePayload {
  /** The component's ID */
  id: string;
  /** The component's new name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them. Its key stays as it is (PRD FR-COMP-02 AC2). */
  name: string;
}

/** A command of the type component.restore. */
export interface ComponentRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component.restore";
}

/** The payload of a command of the type component.restore. */
export interface ComponentRestorePayload {
  /** The component's ID */
  id: string;
}

/** A command of the type component.set_attribute. */
export interface ComponentSetAttributeCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentSetAttributePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component.set_attribute";
}

/** The payload of a command of the type component.set_attribute. */
export interface ComponentSetAttributePayload {
  /** The ID of the attribute definition, one of the component's type's that is not in the project's trash */
  attribute_id: string;
  /** The component's ID */
  id: string;
  /** The component's new value of the definition, a value of its type: true or false for bool; an integer from -9007199254740991 to 9007199254740991 for int, which every runtime holds exactly (PRD §5.8.9), written as 3, 3.0, or 3e0 alike; a number for float, which is read as the nearest double, and is not beyond a double's range; a string of at most 4096 characters for string, and of at most 100000 for text, without control characters but line feeds and tabs; and one of its options for enum. A value of another kind, as a string for an int, is answered with 422 validation_failed, and so is a number written with more than 327 characters, or with an exponent beyond ±999, as a variable's default is. */
  value: boolean | number | string;
}

/** A command of the type component.set_image. */
export interface ComponentSetImageCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentSetImagePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component.set_image";
}

/** The payload of a command of the type component.set_image. */
export interface ComponentSetImagePayload {
  /** The component's ID */
  id: string;
  /** The ID of the component's new image, an asset of the project. Without it, the component has none. */
  image_asset_id?: string;
}

/** A command of the type component.set_key. */
export interface ComponentSetKeyCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentSetKeyPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component.set_key";
}

/** The payload of a command of the type component.set_key. */
export interface ComponentSetKeyPayload {
  /** The component's ID */
  id: string;
  /** The component's new key: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as elara, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other component of the project has, of those that are not in its trash, which is answered with 409 key_taken. The component keeps its ID, by which saved games record its values (PRD FR-COMP-03 AC3). The change rewrites the source of each expression of the project, in its trash or not, that names the component's attributes, in the shortest form that names them from the expression's board, <component>.<attribute> unless a variable of the board or a global one has the new key, which cmp.<component>.<attribute> names past, so that each names what it named, each name keeping the white space and the comments between its parts, and so a qualifier that a comment follows (PRD FR-COMP-02 AC2, FR-VAR-03), as GET /api/v1/projects/{project_id}/components/{component_id}/rename-preview lists them. A change that would make a source longer than 16384 characters is answered with 422 validation_failed, before anything is written. */
  key: string;
  /** The sources that the undo of a change of the key gives back to the expressions of the owners' fields that it lists, those that the change rewrote, and those that it left as they were but made name what a name of theirs did not, exactly as they were: each to its field's expression where the change of the component's key from key back to the key that it has would rewrite that source to the expression's as it is, which it then names and does exactly as, so that a source that is the expression's as it is keeps the expression as it is, which may then name nothing where it names something now, but never anything that it does not. Every other expression that names the component's attributes, as one that names them by the key that it has written since the change, and one that it lists whose source has changed since, is rewritten as key says, as without it, and an owner's field that it lists that has no expression is passed over. Without it, the change rewrites the sources as key says. */
  sources?: Array<Source>;
}

export interface ComponentType {
  /** The type's attribute definitions that are not in the project's trash, in their order: by their order, compared by its bytes, then by their IDs without the prefix, atr_, compared by their bytes too (package orderkey). An answer of revision_conflict for a type in the trash shows those that are there with it alone, which come back with it. */
  attributes: Array<Attribute>;
  /** When the type was created */
  created_at: string;
  /** When the type went to the project's trash, if it is there */
  deleted_at?: string;
  /** The type's icon, a name that the web app shows a glyph for, or none */
  icon: "none" | "person" | "group" | "item" | "location" | "event" | "book" | "star" | "heart" | "key" | "gem" | "shield" | "flag" | "tag";
  /** The component type's ID */
  id: string;
  /** The type's key: an identifier of the expression language (PRD §5.8.1), unique among the project's types that are not in its trash */
  key: string;
  /** The type's name, as Character */
  name: string;
  /** The ID of the type's project */
  project_id: string;
  /** The type's revision, which every change of it increments, and which a change expects with expected_rev. A change of one of its attribute definitions changes the definition's revision, not the type's. */
  rev: number;
  /** When the type last changed */
  updated_at: string;
}

/** A command of the type component_type.create. */
export interface ComponentTypeCreateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentTypeCreatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component_type.create";
}

/** The payload of a command of the type component_type.create. */
export interface ComponentTypeCreatePayload {
  /** The type's icon, which the web app shows a glyph for. Without it, none. */
  icon?: "none" | "person" | "group" | "item" | "location" | "event" | "book" | "star" | "heart" | "key" | "gem" | "shield" | "flag" | "tag";
  /** The new type's ID, a ct_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2) */
  id: string;
  /** The type's key, by which an export names it: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as character, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other type of the project has, of those that are not in its trash, which is answered with 409 key_taken. Without it, the key is derived from the name: its letters and digits in lowercase ASCII, without their accents, each run of other characters an underscore, with an underscore before it if it starts with a digit, or type for a name without them, and with _2, _3, and so on after it if another type of the project that is not in its trash has it, or it is a reserved word. */
  key?: string;
  /** The type's name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them */
  name: string;
}

/** A command of the type component_type.delete. */
export interface ComponentTypeDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentTypeDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component_type.delete";
}

/** The payload of a command of the type component_type.delete. */
export interface ComponentTypeDeletePayload {
  /** The ID of the type to delete, each of whose components is in the project's trash, or the command is answered with 409 component_type_in_use. Its attribute definitions go to the trash with it, and restoring it, or one of its components, brings them back. */
  id: string;
}

/** A command of the type component_type.rename. */
export interface ComponentTypeRenameCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentTypeRenamePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component_type.rename";
}

/** The payload of a command of the type component_type.rename. */
export interface ComponentTypeRenamePayload {
  /** The type's ID */
  id: string;
  /** The type's new name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them. Its key stays as it is. */
  name: string;
}

/** A command of the type component_type.restore. */
export interface ComponentTypeRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentTypeRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component_type.restore";
}

/** The payload of a command of the type component_type.restore. */
export interface ComponentTypeRestorePayload {
  /** The type's ID */
  id: string;
}

/** A command of the type component_type.set_icon. */
export interface ComponentTypeSetIconCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentTypeSetIconPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component_type.set_icon";
}

/** The payload of a command of the type component_type.set_icon. */
export interface ComponentTypeSetIconPayload {
  /** The type's new icon, which the web app shows a glyph for, or none */
  icon: "none" | "person" | "group" | "item" | "location" | "event" | "book" | "star" | "heart" | "key" | "gem" | "shield" | "flag" | "tag";
  /** The type's ID */
  id: string;
}

/** A command of the type component_type.set_key. */
export interface ComponentTypeSetKeyCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ComponentTypeSetKeyPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "component_type.set_key";
}

/** The payload of a command of the type component_type.set_key. */
export interface ComponentTypeSetKeyPayload {
  /** The type's ID */
  id: string;
  /** The type's new key: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as character, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other type of the project has, of those that are not in its trash, which is answered with 409 key_taken. */
  key: string;
}

export interface Connection {
  /** The ID of the connection's board, the board of both of its nodes, which is fixed once the connection is created */
  board_id: string;
  /** The connection's condition, which makes it a choice while it holds (PRD §5.8.5), if it has one; without one, it always is */
  condition?: Expression;
  /** When the connection was created */
  created_at: string;
  /** When the connection went to the project's trash, if it is there: when it was deleted, or, if it was not, but one of its nodes, the branch output that it leaves, or its board, is in the trash, with which it is in the trash too, when the first of them went there */
  deleted_at?: string;
  /** The ID of the node that the connection leaves, a node of its board */
  from_node_id: string;
  /** The port of the node that the connection leaves: out, an element's one port, or the ID of an output of a branch (PRD FR-EDIT-04) */
  from_port: string;
  /** The connection's ID */
  id: string;
  /** The connection's label, a rich-text document (PRD FR-TEXT-01): the choice that the player is offered, or an empty paragraph for none */
  label: RichTextDoc;
  /** The connection's on-traverse script, which runs when the flow traverses it (PRD §5.8.5), if it has one */
  on_traverse?: Expression;
  /** The connection's place among the connections that leave its port, the choices that its node offers, in their order (PRD FR-EDIT-03 AC1): a key of base-62 digits, 0-9, A-Z, and a-z, which orders them by its bytes, and those with the same key by their IDs without the prefix, cn_, compared by their bytes too */
  order: string;
  /** The ID of the connection's project */
  project_id: string;
  /** The connection's revision, which every change of it increments, a change of its expressions' compilation among them, and which a change expects with expected_rev */
  rev: number;
  /** The ID of the node that the connection enters, a node of its board, which may be the node that it leaves */
  to_node_id: string;
  /** When the connection last changed */
  updated_at: string;
}

/** A command of the type connection.create. */
export interface ConnectionCreateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ConnectionCreatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "connection.create";
}

/** The payload of a command of the type connection.create. */
export interface ConnectionCreatePayload {
  /** The connection's condition, which makes it a choice while it holds (PRD §5.8.5): the source of a condition, of at most 16384 characters, which may not compile, and is then kept, marked invalid (PRD FR-EDIT-03 AC4). Without it, or with the empty string, none, and the connection always is a choice. */
  condition?: string;
  /** The ID of the node that the connection leaves, by from_port: an element or a branch of the project that is not in its trash. A jumper has no connections out, because the flow continues at its target (PRD §5.8.5), so it is answered with 422 validation_failed. */
  from_node_id: string;
  /** The port of from_node_id that the connection leaves: out, an element's one port, or the ID of an output of a branch that is not in the project's trash, since a branch's connections leave its outputs (PRD FR-EDIT-04). Without it, out, which a branch is answered with 422 validation_failed for. */
  from_port?: string;
  /** The new connection's ID, a cn_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2) */
  id: string;
  /** The connection's label, a rich-text document (PRD FR-TEXT-01): the choice that the player is offered. Without it, an empty paragraph, for none. */
  label?: RichTextDoc;
  /** The connection's on-traverse script, which runs when the flow traverses it (PRD §5.8.5): the source of a script, as condition's source is. Without it, or with the empty string, none. */
  on_traverse?: string;
  /** The connection's place among the connections that leave from_port of from_node_id, the choices that it offers. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the connections that leave a port by its bytes, and those with the same key by their IDs without the prefix, cn_, compared by their bytes too: pick one between the keys of the connections that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the connection goes after the port's last. */
  order?: string;
  /** The ID of the node that the connection enters: a node of the board of from_node_id, of any type, that is not in the project's trash, which may be from_node_id itself, and which other connections of from_node_id may enter too */
  to_node_id: string;
}

/** A command of the type connection.delete. */
export interface ConnectionDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ConnectionDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "connection.delete";
}

/** The payload of a command of the type connection.delete. */
export interface ConnectionDeletePayload {
  /** The connection's ID */
  id: string;
}

/** A command of the type connection.reconnect. */
export interface ConnectionReconnectCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ConnectionReconnectPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "connection.reconnect";
}

/** The payload of a command of the type connection.reconnect. */
export interface ConnectionReconnectPayload {
  /** The ID of the node that the connection leaves from now on: an element or a branch of the connection's board that is not in the project's trash, or the node that it leaves. A jumper is answered with 422 validation_failed, as by connection.create. */
  from_node_id?: string;
  /** The port that the connection leaves from now on, of the node that it leaves once it is reconnected: out, an element's one port, or the ID of an output of a branch that is not in the project's trash, as connection.create's from_port is. Without it, the port that it leaves if it keeps its node, or else out, which a branch is answered with 422 validation_failed for. */
  from_port?: string;
  /** The connection's ID */
  id: string;
  /** The connection's place among the connections that leave the port that it leaves once it is reconnected, a key as connection.create's order is. Without it, the connection goes after the port's last if it leaves another port than it did, or keeps its place. */
  order?: string;
  /** The ID of the node that the connection enters from now on: a node of the connection's board, of any type, that is not in the project's trash, or the node that it enters */
  to_node_id?: string;
}

/** A command of the type connection.reorder. */
export interface ConnectionReorderCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ConnectionReorderPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "connection.reorder";
}

/** The payload of a command of the type connection.reorder. */
export interface ConnectionReorderPayload {
  /** The connection's ID */
  id: string;
  /** The connection's place among the connections that leave its port, the choices that the port offers, a key as connection.create's order is. Without it, the connection goes after the port's last, or stays where it is if it is the last already that is not in the trash. */
  order?: string;
}

/** A command of the type connection.restore. */
export interface ConnectionRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ConnectionRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "connection.restore";
}

/** The payload of a command of the type connection.restore. */
export interface ConnectionRestorePayload {
  /** The connection's ID */
  id: string;
}

/** A command of the type connection.update. */
export interface ConnectionUpdateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ConnectionUpdatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "connection.update";
}

/** The payload of a command of the type connection.update. */
export interface ConnectionUpdatePayload {
  /** The connection's new condition (PRD §5.8.5): the source of a condition, of at most 16384 characters, which may not compile, and is then kept, marked invalid (PRD FR-EDIT-03 AC4), or the empty string for none */
  condition?: string;
  /** The connection's ID */
  id: string;
  /** The connection's new label, a rich-text document (PRD FR-TEXT-01): the choice that the player is offered, or an empty paragraph for none */
  label?: RichTextDoc;
  /** The connection's new on-traverse script (PRD §5.8.5), as condition's source is, or the empty string for none */
  on_traverse?: string;
}

export interface Contribution {
  /** The ID of the definition of the attribute of a contribution to an edge of the kind attribute, which is the component's attribute of that definition */
  attribute_id?: string;
  /** The ID of the component of the attribute of a contribution to an edge of the kind attribute */
  component_id?: string;
  /** The end of the contribution on the board that the edge leaves: the site that writes the variable or the attribute, the jumper, or the node visited */
  from: End;
  /** The end of the contribution on the board that the edge enters: the site that reads the variable or the attribute, the jumper's target, or the expression that reads whether the node was visited */
  to: End;
  /** The ID of the variable of a contribution to an edge of the kind variable */
  variable_id?: string;
}

export interface Counts {
  /** How many errors the report holds, which block publishing (PRD FR-DEP-04). No error is ever muted. */
  errors: number;
  /** How many infos the report holds that are not muted */
  infos: number;
  /** How many findings the report holds that are muted, warnings and infos */
  muted: number;
  /** How many warnings the report holds that are not muted */
  warnings: number;
}

export interface CreateAuthoringExportInputBody {
  /** Whether to include the project's assets, node cover images among them. Without it, true. */
  include_assets?: boolean;
  /** Whether to include the release history, every ready snapshot with its files. Without it, true. */
  include_releases?: boolean;
  /** full, the default, includes comments, play states, and annotations, and names the people involved, so it contains personal data; content leaves them out. */
  profile?: "full" | "content";
  /** What the archive's content is of: draft, or the ID of a ready snapshot. Without it, the draft. */
  source?: string;
}

export interface CreateInviteBody {
  /** The email address to invite, which the account that accepts the invitation must have, in any case. Without it, the invitation is a link invitation, which whoever holds its link may accept, with any account. */
  email?: string;
  /** The role that accepting the invitation gives. Only an owner invites someone as owner, and an admin is answered with 403 owner_required. */
  role: "owner" | "admin" | "editor" | "commenter" | "viewer" | "guest";
}

export interface CreatePlaytestLinkInputBody {
  /** How many days of 24 hours the link lasts, from now */
  expires_in_days: number;
  /** What the link is for, or whom it is given to, which the comments of its feedback show: of 1 to 100 characters, not all of them blank, and without control characters, bidirectional controls, and line separators among them. White space around it is removed, but counts in its length. */
  name: string;
  /** The password that playing with the link needs, of 8 to 256 characters, and not one of the most common passwords. Without it, or with an empty one, the link needs none. No answer ever holds it: the server keeps only its argon2id hash. */
  password?: string;
  /** The ID of the snapshot that the link opens, one of the project's that is ready */
  snapshot_id: string;
}

export interface CreateProjectBody {
  /** The locale of the project's text, as a BCP 47 tag of a language, such as en or cs-CZ, which the project keeps in its canonical form. Without it, the workspace's default locale. */
  default_locale?: string;
  /** The project's description, of at most 2000 characters, without control characters but line feeds and tabs. White space around it is removed, and a line break written as CR LF, or as a CR alone, is kept as a line feed. Without it, the project has none. */
  description?: string;
  /** The project's name, of 1 to 100 characters, not all of them blank, and without control characters, bidirectional controls, and line separators among them. White space around it is removed. */
  name: string;
}

export interface CreateProjectImportInputBody {
  /** The archive's file name, which the import shows. */
  file_name: string;
  /** auto, the default, keeps the archive's IDs unless one is in use on this instance, and remap gives everything fresh IDs (PRD §5.2). */
  id_policy?: "auto" | "remap";
  /** The archive's size in bytes, at most the instance's STORYCREEP_IMPORT_MAX_BYTES. */
  size_bytes: number;
}

export interface CreateTokenBody {
  /** When the token expires, in RFC 3339, which must be in the future, and which the server keeps to the microsecond, as the answer gives it; without it, the token does not expire */
  expires_at?: string;
  /** The token's name, which says what it is for, of 1 to 100 characters, not all of them blank, and without control characters, bidirectional controls, and line separators among them. White space around it is removed. */
  name: string;
  /** The scopes that the token holds, one at least, each kept once: snapshot:read reads the published snapshots; project:read reads the draft too, and implies snapshot:read; project:write changes the draft, and implies project:read; snapshot:write publishes snapshots, and implies snapshot:read; and export:read is the authoring-data export, which no other scope implies. A token that must not see unreleased work, such as a CI job's that only pulls releases, holds snapshot:read alone. */
  scopes: Array<"snapshot:read" | "project:read" | "project:write" | "snapshot:write" | "export:read">;
}

export interface CreateWorkspaceBody {
  /** The workspace's default locale, as a BCP 47 tag of a locale that the server has a catalog for. Without it, the locale of the request: the one that its Accept-Language prefers among those, or else STORYCREEP_DEFAULT_LOCALE. */
  default_locale?: string;
  /** The workspace's name, of 1 to 100 characters, not all of them blank, and without control characters, bidirectional controls and line separators among them. White space around it is removed. */
  name: string;
  /** The workspace's slug: groups of lowercase ASCII letters and digits joined by single hyphens, of at most 64 characters, and not a reserved word, or the answer is 422 slug_invalid; if another workspace has it, the answer is 409 slug_taken. Without it, the slug is derived from the name: its letters and digits in lowercase ASCII, without accents, each run of other characters a hyphen, cut to 64 characters, or workspace if the name has none. If another workspace has that slug, or it is a reserved word, -2, -3, and so on up to -10 is added, and after that a random suffix of 8 lowercase letters and digits. */
  slug?: string;
}

export interface CreatedAPITokenBody {
  /** When the token was made */
  created_at: string;
  /** When the token expires, after which every request made with it is answered with 401 unauthenticated; a token without it does not expire */
  expires_at?: string;
  /** The token's ID */
  id: string;
  /** When a request was last made with the token, to the minute; a token without it has not been used */
  last_used_at?: string;
  /** The token's name */
  name: string;
  /** The ID of the project that the token is narrowed to, on which alone it acts; a token without it acts on every project of its workspace */
  project_id?: string;
  /** The scopes that the token holds: snapshot:read reads the published snapshots; project:read reads the draft too, and implies snapshot:read; project:write changes the draft, and implies project:read; snapshot:write publishes snapshots, and implies snapshot:read; and export:read is the authoring-data export, which no other scope implies */
  scopes: Array<"snapshot:read" | "project:read" | "project:write" | "snapshot:write" | "export:read">;
  /** The token's secret, which starts with scp_, and which a request sends as Authorization: Bearer <secret>. This is the only answer that holds it: the server keeps only its SHA-256 hash, so keep it now, as a secret. */
  secret: string;
  /** The ID of the account that made the token and owns it: a request made with the token does no more than the owner's role allows at the time */
  user_id: string;
  /** The ID of the workspace that the token belongs to, and acts in alone */
  workspace_id: string;
}

export interface CreatedPlaytestLinkBody {
  /** The link */
  link: PlaytestLinkBody;
  /** The URL that opens the web app's page that plays the snapshot, with the link's token in its fragment, after token=. This is the only answer that holds it: the server keeps only the SHA-256 hash of its secret, so keep it now. Whoever has it can play the snapshot, and read all that the snapshot holds, until the link expires or is revoked. */
  url: string;
}

export interface CurrentPasswordBody {
  /** The account's password */
  current_password: string;
}

export interface Cursor {
  boardId: string;
  /** The current node, a node of the board that is no jumper. */
  nodeId: string;
  /** awaiting_choice when the node's choices are built and the game chooses one, or advances; ended when the flow ended at the node, after its on-exit ran (PRD §5.8.5). */
  phase: "awaiting_choice" | "ended";
}

export interface DeleteAccountBody {
  /** The account's password, which confirms that its user means to delete it */
  current_password: string;
}

export interface DeletedWorkspaceBody {
  /** When its owner deleted it */
  deleted_at: string;
  /** When its grace period ends: until then its owners may cancel the deletion, with POST /api/v1/workspaces/{workspace_id}/restore, and after it a job that runs every hour deletes the workspace for good, at its next run, or later, as over several runs for a workspace of many files, with every project, release, file, member, invitation, and API token of it, and the accounts that its imported archives made, keeping only its entries of the audit log */
  hard_delete_after: string;
  /** The workspace's ID */
  id: string;
  /** The workspace's name */
  name: string;
  /** The workspace's slug, which no other workspace may take until the workspace is deleted for good */
  slug: string;
}

export interface Diff {
  /** Each board that was added, removed, or modified, or on which a change of a node, a branch output, or a connection is listed, sorted by the board's ID, [] for none: a board that a node or a connection only moved off has none. */
  boards: Array<BoardChanges>;
  from: DiffSide;
  project: ProjectChanges;
  /** The version of the published game format, its schemaVersion, that both sides were compared at. */
  schemaVersion: number;
  summary: DiffSummary;
  to: DiffSide;
  /** Whether changes were left out to size the diff for display, which the omitted counts of the project and of each board count. The summary counts every change all the same (PRD FR-SYNC-02 AC2). */
  truncated: boolean;
}

export interface DiffInputBody {
  /** The ID of the snapshot that the diff is from, a ready one of the project's, as the release that a game has pinned, whether or not it is the newest (PRD FR-SYNC-02 AC1), or draft, as written, in lower case, for the project's draft as it is now, whose diff into a snapshot is what restoring the draft from the snapshot changes, which keeps the project's name and slug all the same (FR-SNAP-05 AC1), and which an API token needs project:read for */
  from: string;
  /** The most changes that the answer lists, from 1 to 5,000. Without it, 1,000. */
  limit?: number;
  /** The ID of the snapshot that the diff is into, a ready one of the project's, or draft, as written, in lower case, for the project's draft as it is now, which an API token needs project:read for. Only one of from and to is draft. */
  to: string;
}

export interface DiffSide {
  /** The hash of the side's content, as its manifest's snapshot has it (PRD §7.3). */
  contentHash: string;
  /** The release's ID. The draft has none. */
  id?: string;
  /** A release, snapshot, or the draft. */
  kind: "snapshot" | "draft";
  /** The release's version. The draft has none. */
  version?: string;
}

export interface DiffSummary {
  added: number;
  cosmetic: number;
  kinds: KindCounts;
  modified: number;
  moved: number;
  removed: number;
}

/** A command of the type draft.restore. */
export interface DraftRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: DraftRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "draft.restore";
}

/** The payload of a command of the type draft.restore. */
export interface DraftRestorePayload {
  /** The content hash of the draft that the confirmed diff was from, its from.contentHash, of POST /api/v1/projects/{project_id}/diff from draft into the snapshot: the command is answered with 409 draft_changed if the draft's content has another by now, so that nothing is replaced that the user was not shown (PRD FR-SNAP-05 AC1), but for what the draft's files stand in for, which the diff does not list: an expression that does not compile, and a reference to something in the trash */
  draft_hash: string;
  /** The ID of the snapshot whose content replaces the draft's, but for the project's name and slug, which stay as they are: a ready one of the project's. One that is building or failed is answered with 409 snapshot_not_ready, one of a newer version of the published format that the server's cannot express with 409 schema_unrepresentable, and one that holds what the draft may not, as an imported one may, with 422 validation_failed */
  snapshot_id: string;
}

/** A command of the type draft.revert. */
export interface DraftRevertCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: DraftRevertPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "draft.revert";
}

/** The payload of a command of the type draft.revert. */
export interface DraftRevertPayload {
  /** The command_id of the draft.restore, or of the draft.revert, to undo, as the undo of its batch gives it. It can be undone for as long as the operation log keeps it, unless the trash was purged of something that it changed, or another entity has a key or a slug that the undo would give back, or a branch would be left with two elses, or with an else and no conditional output: it is answered then with 409 slug_taken or key_taken for a slug or a key, and with 422 validation_failed for the others, unless a revision that it expects says so first. */
  command_id: string;
}

export interface DuplicateProjectBody {
  /** The copy's name, as a new project's for POST /api/v1/workspaces/{workspace_id}/projects: of 1 to 100 characters, not all of them blank, and without control characters, bidirectional controls, and line separators among them. White space around it is removed. The copy's slug is derived from it. */
  name: string;
}

export interface Edge {
  /** How many contributions the edge has that the filters keep, which its list of contributions lists: of variable and attribute, the triples of the variable or the attribute, a site that writes it, and a site that reads it; of jumper, the jumpers; and of visit, the pairs of the node visited and the expression that reads it */
  contributions: number;
  /** The ID of the board that the edge leaves, which the board that it enters depends on */
  from_board_id: string;
  /** What the edge's contributions are: of variable, a variable that a site of the board that it leaves writes and a site of the board that it enters reads; of attribute, a component's attribute, so; of jumper, a jumper of the one whose target is a node of the other; of visit, a node of the one that an expression of the other reads whether it was visited, by visited() or visits() */
  kind: "variable" | "attribute" | "jumper" | "visit";
  /** The ID of the board that the edge enters, another */
  to_board_id: string;
}

export interface EnableTwoFactorBody {
  /** The code of 6 digits that the authenticator app shows now, of the secret that POST /api/v1/auth/two-factor/setup gave */
  code: string;
  /** The account's password */
  current_password: string;
}

export interface End {
  /** The ID of the output of a branch output's condition */
  branch_output_id?: string;
  /** The ID of the connection of a connection's condition, on-traverse script, or label */
  connection_id?: string;
  /** The ID of the end's node: the node itself, the node of its script or its text, the node that its connection leaves, or its output's branch */
  node_id: string;
  /** The title of the end's node, which may be empty */
  node_title: string;
  /** What the end is: a node itself, a jumper, its target, or the node visited; a node's on-enter or on-exit script, or its text; a connection's condition, its on-traverse script, or its label; or a branch output's condition */
  site: "node" | "node_on_enter" | "node_on_exit" | "node_text" | "connection_condition" | "connection_on_traverse" | "connection_label" | "branch_output_condition";
}

export interface EntityChange {
  /** A branch output's branch, a node's ID. */
  branch?: string;
  /** What happened to the entity: added, which only the to side has; removed, which only the from side has; modified, which both sides have, whose fields differ; or moved, a node or a connection that the two sides have on different boards, whose fields may differ too (PRD §7.4). */
  change: "added" | "removed" | "modified" | "moved";
  /** An attribute definition's component type's ID. */
  componentType?: string;
  /** Set on a modified node whose position alone changed, which a view collapses by default, and never on a moved one (PRD §7.4). */
  cosmetic?: boolean;
  /** The changes of the entity's fields, sorted by field, and the values of a component's attributes by the attribute's ID, of an entity that was modified, or moved with fields that differ too. An entity that was added or removed lists none. */
  fields?: Array<FieldChange>;
  /** The node that a connection leaves. */
  from?: string;
  /** The board that a moved node or connection was on, as the from side has it. */
  fromBoard?: BoardRef;
  /** The entity's ID. */
  id: string;
  /** A variable's, a component type's, an attribute definition's, or a component's key. */
  key?: string;
  /** The entity's kind. */
  kind: "variable" | "component_type" | "attribute" | "component" | "node" | "branch_output" | "connection";
  /** A connection's label's plain text, where it has a label whose plain text is not empty. */
  label?: string;
  /** A component type's, an attribute definition's, or a component's name, where it is not empty. */
  name?: string;
  /** An element's text's preview, where it has a text whose preview is not empty: a text of white space alone has an empty one. */
  preview?: string;
  /** A node's title, where it has one. */
  title?: string;
  /** The node that a connection enters. */
  to?: string;
  /** The board that a moved node or connection is on, as the to side has it. */
  toBoard?: BoardRef;
  /** A variable's type, or a node's: element, branch, or jumper. */
  type?: string;
}

export interface EntityCounts {
  boards: number;
  components: number;
  connections: number;
  /** The nodes of every type: elements, branches, and jumpers */
  nodes: number;
  /** The variables, global and of each board */
  variables: number;
}

export interface EntityRevisionBody {
  /** The entity's ID, as prj_… */
  id: string;
  /** The entity's revision */
  rev: number;
}

export interface ErrorBody {
  /** A stable error code; docs/error-codes.md lists them */
  code: string;
  /** More about the error, for programs; the code decides the keys */
  details?: Record<string, unknown>;
  /** What went wrong, for people, in the language that the Content-Language header names */
  message: string;
  /** The request's ID, which the server's log records it under */
  request_id: string;
}

export interface ErrorEnvelope {
  error: ErrorBody;
}

export interface Expression {
  /** The AST of a valid expression, in its canonical form, its names resolved to the IDs of what they name (PRD §5.8.8): a condition's expression, or a script's script node, as the published format holds it. An invalid expression has none. */
  ast?: unknown;
  /** The ast_version of the constructs that a valid expression's AST uses (PRD FR-EXPR-04). An invalid expression has none. */
  ast_version?: number;
  /** The first error of an invalid expression's source. A valid expression has none. */
  error?: CompileError;
  /** Whether the source compiles, against what the project's expressions can name at the board of the expression's owner: an expression that does not is kept, marked invalid, which the validation reports, and which blocks publishing (PRD FR-EDIT-03 AC4) */
  is_valid: boolean;
  /** The expression's source, as its author wrote it (PRD §5.8) */
  source: string;
}

export interface FieldChange {
  /** The field's value on the to side, as its file holds it, or a rich text's plain text, or an expression's source. Without it, the to side does not have the field. */
  after?: unknown;
  /** Of a component's attributes, the attribute definition's ID whose value this is. */
  attribute?: string;
  /** The field's value on the from side, as after has it. Without it, the from side does not have the field. */
  before?: unknown;
  /** The field's name, as its file has it, as key or condition; componentType and order for an attribute definition's component type and its place among the type's, from 0; and branch for a branch output's branch. */
  field: string;
  /** Of the project's functions, the name of the host function whose declaration this is. */
  function?: string;
  /** Of an expression, whether the variables, the components' attributes, and the nodes that it names differ between the two sides. */
  refsChanged?: boolean;
  /** Of a rich text, the word-level diff of its plain texts, before into after, in order. */
  words?: Array<WordRun>;
}

export interface Finding {
  /** The ID of the board of the entity, by which a client opens it: a node's, a connection's, an output's, a board's own, and a board's variable's. A global variable, a component, a quest, and the project have none. */
  board_id?: string;
  /** The name of the board of the entity, which a finding has exactly when it has board_id */
  board_name?: string;
  /** The code of the rule that found it (PRD FR-DEP-03) */
  code: "expr_invalid" | "ref_dangling" | "jumper_broken" | "jumper_invalid" | "branch_no_outputs" | "port_unconnected" | "var_read_never_written" | "var_written_never_read" | "node_unreachable" | "node_empty" | "choice_duplicate_label" | "dead_end" | "speaker_missing" | "board_entry_missing" | "connection_self" | "connection_parallel";
  /** The ID of the entity that the finding is about, by which a client opens its editor, and which a mute names */
  entity_id: string;
  /** The type of the entity that the finding is about: an expression's or a text's owner, what holds a dangling reference, or what the rule is about */
  entity_type: "project" | "board" | "node" | "branch_output" | "connection" | "variable" | "component" | "quest";
  /** The field of the entity that the finding is about, if it is about one: the expression of expr_invalid; the text, the speaker, the board's entry node, or the project's entry of ref_dangling; or a jumper's target */
  field?: "on_enter" | "on_exit" | "condition" | "on_traverse" | "text" | "label" | "description" | "speaker_component_id" | "entry_node_id" | "entry" | "target";
  /** What is wrong, in the request's locale */
  message: string;
  /** The finding's mute, which a muted finding has, and no other */
  mute?: Mute;
  /** The ID of the node of the entity, by which a client opens it: a node's own, the node that a connection leaves, and an output's branch */
  node_id?: string;
  /** The title of the node of the entity, which may be empty, and which a finding has exactly when it has node_id */
  node_title?: string;
  /** The rule's severity: an error blocks publishing, a warning needs an acknowledgement to publish, and an info neither */
  severity: "error" | "warning" | "info";
  /** What else the finding names: what a dangling reference refers to, a jumper's target, or the earlier connection that a choice or a connection repeats */
  target?: Target;
}

export interface Folder {
  /** When the folder was created */
  created_at: string;
  /** When the folder was deleted, if it is */
  deleted_at?: string;
  /** The folder's ID */
  id: string;
  /** What the folder holds: boards, variables, components, or quests, each in a tree of folders of its own */
  kind: "board" | "variable" | "component" | "quest";
  /** The folder's name */
  name: string;
  /** The folder's place among the folders, and the boards, the variables, the components, or the quests, whichever its kind holds, of its parent, or of the top: they are ordered by their order, compared by its bytes, then by their IDs without the prefix, fld_, bd_, var_, cmp_, or qst_, compared by their bytes too (package orderkey) */
  order: string;
  /** The ID of the folder that the folder is in, of the same kind, if it is in one, or none for a folder at the top */
  parent_id?: string;
  /** The ID of the folder's project */
  project_id: string;
  /** The folder's revision, which every change of it increments, and which a change expects with expected_rev */
  rev: number;
  /** When the folder last changed */
  updated_at: string;
}

/** A command of the type folder.create. */
export interface FolderCreateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: FolderCreatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "folder.create";
}

/** The payload of a command of the type folder.create. */
export interface FolderCreatePayload {
  /** The new folder's ID, a fld_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2) */
  id: string;
  /** What the folder holds: boards, variables, components, or quests, each in a tree of folders of its own */
  kind: "board" | "variable" | "component" | "quest";
  /** The folder's name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them */
  name: string;
  /** The folder's place among the children of its parent, or of the top. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the children by its bytes, and those with the same key by their IDs without the prefix, fld_, bd_, var_, cmp_, or qst_, compared by their bytes too: pick one between the keys of the children that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the folder goes after the last child. */
  order?: string;
  /** The ID of the folder of the same kind that the folder goes into, which is not deleted. Without it, the folder goes at the top. */
  parent_id?: string;
}

/** A command of the type folder.delete. */
export interface FolderDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: FolderDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "folder.delete";
}

/** The payload of a command of the type folder.delete. */
export interface FolderDeletePayload {
  /** The ID of the folder to delete, which holds no folder, no board, no variable, no component, and no quest that is not deleted, or the command is answered with 409 folder_not_empty. What is in the project's trash does not count, a variable of a board in the trash among it, and stays in the folder, which restoring it restores too. */
  id: string;
}

/** A command of the type folder.move. */
export interface FolderMoveCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: FolderMovePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "folder.move";
}

/** The payload of a command of the type folder.move. */
export interface FolderMovePayload {
  /** The folder's ID */
  id: string;
  /** The folder's place among the children of its new parent, or of the top. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the children by its bytes, and those with the same key by their IDs without the prefix, fld_, bd_, var_, cmp_, or qst_, compared by their bytes too: pick one between the keys of the children that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the folder goes after the last child, or stays where it is if it is the last child of its parent already that is not deleted. */
  order?: string;
  /** The ID of the folder of the same kind that the folder goes into, which is not deleted, and neither the folder itself nor a folder inside it. Without it, the folder goes to the top. */
  parent_id?: string;
}

/** A command of the type folder.rename. */
export interface FolderRenameCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: FolderRenamePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "folder.rename";
}

/** The payload of a command of the type folder.rename. */
export interface FolderRenamePayload {
  /** The folder's ID */
  id: string;
  /** The folder's new name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them */
  name: string;
}

/** A command of the type folder.restore. */
export interface FolderRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: FolderRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "folder.restore";
}

/** The payload of a command of the type folder.restore. */
export interface FolderRestorePayload {
  /** The folder's ID */
  id: string;
}

export interface GrantBody {
  /** When the grant was given */
  created_at: string;
  /** The ID of the membership that has the grant */
  membership_id: string;
  /** The ID of the project */
  project_id: string;
  /** The member's role on the project, which replaces their role in the workspace there, raising or lowering it. A guest acts only on the projects that they have a grant on. */
  role: "admin" | "editor" | "commenter" | "viewer";
  /** When the grant was given, or its role last changed */
  updated_at: string;
  /** The ID of the member's account */
  user_id: string;
}

export interface Graph {
  /** The project's boards that are not in its trash, the graph's nodes, every one whether an edge leaves it or enters it or not, in the order of their IDs */
  boards: Array<GraphBoard>;
  /** The edges that the filters keep, in the order of the IDs of the boards that they leave, then of those that they enter, and then of their kinds, as the enum of kind lists them. No edge joins a board to itself. */
  edges: Array<Edge>;
  /** The project's operation sequence as of the draft that the graph was read of, the seq of the last batch that it holds */
  seq: number;
}

export interface GraphBoard {
  /** The board's ID */
  id: string;
  /** How many other boards the board depends on: those that an edge that the filters keep leaves for it, each once, whatever the kinds of the edges */
  inbound: number;
  /** The board's name */
  name: string;
  /** How many other boards depend on the board: those that an edge that the filters keep enters from it, each once, whatever the kinds of the edges */
  outbound: number;
}

export interface HostFunction {
  /** What the function does, of at most 500 characters, without white space around it, and without control characters but line feeds and tabs. Without it, the function has no description. */
  description?: string;
  /** The function's name, by which expressions call it and the game registers it: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as has_item, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, that no other function of the project has, which is answered with 409 key_taken. The name of a built-in function (PRD §5.8.4), or node, is answered with 422 validation_failed. */
  name: string;
  /** The function's parameters, at most 8, in order, each of which every call gives a value */
  parameters: Array<HostFunctionParameter>;
  /** Whether the function has no effect, and gives the same value for the same arguments until something in the game or the story changes, so that a condition may call it, and a script wherever it reads a value, but not as a statement. One that is not pure is called in scripts alone, as a value or as a statement, which drops what it gives. */
  pure: boolean;
  /** The type of what the function gives */
  returns: "bool" | "int" | "float" | "string";
}

export interface HostFunctionParameter {
  /** The parameter's name, for readers alone: an identifier, as a function's name is, or the command is answered with 422 key_invalid, that no other parameter of the function has */
  name: string;
  /** The type of the value that a call gives the parameter, an int widened for a float */
  type: "bool" | "int" | "float" | "string";
}

export interface InstanceBody {
  /** The instance's default locale, as a BCP 47 tag: the locale with a catalog that STORYCREEP_DEFAULT_LOCALE asks for, as en for en-GB, which a page is shown in when neither the user's preferred locale nor the browser's languages match a catalog of the page's (PRD FR-I18N-02) */
  default_locale: string;
  /** Whether the instance sends email, through the SMTP server of STORYCREEP_SMTP_URL or of first-run setup. Without it, a page says that email is not configured: the links that reset a password and verify an email address are not emailed, and an instance admin gives them out as text. */
  email_configured: boolean;
  /** Whether the instance's first-run setup is pending, until which nobody signs in or registers, and a page leads to the setup screen, which GET /api/v1/setup tells what to ask for (PRD FR-ADMIN-02) */
  setup_pending: boolean;
  /** Who can register an account once setup has completed: closed, no one; invite, only with an invitation's link, with POST /api/v1/invites/register; or open, anyone, with POST /api/v1/auth/register. It is the policy that STORYCREEP_SIGNUP sets, or else the one that first-run setup chose, and closed while setup is pending. A page offers registration only where it lets anyone register. */
  signup_policy: "closed" | "invite" | "open";
}

export interface InviteBody {
  /** When it was made */
  created_at: string;
  /** The ID of the account that made it, unless that account was deleted */
  created_by?: string;
  /** The invited address, of an invitation of the kind email */
  email?: string;
  /** When it expires: 14 days after it was made, sent anew, or emailed */
  expires_at: string;
  /** The invitation's ID */
  id: string;
  /** Whom it invites: email, the address of email, which the account that accepts it must have, or link, whoever holds its link */
  kind: "email" | "link";
  /** The role that accepting it gives in the workspace */
  role: "owner" | "admin" | "editor" | "commenter" | "viewer" | "guest";
  /** When the instance emailed its link, which then lasts its 14 days from then. Without it, no email holds its current link: the instance sends no email, the invitation is a link invitation, or its email is still to be sent, or was not sent, as to an address that the SMTP server refuses, or over the instance's limit of invitation emails to the address's mailbox, which sending the invitation anew tries again. */
  sent_at?: string;
  /** pending until it expires, and expired from then until it is sent anew. A pending invitation is accepted with its link once it has one: one that the instance emails has none until its email is sent, as sent_at says. */
  status: "pending" | "expired";
  /** Its link, which opens the web app's page that accepts it, with its token in the URL's fragment. It is here only in the answer that made the invitation or sent it anew, and only when the instance does not email it: for a link invitation, and for every invitation on an instance that sends no email. Whoever holds it can accept the invitation, so give it only to the person invited. The database holds no copy, and sending the invitation anew gives a new link, in place of this one. */
  url?: string;
}

export interface InvitePreviewBody {
  /** The invited address, which the account that accepts it must have, of an invitation of the kind email */
  email?: string;
  /** When it expires */
  expires_at: string;
  /** Whom it invites: email, the address of email, or link, whoever holds its link */
  kind: "email" | "link";
  /** The role that accepting it gives in the workspace */
  role: "owner" | "admin" | "editor" | "commenter" | "viewer" | "guest";
  /** The name of the workspace that it invites to */
  workspace_name: string;
}

export interface InviteTokenBody {
  /** The token of the invitation's link: what follows token= in the fragment of the URL that the link opens */
  token: string;
}

export interface IssueLinkBody {
  /** The email address of the account, in any case */
  email: string;
}

export interface KindCounts {
  attribute: ChangeCounts;
  board: ChangeCounts;
  branch_output: ChangeCounts;
  component: ChangeCounts;
  component_type: ChangeCounts;
  connection: ChangeCounts;
  node: ChangeCounts;
  project: ChangeCounts;
  variable: ChangeCounts;
}

export interface LimitUsageBody {
  /** The most that the workspace may use: its plan's limit, or the instance's cap if that is smaller. Without it, the workspace may use any amount. */
  limit?: number;
  /** How much the workspace uses */
  used: number;
  /** Set when the workspace uses at least 80% of its limit, so that a client can warn before a change is refused with 409 limit_exceeded */
  warning: boolean;
}

export interface LinkBody {
  /** When the link expires */
  expires_at: string;
  /** The link, which opens the web app's page that uses it, with its token in the URL's fragment. Whoever holds it can use it, so give it only to the account's user. */
  url: string;
}

export interface LoginBody {
  /** The account's email address, in any case */
  email: string;
  /** The account's password */
  password: string;
}

export interface LoginCodeBody {
  /** The secret of the sign-in's second step, the details.challenge of the answer of 401 two_factor_code_required to POST /api/v1/auth/login */
  challenge: string;
  /** The code of 6 digits that the account's authenticator app shows now, or one of its recovery codes, with or without the hyphens and spaces between its groups, in any case */
  code: string;
}

export interface MemberBody {
  /** The member's display name */
  display_name: string;
  /** The member's email address, which only an owner or an admin of the workspace sees */
  email?: string;
  /** The ID of the membership */
  id: string;
  /** When the member joined the workspace */
  joined_at: string;
  /** The membership's role. A guest acts only on the projects granted to them. */
  role: "owner" | "admin" | "editor" | "commenter" | "viewer" | "guest";
  /** The ID of the member's account */
  user_id: string;
}

export interface MembershipBody {
  /** When the workspace was created */
  created_at: string;
  /** The workspace's default locale, as a BCP 47 tag of a locale that the server has a catalog for */
  default_locale: string;
  /** The workspace's ID */
  id: string;
  /** The ID of the signed-in user's membership of the workspace */
  membership_id: string;
  /** The workspace's name */
  name: string;
  /** The role of the signed-in user's membership. A guest acts only on the projects granted to them, and GET /api/v1/workspaces/{workspace_id} answers them with 404 not_found. */
  role: "owner" | "admin" | "editor" | "commenter" | "viewer" | "guest";
  /** The workspace's slug, which is unique on the instance */
  slug: string;
  /** Whether the workspace requires two-factor authentication of its members (PRD FR-AUTH-06 AC3), which its owners and admins set: a member whose account has not set it up is answered with 403 two_factor_required on every route of the workspace and of its projects but GET /api/v1/workspaces/{workspace_id} until they do */
  two_factor_required: boolean;
  /** When its name, slug, or settings last changed */
  updated_at: string;
}

export interface MentionableMember {
  /** The user's display name */
  display_name: string;
  /** The user's ID */
  id: string;
}

export interface MeteredUsageBody {
  /** How much the workspace uses */
  used: number;
}

export interface MissingAttribute {
  /** The attribute definition, as the clipboard declares it */
  attribute: ClipboardAttribute;
  /** The ID of the project's component type, not in its trash, that does not have the definition, which an attribute.create in its place is of */
  component_type_id: string;
}

export interface MissingComponent {
  /** The component, as the clipboard declares it */
  component: ClipboardComponent;
  /** The ID of the project's component type, not in its trash, which a component created in its place may be of: the component's own type, and else the one of the key of the component's type, if the project has one */
  component_type_id?: string;
}

export interface Mute {
  /** When it was muted last, with its reason */
  muted_at: string;
  /** The ID of the user who muted it last, with its reason, whom it no longer names once their account is deleted */
  muted_by?: string;
  /** Why the finding is muted, as its author wrote it */
  reason: string;
}

export interface MuteItem {
  /** The code that the mute silences on the entity, a warning's or an info's about the entity's type */
  code: "port_unconnected" | "var_read_never_written" | "var_written_never_read" | "node_unreachable" | "node_empty" | "choice_duplicate_label" | "dead_end" | "speaker_missing" | "board_entry_missing" | "connection_self" | "connection_parallel";
  /** The ID of the entity that the mute is of, as a finding about it names it */
  entity_id: string;
  /** The type of the entity that the mute is of, its owner, which a finding of the code on it is about */
  entity_type: "node" | "connection" | "branch_output" | "variable" | "board";
  /** The mute, as a report's finding of the code on the entity holds it */
  mute: Mute;
}

export interface Node {
  /** The ID of the node's board, which is fixed once the node is created */
  board_id: string;
  /** The node's colour, none or a name of the palette that boards have */
  color: "none" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "purple" | "pink" | "gray";
  /** The ID of an element's cover image, an asset of the project, if it has one */
  cover_asset_id?: string;
  /** When the node was created */
  created_at: string;
  /** When the node went to the project's trash, if it is there: when it was deleted, or, if it was not, but its board is in the trash, with which it is in the trash too, when the board was deleted */
  deleted_at?: string;
  /** The node's ID */
  id: string;
  /** Whether the flow ends at the element, which only an element may (PRD §5.8.5) */
  is_ending: boolean;
  /** An element's kind: dialogue, which a speaker says, or narration. Another type has none. */
  kind?: "dialogue" | "narration";
  /** An element's or a branch's on-enter script, which runs when the flow enters the node (PRD §5.8.5), if it has one. A jumper has none. */
  on_enter?: Expression;
  /** An element's or a branch's on-exit script, which runs when the flow leaves the node, by a connection or by ending there (PRD §5.8.5), if it has one. A jumper has none. */
  on_exit?: Expression;
  /** A branch's outputs that are not in the project's trash, in their order (PRD FR-EDIT-04): its conditional outputs, the first its if and the others its elseifs, and its else after them, if it has one. Without them, the branch has none, which the validation reports. Another type has none. Each is an entity of its own, at a revision of its own, which a change of it increments, and not the branch's. An answer of revision_conflict for a branch in the trash shows those that are there with it alone, which come back with it. */
  outputs?: Array<BranchOutput> | null;
  /** Where the node is on its board's canvas */
  position: NodePosition;
  /** The ID of the node's project */
  project_id: string;
  /** The node's revision, which every change of it increments, a change of its scripts' compilation among them, and which a change expects with expected_rev. A change of one of a branch's outputs changes the output's revision, not the node's. */
  rev: number;
  /** The node's width and height, if it has a size of its own; without one, the canvas lays the node out by itself */
  size?: NodeSize;
  /** The ID of an element's speaker, a component of the project, if it has one. It may be a component in the project's trash, which the validation reports, until the purge deletes the component, which leaves the element without one. */
  speaker_component_id?: string;
  /** The node's tags, as they are written, in their order: no two are the same tag but for their case */
  tags: Array<string>;
  /** A jumper's target, if it has one: the node that it continues the flow at, which may since have been deleted, or purged, which the validation reports (PRD FR-EDIT-05 AC1) */
  target?: NodeTarget;
  /** An element's text, a rich-text document (PRD FR-TEXT-01). Another type has none. */
  text?: RichTextDoc;
  /** The node's title, which may be empty */
  title: string;
  /** The node's type, which is fixed once it is created: an element, a line of dialogue or of narration; a branch, which picks the first of its outputs whose condition holds; or a jumper, which continues the flow at its target (PRD §5.8.5) */
  type: "element" | "branch" | "jumper";
  /** When the node last changed */
  updated_at: string;
}

/** A command of the type node.create. */
export interface NodeCreateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: NodeCreatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "node.create";
}

/** The payload of a command of the type node.create. */
export interface NodeCreatePayload {
  /** The ID of the node's board, which is not in the project's trash, and which is fixed once the node is created */
  board_id: string;
  /** The node's colour, none or a name of the palette that boards have. Without it, none. */
  color?: "none" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "purple" | "pink" | "gray";
  /** The ID of an element's cover image, an asset of the project. Without it, none. Another type has none. */
  cover_asset_id?: string;
  /** The new node's ID, a nd_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2) */
  id: string;
  /** Whether the flow ends at the element (PRD §5.8.5). Without it, false. Another type may not. */
  is_ending?: boolean;
  /** An element's kind: dialogue, which a speaker says, or narration. Without it, dialogue. Another type has none, and is answered with 422 validation_failed for one. */
  kind?: "dialogue" | "narration";
  /** An element's or a branch's on-enter script, which runs when the flow enters the node (PRD §5.8.5): the source of a script, of at most 16384 characters, which may not compile, and is then kept, marked invalid (PRD FR-EDIT-03 AC4). Without it, or with the empty string, none. A jumper has none. */
  on_enter?: string;
  /** An element's or a branch's on-exit script, which runs when the flow leaves the node, by a connection or by ending there (PRD §5.8.5), as on_enter's source is. Without it, or with the empty string, none. A jumper has none. */
  on_exit?: string;
  /** Where the node goes on its board's canvas */
  position: NodePosition;
  /** The node's width and height. Without it, or with {}, the node has no size of its own, and the canvas lays it out by itself. */
  size?: NodeSize;
  /** The ID of an element's speaker, a component of the project, in its trash or not. Without it, none. Another type has none. */
  speaker_component_id?: string;
  /** The node's tags, at most 32, each of 1 to 50 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them, and no two the same tag but for their case, which tags are compared without, as Quest and quest are one tag. They are kept as they are written. Without them, none. */
  tags?: Array<string> | null;
  /** A jumper's target: a node of the project, in its trash or not, and that node's board, which may be the jumper's own. Without it, or with {}, the jumper has none, which the validation reports. Another type has none. */
  target?: NodeTarget;
  /** An element's text, a rich-text document (PRD FR-TEXT-01). Without it, an empty paragraph. Another type has none. */
  text?: RichTextDoc;
  /** The node's title, of at most 200 characters, without white space around it, and without control characters, bidirectional controls, and line separators among it. Without it, the node has none. */
  title?: string;
  /** The node's type, which is fixed once it is created: an element, a line of dialogue or of narration; a branch, which picks the first of its outputs whose condition holds; or a jumper, which continues the flow at its target (PRD §5.8.5) */
  type: "element" | "branch" | "jumper";
}

/** A command of the type node.delete. */
export interface NodeDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: NodeDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "node.delete";
}

/** A command of the type node.delete_many. */
export interface NodeDeleteManyCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: NodeDeleteManyPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "node.delete_many";
}

/** The payload of a command of the type node.delete_many. */
export interface NodeDeleteManyPayload {
  /** The IDs of the nodes, each once, at most 10000, of any of the project's boards */
  ids: Array<string>;
}

/** The payload of a command of the type node.delete. */
export interface NodeDeletePayload {
  /** The node's ID */
  id: string;
}

/** A command of the type node.duplicate. */
export interface NodeDuplicateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: NodeDuplicatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "node.duplicate";
}

/** The payload of a command of the type node.duplicate. */
export interface NodeDuplicatePayload {
  /** The new node's ID, a nd_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2) */
  id: string;
  /** Where the new node goes on the board's canvas */
  position: NodePosition;
  /** The ID of the node that the new node is a copy of, which is not in the project's trash: the new node is of the same board, and has its type and every field of it but its position, its text, speaker, target, and scripts among them, but neither a branch's outputs nor the node's connections, which are entities of their own, and which a client copies with commands of their own */
  source_id: string;
}

/** A command of the type node.move. */
export interface NodeMoveCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: NodeMovePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "node.move";
}

/** The payload of a command of the type node.move. */
export interface NodeMovePayload {
  /** The nodes that move, each once, at most 10000, of any of the project's boards that are not in its trash, each with where it goes. One that is there already stays as it is. */
  nodes: Array<NodePlace>;
}

export interface NodePlace {
  /** The node's ID */
  id: string;
  /** Where the node goes on its board's canvas */
  position: NodePosition;
}

export interface NodePosition {
  /** The node's position across its board's canvas, rightward, in units of the canvas: a number from -1000000000 to 1000000000, read as the decimal that it is written as, and kept to 2 decimal places, rounded half away from zero, as 0.125 is 0.13 (PRD FR-EDIT-02 AC4). The node is shown with it written without trailing zeros, as 240 or 120.5. */
  x: number;
  /** The node's position down its board's canvas, downward, in units of the canvas: a number from -1000000000 to 1000000000, read and kept as x is. */
  y: number;
}

/** A command of the type node.restore. */
export interface NodeRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: NodeRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "node.restore";
}

/** A command of the type node.restore_many. */
export interface NodeRestoreManyCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: NodeRestoreManyPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "node.restore_many";
}

/** The payload of a command of the type node.restore_many. */
export interface NodeRestoreManyPayload {
  /** The IDs of the nodes, each once, at most 10000, of any of the project's boards */
  ids: Array<string>;
}

/** The payload of a command of the type node.restore. */
export interface NodeRestorePayload {
  /** The node's ID */
  id: string;
}

export interface NodeSize {
  /** The node's height, in units of its board's canvas: a number from 1 to 100000, read and kept as a position's x is. With width, or neither of them, for none. */
  height?: number;
  /** The node's width, in units of its board's canvas: a number from 1 to 100000, read and kept as a position's x is. With height, or neither of them, for none. */
  width?: number;
}

export interface NodeStatistics {
  /** How many characters its texts have, white space among them, as code points: of what their authors wrote, a mention counting as its component's name and a value reference as its name in braces, as words says, but not the line breaks between paragraphs, list items, and lines, nor the bullets, numbers, and indentation of list items. */
  characters: number;
  /** How many choices it has: the connections that leave an element that is not an ending (PRD §5.8.5). */
  choices: number;
  /** Whether every text that it adds up has been counted by this version of the server. A text that predates the statistics is counted by a job that runs as the server starts and then every hour, and until it has, its words and characters are not among these; a text that an older version counted, which the job counts again once a newer version counts otherwise, is among them as that version counted it. */
  complete: boolean;
  /** How many conditions it has that are written: of the connections that leave its nodes, and of its branches' outputs, but for an output's that is empty, as a new output's is until it is written. A condition of white space alone is written, one that does not compile, as the validation reports it. */
  conditions: number;
  /** The node's ID */
  id: string;
  /** The project's operation sequence as of the draft that the statistics were read of, the seq of the last batch that they hold */
  seq: number;
  /** How many words its texts have: an element's text and the labels of the connections that leave a node. A word is a run of characters between white space with at least one letter or number among them, a mention counting as its component's name and a value reference as its name in braces, as PRD FR-TEXT-05 and FR-TEXT-06 define them. A value reference's name is its keys, a variable's, or a component's and its attribute's joined by a dot, without the global. or cmp. that an expression writes where one key shadows another. */
  words: number;
}

export interface NodeTarget {
  /** The ID of the board of the node that the jumper targets, which may be the jumper's own. With node_id, or neither of them, for none. */
  board_id?: string;
  /** The ID of the node that the jumper targets, a node of the board board_id. With board_id, or neither of them, for none. */
  node_id?: string;
}

/** A command of the type node.update. */
export interface NodeUpdateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: NodeUpdatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "node.update";
}

/** The payload of a command of the type node.update. */
export interface NodeUpdatePayload {
  /** The node's new colour, none or a name of the palette that boards have */
  color?: "none" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "purple" | "pink" | "gray";
  /** The ID of an element's new cover image, an asset of the project, or the empty string for none. Another type has none. */
  cover_asset_id?: string;
  /** The node's ID */
  id: string;
  /** Whether the flow ends at the element (PRD §5.8.5). Another type may not. */
  is_ending?: boolean;
  /** An element's new kind. Another type has none, and is answered with 422 validation_failed for one. */
  kind?: "dialogue" | "narration";
  /** An element's or a branch's new on-enter script (PRD §5.8.5): the source of a script, of at most 16384 characters, which may not compile, and is then kept, marked invalid (PRD FR-EDIT-03 AC4), or the empty string for none. A jumper has none. */
  on_enter?: string;
  /** An element's or a branch's new on-exit script, as on_enter's is, or the empty string for none. A jumper has none. */
  on_exit?: string;
  /** The node's new width and height, or {} for no size of its own, which the canvas then lays the node out by itself for */
  size?: NodeSize;
  /** The ID of an element's new speaker, a component of the project, in its trash or not, or the empty string for none. Another type has none. */
  speaker_component_id?: string;
  /** The node's new tags, which replace its tags, as [] removes them: at most 32, each of 1 to 50 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them, and no two the same tag but for their case, which tags are compared without. They are kept as they are written. */
  tags?: Array<string>;
  /** A jumper's new target: a node of the project, in its trash or not, and that node's board, or the target that it has, which may no longer exist, or {} for none, which the validation reports. Another type has none. */
  target?: NodeTarget;
  /** An element's new text, a rich-text document (PRD FR-TEXT-01), which may be an empty paragraph. Another type has none. */
  text?: RichTextDoc;
  /** The node's new title, of at most 200 characters, which may be empty, without white space around it, and without control characters, bidirectional controls, and line separators among it */
  title?: string;
}

export interface NotificationActor {
  /** The user's display name */
  display_name: string;
  /** The user's ID */
  id: string;
}

export interface NotificationBody {
  /** Who mentioned the account, the comment's author, unless their account is deleted */
  actor?: NotificationActor;
  /** The ID of the target's board: a node's, a connection's, or a board variable's, or the board itself. A global variable has none. */
  board_id?: string;
  /** The ID of the comment that mentions the account */
  comment_id: string;
  /** When the comment mentioned the account: when it was posted, or edited to mention it */
  created_at: string;
  /** The notification's ID */
  id: string;
  /** What the notification tells of: mention, a comment that mentions the account */
  kind: "mention";
  /** The ID of the node that a client opens the target by: a node's own, or the node that a connection leaves. A board and a variable have none. */
  node_id?: string;
  /** The preview of the comment's body as it is now, as a rich text's preview is derived (PRD FR-TEXT-01), with each member that it mentions written as @ and the member's display name as it is now, or as @… once the member's account is deleted */
  preview: string;
  /** The comment's project */
  project: NotificationProject;
  /** When the account marked the notification read, if it did. An unread one has none. */
  read_at?: string;
  /** The ID of the thread's target */
  target_id: string;
  /** The kind of the thread's target: a node, a connection, a board, or a variable */
  target_type: "node" | "connection" | "board" | "variable";
  /** The ID of the comment's thread, its first comment's */
  thread_id: string;
  /** The ID of the workspace of the comment's project */
  workspace_id: string;
}

export interface NotificationProject {
  /** The project's ID */
  id: string;
  /** The project's name */
  name: string;
}

export interface OwnershipTransferBody {
  /** The member who took the ownership over, whose role is owner now, with their email address */
  owner: MemberBody;
  /** The signed-in user, who handed the ownership over, whose role is admin now, with their email address */
  previous_owner: MemberBody;
}

export interface PageAPITokenBody {
  items: Array<APITokenBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageAdminJobBody {
  items: Array<AdminJobBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageAdminUserBody {
  items: Array<AdminUserBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageAdminWorkspaceBody {
  items: Array<AdminWorkspaceBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageAnnotation {
  items: Array<Annotation>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageAuditEntryBody {
  items: Array<AuditEntryBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageAuthoringExportBody {
  items: Array<AuthoringExportBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageBoard {
  items: Array<Board>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageCommentAuthor {
  items: Array<CommentAuthor>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageCommentBody {
  items: Array<CommentBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageCommentCount {
  items: Array<CommentCount>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageComponentType {
  items: Array<ComponentType>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageConnection {
  items: Array<Connection>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageContribution {
  items: Array<Contribution>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageDeletedWorkspaceBody {
  items: Array<DeletedWorkspaceBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageFolder {
  items: Array<Folder>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageGrantBody {
  items: Array<GrantBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageInviteBody {
  items: Array<InviteBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageMemberBody {
  items: Array<MemberBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageMembershipBody {
  items: Array<MembershipBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageMentionableMember {
  items: Array<MentionableMember>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageMuteItem {
  items: Array<MuteItem>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageNode {
  items: Array<Node>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageNotificationBody {
  items: Array<NotificationBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PagePersonalExportBody {
  items: Array<PersonalExportBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PagePlayStateSummary {
  items: Array<PlayStateSummary>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PagePlaytestLinkBody {
  items: Array<PlaytestLinkBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageProject {
  items: Array<Project>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageProjectBody {
  items: Array<ProjectBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageProjectImportBody {
  items: Array<ProjectImportBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageQuestSummary {
  items: Array<QuestSummary>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageRenameSite {
  items: Array<RenameSite>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageResult {
  items: Array<Result>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageSessionBody {
  items: Array<SessionBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageSnapshot {
  items: Array<Snapshot>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageSummary {
  items: Array<Summary>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageTrashItemBody {
  items: Array<TrashItemBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageUnconvertible {
  items: Array<Unconvertible>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageUsage {
  items: Array<Usage>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageUsageCount {
  items: Array<UsageCount>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageVariable {
  items: Array<Variable>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PageWorkspaceExportBody {
  items: Array<WorkspaceExportBody>;
  /** The cursor of the next page, or null if this is the last page */
  next_cursor: string | null;
}

export interface PasswordBody {
  /** The account's password */
  current_password: string;
  /** The new password: at least 12 characters, and not one of the most common passwords, or the answer is weak_password */
  new_password: string;
}

export interface PasswordResetBody {
  /** The email address of the account whose password to reset, in any case */
  email: string;
}

export interface PersonalExportBody {
  /** Whether the archive holds personal data, which it always does. */
  contains_personal_data: boolean;
  /** When the export was asked for. */
  created_at: string;
  /** When the export and its file are deleted, seven days after it was asked for. */
  expires_at: string;
  /** The name that a ready archive is downloaded under. */
  file_name?: string;
  /** When its build ended. */
  finished_at?: string;
  /** The export's ID, a job's. */
  id: string;
  /** The archive's size, once it is ready. */
  size_bytes?: number;
  /** Where the export is: queued, building, ready, with a file to download, or failed. */
  status: "queued" | "building" | "ready" | "failed";
}

export interface PlayStateBody {
  /** When the play state was saved */
  created_at: string;
  /** The ID of the user who saved the play state, whom it no longer names once their account is deleted */
  created_by?: string;
  /** When the play state went to the project's trash, if it is there */
  deleted_at?: string;
  /** The play state's ID */
  id: string;
  /** The play state's name, which need not be unique among the project's play states */
  name: string;
  /** The names of the state's values, as play mode named them when it saved the state, which it names a value that a load of the state drops by once its entity is deleted (PRD FR-PLAY-05 AC2): a variable's by its ID, and a runtime attribute's by its component's ID and its attribute definition's */
  names: PlayStateNames;
  /** The ID of the play state's project */
  project_id: string;
  /** The play state's revision, which every change of it increments, and which a change expects with expected_rev */
  rev: number;
  /** The play state's state: a save state of the project's flow, as a runtime's save_state() returns it (PRD §8.5), whose JSON Schema is /schema/save-state/v1/save-state.schema.json: where the flow is, and the values of the variables and of the components' runtime attributes, and the nodes' visit counts, by ID, never by key, as the project's entities were when it was saved, which they may no longer be (PRD FR-PLAY-05 AC2). */
  state: SaveState;
  /** The values that play mode answered the calls of the project's host functions with when it saved the state, by the functions' names, as {"has_item": true}, of at most 200 functions (PRD FR-EXPR-05): each a boolean, a number, or a string, which play mode reads by the type that the function returns when it loads the state, and drops if the project declares no such function by then. They are no part of the save state, which a game reads */
  stubs: Record<string, boolean | number | string>;
  /** When the play state last changed, its name or its state */
  updated_at: string;
  /** The ID of the user who changed the play state last, its name or its state, whom it no longer names once their account is deleted */
  updated_by?: string;
}

/** A command of the type play_state.create. */
export interface PlayStateCreateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: PlayStateCreatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "play_state.create";
}

/** The payload of a command of the type play_state.create. */
export interface PlayStateCreatePayload {
  /** The new play state's ID, a pst_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2) */
  id: string;
  /** The play state's name, of 1 to 100 characters, without white space around it, and without control characters, which need not be unique among the project's play states */
  name: string;
  /** The names of the state's values, as play mode named them when it saved the state, which it names a value that a load of the state drops by once its entity is deleted (PRD FR-PLAY-05 AC2): a variable's by its ID, and a runtime attribute's by its component's ID and its attribute definition's, each of a value that the state holds, of 1 to 200 characters, without white space around it, and without control characters. A name of a value that the state does not hold is answered with 422 validation_failed, as names of more than 1048576 bytes are, as JSON. Without it, none. */
  names?: PlayStateNames;
  /** The play state's state: a save state of the project's flow, as a runtime's save_state() returns it (PRD §8.5), whose JSON Schema is /schema/save-state/v1/save-state.schema.json: where the flow is, and the values of the variables and of the components' runtime attributes, and the nodes' visit counts, by ID, never by key. Its stateVersion is 1, its projectId the project's ID, and each ID, as the keys of its variables, attributes, and visits, a canonical ID of its kind, as the schema's patterns say; one that is not is answered with 422 validation_failed, as a state of more than 1048576 bytes is, as JSON. The server keeps its values as the client sent them, but for each number, which it keeps as a double reads it, and a read returns written as a runtime writes it, in its shortest form, and it reads nothing of the project's content in it: what its entities have become since it was saved is play mode's to read as it loads it (PRD FR-PLAY-05 AC2). */
  state: SaveState;
  /** The values that play mode answered the calls of the project's host functions with when it saved the state, by the functions' names, as {"has_item": true}, of at most 200 functions (PRD FR-EXPR-05): each a boolean, a number, or a string, which play mode reads by the type that the function returns when it loads the state, and drops if the project declares no such function by then. They are no part of the save state, which a game reads. Without it, there are none */
  stubs?: Record<string, boolean | number | string>;
}

/** A command of the type play_state.delete. */
export interface PlayStateDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: PlayStateDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "play_state.delete";
}

/** The payload of a command of the type play_state.delete. */
export interface PlayStateDeletePayload {
  /** The play state's ID */
  id: string;
}

export interface PlayStateNames {
  /** Each runtime attribute's name, by its component's ID and its attribute definition's, as elara.trust */
  attributes?: Record<string, Record<string, string>>;
  /** Each variable's name, by its ID, as met_elara */
  variables?: Record<string, string>;
}

/** A command of the type play_state.rename. */
export interface PlayStateRenameCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: PlayStateRenamePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "play_state.rename";
}

/** The payload of a command of the type play_state.rename. */
export interface PlayStateRenamePayload {
  /** The play state's ID */
  id: string;
  /** The play state's new name, of 1 to 100 characters, without white space around it, and without control characters, which need not be unique among the project's play states */
  name: string;
}

/** A command of the type play_state.restore. */
export interface PlayStateRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: PlayStateRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "play_state.restore";
}

/** The payload of a command of the type play_state.restore. */
export interface PlayStateRestorePayload {
  /** The play state's ID */
  id: string;
}

/** A command of the type play_state.set_state. */
export interface PlayStateSetStateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: PlayStateSetStatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "play_state.set_state";
}

/** The payload of a command of the type play_state.set_state. */
export interface PlayStateSetStatePayload {
  /** The play state's ID */
  id: string;
  /** The names of the state's values, as play mode named them when it saved the state, which it names a value that a load of the state drops by once its entity is deleted (PRD FR-PLAY-05 AC2): a variable's by its ID, and a runtime attribute's by its component's ID and its attribute definition's, each of a value that the state holds, of 1 to 200 characters, without white space around it, and without control characters. A name of a value that the state does not hold is answered with 422 validation_failed, as names of more than 1048576 bytes are, as JSON. Without it, none. */
  names?: PlayStateNames;
  /** The play state's new state: a save state of the project's flow, as a runtime's save_state() returns it (PRD §8.5), whose JSON Schema is /schema/save-state/v1/save-state.schema.json: where the flow is, and the values of the variables and of the components' runtime attributes, and the nodes' visit counts, by ID, never by key. Its stateVersion is 1, its projectId the project's ID, and each ID, as the keys of its variables, attributes, and visits, a canonical ID of its kind, as the schema's patterns say; one that is not is answered with 422 validation_failed, as a state of more than 1048576 bytes is, as JSON. The server keeps its values as the client sent them, but for each number, which it keeps as a double reads it, and a read returns written as a runtime writes it, in its shortest form, and it reads nothing of the project's content in it: what its entities have become since it was saved is play mode's to read as it loads it (PRD FR-PLAY-05 AC2). */
  state: SaveState;
  /** The values that play mode answered the calls of the project's host functions with when it saved the state, by the functions' names, as {"has_item": true}, of at most 200 functions (PRD FR-EXPR-05): each a boolean, a number, or a string, which play mode reads by the type that the function returns when it loads the state, and drops if the project declares no such function by then. They are no part of the save state, which a game reads. Without it, there are none */
  stubs?: Record<string, boolean | number | string>;
}

export interface PlayStateSummary {
  /** When the play state was saved */
  created_at: string;
  /** The ID of the user who saved the play state, whom it no longer names once their account is deleted */
  created_by?: string;
  /** The play state's ID */
  id: string;
  /** The play state's name, which need not be unique among the project's play states */
  name: string;
  /** The ID of the play state's project */
  project_id: string;
  /** The play state's revision, which every change of it increments, and which a change expects with expected_rev */
  rev: number;
  /** When the play state last changed, its name or its state */
  updated_at: string;
  /** The ID of the user who changed the play state last, its name or its state, whom it no longer names once their account is deleted */
  updated_by?: string;
}

export interface PlaytestContentInputBody {
  /** The link's password, for a link that asks for one */
  password?: string;
  /** The version of the published game format, its schemaVersion, that the files are rendered at: one of the versions that the server reads, as the newest that the client reads too. Without it, the snapshot's own version. */
  schema?: number;
  /** The playtest link's token: what follows token= in the fragment of its URL */
  token: string;
}

export interface PlaytestCreatorBody {
  /** The user's display name */
  display_name: string;
  /** The user's ID */
  id: string;
}

export interface PlaytestFeedbackInputBody {
  /** The feedback, plain text of 1 to 10,000 characters, not all of them blank, whose line breaks start new paragraphs of the comment. White space around it is removed, but counts in its length. */
  body: string;
  /** The ID of the node that the tester is at, which the comment is on. Without it, or once the draft has no such node, the comment is on a board: the node's own, or else the project's entry board, or else its oldest one. */
  node_id?: string;
  /** The link's password, for a link that asks for one */
  password?: string;
  /** The name that the tester gives, which the comment shows, of at most 100 characters. White space around it is removed, but counts in its length. Without it, or with a name of characters alone that show nothing, the comment names nobody. */
  tester_name?: string;
  /** The playtest link's token: what follows token= in the fragment of its URL */
  token: string;
}

export interface PlaytestLinkBody {
  /** When the link was made */
  created_at: string;
  /** Who made the link, which works only while they could make it */
  created_by: PlaytestCreatorBody;
  /** Whether the link has expired */
  expired: boolean;
  /** When the link expires, after which it does not work */
  expires_at: string;
  /** Whether playing with the link needs a password */
  has_password: boolean;
  /** The link's ID */
  id: string;
  /** The link's name, which the comments of its feedback show */
  name: string;
  /** The ID of the project whose snapshot it opens */
  project_id: string;
  /** The ID of the snapshot that it opens */
  snapshot_id: string;
  /** The snapshot's version */
  version: string;
  /** Whether the link works now: it has not expired, and the user who made it could make it still. One that has not expired and does not work, as once its maker's role on the project is below editor or their account is suspended, works again if that is undone. */
  works: boolean;
}

export interface Project {
  /** When the project was archived, if it is: an archived project is read-only */
  archived_at?: string;
  /** When the project was created */
  created_at: string;
  /** The locale of the project's text, as a BCP 47 tag */
  default_locale: string;
  /** When the project was deleted to the trash, if it is there */
  deleted_at?: string;
  /** The project's description, which may be empty */
  description: string;
  /** The ID of the project that this project was duplicated from, if it is a copy, until that project is purged. It may be in the trash, or one that the user cannot see. */
  duplicated_from?: string;
  /** Where the game starts: the entry board, and the node on it */
  entry: ProjectEntry;
  /** The host functions that the project declares, which its expressions call and the game registers (PRD FR-EXPR-05), sorted by name, absent for none, and from the projects of a list, whichever they declare */
  functions?: Array<HostFunction>;
  /** When a project in the trash is deleted for good, after which it cannot be restored */
  hard_delete_after?: string;
  /** The project's ID */
  id: string;
  /** The project's name */
  name: string;
  /** The least role that may publish the project's snapshots: editor, or admin once raised (PRD FR-SNAP-01 AC3) */
  publish_min_role: "editor" | "admin";
  /** The project's revision, which every change of its name, description, settings, archiving, or deletion increments, and which a change expects with expected_rev */
  rev: number;
  /** The sequence number of the project's latest operation, 0 before its first */
  seq: number;
  /** The project's slug, which the published format's manifest shows (PRD §6.5): derived from the project's name when it was created, and changed only when it is changed itself, never when the project is renamed. Projects may share a slug. */
  slug: string;
  /** When the project last changed */
  updated_at: string;
  /** The ID of the project's workspace */
  workspace_id: string;
}

/** A command of the type project.add_function. */
export interface ProjectAddFunctionCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ProjectAddFunctionPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "project.add_function";
}

/** The payload of a command of the type project.add_function. */
export interface ProjectAddFunctionPayload {
  /** The function, which the project declares from then on: at most 200, or the command is answered with 422 validation_failed. Expressions may call it by its name, and those that called it before compile. */
  function: HostFunction;
}

/** A command of the type project.archive. */
export interface ProjectArchiveCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ProjectArchivePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "project.archive";
}

/** The payload of a command of the type project.archive. */
export type ProjectArchivePayload = Record<string, never>;

export interface ProjectBody {
  /** When the project was archived, if it is: an archived project is read-only */
  archived_at?: string;
  /** When the project was created */
  created_at: string;
  /** The locale of the project's text, as a BCP 47 tag */
  default_locale: string;
  /** When the project was deleted to the trash, if it is there */
  deleted_at?: string;
  /** The project's description, which may be empty */
  description: string;
  /** The ID of the project that this project was duplicated from, if it is a copy, until that project is purged. It may be in the trash, or one that the user cannot see. */
  duplicated_from?: string;
  /** Where the game starts: the entry board, and the node on it */
  entry: ProjectEntry;
  /** The host functions that the project declares, which its expressions call and the game registers (PRD FR-EXPR-05), sorted by name, absent for none, and from the projects of a list, whichever they declare */
  functions?: Array<HostFunction>;
  /** When a project in the trash is deleted for good, after which it cannot be restored */
  hard_delete_after?: string;
  /** The project's ID */
  id: string;
  /** The project's name */
  name: string;
  /** The least role that may publish the project's snapshots: editor, or admin once raised (PRD FR-SNAP-01 AC3) */
  publish_min_role: "editor" | "admin";
  /** The project's revision, which every change of its name, description, settings, archiving, or deletion increments, and which a change expects with expected_rev */
  rev: number;
  /** The role that the signed-in user acts with on the project: their grant on it, or else their role in its workspace, or owner for an instance admin when STORYCREEP_INSTANCE_ADMIN_ACCESS is on (PRD §5.5) */
  role: "owner" | "admin" | "editor" | "commenter" | "viewer";
  /** The sequence number of the project's latest operation, 0 before its first */
  seq: number;
  /** The project's slug, which the published format's manifest shows (PRD §6.5): derived from the project's name when it was created, and changed only when it is changed itself, never when the project is renamed. Projects may share a slug. */
  slug: string;
  /** When the project last changed */
  updated_at: string;
  /** The ID of the project's workspace */
  workspace_id: string;
}

/** A command of the type project.change_function. */
export interface ProjectChangeFunctionCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ProjectChangeFunctionPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "project.change_function";
}

/** The payload of a command of the type project.change_function. */
export interface ProjectChangeFunctionPayload {
  /** The function as it is from then on, its name included. The expressions that call it are checked against it: one that calls it by a name that it no longer has, or otherwise than it now takes, does not compile, which the validation reports, and no expression is rewritten. */
  function: HostFunction;
  /** The name of the function that changes, as the project declares it */
  name: string;
}

export interface ProjectChanges {
  /** The changes of the component types' attribute definitions, sorted by ID, [] for none. */
  attributes: Array<EntityChange>;
  /** The changes of the component types, sorted by ID, [] for none. */
  componentTypes: Array<EntityChange>;
  /** The changes of the components, sorted by ID, [] for none. */
  components: Array<EntityChange>;
  /** The changes of the project's own fields, its name and slug, as its manifest has them, and its entry, its signals, and each host function that it declares, as its settings have them, sorted by field, the functions by their names, [] for none. */
  fields: Array<FieldChange>;
  /** How many changes of the project's variables, component types, attribute definitions, and components were left out to size the diff, 0 for none. */
  omitted: number;
  /** The changes of the variables, global and of each board, sorted by ID, [] for none. */
  variables: Array<EntityChange>;
}

/** A command of the type project.delete. Only a session may apply it: a batch with it that an API token sends is refused with 403 session_required, whatever the token's scopes (PRD FR-AUTH-04). */
export interface ProjectDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ProjectDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "project.delete";
}

/** A command of the type project.delete_function. */
export interface ProjectDeleteFunctionCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ProjectDeleteFunctionPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "project.delete_function";
}

/** The payload of a command of the type project.delete_function. */
export interface ProjectDeleteFunctionPayload {
  /** The name of the function that the project declares no more, though expressions call it: they do not compile then, which the validation reports */
  name: string;
}

/** The payload of a command of the type project.delete. */
export type ProjectDeletePayload = Record<string, never>;

/** A command of the type project.describe. */
export interface ProjectDescribeCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ProjectDescribePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "project.describe";
}

/** The payload of a command of the type project.describe. */
export interface ProjectDescribePayload {
  /** The project's new description, of at most 2000 characters, which may be empty, without white space around it, and without control characters but line feeds and tabs */
  description: string;
}

export interface ProjectEntry {
  /** The ID of the project's entry board, if it has one */
  board_id?: string;
  /** The ID of the entry node on the entry board, if it has one */
  node_id?: string;
}

export interface ProjectImportBody {
  /** The size of every chunk but the last. */
  chunk_bytes: number;
  /** How many chunks the upload has. */
  chunk_count: number;
  /** When the import was asked for. */
  created_at: string;
  /** When the import is deleted, with what is left of its upload. The project stays. */
  expires_at: string;
  /** Why a failed import was refused. Nothing of the archive was imported. */
  failure?: ProjectImportFailure;
  /** The archive's file name. */
  file_name: string;
  /** When it ended. */
  finished_at?: string;
  /** The import's ID, a job's. */
  id: string;
  /** auto keeps the archive's IDs unless one is in use on this instance, and remap gives everything fresh IDs. */
  id_policy: "auto" | "remap";
  /** What the import is doing: upload, queued, checking, verifying, assets, writing, done, or failed. */
  phase: string;
  /** How much of the phase is done. */
  progress_done: number;
  /** How much of it there is, or 0 where it is not counted. */
  progress_total: number;
  /** The project that a ready import created, unless it has been purged since. */
  project_id?: string;
  /** The indexes of the chunks that are stored, while the import is uploading, for a client to resume from. */
  received_chunks: Array<number>;
  /** What a ready import did. */
  report?: ProjectImportReport;
  /** The archive's size. */
  size_bytes: number;
  /** Where the import is: uploading, which takes chunks; queued, whose upload is whole; importing; ready, with a report; or failed, with why. */
  status: "uploading" | "queued" | "importing" | "ready" | "failed";
  /** The workspace that it imports into. */
  workspace_id: string;
}

export interface ProjectImportFailure {
  /** The check that failed, as hashes, content_hash, schema, references_and_asts, or ast_version for a release. */
  check?: string;
  /** What failed: archive_invalid (not an archive that the import's guards take), format_unsupported (a format or a version that this server does not read), schema_invalid, section_unsupported (a section that this server cannot import, which section names), content_invalid, release_invalid (a release that fails its verification, which version and check name), asset_invalid, workspace_limit, forbidden, canceled, expired, or internal. */
  code: string;
  /** More about it, in English, for a log or a support request. */
  detail?: string;
  /** The section of the archive that is at fault, if one is. */
  section?: string;
  /** The version of the release that is at fault, if one is. */
  version?: string;
}

export interface ProjectImportReport {
  /** How many canvas annotations it imported, frames and notes. None for an import of before they were. */
  annotations: number;
  /** How many assets it imported. */
  assets: number;
  /** How many boards it imported. */
  boards: number;
  /** How many comments it imported. */
  comments: number;
  /** How many components it imported. */
  components: number;
  /** How many of the people whom the archive names are not members of the workspace, and are shown as imported users, with the display names from the archive. */
  imported_users: number;
  /** How many references to assets it could not keep, as the archive holds no assets. */
  missing_assets: number;
  /** How many nodes it imported. */
  nodes: number;
  /** How many play states it imported. */
  play_states: number;
  /** The ID policy that was applied: preserve kept the archive's IDs, and remap gave everything fresh ones, as at least one was in use on this instance, or it was asked for (PRD §5.2). It says nothing else of what is on the instance. */
  policy: "preserve" | "remap";
  /** The new project's ID. */
  project_id: string;
  /** The new project's name. */
  project_name: string;
  /** How many quests it imported, each with its tasks. None for an import of before they were. */
  quests: number;
  /** How many releases it imported, each verified. */
  releases: number;
  /** How many variables it imported. */
  variables: number;
}

/** A command of the type project.rename. */
export interface ProjectRenameCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ProjectRenamePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "project.rename";
}

/** The payload of a command of the type project.rename. */
export interface ProjectRenamePayload {
  /** The project's new name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them */
  name: string;
}

/** A command of the type project.restore. Only a session may apply it: a batch with it that an API token sends is refused with 403 session_required, whatever the token's scopes (PRD FR-AUTH-04). */
export interface ProjectRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ProjectRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "project.restore";
}

/** The payload of a command of the type project.restore. */
export type ProjectRestorePayload = Record<string, never>;

/** A command of the type project.set_slug. */
export interface ProjectSetSlugCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ProjectSetSlugPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "project.set_slug";
}

/** The payload of a command of the type project.set_slug. */
export interface ProjectSetSlugPayload {
  /** The project's new slug: groups of lowercase ASCII letters and digits joined by single hyphens, as harbour, of at most 64 characters, that is not a name that Windows reserves for a device, such as con or com1. A slug that is not one is answered with 422 slug_invalid. */
  slug: string;
}

export interface ProjectStatistics {
  /** The project's boards that are not in its trash, each with its statistics, which add up to the project's, in the order of their IDs */
  boards: Array<BoardStatistics>;
  /** How many characters its texts have, white space among them, as code points: of what their authors wrote, a mention counting as its component's name and a value reference as its name in braces, as words says, but not the line breaks between paragraphs, list items, and lines, nor the bullets, numbers, and indentation of list items. */
  characters: number;
  /** How many choices it has: the connections that leave an element that is not an ending (PRD §5.8.5). */
  choices: number;
  /** Whether every text that it adds up has been counted by this version of the server. A text that predates the statistics is counted by a job that runs as the server starts and then every hour, and until it has, its words and characters are not among these; a text that an older version counted, which the job counts again once a newer version counts otherwise, is among them as that version counted it. */
  complete: boolean;
  /** How many conditions it has that are written: of the connections that leave its nodes, and of its branches' outputs, but for an output's that is empty, as a new output's is until it is written. A condition of white space alone is written, one that does not compile, as the validation reports it. */
  conditions: number;
  /** How many nodes it has, of every type */
  nodes: number;
  /** The project's operation sequence as of the draft that the statistics were read of, the seq of the last batch that they hold */
  seq: number;
  /** How many words its texts have: an element's text and the labels of the connections that leave a node. A word is a run of characters between white space with at least one letter or number among them, a mention counting as its component's name and a value reference as its name in braces, as PRD FR-TEXT-05 and FR-TEXT-06 define them. A value reference's name is its keys, a variable's, or a component's and its attribute's joined by a dot, without the global. or cmp. that an expression writes where one key shadows another. */
  words: number;
}

/** A command of the type project.unarchive. */
export interface ProjectUnarchiveCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ProjectUnarchivePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "project.unarchive";
}

/** The payload of a command of the type project.unarchive. */
export type ProjectUnarchivePayload = Record<string, never>;

/** A command of the type project.update_settings. */
export interface ProjectUpdateSettingsCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ProjectUpdateSettingsPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "project.update_settings";
}

/** The payload of a command of the type project.update_settings. */
export interface ProjectUpdateSettingsPayload {
  /** The locale of the project's text, as a BCP 47 tag of a language in its canonical form, such as en or cs-CZ */
  default_locale?: string;
  /** The project's entry, which replaces its entry: without a board, the project has none. A board other than the entry's is one of the project's boards, in its trash or not, and a node, unless the entry keeps both its board and its node, is a node of that board, in the project's trash or not, or the command is answered with 422 validation_failed. Without a node, the flow starts at the board's entry node. */
  entry?: ProjectEntry;
  /** The least role that may publish the project's snapshots */
  publish_min_role?: "editor" | "admin";
}

export interface Proposal {
  /** The newest version of the project's snapshots that are building or ready, if it has any, which a new snapshot's version must be greater than */
  latest_version?: string;
  /** The proposed version: a patch bump of the newest version of the project's snapshots that are building or ready, or 0.1.0 for a project that has none. Its author may publish another that is greater than the newest. */
  version: string;
}

export interface PublishInputBody {
  /** The seq of the validation report that the author validated, GET /api/v1/projects/{project_id}/validation's, which may not be past the project's operation sequence */
  acknowledged_seq: number;
  /** The warnings of that report that the author acknowledged, each by its code, its entity, its field, and its target, as the report's finding has them. Publishing needs every warning of the draft that is not muted acknowledged. The snapshot keeps those that name a warning of the draft as the publish gate validates it, each once. */
  acknowledged_warnings?: Array<Acknowledgement> | null;
  /** The snapshot's changelog note, of 1 to 2,000 characters, not all of them blank, without white space around it, its line breaks as line feeds, which the snapshot's manifest holds too (PRD FR-SNAP-01) */
  note: string;
  /** The snapshot's version, MAJOR.MINOR.PATCH, each a number from 0 to 999,999,999 without a leading zero, which must be greater than every version of the project's snapshots that are building or ready. GET /api/v1/projects/{project_id}/snapshots/next-version proposes one. */
  version: string;
}

export interface Quest {
  /** Whether the quest completes once all of its tasks that are not optional are done (PRD FR-QUEST-05), rather than only when a script completes it */
  completes_itself: boolean;
  /** When the quest was created */
  created_at: string;
  /** When the quest went to the project's trash, if it is there */
  deleted_at?: string;
  /** The quest's description, which a player reads, a rich-text document (PRD FR-TEXT-01), which may show a global variable's and a runtime attribute's value, and mention a component. It belongs to no board, so a board's variable that it shows is a validation error, ref_dangling (PRD FR-DEP-03). */
  description: RichTextDoc;
  /** The ID of the folder of quests that the quest is in, if it is in one, or none for a quest at the top */
  folder_id?: string;
  /** The quest's ID */
  id: string;
  /** The quest's key: an identifier of the expression language (PRD §5.8.1), unique among the project's quests that are not in its trash, and apart from the keys of its variables and its components. A change of the quest's name leaves it as it is. */
  key: string;
  /** The quest's name, which a player reads, as The ferryman's debt */
  name: string;
  /** The quest's place among the folders and quests of its folder, or of the top: they are ordered by their order, compared by its bytes, then by their IDs without the prefix, qst_ or fld_, compared by their bytes too (package orderkey) */
  order: string;
  /** The ID of the quest's project */
  project_id: string;
  /** The quest's revision, which every change of it increments, and which a change expects with expected_rev. A change of one of its tasks changes the task's revision, not the quest's. */
  rev: number;
  /** The quest's tasks that are not in the project's trash, or, of a quest that is there, those that went there with it, which restoring it brings back, in their order: by their order, compared by its bytes, then by their IDs without the prefix, tsk_, compared by their bytes too (package orderkey) */
  tasks: Array<QuestTask>;
  /** When the quest last changed */
  updated_at: string;
}

/** A command of the type quest.create. */
export interface QuestCreateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestCreatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest.create";
}

/** The payload of a command of the type quest.create. */
export interface QuestCreatePayload {
  /** Whether the quest completes once all of its tasks that are not optional are done (PRD FR-QUEST-05), rather than only when a script completes it. Without it, true. */
  completes_itself?: boolean;
  /** The quest's description, which a player reads, a rich-text document (PRD FR-TEXT-01), which may show a global variable's and a runtime attribute's value, and mention a component. A board's variable that it shows is stored, and is a validation error, ref_dangling, since a quest belongs to no board (PRD FR-QUEST-01, FR-DEP-03). Without it, an empty paragraph. */
  description?: RichTextDoc;
  /** The ID of the folder of quests that the quest goes into, which is not deleted. Without it, the quest goes at the top. */
  folder_id?: string;
  /** The new quest's ID, a qst_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2). A project has at most 500 quests that are not in its trash, and one more is answered with 422 validation_failed. */
  id: string;
  /** The quest's key: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as ferrymans_debt, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other quest of the project has, of those that are not in its trash, which is answered with 409 key_taken. A variable, a component, and a task may have the same key. Without it, the key is derived from the name, as a component's is (PRD FR-COMP-02): its letters and digits in lowercase ASCII, without their accents, each run of other characters an underscore, with an underscore before it if it starts with a digit, or quest for a name without them, and with _2, _3, and so on after it if another quest of the project that is not in its trash has it, or it is a reserved word. */
  key?: string;
  /** The quest's name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them */
  name: string;
  /** The quest's place among the children of its folder, or of the top. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the children by its bytes, and those with the same key by their IDs without the prefix, qst_ or fld_, compared by their bytes too: pick one between the keys of the children that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the quest goes after the last child. */
  order?: string;
}

/** A command of the type quest.delete. */
export interface QuestDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest.delete";
}

/** The payload of a command of the type quest.delete. */
export interface QuestDeletePayload {
  /** The quest's ID */
  id: string;
}

/** A command of the type quest.describe. */
export interface QuestDescribeCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestDescribePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest.describe";
}

/** The payload of a command of the type quest.describe. */
export interface QuestDescribePayload {
  /** The quest's new description, which a player reads, a rich-text document (PRD FR-TEXT-01), which may show a global variable's and a runtime attribute's value, and mention a component. A board's variable that it shows is stored, and is a validation error, ref_dangling, since a quest belongs to no board (PRD FR-QUEST-01, FR-DEP-03). It may be an empty paragraph. */
  description: RichTextDoc;
  /** The quest's ID */
  id: string;
}

/** A command of the type quest.move. */
export interface QuestMoveCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestMovePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest.move";
}

/** The payload of a command of the type quest.move. */
export interface QuestMovePayload {
  /** The ID of the folder of quests that the quest goes into, which is not deleted. Without it, the quest goes to the top. */
  folder_id?: string;
  /** The quest's ID */
  id: string;
  /** The quest's place among the children of its folder, or of the top. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the children by its bytes, and those with the same key by their IDs without the prefix, qst_ or fld_, compared by their bytes too: pick one between the keys of the children that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the quest goes after the last child, or stays where it is if it is the last child of the folder already that is not deleted. */
  order?: string;
}

/** A command of the type quest.rename. */
export interface QuestRenameCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestRenamePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest.rename";
}

/** The payload of a command of the type quest.rename. */
export interface QuestRenamePayload {
  /** The quest's ID */
  id: string;
  /** The quest's new name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them. Its key stays as it is. */
  name: string;
}

/** A command of the type quest.restore. */
export interface QuestRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest.restore";
}

/** The payload of a command of the type quest.restore. */
export interface QuestRestorePayload {
  /** The quest's ID */
  id: string;
}

/** A command of the type quest.set_completes_itself. */
export interface QuestSetCompletesItselfCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestSetCompletesItselfPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest.set_completes_itself";
}

/** The payload of a command of the type quest.set_completes_itself. */
export interface QuestSetCompletesItselfPayload {
  /** Whether the quest completes once all of its tasks that are not optional are done (PRD FR-QUEST-05), rather than only when a script completes it */
  completes_itself: boolean;
  /** The quest's ID */
  id: string;
}

/** A command of the type quest.set_key. */
export interface QuestSetKeyCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestSetKeyPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest.set_key";
}

/** The payload of a command of the type quest.set_key. */
export interface QuestSetKeyPayload {
  /** The quest's ID */
  id: string;
  /** The quest's new key: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as ferrymans_debt, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other quest of the project has, of those that are not in its trash, which is answered with 409 key_taken. The quest keeps its ID. */
  key: string;
}

export interface QuestSummary {
  /** Whether the quest completes once all of its tasks that are not optional are done (PRD FR-QUEST-05), rather than only when a script completes it */
  completes_itself: boolean;
  /** When the quest was created */
  created_at: string;
  /** When the quest went to the project's trash, if it is there */
  deleted_at?: string;
  /** The ID of the folder of quests that the quest is in, if it is in one, or none for a quest at the top */
  folder_id?: string;
  /** The quest's ID */
  id: string;
  /** The quest's key: an identifier of the expression language (PRD §5.8.1), unique among the project's quests that are not in its trash, and apart from the keys of its variables and its components. A change of the quest's name leaves it as it is. */
  key: string;
  /** The quest's name, which a player reads, as The ferryman's debt */
  name: string;
  /** The quest's place among the folders and quests of its folder, or of the top: they are ordered by their order, compared by its bytes, then by their IDs without the prefix, qst_ or fld_, compared by their bytes too (package orderkey) */
  order: string;
  /** The ID of the quest's project */
  project_id: string;
  /** The quest's revision, which every change of it increments, and which a change expects with expected_rev. A change of one of its tasks changes the task's revision, not the quest's. */
  rev: number;
  /** The quest's tasks that are not in the project's trash, or, of a quest that is there, those that went there with it, which restoring it brings back, in their order: by their order, compared by its bytes, then by their IDs without the prefix, tsk_, compared by their bytes too (package orderkey) */
  tasks: Array<QuestTask>;
  /** When the quest last changed */
  updated_at: string;
}

export interface QuestTask {
  /** When the task was created */
  created_at: string;
  /** When the task went to the project's trash, if it is there: when it was deleted, or, if it was not, but its quest is in the trash, with which it is in the trash too, when the quest was deleted */
  deleted_at?: string;
  /** The task's ID */
  id: string;
  /** The task's key: an identifier of the expression language (PRD §5.8.1), unique among its quest's tasks that are not in the project's trash. A change of the task's name leaves it as it is. */
  key: string;
  /** The task's name, which a player reads, as Find the oar */
  name: string;
  /** Whether the quest completes itself without the task (PRD FR-QUEST-05) */
  optional: boolean;
  /** The task's place among its quest's: they are ordered by their order, compared by its bytes, then by their IDs without the prefix, tsk_, compared by their bytes too (package orderkey) */
  order: string;
  /** The ID of the task's quest, which is fixed once the task is created */
  quest_id: string;
  /** The task's revision, which every change of it increments, and which a change expects with expected_rev */
  rev: number;
  /** When the task last changed */
  updated_at: string;
}

/** A command of the type quest_task.create. */
export interface QuestTaskCreateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestTaskCreatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest_task.create";
}

/** The payload of a command of the type quest_task.create. */
export interface QuestTaskCreatePayload {
  /** The new task's ID, a tsk_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2) */
  id: string;
  /** The task's key: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as find_the_oar, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other task of the quest has, of those that are not in the project's trash, which is answered with 409 key_taken. A task of another quest may have the same key. Without it, the key is derived from the name, as a component's is (PRD FR-COMP-02): its letters and digits in lowercase ASCII, without their accents, each run of other characters an underscore, with an underscore before it if it starts with a digit, or task for a name without them, and with _2, _3, and so on after it if another task of the quest that is not in the project's trash has it, or it is a reserved word. */
  key?: string;
  /** The task's name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them */
  name: string;
  /** Whether the quest completes itself without the task (PRD FR-QUEST-05). Without it, false. */
  optional?: boolean;
  /** The task's place among its quest's. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the tasks by its bytes, and those with the same key by their IDs without the prefix, tsk_, compared by their bytes too: pick one between the keys of the tasks that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the task goes after the quest's last. */
  order?: string;
  /** The ID of the quest that the task is added to, which is not in the project's trash, which has fewer than 50 tasks that are not, and which is fixed once the task is created */
  quest_id: string;
}

/** A command of the type quest_task.delete. */
export interface QuestTaskDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestTaskDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest_task.delete";
}

/** The payload of a command of the type quest_task.delete. */
export interface QuestTaskDeletePayload {
  /** The task's ID */
  id: string;
}

/** A command of the type quest_task.move. */
export interface QuestTaskMoveCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestTaskMovePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest_task.move";
}

/** The payload of a command of the type quest_task.move. */
export interface QuestTaskMovePayload {
  /** The task's ID */
  id: string;
  /** The task's place among its quest's. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the tasks by its bytes, and those with the same key by their IDs without the prefix, tsk_, compared by their bytes too: pick one between the keys of the tasks that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the task goes after the quest's last, or stays where it is if it is the last already that is not deleted. */
  order?: string;
}

/** A command of the type quest_task.rename. */
export interface QuestTaskRenameCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestTaskRenamePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest_task.rename";
}

/** The payload of a command of the type quest_task.rename. */
export interface QuestTaskRenamePayload {
  /** The task's ID */
  id: string;
  /** The task's new name, of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, and line separators among them. Its key stays as it is. */
  name: string;
}

/** A command of the type quest_task.restore. */
export interface QuestTaskRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestTaskRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest_task.restore";
}

/** The payload of a command of the type quest_task.restore. */
export interface QuestTaskRestorePayload {
  /** The task's ID */
  id: string;
}

/** A command of the type quest_task.set_key. */
export interface QuestTaskSetKeyCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestTaskSetKeyPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest_task.set_key";
}

/** The payload of a command of the type quest_task.set_key. */
export interface QuestTaskSetKeyPayload {
  /** The task's ID */
  id: string;
  /** The task's new key: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as find_the_oar, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other task of the quest has, of those that are not in the project's trash, which is answered with 409 key_taken. The task keeps its ID. */
  key: string;
}

/** A command of the type quest_task.set_optional. */
export interface QuestTaskSetOptionalCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: QuestTaskSetOptionalPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "quest_task.set_optional";
}

/** The payload of a command of the type quest_task.set_optional. */
export interface QuestTaskSetOptionalPayload {
  /** The task's ID */
  id: string;
  /** Whether the quest completes itself without the task (PRD FR-QUEST-05) */
  optional: boolean;
}

export interface ReadAllBody {
  /** The ID of the newest notification that the client shows, as the first of the list's first page: it and every notification of the account made before it are marked read, so that one that arrived after the client read the list stays unread, but for one of another project's batch that applied before through's and committed after the list was read */
  through: string;
}

export interface RecoveryCodesBody {
  /** The account's 10 new recovery codes, in place of the ones that it had, used ones too; the server keeps only their hashes, so they are shown here alone, once */
  recovery_codes: Array<string>;
  /** The account's two-factor authentication now */
  two_factor: TwoFactorBody;
}

export interface RegisterBody {
  /** The name that other people see, of 1 to 100 characters, not all of them blank, and without control characters, bidirectional controls and line separators among them. White space around it is removed. */
  display_name: string;
  /** The account's email address, which signs in: an address alone, as jo@example.com, of at most 254 bytes, without spaces or characters that are not printed. Addresses compare without regard to case or to how their characters are composed. */
  email: string;
  /** The password: at least 12 characters, and not one of the most common passwords, or the answer is weak_password. */
  password: string;
}

export interface RegisterWithInviteBody {
  /** The name that other people see, as for POST /api/v1/auth/register */
  display_name: string;
  /** The account's email address, as for POST /api/v1/auth/register. An invitation to an address takes only that address, as citext compares them, and the address is the invitation's when this is left out; a link invitation needs one. */
  email?: string;
  /** The password, as for POST /api/v1/auth/register */
  password: string;
  /** The token of the invitation's link: what follows token= in the fragment of the URL that the link opens */
  token: string;
}

export interface RenameSite {
  /** The ID of the site's board */
  board_id: string;
  /** The name of the site's board */
  board_name: string;
  /** The ID of the output of a branch output's condition */
  branch_output_id?: string;
  /** The ID of the connection of a connection's condition or on-traverse script */
  connection_id?: string;
  /** Whether the site is in the project's trash, with its owner, its node, or its board, which the rename rewrites all the same, so that restoring it brings back what names what it named */
  in_trash: boolean;
  /** The names that the rename rewrites of the list's kind, in the order of the source */
  names: Array<RenamedName> | null;
  /** The ID of the site's node: the node of its script, the node that its connection leaves, or its output's branch */
  node_id: string;
  /** The title of the site's node, which may be empty */
  node_title: string;
  /** The expression's source as the rename rewrites it, with every name that it rewrites, of either list */
  rewritten: string;
  /** What the site is: a node's on-enter or on-exit script, a connection's condition or on-traverse script, or a branch output's condition */
  site: "node_on_enter" | "node_on_exit" | "connection_condition" | "connection_on_traverse" | "branch_output_condition";
  /** The expression's source as it is */
  source: string;
  /** Whether the source rewritten has more than 16384 characters, the most that a source has: the rename is then answered with 422 validation_failed at its key, and writes nothing, until the expression is shortened or a shorter key is chosen, so that a rename of whose sites, of either list, one is too long does not apply */
  too_long: boolean;
}

export interface RenamedName {
  /** The offset of the character after the name's last, counted in code points from 0 */
  end: number;
  /** The name as the source writes it */
  from: string;
  /** The ID of what the name names, before the rename and after it: the renamed variable's or component's, the component's whose attribute of the renamed definition it names, or, for a qualified name, the other variable's or component's whose name the new key would take */
  ref: string;
  /** The offset of the name's first character in the source as it is, counted in code points from 0 */
  start: number;
  /** The name as the rename writes it */
  to: string;
}

export interface Report {
  /** How many findings the report holds of each severity, of those that are not muted, and how many are muted */
  counts: Counts;
  /** The findings that are not muted: the errors, then the warnings, then the infos, each severity's in the order of the rules' codes, as PRD FR-DEP-03 lists them, and each code's in the order of their boards, their nodes, their entities, their fields, and what they name */
  findings: Array<Finding>;
  /** The findings that are muted, each with its mute, in the order of findings. Only a warning or an info is ever muted. */
  muted: Array<Finding>;
  /** The project's operation sequence as of the draft that the report validated, the seq of the last batch that it holds, which publishing names as the state that its author validated (PRD FR-DEP-04) */
  seq: number;
}

export interface ResetPasswordBody {
  /** The new password: at least 12 characters, and not one of the most common passwords, or the answer is weak_password */
  new_password: string;
  /** The token of the link that resets the password: what follows token= in the fragment of the URL that the link opens */
  token: string;
}

export interface RestoredAccountBody {
  /** The account's email address, which its user signs in with */
  email: string;
  /** The workspaces that were deleted with the account, which are restored with it, one that an instance admin suspended as suspended, which no member reaches until an instance admin lifts the suspension, in the order of their IDs */
  workspaces: Array<WorkspaceRefBody> | null;
}

export interface Result {
  /** The ID of the entity's board: a node's, a connection's, or a board variable's, or a comment's target's, which may be the board itself. A global variable, a component, and a quest have none, and nor does a comment on a global variable. */
  board_id?: string;
  /** The name of the entity's board, which a result has exactly when it has board_id */
  board_name?: string;
  /** The entity's ID */
  id: string;
  /** The ID of the node that a client opens the result by: a node's own, the node that a connection leaves, or a comment's target's, a node target's own or the node that a connection target leaves. A variable, a component, and a quest have none, and nor does a comment on a board or a variable. */
  node_id?: string;
  /** The title of the result's node, which may be empty, and which a result has exactly when it has node_id */
  node_title?: string;
  /** Some of the first 10,000 characters of the entity's body, in parts, with the words that match a word of the query marked: from such a word on, up to 35 words, or, where fewer than 15 are left from it, up to 35 words that end those characters, the last of which may be a word that they cut; or else, where they hold no word that the query matched, as where it matched only the title, or only words of the body past them, the body's first 15 words, without a mark. A body of at most 15 words is whole. The body is a node's text, a connection's label, a variable's description, a component's key, description, and values of text, each on a line of its own, a comment's body, or a quest's key, description, and tasks' names and keys, each on a line of its own. An empty body has no part. */
  snippet: Array<Span>;
  /** The ID of the target of a comment's thread, which a result has exactly when it has target_type */
  target_id?: string;
  /** The kind of the target of a comment's thread, by which a client opens the thread: a node, a connection, a board, or a variable. Only a comment has one. */
  target_type?: "node" | "connection" | "board" | "variable";
  /** The entity's title, whole, in parts, with the words that match a word of the query marked: a node's title, a variable's key, or a component's or a quest's name. A connection and a comment have none, and an empty title no part. */
  title: Array<Span>;
  /** The kind of the entity: a node, a connection, a variable, a component, a comment, or a quest */
  type: "node" | "connection" | "variable" | "component" | "comment" | "quest";
}

export interface RetentionBody {
  /** How many days of 24 hours the instance keeps an entry of its audit log, the workspace's among them, which STORYCREEP_AUDIT_RETENTION_DAYS sets, and the workspace cannot change. */
  audit_log_days: number;
  /** How many hours the idempotency record of a batch of commands is kept, from when it was answered, during which a batch sent again is answered as it was (FR-API-03). 24 unless the workspace sets it. */
  idempotency_hours: number;
  /** How many days of 24 hours an operation of a project's operation log is kept, from when its batch applied, before the compaction drops it, keeping of each entity that it changed a summary of its history: how many dropped batches changed it, and the first and the last of them, with when and by whom. A dropped operation is no longer sent to a client that catches up on the log, and a batch of it sent again is answered without its undo. Its commands are still recognised as applied (FR-API-03). 180 unless the workspace sets it. */
  operation_log_days: number;
  /** How many days of 24 hours what is deleted stays in its trash, a project's (GET /api/v1/projects/{project_id}/trash) or the workspace's (GET /api/v1/workspaces/{workspace_id}/trash), from its deletion, before the purge deletes it for good. A change applies to what is in the trash already. 30 unless the workspace sets it. */
  trash_days: number;
}

export interface RevokedBody {
  /** How many sessions were revoked */
  revoked: number;
}

/** A component type's attribute definition's ID. */
export type RichTextAttributeId = string;

export type RichTextBlock = RichTextParagraph | RichTextList;

/** Bold. */
export interface RichTextBold {
  type: "bold";
}

/** Inline code. */
export interface RichTextCode {
  type: "code";
}

/** A component's ID. */
export type RichTextComponentId = string;

/** The number of digits after the point that a number is shown with, rounded half away from zero. A value that is not a number is shown as it is. */
export type RichTextDecimals = number;

/** A document: its blocks, at least one. The editor's empty document is one empty paragraph. */
export interface RichTextDoc {
  content: Array<RichTextBlock>;
  type: "doc";
}

/** A line break within a paragraph. */
export interface RichTextHardBreak {
  marks?: RichTextMarks;
  type: "hardBreak";
}

export type RichTextInline = RichTextText | RichTextHardBreak | RichTextMention | RichTextMemberMention | RichTextValueRef;

/** Italic. */
export interface RichTextItalic {
  type: "italic";
}

/** A link to an absolute http or https URL with a host, without white space, or a mailto URL of one address and nothing else. */
export interface RichTextLink {
  attrs: {
    href: string;
  };
  type: "link";
}

/** A list, bulleted (bulletList) or numbered (orderedList), of at least one item. Lists nest at most 5 deep, which the server checks beyond this schema. */
export interface RichTextList {
  /** An orderedList's attributes. A bulletList has none, which the server checks beyond this schema. */
  attrs?: {
    /** The number of the first item, 1 when it is not given. */
    start?: number;
  };
  content: Array<RichTextListItem>;
  type: "bulletList" | "orderedList";
}

/** A list item: a paragraph, then any paragraphs and lists. That it starts with a paragraph is checked by the server, beyond this schema. */
export interface RichTextListItem {
  content: Array<RichTextBlock>;
  type: "listItem";
}

/** The marks of an inline node, each at most once, which the server checks beyond this schema. The code mark is not combined with another. */
export type RichTextMarks = Array<RichTextBold | RichTextCode | RichTextItalic | RichTextLink | RichTextStrike>;

/** A mention of a member of the project, a user who reads it, which a client shows as @ and the member's display name, and which tells the member of the comment. Only a comment's body holds one, which the server checks beyond this schema, and nothing is derived of it: it is no word of the text. */
export interface RichTextMemberMention {
  attrs: {
    id: RichTextUserId;
  };
  marks?: RichTextMarks;
  type: "memberMention";
}

/** A mention of a component, which the text shows by the component's name. */
export interface RichTextMention {
  attrs: {
    id: RichTextComponentId;
  };
  marks?: RichTextMarks;
  type: "mention";
}

/** A paragraph, which may be empty. */
export interface RichTextParagraph {
  content?: Array<RichTextInline>;
  type: "paragraph";
}

/** Strikethrough. */
export interface RichTextStrike {
  type: "strike";
}

/** Text, without control characters but tabs, or line and paragraph separators: a line break is a hardBreak, and a paragraph a paragraph. Nor does it hold bidirectional controls, as U+202E, which the server checks beyond this schema. A document's texts hold at most 100,000 characters together. */
export interface RichTextText {
  marks?: RichTextMarks;
  text: string;
  type: "text";
}

/** A user's ID. */
export type RichTextUserId = string;

/** A reference to a value, which the text shows as the runtime renders it: a variable's, or a runtime attribute's of a component. */
export interface RichTextValueRef {
  attrs: {
    decimals?: RichTextDecimals;
    ref: RichTextVariableId;
  } | {
    attribute: RichTextAttributeId;
    decimals?: RichTextDecimals;
    ref: RichTextComponentId;
  };
  marks?: RichTextMarks;
  type: "valueRef";
}

/** A variable's ID. */
export type RichTextVariableId = string;

export interface SaveState {
  /** The values of the components' runtime attributes, by the component's ID and the attribute definition's. */
  attributes: Record<string, Record<string, boolean | number | string>>;
  /** Where the flow is. Without it, the flow has not started. */
  cursor?: Cursor;
  projectId: string;
  /** The version of the published format of the snapshot that the state was saved against. */
  schemaVersion: number;
  /** The snapshot that the state was saved against, a release, which is there exactly when snapshotVersion is. Without them, the state was saved against a draft (PRD §7.8). */
  snapshotId?: string;
  /** The release's version, which is there exactly when snapshotId is. Without them, the state was saved against a draft. */
  snapshotVersion?: string;
  /** The version of the save-state format, 1, which a runtime of an older one refuses (PRD §8.5). */
  stateVersion: 1;
  /** The values of the variables, global and of each board, by their IDs, each of its variable's type. */
  variables: Record<string, boolean | number | string>;
  /** How many times the flow has entered each node that it has entered, by the node's ID; a node that it has not entered has none. */
  visits: Record<string, number>;
}

export interface SchemaRange {
  /** The newest version */
  max: number;
  /** The oldest version */
  min: number;
}

export interface SessionBody {
  /** When its user signed in */
  created_at: string;
  /** Whether it is the session of the request */
  current: boolean;
  /** When it ends at the latest, however often it is used: STORYCREEP_SESSION_LIFETIME after its user signed in, or the lifetime in force when its user signed in, if that was shorter */
  expires_at: string;
  /** The session's ID */
  id: string;
  /** When it ends unless it is used before: STORYCREEP_SESSION_IDLE_TIMEOUT after its last use, or at expires_at if that is sooner */
  idle_expires_at: string;
  /** The IP address that its user signed in from: the address that the connection came from, or, if that is one of STORYCREEP_TRUSTED_PROXIES, the client's address that the proxies forwarded */
  ip?: string;
  /** When it was last used, to the minute */
  last_seen_at: string;
  /** The User-Agent header of the client that its user signed in with */
  user_agent?: string;
}

export interface SetGrantBody {
  /** The member's role on the project: admin, editor, commenter, or viewer. owner is a role of the workspace alone, and is answered with 400 owner_not_grantable. */
  role: "owner" | "admin" | "editor" | "commenter" | "viewer";
}

export interface SetupBody {
  /** The signup policy that the configuration sets, if it sets one, or else the one that setup records when the request names none: closed. */
  signup_policy: "closed" | "invite" | "open";
  /** Whether the configuration sets the signup policy, with STORYCREEP_SIGNUP, or because the instance is hosted, which then overrides the policy that setup records, for as long as it sets it. A setup screen offers no choice of policy then. */
  signup_policy_fixed: boolean;
  /** Whether the configuration sets the SMTP server, with STORYCREEP_SMTP_URL, which then overrides the one that setup records, for as long as it sets it. A setup screen asks for no SMTP server then. */
  smtp_fixed: boolean;
  /** Whether the configuration sets where the files of the assets are stored, with STORYCREEP_ASSET_STORAGE, which then overrides the bucket that setup records, for as long as it sets it. A setup screen asks for no bucket then. */
  storage_fixed: boolean;
}

export interface SetupOwnerBody {
  /** The owner's display name, as for POST /api/v1/auth/register */
  display_name: string;
  /** The owner's email address, which signs in, as for POST /api/v1/auth/register */
  email: string;
  /** The owner's password: at least 12 characters, and not one of the most common passwords, or the answer is weak_password. */
  password: string;
}

export interface SetupSMTPBody {
  /** The address that the instance's email comes from, alone or with a name, as Storycreep <noreply@example.com>, which the server must let it send from */
  from: string;
  /** The SMTP server's host name or IP address */
  host: string;
  /** The password that signs in to the server, with the username */
  password?: string;
  /** The SMTP server's port, as 587 for starttls or 465 for tls */
  port: number;
  /** How the connection is protected: tls, from its start; starttls, which the server must offer, before anything is sent; or none, for a relay on the same host or network, which then cannot sign in unless it is on localhost, 127.0.0.1, or ::1 */
  security: "tls" | "starttls" | "none";
  /** The username that signs in to the server, with PLAIN or LOGIN, with the password; without it, the server is not signed in to */
  username?: string;
}

export interface SetupStorageBody {
  /** The access key ID of the keys that read, write, list, and delete the bucket's objects */
  access_key_id: string;
  /** The bucket, which must exist: 3 to 63 lowercase letters, digits, dots, and hyphens */
  bucket: string;
  /** The host name or IP address of the S3-compatible object storage, as s3.eu-central-1.amazonaws.com, which the users' browsers must reach too, because they read the files through URLs of it that the server signs */
  host: string;
  /** The storage's port; without it, 443 for tls and 80 for none */
  port?: number;
  /** The bucket's region, as eu-central-1; without it, us-east-1, which MinIO and most S3-compatible storages take */
  region?: string;
  /** The secret key of those keys */
  secret_access_key: string;
  /** How the connection is protected: tls, HTTPS, which is the default, or none, plain HTTP, which the users' browsers read the files over too, for an instance that is itself served over plain HTTP, as on a local network */
  security?: "tls" | "none";
}

export interface SetupWorkspaceBody {
  /** The workspace's name, as for POST /api/v1/workspaces */
  name: string;
  /** The workspace's slug, as for POST /api/v1/workspaces, with the same errors. Without it, the slug is derived from the name. */
  slug?: string;
}

export interface ShortcutBinding {
  /** The place of the key, as KeyboardEvent.code names it, which the binding is matched by in place of what the key types, as Shift and 1 are whatever character a layout types with them: only the place of the digit of key, which is then that digit */
  code?: "Digit0" | "Digit1" | "Digit2" | "Digit3" | "Digit4" | "Digit5" | "Digit6" | "Digit7" | "Digit8" | "Digit9";
  /** Whether Ctrl is held with the key, on every platform; never false once stored, as mod */
  ctrl?: boolean;
  /** The key: a Latin letter from a to z, in lower case; a digit from 0 to 9; one other character, as + or ?, that is neither a letter of any script, nor a digit, nor white space, nor a control or format character; or ArrowLeft, ArrowRight, ArrowUp, ArrowDown, Escape, Enter, Delete, Backspace, ContextMenu, or F1 to F12, as KeyboardEvent.key names them */
  key: string;
  /** Whether Cmd on macOS, and Ctrl elsewhere, is held with the key; never false once stored, where a binding without it is one without the modifier */
  mod?: boolean;
  /** The platforms that the binding is a key of, each once, which are stored in the order of the enum; without it, every platform */
  platforms?: Array<"mac" | "windows" | "chromeos" | "linux">;
  /** Whether Shift is held with the key: held; any, for held or not, of a key that has a name, as Enter, alone; or, without it, not held. A binding of one other character, as + or ?, has none, as it is the character whichever a layout types it with, with Shift or without. The web app ignores a binding of one other character with shift, and one of a letter or a digit with any */
  shift?: "held" | "any";
}

export interface SignedInBody {
  /** The session's CSRF token: every request made with the session that changes something, with a method other than GET, HEAD, or OPTIONS, sends it in its X-CSRF-Token header, or is answered with 403 csrf_failed. It stays the same for as long as the session does, until changing the password gives the session a new one. */
  csrf_token: string;
  /** The session */
  session: SessionBody;
  /** The ID of the account that is signed in */
  user_id: string;
}

export interface Snapshot {
  /** The project's operation sequence of the validation report that its author acknowledged when they published it */
  acknowledged_seq: number;
  /** When its build ended, which a snapshot that is ready or failed has */
  built_at?: string;
  /** The hash of its content, which its manifest holds (PRD §7.3), the same for the same content, which a ready snapshot has */
  content_hash?: string;
  /** How many of each entity it holds, as its manifest counts them, which a ready snapshot has */
  counts?: EntityCounts;
  /** Why it failed, which a failed snapshot has, and no other: validation_failed, an error of its build's validation; validation_changed, a warning that its author did not acknowledge, of a draft that changed since the report that they acknowledged; or build_failed, a failure of the build itself */
  failure_code?: "validation_failed" | "validation_changed" | "build_failed";
  /** The snapshot's ID */
  id: string;
  /** Its changelog note, which its manifest holds too */
  note: string;
  /** The ID of the project that it is a snapshot of */
  project_id: string;
  /** When it was published, which its manifest names to the second */
  published_at: string;
  /** The ID of the user who published it, whom it no longer names once their account is deleted */
  published_by?: string;
  /** The display name of the user who published it, as it is now, which none of its files holds (PRD §6.2): a snapshot whose publisher's account is deleted has none, and a client shows it as a former member's */
  published_by_name?: string;
  /** The version of the published format that its files are of, which a ready snapshot has */
  schema_version?: number;
  /** The project's operation sequence as of the draft that its build read, validated, and serialized, of which its stored report and its files are (PRD FR-DEP-04 AC4), which a ready snapshot has, and a failed one whose build read the draft */
  source_seq?: number;
  /** Where it is in its lifecycle (PRD §7.3): building until its build ends, then ready, with its files, which never change, or failed, without files, kept as the record of the attempt, whose version is free again */
  status: "building" | "ready" | "failed";
  /** Its version, MAJOR.MINOR.PATCH, which its author chose (PRD FR-SNAP-01): unique among the project's snapshots that are building or ready, and greater than every version of them before it */
  version: string;
}

export interface Source {
  /** The owner's field that holds the expression: a node's on_enter or on_exit, a connection's condition or on_traverse, or a branch output's condition */
  field: "on_enter" | "on_exit" | "condition" | "on_traverse";
  /** The ID of the expression's owner: a node's, a connection's, or a branch output's */
  owner: string;
  /** The expression's source, of at most 16384 characters */
  source: string;
}

export interface Span {
  /** Whether the part is a word that the query matched, which a client highlights */
  match: boolean;
  /** The text of the part */
  text: string;
}

export interface StatusBody {
  /** ok for /healthz, and ready for /readyz */
  status: "ok" | "ready";
}

export interface Summary {
  /** The ID of the component's type, which is fixed once it is created */
  component_type_id: string;
  /** When the component was created */
  created_at: string;
  /** When the component went to the project's trash, if it is there */
  deleted_at?: string;
  /** The ID of the folder of components that the component is in, if it is in one, or none for a component at the top */
  folder_id?: string;
  /** The component's ID */
  id: string;
  /** The ID of the component's image, an asset of the project, or none */
  image_asset_id?: string;
  /** The component's key, by which expressions name it, as elara in elara.trust: an identifier of the expression language (PRD §5.8.1), unique among the project's components that are not in its trash. A change of the component's name leaves it as it is (PRD FR-COMP-02 AC2). */
  key: string;
  /** The component's name, as Elara */
  name: string;
  /** The component's place among the folders and components of its folder, or of the top: they are ordered by their order, compared by its bytes, then by their IDs without the prefix, cmp_ or fld_, compared by their bytes too (package orderkey) */
  order: string;
  /** The ID of the component's project */
  project_id: string;
  /** The component's revision, which every change of it increments, a change of one of its values or of the attribute definitions whose values it holds among them, and which a change expects with expected_rev */
  rev: number;
  /** When the component last changed */
  updated_at: string;
}

export interface Tag {
  /** How many of the project's nodes that are not in its trash have the tag, whatever its case */
  nodes: number;
  /** The tag, as the most of the nodes that have it write it, or, of the spellings that as many write, the first in the order of their bytes */
  tag: string;
}

export interface TagsBody {
  /** The tags, the most used first, then in the order of their folded spellings */
  items: Array<Tag>;
}

export interface Target {
  /** The ID of an attribute's definition */
  attribute_id?: string;
  /** Its ID: an attribute's is its component's */
  id: string;
  /** The type of what the finding names: an attribute is a component's, by the component and the attribute's definition */
  type: "board" | "node" | "connection" | "variable" | "component" | "attribute";
}

export interface TransferOwnershipBody {
  /** The workspace's slug, which confirms that the request means to hand this workspace's ownership over (PRD FR-TEN-06 AC1); another value is answered with 422 validation_failed, and changes nothing */
  confirm: string;
}

export interface TrashItemBody {
  /** When the entity was deleted to the trash */
  deleted_at: string;
  /** The entity's ID */
  id: string;
  /** What the entity is: a board, a node, a variable, a component, or a quest (PRD FR-PROJ-06). The command of its kind, as board.restore, restores it with its ID as id. */
  kind: "board" | "node" | "variable" | "component" | "quest";
  /** The entity's name, a node's title, which may be empty, or a variable's key */
  name: string;
  /** When the entity's time in the trash ends. The purge, which runs every hour, deletes it for good then; until it does, the entity can be restored. */
  purge_after: string;
}

export interface TwoFactorBody {
  /** Whether the account has an authenticator app set up, a code of which signing in needs after the password */
  enabled: boolean;
  /** When the account's authenticator app was set up; absent without one */
  enabled_at?: string;
  /** How many of the account's recovery codes have not been used, each of which signs in once in place of the app's code */
  recovery_codes_remaining: number;
}

export interface TwoFactorEnabledBody {
  /** The account's 10 new recovery codes, each of which signs in once in place of the app's code; the server keeps only their hashes, so they are shown here alone, once */
  recovery_codes: Array<string>;
  /** The session of the request, with its new CSRF token */
  session: SignedInBody;
  /** The account's two-factor authentication now */
  two_factor: TwoFactorBody;
}

export interface TwoFactorSetupBody {
  /** Until when POST /api/v1/auth/two-factor takes a code of the secret, an hour after the setup began */
  expires_at: string;
  /** The new authenticator's secret, in base32, which a user types into an authenticator app that cannot read a QR code. It is shown here alone, once */
  secret: string;
  /** The otpauth URI of the secret, which a QR code gives an authenticator app: codes of 6 digits, of HMAC-SHA-1, every 30 seconds (RFC 6238), under the issuer Storycreep and the account's email address */
  uri: string;
}

export interface Unconvertible {
  /** The component's ID */
  component_id: string;
  /** When the component went to the project's trash, if it is there: a retype converts the values of the components in the trash too */
  deleted_at?: string;
  /** The component's key */
  key: string;
  /** The component's name */
  name: string;
}

export interface UndoCommandBody {
  /** The revision that the command expects of each entity of a kind that its type touches that the batch's command that it undoes changed, by the entity's ID, as nd_…: the one that the batch left it at, so that the undo is refused with 409 revision_conflict, and applies nothing, if the entity has changed since. An entity that several of the batch's commands changed is expected by the command that undoes each of them, and one that a command whose undo is several commands changed by each of them whose type touches it, as each folder.delete of the undo of a restore expects every folder that the restore brought back, so that a part of the undo sent as a batch of its own, wherever the undo is split, expects every entity that it writes back. Empty for a command that expects none. */
  expected_rev: Record<string, number>;
  /** The command's payload, as the schema of its type's command in the endpoint's body describes it */
  payload: Record<string, unknown>;
  /** The command's type */
  type: string;
}

export interface UnreadBody {
  /** How many of the account's notifications that are shown are unread, across its workspaces */
  unread: number;
}

export interface UnreconnectedBody {
  /** The entity's ID, as a connection's, cn_…, the one kind of entity so far that a restoration leaves */
  id: string;
  /** The IDs of the entities in the project's trash that it refers to, which bring it back once they are restored too: of a connection, those of the node that it leaves, nd_…, the branch output that it leaves, bo_…, and the node that it enters, nd_…, that are in the trash, in that order */
  waiting_for: Array<string>;
}

export interface UpdateAccountBody {
  /** The locale that the user prefers, as a BCP 47 tag of a locale that the server has a catalog for, which is stored as the locale of the catalog that it asks for, as en for en-US; or the empty string for none, so that the browser's languages choose */
  locale?: string;
  /** Whether the account is emailed the mentions of its user (PRD FR-COMMENT-02): false turns the emails off, and true on again */
  mention_emails?: boolean;
  /** The IDs of the commands whose keys the account no longer remaps, which then have their default keys again; one that the account does not remap is no error. A command is in shortcuts or here, not in both. */
  reset_shortcuts?: Array<string>;
  /** The keys of each command that it names, by the command's ID, of at most 64 characters, two or more words of a to z and _, each starting with a letter, joined by dots, as canvas.tidy_board, which replace those that the account had of the command, or its default keys: an empty list leaves the command without a key. It is merged into the account's shortcuts as the change is made, so that the commands that it does not name keep theirs, as another tab changed them meanwhile. A false mod or ctrl is left out of what is stored, and a binding's platforms are stored in the order of their enum. */
  shortcuts?: Record<string, Array<ShortcutBinding>>;
}

export interface UpdateProjectBody {
  /** The new locale of the project's text, as a BCP 47 tag of a language */
  default_locale?: string;
  /** The project's new description, as for POST /api/v1/workspaces/{workspace_id}/projects; empty for none */
  description?: string;
  /** The project's new entry, which replaces its entry: an object without board_id removes it. node_id needs board_id. A board other than the entry's is one of the project's boards, in its trash or not, and a node, unless the entry keeps both its board and its node, is a node of that board, in the project's trash or not, or the answer is 422 validation_failed. Without a node, the flow starts at the board's entry node. */
  entry?: ProjectEntry;
  /** The project's revision that the change was made against. If the project has another, the answer is 409 revision_conflict, and nothing changes. Without it, the change is made whatever the revision. A body that names no field to change changes nothing, so it is answered with the project, whatever its revision. */
  expected_rev?: number;
  /** The project's new name, as for POST /api/v1/workspaces/{workspace_id}/projects. The project keeps its slug. */
  name?: string;
  /** The least role that may publish the project's snapshots: editor, or admin to keep editors from publishing (PRD FR-SNAP-01 AC3). A change is recorded in the audit log. */
  publish_min_role?: "editor" | "admin";
  /** The project's new slug, which the published format's manifest shows: groups of lowercase ASCII letters and digits joined by single hyphens, as harbour, of at most 64 characters, that is not a name that Windows reserves for a device, such as con or com1. A slug that is not one is answered with 422 slug_invalid. */
  slug?: string;
}

export interface UpdateRetentionBody {
  /** How many hours a batch's idempotency record is kept, from 24 to 168 */
  idempotency_hours?: number;
  /** How many days of 24 hours an operation of the operation log is kept before the compaction drops it, from 30 to 3650 */
  operation_log_days?: number;
  /** How many days of 24 hours what is deleted stays in its trash, from 1 to 365. It applies to what is in the trash already, counted from its deletion: a shorter one lets the next purge, within the hour, delete what has been there for longer. */
  trash_days?: number;
}

export interface UpdateWorkspaceBody {
  /** The workspace's new default locale, a BCP 47 tag of a locale that the server has a catalog for */
  default_locale?: string;
  /** The workspace's new name, as for POST /api/v1/workspaces */
  name?: string;
  /** The workspace's new retention settings (PRD FR-GDPR-03), each of which it leaves out, or sets to null, staying as it is */
  retention?: UpdateRetentionBody;
  /** The workspace's new slug, as for POST /api/v1/workspaces, with the same errors. A slug that the workspace has already is kept, as a reserved word that a later release added to the list is. */
  slug?: string;
  /** Whether the workspace requires two-factor authentication of its members (PRD FR-AUTH-06 AC3). Turning it on needs the signed-in user's own account to have it, or the answer is 403 two_factor_required, so that no one requires of the members what they have not set up themselves */
  two_factor_required?: boolean;
}

export interface Usage {
  /** The ID of the attribute definition of the component's attribute that the site reads or writes, in a list of a component's reads or writes, of which a site may read or write several, each listed once */
  attribute_id?: string;
  /** The ID of the site's board. A component's or a quest's description has none. */
  board_id?: string;
  /** The name of the site's board, which a site has exactly when it has board_id */
  board_name?: string;
  /** The ID of the output of a branch output's condition */
  branch_output_id?: string;
  /** The ID of the component of a component's description */
  component_id?: string;
  /** The ID of the connection of a connection's condition, on-traverse script, or label */
  connection_id?: string;
  /** The ID of the site's node: the node of its script, text, or speaker, the node that its connection leaves, or its output's branch. A component's or a quest's description has none. */
  node_id?: string;
  /** The title of the site's node, which may be empty, and which a site has exactly when it has node_id */
  node_title?: string;
  /** The ID of the quest of a quest's description */
  quest_id?: string;
  /** What the site is: a node's on-enter or on-exit script, its text, or its speaker; a connection's condition, its on-traverse script, or its label; a branch output's condition; or a component's or a quest's description */
  site: "node_on_enter" | "node_on_exit" | "node_text" | "node_speaker" | "connection_condition" | "connection_on_traverse" | "connection_label" | "branch_output_condition" | "component_description" | "quest_description";
}

export interface UsageBody {
  /** The requests that the workspace's API tokens have made: each that a token was accepted for, whatever its answer then; a request that a token is refused for, as one without the route's scope, is not counted */
  api_requests: MeteredUsageBody;
  /** The boards of the workspace's projects that are in no trash: neither in their project's nor, with their project, in the workspace's */
  boards: MeteredUsageBody;
  /** The workspace's members, guests included */
  members: LimitUsageBody;
  /** The nodes of the workspace's projects */
  nodes: MeteredUsageBody;
  /** The workspace's projects that count towards its limit: those that are neither archived nor in its trash */
  projects: LimitUsageBody;
  /** The snapshots of the workspace's projects that are building or ready; a failed one, only the record of an attempt, does not count */
  snapshots: MeteredUsageBody;
  /** The bytes that the workspace's stored files take up. Uploads that run at once may take it past its limit by what they add together. */
  storage_bytes: LimitUsageBody;
}

export interface UsageCount {
  /** How many sites of the project that are not in its trash read the variable, as GET /api/v1/projects/{project_id}/variables/{variable_id}/usages?access=read lists them */
  reads: number;
  /** The variable's ID */
  variable_id: string;
  /** How many sites of the project that are not in its trash write the variable, as GET /api/v1/projects/{project_id}/variables/{variable_id}/usages?access=write lists them */
  writes: number;
}

/** A command of the type validation.mute. */
export interface ValidationMuteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ValidationMutePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "validation.mute";
}

/** The payload of a command of the type validation.mute. */
export interface ValidationMutePayload {
  /** The code that the mute silences on its owner, a warning's or an info's about the owner's type, as PRD FR-DEP-03 lists them: node_unreachable, node_empty, dead_end, or speaker_missing of a node; choice_duplicate_label, connection_self, or connection_parallel of a connection; port_unconnected of a branch output; var_read_never_written or var_written_never_read of a variable; or board_entry_missing of a board. An error is never muted. */
  code: "port_unconnected" | "var_read_never_written" | "var_written_never_read" | "node_unreachable" | "node_empty" | "choice_duplicate_label" | "dead_end" | "speaker_missing" | "board_entry_missing" | "connection_self" | "connection_parallel";
  /** The ID of the entity whose finding the mute silences, its owner: a node, a connection, a branch output, a variable, or a board of the project, not in its trash */
  entity_id: string;
  /** Why the finding is muted, of 1 to 500 characters, not all of them blank, without white space around it, with its line breaks written as line feeds, and without control characters among it but line feeds and tabs */
  reason: string;
}

/** A command of the type validation.unmute. */
export interface ValidationUnmuteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: ValidationUnmutePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "validation.unmute";
}

/** The payload of a command of the type validation.unmute. */
export interface ValidationUnmutePayload {
  /** The code that the mute silences on its owner, as validation.mute names it. Unmuting a code that the owner has no mute of changes nothing. */
  code: "port_unconnected" | "var_read_never_written" | "var_written_never_read" | "node_unreachable" | "node_empty" | "choice_duplicate_label" | "dead_end" | "speaker_missing" | "board_entry_missing" | "connection_self" | "connection_parallel";
  /** The ID of the mute's owner: a node, a connection, a branch output, a variable, or a board of the project, not in its trash */
  entity_id: string;
}

export interface Variable {
  /** The ID of the variable's board, for a variable of a board, or none for a global */
  board_id?: string;
  /** When the variable was created */
  created_at: string;
  /** The variable's default, a value of its type: true or false for bool, an integer for int, a number for float, which is written without a decimal point when it is integral, as 2, and a string for string. A client reads a number by the variable's type, never by how it is written (PRD §5.8.9). */
  default: boolean | number | string;
  /** When the variable went to the project's trash, if it is there: when it was deleted, or, if it was not, but its board is in the trash, with which it is in the trash too, and comes back, when the board was deleted */
  deleted_at?: string;
  /** The variable's description, which may be empty */
  description: string;
  /** The ID of the folder of variables that the variable is in, if it is in one, or none for a variable at the top */
  folder_id?: string;
  /** The variable's ID */
  id: string;
  /** The variable's key, by which expressions name it: an identifier of the expression language (PRD §5.8.1), unique among the project's global variables, or among its board's, that are not in the trash */
  key: string;
  /** The variable's place among the folders and variables of its folder, or of the top: they are ordered by their order, compared by its bytes, then by their IDs without the prefix, var_ or fld_, compared by their bytes too (package orderkey) */
  order: string;
  /** The ID of the variable's project */
  project_id: string;
  /** Whether the variable is reset to its default each time the flow enters its board (PRD FR-VAR-02), which only a board's variable may be */
  reset_on_enter: boolean;
  /** The variable's revision, which every change of it increments, and which a change expects with expected_rev */
  rev: number;
  /** Who reads the variable: every board's expressions, for global, or only its board's, for board (PRD FR-VAR-02). A board's variable keeps its value across the board's entries, as a global does, unless reset_on_enter is set. */
  scope: "global" | "board";
  /** The variable's type */
  type: "bool" | "int" | "float" | "string";
  /** When the variable last changed */
  updated_at: string;
}

/** A command of the type variable.create. */
export interface VariableCreateCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: VariableCreatePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "variable.create";
}

/** The payload of a command of the type variable.create. */
export interface VariableCreatePayload {
  /** The ID of the variable's board, which is not in the project's trash, if scope is board. A global variable has none. */
  board_id?: string;
  /** The variable's default, a value of its type: true or false for bool; an integer from -9007199254740991 to 9007199254740991 for int, which every runtime holds exactly (PRD §5.8.9), written as 3, 3.0, or 3e0 alike; a number for float, which is read as the nearest double, and is not beyond a double's range; and a string of at most 4096 characters, without control characters but line feeds and tabs, for string. A value of another kind, as a string for an int (PRD FR-VAR-01 AC2), is answered with 422 validation_failed. A number written with more than 327 characters, or with an exponent beyond ±999, as 0e1000, is answered with 422 validation_failed, whatever it reads as: no int or float needs more, the longest, -5e-324 written without an exponent, as the server may write a number back, having 327. A number beyond a double's range, as 1e400 or 1e1000, is answered with 400 invalid_request as the API reads the body, unless it is written with more than 327 characters, which the API's reader may take for a number within the range, and which is then answered with 422 validation_failed. Without it, the type's zero value: false, 0, 0.0, or the empty string. */
  default?: boolean | number | string;
  /** The variable's description, of at most 2000 characters, without white space around it, and without control characters but line feeds and tabs. Without it, the variable has none. */
  description?: string;
  /** The ID of the folder of variables that the variable goes into, which is not deleted. Without it, the variable goes at the top. */
  folder_id?: string;
  /** The new variable's ID, a var_ ID of a UUIDv7 that the client makes, which no entity of the instance has (PRD §5.2) */
  id: string;
  /** The variable's key, by which expressions name it: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as met_elara, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other variable of its scope has, of those that are not in the project's trash, the project's global variables for a global, and its board's for a board's, which is answered with 409 key_taken. */
  key: string;
  /** The variable's place among the children of its folder, or of the top. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the children by its bytes, and those with the same key by their IDs without the prefix, var_ or fld_, compared by their bytes too: pick one between the keys of the children that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the variable goes after the last child. */
  order?: string;
  /** Whether the variable is reset to its default each time the flow enters its board (PRD FR-VAR-02, §5.8.5), which only a board's variable may be. Without it, false. */
  reset_on_enter?: boolean;
  /** Who reads the variable: every board's expressions, for global, or only its board's, for board (PRD FR-VAR-02). A board's variable keeps its value across the board's entries, as a global does, unless reset_on_enter is set. */
  scope: "global" | "board";
  /** The variable's type */
  type: "bool" | "int" | "float" | "string";
}

/** A command of the type variable.delete. */
export interface VariableDeleteCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: VariableDeletePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "variable.delete";
}

/** The payload of a command of the type variable.delete. */
export interface VariableDeletePayload {
  /** Whether to delete the variable even though sites of the project that are not in its trash use it, as its usage lists list them: the expressions that read it or write it, which then name what no longer resolves, and are invalid, each a validation error, but for a board's variable named by its bare key on its board where a global variable has the key, which that name then names, as a bare key does on a board that has no variable of the key, so that its expression stays valid where the global's type fits it (PRD FR-VAR-04); and the texts whose value references show it, which then show nothing (PRD FR-VAR-04 AC2). Only a role that may publish the project's snapshots may force a deletion, which a role that may not is answered with 403 insufficient_role for; an API token needs project:write for it, as for any deletion, and not snapshot:write. Without it, a variable that sites use is not deleted: the command is answered with 409 variable_in_use, which lists them, as the project stands once the batch's commands before it have applied, so that a batch that first changes the last of them deletes the variable. */
  force?: boolean;
  /** The variable's ID */
  id: string;
}

/** A command of the type variable.describe. */
export interface VariableDescribeCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: VariableDescribePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "variable.describe";
}

/** The payload of a command of the type variable.describe. */
export interface VariableDescribePayload {
  /** The variable's new description, of at most 2000 characters, which may be empty, without white space around it, and without control characters but line feeds and tabs */
  description: string;
  /** The variable's ID */
  id: string;
}

/** A command of the type variable.move. */
export interface VariableMoveCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: VariableMovePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "variable.move";
}

/** The payload of a command of the type variable.move. */
export interface VariableMovePayload {
  /** The ID of the folder of variables that the variable goes into, which is not deleted. Without it, the variable goes to the top. */
  folder_id?: string;
  /** The variable's ID */
  id: string;
  /** The variable's place among the children of its folder, or of the top. A key of base-62 digits, 0-9, A-Z, and a-z, that does not end in 0, of at most 128 digits, which orders the children by its bytes, and those with the same key by their IDs without the prefix, var_ or fld_, compared by their bytes too: pick one between the keys of the children that it goes between, as V where there are none, 8 between 7 and 9, or 7V between 7 and 8. Without it, the variable goes after the last child, or stays where it is if it is the last child of the folder already that is not deleted, a variable of a board in the project's trash counting as a deleted one. */
  order?: string;
}

/** A command of the type variable.rename. */
export interface VariableRenameCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: VariableRenamePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "variable.rename";
}

/** The payload of a command of the type variable.rename. */
export interface VariableRenamePayload {
  /** The variable's ID */
  id: string;
  /** The variable's new key: an identifier of the expression language (PRD §5.8.1): an ASCII letter or an underscore, then ASCII letters, digits, and underscores, of at most 64 characters, as met_elara, compared case by case, and not one of its reserved words, true, false, and, or, not, global, board, null, if, else, and elseif, which is answered with 422 key_invalid, and that no other variable of its scope has, of those that are not in the project's trash, the project's global variables for a global, and its board's for a board's, which is answered with 409 key_taken. The variable keeps its ID, by which expressions refer to it. The rename rewrites the source of each expression of the project, in its trash or not, that names the variable, in the shortest form that names it from the expression's board, its bare key unless a variable of the board has the key of a global one, which global.<key> names, and of each that names another variable or a component's attribute whose name the new key would take, which is then qualified, as global.<key> or cmp.<component>.<attribute>, so that each names what it named, each name keeping the white space and the comments between its parts, and so a qualifier that a comment follows (PRD FR-VAR-03), as GET /api/v1/projects/{project_id}/variables/{variable_id}/rename-preview lists them. A rename that would make a source longer than 16384 characters is answered with 422 validation_failed, before anything is written. */
  key: string;
  /** The sources that the undo of a rename gives back to the expressions of the owners' fields that it lists, those that the rename rewrote, and those that it left as they were but made name what a name of theirs did not, exactly as they were: each to its field's expression where the rename of the variable from key back to the key that it has would rewrite that source to the expression's as it is, which it then names and does exactly as, so that a source that is the expression's as it is keeps the expression as it is, which may then name nothing where it names something now, but never anything that it does not. Every other expression that names the variable, or whose names key would take, as one that names the variable by the key that it has written since the rename, and one that it lists whose source has changed since, is rewritten as key says, as without it, and an owner's field that it lists that has no expression is passed over. Without it, the rename rewrites the sources as key says. */
  sources?: Array<Source>;
}

/** A command of the type variable.restore. */
export interface VariableRestoreCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: VariableRestorePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "variable.restore";
}

/** The payload of a command of the type variable.restore. */
export interface VariableRestorePayload {
  /** The variable's ID */
  id: string;
}

/** A command of the type variable.retype. */
export interface VariableRetypeCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: VariableRetypePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "variable.retype";
}

/** The payload of a command of the type variable.retype. */
export interface VariableRetypePayload {
  /** The variable's default of its new type, a value of its type: true or false for bool; an integer from -9007199254740991 to 9007199254740991 for int, which every runtime holds exactly (PRD §5.8.9), written as 3, 3.0, or 3e0 alike; a number for float, which is read as the nearest double, and is not beyond a double's range; and a string of at most 4096 characters, without control characters but line feeds and tabs, for string. A value of another kind, as a string for an int (PRD FR-VAR-01 AC2), is answered with 422 validation_failed. A number written with more than 327 characters, or with an exponent beyond ±999, as 0e1000, is answered with 422 validation_failed, whatever it reads as: no int or float needs more, the longest, -5e-324 written without an exponent, as the server may write a number back, having 327. A number beyond a double's range, as 1e400 or 1e1000, is answered with 400 invalid_request as the API reads the body, unless it is written with more than 327 characters, which the API's reader may take for a number within the range, and which is then answered with 422 validation_failed. Without it, the type's zero value: false, 0, 0.0, or the empty string. */
  default?: boolean | number | string;
  /** The variable's ID */
  id: string;
  /** The variable's new type */
  type: "bool" | "int" | "float" | "string";
}

/** A command of the type variable.set_default. */
export interface VariableSetDefaultCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: VariableSetDefaultPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "variable.set_default";
}

/** The payload of a command of the type variable.set_default. */
export interface VariableSetDefaultPayload {
  /** The variable's new default, a value of its type: true or false for bool; an integer from -9007199254740991 to 9007199254740991 for int, which every runtime holds exactly (PRD §5.8.9), written as 3, 3.0, or 3e0 alike; a number for float, which is read as the nearest double, and is not beyond a double's range; and a string of at most 4096 characters, without control characters but line feeds and tabs, for string. A value of another kind, as a string for an int (PRD FR-VAR-01 AC2), is answered with 422 validation_failed. A number written with more than 327 characters, or with an exponent beyond ±999, as 0e1000, is answered with 422 validation_failed, whatever it reads as: no int or float needs more, the longest, -5e-324 written without an exponent, as the server may write a number back, having 327. A number beyond a double's range, as 1e400 or 1e1000, is answered with 400 invalid_request as the API reads the body, unless it is written with more than 327 characters, which the API's reader may take for a number within the range, and which is then answered with 422 validation_failed. */
  default: boolean | number | string;
  /** The variable's ID */
  id: string;
}

/** A command of the type variable.set_reset_on_enter. */
export interface VariableSetResetOnEnterCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: VariableSetResetOnEnterPayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "variable.set_reset_on_enter";
}

/** The payload of a command of the type variable.set_reset_on_enter. */
export interface VariableSetResetOnEnterPayload {
  /** The variable's ID */
  id: string;
  /** Whether the variable is reset to its default each time the flow enters its board (PRD FR-VAR-02, §5.8.5), which only a board's variable may be. */
  reset_on_enter: boolean;
}

/** A command of the type variable.set_scope. */
export interface VariableSetScopeCommand {
  /** The command's ID, a UUID that the client makes, unique within the project. A command whose ID the project's batches applied already is answered as it was, and not applied again. */
  command_id: string;
  /** The revision that the client read of each entity that the command changes or refers to, by the entity's ID, as prj_…: the batch applies only if every entity still has it before the batch, and is answered with 409 revision_conflict otherwise. An entity that the batch creates has none. Without it, the command expects no revision. */
  expected_rev?: Record<string, number>;
  payload: VariableSetScopePayload;
  /** The ID of the command that this one stands in for, if it does, another than its own: one that the project refused, as with revision_conflict, whose change the user chose to keep all the same, which a client sends anew with an ID of its own, and the revisions that the entities have now, rather than send the refused ID again (PRD FR-OFF-04). The operation log records it with the command, and the real-time channel's operation carries it; it changes nothing of how the batch is checked and applied. */
  supersedes?: string;
  /** The command's type. */
  type: "variable.set_scope";
}

/** The payload of a command of the type variable.set_scope. */
export interface VariableSetScopePayload {
  /** The ID of the variable's board, which is not in the project's trash, if scope is board. A global variable has none. */
  board_id?: string;
  /** The variable's ID */
  id: string;
  /** The variable's new scope. Who reads the variable: every board's expressions, for global, or only its board's, for board (PRD FR-VAR-02). A board's variable keeps its value across the board's entries, as a global does, unless reset_on_enter is set. A global variable's reset_on_enter is unset, so unset it first, and no other variable of the new scope, of those that are not in the project's trash, may have the variable's key, which is answered with 409 key_taken. */
  scope: "global" | "board";
}

export interface VerifyEmailBody {
  /** The token of the link that verifies the email address: what follows token= in the fragment of the URL that the link opens */
  token: string;
}

export interface VersionBody {
  /** The revision of the source the binary was built from */
  commit?: string;
  /** The time of that revision, in RFC 3339 */
  commit_time?: string;
  /** The version of Go the binary was built with */
  go_version: string;
  /** The versions of the published game format, its schemaVersion, that the server reads, migrates a snapshot to, and renders a snapshot at, which a pull negotiates with the addon's: the newest version that both read (PRD §6.4, FR-SYNC-07) */
  published_schema: SchemaRange;
  /** The release version, or (devel) for any other build, such as the main branch's image */
  version: string;
}

export interface WhoAmIBody {
  /** The API token that the request is made with, as the lists of tokens show it, without its secret; a request made with the session cookie has none */
  token?: APITokenBody;
  /** The signed-in user: the session's, or the owner of the request's API token */
  user: CallerUserBody;
}

export interface WordRun {
  /** Whether the text is in both sides, equal; in the before side alone, delete; or in the after side alone, insert. */
  op: "equal" | "delete" | "insert";
  text: string;
}

export interface WorkspaceBody {
  /** When the workspace was created */
  created_at: string;
  /** The workspace's default locale, as a BCP 47 tag of a locale that the server has a catalog for */
  default_locale: string;
  /** The workspace's ID */
  id: string;
  /** The workspace's name */
  name: string;
  /** How long the workspace keeps what its retention settings bound (PRD FR-GDPR-03), which its owners and admins change with PATCH /api/v1/workspaces/{workspace_id}, and how long the instance keeps its audit log, which its operator sets. A job deletes what has passed its time every hour. */
  retention: RetentionBody;
  /** The role that the signed-in user acts with in the workspace: their membership's, or owner for an instance admin when STORYCREEP_INSTANCE_ADMIN_ACCESS is on */
  role: "owner" | "admin" | "editor" | "commenter" | "viewer";
  /** The workspace's slug, which is unique on the instance */
  slug: string;
  /** Whether the workspace requires two-factor authentication of its members (PRD FR-AUTH-06 AC3), which its owners and admins set: a member whose account has not set it up is answered with 403 two_factor_required on every route of the workspace and of its projects but GET /api/v1/workspaces/{workspace_id} until they do */
  two_factor_required: boolean;
  /** When its name, slug, or settings last changed */
  updated_at: string;
}

export interface WorkspaceExportBody {
  /** Whether the archive holds personal data, which a workspace's always does. */
  contains_personal_data: boolean;
  /** When the export was asked for. */
  created_at: string;
  /** When the export and its file are deleted, seven days after it was asked for. */
  expires_at: string;
  /** The name that a ready archive is downloaded under. */
  file_name?: string;
  /** When its build ended. */
  finished_at?: string;
  /** The export's ID, a job's. */
  id: string;
  /** How many projects a ready archive holds: those of the workspace outside its trash. */
  project_count?: number;
  /** The archive's size, once it is ready. */
  size_bytes?: number;
  /** Where the export is: queued, building, ready, with a file to download, or failed. */
  status: "queued" | "building" | "ready" | "failed";
  /** The workspace's ID. */
  workspace_id: string;
}

export interface WorkspaceFields {
  /** When the workspace was created */
  created_at: string;
  /** The workspace's default locale, as a BCP 47 tag of a locale that the server has a catalog for */
  default_locale: string;
  /** The workspace's ID */
  id: string;
  /** The workspace's name */
  name: string;
  /** The workspace's slug, which is unique on the instance */
  slug: string;
  /** Whether the workspace requires two-factor authentication of its members (PRD FR-AUTH-06 AC3), which its owners and admins set: a member whose account has not set it up is answered with 403 two_factor_required on every route of the workspace and of its projects but GET /api/v1/workspaces/{workspace_id} until they do */
  two_factor_required: boolean;
  /** When its name, slug, or settings last changed */
  updated_at: string;
}

export interface WorkspaceRefBody {
  /** The workspace's ID */
  id: string;
  /** The workspace's name */
  name: string;
  /** The workspace's slug */
  slug: string;
}

/** The API's operations, by operation ID: what each takes, and what it answers with each status that is not an error's. */
export interface Operations {
  /**
   * Accept an invitation
   *
   * Accepts an invitation with its link as the signed-in user, who joins its workspace with its role, and returns the membership. An invitation to an address that is not the account's is answered with 403 invite_email_mismatch (FR-TEN-02 AC3), while a link invitation may be accepted by any account. A user who is a member of the workspace already is answered with 409 already_member, and a workspace that has as many members, guests included, as its plan, or STORYCREEP_WORKSPACE_LIMITS on a self-hosted instance, allows with 409 limit_exceeded, and the invitation stays open either way. Accepting again an invitation that the user accepted, as registering with it does, returns the membership again, while the user is still a member. A token that belongs to no invitation, as one that sending the invitation anew replaced, or whose workspace no longer exists, is answered with 400 token_invalid, an invitation that has been revoked with 410 invite_revoked, one that has been accepted with 410 invite_accepted, and one that has expired with 410 invite_expired (FR-TEN-02 AC1). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  acceptInvite: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: InviteTokenBody;
    };
    responses: {
      200: MembershipBody;
    };
  };
  /**
   * Delete a workspace
   *
   * Deletes the workspace as its owner's deletion does (PRD FR-TEN-05): every route of it answers every member with 404 not_found, and it is deleted for good once its grace period, STORYCREEP_WORKSPACE_DELETION_GRACE, has passed, unless an instance admin cancels the deletion first, which its owners then may not (PRD FR-ADMIN-03). A workspace whose deletion is pending already keeps its times, and becomes the instance admins' alone to cancel; one that an instance admin deleted already is answered as it is, one whose grace period has passed with 404 not_found, and one deleted with the account of its only member with 409 deleted_with_account, as the account's cancellation would restore it: delete the account instead. The audit log of the workspace records the change. A workspace that does not exist, or whose deletion's grace period has passed, which nothing then cancels, is answered with 404 not_found. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  adminDeleteWorkspace: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: AdminWorkspaceBody;
    };
  };
  /**
   * Cancel a workspace's deletion
   *
   * Cancels the pending deletion of the workspace, whoever asked for it, before its grace period ends, which makes it what it was, with everything that it held, active again, or suspended if an instance admin suspended it (PRD FR-ADMIN-03). A workspace whose deletion is not pending, or whose grace period has ended, is answered with 404 not_found, and one deleted with the account of its only member with 409 deleted_with_account: restore the account, which restores it too. One none of whose owners' accounts is active or suspended, as each owner's account's deletion is pending, which their hard deletion would leave without an owner, is answered with 409 last_owner: restore an owner's account first. The audit log of the workspace records the change. A workspace that does not exist, or whose deletion's grace period has passed, which nothing then cancels, is answered with 404 not_found. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  adminRestoreWorkspace: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: AdminWorkspaceBody;
    };
  };
  /**
   * Apply batches of commands to a project
   *
   * Applies a batch of commands to a project, every change of whose content is a command of a type that the body's schema describes, with its payload (PRD FR-API-03). The body is a batch, {"commands": [...]}, or a list of batches, {"batches": [{"commands": [...]}, ...]}. A batch applies whole, in one transaction, or not at all, and is one step of undo: its answer holds its undo, the commands that undo it, each with the revisions that it expects, which a client sends back as a batch, each with a command_id of its own, to undo it, and which is refused with 409 revision_conflict, applying nothing, if what the batch changed has changed since (PRD FR-EDIT-08). Each command is authorised by the signed-in user's role as its type's operation of the permission matrix needs (PRD §5.6), and a role that does not allow one refuses its batch with 403 insufficient_role, or owner_required; a change of a comment that only its author may make, an edit, a deletion, or a restoration of it, that another user sends refuses its batch with 403 author_required, whatever their role. The feedback of a playtest has no author: an edit of it is refused with that code whoever sends it, and a deletion or a restoration of it unless the user may create and revoke the project's playtest links (PRD FR-PLAY-07). A batch with a command that only a session may apply, as deleting or restoring the project, which an API token sends is refused with 403 session_required, whatever the token's scopes (PRD FR-AUTH-04). A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). Every expected_rev of a batch is checked against the entities as they are before the batch, and a stale one refuses it with 409 revision_conflict, whose details hold the entities' current revisions and states. An archived project refuses a batch with 409 project_archived, unless each of its commands applies to an archived project, as unarchiving, deleting, or restoring it does, and a batch that would take the workspace past a limit of its plan is refused with 409 limit_exceeded. A batch that unarchives the project applies to it whatever its other commands, as does one that restores it from the trash, unless the project is archived too, which it still is once restored, so that such a batch applies other commands only if it unarchives the project too, or they apply to an archived project; so the undo of a batch that archived or deleted the project with others applies. A batch that its schema, or its commands' own checks, refuse is answered with 422 validation_failed, whose details locate each problem, as body.commands[2].payload.name, as is a rich text of a payload that mentions a member (memberMention), which only a comment's body may, at the mention, as body.commands[0].payload.text.content[0].content[1]; a comment's body that mentions a user who cannot read the project is answered with 422 mention_no_access at the mention. A command may also refuse its batch for what the project's state makes of its payload, at the payload's field, as body.commands[0].payload.folder_id: with 422 validation_failed for a value that the state does not take, as the ID of a folder that the project does not have, or that is deleted, or with the code that the field's description names, as 422 slug_invalid for a slug that is not one, 409 slug_taken for a slug that another board has, 409 folder_not_empty for a folder to delete that holds folders, boards, variables, components, or quests, 422 key_invalid for a key of a variable, a component type, an attribute definition, a component, a quest, or a quest's task that is not an identifier, 409 key_taken for a key that another entity of its scope has, 409 component_type_in_use for a component type to delete of which a component that is not in the trash is, 409 board_referenced for a board to delete whose nodes jumpers on other boards target, which the command does not confirm, whose details list them, or 409 branch_output_connected for a branch output to delete that connections leave, which the command does not confirm, whose details list them. A batch whose undo, the inverses of its commands as the operation log keeps them, each number without an exponent, would take more than 4 MiB, with the revisions that they expect, or would have more than 1000 commands, so that the batch that undoes it would not fit in a request, is refused with 422 validation_failed, whose details.reason is undo_too_large, at the command that takes it past: at its payload, as body.commands[3].payload, or at the field whose change the undo holds the values of, as body.commands[3].payload.type for an attribute.retype that would lose too much. The batch that undoes another is bounded alike, by its own undo, which writes again what the other's commands wrote, so the undo of a batch whose commands wrote more than 4 MiB, as several large descriptions over small ones, is refused so too, and is sent in smaller batches, each of which expects what it writes back, as the undo field describes.
   *
   * A command_id is the client's, unique within the project, and makes the batch idempotent. A batch sent again, as when its answer was lost, is answered as it was the first time and applies nothing again, before the project's state and the workspace's limits are checked: the same batch, with the same commands in the same order, for as long as the workspace's retention of the idempotency records says, its retention.idempotency_hours, 24 at least, whether it applied or was refused with revision_conflict, project_archived, or limit_exceeded; after that, a batch whose commands applied is answered with the status already_applied, the seq that applied them, and the current revisions of the entities that they changed, as the operation log still holds those batches, which its compaction drops once they are older than the workspace's retention of the log (PRD FR-GDPR-03), and one that was refused is checked anew. So is any other batch whose commands were all applied before, however they are grouped. A batch with commands that were applied and commands that were not is refused with 422 idempotency_mismatch, which lists the applied ones, and applies nothing. A command's payload is not compared with the one that its ID was applied with. Any other refusal, as of the role, is checked anew when the batch is sent again.
   *
   * A request of a list of batches applies each, in its own transaction, in the order of the list, and is answered with 200 and a result of each, applied or rejected with its error, so that a rejected batch, of any of the refusals above, never keeps the later ones from applying. A body that is neither form, or has more than 100 batches, is answered with 422 validation_failed, and a batch of more than 1000 commands is rejected so. A body that is not one strict JSON value, as one with a key twice in an object, anywhere in it, is answered with 400 invalid_request, as on every route. The body is at most 5 MB, as every route's, and a larger one is answered with 413 request_too_large, so that a request of many large batches may need to be split. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:write, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. It changes something, so a request made with the session cookie also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed; a request made with a token needs none. Requests that change something share a rate limit of 600 a minute for each IP address, 300 for each account, and 300 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  applyCommands: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      headers?: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return: a request made with the session cookie without it is answered with 403 csrf_failed, and a request made with an API token needs none */
        "X-CSRF-Token"?: string;
      };
      body: CommandBatchBody | CommandBatchesBody;
    };
    responses: {
      200: CommandResultBody | CommandResultsBody;
    };
  };
  /**
   * Archive a project
   *
   * Archives a project, which makes it read-only: every change of it but unarchiving, deleting, and restoring it is answered with 409 project_archived (PRD FR-PROJ-01 AC2). An archived project does not count towards the workspace's projects. Only an owner or an admin of the project may, and anyone else with a role on it is answered with 403 insufficient_role. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A project that is archived already is answered with 409 project_archived. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:write, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. It changes something, so a request made with the session cookie also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed; a request made with a token needs none. Requests that change something share a rate limit of 600 a minute for each IP address, 300 for each account, and 300 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  archiveProject: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      headers?: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return: a request made with the session cookie without it is answered with 403 csrf_failed, and a request made with an API token needs none */
        "X-CSRF-Token"?: string;
      };
    };
    responses: {
      200: ProjectBody;
    };
  };
  /**
   * Begin setting up an authenticator app
   *
   * Begins the setup of an authenticator app for the signed-in account's two-factor authentication (PRD FR-AUTH-06): it gives the account a new secret, which the answer shows once, as text and as the otpauth URI that a QR code gives an app, and which POST /api/v1/auth/two-factor then takes a code of, for an hour, with the account's password, to make it the account's. A setup replaces one that was in progress; the account keeps the authenticator that it has, if any, until the setup completes. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  beginTwoFactorSetup: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: TwoFactorSetupBody;
    };
  };
  /**
   * Cancel an account's deletion with its link
   *
   * Cancels the pending deletion of the account of a link that POST /api/v1/auth/account-deletion gave, before its grace period ends, without signing in, which the account cannot do meanwhile (PRD FR-GDPR-02 AC3): the account is what it was, with everything that it held but its sessions, which the deletion revoked, and its user signs in again, unless an instance admin suspended it while the deletion was pending, which it then stays, refusing every sign-in until an instance admin lifts the suspension (PRD FR-ADMIN-03). The workspaces deleted with it are restored too, one that an instance admin suspended as suspended, which no member reaches until an instance admin lifts the suspension. A token that no deletion that is still pending signed, as one of a deletion that was cancelled already, or of an account deleted for good, and one of a deletion that an instance admin has made the instance admins' alone to cancel, is answered with 400 token_invalid, and one whose deletion's grace period has ended with 400 token_expired. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  cancelAccountDeletion: {
    input: {
      body: CancelAccountDeletionBody;
    };
    responses: {
      200: RestoredAccountBody;
    };
  };
  /**
   * Cancel a job
   *
   * Ends the job, which waits or runs: one that waits is cancelled at once, and one that runs once its work stops, unless it finishes first (PRD FR-JOBS-02). The build of a snapshot, of an export, or of an import fails its record first, so that its user sees it failed; such a job that finishes once its record is failed, before the cancellation reaches it, as one whose work finds its record failed, is answered as it is, and the cancellation is recorded, as its record stays failed; and one whose record was failed, but whose cancellation then could not be made, is recorded as a failed cancellation, with the error that it is answered with. A job that neither waits nor runs, one that runs whose cancellation has been asked for already, which ends it once its work stops, one whose record its work has finished already, or that is gone, as its work has nothing left to do but end, or delete what it stored, and one of a kind that is never cancelled, as its run deletes what the instance says it deletes, the expiries of exports and imports, the hard deletions and purges, and the retention jobs of FR-GDPR-03, is answered with 409 job_not_cancellable, which names them, and records no cancellation. The audit log records the change. A job that does not exist, as one that completed more than a day ago, is answered with 404 not_found. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  cancelAdminJob: {
    input: {
      path: {
        /** The job's ID */
        job_id: number;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: AdminJobBody;
    };
  };
  /**
   * Cancel an import
   *
   * Ends an import that is uploading or queued, deletes what its upload stored, and answers 204. An import that its job has begun runs to its end, as it is all or nothing, and one that is importing or has ended is answered with 409 import_not_uploading. Only the user who asked for an import reads it, and an import of anyone else, or one that has expired, is answered with 404 not_found. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  cancelProjectImport: {
    input: {
      path: {
        /** The import's ID */
        import_id: string;
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Change a member's role
   *
   * Changes the role of a membership of a workspace, and returns the member, with their email address. A membership that has the role already stays as it is. Only an owner grants the role owner, or changes an owner's role, and an admin is answered with 403 owner_required (FR-TEN-03 AC4). A workspace keeps an owner whose account is active, so changing the role of its last one is answered with 409 last_owner (FR-TEN-02 AC2). An owner or an admin may change their own role, as long as the workspace keeps an owner. The change also revokes the workspace's open invitations, expired or not, that the member made, and those whose link the member was last given as text, as by sending one anew, whose role the new role may not give: every one, for a role below admin, and those as owner, for admin, so that no link that they hold gives what their role no longer may. Only an owner or an admin of the workspace may, and anyone else with a role in it is answered with 403 insufficient_role. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a membership that the workspace does not have. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  changeMemberRole: {
    input: {
      path: {
        /** The ID of the membership whose role to change */
        membership_id: string;
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: ChangeRoleBody;
    };
    responses: {
      200: MemberBody;
    };
  };
  /**
   * Change the account's password
   *
   * Changes the signed-in account's password, if current_password is the account's, or the answer is 403 wrong_password. The new password must have at least 12 characters, counted as Unicode code points once it is in NFKC, and must not be one of the 10,000 most common passwords, or the answer is 422 weak_password. Changing it revokes every other session of the account, stops the account's links that reset its password from working, and gives the session of the request a new secret, in the Set-Cookie header, and a new CSRF token, in the body, so that the old ones are no longer valid. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  changePassword: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: PasswordBody;
    };
    responses: {
      200: SignedInBody;
    };
  };
  /**
   * Import an uploaded archive
   *
   * Hands a whole upload to the import's job, and answers 202 with the import, queued. The job checks the archive before it writes anything: its members against the zip guards, each file against its hash and its schema, every release's files, hashes, references, and ASTs, and the sections that this server can import. It then creates the project, keeping the archive's IDs unless one is in use on this instance or remap was asked for, all or nothing, and the import's report or failure says what became of it. An upload that lacks chunks is answered with 409 import_incomplete, whose details.missing_chunks lists the first of them. Only the user who asked for an import reads it, and an import of anyone else, or one that has expired, is answered with 404 not_found. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Exports share a rate limit of 60 an hour for each IP address, and 30 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  completeProjectImport: {
    input: {
      path: {
        /** The import's ID */
        import_id: string;
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      202: ProjectImportBody;
    };
  };
  /**
   * Complete first-run setup
   *
   * Completes the instance's first-run setup, once: creates the first owner's account, which is an instance admin, and the first workspace, which the owner owns, and records the signup policy, the SMTP server, and the bucket of the assets' files. Until then, POST /api/v1/auth/register answers 403 setup_required, whatever the policy. The setup code, which the server writes to its log while setup is pending, must be the instance's, or the answer is 403 invalid_setup_code. A field that the request does not allow, as an SMTP server's host that is not one, a username without a password, a bucket's name in capitals, or an email address that has an account, as one that storycreep create-user made, is answered with 422 validation_failed. Of two setups at once, one completes, and the other is answered with 404 not_found. The owner then signs in with POST /api/v1/auth/login. Once setup has completed, the answer is 404 not_found, for everyone, and stays so. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  completeSetup: {
    input: {
      body: CompleteSetupBody;
    };
    responses: {
      201: CompletedSetupBody;
    };
  };
  /**
   * Copy nodes as a clipboard
   *
   * Answers with the clipboard of the nodes, a documented JSON structure of a version of its own (PRD FR-EDIT-07 AC3, schema/clipboard): the nodes, with a branch's outputs, the connections between them, in the order of their ports and of each port's choices, and a declaration of each variable, component, and attribute definition, not in the project's trash, that their texts, expressions, and speakers name, by which the command clipboard.paste resolves them where it pastes the clipboard, onto a board of this project or of another of the workspace's. It reads, and changes nothing. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A node that the project does not have, or has in its trash, or of another board than the others, is answered with 422 validation_failed at its place in body.node_ids, and nodes whose clipboard would pass a clipboard's bounds, which a paste could not take, as more than 10000 connections between them, or more than 4 MiB (4194304 bytes) of JSON with the new IDs that a paste of it gives, so that a paste of it fits in a request's body, at body.node_ids, or at its place in it for a branch of more than 1000 outputs, once the project is found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. It is a POST, so a request made with the session cookie also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed; a request made with a token needs none. Requests that change something share a rate limit of 600 a minute for each IP address, 300 for each account, and 300 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  copyNodes: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      headers?: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return: a request made with the session cookie without it is answered with 403 csrf_failed, and a request made with an API token needs none */
        "X-CSRF-Token"?: string;
      };
      body: ClipboardCopyInputBody;
    };
    responses: {
      200: Clipboard;
    };
  };
  /**
   * Count the threads of a project's comments
   *
   * Lists each node, connection, board, and variable of the project that a thread that is shown is on, with how many of its threads are open and how many resolved, in the order of the targets' kinds and IDs (PRD FR-COMMENT-01), as the canvas shows a node's, a connection's, or a board's, and the variables' panel a variable's. A thread is shown while one of its comments is not deleted and its target is not in the project's trash, nor there with what is, as a node with its board, or a connection with its node, and comes back as it was once the target is restored (PRD FR-COMMENT-01 AC2). Comments change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type comment.* post, edit, delete, and restore comments, and resolve and unresolve threads, which an owner, an admin, an editor, or a commenter of the project may send, but an edit, a deletion, or a restoration of a comment its author alone. The feedback of a playtest has no author: nobody edits it, and an owner, an admin, or an editor of the project deletes and restores it (PRD FR-PLAY-07). A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A board whose ID does not decode is answered with 400 invalid_id, and one that the project does not have keeps nothing. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  countComments: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The ID of a board: only the board, and its nodes, its connections, and its variables, are counted. Without it, every target of the project. */
        board?: string;
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageCommentCount;
    };
  };
  /**
   * Count the signed-in account's unread notifications
   *
   * Returns how many of the signed-in account's notifications that are shown are unread, across its workspaces, as a client's badge of the centre shows them. The centre is the account's, across every workspace that it is a member of, guests' included, and holds a notification of each comment that mentions the account (PRD FR-COMMENT-02), once, made as the comment is posted or an edit adds the mention, never by the account's own comments. A notification is shown while its comment is shown, neither deleted nor of a thread whose target is in the project's trash, while its project is not in the trash, and while the account reads the project, and comes back as it was, read or not, once all of that holds again. Each change of the account's notifications, a new one, an edit of a comment that it has one of, which changes its preview, a deletion or a restoration of such a comment, and a change of their read state, sends {"type": "notifications"} to each socket of the account's sessions of GET /api/v1/ws, which reads them again. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  countUnreadNotifications: {
    input: Record<string, never>;
    responses: {
      200: UnreadBody;
    };
  };
  /**
   * Export a project's authoring data
   *
   * Asks for a zip of the project's authoring data, of its draft or of one of its ready snapshots, in the format of schema/authoring/v1, and answers 202 with the export, queued, whose URL Location names. A job builds it. The archive holds the draft's entities without its trash, or a release's files, whose folders and other draft-only data no release keeps; with the full profile, the comments, play states, and an annotations section, of a release those about what it still has, the others outside the trash being counted in the archive's manifest and README; the release history with its files; and the assets, node cover images among them (PRD FR-DATA-01, FR-EDIT-06 AC3). The archive is kept for seven days. A user has one export of a project on its way at a time, and another request is answered with 409 export_in_progress, whose details.export_id names it. A snapshot that is building or failed is answered with 409 snapshot_not_ready, and a source that is neither draft nor a snapshot's ID with 400 invalid_id. Until the instance's first-run setup has completed, which may yet choose where files are stored, the answer is 403 setup_required, unless STORYCREEP_ASSET_STORAGE names where they are. Only the user who asked for an export reads it, and an export of anyone else, or one that has expired, is answered with 404 not_found. **A full export contains personal data**: the comments, and the display names of the people who wrote, resolved, or are mentioned in them, saved play states, muted findings, or published releases, and the names that the testers of a playtest gave with their feedback. The profile content leaves all of it out. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A snapshot that the project does not have is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope export:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. It is a POST, so a request made with the session cookie also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed; a request made with a token needs none. Exports share a rate limit of 60 an hour for each IP address, 30 for each account, and 30 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  createAuthoringExport: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      headers?: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return: a request made with the session cookie without it is answered with 403 csrf_failed, and a request made with an API token needs none */
        "X-CSRF-Token"?: string;
      };
      body: CreateAuthoringExportInputBody;
    };
    responses: {
      202: AuthoringExportBody;
    };
  };
  /**
   * Invite someone to a workspace
   *
   * Invites an email address, or, without one, whoever holds the invitation's link, to join a workspace with a role, for 14 days. Only an owner invites someone as owner, and an admin is answered with 403 owner_required. Only an owner or an admin of the workspace may, and anyone else with a role in it is answered with 403 insufficient_role. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. An address that belongs to a member of the workspace is answered with 409 already_member, and one that has an open invitation of the workspace already, expired or not, with 409 invite_exists. On an instance that sends email, as GET /api/v1/instance says, an invitation to an address is emailed, with a link that lasts its 14 days from when the email is sent, and the answer holds no link. A workspace emails an address one invitation in 10 minutes at most, so the email of an invitation made sooner after the workspace last emailed the address, as after revoking an invitation that was emailed and inviting the address again, is sent once those 10 minutes have passed. The instance also emails a mailbox 10 invitations at most in each clock hour (UTC), from all workspaces together, counting the addresses that differ only in a +tag, as jo+work@example.com and jo@example.com, in how their domain is written, as in full-width letters, or, at Gmail, in dots, as one. The email of an invitation over that limit is not sent, and the invitation stays without a link, its sent_at empty; send it anew later. An email counts once, in the hour that the instance first tries to send it, so that one sent again after a failure, as while the SMTP server is down, counts nothing more. On an instance that sends no email, and for a link invitation on every instance, the answer's url is the link, which the signed-in user gives the person invited; the server keeps no copy of it. The email names the instance and the role, but neither the workspace nor who invites, which the page that the link opens shows instead (POST /api/v1/invites/lookup). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  createInvite: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: CreateInviteBody;
    };
    responses: {
      201: InviteBody;
    };
  };
  /**
   * Export your personal data
   *
   * Asks for a zip of what the instance holds of the signed-in account, in the format of schema/personal-data/v1, and answers 202 with the export, queued, whose URL Location names. A job builds it, without an operator. The archive holds, from every workspace, whether or not the user is still a member of it, what PRD §9.6 says: the account and its credentials' metadata, its email links' metadata, sessions, API tokens, memberships and grants, the invitations to its address, once it is verified, and those that the user accepted, the audit log's entries of what the user did, whole, and those of what others did to them, with the actor as a role alone, the comments that they wrote, their notifications, references to what they created, last changed, uploaded, published, or resolved, and the imported identities that stand for them (PRD FR-GDPR-01). The archive is kept for seven days. A user has one export on its way at a time, and another request is answered with 409 export_in_progress, whose details.export_id names it. Until the instance's first-run setup has completed, which may yet choose where files are stored, the answer is 403 setup_required, unless STORYCREEP_ASSET_STORAGE names where they are. Only the user who asked for an export reads it, signed in, and an export of anyone else, or one that has expired, is answered with 404 not_found. **The archive contains personal data**, all of it about the user: the account and its email address, the IP addresses and user agents of its sessions and of the audit log's entries of what the user did, which are whole, and so name, by their IDs, what and whom the user did it to, and the comments that they wrote. It holds no password, no hash of one, and no secret of a session, an API token, or a link. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Exports share a rate limit of 60 an hour for each IP address, and 30 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  createPersonalDataExport: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      202: PersonalExportBody;
    };
  };
  /**
   * Make a playtest link to a snapshot
   *
   * Makes a link to one of the project's snapshots, with which whoever holds it plays the snapshot in the browser without an account, and leaves feedback as comments, until the link expires or is revoked (PRD FR-PLAY-07). It opens nothing else of the API: neither the draft, nor another snapshot, nor any comment (AC1). It opens all that the snapshot holds, though, which the page loads whole, as a game does: every board's text, hidden choices and later chapters included. The answer holds the link's URL, which no other answer ever holds. The link works only while the user who made it could make it: once their role on the project is below editor, or their account is suspended, it does not, and removing them from the workspace revokes it. A snapshot that is not ready is answered with 409 snapshot_not_ready, with its status in details.status, and a value that its field does not allow with 422 validation_failed. Only a user whose role on the project is owner, admin, or editor may, and anyone else with a role on it is answered with 403 insufficient_role. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a snapshot that the project does not have. An archived project is read-only, and the change is answered with 409 project_archived. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. It refuses every API token, so that no token makes a link, which is a credential too. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  createPlaytestLink: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: CreatePlaytestLinkInputBody;
    };
    responses: {
      201: CreatedPlaytestLinkBody;
    };
  };
  /**
   * Create a project
   *
   * Creates a project in the workspace. Only an owner or an admin of the workspace may, and anyone else with a role in it is answered with 403 insufficient_role. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. A name, a description, or a default locale that its field does not allow is answered with 422 validation_failed, and a workspace that has as many projects as its plan allows with 409 limit_exceeded; archived projects and those in the trash do not count. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  createProject: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: CreateProjectBody;
    };
    responses: {
      201: ProjectBody;
    };
  };
  /**
   * Begin importing a project
   *
   * Begins the import of an authoring export (schema/authoring/v1) as a new project of the workspace, and answers 201 with the import, uploading. Send its chunks with PUT …/chunks/{index}, each of chunk_bytes but the last, in any order, and again after an interruption, which GET of the import, whose received_chunks lists those that are stored, resumes from. Then POST …/complete hands it to a job. Only an owner or an admin of the workspace may, and anyone else with a role in it is answered with 403 insufficient_role; a workspace at its projects limit is answered with 409 limit_exceeded, before anything is uploaded. An archive past STORYCREEP_IMPORT_MAX_BYTES is answered with 413 request_too_large. A user has one import of a workspace on its way at a time, and another request is answered with 409 import_in_progress, whose details.import_id names it. Until the instance's first-run setup has completed, the answer is 403 setup_required, unless STORYCREEP_ASSET_STORAGE names where files are stored. Only the user who asked for an import reads it, and an import of anyone else, or one that has expired, is answered with 404 not_found. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Exports share a rate limit of 60 an hour for each IP address, and 30 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  createProjectImport: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: CreateProjectImportInputBody;
    };
    responses: {
      201: ProjectImportBody;
    };
  };
  /**
   * Make an API token narrowed to a project
   *
   * Makes an API token narrowed to the project for the signed-in user, who owns it, with the scopes that it holds, and an expiry, if it has one. It acts on this project alone, and answers every other with 404 not_found. Only a user whose role on the project is owner, admin, or editor may, as a guest whose grant on it is, and anyone else with a role on it is answered with 403 insufficient_role. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. The answer holds the token's secret, which no other answer ever holds: the server keeps only its SHA-256 hash. A request made with the token does no more than its owner's role allows at the time, and fails from the next request once the token expires or is revoked, or once its owner's membership is removed, which revokes it. A name or scopes that their field does not allow, or an expiry that is not in the future, are answered with 422 validation_failed. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. It refuses every API token so that no token makes, lists, or revokes another. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  createProjectToken: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: CreateTokenBody;
    };
    responses: {
      201: CreatedAPITokenBody;
    };
  };
  /**
   * Create a workspace
   *
   * Creates a workspace, whose owner the signed-in user becomes. Where the instance always sends email, as hosted mode does, a user who has not verified their email address is answered with 403 email_unverified, whatever the request holds. A name or a default locale that its field does not allow is answered with 422 validation_failed. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  createWorkspace: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: CreateWorkspaceBody;
    };
    responses: {
      201: WorkspaceBody;
    };
  };
  /**
   * Export a workspace
   *
   * Asks for a zip of the whole workspace, in the format of schema/workspace/v1, and answers 202 with the export, queued, whose URL Location names. A job builds it. The archive holds each project of the workspace outside its trash, archived ones too, as a full authoring export of its draft (schema/authoring/v1), with its comments, play states, canvas annotations, release history, and assets, which the project import takes as it is; the members, with their roles, email addresses, and grants; the audit log; and the workspace's own assets. Its manifest names the projects in the trash, which it does not hold (PRD FR-DATA-02). The archive is kept for seven days. A user has one export of a workspace on its way at a time, and another request is answered with 409 export_in_progress, whose details.export_id names it. Until the instance's first-run setup has completed, which may yet choose where files are stored, the answer is 403 setup_required, unless STORYCREEP_ASSET_STORAGE names where they are. Only an owner of the workspace may export it: an admin is answered with 403 owner_required, and an editor, a commenter, or a viewer with 403 insufficient_role. Only the owner who asked for an export reads it, while they are an owner, and an export of anyone else, or one that has expired, is answered with 404 not_found. **The archive contains personal data**: the members' display names and email addresses, the audit log's IP addresses and user agents, and each project's comments, the names of the people involved, and the names that the testers of its playtests gave with their feedback. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Exports share a rate limit of 60 an hour for each IP address, and 30 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  createWorkspaceExport: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      202: WorkspaceExportBody;
    };
  };
  /**
   * Make an API token of a workspace
   *
   * Makes an API token of the whole workspace for the signed-in user, who owns it, with the scopes that it holds, and an expiry, if it has one. It acts on every project of the workspace, and on no other workspace's. Only an owner, an admin, or an editor of the workspace may, and anyone else with a role in it is answered with 403 insufficient_role. POST /api/v1/projects/{project_id}/tokens makes one narrowed to a project. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. The answer holds the token's secret, which no other answer ever holds: the server keeps only its SHA-256 hash. A request made with the token does no more than its owner's role allows at the time, and fails from the next request once the token expires or is revoked, or once its owner's membership is removed, which revokes it. A name or scopes that their field does not allow, or an expiry that is not in the future, are answered with 422 validation_failed. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. It refuses every API token so that no token makes, lists, or revokes another. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  createWorkspaceToken: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: CreateTokenBody;
    };
    responses: {
      201: CreatedAPITokenBody;
    };
  };
  /**
   * Delete the signed-in account
   *
   * Deletes the signed-in account, if current_password is the account's, or the answer is 403 wrong_password. Its deletion is pending for 30 days, until hard_delete_after: every session of the account is revoked at once, its cookie cleared, and no sign-in, session, or API token of the account is accepted, until its user cancels the deletion with cancel_url, which needs no sign-in (PRD FR-GDPR-02 AC3). Then the account is deleted for good, with its memberships, sessions, API tokens, notifications, and personal-data exports, and the invitations to its address, and the open invitations that it made are revoked; what its user wrote stays with the workspaces, and names no one, which a client shows as a former member's, and the audit log keeps the account's ID, without its name or address. A user who is the only owner, whose account is active, of a workspace that has other members, guests too, and whose own deletion is not pending, is answered with 409 sole_owner, which names the workspaces, and nothing is deleted: they make another member an owner first, or delete the workspace. An owner whose own account's deletion is pending does not count. Each workspace whose only member the user is is deleted with the account, and restored with it. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  deleteAccount: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: DeleteAccountBody;
    };
    responses: {
      200: AccountDeletionBody;
    };
  };
  /**
   * Delete a project to the trash
   *
   * Deletes a project to its workspace's trash, archived or not, where it stays for as many days as the workspace's retention of its trash says, its retention.trash_days, 30 unless its owners or admins changed it, and POST /api/v1/projects/{project_id}/restore restores it (PRD FR-PROJ-01 AC3). Then it is deleted for good, with all of its content. Meanwhile, every route of the project but that one answers it with 404 not_found, and it does not count towards the workspace's projects. Only an owner or an admin of the workspace may, and anyone else with a role on the project is answered with 403 insufficient_role. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  deleteProject: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Delete an account
   *
   * Deletes the account as its user's own deletion does (PRD FR-GDPR-02), but without its password, and without a link that cancels it: it signs the account out everywhere, refuses its every sign-in, session, and API token, and deletes it for good once 30 days have passed, unless an instance admin cancels the deletion first (PRD FR-ADMIN-03). The workspaces whose only member the user is are deleted with it, and an account that is the only owner whose account is active of workspaces that have other members is answered with 409 sole_owner, which names them, deleting nothing. An account whose user's own deletion is pending keeps its times and the workspaces deleted with it, which the answer does not list, and becomes the instance admins' alone to cancel, so that the link of its user's deletion no longer cancels it; one that an instance admin deleted already is answered as it is, without its workspaces, and one whose grace period has passed with 404 not_found. The signed-in admin's own account is answered with 409 own_account. The audit log records the change. An account that does not exist is answered with 404 not_found. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  deleteUser: {
    input: {
      path: {
        /** The account's ID */
        user_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: AdminUserDeletionBody;
    };
  };
  /**
   * Delete a workspace
   *
   * Deletes a workspace, which its slug, in confirm, confirms. Its deletion is pending until hard_delete_after, as STORYCREEP_WORKSPACE_DELETION_GRACE sets, 30 days by default, during which every route of the workspace, of its projects, of its API tokens, and of its invitations answers every member, its owners too, with 404 not_found, as though it did not exist, but for POST /api/v1/workspaces/{workspace_id}/restore, by which an owner cancels the deletion, and GET /api/v1/workspaces/deleted, which lists it to its owners (PRD FR-TEN-05). Then it is deleted for good, with every project, release, file, member, invitation, and API token of it, and the accounts that its imported archives made, keeping only its entries of the audit log. Only an owner may: an admin is answered with 403 owner_required, and anyone else with a role in it with 403 insufficient_role. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a workspace whose deletion is pending already. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  deleteWorkspace: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      query: {
        /** The workspace's slug, which confirms that the request means to delete this workspace; another value is answered with 422 validation_failed, and deletes nothing */
        confirm: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: DeletedWorkspaceBody;
    };
  };
  /**
   * Diff two snapshots
   *
   * Returns the entity-level diff of the project's snapshot from into its snapshot to, either of which may be its draft as it is now instead, draft, read as of one moment, as the draft's export writes it, with what it stands in for of what no release may hold (PRD §7.8), as a draft pull brings it in (PRD FR-SNAP-04, FR-SYNC-02, §7.4): from a snapshot into the draft is what changed since the release, and from the draft into a snapshot what a draft.restore of the snapshot changes, whose draft_hash is the answer's from.contentHash (FR-SNAP-05 AC1), but that it keeps the project's name and slug, and leaves out an image that the project does not have, though the diff lists them. It lists the variables, component types, attribute definitions, components, boards, nodes, branch outputs, and connections that only to has, added, or only from has, removed; those that both have whose fields differ, modified, each changed field with its value on either side, a rich text's as its plain text with a word-level diff, and an expression's as its source with whether what it names changed, a node whose position alone changed being cosmetic; and the nodes and connections that the two have on different boards, moved, with both boards. The changes of what boards hold are grouped by board, and the summary counts every change of each kind. Both sides are compared at the version of the published game format that the server writes, as its schemaVersion says, and the Godot addon, which computes the same diff of the files that it holds, follows schema/diff-corpus. Either snapshot may be any of the project's that is ready, the newest or an older one, in either order (PRD FR-SYNC-02 AC1); one that is building or failed, which has no files, is answered with 409 snapshot_not_ready, whose details.status says which, of the first of from and to that is not ready. The answer is sized for display: it lists at most limit changes, 1,000 unless the request asks for up to 5,000, and at most 8 MiB of them, in its order, the project's variables, component types, attribute definitions, and components first and then each board's changes, and leaves out every change after the first that does not fit, which truncated, the project's omitted, and each board's omitted count, while the summary still counts every change (PRD FR-SYNC-02 AC2). The draft is not a release, so an API token needs project:read for a diff of it, and one that holds snapshot:read alone is answered with 403 insufficient_scope. A snapshot stored at a newer version of the format than the server writes, as only a server that reads both versions holds, whose content the server's version cannot express, is answered with 409 schema_unrepresentable, whose details.schema is the server's version and details.constructs lists each value that it cannot express (PRD §6.4). A from or a to other than draft that is not a snapshot's ID, as one that does not decode, the ID of another kind of entity, or draft in another case, is answered with 400 invalid_id, and so is draft as both. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A snapshot that the project does not have is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope snapshot:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. It is a POST, so a request made with the session cookie also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed; a request made with a token needs none. Requests that change something share a rate limit of 600 a minute for each IP address, 300 for each account, and 300 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  diffSnapshots: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      headers?: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return: a request made with the session cookie without it is answered with 403 csrf_failed, and a request made with an API token needs none */
        "X-CSRF-Token"?: string;
      };
      body: DiffInputBody;
    };
    responses: {
      200: Diff;
    };
  };
  /**
   * Turn off two-factor authentication
   *
   * Turns off the signed-in account's two-factor authentication, with the account's password, or the answer is 403 wrong_password: it deletes the account's authenticator and its recovery codes, after which signing in needs the password alone. A workspace that requires two-factor authentication of its members then answers the user with 403 two_factor_required, but for its own page, until they set it up again. An account without it is answered as it is. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  disableTwoFactor: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: CurrentPasswordBody;
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Download an authoring export
   *
   * Returns the archive of a ready export, as a zip, whose README and authoring.json say what it holds, and Content-Disposition names it, as an attachment. An export that is not ready is answered with 409 export_not_ready, whose details.status says where it is. Only the user who asked for an export reads it, and an export of anyone else, or one that has expired, is answered with 404 not_found. **A full export contains personal data**: the comments, and the display names of the people who wrote, resolved, or are mentioned in them, saved play states, muted findings, or published releases, and the names that the testers of a playtest gave with their feedback. The profile content leaves all of it out. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope export:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Exports share a rate limit of 60 an hour for each IP address, 30 for each account, and 30 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  downloadAuthoringExport: {
    input: {
      path: {
        /** The export's ID */
        export_id: string;
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: Blob;
    };
  };
  /**
   * Download a personal-data export
   *
   * Returns the archive of a ready export, as a zip, whose README and personal-data.json say what it holds, and Content-Disposition names it, as an attachment. An export that is not ready is answered with 409 export_not_ready, whose details.status says where it is. Only the user who asked for an export reads it, signed in, and an export of anyone else, or one that has expired, is answered with 404 not_found. **The archive contains personal data**, all of it about the user: the account and its email address, the IP addresses and user agents of its sessions and of the audit log's entries of what the user did, which are whole, and so name, by their IDs, what and whom the user did it to, and the comments that they wrote. It holds no password, no hash of one, and no secret of a session, an API token, or a link. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Exports share a rate limit of 60 an hour for each IP address, and 30 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  downloadPersonalDataExport: {
    input: {
      path: {
        /** The export's ID */
        export_id: string;
      };
    };
    responses: {
      200: Blob;
    };
  };
  /**
   * Download an export of a workspace
   *
   * Returns the archive of a ready export, as a zip, whose README and workspace.json say what it holds, and Content-Disposition names it, as an attachment. An export that is not ready is answered with 409 export_not_ready, whose details.status says where it is. Only an owner of the workspace may export it: an admin is answered with 403 owner_required, and an editor, a commenter, or a viewer with 403 insufficient_role. Only the owner who asked for an export reads it, while they are an owner, and an export of anyone else, or one that has expired, is answered with 404 not_found. **The archive contains personal data**: the members' display names and email addresses, the audit log's IP addresses and user agents, and each project's comments, the names of the people involved, and the names that the testers of its playtests gave with their feedback. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Exports share a rate limit of 60 an hour for each IP address, and 30 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  downloadWorkspaceExport: {
    input: {
      path: {
        /** The export's ID */
        export_id: string;
        /** The workspace's ID */
        workspace_id: string;
      };
    };
    responses: {
      200: Blob;
    };
  };
  /**
   * Duplicate a project
   *
   * Copies the project into a new project of its workspace, with fresh IDs, and answers 201 with the copy, whose duplicated_from names the project (PRD FR-PROJ-01). The copy holds the project's draft as a content-only authoring export of it with its assets holds it: its folders, boards, variables, component types and components, quests, nodes, connections, muted findings, and assets, outside the trash, and not its comments, play states, canvas annotations, or releases. It is made whole or not at all, in the request. An archived project may be duplicated, and its copy is not archived. Only an owner or an admin of the workspace may, and anyone else with a role on the project is answered with 403 insufficient_role. A name that its field does not allow is answered with 422 validation_failed, a workspace that has as many projects as its plan allows, or no room for the copy's assets, with 409 limit_exceeded or storage_limit_exceeded, and a project that the copy's import refuses, as one of more assets than an import takes, with 409 duplicate_refused. Until the instance's first-run setup has completed, the answer is 403 setup_required, unless STORYCREEP_ASSET_STORAGE names where files are stored. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Exports share a rate limit of 60 an hour for each IP address, and 30 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  duplicateProject: {
    input: {
      path: {
        /** The ID of the project to duplicate */
        project_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: DuplicateProjectBody;
    };
    responses: {
      201: ProjectBody;
    };
  };
  /**
   * Turn on two-factor authentication
   *
   * Completes the setup that POST /api/v1/auth/two-factor/setup began, with a code that the authenticator app shows now, which proves that the app holds the secret (PRD FR-AUTH-06 AC1), and the account's password, so that a session alone cannot lock its user out. From then on, signing in needs a code of the app after the password. It replaces the authenticator that the account had, if any, gives the account 10 new recovery codes, in place of the ones that it had, which the answer shows once, revokes every other session of the account, which signed in without the app, and gives the session of the request a new secret, in the Set-Cookie header, and a new CSRF token, in the body. A password that is not the account's is answered with 403 wrong_password, and a code that is not the app's, or a setup that is not in progress, or that began an hour ago or more, with 403 wrong_code; the audit log records either. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  enableTwoFactor: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: EnableTwoFactorBody;
    };
    responses: {
      200: TwoFactorEnabledBody;
    };
  };
  /**
   * Export a workspace's audit log
   *
   * Returns the entries of the workspace's audit log that the filters keep, newest first, as the list orders them, as a CSV or a JSON Lines file (PRD FR-TEN-08). The server reads them a page of 1,000 at a time, and writes each page before it reads the next, so that it never holds the whole range (AC2); an entry made after the export began is not in it, nor, unless a later page reaches its time, one whose change was still under way as the export began. The CSV, whose records end with CRLF, has a record of each entry, after a first record of its columns, the JSON's names of an entry's fields, in the order of the list's: id, created_at, action, result, actor_user_id, actor_name, actor_token_id, subject_kind, subject_id, project_id, ip, user_agent, request_id, and metadata, a JSON object; a single quote is written at the start of a cell, and after each semicolon, carriage return, or line feed within one, wherever what follows, past any double quotes, starts with =, +, -, @, or a tab, so that a spreadsheet shows it as text and never evaluates it, as for a text export. The JSON Lines file has a line of each entry, an object as the list's items are, and is not altered. Content-Disposition names the file, as an attachment. The export needs the audit_export feature of the workspace's plan, which every workspace of a self-hosted instance has, or is answered with 403 feature_unavailable, whose details.feature names it. The session, the user's account and role, and the plan's audit_export are checked again before each page, and an export whose session has ended, as once its user signs out everywhere or changes their password, whose user may no longer read the log, as once they are demoted or their account is suspended, whose workspace's plan no longer has the feature, whose read fails, or whose client takes less than 32 KiB more of it in a minute, ends its answer early, by closing the connection, so that a file cut short is never taken for a whole one. The connection is closed once the answer ends. The audit log holds an entry of each event of the workspace that PRD FR-TEN-07 lists, as a member's role change, an invitation, a project's creation or deletion, a release, an export, and a refused use of an API token, which nothing changes, and which the instance keeps for as long as its STORYCREEP_AUDIT_RETENTION_DAYS says, 365 days by default. The events that belong to no workspace, as a sign-in, are in no workspace's log. Only an owner or an admin of the workspace reads it (§5.6), whatever grants they have on its projects, and anyone else with a role in it is answered with 403 insufficient_role. Each entry holds the IP address and the user agent that it was asked from, and its actor's display name, which are personal data. actor, action, project, from, and to narrow it, each left out keeping every entry. An ID of the wrong kind is answered with 400 invalid_id, and a time without its offset from UTC with 422 validation_failed. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Exports share a rate limit of 60 an hour for each IP address, and 30 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  exportAuditLog: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      query?: {
        /** An action of the audit log, as project.create: keeps the entries of the action. Only the actions of a workspace are listed, as a sign-in belongs to none. */
        action?: "workspace.create" | "workspace.delete" | "workspace.restore" | "workspace.purge" | "workspace.retention_change" | "workspace.two_factor_change" | "workspace.ownership_transfer" | "membership.create" | "membership.role_change" | "membership.remove" | "invite.create" | "invite.resend" | "invite.revoke" | "invite.accept" | "project.create" | "project.delete" | "project.restore" | "project.purge" | "project.publish_policy_change" | "snapshot.publish" | "project.export" | "workspace.export" | "project.import" | "project.duplicate" | "project_grant.create" | "project_grant.change" | "project_grant.remove" | "token.create" | "token.revoke" | "token.use_denied" | "playtest_link.create" | "playtest_link.revoke" | "workspace.suspend" | "workspace.unsuspend";
        /** The ID of an account, usr_…: keeps the entries of what it did, with a session or with one of its API tokens, whether or not it is still a member, or still exists */
        actor?: string;
        /** The format of the file: csv, as RFC 4180 has it, in UTF-8 with a byte order mark, or jsonl, JSON Lines, the lossless format. Without it, csv. */
        format?: "csv" | "jsonl";
        /** A time, as RFC 3339 writes it, with its offset from UTC, as 2026-12-01T00:00:00Z: keeps the entries made at it or later, to the nanosecond, although an entry's time is to the microsecond */
        from?: string;
        /** The ID of a project of the workspace, prj_…, in its trash or deleted for good too: keeps the entries of the project, those whose subject it is, as its creation and its deletion, and those whose metadata's project_id names it, as a grant on it, the creation or the revocation of an API token narrowed to it, or a release of it, but not a refused use of such a token, whose metadata names no project */
        project?: string;
        /** A time, as for from: keeps the entries made before it, so that a range of days is from the first day's midnight to the midnight after the last */
        to?: string;
      };
    };
    responses: {
      200: Blob;
    };
  };
  /**
   * Export the draft
   *
   * Returns the files of the project's draft as it is now, as a zip of the published layout, at the version of the published game format that schema asks for, or, without it, at the version that the server writes, read as of one moment (PRD FR-SYNC-01, §7.8), as a game's draft pull fetches it. It is always marked as the draft's: its manifest's snapshot has the channel draft, the draft's content hash, and when it was exported, as pulledAt, and neither an ID nor a version, which a draft has none of, and Content-Disposition names it as the draft's. What the draft holds that no release may, as a condition that does not compile, it stands in for as play mode does, so that it is exported whatever validation would say of publishing it. The draft is not a release, so an API token needs project:read, and one that holds snapshot:read alone is answered with 403 insufficient_scope (PRD FR-SYNC-01 AC4). The zip holds a member of each file of the published layout (PRD §6.3), at its path, as storycreep.json or boards/harbour-intro.json, in the order of their paths, with no member of a directory, which the manifest lists with each file's SHA-256, and Content-Disposition names it, as an attachment. A release of the server always makes the same zip of the same files, and another release may compress them otherwise, so a client compares the files, by the manifest's hashes, not the zip's bytes. Asked with schema, the files are rendered at that version of the published format: down to an older version by the renderer of each version between, or up to a newer one by the migration to each, and they validate against that version's JSON Schemas (PRD FR-SYNC-01 AC2), with the manifest's hashes and content hash those of the files at that version. A version that the server does not read is answered with 409 schema_unsupported, with details.min and details.max, the oldest and the newest that it reads (AC3), and an older version that cannot express what the files hold with 409 schema_unrepresentable, which lists each value that it cannot express, so that nothing is dropped silently (PRD §6.4). A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Exports share a rate limit of 60 an hour for each IP address, 30 for each account, and 30 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  exportDraft: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The version of the published game format, its schemaVersion, that the files are rendered at: one of the versions that the server reads, which /version declares as published_schema, as the newest that the client reads too. Without it, the version that the server writes. */
        schema?: number;
      };
    };
    responses: {
      200: Blob;
    };
  };
  /**
   * Export the draft's text
   *
   * Returns the narrative text of the project's draft as it is now, read as of one moment, or of one of its boards, as a CSV or a JSON file (PRD FR-TEXT-05), of what is not in its trash. The file has a row of each text, an element's text, of the type body, and a connection's label, of the type choice, with the columns node_id, board (its name), node_title, speaker, text_type, text (the plain text), condition (the source of a choice's condition, as its author wrote it), word_count, and text_hash (sha256: and the SHA-256 of the plain text), as PRD FR-TEXT-05 and schema/rich-text/README.md define them. The speaker is a line of dialogue's: a choice has none, nor has a narration, even one that keeps the speaker that it had as dialogue, nor a line whose speaker is in the draft's trash. A body has no condition, and a text without plain text no row. The rows are in one order: the boards by ID, each board's nodes as its script view lists them, breadth-first from its entry node, and then those that it does not reach, by ID, and each node's text before its choices, in the order that the flow offers them. So an unchanged project exports the same bytes, and the word counts of a draft's rows add up to its writing statistics (GET /api/v1/projects/{project_id}/statistics) whenever those say complete, as until then they leave out a text that their job has yet to count, which the export holds. In the CSV, whose records end with CRLF, a single quote is written at the start of a text cell that starts with a carriage return or a line feed, and at the start of a text cell, and after each semicolon, carriage return, or line feed within one, wherever what follows, past any double quotes, starts with =, +, -, @, or a tab, so that a spreadsheet shows it as text and never evaluates it, whether its list separator is a comma or a semicolon, which starts a new cell at each of those. The JSON, an object of the project, the source, the board if the export is narrowed to one, the total of words, and the rows, is not altered, and the hash is always of the original text. Content-Disposition names the file, as an attachment. A board that is not an ID of a board is answered with 400 invalid_id. A board that the draft does not have, or that is in its trash, is answered with 404 not_found. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Exports share a rate limit of 60 an hour for each IP address, 30 for each account, and 30 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  exportDraftText: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The ID of a board: only that board's text is exported. Without it, or with it empty, the whole project's. */
        board?: string;
        /** The format of the file: csv, as RFC 4180 has it, in UTF-8 with a byte order mark, or json, the lossless format. Without it, csv. */
        format?: "csv" | "json";
      };
    };
    responses: {
      200: Blob;
    };
  };
  /**
   * Export a snapshot
   *
   * Returns a ready snapshot's files as a zip of the published layout, at the version of the published game format that schema asks for, or, without it, at the snapshot's own version, as its schema_version names it, the files that its build stored, byte for byte (PRD FR-SNAP-02, FR-SYNC-01 AC1): what a game pulls (PRD §7.5), and what a release's download is. A snapshot that is building, or that failed, has no files, and is answered with 409 snapshot_not_ready, whose details.status says which. The zip holds a member of each file of the published layout (PRD §6.3), at its path, as storycreep.json or boards/harbour-intro.json, in the order of their paths, with no member of a directory, which the manifest lists with each file's SHA-256, and Content-Disposition names it, as an attachment. A release of the server always makes the same zip of the same files, and another release may compress them otherwise, so a client compares the files, by the manifest's hashes, not the zip's bytes. Asked with schema, the files are rendered at that version of the published format: down to an older version by the renderer of each version between, or up to a newer one by the migration to each, and they validate against that version's JSON Schemas (PRD FR-SYNC-01 AC2), with the manifest's hashes and content hash those of the files at that version. A version that the server does not read is answered with 409 schema_unsupported, with details.min and details.max, the oldest and the newest that it reads (AC3), and an older version that cannot express what the files hold with 409 schema_unrepresentable, which lists each value that it cannot express, so that nothing is dropped silently (PRD §6.4). A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A snapshot that the project does not have is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope snapshot:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Exports share a rate limit of 60 an hour for each IP address, 30 for each account, and 30 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  exportSnapshot: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
        /** The snapshot's ID */
        snapshot_id: string;
      };
      query?: {
        /** The version of the published game format, its schemaVersion, that the files are rendered at: one of the versions that the server reads, which /version declares as published_schema, as the newest that the client reads too. Without it, the snapshot's own version. */
        schema?: number;
      };
    };
    responses: {
      200: Blob;
    };
  };
  /**
   * Export a snapshot's text
   *
   * Returns the narrative text of a ready snapshot, or of one of its boards, as a CSV or a JSON file (PRD FR-TEXT-05), as its files hold it. A snapshot that is building, or that failed, has no files, and is answered with 409 snapshot_not_ready, whose details.status says which. A snapshot stored at a newer version of the published format than the server writes, as only a server that reads both versions holds, whose content the server's version cannot express, is answered with 409 schema_unrepresentable, whose details.schema is the server's version and details.constructs lists each value that it cannot express (PRD §6.4). The file has a row of each text, an element's text, of the type body, and a connection's label, of the type choice, with the columns node_id, board (its name), node_title, speaker, text_type, text (the plain text), condition (the source of a choice's condition, as its author wrote it), word_count, and text_hash (sha256: and the SHA-256 of the plain text), as PRD FR-TEXT-05 and schema/rich-text/README.md define them. The speaker is a line of dialogue's: a choice has none, nor has a narration, even one that keeps the speaker that it had as dialogue, nor a line whose speaker is in the draft's trash. A body has no condition, and a text without plain text no row. The rows are in one order: the boards by ID, each board's nodes as its script view lists them, breadth-first from its entry node, and then those that it does not reach, by ID, and each node's text before its choices, in the order that the flow offers them. So an unchanged project exports the same bytes, and the word counts of a draft's rows add up to its writing statistics (GET /api/v1/projects/{project_id}/statistics) whenever those say complete, as until then they leave out a text that their job has yet to count, which the export holds. In the CSV, whose records end with CRLF, a single quote is written at the start of a text cell that starts with a carriage return or a line feed, and at the start of a text cell, and after each semicolon, carriage return, or line feed within one, wherever what follows, past any double quotes, starts with =, +, -, @, or a tab, so that a spreadsheet shows it as text and never evaluates it, whether its list separator is a comma or a semicolon, which starts a new cell at each of those. The JSON, an object of the project, the source, the board if the export is narrowed to one, the total of words, and the rows, is not altered, and the hash is always of the original text. Content-Disposition names the file, as an attachment. A board that is not an ID of a board is answered with 400 invalid_id. A board that the snapshot does not have is answered with 404 not_found. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A snapshot that the project does not have is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Exports share a rate limit of 60 an hour for each IP address, 30 for each account, and 30 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  exportSnapshotText: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
        /** The snapshot's ID */
        snapshot_id: string;
      };
      query?: {
        /** The ID of a board: only that board's text is exported. Without it, or with it empty, the whole project's. */
        board?: string;
        /** The format of the file: csv, as RFC 4180 has it, in UTF-8 with a byte order mark, or json, the lossless format. Without it, csv. */
        format?: "csv" | "json";
      };
    };
    responses: {
      200: Blob;
    };
  };
  /**
   * Get the signed-in account
   *
   * Returns the signed-in account as its own user sees it: its email address, its display name, the locale that the user prefers, if any, whether the address is verified, its two-factor authentication, the keyboard shortcuts that the user remapped, and whether it is emailed the mentions of its user. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getAccount: {
    input: Record<string, never>;
    responses: {
      200: AccountBody;
    };
  };
  /**
   * Read the instance's effective configuration
   *
   * Returns every configuration key's effective value and where it came from, with the value of a secret key redacted, and the user and the password of a URL in any other replaced by <redacted> (PRD FR-ADMIN-03 AC2), the capabilities that it resolves to, and its warnings. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getAdminConfiguration: {
    input: Record<string, never>;
    responses: {
      200: AdminConfigurationBody;
    };
  };
  /**
   * Read the overview of the instance
   *
   * Returns the server's version and build, the database's version and migrations, the health of the job queue, what the instance holds, counted across its workspaces, which names nothing that they hold, when the last backup was taken, with a warning where none has been or the last is more than 7 days old, and whether the instance sends email (PRD FR-ADMIN-03, R13). A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getAdminOverview: {
    input: Record<string, never>;
    responses: {
      200: AdminOverviewBody;
    };
  };
  /**
   * Get an annotation
   *
   * Returns an annotation of one of the project's boards, a group frame or a note (PRD FR-EDIT-12). They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type annotation.* create, change, move, delete, and restore them, which an owner, an admin, or an editor of the project may send. Annotations are no part of the story, and no release holds one. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). An annotation that the project does not have, or that is in its trash, itself or with its board, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getAnnotation: {
    input: {
      path: {
        /** The annotation's ID */
        annotation_id: string;
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: Annotation;
    };
  };
  /**
   * Get an asset
   *
   * Returns an asset of a project: its type, size, and hash. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). An asset that the project does not have, as one of another project, is answered with 404 not_found too, whatever its ID. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getAsset: {
    input: {
      path: {
        /** The asset's ID */
        asset_id: string;
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: Asset;
    };
  };
  /**
   * Get an asset's file
   *
   * Serves an asset's file, as it is stored. The answer depends on where the instance stores its files (STORYCREEP_ASSET_STORAGE). The local driver's files are served by this route, with the file's type, Content-Security-Policy: sandbox, X-Content-Type-Options: nosniff, and Content-Disposition: inline for an image, which every asset is, and attachment for any other type (PRD FR-ASSET-02 AC3), an ETag, which If-None-Match revalidates with 304, and Cache-Control: private, max-age=300, so that a browser uses its copy for 5 minutes, as long as a URL of an S3 bucket works, before it asks again, and the server checks the user's access again. An S3 bucket's are answered with 302 Found, whose Location is a URL of the bucket that the server signs for 5 minutes, with the file's type, its Content-Disposition, and Cache-Control: private, max-age=300 fixed in its signature, and the redirect has Cache-Control: private, max-age=240, so that a browser that follows it again from its cache reaches a URL that still works. The bucket's origin is not the application's, so a file read from it reaches nothing of the application's (NFR-SEC-10); a client that reads the file with fetch, rather than showing it as an image, follows the redirect there, so the bucket's CORS rules must then allow the application's origin. Either way, the server checks the user's access to the project before it reads anything of the file, so that no URL reads another workspace's file, whatever it guesses (FR-ASSET-01 AC2). A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). An asset that the project does not have, as one of another project, is answered with 404 not_found too, whatever its ID. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getAssetContent: {
    input: {
      path: {
        /** The asset's ID */
        asset_id: string;
        /** The project's ID */
        project_id: string;
      };
      headers?: {
        /** The ETag of the file that the client has, which is answered with 304 Not Modified while it is current */
        "If-None-Match"?: string;
      };
    };
    responses: {
      200: Blob;
      302: undefined;
      304: undefined;
    };
  };
  /**
   * Get an asset's thumbnail
   *
   * Serves an asset's thumbnail: a PNG image that fits in 256 × 256 pixels, of a PNG, JPEG, GIF, or WebP image larger than that, or else the file itself, which is also served until the thumbnail is made, soon after the upload, and for an image whose thumbnail cannot be made. Until the thumbnail is made, the local driver's file, and a 304, have Cache-Control: private, max-age=30 instead, and an S3 bucket's is answered with 302 Found to the file's own route, /content, with Cache-Control: private, max-age=30, so that a browser asks for the thumbnail again soon after it is made, and reads the file meanwhile as it keeps it from that route. The local driver serves the file so too in place of a thumbnail that its directory lost, as one that was not copied with the files, until the server makes the thumbnail again. The answer depends on where the instance stores its files (STORYCREEP_ASSET_STORAGE). The local driver's files are served by this route, with the file's type, Content-Security-Policy: sandbox, X-Content-Type-Options: nosniff, and Content-Disposition: inline for an image, which every asset is, and attachment for any other type (PRD FR-ASSET-02 AC3), an ETag, which If-None-Match revalidates with 304, and Cache-Control: private, max-age=300, so that a browser uses its copy for 5 minutes, as long as a URL of an S3 bucket works, before it asks again, and the server checks the user's access again. An S3 bucket's are answered with 302 Found, whose Location is a URL of the bucket that the server signs for 5 minutes, with the file's type, its Content-Disposition, and Cache-Control: private, max-age=300 fixed in its signature, and the redirect has Cache-Control: private, max-age=240, so that a browser that follows it again from its cache reaches a URL that still works. The bucket's origin is not the application's, so a file read from it reaches nothing of the application's (NFR-SEC-10); a client that reads the file with fetch, rather than showing it as an image, follows the redirect there, so the bucket's CORS rules must then allow the application's origin. Either way, the server checks the user's access to the project before it reads anything of the file, so that no URL reads another workspace's file, whatever it guesses (FR-ASSET-01 AC2). A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). An asset that the project does not have, as one of another project, is answered with 404 not_found too, whatever its ID. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getAssetThumbnail: {
    input: {
      path: {
        /** The asset's ID */
        asset_id: string;
        /** The project's ID */
        project_id: string;
      };
      headers?: {
        /** The ETag of the file that the client has, which is answered with 304 Not Modified while it is current */
        "If-None-Match"?: string;
      };
    };
    responses: {
      200: Blob;
      302: undefined;
      304: undefined;
    };
  };
  /**
   * Read an authoring export
   *
   * Returns the export: where its build is, and, once it is ready, the archive's size, whether it is larger than the instance's import limit, and its name. Only the user who asked for an export reads it, and an export of anyone else, or one that has expired, is answered with 404 not_found. **A full export contains personal data**: the comments, and the display names of the people who wrote, resolved, or are mentioned in them, saved play states, muted findings, or published releases, and the names that the testers of a playtest gave with their feedback. The profile content leaves all of it out. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope export:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getAuthoringExport: {
    input: {
      path: {
        /** The export's ID */
        export_id: string;
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: AuthoringExportBody;
    };
  };
  /**
   * Get a board
   *
   * Returns a board of the project. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the types board.* and folder.* create, rename, move, delete, and restore them. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A board that the project does not have, or that is in its trash, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getBoard: {
    input: {
      path: {
        /** The board's ID */
        board_id: string;
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: Board;
    };
  };
  /**
   * Get a component
   *
   * Returns a component of the project, with its description and the values that it holds of its type's attribute definitions that are not in the project's trash. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the types component_type.*, attribute.*, and component.* create, rename, rekey, retype, move, delete, and restore them, and change their values. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A component that the project does not have, or that is in its trash, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getComponent: {
    input: {
      path: {
        /** The component's ID */
        component_id: string;
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: Component;
    };
  };
  /**
   * Get a component type
   *
   * Returns a component type of the project, with its attribute definitions that are not in the project's trash. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the types component_type.*, attribute.*, and component.* create, rename, rekey, retype, move, delete, and restore them, and change their values. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A type that the project does not have, or that is in its trash, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getComponentType: {
    input: {
      path: {
        /** The component type's ID */
        component_type_id: string;
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: ComponentType;
    };
  };
  /**
   * Get a connection
   *
   * Returns a connection of the project, with its label. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type connection.* create, relabel, reconnect, reorder, delete, and restore them. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A connection that the project does not have, or that is in its trash, itself or with one of its nodes or its board, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getConnection: {
    input: {
      path: {
        /** The connection's ID */
        connection_id: string;
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: Connection;
    };
  };
  /**
   * Get the dependencies between a project's boards
   *
   * Returns the graph of the dependencies between the project's boards (PRD FR-DEP-02), as of one moment: its boards that are not in its trash, each with how many other boards it depends on and how many depend on it, which its badge shows, whatever the kinds of the edges between them, and its edges, each from the board that another depends on to that other board, with its kind and how many contributions it has, which GET /api/v1/projects/{project_id}/dependencies/{from_board_id}/{to_board_id} lists. An edge of the kind variable or attribute leaves a board that writes a variable, or a component's attribute, for another board that reads it; one of the kind jumper leaves a board that has a jumper for another that its target is on; and one of the kind visit leaves a board for another one of whose expressions reads whether a node of the first was visited, by visited() or visits(), as playing the first changes what the other allows. A component's attribute is the pair of the component and its definition, so that a board that writes elara.trust and another that reads mira.trust have no edge between them. The edges are those of the sites, the nodes, and the boards that are not in the project's trash, and none joins a board to itself, as a dependency within a board is none between boards. Each filter keeps the contributions that it names, and so the edges that have any, and filters that name nothing in common keep nothing; a filter by an ID that the project does not have keeps nothing either, but one by an ID whose UUID is all zeros, which no entity has, is no filter, as if it were left out. The badges count the edges that the filters keep, and each edge the contributions that they keep, and every board is listed whatever they keep. The graph is one document, which the server computes anew for each request, rather than a list of pages, so that its boards, its edges, and their counts are all of one state of the draft, which its seq names. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getDependencyGraph: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The ID of an attribute's definition: only the contributions of the attributes of that definition, of any component, are kept, and so only the edges of the kind attribute that they contribute to */
        attribute_id?: string;
        /** The ID of a board: only the edges that leave it or enter it are kept, and every board is still listed */
        board_id?: string;
        /** The ID of a component: only the contributions of its attributes are kept, and so only the edges of the kind attribute that they contribute to */
        component_id?: string;
        /** A kind of edge: only the edges of that kind are kept. Without it, those of every kind. */
        kind?: "variable" | "attribute" | "jumper" | "visit";
        /** The ID of a variable: only its contributions are kept, and so only the edges of the kind variable that it contributes to */
        variable_id?: string;
      };
    };
    responses: {
      200: Graph;
    };
  };
  /** Report that the process is alive */
  getHealth: {
    input: Record<string, never>;
    responses: {
      200: StatusBody;
    };
  };
  /**
   * Get what the instance offers
   *
   * Says whether the instance sends email, so that a page can say that email is not configured, and where the links that reset a password and verify an email address come from; whether its first-run setup is pending; who can register an account; and the instance's default locale. Requests that read share a rate limit of 1,200 a minute for each IP address. The RateLimit headers say how much is left of the limit of the IP address, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getInstance: {
    input: Record<string, never>;
    responses: {
      200: InstanceBody;
    };
  };
  /**
   * Propose the next snapshot's version
   *
   * Returns the version that the server proposes for the project's next snapshot (PRD §7.3): a patch bump of the newest version of its snapshots that are building or ready, which it names too, or 0.1.0 for a project that has none. The author may publish any version that is greater than the newest. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope snapshot:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getNextSnapshotVersion: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: Proposal;
    };
  };
  /**
   * Get a node
   *
   * Returns a node of the project, an element with its text. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type node.* create, change, move, duplicate, delete, and restore them. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A node that the project does not have, or that is in its trash, itself or with its board, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getNode: {
    input: {
      path: {
        /** The node's ID */
        node_id: string;
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: Node;
    };
  };
  /**
   * Get a node's writing statistics
   *
   * Returns the writing statistics of the node: how many words and characters its text and the labels of the connections that leave it have, and how many of those connections are choices, and how many conditions they and the node's outputs have, which add up, over a board's nodes, to the board's statistics (GET /api/v1/projects/{project_id}/statistics). A text is an element's text or the label of a connection, whose words and characters are counted as PRD FR-TEXT-05 and FR-TEXT-06 define them, a mention as its component's name and a value reference as its keys in braces, without the global. or cmp. that an expression writes where one key shadows another, once, as it changes, rather than at each read, so that the statistics hold an edit as soon as its batch is answered (FR-TEXT-06 AC1). They are of what is not in the project's trash, and of the project's draft as of one moment, its seq, so that a batch that commits meanwhile is in them whole or not at all. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A node that the project does not have, or that is in its trash, itself or with its board, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getNodeStatistics: {
    input: {
      path: {
        /** The node's ID */
        node_id: string;
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: NodeStatistics;
    };
  };
  /**
   * Get the API's OpenAPI document
   *
   * The OpenAPI 3.1 document of the server's operations, this one included. It is the same for every server of a release, and is committed to the repository as schema/api/v1/openapi.json. Requests that read share a rate limit of 1,200 a minute for each IP address. The RateLimit headers say how much is left of the limit of the IP address, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getOpenAPIDocument: {
    input: {
      headers?: {
        /** The ETag of the copy of the document that the client has */
        "If-None-Match"?: string;
      };
    };
    responses: {
      200: Record<string, unknown>;
      304: undefined;
    };
  };
  /**
   * Read a personal-data export
   *
   * Returns the export: where its build is, and, once it is ready, the archive's size and its name. Only the user who asked for an export reads it, signed in, and an export of anyone else, or one that has expired, is answered with 404 not_found. **The archive contains personal data**, all of it about the user: the account and its email address, the IP addresses and user agents of its sessions and of the audit log's entries of what the user did, which are whole, and so name, by their IDs, what and whom the user did it to, and the comments that they wrote. It holds no password, no hash of one, and no secret of a session, an API token, or a link. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getPersonalDataExport: {
    input: {
      path: {
        /** The export's ID */
        export_id: string;
      };
    };
    responses: {
      200: PersonalExportBody;
    };
  };
  /**
   * Get a saved play state
   *
   * Returns a saved play state of the project, with its state, a save state of the project's flow (PRD §8.5), as it was saved, each number written in its shortest form, as a runtime writes it, which play mode loads as a starting point (PRD FR-PLAY-05). They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type play_state.* save, rename, replace the state of, delete, and restore them, which an owner, an admin, or an editor of the project may send. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A play state that the project does not have, or that is in its trash, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getPlayState: {
    input: {
      path: {
        /** The play state's ID */
        play_state_id: string;
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: PlayStateBody;
    };
  };
  /**
   * Get a project
   *
   * Returns a project, with the role that the signed-in user acts with on it. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope snapshot:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getProject: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: ProjectBody;
    };
  };
  /**
   * Read an import
   *
   * Returns the import: which chunks of its upload are stored, how far its job is, and what it did or why it was refused. Only the user who asked for an import reads it, and an import of anyone else, or one that has expired, is answered with 404 not_found. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getProjectImport: {
    input: {
      path: {
        /** The import's ID */
        import_id: string;
        /** The workspace's ID */
        workspace_id: string;
      };
    };
    responses: {
      200: ProjectImportBody;
    };
  };
  /**
   * Get a project's writing statistics
   *
   * Returns the writing statistics of the project and of each of its boards: how many words and characters their texts have, and how many nodes, choices, and conditions they have, the boards' adding up to the project's. A text is an element's text or the label of a connection, whose words and characters are counted as PRD FR-TEXT-05 and FR-TEXT-06 define them, a mention as its component's name and a value reference as its keys in braces, without the global. or cmp. that an expression writes where one key shadows another, once, as it changes, rather than at each read, so that the statistics hold an edit as soon as its batch is answered (FR-TEXT-06 AC1). They are of what is not in the project's trash, and of the project's draft as of one moment, its seq, so that a batch that commits meanwhile is in them whole or not at all. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getProjectStatistics: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: ProjectStatistics;
    };
  };
  /**
   * Get a quest
   *
   * Returns a quest of the project, with its description and its tasks that are not in the project's trash, in their order. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the types quest.* and quest_task.* create, rename, rekey, describe, move, delete, and restore them, and say whether a quest completes itself and whether a task is optional. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A quest that the project does not have, or that is in its trash, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getQuest: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
        /** The quest's ID */
        quest_id: string;
      };
    };
    responses: {
      200: Quest;
    };
  };
  /**
   * Report whether the server can serve
   *
   * Answers 200 when the server has finished starting, the database has every migration applied, and the database answers. Otherwise it answers 503 with not_ready, and details.reason says why.
   */
  getReadiness: {
    input: Record<string, never>;
    responses: {
      200: StatusBody;
    };
  };
  /**
   * Get the session of the request
   *
   * Returns the signed-in account's ID, the session of the request, and its CSRF token, which a page that the browser loads again reads here. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getSession: {
    input: Record<string, never>;
    responses: {
      200: SignedInBody;
    };
  };
  /**
   * Get what first-run setup asks for
   *
   * Tells a setup screen that the instance's first-run setup is pending, and whether it can choose the signup policy, the SMTP server, and the bucket of the assets' files. Once setup has completed, the answer is 404 not_found, for everyone, and stays so. Requests that read share a rate limit of 1,200 a minute for each IP address. The RateLimit headers say how much is left of the limit of the IP address, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getSetup: {
    input: Record<string, never>;
    responses: {
      200: SetupBody;
    };
  };
  /**
   * Get a snapshot
   *
   * Returns a snapshot of the project: its version, its note, who published it and when, and where it is in its lifecycle (PRD §7.3), building until its build ends, then ready, with its content hash, its schema version, and its entity counts, or failed, with its failure_code, which a client reads to learn how a publication ended. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A snapshot that the project does not have is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope snapshot:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getSnapshot: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
        /** The snapshot's ID */
        snapshot_id: string;
      };
    };
    responses: {
      200: Snapshot;
    };
  };
  /**
   * Get a snapshot's validation report
   *
   * Returns the validation report that the snapshot's build computed and stored with it (PRD FR-DEP-04 AC2): the report of the draft as of the snapshot's source_seq, as GET /api/v1/projects/{project_id}/validation reports a draft, with its messages in the request's locale, which describes exactly what the build read, and so a ready snapshot's files (AC4), or why a failed one failed. It needs the scope project:read of an API token, since a failed snapshot's report is of a draft that was never released. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A snapshot that the project does not have is answered with 404 not_found. So is a snapshot that holds no report: one that is building still, or whose build failed before it read the draft. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getSnapshotValidation: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
        /** The snapshot's ID */
        snapshot_id: string;
      };
    };
    responses: {
      200: Report;
    };
  };
  /**
   * Get a variable
   *
   * Returns a variable of the project. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type variable.* create, rename, describe, retype, rescope, move, delete, and restore them, and change their defaults and reset_on_enter. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A variable that the project does not have, or that is in its trash, as one of a board in the trash is, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getVariable: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
        /** The variable's ID */
        variable_id: string;
      };
    };
    responses: {
      200: Variable;
    };
  };
  /** Describe the server's build */
  getVersion: {
    input: Record<string, never>;
    responses: {
      200: VersionBody;
    };
  };
  /**
   * Get a workspace
   *
   * Returns a workspace, with the role that the signed-in user acts with in it. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a workspace other than the one that the request's API token belongs to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope snapshot:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getWorkspace: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
    };
    responses: {
      200: WorkspaceBody;
    };
  };
  /**
   * Read an export of a workspace
   *
   * Returns the export: where its build is, and, once it is ready, the archive's size, how many projects it holds, and its name. Only an owner of the workspace may export it: an admin is answered with 403 owner_required, and an editor, a commenter, or a viewer with 403 insufficient_role. Only the owner who asked for an export reads it, while they are an owner, and an export of anyone else, or one that has expired, is answered with 404 not_found. **The archive contains personal data**: the members' display names and email addresses, the audit log's IP addresses and user agents, and each project's comments, the names of the people involved, and the names that the testers of its playtests gave with their feedback. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getWorkspaceExport: {
    input: {
      path: {
        /** The export's ID */
        export_id: string;
        /** The workspace's ID */
        workspace_id: string;
      };
    };
    responses: {
      200: WorkspaceExportBody;
    };
  };
  /**
   * Get a workspace's usage
   *
   * Returns how much the workspace uses of each thing that the plans meter, and, for those that its plan limits, the limit and whether it uses 80% of it or more, which the workspace's settings and the invitation dialog show. A change that would take the workspace past a limit is refused with 409 limit_exceeded. A self-hosted instance limits nothing, unless STORYCREEP_WORKSPACE_LIMITS caps a limit. Only an owner or an admin of the workspace may read it, as its settings, and anyone else with a role in it is answered with 403 insufficient_role. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  getWorkspaceUsage: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
    };
    responses: {
      200: UsageBody;
    };
  };
  /**
   * Open the sample project
   *
   * Imports the sample project, The Lighthouse Keeper, as a new project of the workspace, with fresh IDs, and answers 201 with it (PRD FR-PROJ-05). The sample is an authoring export that the server holds: three boards of a short story, with variables, components, a quest, gating across boards, and a warning of the validation to look at. Each request adds another project. Only an owner or an admin of the workspace may, and anyone else with a role in it is answered with 403 insufficient_role; a workspace that has as many projects as its plan allows is answered with 409 limit_exceeded. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Exports share a rate limit of 60 an hour for each IP address, and 30 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is export, and whose Retry-After header says how many seconds to wait.
   */
  importSampleProject: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      201: ProjectBody;
    };
  };
  /**
   * Take a link that resets a password
   *
   * Returns a link that resets the password of the active account that the email address belongs to, which lasts an hour, and is used once with POST /api/v1/auth/password-reset/confirm. It is for an instance that sends no email, whose links an instance admin gives out instead, to the account's user alone, because whoever holds a link can use it; an instance that sends email answers 403 email_configured. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. An address that belongs to no active account is answered with 404 not_found. The audit log records the issue. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  issuePasswordResetLink: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: IssueLinkBody;
    };
    responses: {
      201: LinkBody;
    };
  };
  /**
   * Take a link that verifies an email address
   *
   * Returns a link that verifies the email address of the active account that it belongs to, which lasts 24 hours, and is used once with POST /api/v1/auth/verify-email. It is for an instance that sends no email, whose links an instance admin gives out instead, to the account's user alone, because whoever holds a link can use it; an instance that sends email answers 403 email_configured. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. An address that belongs to no active account is answered with 404 not_found. The audit log records the issue. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  issueVerificationLink: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: IssueLinkBody;
    };
    responses: {
      201: LinkBody;
    };
  };
  /**
   * Leave feedback with a playtest link
   *
   * Posts what a tester writes as a comment of the project, the first of a thread, on the node that they are at, which its members read, answer, and resolve as any other (PRD FR-PLAY-07, FR-COMMENT-01). The comment has no author: it shows the version that was played, the link's name, and the tester's name, if they gave one. It mentions and notifies nobody, and the answer tells nothing of it. A request sent again, as after an answer that was lost, posts the feedback again. A project that is archived, or that has no board outside its trash, takes none, and answers 409 playtest_feedback_closed. Each link takes 200 comments an hour, from all of its testers together, in each clock hour (UTC), of which feedback that comes while the project takes none uses up none, and answers one past them with 429 rate_limited, whose details.bucket is playtest_feedback. It needs no account: the body holds the link's token, and its password, if it asks for one, and the request's session or API token, if it has one, changes nothing. The link is checked at each request, so that one that is revoked is refused from the next request on (AC2), and works only while the user who made it could make it. A token that is no link's, and a link that does not work, are answered with 404 playtest_link_invalid, whatever the reason, and a link that asks for a password, sent none or another one, with 403 playtest_password_required. Requests made with a playtest link share a rate limit of 30 a minute for each IP address. The RateLimit headers say how much is left of the limit of the IP address, and a request over a limit is answered with 429 rate_limited, whose details.bucket is playtest, and whose Retry-After header says how many seconds to wait.
   */
  leavePlaytestFeedback: {
    input: {
      body: PlaytestFeedbackInputBody;
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * List the background jobs
   *
   * Lists the background jobs that wait, run, failed their last attempt, or are dead, newest first, but those completed, with category and kind narrowing the list (PRD FR-JOBS-02). A dead job stays listed for 7 days. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listAdminJobs: {
    input: {
      query?: {
        /** Keeps the jobs of the category; without it, every job but those completed */
        category?: "queued" | "running" | "failed" | "dead";
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** Keeps the jobs of the kind, as snapshot_build */
        kind?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageAdminJobBody;
    };
  };
  /**
   * List the instance's accounts
   *
   * Lists the instance's accounts, active, suspended, and those whose deletion is pending, but the accounts that imported archives made, which no one signs in as, in the order of their IDs, oldest first, with query and status narrowing the list (PRD FR-ADMIN-03). A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listAdminUsers: {
    input: {
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
        /** Keeps the accounts whose email address or display name holds it, in any case */
        query?: string;
        /** Keeps the accounts of the status */
        status?: "active" | "suspended" | "pending_deletion";
      };
    };
    responses: {
      200: PageAdminUserBody;
    };
  };
  /**
   * List the instance's workspaces
   *
   * Lists the instance's workspaces, whatever their status, in the order of their IDs, oldest first, with query and status narrowing the list, each with how many members and projects it has, and the storage that it uses, which name nothing that it holds (PRD FR-ADMIN-03). A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listAdminWorkspaces: {
    input: {
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
        /** Keeps the workspaces whose name or slug holds it, in any case */
        query?: string;
        /** Keeps the workspaces of the status */
        status?: "active" | "suspended" | "pending_deletion";
      };
    };
    responses: {
      200: PageAdminWorkspaceBody;
    };
  };
  /**
   * List a workspace's audit log
   *
   * Lists the entries of the workspace's audit log that the filters keep, newest first, by when each was made and then by its ID, a page at a time (PRD FR-TEN-08 AC1). Each entry that the log holds as the first page is read is on exactly one page, as entries are added: an entry made after a page was read is newer than every entry on it, so a later page, which holds older ones, never shows it. An entry has the time at which its change began, so one whose change was still under way as a page was read shows on a later page if it is older than every entry on that page, and else on none, as one made after the read; a list read again from its first page shows it. The audit log holds an entry of each event of the workspace that PRD FR-TEN-07 lists, as a member's role change, an invitation, a project's creation or deletion, a release, an export, and a refused use of an API token, which nothing changes, and which the instance keeps for as long as its STORYCREEP_AUDIT_RETENTION_DAYS says, 365 days by default. The events that belong to no workspace, as a sign-in, are in no workspace's log. Only an owner or an admin of the workspace reads it (§5.6), whatever grants they have on its projects, and anyone else with a role in it is answered with 403 insufficient_role. Each entry holds the IP address and the user agent that it was asked from, and its actor's display name, which are personal data. actor, action, project, from, and to narrow it, each left out keeping every entry. An ID of the wrong kind is answered with 400 invalid_id, and a time without its offset from UTC with 422 validation_failed. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listAuditLog: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      query?: {
        /** An action of the audit log, as project.create: keeps the entries of the action. Only the actions of a workspace are listed, as a sign-in belongs to none. */
        action?: "workspace.create" | "workspace.delete" | "workspace.restore" | "workspace.purge" | "workspace.retention_change" | "workspace.two_factor_change" | "workspace.ownership_transfer" | "membership.create" | "membership.role_change" | "membership.remove" | "invite.create" | "invite.resend" | "invite.revoke" | "invite.accept" | "project.create" | "project.delete" | "project.restore" | "project.purge" | "project.publish_policy_change" | "snapshot.publish" | "project.export" | "workspace.export" | "project.import" | "project.duplicate" | "project_grant.create" | "project_grant.change" | "project_grant.remove" | "token.create" | "token.revoke" | "token.use_denied" | "playtest_link.create" | "playtest_link.revoke" | "workspace.suspend" | "workspace.unsuspend";
        /** The ID of an account, usr_…: keeps the entries of what it did, with a session or with one of its API tokens, whether or not it is still a member, or still exists */
        actor?: string;
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** A time, as RFC 3339 writes it, with its offset from UTC, as 2026-12-01T00:00:00Z: keeps the entries made at it or later, to the nanosecond, although an entry's time is to the microsecond */
        from?: string;
        /** How many items the page holds at most */
        limit?: number;
        /** The ID of a project of the workspace, prj_…, in its trash or deleted for good too: keeps the entries of the project, those whose subject it is, as its creation and its deletion, and those whose metadata's project_id names it, as a grant on it, the creation or the revocation of an API token narrowed to it, or a release of it, but not a refused use of such a token, whose metadata names no project */
        project?: string;
        /** A time, as for from: keeps the entries made before it, so that a range of days is from the first day's midnight to the midnight after the last */
        to?: string;
      };
    };
    responses: {
      200: PageAuditEntryBody;
    };
  };
  /**
   * List your authoring exports of a project
   *
   * Lists the exports of the project that the user asked for and that have not expired, newest first. Only the user who asked for an export reads it, and an export of anyone else, or one that has expired, is answered with 404 not_found. **A full export contains personal data**: the comments, and the display names of the people who wrote, resolved, or are mentioned in them, saved play states, muted findings, or published releases, and the names that the testers of a playtest gave with their feedback. The profile content leaves all of it out. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope export:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listAuthoringExports: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageAuthoringExportBody;
    };
  };
  /**
   * List a board's annotations
   *
   * Lists the board's annotations, its group frames and its notes, that are not in the project's trash, in the order of their IDs, oldest first: what the board's canvas shows beside its nodes (PRD FR-EDIT-12). They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type annotation.* create, change, move, delete, and restore them, which an owner, an admin, or an editor of the project may send. Annotations are no part of the story, and no release holds one. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A board that the project does not have, or that is in its trash, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listBoardAnnotations: {
    input: {
      path: {
        /** The board's ID */
        board_id: string;
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageAnnotation;
    };
  };
  /**
   * List a board's connections
   *
   * Lists the board's connections that are not in the project's trash, each with its label, in the order of their IDs, oldest first: the arrows that the board's canvas shows between its nodes. A connection of a node in the trash is in the trash with it, and is not listed until the node is restored. The connections that leave a node are the choices that it offers, in the order of their order, then of their IDs without the prefix, cn_, each compared by its bytes. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type connection.* create, relabel, reconnect, reorder, delete, and restore them. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A board that the project does not have, or that is in its trash, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listBoardConnections: {
    input: {
      path: {
        /** The board's ID */
        board_id: string;
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageConnection;
    };
  };
  /**
   * List a board's nodes
   *
   * Lists the board's nodes that are not in the project's trash, each whole, an element with its text, in the order of their IDs, oldest first: what the board's canvas shows. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type node.* create, change, move, duplicate, delete, and restore them. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A board that the project does not have, or that is in its trash, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listBoardNodes: {
    input: {
      path: {
        /** The board's ID */
        board_id: string;
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageNode;
    };
  };
  /**
   * List the jumpers that target a board's nodes
   *
   * Lists the jumpers on the project's other boards, which are not in its trash, that target a node of the board that is not in its trash either, in the order of their IDs, oldest first: those that deleting the board would leave dangling, which a client warns of before it deletes the board, as the command board.delete, which refuses an unconfirmed deletion of such a board with 409 board_referenced, asks it to (PRD FR-PROJ-02 AC2). A jumper whose target is deleted already, or purged, dangles already, and is not listed. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type node.* create, change, move, duplicate, delete, and restore them. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A board that the project does not have, or that is in its trash, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listBoardReferrers: {
    input: {
      path: {
        /** The board's ID */
        board_id: string;
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageNode;
    };
  };
  /**
   * List a project's boards
   *
   * Lists the project's boards that are not in its trash, in the order of their IDs, oldest first. Each names its folder and its place among the folder's children, from which a client builds the tree of folders (GET /api/v1/projects/{project_id}/folders). They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the types board.* and folder.* create, rename, move, delete, and restore them. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listBoards: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageBoard;
    };
  };
  /**
   * List the authors of a project's comments
   *
   * Lists the users who wrote a comment of the project that is not deleted, of a thread that is shown, each with their display name, in the order of their IDs (PRD FR-COMMENT-01), by which the list of the project's comments is filtered, as a member who may not list the workspace's members, as a guest, sees them too. A thread is shown while one of its comments is not deleted and its target is not in the project's trash, nor there with what is, as a node with its board, or a connection with its node, and comes back as it was once the target is restored (PRD FR-COMMENT-01 AC2). Comments change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type comment.* post, edit, delete, and restore comments, and resolve and unresolve threads, which an owner, an admin, an editor, or a commenter of the project may send, but an edit, a deletion, or a restoration of a comment its author alone. The feedback of a playtest has no author: nobody edits it, and an owner, an admin, or an editor of the project deletes and restores it (PRD FR-PLAY-07). A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listCommentAuthors: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageCommentAuthor;
    };
  };
  /**
   * List a project's comments
   *
   * Lists the comments of the project's threads that are shown and that the filters keep, thread by thread, the newest thread first, by when its first comment was posted, and within a thread its first comment, then its replies, oldest first, by when each was posted, as the server's clock has it rather than the times of the IDs that the clients made (PRD FR-COMMENT-01). Each comment names its thread's target, and the target's board and node, by which a client opens it, and a thread's first comment whether the thread is resolved. A thread's first comment that is deleted while a reply of the thread is not is listed as deleted, without its body and its author, and a deleted reply is not listed. A thread is shown while one of its comments is not deleted and its target is not in the project's trash, nor there with what is, as a node with its board, or a connection with its node, and comes back as it was once the target is restored (PRD FR-COMMENT-01 AC2). Comments change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type comment.* post, edit, delete, and restore comments, and resolve and unresolve threads, which an owner, an admin, an editor, or a commenter of the project may send, but an edit, a deletion, or a restoration of a comment its author alone. The feedback of a playtest has no author: nobody edits it, and an owner, an admin, or an editor of the project deletes and restores it (PRD FR-PLAY-07). A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). An author, a board, or a target whose ID does not decode, or is of another kind, is answered with 400 invalid_id, and one that the project does not have keeps nothing. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listComments: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The ID of a user: only the threads in which they wrote a comment that is not deleted are listed, as GET /api/v1/projects/{project_id}/comments/authors lists them. Without it, every thread. */
        author?: string;
        /** The ID of a board: only the threads on the board, and on its nodes, its connections, and its variables, are listed. Without it, those of every board, and of the global variables. */
        board?: string;
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
        /** Whether the threads listed are open or resolved. Without it, both. */
        status?: "open" | "resolved";
        /** The ID of a node, a connection, a board, or a variable: only the threads on it are listed, of a board those on the board itself, and not on its nodes. Another kind of ID is answered with 400 invalid_id. Without it, those of every target. */
        target?: string;
      };
    };
    responses: {
      200: PageCommentBody;
    };
  };
  /**
   * List a project's component types
   *
   * Lists the project's component types that are not in its trash, each with its attribute definitions that are not, in the order of their IDs, oldest first. A project is created with the types Character, Item, Location, Faction, and Custom, without attribute definitions, named in its default locale. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the types component_type.*, attribute.*, and component.* create, rename, rekey, retype, move, delete, and restore them, and change their values. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listComponentTypes: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageComponentType;
    };
  };
  /**
   * List a component's usages
   *
   * Lists the sites of the project that use the component, as use says (PRD FR-COMP-04): the nodes whose speaker it is, the texts that mention it (PRD FR-TEXT-03), or the sites that read its attributes, or those that write them, each with the attribute that it reads or writes, and once for each of them that it reads or writes: the scripts and the conditions that read or assign its runtime attributes, and the texts whose value references show its attributes, runtime or not, as one that is no longer runtime is. A site of another component's attribute of the same definition, as mira.trust is of elara.trust's, is no usage of the component. Each usage names its site and the site's board and node, by which a client opens it: a node's script, text, or speaker is of the node, a connection's condition, script, or label of the node that the connection leaves, an output's condition of its branch, and a component's or a quest's description of no board and no node. The usages are those of the sites that are not in the project's trash, in the order of their boards, their nodes, and the sites themselves. An expression that does not compile uses nothing, since it names what it names by keys that resolve to nothing, and a text uses what its value references show, and the components that it mentions, by their IDs, whatever becomes of their keys and names. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A component that the project does not have, or that is in its trash, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listComponentUsages: {
    input: {
      path: {
        /** The component's ID */
        component_id: string;
        /** The project's ID */
        project_id: string;
      };
      query: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
        /** Which usages the list holds: the nodes whose speaker the component is, the texts that mention it, or the sites that read its attributes, or those that write them */
        use: "speaker" | "mention" | "read" | "write";
      };
    };
    responses: {
      200: PageUsage;
    };
  };
  /**
   * List a project's components
   *
   * Lists the project's components that are not in its trash, of a type, or whose names or keys hold a text, if the query says so, in the order of their IDs, oldest first (PRD FR-COMP-02 AC3). Each names its type, its folder, and its place among the folder's children, from which a client builds the tree of folders of components (GET /api/v1/projects/{project_id}/folders?kind=component), but not its description or its values, which the component's own read returns. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the types component_type.*, attribute.*, and component.* create, rename, rekey, retype, move, delete, and restore them, and change their values. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listComponents: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The ID of a component type: only the components of that type are listed (PRD FR-COMP-02 AC3). Without it, those of every type. */
        component_type_id?: string;
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
        /** What the components' names or keys hold, compared without regard to case, of at most 100 characters, without control characters: only those are listed (PRD FR-COMP-02 AC3). Without it, every component. */
        query?: string;
      };
    };
    responses: {
      200: PageSummary;
    };
  };
  /**
   * List the workspaces that the account may restore
   *
   * Lists the workspaces whose deletion is pending, and whose grace period has not ended, of which the signed-in user is an owner, but those that an instance admin deleted, which only an instance admin may restore (PRD FR-ADMIN-03), or, for an instance admin when STORYCREEP_INSTANCE_ADMIN_ACCESS is on, every one, but, for either, those that an instance admin suspended, whose deletion only the instance-admin area cancels, and those deleted with their only member's account, which the account's cancellation alone restores (PRD FR-GDPR-02), in the order of their IDs, oldest first: the deletions that the user may cancel (PRD FR-TEN-05). Nothing else of these workspaces is found, by any member, until the deletion is cancelled. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listDeletedWorkspaces: {
    input: {
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageDeletedWorkspaceBody;
    };
  };
  /**
   * List the contributions to an edge between two boards
   *
   * Lists the contributions to the edge of the kind from the board from_board_id to the board to_board_id, which the filters keep, as the graph of GET /api/v1/projects/{project_id}/dependencies counts them (PRD FR-DEP-02 AC2): of variable and attribute, the triples of a variable, or a component's attribute, a site of the board that the edge leaves that writes it, and a site of the board that it enters that reads it, each such pair of sites once; of jumper, the jumpers of the one whose targets are nodes of the other, each with its target; and of visit, the pairs of a node of the one and an expression of the other that reads whether it was visited. Each end of a contribution names its site, or the node itself, and its node, by which a client opens it, as a usage does: a node's script or text is of the node, a connection's condition, script, or label of the node that the connection leaves, and an output's condition of its branch. The contributions are in the order of their variables, or their components and their attributes' definitions, or the nodes visited, and then of the nodes and the sites of their ends, the one on the board that the edge leaves first, and a jumper's in the order of the jumpers. An edge of the kind variable or attribute leaves a board that writes a variable, or a component's attribute, for another board that reads it; one of the kind jumper leaves a board that has a jumper for another that its target is on; and one of the kind visit leaves a board for another one of whose expressions reads whether a node of the first was visited, by visited() or visits(), as playing the first changes what the other allows. A component's attribute is the pair of the component and its definition, so that a board that writes elara.trust and another that reads mira.trust have no edge between them. The edges are those of the sites, the nodes, and the boards that are not in the project's trash, and none joins a board to itself, as a dependency within a board is none between boards. Each filter keeps the contributions that it names, and so the edges that have any, and filters that name nothing in common keep nothing; a filter by an ID that the project does not have keeps nothing either, but one by an ID whose UUID is all zeros, which no entity has, is no filter, as if it were left out. The list of a board to itself is empty. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A board that the project does not have, or that is in its trash, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listDependencyContributions: {
    input: {
      path: {
        /** The ID of the board that the edge leaves, which the other depends on */
        from_board_id: string;
        /** The project's ID */
        project_id: string;
        /** The ID of the board that the edge enters */
        to_board_id: string;
      };
      query: {
        /** The ID of an attribute's definition: only the contributions of the attributes of that definition, of any component, are listed, which only an edge of the kind attribute has */
        attribute_id?: string;
        /** The ID of a component: only the contributions of its attributes are listed, which only an edge of the kind attribute has */
        component_id?: string;
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** The edge's kind, whose contributions the list holds */
        kind: "variable" | "attribute" | "jumper" | "visit";
        /** How many items the page holds at most */
        limit?: number;
        /** The ID of a variable: only its contributions are listed, which only an edge of the kind variable has */
        variable_id?: string;
      };
    };
    responses: {
      200: PageContribution;
    };
  };
  /**
   * List a project's folders
   *
   * Lists the project's folders that are not deleted, of boards, variables, components, and quests, or of the kind that kind names, in the order of their IDs, oldest first. Each names its parent and its place among the parent's children, from which a client builds each kind's tree. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the types board.* and folder.* create, rename, move, delete, and restore them. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listFolders: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** What the folders hold: boards, variables, components, or quests. Without it, folders of every kind. */
        kind?: "board" | "variable" | "component" | "quest";
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageFolder;
    };
  };
  /**
   * List a workspace's invitations
   *
   * Lists the open invitations of a workspace, those that have been neither accepted nor revoked, expired or not, in the order of their IDs, oldest first. Their links are not among them: the server keeps none, and sending an invitation anew gives a new one. Only an owner or an admin of the workspace may, and anyone else with a role in it is answered with 403 insufficient_role. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listInvites: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageInviteBody;
    };
  };
  /**
   * List a member's grants
   *
   * Lists a member's grants on the workspace's projects that are not in its trash, in the order of the projects' IDs, oldest first. Only an owner or an admin of the workspace may, and anyone else with a role in it is answered with 403 insufficient_role. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a membership that the workspace does not have. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listMemberGrants: {
    input: {
      path: {
        /** The ID of the membership whose grants to list */
        membership_id: string;
        /** The workspace's ID */
        workspace_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageGrantBody;
    };
  };
  /**
   * List a workspace's members
   *
   * Lists the members of a workspace, guests included, in the order of their memberships' IDs, oldest first, with their display names and roles, to every member with a role in it. Only its owners and admins also see their email addresses. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listMembers: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageMemberBody;
    };
  };
  /**
   * List the jumpers that target a node
   *
   * Lists the jumpers of the project that target the node, on any of its boards, the node's own among them, that are not in its trash, in the order of their IDs, oldest first: what the node is referenced by (PRD FR-EDIT-05 AC2). They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type node.* create, change, move, duplicate, delete, and restore them. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A node that the project does not have, or that is in its trash, itself or with its board, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listNodeReferrers: {
    input: {
      path: {
        /** The node's ID */
        node_id: string;
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageNode;
    };
  };
  /**
   * List the signed-in account's notifications
   *
   * Lists the signed-in account's notifications that are shown, newest first, by when each was made, as the server's clock has it, a page at a time across the account's workspaces. Each names the comment that mentions the account, its thread, and the thread's target, with the target's board and node, as the list of a project's comments names them, by which a client opens it, its project, who mentioned the account, and a preview of the comment's body as it is now, with each member that it mentions written as @ and their display name, and whether, and when, the account read it. The centre is the account's, across every workspace that it is a member of, guests' included, and holds a notification of each comment that mentions the account (PRD FR-COMMENT-02), once, made as the comment is posted or an edit adds the mention, never by the account's own comments. A notification is shown while its comment is shown, neither deleted nor of a thread whose target is in the project's trash, while its project is not in the trash, and while the account reads the project, and comes back as it was, read or not, once all of that holds again. Each change of the account's notifications, a new one, an edit of a comment that it has one of, which changes its preview, a deletion or a restoration of such a comment, and a change of their read state, sends {"type": "notifications"} to each socket of the account's sessions of GET /api/v1/ws, which reads them again. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listNotifications: {
    input: {
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageNotificationBody;
    };
  };
  /**
   * List your personal-data exports
   *
   * Lists the signed-in account's personal-data exports that have not expired, newest first. Only the user who asked for an export reads it, signed in, and an export of anyone else, or one that has expired, is answered with 404 not_found. **The archive contains personal data**, all of it about the user: the account and its email address, the IP addresses and user agents of its sessions and of the audit log's entries of what the user did, which are whole, and so name, by their IDs, what and whom the user did it to, and the comments that they wrote. It holds no password, no hash of one, and no secret of a session, an API token, or a link. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listPersonalDataExports: {
    input: {
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PagePersonalExportBody;
    };
  };
  /**
   * List a project's saved play states
   *
   * Lists the project's saved play states that are not in its trash, each without its state, which GET /api/v1/projects/{project_id}/play-states/{play_state_id} returns, in the order of their IDs, oldest first (PRD FR-PLAY-05). Every member who reads the project sees them all, whoever saved them. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type play_state.* save, rename, replace the state of, delete, and restore them, which an owner, an admin, or an editor of the project may send. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listPlayStates: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PagePlayStateSummary;
    };
  };
  /**
   * List a project's playtest links
   *
   * Lists the project's playtest links that are not revoked, whoever made them, newest first, expired ones included, without their URLs, which only the answer that made each held. Each says whether it works, which one that has not expired does not once its maker could not make it. Only a user whose role on the project is owner, admin, or editor may, and anyone else with a role on it is answered with 403 insufficient_role. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It refuses every API token, so that no token makes a link, which is a credential too. Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listPlaytestLinks: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PagePlaytestLinkBody;
    };
  };
  /**
   * List a project's grants
   *
   * Lists the members' grants on a project, in the order of their memberships' IDs, oldest first. A member with a grant acts on the project with its role instead of their role in the workspace, and a guest acts only on the projects that they have one on. Only an owner or an admin of the project's workspace may, and anyone else with a role on the project, as a viewer or a guest with an admin grant on it, is answered with 403 insufficient_role: a grant never authorises an operation of the workspace (PRD FR-TEN-04 AC4). A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listProjectGrants: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageGrantBody;
    };
  };
  /**
   * List your imports of a workspace
   *
   * Lists the imports of the workspace that the user asked for and that have not expired, newest first. Only the user who asked for an import reads it, and an import of anyone else, or one that has expired, is answered with 404 not_found. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listProjectImports: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageProjectImportBody;
    };
  };
  /**
   * List the members whom a project's comments may mention
   *
   * Lists the users whom a comment of the project may mention (PRD FR-COMMENT-02), each with their display name, in the order of their IDs, by which a client offers whom to mention: the members of the project's workspace who read the project, by any role of their membership, or by a grant of the project, a viewer's and a guest's with a grant too, whose accounts are active. A comment's body that mentions anyone else is refused with 422 mention_no_access. Reading it is reading the project, which every role does, a member who may not list the workspace's members, as a guest, too. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listProjectMembers: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageMentionableMember;
    };
  };
  /**
   * List a project's API tokens
   *
   * Lists the API tokens narrowed to the project that are not revoked, expired ones included, in the order of their IDs, oldest first, without their secrets: every member's, to an owner or an admin of the project's workspace, and their own, to a user whose role on the project is owner, admin, or editor. Anyone else with a role on it is answered with 403 insufficient_role. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It refuses every API token so that no token makes, lists, or revokes another. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  listProjectTokens: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageAPITokenBody;
    };
  };
  /**
   * List a workspace's projects
   *
   * Lists the workspace's projects that are not in its trash, archived ones included, in the order of their IDs, oldest first, each with the role that the signed-in user acts with on it. A guest is shown only the projects granted to them. A workspace that does not exist, or of which the signed-in user is neither a member nor an instance admin who acts as its owner, as with STORYCREEP_INSTANCE_ADMIN_ACCESS on, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a workspace other than the one that the request's API token belongs to, and a token narrowed to a project is shown that project alone (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope snapshot:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listProjects: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageProjectBody;
    };
  };
  /**
   * List a project's quests
   *
   * Lists the project's quests that are not in its trash, each with its tasks that are not, in the order of their IDs, oldest first (PRD FR-QUEST-01). A project has at most 500, and a quest at most 50 tasks. Each names its folder and its place among the folder's children, from which a client builds the tree of folders of quests (GET /api/v1/projects/{project_id}/folders?kind=quest), but not its description, which the quest's own read returns. They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the types quest.* and quest_task.* create, rename, rekey, describe, move, delete, and restore them, and say whether a quest completes itself and whether a task is optional. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listQuests: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageQuestSummary;
    };
  };
  /**
   * List the account's sessions
   *
   * Lists the signed-in account's active sessions, newest first, each with the IP address and user agent that it started with, and when it was last used. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listSessions: {
    input: {
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageSessionBody;
    };
  };
  /**
   * List a project's snapshots
   *
   * Lists the project's snapshots, its releases, newest first, by their IDs, which follow the order in which they were published (PRD FR-SNAP-02), each with its metadata, as GET /api/v1/projects/{project_id}/snapshots/{snapshot_id} returns it: its version, its note, who published it and when, with their display name as it is now, and where it is in its lifecycle, building, ready, with its content hash, its schema version, and its entity counts, or failed, with its failure_code. With status, only the snapshots of that status are listed: a client that checks whether a newer release exists reads the newest ready one, with status=ready and limit=1 (PRD §7.5), whose version is the greatest of the project's releases. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope snapshot:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listSnapshots: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
        /** A status: only the snapshots of that status are listed, as ready for the project's releases, the newest first. Without it, those of every status. */
        status?: "building" | "ready" | "failed";
      };
    };
    responses: {
      200: PageSnapshot;
    };
  };
  /**
   * Suggest a project's tags
   *
   * Lists the tags of the project's nodes that are not in its trash that start with the prefix, compared without regard to case, as tags are, each once, as the most of the nodes that have it write it, with how many nodes have it, the most used first, so that a client suggests the spelling that the project uses as a tag is typed (PRD FR-EDIT-06). They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type node.* create, change, move, duplicate, delete, and restore them. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listTags: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** How many tags the answer holds at most */
        limit?: number;
        /** What the tags start with, compared without regard to case, of at most 50 characters, without control characters. Without it, every tag. */
        prefix?: string;
      };
    };
    responses: {
      200: TagsBody;
    };
  };
  /**
   * List a project's trash
   *
   * Lists what is in the project's trash, the most recently deleted first: its boards, its nodes, its variables, its components, and its quests, each with its kind. Each stays in the trash for as many days as the workspace's retention of its trash says, its retention.trash_days, 30 unless its owners or admins changed it from its deletion, until its purge_after, when a purge that runs every hour deletes it for good; until then, the command of its kind restores it where it was, as board.restore with its ID, through POST /api/v1/projects/{project_id}/commands. A board's variables are in the trash with it, unlisted, come back with it, and are purged with it, a variable of the board deleted on its own among them, which is listed, and restored only once its board is. A deleted folder is not listed: restoring a board restores the deleted folders above it, and the purge deletes a deleted folder once its time in the trash has passed and it holds nothing. Neither is a deleted component type or attribute definition: a type's definitions are in the trash with it, restoring a component restores its type, and the purge deletes a type once its time in the trash has passed and it holds no component. Nor is a deleted task of a quest: a quest's tasks are in the trash with it, come back with it, but for those that were deleted before it, and are purged with it. Nothing in the trash is in the project's other reads. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listTrash: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageTrashItemBody;
    };
  };
  /**
   * List the projects in a workspace's trash
   *
   * Lists the workspace's projects that were deleted and can still be restored, in the order of their IDs, oldest first. A deleted project stays in the trash for as many days as the workspace's retention of its trash says, its retention.trash_days, 30 unless its owners or admins changed it, until its hard_delete_after, and is then deleted for good, with all of its content. Only an owner or an admin of the workspace may list them, and anyone else with a role in it is answered with 403 insufficient_role. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listTrashedProjects: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageProject;
    };
  };
  /**
   * List the values that a retype would not convert
   *
   * Lists the components of the type, those in the project's trash included, whose values of the attribute definition do not convert to the type that the query names, in the order of their IDs, oldest first: those that the command attribute.retype with the conversion convert gives the new default, which a client shows before it applies one (PRD FR-COMP-01 AC2). A value converts as the expression language's to_int, to_float, and to_string convert it (PRD §5.8.4, §5.8.9), a bool as 0 or 1, an int or a float that is 0 or 1 as a bool, a string that is true or false as a bool, and a value whose string is one of an enum's options as that option. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A type that the project does not have, or a definition that the type does not have, or either in the project's trash, is answered with 404 not_found, and a type of the query that the retype refuses, the definition's own, or text for a runtime definition, or options that are not an enum's, with 422 validation_failed. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listUnconvertibleValues: {
    input: {
      path: {
        /** The ID of the attribute definition, one of the type's */
        attribute_id: string;
        /** The component type's ID */
        component_type_id: string;
        /** The project's ID */
        project_id: string;
      };
      query: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
        /** The options of an enum, which type then is, one to a line, separated by line feeds (%0A), as Harbour%0APier: 1 to 100 options, each of 1 to 100 characters, not all of them blank, without white space around it, and without control characters, bidirectional controls, line separators, and U+FFFD, the replacement character, among them, no two alike. Another type has none. */
        options?: string;
        /** The type that the definition would be given, which is not its type already, nor text for a runtime definition */
        type: "bool" | "int" | "float" | "string" | "text" | "enum";
      };
    };
    responses: {
      200: PageUnconvertible;
    };
  };
  /**
   * List a project's mutes
   *
   * Lists every mute of the project's findings (PRD FR-DEP-03 AC4), those of entities in its trash among them, which come back with them, each with the entity that it is of, the code that it silences on it, and the mute, as a report's finding of that code on that entity holds it, in the order of the entities' UUIDs and then of the codes. A mute is of an entity whether or not the rules find what it silences, so a client that validates the draft itself, as the web app does offline (PRD FR-OFF-05), tells by them which of its findings are muted, as the report does. The commands validation.mute and validation.unmute change them. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listValidationMutes: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageMuteItem;
    };
  };
  /**
   * Count the usages of a project's variables
   *
   * Lists the project's variables that are not in its trash, as GET /api/v1/projects/{project_id}/variables lists them, in the order of their IDs, oldest first, each with how many sites of the project read it and how many write it (PRD FR-VAR-05), as its usage lists, GET /api/v1/projects/{project_id}/variables/{variable_id}/usages, hold them, and as the refusal of its deletion, variable_in_use, counts them: a script that updates it, as with +=, is counted among both, and a variable that nothing uses is listed with none of either, by which a client sorts the variables by how much they are used. The sites counted are those that are not in the project's trash: an expression that does not compile uses nothing, since it names what it names by keys that resolve to nothing, and a text uses what its value references show, by their IDs, whatever becomes of their keys. Each page is counted as of one moment, as each page of a list is read. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listVariableUsageCounts: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageUsageCount;
    };
  };
  /**
   * List a variable's usages
   *
   * Lists the sites of the project that read the variable, or those that write it, as access says (PRD FR-DEP-01): the scripts and the conditions that read it or assign it, a script that updates it, as with +=, both reading and writing it, and the texts whose value references show it, which read it. Each usage names its site and the site's board and node, by which a client opens it: a node's script, text, or speaker is of the node, a connection's condition, script, or label of the node that the connection leaves, an output's condition of its branch, and a component's or a quest's description of no board and no node. The usages are those of the sites that are not in the project's trash, in the order of their boards, their nodes, and the sites themselves. An expression that does not compile uses nothing, since it names what it names by keys that resolve to nothing, and a text uses what its value references show, and the components that it mentions, by their IDs, whatever becomes of their keys and names. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A variable that the project does not have, or that is in its trash, as one of a board in the trash is, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listVariableUsages: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
        /** The variable's ID */
        variable_id: string;
      };
      query: {
        /** Which usages the list holds: the sites that read the variable, or those that write it, which a script assigns */
        access: "read" | "write";
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageUsage;
    };
  };
  /**
   * List a project's variables
   *
   * Lists the project's variables that are not in its trash, global ones and those of its boards, but not those of a board in the trash, which are in the trash with it, in the order of their IDs, oldest first. Each names its folder and its place among the folder's children, from which a client builds the tree of folders of variables (GET /api/v1/projects/{project_id}/folders?kind=variable). They change through the project's command endpoint, POST /api/v1/projects/{project_id}/commands, whose commands of the type variable.* create, rename, describe, retype, rescope, move, delete, and restore them, and change their defaults and reset_on_enter. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listVariables: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageVariable;
    };
  };
  /**
   * List your exports of a workspace
   *
   * Lists the exports of the workspace that the user asked for and that have not expired, newest first. Only an owner of the workspace may export it: an admin is answered with 403 owner_required, and an editor, a commenter, or a viewer with 403 insufficient_role. Only the owner who asked for an export reads it, while they are an owner, and an export of anyone else, or one that has expired, is answered with 404 not_found. **The archive contains personal data**: the members' display names and email addresses, the audit log's IP addresses and user agents, and each project's comments, the names of the people involved, and the names that the testers of its playtests gave with their feedback. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). Requests that read share a rate limit of 1,200 a minute for each IP address, and 600 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listWorkspaceExports: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageWorkspaceExportBody;
    };
  };
  /**
   * List a workspace's API tokens
   *
   * Lists the API tokens of the whole workspace that are not revoked, expired ones included, in the order of their IDs, oldest first, without their secrets: every member's, to an owner or an admin of the workspace, and their own, to an editor. Anyone else with a role in it is answered with 403 insufficient_role. The tokens narrowed to a project are listed by GET /api/v1/projects/{project_id}/tokens. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It refuses every API token so that no token makes, lists, or revokes another. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  listWorkspaceTokens: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageAPITokenBody;
    };
  };
  /**
   * List the account's workspaces
   *
   * Lists the workspaces that the signed-in user is a member of, in the order of their IDs, oldest first, each with the role of the user's membership, guest included. A client switches between them by naming one by its ID in the routes that it calls: the server keeps no current workspace. Every account has one at least from its first sign-in, which gives it its personal workspace. A request made with an API token is shown, of these, the token's workspace alone, in which alone it acts, whether or not the token is narrowed to one of its projects. So the token of an instance admin who acts as the owner of a workspace without being a member of it, as with STORYCREEP_INSTANCE_ADMIN_ACCESS on, is shown none, as the admin's session is not shown that workspace either; GET /api/v1/workspaces/{workspace_id} reads it. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope snapshot:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  listWorkspaces: {
    input: {
      query?: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
      };
    };
    responses: {
      200: PageMembershipBody;
    };
  };
  /**
   * Read the snapshot of a playtest link
   *
   * Returns the files of the snapshot that a playtest link opens, as a zip, which are all that the link reads (PRD FR-PLAY-07 AC1), and all that a client needs to play it. It needs no account: the body holds the link's token, and its password, if it asks for one, and the request's session or API token, if it has one, changes nothing. The link is checked at each request, so that one that is revoked is refused from the next request on (AC2), and works only while the user who made it could make it. A token that is no link's, and a link that does not work, are answered with 404 playtest_link_invalid, whatever the reason, and a link that asks for a password, sent none or another one, with 403 playtest_password_required. The zip holds a member of each file of the published layout (PRD §6.3), at its path, as storycreep.json or boards/harbour-intro.json, in the order of their paths, with no member of a directory, which the manifest lists with each file's SHA-256, and Content-Disposition names it, as an attachment. A release of the server always makes the same zip of the same files, and another release may compress them otherwise, so a client compares the files, by the manifest's hashes, not the zip's bytes. Asked with schema, the files are rendered at that version of the published format: down to an older version by the renderer of each version between, or up to a newer one by the migration to each, and they validate against that version's JSON Schemas (PRD FR-SYNC-01 AC2), with the manifest's hashes and content hash those of the files at that version. A version that the server does not read is answered with 409 schema_unsupported, with details.min and details.max, the oldest and the newest that it reads (AC3), and an older version that cannot express what the files hold with 409 schema_unrepresentable, which lists each value that it cannot express, so that nothing is dropped silently (PRD §6.4). Requests made with a playtest link share a rate limit of 30 a minute for each IP address. The RateLimit headers say how much is left of the limit of the IP address, and a request over a limit is answered with 429 rate_limited, whose details.bucket is playtest, and whose Retry-After header says how many seconds to wait.
   */
  loadPlaytest: {
    input: {
      body: PlaytestContentInputBody;
    };
    responses: {
      200: Blob;
    };
  };
  /**
   * Sign in
   *
   * Signs in with an account's email address and password, and starts a session, whose secret the Set-Cookie header gives the client, and whose CSRF token the body holds. The account's first sign-in also gives it its personal workspace, named after its display name, which it owns; GET /api/v1/workspaces lists it. Where the instance always sends email, as hosted mode does, that is the first sign-in once the account's email address is verified, or the verification itself. An address of no account, a wrong password, and an account that cannot sign in, such as a suspended one, are all answered with 401 invalid_credentials, after the same work, so that the answer does not tell them apart. A request that a browser's Sec-Fetch-Site header says comes from another site, or from another origin of the same site, is answered with 403 csrf_failed; browsers send that header only to https URLs and to loopback addresses, such as localhost. After 10 failed sign-ins in a row with an email address, whether or not it belongs to an account, the address is locked for a minute, and each further failure, once a lock ends, locks it for twice as long as the lock before, up to 15 minutes: while it is locked, every sign-in with it is answered with 429 rate_limited, whose details.reason is locked, even with the right password. A successful sign-in forgets the failures, and so do 24 hours without one. An account that has two-factor authentication (PRD FR-AUTH-06) starts no session once its password matches, but the sign-in's second step, and is answered with 401 two_factor_code_required, whose details.challenge POST /api/v1/auth/login/two-factor completes with a code of the account's authenticator app, or one of its recovery codes, within details.expires_at; until it does, the sign-in counts as a failed one of the address. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  login: {
    input: {
      body: LoginBody;
    };
    responses: {
      200: SignedInBody;
    };
  };
  /**
   * Complete a sign-in with a code
   *
   * Completes the sign-in of an account that has two-factor authentication, whose password POST /api/v1/auth/login took, and which it answered with 401 two_factor_code_required, and starts the session as that route does for an account without it: with challenge, the answer's details.challenge, and a code of 6 digits that the account's authenticator app shows now, or one of its recovery codes. A code signs in once: a code of the app that signed in already, as one typed twice, and a recovery code that was used, are refused. A wrong code is answered with 401 invalid_credentials, and counts as a failed sign-in of the account's email address, which the address's lock after 10 failures in a row counts as POST /api/v1/auth/login does, answering 429 rate_limited while it is locked; the step takes another code, until 5 wrong ones end it. A challenge of no step in progress is answered with 400 token_invalid, as of a step that a code completed, that wrong codes ended, or that a change of the account's password or two-factor authentication, or its suspension or deletion, ended, and one of a step that has lasted 5 minutes with 400 token_expired; the user then signs in again with the password. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  loginTwoFactor: {
    input: {
      body: LoginCodeBody;
    };
    responses: {
      200: SignedInBody;
    };
  };
  /**
   * Sign out
   *
   * Ends the session of the request: deletes it, so that its secret is no longer valid on any server, and clears its cookie. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  logout: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Read an invitation with its link
   *
   * Returns what the holder of an invitation's link sees of it, so that the page that accepts it can show it: the workspace's name, the role, and the invited address, if it has one. It is a POST, so that the token travels in the body, never in a URL that a log could hold. A token that belongs to no invitation, as one that sending the invitation anew replaced, or whose workspace no longer exists, is answered with 400 token_invalid, an invitation that has been revoked with 410 invite_revoked, one that has been accepted with 410 invite_accepted, and one that has expired with 410 invite_expired (FR-TEN-02 AC1). Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  lookupInvite: {
    input: {
      body: InviteTokenBody;
    };
    responses: {
      200: InvitePreviewBody;
    };
  };
  /**
   * Open the real-time channel
   *
   * Upgrades to a WebSocket (RFC 6455), over which the client subscribes to the projects that it reads, and is sent each batch of commands that commits to them, from every server of the instance, in the order of their seqs (PRD FR-RT-01, FR-RT-02). The operation log is the source of truth, and the socket only a way to be told of it sooner: a client that connects again subscribes with the seq of the latest operation that it has, and is sent those that it missed, or told to reload the project (resync_required) when the log no longer has them, or more than 10,000 follow. The messages are JSON, each in a text message of its own, as schema/realtime/v1/messages.schema.json describes them: a client sends {"type": "subscribe", "project_id", "since"} and {"type": "unsubscribe", "project_id"}, at most 4 KiB each; a subscription is answered with subscribed, resync_required, or subscription_failed, whose code is not_found for a project that does not exist and one that the user cannot read alike, and an unsubscription with unsubscribed. The client is sent operation messages, unsubscribed once a check finds that the project can no longer be read, a socket opened with the session cookie {"type": "notifications"} once the account's notifications change, whatever it subscribes to, after which it reads them again (GET /api/v1/notifications), and once the server listens again after it could not, when it may have missed some, which a socket of an API token is never sent, and a heartbeat every 25 seconds, beside a ping, which a client that hears nothing for a minute takes for a lost connection; the server closes the socket with 1008 once it has heard nothing from the client for 75 seconds, neither a message nor a pong, and drops the connection without a close, which the client sees as 1006, once a message to it takes longer than 30 seconds to write. A socket subscribes to 100 projects at most, each subscription counts in the rate limit of reads, and a user has 50 sockets open to a server at most, past which the upgrade is answered with 429 rate_limited, whose details.reason is connections. The socket's session or token, and the user's access to each project, are checked again before each subscription and each page of operations that it is sent, and not while it is sent nothing: a check that finds that the session has ended, or has a new secret, as a change of the password gives the session that made it, or that the token no longer holds, closes the socket with 4001, after which a client connects again if a request with the credential that it holds now, as GET /api/v1/auth/session with the cookie, is answered, and signs in again, or takes another token, if it is refused with 401; one that finds that the project can no longer be read ends its subscription, at the project's next operation. It closes with 1001 as the server stops, and 1011 when the server fails, as when it cannot read the database, after either of which, as after a connection dropped, a client connects again, with exponential backoff and jitter, and subscribes with the seqs that it has. A request that does not upgrade is answered with 426 upgrade_required. A socket opened with the session cookie whose Origin header names neither STORYCREEP_PUBLIC_URL's origin nor the request's host by that URL's scheme is refused with 403 csrf_failed. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Openings of the real-time channel's WebSocket share a rate limit of 60 a minute for each IP address, 30 for each account, and 30 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is connect, and whose Retry-After header says how many seconds to wait.
   */
  openRealtimeSocket: {
    input: Record<string, never>;
    responses: {
      101: undefined;
    };
  };
  /**
   * Preview a change of an attribute definition's key
   *
   * Lists the expressions that changing the attribute definition's key to the key would rewrite, as the command attribute.set_key rewrites them (PRD FR-COMP-01 AC4, FR-VAR-03): those whose names of the definition's attribute of a component of its type it rewrites, those of a component in the project's trash whose key no other component has, in the trash or not, among them, so that restoring it brings back what names its attributes, or, as rewrite says, those whose names of other entities it qualifies, which an attribute's key takes from none, so that that list is always empty. Each site is an expression of the project, in its trash or not, which the rename rewrites alike, as in_trash says, with its board and node, by which a client opens it, its source, the source that the rename writes in its place, with every name that it rewrites, whether that source would pass the 16384 characters that a source may have, as too_long says, which the rename is refused for, with 422 validation_failed, while any site of either list is, and the names that it rewrites of the list's kind, each with where it is in the source, as it is, what it becomes, and what it names. A name is rewritten in the shortest form that names what it named from the expression's board (PRD FR-VAR-03): a variable's bare key, unless a variable of the board has the key of a global one, which global.<key> names, and a component's attribute as <component>.<attribute>, unless a variable of the board or a global one has the component's key, which cmp.<component>.<attribute> names past, keeping the white space and the comments that the source writes between its parts, and so a qualifier that a comment follows, which it then does not drop; the other names stay as the source writes them, and so does a name that names nothing, which the rename may make name what it renames, or what its old key shadowed. The sites are in the order of their boards, their nodes, and the expressions themselves. The rename itself rewrites the sources as the project stands when it applies, which another change may have changed meanwhile. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A type that the project does not have, or a definition that the type does not have, or either in the project's trash, is answered with 404 not_found, a key that is no identifier with 422 key_invalid, and one that another definition of the type has with 409 key_taken, as the change would be. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  previewAttributeRename: {
    input: {
      path: {
        /** The attribute definition's ID */
        attribute_id: string;
        /** The ID of the attribute definition's component type */
        component_type_id: string;
        /** The project's ID */
        project_id: string;
      };
      query: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** The definition's new key, as an attribute.set_key command would give it, which is checked as the command checks it */
        key: string;
        /** How many items the page holds at most */
        limit?: number;
        /** Which rewrites the list holds: those of the names of the definition's attributes, renamed, or those of the names of other entities that the new key would take, qualified, of which an attribute's key takes none, so that the list is empty */
        rewrite: "renamed" | "qualified";
      };
    };
    responses: {
      200: PageRenameSite;
    };
  };
  /**
   * Preview a change of a component's key
   *
   * Lists the expressions that changing the component's key to the key would rewrite, as the command component.set_key rewrites them (PRD FR-COMP-02 AC2, FR-VAR-03): those whose names of the component's attributes it rewrites, or, as rewrite says, those whose names of other entities it qualifies, which a component's key takes from none, so that that list is always empty. Each site is an expression of the project, in its trash or not, which the rename rewrites alike, as in_trash says, with its board and node, by which a client opens it, its source, the source that the rename writes in its place, with every name that it rewrites, whether that source would pass the 16384 characters that a source may have, as too_long says, which the rename is refused for, with 422 validation_failed, while any site of either list is, and the names that it rewrites of the list's kind, each with where it is in the source, as it is, what it becomes, and what it names. A name is rewritten in the shortest form that names what it named from the expression's board (PRD FR-VAR-03): a variable's bare key, unless a variable of the board has the key of a global one, which global.<key> names, and a component's attribute as <component>.<attribute>, unless a variable of the board or a global one has the component's key, which cmp.<component>.<attribute> names past, keeping the white space and the comments that the source writes between its parts, and so a qualifier that a comment follows, which it then does not drop; the other names stay as the source writes them, and so does a name that names nothing, which the rename may make name what it renames, or what its old key shadowed. The sites are in the order of their boards, their nodes, and the expressions themselves. The rename itself rewrites the sources as the project stands when it applies, which another change may have changed meanwhile. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A component that the project does not have, or that is in its trash, is answered with 404 not_found, a key that is no identifier with 422 key_invalid, and one that another component of the project has with 409 key_taken, as the change would be. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  previewComponentRename: {
    input: {
      path: {
        /** The component's ID */
        component_id: string;
        /** The project's ID */
        project_id: string;
      };
      query: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** The component's new key, as a component.set_key command would give it, which is checked as the command checks it */
        key: string;
        /** How many items the page holds at most */
        limit?: number;
        /** Which rewrites the list holds: those of the names of the component's attributes, renamed, or those of the names of other entities that the new key would take, qualified, of which a component's key takes none, so that the list is empty */
        rewrite: "renamed" | "qualified";
      };
    };
    responses: {
      200: PageRenameSite;
    };
  };
  /**
   * Preview a variable's rename
   *
   * Lists the expressions that renaming the variable to the key would rewrite, as the command variable.rename rewrites them (PRD FR-VAR-03): those whose names of the variable it rewrites, or, as rewrite says, those whose names of other variables or components' attributes it qualifies, which a variable of a board renamed to the key of a global one, or a variable renamed to a component's key, would take, listed apart. Each site is an expression of the project, in its trash or not, which the rename rewrites alike, as in_trash says, with its board and node, by which a client opens it, its source, the source that the rename writes in its place, with every name that it rewrites, whether that source would pass the 16384 characters that a source may have, as too_long says, which the rename is refused for, with 422 validation_failed, while any site of either list is, and the names that it rewrites of the list's kind, each with where it is in the source, as it is, what it becomes, and what it names. A name is rewritten in the shortest form that names what it named from the expression's board (PRD FR-VAR-03): a variable's bare key, unless a variable of the board has the key of a global one, which global.<key> names, and a component's attribute as <component>.<attribute>, unless a variable of the board or a global one has the component's key, which cmp.<component>.<attribute> names past, keeping the white space and the comments that the source writes between its parts, and so a qualifier that a comment follows, which it then does not drop; the other names stay as the source writes them, and so does a name that names nothing, which the rename may make name what it renames, or what its old key shadowed. The sites are in the order of their boards, their nodes, and the expressions themselves. The rename itself rewrites the sources as the project stands when it applies, which another change may have changed meanwhile. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A variable that the project does not have, or that is in its trash, as one of a board in the trash is, is answered with 404 not_found, a key that is no identifier with 422 key_invalid, and one that another variable of the variable's scope has with 409 key_taken, as the rename would be. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  previewVariableRename: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
        /** The variable's ID */
        variable_id: string;
      };
      query: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** The variable's new key, as a variable.rename command would give it, which is checked as the command checks it */
        key: string;
        /** How many items the page holds at most */
        limit?: number;
        /** Which rewrites the list holds: those of the names of the variable itself, renamed, or those of the names of other variables and components' attributes that the new key would take, which the rename qualifies, qualified */
        rewrite: "renamed" | "qualified";
      };
    };
    responses: {
      200: PageRenameSite;
    };
  };
  /**
   * Publish a snapshot
   *
   * Publishes the project's draft as a snapshot, a release, of the version and the note that the author chose (PRD FR-SNAP-01, §7.3), and answers 202 with the snapshot, building, whose URL Location names. The publish gate first validates the draft as it is now, as GET /api/v1/projects/{project_id}/validation does (PRD FR-DEP-04): a draft with an error is answered with 409 publish_blocked, which lists the errors, and one with a warning that is neither muted nor among acknowledged_warnings with 409 warnings_unacknowledged, which lists those warnings, so that the author acknowledges them with the report's seq as acknowledged_seq. The version must be greater than every version of the project's snapshots that are building or ready, or the answer is 409 version_not_newer, with the newest; a failed snapshot's version may be published again. A job then builds the snapshot: it reads the draft as of one moment, whose seq the snapshot records as its source_seq, validates it again, which alone decides, and serializes it into the published layout, whose files it validates against the schemas of the published format. The snapshot becomes ready, and never changes again, or failed, with its failure_code: validation_failed for an error, validation_changed for a warning that was not acknowledged of a draft that changed since acknowledged_seq, or build_failed. Its build's report is stored with it either way, at GET /api/v1/projects/{project_id}/snapshots/{snapshot_id}/validation. An owner, an admin, or an editor of the project may publish, unless the project's publish_min_role is admin, which leaves editors out, and anyone else with a role on it is answered with 403 insufficient_role (PRD FR-SNAP-01 AC3). The publication is recorded in the audit log. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). An archived project is read-only, and the change is answered with 409 project_archived. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope snapshot:write, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. It changes something, so a request made with the session cookie also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed; a request made with a token needs none. Requests that change something share a rate limit of 600 a minute for each IP address, 300 for each account, and 300 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  publishSnapshot: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      headers?: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return: a request made with the session cookie without it is answered with 403 csrf_failed, and a request made with an API token needs none */
        "X-CSRF-Token"?: string;
      };
      body: PublishInputBody;
    };
    responses: {
      202: Snapshot;
    };
  };
  /**
   * Upload a chunk of an import
   *
   * Stores a chunk of the archive, and answers 204. Sending a chunk again replaces it, so an upload that an interruption cut off goes on from the chunks that GET of the import does not list. A chunk has chunk_bytes, or the rest of the archive if it is the last, and another size or an index past the last is answered with 422 chunk_invalid. An import that is not uploading is answered with 409 import_not_uploading, whose details.status says where it is. Only the user who asked for an import reads it, and an import of anyone else, or one that has expired, is answered with 404 not_found. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  putProjectImportChunk: {
    input: {
      path: {
        /** The import's ID */
        import_id: string;
        /** The chunk's index, from 0 */
        index: number;
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      /** The chunk's bytes. */
      body: Blob;
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Mark the signed-in account's notifications read
   *
   * Marks read the signed-in account's notifications that are unread, shown or not, in every workspace of the account, that were made at or before the notification through, by when each was made and by their IDs, as the list orders them, so that one that arrived after the client read the list stays unread. A notification is made as the batch that makes it applies, as the server's clock has it, so one of a batch of another project that applied before through's and committed only after the client read the list is made before through, and is marked read too. A through that is not one of the account's notifications, in any of its workspaces, is answered with 404 not_found, and marks nothing; one that does not decode as a notification's ID with 400 invalid_id. The centre is the account's, across every workspace that it is a member of, guests' included, and holds a notification of each comment that mentions the account (PRD FR-COMMENT-02), once, made as the comment is posted or an edit adds the mention, never by the account's own comments. A notification is shown while its comment is shown, neither deleted nor of a thread whose target is in the project's trash, while its project is not in the trash, and while the account reads the project, and comes back as it was, read or not, once all of that holds again. Each change of the account's notifications, a new one, an edit of a comment that it has one of, which changes its preview, a deletion or a restoration of such a comment, and a change of their read state, sends {"type": "notifications"} to each socket of the account's sessions of GET /api/v1/ws, which reads them again. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  readAllNotifications: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: ReadAllBody;
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Mark a notification read
   *
   * Marks one of the signed-in account's notifications read, shown or not, which a notification read already stays as it is. A notification that the account does not have, in any of its workspaces, is answered with 404 not_found. The centre is the account's, across every workspace that it is a member of, guests' included, and holds a notification of each comment that mentions the account (PRD FR-COMMENT-02), once, made as the comment is posted or an edit adds the mention, never by the account's own comments. A notification is shown while its comment is shown, neither deleted nor of a thread whose target is in the project's trash, while its project is not in the trash, and while the account reads the project, and comes back as it was, read or not, once all of that holds again. Each change of the account's notifications, a new one, an edit of a comment that it has one of, which changes its preview, a deletion or a restoration of such a comment, and a change of their read state, sends {"type": "notifications"} to each socket of the account's sessions of GET /api/v1/ws, which reads them again. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  readNotification: {
    input: {
      path: {
        /** The notification's ID */
        notification_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Replace the recovery codes
   *
   * Gives the signed-in account 10 new recovery codes, which the answer shows once, in place of the ones that it had, used ones too, which then sign in no more (PRD FR-AUTH-06 AC2), with the account's password, or the answer is 403 wrong_password. An account without two-factor authentication is answered with 403 two_factor_required. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  regenerateRecoveryCodes: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: CurrentPasswordBody;
    };
    responses: {
      200: RecoveryCodesBody;
    };
  };
  /**
   * Register an account
   *
   * Creates an account with an email address, a display name, and a password, if the instance's signup policy lets anyone register: the policy that STORYCREEP_SIGNUP sets, or else the one that first-run setup chose. Until setup has completed, the answer is 403 setup_required, whatever the policy. Under closed the answer is 403 signup_closed, and under invite 403 invite_required, because only an invitation creates an account then; each comes whatever the request holds. An email address or a display name that its field does not allow is answered with 422 validation_failed. The password must have at least 12 characters, counted as Unicode code points once it is in NFKC, and must not be one of the 10,000 most common passwords, compared without regard to case, or the answer is 422 weak_password. Otherwise the answer is 202 without a body, whether or not the address has an account already, which then stays as it was, so that the answer does not tell whether an address has an account. On an instance that sends email, as GET /api/v1/instance says, a new account is emailed a link that verifies its address, which POST /api/v1/auth/verify-email uses, and an address that has an account already is emailed nothing. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  registerAccount: {
    input: {
      body: RegisterBody;
    };
    responses: {
      202: undefined;
    };
  };
  /**
   * Register an account with an invitation
   *
   * Creates an account, as POST /api/v1/auth/register does, and accepts an invitation with its link as the new account, which joins the invitation's workspace with its role, under the invite and the open signup policies. Until first-run setup has completed, the answer is 403 setup_required, whatever the policy. Under closed, the answer is 403 signup_closed, whatever the request holds, and only an account that exists already accepts an invitation, with POST /api/v1/invites/accept. An invitation to an address registers that address, and another is answered with 403 invite_email_mismatch (FR-TEN-02 AC3). A token that belongs to no invitation, as one that sending the invitation anew replaced, or whose workspace no longer exists, is answered with 400 token_invalid, an invitation that has been revoked with 410 invite_revoked, one that has been accepted with 410 invite_accepted, and one that has expired with 410 invite_expired (FR-TEN-02 AC1). A link invitation, which registers any address, to a workspace that has as many members as it may have, as POST /api/v1/invites/accept says, is answered with 409 limit_exceeded, whatever the address, for as long as the workspace is full, so that its link, which stays open, does not register one account after another. The fields are checked as POST /api/v1/auth/register checks them, with its errors. Otherwise the answer is 202 without a body, whether or not the address has an account already, so that it does not tell whether an address has one: an account that exists stays as it was, and the invitation stays open for it. So it does for a new account, which joins no workspace, if the workspace of an invitation to an address is full. The client then signs in, and accepts the invitation with POST /api/v1/invites/accept, which returns the membership either way, or answers 409 limit_exceeded while the workspace is full. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  registerWithInvite: {
    input: {
      body: RegisterWithInviteBody;
    };
    responses: {
      202: undefined;
    };
  };
  /**
   * Remove a member from a workspace
   *
   * Removes a membership of a workspace, and with it the member's project grants there; the account stays as it was. It also revokes the workspace's open invitations, expired or not, that the member made, those whose link the member was last given as text, as by sending one anew, and those to the member's address, so that no link that they hold lets them back in, and the API tokens and the playtest links that the member made in the workspace. Only an owner removes an owner, and an admin is answered with 403 owner_required. A workspace keeps an owner whose account is active, so removing its last one is answered with 409 last_owner (FR-TEN-02 AC2). An owner or an admin may remove themselves, as long as the workspace keeps an owner. Only an owner or an admin of the workspace may, and anyone else with a role in it is answered with 403 insufficient_role. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a membership that the workspace does not have. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  removeMember: {
    input: {
      path: {
        /** The ID of the membership to remove */
        membership_id: string;
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Remove a member's grant on a project
   *
   * Removes a member's grant on a project, after which they act on it with their role in the workspace, and a guest no longer acts on it at all. Only an owner sets or removes an owner's grant, which replaces their role on the project, and an admin is answered with 403 owner_required. Only an owner or an admin of the project's workspace may, and anyone else with a role on the project, as a viewer or a guest with an admin grant on it, is answered with 403 insufficient_role: a grant never authorises an operation of the workspace (PRD FR-TEN-04 AC4). A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a membership that the workspace does not have, or that has no grant on the project. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  removeProjectGrant: {
    input: {
      path: {
        /** The ID of the membership whose grant to remove */
        membership_id: string;
        /** The project's ID */
        project_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Ask for a link that verifies the account's email address
   *
   * Emails a link that verifies the signed-in account's email address, which lasts 24 hours, and is used once with POST /api/v1/auth/verify-email. An address that is verified already is emailed nothing, and nor is one that was emailed such a link in the last 10 minutes that still works: the answer is the same, and the earlier link keeps working. Registering emails one too. An instance that sends no email answers 403 email_not_configured, whatever the request holds, as GET /api/v1/instance says it will. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  requestEmailVerification: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      202: undefined;
    };
  };
  /**
   * Ask for a link that resets a password
   *
   * Emails a link that resets the password of the active account that the email address belongs to, which lasts an hour, and is used once with POST /api/v1/auth/password-reset/confirm. The answer is 202 without a body, as soon, whether or not the address belongs to an account, so that it does not tell whether it does; an address of no account is emailed nothing. Nor is an account that was emailed such a link in the last 10 minutes that still works, so that asking again and again does not flood its inbox: the answer is the same, and the earlier link keeps working. An instance that sends no email answers 403 email_not_configured, whatever the request holds, as GET /api/v1/instance says it will. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  requestPasswordReset: {
    input: {
      body: PasswordResetBody;
    };
    responses: {
      202: undefined;
    };
  };
  /**
   * Send an invitation anew
   *
   * Gives an open invitation, expired or not, a new link and 14 days more. The old link stops working at once. As when it was made, the new link is emailed, or is the answer's url, and an email waits until 10 minutes have passed since the workspace last emailed the address, so sending an invitation anew again and again emails it once in 10 minutes at most, with the latest link. The instance also emails a mailbox 10 invitations at most in each clock hour (UTC), from all workspaces together, counting the addresses that differ only in a +tag, as jo+work@example.com and jo@example.com, in how their domain is written, as in full-width letters, or, at Gmail, in dots, as one. The email of an invitation over that limit is not sent, and the invitation stays without a link, its sent_at empty; send it anew later. An email counts once, in the hour that the instance first tries to send it, so that one sent again after a failure, as while the SMTP server is down, counts nothing more. Only an owner sends an invitation as owner anew, and an admin is answered with 403 owner_required. Only an owner or an admin of the workspace may, and anyone else with a role in it is answered with 403 insufficient_role. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. So is an invitation that the workspace does not have. One that has been accepted is answered with 410 invite_accepted, one that has been revoked with 410 invite_revoked, and one to an address that belongs to a member of the workspace by now with 409 already_member. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  resendInvite: {
    input: {
      path: {
        /** The invitation's ID */
        invite_id: string;
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: InviteBody;
    };
  };
  /**
   * Reset a password with a link
   *
   * Replaces the password of the account of a link that resets it, and uses the link, which works once. It signs the account out everywhere: every session of the account is revoked, and the user then signs in with the new password. The account's other reset links stop working too. A token that does not exist, of another kind of link, or of an account that can no longer use it, is answered with 400 token_invalid, a link that has been used with 400 token_used, and one that has expired with 400 token_expired. The new password must have at least 12 characters, counted as Unicode code points once it is in NFKC, and must not be one of the 10,000 most common passwords, or the answer is 422 weak_password, which leaves the link as it was. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  resetPassword: {
    input: {
      body: ResetPasswordBody;
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Turn off an account's two-factor authentication
   *
   * Turns off the account's two-factor authentication, for a user who lost both their authenticator app and their recovery codes (PRD FR-AUTH-06, FR-ADMIN-03): it deletes the account's authenticator and its recovery codes, and ends its sign-ins that wait for a code, so that the user signs in with the password alone, and sets two-factor authentication up again, as a workspace that requires it then asks of them. An account without two-factor authentication is answered as it is. The signed-in admin may turn off their own. The audit log records the change. An account that does not exist, or whose deletion's grace period has passed, is answered with 404 not_found. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  resetUserTwoFactor: {
    input: {
      path: {
        /** The account's ID */
        user_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: AdminUserBody;
    };
  };
  /**
   * Report what a paste would not resolve
   *
   * Answers with what of the clipboard a paste onto the board, by the command clipboard.paste, would resolve to nothing, as the project is now (PRD FR-EDIT-07 AC1): the variables and the components that it declares, as it declares them, with what creating one in their place takes, the attribute definitions that it declares that the component types that it resolves its components by lack, each with its type, each of them once for what a client creates in its place, the speakers that it does not declare that the project lacks, in its trash or not, the nodes outside it that its jumpers target or its expressions name that the project lacks, and the cover images that are not the project's. A client may create the variables, the components, and the attribute definitions in the batch of the paste, before it, or in batches before it where they do not fit in its batch, so that the paste resolves to them. A paste resolves a variable to the same variable, where the board reaches it, global or of the board, and else to the one of its key and scope, a global one or one of the board; a component to the same component, and else to the one of its key; and an attribute definition of each component to the same one, of the type of the component that its component resolves to, and else to the one of its key of that type; none of them in the project's trash. It reads, and changes nothing. A clipboard of a newer version than the server reads is answered with 422 validation_failed at body.clipboard.version, with what else of it the schema of the version that the server reads refuses. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A board that the project does not have, or has in its trash, is answered with 422 validation_failed at body.board_id, and a clipboard that the server does not read otherwise, at its field of body.clipboard, once the project is found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. It is a POST, so a request made with the session cookie also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed; a request made with a token needs none. Requests that change something share a rate limit of 600 a minute for each IP address, 300 for each account, and 300 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  resolveClipboard: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      headers?: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return: a request made with the session cookie without it is answered with 403 csrf_failed, and a request made with an API token needs none */
        "X-CSRF-Token"?: string;
      };
      body: ClipboardResolveInputBody;
    };
    responses: {
      200: ClipboardReport;
    };
  };
  /**
   * Restore a project from the trash
   *
   * Restores a project from its workspace's trash, as it was when it was deleted, until its time in the trash has passed, as many days as the workspace's retention of its trash says, its retention.trash_days, 30 unless its owners or admins changed it from its deletion; after that, it is answered with 404 not_found. A project that is not in the trash stays as it is. A restored project that is not archived counts towards the workspace's projects again: a workspace that has as many projects as its plan allows is answered with 409 limit_exceeded. Only an owner or an admin of the workspace may, and anyone else with a role on the project is answered with 403 insufficient_role. A project that does not exist, or on which the signed-in user's role is none, is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  restoreProject: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: ProjectBody;
    };
  };
  /**
   * Cancel an account's deletion
   *
   * Cancels the pending deletion of the account, whoever asked for it, before its grace period ends, which makes it what it was, with all that it held but its sessions, active again, or suspended if an instance admin suspended it, and restores the workspaces deleted with it (PRD FR-ADMIN-03). An account whose deletion is not pending, or whose grace period has ended, is answered with 404 not_found. The audit log records the change. An account that does not exist is answered with 404 not_found. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  restoreUser: {
    input: {
      path: {
        /** The account's ID */
        user_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: AdminUserDeletionBody;
    };
  };
  /**
   * Cancel a workspace's deletion
   *
   * Cancels the pending deletion of a workspace, before its grace period ends, which makes it what it was, with everything that it held, and returns it, with the role that the signed-in user acts with in it (PRD FR-TEN-05 AC3). Only an owner may, and of a workspace that an instance admin deleted, only an instance admin, when STORYCREEP_INSTANCE_ADMIN_ACCESS is on (PRD FR-ADMIN-03). A workspace whose deletion is not pending, or whose grace period has ended, one that the signed-in user may not restore, one that an instance admin suspended, whose deletion only the instance-admin area cancels, as it stays suspended, and one deleted with its only member's account, which the account's cancellation alone restores (PRD FR-GDPR-02), is answered with 404 not_found, as every route of a workspace whose deletion is pending answers its other members. One none of whose owners' accounts is active or suspended, as the deletion of each is pending, which their hard deletion would leave without an owner, or without a member, is answered with 409 last_owner, as in the instance-admin area; only an instance admin acting as its owner meets it. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  restoreWorkspace: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: WorkspaceBody;
    };
  };
  /**
   * Retry a job
   *
   * Makes the job, which failed its last attempt or is dead, run again at once, as the same job, so that it never runs twice (PRD FR-JOBS-02 AC2): a job that waits or runs already, or completed, is answered with 409 job_not_retryable, and a dead job of a kind that runs one job of equal arguments at a time, whose equal job waits or runs, with 409 job_duplicate. A dead job has one more attempt. A job whose record its work has finished, as a snapshot's build that failed, finds nothing to do, and completes. The audit log records the change. A job that does not exist, as one that completed more than a day ago, is answered with 404 not_found. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  retryAdminJob: {
    input: {
      path: {
        /** The job's ID */
        job_id: number;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: AdminJobBody;
    };
  };
  /**
   * Revoke an invitation
   *
   * Revokes an open invitation, whose link is then answered with 410 invite_revoked (FR-TEN-02 AC1). Revoking it again changes nothing. An admin may revoke an invitation as owner too. Only an owner or an admin of the workspace may, and anyone else with a role in it is answered with 403 insufficient_role. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. So is an invitation that the workspace does not have. One that has been accepted is answered with 410 invite_accepted. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  revokeInvite: {
    input: {
      path: {
        /** The invitation's ID */
        invite_id: string;
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Revoke the account's other sessions
   *
   * Revokes every active session of the signed-in account but the session of the request, which signs the account out everywhere else. POST /api/v1/auth/logout ends the session of the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  revokeOtherSessions: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: RevokedBody;
    };
  };
  /**
   * Revoke a playtest link
   *
   * Revokes one of the project's playtest links, whoever made it, after which every request made with it is answered with 404 playtest_link_invalid (PRD FR-PLAY-07 AC2). A page that has loaded the snapshot already plays on until it is closed, as the snapshot plays in the browser, but leaves no more feedback. The comments of the link's feedback stay. The link of an archived project is revoked as any other. Only a user whose role on the project is owner, admin, or editor may, and anyone else with a role on it is answered with 403 insufficient_role. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a link that the project does not have, or that is revoked already. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. It refuses every API token, so that no token makes a link, which is a credential too. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  revokePlaytestLink: {
    input: {
      path: {
        /** The playtest link's ID */
        link_id: string;
        /** The project's ID */
        project_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Revoke an API token narrowed to a project
   *
   * Revokes an API token narrowed to the project, after which every request made with it is answered with 401 unauthenticated. An owner or an admin of the project's workspace revokes any member's, and a user whose role on the project is owner, admin, or editor their own; anyone else with a role on it is answered with 403 insufficient_role, and so is such a user who names another member's token, as a guest with an admin grant on the project, which authorises nothing of the workspace (PRD FR-TEN-04 AC4). A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a token that is not narrowed to the project, or that is revoked already. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. It refuses every API token so that no token makes, lists, or revokes another. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  revokeProjectToken: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
        /** The token's ID */
        token_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Revoke a session
   *
   * Revokes one of the signed-in account's active sessions, which is then no longer valid on any server. Revoking the session of the request signs it out, and the answer clears its cookie. A session that is not an active session of the account is answered with 404 not_found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  revokeSession: {
    input: {
      path: {
        /** The session's ID */
        session_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Revoke an API token of a workspace
   *
   * Revokes an API token of the whole workspace, after which every request made with it is answered with 401 unauthenticated. An owner or an admin of the workspace revokes any member's, and an editor their own; anyone else with a role in it is answered with 403 insufficient_role, and an editor who names another member's token too. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a token that the workspace does not have, one narrowed to a project, which DELETE /api/v1/projects/{project_id}/tokens/{token_id} revokes, and one that is revoked already. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. It refuses every API token so that no token makes, lists, or revokes another. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  revokeWorkspaceToken: {
    input: {
      path: {
        /** The token's ID */
        token_id: string;
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Search a project
   *
   * Lists the project's nodes, connections, variables, components, comments, and quests that are not in its trash whose titles or bodies hold a word that starts with each word of the query, compared without regard to case or diacritics (PRD FR-PROJ-03): a node's title and text, a connection's label, a variable's key and description, a component's name, key, description, and values of text, of the types string, text, and enum, a comment's body, of a comment that is not deleted, of a thread whose target is not in the trash (FR-COMMENT-01), and a quest's name, key, and description, and the names and keys of its tasks that are not in the trash (FR-QUEST-01). A text is searched as its author wrote it, without what its value references show or its mentions name, which the usage lists find (GET /api/v1/projects/{project_id}/variables/{variable_id}/usages and its twin for components), and a body as far as its first 100,000 characters. Each result names its kind, its board and its node, and a comment its thread's target, by which a client opens it, and its title and a snippet of its body's first 10,000 characters, each in parts, with the words that match a word of the query marked (AC2). The results are in the order of how well each word of the query matches them, a match in a title above one in a body, then of their kinds and IDs. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A query that holds a control character is answered with 422 validation_failed at query.q, once the project is found. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  searchProject: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      query: {
        /** The next_cursor of the previous page; empty for the first page */
        cursor?: string;
        /** How many items the page holds at most */
        limit?: number;
        /** What to search for, of 1 to 200 characters, without control characters: each of its words must start a word of a result's title or body, compared without regard to case or diacritics, so that ela tru finds Elara trusts and zlut finds Žluťoučký. A query without a word, as one of punctuation alone, finds nothing. */
        q: string;
        /** A kind of entity: only the results of that kind are listed. Without it, those of every kind. */
        type?: "node" | "connection" | "variable" | "component" | "comment" | "quest";
      };
    };
    responses: {
      200: PageResult;
    };
  };
  /**
   * Set a member's grant on a project
   *
   * Gives a member of the project's workspace a role on the project, which replaces their role in the workspace there, raising or lowering it, and returns the grant: it adds the member's grant on the project, or changes its role. A grant that has the role already stays as it is. A grant is the only way that a guest acts on a project, and it applies only to the project's own operations: every operation of the workspace, as deleting the project or managing its grants, is still authorised by the member's role in the workspace. The role owner is answered with 400 owner_not_grantable (PRD FR-TEN-04 AC5). Only an owner sets or removes an owner's grant, which replaces their role on the project, and an admin is answered with 403 owner_required. Only an owner or an admin of the project's workspace may, and anyone else with a role on the project, as a viewer or a guest with an admin grant on it, is answered with 403 insufficient_role: a grant never authorises an operation of the workspace (PRD FR-TEN-04 AC4). A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a membership that the workspace does not have. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  setProjectGrant: {
    input: {
      path: {
        /** The ID of the membership of the project's workspace whose grant to set */
        membership_id: string;
        /** The project's ID */
        project_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: SetGrantBody;
    };
    responses: {
      200: GrantBody;
    };
  };
  /**
   * Suspend an account
   *
   * Suspends the account, which signs it out everywhere: every sign-in, session, and API token of it is refused until an instance admin lifts the suspension, and it is no longer counted among a workspace's owners (PRD FR-ADMIN-03). An account whose deletion is pending is suspended once the deletion is cancelled. An account that is suspended already is answered as it is. The signed-in admin's own account is answered with 409 own_account. The audit log records the change. An account that does not exist, or whose deletion's grace period has passed, is answered with 404 not_found. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  suspendUser: {
    input: {
      path: {
        /** The account's ID */
        user_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: AdminUserBody;
    };
  };
  /**
   * Suspend a workspace
   *
   * Suspends the workspace: every route of it, of its projects, of its API tokens, and of its invitations answers every member, its owners too, with 404 not_found, as though it did not exist, until an instance admin lifts the suspension, while what it holds stays as it is (PRD FR-ADMIN-03); an export of the workspace, or an import into it, that is on its way may fail, as while its deletion is pending, and is not resumed once the suspension is lifted. A workspace whose deletion is pending is suspended once the deletion is cancelled. A workspace that is suspended already is answered as it is. The audit log of the workspace records the change. A workspace that does not exist, or whose deletion's grace period has passed, which nothing then cancels, is answered with 404 not_found. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  suspendWorkspace: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: AdminWorkspaceBody;
    };
  };
  /**
   * Send a test email to the signed-in admin
   *
   * Sends a test message to the signed-in instance admin's own address through the instance's SMTP server, and answers 204 once the server took it (PRD FR-ADMIN-03). A server that does not take it, as one that cannot be reached, refuses to sign in, or refuses the message, is answered with 502 email_failed, whose details.reason says why, and an instance that sends no email with 403 email_not_configured. The audit log records the test, and whether it failed. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  testAdminEmail: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Transfer a workspace's ownership to a member
   *
   * Hands the signed-in user's ownership of a workspace over to another member, which the workspace's slug, in confirm, confirms (PRD FR-TEN-06 AC1), and returns both members, with their email addresses. In one step, the member becomes an owner, unless they are one already, and the user an admin, so that the workspace has an owner whose account is active at every moment. In hosted mode, the member is to take over the responsibility for the workspace's billing, through a hook of the billing integration (PRD FR-ENT-04), which does nothing until that integration exists, as no instance bills anyone yet. The audit log records the transfer (workspace.ownership_transfer) and each role change (membership.role_change). Like a demotion to admin, it revokes the workspace's open invitations as owner, expired or not, that the user made, or was last given the link of as text. Only an owner may, by their own membership: an admin is answered with 403 owner_required, and so is an instance admin who acts as the owner through STORYCREEP_INSTANCE_ADMIN_ACCESS without being one, and anyone else with a role in it with 403 insufficient_role. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a membership that the workspace does not have. The user's own membership is answered with 422 validation_failed, and a member whose account is not active, as one that an instance admin suspended, or whose deletion is pending, with 409 member_inactive. A member whom the workspace's requirement of two-factor authentication holds back, a guest too, may take it over, and acts as its owner once their account sets it up. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  transferOwnership: {
    input: {
      path: {
        /** The ID of the membership of the member who takes the ownership over */
        membership_id: string;
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: TransferOwnershipBody;
    };
    responses: {
      200: OwnershipTransferBody;
    };
  };
  /**
   * Unarchive a project
   *
   * Unarchives a project, which can then be changed again, and counts towards the workspace's projects again: a workspace that has as many projects as its plan allows is answered with 409 limit_exceeded. A project that is not archived stays as it is. Only an owner or an admin of the project may, and anyone else with a role on it is answered with 403 insufficient_role. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:write, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. It changes something, so a request made with the session cookie also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed; a request made with a token needs none. Requests that change something share a rate limit of 600 a minute for each IP address, 300 for each account, and 300 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  unarchiveProject: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      headers?: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return: a request made with the session cookie without it is answered with 403 csrf_failed, and a request made with an API token needs none */
        "X-CSRF-Token"?: string;
      };
    };
    responses: {
      200: ProjectBody;
    };
  };
  /**
   * Lift an account's suspension
   *
   * Lifts the account's suspension, after which its user signs in again, and its API tokens work again (PRD FR-ADMIN-03). An account whose deletion is pending is active once the deletion is cancelled. An account that is not suspended is answered as it is. The audit log records the change. An account that does not exist, or whose deletion's grace period has passed, is answered with 404 not_found. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  unsuspendUser: {
    input: {
      path: {
        /** The account's ID */
        user_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: AdminUserBody;
    };
  };
  /**
   * Lift a workspace's suspension
   *
   * Lifts the workspace's suspension, after which its members reach it again (PRD FR-ADMIN-03). A workspace whose deletion is pending is active once the deletion is cancelled. A workspace that is not suspended is answered as it is. The audit log of the workspace records the change. A workspace that does not exist, or whose deletion's grace period has passed, which nothing then cancels, is answered with 404 not_found. A user who is not an instance admin, such as a workspace's owner or admin, is answered with 403 instance_admin_required, whatever the request holds. Where only operator accounts may use the instance-admin area, as in hosted mode, the audit log records the request. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  unsuspendWorkspace: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
    };
    responses: {
      200: AdminWorkspaceBody;
    };
  };
  /**
   * Change the signed-in account's settings
   *
   * Changes the locale that the signed-in account's user prefers, the keyboard shortcuts that the user remapped, and whether the account is emailed the mentions of its user, and returns the account as GET /api/v1/auth/account does; a field that the body leaves out, or sets to null, stays as it is. shortcuts gives the keys of each command that it names, which replace what the account had of it, and reset_shortcuts the commands whose keys the account no longer remaps, which have their default keys again: both are merged into the account's shortcuts as the change is made, the reset removed and then the keys set, so that a command that neither names keeps its keys, as another tab changed them meanwhile. The change is made in one transaction, all of it or none: any problem of it is answered with 422 validation_failed at its field, as body.shortcuts.canvas.tidy_board[1].key, and changes nothing, the locale included. Those are a locale that is not a BCP 47 tag, or that no catalog of the server matches; a command's ID, in shortcuts or reset_shortcuts, that is not of at most 64 characters, two or more words of a to z and _, each starting with a letter, joined by dots; a command of more than 4 bindings; a binding whose key is not one that its doc names, whose code is not the place of the digit of its key, or whose platforms are not distinct platforms of their enum; a binding equal to an earlier one of its command, at the later, once false modifiers are left out and its platforms are in the order of their enum; a command in both shortcuts and reset_shortcuts, at its place in reset_shortcuts, as body.reset_shortcuts[0]; and a change that would leave the account more than 256 commands with keys of their own, at body.shortcuts. The server checks only the shape of the shortcuts: the web app decides which keys are allowed. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  updateAccount: {
    input: {
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: UpdateAccountBody;
    };
    responses: {
      200: AccountBody;
    };
  };
  /**
   * Change a project's name, slug, description, or settings
   *
   * Changes a project's name, slug, description, default locale, publish_min_role, or entry, in one batch of the project's commands; a field that the body leaves out, or sets to null, stays as it is. Only an owner or an admin of the project may, and anyone else with a role on it is answered with 403 insufficient_role. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). A field whose value it does not allow is answered with 422 validation_failed, and a slug that is not one with 422 slug_invalid. An archived project is read-only, and the change is answered with 409 project_archived. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:write, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. It changes something, so a request made with the session cookie also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed; a request made with a token needs none. Requests that change something share a rate limit of 600 a minute for each IP address, 300 for each account, and 300 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  updateProject: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      headers?: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return: a request made with the session cookie without it is answered with 403 csrf_failed, and a request made with an API token needs none */
        "X-CSRF-Token"?: string;
      };
      body: UpdateProjectBody;
    };
    responses: {
      200: ProjectBody;
    };
  };
  /**
   * Change a workspace's settings
   *
   * Changes a workspace's name, slug, default locale, retention settings, or whether it requires two-factor authentication of its members; a field that the body leaves out, or sets to null, stays as it is. Only an owner or an admin of the workspace may, and anyone else with a role in it is answered with 403 insufficient_role. A workspace that does not exist, or in which the signed-in user's role is none, as it is for a user who is not a member or is a guest, is answered with 404 not_found, so that the answer does not tell whether it exists. A name, a default locale, or a retention setting that its field does not allow is answered with 422 validation_failed. A change of the retention settings' values is recorded in the audit log (workspace.retention_change), and applies at once to what the workspace keeps already, which the hourly jobs then delete if it has passed its new time (PRD FR-GDPR-03). A change of two_factor_required is recorded in the audit log (workspace.two_factor_change), and applies at once: once it is on, a member whose account has not set two-factor authentication up, an owner or an admin too, is answered with 403 two_factor_required on every route of the workspace and of its projects but GET /api/v1/workspaces/{workspace_id}, and so is every API token of theirs, until they set it up (PRD FR-AUTH-06 AC3). Turning it on needs the signed-in user's own account to have it, or the answer is 403 two_factor_required. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or the answer is 401 unauthenticated. It is session-only: a request made with an API token, whatever its scopes, is answered with 403 session_required (PRD FR-AUTH-04). It changes something, so it also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed. Requests that change something share a rate limit of 600 a minute for each IP address, and 300 for each account. The RateLimit headers say how much is left of the limit of whichever of the two has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  updateWorkspace: {
    input: {
      path: {
        /** The workspace's ID */
        workspace_id: string;
      };
      headers: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return; without it the answer is 403 csrf_failed */
        "X-CSRF-Token": string;
      };
      body: UpdateWorkspaceBody;
    };
    responses: {
      200: WorkspaceBody;
    };
  };
  /**
   * Upload an image to a project
   *
   * Uploads an image, which the project's content can then refer to, as a node's cover or a component's portrait (PRD FR-ASSET-02). The body is the file: a PNG, JPEG, GIF, WebP, or SVG image of at most STORYCREEP_ASSET_MAX_BYTES, 10 MB unless the instance says otherwise, or the answer is 413 request_too_large. The server tells the type from the file's content alone, and refuses any other file, as text whose name ends in .png, with 422 image_invalid. An SVG image is stored without its scripts, event handlers, and references to anything outside it, which the server removes; it is never stored as it was uploaded, and one that would be stored larger than STORYCREEP_ASSET_MAX_BYTES, as the server writes some of its characters as references, is answered with 413 request_too_large too. A thumbnail of a large image is made soon after. The answer is 201 with the new asset, or 200 with the asset that the project has of the same file already, which makes an upload that a client sends again harmless. A file that the workspace does not store yet must fit in its storage: an upload that would take the workspace past its plan's storage_bytes is answered with 413 storage_limit_exceeded, with the workspace's usage and limit. Uploads that run at once are each checked against the usage before any of them adds to it, so together they may take the workspace past its limit by as much as their own files (PRD FR-ENT-02). Only an owner, an admin, or an editor of the project may upload, and anyone else with a role on it is answered with 403 insufficient_role, before the file is read. Until the instance's first-run setup has completed, which may yet choose a bucket for the files, an upload is answered with 403 setup_required, before the file is read, unless STORYCREEP_ASSET_STORAGE names where the files are stored. The server reads only so many files at once, and a quarter of them of one user's, so an upload may wait for others to end before its file is read. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). An archived project is read-only, and the change is answered with 409 project_archived. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:write, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. It changes something, so a request made with the session cookie also needs the session's CSRF token in the X-CSRF-Token header, or the answer is 403 csrf_failed; a request made with a token needs none. Requests that change something share a rate limit of 600 a minute for each IP address, 300 for each account, and 300 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is write, and whose Retry-After header says how many seconds to wait.
   */
  uploadAsset: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
      headers?: {
        /** The session's CSRF token, csrf_token, which signing in and GET /api/v1/auth/session return: a request made with the session cookie without it is answered with 403 csrf_failed, and a request made with an API token needs none */
        "X-CSRF-Token"?: string;
      };
      /** The file, as it is, whatever its name: the server tells its type from its content, and ignores the request's Content-Type, which may be any. */
      body: Blob;
    };
    responses: {
      200: Asset;
      201: Asset;
    };
  };
  /**
   * Validate a project
   *
   * Validates the project's draft, as of one moment, and answers with its report (PRD FR-DEP-03): every finding of the rules, each with its code, its severity, a message in the request's locale, and the entity that it is about, with its board and its node, by which a client opens its editor (AC3). An error blocks publishing (PRD FR-DEP-04), a warning needs an acknowledgement to publish, and an info neither. A warning or an info may be muted on its entity, with a reason, by the commands validation.mute and validation.unmute, and a muted finding is listed apart, in muted, with its mute (AC4); an error is never muted. The report is one document, which the server computes anew for each request, rather than a list of pages, so that its findings are all of one state of the draft, which its seq names, as publishing stores it. A project that does not exist, is in the trash, or on which the signed-in user's role is none, as it is for a user who is not a member of its workspace or a guest without a grant on it, is answered with 404 not_found, so that the answer does not tell whether it exists. So is a project that the request's API token does not cover: one of another workspace, or one other than the project that the token is narrowed to (PRD FR-AUTH-04 AC3). It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope project:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  validateProject: {
    input: {
      path: {
        /** The project's ID */
        project_id: string;
      };
    };
    responses: {
      200: Report;
    };
  };
  /**
   * Verify an email address with a link
   *
   * Records that the email address of the account of a link that verifies it is verified, and uses the link, which works once, and only while the address is still the account's. Where the instance requires a verified address before a workspace can be created, as hosted mode does, it also gives the account its personal workspace, if it has had none; should that fail, the answer is still 204, because the address is verified, and the account's next sign-in gives the workspace. A token that does not exist, of another kind of link, or of an account that can no longer use it, is answered with 400 token_invalid, a link that has been used with 400 token_used, and one that has expired with 400 token_expired. Signing in, completing a sign-in with a code, registering, changing a password, turning two-factor authentication on or off or replacing its recovery codes, completing first-run setup, asking for a link that resets a password or verifies an email address, using one, an instance admin's taking one as text, inviting someone to a workspace, sending an invitation anew, reading, accepting, or registering with an invitation's link, making, listing, or revoking an API token, making a playtest link, and deleting the account or cancelling its deletion with its link share a rate limit of 20 requests a minute for each IP address. Registering, with an invitation or without, and asking for a link that resets a password also share one of 10 a minute for each email address, so that each counts against the other for the same address, and changing a password, turning two-factor authentication on or off or replacing its recovery codes, asking for a link that verifies the signed-in account's email address, an instance admin's taking a link as text, inviting someone, sending an invitation anew, accepting one, making, listing, or revoking an API token, making a playtest link, and deleting the account share one of 10 a minute for each account. No request made with an API token counts against these, so that the requests of a token, which count against its owner's account too, cannot keep the owner from finding and revoking it, after which no limit counts them. The RateLimit headers say how much of the limit of the IP address, or of the account, is left, and a request over a limit is answered with 429 rate_limited, whose details.reason is rate, whose RateLimit headers report the limit that it is over, that of the email address included, and whose Retry-After header says how many seconds to wait.
   */
  verifyEmail: {
    input: {
      body: VerifyEmailBody;
    };
    responses: {
      204: undefined;
    };
  };
  /**
   * Get who makes the request
   *
   * Returns who makes the request: the signed-in user's ID and display name, and the API token that the request is made with, if it is, as the lists of tokens show it: its ID, name, workspace, the project that it is narrowed to, if any, its scopes, and when it expires, if it does, so that a client that holds a token, as the Godot addon, shows whose token it is and what it may do (PRD FR-GODOT-01). A token that is revoked, or expires, meanwhile is answered with 401 unauthenticated. It needs a signed-in user: the session cookie that POST /api/v1/auth/login sets, or an API token that holds the scope snapshot:read, or a scope that implies it, as Authorization: Bearer <token>; otherwise the answer is 401 unauthenticated, or 403 insufficient_scope for a token without the scope, each with the Bearer scheme's challenge in its WWW-Authenticate header (RFC 6750). A request made with a token does no more than the token's owner's role allows at the time. Requests that read share a rate limit of 1,200 a minute for each IP address, 600 for each account, and 600 for each API token, whose requests count against its owner's account too. The RateLimit headers say how much is left of the limit of whichever of them has the fewest requests left, and a request over a limit is answered with 429 rate_limited, whose details.bucket is read, and whose Retry-After header says how many seconds to wait.
   */
  whoAmI: {
    input: Record<string, never>;
    responses: {
      200: WhoAmIBody;
    };
  };
}

/** The method and path of each operation, and whether it answers with a file (blob). */
export const routes = {
  acceptInvite: { method: "POST", path: "/api/v1/invites/accept" },
  adminDeleteWorkspace: { method: "DELETE", path: "/api/v1/admin/workspaces/{workspace_id}" },
  adminRestoreWorkspace: { method: "POST", path: "/api/v1/admin/workspaces/{workspace_id}/restore" },
  applyCommands: { method: "POST", path: "/api/v1/projects/{project_id}/commands" },
  archiveProject: { method: "POST", path: "/api/v1/projects/{project_id}/archive" },
  beginTwoFactorSetup: { method: "POST", path: "/api/v1/auth/two-factor/setup" },
  cancelAccountDeletion: { method: "POST", path: "/api/v1/auth/account-deletion/cancel" },
  cancelAdminJob: { method: "POST", path: "/api/v1/admin/jobs/{job_id}/cancel" },
  cancelProjectImport: { method: "DELETE", path: "/api/v1/workspaces/{workspace_id}/project-imports/{import_id}" },
  changeMemberRole: { method: "PATCH", path: "/api/v1/workspaces/{workspace_id}/members/{membership_id}" },
  changePassword: { method: "POST", path: "/api/v1/auth/password" },
  completeProjectImport: { method: "POST", path: "/api/v1/workspaces/{workspace_id}/project-imports/{import_id}/complete" },
  completeSetup: { method: "POST", path: "/api/v1/setup" },
  copyNodes: { method: "POST", path: "/api/v1/projects/{project_id}/clipboard/copy" },
  countComments: { method: "GET", path: "/api/v1/projects/{project_id}/comments/counts" },
  countUnreadNotifications: { method: "GET", path: "/api/v1/notifications/unread" },
  createAuthoringExport: { method: "POST", path: "/api/v1/projects/{project_id}/authoring-exports" },
  createInvite: { method: "POST", path: "/api/v1/workspaces/{workspace_id}/invites" },
  createPersonalDataExport: { method: "POST", path: "/api/v1/auth/account/data-exports" },
  createPlaytestLink: { method: "POST", path: "/api/v1/projects/{project_id}/playtest-links" },
  createProject: { method: "POST", path: "/api/v1/workspaces/{workspace_id}/projects" },
  createProjectImport: { method: "POST", path: "/api/v1/workspaces/{workspace_id}/project-imports" },
  createProjectToken: { method: "POST", path: "/api/v1/projects/{project_id}/tokens" },
  createWorkspace: { method: "POST", path: "/api/v1/workspaces" },
  createWorkspaceExport: { method: "POST", path: "/api/v1/workspaces/{workspace_id}/exports" },
  createWorkspaceToken: { method: "POST", path: "/api/v1/workspaces/{workspace_id}/tokens" },
  deleteAccount: { method: "POST", path: "/api/v1/auth/account-deletion" },
  deleteProject: { method: "DELETE", path: "/api/v1/projects/{project_id}" },
  deleteUser: { method: "DELETE", path: "/api/v1/admin/users/{user_id}" },
  deleteWorkspace: { method: "DELETE", path: "/api/v1/workspaces/{workspace_id}" },
  diffSnapshots: { method: "POST", path: "/api/v1/projects/{project_id}/diff" },
  disableTwoFactor: { method: "POST", path: "/api/v1/auth/two-factor/disable" },
  downloadAuthoringExport: { method: "GET", path: "/api/v1/projects/{project_id}/authoring-exports/{export_id}/download", blob: true },
  downloadPersonalDataExport: { method: "GET", path: "/api/v1/auth/account/data-exports/{export_id}/download", blob: true },
  downloadWorkspaceExport: { method: "GET", path: "/api/v1/workspaces/{workspace_id}/exports/{export_id}/download", blob: true },
  duplicateProject: { method: "POST", path: "/api/v1/projects/{project_id}/duplicate" },
  enableTwoFactor: { method: "POST", path: "/api/v1/auth/two-factor" },
  exportAuditLog: { method: "GET", path: "/api/v1/workspaces/{workspace_id}/audit-log/export", blob: true },
  exportDraft: { method: "GET", path: "/api/v1/projects/{project_id}/draft/export", blob: true },
  exportDraftText: { method: "GET", path: "/api/v1/projects/{project_id}/draft/text-export", blob: true },
  exportSnapshot: { method: "GET", path: "/api/v1/projects/{project_id}/snapshots/{snapshot_id}/export", blob: true },
  exportSnapshotText: { method: "GET", path: "/api/v1/projects/{project_id}/snapshots/{snapshot_id}/text-export", blob: true },
  getAccount: { method: "GET", path: "/api/v1/auth/account" },
  getAdminConfiguration: { method: "GET", path: "/api/v1/admin/configuration" },
  getAdminOverview: { method: "GET", path: "/api/v1/admin/overview" },
  getAnnotation: { method: "GET", path: "/api/v1/projects/{project_id}/annotations/{annotation_id}" },
  getAsset: { method: "GET", path: "/api/v1/projects/{project_id}/assets/{asset_id}" },
  getAssetContent: { method: "GET", path: "/api/v1/projects/{project_id}/assets/{asset_id}/content", blob: true },
  getAssetThumbnail: { method: "GET", path: "/api/v1/projects/{project_id}/assets/{asset_id}/thumbnail", blob: true },
  getAuthoringExport: { method: "GET", path: "/api/v1/projects/{project_id}/authoring-exports/{export_id}" },
  getBoard: { method: "GET", path: "/api/v1/projects/{project_id}/boards/{board_id}" },
  getComponent: { method: "GET", path: "/api/v1/projects/{project_id}/components/{component_id}" },
  getComponentType: { method: "GET", path: "/api/v1/projects/{project_id}/component-types/{component_type_id}" },
  getConnection: { method: "GET", path: "/api/v1/projects/{project_id}/connections/{connection_id}" },
  getDependencyGraph: { method: "GET", path: "/api/v1/projects/{project_id}/dependencies" },
  getHealth: { method: "GET", path: "/healthz" },
  getInstance: { method: "GET", path: "/api/v1/instance" },
  getNextSnapshotVersion: { method: "GET", path: "/api/v1/projects/{project_id}/snapshots/next-version" },
  getNode: { method: "GET", path: "/api/v1/projects/{project_id}/nodes/{node_id}" },
  getNodeStatistics: { method: "GET", path: "/api/v1/projects/{project_id}/nodes/{node_id}/statistics" },
  getOpenAPIDocument: { method: "GET", path: "/api/v1/openapi.json" },
  getPersonalDataExport: { method: "GET", path: "/api/v1/auth/account/data-exports/{export_id}" },
  getPlayState: { method: "GET", path: "/api/v1/projects/{project_id}/play-states/{play_state_id}" },
  getProject: { method: "GET", path: "/api/v1/projects/{project_id}" },
  getProjectImport: { method: "GET", path: "/api/v1/workspaces/{workspace_id}/project-imports/{import_id}" },
  getProjectStatistics: { method: "GET", path: "/api/v1/projects/{project_id}/statistics" },
  getQuest: { method: "GET", path: "/api/v1/projects/{project_id}/quests/{quest_id}" },
  getReadiness: { method: "GET", path: "/readyz" },
  getSession: { method: "GET", path: "/api/v1/auth/session" },
  getSetup: { method: "GET", path: "/api/v1/setup" },
  getSnapshot: { method: "GET", path: "/api/v1/projects/{project_id}/snapshots/{snapshot_id}" },
  getSnapshotValidation: { method: "GET", path: "/api/v1/projects/{project_id}/snapshots/{snapshot_id}/validation" },
  getVariable: { method: "GET", path: "/api/v1/projects/{project_id}/variables/{variable_id}" },
  getVersion: { method: "GET", path: "/version" },
  getWorkspace: { method: "GET", path: "/api/v1/workspaces/{workspace_id}" },
  getWorkspaceExport: { method: "GET", path: "/api/v1/workspaces/{workspace_id}/exports/{export_id}" },
  getWorkspaceUsage: { method: "GET", path: "/api/v1/workspaces/{workspace_id}/usage" },
  importSampleProject: { method: "POST", path: "/api/v1/workspaces/{workspace_id}/sample-project" },
  issuePasswordResetLink: { method: "POST", path: "/api/v1/admin/password-reset-links" },
  issueVerificationLink: { method: "POST", path: "/api/v1/admin/verification-links" },
  leavePlaytestFeedback: { method: "POST", path: "/api/v1/playtests/feedback" },
  listAdminJobs: { method: "GET", path: "/api/v1/admin/jobs" },
  listAdminUsers: { method: "GET", path: "/api/v1/admin/users" },
  listAdminWorkspaces: { method: "GET", path: "/api/v1/admin/workspaces" },
  listAuditLog: { method: "GET", path: "/api/v1/workspaces/{workspace_id}/audit-log" },
  listAuthoringExports: { method: "GET", path: "/api/v1/projects/{project_id}/authoring-exports" },
  listBoardAnnotations: { method: "GET", path: "/api/v1/projects/{project_id}/boards/{board_id}/annotations" },
  listBoardConnections: { method: "GET", path: "/api/v1/projects/{project_id}/boards/{board_id}/connections" },
  listBoardNodes: { method: "GET", path: "/api/v1/projects/{project_id}/boards/{board_id}/nodes" },
  listBoardReferrers: { method: "GET", path: "/api/v1/projects/{project_id}/boards/{board_id}/referenced-by" },
  listBoards: { method: "GET", path: "/api/v1/projects/{project_id}/boards" },
  listCommentAuthors: { method: "GET", path: "/api/v1/projects/{project_id}/comments/authors" },
  listComments: { method: "GET", path: "/api/v1/projects/{project_id}/comments" },
  listComponentTypes: { method: "GET", path: "/api/v1/projects/{project_id}/component-types" },
  listComponentUsages: { method: "GET", path: "/api/v1/projects/{project_id}/components/{component_id}/usages" },
  listComponents: { method: "GET", path: "/api/v1/projects/{project_id}/components" },
  listDeletedWorkspaces: { method: "GET", path: "/api/v1/workspaces/deleted" },
  listDependencyContributions: { method: "GET", path: "/api/v1/projects/{project_id}/dependencies/{from_board_id}/{to_board_id}" },
  listFolders: { method: "GET", path: "/api/v1/projects/{project_id}/folders" },
  listInvites: { method: "GET", path: "/api/v1/workspaces/{workspace_id}/invites" },
  listMemberGrants: { method: "GET", path: "/api/v1/workspaces/{workspace_id}/members/{membership_id}/grants" },
  listMembers: { method: "GET", path: "/api/v1/workspaces/{workspace_id}/members" },
  listNodeReferrers: { method: "GET", path: "/api/v1/projects/{project_id}/nodes/{node_id}/referenced-by" },
  listNotifications: { method: "GET", path: "/api/v1/notifications" },
  listPersonalDataExports: { method: "GET", path: "/api/v1/auth/account/data-exports" },
  listPlayStates: { method: "GET", path: "/api/v1/projects/{project_id}/play-states" },
  listPlaytestLinks: { method: "GET", path: "/api/v1/projects/{project_id}/playtest-links" },
  listProjectGrants: { method: "GET", path: "/api/v1/projects/{project_id}/grants" },
  listProjectImports: { method: "GET", path: "/api/v1/workspaces/{workspace_id}/project-imports" },
  listProjectMembers: { method: "GET", path: "/api/v1/projects/{project_id}/members" },
  listProjectTokens: { method: "GET", path: "/api/v1/projects/{project_id}/tokens" },
  listProjects: { method: "GET", path: "/api/v1/workspaces/{workspace_id}/projects" },
  listQuests: { method: "GET", path: "/api/v1/projects/{project_id}/quests" },
  listSessions: { method: "GET", path: "/api/v1/auth/sessions" },
  listSnapshots: { method: "GET", path: "/api/v1/projects/{project_id}/snapshots" },
  listTags: { method: "GET", path: "/api/v1/projects/{project_id}/tags" },
  listTrash: { method: "GET", path: "/api/v1/projects/{project_id}/trash" },
  listTrashedProjects: { method: "GET", path: "/api/v1/workspaces/{workspace_id}/trash/projects" },
  listUnconvertibleValues: { method: "GET", path: "/api/v1/projects/{project_id}/component-types/{component_type_id}/attributes/{attribute_id}/conversion" },
  listValidationMutes: { method: "GET", path: "/api/v1/projects/{project_id}/validation/mutes" },
  listVariableUsageCounts: { method: "GET", path: "/api/v1/projects/{project_id}/variables/usage-counts" },
  listVariableUsages: { method: "GET", path: "/api/v1/projects/{project_id}/variables/{variable_id}/usages" },
  listVariables: { method: "GET", path: "/api/v1/projects/{project_id}/variables" },
  listWorkspaceExports: { method: "GET", path: "/api/v1/workspaces/{workspace_id}/exports" },
  listWorkspaceTokens: { method: "GET", path: "/api/v1/workspaces/{workspace_id}/tokens" },
  listWorkspaces: { method: "GET", path: "/api/v1/workspaces" },
  loadPlaytest: { method: "POST", path: "/api/v1/playtests/content", blob: true },
  login: { method: "POST", path: "/api/v1/auth/login" },
  loginTwoFactor: { method: "POST", path: "/api/v1/auth/login/two-factor" },
  logout: { method: "POST", path: "/api/v1/auth/logout" },
  lookupInvite: { method: "POST", path: "/api/v1/invites/lookup" },
  openRealtimeSocket: { method: "GET", path: "/api/v1/ws" },
  previewAttributeRename: { method: "GET", path: "/api/v1/projects/{project_id}/component-types/{component_type_id}/attributes/{attribute_id}/rename-preview" },
  previewComponentRename: { method: "GET", path: "/api/v1/projects/{project_id}/components/{component_id}/rename-preview" },
  previewVariableRename: { method: "GET", path: "/api/v1/projects/{project_id}/variables/{variable_id}/rename-preview" },
  publishSnapshot: { method: "POST", path: "/api/v1/projects/{project_id}/snapshots" },
  putProjectImportChunk: { method: "PUT", path: "/api/v1/workspaces/{workspace_id}/project-imports/{import_id}/chunks/{index}" },
  readAllNotifications: { method: "POST", path: "/api/v1/notifications/read-all" },
  readNotification: { method: "POST", path: "/api/v1/notifications/{notification_id}/read" },
  regenerateRecoveryCodes: { method: "POST", path: "/api/v1/auth/two-factor/recovery-codes" },
  registerAccount: { method: "POST", path: "/api/v1/auth/register" },
  registerWithInvite: { method: "POST", path: "/api/v1/invites/register" },
  removeMember: { method: "DELETE", path: "/api/v1/workspaces/{workspace_id}/members/{membership_id}" },
  removeProjectGrant: { method: "DELETE", path: "/api/v1/projects/{project_id}/grants/{membership_id}" },
  requestEmailVerification: { method: "POST", path: "/api/v1/auth/email-verification" },
  requestPasswordReset: { method: "POST", path: "/api/v1/auth/password-reset" },
  resendInvite: { method: "POST", path: "/api/v1/workspaces/{workspace_id}/invites/{invite_id}/resend" },
  resetPassword: { method: "POST", path: "/api/v1/auth/password-reset/confirm" },
  resetUserTwoFactor: { method: "POST", path: "/api/v1/admin/users/{user_id}/two-factor/reset" },
  resolveClipboard: { method: "POST", path: "/api/v1/projects/{project_id}/clipboard/resolve" },
  restoreProject: { method: "POST", path: "/api/v1/projects/{project_id}/restore" },
  restoreUser: { method: "POST", path: "/api/v1/admin/users/{user_id}/restore" },
  restoreWorkspace: { method: "POST", path: "/api/v1/workspaces/{workspace_id}/restore" },
  retryAdminJob: { method: "POST", path: "/api/v1/admin/jobs/{job_id}/retry" },
  revokeInvite: { method: "DELETE", path: "/api/v1/workspaces/{workspace_id}/invites/{invite_id}" },
  revokeOtherSessions: { method: "DELETE", path: "/api/v1/auth/sessions" },
  revokePlaytestLink: { method: "DELETE", path: "/api/v1/projects/{project_id}/playtest-links/{link_id}" },
  revokeProjectToken: { method: "DELETE", path: "/api/v1/projects/{project_id}/tokens/{token_id}" },
  revokeSession: { method: "DELETE", path: "/api/v1/auth/sessions/{session_id}" },
  revokeWorkspaceToken: { method: "DELETE", path: "/api/v1/workspaces/{workspace_id}/tokens/{token_id}" },
  searchProject: { method: "GET", path: "/api/v1/projects/{project_id}/search" },
  setProjectGrant: { method: "PUT", path: "/api/v1/projects/{project_id}/grants/{membership_id}" },
  suspendUser: { method: "POST", path: "/api/v1/admin/users/{user_id}/suspend" },
  suspendWorkspace: { method: "POST", path: "/api/v1/admin/workspaces/{workspace_id}/suspend" },
  testAdminEmail: { method: "POST", path: "/api/v1/admin/email-test" },
  transferOwnership: { method: "POST", path: "/api/v1/workspaces/{workspace_id}/members/{membership_id}/transfer-ownership" },
  unarchiveProject: { method: "POST", path: "/api/v1/projects/{project_id}/unarchive" },
  unsuspendUser: { method: "POST", path: "/api/v1/admin/users/{user_id}/unsuspend" },
  unsuspendWorkspace: { method: "POST", path: "/api/v1/admin/workspaces/{workspace_id}/unsuspend" },
  updateAccount: { method: "PATCH", path: "/api/v1/auth/account" },
  updateProject: { method: "PATCH", path: "/api/v1/projects/{project_id}" },
  updateWorkspace: { method: "PATCH", path: "/api/v1/workspaces/{workspace_id}" },
  uploadAsset: { method: "POST", path: "/api/v1/projects/{project_id}/assets" },
  validateProject: { method: "GET", path: "/api/v1/projects/{project_id}/validation" },
  verifyEmail: { method: "POST", path: "/api/v1/auth/verify-email" },
  whoAmI: { method: "GET", path: "/api/v1/auth/whoami" },
} as const satisfies Record<keyof Operations, { method: string; path: string; blob?: true }>;
