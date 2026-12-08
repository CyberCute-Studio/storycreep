// The documentation's navigation (PRD FR-PUB-06): its sections and their
// pages, of the current documentation or of an archive (versions.ts), and
// the menu of the versions that the site has of a page.

import { getCollection } from "astro:content";
import { DOCS_PATH, SECTIONS, type Section } from "./docs.ts";
import { t } from "./i18n.ts";
import { apiPages, apiTitle } from "./reference/openapi.ts";
import { schemaPages, schemasTitle } from "./reference/schemas.ts";
import { siteRelease } from "./settings.ts";
import {
  type Archive,
  archivesDir,
  CURRENT_VERSION,
  readArchives,
  servedArchives,
} from "./versions.ts";

/**
 * A page of the collection, as content.config.ts declares it, which the
 * types that Astro generates as it builds say too: tsc, which CI runs before
 * the build, reads this.
 */
interface DocsEntry {
  id: string;
  data: { title: string; description: string; section: Section; order: number };
}

/** Returns the pages of the documentation's collection. */
async function docsEntries(): Promise<DocsEntry[]> {
  return (await getCollection("docs")) as DocsEntry[];
}

/** A page that the navigation lists. */
export interface NavPage {
  /** The page's path under /docs, as reference/configuration. */
  path: string;
  title: string;
  description: string;
  section: Section;
  order: number;
}

/** A section of the navigation, with its pages in their order. */
export interface NavSection {
  section: Section;
  label: string;
  pages: { href: string; title: string; description: string; path: string }[];
}

/** A version of a page, as the menu of versions lists it. */
export interface VersionLink {
  label: string;
  href: string;
  /** Set on the version of the page that the menu is on. */
  current: boolean;
}

/** The label of each section, from the site's catalog. */
function sectionLabel(section: Section): string {
  switch (section) {
    case "start":
      return t("site.docs.sections.start");
    case "run":
      return t("site.docs.sections.run");
    case "write":
      return t("site.docs.sections.write");
    case "godot":
      return t("site.docs.sections.godot");
    case "reference":
      return t("site.docs.sections.reference");
  }
}

/**
 * The pages of the references that the build generates (reference/), which
 * the navigation lists among the collection's pages.
 */
function generated(): NavPage[] {
  return [
    {
      path: "reference/schemas",
      title: schemasTitle(),
      description: t("site.docs.schemas.description"),
      section: "reference",
      order: 20,
    },
    {
      path: "reference/api",
      title: apiTitle(),
      description: t("site.docs.api.description"),
      section: "reference",
      order: 30,
    },
  ];
}

/** Returns the pages that the current documentation's navigation lists. */
export async function currentNavPages(): Promise<NavPage[]> {
  const entries = await docsEntries();
  return [
    ...entries.map((e) => ({
      path: e.id,
      title: e.data.title,
      description: e.data.description,
      section: e.data.section,
      order: e.data.order,
    })),
    ...generated(),
  ];
}

/**
 * Returns the navigation of pages, whose links lead under base, /docs or an
 * archive's /docs/<version>: its sections in their order, each with its
 * pages in their order, and none that lists no page.
 */
export function navigation(pages: NavPage[], base: string): NavSection[] {
  return SECTIONS.map((section) => ({
    section,
    label: sectionLabel(section),
    pages: pages
      .filter((p) => p.section === section)
      .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
      .map((p) => ({
        href: `${base}/${p.path}`,
        title: p.title,
        description: p.description,
        path: p.path,
      })),
  })).filter((s) => s.pages.length > 0);
}

/** The archives that the build serves, once archives has read them, with where it read them from. */
let served:
  | { dir: string; release: string | undefined; archives: Archive[] }
  | undefined;

/**
 * Returns the archives that the build serves (versions.ts), the newest
 * first, which it reads once, as every page of the documentation asks for
 * them.
 */
export function archives(): Archive[] {
  const dir = archivesDir();
  const release = siteRelease();
  if (served?.dir !== dir || served.release !== release) {
    served = {
      dir,
      release,
      archives: servedArchives(readArchives(dir), release),
    };
  }
  return served.archives;
}

/** Returns the label of the current documentation's version: its release, or development. */
export function currentLabel(): string {
  return siteRelease() ?? t("site.docs.version.development");
}

/**
 * Returns the menu of versions of the page at path under /docs, on the
 * version on, CURRENT_VERSION or an archive's: each version's page of the
 * same path if it has one, and else its home page.
 */
export function versionLinks(
  path: string,
  on: string,
  currentPaths: ReadonlySet<string>,
  served: Archive[],
): VersionLink[] {
  const href = (base: string, has: boolean) =>
    has && path !== "" ? `${base}/${path}` : base;
  return [
    {
      label: currentLabel(),
      href: href(DOCS_PATH, currentPaths.has(path)),
      current: on === CURRENT_VERSION,
    },
    ...served.map((a) => ({
      label: a.version,
      href: href(
        `${DOCS_PATH}/${a.version}`,
        a.pages.some((p) => p.path === path),
      ),
      current: on === a.version,
    })),
  ];
}

/** Returns the paths under /docs of the current documentation's pages, the home page's "" among them. */
export async function currentPaths(): Promise<Set<string>> {
  const entries = await docsEntries();
  return new Set([
    "",
    ...entries.map((e) => e.id),
    ...apiPages(),
    ...schemaPages(),
  ]);
}

/** What the frame of a page of the documentation shows of the documentation (layouts/Docs.astro). */
export interface Frame {
  nav: NavSection[];
  versions: VersionLink[];
  /** The page's place in the navigation, if it is listed there. */
  listed?: { section: Section; order: number };
}

/** Returns the frame of the current documentation's page at path. */
export async function currentFrame(path: string): Promise<Frame> {
  const [pages, paths] = await Promise.all([currentNavPages(), currentPaths()]);
  const entry = pages.find((p) => p.path === path);
  return {
    nav: navigation(pages, DOCS_PATH),
    versions: versionLinks(path, CURRENT_VERSION, paths, archives()),
    listed:
      entry === undefined
        ? undefined
        : { section: entry.section, order: entry.order },
  };
}

/** Returns the frame of the archive's page at path. */
export async function archiveFrame(
  archive: Archive,
  path: string,
): Promise<Frame> {
  const pages: NavPage[] = archive.pages.flatMap((p) =>
    p.section !== undefined && p.order !== undefined
      ? [
          {
            path: p.path,
            title: p.title,
            description: p.description,
            section: p.section,
            order: p.order,
          },
        ]
      : [],
  );
  return {
    nav: navigation(pages, `${DOCS_PATH}/${archive.version}`),
    versions: versionLinks(
      path,
      archive.version,
      await currentPaths(),
      archives(),
    ),
  };
}
