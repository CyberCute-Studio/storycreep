// Signing in to an account with two-factor authentication (PRD FR-AUTH-06):
// its password starts no session, but the sign-in's second step, which the
// server answers with two_factor_code_required and the step's secret, and
// which a code of the account's authenticator app, or one of its recovery
// codes, completes (completeSignIn).

import {
  type AccountBody,
  ApiError,
  type SignedInBody,
} from "@storycreep/shared/api";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { signedIn } from "./session";

/** The second step of a sign-in, as the server's refusal of its password step holds it. */
export interface Challenge {
  /** The step's secret, which completing it sends. */
  challenge: string;
  /** When the step ends, in RFC 3339. */
  expires_at: string;
}

/**
 * Returns the second step of a sign-in that error, the refusal of its
 * password step, starts, or undefined if it is no such refusal.
 */
export function challengeOf(error: unknown): Challenge | undefined {
  if (
    !(error instanceof ApiError) ||
    error.error?.code !== "two_factor_code_required"
  ) {
    return undefined;
  }
  const { challenge, expires_at } = error.error.details ?? {};
  return typeof challenge === "string" && typeof expires_at === "string"
    ? { challenge, expires_at }
    : undefined;
}

/**
 * Completes the second step of a sign-in with code, and returns its session,
 * without recording it in the page (signedIn), as accepting an invitation
 * records it only once the invitation is accepted. It rejects with the
 * server's refusal: invalid_credentials for a wrong code, and
 * token_invalid or token_expired once the step has ended (endedStep).
 */
export async function completeStep(
  challenge: Challenge,
  code: string,
): Promise<SignedInBody> {
  return (
    await api.call("loginTwoFactor", {
      body: { challenge: challenge.challenge, code },
    })
  ).body;
}

/**
 * Completes the second step of a sign-in with code, as completeStep does,
 * and records the session in client, as signIn does.
 */
export async function completeSignIn(
  client: QueryClient,
  challenge: Challenge,
  code: string,
): Promise<SignedInBody> {
  const session = await completeStep(challenge, code);
  await signedIn(client, session);
  return session;
}

/**
 * Reports whether error, a refusal of a code, says that the sign-in's
 * second step has ended, as once 5 wrong codes, its 5 minutes, or a change
 * of the account's credentials ended it, after which the user signs in
 * again with the password.
 */
export function endedStep(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.error?.code === "token_invalid" ||
      error.error?.code === "token_expired")
  );
}

/**
 * Reports whether the account may not act in a workspace that requires
 * two-factor authentication of its members (PRD FR-AUTH-06 AC3), which the
 * server answers with two_factor_required but for the workspace's own page,
 * until the account sets it up.
 */
export function heldBack(
  workspace: { two_factor_required?: boolean } | undefined,
  account: Pick<AccountBody, "two_factor"> | undefined,
): boolean {
  return (
    workspace?.two_factor_required === true &&
    account !== undefined &&
    !account.two_factor.enabled
  );
}
