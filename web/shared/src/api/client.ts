// The API client (PRD FR-API-02). Its types are generated from the OpenAPI
// document into v1.gen.ts, so nothing here describes a request or a
// response by hand: a call names an operation of Operations, passes the
// input that the operation takes, and gets the status and body of the
// answer, typed by status. An error, which the server answers with the error
// envelope, is thrown as an ApiError, and a call that no whole answer came
// to, as one to a server that cannot be reached, rejects with a
// NetworkError. A body that is a file, as an image that is uploaded, is a
// Blob, which is sent as it is, and the answer of an operation that answers
// with a file is read as a Blob.

import type { ErrorBody } from "./v1.gen";

/** A value of a parameter, which is sent as String writes it. */
type ParameterValue = string | number | boolean;

/** What an operation of a generated Operations interface has. */
export interface OperationShape {
  input: {
    path?: Record<string, ParameterValue>;
    query?: Record<string, ParameterValue | undefined>;
    headers?: Record<string, ParameterValue | undefined>;
    body?: unknown;
  };
  responses: Record<number, unknown>;
}

/**
 * The method and path of an operation, as the generated routes hold them, and
 * whether it answers with a file, which the client reads as a Blob.
 */
export interface Route {
  readonly method: string;
  readonly path: string;
  readonly blob?: boolean;
}

/**
 * The answer to a call of an operation: one of the statuses that it answers
 * with, other than an error's, with that status's body, and the response.
 */
export type Answer<Op extends OperationShape> = {
  [S in keyof Op["responses"] & number]: {
    status: S;
    body: Op["responses"][S];
    response: Response;
  };
}[keyof Op["responses"] & number];

export interface ClientOptions {
  /**
   * The server's URL, such as "https://storycreep.example.com", which the
   * operations' paths are appended to; "" for the page's own origin.
   */
  baseUrl: string;
  /** The fetch that calls the server; the global one if not set. */
  fetch?: typeof fetch;
  /**
   * Reports, at each call, whether it is to be left unsent, as on a page
   * that has no server: the call then rejects with a NetworkError, as one
   * that no answer came to, and nothing is fetched. Every call is sent if
   * not set.
   */
  unsent?: () => boolean;
  /**
   * Returns the headers that every call sends, as the locale that the
   * server's messages are to be in, which it reads at each call: a call's
   * own headers, and its operation's, replace them.
   */
  headers?: () => HeadersInit;
}

export interface CallOptions {
  signal?: AbortSignal;
  /** Headers to send, besides the operation's header parameters. */
  headers?: HeadersInit;
}

/** The arguments of a call: the input, which may be left out if all of its parts are optional, and options. */
type CallArgs<Op extends OperationShape> =
  Record<string, never> extends Op["input"]
    ? [input?: Op["input"], options?: CallOptions]
    : [input: Op["input"], options?: CallOptions];

export interface Client<Ops extends Record<keyof Ops, OperationShape>> {
  /**
   * Calls an operation, and resolves to its answer, or rejects with an ApiError if the server answers with an
   * error, with a NetworkError if no answer comes, or its body stops before it has all come, and with an Error if
   * it answers with a body that is not JSON.
   * A call whose signal aborts it rejects as fetch does, with the signal's reason.
   */
  call<K extends keyof Ops>(
    operation: K,
    ...args: CallArgs<Ops[K]>
  ): Promise<Answer<Ops[K]>>;
}

/** An answer with a 4xx or 5xx status. */
export class ApiError extends Error {
  readonly status: number;
  /** The error envelope's object, or undefined if the body is not the envelope, as a proxy's error page is not. */
  readonly error: ErrorBody | undefined;
  /** The answer, whose body is unread, whatever it holds. */
  readonly response: Response;

  constructor(response: Response, error: ErrorBody | undefined) {
    super(
      error === undefined
        ? `The server answered with the status ${response.status}.`
        : `${error.code}: ${error.message}`,
    );
    this.name = "ApiError";
    this.status = response.status;
    this.error = error;
    this.response = response;
  }
}

/**
 * A call that no answer came to, as one to a server that cannot be reached,
 * or whose answer's body stopped before it had all come, as once the
 * connection dropped: fetch's own error, which each browser words as it
 * will, is its cause. It tells such a call from a fault of the caller's, as
 * a TypeError of a missing path parameter.
 */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super(
      `The server did not answer: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
    this.name = "NetworkError";
  }
}

/** Returns a client of the operations that routes locates. */
export function createClient<Ops extends Record<keyof Ops, OperationShape>>(
  routes: Record<keyof Ops, Route>,
  options: ClientOptions,
): Client<Ops> {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  // The global fetch is looked up at each call, and called as a function of
  // the global object, as a browser requires.
  const doFetch =
    options.fetch ??
    ((input: RequestInfo | URL, init?: RequestInit) =>
      globalThis.fetch(input, init));
  return {
    async call(operation, ...[input, callOptions]) {
      if (options.unsent?.() === true) {
        throw new NetworkError(new Error("The page has no server to ask."));
      }
      const route = routes[operation];
      const parts = (input ?? {}) as OperationShape["input"];
      const headers = new Headers(options.headers?.());
      new Headers(callOptions?.headers).forEach((value, name) => {
        headers.set(name, value);
      });
      if (!route.blob) {
        headers.set("Accept", "application/json");
      }
      for (const [name, value] of Object.entries(parts.headers ?? {})) {
        if (value !== undefined) {
          headers.set(name, String(value));
        }
      }
      let body: string | Blob | undefined;
      if (parts.body instanceof Blob) {
        // A file is sent as it is, with its own type, which the server
        // may ignore, as an upload does, which tells the type from the
        // content.
        body = parts.body;
        headers.set("Content-Type", body.type || "application/octet-stream");
      } else if (parts.body !== undefined) {
        body = JSON.stringify(parts.body);
        headers.set("Content-Type", "application/json");
      }
      const url =
        baseUrl + fillPath(route.path, parts.path ?? {}) + search(parts.query);
      const signal = callOptions?.signal;
      const response = await received(
        doFetch(url, { method: route.method, headers, body, signal }),
        signal,
      );
      if (response.status >= 400) {
        throw new ApiError(response, await readEnvelope(response, signal));
      }
      return {
        status: response.status,
        body: route.blob
          ? await readFile(response, signal)
          : await readBody(response, signal),
        response,
      } as Answer<Ops[typeof operation]>;
    },
  };
}

/**
 * Returns what fetch's promise, or a body's, resolves to, and rejects as it
 * does if signal aborted it, and else with a NetworkError, since no whole
 * answer came: a request that the browser could not send, or an answer
 * whose body stopped as it came.
 */
function received<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T> {
  return promise.catch((error: unknown) => {
    throw signal?.aborted ? error : new NetworkError(error);
  });
}

/**
 * Returns path with each {name} replaced by the parameter's value. It
 * refuses "", which leaves the segment empty, and "." and "..", which a URL
 * drops, with the segment before "..", even when they are percent-encoded:
 * each would make the URL name another path.
 */
function fillPath(
  path: string,
  params: Record<string, ParameterValue>,
): string {
  return path.replace(/\{([^{}]*)\}/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) {
      throw new TypeError(`The path parameter ${name} is missing.`);
    }
    const s = String(value);
    if (s === "" || s === "." || s === "..") {
      throw new TypeError(
        `The path parameter ${name} cannot be ${JSON.stringify(s)}.`,
      );
    }
    return encodeURIComponent(s);
  });
}

/** Returns the query string of the parameters that have values, with its "?". */
function search(
  query: Record<string, ParameterValue | undefined> | undefined,
): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined) {
      params.append(name, String(value));
    }
  }
  const s = params.toString();
  return s === "" ? "" : `?${s}`;
}

function isJSON(response: Response): boolean {
  const type = (response.headers.get("Content-Type") ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  return type === "application/json" || type.endsWith("+json");
}

/** Returns whether the response's Content-Disposition offers it as a file to save. */
function isAttachment(response: Response): boolean {
  return /^\s*attachment\s*(;|$)/i.test(
    response.headers.get("Content-Disposition") ?? "",
  );
}

/**
 * Returns the JSON body of a response, or undefined if it has none. A body
 * that is not JSON, such as the page that a proxy or a development server
 * answers with for a path it does not pass on, is not an answer of the API,
 * so it is refused rather than taken for an answer without a body.
 */
async function readBody(
  response: Response,
  signal?: AbortSignal,
): Promise<unknown> {
  const text = await received(response.text(), signal);
  if (text === "") {
    return undefined;
  }
  if (!isJSON(response)) {
    const type = response.headers.get("Content-Type") ?? "none";
    throw new Error(
      `The server answered with the status ${response.status} and a body that is not JSON (Content-Type: ${type}).`,
    );
  }
  return JSON.parse(text);
}

/**
 * Returns the body of an answer of an operation that answers with a file, as
 * a Blob, or undefined if it has none, as a 304 has not. A body that is JSON
 * is not the file, but the page of something in between, as a proxy, so it is
 * refused, as readBody refuses one that is not JSON, unless the server sends
 * it as an attachment, as the text export's JSON file. An instance that keeps
 * its files in an S3 bucket answers with a redirect to a URL of the bucket,
 * which fetch follows to the bucket's origin, and reads only if the bucket's
 * CORS rules allow the application's origin; a page that only shows a file
 * points an img element at the operation's path instead, which needs no CORS.
 */
async function readFile(
  response: Response,
  signal?: AbortSignal,
): Promise<Blob | undefined> {
  if (isJSON(response) && !isAttachment(response)) {
    throw new Error(
      `The server answered with the status ${response.status} and a body that is JSON, not a file.`,
    );
  }
  const file = await received(response.blob(), signal);
  return file.size === 0 && response.status !== 200 ? undefined : file;
}

/**
 * Returns the error envelope's object, or undefined if the body is not the
 * envelope. The response's body stays unread, for the caller to read from
 * the ApiError, whatever it holds. A body that stops as it comes rejects
 * with a NetworkError, as readBody does, since no whole answer came.
 */
async function readEnvelope(
  response: Response,
  signal: AbortSignal | undefined,
): Promise<ErrorBody | undefined> {
  if (!isJSON(response)) {
    return undefined;
  }
  let body: unknown;
  try {
    body = await readBody(response.clone(), signal);
  } catch (error) {
    if (error instanceof SyntaxError) {
      // A body that is not JSON is not the envelope.
      return undefined;
    }
    throw error;
  }
  const error = (body as { error?: Partial<ErrorBody> } | undefined)?.error;
  if (
    typeof error?.code === "string" &&
    typeof error.message === "string" &&
    typeof error.request_id === "string"
  ) {
    return error as ErrorBody;
  }
  return undefined;
}
