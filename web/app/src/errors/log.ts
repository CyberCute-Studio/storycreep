// The log of the error console (PRD NFR-OBS-06): the errors that happened in
// this tab, which the console lists with details that the user can copy into
// a report. It keeps them in memory alone, and nothing reads it to send them
// anywhere: errors are never transmitted.

import { ApiError } from "@storycreep/shared/api";
import { useSyncExternalStore } from "react";
import { isDemo } from "../demo/mode";

/** Where an error was caught. */
export type ErrorSource = "error" | "rejection" | "render" | "request";

/** The request of an error that the server answered with. */
export interface RequestDetails {
  /**
   * The URL that answered the request, after any redirect, without its query
   * or fragment, which may hold a secret, as the signature of a URL of an S3
   * bucket that a file's read is redirected to does, or what the user
   * searched for, which a report must not give away.
   */
  url: string;
  status: number;
  /** The error code of the error envelope, if the answer has one. */
  code?: string;
  /**
   * The ID that the server logged the request under: the last request's, of
   * an entry of a request that failed again.
   */
  requestId?: string;
}

/** What is known of an error. */
export interface ErrorDetails {
  name: string;
  message: string;
  stack?: string;
  /** The components that were rendering, for an error of rendering. */
  componentStack?: string;
  request?: RequestDetails;
}

/** An error of the log. */
export interface LoggedError extends ErrorDetails {
  /** The entry's number, from 1, in the order recorded. */
  id: number;
  source: ErrorSource;
  /** When it last happened. */
  time: Date;
  /**
   * The page that was open, as its URL without its query or fragment, which
   * may hold a link's secret, as the fragment of a link that resets a
   * password does (plan note N26), and which a report must not give away;
   * but a page of the demo's has the fragment that names it (currentPage).
   */
  page: string;
  /** How many times in a row it happened. */
  count: number;
}

export interface ErrorLog {
  /** Records an error, which may be anything that was thrown. */
  record(
    source: ErrorSource,
    error: unknown,
    extra?: Partial<ErrorDetails>,
  ): void;
  /** The errors, oldest first. */
  entries(): readonly LoggedError[];
  clear(): void;
  /** Calls listener after each change, until the returned function is called. */
  subscribe(listener: () => void): () => void;
}

export interface ErrorLogOptions {
  /** How many errors the log keeps; the oldest goes first. */
  limit?: number;
  now?: () => Date;
  /** The URL of the page that is open, without its query or fragment. */
  page?: () => string;
}

/** The number of errors that the log keeps by default. */
export const DEFAULT_LIMIT = 100;

/** Returns an empty log. */
export function createErrorLog(options: ErrorLogOptions = {}): ErrorLog {
  const limit = options.limit ?? DEFAULT_LIMIT;
  const now = options.now ?? (() => new Date());
  const page = options.page ?? currentPage;
  let entries: readonly LoggedError[] = [];
  let next = 1;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    record(source, error, extra) {
      const details = { ...describeError(error), ...extra };
      const entry: LoggedError = {
        ...details,
        id: next,
        source,
        time: now(),
        page: page(),
        count: 1,
      };
      const last = entries.at(-1);
      if (last !== undefined && same(last, entry)) {
        // An error that happens again and again, as in a loop, or a request
        // that fails again, is one entry rather than a flood that pushes the
        // others out, with the time and the request ID of the last time.
        entries = [
          ...entries.slice(0, -1),
          { ...entry, id: last.id, count: last.count + 1 },
        ];
      } else {
        next++;
        // A limit of 0 keeps none, which slice(-0), the whole array, would
        // not.
        entries = limit > 0 ? [...entries, entry].slice(-limit) : [];
      }
      changed();
    },
    entries: () => entries,
    clear() {
      entries = [];
      changed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Returns the URL of the page that is open, without its query or fragment, but, on the demo's page, with the fragment, which names the page there and holds no secret, up to that page's own query. */
function currentPage(): string {
  const location = globalThis.location;
  if (location === undefined) {
    return "";
  }
  const [page] = isDemo() ? location.hash.split("?") : [""];
  return location.origin + location.pathname + page;
}

/**
 * Reports whether two entries are the same error on the same page. A request
 * that failed as another did is the same error, though the server logged
 * each under an ID of its own.
 */
function same(a: LoggedError, b: LoggedError): boolean {
  return (
    a.source === b.source &&
    a.name === b.name &&
    a.message === b.message &&
    a.stack === b.stack &&
    a.componentStack === b.componentStack &&
    a.page === b.page &&
    a.request?.url === b.request?.url &&
    a.request?.status === b.request?.status &&
    a.request?.code === b.request?.code
  );
}

/**
 * Returns what is known of a thrown value, which may be anything, as text: an
 * error's name, message, or stack may be any value too, as a library's
 * subclass may set it, which the console could not show, and reading one, or
 * asking what the value is an instance of, may throw, as a getter of a
 * library's error, or a proxy's trap, may, which leaves it unknown rather
 * than lose the error.
 */
export function describeError(error: unknown): ErrorDetails {
  if (attempt(() => error instanceof Error)) {
    const e = error as Error;
    const details: ErrorDetails = {
      name: attempt(() => text(e.name)) ?? "",
      message: attempt(() => text(e.message)) ?? "",
    };
    const stack = attempt(() => e.stack);
    if (typeof stack === "string") {
      details.stack = stack;
    }
    const request = attempt((): RequestDetails | undefined =>
      e instanceof ApiError
        ? {
            url: withoutQuery(e.response.url),
            status: e.status,
            code: e.error?.code,
            requestId: e.error?.request_id,
          }
        : undefined,
    );
    if (request !== undefined) {
      details.request = request;
    }
    return details;
  }
  if (typeof error === "string") {
    return { name: "Error", message: error };
  }
  let message: string;
  try {
    message = JSON.stringify(error) ?? text(error);
  } catch {
    message = text(error);
  }
  return { name: typeof error, message };
}

/** Returns what read returns, or undefined if it throws. */
function attempt<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** Returns url without its query or fragment. */
function withoutQuery(url: string): string {
  const end = url.search(/[?#]/);
  return end < 0 ? url : url.slice(0, end);
}

/**
 * Returns a value as text, as String does, or "" for one that String cannot
 * write, as an object without a prototype, or whose toString throws.
 */
function text(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  try {
    return String(value);
  } catch {
    return "";
  }
}

/** The log of this tab. */
export const errorLog: ErrorLog = createErrorLog();

/** Returns the errors of a log, and renders again when it changes. */
export function useErrorLog(log: ErrorLog = errorLog): readonly LoggedError[] {
  return useSyncExternalStore(log.subscribe, log.entries, log.entries);
}
