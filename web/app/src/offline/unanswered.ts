// What a page's read of the server gives where no answer came to it, as on
// a network without the internet (PRD FR-OFF-05, plan note N100): rather
// than have the query try again, with its waits, the read gives unanswered
// once one more try a moment after gets no answer either, or at once while
// the browser says that it has no connection, which has the page analyse
// the draft itself (offline/analysis.ts), and asks the server again a while
// after, until it answers; and when the page last could not reach the
// server (lostAt), before which what a read held is of before the changes
// made since. A module of its own, which imports nothing of the app's but
// what the browser says of its connection (online.ts), as the queries of
// the pages that the project's document follows import it.

import { NetworkError } from "@storycreep/shared/api";
import { onConnection, online } from "./online";

/**
 * When the page last could not reach the server, as Date.now() counts: when
 * the browser last said that it had no connection, or the page loaded
 * without one, when a read last got no answer, its second try neither
 * (orUnanswered), or when a page that reads the server last found the
 * project's document holding its changes (useAnsweredOrAnalysed), or 0.
 * What a read of the server held from before is of before the changes made
 * meanwhile, which a page that reads it again once the server answers again
 * does not show, as a page opened again then, whose read the query client
 * kept while no page showed it.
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
 * How long, in milliseconds, a read that got no answer while the browser
 * said that it was online waits to try once more before it gives
 * unanswered (orUnanswered), as the page's session waits (sessionAgainWait).
 */
export const unansweredAgainWait = 1_000;

/**
 * Returns what read answers, or unanswered where no answer came to it
 * (NetworkError), rather than have the query try again, with its waits,
 * before the page analyses the draft itself, and records that the page
 * cannot reach the server (lost). While the browser says that it is online,
 * read is tried once more again milliseconds after, and gives unanswered
 * only where that try gets no answer either, so that a request that a
 * moment's failure of the network left without an answer leaves what the
 * page shows as it was, the server's, rather than have it say that it
 * needs a connection, as orKept tries again; signal, the read's, ends the
 * wait, as the query cancels the read. Any answer of the server's, to
 * either try, a refusal too, is the server's.
 */
export async function orUnanswered<T>(
  read: () => Promise<T>,
  signal: AbortSignal,
  again = unansweredAgainWait,
): Promise<T | Unanswered> {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof NetworkError)) {
      throw error;
    }
  }
  if (online()) {
    await pause(again, signal);
    try {
      return await read();
    } catch (error) {
      if (!(error instanceof NetworkError)) {
        throw error;
      }
    }
  }
  lost();
  return unanswered;
}

/** Resolves once wait milliseconds have passed, or rejects with signal's reason once signal aborts first. */
function pause(wait: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const aborted = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", aborted);
      resolve();
    }, wait);
    signal.addEventListener("abort", aborted, { once: true });
  });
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
