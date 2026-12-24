// An instance of the server for the end-to-end tests: the storycreep
// binary, built with the webdist tag, so that it serves the app's build, as
// the container image does, on a PostgreSQL database of its own, which it
// migrates at startup, and whose first-run setup is pending until something
// completes it. server.ts runs the one that Playwright starts, and a test
// starts its own where it needs another configuration, as one at a LAN
// address, or behind a proxy that terminates TLS (PRD FR-AUTH-02 AC6).
// cmd/e2ehelper makes and drops the databases, and runs the proxy. Each
// starts the binary as serverCommand says, under strace where the run logs
// the servers' connections. Node runs this file as it is, without a build.

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { binaries, binary, databaseURLs, serverModule } from "./environment.ts";

/**
 * How to start a server: the program, its arguments, and whether strace
 * traces it.
 */
export interface ServerCommand {
  command: string;
  args: string[];
  traced: boolean;
}

/**
 * Returns how to start the storycreep binary with args: the binary itself,
 * or, where STORYCREEP_E2E_CONNECT_LOG names a directory, on Linux, the
 * binary under strace, which logs each connect() that the binary makes to a
 * file of its own in the directory, named after label, so that
 * TestNoUnexpectedConnections (server/cmd/e2ehelper), which CI runs after
 * the tests, can check that the server connected to nothing but its
 * database (PRD ADR-026, SC5, NFR-SEC-11). Elsewhere, the variable changes
 * nothing.
 *
 * strace follows each of the binary's threads (-f), names each socket's
 * protocol, as TCP or UDP (-yy), stops a thread at connect() alone from its
 * first one on (--seccomp-bpf), so that it runs at its own speed otherwise,
 * and leaves out its messages of attaching and exits (-qq), and the signals
 * that the binary gets (signal=none), as the many SIGURG of Go's runtime.
 * With its log in a file, strace blocks the signals that would end it, and
 * exits once the binary has, with its status: a SIGTERM of strace's alone
 * stops nothing, and the binary, in strace's process group, gets a signal of
 * the group itself, as it would without strace, and shuts down. So what
 * stops a traced server signals its group, as Playwright does the server's
 * (server.ts), and as startInstance does.
 */
export function serverCommand(label: string, args: string[]): ServerCommand {
  const dir = process.env.STORYCREEP_E2E_CONNECT_LOG;
  if (!dir || process.platform !== "linux") {
    return { command: binary("storycreep"), args, traced: false };
  }
  mkdirSync(dir, { recursive: true });
  return {
    command: "strace",
    args: [
      "-f",
      "-qq",
      "-yy",
      "--seccomp-bpf",
      "-e",
      "trace=connect",
      "-e",
      "signal=none",
      "-o",
      // A file for each server, which a test that its run retries starts
      // anew, rather than one that the retry's server would overwrite.
      join(dir, `${label}-${randomUUID()}.log`),
      binary("storycreep"),
      ...args,
    ],
    traced: true,
  };
}

/** Builds the binaries into binaries, anew, or exits the process if it cannot. */
export function build(): void {
  rmSync(binaries, { recursive: true, force: true });
  mkdirSync(binaries, { recursive: true });
  for (const [command, tags] of [
    ["storycreep", ["-tags", "webdist"]],
    ["e2ehelper", []],
    // The canvas's benchmark loads the fixtures with it (bench/).
    ["fixturegen", []],
  ] as const) {
    const built = spawnSync(
      "go",
      ["build", ...tags, "-o", binary(command), `./cmd/${command}`],
      { cwd: serverModule, stdio: "inherit" },
    );
    if (built.status !== 0) {
      rmSync(binaries, { recursive: true, force: true });
      process.exit(built.status ?? 1);
    }
  }
}

/** Runs e2ehelper with args, and throws if it fails. */
function helper(args: string[]): void {
  const run = spawnSync(binary("e2ehelper"), args, { encoding: "utf8" });
  if (run.status !== 0) {
    throw new Error(
      `e2ehelper ${args[0]}: ${run.stderr || run.error?.message || `status ${run.status}`}`,
    );
  }
}

/** Makes the empty database name, in place of one that a run left. */
export function createDatabase(name: string): void {
  helper(["createdb", "-admin-url", databaseURLs().admin, "-name", name]);
}

/** Drops the database name, with the sessions still connected to it. */
export function dropDatabase(name: string): void {
  helper(["dropdb", "-admin-url", databaseURLs().admin, "-name", name]);
}

/** Returns a TCP port of host that nothing listens on now. */
export async function freePort(host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, host, () => {
      const address = server.address();
      server.close(() => {
        if (address === null || typeof address === "string") {
          reject(new Error("no port"));
        } else {
          resolve(address.port);
        }
      });
    });
  });
}

/**
 * The environment of a server of the database name, at address: this
 * process's, without a variable of the server's configuration, so that the
 * server's is what options name alone, rather than what a developer's
 * shell has, as a setup owner or an SMTP server of their own.
 */
export function serverEnv(options: {
  database: string;
  address: string;
  publicURL: string;
  env?: Record<string, string>;
}): NodeJS.ProcessEnv {
  const urls = databaseURLs(options.database);
  const inherited = Object.entries(process.env).filter(
    ([name]) => !name.toUpperCase().startsWith("STORYCREEP_"),
  );
  return {
    ...Object.fromEntries(inherited),
    STORYCREEP_HTTP_ADDR: options.address,
    STORYCREEP_PUBLIC_URL: options.publicURL,
    STORYCREEP_ADMIN_ADDR: "off",
    STORYCREEP_LOG_LEVEL: "warn",
    STORYCREEP_DATABASE_URL: urls.app,
    STORYCREEP_DATABASE_ADMIN_URL: urls.admin,
    STORYCREEP_DATABASE_MAINTENANCE_URL: urls.maintenance,
    STORYCREEP_ASSET_STORAGE: join(binaries, `assets-${options.database}`),
    ...options.env,
  };
}

/** Resolves once url answers 200, or rejects once timeout has passed. */
async function ready(url: string, timeout: number): Promise<void> {
  const until = Date.now() + timeout;
  for (;;) {
    try {
      // A request that hangs is given up, so that the deadline is checked.
      const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
      if (response.ok) {
        return;
      }
    } catch {
      // Not listening yet.
    }
    if (Date.now() > until) {
      throw new Error(`${url} did not answer 200 in ${timeout} ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/**
 * Ends child, and resolves once it has exited, or at once if it never ran.
 * A child that leads a process group of its own, as a traced server does,
 * is ended through its group, which its descendants are in.
 */
async function end(child: ChildProcess, group = false): Promise<void> {
  const pid = child.pid;
  if (
    pid === undefined ||
    child.exitCode !== null ||
    child.signalCode !== null
  ) {
    return;
  }
  const exited = new Promise<void>((resolve) =>
    child.once("exit", () => resolve()),
  );
  const kill = (signal: NodeJS.Signals) => {
    if (!group) {
      child.kill(signal);
      return;
    }
    try {
      process.kill(-pid, signal);
    } catch {
      // The group has ended already.
    }
  };
  kill("SIGTERM");
  const timer = setTimeout(() => kill("SIGKILL"), 10_000);
  await exited;
  clearTimeout(timer);
}

/** An instance that a test started. */
export interface Instance {
  /** The instance's public URL, as the browser opens it. */
  url: string;
  /** The setup code that the server logged while setup is pending. */
  setupCode: Promise<string>;
  /** Stops the instance and its proxy, and drops its database. */
  stop(): Promise<void>;
}

export interface InstanceOptions {
  /** The name of the instance's database, which it makes anew. */
  database: string;
  /** The host that the server listens on: a loopback or a LAN address. */
  host: string;
  /**
   * With tls, a proxy listens on a port of 127.0.0.1 that it chooses itself,
   * terminates TLS with a certificate for localhost, and passes the requests
   * on to the server, on another port of 127.0.0.1, whose public URL is the
   * proxy's.
   */
  tls?: boolean;
  env?: Record<string, string>;
}

/**
 * Starts an instance of the binaries that build built, on a new database,
 * once it is ready. Its first-run setup is pending: the setup code is in its
 * log, which setupCode reads.
 */
export async function startInstance(
  options: InstanceOptions,
): Promise<Instance> {
  createDatabase(options.database);
  const children: ChildProcess[] = [];
  // The children that lead a process group of their own.
  const groups = new Set<ChildProcess>();
  const stop = async () => {
    // The last started first, as the server before its proxy.
    for (const child of [...children].reverse()) {
      await end(child, groups.has(child));
    }
    dropDatabase(options.database);
  };
  try {
    const serverPort = await freePort(options.host);
    let url = `http://${options.host}:${serverPort}`;
    if (options.tls) {
      // The proxy listens on a port that the system gives it, which no other
      // process can take between, and says its URL once it does.
      const proxy = spawn(
        binary("e2ehelper"),
        [
          "tlsproxy",
          "-listen",
          "127.0.0.1:0",
          "-upstream",
          `http://${options.host}:${serverPort}`,
          "-host",
          "localhost",
        ],
        { stdio: ["pipe", "pipe", "inherit"] },
      );
      children.push(proxy);
      // A proxy that never says that it is ready fails the test, which stops
      // it, rather than leaving the test to wait for its own timeout.
      let timer: NodeJS.Timeout | undefined;
      url = await new Promise<string>((resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("the TLS proxy was not ready in 30 s")),
          30_000,
        );
        proxy.on("error", reject);
        proxy.once("exit", (code) =>
          reject(new Error(`the TLS proxy exited with ${code}`)),
        );
        createInterface({ input: proxy.stdout as NodeJS.ReadableStream }).on(
          "line",
          (line) => {
            if (line.startsWith("ready ")) {
              resolve(line.slice("ready ".length).trim());
            }
          },
        );
      }).finally(() => clearTimeout(timer));
    }
    // A traced server leads a process group of its own, with strace and the
    // binary in it, which end signals, as Playwright signals the server's
    // (serverCommand).
    const { command, args, traced } = serverCommand(options.database, [
      "serve",
    ]);
    const server = spawn(command, args, {
      env: serverEnv({
        database: options.database,
        address: `${options.host}:${serverPort}`,
        publicURL: url,
        env: options.env,
      }),
      stdio: ["ignore", "pipe", "pipe"],
      detached: traced,
    });
    children.push(server);
    if (traced) {
      groups.add(server);
    }
    // Rejects if the server cannot be started, or stops before it is
    // stopped, which fails what waits for it, not the test's worker. Its
    // rejection once the instance is stopped is no one's to handle.
    const failed = new Promise<never>((_, reject) => {
      server.on("error", reject);
      server.once("exit", (code, signal) =>
        reject(new Error(`the server exited with ${code ?? signal}`)),
      );
    });
    failed.catch(() => {});
    const logged = new Promise<string>((resolve) => {
      for (const stream of [server.stdout, server.stderr]) {
        createInterface({ input: stream as NodeJS.ReadableStream }).on(
          "line",
          (line) => {
            try {
              const record = JSON.parse(line) as { setup_code?: unknown };
              if (typeof record.setup_code === "string") {
                resolve(record.setup_code);
              }
            } catch {
              // Not a record of the log.
            }
          },
        );
      }
    });
    const setupCode = Promise.race([logged, failed]);
    setupCode.catch(() => {});
    // The server checks its readiness on its own address, which the proxy
    // passes it on to.
    await Promise.race([
      ready(`http://${options.host}:${serverPort}/readyz`, 120_000),
      failed,
    ]);
    return { url, setupCode, stop };
  } catch (error) {
    // What kept the instance from starting is what fails the test, though
    // stopping what it started fails too, which is told beside it.
    await stop().catch((cleanup: unknown) => {
      console.error(
        "stopping the instance that did not start failed:",
        cleanup,
      );
    });
    throw error;
  }
}
