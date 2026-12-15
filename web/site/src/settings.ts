// What the public site is built with (PRD FR-PUB-01): the origin that its
// absolute URLs are written with, and the settings that a build reads from
// its environment, so that a build for another operator links elsewhere
// without a change to a page (AC4). Every address outside the site that a
// page links to comes from here, which build.test.ts holds the pages to,
// but for those of a release's note, which the changelog shows as the note
// has them.

import { join } from "node:path";
import { DOCS_PATH } from "./docs.ts";

/**
 * The origin of the site's absolute URLs: its canonical URLs, its Open Graph
 * URLs and image, its JSON-LD, its sitemap, and the sitemap's line in
 * robots.txt (PRD FR-PUB-02). The server replaces it with its own
 * STORYCREEP_PUBLIC_URL as it loads the site (sitePlaceholderOrigin, in
 * server/internal/httpserver/site.go, which TestSitePlaceholderOrigin holds
 * to this), so that each instance that serves the site names itself, and
 * its sitemap lists pages of its own host. The .invalid top-level domain
 * never resolves (RFC 2606), so a URL that the server did not replace leads
 * nowhere rather than to someone else's host.
 */
export const PUBLIC_ORIGIN = "https://public-url.storycreep.invalid";

/**
 * The repository, which the default links lead to, and which a document of
 * the repository that the documentation shows may name absolutely, as the
 * Godot addon's README does, which its zip holds without the repository
 * (repository-links.ts).
 */
export const DEFAULT_REPOSITORY =
  "https://github.com/CyberCute-Studio/storycreep";

const repository = DEFAULT_REPOSITORY;

/** The vocabulary of the pages' JSON-LD (PRD FR-PUB-02). */
export const SCHEMA_ORG = "https://schema.org";

/** The licence of the product, as JSON-LD and the licence page name it. */
export const LICENCE_URL = "https://www.gnu.org/licenses/agpl-3.0.html";

/** The licence of the Godot addon. */
export const ADDON_LICENCE_URL = "https://opensource.org/license/mit";

/** Where the site's pages link outside the site. */
export interface Links {
  /**
   * The repository, on GitHub, whose files the pages link to at GitHub's
   * paths of them, at ref (repositoryFile).
   */
  github: string;
  /**
   * The branch or tag of the repository whose files the pages link to: the
   * tag of the release that the build documents, as v1.2.0, so that the
   * documentation of a release, and its archive, lead to that release's
   * files, or else the main branch.
   */
  ref: string;
  /** The documentation, the site's own /docs unless the build names another. */
  docs: string;
  /**
   * The hosted service, whose call to action a page leaves out when it is
   * not set: the hosted service has no address until the hosted phase
   * (PRD §12.4).
   */
  hosted?: string;
}

/**
 * The environment variables that set the links, and what each is: a build
 * that sets none links to the repository, and to the site's own
 * documentation, /docs.
 */
export const LINK_VARIABLES = {
  github: "STORYCREEP_SITE_GITHUB_URL",
  docs: "STORYCREEP_SITE_DOCS_URL",
  hosted: "STORYCREEP_SITE_HOSTED_URL",
} as const;

/** The variable that names the directory of the release notes. */
export const RELEASE_NOTES_VARIABLE = "STORYCREEP_SITE_RELEASE_NOTES";

/**
 * The variable that gives the release that the build documents, as
 * deploy/Dockerfile passes the image's version, and without which /docs
 * documents the main branch's development (versions.ts).
 */
export const VERSION_VARIABLE = "STORYCREEP_SITE_VERSION";

/** A release's version, MAJOR.MINOR.PATCH, with a pre-release's suffix if it has one. */
export const RELEASE_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;

/**
 * The repository's root directory, which astro.config.ts defines, as the
 * pages that read it are bundled where a path relative to this file would
 * not lead to it.
 */
declare const __STORYCREEP_REPOSITORY__: string;

/**
 * Returns the value of the variable name of env, or undefined if it is not
 * set or empty, as an environment file's template leaves it.
 */
function read(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

/**
 * Returns url, the value of the variable name, if it is an absolute http or
 * https URL, or a path of the site where allowPath is set; it throws an
 * error that names the variable otherwise, which fails the build. The
 * build's check fails it too on a path that is not a page of the site
 * (check.ts).
 */
function checkURL(name: string, url: string, allowPath: boolean): string {
  if (allowPath && url.startsWith("/") && !url.startsWith("//")) {
    return url;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(
      `${name}: ${JSON.stringify(url)} is not an absolute URL${allowPath ? " or a path of the site" : ""}`,
    );
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(
      `${name}: ${JSON.stringify(url)} is not an http or https URL`,
    );
  }
  return url;
}

/**
 * Returns the release that env says the build documents, or undefined for a
 * development build. It throws an error that names the variable if its value
 * is not a release's version, which fails the build.
 */
export function siteRelease(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const release = read(env, VERSION_VARIABLE);
  if (release !== undefined && !RELEASE_RE.test(release)) {
    throw new Error(
      `${VERSION_VARIABLE}: ${JSON.stringify(release)} is not a release's version, as 1.2.0, which the image's build takes from STORYCREEP_VERSION`,
    );
  }
  return release;
}

/** Returns the links that env sets, or else the defaults. */
export function links(env: NodeJS.ProcessEnv = process.env): Links {
  const github = read(env, LINK_VARIABLES.github);
  const docs = read(env, LINK_VARIABLES.docs);
  const hosted = read(env, LINK_VARIABLES.hosted);
  const release = siteRelease(env);
  return {
    github: github
      ? checkURL(LINK_VARIABLES.github, github, false)
      : repository,
    ref: release === undefined ? "main" : `v${release}`,
    docs: docs ? checkURL(LINK_VARIABLES.docs, docs, true) : DOCS_PATH,
    hosted: hosted ? checkURL(LINK_VARIABLES.hosted, hosted, false) : undefined,
  };
}

/**
 * Returns the address of a file of the repository, path, on GitHub, under
 * the repository that links names, at its ref, as the self-hosting page
 * links to the compose file: GitHub's path of it, blob/<ref>/path, which
 * another forge does not have.
 */
export function repositoryFile(l: Links, path: string): string {
  return `${l.github.replace(/\/+$/, "")}/blob/${l.ref}/${path}`;
}

/** Returns the directory of the release notes that env names, or else the repository's. */
export function releaseNotesDir(env: NodeJS.ProcessEnv = process.env): string {
  return (
    read(env, RELEASE_NOTES_VARIABLE) ??
    join(__STORYCREEP_REPOSITORY__, "docs", "release-notes")
  );
}
