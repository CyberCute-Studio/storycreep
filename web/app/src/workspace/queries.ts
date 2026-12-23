// What the pages of a workspace read of the server (PRD FR-TEN-01–05,
// FR-PROJ-01, FR-ENT-02): the user's workspaces, those whose deletion they
// may cancel, the workspace that a page shows, its projects, members,
// invitations, trash, and usage, and the workspace that the device last
// showed, which the project list opens.

import type {
  MembershipBody,
  PageDeletedWorkspaceBody,
  PageInviteBody,
  PageMemberBody,
  PageMembershipBody,
  PageProject,
  PageProjectBody,
  UsageBody,
} from "@storycreep/shared/api";
import {
  type QueryClient,
  type QueryKey,
  queryOptions,
} from "@tanstack/react-query";
import {
  allAtOnce,
  api,
  everyPage,
  pagedQuery,
  readOffline,
  sessionQuery,
} from "../api";
import type { Role } from "../auth/roles";
import { deviceStorage } from "../demo/mode";
import { orKept } from "../offline/kept";

/**
 * The workspaces that the user is a member of, a page at a time, each with
 * the role of the user's membership, guest included: a page shows the
 * first, and the rest come as the user asks for them.
 */
export const workspacesQuery = pagedQuery(
  ["workspaces"],
  async (query, signal): Promise<PageMembershipBody> =>
    (await api.call("listWorkspaces", { query }, { signal })).body,
);

/**
 * The workspaces whose deletion is pending, and whose grace period has not
 * ended, that the user may cancel the deletion of, as their owner (PRD
 * FR-TEN-05), a page at a time. Nothing else of them is found until the
 * deletion is cancelled.
 */
export const deletedWorkspacesQuery = pagedQuery(
  ["workspaces", "deleted"],
  async (query, signal): Promise<PageDeletedWorkspaceBody> =>
    (await api.call("listDeletedWorkspaces", { query }, { signal })).body,
  // The page of the deletions shows a refusal of it, as does the page of a
  // user of no workspace, and the workspace bar's link leads to the
  // deletions' page while the list cannot be read (ScheduledDeletionsLink).
  { meta: { showsRefusals: true } },
);

/** A workspace as its pages show it, with the role that the user acts with. */
export interface Workspace {
  id: string;
  name: string;
  slug: string;
  default_locale: string;
  role: Role;
  /**
   * Whether the workspace is one of the user's memberships, rather than one
   * that an instance admin acts as the owner of (PRD §5.5), which the
   * switcher does not list, nor the project list opens again.
   */
  membership: boolean;
  /**
   * Whether the workspace requires two-factor authentication of its members
   * (PRD FR-AUTH-06 AC3), which a workspace that the device kept before the
   * server said so does not say.
   */
  two_factor_required?: boolean;
}

/**
 * The workspace of workspaceId that the user acts in: the one of their
 * memberships, a guest's too, whose role is the membership's, or, for an
 * instance admin who acts as the owner of a workspace that they are not a
 * member of (PRD §5.5), the workspace that the server reads them. The
 * server keeps no current workspace, so a page names it by its ID. It
 * rejects with the server's 404 not_found for a workspace that the user may
 * not see, as one that they have left.
 */
export function workspaceQuery(workspaceId: string) {
  return queryOptions({
    queryKey: ["workspaces", workspaceId, "membership"],
    // A workspace that the user may not see shows the page of no page.
    meta: { showsRefusals: true },
    // A page that the server does not answer, as offline, reads the
    // workspace of the device's copy of one of its projects, where the
    // device keeps one (PRD FR-OFF-02).
    queryFn: ({ signal, client }): Promise<Workspace> =>
      orKept(
        client,
        () => readWorkspace(workspaceId, signal),
        async (kept) => {
          const userId = client.getQueryData(sessionQuery.queryKey)?.user_id;
          return userId === undefined
            ? undefined
            : kept.workspace(userId, workspaceId);
        },
      ),
    ...readOffline,
  });
}

/** Reads the workspace of workspaceId that the user acts in, as workspaceQuery says. */
async function readWorkspace(
  workspaceId: string,
  signal: AbortSignal,
): Promise<Workspace> {
  // A user is a member of few workspaces, so the pages are few too.
  const memberships = await everyPage(
    async (cursor) =>
      (
        await api.call(
          "listWorkspaces",
          { query: { cursor, limit: allAtOnce } },
          { signal },
        )
      ).body,
  );
  const membership = memberships.find((m) => m.id === workspaceId);
  if (membership !== undefined) {
    return workspaceOf(membership, true);
  }
  const workspace = (
    await api.call(
      "getWorkspace",
      { path: { workspace_id: workspaceId } },
      { signal },
    )
  ).body;
  return workspaceOf(workspace, false);
}

/** Returns the fields of a membership, or of a workspace that is none of the user's, that its pages show. */
function workspaceOf(
  w: Omit<MembershipBody, "membership_id" | "created_at" | "updated_at">,
  membership: boolean,
): Workspace {
  return {
    id: w.id,
    name: w.name,
    slug: w.slug,
    default_locale: w.default_locale,
    role: w.role,
    membership,
    two_factor_required: w.two_factor_required,
  };
}

/** Reports whether role manages the workspace: its members, projects, and settings (§5.6). */
export function managesWorkspace(role: Role): boolean {
  return role === "owner" || role === "admin";
}

/**
 * What a list of a workspace tells the query client, which a page's loader
 * reads with found(), so that the page of no page shows once the user may
 * no longer see the workspace, as once they have left it.
 */
const shownAsNotFound = { showsNotFound: true };

/**
 * The projects of a workspace that the user can see, a page at a time,
 * archived ones included, each with the role that the user acts with on it:
 * a guest's, those granted to them alone.
 */
export function projectsQuery(workspaceId: string) {
  return pagedQuery(
    ["workspaces", workspaceId, "projects"],
    async (query, signal): Promise<PageProjectBody> =>
      (
        await api.call(
          "listProjects",
          { path: { workspace_id: workspaceId }, query },
          { signal },
        )
      ).body,
    { meta: shownAsNotFound },
  );
}

/** The projects of a workspace's trash, a page at a time, which its admins see. */
export function trashedProjectsQuery(workspaceId: string) {
  return pagedQuery(
    ["workspaces", workspaceId, "trash"],
    async (query, signal): Promise<PageProject> =>
      (
        await api.call(
          "listTrashedProjects",
          { path: { workspace_id: workspaceId }, query },
          { signal },
        )
      ).body,
    { meta: shownAsNotFound },
  );
}

/**
 * The members of a workspace, a page at a time, guests included, with their
 * roles, and, to its owners and admins alone, their email addresses.
 */
export function membersQuery(workspaceId: string) {
  return pagedQuery(
    ["workspaces", workspaceId, "members"],
    async (query, signal): Promise<PageMemberBody> =>
      (
        await api.call(
          "listMembers",
          { path: { workspace_id: workspaceId }, query },
          { signal },
        )
      ).body,
    { meta: shownAsNotFound },
  );
}

/** The open invitations of a workspace, a page at a time, which its admins see. */
export function invitesQuery(workspaceId: string) {
  return pagedQuery(
    ["workspaces", workspaceId, "invites"],
    async (query, signal): Promise<PageInviteBody> =>
      (
        await api.call(
          "listInvites",
          { path: { workspace_id: workspaceId }, query },
          { signal },
        )
      ).body,
    { meta: shownAsNotFound },
  );
}

/**
 * How much a workspace uses of what the plans meter, and, of what its plan
 * limits, the limit and whether it uses 80% of it or more, which its owners
 * and admins alone may read (PRD FR-ENT-02).
 */
export function usageQuery(workspaceId: string) {
  return queryOptions({
    queryKey: ["workspaces", workspaceId, "usage"],
    // A refusal of it, as of a role that may no longer read it, which the
    // settings show, and the dialogs that say how much of a limit is left
    // leave their note out for, is no error of the app's.
    meta: { showsRefusals: true },
    queryFn: async ({ signal }): Promise<UsageBody> =>
      (
        await api.call(
          "getWorkspaceUsage",
          { path: { workspace_id: workspaceId } },
          { signal },
        )
      ).body,
  });
}

/**
 * Reads again the queries of queryKeys, as the lists of a workspace that a
 * change of its projects changed, at once, whether a page shows them now or
 * not, as once the page has gone elsewhere, as to the project that it made,
 * so that the page that the user goes back to shows them as they are, rather
 * than as they were until it has read them again.
 */
export async function readListsAgain(
  client: QueryClient,
  queryKeys: readonly QueryKey[],
): Promise<void> {
  await Promise.all(
    queryKeys.map((queryKey) =>
      client.invalidateQueries({ queryKey, refetchType: "all" }),
    ),
  );
}

/** Where the device keeps the workspace that an account last showed on it. */
function lastWorkspaceKey(userId: string): string {
  return `storycreep.workspace.${userId}`;
}

/**
 * Records that the device showed the account userId the workspace
 * workspaceId, which the project list opens next (lastWorkspace). A browser
 * that keeps nothing, as in a private window whose storage throws, records
 * nothing.
 */
export function rememberWorkspace(userId: string, workspaceId: string): void {
  try {
    deviceStorage().setItem(lastWorkspaceKey(userId), workspaceId);
  } catch {
    // The project list opens the first workspace instead.
  }
}

/**
 * Returns the workspace that the device last showed the account userId, if
 * it kept it: a hint, never more, since the user may have left it since,
 * which the project list checks against the user's memberships.
 */
export function lastWorkspace(userId: string): string | undefined {
  try {
    return deviceStorage().getItem(lastWorkspaceKey(userId)) ?? undefined;
  } catch {
    return undefined;
  }
}
