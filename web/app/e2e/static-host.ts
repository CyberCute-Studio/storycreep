// A host of static files for the end-to-end tests (PRD FR-PUB-03 AC1): the
// build of the public site at /, of the app at /app/, and the app's
// demo.html at /demo, as docs/public-site on a host of static files lays
// them out (CONTRIBUTING.md), with no server of the tool's behind it, so
// that every request of the API is answered with 404, and counted. Node
// runs this file as it is, without a build.

import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(
  new URL("../../../server/internal/webassets/dist", import.meta.url),
);

const types: Record<string, string> = {
  ".avif": "image/avif",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
};

/** Whether the public site is built, whose pages the host serves at /. */
export const siteBuilt = existsSync(join(dist, "site", "index.html"));

/** Returns the file that the host answers path with, or undefined for none. */
function fileOf(path: string): string | undefined {
  if (path.split("/").includes("..")) {
    return undefined;
  }
  const names =
    path === "/demo"
      ? ["app/demo.html"]
      : path.startsWith("/app/")
        ? [path.slice(1)]
        : path === "/"
          ? ["site/index.html"]
          : [`site${path}`, `site${path}.html`];
  return names
    .map((name) => join(dist, name))
    .find((file) => existsSync(file) && statSync(file).isFile());
}

/** A static host that runs, until close is called. */
export interface StaticHost {
  /** Its origin, as http://localhost:1234. */
  origin: string;
  /** The paths that it was asked for, in order. */
  asked: readonly string[];
  close: () => Promise<void>;
}

/** Starts the host at port, or at a free one. */
export async function startStaticHost(port = 0): Promise<StaticHost> {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? "/", "http://localhost");
    asked.push(pathname);
    const file = fileOf(pathname);
    if (file === undefined) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": types[extname(file)] ?? "application/octet-stream",
    });
    res.end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(port, resolve));
  return {
    origin: `http://localhost:${(server.address() as AddressInfo).port}`,
    asked,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
