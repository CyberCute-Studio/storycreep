// What the web app asks the server of the playtest links of a project (PRD
// FR-PLAY-07, plan item 135, note N151): the links that its editors make,
// list, and revoke, and, of a link's own page, which needs no account, the
// release that the link opens, and the feedback that its tester leaves.

import {
  ApiError,
  type CreatedPlaytestLinkBody,
  type CreatePlaytestLinkInputBody,
  type PlaytestFeedbackInputBody,
  type ProjectBody,
  type SignedInBody,
} from "@storycreep/shared/api";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { api, askedSparingly, notFoundBy, pagedQuery } from "../api";
import { csrfHeaders } from "../auth/session";
import { editsProject } from "../project/queries";
import { type Player, playedSchema, playerOf } from "./player";

/** Reports whether the user makes, sees, and revokes project's playtest links: an owner, an admin, or an editor of it (§5.6), whoever made them. */
export function managesPlaytests(project: Pick<ProjectBody, "role">): boolean {
  return editsProject(project.role);
}

/** Reports whether the user may make a playtest link to project's releases, which an archived project gains none of. */
export function makesPlaytests(
  project: Pick<ProjectBody, "role" | "archived_at">,
): boolean {
  return managesPlaytests(project) && project.archived_at === undefined;
}

/** The project's playtest links that are not revoked, newest first, a page at a time. */
export function playtestLinksQuery(projectId: string) {
  return pagedQuery(
    ["projects", projectId, "playtest-links"],
    async (query, signal) =>
      (
        await api.call(
          "listPlaytestLinks",
          { path: { project_id: projectId }, query },
          { signal },
        )
      ).body,
    { limit: 50, meta: { showsRefusals: true } },
  );
}

/** Reads the project's playtest links again, as once one was made or revoked. */
export function readPlaytestLinksAgain(
  client: QueryClient,
  projectId: string,
): Promise<void> {
  return client.invalidateQueries({
    queryKey: playtestLinksQuery(projectId).queryKey,
  });
}

/** Makes a playtest link to a release of the project, whose URL only this answer holds. */
export async function makePlaytestLink(
  projectId: string,
  body: CreatePlaytestLinkInputBody,
  session: SignedInBody | null | undefined,
): Promise<CreatedPlaytestLinkBody> {
  return (
    await api.call("createPlaytestLink", {
      path: { project_id: projectId },
      headers: csrfHeaders(session),
      body,
    })
  ).body;
}

/**
 * Revokes a playtest link of the project, or finds it revoked already, as by
 * another editor since the page listed it. The server answers the same 404
 * not_found of a link that is revoked, and of a project that is in the trash,
 * or that the user has lost access to, whose links it leaves as they are, so
 * that a link that is not there is taken for revoked only once the project's
 * links can be read still: otherwise the refusal of that read is thrown.
 */
export async function revokePlaytestLink(
  projectId: string,
  linkId: string,
  session: SignedInBody | null | undefined,
): Promise<void> {
  try {
    await api.call("revokePlaytestLink", {
      path: { project_id: projectId, link_id: linkId },
      headers: csrfHeaders(session),
    });
  } catch (error) {
    if (!notFoundBy(error)) {
      throw error;
    }
    await api.call("listPlaytestLinks", {
      path: { project_id: projectId },
      query: { limit: 1 },
    });
  }
}

/** What a playtest link's page has of its release: the player of it, with the password that opened it, or that the link asks for one. */
export type Playtest =
  | { readonly player: Player; readonly password: string | undefined }
  | "password";

/** Returns the code of error, the server's refusal, or undefined for another error. */
function codeOf(error: unknown): string | undefined {
  return error instanceof ApiError ? error.error?.code : undefined;
}

/** Reports whether error is the server's refusal of a link's password, or of none for a link that asks for one. */
export function passwordRefusedBy(error: unknown): boolean {
  return codeOf(error) === "playtest_password_required";
}

/**
 * Reports whether error is the server's answer that a playtest link does not
 * work, whatever the reason, which the server does not say: no such link,
 * one that expired or was revoked, or one whose maker may no longer make it;
 * and of a token that is too long to be one, as of an address with something
 * pasted after it, that it does not validate.
 */
export function linkRefusedBy(error: unknown): boolean {
  if (codeOf(error) !== "validation_failed") {
    return codeOf(error) === "playtest_link_invalid";
  }
  const problems = (error as ApiError).error?.details?.errors;
  return (
    Array.isArray(problems) &&
    problems.some((p: { location?: unknown }) => p.location === "body.token")
  );
}

/** Reports whether error is of a release that came whole, but that the page cannot play, which it would not play if it were asked for again either. */
export function unplayableBy(error: unknown): boolean {
  return error instanceof UnplayableError;
}

/** Reads the release that the link of token opens, with password, if one was typed, and starts it. */
export async function openPlaytest(
  token: string,
  password: string | undefined,
  signal?: AbortSignal,
): Promise<Playtest> {
  const { body } = await api.call(
    "loadPlaytest",
    // A POST, so that the token travels in the body, never in a URL.
    {
      body: {
        token,
        schema: await playedSchema(),
        ...(password === undefined ? {} : { password }),
      },
    },
    { signal },
  );
  const bytes = new Uint8Array(await body.arrayBuffer());
  try {
    return { player: await playerOf(bytes, signal), password };
  } catch (error) {
    throw new UnplayableError(error);
  }
}

/** The error of a release that came whole, but that the page cannot play, as its files would be no other if they were asked for again. */
class UnplayableError extends Error {
  constructor(cause: unknown) {
    super("playtest: the release cannot be played", { cause });
    this.name = "UnplayableError";
  }
}

/**
 * The release that the link of token opens, read once, as the page opens,
 * and kept as long as the page is, with where the tester is in it, whatever
 * the page's session does (sessionless), so that revoking the link ends no
 * play that has begun, but only what the server is asked for. A link that
 * asks for a password is no error, since the page's form asks for it, and
 * sets what the password opened.
 */
export function playtestQuery(token: string) {
  return queryOptions<Playtest>({
    queryKey: ["playtest", token],
    queryFn: async ({ signal }) => {
      try {
        return await openPlaytest(token, undefined, signal);
      } catch (error) {
        if (passwordRefusedBy(error)) {
          return "password";
        }
        throw error;
      }
    },
    ...askedSparingly,
    retry: (failures, error) =>
      !unplayableBy(error) && askedSparingly.retry(failures, error),
    staleTime: "static",
    gcTime: Number.POSITIVE_INFINITY,
    // A player is no plain data, to be compared with what it replaces.
    structuralSharing: false,
    meta: { showsRefusals: true },
  });
}

/** Sends a tester's feedback, which becomes a comment of the project, without the white space around it, which the server removes, but counts in its length. */
export async function leaveFeedback(
  feedback: PlaytestFeedbackInputBody,
): Promise<void> {
  await api.call("leavePlaytestFeedback", {
    body: { ...feedback, body: feedback.body.trim() },
  });
}

/**
 * Returns in how many minutes a playtest link takes feedback again, where
 * error is the server's refusal of a link that has taken all that it takes in
 * an hour, from all of its testers together, so that the page does not say
 * that this tester sent too much, or undefined for any other error.
 */
export function feedbackResumesIn(error: unknown): number | undefined {
  if (
    codeOf(error) !== "rate_limited" ||
    (error as ApiError).error?.details?.bucket !== "playtest_feedback"
  ) {
    return undefined;
  }
  const seconds = Number.parseInt(
    (error as ApiError).response.headers.get("Retry-After") ?? "",
    10,
  );
  return Number.isFinite(seconds)
    ? Math.max(1, Math.ceil(seconds / 60))
    : undefined;
}
