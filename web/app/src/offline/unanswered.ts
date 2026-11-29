// What a page's read of the server gives where no answer came to it, as on
// a network without the internet (PRD FR-OFF-05, plan note N100): rather
// than have the query try again, with its waits, the read gives unanswered
// at once, which has the page analyse the draft itself
// (offline/analysis.ts), and asks the server again a while after, until it
// answers; and when the page last could not reach the server (lostAt),
// before which what a read held is of before the changes made since. A
// module of its own, which imports nothing of the app's but what the
// browser says of its connection (online.ts), as the queries of the pages
// that the project's document follows import it.

import { NetworkError } from "@storycreep/shared/api";
import { onConnection, online } from "./online";

/**
 * When the page last could not reach the server, as Date.now() counts: when
 * the browser last said that it had no connection, or the page loaded
 * without one, when a read last got no answer (orUnanswered), or when a page
 * that reads the server last found the project's document holding its
 * changes (useAnsweredOrAnalysed), or 0. What a read of the server held from
 * before is of before the changes made meanwhile, which a page that reads it
 * again once the server answers again does not show, as a page opened again
 * then, whose read the query client kept while no page showed it.
 */
let lostAt = typeof window === "undefined" || online() ? 0 : Date.now();
if (typeof window !== "undefined") {
  onConnection((connected) => {
    if (!connected) {
      lost();
    }
  });
}

/** Records that the page cannot reach the server now (lostAt). */
export function lost(): void {
  lostAt = Date.now();
}

/**
 * Reports whether a read of the server answered at updatedAt, as a query's
 * dataUpdatedAt says, was answered since the page last could not reach the
 * server (lostAt), which a page shows, rather than before, as of a read
 * that the query client kept while no page showed it.
 */
export function answeredSinceLost(updatedAt: number): boolean {
  return updatedAt >= lostAt;
}

/** What a page's read of the server gives where no answer came to it, as on a network without the internet, which has the page analyse the draft itself. */
export const unanswered = Object.freeze({ unanswered: true as const });

/** What a page's read of the server gives where no answer came to it (unanswered). */
export type Unanswered = typeof unanswered;

/** How often, in milliseconds, a page whose read got no answer asks the server again, while the browser says that it is online and the page is in view, as TanStack Query asks again on an interval only then. */
export const askAgainWait = 5_000;

/**
 * Returns what read answers, or unanswered where no answer came to it
 * (NetworkError), rather than have the query try again, with its waits,
 * before the page analyses the draft itself, and records that the page
 * cannot reach the server (lost); any answer of the server's, a refusal
 * too, is the server's.
 */
export async function orUnanswered<T>(
  read: () => Promise<T>,
): Promise<T | Unanswered> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof NetworkError) {
      lost();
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

/**
 * Has a query whose latest read got no answer, whose data is unanswered,
 * asked again every askAgainWait milliseconds, and no other, as one whose
 * read the server refused since, whose refusal the page shows.
 */
export function askAgain(query: {
  state: { data: unknown; status: string };
}): number | false {
  return query.state.status !== "error" && isUnanswered(query.state.data)
    ? askAgainWait
    : false;
}
