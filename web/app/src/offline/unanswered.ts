// What a page's read of the server gives where no answer came to it, as on
// a network without the internet (PRD FR-OFF-05, plan note N100): rather
// than have the query try again, with its waits, the read gives unanswered
// at once, which has the page analyse the draft itself
// (offline/analysis.ts), and asks the server again a while after, until it
// answers. A module of its own, which imports nothing of the app's, as the
// queries of the pages that the project's document follows import it.

import { NetworkError } from "@storycreep/shared/api";

/** What a page's read of the server gives where no answer came to it, as on a network without the internet, which has the page analyse the draft itself. */
export const unanswered = Object.freeze({ unanswered: true as const });

/** What a page's read of the server gives where no answer came to it (unanswered). */
export type Unanswered = typeof unanswered;

/** How often, in milliseconds, a page whose read got no answer asks the server again, while the browser says that it is online and the page is in view, as TanStack Query asks again on an interval only then. */
export const askAgainWait = 5_000;

/**
 * Returns what read answers, or unanswered where no answer came to it
 * (NetworkError), rather than have the query try again, with its waits,
 * before the page analyses the draft itself; any answer of the server's, a
 * refusal too, is the server's.
 */
export async function orUnanswered<T>(
  read: () => Promise<T>,
): Promise<T | Unanswered> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof NetworkError) {
      return unanswered;
    }
    throw error;
  }
}

/**
 * Reports whether value is unanswered, or a copy of it, as a query that held
 * an answer before holds it, whose data TanStack Query shares structurally
 * with what it held: no answer of the server's has the field unanswered.
 */
export function isUnanswered(value: unknown): value is Unanswered {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { unanswered?: unknown }).unanswered === true
  );
}

/** Has a query whose data is unanswered asked again every askAgainWait milliseconds, and no other. */
export function askAgain(query: { state: { data: unknown } }): number | false {
  return isUnanswered(query.state.data) ? askAgainWait : false;
}
